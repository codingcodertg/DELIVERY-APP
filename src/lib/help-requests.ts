import type { FicheroAdjunto } from "./help-attachments";
import { AYUDA_ATENDIDA_KIND, type NotifSeed } from "./notifications";

/**
 * El historial de solicitudes de ayuda (D-285).
 *
 * El dueño: «en mi usuario de Andrés, créame una vista para ver todas las solicitudes de ayuda en el
 * hub». Antes no había historial: `/api/help` mandaba el correo y no guardaba nada, así que una
 * solicitud que no llegara —o que llegara a una bandeja que nadie mira— se perdía sin rastro.
 *
 * Aquí vive lo que decide la pantalla: qué se enseña, qué se filtra y qué se escribe al atender. Quién
 * ve qué **no se decide aquí**, sino en la 120: el admin lee todo y cada persona lee las suyas.
 */

export type EstadoDeSolicitud = "pendiente" | "atendida";

export type SolicitudDeAyuda = {
  id: string;
  created_at: string;
  user_id: string | null;
  sender_name: string | null;
  sender_email: string | null;
  role_label: string | null;
  page: string | null;
  /** Dónde estaba, con palabras y en los dos idiomas (258, D-901). Nulas en las solicitudes de antes: entonces la
   *  pantalla la deduce de `page` (`ubicacionDeSolicitud`). Opcionales: sin la 258 aplicada la consulta no las trae. */
  location_en?: string | null;
  location_es?: string | null;
  /** Teléfono o computadora, tamaño de pantalla y navegador (258). Se lee con `textoDelDispositivo`. */
  device?: unknown;
  app_version: string | null;
  lang: string | null;
  message: string;
  files: FicheroAdjunto[] | null;
  email_to: string | null;
  email_ok: boolean | null;
  email_error: string | null;
  status: EstadoDeSolicitud;
  attended_by: string | null;
  attended_at: string | null;
  /** Eliminada (262, D-904): cuándo, quién y su nombre. Nulas en una solicitud viva. `undefined` cuando la base aún
   *  no tiene la 262 y la consulta no las trajo: entonces la pantalla no enseña el botón de eliminar. */
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_by_name?: string | null;
};

/**
 * Las columnas que leen las tres pantallas de solicitudes. Dos listas: con lo de la 258 (dónde estaba y con qué
 * aparato) y sin ello. La 258 se aplica aparte del despliegue, y pedir una columna que aún no existe deja la bandeja
 * entera sin cargar; por eso `leeConUbicacion` prueba la primera y, si la base no la conoce, repite con la segunda.
 */
export const COLUMNAS_SIN_UBICACION =
  "id, created_at, user_id, sender_name, sender_email, role_label, page, app_version, lang, message, files, email_to, email_ok, email_error, status, attended_by, attended_at";
export const COLUMNAS_DE_SOLICITUD = `${COLUMNAS_SIN_UBICACION}, location_en, location_es, device`;

/** ¿El error es «esa columna no existe»? PostgREST lo dice con PGRST204 (al escribir) o 42703 (al leer). */
export function faltaLaColumna(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST204" || error.code === "42703") return true;
  return /location_en|location_es|device/.test(error.message ?? "") && /column/i.test(error.message ?? "");
}

/**
 * Corre una consulta de solicitudes con las columnas nuevas y, si la base aún no las tiene, sin ellas. `consulta`
 * recibe la lista de columnas y devuelve la consulta ya armada (con sus filtros y su orden).
 */
export async function leeConUbicacion<T extends { error: { code?: string | null; message?: string | null } | null }>(
  consulta: (columnas: string) => PromiseLike<T>,
): Promise<T> {
  const r = await consulta(COLUMNAS_DE_SOLICITUD);
  return faltaLaColumna(r.error) ? consulta(COLUMNAS_SIN_UBICACION) : r;
}

