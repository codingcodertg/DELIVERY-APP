import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { colocaEnLaRuta } from "./coloca-en-la-ruta";
import { costeConElChofer, textoDelCoste, type CosteEnPantalla } from "./coste-en-el-recuadro";
import { SIN_RELEVOS } from "./relevo-en-la-ruta";

const c = (mas: Partial<CosteEnPantalla> = {}): CosteEnPantalla => ({ motivo: null, millas: 12.34, minutos: 31, cargaMax: 8, capacidad: 12, tarde: 0, peorMin: 0, sinPunto: false, ...mas });
/** Inventado: una orden por entrada, en una carretera recta; la ventana cierra a la hora que se diga. */
const ruta = (id: string, x: number, pallets = 2, cierra = 1080): EntradaDeOptimizar => ({
  paradas: [{ tipo: "P", ordenes: [id], tienda: "A" }, { tipo: "D", orden: id }], puntos: [{ lat: 40, lng: -100 }, { lat: 40, lng: -100 + x * 0.1 }],
  cambios: [pallets, -pallets], ventanas: [null, { abre: 480, cierra, estrecha: false }], servicios: [10, 10], base: { lat: 40, lng: -100 }, capacidad: 10, salidaMin: 480,
});

describe("el coste en la línea de cada chofer", () => {
  it("millas, minutos y la carga máxima contra el camión", () => {
    expect(textoDelCoste(c())).toEqual({ cifras: { en: "+12.3 mi · +31 min · peak 8/12", es: "+12.3 mi · +31 min · máx. 8/12" }, aviso: null });
  });
  it("cuántas paradas llegarían tarde y la peor, no una suma de minutos", () => {
    expect(textoDelCoste(c({ tarde: 1, peorMin: 46 })).aviso?.en).toBe("⚠ 1 late (46 min)");
    expect(textoDelCoste(c({ tarde: 3, peorMin: 60 })).aviso?.es).toBe("⚠ 3 tarde (la peor 60 min)");
  });
  it("es lo que se escribiría: las millas de `colocaEnLaRuta`; y cuenta a quien retrasa", () => {
    const nuevas = [{ id: "n", filas: ruta("n", -4, 2, 500) }];
    const x = costeConElChofer(nuevas, { clave: "Ana", ruta: ruta("1", 5) }, SIN_RELEVOS);
    expect(x.millas).toBeCloseTo(colocaEnLaRuta({ ruta: ruta("1", 5), nuevas, antesDe: SIN_RELEVOS }).colocadas[0].r.millasExtra, 5);
    expect(x.tarde).toBe(1);
  });
  it("quien no puede dice por qué", () => {
    const grande = [{ id: "g", filas: ruta("g", 3, 14) }];
    expect(textoDelCoste(costeConElChofer(grande, { clave: "Ana", ruta: ruta("1", 5) }, SIN_RELEVOS)).aviso?.en).toBe("✕ Over capacity: 14 of 10 pallets");
    expect(costeConElChofer(grande, { clave: "Ana", ruta: ruta("1", 5), bloqueada: true }, SIN_RELEVOS).motivo?.es).toBe("Ruta bloqueada");
  });
});

describe("en la pantalla", () => {
  const p = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8");
  it("solo añade cifras: ni reordena, ni recomienda, ni elige (D-346, D-395, D-421)", () => {
    expect(p).toContain("{opcionesDelRecuadro.map((o) => (");
    for (const x of ["ordenaPorCoste", ".dePaso"]) expect(p).not.toContain(x);
    expect(p).toContain("const conductorElegido = eleccionVigente(conductorPulsado, opcionesDelRecuadro);");
  });
  it("sale de la misma cuenta que coloca la orden", () => {
    expect(p).toContain("const { ruta, nuevas, antesDe } = paraMeterEnLaRuta(k, paraElCoste);");
    expect(p).toContain("costeConElChofer(nuevas, { clave: k, ruta,");
  });
});
