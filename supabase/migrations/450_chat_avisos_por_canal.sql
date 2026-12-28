-- =====================================================================================================================
-- 450 — iFloor Chat: cada quien elige sus avisos, en general y canal por canal. ESCRITA, SIN APLICAR.
--
-- Decisión del dueño (2026-12-27): elegir por canal todos los mensajes, solo menciones o nada, y aparte los hilos.
--
-- ORDEN: da igual cuál vaya primero. Sin esta, la web nueva deja elegir el nivel de cada canal y silenciar (la base ya sabía
-- desde la 441) y no enseña lo que aquí nace. Con esta y la web anterior, todo sigue como estaba.
--
-- Al aplicarla no cambia a quién se avisa, salvo un caso (abajo): nadie tiene fila en la tabla nueva ni valor en la columna
-- nueva, y sin ellos se avisa como hasta hoy: en los canales, menciones; en los directos, todo; y los hilos que se siguen.
--
-- Qué añade:
--   · chat_avisos_de_persona: el valor general de cada quien (para los canales, y para los hilos). El navegador no la toca.
--   · chat_miembros.avisos_hilos: los hilos en ESA conversación. null: lo que diga el valor general.
--   · chat_mis_avisos() y chat_poner_mis_avisos(jsonb): leer y cambiar lo propio, y nada más que lo propio.
-- Qué vuelve a crear, partiendo de su definición viva (se comprueba antes de tocar nada), con la misma firma y permisos:
--   · chat_mis_preferencias: entiende también «avisos_hilos».
--   · chat_a_quien_avisar: mira el valor general y la casilla de los hilos. Las menciones, también las masivas, no cambian.
--     EL CASO QUE CAMBIA: una respuesta de hilo mandada «también al canal» sale en la línea principal y cuenta como sin leer,
--     pero no avisaba a quien recibe todos los mensajes si no seguía el hilo. Ahora sí. Cada persona sale una sola vez.
--
-- No toca roles de conexión ni ajustes de la base; sin begin/commit propios; se puede repetir. Nada entra en tiempo real.
--
-- Para deshacer: volver a crear chat_mis_preferencias como en la 441 y chat_a_quien_avisar como en la 443, y después
--   drop function if exists public.chat_mis_avisos(), public.chat_poner_mis_avisos(jsonb);
--   drop table if exists public.chat_avisos_de_persona;
--   alter table public.chat_miembros drop column if exists avisos_hilos;
--   delete from public.schema_migrations where name = '450_chat_avisos_por_canal.sql';
-- =====================================================================================================================

set local lock_timeout = '5s';

do $pre$
declare r record; v_huella text;
begin
  if to_regprocedure('public.chat_mis_preferencias(uuid,jsonb)') is null or to_regclass('public.chat_hilos_seguidos') is null then
    raise exception '450: faltan la 441 y la 443';
  end if;
  -- Si otra migración cambió una de estas dos funciones después de escribir esta, aquí se perdería su cambio: se para.
  for r in select * from (values
      ('public.chat_mis_preferencias(uuid,jsonb)', '987ac4a8e4ffa2a71745b00ef35a93f2', 'be102594f5814b03107c8bd5967afb6e'),
      ('public.chat_a_quien_avisar(uuid)',         '2c2a2011b80e84f2d750d2ea552932c0', '57514dac1208d0a2281cd83786941db5')) x(f, antes, despues) loop
    select md5(replace(p.prosrc, chr(13), '')) into v_huella from pg_proc p where p.oid = r.f::regprocedure;
    if v_huella not in (r.antes, r.despues) then
      raise exception '450: % ya no es la que se copio al escribir esta: hay que partir de la definicion viva', r.f;
    end if;
  end loop;
end $pre$;

-- 1 · Lo que se guarda -------------------------------------------------------------------------------------------------

create table if not exists public.chat_avisos_de_persona (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  canales        text not null default 'menciones' check (canales in ('todo', 'menciones', 'nada')),
  hilos          boolean not null default true,
  actualizado_en timestamptz not null default now()
);
alter table public.chat_avisos_de_persona enable row level security;
-- Sin políticas y sin permisos: dice qué calla cada quien. Lo propio, por las dos funciones de abajo.
revoke all on public.chat_avisos_de_persona from public, anon, authenticated, service_role;

alter table public.chat_miembros add column if not exists avisos_hilos boolean;

-- 2 · Leer y cambiar lo mío --------------------------------------------------------------------------------------------

-- Una fila si puedo usar el chat en mi propia sesión; si no, ninguna. «hilos_en»: solo las conversaciones con valor propio.
create or replace function public.chat_mis_avisos()
  returns table (canales text, hilos boolean, hilos_en jsonb)
  language sql stable security definer set search_path = '' as $$
  select coalesce(g.canales, 'menciones'), coalesce(g.hilos, true),
         (select coalesce(jsonb_object_agg(mm.conversacion_id, mm.avisos_hilos), '{}'::jsonb)
            from public.chat_miembros mm where mm.user_id = yo.id and mm.avisos_hilos is not null)
    from (select auth.uid() as id) yo
    left join public.chat_avisos_de_persona g on g.user_id = yo.id
   where yo.id is not null and public.chat_sesion_propia() and public.chat_puede_usar(yo.id);
