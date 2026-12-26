import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

/**
 * Quien ya no está dentro no sigue recibiendo avisos (2026-12-26): cada camino que termina una sesión quita la
 * suscripción de este navegador, y a una cuenta apagada no se le manda nada aunque quede una fila.
 */
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ galletas: new Map<string, string>(), refreshFalla: false, usuario: "11111111-2222-4333-8444-000000000001" as string | null }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (n: string) => (f.galletas.has(n) ? { value: f.galletas.get(n)! } : undefined),
  delete: (c: string | { name: string }) => { f.galletas.delete(typeof c === "string" ? c : c.name); }, set: () => {}, getAll: () => [] }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: {
  signOut: async () => ({ error: null }), getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: f.usuario ? { id: f.usuario } : null } }),
  refreshSession: async () => ({ data: { session: null }, error: f.refreshFalla ? { message: "caducado" } : null }) } }) }));
vi.mock("@/lib/impersonation-log", () => ({ apuntarImpersonacion: async () => true }));
vi.mock("@/lib/impersonation-revoke", () => ({ revocarSesionImpersonada: async () => true }));
vi.mock("@/lib/impersonation-flag", () => ({ impersonacionActiva: () => true }));
const envia = vi.hoisted(() => ({ sendPush: vi.fn(async (t: string[]) => ({ sent: t.length, dead: [] as string[] })), fcmConfigured: () => true }));
vi.mock("@/lib/fcm", () => envia);

import { POST as salir } from "@/app/auth/signout/route";
import { POST as volver } from "@/app/api/impersonate/return/route";
import { GET as volverSolo } from "@/app/api/impersonate/auto-return/route";
import { POST as saltar } from "@/app/api/impersonate/switch/route";
import { olvidaTodosMisNavegadores } from "@/lib/avisos-web/acciones";
import { COOKIE_DEL_DISPOSITIVO, cuentaApagada } from "@/lib/avisos-web/olvida";
import { COOKIE_RETORNO, empaquetar } from "@/lib/impersonation-cookie";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { empujaASusAparatos } from "@/lib/clockin/notify";
import { updateSession } from "@/lib/supabase/middleware";

const FILA = "11111111-2222-4333-8444-555555555555";
const pedidos: string[] = [];
let cuenta: { status: number; body: unknown } = { status: 200, body: {} };

