-- =====================================================================================================================
-- 451 — iFloor Chat, entrega 1B: fijar, guardar para después, buscar con filtros y «Actividad». ESCRITA, SIN APLICAR NI ENSAYAR.
--
-- Necesita la 441 y la 443 (si no están, se para sola). El plan: docs/PLAN-451-chat-encontrar.md.
--
-- ORDEN: da igual cuál vaya primero, esta o la web. Sin esta, chat_parte_3() no existe, la web contesta «no» a todo lo de aquí
-- y no lo enseña. Con esta y la web anterior, nadie llama a nada de lo nuevo. También da igual respecto a la 450.
--
-- Qué añade (todo ADITIVO; no vuelve a crear ni cambia ninguna función, política o tabla que ya exista):
--   · chat_fijados: los mensajes fijados de cada conversación. Los lee quien puede leer la conversación; se cambian por chat_fijar().
--   · chat_guardados: lo que cada quien guardó para después. Lo lee SOLO su dueño, en su propia sesión; ni el servidor ni la vista de
--     administrador. Se cambia por chat_guardar() y chat_guardado_hecho().
--   · Un disparador sobre chat_mensajes que solo corre AL BORRAR un mensaje: deja de estar fijado y guardado.
--   · chat_buscar_con_filtros(): buscar por persona, conversación y fechas, con texto o sin él. En dos pasos, como chat_buscar.
--   · chat_actividad(): lo que me toca (menciones, respuestas en hilos que sigo, reacciones a lo mío). Solo ids, nunca texto.
--   · Un índice PARCIAL de los avisos a todo el canal: un mensaje normal no entra en él.
--   · chat_parte_3(): dice que lo de arriba está. Los archivos de una conversación no piden nada nuevo: la tabla, su política y su
--     índice (chat_adjuntos_conv) son de la 443.
--
-- No toca roles de conexión ni ajustes de la base; sin begin/commit propios; se puede repetir. Nada entra en tiempo real.
-- Toma candados breves sobre chat_mensajes (el disparador y el índice): mientras dura no se puede enviar en el chat.
--
-- Para deshacer (se pierde qué estaba fijado y qué guardó cada quien; los mensajes no se tocan):
--   drop trigger if exists chat_al_borrar_quita_marcas on public.chat_mensajes;
--   drop function if exists public.chat_parte_3(), public.chat_fijar(uuid, boolean), public.chat_guardar(uuid, boolean),
--     public.chat_guardado_hecho(uuid, boolean), public.chat_buscar_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer),
--     public.chat_candidatos_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer),
--     public.chat_actividad(timestamptz, integer), public.chat_al_borrar_quita_marcas();
--   drop table if exists public.chat_fijados, public.chat_guardados;
--   drop index if exists public.chat_mensajes_masivas;
--   delete from public.schema_migrations where name = '451_chat_encontrar.sql';
--   notify pgrst, 'reload schema';
-- =====================================================================================================================

set local lock_timeout = '5s';

do $pre$
begin
  if to_regprocedure('public.chat_exige_escritor()') is null or to_regprocedure('public.chat_legibles()') is null
     or to_regclass('public.chat_reacciones') is null or to_regclass('public.chat_hilos_seguidos') is null
     or to_regprocedure('public.chat_consulta(text)') is null then
    raise exception '451: faltan la 441 y la 443';
  end if;
end $pre$;

-- 1 · Tablas -----------------------------------------------------------------------------------------------------------

-- conversacion_id va repetido a propósito, como en chat_reacciones: la política decide con él sin mirar chat_mensajes.
create table if not exists public.chat_fijados (
  mensaje_id      uuid primary key references public.chat_mensajes(id) on delete cascade,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  fijado_por      uuid references public.profiles(id) on delete set null,
  fijado_en       timestamptz not null default now()
);
create index if not exists chat_fijados_conv on public.chat_fijados (conversacion_id);

create table if not exists public.chat_guardados (
  user_id         uuid not null references public.profiles(id) on delete cascade,
  mensaje_id      uuid not null references public.chat_mensajes(id) on delete cascade,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  guardado_en     timestamptz not null default now(),
  hecho_en        timestamptz,                               -- null: por hacer
  primary key (user_id, mensaje_id)
);
-- Lo mío sale por la llave (como mucho 500 filas). Este es para quitarlo de todos al borrar el mensaje.
create index if not exists chat_guardados_mensaje on public.chat_guardados (mensaje_id);

