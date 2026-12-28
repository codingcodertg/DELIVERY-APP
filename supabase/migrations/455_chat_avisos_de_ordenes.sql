-- =====================================================================================================================
-- 455 — iFloor Chat: canales por tienda, canal «avisos-entregas» y los avisos de órdenes que publica iFloor. ESCRITA, SIN APLICAR.
--
-- Decisión del dueño (2026-12-27): los avisos de órdenes van a un solo canal; al empezar, rechazada, anulada y «no salió en
-- su día», más dos resúmenes al día en el canal de cada tienda; los canales de tienda son privados.
--
-- Al aplicarla NO cambia nada: no crea canales, no mete a nadie, no publica. Todo nace apagado. Un admin, desde Ajustes del
-- chat, ve quién entra en cada canal y quién queda sin tienda, los crea, y enciende cada aviso por separado.
--
-- Qué añade (todo nuevo; no vuelve a crear ninguna función existente ni pone disparadores en las órdenes):
--   · chat_canales_hub, chat_hub_puestos: los canales que lleva el hub y a quién metió él en cada uno.
--   · chat_bots, chat_bot_hechos: los interruptores, y qué se publicó ya (una vez por orden, aviso y día).
--   · chat_bot_dias: para qué día vio el servidor cada orden. Se llena solo con «no salió en su día» o el cierre encendidos.
--   · chat_admin_hub(), chat_admin_hub_canales(text), chat_admin_bots(jsonb): solo un admin de verdad.
--   · chat_bot_trabajo(): solo el servidor. La llama un cron que ya existe (/api/cron/recogidas-por-gps), después de contestar.
--
-- Reglas que cumple:
--   · Un mensaje de iFloor es tipo «bot» sin autor. Por chat_enviar eso no se puede escribir: siempre guarda «normal» y autor.
--   · En el texto y en meta no va ningún dato de la orden: solo su id, como en lo que comparte una persona, o números.
--   · No avisa al teléfono: chat_bot_trabajo no dice a quién avisar, solo a quién mandar la señal (ids), y solo a quien usa el chat.
--   · Lo que diga el historial de una orden se comprueba antes de contarlo (chat_bot_es_cierto): su texto lo escribe el navegador.
--   · Lee las órdenes; no las bloquea ni las escribe. Si algo de aquí falla, la orden ya estaba guardada.
--   · Sin novedades no escribe nada. Publica de 8 a 18, de lunes a sábado, hora de Texas.
--
-- No toca roles de conexión ni ajustes de la base; sin begin/commit propios; se puede repetir. Nada entra en tiempo real.
--
-- Para deshacer (los canales y sus mensajes se quedan como canales normales):
--   drop function if exists public.chat_bot_trabajo(), public.chat_bot_corre(timestamptz), public.chat_bot_avisos(text, timestamptz),
--     public.chat_bot_resumenes(text, timestamptz), public.chat_bot_es_cierto(public.order_events, public.deliveries), public.chat_bot_apunta_dias(timestamptz), public.chat_bot_publica(uuid, text, jsonb), public.chat_admin_bots(jsonb),
--     public.chat_admin_hub_canales(text), public.chat_admin_hub(), public.chat_hub_sincroniza(uuid), public.chat_hub_cambios(),
--     public.chat_hub_gente(), public.chat_hub_es_remoto(uuid), public.chat_hub_tiendas();
--   drop table if exists public.chat_bot_dias, public.chat_bot_hechos, public.chat_bots, public.chat_hub_puestos, public.chat_canales_hub;
--   delete from public.schema_migrations where name = '455_chat_avisos_de_ordenes.sql';
-- =====================================================================================================================

set local lock_timeout = '5s';

do $pre$
declare r record; v_huella text;
begin
  if to_regclass('public.chat_mensajes') is null or to_regprocedure('public.chat_exige_admin_real()') is null then
    raise exception '455: falta la 441';
  end if;
  if not exists (select 1 from information_schema.columns c where c.table_schema = 'recruiting' and c.table_name = 'employee_files' and c.column_name = 'directory_group') then
    raise exception '455: falta la ficha de RR. HH. con su grupo';
  end if;
  -- Las piezas de las que depende esto. Si otra migración las cambió después de escribirla, se para y se revisa.
  for r in select * from (values
      ('public.chat_puede_usar(uuid)',                    '88a4e872974b11f65e1b16e9421a78aa'),
      ('public.chat_admin_real()',                        '403de1cbd9949349bb90be003606fc72'),
      ('public.chat_exige_admin_real()',                  '62524f5e75446c2c5b73361c7cdd1eb1'),
      ('public.chat_apunta(uuid,uuid,text,jsonb)',        'ebf0d67d421f5b7a961b25d6e3d37f79'),
      ('public.chat_enviar(uuid,text,uuid,uuid,boolean,uuid[],text,jsonb,jsonb)', 'db9c152434f5112574c79b0d010a7601'),
      ('public.reprogramar_orden(uuid,date,text,text)',   '877c4c5e07f615141dafe910bc9dea12'),
      ('public.order_events_sello_del_servidor()',        '99fab9d2daf3fabc5889c625975174b7')) x(f, h) loop
    if to_regprocedure(r.f) is null then raise exception '455: falta %', r.f; end if;
    select md5(replace(p.prosrc, chr(13), '')) into v_huella from pg_proc p where p.oid = r.f::regprocedure;
    if v_huella <> r.h then raise exception '455: % ya no es la que habia al escribir esta: hay que revisarla', r.f; end if;
  end loop;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.order_events'::regclass) then raise exception '455: order_events no lleva RLS'; end if;
  -- Sin este sello, quién y cuándo escribió un evento sería lo que dijera el navegador, y chat_bot_es_cierto no valdría.
  if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.order_events'::regclass and t.tgfoid = 'public.order_events_sello_del_servidor()'::regprocedure and t.tgenabled in ('O', 'A')) then
    raise exception '455: order_events no lleva su sello del servidor';
  end if;
