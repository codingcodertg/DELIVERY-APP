import type { Stage, UserRole } from "./types";
import { estaDadoDeBaja } from "./baja";
import { APK_DOWNLOAD_URL } from "@/lib/app-update";
import type { Lang } from "./prefs";
import { PERMISO_OTRAS_TIENDAS, PERMISO_POOL_PRIVADO, seOfreceOtrasTiendas } from "./leads/alcance";
import { PERMISO_SOLICITUDES_CLIENTE_INVENTARIO } from "./avisos-matriz";
import { seOfreceClientes } from "./customers/reglas";
import { CAP_TODAS_LAS_TIENDAS, seOfreceTodasLasTiendas } from "./todas-las-tiendas";
import { CAP_APRUEBA_SUS_ORDENES } from "./auto-aprueban-las-mias";
import { PERMISO_GERENTE as PERMISO_GERENTE_ALMACEN, PERMISO_SUPERVISOR as PERMISO_SUPERVISOR_ALMACEN } from "./almacen-ops/visibilidad";
import { INFO_DE_NIVEL, NIVELES, esNivel, nivelPorDefecto } from "./almacen-ops/nivel";
import { NOMBRE_DEL_CHAT, RUTA_DEL_CHAT } from "./chat/contrato";

// App version moved to src/lib/app-versions.ts (D-087) — one number per app
// (deliveries/recruiting/timetracker) instead of a single global constant.

// Feature flag: auto-cancel orders 2+ days late without reprogramming (runs on
// the board for admin/office/logistics/accounting). OFF for now — flip to true
// to activate the automation.
export const AUTO_CANCEL_LATE_ENABLED = false;

// Default recipient for the in-app Help button, used when Settings.help_email
// is unset. Admins can override it in Settings → app configuration.
// Set to careers@rdztilegroup.net because until the send.rdztilegroup.net
// sending domain is DNS-verified, Resend only delivers to the account's own
// address (careers@). Change this (and remove the NOTIFY_FROM_EMAIL override)
// to andresugarte000@gmail.com once the domain is verified.
export const DEFAULT_HELP_EMAIL = "careers@rdztilegroup.net";

// ---- Workflow stages (source of truth for labels, colors, order) ----------
export interface StageInfo {
  key: Stage;
  label: string;
  /** Etiqueta corta para pastillas y chips (PEND MAT / PEND APPR, el dueño 2026-12-10). Sin ella, `label`. */
  short?: string;
  color: string;
  // Which board group a stage belongs to (for filtering chips).
  group: "sales" | "approval" | "warehouse" | "done";
}

export const STAGES: StageInfo[] = [
  { key: "draft",      label: "Draft",          color: "#6b7686", group: "sales" },
  // 392 (2026-12-10): la factura de una Customer Sales Order guardada espera aquí a que se entreguen sus SO (las
  // Intertiendas ligadas); no se programa antes y pasa sola a Programmed. «PEND MAT» frente a «PEND APPR» para no confundirlas.
  { key: "pending_material", label: "Pending Material", short: "Pend Mat", color: "#c2185b", group: "sales" },
  { key: "pending",    label: "Pending Approval", short: "Pend Appr", color: "#e9a13b", group: "approval" },
  { key: "rejected",   label: "Rejected",       color: "#d64545", group: "approval" },
  { key: "approved",   label: "Programmed",     color: "#2456c9", group: "warehouse" },
  { key: "fulfilling", label: "Preparing",      color: "#7c4dbc", group: "warehouse" },
  { key: "ready",      label: "Ready",          color: "#0f8a8a", group: "warehouse" },
  { key: "picked_up",  label: "Picked Up",      color: "#d1782e", group: "warehouse" },
  { key: "delivered",  label: "Delivered",      color: "#1f9d61", group: "done" },
  { key: "canceled",   label: "Canceled",       color: "#9aa3b0", group: "done" },
];

export function stageInfo(key: string): StageInfo {
  return STAGES.find((s) => s.key === key) ?? STAGES[0];
}

