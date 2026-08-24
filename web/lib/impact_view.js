/* ==========================================================================
   impact_view.js — Impact Analysis: change → map → traceability → assessment.

   The map, the tiers and every count come from the graph traversal on the
   server. Nothing here decides what is impacted, and no relationship is drawn
   that the graph did not return — the edge list is filtered to pairs that both
   appear as nodes, so a line on screen is always an edge that exists.

   Unaffected nodes are drawn, faintly, rather than hidden. "What can I safely
   skip" is the question a regression budget actually turns on, and a map that
   only shows hits cannot answer it.
   ========================================================================== */

import { esc } from './fabric.js';
import { SVC, post } from './service.js';
import { track } from './activity.js';

const NS = 'http://www.w3.org/2000/svg';

/* The mockup's colour language, kept exactly: the changed node gets its own
   dark treatment rather than being "the most red", and inferred impact steps
   down through orange → amber → grey-blue to faint grey. */
const TIER = {
  changed: { fill:'#3A1518', stroke:'#3A1518', text:'#fff',  label:'Changed' },
  direct:  { fill:'#fff',    stroke:'#C0392B', text:'#7A1E15', label:'Direct / deterministic' },
  strong:  { fill:'#fff',    stroke:'#D97706', text:'#8A4B0B', label:'Strong inferred' },
  medium:  { fill:'#fff',    stroke:'#D4A72C', text:'#7A5C0E', label:'Medium inferred', dash:'4 3' },
  low:     { fill:'#fff',    stroke:'#8FA0C7', text:'#3E4B6B', label:'Low confidence',  dash:'4 3' },
  none:    { fill:'#fff',    stroke:'#C8CCD1', text:'#8A9096', label:'Unaffected', faint:true },
};
const ORDER = ['changed', 'direct', 'strong', 'medium', 'low', 'none'];

let ANALYSIS = null;

const el = (tag, attrs) => {
  const node = document.createElementNS(NS, tag);
  for (const k in attrs) node.setAttribute(k, attrs[k]);
  return node;
};

/* ------------------------------------------------------- 1. change selection */
/**
 * Both change sources.
 *
 * `changes` are Meridian commits — scoped to src/, because a commit that only
 * touches QCF itself has no code node to seed from and cannot be analysed.
 * `ado` are requirement changes read from the estate's history log.
 */
export async function loadChanges(){
  return track('/impact/changes', async () => {
    const r = await fetch(`${SVC}/impact/changes`);
    if (!r.ok) throw new Error(`change list failed: ${r.status}`);
    const j = await r.json();
    return { git: j.changes || [], ado: j.ado || [], adoTraversal: j.ado_traversal || [] };
  }, { title:'Reading recent changes',
       stages:['Reading git history', 'Matching files to code nodes', 'Reading work-item history'] });
}

/**
 * What a requirement change would reach, stated rather than drawn.
 *
 * The impact traversal seeds from CODE nodes — engine._impact rejects anything
 * else — so a requirement seed has no path through it yet. Rendering a map here
 * would mean showing something the system did not compute, which on a screen
 * whose whole claim is "every relationship is evidence" would be the worst
 * possible place to fake one.
 */
export function adoNotWired(change, traversal){
  return `<div class="ado-pending">
    <div class="ado-pending-head">
      <span class="ado-badge">ADO</span>
      <b>Blast radius not computed for requirement changes yet</b>
    </div>
    <p>This change is real — read from the estate's work-item history, with the
       before and after above. What is <i>not</i> wired is the traversal: impact
       analysis currently seeds from code nodes, and a requirement is not one.</p>
    <p>A requirement traversal would walk:</p>
    <ol class="ado-walk">${traversal.map(t => `<li>${esc(t)}</li>`).join('')}</ol>
    <p class="ado-foot">Same map, same tiers, same evidence rules as a code
       change — only the seed differs. Until it is built this panel says so
       rather than rendering a radius nothing measured.</p>
  </div>`;
}

/** Before/after for one change, fetched only when that change is selected. */
export async function loadDiff(changeId){
  const r = await fetch(`${SVC}/impact/diff/${encodeURIComponent(changeId)}`);
  if (!r.ok) throw new Error(`diff failed: ${r.status}`);
  return r.json();
}

