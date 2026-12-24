// ============================================================
// El HANDOFF del día (traspaso): qué se hizo, qué queda y quién sigue. Parte pura: sin React, sin red y sin reloj
// propio (la hora entra por argumento).
//
// La regla: quien usa el cronómetro y pasa de 10 h en un día deja un handoff. Avisa a las 9 h 30 min, lo pide al parar
// y, si no está, Nómina marca el día. NUNCA cambia una hora ni un pago, y nunca impide parar el reloj.
//
//  · El día es el MISMO de la fila de Nómina (`diaDeSesion`): el de Texas en que empezó la sesión. Una que cruza la
//    medianoche cuenta entera en su día de inicio, también mientras corre.
//  · Las horas son las que se pagan (`durationSeconds`), sumando todas las sesiones de ese día.
//  · Una sesión que el tope web cerró a las 10 h seguidas también lo pide, aunque con el almuerzo restado quede por
//    debajo de 10. Si un admin corrigió esa entrada, mandan solo las horas.
//  · Sin la tabla en la base (migración sin aplicar) no se enseña nada, y un fallo de lectura no es «falta».
// ============================================================

import { vistaDelCronometro } from "@/lib/timetracker/fichaje-en-tienda";
import { CAP_CLOSE_NOTE } from "@/lib/timetracker/live-session";
import { diaDeSesion } from "@/lib/timetracker/sesiones-por-dia";
import { SESSION_EXPIRED } from "@/lib/session-guard";
import type { Handoff, LecturaDeHandoffs, Session } from "@/lib/timetracker/types";
import { tipoPorLosBytes } from "@/lib/almacen-ops/foto-del-telefono";

export const AVISO_DE_HANDOFF_S = 9.5 * 3600;
export const LIMITE_DE_HANDOFF_S = 10 * 3600;
/** Cuántos días atrás se le recuerda a la persona en la pantalla del reloj (Nómina los enseña todos). */
export const DIAS_QUE_SE_RECUERDAN = 7;
export const MAX_TEXTO_DE_HANDOFF = 6000;

// --- Quién --------------------------------------------------------------------

/** Quien tiene el cronómetro: el remoto y el admin. El presencial (tienda, almacén, chofer) ficha en `clockin` y no entra. */
export function usaElCronometro(p: { workerType?: string | null; role?: string | null } | null | undefined): boolean {
  return !!p && vistaDelCronometro(p, p.role === "admin", false) === "completo";
}

// --- Cuánto lleva el día --------------------------------------------------------

type SesionDelDia = Pick<Session, "id" | "date" | "startMs" | "durationSeconds" | "isLive" | "liveNote" | "source">;

/** La sesión que cuenta ESTA pantalla: su fila de la base va atrasada (se guarda cada 2 min), así que mandan estos números. */
export type SesionDelReloj = { id: string | null; dia: string; inicioMs: number; segundos: number; corriendo: boolean };

/** ¿Es la fila de la sesión del reloj? Parada antes de tener fila (sin red), se reconoce por su inicio cuando llega. */
function esLaDelReloj(s: SesionDelDia, reloj: SesionDelReloj | null): boolean {
  if (!reloj) return false;
  if (reloj.id !== null) return s.id === reloj.id;
  return s.startMs != null && Math.abs(s.startMs - reloj.inicioMs) <= 15 * 60_000;
}

export type ResumenDelDia = { segundos: number; tope: boolean; enVivo: boolean };

export function resumenDelDia(sesiones: readonly SesionDelDia[], dia: string, reloj: SesionDelReloj | null = null): ResumenDelDia {
  const r: ResumenDelDia = { segundos: 0, tope: false, enVivo: false };
  let usaReloj = !!reloj && reloj.dia === dia;
  for (const s of sesiones) {
    if (diaDeSesion(s) !== dia) continue;
    if (esLaDelReloj(s, reloj)) {
      // Con la fila ya cerrada en la base, la fila es la verdad; mientras siga viva, el reloj de la pantalla.
      if (s.isLive || reloj?.corriendo) continue;
      usaReloj = false;
    }
    r.segundos += s.durationSeconds || 0;
    if (s.isLive) r.enVivo = true;
    if (s.liveNote === CAP_CLOSE_NOTE && s.source !== "adjusted") r.tope = true;
  }
  if (usaReloj && reloj) {
    r.segundos += Math.max(0, reloj.segundos);
    if (reloj.corriendo) r.enVivo = true;
  }
  return r;
}

