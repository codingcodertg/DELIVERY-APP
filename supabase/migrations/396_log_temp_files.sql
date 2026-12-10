-- ---------------------------------------------------------------------------
-- 396 · log_temp_files = 10MB: que el log de Postgres diga qué consulta se desborda a disco (auditoría, D-NEXT)
-- ---------------------------------------------------------------------------
-- POR QUÉ. En las caídas, la sospecha es una consulta que ordena/agrupa más de lo que cabe en work_mem y escribe
-- archivos temporales (Disk IO del plan Micro). Con log_temp_files, cada archivo temporal de 10 MB o más deja una
-- línea «temporary file: path ..., size ...» con la consulta en los logs de Postgres.
--
-- CÓMO. Sin superusuario, `alter database postgres set log_temp_files` está prohibido (probado el 2026-12-10:
-- «permission denied to set parameter "log_temp_files"»). `alter role ... set` SÍ lo deja supautils (probado
-- dentro de una transacción que se deshizo):
--   · authenticator: todo lo que llega por la API (PostgREST entra como authenticator y cambia de rol).
--   · postgres: los trabajos de pg_cron (cron.job.username = postgres), el editor SQL y los scripts.
-- No cubre conexiones de otros roles internos (realtime, storage, auth): su carga es pequeña.
--
-- SOLO CONEXIONES NUEVAS. PostgREST mantiene su pool: el ajuste le llega cuando reconecta (reinicio del proyecto o
-- de la API, o con el tiempo). No cambia ningún comportamiento: solo escribe en el log.
--
-- Comprobar después de aplicar:
--   select rolname, rolconfig from pg_roles where rolname in ('authenticator','postgres');   -- log_temp_files=10MB
--   Logs → Postgres, buscar "temporary file".
--
-- Sin begin/commit propios: quien aplica envuelve el fichero. Idempotente.
-- SIN APLICAR hasta que el dueño dé el OK.
--
-- Para deshacer: alter role authenticator reset log_temp_files; alter role postgres reset log_temp_files;
--                delete from public.schema_migrations where name = '396_log_temp_files.sql';
-- ---------------------------------------------------------------------------

alter role authenticator set log_temp_files = '10MB';
alter role postgres set log_temp_files = '10MB';

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator' and 'log_temp_files=10MB' = any(rolconfig)) then
    raise exception 'La 396 no puso log_temp_files en authenticator';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'postgres' and 'log_temp_files=10MB' = any(rolconfig)) then
    raise exception 'La 396 no puso log_temp_files en postgres';
  end if;
end $$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('396_log_temp_files.sql', '45b817e132c4150269d02cc57d54f7f1fe88e1b6cda462bae3a88bb51aed2fa9') on conflict (name) do nothing;
