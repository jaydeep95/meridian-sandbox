/* ==========================================================================
   gaps.js — the traceability gap model.

   One job: decide, node by node, whether a path through the seven layers is
   sound, and if it is not, say exactly what is wrong and on what evidence.

   Three rules govern everything in here:

   1. GAPS BELONG TO NODES, NEVER TO COLUMNS. A finding is always anchored to
      the one artifact whose relationship is in question. A layer is never
      "bad"; a node in it is.
   2. SOURCE EVIDENCE ONLY. Every finding is derived from the connector data
      (records + edges). /data/ground_truth is the answer key and is never read
      here — a detector that consults it proves nothing.
   3. NO INVENTED FACTS. When the data cannot settle a mapping, that IS the
      finding (ambiguous / insufficient / low-confidence), and the candidates
      are reported side by side rather than one being silently chosen.

   No DOM. Screens render `analyseGaps()`; Impact Analysis, Coverage and
   Automation Maintenance consume the same records.
   ========================================================================== */

import { FULL, RAW, LANE_ORDER, kindOf, titleOf, recordOf, dispKind } from './fabric.js';

/* ------------------------------------------------------------------ types */
/* The seven gap classes. `rank` breaks ties when one node carries several
   findings and only one badge can be drawn: highest rank wins the badge, the
   panel still lists them all. */
export const GAP_TYPE = {
  MISSING_RELATIONSHIP: { id:'missing_relationship', label:'Missing Relationship',  rank:6 },
  MISSING_ARTIFACT:     { id:'missing_artifact',     label:'Missing Artifact',      rank:7 },
  BROKEN_RELATIONSHIP:  { id:'broken_relationship',  label:'Broken / Stale Relationship', rank:5 },
  AMBIGUOUS_MAPPING:    { id:'ambiguous_mapping',    label:'Ambiguous Mapping',     rank:4 },
  MULTIPLE_CANDIDATES:  { id:'multiple_candidates',  label:'Multiple Possible Relationships', rank:3 },
  INSUFFICIENT_INFO:    { id:'insufficient_info',    label:'Insufficient Information', rank:2 },
  LOW_CONFIDENCE:       { id:'low_confidence',       label:'Unable To Determine Confidently', rank:1 },
};

export const CONFIDENCE = { HIGH:'High', MEDIUM:'Medium', LOW:'Low' };

/* ------------------------------------------------------------------ graph helpers */
const adj  = id => FULL.adj[id] || [];
const outs = (id, rel) => adj(id).filter(e => e.from === id && (!rel || e.rel === rel));
const ins  = (id, rel) => adj(id).filter(e => e.to   === id && (!rel || e.rel === rel));
const outIds = (id, rel) => outs(id, rel).map(e => e.to);
const inIds  = (id, rel) => ins(id, rel).map(e => e.from);
const flags  = id => [].concat(recordOf(id)?.quality_flags || []);
const codeType = id => String(recordOf(id)?.type || '').toLowerCase();
const uniq = a => [...new Set(a)];

/** Layer -> the ids of that layer this node can actually reach downstream.
    Walks the FULL graph, not the cropped canvas, so depth never fakes a gap. */
function reach(startId, maxHops = 5){
  const by = {}; LANE_ORDER.forEach(k => by[k] = []);
  const seen = new Set([startId]), q = [[startId, 0]];
  while (q.length){
    const [cur, d] = q.shift();
    if (d >= maxHops) continue;
    for (const e of outs(cur)){
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      const k = kindOf(e.to);
      if (by[k]) by[k].push(e.to);
      q.push([e.to, d + 1]);
    }
  }
  return by;
}

/* A gap always states what was expected, why it is believed missing, and what
   evidence was used. Anything a caller omits is simply absent from the panel;
   nothing is filled in with a guess. */
function gap(o){
  return {
    id: `${o.nodeId}::${o.gapType.id}::${o.layer}`,
    nodeId: o.nodeId,
    nodeKind: kindOf(o.nodeId),
    layer: o.layer,                       // which of the seven layers is at fault
    gapType: o.gapType,
    confidence: o.confidence,
    summary: o.summary,                   // "Automation coverage not found for TC-023."
    expected: o.expected || '',
    reason: o.reason || '',
    evidence: o.evidence || [],           // [{ id, rel, note }]
    candidates: o.candidates || [],       // [{ id, title, why, confidence }] for ambiguity
    recommendation: o.recommendation || '',
    ghost: o.ghost !== false,             // draw a placeholder in `layer`?
  };
}

