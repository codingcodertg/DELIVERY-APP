"use client";

import { useEffect, useMemo, useState } from "react";
import type { Persona } from "@/lib/chat/contrato";
import { enLineaPrincipal } from "@/lib/chat/hilos";
import { motivoSinEscribir, textoDeError, type MotivoSinEscribir } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { BotonDeAvisos } from "./AvisosPorCanal";
import { Esqueleto } from "./BarraLateral";
import { TiraDeFijados } from "./encontrar/Fijados";
import { Fallo, Icono, Signo, useCapacidades, useCorre, useEntorno } from "./Comunes";
import { CuadroDeEscribir, useDeshacer, type Borrador } from "./CuadroDeEscribir";
import { ListaDeMensajes } from "./ListaDeMensajes";
import type { Hilera } from "./estado/reductor";
import { EnLaBarra } from "./MarcoDelChat";
import { useAcciones } from "./Mensaje";
import { BotonDeCompartir, PantallaEnLaConversacion } from "./pantalla/PantallaEnLaConversacion";
import { PanelDelHilo } from "./PanelDelHilo";

const TRAMO: Omit<Hilera, "mensajes"> = { pendientes: [], carga: "lista", codigo: null, hayMas: false, antiguos: "quieto", raya: null, alDia: 0 };

/**
 * Una conversación abierta: su nombre arriba, los mensajes y el cuadro de escribir (o por qué no lo hay). Con un hilo
 * abierto, su panel va al lado; en el teléfono la tapa entera (sigue debajo, para volver a donde se estaba).
 */
