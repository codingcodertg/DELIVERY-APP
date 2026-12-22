import { describe, expect, it } from "vitest";
import type { ParadaDeLaLista } from "./lista-unica";
import { noEsPeor, optimizaSinEmpeorar, reglasDeLaEntrada } from "./optimiza-sin-empeorar";
import type { EntradaDeOptimizar } from "./optimiza-la-ruta";
import { violacionesNuevas } from "./auto-optimiza-la-ruta";

/**
 * motor-12 · «🧭 Optimizar» en una ruta larga y desordenada. La búsqueda encontraba un orden mucho más corto que rompía una
 * regla de tienda, y la pantalla lo rechazaba entero: no se optimizaba nada. Ahora se repara y se afina dentro de las reglas.
 * Rutas inventadas: tiendas y clientes en una cuadrícula, sin ningún dato real.
 */
function rutaInventada(semilla: number, n: number): EntradaDeOptimizar {
  let s = semilla;
  const azar = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const TIENDAS = Array.from({ length: 5 }, (_, i) => ({ lat: 40 + Math.floor(azar() * 40) / 100, lng: -100 + i * 0.15 }));
  const paradas: ParadaDeLaLista[] = [], puntos: { lat: number; lng: number }[] = [], cambios: number[] = [], servicios: number[] = [], cargasFijas: number[] = [];
  const ventanas: ({ abre: number; cierra: number; estrecha: boolean } | null)[] = [];
  for (let k = 0; k < n; k++) {
    const o = Math.floor(azar() * 5), aTienda = azar() < 0.6, pallets = 1 + Math.floor(azar() * 4);
    const d = aTienda ? TIENDAS[(o + 1 + Math.floor(azar() * 4)) % 5] : { lat: 40 + azar() * 0.4, lng: -100 + azar() * 0.6 };
    paradas.push({ tipo: "P", ordenes: ["o" + k], tienda: "T" + o }, { tipo: "D", orden: "o" + k });
    puntos.push(TIENDAS[o], d); cambios.push(pallets, -pallets); servicios.push(pallets, 12 + pallets); cargasFijas.push(18, 0);
    ventanas.push(null, { abre: 510, cierra: 1050, estrecha: false });
  }
  return { paradas, puntos, cambios, servicios, cargasFijas, ventanas, base: TIENDAS[0], capacidad: 10, salidaMin: 480 } as EntradaDeOptimizar;
}
/** Con la 9, el orden que elegía la búsqueda rompía una regla de tienda y la pantalla lo rechazaba; las otras salían ya limpias. */
const SEMILLAS = [9, 3, 21];

describe("Optimizar una ruta larga no se pierde por una regla de tienda (motor-12)", () => {
  it.each(SEMILLAS)("semilla %i: mejora, sin ninguna regla nueva rota y sin empeorar nada", (semilla) => {
    const e = rutaInventada(semilla, 12);
    const r = optimizaSinEmpeorar(e);
    expect(r.cambio).toBe(true);
    expect(violacionesNuevas(reglasDeLaEntrada(e), r.reglas.violaciones)).toEqual([]);
    expect(noEsPeor(r.antes, r.despues)).toBe(true);
    expect(r.despues.millas).toBeLessThan(r.antes.millas);
    // Las mismas paradas, y ninguna entrega antes que su recogida.
    expect(new Set(r.paradas)).toEqual(new Set(e.paradas));
    const recogidas = new Set<string>();
    for (const p of r.paradas) { if (p.tipo === "P") p.ordenes.forEach((x) => recogidas.add(x)); else expect(recogidas.has(p.orden)).toBe(true); }
  }, 60_000);
  it("la misma ruta da siempre el mismo orden", () => {
    const e = rutaInventada(SEMILLAS[0], 12);
    expect(optimizaSinEmpeorar(e).paradas).toEqual(optimizaSinEmpeorar(e).paradas);
  }, 60_000);
});
