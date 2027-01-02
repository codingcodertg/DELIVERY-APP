"use client";

import "./hablar.css";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccionEnElMenu } from "@/components/AccionEnElMenu";
import { queChatToca } from "@/components/chat/entrada/useEntradaDelChat";
import { enElChat } from "@/lib/chat/entrada";
import { usePrefs } from "@/lib/prefs";
import type { Delivery, Settings } from "@/lib/types";

/** El cuadro se baja al abrirlo, no con cada orden. */
const TarjetaDeHablar = dynamic(() => import("./TarjetaDeHablar").then((m) => m.TarjetaDeHablar));

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const VALE_MS = 10 * 60000;
let sabido: { yo: string; en: number; puedo: Promise<boolean> } | null = null;
/** ¿Usa esta persona el chat nuevo? Se pregunta al abrir la primera orden y se guarda diez minutos; un «no se sabe» no se guarda. */
function usaElChat(yo: string): Promise<boolean> {
  if (sabido?.yo === yo && Date.now() - sabido.en < VALE_MS) return sabido.puedo;
  const mio = { yo, en: Date.now(), puedo: Promise.resolve(false) };
  mio.puedo = queChatToca().then((r) => {
    if ((!r || r.modo === "sin-saber") && sabido === mio) sabido = null;
    // Dentro de «Cambiar usuario» la sesión no es la de la ficha, y la base contesta que no.
    return !!r && (LOCAL_MODE || r.yo === yo) && (r.modo === "rapida" || r.modo === "ensayo");
  });
  sabido = mio;
  return mio.puedo;
}

/**
 * «Hablar de esto», en la cabecera de la ficha de una orden: escribirle a su vendedor (u otra persona o canal) con la orden puesta.
 * No sale a quien no usa el chat nuevo, ni en la ficha que se abrió desde el propio chat. Nada se envía hasta pulsar Enviar.
 */
export function HablarDeEsto({ orden, stores, yo }: { orden: Delivery; stores: Settings["stores"]; yo: string }) {
  const { t } = usePrefs();
  const [puedo, setPuedo] = useState(false);
  const [abierta, setAbierta] = useState(false);
  /** Lo escrito sobrevive a cerrar el cuadro mientras siga abierta la orden. */
  const [texto, setTexto] = useState("");
  const boton = useRef<HTMLButtonElement>(null);
  const sale = !enElChat(usePathname()) && !orden.is_training;
  useEffect(() => {
    if (!sale) return;
    let vivo = true;
    void usaElChat(yo).then((x) => { if (vivo) setPuedo(x); });
    return () => { vivo = false; };
  }, [sale, yo]);
  if (!sale || !puedo) return null;
  const dice = t("Talk about this", "Hablar de esto");
  return (
    <>
      <AccionEnElMenu id="hablar" texto={`💬 ${dice}`} titulo={t("Send a chat message about this order", "Escribir en el chat sobre esta orden")} alPulsar={() => setAbierta(true)}>
      <button ref={boton} type="button" className="btn btn-ghost btn-sm hablar-boton" aria-label={dice} title={t("Send a chat message about this order", "Escribir en el chat sobre esta orden")} onClick={() => setAbierta(true)}>
        <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d="M5 5h14v10h-8l-4 4v-4H5zM9 9h6M9 12h4" /></svg>
        <span>{dice}</span>
      </button>
      </AccionEnElMenu>
      {abierta && <TarjetaDeHablar orden={orden} stores={stores} texto={texto} onTexto={setTexto} onCerrar={() => { setAbierta(false); boton.current?.focus(); }} />}
    </>
  );
}
