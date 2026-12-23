import type { Res } from "./almacen";
import { negativaTexto, type Negativa } from "./reglas";
import { mensajeDeError, type Accion } from "@/lib/mensaje-de-error";

/** Qué enseña la pantalla de Leads tras cada lectura de la lista. `fallo`: la última relectura falló y se ve la de antes. */
export type EstadoDeLista = { tipo: "cargando" } | { tipo: "sinTabla" } | { tipo: "error"; texto: string } | { tipo: "listo"; fallo?: string };

type Fallo = Extract<Res<never>, { ok: false }>;

/** Una relectura que falla NO tira la lista que ya se ve: se queda y se avisa. */
export function estadoTrasLeer(antes: EstadoDeLista, r: { ok: true } | Fallo): EstadoDeLista {
  if (r.ok) return { tipo: "listo" };
  if (antes.tipo === "listo") return { tipo: "listo", fallo: r.error };
  return r.sinTabla ? { tipo: "sinTabla" } : { tipo: "error", texto: r.error };
}

/** Un panel que se abre en la tarjeta de un lead (historial, llamadas). `filas` null = cargando, salvo que haya `fallo`. */
export interface Panel<T> { id: string; filas: T[] | null; fallo?: string }

/** La respuesta llega al panel que la pidió; si ya hay otro lead abierto (o ninguno), se tira. `vacias`: negativas que dejan la lista vacía. */
export function trasLeerPanel<T>(abierto: Panel<T> | null, id: string, r: { ok: true; valor: T[] } | Fallo, vacias: readonly Negativa[] = []): Panel<T> | null {
  if (abierto?.id !== id) return abierto;
  if (r.ok) return { id, filas: r.valor };
  return r.motivo && vacias.includes(r.motivo) ? { id, filas: [] } : { id, filas: null, fallo: r.error };
}

/** El fallo dicho para una persona: la negativa de Leads con sus palabras; lo demás, sin jerga de la base. */
export function textoDelFallo(r: Pick<Fallo, "motivo" | "error">, lang: "en" | "es", accion: Accion = "guardar"): string {
  return r.motivo ? negativaTexto(r.motivo, lang) : mensajeDeError(r.error, lang, accion);
}
