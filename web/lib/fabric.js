/* ==========================================================================
   fabric.js — the data layer. Loads /data, builds the graph, and derives the
   views every screen needs. No DOM, no rendering: import this from anywhere.

   Everything here is deterministic. The reasoning service (service.js) can
   reword these results; it never produces them.
   ========================================================================== */

export const KHEX = {
  story:'#6D5BD0', ac:'#26324A', test:'#C97A1F', playwright:'#9A6410',
  code:'#12946E', defect:'#8A94A6', api:'#B4463A', wf:'#0F6156',
};
export const KC = Object.fromEntries(
  Object.entries(KHEX).map(([k, v]) => [k, parseInt(v.slice(1), 16)]));
export const KLABEL = {
  story:'PBIs', ac:'Acceptance Criteria', api:'API Code', test:'Test Cases',
  playwright:'Automation Scripts', code:'UI Code', defect:'Defects', wf:'End to End Testcases',
};
export const EC = { structural:'#12946E', derived:'#C97A1F', stale:'#C0392B' };

/* The seven fixed traceability layers. This array IS the column order of the
   traceability map, and every one of them is rendered on every draw whether or
   not it holds a node: a layer that is empty on a given path is the finding,
   not a reason to collapse the column. Nothing here is derived from the data. */
export const LANE_ORDER = ['story','ac','api','test','playwright','code','defect'];

/* Code nodes carry their own `type`. These are the front-end half and land in
   the UI Code layer; everything else under `code:` -- routes, controllers,
   services, business rules, repositories, entities, utils, external clients --
   is server-side and lands in API Code. Two layers, one code estate. */
export const UI_CODE_TYPES = new Set(['page','ui_component','component','view','screen']);

/** True for both code layers. Use this, never `k === 'code'`, wherever the
    question is "is this source code?" rather than "which code column?". */
export const isCodeKind = k => k === 'code' || k === 'api';
export const E2E_LABEL = 'End to End Testcases';

export const esc = v => String(v == null ? '' : v)
  .replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
export const pick = (o, ks) => { for (const k of ks) if (o && o[k] != null) return o[k]; };
export const edgeColor = cls => EC[cls] || EC.derived;
export const dispKind = k => KLABEL[k] || k;
export function dispType(t){
  if (t == null) return t;
  const s = String(t).toLowerCase();
  return (s === 'workflow' || s === 'e2e' || s.includes('end to end') || s.includes('end-to-end'))
    ? E2E_LABEL : t;
}

/* ---------------------------------------------------------------- adapter */
const eF = e => pick(e, ['from','source','s','from_id','src']);
const eT = e => pick(e, ['to','target','t','to_id','dst']);
const eR = e => pick(e, ['rel','type','relationship','kind']) || 'related';
const eP = e => String(pick(e, ['provenance','prov','source_system','origin']) || '');
const eC = e => { const c = pick(e, ['confidence','conf','c','score']); return c == null ? null : Number(c); };
const eS = e => String(pick(e, ['status','state']) || 'active');

export function edgeClass(e){
  const st = eS(e).toLowerCase(), cf = eC(e);
  if (st === 'stale' || st === 'superseded' || (cf != null && cf < 0.8)) return 'stale';
  const p = eP(e).toLowerCase();
  if (['ado','git','structural','human','automation-map','automation_map','parsed','ado-link','ado_link']
      .some(x => p.includes(x))) return 'structural';
  if (cf != null && cf >= 1.0) return 'structural';
  return 'derived';
}