// Which stage filter chips each role sees on the Orders page, in display order.
// The "All" chip is appended after these by the page. Roles not listed here
// (admin, logistics) get every stage in the canonical STAGES order.
export const ROLE_FILTER_STAGES: Partial<Record<UserRole, Stage[]>> = {
  warehouse: ["approved", "ready", "fulfilling", "picked_up", "delivered"],
  sales:     ["pending", "pending_material", "draft", "rejected", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled"],
  manager:   ["pending", "pending_material", "draft", "rejected", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled"],
  accounting: ["pending", "pending_material", "draft", "rejected", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled"],
  driver:    ["ready", "picked_up", "delivered", "pending", "fulfilling"],
};

export function filterStagesFor(role: UserRole): Stage[] {
  return ROLE_FILTER_STAGES[role] ?? STAGES.map((s) => s.key);
}

// Spanish stage labels + a language-aware lookup used across the UI.
export const STAGE_ES: Record<Stage, string> = {
  draft: "Borrador",
  pending_material: "Pendiente de material",
  pending: "Pendiente de aprobación",
  rejected: "Rechazado",
  approved: "Programado",
  fulfilling: "Preparando",
  ready: "Listo",
  picked_up: "Recogido",
  delivered: "Entregado",
  canceled: "Cancelado",
};

export function stageLabel(key: string, lang: Lang): string {
  const info = stageInfo(key);
  return lang === "es" ? STAGE_ES[info.key] ?? info.label : info.label;
}

/** Las cortas en español (las que no están aquí usan la larga). */
const STAGE_SHORT_ES: Partial<Record<Stage, string>> = { pending_material: "PEND MAT", pending: "PEND APROB" };

/** La etiqueta corta de pastillas y chips: «PEND MAT» / «PEND APPR»; las demás etapas, su nombre de siempre. */
export function stageShort(key: string, lang: Lang): string {
  const info = stageInfo(key);
  if (lang === "es") return STAGE_SHORT_ES[info.key] ?? stageLabel(key, lang);
  return info.short ?? info.label;
}

/** ¿Esta pestaña va dentro del menú «General» para esta persona? (D-347) */
export function vaEnGeneral(tb: { group?: "general"; generalFor?: UserRole[] }, role: UserRole | null | undefined): boolean {
  return tb.group === "general" || (!!role && (tb.generalFor ?? []).includes(role));
}

// ---- Navigation tabs ------------------------------------------------------
// `roles` = who sees the tab by default. `cap` = the capability that also
// unlocks it, so an admin can grant one person access without changing role.
// `group: "general"` folds the tab into the "General" dropdown instead of
// giving it its own slot — these are the reference/back-office screens, kept
// out of the way of the day-to-day work tabs.
// `generalFor` = lo mismo, pero solo para esos roles (D-347): el Panel va en «General» para admin y en la barra para
// el gerente, que no tiene tantas pestañas y lo abre a diario.
export const TABS: { id: string; label: string; label_es: string; href: string; roles?: UserRole[]; cap?: Capability; group?: "general"; generalFor?: UserRole[] }[] = [
  // Warehouse works entirely inside its own queue — it doesn't get the
  // general Orders board, dashboard, accounts, or the driver view.
  // Driver doesn't get the Orders board either — they work entirely from
  // their own Driver view, which has its own "+ New order" button.
  { id: "board",     label: "📋 Orders",    label_es: "📋 Órdenes",   href: "/", roles: ["admin", "manager", "sales", "logistics", "accounting"] },
  { id: "dashboard", label: "📊 Dashboard", label_es: "📊 Panel",     href: "/dashboard", roles: ["manager", "admin"], cap: "dashboard", generalFor: ["admin"] },
  { id: "accounts",  label: "🏢 Accounts",  label_es: "🏢 Cuentas",    href: "/accounts", roles: ["admin", "manager"], group: "general" },
  // «Ruta de hoy» (D-467), antes «Mapa»: las rutas del día de cada chofer, de solo lectura. El dueño, 2026-10-04: «este
  // mapa lo quiero en el map view que ya esta y que todos los puedan ver y se lo cambias de map a today's route». Por eso
  // la tienen TODOS los roles de entregas —también oficina, almacén y chofer, que no la tenían—. El `id` y la ruta `/map`
  // no cambian: los enlaces guardados y las pruebas de la barra siguen valiendo.
  // D-494: fuera para el chofer (tiene «Mi ruta») y para admin y logística (tienen el Gestor de Rutas, que es lo mismo con
  // acciones). El dueño, 2026-10-07: «de driver elimina today's route» · «si admin y logistic manager ya tienen el gestor de
  // ruta entonces quye no les paartezca ruta de hoy».
  { id: "map",       label: "🌐 Today's route", label_es: "🌐 Ruta de hoy", href: "/map", roles: ["manager", "sales", "accounting", "warehouse"] },
  { id: "market",    label: "🏪 Market",    label_es: "🏪 Mercado",    href: "/market", roles: ["admin"], group: "general" },
  { id: "warehouse", label: "📦 Warehouse orders", label_es: "📦 Órdenes de almacén",    href: "/warehouse", roles: ["warehouse", "admin"], cap: "fulfill", generalFor: ["admin"] },
  // (El dueño, 22 nov: la barra del admin se partía en dos filas con el botón de más → para admin, «Órdenes de almacén»
  // va dentro de «General»; almacén la sigue viendo en su barra, como «Órdenes».)
  // D-1125: la pantalla nueva de almacén (Llegadas): qué chofer pasa por la tienda, qué deja y qué se lleva, según la
  // ruta publicada. El dueño: «warehouse ahora es órdenes y el botón de Warehouse es lo que estamos creando».
  { id: "wh-arrivals", label: "🏭 Warehouse", label_es: "🏭 Almacén", href: "/warehouse/arrivals", roles: ["warehouse", "admin"], cap: "fulfill" },
  { id: "driver",    label: "🚚 Driver",    label_es: "🚚 Chofer",     href: "/driver", roles: ["driver", "admin"], cap: "deliver" },
  // The driver's read-only view of the route logistics planned: the day in
  // sequence, grouped into the same truckloads, with the next stop up front.
  // Driver-only by default — NOT "admin" too, unlike most tabs. Admin's own
  // role capabilities already include "deliver" (so the /my-route page
  // itself still opens for an admin who navigates there directly), but that
  // alone shouldn't surface a chofer-specific tab in an office admin's own
  // bar — same principle the comment on visibleTabs below already states for
  // warehouse and the Driver tab. Reachable by anyone else only via an
  // explicit extra "deliver" grant (UserDialog), same as Driver itself.
  { id: "myroute",   label: "🧭 My route",  label_es: "🧭 Mi ruta",    href: "/my-route", roles: ["driver"], cap: "deliver" },
  // «Paradas» (2026-11-19): la tercera pestaña del chofer, con «Mi ruta» y «Órdenes». Es la bitácora de su día: su turno,
  // sus paradas, sus recibos y los totales. Solo el chofer, sin `cap`: un permiso suelto no le abre la bitácora a otro rol.
  { id: "paradas",   label: "⏸ Stops",      label_es: "⏸ Paradas",     href: "/stops", roles: ["driver"] },
  // «Inspección pre-viaje» (D-518). El dueño, 2026-10-11: «AGREGA UN NUEVO VIEW QUE SE LLAMARA PRE TRIP INSPECTION
  // CHECKLIST…». El chofer llena la suya; logística y el admin ven las del día de todos (`revisaLasDelEquipo`). Con
  // `deliver` también se abre: quien reparte con ese permiso suelto maneja un camión igual.
  // Solo chofer y admin (D-521). El dueño, 2026-10-11: «INSPECCION SOLO ES PARA ADMIN Y DRIVERS VEDAD?» · «si asi». Sin
  // `cap`: el permiso suelto de repartir ya no la abre.
  { id: "inspection", label: "✅ Pre-trip inspection", label_es: "✅ Inspección pre-viaje", href: "/inspection", roles: ["driver", "admin"] },
  // Logistics works entirely inside its own route-planning queue, same as
  // Warehouse/Driver — it doesn't get the general Orders board or dashboard.
  { id: "routes",    label: "🧭 Routes Manager", label_es: "🧭 Gestor de Rutas", href: "/routes", roles: ["logistics", "admin"], cap: "route_plan" },
  { id: "data",      label: "🗂 Data",      label_es: "🗂 Datos",      href: "/data", roles: ["admin"], cap: "settings", group: "general" },
  { id: "audit",     label: "🧾 Audit",     label_es: "🧾 Auditoría",  href: "/audit", roles: ["admin", "manager"], group: "general" },
  // Settings is reached from the account view (click your name → Open settings)
  // rather than a nav tab. Users is reached through the hub (/home) now, not
  // a tab here at all — see D-056 and HUB_TOOLS below.
  // Personal work summary — not shown to sales/manager (redundant with their
  // Orders default view) or warehouse (outside its restricted nav).
  // «Calendario de choferes» (2026-12-01): el dueño, «EL CALENDARIO LO ARMA ADMIN ONLY». Quién trabaja cada día, días
  // cerrados y el tope de cada chofer; de ahí sale el cupo que ve ventas al elegir la fecha (migración 362).
  { id: "calendar",  label: "🗓 Driver calendar", label_es: "🗓 Calendario de choferes", href: "/calendar", roles: ["admin"], group: "general" },
  // «KPIs de choferes» (2026-12-02): el dueño, «finish the drivers KPIs». Por chofer y rango: días, entregas, millas, a
  // tiempo, paradas, minutos por parada, POD, fallidas, incidentes; su día a día en tarjeta. Admin y logística.
  { id: "driver-kpis", label: "🚚 Driver KPIs", label_es: "🚚 KPIs de choferes", href: "/driver-kpis", roles: ["admin", "logistics"], group: "general" },
  // «Mis metas» (rama kpi-metas, 2026-12-05): el dueño quiere que cada quien compita contra sí mismo. Chofer y almacén ven
  // su tarjeta; admin, logística y gerente, además, la tabla del equipo (el informe semanal). Va en el menú del nombre.
  { id: "goals", label: "🎯 My goals", label_es: "🎯 Mis metas", href: "/goals", roles: ["driver", "warehouse", "admin", "logistics", "manager"], group: "general" },
  // «Driver Derby» (2026-12-21): la gerencia, «I want the drivers to see their KPIs similar to this». El mismo puntaje de
  // «KPIs de choferes», como carrera. Lo ven los choferes entre ellos (contrasta con «Mis metas», tú contra ti). En el menú
  // del nombre; admin y logística, además, desde «KPIs de choferes».
  { id: "derby", label: "🏁 Driver Derby", label_es: "🏁 Derby de choferes", href: "/derby", roles: ["driver", "admin", "logistics"], group: "general" },
  { id: "summary",   label: "📈 Summary",   label_es: "📈 Resumen",    href: "/summary", roles: ["admin"], group: "general" },
  // After-the-fact view of where a truck actually went. Dispatch-side only —
  // it is a review tool, not something a driver needs mid-route.
  { id: "track",     label: "🛣 Track",     label_es: "🛣 Recorrido",  href: "/track", roles: ["admin", "manager", "logistics"], group: "general" },
  // Account is reached by clicking your own name/avatar in the top bar (see
  // TopBar) rather than a nav tab.
];

/**
 * ¿Le corresponde a esta persona la pestaña `id`? (D-240)
 *
 * **Es la misma pregunta que decide si la pestaña se pinta**, y ese es el punto: cada
 * pantalla tenía su propia lista de quién NO entra, escrita a mano, y `TABS` tenía la de
 * quién SÍ. Dos listas en dos ficheros y nadie las comparaba nunca.
 *
 * Así fue como `accounting` acabó en medio: `accounts/page.tsx` bloqueaba a
 * `sales|driver|warehouse` —una lista de negados— y `TABS` daba la pestaña a
 * `admin|manager` —una de permitidos—. `accounting` no estaba en ninguna de las dos, así
 * que no veía la pestaña **y** la página lo dejaba pasar por URL. Nada filtra rutas por
 * rol (ni el middleware ni el layout de `(app)`), así que la página es la puerta.
 *
 * La capacidad cuenta igual que en la barra: un admin puede conceder `settings` o
 * `route_plan` a una persona concreta, y entonces la pestaña se le pinta. Si se le pinta,
 * la página tiene que abrirse — lo contrario es ofrecer una puerta y cerrarla en la cara.
 */
export function canOpenTab(id: string, u: CapUser | null | undefined): boolean {
  if (!u) return false;
  const tb = TABS.find((t) => t.id === id);
  if (!tb) return false;
  // Rol adjunto (D-NEXT): la pestaña de ese rol se abre como si fuera el suyo, también para oficina.
  if (tb.roles && tb.roles.some((r) => tieneRol(u, r))) return true;
  // Oficina, por ahora, solo con las pestañas de su rol (D-480): un permiso suelto no le abre otra.
  if (tb.roles && !tb.roles.includes(u.role) && ROLES_CON_PESTANAS_FIJAS.includes(u.role)) return false;
  return !tb.roles || tb.roles.includes(u.role) || (tb.cap ? extraCaps(u).includes(tb.cap) : false);
}

/**
 * La pestaña a la que pertenece una ruta, o `null` si la ruta no es una pestaña.
 *
 * Mismo emparejamiento que usa la barra para saber cuál está activa: la ruta exacta o una
 * sub-ruta, nunca un prefijo de otra («/accounts» no puede encender «/account»).
 */
export function tabForPath(pathname: string): (typeof TABS)[number] | null {
  const limpia = pathname.replace(/\/+$/, "") || "/";
  return (
    TABS.find((tb) => (tb.href === "/" ? limpia === "/" : limpia === tb.href || limpia.startsWith(tb.href + "/"))) ??
    null
  );
}

/**
 * Pestañas cuya PÁGINA se abre a propósito para más gente que su pestaña.
 *
 * Solo `myroute`, y no es un olvido: `TABS` lo dice desde antes de esta rama (arriba, en su
 * comentario) — la pestaña es solo del chofer, pero «the /my-route page itself still opens
 * for an admin who navigates there directly». Cerrarla es otra decisión y no la de aquí.
 */
export const TAB_GATE_EXEMPT: string[] = ["myroute"];

/**
 * Roles cuya barra de Entregas es SOLO la de su rol en `TABS`: un permiso suelto (`permissions`) no les abre otra
 * pestaña, ni la exención de arriba les abre «Mi ruta» (D-480).
 *
 * El dueño (2026-10-06): «when in office just to oredr and today route office for now». Por rol, oficina ya tenía solo
 * Órdenes y Ruta de hoy desde D-467; lo que le daba más eran los permisos sueltos que un admin concedió a personas
 * concretas. Medido en producción ese día: 3 de las 9 personas de oficina tenían alguno que abre pestaña —`fulfill`
 * (Almacén) en tres, `deliver` (Chofer, Mi ruta) en una, `settings` (Datos) y `dashboard` (Panel) en otra—.
 *
 * **Solo cierra pantallas.** Los permisos siguen en su perfil y siguen valiendo para lo demás (`hasCap`: los botones
 * de la ficha, lo que deja la base). Quitar la palabra de esta lista devuelve lo de antes sin tocar ningún perfil, que
 * es lo que «for now» pide.
 */
export const ROLES_CON_PESTANAS_FIJAS: UserRole[] = ["accounting"];

// ---- Role metadata --------------------------------------------------------
export const ROLE_INFO: Record<UserRole, { label: string; label_es: string; color: string; desc: string; desc_es: string }> = {
  admin:     { label: "Admin",          label_es: "Administrador",     color: "var(--red)",    desc: "Full access + manage users",               desc_es: "Acceso total + gestión de usuarios" },
  manager:   { label: "Office Manager", label_es: "Gerente de Oficina", color: "var(--purple)", desc: "Approves & rejects submitted orders",      desc_es: "Aprueba y rechaza órdenes enviadas" },
  sales:     { label: "Salesperson",    label_es: "Vendedor",          color: "var(--accent)", desc: "Creates orders and submits for approval",  desc_es: "Crea órdenes y las envía a aprobación" },
  warehouse: { label: "Warehouse",      label_es: "Almacén",           color: "var(--teal)",   desc: "Prepares approved orders",                 desc_es: "Prepara las órdenes aprobadas" },
  driver:    { label: "Driver",         label_es: "Chofer",            color: "var(--amber)",  desc: "Delivers orders and can log new ones",     desc_es: "Entrega órdenes y puede registrar nuevas" },
  logistics: { label: "Logistics Manager", label_es: "Gerente de Logística", color: "var(--green)", desc: "Assigns and optimizes driver routes",  desc_es: "Asigna y optimiza las rutas de los choferes" },
  // Se ve como «Office / Oficina» (D-279): el dueño lo renombró. La CLAVE sigue siendo `accounting`
  // en la base, los tipos y las reglas; solo cambia lo que se lee. `manager` sigue siendo «Office Manager».
  accounting: { label: "Office",         label_es: "Oficina",           color: "var(--ink-soft)", desc: "Creates, edits and approves orders", desc_es: "Crea, edita y aprueba órdenes" },
};

export function roleLabel(role: UserRole, lang: Lang): string {
  return lang === "es" ? ROLE_INFO[role].label_es : ROLE_INFO[role].label;
}

// ---- La pastilla de una persona (D-252) ----------------------------------
// El título es una CAPA sobre el rol, no un reemplazo: sin título la pastilla
// dice exactamente lo que decía antes, la etiqueta del rol en el idioma
// activo y su color. Por eso nadie hay que migrar.
//
// Un solo texto, sin traducir: lo escribe el dueño y sale igual en los dos
// idiomas. La frase de debajo (`desc`/`desc_es`) sigue saliendo del rol,
// porque describe lo que la persona PUEDE hacer, y eso lo sigue decidiendo
// el rol, no cómo la llamemos.

/** Los colores que puede llevar un título, por token de la paleta. Son los
 * mismos siete que ya usa ROLE_INFO — nada de color libre: este valor acaba
 * dentro de un `style` inline, y la base rechaza cualquier otro (104). */
export const TITLE_COLORS = ["--red", "--purple", "--accent", "--teal", "--amber", "--green", "--ink-soft"] as const;
export type TitleColor = (typeof TITLE_COLORS)[number];

/** Cómo se llama cada color en el selector. El token (`--purple`) es lo que se
 * guarda; esto es solo para que la lista se pueda leer. */
export const TITLE_COLOR_NAMES: Record<TitleColor, { en: string; es: string }> = {
  "--red":      { en: "Red",    es: "Rojo" },
  "--purple":   { en: "Purple", es: "Morado" },
  "--accent":   { en: "Blue",   es: "Azul" },
  "--teal":     { en: "Teal",   es: "Verde azulado" },
  "--amber":    { en: "Amber",  es: "Ámbar" },
  "--green":    { en: "Green",  es: "Verde" },
  "--ink-soft": { en: "Grey",   es: "Gris" },
};

/** Tope de largo del título, en la base y en el campo. La pastilla es
 * estrecha y no se puede ensanchar sin mover la cabecera del diálogo. */
export const TITLE_MAX = 40;

export function isTitleColor(v: unknown): v is TitleColor {
  return typeof v === "string" && (TITLE_COLORS as readonly string[]).includes(v);
}

/** Qué dice y de qué color es la pastilla de UNA persona concreta.
 *
 * Único sitio donde vive esta regla: los tres lugares que pintan la insignia
 * de una persona la llaman (`UserDialog`, la lista de Usuarios del hub y Mi
 * cuenta). El conmutador «ver como» de `TopBar` NO la usa, y es a propósito:
 * allí el rol no describe a nadie, es el selector de qué vista estás
 * previsualizando, y tiene que seguir diciendo el rol de verdad.
 *
 * El color solo manda cuando hay título. Un color guardado sin texto no
 * pinta nada: sin título la pastilla es la de antes, entera.
 */
export function personBadge(
  p: { role: UserRole; title?: string | null; title_color?: string | null },
  lang: Lang,
): { text: string; color: string } {
  const title = (p.title ?? "").trim();
  if (!title) return { text: roleLabel(p.role, lang), color: ROLE_INFO[p.role].color };
  return {
    text: title.slice(0, TITLE_MAX),
    color: isTitleColor(p.title_color) ? `var(${p.title_color})` : ROLE_INFO[p.role].color,
  };
}

/** The landing page a role works from — where the admin "view as" switcher
 * jumps to so the preview lands on that role's actual view. */
export function roleHome(role: UserRole): string {
  switch (role) {
    case "warehouse": return "/warehouse";
    // «Mi ruta» (D-523). El dueño, 2026-10-11: «my route in driver view should be default».
    case "driver": return "/my-route";
    case "logistics": return "/routes";
    default: return "/"; // admin / manager / sales work from the Orders board
  }
}

/**
 * A dónde se lleva a quien abre una pantalla que no es para su rol (D-520): a su pantalla de inicio (`roleHome`), en vez
 * de dejarle «No disponible para su rol». Lo destapó la vista móvil (D-278/D-501): abre en el marco la pantalla de fuera
 * —«/», Órdenes— y entrando como un chofer el marco enseñaba ese aviso en vez de su app.
 *
 * `null` —y entonces se queda el aviso— cuando no hay a dónde ir: sin sesión todavía, si su inicio es justo la pantalla
 * donde está (no se le manda en círculo) o si su inicio tampoco se le abriría (no se le manda de un «no» a otro).
 */
export function inicioSiNoPuede(pathname: string, u: CapUser | null | undefined): string | null {
  if (!u) return null;
  const destino = roleHome(u.role);
  const aqui = pathname.replace(/\/+$/, "") || "/";
  if (destino === aqui) return null;
  const tab = tabForPath(destino);
  return tab && canOpenTab(tab.id, u) ? destino : null;
}

/** Where someone lands after login. Almost always the same as `roleHome` —
 * the one exception is a person with access to 2+ modules (deliveries plus
 * something else, e.g. recruiting), who gets the module selector instead.
 *
 * A driver ALWAYS goes straight to «Mi ruta» (`/my-route`, D-523; before, `/driver`), full stop — never the
 * selector, regardless of what `module_access` says. Driving is their whole
 * job; nothing about a module grant should ever put a choice in front of
 * them that isn't on their route. (See D-050/D-051.)
 */
/**
 * ¿Tiene esta persona algo que hacer en el hub si llega a él a propósito? (D-173)
 *
 * Es la pregunta de D-056 —distinta de "dónde aterrizas", que la contesta `landingRoute`—
 * con el candado del chofer **puesto otra vez**. D-051 lo tenía: `/home` mandaba a
 * `landingRoute(me)` y a un chofer eso lo echaba a `/driver` sin mirar nada más. D-056
 * cambió la puerta de `/home` por esta pregunta y, al hacerlo, **el chofer dejó de estar
 * excluido**: con dos módulos habría visto el hub tecleando la URL. `ModuleSwitcher` sí
 * conservó la excepción, así que había dos versiones de la misma regla y una estaba mal.
 *
 * Ahora las dos pantallas preguntan aquí. El chofer va primero y es incondicional, por la
 * misma razón que en `landingRoute`: su app es su ruta, y nada de lo que se le conceda
 * cambia eso.
 */
export function canReachHub(me: { role: UserRole; module_access?: string[] | null }): boolean {
  if (me.role === "driver") return false;
  return accessibleModules(me.module_access).length > 1 || HUB_TOOLS.some((t) => t.visible(me));
}

export function landingRoute(me: { role: UserRole; module_access?: string[] | null }): string {
  // 2026-11-25 (el dueño: «when employees login always que lands en el hub main menu»): después de entrar, TODOS caen
  // en el hub (`/home`), con uno o con varios módulos y sea cual sea el rol —el chofer incluido—. El hub enseña las
  // apps que la persona tiene (`HomeSelector`, con la ruta de su rol para Entregas). Sin ningún módulo no hay nada que
  // enseñar: `/no-access`. Quien llegó a una página concreta vuelve a ella por `next` (auth-redirect.ts); esto solo
  // decide el destino por defecto.
  const granted = normalizeModules(me.module_access);
  if (granted.length > 0) return "/home";
  return "/no-access";
}

export const ROLE_ORDER: UserRole[] = ["admin", "manager", "accounting", "logistics", "sales", "warehouse", "driver"];

// ---- Modules (D-050/D-053) --------------------------------------------------
// The container app's own modules besides deliveries itself. "deliveries" is
// implicit for everyone (see landingRoute above) and never appears in
// module_access — this list is only the OTHER modules an identity can be
// granted. Shared by HomeSelector (which module cards to offer) and
// UserDialog (which module toggles an admin can grant) so both read the same
// emoji/label/description — a third module only needs an entry here.
export interface ModuleInfo { key: string; href: string; emoji: string; label_en: string; label_es: string; desc_en: string; desc_es: string }
// Recruiting's own role tiers (admin|manager|recruiter — see
// src/lib/recruiting/constants.ts ROLE_INFO), relabeled here bilingually.
// Recruiting's copy is English-only; UserDialog is bilingual throughout, so
// this mirrors it rather than importing it half-translated.
export const RECRUITING_ROLE_LABELS: Record<string, { en: string; es: string }> = {
  admin: { en: "Admin", es: "Administrador" },
  manager: { en: "Office Manager", es: "Gerente de Oficina" },
  recruiter: { en: "Recruiter", es: "Reclutador" },
  // D-600 (183): gerente de tienda; su tienda es `profiles.store`, la misma de Entregas.
  store_manager: { en: "Store Manager", es: "Gerente de tienda" },
};

// Timetracker's own role tiers (admin|employee — see supabase/migrations/
// 058_timetracker_access.sql). Same bilingual-relabel treatment as
// RECRUITING_ROLE_LABELS above, for the same reason (D-064).
// Clock-in's own tiers (employee|manager|owner — see supabase/migrations/
// 071_clockin_access.sql). Same bilingual-relabel treatment as the two below.
export const CLOCKIN_ROLE_LABELS: Record<string, { en: string; es: string }> = {
  owner: { en: "Owner", es: "Dueño" },
  manager: { en: "Manager", es: "Gerente" },
  employee: { en: "Employee", es: "Empleado" },
};

// Tres niveles desde D-127. El intermedio no existía y por eso el acotado por tienda nunca
// llegaba a aplicarse: `clockin.profiles` solo emitía owner o employee.
export const TIMETRACKER_ROLE_LABELS: Record<string, { en: string; es: string }> = {
  admin: { en: "Admin — everything", es: "Administrador — todo" },
  manager: { en: "Store manager — their stores", es: "Gerente de tienda — sus tiendas" },
  employee: { en: "Employee — only themselves", es: "Empleado — solo lo suyo" },
};

export const MODULES: ModuleInfo[] = [
  {
    key: "recruiting",
    href: "/recruiting",
    emoji: "🧑‍💼",
    // El módulo se llama RR. HH. desde D-145; la clave sigue siendo "recruiting" a
    // propósito: es la columna `module_access` de todo el mundo y el prefijo de todas
    // las rutas. Renombrar la clave sería una migración de datos por un cambio de
    // rótulo. Reclutamiento pasa a ser una pestaña dentro, no el módulo entero.
    label_en: "HR Management",
    label_es: "Gestión de RR. HH.",
    desc_en: "Employees, files and hiring",
    desc_es: "Empleados, expedientes y contratación",
  },
  // Fichaje NO tiene tarjeta propia (D-111). La tuvo mientras fue una app aparte; desde
  // la fusión es la otra mitad de Time Tracker, y dibujar dos tarjetas para una sola app
  // hacía elegir entre dos puertas de la misma casa. Se entra por Time Tracker.
  {
    key: "erp",
    href: "/erp/catalog",
    emoji: "🧱",
    // «Inventory» desde D-622 (2026-10-21; el dueño: «quiero que se cambie de ERP a inventory, el name»). La clave
    // `erp` y la ruta /erp se quedan: son el módulo en `module_access`, `has_erp_access()` y cien enlaces.
    label_en: "Inventory",
    label_es: "Inventario",
    desc_en: "Catalog, purchasing and inventory",
    desc_es: "Catálogo, compras e inventario",
  },
  {
    key: "timetracker",
    href: "/timetracker",
    emoji: "⏱️",
    label_en: "Time Tracker",
    label_es: "Control de Horas",
    desc_en: "Time tracking and payroll",
    desc_es: "Registro de horas y nómina",
  },
  {
    // RTG PROMOS (migración 140). La tarjeta se llama así, en las dos lenguas, porque es como lo
    // nombró el dueño; la clave es "promos", que es la palabra que ya acepta `module_access` en la
    // base desde la 140 — cambiarla sería una migración de datos por un rótulo.
    key: "promos",
    href: "/promos",
    emoji: "🏷️",
    label_en: "RTG PROMOS",
    label_es: "RTG PROMOS",
    desc_en: "Promo rounds: approve or reject by store",
    desc_es: "Rondas de promoción: aprobar o rechazar por tienda",
  },
  {
    // El Estimador (T-0408, migración 148): el «Quote Builder» del documento del dueño. La clave es
    // "estimator", la palabra que la 148 añade a `profiles_module_access_known`.
    key: "estimator",
    href: "/estimator",
    emoji: "🧮",
    // D-448: se llama «Quote Builder» en los dos idiomas (el dueño, 2026-09-29: «change estimator to quote builder»). La
    // clave y la ruta siguen siendo "estimator": son las que guardan los permisos.
    label_en: "Quote Builder",
    label_es: "Quote Builder",
    desc_en: "Customer quote summaries to print",
    desc_es: "Resúmenes de cotización para el cliente",
  },
  {
    // Encuestas (migración 155): los resultados de la encuesta del sitio público de clientes. La clave es
    // "surveys", la palabra que la 155 añade a `profiles_module_access_known`. NO es la encuesta de la página de
    // seguimiento (D-418, `delivery_surveys`), que se ve en el Panel de Entregas.
    key: "surveys",
    href: "/surveys",
    emoji: "📋",
    label_en: "QR Codes",
    label_es: "QR Codes",
    desc_en: "Customer survey results and business cards",
    desc_es: "Resultados de la encuesta de clientes y tarjetas de presentación",
  },
  {
    // Leads (migración 162): el banco de leads de permisos de obra (TDLR) repartido por tienda, y el pool personal
    // de cada vendedor. La clave es "leads", la palabra que la 162 añade a `profiles_module_access_known`.
    key: "leads",
    href: "/leads",
    emoji: "🎯",
    label_en: "Leads",
    label_es: "Leads",
    desc_en: "Permit leads by store, with their stage and notes",
    desc_es: "Leads de permisos por tienda, con su etapa y sus notas",
  },
  {
    // Clientes (migración 180): la lista maestra de clientes del Excel del dueño, en `erp.customers`, con el tema
    // del ERP. La clave es "customers", la palabra que la 180 añade a `profiles_module_access_known`.
    key: "customers",
    href: "/customers",
    emoji: "🏢",
    label_en: "Customers",
    label_es: "Clientes",
    desc_en: "The customer master list, by store",
    desc_es: "La lista maestra de clientes, por tienda",
  },
  {
    // Operaciones de almacén (D-883, migración 247): la bitácora del piso del almacén (la vieja Tile Ops del jefe,
    // rehecha). La clave es "warehouse_ops", la palabra que la 247 añade a `profiles_module_access_known`.
    key: "warehouse_ops",
    href: "/operaciones",
    emoji: "🦺",
    label_en: "Warehouse Ops",
    label_es: "Operaciones de almacén",
    desc_en: "Floor reports, safety and scrap",
    desc_es: "Reportes del piso, seguridad y merma",
  },
  {
    // App Draft (2026-11-19): el banco de pruebas donde el dueño enseña al gerente prototipos con datos inventados
    // antes de decidir si se construyen de verdad. Solo admins de partida; al gerente se le concede con la casilla.
    key: "app_draft",
    href: "/app-draft",
    emoji: "🧪",
    label_en: "App Draft",
    label_es: "App Draft",
    desc_en: "Prototypes with sample data, to decide what to build",
    desc_es: "Prototipos con datos de ejemplo, para decidir qué construir",
  },
];

// "Deliveries" is kept out of MODULES because HomeSelector and the app switcher need to draw it as the
// always-first card/entry, so it's exported here rather than redeclared in each (D-054).
//
// CORRECCIÓN (D-299): este comentario decía que Entregas «es implícita para todo el mundo y nunca está
// en `module_access`». **Ya no es verdad desde la 083**, que la concede como cualquier otro módulo — lo
// dice `accessibleModules` justo debajo, y la base igual (`has_deliveries_access()`: admin, o
// 'deliveries' en `module_access`). Se corrige aquí en vez de borrarlo porque sostuvo una premisa
// equivocada en una revisión: quien lo lea tiene que ver que cambió.
export const DELIVERIES_CARD: ModuleInfo = {
  key: "deliveries",
  href: "/",
  emoji: "📦",
  label_en: "Deliveries",
  label_es: "Entregas",
  desc_en: "Orders, routes and drivers",
  desc_es: "Órdenes, rutas y choferes",
};

/**
 * ¿Esta persona puede entrar en Entregas? **El espejo de `has_deliveries_access()` (083)**: admin
 * siempre, y el resto solo con 'deliveries' concedido en `module_access`. Preguntarlo en un sitio evita
 * que la app ofrezca lo que la base va a devolver vacío — por ejemplo, acreditarle una orden a alguien
 * que no puede abrirla (D-299).
 */
export function tieneAccesoAEntregas(u: { role: UserRole; module_access?: string[] | null }): boolean {
  return u.role === "admin" || normalizeModules(u.module_access).includes(DELIVERIES_CARD.key);
}

/** The modules a given `module_access` grants, deliveries prepended. The
 * single place that answers "what can this person switch to" — HomeSelector
 * and ModuleSwitcher both call this instead of each filtering MODULES on
 * their own, so a third module only ever needs an entry in MODULES above. */
export function accessibleModules(moduleAccess: string[] | null | undefined): ModuleInfo[] {
  // Deliveries se antepone SOLO si se otorgó. Antes iba siempre, porque era implícita
  // para todo el mundo (D-054); desde 083 se concede como cualquier otro módulo, y
  // dibujar su tarjeta a alguien que no la tiene sería ofrecerle una pantalla que la
  // base le va a devolver vacía.
  const granted = normalizeModules(moduleAccess);
  const own = MODULES.filter((m) => granted.includes(m.key));
  return granted.includes(DELIVERIES_CARD.key) ? [DELIVERIES_CARD, ...own] : own;
}

/**
 * 'clockin' en module_access cuenta como 'timetracker'.
 *
 * Fichaje dejó de ser un módulo propio (D-111), pero la palabra sigue escrita en las filas
 * de quien la tenía. Sin esta traducción, alguien cuyo único módulo fuera 'clockin' se
 * quedaría sin ninguna tarjeta y aterrizaría en /no-access — echado de una app a la que sí
 * tiene derecho, por un cambio de nombre. La migración 088 limpia las filas; esto cubre a
 * quien la lea antes, y a cualquier fila vieja que reaparezca.
 */
export function normalizeModules(moduleAccess: string[] | null | undefined): string[] {
  const granted = moduleAccess ?? [];
  if (!granted.includes("clockin")) return granted;
  const sin = granted.filter((m) => m !== "clockin");
  return sin.includes("timetracker") ? sin : [...sin, "timetracker"];
}

/**
 * Solo las palabras que la base acepta hoy. Hermana de `normalizeModules`, y deliberadamente
 * NO la misma función (D-217).
 *
 * `normalizeModules` se usa para LEER: traduce 'clockin' a 'timetracker' para que a quien tenga
 * la palabra vieja se le siga dibujando la tarjeta a la que tiene derecho. Esto se usa para
 * ESCRIBIR, y ahí la traducción sería un error de dos maneras:
 *
 *   1. Concedería un módulo que nadie pidió. Marcar «Entregas» en el diálogo de permisos no
 *      puede, de paso, dar Time Tracker.
 *   2. Reventaría igual. `profiles_timetracker_access_needs_role` (058:32-33) exige tramo para tener
 *      'timetracker', y la persona con 'clockin' a secas no lo tiene: se cambiaría un
 *      constraint incumplido (`profiles_module_access_known`) por otro.
 *
 * Filtrar, en cambio, es lo único que no decide nada por nadie: se guarda el módulo que el
 * administrador acaba de tocar y se deja caer la palabra que la app dejó de leer en D-111.
 */
export function knownModules(moduleAccess: string[] | null | undefined): string[] {
  return (moduleAccess ?? []).filter((m): m is ModuleAccessKey => MODULE_ACCESS.some((c) => c.key === m));
}

// ---- Hub tools (D-056) ------------------------------------------------------
// Sibling of MODULES, but a different kind of thing: a module is something a
// person is GRANTED (module_access, opt-in per person); a hub tool is
// something that comes with a ROLE — nobody "grants" you Users, you have it
// because you're a deliveries admin. That's why this is a predicate
// (`visible`) instead of a membership list. Both HomeSelector (which cards to
// draw) and ModuleSwitcher (whether the "back to hub" button has anything to
// go back FOR) read from this same list — a second shared tool moving here
// tomorrow is one entry, not a change to either of those files.
export interface HubTool {
  key: string; href: string; emoji: string;
  label_en: string; label_es: string; desc_en: string; desc_es: string;
  /**
   * `suplantando` (D-306): si quien mira está dentro de la sesión de otra persona (D-243). Lo lee
   * el lobby de la cookie de retorno, en el servidor y una sola vez; `role` solo no basta, porque
   * dentro de una impersonación la sesión ES la del suplantado y su rol es el que se lee. Las
   * herramientas que no lo miran no cambian: es opcional a propósito.
   * `chat`: si la persona tiene iFloor Chat (`chat_mi_acceso` en la base). Sin el dato, no lo tiene.
   */
  visible: (me: { role: UserRole; suplantando?: boolean; chat?: boolean }) => boolean;
}

/** Lo que solo hace el admin de verdad: rol admin en la sesión, y no dentro de otra identidad. */
export const soloAdminReal = (me: { role: UserRole; suplantando?: boolean }): boolean =>
  me.role === "admin" && me.suplantando !== true;

export const HUB_TOOLS: HubTool[] = [
  {
    // iFloor Chat: solo a quien ya lo tiene encendido (la lista del ensayo, o todos), nunca por el rol. Lo decide la base.
    key: "chat",
    href: RUTA_DEL_CHAT,
    emoji: "🗨️",
    label_en: NOMBRE_DEL_CHAT,
    label_es: NOMBRE_DEL_CHAT,
    desc_en: "Channels and direct messages with the team",
    desc_es: "Canales y mensajes directos con el equipo",
    visible: (me) => me.chat === true && me.suplantando !== true,
  },
  {
    // Security (D-811): dispositivos registrados, quién entra desde dónde, y el interruptor de la regla. Solo el admin,
    // como «Usuarios · permisos»; la base dice lo mismo (229: solo `security_is_admin()` lee y edita).
    key: "security",
    href: "/security",
    emoji: "🔐",
    label_en: "Central Hub Monitoring",
    label_es: "Central Hub Monitoring",
    desc_en: "Registered devices, who signs in from where, and the device rule",
    desc_es: "Dispositivos registrados, quién entra desde dónde, y la regla por dispositivo",
    // Del admin REAL: dentro de «entrar como» no se enseña, como las demás herramientas de seguridad.
    visible: (me) => soloAdminReal(me),
  },
  {
    // Fallas de la app (2026-11-25): dónde falla cada app, agrupado por huella. Solo el admin REAL, como Security.
    key: "fallas",
    href: "/home/fallas",
    emoji: "🧯",
    label_en: "App errors",
    label_es: "Fallas de la app",
    desc_en: "Where the apps fail, grouped by place, with the route, version and users affected",
    desc_es: "Dónde falla cada app, agrupado por lugar: ruta, versión y personas afectadas",
    visible: (me) => soloAdminReal(me),
  },
  {
    // RingCentral de los choferes (migración 329): las llamadas y grabaciones de las extensiones marcadas como choferes.
    // Solo el admin REAL (dentro de «entrar como» no se enseña, como las demás herramientas de seguridad).
    key: "ringcentral",
    href: "/ringcentral",
    emoji: "📞",
    label_en: "RingCentral",
    label_es: "RingCentral",
    desc_en: "Calls and recordings of the drivers' extensions",
    desc_es: "Llamadas y grabaciones de las extensiones de los choferes",
    visible: (me) => soloAdminReal(me),
  },
  {
    key: "users",
    // A los empleados de RRHH, no a la lista vieja de /home/users (D-739): desde D-720 la cuenta y los
    // permisos de cada persona se dan desde su expediente, y el dueño: «esta tab de usuario normal que
    // está en el hub ya no se va a utilizar». La página vieja sigue existiendo, pero nada la enlaza.
    href: "/recruiting/employees",
    emoji: "🛡",
    label_en: "Users · permissions",
    label_es: "Usuarios · permisos",
    desc_en: "Each employee's file in HR: hub account and permissions",
    desc_es: "El expediente de cada empleado en RRHH: cuenta del hub y permisos",
    visible: (me) => me.role === "admin",
  },
  // «Usuarios y Permisos» (D-936) quedó EN STANDBY por petición del dueño (9 nov): la vista está mal ubicada aquí, en
  // Entregas. La página sigue existiendo en /settings/usuarios-permisos pero NADA la enlaza (como la lista vieja de
  // /home/users). Cuando el tab de Seguridad quede limpio (D-940), se decide cómo meter ahí lo de «qué ve cada usuario».
  {
    key: "directory",
    href: "/home/directory",
    emoji: "📇",
    label_en: "Company phone book",
    label_es: "Directorio de la compañía",
    desc_en: "Find anyone by store and department",
    desc_es: "Encuentra a cualquiera por tienda y departamento",
    // La primera herramienta del hub que ve TODO EL MUNDO, y por eso cambia algo más que
    // esta lista: `canReachHub` es «más de un módulo **o** alguna herramienta visible», así
    // que con esto el hub deja de ser un callejón sin salida para quien solo tiene un
    // módulo — ahora hay algo suyo allí. El candado del chofer (D-173) sigue delante y no
    // se toca: su app es su ruta, y esa regla es incondicional a propósito.
    visible: () => true,
  },
  {
    key: "tutorials",
    href: "/home/tutorials",
    emoji: "🎬",
    label_en: "Tutorials",
    label_es: "Tutoriales",
    desc_en: "How-to videos for every app",
    desc_es: "Videos de cómo usar cada app",
    // Para todos, como el directorio. Vivían en la «Cuenta» de Entregas y son de todas las apps, así
    // que su sitio es el hub (D-268). Gestionarlos es solo del admin, y eso lo decide la página y la
    // base, no esta lista. El chofer, que no entra al lobby (D-173), llega desde su «Cuenta».
    visible: () => true,
  },
  {
    key: "my-help",
    href: "/home/ayuda",
    emoji: "💬",
    label_en: "My help requests",
    label_es: "Mis solicitudes de ayuda",
    desc_en: "What you asked for help with, and the replies",
    desc_es: "Lo que has pedido por el botón de ayuda, y las respuestas",
    // Para todos: cada quien ve las suyas, y eso lo decide la RLS (120 y 126), no esta lista (D-311).
    // Menos el admin (D-NEXT, Roberto 2026-12-05: «Remove this one, I'll just filter my name when i go to Help
    // Requests»): el admin ya tiene «Help requests», con todas, y allí filtra su nombre. La página sigue en su ruta.
    visible: (me) => me.role !== "admin",
  },
  {
    key: "help-requests",
    href: "/home/solicitudes-de-ayuda",
    emoji: "🆘",
    label_en: "Help requests",
    label_es: "Solicitudes de ayuda",
    desc_en: "Everything people asked for help with",
    desc_es: "Todo lo que la gente ha pedido por el botón de ayuda",
    // Solo el admin, como Usuarios. La puerta de verdad son las dos de siempre: el `layout` del
    // servidor y la RLS de la 120, que además deja a cada persona ver las suyas por la API aunque
    // esta herramienta no le salga aquí.
    visible: (me) => me.role === "admin",
  },
  // Las dos siguientes vivían en la barra de Entregas y son del hub (D-306). El dueño: «la vista
  // móvil y el switch usuario, pásalos al hub, porque eso es general del hub… no solo delivery
  // app». Solo para el admin REAL: un admin suplantando a alguien no las ve, porque tiene la sesión
  // de esa persona y lo que hace cuenta como hecho por ella.
  {
    key: "vista-movil",
    href: "/home/vista-movil",
    emoji: "📱",
    label_en: "Mobile view",
    label_es: "Vista móvil",
    desc_en: "See any app as it looks on a phone",
    desc_es: "Ver cualquier app como se ve en un teléfono",
    visible: soloAdminReal,
  },
  {
    key: "switch-user",
    href: "/home/switch-user",
    emoji: "⇄",
    label_en: "Switch user",
    label_es: "Cambiar de usuario",
    desc_en: "Sign in as someone on the team to see what they see",
    desc_es: "Entrar como alguien del equipo para ver lo que ve",
    visible: soloAdminReal,
  },
];

/**
 * 2026-11-11 (el dueño): «Vista móvil» y «Cambiar de usuario» ya viven en el menú del botón «?» de ayuda; en el inicio
 * (y en el mapa) sobraban. Siguen siendo herramientas (su ruta, su puerta y el menú «?» no cambian): solo salen del
 * lanzador del hub.
 */
export const HERRAMIENTAS_SOLO_EN_AYUDA: ReadonlySet<string> = new Set(["vista-movil", "switch-user"]);

/** Las herramientas que se pintan en el inicio del hub (y en el mapa): las visibles, menos las que viven en el «?». */
export function herramientasDelLanzador<T extends { key: string }>(tools: readonly T[]): T[] {
  return tools.filter((t) => !HERRAMIENTAS_SOLO_EN_AYUDA.has(t.key));
}

// ---- Apps que se instalan --------------------------------------------------
//
// El hub las ofrece para descargar (D-167). Hasta ahora el APK de los choferes se repartía
// por WhatsApp y a mano, y la app de escritorio no tenía dónde vivir: quien la quería tenía
// que pedirla. Una app que hay que pedir es una app que la mitad de la gente no tiene.
//
// **Ninguna trae el sitio dentro**: las tres cargan la web en vivo. Por eso esto no se
// actualiza casi nunca — un despliegue llega solo a todo el mundo, y solo hace falta un
// instalador nuevo si cambia la cáscara en sí (icono, permisos, la ventana).
//
// La de Time Tracker es la excepción en una cosa: **se actualiza sola** (electron-updater
// contra su propio repositorio). Las otras dos no, y no es un olvido — auto-actualizar
// exige un servidor de publicación y firma, y es mucho aparato para una ventana que apenas
// cambia. La de Time Tracker ya lo tenía montado de antes.
//
// `who` no es decoración: la de Android pide **GPS permanente** y la de escritorio no. Decir
// para quién es cada una evita que alguien de oficina instale la del chofer y conceda un
// permiso de ubicación de todo el día que no necesita. Se enseñan las dos a todo el mundo
// —esconder una obliga a preguntar por ella, que es el problema que esto viene a resolver—
// pero cada una dice a quién le toca.
export interface InstallableApp {
  key: string;
  emoji: string;
  name: string;
  platform_en: string; platform_es: string;
  desc_en: string; desc_es: string;
  who_en: string; who_es: string;
  /** Tamaño aproximado, en texto. Se dice ANTES de pulsar: 78 MB con datos del móvil no es
   *  lo mismo que 3 MB, y descubrirlo a medias es peor que saberlo antes. */
  size: string;
  url: string;
  /** Lo que Windows enseña la primera vez, para que nadie lo tome por un virus. */
  warn_en?: string; warn_es?: string;
}

export const INSTALLABLE_APPS: InstallableApp[] = [
  {
    key: "hub-desktop",
    emoji: "🖥",
    name: "RTG Hub",
    platform_en: "Windows", platform_es: "Windows",
    desc_en: "The hub in its own window, without a browser.",
    desc_es: "El hub en su propia ventana, sin navegador.",
    who_en: "Office, sales, warehouse and managers",
    who_es: "Oficina, ventas, almacén y gerentes",
    size: "78 MB",
    // Va por /api/download, que pregunta cuál es la última y redirige (D-168). El fichero
    // está en GitHub Releases y no en el almacenamiento de Supabase porque allí el plan
    // gratuito corta en 50 MB y esto pesa 78; el repositorio es público, así que la descarga
    // funciona sin credenciales.
    url: "/api/download/hub",
    warn_en: "Windows will say \u201cWindows protected your PC\u201d the first time \u2014 press More info \u2192 Run anyway. It is not a virus; the installer just isn\u2019t signed with a paid certificate.",
    warn_es: "La primera vez Windows dir\u00e1 \u201cWindows protegi\u00f3 su PC\u201d \u2014 pulse M\u00e1s informaci\u00f3n \u2192 Ejecutar de todas formas. No es un virus: el instalador no est\u00e1 firmado con un certificado de pago.",
  },
  {
    key: "timetracker-desktop",
    emoji: "⏱",
    name: "Time Tracker",
    platform_en: "Windows", platform_es: "Windows",
    desc_en: "Track project time with screenshots and activity — what the web page cannot do.",
    desc_es: "Cronometrar proyectos con capturas y actividad — lo que la web no puede hacer.",
    who_en: "Whoever is paid by tracked time (remote)",
    who_es: "Quien cobra por tiempo cronometrado (remoto)",
    size: "78 MB",
    // Su propio repositorio, que publica ahí desde antes de todo esto. El nombre del
    // fichero lleva la versión dentro, así que el enlace NO puede ser fijo: /api/download
    // pregunta cuál es la última. Ver la 168.
    url: "/api/download/timetracker",
    warn_en: "Takes a screenshot every ~10 minutes and measures keyboard and mouse activity, only while the timer is running. It updates itself.",
    warn_es: "Toma una captura cada ~10 minutos y mide la actividad de teclado y ratón, solo mientras el cronómetro corre. Se actualiza sola.",
  },
  {
    key: "deliveries-android",
    emoji: "📱",
    name: "RTG Hub",
    platform_en: "Android", platform_es: "Android",
    desc_en: "Deliveries on the phone, with background GPS while on the clock.",
    desc_es: "Deliveries en el teléfono, con GPS en segundo plano mientras se está fichado.",
    who_en: "Drivers",
    who_es: "Choferes",
    size: "3.4 MB",
    url: APK_DOWNLOAD_URL,
    warn_en: "Asks for always-on location. It only reports between clocking in and clocking out.",
    warn_es: "Pide ubicación permanente. Solo reporta entre marcar entrada y marcar salida.",
  },
];

// ---- Delivery time window presets ------------------------------------------
// Same "HHMM-HHMM" string format the rest of the app already parses
// (scheduling conflicts, driver routing) — only the picker is a fixed list
// now instead of free text.
export interface WindowPreset { key: string; en: string; es: string; value: string }
export const DELIVERY_WINDOW_PRESETS: WindowPreset[] = [
  // D-1015 (Roberto, 12 nov): «Todo el día» es la PRIMERA opción.
  { key: "all_day",       en: "All Day (8:30-5:30)",         es: "Todo el día (8:30-5:30)", value: "0830-1730" },
  { key: "saturday",      en: "Saturday all day (8:30-3:30)", es: "Sábado todo el día (8:30-3:30)", value: "0830-1530" },
  { key: "early_morning", en: "Early Morning (8:30-10)", es: "Madrugada (8:30-10)", value: "0830-1000" },
  { key: "morning",       en: "Morning (8:30-12)",       es: "Mañana (8:30-12)",   value: "0830-1200" },
  { key: "afternoon",     en: "Afternoon (12-5:30)",      es: "Tarde (12-5:30)",    value: "1200-1730" },
];

// Saturday's shorter all-day window (8:30–3:30), used in every location and
// auto-selected when a delivery date lands on a Saturday.
export const SATURDAY_WINDOW = "0830-1530";
export const WEEKDAY_ALL_DAY_WINDOW = "0830-1730";

// ---- Per-role default Orders-table columns ---------------------------------
// Falls back to OrdersTable's own DEFAULT_COLUMNS for any role not listed
// here. Sales gets no driver column on the main view.
//
// NINGUNO lleva «Factura #» (`invoice`): la columna fija `#` ya enseña el número de factura —y, si falta, el de la
// orden— para todos los roles (`OrdersTable`, `byInvoice`), así que salía dos veces en la misma fila. Sigue en el
// selector para quien la quiera, y quien ya la eligió la conserva: esto son solo los DEFECTOS.
export const ROLE_DEFAULT_COLUMNS: Partial<Record<UserRole, string[]>> = {
  // Ventas ve a dónde va la orden sin abrirla (D-337). La columna ya existía para todos; faltaba en su juego de partida.
  // Desde D-347 todos parten del mismo juego, el de la captura del dueño; lo que sigue son sus excepciones.
  sales: ["po", "type", "account", "stage", "store", "date", "pallets", "driver", "address", "windows"],
  // Drivers work off the customer invoice, never the internal SO # — and `#` already shows it.
  // El chofer no necesita la columna con su propio nombre.
  driver: ["po", "type", "account", "stage", "store", "date", "pallets", "address", "windows"],
  // Warehouse works off the customer invoice too (Invoice # instead of SO #).
  // Y ve el costo (D-148): es quien tiene que darse cuenta de que una orden va a salir
  // sin cobrarse, y no lo puede ver en una columna que no está.
  warehouse: ["po", "type", "account", "stage", "store", "date", "pallets", "fee", "driver", "address", "windows"],
};

/** Drivers come from the Users list — anyone with the "driver" role. They're
 * people, so they're managed in Users (one source of truth), not Settings. */
export function driverNames(users: { full_name: string; role: UserRole; left_at?: string | null }[]): string[] {
  return users
    .filter((u) => u.role === "driver" && !estaDadoDeBaja(u.left_at)) // D-707: el de baja no se ofrece
    .map((u) => u.full_name)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

// ---- "What I can do" — per-role capability list -------------------------
// Shown on each user's Account page. These are the defaults; an admin can
// edit / add to them in Settings, which stores overrides in
// settings.role_permissions. Bilingual until customized (custom entries are
// free text, shown verbatim in both languages).
export const DEFAULT_PERMISSIONS: Record<UserRole, { en: string; es: string }[]> = {
  admin: [
    { en: "Everything", es: "Todo" },
    { en: "Manage users", es: "Gestionar usuarios" },
    { en: "Settings", es: "Ajustes" },
    { en: "Override any status", es: "Cambiar cualquier estado" },
  ],
  manager: [
    { en: "Create orders", es: "Crear órdenes" },
    { en: "Approve orders", es: "Aprobar órdenes" },
    { en: "Reject with a reason", es: "Rechazar con motivo" },
    { en: "See every order", es: "Ver todas las órdenes" },
    { en: "Dashboard", es: "Panel" },
  ],
  sales: [
    { en: "Create orders", es: "Crear órdenes" },
    { en: "Submit for approval", es: "Enviar a aprobación" },
    { en: "Resubmit rejected", es: "Reenviar rechazadas" },
    { en: "Send tracking links", es: "Enviar enlaces de seguimiento" },
  ],
  warehouse: [
    { en: "Fulfill approved orders", es: "Preparar órdenes aprobadas" },
    { en: "Set prepared status", es: "Marcar preparación" },
    { en: "Confirm pallets", es: "Confirmar pallets" },
    { en: "Mark ready", es: "Marcar listo" },
  ],
  driver: [
    { en: "Pick up & deliver", es: "Recoger y entregar" },
    { en: "Capture signatures", es: "Capturar firmas" },
    { en: "Navigate to stops", es: "Navegar a las paradas" },
    { en: "See only their assigned deliveries", es: "Ver solo sus entregas asignadas" },
  ],
  logistics: [
    { en: "Assign orders to drivers", es: "Asignar órdenes a choferes" },
    { en: "Optimize a driver's route", es: "Optimizar la ruta de un chofer" },
    { en: "View the dispatch map", es: "Ver el mapa de despacho" },
  ],
  accounting: [
    { en: "Create orders", es: "Crear órdenes" },
    { en: "Approve orders", es: "Aprobar órdenes" },
    { en: "Reject with a reason", es: "Rechazar con motivo" },
    { en: "See every order", es: "Ver todas las órdenes" },
  ],
};

/** The default capability list for a role, in the given language. */
export const defaultPermissions = (role: UserRole, lang: Lang): string[] =>
  (DEFAULT_PERMISSIONS[role] ?? []).map((p) => (lang === "es" ? p.es : p.en));

/** Every distinct capability across all roles (deduped), for the "add" picker. */
export const allDefaultPermissions = (lang: Lang): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const role of ROLE_ORDER) {
    for (const s of defaultPermissions(role, lang)) {
      if (!seen.has(s)) { seen.add(s); out.push(s); }
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
};

/** The capability list to display: admin overrides win, else the defaults. */
export function permissionsFor(
  role: UserRole,
  lang: Lang,
  overrides?: Partial<Record<UserRole, string[]>> | null,
): string[] {
  const custom = overrides?.[role];
  return custom && custom.length ? custom : defaultPermissions(role, lang);
}

// ---- Capabilities ---------------------------------------------------------
// What someone is allowed to DO. Each role grants a default set; an admin can
// additionally grant capabilities to an INDIVIDUAL user (Profile.permissions),
// e.g. a salesperson who is also allowed to approve. Grants only ever add —
// they never take away what the role already allows.
// "users" was retired here (D-056): it never granted real access — the
// Users screen has always required role==='admin' outright, so toggling this
// on a non-admin only showed them a tab that led to "Admins only." With
// Users moved to the hub (no longer a tab at all, see TABS above), keeping a
// checkbox that never did anything would be actively misleading.
export type Capability = "create" | "approve" | "fulfill" | "deliver" | "dashboard" | "settings" | "route_plan" | "history" | typeof CAP_TODAS_LAS_TIENDAS | typeof PERMISO_SOLICITUDES_CLIENTE_INVENTARIO | typeof CAP_APRUEBA_SUS_ORDENES;

export const CAPABILITIES: { key: Capability; en: string; es: string; desc_en: string; desc_es: string }[] = [
  { key: "create",    en: "Create orders",    es: "Crear órdenes",       desc_en: "Log new orders and submit them for approval", desc_es: "Registrar órdenes y enviarlas a aprobación" },
  { key: "approve",   en: "Approve orders",   es: "Aprobar órdenes",     desc_en: "Approve or reject pending orders",            desc_es: "Aprobar o rechazar órdenes pendientes" },
  { key: "fulfill",   en: "Fulfill orders",   es: "Preparar órdenes",    desc_en: "Warehouse queue: prepare and mark ready",     desc_es: "Cola de almacén: preparar y marcar listo" },
  { key: "deliver",   en: "Deliver orders",   es: "Entregar órdenes",    desc_en: "Pick up, deliver and capture signatures",     desc_es: "Recoger, entregar y capturar firmas" },
  { key: "dashboard", en: "View dashboard",   es: "Ver panel",           desc_en: "KPIs and reports of their store(s); admin and logistics see all", desc_es: "KPIs y reportes de su(s) tienda(s); admin y logística ven todas" },
  { key: "settings",  en: "Change settings",  es: "Cambiar ajustes",     desc_en: "Edit workspace settings and pick-lists",      desc_es: "Editar ajustes y listas del espacio" },
  { key: "route_plan", en: "Plan routes",     es: "Planificar rutas",    desc_en: "Assign orders to drivers and optimize their route", desc_es: "Asignar órdenes a choferes y optimizar su ruta" },
  // D-350: sin esto, la pantalla corta a «de ayer en adelante» (D-239). Con esto, todo el historial — de las tiendas que la 131 le deja ver.
  { key: "history",   en: "See all orders",   es: "Ver todas las órdenes", desc_en: "Every order of their store(s), not just recent days", desc_es: "Todas las órdenes de su(s) tienda(s), no solo las de estos días" },
  // D-559 («Operations Manager»): el gerente ve Órdenes, Panel y «Factura pendiente» de TODAS las tiendas, como admin y
  // logística. Solo se ofrece —y solo surte efecto— al manager (`todas-las-tiendas.ts`). Leer, no escribir: borrar o
  // deshacer en otra tienda sigue cerrado. Es la ventana de tiendas, no la de días: eso es `history`.
  // Matriz de avisos del dueño (2026-12-07, columna «Nick»): un permiso por persona, no un nombre fijo, para poder
  // pasárselo a otro. Solo decide quién recibe los avisos de solicitudes de cliente nuevas y de inventario nuevas
  // (migración 386); no abre ninguna pantalla.
  { key: PERMISO_SOLICITUDES_CLIENTE_INVENTARIO, en: "Gets customer & inventory requests", es: "Recibe solicitudes de clientes e inventario", desc_en: "Gets a notice (bell + phone) for every new customer / customer-change request and every new inventory request. Does not open any screen by itself.", desc_es: "Recibe un aviso (campana + teléfono) por cada solicitud nueva de cliente o de cambio de cliente y por cada solicitud nueva de inventario. No abre ninguna pantalla por sí solo." },
  // D-NEXT (2026-12-08): el dueño, «There was a rule that Santa and Pablo need office approval for deliveries. Everto doesn't
  // need that». Un vendedor con esto tiene SUS órdenes aprobadas solas aunque su tienda no apruebe sola (McAllen). Los
  // motivos que obligan a oficina igual (cuenta marcada, hora/cupo, Intertienda sin PO) siguen mandando. Solo ventas;
  // la base lo comprueba igual (migración 388, `aprueba_sus_ordenes()`).
  { key: CAP_APRUEBA_SUS_ORDENES, en: "Own orders approve themselves", es: "Sus órdenes se aprueban solas", desc_en: "Their own orders go straight to Approved even if their store needs office approval. Flagged accounts, cut-off time / morning quota and Intertienda without PO still go to the office. Sales only.", desc_es: "Sus propias órdenes pasan directo a Aprobada aunque su tienda pida aprobación de oficina. Las cuentas marcadas, la hora de corte / cupo de la mañana y la Intertienda sin PO siguen yendo a oficina. Solo ventas." },
  { key: CAP_TODAS_LAS_TIENDAS, en: "See all stores", es: "Ver todas las tiendas", desc_en: "Orders, Dashboard and Pending invoice of every store, like admin and logistics — not only their own. Managers only. Does not let them delete or undo in other stores.", desc_es: "Órdenes, Panel y Factura pendiente de todas las tiendas, como admin y logística — no solo la suya. Solo para managers. No deja borrar ni deshacer en otras tiendas." },
];

/**
 * The capabilities each role gets automatically.
 *
 * **`history` volvió a ser de dos roles, y eso revierte D-356.** D-356 se la dio a los siete el
 * 2026-09-21 para que nadie perdiera órdenes por la ventana; el dueño lo cambió el 2026-09-23:
 * *«ayer, hoy, futuro y atrasadas»* — que es exactamente la ventana de D-239 (`withinRetention`:
 * suelo y **sin techo**), no la de «Reciente». Con esa ventana lo de delante no se pierde: el
 * orquestador midió en producción que **el 40% de las órdenes (76 de 192) están programadas a 2 días
 * o más vista, y 21 a más de una semana**, y todas siguen saliendo porque no hay techo. Lo que se
 * corta es el pasado ya cerrado, que era el bulto.
 *
 * Fuera de la ventana quedan solo `admin` y `logistics` (`HISTORY_EXEMPT_ROLES` en `utils.ts`), y el
 * chofer **entra** en ella: lo preguntamos y el dueño lo confirmó.
 *
 * La capacidad **no se borra**, solo deja de venir de serie: un admin puede seguir marcándosela a una
 * persona concreta desde Usuarios, porque los permisos individuales solo suman. Quien de verdad
 * necesite el historial lo tiene a un clic, en vez de tenerlo todo el mundo sin pedirlo.
 */
export const ROLE_CAPS: Record<UserRole, Capability[]> = {
  // `all_stores` (D-559): admin y logística ya ven todas las tiendas por su rol; aquí se dice, para que el diálogo la
  // enseñe fija («del rol») en vez de ofrecer una casilla que no cambia nada.
  admin:     ["create", "approve", "fulfill", "deliver", "dashboard", "settings", "route_plan", "history", CAP_TODAS_LAS_TIENDAS],
  manager:   ["create", "approve", "dashboard"],
  sales:     ["create"],
  warehouse: ["fulfill", "deliver"],
  // Drivers do NOT create orders — orders must be programmed by sales/office and
  // dispatched by the logistics manager. A driver only delivers what's assigned.
  driver:    ["deliver"],
  logistics: ["route_plan", "approve", "history", CAP_TODAS_LAS_TIENDAS],
  // Office (the `accounting` key, D-279): creates and approves like the Office Manager, without the
  // dashboard. It used to be approve-only (D-044, replaced in part), and the database refused even that:
  // until 118 the guard had no branch for this role at all.
  accounting: ["create", "approve"],
};

// ---- Module access descriptors (D-057) -------------------------------------
// The permissions-dialog counterpart to MODULES/HUB_TOOLS above (same idea —
// N modules described data-first instead of N hand-written UI blocks — but a
// different shape: those two are about NAVIGATION cards, this is about which
// PROFILE COLUMN a block edits). Declared here, after ROLE_ORDER/
// RECRUITING_ROLE_LABELS/CAPABILITIES/ROLE_CAPS, because it references all
// four — module-eval order matters for a top-level const, unlike a function.
//
// `roleColumn`/`accessColumn` are executable documentation, not just a
// comment: UserDialog.tsx's own test (module-access.test.ts) asserts no two
// entries share a roleColumn, so two modules ever aiming at the same
// database column fails a build, not just a code review — the exact class
// of confusion (role vs recruiting_role) that produced two of D-052's three
// bugs.
// A closed union, not `string` — deliberately less generic than MODULES/
// HUB_TOOLS. UserDialog's write-dispatch switches on this exhaustively (a
// missing case fails `tsc`, not a UPDATE against the wrong column at
// runtime), which only works against a closed set of literals. Adding a
// module costs one line here plus its MODULE_ACCESS entry — a small,
// deliberate price for a compiler-checked guarantee on the sensitive half
// (writes), while the rendering half stays fully data-driven.
export type ModuleAccessKey = "deliveries" | "recruiting" | "timetracker" | "erp" | "promos" | "estimator" | "surveys" | "leads" | "customers" | "warehouse_ops" | "app_draft";

export interface ModuleAccessConfig {
  key: ModuleAccessKey;
  label_en: string; label_es: string;
  /** Deliveries only. Not a checkbox — see D-057's "always-on" note: role is
   * NOT NULL, there is no "no module" state anywhere in the schema. */
  alwaysOn: boolean;
  /** Absent for a module with no role tier of its own. The ERP is the case:
   * its only distinction is admin/manager (cost visibility, rtg-erp decision
   * #29) and those are values `role` already carries — a second column would
   * be a duplicate of the same fact, free to drift. Access is the checkbox
   * alone. The uniqueness rule this field encodes still holds: no two modules
   * may aim at the same column, and absent is not the same as "role". */
  roleColumn?: "recruiting_role" | "timetracker_role" | "role" | "erp_role" | "warehouse_ops_role";
  /**
   * El valor que el selector enseña cuando la columna está vacía, según el rol del hub (D-908, Warehouse Ops: sin
   * nivel escrito manda el rol del hub, y la base aplica esa misma regla). Ausente = el último de `roleKeys`.
   */
  roleDefault?: (hubRole: UserRole) => string;
  /** Si devuelve algo, ese rol del hub tiene el nivel FIJO (el admin del hub es admin de la app): el selector se
   *  enseña con ese valor y apagado, en vez de dejar elegir algo que la base no le aplicaría. */
  roleFixedFor?: (hubRole: UserRole) => string | undefined;
  /** Una línea bajo el selector que dice qué abre el valor elegido. */
  roleDescription?: (key: string, lang: Lang) => string;
  /**
   * Dónde se edita ese rol, cuando NO es dentro del bloque del módulo (D-230).
   *
   * Solo Entregas: su rol es `profiles.role`, que es **NOT NULL, nunca se borra** —quitar el
   * módulo no lo toca (D-100)— y decide cosas de toda la app: `canReachHub`, las herramientas
   * del hub, el encuadre de Usuarios. Los otros tres roles sí son de módulo: nacen y mueren con
   * el acceso. Un rol que sobrevive al módulo no puede editarse solo cuando el módulo está
   * concedido, que es lo que pasaba: seis perfiles con el rol a la vista y sin forma de
   * cambiarlo.
   *
   * Se declara en el dato y no con un `if (m.key === "deliveries")` en el render: así el día que
   * otro módulo necesite lo mismo se declara, y mientras tanto nadie tiene que acordarse de que
   * Entregas es especial al tocar ese `return`.
   *
   * Y el `roleColumn` se **conserva**: es la columna donde vive ese rol, sigue siendo cierto, y
   * es lo que mantiene `role` reclamada en la prueba de «dos módulos no apuntan a la misma
   * columna». Quitarlo no rompería esa prueba — la dejaría ciega justo en la columna del lío
   * `role`/`recruiting_role` de D-052.
   */
  roleEditedIn?: "identity";
  roleKeys: readonly string[];
  roleLabel: (key: string, lang: Lang) => string;
  /** Present only for an opt-in module — deliveries has none, everyone
   * already has it. */
  accessColumn?: "module_access";
  /** Qué decir cuando el módulo no tiene escalafón propio. Sin esto, el diálogo
   *  enseñaba el texto del ERP —"el costo y el margen…"— también en fichaje, que no
   *  tiene ni costo ni margen: una explicación de otro módulo es peor que ninguna. */
  roleNote?: { en: string; es: string };
  /** Si está, el bloque entero del módulo solo se dibuja en Usuarios para quien tenga un rol que lo pase (Clientes, D-570). */
  offeredTo?: (role: UserRole) => boolean;
  /** Absent = this module has no fine-grained extra permissions (today:
   * recruiting). Present = the catalog to render, same shape CAPABILITIES
   * already uses. */
  capabilities?: { key: string; en: string; es: string; desc_en: string; desc_es: string }[];
  capabilitiesFromRole?: (roleKey: string) => string[];
  /**
   * De qué rol dependen los permisos finos de un módulo SIN rol propio. `"role"` = el rol de la app
   * (`profiles.role`), que se LEE pero no se reclama como `roleColumn` (lo edita Identidad y es de Entregas).
   * Ausente = el rol del propio módulo, como siempre.
   */
  capabilitiesRole?: "role";
  /**
   * A qué roles se les OFRECE cada permiso fino. Ausente = a todos. Un permiso que no se ofrece no se dibuja: una
   * casilla que no surte efecto para ese rol sería una mentira en pantalla (la base tampoco se lo respeta).
   */
  capabilityOffered?: (capKey: string, roleKey: string) => boolean;
}

export const MODULE_ACCESS: ModuleAccessConfig[] = [
  {
    // Ya no es implícita (D-100, migración 083). Lo era porque todo el mundo entraba
    // por aquí; con cuatro módulos y diez personas que solo fichan, dejó de ser cierto.
    // Ahora se otorga como los demás, y la base lo comprueba de verdad: sin ella,
    // has_deliveries_access() dice que no y las entregas ni se leen ni se escriben.
    //
    // `role` sigue siendo el rol de deliveries y sigue mandando sobre QUÉ ve dentro
    // quien entra — un chofer solo lo suyo. La casilla decide SI entra. Son dos cosas
    // distintas, y por eso el rol se sigue enseñando aunque la casilla esté apagada.
    key: "deliveries", label_en: "Deliveries", label_es: "Entregas",
    alwaysOn: false,
    roleColumn: "role",
    // El selector vive en «Identidad», no aquí. Ver `roleEditedIn` arriba: el comentario de este
    // mismo bloque ya decía «por eso el rol se sigue enseñando aunque la casilla esté apagada»,
    // y el render no lo cumplía — estaba dentro del `granted &&`.
    roleEditedIn: "identity",
    roleKeys: ROLE_ORDER,
    roleLabel: (key, lang) => roleLabel(key as UserRole, lang),
    accessColumn: "module_access",
    capabilities: CAPABILITIES,
    capabilitiesFromRole: (key) => ROLE_CAPS[key as UserRole] ?? [],
    // Todas se ofrecen a todos los roles, menos «Ver todas las tiendas» (D-559): al gerente (apagable) y a quien ya la
    // trae de su rol (admin, logística: fija). A ventas, oficina, almacén o chofer no se les dibuja: no les surtiría efecto.
    capabilityOffered: (cap, key) => cap === CAP_APRUEBA_SUS_ORDENES ? key === "sales"
      : cap !== CAP_TODAS_LAS_TIENDAS || seOfreceTodasLasTiendas(key) || (ROLE_CAPS[key as UserRole] ?? []).includes(CAP_TODAS_LAS_TIENDAS),
  },
  {
    key: "recruiting", label_en: "HR Management", label_es: "Gestión de RR. HH.",
    alwaysOn: false,
    roleColumn: "recruiting_role",
    roleKeys: Object.keys(RECRUITING_ROLE_LABELS),
    roleLabel: (key, lang) => (lang === "es" ? RECRUITING_ROLE_LABELS[key].es : RECRUITING_ROLE_LABELS[key].en),
    accessColumn: "module_access",
    // No capabilities — recruiting has no fine-grained extra-permissions
    // concept today (its only dial is the role tier). Nothing to render.
  },
  {
    // Incluye fichaje (D-111). Era un módulo aparte con su propia casilla; dos casillas
    // para una sola app dejaban conceder media — alguien con fichaje y sin Time Tracker
    // tenía las pantallas pero no la puerta.
    key: "timetracker", label_en: "Time Tracker", label_es: "Control de Horas",
    alwaysOn: false,
    roleColumn: "timetracker_role",
    roleKeys: Object.keys(TIMETRACKER_ROLE_LABELS),
    roleLabel: (key, lang) => (lang === "es" ? TIMETRACKER_ROLE_LABELS[key].es : TIMETRACKER_ROLE_LABELS[key].en),
    accessColumn: "module_access",
    // No capabilities yet — same as recruiting, only dial is the role tier.
  },
  {
    key: "erp", label_en: "Inventory", label_es: "Inventario",
    alwaysOn: false,
    // Su propio escalafón desde D-181. Antes NO tenía roleColumn: la visibilidad de costo se
    // decidía por `role` de Deliveries siendo admin/manager, así que un Gerente de Oficina de
    // Entregas heredaba el costo del ERP sin que nadie se lo diera. Ahora `erp_role` es una
    // columna propia (única, cumple la regla de D-057) y la base lee erp_role, no role.
    roleColumn: "erp_role",
    roleKeys: ["staff", "manager", "admin"],
    roleLabel: (key, lang) => {
      const L: Record<string, { en: string; es: string }> = {
        staff: { en: "Staff", es: "Personal" },
        manager: { en: "Manager", es: "Gerente" },
        admin: { en: "Admin", es: "Administrador" },
      };
      return (lang === "es" ? L[key]?.es : L[key]?.en) ?? key;
    },
    accessColumn: "module_access",
  },
  {
    key: "promos", label_en: "RTG PROMOS", label_es: "RTG PROMOS",
    alwaysOn: false,
    // SIN escalafón propio, y esto es una decisión, no un hueco. Quién aprueba una promoción lo
    // decide `profiles.role` siendo Gerente de Oficina (`manager`) u Oficina (`accounting`) —los dos
    // papeles que nombró el dueño— y esa columna es la de Entregas: la regla de D-057 prohíbe que
    // dos módulos apunten a la misma, así que `promos` no la reclama.
    //
    // ES LA MISMA FORMA QUE EL DEFECTO A-2d DEL ERP, y por eso se dice aquí en vez de dejarlo
    // implícito: allí «ve costo» viajaba pegado a «es Gerente de Oficina de Entregas» porque nadie
    // los había separado nunca. La diferencia es que aquí la costura YA ESTÁ CORTADA en la base:
    // `promo_is_decider()` y `promo_can_see_private()` son dos funciones distintas (migración 140),
    // así que el día que «aprobar» y «ver el costo» dejen de ir juntos no hay nada que desenredar,
    // solo un `promos_role` que crear.
    roleKeys: [],
    roleLabel: (key) => key,
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own: who approves is the Office Manager or Office of the store, from the Deliveries role above. The store's promo group is set in Data → Stores.",
      es: "Sin rol propio: aprueba el Gerente de Oficina o la Oficina de la tienda, según el rol de Entregas de arriba. El grupo de promociones de cada tienda se pone en Datos → Tiendas.",
    },
  },
  {
    key: "estimator", label_en: "Quote Builder", label_es: "Quote Builder",
    alwaysOn: false,
    // Sin escalafón propio, como promos. Quién edita una cotización lo decide la propia cotización
    // (su dueño, o quien tenga su aprobación; el admin todo — migración 148), no un rol. Quién la
    // VE sale de la tienda del perfil (`profiles.store`), que se pone arriba.
    roleKeys: [],
    roleLabel: (key) => key,
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own: each quote belongs to the rep who created it; others need that rep's approval to edit it. Reps see the quotes of their own store (set above).",
      es: "Sin rol propio: cada cotización es del vendedor que la creó; los demás necesitan su aprobación para editarla. Cada vendedor ve las de su tienda (se pone arriba).",
    },
  },
  {
    key: "surveys", label_en: "QR Codes", label_es: "QR Codes",
    alwaysOn: false,
    // Sin escalafón propio: quien tiene la casilla lo ve todo (respuestas y datos de contacto) y marca
    // «contactado»; el admin entra siempre (`has_surveys_access()`, migración 155). De partida es solo de admins.
    roleKeys: [],
    roleLabel: (key) => key,
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own. Shows customers' names, phones and emails: grant it only to whoever follows up. Admins always have it.",
      es: "Sin rol propio. Enseña nombre, teléfono y correo de los clientes: concédelo solo a quien les da seguimiento. Los admins lo tienen siempre.",
    },
  },
  {
    key: "leads", label_en: "Leads", label_es: "Leads",
    alwaysOn: false,
    // Sin escalafón propio: quien tiene la casilla ve y anota leads (328: nadie toma ni tiene un lead); el admin entra
    // siempre y es quien archiva e importa (`has_leads_access()` e `is_admin()`, migraciones 162 y 328).
    //
    // QUÉ TIENDAS ve cada uno (migración 163): el admin, todas; los demás, solo el banco de SU tienda y lo que
    // tienen a su nombre. La única excepción es un permiso por persona, «ver leads de otras tiendas», que vive en
    // `profiles.permissions` como los de Entregas y que SOLO se ofrece —y solo surte efecto en la base— al rol
    // `manager` de la app. Por eso este bloque lee `profiles.role` (`capabilitiesRole`) sin reclamarlo.
    roleKeys: [],
    roleLabel: (key, lang) => roleLabel(key as UserRole, lang),
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own. Each person sees the leads of their own store (set above), with the owner's name and phone of each job site (public TDLR records), and adds notes and stages to them. Admins always have it and see every store; a manager can be allowed to see the other stores below.",
      es: "Sin rol propio. Cada quien ve los leads de su tienda (se pone arriba), con nombre y teléfono del dueño de cada obra (registros públicos de TDLR), y anota su etapa y sus notas. Los admins lo tienen siempre y ven todas las tiendas; a un manager se le puede dejar ver las otras tiendas aquí abajo.",
    },
    capabilities: [
      {
        key: PERMISO_OTRAS_TIENDAS,
        en: "See leads of other stores", es: "Ver leads de otras tiendas",
        desc_en: "Sees and can add notes to leads from every store's GOV Pool, not only their own. Managers only.",
        desc_es: "Ve y puede anotar leads del GOV Pool de todas las tiendas, no solo de la suya. Solo para managers.",
      },
      {
        // D-770 (220): el STXP Pool (permisos municipales de una fuente privada) se concede por persona, a cualquier rol.
        key: PERMISO_POOL_PRIVADO,
        en: "See the STXP Pool", es: "Ver el STXP Pool",
        desc_en: "The STXP Pool (private-source municipal permits): their store's leads and, when those run out, the nearest store's. Admins always see it.",
        desc_es: "El STXP Pool (permisos municipales de fuente privada): los de su tienda y, cuando se acaban, los de la tienda más cercana. Los admins lo ven siempre.",
      },
    ],
    capabilitiesRole: "role",
    capabilitiesFromRole: (key) => (key === "admin" ? [PERMISO_OTRAS_TIENDAS, PERMISO_POOL_PRIVADO] : []),
    capabilityOffered: (cap, key) => key === "admin" || cap === PERMISO_POOL_PRIVADO || seOfreceOtrasTiendas(key),
  },
  {
    key: "customers", label_en: "Customers", label_es: "Clientes",
    alwaysOn: false,
    // Solo admins por ahora (D-570): a los demás ni se les ofrece la casilla.
    offeredTo: (role) => seOfreceClientes(role),
    // Sin escalafón propio: quien tiene la casilla lee la lista entera (todas las tiendas); escriben el admin y el
    // manager DEL HUB (`profiles.role`, no `erp_role`), porque el módulo se concede por casilla a gente sin nivel de
    // ERP (`erp.customers_can_write()`, migración 180). El admin entra siempre (`has_customers_access()`).
    roleKeys: [],
    roleLabel: (key) => key,
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own. Shows every store's customers with contact name, phone, email and credit terms: grant it only to whoever needs the list. Admins and managers can edit; everyone else reads. Admins always have it.",
      es: "Sin rol propio. Enseña los clientes de todas las tiendas con contacto, teléfono, correo y crédito: concédelo solo a quien necesite la lista. Admins y managers editan; los demás leen. Los admins lo tienen siempre.",
    },
  },
  {
    // App Draft: prototipos con datos inventados en el navegador; no lee ni escribe la base. Sin escalafón propio.
    // OJO: la base todavía no conoce la palabra (falta añadirla a `profiles_module_access_known` con una migración).
    key: "app_draft", label_en: "App Draft", label_es: "App Draft",
    alwaysOn: false,
    roleKeys: [],
    roleLabel: (key) => key,
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own. Prototypes with sample data only; nothing there touches real data. Admins always have it.",
      es: "Sin rol propio. Solo prototipos con datos de ejemplo; nada ahí toca datos reales. Los admins lo tienen siempre.",
    },
  },
  {
    key: "warehouse_ops", label_en: "Warehouse Ops", label_es: "Operaciones de almacén",
    alwaysOn: false,
    // D-883 (247): nació sin escalafón propio. D-908 (265): tiene NIVEL (`profiles.warehouse_ops_role`), que dice
    // qué secciones abre y si es admin dentro de la app (en todas las tiendas o solo en las suyas). Sin nivel escrito
    // manda el rol del hub: almacén = solo merma; los demás = todos los reportes. Con «todos los reportes», el manager
    // del hub ve los de su tienda (también RR. HH.) y el supervisor de almacén (permiso por persona) los que no son
    // de RR. HH. Lo decide la base: `public.warehouse_ops_can_see` (RLS) y el guardia de `warehouse_reports`.
    roleColumn: "warehouse_ops_role",
    roleKeys: NIVELES,
    // Recibe un nivel (el selector) o un rol del hub (la frase de los permisos finos, por `capabilitiesRole`).
    roleLabel: (key, lang) => (esNivel(key) ? INFO_DE_NIVEL[key][lang === "es" ? "es" : "en"] : roleLabel(key as UserRole, lang)),
    roleDefault: (hubRole) => nivelPorDefecto(hubRole),
    roleFixedFor: (hubRole) => (hubRole === "admin" ? "admin" : undefined),
    roleDescription: (key, lang) => (esNivel(key) ? INFO_DE_NIVEL[key][lang === "es" ? "desc_es" : "desc_en"] : ""),
    accessColumn: "module_access",
    roleNote: {
      en: "No role of its own. Everyone files reports and sees their own. Managers see their store's reports, including HR ones (insubordination, zone, positive), which also go to the employee's HR file. Admins always have it.",
      es: "Sin rol propio. Cada quien llena reportes y ve los suyos. Los managers ven los de su tienda, también los de RR. HH. (insubordinación, zona, positiva), que además van al expediente del empleado. Los admins lo tienen siempre.",
    },
    capabilities: [
      {
        key: PERMISO_SUPERVISOR_ALMACEN,
        en: "Warehouse supervisor", es: "Supervisor de almacén",
        desc_en: "Sees every report of their store except the HR ones. Only applies with the \"All reports\" level.",
        desc_es: "Ve todos los reportes de su tienda menos los de RR. HH. Solo cuenta con el nivel «Todos los reportes».",
      },
      {
        key: PERMISO_GERENTE_ALMACEN,
        en: "Warehouse Ops manager (acts as the store manager in Warehouse Ops)",
        es: "Gerente en Operaciones de Almacén (actúa como gerente de su tienda)",
        desc_en: "Does what the store manager does in Warehouse Ops, in their store only, with the \"All reports\" level. Does not change their role in other apps.",
        desc_es: "Hace lo que el gerente de la tienda en Operaciones de Almacén, solo en su tienda y con el nivel «Todos los reportes». No cambia su rol en las demás apps.",
      },
    ],
    capabilitiesRole: "role",
    capabilitiesFromRole: () => [],
    capabilityOffered: (_cap, key) => key !== "admin" && key !== "manager",
  },
];

