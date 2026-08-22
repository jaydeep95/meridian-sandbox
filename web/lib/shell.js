/* ==========================================================================
   shell.js — everything every authenticated screen shares.

   The topbar, the app menu, the console switcher, the View dropdown, the
   import modal and the dropdown/modal plumbing are BUILT HERE, once. Screens
   call mountShell() and then only own their own body. Adding a screen means
   adding one entry to VIEWS, not copying a topbar.
   ========================================================================== */

import { esc } from './fabric.js';
import * as service from './service.js';

/* Two tiers of navigation, deliberately separate:
   CONSOLES is a context decision (same weight as "which project");
   VIEWS is what you are looking at inside that context. */
export const CONSOLES = [
  { id:'qcf', label:'QCF Console', home:'qcf-console.html' },
  { id:'qa',  label:'QA Console',  home:'qa-coverage.html' },
];

export const VIEWS = {
  // Hierarchy was removed from the visualisation screen; these are the three
  // canvas renderers qcf-console.html actually implements.
  qcf: [
    { id:'trace', label:'Traceability' },
    { id:'wfA',   label:'E2E groups' },
    { id:'three', label:'3D' },
  ],
  qa: [
    { id:'coverage',   label:'Coverage',        href:'qa-coverage.html' },
    { id:'impact',     label:'Impact Analysis', href:'qa-impact.html' },
    { id:'automation', label:'Automation',      href:'qa-automation.html' },
    { id:'reports',    label:'Test reports',    href:'qa-reports.html' },
  ],
};

/* ---------------------------------------------------------------- dropdowns */
export function closeAllDD(){
  document.querySelectorAll('.dropdown-panel').forEach(p => p.classList.remove('open'));
}
document.addEventListener('click', closeAllDD);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape'){ closeAllDD(); closeModal('import-modal-overlay'); }
});

/** Wire a host element so clicking it toggles the .dropdown-panel inside it. */
export function bindDropdown(host){
  // The QA console renders its screens as tabs, so #view-switcher does not
  // exist there and this is called with null. Absent is not an error.
  if (!host) return;
  const panel = host.querySelector('.dropdown-panel');
  if (!panel) return;
  host.addEventListener('click', e => {
    e.stopPropagation();
    const wasOpen = panel.classList.contains('open');
    closeAllDD();
    if (wasOpen) return;
    panel.classList.add('open');
    const search = panel.querySelector('.dd-search input');
    if (search){ search.value = ''; search.dispatchEvent(new Event('input')); setTimeout(() => search.focus(), 0); }
  });
  panel.addEventListener('click', e => e.stopPropagation());
}

/**
 * A select-field backed by a dropdown panel. Used for Module / PBI / any list
 * long enough that a native <select> would be worse.
 *   items: [{value,label,tag?,meta?}]
 */
export function makeDD(host, cfg = {}){
  const panel = host.querySelector('.dropdown-panel');
  const tagEl = host.querySelector('.id-tag');
  const labEl = host.querySelector('.label-text');
  const api = { items:[], value:null, mode:null };

  bindDropdown(host);

  const filter = q => {
    q = (q || '').toLowerCase();
    panel.querySelectorAll('.dropdown-item').forEach(it => {
      it.style.display = it.dataset.search.includes(q) ? 'flex' : 'none';
    });
  };
  const paintHead = () => {
    const it = api.items.find(x => x.value === api.value);
    if (tagEl){ tagEl.textContent = it?.tag || ''; tagEl.style.display = it?.tag ? '' : 'none'; }
    if (labEl) labEl.textContent = it ? it.label : '—';
  };
  const paint = () => {
    panel.innerHTML = '';
    if (cfg.searchable){
      const wrap = document.createElement('div'); wrap.className = 'dd-search';
      const input = document.createElement('input'); input.placeholder = 'Search…';
      input.oninput = () => filter(input.value);
      wrap.appendChild(input); panel.appendChild(wrap);
    }
    const list = document.createElement('div'); list.className = 'dd-list'; panel.appendChild(list);
    for (const it of api.items){
      const d = document.createElement('div');
      d.className = 'dropdown-item' + (it.value === api.value ? ' selected' : '');
      d.dataset.search = `${it.tag || ''} ${it.label || ''}`.toLowerCase();
      d.innerHTML = (it.tag ? `<span class="id-tag">${esc(it.tag)}</span>` : '')
        + `<span class="dd-lab">${esc(it.label)}</span>`
        + (it.meta ? `<span class="meta">${esc(it.meta)}</span>` : '');
      d.onclick = ev => { ev.stopPropagation(); api.value = it.value; paintHead(); paint(); closeAllDD(); cfg.onChange?.(it.value); };
      list.appendChild(d);
    }
    paintHead();
  };

  api.set = (items, value) => {
    api.items = items;
    if (value !== undefined) api.value = value;
    if (!api.items.some(i => i.value === api.value)) api.value = api.items.length ? api.items[0].value : null;
    paint();
  };
  api.setValue = (v, fire) => { api.value = v; paint(); if (fire) cfg.onChange?.(v); };
  return api;
}

