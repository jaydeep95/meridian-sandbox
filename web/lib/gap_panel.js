/* ==========================================================================
   gap_panel.js — the "why is there a ! here?" drawer.

   Renders into the same #detail panel the node inspector uses, with the same
   .ml / .mrow / .hrow / .flag classes, so a gap explanation looks like every
   other panel in the console rather than a bolted-on dialog.

   It explains one node's findings and nothing else. It never summarises a
   column, and it never states a mapping the data does not support: where the
   evidence is inconclusive the candidates are listed side by side with what
   each one has going for it.
   ========================================================================== */

import { KHEX, esc, kindOf, titleOf, recordOf, dispKind, edgeColor } from './fabric.js';
import { CONFIDENCE } from './gaps.js';

let cfg = { onGoto:null };

export function initGapPanel(options = {}){ cfg = { ...cfg, ...options }; }

export function closeGapPanel(){ document.getElementById('detail')?.classList.remove('open'); }

/* Confidence is the reader's cue for how hard to lean on a finding, so it gets
   a colour rather than plain text. Mirrors the edge-provenance language:
   green = recorded fact, amber = inferred, red = distrusted. */
const CONF_COLOUR = {
  [CONFIDENCE.HIGH]:  'var(--green)',
  [CONFIDENCE.MEDIUM]:'var(--orange)',
  [CONFIDENCE.LOW]:   'var(--red)',
};

const section = (label, html) => `<div class="ml">${esc(label)}</div>${html}`;
const para = t => `<div class="mrow">${esc(t)}</div>`;

/** A node reference row, styled like the hierarchy rows in the inspector. */
function nodeRow(id, rel, note){
  const k = kindOf(id);
  return `<div class="hrow" data-goto="${esc(id)}" title="${esc(titleOf(id))}">`
    + `<span class="dot" style="background:${KHEX[k] || '#8A94A6'}"></span>`
    + `<span class="hid">${esc(id)}</span>`
    + (rel ? `<span class="rel" style="background:${edgeColor('derived')}">${esc(rel)}</span>` : '')
    + `<span class="htitle">${esc(note || titleOf(id))}</span></div>`;
}

/**
 * The evidence chain, drawn as the path it actually is.
 *
 * The requirement asks for the upstream/downstream nodes the conclusion rests
 * on, followed by the statement of what was not found — so the reader can
 * check the reasoning rather than take it on trust.
 */
function evidenceHtml(gap){
  if (!gap.evidence.length)
    return '<div class="hcap">No corroborating nodes — the finding rests on the record itself.</div>';
  let h = '<div class="htree">';
  gap.evidence.forEach((e, i) => {
    h += `<div class="hrow gap-eviv" data-goto="${esc(e.id)}" title="${esc(titleOf(e.id))}">`
      + `<span class="guide">${i ? '↓' : '•'}</span>`
      + `<span class="dot" style="background:${KHEX[kindOf(e.id)] || '#8A94A6'}"></span>`
      + `<span class="hid">${esc(e.id)}</span>`
      + (e.rel ? `<span class="rel" style="background:${edgeColor('derived')}">${esc(e.rel)}</span>` : '')
      + `<span class="htitle">${esc(e.note || '')}</span></div>`;
  });
  h += '</div>';
  h += `<div class="gap-nofind">${esc(gap.summary)}</div>`;
  return h;
}

/** Candidate mappings, each with the evidence for it. Never ranked into a pick. */
function candidatesHtml(gap){
  if (!gap.candidates.length) return '';
  let h = `<div class="ml">Candidate mappings (${gap.candidates.length})</div>`;
  h += '<div class="mrow" style="color:var(--text-500)">None is asserted — each is shown with '
     + 'the evidence for it so the choice stays with you.</div>';
  for (const c of gap.candidates){
    h += `<div class="gap-cand" data-goto="${esc(c.id)}">`
      + `<div class="gap-cand-top"><span class="hid">${esc(c.title || c.id)}</span>`
      + `<span class="flag" style="background:transparent;color:${CONF_COLOUR[c.confidence] || 'var(--text-500)'};`
      + `border:1px solid currentColor">${esc(c.confidence)}</span></div>`
      + `<div class="gap-cand-id">${esc(c.id)}</div>`
      + `<div class="gap-cand-why">${esc(c.why)}</div></div>`;
  }
  return h;
}

