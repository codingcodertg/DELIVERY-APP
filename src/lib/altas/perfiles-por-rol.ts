/**
 * Alta en un clic — el registro de PERFILES POR PUESTO (rama alta-un-clic).
 *
 * El dueño (2026-12-01): «cuando se crea un nuevo usuario de HR, que un candidato lo contratamos y se le activa, quiero que
 * automáticamente el sistema le active absolutamente todo … con un clic se cree el usuario en vez de estar viniendo y
 * llenando cosas».
 *
 * UNA sola fuente de verdad de qué lleva cada puesto en TODAS las piezas donde vive el acceso de una persona:
 *   - public.profiles: role, store, visible_stores, module_access, permissions y cada *_role;
 *   - recruiting.employee_files: department, job_title, directory_group (el directorio telefónico lee de aquí);
 *   - clockin.employee_settings (tienda del fichaje), timetracker.employee_settings (piloto, opt-in);
 *   - public.driver_settings (solo chofer: base_store, routable).
 *
 * Los valores salen de lo MEDIDO en producción el 2026-12-01 (la mayoría de cada rol activo), no inventados.
 * Nunca concede admin ni ningún *_role de nivel admin (prueba incluida).
 * Lo de fuera del hub (crear la extensión de RingCentral, el buzón de Microsoft 365) sale como paso MANUAL.
 */
import { MODULOS_DE_GERENTE } from "@/lib/hub-usuarios-permisos";
import type { ModuleAccessKey } from "@/lib/constants";
import type { UserRole } from "@/lib/types";

export type ClaveDePerfil =
  | "ventas" | "ventas_remoto" | "gerente_tienda" | "almacen_supervisor" | "almacen" | "chofer" | "oficina" | "logistica";

export interface PerfilDePuesto {
  clave: ClaveDePerfil;
  nombre_en: string;
  nombre_es: string;
  /** `profiles.role` (el rol de Entregas). */
  role: UserRole;
  module_access: readonly ModuleAccessKey[];
  permissions: readonly string[];
  recruiting_role: string | null;
  timetracker_role: string | null;
  erp_role: string | null;
  customers_role: string | null;
  warehouse_ops_role: string | null;
  /** ¿La tienda va en `profiles.store` y `visible_stores = [tienda]`? (el chofer no: su tienda es la base de ruta). */
  tiendaEnPerfil: boolean;
  /** Remoto: sin tienda y grupo «Remote» del directorio. */
  remoto: boolean;
  department: string | null;
  job_title: string;
  /** Crea/asegura `driver_settings` (base_store = tienda, routable). */
  chofer: boolean;
  /** El piloto de Time Tracker (5 de 13 vendedores): por defecto apagado, se enciende por persona. */
  timeTrackerPorDefecto: boolean;
  /** Sin nadie activo con este perfil hoy: es una propuesta. */
  propuesto?: boolean;
}

const VENTAS: readonly ModuleAccessKey[] = ["deliveries", "customers", "estimator", "leads", "promos"];