/* --- candidate scoring --------------------------------------------------
   When several artifacts could satisfy a relationship, the only evidence the
   data offers is the words they share. This is deliberately weak: it is used
   to decide whether ONE candidate stands out, never to assert a mapping on its
   own. A clear winner means the map can name it; anything else is ambiguity,
   and ambiguity is reported rather than resolved by coin-flip. */
const STOP = new Set(['given','when','then','that','with','this','from','into','have','been','which',
  'shall','must','should','their','there','where','while','and','the','for','are','not','all','any',
  'user','system','page','data','list','view','value','field','record','entry','request']);
const words = t => String(t || '').toLowerCase()
  .replace(/([a-z])([A-Z])/g, '$1 $2')            // splitCamelCase -> split Camel Case
  .split(/[^a-z0-9]+/i)
  .filter(w => w.length >= 4 && !STOP.has(w));

/** Shared vocabulary between a criterion and a candidate's symbol/summary/path. */
function lexicalScore(text, candId){
  const rec = recordOf(candId) || {};
  const cand = new Set(words(`${rec.symbol || candId} ${rec.summary || ''} ${rec.path || ''}`));
  if (!cand.size) return { score:0, shared:[] };
  const shared = uniq(words(text).filter(w => cand.has(w)));
  return { score: shared.length, shared };
}

/** Evidence rows for a chain of ids, each annotated with how it was reached. */
const ev = (...rows) => rows.filter(Boolean);
const evRow = (id, rel, note) => ({ id, rel: rel || '', note: note || titleOf(id) });

/* ==========================================================================
   Rules. Each is `{ kind, check(nodeId) -> gap | gap[] | null }`.

   To teach the map a new kind of gap, add a rule — nothing else in this file
   or in the renderer needs to change.
   ========================================================================== */

/* --- Layers 1-2: PBI -> Acceptance Criteria ------------------------------ */

const pbiHasNoAcs = {
  kind:'story',
  check(id){
    if (outIds(id, 'has_ac').length) return null;
    return gap({
      nodeId:id, layer:'ac', gapType:GAP_TYPE.MISSING_ARTIFACT, confidence:CONFIDENCE.HIGH,
      summary:`No acceptance criteria exist for ${id}.`,
      expected:'At least one acceptance criterion, linked by a has_ac relationship from the PBI.',
      reason:'The work item carries no acceptance_criteria in the source record and no has_ac '
           + 'relationship was found. Without ACs there is nothing for a test to verify against, '
           + 'so every downstream layer on this path is unverifiable rather than merely untested.',
      evidence:ev(evRow(id, '', titleOf(id) || 'PBI record present, acceptance_criteria empty')),
      recommendation:`Author testable acceptance criteria on ${id} before assessing its coverage.`,
    });
  },
};

const acNotTestable = {
  kind:'ac',
  check(id){
    const text = titleOf(id).trim();
    const parent = (RAW.meta[id] || {}).parent;
    const parentFlagged = !!parent && flags(parent).includes('ambiguous');
    // Structured ACs (Given / When / Then) are testable by construction.
    const structured = /\bgiven\b[\s\S]*\bthen\b/i.test(text);
    const hedged = /\b(appropriate(ly)?|reasonable|suitable|suitably|as required|relevant|correctly|consistent with user expectations)\b/i.test(text);

    if (!text){
      return gap({
        nodeId:id, layer:'ac', gapType:GAP_TYPE.INSUFFICIENT_INFO, confidence:CONFIDENCE.HIGH,
        summary:`${id} has no criterion text.`,
        expected:'Criterion text stating a precondition, an action and an observable result.',
        reason:'The acceptance criterion record carries an empty text field, so no mapping to code '
             + 'or to a test can be established from it.',
        evidence:ev(parent ? evRow(parent, 'has_ac', 'parent PBI') : null),
        recommendation:`Write the criterion text for ${id}.`,
        ghost:false,
      });
    }
    if (structured || (!hedged && !parentFlagged)) return null;

    return gap({
      nodeId:id, layer:'ac', gapType:GAP_TYPE.INSUFFICIENT_INFO,
      confidence: parentFlagged ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM,
      summary:`${id} is not specific enough to map to code or to a test.`,
      expected:'A criterion naming the condition, the action and the expected result precisely '
             + 'enough that exactly one API behaviour and one test outcome follow from it.',
      reason:(parentFlagged
        ? `The parent work item ${parent} is flagged "ambiguous" in the source, and the criterion `
        : 'The criterion ')
        + 'states an expectation in non-specific terms ("appropriate", "reasonable", "as required") '
        + 'with no threshold, state or observable result. Any API mapping or test assertion derived '
        + 'from it would be a guess, so none is asserted.',
      evidence:ev(
        evRow(id, '', `text: "${text.slice(0, 120)}${text.length > 120 ? '…' : ''}"`),
        parentFlagged ? evRow(parent, 'has_ac', 'parent PBI quality_flags: ambiguous') : null,
      ),
      recommendation:`Rewrite ${id} in Given / When / Then form with a concrete expected result, `
                   + 'then re-run the mapping.',
      ghost:false,   // the AC exists; it is its content that is thin
    });
  },
};

