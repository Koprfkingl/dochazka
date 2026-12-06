// Čisté výpočty docházky – bez DOM a bez úložiště (testovatelné v Node)
import { toMin, parseYmd } from './dates.js';
import { holidayName } from './holidays.js';

export const DEFAULT_SETTINGS = {
  dailyHours: 8,          // úvazek za den
  workDays: [1, 2, 3, 4, 5], // Po–Pá (0 = neděle)
  autoBreaks: true,       // automatické přestávky
  breaks: [15, 30],       // délky přestávek v minutách
  breakThresholdH: 6,     // odečíst až při přítomnosti delší než X h
  vacationDays: 30,       // nárok dovolené za rok
  startBalanceMin: 0,     // počáteční saldo přesčasů (minuty)
  startDate: null,        // od kdy se počítá saldo (YYYY-MM-DD), null = od prvního záznamu
  // příchod v intervalu <from, to) se počítá jako začátek směny v `to`
  shiftRules: [{ from: '05:15', to: '06:00' }],
  leavePresets: [7.6, 8, 9, 10], // varianty „kdy jít domů“ (hodiny)
  leaveCustomH: 8.5,
  // osobní plán podle dne v týdnu (0 = neděle): '10' = hodin, '12:00' = odchod v daný čas
  dayPlan: { 1: '10', 2: '10', 3: '10', 4: '10', 5: '12:00' },
};

/** Rozparsuje položku plánu: { hours } nebo { leave } nebo null. */
export function parsePlan(v) {
  if (v == null) return null;
  const t = String(v).trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,2})[:.](\d{2})$/);
  if (t.includes(':') && m) return { leave: `${m[1].padStart(2, '0')}:${m[2]}` };
  const h = Number(t.replace(',', '.'));
  return h > 0 && h <= 16 ? { hours: h } : null;
}

export const ABSENCE_TYPES = {
  vacation:      { label: 'Dovolená',          credit: 'full', vacation: 1 },
  vacation_half: { label: 'Dovolená ½ dne',    credit: 'half', vacation: 0.5 },
  sick:          { label: 'Nemoc',             credit: 'full' },
  doctor:        { label: 'Lékař',             credit: 'hours' },
  comp:          { label: 'Volno z přesčasů',  credit: 'none' },
  trip:          { label: 'Služební cesta',    credit: 'full' },
  other:         { label: 'Jiná absence',      credit: 'hours' },
};

/** Přítomnost v minutách ze seznamu úseků. Otevřený úsek se počítá do `nowMin`. */
export function presenceMin(segments = [], nowMin = null) {
  let total = 0;
  for (const s of segments) {
    const a = toMin(s.in);
    if (a == null) continue;
    let b = s.out ? toMin(s.out) : nowMin;
    if (b == null) continue;
    if (b < a) b += 1440; // přes půlnoc
    total += b - a;
  }
  return total;
}

export function totalBreakMin(settings) {
  return (settings.breaks || []).reduce((a, b) => a + (Number(b) || 0), 0);
}

/** Kolik minut přestávek se odečte při dané přítomnosti. */
export function breakMin(presence, day = {}, settings = DEFAULT_SETTINGS) {
  if (day.breakMin != null && day.breakMin !== '') return Math.min(presence, Number(day.breakMin));
  if (!settings.autoBreaks || day.noBreaks) return 0;
  if (presence <= settings.breakThresholdH * 60) return 0;
  return Math.min(presence, totalBreakMin(settings));
}

export function isWorkDay(dateStr, settings = DEFAULT_SETTINGS) {
  const wd = parseYmd(dateStr).getDay();
  return settings.workDays.includes(wd) && !holidayName(dateStr);
}

/** Fond (Soll) dne v minutách. */
export function targetMin(dateStr, settings = DEFAULT_SETTINGS) {
  return isWorkDay(dateStr, settings) ? Math.round(settings.dailyHours * 60) : 0;
}

/** Minuty započtené za absenci. */
export function creditMin(day = {}, target) {
  const a = day.absence;
  if (!a || !ABSENCE_TYPES[a.type]) return 0;
  const t = ABSENCE_TYPES[a.type];
  if (a.hours != null && a.hours !== '' && t.credit === 'hours') return Math.round(Number(a.hours) * 60);
  switch (t.credit) {
    case 'full': return target;
    case 'half': return Math.round(target / 2);
    case 'hours': return Math.round(Number(a.hours || 0) * 60);
    default: return 0;
  }
}

/** Započítaný začátek směny podle pravidel (jen pro první příchod dne). */
export function effectiveStart(inTime, settings = DEFAULT_SETTINGS) {
  const t = toMin(inTime);
  if (t == null) return inTime;
  for (const r of settings.shiftRules || []) {
    const a = toMin(r.from), b = toMin(r.to);
    if (a == null || b == null) continue;
    if (t >= a && t < b) return r.to;
  }
  return inTime;
}

/** Úseky dne s upraveným prvním příchodem. */
export function effectiveSegments(segments = [], settings = DEFAULT_SETTINGS) {
  if (!segments.length || !segments[0].in) return segments;
  const first = { ...segments[0] };
  const eff = effectiveStart(first.in, settings);
  if (eff !== first.in) {
    // odešel dřív, než směna začala → nulová doba
    if (first.out && toMin(first.out) >= toMin(first.in) && toMin(first.out) < toMin(eff)) first.in = first.out;
    else first.in = eff;
  }
  return [first, ...segments.slice(1)];
}

