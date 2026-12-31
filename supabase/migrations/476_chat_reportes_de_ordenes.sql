-- =====================================================================================================================
-- 476 — iFloor Chat: el canal privado de reportes de órdenes y su bot. ESCRITA, SIN APLICAR.
--
-- Decisión del dueño (2026-12-31): en un canal privado se escribe «report ZZ770, Ana, Beto, no la metió a la app», iFloor
-- contesta con una tarjeta y, SOLO al pulsar Guardar, queda un reporte en el expediente de cada persona. Es interno: lo lee
-- quien es miembro del canal y nadie más (tampoco otro admin), y a la persona reportada no le llega nada.
--
-- Al aplicarla NO cambia nada a la vista: el canal no existe hasta que se corre chat_reportes_configura (abajo).
--
-- Qué añade:
--   · recruiting.hr_history: el kind 'employee_order_report', que se anula con motivo como las faltas de ventas (368), y dos
--     políticas RESTRICTIVE: lo lee solo un miembro del canal, y con la sesión de una persona no se escribe NUNCA.
--   · chat_reportes_canal: cuál es el canal (por su id, no por su nombre). Solo el servidor lo escribe.
--   · chat_reportes: lo que enseña cada tarjeta. Sin políticas ni permisos: se llega solo por las funciones.
--   · Tres candados en tablas del chat, porque «vista de administrador» deja a un admin que no es miembro leer y tocar un
--     canal privado: en este canal no puede abrirlo, ni leerlo, ni bajar sus archivos, ni meterse, ni hacerlo público.
--   · Se vuelve a crear, desde su definición EN VIVO (2026-12-31), chat_admin_conversaciones(): deja de listar este canal.
--
-- Reglas que cumple:
--   · El mensaje del bot no lleva ningún dato: en meta va el id del reporte y su versión. La tarjeta se lee aparte.
--   · No crea avisos, campana, push ni eventos en la orden. No toca roles de conexión ni ajustes de la base.
--   · Guardar es todo o nada, y repetirlo no duplica. Un gerente solo reporta a la gente de su tienda; un admin, a todos.
--   · Nada de esto se puede hacer desde «Cambiar usuario».
--
-- CÓMO SE ENCIENDE (una vez, con la llave de servicio; los ids van a mano y NO en el repo):
--   select public.chat_reportes_configura('<id del admin que lo crea>', array['<id 1>', '<id 2>']::uuid[]);
--
-- Para deshacer (los reportes ya guardados se quedan en hr_history, cerrados para todos, hasta que se decida qué hacer con ellos):
--   drop trigger if exists chat_reportes_sin_vista_admin on public.chat_lecturas_admin; drop trigger if exists chat_reportes_miembros on public.chat_miembros;
--   drop trigger if exists chat_reportes_privado on public.chat_conversaciones;
--   (antes de eso, si el canal existe: archivarlo o borrarlo, o un admin que no es miembro podría abrirlo)
--   quitar de chat_admin_conversaciones() su «where»;
--   drop policy hr_history_order_report_read on recruiting.hr_history; create policy hr_history_order_report_read on recruiting.hr_history
--     as restrictive for select using (kind <> 'employee_order_report');
--   drop function if exists public.chat_reporte_proponer(uuid, jsonb), public.chat_reporte_editar(uuid, jsonb, integer), public.chat_reporte_guardar(uuid, integer),
--     public.chat_reporte_cancelar(uuid), public.chat_reporte_ligar(uuid, uuid), public.chat_reporte_anular(uuid, text), public.chat_reportes_ver(uuid[]),
--     public.chat_reportes_lista(timestamptz, timestamptz, boolean), public.chat_reportes_gente(), public.chat_reportes_canal_id(), public.chat_reportes_configura(uuid, uuid[]),
--     public.chat_reporte_mueve(uuid), public.chat_reporte_datos(jsonb), public.chat_reporte_mio(uuid), public.chat_reportes_exige(), public.chat_reportes_miembro(),
--     public.chat_reportes_alcance(uuid), public.chat_reportes_candado();
--   drop table if exists public.chat_reportes, public.chat_reportes_canal;
--   delete from public.schema_migrations where name = '476_chat_reportes_de_ordenes.sql';
-- =====================================================================================================================

set local lock_timeout = '5s';

