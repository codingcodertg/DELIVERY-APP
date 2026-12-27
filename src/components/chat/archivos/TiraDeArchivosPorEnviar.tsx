"use client";

import "./archivos.css";
import { useEffect, useState } from "react";
import { seVeEnElMensaje } from "@/lib/chat/archivos";
import { cola, haySubidas, sePuedeReintentar, textoDelFallo, type AccionDeCola, type ArchivoEnCola } from "@/lib/chat/adjuntos-de-pantalla";
import { usePrefs } from "@/lib/prefs";
import { Icono } from "../Comunes";
import type { PropsDeTiraDeArchivos } from "../HuecosDeLaParte2";
import { IconoDeArchivo, NombreDeArchivo } from "./Ficha";

/** Lo elegido y sin enviar: miniatura o ficha, cómo va cada uno, reintentar y quitar. */
export function TiraDeArchivosPorEnviar({ archivos, onCambia, hay = true }: PropsDeTiraDeArchivos & { hay?: boolean }) {
  const { t } = usePrefs();
  if (!hay || !archivos.length) return null;
  const lista: readonly ArchivoEnCola[] = archivos;
  const manda = (a: AccionDeCola) => onCambia((l) => cola(l, a));
  const fallaron = lista.filter((x) => x.estado === "fallo").length;
  return (
    <div className="chat-tira">
      <ul aria-label={t("Files to send", "Archivos por enviar")}>
        {lista.map((x) => (
          <li key={x.clave} className={"chat-tira-uno " + x.estado}>
            {x.blob && seVeEnElMensaje(x.tipo) ? <Miniatura blob={x.blob} tipo={x.tipo} /> : <IconoDeArchivo tipo={x.tipo} />}
            <NombreDeArchivo nombre={x.nombre} tamano={x.tamano}>
              {x.estado === "subiendo" && <> · {x.enEspera ? t("Waiting", "En espera") : t("Uploading…", "Subiendo…")}</>}
              {x.estado === "fallo" && (
                <span className="chat-tira-fallo"> · {textoDelFallo(x, t)}
                  {sePuedeReintentar(x) && <> · <button type="button" className="chat-enlace" aria-label={t(`Try again with ${x.nombre}`, `Reintentar con ${x.nombre}`)} onClick={() => manda({ t: "reintenta", clave: x.clave })}>{t("Try again", "Reintentar")}</button></>}
                </span>
              )}
              {x.tipo.startsWith("video/") && x.estado !== "fallo" && <span className="chat-tira-nota">{t("Videos are sent as they are; they can include where they were recorded.", "Los videos se envían tal cual; pueden incluir dónde se grabaron.")}</span>}
            </NombreDeArchivo>
            <button type="button" className="chat-icono" aria-label={t(`Remove ${x.nombre}`, `Quitar ${x.nombre}`)} title={t("Remove", "Quitar")} onClick={() => manda({ t: "quita", clave: x.clave })}><Icono de="cerrar" tam={16} /></button>
          </li>
        ))}
      </ul>
      <p className="chat-oculto" role="status">
        {haySubidas(lista) ? t("Uploading files", "Subiendo archivos") : fallaron ? t("Some files didn't upload", "Hay archivos que no se subieron") : t("Files ready to send", "Archivos listos para enviar")}
      </p>
    </div>
  );
}

/** Desde el archivo de aquí, sin pedir nada a nadie. */
function Miniatura({ blob, tipo }: { blob: Blob; tipo: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [rota, setRota] = useState(false);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u); setRota(false);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (rota) return <IconoDeArchivo tipo={tipo} />;
  // eslint-disable-next-line @next/next/no-img-element -- un blob local: no hay nada que optimizar
  return <span className="chat-tira-foto">{url && <img src={url} alt="" onError={() => setRota(true)} />}</span>;
}
