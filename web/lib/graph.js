/* ==========================================================================
   graph.js — the QCF console canvas.

   Owns the current subgraph, the filters, the selection, and the two SVG
   renderers; hands 3D off to graph3d.js. Screens talk to this, not to the
   renderers directly.

   Selection model (shared by every view): clicking a node lights its full
   upstream AND downstream cone and blurs everything else.
   ========================================================================== */

import {
  RAW, FULL, KHEX, KLABEL, LANE_ORDER, E2E_LABEL, WF_SOURCE,
  buildSubgraph, buildOverview, relatedSets, nearestStory, kindOf, titleOf,
  edgeColor, esc,
} from './fabric.js';
import { create3D } from './graph3d.js';
import { showDetail, closeDetail, initDetail } from './detail.js';
import { analyseGaps, primaryGap, gapTone } from './gaps.js';
import { showGapPanel, initGapPanel } from './gap_panel.js';

const NS = 'http://www.w3.org/2000/svg';

export const state = {
  cur:{ root:null, nodes:[], edges:[] },
  view:'trace',
  depth:4,
  selected:null,
  showKind:{ story:true, ac:true, test:true, playwright:true, code:true, defect:true, api:true, wf:true },
  showEdge:{ structural:true, derived:true, stale:true },
  gaps:null,      // last analyseGaps() result — the panel and the badges read this
};

let svg, canvasEl, areaEl, three = null, onStatus = () => {}, onBanner = () => {};
let viewBox = { w:1200, h:800 };

/* ZOOM IS THE ELEMENT'S SIZE, PAN IS THE CONTAINER'S SCROLL.
   The old model kept the svg stretched over the viewport and moved a
   `translate(x,y) scale(s)` transform on an inner group. SVG scales about the
   group's origin, so every zoom step pushed the drawing down and to the right
   -- the drift this replaces -- and because the element never grew past the
   viewport the container had nothing to scroll.

   Sizing the svg to viewBox x zoom instead makes the browser the source of
   truth for both: it draws real scrollbars, and anchoring a zoom is one scroll
   adjustment rather than a transform the renderers also have to agree about. */
let zoomLevel = 1, panning = false, panMoved = false;
let dragFrom = { x:0, y:0, sl:0, st:0 };

const ZOOM_MIN = 0.15, ZOOM_MAX = 6;
/* The landing zoom is clamped to a readable band. Below the floor the node
   labels stop resolving; above the ceiling the drawing runs off the right edge
   and the first thing you do on every load is zoom back out. The ceiling sits
   just above 1.0 so a full-width layout lands whole, with the scrollbars there
   for the rows rather than for the columns. */
const LAND_MIN = 0.5, LAND_MAX = 1.15;
/* Fit-to-window leaves the columns too small to follow an edge across seven of
   them, so the landing zoom is three steps in from fit and the scrollbars carry
   the rest. The fit button still means "show me all of it". */
const ZOOM_STEP = 1.2, DEFAULT_ZOOM_STEPS = 0;

/* ---------------------------------------------------------------- setup */
export function initGraph(opts){
  svg = opts.svg; canvasEl = opts.canvas; areaEl = opts.area;
  onStatus = opts.onStatus || onStatus;
  onBanner = opts.onBanner || onBanner;

  initDetail({ onGoto:focusNode, curEdges:() => state.cur.edges });
  initGapPanel({ onGoto:focusNode });

  // wheel and drag bind to the scroll container, not the svg, so they still
  // work over the margin around a drawing smaller than the viewport
  areaEl.addEventListener('wheel', e => {
    if (state.view === 'three') return;
    e.preventDefault();
    zoomAt(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, e.clientX, e.clientY);
  }, { passive:false });
  areaEl.addEventListener('pointerdown', e => {
    if (state.view === 'three') return;
    panning = true; panMoved = false;
    dragFrom = { x:e.clientX, y:e.clientY, sl:areaEl.scrollLeft, st:areaEl.scrollTop };
  });
  addEventListener('pointerup', () => { panning = false; });
  addEventListener('pointermove', e => {
    if (!panning) return;
    if (Math.abs(e.clientX - dragFrom.x) + Math.abs(e.clientY - dragFrom.y) > 3) panMoved = true;
    areaEl.scrollLeft = dragFrom.sl - (e.clientX - dragFrom.x);
    areaEl.scrollTop  = dragFrom.st - (e.clientY - dragFrom.y);
  });
  svg.addEventListener('click', () => { if (!panMoved) clearSelection(); });
  addEventListener('resize', () => three?.resize());
}

