/* ==========================================================================
   detail.js — the node inspector.

   Shows the artifact's own record plus its upstream AND downstream dependency
   hierarchies. The hierarchies are walked over the FULL graph, not the cropped
   canvas, so the panel still tells the truth when the depth control has hidden
   something. Every row is a link.
   ========================================================================== */

import {
  KHEX, FULL, RAW, LANE_ORDER, KLABEL, esc, kindOf, isCodeKind, titleOf, recordOf, dispKind,
  dispType, edgeColor, relatedSets, workflowScope,
} from './fabric.js';
import * as service from './service.js';

let cfg = { onGoto:null, curEdges:() => [] };

export function initDetail(options = {}){ cfg = { ...cfg, ...options }; }

export function closeDetail(){ document.getElementById('detail')?.classList.remove('open'); }

/** Depth-first so the indentation reads as a real tree. */
function hierTree(id, dir, maxDepth, cap){
  const rows = [], seen = new Set([id]);
  (function walk(cur, d){
    if (d >= maxDepth || rows.length >= cap) return;
    const edges = (FULL.adj[cur] || []).filter(e => dir === 'down' ? e.from === cur : e.to === cur);
    for (const e of edges){
      if (rows.length >= cap) return;
      const other = dir === 'down' ? e.to : e.from;
      if (seen.has(other)) continue;
      seen.add(other);
      rows.push({ id:other, rel:e.rel, cls:e.cls, d });
      walk(other, d + 1);
    }
  })(id, 0);
  return rows;
}

function hierHtml(rows, total){
  if (!rows.length) return '<div class="hcap">none</div>';
  let h = '<div class="htree">';
  for (const r of rows){
    h += `<div class="hrow" data-goto="${esc(r.id)}" style="padding-left:${4 + r.d * 13}px" title="${esc(titleOf(r.id))}">`
      + `<span class="guide">${r.d ? '└' : '•'}</span>`
      + `<span class="dot" style="background:${KHEX[kindOf(r.id)] || '#8A94A6'}"></span>`
      + `<span class="hid">${esc(r.id)}</span>`
      + `<span class="rel" style="background:${edgeColor(r.cls)}">${esc(r.rel)}</span>`
      + `<span class="htitle">${esc(titleOf(r.id))}</span></div>`;
  }
  h += '</div>';
  if (total > rows.length) h += `<div class="hcap">…+${total - rows.length} more not shown</div>`;
  return h;
}

function renderValue(v){
  if (v == null) return '<span style="color:#93A19E">—</span>';
  if (Array.isArray(v)){
    if (!v.length) return '<span style="color:#93A19E">[]</span>';
    if (typeof v[0] === 'object') return `<pre class="jsonb">${esc(JSON.stringify(v, null, 1))}</pre>`;
    return v.map(x => `<span class="flag">${esc(x)}</span>`).join(' ');
  }
  if (typeof v === 'object') return `<pre class="jsonb">${esc(JSON.stringify(v, null, 1))}</pre>`;
  const s = String(v);
  return s.length > 400 ? `<pre class="jsonb">${esc(s)}</pre>` : esc(s);
}

const fieldRows = (rec, skip) => !rec ? '' : Object.keys(rec).filter(k => !skip.includes(k))
  .map(k => `<div class="mrow"><b>${esc(k)}:</b> ${renderValue(rec[k])}</div>`).join('');

/**
 * The workflow panel: what this end-to-end journey covers, and where.
 *
 * A workflow is the only node whose value is entirely in what it spans, so it
 * leads with the per-layer scope and the ordered steps rather than with the
 * hierarchy walk the other kinds use.
 */
