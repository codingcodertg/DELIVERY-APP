-- ---------------------------------------------------------------------------
-- 366 · Editar cargas: cuántos pallets lleva cada carga de una orden partida, dos o más a la vez
-- ---------------------------------------------------------------------------
-- POR QUÉ. El dueño, 2026-12-01, desde el Gestor de Rutas (una orden partida en dos cargas de 10 y 4): «que uno también
-- pueda cambiar esos montos a 8 y 6». Para DOS cargas ya existía reparte_cargas (157), detrás de un window.prompt en la
-- tabla de paradas; no había forma con tres o más cargas, ni desde la ruta del plan o la ficha.
--
-- QUÉ. public.reparte_cargas_varias(p_cargas uuid[], p_pallets numeric[]): cada carga de p_cargas pasa a llevar el
-- p_pallets de su misma posición, en UNA transacción. Es reparte_cargas (definición EN VIVO leída el 2026-12-01, igual
-- a la de la 157) generalizada a N cargas, con las mismas reglas y la misma nota en el historial:
--   · quien llama: auth.uid() y puede_partir_cargas() (admin, logística, gerente, accounting con el módulo);
--   · SECURITY INVOKER, como reparte_cargas: los UPDATE pasan por la RLS y por guard_delivery_stage de quien llama;
--   · las filas se bloquean FOR UPDATE ordenadas por id (dos llamadas cruzadas no se esperan una a la otra);
--   · todas hermanas (misma order_no e is_training, con letra), ninguna paso de relevo (RELEVO_FIJO, D-898);
--   · todas aún pendientes de ruta: pending, approved, fulfilling, ready (las mismas etapas de partir y repartir);
--   · cada una lleva al menos 1 pallet (el cuadro pide ≥ 1; reparte_cargas pedía > 0) y la SUMA no cambia;
--   · cada fila escribe el campo que tiene en uso (recuento si lo hay, si no estimación), y debe escribir 1 fila (CARGA_UNSEEN);
--   · order_events: 'edited' con 'Loads re-split: #<código><letra> takes N of TOTAL pallets' en cada carga que cambia.
-- No re-crea reparte_cargas (los clientes publicados la siguen llamando) ni pallets_de_la_carga (en vivo tiene otro
-- search_path que el fichero 157: se usa tal cual). No toca carga_parcial (357) ni sus intentos: aquello parte al recoger,
-- esto solo reparte entre cargas que todavía no salieron. Sin clave de idempotencia: los valores son absolutos, repetir
-- la llamada deja lo mismo.
--
-- AMPLIACIÓN (el dueño, mismo día: «y la opción de poder partir otra carga en partial también»): public.editar_cargas(
-- p_cargas uuid[], p_pallets numeric[], p_quitar uuid[], p_nuevas numeric[]) hace en UNA transacción lo de «Editar cargas»
-- con cargas que se añaden («+ Partir otra carga») o se quitan (vuelven a juntarse), sin cambiar el total. No copia reglas:
-- compone las funciones EN VIVO (leídas el 2026-12-01) que ya las tienen, en este orden:
--   1. cada carga de p_quitar se junta en p_cargas[1] con juntar_cargas (definer solo por el DELETE; mira tienda, etapa
--      y que no tenga recogida ni comprobante; queda en deliveries_borradas y deja su nota 'Loads joined').
--   2. las que quedan se reparten con reparte_cargas_varias (arriba), con p_cargas[1] guardando además lo de las nuevas.
--   3. cada nueva nace con partir_carga desde p_cargas[1] (la misma copia de columnas y las notas 'Split at planning').
-- Si algo falla, no queda nada. Cada carga, al menos 1 pallet; la suma final, la misma de antes.
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. NO SE APLICA desde la rama.
--
-- Para deshacer: drop function if exists public.editar_cargas(uuid[], numeric[], uuid[], numeric[]);
--                drop function if exists public.reparte_cargas_varias(uuid[], numeric[]);
--                delete from public.schema_migrations where name = '366_editar_cargas.sql';
-- ---------------------------------------------------------------------------

create or replace function public.reparte_cargas_varias(p_cargas uuid[], p_pallets numeric[])
  returns void language plpgsql set search_path = public as $$
