import { leeToque } from "./toque";

/** Lo que se enseña de un aviso que llegó con la app delante: su texto y nada más. `null`: no hay qué enseñar. */
export interface AvisoDelante { titulo: string; cuerpo: string; crudo: unknown; abre: boolean }

const texto = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");

/** `aqui`: la conversación del chat que se está viendo, si se ve una. De esa no hace falta avisar. */
export function avisoDelante(crudo: unknown, aqui: { pathname: string; search: string }): AvisoDelante | null {
  const n = crudo as { title?: unknown; body?: unknown } | null | undefined;
  const titulo = texto(n?.title, 80), cuerpo = texto(n?.body, 240);
  if (!titulo && !cuerpo) return null;
  const t = leeToque({ notification: crudo });
  if (t?.tipo === "chat" && aqui.pathname === "/home/chat"
    && new URL(t.ruta, "https://x").searchParams.get("c") === new URLSearchParams(aqui.search).get("c")) return null;
  return { titulo: titulo || "iFloor", cuerpo, crudo, abre: !!t };
}

/** Un toque corto. Si el teléfono no deja sonar a la página, queda el aviso a la vista. */
export function suena(): void {
  try {
    const ctx = new AudioContext();
    const ahora = ctx.currentTime;
    [660, 880].forEach((hz, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ahora + i * 0.16;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 0.32);
    });
    setTimeout(() => { void ctx.close().catch(() => {}); }, 1200);
    navigator.vibrate?.(200);
  } catch { /* sin audio */ }
}
