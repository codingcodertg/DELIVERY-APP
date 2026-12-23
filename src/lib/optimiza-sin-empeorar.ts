import { ordenSinRecoger, type ParadaDeLaLista } from "./lista-unica";
import { mideLaLista, optimizaLaLista, type EntradaDeOptimizar, type MedidaDeLaLista, type PuntoEnElMapa, type ResultadoDeOptimizar, type VentanaDeEntrega } from "./optimiza-la-ruta";
import { aSecuencia, arreglaLaLista, validaLaLista, type OrdenDeLaLista } from "./reglas-de-la-lista";
import { violacionesNuevas } from "./auto-optimiza-la-ruta";
import type { Aviso, Violacion } from "./route-engine/validador";
import PATRONES from "./patrones-de-despacho.json";

/**
 * «🧭 Optimizar» NUNCA deja la ruta peor de como la ve el despachador (D-1029).
 *
 * El dueño, 2026-11-12: «el botón de optimizar no funciona: más bien agrega más millas y aumenta el tiempo estimado» · «haz
 * que el motor […] lo haga igual que nosotros».
 *
 * Lo medido (producción, solo lectura; 90 rutas armadas a mano del 29 sep al 13 nov, `scripts/rutas/vuelca.mjs` y `rutas-a-mano.backtest.test.ts`): el
 * Optimizar de D-461 cambiaba 69 y en 22 dejaba MÁS millas o más jornada de tarjeta que la ruta del despachador (+466 millas
 * entre las 20 que subían de millas). No era una búsqueda atascada —casi todas salían «exactas»—: era que optimizaba OTRA
 * cosa que lo que el despachador mira.
 *
 *   1. **Las ventanas mandaban sobre las millas**, y el equipo no las trata así. De las entregas «0830-1000» hechas en su
 *      día, el 80 % se entregó después de las 10:00 (mediana: 146 min después); de las «0830-1200», el 52 %. El despachador
 *      las pone pronto (69 % en el primer tercio de la ruta, contra 27 % de las demás) pero no da un rodeo por ellas. El
 *      optimizador sí: 11 de las 22.
 *   2. **La capacidad mandaba sobre todo**, y el 14 % de las rutas hechas a mano pasa de 10 pallets a bordo en algún tramo
 *      (4 % de 12). Por 0.2 pallets de más, la ruta del 16 oct pasaba de 138 a 220 millas. 7 de las 22.
 *   3. **Minutos antes que millas, y la tarjeta no cuenta las esperas.** La «jornada» del optimizador incluye esperar a que
 *      abra una ventana o a que llegue un relevo (D-994); la de la tarjeta es manejo + parado. Quitar una espera manejando
 *      más le parecía mejor: 13 millas de más por 13 minutos (10 nov), o 42 millas de más y 39 min más de tarjeta (13 nov).
 *   4. **La banda de «de paso»** (D-464) acepta hasta un 5 % más de jornada y 3 millas más que el MEJOR orden; contra el
 *      orden del despachador eso también podía ser «peor».
 *
 * La regla nueva, sobre el mismo optimizador (`optimizaLaLista`), con dos topes que él ya respeta en su búsqueda:
 *
 *   · **Topes** (`EntradaDeOptimizar.topes`): ningún orden con más millas, ni con más jornada de tarjeta, que el de ahora.
 *   · **Primero, lo que arregla algo sin costar nada**: con las ventanas y la capacidad de verdad, dentro de los topes. Si
 *     la ruta llega tarde a algo o se pasa de carga y hay un orden que lo mejora sin más millas ni más tiempo, ése.
 *   · **Si no, como el despachador**: lo que su ruta ya hace vale. Una entrega que ya llegaba tarde no puede llegar MÁS
 *     tarde (su ventana se estira hasta su hora de ahora); las que llegan a tiempo siguen a tiempo; y el camión puede
 *     llevar lo que su ruta ya llevaba en su tramo más cargado. Dentro de eso, la menor jornada y las menores millas.
 *   · **La guarda** (`noEsPeor`), al final y sobre la ruta medida con las ventanas y la capacidad de verdad: ni más millas,
 *     ni más jornada de tarjeta, ni más jornada con esperas, ni más retraso (en ventana estrecha y en total), ni más
 *     exceso. Lo que no la pasa no se aplica, y se dice: «ya está en buen orden».
 *
 * Esto sustituye, para el botón, el orden de prioridades de D-461 («(1) capacidad, (2) ventanas, (3) jornada, (4) millas»):
 * siguen siendo objetivos, pero ninguno se compra con millas o tiempo. `optimizaLaLista` sin topes no cambia (sus pruebas
 * y sus casos reales siguen igual); la banda de D-464 y la última pasada de D-651 siguen, dentro de los topes.
 */

