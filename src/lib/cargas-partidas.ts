import { aLaDecima, palletsDeLaOrden } from "./pallets";
import { parteOrdenesGrandes, type ChoferEntrada, type OrdenEntrada } from "./route-engine";
import { ETAPAS_RUTEABLES } from "./route-plan/publicar";
import { esPasoDeRelevo } from "./relevo-etiqueta";
import type { Delivery } from "./types";

/**
 * Las CARGAS de una orden que no cabe en el camión (D-452, migración 157). El dueño, 2026-09-30: «so if we have an order
 * of more than 10 pallets that will be devided into 2 those 2 orders should assign as 2 p 2 d».
 *
 * El modelo: las cargas son ÓRDENES hermanas —la misma `order_no` y `order_code`, con `order_suffix` a, b, c…—, el
 * mecanismo que la app ya tiene desde la 012 (la partición al recoger), llevado al momento de planificar. Una carga es una
 * fila de `deliveries`: tiene su chofer, su puesto, su etapa, su recogida y su entrega. Por eso ningún lector de la ruta
 * cambia; lo que vive aquí es lo que decide CUÁNDO se parte, en cuánto, qué copia la carga nueva, cómo se nombra y cómo se
 * lee la familia. Sin pantalla ni base. El SQL (157) hace lo mismo en el servidor, y una prueba compara las dos listas de
 * columnas.
 */

export type CargaMinima = Pick<Delivery, "id" | "order_no"> & { order_suffix?: string | null; relay_step?: number | null; is_training?: boolean; stage?: string; actual_pallets?: number | null; est_pallets?: number | null };

/** Las cargas de la misma orden —misma `order_no` y mismo `is_training`—, incluida ella, por su letra (la sin letra, primero). */
export function hermanasDe<T extends CargaMinima>(todas: readonly T[], d: Pick<CargaMinima, "order_no" | "is_training">): T[] {
  return todas
    .filter((x) => x.order_no === d.order_no && !!x.is_training === !!d.is_training)
    .sort((a, b) => (a.order_suffix ?? "").localeCompare(b.order_suffix ?? ""));
}

/** «Carga 1 de 2»: cuál es esta y de cuántas. `null` si la orden no está partida, y también si las hermanas son PASOS DE
 *  RELEVO (D-898, 256): esos van en serie, no son cargas de un mismo viaje, y se nombran «Tr-1111-a» con su pastilla. */
export function cargaDe(d: Pick<CargaMinima, "id">, hermanas: readonly Pick<CargaMinima, "id" | "relay_step">[]): { numero: number; de: number } | null {
  if (hermanas.length < 2 || hermanas.some(esPasoDeRelevo)) return null;
  const numero = hermanas.findIndex((x) => x.id === d.id) + 1;
  return numero > 0 ? { numero, de: hermanas.length } : null;
}

export const etiquetaDeCarga = (c: { numero: number; de: number }, es: boolean): string => (es ? `carga ${c.numero} de ${c.de}` : `load ${c.numero} of ${c.de}`);

/** La letra de la carga nueva: la siguiente a la mayor de la familia; una orden nunca partida cuenta como `a`. `null` si se acabaron. */
export function siguienteLetra(hermanas: readonly Pick<CargaMinima, "order_suffix">[]): string | null {
  const mayor = hermanas.reduce((m, h) => ((h.order_suffix ?? "a") > m ? h.order_suffix ?? "a" : m), "a");
  const n = String.fromCharCode(mayor.charCodeAt(0) + 1);
  return n > "z" ? null : n;
}

const centesimas = (n: number) => Math.round(n * 100);

/**
 * Lo que propone el sistema al partir en DOS: llena el camión y el resto va a la otra carga (la regla del motor,
 * `parteOrdenesGrandes`). `null` si cabe entera —una orden que cabe no se parte nunca— o si no se sabe cuánto lleva.
 */
export function restoPropuesto(total: number, capacidad: number): number | null {
  if (!(total > 0) || !(capacidad > 0) || centesimas(total) <= centesimas(capacidad)) return null;
  return (centesimas(total) - centesimas(capacidad)) / 100;
}

const ruteable = (d: { stage?: string }) => !!d.stage && ETAPAS_RUTEABLES.includes(d.stage);

