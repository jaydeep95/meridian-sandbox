/* ==========================================================================
   activity.js — the "the service is working" indicator.

   Every reasoning-service call that can take more than an instant runs through
   here, so a click never leaves the screen silent while a model call is in
   flight.

   WHAT THE STAGES ARE, AND WHAT THEY ARE NOT.
   The service answers with a single JSON response; it does not stream progress.
   So the stage a call is "on" is NOT measured — it is the published pipeline for
   that route, advanced on a timer. That is honest about the ORDER of work, which
   is fixed and worth showing, and makes no claim about where the server is right
   now. The panel says so in as many words rather than implying live telemetry.

   The elapsed counter IS real, and the final stage holds until the response
   actually lands, so a slow call reads as slow rather than as finished.
   ========================================================================== */

import { esc } from './fabric.js';

/* Per-route pipelines. Each entry is the work the server actually performs for
   that route, in order — taken from the endpoint, not invented for the UI.
   Adding a route here is all a new flow needs to get an indicator. */
export const STAGES = {
  '/ask': [
    'Understanding the question',
    'Planning the graph traversal',
    'Retrieving the nodes it needs',
    'Reasoning over the evidence',
    'Checking confidence and citations',
  ],
  '/coverage/evidence': [
    'Reading the story and its criteria',
    'Walking coverage edges',
    'Classifying the evidence',
  ],
  '/coverage/design': [
    'Collecting the uncovered criteria',
    'Selecting the applicable test techniques',
    'Drafting the test cases',
    'Checking them against the criteria',
  ],
  '/impact/analyze': [
    'Resolving the changed code nodes',
    'Traversing the blast radius',
    'Grading each hop by evidence',
    'Assembling the QA assessment',
  ],
  '/impact/plan': [
    'Reading the impacted set',
    'Weighing regression scope',
    'Writing the recommendation',
  ],
  '/automation/generate': [
    'Reading the test case and its surfaces',
    'Resolving selectors from the code graph',
    'Generating the spec',
  ],
  '/automation/run': [
    'Writing the spec to disk',
    'Starting Playwright',
    'Waiting for the run to finish',
  ],
  '/node': [
    'Locating the node',
    'Reading the source file',
  ],
};

/* Default heading per route, so a call site that passes no title still says
   something useful rather than "Reasoning service". */
export const TITLES = {
  '/ask':                 'Answering',
  '/coverage/evidence':   'Reading coverage evidence',
  '/coverage/design':     'Designing test cases',
  '/impact/analyze':      'Analysing impact',
  '/impact/plan':         'Planning regression scope',
  '/impact/changes':      'Reading recent changes',
  '/automation/generate': 'Generating automation',
  '/automation/run':      'Running Playwright',
  '/node':                'Reading node',
};

const DEFAULT_STAGES = ['Contacting the reasoning service', 'Working'];
const STAGE_MS = 1400;          // how long each stage is shown before the next

let host = null, live = 0;

function ensureHost(){
  if (host) return host;
  host = document.createElement('div');
  host.id = 'activity-host';
  document.body.appendChild(host);
  return host;
}

/**
 * Show an indicator for the lifetime of one service call.
 *
 * @param {string}   route  the endpoint, used to pick the pipeline
 * @param {Function} work   () => Promise — the call itself
 * @param {object}   [opts] { title, stages }
 */
export async function track(route, work, opts = {}){
  const stages = opts.stages || STAGES[route] || DEFAULT_STAGES;
  const card = document.createElement('div');
  card.className = 'activity-card';
  card.innerHTML = `
    <div class="activity-head">
      <span class="activity-spin"></span>
      <span class="activity-title">${esc(opts.title || TITLES[route] || 'Reasoning service')}</span>
      <span class="activity-elapsed" data-el>0.0s</span>
    </div>
    <div class="activity-stage" data-stage>${esc(stages[0])}</div>
    <div class="activity-steps" data-steps>${
      stages.map((s, i) => `<span class="activity-dot${i ? '' : ' on'}"></span>`).join('')}</div>
    <div class="activity-note">Pipeline stages for this endpoint, shown in order.
      The service returns one response, so timing here is indicative.</div>`;

  ensureHost().appendChild(card);
  live++;

  const t0 = performance.now();
  const elEl = card.querySelector('[data-el]');
  const stEl = card.querySelector('[data-stage]');
  const dots = [...card.querySelectorAll('.activity-dot')];
  let idx = 0;

  const tick = setInterval(() => {
    elEl.textContent = `${((performance.now() - t0) / 1000).toFixed(1)}s`;
  }, 100);
  // hold on the last stage: the call is still out, and skipping past it would
  // read as finished when it is not
  const step = setInterval(() => {
    if (idx >= stages.length - 1) return;
    idx++;
    stEl.textContent = stages[idx];
    dots.forEach((d, i) => d.classList.toggle('on', i <= idx));
  }, STAGE_MS);

  const close = (failed, msg) => {
    clearInterval(tick); clearInterval(step);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    card.classList.add(failed ? 'failed' : 'done');
    stEl.textContent = failed ? (msg || 'Failed') : `Done in ${secs}s`;
    dots.forEach(d => d.classList.add('on'));
    setTimeout(() => {
      card.classList.add('out');
      setTimeout(() => { card.remove(); if (--live <= 0) live = 0; }, 260);
    }, failed ? 3200 : 700);
  };

  try {
    const out = await work();
    close(false);
    return out;
  } catch (err) {
    // an aborted call is the user's own doing, not a service failure
    close(true, err?.name === 'AbortError' ? 'Cancelled' : (err?.message || 'Failed').slice(0, 90));
    throw err;
  }
}

export const busy = () => live > 0;
