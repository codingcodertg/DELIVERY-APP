-- 363 · Alta en un clic: el historial de RR. HH. acepta «perfil de puesto aplicado»
--
-- La decision que la acompana es la de la rama `alta-un-clic`. Se cita la rama y no el numero: el checksum congela
-- este cuerpo.
--
-- «Alta en un clic» / «Re-sync» escriben una fila en recruiting.hr_history con lo que hicieron (cuenta, apps,
-- expediente, fichaje, activos heredados). La 212 cerro los tipos con un CHECK; aqui se anade uno. Sin esta migracion
-- la accion funciona igual: `anotaEnHistorial` se traga el fallo de la insercion y el alta ya esta hecha.
--
-- Se re-crea el CHECK desde la definicion VIVA (2026-12-01) mas el tipo nuevo, sin quitar ninguno.

alter table recruiting.hr_history drop constraint if exists hr_history_kind_check;
alter table recruiting.hr_history add constraint hr_history_kind_check check (kind = any (array[
  'employee_deactivated', 'employee_leaving_edited', 'employee_reactivated',
  'hub_access_removed', 'hub_access_restored',
  'asset_created', 'asset_edited', 'asset_deleted', 'asset_assigned', 'asset_released', 'asset_released_on_leaving',
  'asset_backed_up', 'asset_status_changed', 'asset_reassigned',
  'employee_warning', 'employee_reprimand',
  'employee_insubordination', 'employee_zone_infraction', 'employee_positive_observation',
  'employee_profile_synced'
]::text[]));
