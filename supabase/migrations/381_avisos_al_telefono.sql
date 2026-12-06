-- 381 · Los avisos importantes llegan al teléfono desde el servidor, y la hora de corte también corre en el servidor.
--
-- Por qué (dueño, 2026-12-05): el push solo salía si el navegador de quien hacía el cambio llamaba a /api/push, y solo
-- tres sitios lo hacían; anulada, rechazada, reprogramada, rechazo en la puerta, «espera aprobación» y pallets
-- corregidos no sonaban nunca. Y la escalada de la hora de corte solo corría con una pestaña abierta.
--
-- Qué cambia:
--   · notifications.pushed_at: cuándo se empujó al teléfono. Se reclama (null → now()) antes de mandar, así que el
--     navegador (/api/push) y el servidor (/api/cron/avisos-al-telefono) nunca mandan el mismo aviso dos veces.
--     Las filas viejas quedan marcadas como empujadas: el barrido nunca las toca.
--   · Trigger por sentencia en notifications: si entra un aviso que suena, despierta la ruta con llama_cron (343).
--     Nunca bloquea el insert (cualquier error se traga).
--   · avisos_de_corte: una fila por (orden + paso + hora, día) = la escalada sale una vez.
--   · pg_cron 'avisos-al-telefono' cada minuto: la hora de corte y la red de seguridad del push.
--
-- ¡La lista de kinds de abajo es la de KINDS_CON_PUSH (src/lib/push-de-avisos.ts)! La prueba push-de-avisos.test.ts
-- falla si no coinciden.
--
-- Vuelta atrás:
--   select cron.unschedule('avisos-al-telefono');
--   drop trigger if exists notifications_al_telefono on public.notifications;
--   drop function if exists public.avisa_al_telefono();
--   drop table if exists public.avisos_de_corte;
--   alter table public.notifications drop column if exists pushed_at;
--   delete from public.schema_migrations where name = '381_avisos_al_telefono.sql';

alter table public.notifications add column if not exists pushed_at timestamptz;
update public.notifications set pushed_at = created_at where pushed_at is null;
create index if not exists notifications_por_empujar_idx on public.notifications (created_at) where pushed_at is null;

create table if not exists public.avisos_de_corte (
  clave      text not null,
  dia        date not null,
  created_at timestamptz not null default now(),
  primary key (clave, dia)
);
alter table public.avisos_de_corte enable row level security;
revoke all on public.avisos_de_corte from public, anon, authenticated;

create or replace function public.avisa_al_telefono()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from nuevas
     where kind = any (array['cliente_solicitud_nueva', 'cliente_solicitud_aprobada', 'cliente_solicitud_rechazada', 'cliente_solicitud_revisar', 'canceled', 'rejected', 'customer_rejected', 'rescheduled', 'pallets_corrected', 'pending', 'pending_deadline_manager', 'pending_deadline_sales'])
  ) then
    begin
      perform public.llama_cron('/api/cron/avisos-al-telefono');
    exception when others then
      null;  -- el aviso de la campana es lo que importa; el push lo recoge pg_cron al minuto
    end;
  end if;
  return null;
end $$;
revoke all on function public.avisa_al_telefono() from public, anon, authenticated;

drop trigger if exists notifications_al_telefono on public.notifications;
create trigger notifications_al_telefono
  after insert on public.notifications
  referencing new table as nuevas
  for each statement execute function public.avisa_al_telefono();

select cron.schedule('avisos-al-telefono', '* * * * *', $cron$select public.llama_cron('/api/cron/avisos-al-telefono')$cron$);
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('381_avisos_al_telefono.sql', '686d587aa973f65896c2502a04fe904410afa19986b6385e21e14127139872e7') on conflict (name) do nothing;