/** ¿Se puede partir esta orden desde el Gestor? Pendiente de ruta, con pallets, y más de los que caben en ese camión. */
export function sePuedePartir(d: CargaMinima, capacidad: number): boolean {
  // Un paso de relevo no se parte en cargas (D-898): la base lo rechaza (`RELEVO_FIJO`).
  return !esPasoDeRelevo(d) && ruteable(d) && restoPropuesto(palletsDeLaOrden(d), capacidad) != null;
}

/** ¿Se pueden volver a juntar dos cargas? Hermanas, las dos pendientes de ruta, y la suma cabe en ese camión. */
export function sePuedenJuntar(a: CargaMinima, b: CargaMinima, capacidad: number): boolean {
  if (a.id === b.id || a.order_no !== b.order_no || !!a.is_training !== !!b.is_training) return false;
  if (!a.order_suffix || !b.order_suffix || !ruteable(a) || !ruteable(b)) return false;
  if (esPasoDeRelevo(a) || esPasoDeRelevo(b)) return false;   // los pasos de relevo se deshacen enteros, no se juntan
  return capacidad > 0 && centesimas(palletsDeLaOrden(a)) + centesimas(palletsDeLaOrden(b)) <= centesimas(capacidad);
}

/** La otra carga de una familia de DOS (la que se junta o con la que se reparte). `null` si no hay exactamente otra. */
export function laOtraCarga<T extends CargaMinima>(d: Pick<CargaMinima, "id">, hermanas: readonly T[]): T | null {
  const otras = hermanas.filter((x) => x.id !== d.id);
  return otras.length === 1 ? otras[0] : null;
}

/**
 * La etapa de la FAMILIA (decisión 2 del orquestador, leída por familia porque no hay fila madre): entregada cuando TODAS
 * sus cargas vivas están entregadas; en reparto cuando alguna ya salió (recogida o entregada) y no todas llegaron; si no,
 * pendiente. Una carga anulada o rechazada no cuenta.
 */
export function etapaDeLaFamilia(hermanas: readonly { stage?: string }[]): "entregada" | "en_reparto" | "pendiente" {
  const vivas = hermanas.filter((h) => h.stage !== "canceled" && h.stage !== "rejected");
  if (vivas.length && vivas.every((h) => h.stage === "delivered")) return "entregada";
  if (vivas.some((h) => h.stage === "delivered" || h.stage === "picked_up")) return "en_reparto";
  return "pendiente";
}

/**
 * Qué parte el motor y en cuánto: las órdenes que no caben en el camión más grande de los que pueden llevarlas, con los
 * RESTOS sucesivos que hay que pedirle a `partir_carga`: para partes [10, 10, 5], primero 15 (todo menos la primera, a
 * la madre) y después 5 (a la carga recién nacida). Es exactamente lo que el motor haría virtualmente, hecho en filas.
 */
export function restosParaPartir(partes: readonly { pallets: number }[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < partes.length; i++) out.push(partes.slice(i).reduce((s, p) => s + centesimas(p.pallets), 0) / 100);
  return out;
}

export function particionesDelDia(ordenes: readonly OrdenEntrada[], choferes: readonly ChoferEntrada[]): { id: string; restos: number[] }[] {
  const { ordenes: partidas, partes } = parteOrdenesGrandes(ordenes, choferes);
  const porId = new Map(partidas.map((o) => [o.id, o]));
  return Object.entries(partes).map(([id, ids]) => ({ id, restos: restosParaPartir(ids.map((x) => porId.get(x)!)) })).filter((p) => p.restos.length);
}

// ---- Partir SOLA al guardar (D-640) -----------------------------------------------------------------------------
// Roberto Rodriguez Jr, 2026-10-22, desde el Gestor: «When its over 10 pallets system needs to automatically split it into
// 2 trips». FV168 (18 pallets, camión de 10) salió en UN viaje: se asignó con «Asignar a…» (D-474), cuyo motor parte en
// cargas VIRTUALES (`id#a`, `id#b`) y las vuelve a juntar en una fila al escribir (`paradasSinPartes`); `partir_carga`
// solo lo llamaban «Armar rutas» y el ✂ del Gestor. Ahora lo llama el guardado mismo: toda forma de darle chofer a una
// orden desde la app pasa por `updateDelivery` (Gestor, «Asignar a…», «Mejor lugar», arrastre, «Pasar a…», la ficha,
// Órdenes), y es ahí donde ya se avisa al chofer de su asignación por la misma razón.