do $pre$
declare r record; v_huella text;
begin
  if to_regprocedure('public.chat_bot_publica(uuid,text,jsonb)') is null then raise exception '476: falta la 455'; end if;
  if not exists (select 1 from information_schema.columns c where c.table_schema = 'recruiting' and c.table_name = 'hr_history' and c.column_name = 'voided_reason') then
    raise exception '476: falta la 368';
  end if;
  -- Las piezas de las que depende que esto sea privado. Si otra migración las cambió, se para y se revisa.
  for r in select * from (values
      ('public.chat_sesion_propia()',                              'b8d521dd935f96e5bb17cbc9b5bb8cba'),
      ('public.chat_puede_usar(uuid)',                             '88a4e872974b11f65e1b16e9421a78aa'),
      ('public.chat_exige_escritor()',                             '64bd8e3bb923065f304013fe2e178e78'),
      ('public.chat_es_miembro(uuid)',                             '6eebc62cb65814e7204ff4a52aabe03e'),
      ('public.chat_legibles()',                                   '485bd34b37b1a48518548e0c7a53a721'),
      ('public.chat_bot_publica(uuid,text,jsonb)',                 '4f902a36ad3b83eab6d9a4e5cda887f9'),
      ('public.chat_admin_abrir(uuid)',                            '9c08f173699c741240551c00585c6553'),
      ('public.chat_admin_mensajes(uuid,bigint,integer)',          'd8d768e7b4a1a0c1d0a93eac6f00bc60'),
      ('public.chat_admin_adjuntos(uuid)',                         'fa23f1421342158232a7c677127b4188'),
      ('public.chat_admin_abrir_archivo(uuid)',                    '4bc9416253a93f1459d9a4f916c1f61b'),
      ('public.chat_puede_leer_archivo(text)',                     '3385315174346f9f894bafb97f72f786'),
      ('public.chat_miembros_de_canal(uuid,uuid[],uuid[])',        '670cae00413182b07a92662ab6279a70'),
      ('public.chat_editar_canal(uuid,jsonb)',                     '92e4bf30604f7f805acc5bcfc26da262')) x(f, h) loop
    if to_regprocedure(r.f) is null then raise exception '476: falta %', r.f; end if;
    select md5(replace(p.prosrc, chr(13), '')) into v_huella from pg_proc p where p.oid = r.f::regprocedure;
    if v_huella <> r.h then raise exception '476: % ya no es la que habia al escribir esta: hay que revisarla', r.f; end if;
  end loop;
  -- La que se vuelve a crear: la de antes, o la de esta misma migración si se repite.
  if (select md5(replace(p.prosrc, chr(13), '')) <> '758818456f48e39aebb3ab2e6234885d' and position('476:' in p.prosrc) = 0 from pg_proc p where p.oid = 'public.chat_admin_conversaciones()'::regprocedure) then
    raise exception '476: chat_admin_conversaciones ya no es la que habia al escribir esta: hay que revisarla';
  end if;
end $pre$;

-- 1 · Tablas ------------------------------------------------------------------------------------------------------------

create table if not exists public.chat_reportes_canal (
  id              smallint primary key default 1 check (id = 1),
  conversacion_id uuid not null unique references public.chat_conversaciones(id),
  creado_en       timestamptz not null default now()
);

create table if not exists public.chat_reportes (
  id                  uuid primary key default gen_random_uuid(),
  conversacion_id     uuid not null references public.chat_conversaciones(id),
  origen_id           uuid not null unique references public.chat_mensajes(id),   -- el mensaje que lo pidió: uno por mensaje
  tarjeta_id          uuid not null unique references public.chat_mensajes(id),   -- el mensaje de iFloor
  autor_id            uuid references public.profiles(id) on delete set null,
  autor_nombre        text not null,
  estado              text not null default 'por_confirmar' check (estado in ('por_confirmar', 'guardado', 'cancelado')),
  version             integer not null default 1,
  tipo                text not null check (tipo in ('duplicate_order', 'wrong_address', 'not_rescheduling', 'bad_delivery', 'wrong_phone', 'wrong_material',
                        'last_minute_change', 'cancellation', 'order_not_entered', 'entered_late', 'missing_information', 'other')),
  texto               text not null check (char_length(texto) <= 2000),
  pendiente           boolean not null default false,                             -- la orden aún no tiene número
  orden_id            uuid references public.deliveries(id) on delete set null,
  orden_texto         text check (char_length(orden_texto) <= 80),                -- su código; o lo que se escribió, si no se encontró
  orden_fecha         date,
  orden_tienda        text,
  personas            jsonb not null default '[]'::jsonb,                         -- [{ escrito, id, historial }]
  creado_en           timestamptz not null default now(),
  guardado_en         timestamptz,
  guardado_por        uuid references public.profiles(id) on delete set null,
  guardado_por_nombre text,
  check (not (pendiente and orden_id is not null))
);
create index if not exists chat_reportes_orden_idx on public.chat_reportes (orden_id) where orden_id is not null;

alter table public.chat_reportes_canal enable row level security;
alter table public.chat_reportes enable row level security;
revoke all on public.chat_reportes_canal, public.chat_reportes from public, anon, authenticated;

-- 2 · Quién ---------------------------------------------------------------------------------------------------------------

-- ¿Soy miembro del canal de los reportes, con mi propia sesión y con el chat encendido para mí? Es la llave de todo lo de aquí.
create or replace function public.chat_reportes_miembro() returns boolean
  language sql stable security definer set search_path = '' as $$
  select coalesce(public.chat_puede_usar((select auth.uid())) and exists (select 1 from public.chat_reportes_canal k where public.chat_es_miembro(k.conversacion_id)), false);
$$;

create or replace function public.chat_reportes_exige() returns uuid
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_escritor();
begin
  if not public.chat_reportes_miembro() then raise exception 'chat: ese canal no es tuyo' using errcode = '42501'; end if;
  return v_uid;
end $$;

