import { describe, expect, it } from "vitest";
import { anota, HISTORIAL_VACIO, type DatosDeAsignacion, type EstadoDeParada, type Historial, type Movimiento } from "@/lib/arrastre-de-paradas";
import { planDeVuelta, pliegaColocacion, textoDeVuelta, trasVolverAsignacion, type FilaDeAsignacion } from "./deshacer-asignacion";

const e = (assigned_driver: string | null, route_seq: number | null, pickup_seq: number | null = null): EstadoDeParada => ({ assigned_driver, route_seq, load_no: null, pickup_seq });
const marca = (fijadaAntes = false, pallets = 2) => ({ fijadaAntes, fijadaDespues: false, etapa: "ready", dia: "2026-01-10", pallets });
type Asignado = Movimiento & { asignacion: DatosDeAsignacion };
const gesto = (id: string, antes: EstadoDeParada, chofer = "Ana", fijada = false): Asignado => ({
  etiqueta: { en: `${id} → ${chofer}`, es: `${id} → ${chofer}` }, rutas: [chofer, ...(antes.assigned_driver ? [antes.assigned_driver] : [])],
  antes: { [id]: antes }, despues: { [id]: e(chofer, null) }, sellos: null,
  asignacion: { id: `g-${id}`, ordenes: { [id]: marca(fijada) }, yaBloqueadas: [] },
});
/** La colocación automática: x entra segunda y las vecinas se renumeran. */
const colocacion = (ids: Record<string, [EstadoDeParada, EstadoDeParada]>): Movimiento => ({
  etiqueta: { en: "Auto-place", es: "Colocación" }, rutas: ["Ana"], sellos: null,
  antes: Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, v[0]])), despues: Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, v[1]])),
});
const fila = (id: string, s: EstadoDeParada, mas: Partial<FilaDeAsignacion> = {}): FilaDeAsignacion => ({ id, ...s, updated_at: "v1", stage: "ready", delivery_date: "2026-01-10", pallets: 2, route_fixed: false, ...mas });
const vuelta = (m: Movimiento, filas: FilaDeAsignacion[], mas: { bloqueada?: string; miembros?: Record<string, string[]>; dir?: "deshacer" | "rehacer" } = {}) =>
  planDeVuelta({ m: m as Asignado, dir: mas.dir ?? "deshacer", filas, bloqueada: (r) => r === mas.bloqueada, miembros: mas.miembros ?? {} });

const asignadaYColocada = (): Historial => pliegaColocacion(anota(anota(HISTORIAL_VACIO, gesto("x", e(null, null))), colocacion({
  a: [e("Ana", 0), e("Ana", 0)], x: [e("Ana", null), e("Ana", 1, 0.5)], b: [e("Ana", 1), e("Ana", 2)],
})), ["x"]);
const comoQuedo = () => [fila("a", e("Ana", 0)), fila("x", e("Ana", 1, 0.5)), fila("b", e("Ana", 2))];

describe("la colocación automática entra en la asignación que la causó", () => {
  it("queda UN paso, y deshacerlo devuelve la orden y los números de las vecinas", () => {
    const h = asignadaYColocada();
    expect(h.deshacer).toHaveLength(1);
    const p = vuelta(h.deshacer[0], comoQuedo(), { miembros: { Ana: ["a", "x", "b"] } });
    expect(p.saltos).toEqual([]);
    expect(Object.fromEntries(p.escrituras.map((w) => [w.id, w.parche]))).toEqual({ x: { assigned_driver: null, route_seq: null, pickup_seq: null }, b: { route_seq: 1 } });
  });
  it("si otra persona cambió la orden entre medias, no se pliega", () => {
    const h = anota(anota(HISTORIAL_VACIO, gesto("x", e(null, null))), colocacion({ x: [e("Ana", 7), e("Ana", 1)] }));
    expect(pliegaColocacion(h, ["x"])).toBe(h);
  });
  it("dos asignaciones colocadas de una vez: dos pasos, y cada uno devuelve la suya", () => {
    let h = anota(anota(HISTORIAL_VACIO, gesto("x", e(null, null))), gesto("y", e(null, null)));
    h = pliegaColocacion(anota(h, colocacion({ a: [e("Ana", 0), e("Ana", 1)], x: [e("Ana", null), e("Ana", 0)], y: [e("Ana", null), e("Ana", 2)] })), ["x", "y"]);
    expect(h.deshacer).toHaveLength(2);
    const filas = [fila("a", e("Ana", 1)), fila("x", e("Ana", 0)), fila("y", e("Ana", 2))];
    const p1 = vuelta(h.deshacer[1], filas);
    expect(p1.escrituras.map((w) => w.id)).toEqual(["y"]);
    h = trasVolverAsignacion(h, "deshacer", p1.vuelven, p1.conVecinas);
    const p2 = vuelta(h.deshacer[0], [filas[0], filas[1], fila("y", e(null, null))], { miembros: { Ana: ["a", "x"] } });
    expect(Object.fromEntries(p2.escrituras.map((w) => [w.id, w.parche]))).toEqual({ x: { assigned_driver: null, route_seq: null }, a: { route_seq: 0 } });
  });
});