function ensure3D(){
  if (three) return three;
  three = create3D(canvasEl, areaEl);
  three.onPick = id => id ? selectNode(id) : clearSelection();
  return three;
}

/* ---------------------------------------------------------------- filters */
export const visibleNodes = () => state.cur.nodes.filter(n => state.showKind[n.kind] !== false);
export function visibleEdges(){
  const vis = new Set(visibleNodes().map(n => n.id));
  // `cls || 'structural'` guards synthetic edges that carry no provenance
  return state.cur.edges.filter(e => vis.has(e.s) && vis.has(e.t) && state.showEdge[e.cls || 'structural']);
}

/* ---------------------------------------------------------------- svg helpers */
const E = (t, a, txt) => {
  const el = document.createElementNS(NS, t);
  for (const k in a) el.setAttribute(k, a[k]);
  if (txt != null) el.textContent = txt;
  return el;
};
const clearSvg = () => { while (svg.firstChild) svg.removeChild(svg.firstChild); };
const clampZoom = z => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

/** The zoom at which the whole drawing fits the viewport. */
function fitZoom(){
  const w = areaEl?.clientWidth || 1, h = areaEl?.clientHeight || 1;
  return clampZoom(Math.min(w / viewBox.w, h / viewBox.h));
}
function applyZoom(){
  svg.style.width  = `${Math.round(viewBox.w * zoomLevel)}px`;
  svg.style.height = `${Math.round(viewBox.h * zoomLevel)}px`;
}

/**
 * Zoom about a fixed point, given in client coordinates.
 *
 * Whatever sits under (ax, ay) stays under it. Passing the viewport centre is
 * what makes the toolbar buttons zoom into the middle instead of drifting.
 */
function zoomAt(f, ax, ay){
  const z0 = zoomLevel, z1 = clampZoom(z0 * f);
  if (z1 === z0) return;

  /* Anchor against the SVG'S OWN BOX, not the container's scroll origin.
     A drawing smaller than the viewport is centred by `margin:auto`, so its
     top-left is NOT the scroll origin -- and it re-centres as it grows, right
     up until it overflows. Deriving the correction from scrollLeft/Top alone
     ignored that offset, which is why a short graph slid vertically on zoom
     even though the horizontal anchor held. Measuring the box after the resize
     handles centring, clamping and overflow without special-casing any of them. */
  const box = svg.getBoundingClientRect();
  const ux = (ax - box.left) / z0;          // the point, in unscaled content units
  const uy = (ay - box.top) / z0;

  zoomLevel = z1; applyZoom();

  const after = svg.getBoundingClientRect();
  areaEl.scrollLeft += (after.left + ux * z1) - ax;
  areaEl.scrollTop  += (after.top  + uy * z1) - ay;
}
const zoomCentre = f => zoomAt(f, ...viewportCentre());
function viewportCentre(){
  const r = areaEl.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}

/**
 * Size the drawing, then land three steps in, at the top-left.
 *
 * The landing zoom is based on the WIDTH fit, not the whole-drawing fit. These
 * are column layouts: you read them left to right and scroll down. Fitting both
 * axes meant a tall graph -- an E2E journey with forty rows -- opened at a zoom
 * driven entirely by its height, with the columns too small to read. Width is
 * the axis that has to fit; the rows are what the scrollbar is for.
 */
function resetView(){
  // land at width-fit exactly: every column on screen, scrollbars for the rows
  const widthFit = ((areaEl?.clientWidth || 1) - 8) / viewBox.w;
  const wanted = widthFit * Math.pow(ZOOM_STEP, DEFAULT_ZOOM_STEPS);
  zoomLevel = Math.max(LAND_MIN, Math.min(LAND_MAX, wanted));
  applyZoom();
  areaEl.scrollLeft = 0; areaEl.scrollTop = 0;
}
function setViewBox(w, h){ viewBox = { w, h }; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); }
function showCanvas(on){
  canvasEl.style.display = on ? 'block' : 'none';
  svg.style.display = on ? 'none' : 'block';
  // the 3D canvas fills the viewport and drives its own camera; scrollbars
  // over the top of it would be meaningless
  areaEl.style.overflow = on ? 'hidden' : 'auto';
  three?.setActive(on);
}

