import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FIRST, KINDS, SOON_DAYS, STORAGE, checkLedger, daysUntil, flags, localDay } from '../../shared/rules.mjs';
import { sha256, store } from './store.js';

const FLAG = { expired: 'Expired', soon: 'Expires soon', out: 'Out of stock', low: 'Running low' };
const COLOURS = ['coral', 'blue', 'lilac', 'mint'];
const day = (value) => new Date(`${value}T12:00`).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
const short = (hash) => hash.slice(0, 8);

/* ---------- the blister pack ---------- */

const Pill = ({ tone }) => <span className={`pill ${tone}`} aria-hidden="true" />;

function Pack({ share, tone }) {
  const cells = 12;
  const full = share === 0 ? 0 : Math.max(1, Math.round(share * cells));
  return (
    <div className="foil" aria-hidden="true">
      {Array.from({ length: cells }, (_, i) => <span key={i} className={`cell ${i < full ? 'full' : 'empty'}`} style={{ '--i': i }}><Pill tone={tone} /></span>)}
    </div>
  );
}

/* Pressing a capsule pops it out and writes a real linked entry. */
function Toy() {
  const [popped, setPopped] = useState([]);
  const [links, setLinks] = useState([]);
  const last = useRef(FIRST);
  const queue = useRef(Promise.resolve());
  const pop = useCallback((i) => {
    setPopped((old) => (old.includes(i) ? old : [...old, i]));
    queue.current = queue.current.then(async () => {
      const previous = last.current;
      const hash = await sha256(`capsule ${i + 1} after ${previous}`);
      last.current = hash;
      setLinks((old) => [...old, { hash, previous, i }].slice(-3));
    });
  }, []);
  useEffect(() => {
    const timers = [[5, 1100], [2, 2300]].map(([i, ms]) => setTimeout(() => pop(i), ms));
    return () => timers.forEach(clearTimeout);
  }, [pop]);
  const refill = () => { setPopped([]); setLinks([]); last.current = FIRST; };
  return (
    <div className="toy">
      <div className="foil big">
        {Array.from({ length: 12 }, (_, i) => (
          <button key={i} type="button" className={`cell ${popped.includes(i) ? 'empty' : 'full'}`} disabled={popped.includes(i)} onClick={() => pop(i)} aria-label={`Press out capsule ${i + 1}`} style={{ '--i': i }}>
            <Pill tone={COLOURS[i % 3]} />
          </button>
        ))}
      </div>
      <div className="strand" aria-live="polite">
        {links.length === 0 && <p>Press a capsule.</p>}
        {links.map((link) => <span className="bead" key={link.hash}><i className={COLOURS[link.i % 3]} /><code>{short(link.hash)}</code></span>)}
        {popped.length === 12 && <button type="button" className="text" onClick={refill}>New pack</button>}
      </div>
    </div>
  );
}

/* ---------- forms ---------- */

function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => { const box = ref.current; if (!box.open) box.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={close} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="inside"><header><h2>{title}</h2><button type="button" className="text" onClick={() => ref.current.close()}>Close</button></header>{children}</div>
    </dialog>
  );
}

const Field = ({ label, name, error, children, ...rest }) => (
  <div className={error ? 'field bad' : 'field'}>
    <label htmlFor={name}>{label}</label>
    {children ? children({ id: name, name }) : <input id={name} name={name} aria-invalid={Boolean(error)} aria-describedby={error ? `${name}-why` : undefined} {...rest} />}
    {error && <p className="why" id={`${name}-why`}>{error}</p>}
  </div>
);

function Form({ send, done, button, children }) {
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    try {
      const result = await send(Object.fromEntries(new FormData(form)));
      if (!result.errors) return done(result);
      setErrors(result.errors);
      const first = form.querySelector(`[name="${Object.keys(result.errors)[0]}"]`);
      first?.focus();
    } catch (error) { setErrors({ all: error.message }); }
    return setBusy(false);
  };
  return (
    <form onSubmit={submit} noValidate>
      {children(errors)}
      {errors.all && <p className="why" role="alert">{errors.all}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Saving' : button}</button>
    </form>
  );
}

const AddBatch = ({ done }) => (
  <Form button="Put it on the shelf" send={store.add} done={done}>
    {(errors) => (
      <div className="two">
        <Field label="Medicine" name="name" error={errors.name} placeholder="Ibuprofen 200 mg" autoFocus />
        <Field label="Batch number" name="code" error={errors.code} placeholder="IBU-1024" autoCapitalize="characters" />
        <Field label="Units received" name="quantity" error={errors.quantity} type="number" min="1" inputMode="numeric" />
        <Field label="Warn me at" name="minimum" error={errors.minimum} type="number" min="0" inputMode="numeric" defaultValue="10" />
        <Field label="Expires on" name="expires" error={errors.expires} type="date" />
        <Field label="Storage" name="storage" error={errors.storage}>{(props) => <select {...props}>{STORAGE.map((s) => <option key={s}>{s}</option>)}</select>}</Field>
        <Field label="Maker (optional)" name="maker" error={errors.maker} />
      </div>
    )}
  </Form>
);

