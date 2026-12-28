import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";

/**
 * Quien ya no está dentro no sigue recibiendo avisos (2026-12-26): cada camino que termina una sesión quita la
 * suscripción de este navegador, y a una cuenta apagada no se le manda nada aunque quede una fila.
 */
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ galletas: new Map<string, string>(), refreshFalla: false, usuario: "11111111-2222-4333-8444-000000000001" as string | null, rol: "admin", rpcFalla: false, pedidos: [] as string[], falla: false,
  // Quién usó el dispositivo, según Security.
  aparato: null as Record<string, string | null> | null, usos: [] as string[], sinUsos: false }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ schema: () => ({ from: () => ({ delete: () => ({
  like: async (_c: string, v: string) => { f.pedidos.push("like " + v); return { error: f.falla ? { message: "x" } : null }; } }) }) }),
  from: (tabla: string) => ({
    delete: () => ({ eq: (c: string, v: string) => {
      const va = (mas: string) => { f.pedidos.push(`borra ${tabla} ${c}=${v}${mas}`); return Promise.resolve({ error: f.falla ? { message: "x" } : null }); };
      return { in: (c2: string, v2: string[]) => va(` ${c2} ${v2.join(",")}`), then: (ok: (r: unknown) => unknown, mal: (e: unknown) => unknown) => va("").then(ok, mal) };
    } }),
    select: () => ({ eq: (_c: string, id: string) => {
      const r = tabla === "security_devices" ? { data: f.aparato, error: null } : { data: f.usos.map((user_id) => ({ user_id })), error: f.sinUsos ? { message: "x" } : null };
      f.pedidos.push(`lee ${tabla} ${id}`);
      return Object.assign(Promise.resolve(r), { maybeSingle: async () => r });
    } }),
  }) }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (n: string) => (f.galletas.has(n) ? { value: f.galletas.get(n)! } : undefined),
  delete: (c: string | { name: string }) => { f.galletas.delete(typeof c === "string" ? c : c.name); }, set: () => {}, getAll: () => [] }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  rpc: async (n: string, a: { p_user: string }) => { f.pedidos.push("rpc " + n + " " + a.p_user); return f.rpcFalla ? { data: null, error: { message: "no" } } : { data: 3, error: null }; },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: f.rol } }) }) }), update: () => ({ eq: () => ({ select: async () => ({ data: [{ id: "d" }], error: null }) }) }),
    // Como en la base: borrar el dispositivo se lleva sus filas de uso.
    delete: () => ({ eq: () => ({ eq: (c: string, v: string) => ({ select: async () => { expect([c, v]).toEqual(["status", "pending"]); f.pedidos.push("borra el dispositivo"); if (!f.aparato || f.aparato.status === "revoked") return { data: [], error: null }; f.aparato = null; f.usos = []; return { data: [{ id: "d" }], error: null }; } }) }) }) }),
  auth: {
  signOut: async () => { f.pedidos.push("signOut"); return { error: null }; }, getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: f.usuario ? { id: f.usuario } : null } }),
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
import { olvidaTodosMisAparatos } from "@/lib/avisos-web/acciones";
import { COOKIE_DE_LA_APP, COOKIE_DEL_DISPOSITIVO, cuentaApagada } from "@/lib/avisos-web/olvida";
import { borraDispositivo, cambiaEstadoDeDispositivo, cierraSesionesDe } from "@/app/security/actions";
import { COOKIE_ENSENANZA } from "@/lib/ensenanza-general";
import { COOKIE_RETORNO, empaquetar } from "@/lib/impersonation-cookie";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { empujaASusAparatos } from "@/lib/clockin/notify";
import { updateSession } from "@/lib/supabase/middleware";

const FILA = "11111111-2222-4333-8444-555555555555";
const pedidos = f.pedidos;
let cuenta: { status: number; body: unknown } = { status: 200, body: {} };