end $pre$;

-- 1 · Tablas. Sin políticas ni permisos: se llega solo por las funciones de abajo ---------------------------------------

create table if not exists public.chat_canales_hub (
  clave           text primary key,                     -- «avisos», o «tienda:» y el grupo o el nombre de la tienda en Ajustes
  conversacion_id uuid not null unique references public.chat_conversaciones(id) on delete cascade,
  creado_en       timestamptz not null default now()
);

-- A quién puso el hub en cada canal. Mientras la fila siga, no se le vuelve a poner: quien se salió, se quedó fuera.
create table if not exists public.chat_hub_puestos (
  clave         text not null references public.chat_canales_hub(clave) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  lo_puso_el_hub boolean not null,                       -- falso: ya estaba a mano, y entonces tampoco se le quita
  primary key (clave, user_id)
);

create table if not exists public.chat_bots (
  clave        text primary key check (clave in ('rechazada', 'anulada', 'no_salio', 'manana', 'cierre', 'gente')),
  activo       boolean not null default false,
  encendido_en timestamptz,                             -- nada anterior a esta hora se publica
  error        text,                                    -- el código del último fallo, nunca su texto
  error_en     timestamptz
);
insert into public.chat_bots (clave) values ('rechazada'), ('anulada'), ('no_salio'), ('manana'), ('cierre'), ('gente') on conflict (clave) do nothing;

create table if not exists public.chat_bot_hechos (
  clave      text not null references public.chat_bots(clave),
  evento     text not null,                             -- la orden y el día, o el canal y el día
  mensaje_id uuid,
  hecho_en   timestamptz not null default now(),
  primary key (clave, evento)
);

-- Para qué día estaba cada orden, vista por el servidor: una fila cada vez que cambia. Es la prueba de «no salió en su día»: la nota la puede escribir cualquiera.
create table if not exists public.chat_bot_dias (
  delivery_id uuid not null,                            -- sin clave ajena, para no añadir nada a las órdenes
  dia         date not null,
  visto_en    timestamptz not null,
  primary key (delivery_id, visto_en)
);

alter table public.chat_bot_dias    enable row level security;
alter table public.chat_canales_hub enable row level security;
alter table public.chat_hub_puestos enable row level security;
alter table public.chat_bots        enable row level security;
alter table public.chat_bot_hechos  enable row level security;
revoke all on public.chat_canales_hub, public.chat_hub_puestos, public.chat_bots, public.chat_bot_hechos, public.chat_bot_dias
  from public, anon, authenticated, service_role;

-- 2 · Quién va en cada canal --------------------------------------------------------------------------------------------

-- Un canal por tienda de Ajustes; las que comparten «group» van juntas. El nombre sale del suyo: «Casa Norte» y «Casa Sur»
-- juntas son «casa-norte-sur».
create or replace function public.chat_hub_tiendas()
  returns table (clave text, nombre text, tiendas text[], orden bigint)
  language sql stable security definer set search_path = '' as $$
  with s as (
    select btrim(x.t ->> 'name') as tienda, coalesce(nullif(btrim(x.t ->> 'group'), ''), btrim(x.t ->> 'name')) as grupo, x.n
      from (select stores from public.settings order by id limit 1) a
      cross join lateral jsonb_array_elements(case when jsonb_typeof(a.stores) = 'array' then a.stores else '[]'::jsonb end) with ordinality x(t, n)
     where coalesce(btrim(x.t ->> 'name'), '') <> ''),
  palabras as (
    select s.grupo, p.palabra, min(s.n * 1000 + p.k) as puesto
      from s cross join lateral regexp_split_to_table(lower(s.tienda), '[^a-z0-9áéíóúüñ]+') with ordinality p(palabra, k)
     where p.palabra <> '' group by s.grupo, p.palabra)
  select 'tienda:' || s.grupo,
         coalesce((select left(string_agg(w.palabra, '-' order by w.puesto), 80) from palabras w where w.grupo = s.grupo), 'tienda'),
         array_agg(distinct s.tienda), min(s.n)
    from s group by s.grupo;
$$;

