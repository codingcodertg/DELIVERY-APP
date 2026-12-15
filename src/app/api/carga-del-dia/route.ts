import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorAlCliente } from "@/lib/api-error";
import { masDias } from "@/lib/cupo-del-dia";
import { horasDeVariosDias, type FilaParaHoras } from "@/lib/dia-lleno-en-horas";

/**
 * Horas de ruta por día de una tienda (aviso «día lleno», `dia-lleno-en-horas.ts`). Con la llave de servicio como
 * `cupo-de-la-manana`: ventas solo ve SUS órdenes (RLS) y contado en el navegador el día nunca se llenaría. Exige sesión,
 * lee solo las columnas del cálculo y devuelve números, no órdenes. Un solo pedido por tienda y rango (hasta 21 días).
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const url = new URL(req.url);
  const desde = url.searchParams.get("desde") ?? "";
  const tienda = (url.searchParams.get("tienda") ?? "").slice(0, 120);
  const excluir = url.searchParams.get("excluir");
  const n = Math.min(21, Math.max(1, Number(url.searchParams.get("dias")) || 14));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) return NextResponse.json({ error: "Bad date." }, { status: 400 });
  let admin;
  try { admin = createAdminClient(); } catch { return NextResponse.json({ error: "Server not configured." }, { status: 500 }); }
  const { data, error } = await admin.from("deliveries")
    .select("id, delivery_date, stage, is_training, pickup_name, store, assigned_driver, route_duration, route_miles, est_pallets, actual_pallets")
    .gte("delivery_date", desde).lte("delivery_date", masDias(desde, n - 1));
  if (error) return errorAlCliente("carga-del-dia", error, 500);
  return NextResponse.json({ dias: horasDeVariosDias((data ?? []) as FilaParaHoras[], desde, n, tienda, excluir) });
}
