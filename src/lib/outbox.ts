import type { Delivery, Stage } from "@/lib/types";
import { orderLabel } from "@/lib/utils";

// ============================================================
// Outbox — deliveries completed where there's no signal.
//
// The Valley has dead zones, and a driver who marks a stop delivered in one
// used to lose it: the write failed, a red toast appeared, and if they'd
// already pulled away the work was simply gone.
//
// So a milestone that can't reach the server is written HERE instead —
// localStorage, so it survives the app being killed — and replayed the moment
// there's a connection. Until then it's layered over the server's copy, so the
// driver sees the stop as done and doesn't try to complete it twice.
//
// Deliberately narrow: only the driver's milestones (picked up / delivered)
// queue. Everything else still fails loudly, because a rep editing an order or
// an admin changing settings can see the error and retry — a driver at a
// tailgate can't.
//
// La cola es del navegador, no de la persona: cada hito lleva quién lo marcó (`userId`) y solo sale con SU sesión. Lo de
// otra persona espera a que vuelva: no se manda, no se borra y no se pinta. Al cerrar sesión la cola no se limpia.
// ============================================================

export const OUTBOX_KEY = "rtg_outbox_v1";

export interface OutboxItem {
  /** Local id, so a replay can be removed without touching the others. */
  id: string;
  deliveryId: string;
  /** The stage this milestone moves the order to. */
  stage: Stage;
  /** Columns written alongside the stage (POD, GPS, pallet count…). */
  patch: Partial<Delivery>;
  /** Audit note, replayed with the stage change. */
  note?: string;
  /** The event kind when it is not the stage itself («received», «dropped_at_store»). Replayed as-is. */
  kind?: string;
  /** When the driver actually did it — NOT when it reached the server. */
  at: string;
  /** Quién lo marcó. Sin él: lo guardó una versión anterior de la app (ver `esDelChofer`). */
  userId?: string;
  /** Failed replays, so a permanently broken item can be spotted. */
  tries: number;
}

/**
 * Is this failure "no signal" rather than "the server said no"?
 *
 * The distinction matters: a network drop should be retried forever, but a
 * rejection (no permission, illegal transition) never will succeed, and
 * queueing it would hide a real problem behind a spinner that never resolves.
 */
export function isOfflineError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = (
    typeof err === "string" ? err
    : err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message)
    : ""
  ).toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||          // Safari's wording
    msg.includes("timeout") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed")
  );
}

/**
 * ¿Falló el servidor y no la regla? Caído, saturado o con la sesión caducada: el mismo envío puede salir más tarde, así que
 * no se borra. Un `raise` de la base con código P0xxx es una regla, aunque PostgREST lo conteste con 500.
 */
export function esFalloPasajero(error: { message?: string; code?: string | null }, status: number | undefined): boolean {
  if (isOfflineError(error)) return true;
  if (!status || error.code?.startsWith("P0")) return false;
  return status >= 500 || status === 401 || status === 408 || status === 429;
}

export function loadOutbox(): OutboxItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboxItem[]) : [];
  } catch {
    // A corrupt queue must not brick the app — better to lose the queue than
    // to leave a driver staring at a broken screen.
    return [];
  }
}

/** Añade uno a lo que haya guardado AHORA: escribir la copia de la pantalla borraría lo de otra persona o de otra pestaña. */
export function guardaEnOutbox(item: OutboxItem): void {
  saveOutbox([...loadOutbox(), item]);
}

/** Quita uno, releyendo: mientras se enviaba pudo llegar otro. */
function quitaDelOutbox(id: string): void {
  saveOutbox(loadOutbox().filter((i) => i.id !== id));
}

export interface QuienMira { id: string; role?: string | null; full_name?: string | null }
export type OrdenDelHito = Partial<Pick<Delivery, "assigned_driver" | "stage" | "order_no" | "order_code" | "order_suffix">> | null | undefined;

/** Quién firmó las fotos que se tomaron con esa entrega; null si no lleva. */
function quienFirmoLasFotos(item: OutboxItem): string | null {
  const cuando = item.patch?.pod_delivered_at;
  if (!cuando) return null;
  return Object.values(item.patch.photo_meta ?? {}).find((f) => f?.at === cuando)?.by ?? null;
}

/**
 * Un hito sin dueño (de una versión anterior) solo se atribuye a un chofer en SU orden: la asignada a su nombre, o la que
 * no era de nadie y él tomó al recogerla. Si las fotos de esa entrega las firmó otra persona, no es suyo. En cualquier otro
 * caso no se sabe de quién es.
 */
