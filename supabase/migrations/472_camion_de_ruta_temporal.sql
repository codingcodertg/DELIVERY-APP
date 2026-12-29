-- 472 - Una ruta temporal tambien puede llevar un camion un dia (Gestor de Rutas). ESCRITA, SIN APLICAR.
--
-- La 261 guarda el camion de un CHOFER un dia: su llave es driver_id, con FK a profiles. Una ruta temporal
-- ("Route 2", settings.route_buckets) no tiene perfil, asi que no podia llevar camion. Tabla nueva, por el
-- NOMBRE de la ruta. Una fila = "ese dia, esa ruta lleva ESE camion"; sin fila, va sin camion (no hay habitual).
--
-- UN camion no va el mismo dia con dos, sean chofer o ruta. Dentro de cada tabla lo garantiza su indice unico
-- (day, imei). ENTRE las dos, el disparador de abajo: toma un candado por (dia, camion), mira la otra tabla y, si
-- esta ocupado, contesta 23505, lo mismo que el indice. Es la red por si dos personas escriben a la vez; la regla
-- y el intercambio viven en src/lib/tracksolid/camion-del-dia.ts.
--
-- Aditiva: una tabla, una funcion y dos disparadores nuevos. A truck_day_assignments (261) solo le pone el suyo: no
-- cambia sus columnas ni sus filas. No toca ninguna funcion existente ni ninguna orden. El codigo de antes no la
-- lee; el nuevo, si no esta, no ofrece camion en las rutas temporales.
--
-- SEGURIDAD: igual que la 261. RLS encendida y NINGUNA politica; sin permisos para anon ni authenticated. Solo la
-- llave de servicio (la ruta /api/tracksolid/assignments, que comprueba el permiso antes).
--
-- ORDEN: antes o despues de publicar la web, da igual. Idempotente.

create table if not exists public.truck_day_route_assignments (
  day        date not null,
  route      text not null,
  imei       text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (day, route),
  constraint truck_day_route_assignments_route_ck check (btrim(route) <> '' and char_length(route) <= 200),
  constraint truck_day_route_assignments_imei_ck check (imei ~ '^[0-9]{10,20}$')
);

create unique index if not exists truck_day_route_assignments_un_camion_por_dia
  on public.truck_day_route_assignments (day, imei);

alter table public.truck_day_route_assignments enable row level security;

revoke all on public.truck_day_route_assignments from public, anon, authenticated;
grant all on public.truck_day_route_assignments to service_role;

create or replace function public.camion_del_dia_un_solo_dueno()
returns trigger
language plpgsql
set search_path = ''
as $fn$
declare
  ocupado boolean;
begin
  if new.imei is null then return new; end if; -- "sin camion ese dia" no ocupa ninguno
  -- La segunda escritura del mismo camion y dia espera aqui a que la primera termine, y despues la ve.
  perform pg_advisory_xact_lock(hashtextextended('camion_del_dia:' || to_char(new.day, 'YYYYMMDD') || ':' || new.imei, 0));
  if tg_table_name = 'truck_day_assignments' then
    select exists (select 1 from public.truck_day_route_assignments r where r.day = new.day and r.imei = new.imei) into ocupado;
  else
    select exists (select 1 from public.truck_day_assignments a where a.day = new.day and a.imei = new.imei) into ocupado;
  end if;
  if ocupado then
    raise exception 'ese camion ya lo lleva otro ese dia' using errcode = 'unique_violation';
  end if;
  return new;
end $fn$;

revoke all on function public.camion_del_dia_un_solo_dueno() from public, anon, authenticated;

drop trigger if exists camion_del_dia_un_solo_dueno on public.truck_day_assignments;
create trigger camion_del_dia_un_solo_dueno before insert or update of day, imei on public.truck_day_assignments
  for each row execute function public.camion_del_dia_un_solo_dueno();

drop trigger if exists camion_del_dia_un_solo_dueno on public.truck_day_route_assignments;
create trigger camion_del_dia_un_solo_dueno before insert or update of day, imei on public.truck_day_route_assignments
  for each row execute function public.camion_del_dia_un_solo_dueno();

do $chk$
declare
  t constant regclass := 'public.truck_day_route_assignments'::regclass;
begin
  if not (select relrowsecurity from pg_class where oid = t) then raise exception '472: la tabla quedo sin RLS'; end if;
  if exists (select 1 from pg_policy where polrelid = t) then raise exception '472: la tabla no debe tener politicas'; end if;
  if has_table_privilege('anon', t, 'select, insert, update, delete') or has_table_privilege('authenticated', t, 'select, insert, update, delete') then
    raise exception '472: anon o authenticated conservan permisos sobre la tabla';
  end if;
  if not (has_table_privilege('service_role', t, 'select') and has_table_privilege('service_role', t, 'insert')
      and has_table_privilege('service_role', t, 'update') and has_table_privilege('service_role', t, 'delete')) then
    raise exception '472: a service_role le faltan permisos sobre la tabla';
  end if;
  if (select count(*) from pg_trigger where tgfoid = 'public.camion_del_dia_un_solo_dueno()'::regprocedure and tgenabled = 'O'
        and tgrelid in (t, 'public.truck_day_assignments'::regclass)) <> 2 then
    raise exception '472: falta el disparador en una de las dos tablas';
  end if;
end $chk$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Para deshacer:
--   drop trigger if exists camion_del_dia_un_solo_dueno on public.truck_day_assignments;
--   drop table if exists public.truck_day_route_assignments;
--   drop function if exists public.camion_del_dia_un_solo_dueno();
--   notify pgrst, 'reload schema';
-- ---------------------------------------------------------------------------

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('472_camion_de_ruta_temporal.sql', '581b0e62f09e497c4f9272fc9380a0a1f7d548a0305aab3da1bc6871d7e6c095') on conflict (name) do nothing;