-- A quién puede reportar esa persona: el admin a todos los activos; el gerente a los de SU tienda (sin tienda, a nadie); los
-- demás, a nadie. La tienda de alguien con cuenta es la de su cuenta (como en Empleados); sin ella, la de su expediente.
create or replace function public.chat_reportes_alcance(p_uid uuid) returns table (id uuid, nombre text, tienda text, puesto text)
  language sql stable security definer set search_path = '' as $$
  with yo as (select p.role, nullif(lower(btrim(p.store)), '') as tienda from public.profiles p where p.id = p_uid and p.left_at is null),
  gente as (
    select f.id, f.full_name, coalesce(nullif(btrim(p.store), ''), nullif(btrim(d.base_store), ''), nullif(btrim(f.store), '')) as tienda, nullif(btrim(f.job_title), '') as puesto
      from recruiting.employee_files f left join public.profiles p on p.id = f.profile_id left join public.driver_settings d on d.profile_id = f.profile_id
     where f.date_left is null and p.left_at is null and nullif(btrim(f.full_name), '') is not null)
  select g.id, btrim(g.full_name), g.tienda, g.puesto from gente g cross join yo
   where yo.role = 'admin' or (yo.role = 'manager' and yo.tienda is not null and lower(g.tienda) = yo.tienda);
$$;

-- 3 · Los candados del canal ------------------------------------------------------------------------------------------------

create or replace function public.chat_reportes_candado() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'chat_lecturas_admin' then
    -- Esta fila es lo primero que deja un admin que entra SIN ser miembro (chat_admin_abrir, chat_editar_canal, chat_miembros_de_canal),
    -- y sin ella no se leen ni sus mensajes ni sus archivos. Aquí no se le deja escribirla.
    if exists (select 1 from public.chat_reportes_canal k where k.conversacion_id = new.conversacion_id) then
      raise exception 'chat: ese canal no se abre desde la vista de administrador' using errcode = '42501';
    end if;
  elsif tg_table_name = 'chat_miembros' then
    -- Solo mete gente quien ya está dentro (o el servidor, que no trae persona).
    if exists (select 1 from public.chat_reportes_canal k where k.conversacion_id = new.conversacion_id)
       and (select auth.uid()) is not null and not public.chat_es_miembro(new.conversacion_id) then
      raise exception 'chat: solo un miembro mete a otro en ese canal' using errcode = '42501';
    end if;
  elsif new.tipo <> 'canal' or not new.privado or new.es_general then
    if exists (select 1 from public.chat_reportes_canal k where k.conversacion_id = new.id) then
      raise exception 'chat: ese canal es privado siempre' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists chat_reportes_sin_vista_admin on public.chat_lecturas_admin;
create trigger chat_reportes_sin_vista_admin before insert or update on public.chat_lecturas_admin for each row execute function public.chat_reportes_candado();
drop trigger if exists chat_reportes_miembros on public.chat_miembros;
create trigger chat_reportes_miembros before insert or update of conversacion_id, user_id on public.chat_miembros for each row execute function public.chat_reportes_candado();
drop trigger if exists chat_reportes_privado on public.chat_conversaciones;
create trigger chat_reportes_privado before update of privado, tipo, es_general on public.chat_conversaciones for each row execute function public.chat_reportes_candado();

