"use client";

import "../preguntas/preguntas.css";
import "./reportes.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { contesta, empiezaElDia, etiquetaDeReporte, type ConsultaDeReportes, type Periodo, type RespuestaDeReportes as Respuesta } from "@/lib/chat/reportes";
import { fuenteDeReportes } from "@/lib/chat/reportes-fuente";
import type { Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { fmtDateShort, isoInTZ, shiftDateISO } from "@/lib/utils";
import { FotoDelBot } from "../bot/MensajeDelBot";
import { Icono, useEntorno } from "../Comunes";
import { useRegistros } from "../registros/useRegistros";
import { useReportes } from "./useReportes";

export interface ConsultaHecha { c: ConsultaDeReportes; texto: string; n: number }

/** Lo que contesta iFloor a «reports Filomena this month»: solo aquí, sin mandar ni guardar nada, como /orden y /hoy. */
export function RespuestaDeReportes({ hecha, onComoMensaje, onCerrar }: { hecha: ConsultaHecha; onComoMensaje: () => void; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const { veMensaje } = useEntorno();
  const { canal, gente } = useReportes()!;
  const [r, setR] = useState<Respuesta | "leyendo" | "fallo">("leyendo");
  const vivo = useRef(true);
  const { c } = hecha;
  const pregunta = useCallback(() => {
    setR("leyendo");
    const filas = fuenteDeReportes().lista(c.es === "pendientes" ? { pendientes: true } : { desde: empiezaElDia(c.periodo.desde), hasta: empiezaElDia(shiftDateISO(c.periodo.hasta, 1)) });
    Promise.all([filas, c.nombre ? gente() : []]).then(([f, g]) => { if (vivo.current) setR(contesta(c, f, g)); }, () => { if (vivo.current) setR("fallo"); });
  }, [c, gente]);
  useEffect(() => { vivo.current = true; pregunta(); return () => { vivo.current = false; }; }, [pregunta]);

  const cuando = c.es === "pendientes" ? t("without an order", "sin orden") : dicePeriodo(c.periodo, t);
  return (
    <section className="chat-respuesta" aria-label={t("Answer from iFloor", "Respuesta de iFloor")} data-respuesta-de-reportes>
      <header>
        <FotoDelBot />
        <p><strong>iFloor</strong> <small>{t("Only you can see this", "Solo tú ves esto")}</small></p>
        <button type="button" className="chat-icono" aria-label={t("Close the answer", "Cerrar la respuesta")} title={t("Close", "Cerrar")} onClick={onCerrar}><Icono de="cerrar" /></button>
      </header>
      <p className="chat-respuesta-pregunta" title={hecha.texto}>{hecha.texto}</p>
      <div className="chat-respuesta-cuerpo" role="status">
        {r === "leyendo" ? <p className="chat-nota">{t("Looking…", "Buscando…")}</p>
          : r === "fallo" ? <p>{t("Couldn't look it up. Check your connection.", "No se pudo buscar. Revisa tu conexión.")} <button type="button" className="chat-enlace" onClick={pregunta}>{t("Try again", "Reintentar")}</button></p>
          : r.es === "nadie" ? <p>{t(`I didn't find anyone named «${r.nombre}».`, `No encontré a nadie con el nombre «${r.nombre}».`)} <button type="button" className="chat-enlace" onClick={onComoMensaje}>{t("Send it as a message", "Enviarlo como mensaje")}</button></p>
          : <>
              <p><strong>{r.total === 1 ? t("1 report", "1 reporte") : t(`${r.total} reports`, `${r.total} reportes`)}</strong>{r.quienes.length ? " · " + r.quienes.join(", ") : ""} · {cuando}</p>
              <ul className="chat-reporte-lista">
                {r.renglones.map((x) => (
                  <li key={x.historial_id} data-anulado={x.anulado_en ? "" : undefined}>
                    <p><span className="chat-reporte-nombre">{x.empleado}</span> · {etiquetaDeReporte(x.tipo, lang)}</p>
                    <p>{x.texto}</p>
                    <p className="chat-nota">
                      {fmtDateShort(isoInTZ(new Date(x.en)), lang)} · {x.orden_id ? <AbreOrden id={x.orden_id} texto={x.orden_texto ?? ""} /> : t("order pending", "orden pendiente")} · {t("by", "por")} {x.autor_nombre} · <button type="button" className="chat-enlace" onClick={() => { onCerrar(); if (canal) veMensaje(canal, x.tarjeta_id); }}>{t("See the card", "Ver la tarjeta")}</button>
                      {x.anulado_en && <> · {t("voided", "anulado")}: {x.anulado_motivo}</>}
                    </p>
                  </li>
                ))}
              </ul>
            </>}
      </div>
    </section>
  );
}

/** La orden se abre aquí mismo, encima del chat. Antes hay que saber si la puedo ver: se lee al pintarla. */
function AbreOrden({ id, texto }: { id: string; texto: string }) {
  const hay = useRegistros();
  const libreta = hay?.libreta;
  useEffect(() => { libreta?.apunta({ t: "orden", id }); }, [libreta, id]);
  return <button type="button" className="chat-enlace" onClick={(e) => hay?.abre({ t: "orden", id }, e.currentTarget)}>{texto}</button>;
}

const dicePeriodo = (p: Periodo, t: Traduce): string => ({
  hoy: t("today", "hoy"), ayer: t("yesterday", "ayer"), semana: t("this week", "esta semana"), "semana-pasada": t("last week", "la semana pasada"), mes: t("this month", "este mes"), "mes-pasado": t("last month", "el mes pasado"),
  año: t("this year", "este año"), dias: t(`last ${p.n} days`, `últimos ${p.n} días`),
}[p.es]);