// ---- Eliminar una solicitud (262, D-904) ---------------------------------------------------------
//
// Roberto (admin), 2026-11-06, desde «Mis solicitudes»: «Maybe add option to eliminate request». Había escrito una,
// se dio cuenta de que no hacía falta («Disregard this request») y no tenía cómo retirarla: seguía abierta en su
// lista y contando como pendiente en la bandeja. Es un borrado BLANDO: la fila, el hilo y los adjuntos se quedan
// (son el registro de lo que se pidió), y lo que cambia es que deja de listarse y de contar. Quién puede lo decide
// la base (262): quien la escribió o un admin eliminan; solo un admin restaura.

/** Las columnas de la 262, que se piden encima de las de la 258. */
export const COLUMNAS_CON_ELIMINACION = `${COLUMNAS_DE_SOLICITUD}, deleted_at, deleted_by, deleted_by_name`;

/**
 * Lee solicitudes con todo lo que la base tenga: primero con las columnas de la 262; si no existen, como
 * `leeConUbicacion` (con la 258 y, si tampoco, sin ella). La 262 se aplica aparte del despliegue, igual que la 258.
 */
export async function leeSolicitudes<T extends { error: { code?: string | null; message?: string | null } | null }>(
  consulta: (columnas: string) => PromiseLike<T>,
): Promise<T> {
  const r = await consulta(COLUMNAS_CON_ELIMINACION);
  return faltaLaColumna(r.error) || /deleted_/.test(r.error?.message ?? "") ? leeConUbicacion(consulta) : r;
}

/** ¿Está eliminada? Sin la 262 (`deleted_at` sin definir) ninguna lo está. */
export function estaEliminada(s: Pick<SolicitudDeAyuda, "deleted_at">): boolean {
  return !!s.deleted_at;
}

/** ¿La base ya sabe eliminar? La fila trae `deleted_at` (aunque sea nulo) solo si la 262 está aplicada. */
export function sePuedeEliminar(s: Pick<SolicitudDeAyuda, "deleted_at">): boolean {
  return s.deleted_at !== undefined;
}

/** Las vivas por un lado y las eliminadas por otro. Las listas, los contadores y los filtros trabajan con las vivas. */
export function separaEliminadas<T extends Pick<SolicitudDeAyuda, "deleted_at">>(filas: readonly T[]): { vivas: T[]; eliminadas: T[] } {
  return { vivas: filas.filter((s) => !estaEliminada(s)), eliminadas: filas.filter(estaEliminada) };
}

/** Lo que la pantalla pone en una fila al eliminarla o restaurarla, sin volver a leer la lista entera. */
export function parcheDeEliminacion(elimina: boolean, quien: { id: string; nombre: string | null }, cuando: string) {
  return elimina
    ? { deleted_at: cuando, deleted_by: quien.id, deleted_by_name: quien.nombre }
    : { deleted_at: null, deleted_by: null, deleted_by_name: null };
}

export type FiltroDeSolicitudes = {
  persona?: string;
  desde?: string;
  hasta?: string;
};

/** La mandó la app sola (/api/diagnostico, 2027-01-01): no tiene autor a quien avisar ni salió por correo. */
export function esAutomatica(s: Pick<SolicitudDeAyuda, "user_id" | "device">): boolean {
  return !s.user_id && !!(s.device as { automatico?: unknown } | null | undefined)?.automatico;
}

/** El nombre con el que se agrupa y se filtra: el guardado, y si falta, el correo o «—». */
export function quienEscribe(s: Pick<SolicitudDeAyuda, "sender_name" | "sender_email">): string {
  return (s.sender_name || "").trim() || (s.sender_email || "").trim() || "—";
}

/** Las personas que han escrito alguna, sin repetir y en orden. */
export function personasDeSolicitudes(filas: SolicitudDeAyuda[], yoId?: string | null): string[] {
  const todas = [...new Set(filas.map(quienEscribe))].sort((a, b) => a.localeCompare(b));
  // Quien mira, la primera (Roberto, 2026-12-05: «when you click the dropdown it shows your users name first»). Por su
  // `user_id`, no por el nombre del perfil: la lista enseña el nombre con el que se envió cada solicitud.
  const mia = yoId ? filas.find((f) => f.user_id === yoId) : undefined;
  if (!mia) return todas;
  const yo = quienEscribe(mia);
  return [yo, ...todas.filter((p) => p !== yo)];
}

