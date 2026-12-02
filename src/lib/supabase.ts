import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL ?? 'http://localhost',
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon',
);
export const configured = !!import.meta.env.VITE_SUPABASE_URL;

export interface Agent { id: string; name: string; province: string; district: string }
export interface Investor { id: string; name: string; invested_amount: number; interest_share_pct: number; access_token: string }
export interface Debt {
  id: string; agent_id: string | null; investor_id: string | null; debtor_name: string;
  principal: number; daily_interest: number; off_weekdays: number[]; start_date: string;
}
export interface Payment {
  id: string; debt_id: string; pay_date: string; amount_due: number; amount_paid: number;
  principal_part: number; interest_part: number; principal_after: number; cum_interest: number;
}
export interface SkipEvent { id: string; pay_date: string; agent_id: string | null; debt_id: string | null; reason: string }
export interface DebtTransfer {
  id: string; debt_id: string; from_investor_id: string | null; to_investor_id: string | null;
  amount: number; transferred_at: string;
}
export interface Holiday { date: string; name: string }

export const fmt = (n: number) => n.toLocaleString('th-TH', { maximumFractionDigits: 2 });
