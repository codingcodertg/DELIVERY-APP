-- 425: salud_bot_resumen() más barata (Disk IO).
--
-- Parte de la definición VIVA (pg_get_functiondef, 2026-12-17). Único cambio: la lista «tablas» (top 5 por tamaño).
-- Antes llamaba pg_total_relation_size() en TODAS las tablas (~22 000 bloques por llamada, ~500 ms en frío: hace stat
-- de cada archivo). Ahora preselecciona 25 candidatas por relpages del catálogo y mide exacto solo esas. Mismo jsonb,
-- mismas 5 tablas hoy (comprobado contra la versión vieja). EXPLAIN: 62 ms / 21 929 bloques -> 13 ms / 6 951 bloques.
--
-- registrar_falla NO se toca: sus consultas leen app_errors (118 filas, ya con índices) en < 1 ms; su media de ~590 ms
-- viene de 62 llamadas atascadas, no del plan.
--
-- Permisos: create or replace conserva dueño y grants. Sin ALTER ROLE. Sin begin/commit propios. Idempotente.
-- Para deshacer: volver a crear la función con la definición de 397.

CREATE OR REPLACE FUNCTION public.salud_bot_resumen()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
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
                from (select c0.oid
                        from pg_catalog.pg_class c0 join pg_catalog.pg_namespace n0 on n0.oid = c0.relnamespace
                       where c0.relkind = 'r' and n0.nspname not in ('pg_catalog', 'information_schema')
                       -- 425: preselección por el tamaño que ya sabe el catálogo (relpages de tabla + toast + índices),
                       -- sin tocar disco; el tamaño exacto solo se mide en estas 25 candidatas.
                       order by c0.relpages::bigint
                                + coalesce((select t0.relpages from pg_catalog.pg_class t0 where t0.oid = c0.reltoastrelid), 0)
                                + coalesce((select sum(i.relpages) from pg_catalog.pg_index x
                                              join pg_catalog.pg_class i on i.oid = x.indexrelid
                                             where x.indrelid = c0.oid), 0) desc
                       limit 25) k
                join pg_catalog.pg_class c on c.oid = k.oid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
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
end $function$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('425_salud_bot_resumen_barata.sql', 'e26487dd289c837c7b1d5b1557fa045569e373680283dcccc7bfd4aee8dc16e3') on conflict (name) do nothing;