/** Quién puede partir: el espejo de `puede_partir_cargas` (157). El módulo lo mira la base; aquí solo se evita pedírselo
 *  a quien seguro no puede (ventas o almacén subiendo pallets de una orden ya asignada). */
export const ROLES_QUE_PARTEN: readonly string[] = ["admin", "logistics", "manager", "accounting"];

/**
 * Las cargas en que va una orden en un camión: llena camiones y la última lleva el resto —la regla del motor
 * (`parteOrdenesGrandes`)—: 18 en 10 → [10, 8]; 25 en 10 → [10, 10, 5]. Vacío si cabe entera (o no se sabe).
 */
export function cargasParaElCamion(total: number, capacidad: number): number[] {
  if (restoPropuesto(total, capacidad) == null) return [];
  const t = centesimas(total), c = centesimas(capacidad);
  const n = Math.ceil(t / c);
  return Array.from({ length: n }, (_, k) => (k < n - 1 ? c : t - c * (n - 1)) / 100);
}

export type OrdenAlGuardar = Pick<Delivery, "assigned_driver" | "stage" | "est_pallets" | "actual_pallets"> & { relay_step?: number | null };

/**
 * ¿Este guardado deja una orden que no cabe en el camión de su chofer? Devuelve las CARGAS en que va (vacío si no hay que
 * partir); los restos para `partir_carga` en cadena salen de ellas con `restosParaPartir`.
 *
 * Solo cuando el guardado es el que crea el desborde: le DA chofer (otro que el que tenía) o le CAMBIA los pallets a una
 * que ya lo tiene. Un guardado que no toca ni lo uno ni lo otro (una nota, la factura) no parte nada, aunque la orden ya
 * estuviera de más: esa la sigue ofreciendo el ✂ del Gestor. Y solo pendiente de ruta (lo ya recogido va entero: es lo
 * que pasó), y solo si quien guarda puede partir.
 */
export function cargasAlGuardar(antes: OrdenAlGuardar | null | undefined, cambio: Partial<OrdenAlGuardar>, capacidadDe: (chofer: string) => number, rol: string | null | undefined): number[] {
  if (!antes || !rol || !ROLES_QUE_PARTEN.includes(rol)) return [];
  if (esPasoDeRelevo(antes)) return [];   // D-898: un paso de relevo no se parte solo
  const despues = { ...antes, ...cambio };
  const chofer = (despues.assigned_driver ?? "").trim();
  if (!chofer || !ruteable(despues)) return [];
  const leDaChofer = "assigned_driver" in cambio && chofer !== (antes.assigned_driver ?? "").trim();
  const leCambiaPallets = ("est_pallets" in cambio || "actual_pallets" in cambio) && centesimas(palletsDeLaOrden(despues)) !== centesimas(palletsDeLaOrden(antes));
  if (!leDaChofer && !leCambiaPallets) return [];
  return cargasParaElCamion(palletsDeLaOrden(despues), capacidadDe(chofer));
}

/**
 * Parte en cadena: cada resto se le pide a la carga recién nacida (la madre se queda con la primera). Para en el primer
 * fallo y devuelve las nuevas que sí nacieron —son órdenes válidas, como en «Armar rutas»—.
 */
export async function parteEnCadena(partir: (id: string, resto: number) => Promise<string | null>, id: string, restos: readonly number[]): Promise<string[]> {
  const nuevas: string[] = [];
  let de = id;
  for (const resto of restos) {
    const nueva = await partir(de, resto);
    if (!nueva) break;
    nuevas.push(nueva);
    de = nueva;
  }
  return nuevas;
}

/** El aviso a quien asigna: qué se partió y en cuánto, y que cada carga se coloca con las flechas (la nueva nace sin puesto:
 *  medido en el demo, sale donde la lista pone lo provisional, no necesariamente al final); o que no se pudo y queda el ✂. */
