-- =====================================================================================================================
-- 443 — iFloor Chat, parte 2: hilos, reacciones, archivos y búsqueda. ESCRITA, SIN APLICAR.
--
-- Necesita la 441 aplicada (si no está, se para sola). El plan, con la tabla de puertas: docs/PLAN-chat-parte-2-rls.md.
--
-- Si se aplica: la web ya publicada pregunta por chat_parte_2() dentro de /home/chat, ve que existe y enseña hilos,
--   reacciones, archivos y búsqueda a quien YA usa el chat nuevo (los interruptores de la 441 mandan igual). Para los demás,
--   nada cambia.
-- Si no se aplica: chat_parte_2() no existe, la web no enseña nada de eso, y la parte 1 funciona como hoy.
--
-- Qué añade (todo ADITIVO; no quita ni reescribe nada):
--   · Tablas chat_reacciones, chat_adjuntos, chat_hilos_seguidos y chat_archivos_subidos. El navegador solo LEE las dos
--     primeras, con RLS; las otras, ni eso. Toda escritura es por función, con las mismas puertas de la 441.
--   · El cubo privado «chat-files», SIN ninguna política: el navegador no lee, no sube y no firma nada en el almacén. Solo el
--     servidor lo toca, con su llave, y siempre después de preguntar aquí con la sesión de la persona.
--   · Un índice de EXPRESIÓN para buscar. chat_mensajes no gana columnas ni se reescribe.
--   · Tres disparadores sobre chat_mensajes: uno al borrar o restaurar, dos solo para respuestas de hilo. Un mensaje de la
--     línea principal no paga nada.
--
-- De lo que ya existe cambia SOLO el cuerpo de dos funciones de la 441, con la misma firma, el mismo resultado y los mismos
-- permisos: chat_adjuntar_interno (que rechazaba todo archivo) y la rama de hilos de chat_a_quien_avisar.
-- OJO: después de esta, NO volver a correr la 441: devolvería esas dos funciones a su versión anterior.
--
-- No toca roles de conexión ni ajustes de la base; sin begin/commit propios; se puede correr otra vez. Nada entra en la
-- publicación de tiempo real. Toma candados breves sobre chat_mensajes; ninguno que pare el almacén.
-- Para deshacer: al final del fichero.
-- =====================================================================================================================

set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.chat_mensajes') is null or to_regprocedure('public.chat_adjuntar_interno(uuid,uuid,uuid,jsonb)') is null then
    raise exception '443: falta la 441 (chat_canales)';
  end if;
end $$;

-- 1 · La marca ---------------------------------------------------------------------------------------------------------

-- Lo que hay de la parte 2 en esta base. No dice nada de nadie: solo que la migración está.
create or replace function public.chat_parte_2()
  returns table (hilos boolean, reacciones boolean, archivos boolean, buscar boolean)
  language sql stable security invoker set search_path = '' as $$ select true, true, true, true $$;
revoke all on function public.chat_parte_2() from public, anon;
grant execute on function public.chat_parte_2() to authenticated;

-- 2 · Tablas -----------------------------------------------------------------------------------------------------------

-- conversacion_id va repetido a propósito: la política decide con él, sin consultar chat_mensajes por cada fila.
create table if not exists public.chat_reacciones (
  mensaje_id      uuid not null references public.chat_mensajes(id) on delete cascade,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  emoji           text not null check (char_length(emoji) between 1 and 32),
  creado_en       timestamptz not null default now(),
  primary key (mensaje_id, user_id, emoji)
);

create table if not exists public.chat_adjuntos (
  id              uuid primary key default gen_random_uuid(),
  mensaje_id      uuid not null references public.chat_mensajes(id) on delete cascade,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  subido_por      uuid references public.profiles(id) on delete set null,
  ruta            text not null unique,                                     -- <conversacion_id>/<uuid>.<ext> en «chat-files»
  nombre          text not null check (char_length(nombre) between 1 and 200),
  tipo            text not null,                                            -- los que comprobó el servidor, no los que diga el navegador
  tamano          bigint not null check (tamano between 1 and 26214400),
  ancho           integer,
  alto            integer,
  creado_en       timestamptz not null default now(),
  borrado_en      timestamptz,                                              -- sigue al del mensaje (disparador de abajo)
  orden           smallint not null default 0                               -- su sitio en el mensaje: 0, 1, 2…, como se eligieron
);
create index if not exists chat_adjuntos_mensaje on public.chat_adjuntos (mensaje_id);
create index if not exists chat_adjuntos_conv on public.chat_adjuntos (conversacion_id, creado_en desc);