beforeEach(() => {
  pedidos.length = 0;
  cuenta = { status: 200, body: {} };
  f.refreshFalla = f.rpcFalla = f.falla = false;
  f.aparato = null; f.usos = []; f.sinUsos = false;
  f.rol = "admin";
  f.usuario = "11111111-2222-4333-8444-000000000001";
  f.galletas.clear();
  f.galletas.set(COOKIE_DEL_DISPOSITIVO, FILA);
  envia.sendPush.mockClear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
    pedidos.push((i?.method ?? "GET") + " " + u.replace("http://base.test", ""));
    if (u.includes("/auth/v1/admin/users/")) return new Response(JSON.stringify(cuenta.body), { status: cuenta.status });
    if (u.includes("device_tokens") && !i?.method) return new Response(JSON.stringify([{ token: "t" }]));
    return new Response(null, { status: f.falla ? 500 : 204 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const TOKEN = "cAbC-1_2:" + "A".repeat(120);
const BORRA_APP = "DELETE /rest/v1/device_tokens?token=eq." + encodeURIComponent(TOKEN);
const BORRA = "DELETE /rest/v1/push_subscriptions?id=eq." + FILA;
const TODOS = (id: string) => ["DELETE /rest/v1/push_subscriptions?employee_id=eq." + id, "DELETE /rest/v1/device_tokens?user_id=eq." + id];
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
    f.galletas.set(COOKIE_DE_LA_APP, TOKEN);
    await volver(pide("/api/impersonate/return"));
    expect(pedidos).toEqual([]);
    expect(f.galletas.has(COOKIE_DEL_DISPOSITIVO)).toBe(true);
    expect(f.galletas.has(COOKIE_DE_LA_APP)).toBe(true);
  });

  it("en la app de Android, cerrar sesión borra ANTES el token de ese teléfono, y solo ese", async () => {
    f.galletas.delete(COOKIE_DEL_DISPOSITIVO);
    f.galletas.set(COOKIE_DE_LA_APP, TOKEN);
    await salir(pide("/auth/signout"));
    expect(pedidos).toEqual([BORRA_APP, "signOut"]);
    expect(f.galletas.has(COOKIE_DE_LA_APP)).toBe(false);
  });
  it.each<[string, () => void]>([
    ["la base contesta mal", () => { f.falla = true; }],
    ["no hay red", () => vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); })],
    ["la base no contesta", () => vi.stubGlobal("fetch", (_u: string, i: RequestInit) => new Promise((_b, mal) => { i.signal!.addEventListener("abort", () => mal(i.signal!.reason)); }))],
    ["no hay llave", () => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "")],
  ])("si %s, la sesión se cierra igual y la cookie se queda para reintentar", async (_n, prepara) => {
    f.galletas.set(COOKIE_DE_LA_APP, TOKEN);
    prepara();
    const r = await salir(pide("/auth/signout"));
    expect([r.status, r.headers.get("location")]).toEqual([303, "http://localhost/login"]);
    expect(pedidos).toContain("signOut");
    expect(f.galletas.has(COOKIE_DE_LA_APP)).toBe(true);
  });
  it("una cookie que no es un token no llega a la base", async () => {
    f.galletas.delete(COOKIE_DEL_DISPOSITIVO);
    f.galletas.set(COOKIE_DE_LA_APP, "con espacio " + "a".repeat(40));
    await salir(pide("/auth/signout"));
    expect(pedidos).toEqual(["signOut"]);
  });

  it("el cierre de las 20:00, en el middleware", async () => {
    const req = new NextRequest(new URL("https://hub.test/home"));
    req.cookies.set("sb-access-token", "x");
    req.cookies.set(COOKIE_DEL_DISPOSITIVO, FILA);
    req.cookies.set(COOKIE_DE_LA_APP, TOKEN);
    const r = await updateSession(req, {
      getUser: async () => true, ahora: new Date("2026-09-11T14:00:00Z"),
      gate: async () => ({ session_created_at: "2026-09-10T15:00:00Z", deliveries_role: "sales", clockin_role: null }),
    });
    expect(r.headers.get("location")).toContain("/login");
    expect(pedidos).toEqual([BORRA, BORRA_APP]);
    expect(r.cookies.get(COOKIE_DEL_DISPOSITIVO)?.value).toBe("");
    expect(r.cookies.get(COOKIE_DE_LA_APP)?.value).toBe("");
  });

  it("cerrar sesión en todos los dispositivos: las suyas, su app de Android y la de aquí", async () => {
    expect(await olvidaTodosMisAparatos()).toBe(true);
    expect(pedidos.sort()).toEqual([...TODOS(f.usuario!), BORRA].sort());
    f.usuario = null;
    pedidos.length = 0;
    expect(await olvidaTodosMisAparatos()).toBe(false);
    expect(pedidos).toEqual([]);
  });

  // Los que cierra otra persona o cambian la contraseña: por texto, como el resto de pruebas de esas pantallas.
  it.each([
    ["src/app/recruiting/actions/hr.ts", "if (!encendida) await borraSuscripciones(profileId);"],
    ["src/app/api/reset-password/route.ts", "await borraSuscripciones(id);"],
    ["src/app/api/profile/password/route.ts", "await borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);"],
    ["src/app/api/profile/password/forced/route.ts", "await borraSuscripciones(user.id, (await cookies()).get(COOKIE_DEL_DISPOSITIVO)?.value);"],
    ["src/app/reset-password/page.tsx", "await olvidaMisOtrosNavegadores()"],
    ["src/app/no-access/SignOut.tsx", "await olvidaEsteNavegadorAlSalir();"],
    ["src/lib/timetracker-data-provider.tsx", "await cierraEnTodos(olvidaTodosMisAparatos, async () => {"],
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

describe("Security: la revocación primero, y los avisos nunca la deciden", () => {
  const OTRA = "11111111-2222-4333-8444-000000000009";
  it("cerrar todas las sesiones de una persona: la base primero, después sus aparatos, y solo los de ella", async () => {
    expect(await cierraSesionesDe(OTRA)).toEqual({ ok: true, cerradas: 3 });
    expect(pedidos[0]).toBe("rpc security_sign_out_user " + OTRA);
    expect(pedidos.slice(1).sort()).toEqual(TODOS(OTRA).sort());
  });
  it("si quitar los avisos falla, las sesiones quedan cerradas y se advierte", async () => {
    f.falla = true;
    expect(await cierraSesionesDe(OTRA)).toMatchObject({ ok: true, cerradas: 3, message: expect.stringContaining("Done, but") });
    expect(await cambiaEstadoDeDispositivo("abcd-1234", "revoked")).toMatchObject({ ok: true, message: expect.stringContaining("Done, but") });
  });
  it("si la base no cerró las sesiones, no se borra nada y es un fallo", async () => {
    f.rpcFalla = true;
    expect(await cierraSesionesDe(OTRA)).toMatchObject({ ok: false });
    expect(pedidos).toEqual(["rpc security_sign_out_user " + OTRA]);
  });
  it("quien no es admin no borra los aparatos de nadie", async () => {
    f.rol = "manager";
    expect(await cierraSesionesDe(OTRA)).toMatchObject({ ok: false });
    expect(pedidos).toEqual([]);
  });
  it("en modo enseñanza el cierre es de mentira: los tokens de verdad se quedan", async () => {
    f.galletas.set(COOKIE_ENSENANZA, "es");
    await cierraSesionesDe(OTRA);
    expect(pedidos).toEqual(["rpc security_sign_out_user " + OTRA]);
  });
  it("aprobar un dispositivo no toca los avisos; revocarlo borra los de ese", async () => {
    f.aparato = { first_user_id: null, last_user_id: null };
    expect(await cambiaEstadoDeDispositivo("abcd-1234", "approved")).toEqual({ ok: true });
    expect(pedidos).toEqual([]);
    expect(await cambiaEstadoDeDispositivo("abcd-1234", "revoked")).toEqual({ ok: true });
    expect(borrados()).toEqual(["like %#%.abcd-1234", EL_SUYO]);
  });
  const borrados = () => pedidos.filter((p) => !p.startsWith("lee "));
  const TELEFONO = { user_agent: "Mozilla/5.0 (Linux; Android 15; wv) RDZDeliveries", first_user_id: "p1", last_user_id: "p2" };
  const EL_SUYO = "borra device_tokens platform=android.abcd-1234", DE_LA_APP = "borra device_tokens platform=android user_id p1,p2,p3";
  const revoca = () => cambiaEstadoDeDispositivo("abcd-1234", "revoked");
  const borra = () => borraDispositivo("abcd-1234");
  it.each([["revocar", revoca], ["borrar", borra]])("%s un teléfono Android quita su registro, y los que no dicen de qué dispositivo son de quienes lo usaron; los otros teléfonos de ellos se quedan", async (_n, hace) => {
    f.aparato = TELEFONO; f.usos = ["p2", "p3"];
    expect(await hace()).toEqual({ ok: true });
    expect(borrados().filter((p) => p !== "borra el dispositivo").sort()).toEqual([EL_SUYO, DE_LA_APP, "like %#%.abcd-1234"].sort());
  });
  it("uno revocado no se borra: su fila es lo que impide que vuelva; se dice, y no se quita nada a nadie", async () => {
    f.aparato = { ...TELEFONO, status: "revoked" }; f.usos = ["p2"];
    expect(await borra()).toMatchObject({ ok: false, message: expect.stringContaining("Only a pending device") });
    expect(borrados()).toEqual(["borra el dispositivo"]);
    expect(f.aparato).not.toBeNull();
  });
  it("en la lista se revoca también uno pendiente, y solo uno pendiente se borra", () => {
    const s = readFileSync("src/app/security/PanelDeSeguridad.tsx", "utf8");
    expect(s).toMatch(/d\.status !== "revoked" && \(\s*<button[^>]*data-accion="revocar"/);
    expect(s).toMatch(/d\.status === "pending" && \(\s*<button[^>]*data-accion="borrar"/);
  });
  // El agente lo manda el propio aparato: no puede librarlo.
  it.each([["falso", "Mozilla/5.0 (Windows NT 10.0) RTGHub/2.0"], ["vacío", ""], ["sin guardar", null]])("con el agente %s se quitan igual, al revocar y al borrar", async (_n, user_agent) => {
    for (const hace of [revoca, borra]) {
      pedidos.length = 0;
      f.aparato = { ...TELEFONO, user_agent }; f.usos = ["p3"];
      expect(await hace()).toEqual({ ok: true });
      expect(borrados()).toContain(DE_LA_APP);
    }
  });
  it.each([["revocar", revoca], ["borrar", borra]])("%s y que falle el borrado: se hace, y se advierte", async (_n, hace) => {
    f.aparato = TELEFONO; f.falla = true;
    expect(await hace()).toMatchObject({ ok: true, message: expect.stringContaining("Done, but") });
  });
  it.each([["revocar", revoca], ["borrar", borra]])("%s sin poder saber quién lo usó: se hace, y se advierte", async (_n, hace) => {
    f.aparato = TELEFONO; f.sinUsos = true;
    expect(await hace()).toMatchObject({ ok: true, message: expect.stringContaining("Done, but") });
    expect(borrados()).toContain("like %#%.abcd-1234");
  });
  it("en modo enseñanza, revocar no borra los tokens de verdad", async () => {
    f.galletas.set(COOKIE_ENSENANZA, "es");
    f.aparato = TELEFONO; f.usos = ["p2"];
    await revoca();
    expect(pedidos.filter((p) => p.includes("device_tokens"))).toEqual([]);
  });
  it("cerrar sesión en la computadora no toca la app de Android", async () => {
    await salir(pide("/auth/signout"));
    expect(pedidos).toEqual([BORRA, "signOut"]);
  });
});

describe("a una cuenta apagada no se le manda nada, aunque quede una fila", () => {
  const lejos = { banned_until: "2126-01-01T00:00:00Z" };
  const base = () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: [{ token: "t" }], error: null }) }) }),
    schema: () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }) }) }) as never;
  it("nadie manda un push sin pasar por ahí", () => {
    const archivos = (readdirSync("src", { recursive: true }) as string[]).map((r) => "src/" + r.replaceAll("\\", "/")).filter((r) => /\.tsx?$/.test(r) && !r.includes(".test."));
    const con = (re: RegExp) => archivos.filter((r) => re.test(readFileSync(r, "utf8"))).sort();
    expect(con(/import \{[^}]*\bsendPush\b[^}]*\} from "@\/lib\/fcm"/)).toEqual(["src/app/api/push/app/route.ts", "src/lib/reparte-push.ts"]);
    // «Mándame una prueba» va solo al propio navegador, con la sesión viva.
    expect(con(/import \{[^}]*\bsendToSub\b[^}]*\} from "@\/lib\/web-push-envio"/)).toEqual(["src/app/api/push/web/route.ts", "src/lib/reparte-push.ts"]);
    expect(con(/\brepartePush\(/)).toEqual(["src/lib/clockin/notify.ts", "src/lib/push-de-avisos-servidor.ts", "src/lib/reparte-push.ts"]);
  });
  it("dada de baja: apagada; reactivada o sin respuesta: no", async () => {
    cuenta = { status: 200, body: lejos };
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
