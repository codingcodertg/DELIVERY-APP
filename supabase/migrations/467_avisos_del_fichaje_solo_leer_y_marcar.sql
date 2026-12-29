-- 467 — Los avisos del fichaje: cada quien lee los suyos y los marca leídos, nada más. ESCRITA, SIN APLICAR.
--
-- `notif_rw_self` (074) era FOR ALL: cada persona podía además crear, borrar y reescribir filas a su nombre en
-- `clockin.notifications`. El cron mira esa tabla para no avisar dos veces, así que una fila inventada podía callar un aviso.
-- Ninguna pantalla crea ni borra ahí con la sesión de la persona: `markAllRead` y `markReadByIds` solo ponen `read`; las
-- altas las hace el servidor con la llave de servicio, a la que esto no toca.
--
-- ORDEN: antes o después de publicar la web, da igual. Sin datos nuevos; se puede repetir.
-- Para deshacer: grant insert, update, delete on clockin.notifications to authenticated; y volver a crear `notif_rw_self`
-- FOR ALL con la misma condición en using y with check.

drop policy if exists notif_rw_self on clockin.notifications;
drop policy if exists notif_lee_los_suyos on clockin.notifications;
create policy notif_lee_los_suyos on clockin.notifications for select to authenticated
  using (company_id = (select clockin.auth_company_id()) and employee_id = (select auth.uid()));
drop policy if exists notif_marca_los_suyos on clockin.notifications;
create policy notif_marca_los_suyos on clockin.notifications for update to authenticated
  using (company_id = (select clockin.auth_company_id()) and employee_id = (select auth.uid()))
  with check (company_id = (select clockin.auth_company_id()) and employee_id = (select auth.uid()));

revoke insert, update, delete, truncate, references, trigger on clockin.notifications from anon, authenticated;
grant update (read) on clockin.notifications to authenticated;

do $chk$
begin
  if has_table_privilege('authenticated', 'clockin.notifications', 'insert') or has_table_privilege('authenticated', 'clockin.notifications', 'delete')
     or has_column_privilege('authenticated', 'clockin.notifications', 'type', 'update') then
    raise exception '467: authenticated aún puede escribir avisos del fichaje';
  end if;
  if not has_table_privilege('authenticated', 'clockin.notifications', 'select') or not has_column_privilege('authenticated', 'clockin.notifications', 'read', 'update') then
    raise exception '467: la campana necesita leer y marcar leído';
  end if;
  if not has_table_privilege('service_role', 'clockin.notifications', 'insert') then
    raise exception '467: el servidor necesita crear avisos';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'clockin' and tablename = 'notifications' and cmd not in ('SELECT', 'UPDATE')) then
    raise exception '467: hay otra política que deja crear o borrar avisos';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('467_avisos_del_fichaje_solo_leer_y_marcar.sql', '02e2fe60b2519266dd81d36b9a7f4fcb59fdd43644ae2371a79587f8802104b1') on conflict (name) do nothing;
