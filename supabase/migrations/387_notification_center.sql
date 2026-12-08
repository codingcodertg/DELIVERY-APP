-- 387 · Notification Center (D-NEXT, 2026-12-08): la matriz de avisos del dueño pasa del código a una tabla que el
-- admin enciende y apaga desde el hub (/home/notificaciones, pestaña «Settings»).
--
-- El dueño: «no quiero solo un bell; que sea como un app, más grande, que diga Notification Center, y que el admin pueda
-- encender/apagar y cambiar permisos así como el excel» (notifications.xlsx, la matriz de la 386).
--
-- Depende de la 386 (aplicada el 2026-12-07/08): sus kinds y el permiso «Nick».
--
-- Qué hace:
--   1. public.avisos_config: un renglón por fila de la hoja (switch general `encendido`). `controlable = false` para lo que
--      manda otro sistema (Time Tracker, chat) o no existe aún: se enseña, no se cambia aquí todavía.
--   2. public.avisos_config_celdas: (fila, columna de puesto) con los `kinds` que ese puesto recibe por esa fila, y
--      `campana` / `push`. Sembradas IGUAL que el código de hoy (la semilla sale de src/lib/avisos-config.ts y la prueba
--      avisos-config.test.ts compara este SQL con ella): aplicar la 387 no cambia ningún aviso.
--   3. RLS: leen los autenticados (la pantalla); escribe solo el admin (public.is_admin()). El trigger lee como dueño.
--   4. Trigger BEFORE INSERT en public.notifications (`avisos_config_filtra`), la misma regla que `decideAviso` en TS:
--        · fila apagada → no se crea el aviso para nadie;
--        · si el destinatario cae en celdas del kind (por rol/permiso): las dos apagadas → no se crea; solo push → se
--          crea ya leído (suena, no ensucia la campana);
--        · si no cae en ninguna celda → como hoy.
--      Cualquier error del filtro deja pasar el aviso: el filtro nunca impide guardar nada.
--   5. El push del servidor (/api/cron/avisos-al-telefono) lee las mismas tablas; sin la 387, usa KINDS_CON_PUSH.
--
-- Vuelta atrás:
--   drop trigger if exists notifications_filtra_por_config on public.notifications;
--   drop function if exists public.avisos_config_filtra();
--   drop function if exists public.avisos_columnas_de(uuid);
--   drop table if exists public.avisos_config_celdas; drop table if exists public.avisos_config;
--   delete from public.schema_migrations where name = '387_notification_center.sql';

-- 1 · Tablas ---------------------------------------------------------------------------------------------------------
create table if not exists public.avisos_config (
  fila        integer primary key,
  categoria   text not null,
  titulo_en   text not null,
  titulo_es   text not null,
  encendido   boolean not null default true,
  controlable boolean not null default true,
  nota        text,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);

create table if not exists public.avisos_config_celdas (
  fila       integer not null references public.avisos_config(fila) on delete cascade,
  columna    text not null check (columna in ('admin','nick','manager','ap','ar','sales','wh_sup','wh_assoc','driver','logistics','all_staff')),
  kinds      text[] not null default '{}',
  campana    boolean not null default true,
  push       boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (fila, columna)
);
create index if not exists avisos_config_celdas_kinds on public.avisos_config_celdas using gin (kinds);

-- Quién y cuándo, lo pone la base (no el navegador).
create or replace function public.avisos_config_sello()
  returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
revoke all on function public.avisos_config_sello() from public, anon;
drop trigger if exists avisos_config_sello on public.avisos_config;
create trigger avisos_config_sello before update on public.avisos_config for each row execute function public.avisos_config_sello();
drop trigger if exists avisos_config_celdas_sello on public.avisos_config_celdas;
create trigger avisos_config_celdas_sello before update on public.avisos_config_celdas for each row execute function public.avisos_config_sello();

-- 3 · RLS ------------------------------------------------------------------------------------------------------------
alter table public.avisos_config enable row level security;
alter table public.avisos_config_celdas enable row level security;
revoke all on public.avisos_config, public.avisos_config_celdas from anon;
grant select on public.avisos_config, public.avisos_config_celdas to authenticated;
-- Solo las columnas que la pantalla cambia: el switch general y cada campana/push. Quién recibe qué (`kinds`) no.
grant update (encendido) on public.avisos_config to authenticated;
grant update (campana, push) on public.avisos_config_celdas to authenticated;

