import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { creaRegistro, VIGENCIA_MS } from "@/lib/avisos-app/registro";
import { registerForPush } from "@/lib/native-bridge";

/**
 * El teléfono de mentira tiene la forma de verdad (native-bridge.js y JSExport.java de Capacitor 6): `addListener` devuelve
 * `{ remove }` SIN promesa y las demás llamadas devuelven una promesa. El token llega después, por el aviso.
 */
function telefono(permiso: "granted" | "prompt" | "denied", contesta: "granted" | "denied" = "granted") {
  const t = {
    permiso, preguntas: 0, oidos: [] as ((x: { value: string }) => void)[], quitados: 0, token: "tok-1", registros: 0,
    llega: (value: string) => t.oidos.forEach((o) => o({ value })),
    plugin: {
      checkPermissions: async () => ({ receive: t.permiso as string }),
      requestPermissions: async () => { if (t.permiso !== "granted") { t.preguntas++; t.permiso = contesta; } return { receive: t.permiso as string }; },
      register: async () => { t.registros++; setTimeout(() => t.llega(t.token), 0); },
      addListener: (ev: string, cb: (x: { value: string }) => void): unknown => {
        if (ev === "registration") t.oidos.push(cb);
        return { remove: async () => { t.quitados++; t.oidos = t.oidos.filter((o) => o !== cb); } };
      },
    } as Record<string, unknown>,
  };
  vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { PushNotifications: t.plugin } } });
  return t;
}

let yo: string | null | undefined, puede: boolean, pedidos: string[], responde: () => Promise<{ ok: boolean }>;
const almacen = new Map<string, string>();
const pagina = () => creaRegistro({
  registra: registerForPush, quien: async () => yo, puede: async () => puede,
  fetch: (async (u: string, i: RequestInit) => { pedidos.push(`${i.method} ${u} ${i.body}`); return responde(); }) as unknown as typeof fetch,
  almacen: () => ({ getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => void almacen.set(k, v), removeItem: (k: string) => void almacen.delete(k) }),
});
const quieto = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
const POST = (t: string) => `POST /api/push/app {"token":"${t}"}`;
const OLVIDA = "DELETE /api/push/web {}";

const sueltas: unknown[] = [];
const suelta = (e: unknown) => { sueltas.push(e); };
beforeEach(() => { yo = "ana"; puede = true; pedidos = []; responde = async () => ({ ok: true }); almacen.clear(); sueltas.length = 0; process.on("unhandledRejection", suelta); });
afterEach(async () => { await quieto(); process.off("unhandledRejection", suelta); vi.unstubAllGlobals(); expect(sueltas).toEqual([]); });

