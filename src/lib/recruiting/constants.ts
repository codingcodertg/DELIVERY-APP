import type { Stage } from "./types";
import type { Settings } from "./types";
import { DEFAULT_SCALE } from "./utils";

// Los ajustes de partida antes de cargar los de la base (y los del demo, D-932). Vivía en recruiting-data-provider.tsx.
export const DEFAULT_SETTINGS: Settings = {
  id: 1,
  app_name: "RECRUIT·HN",
  roles: ["Dispatcher", "Customer Service", "Sales"],
  // «Contabilidad» se fue (D-261): el dueño la fundió en Oficina. Es solo el valor de partida
  // antes de cargar los ajustes; la lista de verdad vive en la base y la cambia el orquestador.
  // El rol `accounting` de Entregas no tiene nada que ver con esto y no se toca.
  departments: ["Ventas", "Almacén", "Oficina", "Choferes", "Logística", "AI Developer"],
  scale: DEFAULT_SCALE,
};


// Fallback stages, used before the DB stages load or if the migration
// hasn't run yet. The DB `stages` table (see supabase/06_stages.sql) is the
// source of truth at runtime and can be edited by an admin in Settings.
export const DEFAULT_STAGES: Stage[] = [
  { id: "d0", key: "registered", label: "Registered", color: "#6b7686", type: "active", sort: 0, max_days: null },
  { id: "d1", key: "phone", label: "Phone Interview", color: "#2456c9", type: "active", sort: 1, max_days: 3 },
  { id: "d2", key: "standby", label: "Standby", color: "#e9a13b", type: "active", sort: 2, max_days: 7 },
  { id: "d3", key: "inperson", label: "In Person Interview", color: "#7c4dbc", type: "active", sort: 3, max_days: 5 },
  { id: "d4", key: "hired", label: "Hired", color: "#1f9d61", type: "won", sort: 4, max_days: null },
  { id: "d5", key: "discarded", label: "Discarded", color: "#d64545", type: "lost", sort: 5, max_days: null },
];

export function stageOf(stages: Stage[], key: string): Stage {
  return stages.find((s) => s.key === key) ?? stages[0] ?? DEFAULT_STAGES[0];
}

// Tag auto-added when a call attempt fails (voicemail / no answer / call back
// later) and auto-removed when an interview is saved.
export const CALL_AGAIN_TAG = "call again";

// Store / branch locations candidates can be assigned to.
export const LOCATIONS: string[] = [
  "Brownsville",
  "Weslaco",
  "Pharr",
  "McAllen",
  "Mission",
  "Edinburg",
  "TBD",
];

import type { UserRole, RecruiterRecommendation } from "./types";

