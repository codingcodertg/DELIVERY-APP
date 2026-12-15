// Repara el PUESTO (`recruiting.candidates.role`) de las fichas que creó la extensión de Indeed (0.2.x / 0.3.0) con el
// título de Indeed tal cual («Inventory and Warehouse Coordinator»). Ese texto no coincide con ningún puesto de
// Reclutamiento, así que la entrevista caía al conjunto predeterminado (Accounting): preguntas equivocadas.
//
//   node --env-file=.env.local scripts/repara-puesto-candidatos-indeed.mjs            (ver: qué ficha → qué puesto; no escribe)
//   node --env-file=.env.local scripts/repara-puesto-candidatos-indeed.mjs --escribe  (hacer; respaldo JSON antes)
//
// Solo toca fichas enviadas por la extensión (`outlook_processed.from_address = 'indeed-bot'`) cuyo puesto NO es uno de
// Reclutamiento (Ajustes → roles, o el puesto de un conjunto de preguntas). Repetirlo no cambia nada ya reparado.
import { conexionVerificada } from "./db/conexion-verificada.mjs"; // TLS verificado (auditoría 2026-12-14)
import pg from "pg";
import { mkdirSync, writeFileSync } from "node:fs";

/** Título de Indeed → puesto de RTG Hub. CONFIRMAR CON EL DUEÑO antes de --escribe. */
const MAPA = {
  "inventory and warehouse coordinator": "Warehouse Associate",
  "applied to: inventory and warehouse coordinator": "Warehouse Associate",
};

const escribe = process.argv.includes("--escribe");
const c = new pg.Client(conexionVerificada(process.env.SUPABASE_DB_URL));
await c.connect();
if (!escribe) await c.query("set default_transaction_read_only = on");

const roles = (await c.query("select roles from recruiting.settings where id = 1")).rows[0]?.roles ?? [];
const deConjuntos = (await c.query("select role from recruiting.question_sets where role is not null")).rows.map((r) => r.role);
const puestos = new Set([...roles, ...deConjuntos]);
for (const p of new Set(Object.values(MAPA))) if (!puestos.has(p)) throw new Error(`El puesto «${p}» no existe en Reclutamiento.`);

const filas = (await c.query(`
  select distinct c.id, c.name, c.role, c.location, c.created_at
  from recruiting.outlook_processed p
  join recruiting.candidates c on c.id = p.candidate_id
  where p.from_address = 'indeed-bot'
  order by c.created_at`)).rows;
const malas = filas.filter((f) => !puestos.has(f.role ?? ""));
const plan = malas.map((f) => ({ ...f, nuevo: MAPA[(f.role ?? "").trim().toLowerCase()] ?? null }));

console.log(`Fichas de la extensión: ${filas.length}; con puesto que no es de Reclutamiento: ${malas.length}`);
for (const f of plan) console.log(`  ${f.name.padEnd(24)} «${f.role ?? "(vacío)"}» → ${f.nuevo ?? "SIN MAPA (no se toca)"}`);

if (escribe) {
  const aCambiar = plan.filter((f) => f.nuevo);
  const dir = "C:/CLAUDE/DELIVERIES APP/respaldos";
  mkdirSync(dir, { recursive: true });
  const respaldo = `${dir}/puesto-candidatos-indeed-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(respaldo, JSON.stringify(aCambiar.map((f) => ({ id: f.id, name: f.name, role: f.role })), null, 2));
  console.log("respaldo:", respaldo);
  await c.query("begin");
  let n = 0;
  for (const f of aCambiar) {
    n += (await c.query("update recruiting.candidates set role = $1 where id = $2 and role is not distinct from $3", [f.nuevo, f.id, f.role])).rowCount ?? 0;
  }
  await c.query("commit");
  console.log(`actualizadas: ${n}`);
}
await c.end();
