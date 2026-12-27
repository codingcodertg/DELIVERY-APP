import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prefs", () => ({ usePrefs: () => ({ t: (en: string) => en, lang: "en" }) }));

import { clavePublica, claveDeCerrada, dejaPaso, esSafariDeMac, estadoDeAvisos, navegadorIos, pantallaLibre, plataformaDe, queHaceEstaPestana, rutaDelAviso, saleLaTarjeta, versionDeIos, type Dispositivo, type EstadoDeAvisos } from "@/lib/avisos-web/estado";
import { CADA_CUANTO_SE_GUARDA_MS, CLAVE_MARCA, ESPERA_TRAS_FALLO_MS, SW_DE_AVISOS, apaga, avisosWebEncendidos, enciende, esperaDelReloj, estaSuscrito, leeMarca, cierraEnTodos, oyeLosToques, ponAlDia, prueba, quienDice, unaALaVez, type Navegador } from "@/lib/avisos-web/dispositivo";
import { endpointParaGuardar, suscripcionValida } from "@/lib/avisos-web/servidor";
import { VistaDeAvisos } from "@/components/avisos-web/AvisosEnEsteDispositivo";
import { VistaDeLaTarjeta } from "@/components/avisos-web/TarjetaDeAvisosWeb";
import { skipsSession } from "@/lib/route-guard";
import type { AvisosWeb } from "@/components/avisos-web/useAvisosWeb";

const UA = {
  safari26: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
  safari163: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1",
  chromeIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1",
  iconoIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.2 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  pc: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};

describe("qué puede este dispositivo", () => {
  const base: Dispositivo = { clave: true, appAndroid: false, appEscritorio: false, enMarco: false, suplantando: false, ensenanza: false,
    plataforma: "computadora", versionIos: null, instalada: false, soporta: true, permiso: "default", suscrito: false };
  const casos: [string, Partial<Dispositivo>, EstadoDeAvisos][] = [
    ["computadora sin encender", {}, "apagado"],
    ["encendido", { permiso: "granted", suscrito: true }, "encendido"],
    ["permiso dado pero sin suscripción", { permiso: "granted" }, "apagado"],
    ["bloqueado", { permiso: "denied" }, "bloqueado"],
    ["sin soporte", { soporta: false }, "sin-soporte"],
    ["iPhone en una pestaña (Safari no ofrece push ahí)", { plataforma: "ios", versionIos: [18, 6], soporta: false }, "ios-pestana"],
    ["iPhone desde el icono", { plataforma: "ios", versionIos: [18, 6], instalada: true }, "apagado"],
    ["iPhone 16.3", { plataforma: "ios", versionIos: [16, 3], soporta: false }, "ios-viejo"],
    ["iPhone 16.4 en una pestaña", { plataforma: "ios", versionIos: [16, 4], soporta: false }, "ios-pestana"],
    ["iPhone sin versión conocida", { plataforma: "ios", soporta: false }, "ios-pestana"],
    ["app de Android", { appAndroid: true }, "oculto"],
    ["app de escritorio", { appEscritorio: true }, "oculto"],
    ["vista móvil del admin", { enMarco: true }, "oculto"],
    ["sin clave del servidor, aunque sea un iPhone", { clave: false, plataforma: "ios" }, "oculto"],
    ["dentro de otra persona", { suplantando: true, permiso: "granted", suscrito: true }, "suplantando"],
    ["modo enseñanza", { ensenanza: true }, "ensenanza"],
  ];
  it.each(casos)("%s", (_n, d, espera) => expect(estadoDeAvisos({ ...base, ...d })).toBe(espera));

  it("lee el teléfono y su versión, también con el agente congelado de iOS 26", () => {
    expect(versionDeIos(UA.safari26)).toEqual([26, 1]);
    expect(versionDeIos(UA.safari163)).toEqual([16, 3]);
    expect(versionDeIos(UA.chromeIphone)).toEqual([18, 2]);
    expect(versionDeIos(UA.ipad)).toEqual([16, 2]);
    expect(versionDeIos("raro")).toBeNull();
    expect([plataformaDe(UA.safari26), plataformaDe(UA.ipad, 5), plataformaDe(UA.ipad, 0), plataformaDe(UA.android), plataformaDe(UA.pc)])
      .toEqual(["ios", "ios", "computadora", "android", "computadora"]);
    expect([navegadorIos(UA.safari26), navegadorIos(UA.chromeIphone), navegadorIos(UA.safari26 + " EdgiOS/140")]).toEqual(["safari", "chrome", "otro"]);
  });

  it("Safari en un Mac se distingue de Chrome en un Mac, de un iPad y de un iPhone, sin cambiar la plataforma", () => {
    const chromeMac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
    expect([esSafariDeMac(UA.ipad), esSafariDeMac(UA.ipad, 5), esSafariDeMac(chromeMac), esSafariDeMac(chromeMac + " Edg/140.0"), esSafariDeMac(UA.safari26), esSafariDeMac(UA.pc)])
      .toEqual([true, false, false, false, false, false]);
  });

  it("la tarjeta sale solo si puede hacer algo, y cerrada no vuelve hasta su fecha", () => {
    expect(saleLaTarjeta("apagado", null, 1000)).toBe(true);
    expect(saleLaTarjeta("ios-pestana", "500", 1000)).toBe(true);
    expect(saleLaTarjeta("apagado", "5000", 1000)).toBe(false);
    expect(saleLaTarjeta("bloqueado", null, 1000)).toBe(true);
    expect(saleLaTarjeta("bloqueado", "5000", 1000)).toBe(false);
    // La ✕ de «encender» es la de siempre; la de «bloqueado» no la pisa.
    expect(claveDeCerrada("apagado")).toBe("rtg_avisos_web_tarjeta");
    expect(claveDeCerrada("ios-pestana")).toBe(claveDeCerrada("apagado"));
    expect(claveDeCerrada("bloqueado")).not.toBe(claveDeCerrada("apagado"));
    for (const e of ["encendido", "oculto", "suplantando", "ensenanza", "ios-viejo", "sin-soporte"] as const) expect(saleLaTarjeta(e, null, 1000)).toBe(false);
  });
});