-- La gente que toca a cada canal: los de la tienda (un chofer, por su tienda base) y los admins; en «avisos», gerentes,
-- oficina y admins. Quien es remoto en su ficha de RR. HH. no va a ningún canal de tienda, salvo un admin, que va en todos;
-- quien no tiene tienda, tampoco, hasta que un admin lo ponga a mano (decisiones del dueño, 2026-12-27).
create or replace function public.chat_hub_es_remoto(p_uid uuid)
  returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from recruiting.employee_files f join public.profiles x on x.id = f.profile_id
                  where f.profile_id = p_uid and f.directory_group = 'remote' and x.role is distinct from 'admin');
$$;

create or replace function public.chat_hub_gente()
  returns table (clave text, user_id uuid, por_admin boolean)
  language sql stable security definer set search_path = '' as $$
  with p as (
    select x.id, x.role, btrim(coalesce(case when x.role = 'driver' then d.base_store end, x.store)) as tienda
      from public.profiles x left join public.driver_settings d on d.profile_id = x.id
     where x.left_at is null),
  presentes as (select p.* from p where not public.chat_hub_es_remoto(p.id))
  select 'avisos', p.id, p.role = 'admin' from p where p.role in ('admin', 'manager', 'accounting')
  union all
  select t.clave, p.id, not coalesce(p.tienda = any(t.tiendas), false) from public.chat_hub_tiendas() t join presentes p on p.tienda = any(t.tiendas) or p.role = 'admin';
$$;

-- Lo que falta por hacer: quién entra y quién sale, de los canales que ya existen y de los que se crearían. Una tienda sin
-- nadie suyo no abre canal. A un canal cuya tienda ya no está en Ajustes no se le toca la gente.
create or replace function public.chat_hub_cambios()
  returns table (clave text, user_id uuid, entra boolean)
  language sql stable security definer set search_path = '' as $$
  with g as (select * from public.chat_hub_gente()),
  vivos as (
    select h.clave from public.chat_canales_hub h where h.clave = 'avisos' or exists (select 1 from public.chat_hub_tiendas() t where t.clave = h.clave)
    union select g.clave from g where g.clave = 'avisos' or not g.por_admin)
  select g.clave, g.user_id, true from g join vivos using (clave)
   where not exists (select 1 from public.chat_hub_puestos p where p.clave = g.clave and p.user_id = g.user_id)
  union all
  select p.clave, p.user_id, false from public.chat_hub_puestos p join vivos using (clave)
   where not exists (select 1 from g where g.clave = p.clave and g.user_id = p.user_id);
$$;

-- Hace lo que dice chat_hub_cambios en los canales que YA existen. En silencio: sin mensajes. Quien entra empieza sin nada
-- pendiente de leer. Devuelve cuántos cambios hizo; sin cambios no escribe.
create or replace function public.chat_hub_sincroniza(p_actor uuid)
  returns integer language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0;
begin
  for r in
    select h.clave, h.conversacion_id, coalesce(array_agg(c.user_id) filter (where c.entra), '{}') as entran,
           coalesce(array_agg(c.user_id) filter (where not c.entra), '{}') as salen
      from public.chat_hub_cambios() c join public.chat_canales_hub h on h.clave = c.clave group by h.clave, h.conversacion_id
  loop
    insert into public.chat_hub_puestos (clave, user_id, lo_puso_el_hub)
      select r.clave, u, not exists (select 1 from public.chat_miembros m where m.conversacion_id = r.conversacion_id and m.user_id = u) from unnest(r.entran) u;
    insert into public.chat_miembros (conversacion_id, user_id, agregado_por, leido_hasta)
      select r.conversacion_id, u, p_actor, coalesce((select max(m.seq) from public.chat_mensajes m where m.conversacion_id = r.conversacion_id), 0)
        from unnest(r.entran) u on conflict do nothing;
    delete from public.chat_miembros m using public.chat_hub_puestos p
     where p.clave = r.clave and p.user_id = any(r.salen) and p.lo_puso_el_hub and m.conversacion_id = r.conversacion_id and m.user_id = p.user_id;
    delete from public.chat_hub_puestos p where p.clave = r.clave and p.user_id = any(r.salen);
    perform public.chat_apunta(p_actor, r.conversacion_id, 'miembros', jsonb_build_object('hub', true, 'puestos', to_jsonb(r.entran), 'quitados', to_jsonb(r.salen)));
    v_n := v_n + cardinality(r.entran) + cardinality(r.salen);
  end loop;
  return v_n;
end $$;

-- 3 · Lo que ve y cambia un admin ---------------------------------------------------------------------------------------

