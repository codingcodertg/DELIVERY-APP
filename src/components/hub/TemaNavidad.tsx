"use client";

import { useEffect, useRef } from "react";
import type { TemaActivo } from "@/lib/temas-del-hub";

/* Navidad en el hub (intensidad «fiesta»). TODO es encima: posiciones absolutas/fijas y pointer-events: none. Nada de
 * aquí ocupa sitio en el flujo, así que con el tema apagado o encendido las filas y las tarjetas quedan donde estaban. */

/** 1 · Nieve sobre el fondo azul. Canvas fijo DETRÁS de la tarjeta (va antes en el DOM). Pausa con la pestaña oculta;
 *  con «reducir movimiento» cae más despacio. */
export function NieveDelHub() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    // El dueño la quiere cayendo siempre; con «reducir movimiento» (Windows con animaciones apagadas) cae más despacio.
    const lenta = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0.45 : 1;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let w = 0, h = 0, raf = 0, ultimo = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ajusta = () => {
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    ajusta();
    const n = Math.min(90, Math.round((w * h) / 16000));
    const copos = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, r: 1 + Math.random() * 2.4, v: 18 + Math.random() * 34, d: Math.random() * Math.PI * 2 }));
    const paso = (t: number) => {
      const dt = Math.min(0.05, ultimo ? (t - ultimo) / 1000 : 0);
      ultimo = t;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.beginPath();
      for (const c of copos) {
        c.y += c.v * lenta * dt; c.d += dt; c.x += Math.sin(c.d) * 12 * dt;
        if (c.y > h + 4) { c.y = -4; c.x = Math.random() * w; }
        ctx.moveTo(c.x + c.r, c.y); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      }
      ctx.fill();
      raf = requestAnimationFrame(paso);
    };
    const arranca = () => { if (!raf) { ultimo = 0; raf = requestAnimationFrame(paso); } };
    const para = () => { cancelAnimationFrame(raf); raf = 0; };
    const vis = () => (document.hidden ? para() : arranca());
    window.addEventListener("resize", ajusta);
    document.addEventListener("visibilitychange", vis);
    if (!document.hidden) arranca();
    return () => { para(); window.removeEventListener("resize", ajusta); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return <canvas ref={ref} className="tema-nieve" aria-hidden />;
}

const COLORES = ["#c8102e", "#e8b84a", "#2fbf71", "#4aa3ff"];

/** 2 · Luces colgando del borde de arriba de la tarjeta. Un SVG estirado; las bombillas parpadean por CSS. */
export function LucesDelHub() {
  const n = 16;
  return (
    <svg className="tema-luces" viewBox="0 0 320 26" preserveAspectRatio="none" aria-hidden>
      <path d={"M0 4 " + Array.from({ length: n }, (_, i) => { const x = (i + 0.5) * 320 / n; return `Q${x - 320 / n / 4} 13 ${x} 7`; }).join(" ") + " L320 4"} stroke="#3b4a6b" strokeWidth="1.5" fill="none" vectorEffect="non-scaling-stroke" />
      {Array.from({ length: n }, (_, i) => {
        const x = (i + 0.5) * 320 / n;
        return <ellipse key={i} className="tema-bombilla" style={{ animationDelay: `${(i % 4) * 0.35}s`, color: COLORES[i % 4] }} cx={x} cy={16} rx={3.2} ry={6} fill={COLORES[i % 4]} />;
      })}
    </svg>
  );
}

/** 3 · Gorro de Santa sobre la marca «RTG Hub by iFloor». */
export function GorroDelHub() {
  return (
    <svg className="tema-gorro" viewBox="0 0 26 22" aria-hidden>
      <path d="M2 18 Q8 2 22 6 L18 14 Z" fill="#c8102e" />
      <rect x="0" y="16" width="20" height="5" rx="2.5" fill="#fff" stroke="#ddd" />
      <circle cx="22" cy="6" r="3.2" fill="#fff" stroke="#ddd" />
    </svg>
  );
}

/** 7 · Cuenta regresiva, en la esquina de la tarjeta. */
export function CuentaDelHub({ tema, t }: { tema: Extract<TemaActivo, { id: "navidad" }>; t: (en: string, es: string) => string }) {
  const d = tema.diasQueFaltan;
  if (d <= 0) return <div className="tema-cuenta is-hoy" data-tema-cuenta="0">🎄 {t("Merry Christmas!", "¡Feliz Navidad!")}</div>;
  return (
    <div className="tema-cuenta" data-tema-cuenta={d} aria-label={d === 1 ? t("1 day until Christmas", "Falta 1 día para Navidad") : t(`${d} days until Christmas`, `Faltan ${d} días para Navidad`)}>
      <b>{d}</b>
      <span className="tema-cuenta-largo">{d === 1 ? t("day until Christmas", "día para Navidad") : t("days until Christmas", "días para Navidad")}</span>
      <span className="tema-cuenta-corto">{d === 1 ? t("day 🎄", "día 🎄") : t("days 🎄", "días 🎄")}</span>
    </div>
  );
}

/** El saludo: el nombre de pila. */
export function primerNombre(nombre: string): string {
  return (nombre ?? "").trim().split(/\s+/)[0] || "";
}
