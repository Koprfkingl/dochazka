// Spolujízda – uživatelské rozhraní
import * as api from './ride-api.js';
import {
  DIRS, weekSunday, addDays, defaultDate, inWeek, seatPrice, occupants, netDebts, personTotals, fmtMoney, isBillable,
} from './ride-calc.js';
import { ymd, parseYmd, WEEKDAYS, MONTHS } from './dates.js';
import { CURRENCY } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => fmtMoney(v, CURRENCY);
const today = () => ymd(new Date());
const dShort = (s) => { const d = parseYmd(s); return `${WEEKDAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`; };
const dPlain = (s) => { const d = parseYmd(s); return `${d.getDate()}. ${d.getMonth() + 1}.`; };

const S = {
  root: null,
  user: null,
  me: null,
  data: null,
  tab: 'week',
  week: weekSunday(today()),
  month: (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })(),
  busy: false,
};

function toast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}

function dlg() { return document.getElementById('dlg'); }

const person = (id) => S.data.people.find((p) => p.id === id);
const pname = (id) => person(id)?.name || '?';
const car = (id) => S.data.cars.find((c) => c.id === id);
const isAdmin = () => S.me?.status === 'admin';
const activePeople = () => S.data.people.filter((p) => p.status === 'member' || p.status === 'admin' || (!p.user_id && p.status !== 'blocked'));

/** Spustí akci s ošetřením chyb a znovu načte data. */
async function act(fn, okMsg) {
  if (S.busy) return;
  S.busy = true;
  try {
    await fn();
    if (okMsg) toast(okMsg);
    await reload();
  } catch (e) {
    alert(e.message || e);
  } finally {
    S.busy = false;
  }
}

async function reload() {
  S.data = await api.loadAll(addDays(today(), -60));
  S.me = S.data.people.find((p) => p.user_id === S.user.id) || null;
  render();
}

// ====================================================================
//  vstupní bod
// ====================================================================

export async function mountRide(root) {
  S.root = root;
  if (!S.user && !S.data) root.innerHTML = '<h1>Spolujízda</h1><p class="muted">Načítám…</p>';
  try {
    S.user = await api.getUser();
    if (!S.mounted) {
      S.mounted = true;
      api.onAuthChange((u) => {
        const changed = (u?.id || null) !== (S.user?.id || null);
        S.user = u;
        if (changed) start();
      });
    }
    await start();
  } catch (e) {
    root.innerHTML = `<h1>Spolujízda</h1><div class="banner">${esc(e.message || e)}</div>
      <button id="r-retry">Zkusit znovu</button>`;
    root.querySelector('#r-retry').onclick = () => mountRide(root);
  }
}

async function start() {
  if (!S.user) { S.data = null; S.me = null; renderAuth(); return; }
  await reload();
}

function render() {
  if (!S.root) return;
  if (!S.user) return renderAuth();
  if (!S.me || S.me.status === 'pending') return renderPending();
  if (S.me.status === 'blocked') return renderBlocked();
  const tabs = [['week', 'Týden'], ['money', 'Vyúčtování'], ['pool', 'Lidé a auta']];
  S.root.innerHTML = `
    <h1>Spolujízda</h1>
    <div class="seg-ctl">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="r-body"></div>`;
  S.root.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { S.tab = b.dataset.tab; render(); }; });
  const body = S.root.querySelector('#r-body');
  ({ week: renderWeek, money: renderMoney, pool: renderPool })[S.tab](body);
}

// ====================================================================
//  přihlášení
// ====================================================================

