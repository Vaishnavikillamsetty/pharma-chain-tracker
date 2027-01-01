import { FIRST, KINDS, cleanBatch, cleanMove, entryText, localDay, sampleStock } from '../../shared/rules.mjs';

// With no server address, the whole app runs in the browser with sample stock.
const API = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');

export async function sha256(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- server ---------- */

const TOKEN = 'pharma-session';
async function ask(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), Authorization: `Bearer ${sessionStorage.getItem(TOKEN) || ''}` },
      body: body && JSON.stringify(body),
    });
  } catch { throw new Error('The server cannot be reached. Check your connection, then try again.'); }
  const data = await res.json().catch(() => ({}));
  if (res.ok || res.status === 422) return data;
  if (res.status === 401) sessionStorage.removeItem(TOKEN);
  throw Object.assign(new Error(data.error || 'The server could not answer. Try again in a minute.'), { status: res.status });
}
const server = {
  demo: false,
  signedIn: () => Boolean(sessionStorage.getItem(TOKEN)),
  signIn: async (data) => { const { token } = await ask('/login', data); sessionStorage.setItem(TOKEN, token); return {}; },
  signOut: () => sessionStorage.removeItem(TOKEN),
  load: async () => { const { batches, ledger } = await ask('/stock'); return { batches, ledger }; },
  add: (data) => ask('/batches', data),
  move: (id, data) => ask(`/batches/${id}/moves`, data),
};

/* ---------- browser ---------- */

const KEY = 'pharma-demo';
let held = null;
const keep = (state) => { held = state; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* Private mode: the stock lasts until the page closes. */ } return state; };
async function append(state, code, move, person = 'You', at = new Date()) {
  const last = state.ledger.at(-1);
  const entry = { number: (last?.number || 0) + 1, code, kind: move.kind, quantity: move.quantity, place: move.place, person, note: move.note || '', at: at.toISOString(), previous: last?.hash || FIRST };
  entry.hash = await sha256(entryText(entry));
  const batches = state.batches.map((b) => (b.code !== code ? b : { ...b, quantity: b.quantity + KINDS[move.kind].sign * move.quantity, received: b.received + (move.kind === 'receive' ? move.quantity : 0) }));
  return { batches, ledger: [...state.ledger, entry] };
}
async function samples() {
  let state = { batches: [], ledger: [] };
  const stock = sampleStock(localDay());
  const moves = stock.flatMap(({ batch, moves: list }, i) => list.map(([kind, quantity, place], step) => ({ batch, id: i + 1, kind, quantity, place, step }))).sort((a, b) => a.step - b.step);
  for (const [i, m] of moves.entries()) {
    if (m.step === 0) state.batches.push({ id: m.id, ...m.batch, quantity: 0, received: 0 });
    state = await append(state, m.batch.code, m, 'Sample data', new Date(Date.now() - (moves.length - i) * 7_200_000));
  }
  return keep(state);
}
async function read() {
  if (held) return held;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(saved?.batches) && Array.isArray(saved?.ledger) && saved.ledger.length) { held = saved; return saved; }
  } catch { /* Missing or damaged: start with the samples. */ }
  return samples();
}
const wrong = (errors) => Object.keys(errors).length > 0;
// Changes wait for each other, so two quick clicks cannot share one link.
let line = Promise.resolve();
const inTurn = (work) => { const run = line.then(work); line = run.catch(() => {}); return run; };
const browser = {
  demo: true,
  signedIn: () => true,
  load: () => inTurn(async () => { const s = await read(); return { ledger: s.ledger, batches: [...s.batches].sort((a, b) => a.expires.localeCompare(b.expires)) }; }),
  add: (data) => inTurn(async () => {
    const state = await read();
    const { values, errors } = cleanBatch(data, localDay());
    if (!errors.code && state.batches.some((b) => b.code === values.code)) errors.code = 'This batch number is already on the shelf.';
    if (wrong(errors)) return { errors };
    const { quantity, ...batch } = values;
    const id = Math.max(0, ...state.batches.map((b) => b.id)) + 1;
    keep(await append({ ...state, batches: [...state.batches, { id, ...batch, quantity: 0, received: 0 }] }, batch.code, { kind: 'receive', quantity, place: 'Supplier', note: 'First delivery' }));
    return {};
  }),
  move: (id, data) => inTurn(async () => {
    const state = await read();
    const batch = state.batches.find((b) => b.id === id);
    const { values, errors } = cleanMove(data, batch, localDay());
    if (wrong(errors)) return { errors };
    keep(await append(state, batch.code, values));
    return {};
  }),
  reset: () => { held = null; try { localStorage.removeItem(KEY); } catch { /* Nothing was saved. */ } },
};

export const store = API ? server : browser;
