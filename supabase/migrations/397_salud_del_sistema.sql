-- ---------------------------------------------------------------------------
-- 397 · Bot de salud del sistema (D-NEXT, 2026-12-11)
-- ---------------------------------------------------------------------------
-- POR QUÉ. Supabase se colgó dos veces (cada ~15 días), la facturación de Google Maps se apagó sin aviso y un
-- ALTER ROLE tumbó producción: nadie se enteró hasta que la gente se quejó. El dueño pidió un bot que vigile y avise.
--
-- QUÉ AÑADE, y solo esto (no re-crea llama_cron ni las funciones de monitor de la 307):
--   · public.salud_sistema_estado: una fila por chequeo (base, auth, maps, correo, cron, tamano, conexiones, errores).
--     «avisado» = el último nivel que ya se avisó (para avisar SOLO cuando cambia); «nivel/mensaje/medido_en» = la
--     última lectura. La fila «maps» guarda además la caché de 30 min de la llamada a Google (cuesta dinero).
--   · public.salud_sistema_historial: una fila por corrida del cron de cada hora (14 días; la ruta borra lo viejo).
--   · public.salud_bot_resumen(): tamaño de la base, 5 tablas más grandes, conexiones, fallas de pg_cron y de las
--     respuestas HTTP de los crons en las últimas 3 h, y errores de la app de la última hora. SECURITY DEFINER con
--     search_path vacío; SOLO service_role (el bot entra con la llave de servicio, sin sesión de persona).
--   · pg_cron «salud-sistema» a los :17 de cada hora → /api/cron/salud-sistema (campana del dueño en cada cambio).
--
-- Las dos tablas: RLS activo y SIN políticas: solo la llave de servicio (que salta RLS) las lee y escribe; la
-- pantalla las lee en el servidor tras comprobar que es el admin. Nada de ALTER ROLE / ALTER DATABASE.
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. Idempotente.
-- SIN APLICAR hasta que el dueño dé el OK. Mientras falte, la pantalla y el bot dicen «falta aplicar la migración
-- 397» en gris (nunca en rojo) y no avisan de nada por eso.
--
-- Para deshacer (a mano, en una transacción propia):
--   select cron.unschedule('salud-sistema');
--   drop function if exists public.salud_bot_resumen();
--   drop table if exists public.salud_sistema_historial;
--   drop table if exists public.salud_sistema_estado;
--   delete from public.schema_migrations where name = '397_salud_del_sistema.sql';
-- ---------------------------------------------------------------------------

create table if not exists public.salud_sistema_estado (
  id           text primary key,
  nivel        text check (nivel in ('ok', 'warn', 'fail', 'gris')),
  mensaje      text,
  que_hacer    text,
  medido_en    timestamptz,
  avisado      text check (avisado in ('ok', 'warn', 'fail')),
  cambiado_en  timestamptz
);
alter table public.salud_sistema_estado enable row level security;
revoke all on table public.salud_sistema_estado from public, anon, authenticated;
grant select, insert, update on table public.salud_sistema_estado to service_role;

create table if not exists public.salud_sistema_historial (
  id         bigint generated always as identity primary key,
  creado_en  timestamptz not null default now(),
  origen     text not null check (origen in ('cron', 'bot', 'manual')),
  nivel      text not null check (nivel in ('ok', 'warn', 'fail', 'gris')),
  chequeos   jsonb not null
);
create index if not exists salud_sistema_historial_creado_idx on public.salud_sistema_historial (creado_en desc);
alter table public.salud_sistema_historial enable row level security;
revoke all on table public.salud_sistema_historial from public, anon, authenticated;
grant select, insert, delete on table public.salud_sistema_historial to service_role;

