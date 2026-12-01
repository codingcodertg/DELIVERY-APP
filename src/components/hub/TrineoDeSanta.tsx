"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* Trineo de Santa (tema Navidad): cruza la parte de arriba de la pantalla cada 5–10 min al azar (el primero a los
 * 20–60 s), con globo «Ho ho ho!», cascabeles y jo-jo-jo (archivos CC0 en public/sonidos, ver CREDITOS.txt). Solo suena
 * si la persona está viendo /home (pestaña visible y con foco); si no, pasa en silencio. Encima de todo,
 * pointer-events: none, no mueve nada. Pausa con la pestaña oculta. Silencio recordado en localStorage. */

const CLAVE_SILENCIO = "rtg_trineo_silencio";
const VOL_VOZ = 0.55, VOL_CAMPANAS = 0.35, ADELANTO_CAMPANAS = 0.3, FADE_DESDE = 2.6, FADE_DURA = 1.4;
let voz: HTMLAudioElement | null = null, campanas: HTMLAudioElement | null = null, desbloqueado = false;

function sonidos() {
  if (typeof window === "undefined" || typeof Audio === "undefined") return null;
  if (!voz) { voz = new Audio("/sonidos/santa-hohoho.mp3"); voz.preload = "auto"; }
  if (!campanas) { campanas = new Audio("/sonidos/santa-campanas.mp3"); campanas.preload = "auto"; }
  return { voz, campanas };
}

/** Primer gesto: reproduce en mudo y pausa, así el navegador deja sonar después. */
function desbloquea() {
  if (desbloqueado) return;
  const s = sonidos();
  if (!s) return;
  desbloqueado = true;
  for (const el of [s.voz, s.campanas]) {
    el.muted = true;
    el.play().then(() => { if (el.muted) { el.pause(); el.currentTime = 0; el.muted = false; } }).catch(() => { el.muted = false; desbloqueado = false; });
  }
}

/** Solo suena si la persona está viendo la página principal del hub. */
function estaMirando() {
  return document.visibilityState === "visible" && document.hasFocus() && window.location.pathname === "/home";
}

/** Cascabeles primero, «ho ho ho» 0,3 s después encima, y los cascabeles se apagan suave. */
function suenaJojojo() {
  const s = sonidos();
  if (!s || !desbloqueado || !estaMirando()) return;
  const { voz: v, campanas: c } = s;
  c.pause(); v.pause();
  c.currentTime = 0; v.currentTime = 0;
  c.muted = false; v.muted = false; // si el desbloqueo aún no terminó, que no pause este sonido
  c.volume = VOL_CAMPANAS; v.volume = VOL_VOZ;
  c.play().catch(() => {});
  window.setTimeout(() => { v.play().catch(() => {}); }, ADELANTO_CAMPANAS * 1000);
  window.setTimeout(() => {
    const inicio = performance.now();
    const paso = window.setInterval(() => {
      const k = Math.min(1, (performance.now() - inicio) / (FADE_DURA * 1000));
      c.volume = VOL_CAMPANAS * (1 - k);
      if (k >= 1) { window.clearInterval(paso); c.pause(); }
    }, 50);
  }, FADE_DESDE * 1000);
}

function DibujoTrineo() {
  const reno = (x: number, k: number) => (
    <g key={k} transform={`translate(${x} 0)`}>
      <g className="trineo-reno" style={{ animationDelay: `${k * 0.12}s` }}>
        <ellipse cx="20" cy="34" rx="16" ry="8" fill="#8a5a2b" />
        <path d="M33 30 q6 -8 10 -12" stroke="#8a5a2b" strokeWidth="6" strokeLinecap="round" fill="none" />
        <ellipse cx="45" cy="16" rx="6" ry="4.5" fill="#8a5a2b" />
        <circle cx="50.5" cy="16.5" r="2.4" fill={k === 0 ? "#ff2a2a" : "#3a2414"} />
        <path d="M42 12 l-3 -8 m1.5 4 l-4 -1 M45 12 l2 -8 m-1 4 l4 -2" stroke="#d9b98a" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        <path d="M8 40 l-6 8 M14 41 l-2 9 M28 41 l4 8 M32 39 l7 6" stroke="#6b4320" strokeWidth="3" strokeLinecap="round" />
        <rect x="14" y="27" width="12" height="3" rx="1.5" fill="#c8102e" />
        <circle cx="20" cy="31" r="1.8" fill="#e8b84a" />
      </g>
    </g>
  );
  return (
    <svg viewBox="0 0 330 80" className="trineo-svg" aria-hidden>
      {/* riendas */}
      <path d="M98 44 Q150 36 196 34 Q240 32 280 34" stroke="#e8b84a" strokeWidth="1.4" fill="none" />
      {/* trineo */}
      <g>
        <path d="M6 58 q4 10 16 10 h70 q10 0 14 -6" stroke="#e8b84a" strokeWidth="3" fill="none" strokeLinecap="round" />
        <path d="M14 30 h70 q12 0 14 14 l-4 14 h-74 q-8 -14 -6 -28 z" fill="#c8102e" />
        <path d="M14 30 h70 q12 0 14 14" stroke="#e8b84a" strokeWidth="2.5" fill="none" />
        {/* saco */}
        <ellipse cx="26" cy="24" rx="14" ry="12" fill="#7a4a1e" />
        <rect x="18" y="12" width="8" height="8" fill="#2fbf71" /><rect x="28" y="10" width="7" height="9" fill="#4aa3ff" />
        {/* Santa */}
        <circle cx="62" cy="22" r="13" fill="#c8102e" />
        <circle cx="64" cy="8" r="7" fill="#f5c9a8" />
        <path d="M57 10 q7 13 14 0 q-2 8 -7 9 q-5 -1 -7 -9" fill="#fff" />
        <circle cx="66" cy="6.5" r="1" fill="#222" />
        <path d="M57 4 q6 -12 15 -2 l2 6 z" fill="#c8102e" />
        <rect x="55" y="2" width="18" height="3.5" rx="1.75" fill="#fff" />
        <circle cx="76" cy="9" r="2.4" fill="#fff" />
        <rect x="50" y="27" width="24" height="4" fill="#222" />
        <path d="M72 20 l22 18" stroke="#c8102e" strokeWidth="5" strokeLinecap="round" />
      </g>
      {[104, 160, 216, 272].map((x, k) => reno(x, 3 - k))}
    </svg>
  );
}