// Una clave pública de mentira con la forma correcta (65 bytes, el primero 4).
const clave = (n: number) => Buffer.from([4, ...Array(64).fill(n)]).toString("base64url");
const A = clave(1), B = clave(2);

function navegador(o: { permiso?: NotificationPermission; clave?: string; guarda?: () => { status: number; body?: unknown }; marca?: object; viejo?: boolean } = {}) {
  const orden: string[] = [];
  const datos = new Map<string, string>();
  if (o.marca) datos.set(CLAVE_MARCA, JSON.stringify(o.marca));
  let permiso = o.permiso ?? "granted";
  let serie = 0, ahora = 1_000_000_000_000;
  const registro = (script: string) => {
    let sub: PushSubscription | null = null;
    const r = {
      active: { scriptURL: "https://ifloor.work" + script, state: "activated" },
      pushManager: {
        getSubscription: async () => sub,
        subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
          orden.push("subscribe");
          const endpoint = "https://web.push.apple.com/" + ++serie;
          sub = { endpoint, options: { applicationServerKey: applicationServerKey.slice().buffer }, toJSON: () => ({ keys: { p256dh: "P", auth: "A" } }),
            unsubscribe: async () => { orden.push("unsubscribe"); sub = null; return true; } } as unknown as PushSubscription;
          return sub;
        },
      },
      unregister: async () => { orden.push("unregister " + script); regs.delete(script); return true; },
      showNotification: async () => { orden.push("show"); },
    };
    return r as unknown as ServiceWorkerRegistration;
  };
  const regs = new Map<string, ServiceWorkerRegistration>();
  if (o.viejo) regs.set("/clockin-sw.js", registro("/clockin-sw.js"));
  const pedidos: { method: string; body: Record<string, unknown> }[] = [];
  const n = {
    sw: {
      getRegistrations: async () => [...regs.values()],
      register: async (script: string) => { orden.push("register"); if (!regs.has(script)) regs.set(script, registro(script)); return regs.get(script)!; },
    } as unknown as ServiceWorkerContainer,
    permiso: () => permiso,
    pidePermiso: async () => { orden.push("permiso"); return permiso; },
    almacen: { getItem: (k: string) => datos.get(k) ?? null, setItem: (k: string, v: string) => void datos.set(k, v) },
    fetch: (async (_u: string, i: { method: string; body: string }) => {
      pedidos.push({ method: i.method, body: JSON.parse(i.body) });
      const r = o.guarda?.() ?? { status: 200 };
      return new Response(JSON.stringify(r.body ?? { ok: true }), { status: r.status });
    }) as unknown as typeof fetch,
    clave: o.clave ?? A,
    ahora: () => ahora,
  } satisfies Navegador;
  return { n, orden, pasan: (min: number) => { ahora += min * 60_000; }, ahora: () => ahora, pedidos, regs, pon: (p: NotificationPermission) => { permiso = p; }, marca: () => leeMarca(n.almacen) };
}
const si = async () => true;

