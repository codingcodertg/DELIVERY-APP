-- 376 — CUPO SIN BLOQUEO. El dueño, 2026-12-03: «ya quita los bloqueos de los días».
-- El cupo por condado (375) se sigue calculando y viendo en la orden, pero ya no impide guardar en un día lleno o cerrado.
-- Solo se quita el trigger; la función public.bloquea_dia_sin_cupo() se queda para volver a ponerlo.
-- Sin begin/commit propios.
-- Para deshacer:
--   create trigger bloquea_dia_sin_cupo before insert or update of delivery_date, stage, is_training, route_miles, pickup_name, store
--     on public.deliveries for each row execute function public.bloquea_dia_sin_cupo();
drop trigger if exists bloquea_dia_sin_cupo on public.deliveries;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('376_cupo_sin_bloqueo.sql', '1f7cec3aa7dfad6e2becbcc83614eaa5e19d948cac8c5e30af2cc4be02053a88') on conflict (name) do nothing;