-- Quién sigue cada hilo, y hasta dónde lo leyó. UNA fila por persona e hilo, para siempre: la pone sola la primera respuesta
-- que le toca (disparador de abajo), y sigue = false es «lo dejé de seguir». leido_hasta no está en ningún índice a
-- propósito: avanzarlo no toca índices.
create table if not exists public.chat_hilos_seguidos (
  raiz_id     uuid not null references public.chat_mensajes(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  sigue       boolean not null default true,
  leido_hasta bigint not null default 0,
  primary key (raiz_id, user_id)
) with (fillfactor = 80);
create index if not exists chat_hilos_seguidos_por_persona on public.chat_hilos_seguidos (user_id) where sigue;

-- Cada sitio que se pidió para subir un archivo, y cómo acabó: pendiente → revisado (el servidor miró los bytes) o rechazado.
-- Nunca hacia atrás. Mientras está pendiente, tipo y tamano son los declarados; revisado, los de verdad, y huella dice QUÉ
-- objeto se revisó: si en esa ruta hay otro, lo revisado ya no vale.
create table if not exists public.chat_archivos_subidos (
  ruta            text primary key,
  conversacion_id uuid not null references public.chat_conversaciones(id) on delete cascade,
  subido_por      uuid not null references public.profiles(id) on delete cascade,
  tipo            text not null,
  tamano          bigint,
  estado          text not null default 'pendiente' check (estado in ('pendiente', 'revisado', 'rechazado')),
  motivo          text,
  huella          text check (estado <> 'revisado' or huella is not null),
  creado_en       timestamptz not null default now(),
  revisado_en     timestamptz
);
create index if not exists chat_archivos_subidos_por_persona on public.chat_archivos_subidos (subido_por, creado_en);

alter table public.chat_reacciones     enable row level security;
alter table public.chat_adjuntos       enable row level security;
alter table public.chat_hilos_seguidos enable row level security;
alter table public.chat_archivos_subidos enable row level security;
revoke all on public.chat_reacciones, public.chat_adjuntos, public.chat_hilos_seguidos from public, anon, authenticated;
revoke all on public.chat_archivos_subidos from public, anon, authenticated, service_role;
grant select on public.chat_reacciones, public.chat_adjuntos to authenticated;
-- chat_hilos_seguidos: el navegador, ni SELECT ni políticas (diría quién sigue qué y hasta dónde leyó). Lo propio, por
-- chat_mis_hilos(). El servidor sí la lee: antes de avisar al teléfono mira si esa persona ya leyó la respuesta en su hilo.
grant select on public.chat_hilos_seguidos to service_role;
-- chat_archivos_subidos: el navegador, nada. El servidor la lee (de quién es y qué se declaró) y no la escribe a mano: cambia de
-- estado solo por chat_archivo_revisado().
grant select on public.chat_archivos_subidos to service_role;

-- Las reacciones de un mensaje borrado se borran con él, así que aquí no hay que mirar el mensaje.
drop policy if exists chat_reacciones_lee on public.chat_reacciones;
create policy chat_reacciones_lee on public.chat_reacciones for select to authenticated
  using (conversacion_id in (select public.chat_legibles()));

drop policy if exists chat_adjuntos_lee on public.chat_adjuntos;
create policy chat_adjuntos_lee on public.chat_adjuntos for select to authenticated
  using (borrado_en is null and conversacion_id in (select public.chat_legibles()));

-- Al borrar un mensaje, en ese mismo momento: sus archivos dejan de leerse (la fila se queda, para la vista de
-- administrador) y sus reacciones se quitan. Si algún día se restaura, los archivos vuelven con él; las reacciones no.
create or replace function public.chat_al_borrar_mensaje()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.chat_adjuntos a set borrado_en = new.borrado_en where a.mensaje_id = new.id and a.borrado_en is distinct from new.borrado_en;
  if new.borrado_en is not null then delete from public.chat_reacciones r where r.mensaje_id = new.id; end if;
  return null;
end $$;
revoke all on function public.chat_al_borrar_mensaje() from public, anon, authenticated;
drop trigger if exists chat_al_borrar_mensaje on public.chat_mensajes;
create trigger chat_al_borrar_mensaje after update of borrado_en on public.chat_mensajes
  for each row when (old.borrado_en is distinct from new.borrado_en) execute function public.chat_al_borrar_mensaje();

-- 3 · Reacciones -------------------------------------------------------------------------------------------------------

-- ¿Es UN emoji? Por su forma, no por una lista: un dibujo (con su tono de piel o su variante), o varios unidos por el carácter
-- que los junta en uno (una familia, una bandera de colores); una bandera (dos letras especiales, o la negra con su
-- región); una letra en un cuadro, sola; o una tecla (1️⃣). Los rangos son los bloques de símbolos y dibujos enteros, así que un emoji futuro también vale. No mira si el dibujo existe.
create or replace function public.chat_un_emoji(p_texto text)
  returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_texto ~ ('^(' || x.uno || '(\u200d' || x.uno || ')*|[\u24c2\U0001f170-\U0001f1e5\U0001f200-\U0001f2ff]\ufe0f?|[\U0001f1e6-\U0001f1ff]{2}|\U0001f3f4[\U000e0061-\U000e007a]{2,6}\U000e007f|[0-9#*]\ufe0f?\u20e3)$'), false)
    from (select '[\u00a9\u00ae\u203c-\u20cf\u2100-\u245f\u2500-\u2bff\u3030\u303d\u3297\u3299\U0001f000-\U0001f0ff\U0001f300-\U0001f3fa\U0001f400-\U0001fbff]'
              || '[\ufe0f\U0001f3fb-\U0001f3ff]{0,2}' as uno) x;
$$;
revoke all on function public.chat_un_emoji(text) from public, anon, authenticated;

-- Pone mi reacción o, si ya estaba, la quita. Las puertas de escribir, menos una: en un canal de anuncios SÍ se reacciona.
-- Devuelve a quién mandar la señal.
create or replace function public.chat_reaccionar(p_mensaje uuid, p_emoji text)
  returns uuid[] language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_emoji text := btrim(coalesce(p_emoji, '')); v_conv uuid;
begin
  perform public.chat_exige_aviso(v_uid);
  -- Un emoji, y uno solo: una reacción no es un sitio donde escribir.
  if char_length(v_emoji) not between 1 and 32 or not public.chat_un_emoji(v_emoji) then
    raise exception 'chat: esa reaccion no es valida' using errcode = '22023';
  end if;
  -- Ajeno, borrado o inexistente: la misma respuesta.
  select m.conversacion_id into v_conv from public.chat_mensajes m where m.id = p_mensaje and m.borrado_en is null;
  if v_conv is null or not public.chat_es_miembro(v_conv) then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  if exists (select 1 from public.chat_conversaciones c where c.id = v_conv and c.archivado_en is not null) then
    raise exception 'chat: conversacion archivada' using errcode = '22023';
  end if;
  -- El mensaje, tomado: si en ese instante lo están borrando, se espera a ver cómo queda (no nace una reacción huérfana); y
  -- dos emoji nuevos a la vez no se saltan el tope.
  perform 1 from public.chat_mensajes m where m.id = p_mensaje and m.borrado_en is null for no key update;
  if not found then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  delete from public.chat_reacciones r where r.mensaje_id = p_mensaje and r.user_id = v_uid and r.emoji = v_emoji;
  if not found then
    -- El tope es de emoji DISTINTOS: sumarse a uno que ya está siempre se puede.
    if not exists (select 1 from public.chat_reacciones r where r.mensaje_id = p_mensaje and r.emoji = v_emoji)
       and (select count(distinct r.emoji) from public.chat_reacciones r where r.mensaje_id = p_mensaje) >= 20 then
      raise exception 'chat: demasiadas reacciones distintas' using errcode = '22023';
    end if;
    insert into public.chat_reacciones (mensaje_id, conversacion_id, user_id, emoji) values (p_mensaje, v_conv, v_uid, v_emoji);
  end if;
  return (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
           where mm.conversacion_id = v_conv and public.chat_puede_usar(mm.user_id));
end $$;
revoke all on function public.chat_reaccionar(uuid, text) from public, anon;
grant execute on function public.chat_reaccionar(uuid, text) to authenticated;

-- 4 · Archivos ---------------------------------------------------------------------------------------------------------