describe("el ciclo de la suscripción", () => {
  it("encender: primero el permiso, luego registrar, suscribir y guardar", async () => {
    const x = navegador();
    expect(await enciende(x.n, "u1")).toEqual({ ok: true });
    expect(x.orden).toEqual(["permiso", "register", "subscribe"]);
    expect(x.pedidos).toEqual([{ method: "POST", body: { endpoint: "https://web.push.apple.com/1", p256dh: "P", auth: "A" } }]);
    expect(await estaSuscrito(x.n)).toBe(true);
    expect(avisosWebEncendidos(x.n.almacen)).toBe(true);
  });
  it("si dice que no, no se registra nada", async () => {
    const x = navegador({ permiso: "denied" });
    expect(await enciende(x.n, "u1")).toEqual({ ok: false, motivo: "permiso" });
    expect(x.orden).toEqual(["permiso"]);
    expect(x.marca()).toBeNull();
  });
  it("si el servidor no la guarda, no se dice que está encendida", async () => {
    const x = navegador({ guarda: () => ({ status: 503 }) });
    expect(await enciende(x.n, "u1")).toEqual({ ok: false, motivo: "servidor" });
    expect(await estaSuscrito(x.n)).toBe(false);
  });
  it("apagar: borra en el servidor y en el navegador, y no vuelve sola", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    await apaga(x.n);
    expect(x.pedidos.at(-1)).toEqual({ method: "DELETE", body: {} });
    expect(x.orden.at(-1)).toBe("unsubscribe");
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(2);
  });
  it("al arrancar, lo reciente no sale a la red", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(1);
  });
  it("el servidor la borró y la página no se enteró: vuelve sola a los 10 minutos, no a la hora", async () => {
    let filas = 0;
    const x = navegador({ guarda: () => { filas = 1; return { status: 200 }; } });
    await enciende(x.n, "u1");
    filas = 0;
    x.pasan(9);
    await ponAlDia(x.n, "u1", si);
    expect(filas).toBe(0);
    x.pasan(1);
    await ponAlDia(x.n, "u1", si);
    expect(filas).toBe(1);
  });
  it("«Apagar» mientras un guardado va en camino: manda «Apagar», y el servidor lo olvida después", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    x.pasan(11);
    let soltar = () => {}, salio = () => {};
    const freno = new Promise<void>((r) => { soltar = r; }), enCamino = new Promise<void>((r) => { salio = r; });
    const lento = { ...x.n, fetch: (async (u: string, i: { method: string; body: string }) => { const r = await x.n.fetch(u, i as RequestInit); if (i.method === "POST") { salio(); await freno; } return r; }) as unknown as typeof fetch };
    const vuelta = ponAlDia(lento, "u1", si);
    await enCamino;
    await apaga(lento);
    soltar();
    await vuelta;
    expect(x.marca()).toMatchObject({ quiere: false, de: null });
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "POST", "DELETE", "DELETE"]);
    expect(await estaSuscrito(x.n)).toBe(false);
    // Y «Encender» después de apagar sigue valiendo.
    expect(await enciende(x.n, "u1")).toEqual({ ok: true });
    expect(await estaSuscrito(x.n)).toBe(true);
  });
  it("«Apagar» mientras se pregunta si se puede guardar: ya no se guarda", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    x.pasan(11);
    await ponAlDia(x.n, "u1", async () => { await apaga(x.n); return true; });
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "DELETE"]);
    expect(await estaSuscrito(x.n)).toBe(false);
  });
  it("renovar sin red a los 11 minutos: sigue encendido, espera un minuto, y al volver la red se guarda", async () => {
    let red = true;
    const x = navegador({ guarda: () => { if (!red) throw new Error("Failed to fetch"); return { status: 200 }; } });
    await enciende(x.n, "u1");
    const guardado = x.marca()!.guardado;
    x.pasan(11);
    red = false;
    await ponAlDia(x.n, "u1", si);
    expect(await estaSuscrito(x.n)).toBe(true);
    expect(avisosWebEncendidos(x.n.almacen)).toBe(true);
    expect(x.marca()).toMatchObject({ de: "u1", guardado });
    red = true;
    await ponAlDia(x.n, "u1", si);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(2);
    x.pasan(ESPERA_TRAS_FALLO_MS / 60_000);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(3);
    expect(x.marca()).toMatchObject({ de: "u1", guardado: x.ahora(), fallo: 0 });
  });
  it("sin red al renovar y luego se cierra la sesión: el DELETE de respaldo sale", async () => {
    let estado = 200;
    const x = navegador({ guarda: () => ({ status: estado }) });
    await enciende(x.n, "u1");
    x.pasan(11);
    estado = 503;
    await ponAlDia(x.n, "u1", si);
    estado = 200;
    await ponAlDia(x.n, null, si);
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "POST", "DELETE"]);
  });
  it("un rechazo claro sí lo apaga; quien pasa por el login no hereda la espera", async () => {
    for (const no of [401, 403, 409]) {
      let estado = 200;
      const x = navegador({ guarda: () => ({ status: estado }) });
      await enciende(x.n, "u1");
      x.pasan(11);
      estado = no;
      await ponAlDia(x.n, "u1", si);
      expect(await estaSuscrito(x.n)).toBe(false);
      await ponAlDia(x.n, "u1", si);
      expect(x.pedidos).toHaveLength(2);
      estado = 200;
      await ponAlDia(x.n, null, si);
      await ponAlDia(x.n, "u1", si);
      expect(x.pedidos).toHaveLength(3);
      expect(await estaSuscrito(x.n)).toBe(true);
    }
  });
  it("falla una persona y entra otra a los 10 segundos: la segunda se guarda ya, la espera no es suya", async () => {
    let estado = 200;
    const x = navegador({ guarda: () => ({ status: estado }) });
    await enciende(x.n, "u1");
    x.pasan(11);
    estado = 503;
    await ponAlDia(x.n, "u1", si);
    estado = 200;
    x.pasan(10 / 60);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(2);
    await ponAlDia(x.n, "u2", si);
    expect(x.pedidos).toHaveLength(3);
    expect(x.marca()?.de).toBe("u2");
  });
  it("el reloj tras un fallo: un minuto si estaba guardada, la vuelta entera si la rechazaron", async () => {
    for (const [no, espera] of [[503, 51_000], [403, CADA_CUANTO_SE_GUARDA_MS]] as const) {
      let estado: number = 200;
      const x = navegador({ guarda: () => ({ status: estado }) });
      await enciende(x.n, "u1");
      x.pasan(11);
      estado = no;
      await ponAlDia(x.n, "u1", si);
      expect(esperaDelReloj(x.marca(), x.ahora() + 10_000)).toBe(espera);
    }
  });
  it("apagar y encender con un guardado viejo en camino: manda la suscripción nueva, y se vuelve a guardar pronto", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    x.pasan(11);
    let soltar = () => {}, salio = () => {};
    const freno = new Promise<void>((r) => { soltar = r; }), enCamino = new Promise<void>((r) => { salio = r; });
    const lento = { ...x.n, fetch: (async (u: string, i: RequestInit) => { const r = await x.n.fetch(u, i); salio(); await freno; return r; }) as unknown as typeof fetch };
    const vuelta = ponAlDia(lento, "u1", si);
    await enCamino;
    await apaga(x.n);
    expect(await enciende(x.n, "u1")).toEqual({ ok: true });
    const nueva = x.marca()!.endpoint;
    soltar();
    await vuelta;
    expect(nueva).toBe("https://web.push.apple.com/2");
    expect(x.marca()).toMatchObject({ quiere: true, de: "u1", endpoint: nueva });
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos.at(-1)?.body.endpoint).toBe(nueva);
    expect(x.marca()?.guardado).toBe(x.ahora());
  });
  it("el reloj despierta justo después de que toque guardar, y no se acelera si no se pudo", async () => {
    const x = navegador();
    expect(esperaDelReloj(null, x.ahora())).toBe(CADA_CUANTO_SE_GUARDA_MS);
    await enciende(x.n, "u1");
    x.pasan(3);
    const espera = esperaDelReloj(x.marca(), x.ahora());
    expect(espera).toBe(7 * 60_000 + 1000);
    x.pasan(espera / 60_000);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(2);
    x.pasan(30);
    expect(esperaDelReloj(x.marca(), x.ahora())).toBe(CADA_CUANTO_SE_GUARDA_MS);
  });
  it("el navegador cambió la suscripción por su cuenta: se guarda ya, sin esperar", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    await x.regs.get(SW_DE_AVISOS)!.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clavePublica(A)! });
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos.map((p) => p.body.endpoint)).toEqual(["https://web.push.apple.com/1", "https://web.push.apple.com/2"]);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos).toHaveLength(2);
  });
  it("entrar rápido: la llamada que llega mientras se borra lo anterior no se pierde", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    let quien: string | null = null, soltar = () => {};
    const freno = new Promise<void>((r) => { soltar = r; });
    let vueltas = 0;
    const pon = unaALaVez(async () => { const q = quien; if (vueltas++ === 0) await freno; await ponAlDia(x.n, q, si); });
    const una = pon();
    quien = "u1";
    const dos = pon(), tres = pon();
    soltar();
    await Promise.all([una, dos, tres]);
    expect(vueltas).toBe(2); // las que llegaron juntas cuentan como una
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "DELETE", "POST"]);
    expect(x.marca()?.de).toBe("u1");
    await pon();
    expect(vueltas).toBe(3);
  });
  it("si una vuelta falla, la siguiente llamada vuelve a correr", async () => {
    let veces = 0;
    const pon = unaALaVez(async () => { if (veces++ === 0) throw new Error("red"); });
    await pon();
    await pon();
    expect(veces).toBe(2);
  });
  it("entra otra persona en el mismo dispositivo: pasa a su nombre", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    await ponAlDia(x.n, "u2", si);
    expect(x.pedidos).toHaveLength(2);
    expect(x.marca()?.de).toBe("u2");
  });
  it("sale y vuelve a entrar la misma: se guarda otra vez (al salir se borró la fila)", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    await ponAlDia(x.n, null, si);
    await ponAlDia(x.n, null, si);
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "DELETE"]); // en /login, una vez
    expect(avisosWebEncendidos(x.n.almacen)).toBe(false);
    await ponAlDia(x.n, "u1", si);
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "DELETE", "POST"]);
  });
  it("sin red no se puede leer la sesión: no es haber salido, y no se toca nada", async () => {
    expect(quienDice({ data: { session: null }, error: { message: "Failed to fetch" } })).toBeUndefined();
    expect(quienDice({ data: { session: null }, error: null })).toBeNull();
    expect(quienDice({ data: { session: { user: { id: "u1" } } }, error: null })).toBe("u1");
    const x = navegador();
    await enciende(x.n, "u1");
    const antes = x.orden.length;
    await ponAlDia(x.n, undefined, si);
    expect(x.pedidos).toHaveLength(1);
    expect(x.orden).toHaveLength(antes);
    expect(x.marca()?.de).toBe("u1");
  });
  it("cerrar en todos: las sesiones se cierran siempre, aunque quitar los avisos falle, lance o se cuelgue", async () => {
    for (const [quita, bien, intentos] of [
      [async () => true, true, 1], [async () => false, false, 2],
      [async () => { throw new Error("red"); }, false, 2], [() => new Promise<boolean>(() => {}), false, 2],
    ] as [() => Promise<boolean>, boolean, number][]) {
      const pasos: string[] = [];
      expect(await cierraEnTodos(() => { pasos.push("avisos"); return quita(); }, async () => { pasos.push("sesiones"); }, 20)).toBe(bien);
      expect(pasos).toEqual([...Array(intentos).fill("avisos"), "sesiones"]);
    }
  });
  it("si el servidor no pudo olvidarlo, se reintenta y se quita la suscripción del navegador", async () => {
    let falla = false;
    const x = navegador({ guarda: () => ({ status: falla ? 503 : 200 }) });
    await enciende(x.n, "u1");
    falla = true;
    await ponAlDia(x.n, null, si);
    expect(x.pedidos.map((p) => p.method)).toEqual(["POST", "DELETE", "DELETE"]);
    expect(x.orden.at(-1)).toBe("unsubscribe");
  });
  it("dentro de «Cambiar usuario» o en enseñanza no se guarda ni se toca nada", async () => {
    const x = navegador({ viejo: true });
    await enciende(x.n, "admin");
    const antes = x.orden.length;
    await ponAlDia(x.n, "otra", async () => false);
    expect(x.pedidos).toHaveLength(1);
    expect(x.orden).toHaveLength(antes);
    expect(x.marca()?.de).toBe("admin");
  });
  it("cambió la clave del servidor: se suscribe de nuevo, sin preguntar", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    const n = { ...x.n, clave: B };
    expect(await estaSuscrito(n)).toBe(false);
    await ponAlDia(n, "u1", si);
    expect(x.orden.slice(-2)).toEqual(["unsubscribe", "subscribe"]);
    expect(await estaSuscrito(n)).toBe(true);
  });
  it("la app de fichaje vieja: se da de baja, y quien tenía avisos los conserva con la clave nueva", async () => {
    const x = navegador({ viejo: true });
    const viejo = x.regs.get("/clockin-sw.js")!;
    await viejo.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clavePublica(B)! });
    await ponAlDia(x.n, "u1", si);
    expect([...x.regs.keys()]).toEqual([SW_DE_AVISOS]);
    expect(await estaSuscrito(x.n)).toBe(true);
  });
  it("con permiso (lo pide Time Tracker) pero sin haber encendido aquí, nunca se suscribe sola", async () => {
    const x = navegador();
    await ponAlDia(x.n, "u1", si);
    expect(x.orden).toEqual([]);
    const y = navegador({ viejo: true });
    await ponAlDia(y.n, "u1", si);
    expect(y.pedidos).toEqual([]);
  });
  it("la prueba: va a este dispositivo; si estaba caducada se renueva", async () => {
    const x = navegador();
    await enciende(x.n, "u1");
    expect(await prueba(x.n, "u1", { title: "", body: "" })).toEqual({ ok: true });
    expect(x.pedidos.at(-1)?.body.prueba).toBe(true);
    let veces = 0;
    const y = navegador({ guarda: () => (veces++ === 1 ? { status: 502, body: { caducada: true } } : { status: 200 }) });
    await enciende(y.n, "u1");
    expect(await prueba(y.n, "u1", { title: "", body: "" })).toEqual({ ok: false, motivo: "caducada" });
    expect(y.orden.slice(-2)).toEqual(["unsubscribe", "subscribe"]);
    expect(await estaSuscrito(y.n)).toBe(true);
  });
  it("la clave pública: solo con la forma correcta", () => {
    expect(clavePublica(" " + A + " ")).toHaveLength(65);
    for (const mala of [undefined, "", "x", A.slice(1), Buffer.from([5, ...Array(64).fill(1)]).toString("base64url")]) expect(clavePublica(mala)).toBeNull();
  });
});