export function avisoDePartirSola(a: { orden: string; chofer: string; capacidad: number; cargas: readonly number[]; nacidas: number }): { en: string; es: string } {
  const lista = a.cargas.map((n) => String(aLaDecima(n))).join(" + ");
  const total = aLaDecima(a.cargas.reduce((s, n) => s + centesimas(n), 0) / 100);
  if (a.nacidas < a.cargas.length - 1) {
    return {
      en: `#${a.orden} doesn't fit in ${a.chofer}'s truck (${total} of ${a.capacidad} pallets) and could not be split automatically: use ✂ in Routes.`,
      es: `#${a.orden} no cabe en el camión de ${a.chofer} (${total} de ${a.capacidad} pallets) y no se pudo partir sola: usa ✂ en Rutas.`,
    };
  }
  return {
    en: `#${a.orden} didn't fit in ${a.chofer}'s truck (${total} of ${a.capacidad} pallets): split into ${a.cargas.length} trips, ${lista}. Each load has its own P and D: place them with the arrows.`,
    es: `#${a.orden} no cabía en el camión de ${a.chofer} (${total} de ${a.capacidad} pallets): partida en ${a.cargas.length} viajes, ${lista}. Cada carga tiene su P y su D: colócalas con las flechas.`,
  };
}

/** ¿El error dice que la función no existe (la base no tiene la 157)? PostgREST: `PGRST202`; Postgres: `42883`. */
export function esFuncionAusente(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!e) return false;
  return e.code === "PGRST202" || e.code === "42883" || /could not find the function|function .* does not exist/i.test(e.message ?? "");
}

/**
 * Las columnas que una carga nueva NO copia de su madre: son de ESTA fila (id, letra, pallets), de su sitio en la ruta
 * (puesto, recogida, viaje), sus sellos, y lo hecho (recogida, salida, llegada, comprobante, fotos, CSAT). Espejo del
 * `jsonb_build_object` de `partir_carga` (157); una prueba compara las dos listas.
 */
export const COLUMNAS_PROPIAS_DE_LA_CARGA = [
  "id", "order_suffix", "est_pallets", "actual_pallets",
  "route_seq", "pickup_seq", "load_no", "load_auto",
  "created_at", "updated_at", "created_by",
  "pickup_lat", "pickup_lng", "pickup_gps_at", "departed_at", "arrived_at",
  "pod_received_by", "pod_signature", "pod_delivered_at", "pod_lat", "pod_lng", "pod_accuracy",
  "photos", "photo_meta", "delivered_address", "csat_rating", "csat_comment",
  "delivery_notes",
] as const;

/** El total y en qué campo se reparte: el recuento si lo hay (la estimación de ventas se deja como historia, como la 012), si no la estimación. */
const repartoDe = (d: { actual_pallets?: number | null; est_pallets?: number | null }) => ({ contada: d.actual_pallets != null, total: palletsDeLaOrden(d) });

/** La nota que lleva la carga nueva, como la de la partición al recoger (012). */
export const notaDeLaCarga = (etiqueta: string, letraMadre: string, resto: number, total: number) => `Split of #${etiqueta}${letraMadre} at planning: ${resto} of ${total} pallets.`;

/**
 * La carga nueva, en TypeScript (el demo y las pruebas): la madre entera menos `COLUMNAS_PROPIAS_DE_LA_CARGA`, con lo
 * suyo. Es lo que hace `partir_carga` en la base.
 */
export function copiaParaLaCarga(madre: Delivery, a: { id: string; letra: string; resto: number; ahora: string; creador: string | null }): Delivery {
  const { contada, total } = repartoDe(madre);
  const letraMadre = madre.order_suffix ?? "a";
  const copia = { ...madre } as Record<string, unknown>;
  for (const c of COLUMNAS_PROPIAS_DE_LA_CARGA) delete copia[c];
  return {
    ...(copia as unknown as Delivery),
    id: a.id, order_suffix: a.letra, est_pallets: a.resto, actual_pallets: contada ? a.resto : null,
    route_seq: null, pickup_seq: null, load_no: null, load_auto: false,
    created_at: a.ahora, updated_at: a.ahora, created_by: a.creador,
    pickup_lat: null, pickup_lng: null, pickup_gps_at: null, departed_at: null, arrived_at: null,
    pod_received_by: null, pod_signature: null, pod_delivered_at: null, pod_lat: null, pod_lng: null, pod_accuracy: null,
    photos: null, photo_meta: null, delivered_address: null, csat_rating: null, csat_comment: null,
    delivery_notes: [madre.delivery_notes, notaDeLaCarga(madre.order_code || String(madre.order_no), letraMadre, a.resto, total)].filter(Boolean).join("\n"),
  };
}

