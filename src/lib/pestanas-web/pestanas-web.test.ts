import { describe, expect, it, vi } from "vitest";
import {
  CLAVE_AQUI, CLAVE_ENCENDIDAS, CLAVE_VIVO, LIMITE, SIN_PESTANA, activar, alAbrir, cerrar, esPaginaNuestra, mover, nombreDePestana,
  paraGuardar, puertaDelMarco, queHaceElEnlace, sacaDelMarco,
} from "./estado";
import { EQUIPO_DE_PESTANAS, GUION_DE_PESTANAS, MARCAS_DE_RECARGA, equipoConPestanas } from "./guion";
import { SOFT_RELOAD_KEY } from "@/lib/app-update";
import { ACCION_VISTA_KEY, RECARGA_DE_VERSION_KEY } from "@/lib/fallas/cliente";
import { STALE_CHUNK_RELOAD_KEY } from "@/lib/stale-chunk";
import { ENTRE_VUELTAS_MS, comoEnLaFila, encendidasEnLaFila, guardaPestanas, leePestanas, vuelveDeLaPausa } from "./preferencia";
import { esPestana, estaEnUnMarco, ventanaDeArriba } from "@/lib/mobile-preview";
import { isPublicPath } from "@/lib/route-guard";
import type { ClienteDePrefs } from "@/lib/user-prefs";

const O = "https://hub.test";
const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0 Safari/537.36";
const urls = (e: { pestanas: { url: string }[] }) => e.pestanas.map((p) => p.url.slice(O.length));
const almacen = (x: Record<string, string> = {}) => ({
  datos: x,
  getItem: (k: string) => x[k] ?? null, setItem: (k: string, v: string) => { x[k] = v; }, removeItem: (k: string) => { delete x[k]; },
}) as unknown as Storage & { datos: Record<string, string> };

describe("las pestañas al abrir", () => {
  const guardado = { urls: [O + "/home", O + "/routes", O + "/leads"], activa: 1 };
  it("sin nada guardado, la principal en el inicio; con otra dirección, además su pestaña", () => {
    expect(urls(alAbrir(null, "/home", O))).toEqual(["/home"]);
    const e = alAbrir(null, "/customers", O);
    expect(urls(e)).toEqual(["/home", "/customers"]);
    expect(e.pestanas[1].id).toBe(e.activa);
  });
  it("abrir la app recupera las de antes, delante la que estaba, y las demás sin cargar", () => {
    const e = alAbrir(guardado, "/home", O);
    expect(urls(e)).toEqual(["/home", "/routes", "/leads"]);
    // /home era una de ellas: es a la que se entra.
    expect(e.activa).toBe(e.pestanas[0].id);
    const sin = alAbrir({ urls: [O + "/", O + "/routes"], activa: 1 }, "/home", O);
    expect(urls(sin)).toEqual(["/", "/routes"]);
    expect(sin.pestanas.find((p) => p.id === sin.activa)).toMatchObject({ url: O + "/routes", dormida: false });
  });
  it("recargar vuelve a la misma pestaña; un enlace nuevo, a una suya; con seis, a la de delante", () => {
    const e = alAbrir(guardado, "/leads", O);
    expect(e.pestanas.map((p) => p.dormida)).toEqual([false, true, false]);
    expect(e.activa).toBe(e.pestanas[2].id);
    expect(urls(alAbrir(guardado, "/customers", O))).toHaveLength(4);
    const seis = { urls: ["/home", "/a", "/b", "/c", "/d", "/e"].map((x) => O + x), activa: 2 };
    expect(urls(alAbrir(seis, "/customers", O))).toEqual(["/home", "/a", "/customers", "/c", "/d", "/e"]);
  });
  it("lo guardado no se cree: ni otros sitios, ni el login, ni el propio marco", () => {
    const e = alAbrir({ urls: ["https://otro.test/x", O + "/login", O + "/pestanas?ir=/", "javascript:alert(1)", O + "/api/x", O + "/leads"], activa: 9 }, "/home", O);
    expect(urls(e)).toEqual(["/home", "/leads"]);
    expect(LIMITE).toBe(6);
  });
  it("ida y vuelta: mover, cerrar y guardar, con las reglas de la app de Windows", () => {
    let e = alAbrir(guardado, "/leads", O);
    e = mover(e, e.activa, 1);
    expect(urls(e)).toEqual(["/home", "/leads", "/routes"]);
    expect(cerrar(e, e.pestanas[0].id)).toBe(e);
    e = cerrar(e, e.activa);
    expect(paraGuardar(e)).toEqual({ urls: [O + "/home", O + "/routes"], activa: 1 });
    expect(activar(e, 99)).toBe(e);
  });
});