function renderAuth(mode = 'login') {
  S.root.innerHTML = `
    <h1>Spolujízda</h1>
    <div class="seg-ctl">
      <button data-mode="login" class="${mode === 'login' ? 'on' : ''}">Přihlásit</button>
      <button data-mode="register" class="${mode === 'register' ? 'on' : ''}">Registrovat</button>
    </div>
    <form class="card" id="auth-form">
      ${mode === 'register' ? `<label class="field"><span>Jméno (uvidí ho ostatní)</span><input id="a-name" autocomplete="name" required maxlength="60"></label>` : ''}
      <label class="field"><span>E-mail</span><input id="a-email" type="email" autocomplete="email" required></label>
      <label class="field"><span>Heslo${mode === 'register' ? ' (aspoň 6 znaků)' : ''}</span>
        <input id="a-pass" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" required minlength="6"></label>
      <p class="small neg" id="a-err" hidden></p>
      <button type="submit" class="primary" style="width:100%">${mode === 'register' ? 'Zaregistrovat se' : 'Přihlásit se'}</button>
    </form>
    <p class="muted small">${mode === 'register'
      ? 'Po registraci tě musí schválit správce skupiny.'
      : 'Zapomenuté heslo: ozvi se správci skupiny.'}</p>`;
  S.root.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => renderAuth(b.dataset.mode); });
  S.root.querySelector('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const err = S.root.querySelector('#a-err');
    const btn = e.target.querySelector('button[type=submit]');
    err.hidden = true;
    btn.disabled = true;
    const email = S.root.querySelector('#a-email').value;
    const pass = S.root.querySelector('#a-pass').value;
    try {
      if (mode === 'register') {
        const r = await api.signUp(email, pass, S.root.querySelector('#a-name').value);
        if (r.needsConfirm) {
          err.textContent = 'Účet je vytvořený, ale čeká na potvrzení e-mailu. Pokud žádný nepřišel, ozvi se správci.';
          err.hidden = false;
          return;
        }
        S.user = r.user;
      } else {
        S.user = await api.signIn(email, pass);
      }
      await start();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
}

function renderPending() {
  S.root.innerHTML = `
    <h1>Spolujízda</h1>
    <div class="card">
      <p style="margin-top:0"><b>Čekáš na schválení.</b></p>
      <p class="muted">Správce skupiny tě musí přidat. Jakmile to udělá, klepni na Zkontrolovat.</p>
      <div class="btnrow"><button id="p-out">Odhlásit</button><button class="primary" id="p-re">Zkontrolovat</button></div>
    </div>`;
  S.root.querySelector('#p-re').onclick = () => act(async () => {}, null);
  S.root.querySelector('#p-out').onclick = logout;
}

function renderBlocked() {
  S.root.innerHTML = `<h1>Spolujízda</h1><div class="banner">Tvůj účet je zablokovaný. Ozvi se správci.</div>
    <button id="p-out">Odhlásit</button>`;
  S.root.querySelector('#p-out').onclick = logout;
}

async function logout() {
  await api.signOut();
  S.user = null; S.me = null; S.data = null;
  renderAuth();
}

// ====================================================================
//  Týden
// ====================================================================

function weekRides(dir) {
  return S.data.rides
    .filter((r) => r.direction === dir && inWeek(r.ride_date, S.week))
    .sort((a, b) => (a.ride_date < b.ride_date ? -1 : a.ride_date > b.ride_date ? 1 : 0));
}

function rideCard(r) {
  const c = car(r.car_id);
  const occ = occupants(r);
  const iAmIn = r.passengers.includes(S.me.id);
  const iDrive = r.driver_id === S.me.id;
  const free = r.seats - occ;
  const cancelled = r.status === 'cancelled';
  const chips = [
    `<span class="chip drv ${iDrive ? 'me' : ''}">${esc(pname(r.driver_id))} · řidič</span>`,
    ...r.passengers.map((p) => `<span class="chip ${p === S.me.id ? 'me' : ''}">${esc(pname(p))}</span>`),
    ...Array.from({ length: Math.max(0, free) }, () => '<span class="chip empty">volno</span>'),
  ].join('');
  let action = '';
  if (!cancelled && !iDrive) {
    if (iAmIn) action = `<button data-leave="${r.id}">Nejedu</button>`;
    else if (free > 0) action = `<button class="primary" data-join="${r.id}">Jedu</button>`;
  }
  return `
    <div class="card ride ${cancelled ? 'cancelled' : ''}">
      <div class="ride-top">
        <div><b>${esc(dShort(r.ride_date))}</b> · ${esc(c?.name || 'auto')}${cancelled ? ' <span class="pill red">zrušeno</span>' : ''}</div>
        <div class="ride-price">${money(r.price)}</div>
      </div>
      <div class="muted small">${occ}/${r.seats} míst · ${money(seatPrice(r))} za osobu${r.split_mode === 'seats' ? ' (děleno sedadly)' : ''}</div>
      ${r.note ? `<div class="small">${esc(r.note)}</div>` : ''}
      <div class="chips">${chips}</div>
      <div class="btnrow">${action}<button data-edit-ride="${r.id}">Upravit</button></div>
    </div>`;
}

function renderWeek(body) {
  const sun = S.week;
  const sat = addDays(sun, 6);
  const sections = ['tam', 'zpet'].map((dir) => {
    const rides = weekRides(dir);
    const def = defaultDate(sun, dir);
    const seekers = S.data.signups.filter((s) => s.direction === dir && inWeek(s.ride_date, sun));
    const iHaveSeat = rides.some((r) => r.status !== 'cancelled' && (r.driver_id === S.me.id || r.passengers.includes(S.me.id)));
    const mySignup = seekers.find((s) => s.person_id === S.me.id);
    return `
      <h2>${DIRS[dir]} <span class="muted small">· obvykle ${esc(dShort(def))}</span></h2>
      ${rides.map(rideCard).join('') || '<p class="muted small">Zatím žádné auto.</p>'}
      <div class="card small">
        <div><span class="muted">Hledají místo:</span> ${seekers.length
          ? seekers.map((s) => `<span class="chip ${s.person_id === S.me.id ? 'me' : ''}">${esc(pname(s.person_id))}${s.ride_date !== def ? ` (${esc(dShort(s.ride_date))})` : ''}</span>`).join(' ')
          : '<span class="muted">nikdo</span>'}</div>
        <div class="btnrow" style="margin-top:8px">
          ${iHaveSeat ? '' : mySignup
            ? `<button data-unseek="${mySignup.id}">Už nehledám</button>`
            : `<button data-seek="${dir}">Hledám místo</button>`}
          <button data-offer="${dir}">+ Nabídnout auto</button>
        </div>
      </div>`;
  }).join('');

  body.innerHTML = `
    <div class="monthnav">
      <button id="w-prev" aria-label="Předchozí týden">‹</button>
      <div style="text-align:center"><b>${esc(dPlain(sun))} – ${esc(dPlain(sat))}</b>${sun === weekSunday(today()) ? '<div class="muted small">tento týden</div>' : ''}</div>
      <button id="w-next" aria-label="Další týden">›</button>
    </div>
    ${sections}`;

  body.querySelector('#w-prev').onclick = () => { S.week = addDays(S.week, -7); render(); };
  body.querySelector('#w-next').onclick = () => { S.week = addDays(S.week, 7); render(); };
  body.querySelectorAll('[data-join]').forEach((b) => {
    b.onclick = () => act(() => api.joinRide(S.data.rides.find((r) => r.id === b.dataset.join), S.me.id), 'Jedeš s nimi');
  });
  body.querySelectorAll('[data-leave]').forEach((b) => {
    b.onclick = () => { if (confirm('Opravdu nejedeš?')) act(() => api.leaveRide(b.dataset.leave, S.me.id), 'Odhlášeno'); };
  });
  body.querySelectorAll('[data-edit-ride]').forEach((b) => { b.onclick = () => openRideEditor(S.data.rides.find((r) => r.id === b.dataset.editRide)); });
  body.querySelectorAll('[data-offer]').forEach((b) => { b.onclick = () => openRideEditor(null, b.dataset.offer); });
  body.querySelectorAll('[data-seek]').forEach((b) => { b.onclick = () => openSeek(b.dataset.seek); });
  body.querySelectorAll('[data-unseek]').forEach((b) => { b.onclick = () => act(() => api.removeSignup(b.dataset.unseek), 'Zrušeno'); });
}

function dateOptions(dir, selected) {
  // neděle až sobota daného týdne, výchozí den označený
  const def = defaultDate(S.week, dir);
  return Array.from({ length: 7 }, (_, i) => addDays(S.week, i))
    .map((d) => `<option value="${d}" ${d === selected ? 'selected' : ''}>${esc(dShort(d))}${d === def ? ' (obvykle)' : ''}</option>`).join('');
}

function openSeek(dir) {
  const d = dlg();
  const def = defaultDate(S.week, dir);
  d.innerHTML = `
    <form id="seek-form">
      <h2>Hledám místo · ${DIRS[dir]}</h2>
      <label class="field"><span>Kdy</span><select id="sk-date">${dateOptions(dir, def)}</select></label>
      <div class="btnrow"><button type="button" id="sk-cancel">Zrušit</button><button class="primary" type="submit">Uložit</button></div>
    </form>`;
  d.querySelector('#sk-cancel').onclick = () => d.close();
  d.querySelector('#seek-form').onsubmit = (e) => {
    e.preventDefault();
    const date = d.querySelector('#sk-date').value;
    d.close();
    act(() => api.addSignup(date, dir, S.me.id), 'Řidiči uvidí, že hledáš místo');
  };
  d.showModal();
}

function openRideEditor(ride, dir = 'tam') {
  const d = dlg();
  const isNew = !ride;
  const myCar = S.data.cars.find((c) => c.active && c.owner_id === S.me.id);
  const r = ride ? structuredClone(ride) : {
    ride_date: defaultDate(S.week, dir),
    direction: dir,
    car_id: myCar?.id || null,
    driver_id: S.me.id,
    seats: myCar?.seats || 5,
    price: myCar?.price || 0,
    split_mode: 'people',
    status: 'active',
    note: '',
    passengers: [],
  };
  const weekOf = weekSunday(r.ride_date);
  if (weekOf !== S.week) S.week = weekOf;

  const cars = S.data.cars.filter((c) => c.active || c.id === r.car_id);
  const people = activePeople();
  const seekers = new Set(S.data.signups.filter((s) => s.direction === r.direction && s.ride_date === r.ride_date).map((s) => s.person_id));
  const canDelete = isAdmin() || r.created_by === S.me.id || r.driver_id === S.me.id;

  d.innerHTML = `
    <form id="ride-form">
      <h2>${isNew ? 'Nová jízda' : 'Upravit jízdu'}</h2>
      <div class="grid2">
        <label class="field"><span>Směr</span>
          <select id="r-dir">${Object.entries(DIRS).map(([k, v]) => `<option value="${k}" ${r.direction === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field"><span>Den</span><input type="date" id="r-date" value="${r.ride_date}" required></label>
      </div>
      <label class="field"><span>Auto</span>
        <select id="r-car"><option value="">– vyber auto –</option>${cars.map((c) => `<option value="${c.id}" ${r.car_id === c.id ? 'selected' : ''}>${esc(c.name)} (${c.seats} míst, ${money(c.price)})</option>`).join('')}</select></label>
      <label class="field"><span>Řidič</span>
        <select id="r-driver">${people.map((p) => `<option value="${p.id}" ${r.driver_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <div class="grid2">
        <label class="field"><span>Cena jízdy (${CURRENCY})</span><input type="number" id="r-price" inputmode="decimal" step="0.01" min="0" value="${r.price}"></label>
        <label class="field"><span>Sedadel</span><input type="number" id="r-seats" inputmode="numeric" min="1" max="9" value="${r.seats}"></label>
      </div>
      <label class="field"><span>Cena za osobu se dělí</span>
        <select id="r-split">
          <option value="people" ${r.split_mode !== 'seats' ? 'selected' : ''}>počtem lidí v autě</option>
          <option value="seats" ${r.split_mode === 'seats' ? 'selected' : ''}>počtem všech sedadel</option>
        </select></label>
      <div class="muted small">Spolujezdci <span id="r-count"></span></div>
      <div id="r-pass" class="passlist"></div>
      <label class="field"><span>Poznámka</span><input id="r-note" maxlength="200" value="${esc(r.note || '')}" placeholder="odjezd 17:00 od nádraží"></label>
      <label class="check"><input type="checkbox" id="r-cancel" ${r.status === 'cancelled' ? 'checked' : ''}> Jízda je zrušená</label>
      <div class="card small" id="r-sum"></div>
      <div class="btnrow">
        ${!isNew && canDelete ? '<button type="button" class="danger" id="r-del">Smazat</button>' : ''}
        <button type="button" id="r-close">Zrušit</button>
        <button type="submit" class="primary">Uložit</button>
      </div>
    </form>`;

  const $ = (id) => d.querySelector(id);
  const passEl = $('#r-pass');
  const renderPass = () => {
    const driver = $('#r-driver').value;
    r.passengers = r.passengers.filter((p) => p !== driver);
    const list = people.filter((p) => p.id !== driver)
      .sort((a, b) => (seekers.has(b.id) - seekers.has(a.id)) || a.name.localeCompare(b.name, 'cs'));
    passEl.innerHTML = list.map((p) => `
      <label class="check"><input type="checkbox" value="${p.id}" ${r.passengers.includes(p.id) ? 'checked' : ''}>
        ${esc(p.name)} ${seekers.has(p.id) ? '<span class="pill warn">hledá místo</span>' : ''}</label>`).join('');
    passEl.querySelectorAll('input').forEach((cb) => {
      cb.onchange = () => {
        r.passengers = [...passEl.querySelectorAll('input:checked')].map((x) => x.value);
        summary();
      };
    });
    summary();
  };
  const summary = () => {
    const tmp = {
      price: Number($('#r-price').value) || 0,
      seats: Number($('#r-seats').value) || 1,
      split_mode: $('#r-split').value,
      passengers: r.passengers,
    };
    const occ = occupants(tmp);
    $('#r-count').textContent = `(${r.passengers.length}, místo pro ${Math.max(0, tmp.seats - 1)})`;
    $('#r-sum').innerHTML = `
      <div class="row"><span class="muted">Lidí v autě</span><span class="${occ > tmp.seats ? 'neg' : ''}">${occ} / ${tmp.seats}</span></div>
      <div class="row"><span class="muted">Za osobu</span><span>${money(seatPrice(tmp))}</span></div>
      <div class="row"><span class="muted">Řidič dostane</span><span>${money(seatPrice(tmp) * r.passengers.length)}</span></div>`;
  };

  $('#r-car').onchange = () => {
    const c = car($('#r-car').value);
    if (!c) return;
    $('#r-seats').value = c.seats;
    $('#r-price').value = c.price;
    if (c.owner_id && people.some((p) => p.id === c.owner_id)) $('#r-driver').value = c.owner_id;
    renderPass();
  };
  $('#r-driver').onchange = renderPass;
  ['#r-price', '#r-seats'].forEach((id) => { $(id).oninput = summary; });
  $('#r-split').onchange = summary;
  $('#r-close').onclick = () => d.close();
  if ($('#r-del')) {
    $('#r-del').onclick = () => {
      if (!confirm('Smazat jízdu? Smažou se i spolujezdci a jízda zmizí z vyúčtování.')) return;
      d.close();
      act(() => api.deleteRide(r.id), 'Jízda smazána');
    };
  }
  $('#ride-form').onsubmit = (e) => {
    e.preventDefault();
    const seats = Number($('#r-seats').value);
    if (r.passengers.length + 1 > seats) { alert('Do auta se nevejdou všichni vybraní spolujezdci.'); return; }
    if (!$('#r-car').value && !confirm('Jízda nemá vybrané auto. Uložit i tak?')) return;
    const out = {
      ...(r.id ? { id: r.id } : { created_by: S.me.id }),
      ride_date: $('#r-date').value,
      direction: $('#r-dir').value,
      car_id: $('#r-car').value || null,
      driver_id: $('#r-driver').value,
      seats,
      price: Number($('#r-price').value) || 0,
      split_mode: $('#r-split').value,
      status: $('#r-cancel').checked ? 'cancelled' : 'active',
      note: $('#r-note').value.trim() || null,
    };
    d.close();
    S.week = weekSunday(out.ride_date);
    act(() => api.saveRide(out, r.passengers), 'Jízda uložena');
  };

  renderPass();
  d.showModal();
}

// ====================================================================
//  Vyúčtování
// ====================================================================

function renderMoney(body) {
  const t = today();
  const debts = netDebts(S.data.rides, S.data.payments, t);
  const { y, m } = S.month;
  const prefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const monthRides = S.data.rides.filter((r) => r.ride_date.startsWith(prefix));
  const mine = personTotals(monthRides, S.me.id, t);
  const perPerson = activePeople().map((p) => ({ p, ...personTotals(monthRides, p.id, t) }))
    .filter((x) => x.paid || x.earned);

  const debtRows = debts.map((x) => {
    const involved = x.from === S.me.id || x.to === S.me.id;
    const canPay = involved || isAdmin();
    return `
      <div class="row ${involved ? 'mine' : ''}">
        <span>${esc(pname(x.from))} → ${esc(pname(x.to))}</span>
        <span>${money(x.amount)} ${canPay ? `<button class="mini" data-pay="${x.from}|${x.to}|${x.amount}">Zaplaceno</button>` : ''}</span>
      </div>`;
  }).join('');

  const rideRows = monthRides.slice().reverse().map((r) => `
    <div class="row">
      <span>${esc(dShort(r.ride_date))} · ${DIRS[r.direction]}<br><span class="muted small">${esc(car(r.car_id)?.name || 'auto')}, ${esc(pname(r.driver_id))} · ${occupants(r)} os.</span></span>
      <span>${r.status === 'cancelled' ? '<span class="pill red">zrušeno</span>' : `${money(seatPrice(r))}<br><span class="muted small">${isBillable(r, t) ? 'za osobu' : 'plán'}</span>`}</span>
    </div>`).join('');

  const payRows = S.data.payments.slice(0, 30).map((p) => `
    <div class="row">
      <span>${esc(dPlain(p.paid_on))} · ${esc(pname(p.from_id))} → ${esc(pname(p.to_id))}${p.note ? `<br><span class="muted small">${esc(p.note)}</span>` : ''}</span>
      <span>${money(p.amount)} ${(isAdmin() || p.created_by === S.me.id) ? `<button class="mini" data-delpay="${p.id}" aria-label="Smazat platbu">✕</button>` : ''}</span>
    </div>`).join('');

  body.innerHTML = `
    <h2>Kdo komu dluží</h2>
    <div class="card">${debtRows || '<p class="muted" style="margin:0">Všechno je vyrovnané.</p>'}</div>
    <p class="muted small">Dluhy jsou vzájemně započtené a počítají se z jízd, které už proběhly.</p>
    <button id="pay-other">+ Zapsat jinou platbu</button>

    <div class="monthnav" style="margin-top:20px">
      <button id="m-prev" aria-label="Předchozí měsíc">‹</button>
      <b>${MONTHS[m]} ${y}</b>
      <button id="m-next" aria-label="Další měsíc">›</button>
    </div>
    <div class="grid2">
      <div class="stat"><div class="label">Moje jízdy jako spolujezdec</div><div class="value">${money(mine.paid)}</div><div class="sub">${mine.ridesAsPassenger}× jízda</div></div>
      <div class="stat"><div class="label">Dostanu jako řidič</div><div class="value">${money(mine.earned)}</div><div class="sub">${mine.ridesAsDriver}× řízení</div></div>
    </div>
    ${perPerson.length ? `<h2>Za měsíc podle lidí</h2><div class="card">${perPerson.map((x) => `
      <div class="row"><span>${esc(x.p.name)}</span><span>${x.paid ? `platí ${money(x.paid)}` : ''}${x.paid && x.earned ? '<br>' : ''}${x.earned ? `<span class="pos">dostane ${money(x.earned)}</span>` : ''}</span></div>`).join('')}</div>` : ''}
    <h2>Jízdy v měsíci</h2>
    <div class="card">${rideRows || '<p class="muted" style="margin:0">Žádné jízdy.</p>'}</div>
    <h2>Platby</h2>
    <div class="card">${payRows || '<p class="muted" style="margin:0">Zatím žádné platby.</p>'}</div>`;

  body.querySelector('#m-prev').onclick = () => { S.month = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }; render(); };
  body.querySelector('#m-next').onclick = () => { S.month = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }; render(); };
  body.querySelectorAll('[data-pay]').forEach((b) => {
    b.onclick = () => { const [f, to, a] = b.dataset.pay.split('|'); openPayment(f, to, Number(a)); };
  });
  body.querySelector('#pay-other').onclick = () => openPayment(S.me.id, null, '');
  body.querySelectorAll('[data-delpay]').forEach((b) => {
    b.onclick = () => { if (confirm('Smazat tuto platbu?')) act(() => api.deletePayment(b.dataset.delpay), 'Platba smazána'); };
  });
}

function openPayment(from, to, amount) {
  const d = dlg();
  const people = activePeople();
  const opts = (sel) => people.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  d.innerHTML = `
    <form id="pay-form">
      <h2>Platba</h2>
      <label class="field"><span>Kdo platil</span><select id="py-from">${opts(from)}</select></label>
      <label class="field"><span>Komu</span><select id="py-to"><option value="">– vyber –</option>${opts(to)}</select></label>
      <div class="grid2">
        <label class="field"><span>Částka (${CURRENCY})</span><input id="py-amt" type="number" inputmode="decimal" step="0.01" min="0.01" value="${amount}" required></label>
        <label class="field"><span>Datum</span><input id="py-date" type="date" value="${today()}" required></label>
      </div>
      <label class="field"><span>Poznámka</span><input id="py-note" maxlength="200" placeholder="hotově, PayPal…"></label>
      <div class="btnrow"><button type="button" id="py-close">Zrušit</button><button class="primary" type="submit">Uložit</button></div>
    </form>`;
  d.querySelector('#py-close').onclick = () => d.close();
  d.querySelector('#pay-form').onsubmit = (e) => {
    e.preventDefault();
    const p = {
      from_id: d.querySelector('#py-from').value,
      to_id: d.querySelector('#py-to').value,
      amount: Number(d.querySelector('#py-amt').value),
      paid_on: d.querySelector('#py-date').value,
      note: d.querySelector('#py-note').value.trim() || null,
      created_by: S.me.id,
    };
    if (!p.to_id || p.from_id === p.to_id) { alert('Vyber dva různé lidi.'); return; }
    if (!(p.amount > 0)) { alert('Zadej částku.'); return; }
    d.close();
    act(() => api.addPayment(p), 'Platba zapsána');
  };
  d.showModal();
}

// ====================================================================
//  Lidé a auta
// ====================================================================

const STATUS = { admin: 'správce', member: 'člen', pending: 'čeká', blocked: 'zablokován' };

function renderPool(body) {
  const people = S.data.people.slice().sort((a, b) =>
    ((a.status === 'pending') ? -1 : 0) - ((b.status === 'pending') ? -1 : 0) || a.name.localeCompare(b.name, 'cs'));
  const shareUrl = new URL('spolujizda.html', location.href.replace(/[^/]*$/, '')).href;

  body.innerHTML = `
    <h2>Lidé</h2>
    <div class="card">
      ${people.map((p) => `
        <div class="row" ${isAdmin() || p.id === S.me.id ? `data-person="${p.id}" style="cursor:pointer"` : ''}>
          <span>${esc(p.name)}${p.id === S.me.id ? ' (ty)' : ''}${!p.user_id ? '<br><span class="muted small">bez účtu</span>' : ''}</span>
          <span>${p.status === 'pending' && isAdmin()
            ? `<button class="mini primary" data-approve="${p.id}">Schválit</button>`
            : `<span class="pill ${p.status === 'pending' ? 'warn' : p.status === 'blocked' ? 'red' : ''}">${STATUS[p.status]}</span>`}</span>
        </div>`).join('')}
    </div>
    ${isAdmin() ? '<button id="add-person">+ Přidat člověka</button>' : ''}

    <h2>Auta</h2>
    <div class="card">
      ${S.data.cars.map((c) => `
        <div class="row" data-car="${c.id}" style="cursor:pointer">
          <span>${esc(c.name)}${c.active ? '' : ' <span class="pill red">vyřazeno</span>'}<br><span class="muted small">${c.owner_id ? esc(pname(c.owner_id)) + ' · ' : ''}${c.seats} míst</span></span>
          <span>${money(c.price)}<br><span class="muted small">za jízdu</span></span>
        </div>`).join('') || '<p class="muted" style="margin:0">Zatím žádné auto.</p>'}
    </div>
    <button id="add-car">+ Přidat auto</button>

    <h2>Pozvat ostatní</h2>
    <div class="card small">
      <p style="margin-top:0">Pošli lidem tento odkaz. Zaregistrují se a ty je tady schválíš.</p>
      <p style="word-break:break-all"><b>${esc(shareUrl)}</b></p>
      <button id="share">Sdílet odkaz</button>
      ${isAdmin() ? '<p class="muted">Tip: když člověka přidáš předem i s e-mailem, po registraci se schválí sám.</p>' : ''}
    </div>

    <h2>Můj účet</h2>
    <div class="card small">
      <div class="row"><span class="muted">E-mail</span><span>${esc(S.user.email)}</span></div>
      <div class="row"><span class="muted">Role</span><span>${STATUS[S.me.status]}</span></div>
      <div class="btnrow" style="margin-top:10px"><button id="chpw">Změnit heslo</button><button id="logout">Odhlásit</button></div>
    </div>`;

  body.querySelectorAll('[data-approve]').forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); act(() => api.savePerson({ id: b.dataset.approve, status: 'member' }), 'Schváleno'); };
  });
  body.querySelectorAll('[data-person]').forEach((el) => { el.onclick = () => openPerson(person(el.dataset.person)); });
  body.querySelector('#add-person')?.addEventListener('click', () => openPerson(null));
  body.querySelectorAll('[data-car]').forEach((el) => { el.onclick = () => openCar(car(el.dataset.car)); });
  body.querySelector('#add-car').onclick = () => openCar(null);
  body.querySelector('#share').onclick = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Spolujízda', url: shareUrl });
      else { await navigator.clipboard.writeText(shareUrl); toast('Odkaz zkopírován'); }
    } catch { /* zrušeno */ }
  };
  body.querySelector('#logout').onclick = logout;
  body.querySelector('#chpw').onclick = () => {
    const pw = prompt('Nové heslo (aspoň 6 znaků):');
    if (pw) act(() => api.changePassword(pw), 'Heslo změněno');
  };
}

