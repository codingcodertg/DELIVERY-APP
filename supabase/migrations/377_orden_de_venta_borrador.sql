-- 377 — BORRADOR DEL FORMULARIO NUEVO DE ROBERTO: la CUSTOMER SALES ORDER (junta del 2026-12-03).
-- Roberto: «instead of having one Intertienda, two Intertienda, and one customer in separate ID numbers… it's one… If we
-- do it this way, then they cannot program an invoice without this being delivered».
--
-- EL MODELO. La factura (la entrega al cliente) es una orden de cliente normal. Cada orden de venta (SO1, SO2…) es una
-- orden tienda-a-tienda que trae el material de una tienda a la del vendedor, y apunta a la factura con
-- `sales_order_of`; `sales_order_tab` es su número de pestaña. POR QUE NO EL RELEVO (256): el relevo es una cadena EN SERIE
-- (un paso por letra, indice unico (order_no, relay_step), el paso n espera solo al n-1, y solo lo escriben sus
-- funciones); las SO de Roberto van EN PARALELO (McAllen y Edinburg a Pharr el mismo dia) y la factura espera a TODAS.
--
-- QUE HACE (todo aditivo; no redefine ninguna funcion ni disparador que ya exista):
--   1. `deliveries.sales_order_of uuid` (-> deliveries.id, on delete set null) y `deliveries.sales_order_tab smallint`, con indice.
--   2. `guard_factura_espera_so()` + disparador: una orden con SO vivas (ni entregadas ni anuladas) no recibe fecha de
--      entrega. Quitarla o no tocarla siempre pasa. Una SO no puede apuntar a otra SO ni a si misma.
-- QUE NO HACE: no toca filas, ni politicas, ni el relevo, ni las cargas partidas. Sin begin/commit propios.
-- Para deshacer:
--   drop trigger if exists deliveries_guard_factura_espera_so on public.deliveries;
--   drop function if exists public.guard_factura_espera_so();
--   alter table public.deliveries drop column if exists sales_order_tab, drop column if exists sales_order_of;

alter table public.deliveries add column if not exists sales_order_of uuid references public.deliveries(id) on delete set null;
alter table public.deliveries add column if not exists sales_order_tab smallint;
create index if not exists deliveries_sales_order_of_idx on public.deliveries (sales_order_of) where sales_order_of is not null;

comment on column public.deliveries.sales_order_of is
  '377: orden de venta (SO) de una Customer Sales Order: apunta a la factura (la entrega al cliente), que no se agenda hasta que todas sus SO esten entregadas.';
comment on column public.deliveries.sales_order_tab is '377: numero de pestaña de la SO (1 = SO1...).';

create or replace function public.guard_factura_espera_so()
  returns trigger language plpgsql security definer set search_path = public as $$
declare
  faltan int;
begin
  -- Una SO apunta a una factura, no a otra SO ni a si misma.
  if NEW.sales_order_of is not null then
    if NEW.sales_order_of = NEW.id then
      raise exception 'SO_FACTURA: a sales order cannot point to itself';
    end if;
    if exists (select 1 from public.deliveries p where p.id = NEW.sales_order_of and p.sales_order_of is not null) then
      raise exception 'SO_FACTURA: a sales order must point to the customer invoice, not to another sales order';
    end if;
  end if;
  -- La regla: sin fecha mientras quede alguna SO viva.
  if NEW.delivery_date is null then return NEW; end if;
  if TG_OP = 'UPDATE' and NEW.delivery_date is not distinct from OLD.delivery_date then return NEW; end if;
  if NEW.stage in ('delivered', 'canceled') then return NEW; end if;
  select count(*) into faltan from public.deliveries s
   where s.sales_order_of = NEW.id and s.stage not in ('delivered', 'canceled');
  if faltan > 0 then
    raise exception 'SO_PENDIENTE: the customer delivery stays on pending date until all its sales orders arrive at the store (% missing)', faltan;
  end if;
  return NEW;
end $$;

drop trigger if exists deliveries_guard_factura_espera_so on public.deliveries;
create trigger deliveries_guard_factura_espera_so
  before insert or update of delivery_date, sales_order_of on public.deliveries
  for each row execute function public.guard_factura_espera_so();

-- ===========================================================================
-- Autocomprobacion
-- ===========================================================================
do $chk$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deliveries' and column_name = 'sales_order_of') then
    raise exception '377: falta deliveries.sales_order_of';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_guard_factura_espera_so' and not tgisinternal) then
    raise exception '377: falta el disparador deliveries_guard_factura_espera_so';
  end if;
  if exists (select 1 from public.deliveries where sales_order_of is not null) then
    raise exception '377: ya hay filas con sales_order_of y esta migracion no escribe ninguna';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('377_orden_de_venta_borrador.sql', 'f4e46b62d2e7e57579c6cb17f19981c80b46f3557240a56ee78cb66ce8760bdd') on conflict (name) do nothing;