-- Todo lo de la pantalla de una vez. «huella» resume lo que se está viendo: crear los canales la pide de vuelta.
create or replace function public.chat_admin_hub()
  returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform public.chat_exige_admin_real();
  with cambios as (select * from public.chat_hub_cambios()),
  posibles as (
    select 'avisos' as clave, 'avisos-entregas' as nombre, '{}'::text[] as tiendas, 0::bigint as orden
    union all select t.clave, t.nombre, t.tiendas, t.orden from public.chat_hub_tiendas() t),
  canales as (
    select p.clave, coalesce(c.nombre, p.nombre) as nombre, p.tiendas, p.orden, h.conversacion_id, c.archivado_en is not null as archivado,
           coalesce((select jsonb_agg(x.user_id order by x.user_id) from cambios x where x.clave = p.clave and x.entra), '[]'::jsonb) as entran,
           coalesce((select jsonb_agg(x.user_id order by x.user_id) from cambios x where x.clave = p.clave and not x.entra), '[]'::jsonb) as salen,
           (select count(*)::int from public.chat_miembros m where m.conversacion_id = h.conversacion_id) as miembros
      from posibles p left join public.chat_canales_hub h on h.clave = p.clave left join public.chat_conversaciones c on c.id = h.conversacion_id),
  con_gente as (select * from canales k where k.conversacion_id is not null or k.entran <> '[]'::jsonb)
  select jsonb_build_object(
    'bots', (select jsonb_agg(jsonb_build_object('clave', b.clave, 'activo', b.activo, 'encendido_en', b.encendido_en, 'error', b.error, 'error_en', b.error_en,
               'ultimo_en', (select max(x.hecho_en) from public.chat_bot_hechos x where x.clave = b.clave and x.mensaje_id is not null)) order by b.clave) from public.chat_bots b),
    'canales', (select coalesce(jsonb_agg(to_jsonb(k) - 'orden' order by k.orden), '[]'::jsonb) from con_gente k),
    'tiendas_sin_gente', (select coalesce(jsonb_agg(u.tienda order by k.orden), '[]'::jsonb) from canales k cross join lateral unnest(k.tiendas) u(tienda)
                           where not exists (select 1 from con_gente y where y.clave = k.clave)),
    'sin_tienda', (select coalesce(jsonb_agg(p.id order by p.full_name), '[]'::jsonb) from public.profiles p
                    where p.left_at is null and p.role <> 'admin' and not public.chat_hub_es_remoto(p.id)
                      and not exists (select 1 from public.chat_hub_gente() g where g.user_id = p.id and g.clave <> 'avisos')
                      and not exists (select 1 from public.chat_miembros m join public.chat_canales_hub h on h.conversacion_id = m.conversacion_id where m.user_id = p.id and h.clave <> 'avisos')),
    'remotos', (select coalesce(jsonb_agg(p.id order by p.full_name), '[]'::jsonb) from public.profiles p where p.left_at is null and public.chat_hub_es_remoto(p.id)),
    'huella', (select md5(coalesce(jsonb_agg(jsonb_build_array(k.clave, k.nombre, k.conversacion_id, k.entran, k.salen) order by k.clave)::text, '')) from con_gente k))
  into v;
  return v;
end $$;

-- Crea los canales que falten y pone la gente al día: exactamente lo que el admin acaba de ver, o nada.
create or replace function public.chat_admin_hub_canales(p_huella text)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_admin_real(); r record; v_conv uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat:hub', 0));
  if p_huella is distinct from public.chat_admin_hub() ->> 'huella' then
    raise exception 'chat: la lista cambio, hay que volver a verla' using errcode = '22023';
  end if;
  for r in select k ->> 'clave' as clave, k ->> 'nombre' as nombre from jsonb_array_elements(public.chat_admin_hub() -> 'canales') k where k ->> 'conversacion_id' is null loop
    insert into public.chat_conversaciones (tipo, privado, nombre, tema, solo_admin_publica, creado_por)
      values ('canal', true, r.nombre, case when r.clave = 'avisos' then 'Lo que se salió del plan · What went off plan' end, r.clave = 'avisos', v_uid)
      returning id into v_conv;
    insert into public.chat_canales_hub (clave, conversacion_id) values (r.clave, v_conv);
    perform public.chat_apunta(v_uid, v_conv, 'crear_canal', jsonb_build_object('hub', true, 'privado', true));
  end loop;
  perform public.chat_hub_sincroniza(v_uid);
end $$;

-- Encender o apagar: {"anulada": true, "cierre": false}. Encender algo que ya lo estaba no mueve su hora.
create or replace function public.chat_admin_bots(p_cambios jsonb)
  returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.chat_exige_admin_real(); r record;
begin
  if jsonb_typeof(p_cambios) is distinct from 'object' then raise exception 'chat: cambios no validos' using errcode = '22023'; end if;
  for r in select e.key as clave, e.value as v from jsonb_each(p_cambios) e loop
    if jsonb_typeof(r.v) <> 'boolean' or not exists (select 1 from public.chat_bots b where b.clave = r.clave) then
      raise exception 'chat: cambios no validos' using errcode = '22023';
    end if;
    if r.v = 'true'::jsonb and not exists (select 1 from public.chat_canales_hub h where h.clave = 'avisos' or r.clave not in ('rechazada', 'anulada', 'no_salio')) then
      raise exception 'chat: primero hay que crear los canales' using errcode = '22023';
    end if;
    update public.chat_bots b set activo = r.v = 'true'::jsonb, encendido_en = case when r.v = 'true'::jsonb then now() else b.encendido_en end, error = null, error_en = null
     where b.clave = r.clave and b.activo is distinct from (r.v = 'true'::jsonb);
  end loop;
  perform public.chat_apunta(v_uid, null, 'bots', p_cambios);
