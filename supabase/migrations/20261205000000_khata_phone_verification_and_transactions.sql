alter table public.khata_customers
  add column if not exists phone_verified boolean not null default false,
  add column if not exists transactions jsonb not null default '[]'::jsonb;

update public.khata_customers
set transactions = '[]'::jsonb
where transactions is null
   or jsonb_typeof(transactions) <> 'array';

update public.khata_customers
set phone_verified = false
where phone_verified is null;

alter table public.khata_customers
  alter column phone_verified set default false,
  alter column phone_verified set not null,
  alter column transactions set default '[]'::jsonb,
  alter column transactions set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.khata_customers'::regclass
      and conname = 'khata_customers_transactions_array'
  ) then
    alter table public.khata_customers
      add constraint khata_customers_transactions_array
      check (jsonb_typeof(transactions) = 'array');
  end if;
end
$$;
