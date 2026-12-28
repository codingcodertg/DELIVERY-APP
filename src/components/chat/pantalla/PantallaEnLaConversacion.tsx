"use client";

import { useEffect, useRef, useState } from "react";
import { EVENTO_ENSENANZA } from "@/lib/boton-general";
import type { QuePuede } from "@/lib/chat/pantalla";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Fallo, useEntorno } from "../Comunes";
import type { FalloAlEmpezar, PorQueFallo } from "./motor";
import { usePantalla } from "./registro";
import { motorDePantalla, quePuedoAqui } from "./usePantalla";
import "./pantalla.css";

const IconoDePantalla = () => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
    <path d="M3.500 5h17v11h-17zM9 20h6M12 16v4M12 13V8M9.500 10.200 12 8l2.500 2.200" />
  </svg>
);

/** En el servidor y al primer pintado no se sabe qué aparato es: no sale nada. */
function useQuePuedo(): QuePuede {
  const [que, setQue] = useState<QuePuede>("nada");
  useEffect(() => {
    const mira = () => setQue(quePuedoAqui());
    mira();
    window.addEventListener(EVENTO_ENSENANZA, mira);
    return () => window.removeEventListener(EVENTO_ENSENANZA, mira);
  }, []);
  return que;
}

/** El botón de la cabecera. No sale en un teléfono, en modo enseñanza ni donde no puedo escribir. */
export function BotonDeCompartir({ c, donde }: { c: string; donde: string }) {
  const { t } = usePrefs();
  const { avisa, nombreDe } = useEntorno();
  const que = useQuePuedo();
  const { presento, abiertas } = usePantalla();
  const [pregunta, setPregunta] = useState(false);
  if (que !== "compartir" && que !== "actualizar") return null;
  const otro = abiertas.get(c), aqui = presento?.c === c;
  const rotulo = aqui ? t("You are sharing your screen here", "Ya estás compartiendo tu pantalla aquí")
    : presento ? t("You are already sharing in another conversation", "Ya estás compartiendo en otra conversación")
    : otro ? t(`${nombreDe(otro.quien)} is already sharing`, `${nombreDe(otro.quien)} ya está compartiendo`)
    : t("Share your screen", "Compartir pantalla");
  return (
    <>
      <button type="button" className="chat-icono" aria-label={rotulo} title={rotulo} disabled={!!presento || !!otro}
        onClick={() => { if (que === "actualizar") avisa(t("To share your screen, update the iFloor app for Windows, or use the browser.", "Para compartir tu pantalla, actualiza la app iFloor de Windows o usa el navegador.")); else setPregunta(true); }}><IconoDePantalla /></button>
      {pregunta && <AntesDeCompartir c={c} donde={donde} onCerrar={() => setPregunta(false)} />}
    </>
  );
}

