import { firmaDeViolacion, violacionesNuevas } from "./auto-optimiza-la-ruta";
import type { EntradaDeOptimizar } from "./optimiza-la-ruta";
import { ordenesDeLaEntrada } from "./optimiza-sin-empeorar";
import { aOrdenEntrada, aSecuencia, capacidadDeLaLista } from "./reglas-de-la-lista";
import { aCentesimas } from "./route-engine/evalua";
import { validaLaRuta, type Violacion } from "./route-engine/validador";

/**
 * ¿Este orden de las filas rompe alguna regla que la ruta de antes no rompía? El mismo sí o no que
 * `violacionesNuevas(deAntes, reglasDeLaEntrada(…)).length > 0`, sin armar textos ni mapas.
 *
 * Colocar una orden pregunta esto por cada pareja de puestos (más de mil en una ruta de 50 paradas) y colocar 28 lo repite
 * cientos de veces: con el validador entero, la pantalla se paraba medio minuto. Quien explica QUÉ se rompe sigue siendo
 * `validaLaRuta`; si allí cambia una regla que dependa del puesto (2, 3 o 4), cambia aquí, y `gestor/coloca-rapido.test.ts` lo exige.
 *
 * `e`: la ruta en uno cualquiera de los órdenes que se van a probar. `paradas`: esas mismas filas en el orden al que se
 * refieren los índices de cada pregunta. Solo vale para órdenes que no cambien quién va delante entre las que ya estaban, con
 * la nueva recogida antes de entregarla: lo que prueba `insertaElPar`. Con eso, las reglas que no dependen del puesto (1, 5, 8
 * y «no cabe ni sola») dan lo mismo en todos y se miran una vez, en `e`.
 */