export function nodeKind(id, t){
  // ID PREFIX FIRST. A TC-* is a test regardless of its test_type: test_type is a
  // SUBTYPE (Functional/Boundary/Workflow/API), not the node kind.
  const s = String(id).toUpperCase();
  // 'code:' is unambiguous and must be tested before the workflow check: code
  // nodes live under src/**/workflow/** and would otherwise match WORKFLOW.
  // A code node's layer comes from its recorded type, not its id.
  if (String(id).startsWith('code:'))
    return UI_CODE_TYPES.has(String(t || '').toLowerCase()) ? 'code' : 'api';
  // Selectors are the DOM contract a page declares and a spec consumes -- UI.
  if (String(id).startsWith('selector:')) return 'code';
  if (s.startsWith('WF-') || s.startsWith('WF_')) return 'wf';
  if (s.includes('-AC') || s.includes(':AC') || /^AC[-_:]?\d/.test(s)) return 'ac';
  if (s.startsWith('PBI') || s.startsWith('US') || s.includes('WORKITEM')) return 'story';
  if (s.startsWith('TC') || s.startsWith('TEST')) return 'test';
  if (s.startsWith('PW') || s.includes('.SPEC')) return 'playwright';
  if (s.startsWith('DEF') || s.startsWith('BUG')) return 'defect';
  if (/^(GET|POST|PUT|DELETE|PATCH)\s+\//.test(String(id))) return 'api';
  if (String(id).startsWith('/')) return 'api';
  if (t){ t = String(t).toLowerCase();
    if (t.includes('stor') || t.includes('pbi')) return 'story';
    if (t === 'ac' || t.includes('criter') || t.includes('accept')) return 'ac';
    if (t.includes('test')) return 'test';
    if (t.includes('play') || t.includes('auto')) return 'playwright';
    if (t.includes('defect') || t.includes('bug')) return 'defect';
    if (t.includes('workflow') || t.includes('process')) return 'wf';
    if (t.includes('page') || t.includes('component') || t.includes('screen')) return 'code';
    if (t.includes('endpoint') || t.includes('route') || t.includes('controller')
        || t.includes('surface')) return 'api';
    if (t.includes('code') || t.includes('service') || t.includes('module')) return 'api'; }
  if (s.startsWith('CODE') || s.includes('SERVICE') || s.includes('/')) return 'api';
  return 'api';
}

/* ---------------------------------------------------------------- state */
export const RAW  = { edges:[], meta:{}, workflows:{}, wfGroups:{} };
export const FULL = { adj:{} };
export let PBI_INDEX = [];
export let WF_SOURCE = 'none';

export const kindOf  = id => nodeKind(id, (RAW.meta[id] || {}).type);
export const titleOf = id => String((RAW.meta[id] || {}).title || '');
export const recordOf = id => (RAW.meta[id] || {}).meta || null;

/* ---------------------------------------------------------------- loading */
// Screens live in /web, data in /data — try the parent first, then the root, so
// the same module works whether you serve /web or the repo root.
const P = (...names) => names.flatMap(n => [`../data/${n}`, `data/${n}`, n.split('/').pop()]);
const PATHS = {
  edges: P('fabric/metadata_relationships.json'),
  nodes: P('ado/pbis.json','ado/test_cases.json','ado/defects.json',
           'git/code_nodes.json','playwright/automation_inventory.json'),
  wf:    P('scenarios/workflows.json'),
};

async function tryFetch(paths){
  for (const p of paths){
    try { const r = await fetch(p); if (r.ok) return { path:p, data: await r.json() }; } catch {}
  }
  return null;
}

export async function loadFabric(){
  const er = await tryFetch(PATHS.edges);
  if (!er) return false;
  ingestEdges(er.data);
  // node files are fetched individually so one missing file is not fatal
  for (const p of PATHS.nodes){ const r = await tryFetch([p]); if (r) ingestNodes(r.data); }
  const wf = await tryFetch(PATHS.wf); if (wf) ingestWorkflows(wf.data);
  buildAdjacency(); detectWorkflows(); buildPbiIndex();
  return true;
}

export function ingestEdges(arr){
  if (!Array.isArray(arr)) arr = arr.edges || arr.relationships || arr.data || [];
  RAW.edges = arr
    .map(e => ({ from:eF(e), to:eT(e), rel:eR(e), prov:eP(e), conf:eC(e), status:eS(e), cls:edgeClass(e) }))
    .filter(e => e.from && e.to);
}
export function ingestNodes(arr){
  if (!Array.isArray(arr)) arr = arr.items || arr.data || Object.values(arr);
  if (!Array.isArray(arr)) return;
  for (const o of arr){
    const id = pick(o, ['id','ID','key','pbi_id','tc_id']); if (!id) continue;
    RAW.meta[id] = Object.assign(RAW.meta[id] || {}, {
      title: pick(o, ['title','name','objective','Title']),
      type:  pick(o, ['type','entity_type','work_item_type','test_type']),
      flags: pick(o, ['quality_flags','flags']),
      health: pick(o, ['health']),
      workflow: pick(o, ['workflow','process','module','epic']),
      meta: o,
    });
    // acceptance criteria live inside their story; index them as first-class nodes
    for (const ac of (o.acceptance_criteria || [])){
      RAW.meta[ac.id] = Object.assign(RAW.meta[ac.id] || {},
        { title: ac.text, type:'ac', meta: ac, parent: id });
    }
  }
}
export function ingestWorkflows(data){
  const add = (id, def) => {
    RAW.workflows[id] = { def };
    // Index it like any other artifact. Without this the inspector had no
    // record to show and reported the workflow as an unindexed literal, even
    // though workflows.json describes it in full.
    RAW.meta[id] = Object.assign(RAW.meta[id] || {}, {
      title: pick(def, ['title','name','description']) || id,
      type: 'workflow',
      meta: def,
    });
  };
  if (Array.isArray(data)) data.forEach(w => { const id = pick(w, ['id','name']); if (id) add(id, w); });
  else for (const k in data) add(k, data[k]);
}
export function looksLikeEdges(j){
  const a = Array.isArray(j) ? j : (j.edges || j.relationships || j.data);
  return Array.isArray(a) && a.length && !!(eF(a[0]) && eT(a[0]));
}

export function buildAdjacency(){
  FULL.adj = {};
  for (const e of RAW.edges){
    (FULL.adj[e.from] = FULL.adj[e.from] || []).push(e);
    (FULL.adj[e.to]   = FULL.adj[e.to]   || []).push(e);
  }
}
export function detectWorkflows(){
  RAW.wfGroups = {}; let any = false;
  for (const k in RAW.workflows){
    const d = RAW.workflows[k].def || {};
    const pbis = pick(d, ['pbis','stories','members']) || [];
    if (pbis.length){ RAW.wfGroups[k] = new Set(pbis); any = true; }
  }
  if (any){ WF_SOURCE = 'file'; return; }
  for (const e of RAW.edges){
    if (kindOf(e.from) === 'wf'){ (RAW.wfGroups[e.from] = RAW.wfGroups[e.from] || new Set()).add(e.to); any = true; }
    if (kindOf(e.to)   === 'wf'){ (RAW.wfGroups[e.to]   = RAW.wfGroups[e.to]   || new Set()).add(e.from); any = true; }
  }
  if (any){ WF_SOURCE = 'edges'; return; }
  for (const id in RAW.meta){
    const w = RAW.meta[id].workflow;
    if (w && kindOf(id) === 'story'){ (RAW.wfGroups[w] = RAW.wfGroups[w] || new Set()).add(id); any = true; }
  }
  WF_SOURCE = any ? 'field' : 'none';
}
export function buildPbiIndex(){
  PBI_INDEX = Object.keys(RAW.meta)
    .filter(id => kindOf(id) === 'story')
    .map(id => { const m = RAW.meta[id] || {}, rec = m.meta || {};
      return { id, title: m.title || '', module: rec.module || m.workflow || '' }; })
    .sort((a, b) => a.id.localeCompare(b.id));
  return PBI_INDEX;
}
export const processList = () => {
  const f = Object.keys(RAW.workflows || {});
  return f.length ? f : Object.keys(RAW.wfGroups || {});
};
/**
 * Everything an end-to-end workflow reaches, grouped by traceability layer.
 *
 * workflows.json names only the PBIs and the steps. The rest -- criteria,
 * tests, automation, surfaces, defects -- is walked from the graph, so the
 * scope of a workflow is derived the same way every other view derives its
 * numbers rather than being a second list that can drift from the first.
 */
export function workflowScope(wf){
  const def = (RAW.workflows[wf] || {}).def || {};
  const by = {}; LANE_ORDER.forEach(k => by[k] = []);
  const push = id => { const k = kindOf(id); if (by[k]) by[k].push(id); };

  by.story = pbisForProcess(wf).slice();
  for (const p of by.story){
    for (const e of neighbours(p, 'has_ac', 'out')) by.ac.push(e.to);
    for (const e of neighbours(p, 'verified_by', 'out')) by.test.push(e.to);
  }
  for (const a of [...by.ac])
    for (const e of neighbours(a, 'verified_by', 'out')) by.test.push(e.to);
  by.test = [...new Set(by.test)];
  for (const t of by.test)
    for (const e of neighbours(t, 'automated_by', 'out')) by.playwright.push(e.to);
  for (const w of [...new Set(by.playwright)])
    for (const e of neighbours(w, 'covers_surface', 'out')) push(e.to);
  // defects reach a workflow through either the story or the test it broke
  for (const id of [...by.story, ...by.test])
    for (const e of neighbours(id, 'raised_against')){
      const other = e.from === id ? e.to : e.from;
      if (kindOf(other) === 'defect') by.defect.push(other);
    }

  for (const k in by) by[k] = [...new Set(by[k])].sort();
  const counts = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length]));
  return { id:wf, def, steps: def.steps || [], by, counts,
           modules: def.modules || [], apis: def.apis || [], routes: def.routes || [] };
}

