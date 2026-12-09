// D-NEXT (389) · Visibilidad de clientes del vendedor, junta del dueño con Roberto (2026-12-08, [00:26:39]):
//   1) Weslaco y 2) Brownsville: los suyos + los sin vendedor de su tienda (no los de otros vendedores)
//      → erp.stores.reps_see_all_customers = false en WES y BRO (la 385 los dejó en true).
//   3) Mission ve además los sin vendedor de McAllen
//      → erp.stores.reps_see_unassigned_from = '{MCA}' en MIS (columna de la 389).
//
//   node --env-file=.env.local scripts/clientes/visibilidad-junta-2026-12-08.mjs            (ensayo, solo lee)
//   node --env-file=.env.local scripts/clientes/visibilidad-junta-2026-12-08.mjs --escribe  (hace; respaldo JSON antes)
//
// Requiere la 389 aplicada (si no, se para). Para deshacer: el respaldo JSON tiene los valores anteriores de las tres filas.
import pg from "pg";
import { writeFileSync, mkdirSync } from "node:fs";

const RESPALDOS = "C:/CLAUDE/DELIVERIES APP/respaldos";
const OBJETIVO = [
  { id: "WES", reps_see_all_customers: false },
  { id: "BRO", reps_see_all_customers: false },
  { id: "MIS", reps_see_unassigned_from: ["MCA"] },
];
const escribe = process.argv.includes("--escribe");

const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
try {
  if (!escribe) await c.query("set default_transaction_read_only = on");
  const col = (await c.query("select 1 from information_schema.columns where table_schema = 'erp' and table_name = 'stores' and column_name = 'reps_see_unassigned_from'")).rowCount;
  if (!col) throw new Error("falta la migración 389 (reps_see_unassigned_from): aplicarla primero");

  const filas = (await c.query("select id, reps_see_all_customers, reps_see_unassigned_from from erp.stores where id = any($1) order by id", [OBJETIVO.map((o) => o.id)])).rows;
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
    await c.query("begin");
    let n = 0;
    for (const o of pendientes) {
      if ("reps_see_all_customers" in o) n += (await c.query("update erp.stores set reps_see_all_customers = $1 where id = $2", [o.reps_see_all_customers, o.id])).rowCount ?? 0;
      else n += (await c.query("update erp.stores set reps_see_unassigned_from = $1 where id = $2", [o.reps_see_unassigned_from, o.id])).rowCount ?? 0;
    }
    if (n !== pendientes.length) { await c.query("rollback"); throw new Error(`se esperaban ${pendientes.length} filas y cambiaron ${n}: deshecho`); }
    await c.query("commit");
    console.log(`hecho: ${n} filas`);
  } else console.log("nada que cambiar");
} finally {
  await c.end();
}
