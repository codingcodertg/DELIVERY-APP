import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModoDeLaEntrada } from "@/lib/chat/entrada";
import { textoDelAviso } from "@/lib/chat/reglas";
import { escuchaToquesDeAvisos } from "@/lib/native-bridge";
import { PANTALLAS, pantallaDeTt } from "./pantallas";
import { creaToques, leeToque, rutaDeLaFila, type FilaDeLaCampana } from "./toque";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2), RUTA = `/home/chat?c=${C}&m=${M}`;
let cuantos = 0;
/** Como lo arma PushNotificationsPlugin.handleOnNewIntent: los datos del aviso y los extras de Google, en `data`. */
const toque = (data: unknown = { kind: "chat", c: C, m: M }, aviso: string | undefined = "0:" + ++cuantos) =>
  ({ actionId: "tap", notification: { id: aviso, data: data && typeof data === "object" ? { from: "1", collapse_key: "x", ...data } : data } });

/** La dirección que se abre sin leer nada más, o null. */
const rutaDelToque = (x: unknown) => { const t = leeToque(x); return t && "ruta" in t ? t.ruta : null; };

describe("qué dirección abre un toque", () => {
  it("la misma que en la web, con lo que el servidor ya manda", () => {
    const aviso = textoDelAviso({ conversacion_id: C, mensaje_id: M, tipo: "directo", nombre: null, privado: true, es: true });
    expect(rutaDelToque(toque(aviso.data))).toBe(aviso.url);
    expect(aviso.url).toBe(RUTA);
    expect(rutaDelToque(toque({ kind: "chat", c: C }))).toBe("/home/chat?c=" + C);
  });
  it.each([
    "https://malo.example", "//malo.example", "\\\\malo.example", "javascript:alert(1)", "/home/chat?c=" + C, "../" + C, C + "&v=hilos", C + "#x", C + "\n", " " + C, "", "1", null, 7, [C], { toString: () => C },
  ])("nada que no sea un id: %j", (malo) => {
    expect(rutaDelToque(toque({ kind: "chat", c: malo, m: M }))).toBeNull();
    expect(rutaDelToque(toque({ kind: "chat", c: C, m: malo }))).toBeNull();
  });
  it("una dirección que venga en el aviso no se mira", () => {
    expect(rutaDelToque(toque({ kind: "chat", c: C, m: M, url: "https://malo.example", ruta: "//malo.example" }))).toBe(RUTA);
    expect(rutaDelToque(toque({ kind: "chat", url: RUTA }))).toBeNull();
  });
  it("de la campana: su id, y la orden por si ya no está; sin id, la orden", () => {
    expect(leeToque(toque({ kind: "assign_request", delivery_id: "", aviso: M }))).toEqual({ tipo: "aviso", aviso: M, siNo: null });
    expect(leeToque(toque({ kind: "canceled", delivery_id: C, aviso: M }))).toEqual({ tipo: "aviso", aviso: M, siNo: "/?order=" + C });
    expect(leeToque(toque({ kind: "recogida", delivery_id: C }))).toEqual({ tipo: "ruta", ruta: "/?order=" + C });
    expect(leeToque(toque({ kind: "canceled", delivery_id: "x&y=1", aviso: "../" + M, link: "/leads" }))).toBeNull();
  });
  it("de Time Tracker: una pantalla de la lista, por su clave", () => {
    for (const [clave, ruta] of Object.entries(PANTALLAS)) {
      expect(pantallaDeTt(ruta)).toBe(clave);
      expect(rutaDelToque(toque({ kind: "mgr_late", pantalla: clave }))).toBe(ruta);
    }
    expect(pantallaDeTt("https://malo.example")).toBe("tt");
    for (const pantalla of ["/leads", "toString", "__proto__", "", 7]) expect(leeToque(toque({ kind: "mgr_late", pantalla }))).toBeNull();
  });
  it("la fila abre lo mismo que la campana, y nada de fuera ni de api o auth", () => {
    const fila = (link: string | null, delivery_id: string | null = null): FilaDeLaCampana => ({ kind: "canceled", delivery_id, link });
    expect(rutaDeLaFila(fila(RUTA))).toBe(RUTA);
    expect(rutaDeLaFila(fila(null, C))).toBe("/?order=" + C);
    expect(rutaDeLaFila({ ...fila(null), kind: "assign_request" })).toBe("/routes?solicitudes=1");
    for (const malo of [null, "/", "/api/x", "/auth/signout", "/x/%61pi/y"]) expect(rutaDeLaFila(fila(malo))).toBeNull();
    for (const malo of ["https://malo.example", "//malo.example", "/\\malo.example", "javascript:alert(1)"]) expect(rutaDeLaFila(fila(malo)) ?? "/").toMatch(/^\/(?!\/)/);
  });
  it("los viejos y los raros no abren nada", () => {
    for (const x of [toque({ kind: "chat", delivery_id: "" }), toque({ kind: "assigned", c: C, m: M }), toque({}), toque(null), toque("chat"), {}, null, undefined, "tap", { notification: null }]) expect(rutaDelToque(x)).toBeNull();
  });
});

