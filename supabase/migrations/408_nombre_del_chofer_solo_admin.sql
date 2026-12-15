-- 408: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 26, 28, 31 y 57 (parche mientras no exista assigned_driver_id).
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- La propiedad de una orden por el chofer se decide comparando deliveries.assigned_driver (texto) con profiles.full_name,
-- y un no-admin podía cambiarse su propio full_name: un chofer que se pusiera el nombre de otro veía y movía sus
-- órdenes. El arreglo de fondo (columna assigned_driver_id + rellenarla) es una escritura de datos y un cambio de app:
-- queda fuera de este lote. Aquí sólo se cierra la puerta: el nombre de un perfil de chofer lo cambia un admin.
-- Se copia guard_profile_privileged_columns() VIVA (2026-12-15) y sólo se añade el bloque 408 antes del return.
-- Hoy no hay dos choferes con el mismo nombre (consulta 2026-12-15). La app sólo deja cambiar nombres en Usuarios
-- (admin) y en RR. HH. (sólo el admin cuando la ficha tiene cuenta): nadie pierde una pantalla.

CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Solo un admin cambia permissions/store/username/erp_role/title/title_color/visible_stores/customers_role/
  -- warehouse_ops_role. Un no-admin editando SU fila puede tocar full_name/avatar_url/active_session_id y nada mas.
  -- Mismo patron que guard_role_change.
  if coalesce(public.current_user_role(), 'sales') <> 'admin'
     and auth.uid() is not null
     and ( NEW.permissions        is distinct from OLD.permissions
        or NEW.store              is distinct from OLD.store
        or NEW.username           is distinct from OLD.username
        or NEW.erp_role           is distinct from OLD.erp_role
        or NEW.title              is distinct from OLD.title
        or NEW.title_color        is distinct from OLD.title_color
        or NEW.visible_stores     is distinct from OLD.visible_stores
        or NEW.customers_role     is distinct from OLD.customers_role
        or NEW.warehouse_ops_role is distinct from OLD.warehouse_ops_role ) then
    raise exception 'Only an admin can change permissions, store, username, erp_role, title, visible_stores, customers_role or warehouse_ops_role';
  end if;
  -- 408: el NOMBRE de un chofer es su llave en las entregas (assigned_driver = full_name en la lectura de deliveries,
  -- en guard_delivery_stage y en tomar_orden). Si el chofer pudiera cambiarse el nombre, se haría pasar por otro.
  -- Mientras no haya assigned_driver_id, el nombre de una fila de chofer sólo lo cambia un admin.
  if coalesce(public.current_user_role(), 'sales') <> 'admin'
     and auth.uid() is not null
     and OLD.role = 'driver'
     and NEW.full_name is distinct from OLD.full_name then
    raise exception 'Only an admin can change a driver''s name';
  end if;
  return NEW;
end $function$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('408_nombre_del_chofer_solo_admin.sql', 'b428ef75613fc89222adc83375905a37831430645764c038b37ac6ef8c0153b1') on conflict (name) do nothing;
