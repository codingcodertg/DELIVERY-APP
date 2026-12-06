-- 383 — El empleado puede borrar SU captura recién tomada desde el aviso flotante del escritorio
-- («📸 Screenshot captured» → botón Delete). NO se aplica sola: la aplica el dueño.
--
-- Decisiones:
--  * Borrado suave: la fila se queda (path = null, deleted_by_employee_at = ahora) para que el admin
--    vea «Borrada por el empleado» en su lugar en vez de que la captura desaparezca sin rastro.
--  * El archivo del almacén lo borra el cliente con su propia sesión (la política de storage ya deja
--    al empleado borrar en su carpeta); esta función devuelve la ruta para eso.
--  * Solo la captura propia, con imagen, no borrada antes y tomada hace 10 minutos o menos.
--  * Queda en timetracker.audit (su INSERT es solo de admin; por eso security definer).
--  * El DELETE físico de siempre (política «tt screenshots delete») no se toca.

alter table timetracker.screenshots
  add column if not exists deleted_by_employee_at timestamptz;

create or replace function timetracker.borrar_mi_captura_reciente(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_uid  uuid := auth.uid();
  v_row  timetracker.screenshots%rowtype;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_row from timetracker.screenshots where id = p_id for update;
  if not found or v_row.employee_uid <> v_uid then
    raise exception 'screenshot not found' using errcode = 'P0002';
  end if;
  if v_row.deleted_by_employee_at is not null or v_row.path is null then
    raise exception 'screenshot already deleted or has no image' using errcode = '22023';
  end if;
  if v_row.taken_at < now() - interval '10 minutes' then
    raise exception 'too late: a screenshot can only be deleted within 10 minutes' using errcode = '42501';
  end if;

  update timetracker.screenshots
     set path = null, url = null, deleted_by_employee_at = now()
   where id = p_id;

  insert into timetracker.audit (who, action, detail)
  values (v_uid, 'screenshot.deleted_by_employee',
          'Screenshot ' || p_id::text || ' taken ' || to_char(v_row.taken_at at time zone 'America/Chicago', 'YYYY-MM-DD HH24:MI')
          || coalesce(' · session ' || v_row.session_id::text, ''));

  return v_row.path;
end;
$fn$;

revoke all on function timetracker.borrar_mi_captura_reciente(uuid) from public, anon;
grant execute on function timetracker.borrar_mi_captura_reciente(uuid) to authenticated;
