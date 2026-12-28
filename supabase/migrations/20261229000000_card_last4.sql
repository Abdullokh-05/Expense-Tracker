-- The last 4 digits of a card, to tell accounts apart. Never the whole number.
alter table public.accounts
  add column if not exists last4 text check (last4 is null or last4 ~ '^[0-9]{4}$');
