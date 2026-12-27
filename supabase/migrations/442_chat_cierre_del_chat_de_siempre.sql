-- =====================================================================================================================
-- 442 — iFloor Chat: el cierre del chat de siempre (public.chat_messages, 184) en sesiones ajenas.
--
-- Decisión del dueño: dentro de «Cambiar usuario» el chat queda cerrado DEL TODO, leer y escribir, también el de siempre.
--
-- Qué cambia, y para quién:
--   · Quien entró con su contraseña: nada. Lee, escribe y marca leído lo mismo que antes.
--   · Dentro de «Cambiar usuario» (y con un token que no diga cómo se abrió la sesión): no lee ningún directo (listas
--     vacías, sin error), no marca leído (cero filas, sin error) y no escribe (42501).
--   · Una cuenta de baja con una sesión todavía viva: ya no escribe. Leer lo suyo, como antes. Quien tiene una fecha de
--     baja FUTURA sigue activo hasta ese día (la regla del hub, D-707) y escribe como hoy.
--   · Los avisos de la campana que deja el chat de siempre (public.notifications, kind «chat»: quién escribe y un recorte
--     del texto) tampoco se leen ni se marcan dentro de «Cambiar usuario». Los demás avisos de esa persona, como siempre.
--     No se borra ni se cambia ninguna fila: solo deja de verse en sesiones ajenas.
--   · Ningún navegador escribe un aviso kind «chat» ni convierte otro aviso en uno, ni le cambia el texto a uno del chat,
--     en ninguna sesión. Los escribe solo el servidor. Marcar leído, como siempre. Hoy nadie hace ninguna de esas cosas.
--   · Nadie elige ya id, created_at ni read_at al escribir: el navegador solo manda from_user, to_user y body.
--   · Un admin no puede encender el chat nuevo para todos si este cierre no está puesto. Lo exige la base, no la pantalla.
--   · El servidor (service_role) y las funciones de la 441 (el puente, la copia): nada.
--
-- ORDEN DE PUBLICACIÓN: PRIMERO la web que acompaña a este fichero (funciona con y sin la 442), DESPUÉS esta migración. Al
-- revés, dentro de «Cambiar usuario» la burbuja vieja enseñaría un chat vacío y un error al enviar.
-- Antes de aplicarla: docs/PLAN-chat-rls.md, «Migración 442», con lo que hay que comprobar en la base real y cómo se deshace.
--
-- Requiere la 441. Sin begin/commit propios. Se puede correr dos veces. Toma un candado breve sobre chat_messages.
-- No toca roles de conexión, ajustes de la base ni la publicación de tiempo real. Pone UN disparador en notifications
-- (notifications_guarda_chat, que solo corre para avisos del chat). La única función que recrea es
-- chat_admin_ajustes, desde el texto exacto de la 441 y con una sola cosa más, la guarda (una prueba los compara).
-- =====================================================================================================================

-- 1 · El navegador solo nombra quién, a quién y qué -------------------------------------------------------------------
-- Quitar el permiso de tabla quita también los de columna que hubiera; después se da lo justo.
revoke insert on public.chat_messages from authenticated;
grant insert (from_user, to_user, body) on public.chat_messages to authenticated;

-- 2 · Escribir: sesión propia y cuenta activa -------------------------------------------------------------------------
-- RESTRICTIVE: se suman con «y» a las de la 184, que se quedan como están (cada quien, lo suyo). No abren nada a nadie.
drop policy if exists "chat 442: escribe solo sesion propia" on public.chat_messages;
create policy "chat 442: escribe solo sesion propia" on public.chat_messages as restrictive for insert to authenticated
  with check ((select public.chat_sesion_propia())
              -- La regla del hub (D-707): una fecha de baja futura sigue siendo una cuenta activa hasta ese día, en hora de la tienda.
              and exists (select 1 from public.profiles p where p.id = (select auth.uid())
                           and (p.left_at is null or p.left_at > (now() at time zone 'America/Chicago')::date)));

-- 2b · Leer y marcar leído: sesión propia -----------------------------------------------------------------------------
drop policy if exists "chat 442: lee solo sesion propia" on public.chat_messages;
create policy "chat 442: lee solo sesion propia" on public.chat_messages as restrictive for select to authenticated
  using ((select public.chat_sesion_propia()));
