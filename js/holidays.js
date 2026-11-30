// Gesetzliche Feiertage – Hessen
import { ymd } from './dates.js';

function easterSunday(year) {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher)
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function plusDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

const cache = new Map();

/** Map 'YYYY-MM-DD' -> název svátku pro daný rok (Hessen). */
export function holidaysHessen(year) {
  if (cache.has(year)) return cache.get(year);
  const e = easterSunday(year);
  const list = [
    [new Date(year, 0, 1), 'Nový rok'],
    [plusDays(e, -2), 'Velký pátek'],
    [plusDays(e, 1), 'Velikonoční pondělí'],
    [new Date(year, 4, 1), 'Svátek práce'],
    [plusDays(e, 39), 'Nanebevstoupení Páně'],
    [plusDays(e, 50), 'Svatodušní pondělí'],
    [plusDays(e, 60), 'Boží tělo'],
    [new Date(year, 9, 3), 'Den německé jednoty'],
    [new Date(year, 11, 25), '1. svátek vánoční'],
    [new Date(year, 11, 26), '2. svátek vánoční'],
  ];
  const map = new Map(list.map(([d, n]) => [ymd(d), n]));
  cache.set(year, map);
  return map;
}

export function holidayName(dateStr) {
  const year = Number(dateStr.slice(0, 4));
  return holidaysHessen(year).get(dateStr) || null;
}