-- La lista de tipos, una sola vez: la usan el cubo y las funciones de abajo. Ni HTML ni SVG, ni HEIC (se convierte antes). Es la de
-- TIPOS_DE_ARCHIVO en src/lib/chat/contrato.ts (lo comprueba migracion-443.test.ts).
create or replace function public.chat_tipos_de_archivo()
  returns text[] language sql immutable set search_path = '' as $$
  select array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'application/pdf', 'text/plain', 'text/csv',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'video/mp4', 'video/quicktime'];
$$;

-- La extensión sale del tipo, nunca del nombre del archivo. La misma tabla que extensionDe() en src/lib/chat/archivos.ts (la
-- prueba las compara). Null: un tipo que no se admite.
create or replace function public.chat_extension_de(p_tipo text)
  returns text language sql immutable set search_path = '' as $$
  select case p_tipo
    when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' when 'image/gif' then 'gif'
    when 'application/pdf' then 'pdf' when 'text/plain' then 'txt' when 'text/csv' then 'csv'
    when 'application/msword' then 'doc' when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'application/vnd.ms-excel' then 'xls' when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then 'xlsx'
    when 'application/vnd.ms-powerpoint' then 'ppt' when 'application/vnd.openxmlformats-officedocument.presentationml.presentation' then 'pptx'
    when 'video/mp4' then 'mp4' when 'video/quicktime' then 'mov' end;
$$;

-- La conversación de una ruta «<uuid>/<uuid>.<ext>», o null si no tiene esa forma exacta (así no hay «..» que valga).
create or replace function public.chat_conv_de_ruta(p_ruta text)
  returns uuid language sql immutable set search_path = '' as $$
  select case when p_ruta ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[a-z0-9]{1,8}$'
              then left(p_ruta, 36)::uuid end;
$$;
revoke all on function public.chat_tipos_de_archivo(), public.chat_extension_de(text), public.chat_conv_de_ruta(text) from public, anon, authenticated;

-- 1) Pedir sitio para un archivo. Las puertas de escribir: sesión propia, cuenta activa, aviso, miembro y sin archivar. (En un
-- canal de anuncios sí: quien no es admin responde en hilo, y una respuesta lleva archivos; dónde puede ponerlo lo decide
-- chat_enviar.) Apunta la fila pendiente y devuelve la ruta; con ella el servidor da un pase para subir a ESA ruta y nada más.
create or replace function public.chat_archivo_nuevo(p_conv uuid, p_tipo text, p_tamano bigint)
  returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_tipo text := lower(btrim(split_part(coalesce(p_tipo, ''), ';', 1))); v_ruta text;
begin
  perform public.chat_exige_aviso(v_uid);
  if p_conv is null or not public.chat_es_miembro(p_conv) then raise exception 'chat: no eres miembro' using errcode = '42501'; end if;
  if exists (select 1 from public.chat_conversaciones c where c.id = p_conv and c.archivado_en is not null) then
    raise exception 'chat: conversacion archivada' using errcode = '22023';
  end if;
  if v_tipo <> all (public.chat_tipos_de_archivo()) then
    raise exception 'chat: ese tipo de archivo no se admite' using errcode = '22023';
  end if;
  if p_tamano is null or p_tamano not between 1 and 26214400 then
    raise exception 'chat: el archivo esta vacio o pasa de 25 MB' using errcode = '22023';
  end if;
  -- El tope, de uno en uno por persona: si no, muchas peticiones a la vez contarían todas lo mismo y pasarían juntas.
  perform pg_advisory_xact_lock(hashtextextended('chat_archivo_nuevo:' || v_uid::text, 0));
  if (select count(*) from public.chat_archivos_subidos s where s.subido_por = v_uid and s.creado_en > now() - interval '10 minutes') >= 40 then
    raise exception 'chat: demasiados archivos seguidos' using errcode = '54000';
  end if;
  v_ruta := p_conv::text || '/' || gen_random_uuid()::text || '.' || public.chat_extension_de(v_tipo);
  insert into public.chat_archivos_subidos (ruta, conversacion_id, subido_por, tipo, tamano) values (v_ruta, p_conv, v_uid, v_tipo, p_tamano);
  return v_ruta;
end $$;
revoke all on function public.chat_archivo_nuevo(uuid, text, bigint) from public, anon;
grant execute on function public.chat_archivo_nuevo(uuid, text, bigint) to authenticated;

-- 2) Qué objeto hay AHORA en una ruta: su id, su versión, su eTag y su tamaño. Si alguien lo cambia por otro, cambia. Null si no hay
-- ninguno. Se lee con to_jsonb: si una versión del almacén no tuviera una de esas columnas, ese dato sale nulo en vez de fallar.
-- Sin fechas: no se sabe si alguna cambia solo por leerlo. Solo el servidor y las funciones de aquí.
create or replace function public.chat_huella_de_objeto(p_ruta text)
  returns text language sql stable security definer set search_path = '' as $$
  select jsonb_build_array(x.f ->> 'id', x.f ->> 'version', x.f -> 'metadata' ->> 'eTag', x.f -> 'metadata' ->> 'size')::text
    from (select to_jsonb(o) as f from storage.objects o where o.bucket_id = 'chat-files' and o.name = p_ruta limit 1) x;
$$;
revoke all on function public.chat_huella_de_objeto(text) from public, anon, authenticated;
grant execute on function public.chat_huella_de_objeto(text) to service_role;

-- 3) Lo que dijo la revisión de los bytes. SOLO el servidor. p_huella es la que leyó ANTES de bajarlos: si el objeto ya no es ese (lo
-- cambiaron o desapareció mientras se miraba), o no pesa lo que se dice, queda rechazado.
-- Devuelve true si quedó revisado, y false si quedó rechazado. Es un «false» y no un error a propósito: un error desharía
-- también el apunte, y el archivo seguiría pendiente.
-- Una sola vez: lo que ya no está pendiente no cambia más. Un rechazado no vuelve, aunque suban otra cosa a la misma ruta.
create or replace function public.chat_archivo_revisado(p_ruta text, p_bien boolean, p_tipo text, p_tamano bigint, p_motivo text, p_huella text)
  returns boolean language plpgsql security definer set search_path = '' as $$