/** Minimal shape needed to test a capability. */
export interface CapUser { role: UserRole; permissions?: string[] | null }

/** Does this user have the capability — via their role, or an admin grant? */
export function hasCap(u: CapUser | null | undefined, cap: Capability): boolean {
  if (!u) return false;
  if (ROLE_CAPS[u.role]?.includes(cap)) return true;
  // Rol adjunto (D-NEXT): lo que trae el segundo rol cuenta igual que lo del propio.
  if (rolesAdjuntos(u).some((r) => ROLE_CAPS[r]?.includes(cap))) return true;
  return !!u.permissions?.includes(cap);
}

/** Extra capabilities granted to this user beyond what their role already gives. */
export function extraCaps(u: CapUser): Capability[] {
  const base = ROLE_CAPS[u.role] ?? [];
  const sueltos = (u.permissions ?? []).filter((p): p is Capability => !base.includes(p as Capability) && !p.startsWith(PREFIJO_ROL_ADJUNTO));
  const delAdjunto = rolesAdjuntos(u).flatMap((r) => ROLE_CAPS[r] ?? []).filter((c) => !base.includes(c));
  return [...new Set([...sueltos, ...delAdjunto])];
}

/**
 * ROL ADJUNTO (D-NEXT, migración 389). El dueño, 2026-12-08: «sí a Carlos Fuentes desbloquéale y que tenga un rol
 * adjunto de warehouse para que pueda ver las rutas y que lo pueda ver desde su teléfono usando el app».
 *
 * Un segundo rol que la persona tiene ADEMÁS del suyo: ve las pestañas de los dos y hace lo de los dos. Vive en
 * `permissions` como `rol_adjunto:<rol>` (solo un admin cambia `permissions`), así que no hay columna nueva. En la base,
 * `tiene_rol_adjunto()` le abre los pasos de almacén en `guard_delivery_stage` y `security_gate` lo deja entrar por teléfono.
 *
 * Solo SUMA: los chequeos que restringen (`ordenes-visibles`, la tienda fija del almacén, «no eres chofer») siguen
 * mirando `role`, que no cambia.
 */
