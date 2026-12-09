// Le pone a Carlos Fuentes el ROL ADJUNTO de almacén ('rol_adjunto:warehouse' en profiles.permissions), D-NEXT / 389.
// El dueño, 2026-12-08: «sí a Carlos Fuentes desbloquéale y que tenga un rol adjunto de warehouse para que pueda ver las
// rutas y que lo pueda ver desde su teléfono usando el app». Cubre a Baudelio Sepeda (almacén, RDZ Pharr).
//
// ANTES DE CORRERLO: la migración 389 aplicada y el PR del rol adjunto publicado. Sin la 389 la base le rechaza los pasos
// de almacén. TELÉFONO: con rol 'accounting' la web bloqueada (D-816) lo manda al Time Tracker; el adjunto NO salta esa
// puerta (revisión de seguridad). Hace falta además que un admin lo ponga en la excepción por persona (security_policy.web_exempt).
//
//   node --env-file=.env.local scripts/carlos-adjunto-warehouse-2026-12-09.mjs                # solo el adjunto
//   node --env-file=.env.local scripts/carlos-adjunto-warehouse-2026-12-09.mjs --rol-oficina  # y además rol = accounting
//
// OJO (2026-12-09): scripts/carlos-warehouse-2026-12-08.mjs ya le cambió el rol a 'warehouse' (respaldo
// carlos-fuentes-antes-warehouse-2026-12-08.json). Con rol 'warehouse' el adjunto no cambia nada; para que vuelva a ser
// oficina + almacén hay que pasar --rol-oficina. Sin la bandera, el rol NO se toca.
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";

const ID = "8986d602-03ba-4fde-a169-a5cae02071bb";
const MARCA = "rol_adjunto:warehouse";
const volverAOficina = process.argv.includes("--rol-oficina");
const s = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data: antes, error: e1 } = await s.from("profiles").select("*").eq("id", ID).single();
if (e1 || !antes) throw new Error("No encuentro el perfil: " + (e1?.message ?? "sin fila"));
if (antes.full_name !== "Carlos Fuentes") throw new Error("El id no es de Carlos Fuentes: " + antes.full_name);

const dir = "C:/CLAUDE/DELIVERIES APP/respaldos";
fs.mkdirSync(dir, { recursive: true });
const respaldo = `${dir}/carlos-fuentes-antes-adjunto-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
fs.writeFileSync(respaldo, JSON.stringify(antes, null, 2));
console.log("Respaldo:", respaldo);

if (antes.role !== "accounting" && !volverAOficina) {
  console.warn(`\n!!! AVISO: su rol hoy es '${antes.role}', no 'accounting'. Pongo el adjunto, pero mientras su rol sea '${antes.role}'` +
    ` el adjunto no le cambia nada. Para dejarlo oficina + almacén, vuelve a correr con --rol-oficina.\n`);
}

const permissions = [...new Set([...(antes.permissions ?? []).filter((p) => p !== MARCA), MARCA])];
const cambio = { permissions };
if (volverAOficina) cambio.role = "accounting";

const { data, error } = await s.from("profiles").update(cambio).eq("id", ID)
  .select("full_name, role, store, permissions, module_access, warehouse_ops_role").single();
if (error) throw new Error(error.message);
console.log(JSON.stringify(data, null, 2));
console.log("Deshacer: restaurar role y permissions desde", respaldo);
