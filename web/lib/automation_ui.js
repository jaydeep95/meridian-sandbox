/* ==========================================================================
   automation_ui.js — step 4: configure, generate, review, run.

   Listens for the qcf:automate event that coverage_fix.js raises when accepted
   cases are sent for automation, so the two halves of the flow stay decoupled.

   The spec is generated from the accepted manual steps PLUS the real routes and
   data-t selectors the inventory records for this surface. A spec written from
   the steps alone reads convincingly and fails on every locator.

   Play RUNS IT. There is no simulated player here: the result comes from
   Playwright's own JSON report, so it can fail, and a failure is the useful
   answer. The suite's baseURL is http://localhost:5173 with no webServer block,
   so when the app is not running the UI says exactly that instead of narrating
   a pass that never happened.
   ========================================================================== */

import { esc } from './fabric.js';
import { SVC } from './service.js';
import { renderTest } from './run_report.js';

let state = { story:null, cases:[], source:'', framework:'pw' };

// Matches the approved Configure-automation design: a framework list on the
// left, its configuration on the right. Only Playwright can be EXECUTED here,
// and the panel says so rather than letting someone pick a framework and
// discover that at the Play button.
const FRAMEWORKS = {
  pw: { name:'Playwright', tag:'PW', runnable:true,
    desc:'Generates TypeScript specs matching your existing page-object structure.',
    fields:[{ label:'Language', type:'select', options:['TypeScript','JavaScript','Python'] },
            { label:'Target repo', type:'text', value:'github.com/waynautic/meridian-e2e' },
            { label:'Browsers', type:'select', options:['Chromium only','Chromium + Firefox','All browsers'] }] },
  selenium: { name:'Selenium (Python)', tag:'SEL', runnable:false,
    desc:'Generates pytest-style Selenium scripts. Generated here, executed in your own runner.',
    fields:[{ label:'Test style', type:'select', options:['pytest','unittest'] },
            { label:'Target repo', type:'text', value:'github.com/waynautic/meridian-qa' },
            { label:'Driver', type:'select', options:['Chrome','Firefox','Remote grid'] }] },
  cypress: { name:'Cypress', tag:'CY', runnable:false,
    desc:'Generates Cypress specs in JavaScript. Generated here, executed in your own runner.',
    fields:[{ label:'Target repo', type:'text', value:'github.com/waynautic/meridian-e2e' },
            { label:'Config file', type:'text', value:'cypress.config.js' }] },
  existing: { name:'Existing framework', tag:'EX', runnable:false,
    desc:'Point at your current test repo — QCF inspects its conventions and matches them rather than imposing new ones.',
    fields:[{ label:'Repository URL', type:'text', value:'' },
            { label:'Access token', type:'password', value:'' }] },
};

function fieldsHtml(cfg){
  return cfg.fields.map(f => f.type === 'select'
    ? `<div class="field"><label>${esc(f.label)}</label><select>${
        f.options.map(o => `<option>${esc(o)}</option>`).join('')}</select></div>`
    : `<div class="field"><label>${esc(f.label)}</label>
         <input type="${esc(f.type)}" value="${esc(f.value || '')}"></div>`).join('');
}
async function post(path, body){
  const r = await fetch(`${SVC}${path}`, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { ok:r.ok, data };
}

export function mountAutomation(){
  window.addEventListener('qcf:automate', e => open(e.detail));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
}

function shell(id, title, sub, bodyHtml){
  document.getElementById(id)?.remove();
  const el = document.createElement('div');
  el.className = 'modal-overlay open';
  el.id = id;
  el.onclick = ev => { if (ev.target === el) el.remove(); };
  el.innerHTML = `<div class="modal-box" style="height:auto;max-height:86vh">
    <div class="modal-header">
      <div><h3>${esc(title)}</h3><p id="${id}-sub">${sub}</p></div>
      <div class="icon-btn" data-x title="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M6 6l12 12M18 6L6 18"/></svg></div>
    </div>
    <div class="modal-body" style="${id === 'automate-modal' ? '' : 'flex-direction:column;padding:18px 22px;overflow-y:auto'}">
      ${bodyHtml}</div></div>`;
  document.body.appendChild(el);
  el.querySelector('[data-x]').onclick = () => el.remove();
  return el;
}

const closeAll = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());