export function pbisForProcess(wf){
  const def = (RAW.workflows[wf] || {}).def || {};
  const listed = def.pbis || def.stories || def.members;
  if (listed && listed.length) return listed.slice();
  return RAW.wfGroups[wf] ? [...RAW.wfGroups[wf]] : [];
}

/* ---------------------------------------------------------------- traversal */
export function resolveId(root){
  if (FULL.adj[root]) return root;
  const up = String(root).toUpperCase();
  return Object.keys(FULL.adj).find(k =>
    k.toUpperCase() === up || k.toUpperCase().endsWith(':' + up) || k.toUpperCase().includes(up)) || root;
}

export function buildSubgraph(root, maxDepth){
  root = resolveId(root);
  const seen = new Map([[root, 0]]), q = [root], used = new Set(), edges = [];
  while (q.length){
    const cur = q.shift(), d = seen.get(cur), ck = kindOf(cur);
    if (d >= maxDepth) continue;
    for (const e of (FULL.adj[cur] || [])){
      const other = e.from === cur ? e.to : e.from, ok = kindOf(other);
      const rec = () => { const k = `${e.from}|${e.to}|${e.rel}`; if (!used.has(k)){ used.add(k); edges.push(e); } };
      // code stop-rule: record the edge but do not expand out of code into non-code
      if (isCodeKind(ck) && other !== root && !isCodeKind(ok) && !seen.has(other)){ rec(); continue; }
      rec();
      if (!seen.has(other)){ seen.set(other, d + 1); q.push(other); }
    }
  }
  const nodes = [...seen.keys()].map(id => {
    const m = RAW.meta[id] || {};
    return { id, kind:kindOf(id), depth:seen.get(id),
             meta:{ title:m.title, flags:m.flags, health:m.health, workflow:m.workflow, meta:m.meta } };
  });
  const eList = edges.filter(e => seen.has(e.from) && seen.has(e.to))
    .map(e => ({ s:e.from, t:e.to, rel:e.rel, prov:e.prov, c:e.conf, cls:e.cls, status:e.status }));
  return { root, nodes, edges:eList };
}

