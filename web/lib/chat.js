/* ==========================================================================
   chat.js — the floating assistant. Present on every authenticated screen.

   Two interaction patterns, per the UX spec:
     1. NAVIGATE + POPULATE (Coverage, Impact) — reply plus an action chip.
        Clicking it closes the panel and navigates with the filter applied.
        No state persists in chat; the screen owns it once you land.
     2. NAVIGATE + BUILD (Automation) — no checklist inside the bubble. It
        navigates to the Automation queue pre-filtered to that PBI's gaps;
        the checkboxes live on the screen.

   Graph questions go to the reasoning service. On the QCF console the answer's
   ids are live handles onto the canvas; elsewhere they navigate to it.
   ========================================================================== */

import { esc, kindOf, isCodeKind } from './fabric.js';
import * as service from './service.js';

const ID_RE = /\b(?:PBI-\d{3}(?:-AC\d+)?|TC-\d{3}|PW-\d{3}|DEF-\d{3}|WF-[A-Z][A-Z-]*)\b|code:[^\s,;]+/gi;

/* Navigation intents are matched BEFORE the reasoning service is consulted:
   "show me coverage" is a request to go somewhere, not a graph question. */
const ROUTES = [
  // THERE IS NO LONGER AN ACTION HANDOFF. This list used to carry an entry with
  // action:true that answered "write test cases" with "go to the Automation
  // screen" and never called the service. Every question now reaches the
  // reasoning engine and the engine's answer is what you see; these routes only
  // offer a screen alongside an answer, and only when you asked to GO somewhere.
  // Navigation only. "open automation queue" should still land on the screen;
  // "write a playwright spec for TC-027" is a question and goes to the engine.
  // The short-circuit above requires isPureNav, so this entry cannot swallow an
  // authoring request the way its action:true predecessor did.
  { id:'automation', test:/automation|automate|playwright|page ?object/i,
    reply:'Opening the automation queue.',
    chip:'Open Automation queue ▸', href:'qa-automation.html',
    param:(ids) => ids.length ? `?seed=${encodeURIComponent(ids[0])}` : '' },
  { id:'impact', test:/impact|blast radius|if i change|if we change|regression|ripple|downstream/i,
    reply:'I can trace the blast radius of a change.',
    chip:'Open Impact Analysis ▸', href:'qa-impact.html',
    param:(ids) => { const c = ids.find(i => isCodeKind(kindOf(i))); return c ? `?seed=${encodeURIComponent(c)}` : ''; } },
  { id:'coverage', test:/coverage|covered|uncovered|untested|no test|gap|risk rank/i,
    reply:'Here’s the coverage baseline for Meridian.',
    chip:'Open Coverage ▸', href:'qa-coverage.html',
    param:(ids, text) => /uncovered|no test|untested|gap/i.test(text) ? '?filter=uncovered' : '' },
  { id:'trace', test:/trace|traceability|lineage|end to end|graph|show me pbi/i,
    reply:'Opening traceability for that.',
    chip:'Open Traceability ▸', href:'qcf-console.html',
    param:(ids) => ids.length ? `?pbi=${encodeURIComponent(ids[0])}` : '' },
];

/* A route keyword alone does not mean "take me there". "show me coverage" is a
   navigation request; "which requirements have no test coverage?" is a question
   that happens to contain the word. Only the first kind short-circuits — the
   second gets a real answer, with the chip offered underneath it. */
const PURE_NAV = /^\s*(?:please\s+)?(?:show|open|go\s+to|take\s+me\s+to|jump\s+to|navigate\s+to|switch\s+to|launch|view|display)\b/i;
const BARE_SCREEN = /^\s*(?:the\s+)?(?:coverage|impact(?:\s+analysis)?|automation(?:\s+queue)?|traceability|graph)\s*(?:screen|page|view|queue|tab)?\s*[?.!]?\s*$/i;
const isPureNav = t => PURE_NAV.test(t) || BARE_SCREEN.test(t);