CREATE OR REPLACE FUNCTION public.chat_admin_conversaciones()
 RETURNS TABLE(conversacion_id uuid, tipo text, privado boolean, nombre text, miembros uuid[], mensajes bigint, ultimo_en timestamp with time zone, soy_miembro boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := public.chat_exige_vista_admin();
begin
  return query
    select c.id, c.tipo, c.privado, c.nombre,
           (select array_agg(x.user_id order by x.user_id) from public.chat_miembros x where x.conversacion_id = c.id),
           (select count(*) from public.chat_mensajes m where m.conversacion_id = c.id),
           (select max(m.creado_en) from public.chat_mensajes m where m.conversacion_id = c.id),
           exists (select 1 from public.chat_miembros x where x.conversacion_id = c.id and x.user_id = v_uid)
      from public.chat_conversaciones c
     -- 476: el canal de los reportes no sale en la lista de quien no es miembro, ni siquiera de un admin.
     where not exists (select 1 from public.chat_reportes_canal k where k.conversacion_id = c.id)
        or exists (select 1 from public.chat_miembros x where x.conversacion_id = c.id and x.user_id = v_uid);
end $function$;

-- 4 · El expediente -----------------------------------------------------------------------------------------------------------

-- Los dos CHECK se arman desde el que hay EN VIVO, para no perder un kind que otra migración haya añadido.
do $kinds$
declare v_def text; v_nuevo text;
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c where c.conrelid = 'recruiting.hr_history'::regclass and c.conname = 'hr_history_kind_check';
  if v_def is null then raise exception '476: hr_history no tiene su check de kind'; end if;
  if position('employee_order_report' in v_def) = 0 then
    v_nuevo := replace(v_def, '''employee_sales_fault''::text', '''employee_sales_fault''::text, ''employee_order_report''::text');
    if v_nuevo = v_def then raise exception '476: el check de kind no es el esperado'; end if;
    alter table recruiting.hr_history drop constraint hr_history_kind_check;
    execute 'alter table recruiting.hr_history add constraint hr_history_kind_check ' || v_nuevo;
  end if;
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c where c.conrelid = 'recruiting.hr_history'::regclass and c.conname = 'hr_history_voided_check';
  if v_def is null then raise exception '476: hr_history no tiene su check de anulado'; end if;
  if position('employee_order_report' in v_def) = 0 then
    v_nuevo := replace(v_def, '(kind = ''employee_sales_fault''::text)', '(kind = any (array[''employee_sales_fault''::text, ''employee_order_report''::text]))');
    if v_nuevo = v_def then raise exception '476: el check de anulado no es el esperado'; end if;
    alter table recruiting.hr_history drop constraint hr_history_voided_check;
    execute 'alter table recruiting.hr_history add constraint hr_history_voided_check ' || v_nuevo;
  end if;
end $kinds$;

create index if not exists hr_history_order_report_at on recruiting.hr_history (at desc) where kind = 'employee_order_report';
-- El mismo reporte no puede quedar dos veces en el expediente de la misma persona, pase lo que pase.
create unique index if not exists hr_history_order_report_uno on recruiting.hr_history ((data ->> 'report_id'), employee_id) where kind = 'employee_order_report';

drop policy if exists hr_history_order_report_read on recruiting.hr_history;
create policy hr_history_order_report_read on recruiting.hr_history as restrictive for select
  using (kind <> 'employee_order_report' or (select public.chat_reportes_miembro()));
-- Un reporte solo lo escribe chat_reporte_guardar. Con la sesión de alguien, ni de RR. HH. ni admin.
drop policy if exists hr_history_order_report_insert on recruiting.hr_history;
create policy hr_history_order_report_insert on recruiting.hr_history as restrictive for insert with check (kind <> 'employee_order_report');
drop policy if exists hr_history_order_report_update on recruiting.hr_history;
create policy hr_history_order_report_update on recruiting.hr_history as restrictive for update using (kind <> 'employee_order_report') with check (kind <> 'employee_order_report');
drop policy if exists hr_history_order_report_delete on recruiting.hr_history;
create policy hr_history_order_report_delete on recruiting.hr_history as restrictive for delete using (kind <> 'employee_order_report');

-- 5 · Leer -----------------------------------------------------------------------------------------------------------------

/* El id del canal, para quien es miembro; null para los demás. La web no enseña nada de esto si no lo recibe. */
create or replace function public.chat_reportes_canal_id() returns uuid
  language sql stable security definer set search_path = '' as $$
  select k.conversacion_id from public.chat_reportes_canal k where public.chat_reportes_miembro();
$$;

create or replace function public.chat_reportes_gente() returns table (id uuid, nombre text, tienda text, puesto text)
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige();
begin
  return query select a.id, a.nombre, a.tienda, a.puesto from public.chat_reportes_alcance(v_uid) a order by a.nombre, a.id;
end $$;

/* Tarjetas, por el id del reporte, el de la tarjeta o el del mensaje que lo pidió. */
create or replace function public.chat_reportes_ver(p_ids uuid[]) returns setof jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige();
begin
  if cardinality(coalesce(p_ids, '{}')) > 200 then raise exception 'chat: demasiados a la vez' using errcode = '22023'; end if;
  return query
    select jsonb_build_object('id', r.id, 'conversacion_id', r.conversacion_id, 'origen_id', r.origen_id, 'tarjeta_id', r.tarjeta_id, 'autor_id', r.autor_id, 'autor_nombre', r.autor_nombre,
        'estado', r.estado, 'version', r.version, 'tipo', r.tipo, 'texto', r.texto, 'pendiente', r.pendiente, 'orden_id', r.orden_id, 'orden_texto', r.orden_texto, 'orden_fecha', r.orden_fecha,
        'creado_en', r.creado_en, 'guardado_en', r.guardado_en, 'guardado_por_nombre', r.guardado_por_nombre, 'puedo', r.autor_id is not distinct from v_uid or public.is_admin(),
        'fotos', (select count(*) from public.chat_adjuntos a where a.mensaje_id = r.origen_id and a.borrado_en is null),
        'personas', (select coalesce(jsonb_agg(jsonb_build_object('escrito', x.p ->> 'escrito', 'id', x.p ->> 'id', 'nombre', coalesce(h.employee_name, btrim(f.full_name)),
              'historial', h.id, 'anulado_en', h.voided_at, 'anulado_por', h.voided_by_name, 'anulado_motivo', h.voided_reason) order by x.n), '[]'::jsonb)
            from jsonb_array_elements(r.personas) with ordinality x(p, n)
            left join recruiting.employee_files f on f.id = (x.p ->> 'id')::uuid
            left join recruiting.hr_history h on h.id = (x.p ->> 'historial')::uuid and h.kind = 'employee_order_report'))
      from public.chat_reportes r where r.id = any(p_ids) or r.tarjeta_id = any(p_ids) or r.origen_id = any(p_ids);
end $$;

/* Los reportes guardados, uno por persona, del más nuevo al más viejo; también los anulados. Con p_pendientes, los que siguen sin orden y sin anular. */
create or replace function public.chat_reportes_lista(p_desde timestamptz default null, p_hasta timestamptz default null, p_pendientes boolean default false)
  returns table (historial_id uuid, reporte_id uuid, tarjeta_id uuid, en timestamptz, empleado_id uuid, empleado text, tipo text, texto text, orden_id uuid, orden_texto text,
                 orden_fecha date, pendiente boolean, autor_nombre text, fotos integer, anulado_en timestamptz, anulado_motivo text)
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.chat_reportes_exige();
  return query
    select h.id, r.id, r.tarjeta_id, h.at, h.employee_id, h.employee_name, r.tipo, r.texto, r.orden_id, r.orden_texto, r.orden_fecha, r.pendiente, r.autor_nombre,
           (select count(*)::int from public.chat_adjuntos a where a.mensaje_id = r.origen_id and a.borrado_en is null), h.voided_at, h.voided_reason
      from recruiting.hr_history h join public.chat_reportes r on r.id = (h.data ->> 'report_id')::uuid
     where h.kind = 'employee_order_report' and (p_desde is null or h.at >= p_desde) and (p_hasta is null or h.at < p_hasta)
       and (not coalesce(p_pendientes, false) or (r.pendiente and h.voided_at is null))
     order by h.at desc, h.employee_name limit 1000;
end $$;

-- 6 · Escribir ---------------------------------------------------------------------------------------------------------------
-- Las que cambian algo devuelven a quién señalar (los miembros que usan el chat), como las demás del chat.

/* Lo que manda la web, comprobado y con los datos de la orden leídos aquí. Una persona que quien llama no puede reportar no pasa. */
create or replace function public.chat_reporte_datos(p_datos jsonb) returns public.chat_reportes
  language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige(); v public.chat_reportes; v_ids uuid[];
begin
  if not exists (select 1 from public.profiles p where p.id = v_uid and (p.role = 'admin' or (p.role = 'manager' and nullif(btrim(p.store), '') is not null))) then
    raise exception 'chat: no puedes reportar' using errcode = '42501';
  end if;
  v.tipo := p_datos ->> 'tipo';
  v.texto := left(btrim(coalesce(p_datos ->> 'texto', '')), 2000);
  v.pendiente := coalesce((p_datos ->> 'pendiente')::boolean, false);
  v.orden_id := (p_datos ->> 'orden_id')::uuid;
  v.orden_texto := nullif(left(btrim(coalesce(p_datos ->> 'orden_texto', '')), 80), '');
  if v.pendiente then v.orden_id := null; v.orden_texto := null; end if;
  if v.orden_id is not null then
    select coalesce(d.order_code, '#' || d.order_no) || coalesce('-' || d.order_suffix, ''), d.delivery_date, d.store into v.orden_texto, v.orden_fecha, v.orden_tienda
      from public.deliveries d where d.id = v.orden_id and d.is_training is not true;
    if not found then raise exception 'chat: esa orden no existe' using errcode = '22023'; end if;
  end if;
  if jsonb_typeof(p_datos -> 'personas') is distinct from 'array' or jsonb_array_length(p_datos -> 'personas') > 20 then
    raise exception 'chat: personas no valido' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('escrito', left(btrim(coalesce(x.p ->> 'escrito', '')), 80), 'id', (x.p ->> 'id')::uuid) order by x.n), '[]'::jsonb),
         coalesce(array_agg((x.p ->> 'id')::uuid) filter (where x.p ->> 'id' is not null), '{}')
    into v.personas, v_ids from jsonb_array_elements(p_datos -> 'personas') with ordinality x(p, n);
  if cardinality(v_ids) <> (select count(distinct u) from unnest(v_ids) u) then raise exception 'chat: la misma persona dos veces' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_ids) u where u not in (select a.id from public.chat_reportes_alcance(v_uid) a)) then
    raise exception 'chat: a esa persona no la puedes reportar' using errcode = '42501';
  end if;
  return v;
