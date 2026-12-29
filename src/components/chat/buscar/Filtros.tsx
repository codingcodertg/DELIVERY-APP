"use client";

import { useId, useState } from "react";
import { SIN_FILTROS, type FiltrosElegidos } from "@/lib/chat/filtros";
import { detalleDePersona } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { useEntorno } from "../Comunes";

/** De quién, dónde y entre qué días. En el teléfono se despliega con su botón, que dice cuántos hay puestos. */
export function Filtros({ elegidos, puestos, conversacionId, onCambia, alQuitar }: {
  elegidos: FiltrosElegidos; puestos: number;
  /** La conversación abierta: se puede elegir aunque no sea mía (un canal público que estoy mirando). */
  conversacionId: string | null;
  onCambia: (f: FiltrosElegidos) => void;
  /** «Quitar filtros» desaparece al pulsarlo: el foco se lleva a otro sitio. */
  alQuitar: () => void;
}) {
  const { t } = usePrefs();
  const { chat, telefono, nombreDeFila } = useEntorno();
  const [abierto, setAbierto] = useState(false);
  const id = useId();
  const { filas, fichas, publicos, personas } = chat.estado;
  const porTexto = (a: { texto: string }, b: { texto: string }) => a.texto.localeCompare(b.texto);

  const gente = [...personas.values()].filter((p) => p.full_name.trim());
  const veces = new Map<string, number>();
  for (const p of gente) veces.set(p.full_name.trim(), (veces.get(p.full_name.trim()) ?? 0) + 1);
  // Quien ya no está también escribió. Dos con el mismo nombre se distinguen por su tienda y su puesto.
  const autores = gente.map((p) => {
    const nombre = p.full_name.trim(), detalle = veces.get(nombre)! > 1 ? detalleDePersona(p) : "";
    return { id: p.id, texto: nombre + (detalle ? " · " + detalle : "") + (p.left_at ? t(" (no longer here)", " (ya no está)") : "") };
  }).sort(porTexto);
  const sitios = filas.map((f) => ({ id: f.conversacion_id, texto: (f.tipo === "canal" ? "# " : "") + nombreDeFila(f) })).sort(porTexto);
  if (conversacionId && !filas.some((f) => f.conversacion_id === conversacionId)) {
    const c = fichas.get(conversacionId) ?? publicos?.find((x) => x.id === conversacionId);
    sitios.unshift({ id: conversacionId, texto: c?.nombre ? "# " + c.nombre : t("This conversation", "Esta conversación") });
  }

  const pon = (cual: keyof FiltrosElegidos) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onCambia({ ...elegidos, [cual]: e.target.value });
  const lista = (cual: "de" | "en", rotulo: string, todos: string, opciones: { id: string; texto: string }[]) => (
    <div><label className="chat-rotulo" htmlFor={id + cual}>{rotulo}</label>
      <select id={id + cual} value={elegidos[cual]} onChange={pon(cual)}><option value="">{todos}</option>{opciones.map((o) => <option key={o.id} value={o.id}>{o.texto}</option>)}</select></div>
  );
  const dia = (cual: "desde" | "hasta", rotulo: string) => (
    <div><label className="chat-rotulo" htmlFor={id + cual}>{rotulo}</label><input id={id + cual} type="date" value={elegidos[cual]} onChange={pon(cual)} /></div>
  );
  return (
    // «search»: una fecha puesta aquí es un filtro, no algo escrito que se pierda al salir (lib/atras-android/pagina.ts).
    <div className="chat-filtros" role="search" aria-label={t("Filters", "Filtros")}>
      {telefono && (
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto((x) => !x)}>
          {t("Filters", "Filtros")}{puestos > 0 && ` (${puestos})`}
        </button>
      )}
      {puestos > 0 && <button type="button" className="chat-enlace" onClick={() => { onCambia(SIN_FILTROS); alQuitar(); }}>{t("Clear filters", "Quitar filtros")}</button>}
      <div id={id} className="chat-filtros-campos" hidden={telefono && !abierto}>
        {lista("de", t("From", "De"), t("Anyone", "Cualquiera"), autores)}
        {lista("en", t("In", "En"), t("Everywhere", "En todas"), sitios)}
        {dia("desde", t("Since", "Desde"))}
        {dia("hasta", t("Until", "Hasta"))}
      </div>
    </div>
  );
}
