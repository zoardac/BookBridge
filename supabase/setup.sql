begin;
create table if not exists public.books (
 id uuid primary key default gen_random_uuid(),
 source text not null unique, title text not null, author text not null,
 child text not null, cents integer not null check(cents>=0),
 requested timestamptz not null, checked timestamptz not null default now(),
 availability text not null check(availability in ('available','waitlist','missing','unknown','incompatible')),
 stage text not null default 'pending' check(stage in ('pending','approved','watch','borrowed','finished','declined')),
 media text, cover text, loan timestamptz, revision integer not null default 0
);
alter table public.books add column if not exists shared_at timestamptz;
alter table public.books add column if not exists loan_due date;
alter table public.books enable row level security;
revoke all on public.books from public,anon,authenticated;
grant select,insert,update on public.books to service_role;
create index if not exists books_requested_idx on public.books(requested desc);
-- Serialize close requests for one child and edition. Retries never reset a decision.
create or replace function public.ingest_book(b jsonb) returns void language plpgsql
set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtext(lower(concat_ws('|',b->>'child',b->>'title',b->>'author'))));
 if exists(select 1 from public.books where lower(title)=lower(b->>'title')
    and lower(author)=lower(b->>'author') and lower(child)=lower(b->>'child')
    and abs(extract(epoch from requested-(b->>'requested')::timestamptz)) < 604800) then return; end if;
 insert into public.books(source,title,author,child,cents,requested,availability,media,cover)
 values(b->>'source',b->>'title',b->>'author',b->>'child',(b->>'cents')::integer,
 (b->>'requested')::timestamptz,b->>'availability',b->>'media',b->>'cover') on conflict(source) do nothing;
end $$;
revoke all on function public.ingest_book(jsonb) from public,anon,authenticated;
grant execute on function public.ingest_book(jsonb) to service_role;
commit;