/** Lo que cambia en la madre al partir: su letra (`a` si nunca se partió) y lo que se queda. `null` si el resto no vale. */
export function madreAlPartir(madre: CargaMinima, resto: number): Partial<Delivery> | null {
  const { contada, total } = repartoDe(madre);
  if (!(total > 0) || !(resto > 0) || centesimas(resto) >= centesimas(total)) return null;
  const queda = (centesimas(total) - centesimas(resto)) / 100;
  return { order_suffix: madre.order_suffix ?? "a", ...(contada ? { actual_pallets: queda } : { est_pallets: queda }) };
}

/** Lo que cambia en cada una al repartir: `a` se queda con `palletsA`, `b` con el resto del total de las dos. `null` si no vale. */
export function alRepartir(a: CargaMinima, b: CargaMinima, palletsA: number): { a: Partial<Delivery>; b: Partial<Delivery> } | null {
  const total = centesimas(palletsDeLaOrden(a)) + centesimas(palletsDeLaOrden(b));
  if (!(palletsA > 0) || centesimas(palletsA) >= total) return null;
  const campo = (d: CargaMinima, n: number): Partial<Delivery> => (d.actual_pallets != null ? { actual_pallets: n } : { est_pallets: n });
  return { a: campo(a, palletsA), b: campo(b, (total - centesimas(palletsA)) / 100) };
}

/** Lo que cambia en `a` al juntarle `b`: suma los pallets de `b`, y pierde la letra si no queda otra hermana. */
export function alJuntar(a: CargaMinima, b: CargaMinima, hermanasQueQuedan: number): Partial<Delivery> {
  const suma = (centesimas(palletsDeLaOrden(a)) + centesimas(palletsDeLaOrden(b))) / 100;
  return { ...(a.actual_pallets != null ? { actual_pallets: suma } : { est_pallets: suma }), order_suffix: hermanasQueQuedan <= 1 ? null : a.order_suffix ?? null };
}


// ---- Editar las cargas (366) ------------------------------------------------------------------------------------
// El dueño, 2026-12-01, desde el Gestor (una orden partida en 10 y 4): «que uno también pueda cambiar esos montos a 8 y 6».
// Cada carga lleva su número; el total de las cargas que se editan no cambia, y cada una lleva al menos 1 pallet. Solo
// las cargas que siguen pendientes de ruta (las mismas etapas de `partir_carga` y `reparte_cargas`); una ya recogida o
// entregada se enseña pero no se toca. La base lo repite (`reparte_cargas_varias`, 366).

/** Lo mínimo por carga al editar. */
export const MINIMO_POR_CARGA = 1;

/** Las cargas de la familia que se pueden editar: pendientes de ruta y que no son pasos de relevo. */
export function cargasEditables<T extends CargaMinima>(hermanas: readonly T[]): T[] {
  if (hermanas.some(esPasoDeRelevo)) return [];
  return hermanas.filter((h) => !!h.order_suffix && ruteable(h));
}

/** ¿Se pueden editar las cargas de la familia de `d`? Al menos dos editables, `d` entre ellas, y un rol que parte. */
export function sePuedenEditarLasCargas(d: Pick<CargaMinima, "id">, hermanas: readonly CargaMinima[], rol: string | null | undefined): boolean {
  if (!rol || !ROLES_QUE_PARTEN.includes(rol)) return false;
  const ed = cargasEditables(hermanas);
  return ed.length >= 2 && ed.some((h) => h.id === d.id);
}

/** Quién parte A MANO una orden aún entera desde «Editar cargas» (D-1241+, el dueño 2026-12-02: cualquier orden, en 2 o
 *  3+ cargas, solo admin y gerente de logística). La base lo repite en `editar_cargas` (370). */