/* --- Layer 3: API Code --------------------------------------------------- */

/* An AC reaches API code only through its tests and their automation
   (ac -> test -> automation -> covers_surface -> endpoint). That chain is
   evidence, not a recorded fact, which is why nothing here claims High. */
const acApiMapping = {
  kind:'ac',
  check(id){
    const tests = outIds(id, 'verified_by');
    if (!tests.length) return null;            // the missing test is the finding, not the API
    // An unautomated test cannot reach code, so its criterion's API mapping is
    // unknowable rather than missing. That root cause is already reported on the
    // test itself; repeating it here as a second finding would double-count it.
    const automated = tests.filter(t => outIds(t, 'automated_by').length);
    if (!automated.length) return null;
    // Only what the spec DIRECTLY declares it covers is evidence. Following the
    // page's own `calls` edges would sweep in every endpoint the screen can
    // reach and make every criterion look ambiguous.
    const specs = uniq(automated.flatMap(t => outIds(t, 'automated_by')));
    const api = uniq(specs.flatMap(pw => outIds(pw, 'covers_surface')))
      .filter(x => codeType(x) === 'api_endpoint');
    const parent = (RAW.meta[id] || {}).parent;
    const acModule = recordOf(parent)?.module;
    const text = titleOf(id);

    if (!api.length){
      return gap({
        nodeId:id, layer:'api', gapType:GAP_TYPE.MISSING_RELATIONSHIP, confidence:CONFIDENCE.MEDIUM,
        summary:`No API endpoint could be mapped to ${id}.`,
        expected:'An API endpoint whose behaviour implements this criterion, reachable as '
               + 'AC → test → automation → covers_surface → endpoint.',
        reason:`${id} is verified by ${tests.length} test case(s) and ${automated.length} of them `
             + 'is automated, but none of those specs covers an API surface — they drive the UI '
             + 'only. The chain that would identify the endpoint stops at the page, so no endpoint '
             + 'is asserted rather than one guessed.',
        evidence:ev(...automated.slice(0, 4).map(t => evRow(t, 'verified_by')),
                    ...uniq(automated.flatMap(t => outIds(t, 'automated_by'))).slice(0, 3)
                      .map(a => evRow(a, 'automated_by', 'covers no API surface'))),
        recommendation:'Record the endpoint this criterion exercises, or extend its automation to '
                     + 'assert against the API so the mapping can be derived.',
      });
    }

    if (api.length < 2) return null;

    /* Several endpoints are reachable. covers_surface records what a spec
       TOUCHES, not what a criterion SPECIFIES, so the journey steps have to be
       told apart from the endpoint actually under test. The only evidence for
       that is wording. Score each candidate; if one clearly wins the mapping is
       determinable and no gap is raised. Otherwise report the ambiguity. */
    const scored = api.map(a => {
      const { score, shared } = lexicalScore(text, a);
      const rec = recordOf(a) || {};
      return { id:a, score, shared, module:rec.module, symbol:rec.symbol || a,
               sameModule: !acModule || rec.module === acModule };
    }).sort((a, b) => b.score - a.score);

    const [top, next] = scored;
    if (top.score >= 2 && top.score > next.score) return null;   // one candidate stands out

    return gap({
      nodeId:id, layer:'api', gapType:GAP_TYPE.AMBIGUOUS_MAPPING, confidence:CONFIDENCE.LOW,
      summary:`${id} maps to ${api.length} candidate API endpoints and the data does not single one out.`,
      expected:'Exactly one API endpoint that implements this criterion.',
      reason:`The ${automated.length} automated test(s) for ${id} run specs covering ${api.length} `
           + `endpoints (${scored.map(c => c.symbol).join(', ')}). covers_surface records what a `
           + 'spec touches, not what a criterion specifies, so a shared journey step cannot be told '
           + 'apart from the endpoint under test. '
           + (top.score === 0
              ? 'No candidate shares any distinctive vocabulary with the criterion text, so there '
              + 'is nothing to rank them by.'
              : `The strongest candidates tie on shared vocabulary (${top.score} term(s) each), so `
              + 'neither can be preferred.')
           + ' No endpoint is asserted.',
      evidence:ev(...automated.slice(0, 3).map(t => evRow(t, 'verified_by')),
                  ...uniq(automated.flatMap(t => outIds(t, 'automated_by'))).slice(0, 2)
                    .map(a => evRow(a, 'automated_by', 'covers every candidate below'))),
      candidates: scored.slice(0, 6).map(c => ({
        id:c.id, title:c.symbol,
        why: (c.shared.length
                ? `Shares "${c.shared.join('", "')}" with the criterion. `
                : 'No shared vocabulary with the criterion. ')
           + (c.sameModule
                ? `Same module as the PBI (${c.module}).`
                : `Module ${c.module || '?'}, outside this PBI's module.`),
        confidence: c.shared.length && c.sameModule ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW,
      })),
      recommendation:'Record the endpoint on the criterion, or split the spec so each covers one '
                   + 'surface. A direct AC to endpoint link, or criterion wording that names the '
                   + 'operation, would resolve this outright.',
      ghost:false,   // endpoints exist; which one applies is the open question
    });
  },
};

