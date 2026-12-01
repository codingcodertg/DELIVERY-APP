/**
 * Alta en un clic — el EJECUTOR. Recibe un `PlanDeAlta` (puro) y lo escribe pieza por pieza a través de una interfaz de
 * base inyectada (la acción de servidor pasa la de la llave de servicio; las pruebas, una falsa). Idempotente: el plan ya
 * solo trae lo que falta, y cada escritura es un update/upsert por id. Un paso que falla no tumba los demás: la lista de
 * comprobación dice qué se hizo y qué no, para reintentar con «Re-sync».
 */
import type { PlanDeAlta } from "./plan-de-alta";

export interface BaseDeAlta {
  creaCuenta(datos: { full_name: string; email: string | null; username: string | null; role: string }): Promise<{ id: string; password: string; signInWith: string }>;
  enlazaExpediente(fileId: string, profileId: string): Promise<void>;
  actualizaPerfil(profileId: string, parche: Record<string, unknown>): Promise<void>;
  actualizaExpediente(fileId: string, parche: Record<string, unknown>): Promise<void>;
  fichaDeFichaje(profileId: string, fila: { store_id: string | null; active: true }): Promise<void>;
  fichaDeTimeTracker(profileId: string, fila: { active: true; worker_type: string }): Promise<void>;
  ajustesDeChofer(profileId: string, fila: { base_store: string | null; routable: true }): Promise<void>;
  reasignaActivo(assetId: string, fileId: string): Promise<void>;
  correoDeEntrada(profileId: string, email: string): Promise<void>;
  historial(fileId: string, detalle: string): Promise<void>;
}

export interface ResultadoDePaso { clave: string; en: string; es: string; ok: boolean; manual?: boolean; error?: string }
export interface ResultadoDeAlta {
  ok: boolean;
  profileId: string | null;
  pasos: ResultadoDePaso[];
  credenciales: { signInWith: string; password: string } | null;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function provisiona(
  db: BaseDeAlta,
  plan: PlanDeAlta,
  ctx: { fileId: string; profileId: string | null; full_name: string; cuenta?: { email?: string | null; username?: string | null } },
): Promise<ResultadoDeAlta> {
  const pasos: ResultadoDePaso[] = [];
  const corre = async (clave: string, en: string, es: string, fn: () => Promise<void>) => {
    try { await fn(); pasos.push({ clave, en, es, ok: true }); }
    catch (e) { pasos.push({ clave, en, es, ok: false, error: msg(e) }); }
  };
  let profileId = ctx.profileId;
  let credenciales: ResultadoDeAlta["credenciales"] = null;

  if (plan.crearCuenta && !profileId) {
    const email = (ctx.cuenta?.email ?? "").trim() || null;
    const username = (ctx.cuenta?.username ?? "").trim() || null;
    if (!email && !username) {
      pasos.push({ clave: "cuenta", en: "Create the hub account", es: "Crear la cuenta del hub", ok: false, error: "Email or username required." });
      return { ok: false, profileId: null, pasos, credenciales };
    }
    try {
      const c = await db.creaCuenta({ full_name: ctx.full_name, email, username, role: plan.perfil.role });
      profileId = c.id;
      credenciales = { signInWith: c.signInWith, password: c.password };
      await db.enlazaExpediente(ctx.fileId, c.id);
      pasos.push({ clave: "cuenta", en: "Hub account created and linked", es: "Cuenta del hub creada y enlazada", ok: true });
    } catch (e) {
      pasos.push({ clave: "cuenta", en: "Create the hub account", es: "Crear la cuenta del hub", ok: false, error: msg(e) });
      return { ok: false, profileId, pasos, credenciales };
    }
  }
  if (!profileId) return { ok: false, profileId: null, pasos: [...pasos, { clave: "cuenta", en: "No hub account", es: "Sin cuenta del hub", ok: false }], credenciales };
  const id = profileId;
  const p = plan.parches;

  if (p.perfil) await corre("perfil", "Role, store, apps and permissions", "Rol, tienda, apps y permisos", () => db.actualizaPerfil(id, p.perfil!));
  if (p.expediente) await corre("expediente", "HR file and phone book", "Expediente y directorio", () => db.actualizaExpediente(ctx.fileId, p.expediente!));
  if (p.clockin) await corre("clockin", "Clock-in record", "Ficha de fichaje", () => db.fichaDeFichaje(id, p.clockin!));
  if (p.timetracker) await corre("timetracker", "Time Tracker", "Time Tracker", () => db.fichaDeTimeTracker(id, p.timetracker!));
  if (p.chofer) await corre("chofer", "Driver settings", "Ajustes de chofer", () => db.ajustesDeChofer(id, p.chofer!));
  for (const a of p.activos) {
    await corre("asset_" + a.id, `Company ${a.kind}: ${a.value}`, `${a.kind === "email" ? "Correo" : "Número"}: ${a.value}`, () => db.reasignaActivo(a.id, ctx.fileId));
  }
  if (p.correoDeEntrada) await corre("login_email", `Sign-in email → ${p.correoDeEntrada}`, `Correo de entrada → ${p.correoDeEntrada}`, () => db.correoDeEntrada(id, p.correoDeEntrada!));
  for (const m of plan.pasos.filter((x) => x.tipo === "manual")) pasos.push({ clave: m.clave, en: m.en, es: m.es, ok: false, manual: true });

  const hechos = pasos.filter((x) => x.ok).map((x) => x.en);
  if (hechos.length) {
    try { await db.historial(ctx.fileId, `profile ${plan.perfil.clave}: ${hechos.join(" · ")}`); } catch { /* el rastro no tumba el alta */ }
  }
  return { ok: pasos.every((x) => x.ok || x.manual), profileId: id, pasos, credenciales };
}
