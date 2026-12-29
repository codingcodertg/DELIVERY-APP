"use client";

import { useCallback, useSyncExternalStore } from "react";
import { creaFijados, creaGuardados, type FijadosDe, type Guardados, type LibretaDeFijados, type LibretaDeGuardados } from "@/lib/chat/encontrar";
import { fuenteDelChat } from "@/lib/chat/fuente";

/** Una por pestaña y persona: si en esta pestaña entra otra, no hereda lo que leyó la anterior. */
let libretas: { yo: string; fijados: LibretaDeFijados; guardados: LibretaDeGuardados } | null = null;
export function libretasDe(yo: string) {
  if (libretas?.yo !== yo) {
    libretas = {
      yo,
      fijados: creaFijados({ fijados: (c) => fuenteDelChat().fijados(c), fijar: (id, si) => fuenteDelChat().fijar(id, si) }, yo),
      guardados: creaGuardados({ guardados: (o) => fuenteDelChat().guardados(o), guardar: (id, si) => fuenteDelChat().guardar(id, si), guardadoHecho: (id, h) => fuenteDelChat().guardadoHecho(id, h) }),
    };
  }
  return libretas;
}

/** Mirar no lee nada: quien lee es la tira (fijados) y las acciones de la conversación (guardados). */
export function useFijadosDe(yo: string, c: string): FijadosDe {
  const { fijados } = libretasDe(yo);
  const mira = useCallback(() => fijados.mira(c), [fijados, c]);
  return useSyncExternalStore(fijados.oye, mira, mira);
}
export function useGuardados(yo: string): Guardados {
  const { guardados } = libretasDe(yo);
  return useSyncExternalStore(guardados.oye, guardados.mira, guardados.mira);
}
