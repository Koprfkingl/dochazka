import {
  computeDay, expectedLeaveMin, leaveForGoal, parsePlan, workedIfLeaveAt, balanceMin, summarize, vacationUsed, fmtHM, fmtDec, ABSENCE_TYPES, isWorkDay,
} from './calc.js';
import { ymd, parseYmd, hhmm, toMin, fromMin, daysInMonth, WEEKDAYS, WEEKDAYS_LONG, MONTHS } from './dates.js';
import { holidayName } from './holidays.js';
import { firstRecordDate } from './calc.js';
import { state, save, getDay, setDay, exportJson, importJson } from './store.js';

window.APP_VERSION = '1.3.0';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const now = () => new Date();
const todayStr = () => ymd(now());
const nowMin = () => toMin(hhmm(now()));

let currentView = 'today';
let monthCursor = (() => { const d = now(); return { y: d.getFullYear(), m: d.getMonth() }; })();

// ---------------- společné ----------------

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function signClass(min) {
  return min > 0 ? 'pos' : min < 0 ? 'neg' : '';
}

function dateLabel(dateStr) {
  const d = parseYmd(dateStr);
  return `${WEEKDAYS_LONG[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
}

function segmentsText(day) {
  return (day.segments || []).map((s) => `${s.in || '?'}–${s.out || '…'}`).join(', ');
}

function absencePill(day) {
  const a = day.absence;
  if (!a || !ABSENCE_TYPES[a.type]) return '';
  const t = ABSENCE_TYPES[a.type];
  const cls = a.type === 'sick' || a.type === 'doctor' ? 'red' : a.type.startsWith('vacation') ? 'warn' : '';
  const hours = t.credit === 'hours' && a.hours ? ` ${String(a.hours).replace('.', ',')} h` : '';
  return `<span class="pill ${cls}">${esc(t.label)}${hours}</span>`;
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** otevřené úseky ve dnech před dneškem (zapomenutý odchod) */
function forgottenDays() {
  const t = todayStr();
  return Object.entries(state.days)
    .filter(([d, day]) => d < t && day.segments?.some((s) => s.in && !s.out))
    .map(([d]) => d)
    .sort();
}

// ---------------- Dnes ----------------

function renderToday() {
  const t = todayStr();
  const day = getDay(t);
  const nm = nowMin();
  const c = computeDay(t, day, state.settings, nm);
  const bal = balanceMin(state.days, state.settings, t, nm);
  const first = day.segments?.[0]?.in;
  const open = day.segments?.find((s) => s.in && !s.out);
  const leave = expectedLeaveMin(t, day, state.settings, nm);
  const hol = holidayName(t);
  const forgot = forgottenDays();

  let breakText = `${c.breaks} min`;
  if (day.breakMin != null) breakText += ' (ručně)';
  else if (day.noBreaks || !state.settings.autoBreaks) breakText = 'vypnuto';
  else if (c.breaks === 0) breakText = `0 min (od ${String(state.settings.breakThresholdH).replace('.', ',')} h)`;
  else breakText += ' (auto)';

  $('#view-today').innerHTML = `
    ${forgot.map((d) => `<div class="banner" data-edit="${d}">Chybí odchod: ${esc(dateLabel(d))} – klepni a doplň.</div>`).join('')}
    <div class="muted small">${esc(dateLabel(t))}${hol ? ` · <span class="pill">${esc(hol)}</span>` : ''}${!isWorkDay(t, state.settings) && !hol ? ' · volný den' : ''}</div>
    <div class="big" style="margin-top:6px">${fmtHM(c.worked)}</div>
    <div class="muted">${fmtDec(c.worked)} h · ${open ? `v práci od ${open.in}` : first ? 'mimo práci' : 'zatím bez záznamu'}</div>
    <button class="primary huge" id="btn-clock">${open ? 'Odchod' : 'Příchod'}</button>
    <div class="btnrow">
      <button id="btn-absence">Absence</button>
      <button id="btn-edit-today">Upravit den</button>
    </div>
    <div class="card" style="margin-top:12px">
      <div class="row"><span class="muted">Příchod</span><span>${first || '–'}${c.start && c.start !== c.rawStart ? `<br><span class="small muted">počítá se od ${c.start}</span>` : ''}</span></div>
      ${(day.segments?.length || 0) > 1 ? `<div class="row"><span class="muted">Úseky</span><span class="small">${esc(segmentsText(day))}</span></div>` : ''}
      <div class="row"><span class="muted">Přestávky</span><span>${breakText}</span></div>
      ${day.absence ? `<div class="row"><span class="muted">Absence</span><span>${absencePill(day)}</span></div>` : ''}
      <div class="row"><span class="muted">Fond dne</span><span>${fmtHM(c.target)}</span></div>
      ${leave != null ? `<div class="row"><span class="muted">Odchod podle fondu</span><span>${leave >= nm ? fromMin(leave) : 'splněno ✓'}</span></div>` : ''}
      ${open && c.overtime < 0
        ? `<div class="row"><span class="muted">Zbývá do fondu</span><span>${fmtHM(-c.overtime)} · ${fmtDec(-c.overtime)}</span></div>`
        : `<div class="row"><span class="muted">Přesčas dnes</span><span class="${signClass(c.overtime)}">${c.hasRecord ? `${fmtHM(c.overtime, { sign: true })} · ${fmtDec(c.overtime, { sign: true })}` : '–'}</span></div>`}
      <div class="row"><span class="muted">Saldo přesčasů${open ? ' (bez dneška)' : ''}</span><span class="${signClass(bal)}">${fmtHM(bal, { sign: true })} · ${fmtDec(bal, { sign: true })}</span></div>
    </div>
    ${open ? leaveCardHtml(t, day, nm) : ''}
  `;

  $('#btn-clock').onclick = clockToggle;
  $('#btn-absence').onclick = () => openDayEditor(t, { focusAbsence: true });
  $('#btn-edit-today').onclick = () => openDayEditor(t);
  bindLeaveCard(t, day, nm);
  document.querySelectorAll('#view-today [data-edit]').forEach((el) => { el.onclick = () => openDayEditor(el.dataset.edit); });
}

// ---------- Kdy jít domů ----------

const hDec = (h) => String(Math.round(h * 100) / 100).replace('.', ',');

function leaveText(t, day, nm, goalH) {
  const leave = leaveForGoal(t, day, state.settings, nm, Math.round(goalH * 60));
  if (leave == null) return '–';
  if (leave <= nm) return `splněno ✓ <span class="muted small">(${fromMin(leave)})</span>`;
  return `<b>${fromMin(leave)}</b> <span class="muted small">za ${fmtHM(leave - nm)}</span>`;
}

function leaveCardHtml(t, day, nm) {
  const s = state.settings;
  const target = computeDay(t, day, s, nm).target / 60;
  const presets = [...new Set([...(s.leavePresets || [])].map(Number).filter((h) => h > 0))].sort((a, b) => a - b);
  const wd = parseYmd(t).getDay();
  const plan = parsePlan(s.dayPlan?.[wd]);
  let planRow = '';
  if (plan?.hours) {
    planRow = `<div class="row plan"><span>Plán · ${WEEKDAYS[wd]} ${hDec(plan.hours)} h</span><span>${leaveText(t, day, nm, plan.hours)}</span></div>`;
  } else if (plan?.leave) {
    const r = workedIfLeaveAt(t, day, s, toMin(plan.leave));
    planRow = `<div class="row plan"><span>Plán · ${WEEKDAYS[wd]} odchod ${plan.leave}</span>
      <span><b>${fmtHM(r.worked)}</b> <span class="muted small">${fmtDec(r.worked)} h · přesčas <span class="${signClass(r.overtime)}">${fmtHM(r.overtime, { sign: true })}</span></span></span></div>`;
  }
  return `
    <h2>Kdy jít domů</h2>
    <div class="card">
      ${planRow}
      ${presets.map((h) => `
        <div class="row"><span>${hDec(h)} h${Math.abs(h - target) < 0.001 ? ' <span class="pill">fond</span>' : ''}${h > 10 ? ' <span class="pill red">nad 10 h</span>' : ''}</span>
          <span>${leaveText(t, day, nm, h)}</span></div>`).join('')}
      <div class="row">
        <span style="display:flex;align-items:center;gap:6px">
          <input id="leave-h" type="number" inputmode="decimal" step="0.1" min="0" max="16" value="${s.leaveCustomH ?? ''}" style="width:84px;min-height:38px" aria-label="Vlastní počet hodin"> h
        </span>
        <span id="leave-out">${s.leaveCustomH ? leaveText(t, day, nm, Number(s.leaveCustomH)) : '–'}</span>
      </div>
      <p class="muted small" style="margin:6px 0 0">Včetně přestávek${state.settings.autoBreaks && !day.noBreaks ? ` (${totalBreakText()})` : ''}. ArbZG dovoluje nejvýš 10 h denně.</p>
    </div>`;
}

function totalBreakText() {
  const s = state.settings;
  return `${s.breaks.join(' + ')} min nad ${hDec(s.breakThresholdH)} h`;
}

function bindLeaveCard(t, day, nm) {
  const inp = $('#leave-h');
  if (!inp) return;
  inp.oninput = () => {
    const h = Number(String(inp.value).replace(',', '.'));
    $('#leave-out').innerHTML = h > 0 ? leaveText(t, day, nm, h) : '–';
    if (h > 0) { state.settings.leaveCustomH = h; save(); }
  };
}

function clockToggle() {
  const t = todayStr();
  const day = structuredClone(getDay(t));
  day.segments = day.segments || [];
  const open = day.segments.find((s) => s.in && !s.out);
  const time = hhmm(now());
  if (open) {
    open.out = time;
    toast(`Odchod ${time}`);
  } else {
    day.segments.push({ in: time });
    toast(`Příchod ${time}`);
  }
  setDay(t, day);
  if (navigator.vibrate) navigator.vibrate(30);
  render();
}

// ---------------- editor dne ----------------

function openDayEditor(dateStr, { focusAbsence = false } = {}) {
  const dlg = $('#dlg');
  const day = structuredClone(getDay(dateStr));
  day.segments = day.segments || [];
  const breakMode = day.breakMin != null ? 'manual' : day.noBreaks ? 'off' : 'auto';

  const absOptions = Object.entries(ABSENCE_TYPES)
    .map(([k, v]) => `<option value="${k}" ${day.absence?.type === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('');

  dlg.innerHTML = `
    <form method="dialog" id="day-form">
      <h2>${esc(dateLabel(dateStr))}</h2>
      ${holidayName(dateStr) ? `<p class="small"><span class="pill">${esc(holidayName(dateStr))}</span></p>` : ''}
      <div class="muted small" style="margin-bottom:6px">Příchod – odchod</div>
      <div id="segs"></div>
      <button type="button" class="link" id="add-seg">+ přidat úsek</button>

      <label class="field"><span>Absence</span>
        <select id="abs-type"><option value="">žádná</option>${absOptions}</select>
      </label>
      <label class="field" id="abs-hours-wrap" hidden><span>Hodin absence</span>
        <input id="abs-hours" type="number" inputmode="decimal" step="0.25" min="0" max="24" value="${esc(day.absence?.hours ?? '')}">
      </label>

      <label class="field"><span>Přestávky</span>
        <select id="brk-mode">
          <option value="auto" ${breakMode === 'auto' ? 'selected' : ''}>Automaticky (${state.settings.breaks.join(' + ')} min)</option>
          <option value="off" ${breakMode === 'off' ? 'selected' : ''}>Bez přestávek</option>
          <option value="manual" ${breakMode === 'manual' ? 'selected' : ''}>Ručně</option>
        </select>
      </label>
      <label class="field" id="brk-min-wrap" hidden><span>Přestávky celkem (min)</span>
        <input id="brk-min" type="number" inputmode="numeric" min="0" step="5" value="${esc(day.breakMin ?? '')}">
      </label>

      <label class="field"><span>Poznámka</span>
        <input id="note" type="text" value="${esc(day.note || '')}" placeholder="např. školení">
      </label>

      <div class="card small" id="preview"></div>

      <div class="btnrow">
        <button type="button" class="danger" id="del-day">Smazat</button>
        <button type="button" id="cancel">Zrušit</button>
        <button type="submit" class="primary">Uložit</button>
      </div>
    </form>`;

  const segsEl = $('#segs', dlg);
  const renderSegs = () => {
    segsEl.innerHTML = day.segments.map((s, i) => `
      <div class="seg">
        <input type="time" data-i="${i}" data-k="in" value="${esc(s.in || '')}" aria-label="Příchod">
        <input type="time" data-i="${i}" data-k="out" value="${esc(s.out || '')}" aria-label="Odchod">
        <button type="button" data-del="${i}" aria-label="Odebrat úsek">✕</button>
      </div>`).join('') || '<p class="muted small">Bez záznamu příchodu.</p>';
    segsEl.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => { day.segments[inp.dataset.i][inp.dataset.k] = inp.value || undefined; preview(); };
    });
    segsEl.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = () => { day.segments.splice(Number(b.dataset.del), 1); renderSegs(); preview(); };
    });
  };

  const absType = $('#abs-type', dlg);
  const absHours = $('#abs-hours', dlg);
  const brkMode = $('#brk-mode', dlg);
  const brkMin = $('#brk-min', dlg);

  const collect = () => {
    const d = { segments: day.segments.filter((s) => s.in || s.out).map((s) => ({ in: s.in, ...(s.out ? { out: s.out } : {}) })) };
    if (absType.value) {
      d.absence = { type: absType.value };
      if (ABSENCE_TYPES[absType.value].credit === 'hours') d.absence.hours = Number(absHours.value) || 0;
    }
    if (brkMode.value === 'off') d.noBreaks = true;
    if (brkMode.value === 'manual') d.breakMin = Number(brkMin.value) || 0;
    const note = $('#note', dlg).value.trim();
    if (note) d.note = note;
    return d;
  };

  const preview = () => {
    $('#abs-hours-wrap', dlg).hidden = !(absType.value && ABSENCE_TYPES[absType.value].credit === 'hours');
    $('#brk-min-wrap', dlg).hidden = brkMode.value !== 'manual';
    const d = collect();
    const c = computeDay(dateStr, d, state.settings, dateStr === todayStr() ? nowMin() : null);
    $('#preview', dlg).innerHTML = `
      ${c.start && c.start !== c.rawStart ? `<div class="row"><span class="muted">Začátek směny</span><span>${c.start} (příchod ${c.rawStart})</span></div>` : ''}
      <div class="row"><span class="muted">Přítomnost</span><span>${fmtHM(c.presence)}</span></div>
      <div class="row"><span class="muted">Přestávky</span><span>${c.breaks} min</span></div>
      <div class="row"><span class="muted">Odpracováno</span><span>${fmtHM(c.worked)} · ${fmtDec(c.worked)} h</span></div>
      ${c.credit ? `<div class="row"><span class="muted">Započteno za absenci</span><span>${fmtHM(c.credit)}</span></div>` : ''}
      <div class="row"><span class="muted">Přesčas</span><span class="${signClass(c.overtime)}">${c.hasRecord ? fmtHM(c.overtime, { sign: true }) : '–'}</span></div>`;
  };

  $('#add-seg', dlg).onclick = () => { day.segments.push({}); renderSegs(); };
  absType.onchange = preview; absHours.oninput = preview; brkMode.onchange = preview; brkMin.oninput = preview;
  $('#cancel', dlg).onclick = () => dlg.close();
  $('#del-day', dlg).onclick = () => {
    if (!confirm('Smazat všechny záznamy tohoto dne?')) return;
    setDay(dateStr, {});
    dlg.close();
    render();
    toast('Den smazán');
  };
  $('#day-form', dlg).onsubmit = (e) => {
    e.preventDefault();
    const d = collect();
    const bad = d.segments.find((s) => !s.in);
    if (bad) { alert('U každého úseku vyplň čas příchodu.'); return; }
    setDay(dateStr, d);
    dlg.close();
    render();
    toast('Uloženo');
  };

  renderSegs();
  preview();
  dlg.showModal();
  if (focusAbsence) absType.focus();
}

