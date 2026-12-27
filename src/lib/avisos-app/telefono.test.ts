import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VistaDeLaApp } from "@/components/avisos-web/AvisosEnLaApp";
import { CANAL_DE_AVISOS, permisoDeAvisos, registerForPush } from "@/lib/native-bridge";
import { avisoDelante } from "./delante";
import { estadoEnLaApp } from "./estado";
import { creaRegistro } from "./registro";

vi.mock("@/lib/prefs", () => ({ usePrefs: () => ({ t: (_en: string, es: string) => es, lang: "es" }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
afterEach(() => { vi.unstubAllGlobals(); });
const plugin = (p: Record<string, unknown>) => vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { PushNotifications: p } } });

describe("el canal de Android", () => {
  const base = () => ({ hecho: [] as string[] });
  const con = (h: { hecho: string[] }, permiso: string, crea?: () => Promise<void>) => ({
    checkPermissions: async () => ({ receive: permiso }), requestPermissions: async () => ({ receive: permiso }),
    register: async () => { h.hecho.push("register"); }, addListener: () => ({ remove() {} }),
    createChannel: vi.fn(async () => { h.hecho.push("canal"); await crea?.(); }),
  });
  it("se crea antes de registrar, con el nombre que manda el servidor y para que suene y asome", async () => {
    const h = base(), p = con(h, "granted"); plugin(p);
    expect(await registerForPush(() => {}, false)).toBe(true);
    expect(h.hecho).toEqual(["canal", "register"]);
    expect(p.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: CANAL_DE_AVISOS, importance: 4 }));
    expect(readFileSync("src/lib/fcm.ts", "utf8")).toContain(`channel_id: "${CANAL_DE_AVISOS}"`);
  });
  it("sin permiso no se crea; sin canales (Android 7, o una APK sin la función) se registra igual", async () => {
    const h = base(); plugin(con(h, "denied"));
    expect(await registerForPush(() => {}, false)).toBe(false);
    expect(h.hecho).toEqual([]);
    plugin(con(h, "granted", async () => { throw new Error("unavailable"); }));
    expect(await registerForPush(() => {}, false)).toBe(true);
    plugin({ ...con(h, "granted"), createChannel: undefined });
    expect(await registerForPush(() => {}, false)).toBe(true);
  });
});

describe("cómo está el teléfono", () => {
  const con = (receive: string, importance?: number) => plugin({ checkPermissions: async () => ({ receive }), listChannels: async () => ({ channels: importance === undefined ? [] : [{ id: CANAL_DE_AVISOS, importance }] }) });
  it.each([
    ["granted", 4, "listos"], ["granted", 3, "listos"], ["granted", undefined, "listos"], ["granted", 2, "callados"], ["granted", 0, "bloqueados"],
    ["denied", 4, "bloqueados"], ["prompt", undefined, "pedir"], ["prompt-with-rationale", undefined, "pedir"],
  ])("permiso %s y canal %s: %s", async (permiso, canal, espera) => {
    con(permiso, canal);
    expect(estadoEnLaApp(await permisoDeAvisos())).toBe(espera);
  });
  it("sin plugin, o si falla, no se sabe; sin poder leer los canales, vale el permiso", async () => {
    vi.stubGlobal("window", {});
    expect(estadoEnLaApp(await permisoDeAvisos())).toBe("sin-app");
    plugin({ checkPermissions: async () => { throw new Error("x"); } });
    expect(await permisoDeAvisos()).toBeNull();
    plugin({ checkPermissions: async () => ({ receive: "granted" }), listChannels: async () => { throw new Error("unavailable"); } });
    expect(await permisoDeAvisos()).toEqual({ permiso: "si", canal: null });
  });
});

describe("la tarjeta de Personalizar", () => {
  const pinta = (o: Partial<Parameters<typeof VistaDeLaApp>[0]>) => renderToStaticMarkup(createElement(VistaDeLaApp, { estado: "listos", ahorro: false, ocupado: false, prueba: null, onPermitir() {}, onProbar() {}, onAjustes() {}, onAhorro() {}, ...o }));
  it("bloqueadas: lo dice claro, con el botón a los ajustes y sin prueba", () => {
    const h = pinta({ estado: "bloqueados" });
    expect(h).toContain("Android tiene bloqueadas las notificaciones");
    expect(h).toContain("Abrir ajustes del teléfono");
    expect(h).not.toContain("Mándame una prueba");
  });
  it("permitidas: la prueba; con ahorro de batería, además su botón", () => {
    expect(pinta({})).toContain("Mándame una prueba");
    expect(pinta({})).not.toContain("ahorro de batería");
    expect(pinta({ ahorro: true })).toContain("Dejarla en segundo plano");
    expect(pinta({ ocupado: true })).toContain("Sal de la app ahora");
  });
});

describe("la prueba", () => {
  const pagina = (o: { registra?: boolean; ok?: boolean }) => {
    const pedidos: string[] = [];
    const r = creaRegistro({
      registra: async (cb) => { if (o.registra === false) return false; setTimeout(() => cb("tok"), 0); return true; },
      quien: async () => "ana", puede: async () => true, pausa: () => new Promise((ok) => setTimeout(ok, 0)),
      fetch: (async (u: string, i: RequestInit) => { pedidos.push(u + " " + i.body); return { ok: !(o.ok === false && String(i.body).includes("prueba")) }; }) as unknown as typeof fetch,
      almacen: () => ({ getItem: () => null, setItem() {}, removeItem() {} }),
    });
    return { r, pedidos };
  };
  it("va solo a este teléfono, después de registrarlo", async () => {
    const { r, pedidos } = pagina({});
    expect(await r.prueba()).toBe("enviada");
    expect(pedidos).toEqual(['/api/push/app {"token":"tok"}', '/api/push/app {"token":"tok","prueba":true}']);
  });
  it("sin registro o si no sale, lo dice", async () => {
    expect(await pagina({ registra: false }).r.prueba()).toBe("sin-registro");
    expect(await pagina({ ok: false }).r.prueba()).toBe("fallo");
  });
});

describe("un aviso con la app delante", () => {
  const C = "00000000-0000-4000-8000-000000000001", en = (r: string) => { const u = new URL(r, "https://x"); return { pathname: u.pathname, search: u.search }; };
  const chat = { title: "#ventas", body: "Mensaje nuevo", data: { kind: "chat", c: C } };
  it("se enseña con su texto, y se puede abrir si lleva a alguna parte", () => {
    expect(avisoDelante(chat, en("/home"))).toMatchObject({ titulo: "#ventas", cuerpo: "Mensaje nuevo", abre: true });
    expect(avisoDelante({ title: "iFloor", body: "Listo", data: {} }, en("/home"))).toMatchObject({ abre: false });
    expect(avisoDelante(chat, en("/home/chat?c=" + C.replace("1", "2")))).not.toBeNull();
  });
  it("no se enseña el de la conversación que se está viendo, ni uno vacío o raro", () => {
    expect(avisoDelante(chat, en("/home/chat?c=" + C))).toBeNull();
    for (const x of [null, undefined, "x", {}, { title: 5 }]) expect(avisoDelante(x, en("/home"))).toBeNull();
  });
});
