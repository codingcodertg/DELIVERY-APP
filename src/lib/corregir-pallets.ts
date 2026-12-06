import { soloActivos } from "@/lib/baja";
import type { Delivery, Profile, Stage, UserRole } from "@/lib/types";
import { orderOwner } from "@/lib/utils";
import type { NotifSeed } from "@/lib/notifications";

/**
 * «Editar pallets» (D-NEXT): corregir los pallets REALES de una orden que ya está lista.
 *
 * Roberto, 2026-12-05 (WhatsApp): oficina agregó otra factura a una entrega ya lista y Baudelio (almacén) tenía que
 * subir los pallets a 10, pero «dice que no puede». No es que la base se lo niegue —el guard (139, 142, línea de
 * misma etapa) deja a almacén editar en `ready`—: es que la única puerta era «Acciones ▾ → Editar» y la ficha entera, con
 * el campo de pallets al fondo. Nadie lo encontró: un admin tuvo que deshacer la etapa y Roberto puso el 10 a mano.
 *
 * Solo en `ready`. En `fulfilling` ya está «Marcar listo», que pregunta los pallets (D-143, D-287). Desde
 * `picked_up` los pallets ya cuentan cargas partidas (D-357, D-366) y se corrigen en «Editar cargas».
 */
const QUIEN_CORRIGE: readonly UserRole[] = ["admin", "manager", "accounting", "logistics", "warehouse"];

/**
 * El chofer también (D-NEXT, migración 380, aprobado por el dueño 2026-12-05): solo en SU orden —`assigned_driver` es su
 * nombre, como en el guard— y lista. Sin la 380 la base se lo rechaza.
 */
export function puedeCorregirPallets(rol: UserRole, stage: Stage, chofer?: { miNombre: string | null | undefined; asignado: string | null | undefined }): boolean {
  if (stage !== "ready") return false;
  if (rol === "driver") return !!chofer?.miNombre && chofer.asignado === chofer.miNombre;
  return QUIEN_CORRIGE.includes(rol);
}

export interface Texto { en: string; es: string }

export interface CorreccionDePallets {
  /** Lo único que viaja a la base: el real, como «Marcar listo». El estimado de ventas no se toca. */
  parche: Pick<Delivery, "actual_pallets">;
  antes: number | null;
  despues: number;
  /** El texto del aviso a logística (y al chofer asignado). */
  aviso: Texto;
}

/** Qué escribe «Guardar» con lo tecleado. `null` si no es un número > 0 o si no cambia nada. */
export function correccionDePallets(
  pedido: Pick<Delivery, "actual_pallets" | "est_pallets" | "order_code" | "order_no">,
  tecleado: string,
  motivo: string,
  quien: string,
): CorreccionDePallets | null {
  if (tecleado.trim() === "") return null;
  const n = Number(tecleado);
  if (!Number.isFinite(n) || n <= 0) return null;
  const antes = pedido.actual_pallets ?? pedido.est_pallets ?? null;
  if (pedido.actual_pallets === n) return null;
  const orden = pedido.order_code || (pedido.order_no != null ? `#${pedido.order_no}` : "");
  const m = motivo.trim();
  const de = antes == null ? "" : ` ${antes} →`;
  return {
    parche: { actual_pallets: n },
    antes,
    despues: n,
    aviso: {
      en: `${quien} changed the pallets on ${orden}:${de} ${n}${m ? ` — ${m}` : ""}. Check the route and the truck.`,
      es: `${quien} cambió los pallets de ${orden}:${de} ${n}${m ? ` — ${m}` : ""}. Revisa la ruta y el camión.`,
    },
  };
}

/**
 * A quién se avisa: logística activa, el chofer asignado, almacén (si corrigió otra persona) y el vendedor de la orden;
 * nunca quien corrige. El aviso se guarda en inglés (`message`) y en español (`message_es`), y cada quien lo lee en su
 * idioma (`textoEnTuIdioma`), en la campana y en el teléfono.
 */
export function avisosDeCorreccion(args: {
  pedido: Pick<Delivery, "id" | "order_no" | "assigned_driver"> & Partial<Pick<Delivery, "created_by" | "assigned_sales_rep">>;
  users: Profile[];
  yoId: string | null;
  mensaje: Texto;
}): NotifSeed[] {
  const { pedido, users, yoId, mensaje } = args;
  const activos = soloActivos(users);
  const vendedor = orderOwner({ created_by: pedido.created_by ?? null, assigned_sales_rep: pedido.assigned_sales_rep ?? null });
  const destino = activos.filter((u) => u.id !== yoId
    && (u.role === "logistics"
      || u.role === "warehouse"
      || u.id === vendedor
      || (!!pedido.assigned_driver && u.role === "driver" && u.full_name === pedido.assigned_driver)));
  return destino.map((u) => ({
    user_id: u.id, delivery_id: pedido.id, order_no: pedido.order_no ?? null, kind: "pallets_corrected",
    message: mensaje.en, message_es: mensaje.es,
  }));
}