describe("nombres", () => {
  it.each([
    ["/home", "Inicio", "Home"], ["/", "Entregas", "Deliveries"],
    ["/routes", "Gestor de Rutas", "Routes Manager"],
    ["/home/users", "Usuarios", "Users"],
  ])("%s", (ruta, es, en) => { expect([nombreDePestana(O + ruta, "es"), nombreDePestana(O + ruta, "en")]).toEqual([es, en]); });
  it("la portada de una app se llama como la app; sus pantallas, pantalla y app; y nunca queda vacío", () => {
    expect(nombreDePestana(O + "/customers", "es")).not.toContain("·");
    expect(nombreDePestana(O + "/recruiting/calendar", "es")).toMatch(/^Calendario · /);
    for (const r of ["/no-existe", "/erp/product/9", "/customers?solicitudes=1"]) expect(nombreDePestana(O + r, "es").length).toBeGreaterThan(2);
  });
});

describe("enlaces dentro de una pestaña", () => {
  const clic = (x: Partial<Parameters<typeof queHaceElEnlace>[0]>) => queHaceElEnlace({ href: O + "/routes", origen: O, target: "", descarga: false, boton: 0, ctrl: false, shift: false, alt: false, ...x });
  it("los nuestros que piden otra pestaña se abren en el marco; los normales, como siempre", () => {
    expect([clic({}), clic({ target: "_blank" }), clic({ ctrl: true }), clic({ boton: 1 })]).toEqual(["nada", "pestana", "fondo", "fondo"]);
    expect([clic({ shift: true, target: "_blank" }), clic({ descarga: true, target: "_blank" }), clic({ boton: 2 })]).toEqual(["nada", "nada", "nada"]);
  });
  it("los de fuera nunca se cargan dentro de la pestaña; ficheros, teléfonos y páginas públicas, como siempre", () => {
    expect([clic({ href: "https://maps.google.com/x" }), clic({ href: O + "/api/outlook/connect" })]).toEqual(["navegador", "navegador"]);
    expect([clic({ href: "https://maps.google.com/x", target: "_blank" }), clic({ href: O + "/api/x/export" }), clic({ href: O + "/hoja.pdf", target: "_blank" }), clic({ href: "tel:1" }), clic({ href: O + "/track/abc", target: "_blank" })])
      .toEqual(["nada", "nada", "nada", "nada", "nada"]);
  });
});

