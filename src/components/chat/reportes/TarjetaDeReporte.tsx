"use client";

import "./reportes.css";
import { useState } from "react";
import type { Mensaje } from "@/lib/chat/contrato";
import { leeRegistros } from "@/lib/chat/registros";
import { LARGO_DEL_MOTIVO, datosDe, etiquetaDeReporte, loQueFalta, pareceReporte, personasQue, type AccionDeReporte, type DatosDeReporte, type PersonaDelReporte, type PersonaReportable, type Reporte } from "@/lib/chat/reportes";
import { textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { fmtDateTime } from "@/lib/utils";
import { Fallo, useEntorno } from "../Comunes";
import { codigoDe } from "../estado/useChat";
import { ElegirOrden } from "../registros/ElegirOrden";
import { TarjetasDelMensaje } from "../registros/TarjetasDelMensaje";
import { EditarReporte, ElegirEmpleado, detalleDeEmpleado } from "./EditarReporte";
import { useGente, useReporte, useReportes } from "./useReportes";

/** La tarjeta que publica iFloor por cada reporte: por confirmar, guardada o cancelada. Lo que dice se lee con la sesión de quien mira. */
export function TarjetaDeReporte({ id, v }: { id: string; v: number }) {
  const reportes = useReportes();
  return reportes?.canal ? <Tarjeta key={id} id={id} v={v} /> : null;
}

function Tarjeta({ id, v }: { id: string; v: number }) {
  const { t } = usePrefs();
  const { libreta } = useReportes()!;
  const r = useReporte(libreta, id, v);
  if (r === "leyendo") return <div className="chat-reporte" aria-busy><p className="chat-nota">{t("Loading…", "Cargando…")}</p></div>;
  if (r === "no") return <div className="chat-reporte"><p className="chat-nota">{t("This report isn't available to you.", "Este reporte no está disponible para ti.")}</p></div>;
  if (r === "fallo") return <div className="chat-reporte"><p>{t("The report couldn't be loaded.", "No se pudo cargar el reporte.")} <button type="button" className="chat-enlace" onClick={() => void libreta.relee(id)}>{t("Try again", "Reintentar")}</button></p></div>;
  return <Leida r={r} />;
}

type Abierto = "editar" | "orden" | "ligar" | { persona: number } | { anula: string } | null;

function Leida({ r }: { r: Reporte }) {
  const { t, lang } = usePrefs();
  const { hace } = useReportes()!;
  const { avisa } = useEntorno();
  const [abierto, setAbierto] = useState<Abierto>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const porConfirmar = r.estado === "por_confirmar", muevo = r.puedo && porConfirmar;
  const falta = loQueFalta(r);
  const gente = useGente(muevo && falta.includes("elegir"));

  const corre = async (a: AccionDeReporte): Promise<boolean> => {
    setOcupado(true); setError(null);
    try { await hace(r.id, a); return true; } catch (e) {
      const codigo = codigoDe(e);
      setError(codigo === "no-valido" ? t("It couldn't be done: the report changed. This is how it is now; check it and try again.", "No se pudo: el reporte cambió. Así está ahora; revísalo e inténtalo otra vez.") : textoDeError(codigo, t));
      return false;
    } finally { setOcupado(false); }
  };
  const cambia = (d: Partial<DatosDeReporte>) => corre({ accion: "editar", id: r.id, version: r.version, datos: { ...datosDe(r), ...d } });
  /** La persona del renglón «n»; si ya estaba en el reporte, el renglón sobra. */
  const pon = (n: number, id: string | null) => {
    const personas = datosDe(r).personas;
    return cambia({ personas: id && !personas.some((p) => p.id === id) ? personas.map((p, i) => (i === n ? { ...p, id } : p)) : personas.filter((_, i) => i !== n) });
  };
  const guarda = async () => { if (await corre({ accion: "guardar", id: r.id, version: r.version })) avisa(r.personas.length === 1 ? t("Saved to the employee's file", "Guardado en el expediente") : t(`Saved to ${r.personas.length} employee files`, `Guardado en ${r.personas.length} expedientes`)); };
  const vivos = r.personas.filter((p) => !p.anulado_en).length;

  return (
    <section className="chat-reporte" data-reporte={r.id} data-estado={r.estado} aria-label={t("Order report", "Reporte de orden")}>
      <header>
        <strong>{etiquetaDeReporte(r.tipo, lang)}</strong>
        <span className="chat-reporte-estado">{porConfirmar ? t("Not saved yet", "Sin guardar") : r.estado === "cancelado" ? t("Canceled", "Cancelado") : vivos ? t("Saved", "Guardado") : t("Voided", "Anulado")}</span>
        {r.estado === "guardado" && r.pendiente && vivos > 0 && <span className="chat-reporte-estado pendiente">{t("Order pending", "Orden pendiente")}</span>}
      </header>

      <ul className="chat-reporte-personas" aria-label={t("People", "Personas")}>
        {r.personas.map((p, n) => (
          <Persona key={(p.id ?? "") + n} p={p} muevo={muevo} ocupado={ocupado} gente={gente} onElige={(id) => void pon(n, id)} onBusca={() => setAbierto({ persona: n })}
            anulable={r.puedo && r.estado === "guardado"} anula={typeof abierto === "object" && !!abierto && "anula" in abierto && abierto.anula === p.historial} onAnula={(si) => { setError(null); setAbierto(si ? { anula: p.historial! } : null); }}
            onAnular={async (motivo) => { if (await corre({ accion: "anular", historial: p.historial!, motivo })) setAbierto(null); }} />
        ))}
        {!r.personas.length && <li className="chat-reporte-aviso">{t("Who is it about? Tap «Edit» to add the person.", "¿De quién es? Toca «Editar» para añadir a la persona.")}</li>}
      </ul>

      {r.orden_id ? <TarjetasDelMensaje registros={[{ t: "orden", id: r.orden_id }]} />
        : r.pendiente ? <p className="chat-reporte-orden">{t("Order number pending", "Número de orden pendiente")}</p>
        : muevo ? (
          <div className="chat-reporte-aviso">
            <p>{r.orden_texto ? t(`I didn't find order «${r.orden_texto}», or there is more than one.`, `No encontré la orden «${r.orden_texto}», o hay más de una.`) : t("Which order is it?", "¿Qué orden es?")}</p>
            <div className="chat-reporte-opciones">
              <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => setAbierto("orden")}>{t("Choose the order", "Elegir la orden")}</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => void cambia({ pendiente: true, orden_id: null, orden_texto: null })}>{t("It's pending", "Está pendiente")}</button>
            </div>
          </div>
        ) : <p className="chat-reporte-orden">{r.orden_texto ?? t("No order", "Sin orden")}</p>}

      {r.texto ? <p className="chat-reporte-texto">{r.texto}</p> : <p className="chat-reporte-aviso">{t("What happened? Tap «Edit» to write it.", "¿Qué pasó? Toca «Editar» para escribirlo.")}</p>}
      <p className="chat-nota">
        {t("Reported by", "Reportado por")} {r.autor_nombre} · {fmtDateTime(r.guardado_en ?? r.creado_en)}
        {r.guardado_por_nombre && r.guardado_por_nombre !== r.autor_nombre && <> · {t("saved by", "guardado por")} {r.guardado_por_nombre}</>}
        {r.fotos > 0 && <> · {r.fotos === 1 ? t("1 file on the message", "1 archivo en el mensaje") : t(`${r.fotos} files on the message`, `${r.fotos} archivos en el mensaje`)}</>}
      </p>
      <Fallo texto={error} />

      {muevo && (
        <footer>
          <button type="button" className="btn btn-primary btn-sm" disabled={ocupado || falta.length > 0} onClick={() => void guarda()}>{r.personas.length > 1 ? t(`Save for ${r.personas.length} people`, `Guardar a ${r.personas.length} personas`) : t("Save", "Guardar")}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => setAbierto("editar")}>{t("Edit", "Editar")}</button>
          <button type="button" className="btn btn-ghost btn-sm chat-reporte-cancela" disabled={ocupado} onClick={() => void corre({ accion: "cancelar", id: r.id })}>{t("Cancel", "Cancelar")}</button>
        </footer>
      )}
      {r.puedo && r.estado === "guardado" && r.pendiente && vivos > 0 && (
        <footer><button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => setAbierto("ligar")}>{t("Link the order", "Ligar la orden")}</button></footer>
      )}

      {abierto === "editar" && <EditarReporte r={r} onCerrar={() => setAbierto(null)} />}
      {(abierto === "orden" || abierto === "ligar") && (
        <ElegirOrden una elegidos={[]} onCerrar={() => setAbierto(null)} onAnade={([x]) => {
          const era = abierto;
          setAbierto(null);
          if (x?.registro.t !== "orden") return;
          void (era === "ligar" ? corre({ accion: "ligar", id: r.id, orden: x.registro.id }) : cambia({ orden_id: x.registro.id, orden_texto: null, pendiente: false }));
        }} />
      )}
      {typeof abierto === "object" && abierto && "persona" in abierto && <ElegirEmpleado onCerrar={() => setAbierto(null)} onElige={(g) => { const { persona } = abierto; setAbierto(null); void pon(persona, g.id); }} />}
    </section>
  );
}

