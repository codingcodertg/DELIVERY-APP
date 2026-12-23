import { describe, expect, it } from "vitest";
import { escrituraDeLaLista, type ParadaDeLaLista } from "@/lib/lista-unica";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { costeConElChofer } from "@/lib/gestor/coste-en-el-recuadro";
import { colocaEnLaRuta } from "@/lib/gestor/coloca-en-la-ruta";
import { lecturaDeLaRuta } from "@/lib/route-plan/lectura-de-ruta";
import { puestoEn } from "@/lib/mover-parada";
import { SIN_RELEVOS } from "@/lib/gestor/relevo-en-la-ruta";
import { reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";

/** Rutas inventadas al azar (de la revisión adversaria del 2026-12-22): lo que promete la colocación es lo que se guarda. */
let s = 1; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const en = (x: number, y: number) => ({ lat: 40 + y * 0.05, lng: -100 + x * 0.05 });
const T: Record<string, { lat: number; lng: number }> = { A: en(0, 0), B: en(5, 1), C: en(9, 3), E: en(4, 8) };
interface O { id: string; de: string; p: { lat: number; lng: number } | null; pallets: number; w: [number, number] | null }
const nuevaO = (id: string): O => ({ id, de: "ABCE"[Math.floor(rnd() * 4)], p: en(rnd() * 12, rnd() * 9), pallets: Math.round((0.5 + rnd() * 5) * 4) / 4, w: rnd() < 0.4 ? [510 + Math.floor(rnd() * 200), 720 + Math.floor(rnd() * 240)] : null });
const entrada = (f: ["P" | "D", O][], cap: number | null = 10): EntradaDeOptimizar => ({
  paradas: f.map(([t, x]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [x.id], tienda: x.de } : { tipo: "D", orden: x.id })),
  puntos: f.map(([t, x]) => (t === "P" ? T[x.de] : x.p)), cambios: f.map(([t, x]) => (t === "P" ? 1 : -1) * x.pallets),
  ventanas: f.map(([t, x]) => (t === "D" && x.w ? { abre: x.w[0], cierra: x.w[1], estrecha: x.w[1] - x.w[0] <= 120 } : null)),
  servicios: f.map(() => 12), cargasFijas: f.map(([t]) => (t === "P" ? 10 : null)), base: T.A, capacidad: cap, salidaMin: 480,
});
const clave = (p: ParadaDeLaLista) => (p.tipo === "P" ? "P" + p.ordenes.join("+") : "D" + p.orden);
const ruta = (n: number, pref = "r") => { const os = Array.from({ length: n }, (_, i) => nuevaO(pref + i)); const f: ["P" | "D", O][] = [];
  for (let i = 0; i < n; i += 3) { const g = os.slice(i, i + 3); g.forEach((o) => f.push(["P", o])); g.forEach((o) => f.push(["D", o])); } return { os, f }; };

describe("fuzz: insertar", () => {
  it("600 rutas: lo que estaba no se mueve, P antes que D, sin repetidos, guardado = leido, prometido = medido, sin exceso nuevo", () => {
    const malas: string[] = [];
    for (let k = 0; k < 600; k++) {
      const { os, f } = ruta(Math.floor(rnd() * 9)); const nn = 1 + Math.floor(rnd() * 4);
      const no = Array.from({ length: nn }, (_, i) => nuevaO("n" + i)); if (rnd() < 0.1) no[0].p = null; if (rnd() < 0.1) no[nn - 1].pallets = 14;
      // alguna de la ruta ya va en el camion (solo D)
      const f2 = rnd() < 0.3 && f.length ? f.filter(([t, x]) => !(t === "P" && x.id === "r0")) : f;
      const r0 = entrada(f2); const nuevas = no.map((o) => ({ id: o.id, filas: entrada([["P", o], ["D", o]]) }));
      const c = colocaEnLaRuta({ ruta: r0, nuevas, antesDe: SIN_RELEVOS });
      const out = c.paradas.map(clave), viejas = r0.paradas.map(clave);
      if (out.filter((x) => viejas.includes(x)).join() !== viejas.join()) malas.push(k + " movio");
      if (new Set(out).size !== out.length || out.length !== viejas.length + 2 * nn) malas.push(k + " filas " + out.length);
      for (const o of no) if (out.indexOf("P" + o.id) > out.indexOf("D" + o.id)) malas.push(k + " PD");
      const todas = [...os, ...no];
      const e = escrituraDeLaLista(c.paradas, 0);
      const leida = lecturaDeLaRuta(e.ids.map((id, i) => { const o = todas.find((x) => x.id === id)!; return { id, store: o.de, est_pallets: o.pallets, route_seq: puestoEn(0, i), pickup_seq: e.pickupSeqById[id] ?? null, load_no: null, stage: "ready" }; }).reverse() as never, 10, null).paradas.map(clave).filter((x) => out.includes(x));
      if (leida.join() !== out.join()) malas.push(k + " leida " + leida.join() + " / " + out.join());
      if (c.colocadas.length) {
        const m = mideLaLista(c.colocadas[c.colocadas.length - 1].r.entrada), a = mideLaLista(r0);
        const cost = costeConElChofer(nuevas, { clave: "x", ruta: r0 }, SIN_RELEVOS);
        if (!c.alFinal.length && Math.abs(cost.millas - (m.centiMillas - a.centiMillas) / 100) > 0.011) malas.push(k + " millas");
        if (!c.alFinal.length && m.exceso > a.exceso + 1e-9) malas.push(k + " exceso");
        const suma = c.colocadas.reduce((x, y) => x + y.r.millasExtra, 0);
        if (!c.alFinal.length && Math.abs(suma - cost.millas) > 0.05) malas.push(k + " suma " + suma + " " + cost.millas);
      }
      if (reglasDeLaEntrada(r0).length === 0 && !c.alFinal.length && c.colocadas.length && reglasDeLaEntrada(c.colocadas[c.colocadas.length - 1].r.entrada).length) malas.push(k + " regla");
    }
    expect(malas).toEqual([]);
  }, 120000);
});

describe("capacidad rara", () => {
  const pone = (cap: number | null) => {
    s = 7; const { f } = ruta(4); const o = nuevaO("n0"), nuevas = [{ id: "n0", filas: entrada([["P", o], ["D", o]], cap) }];
    return { r: colocaEnLaRuta({ ruta: entrada(f, cap), nuevas, antesDe: SIN_RELEVOS }), c: costeConElChofer(nuevas, { clave: "x", ruta: entrada(f, cap) }, SIN_RELEVOS) };
  };
  // En todo el motor, 0 y vacío son «capacidad sin poner»: no se inventa un tope.
  it.each([0, null])("capacidad %s: se coloca y el recuadro da su coste", (cap) => { const { r, c } = pone(cap); expect(r.alFinal).toEqual([]); expect(c.motivo).toBeNull(); });
});
