-- 414: bajar las escrituras a disco (Disk IO) — crons, revisión de fallas, latido de dispositivos.
--
-- 1) avisos-al-telefono: cada 1 min -> cada 2 min. tt-clockin: cada 2 min -> cada 5 min
--    (la ruta sube su aviso «still working» a 10 min antes para que siempre lo cubran dos pasadas).
-- 2) llama_cron ya no borra cron_tickets en cada llamada, y revisa_fallas_de_cron ya no borra cron_peticiones cada
--    15 min: las dos purgas pasan a un trabajo diario (limpia-tablas-de-cron, 09:25 UTC).
-- 3) revisa_fallas_de_cron solo mira las últimas ~5000 corridas de cron.job_run_details (runid, por su llave primaria)
--    en vez de recorrer la tabla entera. No se crea ningún índice en el esquema cron (postgres no tiene CREATE ahí).
--    La purga de job_run_details ya existe (limpia-historial-de-cron, > 2 días): se deja igual.
-- 4) security_touch_device no reescribe aparato / aparato-usuario / app_last_seen si se vieron hace < 15 min y nada
--    cambió (ruta, ip, lugar, agente, ligado). La pantalla de Seguridad cuenta «activo» con 60 min: no se nota.
-- Funciones recreadas desde la definición VIVA (pg_get_functiondef, 2026-12-16), con los cambios marcados «414».
-- Sin ALTER ROLE / ALTER DATABASE. Realtime: no cambia (Seguridad escucha security_devices/_users; el mapa, driver_locations).