export const ROLES_QUE_PARTEN_A_MANO: readonly string[] = ["admin", "logistics"];

/** ¿Se puede partir a mano esta orden entera? Sin partir (sin letra ni hermanas), pendiente de ruta, no relevo, ≥ 2 pallets. */
export function sePuedePartirAMano(d: CargaMinima, hermanas: readonly CargaMinima[], rol: string | null | undefined): boolean {
  if (!rol || !ROLES_QUE_PARTEN_A_MANO.includes(rol)) return false;
  if (d.order_suffix || esPasoDeRelevo(d) || !ruteable(d)) return false;
  if (hermanas.some((h) => h.id !== d.id)) return false;
  return centesimas(palletsDeLaOrden(d)) >= 200;
}

/**
 * Con DOS cargas, cambiar una mueve la otra: la otra se queda con lo que falta para el total. Con tres o más no se toca
 * nada más (se valida la suma). `null` en un valor = el campo vacío mientras se escribe.
 */
export function ajustaAlCambiar(valores: readonly (number | null)[], indice: number, nuevo: number | null, total: number): (number | null)[] {
  const out = valores.slice();
  out[indice] = nuevo;
  if (out.length === 2 && nuevo != null && Number.isFinite(nuevo)) {
    out[1 - indice] = (centesimas(total) - centesimas(nuevo)) / 100;
  }
  return out;
}

export type ErrorDelReparto = "vacio" | "minimo" | "suma" | "sin_cambios" | "pocas";

/** ¿Vale este reparto? Cada carga con un número ≥ 1, la suma igual al total de las cargas editadas, y algo que cambie. */
export function validaReparto(actuales: readonly number[], nuevos: readonly (number | null)[]): { ok: true } | { ok: false; error: ErrorDelReparto; suma: number; total: number } {
  const total = actuales.reduce((s, n) => s + centesimas(n), 0) / 100;
  const suma = nuevos.reduce<number>((s, n) => s + (n != null && Number.isFinite(n) ? centesimas(n) : 0), 0) / 100;
  const mal = (error: ErrorDelReparto) => ({ ok: false as const, error, suma, total });
  if (actuales.length < 2 || nuevos.length !== actuales.length) return mal("pocas");
  if (nuevos.some((n) => n == null || !Number.isFinite(n))) return mal("vacio");
  if (nuevos.some((n) => centesimas(n!) < centesimas(MINIMO_POR_CARGA))) return mal("minimo");
  if (centesimas(suma) !== centesimas(total)) return mal("suma");
  if (nuevos.every((n, i) => centesimas(n!) === centesimas(actuales[i]))) return mal("sin_cambios");
  return { ok: true };
}

/** Lo que cambia en cada carga: el campo en uso (recuento si lo hay, si no estimación), como `alRepartir`. Solo las que cambian. */
export function cambiosDelReparto<T extends CargaMinima>(cargas: readonly T[], nuevos: readonly number[]): { id: string; cambio: Partial<Delivery> }[] {
  return cargas.flatMap((c, i) => {
    if (centesimas(palletsDeLaOrden(c)) === centesimas(nuevos[i])) return [];
    const n = centesimas(nuevos[i]) / 100;
    return [{ id: c.id, cambio: c.actual_pallets != null ? { actual_pallets: n } : { est_pallets: n } }];
  });
}

/** El texto del error, para el cuadro. */
export function textoDelErrorDelReparto(e: Exclude<ReturnType<typeof validaReparto>, { ok: true }>): { en: string; es: string } {
  switch (e.error) {
    case "vacio": return { en: "Enter a number on every load.", es: "Escribe un número en cada carga." };
    case "minimo": return { en: `Each load needs at least ${MINIMO_POR_CARGA} pallet.`, es: `Cada carga lleva al menos ${MINIMO_POR_CARGA} pallet.` };
    case "suma": return { en: `The loads add up to ${aLaDecima(e.suma)}; they must add up to ${aLaDecima(e.total)}.`, es: `Las cargas suman ${aLaDecima(e.suma)}; tienen que sumar ${aLaDecima(e.total)}.` };
    case "sin_cambios": return { en: "Nothing changed.", es: "No cambió nada." };
    default: return { en: "This order has no loads to edit.", es: "Esta orden no tiene cargas que editar." };
  }
}