const SUGGESTIONS = [
  'which requirements have no test coverage?',
  'critical stories nobody tests',
  'which specs should we retire?',
  'let’s automate the biggest gap',
  'impact of changing ExposureCalcService',
];

let cfg = {};
let body, panel;

export function mountChat(options = {}){
  cfg = options;

  const fab = document.createElement('button');
  fab.className = 'chat-fab'; fab.id = 'chat-fab'; fab.title = 'Ask QCF';
  fab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
    + '<path d="M12 2l1.9 5.8L20 10l-6.1 2.2L12 18l-1.9-5.8L4 10l6.1-2.2L12 2z"/></svg>';
  document.body.appendChild(fab);

  panel = document.createElement('div');
  panel.className = 'chat-panel'; panel.id = 'chat-panel';
  panel.innerHTML = `
    <div class="chat-head"><span>Ask QCF</span>
      <span class="tag" id="chat-mode" title="graph: traverses to a deterministic finding. direct: reads the whole estate and verifies its citations.">deterministic</span>
      <button class="x" id="chat-x">×</button></div>
    <div class="chat-body" id="chat-body"></div>
    <div class="chat-chips" id="chat-chips"></div>
    <form class="chat-input-row" id="chat-form">
      <input type="text" id="chat-input" placeholder="e.g. let's cover the biggest gap and automate it" />
      <button type="submit">➤</button>
    </form>`;
  document.body.appendChild(panel);
  body = document.getElementById('chat-body');

  fab.onclick = () => { panel.classList.add('open'); fab.style.display = 'none'; if (!body.dataset.init) greet(); };
  document.getElementById('chat-x').onclick = close;
  document.getElementById('chat-form').onsubmit = e => {
    e.preventDefault();
    const input = document.getElementById('chat-input');
    const text = input.value.trim(); input.value = '';
    if (text) ask(text);
  };

  // MODE TOGGLE. Clicking the tag swaps how the next question is answered, and
  // the choice persists -- a session that silently reverted between questions would
  // be worse than having no toggle at all. Direct mode is offered only when the
  // service reports a reachable Claude client, because it cannot work without one.
  const modeTag = document.getElementById('chat-mode');
  const paintMode = () => {
    const direct = service.mode() === 'direct';
    const ready = service.directAvailable();
    modeTag.textContent = direct ? 'whole estate' : 'deterministic';
    modeTag.style.cursor = ready ? 'pointer' : 'default';
    modeTag.style.opacity = ready ? '1' : '0.55';
    modeTag.title = !ready
      ? 'direct mode needs a reachable Claude client — serving graph mode'
      : direct
        ? 'Direct: reads the whole estate and verifies every relationship it cites. '
          + 'Slower. Click for graph mode.'
        : 'Graph: traverses to a deterministic finding, then rewords it. '
          + 'Fast. Click to read the whole estate instead.';
  };
  modeTag.onclick = () => {
    if (!service.directAvailable()) return;
    service.setMode(service.mode() === 'direct' ? 'graph' : 'direct');
    paintMode();
    msg('bot', `Answering mode: <b>${service.mode() === 'direct'
      ? 'direct — the whole estate, with citations checked'
      : 'graph — a deterministic traversal'}</b>.`);
  };
  paintMode();
  service.onStatus(paintMode);   // repaint when /health arrives or the service drops

  const chips = document.getElementById('chat-chips');
  for (const s of SUGGESTIONS){
    const b = document.createElement('button');
    b.className = 'qchip'; b.textContent = s;
    b.onclick = () => ask(s);
    chips.appendChild(b);
  }
}

function close(){
  panel.classList.remove('open');
  document.getElementById('chat-fab').style.display = '';
}

function greet(){
  body.dataset.init = '1';
  msg('bot', 'Ask about coverage, impact, automation, or a specific PBI. '
    + 'Answers come from the graph — the model only words them. '
    + '<b>Click any id to jump to it.</b>');
}

function msg(who, html){
  const d = document.createElement('div');
  d.className = 'chat-msg ' + who;
  d.innerHTML = html;
  body.appendChild(d);
  body.scrollTop = body.scrollHeight;
  return d;
}

