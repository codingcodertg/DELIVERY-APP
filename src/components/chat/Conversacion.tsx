"use client";

import { useEffect, useMemo, useState } from "react";
import type { Persona } from "@/lib/chat/contrato";
import { motivoSinEscribir, textoDeError, type MotivoSinEscribir } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Esqueleto } from "./BarraLateral";
import { Fallo, Icono, Signo, useCorre, useEntorno, useTextoDeError } from "./Comunes";
import { CuadroDeEscribir, type Borrador } from "./CuadroDeEscribir";
import { ListaDeMensajes } from "./ListaDeMensajes";
import { EnLaBarra } from "./MarcoDelChat";

/** Una conversación abierta: su nombre arriba, los mensajes y el cuadro de escribir (o por qué no lo hay). */
export function Conversacion({ c, borrador, onBorrador, mensaje, alLlegarAlMensaje }: {
  c: string;
  /** Lo que hay a medias AHORA: el cuadro escribe ahí sin volver a pintar la conversación. */
  borrador: () => Borrador; onBorrador: (b: Borrador) => void;
  /** El mensaje de la dirección (?m=), si se vino a uno en concreto. */
  mensaje: string | null; alLlegarAlMensaje: () => void;
}) {
  const { t } = usePrefs();
  const { chat, yo, soyAdmin, telefono, nombreDe, nombreDeFila, ve, abre, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const { estado, hilera, marcada, reciente, hace } = chat;
  const fila = estado.filas.find((f) => f.conversacion_id === c) ?? null;
  const ficha = estado.fichas.get(c);
  const cual = fila ?? ficha ?? null;
  const nombre = cual ? nombreDeFila(fila ?? { tipo: ficha!.tipo, nombre: ficha!.nombre, miembros: null }) : "";
  const ids = fila?.miembros ?? estado.miembros.get(c) ?? null;
  const candidatos = useMemo(() => (ids ?? []).map((x) => estado.personas.get(x)).filter((p): p is Persona => !!p), [ids, estado.personas]);
  const [vuelta, setVuelta] = useState(0);   // «Deshacer» devuelve el texto al cuadro: se monta otra vez con él
  const [resalta, setResalta] = useState<string | null>(null);

  const lista = marcada && hilera?.carga === "lista";
  useEffect(() => {
    if (!mensaje || !lista) return;
    let vivo = true;
    void hace.trae(c, mensaje).then((esta) => {
      if (!vivo) return;
      if (esta) setResalta(mensaje);
      else avisa(t("That message is no longer here.", "Ese mensaje ya no está aquí."));
      alLlegarAlMensaje();
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se va a cada mensaje una vez; el idioma y los avisos no cuentan
  }, [mensaje, lista, c, hace]);

  const noExiste = !fila && ficha === null && estado.resumen !== "cargando";
  const motivo = cual && !noExiste ? motivoSinEscribir({ ficha: ficha ?? null, fila, soyAdmin, yo, personas: estado.personas }) : null;
  const cuantos = ids ? ids.length : null;
  const miembros = cuantos === null ? t("Details", "Detalles") : cuantos === 1 ? t("1 member", "1 miembro") : t(`${cuantos} members`, `${cuantos} miembros`);
  const tema = ficha?.tema ?? fila?.tema ?? null;
  const conSigno = cual?.tipo === "canal" ? "#" + nombre : nombre;

  const deshacer = async () => {
    if (!reciente) return;
    hace.olvidaReciente();
    try {
      await hace.borrar(reciente.c, reciente.id);
      if (!borrador().texto) { onBorrador({ texto: reciente.cuerpo, elegidas: reciente.menciones.map((id) => ({ id, nombre: nombreDe(id) })) }); setVuelta((n) => n + 1); }
    } catch (e) { avisa(textoDe(e)); }
  };

  return (
    <main className="chat-conv" aria-label={conSigno || undefined}>
      {telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => ve(null)}><Icono de="atras" tam={22} /></button>
          {cual && !noExiste && (
            <button type="button" className="chat-barra-nombre" title={nombre} onClick={() => abre("detalles")}><strong>{conSigno}</strong><small>{miembros}</small></button>
          )}
        </EnLaBarra>
      ) : (
        <header className="chat-conv-cabeza">
          {cual && !noExiste && (
            <>
              <h2 title={nombre}><Signo de={cual} /> <span>{nombre}</span></h2>
              {tema && <p className="chat-conv-tema" title={tema}>{tema}</p>}
              <button type="button" className="chat-conv-miembros" onClick={() => abre("detalles")}><Icono de="personas" /> {miembros}</button>
            </>
          )}
        </header>
      )}

      {noExiste ? (
        <div className="chat-centro">
          <p>{t("This conversation doesn't exist or you don't have access to it.", "Esta conversación no existe o no tienes acceso a ella.")}</p>
          <button type="button" className="btn btn-primary" onClick={() => ve(null)}>{t("See my conversations", "Ver mis conversaciones")}</button>
        </div>
      ) : hilera?.carga === "error" ? (
        <div className="chat-centro" role="alert">
          <p>{textoDeError(hilera.codigo ?? "sin-conexion", t)}</p>
          <button type="button" className="btn btn-primary" onClick={() => void hace.reintentaMensajes(c)}>{t("Try again", "Reintentar")}</button>
        </div>
      ) : !lista || !hilera ? <Esqueleto renglones={7} alto /> : (
        <>
          <ListaDeMensajes c={c} hilera={hilera} candidatos={candidatos} resalta={resalta} archivada={motivo === "archivado"}
            puedoPublicar={soyAdmin || !ficha?.solo_admin_publica} soyMiembro={!!fila} />
          {reciente?.c === c && motivo !== "archivado" && (
            <p className="chat-reciente" role="status">{t("Message sent", "Mensaje enviado")} · <button type="button" className="chat-enlace" onClick={() => void deshacer()}>{t("Undo", "Deshacer")}</button></p>
          )}
          {cual && (motivo
            ? <SinCuadro c={c} motivo={motivo} />
            : <CuadroDeEscribir key={vuelta} inicial={borrador()} onCambia={onBorrador} candidatos={candidatos} nombre={conSigno} onEnviar={(texto, menciones) => hace.enviar(c, texto, menciones)} />)}
        </>
      )}
    </main>
  );
}

/** Por qué no hay cuadro de escribir y, si solo falta entrar, el botón. */
function SinCuadro({ c, motivo }: { c: string; motivo: MotivoSinEscribir }) {
  const { t } = usePrefs();
  const { chat } = useEntorno();
  const { ocupado, error, corre } = useCorre();
  const texto = {
    archivado: t("This conversation is archived: it can be read, but nothing can be written, edited or deleted.", "Esta conversación está archivada: se puede leer, pero no se escribe, no se edita y no se borra nada."),
    anuncios: t("Only administrators write in this channel.", "En este canal solo escriben los administradores."),
    "no-miembro": t("You are reading this channel without being in it.", "Estás leyendo este canal sin estar en él."),
    "sin-personas": t("Nobody else here can use the chat right now.", "Aquí ya no hay nadie más que pueda usar el chat."),
  }[motivo];
  return (
    <div className="chat-sin-cuadro">
      <p>{texto}</p>
      {motivo === "no-miembro" && <button type="button" className="btn btn-primary" disabled={ocupado} onClick={() => void corre(() => chat.hace.unirse(c))}>{t("Join the channel", "Unirme al canal")}</button>}
      <Fallo texto={error} />
    </div>
  );
}