/* ---------------------------------------------------------------- modals */
export function openModal(id){ document.getElementById(id)?.classList.add('open'); }
export function closeModal(id){ document.getElementById(id)?.classList.remove('open'); }

/* ---------------------------------------------------------------- topbar */
const ICON = {
  fit:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v4H5M15 4v4h4M9 20v-4H5M15 20v-4h4"/>',
  zin:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
  zout:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/>',
};
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">${d}</svg>`;

/**
 * Render the topbar into #topbar-slot and wire it.
 *   consoleId  'qcf' | 'qa'
 *   view       current view id
 *   onView     called for in-page view switches (views without an href)
 *   zoom       {fit,in,out} handlers — omit to hide the zoom icons
 */
export function mountShell({ consoleId, view, onView, zoom } = {}){
  const slot = document.getElementById('topbar-slot');
  const views = VIEWS[consoleId] || [];
  const current = views.find(v => v.id === view) || views[0];

  slot.outerHTML = `
  <div class="topbar">
    <div class="topbar-left">
      <div class="brand-mini" id="brand-mini">
        <div class="mark">QC</div><div class="name">QCF</div><span class="menu-chev">▾</span>
        <div class="dropdown-panel app-menu-panel">
          ${['File','Edit','Project'].map(m => `
          <div class="menu-row"><span>${m}</span><span class="care-r">›</span>
            <div class="menu-flyout">
              <div class="dropdown-item"><span class="dd-lab">Not wired yet</span></div>
            </div>
          </div>`).join('')}
          <div class="menu-divider"></div>
          <div class="menu-row primary" id="menu-import"><span>Import…</span></div>
          <div class="menu-row"><span>Export</span><span class="care-r">›</span>
            <div class="menu-flyout">
              <div class="dropdown-item" data-export="json"><span class="dd-lab">Export as JSON</span></div>
              <div class="dropdown-item" data-export="svg"><span class="dd-lab">Export as SVG</span></div>
            </div>
          </div>
        </div>
      </div>
      <div class="divider-v"></div>
      <div class="switcher" id="project-switcher">
        <span class="dot-proj"></span><span>Meridian</span><span class="chev">▾</span>
        <div class="dropdown-panel">
          <div class="dropdown-section-label">Projects</div>
          <div class="dropdown-item selected"><span class="dd-lab">Meridian</span><span class="meta">sandbox</span></div>
          <div class="dropdown-item"><span class="dd-lab">Atlas QA</span><span class="meta">planned</span></div>
          <div class="dropdown-item"><span class="dd-lab">Northwind</span><span class="meta">planned</span></div>
        </div>
      </div>
      <div class="console-switch">
        ${CONSOLES.map(c => `<a href="${c.home}"${c.id === consoleId ? ' class="active"' : ''}>${c.label}</a>`).join('')}
      </div>
    </div>

    <div class="topbar-center">
      <!-- NAVIGATION IS VISIBLE, NOT BURIED. These were a "View: X" dropdown,
           which hid every destination behind a click and gave no sense of
           where you were or what else existed. Screens that are separate
           pages get real tabs; renderers that swap in place (the QCF canvas)
           keep the dropdown, because they are modes rather than locations. -->
      ${views.every(v => v.href) ? `
      <nav class="view-tabs">
        ${views.map(v => `<a class="view-tab${v.id === view ? ' active' : ''}"
            href="${v.href}">${esc(v.label)}</a>`).join('')}
      </nav>` : `
      <div class="switcher" id="view-switcher">
        <span id="view-switcher-label">View: ${esc(current?.label || '—')}</span><span class="chev">▾</span>
        <div class="dropdown-panel" style="min-width:210px">
          ${views.map(v => `<div class="dropdown-item${v.id === view ? ' selected' : ''}" data-v="${v.id}"
              ${v.href ? `data-href="${v.href}"` : ''}><span class="dd-lab">${esc(v.label)}</span></div>`).join('')}
        </div>
      </div>`}
      ${zoom ? `
      <div class="icon-btn" id="zoom-fit" title="Zoom to fit">${svg(ICON.fit)}</div>
      <div class="icon-btn" id="zoom-in"  title="Zoom in">${svg(ICON.zin)}</div>
      <div class="icon-btn" id="zoom-out" title="Zoom out">${svg(ICON.zout)}</div>` : ''}
    </div>

    <div class="topbar-right">
      <div class="status-pill" id="status-pill">
        <span class="sdot"></span><span id="svc-text">Reasoning service · offline</span>
      </div>
      <div class="avatar" id="avatar" title="Sign out">RS</div>
    </div>
  </div>`;

  bindDropdown(document.getElementById('brand-mini'));
  bindDropdown(document.getElementById('project-switcher'));
  bindDropdown(document.getElementById('view-switcher'));

  document.getElementById('menu-import').addEventListener('click', e => {
    e.stopPropagation(); closeAllDD(); openImport();
  });
  document.getElementById('avatar').addEventListener('click', () => { location.href = 'login.html'; });

  document.querySelectorAll('#view-switcher .dropdown-item').forEach(item => {
    item.addEventListener('click', e => {
      e.stopPropagation(); closeAllDD();
      if (item.dataset.href){ location.href = item.dataset.href; return; }
      document.querySelectorAll('#view-switcher .dropdown-item')
        .forEach(i => i.classList.toggle('selected', i === item));
      document.getElementById('view-switcher-label').textContent =
        'View: ' + item.querySelector('.dd-lab').textContent;
      onView?.(item.dataset.v);
    });
  });

  if (zoom){
    document.getElementById('zoom-fit').onclick = zoom.fit;
    document.getElementById('zoom-in').onclick  = zoom.in;
    document.getElementById('zoom-out').onclick = zoom.out;
  }

  mountImportModal();

  // status pill — neutral gray when offline, never an alarming toast
  service.onStatus(up => {
    const pill = document.getElementById('status-pill');
    document.getElementById('svc-text').textContent = 'Reasoning service · ' + (up ? 'connected' : 'offline');
    pill.classList.toggle('online', up);
  });
  service.watch();
}