/**
 * El filtro de la pantalla. Las fechas son días (`YYYY-MM-DD`) y se comparan contra el día local de la
 * solicitud, no contra el instante en UTC: quien filtra «hasta el 17» espera ver lo del 17 entero.
 */
export function diaLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function filtraSolicitudes(filas: SolicitudDeAyuda[], f: FiltroDeSolicitudes): SolicitudDeAyuda[] {
  return filas.filter((s) => {
    if (f.persona && quienEscribe(s) !== f.persona) return false;
    const dia = diaLocal(s.created_at);
    if (f.desde && (!dia || dia < f.desde)) return false;
    if (f.hasta && (!dia || dia > f.hasta)) return false;
    return true;
  });
}

/** Qué pasó con el correo de esa solicitud, dicho en una línea. */
export function resumenDelEnvio(s: Pick<SolicitudDeAyuda, "email_ok" | "email_error" | "email_to">, t: (en: string, es: string) => string): string {
  if (s.email_ok === true) return t(`Emailed to ${s.email_to ?? "support"}`, `Correo enviado a ${s.email_to ?? "soporte"}`);
  if (s.email_ok === false) return t(`Email failed: ${s.email_error || "unknown"}`, `El correo falló: ${s.email_error || "sin detalle"}`);
  return t("Email result unknown", "Sin saber si el correo salió");
}

/**
 * Lo que se escribe al marcarla, en los dos sentidos. Al atender se guarda **quién y cuándo**, que es
 * lo que la 120 exige para ese estado; al devolverla a pendiente se limpian los dos, para que no quede
 * una firma de algo que ya no está atendido.
 */
export function parcheDeEstado(nuevo: EstadoDeSolicitud, adminId: string, ahora: Date) {
  return nuevo === "atendida"
    ? { status: "atendida" as const, attended_by: adminId, attended_at: ahora.toISOString() }
    : { status: "pendiente" as const, attended_by: null, attended_at: null };
}

/** Los adjuntos guardados de una fila, siempre una lista. */
export function adjuntosDe(s: Pick<SolicitudDeAyuda, "files">): FicheroAdjunto[] {
  return Array.isArray(s.files) ? s.files.filter((a) => !!a && typeof a.path === "string") : [];
}

// ---- Atenderla se le avisa a quien la escribió (D-301) -----------------------------------------
//
// Hasta ahora atender una solicitud era un cambio que solo veía el admin: la persona que pidió ayuda
// no se enteraba de nada, y la única señal posible era que el problema dejara de pasar. El dueño:
// que se le avise.

/** Cuánto del mensaje viaja en el aviso: lo justo para reconocer cuál de las suyas es. */
export const ASOMO_DEL_MENSAJE = 60;

/** El principio del mensaje, en una línea. Los saltos y los espacios de más se comen. */
export function asomoDelMensaje(mensaje: string, limite = ASOMO_DEL_MENSAJE): string {
  const limpio = mensaje.replace(/\s+/g, " ").trim();
  return limpio.length <= limite ? limpio : `${limpio.slice(0, limite - 1).trimEnd()}…`;
}

/** Cuánto del mensaje se ve en la FILA de la bandeja del admin (D-624): más que en el aviso, cabe en una línea ancha. */
export const ASOMO_EN_LA_LISTA = 160;

/**
 * Lo que la fila de la bandeja enseña del mensaje, sin abrirla (D-624, 2026-10-21). Roberto (admin): «Was better when
 * the requests showed a bit of the sentence to know what each was talking about without having to open 1 by 1».
 *
 * Es `asomoDelMensaje` sin las líneas que la captura añade a un recuadro que nadie describió —«1) (no description)»,
 * «2) (sin descripción)», `listaDeProblemas` en help-recuadros.ts—: una fila que dijera solo eso no dice de qué va. Los
 * recuadros CON texto se quedan, que sí lo dicen. Si no queda nada, `null`: la pantalla dice entonces «solo captura».
 */
