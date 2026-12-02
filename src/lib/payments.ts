import { supabase, type Debt, type Payment } from './supabase';
import { buildPrincipalFirstSchedule, buildSchedule, type Rules } from './calc';

/** Upsert a payment then recompute principal/interest split for the whole debt. */
export async function savePayment(
  debt: Debt, existing: Payment[], date: string, due: number, paid: number, rules: Rules, manualPrincipal?: number,
) {
  const map = new Map(
    existing
      .filter((p) => p.debt_id === debt.id)
      .map((p) => [
        p.pay_date,
        {
          due: p.amount_due,
          paid: p.amount_paid,
          manual_principal: p.principal_part > 0 ? p.principal_part : undefined,
        },
      ]),
  );
  map.set(date, {
    due,
    paid,
    manual_principal: manualPrincipal !== undefined ? manualPrincipal : undefined,
  });
  const rows = buildSchedule(
    debt.principal,
    [...map].map(([pay_date, v]) => ({ pay_date, amount_paid: v.paid, manual_principal: v.manual_principal })),
    rules,
  );
  const payload = rows.map((r) => ({
    debt_id: debt.id, pay_date: r.pay_date, amount_due: map.get(r.pay_date)!.due, amount_paid: r.amount_paid,
    principal_part: r.principal_part, interest_part: r.interest_part,
    principal_after: r.principal_after, cum_interest: r.cum_interest,
  }));
  return supabase.from('payments').upsert(payload, { onConflict: 'debt_id,pay_date' });
}

export async function recomputeDebtPayments(debtId: string, principal: number, existing: Payment[], rules: Rules) {
  const mine = existing.filter((p) => p.debt_id === debtId);
  if (mine.length === 0) return;
  const rows = buildSchedule(
    principal,
    mine.map((p) => ({
      pay_date: p.pay_date,
      amount_paid: p.amount_paid,
      manual_principal: p.principal_part > 0 ? p.principal_part : undefined,
    })),
    rules,
  );
  const payload = rows.map((r) => {
    const prev = mine.find((p) => p.pay_date === r.pay_date)!;
    return {
      debt_id: debtId, pay_date: r.pay_date, amount_due: prev.amount_due, amount_paid: r.amount_paid,
      principal_part: r.principal_part, interest_part: r.interest_part,
      principal_after: r.principal_after, cum_interest: r.cum_interest,
    };
  });
  return supabase.from('payments').upsert(payload, { onConflict: 'debt_id,pay_date' });
}

export async function deletePayment(debt: Debt, existing: Payment[], date: string, rules: Rules) {
  const target = existing.find((p) => p.debt_id === debt.id && p.pay_date === date);
  if (!target) return { error: null };
  const { error } = await supabase.from('payments').delete().eq('id', target.id);
  if (error) return { error };
  const rest = existing.filter((p) => p.id !== target.id);
  await recomputeDebtPayments(debt.id, debt.principal, rest, rules);
  return { error: null };
}

export function debtStatus(debt: Debt, payments: Payment[]) {
  const mine = payments.filter((p) => p.debt_id === debt.id);
  const rows = buildPrincipalFirstSchedule(debt.principal, mine);
  const last = rows[rows.length - 1];
  return {
    remaining: last ? last.principal_after : debt.principal,
    interest: last ? last.cum_interest : 0,
    pct: last ? last.interest_pct : 0,
  };
}
