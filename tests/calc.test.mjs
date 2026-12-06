import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS as S, computeDay, fmtHM, fmtDec, expectedLeaveMin, balanceMin, summarize, vacationUsed,
} from '../js/calc.js';
import { holidaysHessen } from '../js/holidays.js';
import { toMin } from '../js/dates.js';

test('formátování', () => {
  assert.equal(fmtHM(454), '7h 34m');
  assert.equal(fmtDec(454), '7,57');
  assert.equal(fmtHM(-65), '−1h 05m');
  assert.equal(fmtHM(30, { sign: true }), '+0h 30m');
  assert.equal(fmtDec(-90), '−1,50');
});

test('běžný den s automatickými přestávkami', () => {
  // 2026-11-30 je pondělí
  const c = computeDay('2026-11-30', { segments: [{ in: '07:00', out: '15:45' }] }, S);
  assert.equal(c.presence, 525);
  assert.equal(c.breaks, 45);
  assert.equal(c.worked, 480);
  assert.equal(c.overtime, 0);
});

test('krátký den bez přestávek, vypnuté přestávky, ruční přestávka', () => {
  assert.equal(computeDay('2026-11-30', { segments: [{ in: '08:00', out: '13:00' }] }, S).breaks, 0);
  assert.equal(computeDay('2026-11-30', { noBreaks: true, segments: [{ in: '07:00', out: '16:00' }] }, S).worked, 540);
  assert.equal(computeDay('2026-11-30', { breakMin: 20, segments: [{ in: '07:00', out: '16:00' }] }, S).worked, 520);
});

test('víc úseků a lékař', () => {
  const day = { segments: [{ in: '07:00', out: '09:00' }, { in: '11:00', out: '16:00' }], absence: { type: 'doctor', hours: 2 } };
  const c = computeDay('2026-11-30', day, S);
  assert.equal(c.presence, 420);
  assert.equal(c.worked, 375);
  assert.equal(c.credit, 120);
  assert.equal(c.overtime, 15);
});

test('dovolená, půl dne, volno z přesčasů, víkend', () => {
  assert.equal(computeDay('2026-11-30', { absence: { type: 'vacation' } }, S).overtime, 0);
  assert.equal(computeDay('2026-11-30', { absence: { type: 'comp' } }, S).overtime, -480);
  const half = computeDay('2026-11-30', { absence: { type: 'vacation_half' }, segments: [{ in: '07:00', out: '11:00' }] }, S);
  assert.equal(half.overtime, 0);
  const sat = computeDay('2026-11-28', { segments: [{ in: '08:00', out: '10:00' }] }, S);
  assert.equal(sat.target, 0);
  assert.equal(sat.overtime, 120);
});

test('svátky Hessen 2026', () => {
  const h = holidaysHessen(2026);
  assert.equal(h.size, 10);
  assert.ok(h.has('2026-04-03')); // Velký pátek
  assert.ok(h.has('2026-04-06')); // Velikonoční pondělí
  assert.ok(h.has('2026-05-14')); // Nanebevstoupení
  assert.ok(h.has('2026-05-25')); // Svatodušní pondělí
  assert.ok(h.has('2026-06-04')); // Boží tělo
  assert.equal(computeDay('2026-12-25', {}, S).target, 0);
});

test('odhad odchodu', () => {
  const day = { segments: [{ in: '07:00' }] };
  assert.equal(expectedLeaveMin('2026-11-30', day, S, toMin('10:00')), toMin('15:45'));
  assert.equal(expectedLeaveMin('2026-11-30', { ...day, noBreaks: true }, S, toMin('10:00')), toMin('15:00'));
});

test('saldo a souhrn', () => {
  const days = {
    '2026-11-23': { segments: [{ in: '07:00', out: '16:45' }] }, // +60
    '2026-11-24': { segments: [{ in: '07:00', out: '15:15' }] }, // -30
    '2026-11-25': { absence: { type: 'vacation' } },
  };
  assert.equal(balanceMin(days, { ...S, startBalanceMin: 10 }, '2026-11-30', 0), 40);
  const sum = summarize(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'], days, S, '2026-11-30', 0);
  assert.equal(sum.missing, 1);
  assert.equal(sum.vacation, 1);
  assert.equal(vacationUsed(days, 2026), 1);
});

test('běžící dnešek se do salda nepočítá, chybějící dny až od prvního záznamu', () => {
  const days = {
    '2026-11-23': { segments: [{ in: '07:00', out: '16:45' }] }, // +60
    '2026-11-30': { segments: [{ in: '07:00' }] },
  };
  assert.equal(balanceMin(days, S, '2026-11-30', toMin('09:00')), 60);
  const dates = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const sum = summarize(dates, days, S, '2026-11-30', toMin('09:00'));
  assert.equal(sum.overtime, 60);
  assert.equal(sum.missing, 4); // 24.–27.
});

import { effectiveStart, leaveForGoal } from '../js/calc.js';

test('pravidlo směny 5:15–6:00 → 6:00', () => {
  assert.equal(effectiveStart('05:50', S), '06:00');
  assert.equal(effectiveStart('05:15', S), '06:00');
  assert.equal(effectiveStart('05:10', S), '05:10');
  assert.equal(effectiveStart('06:05', S), '06:05');
  const c = computeDay('2026-11-30', { segments: [{ in: '05:50', out: '14:45' }] }, S);
  assert.equal(c.start, '06:00');
  assert.equal(c.rawStart, '05:50');
  assert.equal(c.worked, 480);
  // běžící den v 5:55 – zatím nic
  assert.equal(computeDay('2026-11-30', { segments: [{ in: '05:50' }] }, S, toMin('05:55')).presence, 0);
  // druhý úsek se nezaokrouhluje
  assert.equal(computeDay('2026-11-30', { segments: [{ in: '05:50', out: '09:00' }, { in: '05:30', out: '05:40' }] }, { ...S, autoBreaks: false }).presence, 190);
});

test('kdy jít domů pro různé cíle', () => {
  const day = { segments: [{ in: '05:50' }] };
  const at = (h) => leaveForGoal('2026-11-30', day, S, toMin('05:55'), h * 60);
  assert.equal(at(8), toMin('14:45'));
  assert.equal(at(7.6), toMin('14:21'));
  assert.equal(at(10), toMin('16:45'));
  assert.equal(at(5), toMin('11:00')); // pod prahem bez přestávek
  const day2 = { segments: [{ in: '07:00' }] };
  assert.equal(leaveForGoal('2026-11-30', day2, S, toMin('12:00'), 9 * 60), toMin('16:45'));
});

import { parsePlan, workedIfLeaveAt } from '../js/calc.js';

test('denní plán', () => {
  assert.deepEqual(parsePlan('10'), { hours: 10 });
  assert.deepEqual(parsePlan('7,6'), { hours: 7.6 });
  assert.deepEqual(parsePlan('12:00'), { leave: '12:00' });
  assert.equal(parsePlan(''), null);
  // pátek 6:00–12:00 = 6 h bez přestávek
  const fri = workedIfLeaveAt('2026-12-04', { segments: [{ in: '05:50' }] }, S, toMin('12:00'));
  assert.equal(fri.worked, 360);
  assert.equal(fri.overtime, -120);
  assert.equal(leaveForGoal('2026-12-07', { segments: [{ in: '06:00' }] }, S, toMin('06:01'), 600), toMin('16:45'));
});