/** Los minutos de jornada como los cuenta la TARJETA de la ruta: manejo + parado (cargas y descargas), sin esperas. */
export const jornadaDeTarjeta = (m: Pick<MedidaDeLaLista, "minutos" | "esperaMin">): number => m.minutos - m.esperaMin;

const minutosTarde = (m: Pick<MedidaDeLaLista, "tarde">, soloEstrechas = false): number =>
  m.tarde.reduce((s, t) => s + (soloEstrechas && !t.estrecha ? 0 : t.minutos), 0);

/**
 * LA GUARDA: ¿`despues` no es peor que `antes` en NADA de lo que el despachador mira? Millas (sin redondear), jornada de
 * tarjeta, jornada con esperas, retraso en ventanas estrechas, retraso total y exceso de carga. Es la única puerta por la
 * que un orden nuevo llega a guardarse.
 */
export function noEsPeor(antes: MedidaDeLaLista, despues: MedidaDeLaLista): boolean {
  return despues.centiMillas <= antes.centiMillas
    && jornadaDeTarjeta(despues) <= jornadaDeTarjeta(antes)
    && despues.minutos <= antes.minutos
    && minutosTarde(despues, true) <= minutosTarde(antes, true)
    && minutosTarde(despues) <= minutosTarde(antes)
    && despues.exceso <= antes.exceso + 1e-9;
}

/** Cuántos regresos a una tienda ya visitada marca el validador (regla 3) en la lista. */
const regresosDe = (lista: readonly ParadaDeLaLista[], ordenes: readonly OrdenDeLaLista[], capacidad: number): number =>
  validaLaLista(lista, ordenes, capacidad).violaciones.filter((v) => v.clave === "regreso_a_la_misma_tienda").length;

/**
 * La guarda de la pasada de reglas (`arreglaLaLista`). Igual que `noEsPeor`, salvo una cosa: si la lista arreglada QUITA un
 * regreso a una tienda ya visitada y no suma ni una milla, puede llegar MÁS TARDE a una ventana (el dueño, 2026-11-25: «no
 * regresar a la tienda», aquí manda el ahorro). El retraso no se esconde: `avisoDeOptimizar` lo dice con las tardes de `despues`.
 * Lo demás (jornada de tarjeta, jornada con esperas, exceso) sigue igual de estricto.
 */
export function noEsPeorSalvoLaTarde(antes: MedidaDeLaLista, despues: MedidaDeLaLista, regresosAntes: number, regresosDespues: number): boolean {
  if (regresosDespues >= regresosAntes || despues.centiMillas > antes.centiMillas) return noEsPeor(antes, despues);
  return jornadaDeTarjeta(despues) <= jornadaDeTarjeta(antes)
    && despues.minutos <= antes.minutos
    && despues.exceso <= antes.exceso + 1e-9;
}

/** La entrada con sus paradas en otro orden (las mismas paradas): cada lista paralela se reordena igual. */
export function entradaEnOrden(e: EntradaDeOptimizar, paradas: readonly ParadaDeLaLista[]): EntradaDeOptimizar {
  const puesto = new Map(e.paradas.map((p, i) => [p, i]));
  const idx = paradas.map((p) => puesto.get(p) ?? -1);
  if (idx.some((i) => i < 0) || idx.length !== e.paradas.length) throw new Error("entradaEnOrden: no son las mismas paradas");
  const lleva = <T,>(l: readonly T[] | undefined): T[] | undefined => (l ? idx.map((i) => l[i]) : undefined);
  return {
    ...e, paradas: [...paradas], puntos: lleva(e.puntos)!, cambios: lleva(e.cambios)!,
    ...(e.ventanas ? { ventanas: lleva(e.ventanas) } : {}), ...(e.servicios ? { servicios: lleva(e.servicios) } : {}),
    ...(e.recogidaDesde ? { recogidaDesde: lleva(e.recogidaDesde) } : {}),
    ...(e.cargasFijas ? { cargasFijas: lleva(e.cargasFijas) } : {}),
    ...(e.regresos ? { regresos: lleva(e.regresos) } : {}),
  };
}