end $$;

-- 4 · iFloor publica ----------------------------------------------------------------------------------------------------

-- Un mensaje de iFloor. Interna. null: no se publicó (canal archivado o tope) y quien llama no lo da por hecho.
-- El mismo candado por conversación que chat_enviar: el orden de «seq» sigue siendo el orden en que se confirman.
create or replace function public.chat_bot_publica(p_conv uuid, p_cuerpo text, p_meta jsonb)
  returns uuid language plpgsql security definer set search_path = '' set lock_timeout = '2s' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.chat_conversaciones c where c.id = p_conv and c.archivado_en is null) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat:' || p_conv::text, 0));
  -- Topes: 20 por minuto en total, 10 por minuto y 60 por día en un canal.
  if (select count(*) from (select 1 from public.chat_mensajes m where m.autor_id is null and m.tipo = 'bot' and m.creado_en > now() - interval '1 minute' limit 20) x) >= 20
     or (select count(*) from public.chat_mensajes m where m.conversacion_id = p_conv and m.autor_id is null and m.tipo = 'bot' and m.creado_en > now() - interval '1 minute') >= 10
     or (select count(*) from public.chat_mensajes m where m.conversacion_id = p_conv and m.autor_id is null and m.tipo = 'bot' and m.creado_en > now() - interval '1 day') >= 60 then
    return null;
  end if;
  insert into public.chat_mensajes (conversacion_id, autor_id, autor_nombre, cuerpo, tipo, meta)
    values (p_conv, null, 'iFloor', p_cuerpo, 'bot', p_meta) returning id into v_id;
  return v_id;
end $$;

-- Apunta para qué día está cada orden sin entregar. Solo escribe si cambió desde la última vez. Se quita lo que lleva cinco días
-- superado por otra fecha, y lo de las órdenes terminadas que nadie ha tocado en cinco días.
create or replace function public.chat_bot_apunta_dias(p_ahora timestamptz)
  returns void language sql security definer set search_path = '' as $$
  insert into public.chat_bot_dias (delivery_id, dia, visto_en)
    select d.id, d.delivery_date, p_ahora from public.deliveries d
     where d.delivery_date is not null and d.stage not in ('draft', 'canceled', 'delivered') and not coalesce(d.is_training, false)
       and d.delivery_date is distinct from (select x.dia from public.chat_bot_dias x where x.delivery_id = d.id order by x.visto_en desc limit 1)
  on conflict do nothing;
  delete from public.chat_bot_dias x
   where extract(minute from p_ahora) < 5 and x.visto_en < p_ahora - interval '5 days'
     and (exists (select 1 from public.chat_bot_dias y where y.delivery_id = x.delivery_id and y.visto_en > x.visto_en and y.visto_en < p_ahora - interval '5 days')
          or not exists (select 1 from public.deliveries d where d.id = x.delivery_id and d.stage not in ('draft', 'canceled', 'delivered'))
             and not exists (select 1 from public.order_events e where e.delivery_id = x.delivery_id and e.created_at > p_ahora - interval '5 days'));
$$;

-- El historial de una orden admite lo que escriba cualquiera con acceso a Entregas: del «kind» y de la nota no se fía nadie. Lo que
-- sí pone el servidor (order_events_sello_del_servidor) es quién y cuándo, y que un evento de etapa solo entre con la orden en ella.
--   · anulada: el evento está sellado, y la orden sigue anulada.
--   · rechazada: no cambia la etapa. Vale si la escribió un chofer, con la orden en el camión, y es el suyo: el asignado o quien la recogió.
--   · cambió de fecha: lo último que vio el servidor ANTES de la nota es que estaba para ese día, ahora está para después, y la escribió quien puede reprogramarla.
-- Las fechas se comparan como texto: una inventada («2026-99-99») no puede hacer fallar la consulta.
create or replace function public.chat_bot_es_cierto(e public.order_events, d public.deliveries)
  returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case e.kind
    when 'canceled' then d.stage = 'canceled'
    when 'delivered' then d.stage = 'delivered'
    when 'customer_rejected' then d.stage not in ('draft', 'canceled') and exists (
      select 1 from public.profiles p cross join lateral (
          select x.kind, x.created_by from public.order_events x
           where x.delivery_id = e.delivery_id and (x.created_at, x.id) < (e.created_at, e.id)
             and x.kind in ('draft', 'pending_material', 'pending', 'rejected', 'approved', 'fulfilling', 'ready', 'picked_up', 'delivered', 'canceled')
           order by x.created_at desc, x.id desc limit 1) u
       where p.id = e.created_by and p.role = 'driver' and u.kind = 'picked_up' and (u.created_by = p.id or p.full_name = d.assigned_driver))
    when 'note' then d.stage not in ('draft', 'canceled')
      and exists (select 1 from (select y.dia from public.chat_bot_dias y where y.delivery_id = e.delivery_id and y.visto_en < e.created_at order by y.visto_en desc limit 1) x
                   where d.delivery_date > x.dia and x.dia <= (e.created_at at time zone 'America/Chicago')::date
                     and x.dia::text = substring(e.note from '^(?:Reprogramada de|Rescheduled from) ([0-9]{4}-[0-9]{2}-[0-9]{2}) '))
      and exists (select 1 from public.profiles p where p.id = e.created_by and (p.role in ('admin', 'logistics', 'manager', 'accounting', 'warehouse')
                     or (p.role = 'sales' and p.id in (d.created_by, d.assigned_sales_rep))))
    else false end, false)
