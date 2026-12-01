// Alta en un clic · caso concreto (2026-12-01): Brian Galvan recibe el perfil COMPLETO de Ventas y el correo y la
// extensión de RingCentral que eran de Melissa Garza (baja 2026-11-03).
//
// Usa el MISMO plan que la pantalla (src/lib/altas/plan-de-alta.ts), así que lo que enseña aquí es lo que haría
// «⚡ Re-sync» con «Hereda de: Melissa Garza».
//
// Sin --escribe solo enseña la diferencia. Con --escribe: respalda en D:/CLAUDE/respaldos-db el estado de ANTES y aplica.
// --entrada además cambia el correo con el que Brian ENTRA (de su usuario «bgalvan» a salesrtg@…, como el resto de
// vendedores). Sin --entrada sigue entrando con «bgalvan».
//
// Importa el plan en TypeScript (con alias @/), así que corre con jiti y el alias:
//   JITI_ALIAS='{"@/":"./src/"}' node --env-file=.env.local node_modules/jiti/lib/jiti-cli.mjs scripts/altas/brian-hereda-de-melissa.mjs            (ver)
//   JITI_ALIAS='{"@/":"./src/"}' node --env-file=.env.local node_modules/jiti/lib/jiti-cli.mjs scripts/altas/brian-hereda-de-melissa.mjs --escribe [--entrada]
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "node:fs";
import { planDeAlta } from "../../src/lib/altas/plan-de-alta.ts";
import { tiendaCanonica } from "../../src/lib/altas/perfiles-por-rol.ts";

const BRIAN = "953a6122-cfe9-4d70-b072-c03fdbe01f04";
const MELISSA = "cbe1cf49-4140-49d2-afa3-6ae5ab29569d";
const escribe = process.argv.includes("--escribe");
const entrada = process.argv.includes("--entrada");
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ok = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };

const perfil = ok(await admin.from("profiles").select("id, full_name, role, store, visible_stores, module_access, permissions, recruiting_role, timetracker_role, erp_role, customers_role, warehouse_ops_role, left_at").eq("id", BRIAN).single());
const COLS = "id, profile_id, full_name, email, phone, personal_phone, ringcentral_ext, department, job_title, store, directory_group, date_left";
const ef = ok(await admin.schema("recruiting").from("employee_files").select(COLS).eq("profile_id", BRIAN).single());
const efMel = ok(await admin.schema("recruiting").from("employee_files").select(COLS).eq("profile_id", MELISSA).single());
const clockin = ok(await admin.schema("clockin").from("employee_settings").select("store_id, active").eq("id", BRIAN).maybeSingle());
const tt = ok(await admin.schema("timetracker").from("employee_settings").select("active").eq("id", BRIAN).maybeSingle());
const auB = ok(await admin.auth.admin.getUserById(BRIAN)).user;
const auM = ok(await admin.auth.admin.getUserById(MELISSA)).user;
const tiendas = (ok(await admin.from("settings").select("stores").limit(1).single()).stores ?? []).map((s) => ({ name: s.name }));
const sitios = ok(await admin.schema("clockin").from("job_sites").select("id, name"));
const activos = ok(await admin.schema("recruiting").from("company_assets").select("id, kind, value, ext, status").eq("last_employee_id", efMel.id).neq("status", "assigned"));

if (perfil.left_at || ef.date_left) throw new Error("Brian aparece de baja: no se toca.");
if (!efMel.date_left) throw new Error("Melissa no aparece de baja: no se hereda nada.");
const correoMel = efMel.email ?? auM?.app_metadata?.credenciales_liberadas?.email ?? null;
// ¿El correo ya es de alguien activo (otra cuenta o expediente)?
const { data: usado } = await admin.schema("recruiting").from("employee_files").select("id, full_name, date_left").ilike("email", correoMel ?? "-").is("date_left", null);
if (usado?.length) throw new Error(`${correoMel} ya lo tiene ${usado[0].full_name} (activo).`);