export function asomoEnLaLista(mensaje: string | null | undefined, limite = ASOMO_EN_LA_LISTA): string | null {
  const util = (mensaje ?? "")
    .split("\n")
    .filter((l) => !/^\s*\d+\)\s*\((no description|sin descripción)\)\s*$/i.test(l))
    .join("\n");
  const asomo = asomoDelMensaje(util, limite);
  return asomo === "" ? null : asomo;
}

/**
 * El aviso para el remitente de que su solicitud ya está atendida.
 *
 * Devuelve `null` cuando no hay a quién avisar, y son dos casos distintos que la pantalla cuenta
 * distinto:
 *   · **la cuenta se borró** — `user_id` quedó en null por el `on delete set null` de la 120, así que
 *     no existe destinatario: la solicitud se atiende igual y se dice que no había a quién avisar;
 *   · **quien atiende es quien escribió** — nadie se avisa a sí mismo, igual que `notificationsForStage`
 *     nunca avisa a quien hizo la acción.
 *
 * El texto va **en el idioma que tenía la persona al escribir**, que la 120 guarda en `lang`: este aviso
 * lo lee ella, no quien lo manda. `lang` es texto libre en la base, así que se mira el principio
 * («es», «es-MX») y sin idioma se queda en inglés, como el resto de los avisos de la campana.
 *
 * No lleva `delivery_id` ni `order_no` a propósito: no es una orden, y la campana ya sabe no navegar
 * cuando no hay orden (`NotificationBell`, `onPick`).
 */
export function avisoDeAtendida(s: SolicitudDeAyuda, adminId: string): NotifSeed | null {
  if (!s.user_id || s.user_id === adminId) return null;
  const asomo = asomoDelMensaje(s.message);
  const enEspanol = (s.lang ?? "").trim().toLowerCase().startsWith("es");
  return {
    user_id: s.user_id,
    delivery_id: null,
    order_no: null,
    kind: AYUDA_ATENDIDA_KIND,
    message: enEspanol
      ? `Tu solicitud de ayuda ya está atendida: «${asomo}»`
      : `Your help request has been handled: “${asomo}”`,
  };
}

/**
 * Las pendientes por un lado y las atendidas por otro: el archivo deja de estorbar la lista de trabajo.
 *
 * Pendiente es **todo lo que no está atendido**, no solo lo que dice `'pendiente'`. Si algún día hay un
 * tercer estado, aparecerá en la lista de trabajo —donde se ve— en vez de desaparecer dentro del
 * archivo, que es donde nadie mira.
 */
export function separaPorEstado(filas: SolicitudDeAyuda[]): { pendientes: SolicitudDeAyuda[]; atendidas: SolicitudDeAyuda[] } {
  return {
    pendientes: filas.filter((s) => s.status !== "atendida"),
    atendidas: filas.filter((s) => s.status === "atendida"),
  };
}

/** El filtro de estado de la bandeja (D-615, 2026-10-20; el dueño: «do a filter said done»). */
export type FiltroDeEstado = "pendientes" | "atendidas" | "todas" | "eliminadas";

/** Lo que se lista con cada filtro: pendientes (la lista de trabajo, por defecto), atendidas, o todas (pendientes primero). */
export function listaSegunEstado(filtro: FiltroDeEstado, partes: { pendientes: SolicitudDeAyuda[]; atendidas: SolicitudDeAyuda[]; eliminadas?: SolicitudDeAyuda[] }): SolicitudDeAyuda[] {
  // Las eliminadas (262) solo salen cuando se piden: «Todas» son todas las VIVAS.
  if (filtro === "eliminadas") return partes.eliminadas ?? [];
  if (filtro === "pendientes") return partes.pendientes;
  if (filtro === "atendidas") return partes.atendidas;
  return [...partes.pendientes, ...partes.atendidas];
}