drop policy if exists "chat 442: marca leido solo sesion propia" on public.chat_messages;
create policy "chat 442: marca leido solo sesion propia" on public.chat_messages as restrictive for update to authenticated
  using ((select public.chat_sesion_propia())) with check ((select public.chat_sesion_propia()));

-- 2c · La campana: los avisos del chat de siempre llevan el texto ----------------------------------------------------
-- /api/chat/send deja en public.notifications una fila kind «chat» con «💬 quien: recorte del mensaje». Sin esto, dentro de
-- «Cambiar usuario» el texto que ya no se lee en chat_messages se leería en la campana (lista, API y tiempo real, que pasan
-- todos por la política de select). RESTRICTIVE y solo para kind «chat»: a los demás avisos no les cambia nada, tampoco
-- en sesiones ajenas. «is distinct from» por si algún día kind admitiera nulos (hoy es not null).
-- Coste: notifications es una tabla con mucho movimiento. La sesión se mira con «(select …)», que Postgres calcula UNA vez
-- por consulta (initplan), no una vez por fila; por fila solo queda comparar «kind» con un texto.
drop policy if exists "chat 442: avisos del chat solo sesion propia" on public.notifications;
create policy "chat 442: avisos del chat solo sesion propia" on public.notifications as restrictive for select to authenticated
  using (kind is distinct from 'chat' or (select public.chat_sesion_propia()));
drop policy if exists "chat 442: avisos del chat se marcan solo en sesion propia" on public.notifications;
create policy "chat 442: avisos del chat se marcan solo en sesion propia" on public.notifications as restrictive for update to authenticated
  using (kind is distinct from 'chat' or (select public.chat_sesion_propia()))
  with check (kind is distinct from 'chat' or (select public.chat_sesion_propia()));
-- Escribir: el aviso del chat lo deja SOLO el servidor (/api/chat/send, con su llave, que no pasa por las políticas).
-- Ningún navegador, función ni disparador del hub inserta kind «chat». La política de insert de la 318 deja avisar a una
-- misma y, a quien avisa a otros, a cualquiera: sin esto, una sesión (propia o ajena) fabricaba un aviso «💬 fulano: …».
-- No hace falta mirar la sesión: nadie lo escribe desde un navegador.
drop policy if exists "chat 442: nadie escribe avisos del chat desde el navegador" on public.notifications;
create policy "chat 442: nadie escribe avisos del chat desde el navegador" on public.notifications as restrictive for insert to authenticated
  with check (kind is distinct from 'chat');
-- Cambiar: «notif update own» deja editar la fila propia entera, y una política no ve el valor de antes. Como hace la 381
-- con created_by y pushed_at: un disparador devuelve a su sitio lo que el navegador no debe tocar, aquí el kind y el texto
-- cuando el aviso es del chat o se quiere convertir en uno. Marcar leído no cambia. Con WHEN: la función solo corre para
-- esas filas; en las demás, el coste es comparar «kind». INVOKER a propósito, como notifications_pon_creador (386):
-- current_user es el rol de quien cambia la fila (navegador = authenticated; servidor = service_role; función DEFINER = su dueño).
create or replace function public.notifications_guarda_chat()
  returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    new.kind := old.kind;
    new.message := old.message;
    new.message_es := old.message_es;
  end if;
  return new;
end $$;
revoke all on function public.notifications_guarda_chat() from public, anon;
drop trigger if exists notifications_guarda_chat on public.notifications;
create trigger notifications_guarda_chat before update on public.notifications
  for each row when (old.kind = 'chat' or new.kind = 'chat') execute function public.notifications_guarda_chat();
-- Borrar: notifications no tiene política de borrado para el navegador (nadie borra avisos desde una sesión), así que no
-- hay nada que cerrar. Las comprobaciones del final fallan si apareciera una.

