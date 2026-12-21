-- 435: Clientes — la oficina marca «capturada en QuickBooks» solo lo de sus tiendas (D-NEXT, 2026-12-21).
--
-- erp.marca_capturada_en_qb (429) la usan el admin y la oficina (rol accounting). Ahora la oficina solo la pone o la quita
-- en las solicitudes de sus tiendas (erp.mis_tiendas_de_clientes(): su tienda y las que tenga visibles) o en las que pidio
-- ella misma. El admin del hub y el admin de Clientes siguen con todas.
-- La tienda se mira por separado a proposito: por RLS la oficina solo LEE sus propias solicitudes, asi que exigir «que la
-- vea» le quitaria la marca del todo. Una solicitud ajena contesta lo mismo que una que no existe.
--
-- Se re-crea desde la definicion VIVA (leida de produccion el 2026-12-21, igual que la 429); solo cambia el where.
-- create or replace conserva dueño y permisos. Sin begin/commit propios. No toca roles de conexion ni la base.
-- Para deshacer: volver a crear la funcion como en la 429; borrar la fila del registro.

CREATE OR REPLACE FUNCTION erp.marca_capturada_en_qb(p_id bigint, p_valor boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'erp', 'pg_temp'
AS $function$
begin
  if not (public.has_customers_access()
          and (erp.es_admin_de_clientes()
               or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'accounting'))) then
    raise exception 'solo la oficina o el admin de Clientes marcan lo capturado en QuickBooks' using errcode = '42501';
  end if;
  update erp.customer_requests r
     set qb_entered_at = case when p_valor then now() else null end,
         qb_entered_by = case when p_valor then auth.uid() else null end
   where r.id = p_id and r.status = 'approved'
     -- 435: la oficina, solo lo de sus tiendas o lo que pidio ella.
     and (erp.es_admin_de_clientes()
          or r.requested_by = auth.uid()
          or exists (select 1 from unnest(r.stores) t(tienda)
                      where upper(btrim(t.tienda)) = any (erp.mis_tiendas_de_clientes())));
  if not found then raise exception 'solicitud % no existe, no esta aprobada o no es de tu tienda', p_id; end if;
end $function$;

do $chk$
declare
  d text := pg_get_functiondef('erp.marca_capturada_en_qb(bigint, boolean)'::regprocedure);
begin
  if position('mis_tiendas_de_clientes' in d) = 0 or position('es_admin_de_clientes' in d) = 0 then
    raise exception '435: la funcion no mira la tienda o perdio al admin';
  end if;
  if has_function_privilege('anon', 'erp.marca_capturada_en_qb(bigint, boolean)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'erp.marca_capturada_en_qb(bigint, boolean)', 'EXECUTE') then
    raise exception '435: permisos de la funcion distintos de los de la 429';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('435_marca_qb_solo_su_tienda.sql', '919b041934b03944797762ed7b30a4adb298be9458c0c41c1080a9ee783526f6') on conflict (name) do nothing;
