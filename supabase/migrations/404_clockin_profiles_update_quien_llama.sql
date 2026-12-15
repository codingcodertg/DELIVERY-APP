-- 404: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 54 y 55 (y revisión automática del coordinador).
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- clockin.profiles_update() (INSTEAD OF UPDATE de la vista clockin.profiles, SECURITY DEFINER) escribía full_name y
-- employee_settings de CUALQUIER fila sin mirar quién llama. Se copia la definición VIVA (2026-12-15) y sólo se añade la
-- comprobación del principio:
--   - gerente de fichaje: sólo personas de su empresa, y sin mover a nadie de empresa;
--   - la propia persona (no gerente): sólo teléfono, idioma, consentimiento de ubicación y tutorial;
--   - cualquier otro: error. (Las guardas vivas de employee_settings y de timetracker_role siguen igual: esto es una capa más.)
-- La sentencia conserva dueño (postgres) y permisos.

CREATE OR REPLACE FUNCTION clockin.profiles_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 404: sólo la propia persona o un gerente de fichaje de la MISMA empresa. Sin JWT (servicio, migraciones) pasa como antes.
  if auth.uid() is not null then
    if clockin.auth_is_manager() then
      if old.company_id is distinct from clockin.auth_company_id()
         or new.company_id is distinct from old.company_id then
        raise exception 'A manager can only edit people of their own company' using errcode = '42501';
      end if;
    elsif old.id is distinct from auth.uid() then
      raise exception 'Only this person or a manager can change this profile' using errcode = '42501';
    elsif new.full_name        is distinct from old.full_name
       or new.role             is distinct from old.role
       or new.company_id       is distinct from old.company_id
       or new.store_id         is distinct from old.store_id
       or new.extra_store_ids  is distinct from old.extra_store_ids
       or new.active           is distinct from old.active
       or new.is_runner        is distinct from old.is_runner
       or new."position"       is distinct from old."position"
       or new.vehicle_id       is distinct from old.vehicle_id
       or new.default_schedule is distinct from old.default_schedule
       or new.custom_schedule  is distinct from old.custom_schedule then
      -- La propia persona sólo cambia lo de autoservicio: teléfono, idioma, consentimiento de ubicación y tutorial.
      raise exception 'Only a manager can change these fields' using errcode = '42501';
    end if;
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
insert into public.schema_migrations (name, checksum) values ('404_clockin_profiles_update_quien_llama.sql', '14d76173cbab970448dd5520784f9d082f0bd704c5ccb9d004709c216f70a187') on conflict (name) do nothing;