export function esDelChofer(item: OutboxItem, yo: QuienMira | null | undefined, orden: OrdenDelHito): boolean {
  if (yo?.role !== "driver" || !yo.full_name || !orden) return false;
  const firmo = quienFirmoLasFotos(item);
  if (firmo && firmo !== yo.id) return false;
  return (orden.assigned_driver || item.patch?.assigned_driver) === yo.full_name;
}

/** Lo que esta persona ve de la cola: lo suyo, y lo que no tiene dueño si es de una orden suya. */
export function outboxDe(items: OutboxItem[], yo: QuienMira | null | undefined, ordenes: readonly Delivery[]): OutboxItem[] {
  if (!yo || !items.length) return [];
  return items.filter((i) => (i.userId ? i.userId === yo.id : esDelChofer(i, yo, ordenes.find((d) => d.id === i.deliveryId))));
}

/** Las únicas etapas que se guardan sin señal (`setStage`). */
export const ETAPAS_DE_LA_COLA: readonly Stage[] = ["picked_up", "delivered"];

/**
 * Las columnas que un hito guardado puede escribir, por etapa: las que `setStage` manda en cada una, desde todas las
 * pantallas. UNA COLUMNA NUEVA que se escriba al recoger o al entregar hay que sumarla aquí (outbox-columnas.test.ts lo
 * comprueba). `assigned_driver` va aparte: ver `parcheParaEnviar`.
 */
export const COLUMNAS_DE_LA_COLA: Partial<Record<Stage, readonly (keyof Delivery)[]>> = {
  picked_up: ["pickup_lat", "pickup_lng", "pickup_gps_at", "actual_pallets", "order_suffix", "delivery_date"],
  delivered: [
    "pod_received_by", "pod_signature", "pod_delivered_at", "pod_lat", "pod_lng", "pod_accuracy", "delivered_address",
    "photos", "photo_meta",
  ],
};

/**
 * Y las que solo escribe quien no es chofer: la factura de la que recoge el cliente en la tienda, y lo que se vacía al deshacer una
 * entrega (`loQueSeVacia`), que vuelve a `picked_up`.
 */
export const COLUMNAS_DE_LA_COLA_SIN_CHOFER: Partial<Record<Stage, readonly (keyof Delivery)[]>> = {
  picked_up: ["invoice_num", "pod_delivered_at", "delivered_address", "done_sort_at"],
  delivered: ["invoice_num"],
};

/**
 * Lo que se manda de un hito guardado: solo las columnas de su etapa. El chofer se apunta al recoger una orden sin chofer, y
 * solo a sí mismo. Lo demás se quita y se devuelve en `quitadas`; el hito sale igual.
 */
export function parcheParaEnviar(item: OutboxItem, yo: QuienMira, orden: OrdenDelHito): { parche: Partial<Delivery>; quitadas: string[] } {
  const puede: readonly string[] = [
    ...(COLUMNAS_DE_LA_COLA[item.stage] ?? []),
    ...(yo.role === "driver" ? [] : COLUMNAS_DE_LA_COLA_SIN_CHOFER[item.stage] ?? []),
  ];
  const seApunta = item.stage === "picked_up" && yo.role === "driver" && !!yo.full_name
    && item.patch?.assigned_driver === yo.full_name && !!orden && !orden.assigned_driver?.trim();
  const parche: Record<string, unknown> = {};
  const quitadas: string[] = [];
  for (const [columna, valor] of Object.entries(item.patch ?? {})) {
    if (columna === "stage") continue;   // la etapa la pone el propio hito
    if (puede.includes(columna) || (columna === "assigned_driver" && seApunta)) parche[columna] = valor;
    else quitadas.push(columna);
  }
  return { parche: parche as Partial<Delivery>, quitadas };
}

export interface EnvioDelOutbox {
  yo: QuienMira;
  /** De quién es la sesión AHORA, no la persona con la que cargó la página. */
  quien: () => Promise<string | null>;
  /** La orden como la ve esta sesión; null si no la ve. Lanza si no se pudo preguntar. */
  ordenDe: (id: string) => Promise<OrdenDelHito>;
  /** Escribe la etapa del hito y `parche` (nunca `item.patch`, que es lo que haya en el almacenamiento). */
  envia: (item: OutboxItem, parche: Partial<Delivery>) => Promise<"ok" | "offline" | "rejected">;
  /** Los sin dueño por los que ya se preguntó, y qué se supo: una pregunta por carga de la página, no una por minuto. */
  preguntados: Map<string, SinDueno>;
}