/* A surface that no automation touches is a real coverage gap. Restricted to
   endpoints and pages — services and repositories are reached through them and
   are not expected to carry their own spec. */
const surfaceNotCovered = {
  kind:['api','code'],
  check(id){
    const t = codeType(id);
    if (t !== 'api_endpoint' && t !== 'page') return null;
    if (inIds(id, 'covers_surface').length) return null;
    return gap({
      nodeId:id, layer: t === 'page' ? 'code' : 'api',
      gapType:GAP_TYPE.MISSING_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
      summary:`No automation covers this ${t === 'page' ? 'page' : 'endpoint'}.`,
      expected:'At least one automation spec with a covers_surface relationship to this node.',
      reason:'The code node exists and is reachable in the estate, but no spec in the automation '
           + 'inventory declares it as a covered surface. Any defect in it would be found manually.',
      evidence:ev(evRow(id, '', recordOf(id)?.path || ''),
                  ...inIds(id).slice(0, 3).map(x => evRow(x, 'inbound'))),
      recommendation:`Extend an existing spec to cover ${recordOf(id)?.symbol || id}, or record the `
                   + 'covers_surface link if a spec already exercises it.',
      ghost:false,
    });
  },
};

/* --- Layer 4: Test Cases ------------------------------------------------- */

const acNotVerified = {
  kind:'ac',
  check(id){
    if (outIds(id, 'verified_by').length) return null;
    const parent = (RAW.meta[id] || {}).parent;
    return gap({
      nodeId:id, layer:'test', gapType:GAP_TYPE.MISSING_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
      summary:`No test case verifies ${id}.`,
      expected:'A test case linked to this criterion by a verified_by relationship.',
      reason:'No test case lists this criterion in its ac_coverage and no verified_by relationship '
           + 'reaches it. The criterion is unverified — not merely un-automated.',
      evidence:ev(parent ? evRow(parent, 'has_ac', 'parent PBI') : null,
                  evRow(id, '', titleOf(id).slice(0, 110))),
      recommendation:`Write a test case covering ${id} and record it in the test's ac_coverage.`,
    });
  },
};