declare
  filas    public.deliveries[];
  f        public.deliveries;
  primera  public.deliveries;
  nuevo    numeric;
  total    numeric := 0;
  suma     numeric := 0;
  n        integer;
  i        integer;
begin
  if auth.uid() is null or not public.puede_partir_cargas() then
    raise exception 'CARGA_FORBIDDEN: only admin, logistics or office split a load' using errcode = '42501';
  end if;
  if p_cargas is null or p_pallets is null or coalesce(array_length(p_cargas, 1), 0) < 2
     or array_length(p_cargas, 1) <> coalesce(array_length(p_pallets, 1), 0) then
    raise exception 'CARGA_BAD_SPLIT: give two or more loads, each with its pallets';
  end if;
  if (select count(distinct x) from unnest(p_cargas) x) <> array_length(p_cargas, 1) then
    raise exception 'CARGA_SAME: a load is listed twice';
  end if;

  -- Siempre en el mismo orden (por id), para que dos llamadas cruzadas no se esperen una a la otra.
  select array_agg(s.x order by (s.x).id) into filas
    from (select d as x from public.deliveries d where d.id = any (p_cargas) order by d.id for update) s;
  if coalesce(array_length(filas, 1), 0) <> array_length(p_cargas, 1) then
    raise exception 'CARGA_NOT_FOUND';
  end if;

  primera := filas[1];
  foreach f in array filas loop
    if f.order_no <> primera.order_no or f.is_training <> primera.is_training or f.order_suffix is null then
      raise exception 'CARGA_NOT_SIBLINGS: #% and #% are not loads of the same order', primera.order_no, f.order_no;
    end if;
    if f.relay_step is not null then
      raise exception 'RELEVO_FIJO: a relay transfer step is not split into loads';
    end if;
    if f.stage not in ('pending', 'approved', 'fulfilling', 'ready') then
      raise exception 'CARGA_STAGE: every load must still be pending (#% is %)', f.order_suffix, f.stage;
    end if;
    total := total + coalesce(public.pallets_de_la_carga(f), 0);
  end loop;

  for i in 1 .. array_length(p_pallets, 1) loop
    if p_pallets[i] is null or p_pallets[i] < 1 then
      raise exception 'CARGA_BAD_SPLIT: each load takes at least 1 pallet (got %)', p_pallets[i];
    end if;
    suma := suma + p_pallets[i];
  end loop;
  if suma <> total then
    raise exception 'CARGA_BAD_SPLIT: the loads must add up to % (got %)', total, suma;
  end if;

  for i in 1 .. array_length(p_cargas, 1) loop
    select * into f from unnest(filas) x where x.id = p_cargas[i];
    nuevo := p_pallets[i];
    continue when nuevo = coalesce(public.pallets_de_la_carga(f), 0);
    update public.deliveries
       set est_pallets    = case when actual_pallets is null then nuevo else est_pallets end,
           actual_pallets = case when actual_pallets is null then actual_pallets else nuevo end
     where id = f.id;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'CARGA_UNSEEN: load #% could not be written', f.order_suffix; end if;
    insert into public.order_events (delivery_id, kind, note, created_by) values
      (f.id, 'edited', format('Loads re-split: #%s%s takes %s of %s pallets', coalesce(f.order_code, f.order_no::text), f.order_suffix, nuevo, total), auth.uid());
  end loop;
end $$;
revoke execute on function public.reparte_cargas_varias(uuid[], numeric[]) from public, anon;
grant execute on function public.reparte_cargas_varias(uuid[], numeric[]) to authenticated;

create or replace function public.editar_cargas(p_cargas uuid[], p_pallets numeric[], p_quitar uuid[] default '{}', p_nuevas numeric[] default '{}')
  returns void language plpgsql set search_path = public as $$
declare
  k        public.deliveries;
  f        public.deliveries;
  q        uuid;
  n        numeric;
  extra    numeric := 0;
  total    numeric := 0;
  final    numeric := 0;
  repartir numeric[];
