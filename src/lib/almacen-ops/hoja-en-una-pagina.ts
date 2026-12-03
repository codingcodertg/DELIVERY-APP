"use client";
import { useEffect } from "react";

/**
 * La hoja de aprobación de merma SIEMPRE en una sola hoja (el dueño, 2026-12-03: «necesito que salgan en una misma hoja,
 * siempre la firma te la manda a una segunda hoja»). Antes de imprimir se mide la hoja al ancho del papel (carta
 * apaisada, menos los 12 mm de margen del cuerpo por lado) y, si no cabe a lo alto, se encoge con `--hoja-zoom` lo
 * justo para que tabla, total y firmas queden en la misma página. Si ya cabe, no se toca.
 */
const ANCHO_PX = 965; // 11 in − 24 mm a 96 ppp
const ALTO_PX = 700; // 8.5 in − 24 mm (725 px) con holgura

export function escalaParaUnaHoja(alto: number, maxAlto = ALTO_PX): number {
  if (!(alto > maxAlto)) return 1;
  return Math.max(0.4, Math.floor((maxAlto / alto) * 100) / 100);
}

export function useHojaEnUnaPagina(): void {
  useEffect(() => {
    const antes = () => {
      document.querySelectorAll<HTMLElement>(".hoja-aprobacion").forEach((el) => {
        const anchoPrevio = el.style.width;
        el.style.setProperty("--hoja-zoom", "1");
        el.style.width = ANCHO_PX + "px";
        const alto = el.scrollHeight;
        el.style.width = anchoPrevio;
        el.style.setProperty("--hoja-zoom", String(escalaParaUnaHoja(alto)));
      });
    };
    const despues = () => document.querySelectorAll<HTMLElement>(".hoja-aprobacion").forEach((el) => el.style.removeProperty("--hoja-zoom"));
    window.addEventListener("beforeprint", antes);
    window.addEventListener("afterprint", despues);
    return () => { window.removeEventListener("beforeprint", antes); window.removeEventListener("afterprint", despues); };
  }, []);
}

/** Para páginas de servidor: solo instala el ajuste. */
export function HojaEnUnaPagina(): null { useHojaEnUnaPagina(); return null; }
