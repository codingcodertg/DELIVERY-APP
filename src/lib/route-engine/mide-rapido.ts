import {
  aCentesimas, bloqueDe, desconocidoMil, entregaFueraDeZona, MINUTOS_POR_ORDEN_EN_BALANCE, PESO_DE_ZONA_POR_DEFECTO, pesoDeRecogida,
  recogidaFueraDeZona, type Contexto,
} from "./evalua";
import type { ChoferEntrada, ParadaRef, RutaEvaluada } from "./types";

/**
 * La misma cuenta que `evaluaRuta` + `costeDeRutas`, sin crear objetos (motor-12). SOLO para elegir hueco: el motor prueba
 * millones de secuencias y de casi todas le basta con saber «rompe algo» o «no gana». La que gana se vuelve a medir con
 * `evaluaRuta`, que sigue siendo la única que pone las horas, las cargas y las violaciones del plan.
 *
 * No aproxima nada: elige EXACTAMENTE el mismo hueco. `mide-rapido.test.ts` lo compara con la búsqueda larga, y cualquier regla
 * nueva de `evaluaRuta` tiene que entrar también aquí. Si algo del día se sale de lo que sabe medir (una orden sin punto, un
 * peso negativo), dice `null` y el motor usa la larga.
 */
export interface MedidorRapido {
  /** Cuántas paradas lleva medidas: el reloj del motor, que no depende del aparato. */
  pasos(): number;
  /** El mejor hueco de la orden en la ruta de ese chofer: dónde va su P y su D en `base` (`p: -1`, ya recogida), y el coste del plan con ella. `undefined`: ninguno. `null`: no sabe. */
  mejorHueco(orden: string, chofer: string, base: readonly ParadaRef[], desde: number, rutas: Iterable<RutaEvaluada>): { p: number; d: number; total: number } | null | undefined;
}

type Tramo = { minutos: number; millas: number } | undefined;
const milesimas = (w: number): number => Math.round((Number.isFinite(w) ? w : 0) * 1000);