$$;

create or replace function public.chat_poner_mis_avisos(p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  insert into public.chat_avisos_de_persona (user_id) values (v_uid) on conflict (user_id) do nothing;
  update public.chat_avisos_de_persona g set
    canales        = case when p_cambios ? 'canales' then p_cambios ->> 'canales' else g.canales end,
    hilos          = case when p_cambios ? 'hilos' then (p_cambios ->> 'hilos')::boolean else g.hilos end,
    actualizado_en = now()
  where g.user_id = v_uid;
end $$;

revoke all on function public.chat_mis_avisos(), public.chat_poner_mis_avisos(jsonb) from public, anon;
grant execute on function public.chat_mis_avisos(), public.chat_poner_mis_avisos(jsonb) to authenticated;

-- La de la 441, con «avisos_hilos» (null: vuelve al valor general).
create or replace function public.chat_mis_preferencias(p_conv uuid, p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  update public.chat_miembros mm set
    avisos     = case when p_cambios ? 'avisos' then p_cambios ->> 'avisos' else mm.avisos end,
    avisos_hilos = case when p_cambios ? 'avisos_hilos' then (p_cambios ->> 'avisos_hilos')::boolean else mm.avisos_hilos end,
    silenciado = case when p_cambios ? 'silenciado' then (p_cambios ->> 'silenciado')::boolean else mm.silenciado end,
    destacado  = case when p_cambios ? 'destacado' then (p_cambios ->> 'destacado')::boolean else mm.destacado end,
    seccion    = case when p_cambios ? 'seccion' then left(nullif(btrim(p_cambios ->> 'seccion'), ''), 60) else mm.seccion end,
    oculto     = case when p_cambios ? 'oculto' then (p_cambios ->> 'oculto')::boolean else mm.oculto end
  where mm.conversacion_id = p_conv and mm.user_id = v_uid;
end $$;

-- 3 · A quién se avisa -------------------------------------------------------------------------------------------------

-- El nivel que vale: el de la conversación; si no tiene, en un canal el general de la persona, y en un directo, todo.
create or replace function public.chat_a_quien_avisar(p_mensaje uuid)
  returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(mm.user_id), '{}')
    from public.chat_mensajes m
    join public.chat_conversaciones c on c.id = m.conversacion_id
    join public.chat_miembros mm on mm.conversacion_id = m.conversacion_id
    left join public.chat_avisos_de_persona g on g.user_id = mm.user_id
    cross join lateral (select
      case when mm.avisos <> 'predeterminado' then mm.avisos when c.tipo = 'canal' then coalesce(g.canales, 'menciones') else 'todo' end as nivel,
      coalesce(mm.avisos_hilos, g.hilos, true) as hilos) q
   where m.id = p_mensaje and m.borrado_en is null
     and mm.user_id is distinct from m.autor_id and q.nivel <> 'nada' and not mm.silenciado
     and public.chat_puede_usar(mm.user_id)
     and (mm.user_id = any(m.menciones)
          or m.mencion_masiva is not null
          or ((m.hilo_de is null or m.tambien_al_canal) and q.nivel = 'todo')
          or (m.hilo_de is not null and q.hilos and exists (
                select 1 from public.chat_hilos_seguidos s where s.raiz_id = m.hilo_de and s.user_id = mm.user_id and s.sigue)));
$$;

-- 4 · Comprobaciones ---------------------------------------------------------------------------------------------------
do $chk$
declare f text; n int;
begin
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.chat_avisos_de_persona'::regclass) then
    raise exception '450: chat_avisos_de_persona sin RLS';
  end if;
  select count(*) into n from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'chat_avisos_de_persona' and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role');
  if n <> 0 then raise exception '450: % permisos de mas en chat_avisos_de_persona', n; end if;
  if has_column_privilege('authenticated', 'public.chat_miembros', 'avisos_hilos', 'select')
     or has_column_privilege('anon', 'public.chat_miembros', 'avisos_hilos', 'select') then
    raise exception '450: el navegador puede leer avisos_hilos de otra persona';
  end if;
  foreach f in array array['public.chat_mis_avisos()', 'public.chat_poner_mis_avisos(jsonb)', 'public.chat_mis_preferencias(uuid,jsonb)', 'public.chat_a_quien_avisar(uuid)'] loop
    if not (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = f::regprocedure) then
      raise exception '450: % cambio de forma', f;
    end if;
    if has_function_privilege('anon', f, 'execute') then raise exception '450: anon puede ejecutar %', f; end if;
    if has_function_privilege('authenticated', f, 'execute') <> (f <> 'public.chat_a_quien_avisar(uuid)') then
      raise exception '450: permisos equivocados del navegador en %', f;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.chat_a_quien_avisar(uuid)', 'execute') then
    raise exception '450: el servidor no puede calcular a quien avisar';
  end if;
  select count(*) into n from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_avisos_de_persona';
  if n <> 0 then raise exception '450: la tabla nueva esta en supabase_realtime'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('450_chat_avisos_por_canal.sql', 'da9a9c9563093457c539f750e2e25bee7bc363118e46fffdc015ecc4ca8ef364') on conflict (name) do nothing;
