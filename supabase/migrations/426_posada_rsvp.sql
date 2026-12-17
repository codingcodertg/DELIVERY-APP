-- ===========================================================================
-- 426 - Posada 2026: confirmaciones de asistencia (RSVP) de la invitación pública de empleados
-- ===========================================================================
-- QUE HACE. Crea `public.posada_rsvp`: una fila por cada «Confirmar asistencia» de posada.rdztilegroup.com.
-- La escribe SOLO la ruta de servidor `POST /api/posada/rsvp` con la llave de servicio (valida largo, honeypot y
-- límite por IP antes de escribir). La lee la lista «Posada 2026» de la app QR Codes.
--
-- SEGURIDAD.
--   - RLS activada. anon: sin grants y sin políticas (no lee ni escribe nada).
--   - authenticated: lee el admin y quien tiene RR. HH. (`public.is_admin()` o `public.has_recruiting_access()`);
--     borra solo el admin (para quitar una prueba o un duplicado). Nadie inserta ni edita desde el navegador.
--   - La IP no se guarda: solo un hash corto (para ver si llegan muchas desde el mismo sitio).
--
-- LO QUE NO TOCA. Ninguna tabla, función, política ni dato existente. Sin ALTER ROLE. Sin begin/commit propios.
-- Para deshacer: drop table public.posada_rsvp;
-- ===========================================================================

create table if not exists public.posada_rsvp (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null,
  asistencia  text not null,
  ip_hash     text,
  created_at  timestamptz not null default now(),
  constraint posada_rsvp_nombre_chk check (char_length(btrim(nombre)) between 2 and 120),
  constraint posada_rsvp_asistencia_chk check (asistencia in ('si', 'no')),
  constraint posada_rsvp_ip_hash_chk check (ip_hash is null or char_length(ip_hash) <= 64)
);

create index if not exists posada_rsvp_created_idx on public.posada_rsvp (created_at desc);

alter table public.posada_rsvp enable row level security;

drop policy if exists "admin o rrhh leen posada_rsvp" on public.posada_rsvp;
create policy "admin o rrhh leen posada_rsvp" on public.posada_rsvp
  for select to authenticated using (public.is_admin() or public.has_recruiting_access());

drop policy if exists "admin borra posada_rsvp" on public.posada_rsvp;
create policy "admin borra posada_rsvp" on public.posada_rsvp
  for delete to authenticated using (public.is_admin());

revoke all on public.posada_rsvp from anon, authenticated;
grant select, delete on public.posada_rsvp to authenticated;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('426_posada_rsvp.sql', '682f455bb8469cdfa6411c3bdf23baebcd39b471e306da8fcc7f9f3760a0d414') on conflict (name) do nothing;
