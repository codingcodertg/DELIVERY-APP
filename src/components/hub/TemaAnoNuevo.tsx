"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cuentaDelAnio } from "@/lib/temas-del-hub";

/* Año Nuevo en el hub (26 dic – 5 ene, «fiesta»): fuegos artificiales, confeti dorado y plateado, banderines y gorrito. Como en
 * Navidad, TODO es encima: absoluto/fijo, pointer-events: none, sin ocupar sitio en el flujo. Sin sonido. */

const FUEGOS = [
  ["#ffd76a", "#fff1c4"], // oro
  ["#f4e3bd", "#ffffff"], // champán
  ["#cfd9ee", "#ffffff"], // plata
  ["#ffb59e", "#ffe3d6"], // oro rosa
  ["#8fc4ff", "#e3f1ff"], // azul claro
];
const CONFETI = ["#e8c15a", "#f4e3bd", "#cfd6e4", "#c99a2e"];
/** Topes: con esto, el peor momento son unas 280 figuras por cuadro. */
const MAX_CHISPAS = 240, MAX_CONFETI = 40;
const VIDA_COHETE = 1.1;

type Chispa = { x: number; y: number; vx: number; vy: number; edad: number; vida: number; color: string; r: number; cae: number };
type Cohete = { x: number; y0: number; y1: number; edad: number; tinta: string[] };

/** 1 · Fuegos artificiales y confeti. UN canvas fijo, DETRÁS de la tarjeta (va antes en el DOM y sin z-index): nada cruza
 *  el texto. Los fuegos solo salen donde se ve fondo; si la tarjeta lo tapa todo (teléfono), no se calculan. Pausa con la
 *  pestaña oculta; con «reducir movimiento» todo va más despacio. Sin destellos: cada estallido entra y sale suave. */