describe("lo que acepta el servidor", () => {
  const buena = { endpoint: "https://web.push.apple.com/abc", p256dh: "B".repeat(87), auth: "a".repeat(22) };
  it("una suscripción de un servicio de push conocido, con sus claves", () => {
    expect(suscripcionValida(buena)).toEqual(buena);
    for (const mala of [null, {}, { ...buena, endpoint: "https://evil.com/x" }, { ...buena, endpoint: buena.endpoint + "#android" }, { ...buena, p256dh: "x" }, { ...buena, auth: "a b" }, { ...buena, auth: 5 }]) {
      expect(suscripcionValida(mala)).toBeNull();
    }
  });
  it("marca el navegador de un Android", () => {
    expect(endpointParaGuardar("https://x/1", UA.android)).toBe("https://x/1#android");
    expect(endpointParaGuardar("https://x/1", UA.safari26, "abcd-1234")).toBe("https://x/1#web.abcd-1234");
    expect(endpointParaGuardar("https://x/1", UA.android, "no vale")).toBe("https://x/1#android");
  });
});

describe("lo que se ve", () => {
  const a = (o: Partial<AvisosWeb>): AvisosWeb => ({ estado: "apagado", plataforma: "computadora", navegador: "safari", safariDeMac: false, ocupado: false, resultado: null, encender() {}, apagar() {}, probar() {}, ...o });
  const pinta = (o: Partial<AvisosWeb>) => renderToStaticMarkup(createElement(VistaDeAvisos, { a: a(o) }));
  it("nada mientras no se sabe, en las apps o sin clave", () => {
    expect(pinta({ estado: "cargando" })).toBe("");
    expect(pinta({ estado: "oculto" })).toBe("");
  });
  it("apagado y encendido", () => {
    expect(pinta({})).toContain("Turn on");
    const on = pinta({ estado: "encendido" });
    expect(on).toContain("Send me a test");
    expect(on).toContain("Turn off");
  });
  it("iPhone: tres pasos, con el botón de cada navegador", () => {
    const safari = pinta({ estado: "ios-pestana", plataforma: "ios" });
    expect(safari.match(/<li>/g)).toHaveLength(3);
    expect(safari).toContain("•••");
    expect(pinta({ estado: "ios-pestana", plataforma: "ios", navegador: "chrome" })).toContain("to the right of the address bar");
    expect(pinta({ estado: "ios-pestana", plataforma: "ios", navegador: "otro" })).toContain("Open this page in Safari");
  });
  it("bloqueado: cómo se arregla en cada aparato", () => {
    expect(pinta({ estado: "bloqueado", plataforma: "ios" })).toContain("Settings → Notifications → iFloor");
    expect(pinta({ estado: "bloqueado", plataforma: "android" })).toContain("Permissions");
    expect(pinta({ estado: "bloqueado" })).toContain("icon to the left of the address, set Notifications to Allow");
    expect(pinta({ estado: "bloqueado", safariDeMac: true })).toContain("Safari → Settings → Websites → Notifications");
  });
  it("sin botón de encender dentro de otra persona, en enseñanza, con iOS viejo o sin soporte", () => {
    for (const estado of ["suplantando", "ensenanza", "ios-viejo", "sin-soporte"] as const) expect(pinta({ estado })).not.toContain("<button");
  });
  it("la tarjeta: un botón y una ✕", () => {
    const h = renderToStaticMarkup(createElement(VistaDeLaTarjeta, { a: a({ plataforma: "android" }), onCerrar() {} }));
    expect(h.match(/<button/g)).toHaveLength(2);
    expect(h).toContain("Get notifications on this phone");
  });
  it("la tarjeta en el chat y la de bloqueado", () => {
    const tarjeta = (o: Partial<AvisosWeb>, donde?: "chat") => renderToStaticMarkup(createElement(VistaDeLaTarjeta, { a: a(o), donde, onCerrar() {} }));
    expect(tarjeta({}, "chat")).toContain("Get a notification here when someone messages you in chat");
    for (const donde of [undefined, "chat"] as const) {
      const b = tarjeta({ estado: "bloqueado", resultado: { accion: "encender", r: { ok: false, motivo: "permiso" } } }, donde);
      expect(b).toContain("Notifications are blocked on this device");
      expect(b).toContain("Show me how");
      expect(b).not.toContain("Turn on");
      expect(b).not.toContain("Try again");
    }
  });
});

