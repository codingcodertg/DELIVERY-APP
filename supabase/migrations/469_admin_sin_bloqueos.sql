-- 469 — Al admin no lo para la factura que falte. ESCRITA, SIN APLICAR.
--
-- El dueño (2026-12-28): «quiero que al admin lo dejes aprobar y entregar y todo sin necesidad de estos errores». Cambia D-399
-- (146: «siempre, el admin también») SOLO para el admin.
--
-- La única guarda que paraba a un admin por un dato que falta al aprobar, avanzar o entregar es `guard_factura_obligatoria`
-- (INVOICE_REQUIRED). Aquí se vuelve a crear desde su definición VIVA (leída de producción el 2026-12-28) con UNA línea más, la
-- marcada «-- 469», justo antes del rechazo: lo que hoy pasa sigue el mismo camino. Los demás roles, igual. Es el rol de la sesión: con «Cambiar usuario» manda la persona en la que se entró.
--
-- No se tocan: guard_delivery_stage (motivo al anular), guard_relevo, guard_factura_espera_so, guard_pendiente_material (material
-- que no ha llegado; su SO_INVOICE solo habla de poner fecha) ni guard_factura_no_es_so (un dato equivocado, no uno que falta).
--
-- ORDEN: antes o después de publicar la web, da igual. Sin ella, la app le dice al admin que la base aún pide la factura.
-- Sin datos nuevos; se puede repetir. Para deshacer: volver a crear la función sin la línea marcada «-- 469».

CREATE OR REPLACE FUNCTION public.guard_factura_obligatoria()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  regla jsonb;
  doc   text;
begin
  if auth.uid() is null then return NEW; end if;

  -- Borrador, rechazada y anulada todavia no necesitan la factura, o ya da igual.
  if coalesce(NEW.stage, 'draft') in ('draft','rejected','canceled') then return NEW; end if;
  if NEW.stage = 'pending_material' then return NEW; end if; -- 392
  -- 392: la factura que sale sola de Pending Material (avanza_factura_por_material) aun no tiene numero: se pide al agendarla.
  if current_setting('rtg.pend_mat', true) = NEW.id::text then return NEW; end if; -- 392

  -- Con factura, nada que mirar.
  if coalesce(btrim(NEW.invoice_num), '') <> '' then return NEW; end if;

  -- Una orden que YA estaba sin factura y a la que esta escritura no le cambia etapa ni tipo: pasa.
  if TG_OP = 'UPDATE'
     and NEW.stage is not distinct from OLD.stage
     and coalesce(btrim(NEW.order_type), '') = coalesce(btrim(OLD.order_type), '')
     and coalesce(btrim(OLD.invoice_num), '') = '' then
    return NEW;
  end if;

  -- Solo aqui se lee la regla del tipo.
  select s.order_type_rules -> btrim(NEW.order_type) into regla from public.settings s where s.id = 1;
  if regla is null or jsonb_typeof(regla) <> 'object' then return NEW; end if;
  doc := coalesce(regla ->> 'docRef', 'invoice');
  if doc = 'invoice' then
    if public.current_user_role() = 'admin' then return NEW; end if; -- 469: al admin no lo para la factura que falte
    raise exception 'INVOICE_REQUIRED: a % order needs its Invoice # outside draft', btrim(NEW.order_type);
  end if;
  return NEW;
end $function$;

do $chk$
declare
  def text := pg_get_functiondef('public.guard_factura_obligatoria()'::regprocedure);
begin
  if position('-- 469' in def) = 0 or position('INVOICE_REQUIRED' in def) = 0 or position('rtg.pend_mat' in def) = 0 then
    raise exception '469: guard_factura_obligatoria no quedó como se esperaba';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_guard_invoice'
                   and tgenabled = 'O' and tgfoid = 'public.guard_factura_obligatoria()'::regprocedure) then
    raise exception '469: falta el disparador deliveries_guard_invoice';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('469_admin_sin_bloqueos.sql', '8948292632d5a17f506fd3507d375fe7695cf65cd17fd8a410a9270a8ffa26c8') on conflict (name) do nothing;