export function pideHandoff(r: Pick<ResumenDelDia, "segundos" | "tope">): boolean {
  return r.segundos >= LIMITE_DE_HANDOFF_S || r.tope;
}

/** Lo que dice la pantalla con el reloj corriendo. */
export function avisoDelReloj(segundos: number): "nada" | "cerca" | "pasado" {
  if (segundos >= LIMITE_DE_HANDOFF_S) return "pasado";
  return segundos >= AVISO_DE_HANDOFF_S ? "cerca" : "nada";
}

// --- Hay o falta ----------------------------------------------------------------

/**
 * «oculto»: la función no existe en esta base, o la persona no usa el cronómetro. «desconocido»: no se pudo leer; no se
 * acusa a nadie. «en-curso»: ya lo pide, pero el reloj del día sigue corriendo. «opcional»: no hace falta (se puede dejar).
 */
export type EstadoDeHandoff = "oculto" | "desconocido" | "hecho" | "falta" | "en-curso" | "opcional";
export type LecturaEnPantalla = LecturaDeHandoffs | { estado: "cargando" } | { estado: "error" };

export function estadoDelDia(o: {
  persona: { workerType?: string | null; role?: string | null } | null | undefined;
  dia: string;
  sesiones: readonly SesionDelDia[];
  lectura: LecturaEnPantalla;
  handoff: Handoff | null | undefined;
  reloj?: SesionDelReloj | null;
}): EstadoDeHandoff {
  const { lectura } = o;
  if (lectura.estado === "sin-tabla" || lectura.estado === "cargando") return "oculto";
  // El que ya está se enseña siempre, aunque después la persona haya pasado a fichar en tienda.
  if (o.handoff) return "hecho";
  if (!usaElCronometro(o.persona)) return "oculto";
  if (lectura.estado === "error") return "desconocido";
  const r = resumenDelDia(o.sesiones, o.dia, o.reloj ?? null);
  // Antes de la fecha en que empezó la regla no falta nada.
  if (o.dia < lectura.desde || !pideHandoff(r)) return "opcional";
  return r.enVivo ? "en-curso" : "falta";
}

const restaDias = (dia: string, n: number): string => {
  const [a, m, d] = dia.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d - n)).toISOString().slice(0, 10);
};
export function primerDiaQueSeRecuerda(hoy: string): string { return restaDias(hoy, DIAS_QUE_SE_RECUERDAN); }

/** Mis días recientes a los que les falta el handoff, el más reciente primero. */
export function diasPendientes(o: {
  persona: { workerType?: string | null; role?: string | null };
  sesiones: readonly SesionDelDia[];
  lectura: LecturaEnPantalla;
  hoy: string;
  reloj?: SesionDelReloj | null;
}): string[] {
  if (o.lectura.estado !== "ok") return [];
  const { filas } = o.lectura;
  const desde = primerDiaQueSeRecuerda(o.hoy);
  const dias = new Set(o.sesiones.map(diaDeSesion));
  if (o.reloj) dias.add(o.reloj.dia);
  return [...dias]
    .filter((dia) => dia >= desde && estadoDelDia({ ...o, dia, handoff: filas.find((h) => h.day === dia) }) === "falta")
    .sort((a, b) => (a < b ? 1 : -1));
}

// --- La base sin la tabla ---------------------------------------------------------

/** La migración sin aplicar: no existe la tabla (42P01, PGRST205) o la función (42883, PGRST202). */
export function faltaElHandoff(error: { code?: string | null } | null | undefined): boolean {
  return ["42P01", "PGRST205", "42883", "PGRST202"].includes(error?.code ?? "");
}