begin
  if auth.uid() is null or not public.puede_partir_cargas() then
    raise exception 'CARGA_FORBIDDEN: only admin, logistics or office split a load' using errcode = '42501';
  end if;
  p_quitar := coalesce(p_quitar, '{}');
  p_nuevas := coalesce(p_nuevas, '{}');
  if p_cargas is null or p_pallets is null or coalesce(array_length(p_cargas, 1), 0) < 1
     or array_length(p_cargas, 1) <> coalesce(array_length(p_pallets, 1), 0) then
    raise exception 'CARGA_BAD_SPLIT: give the loads that stay, each with its pallets';
  end if;
  if p_cargas && p_quitar then raise exception 'CARGA_SAME: a load cannot stay and be removed'; end if;

  -- El total de antes: todas las que se tocan, bloqueadas por id. Mismas reglas que reparte_cargas_varias.
  for f in select * from public.deliveries d where d.id = any (p_cargas || p_quitar) order by d.id for update loop
    if k.id is null then k := f; end if;
    if f.order_no <> k.order_no or f.is_training <> k.is_training then
      raise exception 'CARGA_NOT_SIBLINGS: #% and #% are not loads of the same order', k.order_no, f.order_no;
    end if;
    if f.relay_step is not null then raise exception 'RELEVO_FIJO: a relay transfer step is not split into loads'; end if;
    if f.stage not in ('pending', 'approved', 'fulfilling', 'ready') then
      raise exception 'CARGA_STAGE: every load must still be pending (#% is %)', f.order_suffix, f.stage;
    end if;
    total := total + coalesce(public.pallets_de_la_carga(f), 0);
  end loop;
  if (select count(*) from public.deliveries d where d.id = any (p_cargas || p_quitar))
     <> coalesce(array_length(p_cargas || p_quitar, 1), 0) then
    raise exception 'CARGA_NOT_FOUND';
  end if;

  foreach n in array p_pallets || p_nuevas loop
    if n is null or n < 1 then raise exception 'CARGA_BAD_SPLIT: each load takes at least 1 pallet (got %)', n; end if;
    final := final + n;
  end loop;
  if final <> total then raise exception 'CARGA_BAD_SPLIT: the loads must add up to % (got %)', total, final; end if;
  foreach n in array p_nuevas loop extra := extra + n; end loop;

  -- 1. Las que se quitan vuelven a la primera.
  foreach q in array p_quitar loop
    perform public.juntar_cargas(p_cargas[1], q);
  end loop;

  -- 2. Las que quedan: la primera guarda además lo de las nuevas, que salen de ella en el paso 3.
  repartir := p_pallets;
  repartir[1] := repartir[1] + extra;
  if array_length(p_cargas, 1) >= 2 then
    perform public.reparte_cargas_varias(p_cargas, repartir);
  else
    select * into f from public.deliveries d where d.id = p_cargas[1];
    if coalesce(public.pallets_de_la_carga(f), 0) <> repartir[1] then
      raise exception 'CARGA_BAD_SPLIT: the loads must add up to %', total;
    end if;
  end if;

  -- 3. Las nuevas.
  foreach n in array p_nuevas loop
    perform public.partir_carga(p_cargas[1], n);
  end loop;
end $$;
revoke execute on function public.editar_cargas(uuid[], numeric[], uuid[], numeric[]) from public, anon;
grant execute on function public.editar_cargas(uuid[], numeric[], uuid[], numeric[]) to authenticated;

do $$
declare
  f record;
begin
  select p.prosecdef, p.oid into f from pg_proc p where p.oid = 'public.reparte_cargas_varias(uuid[], numeric[])'::regprocedure;
  if f.prosecdef then raise exception '366: reparte_cargas_varias NO debe ser security definer'; end if;
  if has_function_privilege('anon', f.oid, 'execute') then raise exception '366: anon puede ejecutar reparte_cargas_varias'; end if;
  if not has_function_privilege('authenticated', f.oid, 'execute') then raise exception '366: authenticated no puede ejecutar reparte_cargas_varias'; end if;
  select p.prosecdef, p.oid into f from pg_proc p where p.oid = 'public.editar_cargas(uuid[], numeric[], uuid[], numeric[])'::regprocedure;
  if f.prosecdef then raise exception '366: editar_cargas NO debe ser security definer'; end if;
  if has_function_privilege('anon', f.oid, 'execute') then raise exception '366: anon puede ejecutar editar_cargas'; end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('366_editar_cargas.sql', 'a33b3cee84e280d3ffc233020e40e20faca55db678197d247461c74c8f19e583') on conflict (name) do nothing;