/**
 * The change itself, before and after.
 *
 * Without this the card showed only a filename, so "exclude Suspended
 * facilities" and its revert were the same row of text -- the one thing the
 * whole analysis turns on was the one thing you could not see.
 */
function diffHtml(d){
  if (d.empty)
    return `<div class="diff-empty">No line changes to show for this change
      (a merge commit, or a tree with nothing modified).</div>`;

  let h = '';
  for (const f of d.files){
    h += `<div class="diff-file"><div class="diff-path">${esc(f.path)}</div>`;
    for (const hunk of f.hunks){
      if (!hunk.before.length && !hunk.after.length) continue;
      h += `<div class="diff-hunk">`
        + `<div class="diff-loc">@@ ${esc(hunk.header)} @@</div>`
        + '<div class="diff-cols">'
        + '<div class="diff-col before"><div class="diff-lab">Before</div>'
        + (hunk.before.length
            ? hunk.before.map(l => `<div class="diff-line del">${esc(l) || '&nbsp;'}</div>`).join('')
            : '<div class="diff-line none">nothing removed — this is new code</div>')
        + '</div>'
        + '<div class="diff-col after"><div class="diff-lab">After</div>'
        + (hunk.after.length
            ? hunk.after.map(l => `<div class="diff-line add">${esc(l) || '&nbsp;'}</div>`).join('')
            : '<div class="diff-line none">nothing added — this code was removed</div>')
        + '</div></div></div>';
    }
    if (f.truncated) h += '<div class="diff-more">…file truncated, showing the first lines only</div>';
    h += '</div>';
  }
  if (d.more_files) h += `<div class="diff-more">…+${d.more_files} more file(s) not shown</div>`;
  return h;
}

/** Fetch and mount the before/after block for a change. */
export async function mountDiff(host, changeId){
  if (!host) return;
  host.innerHTML = '<div class="diff-empty">Reading the change…</div>';
  try {
    host.innerHTML = diffHtml(await loadDiff(changeId));
  } catch (err){
    host.innerHTML = `<div class="diff-empty" style="color:var(--red)">${esc(err.message)}</div>`;
  }
}

export function renderChangeCard(host, change, onAnalyse){
  const when = (change.when || '').replace('T', ' ').slice(0, 16);
  host.innerHTML = `
    <div class="change-card-top">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="change-id${change.uncommitted ? ' uncommitted' : ''}">${
          change.uncommitted ? 'UNCOMMITTED' : esc(change.id)}</span>
        <button class="switcher" id="change-pick">
          <span>${esc(change.summary.slice(0, 54))}</span><span class="chev">▾</span>
        </button>
      </div>
      <button class="btn-solid" id="analyze-btn">Analyze Impact</button>
    </div>
    <div class="change-grid">
      <div class="change-field"><label>Linked work items</label>
        <div class="val mono">${change.linked?.length ? change.linked.map(esc).join(' · ') : '—'}</div></div>
      <div class="change-field"><label>Changed files</label>
        <div class="val mono" style="font-size:11.5px">${
          change.files?.length ? change.files.slice(0, 3).map(esc).join(', ') : '—'}${
          change.files?.length > 3 ? ` +${change.files.length - 3}` : ''}</div></div>
      <div class="change-field"><label>Date / time</label><div class="val">${
        change.uncommitted ? 'not committed' : esc(when)}</div></div>
      <div class="change-field"><label>Developer</label><div class="val">${esc(change.developer)}</div></div>
    </div>
    <div class="change-summary">${esc(change.summary)}</div>
    <div class="ml" style="margin-top:12px">Change — before and after</div>
    <div class="diff-block" id="change-diff"></div>
    ${change.seeds?.length || change.source === 'ado' ? '' :
      `<div class="ac-evidence-note warn" style="margin-top:10px">
      <span class="dot"></span><span>None of this commit's files correspond to a node in
      the graph, so there is nothing to traverse from.</span></div>`}`;
  host.querySelector('#analyze-btn').onclick = () => onAnalyse(change);
  host.querySelector('#analyze-btn').disabled = !change.seeds?.length;
  return host.querySelector('#change-pick');
}

