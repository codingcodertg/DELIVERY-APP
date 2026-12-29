"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { anotaEnHistorial } from "@/lib/recruiting/historial-escribe";
import { logSecurity } from "@/lib/security-log-server";
import { emailForUsername, isValidUsername, normalizeUsername } from "@/lib/username";
import { generaContrasenaTemporal } from "@/lib/contrasena-temporal";
import { PONER_MARCA } from "@/lib/cambio-obligatorio";
import { expedienteQueSobra } from "@/lib/recruiting/usuarios-rrhh";
import { tiendaDeRH } from "@/lib/clockin/fichas-de-rh";
import { estaDadoDeBaja } from "@/lib/baja";
import { perfilSugerido, tiendaCanonica, type ClaveDePerfil } from "@/lib/altas/perfiles-por-rol";
import { esCorreoDeLaEmpresa, planDeAlta, type EstadoActual, type PlanDeAlta, type Relevo } from "@/lib/altas/plan-de-alta";
import { provisiona, type BaseDeAlta, type ResultadoDeAlta } from "@/lib/altas/provisiona";
import { filaDeAppsPorUsuario, marcasDeCuenta, type AccesoDeLaCuenta, type FilaAppsPorUsuario } from "@/lib/altas/apps-por-usuario";

/**
 * Alta en un clic (rama alta-un-clic). Tres acciones de servidor para el admin DEL HUB (la misma puerta que /api/invite:
 * conceder privilegios con la llave de servicio no se abre a nadie más):
 *   - `previewAlta`  → el plan (la diferencia) sin escribir nada; también la lista de bajas de quien heredar correo/ext.
 *   - `aplicaAlta`   → crea la cuenta si falta y aplica el plan; devuelve la lista de comprobación.
 *   - `appsPorUsuario` → la tabla de usuarios × apps (pedido de Roberto), con sus desviaciones del perfil.
 * Archivo propio y sin importar `actions/hr` (D-702: el build de Vercel moría por memoria).
 */

export interface OpcionesDelCliente {
  perfil: ClaveDePerfil;
  tienda: string | null;
  timeTracker: boolean;
  quitarExtras?: boolean;
  relevoExpedienteId?: string | null;
  correoComoEntrada?: boolean;
}
export interface OpcionDeRelevo { expedienteId: string; nombre: string; correo: string | null; ext: string | null; date_left: string | null }

type Admin = ReturnType<typeof createAdminClient>;

async function soloAdminDelHub(): Promise<{ ok: true; userId: string; supabase: Awaited<ReturnType<typeof createClient>>; admin: Admin } | { ok: false; message: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (me?.role !== "admin") return { ok: false, message: "Only a hub admin can apply a role profile." };
  try { return { ok: true, userId: user.id, supabase, admin: createAdminClient() }; }
  catch { return { ok: false, message: "Server not configured: SUPABASE_SERVICE_ROLE_KEY is missing." }; }
}

async function tiendasDeAjustes(admin: Admin): Promise<{ name: string }[]> {
  const { data } = await admin.from("settings").select("stores").limit(1).maybeSingle();
  return ((data?.stores as { name?: string }[] | null) ?? []).filter((s) => s?.name).map((s) => ({ name: s.name as string }));
}