describe("tocar un aviso: qué contesta cada pestaña", () => {
  const en = (r: string) => { const u = new URL(r, "https://ifloor.work"); return { origin: u.origin, pathname: u.pathname, search: u.search }; };
  it("solo se mueve la que no pierde nada", () => {
    const casos: [string, string, boolean, string][] = [
      ["/?order=1", "/?order=1", false, "exacta"],
      ["/?order=8", "/", true, "aqui"],
      ["/?order=8", "/", false, "no"],                          // una orden abierta o algo escrito
      ["/home/chat?c=a&m=2", "/home/chat?c=a", true, "aqui"],
      ["/home/chat?c=b&m=2", "/home/chat?c=a", true, "aqui"],
      ["/home/chat?c=b&m=2", "/home/chat/ajustes", true, "no"],
      ["/?order=8", "/home", true, "menu"],
      ["/?order=8", "/home", false, "no"],
      ["/?order=8", "/orders/new", true, "no"],
      ["/customers?solicitud=1", "/customers", true, "no"],     // esa pantalla no vuelve a leer su dirección
    ];
    for (const [ruta, aqui, libre, espera] of casos) expect([ruta, aqui, queHaceEstaPestana(ruta, en(aqui), libre)]).toEqual([ruta, aqui, espera]);
  });
  it("deja un paso atrás al cambiar de pantalla o de conversación, no al cambiar de mensaje o de orden", () => {
    expect([dejaPaso("/?order=8", en("/home")), dejaPaso("/home/chat?c=b", en("/home/chat?c=a")), dejaPaso("/home/chat?c=a&m=2", en("/home/chat?c=a")), dejaPaso("/?order=8", en("/"))])
      .toEqual([true, true, false, false]);
  });
  it("la página vuelve a mirar la ruta: nunca sale del sitio ni va a /api o /auth", () => {
    for (const mala of ["https://evil.com/x", "//evil.com", "javascript:alert(1)", "/api/push/web", "/auth/signout", "", null, undefined]) expect(rutaDelAviso(mala, "https://ifloor.work")).toBe("/");
    for (const mala of ["/timetracker/api/x", "/timetracker/clock-in/api/cron", "/x/AUTH/y", "/%61pi/x", "/x%2Fapi", "/%zz", "/.//evil.com", "/x/..//evil.com"]) expect(rutaDelAviso(mala, "https://ifloor.work")).toBe("/");
    for (const buena of ["/authx", "/apiary", "/home/chat?c=1&m=2"]) expect(rutaDelAviso(buena, "https://ifloor.work")).toBe(buena);
  });
  it("no está libre con un campo a medias, aunque la ventana no tenga el foco; el chat, solo si edita o tiene un diálogo", () => {
    const p = { pathname: "/", recargable: true, chatOcupado: false, foco: null };
    expect(pantallaLibre(p)).toBe(true);
    expect(pantallaLibre({ ...p, recargable: false })).toBe(false);
    for (const [foco, espera] of [
      [{ tagName: "BODY" }, true], [{ tagName: "BUTTON", value: "x" }, true], [{ tagName: "INPUT", value: "" }, true], [{ tagName: "TEXTAREA", value: "" }, true],
      [{ tagName: "INPUT", value: "a" }, false], [{ tagName: "TEXTAREA", value: "a" }, false], [{ tagName: "SELECT", value: "" }, false], [{ tagName: "DIV", isContentEditable: true }, false],
    ] as const) expect([foco, pantallaLibre({ ...p, foco })]).toEqual([foco, espera]);
    const chat = { ...p, pathname: "/home/chat", recargable: false, foco: { tagName: "TEXTAREA", value: "borrador" } };
    expect(pantallaLibre(chat)).toBe(true);
    expect(pantallaLibre({ ...chat, chatOcupado: true })).toBe(false);
  });
  it("contesta, y solo se mueve cuando es la elegida", () => {
    let oye: (e: unknown) => void = () => {};
    const sw = { addEventListener: (_t: string, f: (e: unknown) => void) => { oye = f; }, removeEventListener: vi.fn() } as unknown as ServiceWorkerContainer;
    const ve = vi.fn();
    const quita = oyeLosToques(sw, { aqui: () => en("/home/chat?c=a"), libre: () => true, ve });
    const puerto = { onmessage: null as null | (() => void), postMessage: vi.fn(), close: vi.fn() };
    oye({ data: { tipo: "otra-cosa" }, ports: [puerto] });
    expect(puerto.postMessage).not.toHaveBeenCalled();
    oye({ data: { tipo: "rtg:abre-aviso", ruta: "/home/chat?c=b&m=1" }, ports: [puerto] });
    expect(puerto.postMessage).toHaveBeenCalledWith("aqui");
    expect(ve).not.toHaveBeenCalled();
    puerto.onmessage!();
    expect(ve).toHaveBeenCalledWith("/home/chat?c=b&m=1", true);
    quita();
    expect(sw.removeEventListener).toHaveBeenCalled();
  });
});