// ---- Partir otra carga y quitar una, en el mismo cuadro (366, `editar_cargas`) -------------------------------------
// El dueño, 2026-12-01: «y la opción de poder partir otra carga en partial también». De 8/6 se parte el 6 en 4 + 2: tres
// cargas, «carga 1 de 3», «2 de 3», «3 de 3» (la numeración sale de la familia, `cargaDe`). Y una carga se puede quitar
// (vuelve a juntarse). El total no cambia nunca.

/** Una fila del cuadro: una carga que ya existe (`id`) o una nueva (`id: null`). */
export interface FilaDeCarga { id: string | null; pallets: number | null }

/** «+ Partir otra carga»: parte la fila más grande en dos mitades (la nueva, la mitad entera de abajo). `null` si ninguna llega a 2. */
export function parteOtraCarga(filas: readonly FilaDeCarga[]): FilaDeCarga[] | null {
  let mayor = -1;
  filas.forEach((f, i) => { if (f.pallets != null && f.pallets >= 2 && (mayor < 0 || f.pallets > filas[mayor].pallets!)) mayor = i; });
  if (mayor < 0) return null;
  const p = filas[mayor].pallets!;
  const nueva = Math.floor(p / 2);
  return [...filas.map((f, i) => (i === mayor ? { ...f, pallets: (centesimas(p) - centesimas(nueva)) / 100 } : f)), { id: null, pallets: nueva }];
}

/** Quitar una fila: sus pallets pasan a la primera de las que quedan (el total no cambia). Nunca deja cero filas. */
export function quitaCarga(filas: readonly FilaDeCarga[], indice: number): FilaDeCarga[] {
  if (filas.length <= 1) return filas.slice();
  const quitada = filas[indice].pallets ?? 0;
  const resto = filas.filter((_, i) => i !== indice);
  return resto.map((f, i) => (i === 0 ? { ...f, pallets: f.pallets == null ? null : (centesimas(f.pallets) + centesimas(quitada)) / 100 } : f));
}

/** ¿Vale? Cada fila ≥ 1, la suma igual al total de antes, y algo cambia (un número, una nueva o una quitada). */
export function validaEdicion(actuales: readonly { id: string; pallets: number }[], filas: readonly FilaDeCarga[]): ReturnType<typeof validaReparto> {
  const total = actuales.reduce((s, a) => s + centesimas(a.pallets), 0) / 100;
  const suma = filas.reduce<number>((s, f) => s + (f.pallets != null && Number.isFinite(f.pallets) ? centesimas(f.pallets) : 0), 0) / 100;
  const mal = (error: ErrorDelReparto) => ({ ok: false as const, error, suma, total });
  if (!filas.length || !actuales.length) return mal("pocas");
  if (filas.some((f) => f.pallets == null || !Number.isFinite(f.pallets))) return mal("vacio");
  if (filas.some((f) => centesimas(f.pallets!) < centesimas(MINIMO_POR_CARGA))) return mal("minimo");
  if (centesimas(suma) !== centesimas(total)) return mal("suma");
  const mismas = filas.length === actuales.length && filas.every((f, i) => f.id === actuales[i].id && centesimas(f.pallets!) === centesimas(actuales[i].pallets));
  if (mismas) return mal("sin_cambios");
  return { ok: true };
}

/** Lo que se le pide a la base: las que quedan (la primera, la que recibe y de la que nacen las nuevas), las quitadas y las nuevas. */
export function pedidoDeEdicion(actuales: readonly { id: string }[], filas: readonly FilaDeCarga[]): { cargas: { id: string; pallets: number }[]; quitar: string[]; nuevas: number[] } {
  const quedan = filas.filter((f): f is { id: string; pallets: number } => f.id != null && f.pallets != null);
  const ids = new Set(quedan.map((f) => f.id));
  return {
    cargas: quedan.map((f) => ({ id: f.id, pallets: centesimas(f.pallets) / 100 })),
    quitar: actuales.filter((a) => !ids.has(a.id)).map((a) => a.id),
    nuevas: filas.filter((f) => f.id == null).map((f) => centesimas(f.pallets ?? 0) / 100),
  };
}
