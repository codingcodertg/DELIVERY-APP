-- 410: auditoría de seguridad 2026-12-14, hallazgo MEDIO 59 (parte de base de datos).
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- notifications.link era texto libre: un chofer o usuario de Entregas podía dejar a otro un aviso con
-- link '/\\sitio-malo' que el navegador resuelve fuera del hub. Aquí se fija la forma en la base: nulo, o una ruta
-- interna que empieza por UNA sola '/', sin barra invertida ni caracteres de control. Hoy (2026-12-15) las 10.752 filas
-- cumplen (todas nulas o '/...'). El resto del hallazgo (quién puede avisar a otros y /api/push) es cambio de app.

alter table public.notifications drop constraint if exists notifications_link_interno;
alter table public.notifications
  add constraint notifications_link_interno
  check (link is null or (link ~ '^/' and link !~ '^//' and link !~ '[\\[:cntrl:]]'));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('410_avisos_enlace_seguro.sql', '5e695a01ab376e1fac416904c2f67dc2f487410a6974f815998606fe144a03a4') on conflict (name) do nothing;
