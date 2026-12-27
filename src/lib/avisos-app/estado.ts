import type { PermisoDeAvisos } from "@/lib/native-bridge";

/**
 * Qué pasa con los avisos en este teléfono, para Personalizar. Puro.
 * - `pedir`: Android todavía deja preguntar. - `bloqueados`: solo se arregla en los ajustes del teléfono.
 * - `callados`: llegan sin sonido, porque alguien bajó el canal. - `sin-app`: esta APK no tiene avisos.
 */
export type EstadoEnLaApp = "listos" | "pedir" | "bloqueados" | "callados" | "sin-app";

export function estadoEnLaApp(p: PermisoDeAvisos | null): EstadoEnLaApp {
  if (!p) return "sin-app";
  if (p.permiso === "sin-pedir") return "pedir";
  if (p.permiso === "no" || p.canal === 0) return "bloqueados";
  return p.canal !== null && p.canal < 3 ? "callados" : "listos";
}
