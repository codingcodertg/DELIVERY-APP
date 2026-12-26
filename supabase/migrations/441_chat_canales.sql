-- =====================================================================================================================
-- 441 — iFloor Chat: canales, directos de grupo, hilos y «leído hasta». ESCRITA, SIN APLICAR.
--
-- Con esta migración aplicada y los interruptores como nacen (chat_ajustes.activo = false, piloto vacío,
-- vista_admin = false) NADA cambia para nadie: el chat de la burbuja (184) sigue igual y nadie ve el nuevo.
-- Sin esta migración la aplicación también se comporta como hoy (las pantallas preguntan por chat_mi_acceso() y,
-- si no existe, no enseñan nada).
--
-- Qué añade (todo ADITIVO; no cambia ni borra nada de lo que existe):
--   · Conversaciones (canal público, canal privado, directo, directo de grupo), miembros con «leído hasta», mensajes.
--   · Toda escritura pasa por funciones (RPC) que comprueban en la base quién es y qué puede; el navegador solo LEE.
--   · La lectura va por RLS: miembros, o canal público. Nadie lee un privado o un directo ajeno por ninguna consulta.
--   · Dentro de «Cambiar usuario» (D-243) el chat queda CERRADO en la base: no se lee, no se escribe, no se marca leído.
--   · Vista de administrador: funciones aparte que exigen el rol admin REAL de la base, dejan rastro, y no tocan
--     «leído hasta» ni avisos.
--   · Copia de los directos de la 184 (chat_messages), conservando id, autor, hora y lo leído. La 184 conserva sus
--     filas, políticas y permisos; lo único que recibe es un disparador «puente» de UNA fila por mensaje nuevo
--     (nada al marcar leído), que se quita en una migración posterior cuando la pantalla vieja ya no exista.
--   · Ensayo por personas: chat_ajustes.piloto (lista) antes de encenderlo para todos (chat_ajustes.activo).
--   · Tiempo real: NINGUNA tabla nueva entra en la publicación supabase_realtime. La señal va por Broadcast privado
--     (un tema por persona) y lleva solo ids; el texto siempre se lee con RLS.
--
-- Reglas del proyecto respetadas: no toca roles de conexión ni ajustes de la base; sin begin/commit propios; idempotente;
-- funciones con search_path vacío y coalesce(…, false). NO recrea ninguna función que ya exista: todas son nuevas
-- (public.chat_*). Lo único que toca de lo existente es un disparador nuevo sobre public.chat_messages.
--
-- Para deshacer (a mano, en una transacción propia): ver el final del fichero.
-- =====================================================================================================================

-- 0 · Ayudantes de sesión ---------------------------------------------------------------------------------------------

