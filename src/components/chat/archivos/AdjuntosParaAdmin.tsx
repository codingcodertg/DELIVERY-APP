"use client";

import "./archivos.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AdjuntoParaAdmin, FuenteDelChat } from "@/lib/chat/contrato";
import { errorEnPalabras } from "@/lib/chat/entrada";
import { usePrefs } from "@/lib/prefs";
import { IconoDeArchivo, NombreDeArchivo } from "./Ficha";
import { useDescarga } from "./useBytes";

interface Props {
  conversacionId: string; fuente: FuenteDelChat;
  /** Si no se dice, se le pregunta a la fuente (que lo recuerda). false: no se pinta nada. */
  hay?: boolean;
  /** Para decir quién lo subió. */
  nombreDe?: (id: string) => string | null | undefined;
}

/**
 * Vista de administrador: los archivos de una conversación, también los de mensajes borrados. Cerrada, no pide nada. Ningún
 * archivo se baja solo, ni como miniatura: cada uno que se baja deja su rastro, y tiene que ser porque alguien quiso.
 */
export function AdjuntosParaAdmin(p: Props) {
  const { fuente, hay } = p;
  const [dicho, setDicho] = useState(false);
  useEffect(() => {
    if (hay !== undefined) return;
    let vivo = true;
    void fuente.capacidades().then((c) => { if (vivo) setDicho(c.archivos); });
    return () => { vivo = false; };
  }, [fuente, hay]);
  return (hay ?? dicho) ? <Archivos key={p.conversacionId} {...p} /> : null;
}

function Archivos({ conversacionId, fuente, nombreDe }: Props) {
  const { t } = usePrefs();
  const [abierto, setAbierto] = useState(false);
  const [lista, setLista] = useState<AdjuntoParaAdmin[] | null>(null);
  const [fallo, setFallo] = useState<unknown>(null);
  const vivo = useRef(true);
  const id = useId();
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const pide = useCallback(() => {
    setFallo(null);
    fuente.admin.adjuntos(conversacionId).then((l) => { if (vivo.current) setLista(l); }, (e: unknown) => { if (vivo.current) setFallo(e ?? true); });
  }, [fuente, conversacionId]);
  const alterna = () => { if (!abierto && !lista) pide(); setAbierto(!abierto); };
  return (
    <section className="chat-admin-archivos">
      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={abierto} aria-controls={id} onClick={alterna}>
        {t("Files", "Archivos")}{lista && ` (${lista.length})`} <span aria-hidden>{abierto ? "▴" : "▾"}</span>
      </button>
      {abierto && (
        <div id={id} className="chat-admin-archivos-caja">
          <p className="chat-admin-archivos-nota">{t("A record is kept of every file you download.", "Queda registrado cada archivo que descargas.")}</p>
          {fallo !== null && <p className="chat-fallo" role="alert">{errorEnPalabras(fallo, t)} <button type="button" className="btn btn-ghost btn-sm" onClick={pide}>{t("Try again", "Reintentar")}</button></p>}
          {fallo === null && lista === null && <p className="chat-admin-archivos-nota" role="status">{t("Loading…", "Cargando…")}</p>}
          {lista?.length === 0 && <p className="chat-admin-archivos-nota">{t("There are no files in this conversation.", "En esta conversación no hay archivos.")}</p>}
          {!!lista?.length && <ul>{lista.map((a) => <li key={a.id}><Uno a={a} fuente={fuente} quien={a.subido_por ? nombreDe?.(a.subido_por) ?? null : null} /></li>)}</ul>}
        </div>
      )}
    </section>
  );
}

function Uno({ a, fuente, quien }: { a: AdjuntoParaAdmin; fuente: FuenteDelChat; quien: string | null }) {
  const { t, lang } = usePrefs();
  const { estado, baja } = useDescarga();
  const fecha = (iso: string) => new Date(iso).toLocaleDateString(lang === "es" ? "es-MX" : "en-US", { year: "numeric", month: "short", day: "numeric" });
  return (
    <div className="chat-archivo">
      <IconoDeArchivo tipo={a.tipo} />
      <NombreDeArchivo nombre={a.nombre} tamano={a.tamano}>
        {quien && <> · {quien}</>} · {fecha(a.creado_en)}
        {a.borrado_en && <span className="chat-archivo-borrado"> · {t("deleted", "borrado")} {fecha(a.borrado_en)}</span>}
        <span role="status">{estado === "bajando" ? " · " + t("Downloading…", "Descargando…") : estado === "fallo" || estado === "ido" ? " · " + t("Couldn't download", "No se pudo descargar") : ""}</span>
      </NombreDeArchivo>
      {/* Sin la memoria de los demás: cada descarga pasa por la base, que apunta el rastro antes de soltar un byte. */}
      <button type="button" className="btn btn-ghost btn-sm" disabled={estado === "bajando"} aria-label={t("Download", "Descargar") + ": " + a.nombre} onClick={() => void baja(a, () => fuente.admin.descargarArchivo(a.id))}>
        {estado === "fallo" || estado === "ido" ? t("Try again", "Reintentar") : t("Download", "Descargar")}
      </button>
    </div>
  );
}
