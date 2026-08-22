/* ==========================================================================
   coverage_fix.js — the Fix flow on the Coverage screen.

   Fix expands the row in place and answers one question: why does this story
   read the way it does? That comes from POST /coverage/evidence, which is pure
   graph — instant, free, and it works with no Claude client at all. Opening a
   story is never a bill and never a wait.

   "Design test cases" is the expensive step, and it is behind a second explicit
   click for exactly that reason. It is ONE call for the whole story
   (POST /coverage/design), not one per acceptance criterion: per-criterion calls
   meant N caches, N chances to contradict each other about the same story, and
   N times the money.

   Nothing here decides what "covered" means. The verdicts arrive precomputed
   from coverage_model on the server; three disagreeing implementations of that
   rule is the bug this whole layer exists downstream of.
   ========================================================================== */

import { esc } from './fabric.js';
import { SVC } from './service.js';

const TYPE_LABEL = { positive: 'positive', negative: 'negative', edge: 'edge' };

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
  const existing = tr.nextElementSibling;
  if (existing && existing.classList.contains('fix-detail')){
    existing.remove();
    return;
  }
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
  renderEvidence(panel, ev);
}

function renderEvidence(panel, ev){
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
    <div class="ac-list">${ev.acs.map(ac => `
      <div class="ac-evidence-block">
        <div class="ac-evidence-head">
          <span class="ac-id">${esc(ac.id)}</span>
          <span class="ac-kind">${esc(ac.kind || 'unspecified')}</span>
          <span class="ac-desc">${esc(ac.text)}</span>
        </div>
        <div class="ac-evidence-note${ac.warn ? ' warn' : ac.verdict === 'covered' ? ' ok' : ''}">
          <span class="dot"></span><span>${esc(ac.note)}</span>
        </div>
        <div id="tc-wrap-${esc(ac.id)}"></div>
      </div>`).join('')}</div>
    <div class="fix-actions">
      <button class="btn-solid" id="design-btn">Generate evidences for coverage</button>
      <span class="fix-hint">One call covers every criterion. Takes 30–60s and
        uses the Claude API; the evidence above was free.</span>
    </div>`;

  panel.querySelector('#design-btn').onclick = () => design(panel, ev);
}

async function design(panel, ev){
  const btn = panel.querySelector('#design-btn');
  const hint = panel.querySelector('.fix-hint');
  btn.disabled = true;
  btn.textContent = 'Designing…';
  const started = Date.now();
  const tick = setInterval(() => {
    hint.textContent = `designing across ${ev.acs.length} criteria — ${
      Math.round((Date.now() - started) / 1000)}s`;
  }, 1000);

  let out;
  try {
    out = await post('/coverage/design', { story: ev.story });
  } catch (err){
    clearInterval(tick);
    btn.disabled = false; btn.textContent = 'Generate evidences for coverage';
    hint.innerHTML = `<span style="color:var(--red)">${esc(err.message)}</span>`;
    return;
  }
  clearInterval(tick);
  btn.remove();

  if (out.error){
    hint.innerHTML = `<span style="color:var(--red)">${esc(out.error)}</span>`;
    return;
  }

  // Group by criterion so each table sits under the evidence it answers, rather
  // than one flat list that makes the reader do the matching.
  const byAc = new Map();
  for (const c of out.cases){
    if (!byAc.has(c.ac)) byAc.set(c.ac, []);
    byAc.get(c.ac).push(c);
  }

  for (const ac of ev.acs){
    const wrap = panel.querySelector(`#tc-wrap-${CSS.escape(ac.id)}`);
    if (!wrap) continue;
    const cases = byAc.get(ac.id) || [];
    if (!cases.length){
      wrap.innerHTML = `<div class="ac-evidence-note warn"><span class="dot"></span>
        <span>No cases were designed for this criterion.</span></div>`;
      continue;
    }
    renderCases(wrap, ac, cases);
  }

  // THE COVERAGE IS THE DELIVERABLE. This panel used to end on how long the
  // call took, and later on whether the automation went green -- both of which
  // measure the pipeline rather than the work. What a QA lead came here for is
  // this: every criterion now has designed cases, typed, each justified by a
  // technique from their own skill document. Execution is evidence that the
  // automation is real, not the verdict on the coverage.
  const byType = {};
  for (const c of out.cases) byType[c.type] = (byType[c.type] || 0) + 1;
  const techniques = [...new Set(out.cases.map(c => c.technique).filter(Boolean))];
  const missing = (out.uncovered_by_design || []).length;
  const done = ev.acs.length - missing;

  hint.innerHTML = `
    <div class="cov-achieved">
      <div class="cov-achieved-head">
        <b>${done}/${ev.acs.length} acceptance criteria now have designed test cases</b>
        <span class="qa-sub">${out.cases.length} cases · ${out.elapsed_s}s</span>
      </div>
      <div class="cov-achieved-row">
        ${['positive','negative','edge'].filter(k => byType[k]).map(k =>
          `<span class="tc-type tc-${k}">${byType[k]} ${k}</span>`).join('')}
      </div>
      ${techniques.length ? `<div class="cov-achieved-tech">Techniques applied:
        ${techniques.map(x => `<span class="fix-chip">${esc(x)}</span>`).join('')}</div>` : ''}
      ${missing ? `<div class="ac-evidence-note warn" style="margin-top:8px">
         <span class="dot"></span><span>${missing} criterion(s) got no cases.</span></div>` : ''}
    </div>`;
}

