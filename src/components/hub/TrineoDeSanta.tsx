"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* Trineo de Santa (tema Navidad): cruza la parte de arriba de la pantalla cada 5–10 min al azar (el primero a los
 * 20–60 s), con globo «Ho ho ho!» y un jo-jo-jo sintetizado con Web Audio (sin archivos). Encima de todo,
 * pointer-events: none, no mueve nada. Pausa con la pestaña oculta. Silencio recordado en localStorage. */

const CLAVE_SILENCIO = "rtg_trineo_silencio";
let ctxAudio: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctxAudio) {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    try { ctxAudio = new C(); } catch { return null; }
  }
  return ctxAudio;
}

/** «Ho ho ho»: tres golpes de voz grave (sierra filtrada con formantes de la «o») y cascabeles. */
function suenaJojojo() {
  const ac = audio();
  if (!ac || ac.state !== "running") return; // bloqueado: el trineo pasa en silencio
  const t0 = ac.currentTime + 0.05;
  const salida = ac.createGain();
  salida.gain.value = 0.35;
  salida.connect(ac.destination);
  for (let i = 0; i < 3; i++) {
    const t = t0 + i * 0.42;
    const osc = ac.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(i === 2 ? 95 : 115, t + 0.3);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(1, t + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    // «h» al empezar: un soplo de ruido corto
    const ruido = ac.createBufferSource();
    const buf = ac.createBuffer(1, Math.round(ac.sampleRate * 0.06), ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let k = 0; k < d.length; k++) d[k] = (Math.random() * 2 - 1) * (1 - k / d.length) * 0.4;
    ruido.buffer = buf;
    for (const [f, q, g] of [[450, 6, 1], [800, 8, 0.5], [2600, 10, 0.08]] as const) {
      const bp = ac.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = f; bp.Q.value = q;
      const gg = ac.createGain(); gg.gain.value = g;
      osc.connect(bp); bp.connect(gg); gg.connect(env);
      if (f === 800) ruido.connect(bp);
    }
    env.connect(salida);
    osc.start(t); osc.stop(t + 0.36);
    ruido.start(t - 0.02);
  }
  // Cascabeles: pitidos agudos cortos al azar
  for (let i = 0; i < 14; i++) {
    const t = t0 + 1.35 + i * 0.09 + Math.random() * 0.04;
    const o = ac.createOscillator();
    o.type = "triangle";
    o.frequency.value = 2400 + Math.random() * 1600;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g); g.connect(salida);
    o.start(t); o.stop(t + 0.16);
  }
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
    const abre = () => { const ac = audio(); if (ac && ac.state === "suspended") void ac.resume(); };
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
    if (!s) { const ac = audio(); if (ac && ac.state === "suspended") void ac.resume(); }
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