const testFlags = {
  kind:'test',
  check(id){
    const out = [];
    for (const f of flags(id)){
      if (f.startsWith('duplicate_of:')){
        const twin = f.split(':')[1];
        out.push(gap({
          nodeId:id, layer:'test', gapType:GAP_TYPE.MULTIPLE_CANDIDATES, confidence:CONFIDENCE.HIGH,
          summary:`${id} duplicates ${twin}.`,
          expected:'One test case per behaviour, so coverage and automation counts mean something.',
          reason:`The source record flags this test as a duplicate of ${twin}. Both are linked to `
               + 'the same criteria, so coverage derived from them double-counts and automation '
               + 'effort may be spent twice on one behaviour.',
          evidence:ev(evRow(twin, 'duplicate_of', titleOf(twin)),
                      ...outIds(id, 'automated_by').map(a => evRow(a, 'automated_by'))),
          recommendation:`Retire ${id} or ${twin} and re-point its criteria at the survivor.`,
          ghost:false,
        }));
      } else if (f === 'stale_vs_requirement' || f === 'obsolete'){
        out.push(gap({
          nodeId:id, layer:'ac', gapType:GAP_TYPE.BROKEN_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
          summary: f === 'obsolete'
            ? `${id} tests behaviour that no longer exists.`
            : `${id} no longer matches the requirement it verifies.`,
          expected:'A test whose expected results match the current text of the criteria it covers.',
          reason: f === 'obsolete'
            ? 'The test is flagged obsolete in the source: the behaviour it asserts has been removed '
            + 'or superseded, so a pass proves nothing about the current requirement.'
            : 'The test is flagged stale against its requirement: the criterion was tightened after '
            + 'the test was written, so the test can pass while the current criterion fails.',
          evidence:ev(...inIds(id, 'verified_by').slice(0, 4)
            .map(a => evRow(a, 'verified_by', titleOf(a).slice(0, 90)))),
          recommendation:`Re-baseline ${id} against the current criterion text, then re-record its `
                       + 'expected results.',
          ghost:false,
        }));
      } else if (f === 'wrong_pbi'){
        out.push(gap({
          nodeId:id, layer:'story', gapType:GAP_TYPE.LOW_CONFIDENCE, confidence:CONFIDENCE.MEDIUM,
          summary:`${id} may be attached to the wrong PBI.`,
          expected:'A test linked to the work item whose behaviour it actually exercises.',
          reason:'The source flags this test\'s PBI mapping as suspect. Its coverage therefore '
               + 'credits a work item it may not test, and the true parent looks less covered than '
               + 'it is. The correct parent cannot be determined from the data alone.',
          evidence:ev(...inIds(id).slice(0, 4).map(x => evRow(x, 'inbound'))),
          recommendation:`Confirm the parent work item for ${id} against its steps, then correct the link.`,
          ghost:false,
        }));
      } else if (f === 'incomplete_ac_coverage'){
        out.push(gap({
          nodeId:id, layer:'ac', gapType:GAP_TYPE.MISSING_RELATIONSHIP, confidence:CONFIDENCE.MEDIUM,
          summary:`${id} does not cover every criterion it is credited with.`,
          expected:'A test whose ac_coverage lists every criterion its steps actually exercise.',
          reason:'The source flags this test\'s AC coverage as incomplete: its steps exercise fewer '
               + 'criteria than the mapping claims, so the criteria it is credited with are '
               + 'reported as covered when they are not.',
          evidence:ev(...inIds(id, 'verified_by').slice(0, 5)
            .map(a => evRow(a, 'verified_by', titleOf(a).slice(0, 90)))),
          recommendation:`Reconcile ${id}'s steps with its ac_coverage list and add tests for the `
                       + 'criteria it does not reach.',
          ghost:false,
        }));
      }
    }
    return out;
  },
};

/* --- Layer 5: Automation Scripts ----------------------------------------- */

const testNotAutomated = {
  kind:'test',
  check(id){
    const scripts = outIds(id, 'automated_by');
    const rec = recordOf(id) || {};
    const claimed = [].concat(rec.automation_mapping || []);
    const status = String(rec.automation_status || '').toLowerCase();

    if (scripts.length > 1){
      return gap({
        nodeId:id, layer:'playwright', gapType:GAP_TYPE.MULTIPLE_CANDIDATES,
        confidence:CONFIDENCE.MEDIUM,
        summary:`${id} is automated by ${scripts.length} different specs.`,
        expected:'One automation script per test case, so a failure points at one place.',
        reason:`${scripts.length} specs declare this test in their tc_mapping. Either the flow is `
             + 'genuinely duplicated across specs, or the mapping is wrong in all but one. The data '
             + 'gives no basis for choosing, so all candidates are reported.',
        evidence:ev(...scripts.map(s => evRow(s, 'automated_by', recordOf(s)?.spec_path || titleOf(s)))),
        candidates: scripts.map(s => ({
          id:s, title: titleOf(s) || s,
          why:`health: ${recordOf(s)?.health || 'unknown'} · ${recordOf(s)?.spec_path || 'no spec path'}`,
          confidence: recordOf(s)?.health === 'healthy' ? CONFIDENCE.MEDIUM : CONFIDENCE.LOW,
        })),
        recommendation:'Keep the healthy spec, retire the rest, and correct the tc_mapping entries.',
        ghost:false,
      });
    }
    if (scripts.length) return null;

    // Record says automated, graph says otherwise — that is a broken link, not a missing one.
    if (status === 'automated' || claimed.length){
      return gap({
        nodeId:id, layer:'playwright', gapType:GAP_TYPE.BROKEN_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
        summary:`${id} is recorded as automated but no script is linked to it.`,
        expected:`An automation script matching ${claimed.length ? claimed.join(', ') : 'its automation_status'}.`,
        reason:`The test record states automation_status "${rec.automation_status}"`
             + (claimed.length ? ` and names ${claimed.join(', ')}` : '')
             + ', but no automated_by relationship exists and no spec in the inventory claims this '
             + 'test in its tc_mapping. The script was renamed, deleted, or never committed.',
        evidence:ev(evRow(id, '', `automation_status: ${rec.automation_status || 'unset'}`),
                    ...claimed.map(c => evRow(c, 'automation_mapping',
                      'named by the test record — not found in the graph'))),
        recommendation:`Restore or re-link the script for ${id}, or set its automation_status back to Manual.`,
      });
    }

    const surfaces = reach(id, 4);
    return gap({
      nodeId:id, layer:'playwright', gapType:GAP_TYPE.MISSING_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
      summary:`Automation coverage not found for ${id}.`,
      expected:`A Playwright script covering ${id} or its associated UI / API flow, linked by automated_by.`,
      reason:'No Playwright automation script was identified that maps to this test or to its '
           + 'associated UI / API components. The test record carries automation_status '
           + `"${rec.automation_status || 'unset'}" and no spec declares it in tc_mapping, so the `
           + 'behaviour is verified manually or not at all.',
      evidence:ev(
        ...inIds(id, 'verified_by').slice(0, 2)
          .map(a => evRow(a, 'verified_by', 'criterion this test verifies')),
        ...surfaces.api.slice(0, 2).map(a => evRow(a, 'reachable', 'API surface on this path')),
        ...surfaces.code.slice(0, 2).map(c => evRow(c, 'reachable', 'UI surface on this path')),
      ),
      recommendation:`Create a new Playwright automation script for ${id}`
                   + (surfaces.code.length || surfaces.api.length
                      ? ', targeting the surfaces listed above.' : '.'),
    });
  },
};

