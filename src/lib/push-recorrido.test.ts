import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import https from "node:https";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";

// El recorrido entero de un aviso, del servidor a lo que lee el service worker: código de verdad (`empujaAviso`,
// `enviaAPersona`, `repartePush`, `sendToSub`, web-push y su cifrado) y, en vez de la red, un servicio de push de mentira
// en memoria puesto donde web-push llama a `https.request`. Nada sale de aquí: las claves se hacen al vuelo.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/fcm", () => ({ fcmConfigured: () => false, sendPush: async () => { throw new Error("aquí no hay app de Android"); } }));
vi.mock("@/lib/avisos-web/olvida", () => ({ cuentaApagada: async () => false }));

import { textoDelAviso } from "@/lib/chat/reglas";
import { barreAvisos, empujaAviso, enviaAPersona, TOPE_DEL_BARRIDO_MS } from "@/lib/push-de-avisos-servidor";
import { repartePush } from "@/lib/reparte-push";

const req = createRequire(import.meta.url);
/** El descifrado de la misma librería que usa web-push (no declara tipos). */
const ece = createRequire(req.resolve("web-push"))("http_ece") as { decrypt: (b: Buffer, p: { version: "aes128gcm"; privateKey: ReturnType<typeof createECDH>; authSecret: Buffer }) => Buffer };

interface Peticion { host: string; path: string; method: string; headers: Record<string, string | number>; cuerpo: Buffer }
type Contestacion = { estado: number; cuerpo?: string; tarda?: number } | { error: string } | "calla";
const recibido: Peticion[] = [];
let contesta: Contestacion = { estado: 201 };
/** Lo que contesta a UN aparato, si no es lo mismo que a los demás. */
const porRuta: Record<string, Contestacion> = {};

const espia = vi.spyOn(https, "request").mockImplementation(((o: { hostname: string; path: string; method: string; headers: Peticion["headers"] }, cb: (r: EventEmitter) => void) => {
  const p = new EventEmitter(), trozos: Buffer[] = [];
  return Object.assign(p, {
    write: (b: Buffer) => { trozos.push(Buffer.from(b)); return true; },
    destroy: (e?: Error) => { if (e) p.emit("error", e); return p; },
    end: () => {
      recibido.push({ host: o.hostname, path: o.path, method: o.method, headers: o.headers, cuerpo: Buffer.concat(trozos) });
      const c = porRuta[o.path] ?? contesta;
      if (c === "calla") return;
      const luego = "tarda" in c && c.tarda ? (f: () => void) => { setTimeout(f, c.tarda); } : queueMicrotask;
      luego(() => {
        if ("error" in c) { p.emit("error", Object.assign(new Error("red"), { code: c.error })); return; }
        const r = Object.assign(new EventEmitter(), { statusCode: c.estado, headers: {} });
        cb(r);
        r.emit("data", c.cuerpo ?? "");
        r.emit("end");
      });
    },
  });
}) as never);

const vapid = webpush.generateVAPIDKeys();
const RUTA = "/fcm/send/aparato-de-mentira";
/** Un navegador de mentira: sus claves privadas se quedan aquí, como en uno de verdad. */
function navegador() {
  const llave = createECDH("prime256v1"), secreto = randomBytes(16);
  llave.generateKeys();
  return {
    sub: { id: "s1", endpoint: "https://fcm.googleapis.com" + RUTA, p256dh: llave.getPublicKey("base64url"), auth: secreto.toString("base64url") },
    lee: (p: Peticion) => JSON.parse(ece.decrypt(p.cuerpo, { version: "aes128gcm", privateKey: llave, authSecret: secreto }).toString("utf8")) as Record<string, string>,
  };
}
/** La base justa: un aviso, el idioma de la persona y su único navegador. */
function base(sub: object, aviso: object | null = null, language = "es") {
  const de = (tabla: string) => {
    const q: Record<string, unknown> = {};
    for (const f of ["select", "eq", "is", "in", "gte", "update", "delete"]) q[f] = () => q;
    q.maybeSingle = async () => ({ data: tabla === "notifications" ? aviso : { language }, error: null });
    q.then = (ok: (r: unknown) => unknown) => ok({ data: tabla === "push_subscriptions" ? [sub] : [], error: null });
    return q;
  };
  return { from: de, schema: () => ({ from: de }) } as never;
}

