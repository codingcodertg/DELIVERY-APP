import { accessibleModules, MODULES, DELIVERIES_CARD, roleHome, type ModuleInfo } from "@/lib/constants";
import { puedeEntrarAClientes } from "@/lib/customers/reglas";
import { RUTA_DE_ENTRADA } from "@/lib/auth-redirect";
import type { UserRole } from "@/lib/types";
import type { ClienteDePrefs } from "@/lib/user-prefs";

/**
 * A dónde cae cada persona al ENTRAR al app (el dueño, 2026-12-23: «haz una opcion donde el usuario elige donde cae cuando
 * entra al app ya sea por desktop, mobil o web; por default que todos caigan al main menu del hub, pero que puedas elegir
 * de entre las apps que tienes acceso»).
 *
 * - Lo que se guarda es una CLAVE de app (`timetracker`), nunca una URL: la ruta sale de `constants.ts` al resolver.
 * - Vive en la fila `hub_order` de `user_prefs` (la de las preferencias del hub, 214), junto a `modules`: sin migración, y
 *   vale en cualquier equipo. Las dos mitades se escriben leyendo antes la fila, para no borrarse una a la otra.
 * - ENTRAR no es «abrir el menú»: `/home` es siempre el menú. Quien entra pasa por `/entrar` (el login) o llega con una
 *   de las dos direcciones que abren las cáscaras instaladas (`tipoDeEntrada`). Lo resuelve el middleware, después de
 *   sus puertas (cierre diario, dispositivo, contraseña temporal) y antes de pintar nada: el hub no se ve un instante.
 */

/** El Notification Center en el hub: todos (el dueño, 2026-12-28: «que cada quien vea lo suyo»). El texto es el de quien no es admin. */
export const TARJETA_NOTIFICATION_CENTER: ModuleInfo = {
  key: "notification-center", href: "/home/notificaciones", emoji: "🔔",
  label_en: "Notification Center", label_es: "Notification Center",
  desc_en: "All your notifications", desc_es: "Todos tus avisos",
};
/** La del admin, que además decide quién recibe qué (Settings). */
const TARJETA_DEL_ADMIN: ModuleInfo = { ...TARJETA_NOTIFICATION_CENTER, desc_en: "All your notifications, and who gets what", desc_es: "Todos tus avisos, y quién recibe qué" };

export type QuienEntra = { role: UserRole; module_access?: string[] | null };

/** Las apps que el hub enseña a esta persona. La usan el hub, la elección de Personalizar y el middleware: una sola lista.
 *  `soloApps` (D-811): en un teléfono con la regla encendida, solo esas; `null` = sin límite. */
export function appsDelHub(me: QuienEntra, soloApps: readonly string[] | null = null): ModuleInfo[] {
  // D-759: con Clientes «solo admins», la tarjeta no se enseña a quien la puerta del servidor va a rebotar.
  return accessibleModules(me.module_access)
    .filter((m) => m.key !== "customers" || puedeEntrarAClientes(me))
    // D-811: lo que el middleware va a rebotar no se ofrece.
    .filter((m) => soloApps === null || soloApps.includes(m.key))
    .concat(me.role === "admin" ? TARJETA_DEL_ADMIN : TARJETA_NOTIFICATION_CENTER);
}

/** La ruta de una tarjeta. La de Entregas depende del rol: almacén a su cola, logística a rutas, el chofer a «Mi ruta». */
export const rutaDeApp = (app: Pick<ModuleInfo, "key" | "href">, role: UserRole): string =>
  app.key === DELIVERIES_CARD.key ? roleHome(role) : app.href;

const CLAVES_ELEGIBLES: ReadonlySet<string> = new Set([DELIVERIES_CARD, ...MODULES, TARJETA_NOTIFICATION_CENTER].map((m) => m.key));

/** La app elegida que hay en el `value` de la fila, o `null` (= menú del hub). Fuera de la lista cerrada, `null`. */
export function entradaDeValor(v: unknown): string | null {
  const e = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>).entrada : null;
  return typeof e === "string" && CLAVES_ELEGIBLES.has(e) ? e : null;
}

/** El destino: la app elegida si la persona la sigue teniendo (y este equipo la deja abrir); si no, el menú. */
export function destinoDeEntrada(me: QuienEntra, elegida: string | null, soloApps: readonly string[] | null = null): string {
  const app = elegida ? appsDelHub(me, soloApps).find((m) => m.key === elegida) : undefined;
  return app ? rutaDeApp(app, me.role) : "/home";
}

