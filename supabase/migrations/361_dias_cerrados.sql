-- 361: dias cerrados para entregas (cierre manual mientras se construye el calendario con cupo)
create table if not exists public.delivery_closed_days (
  day date primary key,
  reason text,
  created_at timestamptz not null default now()
);
alter table public.delivery_closed_days enable row level security;
drop policy if exists closed_days_read on public.delivery_closed_days;
create policy closed_days_read on public.delivery_closed_days for select to authenticated using (true);

create or replace function public.bloquea_dia_cerrado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.delivery_date is not null
     and (tg_op = 'INSERT' or new.delivery_date is distinct from old.delivery_date)
     and exists (select 1 from public.delivery_closed_days c where c.day = new.delivery_date) then
    raise exception 'Day % is closed for deliveries. Pick the next available day.', to_char(new.delivery_date,'Mon DD')
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists bloquea_dia_cerrado on public.deliveries;
create trigger bloquea_dia_cerrado before insert or update of delivery_date on public.deliveries
  for each row execute function public.bloquea_dia_cerrado();

insert into public.delivery_closed_days(day, reason) values ('2026-12-02','Cerrado por el dueño; todo para el jueves')
  on conflict (day) do nothing;