-- ¿La sesión es de la propia persona? Falso si nació de un enlace de un solo uso: así abre sesión «Cambiar usuario»
-- (D-243; src/lib/impersonation.ts, METODOS_DE_ENTRAR_COMO = magiclink, otp). Las personas entran con contraseña; en el
-- repo nadie más usa signInWithOtp/verifyOtp (comprobado 2026-12-26). «Olvidé mi contraseña» entra con método
-- «recovery», que NO se bloquea: es la propia persona.
-- La misma marca que ya usa el middleware (sesionDeEntrarComo). Ensayo previo: scripts/chat/ensayo-441.mjs.
create or replace function public.chat_sesion_propia()
  returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(
    (select auth.uid()) is not null
    -- Sin «amr» (o vacío) no se sabe cómo se abrió la sesión: ante la duda, cerrado.
    and jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
    and jsonb_array_length((select auth.jwt()) -> 'amr') > 0
    and not exists (
      select 1
        from jsonb_array_elements(case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
                                       then (select auth.jwt()) -> 'amr' else '[]'::jsonb end) e
       -- Una entrada que no diga su método cuenta igual que una de enlace: cerrado.
       where coalesce(e ->> 'method', case when jsonb_typeof(e) = 'string' then e #>> '{}' end, '') in ('', 'magiclink', 'otp')
    ), false);
$$;
revoke all on function public.chat_sesion_propia() from public, anon;
grant execute on function public.chat_sesion_propia() to authenticated;

-- 1 · Tablas ----------------------------------------------------------------------------------------------------------

create table if not exists public.chat_ajustes (
  id                   integer primary key default 1 check (id = 1),
  activo               boolean not null default false,        -- false = solo la lista «piloto» (vacía = nadie: todo como hoy); true = todos
  piloto               uuid[] not null default '{}',           -- personas del ensayo; la cambia un admin sin publicar nada
  vista_admin          boolean not null default false,         -- la vista de administrador (leer conversaciones ajenas) se enciende aparte
  mencion_masiva_roles text[] not null default array['admin','manager'],
  borrados_dias        integer not null default 90 check (borrados_dias between 0 and 3650),
  actualizado_en       timestamptz not null default now(),
  actualizado_por      uuid references public.profiles(id) on delete set null
);
insert into public.chat_ajustes (id) values (1) on conflict (id) do nothing;

create table if not exists public.chat_conversaciones (
  id             uuid primary key default gen_random_uuid(),
  tipo           text not null check (tipo in ('canal', 'directo', 'grupo')),
  privado        boolean not null default true,
  nombre         text,
  tema           text,
  descripcion    text,
  es_general     boolean not null default false,
  solo_admin_publica boolean not null default false,   -- canal de anuncios: solo el admin escribe
  clave          text,                                 -- directo y grupo: ids de sus miembros, ordenados y unidos por «:»
  creado_por     uuid references public.profiles(id) on delete set null,
  creado_en      timestamptz not null default now(),
  archivado_en   timestamptz,
  constraint chat_conv_nombre_de_canal check (
    (tipo = 'canal' and nombre is not null and nombre ~ '^[a-z0-9áéíóúüñ][a-z0-9áéíóúüñ_-]{0,79}$')
    or (tipo <> 'canal')),
  constraint chat_conv_directo_es_privado check (tipo = 'canal' or privado),
  constraint chat_conv_clave check ((tipo = 'canal') = (clave is null)),
  constraint chat_conv_textos check (char_length(coalesce(tema, '')) <= 250 and char_length(coalesce(descripcion, '')) <= 250)
);
create unique index if not exists chat_conv_nombre_unico on public.chat_conversaciones (nombre) where tipo = 'canal';
create unique index if not exists chat_conv_clave_unica  on public.chat_conversaciones (clave)  where clave is not null;
create unique index if not exists chat_conv_un_general   on public.chat_conversaciones (es_general) where es_general;

create table if not exists public.chat_miembros (
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  rol             text not null default 'miembro' check (rol in ('miembro', 'gestor')),
  unido_en        timestamptz not null default now(),
  agregado_por    uuid references public.profiles(id) on delete set null,
  -- «Leído hasta»: UNA fila por persona y conversación (no una marca por mensaje). Sin índice a propósito: su cambio
  -- es una actualización que no toca índices (HOT).
  leido_hasta     bigint not null default 0,
  avisos          text not null default 'predeterminado' check (avisos in ('predeterminado', 'todo', 'menciones', 'nada')),
  silenciado      boolean not null default false,
  destacado       boolean not null default false,
  seccion         text,
  oculto          boolean not null default false,
  primary key (conversacion_id, user_id)
) with (fillfactor = 80);
create index if not exists chat_miembros_por_persona on public.chat_miembros (user_id);

create table if not exists public.chat_mensajes (
  id              uuid primary key default gen_random_uuid(),
  seq             bigint generated always as identity,       -- orden único y puntero de «leído hasta»
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  autor_id        uuid references public.profiles(id) on delete set null,   -- si la cuenta se borra, el mensaje se queda
  autor_nombre    text not null,                                             -- foto del nombre al escribir (como Ayuda, 126)
  cuerpo          text not null,
  hilo_de         uuid references public.chat_mensajes(id),                  -- respuesta en hilo (un solo nivel)
  tambien_al_canal boolean not null default false,
  menciones       uuid[] not null default '{}',
  mencion_masiva  text check (mencion_masiva in ('canal', 'aqui', 'todos')),
  tipo            text not null default 'normal' check (tipo in ('normal', 'sistema', 'bot')),
  meta            jsonb not null default '{}'::jsonb,   -- citas de registros del hub: SOLO ids y tipo, nunca datos del registro
  creado_en       timestamptz not null default now(),
  editado_en      timestamptz,
  borrado_en      timestamptz,
  borrado_por     uuid references public.profiles(id) on delete set null,
  constraint chat_mensajes_cuerpo check (char_length(cuerpo) <= 10000),
  constraint chat_mensajes_hilo_no_si_mismo check (hilo_de is null or hilo_de <> id)
);
create unique index if not exists chat_mensajes_seq on public.chat_mensajes (seq);
-- La línea principal de una conversación (lo que cuenta como «no leído» del canal): sin las respuestas de hilo.
create index if not exists chat_mensajes_linea on public.chat_mensajes (conversacion_id, seq desc)
  where hilo_de is null or tambien_al_canal;
create index if not exists chat_mensajes_hilo on public.chat_mensajes (hilo_de, seq) where hilo_de is not null;
create index if not exists chat_mensajes_autor on public.chat_mensajes (autor_id, seq desc);
create index if not exists chat_mensajes_menciones on public.chat_mensajes using gin (menciones);

-- Versiones anteriores de un mensaje editado. Sin políticas de cliente: solo la vista de administrador.
create table if not exists public.chat_mensajes_versiones (
  mensaje_id uuid not null references public.chat_mensajes(id) on delete cascade,
  guardado_en timestamptz not null default now(),
  cuerpo     text not null,
  primary key (mensaje_id, guardado_en)
);

-- «He leído el aviso»: una fila por persona.
create table if not exists public.chat_aviso_aceptado (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  aceptado_en timestamptz not null default now()
);

-- Rastro de la vista de administrador: quién abrió qué conversación ajena, y qué día. Una fila por admin, conversación y día.
create table if not exists public.chat_lecturas_admin (
  admin_id        uuid not null references public.profiles(id) on delete cascade,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  dia             date not null default (now() at time zone 'America/Chicago')::date,
  primera_vez     timestamptz not null default now(),
  primary key (admin_id, conversacion_id, dia)
);

-- Registro de cambios de quién está dónde y de qué es privado: alta de canales, cambios de privacidad, archivo y nombre,
-- miembros añadidos y quitados, entradas y salidas, directos de grupo abiertos, y cada cambio de los ajustes (lista del
-- ensayo, interruptor general, vista de administrador). Solo se AÑADE; ninguna función lo cambia ni lo borra. Sin llaves
-- foráneas a propósito: el renglón sobrevive a que se quite al miembro, a que se borre la conversación o la cuenta.
-- Sin lectura de cliente en esta parte: se consulta por SQL (la pantalla del registro es de una fase posterior).
create table if not exists public.chat_registro (
  id              bigint generated always as identity primary key,
  cuando          timestamptz not null default now(),
  actor_id        uuid,
  conversacion_id uuid,
  accion          text not null,
  detalle         jsonb not null default '{}'::jsonb
);
create index if not exists chat_registro_por_conversacion on public.chat_registro (conversacion_id, id desc);

-- Mensajes del chat de siempre (184) que el puente NO pasó al chat nuevo porque la sesión que los escribió no habría
-- podido escribir aquí (dentro de «Cambiar usuario», o una cuenta dada de baja). La copia tampoco los trae después.
create table if not exists public.chat_puente_omitidos (
  id      uuid primary key,
  cuando  timestamptz not null default now(),
  motivo  text not null
);

-- 2 · Permisos de tabla: el navegador solo LEE; escribir es por función ---------------------------------------------

alter table public.chat_ajustes            enable row level security;
alter table public.chat_conversaciones     enable row level security;
alter table public.chat_miembros           enable row level security;
alter table public.chat_mensajes           enable row level security;
alter table public.chat_mensajes_versiones enable row level security;
alter table public.chat_aviso_aceptado     enable row level security;
alter table public.chat_lecturas_admin     enable row level security;
alter table public.chat_registro           enable row level security;
alter table public.chat_puente_omitidos    enable row level security;

revoke all on public.chat_ajustes, public.chat_conversaciones, public.chat_miembros, public.chat_mensajes,
              public.chat_mensajes_versiones, public.chat_aviso_aceptado, public.chat_lecturas_admin,
              public.chat_registro, public.chat_puente_omitidos
  from public, anon, authenticated;
revoke all on sequence public.chat_mensajes_seq_seq, public.chat_registro_id_seq from public, anon, authenticated;
grant select on public.chat_ajustes, public.chat_conversaciones, public.chat_mensajes,
                public.chat_aviso_aceptado to authenticated;
-- De chat_miembros se ve QUIÉN está en una conversación, no sus cosas personales: hasta dónde leyó, si la silenció,
-- en qué sección la tiene o si la ocultó. Lo propio llega por chat_resumen().
grant select (conversacion_id, user_id, rol, unido_en) on public.chat_miembros to authenticated;
-- chat_mensajes_versiones, chat_lecturas_admin, chat_registro y chat_puente_omitidos: ni SELECT (y sin políticas).

-- 3 · Funciones que deciden quién lee ---------------------------------------------------------------------------------

-- ¿Esta persona puede usar el chat? Sigue en la empresa (left_at vacío) y el chat está encendido para ella.
-- Se usa para quien llama Y para decidir a quién se le manda señal o aviso (una persona dada de baja no recibe nada).
create or replace function public.chat_puede_usar(p_uid uuid)
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(exists (
    select 1 from public.profiles p cross join public.chat_ajustes a
     where p.id = p_uid and p.left_at is null and a.id = 1
       and (a.activo or p_uid = any(a.piloto))), false);
$$;
revoke all on function public.chat_puede_usar(uuid) from public, anon, authenticated;

-- SECURITY DEFINER para no consultarse a sí misma desde la política de chat_miembros.
create or replace function public.chat_es_miembro(p_conv uuid)
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(exists (
    select 1 from public.chat_miembros m where m.conversacion_id = p_conv and m.user_id = (select auth.uid())) and public.chat_sesion_propia(), false);
$$;

-- ¿Quien llama es un admin de verdad? Rol admin en la base, cuenta activa y sesión propia (no «Cambiar usuario»).
-- La usan la política de chat_ajustes y todas las funciones chat_admin_*.
create or replace function public.chat_admin_real()
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.chat_sesion_propia() and exists (
    select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.left_at is null), false);
$$;
revoke all on function public.chat_admin_real() from public, anon;
grant execute on function public.chat_admin_real() to authenticated;

-- Las conversaciones que quien llama puede LEER: las suyas y los canales públicos. Vacío si la sesión no es propia,
-- si la persona está de baja o si el chat no está encendido para ella. Las políticas la usan como
-- «conversacion_id in (select chat_legibles())»: se calcula una vez por consulta, no una vez por fila.
create or replace function public.chat_legibles()
  returns setof uuid language sql stable security definer set search_path = '' as $$
  select c.id
    from public.chat_conversaciones c
   where public.chat_sesion_propia()
     and public.chat_puede_usar((select auth.uid()))
     and ((c.tipo = 'canal' and not c.privado)
          or exists (select 1 from public.chat_miembros m where m.conversacion_id = c.id and m.user_id = (select auth.uid())));
$$;
revoke all on function public.chat_es_miembro(uuid), public.chat_legibles() from public, anon;
grant execute on function public.chat_es_miembro(uuid), public.chat_legibles() to authenticated;

-- 4 · Políticas (literales). Solo SELECT: no hay INSERT/UPDATE/DELETE de cliente en ninguna tabla. -------------------

-- Los ajustes (incluida la lista del ensayo) solo los lee un admin. Los demás preguntan por chat_mi_acceso().
drop policy if exists chat_ajustes_lee on public.chat_ajustes;
create policy chat_ajustes_lee on public.chat_ajustes for select to authenticated using ((select public.chat_admin_real()));

drop policy if exists chat_conversaciones_lee on public.chat_conversaciones;
create policy chat_conversaciones_lee on public.chat_conversaciones for select to authenticated
  using (id in (select public.chat_legibles()));

drop policy if exists chat_miembros_lee on public.chat_miembros;
create policy chat_miembros_lee on public.chat_miembros for select to authenticated
  using (conversacion_id in (select public.chat_legibles()));

-- Un mensaje borrado deja de leerse (su texto solo lo ve la vista de administrador mientras dure la retención).
drop policy if exists chat_mensajes_lee on public.chat_mensajes;
create policy chat_mensajes_lee on public.chat_mensajes for select to authenticated
  using (borrado_en is null and conversacion_id in (select public.chat_legibles()));

