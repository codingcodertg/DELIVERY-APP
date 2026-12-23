import { describe, expect, it } from "vitest";
import { violacionesNuevas } from "@/lib/auto-optimiza-la-ruta";
import { colocaEnLaRuta, colocaPorTramos } from "@/lib/gestor/coloca-en-la-ruta";
import { colocaLento } from "@/lib/gestor/coloca-lento.fixture";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { entradaEnOrden, reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";
import { vigilaLasReglas } from "@/lib/reglas-rapidas";
import type { EntradaDeOptimizar, TramoDeRuta } from "@/lib/optimiza-la-ruta";

/** Rutas inventadas al azar, con semilla: colocar deprisa da LO MISMO que la cuenta de antes, orden por orden y minuto por minuto. */
type Pt = { lat: number; lng: number };
const en = (x: number, y: number): Pt => ({ lat: 40 + y * 0.05, lng: -100 + x * 0.05 });
const T: Record<string, Pt> = { A: en(0, 0), B: en(5, 1), C: en(9, 3), E: en(4, 8) };
interface O { id: string; de: string; a: Pt | null; pallets: number; w: [number, number] | null; desde: number | null; regresa: boolean }
type Fila = ["P" | "D", O];
const azar = (semilla: number) => { let s = semilla; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; };

/** Las recogidas seguidas en la misma tienda, en UNA fila con varias órdenes, como puede traerlas una lista guardada. */
function juntaRecogidas(e: EntradaDeOptimizar): EntradaDeOptimizar {
  const grupos: number[][] = [];
  e.paradas.forEach((p, i) => {
    const a = e.paradas[i - 1];
    if (p.tipo === "P" && a?.tipo === "P" && a.tienda === p.tienda) grupos[grupos.length - 1].push(i); else grupos.push([i]);
  });
  const una = <X,>(xs: readonly X[]) => grupos.map((g) => xs[g[0]]);
  return {
    ...e, puntos: una(e.puntos), ventanas: una(e.ventanas!), recogidaDesde: una(e.recogidaDesde!), servicios: una(e.servicios!), cargasFijas: una(e.cargasFijas!), regresos: una(e.regresos!),
    cambios: grupos.map((g) => g.reduce((s, i) => s + (e.cambios[i] ?? 0), 0)),
    paradas: grupos.map((g) => { const p = e.paradas[g[0]]; return p.tipo === "P" ? { ...p, ordenes: g.flatMap((i) => (e.paradas[i] as typeof p).ordenes) } : p; }),
  };
}

function caso(k: number) {
  const r = azar(1000 + k * 7919), entre = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const capacidad = r() < 0.05 ? null : entre(6, 14);
  const orden = (id: string): O => {
    const abre = 510 + entre(0, 200);
    return {
      id, de: "ABCE"[entre(0, 3)], a: r() < 0.25 ? T["ABCE"[entre(0, 3)]] : en(r() * 12, r() * 9), pallets: entre(2, 20) / 4,
      w: r() < 0.5 ? [abre, abre + entre(30, 300)] : null, desde: r() < 0.1 ? entre(500, 700) : null, regresa: r() < 0.05,
    };
  };
  const viejas = Array.from({ length: entre(0, 12) }, (_, i) => orden("r" + i)), nuevas = Array.from({ length: entre(1, 7) }, (_, i) => orden("n" + i));
  if (r() < 0.12) nuevas[0].a = null;
  if (r() < 0.3) for (let i = entre(1, 3); i > 0 && i <= nuevas.length; i--) nuevas[nuevas.length - i].pallets = 15;
  // Dos sitios a centímetros: misma clave a cinco decimales, coordenadas distintas.
  if (k % 5 === 0 && viejas[0]?.a) nuevas[0].a = { lat: viejas[0].a.lat + 1e-7, lng: viejas[0].a.lng };
  // Relevos: a entrega en la tienda donde b recoge. Cualquiera de los dos puede estar ya en la ruta; a veces, en cadena.
  const antesDe = new Map<string, string>(), todas = [...viejas, ...nuevas];
  if (k % 3 === 0 && todas.length > 2) for (let v = entre(1, 2); v > 0; v--) {
    const i = entre(0, todas.length - 2), j = entre(i + 1, todas.length - 1), alReves = i >= viejas.length && r() < 0.5;
    const a = alReves ? todas[j] : todas[i], b = alReves ? todas[i] : todas[j];
    if (!a.a || antesDe.has(b.id) || antesDe.get(a.id) === b.id) continue;
    a.a = T[b.de];
    antesDe.set(b.id, a.id);
  }
  const filas: Fila[] = [];
  for (let i = 0; i < viejas.length; ) {
    const g = viejas.slice(i, i + entre(1, 4));
    i += g.length;
    // Una de cada tanto ya va en el camión: solo su entrega.
    g.forEach((o) => { if (r() > 0.06) filas.push(["P", o]); });
    (r() < 0.3 ? [...g].reverse() : g).forEach((o) => filas.push(["D", o]));
  }
  // Tiempos «por calles», no simétricos, o ninguno (línea recta).
  const puntos = [...Object.values(T), ...todas.flatMap((o) => (o.a ? [o.a] : []))].map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`);
  const tiempos: Record<string, Record<string, TramoDeRuta>> = {};
  if (r() < 0.4) for (const x of puntos) { tiempos[x] = {}; for (const y of puntos) if (r() < 0.95) { const m = entre(2, 50); tiempos[x][y] = { minutos: m, millas: m * 0.6 + entre(0, 9) / 10 }; } }
  const base = r() < 0.9 ? T.A : null, fin = r() < 0.2 ? null : undefined;
  const entrada = (f: Fila[]): EntradaDeOptimizar => ({
    paradas: f.map(([t, x]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [x.id], tienda: x.de } : { tipo: "D", orden: x.id })),
    puntos: f.map(([t, x]) => (t === "P" ? T[x.de] : x.a)), cambios: f.map(([t, x]) => (t === "P" ? 1 : -1) * x.pallets),
    ventanas: f.map(([t, x]) => (t === "D" && x.w ? { abre: x.w[0], cierra: x.w[1], estrecha: x.w[1] - x.w[0] <= 120 } : null)),
    recogidaDesde: f.map(([t, x]) => (t === "P" ? x.desde : null)), servicios: f.map(() => 12), cargasFijas: f.map(([t]) => (t === "P" ? 10 : null)),
    regresos: f.map(([t, x]) => (t === "D" && x.regresa ? { punto: T[x.de], pallets: 1, servicio: 5 } : null)),
    base, ...(fin === null ? { fin } : {}), capacidad, salidaMin: 480, tiempos,
  });
  return { ruta: k % 4 === 1 ? juntaRecogidas(entrada(filas)) : entrada(filas), nuevas: nuevas.map((o) => ({ id: o.id, filas: entrada([["P", o], ["D", o]]) })), antesDe };
}

describe("colocar deprisa no cambia nada", () => {
  it("900 rutas al azar: la misma lista, las mismas cifras y las mismas que no caben", () => {
    const vistos = { filaDeVarias: 0, relevo: 0, alFinal: 0, variasAlFinal: 0, limpias: 0, tarde: 0 };
    for (let k = 0; k < 900; k++) {
      const c = caso(k), rapido = colocaEnLaRuta(c);
      expect(rapido, "caso " + k).toStrictEqual(colocaLento(c));
      if (c.ruta.paradas.some((p) => p.tipo === "P" && p.ordenes.length > 1)) vistos.filaDeVarias++;
      if (c.antesDe.size) vistos.relevo++;
      if (rapido.alFinal.length) vistos.alFinal++; else vistos.limpias++;
      if (rapido.alFinal.length > 1) vistos.variasAlFinal++;
      if (rapido.colocadas.some((x) => x.r.despues.tarde.length)) vistos.tarde++;
    }
    // Que el azar de verdad pase por los casos difíciles.
    expect(Math.min(...Object.values(vistos)), JSON.stringify(vistos)).toBeGreaterThan(50);
  }, 240_000);
  it("por tramos, soltando la pantalla, da lo mismo que de una vez", async () => {
    for (let k = 0; k < 60; k++) expect(await colocaPorTramos(caso(k)), "caso " + k).toStrictEqual(colocaEnLaRuta(caso(k)));
  }, 60_000);
  it("las reglas rápidas dicen el mismo sí o no que el validador, en TODOS los puestos de 400 rutas", () => {
    let si = 0, no = 0;
    for (let k = 0; k < 600; k++) {
      if (k % 3 === 0) continue; // sin relevos: la espera de cada paso b ya la prueba la de arriba
      const { ruta, nuevas: [n] } = caso(k), e = colocaEnLaRuta({ ruta, nuevas: [n], antesDe: new Map() }).colocadas[0]?.r.entrada;
      if (!e) continue;
      const [P, D] = n.filas.paradas, quedan = e.paradas.filter((p) => p !== P && p !== D), deAntes = reglasDeLaEntrada(ruta);
      const vigila = vigilaLasReglas(e, e.paradas, deAntes);
      for (let i = 0; i <= quedan.length; i++) for (let j = i; j <= quedan.length; j++) {
        const lista = [...quedan.slice(0, i), P, ...quedan.slice(i, j), D, ...quedan.slice(j)];
        const rompe = violacionesNuevas(deAntes, reglasDeLaEntrada(entradaEnOrden(e, lista))).length > 0;
        if (vigila(lista.map((p) => e.paradas.indexOf(p))) !== rompe) throw new Error(`caso ${k}, puestos ${i} y ${j}: el validador dice ${rompe}`);
        if (rompe) si++; else no++;
      }
    }
    expect(Math.min(si, no)).toBeGreaterThan(1000);
  }, 120_000);
});