function drawEdge(vp, A, B, rel, cls, x1o, x2o){
  const col = edgeColor(cls), mx = (A.x + B.x) / 2;
  const p = E('path', {
    d:`M${A.x + (x1o ?? 56)},${A.y} C ${mx},${A.y} ${mx},${B.y} ${B.x - (x2o ?? 56)},${B.y}`,
    fill:'none', stroke:col, 'stroke-width':1.8, opacity:.82, class:'eline',
  });
  if (cls !== 'structural') p.setAttribute('stroke-dasharray', '5,4');
  vp.appendChild(p);
  if (rel) vp.appendChild(E('text', { class:'elabel', x:mx, y:(A.y + B.y) / 2 - 4, 'text-anchor':'middle' }, rel));
  p._e = { s:A.id, t:B.id };
  return p;
}
function drawNode(vp, n, w, h){
  const g = E('g', { class:'nbox' }), isRoot = n.id === state.cur.root;
  g.appendChild(E('title', null, `${n.id}${titleOf(n.id) ? `\n${titleOf(n.id)}` : ''}`));
  g.appendChild(E('rect', { x:n.x - w / 2, y:n.y - h / 2, width:w, height:h, rx:8,
    fill:KHEX[n.kind] || '#8A94A6', stroke:isRoot ? '#152321' : 'none', 'stroke-width':isRoot ? 2.5 : 0 }));
  g.appendChild(E('text', { class:'nlabel', x:n.x, y:n.y - (n.sub ? 2 : -4), 'text-anchor':'middle' }, n.label || n.id));
  if (n.sub) g.appendChild(E('text', { class:'nsub', x:n.x, y:n.y + 12, 'text-anchor':'middle' }, n.sub));
  g.addEventListener('click', ev => { ev.stopPropagation(); selectNode(n.id); });
  g._node = n; vp.appendChild(g); n._g = g;
  return g;
}
const nodeSub = n => (n.meta?.title ? String(n.meta.title).slice(0, 20) : KLABEL[n.kind] || n.kind);

/**
 * What to print inside a node box.
 *
 * SVG text is not clipped by its box, so a raw code id
 * (`code:meridian/src/api/facilityRoutes.ts#createFacility`) renders straight
 * across its neighbouring columns and makes the lanes unreadable. Code nodes
 * are shown by their symbol, selectors by their data-t value, and anything
 * still too wide is cut — the full id stays in the hover title and in the
 * inspector, so nothing is lost.
 */
const LABEL_MAX = 15;
function nodeLabel(n){
  const id = String(n.id);
  let t = id;
  if (id.startsWith('code:')) t = n.meta?.meta?.symbol || id.split('#').pop() || id;
  else if (id.startsWith('selector:')) t = id.slice('selector:'.length);
  return t.length > LABEL_MAX ? t.slice(0, LABEL_MAX - 1) + '…' : t;
}

/**
 * A placeholder standing in the layer a path never reached.
 *
 * Drawn as an outline in the lane's own colour rather than a filled box, so it
 * reads as "expected here, not found" instead of as another artifact. This is
 * how the absence of a node is shown WITHIN the path — the column itself is
 * never removed.
 */
function drawGhost(vp, n, w, h){
  const g = E('g', { class:'nbox ghost' }), col = KHEX[n.kind] || '#8A94A6';
  g.appendChild(E('rect', { x:n.x - w / 2, y:n.y - h / 2, width:w, height:h, rx:8,
    fill:'none', stroke:col, 'stroke-width':1.4, 'stroke-dasharray':'4,3', opacity:.85 }));
  g.appendChild(E('text', { class:'glabel', x:n.x, y:n.y - 2, 'text-anchor':'middle', fill:col }, n.label));
  g.appendChild(E('text', { class:'gsub', x:n.x, y:n.y + 11, 'text-anchor':'middle', fill:col }, n.sub));
  g.addEventListener('click', ev => { ev.stopPropagation(); openGap(n.sourceId); });
  g._node = n; vp.appendChild(g); n._g = g;
  return g;
}