declare v_huella text; v_motivo text := left(btrim(coalesce(p_motivo, '')), 200); v_bien boolean := p_bien;
begin
  if p_bien is null then raise exception 'chat: falta decir si el archivo paso la revision' using errcode = '22023'; end if;
  perform 1 from public.chat_archivos_subidos s where s.ruta = p_ruta and s.estado = 'pendiente' for update;
  if not found then raise exception 'chat: ese archivo no esta pendiente de revision' using errcode = '55000'; end if;
  if p_bien then
    if p_tipo is null or p_tipo <> all (public.chat_tipos_de_archivo()) then
      raise exception 'chat: ese tipo de archivo no se admite' using errcode = '22023';
    end if;
    if p_tamano is null or p_tamano not between 1 and 26214400 then
      raise exception 'chat: el archivo esta vacio o pasa de 25 MB' using errcode = '22023';
    end if;
    v_huella := public.chat_huella_de_objeto(p_ruta);
    if v_huella is null or v_huella is distinct from p_huella or coalesce(v_huella::jsonb ->> 3, p_tamano::text) <> p_tamano::text then
      v_bien := false; v_motivo := 'el objeto cambio durante la revision';
    end if;
  end if;
  if v_bien then
    update public.chat_archivos_subidos s set estado = 'revisado', tipo = p_tipo, tamano = p_tamano, huella = v_huella, revisado_en = now() where s.ruta = p_ruta;
  else
    update public.chat_archivos_subidos s set estado = 'rechazado', motivo = coalesce(nullif(v_motivo, ''), 'sin motivo'), revisado_en = now() where s.ruta = p_ruta;
  end if;
  return v_bien;
end $$;
revoke all on function public.chat_archivo_revisado(text, boolean, text, bigint, text, text) from public, anon, authenticated;
grant execute on function public.chat_archivo_revisado(text, boolean, text, bigint, text, text) to service_role;

-- 4) ¿Quien llama puede leer AHORA el archivo de esta ruta? La pregunta el servidor, con la sesión de la persona, en cada lectura
-- y antes de tocar el almacén. Contesta sí o no, solo sobre quien llama; nunca falla. Una de tres:
--   a) va en un mensaje sin borrar de una conversación que puede leer;
--   b) lo subió, está revisado, no va en ningún mensaje (ni en uno borrado), y sigue pudiendo leer esa conversación;
--   c) es un admin con la vista de administrador, y dejó rastro de ESE archivo hace menos de 5 minutos.
create or replace function public.chat_puede_leer_archivo(p_ruta text)
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    exists (select 1 from public.chat_adjuntos a
             where a.ruta = p_ruta and a.borrado_en is null and a.conversacion_id in (select public.chat_legibles()))
    or exists (select 1 from public.chat_archivos_subidos s
                where s.ruta = p_ruta and s.subido_por = (select auth.uid()) and s.estado = 'revisado'
                  and s.conversacion_id in (select public.chat_legibles())
                  and not exists (select 1 from public.chat_adjuntos a where a.ruta = p_ruta))
    or (public.chat_admin_real() and public.chat_puede_usar((select auth.uid()))
        and coalesce((select j.vista_admin from public.chat_ajustes j where j.id = 1), false)
        and exists (select 1 from public.chat_registro r
                     where r.conversacion_id = public.chat_conv_de_ruta(p_ruta) and r.actor_id = (select auth.uid()) and r.accion = 'abrir_archivo'
                       and r.detalle ->> 'ruta' = p_ruta and r.cuando > now() - interval '5 minutes')), false);
$$;
revoke all on function public.chat_puede_leer_archivo(text) from public, anon;
grant execute on function public.chat_puede_leer_archivo(text) to authenticated;

