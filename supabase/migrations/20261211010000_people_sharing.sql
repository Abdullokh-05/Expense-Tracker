-- People, shared bills and reimbursements. Transactions only gain optional columns; existing
-- rows read as before (paid by the user, all their share, ordinary income).

create table if not exists public.people (
  user_id text not null default (auth.uid())::text,
  id text not null,
  name text not null,
  kind text not null default 'other',
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.people enable row level security;
drop policy if exists "own rows" on public.people;
create policy "own rows" on public.people for all to authenticated
  using (user_id = (auth.uid())::text) with check (user_id = (auth.uid())::text);

alter table public.transactions
  -- who paid when it wasn't the user (with is_phantom)
  add column if not exists payer_id text,
  -- how the bill splits: [{"personId": null | "<id>", "amount": 150000}]
  add column if not exists shares jsonb,
  add column if not exists owed_to_payer boolean not null default false,
  -- money in: income, support, reimbursement, loan, other
  add column if not exists income_kind text,
  -- from whom (money in) or to whom (paying back)
  add column if not exists person_id text,
  -- the bill a reimbursement or a paying-back settles
  add column if not exists settles_id text,
  add column if not exists is_settlement boolean not null default false;