/* ---------------------------------------------------------------- view: traceability */

/* Past this many placeholders the map is reporting noise rather than a finding,
   so the rest are left to the badges on the real nodes. */
const GHOST_CAP = 80;

/**
 * Placeholders to draw, one per finding that asserts something is genuinely
 * absent. Skipped when the target layer is filtered off (there is nowhere to
 * put it) or when the source node is not on the canvas.
 */
function ghostsFor(res, nodes, lanes){
  const onCanvas = new Map(nodes.map(n => [n.id, n]));
  const out = [];
  for (const gh of res.ghosts){
    if (out.length >= GHOST_CAP) break;
    if (!lanes.includes(gh.kind)) continue;
    const src = onCanvas.get(gh.sourceId);
    if (!src) continue;
    out.push({ ...gh, depth:(src.depth ?? 0) + 1, label:gh.label, sub:`for ${gh.sourceId}` });
  }
  return out;
}

function renderTrace(){
  clearSvg(); showCanvas(false);
  const vp = E('g', { id:'viewport' }); svg.appendChild(vp);
  const nodes = visibleNodes(), edges = visibleEdges();

  /* THE SEVEN LAYERS ARE FIXED. A column leaves the canvas only when the user
     switches its node type off in the sidebar — never because it happens to
     hold nothing. An empty layer on a path is the finding; collapsing it would
     hide exactly what the map exists to show. */
  const lanes = LANE_ORDER.filter(k => state.showKind[k] !== false);
  if (!lanes.length){ setViewBox(1000, 400); status(0, 0); return; }

  // every node judged on its own evidence — never rolled up to its column
  state.gaps = analyseGaps({ nodes });
  const ghosts = ghostsFor(state.gaps, nodes, lanes);

  const L0 = 140, LW = 210, laneX = {};
  lanes.forEach((k, i) => laneX[k] = L0 + i * LW);
  const topPad = 64, rowH = 64;

  const byLane = {};
  lanes.forEach(k => byLane[k] = []);
  nodes.forEach(n => byLane[n.kind]?.push(n));
  ghosts.forEach(g => byLane[g.kind]?.push(g));

  const tallest = Math.max(1, ...lanes.map(k => byLane[k].length));
  const H = Math.max(560, 120 + tallest * rowH);
  const W = Math.max(1000, L0 + lanes.length * LW + 60);

  lanes.forEach((k, i) => {
    vp.appendChild(E('rect', { class:i % 2 ? 'lanebg-b' : 'lanebg-a',
      x:laneX[k] - 95, y:topPad - 14, width:LW - 10, height:H - topPad, rx:8 }));
    vp.appendChild(E('text', { class:'lane', x:laneX[k], y:topPad - 28, 'text-anchor':'middle' },
      KLABEL[k] || k));
    // the column stays and says so itself
    if (!byLane[k].length)
      vp.appendChild(E('text', { class:'lane-empty', x:laneX[k], y:topPad + 44, 'text-anchor':'middle' },
        'no linked artifacts'));
  });

  lanes.forEach(k => {
    byLane[k].sort((a, b) => a.depth - b.depth || String(a.id).localeCompare(String(b.id)));
    byLane[k].forEach((n, i) => {
      n.x = laneX[k]; n.y = topPad + 40 + i * rowH;
      if (!n.ghost){ n.label = nodeLabel(n); n.sub = nodeSub(n); }
    });
  });

  const pos = {}; nodes.forEach(n => pos[n.id] = n);
  for (const e of edges){
    const A = pos[e.s], B = pos[e.t]; if (!A || !B) continue;
    const ai = lanes.indexOf(A.kind), bi = lanes.indexOf(B.kind);
    drawEdge(vp, ai <= bi ? A : B, ai <= bi ? B : A, e.rel, e.cls);
  }
  // the broken relationship, drawn to where it should have gone
  for (const gh of ghosts){
    const A = pos[gh.sourceId]; if (!A) continue;
    const ai = lanes.indexOf(A.kind), bi = lanes.indexOf(gh.kind);
    drawEdge(vp, ai <= bi ? A : gh, ai <= bi ? gh : A, 'expected', 'stale');
  }

  nodes.forEach(n => drawNode(vp, n, n.id === state.cur.root ? 128 : 112,
                                     n.id === state.cur.root ? 46 : 40));
  ghosts.forEach(gh => drawGhost(vp, gh, 112, 40));
  markGaps(vp, nodes, ghosts);

  setViewBox(W, H); resetView();
  status(nodes.length, edges.length);
}