/** Lo más que lleva a bordo la lista en su orden de ahora, en pallets (la misma cuenta entera del optimizador: centésimas). */
export function picoDeCarga(e: Pick<EntradaDeOptimizar, "paradas" | "cambios">): number {
  const c = (n: number | null | undefined) => Math.round((Number.isFinite(n ?? NaN) ? (n as number) : 0) * 100);
  const recogidas = new Set<string>();
  for (const p of e.paradas) if (p.tipo === "P") for (const id of p.ordenes) recogidas.add(id);
  // Lo que ya va a bordo al salir: las entregas cuya recogida no está en la lista.
  let carga = 0;
  e.paradas.forEach((p, i) => { if (p.tipo === "D" && !recogidas.has(p.orden) && c(e.cambios[i]) < 0) carga -= c(e.cambios[i]); });
  let pico = carga;
  e.paradas.forEach((_, i) => { carga += c(e.cambios[i]); if (carga > pico) pico = carga; });
  return pico / 100;
}

/**
 * La misma lista, vista como la ve el despachador que la armó (`PATRONES.ventanas`, `PATRONES.capacidad`): lo que su orden
 * ya hace, vale. La ventana de una entrega que ya llega tarde se estira hasta la hora a la que llega ahora; y la capacidad,
 * hasta lo más que su ruta ya lleva a bordo. Con esto la ruta de ahora no «debe» nada, y el optimizador solo busca menos
 * jornada y menos millas sin retrasar más a nadie ni cargar más el camión.
 */
export function comoLaVeElDespachador(e: EntradaDeOptimizar, antes: MedidaDeLaLista): EntradaDeOptimizar {
  const tardeDe = new Map(antes.tarde.map((t) => [t.orden, t.minutos]));
  const ventanas = e.ventanas?.map((v, i): VentanaDeEntrega | null => {
    const p = e.paradas[i];
    const tarde = p.tipo === "D" ? tardeDe.get(p.orden) ?? 0 : 0;
    return v && tarde > 0 ? { ...v, cierra: v.cierra + tarde } : v;
  });
  const capacidad = e.capacidad != null && e.capacidad > 0 ? Math.max(e.capacidad, picoDeCarga(e)) : e.capacidad;
  return { ...e, ...(ventanas ? { ventanas } : {}), capacidad };
}

export interface ResultadoSinEmpeorar extends ResultadoDeOptimizar {
  /** Qué pasada dio el orden: «arregla» (menos retraso o exceso, sin costar nada), «ahorra» (menos jornada o millas sin
   *  retrasar más a nadie) o `null` si no se cambió nada. */
  como: "arregla" | "ahorra" | null;
  /** Órdenes que la búsqueda encontró y la guarda NO dejó pasar (para medir; en pantalla no se enseñan). */
  descartados: number;
  /** Las reglas duras del motor (`validaLaLista`) sobre la lista que se devuelve: lo que incumple y lo que hay que señalar. */
  reglas: { violaciones: Violacion[]; avisos: Aviso[] };
}

type SinReglas = Omit<ResultadoSinEmpeorar, "reglas">;

/**
 * «🧭 Optimizar» con la regla de D-1029. Devuelve lo mismo que `optimizaLaLista` —`antes` y `despues` medidos con las
 * ventanas y la capacidad DE VERDAD—, y `cambio: false` si no hay un orden que mejore algo sin empeorar nada.
 *
 * Después de elegir el orden, la lista pasa por las reglas duras (`arreglaLaLista`: descargar primero en cada visita y una
 * sola visita por tienda cuando cabe). Si eso la cambia, se mide otra vez con la misma medida y se adopta SOLO si no es peor
 * que la que iba a devolver (`noEsPeor`); si no, se queda la del optimizador. `reglas` dice qué incumple la lista final.
 */
