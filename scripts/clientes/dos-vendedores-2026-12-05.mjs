// D-NEXT (382) · «Al mismo cliente asígnale ambos» (dueño, 2026-12-05), sobre la lista de Roberto CUST (3).xlsx, hoja ASSIGN:
//   PHR · EL CHAMIZAL CONSTRUCTION LLC → FR (2026-04-01) y MR-PRE (2025-01-01, PRE EXISTING)
//   PHR · RICH HERITAGE CONSTRUCTION   → EP (2026-08-01) y FR (2025-01-01)
// Hoy cada uno tiene UN vendedor de comisión (rep_id): #1741 = Melecio Rodriguez (rep_store MR-PRE) y #2393 = Francisca
// Reyes (rep_store FR). Este script NO toca rep_id ni rep_store: solo pone el SEGUNDO (rep2_id + rep2_store, migración 382):
//   #1741 → rep2 = Francisca Reyes, «FR»     → la lista enseña «Francisca Reyes + Melecio Rodriguez · Pre-existing»
//   #2393 → rep2 = Everto Prado, «EP»        → la lista enseña «Francisca Reyes + Everto Prado»
// #2394 (RICH HERITAGE, EDG) no está en la lista y no se toca.
//
//   node --env-file=.env.local scripts/clientes/dos-vendedores-2026-12-05.mjs            (ensayo, solo lee)
//   node --env-file=.env.local scripts/clientes/dos-vendedores-2026-12-05.mjs --escribe  (hace; respaldo JSON antes)
//
// Requiere la 382 aplicada (si no, se para). Comprueba tienda, cuenta y vendedor actual de cada fila antes de escribir;
// si algo no cuadra, se para sin escribir nada. El historial lo escribe el disparador; la sesión se firma con el perfil
// de QUIEN y lleva una nota.
import pg from "pg";
import { conexionVerificada } from "../db/conexion-verificada.mjs";
import { writeFileSync, mkdirSync } from "node:fs";

const QUIEN = "ANDRES UGARTE"; // el perfil admin que firma el cambio en el historial
const NOTA = "2nd commission rep added by owner (Roberto's list CUST (3).xlsx, 2026-12-05)";
const RESPALDOS = "C:/CLAUDE/DELIVERIES APP/respaldos";
const CAMBIOS = [
  { id: 1741, store: "PHR", account: "EL CHAMIZAL CONSTRUCTION LLC", rep_actual: "Melecio Rodriguez", rep2: "Francisca Reyes", rep2_store: "FR" },
  { id: 2393, store: "PHR", account: "RICH HERITAGE CONSTRUCTION", rep_actual: "Francisca Reyes", rep2: "Everto Prado", rep2_store: "EP" },
];
const escribe = process.argv.includes("--escribe");

const c = new pg.Client(conexionVerificada(process.env.SUPABASE_DB_URL)) // TLS verificado (auditoría 2026-12-14);
await c.connect();
try {
  if (!escribe) await c.query("set default_transaction_read_only = on");
  const cols = (await c.query("select column_name from information_schema.columns where table_schema = 'erp' and table_name = 'customers' and column_name in ('rep2_id', 'rep2_store')")).rows;
  if (cols.length !== 2) throw new Error("falta la migración 382 (rep2_id / rep2_store): aplicarla primero");

  const perfiles = (await c.query("select id, full_name, role from public.profiles")).rows;
  const perfil = (n) => {
    const p = perfiles.filter((x) => (x.full_name ?? "").trim().toLowerCase() === n.toLowerCase());
    if (p.length !== 1) throw new Error(`perfil «${n}»: ${p.length} coincidencias`);
    return p[0];
  };
  const yo = perfil(QUIEN);

  const plan = [];
  for (const x of CAMBIOS) {
    const r = (await c.query("select id, store, account, rep_id, rep_store, rep2_id, rep2_store, archived_at from erp.customers where id = $1", [x.id])).rows[0];
    if (!r) throw new Error(`#${x.id} no existe`);
    const actual = perfil(x.rep_actual), nuevo = perfil(x.rep2);
    if (nuevo.role !== "sales") throw new Error(`${x.rep2} no es vendedor (role ${nuevo.role})`);
    const mal = [];
    if (r.store !== x.store) mal.push(`tienda ${r.store} ≠ ${x.store}`);
    if ((r.account ?? "").trim() !== x.account) mal.push(`cuenta «${r.account}» ≠ «${x.account}»`);
    if (r.rep_id !== actual.id) mal.push(`rep_id ${r.rep_id} ≠ ${x.rep_actual}`);
    if (r.archived_at) mal.push("archivado");
    if (r.rep2_id && r.rep2_id !== nuevo.id) mal.push(`ya tiene otro 2.º vendedor (${r.rep2_id})`);
    if (mal.length) throw new Error(`#${x.id}: ${mal.join("; ")} — no se escribe nada`);
    const yaBien = r.rep2_id === nuevo.id && r.rep2_store === x.rep2_store;
    plan.push({ x, r, nuevo, yaBien });
    console.log(`${yaBien ? "ya está" : "cambia "}  #${r.id} ${r.store} ${r.account}: ${x.rep_actual} (${r.rep_store}) + ${x.rep2} (${x.rep2_store})`);
  }

  const pendientes = plan.filter((p) => !p.yaBien);
  if (!escribe) { console.log(`\nEnsayo: ${pendientes.length} por cambiar. Para hacerlo: --escribe`); }
  else if (pendientes.length) {
    mkdirSync(RESPALDOS, { recursive: true });
    const respaldo = `${RESPALDOS}/dos-vendedores-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    writeFileSync(respaldo, JSON.stringify(pendientes.map(({ r }) => r), null, 2));
    console.log("respaldo:", respaldo);
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: yo.id, role: "authenticated" })]);
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [yo.id]);
    await c.query("select set_config('rtg.nota', $1, true)", [NOTA]);
    let n = 0;
    for (const { r, nuevo, x } of pendientes) {
      n += (await c.query(
        "update erp.customers set rep2_id = $1, rep2_store = $2 where id = $3 and rep_id = $4 and rep2_id is not distinct from $5",
        [nuevo.id, x.rep2_store, r.id, r.rep_id, r.rep2_id])).rowCount ?? 0;
    }
    if (n !== pendientes.length) { await c.query("rollback"); throw new Error(`se esperaban ${pendientes.length} filas y cambiaron ${n}: deshecho`); }
    await c.query("commit");
    console.log(`hecho: ${n} filas`);
  } else console.log("nada que cambiar");
} finally {
  await c.end();
}