export function Conversacion({ c, hilo = null, borrador, onBorrador, borradorDelHilo = borrador, onBorradorDelHilo = onBorrador, mensaje, alLlegarAlMensaje }: {
  c: string;
  /** El hilo abierto en el panel, por el mensaje que lo abre. */
  hilo?: string | null;
  borradorDelHilo?: () => Borrador; onBorradorDelHilo?: (b: Borrador) => void;
  /** Lo que hay a medias AHORA: el cuadro escribe ahí sin volver a pintar la conversación. */
  borrador: () => Borrador; onBorrador: (b: Borrador) => void;
  /** El mensaje de la dirección (?m=), si se vino a uno en concreto. */
  mensaje: string | null; alLlegarAlMensaje: (hilo: string | null) => void;
}) {
  const { t } = usePrefs();
  const { chat, yo, soyAdmin, telefono, nombreDeFila, ve, abre, avisa, cierraHilo } = useEntorno();
  const { estado, marcada, reciente, hace } = chat;
  const hay = useCapacidades();
  const tramo = estado.tramos.get(c);
  const hileraDelTramo = useMemo<Hilera | null>(() => (tramo ? { ...TRAMO, mensajes: [...tramo] } : null), [tramo]);
  const hilera = chat.hilera;
  const fila = estado.filas.find((f) => f.conversacion_id === c) ?? null;
  const ficha = estado.fichas.get(c);
  const cual = fila ?? ficha ?? null;
  const nombre = cual ? nombreDeFila(fila ?? { tipo: ficha!.tipo, nombre: ficha!.nombre, miembros: null }) : "";
  const ids = fila?.miembros ?? estado.miembros.get(c) ?? null;
  const candidatos = useMemo(() => (ids ?? []).map((x) => estado.personas.get(x)).filter((p): p is Persona => !!p), [ids, estado.personas]);
  const { vuelta, aviso } = useDeshacer(borrador, onBorrador);
  const [resalta, setResalta] = useState<string | null>(null);

  const lista = marcada && hilera?.carga === "lista";
  useEffect(() => {
    if (!mensaje || !lista) return;
    let vivo = true;
    setResalta(null);
    void hace.trae(c, mensaje).then((donde) => {
      if (!vivo) return;
      if (donde) setResalta(mensaje);
      else avisa(t("That message is no longer here.", "Ese mensaje ya no está aquí."));
      alLlegarAlMensaje(donde?.hilo ?? null);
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

  const permisos = {
    archivada: motivo === "archivado", puedoPublicar: soyAdmin || !ficha?.solo_admin_publica, soyMiembro: !!fila,
    puedoResponder: !!cual && !noExiste && (motivo === null || motivo === "anuncios"),
  };
  const a = useAcciones(c, permisos, false);
  const aLaVista = (hileraDelTramo ?? hilera)?.mensajes ?? [];
  const enPanel = hay.hilos && !noExiste && cual ? hilo : null;
  const tapada = telefono && !!enPanel;

  return (
    <>
    <main className="chat-conv" aria-label={conSigno || undefined} inert={tapada}>
      {tapada ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to the conversation", "Volver a la conversación")} onClick={cierraHilo}><Icono de="atras" tam={22} /></button>
          <span className="chat-barra-nombre"><strong>{t("Thread", "Hilo")}</strong><small>{conSigno}</small></span>
        </EnLaBarra>
      ) : telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => ve(null)}><Icono de="atras" tam={22} /></button>
          {cual && !noExiste && (
            <button type="button" className="chat-barra-nombre" title={nombre} onClick={() => abre("detalles")}><strong>{conSigno}</strong><small>{miembros}</small></button>
          )}
          {fila && !fila.archivado && <BotonDeAvisos fila={fila} />}
        </EnLaBarra>
      ) : (
        <header className="chat-conv-cabeza">
          {cual && !noExiste && (
            <>
              <h2 title={nombre}><Signo de={cual} /> <span>{nombre}</span></h2>
              {tema && <p className="chat-conv-tema" title={tema}>{tema}</p>}
              {fila && motivo === null && <BotonDeCompartir c={c} donde={conSigno} />}
              <button type="button" className="chat-conv-miembros" onClick={() => abre("detalles")}><Icono de="personas" /> {miembros}</button>
              {fila && !fila.archivado && <BotonDeAvisos fila={fila} />}
            </>
          )}
        </header>
      )}

      {cual && !noExiste && <TiraDeFijados c={c} />}
      {fila && !noExiste && <PantallaEnLaConversacion c={c} />}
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
          {hileraDelTramo
            ? <ListaDeMensajes key="tramo" tramo c={c} hilera={hileraDelTramo} candidatos={candidatos} resalta={resalta} a={a} />
            : <ListaDeMensajes key="todo" c={c} hilera={hilera} candidatos={candidatos} resalta={resalta} a={a} />}
          {tramo && <button type="button" className="chat-hay-nuevos" onClick={() => hace.dejaElTramo(c)}><Icono de="abajo" tam={16} /> {t("You're looking at earlier messages. Go to the latest", "Estás viendo mensajes de antes. Ir a los últimos")}</button>}
          {reciente?.c === c && !reciente.hilo && motivo !== "archivado" && aviso}
          {cual && (motivo
            ? <SinCuadro c={c} motivo={motivo} />
            : <CuadroDeEscribir key={vuelta} c={c} inicial={borrador()} onCambia={onBorrador} candidatos={candidatos} etiqueta={t(`Message to ${conSigno}`, `Mensaje para ${conSigno}`)}
                editando={aLaVista.some((m) => m.id === a.editando)} onEditarUltimo={() => a.editaUltimo(aLaVista.filter(enLineaPrincipal))}
                onEnviar={(e) => hace.enviar(c, e.texto, e.menciones, { ...(e.adjuntos.length ? { adjuntos: e.adjuntos } : {}), ...(e.registros.length ? { registros: e.registros } : {}) })} />)}
        </>
      )}
    </main>
    {enPanel && (
      <PanelDelHilo key={enPanel} c={c} raiz={enPanel} nombre={conSigno} esCanal={cual?.tipo === "canal"} candidatos={candidatos} permisos={permisos} resalta={resalta}
        borrador={borradorDelHilo} onBorrador={onBorradorDelHilo} />
    )}
    </>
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
