// D-NEXT (391) · Visibilidad de clientes del vendedor, junta del dueño con Roberto (2026-12-08, [00:26:39]):
//   1) Weslaco y 2) Brownsville: los suyos + los sin vendedor de su tienda → erp.stores.reps_see_all_customers = false en WES y BRO.
//   3) Mission ve además los sin vendedor de McAllen → erp.stores.reps_see_unassigned_from = '{MCA}' en MIS (columna de la 391).
//   node --env-file=.env.local scripts/clientes/visibilidad-junta-2026-12-08.mjs            (ensayo, solo lee)
//   node --env-file=.env.local scripts/clientes/visibilidad-junta-2026-12-08.mjs --escribe  (hace; respaldo JSON antes)
// Usa la API de Supabase por HTTPS (certificado verificado), no una conexión directa a Postgres.
import { createClient } from "@supabase/supabase-js";
import { writeFileSync, mkdirSync } from "node:fs";

const RESPALDOS = "C:/CLAUDE/DELIVERIES APP/respaldos";
const OBJETIVO = [
  { id: "WES", reps_see_all_customers: false },
  { id: "BRO", reps_see_all_customers: false },
  { id: "MIS", reps_see_unassigned_from: ["MCA"] },
];
const escribe = process.argv.includes("--escribe");
const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false }, db: { schema: "erp" } });

const { data: filas, error } = await s.from("stores").select("id, reps_see_all_customers, reps_see_unassigned_from").in("id", OBJETIVO.map((o) => o.id)).order("id");
if (error) throw new Error(error.message + " (¿falta la migración 391?)");
if (filas.length !== OBJETIVO.length) throw new Error("faltan tiendas en erp.stores: " + JSON.stringify(filas));
const iguales = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());
const pendientes = OBJETIVO.filter((o) => {
  const r = filas.find((f) => f.id === o.id);
  const ya = ("reps_see_all_customers" in o ? r.reps_see_all_customers === o.reps_see_all_customers : true)
    && ("reps_see_unassigned_from" in o ? iguales(r.reps_see_unassigned_from, o.reps_see_unassigned_from) : true);
  console.log(`${ya ? "ya está" : "cambia "}  ${o.id}: ${JSON.stringify(r)} → ${JSON.stringify(o)}`);
  return !ya;
});
if (!escribe) console.log(`\nEnsayo: ${pendientes.length} por cambiar. Para hacerlo: --escribe`);
else if (pendientes.length) {
  mkdirSync(RESPALDOS, { recursive: true });
  const respaldo = `${RESPALDOS}/visibilidad-clientes-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(respaldo, JSON.stringify(filas, null, 2));
  console.log("respaldo:", respaldo);
  for (const o of pendientes) {
    const { id, ...cambio } = o;
    const { error: e } = await s.from("stores").update(cambio).eq("id", id);
    if (e) throw new Error(`${id}: ${e.message} (respaldo en ${respaldo})`);
  }
  console.log(`hecho: ${pendientes.length} filas`);
} else console.log("nada que cambiar");