drop policy if exists chat_aviso_aceptado_lee on public.chat_aviso_aceptado;
create policy chat_aviso_aceptado_lee on public.chat_aviso_aceptado for select to authenticated
  using (user_id = (select auth.uid()) and (select public.chat_sesion_propia()));

-- 5 · Tiempo real: un tema privado por persona, solo para ESCUCHAR. Lo que viaja son ids, nunca texto. ---------------
-- (RLS ya viene activada en realtime.messages; no se toca. Sin política de INSERT: el navegador no puede emitir.)
drop policy if exists "chat: cada quien escucha su tema" on realtime.messages;
create policy "chat: cada quien escucha su tema" on realtime.messages for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select realtime.topic()) = 'chat:u:' || (select auth.uid())::text
    and (select public.chat_sesion_propia())
  );

-- 6 · Escrituras: funciones SECURITY DEFINER con todas las comprobaciones dentro ------------------------------------

-- Lo común a toda escritura: sesión propia, persona activa y chat encendido para ella (todos, o la lista del ensayo).
create or replace function public.chat_exige_escritor()
  returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'chat: sin sesion' using errcode = '42501'; end if;
  if not public.chat_sesion_propia() then raise exception 'chat: no disponible dentro de la sesion de otra persona' using errcode = '42501'; end if;
  if not public.chat_puede_usar(v_uid) then raise exception 'chat: no disponible para esta cuenta' using errcode = '42501'; end if;
  return v_uid;
end $$;
revoke all on function public.chat_exige_escritor() from public, anon, authenticated;

-- Publicar o cambiar lo que otros ven pide haber aceptado el aviso de la empresa. (Leer, marcar leído, las preferencias
-- propias, salir y borrar lo propio no lo piden: no publican nada.)
create or replace function public.chat_exige_aviso(p_uid uuid)
  returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.chat_aviso_aceptado a where a.user_id = p_uid) then
    raise exception 'chat: falta aceptar el aviso' using errcode = '42501';
  end if;
end $$;
revoke all on function public.chat_exige_aviso(uuid) from public, anon, authenticated;

-- Un renglón en el registro. Interna: solo la llaman las funciones de abajo.
create or replace function public.chat_apunta(p_actor uuid, p_conv uuid, p_accion text, p_detalle jsonb default '{}'::jsonb)
  returns void language sql security definer set search_path = '' as $$
  insert into public.chat_registro (actor_id, conversacion_id, accion, detalle) values (p_actor, p_conv, p_accion, coalesce(p_detalle, '{}'::jsonb));