/** Programmatically switch the View dropdown label (in-page view changes). */
export function setViewLabel(viewId){
  const item = document.querySelector(`#view-switcher .dropdown-item[data-v="${viewId}"]`);
  if (!item) return;
  document.querySelectorAll('#view-switcher .dropdown-item')
    .forEach(i => i.classList.toggle('selected', i === item));
  document.getElementById('view-switcher-label').textContent =
    'View: ' + item.querySelector('.dd-lab').textContent;
}

/* ---------------------------------------------------------------- sidebar */
export function bindSidebarToggle(onToggle){
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const toggle = () => { sb.classList.toggle('collapsed'); setTimeout(() => onToggle?.(), 220); };
  sb.querySelector('.sidebar-toggle')?.addEventListener('click', toggle);
  sb.querySelectorAll('.rail-icon').forEach(el => el.addEventListener('click', toggle));
}

/* ---------------------------------------------------------------- import modal */
export const CONNECTORS = {
  local:      { name:'Local JSON files', tag:'LOCAL', live:true, group:'This workspace',
                desc:'Drop the emitted /data JSON here. The only connector wired to real ingestion in this build.',
                fields:[] },
  ado:        { name:'Azure DevOps', tag:'ADO', badge:'In use', group:'Recommended for QCF',
                desc:'Sync PBIs, acceptance criteria, and repos. Primary source of truth for Meridian.',
                fields:[{label:'Organization URL',type:'text',placeholder:'https://dev.azure.com/waynautic'},
                        {label:'Project',type:'text',placeholder:'QCF-Meridian'},
                        {label:'Personal access token',type:'password',placeholder:'••••••••'},
                        {label:'Area path (optional)',type:'text',placeholder:'Meridian\\Onboarding'}] },
  github:     { name:'GitHub repo', tag:'GH', badge:'In use', group:'Recommended for QCF',
                desc:'Index commits, branches, and PRs so code nodes link back to source.',
                fields:[{label:'Repository URL',type:'text',placeholder:'https://github.com/waynautic/meridian-core'},
                        {label:'Default branch',type:'text',placeholder:'main'},
                        {label:'Access token',type:'password',placeholder:'••••••••'}] },
  jira:       { name:'Jira', tag:'JIRA', group:'Requirements & docs',
                desc:'Pull stories, epics, and acceptance criteria as PBI / AC nodes.',
                fields:[{label:'Site URL',type:'text',placeholder:'https://waynautic.atlassian.net'},
                        {label:'Project key',type:'text',placeholder:'MER'},
                        {label:'API token',type:'password',placeholder:'••••••••'}] },
  confluence: { name:'Confluence', tag:'CONF', group:'Requirements & docs',
                desc:'Index requirement docs and spec pages for PBI traceability.',
                fields:[{label:'Site URL',type:'text',placeholder:'https://waynautic.atlassian.net/wiki'},
                        {label:'Space key',type:'text',placeholder:'MER'},
                        {label:'API token',type:'password',placeholder:'••••••••'}] },
  figma:      { name:'Wireframes (Figma)', tag:'FIG', group:'Design & QA',
                desc:'Link design frames to PBIs and acceptance criteria.',
                fields:[{label:'File URL',type:'text',placeholder:'https://figma.com/file/…'},
                        {label:'Access token',type:'password',placeholder:'••••••••'}] },
  cicd:       { name:'CI/CD pipeline', tag:'CI', group:'Design & QA',
                desc:'Ingest build and automated test-run results to pair with the automation connector.',
                fields:[{label:'Provider',type:'select',options:['Azure Pipelines','GitHub Actions','Jenkins']},
                        {label:'Pipeline URL',type:'text',placeholder:'https://dev.azure.com/…/_build'},
                        {label:'API token',type:'password',placeholder:'••••••••'}] },
  automation: { name:'Test automation', tag:'AUTO', group:'Design & QA',
                desc:'Map automated suites and their reports to acceptance criteria.',
                fields:[{label:'Framework',type:'select',options:['Playwright','Selenium','Postman / Newman','Cypress']},
                        {label:'Report source',type:'text',placeholder:'Path or URL to test report output'}] },
  url:        { name:'Website URL', tag:'URL', group:'Design & QA',
                desc:'Crawl a live site for reference content not tracked elsewhere.',
                fields:[{label:'URL',type:'text',placeholder:'https://example.com/docs'},
                        {label:'Crawl depth',type:'number',placeholder:'2'}] },
};

