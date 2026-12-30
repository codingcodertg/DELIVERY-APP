-- 473 - Una orden que la OFICINA marca entregada se queda en su dia PROGRAMADO. ESCRITA, SIN APLICAR.
--
-- El dueno, 2026-12-30: "si le marco como entregada que se marque en el dia que estaba programada no el dia que se puso
-- delivered". Hasta aqui (219/222) toda entregada se mudaba al dia de la entrega, o al del clic si no llevaba hora.
--
-- Re-crea public.entregada_fija_fecha() desde la definicion EN VIVO (leida 2026-12-30 con pg_get_functiondef: es el
-- cuerpo de la 222). El disparador (219) y los permisos (303) no cambian; aqui se vuelven a decir.
--   1. Pasa a entregada:
--      - la marca el propio chofer (rol driver Y su nombre es el del chofer asignado): como siempre, el dia real.
--        Quien es lo dice auth.uid() contra profiles, nunca lo que mande la pantalla. Un chofer temporal no tiene
--        cuenta: las suyas las marca siempre la oficina.
--      - sin sesion (llave de servicio) o dentro de una funcion de relevo (rtg.relevo): como siempre.
--      - cualquier otra persona: el dia programado. Sin fecha, o programada para despues: hoy (Texas).
--      Una hora de entrega que ya estaba en la fila (de una entrega deshecha) no se usa para el dia.
--   2. Ya entregada y le cambian la fecha (222): se queda donde esta, que en la del chofer es su dia real y en la de la
--      oficina el programado; antes se mandaba al dia de pod_delivered_at. Sigue pasando el cambio que la lleva al dia de
--      su hora de entrega: es como el admin corrige "entregada el dia X", escribiendo las dos cosas juntas.
-- La nota del historial solo se escribe si la fecha cambia de verdad.
--
-- No choca con otras guardas: bloquea_dia_cerrado y guard_relevo_fecha son "update of delivery_date" y no corren cuando la
-- fecha la pone otro disparador. No abre ni cambia ningun dia cerrado. No toca filas.
--
-- ORDEN: antes o despues de publicar la web, da igual. Idempotente. Sin begin/commit propios.

create or replace function public.entregada_fija_fecha()
  returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hoy  date := (now() at time zone 'America/Chicago')::date;
  v_pod  date := (NEW.pod_delivered_at at time zone 'America/Chicago')::date;
  v_pod_nuevo boolean := NEW.pod_delivered_at is not null and NEW.pod_delivered_at is distinct from OLD.pod_delivered_at;
  v_dia  date;
  v_dia_real boolean;
begin
  if NEW.stage = 'delivered' and OLD.stage is distinct from 'delivered' then
    v_dia_real := auth.uid() is null
      or coalesce(current_setting('rtg.relevo', true), '') = NEW.order_no::text
      or exists (select 1 from public.profiles p
                  where p.id = auth.uid() and p.role = 'driver' and btrim(coalesce(p.full_name, '')) <> ''
                    and btrim(p.full_name) = btrim(coalesce(NEW.assigned_driver, '')));
    if v_dia_real then
      v_dia := case when v_pod_nuevo then v_pod else v_hoy end;
    elsif NEW.delivery_date <= v_hoy then
      v_dia := NEW.delivery_date; -- 473: el dia programado
    else
      v_dia := v_hoy;
    end if;
    if NEW.delivery_date is distinct from v_dia then
      insert into public.order_events (delivery_id, kind, note, created_by)
        values (NEW.id, 'edited',
                'Delivered on ' || v_dia::text || '; was scheduled for ' || coalesce(NEW.delivery_date::text, '—')
                  || ' / Entregada el ' || v_dia::text || '; estaba programada para ' || coalesce(NEW.delivery_date::text, '—'),
                auth.uid());
      NEW.delivery_date := v_dia;
    end if;
  elsif NEW.stage = 'delivered' and OLD.stage = 'delivered' and NEW.pod_delivered_at is not null
        and NEW.delivery_date is distinct from OLD.delivery_date and NEW.delivery_date is distinct from v_pod then
    -- 222: ya entregada; la fecha no se mueve. 473: se queda en la que tenia, no en la de la hora de entrega.
    v_dia := case when v_pod_nuevo then v_pod else coalesce(OLD.delivery_date, v_pod) end;
    insert into public.order_events (delivery_id, kind, note, created_by)
      values (NEW.id, 'edited',
              'Delivery date kept on ' || v_dia::text || ' (already delivered); ' || coalesce(NEW.delivery_date::text, '—') || ' was not applied'
                || ' / La fecha se queda en ' || v_dia::text || ' (ya entregada); no se aplico ' || coalesce(NEW.delivery_date::text, '—'),
              auth.uid());
    NEW.delivery_date := v_dia;
  end if;
  return NEW;
end $$;

revoke execute on function public.entregada_fija_fecha() from public, anon;
grant execute on function public.entregada_fija_fecha() to authenticated, service_role;

do $chk$
declare
  f text := pg_get_functiondef('public.entregada_fija_fecha()'::regprocedure);
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_zz_entregada_fija_fecha'
                    and tgfoid = 'public.entregada_fija_fecha()'::regprocedure and tgenabled = 'O') then
    raise exception '473: falta el disparador de la 219 o esta apagado';
  end if;
  if position('-- 473: el dia programado' in f) = 0 or position('already delivered' in f) = 0 or position('rtg.relevo' in f) = 0 then
    raise exception '473: la funcion no quedo como debia';
  end if;
  if has_function_privilege('anon', 'public.entregada_fija_fecha()', 'execute') then
    raise exception '473: anon puede ejecutar la funcion (303)';
  end if;
end $chk$;

-- ---------------------------------------------------------------------------
-- Para deshacer: volver a crear la funcion con el cuerpo de la 222 (lo que estaba en vivo) y
--   delete from public.schema_migrations where name = '473_entregada_en_su_dia_programado.sql';
-- Las ordenes ya marcadas se quedan en el dia en que esten.
-- ---------------------------------------------------------------------------

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('473_entregada_en_su_dia_programado.sql', '7d741e1901a5b68ee6fc8eeda33dfb00d75b3f453ad5523b79484c7aab352a2c') on conflict (name) do nothing;
