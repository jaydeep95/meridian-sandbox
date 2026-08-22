/* ==========================================================================
   run_report.js — how one executed test is rendered.

   Shared by the live run in automation_ui.js and the saved runs on
   qa-reports.html. It lives in its own module because the reports page needs
   ONLY this: importing it from automation_ui.js dragged in that module's
   listeners and modal machinery, and one stale cached copy of the bigger file
   took the whole reports page down with an unresolved import.
   ========================================================================== */

import { esc } from './fabric.js';

/* A failed test needs to say WHAT failed. "expected visible, received not
   found" does not distinguish a 404 from a bounced login from an element
   under another name -- so the message, the failing source line, the steps
   that errored and the screenshot Playwright captured all go on screen. */
export function renderTest(t){
  const cls = t.status === 'passed' ? 'pass' : t.status === 'skipped' ? 'skip' : 'fail';
  const shot = (t.attachments || []).find(a => (a.type || '').startsWith('image/'));
  const others = (t.attachments || []).filter(a => a !== shot);
  return `<div class="run-row ${cls}">
      <span class="run-dot"></span>
      <span class="run-title">${esc(t.title || '')}</span>
      <span class="qa-sub">${t.duration_ms != null ? t.duration_ms + 'ms' : ''} · ${esc(t.status)}</span>
      ${t.skip_reason ? `<div class="run-skipwhy">not automatable here:
         ${esc(t.skip_reason)}</div>` : ''}
      ${t.error ? `<pre class="mono run-err">${esc(t.error)}</pre>` : ''}
      ${t.snippet ? `<pre class="mono run-snippet">${esc(t.snippet)}</pre>` : ''}
      ${(t.failed_steps || []).length
        ? `<div class="run-steps">failed at: ${t.failed_steps.map(x => esc(x)).join(' → ')}</div>` : ''}
      ${shot ? `<a class="run-shot" href="${esc(shot.url)}" target="_blank" rel="noopener">
           <img src="${esc(shot.url)}" alt="page at failure" loading="lazy"></a>` : ''}
      ${others.length ? `<div class="run-links">${others.map(a =>
           `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name || 'artifact')}</a>`
         ).join('')}</div>` : ''}
    </div>`;
}
