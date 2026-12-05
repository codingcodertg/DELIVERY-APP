-- 378 · Metas personales: la meta que pone el admin a mano por persona y métrica (rama kpi-metas, 2026-12-05).
--
-- El dueño: KPIs para que cada quien compita contra sí mismo. La meta se calcula sola en la app (promedio de sus
-- últimas 4 semanas +10 %, lib/kpi-metas.ts); esta tabla guarda solo la EXCEPCIÓN que pone el admin. Sin esta
-- migración la pantalla funciona igual: no ofrece poner metas a mano.
--
-- Quién: cada persona lee las suyas; admin, logística y gerente leen todas (la tabla del equipo); escribe solo el admin.
-- `metric` es el id de lib/kpi-metas.ts (METRICAS); sin CHECK a propósito: una métrica nueva es una línea allí.

create table if not exists public.kpi_goal_overrides (
  person_id  uuid not null references public.profiles(id) on delete cascade,
  metric     text not null check (length(metric) between 1 and 40),
  goal       numeric not null check (goal >= 0),
  set_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  set_at     timestamptz not null default now(),
  primary key (person_id, metric)
);

alter table public.kpi_goal_overrides enable row level security;

drop policy if exists kpi_goal_overrides_read on public.kpi_goal_overrides;
create policy kpi_goal_overrides_read on public.kpi_goal_overrides for select to authenticated
  using (
    person_id = (select auth.uid())
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role in ('admin', 'logistics', 'manager'))
  );

drop policy if exists kpi_goal_overrides_admin_write on public.kpi_goal_overrides;
create policy kpi_goal_overrides_admin_write on public.kpi_goal_overrides for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

grant select, insert, update, delete on public.kpi_goal_overrides to authenticated;

-- ===========================================================================
-- Autocomprobacion
-- ===========================================================================
do $chk$
begin
  if not exists (select 1 from pg_class where oid = 'public.kpi_goal_overrides'::regclass and relrowsecurity) then
    raise exception '378: kpi_goal_overrides sin RLS';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'kpi_goal_overrides') <> 2 then
    raise exception '378: se esperaban 2 politicas en kpi_goal_overrides';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('378_metas_personales.sql', '19ffe937cb703ae3db4d5387c2c9ddb2cc846fbf07fd2ee969634a28e66b566b') on conflict (name) do nothing;
