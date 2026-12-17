-- 423: «Invoice #» no acepta un número de Sales Order (junta 2026-12-16, Robert).
--
-- La gente escribe «SO 164875», «SO478», «SO# 164854» en invoice_num. La app ya lo rechaza en los formularios
-- (lib/factura-no-es-so.ts); esta es la red de la base para cualquier otro camino.
--
-- Solo mira la MARCA de SO (un número sin prefijo no se distingue de una factura: las SO de Brownsville, 164xxx, caen en
-- el rango de las facturas), o el mismo número que el so_num de la fila.
-- Solo cuando el valor CAMBIA (UPDATE) o en un INSERT con sesión: las 17 órdenes que ya lo tienen siguen editándose.
-- Un INSERT que COPIA una factura que ya existe en otra orden (relevo, duplicar, partir carga) pasa: el valor no es nuevo.
-- Sin sesión (service role, crons) no se mira, como los demás guards. Función NUEVA: no toca guard_factura_obligatoria.
-- Sin ALTER ROLE / ALTER DATABASE.

create or replace function public.guard_factura_no_es_so()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v text := btrim(coalesce(NEW.invoice_num, ''));
  so text := regexp_replace(coalesce(NEW.so_num, ''), '[^0-9]', '', 'g');
begin
  if auth.uid() is null or v = '' then return NEW; end if;
  if TG_OP = 'UPDATE' and v = btrim(coalesce(OLD.invoice_num, '')) then return NEW; end if;
  if TG_OP = 'INSERT' and exists (select 1 from public.deliveries d where btrim(d.invoice_num) = v) then return NEW; end if;

  if v ~* '(^|[^a-z])(s\.?\s*o\.?\s*[#:-]?\s*[0-9]|sales\s*order)'
     or (length(so) >= 3 and v ~ '^#?\s*[0-9]+$' and regexp_replace(v, '[^0-9]', '', 'g') = so) then
    raise exception 'INVOICE_IS_SO: % is a Sales Order number, not an invoice — type the invoice number / es un número de Sales Order, no una factura — escribe el número de factura', v
      using errcode = '22023';
  end if;
  return NEW;
end $function$;

drop trigger if exists deliveries_guard_factura_no_es_so on public.deliveries;
create trigger deliveries_guard_factura_no_es_so
  before insert or update of invoice_num on public.deliveries
  for each row execute function public.guard_factura_no_es_so();

-- Para deshacer:
--   drop trigger if exists deliveries_guard_factura_no_es_so on public.deliveries;
--   drop function if exists public.guard_factura_no_es_so();

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('423_factura_no_es_so.sql', '7d399fa37db2182d845a18b1366e17510921de80a3e57a4de0a1d3e81016ac78') on conflict (name) do nothing;
