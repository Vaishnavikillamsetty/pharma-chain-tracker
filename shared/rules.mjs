// The stock and ledger rules. The server and the in-browser demo both use this file, so they cannot disagree.

export const KINDS = {
  receive: { sign: 1, label: 'Received' },
  dispense: { sign: -1, label: 'Dispensed' },
  discard: { sign: -1, label: 'Discarded' },
};
export const STORAGE = ['Room temperature', 'Fridge, 2 to 8 °C', 'Freezer'];
export const SOON_DAYS = 30;
const MOST = 1_000_000;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const whole = (value) => (value === '' || value === null || typeof value === 'boolean' ? NaN : Number(value));
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

export const localDay = (date = new Date()) =>
  [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
export const daysUntil = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);

/** What needs attention. One batch can have several problems at once. */
export function flags(batch, today) {
  const found = [];
  const days = daysUntil(batch.expires, today);
  if (days < 0) found.push('expired');
  else if (days <= SOON_DAYS) found.push('soon');
  if (batch.quantity === 0) found.push('out');
  else if (batch.quantity <= batch.minimum) found.push('low');
  return found;
}

export function cleanBatch(input = {}, today) {
  const errors = {};
  const values = {
    name: text(input.name),
    code: text(input.code).toUpperCase(),
    maker: text(input.maker),
    storage: input.storage || STORAGE[0],
    quantity: whole(input.quantity),
    minimum: whole(input.minimum ?? 10),
    expires: text(input.expires),
  };
  if (values.name.length < 2 || values.name.length > 80) errors.name = 'Write the medicine name, up to 80 characters.';
  if (!/^[A-Z0-9-]{2,30}$/.test(values.code)) errors.code = 'Use 2 to 30 letters, numbers or dashes.';
  if (values.maker.length > 80) errors.maker = 'Use 80 characters or fewer.';
  if (!STORAGE.includes(values.storage)) errors.storage = 'Choose one of the listed options.';
  if (!Number.isInteger(values.quantity) || values.quantity < 1 || values.quantity > MOST) errors.quantity = 'Enter a whole number from 1.';
  if (!Number.isInteger(values.minimum) || values.minimum < 0 || values.minimum > MOST) errors.minimum = 'Enter a whole number from 0.';
  if (!isDate(values.expires)) errors.expires = 'Choose the expiry date.';
  else if (values.expires <= today) errors.expires = 'This batch has already expired.';
  return { values, errors };
}

export function cleanMove(input = {}, batch, today) {
  const errors = {};
  const values = { kind: input.kind, quantity: whole(input.quantity), place: text(input.place), note: text(input.note) };
  if (!Object.hasOwn(KINDS, values.kind)) errors.kind = 'Choose what happened.';
  if (!Number.isInteger(values.quantity) || values.quantity < 1) errors.quantity = 'Enter a whole number from 1.';
  else if (values.kind === 'receive' && batch.quantity + values.quantity > MOST) errors.quantity = 'That is more than one batch can hold.';
  else if (KINDS[values.kind]?.sign === -1 && values.quantity > batch.quantity) errors.quantity = `Only ${batch.quantity} left.`;
  if (values.kind === 'dispense' && batch.expires < today) errors.kind = 'This batch has expired. It can only be discarded.';
  if (values.place.length < 2 || values.place.length > 80) errors.place = 'Write where it came from or went to.';
  if (values.note.length > 200) errors.note = 'Use 200 characters or fewer.';
  return { values, errors };
}

/** The exact text that is hashed. Every stored field is in it, so every stored field is protected. */
export const entryText = (e) => JSON.stringify([e.number, e.code, e.kind, e.quantity, e.place, e.person, e.note, e.at, e.previous]);
export const FIRST = '0'.repeat(64);

/** Finds the first entry that no longer fits the chain, or a batch whose stock does not match its entries. */
export async function checkLedger(entries, batches, hashOf) {
  let previous = FIRST;
  const stock = {};
  for (const [index, entry] of entries.entries()) {
    if (entry.number !== index + 1 || entry.previous !== previous) return { ok: false, number: entry.number, reason: 'It does not link to the entry before it.' };
    if ((await hashOf(entryText(entry))) !== entry.hash) return { ok: false, number: entry.number, reason: 'Its contents no longer match its hash.' };
    previous = entry.hash;
    stock[entry.code] = (stock[entry.code] || 0) + KINDS[entry.kind].sign * entry.quantity;
  }
  const wrong = batches.find((b) => (stock[b.code] || 0) !== b.quantity);
  if (wrong) return { ok: false, number: null, reason: `The stock of ${wrong.code} does not match its entries.` };
  return { ok: true, entries: entries.length, latest: previous };
}

const inDays = (today, days) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);

/** Example stock with dates relative to today, so the demo always shows every kind of alert. */
export const sampleStock = (today) => [
  { batch: { name: 'Paracetamol 500 mg', code: 'PCM-2201', maker: 'Example Labs', storage: STORAGE[0], minimum: 40, expires: inDays(today, 420) }, moves: [['receive', 240, 'Supplier'], ['dispense', 60, 'Ward 2']] },
  { batch: { name: 'Insulin glargine', code: 'INS-0417', maker: 'Example Biotech', storage: STORAGE[1], minimum: 15, expires: inDays(today, 18) }, moves: [['receive', 60, 'Supplier'], ['dispense', 24, 'Diabetes clinic']] },
  { batch: { name: 'Amoxicillin 250 mg', code: 'AMX-1180', maker: 'Example Labs', storage: STORAGE[0], minimum: 30, expires: inDays(today, 250) }, moves: [['receive', 120, 'Supplier'], ['dispense', 98, 'Outpatients']] },
  { batch: { name: 'Cetirizine 10 mg', code: 'CTZ-0932', maker: 'Example Pharma', storage: STORAGE[0], minimum: 20, expires: inDays(today, -6) }, moves: [['receive', 100, 'Supplier'], ['dispense', 45, 'Outpatients']] },
  { batch: { name: 'Salbutamol inhaler', code: 'SLB-3306', maker: 'Example Pharma', storage: STORAGE[0], minimum: 8, expires: inDays(today, 330) }, moves: [['receive', 36, 'Supplier']] },
  { batch: { name: 'Hepatitis B vaccine', code: 'HBV-0075', maker: 'Example Biotech', storage: STORAGE[1], minimum: 10, expires: inDays(today, 160) }, moves: [['receive', 50, 'Supplier'], ['dispense', 50, 'Vaccination camp']] },
];
