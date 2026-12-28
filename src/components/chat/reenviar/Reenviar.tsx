"use client";

import type { Mensaje } from "@/lib/chat/contrato";

/** ¿Tiene sentido reenviarlo? Lo mira el botón «Reenviar» del mensaje. PROVISIONAL: lo escribe el constructor de reenviar. */
export const sePuedeReenviar = (m: Mensaje): boolean => m.tipo !== "sistema" && m.borrado_en === null;

/** El diálogo de reenviar un mensaje. PROVISIONAL (no pinta nada): lo escribe el constructor de reenviar. */
export function Reenviar(_p: { m: Mensaje; onCerrar: () => void }) {
  return null;
}
