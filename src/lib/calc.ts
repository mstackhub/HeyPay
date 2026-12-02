export interface Rules {
  thresholdPct: number; // cumulative interest % of principal that triggers split
  splitRatio: number; // share of payment reducing principal after threshold
}
export const DEFAULT_RULES: Rules = { thresholdPct: 50, splitRatio: 0.5 };

export interface Row {
  pay_date: string;
  amount_paid: number;
  principal_part: number;
  interest_part: number;
  principal_after: number;
  cum_interest: number;
  interest_pct: number; // cum interest as % of original principal
}

/** Apply payments in order; returns schedule with principal/interest split. */
export function buildSchedule(
  principal: number,
  payments: { pay_date: string; amount_paid: number; manual_principal?: number }[],
  rules: Rules = DEFAULT_RULES,
): Row[] {
  let remaining = principal;
  let cum = 0;
  const sorted = [...payments].sort((a, b) => a.pay_date.localeCompare(b.pay_date));
  return sorted.map((p) => {
    let pp = 0;
    if (p.manual_principal !== undefined) {
      pp = Math.min(remaining, Math.max(0, Math.min(p.amount_paid, p.manual_principal)));
    } else if (remaining > 0 && (cum / principal) * 100 >= rules.thresholdPct) {
      pp = Math.min(remaining, p.amount_paid * rules.splitRatio);
    }
    const ip = p.amount_paid - pp;
    remaining -= pp;
    cum += ip;
    return {
      pay_date: p.pay_date,
      amount_paid: p.amount_paid,
      principal_part: round(pp),
      interest_part: round(ip),
      principal_after: round(remaining),
      cum_interest: round(cum),
      interest_pct: principal ? round((cum / principal) * 100) : 0,
    };
  });
}

/** Use stored principal_part/interest_part from DB when available, otherwise compute with rules. */
export function resolveSchedule(
  principal: number,
  payments: { pay_date: string; amount_paid: number; principal_part?: number; interest_part?: number }[],
  rules: Rules = DEFAULT_RULES,
): Row[] {
  if (payments.length > 0 && payments.every((p) => p.principal_part !== undefined && p.interest_part !== undefined)) {
    let remaining = principal;
    let cum = 0;
    const sorted = [...payments].sort((a, b) => a.pay_date.localeCompare(b.pay_date));
    return sorted.map((p) => {
      const pp = Math.min(remaining, Math.max(0, Number(p.principal_part)));
      const ip = Math.max(0, Number(p.interest_part));
      remaining = Math.max(0, remaining - pp);
      cum += ip;
      return {
        pay_date: p.pay_date,
        amount_paid: Number(p.amount_paid),
        principal_part: round(pp),
        interest_part: round(ip),
        principal_after: round(remaining),
        cum_interest: round(cum),
        interest_pct: principal ? round((cum / principal) * 100) : 0,
      };
    });
  }
  return buildSchedule(principal, payments, rules);
}

/** Admin view: deduct all payments from principal first until principal reaches 0, then all becomes interest. */
export function buildPrincipalFirstSchedule(
  principal: number,
  payments: { pay_date: string; amount_paid: number }[],
): Row[] {
  let remaining = principal;
  let cum = 0;
  const sorted = [...payments].sort((a, b) => a.pay_date.localeCompare(b.pay_date));
  return sorted.map((p) => {
    const pp = Math.min(remaining, p.amount_paid);
    const ip = p.amount_paid - pp;
    remaining -= pp;
    cum += ip;
    return {
      pay_date: p.pay_date,
      amount_paid: p.amount_paid,
      principal_part: round(pp),
      interest_part: round(ip),
      principal_after: round(remaining),
      cum_interest: round(cum),
      interest_pct: principal ? round((cum / principal) * 100) : 0,
    };
  });
}

const round = (n: number) => Math.round(n * 100) / 100;

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function weekRange(d = new Date()): [string, string] {
  const day = (d.getDay() + 6) % 7; // Monday=0
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return [ymd(mon), ymd(sun)];
}

/** Is a debt collectible on this date? */
export function isCollectDay(
  date: string,
  offWeekdays: number[],
  holidays: Set<string>,
  skipped: boolean,
): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const wd = new Date(y, m - 1, d).getDay();
  return !offWeekdays.includes(wd) && !holidays.has(date) && !skipped;
}

/** Weekly expected interest for one debt (Mon-Sun week containing `date`). */
export function weeklyExpected(
  weekStart: string,
  dailyInterest: number,
  offWeekdays: number[],
  holidays: Set<string>,
): number {
  const [y, m, d] = weekStart.split('-').map(Number);
  let n = 0;
  for (let i = 0; i < 7; i++) {
    const day = ymd(new Date(y, m - 1, d + i));
    if (isCollectDay(day, offWeekdays, holidays, false)) n++;
  }
  return n * dailyInterest;
}
