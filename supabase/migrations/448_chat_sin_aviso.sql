-- =====================================================================================================================
-- 448 — iFloor Chat: ya no hace falta aceptar ningún aviso para escribir. ESCRITA, SIN APLICAR.
--
-- Decisión del dueño (2026-12-27). La vista de administrador no cambia: sigue con su interruptor, sus puertas y su rastro.
--
-- ORDEN: esta va ANTES de publicar la web que quita la pantalla de entrada. Con la web anterior y esta aplicada, la pantalla
-- de entrada deja de salir y se escribe con normalidad. Al revés no: la web nueva no tiene dónde aceptar, y sin esta la base
-- seguiría rechazando lo que escriba quien no tenga su fila.
--
-- Qué hace: vuelve a crear dos funciones, partiendo de la definición viva de producción (igual a la de la 441).
--   · chat_exige_aviso(uuid): deja de exigir. Se queda, vacía, porque la llaman las funciones de escribir; así no se toca
--     ninguna de ellas, y sus demás puertas (sesión propia, cuenta activa, chat encendido para esa persona, miembro, no
--     archivada, canal de anuncios) siguen letra por letra.
--   · chat_mi_acceso(): «aviso_aceptado» contesta que sí a toda sesión propia. En «Cambiar usuario» sigue contestando que no.
--     Las otras cuatro columnas no cambian.
-- Qué NO hace: no toca chat_aviso_aceptado ni sus filas (quien aceptó, aceptó; de quien no, no se inventa nada), ni
-- chat_aceptar_aviso() (la web anterior la conoce), ni políticas, permisos, tablas o roles. Se puede repetir.
--
-- Para deshacer: volver a crear las dos funciones como están en la 441 (sección 6), y
--   delete from public.schema_migrations where name = '448_chat_sin_aviso.sql';
-- =====================================================================================================================

do $pre$
begin
  if to_regprocedure('public.chat_exige_aviso(uuid)') is null or to_regprocedure('public.chat_mi_acceso()') is null then
    raise exception '448: falta la 441';
  end if;
end $pre$;

create or replace function public.chat_exige_aviso(p_uid uuid)
  returns void language plpgsql stable security definer set search_path = '' as $$
begin
  -- 448: ya no se exige nada. Las puertas de verdad están en chat_exige_escritor() y en cada función.
  return;
end $$;

create or replace function public.chat_mi_acceso()
  returns table (puedo boolean, aviso_aceptado boolean, para_todos boolean, soy_admin boolean, vista_admin boolean)
  language sql stable security definer set search_path = '' as $$
  select public.chat_sesion_propia() and public.chat_puede_usar((select auth.uid())),
         public.chat_sesion_propia(),
         coalesce((select a.activo from public.chat_ajustes a where a.id = 1), false),
         public.chat_admin_real(),
         public.chat_admin_real() and public.chat_puede_usar((select auth.uid()))
           and coalesce((select a.vista_admin from public.chat_ajustes a where a.id = 1), false);
$$;

do $chk$
declare f text;
begin
  foreach f in array array['public.chat_exige_aviso(uuid)', 'public.chat_mi_acceso()'] loop
    if not (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = f::regprocedure) then
      raise exception '448: % cambio de forma', f;
    end if;
    if has_function_privilege('anon', f, 'execute') then raise exception '448: anon puede ejecutar %', f; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.chat_exige_aviso(uuid)', 'execute') then
    raise exception '448: chat_exige_aviso no debe ser llamable desde el navegador';
  end if;
  if not has_function_privilege('authenticated', 'public.chat_mi_acceso()', 'execute') then
    raise exception '448: el navegador perdio chat_mi_acceso';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('448_chat_sin_aviso.sql', '20c758506151ee35380dfbcb22b494d82b49216a314fda8112529a7132075a9f') on conflict (name) do nothing;