export function buildOverview(pbiIds, maxDepth, cap = 600){
  const nodes = new Map(), keys = new Set(), edges = []; let capped = false;
  for (const root of pbiIds){
    const sub = buildSubgraph(root, maxDepth);
    for (const n of sub.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n);
    for (const e of sub.edges){ const k = `${e.s}|${e.t}|${e.rel}`; if (!keys.has(k)){ keys.add(k); edges.push(e); } }
    if (nodes.size > cap){ capped = true; break; }
  }
  return { root: pbiIds[0] || '', nodes:[...nodes.values()], edges, capped };
}

/** Follow edges in their from->to direction ('down') or backwards ('up'). */
export function walkDir(start, dir){
  const acc = new Set(), seen = new Set([start]), q = [start];
  while (q.length){
    const c = q.shift();
    for (const e of (FULL.adj[c] || [])){
      const isOut = e.from === c;
      if (dir === 'down' && !isOut) continue;
      if (dir === 'up' && isOut) continue;
      const other = isOut ? e.to : e.from;
      if (seen.has(other)) continue;
      seen.add(other); acc.add(other); q.push(other);
    }
  }
  return acc;
}
export function relatedSets(id){
  const down = walkDir(id, 'down'), up = walkDir(id, 'up');
  const all = new Set([id, ...down, ...up]);
  return { up, down, all };
}
export function nearestStory(id){
  if (kindOf(id) === 'story') return id;
  const seen = new Set([id]), q = [id];
  while (q.length){
    const c = q.shift();
    for (const e of (FULL.adj[c] || [])){
      const o = e.from === c ? e.to : e.from;
      if (seen.has(o)) continue;
      if (kindOf(o) === 'story') return o;
      seen.add(o); q.push(o);
    }
  }
  return null;
}
export function neighbours(id, rel, dir){
  return (FULL.adj[id] || []).filter(e => {
    if (rel && e.rel !== rel) return false;
    if (dir === 'out' && e.from !== id) return false;
    if (dir === 'in'  && e.to   !== id) return false;
    return true;
  });
}