function Move({ batch, expired, done }) {
  const [kind, setKind] = useState(expired ? 'discard' : 'dispense');
  return (
    <Form button="Write it in the ledger" send={(data) => store.move(batch.id, data)} done={done}>
      {(errors) => (
        <>
          <p>{batch.quantity} of {batch.received} units left. Ledger entries cannot be edited later.</p>
          <fieldset className="kinds"><legend>What happened?</legend>
            {[['dispense', 'Given out'], ['receive', 'Delivered'], ['discard', 'Thrown away']].map(([value, label]) => (
              <label key={value} className={expired && value === 'dispense' ? 'off' : ''}><input type="radio" name="kind" value={value} checked={kind === value} disabled={expired && value === 'dispense'} onChange={() => setKind(value)} /><span>{label}</span></label>
            ))}
          </fieldset>
          {expired && <p>This batch has expired, so it cannot be given out.</p>}
          {errors.kind && <p className="why">{errors.kind}</p>}
          <div className="two">
            <Field label="Units" name="quantity" error={errors.quantity} type="number" min="1" inputMode="numeric" autoFocus />
            <Field label={kind === 'receive' ? 'From' : 'To'} name="place" key={kind} error={errors.place} defaultValue={{ receive: 'Supplier', discard: 'Medical waste', dispense: '' }[kind]} placeholder="Ward 2" />
          </div>
          <Field label="Note (optional)" name="note" error={errors.note} maxLength="200" />
        </>
      )}
    </Form>
  );
}

/* ---------- shelf ---------- */

