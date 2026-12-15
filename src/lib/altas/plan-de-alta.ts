/**
 * Alta en un clic — el PLAN (puro, sin base). Compara lo que la persona tiene hoy en cada pieza con lo que pide su perfil
 * de puesto y devuelve los pasos (para enseñar la diferencia ANTES de aplicar) y los parches que la acción de servidor
 * escribe. Lo usan: la acción (`actions/alta-un-clic.ts`), la pantalla (también en el demo) y el script de scripts/altas.
 *
 * Reglas:
 *  - ADITIVO por defecto: suma apps y permisos que faltan; quitar lo que sobra solo con `quitarExtras` (hay desviaciones
 *    que son a propósito, p. ej. Raquel con dashboard/settings o Francis con ERP).
 *  - Nunca toca a un admin del hub ni concede nada de admin.
 *  - Nunca toca contraseña ni sesiones; el correo de ENTRADA solo con `correoComoEntrada` (cambia cómo entra).
 *  - Lo que vive fuera del hub (RingCentral, Microsoft 365) sale como paso manual, nunca como hecho.
 */
import type { ClaveDePerfil, PerfilDePuesto } from "./perfiles-por-rol";
import { perfilPorClave } from "./perfiles-por-rol";

/** El único dominio de correo de la empresa (medido 2026-12-14: todos los correos de trabajo son de aquí). */
export const DOMINIO_DE_LA_EMPRESA = "rdztilegroup.net";

/**
 * ¿Es un buzón de la empresa? Dominio EXACTO tras la última @: ni subdominios (`users.` y `baja.users.` son
 * direcciones sintéticas sin buzón) ni parecidos (`rdztilegroup.net.evil.com`, `rdztilegroup-net.com`).
 */
export function esCorreoDeLaEmpresa(correo: string | null | undefined): boolean {
  const s = (correo ?? "").trim().toLowerCase();
  const at = s.lastIndexOf("@");
  if (at < 1) return false;
  return s.slice(at + 1) === DOMINIO_DE_LA_EMPRESA && /^[a-z0-9._%+-]+$/.test(s.slice(0, at));
}

export interface PerfilActual {
  id: string; role: string | null; store: string | null; visible_stores: string[] | null; module_access: string[] | null;
  permissions: string[] | null; recruiting_role: string | null; timetracker_role: string | null; erp_role: string | null;
  customers_role: string | null; warehouse_ops_role: string | null; left_at?: string | null;
}
export interface ExpedienteActual {
  id: string; profile_id: string | null; full_name: string | null; email: string | null; phone: string | null;
  personal_phone: string | null; ringcentral_ext: string | null; department: string | null; job_title: string | null;
  store: string | null; directory_group: string | null; date_left: string | null;
}
export interface EstadoActual {
  perfil: PerfilActual | null;
  expediente: ExpedienteActual;
  clockin: { store_id: string | null; active: boolean } | null;
  timetracker: { active: boolean } | null;
  chofer: { base_store: string | null; routable: boolean } | null;
  /** El correo con el que entra hoy (auth.users.email). */
  correoDeEntrada: string | null;
}
export interface ActivoDelRelevo { id: string; kind: "email" | "phone"; value: string; ext: string | null; status: string }
/** De quién hereda correo/extensión/número (un empleado dado de baja). */
export interface Relevo {
  expedienteId: string; nombre: string; correo: string | null; ext: string | null; activos: ActivoDelRelevo[];
}
export interface OpcionesDeAlta {
  perfil: ClaveDePerfil;
  /** Nombre canónico de Ajustes (`tiendaCanonica`), o null. */
  tienda: string | null;
  /** La tienda del fichaje (clockin.job_sites.id) que corresponde, o null. */
  clockinStoreId: string | null;
  timeTracker: boolean;
  quitarExtras?: boolean;
  relevo?: Relevo | null;
  /** El correo heredado pasa a ser también el de ENTRADA (como el resto de vendedores). */
  correoComoEntrada?: boolean;
}

export type Area = "cuenta" | "perfil" | "apps" | "expediente" | "fichaje" | "timetracker" | "chofer" | "activos" | "manual";
export interface Paso { clave: string; area: Area; en: string; es: string; antes: string; despues: string; tipo: "cambia" | "quita" | "manual" }