let onFilesDropped = null;
/** Screens that can ingest files (the QCF console) register a handler here. */
export function setImportHandler(fn){ onFilesDropped = fn; }

function mountImportModal(){
  if (document.getElementById('import-modal-overlay')) return;
  const groups = {};
  for (const [key, c] of Object.entries(CONNECTORS)) (groups[c.group] ||= []).push([key, c]);

  const el = document.createElement('div');
  el.className = 'modal-overlay';
  el.id = 'import-modal-overlay';
  el.innerHTML = `
    <div class="modal-box">
      <div class="modal-header">
        <div><h3>Import data source</h3>
          <p>Connect an external system to index into the fabric. Artifacts stay where they live —
             QCF stores metadata and links only.</p></div>
        <div class="icon-btn" id="import-x" title="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </div>
      </div>
      <div class="modal-body">
        <div class="connector-list" id="connector-list">
          <div class="connector-search"><input type="text" placeholder="Search connectors" id="connector-search"/></div>
          ${Object.entries(groups).map(([g, items]) => `
            <div class="connector-group-label">${esc(g)}</div>
            ${items.map(([key, c]) => `
              <div class="connector-item" data-key="${key}">
                <div class="c-tag"${c.live ? ' style="background:var(--teal-700)"' : ''}>${esc(c.tag)}</div>
                <div class="c-name">${esc(c.name)}</div>
                ${c.live ? '<div class="c-badge">Live</div>' : c.badge ? `<div class="c-badge">${esc(c.badge)}</div>` : ''}
              </div>`).join('')}`).join('')}
        </div>
        <div class="connector-config" id="connector-config"></div>
      </div>
    </div>`;
  document.body.appendChild(el);

  el.addEventListener('click', e => { if (e.target === el) closeModal('import-modal-overlay'); });
  document.getElementById('import-x').onclick = () => closeModal('import-modal-overlay');
  document.getElementById('connector-search').oninput = e => filterConnectors(e.target.value);
  el.querySelectorAll('.connector-item').forEach(item =>
    item.addEventListener('click', () => selectConnector(item.dataset.key)));
}