end $$;

/* El reporte, bloqueado, si quien llama puede moverlo: quien lo escribió, o un admin que sea miembro. */
create or replace function public.chat_reporte_mio(p_id uuid) returns public.chat_reportes
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige(); v public.chat_reportes;
begin
  select * into v from public.chat_reportes r where r.id = p_id for update;
  if not found then raise exception 'chat: ese reporte no existe' using errcode = '22023'; end if;
  if v.autor_id is distinct from v_uid and not public.is_admin() then raise exception 'chat: ese reporte no es tuyo' using errcode = '42501'; end if;
  if exists (select 1 from public.chat_conversaciones c where c.id = v.conversacion_id and c.archivado_en is not null) then
    raise exception 'chat: conversacion archivada' using errcode = '22023';
  end if;
  return v;
end $$;

/* Sube la versión y la deja en el mensaje de iFloor: con la señal de siempre («cambio»), los demás releen la tarjeta. */
create or replace function public.chat_reporte_mueve(p_id uuid) returns uuid[]
  language plpgsql security definer set search_path = '' as $$
declare v public.chat_reportes;
begin
  update public.chat_reportes r set version = r.version + 1 where r.id = p_id returning * into v;
  update public.chat_mensajes m set meta = jsonb_build_object('bot', jsonb_build_object('aviso', 'reporte', 'reporte', v.id, 'v', v.version)) where m.id = v.tarjeta_id;
  return (select coalesce(array_agg(x.user_id), '{}') from public.chat_miembros x where x.conversacion_id = v.conversacion_id and public.chat_puede_usar(x.user_id));