-- Los archivos de un mensaje: la MISMA firma de la 441, que los rechazaba; ahora los guarda. La llama chat_enviar después de
-- insertar el mensaje, en la misma transacción: si algo de aquí falla, el mensaje no queda.
-- De lo que dice el navegador solo se cree el nombre (limpio) y las medidas (para pintar): el tipo y el tamaño son los que comprobó
-- el servidor. Nada entra en un mensaje sin esa revisión, y solo si en la ruta sigue estando el MISMO objeto que se revisó.
create or replace function public.chat_adjuntar_interno(p_mensaje uuid, p_conv uuid, p_uid uuid, p_adjuntos jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare a jsonb; v_orden bigint; v_lista jsonb := coalesce(p_adjuntos, '[]'::jsonb); v_ruta text; v_tipo text; v_tamano bigint; v_huella text; v_ancho text; v_alto text;
begin
  if jsonb_typeof(v_lista) <> 'array' or jsonb_array_length(v_lista) > 10 then
    raise exception 'chat: maximo 10 archivos por mensaje' using errcode = '22023';
  end if;
  for a, v_orden in select x.value, x.n - 1 from jsonb_array_elements(v_lista) with ordinality x(value, n) order by x.n loop
    v_ruta := a ->> 'ruta';
    if public.chat_conv_de_ruta(v_ruta) is distinct from p_conv then
      raise exception 'chat: el archivo no es de esta conversacion' using errcode = '42501';
    end if;
    -- De otra persona, inexistente, rechazado, sin revisar o cambiado después: la misma respuesta. La fila, tomada: dos envíos a la
    -- vez con el mismo archivo van uno detrás de otro, y el segundo ya lo ve puesto.
    select s.tipo, s.tamano, s.huella into v_tipo, v_tamano, v_huella from public.chat_archivos_subidos s
     where s.ruta = v_ruta and s.conversacion_id = p_conv and s.subido_por = p_uid and s.estado = 'revisado' for update;
    if not found or public.chat_huella_de_objeto(v_ruta) is distinct from v_huella
       or coalesce(v_huella::jsonb ->> 3, v_tamano::text) <> v_tamano::text then
      raise exception 'chat: el archivo no esta subido por ti' using errcode = '42501';
    end if;
    if exists (select 1 from public.chat_adjuntos x where x.ruta = v_ruta) then
      raise exception 'chat: ese archivo ya va en un mensaje' using errcode = '22023';
    end if;
    v_ancho := a ->> 'ancho'; v_alto := a ->> 'alto';
    insert into public.chat_adjuntos (mensaje_id, conversacion_id, subido_por, ruta, nombre, tipo, tamano, ancho, alto, orden)
      values (p_mensaje, p_conv, p_uid, v_ruta,
              -- Sin barras, sin caracteres de control ni marcas que dan la vuelta al texto (las que hacen que «exe.pdf» parezca otra cosa).
              coalesce(nullif(left(btrim(regexp_replace(coalesce(a ->> 'nombre', ''), '[\x01-\x1f\x7f/\\\u200e\u200f\u202a-\u202e\u2066-\u2069]', '', 'g')), 200), ''), 'archivo'),
              v_tipo, v_tamano,
              case when v_ancho ~ '^[1-9][0-9]{0,4}$' then v_ancho::integer end,
              case when v_alto ~ '^[1-9][0-9]{0,4}$' then v_alto::integer end, v_orden);
  end loop;
end $$;
revoke all on function public.chat_adjuntar_interno(uuid, uuid, uuid, jsonb) from public, anon, authenticated;

-- 5 · Hilos ------------------------------------------------------------------------------------------------------------

-- Un hilo se sigue solo: quien escribió el mensaje que lo abre, quien responde y a quien mencionan (en el que lo abre o en una
-- respuesta). Se guarda al responder, y no se calcula al leer, por coste: aquí es como mucho UNA fila por persona e hilo en
-- toda su vida (después el «on conflict» no escribe nada), y a cambio la vista «Hilos» y el aviso leen por llave. Calculado
-- al leer habría que recorrer todos los mensajes de esa persona cada vez que abre la vista.
-- Quien lo dejó de seguir sigue fuera aunque lo mencionen (esa mención sí le avisa, como siempre); si vuelve a responder, vuelve.
create or replace function public.chat_hilo_se_sigue_solo()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.autor_id is not null then
    insert into public.chat_hilos_seguidos as s (raiz_id, user_id, sigue, leido_hasta) values (new.hilo_de, new.autor_id, true, new.seq)
      on conflict (raiz_id, user_id) do update set sigue = true, leido_hasta = greatest(s.leido_hasta, excluded.leido_hasta) where not s.sigue;
  end if;
  -- A los demás, lo de antes de esta respuesta no les cuenta como nuevo; esta sí.
  insert into public.chat_hilos_seguidos (raiz_id, user_id, sigue, leido_hasta)
    select new.hilo_de, p.id, true, new.seq - 1
      from public.chat_mensajes r
      cross join lateral unnest(array[r.autor_id] || r.menciones || new.menciones) u(id)
      join public.profiles p on p.id = u.id
     where r.id = new.hilo_de and p.id is distinct from new.autor_id
    on conflict (raiz_id, user_id) do nothing;
  return null;
end $$;
revoke all on function public.chat_hilo_se_sigue_solo() from public, anon, authenticated;
drop trigger if exists chat_hilo_se_sigue_solo on public.chat_mensajes;
create trigger chat_hilo_se_sigue_solo after insert on public.chat_mensajes
  for each row when (new.hilo_de is not null) execute function public.chat_hilo_se_sigue_solo();
drop trigger if exists chat_hilo_se_sigue_al_editar on public.chat_mensajes;
create trigger chat_hilo_se_sigue_al_editar after update of menciones on public.chat_mensajes
  for each row when (new.hilo_de is not null and new.menciones is distinct from old.menciones) execute function public.chat_hilo_se_sigue_solo();

-- Los hilos que ya hubiera (chat_enviar los acepta desde la 441): los sigue quien toca, y sin nada pendiente de leer.
insert into public.chat_hilos_seguidos (raiz_id, user_id, sigue, leido_hasta)
  select x.raiz, p.id, true, max(x.tope)
    from (select h.hilo_de as raiz, max(h.seq) over (partition by h.hilo_de) as tope, array[h.autor_id, r.autor_id] || h.menciones || r.menciones as quienes
            from public.chat_mensajes h join public.chat_mensajes r on r.id = h.hilo_de) x
    cross join lateral unnest(x.quienes) u(id)
    join public.profiles p on p.id = u.id
   group by x.raiz, p.id
  on conflict (raiz_id, user_id) do nothing;

-- Lo que se sabe de un hilo sin su texto, contando solo respuestas sin borrar. Interna: no mira permisos; quien la llama, sí.
create or replace function public.chat_datos_de_hilo(p_raiz uuid)
  returns table (respuestas integer, ultimo_seq bigint, ultima_en timestamptz, autores uuid[])
  language sql stable security definer set search_path = '' as $$
  select count(*)::integer, max(m.seq), max(m.creado_en),
         (select coalesce(array_agg(z.autor_id order by z.ultimo desc), '{}')
            from (select h.autor_id, max(h.seq) as ultimo from public.chat_mensajes h
                   where h.hilo_de = p_raiz and h.borrado_en is null and h.autor_id is not null
                   group by h.autor_id order by 2 desc limit 3) z)
    from public.chat_mensajes m where m.hilo_de = p_raiz and m.borrado_en is null;
$$;
revoke all on function public.chat_datos_de_hilo(uuid) from public, anon, authenticated;

-- Los hilos de un tramo de la línea principal (por el seq de su raíz, extremos incluidos). SECURITY DEFINER porque tiene que
-- decir que hay un hilo aunque el mensaje que lo abre esté borrado; por eso exige chat_legibles() dentro. Nunca lleva texto.
-- Como mucho 500, los más nuevos.
create or replace function public.chat_hilos_de(p_conv uuid, p_desde bigint, p_hasta bigint)
  returns table (raiz_id uuid, conversacion_id uuid, raiz_seq bigint, raiz_creado_en timestamptz, raiz_borrada boolean,
                 respuestas integer, ultimo_seq bigint, ultima_en timestamptz, autores uuid[])
  language sql stable security definer set search_path = '' as $$
  select r.id, r.conversacion_id, r.seq, r.creado_en, r.borrado_en is not null, d.respuestas, d.ultimo_seq, d.ultima_en, d.autores
    from (select m.id, m.conversacion_id, m.seq, m.creado_en, m.borrado_en from public.chat_mensajes m
           where p_conv in (select public.chat_legibles())
             and m.conversacion_id = p_conv and m.hilo_de is null and m.seq between p_desde and p_hasta
             and exists (select 1 from public.chat_mensajes h where h.hilo_de = m.id and h.borrado_en is null)
           order by m.seq desc limit 500) r
    cross join lateral public.chat_datos_de_hilo(r.id) d
   order by r.seq;
$$;

-- La vista «Hilos»: los que sigo y puedo leer ahora, primero los que tienen respuestas nuevas de otros. Como mucho 100.
create or replace function public.chat_mis_hilos()
  returns table (raiz_id uuid, conversacion_id uuid, raiz_seq bigint, raiz_creado_en timestamptz, raiz_borrada boolean,
                 respuestas integer, ultimo_seq bigint, ultima_en timestamptz, autores uuid[], sigo boolean, leido_hasta bigint, nuevas integer)
  language sql stable security definer set search_path = '' as $$
  select x.raiz_id, x.conversacion_id, x.seq, x.creado_en, x.borrada, d.respuestas, d.ultimo_seq, d.ultima_en, d.autores, true, x.leido_hasta,
         (select count(*)::integer from public.chat_mensajes m
           where m.hilo_de = x.raiz_id and m.seq > x.leido_hasta and m.borrado_en is null and m.autor_id is distinct from x.user_id)
    from (select s.raiz_id, s.user_id, s.leido_hasta, r.conversacion_id, r.seq, r.creado_en, r.borrado_en is not null as borrada, u.seq as ultimo,
                 exists (select 1 from public.chat_mensajes m where m.hilo_de = s.raiz_id and m.seq > s.leido_hasta
                                                                and m.borrado_en is null and m.autor_id is distinct from s.user_id) as hay
            from public.chat_hilos_seguidos s
            join public.chat_mensajes r on r.id = s.raiz_id
            cross join lateral (select m.seq from public.chat_mensajes m where m.hilo_de = s.raiz_id and m.borrado_en is null order by m.seq desc limit 1) u
           where s.user_id = (select auth.uid()) and s.sigue and r.conversacion_id in (select public.chat_legibles())
           order by hay desc, u.seq desc limit 100) x
    cross join lateral public.chat_datos_de_hilo(x.raiz_id) d
   order by x.hay desc, x.ultimo desc;
$$;

-- «Leído hasta» dentro de un hilo: solo avanza, solo lo mío, y nunca más allá de la última respuesta. Si no lo sigo no guarda
-- nada (no hay fila, y no hace falta: el contador solo existe en los que sigo).
create or replace function public.chat_marcar_hilo_leido(p_raiz uuid, p_hasta bigint)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_hasta bigint;
begin
  select least(greatest(p_hasta, 0), coalesce(max(m.seq), 0)) into v_hasta from public.chat_mensajes m where m.hilo_de = p_raiz;
  update public.chat_hilos_seguidos s set leido_hasta = v_hasta
   where s.raiz_id = p_raiz and s.user_id = v_uid and s.leido_hasta < v_hasta
     and exists (select 1 from public.chat_mensajes r where r.id = p_raiz and r.conversacion_id in (select public.chat_legibles()));
end $$;

-- Seguir o dejar de seguir un hilo. Es cosa propia, como silenciar: basta con poder leer la conversación. Al empezar a
-- seguirlo, lo ya escrito no cuenta como nuevo. Repetirlo no cambia nada.
create or replace function public.chat_seguir_hilo(p_raiz uuid, p_sigue boolean)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor(); v_tope bigint;
begin
  if p_sigue is null then raise exception 'chat: falta decir si se sigue' using errcode = '22023'; end if;
  -- Ajeno, inexistente, o que no abre un hilo: la misma respuesta. Un mensaje borrado solo cuenta si le quedan respuestas.
  if not exists (select 1 from public.chat_mensajes r
                  where r.id = p_raiz and r.hilo_de is null and r.conversacion_id in (select public.chat_legibles())
                    and (r.borrado_en is null or exists (select 1 from public.chat_mensajes h where h.hilo_de = r.id and h.borrado_en is null))) then
    raise exception 'chat: ese hilo no se puede leer' using errcode = '42501';
  end if;
  select coalesce(max(m.seq), 0) into v_tope from public.chat_mensajes m where m.hilo_de = p_raiz;
  insert into public.chat_hilos_seguidos as s (raiz_id, user_id, sigue, leido_hasta) values (p_raiz, v_uid, p_sigue, v_tope)
    on conflict (raiz_id, user_id) do update set sigue = excluded.sigue,
      leido_hasta = case when excluded.sigue then greatest(s.leido_hasta, excluded.leido_hasta) else s.leido_hasta end
     where s.sigue is distinct from excluded.sigue;
end $$;
revoke all on function public.chat_hilos_de(uuid, bigint, bigint), public.chat_mis_hilos(), public.chat_marcar_hilo_leido(uuid, bigint),
  public.chat_seguir_hilo(uuid, boolean) from public, anon;
grant execute on function public.chat_hilos_de(uuid, bigint, bigint), public.chat_mis_hilos(), public.chat_marcar_hilo_leido(uuid, bigint),
  public.chat_seguir_hilo(uuid, boolean) to authenticated;

-- A quién se avisa al teléfono. El texto es el de la 441 salvo la última condición: la respuesta de un hilo avisa a quien lo
-- SIGUE (antes, a todo el que hubiera escrito en él). migracion-443.test.ts compara las dos.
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
                select 1 from public.chat_hilos_seguidos s where s.raiz_id = m.hilo_de and s.user_id = mm.user_id and s.sigue)));
