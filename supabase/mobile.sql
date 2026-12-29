-- Run before deploying. Existing approvals stay manual.
alter table public.books
  add column if not exists queued_at timestamptz,
  add column if not exists auto_ticket uuid;
create unique index if not exists books_auto_ticket_unique
  on public.books(auto_ticket) where auto_ticket is not null;