$$;
revoke all on function public.chat_apunta(uuid, uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.chat_aceptar_aviso()
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  insert into public.chat_aviso_aceptado (user_id) values (v_uid) on conflict (user_id) do nothing;
  -- Quien entró a la empresa después de la migración todavía no está en el canal general: entra aquí.
  insert into public.chat_miembros (conversacion_id, user_id)
    select c.id, v_uid from public.chat_conversaciones c where c.es_general on conflict do nothing;
end $$;

-- Lo que la pantalla necesita saber antes de pintar nada, en una llamada: ¿puedo usar el chat nuevo?, ¿ya acepté el
-- aviso?, ¿está encendido para todos? (de eso depende si la burbuja enseña el chat de siempre o el nuevo).
create or replace function public.chat_mi_acceso()
  returns table (puedo boolean, aviso_aceptado boolean, para_todos boolean, soy_admin boolean, vista_admin boolean)
  language sql stable security definer set search_path = '' as $$
  select public.chat_sesion_propia() and public.chat_puede_usar((select auth.uid())),
         public.chat_sesion_propia() and exists (select 1 from public.chat_aviso_aceptado x where x.user_id = (select auth.uid())),
         coalesce((select a.activo from public.chat_ajustes a where a.id = 1), false),
         public.chat_admin_real(),
         public.chat_admin_real() and public.chat_puede_usar((select auth.uid()))
           and coalesce((select a.vista_admin from public.chat_ajustes a where a.id = 1), false);
$$;
revoke all on function public.chat_mi_acceso() from public, anon;
grant execute on function public.chat_mi_acceso() to authenticated;

-- Abrir (o recuperar) un directo o un directo de grupo. p_otros: de 1 a 8 personas, sin contarme (9 en total).
create or replace function public.chat_abrir_directo(p_otros uuid[])
  returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := public.chat_exige_escritor();
  v_todos uuid[];
  v_clave text;
  v_conv  uuid;
begin
  perform public.chat_exige_aviso(v_uid);
  select array_agg(distinct x order by x) into v_todos from unnest(coalesce(p_otros, '{}') || v_uid) x where x is not null;
  if coalesce(array_length(v_todos, 1), 0) < 2 or array_length(v_todos, 1) > 9 then
    raise exception 'chat: un directo es de 2 a 9 personas' using errcode = '22023';
  end if;
  -- Todas tienen que poder usar el chat nuevo (siguen en la empresa y, durante el ensayo, están en la lista):
  -- un directo con alguien que no lo vería sería un mensaje perdido.
  if exists (select 1 from unnest(v_todos) x where not public.chat_puede_usar(x)) then
    raise exception 'chat: alguna persona no existe, ya no esta o todavia no usa el chat nuevo' using errcode = '22023';
  end if;
  v_clave := array_to_string(v_todos, ':');
  select id into v_conv from public.chat_conversaciones where clave = v_clave;
  if v_conv is null then
    insert into public.chat_conversaciones (tipo, privado, clave, creado_por)
      values (case when array_length(v_todos, 1) = 2 then 'directo' else 'grupo' end, true, v_clave, v_uid)
      on conflict (clave) where clave is not null do nothing
      returning id into v_conv;
    if v_conv is null then select id into v_conv from public.chat_conversaciones where clave = v_clave; end if;
    insert into public.chat_miembros (conversacion_id, user_id, agregado_por)
      select v_conv, x, v_uid from unnest(v_todos) x on conflict do nothing;
    perform public.chat_apunta(v_uid, v_conv, 'abrir_directo', jsonb_build_object('personas', to_jsonb(v_todos)));
  else
    update public.chat_miembros set oculto = false where conversacion_id = v_conv and user_id = v_uid and oculto;
  end if;
  return v_conv;
end $$;

-- Crear un canal: SOLO el admin (decisión del dueño, 2026-12-26).
create or replace function public.chat_crear_canal(p_nombre text, p_privado boolean, p_descripcion text default null, p_miembros uuid[] default '{}')
  returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_conv uuid;
begin
  perform public.chat_exige_aviso(v_uid);
  if not public.is_admin() then raise exception 'chat: solo el admin crea canales' using errcode = '42501'; end if;
  insert into public.chat_conversaciones (tipo, privado, nombre, descripcion, creado_por)
    values ('canal', coalesce(p_privado, false), lower(btrim(p_nombre)), nullif(btrim(coalesce(p_descripcion, '')), ''), v_uid)
    returning id into v_conv;
  insert into public.chat_miembros (conversacion_id, user_id, rol, agregado_por) values (v_conv, v_uid, 'gestor', v_uid);
  insert into public.chat_miembros (conversacion_id, user_id, agregado_por)
    select v_conv, p.id, v_uid from public.profiles p
     where p.id = any(coalesce(p_miembros, '{}')) and p.left_at is null and p.id <> v_uid
    on conflict do nothing;
  perform public.chat_apunta(v_uid, v_conv, 'crear_canal', jsonb_build_object('privado', coalesce(p_privado, false),
    'miembros', (select coalesce(jsonb_agg(mm.user_id order by mm.user_id), '[]'::jsonb) from public.chat_miembros mm where mm.conversacion_id = v_conv)));
  return v_conv;
end $$;

-- Cambiar un canal (nombre, tema, descripción, privado, anuncios, archivar): solo el admin.
create or replace function public.chat_editar_canal(p_conv uuid, p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_general boolean; v_privado boolean; v_ajeno boolean := false;
        v_antes public.chat_conversaciones%rowtype;
begin
  perform public.chat_exige_aviso(v_uid);
  if not public.is_admin() then raise exception 'chat: solo el admin cambia canales' using errcode = '42501'; end if;
  select * into v_antes from public.chat_conversaciones where id = p_conv and tipo = 'canal' for update;
  if not found then raise exception 'chat: canal no encontrado' using errcode = '22023'; end if;
  v_general := v_antes.es_general; v_privado := v_antes.privado;
  -- Ser admin NO abre un canal privado ajeno. Un admin que no es miembro solo lo toca si la vista de administrador
  -- está encendida y es para él (el mismo interruptor que le deja leerlo), y queda apuntado: en el rastro de lecturas
  -- y, más abajo, en el registro, con la marca «admin_no_miembro».
  if v_privado and not public.chat_es_miembro(p_conv) then
    perform public.chat_exige_vista_admin();
    v_ajeno := true;
    insert into public.chat_lecturas_admin (admin_id, conversacion_id) values (v_uid, p_conv) on conflict do nothing;
  end if;
  if v_general and ((p_cambios ? 'privado' and (p_cambios ->> 'privado')::boolean) or (p_cambios ? 'archivado' and (p_cambios ->> 'archivado')::boolean)) then
    raise exception 'chat: el canal general no se archiva ni se hace privado' using errcode = '22023';
  end if;
  update public.chat_conversaciones c set
    nombre      = case when p_cambios ? 'nombre' then lower(btrim(p_cambios ->> 'nombre')) else c.nombre end,
    tema        = case when p_cambios ? 'tema' then nullif(btrim(p_cambios ->> 'tema'), '') else c.tema end,
    descripcion = case when p_cambios ? 'descripcion' then nullif(btrim(p_cambios ->> 'descripcion'), '') else c.descripcion end,
    privado     = case when p_cambios ? 'privado' then (p_cambios ->> 'privado')::boolean else c.privado end,
    solo_admin_publica = case when p_cambios ? 'solo_admin_publica' then (p_cambios ->> 'solo_admin_publica')::boolean else c.solo_admin_publica end,
    archivado_en = case when p_cambios ? 'archivado' then (case when (p_cambios ->> 'archivado')::boolean then coalesce(c.archivado_en, now()) else null end) else c.archivado_en end
  where c.id = p_conv;
  -- Al registro van los campos que deciden quién lee y quién escribe, con lo que había antes. El tema y la
  -- descripción son texto libre: solo se apunta que cambiaron.
  perform public.chat_apunta(v_uid, p_conv, 'editar_canal', jsonb_build_object(
    'admin_no_miembro', v_ajeno,
    'antes', jsonb_build_object('nombre', v_antes.nombre, 'privado', v_antes.privado, 'archivado', v_antes.archivado_en is not null,
                                'solo_admin_publica', v_antes.solo_admin_publica),
    'cambios', jsonb_strip_nulls(jsonb_build_object('nombre', p_cambios -> 'nombre', 'privado', p_cambios -> 'privado',
                                'archivado', p_cambios -> 'archivado', 'solo_admin_publica', p_cambios -> 'solo_admin_publica',
                                'tema', case when p_cambios ? 'tema' then true end,
                                'descripcion', case when p_cambios ? 'descripcion' then true end))));
end $$;

-- Añadir o quitar miembros de un canal: el admin. (Unirse y salir de un público: chat_unirse / chat_salir.)
create or replace function public.chat_miembros_de_canal(p_conv uuid, p_agregar uuid[] default '{}', p_quitar uuid[] default '{}')
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_general boolean; v_privado boolean; v_ajeno boolean := false;
        v_puestos uuid[] := '{}'; v_quitados uuid[] := '{}';
begin
  perform public.chat_exige_aviso(v_uid);
  if not public.is_admin() then raise exception 'chat: solo el admin cambia los miembros' using errcode = '42501'; end if;
  select es_general, privado into v_general, v_privado from public.chat_conversaciones where id = p_conv and tipo = 'canal';
  if not found then raise exception 'chat: canal no encontrado' using errcode = '22023'; end if;
  -- Ser admin NO abre un canal privado ajeno. Un admin que no es miembro solo lo toca si la vista de administrador
  -- está encendida y es para él (el mismo interruptor que le deja leerlo), y queda apuntado: en el rastro de lecturas
  -- y, más abajo, en el registro, con la marca «admin_no_miembro».
  if v_privado and not public.chat_es_miembro(p_conv) then
    perform public.chat_exige_vista_admin();
    v_ajeno := true;
    insert into public.chat_lecturas_admin (admin_id, conversacion_id) values (v_uid, p_conv) on conflict do nothing;
  end if;
  with puestos as (
    insert into public.chat_miembros (conversacion_id, user_id, agregado_por)
      select p_conv, p.id, v_uid from public.profiles p where p.id = any(coalesce(p_agregar, '{}')) and p.left_at is null
      on conflict do nothing
      returning user_id)
  select coalesce(array_agg(user_id), '{}') into v_puestos from puestos;
  if not v_general then
    with quitados as (
      delete from public.chat_miembros where conversacion_id = p_conv and user_id = any(coalesce(p_quitar, '{}'))
      returning user_id)
    select coalesce(array_agg(user_id), '{}') into v_quitados from quitados;
  end if;
  if cardinality(v_puestos) > 0 or cardinality(v_quitados) > 0 or v_ajeno then
    perform public.chat_apunta(v_uid, p_conv, 'miembros', jsonb_build_object('admin_no_miembro', v_ajeno,
      'privado', v_privado, 'puestos', to_jsonb(v_puestos), 'quitados', to_jsonb(v_quitados)));
  end if;
end $$;

create or replace function public.chat_unirse(p_conv uuid)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  perform public.chat_exige_aviso(v_uid);
  -- «for share»: si en ese instante un admin lo está haciendo privado, se espera a ver cómo queda.
  if not exists (select 1 from public.chat_conversaciones c where c.id = p_conv and c.tipo = 'canal' and not c.privado and c.archivado_en is null for share) then
    raise exception 'chat: solo se puede entrar a un canal publico abierto' using errcode = '42501';
  end if;
  insert into public.chat_miembros (conversacion_id, user_id, agregado_por) values (p_conv, v_uid, v_uid) on conflict do nothing;
  if found then perform public.chat_apunta(v_uid, p_conv, 'unirse'); end if;
end $$;

create or replace function public.chat_salir(p_conv uuid)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  if exists (select 1 from public.chat_conversaciones c where c.id = p_conv and (c.es_general or c.tipo <> 'canal')) and public.chat_es_miembro(p_conv) then
    raise exception 'chat: de aqui no se sale' using errcode = '22023';
  end if;
  delete from public.chat_miembros where conversacion_id = p_conv and user_id = v_uid;
  if found then perform public.chat_apunta(v_uid, p_conv, 'salir'); end if;
end $$;

-- Archivos de un mensaje. En la fase 1 no hay: se rechaza. La fase 2 cambia SOLO esta función (no chat_enviar).
create or replace function public.chat_adjuntar_interno(p_mensaje uuid, p_conv uuid, p_uid uuid, p_adjuntos jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_array_length(coalesce(p_adjuntos, '[]'::jsonb)) > 0 then
    raise exception 'chat: los archivos llegan en la siguiente fase' using errcode = '0A000';
  end if;
end $$;
revoke all on function public.chat_adjuntar_interno(uuid, uuid, uuid, jsonb) from public, anon, authenticated;

-- Mandar un mensaje. p_id lo pone el navegador: reintentar el mismo envío no duplica.
-- Devuelve a quién hay que mandar la señal (todos los miembros) y a quién hay que avisar al teléfono.
create or replace function public.chat_enviar(
  p_conv uuid, p_cuerpo text, p_id uuid default null, p_hilo_de uuid default null, p_tambien_al_canal boolean default false,
  p_menciones uuid[] default '{}', p_mencion_masiva text default null, p_meta jsonb default '{}'::jsonb,
  p_adjuntos jsonb default '[]'::jsonb)
  returns table (mensaje_id uuid, mensaje_seq bigint, enviado_en timestamptz, senal uuid[])
  language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := public.chat_exige_escritor();
  v_c      public.chat_conversaciones%rowtype;
  v_cuerpo text := btrim(replace(coalesce(p_cuerpo, ''), E'\r\n', E'\n'));
  v_id     uuid := coalesce(p_id, gen_random_uuid());
  v_nombre text;
  v_rol    text;
  v_menc   uuid[];
  v_m      public.chat_mensajes%rowtype;
begin
  perform public.chat_exige_aviso(v_uid);
  select * into v_c from public.chat_conversaciones c where c.id = p_conv;
  if not found or not public.chat_es_miembro(p_conv) then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  if v_c.archivado_en is not null then raise exception 'chat: conversacion archivada' using errcode = '22023'; end if;
  -- Un envío a la vez por conversación: así el orden de «seq» dentro de una conversación es el orden en que se
  -- confirman, y nadie marca leído un número mayor antes de que exista el menor. Se suelta al terminar la transacción.
  perform pg_advisory_xact_lock(hashtextextended('chat:' || p_conv::text, 0));
  select p.full_name, p.role into v_nombre, v_rol from public.profiles p where p.id = v_uid;
  -- Canal de anuncios: quien no es admin solo responde en hilo, y sin mandarlo «también al canal».
  if v_c.solo_admin_publica and coalesce(v_rol, '') <> 'admin' and (p_hilo_de is null or coalesce(p_tambien_al_canal, false)) then
    raise exception 'chat: aqui solo escribe el admin' using errcode = '42501';
  end if;
  -- Directo en el que nadie más puede leer (la otra persona está de baja, o fuera del ensayo): no se envía al vacío.
  if v_c.tipo <> 'canal' and not exists (
       select 1 from public.chat_miembros mm where mm.conversacion_id = p_conv and mm.user_id <> v_uid and public.chat_puede_usar(mm.user_id))
     and (select count(*) from public.chat_miembros mm where mm.conversacion_id = p_conv) > 1 then
    raise exception 'chat: esta persona ya no esta o todavia no usa el chat nuevo' using errcode = '22023';
  end if;
  -- Vacío solo si lleva archivos.
  if (char_length(v_cuerpo) < 1 and jsonb_array_length(coalesce(p_adjuntos, '[]'::jsonb)) = 0) or char_length(v_cuerpo) > 10000 then
    raise exception 'chat: mensaje vacio o demasiado largo' using errcode = '22023';
  end if;
  -- Tope: 60 mensajes por minuto y persona, contado sobre la propia tabla (sin escribir en rate_limits).
  if (select count(*) from (select m.creado_en from public.chat_mensajes m where m.autor_id = v_uid order by m.seq desc limit 60) u
       where u.creado_en > now() - interval '1 minute') >= 60 then
    raise exception 'chat: demasiados mensajes seguidos' using errcode = '54000';
  end if;
  if p_hilo_de is not null and not exists (
       select 1 from public.chat_mensajes r where r.id = p_hilo_de and r.conversacion_id = p_conv and r.hilo_de is null) then
    raise exception 'chat: el hilo no es de esta conversacion' using errcode = '22023';
  end if;
  if p_mencion_masiva is not null and not exists (
       select 1 from public.chat_ajustes a where a.id = 1 and coalesce(v_rol, '') = any(a.mencion_masiva_roles)) then
    raise exception 'chat: no puedes avisar a todo el canal' using errcode = '42501';
  end if;
  if p_mencion_masiva is not null and v_c.es_general and coalesce(v_rol, '') <> 'admin' then
    raise exception 'chat: en el canal general solo el admin avisa a todos' using errcode = '42501';
  end if;
  -- Solo se guardan menciones de MIEMBROS (en un privado, mencionar a quien no está no le avisa ni le enseña nada).
  select coalesce(array_agg(distinct m.user_id), '{}') into v_menc
    from public.chat_miembros m where m.conversacion_id = p_conv and m.user_id = any(coalesce(p_menciones, '{}')) and m.user_id <> v_uid;

  -- «meta» viene del navegador: objeto pequeño y sin la marca «origen», que es de la copia de la 184.
  if jsonb_typeof(coalesce(p_meta, '{}'::jsonb)) <> 'object' or pg_column_size(coalesce(p_meta, '{}'::jsonb)) > 2000 then
    raise exception 'chat: datos adjuntos al mensaje no validos' using errcode = '22023';
  end if;
  insert into public.chat_mensajes (id, conversacion_id, autor_id, autor_nombre, cuerpo, hilo_de, tambien_al_canal, menciones, mencion_masiva, meta)
    values (v_id, p_conv, v_uid, coalesce(nullif(btrim(v_nombre), ''), '?'), v_cuerpo, p_hilo_de,
            coalesce(p_tambien_al_canal, false) and p_hilo_de is not null, v_menc,
            case when p_hilo_de is null then p_mencion_masiva end, coalesce(p_meta, '{}'::jsonb) - 'origen')
    on conflict (id) do nothing
    returning * into v_m;
  if v_m.id is null then   -- reintento: ya estaba
    select * into v_m from public.chat_mensajes x where x.id = v_id and x.autor_id = v_uid;
    if v_m.id is null then raise exception 'chat: id repetido' using errcode = '23505'; end if;
    return query select v_m.id, v_m.seq, v_m.creado_en, '{}'::uuid[];
    return;
  end if;
  -- Archivos: en esta fase la función de abajo los rechaza; la fase 2 la sustituye por la de verdad.
  perform public.chat_adjuntar_interno(v_m.id, p_conv, v_uid, coalesce(p_adjuntos, '[]'::jsonb));
  -- Un directo cerrado vuelve a la barra de quien lo tenía oculto (escritura solo si hacía falta).
  update public.chat_miembros mm set oculto = false where mm.conversacion_id = p_conv and mm.oculto;

  return query
    select v_m.id, v_m.seq, v_m.creado_en,
      (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
        where mm.conversacion_id = p_conv and public.chat_puede_usar(mm.user_id));
end $$;

-- A quién se avisa al teléfono por un mensaje. SOLO el servidor (service_role): la lista delata quién silenció.
create or replace function public.chat_a_quien_avisar(p_mensaje uuid)
  returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(mm.user_id), '{}')
    from public.chat_mensajes m
    join public.chat_conversaciones c on c.id = m.conversacion_id
    join public.chat_miembros mm on mm.conversacion_id = m.conversacion_id
   where m.id = p_mensaje and m.borrado_en is null
     and mm.user_id is distinct from m.autor_id and mm.avisos <> 'nada' and not mm.silenciado
     and public.chat_puede_usar(mm.user_id)
     and (mm.user_id = any(m.menciones)
          or m.mencion_masiva is not null
          or (m.hilo_de is null and (c.tipo in ('directo', 'grupo') and mm.avisos in ('predeterminado', 'todo')
                                     or c.tipo = 'canal' and mm.avisos = 'todo'))
          or (m.hilo_de is not null and exists (
                select 1 from public.chat_mensajes h where (h.id = m.hilo_de or h.hilo_de = m.hilo_de) and h.autor_id = mm.user_id)));
$$;
revoke all on function public.chat_a_quien_avisar(uuid) from public, anon, authenticated;
grant execute on function public.chat_a_quien_avisar(uuid) to service_role;

-- Editar: solo el autor, y con LAS MISMAS PUERTAS que enviar, porque editar es publicar un texto nuevo: aviso aceptado,
-- miembro, conversación sin archivar y, en un canal de anuncios, solo quien hoy puede publicar allí.
-- La versión anterior se guarda para la vista de administrador.
create or replace function public.chat_editar(p_id uuid, p_cuerpo text, p_menciones uuid[] default null)
  returns uuid[] language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_m public.chat_mensajes%rowtype; v_cuerpo text := btrim(replace(coalesce(p_cuerpo, ''), E'\r\n', E'\n'));
        v_c public.chat_conversaciones%rowtype;
begin
  perform public.chat_exige_aviso(v_uid);
  select * into v_m from public.chat_mensajes m where m.id = p_id for update;
  if not found or v_m.autor_id is distinct from v_uid or v_m.borrado_en is not null or v_m.tipo <> 'normal' then
    raise exception 'chat: solo el autor edita su mensaje' using errcode = '42501';
  end if;
  if not public.chat_es_miembro(v_m.conversacion_id) then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  select * into v_c from public.chat_conversaciones c where c.id = v_m.conversacion_id;
  if v_c.archivado_en is not null then raise exception 'chat: conversacion archivada' using errcode = '22023'; end if;
  if v_c.solo_admin_publica and not public.is_admin() and (v_m.hilo_de is null or v_m.tambien_al_canal) then
    raise exception 'chat: aqui solo escribe el admin' using errcode = '42501';
  end if;
  if char_length(v_cuerpo) < 1 or char_length(v_cuerpo) > 10000 then raise exception 'chat: mensaje vacio o demasiado largo' using errcode = '22023'; end if;
  if v_cuerpo = v_m.cuerpo then return '{}'; end if;
  insert into public.chat_mensajes_versiones (mensaje_id, cuerpo) values (p_id, v_m.cuerpo) on conflict do nothing;
  update public.chat_mensajes m set cuerpo = v_cuerpo, editado_en = now(),
         menciones = case when p_menciones is null then m.menciones else coalesce((
           select array_agg(distinct mm.user_id) from public.chat_miembros mm
            where mm.conversacion_id = m.conversacion_id and mm.user_id = any(p_menciones) and mm.user_id <> v_uid), '{}') end
   where m.id = p_id;
  return (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
           where mm.conversacion_id = v_m.conversacion_id and public.chat_puede_usar(mm.user_id));
end $$;

-- Borrar (y «deshacer envío», que es esta misma función): el autor, o el admin si es miembro de esa conversación. No se
-- borra la fila: deja de leerse (política).
-- DECIDIDO: en una conversación ARCHIVADA no se borra nada, tampoco lo propio y tampoco el admin. Un archivo es un
-- registro que ya no se mueve; si se pudiera borrar, cualquiera podría quitar sus mensajes después de los hechos sin
-- que se note. Quien de verdad lo necesite pide a un admin que la desarchive, y eso queda en el registro.
-- En un canal de anuncios, quien ya no puede publicar SÍ puede borrar lo suyo: borrar no publica nada, y el texto sigue
-- en la vista de administrador mientras dure la retención.
-- No pide el aviso aceptado: quitar lo propio no publica nada.
create or replace function public.chat_borrar(p_id uuid)
  returns uuid[] language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_m public.chat_mensajes%rowtype;
begin
  select * into v_m from public.chat_mensajes m where m.id = p_id for update;
  -- Quien no es miembro recibe lo mismo que si el mensaje no existiera.
  if not found or v_m.borrado_en is not null or not public.chat_es_miembro(v_m.conversacion_id) then return '{}'; end if;
  if not (v_m.autor_id is not distinct from v_uid or public.is_admin()) then
    raise exception 'chat: no puedes borrar este mensaje' using errcode = '42501';
  end if;
  if exists (select 1 from public.chat_conversaciones c where c.id = v_m.conversacion_id and c.archivado_en is not null) then
    raise exception 'chat: conversacion archivada' using errcode = '22023';
  end if;
  update public.chat_mensajes set borrado_en = now(), borrado_por = v_uid where id = p_id;
  return (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
           where mm.conversacion_id = v_m.conversacion_id and public.chat_puede_usar(mm.user_id));
end $$;

-- «Leído hasta»: solo avanza la fila PROPIA, y solo si de verdad avanza (no escribe si no hay nada nuevo).
create or replace function public.chat_marcar_leido(p_conv uuid, p_hasta bigint)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_tope bigint;
begin
  select coalesce(max(m.seq), 0) into v_tope from public.chat_mensajes m where m.conversacion_id = p_conv;
  update public.chat_miembros mm set leido_hasta = least(greatest(p_hasta, 0), v_tope)
   where mm.conversacion_id = p_conv and mm.user_id = v_uid and mm.leido_hasta < least(greatest(p_hasta, 0), v_tope);
end $$;

-- «Marcar como no leído desde aquí»: retrocede el puntero propio.
create or replace function public.chat_marcar_no_leido(p_conv uuid, p_desde bigint)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  update public.chat_miembros mm set leido_hasta = greatest(p_desde - 1, 0)
   where mm.conversacion_id = p_conv and mm.user_id = v_uid and mm.leido_hasta >= p_desde;
end $$;

-- Preferencias propias de una conversación (avisos, silenciar, destacar, sección, ocultar).
create or replace function public.chat_mis_preferencias(p_conv uuid, p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  update public.chat_miembros mm set
    avisos     = case when p_cambios ? 'avisos' then p_cambios ->> 'avisos' else mm.avisos end,
    silenciado = case when p_cambios ? 'silenciado' then (p_cambios ->> 'silenciado')::boolean else mm.silenciado end,
    destacado  = case when p_cambios ? 'destacado' then (p_cambios ->> 'destacado')::boolean else mm.destacado end,
    seccion    = case when p_cambios ? 'seccion' then left(nullif(btrim(p_cambios ->> 'seccion'), ''), 60) else mm.seccion end,
    oculto     = case when p_cambios ? 'oculto' then (p_cambios ->> 'oculto')::boolean else mm.oculto end
  where mm.conversacion_id = p_conv and mm.user_id = v_uid;
end $$;

-- 7 · Lecturas de conjunto: SECURITY INVOKER (pasan por las políticas de arriba; no pueden enseñar de más) -----------

-- La barra lateral y los contadores: una sola llamada al cargar y al volver a la pestaña.
-- SECURITY DEFINER porque lee las columnas personales de chat_miembros; por eso lleva las comprobaciones DENTRO:
-- solo MIS filas de miembro, sesión propia, chat encendido para mí, y nunca cuenta mensajes borrados.
create or replace function public.chat_resumen()
  returns table (conversacion_id uuid, tipo text, privado boolean, nombre text, tema text, es_general boolean, archivado boolean,
                 miembros uuid[], avisos text, silenciado boolean, destacado boolean, seccion text, oculto boolean,
                 leido_hasta bigint, ultimo_seq bigint, ultimo_en timestamptz, sin_leer integer, menciones integer)
  language sql stable security definer set search_path = '' as $$
  select c.id, c.tipo, c.privado, c.nombre, c.tema, c.es_general, c.archivado_en is not null,
         case when c.tipo = 'canal' then null
              else (select array_agg(x.user_id order by x.user_id) from public.chat_miembros x where x.conversacion_id = c.id) end,
         mm.avisos, mm.silenciado, mm.destacado, mm.seccion, mm.oculto, mm.leido_hasta,
         u.seq, u.creado_en,
         (select count(*)::int from public.chat_mensajes m
           where m.conversacion_id = c.id and m.seq > mm.leido_hasta and (m.hilo_de is null or m.tambien_al_canal)
             and m.borrado_en is null and m.autor_id is distinct from mm.user_id),
         (select count(*)::int from public.chat_mensajes m
           where m.conversacion_id = c.id and m.seq > mm.leido_hasta and m.borrado_en is null
             and m.autor_id is distinct from mm.user_id
             and (mm.user_id = any(m.menciones) or m.mencion_masiva is not null))
    from public.chat_miembros mm
    join public.chat_conversaciones c on c.id = mm.conversacion_id
    left join lateral (select m.seq, m.creado_en from public.chat_mensajes m
                        where m.conversacion_id = c.id and (m.hilo_de is null or m.tambien_al_canal) and m.borrado_en is null
                        order by m.seq desc limit 1) u on true
   where mm.user_id = (select auth.uid())
     and public.chat_sesion_propia()
     and public.chat_puede_usar((select auth.uid()));
$$;
revoke all on function public.chat_resumen() from public, anon;
grant execute on function public.chat_resumen() to authenticated;

-- 8 · Vista de administrador: funciones aparte, con el rol admin REAL de la base ------------------------------------
-- No se añade «o es admin» a las políticas: así la barra, la búsqueda, los contadores y la señal en vivo del admin
-- NUNCA incluyen conversaciones ajenas. Estas funciones no tocan leido_hasta ni devuelven a quién avisar.

create or replace function public.chat_exige_admin_real()
  returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.chat_admin_real() then
    raise exception 'chat: solo el admin, desde su propia cuenta' using errcode = '42501';
  end if;
  return (select auth.uid());
end $$;
revoke all on function public.chat_exige_admin_real() from public, anon, authenticated;

-- La vista de administrador tiene su propio interruptor (chat_ajustes.vista_admin, apagado al nacer) y además pide que
-- el chat nuevo ya exista para ese admin. Con todo apagado nadie lee nada ajeno: como hoy.
create or replace function public.chat_exige_vista_admin()
  returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_admin_real();
begin
  if not public.chat_puede_usar(v_uid)
     or not coalesce((select a.vista_admin from public.chat_ajustes a where a.id = 1), false) then
    raise exception 'chat: la vista de administrador no esta encendida' using errcode = '42501';
  end if;
  return v_uid;
end $$;
revoke all on function public.chat_exige_vista_admin() from public, anon, authenticated;

create or replace function public.chat_admin_conversaciones()
  returns table (conversacion_id uuid, tipo text, privado boolean, nombre text, miembros uuid[], mensajes bigint, ultimo_en timestamptz, soy_miembro boolean)
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_vista_admin();
begin
  return query
    select c.id, c.tipo, c.privado, c.nombre,
           (select array_agg(x.user_id order by x.user_id) from public.chat_miembros x where x.conversacion_id = c.id),
           (select count(*) from public.chat_mensajes m where m.conversacion_id = c.id),
           (select max(m.creado_en) from public.chat_mensajes m where m.conversacion_id = c.id),
           exists (select 1 from public.chat_miembros x where x.conversacion_id = c.id and x.user_id = v_uid)
      from public.chat_conversaciones c;
end $$;

-- Abrir una conversación ajena en la vista de administrador: SOLO deja el rastro (una fila por admin, conversación y
-- día) y no devuelve nada. chat_admin_mensajes no contesta si antes no se pasó por aquí ese día.
create or replace function public.chat_admin_abrir(p_conv uuid)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_vista_admin();
begin
  if not exists (select 1 from public.chat_conversaciones c where c.id = p_conv) then
    raise exception 'chat: conversacion no encontrada' using errcode = '22023';
  end if;
  insert into public.chat_lecturas_admin (admin_id, conversacion_id) values (v_uid, p_conv) on conflict do nothing;
end $$;

-- Los mensajes de una conversación ajena: TODOS, también los escritos antes del aviso (decisión del dueño, 2026-12-26),
-- los borrados mientras dure la retención y cuántas versiones tuvo cada uno.
create or replace function public.chat_admin_mensajes(p_conv uuid, p_antes bigint default null, p_limite integer default 50)
  returns table (id uuid, seq bigint, autor_id uuid, autor_nombre text, cuerpo text, hilo_de uuid, creado_en timestamptz,
                 editado_en timestamptz, borrado_en timestamptz, versiones integer)
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_vista_admin();
begin
  -- El rastro se deja ANTES y en otra llamada (chat_admin_abrir), que no devuelve nada. Así el rastro ya está guardado
  -- cuando sale el primer texto: una consulta que falle a propósito después de leer no puede deshacerlo.
  if not exists (select 1 from public.chat_lecturas_admin l
                  where l.admin_id = v_uid and l.conversacion_id = p_conv and l.dia = (now() at time zone 'America/Chicago')::date) then
    raise exception 'chat: abre primero la conversacion' using errcode = '55000';
  end if;
  return query
    select m.id, m.seq, m.autor_id, m.autor_nombre, m.cuerpo, m.hilo_de, m.creado_en, m.editado_en, m.borrado_en,
           (select count(*)::int from public.chat_mensajes_versiones v where v.mensaje_id = m.id)
      from public.chat_mensajes m
     where m.conversacion_id = p_conv
       and (p_antes is null or m.seq < p_antes)
     order by m.seq desc
     limit least(greatest(coalesce(p_limite, 50), 1), 200);
end $$;

create or replace function public.chat_admin_ajustes(p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_admin_real(); v_antes public.chat_ajustes%rowtype; v_despues public.chat_ajustes%rowtype;
begin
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

-- Quién puede ejecutar cada función: nadie anónimo.
revoke all on function
  public.chat_aceptar_aviso(), public.chat_abrir_directo(uuid[]), public.chat_crear_canal(text, boolean, text, uuid[]),
  public.chat_editar_canal(uuid, jsonb), public.chat_miembros_de_canal(uuid, uuid[], uuid[]), public.chat_unirse(uuid),
  public.chat_salir(uuid), public.chat_enviar(uuid, text, uuid, uuid, boolean, uuid[], text, jsonb, jsonb),
  public.chat_editar(uuid, text, uuid[]), public.chat_borrar(uuid), public.chat_marcar_leido(uuid, bigint),
  public.chat_marcar_no_leido(uuid, bigint), public.chat_mis_preferencias(uuid, jsonb),
  public.chat_admin_conversaciones(), public.chat_admin_abrir(uuid), public.chat_admin_mensajes(uuid, bigint, integer),
  public.chat_admin_ajustes(jsonb)
  from public, anon;
grant execute on function
  public.chat_aceptar_aviso(), public.chat_abrir_directo(uuid[]), public.chat_crear_canal(text, boolean, text, uuid[]),
  public.chat_editar_canal(uuid, jsonb), public.chat_miembros_de_canal(uuid, uuid[], uuid[]), public.chat_unirse(uuid),
  public.chat_salir(uuid), public.chat_enviar(uuid, text, uuid, uuid, boolean, uuid[], text, jsonb, jsonb),
  public.chat_editar(uuid, text, uuid[]), public.chat_borrar(uuid), public.chat_marcar_leido(uuid, bigint),
  public.chat_marcar_no_leido(uuid, bigint), public.chat_mis_preferencias(uuid, jsonb),
  public.chat_admin_conversaciones(), public.chat_admin_abrir(uuid), public.chat_admin_mensajes(uuid, bigint, integer),
  public.chat_admin_ajustes(jsonb)
  to authenticated;

-- 9 · El canal general y la copia de los directos de la 184 ----------------------------------------------------------

-- Canal general: todos los activos dentro; el nombre se puede cambiar después.
insert into public.chat_conversaciones (tipo, privado, nombre, descripcion, es_general)
  select 'canal', false, 'general', null, true
   where not exists (select 1 from public.chat_conversaciones where es_general);
insert into public.chat_miembros (conversacion_id, user_id)
  select c.id, p.id from public.chat_conversaciones c cross join public.profiles p
   where c.es_general and p.left_at is null
  on conflict do nothing;

-- Puente: cada mensaje NUEVO de la pantalla vieja (184) pasa también a las tablas nuevas. Una fila por mensaje; no
-- hace nada al marcar leído (eso se repasa al encender, ver chat_admin_ajustes). Va ANTES de la copia para que no
-- quede hueco: crear el disparador bloquea las altas en chat_messages hasta que termine esta migración.
--
-- El puente NUNCA impide guardar en la 184: el chat de hoy se comporta exactamente igual. Lo que hace es NO PASAR al
-- chat nuevo lo que el chat nuevo no habría aceptado de esa sesión:
--   · escrito dentro de «Cambiar usuario» (el chat nuevo está cerrado ahí);
--   · escrito por una cuenta dada de baja, o por alguien que no es quien dice la fila;
-- y la hora que guarda es la de la base, no la que traiga la fila (el navegador puede escribir created_at en la 184).
-- Lo que no pasa queda anotado en chat_puente_omitidos, y la copia de más abajo tampoco lo trae después.
-- Sin sesión (un alta hecha por el servidor o por SQL, que ya son de confianza) pasa tal cual, sin hora futura.
create or replace function public.chat_puente_del_184()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare v_clave text := least(new.from_user::text, new.to_user::text) || ':' || greatest(new.from_user::text, new.to_user::text);
        v_conv uuid;
        v_uid uuid := (select auth.uid());
        v_cuando timestamptz := case when (select auth.uid()) is null then least(new.created_at, now()) else now() end;
        v_motivo text;
begin
  if v_uid is not null then
    v_motivo := case
      when not public.chat_sesion_propia() then 'sesion de otra persona'
      when new.from_user is distinct from v_uid then 'autor distinto de la sesion'
      when not exists (select 1 from public.profiles p where p.id = v_uid and p.left_at is null) then 'cuenta dada de baja'
    end;
    if v_motivo is not null then
      insert into public.chat_puente_omitidos (id, motivo) values (new.id, v_motivo) on conflict (id) do nothing;
      return null;
    end if;
  end if;
  select id into v_conv from public.chat_conversaciones where clave = v_clave;
  if v_conv is null then
    insert into public.chat_conversaciones (tipo, privado, clave, creado_en) values ('directo', true, v_clave, v_cuando)
      on conflict (clave) where clave is not null do nothing returning id into v_conv;
    if v_conv is null then select id into v_conv from public.chat_conversaciones where clave = v_clave; end if;
    insert into public.chat_miembros (conversacion_id, user_id, unido_en)
      values (v_conv, new.from_user, v_cuando), (v_conv, new.to_user, v_cuando) on conflict do nothing;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat:' || v_conv::text, 0));
  insert into public.chat_mensajes (id, conversacion_id, autor_id, autor_nombre, cuerpo, creado_en, meta)
    select new.id, v_conv, new.from_user, coalesce(nullif(btrim(p.full_name), ''), '?'), new.body, v_cuando, jsonb_build_object('origen', '184')
      from (select 1) uno left join public.profiles p on p.id = new.from_user
     where not exists (select 1 from public.chat_mensajes x where x.id = new.id);
  return null;
exception when others then
  raise warning 'chat_puente_del_184: %', sqlerrm;   -- el puente nunca impide guardar en la 184
  begin   -- y lo que falló tampoco lo trae la copia después, con la hora que trajera la fila
    insert into public.chat_puente_omitidos (id, motivo) values (new.id, 'error del puente') on conflict (id) do nothing;
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function public.chat_puente_del_184() from public, anon, authenticated;
drop trigger if exists chat_puente_del_184 on public.chat_messages;
create trigger chat_puente_del_184 after insert on public.chat_messages
  for each row execute function public.chat_puente_del_184();

-- Copia de public.chat_messages (184). Se puede llamar las veces que haga falta: solo trae lo que falta (no gasta
-- números de «seq» en lo ya copiado) y solo ADELANTA «leído hasta». La 184 conserva todas sus filas.
create or replace function public.chat_copiar_del_184()
  returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer := 0;
begin
  -- 1) una conversación «directo» por pareja
  insert into public.chat_conversaciones (tipo, privado, clave, creado_en)
    select 'directo', true, par.clave, par.primero
      from (select least(m.from_user::text, m.to_user::text) || ':' || greatest(m.from_user::text, m.to_user::text) as clave,
                   min(m.created_at) as primero
              from public.chat_messages m
             where not exists (select 1 from public.chat_puente_omitidos o where o.id = m.id) group by 1) par
     where not exists (select 1 from public.chat_conversaciones c where c.clave = par.clave);
  -- 2) sus dos miembros
  insert into public.chat_miembros (conversacion_id, user_id, unido_en)
    select distinct c.id, u.uid, c.creado_en
      from public.chat_messages m
      join public.chat_conversaciones c
        on c.clave = least(m.from_user::text, m.to_user::text) || ':' || greatest(m.from_user::text, m.to_user::text)
      cross join lateral (values (m.from_user), (m.to_user)) u(uid)
     where not exists (select 1 from public.chat_miembros x where x.conversacion_id = c.id and x.user_id = u.uid)
       and not exists (select 1 from public.chat_puente_omitidos o where o.id = m.id);
  -- 3) los mensajes que falten, en su orden, con su id, su autor y su hora
  with nuevos as (
    insert into public.chat_mensajes (id, conversacion_id, autor_id, autor_nombre, cuerpo, creado_en, meta)
      select m.id, c.id, m.from_user, coalesce(nullif(btrim(p.full_name), ''), '?'), m.body, m.created_at, jsonb_build_object('origen', '184')
        from public.chat_messages m
        join public.chat_conversaciones c
          on c.clave = least(m.from_user::text, m.to_user::text) || ':' || greatest(m.from_user::text, m.to_user::text)
        left join public.profiles p on p.id = m.from_user
       where not exists (select 1 from public.chat_mensajes x where x.id = m.id)
         and not exists (select 1 from public.chat_puente_omitidos o where o.id = m.id)
       order by m.created_at, m.id
      returning 1)
  select count(*) into v_n from nuevos;
  -- 4) «leído hasta»: el último mensaje que esa persona ya había leído (read_at) en esa conversación
  update public.chat_miembros mm set leido_hasta = x.hasta
    from (select n.conversacion_id, o.to_user as user_id, max(n.seq) as hasta
            from public.chat_messages o join public.chat_mensajes n on n.id = o.id and n.meta ->> 'origen' = '184'
           where o.read_at is not null group by 1, 2) x
   where mm.conversacion_id = x.conversacion_id and mm.user_id = x.user_id and mm.leido_hasta < x.hasta;
  return v_n;
