-- 478 — Los reportes automáticos de la app, solo para quien los atiende. ESCRITA, SIN APLICAR.
--
-- Desde el 2027-01-01, una falla de la app crea sola una solicitud de ayuda (/api/diagnostico). Sin esta migración funciona,
-- pero la ve cualquier admin y no avisa a nadie. El dueño los pidió para él.
--
-- Qué hace:
--   1. Renglón 41 del Notification Center, «Automatic app report», con una celda (admin) reservada a las mismas personas que
--      el renglón 24 (471). Esa celda es la única lista: quien está en ella los ve y recibe el aviso. Solo campana.
--   2. Política RESTRICTIVE de lectura: una solicitud automática (sin autor y con `device.automatico`) la lee solo quien esté
--      en esa celda. Las que escriben las personas no cambian. Como un UPDATE con filtro necesita leer, tampoco la atiende otro.
--   3. Disparador al insertar una automática: un aviso en la campana que lleva a «Solicitudes de ayuda».
--
-- Qué NO hace: no toca las políticas que ya hay, ni crea correos ni push, ni toca roles de conexión.
--
-- ORDEN: antes o después de publicar la web, da igual. Se puede repetir (no pisa una celda ya cambiada a mano).
-- PARA APLICARLA: con el plan de RLS aprobado (CLAUDE.md), y probarla después con un admin que NO esté en la celda.
-- Para deshacer:
--   drop trigger if exists avisa_ayuda_automatica on public.help_requests; drop function if exists public.avisa_ayuda_automatica();
--   drop policy if exists "help_requests automaticas" on public.help_requests; drop function if exists public.atiende_ayuda_automatica();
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

do $chk$
begin
  if not exists (select 1 from public.avisos_config_celdas where fila = 41 and columna = 'admin' and cardinality(solo_para) > 0) then
    raise exception '478: el renglon 41 no quedo reservado a nadie';
  end if;
  if not exists (select 1 from pg_policy where polrelid = 'public.help_requests'::regclass and polname = 'help_requests automaticas' and not polpermissive) then
    raise exception '478: falta la politica';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.help_requests'::regclass) then raise exception '478: help_requests no lleva RLS'; end if;
  if has_function_privilege('anon', 'public.atiende_ayuda_automatica()', 'execute') then raise exception '478: anon puede ejecutar la funcion'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('478_ayuda_automatica_solo_para_uno.sql', '1421765da23d2f398a1e982e4e9b455d6f3e1876a443fae640f0c617e4069388') on conflict (name) do nothing;
