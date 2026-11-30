/* Rabdan Edition tour, v2 extras on the current design.
   Saved homes (favourites): kept in this browser only (localStorage). No sign-in, no account, nothing is sent anywhere.
   Close the page, come back on the same phone or computer, and the list is still there. */
(() => {
  const root = document.getElementById('tour'); if (!root) return;
  const KEY = 'rabdan.saved.v1', $ = s => document.querySelector(s);
  const read = () => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, 60) : []; } catch (e) { return []; } };
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {} };
  let saved = read(), open = false;
  const T = () => root.__tour, S = () => (T() && T().S) || null;
  const pad2 = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9.3-9.2C1.5 7.8 3.6 4.6 7 4.6c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.4 0 5.5 3.2 4.3 6.5-1.7 4.6-9.3 9.2-9.3 9.2z"/></svg>';

  // ---- the heart on the residence card
  const card = $('#card'), no = $('#cardNo');
  const fav = document.createElement('button'); fav.type = 'button'; fav.className = 'fav'; fav.id = 'favBtn';
  fav.innerHTML = `${HEART}<span>Save</span>`;
  if (card && no) no.insertAdjacentElement('afterend', fav);
  fav.addEventListener('click', () => { const s = S(); if (!s || !s.unit) return; toggle(s.unit); fav.classList.add('pop'); setTimeout(() => fav.classList.remove('pop'), 420); });

  // ---- "Saved" in the top bar
  const reg = $('#registerBtn');
  const bar = document.createElement('button'); bar.type = 'button'; bar.className = 'link saved-link'; bar.id = 'savedBtn';
  bar.innerHTML = `${HEART}<span class="t">Saved</span><b class="n"></b>`;
  if (reg) reg.insertAdjacentElement('beforebegin', bar);
  bar.addEventListener('click', () => show(!open));

  // ---- 30 Nov (user): save a home from anywhere - inside every room (360s, bathrooms, terrace) a heart sits in the
  // top bar next to "Saved"; one tap keeps the home, a short note says so, the Saved count answers
  const here = document.createElement('button'); here.type = 'button'; here.className = 'link fav-here'; here.id = 'favHere'; here.hidden = true;
  here.innerHTML = `${HEART}<span class="t">Save</span>`;
  bar.insertAdjacentElement('beforebegin', here);
  here.addEventListener('click', () => { const s = S(); if (!s || !s.unit) return; toggle(s.unit); here.classList.add('pop'); setTimeout(() => here.classList.remove('pop'), 420); });
  const toast = document.createElement('div'); toast.className = 'fav-toast'; toast.setAttribute('role', 'status'); toast.setAttribute('aria-live', 'polite'); document.body.appendChild(toast);
  let toastT = 0;
  function note(u, on) {
    toast.innerHTML = `${HEART}<span>${on ? `Residence ${esc(u)} saved` : `Residence ${esc(u)} removed`}</span>${on ? '<button type="button" class="ft-open">View list</button>' : ''}`;
    toast.classList.toggle('off', !on); toast.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('show'), 2600);
    const o = toast.querySelector('.ft-open'); if (o) o.addEventListener('click', () => { toast.classList.remove('show'); show(true); });
    bar.classList.remove('bump'); void bar.offsetWidth; bar.classList.add('bump');
  }

  // ---- the saved list (paper drawer, same look as the card)
  const panel = document.createElement('aside'); panel.className = 'saved-panel'; panel.id = 'savedPanel'; panel.setAttribute('aria-hidden', 'true'); panel.setAttribute('aria-label', 'Saved homes');
  panel.innerHTML = `<div class="sp-head"><div><p class="eyebrow">Your list</p><h2 class="sp-title">Saved homes</h2></div><button type="button" class="sp-x" aria-label="Close">×</button></div>
    <p class="sp-note">Kept on this device only. No sign-in, nothing to fill in.</p><div class="sp-list" id="savedList"></div>
    <div class="sp-foot"><button type="button" class="btn line" id="savedRegister"><span>Register interest</span></button></div>`;
  document.body.appendChild(panel);
  panel.querySelector('.sp-x').addEventListener('click', () => show(false));
  panel.querySelector('#savedRegister').addEventListener('click', () => { show(false); if (reg) reg.click(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && open) show(false); });

  function toggle(u) { const i = saved.indexOf(u); if (i >= 0) saved.splice(i, 1); else saved.unshift(u); write(); sync(); if (open) list(); note(u, i < 0); }
  function show(on) {
    open = on; panel.classList.toggle('open', on); panel.setAttribute('aria-hidden', String(!on)); bar.classList.toggle('on', on);
    root.__savedLit = on ? () => saved : null;           // while the list is open the saved homes are lit on the tower
    if (on) list();
    try { T() && T().repaint && T().repaint(); } catch (e) {}
  }
  function list() {
    const s = S(), box = panel.querySelector('#savedList'); if (!s || !s.data) { box.innerHTML = ''; return; }
    if (!saved.length) { box.innerHTML = `<div class="sp-empty">${HEART}<p>Tap <b>Save</b> on any residence to keep it here.</p></div>`; return; }
    box.innerHTML = saved.map(u => {
      const h = s.by[u]; if (!h) return '';
      const cp = s.cp && s.cp.units && s.cp.units[u], ty = (s.data.types[h.type] || {}).name || h.type;
      const title = cp && /penthouse/i.test(cp.title) ? `Penthouse · ${ty}` : ty;
      return `<div class="sp-row" data-u="${u}"><button type="button" class="sp-open" aria-label="Open residence ${u}">
        <span class="sp-pic">${cp && cp.small ? `<img loading="lazy" src="${esc(cp.small)}" alt="">` : ''}</span>
        <span class="sp-txt"><span class="sp-eb">Level ${pad2(h.floor)}</span><b>Residence ${u}</b><span>${esc(title)}</span><span class="sp-o">${esc(s.data.outlook[u] || '')}</span></span></button>
        <button type="button" class="sp-del" aria-label="Remove residence ${u}">×</button></div>`;
    }).join('');
    box.querySelectorAll('.sp-open').forEach(b => b.addEventListener('click', () => go(b.closest('.sp-row').dataset.u)));
    box.querySelectorAll('.sp-del').forEach(b => b.addEventListener('click', () => toggle(b.closest('.sp-row').dataset.u)));
  }
  async function go(u) {
    const t = T(), s = S(); if (!t || !s) return;
    show(false);
    if (s.mode === 'interior') await t.nav('tower');
    if (s.part === 'off') { const r = document.querySelector('.part[data-p="res"]'); if (r) r.click(); }
    t.select(u);
  }
  function sync() {
    const s = S(), u = s && s.unit, on = !!(u && saved.includes(u));
    fav.classList.toggle('on', on); fav.setAttribute('aria-pressed', String(on));
    fav.querySelector('span').textContent = on ? 'Saved' : 'Save';
    fav.setAttribute('aria-label', on ? `Residence ${u} is saved. Remove it` : `Save residence ${u || ''}`);
    const inside = !!(s && s.mode === 'interior' && u && !s.office);       // the heart in the bar: inside a residence
    here.hidden = !inside; here.classList.toggle('on', on); here.setAttribute('aria-pressed', String(on));
    here.querySelector('.t').textContent = on ? 'Saved' : 'Save'; here.setAttribute('aria-label', on ? `Residence ${u} is saved. Remove it` : `Save residence ${u || ''}`);
    bar.querySelector('.n').textContent = saved.length ? saved.length : '';
    bar.classList.toggle('has', saved.length > 0);
  }
  root.addEventListener('rabdan:view', sync);
  addEventListener('storage', e => { if (e.key === KEY) { saved = read(); sync(); if (open) list(); } });   // another tab changed the list
  sync();
})();