end $$;

/* La tarjeta para confirmar un mensaje MÍO del canal. Repetirlo devuelve la misma, y a nadie a quien señalar. */
create or replace function public.chat_reporte_proponer(p_mensaje uuid, p_datos jsonb)
  returns table (reporte_id uuid, tarjeta uuid, tarjeta_seq bigint, conversacion uuid, senal uuid[])
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige(); v_conv uuid := public.chat_reportes_canal_id(); v public.chat_reportes; v_tarjeta uuid; v_nombre text;
begin
  perform 1 from public.chat_mensajes m where m.id = p_mensaje and m.conversacion_id = v_conv and m.autor_id = v_uid and m.hilo_de is null and m.borrado_en is null for update;
  if not found then raise exception 'chat: ese mensaje no es un reporte tuyo' using errcode = '22023'; end if;
  select * into v from public.chat_reportes r where r.origen_id = p_mensaje;
  if not found then
    v := public.chat_reporte_datos(p_datos);
    v.id := gen_random_uuid();
    v_tarjeta := public.chat_bot_publica(v_conv, 'Order report · Reporte de orden', jsonb_build_object('bot', jsonb_build_object('aviso', 'reporte', 'reporte', v.id, 'v', 1)));
    if v_tarjeta is null then raise exception 'chat: demasiados reportes seguidos' using errcode = '54000'; end if;
    select coalesce(nullif(btrim(p.full_name), ''), '?') into v_nombre from public.profiles p where p.id = v_uid;
    insert into public.chat_reportes (id, conversacion_id, origen_id, tarjeta_id, autor_id, autor_nombre, tipo, texto, pendiente, orden_id, orden_texto, orden_fecha, orden_tienda, personas)
      values (v.id, v_conv, p_mensaje, v_tarjeta, v_uid, v_nombre, v.tipo, v.texto, v.pendiente, v.orden_id, v.orden_texto, v.orden_fecha, v.orden_tienda, v.personas);
    return query select v.id, m.id, m.seq, v_conv, (select coalesce(array_agg(x.user_id), '{}') from public.chat_miembros x where x.conversacion_id = v_conv and public.chat_puede_usar(x.user_id))
      from public.chat_mensajes m where m.id = v_tarjeta;
  else
    return query select v.id, m.id, m.seq, v_conv, '{}'::uuid[] from public.chat_mensajes m where m.id = v.tarjeta_id;
  end if;
end $$;

/* p_version: la que se tiene delante. Si otro la cambió, no se pisa. */
create or replace function public.chat_reporte_editar(p_id uuid, p_datos jsonb, p_version integer) returns uuid[]
  language plpgsql security definer set search_path = '' as $$
declare v public.chat_reportes := public.chat_reporte_mio(p_id); n public.chat_reportes;
begin
  if v.estado <> 'por_confirmar' then raise exception 'chat: ese reporte ya no se edita' using errcode = '22023'; end if;
  if v.version is distinct from p_version then raise exception 'chat: la tarjeta cambio' using errcode = '22023'; end if;
  n := public.chat_reporte_datos(p_datos);
  update public.chat_reportes r set tipo = n.tipo, texto = n.texto, pendiente = n.pendiente, orden_id = n.orden_id, orden_texto = n.orden_texto,
         orden_fecha = n.orden_fecha, orden_tienda = n.orden_tienda, personas = n.personas where r.id = p_id;
  return public.chat_reporte_mueve(p_id);
end $$;

/* Uno por persona en su expediente, todos o ninguno. Repetirlo no hace nada. */
create or replace function public.chat_reporte_guardar(p_id uuid, p_version integer) returns uuid[]
  language plpgsql security definer set search_path = '' as $$
