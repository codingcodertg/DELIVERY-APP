-- 478 — Los reportes automáticos de la app, solo para quien los atiende. ESCRITA, SIN APLICAR.
--
-- Desde el 2027-01-01, una falla de la app crea sola una solicitud de ayuda (/api/diagnostico). Sin esta migración funciona,
-- pero la ve cualquier admin y no avisa a nadie. El dueño los pidió para él.
--
-- Qué hace:
--   1. Renglón 41 del Notification Center, «Automatic app report», con una celda (admin) reservada a las mismas personas que
--      el renglón 24 (471). Esa celda es la única lista: quien está en ella los ve y recibe el aviso. Solo campana.
--   2. Política RESTRICTIVE de lectura: una solicitud automática (sin autor y con `device.automatico`) la lee solo quien esté
--      en esa celda, y otra igual para cambiarla. Las que escriben las personas no cambian.
--   3. La misma regla en las funciones que trabajan por id: can_see_help_request (126: el hilo y sus leídos) y
--      delete_help_request / restore_help_request (262). Lo añadido va marcado «-- 478».
--      ANTES DE APLICAR: comparar las tres con su definición VIVA; aquí parten de la 126 y la 262.
--   4. Disparador al insertar una automática: un aviso en la campana que lleva a «Solicitudes de ayuda».
--
-- Qué NO hace: no toca las políticas que ya hay ni el cubo de adjuntos (una automática no lleva), ni crea correos ni push, ni toca roles de conexión.
--
-- ORDEN: antes o después de publicar la web, da igual. Se puede repetir (no pisa una celda ya cambiada a mano).
-- PARA APLICARLA: con el plan de RLS aprobado (CLAUDE.md), y probarla después con un admin que NO esté en la celda.
-- Para deshacer:
--   drop trigger if exists avisa_ayuda_automatica on public.help_requests; drop function if exists public.avisa_ayuda_automatica();
--   volver a crear can_see_help_request, delete_help_request y restore_help_request sin lo marcado «-- 478»; y después:
--   drop policy if exists "help_requests automaticas" on public.help_requests; drop policy if exists "help_requests automaticas cambio" on public.help_requests;
--   drop function if exists public.atiende_ayuda_automatica();
--   delete from public.avisos_config where fila = 41; delete from public.schema_migrations where name = '478_ayuda_automatica_solo_para_uno.sql';

set local lock_timeout = '5s';

do $pre$
begin
  if not exists (select 1 from public.avisos_config_celdas where fila = 24 and columna = 'admin' and cardinality(solo_para) > 0) then
    raise exception '478: falta la 471, o el renglon 24 ya no esta reservado a nadie';
  end if;
  if exists (select 1 from public.avisos_config where fila = 41 and titulo_en <> 'Automatic app report') then
    raise exception '478: el renglon 41 ya es de otro aviso';
  end if;
end $pre$;

insert into public.avisos_config (fila, categoria, titulo_en, titulo_es, encendido, controlable, nota)
  values (41, 'Help request', 'Automatic app report', 'Reporte automático de la app', true, true, 'Only the chosen people see these reports.')
  on conflict (fila) do nothing;
insert into public.avisos_config_celdas (fila, columna, kinds, campana, push, solo_para)
  select 41, 'admin', array['ayuda_automatica'], true, false, c.solo_para from public.avisos_config_celdas c where c.fila = 24 and c.columna = 'admin'
  on conflict (fila, columna) do nothing;

create or replace function public.atiende_ayuda_automatica()
  returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.avisos_config_celdas c where c.fila = 41 and c.columna = 'admin' and auth.uid() = any(c.solo_para));
$$;
revoke all on function public.atiende_ayuda_automatica() from public, anon;
grant execute on function public.atiende_ayuda_automatica() to authenticated;

drop policy if exists "help_requests automaticas" on public.help_requests;
create policy "help_requests automaticas" on public.help_requests as restrictive for select to authenticated
  using (user_id is not null or device is null or not (device ? 'automatico') or (select public.atiende_ayuda_automatica()));

drop policy if exists "help_requests automaticas cambio" on public.help_requests;
create policy "help_requests automaticas cambio" on public.help_requests as restrictive for update to authenticated
  using (user_id is not null or device is null or not (device ? 'automatico') or (select public.atiende_ayuda_automatica()));

create or replace function public.can_see_help_request(rid uuid)
  returns boolean language sql stable security definer set search_path = public as $$
  select (coalesce(public.is_admin(), false)
      or exists (select 1 from public.help_requests r where r.id = rid and r.user_id = auth.uid()))
     and (public.atiende_ayuda_automatica() or not exists ( -- 478
       select 1 from public.help_requests r where r.id = rid and r.user_id is null and r.device ? 'automatico')); -- 478
