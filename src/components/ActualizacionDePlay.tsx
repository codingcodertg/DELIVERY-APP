"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { installedApkVersion, type VersionInfo } from "@/lib/app-update";
import {
  aplaza, CLAVE_DE_SALIDA, decide, estaAplazada, leeSalida, puedeSalir, puedeVenirDePlay, PRIMERA_CON_PLAY, URL_DE_PLAY,
  viaDeActualizacion, type Decision, type Salida,
} from "@/lib/actualizacion-obligatoria";
import { actualizaConPlay, alVolverAlFrente, estadoDePlay } from "@/lib/native-bridge";
import { sePierdeAlActualizar, vigila } from "@/lib/atras-android/pagina";
import { Z_PANEL_DE_AYUDA } from "@/lib/ayuda-flotante";
import { escriturasEnVuelo } from "@/lib/fallas/cliente";
import { miraElTrabajo, sePerderiaAlgo } from "@/lib/trabajo-en-curso";

/**
 * «Hay una actualización» en la app Android de Google Play. Tapa la pantalla y no se cierra, salvo que haya trabajo en
 * curso: entonces es una franja fija con su botón, por si la persona quiere hacerla ya. La decisión y sus porqués están
 * en `actualizacion-obligatoria.ts`; aquí solo se juntan los datos y se pinta. Va en el layout raíz: vale en todo el hub.
 */

const CADA_MS = 5 * 60_000;
/** Con algo que pedir se mira más a menudo: para bloquear al terminar la ruta y para soltar si Play deja de ofrecerla. */
const CADA_CON_AVISO_MS = 2 * 60_000;
/** La franja salió por una subida o una consulta sin contestar: suele durar segundos, y después toca la pantalla entera. */
const CADA_CON_DUDA_MS = 15_000;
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
  const [pregunta, setPregunta] = useState(false);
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
    if (turno === turnoRef.current) { setDecision(d); setSalida(s); if (d.tipo !== "aviso") setPregunta(false); }
    return d;
  }, []);

  const guarda = useCallback((s: Salida) => {
    setSalida(s);
    try { localStorage.setItem(CLAVE_DE_SALIDA, JSON.stringify(s)); } catch { /* vale para esta pantalla */ }
  }, []);

  /**
   * Abre la pantalla de Play. Mira otra vez antes, porque entre medias pudo empezar una ruta; `yaDecidio` se lo salta: la
   * persona pulsó el botón de la franja. Si Play ya no ofrece nada, contesta «no_disponible» y la franja se quita sola.
   */
  const abrePlay = useCallback(async (yaDecidio = false) => {
    if (enPlayRef.current) return;
    enPlayRef.current = true;
    setAbriendo(true);
    try {
      if (!yaDecidio) {
        const d = await evalua();
        if (d.tipo !== "bloquea" || d.via !== "nativa") return;
      }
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

  /** El botón de la franja. Solo pregunta si se perdería algo; un turno abierto o una orden cargada no se pierden. */
  const desdeLaFranja = async () => {
    setAbriendo(true);
    const pierde = await sePerderiaAlgo().catch(() => true);
    setAbriendo(false);
    if (pierde) setPregunta(true); else void abrePlay(true);
  };

  useEffect(() => {
    if (!puedeVenirDePlay(navigator.userAgent)) return;
    /** Al abrir la app o volver a ella: si toca, la pantalla de Play sale sola. */
    const entra = async () => {
      if (document.hidden || enPlayRef.current || Date.now() - cerradaRef.current < RESACA_DE_PLAY_MS) return;
      const d = await evalua();
      if (d.tipo === "bloquea" && d.via === "nativa") void abrePlay();
    };
    const red = () => { void evalua(); };
    const dejaDeVigilar = vigila();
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

  const cada = decision.tipo === "nada" ? CADA_MS
    : decision.tipo === "aviso" && (decision.porque === "subiendo" || decision.porque === "desconocido") ? CADA_CON_DUDA_MS : CADA_CON_AVISO_MS;
  useEffect(() => {
    if (!puedeVenirDePlay(navigator.userAgent)) return;
    const id = setInterval(() => { if (!document.hidden && !enPlayRef.current) void evalua(); }, cada);
    return () => clearInterval(id);
  }, [cada, evalua]);

  if (decision.tipo === "nada") return null;

  if (decision.tipo === "aviso") {
    if (decision.porque === "sin_marca" && luego) return null;
    const motivo = {
      ruta: t("Do it now or when you finish.", "Hazla ahora o al terminar."),
      sin_guardar: t("You have something unsaved.", "Tienes algo sin guardar."),
      subiendo: t("Something is still uploading.", "Algo se está subiendo."),
      desconocido: "",
      aplazada: t("We'll ask again later.", "Te la pediremos más tarde."),
      sin_marca: t("Update iFloor in Google Play.", "Actualiza iFloor en Google Play."),
    }[decision.porque];
    const ahora = t("Update now", "Actualizar ahora");
    return (
      <>
      <div className={decision.porque === "sin_marca" ? "play-aviso" : "play-aviso con-boton"} role="status" data-actualizacion-play="aviso" data-porque={decision.porque}>
        <span><b>{t("Update available.", "Hay una actualización.")}</b> {motivo}</span>
        {decision.via === "nativa" && (
          <button type="button" className="btn btn-primary" disabled={abriendo} onClick={() => void desdeLaFranja()}>
            {abriendo ? t("Opening…", "Abriendo…") : ahora}
          </button>
        )}
        {decision.via === "tienda" && (
          <a className="btn btn-primary" href={URL_DE_PLAY} onClick={(e) => { if (sePierdeAlActualizar() || escriturasEnVuelo() > 0) { e.preventDefault(); setPregunta(true); } }}>{ahora}</a>
        )}
        {decision.porque === "sin_marca" && (
          <>
            <a href={URL_DE_PLAY}>{t("Update", "Actualizar")}</a>
            <button type="button" onClick={() => setLuego(true)}>{t("Later", "Después")}</button>
          </>
        )}
      </div>
      {pregunta && (
        <div className="overlay" style={{ zIndex: Z_PANEL_DE_AYUDA + 60, alignItems: "center", padding: 16 }} data-actualizacion-play="pregunta" onClick={(e) => { if (e.target === e.currentTarget) setPregunta(false); }}>
          <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="play-pregunta" style={{ maxWidth: 420, minHeight: 0, height: "auto", borderRadius: 14, paddingBottom: 16 }}>
            <p id="play-pregunta" style={{ margin: 0 }}>{t("Anything you haven't saved, or that is still uploading, will be lost.", "Se perderá lo que no hayas guardado o siga subiéndose.")}</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" data-atras-cierra autoFocus onClick={() => setPregunta(false)}>{t("Stay here", "Seguir aquí")}</button>
              {decision.via === "tienda"
                ? <a className="btn btn-primary" href={URL_DE_PLAY} onClick={() => setPregunta(false)}>{t("Update", "Actualizar")}</a>
                : <button type="button" className="btn btn-primary" onClick={() => { setPregunta(false); void abrePlay(true); }}>{t("Update", "Actualizar")}</button>}
            </div>
          </div>
        </div>
      )}
      </>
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