export function optimizaSinEmpeorar(e: EntradaDeOptimizar): ResultadoSinEmpeorar {
  const r = eligeElOrden(e);
  const ordenes = ordenesDeLaEntrada(e);
  const capacidad = e.capacidad ?? 0;
  let final: SinReglas = r;
  const arreglo = arreglaLaLista(r.paradas, ordenes, capacidad);
  const paradas = arreglo.cambio ? filasEnElNuevoOrden(e, arreglo.lista) : null;
  if (paradas) {
    const despues = mideLaLista(entradaEnOrden(e, paradas));
    if (noEsPeorSalvoLaTarde(r.despues, despues, regresosDe(r.paradas, ordenes, capacidad), regresosDe(paradas, ordenes, capacidad))) {
      final = {
        ...r, paradas, cambio: true, despues,
        millasDespues: despues.millas, excesoDespues: despues.exceso, como: r.como ?? "arregla",
      };
    }
  }
  const reglas = validaLaLista(final.paradas, ordenes, capacidad);
  if (final.cambio) {
    const deAntes = validaLaLista(e.paradas, ordenes, capacidad).violaciones;
    if (violacionesNuevas(deAntes, reglas.violaciones).length > 0) {
      const rescate = conLasReglas(e, final, ordenes, capacidad, deAntes);
      if (rescate) return rescate;
    }
  }
  return { ...final, reglas };
}

/** Cuántas listas mide como mucho el rescate. Se corta por cuenta, nunca por reloj: la misma ruta da siempre lo mismo.
 *  Corre en la pantalla: es un tope de coste (una décima de segundo en la peor ruta medida). Con seis veces más no salía nada mejor. */
const TOPE_DEL_RESCATE = 1_000;

/**
 * EL RESCATE (motor-12). La búsqueda de orden no conoce las reglas de la tienda (descargar primero, no recoger llevando algo
 * para esa tienda, no volver): en una ruta larga encuentra un orden mucho más corto que rompe una, y la pantalla —bien hecho—
 * no lo escribe: «Not optimised: the result would break…». Medido en 10 días reales: pasaba justo en las dos rutas más largas
 * y peor ordenadas, y se perdía TODA la mejora.
 *
 * Aquí ese orden se repara (`arreglaLaLista`) y se afina moviendo órdenes enteras (su recogida y su entrega), aceptando solo
 * listas sin ninguna violación que la ruta de ahora no tuviera. Lo que sale pasa la guarda de siempre contra la ruta de AHORA
 * (`noEsPeor`): ni una milla, ni un minuto, ni un retraso ni un exceso de más. Si no hay ninguna, `null` y todo sigue como antes.
 */