$$;

-- Rechazada, anulada, no salió en su día. Un mensaje por corrida con todas las que haya: hasta cinco fichas, y cuántas son.
create or replace function public.chat_bot_avisos(p_clave text, p_ahora timestamptz)
  returns setof uuid language plpgsql security definer set search_path = '' as $$
declare v_l timestamp := p_ahora at time zone 'America/Chicago'; v_desde timestamptz; v_conv uuid; v_id uuid;
        v_eventos text[]; v_ordenes uuid[]; v_primero timestamptz;
begin
  if extract(dow from v_l) = 0 or v_l::time < '08:00' or v_l::time >= '18:00' then return; end if;
  select greatest(b.encendido_en, p_ahora - interval '72 hours') into v_desde from public.chat_bots b where b.clave = p_clave;
  select h.conversacion_id into v_conv from public.chat_canales_hub h where h.clave = 'avisos';
  if v_conv is null or v_desde is null then return; end if;
  with ev as (
    select e.delivery_id || '|' || (e.created_at at time zone 'America/Chicago')::date as hecho, e.delivery_id, e.created_at
      from public.order_events e join public.deliveries d on d.id = e.delivery_id
     where e.created_at > v_desde and e.created_at <= p_ahora and not coalesce(d.is_training, false)
       and e.kind = case p_clave when 'rechazada' then 'customer_rejected' when 'anulada' then 'canceled' else 'note' end
       and public.chat_bot_es_cierto(e, d)
       -- Una rechazada que ya volvió a salir o se entregó no es noticia.
       and (p_clave <> 'rechazada' or (d.stage in ('picked_up', 'ready')
             and not exists (select 1 from public.order_events y where y.delivery_id = e.delivery_id and y.kind = 'picked_up' and y.created_at > e.created_at)))
       -- Una vez por orden, aviso y día, escriba quien escriba y cuantas veces sea.
       and not exists (select 1 from public.chat_bot_hechos x where x.clave = p_clave and x.evento = e.delivery_id || '|' || (e.created_at at time zone 'America/Chicago')::date)),
  ord as (select ev.delivery_id, max(ev.created_at) as cuando from ev group by ev.delivery_id)
  select (select array_agg(distinct ev.hecho) from ev), (select array_agg(o.delivery_id order by o.cuando desc, o.delivery_id) from ord o), (select min(ev.created_at) from ev)
    into v_eventos, v_ordenes, v_primero;
  if v_eventos is null then return; end if;
  -- Las que cambian de fecha suelen ir varias seguidas: se espera un cuarto de hora desde la primera y salen juntas.
  if p_clave = 'no_salio' and v_primero > p_ahora - interval '15 minutes' then return; end if;
  v_id := public.chat_bot_publica(v_conv,
    case p_clave when 'rechazada' then 'El cliente rechazó una entrega · Delivery refused by the customer'
                 when 'anulada' then 'Orden anulada · Order canceled'
                 else 'No salió en su día y cambió de fecha · Missed its day and was rescheduled' end,
    jsonb_build_object('bot', jsonb_build_object('aviso', p_clave, 'n', cardinality(v_ordenes)),
      'registros', (select jsonb_agg(jsonb_build_object('t', 'orden', 'id', u.id) order by u.k) from unnest(v_ordenes[1:5]) with ordinality u(id, k))));
  if v_id is null then return; end if;
  insert into public.chat_bot_hechos (clave, evento, mensaje_id) select p_clave, x, v_id from unnest(v_eventos) x;
  return next v_id;
end $$;

-- Cómo empieza (8:00) y cómo cierra (18:00) cada tienda. Solo números. Si el cron se atrasa, sale mientras aún sirva: hasta las
-- 11:00 y hasta las 19:00. La tienda de una orden es «store» y, si está vacía, donde se recoge.
create or replace function public.chat_bot_resumenes(p_clave text, p_ahora timestamptz)
  returns setof uuid language plpgsql security definer set search_path = '' as $$
declare v_l timestamp := p_ahora at time zone 'America/Chicago'; v_hoy date := v_l::date; v_empieza timestamptz := v_hoy::timestamp at time zone 'America/Chicago';
        v_hora time := case p_clave when 'manana' then '08:00' else '18:00' end; v_tope time := case p_clave when 'manana' then '11:00' else '19:00' end;
        v_sig date := v_hoy + case when extract(dow from v_l) = 6 then 2 else 1 end; r record; v_n jsonb; v_id uuid;