export const PREFIJO_ROL_ADJUNTO = "rol_adjunto:";
/** Los roles que se pueden adjuntar. Hoy solo almacén: es lo que se pidió y lo único que la base (389) sabe abrir. */
export const ROLES_ADJUNTABLES: UserRole[] = ["warehouse"];

export function rolesAdjuntos(u: CapUser | null | undefined): UserRole[] {
  if (!u) return [];
  return (u.permissions ?? [])
    .filter((p) => p.startsWith(PREFIJO_ROL_ADJUNTO))
    .map((p) => p.slice(PREFIJO_ROL_ADJUNTO.length) as UserRole)
    .filter((r) => ROLES_ADJUNTABLES.includes(r) && r !== u.role);
}

/** ¿Tiene esta persona el rol `r`, como propio o adjunto? Úsese solo en chequeos que DAN algo. */
export function tieneRol(u: CapUser | null | undefined, r: UserRole): boolean {
  return !!u && (u.role === r || rolesAdjuntos(u).includes(r));
}

/** Pone o quita el rol adjunto en una lista de permisos, sin tocar lo demás. */
export function conRolAdjunto(permissions: readonly string[] | null | undefined, r: UserRole, puesto: boolean): string[] {
  const sin = (permissions ?? []).filter((p) => p !== PREFIJO_ROL_ADJUNTO + r);
  return puesto ? [...sin, PREFIJO_ROL_ADJUNTO + r] : sin;
}

