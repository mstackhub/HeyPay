-- HeyPay schema. Run in Supabase SQL editor.
create extension if not exists pgcrypto;

create table settings (
  key text primary key,
  value numeric not null
);
insert into settings(key, value) values
  ('interest_threshold_pct', 50),   -- after cumulative interest >= this % of principal, split payments
  ('principal_split_ratio', 0.5);   -- share of each payment that reduces principal after threshold

create table holidays (
  date date primary key,
  name text not null default ''
);

create table agents (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  province text not null,
  district text not null,
  created_at timestamptz default now()
);

create table investors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invested_amount numeric not null default 0,
  interest_share_pct numeric not null default 100, -- % of collected interest the investor receives
  access_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz default now()
);

create table debts (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid references agents(id) on delete cascade,
  investor_id uuid references investors(id) on delete set null,
  debtor_name text not null,
  principal numeric not null,
  daily_interest numeric not null,
  off_weekdays int[] not null default '{0,6}', -- 0=Sun ... 6=Sat
  start_date date not null default current_date,
  created_at timestamptz default now()
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references debts(id) on delete cascade,
  pay_date date not null,
  amount_due numeric not null,
  amount_paid numeric not null,
  principal_part numeric not null default 0,
  interest_part numeric not null default 0,
  principal_after numeric not null default 0,
  cum_interest numeric not null default 0,
  unique (debt_id, pay_date)
);

create table skip_events (
  id uuid primary key default gen_random_uuid(),
  pay_date date not null,
  agent_id uuid references agents(id) on delete cascade,
  debt_id uuid references debts(id) on delete cascade,
  reason text not null,
  created_at timestamptz default now()
);

create table debt_transfers (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references debts(id) on delete cascade,
  from_investor_id uuid references investors(id) on delete set null,
  to_investor_id uuid references investors(id) on delete set null,
  amount numeric not null default 0,
  transferred_at timestamptz not null default now()
);

alter table settings enable row level security;
alter table holidays enable row level security;
alter table agents enable row level security;
alter table investors enable row level security;
alter table debts enable row level security;
alter table payments enable row level security;
alter table skip_events enable row level security;
alter table debt_transfers enable row level security;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table settings, holidays, agents, investors, debts, payments, skip_events, debt_transfers to authenticated;

do $$
declare t text;
begin
  foreach t in array array['settings','holidays','agents','investors','debts','payments','skip_events','debt_transfers'] loop
    execute format('drop policy if exists "auth all" on %I', t);
    execute format('create policy "auth all" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Public, token-based investor view (no login). Returns only that investor's data.
create or replace function investor_view(p_token uuid)
returns json language sql security definer set search_path = public as $$
  select json_build_object(
    'rules', json_build_object(
      'thresholdPct', (select value from settings where key = 'interest_threshold_pct'),
      'splitRatio', (select value from settings where key = 'principal_split_ratio')),
    'holidays', coalesce((select json_agg(row_to_json(h) order by h.date) from holidays h), '[]'::json),
    'investor', json_build_object('name', i.name, 'invested_amount', i.invested_amount, 'interest_share_pct', i.interest_share_pct),
    'debts', coalesce((
      select json_agg(json_build_object(
        'id', d.id, 'debtor_name', d.debtor_name, 'district', a.district, 'province', a.province,
        'principal', d.principal, 'daily_interest', d.daily_interest, 'start_date', d.start_date, 'off_weekdays', d.off_weekdays,
        'payments', coalesce((select json_agg(row_to_json(p) order by p.pay_date) from payments p where p.debt_id = d.id), '[]'::json),
        'skips', coalesce((select json_agg(json_build_object('pay_date', s.pay_date, 'reason', s.reason) order by s.pay_date)
                  from skip_events s where s.debt_id = d.id or s.agent_id = d.agent_id), '[]'::json)
      ))
      from debts d left join agents a on a.id = d.agent_id where d.investor_id = i.id
    ), '[]'::json),
    'transfers', coalesce((
      select json_agg(json_build_object(
        'id', t.id, 'debt_id', t.debt_id, 'debtor_name', d.debtor_name, 'amount', t.amount,
        'to_investor_name', coalesce(ti.name, '-'), 'transferred_at', t.transferred_at
      ) order by t.transferred_at desc)
      from debt_transfers t
      join debts d on d.id = t.debt_id
      left join investors ti on ti.id = t.to_investor_id
      where t.from_investor_id = i.id
    ), '[]'::json)
  )
  from investors i where i.access_token = p_token;
$$;
revoke all on function investor_view(uuid) from public;
grant execute on function investor_view(uuid) to anon, authenticated;