describe("el teléfono queda a nombre de quien está dentro", () => {
  it("al arrancar, una vez, y no en cada pantalla", async () => {
    const t = telefono("granted"), r = pagina();
    for (let i = 0; i < 3; i++) { await r.ponAlDia(); await quieto(); }
    expect(pedidos).toEqual([POST("tok-1")]);
    expect([t.registros, t.oidos.length]).toEqual([1, 1]);
  });
  it("sin recargar, pasado un rato se vuelve a guardar: Security pudo borrar el registro", async () => {
    telefono("granted"); const r = pagina(), reloj = vi.spyOn(Date, "now").mockReturnValue(1e12);
    try {
      await r.ponAlDia(); await quieto();
      reloj.mockReturnValue(1e12 + VIGENCIA_MS - 1); await r.ponAlDia();
      expect(pedidos).toEqual([POST("tok-1")]);
      reloj.mockReturnValue(1e12 + VIGENCIA_MS); await r.ponAlDia(); await r.ponAlDia();
      expect(pedidos).toEqual([POST("tok-1"), POST("tok-1")]);
    } finally { reloj.mockRestore(); }
  });
  it("sale una persona y entra otra sin recargar: pasa a la segunda", async () => {
    telefono("granted"); const r = pagina();
    await r.ponAlDia(); await quieto();
    yo = null; await r.ponAlDia(); await r.ponAlDia();
    yo = "beto"; await r.ponAlDia();
    expect(pedidos).toEqual([POST("tok-1"), OLVIDA, POST("tok-1")]);
  });
  it("Firebase cambia el token: se guarda el nuevo", async () => {
    const t = telefono("granted"), r = pagina();
    await r.ponAlDia(); await quieto();
    t.llega("tok-2"); await quieto(); t.llega("tok-2"); await quieto();
    expect(pedidos).toEqual([POST("tok-1"), POST("tok-2")]);
  });
  it("si no se pudo guardar, se reintenta en la siguiente pantalla, con error o sin red", async () => {
    telefono("granted"); const r = pagina();
    responde = async () => ({ ok: false }); await r.ponAlDia(); await quieto();
    responde = async () => { throw new TypeError("Failed to fetch"); }; await r.ponAlDia();
    responde = async () => ({ ok: true }); await r.ponAlDia(); await r.ponAlDia();
    expect(pedidos).toEqual([POST("tok-1"), POST("tok-1"), POST("tok-1")]);
  });
  it("dentro de otra persona o en práctica, nada; al volver, sí", async () => {
    const t = telefono("prompt"), r = pagina();
    puede = false; await r.entraDondeSePide(); await quieto();
    expect([pedidos, t.preguntas]).toEqual([[], 0]);
    puede = true; await r.ponAlDia(); await quieto();
    expect(pedidos).toEqual([POST("tok-1")]);
  });
});

describe("la pregunta de Android solo sale donde salía", () => {
  it("en el resto del hub no pregunta nunca, ni a quien no ha contestado ni a quien dijo que no", async () => {
    for (const p of ["prompt", "denied"] as const) {
      const t = telefono(p), r = pagina();
      await r.ponAlDia(); await r.ponAlDia(); await quieto();
      expect([t.preguntas, t.registros, pedidos]).toEqual([0, 0, []]);
    }
  });
  it("en Entregas pregunta una vez, aunque el resto del hub mire a la vez, y no vuelve a hacerlo en cada pantalla", async () => {
    const t = telefono("prompt", "denied"), r = pagina();
    await Promise.all([r.ponAlDia(), r.entraDondeSePide(), r.ponAlDia()]);
    await r.ponAlDia();
    expect([t.preguntas, t.registros]).toEqual([1, 0]);
  });
  it("si dice que sí en Entregas, queda registrado", async () => {
    const t = telefono("prompt"), r = pagina();
    await r.ponAlDia(); await r.entraDondeSePide(); await quieto();
    expect([t.preguntas, t.oidos.length, pedidos]).toEqual([1, 1, [POST("tok-1")]]);
  });
  it("si salió de Entregas antes de que tocara preguntar, no pregunta en otra app", async () => {
    const t = telefono("prompt"), r = pagina();
    yo = undefined; await r.entraDondeSePide(); r.saleDeDondeSePide();
    yo = "ana"; await r.ponAlDia();
    expect(t.preguntas).toBe(0);
  });
  it("una app que no sabe decir cómo está el permiso: no se pregunta", async () => {
    const t = telefono("prompt"); delete t.plugin.checkPermissions;
    await pagina().ponAlDia();
    expect(t.preguntas).toBe(0);
  });
  it("solo el layout de Entregas monta quien pregunta, y el raíz monta a quien registra", () => {
    const con = (s: string) => (readdirSync("src", { recursive: true }) as string[]).map((f) => "src/" + f.replaceAll("\\", "/")).filter((f) => f.endsWith(".tsx") && readFileSync(f, "utf8").includes(s));
    expect(con("<PidePermisoDeAvisos")).toEqual(["src/app/(app)/layout.tsx"]);
    expect(con("<PushRegistrar")).toEqual(["src/app/layout.tsx"]);
  }, 60_000);
});

