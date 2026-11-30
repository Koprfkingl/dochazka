// Lokální úložiště docházky (jen v tomto zařízení)
import { DEFAULT_SETTINGS } from './calc.js';

const KEY = 'dochazka.v1';

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const data = JSON.parse(raw);
      return { settings: { ...DEFAULT_SETTINGS, ...data.settings }, days: data.days || {} };
    }
  } catch (e) {
    console.error('Načtení dat selhalo', e);
  }
  return { settings: { ...DEFAULT_SETTINGS }, days: {} };
}

export const state = load();

export function save() {
  localStorage.setItem(KEY, JSON.stringify({ version: 1, settings: state.settings, days: state.days }));
}

export function getDay(date) {
  return state.days[date] || {};
}

export function setDay(date, day) {
  const empty = !day.segments?.length && !day.absence && !day.note && day.breakMin == null && !day.noBreaks;
  if (empty) delete state.days[date];
  else state.days[date] = day;
  save();
}

export function exportJson() {
  return JSON.stringify({ app: 'dochazka', version: 1, exported: new Date().toISOString(), settings: state.settings, days: state.days }, null, 2);
}

export function importJson(text) {
  const data = JSON.parse(text);
  if (!data || typeof data.days !== 'object') throw new Error('Soubor neobsahuje data docházky.');
  state.settings = { ...DEFAULT_SETTINGS, ...data.settings };
  state.days = data.days;
  save();
}

// požádat prohlížeč, aby data nemazal
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