drop policy if exists avisos_config_lee on public.avisos_config;
create policy avisos_config_lee on public.avisos_config for select to authenticated using (true);
drop policy if exists avisos_config_admin on public.avisos_config;
create policy avisos_config_admin on public.avisos_config for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists avisos_config_celdas_lee on public.avisos_config_celdas;
create policy avisos_config_celdas_lee on public.avisos_config_celdas for select to authenticated using (true);
drop policy if exists avisos_config_celdas_admin on public.avisos_config_celdas;
-- Solo celdas de filas controlables.
create policy avisos_config_celdas_admin on public.avisos_config_celdas for update to authenticated
  using (public.is_admin())
  with check (public.is_admin() and exists (select 1 from public.avisos_config a where a.fila = avisos_config_celdas.fila and a.controlable));

-- 2 · Semilla (= SEMILLA_DE_AVISOS de src/lib/avisos-config.ts; no la edites a mano: la prueba la compara) ------------
insert into public.avisos_config (fila, categoria, titulo_en, titulo_es, encendido, controlable, nota) values
  (1, 'Wh Ops', 'Scrap was adjusted', 'Se ajustó una merma', true, true, null),
  (2, 'Wh Ops', 'End-of-day summary if scrap was uploaded today', 'Resumen del día si hubo merma', true, true, null),
  (3, 'Wh Ops', 'Scrap approved', 'Merma aprobada', true, true, null),
  (4, 'Deliveries', 'Order / delivery awaiting approval', 'Orden por aprobar', true, true, null),
  (5, 'Deliveries', 'Pending order past the cutoff', 'Orden pendiente pasada la hora de corte', true, true, null),
  (6, 'Deliveries', 'Customer delivery below price discount', 'Envío por debajo del descuento', true, true, null),
  (7, 'Deliveries', 'Order approved, ready to prepare', 'Orden aprobada, lista para preparar', true, true, null),
  (8, 'Deliveries', 'New delivery was scheduled', 'Entrega nueva programada', true, true, null),
  (9, 'Deliveries', 'Picked up before warehouse marked it ready', 'Recogida antes de marcarla lista', true, true, null),
  (10, 'Deliveries', 'Pallets corrected', 'Pallets corregidos', true, true, null),
  (11, 'Deliveries', 'A driver took an order', 'Un chofer tomó una orden', true, true, null),
  (12, 'Deliveries', 'Customer rejected the order at the door', 'El cliente rechazó la orden en la puerta', true, true, null),
  (13, 'Deliveries', 'Order stage changes (rejected, ready, picked up, delivered, canceled)', 'Cambios de etapa (rechazada, lista, recogida, entregada, anulada)', true, true, 'Sales = the order''s owner.'),
  (14, 'Deliveries', 'Order rescheduled', 'Orden reprogramada', true, true, 'Sales = the order''s owner.'),
  (16, 'Deliveries', 'No delivery date 1 week after order', 'Sin fecha de entrega a la semana', true, true, null),
  (17, 'Deliveries', 'Stop assigned to you', 'Parada asignada a ti', true, true, null),
  (18, 'Deliveries', 'Route published', 'Ruta publicada', true, true, null),
  (19, 'Deliveries', '"You''re at X" / "You left X without marking it"', '«Estás en X» / «Saliste de X sin marcarla»', true, false, 'On-screen only (owner''s decision 2026-12-07).'),
  (20, 'Leads', 'Lead marked on or past Appointment stage', 'Lead en Cita o más allá', true, true, null),
  (21, 'Leads', 'No calls in last 24 hrs: follow up', 'Sin llamadas en 24 h: dar seguimiento', true, false, 'Not built yet.'),
  (22, 'Quote Builder', 'Quote was made', 'Se hizo una cotización', true, true, null),
  (23, 'Customers', 'New customer / customer change request', 'Solicitud de cliente nuevo o de cambio', true, true, null),
  (24, 'Customers', 'Assignment request', 'Solicitud de asignación', true, true, null),
  (25, 'Customers', 'Customer / assignment request updated or answered', 'Solicitud de cliente o asignación respondida', true, true, null),
  (26, 'Inventory', 'New inventory request', 'Solicitud de inventario nueva', true, true, null),
  (27, 'Inventory', 'Inventory request updated', 'Solicitud de inventario actualizada', true, true, null),
  (28, 'HR Mgmt', 'New employee added', 'Empleado nuevo', true, true, null),
  (29, 'Time Tracker', 'Shift: reminder before, start, late, end, forgot to clock out', 'Turno: aviso antes, inicio, tarde, fin, olvidó fichar salida', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (30, 'Time Tracker', 'Lunch reminder; overtime coming / in overtime', 'Almuerzo; horas extra por llegar / en horas extra', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (31, 'Time Tracker', 'Away past return time', 'Fuera pasada la hora de regreso', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (32, 'Time Tracker', '8 PM "still working?" then auto clock-out', '8 PM «¿sigues trabajando?» y salida automática', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (33, 'Time Tracker', 'Time off approved/denied; admin clocked you in/out', 'Tiempo libre aprobado/negado; el admin te fichó', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (34, 'Time Tracker', 'Employee late, forgot to clock out, auto clock-out', 'Empleado tarde, olvidó salida, salida automática', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (35, 'Time Tracker', 'Clocked in off-site, with no shift, or at another store', 'Fichó fuera, sin turno o en otra tienda', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (36, 'Time Tracker', 'Time-off / time change requests; approve hours at pay-week end', 'Solicitudes de tiempo; aprobar horas al cierre', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (37, 'Time Tracker', 'Excess overtime hours', 'Horas extra de más', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (38, 'Time Tracker', 'Store ready for payroll review', 'Tienda lista para revisar nómina', true, false, 'Sent by Time Tracker (its own push). Not switchable here yet.'),
  (39, 'Messaging', 'Chat message', 'Mensaje de chat', true, false, 'Pushed by the chat itself. Not switchable here yet.'),
  (40, 'Messaging', 'Reply to your help request', 'Respuesta a tu solicitud de ayuda', true, true, null)
on conflict (fila) do nothing;
insert into public.avisos_config_celdas (fila, columna, kinds, campana, push) values
  (1, 'admin', array['scrap_adjusted'], true, true),
  (2, 'manager', array['scrap_daily_summary'], true, true),
  (2, 'ap', array['scrap_daily_summary'], true, true),
  (3, 'wh_sup', array['scrap_approved'], true, true),
  (4, 'manager', array['pending'], true, true),
  (4, 'ap', array['pending'], true, true),
  (5, 'manager', array['pending_deadline_manager'], true, true),
  (5, 'ap', array['pending_deadline_manager'], true, true),
  (6, 'manager', array['fee_below_discount'], true, true),
  (6, 'ap', array['fee_below_discount'], true, true),
  (7, 'wh_sup', array['approved'], true, false),
  (7, 'wh_assoc', array['approved'], true, false),
  (8, 'wh_sup', array['delivery_scheduled'], true, true),
  (9, 'wh_sup', array['picked_up_not_ready_sup'], true, true),
  (9, 'logistics', array['picked_up_not_ready'], true, false),
  (10, 'wh_sup', array['pallets_corrected'], true, true),
  (10, 'logistics', array['pallets_corrected'], true, true),
  (11, 'logistics', array['tomada_por_chofer'], true, false),
  (12, 'admin', array['customer_rejected'], true, true),
  (12, 'logistics', array['customer_rejected'], true, true),
  (13, 'sales', array['rejected', 'ready', 'picked_up', 'delivered', 'canceled'], true, true),
  (14, 'sales', array['rescheduled'], true, true),
  (16, 'sales', array['no_delivery_date_7d'], true, true),
  (17, 'driver', array['assigned'], true, true),
  (18, 'driver', array['route_published'], true, true),
  (19, 'driver', '{}'::text[], true, false),
  (20, 'admin', array['lead_appointment'], true, true),
  (21, 'manager', '{}'::text[], true, true),
  (21, 'sales', '{}'::text[], true, true),
  (22, 'admin', array['quote_created'], true, true),
  (23, 'admin', array['cliente_solicitud_nueva'], true, false),
  (23, 'nick', array['cliente_solicitud_nueva_gerente'], true, true),
  (23, 'manager', array['cliente_solicitud_nueva_gerente'], true, true),
  (24, 'admin', array['assign_request'], true, false),
  (25, 'sales', array['cliente_solicitud_aprobada', 'cliente_solicitud_rechazada', 'cliente_solicitud_revisar', 'assign_request_approved', 'assign_request_rejected'], true, false),
  (25, 'manager', array['solicitud_respondida_gerente'], true, true),
  (26, 'nick', array['inventory_request_new'], true, true),
  (27, 'manager', array['inventory_request_updated'], true, true),
  (27, 'ap', array['inventory_request_updated'], true, true),
  (28, 'admin', array['employee_added'], true, true),
  (28, 'manager', array['employee_added'], true, true),
  (29, 'all_staff', '{}'::text[], false, true),
  (30, 'all_staff', '{}'::text[], false, true),
  (31, 'all_staff', '{}'::text[], false, true),
  (32, 'all_staff', '{}'::text[], false, true),
  (33, 'all_staff', '{}'::text[], false, true),
  (34, 'manager', '{}'::text[], false, true),
  (35, 'manager', '{}'::text[], false, true),
  (36, 'manager', '{}'::text[], false, true),
  (37, 'manager', '{}'::text[], true, true),
  (38, 'admin', '{}'::text[], true, true),
  (39, 'all_staff', '{}'::text[], false, true),
  (40, 'all_staff', array['ayuda_respuesta'], true, true)
on conflict (fila, columna) do nothing;

-- 4 · El filtro ------------------------------------------------------------------------------------------------------
-- Las columnas de la hoja en que cae una persona (= columnasDe de avisos-config.ts).
create or replace function public.avisos_columnas_de(p_user uuid)
  returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce((
    select array_remove(array[
      case when p.role = 'admin' then 'admin' end,
      case when 'notif_customer_inventory' = any(coalesce(p.permissions, '{}')) then 'nick' end,
      case when p.role = 'manager' then 'manager' end,
      case when p.role = 'accounting' then 'ap' end,
      case when p.role = 'accounting' then 'ar' end,
      case when p.role = 'sales' then 'sales' end,
      case when p.role = 'warehouse' and 'warehouse_ops_supervisor' = any(coalesce(p.permissions, '{}')) then 'wh_sup' end,
      case when p.role = 'warehouse' and not ('warehouse_ops_supervisor' = any(coalesce(p.permissions, '{}'))) then 'wh_assoc' end,
      case when p.role = 'driver' then 'driver' end,
      case when p.role = 'logistics' then 'logistics' end,
      'all_staff'
    ]::text[], null)
    from public.profiles p where p.id = p_user
  ), array['all_staff']);
$$;
revoke all on function public.avisos_columnas_de(uuid) from public, anon, authenticated;

create or replace function public.avisos_config_filtra()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mias    text[];
  hay     boolean;
  apagada boolean;
  campana boolean;
  suena   boolean;
begin
  if new.kind is null then return new; end if;
  select true, bool_or(not a.encendido) into hay, apagada
    from public.avisos_config_celdas c join public.avisos_config a on a.fila = c.fila
   where a.controlable and new.kind = any(c.kinds);
  if not coalesce(hay, false) then return new; end if;   -- kind fuera de la tabla: como siempre
  if apagada then return null; end if;                    -- switch general apagado: para nadie

  mias := public.avisos_columnas_de(new.user_id);
  select bool_or(c.campana), bool_or(c.push) into campana, suena
    from public.avisos_config_celdas c join public.avisos_config a on a.fila = c.fila
   where a.controlable and new.kind = any(c.kinds) and c.columna = any(mias);
  if campana is null then return new; end if;             -- no cae en ninguna celda: como hoy
  if not campana and not suena then return null; end if;  -- su celda está apagada
  if not campana then new.read := true; end if;           -- solo push: suena, pero no ensucia la campana
  return new;
exception when others then
  raise warning 'avisos_config_filtra: %', sqlerrm;
  return new;                                             -- el filtro nunca impide guardar un aviso
end $$;
revoke all on function public.avisos_config_filtra() from public, anon, authenticated;

drop trigger if exists notifications_filtra_por_config on public.notifications;
create trigger notifications_filtra_por_config
  before insert on public.notifications
  for each row execute function public.avisos_config_filtra();

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('387_notification_center.sql', '3d8d5d9e8a03c4013a7e0d0b088c2d994b13809603b147797fdb384091db44d3') on conflict (name) do nothing;
