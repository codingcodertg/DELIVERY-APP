"use client";

import type { Mensaje } from "@/lib/chat/contrato";
import type { Icono } from "../Comunes";
import type { Permisos } from "../Mensaje";

/** Una acción de más en el menú de un mensaje (la misma forma que las de Mensaje.tsx). */
export interface AccionDeEncontrar { clave: string; icono: Parameters<typeof Icono>[0]["de"]; texto: string; hace: () => void }

/** HUECO (fase 3, 1B): «Fijar» / «Soltar» y «Guardar para después». Lo rellena su constructor. */
export function useAccionesDeEncontrar(_c: string, _p: Permisos): (m: Mensaje) => AccionDeEncontrar[] {
  return () => [];
}

/** HUECO (fase 3, 1B): sobre el texto de un mensaje, «Fijado» y «Guardado». */
export function MarcasDeEncontrar(_: { m: Mensaje }) {
  return null;
}