-- 3 · La marca: ¿está puesto el cierre? -------------------------------------------------------------------------------
-- No es un «sí» fijo: mira el catálogo cada vez. La preguntan la pantalla de Ajustes y la guarda de abajo. SECURITY DEFINER
-- para que conteste lo mismo la llame quien la llame; solo dice sí o no.
create or replace function public.chat_cierre_del_chat_viejo()
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'public.chat_messages'::regclass)
    and (select count(*) from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = 'chat_messages' and p.permissive = 'RESTRICTIVE'
            and 'authenticated' = any (p.roles)
            and (p.policyname, p.cmd) in (('chat 442: escribe solo sesion propia', 'INSERT'),
                                          ('chat 442: lee solo sesion propia', 'SELECT'),
                                          ('chat 442: marca leido solo sesion propia', 'UPDATE'))
            and coalesce(p.qual, p.with_check) like '%chat_sesion_propia()%') = 3
    -- … y la campana: las tres políticas de los avisos kind «chat» y el disparador que guarda su texto.
    and (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'public.notifications'::regclass)
    and (select count(*) from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = 'notifications' and p.permissive = 'RESTRICTIVE'
            and 'authenticated' = any (p.roles)
            and (p.policyname, p.cmd) in (('chat 442: avisos del chat solo sesion propia', 'SELECT'), ('chat 442: avisos del chat se marcan solo en sesion propia', 'UPDATE'))
            and p.qual like '%chat_sesion_propia()%' and p.qual like '%''chat''%') = 2
    and exists (select 1 from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = 'notifications' and p.permissive = 'RESTRICTIVE'
            and 'authenticated' = any (p.roles) and p.cmd = 'INSERT'
            and p.policyname = 'chat 442: nadie escribe avisos del chat desde el navegador'
            and p.with_check like '%IS DISTINCT FROM ''chat''%' and p.with_check not like '% OR %')
    and exists (select 1 from pg_catalog.pg_trigger t
          join pg_catalog.pg_proc f on f.oid = t.tgfoid join pg_catalog.pg_namespace n on n.oid = f.pronamespace
          where t.tgrelid = 'public.notifications'::regclass and not t.tgisinternal and t.tgenabled in ('O', 'A')
            and t.tgname = 'notifications_guarda_chat' and n.nspname = 'public' and f.proname = 'notifications_guarda_chat')
    and not has_table_privilege('authenticated', 'public.chat_messages', 'INSERT')
    and not has_column_privilege('authenticated', 'public.chat_messages', 'id', 'INSERT')
    and not has_column_privilege('authenticated', 'public.chat_messages', 'created_at', 'INSERT')
    and not has_column_privilege('authenticated', 'public.chat_messages', 'read_at', 'INSERT'), false);
$$;
revoke all on function public.chat_cierre_del_chat_viejo() from public, anon;
grant execute on function public.chat_cierre_del_chat_viejo() to authenticated;

-- 4 · Encender para todos exige el cierre -----------------------------------------------------------------------------
-- El texto de la 441, más la guarda. 0A000 («todavía no») y no 42501: el admin SÍ tiene permiso, lo que falta es el cierre.
create or replace function public.chat_admin_ajustes(p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_admin_real(); v_antes public.chat_ajustes%rowtype; v_despues public.chat_ajustes%rowtype;
begin
  -- [442 guarda] Encender el chat para todos exige que el de siempre ya esté cerrado en sesiones ajenas. Se mira ANTES de
  -- tocar nada: si no está, no queda ni el cambio, ni la copia, ni una línea en el registro. Apagar y lo demás pasa siempre.
  if (p_cambios ->> 'activo')::boolean and public.chat_cierre_del_chat_viejo() is not true then
    raise exception 'chat: no se puede encender para todos, falta el cierre del chat de siempre (442)' using errcode = '0A000';
  end if;
  -- [442 fin de la guarda]
  select * into v_antes from public.chat_ajustes a where a.id = 1 for update;
  update public.chat_ajustes a set
    activo      = case when p_cambios ? 'activo' then (p_cambios ->> 'activo')::boolean else a.activo end,
    mencion_masiva_roles = case when p_cambios ? 'mencion_masiva_roles'
      then (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(p_cambios -> 'mencion_masiva_roles') x) else a.mencion_masiva_roles end,
    borrados_dias = case when p_cambios ? 'borrados_dias' then (p_cambios ->> 'borrados_dias')::int else a.borrados_dias end,
    vista_admin = case when p_cambios ? 'vista_admin' then (p_cambios ->> 'vista_admin')::boolean else a.vista_admin end,
    piloto = case when p_cambios ? 'piloto'
      then (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p_cambios -> 'piloto') x) else a.piloto end,
    actualizado_en = now(), actualizado_por = v_uid
  where a.id = 1
  returning * into v_despues;
  -- Cada cambio de los ajustes queda en el registro, con lo que había y lo que hay: quién metió a quién en el ensayo,
  -- quién encendió o apagó la vista de administrador y cuándo.
  perform public.chat_apunta(v_uid, null, 'ajustes', jsonb_build_object(
    'antes', jsonb_build_object('activo', v_antes.activo, 'vista_admin', v_antes.vista_admin, 'piloto', to_jsonb(v_antes.piloto),
                                'mencion_masiva_roles', to_jsonb(v_antes.mencion_masiva_roles), 'borrados_dias', v_antes.borrados_dias),
    'despues', jsonb_build_object('activo', v_despues.activo, 'vista_admin', v_despues.vista_admin, 'piloto', to_jsonb(v_despues.piloto),
                                'mencion_masiva_roles', to_jsonb(v_despues.mencion_masiva_roles), 'borrados_dias', v_despues.borrados_dias)));
  -- Al encenderlo para todos: se repasa la copia de la 184 y lo que cada quien ya había leído allí.
  if p_cambios ? 'activo' and (p_cambios ->> 'activo')::boolean then perform public.chat_copiar_del_184(); end if;
