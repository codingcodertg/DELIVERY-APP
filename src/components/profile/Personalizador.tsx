"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BotonCasa } from "@/components/BotonCasa";
import { guardaModoDelTema } from "@/app/home/tema-actions";
import { TEMAS, ventanaEnTexto, type IdDeTema, type ModoDelTema } from "@/lib/temas-del-hub";
import { PruebaDeEscritorio } from "@/components/avisos-escritorio/PruebaDeEscritorio";
import { AvisosEnEsteDispositivo } from "@/components/avisos-web/AvisosEnEsteDispositivo";
import { AvisosEnLaApp } from "@/components/avisos-web/AvisosEnLaApp";
import { InterruptorDePestanas } from "@/components/pestanas/InterruptorDePestanas";
import { EligeLaEntrada } from "@/components/profile/EligeLaEntrada";
import type { QuienEntra } from "@/lib/entrada-al-app";
import { usePrefs } from "@/lib/prefs";
import { OPCIONES_DE_IDIOMA, OPCIONES_DE_TEMA } from "@/lib/personalizar";

/**
 * «Personalizar» (D-490): el único sitio donde se eligen el idioma y el tema de todas las apps.
 *
 * Las opciones salen de `lib/personalizar.ts` y se guardan por el proveedor de siempre (`usePrefs`):
 * el idioma en la base, por persona (D-266), y el tema en este equipo (`lib/tema.ts`). Entregas, Time
 * Tracker, RR. HH., el ERP, Quote Builder, Leads, Encuestas y Promociones leen los dos de ahí; ninguna
 * barra tiene ya su propio botón.
 *
 * Cada grupo es un `radiogroup`: se ve cuál está puesto sin tener que adivinarlo por el color.
 */
export function Personalizador({ onCerrar, yo, suplantando = false, modoDelTema, temaSiSeFuerza }: {
  /** D-765: dentro de la tarjeta del hub. Con `onCerrar`, el botón de arriba cierra en vez de «Volver al hub». */
  onCerrar?: () => void;
  /** Quién elige: de aquí salen las apps de «Al entrar». Sin él (no se pudo leer el perfil), la sección no sale. */
  yo?: QuienEntra & { id: string };
  /** Dentro de la cuenta de otra persona no se le cambian las pestañas. */
  suplantando?: boolean;
  /** Solo para el admin (lo pasa el hub): el interruptor del tema de temporada de la página principal. */
  modoDelTema?: ModoDelTema;
  /** El tema que enseñaría «siempre encendido» hoy (lo calcula el servidor). */
  temaSiSeFuerza?: IdDeTema;
} = {}) {
  const { t, lang, setLang, theme, setTheme } = usePrefs();

  return (
    <>
      <div className="page-head">
        <h2>🎨 {t("Customize", "Personalizar")}</h2>
        {onCerrar
          ? <button type="button" className="btn btn-ghost btn-sm" data-cerrar-tarjeta onClick={onCerrar}>{t("Close", "Cerrar")}</button>
          : <BotonCasa />}
      </div>
      <p className="hint" style={{ marginTop: 0, marginBottom: 14 }}>
        {t(
          "How every app in the hub looks for you: Deliveries, Time Tracker, HR, Inventory, Quote Builder, Leads and Surveys.",
          "Cómo se ven para ti todas las apps del hub: Entregas, Time Tracker, RR. HH., Inventario, Quote Builder, Leads y Encuestas.",
        )}
      </p>

      <div className="card" data-personalizar="idioma">
        <h2>{t("Language", "Idioma")}</h2>
        <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
          {t(
            "Every app and every notification, on every device you sign in to.",
            "Todas las apps y todos los avisos, en cualquier equipo en el que entres.",
          )}
        </p>
        <div className="pers-opciones" role="radiogroup" aria-label={t("Language", "Idioma")}>
          {OPCIONES_DE_IDIOMA.map((o) => (
            <button
              key={o.valor}
              type="button"
              role="radio"
              aria-checked={lang === o.valor}
              className={"pers-opcion" + (lang === o.valor ? " on" : "")}
              onClick={() => setLang(o.valor)}
            >
              <span aria-hidden>{o.emoji}</span> {lang === "es" ? o.es : o.en}
            </button>
          ))}
        </div>
      </div>

      <div className="card" data-personalizar="tema">
        <h2>{t("Theme", "Tema")}</h2>
        <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
          {t("Applies to every app, on this device.", "Vale para todas las apps, en este equipo.")}
        </p>
        <div className="pers-opciones" role="radiogroup" aria-label={t("Theme", "Tema")}>
          {OPCIONES_DE_TEMA.map((o) => (
            <button
              key={o.valor}
              type="button"
              role="radio"
              aria-checked={theme === o.valor}
              className={"pers-opcion" + (theme === o.valor ? " on" : "")}
              onClick={() => setTheme(o.valor)}
            >
              <span aria-hidden>{o.emoji}</span> {lang === "es" ? o.es : o.en}
            </button>
          ))}
        </div>
      </div>
      <AvisosEnEsteDispositivo />
      <PruebaDeEscritorio />
      <AvisosEnLaApp />
      {yo && <EligeLaEntrada yo={yo} />}
      {yo && !suplantando && <InterruptorDePestanas yo={yo} />}
      {modoDelTema && <InterruptorDelTema modo={modoDelTema} siSeFuerza={temaSiSeFuerza} />}
    </>
  );
}