// adminOnly tabs are only shown to admins. Hrefs are prefixed /recruiting —
// this module lives under that prefix now, not at the site root (D-050).
// "Today" (D-061) is a derived dashboard, not a data source of its own — it
// reads phone_date/inperson_date/follow_up/status off `candidates`, the same
// fields Calendar/Outcomes/Candidates already read. The module root stays
// bare /recruiting → Candidates (D-052 is not reopened by this).
// No "Users" tab (D-062): user management moved to the hub (D-056) — every
// module reaches it through ModuleSwitcher/HUB_TOOLS, not its own tab. This
// module's TABS kept one anyway, which just clicked through to /home/users —
// a tab whose only behavior was leaving. /recruiting/users itself still
// redirects there, for old bookmarks (see that file).
// D-145: el módulo pasa a ser RR. HH. y la contratación es una parte de él, no el todo.
// Por eso Empleados va primero: la plantilla es lo permanente, los candidatos son de paso.
// D-704: cada pestaña lleva su menú (`grupo`): «Recruiting» o «HR»; Ajustes queda suelto (⚙️) junto a los dos.
export const TABS: { id: string; label: string; href: string; adminOnly?: boolean; roles?: string[]; grupo: "recruiting" | "hr" | null }[] = [
  // D-619 (2026-10-20): sin casita, que la casita es la del hub. El dueño: «there is two home icons, just leave the one that sends you to the hub».
  { id: "today", label: "📋 Today", href: "/recruiting/today", grupo: "recruiting" },
  // D-629 (2026-10-21): buzones de voz y llamadas agendadas que siguen pendientes (seguimiento-de-llamadas.ts).
  { id: "calls", label: "📞 Pending calls", href: "/recruiting/calls", grupo: "recruiting" },
  // Ni el reclutador ni la pestaña: el expediente lleva dirección, amonestaciones y antidoping,
  // y quien entra a mover candidatos no necesita nada de eso. Quien manda es la 094 (RLS); esto
  // solo evita enseñar una puerta que se abriría vacía.
  { id: "employees", label: "👤 Employees", href: "/recruiting/employees", roles: ["admin", "manager"], grupo: "hr" },
  // D-730: los correos y números que paga la empresa, con su estado y quién los tiene.
  { id: "assets", label: "🧰 Company assets", href: "/recruiting/assets", roles: ["admin", "manager"], grupo: "hr" },
  // tt/a-hr: las dos pantallas del Time Tracker que eran de RR. HH. (antes en su barra). Solo el admin; la
  // página y MarcoDelTtEnRrhh vuelven a comprobar que es admin del Time Tracker, porque aquí solo se pinta el menú.
  { id: "tt-empleados", label: "⏱ Time tracking setup", href: "/recruiting/tt-empleados", roles: ["admin"], grupo: "hr" },
  { id: "tt-tarifas", label: "💲 Pay rates", href: "/recruiting/tt-tarifas", roles: ["admin"], grupo: "hr" },
  // D-946: el administrador de permisos se movió aquí desde Seguridad. Solo el admin (del hub; la página lo recomprueba).
  { id: "permisos", label: "🛡 Permissions", href: "/recruiting/permisos", roles: ["admin"], grupo: "hr" },
  // Alta en un clic: usuarios × apps (pedido de Roberto), con lo que se aparta del perfil de puesto y «Re-sync».
  { id: "apps-usuarios", label: "🧩 Users × apps", href: "/recruiting/apps-usuarios", roles: ["admin"], grupo: "hr" },
  // Faltas de ventas (kpi-ventas, 365): KPIs internos por vendedor. Solo el admin del hub (la página y el servidor lo recomprueban).
  { id: "sales-kpis", label: "📉 Sales KPIs", href: "/recruiting/sales-kpis", roles: ["admin"], grupo: "hr" },
  // D-694 puso aquí «Crear usuarios»; D-720 la quitó: la cuenta y los permisos se dan desde el expediente («Permisos»).
  { id: "candidates", label: "👥 Candidates", href: "/recruiting", grupo: "recruiting" },
  { id: "board", label: "🗂 Board", href: "/recruiting/board", grupo: "recruiting" },
  { id: "outcomes", label: "🤝 Outcomes", href: "/recruiting/outcomes", grupo: "recruiting" },
  { id: "questions", label: "❓ Questions", href: "/recruiting/questions", grupo: "recruiting" },
  { id: "metrics", label: "📊 Metrics", href: "/recruiting/metrics", grupo: "recruiting" },
  { id: "calendar", label: "📅 Calendar", href: "/recruiting/calendar", grupo: "recruiting" },
  { id: "settings", label: "⚙️ Settings", href: "/recruiting/settings", grupo: null },
];

// Recruiter's verdict at the end of the phone interview. Separate from the
// question scoring: this is the human call, not the computed average.
export const RECRUITER_MAX_SCORE = 5;

export const RECOMMENDATIONS: {
  id: RecruiterRecommendation; icon: string; en: string; es: string; color: string;
}[] = [
  { id: "advance", icon: "✅", en: "Recommend moving forward", es: "Recomiendo seguir", color: "var(--green)" },
  { id: "second_opinion", icon: "🤔", en: "Need a second opinion", es: "Necesito segunda opinión", color: "var(--amber)" },
  { id: "reject", icon: "❌", en: "Do not recommend", es: "No recomiendo", color: "var(--red)" },
];

export function recommendationOf(id: string | null | undefined) {
  return RECOMMENDATIONS.find((r) => r.id === id) ?? null;
}

export const ROLE_INFO: Record<UserRole, { label: string; color: string; desc: string }> = {
  admin: { label: "Admin", color: "var(--red)", desc: "Full access + manage users" },
  manager: { label: "Office Manager", color: "var(--purple)", desc: "Sees all candidates and their process" },
  recruiter: { label: "Recruiter", color: "var(--accent)", desc: "Registers and works candidates" },
  store_manager: { label: "Store Manager", color: "var(--teal)", desc: "Sees and resolves the in-person candidates of their store" },
};
