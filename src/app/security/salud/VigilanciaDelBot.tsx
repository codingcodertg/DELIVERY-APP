import { TITULOS, type Chequeo, type Nivel } from "@/lib/salud-sistema";
import type { FilaDeHistorial } from "@/lib/salud-sistema-servidor";
import { HistorialDelBot } from "./HistorialDelBot";

/** Los colores de las tarjetas de la pantalla (D-1012) para los niveles del bot. */
const COLOR: Record<Nivel, string> = { ok: "verde", warn: "amarillo", fail: "rojo", gris: "gris" };
const PALABRA: Record<Nivel, string> = { ok: "Bien", warn: "Atención", fail: "Falla", gris: "Sin datos" };

const fecha = (iso: string) => new Date(iso).toLocaleString("es-MX", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });

/**
 * «🤖 Vigilancia» (D-NEXT): lo que mira el bot de salud ahora mismo, y sus últimas lecturas. Arriba de todo en
 * Salud del sistema, porque es lo primero que importa: ¿está todo arriba?
 */
export function VigilanciaDelBot({ leidoEn, nivel, chequeos, historial, motivoHistorial }: {
  leidoEn: string; nivel: Nivel; chequeos: Chequeo[]; historial: FilaDeHistorial[]; motivoHistorial: string | null;
}) {
  return (
    <section className="salud-bot" data-vigilancia data-nivel={nivel}>
      <div className={`salud-tarjeta salud-principal salud-${COLOR[nivel]}`}>
        <header><span className="salud-punto" aria-hidden />🤖 Vigilancia · {nivel === "ok" ? "Todo en orden" : nivel === "fail" ? "Hay una falla" : nivel === "warn" ? "Hay algo que revisar" : "Sin datos"}</header>
        <p className="salud-que-hacer">Leído {fecha(leidoEn)} · Un bot en la laptop lo revisa cada 5 min y avisa por correo, notificación de Windows y campana solo cuando algo cambia (y cuando se recupera).</p>
      </div>
      <div className="salud-grilla">
        {chequeos.map((c) => (
          <article key={c.id} className={`salud-tarjeta salud-${COLOR[c.nivel]}`} data-chequeo={c.id} data-nivel={c.nivel}>
            <header><span className="salud-punto" aria-hidden />{TITULOS[c.id]}<span className="salud-etiqueta">{PALABRA[c.nivel]}</span></header>
            <p className="salud-valor">{c.mensaje}</p>
            {c.queHacer && <p className="salud-que-hacer"><b>Qué hacer:</b> {c.queHacer}</p>}
          </article>
        ))}
      </div>
      <h2>🕑 Últimas lecturas (cada hora)</h2>
      {motivoHistorial
        ? <p className="hint salud-sin-datos">Sin datos: {motivoHistorial}.</p>
        : <HistorialDelBot filas={historial} />}
    </section>
  );
}
