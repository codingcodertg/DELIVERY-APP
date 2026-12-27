import { KINDS_IMPORTANTES } from "@/lib/clase-del-aviso";
import { textoEnTuIdioma } from "@/lib/aviso-en-tu-idioma";
import {
  KIND_COTIZACION_HECHA, KIND_EMPLEADO_NUEVO, KIND_ENTREGA_PROGRAMADA, KIND_ENVIO_BAJO_DESCUENTO, KIND_INVENTARIO_ACTUALIZADA,
  KIND_INVENTARIO_NUEVA, KIND_LEAD_CITA, KIND_MERMA_AJUSTADA, KIND_MERMA_APROBADA, KIND_MERMA_RESUMEN_DEL_DIA,
  KIND_RECOGIDA_SIN_LISTO_SUPERVISOR, KIND_SIN_FECHA_UNA_SEMANA,
  KIND_SOLICITUD_CLIENTE_GERENTE, KIND_SOLICITUD_RESPONDIDA_GERENTE,
} from "@/lib/avisos-matriz";

// ============================================================
// Qué avisos de la campana suenan en el teléfono, y con qué texto (2026-12-05).
//
// El dueño pidió push para lo importante: anulada, rechazada, reprogramada, rechazo del cliente en la puerta, pallets
// corregidos, «espera tu aprobación» y el aviso de la hora de corte. Antes el push solo salía si el navegador de quien
// hacía el cambio llamaba a `/api/push` (y solo tres sitios lo hacían). Ahora lo manda el servidor: un trigger en
// `public.notifications` (migración 381) despierta `/api/cron/avisos-al-telefono`, que barre lo nuevo sin empujar.
//
// D-880 se revirtió en parte (dueño, 2026-12-05): asignar parada, ruta publicada y respuesta a la ayuda vuelven a sonar. El chat de un admin
// suena, pero lo empuja su propia ruta (`/api/chat/send`), así que aquí no está: saldría dos veces.
//
// ¡Esta lista vive también en SQL (el trigger `avisa_al_telefono`, hoy el de la migración 386)! `push-de-avisos.test.ts`
// comprueba que sean iguales.
// ============================================================

/** Además de los importantes de la campana: los de aprobación, que suenan pero no cuentan en el número rojo.
 *  `pending_deadline_sales` ya no sale (matriz 2026-12-07, fila 5: sin columna de Ventas). */
export const KINDS_DE_APROBACION: readonly string[] = ["pending", "pending_deadline_manager"];

/** El dueño, 2026-12-05: vuelven a sonar (revierte D-880 para estos tres): parada asignada, ruta publicada y respuesta a la ayuda. */
export const KINDS_DE_CHOFER_Y_AYUDA: readonly string[] = ["assigned", "route_published", "ayuda_respuesta"];

/**
 * La matriz del dueño (2026-12-07, `avisos-matriz.ts`): todo lo que la hoja marca «Bell + Push» (y cada «TBD», que el
 * dueño decidió que sea campana + push). Las etapas `ready`, `picked_up` y `delivered` solo le llegan al vendedor
 * (fila 13). No cuentan en el número rojo: son secundarios que suenan.
 */
export const KINDS_DE_LA_MATRIZ_CON_PUSH: readonly string[] = [
  KIND_MERMA_AJUSTADA, KIND_MERMA_APROBADA, KIND_MERMA_RESUMEN_DEL_DIA,
  KIND_ENVIO_BAJO_DESCUENTO, KIND_ENTREGA_PROGRAMADA, KIND_RECOGIDA_SIN_LISTO_SUPERVISOR, KIND_SIN_FECHA_UNA_SEMANA,
  "ready", "picked_up", "delivered",
  KIND_LEAD_CITA, KIND_COTIZACION_HECHA,
  KIND_SOLICITUD_CLIENTE_GERENTE, KIND_SOLICITUD_RESPONDIDA_GERENTE,
  KIND_INVENTARIO_NUEVA, KIND_INVENTARIO_ACTUALIZADA, KIND_EMPLEADO_NUEVO,
];

/**
 * Importantes que NO suenan: la hoja (filas 23–25) pone solo «Bell» al admin y al vendedor en las solicitudes de
 * cliente. Siguen en el número rojo; el push lo llevan las copias para Nick y los gerentes (`*_gerente`).
 */
export const KINDS_IMPORTANTES_SIN_PUSH: readonly string[] = KINDS_IMPORTANTES.filter((k) => k.startsWith("cliente_solicitud_"));

export const KINDS_CON_PUSH: readonly string[] = [
  ...KINDS_IMPORTANTES.filter((k) => !KINDS_IMPORTANTES_SIN_PUSH.includes(k)),
  ...KINDS_DE_APROBACION, ...KINDS_DE_CHOFER_Y_AYUDA, ...KINDS_DE_LA_MATRIZ_CON_PUSH,
];