/* ---------------------------------------------- 2 + 3. run it, draw the map */
export async function analyse(change, panes){
  panes.results.style.display = 'block';
  panes.map.innerHTML = '<div class="qa-sub" style="padding:20px">traversing the graph…</div>';
  const a = await post('/impact/analyze', { change: change.id });
  if (a.error){
    panes.map.innerHTML = `<div class="empty-state" style="color:var(--red)">${esc(a.error)}</div>`;
    return null;
  }
  ANALYSIS = a;
  // What the map is showing, versus what the traversal actually found. The
  // capped number is the one people quote, so the difference is stated rather
  // than left to be inferred from a map that stops at 40 boxes.
  const t = a.totals;
  if (t){
    panes.map.insertAdjacentHTML('beforebegin', '');
    const line = document.createElement('div');
    line.className = 'impact-totals';
    line.innerHTML =
      `<b>${t.changed_files}</b> changed file${t.changed_files === 1 ? '' : 's'}`
      + ` · <b>${t.recommended}</b> artifact${t.recommended === 1 ? '' : 's'} impacted`
      + (t.capped ? ` · showing the top <b>${t.shown}</b> on the map` : '')
      + (t.excluded ? ` · <b>${t.excluded}</b> reachable but not recommended` : '');
    panes.map.parentNode.insertBefore(line, panes.map);
    panes.map.parentNode.querySelectorAll('.impact-totals').forEach((el, i, all) => {
      if (i < all.length - 1) el.remove();      // one line, not one per run
    });
  }
  drawMap(panes.map, a, panes.detail);
  drawAssessment(panes.assessment, a);
  return a;
}

function drawMap(host, a, detailHost){
  // Laid out in columns by tier so the map reads left-to-right as confidence
  // falls away, rather than as an arbitrary force-directed tangle.
  const cols = ORDER.map(t => a.nodes.filter(n => n.tier === t)).filter(c => c.length);
  const W = 210, H = 34, GAPX = 34, GAPY = 10;
  const rows = Math.max(...cols.map(c => c.length));
  const width = cols.length * (W + GAPX);
  const height = Math.max(260, rows * (H + GAPY) + 30);

  host.innerHTML = '';
  const svg = el('svg', { viewBox:`0 0 ${width} ${height}`, width:'100%',
                          style:`min-width:${Math.min(width, 1100)}px` });
  const at = new Map();
  cols.forEach((col, ci) => col.forEach((n, ri) => {
    at.set(n.id, { x: ci * (W + GAPX), y: 15 + ri * (H + GAPY), w: W, h: H, n });
  }));

  const edges = el('g', {});
  for (const e of a.edges){
    const from = at.get(e.from), to = at.get(e.to);
    if (!from || !to) continue;                 // never draw a line to nothing
    edges.appendChild(el('line', {
      x1: from.x + from.w, y1: from.y + from.h / 2, x2: to.x, y2: to.y + to.h / 2,
      stroke: e.status && e.status !== 'active' ? '#C97A1F' : '#CBD3D1',
      'stroke-width': 1.2,
      'stroke-dasharray': e.status && e.status !== 'active' ? '4 3' : 'none' }));
  }
  svg.appendChild(edges);

  for (const { x, y, w, h, n } of at.values()){
    const t = TIER[n.tier] || TIER.medium;
    const g = el('g', { style:'cursor:pointer' });
    g.appendChild(el('rect', { x, y, width:w, height:h, rx:7, fill:t.fill,
      stroke:t.stroke, 'stroke-width': n.tier === 'none' ? 1 : 1.6,
      'stroke-dasharray': t.dash || 'none', opacity: t.faint ? 0.55 : 1 }));
    const id = el('text', { x: x + 10, y: y + 14, 'font-size':10.5, 'font-weight':600,
      fill:t.text, 'font-family':'IBM Plex Mono, monospace' });
    id.textContent = n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label;
    g.appendChild(id);
    const sub = el('text', { x: x + 10, y: y + 26, 'font-size':9.5,
      fill: n.tier === 'changed' ? '#EAF4F1' : '#657370' });
    sub.textContent = (n.sub || n.type).slice(0, 30);
    g.appendChild(sub);
    g.onclick = () => drawDetail(detailHost, n, a);
    svg.appendChild(g);
  }
  host.appendChild(svg);
}

