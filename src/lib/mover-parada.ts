/**
 * Mover UNA parada a mano en la tarjeta de un chofer del Gestor de Rutas (D-433): las flechas ↑ ↓ y el selector «Viaje N».
 *
 * **D-443 quitó los viajes.** El selector «Viaje N» / «＋ Nuevo viaje», «Unir viajes» y «Dividir en 2» ya no existen, y
 * con ellos se fueron de aquí `planDeFlecha`, `cabeEnElViaje`, `planDeUnirViajes`, `planDeDividirEnDos` y
 * `planDeCambioDeViaje(DeVarias)`. Mover una parada de la lista —P o D— es ahora `mueveEnLaLista` (lib/lista-unica). Aquí
 * queda lo que D-433 decidió y sigue valiendo: desde qué puesto se numera (tras lo ya hecho) y qué es «lo ya hecho».
 *
 * El dueño, el 2026-09-28, con la tarjeta de Ernesto delante: «las felchas no funcionan igual para cmabiar truckload no
 * funcionan». Lo que se midió en el demo (clics de persona, con plan publicado simulado):
 *
 * - **«Viaje N» / «＋ Nuevo viaje» dejaba la ruta A MEDIAS.** Escribía el viaje nuevo con `route_seq: null`, y una ruta con
 *   alguna parada sin puesto se lee como D-336: la movida pasa a «—» y **todas las filas de recogida (P) desaparecen** de la
 *   tarjeta, también las del otro viaje. La parada sí cambiaba de viaje, pero la tarjeta se veía rota. Y lo guardado (sin
 *   puesto) no decía dónde estaba la parada que la pantalla pintaba al final del viaje.
 * - **No miraba la capacidad**: pasaba la parada a un viaje lleno sin decir nada.
 * - **Las flechas escribían `route_seq` 0..n-1 contando solo lo pendiente.** Lo recogido o entregado del chofer ese día no
 *   sale en el Gestor, pero conserva su puesto, y «Mi ruta» del chofer ordena TODO por `route_seq`: medido en producción el
 *   2026-09-28, #552 entregada con `route_seq` 1 y #603 pendiente también con 1.
 *
 * Aquí está lo que decide QUÉ se escribe, sin pantalla: la pantalla llama a esto y escribe con `reorderStops`.
 */

/** Las etapas de lo ya hecho: no salen en el Gestor, pero siguen en «Mi ruta» con su puesto. No se mueven nunca. */
export const ETAPAS_HECHAS: ReadonlySet<string> = new Set(["picked_up", "delivered"]);
/** D-621 (2026-10-20): una orden recogida va EN EL CAMIÓN: su recogida está hecha, pero su entrega es una parada pendiente
 *  que se mueve, se mide y cuenta su carga a bordo. Roberto (admin): «Doesnt let me move D5 down, it shouldnt be the next
 *  delivery. Its picked up which is fine but the delivery is after other ones». */
export const estaEnElCamion = (stage: string | null | undefined): boolean => stage === "picked_up";
/** Lo que no se mueve nunca y fija el inicio de la numeración: lo ENTREGADO (D-621; antes también lo recogido). */
export const ETAPAS_FIJAS: ReadonlySet<string> = new Set(["delivered"]);

/**
 * Desde qué `route_seq` se numeran las pendientes: justo DESPUÉS de lo último ya hecho del chofer ese día.
 *
 * Se decidió así, y no «saltar» los números de las hechas intercalándolas, porque lo hecho ya pasó: en el orden del día va
 * delante de todo lo pendiente. Así las pendientes no empatan con ninguna hecha (el caso medido: dos con puesto 1) y «Mi
 * ruta» enseña lo hecho y después lo que falta, en el orden que dejó quien despacha. Las hechas no se reescriben.
 */
export function inicioDeLaSecuencia(hechas: readonly { route_seq?: number | null }[]): number {
  let max = -1;
  for (const h of hechas) if (h.route_seq != null && h.route_seq > max) max = h.route_seq;
  return max + 1;
}

/**
 * D-992 (Roberto, 11 nov: «even if they mark delivered and they skipped some, keep it in the order they were in
 * originally»): la numeración de las pendientes ya NO empieza tras lo último hecho (eso subía todo lo entregado arriba del
 * todo en cuanto alguien movía una parada). Las hechas se quedan en SU puesto y las pendientes ocupan los puestos libres,
 * en orden, desde el primero de la ruta. Las hechas no se reescriben.
 *
 * `Numeracion`: un número (puestos seguidos desde ahí, como antes), `{ desde, ocupados }` (se saltan los ocupados) o `{ puestos }`
 * (los puestos que ya tenían las pendientes, en orden: las hechas no cambian de vecinos).
 */