/** Un hito sin dueño en una orden que esta persona ve y a la que ese paso le sigue faltando. */
export interface PorMarcar { id: string; stage: Stage; orden: string }
/** "ajeno": no se sabe de quién es ni se puede decir más. "hecho": la orden ya pasó por ahí, no hay nada que pedir. */
export type SinDueno = "ajeno" | "hecho" | PorMarcar;

const LE_FALTA: Partial<Record<Stage, readonly Stage[]>> = {
  picked_up: ["approved", "fulfilling", "ready"],
  delivered: ["approved", "fulfilling", "ready", "picked_up"],
};

/**
 * Qué se puede decir de un hito sin dueño que no es del chofer que está dentro. A la oficina y a almacén, que son quienes
 * pudieron marcarlo, se les dice la orden (solo si su sesión la ve) para que la marquen de nuevo. No se manda ni se borra.
 */
export function queDecirSinDueno(item: OutboxItem, yo: QuienMira, orden: OrdenDelHito): SinDueno {
  if (yo.role === "driver" || !orden?.stage || orden.order_no == null) return "ajeno";
  if (!LE_FALTA[item.stage]?.includes(orden.stage)) return "hecho";
  return { id: item.id, stage: item.stage, orden: orderLabel({ ...orden, order_no: orden.order_no }) };
}

export interface ResultadoDelOutbox {
  resueltos: string[];
  /** Los que esperan a otra persona. */
  deOtros: string[];
  /** Los que no se sabe de quién son. */
  sinDueno: string[];
  /** De los sin dueño, los que esta persona puede marcar de nuevo. */
  porMarcar: PorMarcar[];
}

/**
 * Manda lo de `yo`, en orden, y quita cada uno cuando el servidor contestó. Se para al primer «sin señal» y si la sesión
 * cambia de persona a medias: entonces la respuesta no dice nada del hito, y se queda para su dueño.
 * Un fallo del servidor cuenta como «sin señal»: tampoco se salta, porque una orden puede depender de la anterior (relevos).
 */
export async function vaciaOutbox(o: EnvioDelOutbox): Promise<ResultadoDelOutbox> {
  const r: ResultadoDelOutbox = { resueltos: [], deOtros: [], sinDueno: [], porMarcar: [] };
  const apunta = (id: string, que: SinDueno) => {
    if (que === "ajeno") r.sinDueno.push(id);
    else if (que !== "hecho") r.porMarcar.push(que);
  };
  for (const it of loadOutbox()) {
    try {
      if (await o.quien() !== o.yo.id) break;
      if (it.userId && it.userId !== o.yo.id) { r.deOtros.push(it.id); continue; }
      if (!ETAPAS_DE_LA_COLA.includes(it.stage)) { r.sinDueno.push(it.id); continue; }   // la app solo encola estas dos
      const yaSeSabe = it.userId ? undefined : o.preguntados.get(it.id);
      if (yaSeSabe) { apunta(it.id, yaSeSabe); continue; }
      const orden = !it.userId || it.patch?.assigned_driver ? await o.ordenDe(it.deliveryId) : null;
      if (!it.userId && !esDelChofer(it, o.yo, orden)) {
        const que = queDecirSinDueno(it, o.yo, orden);
        o.preguntados.set(it.id, que);
        apunta(it.id, que);
        continue;
      }
      const { parche, quitadas } = parcheParaEnviar(it, o.yo, orden);
      if (quitadas.length) console.warn(`[outbox] ${it.stage}: columnas que no se mandan: ${quitadas.join(", ")}`);
      const respuesta = await o.envia(it, parche);
      if (respuesta === "offline" || await o.quien() !== o.yo.id) break;
      quitaDelOutbox(it.id);
      r.resueltos.push(it.id);
    } catch {
      break;   // sin red otra vez: el resto se queda
    }
  }
  return r;
}

/**
 * Lo que se le dice a quien está dentro sobre lo que espera en este equipo. Lo ajeno va sin nombres ni órdenes; las de
 * `porMarcar` sí dicen cuál, porque esa persona ya ve esas órdenes, y van primero: piden hacer algo.
 */