$$;
revoke all on function public.chat_a_quien_avisar(uuid) from public, anon, authenticated;
grant execute on function public.chat_a_quien_avisar(uuid) to service_role;

-- 6 · Búsqueda ---------------------------------------------------------------------------------------------------------

-- El texto como se compara: minúsculas, sin acentos ni tildes (la ñ se encuentra escribiendo n), y con los signos cambiados
-- por espacios: así «12345» encuentra «SO-12345». Lo que sale no puede llevar comillas ni operadores.
create or replace function public.chat_para_buscar(p_texto text)
  returns text language sql immutable parallel safe set search_path = '' as $$
  select regexp_replace(lower(regexp_replace(normalize(coalesce(p_texto, ''), nfd), '[\u0300-\u036f]', '', 'g')),
                        '[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+', ' ', 'g');
$$;

-- Lo que la persona escribió, como consulta: cada palabra por su principio, y todas a la vez. Null si no hay ninguna palabra
-- de 2 letras o más. Como mucho 200 letras y 10 palabras.
create or replace function public.chat_consulta(p_texto text)
  returns tsquery language sql immutable parallel safe set search_path = '' as $$
  select case when numnode(x.q) > 0 then x.q end
    from (select case when bool_or(char_length(w.palabra) >= 2)
                      then to_tsquery('pg_catalog.simple'::regconfig, string_agg('''' || w.palabra || ''':*', ' & ')) end as q
            from (select t.palabra from regexp_split_to_table(public.chat_para_buscar(left(p_texto, 200)), ' ') with ordinality t(palabra, n)
                   where t.palabra <> '' order by t.n limit 10) w) x;
$$;

create index if not exists chat_mensajes_busca on public.chat_mensajes
  using gin (to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(cuerpo)));

-- Buscar va en dos pasos, porque Postgres no usa ese índice por debajo de una política (compararía todos los mensajes uno a uno).
-- 1) Los candidatos, con el índice. SECURITY DEFINER, así que la política no lo mira y las condiciones van aquí dentro: sin
--    borrar y de una conversación de chat_legibles(), que son las MISMAS de la política de chat_mensajes. Devuelve solo ids.
create or replace function public.chat_candidatos(p_texto text, p_conv uuid, p_antes bigint, p_limite integer)
  returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.id from public.chat_mensajes m
   where public.chat_consulta(p_texto) is not null
     and to_tsvector('pg_catalog.simple'::regconfig, public.chat_para_buscar(m.cuerpo)) @@ public.chat_consulta(p_texto)
     and m.borrado_en is null and m.conversacion_id in (select public.chat_legibles())
     and (p_conv is null or m.conversacion_id = p_conv)
     and (p_antes is null or m.seq < p_antes)
   order by m.seq desc
   limit least(greatest(coalesce(p_limite, 30), 1), 100);
