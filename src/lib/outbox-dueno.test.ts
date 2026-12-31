import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avisoDeAjenos, avisoParaEstaPersona, esFalloPasajero, guardaEnOutbox, loadOutbox, outboxDe, OUTBOX_KEY, vaciaOutbox,
  type EnvioDelOutbox, type OrdenDelHito, type OutboxItem, type ResultadoDelOutbox,
} from "./outbox";
import { readFileSync } from "node:fs";
import type { Delivery } from "./types";

// La cola es del navegador y la comparten todas las personas que entran en él: cada hito sale solo con la sesión de quien
// lo marcó, y nada de lo que espera se pierde.
const ANA = { id: "u-ana", role: "driver", full_name: "Ana Chofer" };
const BETO = { id: "u-beto", role: "driver", full_name: "Beto Chofer" };
const JEFE = { id: "u-jefe", role: "admin", full_name: "Jefe Demo" };

const hito = (id: string, userId?: string, over: Partial<OutboxItem> = {}): OutboxItem =>
  ({ id, deliveryId: `d-${id}`, stage: "delivered", patch: {}, at: "2026-12-28T10:00:00.000Z", tries: 0, ...(userId ? { userId } : {}), ...over });

beforeEach(() => {
  const datos: Record<string, string> = {};
  vi.stubGlobal("window", { localStorage: { getItem: (k: string) => datos[k] ?? null, setItem: (k: string, v: string) => { datos[k] = v; }, removeItem: (k: string) => { delete datos[k]; } } });
});
afterEach(() => vi.unstubAllGlobals());

const pon = (...items: OutboxItem[]) => window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
const quedan = () => loadOutbox().map((i) => i.id);
function envio(yo: EnvioDelOutbox["yo"], over: Partial<EnvioDelOutbox> = {}) {
  const enviados: string[] = [];
  const o: EnvioDelOutbox = {
    yo, quien: async () => yo.id, ordenDe: async () => null, preguntados: new Map(),
    envia: async (it) => { enviados.push(it.id); return "ok"; }, ...over,
  };
  return { o, enviados };
}

describe("vaciaOutbox: cada quien manda lo suyo", () => {
  it("lo de otra persona no sale con mi sesión y espera a que vuelva", async () => {
    pon(hito("a", ANA.id), hito("j", JEFE.id));
    const jefe = envio(JEFE);
    expect(await vaciaOutbox(jefe.o)).toEqual({ resueltos: ["j"], deOtros: ["a"], sinDueno: [], porMarcar: [] });
    expect(jefe.enviados).toEqual(["j"]);
    expect(quedan()).toEqual(["a"]);
    const ana = envio(ANA);
    await vaciaOutbox(ana.o);
    expect(ana.enviados).toEqual(["a"]);
    expect(quedan()).toEqual([]);
  });

  it("si la sesión no es la de la página, no sale nada", async () => {
    pon(hito("a", ANA.id));
    for (const otra of [null, BETO.id]) {
      const { o, enviados } = envio(ANA, { quien: async () => otra });
      expect((await vaciaOutbox(o)).resueltos).toEqual([]);
      expect(enviados).toEqual([]);
    }
    expect(quedan()).toEqual(["a"]);
  });

  it("si la sesión cambia mientras se envía, la respuesta no cuenta y el hito se queda", async () => {
    pon(hito("a", ANA.id), hito("a2", ANA.id));
    let sesion = ANA.id;
    const { o } = envio(ANA, { quien: async () => sesion, envia: async () => { sesion = BETO.id; return "rejected"; } });
    expect((await vaciaOutbox(o)).resueltos).toEqual([]);
    expect(quedan()).toEqual(["a", "a2"]);
  });

  it("sin señal se para y no pierde el orden; un rechazo a su dueño sí se quita", async () => {
    pon(hito("1", ANA.id), hito("2", ANA.id), hito("3", ANA.id));
    const { o } = envio(ANA, { envia: async (it) => (it.id === "1" ? "rejected" : "offline") });
    expect((await vaciaOutbox(o)).resueltos).toEqual(["1"]);
    expect(quedan()).toEqual(["2", "3"]);
  });

  it("una etapa que la app no encola no sale, y tampoco se borra", async () => {
    pon(hito("r", ANA.id, { stage: "approved" }), hito("a", ANA.id));
    const { o, enviados } = envio(ANA);
    await vaciaOutbox(o);
    expect(enviados).toEqual(["a"]);
    expect(quedan()).toEqual(["r"]);
  });

  it("lo que se marca mientras la cola sale no se borra", async () => {
    pon(hito("a", ANA.id));
    const { o } = envio(ANA, { envia: async () => { guardaEnOutbox(hito("nuevo", ANA.id)); return "ok"; } });
    await vaciaOutbox(o);
    expect(quedan()).toEqual(["nuevo"]);
  });
});

