# HeyPay

Vite + React + TypeScript, Supabase (Postgres + Auth), deploy on Vercel.

## Setup
1. Create a Supabase project, run `supabase/schema.sql` in the SQL editor.
2. Auth → Users → add an admin user (email/password).
3. `cp .env.example .env` and fill `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. `npm install && npm run dev`; tests: `npx vitest run`.
5. Deploy: push to GitHub, import in Vercel, set the same two env vars.

## Rules
- Daily interest is collected except on the debt's off weekdays, system holidays and logged skip events.
- Once cumulative interest ≥ threshold % of principal (default 50), each payment is split: `split ratio` (default 50%) reduces principal, the rest is interest. Both are editable in Settings.
- Investor private page: `/i/<token>` (read-only, via the `investor_view` RPC).