$$;
-- 2) Lo que se devuelve. SECURITY INVOKER: lee esos ids con los permisos de quien busca, así que la política tiene la última
--    palabra. Aunque los candidatos se equivocaran, de aquí no sale nada que esa persona no pueda leer con un select normal.
create or replace function public.chat_buscar(p_texto text, p_conv uuid default null, p_antes bigint default null, p_limite integer default 30)
  returns table (mensaje_id uuid, conversacion_id uuid, seq bigint, autor_id uuid, autor_nombre text, cuerpo text, creado_en timestamptz, hilo_de uuid)
  language sql stable security invoker set search_path = '' as $$
  select m.id, m.conversacion_id, m.seq, m.autor_id, m.autor_nombre, m.cuerpo, m.creado_en, m.hilo_de
    from public.chat_mensajes m
   where m.id = any (array(select public.chat_candidatos(p_texto, p_conv, p_antes, p_limite)))
   order by m.seq desc;
$$;
revoke all on function public.chat_para_buscar(text), public.chat_consulta(text), public.chat_candidatos(text, uuid, bigint, integer),
  public.chat_buscar(text, uuid, bigint, integer) from public, anon;
-- chat_candidatos la llama chat_buscar con los permisos de quien busca, y por eso lleva permiso: llamada a mano da ids de
-- mensajes que esa persona ya puede leer. Las otras dos solo transforman un texto.
grant execute on function public.chat_para_buscar(text), public.chat_consulta(text), public.chat_candidatos(text, uuid, bigint, integer),
  public.chat_buscar(text, uuid, bigint, integer) to authenticated;

-- 7 · Vista de administrador: los archivos ------------------------------------------------------------------------------

-- Los archivos de una conversación cualquiera, también los de mensajes borrados. Como chat_admin_mensajes: sin el rastro de
-- hoy (chat_admin_abrir) no contesta. Como mucho 1000, los más nuevos primero.
create or replace function public.chat_admin_adjuntos(p_conv uuid)
  returns table (id uuid, mensaje_id uuid, conversacion_id uuid, subido_por uuid, ruta text, nombre text, tipo text, tamano bigint,
                 ancho integer, alto integer, creado_en timestamptz, orden smallint, borrado_en timestamptz)
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_vista_admin();
begin
  if not exists (select 1 from public.chat_lecturas_admin l
                  where l.admin_id = v_uid and l.conversacion_id = p_conv and l.dia = (now() at time zone 'America/Chicago')::date) then
    raise exception 'chat: abre primero la conversacion' using errcode = '55000';
  end if;
  return query
    select a.id, a.mensaje_id, a.conversacion_id, a.subido_por, a.ruta, a.nombre, a.tipo, a.tamano, a.ancho, a.alto, a.creado_en, a.orden, a.borrado_en
      from public.chat_adjuntos a where a.conversacion_id = p_conv order by a.creado_en desc, a.mensaje_id, a.orden limit 1000;
end $$;

-- Abrir UN archivo ajeno: apunta quién, cuál y cuándo, y devuelve su ruta. chat_puede_leer_archivo no dice que sí sin ese
-- renglón ya guardado: si esta llamada falla a propósito, el renglón se deshace y el archivo sigue cerrado.
create or replace function public.chat_admin_abrir_archivo(p_adjunto uuid)
  returns text language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_vista_admin(); v_a public.chat_adjuntos%rowtype;
begin
  select * into v_a from public.chat_adjuntos a where a.id = p_adjunto;
  if not found or not exists (select 1 from public.chat_lecturas_admin l
                  where l.admin_id = v_uid and l.conversacion_id = v_a.conversacion_id and l.dia = (now() at time zone 'America/Chicago')::date) then
    raise exception 'chat: abre primero la conversacion' using errcode = '55000';
  end if;
  perform public.chat_apunta(v_uid, v_a.conversacion_id, 'abrir_archivo',
    jsonb_build_object('adjunto', v_a.id, 'mensaje', v_a.mensaje_id, 'ruta', v_a.ruta, 'borrado', v_a.borrado_en is not null));
  return v_a.ruta;
end $$;
revoke all on function public.chat_admin_adjuntos(uuid), public.chat_admin_abrir_archivo(uuid) from public, anon;
grant execute on function public.chat_admin_adjuntos(uuid), public.chat_admin_abrir_archivo(uuid) to authenticated;

-- 8 · El almacén ---------------------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('chat-files', 'chat-files', false, 26214400, public.chat_tipos_de_archivo())
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- NINGUNA política para este cubo, a propósito: con la RLS encendida y sin política, el navegador no puede leer, subir, cambiar,
-- borrar ni firmar nada en él. La migración no toca storage.objects (ni crea ni quita políticas): no le toma ningún candado.
-- Si alguna política nombrara el cubo, las comprobaciones de abajo se paran y dicen cuál.

