import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Las rutas de archivos con la base y el almacén de mentira. La revisión de los bytes es la de verdad.
type Res = { data: unknown; error: { code?: string; status?: number; statusCode?: string } | null };
const g = vi.hoisted(() => ({
  sesion: true, token: "", libre: true, limites: [] as string[], hechos: [] as unknown[][], rpc: {} as Record<string, unknown>,
  fila: null as unknown, objeto: null as unknown, falla: null as unknown, sinLlave: false, noBorra: false,
}));
const YO = "00000000-0000-0000-0000-0000000000a0", ANA = "00000000-0000-0000-0000-0000000000a1";
const C = "00000000-0000-0000-0000-0000000000c1", RUTA = C + "/00000000-0000-0000-0000-0000000000f1.png";

function cliente(quien: "sesion" | "llave") {
  const r = (hecho: unknown[], bien: unknown): Res => { g.hechos.push([quien, ...hecho]); return g.falla && hecho[0] !== "tabla" && hecho[0] !== "rpc" ? { data: null, error: g.falla as Res["error"] } : { data: bien, error: null }; };
  return {
    auth: { getSession: async () => ({ data: { session: { access_token: g.token } } }) },
    rpc: async (fn: string, args: unknown) => { g.hechos.push([quien, "rpc", fn, args]); const x = g.rpc[fn]; return (x as Res | undefined)?.error ? x : { data: x ?? null, error: null }; },
    from: (tabla: string) => { const q = { select: () => q, eq: () => q, maybeSingle: async () => r(["tabla", tabla], g.fila) }; return q; },
    storage: { from: (cubo: string) => ({
      createSignedUploadUrl: async (...a: unknown[]) => r(["pase de subida", cubo, ...a], { token: "pase", signedUrl: "x", path: a[0] }),
      createSignedUrl: async (...a: unknown[]) => r(["pase de lectura", cubo, ...a], { signedUrl: "http://almacen.test/x?token=1" }),
      download: async (...a: unknown[]) => r(["baja", cubo, a[0]], g.objeto),
      remove: async (...a: unknown[]) => { const x = r(["borra", cubo, ...a], []); return g.noBorra ? { data: null, error: { status: 500 } } : x; },
    }) },
  };
}
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => (g.sesion
  ? { ok: true, user: { id: "00000000-0000-0000-0000-0000000000a0" }, supabase: cliente("sesion") } : { ok: false, response: new Response("{}", { status: 401 }) }) }));
vi.mock("@/lib/rate-limit", () => ({
  limita: async (_r: Request, o: { clave: string }) => { g.limites.push(o.clave); return g.libre ? { ok: true } : { ok: false, reset: 0 }; },
  respuesta429: () => new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { if (g.sinLlave) throw new Error("Missing " + "llave"); return cliente("llave"); } }));

import { GET, POST } from "@/app/api/chat/archivo/route";
import { POST as revisar, maxDuration } from "@/app/api/chat/archivo/revisar/route";
import { TAMANO_MAXIMO_DE_ARCHIVO } from "../contrato";

const token = (metodo: string) => "e30." + btoa(JSON.stringify({ amr: [{ method: metodo, timestamp: 1 }] })) + ".firma";
const pon = (cuerpo: unknown) => new Request("http://x/api/chat/archivo", { method: "POST", body: JSON.stringify(cuerpo) });
const lee = (ruta: string) => new Request("http://x/api/chat/archivo?" + new URLSearchParams({ ruta }));
const que = () => g.hechos.map((h) => (h[1] === "rpc" ? h[2] : h[1]));
const errores = vi.spyOn(console, "error").mockImplementation(() => undefined);