/** Lo que la persona tiene hoy en cada pieza. */
async function leeEstado(admin: Admin, fileId: string): Promise<{ ok: true; estado: EstadoActual } | { ok: false; message: string }> {
  const { data: ef, error } = await admin.schema("recruiting").from("employee_files")
    .select("id, profile_id, full_name, email, phone, personal_phone, ringcentral_ext, department, job_title, store, directory_group, date_left")
    .eq("id", fileId).maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!ef) return { ok: false, message: "No such employee file." };
  const pid = ef.profile_id as string | null;
  if (!pid) return { ok: true, estado: { perfil: null, expediente: ef as EstadoActual["expediente"], clockin: null, timetracker: null, chofer: null, correoDeEntrada: null } };
  const [pr, ci, tt, ds, au] = await Promise.all([
    admin.from("profiles").select("id, role, store, visible_stores, module_access, permissions, recruiting_role, timetracker_role, erp_role, customers_role, warehouse_ops_role, left_at").eq("id", pid).maybeSingle(),
    admin.schema("clockin").from("employee_settings").select("store_id, active").eq("id", pid).maybeSingle(),
    admin.schema("timetracker").from("employee_settings").select("active").eq("id", pid).maybeSingle(),
    admin.from("driver_settings").select("base_store, routable").eq("profile_id", pid).maybeSingle(),
    admin.auth.admin.getUserById(pid),
  ]);
  if (pr.error) return { ok: false, message: pr.error.message };
  return { ok: true, estado: {
    perfil: (pr.data as EstadoActual["perfil"]) ?? null, expediente: ef as EstadoActual["expediente"],
    clockin: (ci.data as EstadoActual["clockin"]) ?? null, timetracker: (tt.data as EstadoActual["timetracker"]) ?? null,
    chofer: (ds.data as EstadoActual["chofer"]) ?? null, correoDeEntrada: au.data?.user?.email ?? null,
  } };
}

/** De quién se hereda: su correo (el del expediente, o el que la baja guardó en Auth) y su ext., y sus activos libres. */
async function leeRelevo(admin: Admin, expedienteId: string): Promise<Relevo | null> {
  const { data: ef } = await admin.schema("recruiting").from("employee_files")
    .select("id, full_name, email, ringcentral_ext, profile_id, date_left").eq("id", expedienteId).maybeSingle();
  if (!ef || !ef.date_left) return null;
  let correo = (ef.email as string | null) ?? null;
  if (!correo && ef.profile_id) {
    const { data } = await admin.auth.admin.getUserById(ef.profile_id as string);
    correo = ((data?.user?.app_metadata as { credenciales_liberadas?: { email?: string } } | undefined)?.credenciales_liberadas?.email) ?? null;
  }
  const { data: activos } = await admin.schema("recruiting").from("company_assets")
    .select("id, kind, value, ext, status").eq("last_employee_id", expedienteId).neq("status", "assigned");
  return { expedienteId, nombre: (ef.full_name as string) ?? "—", correo, ext: (ef.ringcentral_ext as string | null) ?? null,
    activos: (activos ?? []) as Relevo["activos"] };
}

async function armaPlan(admin: Admin, fileId: string, op: OpcionesDelCliente) {
  const est = await leeEstado(admin, fileId);
  if (!est.ok) return est;
  const [tiendas, { data: sitios }] = await Promise.all([tiendasDeAjustes(admin), admin.schema("clockin").from("job_sites").select("id, name")]);
  const tienda = tiendaCanonica(op.tienda ?? est.estado.perfil?.store ?? est.estado.expediente.store, tiendas);
  const relevo = op.relevoExpedienteId ? await leeRelevo(admin, op.relevoExpedienteId) : null;
  const plan = planDeAlta(est.estado, {
    perfil: op.perfil, tienda, clockinStoreId: tiendaDeRH(tienda, (sitios ?? []) as { id: string; name: string }[]),
    timeTracker: op.timeTracker, quitarExtras: op.quitarExtras, relevo, correoComoEntrada: op.correoComoEntrada,
  });
  return { ok: true as const, estado: est.estado, plan, tiendas };
}

export async function previewAlta(fileId: string, op: OpcionesDelCliente): Promise<
  { ok: true; plan: PlanDeAlta | { ok: false; message: string }; tiendas: string[]; relevos: OpcionDeRelevo[]; sugerido: ClaveDePerfil; tieneCuenta: boolean } | { ok: false; message: string }