describe("salir", () => {
  it("sin saber quién hay (sin red) no se olvida nada", async () => {
    telefono("granted"); const r = pagina();
    await r.ponAlDia(); await quieto();
    yo = undefined; await r.ponAlDia();
    expect(pedidos).toEqual([POST("tok-1")]);
  });
  it("si al salir no hubo red, la siguiente carga del login lo olvida; un teléfono sin registrar no pide nada", async () => {
    telefono("granted");
    yo = null; await pagina().ponAlDia();
    expect(pedidos).toEqual([]);
    yo = "ana"; const r = pagina(); await r.ponAlDia(); await quieto();
    yo = null; responde = async () => { throw new TypeError("offline"); }; await r.ponAlDia();
    responde = async () => ({ ok: true }); await pagina().ponAlDia(); await pagina().ponAlDia();
    expect(pedidos).toEqual([POST("tok-1"), OLVIDA, OLVIDA]);
  });
  it("la salida de «sin acceso» presenta su token; sin red no lanza, y si el servidor no contesta no espera para siempre", async () => {
    telefono("granted"); const r = pagina();
    await r.olvidaAlSalir();
    expect(pedidos).toEqual([]);
    await r.ponAlDia(); await quieto();
    responde = async () => { throw new TypeError("offline"); };
    await r.olvidaAlSalir();
    expect(pedidos.at(-1)).toBe('DELETE /api/push/app {"token":"tok-1"}');

    vi.useFakeTimers();
    try {
      const colgado = creaRegistro({ registra: async (f) => { f("tok-1"); return true; }, quien: async () => "ana", puede: async () => true, almacen: () => { throw new Error("sin almacén"); },
        fetch: ((_u: string, i: RequestInit) => i.method === "POST" ? Promise.resolve({ ok: true }) : new Promise((_b, mal) => { i.signal!.addEventListener("abort", () => mal(new Error("corte"))); })) as unknown as typeof fetch });
      await colgado.ponAlDia();
      let salio = false;
      const p = colgado.olvidaAlSalir().then(() => { salio = true; });
      await vi.advanceTimersByTimeAsync(4000);
      await p;
      expect(salio).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});

describe("nada de Android llega a la pantalla", () => {
  it.each(["checkPermissions", "requestPermissions", "addListener", "register"])("%s lanza en el acto o rechaza", async (metodo) => {
    for (const falla of [() => { throw new Error("no"); }, async () => { throw new Error("no"); }]) {
      const t = telefono("granted"); t.plugin[metodo] = falla;
      const r = pagina();
      await expect(r.ponAlDia()).resolves.toBeUndefined();
      await expect(r.entraDondeSePide()).resolves.toBeUndefined();
    }
  });
  it("si `register` falla, el siguiente intento no escucha dos veces", async () => {
    const t = telefono("granted"), bien = t.plugin.register;
    t.plugin.register = async () => { throw new Error("no"); };
    const r = pagina(); await r.ponAlDia();
    expect([t.oidos.length, t.quitados]).toEqual([0, 2]);
    t.plugin.register = bien; await r.ponAlDia(); await quieto();
    expect([t.oidos.length, pedidos]).toEqual([1, [POST("tok-1")]]);
  });
  it("vale también si `addListener` devuelve una promesa", async () => {
    const t = telefono("granted"), real = t.plugin.addListener as (e: string, cb: () => void) => unknown;
    t.plugin.addListener = async (e: string, cb: () => void) => real(e, cb);
    await pagina().ponAlDia(); await quieto();
    expect(pedidos).toEqual([POST("tok-1")]);
  });
  it("sin plugin, o en un navegador", async () => {
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: {} } });
    await pagina().entraDondeSePide();
    vi.stubGlobal("window", {});
    await pagina().ponAlDia();
    expect(pedidos).toEqual([]);
  });
});