// ---- Permissions helpers --------------------------------------------------
export const canCreate = (u: CapUser) => hasCap(u, "create");
export const canApprove = (u: CapUser) => hasCap(u, "approve");
export const canFulfill = (u: CapUser) => hasCap(u, "fulfill");
export const canDeliver = (u: CapUser) => hasCap(u, "deliver");
export const canPlanRoutes = (u: CapUser) => hasCap(u, "route_plan");

// ---- Workflow transition guard -------------------------------------------
// The only legal stage moves. Enforced in BOTH data providers so an order can
// never reach the warehouse (fulfilling/ready/delivered) without first being
// approved by a manager — no matter how setStage is called.
const LEGAL_TRANSITIONS: Record<Stage, Stage[]> = {
  // `approved` desde `draft` —y desde `rejected`— es D-313: enviar un borrador decide la etapa con
  // la MISMA regla que crearlo (`etapaAlEnviar`), así que el salto tiene que existir aquí o los dos
  // proveedores lo rechazan antes de salir del navegador. Esta lista dice qué saltos hay; quién los
  // da lo siguen diciendo `etapaAlEnviar` y, detrás, el guard de la 127.
  // `pending_material` (392): al guardar una Customer Sales Order la factura entra ahí; sale sola a `approved` cuando
  // llegan sus SO (lo hace la base, `avanza_factura_por_material`, y el demo con `avanzaFacturasPorMaterial`), nunca a mano.
  draft:      ["pending", "approved", "canceled", "pending_material"],
  pending_material: ["canceled"],
  // Anular una orden viva es de gerente, office y admin — la etapa lo permite y `puedeAnular` dice
  // quién (D-291, 122). Antes solo se anulaba un borrador o una rechazada, así que el cliente que
  // llamaba para cancelar una orden ya aprobada no tenía camino.
  pending:    ["approved", "rejected", "canceled"],
  rejected:   ["pending", "approved", "canceled"],
  // `delivered` desde `approved`, `fulfilling` y `ready` es el «Marcar entregada ya» de office y el gerente
  // (D-361, 139). Faltaba desde D-361: la base lo dejaba y los DOS proveedores lo rechazaban antes de salir
  // («This order must be approved by a manager first.»), así que solo funcionaba desde `picked_up`. Medido en el
  // demo como gerente el 2026-09-25 (D-397). Quién lo da lo sigue diciendo `puedeEntregarYa`.
  // `picked_up` desde `approved` y `fulfilling` es «Recoger de todos modos» del chofer, con nota (D-527, migración 168).
  // Quién lo da lo dice `puedeRecogerSinListo` (recogida-del-chofer.ts), espejo del guard; sin la 168 la base lo rechaza
  // y el chofer lee «Aún no disponible… avisa a la oficina» (`mensajeDelGuard`), no un error de Postgres.
  // `rejected` desde `approved`/`fulfilling` (D-995, migración 295): almacén RECHAZA una orden que no puede preparar, con
  // motivo; vuelve a ventas como cualquier rechazada. Quién lo da lo dice `almacenRechaza`. Antes almacén la marcaba
  // «entregada» para quitarla de su lista (ayuda de Antonio Ruiz, 11 nov).
  approved:   ["fulfilling", "pending", "canceled", "delivered", "picked_up", "rejected"],   // pending = manager "unlock"
  // `approved` es el paso atrás de office/gerente (D-361, 139); quién lo da lo dice `puedeDeshacer`.
  fulfilling: ["ready", "approved", "canceled", "delivered", "picked_up", "rejected"],
  // `fulfilling` es la vuelta de almacén cuando marcó listo por error (D-287). La base ya la
  // permitía —la rama de warehouse del guard acepta ready → fulfilling— y era esta lista la que
  // no la tenía, así que el camino de vuelta no existía en la app.
  ready:      ["picked_up", "fulfilling", "canceled", "delivered"], // el chofer la recoge, o almacén la devuelve a preparar
  // D-676 (196): `picked_up` lleva "canceled": el chofer anula SU orden recogida (`puedeAnular`). Hasta aquí no la
  // llevaba porque solo anulaba el admin, que se salta esta lista entera en los dos proveedores.
  picked_up:  ["delivered", "ready", "canceled"],      // driver delivers (or reverts if not taken, or cancels his own)
  // D-361 (139): office y el gerente deshacen un paso, y una entregada vuelve a `picked_up`, que es de donde
  // salió. Quién puede lo dice `puedeDeshacer`; esta lista solo dice que el salto EXISTE.
  delivered:  ["picked_up"],
  canceled:   [],
};