export const PERFILES: readonly PerfilDePuesto[] = [
  {
    clave: "ventas", nombre_en: "Sales", nombre_es: "Ventas", role: "sales", module_access: VENTAS,
    permissions: ["leads_private_pool"], recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null,
    warehouse_ops_role: null, tiendaEnPerfil: true, remoto: false, department: "Ventas", job_title: "Sales Representative",
    chofer: false, timeTrackerPorDefecto: false,
  },
  {
    clave: "ventas_remoto", nombre_en: "Remote sales", nombre_es: "Ventas remoto", role: "sales", module_access: VENTAS,
    permissions: ["leads_private_pool"], recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null,
    warehouse_ops_role: null, tiendaEnPerfil: false, remoto: true, department: "Ventas", job_title: "Remote Representative",
    chofer: false, timeTrackerPorDefecto: true,
  },
  {
    // Los 8 del dueño (MODULOS_DE_GERENTE, petición 9). OJO: los gerentes de tienda medidos tienen timetracker_role
    // 'employee' pero NO el módulo 'timetracker'; el dueño (2026-12-01): el gerente NO lleva la app de Time Tracker.
    clave: "gerente_tienda", nombre_en: "Store manager", nombre_es: "Gerente de tienda", role: "manager",
    module_access: MODULOS_DE_GERENTE.filter((m) => m !== "timetracker"), permissions: ["leads_all_stores", "leads_private_pool"], recruiting_role: "store_manager",
    timetracker_role: "employee", erp_role: null, customers_role: null, warehouse_ops_role: null, tiendaEnPerfil: true,
    remoto: false, department: "Oficina", job_title: "Store Manager", chofer: false, timeTrackerPorDefecto: false,
  },
  {
    clave: "almacen_supervisor", nombre_en: "Warehouse supervisor", nombre_es: "Supervisor de almacén", role: "warehouse",
    module_access: ["deliveries", "warehouse_ops"], permissions: [], recruiting_role: null, timetracker_role: null, erp_role: null,
    customers_role: null, warehouse_ops_role: "scrap_only", tiendaEnPerfil: true, remoto: false, department: "Almacén",
    job_title: "Warehouse Supervisor", chofer: false, timeTrackerPorDefecto: false,
  },
  {
    clave: "almacen", nombre_en: "Warehouse associate", nombre_es: "Almacenista", role: "warehouse", module_access: ["deliveries"],
    permissions: [], recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null,
    tiendaEnPerfil: true, remoto: false, department: "Almacén", job_title: "Warehouse Associate", chofer: false,
    timeTrackerPorDefecto: false,
  },
  {
    clave: "chofer", nombre_en: "Driver", nombre_es: "Chofer", role: "driver", module_access: ["deliveries"], permissions: [],
    recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null,
    tiendaEnPerfil: false, remoto: false, department: "Choferes", job_title: "Driver", chofer: true, timeTrackerPorDefecto: false,
  },
  {
    clave: "oficina", nombre_en: "Office / accounting", nombre_es: "Oficina / contabilidad", role: "accounting",
    module_access: ["deliveries", "customers"], permissions: ["create"], recruiting_role: null, timetracker_role: null,
    erp_role: null, customers_role: null, warehouse_ops_role: null, tiendaEnPerfil: true, remoto: false, department: "Oficina",
    job_title: "Office Associate", chofer: false, timeTrackerPorDefecto: false,
  },
  {
    clave: "logistica", nombre_en: "Logistics", nombre_es: "Logística", role: "logistics", module_access: ["deliveries"],
    permissions: [], recruiting_role: null, timetracker_role: null, erp_role: null, customers_role: null, warehouse_ops_role: null,
    tiendaEnPerfil: true, remoto: false, department: "Oficina", job_title: "Logistics", chofer: false, timeTrackerPorDefecto: false,
    propuesto: true,
  },
];

export function perfilPorClave(clave: string | null | undefined): PerfilDePuesto | null {
  return PERFILES.find((p) => p.clave === clave) ?? null;
}

function plano(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** El perfil que sugiere un puesto o rol del hub. «Store Manager» → gerente; «Remote Representative» → remoto. */
export function perfilSugerido(puesto: string | null | undefined, rolDelHub?: string | null): ClaveDePerfil {
  const p = plano(puesto);
  if (/\bremot/.test(p)) return "ventas_remoto";
  if (/\b(manager|gerente)\b/.test(p)) return "gerente_tienda";
  if (/\b(driver|chofer|conductor|repartidor)\b/.test(p)) return "chofer";
  if (/\b(warehouse|almacen|bodega)\b/.test(p)) return /\bsupervisor\b/.test(p) ? "almacen_supervisor" : "almacen";
  if (/\b(accounts?|accounting|accountant|contab\w*|payables?|receivables?|office|oficina)\b/.test(p)) return "oficina";
  if (/\b(logistics?|logistica|dispatch\w*)\b/.test(p)) return "logistica";
  if (/\b(sales|ventas|vendedor|vendedora|representative)\b/.test(p)) return "ventas";
  switch (rolDelHub) {
    case "manager": return "gerente_tienda";
    case "driver": return "chofer";
    case "warehouse": return "almacen";
    case "accounting": return "oficina";
    case "logistics": return "logistica";
    default: return "ventas";
  }
}

/** Una tienda de Ajustes (`settings.stores`). */
export interface TiendaDeAjustes { name: string }

/**
 * El nombre CANÓNICO de la tienda («Edinburg», «rdz edinburg» → «RDZ Edinburg»), contra las tiendas de Ajustes. Hoy hay
 * expedientes con «Edinburg» y «Pharr» a secas: esto los alinea. Sin coincidencia devuelve null (no se inventa una tienda).
 */
export function tiendaCanonica(texto: string | null | undefined, tiendas: readonly TiendaDeAjustes[]): string | null {
  const t = plano(texto).replace(/^rdz\s+/, "");
  if (!t) return null;
  const hit = tiendas.find((s) => {
    const n = plano(s.name);
    return n === t || n.replace(/^rdz\s+/, "") === t;
  });
  return hit?.name ?? null;
}
