import test from 'node:test';
import assert from 'node:assert/strict';
import { weekSunday, defaultDate, seatPrice, netDebts, personTotals, fmtMoney, inWeek } from '../js/ride-calc.js';

const T = '2026-12-31';

test('týden a výchozí data', () => {
  assert.equal(weekSunday('2026-12-09'), '2026-12-06'); // středa → neděle
  assert.equal(weekSunday('2026-12-06'), '2026-12-06');
  assert.equal(defaultDate('2026-12-06', 'tam'), '2026-12-06');
  assert.equal(defaultDate('2026-12-06', 'zpet'), '2026-12-11');
  assert.ok(inWeek('2026-12-07', '2026-12-06')); // pondělí patří do týdne
  assert.ok(!inWeek('2026-12-13', '2026-12-06'));
});

test('cena za místo – počet lidí vs. sedadla', () => {
  const r = { price: 60, seats: 5, passengers: ['b', 'c'], driver_id: 'a' };
  assert.equal(seatPrice(r), 20);
  assert.equal(seatPrice({ ...r, split_mode: 'seats' }), 12);
});

test('vzájemné započtení a platby', () => {
  const rides = [
    { ride_date: '2026-12-06', driver_id: 'michal', price: 60, seats: 5, passengers: ['petr', 'jana'] }, // 20 / os
    { ride_date: '2026-12-11', driver_id: 'petr', price: 30, seats: 4, passengers: ['michal'] },          // 15 / os
    { ride_date: '2026-12-11', driver_id: 'petr', price: 99, seats: 4, passengers: ['michal'], status: 'cancelled' },
    { ride_date: '2027-01-10', driver_id: 'petr', price: 99, seats: 4, passengers: ['michal'] },          // budoucí
  ];
  let d = netDebts(rides, [], T);
  assert.deepEqual(d, [
    { from: 'jana', to: 'michal', amount: 20 },
    { from: 'petr', to: 'michal', amount: 5 },
  ]);
  d = netDebts(rides, [{ from_id: 'jana', to_id: 'michal', amount: 20 }, { from_id: 'petr', to_id: 'michal', amount: 10 }], T);
  assert.deepEqual(d, [{ from: 'michal', to: 'petr', amount: 5 }]);
});

test('součty osoby a formát', () => {
  const rides = [
    { ride_date: '2026-12-06', driver_id: 'michal', price: 40, seats: 5, passengers: ['petr', 'jana', 'eva'] }, // 10 / os
    { ride_date: '2026-12-11', driver_id: 'petr', price: 30, seats: 3, passengers: ['michal'] },                // 15
  ];
  assert.deepEqual(personTotals(rides, 'michal', T), { paid: 15, earned: 30, ridesAsPassenger: 1, ridesAsDriver: 1 });
  assert.equal(fmtMoney(13.333), '13,33 €');
});