$$;
revoke execute on function public.can_see_help_request(uuid) from public, anon;
grant execute on function public.can_see_help_request(uuid) to authenticated;

create or replace function public.delete_help_request(p_id uuid)
  returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  s      public.help_requests%rowtype;
  cuando timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in to remove a help request' using errcode = '42501';
  end if;
  select * into s from public.help_requests r where r.id = p_id for update;
  if not found or not (coalesce(public.is_admin(), false) or coalesce(s.user_id = auth.uid(), false))
     or (s.user_id is null and coalesce(s.device ? 'automatico', false) and not public.atiende_ayuda_automatica()) then -- 478
    raise exception 'Help request not found, or it is not yours to remove' using errcode = '42501';
  end if;
  if s.deleted_at is not null then return s.deleted_at; end if;
  update public.help_requests set deleted_at = now(), deleted_by = auth.uid()
   where id = p_id returning deleted_at into cuando;
  return cuando;
end $$;

create or replace function public.restore_help_request(p_id uuid)
  returns boolean language plpgsql security definer set search_path = public as $$
declare
  s public.help_requests%rowtype;
begin
  if auth.uid() is null or not coalesce(public.is_admin(), false) then
    raise exception 'Only an admin can restore a removed help request' using errcode = '42501';
  end if;
  select * into s from public.help_requests r where r.id = p_id for update;
  if not found
     or (s.user_id is null and coalesce(s.device ? 'automatico', false) and not public.atiende_ayuda_automatica()) then -- 478
    raise exception 'Help request not found' using errcode = '42501';
  end if;
  if s.deleted_at is null then return false; end if;
  update public.help_requests set deleted_at = null, deleted_by = null, deleted_by_name = null where id = p_id;
  return true;
end $$;
revoke execute on function public.delete_help_request(uuid), public.restore_help_request(uuid) from public, anon;
grant  execute on function public.delete_help_request(uuid), public.restore_help_request(uuid) to authenticated;

create or replace function public.avisa_ayuda_automatica()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, kind, message, message_es, link)
    select p.id, 'ayuda_automatica', 'The app reported a failure by itself: ' || coalesce(new.location_en, new.page, '?'),
           'La app reportó sola una falla: ' || coalesce(new.location_es, new.page, '?'), '/home/solicitudes-de-ayuda'
      from public.avisos_config_celdas c join public.profiles p on p.id = any(c.solo_para)
     where c.fila = 41 and c.columna = 'admin';
  return new;
exception when others then
  raise warning 'avisa_ayuda_automatica: %', sqlerrm;
  return new;  -- el aviso nunca impide guardar el reporte
end $$;
revoke all on function public.avisa_ayuda_automatica() from public, anon, authenticated;

drop trigger if exists avisa_ayuda_automatica on public.help_requests;
create trigger avisa_ayuda_automatica after insert on public.help_requests
  for each row when (new.user_id is null and new.device ? 'automatico') execute function public.avisa_ayuda_automatica();

-- Desde el navegador solo se cambian la campana y el push, como quiso la 387. Quitar el permiso de la tabla quita también el de sus columnas: se vuelve a dar.
revoke insert, update, delete, references, trigger on public.avisos_config_celdas from authenticated;
grant update (campana, push) on public.avisos_config_celdas to authenticated;

do $chk$
begin
  if not exists (select 1 from public.avisos_config_celdas where fila = 41 and columna = 'admin' and cardinality(solo_para) > 0) then
    raise exception '478: el renglon 41 no quedo reservado a nadie';
  end if;
  if (select count(*) from pg_policy where polrelid = 'public.help_requests'::regclass and polname like 'help\_requests automaticas%' and not polpermissive) <> 2 then
    raise exception '478: faltan las politicas';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.help_requests'::regclass) then raise exception '478: help_requests no lleva RLS'; end if;
  if has_function_privilege('anon', 'public.atiende_ayuda_automatica()', 'execute') or has_function_privilege('anon', 'public.can_see_help_request(uuid)', 'execute')
     or has_function_privilege('anon', 'public.delete_help_request(uuid)', 'execute') or has_function_privilege('anon', 'public.restore_help_request(uuid)', 'execute') then
    raise exception '478: anon puede ejecutar alguna de las funciones';
  end if;
  -- La lista de quien los atiende no se cambia desde el navegador.
  if has_column_privilege('authenticated', 'public.avisos_config_celdas', 'solo_para', 'update') then raise exception '478: solo_para queda abierta al navegador'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('478_ayuda_automatica_solo_para_uno.sql', 'f29629d824375d8f7b04e71974ccb1d352981fa55f1a7cdb04475666089208fe') on conflict (name) do nothing;
