/* ==========================================================================
   service.js — client for the local reasoning service (reasoning_server.py).

   The service is optional everywhere. If it is down, every screen still works
   from the deterministic fabric; only the prose narration is lost.
   ========================================================================== */

export const SVC = 'http://localhost:8077';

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

/* Which answering mode /ask uses. Persisted so a demo does not silently revert
   to the other one on a page change -- the two answer the same question very
   differently and finding out mid-sentence is the wrong time. */
const MODE_KEY = 'qcf.mode';
export function mode(){ return localStorage.getItem(MODE_KEY) || 'graph'; }
export function setMode(next){ localStorage.setItem(MODE_KEY, next); }
export function directAvailable(){ return !!state.health?.direct_mode?.available; }

export async function ask(question, opts = {}){
  const chosen = opts.mode || mode();
  const r = await fetch(`${SVC}/ask`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    // brief keeps the report inside its token budget: the full contract wants
    // more than 6k output tokens and comes back truncated mid-sentence.
    body: JSON.stringify({ question, mode: chosen, brief: true }),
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

export async function node(id, withSource){
  const r = await fetch(`${SVC}/node/${encodeURIComponent(id)}${withSource ? '?source=1' : ''}`);
  if (!r.ok) throw new Error(`node failed: ${r.status}`);
  return r.json();
}
