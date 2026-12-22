import { beforeEach, describe, expect, it, vi } from "vitest";
import { corteDelChofer, MAX_PUNTOS, MAX_RECUERDOS, tamanoDelRecuerdo } from "./corte-del-gps-servidor";
import { guardaAcotado } from "./mapa-acotado";
import { despuesDelCorte, seisDelDia, type PuntoDelChofer } from "./corte-del-gps";

// El recuerdo del corte en el servidor: acotado, y sin que olvidar algo vuelva a encender el GPS. Tienda y puntos inventados.
const DIA = "2026-12-16", SEIS = seisDelDia(DIA), TIENDA = { lat: 30, lng: -90 }, CALLE = { lat: 30.05, lng: -90 };
const punto = (s: number, sitio = CALLE): PuntoDelChofer => ({ ...sitio, accuracy_m: 8, recorded_at: new Date(SEIS + s * 1000).toISOString() });
let guardados: PuntoDelChofer[] = [];
const OTRA = { lat: 31.5, lng: -90 };
let suBase = "Tienda", ajustada: string | null = null, delDia: string | null = null;
let orden: { ascending: boolean } | null = null, tope = 0;
const db = { from: (tabla: string) => {
  const r = () => ({ error: null, data: tabla === "driver_settings" ? { base_store: suBase, returns_to_base: true, updated_at: ajustada } : tabla === "profiles" ? { store: null }
    : tabla === "settings" ? { stores: [{ name: "Tienda", address: "x", ...TIENDA }, { name: "Otra", address: "y", ...OTRA }] } : tabla === "driver_day_bases" ? Object.assign([], { set_at: delDia })
      : [...guardados].sort((a, b) => (orden!.ascending ? 1 : -1) * (Date.parse(a.recorded_at) - Date.parse(b.recorded_at))).slice(0, tope) });
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "gte", "lt"]) q[m] = () => q;
  q.order = (_c: string, o: { ascending: boolean }) => { orden = o; return q; };
  q.limit = (n: number) => { tope = n; return q; };
  q.maybeSingle = async () => r();
  q.then = (si: (x: unknown) => unknown) => Promise.resolve(r()).then(si);
  return q;
} } as unknown as Parameters<typeof corteDelChofer>[0];
beforeEach(() => { guardados = []; suBase = "Tienda"; ajustada = null; delDia = null; });

describe("el recuerdo del corte", () => {
  it("un teléfono que manda miles de puntos no lo hace crecer", async () => {
    for (let i = 0; i < 3000; i++) await corteDelChofer(db, "muchos", DIA, SEIS + i * 1000, [punto(i)]);
    expect(tamanoDelRecuerdo().puntos).toBeLessThanOrEqual(MAX_PUNTOS);
    guardados = Array.from({ length: 3000 }, (_, i) => punto(i));
    await corteDelChofer(db, "muchos", DIA, SEIS + 3_100_000);
    expect(tamanoDelRecuerdo().puntos).toBe(MAX_PUNTOS);
  });
  it("tampoco muchos choferes o días", async () => {
    for (let i = 0; i < MAX_RECUERDOS * 3; i++) await corteDelChofer(db, `c${i}`, DIA, SEIS);
    expect(tamanoDelRecuerdo().entradas).toBe(MAX_RECUERDOS);
  });
  it("apagado sigue apagado tras olvidarlo, y en un proceso recién arrancado: sale de lo guardado, aunque pase de MAX_PUNTOS", async () => {
    // 1200 puntos de calle y la llegada al final: lo que la ingesta guardó, hasta el punto que confirma.
    guardados = [...Array.from({ length: 1200 }, (_, i) => punto(i)), punto(1500, TIENDA), punto(1560, TIENDA), punto(1620, TIENDA)];
    const antes = await corteDelChofer(db, "llego", DIA, SEIS + 1_700_000);
    expect(antes).toEqual({ hasta: SEIS + 1_620_000, motivo: "tienda" });
    for (let i = 0; i < MAX_RECUERDOS; i++) await corteDelChofer(db, `otro${i}`, DIA, SEIS);
    expect(await corteDelChofer(db, "llego", DIA, SEIS + 2_400_000, [punto(2400)])).toEqual(antes);
    vi.resetModules();
    const nuevo = await import("./corte-del-gps-servidor");
    expect(nuevo.tamanoDelRecuerdo().entradas).toBe(0);
    const c = await nuevo.corteDelChofer(db, "llego", DIA, SEIS + 2_400_000, [punto(2400)]);
    expect(c).toEqual(antes);
    expect(despuesDelCorte(SEIS + 2_400_000, c)).toBe(true);
  });
  it("guardaAcotado: sale lo más viejo sin escribirse", () => {
    const m = new Map<string, number>();
    for (const k of ["a", "b", "a", "c"]) guardaAcotado(m, k, 1, 2);
    expect([...m.keys()]).toEqual(["a", "c"]);
  });
});

describe("la oficina le cambia la tienda cuando ya se apagó, y el servidor arranca en frío", () => {
  const frio = async (id: string, s: number) => { vi.resetModules(); return (await import("./corte-del-gps-servidor")).corteDelChofer(db, id, DIA, SEIS + s * 1000, [punto(s)]); };
  const cambio = (s: number) => new Date(SEIS + s * 1000).toISOString();
  beforeEach(() => { guardados = [punto(0), punto(300, TIENDA), punto(360, TIENDA), punto(420, TIENDA)]; suBase = "Otra"; });
  it("sigue apagado, se cambie en Ajustes o para ese día", async () => {
    const c = { hasta: SEIS + 420_000, motivo: "tienda" };
    ajustada = cambio(900); expect(await frio("a", 1200)).toEqual(c);
    ajustada = cambio(-90_000); delDia = cambio(900); expect(await frio("a", 1200)).toEqual(c);
  });
  it("sin un cambio posterior, parar en la tienda de otro no apaga, ni aunque el teléfono calle justo ahí", async () => {
    ajustada = cambio(-90_000); expect((await frio("a", 1200)).motivo).toBe("tope");
  });
  it("con un cambio, pero el recorrido siguió después de esa tienda: no estaba apagado", async () => {
    ajustada = cambio(900); guardados.push(punto(480)); expect((await frio("a", 1200)).motivo).toBe("tope");
  });
});