export type Numeracion = number | { desde: number; ocupados: readonly number[] } | { puestos: readonly number[]; ocupados?: readonly number[] };

/** El puesto (`route_seq`) de la i-ésima pendiente. */
export function puestoEn(n: Numeracion, i: number): number {
  if (typeof n === "number") return n + i;
  if ("puestos" in n) {
    if (i < n.puestos.length) return n.puestos[i];
    // Más paradas que puestos guardados (una nueva, sin puesto): siguen detrás del último, saltando los de lo ya hecho.
    const ultimo = n.puestos.length ? n.puestos[n.puestos.length - 1] : -1;
    return puestoEn({ desde: ultimo + 1, ocupados: n.ocupados ?? [] }, i - n.puestos.length);
  }
  const ocupados = new Set(n.ocupados);
  let v = n.desde, k = -1;
  for (;;) {
    if (!ocupados.has(v)) { k += 1; if (k === i) return v; }
    v += 1;
  }
}

/** La numeración de una ruta con lo ya hecho en su sitio: empieza en el primer puesto de la ruta (hechas o pendientes) y
 *  salta los puestos de las hechas. Sin puestos guardados, desde 0. */
export function numeracionConHechas(
  hechas: readonly { route_seq?: number | null }[], pendientes: readonly { route_seq?: number | null }[],
): Numeracion {
  const ocupados = hechas.map((h) => h.route_seq).filter((x): x is number => x != null);
  const seqsPendientes = pendientes.map((p) => p.route_seq);
  // Con hechas en la ruta y todas las pendientes con puesto, las pendientes conservan SUS puestos, en el orden nuevo: las
  // hechas no cambian de vecinos al mover una pendiente (el dueño, 2026-11-13: mover el D5 detrás del D6 no debe pasar las
  // entregadas de sitio). Así, una pendiente que sube o baja toma el puesto que dejó la otra, y las hechas quedan donde estaban.
  if (ocupados.length && seqsPendientes.length && seqsPendientes.every((x) => x != null) && new Set(seqsPendientes).size === seqsPendientes.length) {
    const puestos = (seqsPendientes as number[]).slice().sort((a, b) => a - b);
    const detras = ocupados.filter((x) => x > puestos[puestos.length - 1]);
    return detras.length ? { puestos, ocupados: detras } : { puestos };
  }
  const todos = [...ocupados, ...seqsPendientes.filter((x): x is number => x != null)];
  const desde = todos.length ? Math.max(0, Math.min(...todos)) : 0;
  return ocupados.length ? { desde, ocupados } : desde;
}

/** Lo ya hecho de un chofer en esas fechas (las de las paradas que se mueven). */
export function hechasDelChofer<T extends { assigned_driver?: string | null; delivery_date?: string | null; stage: string }>(
  todas: readonly T[], chofer: string, fechas: ReadonlySet<string | null>,
): T[] {
  return todas.filter((d) => d.assigned_driver === chofer && ETAPAS_FIJAS.has(d.stage) && fechas.has(d.delivery_date ?? null));
}

/**
 * D-NEXT (junta del 4 dic, Roberto: «sometimes you put it and it goes like somewhere in the middle»): al soltar una orden de
 * OTRO chofer en una ruta, la numeración de esa ruta se calcula SIN ella. La orden que llega trae el `route_seq` de su ruta
 * vieja; si contaba como un puesto de esta (`numeracionConHechas` → `{ puestos }`), la primera pendiente de la lista
 * heredaba ese número —por ejemplo el 2, con entregadas en 3, 4 y 5— y quedaba en medio de lo ya hecho en todo lo que
 * ordena por `route_seq` («Mi ruta», el mapa, el horario). Sin ella, las que llegan van en los puestos que siguen
 * (`puestoEn` añade detrás del último).
 */
export function numeracionSinLasTraidas<T extends { id: string }>(
  stops: readonly T[], traidas: readonly { id: string }[], numeracion: (propias: T[]) => Numeracion,
): Numeracion {
  const llegan = new Set(traidas.map((d) => d.id));
  return numeracion(stops.filter((s) => !llegan.has(s.id)));
}