type Vuelo = { id: number; derecha: boolean; top: number };

export function TrineoDeSanta({ t }: { t: (en: string, es: string) => string }) {
  const [vuelo, setVuelo] = useState<Vuelo | null>(null);
  const [silencio, setSilencio] = useState(false);
  const silencioRef = useRef(false);
  const capa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = localStorage.getItem(CLAVE_SILENCIO) === "1";
    setSilencio(s); silencioRef.current = s;
  }, []);

  const lanza = useCallback(() => {
    setVuelo({ id: Date.now(), derecha: Math.random() < 0.5, top: 4 + Math.random() * 14 });
  }, []);

  // Desbloquea el audio con el primer gesto.
  useEffect(() => {
    const abre = () => desbloquea();
    const ev = ["pointerdown", "keydown", "touchstart"] as const;
    ev.forEach((e) => window.addEventListener(e, abre, { passive: true }));
    return () => ev.forEach((e) => window.removeEventListener(e, abre));
  }, []);

  // Agenda: primero a los 20–60 s, luego cada 5–10 min. Con la pestaña oculta el reloj se para.
  useEffect(() => {
    let falta = (20 + Math.random() * 40) * 1000;
    if (process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).get("trineo") === "1") falta = 800;
    let id = 0, desde = 0;
    const arma = () => { desde = Date.now(); id = window.setTimeout(() => { lanza(); falta = (300 + Math.random() * 300) * 1000; arma(); }, falta); };
    const vis = () => {
      if (document.hidden) { clearTimeout(id); falta = Math.max(1000, falta - (Date.now() - desde)); }
      else arma();
    };
    if (!document.hidden) arma();
    document.addEventListener("visibilitychange", vis);
    return () => { clearTimeout(id); document.removeEventListener("visibilitychange", vis); };
  }, [lanza]);

  // El vuelo en sí.
  useEffect(() => {
    const el = capa.current;
    if (!vuelo || !el) return;
    if (!silencioRef.current) suenaJojojo();
    const lento = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 1.6 : 1;
    const ancho = el.offsetWidth, vw = window.innerWidth;
    const [a, b] = vuelo.derecha ? [-ancho - 20, vw + 20] : [vw + 20, -ancho - 20];
    const n = 8, frames: Keyframe[] = [];
    for (let i = 0; i <= n; i++) {
      const x = a + (b - a) * (i / n);
      const y = Math.sin(i / n * Math.PI * 3) * 14 - Math.sin(i / n * Math.PI) * 20;
      frames.push({ transform: `translate(${x}px, ${y}px)` });
    }
    const anim = el.animate(frames, { duration: 7000 * lento, easing: "linear", fill: "forwards" });
    anim.onfinish = () => setVuelo(null);
    return () => anim.cancel();
  }, [vuelo]);

  const cambiaSilencio = () => {
    const s = !silencio;
    setSilencio(s); silencioRef.current = s;
    localStorage.setItem(CLAVE_SILENCIO, s ? "1" : "0");
    if (!s) desbloquea();
  };

  return (
    <>
      <button type="button" className="trineo-silencio" onClick={cambiaSilencio} data-trineo-silencio={silencio ? "1" : "0"}
        title={silencio ? t("Santa's sound is off — click to turn on", "Sonido de Santa apagado — clic para encender") : t("Mute Santa's sound", "Silenciar a Santa")}
        aria-label={silencio ? t("Turn Santa's sound on", "Encender sonido de Santa") : t("Mute Santa's sound", "Silenciar a Santa")}>
        {silencio ? "🔕" : "🔔"}
      </button>
      {vuelo && (
        <div key={vuelo.id} ref={capa} className={"trineo" + (vuelo.derecha ? "" : " is-izq")} style={{ top: `${vuelo.top}vh` }} aria-hidden data-trineo>
          <div className="trineo-globo">Ho ho ho!</div>
          <DibujoTrineo />
        </div>
      )}
    </>
  );
}
