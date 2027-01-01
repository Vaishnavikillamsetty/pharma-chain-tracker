import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { FIRST, checkLedger, cleanBatch, cleanMove, flags, localDay, sampleStock } from '../shared/rules.mjs';
import { addSamples, createApp, openStore, sha256 } from './app.js';

let server, url, store, token;
const call = async (path, body, auth = token, extra = {}) => {
  const res = await fetch(url + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${auth}` }), ...extra }, body: typeof body === 'string' ? body : body && JSON.stringify(body) });
  return { status: res.status, headers: res.headers, data: await res.json() };
};
const later = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
const batch = (code, more = {}) => ({ name: 'Ibuprofen 200 mg', code, quantity: 50, minimum: 10, expires: later, ...more });

before(async () => {
  store = openStore(':memory:');
  store.setPerson('asha', 'a-long-test-password');
  store.setPerson('ben', 'another-test-password');
  addSamples(store);
  server = createApp({ store, origins: ['https://shop.example'] }).listen(0);
  await new Promise((done) => server.once('listening', done));
  url = `http://localhost:${server.address().port}/api`;
  token = (await call('/login', { username: 'Asha', password: 'a-long-test-password' }, null)).data.token;
});
after(() => server.close());

test('stock is hidden until someone signs in', async () => {
  for (const path of ['/stock', '/ledger/check', '/anything']) assert.equal((await call(path, null, null)).status, 401);
  assert.equal((await call('/batches', batch('NOPE-1'), null)).status, 401);
  assert.equal((await call('/health', null, null)).status, 200);
});

test('changed, expired and foreign sessions are refused', async () => {
  const [, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ name: 'ben', until: Date.now() + 1e9 })).toString('base64url');
  for (const bad of [`${forged}.${signature}`, `${token}x`, 'a.b', token.split('.')[0], 'null.null']) assert.equal((await call('/stock', null, bad)).status, 401);
});

test('password guessing is stopped for that name only', async () => {
  for (let i = 0; i < 10; i += 1) assert.equal((await call('/login', { username: 'ben', password: 'wrong' }, null)).status, 401);
  assert.equal((await call('/login', { username: 'BEN', password: 'another-test-password' }, null)).status, 429);
  assert.equal((await call('/login', { username: 'asha', password: 'a-long-test-password' }, null)).status, 200);
  assert.equal((await call('/login', { username: { a: 1 }, password: [] }, null)).status, 401);
});

test('a new batch appears with its first ledger entry, signed by the person', async () => {
  const added = await call('/batches', batch('ibu-1', { person: 'someone else' }));
  assert.equal(added.status, 201);
  assert.equal(added.data.batch.code, 'IBU-1');
  const { ledger } = (await call('/stock')).data;
  assert.deepEqual([ledger.at(-1).code, ledger.at(-1).kind, ledger.at(-1).person], ['IBU-1', 'receive', 'asha']);
  assert.match((await call('/batches', batch('IBU-1'))).data.errors.code, /already/);
});

test('wrong batch details are named', async () => {
  const { status, data } = await call('/batches', { name: 'x', code: '<b>', quantity: -4, minimum: 1.5, expires: '2020-01-01', storage: 'Garden' });
  assert.equal(status, 422);
  assert.deepEqual(Object.keys(data.errors).sort(), ['code', 'expires', 'minimum', 'name', 'quantity', 'storage']);
  assert.equal(cleanBatch(batch('A-1', { expires: '2099-02-31' }), localDay()).errors.expires, 'Choose the expiry date.');
});

