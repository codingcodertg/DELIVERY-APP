import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { conViendoComo, decideQuienEstaDetras, entradaDeLaSesion, horaDeEntrarComo } from "./admin-detras";

const HORA = Date.parse("2026-12-21T15:00:00.000Z");
const token = (amr: unknown) => `x.${btoa(JSON.stringify({ sub: "persona", amr })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.y`;
const fila = (actor_id: string | null, masMs: number) => ({ actor_id, created_at: new Date(HORA + masMs).toISOString() });
const rolDe = (id: string) => (id.startsWith("admin") ? "admin" : "sales");

describe("la hora del token", () => {
  it("solo de un enlace de un solo uso; contraseña o token roto, null", () => {
    expect(horaDeEntrarComo(token([{ method: "otp", timestamp: HORA / 1000 }]))).toBe(HORA);
    expect(horaDeEntrarComo(token([{ method: "password", timestamp: HORA / 1000 }]))).toBeNull();
    for (const t of [null, undefined, "", "a.b.c", token("otp")]) expect(horaDeEntrarComo(t)).toBeNull();
  });
});

describe("quién está detrás de la sesión", () => {
  const base = { horaMs: HORA, adminDeLaCookie: "admin-a", filas: [fila("admin-a", -350)], rolDe };
  it("un admin que entró con «Cambiar usuario» es el admin, con cookie o si la perdió", () => {
    expect(decideQuienEstaDetras(base)).toEqual({ tipo: "admin", adminId: "admin-a" });
    expect(decideQuienEstaDetras({ ...base, adminDeLaCookie: null })).toEqual({ tipo: "admin", adminId: "admin-a" });
  });
  it("una cookie inventada en una sesión con contraseña no convierte a nadie en admin", () => {
    expect(decideQuienEstaDetras({ ...base, horaMs: null })).toEqual({ tipo: "normal" });
  });
  it("una cookie inventada en una sesión de enlace, sin fila del servidor, no vale: dudoso", () => {
    expect(decideQuienEstaDetras({ ...base, filas: [] })).toEqual({ tipo: "dudoso" });
    expect(decideQuienEstaDetras({ ...base, adminDeLaCookie: "admin-b" })).toEqual({ tipo: "dudoso" });
  });
  it("una fila escrita por la propia persona (no admin) no vale", () => {
    expect(decideQuienEstaDetras({ ...base, filas: [fila("persona", 0)], adminDeLaCookie: null })).toEqual({ tipo: "dudoso" });
  });
  it("el enlace de «olvidé mi contraseña» (sin fila ni cookie) es la persona", () => {
    expect(decideQuienEstaDetras({ ...base, filas: [], adminDeLaCookie: null })).toEqual({ tipo: "normal" });
  });
  it("si no se pudo leer el registro, dudoso", () => {
    expect(decideQuienEstaDetras({ ...base, filas: null })).toEqual({ tipo: "dudoso" });
  });
  it("de varias entradas, la de la hora del token; fuera del margen, ninguna", () => {
    expect(entradaDeLaSesion(HORA, [fila("admin-b", -30_000), fila("admin-a", -400)])).toBe("admin-a");
    expect(entradaDeLaSesion(HORA, [fila("admin-a", -3_600_000), fila("admin-a", 60_000)])).toBeNull();
  });
});

describe("la ubicación dice en quién estaba", () => {
  it("la añade si falta, no la repite, y no pasa del tope", () => {
    expect(conViendoComo("Deliveries", "Ana", "en", 300)).toBe("Deliveries — Change user: viewing as Ana");
    expect(conViendoComo("Entregas › Cambiar usuario: viendo como Ana", "Ana", "es", 300)).toBe("Entregas › Cambiar usuario: viendo como Ana");
    expect(conViendoComo(null, "Ana", "en", 300)).toBe("Change user: viewing as Ana");
    const larga = conViendoComo("x".repeat(400), "Ana", "en", 300);
    expect(larga.length).toBeLessThanOrEqual(300);
    expect(larga.endsWith("viewing as Ana")).toBe(true);
  });
});

describe("las rutas no se fían del navegador", () => {
  const lee = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  it("la solicitud comprueba quién es antes de guardar, y lo dudoso no se guarda", () => {
    const s = lee("src/app/api/help/route.ts");
    const comprueba = s.indexOf("await quienEscribeDeVerdad(auth)");
    expect(comprueba).toBeGreaterThan(0);
    expect(s.indexOf('quien.tipo === "dudoso"')).toBeLessThan(s.indexOf('from("help_requests").insert'));
    expect(s).toContain("user_id: admin?.id ?? auth.user.id");
  });
  it("la respuesta va solo por la función de la 433, cerrada a las sesiones", () => {
    const s = lee("src/app/api/help/reply/route.ts");
    expect(s).toContain('rpc("help_reply_while_viewing"');
    expect(s).not.toContain('from("help_messages")');
    const sql = lee("supabase/migrations/433_ayuda_respuesta_viendo_como.sql");
    expect(sql).toContain("revoke all on function public.help_reply_while_viewing(uuid, uuid, uuid, text) from public, anon, authenticated;");
  });
});