alter table public.chat_fijados   enable row level security;
alter table public.chat_guardados enable row level security;
revoke all on public.chat_fijados, public.chat_guardados from public, anon, authenticated, service_role;
grant select on public.chat_fijados, public.chat_guardados to authenticated;

-- Un mensaje borrado no tiene fila en ninguna de las dos (disparador de abajo), así que aquí no hay que mirarlo.
drop policy if exists chat_fijados_lee on public.chat_fijados;
create policy chat_fijados_lee on public.chat_fijados for select to authenticated
  using (conversacion_id in (select public.chat_legibles()));

-- Lo mío, y solo mientras pueda leer esa conversación. chat_legibles() ya exige sesión propia y cuenta activa.
drop policy if exists chat_guardados_lee on public.chat_guardados;
create policy chat_guardados_lee on public.chat_guardados for select to authenticated
  using (user_id = (select auth.uid()) and conversacion_id in (select public.chat_legibles()));

-- Al borrar un mensaje, en ese mismo momento deja de estar fijado y guardado. Si algún día se restaura, no vuelve solo.
create or replace function public.chat_al_borrar_quita_marcas()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.chat_fijados f where f.mensaje_id = new.id;
  delete from public.chat_guardados g where g.mensaje_id = new.id;
  return null;
end $$;
revoke all on function public.chat_al_borrar_quita_marcas() from public, anon, authenticated;
drop trigger if exists chat_al_borrar_quita_marcas on public.chat_mensajes;
create trigger chat_al_borrar_quita_marcas after update of borrado_en on public.chat_mensajes
  for each row when (old.borrado_en is null and new.borrado_en is not null) execute function public.chat_al_borrar_quita_marcas();

-- 2 · Fijar ------------------------------------------------------------------------------------------------------------

-- Fija o suelta un mensaje. Puede quien puede escribir en la línea principal: miembro, conversación sin archivar y, en un canal de
-- anuncios, solo el admin. Devuelve a quién mandar la señal; si no cambió nada, a nadie.
-- No deja renglón en chat_registro: ahí va quién está dónde y qué es privado, no lo que se hace con un mensaje (como reaccionar).
create or replace function public.chat_fijar(p_mensaje uuid, p_fijar boolean)
  returns uuid[] language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_c public.chat_conversaciones%rowtype;
begin
  perform public.chat_exige_aviso(v_uid);
  if p_fijar is null then raise exception 'chat: falta decir si se fija' using errcode = '22023'; end if;
  -- Ajeno, borrado o inexistente: la misma respuesta.
  select c.* into v_c from public.chat_mensajes m join public.chat_conversaciones c on c.id = m.conversacion_id
   where m.id = p_mensaje and m.borrado_en is null;
  if v_c.id is null or not public.chat_es_miembro(v_c.id) then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  if v_c.archivado_en is not null then raise exception 'chat: conversacion archivada' using errcode = '22023'; end if;
  if v_c.solo_admin_publica and not public.is_admin() then raise exception 'chat: aqui solo escribe el admin' using errcode = '42501'; end if;
  -- De uno en uno por conversación: si no, dos a la vez contarían lo mismo y se saltarían el tope.
  perform pg_advisory_xact_lock(hashtextextended('chat_fijar:' || v_c.id::text, 0));
  -- El mensaje, tomado: si en ese instante lo están borrando, se espera a ver cómo queda.
  perform 1 from public.chat_mensajes m where m.id = p_mensaje and m.borrado_en is null for no key update;
  if not found then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  if p_fijar then
    if exists (select 1 from public.chat_fijados f where f.mensaje_id = p_mensaje) then return '{}'; end if;
    if (select count(*) from public.chat_fijados f where f.conversacion_id = v_c.id) >= 50 then
      raise exception 'chat: demasiados mensajes fijados' using errcode = '22023';
    end if;
    insert into public.chat_fijados (mensaje_id, conversacion_id, fijado_por) values (p_mensaje, v_c.id, v_uid);
  else
    delete from public.chat_fijados f where f.mensaje_id = p_mensaje;
    if not found then return '{}'; end if;
  end if;
  return (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
           where mm.conversacion_id = v_c.id and public.chat_puede_usar(mm.user_id));
end $$;

-- 3 · Guardar para después ---------------------------------------------------------------------------------------------

