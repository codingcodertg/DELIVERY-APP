import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const DUENO = "acf43ad5-a937-419b-980c-ef57d45b67c6", OTRO = "00000000-0000-0000-0000-000000000002", LOGISTICA = "00000000-0000-0000-0000-000000000003";
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create table public.schema_migrations (name text primary key, checksum text);
    create table public.profiles (id uuid primary key, role text);
    create table public.avisos_config (fila int primary key, encendido boolean, controlable boolean, nota text);
    create table public.avisos_config_celdas (fila int, columna text, kinds text[], campana boolean, push boolean, primary key (fila, columna));
    create table public.notifications (user_id uuid, kind text, read boolean default false);
    create function public.avisos_columnas_de(p uuid) returns text[] language sql as $$ select array[role, 'all_staff'] from public.profiles where id = p $$;
    create function public.avisos_config_filtra() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger filtra before insert on public.notifications for each row execute function public.avisos_config_filtra();
    insert into public.profiles values ('${DUENO}', 'admin'), ('${OTRO}', 'admin'), ('${LOGISTICA}', 'logistics');
    insert into public.avisos_config values (24, true, true, null), (20, true, true, null);
    insert into public.avisos_config_celdas values (24, 'admin', '{assign_request}', true, true), (20, 'admin', '{lead_appointment}', true, true);`);
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/471_aviso_solo_para_una_persona.sql"), "utf8");
  await db.exec(sql); await db.exec(sql);
}, 60000);

describe("471: un aviso para una sola persona del puesto", () => {
  const quien = async (kind: string) => {
    await db.exec("delete from public.notifications");
    await db.query("insert into public.notifications (user_id, kind) select id, $1 from public.profiles", [kind]);
    return (await db.query<{ user_id: string }>("select user_id from public.notifications order by user_id")).rows.map((r) => r.user_id);
  };
  it("la solicitud de asignación llega a un admin y a logística, no a los otros admins", async () => {
    expect(await quien("assign_request")).toEqual([LOGISTICA, DUENO]);
  });
  it("lo demás, igual que antes", async () => {
    expect(await quien("lead_appointment")).toEqual([OTRO, LOGISTICA, DUENO]);
    // Un kind que no está en la tabla tampoco le llega hoy al admin (viene de la 390): aquí no se cambia.
    expect(await quien("fuera_de_la_tabla")).toEqual([LOGISTICA]);
  });
});