CREATE OR REPLACE FUNCTION public.llama_cron(p_ruta text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  boleto text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_peticion bigint;
begin
  -- Solo rutas de cron de esta app: la función no sirve para llamar a otra parte.
  if p_ruta !~ '^/api/cron/[a-z0-9/-]+$' and p_ruta <> '/timetracker/clock-in/api/cron' then
    raise exception 'llama_cron: ruta no permitida' using errcode = '22023';
  end if;
  -- 414: los boletos viejos se borran en la limpieza diaria; el que llega tarde (más de 3 min) ya no vale.
  insert into public.cron_tickets (token, ruta) values (boleto, p_ruta);
  v_peticion := net.http_get(
    url := 'https://rtg-hub.vercel.app' || p_ruta,
    headers := jsonb_build_object('Authorization', 'Bearer boleto:' || boleto),
    timeout_milliseconds := 60000
  );
  -- Para que la revisión de fallas sepa qué ruta pidió cada respuesta (pg_net no guarda la URL).
  insert into public.cron_peticiones (request_id, ruta) values (v_peticion, p_ruta);
end $function$;

CREATE OR REPLACE FUNCTION public.revisa_fallas_de_cron()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_desde   timestamptz;
  v_hasta   timestamptz := now() - interval '2 minutes';
  v_marca   timestamptz;
  v_n       integer := 0;
  r         record;
begin
  -- Marca de la última revisión. La primera vez empieza 15 minutos atrás; nunca más de 2 horas atrás.
  insert into public.cron_revision_fallas (id, revisado_hasta) values (1, now() - interval '15 minutes')
    on conflict (id) do nothing;
  select revisado_hasta into v_marca from public.cron_revision_fallas where id = 1 for update;
  v_desde := greatest(v_marca, now() - interval '2 hours');
  if v_hasta <= v_desde then
    return 0;
  end if;

  -- 1) Trabajos de pg_cron que terminaron en 'failed'. El nombre puede faltar si el trabajo ya se borró: se usa el número.
  for r in
    select x.nombre, x.motivo, count(*) as veces
      from (
        select coalesce(j.jobname, 'job ' || d.jobid::text) as nombre,
               left(coalesce(nullif(split_part(coalesce(d.return_message, ''), chr(10), 1), ''), 'fallo sin mensaje'), 200) as motivo
          from cron.job_run_details d
          left join cron.job j on j.jobid = d.jobid
         where d.runid > (select coalesce(max(m.runid), 0) - 5000 from cron.job_run_details m)  -- 414: solo lo reciente, por el índice de runid
           and d.status = 'failed'
           and coalesce(d.end_time, d.start_time) > v_desde
           and coalesce(d.end_time, d.start_time) <= v_hasta
      ) x
     group by x.nombre, x.motivo
  loop
    perform public.registrar_falla(
      'cron'::text, 'cron'::text, r.nombre::text,
      left(r.nombre || ': ' || r.motivo || case when r.veces > 1 then ' (x' || r.veces || ' en 15 min)' else '' end, 500),
      null::text, 'pg_cron'::text, null::text, null::text, null::text, false,
      left(md5('job|' || r.nombre || '|' || r.motivo), 16),
      null::uuid
    );
    v_n := v_n + 1;
  end loop;

  -- 2) Respuestas HTTP de las rutas de cron que salieron mal. La ruta viene de cron_peticiones; sin ella, «pg_net».
  --    El mensaje no lleva el cuerpo de la respuesta ni el boleto: solo el código o el error recortado.
  for r in
    select x.ruta, x.tipo, count(*) as veces
      from (
        select coalesce(p.ruta, 'pg_net') as ruta,
               case
                 when h.timed_out then 'sin respuesta (tiempo agotado)'
                 when h.error_msg is not null then 'error de red: '
                   || left(regexp_replace(regexp_replace(h.error_msg, 'Bearer\s+\S+', '[oculto]', 'gi'), 'boleto:\S+', '[oculto]', 'g'), 120)
                 else 'HTTP ' || h.status_code::text
               end as tipo
          from net._http_response h
          left join public.cron_peticiones p on p.request_id = h.id
         where h.created > v_desde
           and h.created <= v_hasta
           and (h.status_code >= 400 or h.timed_out or h.error_msg is not null)
      ) x
     group by x.ruta, x.tipo
  loop
    perform public.registrar_falla(
      'cron'::text, 'cron'::text, r.ruta::text,
      left(r.ruta || ': ' || r.tipo || case when r.veces > 1 then ' (x' || r.veces || ' en 15 min)' else '' end, 500),
      null::text, 'pg_net'::text, null::text, null::text, null::text, false,
      left(md5('http|' || r.ruta || '|' || r.tipo), 16),
      null::uuid
    );
    v_n := v_n + 1;
  end loop;

  -- 414: la retención de cron_peticiones pasó a la limpieza diaria (limpia-tablas-de-cron).

  update public.cron_revision_fallas set revisado_hasta = v_hasta where id = 1;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION public.security_touch_device(p_device text, p_user_agent text, p_kind text, p_bound boolean DEFAULT false, p_ip text DEFAULT NULL::text, p_place text DEFAULT NULL::text, p_route text DEFAULT NULL::text, p_app text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_kind  text := case when p_kind in ('desktop', 'phone', 'browser') then p_kind else 'browser' end;
  v_ua    text := left(coalesce(p_user_agent, ''), 400);
  v_ip    text := nullif(left(coalesce(p_ip, ''), 64), '');
  v_place text := nullif(left(coalesce(p_place, ''), 120), '');
  v_route text := nullif(left(coalesce(p_route, ''), 200), '');
  v_app   text := case when p_app in ('deliveries','estimator','leads','customers','promos','warehouse_ops','recruiting','timetracker','surveys','erp') then p_app end;
  v_admin boolean := false;
  v_bound boolean := false;
begin
  if auth.uid() is null then return; end if;
  if p_device is null or length(p_device) < 8 or length(p_device) > 64 then return; end if;
  -- Solo el admin puede ligar un dispositivo; para el resto, p_bound no cuenta.
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') into v_admin;
  v_bound := v_admin and coalesce(p_bound, false);
  -- 414 (Disk IO): si este aparato ya se vio hace menos de 15 min y nada cambió, no se reescribe.
  if not exists (select 1 from public.security_devices s where s.id = p_device and s.last_seen_at > now() - interval '15 minutes'
                  and s.last_user_id = auth.uid() and (v_ip is null or s.last_ip is not distinct from v_ip)
                  and (v_place is null or s.last_place is not distinct from v_place)
                  and (v_ua = '' or s.user_agent is not distinct from v_ua) and (not v_bound or s.bound)) then
  insert into public.security_devices (id, kind, user_agent, first_user_id, last_user_id, bound, last_ip, last_place)
    values (p_device, v_kind, v_ua, auth.uid(), auth.uid(), v_bound, v_ip, v_place)
  on conflict (id) do update
    set last_seen_at = now(), last_user_id = auth.uid(), user_agent = coalesce(nullif(v_ua, ''), public.security_devices.user_agent),
        bound = public.security_devices.bound or v_bound,
        last_ip = coalesce(v_ip, public.security_devices.last_ip), last_place = coalesce(v_place, public.security_devices.last_place);
  end if;
  if not exists (select 1 from public.security_device_users u where u.device_id = p_device and u.user_id = auth.uid()
                  and u.last_seen_at > now() - interval '15 minutes'
                  and (v_ip is null or u.last_ip is not distinct from v_ip) and (v_place is null or u.last_place is not distinct from v_place)
                  and (v_route is null or u.last_route is not distinct from v_route)) then
  insert into public.security_device_users (device_id, user_id, last_ip, last_place, last_route)
    values (p_device, auth.uid(), v_ip, v_place, v_route)
  on conflict (device_id, user_id) do update
    set last_seen_at = now(), seen_count = public.security_device_users.seen_count + 1,
        last_ip = coalesce(v_ip, public.security_device_users.last_ip),
        last_place = coalesce(v_place, public.security_device_users.last_place),
        last_route = coalesce(v_route, public.security_device_users.last_route);
  end if;
  -- 289: el último uso de la app donde está (si el server mandó un módulo real).
  if v_app is not null and not exists (select 1 from public.app_last_seen a where a.user_id = auth.uid() and a.app = v_app
                                         and a.last_seen_at > now() - interval '15 minutes') then
    insert into public.app_last_seen (user_id, app, last_seen_at) values (auth.uid(), v_app, now())
    on conflict (user_id, app) do update set last_seen_at = now();
  end if;
end $function$;

select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'avisos-al-telefono'), schedule := '*/2 * * * *');
select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'tt-clockin'), schedule := '*/5 * * * *');
select cron.schedule('limpia-tablas-de-cron', '25 9 * * *', $cron$
  delete from public.cron_tickets    where created_at < now() - interval '1 hour';
  delete from public.cron_peticiones where created_at < now() - interval '2 days';
$cron$);

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('414_menos_escrituras_disco.sql', '805013c107c5d13434da44c17bcb4d1e177c51ce559ff03849f2cae2d2af5d95') on conflict (name) do nothing;
