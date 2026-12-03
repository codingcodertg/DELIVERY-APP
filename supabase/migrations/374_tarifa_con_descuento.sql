-- 374 — TARIFA CON DESCUENTO, ELEGIDA A MANO (fee_discounted). El dueño, 2026-12-03 (tabla DEL FEE (1).xlsx, v4):
--   El precio con descuento de la tabla solo vale cuando el vendedor lo elige en la orden («Discounted delivery fee»).
--   Antes la elección no se guardaba: se deducía de si delivery_fee coincidía con el número de descuento, y eso falla
--   (en outbound hasta 50 mi lista = descuento; las millas se vuelven a medir; un precio tecleado pierde la elección).
--
-- Solo una columna nueva, falso por defecto: las órdenes de antes quedan «sin descuento» (su delivery_fee no cambia).
-- guard_delivery_stage NO se recrea: sus permisos comparan la fila entera menos excepciones, y una columna que nadie
-- cambia no entra en ninguna; quien puede editar delivery_fee la escribe por el mismo camino. Las funciones que copian
-- una orden (juntar, relevo, intertienda, reentrega) no la copian: la copia queda sin descuento y su tarifa es la que copian.
--
-- Sin begin/commit propios. NO SE APLICA desde la rama.
-- Para deshacer: alter table public.deliveries drop column if exists fee_discounted;
--                delete from public.schema_migrations where name = '374_tarifa_con_descuento.sql';

alter table public.deliveries add column if not exists fee_discounted boolean not null default false;

comment on column public.deliveries.fee_discounted is
  'El vendedor eligió el precio con descuento de la tabla de tarifas (dueño, 2026-12-03). Falso = precio de lista.';

do $chk$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'deliveries' and column_name = 'fee_discounted') then
    raise exception '374: falta deliveries.fee_discounted';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('374_tarifa_con_descuento.sql', '49399e0fb089ba84596e0991b3f69d5a7f435f16587cdb412c305cbde10cb3ec') on conflict (name) do nothing;
