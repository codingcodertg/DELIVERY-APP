"use client";

import "./actividad.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { POR_PAGINA, actividadLegible, claveDeActividad, creaPaginas, filtraActividad, fraseDeActividad, type FiltroDeActividad } from "@/lib/chat/actividad";
import { avisoDelBot } from "@/lib/chat/bot";
import type { Actividad, Mensaje } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { recorte } from "@/lib/chat/hilos";
import { cuandoCorto, diaDe, horaDe } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Esqueleto } from "../BarraLateral";
import { textoQueSeLee } from "../bot/MensajeDelBot";
import { Icono, useEntorno } from "../Comunes";
import { EnLaBarra } from "../MarcoDelChat";

const LARGO_DEL_TEXTO = 240;
const ICONO = { mencion: "arroba", respuesta: "hilo", reaccion: "carita" } as const;

/** Lo que me toca, de lo más nuevo a lo más viejo. Se lee al abrir, con «Cargar más» y con «Actualizar»; mirarlo no marca nada. */
export function VistaDeActividad() {
  const { t } = usePrefs();
  const { chat, telefono, veVista } = useEntorno();
  const { quitados } = chat.estado;
  const [paginas] = useState(() => creaPaginas<Actividad>({ clave: claveDeActividad, lee: (tras) => fuenteDelChat().actividad({ antes: tras?.creado_en, limite: POR_PAGINA }) }));
  const { fase, lista, hayMas } = useSyncExternalStore(paginas.oye, paginas.mira, paginas.mira);
  const [filtro, setFiltro] = useState<FiltroDeActividad>("todo");
  const rollo = useRef<HTMLDivElement>(null);
  useEffect(() => { paginas.abre(); }, [paginas]);

  const legibles = actividadLegible(lista, quitados);
  const visibles = filtraActividad(legibles, filtro);
  const cargando = fase === "cargando", leida = !cargando && fase !== "fallo";
  // El botón pulsado desaparece: el foco se queda en la lista.
  const reintenta = () => { paginas.reintenta(); rollo.current?.focus({ preventScroll: true }); };
  const titulo = t("Activity", "Actividad");
  const boton = <button type="button" className="btn btn-ghost btn-sm chat-actividad-actualizar" aria-disabled={cargando} onClick={() => paginas.actualiza()}>{cargando && lista.length > 0 ? t("Refreshing…", "Actualizando…") : t("Refresh", "Actualizar")}</button>;
  const filtros: [FiltroDeActividad, string][] = [["todo", t("All", "Todo")], ["menciones", t("Mentions", "Menciones")], ["reacciones", t("Reactions", "Reacciones")]];
  return (
    <main className="chat-conv" aria-label={titulo}>
      {telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => veVista(null)}><Icono de="atras" tam={22} /></button>
          <span className="chat-barra-nombre"><strong>{titulo}</strong></span>
        </EnLaBarra>
      ) : <header className="chat-conv-cabeza"><h2><span className="chat-signo"><Icono de="arroba" /></span> <span>{titulo}</span></h2><p className="chat-conv-tema">{t("Mentions, replies and reactions", "Menciones, respuestas y reacciones")}</p>{boton}</header>}
      <div className="chat-actividad-arriba">
        <div className="chat-actividad-filtros" role="group" aria-label={t("Show", "Mostrar")}>
          {filtros.map(([f, nombre]) => <button key={f} type="button" className={"chip" + (filtro === f ? " on" : "")} aria-pressed={filtro === f} onClick={() => setFiltro(f)}>{nombre}</button>)}
        </div>
        {telefono && boton}
      </div>
      <div ref={rollo} className="chat-rollo" tabIndex={-1} aria-busy={cargando}>
        {cargando && !lista.length && <Esqueleto renglones={6} />}
        {fase === "fallo" && (
          <p className="chat-nota chat-principio" role="alert">{t("Your activity couldn't be loaded.", "No se pudo cargar tu actividad.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={reintenta}>{t("Try again", "Reintentar")}</button></p>
        )}
        {leida && !visibles.length && (legibles.length || hayMas ? (
          <p className="chat-nota chat-principio">{hayMas ? t("Nothing here so far. There may be more further back.", "Por ahora no hay nada aquí. Puede haber más atrás.") : filtro === "reacciones" ? t("No reactions yet.", "Todavía no hay reacciones.") : t("No mentions yet.", "Todavía no hay menciones.")}</p>
        ) : (
          <div className="chat-vacio"><p>{t("You'll see here when someone mentions you, replies in your threads or reacts to your messages.", "Aquí verás cuando te mencionen, respondan en tus hilos o reaccionen a tus mensajes.")}</p></div>
        ))}
        <ul className="chat-actividad">{visibles.map((a) => <li key={claveDeActividad(a)}><Renglon a={a} m={a.mensaje} /></li>)}</ul>
        {fase === "fallo-mas" && (
          <p className="chat-nota chat-principio" role="alert">{t("The rest couldn't be loaded.", "No se pudo cargar lo demás.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={reintenta}>{t("Try again", "Reintentar")}</button></p>
        )}
        {hayMas && (fase === "lista" || fase === "mas") && <button type="button" className="btn btn-ghost btn-sm chat-anteriores" aria-disabled={fase === "mas"} onClick={paginas.mas}>{fase === "mas" ? t("Loading…", "Cargando…") : t("Load more", "Cargar más")}</button>}
      </div>
    </main>
  );
}

function Renglon({ a, m }: { a: Actividad; m: Mensaje }) {
  const { t, lang } = usePrefs();
  const { chat, nombreDe, nombreDeFila, veMensaje } = useEntorno();
  const { filas, fichas, publicos } = chat.estado;
  const fila = filas.find((f) => f.conversacion_id === a.conversacion_id);
  const ficha = fichas.get(a.conversacion_id) ?? publicos?.find((p) => p.id === a.conversacion_id);
  // Un directo se llama como la otra persona: «Ana te mencionó en Ana» no dice nada.
  const donde = fila ? (fila.tipo === "directo" ? t("a direct message", "un mensaje directo") : (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila)) : ficha?.nombre ? "#" + ficha.nombre : t("a conversation", "una conversación");
  // En una reacción el mensaje es mío: quien reaccionó sale de la lista de personas. En lo demás, su firma.
  const quien = a.clase === "reaccion" ? nombreDe(a.de) : m.autor_nombre;
  const hoy = isoInTZ(new Date()), hora = horaDe(a.creado_en, lang);
  return (
    <button type="button" className="chat-actividad-fila" onClick={() => veMensaje(a.conversacion_id, a.mensaje_id)}>
      <span className="chat-signo"><Icono de={ICONO[a.clase]} tam={16} /></span>
      <span className="chat-actividad-datos">
        <span className="chat-actividad-frase">{fraseDeActividad(a, quien, donde, t)}</span>
        <span className="chat-actividad-texto">{recorte(avisoDelBot(m) ? textoQueSeLee(m, t) : cuerpoLlano(m), LARGO_DEL_TEXTO) || t("(files)", "(archivos)")}</span>
      </span>
      <time dateTime={a.creado_en}>{diaDe(a.creado_en) === hoy ? hora : cuandoCorto(a.creado_en, hoy, lang) + ", " + hora}</time>
    </button>
  );
}