// Fotos mínimas: la firma y sus trozos.
const letras = (s: string) => [...s].map((c) => c.charCodeAt(0));
const trozo = (id: string, datos: number[] = []) => [0, 0, 0, datos.length, ...letras(id), ...datos, 0, 0, 0, 0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...trozo("IHDR"), ...trozo("IDAT", [1]), ...trozo("IEND")];
const GPS = [...letras("Exif"), 0, 0, ...letras("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0];
const jpeg = (exif: number[]) => [0xff, 0xd8, ...(exif.length ? [0xff, 0xe1, 0, exif.length + 2, ...exif] : []), 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9];
const blob = (bytes: number[]) => new Blob([new Uint8Array(bytes)]);

beforeEach(() => {
  Object.assign(g, { sesion: true, token: token("password"), libre: true, limites: [], hechos: [], fila: null, objeto: blob(PNG), falla: null, sinLlave: false, noBorra: false });
  g.rpc = { chat_archivo_nuevo: RUTA, chat_puede_leer_archivo: true, chat_huella_de_objeto: "huella-1", chat_archivo_revisado: true };
  errores.mockClear();
});
afterEach(() => { for (const c of errores.mock.calls) expect(JSON.stringify(c)).not.toContain(C); }); // nunca una ruta en el log

const PEDIDO = { conversacion_id: C, tipo: "image/png", tamano: 10 };
describe.each<[string, () => Promise<Response>]>([["pedir pase", () => POST(pon(PEDIDO))], ["revisar", () => revisar(pon({ ruta: RUTA }))], ["leer", () => GET(lee(RUTA))]])("la puerta: %s", (nombre, llama) => {
  it("sin sesión: 401 y nada", async () => { g.sesion = false; expect((await llama()).status).toBe(401); expect(g.hechos).toEqual([]); });
  it("en «Cambiar usuario»: 403 y nada", async () => { g.token = token("magiclink"); expect((await llama()).status).toBe(403); expect(g.hechos).toEqual([]); });
  it(nombre === "leer" ? "leer no gasta tope (medirlo escribe en la base)" : "pasado el tope: 429 y nada", async () => {
    g.libre = false;
    const r = await llama();
    if (nombre === "leer") { expect([r.status, g.limites]).toEqual([200, []]); return; }
    expect(r.status).toBe(429); expect(g.hechos).toEqual([]);
  });
  it("sin la llave de servicio: 500, sin decir por qué", async () => { g.sinLlave = true; const r = await llama(); expect([r.status, (await r.json()).codigo]).toEqual([500, "sin-conexion"]); });
});

describe("pedir un pase de subida", () => {
  it("pregunta la base con la sesión; la llave solo pide el pase de ESA ruta, y NUNCA para sobrescribir", async () => {
    const r = await POST(pon({ ...PEDIDO, ruta: "otra", upsert: true }));
    expect([r.status, await r.json(), r.headers.get("cache-control")]).toEqual([200, { ruta: RUTA, token: "pase" }, "no-store"]);
    expect(g.hechos).toEqual([["sesion", "rpc", "chat_archivo_nuevo", { p_conv: C, p_tipo: "image/png", p_tamano: 10 }], ["llave", "pase de subida", "chat-files", RUTA]]);
  });
  it("«upsert» no aparece en el código de las rutas", () => {
    for (const f of ["route.ts", "revisar/route.ts"]) expect(readFileSync("src/app/api/chat/archivo/" + f, "utf8")).not.toMatch(/upsert/i);
  });
  it.each([[{ conversacion_id: "x" }], [{ tipo: "text/html" }], [{ tipo: "image/heic" }], [{ tamano: 0 }], [{ tamano: "10" }], [{ tamano: 1.5 }], [{ tamano: TAMANO_MAXIMO_DE_ARCHIVO + 1 }]])("%o: 400 y nada", async (mal) => {
    expect((await POST(pon({ ...PEDIDO, ...mal }))).status).toBe(400);
    expect(g.hechos).toEqual([]);
  });
  it.each<[unknown, number]>([[{ error: { code: "42501" } }, 403], [{ error: { code: "54000" } }, 429], [{ error: { code: "PGRST202" } }, 404], [null, 500], ["../otra", 500]])("si la base contesta %j: %i, y no hay pase", async (dice, estado) => {
    g.rpc.chat_archivo_nuevo = dice;
    expect((await POST(pon(PEDIDO))).status).toBe(estado);
    expect(que()).toEqual(["chat_archivo_nuevo"]);
  });
});

describe("leer", () => {
  it("con el sí de la base, un pase de 30 segundos, sin caché y sin redirigir", async () => {
    const r = await GET(lee(RUTA));
    expect([r.status, r.headers.get("cache-control"), r.headers.get("location"), await r.json()]).toEqual([200, "no-store", null, { url: "http://almacen.test/x?token=1" }]);
    expect(g.hechos).toEqual([["sesion", "rpc", "chat_puede_leer_archivo", { p_ruta: RUTA }], ["llave", "pase de lectura", "chat-files", RUTA, 30]]);
  });
  it.each([false, null, "true", [true], 1])("la base dice %j: 404, y no se firma nada", async (dice) => {
    g.rpc.chat_puede_leer_archivo = dice;
    const r = await GET(lee(RUTA));
    expect([r.status, (await r.json()).codigo, r.headers.get("cache-control")]).toEqual([404, "sin-permiso", "no-store"]);
    expect(que()).toEqual(["chat_puede_leer_archivo"]);
  });
  it("si la base falla, tampoco", async () => { g.rpc.chat_puede_leer_archivo = { error: { code: "XX000" } }; expect((await GET(lee(RUTA))).status).toBe(500); expect(que()).toEqual(["chat_puede_leer_archivo"]); });
  it("uno que ya no está contesta igual que uno ajeno", async () => {
    g.falla = { status: 400, statusCode: "404" };
    const falta = await GET(lee(RUTA)); g.falla = null; g.rpc.chat_puede_leer_archivo = false;
    const ajeno = await GET(lee(RUTA));
    expect([falta.status, await falta.json()]).toEqual([ajeno.status, await ajeno.json()]);
  });
  it.each(["", "x", RUTA + "/..", C + "/../" + RUTA, "/" + RUTA, RUTA.toUpperCase(), RUTA + "\n"])("ruta %j: 400 y nada", async (ruta) => { expect((await GET(lee(ruta))).status).toBe(400); expect(g.hechos).toEqual([]); });
});

describe("revisar", () => {
  const fila = (tipo: string, queda: "revisado" | "rechazado") => { g.fila = { subido_por: YO, tipo, estado: "pendiente" }; g.rpc.chat_archivo_revisado = queda === "revisado"; };
  const revisa = async () => { const r = await revisar(pon({ ruta: RUTA })); return [r.status, await r.json()] as [number, Record<string, unknown>]; };
  const apunte = () => g.hechos.find((h) => h[2] === "chat_archivo_revisado")?.[3];
  it("tiene 60 segundos", () => expect(maxDuration).toBe(60));
  it("bien: la huella se toma ANTES de bajar y se entrega la misma; tamaño real; todo con la llave", async () => {
    fila("image/png", "revisado");
    expect(await revisa()).toEqual([200, { ruta: RUTA, tipo: "image/png", tamano: PNG.length }]);
    expect(que()).toEqual(["tabla", "chat_huella_de_objeto", "baja", "chat_archivo_revisado"]);
    expect(apunte()).toEqual({ p_ruta: RUTA, p_bien: true, p_tipo: "image/png", p_tamano: PNG.length, p_motivo: null, p_huella: "huella-1" });
    expect(g.hechos.every((h) => h[0] === "llave")).toBe(true);
  });
  it.each<[string, string, number[], string]>([
    ["un JPEG con el lugar", "image/jpeg", jpeg(GPS), "metadatos"], ["un «PNG» que es HTML", "image/png", letras("<html><script>1</script></html>"), "tipo"],
    ["una foto que no se puede recorrer", "image/png", PNG.slice(0, 30), "metadatos"], ["un PDF que es una foto", "application/pdf", PNG, "tipo"], ["uno vacío", "image/png", [], "tamano"],
  ])("%s: 422, apuntado como rechazado y DESPUÉS borrado", async (_n, tipo, bytes, motivo) => {
    fila(tipo, "rechazado"); g.objeto = blob(bytes);
    expect(await revisa()).toEqual([422, { error: "archivo-no-valido", codigo: "no-valido", motivo }]);
    expect(apunte()).toMatchObject({ p_bien: false, p_motivo: motivo, p_huella: "huella-1" });
    expect(que().slice(-2)).toEqual(["chat_archivo_revisado", "borra"]);
    expect(g.hechos.at(-1)).toEqual(["llave", "borra", "chat-files", [RUTA]]);
  });
  it("el mismo JPEG sin el lugar pasa", async () => { fila("image/jpeg", "revisado"); g.objeto = blob(jpeg([])); expect((await revisa())[0]).toBe(200); });
  it("más grande que el tope: se rechaza sin copiar los bytes", async () => {
    fila("application/pdf", "rechazado");
    const arrayBuffer = vi.fn(); g.objeto = { size: TAMANO_MAXIMO_DE_ARCHIVO + 1, arrayBuffer };
    expect((await revisa())[1].motivo).toBe("tamano"); expect(arrayBuffer).not.toHaveBeenCalled();
  });
  it("sin huella (no hay objeto): no-esta, sin bajar nada", async () => {
    fila("image/png", "rechazado"); g.rpc.chat_huella_de_objeto = null;
    expect((await revisa())[1].motivo).toBe("no-esta");
    expect(que()).not.toContain("baja"); expect(apunte()).toMatchObject({ p_bien: false, p_motivo: "no-esta", p_huella: null });
  });
  it("si cambió mientras se revisaba (la base lo rechaza aunque los bytes estén bien): 422 cambio, y se borra", async () => {
    fila("image/png", "rechazado");
    expect(await revisa()).toEqual([422, { error: "archivo-no-valido", codigo: "no-valido", motivo: "cambio" }]);
    expect(que().at(-1)).toBe("borra");
  });
  it("si otra revisión lo aprobó antes, este rechazo no lo borra", async () => {
    fila("image/jpeg", "revisado"); g.objeto = blob(jpeg(GPS)); g.rpc.chat_archivo_revisado = { error: { code: "55000" } };
    expect((await revisa())[0]).toBe(409); expect(que()).not.toContain("borra");
  });
  it.each<[string, unknown, number]>([["no existe", null, 403], ["es de otra persona", { subido_por: ANA, tipo: "image/png", estado: "pendiente" }, 403],
    ["ya está revisado", { subido_por: YO, tipo: "image/png", estado: "revisado" }, 409], ["ya se rechazó", { subido_por: YO, tipo: "image/png", estado: "rechazado" }, 409]])("%s: no se toca", async (_n, f, estado) => {
    g.fila = f;
    expect((await revisa())[0]).toBe(estado); expect(que()).toEqual(["tabla"]);
  });
  it("si el almacén no contesta: 500 y sigue pendiente", async () => {
    fila("image/png", "revisado"); g.falla = { status: 503 };
    expect((await revisa())[0]).toBe(500); expect(que()).toEqual(["tabla", "chat_huella_de_objeto", "baja"]);
  });
  it.each(["chat_huella_de_objeto", "chat_archivo_revisado"])("si falla %s: 500 y no se borra", async (fn) => {
    fila("image/png", "revisado"); g.rpc[fn] = { error: { code: "XX000" } };
    expect((await revisa())[0]).toBe(500); expect(que()).not.toContain("borra");
  });
  it("si la base no dice ni sí ni no: 500 y no se borra", async () => { fila("image/png", "revisado"); g.rpc.chat_archivo_revisado = null; expect((await revisa())[0]).toBe(500); expect(que()).not.toContain("borra"); });
  it("si no se puede borrar, sigue siendo un rechazo", async () => {
    fila("image/png", "rechazado"); g.objeto = blob([1]); g.noBorra = true;
    expect((await revisa())[0]).toBe(422); expect(errores).toHaveBeenCalledTimes(1);
  });
  it.each([null, {}, { ruta: 7 }, { ruta: "x" }])("entrada %j: 400 y nada", async (x) => { expect((await revisar(pon(x))).status).toBe(400); expect(g.hechos).toEqual([]); });
});
