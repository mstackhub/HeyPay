import { describe, it, expect } from 'vitest';
import { buildPrincipalFirstSchedule, buildSchedule, weeklyExpected, weekRange } from './calc';

describe('buildSchedule', () => {
  it('all interest before threshold', () => {
    const r = buildSchedule(1000, [{ pay_date: '2026-01-01', amount_paid: 40 }]);
    expect(r[0]).toMatchObject({ principal_part: 0, interest_part: 40, cum_interest: 40, interest_pct: 4 });
  });
  it('splits half after threshold', () => {
    const pays = Array.from({ length: 13 }, (_, i) => ({ pay_date: `2026-01-${String(i + 1).padStart(2, '0')}`, amount_paid: 40 }));
    const r = buildSchedule(1000, pays); // 12*40=480 <500, 13th hits 520
    expect(r[12].principal_part).toBe(0);
    const r2 = buildSchedule(1000, [...pays, { pay_date: '2026-02-01', amount_paid: 40 }]);
    expect(r2[13]).toMatchObject({ principal_part: 20, interest_part: 20, principal_after: 980 });
  });
  it('remaining principal smaller than share', () => {
    const r = buildSchedule(10, [{ pay_date: '2026-01-01', amount_paid: 10 }, { pay_date: '2026-01-02', amount_paid: 40 }], { thresholdPct: 50, splitRatio: 1 });
    expect(r[1]).toMatchObject({ principal_part: 10, interest_part: 30, principal_after: 0 });
  });
});

describe('buildPrincipalFirstSchedule', () => {
  it('deducts principal first then overflows to interest', () => {
    const r = buildPrincipalFirstSchedule(2000, [{ pay_date: '2026-01-01', amount_paid: 40 }]);
    expect(r[0]).toMatchObject({ principal_part: 40, interest_part: 0, principal_after: 1960, cum_interest: 0 });

    const r2 = buildPrincipalFirstSchedule(10, [
      { pay_date: '2026-01-01', amount_paid: 40 },
      { pay_date: '2026-01-02', amount_paid: 40 },
    ]);
    expect(r2[0]).toMatchObject({ principal_part: 10, interest_part: 30, principal_after: 0, cum_interest: 30 });
    expect(r2[1]).toMatchObject({ principal_part: 0, interest_part: 40, principal_after: 0, cum_interest: 70 });
  });
});

describe('weekly', () => {
  it('200 x 5 days', () => {
    expect(weeklyExpected('2026-11-23', 200, [0, 6], new Set())).toBe(1000);
  });
  it('holiday removes a day', () => {
    expect(weeklyExpected('2026-11-23', 200, [0, 6], new Set(['2026-11-24']))).toBe(800);
  });
  it('week range Mon-Sun', () => {
    expect(weekRange(new Date(2026, 10, 28))).toEqual(['2026-11-23', '2026-11-29']);
  });
});
