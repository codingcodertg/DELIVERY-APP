import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Lo que la revisión adversaria del 2026-12-22 encontró en los guardados que se cortan (m5–m8) y en los relevos (M2). */
const p = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").replace(/\r\n/g, "\n");
const trozo = (a: string, b: string) => { const i = p.indexOf(a); expect(i, a).toBeGreaterThan(0); return p.slice(i, p.indexOf(b, i + a.length)); };

describe("un guardado que no termina no se calla", () => {
  it("cambiar de día antes de colocar deja la ruta de AQUEL día «sin optimizar — reintentar» (m5)", () => {
    const limpieza = trozo("const diaVivo = useRef(date);", "}, [date]);");
    expect(limpieza).toContain("quedaSinColocarRef.current(l.dia, k, l.ordenes, l.colocadas)");
    expect(limpieza).toContain('marcaAutoDeRuta(dia, laneKey, "fallo", { nota: "dia_cambiado" })');
    const cola = trozo("const encolaAuto = (", "\n  };\n");
    expect(cola.indexOf("if (diaVivo.current !== date) { quedaSinColocarRef.current(date, laneKey, ordenes, colocadas); return; }")).toBeLessThan(cola.indexOf("setTimeout("));
  });
  it("«Mejor lugar» no anuncia millas ni da la ruta por hecha si el orden no se guardó (m6)", () => {
    const f = trozo("const colocaEnElMejorLugar = async", "\n  };\n");
    expect(f).toContain("ordenada = !e.ids.length || await reorderStops(");
    const corta = f.indexOf("if (!ordenada) {");
    expect(corta).toBeGreaterThan(0);
    expect(corta).toBeLessThan(f.indexOf("addNote(id, `Best fit:"));
    expect(corta).toBeLessThan(f.indexOf('marcaAuto(laneKey, "hecha"'));
  });
  it("si se corta a la mitad, lo ya movido entra en deshacer (m7)", () => {
    const f = trozo("const guardaLaLista = async (", "\n  };\n");
    expect(trozo("const anotaLoQueQuedo = async (", "\n  };\n")).toContain("loQueSeEscribio(antes, despues,");
    expect(f).toContain("anotaLoQueQuedo(etiqueta, [laneKey, ...origenes], antes, despues)");
    expect(f.match(/return aMedias\(\)/g)).toHaveLength(2);
  });
  it("soltar en un hueco del horario numera con lo ya hecho en su puesto, no desde 0 (m8)", () => {
    const f = trozo("const sueltaEnLaLinea = async", "\n  };\n");
    expect(f).toContain("reorderStops(plan.ids, plan.loadNoById, undefined, desde, recogidas)");
    expect(f).toContain("fotoTrasReordenar(plan.despues, plan.ids, plan.loadNoById, desde, recogidas)");
  });
});

describe("una sola hora de salida para la tarjeta, el recuadro, Asignar, Mejor lugar, Optimizar y repartir", () => {
  it("la elegida ese día > la entrada de su turno > las 08:30 (`horaDeSalida`)", () => {
    expect(p).toContain("const inicioDe = (laneKey: string): number => horaDeSalida({ delDia: salidaElegidaDe(laneKey), turno: entradaDelTurno.get(driverOf(laneKey).trim()), defecto: DAY_START_MIN }).min;");
    expect(p).toContain("salidaPrevistaDe: inicioDe,");
    // Las tres medidas de colocar y optimizar, y el reparto.
    expect(p.match(/salidaMin: inicioDe\(laneKey\)/g)!.length).toBeGreaterThanOrEqual(2);
    expect(p).toContain("entrada: inicioDe(c.nombre)");
    expect(p).not.toContain("salidaElegidaDe(laneKey) ?? DAY_START_MIN");
  });
});

describe("cada camino que mete órdenes conoce los relevos del día (D-994)", () => {
  it("la misma tabla para todos, y la hora de un paso a que se mueve no cuenta", () => {
    expect(p).toContain("antesDe: relevosDelDia };");
    expect(p).toContain("recogidaDesde: esperasDeRelevo(l, enEsta),");
    for (const x of ["lecturaDe(bucket, stops).paradas, relevosDelDia)", "repartoConRelevosEnOrden(forzaLasQueNoCaben(", "r = repartir(desde)", "optimizaConRelevos({ ...entrada, recogidaDesde,"]) expect(p).toContain(x);
  });
});