/**
 * Explain every finding on one node.
 *
 * @param {string} id    the affected node
 * @param {Array}  gaps  its findings, highest-ranked first
 */
export function showGapPanel(id, gaps){
  const panel = document.getElementById('detail');
  const head = document.getElementById('detail-head');
  const body = document.getElementById('db');
  if (!panel || !gaps?.length) return;

  const kind = kindOf(id);
  head.innerHTML = `<span class="gap-head-mark">!</span><b>${esc(id)}</b>`
    + `<span class="kind" style="background:${KHEX[kind] || '#8A94A6'}">${esc(dispKind(kind))}</span>`
    + '<button class="x" id="detail-x">×</button>';

  let h = '';
  if (gaps.length > 1)
    h += `<div class="gap-count">${gaps.length} findings on this node — each is a separate `
       + 'relationship, listed below.</div>';

  gaps.forEach((gap, i) => {
    if (i) h += '<div class="gap-sep"></div>';

    /* --- Gap ------------------------------------------------------------ */
    h += section('Gap', `<div class="gap-summary">${esc(gap.summary)}</div>`);

    /* --- Gap type + confidence, side by side ---------------------------- */
    h += '<div class="gap-chips">'
      + `<span class="gap-chip type">${esc(gap.gapType.label)}</span>`
      + `<span class="gap-chip conf" style="color:${CONF_COLOUR[gap.confidence] || 'var(--text-500)'}">`
      + `${esc(gap.confidence)} confidence</span>`
      + `<span class="gap-chip layer">Layer: ${esc(dispKind(gap.layer))}</span>`
      + '</div>';

    /* --- Affected node --------------------------------------------------- */
    h += section('Affected node', nodeRow(id, '', titleOf(id) || dispKind(kind)));

    /* --- Expected connection --------------------------------------------- */
    if (gap.expected) h += section('Expected connection', para(gap.expected));

    /* --- Reasoning -------------------------------------------------------- */
    if (gap.reason) h += section('Reasoning', para(gap.reason));

    /* --- Evidence --------------------------------------------------------- */
    h += section('Evidence', evidenceHtml(gap));

    /* --- Candidates (ambiguity only) -------------------------------------- */
    h += candidatesHtml(gap);

    /* --- Recommendation ---------------------------------------------------- */
    if (gap.recommendation)
      h += section('Recommendation', `<div class="gap-rec">${esc(gap.recommendation)}</div>`);
  });

  // the node's own record stays one click away — the gap is about it, after all
  const rec = recordOf(id);
  if (rec){
    const keep = ['module','priority','business_criticality','status','test_type','automation_status',
                  'health','problems','spec_path','path','symbol','severity','release','quality_flags'];
    const rows = keep.filter(k => rec[k] != null && String(rec[k]).length)
      .map(k => `<div class="mrow"><b>${esc(k)}:</b> ${esc(
        Array.isArray(rec[k]) ? rec[k].join(', ') : rec[k])}</div>`).join('');
    if (rows) h += section('Source record', rows);
  }

  body.innerHTML = h;
  body.scrollTop = 0;
  panel.classList.add('open');

  document.getElementById('detail-x').onclick = closeGapPanel;
  body.querySelectorAll('[data-goto]').forEach(r => r.onclick = ev => {
    ev.stopPropagation();
    const target = r.dataset.goto;
    if (target && target !== id) cfg.onGoto?.(target);
  });
}