beforeEach(() => {
  pedidos.length = 0;
  cuenta = { status: 200, body: {} };
  f.refreshFalla = false;
  f.usuario = "11111111-2222-4333-8444-000000000001";
  f.galletas.clear();
  f.galletas.set(COOKIE_DEL_DISPOSITIVO, FILA);
  envia.sendPush.mockClear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
    pedidos.push((i?.method ?? "GET") + " " + u.replace("http://base.test", ""));
    if (u.includes("/auth/v1/admin/users/")) return new Response(JSON.stringify(cuenta.body), { status: cuenta.status });
    if (u.includes("device_tokens")) return new Response(JSON.stringify([{ token: "t" }]));
    return new Response(null, { status: 204 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const BORRA = "DELETE /rest/v1/push_subscriptions?id=eq." + FILA;
const pide = (ruta: string) => new Request("http://localhost" + ruta, { method: "POST", body: "{}" });
const vuelta = () => f.galletas.set(COOKIE_RETORNO, empaquetar({ refresh: "r", adminId: "a", comoId: "b", inicio: Date.now() }));

describe("cada salida quita los avisos de este navegador", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["cerrar sesión", () => salir(pide("/auth/signout"))],
    ["volver de «Cambiar usuario» sin vuelta", () => volver(pide("/api/impersonate/return"))],
    ["volver con la sesión del admin caducada", () => { vuelta(); f.refreshFalla = true; return volver(pide("/api/impersonate/return")); }],
    ["la vuelta automática sin vuelta", () => volverSolo(new Request("http://localhost/api/impersonate/auto-return"))],
    ["la vuelta automática con la sesión del admin caducada", () => { vuelta(); f.refreshFalla = true; return volverSolo(new Request("http://localhost/api/impersonate/auto-return")); }],
    ["saltar a otra persona con la sesión del admin caducada", () => { vuelta(); f.refreshFalla = true; return saltar(pide("/api/impersonate/switch")); }],
  ])("%s", async (_n, sale) => {
    await sale();
    expect(pedidos).toContain(BORRA);
    expect(f.galletas.has(COOKIE_DEL_DISPOSITIVO)).toBe(false);
  });

  it("volver bien a la cuenta del admin no la quita: el dispositivo es suyo", async () => {
    vuelta();
    await volver(pide("/api/impersonate/return"));
    expect(pedidos).toEqual([]);
    expect(f.galletas.has(COOKIE_DEL_DISPOSITIVO)).toBe(true);
  });

  it("el cierre de las 20:00, en el middleware", async () => {
    const req = new NextRequest(new URL("https://hub.test/home"));
    req.cookies.set("sb-access-token", "x");
    req.cookies.set(COOKIE_DEL_DISPOSITIVO, FILA);
    const r = await updateSession(req, {
      getUser: async () => true, ahora: new Date("2026-09-11T14:00:00Z"),
      gate: async () => ({ session_created_at: "2026-09-10T15:00:00Z", deliveries_role: "sales", clockin_role: null }),
    });
    expect(r.headers.get("location")).toContain("/login");
    expect(pedidos).toEqual([BORRA]);
    expect(r.cookies.get(COOKIE_DEL_DISPOSITIVO)?.value).toBe("");
  });

  it("cerrar sesión en todos los dispositivos: todas las suyas y la de aquí", async () => {
    expect(await olvidaTodosMisNavegadores()).toBe(true);
    expect(pedidos.sort()).toEqual(["DELETE /rest/v1/push_subscriptions?employee_id=eq." + f.usuario, BORRA].sort());
    f.usuario = null;
    pedidos.length = 0;
    expect(await olvidaTodosMisNavegadores()).toBe(false);
    expect(pedidos).toEqual([]);
  });

  // Los que cierra otra persona o cambian la contraseña: por texto, como el resto de pruebas de esas pantallas.
  it.each([
    ["src/app/recruiting/actions/hr.ts", "if (!encendida) await borraSuscripciones(profileId);"],
    ["src/app/security/actions.ts", "await borraSuscripciones(userId)"],
    ["src/app/security/actions.ts", 'estado === "revoked" && !(await borraDelDispositivo(id))'],
    ["src/app/api/reset-password/route.ts", "await borraSuscripciones(id);"],
    ["src/app/api/profile/password/route.ts", "await borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);"],
    ["src/app/api/profile/password/forced/route.ts", "await borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);"],
    ["src/app/reset-password/page.tsx", "await olvidaMisOtrosNavegadores()"],
    ["src/app/no-access/SignOut.tsx", "await olvidaEsteNavegadorAlSalir();"],
    ["src/lib/timetracker-data-provider.tsx", "await olvida()"],
  ])("%s", (ruta, llamada) => expect(readFileSync(ruta, "utf8")).toContain(llamada));

  it("en el servidor, ningún signOut local de la sesión sin olvidar el navegador detrás", () => {
    for (const r of ["src/app/api/impersonate/return/route.ts", "src/app/api/impersonate/auto-return/route.ts", "src/app/api/impersonate/switch/route.ts", "src/app/auth/signout/route.ts"]) {
      const s = readFileSync(r, "utf8");
      const salidas = s.split(/auth\.signOut\(\{ scope: "local" \}\)/).length - 1;
      expect(s.split("olvidaEsteNavegador(").length - 1, r).toBe(salidas);
      expect(salidas, r).toBeGreaterThan(0);
    }
  });
});

describe("a una cuenta apagada no se le manda nada, aunque quede una fila", () => {
  const lejos = { banned_until: "2126-01-01T00:00:00Z" };
  const base = () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: [{ token: "t" }], error: null }) }) }),
    schema: () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }) }) }) as never;
  it("dada de baja o borrada: apagada; reactivada o sin respuesta: no", async () => {
    cuenta = { status: 200, body: lejos };
    expect(await cuentaApagada("u")).toBe(true);
    cuenta = { status: 404, body: {} };
    expect(await cuentaApagada("u")).toBe(true);
    cuenta = { status: 200, body: { banned_until: "2020-01-01T00:00:00Z" } };
    expect(await cuentaApagada("u")).toBe(false);
    cuenta = { status: 500, body: {} };
    expect(await cuentaApagada("u")).toBe(false);
  });
  it("los avisos del hub y los de Time Tracker", async () => {
    cuenta = { status: 200, body: lejos };
    expect(await enviaAPersona(base(), "u", { title: "t", body: "b" })).toEqual({ canal: null, enviados: 0 });
    await empujaASusAparatos("u", [], { title: "t", body: "b" });
    expect(envia.sendPush).not.toHaveBeenCalled();
    cuenta = { status: 200, body: {} };
    expect((await enviaAPersona(base(), "u", { title: "t", body: "b" })).enviados).toBe(1);
    await empujaASusAparatos("u", [], { title: "t", body: "b" });
    expect(envia.sendPush).toHaveBeenCalledTimes(2);
  });
});
