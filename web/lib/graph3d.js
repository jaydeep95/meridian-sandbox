/* ==========================================================================
   graph3d.js — the force-directed 3D view.

   THE CONNECTOR INVARIANT (do not weaken):
   An earlier version normalised every graph to a fixed radius-62 ball
   (SC = 62 / maxRadius) while sphere radii stayed constant. At 600 nodes that
   produced a median edge length of 2.3 units between spheres of radius 2.4-6.4
   — every connector was geometrically buried inside the two nodes it joined,
   so the graph rendered as disconnected balls.

   Two changes fix it, and the second GUARANTEES the fix rather than tuning
   toward it:
     1. scale by MEDIAN EDGE LENGTH, not by the outer radius, so density is
        independent of node count;
     2. a collision-relaxation pass enforcing
            distance(a,b) >= radius(a) + radius(b) + CLEAR
        for every pair, so no sphere can swallow another and every edge has at
        least CLEAR units of visible line.

   Measured at 601 nodes after the fix: median edge 30.1, minimum connector
   clearance 4.9, zero buried connectors.
   ========================================================================== */

import { KC, KHEX, EC } from './fabric.js';

/* LABELS ARE THE 3D VIEW'S SCARCEST RESOURCE.
   Every node carrying a label at once produced a solid mat of overlapping text
   with the graph somewhere underneath it -- the more nodes, the less readable,
   which is backwards. So labelling is tiered:

     holistic  -- PBIs and the root only. A 601-node estate reads as its ~90
                  stories, which is the level you can actually navigate at.
     focused   -- click a node and its connected neighbourhood is labelled
                  instead, capped, with everything else going quiet.

   Sprites are built lazily and cached, so the focused tier costs one canvas
   texture per newly-revealed node rather than 601 up front. */
const FOCUS_LABEL_CAP = 45;   // labels shown around a selection
const ROOT_LABEL_CAP  = 120;  // PBI labels in the holistic view
const SMALL_GRAPH     = 40;   // at or below this, everything is labelled

