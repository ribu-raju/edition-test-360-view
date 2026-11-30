/* Rabdan Edition tour.
   Tower: four rendered views of the building; an ID picture per view says which residence owns each pixel,
   so pointing at the facade lights up exactly one home. Interior: 360° pictures you look around and walk between.
   Content: data/tour.json (built by tools/build_web_data.py). Availability: data/units.csv. No dependencies. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const root = $('#tour'), viewsEl = $('#views'), interior = $('.interior');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // phones held upright and narrow windows get the bottom sheet; short landscape phones keep a compact side panel (see tour.css)
  const SHEET = '(orientation: portrait), (max-width: 640px)';
  const small = () => matchMedia(SHEET).matches;
  const phone = () => matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 600;
  const Q = new URLSearchParams(location.search), EDIT = Q.get('edit') === '1', LITE = Q.get('q') === '4k';
  const TYPES = ['studio', 'br1', 'br2', 'br3'];
  const STATUS = { available: 'Available', reserved: 'Reserved', sold: 'Sold' };

  const S = { data: null, units: [], by: {}, view: 0, look: 'sunset', browse: 'apartment', stage: 'tower', hfloor: null, fhover: null, hover: null, unit: null, level: 9, type: 'all', availOnly: false, mode: 'tower', busy: false, turning: false, scene: 0, part: 'res', olev: null, osel: 5, office: false };
  const V = [];                      // tower views
  const L = { x: 0, y: 0, w: 1, h: 1, W: 1, H: 1 };   // where the picture sits on the stage
  let pano = null;
  // 28 Nov: the breadcrumb and other extras (js/fx.js) read the state here and move with nav(); 'rabdan:view' says when the place changed
  let notifyRaf = 0;
  const notify = () => { if (notifyRaf) return; notifyRaf = requestAnimationFrame(() => { notifyRaf = 0; root.dispatchEvent(new Event('rabdan:view')); }); };
  root.__tour = { get pano() { return pano; }, S, get plan() { return root.dataset.plan === '1'; },
    get sceneName() { const sc = (S.mode === 'interior') ? curScene() : null; return sc ? sc.name : ''; },
    nav: to => nav(to),       // for checks from the console (and the scripted screenshot walk)
    select: u => select(u),   // v2: open a home from outside (saved list)
    repaint: () => { paint(); if (S.stage === 'plan') floorPaint(); },
    debugFloorPoint(lv) { const v = V[S.view]; if (!v) return null; const r = root.getBoundingClientRect(); let best = null, n = 0;
      for (const k in v.units) { const u = S.by[k], i = v.units[k]; if (u && u.floor === lv && i.c && (i.px || 0) > n) { n = i.px; best = i; } }
      return best ? [Math.round(r.left + VX() + best.c[0] * L.w), Math.round(r.top + L.y + best.c[1] * L.h)] : null; } };

  /* ───────── data ───────── */
  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
    const head = lines.shift().split(',').map(s => s.trim());
    return lines.map(l => { const c = l.split(','), o = {}; head.forEach((h, i) => o[h] = (c[i] || '').trim());
      o.floor = +o.floor; o.status = (o.status || 'available').toLowerCase(); return o; });
  }
  const typeName = t => S.data.types[t].name;
  const typeLabel = u => { const c = S.cp && S.cp.units && S.cp.units[u.unit]; return c && /penthouse/i.test(c.title) ? `Penthouse \u00b7 ${typeName(u.type)}` : typeName(u.type); };   // the sheet's own name for the level-7 homes
  const matches = u => (S.type === 'all' || u.type === S.type) && (!S.availOnly || u.status === 'available');
  const filterKey = () => (S.type === 'all' && !S.availOnly) ? '' : S.type + '|' + S.availOnly;
  // vertical lens: 64 on landscape screens keeps rooms square (78 stretched the edges); upright phones need a taller view to see the same width
  // a room may ask for its own lens (scene "fov", vertical degrees on landscape screens): wider for small rooms such as bathrooms.
  // Upright phones get half the extra width, and nothing ever goes wider than about 115 degrees across.
  const lensOf = sc => { const h = homeFov(); if (!sc || !sc.fov || sc.fov <= 64) return h; const a = innerWidth / innerHeight;
    if (a < 1 / 1.15) return Math.min(108, h + (sc.fov - 64) * 0.5);
    return Math.min(sc.fov, 2 * Math.atan(Math.tan(57.5 * Math.PI / 180) / a) * 180 / Math.PI); };
  const OFFT = () => ({ name: 'Offices', key: 'office', scenes: ((S.data && S.data.offices) || {}).scenes || [] });
  const curT = () => S.office ? OFFT() : typeOf(S.by[S.unit]);
  const curScene = () => (S.data && (S.office || S.unit)) ? curT().scenes[S.scene] : null;
  const homeFov = () => { const a = innerWidth / innerHeight; if (a < 1 / 1.15) return 96;
    return Math.min(60, 2 * Math.atan(Math.tan(42 * Math.PI / 180) / a) * 180 / Math.PI); };   // 30 Nov (user: tables and balconies looked bent): never wider than 84 degrees across, a normal architectural lens; 64 / 100 stretched the edges
  // a residence's rooms, with the balcony picture of its own side (south to the Autodrome, Arjan, or the courtyard garden)
  // one height band for the whole home: if any room lacks this floor's band, every room uses the middle height, so the horizon never jumps between rooms
  // a home drawn as the mirror image of the designer's plan sees the same rooms mirrored: every heading flips sign
  const mirrorOf = u => !!((S.data.layouts || {})[u.unit] || [])[1];
  const flipT = T => ({ ...T, scenes: (T.scenes || []).map(s => ({ ...s, yaw: -(s.yaw || 0),
    links: (s.links || []).map(l => ({ ...l, yaw: -(l.yaw || 0), ...(l.arrive != null ? { arrive: -l.arrive } : {}) })) })) });
  // a home with no balcony in the plan: no balcony room, no balcony door label, and a line without it
  const noBal = u => (S.data.nobalcony || []).includes(u.unit);
  const dropBal = T => ({ ...T, line: ((S.data.nobalcony_lines || {})[T.key] || T.line),
    scenes: (T.scenes || []).filter(s => s.id !== 'balcony').map(s => ({ ...s, line: noBalLine(s.line), links: (s.links || []).filter(l => l.to !== 'balcony') })) });
  const noBalLine = t => (t || '').replace(/that opens to the balcony,\s*/i, 'with ')
    .replace(/\s*(,\s*)?\b(and|with|opening (?:on)?to|towards|onto|to)\s+(its own|the|a|their)\s+balcon(y|ies)\b/gi, '').replace(/\s+\./g, '.');
  const typeOf = u => { const T = mirrorOf(u) ? flipT(typeOf0(u)) : typeOf0(u), R = noBal(u) ? dropBal({ ...T, key: u.type }) : T; return terraceOf(u) ? toTerrace(R) : R; };
  // the consultant's colour plans (data/colorplans.json): one sheet per home, drawn true to the building (north 42° right of up)
  const cpOf = unit => (unit && S.cp && S.cp.units && S.cp.units[unit]) || null;
  const terraceOf = u => { const c = cpOf(u.unit); return !!(c && c.rooms.some(r => r.k === 'TERRACE') && !c.rooms.some(r => r.k === 'BALCONY')); };
  const toTerr = t => (t || '').replace(/Balcony/g, 'Terrace').replace(/balcony/g, 'terrace');
  const toTerrace = T => ({ ...T, line: toTerr(T.line), scenes: (T.scenes || []).map(s => ({ ...s, name: s.id === 'balcony' ? toTerr(s.name) : s.name, line: toTerr(s.line),
    links: (s.links || []).map(l => l.to === 'balcony' && l.label ? { ...l, label: toTerr(l.label) } : l) })) });
  // a family with its own 360 set (built from its own plan) uses that set's rooms instead of the type's
  const setOf = u => { const L = (S.data.layouts || {})[u.unit], id = L && L[2], st = id && (S.data.sets || {})[id];
    return st ? { ...S.data.types[u.type], scenes: st.scenes } : S.data.types[u.type]; };
  const typeOf0 = u => { const T = setOf(u), o = (S.data.balcony || {})[u.unit]; if (!o) return T;
    const side = o.replace(/_(lo|hi)$/, ''), sc = T.scenes || [];
    // a room only vetoes the band when it has banded pictures for this side at all (a room with just the middle height never blocks the others)
    const band = sc.every(s => !s.variants || !s.variants[side] || s.variants[o] || !(s.variants[side + '_lo'] || s.variants[side + '_hi'])) ? o : side;
    const pick = s => s.variants && (s.variants[band] || s.variants[side]);
    return { ...T, scenes: sc.map(s => pick(s) ? { ...s, ...pick(s) } : s) }; };
  const hasInterior = t => (S.data.types[t].scenes || []).length > 0;
  // phones and small windows get the 4K picture, larger screens the 8K one
  const panoSrc = sc => (sc.pano_small && (LITE || small() || phone() || COARSE || Math.max(innerWidth, innerHeight) * (window.devicePixelRatio || 1) < 1500)) ? sc.pano_small : sc.pano;
  const COARSE = matchMedia('(pointer: coarse)').matches;
  const wrap = a => ((a % 360) + 540) % 360 - 180;
  // short chip names keep the type row on one line (phones get the shortest)
  const CHIP = { studio: ['Studio', 'Studio'], br1: ['1 Bedroom', '1 BR'], br2: ['2 Bedrooms', '2 BR'], br3: ['3 Bedrooms', '3 BR'] };

  /* ───────── motion language (26 Nov): one set of curves and timings for every reveal ───────── */
  const E_OUT = 'cubic-bezier(.16, 1, .3, 1)', E_INOUT = 'cubic-bezier(.65, 0, .35, 1)', E_IN = 'cubic-bezier(.55, 0, .75, .2)';
  const FINE = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const pad2 = n => String(n).padStart(2, '0');
  // panel content arrives line by line: each visible block rises a little and fades in, big numbers and titles open through a mask
  const blocks = n => [...n.children].flatMap(c => c.matches('.res-only, .off-only') ? [...c.children] : [c])
    .filter(c => c.offsetParent !== null && !c.matches('.grab'));
  function stagger(container, { delay = 0, step = 34, y = 12 } = {}) {
    if (container && !(container.id === 'card' && UM.cardWait)) blocks(container).forEach(c => { c.style.opacity = ''; });   // never leave a line hidden
    if (reduce || !container) return;
    blocks(container).forEach((c, i) => {
      const big = c.matches('.card-no, .title, .level');
      c.animate(big
        ? [{ opacity: 0, transform: `translateY(${y * 1.6}px)`, clipPath: 'inset(0 0 100% 0)' }, { opacity: 1, transform: 'none', clipPath: 'inset(0 0 -20% 0)' }]
        : [{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }],
        { duration: big ? 760 : 560, delay: delay + i * step, easing: E_OUT, fill: 'backwards' });
    });
  }
  let panelKey = null;
  function panelReveal() {                            // only when what the panel shows really changes (not on every hover re-render)
    const key = [S.part, S.unit ? 'card:' + S.unit : 'browse', S.stage].join('|');
    if (key === panelKey) return; const first = panelKey === null; panelKey = key;
    if (first) return;
    if (!S.unit && UM.cardWait) { UM.cardWait = false; blocks($('#card')).forEach(c => { c.style.opacity = ''; }); }
    if (S.busy && S.mode !== 'tower') return;
    // 30 Nov (user: "text before the picture"): when a home's plan is about to open, the card's lines wait for the plan
    // picture and rise with it (syncPlan); otherwise they arrive now
    if (S.unit && !planOn() && (cpOf(S.unit) || modelOf(S.unit))) { UM.cardWait = true; blocks($('#card')).forEach(c => { c.style.opacity = '0'; }); return; }
    stagger(S.unit ? $('#card') : $('#browse'), { delay: S.stage === 'plan' ? 120 : 40 });
  }
  // chapter titles ("Level 07", "Residence 703"): a slow title card. The whole frame softens out of focus under an even warm dim,
  // the letters sharpen one after another in white, hold, then everything dissolves back into focus. Nothing moves.
  let chapterAnim = [], chapterT0 = -1e9;
  function chapter(eyebrow, title, tone = 'light', at = null) {
    if (reduce) return; chapterT0 = performance.now();
    const box = $('#chapter'), fog = $('#chapterFog'), t = box.querySelector('.chapter-title span'), e = box.querySelector('.chapter-eyebrow'), r = box.querySelector('.chapter-rule');
    chapterAnim.forEach(a => a.cancel()); e.textContent = eyebrow; box.dataset.tone = tone; fog.dataset.tone = tone;
    t.textContent = ''; const letters = [...title].map(ch => { const s = el('i', '', ch === ' ' ? '\u00a0' : ch); t.appendChild(s); return s; });
    box.style.left = (at ? at[0] : root.clientWidth / 2) + 'px'; box.style.top = (at ? at[1] : root.clientHeight * (small() ? 0.42 : 0.5)) + 'px';
    const D = 2900, K = 'cubic-bezier(.4, 0, .2, 1)'   /* 28 Nov: 3.4 s held the fog over the room well after arrival; 2.9 s keeps it a title card, not a wait */, o = { duration: D, easing: 'linear' }, n = letters.length;
    const focus = (k0, k1, out, b) => [{ filter: `blur(${b}px)`, opacity: 0 }, { filter: `blur(${b}px)`, opacity: 0, offset: k0, easing: K }, { filter: 'blur(0px)', opacity: 1, offset: k1 },
      { filter: 'blur(0px)', opacity: 1, offset: out, easing: K }, { filter: `blur(${b * .6}px)`, opacity: 0 }];
    chapterAnim = [
      fog.animate([{ opacity: 0, easing: K }, { opacity: 1, offset: 0.22 }, { opacity: 1, offset: 0.74, easing: K }, { opacity: 0 }], o),
      box.animate([{ opacity: 1 }, { opacity: 1 }], o),
      e.animate(focus(0.12, 0.34, 0.76, 8), o),
      r.animate([{ opacity: 0 }, { opacity: 0, offset: 0.3, easing: K }, { opacity: 1, offset: 0.5 }, { opacity: 1, offset: 0.76, easing: K }, { opacity: 0 }], o),
      ...letters.map((s, i) => s.animate(focus(0.16 + 0.14 * i / Math.max(1, n - 1), 0.34 + 0.14 * i / Math.max(1, n - 1), 0.78, 18), o))];
  }
  // big numbers roll like an odometer: up when the number grows, down when it shrinks
  function roll(node, value) {
    const old = node.dataset.v; node.dataset.v = value; if (old === String(value)) return;
    node.textContent = value; if (reduce || old == null || old === '') return;
    const dir = (+value > +old) ? 1 : -1;
    node.animate([{ transform: `translateY(${dir * 55}%)`, opacity: 0, clipPath: `inset(${dir > 0 ? '0 0 60% 0' : '60% 0 0 0'})` }, { transform: 'none', opacity: 1, clipPath: 'inset(0 0 0 0)' }], { duration: 520, easing: E_OUT });
  }
  // desktop cursor: a small ring that follows with a soft lag over the tower, the plans and the rooms, and names the action
  const CUR = { el: null, lab: null, x: -99, y: -99, tx: -99, ty: -99, raf: 0, on: false, label: '', spot: false, dragged: false };
  function cursorWire() {
    if (!FINE || reduce) return;
    CUR.el = $('#cursor'); CUR.lab = CUR.el.querySelector('span'); document.documentElement.classList.add('has-cursor');
    document.body.appendChild(CUR.el);   // 30 Nov: above every layer (the Saved panel sat over it and the mouse vanished)
    // the cursor is the A of the RABDAN logo, tilted into a pointer; it sits exactly on the mouse (tip = hotspot), everywhere but text fields
    const zone = t => !(t && t.closest && t.closest('input, textarea, select, [contenteditable]'));
    const hotOf = t => !!(t && t.closest && t.closest('a, button, [role="button"], [role="tab"], label, .spot, .room, .check')) || CUR.planHot;
    addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return;
      const on = zone(e.target);
      if (on !== CUR.on) { CUR.on = on; CUR.el.classList.toggle('is-on', on); }
      CUR.el.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      const lt = !!(e.target && e.target.closest && e.target.closest('.saved-panel')); if (lt !== CUR.light) { CUR.light = lt; CUR.el.classList.toggle('on-light', lt); } CUR.el.classList.toggle('on-paper', root.dataset.paper === '1');
      const hot = hotOf(e.target); if (hot !== CUR.spot) { CUR.spot = hot; CUR.el.classList.toggle('is-hot', hot); } }, { passive: true });
    document.addEventListener('pointerleave', () => { CUR.on = false; CUR.el.classList.remove('is-on'); });
    addEventListener('pointerdown', () => CUR.el.classList.add('is-down')); addEventListener('pointerup', () => CUR.el.classList.remove('is-down'));
  }
  function cursorHot(on) { CUR.planHot = !!on; if (CUR.el) { CUR.spot = !!on; CUR.el.classList.toggle('is-hot', !!on); } }
  function cursorLabel(t) { if (!CUR.el) return; t = t || ''; if (t === CUR.label) return; CUR.label = t; CUR.lab.textContent = t; CUR.el.classList.toggle('has-label', !!t); }
  // phones: the sheet has a handle; drag or tap it to see more, it settles back when you choose something
  function setSheet(open) {
    if (!small()) open = false;
    const was = root.dataset.sheet === 'open'; root.dataset.sheet = open ? 'open' : 'rest';
    $('#grab').setAttribute('aria-expanded', open); $('#grab').setAttribute('aria-label', open ? 'Show less' : 'Show more');
    $('#panel').style.height = ''; if (was !== open && !open) $('#panel').scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }
  function sheetWire() {
    const g = $('#grab'), p = $('#panel'); let d = null;
    g.addEventListener('pointerdown', e => { if (!small()) return; d = { y: e.clientY, h: p.getBoundingClientRect().height, moved: false }; try { g.setPointerCapture(e.pointerId); } catch (err) {} p.classList.add('is-dragging'); });
    g.addEventListener('pointermove', e => { if (!d) return; const dy = e.clientY - d.y; if (Math.abs(dy) > 4) d.moved = true;
      p.style.height = clamp(d.h - dy, root.clientHeight * 0.3, root.clientHeight * 0.88) + 'px'; });
    const end = e => { if (!d) return; p.classList.remove('is-dragging');
      const h = p.getBoundingClientRect().height / root.clientHeight, was = root.dataset.sheet === 'open';
      setSheet(d.moved ? h > (was ? 0.72 : 0.54) : !was); d = null; };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  }
  // loading: the wordmark arrives letter by letter while a hairline fills with real progress
  const LD = { p: 0, t: 0 };
  function loaderWire() {
    const w = $('.ld-word'); if (!w) return; const txt = w.textContent; w.textContent = '';
    [...txt].forEach((ch, i) => { const s = el('span', '', ch === ' ' ? ' ' : ch); s.style.setProperty('--i', i); w.appendChild(s); });
    const trickle = () => { if (LD.p >= 1) return; LD.p = Math.min(0.92, LD.p + (0.92 - LD.p) * 0.035); setProg(LD.p, true); LD.t = setTimeout(trickle, 120); }; trickle();
  }
  function setProg(p, soft) { if (!soft) LD.p = Math.max(LD.p, p); const q = soft ? p : LD.p, b = $('.ld-bar b'); if (b) b.style.transform = `scaleX(${q.toFixed(3)})`;
    const t = $('.ld-pct'); if (t) t.textContent = Math.round(q * 100) + '%'; }

  /* ───────── tower views ───────── */
  /* 30 Nov (user): the opening tower is FOUR LIVING VIDEOS, one per side (hero session, img/hero: 10 s seamless loops,
     same camera as the apartment maps, so the light on a home still sits exactly on it). Changing side plays the real
     quarter-orbit round the building (tr_A_B, 4 s; the reverse direction is the same clip reversed), whose first frame
     is loop A's first frame and last frame loop B's: a short cross-fade into it, the orbit, then loop B from frame 0.
     One look only (the Sunset / Blue hour switch is gone). */
  const HERO = { nw: '901', ne: '902', se: '903', sw: '904' }, heroOn = () => !!(S.data && S.data.views.every(v => HERO[v.name]));
  // v3 (30 Nov): 4K loops and orbits on large / sharp screens (the 1080 orbit softened the tower mid-move), 1080 elsewhere
  // 1 Dec (user: "web, mobile and iPad optimised"): the films come in three sizes, re-encoded at a sane bit rate (the 4K set was
  // 95 MB a visit for a 2560 px picture): q1440 on large sharp desktop screens, q1080 on laptops / iPads / phones, q720 when the
  // visitor saves data or the line turns out slow (heroPreload steps down)
  let HQ = (() => { try { if (LITE || (navigator.connection && navigator.connection.saveData)) return 'q720';
    return !matchMedia('(pointer: coarse)').matches && innerWidth * (devicePixelRatio || 1) >= 2300 ? 'q1440' : 'q1080'; } catch (e) { return 'q1080'; } })();
  const heroPoster = v => `img/hero/${HERO[v.name]}_poster.webp?v=1130v8`, heroLoop = v => blobOf(`img/hero/${HERO[v.name]}_loop_${HQ}.mp4?v=1201s`);
  /* 30 Nov (user): the site opens only once the tower films are in memory - the 4 side loops and the 4 orbits round the
     ring (the 4 reverse orbits follow in the background right after). They are held as blob URLs, so every play, seek and
     turn starts at once, and phones / iPads play them too (Safari wants byte ranges, which our server does not give).
     A slow line drops 4K for the 1080 set instead of keeping the visitor waiting. */
  const BL = {}, blobOf = u => BL[u.split('?')[0]] || u;
  const filmList = (q, back) => { const vs = S.data.views, n = vs.length, k = '_' + q, o = [];
    if (!back) for (let j = 0; j < n; j++) o.push(`img/hero/${HERO[vs[(S.view + j) % n].name]}_loop${k}.mp4`);
    for (let j = 0; j < n; j++) { const a = vs[(S.view + j) % n], b = vs[(S.view + j + 1) % n]; o.push(back ? `img/hero/tr_${HERO[b.name]}_${HERO[a.name]}${k}.mp4` : `img/hero/tr_${HERO[a.name]}_${HERO[b.name]}${k}.mp4`); }
    return o; };
  async function filmGrab(u, sig, add) {
    const r = await fetch(u + '?v=1201s', { signal: sig }); if (!r.ok) throw new Error('http ' + r.status);
    const rd = r.body && r.body.getReader(); if (!rd) { const b = await r.blob(); add(b.size); return b; }
    const parts = []; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); add(value.length); }
    return new Blob(parts, { type: 'video/mp4' });
  }
  async function filmPool(list, sig, add, conc = 3) {
    let i = 0; const run = async () => { while (i < list.length) { const u = list[i++]; if (BL[u]) continue;
      try { BL[u] = URL.createObjectURL(await filmGrab(u, sig, add)); } catch (e) { if (sig.aborted) throw e; } } };   // a failed file simply streams later
    await Promise.all(Array.from({ length: conc }, run));
  }
  async function heroPreload(prog) {
    const PK = 0, EST = { q1440: 34e6 + PK, q1080: 22e6 + PK, q720: 11e6 + PK }, DOWN = { q1440: 'q1080', q1080: 'q720' };
    let pgot = 0; const packs = [];                                   // drag = turn video: no frame packs to load
    for (;;) {                                                       // a slow line (over ~25 s to go) steps down a size instead of waiting
      const ac = new AbortController(), t0 = performance.now(); let got = 0;
      const add = b => { got += b; prog(Math.min(1, (got + pgot) / EST[HQ])); };
      const slow = DOWN[HQ] && setTimeout(() => { const rate = (got + pgot) / ((performance.now() - t0) / 1000); if ((EST[HQ] - got - pgot) / Math.max(rate, 1) > 25) ac.abort(); }, 3500);
      try { await filmPool(filmList(HQ), ac.signal, add); clearTimeout(slow); break; }
      catch (e) { clearTimeout(slow); if (!ac.signal.aborted) throw e;
        Object.keys(BL).forEach(k => { if (k.includes('_' + HQ + '.')) { URL.revokeObjectURL(BL[k]); delete BL[k]; } }); HQ = DOWN[HQ]; }
    }
    const pi = setInterval(() => prog(Math.min(1, (EST[HQ] - PK + pgot) / EST[HQ])), 200); await Promise.all(packs); clearInterval(pi);
    setTimeout(() => filmPool(filmList(HQ, true), new AbortController().signal, () => {}, 2).catch(() => {}), 2500);
  }
  function buildViews() {
    S.data.views.forEach((d, i) => {
      const node = el('div', 'view'); const img = new Image(); img.alt = ''; img.decoding = 'async'; img.draggable = false;
      const img2 = new Image(); img2.alt = ''; img2.draggable = false; img2.className = 'next';     // the next time of day fades in on top
      const fx = document.createElement('canvas'); fx.width = d.w; fx.height = d.h;
      node.append(img, img2);
      if (HERO[d.name]) { const vd = document.createElement('video'); vd.className = 'loop'; vd.muted = true; vd.loop = true; vd.playsInline = true; vd.setAttribute('playsinline', ''); vd.setAttribute('muted', '');
        vd.preload = 'none'; vd.disablePictureInPicture = true; vd.setAttribute('aria-hidden', 'true'); d._vid = vd; node.append(vd); }
      node.append(fx); viewsEl.appendChild(node);
      let lo = d.w, hi = 0; for (const k in d.units) { const b = d.units[k].box; if (b) { lo = Math.min(lo, b[0]); hi = Math.max(hi, b[2]); } }
      V.push({ ...d, i, node, img, img2, fx, vid: d._vid || null, ctx: fx.getContext('2d'), ids: null, masks: new Map(), tint: null, tintKey: null, ready: null,
        mid: hi > lo ? (lo + hi) / 2 / d.w : 0.5, x: 0, px: null });
      $('#rotDots').appendChild(el('i'));
    });
  }
  const srcOf = (v, look = S.look) => HERO[v.name] && heroOn() ? heroPoster(v) : ((v.looks && v.looks[look]) || v.img_src);
  // the loop of the side on screen plays only while the tower is what you see (not under a plan, not inside a home, not in a
  // hidden tab); the others rest unloaded until a turn needs them
  function heroSync() {
    if (!heroOn()) return; const want = S.mode === 'tower' && S.stage !== 'plan' && !planOn() && !document.hidden && !reduce && !HT.on;
    V.forEach((v, i) => { const vd = v.vid; if (!vd) return;
      if (i === S.view && want) { if (!vd.getAttribute('src')) { vd.poster = heroPoster(v); vd.preload = 'auto'; vd.src = heroLoop(v); } if (vd.paused) vd.play().catch(() => {}); }
      else if (!vd.paused) vd.pause(); });
    if (want) { clearTimeout(HT.warmT); HT.warmT = setTimeout(() => { heroWarm(); scrubWarm(); }, 1800); }
  }
  // 30 Nov v3: while a side rests, both moves away from it (next / previous side) are fetched ahead, so a press starts at once
  function heroWarm() {
    if (HT.on || S.mode !== 'tower' || S.stage === 'plan' || planOn()) return;
    const n = V.length, a = V[S.view], nx = V[(S.view + 1) % n], pv = V[(S.view + n - 1) % n];
    [[0, trSrc(a, nx)], [1, trSrc(a, pv)]].forEach(([k, src]) => { const e = trEl(k); if (e.getAttribute('src') !== src) { e.preload = 'auto'; e.src = src; try { e.load(); } catch (x) {} } if (!e.isConnected) orbitHold().appendChild(e); primeVid(e); });
  }
  /* 1 Dec (user: "the transition videos don't show"): iPhone / iPad Safari never buffers a video that has not been played,
     so the orbit was never "ready", the turn gave up after 3.5 s and fell back to a plain slide. Every orbit now waits in the
     page (an invisible 1 px holder) and is played for an instant then paused on frame 0 - Safari then has it decoded. */
  function orbitHold() { let h = viewsEl.querySelector('.orbit-hold'); if (!h) { h = el('div', 'orbit-hold'); h.setAttribute('aria-hidden', 'true'); viewsEl.appendChild(h); } return h; }
  function primeVid(vd) {
    if (!vd || vd.__keep || vd.__primedSrc === vd.getAttribute('src')) return; vd.__primedSrc = vd.getAttribute('src'); vd.muted = true;
    const p = vd.play(); if (p && p.then) p.then(() => { if (!vd.__keep) { vd.pause(); try { vd.currentTime = 0; } catch (e) {} } }).catch(() => { vd.__primedSrc = null; });
  }
  // time of day: the same four sides at sunset, blue hour (and day / night once those pictures exist); the apartment map is shared
  async function setLook(look) {
    if (heroOn() || look === S.look || !(S.data.looks || []).some(l => l.key === look)) return;
    S.look = look; try { localStorage.setItem('rabdan-look', look); } catch (e) {}
    renderLooks(); root.dataset.look = look;
    const v = V[S.view], src = srcOf(v);
    await new Promise(res => { v.img2.onload = res; v.img2.onerror = res; v.img2.src = src; });
    if (v.img2.decode) { try { await v.img2.decode(); } catch (e) {} }
    if (!reduce) await v.img2.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 800, easing: 'cubic-bezier(.4, 0, .2, 1)' }).finished;
    v.img.src = src; if (v.img.decode) { try { await v.img.decode(); } catch (e) {} } v.img2.removeAttribute('src');
    V.forEach(x => { if (x !== v && x.ready) x.img.src = srcOf(x); });
  }
  function renderLooks() {
    const box = $('#looks'), L = heroOn() ? [] : (S.data.looks || []); box.hidden = L.length < 2; box.innerHTML = '';
    box.dataset.mode = small() ? 'cycle' : 'pair';
    if (L.length < 2) return;                          // one look (the living tower): no switch at all
    if (small()) {                                   // phones: one small pill on the picture; a tap moves to the next time of day
      const i = Math.max(0, L.findIndex(l => l.key === S.look)), nx = L[(i + 1) % L.length] || L[0];
      const b = el('button', 'look look-cycle is-on'); b.setAttribute('aria-label', `Time of day: ${L[i] ? L[i].name : ''}. Show ${nx.name}`);
      b.append(el('i', 'look-orb'), el('span', '', L[i] ? L[i].name : ''));
      b.addEventListener('click', () => setLook(nx.key)); box.appendChild(b); return;
    }
    L.forEach(l => { const b = el('button', 'look' + (l.key === S.look ? ' is-on' : ''), l.name); b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', l.key === S.look); b.addEventListener('click', () => setLook(l.key)); box.appendChild(b); });
  }
  // phones: the time of day is a small pill floating top right on the picture (it used to take a whole row of the sheet);
  // larger screens keep the pair in the top bar
  function placeLooks() {
    const box = $('#looks'), stage = $('.tower'), bar = $('.bar'), want = small() ? 'cycle' : 'pair';
    if (small()) { if (box.parentNode !== stage) stage.appendChild(box); }
    else if (box.parentNode !== bar) bar.insertBefore(box, $('#registerBtn'));
    if (S.data && box.dataset.mode !== want) renderLooks();
  }
  function loadView(v) {
    if (v.ready) return v.ready;
    v.ready = (async () => {
      const pic = new Promise(res => { v.img.onload = res; v.img.onerror = res; v.img.src = srcOf(v); });
      const idImg = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = (HERO[v.name] && heroOn()) ? `img/hero/${v.name}_ids.png?v=1130r1` : v.ids_src; });
      const c = document.createElement('canvas'); c.width = v.w; c.height = v.h;
      const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false; g.drawImage(idImg, 0, 0, v.w, v.h);
      const px = g.getImageData(0, 0, v.w, v.h).data, ids = new Uint16Array(v.w * v.h);
      for (let i = 0, j = 0; i < ids.length; i++, j += 4) ids[i] = (px[j] >> 4) | ((px[j + 1] >> 4) << 4) | ((px[j + 2] >> 4) << 8);
      v.ids = ids;
      if (HERO[v.name] && heroOn()) {                                   // 30 Nov: the living tower uses the raw 3D map (exact on the videos): every home's box, centre and size from it
        const N = 4097, bx0 = new Int32Array(N).fill(1e9), by0 = new Int32Array(N).fill(1e9), bx1 = new Int32Array(N).fill(-1), by1 = new Int32Array(N).fill(-1), sx = new Float64Array(N), sy = new Float64Array(N), n = new Int32Array(N);
        for (let y = 0, k = 0; y < v.h; y++) for (let x = 0; x < v.w; x++, k++) { const q = ids[k]; if (!q) continue; n[q]++; sx[q] += x; sy[q] += y; if (x < bx0[q]) bx0[q] = x; if (x > bx1[q]) bx1[q] = x; if (y < by0[q]) by0[q] = y; if (y > by1[q]) by1[q] = y; }
        for (const u in v.units) { const i = v.units[u], q = i.id; if (!q) continue;
          if (n[q]) { i.box = [bx0[q], by0[q], bx1[q], by1[q]]; i.c = [sx[q] / n[q] / v.w, sy[q] / n[q] / v.h]; i.px = n[q]; } else i.px = 0; }
      }
      const os = (HERO[v.name] && heroOn()) ? `img/hero/${v.name}_off.png?v=1130r6` : ((S.data.offices || {}).views || {})[v.name];               // the office block's floors on this picture (grey = level x 16)
      if (os) { try { const oi = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = os; });
        g.clearRect(0, 0, v.w, v.h); g.drawImage(oi, 0, 0, v.w, v.h); const op = g.getImageData(0, 0, v.w, v.h).data, off = new Uint8Array(v.w * v.h);
        for (let i = 0, j = 0; i < off.length; i++, j += 4) off[i] = Math.round(op[j] / 16); v.off = off; } catch (e) { v.off = null; } }
      await pic;
    })();
    v.ready.catch(() => { v.ready = null; });       // a map that failed to load (weak phone line) is fetched again next time, never cached as failed
    return v.ready;
  }

  function layout() {
    const W = root.clientWidth; let H = root.clientHeight; const sm = small();
    if (sm) H = Math.round(H * 0.56);                // phones: a fixed stage above the sheet, so the tower never changes size as the sheet changes
    placeLooks();
    const d = S.data.views[0];
    // desktop: just 'cover' (the old 1.13 over-scale cut the RABDAN sign off the podium)
    const s = Math.max(W / d.w, H / d.h) * (sm ? 1 : 1.02);
    const w = d.w * s, h = d.h * s;
    const y = sm ? (H - h) / 2 : -Math.min((h - H) * 0.2, h * 0.022);     // desktop: keep the roof, crop the ground instead
    const free = sm ? W : Math.max(W * 0.45, $('#panel').getBoundingClientRect().left - root.getBoundingClientRect().left - 16);   // width left of the panel
    Object.assign(L, { x: 0, y, w, h, W, H, free });
    for (const v of V) { v.node.style.top = y + 'px'; v.node.style.width = w + 'px'; v.node.style.height = h + 'px'; place(v, v.px); }
  }
  // where a view sits sideways: the building's middle goes to the middle of the free area (desktop) or of the screen
  // (phones, unless the finger has slid it: px), as far as the picture's edges allow
  // 1 Dec (user: "when I drag, the picture moves left / right instead of the building turning - on any screen size"): with
  // the living tower the four sides share ONE place on screen - the films already carry the camera move, so the picture
  // itself never slides; only on phones (picture far wider than the screen) each side keeps its own pan
  const heroMid = () => V.reduce((a, w) => a + w.mid, 0) / Math.max(1, V.length);
  function place(v, px) {
    const lo = L.W - L.w, sm = small(), mid = heroOn() ? heroMid() : v.mid;
    v.px = sm ? px : null; v.x = clamp(sm && px != null ? px : L.free / 2 - mid * L.w, lo, 0);
    v.node.style.left = v.x + 'px';
  }
  const VX = () => V[S.view].x;
  let slide = 0;
  function slideTo(v, to, ms = 700) {            // glide a view sideways (phones), e.g. to bring a chosen home into the picture
    cancelAnimationFrame(slide); const from = v.x, t0 = performance.now();
    to = clamp(to, L.W - L.w, 0); if (Math.abs(to - from) < 2 || reduce) { place(v, to); return; }
    const step = now => { const t = clamp((now - t0) / ms, 0, 1), e = 1 - Math.pow(1 - t, 3); place(v, from + (to - from) * e); if (t < 1) slide = requestAnimationFrame(step); };
    slide = requestAnimationFrame(step);
  }
  function reveal(unit) {                        // phones: make sure the chosen home is inside the visible part of the picture
    const v = V[S.view], info = v.units[unit]; if (!small() || !info || !info.c) return;
    const sx = v.x + info.c[0] * L.w; if (sx < L.W * 0.2 || sx > L.W * 0.8) slideTo(v, L.W / 2 - info.c[0] * L.w);
  }

  function unitAt(clientX, clientY) {
    const v = V[S.view]; if (!v.ids) return null;
    const nr = v.node.getBoundingClientRect();                                  // 30 Nov: the picture as drawn (the mouse lean and its headroom included)
    const u = (clientX - nr.left) / nr.width, w = (clientY - nr.top) / nr.height;
    if (u < 0 || u >= 1 || w < 0 || w >= 1) return null;
    const id = v.ids[Math.floor(w * v.h) * v.w + Math.floor(u * v.w)];
    return id ? S.data.order[id - 1] : null;
  }

  // phones: homes are only a few pixels wide on the tower, so a tap picks the nearest home centre within reach
  function unitNear(clientX, clientY, reach = 26) {
    const v = V[S.view], r = root.getBoundingClientRect(); let best = null, bd = reach;
    for (const k in v.units) { const info = v.units[k]; if (!info.px || !info.c || !S.by[k]) continue;
      const d = Math.hypot(r.left + VX() + info.c[0] * L.w - clientX, r.top + L.y + info.c[1] * L.h - clientY); if (d < bd) { bd = d; best = k; } }
    return best || unitAt(clientX, clientY);
  }
  function maskOf(v, unit) {
    let m = v.masks.get(unit); if (m) return m;
    const info = v.units[unit]; if (!info || !info.px) return null;
    const [x0, y0, x1, y1] = info.box, bw = x1 - x0, bh = y1 - y0, id = info.id;
    m = document.createElement('canvas'); m.width = bw; m.height = bh;
    const g = m.getContext('2d'), im = g.createImageData(bw, bh), d = im.data;
    for (let y = 0; y < bh; y++) { let k = (y0 + y) * v.w + x0, j = y * bw * 4;
      for (let x = 0; x < bw; x++, k++, j += 4) if (v.ids[k] === id) { d[j] = 255; d[j + 1] = 224; d[j + 2] = 176; d[j + 3] = 255; } }
    g.putImageData(im, 0, 0); v.masks.set(unit, m); return m;
  }
  function tintOf(v, key) {
    if (v.tintKey === key) return v.tint;
    const alpha = new Uint8Array(S.data.order.length + 1);
    S.data.order.forEach((no, i) => { const u = S.by[no]; if (u && matches(u)) alpha[i + 1] = u.status === 'available' ? 64 : 24; });   // v2: the canvas is no longer 'screen', so a lighter veil
    const c = v.tint || document.createElement('canvas'); c.width = v.w; c.height = v.h;
    const g = c.getContext('2d'), im = g.createImageData(v.w, v.h), d = im.data, ids = v.ids;
    for (let i = 0, j = 0; i < ids.length; i++, j += 4) { const a = alpha[ids[i]]; if (a) { d[j] = 255; d[j + 1] = 232; d[j + 2] = 200; d[j + 3] = a; } }
    g.putImageData(im, 0, 0); v.tint = c; v.tintKey = key; return c;
  }
  function offMask(v, lv) {                        // one office level (or all, lv = 0) as a warm mask canvas
    v.omasks = v.omasks || new Map(); let m = v.omasks.get(lv); if (m) return m;
    m = document.createElement('canvas'); m.width = v.w; m.height = v.h;
    const g = m.getContext('2d'), im = g.createImageData(v.w, v.h), d = im.data, o = v.off;
    for (let i = 0, j = 0; i < o.length; i++, j += 4) if (o[i] && (!lv || o[i] === lv)) { d[j] = 255; d[j + 1] = 224; d[j + 2] = 176; d[j + 3] = 255; }
    g.putImageData(im, 0, 0); v.omasks.set(lv, m); return m;
  }
  function offAt(clientX, clientY) {
    const v = V[S.view]; if (!v.off) return null; const nr = v.node.getBoundingClientRect();   // the picture as drawn
    const u = (clientX - nr.left) / nr.width, w = (clientY - nr.top) / nr.height;
    if (u < 0 || u >= 1 || w < 0 || w >= 1) return null;
    return v.off[Math.floor(w * v.h) * v.w + Math.floor(u * v.w)] || null;
  }
  function paintOffices(v, c) {                    // v4: the office levels get the same light as the homes
    if (!v.off) return;
    const part = lv => { v.oglow = v.oglow || new Map(); let C = v.oglow.get(lv); if (C) return C;
      const o = v.off, W = v.w, H = v.h; let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const q = o[y * W + x]; if (q && (!lv || q === lv)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
      if (x1 <= x0) return null; x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(W - 1, x1 + 4); y1 = Math.min(H - 1, y1 + 4);
      const t = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const q = o[y * W + x]; return !!q && (!lv || q === lv); };
      C = { ...glowParts(W, H, t, x0, y0, x1 - x0 + 1, y1 - y0 + 1), x: x0, y: y0 }; v.oglow.set(lv, C); return C; };
    // 30 Nov (user): no veil over the whole glass block - only the chosen / hovered floor glows
    const lv = S.olev || (S.stage === 'tower' ? S.osel : null), C = lv && part(lv); if (C) glowDraw(c, v, C, 0.95);
  }
  function paint() {
    const v = V[S.view]; if (!v.ids) return;
    const c = v.ctx; c.clearRect(0, 0, v.w, v.h);
    // something is lit: the light breathes very slowly (opacity only, on its own layer)
    viewsEl.classList.toggle('is-lit', S.part === 'off' ? !!(S.olev || S.osel) : !!(S.unit || S.hover || (S.browse === 'floor' && S.hfloor)));
    viewsEl.classList.toggle('has-fx', viewsEl.classList.contains('is-lit') || (S.part !== 'off' && !!filterKey()) || !!(root.__savedLit && (root.__savedLit() || []).length));
    if (S.part === 'off') { paintOffices(v, c); return; }
    const key = filterKey();
    if (key) { c.globalAlpha = 1; c.drawImage(tintOf(v, key), 0, 0); }
    // v3 (30 Nov, user: "more luxurious, more harmonious, quality"): a gilded frame exactly on the home's edge (champagne
    // gold outside, a fine light line inside), a quiet champagne glow in the glass instead of an orange wash, and a soft
    // bloom from the frame only. A home that has just been chosen rises into the light and one slow sheen crosses it.
    const now = performance.now();
    const light = (units, a, fx) => {
      const C = exactLight(v, units, S.view + ':' + units.join(',')); if (!C) return;
      glowDraw(c, v, C, a);
      if (fx != null && fx < 1) {                                          // the sheen: a soft diagonal band of light crossing the home once
        const m = v.xlFx || (v.xlFx = document.createElement('canvas')); m.width = C.cv.width; m.height = C.cv.height; const g = m.getContext('2d');
        g.globalCompositeOperation = 'copy'; g.drawImage(C.mask, 0, 0); g.globalCompositeOperation = 'source-in';
        const W2 = m.width, H2 = m.height, p = -0.45 + 1.9 * (1 - Math.pow(1 - fx, 2.2)), cx = p * (W2 + H2 * 0.5), bw = Math.max(40, (W2 + H2 * 0.5) * 0.22);
        const gr = g.createLinearGradient(cx - bw, 0, cx + bw - H2 * 0.5, H2);
        gr.addColorStop(0, 'rgba(255,246,228,0)'); gr.addColorStop(0.5, 'rgba(255,246,228,0.62)'); gr.addColorStop(1, 'rgba(255,246,228,0)');
        g.fillStyle = gr; g.fillRect(0, 0, W2, H2);
        c.globalCompositeOperation = 'lighter'; c.globalAlpha = a * Math.sin(Math.PI * Math.min(1, fx * 1.05)); c.drawImage(m, C.x, C.y); c.globalCompositeOperation = 'source-over';
      }
    };
    if (S.unit !== LIT.unit) { LIT.unit = S.unit; LIT.t0 = now; }          // a new choice: rise + sheen
    const rise = S.unit ? Math.min(1, (now - LIT.t0) / 520) : 1, fx = S.unit && !reduce ? (now - LIT.t0 - 180) / 1150 : 1;
    const sv = root.__savedLit ? root.__savedLit() : null;                       // v2: the visitor's saved homes, while their list is open
    if (sv && sv.length && !S.unit) light(sv.filter(u => v.units[u] && v.units[u].px), 0.8);
    if (S.unit) light([S.unit], reduce ? 1 : 1 - Math.pow(1 - rise, 3), fx < 0 ? null : fx);
    if (S.browse === 'floor' && S.stage === 'tower' && S.hfloor && !S.unit) light(S.units.filter(u => u.floor === S.hfloor && v.units[u.unit]).map(u => u.unit), 0.74);   // a whole floor: a touch lower, it is a big area
    else if (S.hover && S.hover !== S.unit) light([S.hover], 0.9);
    if (S.unit && !reduce && (rise < 1 || fx < 1) && !LIT.raf) LIT.raf = requestAnimationFrame(() => { LIT.raf = 0; if (S.mode === 'tower') paint(); });
    c.globalAlpha = 1;
  }

  const LIT = { unit: null, t0: 0, raf: 0 };
  // v4 (30 Nov, user: "it must glow, and sit exactly on the home"): the home is lit from inside - drawn as LIGHT added to
  // the picture (canvas blend 'screen'): a wide warm aura, a soft halo hugging its edge, the glass glowing (stronger at the
  // top) and a bright smooth rim on its edge; no hard frame (a hard line shows every pixel of map / picture difference).
  // The maps for the living tower are re-registered onto the videos (img/hero/*_ids.png).
  function glowParts(W, H, test, x0, y0, bw, bh) {
    const mk = () => { const c = document.createElement('canvas'); c.width = bw; c.height = bh; return c; };
    const glow = mk(), body = mk(), rim = mk(), mask = mk();
    const G = glow.getContext('2d'), gi = G.createImageData(bw, bh), dg = gi.data, B = body.getContext('2d'), bi = B.createImageData(bw, bh), db = bi.data;
    const R = rim.getContext('2d'), ri = R.createImageData(bw, bh), dr = ri.data, M = mask.getContext('2d'), mi = M.createImageData(bw, bh), dm = mi.data;
    let ya = bh, yb = 0; for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (test(x0 + x, y0 + y)) { ya = Math.min(ya, y); yb = Math.max(yb, y); }
    const hh = Math.max(1, yb - ya + 1);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const gx = x0 + x, gy = y0 + y, j = (y * bw + x) * 4; if (!test(gx, gy)) continue;
      dg[j] = 255; dg[j + 1] = 188; dg[j + 2] = 112; dg[j + 3] = 255; dm[j] = dm[j + 1] = dm[j + 2] = dm[j + 3] = 255;
      const e1 = !test(gx - 1, gy) || !test(gx + 1, gy) || !test(gx, gy - 1) || !test(gx, gy + 1);
      const e2 = !e1 && (!test(gx - 2, gy) || !test(gx + 2, gy) || !test(gx, gy - 2) || !test(gx, gy + 2));
      if (e1 || e2) { dr[j] = 255; dr[j + 1] = 242; dr[j + 2] = 214; dr[j + 3] = e1 ? 255 : 140; }
      if (!e1) { const k = (y - ya) / hh; db[j] = 255; db[j + 1] = 212; db[j + 2] = 150; db[j + 3] = Math.round(255 * (0.54 - 0.22 * k)); }   // warm gold, never white-hot
    }
    G.putImageData(gi, 0, 0); B.putImageData(bi, 0, 0); R.putImageData(ri, 0, 0); M.putImageData(mi, 0, 0);
    return { glow, body, rim, mask, cv: body };
  }
  function exactLight(v, units, key) {
    v.xl = v.xl || new Map(); let C = v.xl.get(key); if (C) return C;
    const ids = v.ids, W = v.w, H = v.h, on = new Uint8Array(4097);
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    units.forEach(u => { const i = v.units[u]; if (!i || !i.px || !i.box) return; on[i.id] = 1; x0 = Math.min(x0, i.box[0]); y0 = Math.min(y0, i.box[1]); x1 = Math.max(x1, i.box[2]); y1 = Math.max(y1, i.box[3]); });
    if (x1 <= x0) return null;
    x0 = Math.max(0, x0 - 8); y0 = Math.max(0, y0 - 8); x1 = Math.min(W - 1, x1 + 8); y1 = Math.min(H - 1, y1 + 8);     // the re-registered maps sit a few px off the old boxes
    const inS = (x, y) => x >= 0 && y >= 0 && x < W && y < H && on[ids[y * W + x]] === 1;
    C = { ...glowParts(W, H, inS, x0, y0, x1 - x0 + 1, y1 - y0 + 1), x: x0, y: y0 }; v.xl.set(key, C); if (v.xl.size > 24) v.xl.delete(v.xl.keys().next().value);
    return C;
  }
  // one light, same everywhere (homes, a whole floor, saved homes, office levels): aura + halo + lit glass + rim
  function glowDraw(c, v, C, a) {
    if (!C.soft) C.soft = [[6, 3, 1.0], [2, 2, 0.8]].map(([k, b, al]) => {          // 1 Dec: same two layers as before, made once
      const pad = b * 4 + 2, w = Math.ceil(C.glow.width / k) + pad * 2, h = Math.ceil(C.glow.height / k) + pad * 2, s = Object.assign(document.createElement('canvas'), { width: w, height: h }), t = s.getContext('2d');
      t.imageSmoothingEnabled = true; t.filter = `blur(${b}px)`; t.drawImage(C.glow, pad, pad, C.glow.width / k, C.glow.height / k); t.filter = 'none';
      return { s, x: C.x - pad * k, y: C.y - pad * k, w: w * k, h: h * k, al }; });
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    C.soft.forEach(L => { c.globalAlpha = a * L.al; c.drawImage(L.s, L.x, L.y, L.w, L.h); });
    c.globalAlpha = a; c.drawImage(C.body, C.x, C.y); c.drawImage(C.rim, C.x, C.y); c.globalAlpha = 1;
  }

  function bestView(unit) { let b = -1, n = 0; V.forEach((v, i) => { const p = (v.units[unit] || {}).px || 0; if (p > n) { n = p; b = i; } }); return b; }

  // the orbit between sides: two video layers take turns (the next step is ready while one plays); the side's own layer
  // glides from where side A sits to where side B sits, so the picture lands exactly where B's loop takes over
  const HT = { on: false, els: [] };
  const trSrc = (a, b) => blobOf(`img/hero/tr_${HERO[a.name]}_${HERO[b.name]}_${HQ}.mp4?v=1201s`);
  function trEl(k) { if (!HT.els[k]) { const vd = document.createElement('video'); vd.className = 'orbit'; vd.muted = true; vd.playsInline = true; vd.setAttribute('playsinline', ''); vd.setAttribute('muted', ''); vd.preload = 'auto'; vd.disablePictureInPicture = true; vd.setAttribute('aria-hidden', 'true'); HT.els[k] = vd; } return HT.els[k]; }
  const seek0 = vd => new Promise(r => { if (!vd.seeking && vd.readyState >= 2) return r(); const t = setTimeout(r, 1500), ok = () => { clearTimeout(t); r(); };   // a seek (to frame 0) has landed
    vd.addEventListener('seeked', ok, { once: true }); vd.addEventListener('canplay', ok, { once: true }); });
  const canPlay = vd => new Promise(res => { if (vd.readyState >= 3) return res(true); const t = setTimeout(() => { done(); res(false); }, 3500);
    const ok = () => { done(); res(true); }, bad = () => { done(); res(false); }, done = () => { clearTimeout(t); vd.removeEventListener('canplay', ok); vd.removeEventListener('error', bad); };
    vd.addEventListener('canplay', ok); vd.addEventListener('error', bad); });
  async function heroTurn(path) {                                      // path: [A, B, (C...)] views, one quarter-orbit per step
    const A = path[0], steps = path.length - 1, rate = steps > 1 ? 2.8 : 2.0;   // 30 Nov (user): quicker - 2 s a side, two sides in 2.9 s
    HT.on = true; A.ctx.clearRect(0, 0, A.w, A.h); viewsEl.classList.add('is-orbit');
    const B = path[steps];
    /* 1 Dec (user: "the end of the move clips, as if there is no transition"): the landing loop was told to go back to
       frame 0 at the very moment it was shown, so for a frame it showed wherever it had been paused before. Now B waits,
       paused and already on frame 0, from the start of the move; the last quarter of the orbit slows down softly (it ended at
       2x speed, still moving and motion-blurred); the side's place follows the clip's own progress, not a timer; and only
       once B's frame is on screen underneath does the orbit fade away over it. */
    if (B.vid) { if (!B.vid.getAttribute('src')) { B.vid.poster = heroPoster(B); B.vid.preload = 'auto'; B.vid.src = heroLoop(B); } primeVid(B.vid); try { B.vid.pause(); B.vid.currentTime = 0; } catch (e) {} }
    const want = trSrc(path[0], path[1]); let ci = HT.els.findIndex(e => e && e.getAttribute('src') === want);   // warmed ahead (heroWarm) when possible
    if (ci < 0) { ci = 0; trEl(0).src = want; } let cur = trEl(ci); cur.__keep = true; try { cur.currentTime = 0; } catch (e) {}
    A.node.appendChild(cur); cur.style.opacity = '0'; cur.muted = true; cur.playbackRate = rate;
    const started = await new Promise(res => { let done = false; const fin = v => { if (done) return; done = true; clearTimeout(t); cur.removeEventListener('playing', ok); res(v); }, ok = () => fin(true), t = setTimeout(() => fin(cur.readyState >= 3), 4000);
      cur.addEventListener('playing', ok); const p = cur.play(); if (p && p.catch) p.catch(() => fin(false)); });
    if (!started) { cur.pause(); cur.remove(); cur.__keep = false; HT.on = false; viewsEl.classList.remove('is-orbit'); return false; }
    await cur.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 170, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).finished;   // loop A -> the orbit's first frame (the same picture)
    if (A.vid) A.vid.pause();
    const SM = f => f * f * (3 - 2 * f);
    for (let k = 1; k <= steps; k++) {
      const to = path[k], last = k === steps; place(to, to.px);
      let nxt = null; if (!last) { nxt = trEl((ci + k) % 2); nxt.__keep = false; nxt.style.opacity = '0'; nxt.src = trSrc(to, path[k + 1]); try { nxt.load(); } catch (e) {} A.node.insertBefore(nxt, cur); primeVid(nxt); }
      const x0 = parseFloat(A.node.style.left) || 0, x1 = to.x; cur.playbackRate = rate;
      await new Promise(res => {
        const D = cur.duration || 4; let done = false;
        const fin = () => { if (done) return; done = true; clearTimeout(t); res(); }, t = setTimeout(fin, D / 0.55 * 1000 + 1500);
        cur.onended = fin;
        const tick = () => { if (done) return; const f = Math.min(1, cur.currentTime / D);
          A.node.style.left = (x0 + (x1 - x0) * SM(f)) + 'px';
          if (last) { const r = f < 0.7 ? rate : rate - (rate - 0.55) * Math.pow((f - 0.7) / 0.3, 1.5); if (Math.abs(cur.playbackRate - r) > 0.04) cur.playbackRate = r; }
          if (cur.ended || f >= 0.999) fin(); else nextFrame(tick); };
        cur.play().then(() => nextFrame(tick)).catch(fin);
      });
      A.node.style.left = x1 + 'px';
      if (nxt) { nxt.__keep = true; if (nxt.readyState < 2) await canPlay(nxt); try { nxt.currentTime = 0; } catch (e) {} A.node.appendChild(nxt); nxt.style.opacity = '1'; cur.remove(); cur.style.opacity = '0'; cur.__keep = false; cur = nxt; }
    }
    // land: B's loop, already on frame 0 (the orbit's last frame), is put under the orbit; once drawn, the orbit fades off it
    if (B.vid) {
      const seekDone = () => new Promise(r => { if (!B.vid.seeking && B.vid.readyState >= 2) return r(); const t = setTimeout(r, 1500), ok = () => { clearTimeout(t); r(); };
        B.vid.addEventListener('seeked', ok, { once: true }); B.vid.addEventListener('canplay', ok, { once: true }); });
      await seekDone(); if (B.vid.currentTime > 0.05) { try { B.vid.currentTime = 0; } catch (e) {} await seekDone(); }
    }
    A.node.style.zIndex = '3'; B.node.getAnimations().forEach(x => x.cancel()); B.node.style.opacity = ''; B.node.style.transform = ''; place(B, B.px); B.node.classList.add('is-on');
    await new Promise(r => nextFrame(() => nextFrame(r)));
    if (B.vid) B.vid.play().catch(() => {});
    await A.node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduce ? 0 : 220, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).finished;
    A.node.classList.remove('is-on'); A.node.getAnimations().forEach(x => x.cancel()); A.node.style.zIndex = ''; A.node.style.left = A.x + 'px';
    cur.remove(); cur.style.opacity = '0'; cur.__keep = false; HT.on = false; viewsEl.classList.remove('is-orbit');
    return true;
  }

  // 30 Nov (user: "let me go left or right as I like"): a press during a move is kept and played the moment it lands
  let turnQ = 0;
  /* 30 Nov (user: "the video moves with the mouse, never by itself; when I let go it rests on one of the four views"):
     dragging the tower scrubs the camera round the building. Position p runs round the ring of sides (view index; +1 =
     the next side in the forward orbits), every frame of the forward orbit between two sides is seekable (all-keyframe
     scrub files), the picture's place glides between the two sides' places. On release p eases to the nearest side
     (or on in the flick's direction) and that side's loop takes over on its first frame (= the orbit's last). */
  const SCR = { on: false, p: 0, d: 0, p0: 0, raf: 0, host: null, cv: null, lastX: 0, lastT: 0, vel: 0 };
  // 30 Nov (user: "still lagging"): no video seeking while dragging - every orbit is an image sequence (97 frames,
  // 1280 px, img/hero/seq1280/A_B/f###.jpg) fetched once, decoded off the main thread (createImageBitmap) around where
  // the camera is, and drawn straight onto a canvas: a frame appears the moment the hand moves. The shown position
  // follows the hand with a little easing so the motion reads fluid.
  // 1 Dec (user: "I cannot move the building with my thumb"): over a slow line the 97 separate frames of a side arrived in
  // ~16 s, so a drag showed nothing. Each side is now ONE file (img/hero/pack: 49 frames, 1280 px; pack/t: 960 px for
  // phones / iPads; [count][lengths][jpegs]) and the two sides next to the opening one load with the films, before the
  // curtain lifts - the building turns under the thumb from the first touch.
  const NF = 49, SEQ = [];
  const packUrl = k => { const n = V.length, a = V[k], b = V[(k + 1) % n]; return `img/hero/pack/${HERO[a.name]}_${HERO[b.name]}.bin`; };
  function seqGet(k, add) {
    if (!SEQ[k]) SEQ[k] = { blobs: new Array(NF).fill(null), bmps: new Map(), want: new Set(), loading: false, ready: null };
    const q = SEQ[k];
    if (!q.loading) { q.loading = true;
      q.ready = filmGrab(packUrl(k), undefined, add || (() => {})).then(b => b.arrayBuffer()).then(buf => {
        const dv = new DataView(buf), n = Math.min(NF, dv.getUint32(0, true)); let off = 4 + 4 * dv.getUint32(0, true);
        for (let i = 0; i < n; i++) { const len = dv.getUint32(4 + 4 * i, true); q.blobs[i] = new Blob([new Uint8Array(buf, off, len)], { type: 'image/jpeg' }); off += len; }
        [...q.want].forEach(i => seqDecode(k, i)); if (SCR.host) scrubKick();
      }).catch(() => { q.loading = false; }); }
    return q;
  }
  function seqDecode(k, i) {
    const q = SEQ[k]; if (!q || q.bmps.has(i) || !q.blobs[i]) { if (q) q.want.add(i); return; }
    q.bmps.set(i, null); q.want.delete(i);
    createImageBitmap(q.blobs[i]).then(bm => { q.bmps.set(i, bm); seqTrim(k, i); if (SCR.host) scrubKick(); }).catch(() => q.bmps.delete(i));
  }
  // 1 Dec (user: "the phone must feel like holding the building too"): one budget of decoded frames across all four
  // sequences - 56 on desktop, 22 on touch devices (phones / iPads keep memory for the films and panoramas); the frames
  // farthest from where the camera is go first
  const SEQ_MAX = COARSE ? 22 : 56;
  function seqTrim(k, i) {
    let tot = 0; SEQ.forEach(q => { if (q) tot += q.bmps.size; }); if (tot <= SEQ_MAX) return;
    const far = []; SEQ.forEach((q, kk) => { if (q) for (const [j, b] of q.bmps) if (b) far.push([kk === k ? Math.abs(j - i) : 1000 + j, kk, j]); });
    far.sort((a, b) => b[0] - a[0]); for (const [, kk, j] of far) { if (tot <= SEQ_MAX - 4) break; const q = SEQ[kk], b = q.bmps.get(j); if (b) b.close(); q.bmps.delete(j); tot--; }
  }
  /* 1 Dec (user: "move the building left and right with the 8 videos themselves"): the drag no longer shows still
     frames - it scrubs the real forward orbit video (the same file as the arrows, already in memory as a blob, re-encoded
     with a keyframe every 4 frames so any frame is a few decodes away). One seek at a time, always to where the hand is
     now; the next side's clip takes over only once its frame is drawn. */
  const SV = [];
  function scrubVid(k) {
    if (!SV[k]) { const vd = document.createElement('video'); vd.className = 'orbit scrubv'; vd.muted = true; vd.playsInline = true; vd.setAttribute('playsinline', ''); vd.setAttribute('muted', '');
      vd.preload = 'auto'; vd.disablePictureInPicture = true; vd.setAttribute('aria-hidden', 'true'); vd.style.opacity = '0';
      vd.addEventListener('seeked', () => { vd.__ready = true;
        if (SCR.host && SCR.vk === k) {                                // 1 Dec (user: "the building moves first, then the picture flips"): the
          const n = V.length, a = V[k], b = V[(k + 1) % n], fs = Math.min(1, vd.currentTime / (vd.duration || 4.04));   // picture's place follows the
          place(a, a.px); place(b, b.px); SCR.host.node.style.left = (a.x + (b.x - a.x) * fs) + 'px';                     // frame now on screen, never the hand
          if (!SCR.playing) { if (!SCR.shown) { SCR.shown = true; vd.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' }); }
            vd.style.opacity = '1'; SV.forEach((o, j) => { if (o && j !== k) o.style.opacity = '0'; }); }
          scrubSeek(); } });
      vd.addEventListener('loadedmetadata', () => { if (!vd.__ready && !vd.seeking) { try { vd.currentTime = 0.001; } catch (e) {} } });   // decode frame 0 now, before any touch
      SV[k] = vd; }
    const vd = SV[k], n = V.length, src = trSrc(V[k], V[(k + 1) % n]);
    if (vd.getAttribute('src') !== src) { vd.src = src; vd.__ready = false; vd.__primedSrc = null; try { vd.load(); } catch (e) {} }
    if (!vd.isConnected) orbitHold().appendChild(vd);
    return vd;
  }
  function scrubSeek() {
    const vd = SV[SCR.vk]; if (!vd || vd.seeking || SCR.vt == null || vd.readyState < 1) return;
    const D = vd.duration || 4.04; let t = Math.min(D - 0.02, Math.max(0, SCR.vt * D));
    if (!vd.__ready || !SCR.shown || Math.abs(vd.currentTime - t) > 0.015 || vd.style.opacity !== '1') { if (Math.abs(vd.currentTime - t) < 0.001) t += 0.001; try { vd.currentTime = t; } catch (e) {} }
  }
  /* 1 Dec, later (user: "it glitches while moving; the web must be different from touch; I want the 3D experience we had"):
     MOUSE = the frame packs again (img/hero/pack, 49 frames per quarter-orbit, decoded ahead into bitmaps): a frame is drawn
     in the same instant as the picture's place, so nothing waits on a video seek and nothing can glitch.
     TOUCH = a swipe plays the real turn video to the next side (heroTurn), like the arrows. */
  /* 1 Dec, evening (user: "the videos move with the finger and the mouse: while I HOLD it follows me, when I let go it
     turns by itself - the same on touch screens - a 3D experience"):
     HOLD  = the real forward turn video is scrubbed under the hand (one seek at a time, always to where the hand is now;
             the picture itself never slides - all four sides share one place on screen);
     LET GO = the video PLAYS on to finish the turn in the way the hand was going (backwards = the reverse clip from the
             mirrored frame), slowing softly at the end, then the side's live loop takes over on frame 0. */
  function scrubWarm() { if (heroOn() && !reduce) { const n = V.length; [S.view, (S.view + n - 1) % n, (S.view + 1) % n, (S.view + 2) % n].forEach(k => primeVid(scrubVid(k))); } }
  const nextFrame = cb => { let done = false; const f = () => { if (done) return; done = true; cb(performance.now()); }; requestAnimationFrame(f); setTimeout(f, 40); };
  const scrubKick = () => { if (SCR.raf) return; SCR.raf = 1; nextFrame(scrubDraw); };
  function scrubDraw() {
    SCR.raf = 0; if (!SCR.host || SCR.playing) return;
    SCR.d += (SCR.p - SCR.d) * 0.5;                                   // the shown position glides after the hand
    const n = V.length, p = ((SCR.d % n) + n) % n; let k = Math.floor(p) % n, f = p - Math.floor(p);
    if (SCR.vk != null && k !== SCR.vk) {                              // 1 Dec (user: "flickering while I hold"): a hand resting on a side's seam
      if (k === (SCR.vk + 1) % n && f < 0.05) { k = SCR.vk; f = 1; }   // trembled between the clip ending there and the clip starting there;
      else if (k === (SCR.vk + n - 1) % n && f > 0.95) { k = SCR.vk; f = 0; }   // the current clip now holds its end frame instead
    }
    const vd = scrubVid(k); vd.__keep = true; if (vd.parentNode !== SCR.host.node) SCR.host.node.appendChild(vd);
    SCR.vk = k; SCR.vt = f; scrubSeek();                               // the clip appears in its 'seeked' handler, on the hand's frame
    if (Math.abs(SCR.p - SCR.d) > 0.0015) scrubKick();
  }
  function scrubStart(x) {
    if (SCR.on || S.turning || S.busy || !heroOn() || reduce) return false;
    scrubWarm(); SCR.on = true; HT.on = true; S.turning = true; SCR.playing = false; setHover(null); tip.hidden = true;
    SCR.host = V[S.view]; SCR.p0 = SCR.p = SCR.d = S.view; SCR.lastX = x; SCR.lastT = performance.now(); SCR.vel = 0; SCR.vk = null; SCR.vt = null; SCR.shown = false;
    SV.forEach(o => { if (o) { o.getAnimations().forEach(a => a.cancel()); o.style.opacity = '0'; } });   // no clip shows a frame left from an earlier turn
    SCR.host.ctx.clearRect(0, 0, SCR.host.w, SCR.host.h); viewsEl.classList.add('is-orbit', 'is-scrub');
    if (SCR.host.vid) SCR.host.vid.pause();
    return true;
  }
  function scrubMove(dx, x) {
    if (!SCR.on || SCR.playing) return; const W = root.clientWidth, span = W * (small() ? 0.8 : 0.55);
    SCR.p = SCR.p0 + dx / span;                                         // grab the building like a 3D model - the facade follows the hand
    const now = performance.now(), dt = Math.max(1, now - SCR.lastT); SCR.vel = 0.75 * SCR.vel + 0.25 * ((x - SCR.lastX) / span) / dt * 1000; SCR.lastX = x; SCR.lastT = now;
    scrubKick();
  }
  let RV = null;
  function playTo(clip, rate) {                                       // play a clip to its end, slowing softly over the last 30 %
    return new Promise(res => { let done = false; const D = clip.duration || 4.04;
      const fin = () => { if (done) return; done = true; clearTimeout(t); res(); }, t = setTimeout(fin, D / 0.5 * 1000 + 1500);
      clip.onended = fin; clip.playbackRate = rate;
      const tick = () => { if (done) return; const g = clip.currentTime / D, r = g < 0.7 ? rate : rate - (rate - 0.6) * Math.pow((g - 0.7) / 0.3, 1.5);
        if (Math.abs(clip.playbackRate - r) > 0.04) clip.playbackRate = r; if (clip.ended || g >= 0.999) fin(); else nextFrame(tick); };
      const pr = clip.play(); if (pr && pr.then) pr.then(() => nextFrame(tick)).catch(fin); else nextFrame(tick); });
  }
  async function scrubEnd() {
    if (!SCR.on || SCR.playing) return; const n = V.length;
    const p = SCR.p, k0 = Math.floor(p), f = p - k0, k = ((k0 % n) + n) % n;
    const fwd = Math.abs(SCR.vel) > 0.15 ? SCR.vel > 0 : f >= 0.5;   // let go while moving = carry on that way; still = the nearer side
    const A = SCR.host, i = fwd ? (k + 1) % n : k, B = V[i]; SCR.playing = true; SCR.d = SCR.p;
    if (B.vid) { if (!B.vid.getAttribute('src')) { B.vid.poster = heroPoster(B); B.vid.preload = 'auto'; B.vid.src = heroLoop(B); } primeVid(B.vid); try { B.vid.pause(); B.vid.currentTime = 0; } catch (e) {} }
    const vd = scrubVid(k); vd.__keep = true; if (vd.parentNode !== A.node) A.node.appendChild(vd);
    const Dv = vd.duration || 4.04; SCR.vt = f; await seek0(vd);
    if (Math.abs(vd.currentTime - f * Dv) > 0.03) { try { vd.currentTime = Math.min(Dv - 0.02, f * Dv); } catch (e) {} await seek0(vd); }
    vd.style.opacity = '1'; SV.forEach(o => { if (o && o !== vd) o.style.opacity = '0'; });
    const remain = fwd ? 1 - f : f, rate = 1.3 + 1.2 * Math.min(1, Math.abs(SCR.vel));   // a flick lands quicker
    if (!reduce && !document.hidden && remain > 0.02) {
      if (fwd) await playTo(vd, rate);
      else {
        if (!RV) { RV = document.createElement('video'); RV.className = 'orbit'; RV.muted = true; RV.playsInline = true; RV.setAttribute('playsinline', ''); RV.setAttribute('muted', ''); RV.preload = 'auto'; RV.disablePictureInPicture = true; RV.setAttribute('aria-hidden', 'true'); }
        const src = trSrc(V[(k + 1) % n], V[k]); RV.__keep = true; if (RV.getAttribute('src') !== src) { RV.src = src; try { RV.load(); } catch (e) {} }
        RV.style.opacity = '0'; A.node.appendChild(RV);
        const ok = await new Promise(r => { const go = () => { try { RV.currentTime = (RV.duration || 4.04) * (1 - f); } catch (e) {} seek0(RV).then(() => r(true)); };
          if (RV.readyState >= 1) go(); else { const t = setTimeout(() => r(false), 1200); RV.addEventListener('loadedmetadata', () => { clearTimeout(t); go(); }, { once: true }); } });
        if (ok) { RV.style.opacity = '1'; await new Promise(r => nextFrame(() => nextFrame(r))); vd.style.opacity = '0'; await playTo(RV, rate); }
        else { const t0 = performance.now(), ms = 520; await new Promise(res => { const st = now => { const t = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - t, 3); SCR.vt = f * (1 - e); scrubSeek(); t < 1 ? nextFrame(st) : res(); }; nextFrame(st); }); SCR.vt = 0; await seek0(vd); }
      }
    }
    // land: B's loop, already on frame 0 (= the clip's last frame), goes under the clip; once drawn, the clip fades off it
    try { await loadView(B); } catch (e) {}
    if (B.vid) await seek0(B.vid);
    A.node.style.zIndex = '3'; B.node.getAnimations().forEach(x => x.cancel()); place(B, B.px); B.node.style.left = B.x + 'px'; B.node.classList.add('is-on');
    await new Promise(r => nextFrame(() => nextFrame(r)));
    if (B.vid) B.vid.play().catch(() => {});
    const fades = A !== B ? [A.node] : [vd, RV].filter(o => o && o.isConnected && o.style.opacity === '1');
    if (!reduce && !document.hidden) await Promise.all(fades.map(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).finished));
    if (A !== B) { A.node.classList.remove('is-on'); A.node.getAnimations().forEach(x => x.cancel()); place(A, A.px); A.node.style.left = A.x + 'px'; }
    A.node.style.zIndex = '';
    [...SV, RV].forEach(o => { if (!o) return; o.getAnimations().forEach(x => x.cancel()); try { o.pause(); } catch (e) {} o.style.opacity = '0'; o.__keep = false; orbitHold().appendChild(o); });
    SCR.vk = null; SCR.host = null; SCR.playing = false;
    const dir = i === S.view ? 0 : (((i - S.view) % n + n) % n === 1 ? 1 : -1); S.view = i; if (dir) updateRotor(dir);
    SCR.on = false; HT.on = false; S.turning = false; viewsEl.classList.remove('is-orbit', 'is-scrub'); paint(); heroSync();
  }
  async function goView(i, dir = 1) {
    const n = V.length; i = ((i % n) + n) % n;
    if (S.turning && heroOn() && !S.busy && Math.abs(((i - S.view) % n + n) % n) !== 0) { turnQ = dir; return; }
    if (i === S.view || S.turning || S.busy) return;
    S.turning = true; setHover(null);
    const a = V[S.view], b = V[i];
    if (heroOn() && !reduce) {                                       // 30 Nov: the real orbit, the short way round (or the asked way for one step)
      const f = ((i - S.view) % n + n) % n, d = f === 1 ? 1 : f === n - 1 ? -1 : (f <= n / 2 ? 1 : -1), path = [a];
      for (let k = S.view; k !== i;) { k = ((k + d) % n + n) % n; path.push(V[k]); }
      const lvB = loadView(b).catch(() => {});                       // 1 Dec: no wait before the move - the map loads during it
      S.view = i; updateRotor(d);
      let ok = false; try { ok = await heroTurn(path); } catch (e) { console.warn('[rabdan] orbit', e); }
      await lvB;
      if (ok) { S.turning = false; paint(); heroSync(); if (turnQ) { const q = turnQ; turnQ = 0; goView(S.view + q, q); } return; }
      S.view = path[0].i; HT.on = false;                             // the clip could not play (weak line): the old soft whip below
    }
    try { await loadView(b); } catch (e) { console.warn('[rabdan] side not loaded', b.name, e); S.turning = false; return; }   // never leave the tower stuck "turning"
    b.node.classList.add('is-on');
    S.view = i; updateRotor(dir); paint();
    if (!reduce) {
      // a soft whip: the old side slides off and blurs out while the new side arrives from the other way and sharpens
      // phones: no blur (a blurred 3840 px layer drops frames), the slide and the fade carry the move
      const o = { duration: 750, easing: 'cubic-bezier(.55, 0, .15, 1)' }, k = 6 * dir, bl = small() ? 0 : 8;
      const f = px => bl ? { filter: `blur(${px}px)` } : {};
      a.node.animate([{ opacity: 1, transform: 'translateX(0) scale(1)', ...f(0) }, { opacity: 0, transform: `translateX(${-k}%) scale(1.04)`, ...f(bl) }], o);
      await b.node.animate([{ opacity: 0, transform: `translateX(${k}%) scale(1.04)`, ...f(bl) }, { opacity: 1, transform: 'translateX(0) scale(1)', ...f(0) }], o).finished;
    }
    a.node.classList.remove('is-on'); a.ctx.clearRect(0, 0, a.w, a.h);
    S.turning = false; heroSync();
  }
  function updateRotor(dir = 0) {
    const lab = $('#rotLabel'); lab.textContent = V[S.view].label;
    if (dir && !reduce) lab.animate([{ opacity: 0, transform: `translateX(${dir * 18}px)`, letterSpacing: '.5em' }, { opacity: 1, transform: 'none', letterSpacing: '.3em' }], { duration: 650, easing: E_OUT });
    [...$('#rotDots').children].forEach((d, i) => d.classList.toggle('is-on', i === S.view));
  }

  /* ───────── floor models: one cutaway per level, apartments tinted by type, light dividers, glow on hover ───────── */
  const TYPE_RGB = { studio: [241, 227, 207], br1: [217, 168, 106], br2: [143, 174, 134], br3: [196, 112, 63] };
  const FL = { lv: null, d: null, ids: null, w: 1, h: 1, ready: null, box: { x: 0, y: 0, w: 1, h: 1 } };
  const PZ = { s: 1, x: 0, y: 0 };                    // 28 Nov: pinch / double-tap zoom of the plan on touch screens
  const pzApply = () => { fpic.style.transformOrigin = '0 0'; fpic.style.transform = PZ.s > 1.001 ? `translate(${PZ.x.toFixed(1)}px, ${PZ.y.toFixed(1)}px) scale(${PZ.s.toFixed(3)})` : ''; };
  const pzClamp = () => { if (PZ.s <= 1.001) { PZ.s = 1; PZ.x = PZ.y = 0; return; } const w = FL.box.w, h = FL.box.h;
    PZ.x = clamp(PZ.x, -w * (PZ.s - 1) - w * 0.25, w * 0.25); PZ.y = clamp(PZ.y, -h * (PZ.s - 1) - h * 0.25, h * 0.25); };
  const pzReset = () => { PZ.s = 1; PZ.x = PZ.y = 0; pzApply(); };
  const fpic = $('#floorPic'), fimg = $('#floorImg'), ftint = $('#floorTint'), fhl = $('#floorHl'), flines = $('#floorLines'), fdim = $('#floorDim'), fnums = $('#floorNums');
  function floorLayout() {
    const W = root.clientWidth, H = root.clientHeight, sm = small();
    const panel = $('#panel').getBoundingClientRect(), r0 = root.getBoundingClientRect();
    const short = !sm && H < 500;                    // phones on their side: use the height right up to the bar
    const free = sm ? W : Math.max(W * 0.5, panel.left - r0.left - 24), top = sm ? 56 : short ? 44 : 70, bottom = sm ? panel.top - r0.top - 8 : H - (short ? 12 : 40);
    // fit the homes themselves (the union of this level's apartment boxes), not the picture's empty paper
    let bx0 = FL.w, by0 = FL.h, bx1 = 0, by1 = 0;
    for (const k in (FL.d && FL.d.units) || {}) { const b = FL.d.units[k].box, u = S.by[k]; if (!b || !u || u.floor !== FL.lv) continue;
      bx0 = Math.min(bx0, b[0]); by0 = Math.min(by0, b[1]); bx1 = Math.max(bx1, b[2]); by1 = Math.max(by1, b[3]); }
    if (FL.lv === 'off' && curOffPlan() && curOffPlan().box) [bx0, by0, bx1, by1] = curOffPlan().box;   // the office floor itself (level 3 has its own plate)
    if (bx1 <= bx0) { bx0 = 0; by0 = 0; bx1 = FL.w; by1 = FL.h; }
    const m = sm ? 14 : short ? 14 : 36, bw = (bx1 - bx0) * 1.06, bh = (by1 - by0) * 1.06;
    const s = Math.min((free - 2 * m) / bw, (bottom - top - 2 * m) / bh, sm ? 9 : (short ? 2.6 : 1.6) * Math.min((free - 24) / FL.w, (bottom - top) / FL.h));
    const w = FL.w * s, h = FL.h * s, x = free / 2 - (bx0 + bx1) / 2 * s, y = (top + bottom) / 2 - (by0 + by1) / 2 * s;
    Object.assign(FL.box, { x, y, w, h }); Object.assign(fpic.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); if (PZ.s !== 1) pzReset();
  }
  // a level change never keeps the old level's hover: the tooltip, the lit home and the ring all reset
  function clearPlanHover() { S.fhover = null; S.hover = null; tip.hidden = true; fpic.classList.remove('is-over'); cursorHot(false); if (FL.ids) floorPaint(); }
  // 28 Nov: pictures asked for ahead (hovered level, neighbour levels, hovered home's colour plan), so nothing pops in on arrival
  const PRE = new Set();
  const prefetch = src => { if (!src || PRE.has(src)) return; PRE.add(src); const i = new Image(); i.decoding = 'async'; i.src = src; if (i.decode) i.decode().catch(() => {}); };   // decoded ahead too, so its first frame on screen costs nothing
  const prefetchFloor = lv => { const d = (S.data.floors || {})[lv]; if (d) { prefetch(d.img_src); prefetch(d.ids_src); } };
  // a slow picture (weak line) shows a fine moving hairline at the top after a short beat, so a click never feels dead
  let fetchN = 0;
  function fetching(pr) {
    let done = false, counted = false; const t = setTimeout(() => { if (!done) { counted = true; fetchN++; root.classList.add('is-fetching'); } }, 220);
    const end = () => { if (done) return; done = true; clearTimeout(t); if (counted && --fetchN <= 0) { fetchN = 0; root.classList.remove('is-fetching'); } };
    Promise.resolve(pr).then(end, end); return pr;
  }
  async function loadFloor(lv) {
    if (lv !== FL.lv) clearPlanHover();
    const d = (S.data.floors || {})[lv]; $('#floorNote').hidden = !!d;
    if (!d) { FL.lv = lv; FL.d = null; FL.ids = null; fpic.style.visibility = 'hidden'; return; }
    if (FL.lv === lv && FL.ids) return;
    FL.lv = lv; FL.d = d; FL.w = d.w; FL.h = d.h; FL.ids = null;                 // never paint or cache masks from the previous level's map
    const pic = new Image(); pic.decoding = 'async'; pic.src = d.img_src; fetching(pic.decode().catch(() => {}));
    const idImg = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = d.ids_src; });
    if (!idImg) { if (FL.lv === lv) FL.lv = null; console.warn('[rabdan] plan map not loaded', d.ids_src); return; }   // a failed map never locks the site; the next visit tries again
    const c = document.createElement('canvas'); c.width = d.w; c.height = d.h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false; g.drawImage(idImg, 0, 0, d.w, d.h);
    const px = g.getImageData(0, 0, d.w, d.h).data, ids = new Uint16Array(d.w * d.h);
    for (let i = 0, j = 0; i < ids.length; i++, j += 4) ids[i] = (px[j] >> 4) | ((px[j + 1] >> 4) << 4) | ((px[j + 2] >> 4) << 8);
    await pic.decode().catch(() => {});
    if (FL.lv !== lv) return;
    FL.ids = ids; ftint.width = fhl.width = flines.width = fdim.width = fnums.width = d.w; ftint.height = fhl.height = flines.height = fdim.height = fnums.height = d.h; FL.all = null;
    // 28 Nov: a level change moves like a lift: going up, the old plate sinks away and the new one comes down into place (and the reverse)
    const dirn = typeof FL.prev === 'number' && typeof lv === 'number' ? Math.sign(lv - FL.prev) : 0; FL.prev = lv;
    if (!reduce && fimg.src) await fpic.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${dirn * 26}px) scale(.99)` }], { duration: 280, easing: E_IN }).finished;
    fimg.src = pic.src; fpic.style.visibility = 'visible'; floorLayout(); floorTint(); floorPaint();
    if (!reduce) fpic.animate([{ opacity: 0, transform: `translateY(${dirn ? -dirn * 30 : 14}px) scale(.985)` }, { opacity: 1, transform: 'none' }], { duration: 760, easing: E_OUT });
    if (typeof lv === 'number') [lv - 1, lv + 1].forEach(prefetchFloor);                            // the next press of + or − is instant
  }
  function floorTint() {                           // apartments in their type colour, a fine light outline around every apartment
    if (!FL.ids) return;
    const { w, h } = FL.d, ids = FL.ids, g = ftint.getContext('2d'), im = g.createImageData(w, h), d = im.data;
    const gl = flines.getContext('2d'), iml = gl.createImageData(w, h), dl = iml.data;
    const ga = document.createElement('canvas'); ga.width = w; ga.height = h; const gac = ga.getContext('2d'), ima = gac.createImageData(w, h), da = ima.data;
    const col = new Array(S.data.order.length + 1).fill(null);
    S.data.order.forEach((no, i) => { const u = S.by[no]; if (u && u.floor === FL.lv) col[i + 1] = matches(u) ? TYPE_RGB[u.type] : null; });
    for (let y = 2; y < h - 2; y++) for (let x = 2, k = y * w + 2; x < w - 2; x++, k++) {
      const id = ids[k], j = k * 4; if (!id) continue;
      da[j] = 246; da[j + 1] = 240; da[j + 2] = 232; da[j + 3] = 255;
      if (col[id]) { const c = col[id]; d[j] = c[0]; d[j + 1] = c[1]; d[j + 2] = c[2]; d[j + 3] = 255; }
    }
    g.putImageData(im, 0, 0); gl.putImageData(iml, 0, 0); gac.putImageData(ima, 0, 0); FL.all = ga;
    floorNums();
  }
  // every home's number on the plan as a small cream label (Optima, letter-spaced); the hovered / chosen home's label turns dark
  function floorNums(hv) {
    if (!FL.d || !FL.ids) return;
    const { w, h } = FL.d, gn = fnums.getContext('2d'); gn.clearRect(0, 0, w, h);
    const sc = FL.box.w / w || 0.4, fs = Math.round(clamp(11.5 / sc, 15, 40));
    gn.font = `${fs}px ${getComputedStyle(document.body).fontFamily}`; gn.textAlign = 'center'; gn.textBaseline = 'middle';
    if ('letterSpacing' in gn) gn.letterSpacing = (fs * 0.12).toFixed(1) + 'px';
    const ph = fs * 1.75, rr = ph / 2;
    const offs = FL.lv === 'off' ? (((curOffPlan() || {}).zones) || []) : null;   // 28 Nov: the offices carry their numbers on the plan too (01 to 06), like the homes
    for (const k in FL.d.units) { const info = FL.d.units[k], z = offs && offs.find(q => q.key === k), u = z ? { floor: 'off', type: 'office' } : S.by[k]; if (!u || u.floor !== FL.lv || !info.c) continue;
      const bw = info.box ? (info.box[2] - info.box[0]) : 999; if (bw < fs * 2.4) continue;
      const x = info.c[0] * w, y = info.c[1] * h, on = z ? true : matches(u), hot = k === hv || k === S.unit, lab = z ? pad2(z.id) : k;
      const tw = gn.measureText(lab).width + fs * 1.15;
      gn.globalAlpha = on || hot ? 1 : 0.4;
      gn.shadowColor = 'rgba(40, 24, 12, .22)'; gn.shadowBlur = fs * 0.6; gn.shadowOffsetY = fs * 0.12;
      gn.beginPath(); gn.roundRect ? gn.roundRect(x - tw / 2, y - ph / 2, tw, ph, rr) : gn.rect(x - tw / 2, y - ph / 2, tw, ph);
      gn.fillStyle = hot ? '#1A0F0A' : 'rgba(255, 250, 244, .9)'; gn.fill();
      gn.shadowColor = 'transparent'; gn.shadowBlur = 0; gn.shadowOffsetY = 0;
      if (!hot) { gn.lineWidth = Math.max(1, fs * 0.05); gn.strokeStyle = 'rgba(26, 15, 10, .14)'; gn.stroke(); }
      gn.fillStyle = hot ? '#FFF2E6' : '#1A0F0A'; gn.fillText(lab, x, y + fs * 0.04); }
    gn.globalAlpha = 1; if ('letterSpacing' in gn) gn.letterSpacing = '0px';
  }
  const fmasks = new Map();
  function floorMask(unit) {
    const key = FL.lv + ':' + unit + ':' + (FL.d && FL.d.ids_src); let m = fmasks.get(key); if (m) return m;
    const info = FL.d && FL.d.units[unit]; if (!info) return null;
    const [x0, y0, x1, y1] = info.box, bw = x1 - x0 + 1, bh = y1 - y0 + 1, id = info.id, w = FL.d.w;
    m = document.createElement('canvas'); m.width = bw; m.height = bh;
    const g = m.getContext('2d'), im = g.createImageData(bw, bh), d = im.data;
    const ids = FL.ids, H_ = FL.d.h, inU = k => ids[k] === id;
    for (let y = 0; y < bh; y++) for (let x = 0, k = (y0 + y) * w + x0, j = y * bw * 4; x < bw; x++, k++, j += 4) {
      if (!inU(k)) continue;
      const gy = y0 + y, gx = x0 + x;
      // v3 (30 Nov): the same gilded frame as on the tower - a 2 px bronze-gold edge, a fine light line inside, a quiet
      // champagne veil (the furniture stays crisp; the old amber wash covered half of it)
      const ed = r => gx < r || gy < r || gx > w - 1 - r || gy > H_ - 1 - r || !inU(k - r) || !inU(k + r) || !inU(k - r * w) || !inU(k + r * w);
      if (ed(2)) { d[j] = 190; d[j + 1] = 140; d[j + 2] = 80; d[j + 3] = 255; }
      else if (ed(3)) { d[j] = 255; d[j + 1] = 246; d[j + 2] = 230; d[j + 3] = 200; }
      else { const t = y / bh; d[j] = 255; d[j + 1] = 232; d[j + 2] = 192; d[j + 3] = Math.round(84 - 28 * t); }
    }
    g.putImageData(im, 0, 0); fmasks.set(key, m); return m;
  }
  function floorPaint() {
    const g = fhl.getContext('2d'); g.clearRect(0, 0, fhl.width, fhl.height); if (!FL.ids) return;
    const gd = fdim.getContext('2d'); gd.clearRect(0, 0, fdim.width, fdim.height);
    const draw = (ctx, unit, a, op) => { const m = floorMask(unit); if (!m) return; ctx.globalAlpha = a; ctx.globalCompositeOperation = op || 'source-over'; ctx.drawImage(m, FL.d.units[unit].box[0], FL.d.units[unit].box[1]); ctx.globalCompositeOperation = 'source-over'; };
    const hv = S.fhover || S.hover, sel = FL.lv === 'off' ? S.ozone : S.unit, on = [sel, hv].filter(u => u && FL.d.units[u]);
    // the other apartments stay exactly as they are: only the hovered / chosen home (or office) lights up
    if (sel && FL.d.units[sel]) draw(g, sel, 1);
    if (hv && hv !== sel && FL.d.units[hv]) draw(g, hv, 0.85);
    g.globalAlpha = 1; floorNums(hv);
  }
  function floorUnitAt(cx, cy) {
    if (!FL.ids) return null; const r = fpic.getBoundingClientRect();
    const u = (cx - r.left) / r.width, v = (cy - r.top) / r.height; if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
    const id = FL.ids[Math.floor(v * FL.d.h) * FL.d.w + Math.floor(u * FL.d.w)];
    if (FL.lv === 'off') return id ? (Object.keys(FL.d.units || {}).find(k => FL.d.units[k].id === id) || null) : null;   // the six offices of the office plan
    const no = id ? S.data.order[id - 1] : null;                                     // the ID pictures carry stray pixels of other levels: ignore them
    return no && S.by[no] && S.by[no].floor === FL.lv ? no : null;
  }
  function setBrowse(m) {
    if (S.browse === m && root.dataset.browse === m) return; S.browse = m; root.dataset.browse = m; setHover(null); S.hfloor = null;
    [...document.querySelectorAll('.mode')].forEach(b => b.classList.toggle('is-on', b.dataset.m === m));
    if (S.stage === 'plan') hist.back(leavePlan); else { paint(); renderBrowse(); }   // leaving the plan uses its own history step, so the next Back is not a dead press
    if (m === 'floor') loadFloor(S.level);              // warm the plan so the dive is instant
    syncPaper();
  }
  // by floor: a whole level lit on the tower; a click dives into that level's plan
  async function enterPlan(lv, px, py) {
    if (S.busy) return; S.busy = true; setHover(null); tip.hidden = true;
    S.level = lv; S.hfloor = lv; paint();
    const ready = loadFloor(lv);
    viewsEl.style.transformOrigin = `${px}px ${py}px`; setSheet(false);
    const nRes = S.units.filter(u => u.floor === lv).length;
    await Promise.race([ready.catch(() => {}), wait(reduce ? 0 : 180)]);
    chapter(`Residences · ${nRes} homes`, `Level ${pad2(lv)}`, 'dark');           // as the paper arrives
    S.stage = 'plan'; root.dataset.stage = 'plan'; $('#floorStage').setAttribute('aria-hidden', 'false');
    requestAnimationFrame(floorLayout); renderBrowse(); syncPaper(); hist.push(); notify();
    ready.then(() => floorPaint(), () => {}); await wait(reduce ? 0 : 450); S.busy = false;
  }
  function leavePlan() {
    S.ozone = null; S.stage = 'tower'; root.dataset.stage = 'tower'; $('#floorStage').setAttribute('aria-hidden', 'true');
    S.fhover = null; S.hfloor = null; paint(); renderBrowse(); syncPaper(); notify();
  }

  /* ───────── apartment model: the chosen home as a paper cutaway; the tower / floor dives towards it ───────── */
  const ustage = $('#unitStage'), upic = $('#unitPic'), uimgs = [$('#unitImgA'), $('#unitImgB')];
  const UM = { shown: null, flip: 0, box: { x: 0, y: 0, w: 1, h: 1 }, tok: 0 };
  const modelOf = unit => (unit && (S.data.unit_models || {})[unit]) || null;
  const CPMAP = {
    studio: { STUDIO: ['living', 'studio'], KITCHEN: ['kitchen'], BATH: ['bath'], BALCONY: ['balcony'], TERRACE: ['balcony'] },
    br1: { 'LIVING / DINING': ['living'], KITCHEN: ['dining'], BEDROOM: ['bedroom', 'bed1'], BATH: ['bath'], BALCONY: ['balcony'], TERRACE: ['balcony'] },
    br2: { 'LIVING / DINING': ['living'], KITCHEN: ['dining'], 'MASTER BEDROOM': ['bedroom1', 'bed1'], BEDROOM: ['bedroom2', 'bed2'], BATH: ['bath'], BALCONY: ['balcony'], TERRACE: ['balcony'] },
    br3: { 'LIVING / DINING': ['living'], DINING: ['dining'], 'SHOW KITCHEN': ['kitchen'], KITCHEN: ['kitchen'], 'MASTER BEDROOM': ['master'], 'M.BATH': ['master_bath'], BEDROOM: ['bedroom2', 'bedroom3'], BALCONY: ['balcony'] } };
  function cpRooms(u) {
    const c = cpOf(u.unit); if (!c) return [];
    const T = typeOf(u), M = CPMAP[u.type] || {}, used = new Set(), jac = c.rooms.find(r => r.k === 'JACUZZI');
    const near = r => jac && /BALCONY|TERRACE/.test(r.k) ? Math.hypot(r.x - jac.x, r.y - jac.y) : 9;
    const order = c.rooms.map((r, i) => [r, i]).sort((a, b) => near(a[0]) - near(b[0]) || a[1] - b[1]);
    const out = c.rooms.map(r => ({ ...r, scene: -1 }));
    order.forEach(([r, i]) => { const ids = r.s ? [r.s] : (M[r.k] || []); const k = T.scenes.findIndex(s => ids.includes(s.id) && !used.has(s.id)); if (k >= 0) { used.add(T.scenes[k].id); out[i].scene = k; } });
    return out;
  }
  const cpSrc = c => (LITE || small() || phone()) ? c.small : c.src;
  const m2 = d => d ? `${d[0].toFixed(2)} \u00d7 ${d[1].toFixed(2)} m` : '';
  function cpSpotsRender(u) {
    const box = $('#cpSpots'); box.textContent = ''; if (!u || !cpOf(u.unit)) return;
    const rs = cpRooms(u), T = typeOf(u), twice = k => rs.filter(q => q.k === k).length > 1;
    rs.forEach((r, k) => {
      if (r.scene < 0) return;
      if (twice(r.k)) r = { ...r, n: T.scenes[r.scene].name };          // two rooms with the same name on the sheet: use the room's own name (Bedroom two)
      const b = el('button', 'cp-spot'); b.type = 'button'; b.style.left = (r.x * 100) + '%'; b.style.top = (r.y * 100) + '%'; b.style.setProperty('--i', box.children.length);
      b.setAttribute('aria-label', `Step inside: ${r.n}`);
      const lab = el('span', 'cp-lbl'); lab.append(el('b', '', r.n)); if (r.d) lab.append(el('em', '', m2(r.d))); lab.append(el('i', '', 'Step inside \u2192'));
      b.append(el('i', 'cp-dot'), lab);
      b.addEventListener('click', e => { e.stopPropagation(); enter(r.scene); });
      b.addEventListener('pointerenter', () => cursorHot(true)); b.addEventListener('pointerleave', () => cursorHot(false));
      box.appendChild(b);
    });
  }
  const planOn = () => root.dataset.plan === '1';
  function syncPaper() { root.dataset.paper = S.mode === 'tower' && (S.stage === 'plan' || planOn()) ? '1' : '0'; }
  function unitLayout() {
    const W = root.clientWidth, H = root.clientHeight, sm = small();
    const panel = $('#panel').getBoundingClientRect(), r0 = root.getBoundingClientRect();
    const free = sm ? W : Math.max(W * 0.5, panel.left - r0.left - 24), top = sm ? 56 : 72, bottom = sm ? panel.top - r0.top : H - 28;
    let x, y, w, h;
    if (UM.cp) {                                   // the consultant's sheet: whole, at its own proportions, with air around it
      const ar = UM.cp.w / UM.cp.h, gx = sm ? 26 : Math.max(72, free * 0.08), t = sm ? top + 46 : top + 40, b = sm ? bottom - 18 : bottom - 44;
      w = Math.min(free - gx * 2, (b - t) * ar * (sm ? 1 : 0.9), UM.cp.w * 0.95); h = w / ar; x = (free - w) / 2; y = t + (b - t - h) / 2;
    } else {
      const ar = 16 / 9; w = Math.min(free * 1.18, (bottom - top) * 1.18 * ar); h = w / ar;      // the home itself fills the free area, its empty frame may run off
      x = (free - w) / 2; y = top + (bottom - top - h) / 2;
    }
    Object.assign(UM.box, { x, y, w, h }); Object.assign(upic.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    { const n = $('#cpNorth'), side = W - (x + w) > 70, over = y > 120;          // the north sign beside the plan, or above it, never on it
      if (n) { n.style.right = side ? '-62px' : '0px'; n.style.top = side ? '-4px' : '-56px'; n.style.visibility = side || over ? '' : 'hidden'; } }
  }
  function unitPoint(unit) {                     // where the home sits on the picture we dive from
    if (S.stage === 'plan' && FL.d && FL.d.units[unit]) { const c = FL.d.units[unit].c; return [FL.box.x + c[0] * FL.box.w, FL.box.y + c[1] * FL.box.h, $('#floorStage')]; }
    const info = V[S.view].units[unit] || {}; return [VX() + (info.c ? info.c[0] : 0.5) * L.w, L.y + (info.c ? info.c[1] : 0.5) * L.h, viewsEl];
  }
  async function syncPlan() {
    const cp = cpOf(S.unit), src = cp ? cpSrc(cp) : modelOf(S.unit), tok = ++UM.tok;
    if (!src && UM.cardWait) { UM.cardWait = false; blocks($('#card')).forEach(b => { b.style.opacity = ''; }); }
    if (!src) { if (planOn()) { root.dataset.plan = '0'; ustage.setAttribute('aria-hidden', 'true'); syncPaper(); setTimeout(() => { if (!planOn()) { uimgs.forEach(i => i.classList.remove('is-in')); UM.shown = null; } }, 900); } return; }
    if (UM.shown === src && planOn()) return;
    const from = planOn(); $('#cpSpots').textContent = '';
    const im = uimgs[UM.flip ^= 1], other = uimgs[UM.flip ^ 1];
    im.classList.remove('is-in'); im.src = src;
    const ready = fetching(im.decode().catch(() => {}));
    if (!from) {
      const [px, py, stage] = unitPoint(S.unit); stage.style.transformOrigin = `${px}px ${py}px`;
      await wait(reduce ? 0 : 90);                                        // one beat for the highlight to register on the tower / floor
      if (tok !== UM.tok) return;
      UM.cp = cp; upic.classList.toggle('is-cp', !!cp); unitLayout(); root.dataset.plan = '1'; ustage.setAttribute('aria-hidden', 'false'); syncPaper();
      await Promise.all([ready, wait(reduce ? 0 : 300)]);
    } else await ready;
    if (tok !== UM.tok) return;
    UM.cp = cp; upic.classList.toggle('is-cp', !!cp); unitLayout();
    other.classList.remove('is-in'); im.classList.add('is-in'); UM.shown = src;
    if (UM.cardWait) { UM.cardWait = false; const c = $('#card'); blocks(c).forEach(b => { b.style.opacity = ''; }); stagger(c, { delay: 60 }); }
    cpSpotsRender(cp ? S.by[S.unit] : null); notify();
  }

  /* ───────── choosing ───────── */
  const tip = $('#tip');
  // 28 Nov: the tower's labels sit on the building, not on the pointer: a home's label rests just above that home, a floor's label on the
  // floor's own line beside the pointer. Moving between neighbours, the label glides; when it first appears it simply fades in where it belongs.
  function tipAt(x, y) {
    const now = performance.now(), fresh = now - (tipAt.last || 0) > 260; tipAt.last = now;      // a pause in the hover = the label was away: no glide from the old spot
    tip.classList.toggle('is-glide', !fresh && !reduce);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }
  const homeTop = unit => { const v = V[S.view], i = v.units[unit]; if (!i || !i.c) return null;
    return [VX() + i.c[0] * L.w, L.y + (i.box ? i.box[1] / v.h : i.c[1]) * L.h - 12]; };
  const floorLine = lv => { const v = V[S.view]; let sy = 0, n = 0; for (const k in v.units) { const u = S.by[k], i = v.units[k]; if (u && u.floor === lv && i.c && i.px) { sy += i.c[1] * i.px; n += i.px; } }
    return n ? L.y + sy / n * L.h : null; };
  function setHover(unit, e) {
    if (S.hover !== unit) { S.hover = unit; paint(); viewsEl.classList.toggle('is-over', !!unit); if (unit && cpOf(unit)) prefetch(cpSrc(cpOf(unit))); }
    cursorHot(!!unit && unit !== S.unit);
    if (unit && e && e.pointerType === 'mouse') {
      const u = S.by[unit], r = root.getBoundingClientRect();
      tip.hidden = false; tip.innerHTML = ''; tip.dataset.u = '';
      tip.append(el('b', '', unit), `${typeLabel(u)} · Level ${u.floor} `, el('i', '', '· ' + (STATUS[u.status] || u.status)));
      const a = homeTop(unit); if (a) tipAt(a[0], a[1]); else tipAt(e.clientX - r.left, e.clientY - r.top - 30);
    } else tip.hidden = true;
  }
  function floorHover(unit, e) {
    const lv = unit ? S.by[unit].floor : null;
    if (lv !== S.hfloor) { S.hfloor = lv; paint(); viewsEl.classList.toggle('is-over', !!lv); if (lv) { S.level = lv; renderBrowse(); prefetchFloor(lv); } }
    cursorHot(!!lv);
    if (lv && e && e.pointerType === 'mouse') {
      const all = S.units.filter(u => u.floor === lv), av = all.filter(u => u.status === 'available').length, r = root.getBoundingClientRect();
      tip.hidden = false; tip.innerHTML = ''; tip.dataset.u = ''; tip.append(el('b', '', `Level ${lv}`), `${all.length} residences `, el('i', '', `· ${av} available`));
      const fy = floorLine(lv); tipAt(e.clientX - r.left, (fy != null ? fy : e.clientY - r.top) - 22);
    } else tip.hidden = true;
  }
  function offHover(lv, e) {
    if (lv !== S.olev) { S.olev = lv; paint(); viewsEl.classList.toggle('is-over', !!lv); }
    cursorHot(!!lv);
    if (lv && e && e.pointerType === 'mouse') { const r = root.getBoundingClientRect(); tip.hidden = false; tip.innerHTML = ''; tip.dataset.u = '';
      tip.append(el('b', '', `Offices · Level ${lv}`), 'Open the floor plan ', el('i', '', '→'));
      tip.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top - 30}px) translate(-50%, -100%)`; } else tip.hidden = true;
  }
  async function select(unit, rotate = true, fromHistory = false) {
    const had = S.unit; S.unit = unit; tip.hidden = true; if (unit) { setSheet(false); cursorLabel(''); }
    if (!fromHistory) { if (unit && !had) hist.push(); else if (unit) hist.replace(); }
    if (unit) {
      S.level = S.by[unit].floor;
      if (rotate && !((V[S.view].units[unit] || {}).px > 40)) { const b = bestView(unit); if (b >= 0 && b !== S.view) { render(); await goView(b, b > S.view ? 1 : -1); } }
    }
    render(); paint(); if (S.stage === 'plan') { if (unit && FL.lv !== S.level) loadFloor(S.level); floorPaint(); }
    if (unit && !planOn()) requestAnimationFrame(() => reveal(unit));
    syncPlan();
  }
  /* 30 Nov (user): search on the right. One field understands a residence number (905, or "90" for 901-909), a type
     (studio, 1 / 2 / 3 bedroom, penthouse), a level ("level 9", "L9"), the view (Arjan, courtyard, garden, pool, Autodrome,
     east / west / north / south), "available", and "office". Words combine ("2 bed level 10 pool"). Enter or a click opens
     the first / chosen result exactly as a click on the building would. */
  function findWire() {
    const inp = $('#findIn'), list = $('#findList'), x = $('#findX'); if (!inp) return; let rows = [], on = -1;
    const TW = [[/\b(studio|st)\b/, 'studio'], [/\b(1|one)\s*(br|bed|bedroom)s?\b|\b1br\b/, 'br1'], [/\b(2|two)\s*(br|bed|bedroom)s?\b|\b2br\b/, 'br2'], [/\b(3|three)\s*(br|bed|bedroom)s?\b|\b3br\b/, 'br3']];
    const VW = [[/arjan/, 'arjan'], [/court|garden/, 'courtyard'], [/pool|deck/, 'pool'], [/autodrome|race|track/, 'autodrome'], [/\beast\b/, 'east'], [/\bwest\b/, 'west'], [/\bnorth\b/, 'north'], [/\bsouth\b/, 'south']];
    function run() {
      const q = inp.value.toLowerCase().trim(); x.hidden = !q; rows = []; on = -1;
      if (!q) { list.hidden = true; list.textContent = ''; return; }
      let rest = q, type = null, level = null, avail = /\bavail/.test(q), pent = /pent/.test(q), views = [];
      TW.forEach(([re, t]) => { if (re.test(rest)) { type = t; rest = rest.replace(re, ' '); } });
      const lm = rest.match(/\b(?:level|lvl|floor|l)\s*(\d{1,2})\b/); if (lm) { level = +lm[1]; rest = rest.replace(lm[0], ' '); }
      VW.forEach(([re, k]) => { if (re.test(rest)) views.push(k); });
      const num = (rest.match(/\b(\d{1,4})\b/) || [])[1];
      if (/office/.test(q)) rows.push({ kind: 'off', label: 'Offices', line: 'The glass tower · Levels 1 to 11', tag: '' });
      if (level && level >= 1 && level <= 14 && !type && !views.length && !num) rows.push({ kind: 'lv', lv: level, label: `L${pad2(level)}`, line: `Level ${level} · ${S.units.filter(u => u.floor === level).length} residences`, tag: '' });
      let hits = S.units.filter(u => {
        if (type && u.type !== type) return false; if (level && u.floor !== level) return false; if (avail && u.status !== 'available') return false;
        const cp = S.cp && S.cp.units && S.cp.units[u.unit]; if (pent && !(cp && /penthouse/i.test(cp.title))) return false;
        const o = (S.data.outlook[u.unit] || '').toLowerCase();
        if (views.some(k => !(k === 'courtyard' ? /court|garden/.test(o) : k === 'pool' ? /pool/.test(o) : o.includes(k)))) return false;
        if (num && !u.unit.startsWith(num)) return false;
        return !!(type || level || avail || pent || views.length || num);
      });
      hits.sort((a, b) => (b.unit === num) - (a.unit === num) || (a.status !== 'available') - (b.status !== 'available') || a.floor - b.floor || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
      hits.slice(0, 40).forEach(u => rows.push({ kind: 'u', u: u.unit, label: u.unit, line: `${typeLabel(u)} · Level ${u.floor}${S.data.outlook[u.unit] ? ' · ' + S.data.outlook[u.unit] : ''}`, tag: STATUS[u.status] || u.status, av: u.status === 'available' }));
      list.textContent = '';
      if (!rows.length) list.append(el('div', 'find-empty', 'No residence matches. Try a number like 905, or "2 bedroom level 10".'));
      rows.forEach((r, i) => { const b = el('button', 'find-row'); b.type = 'button'; b.setAttribute('role', 'option'); b.append(el('b', '', r.label), el('span', '', r.line));
        if (r.tag) { const t = el('i', r.av ? 'av' : '', r.tag); b.append(t); }
        b.addEventListener('mouseenter', () => { if (r.kind === 'u') { S.hover = r.u; paint(); } });
        b.addEventListener('mouseleave', () => { if (r.kind === 'u' && S.hover === r.u) { S.hover = null; paint(); } });
        b.addEventListener('click', () => go(r)); list.appendChild(b); });
      list.hidden = false;
    }
    function mark(k) { const bs = [...list.querySelectorAll('.find-row')]; if (!bs.length) return; on = (k + bs.length) % bs.length; bs.forEach((b, i) => b.classList.toggle('is-on', i === on)); bs[on].scrollIntoView({ block: 'nearest' }); }
    function go(r) {
      list.hidden = true; inp.blur(); S.hover = null;
      if (r.kind === 'off') { if (S.part !== 'off') document.querySelector('.part[data-p="off"]').click(); return; }
      if (S.part === 'off') setPart('res');
      if (r.kind === 'lv') { if (S.unit) select(null); setLevel(r.lv); if (S.browse === 'floor' && S.stage === 'tower') { S.hfloor = r.lv; paint(); } return; }
      if (r.kind === 'u') { inp.value = ''; x.hidden = true; select(r.u); }
    }
    inp.addEventListener('input', run);
    inp.addEventListener('focus', () => { if (inp.value.trim()) run(); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); mark(on + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); mark(on - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); const r = rows[on >= 0 ? on : 0]; if (r) go(r); }
      else if (e.key === 'Escape') { inp.value = ''; run(); inp.blur(); }
      e.stopPropagation();                                              // typing never turns the tower or pages photos
    });
    x.addEventListener('click', () => { inp.value = ''; run(); inp.focus(); });
    document.addEventListener('pointerdown', e => { if (!e.target.closest('#find')) list.hidden = true; });
  }
  function setLevel(Lv) { const was = S.level; S.level = clamp(Lv, 1, 14); if (S.level !== was && S.stage === 'plan') { clearPlanHover(); hist.replace(); } renderBrowse(); if (S.stage === 'plan') loadFloor(S.level); else if (S.browse === 'floor') { S.hfloor = S.level; paint(); } }

  let shownLevel = null, warm = 0;
  function renderOffices() {                      // the offices side of the panel: levels 1-11, the plan, the photo rooms
    const O = S.data.offices || {}, levels = O.levels || [];
    const tap = matchMedia('(hover: none)').matches;
    { const plan = S.stage === 'plan', t = plan ? `Level ${pad2(S.osel)}` : 'Workspaces in the glass tower', eb = plan ? 'Offices \u00b7 Six offices' : 'Offices \u00b7 Levels 1 to 11';   // 28 Nov: on the plan the panel names the level, like a residential floor
      const tt = $('#offPanel .title'), ee = $('#offPanel > .eyebrow'); if (tt.textContent !== t) tt.textContent = t; if (ee.textContent !== eb) ee.textContent = eb;
      $('#offPanel .level-label').textContent = plan && !small() ? 'Another level' : 'Level'; }
    $('#offIntro').textContent = S.stage === 'plan' ? (O.plan_line || '') : `${O.line || ''} ${tap ? 'Tap a floor of the glass tower to open its plan.' : 'Choose a floor of the glass tower to open its plan.'}`;
    {                                                 // on the plan: the six offices as chips, then how the areas were measured (and why level 3 differs)
      const P = curOffPlan() || {}, zs = S.stage === 'plan' ? (P.zones || []) : [], zb = $('#offZones'); zb.textContent = ''; zb.hidden = !zs.length;
      zs.forEach(z => { const b = el('button', 'chip off-zone' + (z.key === S.fhover || z.key === S.ozone ? ' is-hot' : '')); b.append(el('span', '', z.name), el('i', '', ` \u00b7 ${z.m2} m\u00b2`));
        b.title = [z.use, z.line].filter(Boolean).join(' \u00b7 ');
        b.addEventListener('pointerenter', () => { S.fhover = z.key; floorPaint(); });
        b.addEventListener('pointerleave', () => { S.fhover = null; floorPaint(); });
        b.addEventListener('click', () => pickOffice(z.key)); zb.appendChild(b); });
      // 30 Nov (user): an office is chosen like a home: it lights up on the plan and gets its own card, then you step inside
      const oz = S.stage === 'plan' && S.ozone ? zs.find(z => z.key === S.ozone) : null, oc = $('#offCard'); oc.hidden = !oz; zb.hidden = !zs.length || !!oz;
      if (oz) { const sc = ((S.data.offices || {}).scenes || []).find(q => q.id === oz.scene), ph = sc && sc.photos && sc.photos[oz.photo || 0];
        $('#ocEye').textContent = `Level ${pad2(S.osel)} \u00b7 Office ${pad2(oz.id)}`; $('#ocName').textContent = oz.name;
        $('#ocUse').textContent = oz.use || ''; $('#ocFacts').textContent = [oz.m2 ? `${oz.m2} m\u00b2 net` : '', oz.desks && !/desk/i.test(oz.line || '') ? `${oz.desks} desks` : '', oz.line].filter(Boolean).join(' \u00b7 ');
        const pic = $('#ocPic'), src = ph ? (ph.small || ph.src) : ''; if (pic.getAttribute('src') !== src) { if (src) pic.src = src; else pic.removeAttribute('src'); } pic.hidden = !src;
        $('#ocEnter').firstElementChild.textContent = `Step inside ${oz.name}`; }
      $('#offIntro').hidden = !!oz;
      const note = S.stage === 'plan' && !oz ? [P.note, String(S.osel) === '3' ? P.line : ''].filter(Boolean).join(' ') : '';
      $('#offNote').textContent = note; $('#offNote').hidden = !note;
    }
    roll($('#offLevelNum'), S.osel);
    const box = $('#offChips'); box.textContent = '';
    levels.forEach(lv => { const b = el('button', 'u' + (lv === S.osel ? ' is-on' : ''), 'L' + lv); b.title = `Offices · Level ${lv}`;
      b.addEventListener('pointerenter', () => { if (S.stage === 'tower') { S.olev = lv; paint(); } });
      b.addEventListener('pointerleave', () => { S.olev = null; paint(); });
      b.addEventListener('click', () => { S.osel = lv; if (S.stage === 'plan') openOffPlan(lv, true); else { renderOffices(); paint(); } });
      box.appendChild(b); });
    $('#offPlanBtn').hidden = S.stage === 'plan'; $('#offPlanBtn').firstElementChild.textContent = `Open the plan of level ${S.osel}`;
    $('#offTourBtn').disabled = !(O.scenes || []).length;
    $('#planBack').hidden = S.stage !== 'plan';
    panelReveal();
  }
  function setPart(p) {                            // residences or offices, on the same picture
    if (S.part === p) return;
    if (S.busy || S.mode !== 'tower') { setTimeout(() => setPart(p), 250); return; }        // finish the running move first
    if (S.unit) select(null, true, true);
    if (S.stage === 'plan') leavePlan();
    S.part = p; root.dataset.part = p; S.olev = null; S.hover = null; S.hfloor = null; tip.hidden = true;
    document.querySelectorAll('.part').forEach(b => { b.classList.toggle('is-on', b.dataset.p === p); b.setAttribute('aria-selected', b.dataset.p === p); });
    paint(); renderBrowse(); hist.replace(); notify();
  }
  // the typical office floor on the same paper stage as the residential plans (every office level shares one plan)
  async function openOffPlan(lv, swap = false) {
    const O = S.data.offices || {}; if (!O.plan || S.busy) return;
    S.osel = lv; const first = S.stage !== 'plan', P = curOffPlan(), tok = ++offTok;   // quick + / − taps: only the last level asked for may draw
    if (first) S.busy = true;
    S.fhover = null;
    FL.lv = 'off'; FL.d = { w: P.w, h: P.h, ids_src: P.ids_src, units: Object.fromEntries((P.zones || []).map(z => [z.key, { id: z.id, box: z.box, c: z.c }])) };
    FL.ids = null; FL.w = P.w; FL.h = P.h; $('#floorNote').hidden = true;
    [ftint, fhl, flines, fdim, fnums].forEach(cv => { const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height); });
    if (P.ids_src) {                                  // the offices' click map, same encoding as the residential floor maps (ids 1-6 = Office 01-06)
      let ids = null; try { ids = await offIds(P); } catch (e) { ids = null; }
      if (tok !== offTok) { if (first) S.busy = false; return; }
      FL.ids = ids;
      if (FL.lv === 'off') [ftint, fhl, flines, fdim, fnums].forEach(cv => { cv.width = P.w; cv.height = P.h; });
    }
    const pic = new Image(); pic.src = P.img_src; await fetching(pic.decode().catch(() => {}));
    if (tok !== offTok) { if (first) S.busy = false; return; }
    if (fimg.src !== pic.src) fimg.src = pic.src;
    fpic.style.visibility = 'visible';
    if (first) { S.stage = 'plan'; root.dataset.stage = 'plan'; $('#floorStage').setAttribute('aria-hidden', 'false'); hist.push(); setSheet(false);
      chapter('Offices · Typical floor', `Level ${pad2(lv)}`, 'dark'); }
    requestAnimationFrame(() => { floorLayout(); if (FL.lv === 'off' && FL.ids) floorPaint(); }); renderBrowse(); syncPaper(); notify();   // the office numbers show at once
    if (!reduce && swap) fpic.animate([{ opacity: .4, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2,.7,.2,1)' });
    if (first) { await wait(reduce ? 0 : 450); S.busy = false; }
  }
  let offTok = 0;
  const curOffPlan = () => { const O = (S.data && S.data.offices) || {}; return (O.plans || {})[String(S.osel)] || O.plan || null; };
  const offZone = k => ((curOffPlan() || {}).zones || []).find(z => z.key === k) || null;
  function pickOffice(k) {                         // first choice lights the office and opens its card; choosing it again steps inside
    if (S.busy) return; const z = offZone(k); if (!z) return;
    if (S.ozone === k) { enterOffices(z.scene, z.photo); return; }
    S.ozone = k; floorPaint(); renderOffices();
  }
  const OFFIDS = new Map();                          // decoded click maps, one per picture
  function offIds(P) {
    if (OFFIDS.has(P.ids_src)) return OFFIDS.get(P.ids_src);
    const pr = new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = P.ids_src; }).then(idImg => {
      const c = document.createElement('canvas'); c.width = P.w; c.height = P.h;
      const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false; g.drawImage(idImg, 0, 0, P.w, P.h);
      const px = g.getImageData(0, 0, P.w, P.h).data, ids = new Uint16Array(P.w * P.h);
      for (let i = 0, j = 0; i < ids.length; i++, j += 4) ids[i] = (px[j] >> 4) | ((px[j + 1] >> 4) << 4) | ((px[j + 2] >> 4) << 8);
      return ids; });
    pr.catch(() => OFFIDS.delete(P.ids_src)); OFFIDS.set(P.ids_src, pr); return pr;
  }
  // the office photo rooms: the same room viewer as the homes (lobby, offices, coworking, corridor, changing rooms).
  // An office picked on the plan opens its own room and picture (sceneId, photoIdx).
  async function enterOffices(sceneId, photoIdx = 0) {
    const O = S.data.offices || {}; if (S.busy || !(O.scenes || []).length) return;
    const si = typeof sceneId === 'string' ? Math.max(0, O.scenes.findIndex(s => s.id === sceneId)) : 0;
    const sc0 = O.scenes[si], pi = (typeof photoIdx === 'number' && sc0.photos && sc0.photos[photoIdx]) ? photoIdx : 0;
    if (!pano) try { pano = newPano(); } catch (e) { console.error(e); return; }
    S.busy = true; S.office = true; S.scene = si; tip.hidden = true; S.fhover = null;
    pano.mirror = false;
    if (isPhoto(sc0)) await phLoad(sc0.photos[pi].small || phSrc(sc0.photos[pi]));
    else if (sc0.pano) {                              // a 360 room (the lobby): load and show it before the room fades up, like a home's first room
      photoHide(); pano.minFov = 40; pano.maxFov = lensOf(sc0) + 3;
      try { await pano.show(panoSrc(sc0), sc0.yaw || 0, sc0.pitch || 0); pano.setFov(lensOf(sc0)); } catch (e) { console.error(e); S.busy = false; S.office = false; return; }
    }
    root.classList.add('is-crossing'); chapter('Rabdan Edition \u00b7 Levels 1 to 11', si ? sc0.name : 'The offices', 'light');
    root.classList.add('cap-wait'); PH.start = pi; renderScene(); PH.start = 0; setMode('interior');
    { const lift = reduce ? 0 : chapterT0 + 2150 - performance.now();      // 30 Nov: the words rise as the title card clears
      setTimeout(() => { root.classList.remove('cap-wait'); if (S.mode === 'interior') capSet(curScene(), true); }, Math.max(0, lift)); }
    if (!reduce) await anim(interior, [{ opacity: 0, transform: 'scale(1.04)' }, { opacity: 1, transform: 'none' }], { duration: 800, easing: 'cubic-bezier(.4, 0, .2, 1)' });
    interior.getAnimations().forEach(a => a.cancel()); interior.style.opacity = 1;
    root.classList.remove('is-crossing'); S.busy = false; hist.push();
  }
  function renderBrowse() {
    if (S.part === 'off') { renderOffices(); return; }
    const chips = $('#typeChips'); chips.textContent = '';
    [['all', ['All', 'All']], ...TYPES.map(t => [t, CHIP[t] || [typeName(t), typeName(t)]])].forEach(([k, [name, short]]) => {
      const b = el('button', 'chip' + (S.type === k ? ' is-on' : '')); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', S.type === k);
      b.append(el('span', 'chip-long', name), el('span', 'chip-short', short)); b.title = k === 'all' ? 'All residences' : typeName(k);
      if (S.stage === 'plan' && k !== 'all') { const sw = el('i', 'sw'); sw.style.background = `rgb(${TYPE_RGB[k].join(',')})`; b.prepend(sw); }
      b.addEventListener('click', () => { S.type = k; renderBrowse(); paint(); floorTint(); }); chips.appendChild(b);
    });
    roll($('#levelNum'), S.level); shownLevel = S.level; notify();
    {                                                   // on the plan the panel names the level itself, large
      const ttl = $('.res-only .title'), eb = $('.res-only > .eyebrow'), plan = S.stage === 'plan';
      $('.res-only .level-label').textContent = plan && !small() ? 'Another level' : 'Level';   // phones show the number beside it on the plan
      const t = plan ? `Level ${pad2(S.level)}` : 'Choose your residence', e = plan ? `Residences \u00b7 ${S.units.filter(u => u.floor === S.level).length} homes` : 'Residences';
      if (ttl.textContent !== t) ttl.textContent = t; if (eb.textContent !== e) eb.textContent = e;
    }
    const n = S.units.filter(matches).length;
    const tap = matchMedia('(hover: none)').matches;
    $('.res-only .intro').textContent = S.stage === 'plan' ? (tap ? 'Tap a home to open it. Swipe up or down for another level; pinch to look closer.' : 'Choose a home on the plan, then step inside.')
      : S.browse === 'floor' ? (tap ? 'Tap a level to open its plan.' : 'Choose a level on the building to open its plan. Turn the tower to see every side.')
      : (tap ? 'Tap a home on the building, or pick its number below.' : 'Choose a home on the building and it lights up. Turn the tower to see every side.');
    $('#planBack').hidden = S.stage !== 'plan';
    if (S.stage === 'plan') { $('#matchLine').textContent = (S.data.floors || {})[S.level] ? `Level ${S.level} · ${S.units.filter(u => u.floor === S.level).length} residences` : `Level ${S.level} · plan to follow`; }
    else $('#matchLine').textContent = filterKey() ? `${n} ${n === 1 ? 'residence matches' : 'residences match'} and ${n === 1 ? 'is' : 'are'} lit on the tower` : `${S.units.length} residences on 14 levels`;
    const box = $('#unitChips'); box.textContent = '';
    S.units.filter(u => u.floor === S.level).forEach(u => {
      const b = el('button', `u is-${u.status}` + (matches(u) ? '' : ' is-dim') + (S.unit === u.unit ? ' is-on' : ''), u.unit);
      b.title = `${typeName(u.type)} · ${STATUS[u.status] || u.status}`; b.setAttribute('aria-label', `Residence ${u.unit}, ${typeName(u.type)}, ${STATUS[u.status] || u.status}`);
      b.addEventListener('pointerenter', () => { S.hover = u.unit; paint(); floorPaint(); const c = cpOf(u.unit); if (c) prefetch(cpSrc(c)); });
      b.addEventListener('pointerleave', () => { S.hover = null; paint(); floorPaint(); });
      b.addEventListener('click', () => select(u.unit));
      box.appendChild(b);
    });
    panelReveal();
  }
  function renderCard() {
    const u = S.by[S.unit], T = noBal(u) ? { ...S.data.types[u.type], line: (S.data.nobalcony_lines || {})[u.type] || S.data.types[u.type].line } : S.data.types[u.type], facts = $('#cardFacts');
    $('#cardEyebrow').textContent = `Residence · Level ${pad2(u.floor)}`;           // the same "Level 08" as the breadcrumb and the plan
    $('#cardNo').textContent = u.unit;
    const cp = cpOf(u.unit);
    $('#cardLine').textContent = terraceOf(u) ? toTerr(T.line) : T.line;
    facts.textContent = '';
    const row = (k, v, cls) => { const dd = el('dd'); if (cls) dd.appendChild(el('span', cls, v)); else dd.textContent = v; facts.append(el('dt', '', k), dd); };
    row('Type', cp && /penthouse/i.test(cp.title) ? `Penthouse \u00b7 ${T.name}` : T.name);
    if (S.data.outlook[u.unit]) row('Outlook', S.data.outlook[u.unit]);
    if (cp) { const k = r => cp.rooms.filter(q => q.k === r).length, nb = k('BATH') + k('M.BATH'), W = ['', 'One', 'Two', 'Three', 'Four', 'Five'];   // the maid's bathroom is named with the maid's room, so 719 reads "three bathrooms" like its line
      const has = [[nb > 1 ? `${W[nb] || nb} bathrooms` : 'Bathroom', nb > 0], ['powder room', k('POWDER')], ['dressing room', k('DRESS')], ['study', k('STUDY')], ['store and laundry', k('STORE / LAUNDRY')],
        [k("MAID'S BATH") ? "maid's room with its own bathroom" : "maid's room", k("MAID'S ROOM")], ['service kitchen', k('DIRTY KITCHEN')], [k('BBQ') ? 'terrace with barbecue' : 'terrace', k('TERRACE')], ['jacuzzi on the balcony', k('JACUZZI')]].filter(x => x[1]).map(x => x[0]);
      if (has.length) { const t = has.join(', '); row('Includes', t[0].toUpperCase() + t.slice(1)); } }
    if (u.area_sqft) row('Area', `${Number(u.area_sqft).toLocaleString('en')} sq ft`);
    row('Status', STATUS[u.status] || u.status, `status is-${u.status}`);
    { const key = $('#cpKey'); key.hidden = !cp;
      if (cp) { const ki = $('#cpKeyImg'); if (!ki.src.endsWith(cp.key)) ki.src = cp.key; ki.alt = `Residence ${u.unit} on the plan of level ${u.floor}`; $('#cpKeyCap').textContent = `Where it sits on level ${u.floor}`; } }
    const btn = $('#enterBtn'), ok = hasInterior(u.type);
    btn.disabled = !ok; btn.firstElementChild.textContent = ok ? 'Enter the residence' : 'Interior tour coming soon';
    clearTimeout(warm); if (ok) warm = setTimeout(() => { const f = typeOf(u).scenes.find(s => !isPhoto(s)) || typeOf(u).scenes[0]; RabdanPano.load(panoSrc(f)).catch(() => {});   // the home's own first room (its side and height), ready before 'Enter'
      try { if (!pano) pano = newPano(); pano.keep([panoSrc(f)]); pano.prime(panoSrc(f)); } catch (e) {} }, 350);    // and already on the graphics card, so the dive never stutters
  }
  function render() {
    $('#browse').hidden = !!S.unit; $('#card').hidden = !S.unit; $('#picBack').hidden = !S.unit || !small();
    if (S.unit) renderCard(); else renderBrowse();
    panelReveal(); notify();
    if (small()) requestAnimationFrame(() => { layout(); paint(); });
  }

  /* ───────── going in and out ───────── */
  const newPano = () => new RabdanPano($('#pano'), { gpuMax: (LITE || small() || phone()) ? 1 : 2 });
  const anim = (node, frames, opts) => node.animate(frames, { fill: 'forwards', ...opts }).finished;
  function setMode(m) { S.mode = m; root.dataset.view = m; interior.setAttribute('aria-hidden', m !== 'interior'); syncPaper(); notify(); }

  async function enter(i0) {
    const u = S.by[S.unit]; if (!u || S.busy || !hasInterior(u.type)) return;
    S.busy = true; setHover(null);
    if (PZ.s !== 1) pzReset();                                                // the dive aims at the plan as laid out, not a pinched view
    const T = typeOf(u), si = (typeof i0 === 'number' && T.scenes[i0]) ? i0 : 0, first = T.scenes[si], pz = isPhoto(first) ? (T.scenes.find(s => !isPhoto(s)) || first) : first, pl = planOn(), fl = !pl && S.stage === 'plan' && FL.d && FL.d.units[u.unit];
    const info = fl ? FL.d.units[u.unit] : (V[S.view].units[u.unit] || {});
    const cx = pl ? UM.box.x + UM.box.w / 2 : fl ? FL.box.x + info.c[0] * FL.box.w : VX() + (info.c ? info.c[0] : 0.5) * L.w;
    const cy = pl ? UM.box.y + UM.box.h / 2 : fl ? FL.box.y + info.c[1] * FL.box.h : L.y + (info.c ? info.c[1] : 0.5) * L.h;
    const stage = pl ? ustage : fl ? $('#floorStage') : viewsEl;
    if (!pano) try { pano = newPano(); } catch (e) { console.error(e); S.busy = false; return; }   // no WebGL: stay usable outside
    pano.mirror = mirrorOf(u); S.scene = si;
    pano.minFov = 40; pano.maxFov = lensOf(pz) + 3;
    const loaded = isPhoto(first) ? Promise.all([pano.show(panoSrc(pz), pz.yaw || 0, pz.pitch || 0), phLoad(first.photos[0].small || phSrc(first.photos[0]))]) : pano.show(panoSrc(first), first.yaw || 0, first.pitch || 0);
    root.classList.add('is-moving', 'is-crossing'); cursorLabel(''); setSheet(false);
    chapter(`${T.name} \u00b7 Level ${u.floor}`, `Residence ${u.unit}`, root.dataset.paper === '1' ? 'dark' : 'light');
    const undo = () => { [viewsEl, $('#floorStage'), ustage].forEach(n => n.getAnimations().forEach(a => a.cancel())); interior.getAnimations().forEach(a => a.cancel()); interior.style.opacity = '';
      try { pano.stop(); } catch (e) {}                                          // no 360 render loop left running behind the tower
      root.classList.remove('is-moving', 'is-crossing'); S.busy = false; };
    loaded.catch(() => {}); fetching(loaded);
    try { await enterMove(loaded, cx, cy, stage); } catch (err) { console.error(err); undo(); return; }
    if (S.by[S.unit] !== u) { undo(); return; }                                 // the home was closed during the dive (Back on a slow line): stay outside
    root.classList.add('cap-wait'); renderScene(); setMode('interior');
    { const lift = reduce ? 0 : chapterT0 + 2150 - performance.now();      // 30 Nov: the room's words rise as the title card clears (not under the blur)
      setTimeout(() => { root.classList.remove('cap-wait'); if (S.mode === 'interior') capSet(curScene(), true); }, Math.max(0, lift)); }
    interior.getAnimations().forEach(a => a.cancel()); interior.style.opacity = 1;
    [viewsEl, $('#floorStage'), ustage].forEach(n => n.getAnimations().forEach(a => a.cancel()));
    root.classList.remove('is-moving', 'is-crossing');
    S.busy = false; hist.push();
  }
  async function enterMove(loaded, cx, cy, stage = viewsEl) {
    if (reduce) { await loaded; }
    else {
      stage.style.transformOrigin = `${cx}px ${cy}px`;
      // one continuous push: the tower picture flies towards the chosen home and softens like a lens racking focus,
      // and the room fades up inside that same forward move (no flash, no cut)
      // one continuous forward push, about 1.7 s to rest: the tower / plan flies towards the chosen home and softens,
      // the room fades up a little wide and keeps moving forward to its home lens (never a pull-back)
      const W = root.clientWidth, H = root.clientHeight, fh = lensOf(curScene());
      const zoom = anim(stage, [
        { transform: 'translate(0, 0) scale(1)', filter: 'blur(0px)' },
        { transform: `translate(${(W / 2 - cx) * 0.6}px, ${(H / 2 - cy) * 0.6}px) scale(2.2)`, filter: 'blur(0px)', offset: 0.5 },
        { transform: `translate(${W / 2 - cx}px, ${H / 2 - cy}px) scale(4.2)`, filter: 'blur(8px)' }],
        { duration: 1500, easing: 'cubic-bezier(.55, 0, .3, 1)' });
      await Promise.all([loaded, wait(650)]);
      pano.setFov(fh + 14); const lens = pano.zoom(fh + 14, fh, 1100);
      const fade = anim(interior, [{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'cubic-bezier(.4, 0, .2, 1)' });
      await Promise.all([zoom, fade, lens]);                             // on a slow line the blurred push simply holds until the room is there
    }
  }

  async function leave() {
    if (S.busy || S.mode !== 'interior') return;
    S.busy = true;
    root.classList.add('is-crossing', 'is-moving'); setMode('tower'); layout(); paint();
    const pl = planOn(), fl = !pl && S.stage === 'plan' && FL.d && FL.d.units[S.unit], stage = pl ? ustage : fl ? $('#floorStage') : viewsEl;
    const info = fl ? FL.d.units[S.unit] : (V[S.view].units[S.unit] || {});
    const cx = pl ? UM.box.x + UM.box.w / 2 : fl ? FL.box.x + info.c[0] * FL.box.w : VX() + (info.c ? info.c[0] : 0.5) * L.w;
    const cy = pl ? UM.box.y + UM.box.h / 2 : fl ? FL.box.y + info.c[1] * FL.box.h : L.y + (info.c ? info.c[1] : 0.5) * L.h;
    if (!reduce) {
      stage.style.transformOrigin = `${cx}px ${cy}px`;
      stage.animate([{ transform: 'scale(2.2)', filter: 'blur(6px)' }, { transform: 'scale(1)', filter: 'blur(0px)' }], { duration: 1200, easing: 'cubic-bezier(.2, .7, .25, 1)' });
      if (!S.office) try { pano.zoom(pano.fov, Math.max(30, pano.fov - 22), 700); } catch (e) {}
    }
    const showUi = setTimeout(() => root.classList.remove('is-moving'), reduce ? 0 : 380);    // 28 Nov: the panel glides in behind the fading room (one cross-fade, no dead beat)
    await anim(interior, [{ opacity: 1 }, { opacity: 0 }], { duration: reduce ? 300 : 700, easing: 'ease-in-out' });
    interior.getAnimations().forEach(a => a.cancel()); interior.style.opacity = 0;
    try { pano.stop(); pano.setFov(homeFov()); pano.pause = false; } catch (e) {} PH.shots = false; photoHide(); phClose.hidden = true; shotsBtn.hidden = true; S.office = false; root.classList.remove('is-shots'); $('#capLine').hidden = false;
    root.classList.remove('is-crossing'); await wait(60); clearTimeout(showUi); root.classList.remove('is-moving');
    S.busy = false;
  }

  /* ───────── interior ───────── */
  const spotsEl = $('#spots');
  // the mini plan: which spot of the home's cutaway belongs to this room (beds, sofa, dining, kitchen, balcony from the render)
  function miniSpot(u, sc) {
    const sp = (S.data.model_spots || {})[modelOf(u.unit)]; if (!sp) return null;
    const n = sc.name.toLowerCase(), beds = (sp.bed || []).slice().sort((a, b) => b[2] - a[2]);
    const avg = l => l && l.length ? [l.reduce((a, p) => a + p[0], 0) / l.length, l.reduce((a, p) => a + p[1], 0) / l.length] : null;
    if (/bath|powder|wc|toilet/.test(n)) {                                              // bathrooms: the cutaway's own bath spots (biggest first; "master" = the biggest)
      const b = (sp.bath || []).slice().sort((a, c) => (c[2] || 0) - (a[2] || 0)); return b[/guest|powder|second|two/.test(n) ? 1 : 0] || b[0] || null; }
    if (/balcony|terrace/.test(n)) return (sp.balcony || [])[0] || null;
    if (/bedroom/.test(n)) return beds[/three/.test(n) ? 2 : /two/.test(n) ? 1 : 0] || beds[0] || null;
    if (/kitchen/.test(n) && !/dining/.test(n)) return avg(sp.kitchen) || (sp.dining || [])[0] || null;
    if (/dining/.test(n)) return (sp.dining || [])[0] || avg(sp.kitchen);
    return (sp.sofa || [])[0] || (/studio/.test(n) ? beds[0] : null) || (sp.dining || [])[0] || null;
  }
  function renderMini(u, sc) {
    const c = cpOf(u.unit);
    if (c) {
      const box = $('#mini'), r = cpRooms(u).find(q => q.scene === S.scene); box.hidden = !r; root.classList.toggle('has-mini', !!r); box.classList.add('is-cp'); if (!r) return;
      const img = $('#miniImg'); if (!img.src.endsWith(c.small)) img.src = c.small;
      box.querySelector('.mini-pic').style.setProperty('--ar', (c.w / c.h).toFixed(4));
      const d = $('#miniDot'); d.style.left = (r.x * 100) + '%'; d.style.top = (r.y * 100) + '%';
      $('#miniCap').textContent = `You are here \u00b7 ${sc.name}`; MINI.north = null; $('#miniCone').hidden = true;
      // 28 Nov: the other rooms are small dots on the same plan; a click walks there (through the door when there is one)
      const pic = box.querySelector('.mini-pic'), key = u.unit + ':' + (S.office ? 'o' : '');
      if (pic.dataset.k !== key) { pic.dataset.k = key; pic.querySelectorAll('.mini-room').forEach(n => n.remove());
        const T = typeOf(u); cpRooms(u).forEach(q => { if (q.scene < 0) return;
          const b = el('button', 'mini-room'); b.type = 'button'; b.dataset.s = q.scene; b.style.left = (q.x * 100) + '%'; b.style.top = (q.y * 100) + '%';
          b.setAttribute('aria-label', `Go to ${T.scenes[q.scene].name}`); b.append(el('span', '', T.scenes[q.scene].name));
          b.addEventListener('click', e => { e.stopPropagation(); walkTo(+b.dataset.s); }); pic.appendChild(b); }); }
      pic.querySelectorAll('.mini-room').forEach(b => b.classList.toggle('is-here', +b.dataset.s === S.scene));
      box.classList.add('is-live'); return;
    }
    $('#mini').classList.remove('is-cp', 'is-live'); $('#mini').querySelectorAll('.mini-room').forEach(n => n.remove()); delete $('#mini .mini-pic').dataset.k;
    const box = $('#mini'), src = modelOf(u.unit), p = src && miniSpot(u, sc);
    box.hidden = !p; root.classList.toggle('has-mini', !!p); if (!p) return;
    const img = $('#miniImg'); if (!img.src.endsWith(src)) img.src = src;
    const Z = 1.35, d = $('#miniDot');
    d.style.left = (50 + (p[0] - 0.5) * Z * 100) + '%'; d.style.top = (50 + (p[1] - 0.5) * Z * 100) + '%';
    $('#miniCap').textContent = `You are here \u00b7 ${sc.name}`;
    // view cone: only for rooms whose picture has been tied to the plan (scene "plan_north": the plan direction, in degrees, of the picture's yaw 0)
    const cone = $('#miniCone'); MINI.north = typeof sc.plan_north === 'number' ? sc.plan_north : null; cone.hidden = MINI.north === null; miniTurn();
  }
  const MINI = { north: null, last: null };
  function miniTurn() {
    if (MINI.north === null || !pano) return;
    const a = Math.round(MINI.north + pano.yaw * 180 / Math.PI); if (a === MINI.last) return; MINI.last = a;
    $('#miniCone').style.transform = `rotate(${a}deg)`;
  }
  /* bathrooms: the consultant's own photographs, full screen with a slow push-in (a 360 of a small bathroom only shows walls) */
  const isPhoto = sc => !!(sc && sc.photos && sc.photos.length);
  const photoEl = $('#photo'), PH = { sc: null, i: 0, tok: 0, start: 0, fade: 0 };   // start: the picture a room opens on (an office picked on the plan)
  const phSrc = p => (LITE || small() || phone()) ? p.small : p.src;
  const phLoad = src => new Promise(res => { const im = new Image(); im.onload = im.onerror = () => res(im); im.src = src; });
  function photoShow(sc, mirror) {
    if (PH.sc === sc) return;
    PH.sc = sc; photoEl.hidden = false; photoEl.classList.toggle('is-mirror', false);   // 30 Nov (user): the designer's bathroom photos are never flipped, a mirror-image home shows them as rendered
    const nav = photoEl.querySelector('.ph-nav'); nav.textContent = '';
    if (sc.photos.length > 1) sc.photos.forEach((p, i) => {
      const n = sc.photos.filter(q => q.caption === p.caption).length > 1 ? ` ${sc.photos.slice(0, i + 1).filter(q => q.caption === p.caption).length}` : '';
      // phones: when every picture has the same name (Master bathroom 1..6) the tabs show just their number; the full name stays as the label
      const same = sc.photos.every(q => q.caption === sc.photos[0].caption), b = el('button', 'ph-dot', same && small() ? pad2(i + 1) : p.caption + n);
      b.setAttribute('role', 'tab'); b.setAttribute('aria-label', p.caption + n); b.addEventListener('click', () => photoGo(i)); nav.appendChild(b); });
    const st = PH.start || 0; PH.start = 0; photoGo(st);
  }
  async function photoGo(i) {
    if (!PH.sc) return;
    const n = PH.sc.photos.length; i = (i + n) % n; PH.i = i; const tok = ++PH.tok;
    const p = PH.sc.photos[i], stage = photoEl.querySelector('.ph-stage');
    photoEl.querySelectorAll('.ph-dot').forEach((b, k) => { b.classList.toggle('is-on', k === i); b.setAttribute('aria-selected', k === i);
      if (k === i && b.parentNode.scrollWidth > b.parentNode.clientWidth) b.parentNode.scrollTo({ left: b.offsetLeft - b.parentNode.clientWidth / 2 + b.offsetWidth / 2, behavior: reduce ? 'auto' : 'smooth' }); });
    $('#capTitle').textContent = PH.sc.photos.length > 1 ? p.caption : PH.sc.name;
    $('#capLine').hidden = !!(PH.shots && p.caption && !p.caption.startsWith(PH.sc.name));   // a still of another room (powder room) does not keep this room's line
    // 29 Nov: the small picture shows at once, the full one replaces it when it has arrived (no dark wait)
    // 30 Nov (user: "why only pictures?"): a slow camera move through each view - full screen when the picture's shape
    // allows (no dark bars), the push alternates left / right per view, the mouse looks around a little, and a new view
    // steps in from slightly closer while the old one drifts on (a walk, not a slideshow)
    const slide = el('div', 'ph-slide ' + (i % 2 ? 'mv-r' : 'mv-l')), big = phSrc(p), src = p.small || big;
    const f = el('img', 'ph-fill'), pan = el('div', 'ph-pan'), im = el('img', 'ph-img'); f.alt = ''; im.alt = p.caption; f.src = src; im.src = src; pan.appendChild(im); slide.append(f, pan); stage.appendChild(slide);
    const o0 = await phLoad(src); if (!slide.isConnected) return;
    if (o0.naturalWidth) phView(im, o0.naturalWidth / o0.naturalHeight);   // 30 Nov pm (user): the visitor looks around the photograph himself - drag, wheel / pinch zoom
    if (big !== src) phLoad(big).then(o => { if (slide.isConnected && o.naturalWidth) { f.src = big; im.src = big; } });
    if (tok !== PH.tok) { slide.remove(); return; }                          // a newer picture was asked for while this one loaded: never let the older one win
    requestAnimationFrame(() => requestAnimationFrame(() => slide.classList.add('is-on')));
    [...stage.children].filter(o => o !== slide).forEach(o => { o.classList.remove('is-on'); o.classList.add('is-out'); setTimeout(() => o.remove(), 1500); });
    const nx = PH.sc.photos[(i + 1) % n]; if (nx) phLoad(phSrc(nx));
  }
  // 28 Nov: the photo layer fades in over the room; once it covers the screen the 360 behind it rests (no drawing nobody sees)
  async function photoFade(to) {
    const tok = ++PH.fade;
    if (!reduce) { try { await anim(photoEl, [{ opacity: 1 - to }, { opacity: to }], { duration: 600, easing: E_INOUT }); } catch (e) { return; } }   // cancelled by a newer move
    if (tok !== PH.fade) return; photoEl.getAnimations().forEach(a => a.cancel()); photoEl.style.opacity = '';
    if (to === 1 && pano && !photoEl.hidden) pano.stop();
  }
  function photoHide() { if (pano && !pano.running && S.mode === 'interior') pano.start(); PH.sc = null; photoEl.hidden = true; photoEl.querySelector('.ph-stage').textContent = ''; photoEl.querySelector('.ph-nav').textContent = ''; }
  /* a 360 room that also has the designer's own stills: a "Designer's views" button opens them over the 360, x or Esc goes back */
  const shotsBtn = $('#shotsBtn'), phClose = $('#phClose');
  function shotsOpen() {
    const sc = curScene(); if (!sc || !sc.shots || !sc.shots.length || pano.busy || S.busy) return;   // (walkTo holds S.busy during a move)
    PH.shots = true; photoEl.style.opacity = '0'; photoShow({ name: sc.name, photos: sc.shots }, !S.office && mirrorOf(S.by[S.unit]));
    phClose.hidden = false; shotsBtn.hidden = true; pano.drift = 0; root.classList.add('is-shots');
    photoFade(1);                                                       // 28 Nov: the stills fade up over the room (no hard cut)
  }
  function shotsClose() {
    if (!PH.shots) return; PH.shots = false; phClose.hidden = true; root.classList.remove('is-shots'); $('#capLine').hidden = false;
    if (pano && !pano.running) pano.start();
    if (reduce || photoEl.hidden) photoHide(); else { const tok = ++PH.fade; anim(photoEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: E_INOUT }).then(() => { if (tok === PH.fade && !PH.shots) { photoHide(); photoEl.getAnimations().forEach(a => a.cancel()); photoEl.style.opacity = ''; } }, () => {}); }
    const sc = curScene(); if (sc) { $('#capTitle').textContent = sc.name; shotsBtn.hidden = !(sc.shots && sc.shots.length); }
    pano.drift = EDIT ? 0 : 0.021;
  }
  function shotsCloseNow() {                                            // a walk starts: the stills go at once (a fade still running must never cancel the walk's own photo fade)
    if (!PH.shots) return; PH.shots = false; ++PH.fade; photoEl.getAnimations().forEach(a => a.cancel()); photoEl.style.opacity = '';
    photoHide(); phClose.hidden = true; root.classList.remove('is-shots'); $('#capLine').hidden = false; pano.drift = EDIT ? 0 : 0.021;
  }
  shotsBtn.addEventListener('click', shotsOpen); phClose.addEventListener('click', shotsClose);
  addEventListener('keydown', e => { if (e.key === 'Escape' && PH.shots) { e.stopImmediatePropagation(); shotsClose(); } }, true);
  /* 30 Nov pm (user: "give me freedom to move"): a photograph is looked at like a 360 - drag to look up, down and
     sideways, wheel / pinch to zoom (from the whole picture to close up), no automatic movement. It opens a little
     closer than the whole picture (most of the room, no dark bands on a wide screen for a landscape picture). On a phone
     a sideways swipe at the picture's edge goes to the next view. Smoothed (the picture glides to where it is sent). */
  const VW = { im: null, ar: 1, s: 1, x: 0, y: 0, ts: 1, tx: 0, ty: 0, raf: 0 };
  function vwBox() { const W = photoEl.clientWidth, H = photoEl.clientHeight, vr = W / Math.max(1, H);
    const pw = VW.ar > vr ? W : H * VW.ar, ph = VW.ar > vr ? W / VW.ar : H; return { W, H, pw, ph, fill: Math.max(W / pw, H / ph) }; }
  function vwClamp() { const b = vwBox(), mx = Math.max(0, (VW.ts * b.pw - b.W) / 2), my = Math.max(0, (VW.ts * b.ph - b.H) / 2);
    VW.ts = Math.min(Math.max(VW.ts, 1), Math.max(2.6, b.fill * 1.8)); VW.tx = Math.min(mx, Math.max(-mx, VW.tx)); VW.ty = Math.min(my, Math.max(-my, VW.ty)); return { mx, my }; }
  function vwDraw() { if (VW.im) VW.im.style.transform = `translate3d(${VW.x.toFixed(1)}px, ${VW.y.toFixed(1)}px, 0) scale(${VW.s.toFixed(4)})`; }
  function vwTick() { const k = reduce ? 1 : 0.2; VW.s += (VW.ts - VW.s) * k; VW.x += (VW.tx - VW.x) * k; VW.y += (VW.ty - VW.y) * k; vwDraw();
    VW.raf = (Math.abs(VW.ts - VW.s) > 1e-4 || Math.abs(VW.tx - VW.x) + Math.abs(VW.ty - VW.y) > 0.2) ? requestAnimationFrame(vwTick) : 0; }
  const vwGo = () => { vwClamp(); if (!VW.raf) VW.raf = requestAnimationFrame(vwTick); };
  function phView(im, ar) {
    VW.im = im; VW.ar = ar; const b = vwBox();
    // a tall picture on a wide screen opens at about half way between the whole picture and the full width, looking a
    // little above the middle (mirror, lights); a picture close to the screen's shape opens filling the screen
    VW.ts = b.fill;                                                      // 30 Nov pm (user): full screen always; the visitor scrolls / drags up and down through the room VW.tx = 0; VW.ty = 1e9; const { my } = vwClamp(); VW.ty = my * 0.25;
    VW.s = VW.ts * 1.03; VW.x = VW.tx; VW.y = VW.ty; vwDraw(); vwGo();     // a breath of settling as it appears
  }
  function vwZoom(f, cx, cy) {                                          // zoom about a screen point (the cursor / the pinch centre)
    const r = photoEl.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2, s0 = VW.ts;
    VW.ts = s0 * f; vwClamp(); const k = VW.ts / s0; VW.tx = px - (px - VW.tx) * k; VW.ty = py - (py - VW.ty) * k; vwGo(); }
  photoEl.addEventListener('wheel', e => { if (!PH.sc || !VW.im) return; e.preventDefault();
    if (e.ctrlKey) { vwZoom(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); return; }   // a touchpad pinch zooms
    VW.ty -= e.deltaY * (e.deltaMode === 1 ? 18 : 1); VW.tx -= e.deltaX * (e.deltaMode === 1 ? 18 : 1); vwGo(); }, { passive: false });   // the wheel moves up / down through the room
  photoEl.addEventListener('dblclick', e => { if (!PH.sc || !VW.im) return; const b = vwBox(); vwZoom((VW.ts > b.fill * 1.05 ? 1 : b.fill * 1.6) / VW.ts, e.clientX, e.clientY); });
  {
    const pts = new Map(); let x0 = 0, y0 = 0, tx0 = 0, ty0 = 0, d0 = 0, s0 = 1, moved = false, edge = { l: false, r: false };
    photoEl.addEventListener('pointerdown', e => {
      if (!PH.sc || !VW.im || e.target.closest('button')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); photoEl.setPointerCapture(e.pointerId); photoEl.classList.add('is-drag'); $('#lookHint').classList.add('is-gone');
      if (pts.size === 1) { x0 = e.clientX; y0 = e.clientY; tx0 = VW.tx; ty0 = VW.ty; moved = false; const { mx } = vwClamp(); edge = { l: VW.tx >= mx - 1, r: VW.tx <= -mx + 1 }; }
      if (pts.size === 2) { const [a, b] = [...pts.values()]; d0 = Math.hypot(a.x - b.x, a.y - b.y); s0 = VW.ts; }
    });
    photoEl.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (d0 > 10) vwZoom(s0 * d / d0 / VW.ts, (a.x + b.x) / 2, (a.y + b.y) / 2); moved = true; return; }
      const dx = e.clientX - x0, dy = e.clientY - y0; if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      VW.tx = tx0 + dx; VW.ty = ty0 + dy; vwGo();
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return; const was = pts.size; pts.delete(e.pointerId); if (!pts.size) photoEl.classList.remove('is-drag');
      if (was !== 1) { if (pts.size === 1) { const [p] = [...pts.values()]; x0 = p.x; y0 = p.y; tx0 = VW.tx; ty0 = VW.ty; } return; }
      const dx = e.clientX - x0; if (moved && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - y0) * 1.4 && ((dx < 0 && edge.r) || (dx > 0 && edge.l))) photoGo(PH.i + (dx < 0 ? 1 : -1));   // past the edge: next / previous view
    };
    photoEl.addEventListener('pointerup', up); photoEl.addEventListener('pointercancel', up);
    addEventListener('resize', () => { if (VW.im && PH.sc) vwGo(); });
    addEventListener('keydown', e => { if (!PH.sc || S.mode !== 'interior') return; if (e.key === 'ArrowRight') photoGo(PH.i + 1); if (e.key === 'ArrowLeft') photoGo(PH.i - 1); });
  }
  // 30 Nov (user: "text after the picture"): a room's words arrive WITH its picture - half way through a walk / dissolve /
  // photo fade (capSet from walkStep), never after it; renderScene only re-writes them when they are not already there
  function capSet(sc, force) {
    const u = S.by[S.unit], T = curT(), cap = $('.caption'), key = (S.office ? 'off' : S.unit) + '|' + sc.id;
    if (cap.dataset.k === key && !force) return;
    cap.getAnimations().forEach(a => a.cancel()); cap.dataset.k = key;
    $('#capEyebrow').textContent = S.office ? `Offices · Rabdan Edition` : `Residence ${u.unit} · Level ${u.floor} · ${T.name}`;
    $('#capTitle').textContent = sc.name; $('#capLine').textContent = sc.line || '';
    cap.classList.remove('swap'); void cap.offsetWidth; cap.classList.add('swap');
  }
  function renderScene() {
    const u = S.by[S.unit], T = curT(), sc = T.scenes[S.scene];
    if (S.office) { $('#mini').hidden = true; root.classList.remove('has-mini'); } else renderMini(u, sc);
    capSet(sc);
    const nav = $('#rooms'); nav.textContent = '';
    if (!nav.dataset.wh) { nav.dataset.wh = 1; nav.addEventListener('wheel', e => { if (nav.scrollWidth > nav.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { nav.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false }); }   // 29 Nov: a mouse wheel scrolls the one-line room bar
    T.scenes.forEach((s, i) => { const b = el('button', 'room' + (i === S.scene ? ' is-on' : '')); b.append(el('sup', 'room-n', pad2(i + 1)), el('span', '', s.name));
      if (i === S.scene) b.setAttribute('aria-current', 'true'); b.addEventListener('click', () => walkTo(i)); nav.appendChild(b); });
    requestAnimationFrame(() => { const on = nav.querySelector('.is-on'); if (on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: on.offsetLeft - nav.clientWidth / 2 + on.offsetWidth / 2, behavior: reduce ? 'auto' : 'smooth' }); });
    spotsEl.textContent = ''; pano.pause = false; PH.shots = false; phClose.hidden = true; root.classList.remove('is-shots'); $('#capLine').hidden = false;
    if (isPhoto(sc)) photoShow(sc, !S.office && mirrorOf(u)); else photoHide();
    { const n = (!isPhoto(sc) && sc.shots) ? sc.shots.length : 0; shotsBtn.hidden = !n;
      if (n) { shotsBtn.querySelector('span').textContent = n > 1 ? `Designer's views \u00b7 ${n}` : `Designer's view`; phLoad(phSrc(sc.shots[0])); } }
    { const h = $('#lookHint'); if (h) { if (!h.dataset.t) h.dataset.t = h.textContent; h.textContent = isPhoto(sc) ? (phone() ? 'Drag to look up and down · pinch to zoom' : 'Scroll or drag to look up and down') : h.dataset.t; h.classList.remove('is-gone'); } }
    (isPhoto(sc) ? [] : (sc.links || [])).forEach(k => {
      const to = T.scenes.findIndex(s => s.id === k.to); if (to < 0) return;
      // a door label: a ring on the door itself and the room's name beside it; they arrive one after another
      const b = el('button', 'spot'); b.dataset.yaw = k.yaw; b.dataset.pitch = k.pitch || 0; b.style.setProperty('--i', spotsEl.children.length);
      b.append(el('i', 'spot-ring'), el('span', 'spot-lbl', (k.label || T.scenes[to].name) + (EDIT ? ` ${k.yaw}\u00b0` : '')));
      b.addEventListener('click', () => walkTo(to, k)); spotsEl.appendChild(b);
      b.addEventListener('pointerenter', () => { pano.pause = true; }); b.addEventListener('pointerleave', () => { pano.pause = false; });   // a label never slides away from the pointer
    });
    notify(); pano.onframe = placeSpots; pano.drift = (EDIT || isPhoto(sc)) ? 0 : 0.021;     // radians a second when left alone
    (sc.links || []).forEach(k => { const t = T.scenes.find(s => s.id === k.to); if (t) { if (isPhoto(t)) phLoad(phSrc(t.photos[0])); else RabdanPano.load(panoSrc(t)).catch(() => {}); } });   // have the next rooms ready
    primeNext(T, sc);
    T.scenes.filter(isPhoto).forEach(t => phLoad(phSrc(t.photos[0])));
  }
  // 28 Nov: the rooms you can walk to next are also uploaded to the graphics card ahead, a strip per frame once the room has settled,
  // so a walk starts the moment you click (an 8K upload used to stall the first frames of every move)
  let primeT = 0, primeGen = 0;
  function primeNext(T, sc) {
    clearTimeout(primeT); const gen = ++primeGen; if (!pano || !pano.prime) return;
    const want = (sc.links || []).map(k => T.scenes.find(s => s.id === k.to)).filter(t => t && !isPhoto(t) && t.pano).map(panoSrc);
    const nb = T.scenes[S.scene + 1]; if (nb && !isPhoto(nb) && nb.pano && !want.includes(panoSrc(nb))) want.push(panoSrc(nb));   // the next room on the bar too
    const list = want.slice(0, pano.gpuMax); pano.keep(list);
    primeT = setTimeout(function go() { if (S.mode !== 'interior') return; if (pano.busy) { primeT = setTimeout(go, 400); return; }
      list.reduce((p, u) => p.then(() => (S.mode === 'interior' && gen === primeGen && !pano.busy) ? pano.prime(u) : null), Promise.resolve()); }, 1300);   // a newer room's chain replaces this one
  }
  function placeSpots() {
    miniTurn();
    const w = interior.clientWidth, h = interior.clientHeight;
    for (const b of spotsEl.children) {
      const p = pano.busy ? null : pano.project(+b.dataset.yaw, +b.dataset.pitch);
      if (!p || p[0] < -0.1 || p[0] > 1.1 || p[1] < -0.1 || p[1] > 1.1) { b.style.opacity = 0; b.style.pointerEvents = 'none'; continue; }
      // 28 Nov: labels fade out softly near the frame and never sit on the top bar or the room bar
      const sx = p[0] * w, sy = p[1] * h, fade = clamp(Math.min(sx - 8, w - sx - 8) / 70, 0, 1) * clamp((sy - 78) / 46, 0, 1) * clamp((h - 96 - sy) / 46, 0, 1);
      if (fade < 0.05) { b.style.opacity = 0; b.style.pointerEvents = 'none'; continue; }
      b.style.opacity = fade.toFixed(2); b.style.pointerEvents = fade > 0.5 ? 'auto' : 'none';
      // the ring sits on the door; the name reads to its right, or to its left near the right edge, always whole on screen
      const bw = b.offsetWidth || 140, R = (b.firstElementChild.offsetWidth || 34) / 2, px = p[0] * w, flip = px + bw - R > w - 10;
      if (flip !== b.classList.contains('is-flip')) b.classList.toggle('is-flip', flip);
      const x = clamp(flip ? px - bw + R : px - R, 10, w - bw - 10);
      b.style.transform = `translate(${x.toFixed(1)}px, ${(p[1] * h).toFixed(1)}px) translateY(-50%)`;
    }
  }
  // arriving heading: an explicit 'arrive' wins; otherwise the direction of travel, i.e. the next room's door back to here, turned round
  function arriveOf(T, from, next, link) {
    if (link && link.arrive != null) return link.arrive;
    const back = (next.links || []).find(k => k.to === from.id);
    return back ? wrap(back.yaw + 180) : (next.yaw || 0);
  }
  const dip = $('#dip');
  async function walkTo(i, link) {
    const T = curT();
    if (i === S.scene || pano.busy || S.busy) return;
    S.busy = true;                                                              // one move at a time: a double click or Back during a walk must wait
    try { await walkStep(T, i, link); } finally { S.busy = false; }
  }
  async function walkStep(T, i, link) {
    const cur = T.scenes[S.scene], next = T.scenes[i];
    if (!link) link = (cur.links || []).find(k => k.to === next.id);           // the room bar walks through a real door when there is one
    const cap = $('.caption');                                                  // the old room's words leave as you set off; the new ones arrive with the room
    if (!reduce) cap.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-8px)' }], { duration: 360, easing: E_IN, fill: 'forwards' });
    try {
      shotsCloseNow(); shotsBtn.hidden = true;
      pano.maxFov = lensOf(next) + 3;
      fetching(isPhoto(next) ? phLoad(next.photos[0].small || phSrc(next.photos[0])) : RabdanPano.load(panoSrc(next)).catch(() => {}));
      const mid = () => capSet(next);                                       // the new room's words arrive as its picture does
      if (link && !isPhoto(next) && !isPhoto(cur)) await pano.walk(panoSrc(next), { via: link.yaw, yaw: arriveOf(T, cur, next, link), pitch: next.pitch || 0, home: lensOf(next), mid });
      else if (isPhoto(next) || isPhoto(cur)) {                              // 28 Nov: a photograph room cross-fades over the moving 360 (no cream flash)
        const pic = isPhoto(next) ? phLoad(next.photos[0].small || phSrc(next.photos[0])) : RabdanPano.load(panoSrc(next)); pano.busy = true;
        if (isPhoto(next)) {
          await pic;
          if (isPhoto(cur)) { photoShow(next, !S.office && mirrorOf(S.by[S.unit])); mid(); await wait(reduce ? 0 : 420); }   // photo to photo: the pictures cross-fade on the same layer
          else {
            pano.zoom(pano.fov, pano.fov - 6, 900).catch(() => {});
            photoEl.style.opacity = '0'; photoShow(next, !S.office && mirrorOf(S.by[S.unit]));
            setTimeout(mid, reduce ? 0 : 250);
            if (!reduce) await anim(photoEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: E_INOUT });
            photoEl.getAnimations().forEach(a => a.cancel()); photoEl.style.opacity = ''; pano.stop();
          }
        } else {
          await pic; await pano.show(panoSrc(next), next.yaw || 0, next.pitch || 0); pano.setFov(lensOf(next) + 3); pano.zoom(lensOf(next) + 3, lensOf(next), 1100).catch(() => {});
          setTimeout(mid, reduce ? 0 : 220);
          if (!reduce) await anim(photoEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 650, easing: E_INOUT });
          photoHide(); photoEl.getAnimations().forEach(a => a.cancel()); photoEl.style.opacity = '';
        }
        pano.busy = false;
      }
      else if (reduce) {                                                      // no door between them, reduced motion: a plain change
        await pano.show(panoSrc(next), next.yaw || 0, next.pitch || 0); pano.setFov(lensOf(next)); mid();
      }
      else {                                                                  // 28 Nov: no door between them: a camera dissolve, never a walk through a wall, never a cream flash
        await pano.dissolve(panoSrc(next), { yaw: next.yaw || 0, pitch: next.pitch || 0, home: lensOf(next), mid });
      }
    }
    catch (err) { console.error(err); pano.busy = false; photoEl.style.opacity = ''; dip.getAnimations().forEach(a => a.cancel()); cap.getAnimations().forEach(a => a.cancel()); return; }
    S.scene = i; renderScene(); if (EDIT) editShow();
  }

  /* ───────── ?edit=1: calibration. Click the room to read yaw / pitch; H copies the current heading as the room's first look ───────── */
  let editBox = null, editLast = null;
  function editShow() {
    if (!EDIT || !pano || S.mode !== 'interior') return;
    const T = typeOf(S.by[S.unit]), sc = T.scenes[S.scene];
    editBox.textContent = `${S.by[S.unit].type} / ${sc.id}   view ${wrap(pano.yaw * 180 / Math.PI).toFixed(1)}\u00b0   first look ${sc.yaw || 0}\u00b0` + (editLast ? `   click yaw ${editLast[0].toFixed(1)} pitch ${editLast[1].toFixed(1)}` : '');
  }
  function editWire() {
    editBox = el('div', 'edit-box'); interior.appendChild(editBox);
    let d = null; const c = $('#pano');
    c.addEventListener('pointerdown', e => { d = [e.clientX, e.clientY]; });
    c.addEventListener('pointerup', e => { if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 5) return;
      const r = c.getBoundingClientRect(); editLast = pano.unproject((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      const sc = typeOf(S.by[S.unit]).scenes[S.scene];
      console.log(`[edit] ${S.by[S.unit].type}/${sc.id}  yaw ${editLast[0].toFixed(1)}  pitch ${editLast[1].toFixed(1)}`); editShow(); });
    addEventListener('keydown', e => { if (S.mode !== 'interior' || !pano) return;
      if (e.key === 'h' || e.key === 'H') { const sc = typeOf(S.by[S.unit]).scenes[S.scene]; const y = +wrap(pano.yaw * 180 / Math.PI).toFixed(0);
        console.log(`[edit] first look for ${S.by[S.unit].type}/${sc.id}: "yaw": ${y}`); try { navigator.clipboard.writeText(String(y)); } catch (err) {} } });
    setInterval(editShow, 250);
  }

  /* ───────── register ───────── */
  const modal = $('#modal');
  function openModal() {
    const u = S.by[S.unit];
    $('#modalSub').textContent = u ? `Residence ${u.unit} · Level ${u.floor} · ${typeName(u.type)}` : S.part === 'off' ? `Offices · Level ${S.osel}` : 'Tell us where to reach you and our team will be in touch.';
    $('#modalNote').hidden = true; modal.classList.add('is-open'); modal.setAttribute('aria-hidden', 'false');
  }
  const closeModal = () => { modal.classList.remove('is-open'); modal.setAttribute('aria-hidden', 'true'); };
  async function submit(e) {
    e.preventDefault(); const form = e.target, note = $('#modalNote');
    if (!form.reportValidity()) return;
    const u = S.by[S.unit];
    const body = { ...Object.fromEntries(new FormData(form)), unit: S.unit, level: u ? u.floor : null, type: u ? u.type : null, project: S.data.project.name };
    root.dispatchEvent(new CustomEvent('rabdan:register', { detail: body, bubbles: true }));
    note.hidden = false;
    if (!S.data.registerEndpoint) {                                  // no form address yet: say thank you without pretending it was sent; the host page can listen for 'rabdan:register'
      const first = String(body.name || '').trim().split(/\s+/)[0];
      note.textContent = `Thank you${first ? ', ' + first : ''}. Online registration opens shortly; in the meantime our sales team will be glad to help with ${u ? 'residence ' + u.unit : 'any residence'}.`;
      console.info('[rabdan] registerEndpoint is empty in data/tour.json, so the enquiry was not sent', body); return; }
    try {
      const r = await fetch(S.data.registerEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      note.textContent = r.ok ? 'Thank you. Our team will be in touch shortly.' : 'Sorry, that did not go through. Please try again.';
      if (r.ok) form.reset();
    } catch { note.textContent = 'Sorry, that did not go through. Please try again.'; }
  }

  /* ───────── browser Back stays in the site: one history step per level, home and room ───────── */
  const hist = {
    snap() { return { rabdan: 1, mode: S.mode === 'interior' ? 'room' : 'tower', lv: S.stage === 'plan' ? (S.part === 'off' ? S.osel : S.level) : null, unit: S.unit || null, part: S.part, office: S.office }; },
    url(st) { const q = new URLSearchParams(location.search); if (st.unit) q.set('unit', st.unit); else q.delete('unit'); const t = q.toString(); return location.pathname + (t ? '?' + t : ''); },
    push() { if (hist.busy) return; const st = hist.snap(); st.depth = ((history.state && history.state.depth) || 0) + 1; try { history.pushState(st, '', hist.url(st)); } catch (e) {} },
    replace() { if (hist.busy) return; const st = hist.snap(); st.depth = (history.state && history.state.depth) || 0; try { history.replaceState(st, '', hist.url(st)); } catch (e) {} },
    back(fallback) { if (history.state && history.state.rabdan && history.state.depth > 0) history.back(); else { fallback(); hist.replace(); } },
    busy: false
  };
  async function applyState(st) {
    st = st && st.rabdan ? st : { mode: 'tower', lv: null, unit: null };
    hist.busy = true;
    try {
      for (let i = 0; i < 400 && S.busy; i++) await wait(50);                  // let a running move finish first (a slow first room on a phone can take well over 2 s)
      if (S.mode === 'interior' && st.mode !== 'room') await leave();
      if ((st.part || 'res') !== S.part && S.mode === 'tower') setPart(st.part || 'res');
      if (S.part === 'off') {                                                 // the offices: tower, plan, rooms
        if (!st.lv && S.stage === 'plan') leavePlan(); else if (st.lv && S.stage !== 'plan') await openOffPlan(st.lv);
        if (st.mode === 'room' && st.office && S.mode !== 'interior') await enterOffices();
        return;
      }
      if (S.unit !== st.unit && !(st.mode === 'room')) await select(st.unit && S.by[st.unit] ? st.unit : null, true, true);
      if (!st.lv && S.stage === 'plan') leavePlan();
      else if (st.lv && S.stage !== 'plan' && S.mode === 'tower' && !st.unit) { if (S.browse !== 'floor') setBrowse('floor'); const r = root.getBoundingClientRect(); await enterPlan(st.lv, r.width / 2, r.height / 2); }
      if (st.mode === 'room' && S.mode !== 'interior' && st.unit && S.by[st.unit]) { if (S.unit !== st.unit) await select(st.unit, true, true); await enter(); }
    } finally { hist.busy = false; }
  }

  // 28 Nov: one step of the breadcrumb (tower / level plan / home); always from where you are, one move at a time
  async function nav(to) {
    for (let i = 0; i < 40 && S.busy; i++) await wait(50);
    if (S.busy) return;
    if (S.mode === 'interior') { if (to === 'room') return;
      if (to === 'unit' && history.state && history.state.mode === 'room' && history.state.depth > 0) { hist.back(leave); return; }   // the room's own history step: the next Back is never a dead press
      await leave(); if (to === 'unit') { hist.replace(); return; } }
    if (to === 'tower') { if (S.unit) await select(null, true, true); if (S.stage === 'plan') leavePlan(); }
    else if (to === 'level') {
      if (S.unit) await select(null, true, true);
      if (S.stage !== 'plan') { if (S.part === 'off') await openOffPlan(S.osel);
        else { if (S.browse !== 'floor') setBrowse('floor'); const r = root.getBoundingClientRect(), p = $('#panel').getBoundingClientRect(); await enterPlan(S.level, (p.left - r.left) / 2, r.height / 2); } }
    }
    hist.replace(); notify();
  }

  /* ───────── wiring ───────── */
  const TP = { k: null };                         // the target a finger has lit (first tap), opened by a second tap on it
  function wire() {
    let down = null, turned = false;
    viewsEl.addEventListener('pointerdown', e => { cancelAnimationFrame(slide); down = { x: e.clientX, y: e.clientY, id: e.pointerId, vx: VX() }; turned = false; });
    viewsEl.addEventListener('pointermove', e => {
      if (S.busy || S.mode !== 'tower') return;
      if (down && down.id === e.pointerId) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        let pull = dx;
        if (small() && !heroOn() && !turned && !S.turning && Math.abs(dx) > 8) { const v = V[S.view], want = down.vx + dx; place(v, want); pull = want - v.x; }   // pull = what is left once the picture is at its edge
        if (SCR.on) { scrubMove(dx, e.clientX); return; }
        if (heroOn() && !turned && Math.abs(dx) > (e.pointerType === 'mouse' ? 8 : 6) && Math.abs(dx) > Math.abs(dy) * 1.2 && scrubStart(e.clientX)) { turned = true; viewsEl.classList.add('is-drag'); try { viewsEl.setPointerCapture(e.pointerId); } catch (x) {} scrubMove(dx, e.clientX); return; }
        if (heroOn() && !turned && Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.3) { turned = true; viewsEl.classList.add('is-drag'); const d = dx > 0 ? 1 : -1; goView(S.view + d, d); return; }   // 1 Dec (user: "the turn videos run only with the arrows, not with the mouse"): mouse drag and finger swipe both play the real turn video, like the arrows (a drag during a turn queues the next side)
        if (!turned && Math.abs(pull) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) { turned = true; viewsEl.classList.add('is-drag'); goView(S.view + (pull < 0 ? 1 : -1), pull < 0 ? 1 : -1); }
        if (Math.abs(dx) > 8) { setHover(null); return; }
      }
      if (e.pointerType === 'mouse' && !S.turning) {
        if (S.part === 'off') { offHover(offAt(e.clientX, e.clientY), e); return; }
        if (S.browse === 'floor' && !S.unit) floorHover(unitAt(e.clientX, e.clientY), e); else setHover(unitAt(e.clientX, e.clientY), e);
      }
    });
    let wsum = 0, wlock = 0, wt = 0;
    viewsEl.addEventListener('wheel', e => {                         // 1 Dec: a sideways trackpad / Magic Mouse swipe turns the tower (real video)
      if (!heroOn() || S.mode !== 'tower' || S.stage === 'plan' || planOn() || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault(); const now = performance.now(); if (now - wt > 250) wsum = 0; wt = now;
      if (now < wlock || S.turning || S.busy) return; wsum += e.deltaX;
      if (Math.abs(wsum) > 60) { const d = wsum < 0 ? 1 : -1; wsum = 0; wlock = now + 900; goView(S.view + d, d); }
    }, { passive: false });
    const up = e => {
      viewsEl.classList.remove('is-drag');
      if (SCR.on) { down = null; scrubEnd(); return; }
      const tapped = down && !turned && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8 && !S.busy && !S.turning;
      // 30 Nov (user, iPad): a finger is not a precise pointer - the first tap lights the home / level and names it, a second
      // tap on the same one opens it; a tap on empty sky clears it. (Phones keep their own flow for now.)
      const pre = tapped && e.pointerType !== 'mouse', asM = { pointerType: 'mouse', clientX: e.clientX, clientY: e.clientY };
      const uT = (x, y) => (small() && !(S.browse === 'floor' && !S.unit)) ? unitNear(x, y) : unitAt(x, y);          // phones: the nearest home to a fingertip
      if (pre) { const k = S.part === 'off' ? 'o' + offAt(e.clientX, e.clientY) : (S.browse === 'floor' && !S.unit) ? 'f' + ((S.by[unitAt(e.clientX, e.clientY)] || {}).floor || '') : 'u' + (uT(e.clientX, e.clientY) || '');
        const lit = S.part === 'off' ? S.olev != null && 'o' + S.olev === k : (S.browse === 'floor' && !S.unit) ? S.hfloor != null && 'f' + S.hfloor === k : S.hover != null && 'u' + S.hover === k;
        if (!(lit && TP.k === k)) { TP.k = k; const u = (S.browse === 'floor' && !S.unit) ? unitAt(e.clientX, e.clientY) : uT(e.clientX, e.clientY);
          if (S.part === 'off') offHover(offAt(e.clientX, e.clientY), asM); else if (S.browse === 'floor' && !S.unit) floorHover(u, asM); else setHover(u, asM);
          if (!tip.hidden) tip.append(el('span', 'tip-hint', 'Tap again to open')); else TP.k = null;
          down = null; return; }
        TP.k = null; }
      if (tapped && S.part === 'off') {
        const lv = offAt(e.clientX, e.clientY); if (lv) { S.osel = lv; S.olev = null; openOffPlan(lv); } down = null; return;
      }
      if (tapped) {
        const u = (e.pointerType !== 'mouse' && small() && !(S.browse === 'floor' && !S.unit)) ? unitNear(e.clientX, e.clientY) : unitAt(e.clientX, e.clientY), r0 = root.getBoundingClientRect();
        if (pre) { tip.hidden = true; if (S.browse === 'floor' && !S.unit) S.hfloor = null; }
        if (u && S.browse === 'floor' && !S.unit) enterPlan(S.by[u].floor, e.clientX - r0.left, e.clientY - r0.top); else if (u) select(u, false);
      }
      down = null;
    };
    viewsEl.addEventListener('pointerup', up); viewsEl.addEventListener('pointercancel', () => { down = null; viewsEl.classList.remove('is-drag'); if (SCR.on) scrubEnd(); });
    viewsEl.addEventListener('pointerleave', e => { if (e.pointerType !== 'mouse') return; if (S.part === 'off') { S.olev = null; paint(); tip.hidden = true; return; } setHover(null); if (S.browse === 'floor' && S.stage === 'tower') { S.hfloor = null; paint(); tip.hidden = true; } });
    $('#planBack').addEventListener('click', () => { if (S.mode !== 'tower') return; hist.back(() => { if (S.unit) select(null, true, true); leavePlan(); }); });

    document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => setBrowse(b.dataset.m)));
    document.querySelectorAll('.part').forEach(b => b.addEventListener('click', () => setPart(b.dataset.p)));
    const offStep = d => { const L = (S.data.offices || {}).levels || [1]; S.osel = clamp(S.osel + d, L[0], L[L.length - 1]); if (S.stage === 'plan') openOffPlan(S.osel, true); else { renderOffices(); paint(); } };
    $('#offUp').addEventListener('click', () => offStep(1)); $('#offDown').addEventListener('click', () => offStep(-1));
    $('#offPlanBtn').addEventListener('click', () => openOffPlan(S.osel));
    $('#offTourBtn').addEventListener('click', enterOffices);
    $('#ocEnter').addEventListener('click', () => { const z = offZone(S.ozone); if (z && !S.busy) enterOffices(z.scene, z.photo); });
    $('#ocAll').addEventListener('click', () => { S.ozone = null; floorPaint(); renderOffices(); });
    $('#offRegister').addEventListener('click', openModal);
    const fs = $('#floorStage');
    fs.addEventListener('pointermove', e => {
      const u = floorUnitAt(e.clientX, e.clientY);
      if (u !== S.fhover) { S.fhover = u; fpic.classList.toggle('is-over', !!u); floorPaint(); }
      cursorHot(!!u && u !== S.unit);
      if (u && e.pointerType === 'mouse' && FL.lv === 'off') { const z = offZone(u), r = root.getBoundingClientRect(); tip.hidden = !z; if (z) { tip.innerHTML = '';
        tip.append(el('b', '', z.name), `about ${z.m2} m\u00b2 `, el('i', '', '\u00b7 ' + (z.use || '')));
        tip.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top - 30}px) translate(-50%, -100%)`; } }
      else if (u && e.pointerType === 'mouse') planTip(u, e.clientX, e.clientY); else if (e.pointerType === 'mouse' || !TP.k) tip.hidden = true;
    });
    function planTip(u, cx, cy) { const uu = S.by[u], r = root.getBoundingClientRect(); tip.hidden = false;
        if (tip.dataset.u !== u) { tip.innerHTML = ''; tip.dataset.u = u; const c = cpOf(u);           // the home's own colour plan rides along with the pointer
          if (c) { prefetch(cpSrc(c)); const im = el('img', 'tip-plan'); im.alt = ''; im.style.aspectRatio = `${c.w} / ${c.h}`; im.onload = () => im.classList.add('is-in'); im.src = c.small; tip.append(im); }
          const line = el('span', 'tip-line'); line.append(el('b', '', u), `${typeLabel(uu)} · Level ${uu.floor} `, el('i', '', '· ' + (STATUS[uu.status] || uu.status))); tip.append(line); }
        tip.style.transform = `translate(${cx - r.left}px, ${cy - r.top - 30}px) translate(-50%, -100%)`; }
    {   // 28 Nov, touch screens: a vertical swipe on the plan goes up or down a level, like a lift; two fingers zoom the plan, one finger then moves it;
        // a double tap zooms in on that spot (or back out). Any of these is never taken for a tap on a home.
      const pts = new Map(); let sw = null, g = null, lastTap = 0;
      const base = () => [parseFloat(fpic.style.left) || 0, parseFloat(fpic.style.top) || 0];
      const zoomAt = (s1, mx, my, s0 = PZ.s, x0 = PZ.x, y0 = PZ.y) => { const [bx, by] = base(), lx = (mx - bx - x0) / s0, ly = (my - by - y0) / s0;
        PZ.s = clamp(s1, 1, 3.2); PZ.x = mx - bx - lx * PZ.s; PZ.y = my - by - ly * PZ.s; pzClamp(); pzApply(); };
      const local = e => { const r = fs.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      fs.addEventListener('pointerdown', e => { fs.dataset.touch = e.pointerType === 'mouse' ? '0' : '1'; if (e.pointerType === 'mouse') return; pts.set(e.pointerId, local(e));
        if (pts.size === 1) sw = { x: e.clientX, y: e.clientY, t: performance.now(), px: PZ.x, py: PZ.y, moved: false };
        if (pts.size === 2) { const [a, b] = [...pts.values()]; g = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, s: PZ.s, x: PZ.x, y: PZ.y, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; sw = null; } });
      fs.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, local(e));
        if (pts.size === 2 && g) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          zoomAt(g.s * d / g.d, g.m[0], g.m[1], g.s, g.x, g.y); PZ.x += m[0] - g.m[0]; PZ.y += m[1] - g.m[1]; pzClamp(); pzApply(); fs.dataset.swiped = '1'; }
        else if (pts.size === 1 && sw && PZ.s > 1.01) { const dx = e.clientX - sw.x, dy = e.clientY - sw.y; if (Math.hypot(dx, dy) > 6) sw.moved = true;
          PZ.x = sw.px + dx; PZ.y = sw.py + dy; pzClamp(); pzApply(); } });
      const up = e => { if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId);
        if (g) { if (pts.size < 2) { g = null; sw = null; setTimeout(() => delete fs.dataset.swiped, 350); } return; }
        if (!sw) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y, dt = performance.now() - sw.t, moved = sw.moved; sw = null;
        if (moved) { fs.dataset.swiped = '1'; setTimeout(() => delete fs.dataset.swiped, 350); return; }
        if (PZ.s <= 1.01 && Math.abs(dy) > 48 && Math.abs(dy) > Math.abs(dx) * 1.6 && dt < 700 && S.stage === 'plan' && !S.busy) {
          fs.dataset.swiped = '1'; setTimeout(() => delete fs.dataset.swiped, 350);
          if (FL.lv === 'off') $(dy < 0 ? '#offUp' : '#offDown').click(); else setLevel(S.level + (dy < 0 ? 1 : -1)); return; }
        const now = performance.now();
        if (Math.hypot(dx, dy) < 10 && now - lastTap < 280) { lastTap = 0; const [mx, my] = local(e);         // double tap: zoom in here, or back out
          if (!reduce) fpic.animate([{ transform: fpic.style.transform || 'none' }, { transform: PZ.s > 1.01 ? 'none' : `translate(${mx - base()[0] - (mx - base()[0]) * 2.2}px, ${my - base()[1] - (my - base()[1]) * 2.2}px) scale(2.2)` }], { duration: 420, easing: E_OUT });
          if (PZ.s > 1.01) pzReset(); else zoomAt(2.2, mx, my); fs.dataset.swiped = '1'; setTimeout(() => delete fs.dataset.swiped, 350); }
        else lastTap = now; };
      fs.addEventListener('pointerup', up); fs.addEventListener('pointercancel', e => { pts.delete(e.pointerId); g = null; sw = null; });
    }
    fs.addEventListener('pointerleave', e => { if (e.pointerType !== 'mouse' && TP.k) return; S.fhover = null; tip.hidden = true; tip.dataset.u = ''; floorPaint(); cursorHot(false); });
    let tapT = 0;
    fs.addEventListener('click', e => { if (fs.dataset.swiped) return; const u = floorUnitAt(e.clientX, e.clientY); if (!u || S.busy) return;
      if (fs.dataset.touch === '1') { clearTimeout(tapT); tapT = setTimeout(() => { if (fs.dataset.swiped || S.busy) return; if (FL.lv === 'off') { pickOffice(u); return; }
        if (TP.k !== 'p' + u) { TP.k = 'p' + u; S.fhover = u; fpic.classList.add('is-over'); floorPaint(); tip.dataset.u = ''; planTip(u, e.clientX, e.clientY); tip.append(el('span', 'tip-hint', 'Tap again to open')); return; }   // iPad: first tap lights + names it
        TP.k = null; tip.hidden = true; select(u, false); }, 290); return; }   // touch: a second tap within 0.29 s zooms instead
      if (FL.lv === 'off') { pickOffice(u); return; }
      select(u, false); });
    $('#rotPrev').addEventListener('click', () => goView(S.view - 1, -1));
    $('#rotNext').addEventListener('click', () => goView(S.view + 1, 1));
    $('#availOnly').addEventListener('change', e => { S.availOnly = e.target.checked; renderBrowse(); paint(); floorTint(); });
    $('#levelUp').addEventListener('click', () => setLevel(S.level + 1));
    $('#levelDown').addEventListener('click', () => setLevel(S.level - 1));
    $('#cardClose').addEventListener('click', () => hist.back(() => select(null, true, true)));
    $('#picBack').addEventListener('click', () => hist.back(() => select(null, true, true)));
    addEventListener('resize', () => { $('#picBack').hidden = !S.unit || !small(); });
    $('#enterBtn').addEventListener('click', enter);
    $('#backBtn').addEventListener('click', () => hist.back(leave));
    addEventListener('popstate', e => applyState(e.state));
    $('#cardRegister').addEventListener('click', openModal);
    $('#registerBtn').addEventListener('click', openModal);
    $('#modalClose').addEventListener('click', closeModal);
    modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
    $('#registerForm').addEventListener('submit', submit);
    $('#pano').addEventListener('pointerdown', () => { $('#lookHint').classList.add('is-gone'); CUR.dragged = true; cursorLabel(''); }, { once: true });
    $('#pano').addEventListener('pointerenter', () => { if (!CUR.dragged && S.mode === 'interior') cursorLabel('Drag'); });
    $('#pano').addEventListener('pointerleave', () => cursorLabel(''));
    interior.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && pano && !pano.held) pano.idle = Math.min(pano.idle, 2.5); }, { passive: true });   // the slow auto-turn waits while the hand is on the room

    addEventListener('keydown', e => {
      if (e.target.matches && e.target.matches('input')) { if (e.key === 'Escape') closeModal(); return; }
      if (modal.classList.contains('is-open')) { if (e.key === 'Escape') closeModal(); return; }
      if (S.mode === 'tower') {
        if (e.key === 'ArrowRight') goView(S.view + 1, 1); else if (e.key === 'ArrowLeft') goView(S.view - 1, -1);
        else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && S.part === 'off') { e.preventDefault(); $(e.key === 'ArrowUp' ? '#offUp' : '#offDown').click(); }
        else if (e.key === 'ArrowUp' && !S.unit) { e.preventDefault(); setLevel(S.level + 1); }
        else if (e.key === 'ArrowDown' && !S.unit) { e.preventDefault(); setLevel(S.level - 1); }
        else if (e.key === 'Escape' && S.unit) hist.back(() => select(null, true, true));
        else if (e.key === 'Enter' && S.unit && !(e.target.matches && e.target.matches('button'))) enter();
      } else if (e.key === 'Escape') hist.back(leave);
      else if (pano && !pano.busy && !PH.sc && e.key.startsWith('Arrow')) { e.preventDefault();   // on a photo the arrows page the photos only
        pano.turn(e.key === 'ArrowLeft' ? -14 : e.key === 'ArrowRight' ? 14 : 0, e.key === 'ArrowUp' ? 8 : e.key === 'ArrowDown' ? -8 : 0); }
    });
    [root, $('.tower'), interior].forEach(n => n.addEventListener('scroll', () => { n.scrollTop = 0; n.scrollLeft = 0; }));
    let rz = 0, lastW = innerWidth; addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => {
      if (innerWidth !== lastW) { lastW = innerWidth; V.forEach(v => v.px = null); } layout(); paint(); if (S.stage === 'plan') { floorLayout(); floorTint(); } if (planOn()) unitLayout();
      if (pano && S.mode === 'interior' && !pano.busy) { const f = lensOf(curScene()); pano.maxFov = f + 3; pano.tfov = f; }   // turning the phone re-fits the lens
      if (small()) renderBrowse(); }); });
    if (EDIT) editWire();
    cursorWire(); sheetWire();
  }

  async function start() {
    loaderWire(); const t0 = performance.now();
    const [tour, csv, cp] = await Promise.all([fetch('data/tour.json', { cache: 'no-cache' }).then(r => r.json()), fetch('data/units.csv', { cache: 'no-cache' }).then(r => r.text()),
      fetch('data/colorplans.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null)]);
    S.data = tour; S.cp = cp; S.units = parseCsv(csv); S.units.forEach(u => S.by[u.unit] = u); setProg(0.4);
    S.view = Math.max(0, tour.views.findIndex(v => v.name === tour.default_view));
    try { const k = localStorage.getItem('rabdan-look'); if (k && (tour.looks || []).some(l => l.key === k) && !tour.views.every(v => HERO[v.name])) S.look = k; } catch (e) {}
    renderLooks(); root.dataset.look = S.look;
    buildViews(); wire(); findWire(); setSheet(false);
    // 30 Nov (user): the curtain stays down until the tower films are in memory (real progress on the hairline, a percentage under it)
    const film = heroOn() && !LITE ? (clearTimeout(LD.t), LD.p = 0, setProg(0.04), heroPreload(p => setProg(0.04 + 0.96 * p))).catch(e => console.warn('films', e)) : null;
    root.addEventListener('rabdan:view', heroSync); document.addEventListener('visibilitychange', heroSync);
    if (FINE && !reduce) {                                            // 30 Nov: a breath of depth - the living tower leans a few pixels with the mouse
      let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
      const step = () => { cx += (tx - cx) * 0.05; cy += (ty - cy) * 0.05; const v = V[S.view]; if (v) V.forEach(w => { w.node.style.translate = w === v ? `${cx.toFixed(2)}px ${cy.toFixed(2)}px` : ''; });
        raf = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.05 ? requestAnimationFrame(step) : 0; };
      root.addEventListener('pointermove', e => { if (S.mode !== 'tower' || S.stage === 'plan' || planOn() || HT.on) return; const r = root.getBoundingClientRect();
        tx = -((e.clientX - r.left) / r.width - 0.5) * 14; ty = -((e.clientY - r.top) / r.height - 0.5) * 8; if (!raf) raf = requestAnimationFrame(step); });
    }
    S.browse = (small() || phone()) ? 'floor' : 'apartment'; root.dataset.browse = S.browse;              // phones start By floor: a whole level is a target a finger can hit
    document.querySelectorAll('.mode').forEach(b => b.classList.toggle('is-on', b.dataset.m === S.browse));
    render(); layout();
    const v = V[S.view]; await loadView(v); if (v.img.decode) await v.img.decode().catch(() => {});
    if (film) { await Promise.race([film, wait(240000)]); V.forEach(x => { const vd = x.vid; if (vd && vd.getAttribute('src') && !vd.src.startsWith('blob:')) vd.src = heroLoop(x); }); }   // decoded before the curtain lifts: the first frame of the fly-in is never a half-drawn picture
    setProg(1); clearTimeout(LD.t);
    // 28 Nov: the wordmark always gets its moment (letters come into focus, a short hold), however fast the line is; then the curtain lifts
    await wait(reduce ? 0 : Math.max(320, 1750 - (performance.now() - t0)));
    v.node.classList.add('is-on'); updateRotor(); layout(); paint();
    root.classList.remove('is-loading'); setTimeout(() => { const l = $('.loader'); if (l) l.hidden = true; }, 2200);   // 1 Dec: the curtain never stays in the way of a touch, even if its fade stalls
    root.dataset.plan = '0'; root.dataset.stage = 'tower'; root.dataset.part = S.part; syncPaper(); unitLayout();
    if (!reduce) {                                   // opening: the tower settles into focus, then the panel and controls arrive
      const soft = 'cubic-bezier(.2, .7, .2, 1)';
      // the tower settles out of a slow push (no blur on phones), the panel glides in and its lines arrive one by one, then the controls
      const mob = small();
      // ONE camera move onto the tower: it starts a little close and low, out of focus, and settles in a single long ease while the curtain lifts.
      // The building has the first beat to itself; the panel and the controls arrive once it has nearly settled.
      v.node.animate(mob ? [{ transform: 'translateY(2%) scale(1.1)', opacity: 0.55 }, { opacity: 1, offset: 0.35 }, { transform: 'none', opacity: 1 }]
        : [{ transform: 'translateY(2.4%) scale(1.11)', filter: 'blur(7px)' }, { filter: 'blur(0px)', offset: 0.5 }, { transform: 'none', filter: 'blur(0px)' }],
        { duration: 2600, easing: 'cubic-bezier(.2, .75, .15, 1)' });
      // 'translate' adds to the panel's own placement (centred on desktop, pinned on short landscape phones, a sheet on upright ones)
      $('#panel').animate([{ opacity: 0, translate: mob ? '0 46px' : '40px 0' }, { opacity: 1, translate: '0 0' }], { duration: 1200, delay: 950, easing: E_OUT, fill: 'backwards' });
      stagger($('#browse'), { delay: 1100, step: 50, y: 14 });
      [$('.bar'), Q.get('unit') ? null : $('.rotor'), $('#looks')].forEach((n, i) => n && n.animate([{ opacity: 0, translate: n.matches('.rotor') ? '0 12px' : '0 -8px' }, { opacity: 1, translate: '0 0' }], { duration: 1000, delay: 1250 + i * 140, easing: E_OUT, fill: 'backwards' }));
    }
    try { history.replaceState({ rabdan: 1, mode: 'tower', lv: null, unit: null, depth: 0 }, '', hist.url({ unit: null })); } catch (e) {}
    const want = Q.get('unit');
    if (want && S.by[want]) select(want);
    // the other three sides (and their ID maps) load after the opening has settled, one at a time, so the first move stays smooth
    setTimeout(() => V.reduce((p, x) => p.then(() => new Promise(r => (window.requestIdleCallback || setTimeout)(r, { timeout: 900 }))).then(() => loadView(x).catch(() => {})).then(() => wait(300)), Promise.resolve()), reduce ? 0 : 3000);
  }
  start().catch(err => { console.error(err); $('.loader span').textContent = location.protocol === 'file:' ? 'Open with “Open Tour.command”' : 'Could not load the tour'; });
})();