// ---------------------------------------------------------------------------------------------------------------
// Qué navegación es «entrar»
// ---------------------------------------------------------------------------------------------------------------

/** Cookie de sesión del escritorio: ya entró en este arranque. Muere al cerrar la app, así que el siguiente arranque vuelve
 *  a entrar; mientras viva, `/home` (la casita, la pestaña nueva «+») es el menú. */
export const COOKIE_YA_ENTRO = "rtg_ya_entro";

export type TipoDeEntrada = "login" | "raiz" | "escritorio";

const esEscritorio = (ua: string) => /\b(RTGHub|RDZHub)\//.test(ua);
const esLaApk = (ua: string) => /\bRDZDeliveries\//.test(ua);

/**
 * ¿Esta navegación es alguien ENTRANDO al app?
 *
 * - `login`: `/entrar`, a donde manda el login.
 * - `raiz`: la dirección pelada `/`, que es lo que abren la APK, la app instalada (PWA) y quien teclea el dominio.
 * - `escritorio`: `/home` en la app de escritorio, su dirección de inicio, solo la primera vez de cada arranque.
 *
 * `/` también es la pantalla de Órdenes, así que las dos últimas solo cuentan si la dirección se abrió DESDE FUERA
 * (`Sec-Fetch-Site: none`, un documento) y no es una recarga (los navegadores mandan `max-age=0` o `no-cache`): F5 en
 * Órdenes, un enlace de la app o el marco de la vista móvil se quedan donde estaban. Sin esas cabeceras, no es entrar.
 * En el escritorio `/` nunca lo es: solo se abre así al restaurar una pestaña, y no se le quita.
 */
export function tipoDeEntrada(path: string, search: string, cabeceras: Pick<Headers, "get">, yaEntro: boolean): TipoDeEntrada | null {
  if (path === RUTA_DE_ENTRADA) return "login";
  if (search || (path !== "/" && path !== "/home")) return null;
  if (cabeceras.get("sec-fetch-site") !== "none" || cabeceras.get("sec-fetch-dest") !== "document") return null;
  if (/no-cache|max-age=0/i.test(cabeceras.get("cache-control") ?? "")) return null;
  const escritorio = esEscritorio(cabeceras.get("user-agent") ?? "");
  if (path === "/") return escritorio ? null : "raiz";
  return escritorio && !yaEntro ? "escritorio" : null;
}

export const marcaQueEntro = (ua: string | null): boolean => esEscritorio(ua ?? "");

/**
 * El chofer en la app de Android entra SIEMPRE a Entregas, elija lo que elija (el dueño, 2026-12-23): al poner la contraseña,
 * a «Mi ruta»; al reabrirla con la sesión viva, se queda en `/`, que lo lleva ahí. El turno automático y el GPS viven en el
 * marco de Entregas (`LocationTracker`, en `(app)/layout.tsx`): en el menú, el camión no reporta hasta que alguien toque
 * Entregas. En la web y el escritorio no hay GPS que arrancar: ahí vale lo que eligió.
 */
export const choferEnLaApk = (role: string | null | undefined, ua: string | null): boolean => role === "driver" && esLaApk(ua ?? "");

// ---------------------------------------------------------------------------------------------------------------
// Guardar y leer
// ---------------------------------------------------------------------------------------------------------------

const CLAVE = "hub_order";

/** La fila `hub_order` tal como está, para escribir una mitad sin perder la otra. `null` = no se pudo leer: no se escribe. */
export async function filaDelHub(supabase: ClienteDePrefs, userId: string): Promise<Record<string, unknown> | null> {
  try {
    const { data, error } = await supabase.from("user_prefs").select("value").eq("user_id", userId).eq("key", CLAVE).maybeSingle();
    if (error) return null;
    const v = data?.value;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return null; }
}

/** Guarda la app elegida (`null` = menú del hub) y mide que se escribió. */
export async function guardaEntrada(supabase: ClienteDePrefs, userId: string, elegida: string | null): Promise<boolean> {
  const fila = await filaDelHub(supabase, userId);
  if (!fila) return false;
  const value = { ...fila };
  delete value.entrada;
  if (elegida && CLAVES_ELEGIBLES.has(elegida)) value.entrada = elegida;
  try {
    const { data, error } = await supabase.from("user_prefs").upsert({ user_id: userId, key: CLAVE, value }, { onConflict: "user_id,key" }).select("user_id");
    return !error && !!data && data.length === 1;
  } catch { return false; }
}