/* ---------------------------------------------------------- 1. configure */
function open({ ac, cases }){
  state = { story: ac.id.replace(/-AC\d+$/, ''), ac, cases, source:'', framework:'pw' };
  const el = shell('automate-modal', 'Configure automation',
    `${cases.length} accepted case(s) for <b>${esc(ac.id)}</b>. `
    + 'Project default is Playwright · TypeScript. Override below for this run only.',
    `<div class="fw-panes">
       <div class="connector-list" id="fw-list">
         <div class="connector-group-label">Framework</div>
         ${Object.entries(FRAMEWORKS).map(([k, f]) => `
           <div class="connector-item${k === 'pw' ? ' selected' : ''}" data-fw="${k}">
             <div class="c-tag">${esc(f.tag)}</div>
             <div class="c-name">${esc(f.name)}</div>
             ${f.runnable ? '<div class="c-badge">Default</div>' : ''}
           </div>`).join('')}
       </div>
       <div class="connector-config" id="fw-config"></div>
     </div>`);

  const paint = key => {
    const cfg = FRAMEWORKS[key];
    el.querySelector('#fw-config').innerHTML = `
      <div class="cc-header">
        <div class="cc-tag-row"><div class="c-tag">${esc(cfg.tag)}</div><h4>${esc(cfg.name)}</h4></div>
        <p>${esc(cfg.desc)}</p>
      </div>
      <div class="cc-fields">${fieldsHtml(cfg)}
        ${cfg.runnable ? '' : `<div class="ac-evidence-note warn"><span class="dot"></span>
          <span>This build can generate ${esc(cfg.name)} but only executes Playwright.</span></div>`}
      </div>
      <div class="cc-footer">
        <button class="btn-secondary" data-cancel>Cancel</button>
        <button class="btn-primary-inline" data-gen>Generate tests</button>
      </div>`;
    el.querySelector('[data-cancel]').onclick = () => el.remove();
    el.querySelector('[data-gen]').onclick = () => generate(el);
  };

  el.querySelectorAll('[data-fw]').forEach(item => item.onclick = () => {
    el.querySelectorAll('[data-fw]').forEach(i => i.classList.remove('selected'));
    item.classList.add('selected');
    state.framework = item.dataset.fw;
    paint(item.dataset.fw);
  });
  paint('pw');
}
/* ----------------------------------------------------------- 2. generate */
async function generate(el){
  const btn = el.querySelector('[data-gen]');
  btn.disabled = true; btn.textContent = 'Generating…';
  const sub = el.querySelector('#automate-modal-sub');
  const started = Date.now();
  const tick = setInterval(() => {
    sub.textContent = `writing the spec against the real selectors — ${
      Math.round((Date.now() - started) / 1000)}s`;
  }, 1000);

  const { ok, data } = await post('/automation/generate',
    { story: state.story, cases: state.cases });
  clearInterval(tick);

  if (!ok || data.error){
    btn.disabled = false; btn.textContent = 'Generate spec';
    sub.innerHTML = `<span style="color:var(--red)">${esc(data.error || 'generation failed')}</span>`;
    return;
  }
  state.source = data.source;
  el.remove();
  review(data);
}