function AntesDeCompartir({ c, donde, onCerrar }: { c: string; donde: string; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { nombreDe } = useEntorno();
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState<Exclude<FalloAlEmpezar, "cancelado"> | null>(null);
  const textos = {
    "no-se-pudo": t("The screen could not be captured. Try another window.", "No se pudo tomar la pantalla. Prueba con otra ventana."),
    "sin-permiso": t("You can't share your screen in this conversation.", "No puedes compartir tu pantalla en esta conversación."),
    "sin-conexion": t("No connection. Try again.", "Sin conexión. Inténtalo otra vez."),
    "ya-hay": t("Someone is already sharing here.", "Alguien ya está compartiendo aquí."),
  };
  const elige = async () => {
    setOcupado(true); setFallo(null);
    const r = await motorDePantalla().comparte(c, donde, nombreDe);
    setOcupado(false);
    if (r === null) onCerrar(); else if (r !== "cancelado") setFallo(r);
  };
  return (
    <Dialogo titulo={t("Share your screen", "Compartir pantalla")} onCerrar={onCerrar} clase="estrecho">
      <p>{t(`Members of ${donde} will be able to watch. They see everything in what you choose, including notifications and customer data.`, `Los miembros de ${donde} podrán mirar. Verán todo lo que salga en lo que elijas, también avisos y datos de clientes.`)}</p>
      <p className="chat-nota">{t("Choose one window instead of the whole screen if you can. It isn't recorded, and nobody can control your computer.", "Si puedes, elige una ventana y no la pantalla entera. No se graba y nadie puede manejar tu computadora.")}</p>
      <Fallo texto={fallo && textos[fallo]} />
      <div className="chat-dialogo-pie">
        <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-primary" data-foco disabled={ocupado} onClick={() => void elige()}>{t("Choose what to share", "Elegir qué compartir")}</button>
      </div>
    </Dialogo>
  );
}

/** Debajo de la cabecera: que alguien comparte, y su pantalla si la estoy mirando. Al salir de la conversación se deja de mirar. */
export function PantallaEnLaConversacion({ c }: { c: string }) {
  const { t } = usePrefs();
  const { nombreDe } = useEntorno();
  const que = useQuePuedo();
  const { abiertas, miro } = usePantalla();
  useEffect(() => { if (que !== "nada") return motorDePantalla().oye(); }, [que]);
  useEffect(() => () => { if (que !== "nada" && motorDePantalla().estado().miro?.c === c) motorDePantalla().dejaDeMirar(); }, [que, c]);
  if (que === "nada") return null;
  const a = abiertas.get(c);
  const m = miro?.c === c ? miro : null;
  if (m && m.fase !== "fallo" && m.fase !== "termino") return <Visor key={m.s} nombre={nombreDe(m.quien)} video={m.video} fase={m.fase} />;
  if (!a && !m) return null;
  const porQue: Record<PorQueFallo, string> = {
    red: t("This network doesn't allow a direct connection. Try from another network, for example a phone's hotspot.", "Esta red no deja conectar directo. Prueba desde otra red, por ejemplo la de un teléfono."),
    "sin-respuesta": t("The other computer didn't answer. Try again.", "La otra computadora no contestó. Inténtalo otra vez."),
    lleno: t("Four people are already watching, which is the limit.", "Ya hay cuatro personas mirando, que es el máximo."),
  };
  const quien = nombreDe(a?.quien ?? m!.quien);
  return (
    <div className="pantalla-aviso" role="status">
      <IconoDePantalla />
      <p>
        {a ? t(`${quien} is sharing their screen.`, `${quien} está compartiendo su pantalla.`) : t(`${quien} stopped sharing.`, `${quien} dejó de compartir.`)}
        {a && m?.fase === "fallo" && m.por && <> <strong>{porQue[m.por]}</strong></>}
      </p>
      {a ? <button type="button" className="btn btn-primary" onClick={() => motorDePantalla().mira(c)}>{m?.fase === "fallo" ? t("Try again", "Reintentar") : t("Watch screen", "Ver pantalla")}</button>
        : <button type="button" className="btn btn-ghost" onClick={() => motorDePantalla().dejaDeMirar()}>{t("OK", "Entendido")}</button>}
    </div>
  );
}

function Visor({ nombre, video, fase }: { nombre: string; video: MediaStream | null; fase: "conectando" | "viendo" | "reconectando" }) {
  const { t } = usePrefs();
  const caja = useRef<HTMLElement>(null);
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (el.current && el.current.srcObject !== video) { el.current.srcObject = video; if (video) void el.current.play().catch(() => undefined); } }, [video]);
  const grande = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void caja.current?.requestFullscreen?.().catch(() => undefined); };
  return (
    <section ref={caja} className="pantalla-visor" aria-label={t(`${nombre}'s screen`, `Pantalla de ${nombre}`)}>
      <header>
        <strong>{t(`${nombre}'s screen`, `Pantalla de ${nombre}`)}</strong>
        <button type="button" className="btn btn-ghost" onClick={grande}>{t("Full screen", "Pantalla completa")}</button>
        <button type="button" className="btn btn-ghost" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); motorDePantalla().dejaDeMirar(); }}>{t("Stop watching", "Dejar de ver")}</button>
      </header>
      <div className="pantalla-video">
        <video ref={el} autoPlay playsInline muted onDoubleClick={grande} />
        {fase !== "viendo" && <p role="status">{fase === "conectando" ? t("Connecting…", "Conectando…") : t("The connection dropped. Reconnecting…", "Se cortó la conexión. Reconectando…")}</p>}
      </div>
    </section>
  );
}
