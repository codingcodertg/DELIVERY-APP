-- 399: el sueño de 15 a 30 min del autoparo se paga en la misma fila (solo la lista de autoparo).
--
-- Hueco (2026-12-13, PR #1152 / timetracker#10): para quien tiene el autoparo de 30 min (hoy solo el dueño,
-- AUTOPARO_EMPLOYEE_UIDS en src/lib/timetracker/inactividad.ts) la regla es "menos de 30 min sin actividad se
-- paga". Pero si la computadora se SUSPENDE (el renderer se congela, no hay latidos), al despertar el primer latido
-- salta más de 16 min y esta función (305) cerraba la fila en el último latido ('closed:guard'). Por eso el cliente
-- cortaba a los 15 min y seguía en otra fila: un sueño de 15 a 30 min no se pagaba (y si el cliente no cortaba,
-- la base cerraba la sesión).
--
-- Cambio mínimo: para esos employee_uid el salto tolerado sube de 960000 ms (16 min) a 2160000 ms (36 min = 30 del
-- autoparo + hasta 2 min entre escrituras + reintentos de red + margen). El cliente corta (autoparo) a los 30 min.
-- Todo lo demás sale tal cual de la definición VIVA en producción (incluido el tope de 10 h de la 372).
-- La lista debe coincidir con AUTOPARO_EMPLOYEE_UIDS. No toca datos ni roles.

create or replace function timetracker.corta_salto_de_latido()
returns trigger
language plpgsql
as $function$
begin
  -- 372: cronómetro web. Sin corte por salto de latido; solo el tope de 10 h desde el arranque.
  if OLD.is_live is true and OLD.source = 'timer' then
    if OLD.start_ms is not null and NEW.end_ms is not null
       and NEW.end_ms > OLD.start_ms + 36000000 then
      NEW.is_live := false;
      NEW.end_ms := OLD.start_ms + 36000000;
      NEW.duration_seconds := greatest(0, 36000 - coalesce(NEW.lunch_seconds, 0) - coalesce(NEW.break_seconds, 0) - coalesce(NEW.idle_seconds, 0));
      NEW.live_note := 'closed:cap10h';
    end if;
    return NEW;
  end if;

  -- 305: escritorio y el resto. 399: la lista de autoparo tolera hasta 36 min (sueño < 30 min se paga).
  if OLD.is_live is true and NEW.is_live is true
     and OLD.end_ms is not null and NEW.end_ms is not null
     and NEW.end_ms - OLD.end_ms > (case when OLD.employee_uid in ('acf43ad5-a937-419b-980c-ef57d45b67c6')
                                         then 2160000 else 960000 end) then
    NEW.is_live := false;
    NEW.end_ms := OLD.end_ms;
    NEW.duration_seconds := OLD.duration_seconds;
    NEW.live_note := 'closed:guard';
  end if;
  return NEW;
end
$function$;

do $chk$
begin
  if position('2160000' in pg_get_functiondef('timetracker.corta_salto_de_latido()'::regprocedure)) = 0 then
    raise exception '399: corta_salto_de_latido no quedó con el límite de autoparo';
  end if;
end
$chk$;

-- Rollback (no ejecutar en el flujo normal): volver a la definición anterior = esta misma función sin el CASE,
-- con "NEW.end_ms - OLD.end_ms > 960000" (el texto de la 372/305), y
-- delete from public.schema_migrations where name = '399_tt_sueno_autoparo_30min.sql';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('399_tt_sueno_autoparo_30min.sql', '2cb77881741f2a79768daabfb036860efd6e9b850427ea85019d3016bc2c5883') on conflict (name) do nothing;
