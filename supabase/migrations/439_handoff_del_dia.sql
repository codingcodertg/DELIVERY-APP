-- 439: Time Tracker — el handoff del día: qué se hizo, qué queda y quién sigue (D-NEXT, 2026-12-24).
--
-- ESCRITA, SIN APLICAR.
--
-- Quien usa el cronómetro y pasa de 10 h en un día deja un handoff (texto y, si quiere, un archivo). Falta o no, las horas se
-- pagan igual: aquí no se toca ninguna sesión, ningún guard de horas ni ningún cálculo.
--   1. timetracker.day_handoffs: uno por persona y día. Lo leen esa persona y los admins de Time Tracker; nadie más.
--      Nadie escribe la tabla directamente: solo timetracker.guardar_mi_handoff(), que pone el autor (auth.uid()), las
--      fechas, la versión y la marca de editado. Un admin tampoco escribe el de otra persona.
--   2. timetracker.handoff_rule: una fila con el primer día de la regla (el de Texas en que se aplica esto). Antes de ese día
--      no falta nada. Para moverlo: update timetracker.handoff_rule set starts_on = '...'.
--   3. El cubo privado «timetracker-handoffs» (10 MB; PDF, imagen, Word, Excel; nunca html ni svg). La ruta es
--      <persona>/<día>/<uuid>.<ext>: cada quien sube solo a su carpeta, y conocer la ruta de otro no deja leerla. No se
--      sobrescribe un archivo, y el que está en uso no se borra.
--
-- Orden: antes o después del cliente. Sin la tabla, la app no enseña el handoff.
-- Sin begin/commit propios. No toca roles de conexión ni la base, ni reescribe filas.
-- Para deshacer (borra los handoffs; vaciar antes el cubo desde Storage):
--   drop policy if exists "tt handoffs insert own" on storage.objects;
--   drop policy if exists "tt handoffs read own or admin" on storage.objects;
--   drop policy if exists "tt handoffs delete own unused" on storage.objects;
--   drop function if exists timetracker.guardar_mi_handoff(date, text, integer, boolean, text, text);
--   drop table if exists timetracker.day_handoffs, timetracker.handoff_rule;
--   delete from storage.buckets where id = 'timetracker-handoffs';
--   delete from public.schema_migrations where name = '439_handoff_del_dia.sql';

set local lock_timeout = '5s';

-- ---- Tablas -------------------------------------------------------------------------------------------------------

create table if not exists timetracker.day_handoffs (
  employee_uid uuid        not null references public.profiles(id) on delete cascade,
  day          date        not null,
  body         text        not null check (char_length(body) between 1 and 6000),
  file_path    text        unique,
  file_name    text        check (char_length(file_name) <= 200),
  file_type    text,
  file_size    bigint,
  version      integer     not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  edited_at    timestamptz,
  primary key (employee_uid, day)
);
create index if not exists day_handoffs_por_dia on timetracker.day_handoffs (day);

create table if not exists timetracker.handoff_rule (
  unica     boolean primary key default true check (unica),
  starts_on date not null
);
insert into timetracker.handoff_rule (starts_on) values ((now() at time zone 'America/Chicago')::date) on conflict (unica) do nothing;

alter table timetracker.day_handoffs enable row level security;
alter table timetracker.handoff_rule enable row level security;
revoke all on timetracker.day_handoffs, timetracker.handoff_rule from public, anon, authenticated, service_role;
grant select on timetracker.day_handoffs, timetracker.handoff_rule to authenticated, service_role;

drop policy if exists "tt handoffs read own or admin" on timetracker.day_handoffs;
create policy "tt handoffs read own or admin" on timetracker.day_handoffs
  for select to authenticated
  using ((employee_uid = (select auth.uid()) and (select public.has_timetracker_access())) or (select public.is_timetracker_admin()));

drop policy if exists "tt handoff rule read" on timetracker.handoff_rule;
create policy "tt handoff rule read" on timetracker.handoff_rule
  for select to authenticated using ((select public.has_timetracker_access()));

-- ---- Guardar el mío -----------------------------------------------------------------------------------------------

-- p_version: la versión que la persona tenía delante (null = no había). Si ya no es esa, no se guarda encima.
-- p_keep_file: deja el archivo como está; si no, p_file_path es el nuevo, o null para quitarlo.
create or replace function timetracker.guardar_mi_handoff(
  p_day date, p_body text, p_version integer, p_keep_file boolean, p_file_path text, p_file_name text
) returns timetracker.day_handoffs
language plpgsql security definer set search_path to '' as $fn$
declare
  yo      uuid := auth.uid();
  v_body  text := btrim(coalesce(p_body, ''), E' \t\r\n');
  v_antes timetracker.day_handoffs;
  v_fila  timetracker.day_handoffs;
  v_name  text;
  v_type  text;
  v_size  bigint;
