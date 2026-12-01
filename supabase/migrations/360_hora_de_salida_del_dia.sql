-- 360 - A que hora SALE cada chofer, POR DIA
-- ===========================================================================
-- El dueno, 2026-11-30: «dame la opcion para cambiar el start time del driver, just for that day».
--
-- Hasta aqui la ruta de cada chofer en el Gestor salia de la base a las 08:00 (DAY_START_MIN) o a la entrada
-- de su turno (driver_settings.shift_start, que no tiene fecha: cambiarla la cambia para siempre). No habia donde
-- decir «manana Julio sale a las 06:30». driver_day_bases (166) es por dia y por chofer, pero su check exige
-- una tienda y «volver a lo de siempre» BORRA la fila: meter ahi la hora mezclaria las dos cosas.
--
-- ESCRITA Y NO APLICADA. La app funciona sin ella: sin la tabla, cada chofer sale a su hora de siempre y el
-- control de la fila «Base: salida» se ve apagado y lo dice (src/lib/salida-del-dia.ts, faltaLaTablaDeSalidas).
--
-- Que trae, y SOLO esto: una tabla nueva, public.driver_day_start_times, (plan_date, driver_id) es la clave.
-- start_min = minutos desde la medianoche (0..1439) a los que sale ese chofer ese dia. Sin fila, lo de siempre.
-- Mismas politicas que la 166: leen Entregas (no choferes) y el chofer SU fila; escriben admin y logistica.
--
-- Sin begin/commit propios, a proposito: quien aplica envuelve el fichero en una transaccion.
-- ===========================================================================

create table if not exists public.driver_day_start_times (
  plan_date  date not null,
  driver_id  uuid not null references public.profiles(id) on delete cascade,
  start_min  integer not null,
  set_by     uuid references public.profiles(id) on delete set null,
  set_at     timestamptz not null default now(),
  constraint driver_day_start_times_pkey primary key (plan_date, driver_id),
  constraint driver_day_start_times_min_ok check (start_min >= 0 and start_min < 1440)
);

comment on table public.driver_day_start_times is
  'A que hora sale un chofer UN dia (360, 2026-11-30), en minutos desde la medianoche. Sin fila, su hora de siempre (turno o 08:00). Lo lee y escribe el Gestor de Rutas.';

create or replace function public.driver_day_start_times_stamp()
  returns trigger language plpgsql security definer set search_path = public as $$
begin
  NEW.set_at := now();
  if auth.uid() is not null then NEW.set_by := auth.uid(); end if;
  return NEW;
end $$;

revoke execute on function public.driver_day_start_times_stamp() from public, anon, authenticated;

drop trigger if exists driver_day_start_times_stamp on public.driver_day_start_times;
create trigger driver_day_start_times_stamp
  before insert or update on public.driver_day_start_times
  for each row execute function public.driver_day_start_times_stamp();

alter table public.driver_day_start_times enable row level security;

revoke all on public.driver_day_start_times from anon, authenticated;
grant select, insert, update, delete on public.driver_day_start_times to authenticated;

drop policy if exists "driver_day_start_times select" on public.driver_day_start_times;
drop policy if exists "driver_day_start_times insert" on public.driver_day_start_times;
drop policy if exists "driver_day_start_times update" on public.driver_day_start_times;
drop policy if exists "driver_day_start_times delete" on public.driver_day_start_times;

create policy "driver_day_start_times select" on public.driver_day_start_times for select to authenticated
  using (driver_id = (select auth.uid())
     or ((select public.has_deliveries_access())
         and (select public.current_user_role()) <> 'driver'));

create policy "driver_day_start_times insert" on public.driver_day_start_times for insert to authenticated
  with check ((select public.has_deliveries_access())
     and (select public.current_user_role()) in ('admin', 'logistics'));

create policy "driver_day_start_times update" on public.driver_day_start_times for update to authenticated
  using ((select public.has_deliveries_access())
     and (select public.current_user_role()) in ('admin', 'logistics'))
  with check ((select public.has_deliveries_access())
     and (select public.current_user_role()) in ('admin', 'logistics'));

create policy "driver_day_start_times delete" on public.driver_day_start_times for delete to authenticated
  using ((select public.has_deliveries_access())
     and (select public.current_user_role()) in ('admin', 'logistics'));

notify pgrst, 'reload schema';

-- ===========================================================================
-- Autocomprobacion
-- ===========================================================================
do $comprueba$
declare
  n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.driver_day_start_times'::regclass) then
    raise exception '360: driver_day_start_times quedo sin RLS';
  end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'driver_day_start_times';
  if n <> 4 then raise exception '360: driver_day_start_times tiene % politicas, se esperaban 4', n; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'driver_day_start_times' and cmd = 'ALL';
  if n <> 0 then raise exception '360: hay % politicas FOR ALL', n; end if;
  if has_table_privilege('anon', 'public.driver_day_start_times', 'SELECT')
     or has_table_privilege('anon', 'public.driver_day_start_times', 'INSERT')
     or has_table_privilege('authenticated', 'public.driver_day_start_times', 'TRUNCATE') then
    raise exception '360: permisos de mas sobre driver_day_start_times';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.driver_day_start_times'::regclass
                  and tgname = 'driver_day_start_times_stamp' and not tgisinternal) then
    raise exception '360: falta el disparador driver_day_start_times_stamp';
  end if;
end $comprueba$;

-- ===========================================================================
-- Reversion (a mano, en una transaccion propia)
-- ===========================================================================
--   drop table if exists public.driver_day_start_times;
--   drop function if exists public.driver_day_start_times_stamp();
--   delete from public.schema_migrations where name = '360_hora_de_salida_del_dia.sql';
-- La app no se rompe: sin la tabla, cada chofer vuelve a su hora de siempre.
