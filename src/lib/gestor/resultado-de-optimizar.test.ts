import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deshaceEsteOptimizar, etiquetaDeOptimizar, resultadoEnLaTarjeta } from "./resultado-de-optimizar";

type R = Parameters<typeof resultadoEnLaTarjeta>[0]["r"];
/** Inventado: solo lo que la línea lee. */
const m = (millas: number, minutos: number, esperaMin = 0, tarde = 0) =>
  ({ millas, minutos, esperaMin, tarde: Array.from({ length: tarde }, (_, i) => ({ orden: String(i), minutos: 10, estrecha: false })) }) as unknown as R["antes"];
const linea = (antes: R["antes"], despues: R["antes"], cambio = true, exacta = true, porCalles = true) =>
  resultadoEnLaTarjeta({ r: { cambio, antes, despues, exacta }, huella: "h", porCalles, detalle: { en: "", es: "" } });

describe("la línea que deja «Optimizar» en su tarjeta", () => {
  it("antes → después: millas, la jornada de la tarjeta (sin esperas) y las tardes", () => {
    const x = linea(m(169.1, 470, 24, 2), m(156.7, 440, 12, 1));
    expect(x.texto.en).toBe("169.1 → 156.7 mi (−12.4) · 7 h 26 min → 7 h 8 min (−18 min)");
    expect(x.tarde).toEqual({ en: "2 → 1 late", es: "2 → 1 tarde", queda: true });
    expect(linea(m(10, 60, 0, 2), m(9, 50)).tarde?.queda).toBe(false);
    expect(linea(m(10, 60), m(9, 50)).tarde).toBeNull();
  });
  it("sin cambio lo dice, y «mejor» solo cuando se probaron todos los órdenes", () => {
    expect(linea(m(10, 60), m(10, 60), false).texto.es).toBe("Ya está en su mejor orden · 10.0 mi · 1 h");
    expect(linea(m(10, 60), m(10, 60), false, false).texto.en).toBe("No better order found · 10.0 mi · 1 h");
  });
  it("con un relevo que sigue al revés no dice «mejor orden»: dice que se queda como está", () =>
    expect(resultadoEnLaTarjeta({ r: { cambio: false, antes: m(10, 60), despues: m(10, 60), exacta: true, relevosAlReves: ["b"] }, huella: "h", porCalles: true, detalle: { en: "", es: "" } }).texto.es).toBe("Se queda como está: relevo antes de su paso a · 10.0 mi · 1 h"));
  it("si se midió en línea recta, lo dice", () => expect(linea(m(10, 60), m(9, 50), true, true, false).texto.en).toMatch(/straight line$/));
  it("ofrece deshacer solo si ese Optimizar sigue siendo lo último", () => {
    expect(deshaceEsteOptimizar({ etiqueta: etiquetaDeOptimizar("Ana"), rutas: ["Ana"] }, "Ana", "Ana")).toBe(true);
    expect(deshaceEsteOptimizar({ etiqueta: { en: "Move stop" }, rutas: ["Ana"] }, "Ana", "Ana")).toBe(false);
    expect(deshaceEsteOptimizar(undefined, "Ana", "Ana")).toBe(false);
  });
});

describe("en la pantalla", () => {
  const p = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8");
  it("el movimiento se llama como lo busca «Deshacer»", () => {
    expect(p).toContain("{ en: `Optimize ${laneLabel(laneKey)}`, es: `Optimizar ${laneLabel(laneKey)}` }))) return;");
    expect(etiquetaDeOptimizar("X")).toEqual({ en: "Optimize X", es: "Optimizar X" });
  });
  it("se va en cuanto la ruta es otra, y ningún aviso enseña las claves de las reglas", () => {
    expect(p).toContain("if (!hecho || hecho.huella !== huellaDeLaLane(u.key)) return null;");
    for (const x of p.match(/notify\([^\n]*/g) ?? []) expect(x).not.toMatch(/\$\{notaDeReglas\(/);
  });
});
