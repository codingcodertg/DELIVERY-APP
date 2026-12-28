import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baseCon442y443, lee448, lee450, P, type BaseDePrueba } from "./base-de-prueba";

// La base de prueba del chat con lo poco de las órdenes que lee la 455. Solo se importa desde pruebas. Todo inventado.
export const NOMBRE_455 = "455_chat_avisos_de_ordenes.sql";
const lee = (n: string) => readFileSync(join(process.cwd(), "supabase", "migrations", n), "utf8").replace(/\r\n/g, "\n");
export const lee455 = () => lee(NOMBRE_455);
/** La función DE VERDAD que reprograma una orden: el aviso «no salió en su día» depende de cómo empieza su nota. */
export const leeReprogramar = () => /create or replace function public\.reprogramar_orden[\s\S]*?end \$function\$;/.exec(lee("173_reprogramar_orden.sql"))![0];

/** El sello DE VERDAD de los eventos: quién y cuándo los pone el servidor, y uno de etapa solo entra con la orden en ella. */
export const leeSello = () => /create or replace function public\.order_events_sello_del_servidor[\s\S]*?for each row execute function public\.order_events_sello_del_servidor\(\);/.exec(lee("398_order_events_sello_del_servidor.sql"))![0];

export const TIENDAS = [{ name: "Casa Norte", group: "GR" }, { name: "Casa Sur", group: "GR" }, { name: "Casa Éste" }, { name: "Bodega Vacía" }];
const ORDENES = `
  alter table public.profiles add column store text;
  create table public.driver_settings (profile_id uuid primary key references public.profiles(id), base_store text);
  create table public.settings (id integer primary key, stores jsonb);
  create schema recruiting;
  create table recruiting.employee_files (id uuid primary key default gen_random_uuid(), profile_id uuid references public.profiles(id), directory_group text);
  create table public.deliveries (id uuid primary key default gen_random_uuid(), stage text not null default 'approved', store text, pickup_name text, delivery_name text,
    delivery_date date, assigned_driver text, is_training boolean default false, created_by uuid, assigned_sales_rep uuid);
  create table public.order_events (id uuid primary key default gen_random_uuid(), delivery_id uuid not null references public.deliveries(id) on delete cascade,
    kind text not null, note text, created_by uuid, created_at timestamptz not null default now());
  create index order_events_created_idx on public.order_events (created_at desc);`;

/** 441, 442, 443, 448 y 450, y las órdenes; SIN la 455. ventas y ana en Norte, beto y oficina en Sur, gerente y bodega en Éste, el chofer con base en Éste, caro sin tienda. */
export async function baseSin455(): Promise<BaseDePrueba> {
  const b = await baseCon442y443();
  await b.db.exec(lee448());
  await b.db.exec(lee450());
  await b.db.exec(ORDENES);
  await b.db.exec(leeReprogramar());
  await b.db.exec(leeSello());
  // Lo que deja la política viva: cualquiera con acceso escribe un evento a su nombre en una orden que ve.
  await b.db.exec(`alter table public.order_events enable row level security; grant select, insert on public.order_events to authenticated; grant select on public.deliveries to authenticated;
    create policy "order_events insert self" on public.order_events for insert to authenticated with check (created_by = auth.uid());
    create policy "order_events select" on public.order_events for select to authenticated using (true);`);
  await b.dueno("insert into public.settings (id, stores) values (1, $1)", [JSON.stringify(TIENDAS)]);
  for (const [uid, t] of [[P.ventas, "Casa Norte"], [P.ana, "Casa Norte"], [P.beto, "Casa Sur"], [P.gerente, "Casa Éste"], [P.bodega, "Casa Éste"], [P.oficina, "Casa Sur"], [P.baja, "Casa Norte"]])
    await b.dueno("update public.profiles set store = $2 where id = $1", [uid, t]);
  await b.dueno("insert into public.driver_settings values ($1, 'Casa Éste')", [P.chofer]);
  await b.fija();
  return b;
}
export async function baseCon455(): Promise<BaseDePrueba> {
  const b = await baseSin455();
  await b.db.exec(lee455());
  await b.fija();
  return b;
}
