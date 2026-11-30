// Čisté výpočty spolujízdy (bez DOM a bez sítě)
import { ymd, parseYmd } from './dates.js';

export const DIRS = { tam: 'Tam', zpet: 'Zpět' };

/** Týden = neděle až sobota. Vrací datum neděle (YYYY-MM-DD). */
export function weekSunday(dateStr) {
  const d = parseYmd(dateStr);
  d.setDate(d.getDate() - d.getDay());
  return ymd(d);
}

export function addDays(dateStr, n) {
  const d = parseYmd(dateStr);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** Výchozí datum jízdy v týdnu: tam = neděle, zpět = pátek. */
export function defaultDate(sunday, direction) {
  return direction === 'tam' ? sunday : addDays(sunday, 5);
}

export function inWeek(dateStr, sunday) {
  return dateStr >= sunday && dateStr <= addDays(sunday, 6);
}

const round2 = (x) => Math.round(x * 100) / 100;

/** Počet lidí v autě (řidič + spolujezdci). */
export function occupants(ride) {
  return 1 + (ride.passengers?.length || 0);
}

/** Cena za jedno místo podle zvoleného způsobu dělení. */
export function seatPrice(ride) {
  const price = Number(ride.price) || 0;
  const div = ride.split_mode === 'seats' ? Number(ride.seats) || 1 : occupants(ride);
  return div > 0 ? price / div : 0;
}

/** Jízda se počítá do dluhů, pokud není zrušená a už proběhla. */
export function isBillable(ride, todayStr) {
  return ride.status !== 'cancelled' && ride.ride_date <= todayStr && (ride.passengers?.length || 0) > 0;
}

/**
 * Hrubé dluhy: owe[a][b] = kolik a dluží b (bez plateb).
 */
export function grossDebts(rides, todayStr) {
  const owe = {};
  const add = (a, b, v) => {
    owe[a] = owe[a] || {};
    owe[a][b] = (owe[a][b] || 0) + v;
  };
  for (const r of rides) {
    if (!isBillable(r, todayStr)) continue;
    const share = seatPrice(r);
    for (const p of r.passengers) {
      if (p !== r.driver_id) add(p, r.driver_id, share);
    }
  }
  return owe;
}

/**
 * Vzájemně započtené dluhy po odečtení plateb.
 * Vrací [{ from, to, amount }] seřazené podle částky.
 */
export function netDebts(rides, payments, todayStr) {
  const owe = grossDebts(rides, todayStr);
  const add = (a, b, v) => {
    owe[a] = owe[a] || {};
    owe[a][b] = (owe[a][b] || 0) + v;
  };
  // platba a → b snižuje dluh a vůči b (= jako by b dlužil a)
  for (const p of payments || []) add(p.to_id, p.from_id, Number(p.amount) || 0);

  const ids = new Set(Object.keys(owe));
  for (const a of Object.keys(owe)) for (const b of Object.keys(owe[a])) ids.add(b);
  const list = [];
  const arr = [...ids].sort();
  for (let i = 0; i < arr.length; i++) {
    for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j];
      const net = round2((owe[a]?.[b] || 0) - (owe[b]?.[a] || 0));
      if (net > 0.004) list.push({ from: a, to: b, amount: net });
      else if (net < -0.004) list.push({ from: b, to: a, amount: -net });
    }
  }
  return list.sort((x, y) => y.amount - x.amount);
}

/** Náklady a příjmy jedné osoby za seznam jízd. */
export function personTotals(rides, personId, todayStr) {
  let paid = 0, earned = 0, ridesAsPassenger = 0, ridesAsDriver = 0;
  for (const r of rides) {
    if (!isBillable(r, todayStr)) continue;
    const share = seatPrice(r);
    if (r.driver_id === personId) {
      ridesAsDriver++;
      earned += share * r.passengers.filter((p) => p !== personId).length;
    } else if (r.passengers.includes(personId)) {
      ridesAsPassenger++;
      paid += share;
    }
  }
  return { paid: round2(paid), earned: round2(earned), ridesAsPassenger, ridesAsDriver };
}

export function fmtMoney(v, currency = '€') {
  const s = (Math.round(Number(v) * 100) / 100).toFixed(2).replace('.', ',');
  return `${s} ${currency}`;
}
