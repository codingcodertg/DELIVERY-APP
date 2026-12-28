"use client";

import "./preguntas.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import { responde, type Pregunta, type Respuesta } from "@/lib/chat/preguntas";
import { claveDeRegistro, type Registro } from "@/lib/chat/registros";
import type { MiDia } from "@/lib/chat/registros-reglas";
import type { Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { fmtDateShort, todayISO } from "@/lib/utils";
import { FotoDelBot } from "../bot/MensajeDelBot";
import { Icono } from "../Comunes";
import { TarjetasDelMensaje } from "../registros/TarjetasDelMensaje";

/** Lo que se preguntó desde el cuadro. «texto»: tal como se escribió. */
export interface PreguntaHecha { p: Pregunta; texto: string; /** Cada pregunta, la suya: la misma dos veces se vuelve a leer. */ n: number }

/**
 * Lo que contesta iFloor, encima del cuadro de escribir. Vive solo aquí: no es un mensaje, no se guarda y nadie más lo recibe.
 * Se monta de nuevo con cada pregunta (`key`). «Compartir» manda un mensaje normal, con la ficha: cada quien la ve según su permiso.
 */
export function RespuestaDeIFloor({ hecha, onCompartir, onComoMensaje, onCerrar }: {
  hecha: PreguntaHecha; onCompartir: (r: Registro) => void; onComoMensaje: () => void; onCerrar: () => void;
}) {
  const { t, lang } = usePrefs();
  const [r, setR] = useState<Respuesta | "leyendo" | "fallo">("leyendo");
  const [compartidas, setCompartidas] = useState<readonly string[]>([]);
  const vivo = useRef(true);
  const pregunta = useCallback(() => {
    setR("leyendo");
    responde(hecha.p, fuenteDeRegistros(), todayISO()).then((x) => { if (vivo.current) setR(x); }, () => { if (vivo.current) setR("fallo"); });
  }, [hecha]);
  useEffect(() => { vivo.current = true; pregunta(); return () => { vivo.current = false; }; }, [pregunta]);

  const comparte = (x: Registro) => {
    onCompartir(x);
    if (typeof r === "object" && r.es === "registros" && r.registros.length === 1) onCerrar();
    else setCompartidas((l) => [...l, claveDeRegistro(x)]);
  };
  return (
    <section className="chat-respuesta" aria-label={t("Answer from iFloor", "Respuesta de iFloor")} data-respuesta-de-ifloor>
      <header>
        <FotoDelBot />
        <p><strong>iFloor</strong> <small>{t("Only you can see this", "Solo tú ves esto")}</small></p>
        <button type="button" className="chat-icono" aria-label={t("Close the answer", "Cerrar la respuesta")} title={t("Close", "Cerrar")} onClick={onCerrar}><Icono de="cerrar" /></button>
      </header>
      <p className="chat-respuesta-pregunta" title={hecha.texto}>{hecha.texto}</p>
      <div className="chat-respuesta-cuerpo" role="status">
        {r === "leyendo" ? <p className="chat-nota">{t("Looking…", "Buscando…")}</p>
          : r === "fallo" ? <p>{t("Couldn't look it up. Check your connection.", "No se pudo buscar. Revisa tu conexión.")} <button type="button" className="chat-enlace" onClick={pregunta}>{t("Try again", "Reintentar")}</button></p>
          : r.es === "nada" ? <p>{noLoEncontre(r.de, t)}</p>
          : r.es === "hoy" ? <CuentaDeHoy c={r.cuenta} dia={fmtDateShort(r.dia, lang)} />
          : r.es === "ayuda" ? <Ayuda onComoMensaje={onComoMensaje} />
          : <>
              <ul className="chat-respuesta-lista">
                {r.registros.map((x) => {
                  const ya = compartidas.includes(claveDeRegistro(x));
                  return (
                    <li key={claveDeRegistro(x)}>
                      <TarjetasDelMensaje registros={[x]} />
                      <button type="button" className="btn btn-ghost btn-sm" disabled={ya} onClick={() => comparte(x)}>{ya ? t("Shared", "Compartida") : t("Share here", "Compartir aquí")}</button>
                    </li>
                  );
                })}
              </ul>
              {r.mas && <p className="chat-nota">{hecha.p.es === "ruta" ? t("There are more. Type the driver's full name.", "Hay más. Escribe el nombre completo del chofer.") : t("There are more. Type the whole number.", "Hay más. Escribe el número completo.")}</p>}
            </>}
      </div>
    </section>
  );
}

/** Lo mismo si no existe que si no se puede ver: decir otra cosa sería decir que existe. */
const noLoEncontre = (de: "orden" | "ruta" | "hoy", t: Traduce): string => (de === "orden" ? t("I didn't find that order, or it isn't available to you.", "No encontré esa orden, o no está disponible para ti.")
  : de === "ruta" ? t("I didn't find that route, or it isn't available to you.", "No encontré esa ruta, o no está disponible para ti.")
  : t("Today's deliveries aren't available to you.", "Las entregas de hoy no están disponibles para ti."));

function CuentaDeHoy({ c, dia }: { c: MiDia; dia: string }) {
  const { t } = usePrefs();
  const de = c.alcance === "mias" ? t("Your deliveries today", "Tus entregas de hoy") : c.alcance === "tienda" ? t(`${c.tienda} today`, `${c.tienda} hoy`) : t("All the stores today", "Todas las tiendas hoy");
  const filas = [[t("Deliveries for today", "Entregas para hoy"), c.total], [t("Delivered", "Entregadas"), c.entregadas], [t("On the way", "En camino"), c.enCamino], [t("Still to go out", "Por salir"), c.porSalir], [t("Without a driver", "Sin chofer"), c.sinChofer]] as const;
  return (
    <>
      <p><strong>{de}</strong> · {dia}</p>
      {c.total === 0 ? <p>{t("No deliveries for today.", "No hay entregas para hoy.")}</p>
        : <dl className="chat-resumen-bot">{filas.map(([texto, n]) => <div key={texto}><dt>{texto}</dt><dd>{n}</dd></div>)}</dl>}
      <p className="chat-nota">{t("Counts only the orders you can see.", "Cuenta solo las órdenes que tú puedes ver.")}</p>
    </>
  );
}

function Ayuda({ onComoMensaje }: { onComoMensaje: () => void }) {
  const { t } = usePrefs();
  return (
    <>
      <p>{t("This is what you can ask me:", "Esto es lo que me puedes preguntar:")}</p>
      <ul className="chat-respuesta-ayuda">
        <li><code>{t("/order 123456", "/orden 123456")}</code> {t("an invoice, PO or order number", "una factura, un PO o un número de orden")}</li>
        <li><code>{t("/route Name", "/ruta Nombre")}</code> {t("a driver's route; add «tomorrow» for the next day", "la ruta de un chofer; añade «mañana» para el día siguiente")}</li>
        <li><code>{t("/today", "/hoy")}</code> {t("today's deliveries, in numbers", "las entregas de hoy, en números")}</li>
      </ul>
      <p className="chat-nota">{t("Your text is still in the box and hasn't been sent.", "Tu texto sigue en el cuadro y no se ha enviado.")} <button type="button" className="chat-enlace" onClick={onComoMensaje}>{t("Send it as a message", "Enviarlo como mensaje")}</button></p>
    </>
  );
}