function actionChip(label, href){
  const a = document.createElement('a');
  a.className = 'chat-action-chip';
  a.textContent = label;
  a.href = href;
  a.onclick = () => close();          // the screen owns the state once you land
  body.appendChild(a);
  body.scrollTop = body.scrollHeight;
}

let inflight = null;   // AbortController for the request being waited on

async function ask(text){
  // A user message is clickable to load it back into the input. Retyping a
  // 90-character question to change one word is the kind of friction that shows
  // on stage, and every re-ask in direct mode costs real money -- so editing
  // beats retyping twice over.
  const mine = msg('user', esc(text)
    + '<button class="editbtn" title="edit this question">edit</button>');
  mine.querySelector('.editbtn').onclick = () => {
    const input = document.getElementById('chat-input');
    input.value = text;
    input.focus();
    input.setSelectionRange(text.length, text.length);
  };
  const ids = [...new Set((text.match(ID_RE) || []))];

  const route = ROUTES.find(r => r.test.test(text));
  const here = location.pathname.split('/').pop();
  // no point offering a chip to the screen you are already looking at
  const chipHref = route && here !== route.href
    ? route.href + (route.param?.(ids, text) || '') : null;
  // Only offered when the question was a request to GO somewhere. Appending
  // "Open Coverage" to every answered question reads as the assistant deflecting
  // to a screen instead of answering, which is what it used to do.
  const offerChip = (navOnly) => { if (chipHref && navOnly) actionChip(route.chip, chipHref); };

  // 1. pure navigation, or an action no primitive can answer — go there directly
  if (route && chipHref && isPureNav(text)){
    msg('bot', esc(route.reply));
    offerChip(true);
    return;
  }

  // 2. everything else is a real question: answer it, then offer the chip too
  if (!service.state.up){
    msg('bot', '<span style="color:var(--red)">The reasoning service is offline.</span> '
      + 'Start it with <b>python reasoning_server.py</b>'
      + (chipHref ? ' — or jump straight to the screen:' : '.'));
    offerChip(true);
    return;
  }
  // Direct mode reads the whole estate and takes tens of seconds; graph mode is
  // a traversal and is quick. Saying which is running, and that it is slow,
  // is the difference between waiting and assuming it has hung.
  const chosen = service.mode();
  const pending = msg('bot', (chosen === 'direct'
      ? '<span style="color:var(--text-500)">reading the whole estate — this takes '
        + '30–60s…</span>'
      : '<span style="color:var(--text-500)">asking the reasoning service…</span>')
    + ' <button class="stopbtn">stop</button>');

  // STOP stops the browser waiting. It does NOT cancel the model, which keeps
  // generating and is still billed -- a request in flight cannot be recalled,
  // and a button that implied otherwise would be lying about what it did.
  inflight = new AbortController();
  pending.querySelector('.stopbtn').onclick = () => inflight?.abort();

  try {
    const res = await service.ask(text, { signal: inflight.signal });
    pending.remove();
    renderAnswer(res);
  } catch (err) {
    pending.remove();
    if (err?.name === 'AbortError'){
      msg('bot', '<span style="color:var(--text-500)">Stopped waiting.</span>'
        + '<div class="planline warn">The request was already sent, so it still '
        + 'completes and is still billed. Nothing was cancelled at the model.</div>');
    } else {
      msg('bot', '<span style="color:var(--red)">The reasoning service did not answer.</span>'
        + (err?.message ? `<div class="planline warn">${esc(err.message)}</div>` : ''));
    }
  } finally {
    inflight = null;
  }
  offerChip(false);
}

/* The engine answers in plain text with section names on their own lines, which
   is what its prompt asks for. esc() alone put that through innerHTML, where
   HTML collapses every newline -- a four-section test-design report arrived as
   one unbroken paragraph with the headings buried mid-sentence. It was not that
   the engine failed to write the cases; you could not SEE them.

   The engine tells us which sections it asked for (output_sections), so headings
   are matched rather than guessed. Everything else keeps its line breaks. */