/**
 * Almacén RECHAZA una orden que no puede preparar (D-995, migración 295): desde «Aprobada» o «Preparando», en una orden
 * de SUS tiendas, con motivo obligatorio. Vuelve a ventas como «Rechazada» (la misma que da quien aprueba), que la
 * corrige y la reenvía. Espejo de la rama de almacén de `guard_delivery_stage` (295).
 */
export function almacenRechaza(r: UserRole, stage: Stage, deMiTienda: boolean): boolean {
  return r === "warehouse" && deMiTienda && (stage === "approved" || stage === "fulfilling");
}

export function canTransition(from: Stage, to: Stage): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Desde qué etapas anula cada rol (D-291, migración 122). `LEGAL_TRANSITIONS` dice qué saltos existen;
 * esta dice quién los da, que es lo que decide qué botón se pinta.
 *
 * `suya`: la orden es de quien mira (`esSuyaParaAnular`, ordenes-visibles.ts). Para ventas, la creó o es su vendedor
 * (`esMia`, la misma dueñez que el guard mira con `created_by = auth.uid() or assigned_sales_rep = auth.uid()`): cuenta
 * hasta «Listo» (D-656, 191; D-663, 192). Para el chofer, la lleva asignada (`assigned_driver` = su nombre): cuenta en
 * `picked_up` (D-676, 196). Quien no la pasa se queda en lo de antes, que es lo que la base le deja seguro.
 *
 * **Es el espejo del guard de la 122**, y la prueba lo compara rama por rama contra el `.sql`: la app y
 * la base tienen que decir lo mismo, o alguien ve un botón que la base le va a rechazar — que es
 * exactamente lo que pasaba con logística, que veía «Cancelar» en la lista y no podía anular nada.
 */
