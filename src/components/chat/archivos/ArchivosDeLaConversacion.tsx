"use client";

import "./archivos.css";
import "./archivos-de-la-conversacion.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { POR_PAGINA, creaPaginas } from "@/lib/chat/actividad";
import { seVeEnElMensaje } from "@/lib/chat/archivos";
import type { Adjunto, FuenteDelChat } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { cuandoCorto, diaDe, horaDe } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Esqueleto } from "../BarraLateral";
import { Dialogo, useCapacidades, useEntorno } from "../Comunes";
import { bytesDe } from "./bytes";
import { IconoDeArchivo, NombreDeArchivo } from "./Ficha";
import { useDescarga, useFoto } from "./useBytes";
import { VisorDeFotos } from "./VisorDeFotos";

/** Todos los archivos de una conversación, los más nuevos primero. Se lee al abrirla y con «Cargar más». */
export function ArchivosDeLaConversacion({ c }: { c: string }) {
  return useCapacidades().archivosDeConversacion ? <Ventana key={c} c={c} /> : null;
}

function Ventana({ c }: { c: string }) {
  const { t } = usePrefs();
  const { chat, nombreDeFila, abre, veMensaje } = useEntorno();
  const { filas, fichas, quitados } = chat.estado;
  const [fuente] = useState(fuenteDelChat);
  const [paginas] = useState(() => creaPaginas<Adjunto>({ clave: (a) => a.id, lee: (tras) => fuente.archivosDe(c, { tras, limite: POR_PAGINA }) }));
  const estado = useSyncExternalStore(paginas.oye, paginas.mira, paginas.mira);
  const { fase, hayMas } = estado;
  const [viendo, setViendo] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => { paginas.abre(); }, [paginas]);
  // Si el botón con el foco desapareció (era el último «Cargar más», o «Reintentar»), el foco vuelve a la lista: fuera de la ventana, Esc no la cerraría.
  useEffect(() => { if (document.activeElement === document.body) caja.current?.focus({ preventScroll: true }); }, [estado]);

  const fila = filas.find((f) => f.conversacion_id === c), ficha = fichas.get(c);
  const nombre = fila ? (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila) : ficha?.nombre ? "#" + ficha.nombre : t("this conversation", "esta conversación");
  const visibles = estado.lista.filter((a) => !quitados.has(a.mensaje_id));
  const fotos = visibles.filter((a) => seVeEnElMensaje(a.tipo));
  return (
    <Dialogo titulo={t(`Files in ${nombre}`, `Archivos de ${nombre}`)} onCerrar={() => abre(null)}>
      <div ref={caja} className="chat-archivos-caja" tabIndex={-1} aria-busy={fase === "cargando"}>
        {fase === "cargando" && <Esqueleto renglones={5} />}
        {fase === "fallo" && (
          <p className="chat-nota chat-principio" role="alert">{t("The files couldn't be loaded.", "No se pudieron cargar los archivos.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={paginas.reintenta}>{t("Try again", "Reintentar")}</button></p>
        )}
        {fase === "lista" && !visibles.length && !hayMas && <div className="chat-vacio"><p>{t("There are no files in this conversation yet.", "Todavía no hay archivos en esta conversación.")}</p></div>}
        <ul>{visibles.map((a) => <li key={a.id}><Renglon a={a} fuente={fuente} onVer={() => setViendo(a.id)} onIr={() => { abre(null); veMensaje(c, a.mensaje_id); }} /></li>)}</ul>
        {fase === "fallo-mas" && (
          <p className="chat-nota chat-principio" role="alert">{t("The rest couldn't be loaded.", "No se pudo cargar lo demás.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={paginas.reintenta}>{t("Try again", "Reintentar")}</button></p>
        )}
        {hayMas && (fase === "lista" || fase === "mas") && <button type="button" className="btn btn-ghost btn-sm chat-anteriores" aria-disabled={fase === "mas"} onClick={paginas.mas}>{fase === "mas" ? t("Loading…", "Cargando…") : t("Load more", "Cargar más")}</button>}
      </div>
      {viendo && fotos.some((a) => a.id === viendo) && <VisorDeFotos fotos={fotos} inicio={viendo} fuente={fuente} onCerrar={() => setViendo(null)} />}
    </Dialogo>
  );
}

/** Una foto se abre en el visor (que también la descarga); lo demás se descarga. Como en un mensaje. */
function Renglon({ a, fuente, onVer, onIr }: { a: Adjunto; fuente: FuenteDelChat; onVer: () => void; onIr: () => void }) {
  const { t, lang } = usePrefs();
  const { estado, baja } = useDescarga();
  const esFoto = seVeEnElMensaje(a.tipo), parado = estado === "bajando" || estado === "ido";
  const hoy = isoInTZ(new Date()), hora = horaDe(a.creado_en, lang);
  const descargar = estado === "fallo" ? t("Try again", "Reintentar") : t("Download", "Descargar");
  return (
    <div className="chat-archivo">
      {esFoto ? <Miniatura a={a} fuente={fuente} onVer={onVer} /> : <IconoDeArchivo tipo={a.tipo} />}
      <NombreDeArchivo nombre={a.nombre} tamano={a.tamano}>
        {" · "}<time dateTime={a.creado_en}>{diaDe(a.creado_en) === hoy ? hora : cuandoCorto(a.creado_en, hoy, lang) + ", " + hora}</time>
        <span role="status">
          {estado === "bajando" ? " · " + t("Downloading…", "Descargando…") : estado === "fallo" ? " · " + t("Couldn't download", "No se pudo descargar") : estado === "ido" ? " · " + t("No longer available", "Ya no está disponible") : ""}
        </span>
      </NombreDeArchivo>
      <span className="chat-archivos-acciones">
        {esFoto ? <button type="button" className="chat-archivo-bajar" aria-label={t(`View ${a.nombre}`, `Ver ${a.nombre}`)} onClick={onVer}>{t("View", "Ver")}</button>
          // «aria-disabled» y no «disabled»: un botón que se apaga con el foco puesto lo suelta, y Esc dejaría de cerrar la ventana.
          : <button type="button" className="chat-archivo-bajar" aria-disabled={parado} aria-label={descargar + ": " + a.nombre} onClick={() => { if (!parado) void baja(a, () => bytesDe(fuente, a.ruta)); }}>{descargar}</button>}
        <button type="button" className="chat-archivo-bajar" aria-label={t(`Go to the message with ${a.nombre}`, `Ir al mensaje de ${a.nombre}`)} onClick={onIr}>{t("Go to message", "Ir al mensaje")}</button>
      </span>
    </div>
  );
}

/** La foto en chico. Se baja solo cuando entra en pantalla: cada una es una descarga con su permiso. Si no se puede, su icono. */
function Miniatura({ a, fuente, onVer }: { a: Adjunto; fuente: FuenteDelChat; onVer: () => void }) {
  const caja = useRef<HTMLButtonElement>(null);
  const [ya, setYa] = useState(false);
  const [rota, setRota] = useState(false);
  const { url } = useFoto(fuente, a, ya);
  useEffect(() => {
    if (ya || !caja.current) return;
    if (typeof IntersectionObserver === "undefined") { setYa(true); return; }
    const o = new IntersectionObserver((xs) => { if (xs.some((x) => x.isIntersecting)) setYa(true); });
    o.observe(caja.current);
    return () => o.disconnect();
  }, [ya]);
  // Con el teclado se abre con «Ver», que está al lado: no se pasa dos veces por lo mismo.
  return (
    <button ref={caja} type="button" className="chat-archivos-mini" tabIndex={-1} aria-hidden onClick={onVer}>
      {/* eslint-disable-next-line @next/next/no-img-element -- un blob bajado con la sesión: no tiene dirección que optimizar */}
      {url && !rota ? <img src={url} alt="" draggable={false} onError={() => setRota(true)} /> : <IconoDeArchivo tipo={a.tipo} />}
    </button>
  );
}
