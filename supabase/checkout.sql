-- Run before deploying the checkout update. Existing loans stay unconfirmed.
alter table public.books add column if not exists shared_at timestamptz;
