"use client";

import "./bot.css";
import { avisoDelBot, fraseDelBot, renglonesDelResumen, type AvisoDelBot } from "@/lib/chat/bot";
import type { Mensaje } from "@/lib/chat/contrato";
import { textoVisible } from "@/lib/chat/registros";
import type { Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";

/** Lo que cambia en un mensaje de iFloor: su dibujo, la marca BOT, la frase en el idioma de quien lee y los números del resumen. */

/** El texto que se pinta y se copia. El de iFloor sale de su clave; el de una persona, tal cual. */
export function textoQueSeLee(m: Mensaje, t: Traduce): string {
  const a = avisoDelBot(m);
  return a ? fraseDelBot(a, t) : textoVisible(m);
}

export const FotoDelBot = () => (
  <span aria-hidden className="chat-foto chat-foto-bot">
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <path d="M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 8V4M9 12.500v2M15 12.500v2" />
    </svg>
  </span>
);
export const MarcaDeBot = () => <span className="chat-marca-bot">BOT</span>;

export function ResumenDelBot({ a }: { a: AvisoDelBot | null }) {
  const { t } = usePrefs();
  if (!a || !("cuentas" in a)) return null;
  return <dl className="chat-resumen-bot">{renglonesDelResumen(a, t).map((r) => <div key={r.clave}><dt>{r.texto}</dt><dd>{r.n}</dd></div>)}</dl>;
}