function workflowHtml(id){
  const scope = workflowScope(id);
  const def = scope.def;
  let h = '';

  // showDetail has already printed meta.title; only add a description when
  // workflows.json actually carries one distinct from it
  const desc = def.description || def.summary || '';
  if (desc && desc !== def.title) h += `<div class="mrow"><b>description:</b> ${esc(desc)}</div>`;
  if (scope.modules.length)
    h += `<div class="mrow"><b>modules:</b> ${scope.modules.map(m => `<span class="flag">${esc(m)}</span>`).join(' ')}</div>`;

  // one line the presenter can read out: what this journey spans
  const spans = LANE_ORDER.filter(k => scope.counts[k])
    .map(k => `${scope.counts[k]} ${KLABEL[k]}`).join(' · ');
  if (spans) h += `<div class="wf-span">${esc(spans)}</div>`;

  for (const k of LANE_ORDER){
    const ids = scope.by[k];
    if (!ids.length) continue;
    h += `<div class="ml">${esc(KLABEL[k])} (${ids.length})</div><div class="htree">`;
    for (const nid of ids.slice(0, 60)){
      h += `<div class="hrow" data-goto="${esc(nid)}" title="${esc(titleOf(nid))}">`
        + `<span class="dot" style="background:${KHEX[kindOf(nid)] || '#8A94A6'}"></span>`
        + `<span class="hid">${esc(nid)}</span>`
        + `<span class="htitle">${esc(titleOf(nid))}</span></div>`;
    }
    h += '</div>';
    if (ids.length > 60) h += `<div class="hcap">…+${ids.length - 60} more</div>`;
  }

  if (scope.steps.length){
    h += `<div class="ml">Journey steps (${scope.steps.length})</div>`;
    scope.steps.forEach((st, i) => {
      h += `<div class="wf-step">`
        + `<div class="wf-step-head"><span class="wf-step-n">${i + 1}</span>`
        + `<span class="wf-step-name">${esc(st.name || '')}</span>`
        + (st.module ? `<span class="flag">${esc(st.module)}</span>` : '') + '</div>';
      const chip = (nid, cls) => `<span class="wf-chip ${cls}" data-goto="${esc(nid)}">${esc(nid)}</span>`;
      const parts = [];
      if (st.pbi) parts.push(chip(st.pbi, 'story'));
      for (const t of (st.test_cases || [])) parts.push(chip(t, 'test'));
      for (const a of (st.automation || [])) parts.push(chip(a, 'pw'));
      if (parts.length) h += `<div class="wf-step-ids">${parts.join('')}</div>`;
      if (!(st.automation || []).length)
        h += '<div class="wf-step-note">No automation recorded for this step.</div>';
      h += '</div>';
    });
  }

  if (scope.apis.length){
    h += `<div class="ml">APIs on this journey (${scope.apis.length})</div>`;
    h += scope.apis.map(a => `<div class="mrow mono-sm">${esc(a)}</div>`).join('');
  }
  if (scope.routes.length){
    h += `<div class="ml">Screens on this journey (${scope.routes.length})</div>`;
    h += scope.routes.map(a => `<div class="mrow mono-sm">${esc(a)}</div>`).join('');
  }
  return h;
}