-- Guarda un mensaje que puedo leer ahora, o quita uno mío. Quitar no mira nada más que mi propia fila y nunca falla: así lo que ya no
-- puedo leer también se puede quitar, y la respuesta no dice si ese mensaje existe.
-- El tope cuenta solo lo que veo en mi lista: lo de una conversación de la que me sacaron no me quita sitio.
create or replace function public.chat_guardar(p_mensaje uuid, p_guardar boolean)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_conv uuid;
begin
  if p_guardar is null then raise exception 'chat: falta decir si se guarda' using errcode = '22023'; end if;
  if not p_guardar then
    delete from public.chat_guardados g where g.user_id = v_uid and g.mensaje_id = p_mensaje;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat_guardar:' || v_uid::text, 0));
  -- «for share»: si en ese instante lo están borrando, se espera a ver cómo queda.
  select m.conversacion_id into v_conv from public.chat_mensajes m
   where m.id = p_mensaje and m.borrado_en is null and m.conversacion_id in (select public.chat_legibles()) for share;
  if v_conv is null then raise exception 'chat: ese mensaje no se puede leer' using errcode = '42501'; end if;
  -- Ya lo tenía: guardarlo otra vez lo devuelve a «por hacer» (si estaba hecho) y no cuenta para el tope. Conserva su fecha.
  update public.chat_guardados g set hecho_en = null where g.user_id = v_uid and g.mensaje_id = p_mensaje;
  if found then return; end if;
  if (select count(*) from public.chat_guardados g where g.user_id = v_uid and g.conversacion_id in (select public.chat_legibles())) >= 500 then
    raise exception 'chat: demasiados mensajes guardados' using errcode = '22023';
  end if;
  insert into public.chat_guardados (user_id, mensaje_id, conversacion_id) values (v_uid, p_mensaje, v_conv);
end $$;

-- «Hecho» o «por hacer». Repetirlo conserva la primera fecha. Lo que no guardé, no existe o ya no puedo leer: la misma respuesta.
create or replace function public.chat_guardado_hecho(p_mensaje uuid, p_hecho boolean)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  if p_hecho is null then raise exception 'chat: falta decir si esta hecho' using errcode = '22023'; end if;
  update public.chat_guardados g set hecho_en = case when p_hecho then coalesce(g.hecho_en, now()) end
   where g.user_id = v_uid and g.mensaje_id = p_mensaje and g.conversacion_id in (select public.chat_legibles());
  if not found then raise exception 'chat: ese mensaje no esta en tus guardados' using errcode = '42501'; end if;
end $$;

-- 4 · Buscar con filtros -----------------------------------------------------------------------------------------------

-- En dos pasos y por la misma razón que chat_buscar (443): por debajo de una política Postgres no usa el índice de texto. No se puede
-- filtrar lo que devuelve chat_candidatos: corta a 100 ANTES del filtro, y faltarían resultados.
-- 1) Los ids. SECURITY DEFINER, con las MISMAS condiciones de la política de chat_mensajes: sin borrar y de chat_legibles().
--    plpgsql y plan hecho cada vez: así los filtros que no vienen desaparecen del plan y los que vienen usan su índice.
--    p_desde entra; p_hasta no entra (el principio del día siguiente). Texto vacío: solo filtros, y hace falta al menos uno.
--    Un texto escrito que no se puede buscar (una letra, solo signos) no da nada, aunque haya filtros.
create or replace function public.chat_candidatos_con_filtros(p_texto text, p_conv uuid, p_autor uuid, p_desde timestamptz, p_hasta timestamptz,
                                                              p_antes bigint, p_limite integer)
  returns setof uuid language plpgsql stable security definer set search_path = '' set plan_cache_mode = 'force_custom_plan' as $$
declare v_hay_texto boolean := btrim(coalesce(p_texto, '')) <> ''; v_q tsquery := public.chat_consulta(p_texto);
begin
  if v_hay_texto and v_q is null then return; end if;
  if not v_hay_texto and p_conv is null and p_autor is null and p_desde is null and p_hasta is null then return; end if;
  return query
    select m.id from public.chat_mensajes m
     where (v_q is null or to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(m.cuerpo)) @@ v_q)
       and m.borrado_en is null and m.conversacion_id in (select public.chat_legibles())
       and (p_conv is null or m.conversacion_id = p_conv)
       and (p_autor is null or m.autor_id = p_autor)
       and (p_desde is null or m.creado_en >= p_desde)
       and (p_hasta is null or m.creado_en < p_hasta)
       and (p_antes is null or m.seq < p_antes)
     order by m.seq desc
     limit least(greatest(coalesce(p_limite, 30), 1), 100);