export function legend(){
  return `<b>Impact confidence:</b>` + ORDER.map(t =>
    `<span class="impact-chip impact-${t}"><span class="dot"></span>${TIER[t].label}</span>`).join('');
}

/* --------------------------------------------- 4. node detail + trace chain */
function drawDetail(host, node, a){
  // A chain, not a highlighted subgraph: each step carries a written evidence
  // sentence and a confidence, which is the actual product requirement.
  const touching = a.edges.filter(e => e.from === node.id || e.to === node.id);
  const chain = [node.id, ...touching.map(e => e.from === node.id ? e.to : e.from)]
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .map(id => a.nodes.find(n => n.id === id)).filter(Boolean).slice(0, 8);

  host.style.display = 'block';
  host.className = 'node-detail';
  host.innerHTML = `
    <div class="node-detail-head"><h4>${esc(node.label)}</h4>
      <span class="impact-chip impact-${esc(node.tier)}"><span class="dot"></span>
        ${esc(TIER[node.tier]?.label || node.tier)} · ${node.confidence}</span></div>
    <div class="node-detail-sub">${esc(node.type)}${node.sub ? ' · ' + esc(node.sub) : ''}</div>
    <div class="trace-chain">${chain.map(n => {
      const rel = touching.find(e => e.from === n.id || e.to === n.id);
      return `<div class="trace-step">
        <div class="trace-node" style="background:${TIER[n.tier]?.stroke || '#888'}">
          ${esc((n.type || '??').slice(0, 2).toUpperCase())}</div>
        <div class="trace-body">
          <div class="trace-label">${esc(n.type)}${rel && n.id !== node.id
            ? ` · ${esc(rel.rel)}${rel.status && rel.status !== 'active' ? ' (stale)' : ''}` : ''}</div>
          <div class="trace-title">${esc(n.label)}</div>
          <div class="trace-evidence">${esc(n.evidence)}</div>
        </div></div>`;
    }).join('')}</div>`;
  host.scrollIntoView({ behavior:'smooth', block:'nearest' });
}

/* -------------------------------------------------- 5. QA impact assessment */
function drawAssessment(host, a){
  const s = a.assessment;
  host.innerHTML = `
    <div class="qa-topline" style="margin-top:6px"><h2 style="font-size:16px">QA impact assessment</h2></div>
    <div class="assessment-strip">
      <div class="assessment-overall">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-400)">Overall impact</div>
        <div class="impact-chip impact-${s.overall === 'HIGH' ? 'direct' : s.overall === 'MEDIUM' ? 'medium' : 'low'}">${esc(s.overall)}</div>
      </div>
      <div class="kpi-card"><div class="kpi-num">${s.directly_impacted_tests}</div><div class="kpi-label">Directly impacted tests</div></div>
      <div class="kpi-card"><div class="kpi-num">${s.potentially_impacted_tests}</div><div class="kpi-label">Potentially impacted tests</div></div>
      <div class="kpi-card"><div class="kpi-num">${s.safely_excludable}</div><div class="kpi-label">Safely excludable</div></div>
    </div>
    <div class="assessment-why"><b>Why:</b> ${esc(s.why)}</div>
    <div class="assessment-rows">
      <div class="assessment-row"><span>Business risk</span><b>${esc(s.business_risk)}</b></div>
      <div class="assessment-row"><span>Functional areas affected</span><b>${esc(s.functional_areas.join(', ') || '—')}</b></div>
      <div class="assessment-row"><span>Historical defect indicators</span><b>${esc(s.historical_defects.join(', ') || 'none')}</b></div>
      <div class="assessment-row"><span>Missing / stale coverage</span><b>${esc(s.missing_coverage.join(', ') || 'none')}</b></div>
    </div>
    <button class="btn-solid" id="plan-btn">Generate QA Impact Plan</button>
    <span class="fix-hint" id="plan-hint">One call over the traversal above. The map was free.</span>`;
}