export function showDetail(id, rel){
  rel = rel || relatedSets(id);
  const panel = document.getElementById('detail');
  const head = document.getElementById('detail-head');
  const body = document.getElementById('db');
  const kind = kindOf(id), meta = RAW.meta[id] || {}, rec = recordOf(id);

  head.innerHTML = `<b>${esc(id)}</b>`
    + `<span class="kind" style="background:${KHEX[kind] || '#8A94A6'}">${esc(dispKind(kind))}</span>`
    + '<button class="x" id="detail-x">×</button>';

  let h = '';
  if (meta.title) h += `<div class="mrow"><b>title:</b> ${esc(meta.title)}</div>`;
  const tt = rec && (rec.test_type || rec.type);
  if (tt) h += `<div class="mrow"><b>type:</b> ${esc(dispType(tt))}</div>`;

  // a workflow is defined by its span, not by a hierarchy walk
  if (kind === 'wf'){
    body.innerHTML = h + workflowHtml(id);
    body.scrollTop = 0;
    panel.classList.add('open');
    document.getElementById('detail-x').onclick = closeDetail;
    body.querySelectorAll('[data-goto]').forEach(r => r.onclick = ev => {
      ev.stopPropagation(); cfg.onGoto?.(r.dataset.goto);
    });
    return;
  }

  const down = hierTree(id, 'down', 6, 80), up = hierTree(id, 'up', 6, 80);
  h += `<div class="ml">Downstream hierarchy (${rel.down.size})</div>` + hierHtml(down, rel.down.size);
  h += `<div class="ml">Upstream hierarchy (${rel.up.size})</div>` + hierHtml(up, rel.up.size);

  const edges = cfg.curEdges();
  const conns = [
    ...edges.filter(e => e.s === id).map(e => ['→', e]),
    ...edges.filter(e => e.t === id).map(e => ['←', e]),
  ];
  if (conns.length){
    h += `<div class="ml">Direct links on canvas (${conns.length})</div>`;
    conns.slice(0, 80).forEach(([dir, e], i) => {
      const other = dir === '→' ? e.t : e.s, col = edgeColor(e.cls);
      const tail = e.cls === 'structural' ? '' : ` <span style="color:${col}">(${e.c ?? e.cls})</span>`;
      const st = e.status && e.status !== 'active' ? ` <span class="flag">${esc(e.status)}</span>` : '';
      h += `<div class="conn expandable" data-other="${esc(other)}" data-i="${i}">`
        + `<span class="rel" style="background:${col}">${esc(e.rel)}</span>${dir} ${esc(other)}${tail}${st}`
        + '<span style="margin-left:auto;color:#93A19E">▸</span></div>'
        + `<div class="expando" id="exp-${i}" style="display:none;padding:6px 10px;border-left:2px solid ${col};margin:0 0 6px 10px"></div>`;
    });
    if (conns.length > 80) h += `<div class="conn">…+${conns.length - 80} more</div>`;
  }

  if (rec){
    const rows = fieldRows(rec, ['id','title','type','test_type']);
    if (rows) h += `<div class="ml">Record (${Object.keys(rec).length} fields)</div>${rows}`;
  } else {
    h += '<div class="ml">Record</div><div class="mrow" style="color:#93A19E">'
      + 'No source record for this id (surface literal or unindexed).</div>';
  }

  if (isCodeKind(kind)){
    h += '<div class="ml">Source</div><div id="src-box">'
      + '<button class="hl" id="src-btn">⟨⟩ Fetch real source</button>'
      + '<div style="color:#93A19E;font-size:11px;margin-top:4px">via reasoning service /node</div></div>';
  }

  body.innerHTML = h;
  body.scrollTop = 0;
  panel.classList.add('open');

  document.getElementById('detail-x').onclick = closeDetail;
  body.querySelectorAll('.hrow').forEach(r => r.onclick = () => cfg.onGoto?.(r.dataset.goto));
  body.querySelectorAll('.expandable').forEach(row => row.onclick = ev => {
    ev.stopPropagation();
    const other = row.dataset.other, box = document.getElementById('exp-' + row.dataset.i);
    if (!box) return;
    if (box.style.display !== 'none'){ box.style.display = 'none'; return; }
    box.style.display = 'block';
    const orec = recordOf(other), ok = kindOf(other);
    let ih = `<div class="mrow"><b>${esc(other)}</b> <span class="rel" style="background:${KHEX[ok] || '#8A94A6'}">${esc(dispKind(ok))}</span></div>`;
    if (titleOf(other)) ih += `<div class="mrow">${esc(titleOf(other))}</div>`;
    if (orec) for (const k of ['module','priority','business_criticality','status','test_type',
      'automation_status','risk','severity','category','component','health','problems','spec_path',
      'path','symbol','kind','release','version']){
      if (orec[k] != null) ih += `<div class="mrow"><b>${esc(k)}:</b> ${renderValue(orec[k])}</div>`;
    }
    ih += `<button class="hl" data-open="${esc(other)}">Open as node</button>`;
    box.innerHTML = ih;
    box.querySelector('[data-open]').onclick = e2 => { e2.stopPropagation(); cfg.onGoto?.(other); };
  });

  const srcBtn = document.getElementById('src-btn');
  if (srcBtn) srcBtn.onclick = async ev => {
    ev.stopPropagation();
    srcBtn.textContent = 'fetching…';
    try {
      const nd = await service.node(id, true), src = nd.source || {};
      let sh = `<div class="mrow"><b>path:</b> ${esc(src.path || '')} <span class="flag">${src.exists ? 'exists' : 'MISSING'}</span></div>`;
      sh += `<div class="mrow"><b>loc:</b> ${esc(src.loc)}</div>`;
      sh += `<div class="mrow"><b>graph exports:</b> ${renderValue(src.graph_exports)}</div>`;
      sh += `<div class="mrow"><b>file exports:</b> ${renderValue(src.file_exports)}</div>`;
      const drift = (src.graph_exports || []).filter(x => !(src.file_exports || []).includes(x));
      if (drift.length) sh += `<div class="mrow" style="color:var(--red)"><b>drift:</b> declared but not in file — ${esc(drift.join(', '))}</div>`;
      sh += `<div class="mrow"><b>imports:</b> ${renderValue((src.imports || []).map(i => i.from))}</div>`;
      sh += `<pre class="jsonb" style="max-height:320px">${esc(src.text || src.snippet || '')}</pre>`;
      document.getElementById('src-box').innerHTML = sh;
    } catch {
      srcBtn.textContent = '⟨⟩ Fetch real source';
      document.getElementById('src-box').insertAdjacentHTML('beforeend',
        '<div class="mrow" style="color:var(--red)">Reasoning service offline — start it with: python reasoning_server.py</div>');
    }
  };
}