end $$;
revoke all on function public.chat_admin_ajustes(jsonb) from public, anon;
grant execute on function public.chat_admin_ajustes(jsonb) to authenticated;

-- 5 · Comprobaciones: la migración falla si algo no quedó como dice arriba --------------------------------------------
do $$
declare n int;
begin
  if public.chat_cierre_del_chat_viejo() is not true then raise exception '442: el cierre no quedo puesto'; end if;
  -- Las restrictivas solo quitan: sin las tres de la 184 nadie leería ni escribiría nada.
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'chat_messages' and permissive = 'PERMISSIVE'
     and (policyname, cmd) in (('chat select own', 'SELECT'), ('chat insert as self', 'INSERT'), ('chat mark read', 'UPDATE'));
  if n <> 3 then raise exception '442: quedan % de las 3 politicas de la 184', n; end if;
  if not (has_column_privilege('authenticated', 'public.chat_messages', 'from_user', 'INSERT')
      and has_column_privilege('authenticated', 'public.chat_messages', 'to_user', 'INSERT')
      and has_column_privilege('authenticated', 'public.chat_messages', 'body', 'INSERT')
      and has_table_privilege('authenticated', 'public.chat_messages', 'SELECT')
      and has_column_privilege('authenticated', 'public.chat_messages', 'read_at', 'UPDATE')) then
    raise exception '442: a authenticated le falta un permiso para usar el chat de siempre';
  end if;
  if has_column_privilege('authenticated', 'public.chat_messages', 'body', 'UPDATE')
     or has_any_column_privilege('anon', 'public.chat_messages', 'SELECT, INSERT, UPDATE') then
    raise exception '442: permisos de mas sobre chat_messages';
  end if;
  -- La campana: las restrictivas solo quitan. Tiene que seguir habiendo una política que deje leer y otra que deje marcar,
  -- y ninguna que deje borrar desde el navegador (si apareciera, habría que cerrarla también para kind «chat»).
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and permissive = 'PERMISSIVE' and cmd in ('SELECT', 'ALL'))
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and permissive = 'PERMISSIVE' and cmd in ('UPDATE', 'ALL')) then
    raise exception '442: la campana se quedaria sin politica de lectura o de marcado';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'notifications' and permissive = 'PERMISSIVE' and cmd in ('DELETE', 'ALL')) then
    raise exception '442: hay una politica de borrado en notifications que este cierre no cubre';
  end if;
  -- El disparador nombra message_es (243): si la columna no estuviera, fallaría al cambiar el primer aviso del chat.
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name in ('kind', 'message', 'message_es')) <> 3 then
    raise exception '442: a notifications le falta kind, message o message_es';
  end if;
  if has_function_privilege('anon', 'public.chat_cierre_del_chat_viejo()', 'execute') or has_function_privilege('anon', 'public.chat_admin_ajustes(jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.chat_cierre_del_chat_viejo()', 'execute')
     or not has_function_privilege('authenticated', 'public.chat_admin_ajustes(jsonb)', 'execute') then
    raise exception '442: permisos de ejecucion mal puestos';
  end if;
end $$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('442_chat_cierre_del_chat_de_siempre.sql', 'c6009e205f3499accb1ca4ba01ff97d7da84dc5b0345aca15442c38354e619d1') on conflict (name) do nothing;
