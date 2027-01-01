import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { FIRST, KINDS, checkLedger, cleanBatch, cleanMove, entryText, localDay, sampleStock } from '../shared/rules.mjs';

const SESSION_HOURS = 12;
const TRIES = 10;
const WAIT = 15 * 60_000;
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/* ---------- storage ---------- */

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, maker TEXT NOT NULL, storage TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity >= 0), received INTEGER NOT NULL, minimum INTEGER NOT NULL, expires TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ledger (
      number INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES batches(code), kind TEXT NOT NULL, quantity INTEGER NOT NULL,
      place TEXT NOT NULL, person TEXT NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL, previous TEXT NOT NULL UNIQUE, hash TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS people (username TEXT PRIMARY KEY COLLATE NOCASE, salt TEXT NOT NULL, password TEXT NOT NULL);`);

  // Stock and ledger change together, or not at all.
  const together = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const append = (code, move, person) => {
    const last = db.prepare('SELECT number, hash FROM ledger ORDER BY number DESC LIMIT 1').get();
    const entry = { number: (last?.number || 0) + 1, code, kind: move.kind, quantity: move.quantity, place: move.place, person, note: move.note || '', at: new Date().toISOString(), previous: last?.hash || FIRST };
    entry.hash = sha256(entryText(entry));
    db.prepare('INSERT INTO ledger VALUES (:number, :code, :kind, :quantity, :place, :person, :note, :at, :previous, :hash)').run(entry);
    return entry;
  };
  const store = {
    db,
    batches: () => db.prepare('SELECT * FROM batches ORDER BY expires, name').all(),
    batch: (id) => db.prepare('SELECT * FROM batches WHERE id = ?').get(id),
    ledger: () => db.prepare('SELECT * FROM ledger ORDER BY number').all(),
    add: (b, person, place = 'Supplier') => together(() => {
      const { lastInsertRowid } = db.prepare('INSERT INTO batches (name, code, maker, storage, quantity, received, minimum, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(b.name, b.code, b.maker, b.storage, b.quantity, b.quantity, b.minimum, b.expires);
      append(b.code, { kind: 'receive', quantity: b.quantity, place, note: 'First delivery' }, person);
      return store.batch(lastInsertRowid);
    }),
    move: (id, check, person) => together(() => {
      const batch = store.batch(id);
      if (!batch) return null;
      const { values, errors } = check(batch);
      if (Object.keys(errors).length) return { errors };
      const change = KINDS[values.kind].sign * values.quantity;
      db.prepare('UPDATE batches SET quantity = quantity + ?, received = received + ? WHERE id = ?').run(change, Math.max(change, 0), id);
      return { entry: append(batch.code, values, person), batch: store.batch(id) };
    }),
    setPerson: (username, password) => {
      const salt = randomBytes(16).toString('hex');
      db.prepare('INSERT INTO people VALUES (?, ?, ?) ON CONFLICT (username) DO UPDATE SET salt = excluded.salt, password = excluded.password')
        .run(username, salt, scryptSync(password, salt, 64).toString('hex'));
    },
    person: (username) => db.prepare('SELECT * FROM people WHERE username = ?').get(username),
  };
  return store;
}

export function addSamples(store, today = localDay()) {
  if (store.batches().length) return;
  for (const { batch, moves: [[, quantity, place], ...rest] } of sampleStock(today)) {
    const { id } = store.add({ ...batch, quantity }, 'Sample data', place);
    for (const [kind, amount, to] of rest) store.move(id, () => ({ values: { kind, quantity: amount, place: to, note: '' }, errors: {} }), 'Sample data');
  }
}

/* ---------- web ---------- */

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createApp({ store, secret = randomBytes(32).toString('hex'), origins = [] }) {
  const app = express();
  const sign = (body) => createHmac('sha256', secret).update(body).digest('base64url');
  const tries = new Map();
  const emptySalt = randomBytes(16).toString('hex');

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use('/api', cors({ origin: origins }), express.json({ limit: '10kb' }), (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  app.post('/api/login', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().slice(0, 60) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 200) : '';
    const key = username.toLowerCase();
    const now = Date.now();
    for (const [name, record] of tries) if (record.until < now) tries.delete(name);
    const record = tries.get(key) || { count: 0, until: now + WAIT };
    if (record.count >= TRIES) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes, then try again.' });
    const person = store.person(username);
    // The same work is done for unknown names, so the reply time does not reveal who has an account.
    const typed = scryptSync(password, person?.salt || emptySalt, 64).toString('hex');
    if (!person || !same(typed, person.password)) {
      tries.set(key, { ...record, count: record.count + 1 });
      return res.status(401).json({ error: 'That name and password do not match.' });
    }
    tries.delete(key);
    const body = Buffer.from(JSON.stringify({ name: person.username, until: now + SESSION_HOURS * 3_600_000 })).toString('base64url');
    return res.json({ token: `${body}.${sign(body)}`, name: person.username });
  });

  // Everything below needs a signed-in person.
  app.use('/api', (req, res, next) => {
    const [body, signature, extra] = (req.get('authorization') || '').replace(/^Bearer /, '').split('.');
    if (body && signature && !extra && same(signature, sign(body))) {
      const session = JSON.parse(Buffer.from(body, 'base64url'));
      if (session.until > Date.now() && store.person(session.name)) { req.person = session.name; return next(); }
    }
    return res.status(401).json({ error: 'Please sign in.' });
  });

  app.get('/api/stock', (req, res) => res.json({ batches: store.batches(), ledger: store.ledger() }));
  app.get('/api/ledger/check', async (req, res) => res.json(await checkLedger(store.ledger(), store.batches(), sha256)));

  app.post('/api/batches', (req, res) => {
    const { values, errors } = cleanBatch(req.body, localDay());
    if (!errors.code && store.batches().some((b) => b.code === values.code)) errors.code = 'This batch number is already on the shelf.';
    if (Object.keys(errors).length) return res.status(422).json({ errors });
    return res.status(201).json({ batch: store.add(values, req.person) });
  });

  app.post('/api/batches/:id/moves', (req, res) => {
    const result = /^\d{1,12}$/.test(req.params.id) ? store.move(Number(req.params.id), (batch) => cleanMove(req.body, batch, localDay()), req.person) : null;
    if (!result) return res.status(404).json({ error: 'That batch does not exist.' });
    return res.status(result.errors ? 422 : 201).json(result);
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'There is nothing at this address.' }));

  // Serves the website too, once it has been built.
  const site = fileURLToPath(new URL('../frontend/dist', import.meta.url));
  if (existsSync(site)) app.use(express.static(site));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'The request could not be read.' });
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}
