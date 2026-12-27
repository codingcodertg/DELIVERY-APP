import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModoDeLaEntrada } from "@/lib/chat/entrada";
import { textoDelAviso } from "@/lib/chat/reglas";
import { escuchaToquesDeAvisos } from "@/lib/native-bridge";
import { creaToques, rutaDelToque } from "./toque";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2), RUTA = `/home/chat?c=${C}&m=${M}`;
let cuantos = 0;
/** Como lo arma PushNotificationsPlugin.handleOnNewIntent: los datos del aviso y los extras de Google, en `data`. */
const toque = (data: unknown = { kind: "chat", c: C, m: M }, aviso: string | undefined = "0:" + ++cuantos) =>
  ({ actionId: "tap", notification: { id: aviso, data: data && typeof data === "object" ? { from: "1", collapse_key: "x", ...data } : data } });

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
  it("los avisos de otras cosas, los viejos y los raros no abren nada", () => {
    for (const x of [toque({ kind: "assigned", delivery_id: C }), toque({ kind: "chat", delivery_id: "" }), toque({ kind: "assigned", c: C, m: M }), toque({}), toque(null), toque("chat"), {}, null, undefined, "tap", { notification: null }]) expect(rutaDelToque(x)).toBeNull();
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
  const pausa = vi.fn(async () => {});
  /** Una carga de la página. */
  const carga = () => creaToques({
    escucha: escuchaToquesDeAvisos, pausa,
    almacen: () => ({ getItem: (k) => disco.get(k) ?? null, setItem: (k, v) => void disco.set(k, v) }),
  });
  const pagina = () => ({
    modo: async () => { const m = modos.length > 1 ? modos.shift()! : modos[0]; if (m instanceof Error) throw m; return m; },
    abre: (r: string) => { abiertas.push(r); },
  });
  beforeEach(() => { modos = ["rapida"]; abiertas = []; disco = new Map(); pausa.mockClear(); });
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