describe("deshacer nunca pisa lo de otro", () => {
  const m = () => asignadaYColocada().deshacer[0];
  const conX = (f: FilaDeAsignacion) => [comoQuedo()[0], f, comoQuedo()[2]];
  it.each([
    ["otro despachador la pasó a otro chofer", fila("x", e("Beto", 0)), "cambio"],
    ["otro la movió de puesto", fila("x", e("Ana", 5, 0.5)), "cambio"],
    ["cambió de día", fila("x", e("Ana", 1, 0.5), { delivery_date: "2026-01-11" }), "cambio"],
    ["alguien la fijó a mano", fila("x", e("Ana", 1, 0.5), { route_fixed: true }), "cambio"],
    ["el chofer la recogió", fila("x", e("Ana", 1, 0.5), { stage: "picked_up" }), "etapa"],
    ["se partió", fila("x", e("Ana", 1, 0.5), { pallets: 1 }), "pallets"],
  ])("%s: se salta, no se escribe nada", (_que, f, motivo) => {
    const p = vuelta(m(), conX(f));
    expect(p.saltos).toEqual([{ id: "x", motivo }]);
    expect(p.escrituras).toEqual([]);
  });
  it("la orden ya no está", () => { expect(vuelta(m(), [comoQuedo()[0]]).saltos).toEqual([{ id: "x", motivo: "ya_no_esta" }]); });
  it("la ruta se bloqueó después: se salta; si ya estaba bloqueada al asignar, vuelve", () => {
    expect(vuelta(m(), comoQuedo(), { bloqueada: "Ana" }).saltos).toEqual([{ id: "x", motivo: "bloqueada" }]);
    const ya = m(); ya.asignacion!.yaBloqueadas = ["Ana"];
    expect(vuelta(ya, comoQuedo(), { bloqueada: "Ana" }).saltos).toEqual([]);
  });
  it("entró otra parada en la ruta, o movieron una vecina: vuelve la orden y las vecinas no se tocan", () => {
    expect(vuelta(m(), comoQuedo(), { miembros: { Ana: ["a", "x", "b", "nueva"] } }).escrituras.map((w) => w.id)).toEqual(["x"]);
    expect(vuelta(m(), [comoQuedo()[0], comoQuedo()[1], fila("b", e("Ana", 9))]).escrituras.map((w) => w.id)).toEqual(["x"]);
  });
  it("cada escritura lleva la versión que se leyó", () => { expect(vuelta(m(), comoQuedo()).escrituras.every((w) => w.version === "v1")).toBe(true); });
});

describe("la marca 📌, rehacer y el texto", () => {
  it("quitar una fijada y deshacer: vuelve a su chofer, a su puesto y con su 📌", () => {
    const m: Asignado = { ...gesto("x", e("Ana", 3, 2.5)), despues: { x: e(null, null) }, rutas: ["Ana"] };
    m.asignacion.ordenes.x = marca(true);
    expect(vuelta(m, [fila("x", e(null, null))]).escrituras[0].parche).toEqual({ assigned_driver: "Ana", route_seq: 3, pickup_seq: 2.5, route_fixed: true });
  });
  it("deshacer y rehacer dejan la ruta como estaba", () => {
    let h = asignadaYColocada();
    const p = vuelta(h.deshacer[0], comoQuedo());
    h = trasVolverAsignacion(h, "deshacer", p.vuelven, p.conVecinas);
    expect([h.deshacer.length, h.rehacer.length]).toEqual([0, 1]);
    const r = vuelta(h.rehacer[0], [fila("a", e("Ana", 0)), fila("x", e(null, null)), fila("b", e("Ana", 1))], { dir: "rehacer" });
    expect(Object.fromEntries(r.escrituras.map((w) => [w.id, w.parche]))).toEqual({ x: { assigned_driver: "Ana", route_seq: 1, pickup_seq: 0.5 }, b: { route_seq: 2 } });
  });
  it("de dos, una cambiada: vuelve la otra y se dice cuál se queda y por qué", () => {
    const m = gesto("x", e(null, null));
    m.antes.y = e(null, null); m.despues.y = e("Ana", null); m.asignacion.ordenes.y = marca();
    const p = vuelta(m, [fila("x", e("Ana", null)), fila("y", e("Beto", 0))]);
    expect(p.vuelven).toEqual(["x"]);
    const h = trasVolverAsignacion(anota(HISTORIAL_VACIO, m), "deshacer", p.vuelven, p.conVecinas);
    expect(Object.keys(h.rehacer[0].asignacion!.ordenes)).toEqual(["x"]);
    expect(textoDeVuelta("deshacer", m.etiqueta, 1, p.saltos, (i) => i).en).toBe("Undone: x → Ana. Left as is: y (changed after you)");
    expect(textoDeVuelta("deshacer", m.etiqueta, 0, p.saltos, (i) => i).es).toContain("No se cambió nada");
  });
});
