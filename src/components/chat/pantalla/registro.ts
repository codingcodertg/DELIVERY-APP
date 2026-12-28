"use client";

import { useSyncExternalStore } from "react";
import type { EstadoDePantalla, Motor } from "./motor";

/**
 * El motor de esta página, si ya existe. Aparte y sin importar nada más que tipos: la barra va en el layout raíz, y con esto las
 * páginas que nunca abren el chat no cargan ni el motor ni la fuente del chat.
 */
let motor: Motor | null = null;
const esperan = new Set<() => void>();
const NADA: EstadoDePantalla = { presento: null, miro: null, abiertas: new Map(), pare: null };

export const motorActual = (): Motor | null => motor;
export function registraMotor(m: Motor): Motor {
  motor = m;
  for (const f of [...esperan]) f();
  return m;
}
function suscribe(f: () => void) {
  let deja = motor?.suscribe(f);
  const nace = () => { deja ??= motor?.suscribe(f); f(); };
  esperan.add(nace);
  return () => { esperan.delete(nace); deja?.(); };
}
export const usePantalla = (): EstadoDePantalla => useSyncExternalStore(suscribe, () => motor?.estado() ?? NADA, () => NADA);