// ---------------- Přehled měsíce ----------------

function monthDates(y, m) {
  const n = daysInMonth(y, m);
  return Array.from({ length: n }, (_, i) => ymd(new Date(y, m, i + 1)));
}

function renderMonth() {
  const { y, m } = monthCursor;
  const t = todayStr();
  const nm = nowMin();
  const dates = monthDates(y, m);
  const sum = summarize(dates, state.days, state.settings, t, nm);
  const monthEnd = dates[dates.length - 1];
  const bal = balanceMin(state.days, state.settings, monthEnd < t ? monthEnd : t, nm);
  const fullTarget = dates.reduce((a, d) => a + computeDay(d, {}, state.settings).target, 0);
  const vacUsed = vacationUsed(state.days, y);
  const firstDate = state.settings.startDate || firstRecordDate(state.days) || t;

  const rows = dates.slice().reverse().map((d) => {
    const day = state.days[d] || {};
    const c = computeDay(d, day, state.settings, d === t ? nm : null);
    const dt = parseYmd(d);
    const hol = holidayName(d);
    const off = c.target === 0;
    if (d > t && !c.hasRecord) return '';
    const mid = [
      day.segments?.length ? esc(segmentsText(day)) : '',
      absencePill(day),
      hol ? `<span class="pill">${esc(hol)}</span>` : '',
      !c.hasRecord && !off && d < t && d >= firstDate ? '<span class="pill red">chybí</span>' : '',
      day.note ? `<span class="small">${esc(day.note)}</span>` : '',
    ].filter(Boolean).join(' ');
    return `
      <div class="day ${off ? 'off' : ''} ${d === t ? 'today' : ''}" data-date="${d}">
        <div class="d">${WEEKDAYS[dt.getDay()]} ${dt.getDate()}.</div>
        <div class="t">${mid || '&nbsp;'}</div>
        <div class="w">${c.hasRecord ? fmtHM(c.worked + c.credit) : ''}${c.hasRecord ? `<small class="${signClass(c.overtime)}">${c.running ? 'běží' : fmtHM(c.overtime, { sign: true })}</small>` : ''}</div>
      </div>`;
  }).join('');

  $('#view-month').innerHTML = `
    <div class="monthnav">
      <button id="prev-m" aria-label="Předchozí měsíc">‹</button>
      <h1 style="margin:0">${MONTHS[m]} ${y}</h1>
      <button id="next-m" aria-label="Další měsíc">›</button>
    </div>
    ${sum.missing ? `<div class="banner">Chybí záznam u ${sum.missing} pracovních dnů.</div>` : ''}
    <div class="grid2">
      <div class="stat"><div class="label">Odpracováno</div><div class="value">${fmtHM(sum.worked)}</div><div class="sub">${fmtDec(sum.worked)} h</div></div>
      <div class="stat"><div class="label">Fond (celý měsíc)</div><div class="value">${fmtHM(fullTarget)}</div><div class="sub">do dneška ${fmtDec(sum.target)} h</div></div>
      <div class="stat"><div class="label">Přesčas za měsíc</div><div class="value ${signClass(sum.overtime)}">${fmtHM(sum.overtime, { sign: true })}</div><div class="sub">${fmtDec(sum.overtime, { sign: true })} h</div></div>
      <div class="stat"><div class="label">Saldo celkem</div><div class="value ${signClass(bal)}">${fmtHM(bal, { sign: true })}</div><div class="sub">${fmtDec(bal, { sign: true })} h</div></div>
    </div>
    <div class="card small" style="margin-top:10px">
      <div class="row"><span class="muted">Absence započtená v měsíci</span><span>${fmtHM(sum.credit)}</span></div>
      <div class="row"><span class="muted">Dovolená ${y}</span><span>vyčerpáno ${String(vacUsed).replace('.', ',')} z ${state.settings.vacationDays} · zbývá ${String(state.settings.vacationDays - vacUsed).replace('.', ',')}</span></div>
    </div>
    <div class="btnrow" style="margin-bottom:10px">
      <button id="add-day">+ Zapsat den</button>
      <button id="csv">Export CSV</button>
    </div>
    <div class="card daylist">${rows || '<p class="muted">V tomto měsíci zatím nic.</p>'}</div>
  `;

  $('#prev-m').onclick = () => { monthCursor = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }; renderMonth(); };
  $('#next-m').onclick = () => { monthCursor = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }; renderMonth(); };
  $('#csv').onclick = () => exportCsv(y, m);
  $('#add-day').onclick = pickDate;
  document.querySelectorAll('#view-month .day').forEach((el) => { el.onclick = () => openDayEditor(el.dataset.date); });
}