export function vigilaLasReglas(e: EntradaDeOptimizar, paradas: EntradaDeOptimizar["paradas"], deAntes: readonly Violacion[]): (orden: ArrayLike<number>) => boolean {
  const ordenes = ordenesDeLaEntrada(e).map(aOrdenEntrada);
  const capacidad = capacidadDeLaLista(e.capacidad ?? 0), cap = aCentesimas(capacidad);
  const fijas = validaLaRuta({ chofer: { nombre: "", capacidad }, ordenes, secuencia: aSecuencia(e.paradas) }).violaciones.filter((v) => !DEPENDEN_DEL_PUESTO.has(v.clave));
  if (violacionesNuevas(deAntes, fijas).length) return () => true;

  const n = ordenes.length, numero = new Map(ordenes.map((o, i) => [o.id, i]));
  const puntos = new Map<string, number>();
  const punto = (p: string | null | undefined): number => { if (!p) return -1; if (!puntos.has(p)) puntos.set(p, puntos.size); return puntos.get(p)!; };
  const origen = Int32Array.from(ordenes, (o) => punto(o.origen)), destino = Int32Array.from(ordenes, (o) => punto(o.destino));
  const pallets = Float64Array.from(ordenes, (o) => aCentesimas(o.pallets));
  const espera = ordenes.map((o) => o.recogidaDesde !== null && o.recogidaDesde !== undefined);
  // Cada fila, como paradas sueltas: el número de la orden, y negativo (~número) si es una entrega.
  const filas = paradas.map((p) => (p.tipo === "P" ? p.ordenes.map((id) => numero.get(id)!) : [~numero.get(p.orden)!]));
  const total = filas.reduce((s, f) => s + f.length, 0);
  const conEntrega = new Set(paradas.flatMap((p) => (p.tipo === "D" ? [p.orden] : [])));
  const yaVan = ordenes.flatMap((o, i) => (o.recogidaHecha === true && conEntrega.has(o.id) ? [i] : []));

  const conocidas = new Set(deAntes.map(firmaDeViolacion));
  const esNueva = (clave: string, os: readonly number[]) => !conocidas.has(firmaDeViolacion({ clave, ordenes: [...new Set(os)].map((o) => ordenes[o].id) }));

  const sec = new Int32Array(total), carga = new Float64Array(total), posP = new Int32Array(n);
  const aBordo = new Uint8Array(n), subida = new Uint8Array(n), para = new Int32Array(puntos.size);
  // Las visitas: dónde, primera y última parada, y la última visita que hubo en cada punto.
  const vPunto = new Int32Array(total), vDesde = new Int32Array(total), vHasta = new Int32Array(total), ultima = new Int32Array(puntos.size);
  const lista = () => { const xs: number[] = []; for (let o = 0; o < n; o++) if (aBordo[o]) xs.push(o); return xs; };

  return (orden) => {
    let t = 0;
    for (let k = 0; k < orden.length; k++) for (const x of filas[orden[k]]) sec[t++] = x;
    posP.fill(-1); aBordo.fill(0); subida.fill(0); para.fill(0); ultima.fill(-1);
    let va = 0;
    for (const o of yaVan) { va += pallets[o]; aBordo[o] = 1; }
    // Regla 4: el pico de cada tramo seguido por encima de la capacidad, con lo que iba a bordo.
    let pasado = va > cap, pico = va, enElPico = pasado ? lista() : [];
    let visitas = 0;
    for (let i = 0; i < t; i++) {
      const x = sec[i], esP = x >= 0, o = esP ? x : ~x, s = esP ? origen[o] : destino[o];
      if (esP) {
        if (posP[o] < 0) posP[o] = i;
        // Regla 2 (D-1212): recoger en una tienda llevando algo PARA ella.
        if (s >= 0 && para[s] > 0) {
          const suyas = [o];
          for (let q = 0; q < n; q++) if (subida[q] && destino[q] === s) suyas.push(q);
          if (esNueva("recoge_llevando_para_esa_tienda", suyas)) return true;
        }
        if (!subida[o]) { subida[o] = 1; if (destino[o] >= 0) para[destino[o]]++; }
        va += pallets[o]; aBordo[o] = 1;
      } else {
        if (subida[o]) { subida[o] = 0; if (destino[o] >= 0) para[destino[o]]--; }
        va -= pallets[o]; aBordo[o] = 0;
      }
      carga[i] = va;
      if (va > cap) { if (!pasado || va > pico) { pico = va; enElPico = lista(); } pasado = true; }
      else if (pasado) { if (esNueva("sobre_capacidad", enElPico)) return true; pasado = false; }
      if (s >= 0) {
        if (visitas > 0 && vHasta[visitas - 1] === i - 1 && vPunto[visitas - 1] === s) vHasta[visitas - 1] = i;
        else { vPunto[visitas] = s; vDesde[visitas] = i; vHasta[visitas] = i; visitas++; }
      }
    }
    if (pasado && esNueva("sobre_capacidad", enElPico)) return true;

    for (let j = 0; j < visitas; j++) {
      const desde = vDesde[j], hasta = vHasta[j];
      // Regla 2: en una visita, entregar algo de fuera después de haber recogido.
      let recogidas = 0;
      for (let i = desde; i <= hasta; i++) {
        if (sec[i] >= 0) { recogidas++; continue; }
        if (!recogidas) continue;
        const o = ~sec[i];
        let deAqui = false;
        for (let q = desde; q < i && !deAqui; q++) deAqui = sec[q] === o;
        if (deAqui) continue;
        const previas = [o];
        for (let q = desde; q < i; q++) if (sec[q] >= 0) previas.push(sec[q]);
        if (esNueva("carga_antes_de_descarga", previas)) return true;
        break;
      }
      // Regla 3: volver a una tienda con el camión todavía cargado, sin que lo justifique la carga ni la disponibilidad.
      const antes = ultima[vPunto[j]];
      ultima[vPunto[j]] = j;
      if (antes < 0 || j - antes < 2) continue;
      const salio = vHasta[antes];
      let vacio = false, lleva = -Infinity;
      for (let i = salio; i < desde; i++) {
        if (sec[i] < 0 && carga[i] === 0) { vacio = true; break; }
        if (carga[i] > lleva) lleva = carga[i];
      }
      if (vacio) continue;
      let inevitable = false, suma = 0, hayP = false, todasEsperan = true;
      for (let i = desde; i <= hasta; i++) {
        if (sec[i] < 0) { if (posP[~sec[i]] > salio) inevitable = true; }
        else { hayP = true; suma += pallets[sec[i]]; if (!espera[sec[i]]) todasEsperan = false; }
      }
      if (inevitable || (hayP && (lleva + suma > cap || todasEsperan))) continue;
      if (esNueva("regreso_a_la_misma_tienda", Array.from(sec.subarray(desde, hasta + 1), (x) => (x >= 0 ? x : ~x)))) return true;
    }
    return false;
  };
}

/** Las violaciones que cambian con el puesto. Las demás de `validaLaRuta` son las mismas en cualquier orden que se pruebe. */
const DEPENDEN_DEL_PUESTO: ReadonlySet<string> = new Set(["sobre_capacidad", "carga_antes_de_descarga", "recoge_llevando_para_esa_tienda", "regreso_a_la_misma_tienda"]);