end $$;
-- 2) Lo que se devuelve: SECURITY INVOKER, así que la política tiene la última palabra. Las columnas de chat_buscar, «meta» y «tipo»
--    (con «tipo» la pantalla sabe que un resultado es un aviso de iFloor y lo dice en el idioma de quien lee).
create or replace function public.chat_buscar_con_filtros(p_texto text default null, p_conv uuid default null, p_autor uuid default null,
    p_desde timestamptz default null, p_hasta timestamptz default null, p_antes bigint default null, p_limite integer default 30)
  returns table (mensaje_id uuid, conversacion_id uuid, seq bigint, autor_id uuid, autor_nombre text, cuerpo text, creado_en timestamptz, hilo_de uuid, meta jsonb, tipo text)
  language sql stable security invoker set search_path = '' as $$
  select m.id, m.conversacion_id, m.seq, m.autor_id, m.autor_nombre, m.cuerpo, m.creado_en, m.hilo_de, m.meta, m.tipo
    from public.chat_mensajes m
   where m.id = any (array(select public.chat_candidatos_con_filtros(p_texto, p_conv, p_autor, p_desde, p_hasta, p_antes, p_limite)))
   order by m.seq desc;
$$;

-- 5 · Actividad --------------------------------------------------------------------------------------------------------

-- Los avisos a todo el canal son pocos y sin esto habría que recorrer todos los mensajes para encontrarlos. Es parcial: al escribir un
-- mensaje normal solo se mira la condición, no se guarda nada.
create index if not exists chat_mensajes_masivas on public.chat_mensajes (conversacion_id) where mencion_masiva is not null;

-- Lo que me toca, de lo más nuevo a lo más viejo. SECURITY DEFINER porque qué hilos sigo no se lee desde el navegador; por eso lleva
-- dentro las condiciones de la política (sin borrar, y de chat_legibles()) y devuelve solo ids: el texto se lee después, con RLS.
--   mencion:   me nombran, o avisan a todo un canal del que soy miembro.
--   respuesta: de otra persona, en un hilo que sigo. Si además me nombra sale una vez, como mención.
--   reaccion:  de otra persona, a un mensaje mío. creado_en es el de la reacción, y seq el del mensaje.
-- Se ordena y se pagina por la HORA y no por seq: una reacción no tiene seq, y con el del mensaje la de hoy a un mensaje viejo saldría
-- al final. «with ties»: dos cosas de la misma hora no se parten entre dos páginas (p_antes no entra), así que puede dar alguna de más.
create or replace function public.chat_actividad(p_antes timestamptz default null, p_limite integer default 30)
  returns table (clase text, mensaje_id uuid, conversacion_id uuid, seq bigint, de uuid, emoji text, creado_en timestamptz)
  language sql stable security definer set search_path = '' as $$
  select z.clase, z.mensaje_id, z.conversacion_id, z.seq, z.de, z.emoji, z.creado_en from (
    select x.* from (
      select 'mencion'::text as clase, m.id as mensaje_id, m.conversacion_id, m.seq, m.autor_id as de, null::text as emoji, m.creado_en
        from public.chat_mensajes m
       where m.id in (select a.id from public.chat_mensajes a where a.menciones @> array[(select auth.uid())]
                      union
                      select b.id from public.chat_miembros mm join public.chat_mensajes b on b.conversacion_id = mm.conversacion_id
                       where mm.user_id = (select auth.uid()) and b.mencion_masiva is not null)
         and m.borrado_en is null and m.tipo = 'normal' and m.autor_id is distinct from (select auth.uid())
      union all
      select 'respuesta', m.id, m.conversacion_id, m.seq, m.autor_id, null, m.creado_en
        from public.chat_hilos_seguidos s join public.chat_mensajes m on m.hilo_de = s.raiz_id
       where s.user_id = (select auth.uid()) and s.sigue
         and m.borrado_en is null and m.tipo = 'normal' and m.autor_id is distinct from (select auth.uid())
         and not (m.menciones @> array[(select auth.uid())])
      union all
      select 'reaccion', m.id, m.conversacion_id, m.seq, r.user_id, r.emoji, r.creado_en
        from public.chat_mensajes m join public.chat_reacciones r on r.mensaje_id = m.id
       where m.autor_id = (select auth.uid()) and r.user_id <> (select auth.uid())
         and m.borrado_en is null and m.tipo = 'normal'
    ) x
     where x.conversacion_id in (select public.chat_legibles()) and (p_antes is null or x.creado_en < p_antes)
     order by x.creado_en desc
     fetch first (least(greatest(coalesce(p_limite, 30), 1), 100)) rows with ties
  ) z
  order by z.creado_en desc, z.seq desc, z.clase, z.de, z.emoji;
