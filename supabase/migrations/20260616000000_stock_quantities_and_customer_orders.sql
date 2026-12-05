alter table public.store_items
  add column if not exists stock_qty integer;

update public.store_items
set stock_qty = case status
  when 'out_of_stock' then 0
  when 'low_stock' then 3
  else 10
end
where stock_qty is null;

alter table public.store_items
  alter column stock_qty set default 10,
  alter column stock_qty set not null;

update public.store_items
set status = case
  when stock_qty <= 0 then 'out_of_stock'
  when stock_qty <= 3 then 'low_stock'
  else 'in_stock'
end
where status is distinct from case
  when stock_qty <= 0 then 'out_of_stock'
  when stock_qty <= 3 then 'low_stock'
  else 'in_stock'
end;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.store_items'::regclass
      and conname = 'store_items_stock_qty_nonnegative'
  ) then
    alter table public.store_items
      add constraint store_items_stock_qty_nonnegative check (stock_qty >= 0);
  end if;
end
$$;

create table if not exists public.customer_orders (
  id uuid primary key default gen_random_uuid(),
  store_id bigint not null references public.stores(id) on delete cascade,
  items jsonb not null check (
    jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0
  ),
  status text not null default 'pending' check (status in ('pending', 'completed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists customer_orders_store_status_created_idx
  on public.customer_orders (store_id, status, created_at desc);

alter table public.customer_orders enable row level security;

drop policy if exists "Customers can create pending orders" on public.customer_orders;
create policy "Customers can create pending orders"
  on public.customer_orders
  for insert
  to anon, authenticated
  with check (
    status = 'pending'
    and jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) > 0
    and exists (
      select 1
      from public.stores as store
      where store.id = customer_orders.store_id
    )
  );

drop policy if exists "Shopkeepers can view their customer orders" on public.customer_orders;
create policy "Shopkeepers can view their customer orders"
  on public.customer_orders
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.stores as store
      where store.id = customer_orders.store_id
        and store.owner_id = auth.uid()
    )
  );

grant insert on public.customer_orders to anon, authenticated;
grant select on public.customer_orders to authenticated;

create or replace function public.adjust_store_item_stock(p_item_id bigint, p_delta integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item public.store_items%rowtype;
  v_owner_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to adjust stock';
  end if;
  if p_delta not in (-1, 1) then
    raise exception 'Stock adjustments must increment or decrement by one';
  end if;

  select item.*
  into v_item
  from public.store_items as item
  where item.id = p_item_id
  for update;

  if not found then
    raise exception 'Inventory item not found';
  end if;

  select owner_id
  into v_owner_id
  from public.stores
  where id = v_item.store_id;

  if v_owner_id is distinct from auth.uid() then
    raise exception 'Only the owning shopkeeper can adjust this inventory';
  end if;

  update public.store_items as item
  set stock_qty = greatest(item.stock_qty + p_delta, 0),
      status = case
        when greatest(item.stock_qty + p_delta, 0) <= 0 then 'out_of_stock'
        when greatest(item.stock_qty + p_delta, 0) <= 3 then 'low_stock'
        else 'in_stock'
      end,
      updated_at = now()
  where item.id = p_item_id
  returning item.* into v_item;

  return to_jsonb(v_item);
end;
$$;

revoke all on function public.adjust_store_item_stock(bigint, integer) from public;
grant execute on function public.adjust_store_item_stock(bigint, integer) to authenticated;

create or replace function public.complete_customer_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.customer_orders%rowtype;
  v_store_owner uuid;
  v_line jsonb;
  v_item_id bigint;
  v_qty integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to complete an order';
  end if;

  select *
  into v_order
  from public.customer_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  select owner_id
  into v_store_owner
  from public.stores
  where id = v_order.store_id;

  if v_store_owner is distinct from auth.uid() then
    raise exception 'Only the owning shopkeeper can complete this order';
  end if;

  if v_order.status <> 'pending' then
    raise exception 'Order has already been completed';
  end if;

  if jsonb_typeof(v_order.items) <> 'array' or jsonb_array_length(v_order.items) = 0 then
    raise exception 'Order has no items';
  end if;

  for v_line in
    select line.value
    from jsonb_array_elements(v_order.items) as line(value)
    order by line.value ->> 'store_item_id'
  loop
    if jsonb_typeof(v_line) <> 'object'
      or coalesce(v_line ->> 'store_item_id', '') !~ '^[1-9][0-9]*$'
      or coalesce(v_line ->> 'qty', '') !~ '^[1-9][0-9]*$' then
      raise exception 'Order contains an invalid item or quantity';
    end if;

    v_item_id := (v_line ->> 'store_item_id')::bigint;
    v_qty := (v_line ->> 'qty')::integer;

    update public.store_items as item
    set stock_qty = item.stock_qty - v_qty,
        status = case
          when item.stock_qty - v_qty <= 0 then 'out_of_stock'
          when item.stock_qty - v_qty <= 3 then 'low_stock'
          else 'in_stock'
        end,
        updated_at = now()
    where item.id = v_item_id
      and item.store_id = v_order.store_id
      and item.stock_qty >= v_qty;

    if not found then
      raise exception 'An item is unavailable or has insufficient stock';
    end if;
  end loop;

  update public.customer_orders
  set status = 'completed',
      completed_at = now()
  where id = v_order.id;
end;
$$;

revoke all on function public.complete_customer_order(uuid) from public;
grant execute on function public.complete_customer_order(uuid) to authenticated;

do $$
begin
  if exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'customer_orders'
  ) then
    alter publication supabase_realtime add table public.customer_orders;
  end if;
end
$$;
