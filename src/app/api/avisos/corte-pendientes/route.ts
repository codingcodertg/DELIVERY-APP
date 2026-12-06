import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { escalaPendientes } from "@/lib/push-de-avisos-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * La misma escalada de la hora de corte que corre pg_cron (`/api/cron/avisos-al-telefono`), pedida por una pestaña
 * abierta de gerente/oficina (`PendingDeadlineWatcher`). Sirve de respaldo mientras la 378 no esté aplicada. Es
 * idempotente (cada paso se reclama una vez al día), así que da igual cuántas pestañas la pidan: no duplica.
 */
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  try {
    return NextResponse.json(await escalaPendientes(createAdminClient()));
  } catch {
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
