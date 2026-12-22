"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { installedApkVersion, type VersionInfo } from "@/lib/app-update";
import {
  aplaza, CLAVE_DE_SALIDA, decide, estaAplazada, leeSalida, puedeSalir, puedeVenirDePlay, PRIMERA_CON_PLAY, URL_DE_PLAY,
  viaDeActualizacion, type Decision, type Salida,
} from "@/lib/actualizacion-obligatoria";
import { actualizaConPlay, alVolverAlFrente, estadoDePlay } from "@/lib/native-bridge";
import { miraElTrabajo, vigilaLoEscrito } from "@/lib/trabajo-en-curso";

/**
 * «Hay una actualización» en la app Android de Google Play. Tapa la pantalla y no se cierra, salvo que haya trabajo en
 * curso: entonces es una franja fija y se pide al terminar o al abrir la app otra vez. La decisión y sus porqués están
 * en `actualizacion-obligatoria.ts`; aquí solo se juntan los datos y se pinta. Va en el layout raíz: vale en todo el hub.
 */

const CADA_MS = 5 * 60_000;
/** Con algo que pedir se mira más a menudo: para bloquear al terminar la ruta y para soltar si Play deja de ofrecerla. */
const CADA_CON_AVISO_MS = 2 * 60_000;
/** Volver al frente justo después de cerrar la pantalla de Play no es abrir la app: no se relanza sola. */
const RESACA_DE_PLAY_MS = 3_000;

const NADA: Decision = { tipo: "nada" };
const SIN_SALIDA: Salida = { para: 0, intentos: 0, hasta: 0 };

function salidaGuardada(para: number): Salida {
  try { return leeSalida(localStorage.getItem(CLAVE_DE_SALIDA), para); } catch { return leeSalida(null, para); }
}

async function leeElServidor(): Promise<VersionInfo["play"] | null> {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    return res.ok ? ((await res.json()) as VersionInfo).play ?? null : null;
  } catch { return null; }
}

