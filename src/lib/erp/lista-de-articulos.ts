// ============================================================================
// Item Creation List (Robert, Notion: «Admin → Item/Creation List (create, edit, approve, compare)
// → user permissions»). PRIMERA VERSIÓN: una LISTA sobre lo que ya existe, sin tablas nuevas.
//
// Todo sale de erp.product_requests (063 + 158, aplicada) y de la vista erp.app_products:
//   · Borrador               = status 'pending' + requester_status 'not_ready' (el solicitante no la soltó)
//   · Pendiente de aprobación = status 'pending' + requester_status 'ready'
//   · Aprobada / Rechazada    = status 'approved' / 'rejected' (decide_request, o publicar el borrador)
// Quién aprueba: admin/manager del ERP (canSeeCost), igual que la cola /erp/requests.
// Puro (sin React ni Supabase) para que vitest lo mida.
// ============================================================================

export type EstadoDeLista = "draft" | "pending_approval" | "approved" | "rejected";
export const ESTADOS_DE_LISTA: readonly EstadoDeLista[] = ["draft", "pending_approval", "approved", "rejected"];

export const ROTULO_DE_ESTADO: Record<EstadoDeLista, { en: string; es: string }> = {
  draft: { en: "Draft", es: "Borrador" },
  pending_approval: { en: "Pending approval", es: "Pendiente de aprobación" },
  approved: { en: "Approved", es: "Aprobada" },
  rejected: { en: "Rejected", es: "Rechazada" },
};

export function estadoDeLista(r: { status: string; requester_status?: string | null }): EstadoDeLista {
  if (r.status === "approved") return "approved";
  if (r.status === "rejected") return "rejected";
  return r.requester_status === "not_ready" ? "draft" : "pending_approval";
}

/** ¿Esta persona puede aprobar o rechazar esta solicitud aquí? Solo manager/admin, y solo pendientes listas. */
export function puedeDecidir(r: { status: string; requester_status?: string | null }, esManagerPlus: boolean): boolean {
  return esManagerPlus && estadoDeLista(r) === "pending_approval";
}

export type Prod = { id: number; sku: string; name: string; status: string; [k: string]: unknown };

/**
 * La marca de descontinuado: «discontinued» solo si el artículo YA lo está (estado comercial); «requested» si hay
 * una solicitud de descontinuar todavía pendiente. Una solicitud rechazada no marca nada.
 */
export function marcaDescontinuado(r: { type: string; status: string }, p: Prod | null | undefined): "discontinued" | "requested" | null {
  if (p?.status === "discontinued") return "discontinued";
  if (r.type === "discontinue" && r.status === "pending") return "requested";
  return null;
}

/** Los campos que se comparan lado a lado, en el orden de la hoja del dueño. */
export const CAMPOS_DE_COMPARACION = [
  "sku", "name", "status", "category_path", "vendor_name", "material", "style", "color1", "finish",
  "size_in", "sf_per_box", "base_unit", "mpn", "price", "price_mode", "cost", "qoh",
] as const;

/**
 * Lo que la solicitud dejaría: para «edit», el actual con el payload encima; para «new»/«copy», la fila
 * borrador (product_id apunta a ella); para reactivar/desactivar/descontinuar, el actual con el estado nuevo.
 */
export function propuesto(r: { type: string; payload: Record<string, unknown> | null }, p: Prod | null): Record<string, unknown> {
  const base: Record<string, unknown> = { ...(p ?? {}) };
  if (r.type === "edit") return { ...base, ...(r.payload ?? {}) };
  if (r.type === "reactivate") return { ...base, status: "active" };
  if (r.type === "deactivate") return { ...base, status: "inactive" };
  if (r.type === "discontinue") return { ...base, status: "discontinued" };
  return { ...base, ...(r.payload ?? {}) };
}

/**
 * Parecidos a comparar con un artículo nuevo: mismo material y (si hay) mismo tamaño o mismo proveedor;
 * se ordena por cuántas de material / tamaño / color / acabado / proveedor coinciden. Excluye el propio.
 */
export function similares(objetivo: Record<string, unknown>, catalogo: readonly Prod[], max = 3): Prod[] {
  const claves = ["material", "size_in", "color1", "finish", "vendor_name"];
  const iguales = (a: unknown, b: unknown) => a != null && a !== "" && String(a).toLowerCase() === String(b ?? "").toLowerCase();
  return catalogo
    .filter((p) => p.id !== objetivo.id && p.record_status !== "draft" && iguales(objetivo.material, p.material))
    .map((p) => ({ p, puntos: claves.filter((k) => iguales(objetivo[k], p[k])).length }))
    .filter((x) => x.puntos >= 2)
    .sort((a, b) => b.puntos - a.puntos || a.p.sku.localeCompare(b.p.sku))
    .slice(0, max)
    .map((x) => x.p);
}

/** ¿Cambia este campo entre el actual y el propuesto? (texto normalizado; vacío = null) */
export function cambia(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v).trim());
  return n(a) !== n(b);
}