function conLasReglas(
  e: EntradaDeOptimizar, hallado: SinReglas, ordenes: readonly OrdenDeLaLista[], capacidad: number, deAntes: readonly Violacion[],
): ResultadoSinEmpeorar | null {
  type Lista = { paradas: ParadaDeLaLista[]; m: MedidaDeLaLista };
  const limpia = (l: readonly ParadaDeLaLista[]) => violacionesNuevas(deAntes, validaLaLista(l, ordenes, capacidad).violaciones).length === 0;
  const mide = (paradas: ParadaDeLaLista[]): Lista => ({ paradas, m: mideLaLista(entradaEnOrden(e, paradas)) });
  // Lo que manda, en orden: exceso, retraso en ventana estrecha, retraso, jornada de tarjeta y millas.
  const nota = (m: MedidaDeLaLista) => [Math.round(m.exceso * 100), minutosTarde(m, true), minutosTarde(m), jornadaDeTarjeta(m), m.centiMillas];
  const mejor = (a: MedidaDeLaLista, b: MedidaDeLaLista): boolean => {
    const x = nota(a), y = nota(b);
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return x[k] < y[k];
    return false;
  };
  let medidas = 0;
  const afina = (desde: Lista): Lista => {
    let actual = desde;
    const ids = ordenes.map((o) => o.id);
    for (let mejoro = true; mejoro && medidas < TOPE_DEL_RESCATE; ) {
      mejoro = false;
      for (const id of ids) {
        const suyas = actual.paradas.filter((p) => (p.tipo === "P" ? p.ordenes[0] : p.orden) === id);
        const base = actual.paradas.filter((p) => !suyas.includes(p));
        const p = suyas.find((x) => x.tipo === "P"), d = suyas.find((x) => x.tipo === "D");
        if (!d) continue;
        let gana: Lista | null = null;
        for (let i = 0; i <= (p ? base.length : 0); i++) {
          for (let j = p ? i : 0; j <= base.length && medidas < TOPE_DEL_RESCATE; j++) {
            medidas++;
            const l = mide(p ? [...base.slice(0, i), p, ...base.slice(i, j), d, ...base.slice(j)] : [...base.slice(0, j), d, ...base.slice(j)]);
            // Primero lo barato (la medida); las reglas, solo de lo que ganaría.
            if (mejor(l.m, (gana ?? actual).m) && limpia(l.paradas)) gana = l;
          }
        }
        if (gana) { actual = gana; mejoro = true; }
      }
    }
    return actual;
  };
  // Dos arranques: el orden hallado, reparado; y la ruta de ahora, que siempre cumple («ninguna violación nueva»).
  const reparada = filasEnElNuevoOrden(e, arreglaLaLista(hallado.paradas, ordenes, capacidad).lista);
  const arranques = [...(reparada && limpia(reparada) ? [reparada] : []), [...e.paradas]];
  if (e.paradas.some((p) => p.tipo === "P" && p.ordenes.length !== 1)) return null;
  let elegida: Lista | null = null;
  for (const a of arranques) {
    if (elegida) break; // la ruta de ahora solo se afina si de la reparada no salió nada que valga
    const l = afina(mide(a));
    if (noEsPeor(hallado.antes, l.m) && mejor(l.m, hallado.antes)) elegida = l;
  }
  if (!elegida) return null;
  const { paradas, m } = elegida;
  const arregla = hallado.antes.exceso > m.exceso || minutosTarde(hallado.antes) > minutosTarde(m);
  return {
    ...hallado, paradas, cambio: true, despues: m, millasDespues: m.millas, excesoDespues: m.exceso, exacta: false,
    como: arregla ? "arregla" : "ahorra", reglas: validaLaLista(paradas, ordenes, capacidad),
  };
}

/**
 * Las reglas duras (`validaLaLista`) que incumple la lista de la entrada, con el MISMO constructor de órdenes (por punto del
 * mapa) y la MISMA capacidad que `optimizaSinEmpeorar` usa en su propia pasada. Lo usan el botón y la auto-optimización
 * para comparar antes y después: un resultado solo se escribe si no añade una violación que la ruta no tenía.
 */
export function reglasDeLaEntrada(e: EntradaDeOptimizar): Violacion[] {
  return validaLaLista(e.paradas, ordenesDeLaEntrada(e), e.capacidad ?? 0).violaciones;
}

/** La clave de un punto del mapa para comparar sitios de entrega (lo que la lista no trae con nombre). */
const claveDePunto = (p: PuntoEnElMapa | null | undefined): string | null => (p ? `${p.lat.toFixed(5)},${p.lng.toFixed(5)}` : null);

/** Índices de la fila «P» y de la fila «D» de cada orden en la entrada, y los pallets de cada una (null: sin conteo). */
function filasYPallets(e: EntradaDeOptimizar): { filaP: Map<string, number>; filaD: Map<string, number>; pallets: Map<string, number | null> } {
  const filaP = new Map<string, number>();
  const filaD = new Map<string, number>();
  const pallets = new Map<string, number | null>();
  e.paradas.forEach((p, i) => {
    if (p.tipo === "P") {
      for (const id of p.ordenes) if (!filaP.has(id)) filaP.set(id, i);
    } else if (!filaD.has(p.orden)) {
      filaD.set(p.orden, i);
    }
  });
  // Los pallets de una orden: de su fila «D» (la entrega lleva −pallets), o de su «P» si va sola en ella.
  e.paradas.forEach((p, i) => {
    const c = e.cambios[i];
    if (p.tipo === "D") {
      if (c != null && !pallets.has(p.orden)) pallets.set(p.orden, -c);
    } else if (p.ordenes.length === 1 && c != null && !pallets.has(p.ordenes[0])) {
      pallets.set(p.ordenes[0], c);
    }
  });
  return { filaP, filaD, pallets };
}