/**
 * One badge per affected NODE — never one per column.
 *
 * A node carrying several findings still gets a single badge (the
 * highest-ranked one owns it); the panel lists them all. Nodes on healthy paths
 * are left completely alone, including nodes in the same column as a flagged one.
 */
function markGaps(vp, nodes, ghosts){
  const res = state.gaps;
  if (!res) return;

  const badge = (n, gap, id) => {
    const cx = n.x + (n.id === state.cur.root ? 70 : 62);
    const all = res.byNode.get(id) || [gap];
    const g = E('g', { class:`gapbadge ${gapTone(gap)}` });
    g.appendChild(E('circle', { cx, cy:n.y, r:8.5 }));
    g.appendChild(E('text', { x:cx, y:n.y + 3.6, 'text-anchor':'middle' }, '!'));
    g.appendChild(E('title', null,
      `${gap.gapType.label} · ${gap.confidence} confidence\n${gap.summary}`
      + (all.length > 1 ? `\n+${all.length - 1} more finding(s) — click to open` : '\nClick to open')));
    g.addEventListener('click', ev => { ev.stopPropagation(); openGap(id); });
    vp.appendChild(g);
  };

  for (const n of nodes){
    const g = primaryGap(res, n.id);
    if (g) badge(n, g, n.id);
  }
  // the same finding, shown again in the column where the path stopped
  for (const gh of ghosts) badge(gh, gh.gap, gh.sourceId);
}

/** Open the contextual gap panel for a node, in place of the node inspector. */
export function openGap(id){
  if (!state.gaps?.byNode.has(id)) return;
  state.selected = id;
  applyHighlightSVG(relatedSets(id).all, id);
  showGapPanel(id, state.gaps.byNode.get(id));
}