export function puedeAnular(r: UserRole, stage: Stage, suya = false): boolean {
  // Una entrega hecha no se anula: se corrige con una re-entrega o una nota. Tampoco el admin — es lo
  // único que la 122 le quita, y a propósito: sacar del cómputo algo ya entregado es justo lo que no
  // queremos. Y una ya anulada no se vuelve a anular.
  if (stage === "delivered" || stage === "canceled") return false;
  if (r === "admin") return true;
  // Con la mercancía ya en el camión: el admin, y desde D-676 (196) el chofer, la SUYA (la que lleva asignada:
  // `esSuyaParaAnular`). Nadie más.
  if (stage === "picked_up") return r === "driver" && suya;
  if (ordersLikeOfficeManager(r)) return true;
  if (r === "sales" || r === "driver") {
    if (stage === "draft" || stage === "rejected") return true;
    // 392: Pending Material, solo SU orden (la creó o es su vendedor), como el guard.
    if (stage === "pending_material") return suya;
    // D-656 (191) y D-663 (192): el vendedor anula SU orden hasta «Listo». Desde `picked_up` (la carga ya va en el
    // camión) se lo pide al chofer o a la oficina.
    return r === "sales" && suya && (stage === "pending" || stage === "approved" || stage === "fulfilling" || stage === "ready");
  }
  return false;   // almacén y logística no anulan
}

