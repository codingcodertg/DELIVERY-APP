// ¿Otra orden usa ya esta factura? La lista que ventas tiene cargada puede no traerla: se pregunta a la base, que contesta solo con
// el número de la orden.
export interface OrdenConEsaFactura { order_no: number; order_code: string | null; order_suffix: string | null; invoice_num: string }

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

/** `null` si no hay ninguna, si quien mira no es de ventas (ya las tiene cargadas) o si la función falta o falla: es un aviso, no un tope. */
export async function facturaEnOtraOrden(rpc: Rpc, quien: { role: string } | null | undefined, factura: string | null | undefined, excluir?: string | null): Promise<OrdenConEsaFactura | null> {
  const f = (factura ?? "").trim();
  if (quien?.role !== "sales" || !f) return null;
  try {
    const { data, error } = await rpc("factura_en_otra_orden", { p_factura: f, p_excluir: excluir ?? null });
    const fila = error || !Array.isArray(data) ? undefined : (data[0] as Omit<OrdenConEsaFactura, "invoice_num"> | undefined);
    return fila ? { ...fila, invoice_num: f } : null;
  } catch { return null; }
}
