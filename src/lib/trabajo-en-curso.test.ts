import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// La base, de mentira: aquí se comprueba qué se le pregunta y qué se hace con lo que contesta.
type Respuesta = { data: unknown; error: unknown };
const respuestas: Record<string, Respuesta> = {};
const preguntas: string[] = [];
let sesion: { user: { id: string } } | null = null;

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: sesion }, error: null }) },
    from: (tabla: string) => {
      const q: Record<string, unknown> = {};
      const filtros: string[] = [];
      for (const m of ["select", "eq", "is", "order", "limit", "maybeSingle"]) {
        q[m] = (...a: unknown[]) => { filtros.push(`${m}(${a.filter((x) => typeof x !== "object" || x === null).join(",")})`); return q; };
      }
      q.then = (ok: (r: Respuesta) => unknown, mal: (e: unknown) => unknown) => {
        preguntas.push(`${tabla} ${filtros.join(".")}`);
        return Promise.resolve(respuestas[tabla]).then(ok, mal);
      };
      return q;
    },
  }),
}));

const pantalla = { pierde: false, enVuelo: 0 };
vi.mock("@/lib/atras-android/pagina", () => ({ sePierdeAlActualizar: () => pantalla.pierde }));
vi.mock("@/lib/fallas/cliente", () => ({ escriturasEnVuelo: () => pantalla.enVuelo }));

beforeEach(() => {
  vi.resetModules();
  pantalla.pierde = false; pantalla.enVuelo = 0;
  preguntas.length = 0;
  sesion = { user: { id: "u1" } };
  respuestas.driver_shifts = { data: [], error: null };
  respuestas.profiles = { data: { full_name: "Chofer Uno " }, error: null };
  respuestas.deliveries = { data: [], error: null };
  const guardado: Record<string, string> = {};
  const localStorage = { getItem: (k: string) => guardado[k] ?? null, setItem: (k: string, v: string) => { guardado[k] = v; }, removeItem: (k: string) => { delete guardado[k]; } };
  vi.stubGlobal("window", { localStorage });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const mira = async () => (await import("./trabajo-en-curso")).miraElTrabajo();

describe("miraElTrabajo", () => {
  it("sin turno ni carga: libre, preguntando por el turno abierto y por lo cargado a su nombre", async () => {
    expect(await mira()).toBe("libre");
    expect(preguntas.find((p) => p.startsWith("driver_shifts"))).toContain("eq(driver_id,u1).is(ended_at,)");
    expect(preguntas.find((p) => p.startsWith("deliveries"))).toContain("eq(assigned_driver,Chofer Uno).eq(stage,picked_up)");
  });
  it("con turno abierto o con una orden cargada: en ruta", async () => {
    respuestas.driver_shifts = { data: [{ started_at: new Date().toISOString() }], error: null };
    expect(await mira()).toBe("ruta");
    respuestas.driver_shifts = { data: [], error: null };
    respuestas.deliveries = { data: [{ id: "d1" }], error: null };
    expect(await mira()).toBe("ruta");
  });
  it("si cualquiera de las tres lecturas falla, no se sabe", async () => {
    for (const tabla of ["driver_shifts", "profiles", "deliveries"]) {
      const antes = respuestas[tabla];
      respuestas[tabla] = { data: null, error: { message: "x" } };
      expect(await mira(), tabla).toBe("desconocido");
      respuestas[tabla] = antes;
    }
  });
  it("sin sesión: libre, sin preguntar nada", async () => {
    sesion = null;
    expect(await mira()).toBe("libre");
    expect(preguntas).toEqual([]);
  });
  it("algo en cola en el teléfono no lo hace trabajo; una recogida marcada sin señal, sí", async () => {
    const at = new Date().toISOString();
    window.localStorage.setItem("rtg_gps_outbox_v1", JSON.stringify([{ lat: 1, lng: 1, recorded_at: at }]));
    window.localStorage.setItem("rtg_outbox_v1", JSON.stringify([{ id: "a", deliveryId: "d1", stage: "delivered", at }]));
    expect(await mira()).toBe("libre");
    window.localStorage.setItem("rtg_outbox_v1", JSON.stringify([{ id: "a", deliveryId: "d1", stage: "picked_up", at }]));
    expect(await mira()).toBe("ruta");
  });
  it("lo que dejó otra persona en el teléfono no es la ruta de quien lo lleva ahora", async () => {
    const at = new Date().toISOString();
    const pon = (de: string) => {
      window.localStorage.setItem("rtg_outbox_v1", JSON.stringify([{ id: "a", deliveryId: "d1", stage: "picked_up", at, userId: de }]));
      window.localStorage.setItem("rtg_shift_outbox_v1", JSON.stringify([{ id: "s", kind: "in", driverId: de, at }]));
    };
    pon("u2");
    expect(await mira()).toBe("libre");
    pon("u1");
    expect(await mira()).toBe("ruta");
  });
  it("algo sin guardar en la pantalla: se sabe sin gastar una consulta", async () => {
    pantalla.pierde = true;
    expect(await mira()).toBe("sin_guardar");
    expect(preguntas).toEqual([]);
  });
  it("una petición que acaba enseguida no cuenta; una subida que sigue ahí, sí", async () => {
    vi.useFakeTimers();
    pantalla.enVuelo = 2;
    const corta = mira();
    await vi.advanceTimersByTimeAsync(300);
    pantalla.enVuelo = 0;
    await vi.advanceTimersByTimeAsync(200);
    expect(await corta).toBe("libre");
    pantalla.enVuelo = 1;
    const larga = mira();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await larga).toBe("subiendo");
  });
});