export type FalloAlGuardar = "version" | "sesion" | "texto" | "archivo" | "red";
/** Por qué no entró. Los rechazos de la función empiezan por `handoff_`; lo demás es la sesión o la red. */
export function falloAlGuardar(e: unknown): FalloAlGuardar {
  const m = String((e as { message?: unknown } | null)?.message ?? e ?? "");
  if (m.includes("handoff_version")) return "version";
  if (m.includes("handoff_text")) return "texto";
  if (m.includes("handoff_file")) return "archivo";
  if (m.includes("handoff_access") || m.includes(SESSION_EXPIRED) || /jwt|permission denied/i.test(m)) return "sesion";
  return "red";
}

// --- El archivo -------------------------------------------------------------------

export const CUBO_DE_HANDOFFS = "timetracker-handoffs";
export const MAX_MB_DE_HANDOFF = 10;
export const MAX_BYTES_DE_HANDOFF = MAX_MB_DE_HANDOFF * 1024 * 1024;
export const ACEPTA_DE_HANDOFF = ".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.doc,.docx,.xls,.xlsx";

const MIME: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", webp: "image/webp", heic: "image/heic",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
export const TIPOS_DE_HANDOFF: readonly string[] = Object.values(MIME);

export type TipoDeArchivo = { ext: string; mime: string };
const empieza = (b: Uint8Array, firma: number[]) => firma.every((x, i) => b[i] === x);

/**
 * Qué es de verdad, por sus primeros bytes: un html o un svg con nombre «.pdf» o «.png» no pasa. Solo entre Word y Excel
 * (mismo contenedor) decide el nombre. `null` = no se admite.
 */
export function tipoDelArchivo(nombre: string, bytes: Uint8Array): TipoDeArchivo | null {
  const tipo = (ext: string): TipoDeArchivo => ({ ext, mime: MIME[ext] });
  const deNombre = (/\.([a-z0-9]+)$/i.exec(nombre)?.[1] ?? "").toLowerCase();
  if (empieza(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return tipo("pdf");
  const imagen = Object.keys(MIME).find((ext) => MIME[ext] === tipoPorLosBytes(bytes));
  if (imagen) return tipo(imagen);
  if (empieza(bytes, [0x50, 0x4b, 0x03, 0x04])) return deNombre === "docx" || deNombre === "xlsx" ? tipo(deNombre) : null;
  if (empieza(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return deNombre === "doc" || deNombre === "xls" ? tipo(deNombre) : null;
  return null;
}

/** `<persona>/<día>/<uuid>.<ext>`: el nombre original no entra en la ruta (va en la fila, como texto). */
export function rutaDelArchivo(uid: string, dia: string, uuid: string, ext: string): string {
  return `${uid}/${dia}/${uuid}.${ext}`;
}

/** ¿Se ve dentro de la tarjeta? Las demás se abren o se descargan. HEIC no lo pinta casi ningún navegador. */
export function seVeEnLaTarjeta(mime: string | null | undefined): boolean {
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/webp";
}

// --- El borrador en este aparato -----------------------------------------------------

type Almacen = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const claveBorrador = (uid: string, dia: string) => `tt_handoff_borrador_${uid}_${dia}`;
export function leeBorrador(a: Almacen | null, uid: string, dia: string): string | null {
  try { return a?.getItem(claveBorrador(uid, dia)) || null; } catch { return null; }
}
/** Guarda lo escrito; vacío o igual a lo ya guardado en la base, lo borra. */
export function guardaBorrador(a: Almacen | null, uid: string, dia: string, texto: string, yaGuardado = ""): void {
  try {
    if (!texto.trim() || texto === yaGuardado) a?.removeItem(claveBorrador(uid, dia));
    else a?.setItem(claveBorrador(uid, dia), texto);
  } catch { /* sin almacenamiento: queda en la pantalla */ }
}
/** «Una vez por día»: true la primera vez que se pregunta por esta marca, y la deja puesta. */
export function primeraVez(a: Almacen | null, marca: "cerca" | "pedido", uid: string, dia: string): boolean {
  const k = `tt_handoff_${marca}_${uid}_${dia}`;
  try {
    if (a?.getItem(k)) return false;
    a?.setItem(k, "1");
  } catch { /* se avisa */ }
  return true;
}