export function suenaEnElTelefono(kind: string | null | undefined): boolean {
  return !!kind && KINDS_CON_PUSH.includes(kind);
}

/** Solo se empuja lo recién creado: un aviso viejo no despierta a nadie a medianoche. */
export const EDAD_MAXIMA_DEL_PUSH_MS = 5 * 60_000;

export function idiomaDe(language: string | null | undefined): "en" | "es" {
  return language === "es" ? "es" : "en";
}

/** Título y cuerpo del push en el idioma de quien lo recibe (`profiles.language`). */
export function textoDelPush(n: { message: string; message_es?: string | null }, language: string | null | undefined): { title: string; body: string } {
  const lang = idiomaDe(language);
  return { title: lang === "es" ? "RTG Hub · Aviso" : "RTG Hub · Notice", body: textoEnTuIdioma(n, lang) };
}

/**
 * Las suscripciones hechas desde el navegador de un teléfono Android llevan esta marca en el endpoint (`endpointParaGuardar`). Es un
 * fragmento de URL: no viaja al servicio de push, y dice de qué aparato es sin una columna nueva.
 */
export const MARCA_ANDROID = "#android";
export const esNavegadorDeAndroid = (s: { endpoint: string }): boolean => (`#${s.endpoint.split("#")[1] ?? ""}`).split(".")[0] === MARCA_ANDROID;

/**
 * A qué aparatos de una persona se manda: a TODOS, y a cada uno una sola vez (2026-12-26). Antes era un solo sistema, y
 * quien tenía la app de Android y además un iPhone o un navegador en la PC se quedaba sin avisos en uno de los dos.
 *
 * Los dos sistemas solo coinciden en el mismo aparato cuando un teléfono Android tiene la app Y los avisos encendidos en
 * su navegador: ahí suena la app, y el navegador queda en `reserva` por si la app ya no está. Quien solo tiene la app de
 * Android recibe lo mismo que antes. Con `enTodos` (`avisos-web/en-todos.ts`) no hay reserva: suenan los dos.
 */
export function destinosDelPush<S extends { endpoint: string }>(hay: { tokens: string[]; subs: S[]; fcmListo: boolean; webListo: boolean; enTodos?: boolean }): { tokens: string[]; subs: S[]; reserva: S[] } {
  const tokens = hay.fcmListo ? hay.tokens : [];
  const subs = hay.webListo ? hay.subs : [];
  return tokens.length && !hay.enTodos
    ? { tokens, subs: subs.filter((s) => !esNavegadorDeAndroid(s)), reserva: subs.filter(esNavegadorDeAndroid) }
    : { tokens, subs, reserva: [] };
}

/**
 * El texto de un aviso que insertó un CLIENTE (`created_by` no nulo, migración 381). El `message` lo escribió el
 * navegador y la RLS deja insertar avisos para otros, así que el servidor NO lo empuja tal cual: arma el texto del
 * `kind` con la etiqueta de la orden leída de la base. El texto completo sigue en la campana.
 */