end $$;
revoke all on function public.chat_copiar_del_184() from public, anon, authenticated;
select public.chat_copiar_del_184();

-- 10 · Comprobaciones: la migración falla si algo no quedó como dice arriba -------------------------------------------
do $$
declare n int;
begin
  -- Ninguna tabla nueva concede escribir al navegador.
  select count(*) into n from information_schema.role_table_grants
   where grantee in ('authenticated', 'anon') and table_schema = 'public' and table_name like 'chat\_%' and table_name <> 'chat_messages'
     and privilege_type <> 'SELECT';
  if n <> 0 then raise exception 'chat: hay % permisos de escritura de cliente', n; end if;
  -- Las columnas personales de chat_miembros no se conceden al navegador.
  select count(*) into n from information_schema.column_privileges
   where grantee = 'authenticated' and table_schema = 'public' and table_name = 'chat_miembros'
     and column_name in ('leido_hasta', 'avisos', 'silenciado', 'destacado', 'seccion', 'oculto');
  if n <> 0 then raise exception 'chat: columnas personales de chat_miembros visibles'; end if;
  -- Nada para anon.
  select count(*) into n from information_schema.role_table_grants
   where grantee = 'anon' and table_schema = 'public' and table_name like 'chat\_%' and table_name <> 'chat_messages';
  if n <> 0 then raise exception 'chat: anon tiene permisos'; end if;
  -- Solo políticas de SELECT.
  select count(*) into n from pg_policies where schemaname = 'public' and tablename like 'chat\_%' and tablename <> 'chat_messages' and cmd <> 'SELECT';
  if n <> 0 then raise exception 'chat: hay políticas que no son de lectura'; end if;
  -- Ninguna tabla nueva en la publicación de tiempo real.
  select count(*) into n from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename like 'chat\_%' and tablename <> 'chat_messages';
  if n <> 0 then raise exception 'chat: una tabla nueva está en supabase_realtime'; end if;
  -- Ninguna función del chat es ejecutable por anon, y las internas tampoco por el navegador.
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname like 'chat\_%' and has_function_privilege('anon', p.oid, 'execute');
  if n <> 0 then raise exception 'chat: % funciones ejecutables por anon', n; end if;
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
     and p.proname in ('chat_exige_escritor', 'chat_exige_admin_real', 'chat_exige_vista_admin', 'chat_adjuntar_interno',
                       'chat_puente_del_184', 'chat_copiar_del_184', 'chat_puede_usar', 'chat_exige_aviso', 'chat_apunta',
                       'chat_a_quien_avisar');
  if not has_function_privilege('service_role', 'public.chat_a_quien_avisar(uuid)', 'execute') then
    raise exception 'chat: el servidor no puede calcular a quien avisar';
  end if;
  if has_sequence_privilege('authenticated', 'public.chat_mensajes_seq_seq', 'usage') or has_sequence_privilege('anon', 'public.chat_mensajes_seq_seq', 'usage')
     or has_sequence_privilege('authenticated', 'public.chat_registro_id_seq', 'usage') or has_sequence_privilege('anon', 'public.chat_registro_id_seq', 'usage') then
    raise exception 'chat: una secuencia del chat es usable desde el navegador';
  end if;
  -- El registro y lo omitido por el puente no tienen ni lectura de cliente.
  if has_table_privilege('authenticated', 'public.chat_registro', 'select') or has_table_privilege('authenticated', 'public.chat_puente_omitidos', 'select')
     or has_table_privilege('authenticated', 'public.chat_lecturas_admin', 'select') or has_table_privilege('authenticated', 'public.chat_mensajes_versiones', 'select') then
    raise exception 'chat: una tabla interna se puede leer desde el navegador';
  end if;
  if n <> 0 then raise exception 'chat: % funciones internas ejecutables por el navegador', n; end if;
  -- Lo copiado cuadra con la 184.
  select count(*) into n from public.chat_messages o where not exists (select 1 from public.chat_mensajes m where m.id = o.id)
     and not exists (select 1 from public.chat_puente_omitidos x where x.id = o.id);
  if n <> 0 then raise exception 'chat: faltan % mensajes de la 184 en la copia', n; end if;
end $$;

-- Para deshacer (en este orden):
--   drop trigger if exists chat_puente_del_184 on public.chat_messages;
--   drop policy if exists "chat: cada quien escucha su tema" on realtime.messages;
--   drop function if exists … (todas las public.chat_* de este fichero);
--   drop table if exists public.chat_registro, public.chat_puente_omitidos, public.chat_lecturas_admin, public.chat_aviso_aceptado, public.chat_mensajes_versiones,
--                        public.chat_mensajes, public.chat_miembros, public.chat_conversaciones, public.chat_ajustes;
--   La 184 (chat_messages) no se tocó: el chat anterior sigue funcionando tal cual.

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('441_chat_canales.sql', '0b8b2a33dbaf1ff1d9d5474f471e6a49d4554e37b4b64d5e221523eebe65a0cb') on conflict (name) do nothing;