export function FuegosDelHub() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ritmo = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0.45 : 1; // el mismo de la nieve
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let w = 0, h = 0, raf = 0, ultimo = 0, falta = 0.2;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const azar = (a: number, b: number) => a + Math.random() * (b - a);
    const uno = <T,>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];
    const ajusta = () => {
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    ajusta();
    const papeles = Array.from({ length: Math.min(MAX_CONFETI, Math.round((w * h) / 24000)) }, () => ({
      x: Math.random() * w, y: Math.random() * h, v: azar(20, 46), giro: azar(0, 6.28), vg: azar(1, 2.4), a: azar(5, 9), b: azar(3, 5), color: uno(CONFETI),
    }));
    let chispas: Chispa[] = [], cohetes: Cohete[] = [];
    let lado = Math.random() < 0.5, color = Math.floor(Math.random() * FUEGOS.length);

    /** Un punto del fondo que se vea alrededor de la tarjeta; null si no queda sitio. Alterna los lados. */
    const sitio = (): { x: number; y: number } | null => {
      const c = cv.parentElement?.querySelector(".auth-card")?.getBoundingClientRect();
      if (!c) return null;
      const MIN = 90;
      const huecos: [number, number, number, number][] = [];
      if (c.left >= MIN) huecos.push([40, c.left - 10, h * 0.1, h * 0.55]);
      if (w - c.right >= MIN) huecos.push([c.right + 10, w - 40, h * 0.1, h * 0.55]);
      if (!huecos.length && c.top >= MIN) huecos.push([50, w - 50, 30, c.top - 20]);
      if (!huecos.length && h - c.bottom >= MIN) huecos.push([50, w - 50, c.bottom + 30, h - 30]);
      if (!huecos.length) return null;
      lado = !lado;
      const [x0, x1, y0, y1] = huecos[lado ? 0 : huecos.length - 1];
      return { x: azar(x0, x1), y: azar(y0, y1) };
    };
    const estalla = ({ x, y1, tinta }: Cohete) => {
      const n = Math.min(MAX_CHISPAS - chispas.length, w < 700 ? 40 : 64);
      const fuerza = azar(190, 290) * (w < 700 ? 0.6 : 1), sauce = Math.random() < 0.35;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + azar(-0.09, 0.09), dentro = i % 3 === 0;
        const v = fuerza * (dentro ? azar(0.3, 0.6) : azar(0.72, 1.04));
        chispas.push({ x, y: y1, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, edad: 0, vida: azar(1.7, 2.3) * (sauce ? 1.3 : 1), color: tinta[dentro ? 1 : 0], r: dentro ? 2 : 2.7, cae: sauce ? 70 : 34 });
      }
    };
    const paso = (t: number) => {
      const dt = Math.min(0.05, ultimo ? (t - ultimo) / 1000 : 0) * ritmo;
      ultimo = t;
      ctx.clearRect(0, 0, w, h);

      for (const p of papeles) {
        p.y += p.v * dt; p.giro += p.vg * dt; p.x += Math.sin(p.giro * 0.7) * 14 * dt;
        if (p.y > h + 8) { p.y = -8; p.x = Math.random() * w; }
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.giro * 0.5); ctx.scale(1, 0.3 + 0.7 * Math.abs(Math.cos(p.giro)));
        ctx.globalAlpha = 0.85; ctx.fillStyle = p.color;
        ctx.fillRect(-p.a / 2, -p.b / 2, p.a, p.b);
        ctx.restore();
      }

      falta -= dt;
      if (falta <= 0) {
        falta = azar(1.1, 2);
        const s = chispas.length < MAX_CHISPAS - 30 ? sitio() : null;
        if (s) cohetes.push({ x: s.x, y0: Math.min(h, s.y + h * 0.4), y1: s.y, edad: 0, tinta: FUEGOS[color++ % FUEGOS.length] });
      }
      ctx.lineCap = "round";
      cohetes = cohetes.filter((c) => {
        c.edad += dt;
        const k = Math.min(1, c.edad / VIDA_COHETE), y = c.y0 + (c.y1 - c.y0) * (1 - (1 - k) ** 2);
        if (k >= 1) { estalla(c); return false; }
        ctx.globalAlpha = 0.6 * (1 - k * 0.7); ctx.strokeStyle = c.tinta[1]; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(c.x, y); ctx.lineTo(c.x, y + 26 * (1 - k) + 3); ctx.stroke();
        return true;
      });
      const freno = Math.exp(-1.5 * dt);
      chispas = chispas.filter((c) => {
        c.edad += dt;
        if (c.edad >= c.vida) return false;
        c.vx *= freno; c.vy = c.vy * freno + c.cae * dt;
        c.x += c.vx * dt; c.y += c.vy * dt;
        const k = c.edad / c.vida;
        const luz = Math.min(1, c.edad / 0.18) * (1 - k) ** 0.6; // entra en 0,18 s: ni un golpe de luz
        ctx.strokeStyle = c.color; ctx.lineWidth = c.r * (1 - k * 0.4);
        ctx.globalAlpha = luz * 0.4; // la estela
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x - c.vx * 0.32, c.y - c.vy * 0.32); ctx.stroke();
        ctx.globalAlpha = luz; // la punta
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x - c.vx * 0.07, c.y - c.vy * 0.07); ctx.stroke();
        return true;
      });
      ctx.globalAlpha = 1;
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
  return <canvas ref={ref} className="tema-fuegos" aria-hidden />;
}

const TELAS = ["#e3b341", "#f3e2bb", "#1f3a68", "#c9d1de"];

