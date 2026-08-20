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

export async function ask(question){
  const r = await fetch(`${SVC}/ask`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ question }),
  });
  if (!r.ok) throw new Error(`ask failed: ${r.status}`);
  return r.json();
}

export async function node(id, withSource){
  const r = await fetch(`${SVC}/node/${encodeURIComponent(id)}${withSource ? '?source=1' : ''}`);
  if (!r.ok) throw new Error(`node failed: ${r.status}`);
  return r.json();
}
