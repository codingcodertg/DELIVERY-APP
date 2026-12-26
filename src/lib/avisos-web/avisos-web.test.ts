import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prefs", () => ({ usePrefs: () => ({ t: (en: string) => en, lang: "en" }) }));

import { clavePublica, estadoDeAvisos, navegadorIos, plataformaDe, saleLaTarjeta, versionDeIos, type Dispositivo, type EstadoDeAvisos } from "@/lib/avisos-web/estado";
import { CLAVE_MARCA, SW_DE_AVISOS, apaga, avisosWebEncendidos, enciende, estaSuscrito, leeMarca, cierraEnTodos, ponAlDia, prueba, quienDice, type Navegador } from "@/lib/avisos-web/dispositivo";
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

  it("la tarjeta sale solo si puede hacer algo, y cerrada no vuelve hasta su fecha", () => {
    expect(saleLaTarjeta("apagado", null, 1000)).toBe(true);
    expect(saleLaTarjeta("ios-pestana", "500", 1000)).toBe(true);
    expect(saleLaTarjeta("apagado", "5000", 1000)).toBe(false);
    for (const e of ["encendido", "bloqueado", "oculto", "suplantando", "ensenanza", "ios-viejo", "sin-soporte"] as const) expect(saleLaTarjeta(e, null, 1000)).toBe(false);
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
  let serie = 0;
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
    ahora: () => 1_000_000_000_000,
  } satisfies Navegador;
  return { n, orden, pedidos, regs, pon: (p: NotificationPermission) => { permiso = p; }, marca: () => leeMarca(n.almacen) };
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
  const a = (o: Partial<AvisosWeb>): AvisosWeb => ({ estado: "apagado", plataforma: "computadora", navegador: "safari", ocupado: false, resultado: null, encender() {}, apagar() {}, probar() {}, ...o });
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
    expect(pinta({ estado: "bloqueado" })).toContain("reload the page");
  });
  it("sin botón de encender dentro de otra persona, en enseñanza, con iOS viejo o sin soporte", () => {
    for (const estado of ["suplantando", "ensenanza", "ios-viejo", "sin-soporte"] as const) expect(pinta({ estado })).not.toContain("<button");
  });
  it("la tarjeta: un botón y una ✕", () => {
    const h = renderToStaticMarkup(createElement(VistaDeLaTarjeta, { a: a({ plataforma: "android" }), onCerrar() {} }));
    expect(h.match(/<button/g)).toHaveLength(2);
    expect(h).toContain("Get notifications on this phone");
  });
});

describe("el service worker", () => {
  const src = readFileSync("public/avisos-sw.js", "utf8");
  type Ventana = { url: string; frameType: string; focus: () => Promise<unknown>; navigate: (u: string) => Promise<unknown> };
  function arranca(ventanas: string[] = []) {
    const oye: Record<string, (e: unknown) => void> = {};
    const hecho: string[] = [];
    const show = vi.fn(async (_t: string, _o: { body: string; data: { url: string } }) => undefined);
    const abiertas: Ventana[] = ventanas.map((u) => ({ url: "https://ifloor.work" + u, frameType: "top-level",
      focus: async () => { hecho.push("focus " + u); }, navigate: async (r) => { hecho.push("navigate " + r); return {}; } }));
    const self = { addEventListener: (t: string, f: (e: unknown) => void) => { oye[t] = f; }, location: { origin: "https://ifloor.work" },
      registration: { showNotification: show }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => abiertas, openWindow: async (r: string) => { hecho.push("open " + r); } } };
    runInNewContext(src, { self, URL });
    const corre = async (tipo: string, e: object) => { let p: unknown; oye[tipo]({ ...e, waitUntil: (x: unknown) => { p = x; } }); await p; };
    const push = async (d: unknown) => { await corre("push", { data: d === undefined ? null : { json: () => { if (d === "roto") throw new Error(); return d; } } }); return show.mock.calls.at(-1)!; };
    const toca = async (url: unknown) => { await corre("notificationclick", { notification: { close() {}, data: { url } } }); return hecho; };
    return { oye, push, toca };
  }
  it("el worker y el manifiesto se sirven sin sesión y sin ninguna puerta de dispositivo", () => {
    for (const r of [SW_DE_AVISOS, "/manifest.webmanifest"]) expect(skipsSession(r)).toBe(true);
  });
  it("solo push y clic: ni fetch ni caché", () => {
    expect(Object.keys(arranca().oye).sort()).toEqual(["activate", "install", "notificationclick", "push"]);
    expect(src).not.toMatch(/caches\./);
  });
  it("siempre enseña algo, aunque llegue roto o vacío", async () => {
    for (const d of [undefined, "roto", null, 5, {}]) expect((await arranca().push(d))[0]).toBe("iFloor");
    expect((await arranca().push({ title: "T", body: "B", url: "/?order=1" }))[1]).toMatchObject({ body: "B", data: { url: "/?order=1" } });
  });
  it("solo abre pantallas de este sitio", async () => {
    for (const malo of ["https://evil.com/x", "//evil.com", "javascript:alert(1)", "/api/push/web", "/auth/signout", "", null]) {
      expect(await arranca().toca(malo)).toEqual(["open /"]);
    }
    expect(await arranca().toca("/home/personalizar")).toEqual(["open /home/personalizar"]);
  });
  it("enfoca la ventana que ya está ahí; reutiliza el menú; no pisa otra pantalla", async () => {
    expect(await arranca(["/home", "/?order=1"]).toca("/?order=1")).toEqual(["focus /?order=1"]);
    expect(await arranca(["/home"]).toca("/?order=1")).toEqual(["focus /home", "navigate /?order=1"]);
    expect(await arranca(["/orders/new"]).toca("/?order=1")).toEqual(["open /?order=1"]);
  });
});