/* ------------------------------------------- 6. the plan, sections A to E */
export async function generatePlan(change, host, hint){
  hint.textContent = 'reasoning over the traversal — 20–40s…';
  const out = await post('/impact/plan', { change: change.id });
  if (out.error){ hint.innerHTML = `<span style="color:var(--red)">${esc(out.error)}</span>`; return; }
  hint.textContent = `${out.elapsed_s}s`
    + (out.dropped_unknown_ids?.length
        ? ` · ${out.dropped_unknown_ids.length} row(s) dropped for naming an artifact the graph never reached`
        : '');

  const sec = (letter, title, head, rows) => `
    <div class="plan-section">
      <div class="plan-section-head"><span class="letter">${letter}</span>
        <h5>${esc(title)} (${rows.length})</h5></div>
      ${rows.length ? `<table class="data-table"><thead><tr>${head}</tr></thead>
        <tbody>${rows.join('')}</tbody></table>`
        : `<div class="ac-evidence-note"><span class="dot"></span><span>None — the
             traversal gave no grounds for any.</span></div>`}
    </div>`;

  // Every row carries its own Fix, per the design: there is no single
  // end-of-list Generate step. Fix reuses the SAME automation modal the
  // coverage flow uses, scoped to the row, rather than a second config UI.
  const fix = (id, title) => `<button class="btn-outline" data-fix-id="${esc(id)}"
      data-fix-title="${esc(title)}">Fix</button>`;

  host.style.display = 'block';
  host.innerHTML =
    sec('A', 'New test cases required',
        '<th>Fix</th><th>Suggested test</th><th>Reason required</th><th>Technique</th>',
        (out.new_tests || []).map((r, i) => `<tr><td>${fix('NEW-' + (i + 1), r.title || '')}</td>
          <td>${esc(r.title || '')}</td><td>${esc(r.reason || '')}</td>
          <td>${esc(r.technique || '')}</td></tr>`)) +
    sec('B', 'Existing test cases to update',
        '<th>Fix</th><th>Test case</th><th>What changed</th><th>What needs updating</th><th>Reason</th>',
        (out.update_tests || []).map(r => `<tr><td>${fix(r.id, r.what_to_update || '')}</td>
          <td class="mono">${esc(r.id)}</td><td>${esc(r.what_changed || '')}</td>
          <td>${esc(r.what_to_update || '')}</td><td>${esc(r.reason || '')}</td></tr>`)) +
    sec('C', 'Redundant / obsolete test cases',
        '<th>Fix</th><th>Test case</th><th>Why obsolete</th><th>Recommendation</th>',
        (out.obsolete_tests || []).map(r => `<tr><td>${fix(r.id, r.recommendation || '')}</td>
          <td class="mono">${esc(r.id)}</td><td>${esc(r.why || '')}</td>
          <td>${esc(r.recommendation || '')}</td></tr>`)) +
    sec('D', 'Automation impact',
        '<th>Script</th><th>Dependency affected</th><th>Recommendation</th>',
        (out.automation || []).map(r => `<tr><td class="mono">${esc(r.asset || '')}</td>
          <td>${esc(r.dependency || '')}</td><td><span class="badge ${
            r.recommendation === 'Update' ? 'badge-insufficient' : 'badge-derived'
          }"><span class="dot"></span>${esc(r.recommendation || '')}</span></td></tr>`)) +
    `<div class="plan-section">
       <div class="plan-section-head"><span class="letter">E</span><h5>Regression recommendation</h5></div>
       <div class="regression-columns">${
         [['Mandatory','mandatory'],['Risk-based','risk_based'],['Optional','optional'],
          ['Safely excludable','excludable']].map(([label, key]) => `
           <div class="regression-col"><h6>${label}</h6><ul>${
             ((out.regression || {})[key] || []).map(x => `<li>${esc(x)}</li>`).join('')
             || '<li class="qa-sub">none</li>'}</ul></div>`).join('')}</div>
     </div>`;

  host.querySelectorAll('[data-fix-id]').forEach(b => b.onclick = () => {
    window.dispatchEvent(new CustomEvent('qcf:automate', { detail:{
      ac: { id: b.dataset.fixId, text: b.dataset.fixTitle },
      cases: [{ id: b.dataset.fixId, type:'positive', title: b.dataset.fixTitle,
                data:'from the impact plan', approach:'UI', steps:[] }] } }));
  });
}

export { ANALYSIS };