type Oido = (x: unknown) => void;
/** Android: guarda el toque hasta que alguien escucha, y se lo da al primero, antes de que `addListener` devuelva. */
function android(envuelve: (h: unknown) => unknown = (h) => h) {
  const oidos: Oido[] = [], retenidos: unknown[] = [];
  const addListener = vi.fn((_: string, cb: Oido) => { oidos.push(cb); for (const x of retenidos.splice(0)) cb(x); return envuelve({ remove: async () => {} }); });
  vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { PushNotifications: { addListener } } } });
  return { addListener, toca: (x: unknown) => { if (oidos.length) for (const f of oidos) f(x); else retenidos.push(x); } };
}
const quieto = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe("un toque", () => {
  let modos: (ModoDeLaEntrada | null | Error)[], abiertas: string[], disco: Map<string, string>;
  let hayAlguien: boolean, filas: (FilaDeLaCampana | null | Error)[], leidas: string[];
  const pausa = vi.fn(async () => {});
  /** Una carga de la página. */
  const carga = () => creaToques({
    escucha: escuchaToquesDeAvisos, pausa,
    almacen: () => ({ getItem: (k) => disco.get(k) ?? null, setItem: (k, v) => void disco.set(k, v) }),
  });
  const pagina = () => ({
    dentro: async () => hayAlguien,
    lee: async (aviso: string) => { leidas.push(aviso); const f = filas.length > 1 ? filas.shift()! : filas[0]; if (f instanceof Error) throw f; return f; },
    modo: async () => { const m = modos.length > 1 ? modos.shift()! : modos[0]; if (m instanceof Error) throw m; return m; },
    abre: (r: string) => { abiertas.push(r); },
  });
  beforeEach(() => { hayAlguien = true; filas = [null]; leidas = []; modos = ["rapida"]; abiertas = []; disco = new Map(); pausa.mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([["el objeto tal cual", (h: unknown) => h], ["una promesa", (h: unknown) => Promise.resolve(h)]] as const)("abre la conversación si Android devuelve %s", async (_n, envuelve) => {
    const a = android(envuelve);
    carga().monta(pagina()); await quieto();
    expect(a.addListener.mock.calls.map((x) => x[0])).toEqual(["pushNotificationActionPerformed"]);
    a.toca(toque()); await quieto();
    expect(abiertas).toEqual([RUTA]);
  });
  it("con la app cerrada: el toque que la abrió espera a que la página escuche", async () => {
    const a = android();
    a.toca(toque());
    carga().monta(pagina()); await quieto();
    expect(abiertas).toEqual([RUTA]);
  });
  it("y si la pantalla se desmonta y se vuelve a montar en ese momento, no se pierde ni se repite", async () => {
    const a = android(), t = carga();
    a.toca(toque());
    t.monta(pagina())(); await quieto();
    expect(abiertas).toEqual([]);
    t.monta(pagina()); await quieto();
    expect(abiertas).toEqual([RUTA]);
  });
  it("escucha una sola vez aunque se monte muchas, y un toque abre una vez", async () => {
    const a = android(), t = carga();
    for (let i = 0; i < 4; i++) { t.monta(pagina())(); await quieto(); }
    t.monta(pagina());
    a.toca(toque()); await quieto();
    expect([a.addListener.mock.calls.length, abiertas]).toEqual([1, [RUTA]]);
  });
  it("Android repite el toque al recrear la app: no se vuelve a abrir, ni en otra carga", async () => {
    const x = toque();
    android().toca(x);
    let a = android(); a.toca(x); carga().monta(pagina()); await quieto();
    a = android(); a.toca(x); carga().monta(pagina()); await quieto();
    expect(abiertas).toEqual([RUTA]);
  });
  it("dos toques seguidos: manda el último, aunque no sea del chat", async () => {
    const a = android(); carga().monta(pagina()); await quieto();
    a.toca(toque()); a.toca(toque({ kind: "chat", c: id(9) })); await quieto();
    expect(abiertas).toEqual(["/home/chat?c=" + id(9)]);
    a.toca(toque()); a.toca(toque({ kind: "assigned" })); await quieto();
    expect(abiertas).toHaveLength(1);
  });
  it("un aviso de la campana: lo lee con la sesión y abre su pantalla, sin mirar el chat", async () => {
    modos = [null]; filas = [{ kind: "assign_request", delivery_id: null, link: RUTA }];
    const a = android(); a.toca(toque({ kind: "assign_request", delivery_id: "", aviso: M }));
    carga().monta(pagina()); await quieto();
    expect([leidas, abiertas]).toEqual([[M], [RUTA]]);
  });
  it("si no es suyo o ya no está, la orden que traía; sin orden, nada", async () => {
    const a = android(); carga().monta(pagina()); await quieto();
    a.toca(toque({ kind: "canceled", aviso: M })); await quieto();
    expect(abiertas).toEqual([]);
    a.toca(toque({ kind: "canceled", aviso: M, delivery_id: C })); await quieto();
    expect(abiertas).toEqual(["/?order=" + C]);
  });
  it("sin red al leerlo, lo reintenta; si no vuelve, al menos la orden", async () => {
    filas = [new Error("red"), { kind: "canceled", delivery_id: C, link: "/leads" }];
    const a = android(); carga().monta(pagina()); await quieto();
    a.toca(toque({ kind: "canceled", aviso: M, delivery_id: C })); await quieto(); await quieto();
    expect(abiertas).toEqual(["/leads"]);
    filas = [new Error("red")];
    a.toca(toque({ kind: "canceled", aviso: M, delivery_id: C })); await quieto(); await quieto();
    expect(abiertas).toEqual(["/leads", "/?order=" + C]);
  });
  it("sin sesión o dentro de otra cuenta no se lee ni se abre nada", async () => {
    hayAlguien = false;
    const a = android(); carga().monta(pagina()); await quieto();
    for (const d of [{ kind: "canceled", aviso: M, delivery_id: C }, { kind: "x", delivery_id: C }, { kind: "x", pantalla: "tt" }, { kind: "chat", c: C, m: M }]) { a.toca(toque(d)); await quieto(); }
    expect([leidas, abiertas]).toEqual([[], []]);
  });
  it.each([["sin sesión", null], ["sin el chat nuevo", "siempre"], ["dentro de otra cuenta", "cerrada"]] as const)("%s, la app queda donde estaba", async (_n, modo) => {
    modos = [modo];
    const a = android(); carga().monta(pagina()); a.toca(toque()); await quieto();
    expect([abiertas, pausa.mock.calls.length]).toEqual([[], 0]);
  });
  it("sin red al despertar vuelve a preguntar; si no vuelve, lo deja", async () => {
    modos = ["sin-saber", new Error("offline"), "ensayo"];
    const a = android(); carga().monta(pagina()); a.toca(toque()); await quieto();
    expect(abiertas).toEqual([RUTA]);
    modos = ["sin-saber"]; pausa.mockClear();
    a.toca(toque()); await quieto(); await quieto();
    expect([abiertas.length, pausa.mock.calls.length]).toEqual([1, 3]);
  });
  it("sin plugin, o si Android falla al escuchar, no se lanza nada; el siguiente montaje lo reintenta", async () => {
    const t = carga();
    vi.stubGlobal("window", {}); t.monta(pagina()); await quieto();
    for (const falla of [() => { throw new Error("no"); }, () => Promise.reject(new Error("no"))]) {
      vi.stubGlobal("window", { Capacitor: { Plugins: { PushNotifications: { addListener: falla } } } });
      t.monta(pagina()); await quieto();
    }
    const a = android(); t.monta(pagina()); await quieto(); a.toca(toque()); await quieto();
    expect(abiertas).toEqual([RUTA]);
  });
  it("sin almacén abre igual, y un fallo al abrir no sale de aquí", async () => {
    const a = android();
    const t = creaToques({ escucha: escuchaToquesDeAvisos, pausa, almacen: () => { throw new Error("bloqueado"); } });
    t.monta(pagina()); a.toca(toque()); await quieto();
    expect(abiertas).toEqual([RUTA]);
    t.monta({ ...pagina(), abre: () => { throw new Error("x"); } }); a.toca(toque()); await quieto();
  });
});

it("se monta una vez, en el layout raíz", () => {
  const con = (readdirSync("src", { recursive: true }) as string[]).map((f) => "src/" + f.replaceAll("\\", "/")).filter((f) => f.endsWith(".tsx") && readFileSync(f, "utf8").includes("<AbreDesdeAviso"));
  expect(con).toEqual(["src/app/layout.tsx"]);
}, 60_000);
