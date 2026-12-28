"use client";

import { useEffect } from "react";
import { contestaSiEstaOcupada, vigilaLaIdentidad } from "@/lib/identidad-de-la-pestana";
import { pestanaOcupada } from "@/lib/pestana-ocupada";

/** La cookie de sesión de supabase-js, por el proyecto (`sb-<ref>-auth-token`). */
function claveDeLaSesion(): string | null {
  try { return `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token`; } catch { return null; }
}

// Al cargar el módulo y no al montar: la identidad de la página es la de cuando nace, y ninguna escritura sale antes que esto.
const clave = typeof window === "undefined" || process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? null : claveDeLaSesion();
if (clave) vigilaLaIdentidad(clave);

/** Todas las pestañas son de la misma persona. Las reglas, en `identidad-de-la-pestana`. */
export function VigilaLaIdentidad() {
  useEffect(() => contestaSiEstaOcupada(() => pestanaOcupada(false)), []);
  return null;
}