export interface PlanDeAlta {
  ok: true;
  perfil: PerfilDePuesto;
  pasos: Paso[];
  crearCuenta: boolean;
  parches: {
    perfil: Record<string, unknown> | null;
    expediente: Record<string, unknown> | null;
    clockin: { store_id: string | null; active: true } | null;
    timetracker: { active: true; worker_type: string } | null;
    chofer: { base_store: string | null; routable: true } | null;
    activos: { id: string; kind: "email" | "phone"; value: string }[];
    correoDeEntrada: string | null;
  };
}

const lista = (v: readonly string[] | null | undefined) => (v && v.length ? [...v].sort().join(", ") : "—");
const txt = (v: string | null | undefined) => (v ?? "").trim() || "—";
const mismoConjunto = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function planDeAlta(estado: EstadoActual, op: OpcionesDeAlta): PlanDeAlta | { ok: false; message: string } {
  const perfil = perfilPorClave(op.perfil);
  if (!perfil) return { ok: false, message: "Unknown profile." };
  const actual = estado.perfil;
  if (actual?.role === "admin") return { ok: false, message: "This person is a hub admin: the one-click profile never touches admins." };
  if (estado.expediente.date_left) return { ok: false, message: "This employee has left: reactivate them first." };
  const pasos: Paso[] = [];
  const paso = (p: Paso) => pasos.push(p);
  const crearCuenta = !actual;
  if (crearCuenta) paso({ clave: "cuenta", area: "cuenta", en: "Create the hub account", es: "Crear la cuenta del hub", antes: "—", despues: "new", tipo: "cambia" });

  // ---------------- profiles ----------------
  const pp: Record<string, unknown> = {};
  const cur = actual ?? { role: null, store: null, visible_stores: null, module_access: [], permissions: [], recruiting_role: null,
    timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null } as Omit<PerfilActual, "id">;
  if (cur.role !== perfil.role) {
    pp.role = perfil.role;
    paso({ clave: "role", area: "perfil", en: "Hub role", es: "Rol del hub", antes: txt(cur.role), despues: perfil.role, tipo: "cambia" });
  }
  if (perfil.tiendaEnPerfil && op.tienda) {
    if (cur.store !== op.tienda) {
      pp.store = op.tienda;
      paso({ clave: "store", area: "perfil", en: "Store", es: "Tienda", antes: txt(cur.store), despues: op.tienda, tipo: "cambia" });
    }
    if (!mismoConjunto(cur.visible_stores ?? [], [op.tienda])) {
      pp.visible_stores = [op.tienda];
      paso({ clave: "visible_stores", area: "perfil", en: "Stores they see", es: "Tiendas que ve", antes: lista(cur.visible_stores), despues: op.tienda, tipo: "cambia" });
    }
  }
  const quiereModulos = [...perfil.module_access, ...(op.timeTracker ? ["timetracker"] : [])];
  const tieneModulos = cur.module_access ?? [];
  const modulos = op.quitarExtras ? [...new Set(quiereModulos)] : [...new Set([...tieneModulos, ...quiereModulos])];
  if (!mismoConjunto(modulos, tieneModulos)) {
    pp.module_access = modulos;
    const suma = modulos.filter((m) => !tieneModulos.includes(m));
    const quita = tieneModulos.filter((m) => !modulos.includes(m));
    paso({ clave: "module_access", area: "apps", en: `Apps${suma.length ? " +" + suma.join(" +") : ""}${quita.length ? " −" + quita.join(" −") : ""}`,
      es: `Apps${suma.length ? " +" + suma.join(" +") : ""}${quita.length ? " −" + quita.join(" −") : ""}`,
      antes: lista(tieneModulos), despues: lista(modulos), tipo: quita.length ? "quita" : "cambia" });
  }
  const tienePerm = cur.permissions ?? [];
  const permisos = op.quitarExtras ? [...perfil.permissions] : [...new Set([...tienePerm, ...perfil.permissions])];
  if (!mismoConjunto(permisos, tienePerm)) {
    pp.permissions = permisos.length ? permisos : null;
    paso({ clave: "permissions", area: "apps", en: "Extra permissions", es: "Permisos extra", antes: lista(tienePerm), despues: lista(permisos),
      tipo: tienePerm.some((x) => !permisos.includes(x)) ? "quita" : "cambia" });
  }
  const roles: [keyof PerfilDePuesto & keyof Omit<PerfilActual, "id">, string, string][] = [
    ["recruiting_role", "HR role", "Rol en RR. HH."], ["timetracker_role", "Time Tracker role", "Rol en Time Tracker"],
    ["erp_role", "Inventory role", "Rol en Inventario"], ["customers_role", "Customers role", "Rol en Clientes"],
    ["warehouse_ops_role", "Warehouse Ops level", "Nivel en Warehouse Ops"],
  ];
  for (const [col, en, es] of roles) {
    let quiere = perfil[col] as string | null;
    if (col === "timetracker_role" && op.timeTracker && !quiere) quiere = "employee";
    const tiene = (cur[col] as string | null) ?? null;
    if (quiere && quiere !== tiene) {
      pp[col] = quiere;
      paso({ clave: col, area: "apps", en, es, antes: txt(tiene), despues: quiere, tipo: "cambia" });
    } else if (!quiere && tiene && op.quitarExtras) {
      pp[col] = null;
      paso({ clave: col, area: "apps", en, es, antes: tiene, despues: "—", tipo: "quita" });
    }
  }

  // ---------------- expediente (y con él, el directorio telefónico) ----------------
  const ex = estado.expediente;
  const pe: Record<string, unknown> = {};
  const campo = (col: keyof ExpedienteActual, valor: string | null, en: string, es: string, soloSiVacio = true) => {
    const tiene = (ex[col] as string | null) ?? null;
    if (valor === null || tiene === valor) return;
    if (soloSiVacio && (tiene ?? "").trim()) return;
    pe[col] = valor;
    paso({ clave: "ef_" + col, area: "expediente", en, es, antes: txt(tiene), despues: valor, tipo: "cambia" });
  };
  campo("department", perfil.department, "Department (phone book)", "Departamento (directorio)");
  campo("job_title", perfil.job_title, "Job title", "Puesto");
  if (!perfil.remoto) campo("store", op.tienda, "HR store", "Tienda en RR. HH.", false);
  if (perfil.remoto) campo("directory_group", "remote", "Phone book group", "Grupo del directorio", false);
  const r = op.relevo ?? null;
  if (r) {
    campo("email", r.correo, `Work email (from ${r.nombre})`, `Correo de trabajo (de ${r.nombre})`, false);
    campo("ringcentral_ext", r.ext, `RingCentral ext. (from ${r.nombre})`, `Extensión RingCentral (de ${r.nombre})`, false);
    // El teléfono del candidato es PERSONAL; en `phone` lo enseñaba el directorio a toda la plantilla.
    if ((ex.phone ?? "").trim() && !(ex.personal_phone ?? "").trim()) {
      pe.personal_phone = ex.phone;
      pe.phone = null;
      paso({ clave: "ef_phone", area: "expediente", en: "Candidate phone → personal phone (out of the phone book)",
        es: "Teléfono del candidato → teléfono personal (fuera del directorio)", antes: txt(ex.phone), despues: "personal", tipo: "cambia" });
    }
  }

  // ---------------- fichaje, Time Tracker, chofer ----------------
  let clockin: PlanDeAlta["parches"]["clockin"] = null;
  if (!estado.clockin || !estado.clockin.active || (op.clockinStoreId && estado.clockin.store_id !== op.clockinStoreId)) {
    clockin = { store_id: op.clockinStoreId ?? estado.clockin?.store_id ?? null, active: true };
    paso({ clave: "clockin", area: "fichaje", en: "Clock-in record (store)", es: "Ficha de fichaje (tienda)",
      antes: estado.clockin ? txt(estado.clockin.store_id) : "—", despues: txt(clockin.store_id), tipo: "cambia" });
  }
  let timetracker: PlanDeAlta["parches"]["timetracker"] = null;
  if (op.timeTracker && (!estado.timetracker || !estado.timetracker.active)) {
    timetracker = { active: true, worker_type: perfil.remoto ? "remote" : "inhouse" };
    paso({ clave: "timetracker", area: "timetracker", en: "Time Tracker employee", es: "Empleado en Time Tracker",
      antes: estado.timetracker ? "inactive" : "—", despues: timetracker.worker_type, tipo: "cambia" });
  }
  let chofer: PlanDeAlta["parches"]["chofer"] = null;
  if (perfil.chofer && (!estado.chofer || !estado.chofer.routable || (op.tienda && estado.chofer.base_store !== op.tienda))) {
    chofer = { base_store: op.tienda ?? estado.chofer?.base_store ?? null, routable: true };
    paso({ clave: "chofer", area: "chofer", en: "Driver settings (base store, routable)", es: "Ajustes de chofer (base, enrutable)",
      antes: estado.chofer ? txt(estado.chofer.base_store) : "—", despues: txt(chofer.base_store), tipo: "cambia" });
  }

  // ---------------- activos heredados y correo de entrada ----------------
  const activos = (r?.activos ?? []).filter((a) => a.status !== "assigned").map((a) => ({ id: a.id, kind: a.kind, value: a.value }));
  for (const a of activos) {
    paso({ clave: "asset_" + a.id, area: "activos", en: `Company ${a.kind}: ${a.value}`, es: `${a.kind === "email" ? "Correo" : "Número"} de la empresa: ${a.value}`,
      antes: r?.nombre ?? "—", despues: estado.expediente.full_name ?? "—", tipo: "cambia" });
  }
  let correoDeEntrada: string | null = null;
  // Auditoría 2026-12-14 (X-903c63a203): el correo del relevo sale de `employee_files.email`, que un gerente de RR. HH.
  // puede editar. Solo se promueve a correo de ENTRADA si es de la empresa; uno externo se queda como contacto y se avisa.
  if (op.correoComoEntrada && r?.correo && !esCorreoDeLaEmpresa(r.correo)) {
    paso({ clave: "login_email_externo", area: "manual",
      en: `Sign-in email NOT changed: ${r.correo} is not a @${DOMINIO_DE_LA_EMPRESA} address`,
      es: `Correo de entrada SIN cambiar: ${r.correo} no es de @${DOMINIO_DE_LA_EMPRESA}`, antes: "", despues: "", tipo: "manual" });
  } else if (op.correoComoEntrada && r?.correo && (estado.correoDeEntrada ?? "").toLowerCase() !== r.correo.toLowerCase()) {
    correoDeEntrada = r.correo.toLowerCase();
    paso({ clave: "login_email", area: "cuenta", en: "Sign-in email (their username stops working)", es: "Correo de entrada (su usuario deja de servir)",
      antes: txt(estado.correoDeEntrada), despues: correoDeEntrada, tipo: "cambia" });
  }

  // ---------------- lo que no hace el hub ----------------
  const manual = (clave: string, en: string, es: string) => paso({ clave, area: "manual", en, es, antes: "", despues: "", tipo: "manual" });
  const pendienteRespaldo = (r?.activos ?? []).some((a) => a.kind === "email" && a.status === "pending_backup");
  if (pendienteRespaldo) manual("m365_backup", "Microsoft 365: back up the mailbox and reset its password before handing it over",
    "Microsoft 365: respalda el buzón y cambia su contraseña antes de entregarlo");
  const ext = r?.ext ?? ex.ringcentral_ext;
  if (ext) manual("rc_rename", `RingCentral: put ext. ${ext} in ${ex.full_name ?? "their"} name`, `RingCentral: poner la ext. ${ext} a nombre de ${ex.full_name ?? "la persona"}`);
  else if (perfil.role !== "driver" && perfil.role !== "warehouse") manual("rc_create", "RingCentral: create their extension and type it in the file", "RingCentral: crear su extensión y escribirla en el expediente");
  if (!(r?.correo ?? ex.email) && perfil.role !== "driver" && perfil.role !== "warehouse") manual("m365_create", "Microsoft 365: create their work email", "Microsoft 365: crear su correo de trabajo");

  return {
    ok: true, perfil, pasos, crearCuenta,
    parches: {
      perfil: Object.keys(pp).length ? pp : null,
      expediente: Object.keys(pe).length ? pe : null,
      clockin, timetracker, chofer, activos, correoDeEntrada,
    },
  };
}

/** ¿Hay algo que escribir? (los pasos manuales no cuentan). */
export function hayCambios(plan: PlanDeAlta): boolean {
  return plan.pasos.some((p) => p.tipo !== "manual");
}