begin
  if yo is null or not public.has_timetracker_access() then
    raise exception 'handoff_access' using errcode = '42501';
  end if;
  if p_day is null or p_day > (now() at time zone 'America/Chicago')::date then
    raise exception 'handoff_day';
  end if;
  if char_length(v_body) not between 1 and 6000 then
    raise exception 'handoff_text';
  end if;

  select * into v_antes from timetracker.day_handoffs h where h.employee_uid = yo and h.day = p_day for update;
  if v_antes.version is distinct from p_version then
    raise exception 'handoff_version';
  end if;

  if coalesce(p_keep_file, true) then
    p_file_path := v_antes.file_path; v_name := v_antes.file_name; v_type := v_antes.file_type; v_size := v_antes.file_size;
  elsif p_file_path is not null then
    -- Suyo, de ese día, y subido de verdad. El tipo y el tamaño son los del almacén, no los que diga el cliente.
    if p_file_path !~ ('^' || yo::text || '/' || p_day::text || '/[0-9a-f-]{36}\.[a-z]{3,4}$') then
      raise exception 'handoff_file';
    end if;
    select o.metadata->>'mimetype', (o.metadata->>'size')::bigint into v_type, v_size
      from storage.objects o where o.bucket_id = 'timetracker-handoffs' and o.name = p_file_path;
    if not found then raise exception 'handoff_file'; end if;
    v_name := left(coalesce(nullif(btrim(regexp_replace(coalesce(p_file_name, ''), '[[:cntrl:]/\\]', '', 'g')), ''), 'handoff'), 200);
  end if;

  if v_antes.version is null then
    insert into timetracker.day_handoffs as h (employee_uid, day, body, file_path, file_name, file_type, file_size)
    values (yo, p_day, v_body, p_file_path, v_name, v_type, v_size)
    on conflict (employee_uid, day) do nothing
    returning * into v_fila;
    -- Otro aparato entró justo antes.
    if v_fila.version is null then raise exception 'handoff_version'; end if;
    return v_fila;
  end if;

  update timetracker.day_handoffs h
     set body = v_body, file_path = p_file_path, file_name = v_name, file_type = v_type, file_size = v_size,
         version = h.version + 1, updated_at = now(),
         -- Agregar el primer archivo al mismo texto es terminar de dejarlo (el texto se guarda antes que el archivo), no editarlo.
         edited_at = case when h.body = v_body and (h.file_path is null or h.file_path is not distinct from p_file_path) then h.edited_at else now() end
   where h.employee_uid = yo and h.day = p_day
  returning * into v_fila;
  return v_fila;
end
$fn$;
revoke all on function timetracker.guardar_mi_handoff(date, text, integer, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function timetracker.guardar_mi_handoff(date, text, integer, boolean, text, text) to authenticated;

-- ---- El archivo ---------------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('timetracker-handoffs', 'timetracker-handoffs', false, 10485760, array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "tt handoffs insert own" on storage.objects;
create policy "tt handoffs insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'timetracker-handoffs' and (select public.has_timetracker_access())
    and name ~ ('^' || (select auth.uid())::text || '/[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9a-f-]{36}\.(pdf|png|jpg|webp|heic|doc|docx|xls|xlsx)$'));

drop policy if exists "tt handoffs read own or admin" on storage.objects;
create policy "tt handoffs read own or admin" on storage.objects
  for select to authenticated
  using (bucket_id = 'timetracker-handoffs'
    and (((storage.foldername(name))[1] = (select auth.uid())::text and (select public.has_timetracker_access())) or (select public.is_timetracker_admin())));

-- Sin política de update: un archivo no se cambia por otro bajo el mismo nombre.
drop policy if exists "tt handoffs delete own unused" on storage.objects;
create policy "tt handoffs delete own unused" on storage.objects
  for delete to authenticated
  using (bucket_id = 'timetracker-handoffs' and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from timetracker.day_handoffs h where h.file_path = objects.name));

-- ---- Comprobación de la forma -------------------------------------------------------------------------------------

do $chk$
declare
  f constant regprocedure := 'timetracker.guardar_mi_handoff(date,text,integer,boolean,text,text)'::regprocedure;
begin
  if not (select bool_and(relrowsecurity) from pg_class where oid in ('timetracker.day_handoffs'::regclass, 'timetracker.handoff_rule'::regclass)) then
    raise exception '439: RLS apagada';
  end if;
  if has_table_privilege('authenticated', 'timetracker.day_handoffs', 'insert, update, delete, truncate')
     or has_table_privilege('authenticated', 'timetracker.handoff_rule', 'insert, update, delete, truncate')
     or has_table_privilege('anon', 'timetracker.day_handoffs', 'select')
     or has_table_privilege('anon', 'timetracker.handoff_rule', 'select')
     or not has_table_privilege('authenticated', 'timetracker.day_handoffs', 'select') then
    raise exception '439: permisos de tabla mal';
  end if;
  if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
    raise exception '439: permisos de la funcion mal';
  end if;
  if not exists (select 1 from storage.buckets where id = 'timetracker-handoffs' and not public and file_size_limit = 10485760
                   and not (allowed_mime_types && array['text/html', 'image/svg+xml'])) then
    raise exception '439: el cubo no quedo privado y con limites';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'tt handoffs %') <> 3 then
    raise exception '439: faltan politicas del cubo';
  end if;
  if (select count(*) from timetracker.handoff_rule) <> 1 then raise exception '439: falta la fecha de la regla'; end if;
end $chk$;

notify pgrst, 'reload schema';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('439_handoff_del_dia.sql', '06d976aaae30529b4e7fc4cf8b2a6cf89c9d42d15dd5575b7c5b67cbaf47538f') on conflict (name) do nothing;
