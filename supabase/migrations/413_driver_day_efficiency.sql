-- 413 · «Eficiencia del día» (KPIs de choferes): histórico por chofer y día, y los dos crons que lo sostienen.
--
-- Por qué (2026-12-15, decisiones del dueño): un reporte por chofer de tiempo en tienda, tiempo en ruta, millas GPS y
-- planeadas, tiempo en entregas, pallets y recogidas marcadas por GPS. HOY se calcula al vuelo
-- (`/api/driver-efficiency`); los días pasados se guardan aquí una vez al día para no recalcular rastros enteros
-- (Disk IO) cada vez que alguien mira un día viejo.
--
-- QUÉ HACE (solo agrega; no toca tablas ni funciones existentes, ni roles ni la base):
--   1. Tabla `public.driver_day_efficiency` (PK chofer + día, índice por día). RLS: la LEEN admin y logística; nadie la
--      escribe con sesión — solo la llave de servicio (el cron diario).
--   2. pg_cron, por `public.llama_cron` (342, boleto de un solo uso):
--        · `eficiencia-diaria`: 09:45 UTC (madrugada en Texas, después de `truck-tracks` de las 09:30) → guarda AYER.
--        · `recogidas-por-gps`: cada 5 minutos de 12:00 a 03:59 UTC (06:00–21:59 en Texas) → marca las recogidas que
--          el GPS vio y el chofer no marcó, y avisa. Sin órdenes «ready» con chofer para hoy, una consulta y nada más.
--
-- Vuelta atrás:
--   select cron.unschedule('eficiencia-diaria'); select cron.unschedule('recogidas-por-gps');
--   drop table if exists public.driver_day_efficiency;
--   delete from public.schema_migrations where name = '413_driver_day_efficiency.sql';

create table if not exists public.driver_day_efficiency (
  driver_id           uuid not null references public.profiles (id) on delete cascade,
  day                 date not null,
  driver_name         text not null,
  fuente              text not null check (fuente in ('camion', 'telefono', 'sin_gps')),
  camion              text,
  min_tienda          integer,
  visitas_tienda      integer not null default 0,
  min_ruta            integer,
  salida_at           timestamptz,
  regreso_at          timestamptz,
  volvio              boolean not null default false,
  millas_gps          numeric(8, 1),
  millas_planeadas    numeric(8, 1),
  min_entregas        integer,
  entregas            integer not null default 0,
  entregas_con_visita integer not null default 0,
  pallets_recogidos   numeric(8, 1) not null default 0,
  pallets_entregados  numeric(8, 1) not null default 0,
  pickups_auto        integer not null default 0,
  escaso              boolean not null default false,
  calculado_en        timestamptz not null default now(),
  primary key (driver_id, day)
);
create index if not exists driver_day_efficiency_por_dia on public.driver_day_efficiency (day);

alter table public.driver_day_efficiency enable row level security;
revoke all on table public.driver_day_efficiency from anon;
revoke insert, update, delete, truncate on table public.driver_day_efficiency from authenticated;
grant select on table public.driver_day_efficiency to authenticated;

drop policy if exists "driver_day_efficiency admin y logistica leen" on public.driver_day_efficiency;
create policy "driver_day_efficiency admin y logistica leen" on public.driver_day_efficiency
  for select to authenticated
  using (public.current_user_role() in ('admin', 'logistics'));

-- Los crons. `unschedule` antes, para que volver a correr el fichero no duplique nada.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'eficiencia-diaria') then perform cron.unschedule('eficiencia-diaria'); end if;
  if exists (select 1 from cron.job where jobname = 'recogidas-por-gps') then perform cron.unschedule('recogidas-por-gps'); end if;
end $$;
select cron.schedule('eficiencia-diaria', '45 9 * * *', $cron$select public.llama_cron('/api/cron/eficiencia-diaria')$cron$);
select cron.schedule('recogidas-por-gps', '*/5 0-3,12-23 * * *', $cron$select public.llama_cron('/api/cron/recogidas-por-gps')$cron$);

-- Comprobación
do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'driver_day_efficiency') then
    raise exception 'La 413 no creó la política de lectura';
  end if;
end $$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('413_driver_day_efficiency.sql', '2bc66f02dcba449b625841f759dfaf65050a637dff70660c048aed630d54df4a') on conflict (name) do nothing;