> {
  const yo = await soloAdminDelHub();
  if (!yo.ok) return yo;
  const r = await armaPlan(yo.admin, fileId, op);
  if (!r.ok) return r;
  const { data: bajas } = await yo.admin.schema("recruiting").from("employee_files")
    .select("id, full_name, email, ringcentral_ext, date_left").not("date_left", "is", null).order("date_left", { ascending: false }).limit(40);
  return {
    ok: true, plan: r.plan, tiendas: r.tiendas.map((t) => t.name), tieneCuenta: !!r.estado.perfil,
    sugerido: perfilSugerido(r.estado.expediente.job_title, r.estado.perfil?.role),
    relevos: (bajas ?? []).map((b) => ({ expedienteId: b.id as string, nombre: (b.full_name as string) ?? "—", correo: (b.email as string | null) ?? null,
      ext: (b.ringcentral_ext as string | null) ?? null, date_left: (b.date_left as string | null) ?? null })),
  };
}

function baseConServicio(admin: Admin, actorId: string, supabase: Awaited<ReturnType<typeof createClient>>): BaseDeAlta {
  const falla = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  return {
    async creaCuenta({ full_name, email, username, role }) {
      const user = username ? normalizeUsername(username) : "";
      if (user && !isValidUsername(user)) throw new Error("Username must be 3–30 letters, numbers, dot, dash or underscore.");
      const correo = (email ?? "").trim().toLowerCase() || emailForUsername(user);
      const password = generaContrasenaTemporal();
      const { data, error } = await admin.auth.admin.createUser({ email: correo, password, email_confirm: true, user_metadata: { full_name, role, ...PONER_MARCA } });
      if (error || !data.user) throw new Error(/already/i.test(error?.message ?? "") ? "That email already has an account." : error?.message ?? "Create failed");
      await admin.from("profiles").update({ full_name, role, username: user || null }).eq("id", data.user.id);
      await logSecurity({ actorId, targetId: data.user.id, targetName: full_name, kind: "user_created", detail: `${role} · ${user ? "@" + user : correo} · one-click` });
      return { id: data.user.id, password, signInWith: user || correo };
    },
    async enlazaExpediente(fileId, profileId) {
      // El trigger de la 106 le hizo a la cuenta un expediente vacío propio: se quita si no tiene papeles (como /api/recruiting/usuario-de-empleado).
      const rec = admin.schema("recruiting");
      const { data: propios } = await rec.from("employee_files").select("id").eq("profile_id", profileId);
      const conDocs: { id: string; docs: number }[] = [];
      for (const f of propios ?? []) {
        const { count } = await rec.from("employee_docs").select("id", { count: "exact", head: true }).eq("employee_id", f.id);
        conDocs.push({ id: f.id as string, docs: count ?? 0 });
      }
      const d = expedienteQueSobra(fileId, profileId, conDocs);
      if (!d.ok) throw new Error(d.message);
      if (d.borrar) falla((await rec.from("employee_files").delete().eq("id", d.borrar)).error);
      falla((await rec.from("employee_files").update({ profile_id: profileId }).eq("id", fileId)).error);
    },
    async actualizaPerfil(id, parche) { falla((await admin.from("profiles").update(parche).eq("id", id)).error); },
    async actualizaExpediente(id, parche) {
      falla((await admin.schema("recruiting").from("employee_files").update({ ...parche, updated_at: new Date().toISOString(), updated_by: actorId }).eq("id", id)).error);
    },
    async fichaDeFichaje(id, fila) {
      const { data: c } = await admin.schema("clockin").from("companies").select("id");
      const company_id = c?.length === 1 ? (c[0].id as string) : null;
      falla((await admin.schema("clockin").from("employee_settings").upsert({ id, company_id, ...fila }, { onConflict: "id" })).error);
    },
    async fichaDeTimeTracker(id, fila) { falla((await admin.schema("timetracker").from("employee_settings").upsert({ id, ...fila }, { onConflict: "id" })).error); },
    async ajustesDeChofer(id, fila) {
      falla((await admin.from("driver_settings").upsert({ profile_id: id, ...fila, updated_at: new Date().toISOString(), updated_by: actorId }, { onConflict: "profile_id" })).error);
    },
    async reasignaActivo(assetId, fileId) {
      const { data, error } = await admin.schema("recruiting").from("company_assets")
        .update({ status: "assigned", employee_id: fileId, updated_at: new Date().toISOString(), updated_by: actorId })
        .eq("id", assetId).neq("status", "assigned").select("id, kind, value, ext");
      falla(error);
      if (!data?.length) throw new Error("Asset already assigned to someone.");
      await anotaEnHistorial(supabase, actorId, { kind: "asset_reassigned", employeeId: fileId, assetId, assetText: String(data[0].value), detail: "one-click profile" });
    },
    async correoDeEntrada(id, email) {
      // Segunda llave (el plan ya lo filtra): nunca se confirma como entrada un correo fuera de la empresa.
      if (!esCorreoDeLaEmpresa(email)) throw new Error("The sign-in email must be a company address.");
      const { error } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
      falla(error);
      await admin.from("profiles").update({ username: null }).eq("id", id);
    },
    async historial(fileId, detalle) {
      await anotaEnHistorial(supabase, actorId, { kind: "employee_profile_synced", employeeId: fileId, detail: detalle.slice(0, 900) });
    },
  };
}