/* ==========================================================================
   Derived views — the QA console screens read these, not the raw graph.
   ========================================================================== */

const CRIT_WEIGHT = { critical:40, high:25, medium:10, low:3 };

/** One row per story: AC quality, coverage, evidence class, risk rank. */
export function coverageRows(){
  const rows = [];
  for (const p of PBI_INDEX){
    const rec = recordOf(p.id) || {};
    const acs = (rec.acceptance_criteria || []).map(a => a.id);
    const flags = [].concat(rec.quality_flags || []);

    let covered = 0; const tests = new Set(); let bestCls = null; let minConf = null;
    const consider = edges => { for (const e of edges){
      tests.add(e.to);
      const cls = e.cls;
      if (bestCls === null || (bestCls === 'stale' && cls !== 'stale')
          || (bestCls === 'derived' && cls === 'structural')) bestCls = cls;
      if (e.conf != null && (minConf === null || e.conf < minConf)) minConf = e.conf;
    }};
    consider(neighbours(p.id, 'verified_by', 'out'));
    for (const ac of acs){
      const v = neighbours(ac, 'verified_by', 'out');
      if (v.length) covered++;
      consider(v);
    }

    const coverage = tests.size === 0 ? 'uncovered'
      : (acs.length && covered < acs.length ? 'partial' : 'covered');
    const evidence = tests.size === 0 ? 'insufficient' : (bestCls || 'derived');

    let acQuality;
    if (!acs.length) acQuality = { label:'No ACs found', bad:true };
    else if (flags.length) acQuality = { label:`${acs.length} ACs · flagged: ${flags.join(', ')}`, bad:true };
    else acQuality = { label:`${acs.length} ACs · testable`, bad:false };

    const defects = neighbours(p.id, 'raised_against').map(e => e.from === p.id ? e.to : e.from)
      .filter(x => kindOf(x) === 'defect');

    const crit = String(rec.business_criticality || '').toLowerCase();
    const risk = (CRIT_WEIGHT[crit] || 5)
      + (coverage === 'uncovered' ? 30 : coverage === 'partial' ? 12 : 0)
      + defects.length * 8
      + (acs.length ? 0 : 15)
      + flags.length * 6;

    rows.push({ id:p.id, title:p.title, module:rec.module || '', criticality:rec.business_criticality || '',
                priority:rec.priority || '', status:rec.status || '', release:rec.release || '',
                acs, acCovered:covered, tests:[...tests], coverage, evidence, minConf,
                defects, acQuality, risk, flags });
  }
  // highest risk first — the point of the screen is triage, not insertion order
  rows.sort((a, b) => b.risk - a.risk || a.id.localeCompare(b.id));
  rows.forEach((r, i) => r.rank = i + 1);
  return rows;
}