const tienda = tiendaCanonica(perfil.store ?? ef.store, tiendas);
const sitio = sitios.find((s) => s.name.toLowerCase() === (tienda ?? "").toLowerCase().replace(/^rdz\s+/, ""));
const plan = planDeAlta(
  { perfil, expediente: ef, clockin, timetracker: tt, chofer: null, correoDeEntrada: auB?.email ?? null },
  { perfil: "ventas", tienda, clockinStoreId: sitio?.id ?? clockin?.store_id ?? null, timeTracker: false, correoComoEntrada: entrada,
    relevo: { expedienteId: efMel.id, nombre: efMel.full_name, correo: correoMel, ext: efMel.ringcentral_ext, activos } },
);
if (!plan.ok) throw new Error(plan.message);

console.log(`Brian Galvan ← perfil Ventas (${tienda}) + lo de Melissa Garza (correo ${correoMel}, ext. ${efMel.ringcentral_ext ?? "—"})`);
for (const p of plan.pasos) console.log(p.tipo === "manual" ? `  [MANUAL] ${p.es}` : `  ${p.es}: ${p.antes}  →  ${p.despues}`);
// Melissa: el correo y la ext. se quedan en SU expediente como dato histórico (el directorio solo enseña activos),
// pero el expediente de Melissa deja de reclamarlos para que el aviso de «correo en uso» no choque.
const parcheMel = { email: null, ringcentral_ext: null, previous_phone: efMel.ringcentral_ext ? `ext ${efMel.ringcentral_ext}` : efMel.previous_phone,
  left_note: `${efMel.left_note ?? ""}\n[Correo ${correoMel} y ext. ${efMel.ringcentral_ext} pasados a Brian Galvan el ${new Date().toISOString().slice(0, 10)}]`.trim() };
console.log(`  Expediente de Melissa: email ${efMel.email ?? "—"} → —, ringcentral_ext ${efMel.ringcentral_ext ?? "—"} → — (queda anotado en su nota de baja)`);
console.log(`  Historial de RR. HH.: «Perfil de puesto aplicado» (si la 363 está aplicada) y «Reasignado» por cada activo`);
if (!entrada) console.log("  (sin --entrada: Brian sigue entrando con su usuario «bgalvan»)");

if (!escribe) { console.log("\nSolo vista. Con --escribe se aplica."); process.exit(0); }

const sello = new Date().toISOString().replace(/[:.]/g, "-");
const respaldo = `D:/CLAUDE/respaldos-db/brian-hereda-de-melissa-${sello}.json`;
writeFileSync(respaldo, JSON.stringify({ perfil, ef, efMel, clockin, tt, authBrian: { email: auB?.email }, activos }, null, 2));
console.log("respaldo:", respaldo);
const p = plan.parches;
const quien = "acf43ad5-a937-419b-980c-ef57d45b67c6"; // el dueño, como en las demás escrituras de RR. HH. hechas por script
const ahora = new Date().toISOString();
if (p.perfil) ok(await admin.from("profiles").update(p.perfil).eq("id", BRIAN).select("id"));
ok(await admin.schema("recruiting").from("employee_files").update(parcheMel).eq("id", efMel.id).select("id"));
if (p.expediente) ok(await admin.schema("recruiting").from("employee_files").update({ ...p.expediente, updated_at: ahora, updated_by: quien }).eq("id", ef.id).select("id"));
if (p.clockin) ok(await admin.schema("clockin").from("employee_settings").upsert({ id: BRIAN, ...p.clockin }, { onConflict: "id" }));
for (const a of p.activos) {
  const fila = ok(await admin.schema("recruiting").from("company_assets").update({ status: "assigned", employee_id: ef.id, updated_at: ahora, updated_by: quien }).eq("id", a.id).neq("status", "assigned").select("id"));
  if (!fila.length) console.log("  activo ya asignado, se salta:", a.value);
  await admin.schema("recruiting").from("hr_history").insert({ kind: "asset_reassigned", employee_id: ef.id, employee_name: ef.full_name, asset_id: a.id, asset_text: a.value, actor_id: quien, detail: "de Melissa Garza (script)" });
}
if (p.correoDeEntrada) {
  ok(await admin.auth.admin.updateUserById(BRIAN, { email: p.correoDeEntrada, email_confirm: true }));
  ok(await admin.from("profiles").update({ username: null }).eq("id", BRIAN).select("id"));
}
await admin.schema("recruiting").from("hr_history").insert({ kind: "employee_profile_synced", employee_id: ef.id, employee_name: ef.full_name, actor_id: quien,
  detail: `perfil ventas + correo/ext. de Melissa Garza (script)` });
console.log("hecho.");
