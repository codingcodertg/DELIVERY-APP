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
--   drop trigger if exists notifications_pon_creador on public.notifications; drop function if exists public.notifications_pon_creador();
--   drop trigger if exists notifications_guarda_creador on public.notifications; drop function if exists public.notifications_guarda_creador();
--   alter table public.notifications drop column if exists created_by;
--   drop table if exists public.avisos_de_corte;
--   alter table public.notifications drop column if exists pushed_at;
--   delete from public.schema_migrations where name = '381_avisos_al_telefono.sql';

alter table public.notifications add column if not exists pushed_at timestamptz;
update public.notifications set pushed_at = created_at where pushed_at is null;
create index if not exists notifications_por_empujar_idx on public.notifications (created_at) where pushed_at is null;

-- Quién insertó cada aviso: lo pone SIEMPRE este trigger (auth.uid(); null si lo inserta el servidor con service role).
-- El push de un aviso insertado por un navegador comprueba a su creador y no usa su texto (push-de-avisos-servidor.ts).
alter table public.notifications add column if not exists created_by uuid;
create or replace function public.notifications_pon_creador()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  return new;
end $$;
revoke all on function public.notifications_pon_creador() from public, anon, authenticated;
drop trigger if exists notifications_pon_creador on public.notifications;
create trigger notifications_pon_creador before insert on public.notifications
  for each row execute function public.notifications_pon_creador();
-- Y nadie cambia created_by ni pushed_at desde un navegador (la política «update own» deja editar la fila propia;
-- un revoke por columna no sirve con el grant de tabla de Supabase). El servidor (service role, auth.uid() nulo) sí.
create or replace function public.notifications_guarda_creador()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.created_by := old.created_by;
    new.pushed_at  := old.pushed_at;
  end if;
  return new;
end $$;
revoke all on function public.notifications_guarda_creador() from public, anon, authenticated;
drop trigger if exists notifications_guarda_creador on public.notifications;
create trigger notifications_guarda_creador before update on public.notifications
  for each row execute function public.notifications_guarda_creador();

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
     where kind = any (array['cliente_solicitud_nueva', 'cliente_solicitud_aprobada', 'cliente_solicitud_rechazada', 'cliente_solicitud_revisar', 'canceled', 'rejected', 'customer_rejected', 'rescheduled', 'pallets_corrected', 'pending', 'pending_deadline_manager', 'pending_deadline_sales', 'assigned', 'route_published', 'ayuda_respuesta'])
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
insert into public.schema_migrations (name, checksum) values ('381_avisos_al_telefono.sql', '18128a9e74c4bc19d3f80f39468c22642cb7a28a8c0edfb0cc685839178a4937') on conflict (name) do nothing;