-- 9 · Comprobaciones: la migración falla si algo no quedó como dice arriba ---------------------------------------------
do $$
declare n int; v_malas text;
begin
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relname in ('chat_reacciones', 'chat_adjuntos', 'chat_hilos_seguidos', 'chat_archivos_subidos') and c.relrowsecurity;
  if n <> 4 then raise exception '443: RLS apagada en alguna tabla'; end if;
  select count(*) into n from information_schema.role_table_grants
   where grantee in ('authenticated', 'anon') and table_schema = 'public' and table_name in ('chat_reacciones', 'chat_adjuntos', 'chat_hilos_seguidos', 'chat_archivos_subidos')
     and (grantee = 'anon' or privilege_type <> 'SELECT' or table_name in ('chat_hilos_seguidos', 'chat_archivos_subidos'));
  if n <> 0 then raise exception '443: % permisos de tabla de mas', n; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('chat_reacciones', 'chat_adjuntos', 'chat_hilos_seguidos', 'chat_archivos_subidos');
  if n <> 2 then raise exception '443: las politicas de las tablas no son dos'; end if;
  -- Funciones: nada para anónimo, las internas tampoco para el navegador, y toda DEFINER con search_path vacío.
  select string_agg(p.proname, ', ') into v_malas from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname like 'chat\_%'
     and (has_function_privilege('anon', p.oid, 'execute')
          or (p.prosecdef and not coalesce(p.proconfig, '{}') @> array['search_path=""'])
          or (has_function_privilege('authenticated', p.oid, 'execute')
              and p.proname in ('chat_adjuntar_interno', 'chat_a_quien_avisar', 'chat_datos_de_hilo', 'chat_al_borrar_mensaje', 'chat_hilo_se_sigue_solo',
                                'chat_tipos_de_archivo', 'chat_extension_de', 'chat_conv_de_ruta', 'chat_huella_de_objeto', 'chat_archivo_revisado', 'chat_un_emoji')));
  if v_malas is not null then raise exception '443: funciones con permisos de mas: %', v_malas; end if;
  if (select p.prosecdef from pg_proc p where p.oid = 'public.chat_buscar(text,uuid,bigint,integer)'::regprocedure) then
    raise exception '443: chat_buscar no puede ser SECURITY DEFINER: se saltaria la politica de chat_mensajes';
  end if;
  if not has_function_privilege('service_role', 'public.chat_a_quien_avisar(uuid)', 'execute') then
    raise exception '443: el servidor no puede calcular a quien avisar';
  end if;
  if not has_table_privilege('service_role', 'public.chat_hilos_seguidos', 'select') then
    raise exception '443: el servidor (service_role) no puede leer chat_hilos_seguidos: no sabria si ya se leyo la respuesta antes de avisar';
  end if;
  if not has_table_privilege('service_role', 'public.chat_archivos_subidos', 'select')
     or not has_function_privilege('service_role', 'public.chat_huella_de_objeto(text)', 'execute')
     or not has_function_privilege('service_role', 'public.chat_archivo_revisado(text,boolean,text,bigint,text,text)', 'execute') then
    raise exception '443: el servidor (service_role) no puede leer chat_archivos_subidos o apuntar la revision: ningun archivo pasaria';
  end if;
  if exists (select 1 from unnest(public.chat_tipos_de_archivo()) t where public.chat_extension_de(t) is null) then
    raise exception '443: hay un tipo de archivo sin extension';
  end if;
  select count(*) into n from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('chat_reacciones', 'chat_adjuntos', 'chat_hilos_seguidos', 'chat_archivos_subidos');
  if n <> 0 then raise exception '443: una tabla nueva esta en supabase_realtime'; end if;
  -- El cubo: privado, con su tope y su lista; y storage.objects con RLS y sin ninguna política que lo nombre.
  if not exists (select 1 from storage.buckets b where b.id = 'chat-files' and not b.public and b.file_size_limit = 26214400
                    and b.allowed_mime_types = public.chat_tipos_de_archivo() and not (b.allowed_mime_types && array['text/html', 'image/svg+xml'])) then
    raise exception '443: el cubo no quedo privado y con limites';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'storage.objects'::regclass) then raise exception '443: storage.objects sin RLS'; end if;
  select string_agg(policyname, ', ') into v_malas from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and (coalesce(qual, '') || coalesce(with_check, '')) like '%chat-files%';
  if v_malas is not null then raise exception '443: el navegador no toca el cubo chat-files, y hay politicas que lo nombran: %', v_malas; end if;
  -- Las políticas se suman con «o»: una de otra aplicación que no diga de qué cubo habla abriría también este.
  select string_agg(policyname, ', ') into v_malas from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and permissive = 'PERMISSIVE' and roles && array['public', 'anon', 'authenticated']::name[]
     and (coalesce(qual, '') || coalesce(with_check, '')) not like '%bucket_id%';
  if v_malas is not null then raise exception '443: hay politicas de storage.objects sin cubo, que abririan chat-files: %', v_malas; end if;
end $$;

-- Para deshacer (en este orden; se pierden las reacciones, los archivos y quién sigue qué; los mensajes y sus hilos se quedan):
--   vaciar antes el cubo «chat-files» desde la pantalla del almacén;
--   delete from storage.buckets where id = 'chat-files';
--   drop trigger if exists chat_al_borrar_mensaje on public.chat_mensajes;
--   drop trigger if exists chat_hilo_se_sigue_solo on public.chat_mensajes;
--   drop trigger if exists chat_hilo_se_sigue_al_editar on public.chat_mensajes;
--   volver a crear chat_adjuntar_interno y chat_a_quien_avisar con el texto de la 441 (NO borrarlas: chat_enviar y el servidor las usan);
--   drop index if exists public.chat_mensajes_busca;
--   drop function if exists public.chat_parte_2(), public.chat_buscar(text, uuid, bigint, integer), public.chat_candidatos(text, uuid, bigint, integer),
--     public.chat_consulta(text), public.chat_para_buscar(text), public.chat_reaccionar(uuid, text), public.chat_hilos_de(uuid, bigint, bigint), public.chat_mis_hilos(), public.chat_marcar_hilo_leido(uuid, bigint),
--     public.chat_seguir_hilo(uuid, boolean), public.chat_datos_de_hilo(uuid), public.chat_hilo_se_sigue_solo(), public.chat_al_borrar_mensaje(),
--     public.chat_admin_adjuntos(uuid), public.chat_admin_abrir_archivo(uuid), public.chat_archivo_nuevo(uuid, text, bigint),
--     public.chat_archivo_revisado(text, boolean, text, bigint, text, text), public.chat_huella_de_objeto(text), public.chat_puede_leer_archivo(text), public.chat_extension_de(text),
--     public.chat_conv_de_ruta(text), public.chat_tipos_de_archivo(), public.chat_un_emoji(text);
--   drop table if exists public.chat_reacciones, public.chat_adjuntos, public.chat_hilos_seguidos, public.chat_archivos_subidos;
--   delete from public.schema_migrations where name = '443_chat_parte_2.sql';

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('443_chat_parte_2.sql', 'c6d381c4457fc1199e3f3fae07c5bb939f2f089d1834eb623ac6eeea744f48de') on conflict (name) do nothing;
