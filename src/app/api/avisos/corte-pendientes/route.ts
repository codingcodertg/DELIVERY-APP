import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { escalaPendientes } from "@/lib/push-de-avisos-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROLES_QUE_PIDEN = ["admin", "manager", "accounting"];

/**
 * La misma escalada de la hora de corte que corre pg_cron (`/api/cron/avisos-al-telefono`), pedida por una pestaña
 * abierta de gerente/oficina (`PendingDeadlineWatcher`). Sirve de respaldo mientras la 381 no esté aplicada. Es
 * idempotente (cada paso se reclama una vez al día), así que da igual cuántas pestañas la pidan: no duplica.
 */
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  // Solo gerente, oficina o admin (los mismos que la piden desde `PendingDeadlineWatcher`). El rol se lee con SU sesión.
  const { data: yo } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!ROLES_QUE_PIDEN.includes((yo?.role as string) ?? "")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    return NextResponse.json(await escalaPendientes(createAdminClient()));
  } catch {
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
