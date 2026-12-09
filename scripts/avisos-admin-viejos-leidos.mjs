// Junta con Roberto (2026-12-08): marca como LEÍDOS (no borra) los avisos viejos que un admin ya no recibiría con la
// matriz de la 390 (Ready, Picked up, Delivered, Canceled, Rescheduled, Rejected by the customer, Taken by a driver,
// Help message). Así dejan de salir en rojo en su Notification Center. Correr DESPUÉS de aplicar la 390.
//
//   node --env-file=.env.local scripts/avisos-admin-viejos-leidos.mjs          (solo cuenta)
//   node --env-file=.env.local scripts/avisos-admin-viejos-leidos.mjs --si     (los marca)
import { createClient } from "@supabase/supabase-js";

const KINDS = ["ready", "picked_up", "delivered", "canceled", "rescheduled", "rejected", "customer_rejected", "tomada_por_chofer", "ayuda_mensaje"];
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: admins, error: e1 } = await sb.from("profiles").select("id, full_name").eq("role", "admin");
if (e1) throw e1;
const ids = admins.map((a) => a.id);
const { count, error: e2 } = await sb.from("notifications").select("id", { count: "exact", head: true }).in("user_id", ids).in("kind", KINDS).eq("read", false);
if (e2) throw e2;
console.log(`${count} avisos sin leer de ${ids.length} admins con kinds que ya no les llegan.`);
if (process.argv.includes("--si")) {
  const { error } = await sb.from("notifications").update({ read: true }).in("user_id", ids).in("kind", KINDS).eq("read", false);
  if (error) throw error;
  console.log("Marcados como leídos.");
}
