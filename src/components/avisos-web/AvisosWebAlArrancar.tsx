"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { ponAlDiaEsteNavegador } from "@/components/avisos-web/useAvisosWeb";

/**
 * Mantiene vivos los avisos de este navegador (ver `ponAlDia`): una vez, en el layout raíz. Se mira al cambiar de ruta y
 * no solo al cargar porque el login entra sin recargar la página. No pinta nada ni pide permiso nunca.
 */
export function AvisosWebAlArrancar() {
  const ruta = usePathname();
  useEffect(() => { void ponAlDiaEsteNavegador(); }, [ruta]);
  return null;
}