function renderReport(text, sections){
  const known = new Set((sections || []).map(s => s.toLowerCase().replace(/[^a-z]/g, '')));
  const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
  const out = [];
  for (const raw of String(text).split(/\r?\n/)){
    const line = raw.trimEnd();
    const bare = line.trim().replace(/:$/, '');
    if (bare && known.has(norm(bare))){
      out.push(`<div class="rsec">${esc(bare)}</div>`);
    } else if (!line.trim()){
      out.push('<div class="rgap"></div>');
    } else {
      out.push(`<div class="rline">${esc(line)}</div>`);
    }
  }
  return out.join('');
}

function renderAnswer(res){
  // answer_prose is the model's wording; summary is the deterministic sentence it
  // was asked to reword. If the fabrication guard rejected it, they are identical.
  const prose = res.answer_prose || res.summary || '';
  let html = renderReport(prose, res.output_sections);

  const plan = res.plan || {};
  if (plan.primitive){
    const via = plan.source === 'llm' ? 'llm plan' : plan.source === 'keyword' ? 'keyword route' : 'fallback';
    const params = Object.keys(plan.params || {}).filter(k => k !== 'entity')
      .map(k => `${k}=${plan.params[k]}`).join(' ');
    html += `<div class="planline">${esc(plan.primitive)}`
      + (plan.params?.entity ? ` · ${esc(plan.params.entity)}` : '')
      + (params ? ` · ${esc(params)}` : '')
      + (plan.then ? ` → filter ${esc(Object.entries(plan.then.params || {}).map(([k, v]) => `${k}=${v}`).join(' '))}` : '')
      + ` · ${via}</div>`;
  }
  // DIRECT MODE: the citation check is the reason to believe the answer, so it
  // belongs on screen and not in a payload nobody opens. A rejected citation is
  // shown rather than hidden -- there is no deterministic answer to fall back to
  // here, and a report with two claims flagged is more useful than no report.
  const v = res.verification;
  if (v){
    const cls = v.cited === 0 ? 'warn' : v.ok ? '' : 'warn';
    html += `<div class="planline ${cls}">`
      + (v.cited === 0
          ? 'no relationships cited — nothing to verify'
          : `${v.verified}/${v.cited} cited relationships verified against the graph`)
      + (v.truncated ? ' · answer hit its length limit' : '') + '</div>';
    for (const rej of (v.rejected || []).slice(0, 4))
      html += `<div class="planline warn">unverified: ${esc(rej.edge)} — ${esc(rej.reason)}</div>`;
    for (const problem of (v.arithmetic || []))
      html += `<div class="planline warn">${esc(problem)}</div>`;
  }
  if (res.narration_rejected && !v)
    html += '<div class="planline warn">narration failed verification — showing the deterministic answer</div>';
  if (res.answer_prose && res.summary && res.answer_prose !== res.summary)
    html += `<div class="planline">source of truth: ${esc(res.summary)}</div>`;

  const ids = (res.entities || []).map(e => e.id).filter(id => !String(id).startsWith('file:'));
  if (ids.length){
    html += '<div class="ids">'
      + ids.slice(0, 40).map(id => `<span class="idchip" data-id="${esc(id)}">${esc(id)}</span>`).join('')
      + (ids.length > 40 ? ` …+${ids.length - 40}` : '') + '</div>';
    if (cfg.onHighlight) html += `<button class="hl">◉ Highlight all in graph (${ids.length})</button>`;
  }

  const el = msg('bot', html);
  el.querySelectorAll('.idchip').forEach(chip => {
    chip.onclick = () => {
      const id = chip.dataset.id;
      if (cfg.onEntity){ close(); cfg.onEntity(id); }        // QCF console: focus on canvas
      else location.href = `qcf-console.html?pbi=${encodeURIComponent(id)}`;
    };
  });
  el.querySelector('.hl')?.addEventListener('click', () => { close(); cfg.onHighlight(ids); });
}