const errores = vi.spyOn(console, "error").mockImplementation(() => undefined);
beforeEach(() => {
  recibido.length = 0; contesta = { estado: 201 }; errores.mockClear();
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", vapid.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", vapid.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("web-push llama a este servicio de mentira y no a la red", () => {
  expect((createRequire(req.resolve("web-push"))("https") as typeof https).request).toBe(espia);
});

describe("lo que sale hacia el servicio de push", () => {
  it("un POST cifrado, para el momento y firmado para ese servicio", async () => {
    const n = navegador();
    expect(await repartePush({ tokens: [], subs: [n.sub], msg: { title: "T", body: "B", url: "/home", tag: "t" } })).toEqual({ canal: "web", enviados: 1 });
    const [p] = recibido;
    expect([recibido.length, p.method, p.host, p.path]).toEqual([1, "POST", "fcm.googleapis.com", RUTA]);
    expect(p.headers).toMatchObject({ TTL: 86400, Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Length": p.cuerpo.length });
    expect(p.headers).not.toHaveProperty("Topic");
    expect(p.cuerpo.toString("latin1")).not.toContain("title");

    const [, jwt, k] = String(p.headers.Authorization).match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(k).toBe(vapid.publicKey);
    const [cabecera, datos, firma] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(datos, "base64url").toString()) as { aud: string; exp: number; sub: string };
    expect(claims).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://ifloor.work" });
    const faltan = claims.exp - Date.now() / 1000;
    expect(faltan).toBeGreaterThan(0);
    expect(faltan).toBeLessThanOrEqual(24 * 3600);
    const punto = Buffer.from(k, "base64url");
    const publica = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: punto.subarray(1, 33).toString("base64url"), y: punto.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(cabecera + "." + datos), { key: publica, dsaEncoding: "ieee-p1363" }, Buffer.from(firma, "base64url"))).toBe(true);
  });
  it("al service worker le llega {title, body, url, tag}, con el cuerpo recortado, y nada de lo de Android", async () => {
    const n = navegador();
    await repartePush({ tokens: [], subs: [n.sub], msg: { title: "T", body: "ñ".repeat(500), url: "/home", tag: "t", data: { kind: "x" } } });
    expect(n.lee(recibido[0])).toEqual({ title: "T", body: "ñ".repeat(179) + "…", url: "/home", tag: "t" });
  });
});

describe("lo que contesta el servicio de push", () => {
  it.each<[string, Contestacion, object, boolean, string | null]>([
    ["201", { estado: 201 }, { enviados: 1 }, false, null],
    ["410: ya no existe, se borra", { estado: 410 }, { enviados: 0 }, true, "410 (muerta: se borra)"],
    ["403 de otra clave VAPID: se borra", { estado: 403, cuerpo: '{"reason":"VapidPkHashMismatch"}' }, { enviados: 0 }, true, "403 (muerta: se borra)"],
    ["403 a secas: se queda", { estado: 403, cuerpo: '{"reason":"BadJwtToken"}' }, { enviados: 0 }, false, "403"],
    ["500: pasa", { estado: 500 }, { enviados: 0, temporales: 1 }, false, "500"],
    ["la red se corta: pasa", { error: "ECONNRESET" }, { enviados: 0, temporales: 1 }, false, "red"],
  ])("%s", async (_n, c, sale, borra, linea) => {
    contesta = c;
    const borraSub = vi.fn(async () => undefined);
    expect(await repartePush({ tokens: [], subs: [navegador().sub], msg: { title: "T", body: "B" }, borraSub })).toEqual({ canal: "web", ...sale });
    expect(borraSub.mock.calls).toEqual(borra ? [["s1"]] : []);
    expect(errores.mock.calls).toEqual(linea ? [["[web-push] fcm.googleapis.com " + linea]] : []);
  });
  it("429: ni se borra ni se insiste", async () => {
    contesta = { estado: 429 };
    expect(await repartePush({ tokens: [], subs: [navegador().sub], msg: { title: "T", body: "B" } })).toEqual({ canal: "web", enviados: 0 });
    expect(errores.mock.calls).toEqual([["[web-push] fcm.googleapis.com 429"]]);
  });
  it("no contesta: se deja a los 5 s, y es dudoso: pudo llegar, no se reintenta", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    contesta = "calla";
    let listo = false;
    const p = repartePush({ tokens: [], subs: [navegador().sub], msg: { title: "T", body: "B" } }).finally(() => { listo = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect([recibido.length, listo]).toEqual([1, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ canal: "web", enviados: 0, dudosos: 1 });
    expect(errores.mock.calls).toEqual([["[web-push] fcm.googleapis.com timeout"]]);
  });
});

describe("el barrido con un servicio de push que falla delante", () => {
  /** Una cola de avisos, cada uno de una persona con un navegador (`/a0`, `/a1`…), con sus reclamos. */
  function cola(cuantos: number) {
    const creado = new Date().toISOString();
    const filas = Array.from({ length: cuantos }, (_, i) => ({ id: "n" + i, user_id: "a" + i, message: "x", message_es: null, kind: "canceled", delivery_id: null, created_at: creado, created_by: null, link: null, pushed_at: null as string | null }));
    const de = (tabla: string) => {
      let cambio: { pushed_at: string | null } | null = null, cual = "", desde = "";
      const q: Record<string, unknown> = {};
      for (const f of ["select", "is", "in", "order", "limit"]) q[f] = () => q;
      q.eq = (_c: string, v: string) => { cual = v; return q; };
      q.gte = (_c: string, v: string) => { desde = v; return q; };
      q.update = (v: { pushed_at: string | null }) => { cambio = v; return q; };
      q.maybeSingle = async () => {
        if (tabla !== "notifications") return { data: { language: "en" }, error: null };
        const f = filas.find((x) => x.id === cual && !x.pushed_at && x.created_at >= desde);
        if (f) f.pushed_at = cambio!.pushed_at;
        return { data: f ? { ...f } : null, error: null };
      };
      q.then = (ok: (r: unknown) => unknown) => {
        if (tabla === "push_subscriptions") return ok({ data: [{ ...navegador().sub, endpoint: "https://fcm.googleapis.com/" + cual }], error: null });
        if (tabla !== "notifications") return ok({ data: [], error: null });
        if (cambio) { filas.find((x) => x.id === cual)!.pushed_at = cambio.pushed_at; return ok({ data: null, error: null }); }
        return ok({ data: filas.filter((x) => !x.pushed_at && x.created_at >= desde).map((x) => ({ id: x.id })), error: null });
      };
      return q;
    };
    return { b: { from: de, schema: () => ({ from: de }) } as never, filas };
  }
  const rutas = () => recibido.map((p) => p.path);
  const sanos = Array.from({ length: 10 }, (_, i) => "/a" + (20 + i));
  afterEach(() => { for (const k of Object.keys(porRuta)) delete porRuta[k]; });

  /** Un barrido con reloj falso; devuelve lo que contestó y cuánto tardó. */
  const barre = async (b: never) => {
    const empezo = Date.now();
    let tardo = -1;
    const p = barreAvisos(b).finally(() => { tardo = Date.now() - empezo; });
    await vi.advanceTimersByTimeAsync(60_000);
    return { ...(await p), tardo };
  };

  it("20 que agotan el tiempo no dejan sin salir a los 10 sanos de detrás, y ninguno se intenta dos veces", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    for (let i = 0; i < 20; i++) porRuta["/a" + i] = "calla";
    const { b, filas } = cola(30);
    // A los 45 s no se toma otro: nueve de 5 s, y el resto sigue sin reclamar.
    expect(await barre(b)).toEqual({ revisados: 9, enviados: 0, quedan: 21, tardo: TOPE_DEL_BARRIDO_MS });
    expect(filas.filter((f) => !f.pushed_at)).toHaveLength(21);
    expect(await barre(b)).toMatchObject({ revisados: 9, enviados: 0, quedan: 12 });
    expect(await barre(b)).toMatchObject({ revisados: 12, enviados: 10, quedan: 0 });
    expect(rutas().slice(-10)).toEqual(sanos);
    expect(new Set(rutas()).size).toBe(30);
    expect(recibido).toHaveLength(30);
  });
  it("20 que dan 503 a los 3 s no se sueltan, y los 10 sanos de detrás salen", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    for (let i = 0; i < 20; i++) porRuta["/a" + i] = { estado: 503, tarda: 3000 };
    const { b, filas } = cola(30);
    expect(await barre(b)).toMatchObject({ revisados: 15, enviados: 0, quedan: 15 });
    expect(await barre(b)).toMatchObject({ revisados: 15, enviados: 10, quedan: 0 });
    expect(filas.filter((f) => !f.pushed_at)).toEqual([]);
    expect(rutas().slice(-10)).toEqual(sanos);
    expect(recibido).toHaveLength(30);
  });
  it("20 que fallan rápido (503) se sueltan, y los sanos salen en ese mismo barrido y una sola vez", async () => {
    for (let i = 0; i < 20; i++) porRuta["/a" + i] = { estado: 503 };
    const { b, filas } = cola(30);
    expect(await barreAvisos(b)).toEqual({ revisados: 30, enviados: 10, quedan: 0 });
    expect(filas.filter((f) => !f.pushed_at)).toHaveLength(20);
    expect(await barreAvisos(b)).toEqual({ revisados: 20, enviados: 0, quedan: 0 });
    expect(rutas().filter((r) => sanos.includes(r))).toEqual(sanos);
  });
});