describe("quién y dónde", () => {
  it("solo el admin de verdad con el interruptor puesto; si no se pudo leer, sin marco", () => {
    expect(puertaDelMarco({ rol: "admin", suplantando: false, encendidas: true })).toBe("marco");
    expect(puertaDelMarco({ rol: "admin", suplantando: false, encendidas: false })).toBe("apagado");
    for (const x of [{ rol: "sales", suplantando: false, encendidas: true }, { rol: "admin", suplantando: true, encendidas: true }, { rol: "admin", suplantando: false, encendidas: null }, { rol: null, suplantando: false, encendidas: true }]) expect(puertaDelMarco(x)).toBe("pausa");
  });
  it("lo que cierra la sesión o bloquea saca del marco; el marco exige sesión", () => {
    for (const r of ["/login", "/device-blocked", "/web-blocked", "/no-access", "/change-password"]) expect(sacaDelMarco(r)).toBe(true);
    for (const r of ["/", "/home", "/loginx", "/track"]) expect(sacaDelMarco(r)).toBe(false);
    expect(isPublicPath("/pestanas")).toBe(false);
    expect(esPaginaNuestra(O + "/track", O)).toBe(true);
    expect(esPaginaNuestra(O + "/track/9", O)).toBe(false);
  });
  it("una pestaña no es la vista móvil; la vista móvil dentro de una pestaña sí, y su «arriba» es la pestaña", () => {
    const top = {} as Record<string, unknown>; Object.assign(top, { self: top, top, parent: top });
    const marco = (atributos: string[], parent: unknown) => { const w = {} as Record<string, unknown>; return Object.assign(w, { self: w, top, parent, frameElement: { hasAttribute: (a: string) => atributos.includes(a) } }); };
    const pestana = marco(["data-pestana-web"], top), telefono = marco([], pestana), telefonoSolo = marco([], top);
    expect([esPestana(top), esPestana(pestana), esPestana(telefono)]).toEqual([false, true, false]);
    expect([pestana, telefono, telefonoSolo].map((w) => estaEnUnMarco(w as never))).toEqual([false, true, true]);
    expect(ventanaDeArriba(telefono as never)).toBe(pestana);
    expect(ventanaDeArriba(pestana as never)).toBe(pestana);
    expect(ventanaDeArriba(telefonoSolo as never)).toBe(top);
  });
});

describe("el guion del <head>", () => {
  const equipos: [string, boolean, boolean][] = [
    [PC, true, true], [PC, false, false], [PC + " RTGHub/1.7.7", true, false], [PC + " RDZHub/1", true, false],
    ["Mozilla/5.0 (Linux; Android 14) RDZDeliveries/20", true, false], ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile/15E", true, false],
  ];
  it.each(equipos)("%s ancho=%s → %s, igual en el texto y en la función", (userAgent, ancho, sale) => {
    const w = { navigator: { userAgent }, matchMedia: () => ({ matches: ancho }) };
    expect(equipoConPestanas(w)).toBe(sale);
    expect((new Function("w", `return (${EQUIPO_DE_PESTANAS})(w)`))(w)).toBe(sale);
  });
  const corre = (o: { encendidas?: string; camino?: string; vivo?: number; aqui?: boolean; opener?: unknown; enMarco?: boolean } = {}) => {
    const replace = vi.fn();
    const local = almacen({ ...(o.encendidas ? { [CLAVE_ENCENDIDAS]: o.encendidas } : {}), ...(o.vivo ? { [CLAVE_VIVO]: String(o.vivo) } : {}) });
    const window: Record<string, unknown> = { navigator: { userAgent: PC }, matchMedia: () => ({ matches: true }), opener: o.opener ?? null, frameElement: null };
    window.self = window; window.top = o.enMarco ? {} : window;
    const u = new URL(O + (o.camino ?? "/routes?d=1"));
    new Function("window", "document", "location", "localStorage", "sessionStorage", GUION_DE_PESTANAS)(
      window, {}, { pathname: u.pathname, search: u.search, hash: u.hash, replace }, local, almacen(o.aqui ? { [CLAVE_AQUI]: "1" } : {}));
    return replace.mock.calls[0]?.[0] ?? null;
  };
  it("apagado, en pausa, dentro de un marco o abierta por otra página: nada", () => {
    expect([corre(), corre({ encendidas: "pausa" }), corre({ encendidas: "1", enMarco: true }), corre({ encendidas: "1", opener: {} })]).toEqual([null, null, null, null]);
  });
  it("encendido: al marco, con su dirección entera; nunca desde el login, lo público, los datos ni el propio marco", () => {
    expect(corre({ encendidas: "1" })).toBe("/pestanas?ir=" + encodeURIComponent("/routes?d=1"));
    for (const camino of ["/login?next=/", "/pestanas?ir=/", "/tarjeta/x", "/track/9", "/api/x", "/timetracker/api/x"]) expect(corre({ encendidas: "1", camino })).toBeNull();
    expect(new RegExp(SIN_PESTANA).test("/track")).toBe(false);
  });
  it("las marcas «ya me recargué» son de cada pestaña", () => {
    for (const k of [SOFT_RELOAD_KEY, STALE_CHUNK_RELOAD_KEY, RECARGA_DE_VERSION_KEY, ACCION_VISTA_KEY]) expect(new RegExp(MARCAS_DE_RECARGA).test(k), k).toBe(true);
    expect(new RegExp(MARCAS_DE_RECARGA).test(CLAVE_AQUI)).toBe(false);
  });
  it("con otro marco vivo, una ventana nueva se abre normal; la del propio marco, no; uno muerto no estorba", () => {
    const ya = Date.now();
    expect(corre({ encendidas: "1", vivo: ya })).toBeNull();
    expect(corre({ encendidas: "1", vivo: ya, aqui: true })).not.toBeNull();
    expect(corre({ encendidas: "1", vivo: ya - 4 * 60_000 })).not.toBeNull();
  });
});