/**
 * Junta 2026-12-16 (Robert): una orden marcada «Entregada» que en realidad el cliente recogerá en tienda se anula DIRECTO
 * («Cancelada — customer will pick up at store»), sin «Deshacer etapa» primero. Solo el admin: es quien hoy puede hacer los
 * dos pasos (deshacer a «Recogida» y anular desde ahí). La base no cambia (la 122 sigue sin dejar `delivered → canceled`):
 * la ficha encadena los mismos dos pasos (`OrderModal`), cada uno con su guard y su evento en el historial.
 * NO entra en `puedeAnular`: el anular en bloque y el «juntar» siguen sin tocar entregadas.
 */
export function puedeAnularEntregada(r: UserRole, stage: Stage): boolean {
  return r === "admin" && stage === "delivered";
}

/**
 * Roles whose orders the app handles like the Office Manager's (D-279): editable in any stage, the sales
 * fields open, a sales rep to credit on a customer order, created already approved, and a re-delivery can
 * be logged. `accounting` («Office») joined `manager` here when 118 gave it the same branches in the
 * database guard. The two have to move together: a role the app treats as office but the guard doesn't is
 * a button the database refuses (D-044).
 */
/**
 * Office y gerente **entregan de inmediato** y **deshacen un paso** (D-361, migración 139).
 *
 * El dueño: «quiero que office people puedan darle deliver a una orden de inmediato y revertir stages si fue un
 * error» — y sí, incluye al gerente. El caso real es el mostrador (el cliente se lleva el material) y el chofer que
 * entregó sin marcarlo; y, al revés, la etapa adelantada por error que no tenía camino de vuelta.
 *
 * **Son el espejo del guard de la 139**, y la prueba los compara contra el `.sql`: si la app ofrece un salto que la
 * base rechaza, el botón falla al pulsarlo (D-044). Quién los ve lo decide `ordersLikeOfficeManager`; el admin no
 * los necesita porque se salta el guard, pero los tiene igual para que el botón exista también para él.
 */
export const ETAPAS_QUE_ENTREGAN_YA: readonly Stage[] = ["approved", "fulfilling", "ready", "picked_up"];

export function puedeEntregarYa(r: UserRole, stage: Stage): boolean {
  if (!ETAPAS_QUE_ENTREGAN_YA.includes(stage)) return false;
  return r === "admin" || ordersLikeOfficeManager(r);
}

/** Un solo paso atrás, y siempre el inmediato: el historial dice por dónde volvió. `null` = no hay vuelta. */
const PASO_ATRAS: Partial<Record<Stage, Stage>> = {
  delivered: "picked_up", picked_up: "ready", ready: "fulfilling", fulfilling: "approved", approved: "pending",
};

export function etapaAnterior(stage: Stage): Stage | null {
  return PASO_ATRAS[stage] ?? null;
}

/**
 * Los pasos que **almacén** deshace (D-383, migración 142), y solo en órdenes de sus tiendas:
 * `delivered → picked_up`, `ready → fulfilling` y `fulfilling → approved`.
 *
 * - **`approved → pending` no**: es «desaprobar», y aprobar no es de almacén. Además, en `pending` deja de
 *   ver la orden y no podría deshacer su propio error.
 * - **`picked_up → ready` no va aquí**: ya existe como «Dejar en tienda» (D-224), que además cambia la
 *   tienda en la misma escritura. Un segundo botón para el mismo salto sería el mismo camino con otro nombre.
 */
export const ETAPAS_QUE_ALMACEN_DESHACE: readonly Stage[] = ["delivered", "ready", "fulfilling"];

/**
 * ¿Ofrece la ficha «Deshacer etapa» a este rol en esta etapa?
 *
 * `deMiTienda` es `ordenDeMisTiendas(orden, me.store, settings.stores)` (`lib/deshacer-y-borrar`), el espejo
 * de la función de la 142; solo lo mira almacén. Por defecto `false`: quien no lo pasa no le da nada a almacén.
 */
export function puedeDeshacer(r: UserRole, stage: Stage, deMiTienda = false): boolean {
  if (etapaAnterior(stage) == null) return false;
  if (r === "admin" || ordersLikeOfficeManager(r)) return true;
  if (r === "warehouse") return deMiTienda && ETAPAS_QUE_ALMACEN_DESHACE.includes(stage);
  return false;
}

/**
 * El gerente hace el proceso de bodega (D-397, migración 145): «Comenzar preparación», «Marcar listo» y
 * «Recoger», paso a paso, como almacén.
 *
 * El dueño: «Como gerente quiero poder hacer el proceso de bodega cuando necesario. Ahorita solo permite
 * brincar a Delivered pero no me deja poner Prepare, Ready, Pickup, etc. Esto es de office manager».
 *
 * - **Solo `manager`, no `accounting`.** El dueño lo pidió para el Office Manager. Office entrega ya y deshace
 *   como el gerente (D-361), pero eso fue porque el dueño los nombró a los dos.
 * - **En cualquier tienda que vea**, sin `ordenDeMisTiendas`: el gerente ya lleva una orden de `approved` a
 *   `delivered` de un salto en cualquier tienda (139), y almacén avanza en cualquier tienda (142). Acotar los
 *   pasos de en medio sería un límite que no limita.
 * - **La entrega no cambia:** en `picked_up` el gerente usa «Marcar entregada ya» (139), con motivo y sin firma
 *   ni GPS. «Marcar entregado» es el del chofer, con su prueba de entrega, y no se le ofrece.
 *
 * Es el espejo de la rama «145» del guard; `entregar-ya-y-deshacer.test.ts` los compara.
 */
export function gerenteHaceBodega(r: string | null | undefined): boolean {
  return r === "manager";
}

/** ¿Pinta la ficha «Comenzar preparación» (`approved`) y «Marcar listo» (`fulfilling`)? Almacén, o el gerente. */
export function preparaEnLaFicha(u: CapUser): boolean {
  return canFulfill(u) || gerenteHaceBodega(u.role);
}

/**
 * ¿Pinta la ficha «Recoger» en `ready`? Quien entrega (chofer, almacén), o el gerente. «Iniciar viaje» y
 * «Llegué a la parada» siguen siendo solo de quien entrega: son tiempos del chofer, no de la oficina.
 */
export function recogeEnLaFicha(u: CapUser): boolean {
  return canDeliver(u) || gerenteHaceBodega(u.role);
}

export function ordersLikeOfficeManager(r: string | null | undefined): boolean {
  return r === "manager" || r === "accounting";
}

/** Can this role edit the order's data fields while it sits in `stage`? */
export function canEditFields(r: UserRole, stage: Stage): boolean {
  if (r === "admin") return true;
  // Un borrador lo edita cualquiera que lo pueda ver (D-286).
  // -------------------------------------------------------------------------
  // El dueño: «cuando un sales o cualquiera tiene un borrador no lo puede volver a editar; para
  // borrador, deja que cualquiera pueda volver y editarlo». Antes, a ventas se le devolvía `false`
  // en `draft` a propósito —«una vez guardado, que lo envíe a aprobación antes de tocarlo»—, así que
  // al reabrirlo no había ni botón de Editar ni campos: un borrador que no se puede terminar.
  //
  // Lo bloqueaba SOLO la app. Medido en la base: `guard_delivery_stage` (048, y la 118 no lo cambió)
  // deja a ventas y al chofer editar en misma etapa cuando está en `draft`, `pending` o `rejected`, y
  // a logística en `draft`; la RLS de lectura no esconde borradores a nadie salvo al chofer (los
  // suyos) y a almacén.
  //
  // **Almacén queda fuera**, y no es un olvido: la RLS no le deja ver un borrador y el guard le
  // rechazaría la escritura, así que ofrecerle el botón sería ofrecer un error.
  if (stage === "draft") return r !== "warehouse";
  // Fuera del borrador, ventas edita mientras está pendiente o rechazada.
  if (r === "sales") return stage === "pending" || stage === "rejected" || stage === "pending_material";
  if (r === "warehouse") return ["approved", "fulfilling", "ready", "picked_up", "delivered"].includes(stage);
  // El borrador ya se decidió arriba, así que aquí solo quedan las otras dos del chofer.
  if (r === "driver") return stage === "pending" || stage === "rejected" || stage === "pending_material";
  if (ordersLikeOfficeManager(r)) return true;
  return false;
}
