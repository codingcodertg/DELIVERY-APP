-- ---------------------------------------------------------------------------
-- 431 · Realtime: recruiting.candidates entra en la publicacion (candidatos en vivo en RR. HH., D-NEXT)
-- ---------------------------------------------------------------------------
-- POR QUE. RR. HH. no veia un candidato nuevo (o el CV que la extension de Indeed sube despues) hasta recargar: ninguna
-- tabla del esquema recruiting esta en supabase_realtime. Se anade SOLO candidates; el CV cambia esa misma fila
-- (resume_path / resume_name), asi que no hace falta ninguna otra tabla.
--
-- QUIEN RECIBE QUE (leido en produccion el 2026-12-21, solo lectura):
--   - INSERT / UPDATE: realtime.apply_rls evalua la politica SELECT con el rol y los claims de cada suscriptor
--     ("recruiting read candidates": has_recruiting_access() y recruiting_candidate_visible(location, status)). Nadie
--     recibe una fila que no pudiera leer ya. Las funciones son SECURITY DEFINER con search_path fijo y EXECUTE para
--     authenticated; los permisos del esquema son los mismos que los de timetracker, que ya se publica.
--   - anon no tiene USAGE en el esquema ni SELECT en la tabla: no recibe datos.
--   - DELETE: la RLS no se puede evaluar (la fila ya no existe). Con RLS activa y replica identity por defecto, el evento
--     lleva SOLO el id (uuid): cualquier usuario con sesion que se suscriba a mano sabria que se borro un uuid, y nada
--     mas. Por eso NO se cambia la replica identity a FULL.
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. Idempotente. No toca datos, politicas ni permisos.
--
-- Para deshacer: alter publication supabase_realtime drop table recruiting.candidates;
--                delete from public.schema_migrations where name = '431_candidatos_en_vivo.sql';
-- ---------------------------------------------------------------------------

set local lock_timeout = '5s';

-- Las condiciones se miran ANTES de publicar: si algo de esto cambio, no se anade.
do $antes$
begin
  if not (select relrowsecurity from pg_class where oid = 'recruiting.candidates'::regclass) then
    raise exception '431: recruiting.candidates no tiene RLS; no se publica';
  end if;
  if (select relreplident from pg_class where oid = 'recruiting.candidates'::regclass) <> 'd' then
    raise exception '431: la replica identity no es la de por defecto; un DELETE podria llevar mas que el id';
  end if;
  if has_schema_privilege('anon', 'recruiting', 'usage') or has_any_column_privilege('anon', 'recruiting.candidates', 'select') then
    raise exception '431: anon tiene permisos sobre recruiting.candidates; no se publica';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'candidates' and permissive = 'PERMISSIVE'
               and cmd in ('SELECT', 'ALL') and position('has_recruiting_access' in coalesce(qual, '')) = 0)
     or not exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'candidates' and cmd = 'SELECT') then
    raise exception '431: hay una politica de lectura de candidates que no pasa por has_recruiting_access';
  end if;
end $antes$;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'recruiting' and tablename = 'candidates') then
    alter publication supabase_realtime add table recruiting.candidates;
  end if;
end $$;

do $chk$
begin
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'recruiting' and tablename = 'candidates') then
    raise exception '431: recruiting.candidates no quedo en supabase_realtime';
  end if;
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'recruiting' and tablename <> 'candidates') then
    raise exception '431: hay otra tabla de recruiting publicada';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('431_candidatos_en_vivo.sql', '12380e228016a193f364438661200c802aa2d7711c5bdd69d1599d32091555a6') on conflict (name) do nothing;