export function creaMedidorRapido(ctx: Contexto, choferes: readonly ChoferEntrada[], adelantoDe: (prioridad: string) => number): MedidorRapido {
  const { parametros } = ctx, { pesos } = parametros;
  const ordenes = [...ctx.ordenes.values()], N = ordenes.length;
  const num = new Map(ordenes.map((o, i) => [o.id, i]));
  const lugares = new Map<string, number>();
  const lugar = (p: string | null | undefined): number => { if (!p) return -1; let i = lugares.get(p); if (i === undefined) { i = lugares.size; lugares.set(p, i); } return i; };
  const orig = new Int32Array(N), dest = new Int32Array(N), pal = new Int32Array(N), servP = new Float64Array(N), fija = new Float64Array(N), servD = new Float64Array(N);
  const desdeP = new Float64Array(N), abre = new Float64Array(N), cierra = new Float64Array(N), adel = new Float64Array(N);
  const estrecha = new Uint8Array(N), builder = new Uint8Array(N), hecha = new Uint8Array(N), raro = new Uint8Array(N);
  ordenes.forEach((o, i) => {
    orig[i] = lugar(o.origen); dest[i] = lugar(o.destino); pal[i] = aCentesimas(o.pallets);
    servP[i] = Math.max(0, Math.round(o.servicioRecogidaMin)); fija[i] = Math.round(o.cargaFijaMin ?? 0); servD[i] = Math.max(0, Math.round(o.servicioEntregaMin));
    desdeP[i] = o.recogidaDesde != null && Number.isFinite(o.recogidaDesde) ? o.recogidaDesde : -Infinity;
    abre[i] = o.ventana ? o.ventana[0] : -Infinity; cierra[i] = o.ventana ? o.ventana[1] : Infinity;
    estrecha[i] = o.estrecha ? 1 : 0; builder[i] = o.builder ? 1 : 0; hecha[i] = o.recogidaHecha ? 1 : 0;
    adel[i] = adelantoDe(o.prioridad ?? "");
    raro[i] = dest[i] < 0 || (orig[i] < 0 && !o.recogidaHecha) || !Number.isFinite(servP[i] + servD[i] + fija[i]) ? 1 : 0;
  });
  const deChofer = new Map(choferes.map((c) => [c.id, {
    c, base: lugar(c.base), fin: c.vuelveABase ? lugar(c.fin ?? c.base) : -1, cap: aCentesimas(c.capacidad), conZonas: !!c.zonas?.length,
    zE: Int32Array.from(ordenes, (o) => (ctx.zonasReclamadas ? entregaFueraDeZona(c, o, ctx.zonasReclamadas) : 0)),
    zR: Int32Array.from(ordenes, (o) => (ctx.zonasReclamadas ? recogidaFueraDeZona(c, o, ctx.zonasReclamadas) : 0)),
    hist: Float64Array.from(ordenes, (o) => desconocidoMil(c, o)),
    ajena: Uint8Array.from(ordenes, (o) => (o.choferFijado && o.choferFijado !== c.id ? 1 : 0)),
  }]));
  type DelChofer = NonNullable<ReturnType<typeof deChofer.get>>;
  const L = lugares.size, nombres = [...lugares.keys()];
  const min = new Float64Array(L * L), cmi = new Float64Array(L * L);
  const hayHoras = !!ctx.porHora;
  const porHora: (Readonly<Record<number, Tramo>> | undefined)[] = [];
  for (let a = 0; a < L; a++) for (let b = 0; b < L; b++) {
    if (a === b) continue;
    const k = a * L + b, t: Tramo = ctx.matriz[nombres[a]]?.[nombres[b]];
    if (t && Number.isFinite(t.minutos) && Number.isFinite(t.millas)) { min[k] = Math.round(t.minutos); cmi[k] = aCentesimas(t.millas); } else min[k] = NaN;
    if (hayHoras) porHora[k] = ctx.porHora?.[nombres[a]]?.[nombres[b]] as Readonly<Record<number, Tramo>> | undefined;
  }
  const wB = 100 * milesimas(pesos.builder), wM = 100 * milesimas(pesos.manejo), wMi = milesimas(pesos.millas), wT = 100 * milesimas(pesos.tarde), wBal = 100 * milesimas(pesos.balance);
  const wZ = 100 * milesimas(pesos.zona ?? PESO_DE_ZONA_POR_DEFECTO), wR = 100 * milesimas(pesoDeRecogida(pesos)), wH = milesimas(pesos.historia ?? 0);
  const sabe = [wB, wM, wMi, wT, wBal, wZ, wR, wH].every((w) => w >= 0);
  const porOrdenes = parametros.balancePor === "ordenes", tope = parametros.topeTardeAnchaMin, recarga = parametros.recargaMinimaMin;

  /** Lo que se sabe de una ruta justo ANTES de una parada. Se guarda para no volver a medir el principio, que es igual en miles de pruebas. */
  const V = 0, CARGA = 1, RELOJ = 2, MANEJO = 3, MI = 4, TARDE = 5, BU = 6, Z = 7, ZR = 8, H = 9, AD = 10, ENTREGAS = 11, CAMPOS = 12;
  let pasos = 0;
  // Lo último que midió `mide`.
  let rTotal = 0, rAdelanto = 0, rFin = 0, rViola = 0, rHasta = 0;
  type Sumas = { b: number; m: number; mi: number; t: number; z: number; r: number; h: number; max: number; min: number; n: number };

  /**
   * Mide `seq` (2·orden + 1 si es entrega) desde la parada `k0`, partiendo del estado guardado en `est`. `false` en cuanto pasa de
   * `toleradas` violaciones o ya no puede bajar de `cota`. Con `graba`, apunta el estado antes de cada parada y no cierra la ruta;
   * `rHasta` es la última parada con estado. `seq` llega bien formada: cada entrega detrás de su recogida, una vez cada una.
   */
  const mide = (ch: DelChofer, seq: Int32Array, n: number, k0: number, est: Float64Array, toleradas: number, cota: number, s: Sumas, graba: Float64Array | null): boolean => {
    const { c, cap } = ch, e = k0 * CAMPOS;
    let viola = est[e + V], carga = est[e + CARGA], reloj = est[e + RELOJ], manejo = est[e + MANEJO], mi = est[e + MI], tarde = est[e + TARDE];
    let bu = est[e + BU], z = est[e + Z], zr = est[e + ZR], h = est[e + H], ad = est[e + AD], entregas = est[e + ENTREGAS];
    rHasta = k0;
    if (viola > toleradas || wB * (s.b + bu) + wM * (s.m + manejo) + wMi * (s.mi + mi) + wT * (s.t + tarde) > cota) return false;
    let tipoAntes = k0 ? seq[k0 - 1] & 1 : -1;
    let puntoAntes = k0 ? (tipoAntes ? dest : orig)[seq[k0 - 1] >> 1] : -1;
    let sitio = k0 ? puntoAntes : ch.base;
    const vaA = (b: number): boolean => {
      if (sitio === b) return true;
      const k = sitio * L + b;
      let tm = min[k], tc = cmi[k];
      const t = hayHoras ? porHora[k]?.[bloqueDe(reloj)] : undefined;
      if (t) { if (!Number.isFinite(t.minutos) || !Number.isFinite(t.millas)) return false; tm = Math.round(t.minutos); tc = aCentesimas(t.millas); }
      if (Number.isNaN(tm)) return false;
      manejo += tm; mi += tc; reloj += tm;
      return true;
    };
    for (let k = k0; ; k++) {
      if (graba) {
        const g = k * CAMPOS;
        graba[g + V] = viola; graba[g + CARGA] = carga; graba[g + RELOJ] = reloj; graba[g + MANEJO] = manejo; graba[g + MI] = mi; graba[g + TARDE] = tarde;
        graba[g + BU] = bu; graba[g + Z] = z; graba[g + ZR] = zr; graba[g + H] = h; graba[g + AD] = ad; graba[g + ENTREGAS] = entregas;
        rHasta = k;
      }
      if (k >= n) break;
      pasos++;
      const o = seq[k] >> 1, tipo = seq[k] & 1, punto = tipo ? dest[o] : orig[o];
      if (ch.ajena[o] && ++viola > toleradas) return false;
      if (!vaA(punto) && ++viola > toleradas) return false;
      if (tipo === 0) {
        let servicio = 0;
        if (puntoAntes !== punto || tipoAntes !== 0) {
          let suma = 0, f = 0;
          for (let j = k; j < n && (seq[j] & 1) === 0 && orig[seq[j] >> 1] === punto; j++) { const y = seq[j] >> 1; suma += servP[y]; if (fija[y] > f) f = fija[y]; }
          servicio = Math.max(recarga, f + suma);
        }
        if (reloj < desdeP[o]) reloj = desdeP[o];
        carga += pal[o];
        if (carga > cap && ++viola > toleradas) return false;
        reloj += servicio;
      } else {
        if (reloj < abre[o]) reloj = abre[o];
        const t = reloj - cierra[o];
        if (t > 0) { tarde += t; if ((estrecha[o] || t > tope) && ++viola > toleradas) return false; }
        if (builder[o]) bu += reloj - c.entrada;
        if (ch.conZonas) { z += ch.zE[o] + ch.zR[o]; zr += ch.zR[o]; }
        h += ch.hist[o];
        ad += adel[o] * reloj;
        carga -= pal[o]; entregas++;
        reloj += servD[o];
        // Lo que queda solo suma: si ya pasa de la mejor, no puede ganar ni empatar.
        if (wB * (s.b + bu) + wM * (s.m + manejo) + wMi * (s.mi + mi) + wT * (s.t + tarde) > cota) return false;
      }
      sitio = punto; puntoAntes = punto; tipoAntes = tipo;
    }
    if (graba) return true;
    if (n > 0 && c.vuelveABase && !vaA(ch.fin) && ++viola > toleradas) return false;
    if (reloj > c.salida && ++viola > toleradas) return false;
    const dura = porOrdenes ? entregas * MINUTOS_POR_ORDEN_EN_BALANCE : n > 0 ? reloj - c.entrada : 0;
    const balance = s.n > 0 ? Math.max(0, s.max, dura) - Math.min(s.min, dura) : 0;
    const Zt = s.z + z, R = s.r + zr;
    rTotal = wB * (s.b + bu) + wM * (s.m + manejo) + wMi * (s.mi + mi) + wT * (s.t + tarde) + wBal * balance + wZ * (Zt - R) + wR * R + Math.round((wH * (s.h + h)) / 10);
    rAdelanto = ad; rFin = reloj; rViola = viola;
    return true;
  };

  /** Antes de `k` puede haber recogidas seguidas en una tienda, cuya carga depende de cuántas son: se vuelve al principio de ellas. */
  const alInicioDeLaVisita = (seq: Int32Array, k: number): number => { while (k > 0 && (seq[k - 1] & 1) === 0) k--; return k; };
  const subida = new Uint8Array(N), bajada = new Uint8Array(N);
  let estBase = new Float64Array(66 * CAMPOS), estConP = new Float64Array(66 * CAMPOS);
  let seq = new Int32Array(64), baseN = new Int32Array(64);
  return {
    pasos: () => pasos,
    mejorHueco(orden, chofer, base, desde, rutas) {
      const ch = deChofer.get(chofer), o = num.get(orden), n = base.length;
      if (!sabe || !ch || o === undefined || raro[o]) return null;
      if (seq.length < n + 2) {
        seq = new Int32Array(2 * n + 2); baseN = new Int32Array(2 * n + 2);
        estBase = new Float64Array((2 * n + 4) * CAMPOS); estConP = new Float64Array((2 * n + 4) * CAMPOS);
      }
      // La base tiene que venir bien formada (y sin la orden que se coloca); si no, que la mida la búsqueda larga.
      subida.fill(0); bajada.fill(0);
      let carga0 = 0, abordo = 0;
      for (let k = 0; k < n; k++) {
        const y = num.get(base[k].orden);
        if (y === undefined || y === o || raro[y] || bajada[y]) return null;
        if (base[k].tipo === "D") { if (hecha[y]) carga0 += pal[y]; else if (!subida[y]) return null; else abordo--; bajada[y] = 1; baseN[k] = 2 * y + 1; }
        else { if (hecha[y] || subida[y]) return null; subida[y] = 1; abordo++; baseN[k] = 2 * y; }
      }
      if (abordo) return null;
      const arranca = (carga: number) => { estBase.fill(0, 0, CAMPOS); estBase[V] = carga > ch.cap ? 1 : 0; estBase[CARGA] = carga; estBase[RELOJ] = ch.c.entrada; };
      const s: Sumas = { b: 0, m: 0, mi: 0, t: 0, z: 0, r: 0, h: 0, max: 0, min: Infinity, n: 0 };
      for (const r of rutas) {
        if (r.chofer === chofer) continue;
        s.b += r.builderMin; s.m += r.manejoMin; s.mi += aCentesimas(r.millas); s.t += r.tardeMin; s.z += r.fueraDeZona ?? 0; s.r += r.recogidasFueraDeZona ?? 0; s.h += r.historiaMil ?? 0; s.n++;
        const carga = porOrdenes ? r.paradas.reduce((x, p) => x + (p.tipo === "D" ? 1 : 0), 0) * MINUTOS_POR_ORDEN_EN_BALANCE : r.duracionMin;
        if (carga > s.max) s.max = carga;
        if (carga < s.min) s.min = carga;
      }
      for (let k = 0; k < n; k++) seq[k] = baseN[k];
      arranca(carga0);
      mide(ch, seq, n, 0, estBase, Infinity, Infinity, s, null);
      const toleradas = rViola;
      let hay = false, p = -1, d = -1, total = Infinity, adelanto = 0, fin = 0;
      const prueba = (i: number, j: number, m: number, k0: number, est: Float64Array) => {
        if (!mide(ch, seq, m, k0, est, toleradas, total, s, null)) return;
        if (!hay || rTotal < total || (rTotal === total && (rAdelanto < adelanto || (rAdelanto === adelanto && rFin < fin)))) { hay = true; p = i; d = j; total = rTotal; adelanto = rAdelanto; fin = rFin; }
      };
      // El mismo recorrido que la búsqueda larga: de atrás hacia delante, y entre iguales gana el primero que se probó.
      const D = 2 * o + 1;
      if (hecha[o]) arranca(carga0 + pal[o]);
      mide(ch, seq, n, 0, estBase, toleradas, Infinity, s, estBase);
      const hastaBase = rHasta;
      if (hecha[o]) {
        seq[n] = D;
        for (let j = n; j >= desde; j--) {
          if (j < n) { seq[j + 1] = baseN[j]; seq[j] = D; }
          const k0 = alInicioDeLaVisita(baseN, j);
          if (k0 <= hastaBase) prueba(-1, j, n + 1, k0, estBase);
        }
      } else {
        for (let i = n; i >= desde; i--) {
          const kP = alInicioDeLaVisita(baseN, i);
          if (kP > hastaBase) continue;
          for (let x = 0; x < i; x++) seq[x] = baseN[x];
          seq[i] = 2 * o;
          for (let x = i; x < n; x++) seq[x + 1] = baseN[x];
          // La ruta con la recogida puesta y la entrega todavía no: de aquí parte cada sitio de la entrega.
          estConP.set(estBase.subarray(kP * CAMPOS, (kP + 1) * CAMPOS), kP * CAMPOS);
          mide(ch, seq, n + 1, kP, estConP, toleradas, total, s, estConP);
          const hasta = rHasta;
          seq[n + 1] = D;
          for (let j = n; j >= i; j--) {
            if (j < n) { seq[j + 2] = baseN[j]; seq[j + 1] = D; }
            const k0 = Math.max(kP, alInicioDeLaVisita(seq, j + 1));
            if (k0 <= hasta) prueba(i, j, n + 2, k0, estConP);
          }
        }
      }
      return hay ? { p, d, total } : undefined;
    },
  };
}
