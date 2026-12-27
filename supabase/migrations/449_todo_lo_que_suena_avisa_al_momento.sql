-- =====================================================================================================================
-- 449 — Todo aviso que suena despierta al servidor al momento. ESCRITA, SIN APLICAR.
--
-- Qué pasaba: avisa_al_telefono() solo despierta al servidor con una lista fija de kinds (la de la 386). Los que suenan porque
-- el Notification Center los tiene con push (assign_request, approved, cliente_solicitud_nueva y otros) esperaban al barrido
-- de cada 2 minutos.
-- Qué cambia: además de la lista fija, mira la configuración. No cambia QUÉ suena, que lo decide el servidor: solo CUÁNDO.
-- Parte de la definición viva de producción (2026-12-27, igual a la de la 386). La lista fija se queda letra por letra.
--
-- Todo va dentro del bloque con excepción: si la lectura de la configuración fallara, el aviso de la campana se guarda igual y
-- el push lo recoge el barrido. Coste: una subtransacción por cada inserción en notifications (antes, solo en las de la lista)
-- y una llamada más a /api/cron/avisos-al-telefono por cada inserción de los kinds nuevos.
--
-- ORDEN: da igual antes o después de la web. No toca tablas, políticas, el trigger ni permisos. Se puede repetir.
-- Para deshacer: volver a crear la función como está en la 386, y
--   delete from public.schema_migrations where name = '449_todo_lo_que_suena_avisa_al_momento.sql';
-- =====================================================================================================================

do $pre$
begin
  if to_regprocedure('public.avisa_al_telefono()') is null or to_regprocedure('public.llama_cron(text)') is null then
    raise exception '449: falta la 381 o la 386';
  end if;
  if to_regclass('public.avisos_config') is null or to_regclass('public.avisos_config_celdas') is null then
    raise exception '449: falta la 387';
  end if;
end $pre$;

create or replace function public.avisa_al_telefono()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  begin
    if exists (
      select 1 from nuevas
       where kind = any (array['canceled', 'rejected', 'customer_rejected', 'rescheduled', 'pallets_corrected', 'pending', 'pending_deadline_manager', 'assigned', 'route_published', 'ayuda_respuesta', 'scrap_adjusted', 'scrap_approved', 'scrap_daily_summary', 'fee_below_discount', 'delivery_scheduled', 'picked_up_not_ready_sup', 'no_delivery_date_7d', 'ready', 'picked_up', 'delivered', 'lead_appointment', 'quote_created', 'cliente_solicitud_nueva_gerente', 'solicitud_respondida_gerente', 'inventory_request_new', 'inventory_request_updated', 'employee_added'])
    ) or exists (
      select 1
        from nuevas n
        join public.avisos_config_celdas c on n.kind = any (c.kinds)
        join public.avisos_config a on a.fila = c.fila
       where a.controlable and a.encendido and c.push
    ) then
      perform public.llama_cron('/api/cron/avisos-al-telefono');
    end if;
  exception when others then
    null;  -- el aviso de la campana es lo que importa; el push lo recoge pg_cron
  end;
  return null;
end $function$;

revoke all on function public.avisa_al_telefono() from public, anon, authenticated;

do $chk$
begin
  if not (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.avisa_al_telefono()'::regprocedure) then
    raise exception '449: avisa_al_telefono cambio de forma';
  end if;
  if has_function_privilege('anon', 'public.avisa_al_telefono()', 'execute') or has_function_privilege('authenticated', 'public.avisa_al_telefono()', 'execute') then
    raise exception '449: avisa_al_telefono no debe ser llamable desde el navegador';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.notifications'::regclass and tgfoid = 'public.avisa_al_telefono()'::regprocedure and tgenabled <> 'D') then
    raise exception '449: notifications no tiene el trigger que llama a avisa_al_telefono';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('449_todo_lo_que_suena_avisa_al_momento.sql', '2292ff5add87909380987ca6c702c63ab93cb914d4c4315cc649cc046fdceea7') on conflict (name) do nothing;
