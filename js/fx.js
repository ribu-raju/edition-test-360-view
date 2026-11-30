/* Rabdan Edition tour — experience layer (28 Nov).
   A calm breadcrumb in the top bar (Residences / Level 08 / Residence 821 / Living room), every step but the last one clickable,
   and back buttons that say where they go. Reads the tour's state (root.__tour) and moves with its nav(); no dependencies. */
(() => {
  'use strict';
  const root = document.getElementById('tour'); if (!root) return;
  const $ = s => root.querySelector(s);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = () => matchMedia('(orientation: portrait), (max-width: 640px)').matches;
  const pad2 = n => String(n).padStart(2, '0');
  const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };

  const nav = el('nav', 'crumbs'); nav.setAttribute('aria-label', 'Where you are');
  const list = el('ol'); nav.appendChild(list);
  const left = $('.bar-left'); if (left) left.appendChild(nav);
  let last = '';

  function steps(T) {
    const S = T.S, out = [], room = S.mode === 'interior';
    if (S.part === 'off' || S.office) {
      const deep = S.stage === 'plan' || room;
      if (!deep) return out;
      out.push({ k: 'tower', t: 'Offices' });
      if (S.stage === 'plan') out.push({ k: 'level', t: `Level ${pad2(S.osel)}` });
      if (room) out.push({ k: 'room', t: T.sceneName });
      return out;
    }
    const unit = S.unit && S.by[S.unit];
    if (!unit && S.stage !== 'plan') return out;
    out.push({ k: 'tower', t: 'Residences' });
    out.push({ k: 'level', t: `Level ${pad2(unit ? unit.floor : S.level)}` });
    if (unit) out.push({ k: 'unit', t: `Residence ${unit.unit}` });
    if (room) out.push({ k: 'room', t: T.sceneName });
    return out;
  }
  // where the main back button goes, in words
  function backWord(T) {
    const S = T.S;
    if (S.mode === 'interior') {
      if (S.office) return S.stage === 'plan' ? ` to level ${S.osel}` : ' to the offices';
      if (T.plan && S.unit) return ` to residence ${S.unit}`;
      if (S.stage === 'plan') return ` to level ${S.level}`;
      return ' to the tower';
    }
    return ' to the tower';
  }

  function render() {
    const T = root.__tour; if (!T || !T.S || !T.S.data) return;
    const st = steps(T), S = T.S, key = st.map(s => s.k + ':' + s.t).join('|') + '|' + small();
    root.classList.toggle('has-crumbs', st.length > 0); nav.classList.toggle('is-off', S.part === 'off' || !!S.office);
    // the back buttons name their target (inside: residence / level / tower; the phone pill and the card: level or all residences)
    // inside on larger screens the breadcrumb already names the home, so the button just says Back (its label keeps the target)
    const long = $('#backBtn .long'), bw = backWord(T), w = (S.mode === 'interior' && st.length && !small()) ? '' : bw;
    if (long && long.textContent !== w) long.textContent = w;
    const bb = $('#backBtn'); if (bb) bb.setAttribute('aria-label', 'Back' + bw);
    const toLevel = S.stage === 'plan' && S.part !== 'off';
    const pb = $('#picBack'); if (pb && pb.lastChild) { const w = toLevel ? ` Level ${pad2(S.level)}` : ' All residences'; if (pb.lastChild.nodeType === 3 && pb.lastChild.textContent !== w) pb.lastChild.textContent = w; }
    const cc = $('#cardClose'); if (cc) { const w = toLevel ? `←  Back to level ${S.level}` : '←  All residences'; if (cc.textContent !== w) cc.textContent = w; cc.setAttribute('aria-label', toLevel ? `Back to the plan of level ${S.level}` : 'Back to all residences'); }
    { const pn = $('#panel'); if (pn) { const pb = getComputedStyle(pn).paddingBottom; if (root.style.getPropertyValue('--sheet-pb') !== pb) root.style.setProperty('--sheet-pb', pb); } }   // the sticky Enter button sits on the sheet's own edge
    if (key === last) return; last = key;
    const was = list.children.length; list.textContent = '';
    st.forEach((s, i) => {
      const li = el('li'), end = i === st.length - 1;
      if (end) { const b = el('span', 'crumb is-here', s.t); b.setAttribute('aria-current', 'page'); li.appendChild(b); }
      else { const b = el('button', 'crumb', s.t); b.type = 'button'; b.addEventListener('click', () => T.nav(s.k)); li.appendChild(b); }
      list.appendChild(li);
    });
    if (!reduce && st.length && st.length !== was) {
      const n = list.lastElementChild; if (n) n.animate([{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    }
  }
  // the apartment sheet: a fine title block under the consultant's plan, like the foot of a printed brochure page
  function sheet() {
    const T = root.__tour; if (!T || !T.S || !T.S.data) return;
    const pic = $('#unitPic'), S = T.S, u = S.unit && S.by[S.unit]; if (!pic) return;
    let b = pic.querySelector('.cp-sheet');
    if (!(T.plan && u && pic.classList.contains('is-cp'))) { if (b) b.classList.remove('is-in'); return; }
    if (!b) { b = el('div', 'cp-sheet'); b.setAttribute('aria-hidden', 'true'); b.append(el('span', 'cp-sheet-l'), el('span', 'cp-sheet-r')); pic.appendChild(b); }
    const type = (S.data.types[u.type] || {}).name || '', tap = matchMedia('(hover: none)').matches;
    const l = `Residence ${u.unit}  \u00b7  Level ${pad2(u.floor)}`, r = tap ? 'Tap a room to step inside' : 'Choose a room to step inside';
    if (b.dataset.k !== l) { b.dataset.k = l; b.firstChild.textContent = l; b.lastChild.textContent = r; b.classList.remove('is-in'); void b.offsetWidth; }
    b.classList.add('is-in');
  }
  root.addEventListener('rabdan:view', sheet);
  root.addEventListener('rabdan:view', render);
  addEventListener('resize', () => { last = ''; render(); });
})();
