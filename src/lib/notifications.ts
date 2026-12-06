import type { Profile, Stage } from "@/lib/types";
import { soloActivos } from "@/lib/baja";

// ============================================================
// Role-targeted, in-app notifications.
//
// A stage transition fans out to the people who need to act next:
//   → pending    managers          "an order needs approval"
//   → approved   warehouse + sales "approved — fulfill it" / "your order was approved"
//   → rejected   sales             "your order was rejected (reason)"
//   → ready      sales             "your order is ready"
//   → delivered  sales             "your order was delivered"
//   → canceled   managers + office "<rep> canceled order #X: reason" — only when a sales rep cancels (D-656)
//                + the order's sales rep, always (D-880)
//
// The same logic drives both the Supabase and local providers, so the
// two stay in lock-step. The actor is never notified about their own action.
// ============================================================

export interface AppNotification {
  id: string;
  user_id: string;          // recipient
  delivery_id: string | null;
  order_no: number | null;
  kind: string;             // pending / approved / rejected / ready / delivered
  message: string;
  read: boolean;
  created_at: string;
  /** D-867 (243): a dónde lleva el aviso (ruta interna). Sin la 243, no viene. */
  link?: string | null;
  /** D-867 (243): el texto en español; `message` es el inglés. Sin la 243, no viene. */
  message_es?: string | null;
}

/** A notification about to be created (id/read/created_at supplied by the store). */
export type NotifSeed = Pick<AppNotification, "user_id" | "delivery_id" | "order_no" | "kind" | "message"> & { message_es?: string | null };

export function notificationsForStage(args: {
  stage: Stage;
  order_no: number | null;
  order_code?: string | null;
  delivery_id: string | null;
  creatorId: string | null;
  actorId: string | null;
  /** El rol de quien hace el cambio. Hoy solo lo mira la anulación: la de un vendedor se avisa a la oficina (D-656). */
  actorRole?: Profile["role"] | null;
  users: Profile[];
  reason?: string | null;
  /** D-898 (256): el nombre de un paso de transferencia por relevo («#Tr-1111-a»). Sin él, el código de siempre. */
  etiqueta?: string | null;
  /** D-898: es un paso de relevo y después de él quedan más. Entonces «entregado» es «llegó a la tienda de relevo». */
  faltanPasos?: boolean;
}): NotifSeed[] {
  const { stage, order_no, order_code, delivery_id, creatorId, actorId, actorRole, users, reason, etiqueta, faltanPasos } = args;
  const seeds: NotifSeed[] = [];
  const label = etiqueta || (order_code ? `#${order_code}` : (order_no != null ? `#${order_no}` : ""));

  const push = (userId: string | null | undefined, kind: string, message: string) => {
    if (!userId || userId === actorId) return;          // never notify the actor
    if (seeds.some((s) => s.user_id === userId && s.kind === kind)) return; // de-dupe
    seeds.push({ user_id: userId, delivery_id, order_no, kind, message });
  };

  const withRole = (role: Profile["role"]) => soloActivos(users).filter((u) => u.role === role); // D-707

  switch (stage) {
    case "pending":
      // También a Office (`accounting`), que es quien aprueba lo que llega por hora de corte o cupo (D-639). El motivo
      // va en el aviso: quien aprueba tiene que saber qué está aprobando sin abrir la orden.
      for (const m of [...withRole("manager"), ...withRole("accounting")]) push(m.id, "pending", `Order ${label} is awaiting your approval${reason ? `: ${reason}` : ""}`);
      break;
    case "approved":
      for (const w of withRole("warehouse")) push(w.id, "approved", `Order ${label} was approved — ready to prepare`);
      push(creatorId, "approved", `Your order ${label} was approved`);
      break;
    case "rejected":
      push(creatorId, "rejected", `Your order ${label} was rejected${reason ? `: ${reason}` : ""}`);
      break;
    case "ready":
      push(creatorId, "ready", `Order ${label} is ready for delivery`);
      break;
    case "picked_up":
      push(creatorId, "picked_up", etiqueta ? `Transfer step ${label} was picked up — on its way` : `Order ${label} was picked up — out for delivery`);
      break;
    case "delivered":
      // Un paso de relevo que no es el último llegó a la tienda de relevo: la ORDEN todavía no está entregada.
      push(creatorId, "delivered", etiqueta
        ? (faltanPasos ? `Transfer step ${label} reached the relay store — the order is not delivered yet, the next step is still to go` : `Transfer step ${label} was delivered — the order is complete`)
        : `Order ${label} was delivered`);
      break;
    case "canceled": {
      // D-656 (migración 191): el vendedor anula SU orden hasta «Listo» (D-663, 192) sin pasar por nadie, así que la oficina
      // —gerente y Office, los mismos de D-639— se entera aquí, con el motivo. Lo que anula la oficina no se avisa: es suyo.
      // D-676 (196): y el chofer, que anula SU orden ya recogida.
      // D-880: y SIEMPRE a su vendedor (quien la creó o a quien se le asignó), que es de quien es la orden. Si la anula él
      // mismo, `push` no le avisa (nunca al que actúa).
      push(creatorId, "canceled", `Your order ${label} was canceled${reason ? `: ${reason}` : ""}`);
      if (actorRole !== "sales" && actorRole !== "driver") break;
      const quien = users.find((u) => u.id === actorId)?.full_name?.trim() || (actorRole === "driver" ? "A driver" : "A sales rep");
      for (const m of [...withRole("manager"), ...withRole("accounting")]) push(m.id, "canceled", `${quien} canceled order ${label}${reason ? `: ${reason}` : ""}`);
      break;
    }
    default:
      break;
  }
  return seeds;
}