function renderCases(wrap, ac, cases){
  wrap.innerHTML = `
    <div class="tc-table-wrap"><table class="tc-table">
      <thead><tr><th>Test ID</th><th>Type</th><th>Scenario</th><th>Test data</th>
        <th>Approach</th><th>Accept</th><th>Reject</th></tr></thead>
      <tbody>${cases.map(c => `
        <tr id="row-${esc(c.id)}">
          <td class="tc-id">${esc(c.id)}</td>
          <td><span class="tc-type tc-${esc(c.type)}">${esc(TYPE_LABEL[c.type] || c.type)}</span></td>
          <td><div class="tc-title">${esc(c.title || '')}</div>
              <ol class="tc-steps">${(c.steps || []).map(s => `<li>${esc(s)}</li>`).join('')}</ol></td>
          <td>${esc(c.data || '')}</td>
          <!-- Approach leads with the AUTHORED technique from qa_lead.md --
               Boundary Value Analysis, Equivalence Partitioning and the rest --
               because that is what justifies the case existing. How it is driven
               (UI, API, what is mocked) is a detail underneath it. -->
          <td>${c.technique ? `<div class="tc-technique">${esc(c.technique)}</div>` : ''}
              <div class="tc-approach">${esc(c.approach || '')}</div></td>
          <td class="tc-decide"><input type="checkbox" data-accept="${esc(c.id)}"></td>
          <td class="tc-decide"><input type="checkbox" data-reject="${esc(c.id)}"></td>
        </tr>`).join('')}</tbody>
    </table></div>
    <div class="push-bar" data-push="${esc(ac.id)}">
      <span class="qa-sub">Decisions recorded for ${esc(ac.id)}.</span>
      <div class="push-bar-actions">
        <button class="btn-outline" data-ado="${esc(ac.id)}">Push to ADO</button>
        <button class="btn-solid" data-auto="${esc(ac.id)}">Generate automation</button>
      </div>
    </div>`;

  const bar = wrap.querySelector(`[data-push]`);
  wrap.querySelectorAll('input[type=checkbox]').forEach(box => {
    box.onclick = () => {
      const id = box.dataset.accept || box.dataset.reject;
      const other = box.dataset.accept
        ? wrap.querySelector(`[data-reject="${CSS.escape(id)}"]`)
        : wrap.querySelector(`[data-accept="${CSS.escape(id)}"]`);
      if (box.checked && other) other.checked = false;      // mutually exclusive
      const tr = wrap.querySelector(`#row-${CSS.escape(id)}`);
      tr.classList.remove('row-accepted', 'row-rejected');
      if (wrap.querySelector(`[data-accept="${CSS.escape(id)}"]`).checked) tr.classList.add('row-accepted');
      if (wrap.querySelector(`[data-reject="${CSS.escape(id)}"]`).checked) tr.classList.add('row-rejected');
      bar.classList.toggle('show',
        wrap.querySelectorAll('input[type=checkbox]:checked').length > 0);
    };
  });

  wrap.querySelector('[data-ado]').onclick = () => {
    const n = wrap.querySelectorAll('input[data-accept]:checked').length;
    alert(`${n} accepted case(s) for ${ac.id} would be pushed to Azure DevOps.\n`
        + 'Not wired to a live ADO instance in this build.');
  };
  wrap.querySelector('[data-auto]').onclick = () => {
    const accepted = [...wrap.querySelectorAll('input[data-accept]:checked')]
      .map(b => cases.find(c => c.id === b.dataset.accept)).filter(Boolean);
    if (!accepted.length){ alert('Accept at least one case first.'); return; }
    window.dispatchEvent(new CustomEvent('qcf:automate',
      { detail: { ac, cases: accepted } }));
  };
}
