-- Safe to rerun. The existing family API and RLS policies remain in force.
alter table public.books add column if not exists queued_at timestamptz;