export function avisoDeAjenos(deOtros: number, sinDueno: number, lang: "en" | "es", porMarcar: readonly PorMarcar[] = []): string | null {
  const partes: string[] = [];
  if (porMarcar.length) {
    const cuales = porMarcar.slice(0, MAX_EN_EL_AVISO).map((p) => (lang === "es"
      ? `#${p.orden} (${p.stage === "delivered" ? "entregada" : "recogida"})`
      : `#${p.orden} (${p.stage === "delivered" ? "delivered" : "picked up"})`)).join(", ")
      + (porMarcar.length > MAX_EN_EL_AVISO ? (lang === "es" ? ` y ${porMarcar.length - MAX_EN_EL_AVISO} más` : ` and ${porMarcar.length - MAX_EN_EL_AVISO} more`) : "");
    partes.push(lang === "es"
      ? `⚠ Se marcó sin señal en este equipo y NO se envió: ${cuales}. Si lo marcó usted, márquelo de nuevo.`
      : `⚠ Marked on this device with no signal and NOT sent: ${cuales}. If you marked it, mark it again.`);
  }
  if (deOtros) partes.push(lang === "es"
    ? `En este equipo hay ${deOtros} cambio(s) sin enviar de otra persona: saldrán cuando entre quien los marcó.`
    : `This device has ${deOtros} unsent change(s) from someone else: they will send when that person signs in.`);
  if (sinDueno) partes.push(lang === "es"
    ? `En este equipo hay ${sinDueno} cambio(s) sin enviar y no se sabe de quién son. Si marcó una orden sin señal y no aparece, márquela de nuevo.`
    : `This device has ${sinDueno} unsent change(s) and it is not known whose they are. If you marked an order with no signal and it does not show, mark it again.`);
  return partes.length ? partes.join(" ") : null;
}

const MAX_EN_EL_AVISO = 3;
const CLAVE_AVISADO = "rtg_outbox_avisado_v1";
/** Lo ya dicho en esta página, por si el almacenamiento no deja guardarlo. */
const dichoAqui = new Set<string>();

/**
 * El aviso que toca enseñar a esta persona, o null. Cada cosa que espera se le dice UNA vez a cada persona, en cualquier
 * pestaña; lo que puede marcar de nuevo, una vez al día mientras a la orden le falte ese paso. `hoy` es la fecha local.
 */
export function avisoParaEstaPersona(yo: QuienMira, r: ResultadoDelOutbox, lang: "en" | "es", hoy: string): string | null {
  const claves = [...r.deOtros, ...r.sinDueno, ...r.porMarcar.map((p) => `${p.id}@${hoy}`)];
  const guardado = leeAvisado();
  const ya = guardado[yo.id] ?? [];
  if (!claves.some((c) => !ya.includes(c) && !dichoAqui.has(`${yo.id}/${c}`))) return null;
  for (const c of claves) dichoAqui.add(`${yo.id}/${c}`);
  // Solo se recuerda lo que sigue en la cola: la lista no crece.
  const enCola = new Set(loadOutbox().map((i) => i.id));
  const quedan = [...new Set([...ya, ...claves])].filter((c) => enCola.has(c.split("@")[0]) && (!c.includes("@") || c.endsWith(`@${hoy}`)));
  try {
    window.localStorage.setItem(CLAVE_AVISADO, JSON.stringify({ ...guardado, [yo.id]: quedan }));
  } catch {
    /* sin sitio: lo recuerda esta página */
  }
  return avisoDeAjenos(r.deOtros.length, r.sinDueno.length, lang, r.porMarcar);
}

function leeAvisado(): Record<string, string[]> {
  try {
    const v = JSON.parse(window.localStorage.getItem(CLAVE_AVISADO) ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string[]] => Array.isArray(e[1])));
  } catch {
    return {};
  }
}

export function saveOutbox(items: OutboxItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch {
    /* storage full or blocked — the in-memory copy still works this session */
  }
}

/**
 * Layer queued milestones over the server's rows.
 *
 * Applied newest-last so that if a driver picked up AND delivered the same
 * order while offline, the row ends up delivered rather than flickering back.
 */
export function applyOutbox(deliveries: Delivery[], items: OutboxItem[]): Delivery[] {
  if (!items.length) return deliveries;
  const byDelivery = new Map<string, OutboxItem[]>();
  for (const it of items) {
    const list = byDelivery.get(it.deliveryId) ?? [];
    list.push(it);
    byDelivery.set(it.deliveryId, list);
  }
  return deliveries.map((d) => {
    const queued = byDelivery.get(d.id);
    if (!queued) return d;
    let out = d;
    for (const it of [...queued].sort((a, b) => a.at.localeCompare(b.at))) {
      out = { ...out, ...it.patch, stage: it.stage };
    }
    return out;
  });
}

/** Ids with something still waiting to be sent — drives the "pending" mark. */
export function pendingIds(items: OutboxItem[]): Set<string> {
  return new Set(items.map((i) => i.deliveryId));
}