describe("si falla el servidor, no la regla", () => {
  it("caído, saturado o sesión caducada es pasajero; una regla de la base no", () => {
    for (const s of [500, 502, 503, 504, 401, 408, 429]) expect(esFalloPasajero({ message: "x" }, s), String(s)).toBe(true);
    for (const s of [400, 403, 404, 409]) expect(esFalloPasajero({ message: "x" }, s), String(s)).toBe(false);
    expect(esFalloPasajero({ message: "x", code: "P0002" }, 500)).toBe(false);
    expect(esFalloPasajero({ message: "Failed to fetch" }, 0)).toBe(true);
  });

  it("las tres colas lo miran al enviar, y la recogida en día cerrado va sin fecha", () => {
    const s = readFileSync("src/lib/data-provider.tsx", "utf8");
    expect(s.match(/esFalloPasajero\(/g)).toHaveLength(5);
    expect(s).toContain("await escribe(sinFecha)");
  });
});

describe("los que guardó una versión anterior, sin dueño", () => {
  it("salen con el chofer que tiene la orden asignada", async () => {
    pon(hito("v"));
    const { o, enviados } = envio(ANA, { ordenDe: async () => ({ assigned_driver: ANA.full_name }) });
    await vaciaOutbox(o);
    expect(enviados).toEqual(["v"]);
    expect(quedan()).toEqual([]);
  });

  it("y con el que tomó una orden que no era de nadie", async () => {
    pon(hito("v", undefined, { stage: "picked_up", patch: { assigned_driver: ANA.full_name } }));
    const { o, enviados } = envio(ANA, { ordenDe: async () => ({ assigned_driver: null }) });
    await vaciaOutbox(o);
    expect(enviados).toEqual(["v"]);
  });

  it("con cualquier otra persona esperan, sin borrarse, y se pregunta una vez por carga", async () => {
    pon(hito("v"));
    const ordenDe = vi.fn(async () => ({ assigned_driver: ANA.full_name }));
    for (const yo of [BETO, JEFE]) {
      ordenDe.mockClear();
      const { o, enviados } = envio(yo, { ordenDe });
      expect(await vaciaOutbox(o)).toEqual({ resueltos: [], deOtros: [], sinDueno: ["v"], porMarcar: [] });
      await vaciaOutbox(o);
      expect(ordenDe).toHaveBeenCalledTimes(1);
      expect(enviados).toEqual([]);
    }
    expect(quedan()).toEqual(["v"]);
  });

  it("si no se puede preguntar por la orden, no se decide nada", async () => {
    pon(hito("v"));
    const { o } = envio(ANA, { ordenDe: async () => { throw new Error("Failed to fetch"); } });
    await vaciaOutbox(o);
    expect(quedan()).toEqual(["v"]);
    expect(o.preguntados.size).toBe(0);
  });
});

describe("lo que marcó la oficina con la versión anterior", () => {
  const orden = (stage: string): OrdenDelHito => ({ assigned_driver: ANA.full_name, stage: stage as Delivery["stage"], order_no: 77, order_code: null, order_suffix: null });
  const dia = "2026-12-29";

  it("se le dice qué orden marcar de nuevo; no sale ni se borra", async () => {
    pon(hito("v"), hito("p", undefined, { stage: "picked_up" }));
    const { o, enviados } = envio(JEFE, { ordenDe: async () => orden("ready") });
    const r = await vaciaOutbox(o);
    expect(r.porMarcar).toEqual([{ id: "v", stage: "delivered", orden: "77" }, { id: "p", stage: "picked_up", orden: "77" }]);
    expect(r.sinDueno).toEqual([]);
    expect(enviados).toEqual([]);
    expect(quedan()).toEqual(["v", "p"]);
    const aviso = avisoParaEstaPersona(JEFE, r, "es", dia);
    expect(aviso).toContain("#77 (entregada), #77 (recogida)");
    expect(aviso).toContain("márquelo de nuevo");
    expect(avisoDeAjenos(0, 0, "en", r.porMarcar)).toContain("NOT sent: #77 (delivered)");
  });

  it("si la orden ya pasó por ahí, no se pide nada, y sigue sin borrarse", async () => {
    for (const [etapa, hecho] of [["picked_up", "picked_up"], ["picked_up", "delivered"], ["delivered", "delivered"], ["delivered", "canceled"]] as const) {
      pon(hito("v", undefined, { stage: etapa }));
      const r = await vaciaOutbox(envio(JEFE, { ordenDe: async () => orden(hecho) }).o);
      expect(r).toEqual({ resueltos: [], deOtros: [], sinDueno: [], porMarcar: [] });
      expect(quedan()).toEqual(["v"]);
    }
  });

  it("a otro chofer, o a quien no ve la orden, no se le dice cuál es", async () => {
    pon(hito("v"));
    expect((await vaciaOutbox(envio(BETO, { ordenDe: async () => orden("ready") }).o)).sinDueno).toEqual(["v"]);
    const r = await vaciaOutbox(envio(JEFE).o);
    expect([r.sinDueno, r.porMarcar]).toEqual([["v"], []]);
  });

  it("no sale como del chofer si las fotos de esa entrega las firmó otra persona", async () => {
    const at = "2026-12-28T10:00:00.000Z";
    const con = (by: string) => hito("v", undefined, { patch: { pod_delivered_at: at, photo_meta: { vieja: { by: BETO.id, at: "2026-12-01T00:00:00.000Z" }, nueva: { by, at } } } });
    pon(con(JEFE.id));
    const ajeno = envio(ANA, { ordenDe: async () => orden("picked_up") });
    await vaciaOutbox(ajeno.o);
    expect(ajeno.enviados).toEqual([]);
    expect(quedan()).toEqual(["v"]);
    expect(outboxDe(loadOutbox(), ANA, [{ id: "d-v", assigned_driver: ANA.full_name }] as Delivery[])).toEqual([]);
    pon(con(ANA.id));
    const suyo = envio(ANA, { ordenDe: async () => orden("picked_up") });
    await vaciaOutbox(suyo.o);
    expect(suyo.enviados).toEqual(["v"]);
  });

  it("se repite una vez al día mientras falte", () => {
    pon(hito("w"));
    const r: ResultadoDelOutbox = { resueltos: [], deOtros: [], sinDueno: [], porMarcar: [{ id: "w", stage: "delivered", orden: "78" }] };
    expect([dia, dia, "2026-12-30", "2026-12-30"].map((d) => avisoParaEstaPersona(JEFE, r, "es", d) !== null)).toEqual([true, false, true, false]);
  });
});

describe("el aviso sale una vez por persona", () => {
  const r = (over: Partial<ResultadoDelOutbox>): ResultadoDelOutbox => ({ resueltos: [], deOtros: [], sinDueno: [], porMarcar: [], ...over });
  const dia = "2026-12-29";

  it("a cada una el suyo, también en otra pestaña; otra vez solo si llega algo nuevo", async () => {
    pon(hito("x1", ANA.id), hito("x2", ANA.id));
    expect(avisoParaEstaPersona(BETO, r({ deOtros: ["x1"] }), "es", dia)).toContain("1 cambio(s)");
    expect(avisoParaEstaPersona(BETO, r({ deOtros: ["x1"] }), "es", dia)).toBeNull();
    expect(avisoParaEstaPersona(JEFE, r({ deOtros: ["x1"] }), "es", dia)).toContain("1 cambio(s)");
    vi.resetModules();
    const otraPestana = await import("./outbox");
    expect(otraPestana.avisoParaEstaPersona(BETO, r({ deOtros: ["x1"] }), "es", "2026-12-30")).toBeNull();
    expect(otraPestana.avisoParaEstaPersona(BETO, r({ deOtros: ["x1", "x2"] }), "es", dia)).toContain("2 cambio(s)");
    expect(otraPestana.avisoParaEstaPersona(BETO, r({}), "es", dia)).toBeNull();
  });

  it("olvida lo que ya salió de la cola, y con el almacenamiento roto o cerrado no se repite ni falla", () => {
    pon(hito("y1", ANA.id));
    avisoParaEstaPersona(BETO, r({ deOtros: ["y1"] }), "es", dia);
    pon(hito("y2", ANA.id));
    avisoParaEstaPersona(BETO, r({ deOtros: ["y2"] }), "es", dia);
    expect(JSON.parse(window.localStorage.getItem("rtg_outbox_avisado_v1")!)).toEqual({ [BETO.id]: ["y2"] });
    window.localStorage.setItem("rtg_outbox_avisado_v1", "[roto");
    window.localStorage.setItem = () => { throw new Error("lleno"); };
    expect(avisoParaEstaPersona(BETO, r({ deOtros: ["y3"] }), "es", dia)).not.toBeNull();
    expect(avisoParaEstaPersona(BETO, r({ deOtros: ["y3"] }), "es", dia)).toBeNull();
  });
});

describe("el proveedor lo usa en las tres colas", () => {
  const s = readFileSync("src/lib/data-provider.tsx", "utf8").split("\r\n").join("\n");
  it("encola con dueño, vacía por persona y pinta solo lo propio", () => {
    expect(s).toContain("tries: 0, userId: me?.id,");
    expect(s).toContain("await vaciaOutbox({\n        yo: me,\n        quien: quienTieneLaSesion,");
    expect(s).toContain("outboxDe(colaEntera, me, deliveries)");
    expect(s).toContain("fichajesDe(loadShiftOutbox(window.localStorage), me.id)");
    expect(s).toContain("applyShiftOutbox(shifts, fichajesDe(shiftOutbox, me?.id))");
    expect(s).toContain("posicionesDe(loadGpsOutbox(window.localStorage), me.id)");
  });
});

describe("lo que se ve", () => {
  const ordenes = [{ id: "d-v", assigned_driver: ANA.full_name }] as Delivery[];
  it("cada quien ve lo suyo; lo que no tiene dueño, el chofer de esa orden", () => {
    const cola = [hito("a", ANA.id), hito("b", BETO.id), hito("v")];
    expect(outboxDe(cola, ANA, ordenes).map((i) => i.id)).toEqual(["a", "v"]);
    expect(outboxDe(cola, BETO, ordenes).map((i) => i.id)).toEqual(["b"]);
    expect(outboxDe(cola, JEFE, ordenes)).toEqual([]);
    expect(outboxDe(cola, null, ordenes)).toEqual([]);
  });
  it("el aviso dice cuántos hay y solo si hay", () => {
    expect(avisoDeAjenos(0, 0, "es")).toBeNull();
    expect(avisoDeAjenos(2, 0, "es")).toContain("2 cambio(s) sin enviar de otra persona");
    expect(avisoDeAjenos(0, 1, "en")).toContain("not known whose");
  });
});
