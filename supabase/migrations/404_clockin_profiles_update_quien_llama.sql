-- 404: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 54 y 55.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- clockin.profiles_update() (INSTEAD OF UPDATE de la vista clockin.profiles, SECURITY DEFINER) escribía full_name y
-- employee_settings de CUALQUIER fila sin mirar quién llama. Se copia la definición VIVA (2026-12-15) y sólo se añade la
-- comprobación del principio. CREATE OR REPLACE conserva dueño (postgres) y permisos.

CREATE OR REPLACE FUNCTION clockin.profiles_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 404: sólo la propia persona o un gerente de fichaje (la misma regla que "employee_settings self update").
  -- Sin JWT (servicio, migraciones) pasa como antes.
  if auth.uid() is not null and old.id is distinct from auth.uid() and not clockin.auth_is_manager() then
    raise exception 'Only this person or a manager can change this profile' using errcode = '42501';
  end if;

  update public.profiles
     set full_name        = coalesce(new.full_name, old.full_name),
         timetracker_role = case
                              when new.role is null then old.role
                              -- 'owner' es como la vista llama al admin; 'manager' es su
                              -- propio nivel y ya NO se traduce a admin.
                              when new.role = 'owner'  then 'admin'
                              when new.role = 'manager' then 'manager'
                              else 'employee'
                            end
   where id = old.id;

  update clockin.employee_settings
     set company_id          = new.company_id,
         phone               = new.phone,
         language            = new.language,
         active              = new.active,
         location_consent_at = new.location_consent_at,
         store_id            = new.store_id,
         tutorial_seen_at    = new.tutorial_seen_at,
         default_schedule    = new.default_schedule,
         custom_schedule     = new.custom_schedule,
         is_runner           = new.is_runner,
         vehicle_id          = new.vehicle_id,
         "position"          = new."position",
         extra_store_ids     = coalesce(new.extra_store_ids, '{}'::uuid[])
   where id = old.id;

  return new;
end $function$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('404_clockin_profiles_update_quien_llama.sql', 'c027e5a7cd4617fcee23bfddb1bf9c6d69219d573a5c67c63994e81dd9602d9c') on conflict (name) do nothing;
