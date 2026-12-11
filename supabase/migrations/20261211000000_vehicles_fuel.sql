-- Vehicles and refuelling. Each fill also exists as an ordinary expense in transactions
-- (transaction_id); the app keeps the two in step. Money as the app sends it, two decimals.

create table if not exists public.vehicles (
  user_id text not null default (auth.uid())::text,
  id text not null,
  name text not null,
  brand text,
  model text,
  fuel_type text not null default 'petrol',
  registration text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.refuels (
  user_id text not null default (auth.uid())::text,
  id text not null,
  vehicle_id text not null,
  date date not null,
  time text not null default '12:00',
  odometer numeric(12, 1) not null check (odometer >= 0),
  amount numeric(16, 2) not null check (amount > 0),
  price_per_liter numeric(16, 2) not null check (price_per_liter > 0),
  liters numeric(10, 2) not null check (liters > 0),
  is_full boolean not null default true,
  note text,
  account_id text,
  transaction_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists refuels_vehicle on public.refuels (user_id, vehicle_id, date);

do $$
declare
  t text;
begin
  foreach t in array array['vehicles', 'refuels']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated using (user_id = (auth.uid())::text) with check (user_id = (auth.uid())::text)',
      t
    );
  end loop;
end $$;
