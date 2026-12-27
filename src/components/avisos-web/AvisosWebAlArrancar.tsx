"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ponAlDiaEsteNavegador, quienEntro } from "@/components/avisos-web/useAvisosWeb";
import { safeToReload } from "@/lib/app-update";
import { esperaDelReloj, leeMarca, oyeLosToques } from "@/lib/avisos-web/dispositivo";
import { leeDestino, MIRADAS_MS, queHacerCon, tomaDestino } from "@/lib/avisos-web/destino-guardado";
import { dejaPaso, pantallaLibre } from "@/lib/avisos-web/estado";
import { estaEnUnMarco } from "@/lib/mobile-preview";

const libre = () => pantallaLibre({
  pathname: window.location.pathname, recargable: safeToReload(document),
  chatOcupado: !!document.querySelector(".overlay, .chat-mensaje.editando"),
  foco: document.activeElement as (HTMLElement & { value?: string }) | null,
});
const marca = () => { try { return leeMarca(localStorage); } catch { return null; } };

/** La dirección con la que cargó la página, antes de que la app la cambie. */
const carga = () => ({ url: performance.getEntriesByType("navigation")[0]?.name ?? "", t: performance.timeOrigin });

/** El respaldo de un toque que no llegó a su pantalla. Casi siempre no hay nada guardado, y no pasa de leerlo. */
async function miraElDestino(ve: (ruta: string, conPaso: boolean) => void): Promise<void> {
  const g = await leeDestino();
  if (!g) return;
  const quien = await quienEntro();
  if (document.hidden) return;
  const que = queHacerCon(g, { ahora: Date.now(), quien, aqui: window.location, carga: carga(), libre: libre() });
  if (que === "espera") return;
  if ((await tomaDestino(g)) && que !== "borra") ve(que.ve, dejaPaso(que.ve, window.location));
}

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
      atendido: () => { void leeDestino().then((g) => g && tomaDestino(g)); },
    });
  }, [router]);

  // Al arrancar, al cambiar de ruta (el inicio de sesión) y al ponerse delante.
  useEffect(() => {
    if (!("serviceWorker" in navigator) || estaEnUnMarco(window)) return;
    let relojes: ReturnType<typeof setTimeout>[] = [];
    const mira = () => {
      relojes.forEach(clearTimeout);
      relojes = document.hidden ? [] : MIRADAS_MS.map((ms) => setTimeout(() => { void miraElDestino((r, conPaso) => { if (conPaso) router.push(r); else router.replace(r); }); }, ms));
    };
    mira();
    window.addEventListener("focus", mira);
    window.addEventListener("pageshow", mira);
    document.addEventListener("visibilitychange", mira);
    return () => {
      relojes.forEach(clearTimeout);
      window.removeEventListener("focus", mira);
      window.removeEventListener("pageshow", mira);
      document.removeEventListener("visibilitychange", mira);
    };
  }, [ruta, router]);
  return null;
}
