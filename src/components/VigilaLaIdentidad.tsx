"use client";

import { useEffect } from "react";
import { claveDeLaSesion, contestaSiEstaOcupada, vigilaLaIdentidad } from "@/lib/identidad-de-la-pestana";
import { pestanaOcupada } from "@/lib/pestana-ocupada";

// Al cargar el módulo y no al montar: la identidad de la página es la de cuando nace, y ninguna escritura sale antes que esto.
const clave = typeof window === "undefined" || process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? null : claveDeLaSesion();
if (clave) vigilaLaIdentidad(clave);

/** Todas las pestañas son de la misma persona. Las reglas, en `identidad-de-la-pestana`. */
export function VigilaLaIdentidad() {
  useEffect(() => contestaSiEstaOcupada(() => pestanaOcupada(false)), []);
  return null;
}
