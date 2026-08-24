/* ==========================================================================
   service.js — client for the local reasoning service (reasoning_server.py).

   The service is optional everywhere. If it is down, every screen still works
   from the deterministic fabric; only the prose narration is lost.
   ========================================================================== */

import { track } from './activity.js';

export const SVC = 'http://localhost:8077';

/**
 * POST to the reasoning service with the shared activity indicator running.
 *
 * Every screen used to carry its own copy of this fetch, which meant every
 * screen had to remember to show progress -- and none of them did. Going
 * through one place makes the indicator the default rather than the thing you
 * add afterwards.
 */
export function post(path, body, opts = {}){
  return track(path, async () => {
    const r = await fetch(`${SVC}${path}`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify(body), signal: opts.signal,
    });
    const data = await r.json().catch(() => ({}));
    // `raw` callers want the status too; the rest get an exception on failure
    if (opts.raw) return { ok:r.ok, data };
    if (!r.ok && !data.error) throw new Error(data.error || `${path} failed: ${r.status}`);
    return data;
  }, { title: opts.title });
}

export const state = { up:false, health:null };
const listeners = new Set();

/** Subscribe to connected/offline changes. Fires immediately with the current state. */
export function onStatus(fn){ listeners.add(fn); fn(state.up); return () => listeners.delete(fn); }
function setUp(up){
  if (state.up === up) return;
  state.up = up;
  listeners.forEach(fn => fn(up));
}

export async function probe(){
  try {
    const r = await fetch(`${SVC}/health`, { cache:'no-store' });
    state.health = r.ok ? await r.json() : null;
    setUp(r.ok);
  } catch { state.health = null; setUp(false); }
  return state.up;
}

/** Poll every 15s so the pill self-heals when the service starts or stops. */
export function watch(interval = 15000){ probe(); return setInterval(probe, interval); }

/* Which answering mode /ask uses.

   THE CLIENT NO LONGER HAS AN OPINION BY DEFAULT. It used to default to 'graph'
   and send that field on every request. The server resolves the mode as
   `payload.get("mode") or self.default_mode`, so a value that is always present
   always wins: starting the service with --default-mode direct changed nothing
   for the browser, and the flag looked broken while behaving exactly as written.

   localStorage made it worse by being per-ORIGIN. The pages have been served
   from more than one port, and a toggle set on :8077 is simply not there on
   :8078 -- so the preference appeared to reset itself for no visible reason.

   Now the field is omitted unless someone actually picked a mode, the server
   default applies, and an explicit choice still overrides it. */
const MODE_KEY = 'qcf.mode';
export function serverDefault(){
  return state.health?.direct_mode?.default ? 'direct' : 'graph';
}
/* THE UI ASKS FOR DIRECT MODE. Graph mode traverses to a deterministic finding
   and rewords it, which cannot author test cases -- it reports which acceptance
   criteria lack a test and stops. Direct mode reads the whole estate and writes
   the cases. The screens are built to show the second kind of answer, so that is
   what they request, rather than inheriting whatever the service happens to
   default to.

   Falling back to graph when the service reports direct as UNAVAILABLE is not a
   preference, it is the difference between a deterministic answer and a 503:
   /ask refuses mode=direct outright when it has no Claude client. */
function preferred(){
  if (state.health && !directAvailable()) return 'graph';   // direct would 503
  if (state.health) return 'direct';
  return null;                     // health not in yet -- let the server decide
}
/** The mode that WILL be used: an explicit choice, else direct where it works. */
export function mode(){
  return localStorage.getItem(MODE_KEY) || preferred() || serverDefault();
}
export function modeIsExplicit(){ return !!localStorage.getItem(MODE_KEY); }
export function setMode(next){ localStorage.setItem(MODE_KEY, next); }
export function clearMode(){ localStorage.removeItem(MODE_KEY); }
export function directAvailable(){ return !!state.health?.direct_mode?.available; }

export async function ask(question, opts = {}){
  // Sent explicitly so the screens get the answering mode they were designed
  // around, whatever the service was started with. Null only while /health is
  // still in flight, in which case the server's --default-mode applies.
  const chosen = opts.mode || (modeIsExplicit() ? mode() : preferred());
  return track('/ask', () => askRaw(question, chosen, opts), { title:'Answering' });
}

async function askRaw(question, chosen, opts){
  const r = await fetch(`${SVC}/ask`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    // brief keeps the report inside its token budget: the full contract wants
    // more than 6k output tokens and comes back truncated mid-sentence.
    body: JSON.stringify(chosen ? { question, mode: chosen, brief: true }
                                : { question, brief: true }),
    // Aborting stops the BROWSER waiting. The model keeps generating and the
    // call is still billed -- there is no way to recall a request in flight, and
    // saying otherwise in the UI would be a lie about what the button does.
    signal: opts.signal,
  });
  if (!r.ok){
    let detail = '';
    try { detail = (await r.json()).error || ''; } catch { /* body not json */ }
    throw new Error(detail || `ask failed: ${r.status}`);
  }
  return r.json();
}

export function node(id, withSource){
  return track('/node', async () => {
    const r = await fetch(`${SVC}/node/${encodeURIComponent(id)}${withSource ? '?source=1' : ''}`);
    if (!r.ok) throw new Error(`node failed: ${r.status}`);
    return r.json();
  }, { title: withSource ? 'Fetching source' : 'Reading node' });
}