const automationUnhealthy = {
  kind:'playwright',
  check(id){
    const rec = recordOf(id) || {};
    const problems = [].concat(rec.problems || []);
    const health = String(rec.health || '').toLowerCase();
    if (!problems.length && (!health || health === 'healthy')) return null;
    const tests = inIds(id, 'automated_by');
    return gap({
      nodeId:id, layer:'playwright', gapType:GAP_TYPE.BROKEN_RELATIONSHIP, confidence:CONFIDENCE.HIGH,
      summary:`${id} is ${health || 'unhealthy'}${problems.length ? ` (${problems.join(', ')})` : ''}.`,
      expected:'A spec whose result is trustworthy evidence that its test cases pass.',
      reason:`The automation inventory records health "${health || 'unknown'}"`
           + (problems.length ? ` with problems: ${problems.join(', ')}` : '')
           + `. The ${tests.length} test case(s) it automates are reported as covered, but a result `
           + 'from this spec does not reliably reflect the behaviour under test.',
      evidence:ev(evRow(id, '', rec.spec_path || ''),
                  ...tests.slice(0, 4).map(t => evRow(t, 'automated_by', titleOf(t).slice(0, 90)))),
      recommendation: problems.includes('duplicate_flow')
        ? `Merge ${id} into the spec it duplicates and re-point its tc_mapping.`
        : problems.includes('targets_removed_behaviour')
        ? `Retire ${id} — the behaviour it asserts no longer exists — and re-cover its tests.`
        : `Repair ${id} (${problems.join(', ') || health}) before trusting its result as coverage.`,
      ghost:false,
    });
  },
};

/* --- Layer 6: UI Code ---------------------------------------------------- */

/* A spec that drives selectors is a UI spec. If it declares no page surface,
   the page it exercises cannot be identified — so a UI change cannot be traced
   back to it. */