export function openImport(key = 'local'){ openModal('import-modal-overlay'); selectConnector(key); }

function selectConnector(key){
  document.querySelectorAll('.connector-item').forEach(i =>
    i.classList.toggle('selected', i.dataset.key === key));
  renderConnectorConfig(key);
}

function renderConnectorConfig(key){
  const cfg = CONNECTORS[key];
  const wrap = document.getElementById('connector-config');
  let fields = cfg.fields.map(f => f.type === 'select'
    ? `<div class="field"><label>${esc(f.label)}</label><select>${f.options.map(o => `<option>${esc(o)}</option>`).join('')}</select></div>`
    : `<div class="field"><label>${esc(f.label)}</label><input type="${f.type}" placeholder="${esc(f.placeholder || '')}"/></div>`
  ).join('');

  if (cfg.live) fields += `
    <div class="dropzone" id="dropzone">Drag &amp; drop <b>metadata_relationships.json</b> plus the node JSONs
      <br><br><input type="file" id="file-input" multiple accept=".json"></div>
    <div class="mrow" id="drop-msg" style="color:var(--text-500)"></div>`;

  wrap.innerHTML = `
    <div class="cc-header">
      <div class="cc-tag-row">
        <div class="c-tag"${cfg.live ? ' style="background:var(--teal-700)"' : ''}>${esc(cfg.tag)}</div>
        <h4>${esc(cfg.name)}</h4>
      </div><p>${esc(cfg.desc)}</p>
    </div>
    <div class="cc-fields">${fields}</div>
    <div class="cc-footer">
      ${cfg.live ? '' : '<button class="btn-secondary" type="button">Test connection</button>'}
      <button class="btn-primary-inline" type="button" id="cc-primary">${cfg.live ? 'Done' : 'Connect ' + esc(cfg.name)}</button>
    </div>`;

  document.getElementById('cc-primary').onclick = () => closeModal('import-modal-overlay');
  if (cfg.live) wireDropzone();
}

function wireDropzone(){
  const drop = document.getElementById('dropzone'), input = document.getElementById('file-input');
  const handle = files => {
    if (!onFilesDropped){
      document.getElementById('drop-msg').textContent = 'This screen does not ingest files — open the QCF Console.';
      return;
    }
    onFilesDropped(files, msg => { document.getElementById('drop-msg').textContent = msg; });
  };
  input.addEventListener('change', e => handle(e.target.files));
  ['dragover','dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('hot'); }));
  ['dragleave','drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('hot'); }));
  drop.addEventListener('drop', e => handle(e.dataTransfer.files));
}

function filterConnectors(q){
  q = q.trim().toLowerCase();
  document.querySelectorAll('#connector-list .connector-item').forEach(item => {
    item.style.display = item.querySelector('.c-name').textContent.toLowerCase().includes(q) ? 'flex' : 'none';
  });
  document.querySelectorAll('#connector-list .connector-group-label').forEach(label => {
    let el = label.nextElementSibling, any = false;
    while (el && el.classList.contains('connector-item')){
      if (el.style.display !== 'none') any = true;
      el = el.nextElementSibling;
    }
    label.style.display = any ? 'block' : 'none';
  });
}

/* ---------------------------------------------------------------- misc */
export const params = () => new URLSearchParams(location.search);
export function download(name, text, mime){
  const blob = new Blob([text], { type:mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
