import { describe, expect, it, vi } from "vitest";
import { conLasCambiadas, creaAlVolver, desdeCuando, fundeCambiadas, MINIMO_ENTRE_RELECTURAS_MS } from "./al-volver";

/* Revisión 2026-12-22, hallazgo 3: las listas de Leads y Clientes se quedaban viejas hasta pulsar F5. */
function monta() {
  let ahora = 1_000_000;
  const lee = vi.fn(async () => {});
  const v = creaAlVolver({ ahora: () => ahora, lee });
  return { v, lee, pasa: (ms: number) => { ahora += ms; } };
}
const suelta = async () => { await Promise.resolve(); await Promise.resolve(); };

describe("al volver a la ventana", () => {
  it("relee como mucho una vez por minuto, y la primera carga ya cuenta", async () => {
    const { v, lee, pasa } = monta();
    v.vuelve(true, false);
    expect(lee).toHaveBeenCalledTimes(0);
    pasa(MINIMO_ENTRE_RELECTURAS_MS);
    v.vuelve(true, false); v.vuelve(true, false); await suelta();
    expect(lee).toHaveBeenCalledTimes(1);
    pasa(MINIMO_ENTRE_RELECTURAS_MS - 1); v.vuelve(true, false);
    expect(lee).toHaveBeenCalledTimes(1);
    pasa(1); v.vuelve(true, false);
    expect(lee).toHaveBeenCalledTimes(2);
  });
  it("escondida no lee; con una ventana abierta espera a que se cierre", async () => {
    const { v, lee, pasa } = monta();
    pasa(MINIMO_ENTRE_RELECTURAS_MS);
    v.vuelve(false, false); v.reanuda();
    expect(lee).toHaveBeenCalledTimes(0);
    v.vuelve(true, true);
    expect(lee).toHaveBeenCalledTimes(0);
    v.reanuda(); v.reanuda(); await suelta();
    expect(lee).toHaveBeenCalledTimes(1);
  });
  it("no empieza otra lectura mientras la anterior no termina, y un fallo no la bloquea", async () => {
    let ahora = 0; let falla: (e: Error) => void = () => {};
    const lee = vi.fn(() => new Promise<void>((_, no) => { falla = no; }));
    const v = creaAlVolver({ ahora: () => ahora, lee });
    ahora = MINIMO_ENTRE_RELECTURAS_MS; v.vuelve(true, false);
    ahora *= 3; v.vuelve(true, false);
    expect(lee).toHaveBeenCalledTimes(1);
    falla(new Error("sin red")); await suelta(); await suelta();
    v.vuelve(true, false);
    expect(lee).toHaveBeenCalledTimes(2);
  });
});

describe("desdeCuando", () => {
  it("dos minutos antes de lo más nuevo que ya se tiene; sin ninguna fecha, null (toca leer entero)", () => {
    expect(desdeCuando([{ updated_at: "2026-12-01T10:00:00+00:00" }, { updated_at: "2026-12-02T10:00:00+00:00" }, { updated_at: null }])).toBe("2026-12-02T09:58:00.000Z");
    expect(desdeCuando([{ updated_at: null }, {}])).toBeNull();
  });
});

describe("conLasCambiadas", () => {
  const a = { id: 1, updated_at: "2026-12-01T10:00:00Z" }, b = { id: 2, updated_at: "2026-12-02T10:00:00Z" };
  it("si cuadra con las que ve ahora, la lista fundida; si alguna se fue o no cupieron, null (leer entera)", () => {
    expect(conLasCambiadas([a], { filas: [b], total: 2, completa: true })).toEqual([a, b]);
    expect(conLasCambiadas([a, b], { filas: [], total: 1, completa: true })).toBeNull();
    expect(conLasCambiadas([a], { filas: [b], total: 2, completa: false })).toBeNull();
    // Sin conteo no se relee entera cada minuto.
    expect(conLasCambiadas([a, b], { filas: [], total: -1, completa: true })).toEqual([a, b]);
  });
});

describe("fundeCambiadas", () => {
  const a = { id: 1, updated_at: "2026-12-01T10:00:00Z", n: "a" };
  const b = { id: 2, updated_at: "2026-12-01T10:00:00Z", n: "b" };
  it("cambia la fila en su sitio y añade la nueva", () => {
    const b2 = { ...b, updated_at: "2026-12-02T10:00:00Z", n: "b2" };
    const c = { id: 3, updated_at: "2026-12-02T10:00:00Z", n: "c" };
    expect(fundeCambiadas([b, a], [b2, c]).map((x) => x.n)).toEqual(["b2", "a", "c"]);
  });
  it("sin diferencias devuelve el MISMO arreglo (no repinta); y nunca pisa una fila con otra más vieja", () => {
    const prev = [a, b];
    expect(fundeCambiadas(prev, [{ ...a }])).toBe(prev);
    expect(fundeCambiadas(prev, [{ ...a, updated_at: "2026-11-30T10:00:00Z", n: "vieja" }])).toBe(prev);
  });
});