begin
  if extract(dow from v_l) = 0 or v_l::time < v_hora or v_l::time >= v_tope then return; end if;
  -- Encendido después de la hora de hoy: empieza en la siguiente.
  if not exists (select 1 from public.chat_bots b where b.clave = p_clave and b.encendido_en <= (v_hoy + v_hora) at time zone 'America/Chicago') then return; end if;
  for r in
    select h.conversacion_id, t.tiendas, h.clave || '|' || v_hoy::text as evento
      from public.chat_canales_hub h join public.chat_hub_tiendas() t on t.clave = h.clave
      join public.chat_conversaciones c on c.id = h.conversacion_id and c.archivado_en is null
     where not exists (select 1 from public.chat_bot_hechos x where x.clave = p_clave and x.evento = h.clave || '|' || v_hoy::text)
     order by t.orden
  loop
    if p_clave = 'manana' then
      with o as (
        select d.stage, d.delivery_date, coalesce(btrim(d.assigned_driver), '') = '' as sin_chofer,
               coalesce(coalesce(nullif(btrim(d.store), ''), btrim(d.pickup_name)) = any(r.tiendas), false) as mia,
               coalesce(btrim(d.delivery_name) = any(r.tiendas), false) as llega, btrim(d.pickup_name) as recogida
          from public.deliveries d
         where d.delivery_date between v_hoy - 7 and v_hoy and not coalesce(d.is_training, false)
           and d.stage in ('pending', 'pending_material', 'approved', 'fulfilling', 'ready', 'picked_up', 'delivered'))
      select jsonb_build_object(
          'hoy', count(*) filter (where mia and delivery_date = v_hoy),
          'listas', count(*) filter (where mia and delivery_date = v_hoy and stage in ('ready', 'picked_up', 'delivered')),
          'sin_preparar', count(*) filter (where mia and delivery_date = v_hoy and stage in ('pending', 'pending_material', 'approved', 'fulfilling')),
          'sin_chofer', count(*) filter (where mia and delivery_date = v_hoy and sin_chofer and stage not in ('picked_up', 'delivered')),
          'llegan', count(*) filter (where not mia and llega and delivery_date = v_hoy and stage <> 'delivered'
                      and exists (select 1 from public.chat_hub_tiendas() t where o.recogida = any(t.tiendas))),
          'atrasadas', count(*) filter (where mia and delivery_date < v_hoy and stage <> 'delivered'))
        into v_n from o;
    else
      with e as (
        select distinct x.delivery_id, case when x.kind = 'note' then 'cambio' else x.kind end as que
          from public.order_events x join public.deliveries d on d.id = x.delivery_id
         where x.created_at >= v_empieza and x.created_at <= p_ahora and not coalesce(d.is_training, false)
           and coalesce(nullif(btrim(d.store), ''), btrim(d.pickup_name)) = any(r.tiendas)
           and x.kind in ('customer_rejected', 'delivered', 'note') and public.chat_bot_es_cierto(x, d)),
      o as (
        select d.stage, d.delivery_date from public.deliveries d
         where d.delivery_date in (v_hoy, v_sig) and not coalesce(d.is_training, false)
           and coalesce(nullif(btrim(d.store), ''), btrim(d.pickup_name)) = any(r.tiendas)
           and d.stage in ('pending', 'pending_material', 'approved', 'fulfilling', 'ready', 'picked_up'))
      select jsonb_build_object(
          'entregadas', (select count(*) from e where que = 'delivered'), 'rechazadas', (select count(*) from e where que = 'customer_rejected'),
          'cambiaron', (select count(*) from e where que = 'cambio'), 'quedan', (select count(*) from o where delivery_date = v_hoy),
          'siguiente', (select count(*) from o where delivery_date = v_sig),
          'siguiente_sin_preparar', (select count(*) from o where delivery_date = v_sig and stage in ('pending', 'pending_material', 'approved', 'fulfilling')))
        into v_n;
    end if;
    v_id := null;
    -- Todo en cero: no se publica, y tampoco se vuelve a mirar hoy.
    if exists (select 1 from jsonb_each_text(v_n) x where x.value <> '0') then
      v_id := public.chat_bot_publica(r.conversacion_id,
        case p_clave when 'manana' then 'Así empieza la tienda hoy · How the store starts today' else 'Así cierra la tienda hoy · How the store closes today' end,
        jsonb_build_object('bot', jsonb_build_object('aviso', p_clave, 'cuentas', v_n) || case when p_clave = 'cierre' and v_sig = v_hoy + 2 then '{"lunes": true}'::jsonb else '{}'::jsonb end));
      if v_id is null then continue; end if;
    end if;
    insert into public.chat_bot_hechos (clave, evento, mensaje_id) values (p_clave, r.evento, v_id);
    if v_id is not null then return next v_id; end if;
  end loop;
end $$;