function pickDate() {
  const dlg = $('#dlg');
  dlg.innerHTML = `
    <form method="dialog" id="pick-form">
      <h2>Který den?</h2>
      <p class="muted small">Třeba plánovaná dovolená nebo zpětný zápis.</p>
      <input type="date" id="pick" value="${todayStr()}" required>
      <div class="btnrow" style="margin-top:14px">
        <button type="button" id="pick-cancel">Zrušit</button>
        <button type="submit" class="primary">Pokračovat</button>
      </div>
    </form>`;
  $('#pick-cancel', dlg).onclick = () => dlg.close();
  $('#pick-form', dlg).onsubmit = (e) => {
    e.preventDefault();
    const v = $('#pick', dlg).value;
    dlg.close();
    if (v) openDayEditor(v);
  };
  dlg.showModal();
}

function exportCsv(y, m) {
  const t = todayStr();
  const header = ['Datum', 'Den', 'Úseky', 'Začátek (počítaný)', 'Přítomnost', 'Přestávky (min)', 'Odpracováno (h)', 'Odpracováno', 'Fond (h)', 'Absence', 'Započteno (h)', 'Přesčas (h)', 'Přesčas', 'Poznámka'];
  const lines = [header];
  for (const d of monthDates(y, m)) {
    const day = state.days[d] || {};
    const c = computeDay(d, day, state.settings, d === t ? nowMin() : null);
    const dt = parseYmd(d);
    lines.push([
      `${dt.getDate()}.${dt.getMonth() + 1}.${dt.getFullYear()}`,
      WEEKDAYS[dt.getDay()],
      segmentsText(day),
      c.start || '',
      c.presence ? fmtHM(c.presence) : '',
      c.breaks || '',
      c.worked ? fmtDec(c.worked) : '',
      c.worked ? fmtHM(c.worked) : '',
      fmtDec(c.target),
      [day.absence ? ABSENCE_TYPES[day.absence.type]?.label : '', holidayName(d) || ''].filter(Boolean).join(' / '),
      c.credit ? fmtDec(c.credit) : '',
      c.hasRecord ? fmtDec(c.overtime).replace('−', '-') : '',
      c.hasRecord ? fmtHM(c.overtime).replace('−', '-') : '',
      day.note || '',
    ]);
  }
  const csv = '﻿' + lines.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  download(`dochazka-${y}-${String(m + 1).padStart(2, '0')}.csv`, csv, 'text/csv;charset=utf-8');
}