declare v public.chat_reportes := public.chat_reporte_mio(p_id); v_uid uuid := (select auth.uid()); v_yo text; v_personas jsonb := '[]'; v_fotos jsonb; r record; v_h uuid;
begin
  if v.estado = 'guardado' then return '{}'; end if;
  if v.estado <> 'por_confirmar' then raise exception 'chat: ese reporte se cancelo' using errcode = '22023'; end if;
  if v.version is distinct from p_version then raise exception 'chat: la tarjeta cambio' using errcode = '22023'; end if;
  if v.texto = '' or not (v.pendiente or v.orden_id is not null) or jsonb_array_length(v.personas) = 0
     or exists (select 1 from jsonb_array_elements(v.personas) p where p ->> 'id' is null) then
    raise exception 'chat: al reporte le falta algo' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(p.full_name), ''), '?') into v_yo from public.profiles p where p.id = v_uid;
  select coalesce(jsonb_agg(a.id order by a.orden), '[]'::jsonb) into v_fotos from public.chat_adjuntos a where a.mensaje_id = v.origen_id and a.borrado_en is null;
  for r in select x.p, a.id, a.nombre, a.tienda from jsonb_array_elements(v.personas) with ordinality x(p, n)
             left join public.chat_reportes_alcance(v_uid) a on a.id = (x.p ->> 'id')::uuid order by x.n loop
    -- Se fue, o ya no es de mi tienda, desde que se escribió la tarjeta.
    if r.id is null then raise exception 'chat: a esa persona no la puedes reportar' using errcode = '42501'; end if;
    insert into recruiting.hr_history (kind, employee_id, employee_name, actor_id, actor_name, reason, data)
      values ('employee_order_report', r.id, r.nombre, v.autor_id, v.autor_nombre, v.texto,
        jsonb_build_object('report_id', v.id, 'report_type', v.tipo, 'pending', v.pendiente, 'delivery_id', v.orden_id, 'order_label', v.orden_texto, 'order_date', v.orden_fecha,
          'order_store', v.orden_tienda, 'store', r.tienda, 'conversation_id', v.conversacion_id, 'message_id', v.origen_id, 'card_id', v.tarjeta_id, 'photos', v_fotos,
          'saved_by', v_uid, 'saved_by_name', v_yo))
      returning id into v_h;
    v_personas := v_personas || jsonb_build_array(r.p || jsonb_build_object('historial', v_h));
  end loop;
  update public.chat_reportes x set estado = 'guardado', personas = v_personas, guardado_en = now(), guardado_por = v_uid, guardado_por_nombre = v_yo where x.id = p_id;
  return public.chat_reporte_mueve(p_id);
end $$;

create or replace function public.chat_reporte_cancelar(p_id uuid) returns uuid[]
  language plpgsql security definer set search_path = '' as $$
declare v public.chat_reportes := public.chat_reporte_mio(p_id);
begin
  if v.estado = 'cancelado' then return '{}'; end if;
  if v.estado <> 'por_confirmar' then raise exception 'chat: ya esta guardado; se anula' using errcode = '22023'; end if;
  update public.chat_reportes r set estado = 'cancelado' where r.id = p_id;
  return public.chat_reporte_mueve(p_id);
end $$;

/* La orden de un reporte que quedó pendiente: vale para todas sus personas. */
create or replace function public.chat_reporte_ligar(p_id uuid, p_orden uuid) returns uuid[]
  language plpgsql security definer set search_path = '' as $$
declare v public.chat_reportes := public.chat_reporte_mio(p_id); v_texto text; v_fecha date; v_tienda text;
begin
  if v.orden_id = p_orden then return '{}'; end if;
  if v.estado = 'cancelado' or not v.pendiente then raise exception 'chat: ese reporte no esta pendiente de orden' using errcode = '22023'; end if;
  select coalesce(d.order_code, '#' || d.order_no) || coalesce('-' || d.order_suffix, ''), d.delivery_date, d.store into v_texto, v_fecha, v_tienda
    from public.deliveries d where d.id = p_orden and d.is_training is not true;
  if not found then raise exception 'chat: esa orden no existe' using errcode = '22023'; end if;
  update public.chat_reportes r set pendiente = false, orden_id = p_orden, orden_texto = v_texto, orden_fecha = v_fecha, orden_tienda = v_tienda where r.id = p_id;
  update recruiting.hr_history h set data = h.data || jsonb_build_object('pending', false, 'delivery_id', p_orden, 'order_label', v_texto, 'order_date', v_fecha, 'order_store', v_tienda, 'linked_at', now())
   where h.kind = 'employee_order_report' and h.id in (select (p ->> 'historial')::uuid from jsonb_array_elements(v.personas) p);
  return public.chat_reporte_mueve(p_id);
end $$;

/* Anula el de UNA persona, con motivo. La fila se queda. */
create or replace function public.chat_reporte_anular(p_historial uuid, p_motivo text) returns table (tarjeta uuid, conversacion uuid, senal uuid[])
  language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_reportes_exige(); v public.chat_reportes; v_senal uuid[] := '{}';
begin
  if coalesce(char_length(btrim(p_motivo)), 0) not between 1 and 500 then raise exception 'chat: falta el motivo' using errcode = '22023'; end if;
  select x.* into v from public.chat_reportes x join recruiting.hr_history h on h.kind = 'employee_order_report' and (h.data ->> 'report_id')::uuid = x.id where h.id = p_historial;
  if not found then raise exception 'chat: ese reporte no existe' using errcode = '22023'; end if;
  v := public.chat_reporte_mio(v.id);
  update recruiting.hr_history h set voided_at = now(), voided_by = v_uid, voided_reason = btrim(p_motivo),
         voided_by_name = (select coalesce(nullif(btrim(p.full_name), ''), '?') from public.profiles p where p.id = v_uid)
   where h.id = p_historial and h.voided_at is null;
  if found then v_senal := public.chat_reporte_mueve(v.id); end if;
  return query select v.tarjeta_id, v.conversacion_id, v_senal;
end $$;