$$;

-- 6 · La marca, y quién puede ejecutar qué -----------------------------------------------------------------------------

-- Lo que hay de la entrega 1B en esta base. No dice nada de nadie: solo que la migración está.
create or replace function public.chat_parte_3()
  returns table (fijar boolean, guardar boolean, filtros boolean, actividad boolean, archivos boolean)
  language sql stable security invoker set search_path = '' as $$ select true, true, true, true, true $$;

revoke all on function public.chat_parte_3(), public.chat_fijar(uuid, boolean), public.chat_guardar(uuid, boolean), public.chat_guardado_hecho(uuid, boolean),
  public.chat_candidatos_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer),
  public.chat_buscar_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer), public.chat_actividad(timestamptz, integer)
  from public, anon;
-- chat_candidatos_con_filtros la llama chat_buscar_con_filtros con los permisos de quien busca: llamada a mano da ids de mensajes que esa
-- persona ya puede leer.
grant execute on function public.chat_parte_3(), public.chat_fijar(uuid, boolean), public.chat_guardar(uuid, boolean), public.chat_guardado_hecho(uuid, boolean),
  public.chat_candidatos_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer),
  public.chat_buscar_con_filtros(text, uuid, uuid, timestamptz, timestamptz, bigint, integer), public.chat_actividad(timestamptz, integer)
  to authenticated;

-- 7 · Comprobaciones: la migración falla si algo no quedó como dice arriba ---------------------------------------------
do $chk$
declare n int; f text; v_mal text;
begin
  select count(*) into n from pg_class c where c.oid in ('public.chat_fijados'::regclass, 'public.chat_guardados'::regclass) and c.relrowsecurity;
  if n <> 2 then raise exception '451: RLS apagada en alguna tabla'; end if;
  select string_agg(grantee || ' ' || privilege_type || ' ' || table_name, ', ') into v_mal from information_schema.role_table_grants
   where table_schema = 'public' and table_name in ('chat_fijados', 'chat_guardados') and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
     and not (grantee = 'authenticated' and privilege_type = 'SELECT');
  if v_mal is not null then raise exception '451: permisos de mas: %', v_mal; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('chat_fijados', 'chat_guardados');
  if n <> 2 or exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('chat_fijados', 'chat_guardados') and cmd <> 'SELECT') then
    raise exception '451: las politicas no son dos, y de lectura';
  end if;
  foreach f in array array['public.chat_parte_3()', 'public.chat_fijar(uuid,boolean)', 'public.chat_guardar(uuid,boolean)', 'public.chat_guardado_hecho(uuid,boolean)',
      'public.chat_candidatos_con_filtros(text,uuid,uuid,timestamptz,timestamptz,bigint,integer)', 'public.chat_actividad(timestamptz,integer)',
      'public.chat_buscar_con_filtros(text,uuid,uuid,timestamptz,timestamptz,bigint,integer)', 'public.chat_al_borrar_quita_marcas()'] loop
    if not (select coalesce(p.proconfig, '{}') @> array['search_path=""'] from pg_proc p where p.oid = f::regprocedure) then raise exception '451: % sin search_path vacio', f; end if;
    if (select p.prosecdef from pg_proc p where p.oid = f::regprocedure) <> (f not like '%chat_parte_3%' and f not like '%chat_buscar_con_filtros%') then
      raise exception '451: % no corre con los permisos que debe', f;
    end if;
    if has_function_privilege('anon', f, 'execute') then raise exception '451: anon puede ejecutar %', f; end if;
    if has_function_privilege('authenticated', f, 'execute') <> (f <> 'public.chat_al_borrar_quita_marcas()') then
      raise exception '451: permisos equivocados del navegador en %', f;
    end if;
  end loop;
  if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.chat_mensajes'::regclass and t.tgname = 'chat_al_borrar_quita_marcas' and t.tgenabled = 'O') then
    raise exception '451: falta el disparador: un mensaje borrado seguiria fijado';
  end if;
  select count(*) into n from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('chat_fijados', 'chat_guardados');
  if n <> 0 then raise exception '451: una tabla nueva esta en supabase_realtime'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('451_chat_encontrar.sql', '374cd503f64853ea6563c3ed68b3a072335c9b40af51a5d3b8b47b062bfdb9c8') on conflict (name) do nothing;