/** Kompletní výpočet dne. */
export function computeDay(dateStr, day = {}, settings = DEFAULT_SETTINGS, nowMin = null) {
  const segs = effectiveSegments(day.segments, settings);
  const startMin = segs[0]?.in ? toMin(segs[0].in) : null;
  // běžící den před začátkem směny: zatím nula
  const presence = presenceMin(segs, nowMin != null && startMin != null && nowMin < startMin && !segs[0].out ? startMin : nowMin);
  const breaks = breakMin(presence, day, settings);
  const worked = Math.max(0, presence - breaks);
  const target = targetMin(dateStr, settings);
  const credit = creditMin(day, target);
  const hasRecord = !!(day.segments?.length || day.absence);
  const overtime = hasRecord ? worked + credit - target : 0;
  const running = !!day.segments?.some((s) => s.in && !s.out);
  const start = segs[0]?.in || null;
  const rawStart = day.segments?.[0]?.in || null;
  return { presence, breaks, worked, target, credit, overtime, hasRecord, running, start, rawStart };
}

/**
 * Kdy odejít, aby bylo odpracováno `goalMin` minut (vč. započtené absence).
 * Vrací minuty od půlnoci, nebo null, pokud den neběží.
 */
export function leaveForGoal(dateStr, day, settings, nowMin, goalMin) {
  const c = computeDay(dateStr, day, settings, nowMin);
  if (!c.running) return null;
  const needWorked = Math.max(0, goalMin - c.credit);
  let needPresence;
  if (day.breakMin != null && day.breakMin !== '') needPresence = needWorked + Number(day.breakMin);
  else if (!settings.autoBreaks || day.noBreaks) needPresence = needWorked;
  else {
    // pokud stačí přítomnost pod prahem, přestávky se neodečtou
    needPresence = needWorked <= settings.breakThresholdH * 60
      ? needWorked
      : needWorked + totalBreakMin(settings);
  }
  // čas se počítá nejdřív od začátku směny
  const from = Math.max(nowMin, c.start ? toMin(c.start) : nowMin);
  return from + (needPresence - c.presence);
}

/** Kolik bude odpracováno (vč. absence), když odejdu v `leaveMin`. */
export function workedIfLeaveAt(dateStr, day, settings, leaveMin) {
  const c = computeDay(dateStr, day, settings, leaveMin);
  return { worked: c.worked + c.credit, overtime: c.worked + c.credit - c.target };
}

/** Odhad času odchodu podle fondu dne. */
export function expectedLeaveMin(dateStr, day, settings, nowMin) {
  return leaveForGoal(dateStr, day, settings, nowMin, targetMin(dateStr, settings));
}

/** Souhrn za seznam dnů (pole datumů) */
export function summarize(dates, days, settings, todayStr, nowMin) {
  const firstDate = settings.startDate || firstRecordDate(days);
  let worked = 0, target = 0, credit = 0, overtime = 0, vacation = 0, missing = 0;
  for (const d of dates) {
    const day = days[d] || {};
    const c = computeDay(d, day, settings, d === todayStr ? nowMin : null);
    // běžící dnešek se do fondu a přesčasu započte až po odchodu
    const counts = d < todayStr || (d === todayStr && !c.running);
    if (counts) target += c.target;
    worked += c.worked;
    credit += c.credit;
    if (counts) overtime += c.overtime;
    const at = day.absence && ABSENCE_TYPES[day.absence.type];
    if (at?.vacation) vacation += at.vacation;
    if (!c.hasRecord && c.target > 0 && d < todayStr && (!firstDate || d >= firstDate)) missing++;
  }
  return { worked, target, credit, overtime, vacation, missing };
}

/** Průběžné saldo přesčasů ke dni todayStr včetně. */
export function balanceMin(days, settings, todayStr, nowMin) {
  let total = Number(settings.startBalanceMin) || 0;
  for (const [d, day] of Object.entries(days)) {
    if (d > todayStr) continue;
    if (settings.startDate && d < settings.startDate) continue;
    const c = computeDay(d, day, settings, d === todayStr ? nowMin : null);
    if (d === todayStr && c.running) continue; // dnešek až po odchodu
    total += c.overtime;
  }
  return total;
}

export function firstRecordDate(days) {
  const keys = Object.keys(days).sort();
  return keys[0] || null;
}

export function vacationUsed(days, year) {
  let n = 0;
  for (const [d, day] of Object.entries(days)) {
    if (!d.startsWith(String(year))) continue;
    const at = day.absence && ABSENCE_TYPES[day.absence.type];
    if (at?.vacation) n += at.vacation;
  }
  return n;
}

// ---------- formátování ----------

/** 454 -> "7h 34m", -65 -> "−1h 05m" */
export function fmtHM(min, { sign = false } = {}) {
  const m = Math.round(min);
  const neg = m < 0;
  const a = Math.abs(m);
  const s = `${Math.floor(a / 60)}h ${String(a % 60).padStart(2, '0')}m`;
  if (neg) return `−${s}`;
  return sign && m > 0 ? `+${s}` : s;
}

/** 454 -> "7,57" */
export function fmtDec(min, { sign = false } = {}) {
  const v = Math.round((min / 60) * 100) / 100;
  const s = Math.abs(v).toFixed(2).replace('.', ',');
  if (v < 0) return `−${s}`;
  return sign && v > 0 ? `+${s}` : s;
}