const automationNoSurface = {
  kind:'playwright',
  check(id){
    const covered = outIds(id, 'covers_surface');
    const selectors = outIds(id, 'uses_selector');

    if (!covered.length){
      return gap({
        nodeId:id, layer:'code', gapType:GAP_TYPE.INSUFFICIENT_INFO, confidence:CONFIDENCE.MEDIUM,
        summary:`${id} covers no identifiable surface.`,
        expected:'covers_surface relationships naming the pages and endpoints the spec drives.',
        reason:'Parsing the spec produced no surface links, so the code it exercises cannot be '
             + 'identified. Impact analysis over a UI or API change will not find this spec.',
        evidence:ev(evRow(id, '', recordOf(id)?.spec_path || ''),
                    ...selectors.slice(0, 3).map(s => evRow(s, 'uses_selector', ''))),
        recommendation:`Check that ${recordOf(id)?.spec_path || id} is reachable by the parser and `
                     + 'uses data-t selectors.',
        ghost:false,
      });
    }

    const pages = covered.filter(c => kindOf(c) === 'code');
    if (selectors.length && !pages.length){
      const declarers = uniq(selectors.flatMap(s => inIds(s, 'declares_selector')));
      return gap({
        nodeId:id, layer:'code',
        gapType: declarers.length ? GAP_TYPE.MISSING_RELATIONSHIP : GAP_TYPE.INSUFFICIENT_INFO,
        confidence:CONFIDENCE.MEDIUM,
        summary:`${id} drives the UI but no UI code is linked to it.`,
        expected:'A covers_surface relationship to the page or component this spec drives.',
        reason:`The spec uses ${selectors.length} DOM selector(s), so it exercises the UI, yet it `
             + 'covers only API surfaces. '
             + (declarers.length
                ? `The selectors are declared by ${declarers.length} UI node(s), which are the `
                + 'likely surfaces, but no covers_surface link records it.'
                : 'None of its selectors is declared by any known UI node, so the page cannot be '
                + 'identified from the data.'),
        evidence:ev(...selectors.slice(0, 4).map(s => evRow(s, 'uses_selector', '')),
                    ...declarers.slice(0, 3)
                      .map(d => evRow(d, 'declares_selector', 'declares a selector this spec uses'))),
        candidates: declarers.slice(0, 5).map(d => ({
          id:d, title: recordOf(d)?.symbol || titleOf(d) || d,
          why:'Declares one of the selectors this spec drives.', confidence:CONFIDENCE.MEDIUM,
        })),
        recommendation: declarers.length
          ? `Record covers_surface from ${id} to ${recordOf(declarers[0])?.symbol || declarers[0]}.`
          : 'Add data-t selectors to the page this spec drives so the link can be parsed.',
        ghost:false,
      });
    }
    return null;
  },
};

/* --- Layer 7: Defects ---------------------------------------------------- */

/* Absence of defects is not a gap — it is the goal. A defect that points
   nowhere, however, cannot be traced to the behaviour it broke. */
const defectUnattached = {
  kind:'defect',
  check(id){
    if (outs(id).length) return null;
    const rec = recordOf(id) || {};
    const claimed = [].concat(rec.pbi_relationship || [], rec.test_case_relationship || [],
                              rec.automation_relationship || []).filter(Boolean);
    return gap({
      nodeId:id, layer:'defect',
      gapType: claimed.length ? GAP_TYPE.BROKEN_RELATIONSHIP : GAP_TYPE.INSUFFICIENT_INFO,
      confidence: claimed.length ? CONFIDENCE.HIGH : CONFIDENCE.MEDIUM,
      summary: claimed.length
        ? `${id} names artifacts that do not exist in the graph.`
        : `${id} is not linked to anything it was raised against.`,
      expected:'A raised_against or regressed relationship to the work item, test or code involved.',
      reason: claimed.length
        ? `The defect record names ${claimed.join(', ')}, but none of those ids resolves to a node. `
        + 'The defect cannot be traced to the behaviour it reports.'
        : 'The defect record names no work item, test case or automation script, so it cannot be '
        + 'attributed to any path through the map.',
      evidence:ev(evRow(id, '', rec.component || rec.category || ''),
                  ...claimed.slice(0, 4).map(c => evRow(c, 'named by record', 'not found in the graph'))),
      recommendation:`Attach ${id} to the work item or test that surfaced it.`,
      ghost:false,
    });
  },
};

/* --- Any layer: relationships the graph itself distrusts ----------------- */

const staleEdges = {
  kind:'*',
  check(id){
    const bad = outs(id).filter(e => e.cls === 'stale');
    if (!bad.length) return null;
    return gap({
      nodeId:id, layer: kindOf(bad[0].to), gapType:GAP_TYPE.BROKEN_RELATIONSHIP,
      confidence:CONFIDENCE.HIGH,
      summary:`${bad.length} relationship(s) from ${id} are stale.`,
      expected:'Active relationships, so the path downstream of this node reflects today\'s estate.',
      reason:'The relationship record carries status "stale" or a confidence below the trust '
           + 'threshold. It is still drawn, dashed, because removing it would hide the fact that '
           + 'something used to be connected here — but it must not be read as current.',
      evidence:ev(...bad.slice(0, 5)
        .map(e => evRow(e.to, e.rel, `status: ${e.status} · confidence: ${e.conf ?? '?'}`))),
      recommendation:'Re-verify these links against the source system and either refresh or remove them.',
      ghost:false,
    });
  },
};

/* A link that exists only on inferred, sub-threshold evidence is reported as
   undetermined rather than shown as fact. */