-- 7 · Encenderlo: solo el servidor ----------------------------------------------------------------------------------------

/* Crea el canal privado «order-reports» con esas personas y lo deja apartado. Si ya hay uno, devuelve su id y no toca nada. */
create or replace function public.chat_reportes_configura(p_admin uuid, p_miembros uuid[]) returns uuid
  language plpgsql security definer set search_path = '' as $$
declare v_conv uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat:reportes', 0));
  select k.conversacion_id into v_conv from public.chat_reportes_canal k;
  if found then return v_conv; end if;
  if not exists (select 1 from public.profiles p where p.id = p_admin and p.role = 'admin' and p.left_at is null) or not (p_admin = any(coalesce(p_miembros, '{}'))) then
    raise exception '476: quien lo crea tiene que ser un admin activo y estar en la lista';
  end if;
  if (select count(*) from public.profiles p where p.id = any(p_miembros) and p.left_at is null) <> (select count(distinct u) from unnest(p_miembros) u) then
    raise exception '476: alguna de esas personas no existe o ya no trabaja aqui';
  end if;
  insert into public.chat_conversaciones (tipo, privado, nombre, tema, creado_por)
    values ('canal', true, 'order-reports', 'report FZ000, name, what happened · reporte FZ000, nombre, qué pasó', p_admin) returning id into v_conv;
  insert into public.chat_reportes_canal (conversacion_id) values (v_conv);
  insert into public.chat_miembros (conversacion_id, user_id, agregado_por) select v_conv, u, p_admin from (select distinct unnest(p_miembros) as u) x;
  perform public.chat_apunta(p_admin, v_conv, 'crear_canal', jsonb_build_object('reportes', true, 'privado', true));
  return v_conv;
end $$;

-- 8 · Permisos y comprobaciones ----------------------------------------------------------------------------------------------

revoke all on function public.chat_reportes_miembro(), public.chat_reportes_exige(), public.chat_reportes_alcance(uuid), public.chat_reportes_candado(), public.chat_reportes_canal_id(),
  public.chat_reportes_gente(), public.chat_reportes_ver(uuid[]), public.chat_reportes_lista(timestamptz, timestamptz, boolean), public.chat_reporte_datos(jsonb), public.chat_reporte_mio(uuid),
  public.chat_reporte_mueve(uuid), public.chat_reporte_proponer(uuid, jsonb), public.chat_reporte_editar(uuid, jsonb, integer), public.chat_reporte_guardar(uuid, integer),
  public.chat_reporte_cancelar(uuid), public.chat_reporte_ligar(uuid, uuid), public.chat_reporte_anular(uuid, text), public.chat_reportes_configura(uuid, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.chat_reportes_miembro(), public.chat_reportes_canal_id(), public.chat_reportes_gente(), public.chat_reportes_ver(uuid[]),
  public.chat_reportes_lista(timestamptz, timestamptz, boolean), public.chat_reporte_proponer(uuid, jsonb), public.chat_reporte_editar(uuid, jsonb, integer), public.chat_reporte_guardar(uuid, integer),
  public.chat_reporte_cancelar(uuid), public.chat_reporte_ligar(uuid, uuid), public.chat_reporte_anular(uuid, text) to authenticated;
grant execute on function public.chat_reportes_configura(uuid, uuid[]) to service_role;

do $chk$
declare f text; t text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'chat\_reporte%' loop
    if has_function_privilege('anon', f, 'execute') then raise exception '476: anon puede ejecutar %', f; end if;
  end loop;
  foreach f in array array['public.chat_reportes_alcance(uuid)', 'public.chat_reporte_datos(jsonb)', 'public.chat_reporte_mio(uuid)', 'public.chat_reporte_mueve(uuid)', 'public.chat_reportes_configura(uuid,uuid[])'] loop
    if has_function_privilege('authenticated', f, 'execute') then raise exception '476: el navegador puede ejecutar %', f; end if;
  end loop;
  if has_function_privilege('anon', 'public.chat_admin_conversaciones()', 'execute') then raise exception '476: anon puede ejecutar chat_admin_conversaciones'; end if;
  foreach t in array array['public.chat_reportes', 'public.chat_reportes_canal'] loop
    if has_table_privilege('authenticated', t, 'select, insert, update, delete') or has_table_privilege('anon', t, 'select, insert, update, delete') then raise exception '476: el navegador llega a %', t; end if;
  end loop;
  if exists (select 1 from pg_publication_tables p where p.tablename in ('chat_reportes', 'chat_reportes_canal', 'hr_history')) then raise exception '476: esto no va en tiempo real'; end if;
  if (select count(*) from pg_policy p where p.polrelid = 'recruiting.hr_history'::regclass and not p.polpermissive and p.polname like 'hr\_history\_order\_report\_%') <> 4 then
    raise exception '476: faltan politicas en hr_history';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'recruiting.hr_history'::regclass) then raise exception '476: hr_history no lleva RLS'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('476_chat_reportes_de_ordenes.sql', '6324edad10ff03ab121cdbd457b2cfb2a106c988a24460ca26fdc3b4179b4a07') on conflict (name) do nothing;