/* ---------------------------------------------------------------- view: E2E groups */
function renderWorkflowA(){
  clearSvg(); showCanvas(false);
  const vp = E('g', { id:'viewport' }); svg.appendChild(vp);
  if (WF_SOURCE === 'none'){
    vp.appendChild(E('text', { x:60, y:110, 'font-size':15, 'font-weight':700, fill:'#152321' },
      'No End to End Testcase links in the data'));
    ['The grouping view needs PBIs linked to a workflow. It looked for, in order:',
     '1. data/scenarios/workflows.json  with {WF:{pbis:[...], steps:[...]}}',
     '2. workflow-kind nodes with edges to PBIs  (WF-X --contains--> PBI-001)',
     '3. a "workflow" / "module" / "epic" field on each PBI',
    ].forEach((t, i) => vp.appendChild(E('text', { x:60, y:150 + i * 26, 'font-size':12.5,
      fill:'#657370', 'font-family':'monospace' }, t)));
    setViewBox(1000, 400); status(0, 0); return;
  }

  const root = state.cur.root;
  const mine = Object.keys(RAW.wfGroups).filter(w => RAW.wfGroups[w].has(root));
  const useWfs = mine.length ? mine : Object.keys(RAW.wfGroups).slice(0, 3);
  const lanes = ['wf','story','ac','test','playwright'];
  const L0 = 140, LW = 215, laneX = {};
  lanes.forEach((k, i) => laneX[k] = L0 + i * LW);
  const topPad = 64, rowH = 60, placed = {}, rows = {};
  lanes.forEach(k => rows[k] = []);
  lanes.forEach(k => vp.appendChild(E('text', { class:'lane', x:laneX[k], y:topPad - 28, 'text-anchor':'middle' },
    k === 'wf' ? E2E_LABEL : (KLABEL[k] || k))));

  const nEdges = [];
  for (const wf of useWfs){
    for (const pb of RAW.wfGroups[wf]){
      const sg = buildSubgraph(pb, Math.min(state.depth, 4));
      for (const n of sg.nodes){
        if (!state.showKind[n.kind] || !rows[n.kind]) continue;
        if (!placed[n.id]){ placed[n.id] = { id:n.id, kind:n.kind, meta:n.meta }; rows[n.kind].push(placed[n.id]); }
      }
      nEdges.push(...sg.edges, { s:wf, t:pb, rel:'contains', cls:'structural' });
    }
    if (!placed[wf]){
      const d = RAW.workflows[wf]?.def || {};
      placed[wf] = { id:wf, kind:'wf', meta:{ title:d.title || d.name || '' } };
      rows.wf.push(placed[wf]);
    }
  }

  const H = Math.max(560, 120 + Math.max(...lanes.map(k => rows[k].length)) * rowH);
  lanes.forEach((k, i) => vp.insertBefore(E('rect', { class:i % 2 ? 'lanebg-b' : 'lanebg-a',
    x:laneX[k] - 98, y:topPad - 14, width:LW - 8, height:H - topPad, rx:8 }), vp.firstChild));
  lanes.forEach(k => rows[k].forEach((n, i) => {
    n.x = laneX[k]; n.y = topPad + 40 + i * rowH; n.label = nodeLabel(n); n.sub = nodeSub(n);
  }));

  const pos = {}; Object.values(placed).forEach(n => pos[n.id] = n);
  const seen = new Set();
  for (const e of nEdges){
    const A = pos[e.s], B = pos[e.t]; if (!A || !B) continue;
    const kk = `${e.s}|${e.t}`; if (seen.has(kk)) continue; seen.add(kk);
    if (!state.showEdge[e.cls || 'structural']) continue;
    const li = lanes.indexOf(A.kind), ri = lanes.indexOf(B.kind);
    drawEdge(vp, li <= ri ? A : B, li <= ri ? B : A, e.rel, e.cls || 'structural');
  }
  Object.values(placed).forEach(n => drawNode(vp, n, n.kind === 'wf' ? 120 : 108, 40));

  setViewBox(L0 + lanes.length * LW + 60, H);
  resetView();
  status(Object.keys(placed).length, seen.size, `grouping (${WF_SOURCE})`);
}

/* ---------------------------------------------------------------- 3D */
function render3D(){
  // ensure3D FIRST. showCanvas calls `three?.setActive(on)`, so on the very
  // first switch into 3D it fell through the optional chain, the controller was
  // then created with active:false, and its render loop returned immediately --
  // a blank canvas until you switched away and back.
  const ctl = ensure3D();
  showCanvas(true);
  const nodes = visibleNodes().map(n =>
    ({ id:n.id, kind:n.kind, title:n.meta?.title, label:nodeLabel(n) }));
  const info = ctl.build(nodes, visibleEdges(), { rootId:state.cur.root });
  const note = info.tier === 'all'
    ? `3D · all ${info.labelled} nodes labelled`
    : `3D · ${info.labelled} PBI labels of ${info.nodes} nodes — click a node to name its neighbours`;
  status(info.nodes, info.edges, note);
  if (state.selected) ctl.highlight(relatedSets(state.selected).all, state.selected);
  else ctl.clearHighlight();
}

/* ---------------------------------------------------------------- render */
export function render(){
  if (state.view === 'trace') renderTrace();
  else if (state.view === 'wfA') renderWorkflowA();
  else render3D();
  if (state.selected && state.view !== 'three'){
    applyHighlightSVG(relatedSets(state.selected).all, state.selected);
  }
}
function status(n, e, extra){
  const g = state.gaps?.list.length;
  onStatus({ scope:state.cur.root || '—', nodes:n, edges:e,
             extra: extra ?? (g ? `${g} gap${g === 1 ? '' : 's'} on ${state.gaps.byNode.size} node(s) — click any ! to see why` : undefined) });
}