const LOW_CONF = 0.9;
const weakEvidence = {
  kind:'*',
  check(id){
    const o = outs(id);
    if (!o.length) return null;
    const weak = o.filter(e => e.cls !== 'stale' && e.conf != null && e.conf < LOW_CONF);
    if (!weak.length || weak.length !== o.length) return null;   // only if EVERY link is weak
    return gap({
      nodeId:id, layer: kindOf(weak[0].to), gapType:GAP_TYPE.LOW_CONFIDENCE, confidence:CONFIDENCE.LOW,
      summary:`Every downstream link from ${id} is inferred, none recorded.`,
      expected:'At least one relationship recorded by a source system rather than inferred.',
      reason:`All ${weak.length} outgoing relationship(s) come from inference `
           + `(${uniq(weak.map(e => e.prov)).join(', ') || 'unknown provenance'}) at confidence `
           + `${Math.min(...weak.map(e => e.conf))}. The path downstream of this node is a best `
           + 'guess, not a fact, and should not be relied on for coverage or impact claims.',
      evidence:ev(...weak.slice(0, 5).map(e => evRow(e.to, e.rel, `${e.prov} · confidence ${e.conf}`))),
      recommendation:`Record the real link for ${id} in the source system to raise it to fact.`,
      ghost:false,
    });
  },
};

/* Registration order does not matter — findings are ranked, not sequenced. */
export const RULES = [
  pbiHasNoAcs, acNotTestable, acNotVerified, acApiMapping, surfaceNotCovered,
  testFlags, testNotAutomated, automationUnhealthy, automationNoSurface,
  defectUnattached, staleEdges, weakEvidence,
];

/* ==========================================================================
   Analysis
   ========================================================================== */

const applies = (rule, kind) =>
  rule.kind === '*' || rule.kind === kind ||
  (Array.isArray(rule.kind) && rule.kind.includes(kind));

/**
 * Evaluate every node on the canvas independently.
 *
 * Independence is the whole point: a finding on one PBI's path never marks
 * another path, and never marks the layer they share.
 *
 * @param  {{nodes:Array}} sub  the current subgraph (canvas scope)
 * @return {{byNode:Map, list:Array, ghosts:Array, counts:Object}}
 */
export function analyseGaps(sub){
  const byNode = new Map(), list = [];
  for (const n of (sub?.nodes || [])){
    const found = [];
    for (const rule of RULES){
      if (!applies(rule, n.kind)) continue;
      const r = rule.check(n.id);
      if (!r) continue;
      for (const g of [].concat(r)) if (g) found.push(g);
    }
    if (!found.length) continue;
    // highest-ranked finding first: that one owns the badge, the rest show in the panel
    found.sort((a, b) => b.gapType.rank - a.gapType.rank);
    byNode.set(n.id, found);
    list.push(...found);
  }

  /* Placeholders for the layer a path never reaches. Emitted only for findings
     that assert something is genuinely absent, so a path visibly stops in the
     column where it broke instead of the column quietly disappearing. */
  const ghosts = [];
  for (const g of list){
    if (!g.ghost) continue;
    ghosts.push({
      id:`ghost:${g.nodeId}:${g.layer}`,
      kind:g.layer, ghost:true, sourceId:g.nodeId, gap:g,
      label: g.gapType === GAP_TYPE.MISSING_ARTIFACT ? 'none authored' : 'not found',
    });
  }

  const counts = {};
  for (const g of list) counts[g.gapType.id] = (counts[g.gapType.id] || 0) + 1;
  return { byNode, list, ghosts, counts };
}

/**
 * Two visual registers, and the distinction matters more than the colour:
 *
 *   'assert'  — the map is stating something IS wrong. Something expected is
 *               absent, or a recorded link is no longer trustworthy.
 *   'unknown' — the map CANNOT TELL. The data is ambiguous, thin, or too
 *               weakly evidenced to decide, and no answer is being asserted.
 *
 * Reading a "cannot tell" as a defect is the mistake this split exists to
 * prevent.
 */
export const gapTone = g =>
  ['missing_relationship', 'missing_artifact', 'broken_relationship'].includes(g.gapType.id)
    ? 'assert' : 'unknown';

/** The badge-owning finding for a node, or null. */
export const primaryGap = (res, id) => res.byNode.get(id)?.[0] || null;

/** Layer-agnostic label used by the panel header and by other screens. */
export const describeNode = id =>
  `${dispKind(kindOf(id))}: ${id}${titleOf(id) ? ` – ${titleOf(id)}` : ''}`;