create or replace function public.salud_bot_resumen()
  returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '5s' as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
    'db_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'conexiones', (select count(*) from pg_catalog.pg_stat_activity),
    'conexiones_max', (select setting::int from pg_catalog.pg_settings where name = 'max_connections'),
    'tablas', coalesce((
      select jsonb_agg(jsonb_build_object('nombre', t.nombre, 'bytes', t.bytes) order by t.bytes desc)
        from (select n.nspname || '.' || c.relname as nombre, pg_catalog.pg_total_relation_size(c.oid) as bytes
                from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
               where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema')
               order by 2 desc limit 5) t), '[]'::jsonb),
    'cron_fallas', coalesce((
      select jsonb_agg(jsonb_build_object('trabajo', x.trabajo, 'motivo', x.motivo, 'veces', x.veces) order by x.veces desc)
        from (select coalesce(j.jobname, 'job ' || d.jobid::text) as trabajo,
                     left(coalesce(nullif(split_part(coalesce(d.return_message, ''), chr(10), 1), ''), 'fallo sin mensaje'), 160) as motivo,
                     count(*) as veces
                from cron.job_run_details d left join cron.job j on j.jobid = d.jobid
               where d.status = 'failed' and coalesce(d.end_time, d.start_time) > now() - interval '3 hours'
               group by 1, 2 order by 3 desc limit 10) x), '[]'::jsonb),
    'http_fallas', coalesce((
      select jsonb_agg(jsonb_build_object('ruta', x.ruta, 'tipo', x.tipo, 'veces', x.veces) order by x.veces desc)
        from (select coalesce(p.ruta, 'pg_net') as ruta,
                     case when h.timed_out then 'sin respuesta' when h.error_msg is not null then 'error de red'
                          else 'HTTP ' || h.status_code::text end as tipo,
                     count(*) as veces
                from net._http_response h left join public.cron_peticiones p on p.request_id = h.id
               where h.created > now() - interval '3 hours'
                 and (h.status_code >= 400 or h.timed_out or h.error_msg is not null)
               group by 1, 2 order by 3 desc limit 10) x), '[]'::jsonb),
    'errores_hora', (select count(*) from public.app_errors where coalesce(ultima_vez, created_at) > now() - interval '1 hour')
  ) into v;
  return v;
end $$;
revoke all on function public.salud_bot_resumen() from public, anon, authenticated;
grant execute on function public.salud_bot_resumen() to service_role;

-- Cada hora, a los :17 (lejos de los :07 de avisos-diarios). Idempotente.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'salud-sistema') then
    perform cron.unschedule('salud-sistema');
  end if;
end $$;
select cron.schedule('salud-sistema', '17 * * * *', $cron$select public.llama_cron('/api/cron/salud-sistema')$cron$);

-- Comprobación: si algo no quedó como se decidió, la migración falla aquí.
do $$
begin
  if not exists (select 1 from pg_proc where oid = 'public.salud_bot_resumen()'::regprocedure and prosecdef
                  and coalesce(array_to_string(proconfig, ','), '') like '%search_path=%') then
    raise exception 'La 397: salud_bot_resumen debe ser SECURITY DEFINER con search_path fijo';
  end if;
  if has_function_privilege('anon', 'public.salud_bot_resumen()', 'execute')
     or has_function_privilege('authenticated', 'public.salud_bot_resumen()', 'execute') then
    raise exception 'La 397 dejó salud_bot_resumen ejecutable por anon o authenticated';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.salud_sistema_estado'::regclass and relrowsecurity)
     or not exists (select 1 from pg_class where oid = 'public.salud_sistema_historial'::regclass and relrowsecurity) then
    raise exception 'La 397 no activó RLS en sus tablas';
  end if;
  if has_table_privilege('authenticated', 'public.salud_sistema_estado', 'select')
     or has_table_privilege('anon', 'public.salud_sistema_historial', 'select') then
    raise exception 'La 397 dejó sus tablas legibles por anon o authenticated';
  end if;
  if not exists (select 1 from cron.job where jobname = 'salud-sistema' and schedule = '17 * * * *') then
    raise exception 'La 397 no programó salud-sistema cada hora';
  end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('397_salud_del_sistema.sql', '4e99729de27d684c423b72eec17685557f634ff6b4ad1a199e113b355355173a') on conflict (name) do nothing;