/** Las órdenes de la entrada como las ve `arreglaLaLista`: dónde se cargan (el punto de su fila «P») y dónde se descargan (el
 *  punto de su fila «D»), cuántos pallets y si la recogida ya se hizo (no tiene fila «P»). */
export function ordenesDeLaEntrada(e: EntradaDeOptimizar): OrdenDeLaLista[] {
  const { filaP, filaD, pallets } = filasYPallets(e);
  const ids = [...new Set([...filaP.keys(), ...filaD.keys()])];
  return ids.map((id): OrdenDeLaLista => {
    const pi = filaP.get(id);
    const di = filaD.get(id);
    return {
      id,
      // El sitio de la carga y el de la entrega, por su punto en el mapa (el mismo que mide el optimizador): dos órdenes del
      // mismo sitio se comparan igual aunque una lo diga por nombre de tienda y otra por dirección.
      origen: pi !== undefined ? claveDePunto(e.puntos[pi]) : null,
      destino: di !== undefined ? claveDePunto(e.puntos[di]) : null,
      pallets: pallets.get(id) ?? 0,
      recogidaHecha: pi === undefined,
      recogidaDesde: pi !== undefined ? e.recogidaDesde?.[pi] ?? null : null,
    };
  });
}

/**
 * Las mismas filas de `e.paradas`, en el orden que dejó `arreglaLaLista`. Las reglas miran la secuencia de órdenes; aquí cada
 * parada vuelve a ser la fila original (la de una orden, D-444), para que la entrada siga alineada con sus listas paralelas.
 * `null` si la lista trae una fila que no es de la entrada (no debería pasar) o una «P» de varias órdenes (una lista vieja).
 */
function filasEnElNuevoOrden(e: EntradaDeOptimizar, lista: readonly ParadaDeLaLista[]): ParadaDeLaLista[] | null {
  if (e.paradas.some((p) => p.tipo === "P" && p.ordenes.length !== 1)) return null;
  const filaP = new Map<string, ParadaDeLaLista>();
  const filaD = new Map<string, ParadaDeLaLista>();
  for (const p of e.paradas) {
    if (p.tipo === "P") filaP.set(p.ordenes[0], p);
    else filaD.set(p.orden, p);
  }
  const out: ParadaDeLaLista[] = [];
  for (const s of aSecuencia(lista)) {
    const fila = s.tipo === "P" ? filaP.get(s.orden) : filaD.get(s.orden);
    if (!fila) return null;
    out.push(fila);
  }
  return out.length === e.paradas.length ? out : null;
}