// ---------------- Spolujízda ----------------

function renderRide() {
  import('./ride.js')
    .then((m) => m.mountRide($('#view-ride')))
    .catch((e) => { $('#view-ride').innerHTML = `<h1>Spolujízda</h1><div class="banner">${esc(e.message)}</div>`; });
}

// ---------------- Nastavení ----------------

function renderSettings() {
  const s = state.settings;
  const wd = [1, 2, 3, 4, 5, 6, 0];
  $('#view-settings').innerHTML = `
    <h1>Nastavení</h1>
    <div class="card">
      <label class="field"><span>Úvazek (hodin za den)</span>
        <input id="s-hours" type="number" inputmode="decimal" step="0.25" min="0" max="24" value="${s.dailyHours}"></label>
      <div class="muted small">Pracovní dny</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px 14px">
        ${wd.map((d) => `<label class="check"><input type="checkbox" data-wd="${d}" ${s.workDays.includes(d) ? 'checked' : ''}> ${WEEKDAYS[d]}</label>`).join('')}
      </div>
    </div>

    <h2>Přestávky</h2>
    <div class="card">
      <label class="check"><input type="checkbox" id="s-auto" ${s.autoBreaks ? 'checked' : ''}> Odečítat přestávky automaticky</label>
      <label class="field"><span>Délky přestávek v minutách (oddělit čárkou)</span>
        <input id="s-breaks" type="text" inputmode="numeric" value="${s.breaks.join(', ')}"></label>
      <label class="field"><span>Odečíst až při přítomnosti delší než (hodin)</span>
        <input id="s-thr" type="number" inputmode="decimal" step="0.25" min="0" value="${s.breakThresholdH}"></label>
      <p class="muted small" style="margin:0">U konkrétního dne jde přestávky vypnout nebo zadat ručně v „Upravit den“.</p>
    </div>

    <h2>Můj plán</h2>
    <div class="card">
      <p class="muted small" style="margin-top:0">Pro každý den počet hodin (např. 10) nebo čas odchodu (např. 12:00). Prázdné = bez plánu.</p>
      <div class="grid2">
        ${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="field" style="margin:4px 0"><span>${WEEKDAYS[d]}</span>
          <input data-plan="${d}" type="text" inputmode="text" value="${esc(s.dayPlan?.[d] ?? '')}" placeholder="–"></label>`).join('')}
      </div>
    </div>

    <h2>Směny a odchod</h2>
    <div class="card">
      <div class="muted small">Příchod v tomto rozmezí se počítá od začátku směny (jen první příchod dne).</div>
      <div id="s-rules"></div>
      <button type="button" class="link" id="s-rule-add">+ přidat pravidlo</button>
      <label class="field"><span>Varianty „Kdy jít domů“ (hodiny, oddělit čárkou)</span>
        <input id="s-presets" type="text" inputmode="decimal" value="${(s.leavePresets || []).map(hDec).join('; ')}"></label>
      <p class="muted small" style="margin:0">Desetinná čísla piš s čárkou, varianty odděl středníkem: 7,6; 8; 9; 10</p>
    </div>

    <h2>Přesčasy a dovolená</h2>
    <div class="card">
      <label class="field"><span>Počáteční saldo přesčasů (hodin, může být záporné)</span>
        <input id="s-bal" type="number" inputmode="decimal" step="0.01" value="${Math.round((s.startBalanceMin / 60) * 100) / 100}"></label>
      <label class="field"><span>Saldo počítat od data (prázdné = od prvního záznamu)</span>
        <input id="s-start" type="date" value="${s.startDate || ''}"></label>
      <label class="field"><span>Nárok dovolené za rok (dnů)</span>
        <input id="s-vac" type="number" inputmode="decimal" step="0.5" min="0" value="${s.vacationDays}"></label>
      <p class="muted small" style="margin:0">Svátky: Hessen (doplňují se automaticky).</p>
    </div>

    <h2>Data</h2>
    <div class="card">
      <p class="muted small" style="margin-top:0">Docházka je uložená jen v tomto telefonu. Občas si stáhni zálohu.</p>
      <div class="btnrow">
        <button id="backup">Stáhnout zálohu</button>
        <button id="restore">Obnovit ze zálohy</button>
      </div>
      <input type="file" id="restore-file" accept="application/json,.json" hidden>
    </div>
    <p class="muted small" style="text-align:center">Docházka · verze ${window.APP_VERSION || ''}</p>
  `;

  const num = (id) => Number(String($(id).value).replace(',', '.'));
  const bind = (id, fn, ev = 'change') => { $(id).addEventListener(ev, () => { fn(); save(); toast('Uloženo'); }); };

  bind('#s-hours', () => { const v = num('#s-hours'); if (v >= 0 && v <= 24) s.dailyHours = v; });
  document.querySelectorAll('#view-settings [data-wd]').forEach((cb) => {
    cb.addEventListener('change', () => {
      s.workDays = [...document.querySelectorAll('#view-settings [data-wd]:checked')].map((x) => Number(x.dataset.wd));
      save(); toast('Uloženo');
    });
  });
  bind('#s-auto', () => { s.autoBreaks = $('#s-auto').checked; });
  bind('#s-breaks', () => {
    const arr = $('#s-breaks').value.split(/[,;\s]+/).map(Number).filter((n) => n > 0);
    s.breaks = arr;
    $('#s-breaks').value = arr.join(', ');
  });
  bind('#s-thr', () => { const v = num('#s-thr'); if (v >= 0) s.breakThresholdH = v; });
  bind('#s-bal', () => { s.startBalanceMin = Math.round((num('#s-bal') || 0) * 60); });
  bind('#s-start', () => { s.startDate = $('#s-start').value || null; });
  bind('#s-vac', () => { const v = num('#s-vac'); if (v >= 0) s.vacationDays = v; });
  bind('#s-presets', () => {
    const arr = $('#s-presets').value.split(/[;\s]+/).map((x) => Number(x.replace(',', '.'))).filter((n) => n > 0 && n <= 16);
    s.leavePresets = [...new Set(arr)].sort((a, b) => a - b);
    $('#s-presets').value = s.leavePresets.map(hDec).join('; ');
  });
  document.querySelectorAll('#view-settings [data-plan]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const v = inp.value.trim();
      const p = parsePlan(v);
      if (v && !p) { alert('Zadej počet hodin (např. 10 nebo 7,6) nebo čas odchodu (např. 12:00).'); return; }
      s.dayPlan = { ...(s.dayPlan || {}) };
      if (p) s.dayPlan[inp.dataset.plan] = p.leave || hDec(p.hours); else delete s.dayPlan[inp.dataset.plan];
      inp.value = s.dayPlan[inp.dataset.plan] || '';
      save(); toast('Uloženo');
    });
  });
  const renderRules = () => {
    $('#s-rules').innerHTML = (s.shiftRules || []).map((r, i) => `
      <div class="seg" style="grid-template-columns:1fr auto 1fr 44px;margin-top:8px">
        <input type="time" data-r="${i}" data-k="from" value="${r.from}" aria-label="Příchod od">
        <span class="muted small">až</span>
        <input type="time" data-r="${i}" data-k="to" value="${r.to}" aria-label="Začátek směny">
        <button type="button" data-rdel="${i}" aria-label="Odebrat pravidlo">✕</button>
      </div>
      <div class="muted small">příchod ${r.from}–${r.to} → počítá se od ${r.to}</div>`).join('') || '<p class="muted small">Žádná pravidla.</p>';
    $('#s-rules').querySelectorAll('input').forEach((inp) => {
      inp.onchange = () => {
        if (!inp.value) return;
        s.shiftRules[inp.dataset.r][inp.dataset.k] = inp.value;
        save(); renderRules(); toast('Uloženo');
      };
    });
    $('#s-rules').querySelectorAll('[data-rdel]').forEach((b) => {
      b.onclick = () => { s.shiftRules.splice(Number(b.dataset.rdel), 1); save(); renderRules(); toast('Uloženo'); };
    });
  };
  renderRules();
  $('#s-rule-add').onclick = () => {
    s.shiftRules = s.shiftRules || [];
    s.shiftRules.push({ from: '13:15', to: '14:00' });
    save(); renderRules();
  };

  $('#backup').onclick = () => download(`dochazka-zaloha-${todayStr()}.json`, exportJson(), 'application/json');
  $('#restore').onclick = () => $('#restore-file').click();
  $('#restore-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!confirm('Obnovit data ze zálohy? Současná data v telefonu se přepíšou.')) return;
    try {
      importJson(await file.text());
      toast('Data obnovena');
      render();
    } catch (err) {
      alert(`Obnova selhala: ${err.message}`);
    }
  };
}

// ---------------- navigace ----------------

const renderers = { today: renderToday, month: renderMonth, ride: renderRide, settings: renderSettings };

function render() {
  renderers[currentView]();
}

function show(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${view}`; });
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  render();
  window.scrollTo(0, 0);
}

document.querySelectorAll('nav.tabs button').forEach((b) => { b.onclick = () => show(b.dataset.view); });

// obnovovat běžící čas
setInterval(() => { if (currentView === 'today' && !$('#dlg').open && document.activeElement?.id !== 'leave-h') renderToday(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#dlg').open && currentView !== 'ride') render(); });

show('today');

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}