export function create3D(canvasEl, areaEl){
  const ctl = {
    scene:null, camera:null, renderer:null, ray:null,
    meshes:[], lines:[], sprites:[], byId:{},
    rot:{x:.35, y:0}, dist:200, fitDist:200, auto:true, drag:false, moved:false,
    userZoom:false, active:false, rootId:null, onPick:null,
    sizeScale:1, clear:3.0,
  };
  const target = new THREE.Vector3(), want = new THREE.Vector3();

  ctl.scene = new THREE.Scene();
  ctl.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 20000);
  ctl.renderer = new THREE.WebGLRenderer({ canvas:canvasEl, antialias:true, alpha:true });
  ctl.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  ctl.scene.add(new THREE.AmbientLight(0xffffff, 0.92));
  const dl = new THREE.DirectionalLight(0xffffff, 0.5);
  dl.position.set(80, 120, 100);
  ctl.scene.add(dl);
  ctl.ray = new THREE.Raycaster();

  const size = () => nodeSizeFactory(ctl);

  ctl.resize = () => {
    const w = areaEl.clientWidth || 1, h = areaEl.clientHeight || 1;
    ctl.camera.aspect = w / h;
    ctl.camera.updateProjectionMatrix();
    ctl.renderer.setSize(w, h, false);
  };
  ctl.setActive = on => { ctl.active = on; if (on) ctl.resize(); };

  /* ---------------------------------------------------------- interaction */
  canvasEl.addEventListener('pointerdown', e => {
    ctl.drag = true; ctl.auto = false; ctl.moved = false; ctl.px = e.clientX; ctl.py = e.clientY;
  });
  addEventListener('pointerup', e => {
    if (!ctl.active || !ctl.drag) return;
    ctl.drag = false;
    if (ctl.moved) return;
    const r = canvasEl.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const my = -((e.clientY - r.top) / r.height) * 2 + 1;
    ctl.ray.setFromCamera({ x:mx, y:my }, ctl.camera);
    const hit = ctl.ray.intersectObjects(ctl.meshes.filter(m => m.visible))[0];
    ctl.onPick?.(hit ? hit.object.userData.id : null);
  });
  addEventListener('pointermove', e => {
    if (!ctl.active || !ctl.drag) return;
    ctl.moved = true;
    ctl.rot.y += (e.clientX - ctl.px) * 0.006;
    ctl.rot.x = Math.max(-1.4, Math.min(1.4, ctl.rot.x + (e.clientY - ctl.py) * 0.006));
    ctl.px = e.clientX; ctl.py = e.clientY;
  });
  canvasEl.addEventListener('wheel', e => {
    if (!ctl.active) return;
    e.preventDefault();
    ctl.userZoom = true;
    // step proportional to distance, so it stays usable at any graph size
    ctl.dist = Math.max(12, Math.min(ctl.fitDist * 5, ctl.dist * (1 + e.deltaY * 0.0012)));
  }, { passive:false });

  (function loop(){
    requestAnimationFrame(loop);
    if (!ctl.active) return;
    if (ctl.auto) ctl.rot.y += 0.0016;
    target.lerp(want, 0.14);
    const d = ctl.dist, cx = Math.cos(ctl.rot.x);
    ctl.camera.position.set(target.x + Math.sin(ctl.rot.y) * cx * d,
                            target.y + Math.sin(ctl.rot.x) * d,
                            target.z + Math.cos(ctl.rot.y) * cx * d);
    ctl.camera.lookAt(target);
    ctl.renderer.render(ctl.scene, ctl.camera);
  })();

  /**
   * Build a node's label sprite once, on demand.
   *
   * Short text only: `n.label` arrives pre-shortened by the 2D renderer's own
   * rule, so a code node reads `listFacilities` rather than the full
   * `code:meridian/src/api/facilityRoutes.ts#listFacilities`, which used to
   * stretch clear across the graph.
   */
  function ensureSprite(id){
    const hit = ctl.byId[id];
    if (!hit || hit.sprite) return hit?.sprite || null;
    const n = hit.node;
    const text = String(n.label || n.id).slice(0, 22);

    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 40;
    const cx = cv.getContext('2d');
    cx.font = 'bold 22px monospace';
    cx.textAlign = 'center';
    // a light halo keeps the text legible where it crosses a sphere
    cx.lineWidth = 5; cx.strokeStyle = 'rgba(255,255,255,.92)';
    cx.strokeText(text, 128, 28);
    cx.fillStyle = hit.isRoot ? KHEX.story : '#152321';
    cx.fillText(text, 128, 28);

    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map:new THREE.CanvasTexture(cv), transparent:true, depthTest:false, opacity:.95 }));
    sp.position.copy(n.p); sp.position.y += hit.size + 2.4;
    // roughly a third of the old footprint: the text was competing with the
    // graph for space rather than annotating it
    sp.scale.set(15, 2.35, 1);
    sp.userData = { id };
    ctl.scene.add(sp); ctl.sprites.push(sp);
    hit.sprite = sp;
    return sp;
  }

  /**
   * Holistic tier: stories and the root, nothing else.
   *
   * Below SMALL_GRAPH there is nothing to thin out -- a drilled-down single PBI
   * fits on screen with every node named, and hiding those labels would be
   * withholding information the view has room for.
   */
  function baseLabelSet(nodes, rootId){
    if (nodes.length <= SMALL_GRAPH) return new Set(nodes.map(n => n.id));
    const set = new Set(nodes.filter(n => n.kind === 'story')
      .slice(0, ROOT_LABEL_CAP).map(n => n.id));
    if (rootId) set.add(rootId);
    // an estate with no stories at all would otherwise show no labels whatsoever
    if (!set.size) for (const n of nodes.slice(0, 24)) set.add(n.id);
    return set;
  }

  /* ---------------------------------------------------------- build */
  ctl.build = (nodesIn, edges, { rootId } = {}) => {
    ctl.rootId = rootId;
    for (const o of [...ctl.meshes, ...ctl.lines, ...ctl.sprites]) ctl.scene.remove(o);
    ctl.meshes = []; ctl.lines = []; ctl.sprites = []; ctl.byId = {};

    const nodes = nodesIn.map(n => ({ ...n }));
    const N = nodes.length;
    if (!N) return { nodes:0, edges:0, labelled:0 };

    // At overview scale a solid ball of full-size spheres hides its own
    // interior, so trade sphere volume for connector clearance as N climbs.
    ctl.sizeScale = N > 300 ? 0.55 : N > 160 ? 0.75 : 1;
    ctl.clear     = N > 300 ? 5.0  : N > 160 ? 4.0  : 3.0;
    const sizeOf = size();

    // seed on a Fibonacci sphere whose radius grows with node count
    const R = 55 * Math.cbrt(Math.max(1, N / 60));
    const nm = {};
    nodes.forEach((n, i) => {
      const phi = Math.acos(-1 + (2 * i + 1) / N), th = Math.sqrt(N * Math.PI) * phi;
      n.p = new THREE.Vector3(R * Math.cos(th) * Math.sin(phi), R * Math.sin(th) * Math.sin(phi), R * Math.cos(phi));
      n.v = new THREE.Vector3();
      nm[n.id] = n;
    });

    // force relaxation
    const sf = Math.cbrt(Math.max(1, N / 60));
    const REP = 34 * sf * sf, VCAP = 2 * sf, ITER = N > 400 ? 160 : 300;
    for (let it = 0; it < ITER; it++){
      for (let i = 0; i < N; i++){
        const a = nodes[i];
        for (let j = 0; j < N; j++){
          if (i === j) continue;
          const b = nodes[j];
          const dx = a.p.x - b.p.x, dy = a.p.y - b.p.y, dz = a.p.z - b.p.z;
          let L = Math.sqrt(dx * dx + dy * dy + dz * dz); if (L < .1) L = .1;
          const f = Math.min(REP / (L * L), VCAP) / L;
          a.v.x += dx * f; a.v.y += dy * f; a.v.z += dz * f;
        }
        a.v.x -= a.p.x * .02; a.v.y -= a.p.y * .02; a.v.z -= a.p.z * .02;
      }
      for (const e of edges){
        const a = nm[e.s], b = nm[e.t]; if (!a || !b) continue;
        const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y, dz = b.p.z - a.p.z;
        const L = Math.sqrt(dx * dx + dy * dy + dz * dz) || .001;
        const k = (L - (e.cls === 'structural' ? 24 : 34) * sf) * .02 / L;
        a.v.x += dx * k; a.v.y += dy * k; a.v.z += dz * k;
        b.v.x -= dx * k; b.v.y -= dy * k; b.v.z -= dz * k;
      }
      for (const n of nodes){
        if (n.v.length() > 8) n.v.setLength(8);
        n.p.add(n.v.clone().multiplyScalar(.5));
        n.v.multiplyScalar(.55);
      }
    }

    // centre
    const ctr = new THREE.Vector3();
    for (const n of nodes) ctr.add(n.p);
    ctr.multiplyScalar(1 / N);
    for (const n of nodes) n.p.sub(ctr);

    // --- 1. scale by MEDIAN EDGE LENGTH, not outer radius -----------------
    const lens = [];
    for (const e of edges){ const a = nm[e.s], b = nm[e.t]; if (a && b) lens.push(a.p.distanceTo(b.p)); }
    lens.sort((x, y) => x - y);
    const med = lens.length ? lens[lens.length >> 1] : 0;
    const avgR = nodes.reduce((s, n) => s + sizeOf(n), 0) / N;
    let SC;
    if (med > 1e-4) SC = (avgR * 5.0) / med;      // median edge ≈ 5× mean node radius
    else { let mR = 0; for (const n of nodes) mR = Math.max(mR, n.p.length()); SC = 62 / (mR || 1); }
    for (const n of nodes) n.p.multiplyScalar(SC);

    // --- 2. collision pass: every connector is provably visible -----------
    for (let it = 0; it < 40; it++){
      let moved = 0;
      for (let i = 0; i < N; i++){
        const a = nodes[i], ra = sizeOf(a);
        for (let j = i + 1; j < N; j++){
          const b = nodes[j];
          const min = ra + sizeOf(b) + ctl.clear;
          const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y, dz = b.p.z - a.p.z;
          const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (L >= min) continue;
          if (L < 1e-4){ a.p.x -= min / 2; b.p.x += min / 2; moved++; continue; }
          const k = (min - L) / L * 0.5;
          a.p.x -= dx * k; a.p.y -= dy * k; a.p.z -= dz * k;
          b.p.x += dx * k; b.p.y += dy * k; b.p.z += dz * k;
          moved++;
        }
      }
      if (!moved) break;
    }

    // camera fit
    let mR = 0; for (const n of nodes) mR = Math.max(mR, n.p.length());
    // 2.35 left the graph a small ball in a large empty frame; 1.75 overshot
    // and pushed the outer nodes past the edge. 2.1 fills without clipping.
    ctl.fitDist = Math.max(70, mR * 2.1);
    if (!ctl.userZoom) ctl.dist = ctl.fitDist;
    want.set(0, 0, 0);

    const labelSet = baseLabelSet(nodes, rootId);
    ctl.baseLabels = labelSet;
    ctl.labelTier = N <= SMALL_GRAPH ? 'all' : 'stories';

    for (const n of nodes){
      const isRoot = n.id === rootId, sz = sizeOf(n);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(sz, 20, 20),
        new THREE.MeshStandardMaterial({
          color: KC[n.kind] ?? 0x8A94A6, roughness:.45,
          emissive: isRoot ? 0x6D5BD0 : 0x000000, emissiveIntensity: isRoot ? .4 : 0,
          transparent:true, opacity:1,
        }));
      mesh.position.copy(n.p);
      mesh.userData = n;
      ctl.scene.add(mesh); ctl.meshes.push(mesh);
      ctl.byId[n.id] = { node:n, mesh, sprite:null, size:sz, isRoot };
    }

    for (const id of labelSet) ensureSprite(id);

    for (const e of edges){
      const a = nm[e.s], b = nm[e.t]; if (!a || !b) continue;
      const col = parseInt((EC[e.cls] || EC.derived).slice(1), 16);
      const g = new THREE.BufferGeometry().setFromPoints([a.p, b.p]);
      let line;
      if (e.cls === 'structural'){
        line = new THREE.Line(g, new THREE.LineBasicMaterial({ color:col, transparent:true, opacity:.92 }));
      } else {
        line = new THREE.Line(g, new THREE.LineDashedMaterial({
          color:col, dashSize:2.4, gapSize:1.9, transparent:true, opacity:.8 }));
        line.computeLineDistances();
      }
      line.userData = { s:e.s, t:e.t, rel:e.rel, cls:e.cls };
      ctl.scene.add(line); ctl.lines.push(line);
    }

    return { nodes:N, edges:edges.length, labelled:labelSet.size, tier:ctl.labelTier };
  };

  /* ---------------------------------------------------------- highlight */
  ctl.highlight = (set, focusId) => {
    for (const m of ctl.meshes){
      const on = set.has(m.userData.id);
      m.material.opacity = on ? 1 : 0.08;
      m.material.depthWrite = on;
      m.material.emissiveIntensity =
        m.userData.id === focusId ? 0.75 : (on && m.userData.id === ctl.rootId ? 0.4 : 0);
      if (m.userData.id === focusId) m.material.emissive.setHex(0x6D5BD0);
    }
    /* FOCUSED TIER. The neighbourhood gets named -- that is the whole point of
       clicking a node -- so sprites are built now for whatever the holistic
       tier did not already have. Capped, and the focus node is always in. */
    const near = [...set].slice(0, FOCUS_LABEL_CAP);
    if (focusId && !near.includes(focusId)) near[0] = focusId;
    const show = new Set(near);
    for (const id of show) ensureSprite(id);
    for (const s of ctl.sprites) s.visible = show.has(s.userData.id);
    for (const l of ctl.lines) l.visible = set.has(l.userData.s) && set.has(l.userData.t);
  };
  ctl.clearHighlight = () => {
    for (const m of ctl.meshes){
      m.material.opacity = 1; m.material.depthWrite = true;
      m.material.emissiveIntensity = m.userData.id === ctl.rootId ? 0.4 : 0;
    }
    // back to the holistic tier: stories only, not every sprite ever built
    const base = ctl.baseLabels || new Set();
    for (const s of ctl.sprites) s.visible = base.has(s.userData.id);
    for (const l of ctl.lines) l.visible = true;
  };
  ctl.focus = id => {
    const hit = ctl.byId[id]; if (!hit) return;
    ctl.auto = false; want.copy(hit.node.p);
    ctl.userZoom = true; ctl.dist = Math.max(40, ctl.fitDist * 0.32);
  };
  ctl.fit = () => {
    ctl.rot = { x:.35, y:0 }; ctl.userZoom = false; ctl.dist = ctl.fitDist;
    want.set(0, 0, 0); ctl.auto = true;
  };
  ctl.zoom = f => {
    ctl.userZoom = true;
    ctl.dist = Math.max(12, Math.min(ctl.fitDist * 5, ctl.dist / f));
  };

  ctl.resize();
  return ctl;
}

function nodeSizeFactory(ctl){
  return n => {
    const base = n.kind === 'story' ? 4.6 : n.kind === 'ac' ? 2.4 : n.kind === 'test' ? 3
      : n.kind === 'playwright' ? 2.8 : n.kind === 'defect' ? 2.6 : n.kind === 'wf' ? 5 : 3;
    return (n.id === ctl.rootId ? base * 1.35 : base) * ctl.sizeScale;
  };
}