function Shelf({ batches, today, open }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const marked = useMemo(() => batches.map((b, i) => ({ ...b, flags: flags(b, today), tone: COLOURS[(b.id ?? i) % COLOURS.length] })), [batches, today]);
  const count = (flag) => marked.filter((b) => b.flags.includes(flag)).length;
  const shown = marked.filter((b) => (filter === 'all' || b.flags.includes(filter)) && `${b.name} ${b.code}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="shelf" id="shelf">
      <div className="head"><h2>The shelf</h2><button type="button" className="btn" onClick={() => open({ type: 'add' })}>Add a batch</button></div>
      <div className="tools">
        <div className="filters" role="group" aria-label="Show">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <b>{marked.length}</b></button>
          {Object.entries(FLAG).map(([key, label]) => <button type="button" key={key} className={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <b>{count(key)}</b></button>)}
        </div>
        <input type="search" aria-label="Find a medicine or batch" placeholder="Find a medicine or batch" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {shown.length === 0 && <p className="none">{batches.length ? 'Nothing here matches.' : 'The shelf is empty. Add your first batch.'}</p>}
      <ul className="packs">
        {shown.map((b) => (
          <li key={b.id} className={b.flags.includes('expired') ? 'pack old' : 'pack'}>
            <Pack share={b.quantity / b.received} tone={b.tone} />
            <div className="label">
              <h3>{b.name}</h3>
              <p><code>{b.code}</code>{b.flags.map((f) => <span key={f} className={`flag ${f}`}>{FLAG[f]}</span>)}</p>
              <p className="left"><strong>{b.quantity}</strong> of {b.received} left</p>
              <p>{b.flags.includes('expired') ? 'Expired' : 'Expires'} {day(b.expires)}{b.flags.includes('soon') && `, in ${daysUntil(b.expires, today)} days`}<br />{b.storage}</p>
              <button type="button" className="btn line" onClick={() => open({ type: 'move', batch: b, expired: b.flags.includes('expired') })}>Record a change<span className="hide"> for {b.name}, {b.code}</span></button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- ledger ---------- */

function Ledger({ ledger, batches }) {
  const [fake, setFake] = useState(null);
  const [check, setCheck] = useState(null);
  const [all, setAll] = useState(false);
  const names = useMemo(() => Object.fromEntries(batches.map((b) => [b.code, b.name])), [batches]);
  const entries = useMemo(() => (fake ? ledger.map((e) => (e.number === fake.number ? { ...e, quantity: fake.quantity } : e)) : ledger), [ledger, fake]);
  useEffect(() => {
    let current = true;
    checkLedger(entries, batches, sha256).then((result) => current && setCheck(result));
    return () => { current = false; };
  }, [entries, batches]);
  const shown = (all ? entries : entries.slice(-8)).toReversed();
  return (
    <section className="ledger" id="ledger">
      <div className="head"><div><h2>The chain</h2><p>Every change holds the fingerprint of the one before it. Change an old entry and the chain snaps.</p></div>
        <div className={check?.ok === false ? 'seal snapped' : 'seal'} role="status">
          {check && (check.ok ? <><strong>Unbroken</strong><span>{check.entries} entries checked. Latest: <code>{short(check.latest)}</code></span></>
            : <><strong>Broken{check.number ? ` at entry ${check.number}` : ''}</strong><span>{check.reason}</span></>)}
          {fake && <button type="button" className="text" onClick={() => setFake(null)}>Put it back</button>}
        </div></div>
      <ol className="links">
        {shown.map((e) => {
          const doubt = check?.ok === false && check.number && e.number >= check.number;
          return (
            <li key={e.number} className={doubt ? (e.number === check.number ? 'link cut' : 'link doubt') : 'link'}>
              <span className={`capsule ${e.kind}`}><b>{KINDS[e.kind].sign > 0 ? '+' : '−'}{e.quantity}</b><code>{short(e.hash)}</code></span>
              <div><h3>{KINDS[e.kind].label}: {names[e.code] || e.code}</h3><p>{KINDS[e.kind].sign > 0 ? 'From' : 'To'} {e.place}, by {e.person}. {new Date(e.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}{e.note && `. ${e.note}`}</p>
                <p>Entry {e.number}, {e.number === 1 ? 'the first link' : <>holds <code>{short(e.previous)}</code></>}</p></div>
              {!fake && <button type="button" className="text" onClick={() => setFake({ number: e.number, quantity: e.quantity + 1 })}>Try to change it<span className="hide">, entry {e.number}</span></button>}
            </li>
          );
        })}
      </ol>
      {ledger.length > 8 && <button type="button" className="btn line" onClick={() => setAll(!all)}>{all ? 'Show the latest 8' : `Show all ${ledger.length}`}</button>}
      <p className="small">Trying to change an entry only alters a copy on your screen. Nothing is saved.</p>
    </section>
  );
}

/* ---------- page ---------- */

export default function App() {
  const [data, setData] = useState(null);
  const [problem, setProblem] = useState('');
  const [signedIn, setSignedIn] = useState(store.signedIn());
  const [dialog, setDialog] = useState(null);
  const [said, setSaid] = useState('');
  const today = localDay();
  const load = useCallback(async () => {
    setProblem('');
    try { setData(await store.load()); } catch (error) {
      if (error.status === 401) { setSignedIn(false); setData(null); } else setProblem(error.message);
    }
  }, []);
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);
  useEffect(() => { if (!said) return undefined; const t = setTimeout(() => setSaid(''), 4000); return () => clearTimeout(t); }, [said]);
  const saved = (words) => () => { setDialog(null); setSaid(words); load(); };
  return (
    <>
      <a className="skip" href="#main">Skip to the page</a>
      <header className="top"><a className="brand" href="#main"><Pill tone="coral" />Pharma Chain</a>
        <nav aria-label="Sections">{signedIn && <><a href="#shelf">Shelf</a><a href="#ledger">Chain</a></>}
          {!store.demo && signedIn && <button type="button" onClick={() => { store.signOut(); setSignedIn(false); setData(null); }}>Sign out</button>}</nav></header>
      <main id="main">
        <section className="hero">
          <div><h1>Every pill, accounted for.</h1><p>See what is on the shelf, what is running out and what expires next. Each change is sealed to the one before it.</p>
            {signedIn ? <a className="btn" href="#shelf">Open the shelf</a> : <a className="btn" href="#signin">Sign in</a>}</div>
          <Toy />
        </section>
        {store.demo && <p className="demo">This demo keeps its stock in your browser. Change anything you like. <button type="button" className="text" onClick={() => { store.reset(); setData(null); setSaid('The sample stock is back.'); load(); }}>Start again</button></p>}
        {problem && <div className="trouble" role="alert"><p>{problem}</p><button type="button" className="btn line" onClick={load}>Try again</button></div>}
        {!signedIn && <section className="signin" id="signin"><h2>Staff sign-in</h2>
          <Form button="Sign in" send={store.signIn} done={() => setSignedIn(true)}>{() => <><Field label="Name" name="username" autoComplete="username" /><Field label="Password" name="password" type="password" autoComplete="current-password" /></>}</Form></section>}
        {signedIn && !data && !problem && <p className="none" role="status">Opening the shelf</p>}
        {data && <><Shelf batches={data.batches} today={today} open={setDialog} /><Ledger ledger={data.ledger} batches={data.batches} /></>}
      </main>
      <footer>Built by Vaishnavi Killamsetty. Alerts start {SOON_DAYS} days before a batch expires.</footer>
      {dialog?.type === 'add' && <Dialog title="Add a batch" close={() => setDialog(null)}><AddBatch done={saved('The batch is on the shelf.')} /></Dialog>}
      {dialog?.type === 'move' && <Dialog title={dialog.batch.name} close={() => setDialog(null)}><Move batch={dialog.batch} expired={dialog.expired} done={saved('The change is in the chain.')} /></Dialog>}
      <p className={said ? 'said on' : 'said'} role="status">{said}</p>
    </>
  );
}