-- Una pasada de todo lo encendido. Cada bot va en su bloque: si uno falla, los demás siguen y queda su código (se escribe una
-- vez, no en cada pasada). Dos a la vez no: la segunda se va sin hacer nada. Devuelve a quién señalar: miembros que usan el chat.
create or replace function public.chat_bot_corre(p_ahora timestamptz)
  returns table (mensaje_id uuid, mensaje_seq bigint, conversacion_id uuid, senal uuid[])
  language plpgsql security definer set search_path = '' as $$
declare b record; v_ids uuid[] := '{}'; v_nuevos uuid[];
begin
  if not exists (select 1 from public.chat_bots x where x.activo) or not pg_try_advisory_xact_lock(hashtextextended('chat:hub', 0)) then return; end if;
  for b in select x.clave, x.error from public.chat_bots x where x.activo order by array_position(array['gente', 'manana', 'rechazada', 'anulada', 'no_salio', 'cierre'], x.clave) loop
    begin
      v_nuevos := '{}';
      if b.clave in ('no_salio', 'cierre') then perform public.chat_bot_apunta_dias(p_ahora); end if;
      if b.clave = 'gente' then perform public.chat_hub_sincroniza(null);
      elsif b.clave in ('manana', 'cierre') then select coalesce(array_agg(x), '{}') into v_nuevos from public.chat_bot_resumenes(b.clave, p_ahora) x;
      else select coalesce(array_agg(x), '{}') into v_nuevos from public.chat_bot_avisos(b.clave, p_ahora) x;
      end if;
      v_ids := v_ids || v_nuevos;
      if b.error is not null then update public.chat_bots x set error = null, error_en = null where x.clave = b.clave; end if;
    exception when others then
      if b.error is distinct from sqlstate then update public.chat_bots x set error = sqlstate, error_en = now() where x.clave = b.clave; end if;
    end;
  end loop;
  return query
    select m.id, m.seq, m.conversacion_id, (select coalesce(array_agg(mm.user_id), '{}') from public.chat_miembros mm
                                              where mm.conversacion_id = m.conversacion_id and public.chat_puede_usar(mm.user_id))
      from public.chat_mensajes m where m.id = any(v_ids) order by m.seq;
end $$;

create or replace function public.chat_bot_trabajo()
  returns table (mensaje_id uuid, mensaje_seq bigint, conversacion_id uuid, senal uuid[])
  language sql security definer set search_path = '' as $$ select * from public.chat_bot_corre(now()) $$;

-- 5 · Permisos y comprobaciones -----------------------------------------------------------------------------------------

revoke all on function public.chat_hub_tiendas(), public.chat_hub_es_remoto(uuid), public.chat_hub_gente(), public.chat_hub_cambios(), public.chat_hub_sincroniza(uuid),
  public.chat_bot_publica(uuid, text, jsonb), public.chat_bot_avisos(text, timestamptz), public.chat_bot_resumenes(text, timestamptz),
  public.chat_bot_apunta_dias(timestamptz), public.chat_bot_es_cierto(public.order_events, public.deliveries),
  public.chat_bot_corre(timestamptz), public.chat_bot_trabajo(), public.chat_admin_hub(), public.chat_admin_hub_canales(text), public.chat_admin_bots(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.chat_admin_hub(), public.chat_admin_hub_canales(text), public.chat_admin_bots(jsonb) to authenticated;
grant execute on function public.chat_bot_trabajo() to service_role;

do $chk$
declare f text; t text;
begin
  foreach f in array array['public.chat_hub_tiendas()', 'public.chat_hub_es_remoto(uuid)', 'public.chat_hub_gente()', 'public.chat_hub_cambios()', 'public.chat_hub_sincroniza(uuid)',
      'public.chat_bot_publica(uuid,text,jsonb)', 'public.chat_bot_avisos(text,timestamptz)', 'public.chat_bot_resumenes(text,timestamptz)',
      'public.chat_bot_apunta_dias(timestamptz)', 'public.chat_bot_es_cierto(public.order_events,public.deliveries)',
      'public.chat_bot_corre(timestamptz)', 'public.chat_bot_trabajo()'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '455: el navegador puede ejecutar %', f;
    end if;
  end loop;
  foreach t in array array['public.chat_canales_hub', 'public.chat_hub_puestos', 'public.chat_bots', 'public.chat_bot_hechos', 'public.chat_bot_dias'] loop
    if has_table_privilege('authenticated', t, 'select, insert, update, delete') or has_table_privilege('anon', t, 'select, insert, update, delete') then
      raise exception '455: el navegador llega a %', t;
    end if;
    if exists (select 1 from pg_publication_tables p where p.pubname = 'supabase_realtime' and 'public.' || p.tablename = t) then
      raise exception '455: % no debe ir en tiempo real', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.chat_mensajes', 'insert') then raise exception '455: el navegador puede escribir mensajes sin pasar por chat_enviar'; end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('455_chat_avisos_de_ordenes.sql', '96215376a1cdfe572f70644208f33357c07193799c729d0470f9589ccada6e2d') on conflict (name) do nothing;
