-- 390 · Junta con Roberto (2026-12-08): la matriz de avisos tal como la quiere. SIN APLICAR (lo aplica el orquestador).
--
-- El dueño, en la junta: «do bell and push on everything», «you can delete this one because it's already here»
-- (fila 12, «Customer rejected the order at the door», = «rejected» de la fila 13) y que a él (admin) no le lleguen
-- «Ready», «Taken by driver», «Canceled»: su hoja no le da esas columnas.
--
-- Qué cambia (lo mismo que matrizDeLaJunta() y decideAviso() en src/lib/avisos-config.ts):
--   1. Toda celda controlable: campana + push. Antes 7 iban solo con campana (filas 7, 9 logística, 11, 23 admin, 24,
--      25 ventas). El push del servidor ya lee estas celdas (kindsQuePuedenSonar): no hace falta tocar avisa_al_telefono,
--      el barrido de pg_cron de cada minuto los recoge.
--   2. Fila 12 borrada (sus celdas caen por la FK en cascada). `customer_rejected` pasa a la celda de Ventas de la fila 13.
--      Logística lo sigue recibiendo como hoy (sin celda = como siempre). El admin ya no (punto 4).
--   3. Fila 40 (respuesta a tu ayuda): categoría «Help request».
--   4. avisos_config_filtra (re-creada desde su definición EN VIVO del 2026-12-08): para un ADMIN la matriz es estricta;
--      un kind de la matriz sin celda de Admin no se le crea. Los demás puestos siguen igual (sin celda = como hoy).
--
-- OJO: si alguien cambió celdas en Settings antes de aplicar esto, el punto 1 las vuelve a encender todas.
--
-- Vuelta atrás:
--   re-crear avisos_config_filtra desde la 387; insertar de nuevo la fila 12 y sus celdas (ver la 387);
--   update public.avisos_config_celdas set kinds = array_remove(kinds, 'customer_rejected') where fila = 13 and columna = 'sales';
--   update public.avisos_config set categoria = 'Messaging' where fila = 40;
--   update public.avisos_config_celdas set push = false where (fila, columna) in ((7,'wh_sup'),(7,'wh_assoc'),(9,'logistics'),(11,'logistics'),(23,'admin'),(24,'admin'),(25,'sales'));
--   delete from public.schema_migrations where name = '390_matriz_de_la_junta.sql';

-- 1 ------------------------------------------------------------------------------------------------------------------
update public.avisos_config_celdas c
   set campana = true, push = true
  from public.avisos_config a
 where a.fila = c.fila and a.controlable and (not c.campana or not c.push);

-- 2 ------------------------------------------------------------------------------------------------------------------
delete from public.avisos_config where fila = 12;
update public.avisos_config_celdas
   set kinds = array_append(kinds, 'customer_rejected')
 where fila = 13 and columna = 'sales' and not ('customer_rejected' = any(kinds));

-- 3 ------------------------------------------------------------------------------------------------------------------
update public.avisos_config set categoria = 'Help request' where fila = 40;

-- 4 ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.avisos_config_filtra()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  mias    text[];
  hay     boolean;
  apagada boolean;
  campana boolean;
  suena   boolean;
begin
  if new.kind is null then return new; end if;
  select true, bool_or(not a.encendido) into hay, apagada
    from public.avisos_config_celdas c join public.avisos_config a on a.fila = c.fila
   where a.controlable and new.kind = any(c.kinds);
  if not coalesce(hay, false) then return new; end if;   -- kind fuera de la tabla: como siempre
  if apagada then return null; end if;                    -- switch general apagado: para nadie

  mias := public.avisos_columnas_de(new.user_id);
  select bool_or(c.campana), bool_or(c.push) into campana, suena
    from public.avisos_config_celdas c join public.avisos_config a on a.fila = c.fila
   where a.controlable and new.kind = any(c.kinds) and c.columna = any(mias);
  -- 390: el admin solo recibe lo que su columna marca (junta con Roberto 2026-12-08).
  if campana is null and 'admin' = any(mias) then return null; end if;
  if campana is null then return new; end if;             -- no cae en ninguna celda: como hoy
  if not campana and not suena then return null; end if;  -- su celda está apagada
  if not campana then new.read := true; end if;           -- solo push: suena, pero no ensucia la campana
  return new;
exception when others then
  raise warning 'avisos_config_filtra: %', sqlerrm;
  return new;                                             -- el filtro nunca impide guardar un aviso
end $function$;
revoke all on function public.avisos_config_filtra() from public, anon, authenticated;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('390_matriz_de_la_junta.sql', 'b5912d2eff91464bdd816ecd5687019c7bff6377dec8d217ece064d6d07b0cd2') on conflict (name) do nothing;