export function coverageKpis(rows){
  return {
    ingested: rows.length,
    covered:  rows.filter(r => r.coverage === 'covered').length,
    uncovered:rows.filter(r => r.coverage === 'uncovered').length,
    unknown:  rows.filter(r => r.evidence === 'stale' || (r.coverage === 'partial')).length,
    noAcs:    rows.filter(r => !r.acs.length).length,
  };
}

/** Every code node, as candidate change sources for impact analysis. */
export function codeNodes(){
  return Object.keys(RAW.meta).filter(id => isCodeKind(kindOf(id)))
    .map(id => { const r = recordOf(id) || {};
      return { id, symbol:r.symbol || id, path:r.path || '', module:r.module || '', type:r.type || '' }; })
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/**
 * Code nodes ordered by how much they actually reach. A leaf module has a blast
 * radius of one and makes a useless landing state, so the picker leads with the
 * shared services that matter.
 */
export function codeNodesRanked(){
  return codeNodes()
    .map(c => ({ ...c, reach: walkDir(c.id, 'up').size }))
    .sort((a, b) => b.reach - a.reach || a.symbol.localeCompare(b.symbol));
}

/**
 * Blast radius of a change: everything that transitively points AT this node.
 *
 * Two kinds of reach, kept apart because their evidence differs:
 *   STRUCTURAL — a real edge chain (code->code, defect->code, story->ac->test).
 *   DERIVED    — the module bridge. /data joins code to QA only through defects,
 *                so a change with no defect history would otherwise show zero QA
 *                impact. Stories in the same module as an affected code node are
 *                included and flagged derived, never presented as fact.
 */
export function impactFor(seedId){
  const up = walkDir(seedId, 'up');
  const by = { code:[], defect:[], test:[], story:[], ac:[], playwright:[], api:[] };
  for (const id of up){ const k = kindOf(id); if (by[k]) by[k].push(id); }

  const structural = new Set(up);
  const modules = new Set();
  for (const id of [seedId, ...by.code, ...by.api]){ const m = recordOf(id)?.module; if (m && m !== 'shared') modules.add(m); }
  if (modules.size){
    for (const p of PBI_INDEX){
      if (!modules.has(p.module) || structural.has(p.id)) continue;
      by.story.push(p.id);
      for (const e of neighbours(p.id, 'has_ac', 'out')) if (!structural.has(e.to)) by.ac.push(e.to);
      for (const e of neighbours(p.id, 'verified_by', 'out')) if (!structural.has(e.to)) by.test.push(e.to);
    }
    for (const t of [...by.test])
      for (const e of neighbours(t, 'automated_by', 'out')) if (!by.playwright.includes(e.to)) by.playwright.push(e.to);
  }
  for (const k in by) by[k] = [...new Set(by[k])].sort();

  const untested = by.ac.filter(a => !neighbours(a, 'verified_by', 'out').length);
  const noAutomation = by.test.filter(t => !neighbours(t, 'automated_by', 'out').length);
  const rows = [];
  const reason = {
    code:'Depends on the changed module',
    api:'Server-side code reached by this change',
    defect:'Previously raised against this component',
    ac:'Verified by a test that reaches the changed module',
    story:'Parent of an impacted acceptance criterion',
    test:'Exercises code reached by this change',
    playwright:'Automates an impacted test',
  };
  for (const k of ['ac','story','api','test','playwright','code','defect']){
    for (const id of by[k].slice(0, 40)){
      const tested = k === 'ac' ? neighbours(id, 'verified_by', 'out').length > 0
                   : k === 'test' ? neighbours(id, 'automated_by', 'out').length > 0 : null;
      const via = structural.has(id) ? 'structural' : 'derived';
      rows.push({ id, kind:k, title:titleOf(id), reason:reason[k] || '', tested, via,
                  evidence: via === 'structural' ? 'a recorded edge chain' : 'same module as an affected code node' });
    }
  }
  const total = Object.values(by).reduce((n, a) => n + a.length, 0);
  return { seed:seedId, by, rows, structural,
           kpis:{ impacted:total, untested:untested.length + noAutomation.length,
                  highRisk:untested.length, ready:by.playwright.length } };
}

/** Automation candidates: real gaps in the graph, highest risk first. */
export function automationCandidates(){
  const out = [];

  // 1. tests that exist but nothing automates — the design is already written
  for (const id of Object.keys(RAW.meta)){
    if (kindOf(id) !== 'test') continue;
    if (neighbours(id, 'automated_by', 'out').length) continue;
    const rec = recordOf(id) || {};
    const steps = (rec.steps || []).map(s => `Given ${s.action}${s.expected ? `, then ${s.expected}` : ''}`);
    out.push({ id, title:rec.title || titleOf(id), source:'Coverage gap · manual test',
               kind:'test', priority:rec.priority || '', steps,
               origin:'authored', note:'Steps are the test case’s own recorded steps.' });
  }

  // 2. acceptance criteria with no test at all — a design has to be proposed
  for (const id of Object.keys(RAW.meta)){
    if (kindOf(id) !== 'ac') continue;
    if (neighbours(id, 'verified_by', 'out').length) continue;
    const text = titleOf(id);
    if (!text) continue;
    out.push({ id, title:text.slice(0, 90), source:'Coverage gap · no test', kind:'ac', priority:'',
               steps:proposeSteps(text), origin:'derived',
               note:'Proposed from the acceptance criterion text — review before generating.' });
  }

  // 3. automation that exists but looks unhealthy
  for (const id of Object.keys(RAW.meta)){
    if (kindOf(id) !== 'playwright') continue;
    const rec = recordOf(id) || {};
    const problems = [].concat(rec.problems || []);
    if (!problems.length) continue;
    out.push({ id, title:rec.title || titleOf(id), source:`Automation health · ${problems.join(', ')}`,
               kind:'playwright', priority:'', steps:[], origin:'health',
               note:`Recorded problems: ${problems.join(', ')}.` });
  }

  const w = { test:2, ac:3, playwright:1 };
  out.sort((a, b) => (w[b.kind] - w[a.kind]) || a.id.localeCompare(b.id));
  return out;
}

/** Split an AC sentence into Given/When/Then, without inventing content. */
function proposeSteps(text){
  const t = String(text).trim();
  const m = t.match(/^\s*given\s+(.+?)[,;]\s*when\s+(.+?)[,;]\s*then\s+(.+)$/i);
  if (m) return [`Given ${m[1].trim()}`, `When ${m[2].trim()}`, `Then ${m[3].trim()}`];
  const parts = t.split(/,\s*(?=then\b)|\.\s+/i).filter(Boolean);
  if (parts.length >= 2) return parts.map((p, i) => (i === 0 ? `Given ${p.trim()}` : `Then ${p.trim()}`));
  return [`Then ${t}`];
}
