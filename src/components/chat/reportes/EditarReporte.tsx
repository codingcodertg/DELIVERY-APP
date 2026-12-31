"use client";

import "./reportes.css";
import { useId, useState } from "react";
import { LARGO_DEL_TEXTO, PERSONAS_POR_REPORTE, TIPOS_DE_REPORTE, datosDe, personasQue, type DatosDeReporte, type PersonaReportable, type Reporte, type TipoDeReporte } from "@/lib/chat/reportes";
import type { Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Fallo, Icono, useCorre } from "../Comunes";
import { ElegirOrden } from "../registros/ElegirOrden";
import { useGente, useReportes } from "./useReportes";

export const detalleDeEmpleado = (g: PersonaReportable, t: Traduce): string => [g.tienda ?? t("No store", "Sin tienda"), g.puesto].filter(Boolean).join(" · ");

/** Elegir a un empleado de los que puedo reportar: con o sin cuenta en el hub. */
function BuscaEmpleado({ fuera = [], onElige, foco = false }: { fuera?: readonly (string | null)[]; onElige: (g: PersonaReportable) => void; foco?: boolean }) {
  const { t } = usePrefs();
  const gente = useGente(true);
  const [texto, setTexto] = useState("");
  const libres = (gente ?? []).filter((g) => !fuera.includes(g.id)), son = texto.trim() ? personasQue(texto, libres) : libres;
  const buscar = t("Employee's name", "Nombre del empleado");
  return (
    <div className="chat-reporte-busca">
      <input type="search" data-foco={foco ? "" : undefined} value={texto} onChange={(e) => setTexto(e.target.value)} aria-label={buscar} placeholder={buscar} autoComplete="off"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (son.length === 1) { onElige(son[0]); setTexto(""); } } }} />
      {(foco || texto.trim()) && (
        <ul>
          {son.map((g) => <li key={g.id}><button type="button" onClick={() => { onElige(g); setTexto(""); }}><span>{g.nombre}</span><small>{detalleDeEmpleado(g, t)}</small></button></li>)}
          {!son.length && <li className="chat-nota">{gente ? t("Nobody with that name that you can report", "Nadie con ese nombre a quien puedas reportar") : t("Loading…", "Cargando…")}</li>}
        </ul>
      )}
    </div>
  );
}
export function ElegirEmpleado({ onElige, onCerrar }: { onElige: (g: PersonaReportable) => void; onCerrar: () => void }) {
  const { t } = usePrefs();
  return <Dialogo titulo={t("Choose the person", "Elegir a la persona")} onCerrar={onCerrar}><BuscaEmpleado foco onElige={onElige} /></Dialogo>;
}

export function EditarReporte({ r, onCerrar }: { r: Reporte; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const { hace } = useReportes()!;
  const { ocupado, error, corre } = useCorre();
  const [d, setD] = useState<DatosDeReporte>(() => datosDe(r));
  // Con qué nombre se ve cada quien: el id no dice nada.
  const [nombres, setNombres] = useState<ReadonlyMap<string, string>>(() => new Map(r.personas.flatMap((p) => (p.id && p.nombre ? [[p.id, p.nombre] as const] : []))));
  const [orden, setOrden] = useState<string | null>(r.orden_texto);
  const [eligiendo, setEligiendo] = useState(false);
  const id = useId();
  const cambia = (x: Partial<DatosDeReporte>) => setD((y) => ({ ...y, ...x }));
  // La orden se elige ENCIMA de este diálogo; mientras, este no se pinta y lo cambiado sigue en «d».
  if (eligiendo) return <ElegirOrden una elegidos={[]} onCerrar={() => setEligiendo(false)} onAnade={([x]) => { if (x?.registro.t === "orden") { cambia({ orden_id: x.registro.id, orden_texto: null, pendiente: false }); setOrden(x.etiqueta); } setEligiendo(false); }} />;
  return (
    <Dialogo titulo={t("Edit the report", "Editar el reporte")} onCerrar={onCerrar}>
      <form className="chat-reporte-edita" data-unsaved="" onSubmit={(e) => { e.preventDefault(); void corre(async () => { await hace(r.id, { accion: "editar", id: r.id, version: r.version, datos: d }); onCerrar(); }); }}>
        <fieldset>
          <legend>{t("People", "Personas")}</legend>
          <ul className="chat-reporte-fichas">
            {d.personas.map((p, n) => {
              const nombre = (p.id && nombres.get(p.id)) || p.escrito;
              return <li key={(p.id ?? "") + n} data-falta={p.id ? undefined : ""}>{nombre}{!p.id && " ?"}<button type="button" className="chat-icono" aria-label={t("Remove ", "Quitar a ") + nombre} onClick={() => cambia({ personas: d.personas.filter((_, i) => i !== n) })}><Icono de="cerrar" tam={14} /></button></li>;
            })}
          </ul>
          {d.personas.length < PERSONAS_POR_REPORTE && <BuscaEmpleado fuera={d.personas.map((p) => p.id)} onElige={(g) => { setNombres((m) => new Map(m).set(g.id, g.nombre)); cambia({ personas: [...d.personas, { escrito: g.nombre, id: g.id }] }); }} />}
        </fieldset>
        <fieldset>
          <legend>{t("Order", "Orden")}</legend>
          <div className="chat-reporte-opciones">
            {!d.pendiente && <span>{d.orden_id ? orden : orden ? "«" + orden + "» ?" : t("None", "Ninguna")}</span>}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEligiendo(true)}>{d.orden_id ? t("Change", "Cambiar") : t("Choose the order", "Elegir la orden")}</button>
            <label className="chat-casilla"><input type="checkbox" checked={d.pendiente} onChange={(e) => cambia({ pendiente: e.target.checked })} /><span>{t("Order number pending", "Número de orden pendiente")}</span></label>
          </div>
        </fieldset>
        <label htmlFor={id + "t"}>{t("Type", "Tipo")}</label>
        <select id={id + "t"} value={d.tipo} onChange={(e) => cambia({ tipo: e.target.value as TipoDeReporte })}>{TIPOS_DE_REPORTE.map((x) => <option key={x.id} value={x.id}>{x[lang]}</option>)}</select>
        <label htmlFor={id + "x"}>{t("What happened", "Qué pasó")}</label>
        <textarea id={id + "x"} rows={4} maxLength={LARGO_DEL_TEXTO} value={d.texto} onChange={(e) => cambia({ texto: e.target.value })} />
        <Fallo texto={error} />
        <div className="chat-dialogo-pie">
          <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Back", "Volver")}</button>
          <button type="submit" className="btn btn-primary" disabled={ocupado}>{t("Update the card", "Actualizar la tarjeta")}</button>
        </div>
      </form>
    </Dialogo>
  );
}
