"use client";

import { REACCIONES_RAPIDAS, type Mensaje } from "@/lib/chat/contrato";
import { GRUPOS_DE_EMOJI, agrupaReacciones, nombreDeEmoji, quienReacciono } from "@/lib/chat/reacciones";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Icono, useEntorno } from "./Comunes";

const useGrupos = (m: Mensaje) => { const { chat, yo } = useEntorno(); return agrupaReacciones(chat.estado.reacciones.get(m.id) ?? [], yo); };

/** Bajo el mensaje: cada emoji con su número, los míos resaltados; al pasar se ve quién, y tocar pone o quita la mía. */
export function FilaDeReacciones({ m, puedo, onReaccionar, onMas }: { m: Mensaje; puedo: boolean; onReaccionar: (emoji: string) => void; onMas: () => void }) {
  const { t } = usePrefs();
  const { yo, nombreDe } = useEntorno();
  const grupos = useGrupos(m);
  if (!grupos.length) return null;
  const mas = t("Add a reaction", "Agregar una reacción");
  return (
    <ul className="chat-reacciones" aria-label={t("Reactions", "Reacciones")}>
      {grupos.map((g) => {
        const quien = quienReacciono(g, yo, nombreDe, t);
        return (
          <li key={g.emoji}>
            <button type="button" tabIndex={-1} className="chat-reaccion" aria-pressed={g.mia} disabled={!puedo} title={quien} aria-label={`${nombreDeEmoji(g.emoji, t)}, ${g.personas.length}: ${quien}`} onClick={() => onReaccionar(g.emoji)}>
              <span aria-hidden>{g.emoji}</span><span aria-hidden>{g.personas.length}</span>
            </button>
          </li>
        );
      })}
      {puedo && <li><button type="button" tabIndex={-1} className="chat-reaccion mas" aria-label={mas} title={mas} onClick={onMas}><Icono de="carita" tam={16} /></button></li>}
    </ul>
  );
}

/** Las seis de un toque y «más». En la barra que sale al pasar por el mensaje y en la hoja de acciones. */
export function ReaccionesRapidas({ m, onReaccionar, onMas, enHoja = false }: { m: Mensaje; onReaccionar: (emoji: string) => void; onMas: () => void; enHoja?: boolean }) {
  const { t } = usePrefs();
  const mias = new Set(useGrupos(m).filter((g) => g.mia).map((g) => g.emoji));
  const mas = t("More reactions", "Más reacciones");
  const tab = enHoja ? undefined : -1;
  return (
    <div className={"chat-rapidas" + (enHoja ? " en-hoja" : "")} role="group" aria-label={t("React", "Reaccionar")}>
      {REACCIONES_RAPIDAS.map((e, i) => {
        const nombre = nombreDeEmoji(e, t);
        return <button key={e} type="button" tabIndex={tab} data-foco={enHoja && i === 0 ? "" : undefined} className="chat-emoji" aria-pressed={mias.has(e)} aria-label={nombre} title={nombre} onClick={() => onReaccionar(e)}>{e}</button>;
      })}
      <button type="button" tabIndex={tab} className="chat-icono" aria-label={mas} title={mas} onClick={onMas}><Icono de="carita" /></button>
    </div>
  );
}

/** En la hoja de acciones (teléfono y teclado, donde no hay «pasar por encima»): quién puso cada una. */
export function QuienReacciono({ m }: { m: Mensaje }) {
  const { t } = usePrefs();
  const { yo, nombreDe } = useEntorno();
  const grupos = useGrupos(m);
  if (!grupos.length) return null;
  return (
    <ul className="chat-quien-reacciono" aria-label={t("Who reacted", "Quién reaccionó")}>
      {grupos.map((g) => <li key={g.emoji}><span role="img" aria-label={nombreDeEmoji(g.emoji, t)}>{g.emoji}</span> {quienReacciono(g, yo, nombreDe, t)}</li>)}
    </ul>
  );
}

/** Los emoji comunes, por grupos. Elegir uno cierra. */
export function SelectorDeEmoji({ m, onReaccionar, onCerrar }: { m: Mensaje; onReaccionar: (emoji: string) => void; onCerrar: () => void }) {
  const { t } = usePrefs();
  const mias = new Set(useGrupos(m).filter((g) => g.mia).map((g) => g.emoji));
  return (
    <Dialogo titulo={t("React", "Reaccionar")} onCerrar={onCerrar} clase="estrecho">
      {GRUPOS_DE_EMOJI.map((g, n) => (
        <section key={g.clave} aria-label={t(g.en, g.es)}>
          <h3 className="chat-rotulo">{t(g.en, g.es)}</h3>
          <div className="chat-emojis">
            {g.emoji.map(([e, en, es], i) => (
              <button key={e} type="button" data-foco={n + i === 0 ? "" : undefined} className="chat-emoji" aria-pressed={mias.has(e)} aria-label={t(en, es)} title={t(en, es)} onClick={() => { onCerrar(); onReaccionar(e); }}>{e}</button>
            ))}
          </div>
        </section>
      ))}
    </Dialogo>
  );
}
