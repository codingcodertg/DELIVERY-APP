-- 424: Tablero del uso de la base de datos (junta 16-dic, Robert).
--
-- QUÉ AÑADE, y solo esto:
--   · public.uso_base_diario: UNA fila por día (foto). Tamaño de la base, top 10 tablas, y los contadores acumulados
--     de escritura: WAL (pg_stat_wal.wal_bytes) y bloques escritos/extendidos (pg_stat_io). Son acumulados desde su
--     último reinicio (stats_reset); la pantalla resta foto contra foto y, si hubo reinicio, toma el valor nuevo.
--     RLS activo y SIN políticas: solo la llave de servicio / las funciones de abajo la tocan.
--   · public.toma_foto_uso_base(): escribe (o reescribe) la fila de HOY y borra fotos de más de 400 días.
--     SECURITY DEFINER, search_path vacío, solo la ejecuta el dueño (pg_cron). Nadie más.
--   · public.uso_base_fotos(p_dias): las fotos de los últimos días, SOLO admin (public.is_admin()).
--   · pg_cron «foto-uso-base» UNA vez al día (09:40 UTC). Cuidado con el Disk IO (414): es 1 fila al día, nada más.
--
-- Sin ALTER ROLE / ALTER DATABASE. Sin begin/commit propios. Idempotente.
--
-- Para deshacer (a mano, en una transacción propia):
--   select cron.unschedule('foto-uso-base');
--   drop function if exists public.uso_base_fotos(integer);
--   drop function if exists public.toma_foto_uso_base();
--   drop table if exists public.uso_base_diario;
--   delete from public.schema_migrations where name = '424_uso_de_la_base.sql';

create table if not exists public.uso_base_diario (
  dia             date primary key,
  tomado_en       timestamptz not null default now(),
  db_bytes        bigint not null,
  tablas          jsonb not null default '[]'::jsonb,
  wal_bytes       numeric,
  wal_desde       timestamptz,
  io_bloques      bigint,
  io_bytes        numeric,
  io_desde        timestamptz
);
alter table public.uso_base_diario enable row level security;
revoke all on table public.uso_base_diario from public, anon, authenticated;

create or replace function public.toma_foto_uso_base()
  returns void language plpgsql security definer
  set search_path = '' as $$
declare
  v_dia date := (now() at time zone 'America/Chicago')::date;
begin
  insert into public.uso_base_diario (dia, tomado_en, db_bytes, tablas, wal_bytes, wal_desde, io_bloques, io_bytes, io_desde)
  select v_dia, now(), pg_catalog.pg_database_size(pg_catalog.current_database()),
         coalesce((
           select jsonb_agg(t order by t.bytes desc) from (
             select n.nspname || '.' || c.relname as nombre, pg_catalog.pg_total_relation_size(c.oid) as bytes
               from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
              where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
              order by pg_catalog.pg_total_relation_size(c.oid) desc limit 10) t), '[]'::jsonb),
         w.wal_bytes, w.stats_reset,
         io.bloques, io.bytes, io.desde
    from pg_catalog.pg_stat_wal w,
         lateral (select sum(coalesce(s.writes, 0) + coalesce(s.extends, 0))::bigint as bloques,
                         sum((coalesce(s.writes, 0) + coalesce(s.extends, 0)) * coalesce(s.op_bytes, 8192)) as bytes,
                         max(s.stats_reset) as desde
                    from pg_catalog.pg_stat_io s) io
  on conflict (dia) do update set
    tomado_en = excluded.tomado_en, db_bytes = excluded.db_bytes, tablas = excluded.tablas,
    wal_bytes = excluded.wal_bytes, wal_desde = excluded.wal_desde,
    io_bloques = excluded.io_bloques, io_bytes = excluded.io_bytes, io_desde = excluded.io_desde;
  delete from public.uso_base_diario where dia < v_dia - 400;
end $$;
revoke all on function public.toma_foto_uso_base() from public, anon, authenticated;

create or replace function public.uso_base_fotos(p_dias integer default 120)
  returns setof public.uso_base_diario language plpgsql stable security definer
  set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'monitor: solo el admin' using errcode = '42501';
  end if;
  return query select * from public.uso_base_diario
   where dia >= (now() at time zone 'America/Chicago')::date - least(greatest(coalesce(p_dias, 120), 7), 400)
   order by dia;
end $$;
revoke all on function public.uso_base_fotos(integer) from public, anon;
grant execute on function public.uso_base_fotos(integer) to authenticated;

-- Una vez al día. Si ya existe (re-aplicar), se quita antes para no duplicarlo.
select cron.unschedule(jobid) from cron.job where jobname = 'foto-uso-base';
select cron.schedule('foto-uso-base', '40 9 * * *', $cron$select public.toma_foto_uso_base()$cron$);
-- La primera foto ya, para que la pantalla tenga un punto de partida.
select public.toma_foto_uso_base();

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('424_uso_de_la_base.sql', '17cd4efcb8587eb8447205c7f2051e7e8d2a54b46495e14438945952e12fda0b') on conflict (name) do nothing;
