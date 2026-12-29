/**
 * «Usuarios × apps» (pedido de Roberto, 2026-12-01: «a table of users and the apps they have access to … compare multiple
 * users at a time … a filter at the top for their roles»). Lo puro: una fila por usuario con cada app (✓ o su rol en esa
 * app) y en qué se aparta de su PERFIL DE PUESTO (`perfiles-por-rol.ts`). Time Tracker no cuenta como desviación: es un
 * piloto por persona.
 */
import { MODULE_ACCESS, type ModuleAccessKey } from "@/lib/constants";
import { perfilPorClave, perfilSugerido, type ClaveDePerfil } from "./perfiles-por-rol";

export interface PerfilParaTabla {
  id: string; full_name: string | null; role: string | null; store: string | null; title: string | null;
  module_access: string[] | null; permissions: string[] | null; recruiting_role: string | null; timetracker_role: string | null;
  erp_role: string | null; customers_role: string | null; warehouse_ops_role: string | null;
}
export interface FilaAppsPorUsuario {
  id: string; fileId: string | null; nombre: string; role: string; store: string | null; title: string | null; puesto: string | null;
  perfil: ClaveDePerfil | null;
  /** Por app: null = sin acceso; "✓" o el rol propio de esa app. */
  apps: Record<string, string | null>;
  faltan: string[];
  sobran: string[];
  /** Tiene fecha de baja pero la cuenta sigue abierta y puede entrar. */
  bajaAbierta?: string | null;
  /** La cuenta nunca se ha usado. */
  nuncaEntro?: boolean;
}

/** Lo que dice Auth de la cuenta. */
export interface AccesoDeLaCuenta { last_sign_in_at?: string | null; banned_until?: string | null }

/**
 * ¿Sale esta persona en la tabla? (dueño, 2026-12-28: una persona salía sin dos apps que sí usaba: entraba con su cuenta vieja, con
 * fecha de baja, y la tabla solo enseñaba la nueva). Las activas, siempre; con baja, solo si la cuenta sigue abierta. Si no se pudo
 * leer Auth (`acceso` undefined), una con baja se queda fuera, como antes.
 */
export function marcasDeCuenta(baja: string | null, acceso: AccesoDeLaCuenta | undefined, ahora = Date.now()): { sale: boolean; bajaAbierta: string | null; nuncaEntro: boolean } {
  const cerrada = !!acceso?.banned_until && Date.parse(acceso.banned_until) > ahora;
  const abierta = !!baja && !!acceso && !cerrada;
  return { sale: !baja || abierta, bajaAbierta: abierta ? baja!.slice(0, 10) : null, nuncaEntro: !!acceso && !acceso.last_sign_in_at };
}

export const APPS_DE_LA_TABLA: readonly ModuleAccessKey[] = MODULE_ACCESS.map((m) => m.key);
const COLUMNA_DE_ROL: Record<string, keyof PerfilParaTabla> = {
  recruiting: "recruiting_role", timetracker: "timetracker_role", erp: "erp_role", customers: "customers_role", warehouse_ops: "warehouse_ops_role",
};
const SIN_DESVIO = new Set(["timetracker"]);

export function filaDeAppsPorUsuario(p: PerfilParaTabla, puesto: string | null, fileId: string | null): FilaAppsPorUsuario {
  const admin = p.role === "admin";
  const tiene = new Set(p.module_access ?? []);
  const apps: Record<string, string | null> = {};
  for (const k of APPS_DE_LA_TABLA) {
    const col = COLUMNA_DE_ROL[k];
    const rol = col ? ((p[col] as string | null) ?? null) : null;
    apps[k] = admin || tiene.has(k) ? rol ?? "✓" : null;
  }
  const clave = admin ? null : perfilSugerido(puesto ?? p.title, p.role);
  const perfil = perfilPorClave(clave);
  const faltan: string[] = [];
  const sobran: string[] = [];
  if (perfil) {
    for (const k of perfil.module_access) if (!tiene.has(k) && !SIN_DESVIO.has(k)) faltan.push(k);
    for (const k of tiene) if (!perfil.module_access.includes(k as ModuleAccessKey) && !SIN_DESVIO.has(k)) sobran.push(k);
    for (const x of perfil.permissions) if (!(p.permissions ?? []).includes(x)) faltan.push("perm:" + x);
    for (const x of p.permissions ?? []) if (!perfil.permissions.includes(x)) sobran.push("perm:" + x);
    for (const col of ["recruiting_role", "erp_role", "customers_role", "warehouse_ops_role"] as const) {
      const quiere = perfil[col]; const hay = p[col];
      if (quiere && hay !== quiere) faltan.push(`${col}=${quiere}`);
      else if (!quiere && hay) sobran.push(`${col}=${hay}`);
    }
  }
  return { id: p.id, fileId, nombre: (p.full_name ?? "").trim() || "—", role: p.role ?? "—", store: p.store, title: p.title, puesto, perfil: clave, apps, faltan, sobran };
}

/** Filas de muestra para el modo demo (las pantallas se revisan sin base). */
export function filasDeDemo(): FilaAppsPorUsuario[] {
  const base = (id: string, full_name: string, role: string, store: string | null, mods: string[], perms: string[], extra: Partial<PerfilParaTabla> = {}, puesto: string | null = null) =>
    filaDeAppsPorUsuario({ id, full_name, role, store, title: null, module_access: mods, permissions: perms, recruiting_role: null, timetracker_role: null,
      erp_role: null, customers_role: null, warehouse_ops_role: null, ...extra }, puesto, "f-" + id);
  return [
    base("d1", "Ana Torres", "sales", "RDZ Edinburg", ["customers", "deliveries", "estimator", "leads", "promos"], ["leads_private_pool"], {}, "Sales Representative"),
    { ...base("d2", "Bruno Díaz", "sales", "RDZ Edinburg", ["deliveries"], [], {}, "Sales Representative"), bajaAbierta: "2026-11-06" },
    { ...base("d2b", "Bruno Díaz", "accounting", "RDZ Edinburg", ["customers", "deliveries"], ["create"], {}, "Accounts Payables"), nuncaEntro: true },
    base("d3", "Carla Peña", "manager", "RDZ Pharr", ["deliveries", "leads", "recruiting", "promos", "warehouse_ops", "estimator", "customers"], ["leads_all_stores", "leads_private_pool"], { recruiting_role: "store_manager", timetracker_role: "employee" }, "Store Manager"),
    base("d4", "Dario Leal", "warehouse", "RDZ McAllen", ["deliveries", "warehouse_ops"], [], { warehouse_ops_role: "scrap_only" }, "Warehouse Supervisor"),
    base("d5", "Elena Ruiz", "accounting", "RDZ Brownsville", ["customers", "deliveries"], ["create", "dashboard"], {}, "Accounts Payables"),
    base("d6", "Félix Mora", "driver", null, ["deliveries"], [], {}, "Driver"),
  ];
}