describe("el service worker", () => {
  const src = readFileSync("public/avisos-sw.js", "utf8");
  type Opciones = { body: string; tag?: string; renotify?: boolean; silent?: boolean; data: { url: string } };
  /** Cada ventana: su dirección de carga y lo que contesta la página (null: no contesta nunca, está congelada). */
  type Pestana = { url: string; dice: string | null; marco?: boolean; sinFoco?: boolean; delante?: boolean };
  function arranca(ventanas: Pestana[] = [], push: object = {}, abreTrasFoco = false) {
    // Un toque deja enfocar o abrir una sola vez, también si focus() falla.
    let gastado = false;
    const oye: Record<string, (e: unknown) => void> = {};
    const hecho: string[] = [], pedidos: [string, RequestInit][] = [];
    const show = vi.fn(async (_t: string, o: Opciones) => { if (o.renotify && !o.tag) throw new TypeError("renotify sin tag"); });
    const abiertas = ventanas.map((v) => ({ url: "https://ifloor.work" + v.url, frameType: v.marco ? "nested" : "top-level",
      focused: !!v.delante,
      focus: async () => { gastado = true; if (v.sinFoco) throw new Error("InvalidAccessError"); hecho.push("focus " + v.url); },
      navigate: async (r: string) => { hecho.push("navigate " + r); },
      postMessage: (m: { tipo: string; ruta: string }, [p]: MessagePort[]) => {
        if (v.dice === null) return;
        p.onmessage = () => { hecho.push("va " + v.url + " a " + m.ruta); p.close(); };
        p.postMessage(v.dice);
      } }));
    const self = { addEventListener: (t: string, f: (e: unknown) => void) => { oye[t] = f; }, location: { origin: "https://ifloor.work" },
      registration: { showNotification: show, pushManager: { getSubscription: async () => null, ...push } }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => abiertas, openWindow: async (r: string) => { if (gastado && !abreTrasFoco) throw new Error("InvalidAccessError"); hecho.push("open " + r); } } };
    const pide = async (u: string, i: RequestInit) => { pedidos.push([u, i]); throw new Error("sin red"); };
    runInNewContext(src, { self, URL, MessageChannel, setTimeout, clearTimeout, fetch: pide });
    const corre = async (tipo: string, e: object) => { let p: unknown; oye[tipo]({ ...e, waitUntil: (x: unknown) => { p = x; } }); await p; };
    const llega = async (d: unknown) => { await corre("push", { data: d === undefined ? null : { json: () => { if (d === "roto") throw new Error(); return d; } } }); return show.mock.calls.at(-1)!; };
    const toca = async (url: unknown) => { await corre("notificationclick", { notification: { close() {}, data: { url } } }); await new Promise((r) => setTimeout(r, 20)); return hecho; };
    return { oye, push: llega, toca, corre, pedidos };
  }
  it("el worker y el manifiesto se sirven sin sesión y sin ninguna puerta de dispositivo", () => {
    for (const r of [SW_DE_AVISOS, "/manifest.webmanifest", "/insignia-96.png"]) expect(skipsSession(r)).toBe(true);
  });
  it("solo push, clic y el cambio de suscripción: ni fetch ni caché, y nunca mueve una pestaña a ciegas", () => {
    expect(Object.keys(arranca().oye).sort()).toEqual(["activate", "install", "notificationclick", "push", "pushsubscriptionchange"]);
    expect(src).not.toMatch(/caches\./);
    expect(src).not.toMatch(/\.navigate\(/);
  });
  it("siempre enseña algo, aunque llegue roto o vacío", async () => {
    for (const d of [undefined, "roto", null, 5, {}]) expect((await arranca().push(d))[0]).toBe("iFloor");
    expect((await arranca().push({ title: "T", body: "B", url: "/?order=1" }))[1]).toMatchObject({ body: "B", data: { url: "/?order=1" } });
  });
  it("con tag vuelve a sonar aunque sustituya al anterior; sin tag no lleva renotify, que lanzaría", async () => {
    expect((await arranca().push({ title: "T", tag: "chat:1" }))[1]).toMatchObject({ tag: "chat:1", renotify: true, silent: false });
    for (const tag of [undefined, "", 5]) {
      const o = (await arranca().push({ title: "T", tag }))[1];
      expect("renotify" in o || "tag" in o).toBe(false);
      expect(o.silent).toBe(false);
    }
  });
  it("solo abre pantallas de este sitio", async () => {
    for (const malo of ["https://evil.com/x", "//evil.com", "javascript:alert(1)", "/api/push/web", "/auth/signout", "", null]) {
      expect(await arranca().toca(malo)).toEqual(["open /"]);
    }
    for (const mala of ["/timetracker/api/x", "/timetracker/clock-in/api/cron", "/x/AUTH/y", "/%61pi/x", "/x%2Fapi", "/%zz", "/.//evil.com", "/x/..//evil.com"]) expect(await arranca().toca(mala)).toEqual(["open /"]);
    for (const buena of ["/authx", "/apiary", "/home/chat?c=1&m=2"]) expect(await arranca().toca(buena)).toEqual(["open " + buena]);
    expect(await arranca().toca("/home/personalizar")).toEqual(["open /home/personalizar"]);
  });
  it("elige una sola pestaña: la que ya está, la misma pantalla o el menú, por ese orden", async () => {
    const menu = { url: "/home", dice: "menu" }, chat = { url: "/home/chat", dice: "aqui" }, ya = { url: "/x", dice: "exacta" };
    expect(await arranca([menu, chat, ya]).toca("/?order=1")).toEqual(["focus /x", "va /x a /?order=1"]);
    expect(await arranca([menu, chat]).toca("/?order=1")).toEqual(["focus /home/chat", "va /home/chat a /?order=1"]);
    expect(await arranca([menu]).toca("/?order=1")).toEqual(["focus /home", "va /home a /?order=1"]);
  });
  it("la que ya está delante no gasta focus(); si focus() falla y ya no deja abrir, la pestaña va igual", async () => {
    expect(await arranca([{ url: "/home", dice: "menu", delante: true }]).toca("/?order=1")).toEqual(["va /home a /?order=1"]);
    expect(await arranca([{ url: "/home", dice: "menu", sinFoco: true }]).toca("/?order=1")).toEqual(["va /home a /?order=1"]);
    // El navegador que sí deje abrir: solo la ventana nueva, sin mover además la otra.
    expect(await arranca([{ url: "/home", dice: "menu", sinFoco: true }], {}, true).toca("/?order=1")).toEqual(["open /?order=1"]);
  });
  it("si ninguna puede, no contesta o es un marco, se abre aparte", async () => {
    expect(await arranca([{ url: "/home", dice: "no" }]).toca("/?order=1")).toEqual(["open /?order=1"]);
    expect(await arranca([{ url: "/home", dice: null }]).toca("/?order=1")).toEqual(["open /?order=1"]);
    expect(await arranca([{ url: "/home", dice: "menu", marco: true }]).toca("/?order=1")).toEqual(["open /?order=1"]);
    expect(await arranca([{ url: "/home", dice: null }, { url: "/", dice: "aqui" }]).toca("/?order=1")).toEqual(["focus /", "va / a /?order=1"]);
  });
  it("el navegador cambió la suscripción: guarda la nueva, o se suscribe con la misma clave, y nunca lanza", async () => {
    const sub = (e: string) => ({ endpoint: e, toJSON: () => ({ keys: { p256dh: "P", auth: "A" } }) });
    const x = arranca();
    await x.corre("pushsubscriptionchange", { newSubscription: sub("nueva"), oldSubscription: null });
    expect(x.pedidos[0]).toMatchObject(["/api/push/web", { method: "POST", credentials: "same-origin", body: JSON.stringify({ endpoint: "nueva", p256dh: "P", auth: "A" }) }]);
    const subscribe = vi.fn(async () => sub("otra"));
    const y = arranca([], { subscribe });
    await y.corre("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: "K" } } });
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: "K" });
    expect(y.pedidos).toHaveLength(1);
    const z = arranca();
    await z.corre("pushsubscriptionchange", {});
    expect(z.pedidos).toHaveLength(0);
  });
});