function Persona({ p, muevo, ocupado, gente, onElige, onBusca, anulable, anula, onAnula, onAnular }: {
  p: PersonaDelReporte; muevo: boolean; ocupado: boolean; gente: PersonaReportable[] | null; onElige: (id: string | null) => void; onBusca: () => void;
  anulable: boolean; anula: boolean; onAnula: (si: boolean) => void; onAnular: (motivo: string) => Promise<void>;
}) {
  const { t } = usePrefs();
  const [motivo, setMotivo] = useState("");
  if (!p.id) {
    const son = gente ? personasQue(p.escrito, gente) : [];
    return (
      <li className="chat-reporte-aviso">
        {son.length > 1 ? (
          <>
            <p>{t(`There are ${son.length} people named «${p.escrito}». Which one?`, `Hay ${son.length} personas con el nombre «${p.escrito}». ¿Cuál es?`)}</p>
            <div className="chat-reporte-opciones">{son.map((g) => <button key={g.id} type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => onElige(g.id)}>{g.nombre} · {detalleDeEmpleado(g, t)}</button>)}</div>
          </>
        ) : (
          <>
            <p>{muevo && !gente ? "«" + p.escrito + "»" : t(`I didn't find anyone named «${p.escrito}».`, `No encontré a nadie con el nombre «${p.escrito}».`)}</p>
            {muevo && <div className="chat-reporte-opciones">
              <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={onBusca}>{t("Choose the person", "Elegir a la persona")}</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} onClick={() => onElige(null)}>{t("Remove", "Quitar")}</button>
            </div>}
          </>
        )}
      </li>
    );
  }
  return (
    <li data-anulado={p.anulado_en ? "" : undefined}>
      <span className="chat-reporte-nombre">{p.nombre ?? p.escrito}</span>
      {p.anulado_en && <small>{t("Voided by", "Anulado por")} {p.anulado_por} · {fmtDateTime(p.anulado_en)} · {p.anulado_motivo}</small>}
      {anulable && !p.anulado_en && !anula && <button type="button" className="chat-enlace" onClick={() => onAnula(true)} aria-label={t(`Void the report about ${p.nombre}`, `Anular el reporte de ${p.nombre}`)}>{t("Void", "Anular")}</button>}
      {anula && !p.anulado_en && (
        <form className="chat-reporte-anula" onSubmit={(e) => { e.preventDefault(); if (motivo.trim()) void onAnular(motivo.trim()); }}>
          <input autoFocus value={motivo} maxLength={LARGO_DEL_MOTIVO} onChange={(e) => setMotivo(e.target.value)} aria-label={t("Why is it voided?", "¿Por qué se anula?")} placeholder={t("Why is it voided?", "¿Por qué se anula?")}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onAnula(false); } }} />
          <button type="submit" className="btn btn-danger btn-sm" disabled={ocupado || !motivo.trim()}>{t("Void", "Anular")}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAnula(false)}>{t("Back", "Volver")}</button>
        </form>
      )}
    </li>
  );
}

/** Bajo un mensaje MÍO que parece un reporte y no tiene tarjeta: se cerró la página a medias, falló la red o no se entendió. */
export function SinTarjeta({ m }: { m: Mensaje }) {
  const { yo } = useEntorno();
  const reportes = useReportes();
  return reportes?.canal === m.conversacion_id && m.autor_id === yo && m.tipo === "normal" && !m.hilo_de && pareceReporte(m.cuerpo) ? <PreparaLaTarjeta m={m} /> : null;
}
function PreparaLaTarjeta({ m }: { m: Mensaje }) {
  const { t } = usePrefs();
  const { libreta, prepara, preparando } = useReportes()!;
  const r = useReporte(libreta, m.id), va = preparando.has(m.id);
  if (va) return <p className="chat-nota" role="status">{t("Preparing the card…", "Preparando la tarjeta…")}</p>;
  if (r !== "no") return null;
  return <p><button type="button" className="chat-enlace" onClick={() => void prepara({ id: m.id, cuerpo: m.cuerpo, registros: leeRegistros(m.meta) })}>{t("Prepare the card", "Preparar la tarjeta")}</button></p>;
}
