"use client";

import { useId, useState } from "react";
import type { Persona } from "@/lib/chat/contrato";
import { detalleDePersona, filtraPersonas } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Foto, Icono, useEntorno } from "./Comunes";

/**
 * Buscar personas y elegir varias. Flechas y Enter para elegir; Retroceso con el campo vacío quita la última. Con alguien
 * ya elegido y el campo vacío, Enter termina (`onListo`): escribir un nombre, Enter, Enter, sin tocar el ratón.
 */
export function SelectorDePersonas({ elegidas, onCambia, tope, sin = [], etiqueta, enfoca = false, onListo }: {
  elegidas: Persona[]; onCambia: (p: Persona[]) => void; tope?: number; sin?: readonly string[]; etiqueta: string; enfoca?: boolean; onListo?: () => void;
}) {
  const { t } = usePrefs();
  const { yo, chat } = useEntorno();
  const [consulta, setConsulta] = useState("");
  const [i, setI] = useState(0);
  const id = useId();
  const lleno = tope !== undefined && elegidas.length >= tope;
  const gente = lleno ? [] : filtraPersonas(consulta, [...chat.estado.personas.values()], { yo, tope: 50, sin: [...sin, ...elegidas.map((p) => p.id)] });
  const cual = Math.min(i, gente.length - 1);
  const elige = (p: Persona) => { onCambia([...elegidas, p]); setConsulta(""); setI(0); };
  const tecla = (e: React.KeyboardEvent) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && gente.length) { e.preventDefault(); setI((cual + (e.key === "ArrowDown" ? 1 : -1) + gente.length) % gente.length); }
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!consulta.trim() && elegidas.length && onListo) onListo();
      else if (gente[cual]) elige(gente[cual]);
    }
    else if (e.key === "Backspace" && !consulta && elegidas.length) onCambia(elegidas.slice(0, -1));
  };
  return (
    <div className="chat-selector">
      {elegidas.length > 0 && (
        <ul className="chat-elegidas" aria-label={t("Chosen people", "Personas elegidas")}>
          {elegidas.map((p) => (
            <li key={p.id}>{p.full_name}
              <button type="button" aria-label={t(`Remove ${p.full_name}`, `Quitar a ${p.full_name}`)} onClick={() => onCambia(elegidas.filter((x) => x.id !== p.id))}><Icono de="cerrar" tam={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <input type="text" data-foco={enfoca ? "" : undefined} autoFocus={enfoca} value={consulta} disabled={lleno && !onListo} readOnly={lleno} role="combobox" aria-label={etiqueta} placeholder={t("Search by name…", "Buscar por nombre…")}
        aria-expanded={gente.length > 0} aria-controls={id} aria-autocomplete="list" aria-activedescendant={gente.length ? id + cual : undefined} autoComplete="off"
        onChange={(e) => { setConsulta(e.target.value); setI(0); }} onKeyDown={tecla} />
      {lleno && <p className="chat-nota">{t("That's the maximum for one conversation.", "Ese es el máximo para una conversación.")}</p>}
      <ul id={id} className="chat-opciones" role="listbox" aria-label={etiqueta}>
        {gente.map((p, n) => (
          <li key={p.id} id={id + n} role="option" aria-selected={n === cual} ref={n === cual ? aLaVista : undefined} onClick={() => elige(p)}>
            <Foto nombre={p.full_name} url={p.avatar_url} clase="chica" /><span>{p.full_name}</span><small>{detalleDePersona(p)}</small>
          </li>
        ))}
      </ul>
      {!lleno && gente.length === 0 && <p className="chat-nota">{t("Nobody matches.", "Nadie coincide.")}</p>}
    </div>
  );
}

/** El renglón elegido con las flechas, siempre a la vista. */
export const aLaVista = (el: HTMLElement | null) => { el?.scrollIntoView({ block: "nearest" }); };
