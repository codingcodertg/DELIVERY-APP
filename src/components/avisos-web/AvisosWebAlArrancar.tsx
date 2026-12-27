"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ponAlDiaEsteNavegador } from "@/components/avisos-web/useAvisosWeb";
import { safeToReload } from "@/lib/app-update";
import { esperaDelReloj, leeMarca, oyeLosToques } from "@/lib/avisos-web/dispositivo";
import { pantallaLibre } from "@/lib/avisos-web/estado";
import { estaEnUnMarco } from "@/lib/mobile-preview";

const libre = () => pantallaLibre({
  pathname: window.location.pathname, recargable: safeToReload(document),
  chatOcupado: !!document.querySelector(".overlay, .chat-mensaje.editando"),
  foco: document.activeElement as (HTMLElement & { value?: string }) | null,
});
const marca = () => { try { return leeMarca(localStorage); } catch { return null; } };

/**
 * Mantiene vivos los avisos de este navegador (ver `ponAlDia`): una vez, en el layout raíz. Se mira al cambiar de ruta (el
 * login entra sin recargar la página), al volver a la pestaña y con un reloj, también con la pestaña detrás de otras: es
 * como se queda abierto el hub todo el día. Y lleva al sitio del aviso que se toca. No pinta nada ni pide permiso nunca.
 */
export function AvisosWebAlArrancar() {
  const ruta = usePathname();
  const router = useRouter();
  useEffect(() => { void ponAlDiaEsteNavegador(); }, [ruta]);

  useEffect(() => {
    let reloj: ReturnType<typeof setTimeout> | undefined;
    let vivo = true;
    // Hasta 20 s de más, distintos en cada pestaña: la primera guarda y las otras ya no tienen que hacerlo.
    const arma = () => {
      reloj = setTimeout(() => { void ponAlDiaEsteNavegador().finally(() => { if (vivo) arma(); }); }, esperaDelReloj(marca(), Date.now()) + Math.random() * 20_000);
    };
    arma();
    const vuelve = () => { if (!document.hidden) void ponAlDiaEsteNavegador(); };
    window.addEventListener("focus", vuelve);
    document.addEventListener("visibilitychange", vuelve);
    return () => {
      vivo = false;
      clearTimeout(reloj);
      window.removeEventListener("focus", vuelve);
      document.removeEventListener("visibilitychange", vuelve);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || estaEnUnMarco(window)) return;
    return oyeLosToques(navigator.serviceWorker, {
      aqui: () => window.location,
      libre,
      ve: (r, conPaso) => { if (conPaso) router.push(r); else router.replace(r); },
    });
  }, [router]);
  return null;
}