function openPerson(p) {
  const d = dlg();
  const isNew = !p;
  const self = p && p.id === S.me.id;
  const admin = isAdmin();
  d.innerHTML = `
    <form id="person-form">
      <h2>${isNew ? 'Nový člověk' : esc(p.name)}</h2>
      <label class="field"><span>Jméno</span><input id="pp-name" maxlength="60" required value="${esc(p?.name || '')}"></label>
      ${admin && (isNew || !p.user_id) ? `<label class="field"><span>E-mail (nepovinný – po registraci se účet propojí)</span><input id="pp-email" type="email" value="${esc(p?.email || '')}"></label>` : ''}
      ${admin && !self ? `<label class="field"><span>Role</span><select id="pp-status">
          ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${(p?.status || 'member') === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select></label>` : ''}
      <div class="btnrow">
        ${admin && !isNew && !self ? '<button type="button" class="danger" id="pp-del">Smazat</button>' : ''}
        <button type="button" id="pp-close">Zrušit</button>
        <button type="submit" class="primary">Uložit</button>
      </div>
    </form>`;
  d.querySelector('#pp-close').onclick = () => d.close();
  d.querySelector('#pp-del')?.addEventListener('click', () => {
    if (!confirm(`Smazat ${p.name}? Pokud má jízdy nebo platby, raději ho zablokuj.`)) return;
    d.close();
    act(() => api.deletePerson(p.id), 'Smazáno');
  });
  d.querySelector('#person-form').onsubmit = (e) => {
    e.preventDefault();
    const out = { name: d.querySelector('#pp-name').value.trim() };
    if (!isNew) out.id = p.id;
    const em = d.querySelector('#pp-email');
    if (em) out.email = em.value.trim() || null;
    const st = d.querySelector('#pp-status');
    if (st) out.status = st.value;
    else if (isNew) out.status = 'member';
    d.close();
    act(() => api.savePerson(out), 'Uloženo');
  };
  d.showModal();
}

function openCar(c) {
  const d = dlg();
  const isNew = !c;
  const canEdit = isNew || isAdmin() || c.owner_id === S.me.id;
  const people = activePeople();
  d.innerHTML = `
    <form id="car-form">
      <h2>${isNew ? 'Nové auto' : esc(c.name)}</h2>
      <fieldset ${canEdit ? '' : 'disabled'} style="border:none;padding:0;margin:0">
        <label class="field"><span>Název</span><input id="c-name" maxlength="60" required value="${esc(c?.name || '')}" placeholder="Petrova Octavia"></label>
        <div class="grid2">
          <label class="field"><span>Sedadel (vč. řidiče)</span><input id="c-seats" type="number" inputmode="numeric" min="1" max="9" required value="${c?.seats || 5}"></label>
          <label class="field"><span>Cena jízdy (${CURRENCY})</span><input id="c-price" type="number" inputmode="decimal" step="0.01" min="0" required value="${c?.price ?? ''}"></label>
        </div>
        <label class="field"><span>Majitel / obvyklý řidič</span>
          <select id="c-owner">${people.map((p) => `<option value="${p.id}" ${(c ? c.owner_id : S.me.id) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        ${isNew ? '' : `<label class="check"><input type="checkbox" id="c-active" ${c.active ? 'checked' : ''}> Auto se používá</label>`}
      </fieldset>
      ${canEdit ? '' : '<p class="muted small">Upravit může jen majitel auta nebo správce.</p>'}
      <div class="btnrow">
        ${!isNew && canEdit ? '<button type="button" class="danger" id="c-del">Smazat</button>' : ''}
        <button type="button" id="c-close">Zavřít</button>
        ${canEdit ? '<button type="submit" class="primary">Uložit</button>' : ''}
      </div>
    </form>`;
  d.querySelector('#c-close').onclick = () => d.close();
  d.querySelector('#c-del')?.addEventListener('click', () => {
    if (!confirm(`Smazat auto ${c.name}? U starých jízd zůstane bez názvu auta. Lepší je odškrtnout „Auto se používá“.`)) return;
    d.close();
    act(() => api.deleteCar(c.id), 'Auto smazáno');
  });
  d.querySelector('#car-form').onsubmit = (e) => {
    e.preventDefault();
    const out = {
      name: d.querySelector('#c-name').value.trim(),
      seats: Number(d.querySelector('#c-seats').value),
      price: Number(d.querySelector('#c-price').value) || 0,
      owner_id: d.querySelector('#c-owner').value || null,
    };
    if (!isNew) { out.id = c.id; out.active = d.querySelector('#c-active').checked; }
    d.close();
    act(() => api.saveCar(out), 'Auto uloženo');
  };
  d.showModal();
}