/** 2 · Banderines colgando del borde de arriba de la tarjeta (el sitio de las luces de Navidad). */
export function BanderinesDelHub() {
  const n = 16, paso = 320 / n;
  return (
    <svg className="tema-banderines" viewBox="0 0 320 26" preserveAspectRatio="none" aria-hidden>
      {Array.from({ length: n }, (_, i) => {
        const x = (i + 0.5) * paso;
        return <path key={i} className="tema-banderin" style={{ animationDelay: `${(i % 4) * 0.8}s` }} d={`M${x - 7} 7 L${x + 7} 7 L${x} 23 Z`} fill={TELAS[i % 4]} stroke="#b8892b" strokeWidth="1" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
      })}
      <path d="M0 5 Q160 10 320 5" stroke="#b8892b" strokeWidth="1.8" fill="none" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** 3 · Gorrito de fiesta sobre la marca «RTG Hub by iFloor». */
export function GorritoDelHub() {
  return (
    <svg className="tema-gorrito" viewBox="0 0 24 28" aria-hidden>
      <path d="M12 5 L21 25 Q12 28 3 25 Z" fill="#e3b341" stroke="#b8892b" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M9.3 11 L15.9 13.7 L17.2 16.6 L7.9 14.2 Z M6.6 17 L18.9 20.4 L20.2 23.3 L5.3 20 Z" fill="#1f3a68" />
      <circle cx="12" cy="4.6" r="3.4" fill="#f3e2bb" stroke="#b8892b" strokeWidth=".8" />
    </svg>
  );
}

type T = (en: string, es: string) => string;
const dos = (n: number) => String(n).padStart(2, "0");

/** La cuenta al segundo. Hasta que monta es null: se pinta lo que dijo el servidor. A medianoche cambia sola, sin recargar. */
function useCuentaDelAnio(anio: number) {
  const [cuenta, setCuenta] = useState<ReturnType<typeof cuentaDelAnio> | null>(null);
  useEffect(() => {
    let reloj = 0;
    const late = () => {
      const ahora = Date.now();
      setCuenta(cuentaDelAnio(anio, ahora));
      window.clearTimeout(reloj);
      if (!document.hidden) reloj = window.setTimeout(late, 1000 - (ahora % 1000) + 5);
    };
    late();
    document.addEventListener("visibilitychange", late);
    return () => { window.clearTimeout(reloj); document.removeEventListener("visibilitychange", late); };
  }, [anio]);
  return cuenta;
}

/** 4 · En la esquina de la tarjeta (dueño, 2026-12-28): los días que faltan; desde el 30, en vivo al segundo; desde el 1
 *  de enero, el año. Y ese último día, la bola. */
export function AnioDelHub({ anio, faltan, t }: { anio: number; faltan: number; t: T }) {
  const c = useCuentaDelAnio(anio);
  // Hasta que monta, el 30 dice 1 y no 2: es lo que va a decir el reloj.
  const dias = c ? c.dias : faltan === 2 ? 1 : faltan;
  if (c?.enVivo) return (
    <>
      <div className={"tema-anio es-reloj" + (c.diasDelReloj ? " con-dia" : "")} data-tema-anio={anio} data-tema-reloj role="img" aria-label={t(`Countdown to ${anio}`, `Cuenta regresiva para ${anio}`)}>
        {([...(c.diasDelReloj ? [[c.diasDelReloj, t("day", "día"), "d"] as const] : []), [c.horas, "hr", "h"], [c.minutos, "min", "m"], [c.segundos, t("sec", "seg"), "s"]] as const).map(([n, largo, corto]) => (
          <i key={corto}><b>{corto === "d" ? n : dos(n)}</b><span className="tema-reloj-largo">{largo}</span><span className="tema-reloj-corto">{corto}</span></i>
        ))}
      </div>
      {c.conBola && <BolaDelHub anio={anio} caida={c.caida} llego={false} />}
    </>
  );
  if (dias > 0) return (
    <div className="tema-anio" data-tema-anio={anio} data-tema-faltan={dias}>
      <b>{dias}</b>
      <span>{dias === 1 ? t(`day to ${anio}`, `día para ${anio}`) : t(`days to ${anio}`, `días para ${anio}`)}</span>
    </div>
  );
  return (
    <>
      <div className="tema-anio es-anio" data-tema-anio={anio}>
        <b>{anio}</b>
        <span>{t("New Year", "Año Nuevo")}</span>
      </div>
      {c?.conBola && <BolaDelHub anio={anio} caida={1} llego />}
    </>
  );
}

/** La bola de Times Square, en su asta. En la computadora, a la derecha de la tarjeta; en el teléfono, pequeña, en el hueco de los
 *  fuegos dibujados. */
function BolaDelHub({ anio, caida, llego }: { anio: number; caida: number; llego: boolean }) {
  const R = 46, filas = [-0.8, -0.45, 0, 0.45, 0.8];
  return (
    <div className={"tema-bola" + (llego ? " llego" : "")} style={{ "--caida": caida.toFixed(4) } as CSSProperties} data-tema-bola aria-hidden>
      <div className="tema-bola-asta" />
      <svg className="tema-bola-esfera" viewBox="-60 -60 120 120">
        <defs>
          <radialGradient id="tema-bola-luz" cx="35%" cy="30%" r="80%">
            <stop offset="0" stopColor="#fffbe8" /><stop offset=".35" stopColor="#ffd76a" /><stop offset=".75" stopColor="#c99a2e" /><stop offset="1" stopColor="#7d5a12" />
          </radialGradient>
          <clipPath id="tema-bola-corte"><circle r={R} /></clipPath>
        </defs>
        <circle r={R} fill="url(#tema-bola-luz)" />
        <g clipPath="url(#tema-bola-corte)" stroke="#fff6d8" strokeOpacity=".55" strokeWidth="1" fill="none">
          {filas.map((f) => <path key={f} d={`M${-R} ${f * R} Q0 ${f * R + 9} ${R} ${f * R}`} />)}
          {[0, 14, 27, 38].map((rx) => <ellipse key={rx} rx={rx} ry={R} />)}
        </g>
        {[[-20, -22], [12, -30], [28, -4], [-32, 6], [2, 2], [-10, 26], [20, 24]].map(([x, y], i) => (
          <path key={i} className="tema-bola-destello" style={{ animationDelay: `${i * 0.45}s` }} fill="#fff"
            d={`M${x} ${y - 7} L${x + 1.6} ${y - 1.6} L${x + 7} ${y} L${x + 1.6} ${y + 1.6} L${x} ${y + 7} L${x - 1.6} ${y + 1.6} L${x - 7} ${y} L${x - 1.6} ${y - 1.6} Z`} />
        ))}
      </svg>
      <div className="tema-bola-letrero">{anio}</div>
    </div>
  );
}

/** El saludo: «Felices fiestas» hasta medianoche del 31; después, «Feliz Año Nuevo». Con un nombre largo la letra se encoge lo justo
 *  (--largo) en vez de cortarse. */
export function SaludoDeAnioNuevo({ anio, faltan, nombre: n, t }: { anio: number; faltan: number; nombre: string; t: T }) {
  const c = useCuentaDelAnio(anio);
  const antes = c ? !c.llego : faltan > 0;
  const texto = antes ? (n ? t(`Happy holidays, ${n}!`, `¡Felices fiestas, ${n}!`) : t("Happy holidays!", "¡Felices fiestas!"))
    : n ? t(`Happy New Year, ${n}!`, `¡Feliz Año Nuevo, ${n}!`) : t("Happy New Year!", "¡Feliz Año Nuevo!");
  return (
    <>
      <span className={"tema-saludo" + (c?.enVivo ? " con-reloj" : "") + (c?.enVivo && c.diasDelReloj ? " con-dia" : "")} data-tema-saludo style={{ "--largo": texto.length } as CSSProperties}>{texto}</span>
      {!c?.conBola && <FueguitosDelHub />}
    </>
  );
}

/** 5 · Dos fuegos dibujados en el hueco a la derecha de los enlaces. Solo en el teléfono, donde la tarjeta tapa el fondo. */
function FueguitosDelHub() {
  const fuego = (x: number, y: number, r: number, color: string, clase: string) => (
    <g transform={`translate(${x} ${y})`}>
      <g className={clase} stroke={color} strokeWidth="2" strokeLinecap="round">
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2, d = i % 2 ? 0.8 : 1;
          const p = (k: number) => `${(Math.cos(a) * r * k * d).toFixed(1)} ${(Math.sin(a) * r * k * d).toFixed(1)}`;
          return <path key={i} d={`M${p(0.38)} L${p(1)}`} />;
        })}
      </g>
    </g>
  );
  return (
    <svg className="tema-fueguitos" viewBox="0 0 76 70" fill="none" aria-hidden>
      {fuego(48, 27, 24, "#d9a52e", "tema-fueguito")}
      {fuego(18, 52, 14, "#8d9cb8", "tema-fueguito es-dos")}
    </svg>
  );
}