/* ---------------------------------------------------------------- selection */
export function selectNode(id){
  state.selected = id;
  const rel = relatedSets(id);
  if (state.view === 'three') three?.highlight(rel.all, id);
  else applyHighlightSVG(rel.all, id);
  showDetail(id, rel);
  onStatus({ scope:state.cur.root || '—', nodes:visibleNodes().length, edges:visibleEdges().length,
             extra:`${id} · ${rel.up.size} upstream · ${rel.down.size} downstream` });
}
export function clearSelection(){
  state.selected = null;
  three?.clearHighlight();
  svg.querySelectorAll('.nbox').forEach(g => g.classList.remove('dim', 'hit'));
  svg.querySelectorAll('.eline').forEach(l => l.classList.remove('dim'));
  svg.querySelectorAll('.gapbadge').forEach(b => b.classList.remove('dim'));
  closeDetail();
  status(visibleNodes().length, visibleEdges().length);
}
function applyHighlightSVG(set, focusId){
  svg.querySelectorAll('.nbox').forEach(g => {
    const n = g._node; if (!n?.id) return;
    // a placeholder belongs to the path of the node that expected it
    const id = n.ghost ? n.sourceId : n.id;
    g.classList.toggle('dim', !set.has(id));
    g.classList.toggle('hit', !n.ghost && id === focusId);
  });
  svg.querySelectorAll('.eline').forEach(l => {
    const e = l._e;
    l.classList.toggle('dim', !(e && set.has(e.s) && set.has(e.t)));
  });
}

/* ---------------------------------------------------------------- navigation */
function centerOn(id){
  if (state.view === 'three'){ three?.focus(id); return; }
  const g = [...svg.querySelectorAll('.nbox')].find(x => x._node?.id === id);
  if (!g?._node) return;
  // scroll the node to the middle of the viewport; the browser clamps at the edges
  areaEl.scrollLeft = g._node.x * zoomLevel - areaEl.clientWidth / 2;
  areaEl.scrollTop  = g._node.y * zoomLevel - areaEl.clientHeight / 2;
}

/** Make `id` real on the canvas, then select and centre it. */
export function focusNode(id){
  if (!RAW.edges.length) return;
  if (!state.cur.nodes.some(n => n.id === id)){
    const story = nearestStory(id) || id;
    state.cur = buildSubgraph(story, Math.max(state.depth, 3));
    render();
  }
  setTimeout(() => { selectNode(id); centerOn(id); }, state.view === 'three' ? 60 : 0);
}

export function highlightSet(ids){
  if (!ids?.length) return;
  const set = new Set(ids);
  if (!state.cur.nodes.some(n => set.has(n.id))){
    const seed = ids.find(i => kindOf(i) === 'story') || ids[0];
    state.cur = buildSubgraph(nearestStory(seed) || seed, Math.max(state.depth, 3));
    render();
  }
  setTimeout(() => {
    state.selected = null;
    if (state.view === 'three') three?.highlight(set, null);
    else applyHighlightSVG(set, null);
    onBanner(`${ids.length} artifacts highlighted — click any node to open it`);
  }, 80);
}

/* ---------------------------------------------------------------- scope */
export function showPbi(id){
  const sub = buildSubgraph(id, state.depth);
  if (sub.nodes.length <= 1){ onBanner(`No subgraph for "${id}".`, true); return false; }
  state.cur = sub; state.selected = null; onBanner(null); render();
  return true;
}
export function showOverview(pbiIds, cap = 600){
  if (!pbiIds.length){ onBanner('No PBIs in that selection.', true); return; }
  const d = Math.min(state.depth, 2);   // an overview stays shallow or it is a hairball
  const ov = buildOverview(pbiIds, d, cap);
  state.cur = { root:ov.root, nodes:ov.nodes, edges:ov.edges };
  state.selected = null;
  render();
  onBanner((ov.capped ? `Overview capped at ${cap} nodes — ` : `Overview of ${pbiIds.length} PBIs — `)
    + `${state.cur.nodes.length} nodes at depth ${d}. Pick a single PBI for its full subgraph.`);
}

/* ---------------------------------------------------------------- view / zoom */
export function setView(v){ state.view = v; render(); }
export function fit(){
  if (state.view === 'three'){ three?.fit(); return; }
  zoomLevel = fitZoom(); applyZoom();
  areaEl.scrollLeft = 0; areaEl.scrollTop = 0;
}
export function zoom(f){
  if (state.view === 'three'){ three?.zoom(f); return; }
  zoomCentre(f);
}
export const resize = () => three?.resize();
export const svgMarkup = () => new XMLSerializer().serializeToString(svg);