export function textoDeServidor(kind: string, etiqueta: string | null, language: string | null | undefined): { title: string; body: string } {
  const es = idiomaDe(language) === "es";
  const x = etiqueta ? ` ${etiqueta}` : "";
  const dos = etiqueta ? `: ${etiqueta}` : "";
  const t: Record<string, [string, string]> = {
    canceled: [`Order${x} was canceled`, `La orden${x} fue anulada`],
    rejected: [`Order${x} was rejected`, `La orden${x} fue rechazada`],
    customer_rejected: [`The customer rejected order${x}`, `El cliente rechazó la orden${x}`],
    rescheduled: [`Order${x} was rescheduled`, `La orden${x} se reprogramó`],
    pallets_corrected: [`Pallets changed on order${x} — check the route and the truck`, `Cambiaron los pallets de la orden${x} — revisa la ruta y el camión`],
    pending: [`Order${x} is awaiting your approval`, `La orden${x} espera tu aprobación`],
    assigned: [`Stop${x} was assigned to you`, `Se te asignó la parada${x}`],
    route_published: ["Your route was published — open the app to see it", "Se publicó tu ruta — abre la app para verla"],
    ayuda_respuesta: ["You got a reply to your help request", "Tienes una respuesta a tu solicitud de ayuda"],
    pending_deadline_manager: [`Order${x} is still pending approval and needs immediate action`, `La orden${x} sigue esperando aprobación y necesita atención inmediata`],
    pending_deadline_sales: [`Your order${x} is still pending approval — follow up with your manager`, `Tu orden${x} sigue esperando aprobación — habla con tu gerente`],
    // Matriz 2026-12-07: los que inserta un navegador.
    ready: [`Your order${x} is ready for delivery`, `Tu orden${x} está lista para entregar`],
    picked_up: [`Your order${x} was picked up — out for delivery`, `Tu orden${x} fue recogida — va en camino`],
    delivered: [`Your order${x} was delivered`, `Tu orden${x} fue entregada`],
    fee_below_discount: [`Order${x}: the delivery fee is below the discount price — check it`, `Orden${x}: el envío está por debajo del precio con descuento — revísalo`],
    delivery_scheduled: [`New delivery scheduled: order${x}`, `Nueva entrega programada: orden${x}`],
    picked_up_not_ready_sup: [`Order${x} was picked up before it was marked ready`, `La orden${x} se recogió antes de marcarla lista`],
    // 2026-12-27: faltaban, y salían como «Tienes un aviso nuevo». Como todos los de esta tabla, solo se usan si el aviso lo
    // insertó un navegador (`created_by`): hoy, `approved` y `picked_up_not_ready`. Los demás los insertan funciones SECURITY
    // DEFINER (386: `created_by` nulo) o el servidor, y esos van por `textoDelPush`; están por si alguno llega de un navegador.
    // «Está aprobada» y no «fue aprobada»: `approved` también avisa de una orden restaurada (`restaurar-orden.ts`).
    approved: [`Order${x} is approved — ready to prepare`, `La orden${x} está aprobada — lista para preparar`],
    picked_up_not_ready: [`Order${x} was picked up before it was marked ready`, `La orden${x} se recogió antes de marcarla lista`],
    tomada_por_chofer: [`A driver took order${x}`, `Un chofer tomó la orden${x}`],
    assign_request: [`New assign request${dos}`, `Nueva solicitud de asignación${dos}`],
    assign_request_approved: [`Your assign request was approved${dos}`, `Tu solicitud de asignación fue aprobada${dos}`],
    assign_request_rejected: [`Your assign request was rejected${dos}`, `Tu solicitud de asignación fue rechazada${dos}`],
    solicitud_respondida_gerente: [`A request from your store was updated${dos}`, `Se actualizó una solicitud de tu tienda${dos}`],
    no_delivery_date_7d: [`Order${x} still has no delivery date a week after it was created`, `La orden${x} sigue sin fecha de entrega a una semana de crearse`],
    scrap_adjusted: ["Scrap was adjusted", "Se ajustó una merma"],
    scrap_approved: ["Scrap was approved", "Se aprobó una merma"],
    scrap_daily_summary: ["Today's scrap summary is ready", "Ya está el resumen de merma de hoy"],
    lead_appointment: ["A lead reached Appointment or a later stage", "Un lead llegó a Cita o a una etapa posterior"],
    quote_created: ["A quote was made", "Se hizo una cotización"],
    inventory_request_new: ["New inventory request", "Nueva solicitud de inventario"],
    inventory_request_updated: ["An inventory request was updated", "Se actualizó una solicitud de inventario"],
    employee_added: ["A new employee was added", "Se agregó un empleado nuevo"],
  };
  const par = t[kind] ?? (kind.startsWith("cliente_") ? ["New notice in Customers", "Nuevo aviso en Clientes"] : ["You have a new notice", "Tienes un aviso nuevo"]);
  return { title: es ? "RTG Hub · Aviso" : "RTG Hub · Notice", body: es ? par[1] : par[0] };
}

/** Roles que avisan a cualquiera (los mismos de `/api/push`). */
export const ROLES_QUE_AVISAN_A_CUALQUIERA = ["admin", "manager", "logistics"];
/** Roles de oficina/almacén que avisan de una orden que existe (aprobar, anular, corregir pallets). */
export const ROLES_QUE_AVISAN_DE_UNA_ORDEN = ["accounting", "warehouse"];

/**
 * ¿Se empuja un aviso insertado por un cliente? Sí si es para sí mismo, si quien lo creó avisa a cualquiera, o si va
 * de una orden y quien lo creó tiene que ver con ella (oficina/almacén, su vendedor, quien la creó, o su chofer).
 */
export function creadorPuedeAvisar(a: {
  creador: { id: string; role: string | null; full_name: string | null } | null;
  destinatario: string;
  orden: { created_by: string | null; assigned_sales_rep: string | null; assigned_driver: string | null } | null;
}): boolean {
  const { creador, destinatario, orden } = a;
  if (!creador) return false;
  if (creador.id === destinatario) return true;
  if (creador.role && ROLES_QUE_AVISAN_A_CUALQUIERA.includes(creador.role)) return true;
  if (!orden) return false;
  if (creador.role && ROLES_QUE_AVISAN_DE_UNA_ORDEN.includes(creador.role)) return true;
  if (orden.created_by === creador.id || orden.assigned_sales_rep === creador.id) return true;
  return creador.role === "driver" && !!creador.full_name && orden.assigned_driver === creador.full_name;
}
