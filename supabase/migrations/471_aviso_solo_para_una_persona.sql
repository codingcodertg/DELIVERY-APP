-- 471 — Un aviso de la columna Admin puede ir solo a una persona. ESCRITA, SIN APLICAR.
--
-- El dueño (2026-12-29): las solicitudes de asignación (fila 24) le llegan solo a él; los demás admins no las ocupan.
-- `solo_para` vacío = como hoy, a todo el puesto. Con personas, el aviso no se crea para los demás de esa columna, así que
-- tampoco suena en su teléfono. Los demás puestos que lo reciben por otra vía (logística) no cambian.
--
-- `avisos_config_filtra` parte de su definición VIVA (leída de producción el 2026-12-29) con lo marcado «-- 471».
--
-- ORDEN: antes o después de publicar la web, da igual. Se puede repetir.
-- Para deshacer: update public.avisos_config_celdas set solo_para = null;

alter table public.avisos_config_celdas add column if not exists solo_para uuid[];
comment on column public.avisos_config_celdas.solo_para is 'Vacío: a todo el puesto. Con ids: de ese puesto, solo a esas personas (471).';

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
   where a.controlable and new.kind = any(c.kinds) and c.columna = any(mias)
     and (c.solo_para is null or new.user_id = any(c.solo_para)); -- 471
  -- 471: cae en una celda reservada a otras personas y en ninguna abierta: no se crea.
  if campana is null and exists (select 1 from public.avisos_config_celdas c join public.avisos_config a on a.fila = c.fila -- 471
       where a.controlable and new.kind = any(c.kinds) and c.columna = any(mias)) then return null; end if; -- 471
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

update public.avisos_config_celdas set solo_para = array['acf43ad5-a937-419b-980c-ef57d45b67c6'::uuid] where fila = 24 and columna = 'admin';
update public.avisos_config set nota = 'Only one admin receives this one.' where fila = 24;

do $chk$
begin
  if not exists (select 1 from public.avisos_config_celdas c join public.profiles p on p.id = c.solo_para[1]
                  where c.fila = 24 and c.columna = 'admin' and 'assign_request' = any(c.kinds) and cardinality(c.solo_para) = 1 and p.role = 'admin') then
    raise exception '471: la fila 24 no quedó para una sola persona';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.notifications'::regclass and tgenabled = 'O' and tgfoid = 'public.avisos_config_filtra()'::regprocedure) then
    raise exception '471: falta el disparador del filtro';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('471_aviso_solo_para_una_persona.sql', 'b56903b266c433238a7e208ea93808d7a4e1e26dcfa815829b328378629ae581') on conflict (name) do nothing;
