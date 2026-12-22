import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { despuesDelCorte, diaDelPunto, esLaHoraDeLaTienda, pasoLasSiete } from "@/lib/corte-del-gps";
import { corteDelChofer } from "@/lib/corte-del-gps-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

// ¿Ya se apagó por hoy el GPS de ESTE chofer (llegó a su tienda desde las 6 PM, o son las 7)? Lo pregunta su teléfono de 6 a 7:
// la tienda donde termina la sabe el servidor, no él. Solo un chofer y solo sobre sí mismo; no devuelve ninguna posición.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const { data: perfil } = await auth.supabase.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
  if (perfil?.role !== "driver") return NextResponse.json({ error: "Only drivers report positions." }, { status: 403 });
  const ahora = Date.now(), dia = diaDelPunto(ahora);
  let hasta: number | null = null;
  if (esLaHoraDeLaTienda(ahora)) {
    try {
      const corte = await corteDelChofer(createAdminClient(), auth.user.id, dia, ahora);
      if (corte.motivo === "tienda" && despuesDelCorte(ahora, corte)) hasta = corte.hasta;
    } catch { /* sin respuesta de la base: queda el corte de las 7 */ }
  }
  return NextResponse.json({ dia, apagado: hasta != null || pasoLasSiete(ahora), hasta: hasta == null ? null : new Date(hasta).toISOString() }, { headers: { "Cache-Control": "no-store" } });
}
