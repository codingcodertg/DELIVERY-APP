import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { avisosDeSusApps, seAbreAqui } from "./centro-de-avisos";
import { unificarAvisos } from "./notificaciones-todas";
import type { AppNotification } from "./notifications";

const lee = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");

describe("lo que enseña a cada quien", () => {
  const n = (id: string, kind: string, delivery_id: string | null = null) => ({ id, kind, delivery_id, user_id: "yo", message: id, read: false, created_at: "2026-12-15T10:00:00Z", order_no: null }) as unknown as AppNotification;
  const todos = unificarAvisos({
    base: [n("orden", "delivered", "d1"), n("cliente", "cliente_solicitud_aprobada"), n("lead", "lead_appointment"), n("merma", "scrap_approved"), n("inventario", "inventory_request_new"), n("ayuda", "ayuda_respuesta"), n("raro", "algo_nuevo")],
    rrhh: [{ id: "tarde", type: "mgr_late:x:y", message: "m", read: false, created_at: "2026-12-15T09:00:00Z" }],
  });
  const ve = (role: string, module_access: string[]) => avisosDeSusApps(todos, { role, module_access }).map((x) => x.id).sort();
  it("solo los de sus apps; lo de su gente, la ayuda y lo desconocido, siempre", () => {
    expect(ve("sales", ["deliveries", "customers"])).toEqual(["ayuda", "cliente", "inventario", "orden", "raro", "tarde"]);
    expect(ve("sales", [])).toEqual(["ayuda", "inventario", "raro", "tarde"]);
    expect(ve("admin", [])).toHaveLength(8);
  });
  it("el gerente sin la app de Time Tracker sí ve quién llega tarde", () => { expect(ve("manager", ["deliveries"])).toContain("tarde"); });
  it("en un teléfono limitado no se ofrece abrir lo que va a rebotar", () => {
    expect(seAbreAqui("/?order=1", ["timetracker"])).toBe(false);
    expect(seAbreAqui("/customers?x=1", ["timetracker"])).toBe(false);
    expect(seAbreAqui("/timetracker/requests", ["timetracker"])).toBe(true);
    expect(seAbreAqui("/home/ayuda", ["timetracker"])).toBe(true);
    expect(seAbreAqui("/?order=1", null)).toBe(true);
  });
});

describe("la página", () => {
  const pagina = lee("src/app/home/notificaciones/page.tsx");
  it("quien no es admin sale antes de que se lea la configuración, y sin ella", () => {
    const corte = pagina.indexOf('if (role !== "admin") {'), lectura = pagina.indexOf('.from("avisos_config")');
    expect(corte).toBeGreaterThan(0);
    expect(lectura).toBeGreaterThan(corte);
    expect(pagina.slice(corte, lectura)).toMatch(/return <NotificationCenter me=\{me\} config=\{\[\]\}/);
  });
  it("el chofer abre el centro encima de su pantalla (su GPS vive en ella)", () => {
    expect(lee("src/components/NotificationBell.tsx")).toContain('centroEncima={me?.role === "driver"}');
  });
});

describe("migración 466: la configuración, solo del admin también en la base", () => {
  const db = new PGlite();
  const M = lee("supabase/migrations/466_config_de_avisos_solo_admin.sql");
  const como = async (rol: string, sql: string) => {
    await db.exec(`set role authenticated; set app.rol = '${rol}'`);
    try { return await db.query(sql); } finally { await db.exec("reset role"); }
  };
  beforeAll(async () => {
    // Las políticas tal como están vivas (leídas el 2026-12-28).
    await db.exec(`create role anon nologin; create role authenticated nologin;
      create table public.schema_migrations (name text primary key, checksum text);
      create function public.is_admin() returns boolean language sql stable as $$ select current_setting('app.rol', true) = 'admin' $$;
      create table public.avisos_config (fila int primary key, encendido boolean, controlable boolean);
      create table public.avisos_config_celdas (fila int, columna text, campana boolean, push boolean);
      alter table public.avisos_config enable row level security; alter table public.avisos_config_celdas enable row level security;
      grant select, insert, update, delete on public.avisos_config, public.avisos_config_celdas to authenticated;
      create policy avisos_config_lee on public.avisos_config for select to authenticated using (true);
      create policy avisos_config_celdas_lee on public.avisos_config_celdas for select to authenticated using (true);
      create policy avisos_config_admin on public.avisos_config for update to authenticated using (public.is_admin()) with check (public.is_admin());
      create policy avisos_config_celdas_admin on public.avisos_config_celdas for update to authenticated using (public.is_admin()) with check (public.is_admin());
      insert into public.avisos_config values (1, true, true); insert into public.avisos_config_celdas values (1, 'admin', true, true);`);
  }, 60_000);
  afterAll(() => db.close());
  it("antes la leía cualquiera; después, solo el admin, que la sigue cambiando", async () => {
    expect((await como("sales", "select * from public.avisos_config")).rows).toHaveLength(1);
    await db.exec(M); await db.exec(M); // se puede repetir
    for (const t of ["avisos_config", "avisos_config_celdas"]) {
      expect((await como("manager", `select * from public.${t}`)).rows, t).toHaveLength(0);
      expect((await como("admin", `select * from public.${t}`)).rows, t).toHaveLength(1);
    }
    expect((await como("manager", "update public.avisos_config set encendido = false")).affectedRows).toBe(0);
    await expect(como("manager", "insert into public.avisos_config values (2, true, true)")).rejects.toThrow(/row-level security/);
    expect((await como("admin", "update public.avisos_config set encendido = false returning fila")).rows).toHaveLength(1);
  });
});