/* ------------------------------------------------------------- 3. review */
function review(data){
  const s = data.surface || {};
  // Surfaced BEFORE the run, not discovered after it.
  const willSkip = data.will_skip || {};
  const skipCount = Object.keys(willSkip).length;
  const el = shell('review-modal', 'Review generated spec',
    `Generated for <b>${esc(state.ac.id)}</b> in ${data.elapsed_s}s`
    + (s.exemplar_path ? `, styled on <code>${esc(s.exemplar_path)}</code>` : '') + '.',
    `<div class="fix-chips" style="margin-bottom:10px">
       ${(s.routes || []).map(r => `<span class="fix-chip">${esc(r)}</span>`).join('')}
       ${(s.selectors || []).slice(0, 6).map(x => `<span class="fix-chip">${esc(x)}</span>`).join('')}
     </div>
     ${skipCount ? `<div class="run-skipwhy" style="margin-bottom:10px">
        <b>${skipCount} of ${state.cases.length} case(s) cannot be automated against this
        surface</b> and will report as skipped. The generator is not allowed to invent a
        selector, so it records what is missing instead:
        <ul style="margin:6px 0 0 16px;padding:0">${Object.entries(willSkip).slice(0,6)
          .map(([k, v]) => `<li>${esc(k.split(' ')[0])} — ${esc(v)}</li>`).join('')}</ul>
       </div>` : ''}
     <pre class="mono spec-code" id="spec-code">${esc(state.source)}</pre>
     <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
       <button class="btn-secondary" data-copy>Copy</button>
       <button class="btn-solid" data-watch>▶ Play — run it on the real UI</button>
       <button class="btn-outline" data-play style="border-color:var(--teal-600);color:var(--teal-700)">Run headless</button>
     </div>
     <div id="run-out"></div>`);

  el.querySelector('[data-copy]').onclick = () =>
    navigator.clipboard.writeText(state.source);
  el.querySelector('[data-play]').onclick = () => play(el, false);
  // Watching opens the real browser Playwright drives, stepping through at a
  // pace a person can follow, and closes it when the run ends. Same execution,
  // same report -- the difference is whether anyone can see it happen.
  el.querySelector('[data-watch]').onclick = () => play(el, true);
}

/* ---------------------------------------------------------------- 4. run */
async function play(el, watch){
  // WHICHEVER BUTTON WAS PRESSED. This always grabbed [data-play], so pressing
  // Play relabelled the headless button and the modal showed two identical
  // 'Play' buttons.
  const btn = el.querySelector(watch ? '[data-watch]' : '[data-play]');
  const out = el.querySelector('#run-out');
  const other = el.querySelector(watch ? '[data-play]' : '[data-watch]');
  btn.disabled = true; if (other) other.disabled = true;
  btn.textContent = watch ? 'Watching…' : 'Running…';
  const started = Date.now();
  out.innerHTML = `<div class="run-note">
    ${watch ? 'a browser window is opening — it will step through each case, then close'
         : 'executing with Playwright — this is a real run against localhost:5173…'}</div>`;
  const tick = setInterval(() => {
    out.querySelector('.run-note').textContent =
      `executing with Playwright — ${Math.round((Date.now() - started) / 1000)}s`;
  }, 1000);

  const { data } = await post('/automation/run',
    { story: state.ac.id, source: state.source, watch: !!watch });
  clearInterval(tick);
  btn.disabled = false; if (other) other.disabled = false;
  btn.textContent = watch ? '▶ Play — run it on the real UI' : 'Run headless';

  if (data.app_down){
    out.innerHTML = `<div class="run-note err"><b>The app is not running.</b><br>
      ${esc(data.error)}</div>`;
    return;
  }
  if (data.error){
    out.innerHTML = `<div class="run-note err">${esc(data.error)}</div>`
      + (data.stderr ? `<pre class="mono spec-code">${esc(data.stderr)}</pre>` : '');
    return;
  }

  // A skipped test is a test.fixme() the generator raised deliberately rather
  // than inventing a selector. Green when nothing FAILED.
  const allPassed = data.failed === 0 && data.total > 0;
  const pending = data.pending || 0;
  const skipped = data.skipped || 0;
  out.innerHTML = `
    <div class="run-summary ${allPassed ? 'pass' : 'fail'}">
      ${data.passed}/${data.total} passed${data.failed ? ` · ${data.failed} failed` : ''}${pending ? ` · ${pending} awaiting implementation` : ''}${skipped ? ` · ${skipped} skipped (no selector exposes it)` : ''} · ${data.elapsed_s}s
      <span class="qa-sub" style="margin-left:8px">${esc(data.spec_path || '')}</span>
    </div>
    ${(data.tests || []).map(t => renderTest(t)).join('')}
    ${data.saved ? `<div class="qa-sub" style="margin-top:10px">Saved as
       <a href="qa-reports.html#${encodeURIComponent(data.saved.id)}">${esc(data.saved.id)}</a>
       — openable later if a live run misbehaves.</div>` : ''}`;
}
