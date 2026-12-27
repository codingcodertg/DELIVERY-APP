"use client";

import "./archivos.css";
import { useEffect, useRef, useState } from "react";
import { huecoDeFoto, rejilla, separaFotos } from "@/lib/chat/adjuntos-de-pantalla";
import type { Adjunto, FuenteDelChat } from "@/lib/chat/contrato";
import { usePrefs } from "@/lib/prefs";
import { Icono } from "../Comunes";
import type { PropsDeAdjuntosDelMensaje } from "../HuecosDeLaParte2";
import { bytesDe } from "./bytes";
import { IconoDeArchivo, NombreDeArchivo } from "./Ficha";
import { useDescarga, useFoto } from "./useBytes";
import { VisorDeFotos } from "./VisorDeFotos";

/** Los archivos de un mensaje: las fotos a la vista (en rejilla si son varias) y el resto como fichas que se descargan. */
export function AdjuntosDelMensaje({ mensajeId, adjuntos, fuente, hay = true }: PropsDeAdjuntosDelMensaje & { hay?: boolean }) {
  const { t } = usePrefs();
  const caja = useRef<HTMLDivElement>(null);
  const [viendo, setViendo] = useState<string | null>(null);
  const ya = useYaSeVio(caja, hay && adjuntos.length > 0);
  if (!hay || !adjuntos.length) return null;
  const { fotos, otros } = separaFotos(adjuntos);
  const { columnas, aLaVista, resto } = rejilla(fotos.length);
  return (
    <div ref={caja} className="chat-adjuntos" data-adjuntos-de={mensajeId}>
      {fotos.length > 0 && (
        <div className={"chat-fotos columnas-" + columnas} role="group" aria-label={fotos.length === 1 ? t("Photo", "Foto") : t(`${fotos.length} photos`, `${fotos.length} fotos`)}>
          {fotos.slice(0, aLaVista).map((a, i) => (
            <FotoDelMensaje key={a.id} a={a} fuente={fuente} ya={ya} sola={fotos.length === 1} resto={i === aLaVista - 1 ? resto : 0} onVer={() => setViendo(a.id)} />
          ))}
        </div>
      )}
      {otros.map((a) => <FichaDelMensaje key={a.id} a={a} fuente={fuente} />)}
      {viendo && fotos.length > 0 && <VisorDeFotos fotos={fotos} inicio={viendo} fuente={fuente} onCerrar={() => setViendo(null)} />}
    </div>
  );
}

/** true desde la primera vez que entra en pantalla: hasta entonces no se baja nada. */
function useYaSeVio(ref: React.RefObject<HTMLElement | null>, mira: boolean): boolean {
  const [ya, setYa] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!mira || ya || !el) return;
    if (typeof IntersectionObserver === "undefined") { setYa(true); return; }
    const o = new IntersectionObserver((xs) => { if (xs.some((x) => x.isIntersecting)) setYa(true); });
    o.observe(el);
    return () => o.disconnect();
  }, [ref, mira, ya]);
  return ya;
}

function FotoDelMensaje({ a, fuente, ya, sola, resto, onVer }: { a: Adjunto; fuente: FuenteDelChat; ya: boolean; sola: boolean; resto: number; onVer: () => void }) {
  const { t } = usePrefs();
  const { estado, url, reintenta } = useFoto(fuente, a, ya);
  const [rota, setRota] = useState(false);
  const hueco = huecoDeFoto(a.ancho, a.alto);
  // El hueco se reserva con las medidas guardadas: al llegar los bytes, la lista no se mueve.
  const estilo = sola ? { width: hueco.ancho, aspectRatio: `${hueco.ancho} / ${hueco.alto}` } : undefined;
  if (rota) return <FichaDelMensaje a={a} fuente={fuente} />;
  if (estado === "ido") return <span className="chat-foto-hueco chat-nota" style={estilo}>{t("No longer available", "Ya no está disponible")}</span>;
  if (estado === "fallo") return (
    <button type="button" className="chat-foto-hueco" style={estilo} onClick={reintenta} aria-label={t(`Couldn't load ${a.nombre}. Try again`, `No se pudo cargar ${a.nombre}. Reintentar`)}>
      <span>{t("Couldn't load", "No se pudo cargar")}</span><span className="chat-foto-reintentar">{t("Try again", "Reintentar")}</span>
    </button>
  );
  return (
    <button type="button" className={"chat-foto-hueco" + (url ? "" : " cargando")} style={estilo} title={a.nombre} aria-busy={!url} onClick={onVer}
      aria-label={resto ? t(`View ${a.nombre} and ${resto} more`, `Ver ${a.nombre} y ${resto} más`) : t(`View ${a.nombre}`, `Ver ${a.nombre}`)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- un blob bajado con la sesión: no tiene dirección que optimizar */}
      {url && <img src={url} alt="" draggable={false} onError={() => setRota(true)} />}
      {resto > 0 && <span aria-hidden className="chat-foto-mas">+{resto}</span>}
    </button>
  );
}

/** Un archivo que no se pinta: se baja con mi sesión y se guarda. */
function FichaDelMensaje({ a, fuente }: { a: Adjunto; fuente: FuenteDelChat }) {
  const { t } = usePrefs();
  const { estado, baja } = useDescarga();
  return (
    <div className="chat-archivo">
      <IconoDeArchivo tipo={a.tipo} />
      <NombreDeArchivo nombre={a.nombre} tamano={a.tamano}>
        <span role="status">
          {estado === "bajando" ? " · " + t("Downloading…", "Descargando…") : estado === "fallo" ? " · " + t("Couldn't download", "No se pudo descargar") : estado === "ido" ? " · " + t("No longer available", "Ya no está disponible") : ""}
        </span>
      </NombreDeArchivo>
      {estado !== "ido" && (
        <button type="button" className="chat-archivo-bajar" disabled={estado === "bajando"} aria-label={(estado === "fallo" ? t("Try again", "Reintentar") : t("Download", "Descargar")) + ": " + a.nombre}
          onClick={() => void baja(a, () => bytesDe(fuente, a.ruta))}><Icono de="abajo" tam={16} /><span>{estado === "fallo" ? t("Try again", "Reintentar") : t("Download", "Descargar")}</span></button>
      )}
    </div>
  );
}