test('stock goes up and down, never below zero', async () => {
  const { id } = (await call('/batches', batch('MOVE-1'))).data.batch;
  const move = (kind, quantity) => call(`/batches/${id}/moves`, { kind, quantity, place: 'Ward 1' });
  assert.equal((await move('dispense', 20)).data.batch.quantity, 30);
  assert.equal((await move('receive', 5)).data.batch.quantity, 35);
  assert.equal((await move('discard', 35)).data.batch.quantity, 0);
  assert.match((await move('dispense', 1)).data.errors.quantity, /Only 0/);
  for (const bad of [-5, 1.5, 'many', '', null, true]) assert.equal((await move('receive', bad)).status, 422);
  assert.equal((await move('constructor', 1)).status, 422);
  assert.equal((await call('/batches/9999/moves', { kind: 'receive', quantity: 1, place: 'Ward 1' })).status, 404);
});

test('twenty changes at once keep one unbroken chain', async () => {
  const { id } = (await call('/batches', batch('RUSH-1', { quantity: 15 }))).data.batch;
  const results = await Promise.all(Array.from({ length: 20 }, () => call(`/batches/${id}/moves`, { kind: 'dispense', quantity: 1, place: 'Ward 1' })));
  assert.equal(results.filter((r) => r.status === 201).length, 15);
  assert.equal((await call('/ledger/check')).data.ok, true);
});

test('expired medicine can be discarded but not dispensed', () => {
  const old = { quantity: 9, expires: '2020-01-01' };
  assert.ok(cleanMove({ kind: 'dispense', quantity: 1, place: 'Ward 1' }, old, localDay()).errors.kind);
  assert.deepEqual(cleanMove({ kind: 'discard', quantity: 1, place: 'Waste' }, old, localDay()).errors, {});
});

test('a batch can have two problems at once', () => {
  assert.deepEqual(flags({ quantity: 3, minimum: 10, expires: '2026-01-20' }, '2026-01-01'), ['soon', 'low']);
  assert.deepEqual(flags({ quantity: 0, minimum: 10, expires: '2025-12-31' }, '2026-01-01'), ['expired', 'out']);
  assert.deepEqual(flags({ quantity: 11, minimum: 10, expires: '2026-02-01' }, '2026-01-01'), []);
});

test('every kind of tampering is found', async () => {
  const fresh = openStore(':memory:');
  addSamples(fresh);
  const check = () => checkLedger(fresh.ledger(), fresh.batches(), sha256);
  assert.equal((await check()).ok, true);
  for (const field of ['quantity = 1', "place = 'Home'", "person = 'Nobody'", "note = 'x'", "at = '2020-01-01'", "code = 'PCM-2201'", "kind = 'discard'"]) {
    fresh.db.exec('SAVEPOINT s'); fresh.db.exec(`UPDATE ledger SET ${field} WHERE number = 4`);
    assert.equal((await check()).number, 4, field);
    fresh.db.exec('ROLLBACK TO s');
  }
  fresh.db.exec('DELETE FROM ledger WHERE number = 5');
  assert.equal((await check()).number, 6);
  fresh.db.exec('ROLLBACK TO s'); fresh.db.exec('UPDATE batches SET quantity = quantity + 1 WHERE id = 1');
  assert.match((await check()).reason, /does not match/);
  fresh.db.exec('ROLLBACK TO s');
  assert.equal(fresh.ledger()[0].previous, FIRST);
});

test('only listed websites may call the API, and bad requests stay tidy', async () => {
  assert.equal((await call('/health', null, null, { Origin: 'https://shop.example' })).headers.get('access-control-allow-origin'), 'https://shop.example');
  assert.equal((await call('/health', null, null, { Origin: 'https://bad.example' })).headers.get('access-control-allow-origin'), null);
  const broken = await call('/login', '{oops', null);
  assert.deepEqual([broken.status, broken.data.error], [400, 'The request could not be read.']);
});

test('sample stock shows every alert', () => {
  const today = localDay();
  const all = sampleStock(today).flatMap(({ batch: b, moves }) => flags({ ...b, quantity: moves.reduce((n, [kind, q]) => n + (kind === 'receive' ? q : -q), 0) }, today));
  assert.deepEqual([...new Set(all)].sort(), ['expired', 'low', 'out', 'soon']);
});
