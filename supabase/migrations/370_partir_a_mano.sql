-- ---------------------------------------------------------------------------
-- 370 · Partir a mano cualquier orden entera desde «Editar cargas» (solo admin y gerente de logística)
-- ---------------------------------------------------------------------------
-- POR QUÉ. El dueño, 2026-12-02: el ✎ «Editar cargas» (366, D-1241) solo salía en órdenes ya partidas, y el ✂ solo cuando
-- la orden no cabe en el camión. Quiere partir CUALQUIER orden aún entera en 2 o 3+ cargas, eligiendo los pallets de cada
-- una, pero solo admin y gerente de logística (rol 'logistics').
--
-- QUÉ. La app llama editar_cargas(p_cargas = [la orden entera], p_pallets = [lo que se queda], p_nuevas = [las nuevas]),
-- que ya lo hace (las nuevas nacen con partir_carga). Se re-crea editar_cargas desde su definición EN VIVO (leída el
-- 2026-12-02, igual a la 366) con UN cambio: si alguna fila tocada no tiene letra (orden entera), quien llama tiene que
-- ser admin o logistics. Lo demás (gerente, accounting con el módulo) sigue igual para órdenes ya partidas; partir_carga
-- y el ✂ / el partir solo al guardar no cambian.
--
-- Sin begin/commit propios. NO SE APLICA desde la rama.
-- Para deshacer: volver a correr el editar_cargas de la 366; delete from public.schema_migrations where name = '370_partir_a_mano.sql';
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.editar_cargas(p_cargas uuid[], p_pallets numeric[], p_quitar uuid[] DEFAULT '{}'::uuid[], p_nuevas numeric[] DEFAULT '{}'::numeric[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $$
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
    -- 370: una orden aun entera (sin letra) solo la parten a mano admin y gerente de logistica.
    if f.order_suffix is null and not coalesce(public.current_user_role() in ('admin', 'logistics'), false) then
      raise exception 'CARGA_FORBIDDEN: only admin or the logistics manager split a whole order by hand' using errcode = '42501';
    end if;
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
  select p.prosecdef, p.oid into f from pg_proc p where p.oid = 'public.editar_cargas(uuid[], numeric[], uuid[], numeric[])'::regprocedure;
  if f.prosecdef then raise exception '370: editar_cargas NO debe ser security definer'; end if;
  if has_function_privilege('anon', f.oid, 'execute') then raise exception '370: anon puede ejecutar editar_cargas'; end if;
  if position('only admin or the logistics manager' in pg_get_functiondef(f.oid)) = 0 then raise exception '370: falta el guarda de la orden entera'; end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('370_partir_a_mano.sql', 'c576377f2648e2cf217655db8af8a3d11b50f0a7360694990b37418a44fb4f36') on conflict (name) do nothing;
