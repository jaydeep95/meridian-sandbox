/* ==========================================================================
   coverage_fix.js — the Fix flow on the Coverage screen.

   Three clicks, matching the approved design:

     Fix                              why this story reads as it does
     Generate evidences for coverage  per-criterion evidence, each with its own action
     Generate Test (per criterion)    the designed cases for THAT criterion

   ONE API CALL, THREE CLICKS. Designing per criterion would mean N calls, N
   caches and N chances to contradict each other about the same story. The first
   "Generate Test" designs the WHOLE story and keeps the result; the remaining
   criteria then render from it immediately. The interaction is per-criterion,
   the cost is per-story.

   Fix itself is free: POST /coverage/evidence is pure graph, so opening a story
   is never a bill and never a wait.

   Nothing here decides what "covered" means. Verdicts arrive precomputed from
   coverage_model on the server; three disagreeing implementations of that rule
   is the bug this whole layer sits downstream of.
   ========================================================================== */

import { esc } from './fabric.js';
import { SVC } from './service.js';

async function post(path, body){
  const r = await fetch(`${SVC}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `${path} failed: ${r.status}`);
  return data;
}

/** Open (or close) the Fix panel under one story row. */
export async function toggleFix(storyId, tr){
  const open = tr.nextElementSibling;
  if (open && open.classList.contains('fix-detail')){ open.remove(); return; }
  document.querySelectorAll('.fix-detail').forEach(r => r.remove());

  const row = document.createElement('tr');
  row.className = 'fix-detail';
  row.innerHTML = `<td colspan="6"><div class="fix-panel">
    <div class="fix-reason">Reading the graph…</div></div></td>`;
  tr.after(row);
  const panel = row.querySelector('.fix-panel');

  let ev;
  try {
    ev = await post('/coverage/evidence', { story: storyId });
  } catch (err){
    panel.innerHTML = `<div class="fix-reason" style="color:var(--red)">
      Could not reach the reasoning service — ${esc(err.message)}<br>
      Start it with <b>python reasoning_server.py --default-mode direct</b></div>`;
    return;
  }
  renderReason(panel, ev);
}

/* ------------------------------------------------ 1. why it reads that way */
function renderReason(panel, ev){
  const chips = [];
  if (ev.quality_flags?.length)
    chips.push(`<span class="fix-chip warn">requirement flagged: ${esc(ev.quality_flags.join(', '))}</span>`);
  if (ev.defects?.length)
    chips.push(`<span class="fix-chip warn">${ev.defects.length} defect(s): ${esc(ev.defects.join(', '))}</span>`);
  if (ev.criticality) chips.push(`<span class="fix-chip">criticality ${esc(ev.criticality)}</span>`);
  if (ev.priority) chips.push(`<span class="fix-chip">priority ${esc(ev.priority)}</span>`);

  panel.innerHTML = `
    <div class="fix-reason"><b>${esc(ev.story)}</b> — ${esc(ev.title)}<br>${esc(ev.reason)}</div>
    ${chips.length ? `<div class="fix-chips">${chips.join('')}</div>` : ''}
    <button class="btn-solid" id="ev-btn">Generate evidences for coverage</button>
    <div class="fix-hint">Please review and let me know your feedback</div>
    <div id="ac-area"></div>`;

  panel.querySelector('#ev-btn').onclick = () => renderEvidence(panel, ev);
}

/* -------------------------------------- 2. evidence per acceptance criterion */
function renderEvidence(panel, ev){
  const area = panel.querySelector('#ac-area');
  area.innerHTML = ev.acs.map(ac => `
    <div class="ac-evidence-block">
      <div class="ac-evidence-head">
        <span class="ac-id">${esc(ac.id)}</span>
        <span class="ac-kind">${esc(ac.kind || 'unspecified')}</span>
        <span class="ac-desc">${esc(ac.text)}</span>
      </div>
      <div class="ac-evidence-note${ac.warn ? ' warn' : ac.verdict === 'covered' ? ' ok' : ''}">
        <span class="dot"></span><span>${esc(ac.note)}</span>
      </div>
      <button class="btn-outline" data-gen="${esc(ac.id)}">Generate Test</button>
      <div id="tc-wrap-${esc(ac.id)}"></div>
    </div>`).join('');

  // Shared across criteria. It holds the in-flight PROMISE rather than the
  // result, so two quick clicks cannot start two calls.
  const cache = { promise: null };
  area.querySelectorAll('[data-gen]').forEach(btn => {
    btn.onclick = () => generateFor(panel, ev, btn, cache);
  });
}

/* ------------------------------------------- 3. cases for ONE criterion */
async function generateFor(panel, ev, btn, cache){
  const acId = btn.dataset.gen;
  const ac = ev.acs.find(a => a.id === acId);
  const wrap = panel.querySelector(`#tc-wrap-${CSS.escape(acId)}`);
  const first = !cache.promise;

  btn.disabled = true;
  btn.textContent = first ? 'Designing…' : 'Loading…';
  if (first){
    wrap.innerHTML = `<div class="ac-evidence-note"><span class="dot"></span>
      <span>Designing cases for all ${ev.acs.length} criteria in one call — 30–60s.
      The others then render immediately.</span></div>`;
  }

  let out;
  try {
    cache.promise = cache.promise || post('/coverage/design', { story: ev.story });
    out = await cache.promise;
  } catch (err){
    cache.promise = null;                       // let a retry through
    btn.disabled = false; btn.textContent = 'Generate Test';
    wrap.innerHTML = `<div class="ac-evidence-note warn"><span class="dot"></span>
      <span>${esc(err.message)}</span></div>`;
    return;
  }

  if (out.error){
    btn.disabled = false; btn.textContent = 'Generate Test';
    wrap.innerHTML = `<div class="ac-evidence-note warn"><span class="dot"></span>
      <span>${esc(out.error)}</span></div>`;
    return;
  }

  // Everything is already paid for, so render every criterion that got cases
  // rather than making each one be asked for again.
  for (const other of [...panel.querySelectorAll('[data-gen]')]){
    const id = other.dataset.gen;
    const cases = (out.cases || []).filter(c => c.ac === id);
    const target = panel.querySelector(`#tc-wrap-${CSS.escape(id)}`);
    other.remove();
    if (!cases.length){
      target.innerHTML = `<div class="ac-evidence-note warn"><span class="dot"></span>
        <span>No cases were designed for this criterion.</span></div>`;
      continue;
    }
    renderCases(target, ev.acs.find(a => a.id === id), cases);
  }
  summarise(panel, ev, out);
}

function summarise(panel, ev, out){
  if (panel.querySelector('.cov-achieved')) return;
  const byType = {};
  for (const c of out.cases) byType[c.type] = (byType[c.type] || 0) + 1;
  const techniques = [...new Set(out.cases.map(c => c.technique).filter(Boolean))];
  const covered = new Set(out.cases.map(c => c.ac)).size;

  // THE COVERAGE IS THE DELIVERABLE. This panel used to close on how long the
  // call took, and later on whether the automation went green -- both measure
  // the pipeline, not the work. This line is what a QA lead came for.
  const box = document.createElement('div');
  box.className = 'cov-achieved';
  box.innerHTML = `
    <div class="cov-achieved-head">
      <b>${covered}/${ev.acs.length} acceptance criteria now have designed test cases</b>
      <span class="qa-sub">${out.cases.length} cases · ${out.elapsed_s}s</span>
    </div>
    <div class="cov-achieved-row">
      ${['positive','negative','edge'].filter(k => byType[k]).map(k =>
        `<span class="tc-type tc-${k}">${byType[k]} ${k}</span>`).join('')}
    </div>
    ${techniques.length ? `<div class="cov-achieved-tech">Techniques applied:
      ${techniques.map(x => `<span class="fix-chip">${esc(x)}</span>`).join('')}</div>` : ''}`;
  panel.appendChild(box);
}

function renderCases(wrap, ac, cases){
  if (!wrap) return;
  wrap.innerHTML = `
    <div class="tc-table-wrap"><table class="tc-table">
      <thead><tr><th>Test ID</th><th>Type</th><th>Scenario</th><th>Test data</th>
        <th>Approach</th><th>Accept</th><th>Reject</th></tr></thead>
      <tbody>${cases.map(c => `
        <tr id="row-${esc(c.id)}">
          <td class="tc-id">${esc(c.id)}</td>
          <td><span class="tc-type tc-${esc(c.type)}">${esc(c.type)}</span></td>
          <td><div class="tc-title">${esc(c.title || '')}</div>
              <ol class="tc-steps">${(c.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol></td>
          <td>${esc(c.data || '')}</td>
          <!-- Approach leads with the AUTHORED technique from qa_lead.md, because
               that is what justifies the case existing. How it is driven is a
               detail underneath it. -->
          <td>${c.technique ? `<div class="tc-technique">${esc(c.technique)}</div>` : ''}
              <div class="tc-approach">${esc(c.approach || '')}</div></td>
          <td class="tc-decide"><input type="checkbox" data-accept="${esc(c.id)}"></td>
          <td class="tc-decide"><input type="checkbox" data-reject="${esc(c.id)}"></td>
        </tr>`).join('')}</tbody>
    </table></div>
    <div class="push-bar" data-push="${esc(ac.id)}">
      <span class="qa-sub">Decision recorded for ${esc(ac.id)}.</span>
      <div class="push-bar-actions">
        <button class="btn-outline" data-ado>Push to ADO</button>
        <button class="btn-solid" data-auto>Generate Test Automation</button>
        <button class="btn-solid" data-both>Both</button>
      </div>
    </div>`;

  const bar = wrap.querySelector('[data-push]');
  wrap.querySelectorAll('input[type=checkbox]').forEach(box => {
    box.onclick = () => {
      const id = box.dataset.accept || box.dataset.reject;
      const accept = wrap.querySelector(`[data-accept="${CSS.escape(id)}"]`);
      const reject = wrap.querySelector(`[data-reject="${CSS.escape(id)}"]`);
      if (box.checked) (box.dataset.accept ? reject : accept).checked = false;
      const tr = wrap.querySelector(`#row-${CSS.escape(id)}`);
      tr.classList.remove('row-accepted', 'row-rejected');
      if (accept.checked) tr.classList.add('row-accepted');
      if (reject.checked) tr.classList.add('row-rejected');
      bar.classList.toggle('show',
        wrap.querySelectorAll('input[type=checkbox]:checked').length > 0);
    };
  });

  const accepted = () => [...wrap.querySelectorAll('input[data-accept]:checked')]
    .map(b => cases.find(c => c.id === b.dataset.accept)).filter(Boolean);
  const push = () => alert(`${accepted().length} accepted case(s) for ${ac.id} would be `
      + 'pushed to Azure DevOps as work items.\nNot wired to a live ADO instance here.');
  const automate = () => {
    const picked = accepted();
    if (!picked.length){ alert('Accept at least one case first.'); return; }
    window.dispatchEvent(new CustomEvent('qcf:automate', { detail: { ac, cases: picked } }));
  };

  wrap.querySelector('[data-ado]').onclick = push;
  wrap.querySelector('[data-auto]').onclick = automate;
  wrap.querySelector('[data-both]').onclick = () => { push(); automate(); };
}