describe("un aviso de la campana y uno del chat, enteros", () => {
  const salida: Record<string, Record<string, string>> = {};
  // Con RECORRIDO_PUSH_SALIDA=<fichero> deja lo descifrado, para probar el service worker con lo mismo que manda el servidor.
  afterAll(() => {
    const f = process.env.RECORRIDO_PUSH_SALIDA;
    if (f) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(salida, null, 2) + "\n"); }
  });
  it("campana", async () => {
    const n = navegador(), id = "00000000-0000-0000-0000-0000000000b1", orden = "00000000-0000-0000-0000-0000000000d1";
    const aviso = { id, user_id: "u1", message: "Your order #12 was canceled", message_es: null, kind: "canceled", delivery_id: orden, created_at: new Date().toISOString(), created_by: null, link: null };
    expect(await empujaAviso(base(n.sub, aviso), id, Date.now(), null)).toEqual({ canal: "web", enviados: 1 });
    salida.campana = n.lee(recibido[0]);
    expect(salida.campana).toEqual({ title: "RTG Hub · Aviso", body: "Tu orden #12 fue anulada", url: "/?order=" + orden, tag: "aviso-" + id, para: "u1" });
  });
  it("chat", async () => {
    const n = navegador(), c = "00000000-0000-0000-0000-0000000000c1", m = "00000000-0000-0000-0000-0000000000e1";
    const r = await enviaAPersona(base(n.sub), "u1", textoDelAviso({ conversacion_id: c, mensaje_id: m, tipo: "canal", nombre: "ventas", privado: false, es: true }));
    expect(r).toEqual({ canal: "web", enviados: 1 });
    salida.chat = n.lee(recibido[0]);
    expect(salida.chat).toEqual({ title: "#ventas", body: "Mensaje nuevo", url: `/home/chat?c=${c}&m=${m}`, tag: "chat:" + c, para: "u1" });
  });
});