export function ActualizacionDePlay() {
  const { t } = usePrefs();
  const [decision, setDecision] = useState<Decision>(NADA);
  const [salida, setSalida] = useState<Salida>(SIN_SALIDA);
  const [abriendo, setAbriendo] = useState(false);
  const [luego, setLuego] = useState(false);
  const turnoRef = useRef(0);
  const enPlayRef = useRef(false);
  const cerradaRef = useRef(0);

  const evalua = useCallback(async (): Promise<Decision> => {
    const turno = ++turnoRef.current;
    const ua = navigator.userAgent;
    const conRed = navigator.onLine !== false;
    const nativa = (installedApkVersion(ua) ?? 0) >= PRIMERA_CON_PLAY;
    const [servidor, play] = await Promise.all([conRed ? leeElServidor() : null, conRed && nativa ? estadoDePlay() : null]);
    const via = viaDeActualizacion({ userAgent: ua, conRed, servidor, play: play?.estado ?? null });
    const s = salidaGuardada(nativa ? play?.version ?? 0 : servidor?.minima ?? 0);
    const trabajo = via && via !== "solo_aviso" ? await miraElTrabajo() : null;
    const d = decide(via, trabajo, estaAplazada(s, Date.now()));
    // Una consulta más nueva ya salió: manda la suya.
    if (turno === turnoRef.current) { setDecision(d); setSalida(s); }
    return d;
  }, []);

  const guarda = useCallback((s: Salida) => {
    setSalida(s);
    try { localStorage.setItem(CLAVE_DE_SALIDA, JSON.stringify(s)); } catch { /* vale para esta pantalla */ }
  }, []);

  /** Abre la pantalla de Play. Mira otra vez antes: entre medias pudo empezar una ruta. */
  const abrePlay = useCallback(async () => {
    if (enPlayRef.current) return;
    enPlayRef.current = true;
    setAbriendo(true);
    try {
      const d = await evalua();
      if (d.tipo !== "bloquea" || d.via !== "nativa") return;
      const r = await actualizaConPlay();
      cerradaRef.current = Date.now();
      if (r === "fallo" || r === "no_disponible" || r === "ocupado") {
        const version = (await estadoDePlay())?.version ?? 0;
        const s = salidaGuardada(version);
        guarda({ ...s, intentos: s.intentos + 1 });
      }
      await evalua();
    } finally {
      enPlayRef.current = false;
      setAbriendo(false);
    }
  }, [evalua, guarda]);

  useEffect(() => {
    if (!puedeVenirDePlay(navigator.userAgent)) return;
    /** Al abrir la app o volver a ella: si toca, la pantalla de Play sale sola. */
    const entra = async () => {
      if (document.hidden || enPlayRef.current || Date.now() - cerradaRef.current < RESACA_DE_PLAY_MS) return;
      const d = await evalua();
      if (d.tipo === "bloquea" && d.via === "nativa") void abrePlay();
    };
    const red = () => { void evalua(); };
    const dejaDeVigilar = vigilaLoEscrito();
    const dejaDeEscuchar = alVolverAlFrente(() => { void entra(); });
    void entra();
    document.addEventListener("visibilitychange", entra);
    window.addEventListener("online", red);
    window.addEventListener("offline", red);
    return () => {
      dejaDeVigilar();
      dejaDeEscuchar();
      document.removeEventListener("visibilitychange", entra);
      window.removeEventListener("online", red);
      window.removeEventListener("offline", red);
    };
  }, [evalua, abrePlay]);

  useEffect(() => {
    if (!puedeVenirDePlay(navigator.userAgent)) return;
    const id = setInterval(() => { if (!document.hidden && !enPlayRef.current) void evalua(); }, decision.tipo === "nada" ? CADA_MS : CADA_CON_AVISO_MS);
    return () => clearInterval(id);
  }, [decision.tipo, evalua]);

  if (decision.tipo === "nada") return null;

  if (decision.tipo === "aviso") {
    if (decision.porque === "sin_marca" && luego) return null;
    return (
      <div className="play-aviso" role="status" data-actualizacion-play="aviso">
        <span>
          <b>⬆ {t("Update required.", "Hay una actualización.")}</b>{" "}
          {decision.porque === "trabajo"
            ? t("Finish what you're doing; we'll ask for it when you're done.", "Termina lo que estás haciendo; te la pediremos al acabar.")
            : decision.porque === "aplazada"
              ? t("We'll ask for it again in a few hours.", "Te la volveremos a pedir en unas horas.")
              : t("Update iFloor in Google Play.", "Actualiza iFloor en Google Play.")}
        </span>
        {decision.porque === "sin_marca" && (
          <>
            <a href={URL_DE_PLAY}>{t("Update", "Actualizar")}</a>
            <button type="button" onClick={() => setLuego(true)}>{t("Later", "Después")}</button>
          </>
        )}
      </div>
    );
  }

  const conSalida = puedeSalir(salida);
  return (
    <div className="play-bloqueo" role="alertdialog" aria-modal="true" aria-labelledby="play-bloqueo-titulo" data-actualizacion-play="bloqueo">
      <div className="play-bloqueo-caja">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.svg" alt="" width={84} height={84} />
        <h1 id="play-bloqueo-titulo">{t("Update required", "Hay una actualización")}</h1>
        <p className="play-bloqueo-otra" lang={t("es", "en")}>{t("Hay una actualización", "Update required")}</p>
        <p>{t("Update iFloor to keep working. It takes about a minute and you won't lose anything.", "Actualiza iFloor para seguir trabajando. Tarda cerca de un minuto y no pierdes nada.")}</p>
        {decision.via === "nativa" ? (
          <button type="button" className="btn btn-primary play-bloqueo-boton" autoFocus disabled={abriendo} onClick={() => void abrePlay()}>
            {abriendo ? t("Opening…", "Abriendo…") : t("Update now", "Actualizar ahora")}
          </button>
        ) : (
          // Sin target="_blank": la app manda fuera cualquier dirección que no es suya (Bridge.launchIntent) y abre Play.
          <a className="btn btn-primary play-bloqueo-boton" href={URL_DE_PLAY} onClick={() => guarda({ ...salida, intentos: salida.intentos + 1 })}>
            {t("Update in Google Play", "Actualizar en Google Play")}
          </a>
        )}
        {decision.via === "tienda" && (
          <p className="play-bloqueo-pista">{t("In Google Play, press Update, then open iFloor again.", "En Google Play pulsa Actualizar y vuelve a abrir iFloor.")}</p>
        )}
        {conSalida && (
          <div className="play-bloqueo-salida">
            <p>{t("Google Play isn't giving you the update yet?", "¿Google Play todavía no te da la actualización?")}</p>
            <button type="button" className="btn btn-ghost" onClick={() => { guarda(aplaza(salida, Date.now())); void evalua(); }}>
              {t("Continue for now", "Seguir por ahora")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
