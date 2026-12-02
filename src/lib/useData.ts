import { useCallback, useEffect, useState } from 'react';
import { supabase, type Agent, type Debt, type DebtTransfer, type Holiday, type Investor, type Payment, type SkipEvent } from './supabase';
import { DEFAULT_RULES, type Rules } from './calc';

export interface Data {
  agents: Agent[]; investors: Investor[]; debts: Debt[]; payments: Payment[];
  skips: SkipEvent[]; transfers: DebtTransfer[]; holidays: Holiday[]; rules: Rules; defaultSharePct: number; loading: boolean; reload: () => void;
}

export function useData(): Data {
  const [d, setD] = useState<Omit<Data, 'reload'>>({
    agents: [], investors: [], debts: [], payments: [], skips: [], transfers: [], holidays: [], rules: DEFAULT_RULES, defaultSharePct: 100, loading: true,
  });
  const reload = useCallback(async () => {
    const [a, i, de, p, s, tr, h, st] = await Promise.all([
      supabase.from('agents').select('*').order('name'),
      supabase.from('investors').select('*').order('name'),
      supabase.from('debts').select('*').order('created_at'),
      supabase.from('payments').select('*').order('pay_date'),
      supabase.from('skip_events').select('*').order('pay_date', { ascending: false }),
      supabase.from('debt_transfers').select('*').order('transferred_at', { ascending: false }),
      supabase.from('holidays').select('*').order('date'),
      supabase.from('settings').select('*'),
    ]);
    const set = Object.fromEntries((st.data ?? []).map((r: { key: string; value: number }) => [r.key, Number(r.value)]));
    const num = <T extends Record<string, unknown>>(rows: T[] | null, keys: string[]) =>
      (rows ?? []).map((r) => { const o = { ...r } as Record<string, unknown>; keys.forEach((k) => (o[k] = Number(o[k]))); return o as T; });
    setD({
      agents: (a.data ?? []) as Agent[],
      investors: num(i.data, ['invested_amount', 'interest_share_pct']) as Investor[],
      debts: num(de.data, ['principal', 'daily_interest']) as Debt[],
      payments: num(p.data, ['amount_due', 'amount_paid', 'principal_part', 'interest_part', 'principal_after', 'cum_interest']) as Payment[],
      skips: (s.data ?? []) as SkipEvent[],
      transfers: num(tr.data, ['amount']) as DebtTransfer[],
      holidays: (h.data ?? []) as Holiday[],
      rules: { thresholdPct: set.interest_threshold_pct ?? 50, splitRatio: set.principal_split_ratio ?? 0.5 },
      defaultSharePct: set.default_interest_share_pct ?? 100,
      loading: false,
    });
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { ...d, reload };
}