/** El tema de temporada del hub, para TODOS: por eso solo el admin lo toca y nadie lo apaga para sí. Los nombres y las
 *  fechas salen del registro (`TEMAS`). */
function InterruptorDelTema({ modo, siSeFuerza }: { modo: ModoDelTema; siSeFuerza?: IdDeTema }) {
  const { t } = usePrefs();
  const router = useRouter();
  const [actual, setActual] = useState<ModoDelTema>(modo);
  const [error, setError] = useState<string | null>(null);
  const [guardando, empieza] = useTransition();
  const forzado = TEMAS.find((x) => x.id === siSeFuerza);
  const temas = (l: "en" | "es") => TEMAS.map((x) => `${x[l]} (${ventanaEnTexto(x, l)})`).join(l === "es" ? " y " : " and ");
  const opciones: { valor: ModoDelTema; emoji: string; en: string; es: string }[] = [
    { valor: "auto", emoji: "📅", en: "Auto (by date)", es: "Auto (por fechas)" },
    { valor: "on", emoji: forzado?.emoji ?? "✨", en: "Always on", es: "Siempre encendido" },
    { valor: "off", emoji: "⛔", en: "Off", es: "Apagado" },
  ];
  const cambia = (v: ModoDelTema) => empieza(async () => {
    setError(null);
    const r = await guardaModoDelTema(v);
    if (!r.ok) { setError(r.message); return; }
    setActual(v);
    router.refresh();
  });
  return (
    <div className="card" data-personalizar="tema-del-hub">
      <h2>{t("Seasonal theme · hub home (admin)", "Tema de temporada · inicio del hub (admin)")}</h2>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        {t(
          `Decorations on the hub's main page, for everyone. Auto turns them on by date (Texas time): ${temas("en")}.`,
          `Adornos en la página principal del hub, para todos. Auto los enciende por fechas (hora de Texas): ${temas("es")}.`,
        )}{" "}
        {forzado && t(
          `Always on shows the theme in season, or the next one: today, ${forzado.en}.`,
          `Siempre encendido enseña el tema de la temporada, o el próximo: hoy, ${forzado.es}.`,
        )}
      </p>
      <div className="pers-opciones" role="radiogroup" aria-label={t("Seasonal theme", "Tema de temporada")}>
        {opciones.map((o) => (
          <button key={o.valor} type="button" role="radio" aria-checked={actual === o.valor} disabled={guardando}
            className={"pers-opcion" + (actual === o.valor ? " on" : "")} data-tema-modo={o.valor} onClick={() => cambia(o.valor)}>
            <span aria-hidden>{o.emoji}</span> {t(o.en, o.es)}
          </button>
        ))}
      </div>
      {error && <p className="hint" style={{ color: "var(--red, #c8102e)", marginTop: 8 }}>{error}</p>}
    </div>
  );
}
