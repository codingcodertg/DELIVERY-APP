-- 412: «Dejar en tienda» del CHOFER, por una función acotada (bug desde ~15-sep).
--
-- El problema: la app escribía directo en deliveries (stage picked_up -> ready, assigned_driver = null, ...). Con
-- assigned_driver a null el chofer deja de VER la orden (la política «auth read deliveries» sólo le enseña las que creó
-- o lleva asignadas), y Postgres exige que la fila nueva de un UPDATE siga pasando la política de lectura:
--   «new row violates row-level security policy for table deliveries».
-- Desde entonces sólo los admins podían dejar en tienda. Y el order_event ('dropped_at_store') tampoco entraría
-- después de la 405 (order_events sólo de órdenes visibles).
--
-- El arreglo: una función SECURITY DEFINER que hace las dos escrituras en una transacción, con su propia guarda:
--   * hay sesión y acceso a Entregas (has_deliveries_access);
--   * la orden existe, está en 'picked_up' (bloqueada con FOR UPDATE) y su assigned_driver es el full_name de quien
--     llama (la misma comparación que guard_delivery_stage y la política de lectura);
--   * quien llama es chofer (el resto de roles sigue con la escritura directa, que su RLS ya permite);
--   * la tienda es una de settings.stores (se guarda su nombre canónico).
-- No toca políticas ni guard_delivery_stage: el UPDATE pasa por los triggers como siempre y auth.uid() sigue siendo
-- el chofer, así que la guarda de etapas lo juzga a él (driver: picked_up -> ready ya era legal).
-- Columnas escritas = las de escrituraDejarEnTienda() en src/lib/leave-at-store.ts (un test las compara).
-- El evento lleva created_by/created_at explícitos: dentro de la función current_user no es 'authenticated' y el
-- trigger order_events_sello_del_servidor no los sella.

create or replace function public.dejar_en_tienda(p_delivery_id uuid, p_tienda text, p_nota text)
 returns public.order_events
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  yo uuid := auth.uid();
  mi_nombre text;
  mi_rol text;
  fila public.deliveries%rowtype;
  tienda text;
  ev public.order_events%rowtype;
begin
  if yo is null then
    raise exception 'DEJAR_EN_TIENDA: no session' using errcode = '42501';
  end if;
  if not public.has_deliveries_access() then
    raise exception 'DEJAR_EN_TIENDA: no access to Deliveries' using errcode = '42501';
  end if;
  select p.full_name, p.role into mi_nombre, mi_rol from public.profiles p where p.id = yo;
  if mi_rol is distinct from 'driver' then
    raise exception 'DEJAR_EN_TIENDA: only the assigned driver uses this function' using errcode = '42501';
  end if;

  select * into fila from public.deliveries d where d.id = p_delivery_id for update;
  if not found or coalesce(btrim(mi_nombre), '') = '' or fila.assigned_driver is distinct from mi_nombre then
    raise exception 'DEJAR_EN_TIENDA: this order is not on your truck' using errcode = '42501';
  end if;
  if fila.stage is distinct from 'picked_up' then
    raise exception 'DEJAR_EN_TIENDA: only a picked-up order can be left at a store (it is %)', fila.stage;
  end if;

  select s->>'name' into tienda
    from public.settings st, jsonb_array_elements(coalesce(st.stores, '[]'::jsonb)) s
   where lower(btrim(s->>'name')) = lower(btrim(coalesce(p_tienda, '')))
   limit 1;
  if tienda is null then
    raise exception 'DEJAR_EN_TIENDA: unknown store %', coalesce(p_tienda, '(none)');
  end if;

  update public.deliveries d set
    stage = 'ready',
    store = tienda,
    pickup_name = tienda,
    pickup_address = null,
    route_miles = null,
    route_duration = null,
    assigned_driver = null,
    departed_at = null,
    arrived_at = null,
    pickup_lat = null,
    pickup_lng = null,
    pickup_gps_at = null
  where d.id = p_delivery_id;

  insert into public.order_events (delivery_id, kind, note, created_by, created_at)
  values (p_delivery_id, 'dropped_at_store', nullif(btrim(coalesce(p_nota, '')), ''), yo, now())
  returning * into ev;
  return ev;
end $function$;

revoke all on function public.dejar_en_tienda(uuid, text, text) from public, anon;
grant execute on function public.dejar_en_tienda(uuid, text, text) to authenticated;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('412_dejar_en_tienda_chofer.sql', '50ebfc8754e2b974c913bcbcd22ac465ded4e467000bfa47d89db7283fa7c52d') on conflict (name) do nothing;