// ---- Assignment ------------------------------------------------------------
// Stage changes tell people an order MOVED. Being handed the work is a
// different event entirely, and it was the one nobody was told about: a
// dispatcher could build a driver's whole day and the driver would only find
// out by opening the app and looking.

/** The kind used for "a stop was assigned to you". */
export const ASSIGNED_KIND = "assigned";

/**
 * El aviso de que una solicitud de ayuda ya está atendida (D-301).
 *
 * Vive aquí, con el otro `kind`, porque el vocabulario de la campana es de la campana: quien pinta el
 * punto (`NotificationBell`) necesita la clave sin tener que saber nada de solicitudes de ayuda.
 */
export const AYUDA_ATENDIDA_KIND = "ayuda_atendida";

/**
 * Tell a driver a stop is theirs.
 *
 * Returns null when there's nobody to tell — an unassignment, a driver name
 * that doesn't match a real user (Routes Manager allows temporary lanes), or
 * the driver assigning it to themselves, which happens when they claim an
 * unowned order at pickup.
 */
export function assignmentNotification(args: {
  driverName: string | null | undefined;
  order_no: number | null;
  order_code?: string | null;
  delivery_id: string | null;
  delivery_date?: string | null;
  users: Profile[];
  actorId: string | null;
}): NotifSeed | null {
  const { driverName, order_no, order_code, delivery_id, delivery_date, users, actorId } = args;
  if (!driverName) return null;
  const driver = users.find((u) => u.role === "driver" && u.full_name === driverName);
  if (!driver || driver.id === actorId) return null;
  const label = order_code ? `#${order_code}` : (order_no != null ? `#${order_no}` : "");
  const when = delivery_date ? ` for ${delivery_date}` : "";
  return {
    user_id: driver.id,
    delivery_id,
    order_no,
    kind: ASSIGNED_KIND,
    message: `Stop ${label} was assigned to you${when}`,
  };
}

/**
 * Una orden reprogramada (D-880): se le dice a su vendedor —el mismo a quien se le dice que se aprobó o se entregó
 * (`orderOwner`)—, nunca a quien la reprograma. Es de los avisos importantes (`lib/clase-del-aviso.ts`).
 */
export function avisoDeReprogramacion(args: {
  ownerId: string | null;
  actorId: string | null;
  order_no: number | null;
  order_code?: string | null;
  delivery_id: string;
  fechaAntes: string | null;
  fechaNueva: string;
}): NotifSeed | null {
  const { ownerId, actorId, order_no, order_code, delivery_id, fechaAntes, fechaNueva } = args;
  if (!ownerId || ownerId === actorId) return null;
  const label = order_code ? `#${order_code}` : (order_no != null ? `#${order_no}` : "");
  return {
    user_id: ownerId,
    delivery_id,
    order_no,
    kind: "rescheduled",
    message: `Your order ${label} was rescheduled${fechaAntes ? ` from ${fechaAntes}` : ""} to ${fechaNueva}`,
  };
}