export async function aplicaAlta(fileId: string, op: OpcionesDelCliente, cuenta?: { email?: string | null; username?: string | null }): Promise<ResultadoDeAlta | { ok: false; message: string }> {
  const yo = await soloAdminDelHub();
  if (!yo.ok) return yo;
  const r = await armaPlan(yo.admin, fileId, op);
  if (!r.ok) return r;
  if (!r.plan.ok) return r.plan;
  return provisiona(baseConServicio(yo.admin, yo.userId, yo.supabase), r.plan, {
    fileId, profileId: r.estado.perfil?.id ?? null, full_name: r.estado.expediente.full_name ?? "", cuenta,
  });
}

/** La tabla de Roberto: una fila por cuenta que puede entrar (activas, y con baja si siguen abiertas), sus apps y dónde se aparta de su perfil de puesto. */
export async function appsPorUsuario(): Promise<{ ok: true; filas: FilaAppsPorUsuario[] } | { ok: false; message: string }> {
  const yo = await soloAdminDelHub();
  if (!yo.ok) return yo;
  const [{ data: perfiles, error }, { data: fichas }] = await Promise.all([
    yo.admin.from("profiles").select("id, full_name, role, store, title, module_access, permissions, recruiting_role, timetracker_role, erp_role, customers_role, warehouse_ops_role, left_at"),
    yo.admin.schema("recruiting").from("employee_files").select("id, profile_id, job_title"),
  ]);
  if (error) return { ok: false, message: error.message };
  const porPerfil = new Map((fichas ?? []).filter((f) => f.profile_id).map((f) => [f.profile_id as string, f]));
  // Auth: si no contesta, la tabla sale igual que antes (sin las marcas).
  const cuentas = new Map<string, AccesoDeLaCuenta>();
  for (let page = 1; page <= 20; page++) {
    const { data, error: alLeer } = await yo.admin.auth.admin.listUsers({ page, perPage: 200 });
    if (alLeer) break;
    for (const u of data.users) cuentas.set(u.id, { last_sign_in_at: u.last_sign_in_at ?? null, banned_until: (u as { banned_until?: string | null }).banned_until ?? null });
    if (data.users.length < 200) break;
  }
  const filas = (perfiles ?? []).flatMap((p) => {
    const baja = p.left_at as string | null;
    const m = marcasDeCuenta(estaDadoDeBaja(baja) ? baja : null, cuentas.get(p.id as string));
    if (!m.sale) return [];
    const f = porPerfil.get(p.id as string);
    const fila = filaDeAppsPorUsuario(p as Parameters<typeof filaDeAppsPorUsuario>[0], (f?.job_title as string | null) ?? null, (f?.id as string | null) ?? null);
    return [{ ...fila, bajaAbierta: m.bajaAbierta, nuncaEntro: m.nuncaEntro }];
  });
  return { ok: true, filas };
}
