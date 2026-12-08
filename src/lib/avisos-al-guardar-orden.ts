import type { NotifSeed } from "@/lib/notifications";
import type { NamedLocation } from "@/lib/types";
import { soloActivos } from "@/lib/baja";
import { mismaTiendaOGrupo } from "@/lib/store-group";
import { esSupervisorDeAlmacen, KIND_ENTREGA_PROGRAMADA, KIND_ENVIO_BAJO_DESCUENTO } from "@/lib/avisos-matriz";

// ============================================================
// Avisos que salen al GUARDAR una orden (matriz del dueño, 2026-12-07):
//   · Fila 6: «Customer delivery below price discount» → Manager + AP (campana + push). Sale cuando el envío queda por
//     debajo del precio con descuento y antes no lo estaba (una vez por cruce, no en cada guardado).
//   · Fila 8: «New delivery was scheduled» → supervisor de almacén de la tienda (campana + push). «Programada» = la orden
//     recibe fecha de entrega (antes no tenía).
// Un borrador no avisa de nada: todavía no está programado. Nunca se avisa a quien guarda.
// ============================================================

export interface OrdenParaAviso {
  id: string;
  order_no: number | null;
  order_code?: string | null;
  stage?: string | null;
  store?: string | null;
  delivery_date?: string | null;
  delivery_fee?: number | null;
}

interface Persona { id: string; role: string; store?: string | null; permissions?: string[] | null; left_at?: string | null }

export function avisosAlGuardarOrden(args: {
  antes: Pick<OrdenParaAviso, "delivery_date" | "delivery_fee" | "stage"> | null;
  despues: OrdenParaAviso;
  /** El precio con descuento que la pantalla calculó (`feeSuggestion.discount`); null si la orden no lo tiene. */
  descuento: number | null | undefined;
  users: readonly Persona[];
  actorId: string | null | undefined;
  tiendas: readonly NamedLocation[];
}): NotifSeed[] {
  const { antes, despues, descuento, users, actorId, tiendas } = args;
  if ((despues.stage ?? "draft") === "draft") return [];
  const activos = soloActivos(users as Persona[]).filter((u) => u.id !== actorId);
  const etiqueta = despues.order_code ? `#${despues.order_code}` : despues.order_no != null ? `#${despues.order_no}` : "";
  const seeds: NotifSeed[] = [];
  const base = { delivery_id: despues.id, order_no: despues.order_no };

  const bajo = (fee: number | null | undefined) => descuento != null && fee != null && fee < descuento;
  // Venía de borrador = recién enviada: cuenta como cruce aunque el envío ya estuviera bajo.
  const eraBorrador = !antes || (antes.stage ?? "draft") === "draft";
  if (bajo(despues.delivery_fee) && (eraBorrador || !bajo(antes?.delivery_fee))) {
    for (const u of activos.filter((x) => x.role === "manager" || x.role === "accounting")) {
      seeds.push({
        ...base, user_id: u.id, kind: KIND_ENVIO_BAJO_DESCUENTO,
        message: `Order ${etiqueta}: the delivery fee ($${despues.delivery_fee}) is below the discount price ($${descuento}) — check it`,
        message_es: `Orden ${etiqueta}: el envío ($${despues.delivery_fee}) está por debajo del precio con descuento ($${descuento}) — revísalo`,
      });
    }
  }

  if (despues.delivery_date && (eraBorrador || !antes?.delivery_date) && despues.store) {
    for (const u of activos.filter((x) => esSupervisorDeAlmacen(x) && mismaTiendaOGrupo(x.store, despues.store!, tiendas))) {
      seeds.push({
        ...base, user_id: u.id, kind: KIND_ENTREGA_PROGRAMADA,
        message: `New delivery scheduled: order ${etiqueta} for ${despues.delivery_date}`,
        message_es: `Nueva entrega programada: orden ${etiqueta} para el ${despues.delivery_date}`,
      });
    }
  }
  return seeds;
}