/** El optimizador de D-1029 sin las reglas duras: elige el orden (la pasada de «arregla» o «ahorra») y lo mide. */
function eligeElOrden(e: EntradaDeOptimizar): SinReglas {
  const antes = mideLaLista(e);
  const nada = (base: ResultadoDeOptimizar, descartados: number): SinReglas => ({
    ...base, paradas: [...e.paradas], cambio: false, antes, despues: antes,
    millasAntes: antes.millas, millasDespues: antes.millas, excesoAntes: antes.exceso, excesoDespues: antes.exceso, como: null, descartados,
  });
  // Con menos de tres paradas no hay orden que elegir, y una lista que rompe la precedencia no se toca: lo dice el de siempre.
  if (e.paradas.length < 3 || ordenSinRecoger(e.paradas) != null) return nada(optimizaLaLista(e), 0);

  const topes = { millas: antes.centiMillas / 100, tarjetaMin: jornadaDeTarjeta(antes) };
  let descartados = 0;
  const pasa = (r: ResultadoDeOptimizar, como: "arregla" | "ahorra"): SinReglas | null => {
    if (!r.cambio) return null;
    const despues = mideLaLista(entradaEnOrden(e, r.paradas));
    if (!noEsPeor(antes, despues)) { descartados++; return null; }
    return { ...r, antes, despues, millasAntes: antes.millas, millasDespues: despues.millas, excesoAntes: antes.exceso, excesoDespues: despues.exceso, como, descartados };
  };

  // 1 · Si la ruta llega tarde a algo o se pasa de carga: lo que lo arregle sin más millas ni más tiempo.
  let exacta = true;
  if (antes.tarde.length > 0 || antes.exceso > 0) {
    const r0 = optimizaLaLista({ ...e, topes });
    const ok = pasa(r0, "arregla");
    if (ok) return ok;
    exacta = r0.exacta;
  }
  // 2 · Como el despachador: lo que su ruta ya hace vale; dentro de eso, menos jornada y menos millas.
  const r1 = optimizaLaLista({ ...comoLaVeElDespachador(e, antes), topes });
  const ok = pasa(r1, "ahorra");
  if (ok) return ok;
  return nada({ ...r1, exacta: exacta && r1.exacta && descartados === 0 }, descartados);
}

/** Lo medido de las rutas hechas a mano con lo que se justifican estas reglas (`scripts/rutas/patrones.mjs`). */
export const PATRONES_DE_DESPACHO = PATRONES;

// ---------------------------------------------------------------------------------------------------------------------
// La ruta que ya va a MEDIAS: lo pendiente sale de donde está el camión, a la hora que es.

/** Lo que hace falta de una orden ya tocada hoy para saber dónde quedó el camión. */
export interface HechoDelDia {
  /** Entregada: cuándo, y dónde (el pin de la entrega). */
  pod_delivered_at?: string | null;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  /** Recogida: cuándo, y en qué tienda. */
  pickup_gps_at?: string | null;
  pickup_name?: string | null;
  store?: string | null;
}

/**
 * De dónde y a qué hora sale lo PENDIENTE de una ruta (D-1029). Hasta aquí «🧭 Optimizar» contaba siempre desde la base del
 * chofer a las 08:00, también a media tarde con el camión en otra ciudad: ordenaba lo que quedaba como si el día empezara
 * de nuevo, y la tarjeta —que mide desde lo último hecho (D-906)— enseñaba después más millas y más tiempo.
 *
 * Solo viendo HOY y con algo ya hecho en ESA fecha: el punto de lo último que se hizo (la entrega más reciente, o la tienda
 * de la recogida más reciente) y la hora de ahora (nunca antes de la salida prevista). Si no, `null`: la base y su hora.
 * `fechaDe`: el día del negocio de un instante (`ahoraDelNegocio(…).fecha`), para no contar lo hecho otro día.
 */
export function arranqueDeLoPendiente(args: {
  hechos: readonly HechoDelDia[]; fecha: string; hoy: { fecha: string; minutos: number }; salidaMin: number;
  coordsDeTienda: (nombre: string | null) => { lat: number; lng: number } | null;
  fechaDe: (instante: Date) => string;
}): { punto: { lat: number; lng: number }; salidaMin: number } | null {
  if (args.fecha !== args.hoy.fecha) return null;
  let ultimo = -Infinity, punto: { lat: number; lng: number } | null = null;
  const mira = (cuando: string | null | undefined, donde: { lat: number; lng: number } | null) => {
    const t = cuando ? Date.parse(cuando) : NaN;
    if (!Number.isFinite(t) || !donde || args.fechaDe(new Date(t)) !== args.fecha || t <= ultimo) return;
    ultimo = t; punto = donde;
  };
  for (const h of args.hechos) {
    mira(h.pickup_gps_at, args.coordsDeTienda((h.pickup_name ?? "").trim() || (h.store ?? "").trim() || null));
    mira(h.pod_delivered_at, h.delivery_lat != null && h.delivery_lng != null ? { lat: h.delivery_lat, lng: h.delivery_lng } : null);
  }
  return punto ? { punto, salidaMin: Math.max(args.salidaMin, args.hoy.minutos) } : null;
}