describe("el interruptor, por persona", () => {
  const base = (value: unknown, error: unknown = null) => {
    const upsert = vi.fn((_fila: { value: Record<string, unknown> }, _o: unknown) => ({ select: async () => ({ data: [{ user_id: "u" }], error: null }) }));
    return { upsert, cliente: { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: value === null ? null : { value }, error }) }) }) }), upsert }) } as unknown as ClienteDePrefs };
  };
  it("lee, y al guardar conserva el orden de las apps y la de entrada", async () => {
    expect(await leePestanas(base({ pestanas: true }).cliente, "u")).toBe(true);
    expect(await leePestanas(base(null).cliente, "u")).toBe(false);
    expect(await leePestanas(base(null, { message: "x" }).cliente, "u")).toBeNull();
    expect([encendidasEnLaFila({ pestanas: "true" }), encendidasEnLaFila(null)]).toEqual([false, false]);
    const b = base({ modules: ["a"], entrada: "leads" });
    expect(await guardaPestanas(b.cliente, "u", true)).toBe(true);
    expect(b.upsert.mock.calls[0][0].value).toEqual({ modules: ["a"], entrada: "leads", pestanas: true });
    const c = base({ modules: ["a"], pestanas: true });
    await guardaPestanas(c.cliente, "u", false);
    expect(c.upsert.mock.calls[0][0].value).toEqual({ modules: ["a"] });
    expect(await guardaPestanas(base(null, { message: "x" }).cliente, "u", true)).toBe(false);
  });
  it("de vuelta en la cuenta propia se regresa, sin nada a medias; si no se llegó al marco, no se insiste en diez minutos", () => {
    const p = { local: almacen({ [CLAVE_ENCENDIDAS]: "pausa" }), sesion: almacen(), ahora: 1e12, libre: true, recarga: vi.fn() };
    expect(vuelveDeLaPausa({ ...p, libre: false })).toBe(false);
    expect(vuelveDeLaPausa(p)).toBe(true);
    expect(p.local.datos[CLAVE_ENCENDIDAS]).toBe("1");
    p.local.datos[CLAVE_ENCENDIDAS] = "pausa";
    expect(vuelveDeLaPausa({ ...p, ahora: 1e12 + ENTRE_VUELTAS_MS - 1 })).toBe(false);
    expect(p.recarga).toHaveBeenCalledTimes(1);
  });
  it("en un navegador nuevo se encienden solas; apagadas en la base, se apagan aquí", () => {
    const p = { local: almacen(), sesion: almacen(), ahora: 1e12, libre: true, recarga: vi.fn() };
    expect(comoEnLaFila({ ...p, fila: { pestanas: true } })).toBe(true);
    expect(comoEnLaFila({ ...p, fila: { pestanas: true } })).toBe(false);
    expect(comoEnLaFila({ ...p, fila: null })).toBe(false);
    expect(p.local.datos[CLAVE_ENCENDIDAS]).toBeUndefined();
    expect(p.recarga).toHaveBeenCalledTimes(1);
  });
});
