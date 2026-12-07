// Junta con Roberto 2026-12-07 (punto C): cliente duplicado de Everto Prado en PHR.
//   1370 «2E CONSTRUCTION LLC» (lista QB del 2026-10-19): telefono, correo, contacto, QB activo, nº de casa 1088 -> SE QUEDA.
//   6795 «2E CONSTRUCTION»     (lista CUST (3).xlsx del 2026-12-05): solo el vendedor (Everto, iniciales EP). Nada mas.
//   Ninguno tiene entregas, cotizaciones, leads, archivos, solicitudes ni certificados. 6795 solo tiene su fila de
//   historial de alta (se borra en cascada con el cliente). Su company_id (e6624be5...) no lo usa nadie mas.
//   => Borrar 6795. No hace falta combinar: no aporta ningun dato que 1370 no tenga.
// Uso (desde deliveries-app):  node --env-file=.env.local scripts/clientes/duplicado-2e-construction-2026-12-07.mjs [--apply]
// Sin --apply solo lee y enseña lo que haria. Con --apply guarda respaldo JSON y borra.
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: "erp" } });
const pub = s.schema("public");
const BORRA = 6795, QUEDA = 1370, EVERTO = "ac93cacb-fd4a-4a63-8edf-d6234f513de7";
const apply = process.argv.includes("--apply");
const cuenta = async (q) => { const { count, error } = await q; if (error) throw error; return count; };
const { data: filas, error } = await s.from("customers").select("*").in("id", [BORRA, QUEDA]);
if (error) throw error;
const b = filas.find((f) => f.id === BORRA), q = filas.find((f) => f.id === QUEDA);
if (!b || !q) throw new Error("falta alguna de las dos filas: no se toca nada");
const vinculos = {
  deliveries: await cuenta(pub.from("deliveries").select("id", { count: "exact", head: true }).eq("customer_id", BORRA)),
  estimator_quotes: await cuenta(pub.from("estimator_quotes").select("id", { count: "exact", head: true }).eq("customer_id", BORRA)),
  leads: await cuenta(pub.from("leads").select("id", { count: "exact", head: true }).eq("customer_match_id", BORRA)),
  customer_files: await cuenta(s.from("customer_files").select("id", { count: "exact", head: true }).eq("customer_id", BORRA)),
  customer_requests: await cuenta(s.from("customer_requests").select("id", { count: "exact", head: true }).eq("customer_id", BORRA)),
  exemption_certificates: await cuenta(s.from("exemption_certificates").select("id", { count: "exact", head: true }).eq("customer_id", BORRA)),
  misma_empresa: (await cuenta(s.from("customers").select("id", { count: "exact", head: true }).eq("company_id", b.company_id))) - 1,
};
// Campos con dato en 6795 que no sean los de siempre (id, fechas, origen, tienda, empresa, vendedor).
const IGNORA = new Set(["id", "created_at", "updated_at", "source", "store", "company_id", "account", "rep_id", "rep_store", "socials", "contacts"]);
const conDato = Object.entries(b).filter(([k, v]) => !IGNORA.has(k) && v !== null && v !== "" && !(Array.isArray(v) && !v.length));
const seguro = Object.values(vinculos).every((n) => n === 0) && conDato.length === 0 && b.rep_id === EVERTO && q.rep_id === EVERTO && !(b.contacts ?? []).length;
const { data: historial } = await s.from("customer_history").select("*").eq("customer_id", BORRA);
console.log(JSON.stringify({ borra: { id: b.id, account: b.account, store: b.store }, queda: { id: q.id, account: q.account, phone: q.phone, email: q.email }, vinculos, camposConDatoEn6795: conDato, historialQueSeVaEnCascada: historial?.length ?? 0, seguro }, null, 1));
if (!seguro) throw new Error("6795 ya no esta vacia o tiene vinculos: NO se borra; revisar a mano (combinar)");
if (!apply) { console.log("DRY RUN: con --apply borraria erp.customers id " + BORRA + " (y su historial en cascada)."); process.exit(0); }
const dir = "C:/CLAUDE/DELIVERIES APP/respaldos";
fs.mkdirSync(dir, { recursive: true });
const bk = dir + "/duplicado-2e-construction-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
fs.writeFileSync(bk, JSON.stringify({ at: new Date().toISOString(), borrado: b, historial, conservado: q }, null, 1));
console.log("respaldo", bk);
const { error: e2, count } = await s.from("customers").delete({ count: "exact" }).eq("id", BORRA);
if (e2) throw e2;
console.log("BORRADO", count, "fila");
