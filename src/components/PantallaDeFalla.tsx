"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { CLAVE_TT, esIdioma, idiomaDeRtgPrefs } from "@/lib/idioma";
import { informaDiagnostico, type Destino } from "@/lib/conexion/envio";
import { cabeRecargar, huellaDelError, paginaLibre, recargaCuandoConteste, recargaPorFalla } from "@/lib/conexion/recarga";
import {
  claseDeError, esLenta, esperaTras, ficheroDelError, INTENTOS_ANTES_DE_AVISAR, siguientePaso, veredicto, type Sondeo,
} from "@/lib/conexion/reglas";
import { refrescaFichero, sondea } from "@/lib/conexion/sondeo";

// ============================================================
// La pantalla de cuando algo se rompe (2027-01-01), la misma en `global-error`, `error.tsx` y `ErrorBoundary`.
//
// Antes decía «algo salió mal, reintentar» fuera lo que fuera, y el botón no servía si lo que faltaba era un trozo de la
// app. Ahora primero mira qué pasa: sin internet o con nuestro servidor caído, espera, pregunta sola y recarga UNA vez en
// cuanto contesta; si falta un trozo, se recupera sola con freno; y si es una falla de la app, lo dice y manda el
// diagnóstico. Qué hacer en cada caso lo decide `siguientePaso` (lib/conexion/reglas.ts).
//
// Estilos en línea y sin proveedores a propósito: en `global-error` no hay ni CSS ni contexto.
// ============================================================

type Fase = "revisando" | "sin_internet" | "servidor" | "recuperando" | "al_soltar" | "final";

interface Props {
  error: Error & { digest?: string };
  /** Dónde se capturó: va en el diagnóstico. */
  componente: string;
  /** Volver a pintar sin recargar. Solo se ofrece en una falla de la app: un trozo que no bajó no se arregla así. */
  alReintentar: () => void;
  /** El detalle para copiar (D-120). Sin él, no sale el botón. */
  detalles?: () => string;
}

function entorno(): { es: boolean; oscuro: boolean } {
  if (typeof window === "undefined") return { es: false, oscuro: false };
  try {
    const crudo = localStorage.getItem("rtg_prefs"), tt = localStorage.getItem(CLAVE_TT);
    const tema = document.documentElement.getAttribute("data-theme") ?? (JSON.parse(crudo ?? "{}") as { theme?: string }).theme;
    return { es: (idiomaDeRtgPrefs(crudo) ?? (esIdioma(tt) ? tt : "en")) === "es", oscuro: tema ? tema === "dark" : !!window.ttDesktop?.isDesktop };
  } catch { return { es: false, oscuro: false }; }
}

/** Lo que se ve «revisando» como mínimo, para que no parpadee. */
const MINIMO_REVISANDO_MS = 600;

export function PantallaDeFalla({ error, componente, alReintentar, detalles }: Props) {
  const [{ es, oscuro }] = useState(entorno);
  const t = (en: string, esp: string) => (es ? esp : en);
  const [fase, setFase] = useState<Fase>("revisando");
  const [lenta, setLenta] = useState(false);
  const [quedan, setQuedan] = useState(0);
  const [envio, setEnvio] = useState<Destino | null>(null);
  const [copiado, setCopiado] = useState<"no" | "si" | "a_mano">("no");
  const clase = claseDeError(error);

  const vivo = useRef(true);
  const ocupada = useRef(false);
  const fallidos = useRef(0);
  const intentos = useRef(0);
  const reloj = useRef<ReturnType<typeof setInterval> | null>(null);
  const paraElReloj = () => { if (reloj.current) { clearInterval(reloj.current); reloj.current = null; } };

  const recupera = useCallback(async () => {
    const fichero = ficheroDelError(error);
    // La copia guardada puede ser la que está rota: se baja entera otra vez, y la recarga ya lee la buena.
    if (fichero) await refrescaFichero(fichero, 10_000);
    if (!vivo.current) return true;
    return recargaPorFalla(huellaDelError(error));
  }, [error]);

  const termina = useCallback(async (s: Sondeo) => {
    setFase("final");
    const completo = s.internet.length ? s : await sondea(true);
    const r = await informaDiagnostico({
      tipo: clase === "trozo" ? "trozo" : "app", error, componente, sondas: [completo.sitio, ...completo.internet], intentos: intentos.current,
    });
    if (vivo.current) setEnvio(r);
  }, [clase, componente, error]);

  const revisa = useCallback(async () => {
    if (ocupada.current) return;
    ocupada.current = true;
    paraElReloj();
    const primera = intentos.current === 0;
    intentos.current++;
    setQuedan(0);
    const [s] = await Promise.all([sondea(), new Promise((r) => setTimeout(r, primera ? MINIMO_REVISANDO_MS : 0))]);
    ocupada.current = false;
    if (!vivo.current) return;
    const v = veredicto(s);
    const paso = siguientePaso({ veredicto: v, clase, huboCorte: fallidos.current > 0, cabe: cabeRecargar(huellaDelError(error), clase), libre: paginaLibre() });
    if (paso === "espera") {
      fallidos.current++;
      setLenta(esLenta(s));
      setFase(v === "servidor" ? "servidor" : "sin_internet");
      if (v === "servidor" && fallidos.current === INTENTOS_ANTES_DE_AVISAR) {
        void informaDiagnostico({ tipo: "servidor", error, componente, sondas: [s.sitio, ...s.internet], intentos: intentos.current, soloGuardar: true });
      }
      const hasta = Date.now() + esperaTras(fallidos.current) * 1000;
      const pinta = () => {
        const n = Math.ceil((hasta - Date.now()) / 1000);
        if (n <= 0) void revisaRef.current(); else setQuedan(n);
      };
      pinta();
      reloj.current = setInterval(pinta, 500);
      return;
    }
    if (paso === "recarga") {
      setFase("recuperando");
      if (!(await recupera()) && vivo.current) void termina(s);
      return;
    }
    if (paso === "recarga_al_soltar") {
      // Hay algo a medio escribir en otra parte de la página: se recarga cuando lo suelte, o con el botón.
      setFase("al_soltar");
      reloj.current = setInterval(() => {
        if (!paginaLibre()) return;
        paraElReloj();
        setFase("recuperando");
        void recupera().then((fue) => { if (!fue && vivo.current) void termina(s); });
      }, 2_000);
      return;
    }
    void termina(s);
  }, [clase, componente, error, recupera, termina]);
  const revisaRef = useRef(revisa);
  revisaRef.current = revisa;

  useEffect(() => {
    vivo.current = true;
    // Si la franja estaba puesta, se quita: esta pantalla ya lo dice (`data-aviso-sin-conexion`).
    window.__rtgFranja?.("sin_internet");
    void revisaRef.current();
    const alVolver = () => { if (reloj.current && fallidos.current > 0) void revisaRef.current(); };
    window.addEventListener("online", alVolver);
    return () => { vivo.current = false; paraElReloj(); window.removeEventListener("online", alVolver); };
  }, []);

  const copia = async () => {
    if (!detalles) return;
    // El portapapeles falla sin HTTPS y en algunas apps de escritorio: entonces se enseña el texto para copiarlo a mano.
    try { await navigator.clipboard.writeText(detalles()); setCopiado("si"); } catch { setCopiado("a_mano"); }
  };

  const esperando = fase === "sin_internet" || fase === "servidor";
  const titulo = {
    revisando: t("Checking what happened…", "Revisando qué pasó…"),
    sin_internet: lenta ? t("Your connection is too slow", "Tu conexión está muy lenta") : t("No internet connection", "No hay conexión a internet"),
    servidor: t("iFloor isn't answering", "iFloor no está contestando"),
    recuperando: t("Getting the app back…", "Recuperando la app…"),
    al_soltar: t("The app needs to reload", "La app necesita recargarse"),
    final: clase === "trozo" ? t("Part of the app won't download", "Una parte de la app no se descarga") : t("Something failed in the app", "Algo falló en la app"),
  }[fase];
  const texto = {
    revisando: t("This takes a few seconds.", "Tarda unos segundos."),
    sin_internet: t(
      "We'll keep checking and bring you back as soon as it returns. If this Wi-Fi asks you to sign in, open your browser and do that first.",
      "Seguimos revisando y te regresamos en cuanto vuelva. Si este Wi-Fi pide iniciar sesión, abre tu navegador y hazlo primero.",
    ),
    servidor: t(
      "Your internet is fine; the problem is on our side. We'll keep checking and bring you back as soon as it answers.",
      "Tu internet está bien; el problema es de nuestro lado. Seguimos revisando y te regresamos en cuanto conteste.",
    ),
    recuperando: t("The connection is fine. Reloading now.", "La conexión está bien. Recargando."),
    al_soltar: t("You have something unfinished on this page. Save it, then reload.", "Tienes algo sin terminar en esta página. Guárdalo y luego recarga."),
    final: t("It's not your internet: that is working.", "No es tu internet: está funcionando."),
  }[fase];
  const delEnvio = fase !== "final" || !envio ? null
    : envio === "enviado" ? t("The diagnosis was sent to the team.", "El diagnóstico ya se le envió al equipo.")
    : envio === "guardado" ? t("The diagnosis is saved here and will be sent by itself.", "El diagnóstico quedó guardado aquí y se enviará solo.")
    : null;

  const c = oscuro
    ? { texto: "#e8edf6", suave: "#a9b5c9", linea: "#2b374d", caja: "#182133", boton: "#3b6fe0" }
    : { texto: "#152238", suave: "#56637a", linea: "#d9e0ea", caja: "#ffffff", boton: "#2456c9" };
  const boton: CSSProperties = {
    font: "600 15px/1.2 system-ui, sans-serif", padding: "12px 20px", minHeight: 44, borderRadius: 9, cursor: "pointer",
    border: "1px solid " + c.boton, background: c.boton, color: "#ffffff",
  };
  const segundo: CSSProperties = { ...boton, background: "transparent", color: c.texto, borderColor: c.linea };

  return (
    <div
      role="alert" data-pantalla-de-falla={fase} data-aviso-sin-conexion=""
      style={{
        boxSizing: "border-box", width: "calc(100% - 32px)", maxWidth: 480, margin: "min(12vh, 88px) auto 40px", padding: "28px 24px", textAlign: "center",
        font: "400 16px/1.5 system-ui, sans-serif", color: c.texto, background: c.caja, border: "1px solid " + c.linea, borderRadius: 14,
      }}
    >
      <h2 style={{ font: "700 21px/1.3 system-ui, sans-serif", margin: "0 0 8px", color: c.texto }}>{titulo}</h2>
      <p style={{ margin: 0, color: c.suave }}>{texto}</p>
      {delEnvio && <p data-diagnostico={envio} style={{ margin: "8px 0 0", color: c.suave }}>{delEnvio}</p>}
      {esperando && (
        // Fuera de lo que lee un lector de pantalla: un número cada segundo no deja oír nada más.
        <p aria-hidden="true" data-cuenta-atras="" style={{ margin: "18px 0 0", fontVariantNumeric: "tabular-nums", color: c.texto, fontWeight: 600 }}>
          {quedan > 0 ? t(`Next check in ${quedan} s`, `Siguiente revisión en ${quedan} s`) : t("Checking…", "Revisando…")}
        </p>
      )}
      {fase !== "revisando" && fase !== "recuperando" && (
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginTop: 20 }}>
          {esperando && <button type="button" style={boton} onClick={() => void revisa()}>{t("Check now", "Revisar ahora")}</button>}
          {fase === "final" && clase !== "trozo" && <button type="button" style={boton} onClick={alReintentar}>{t("Try again", "Intentar otra vez")}</button>}
          {(fase === "final" || fase === "al_soltar") && (
            <button type="button" style={fase === "final" && clase !== "trozo" ? segundo : boton} onClick={() => { paraElReloj(); setFase("recuperando"); void recargaCuandoConteste(); }}>
              {t("Reload the app", "Recargar la app")}
            </button>
          )}
          {fase === "final" && detalles && (
            <button type="button" style={segundo} onClick={() => void copia()}>{copiado === "si" ? t("Copied", "Copiado") : t("Copy details", "Copiar detalles")}</button>
          )}
        </div>
      )}
      {copiado === "a_mano" && detalles && (
        <textarea readOnly autoFocus value={detalles()} onFocus={(e) => e.currentTarget.select()} aria-label={t("Details", "Detalles")}
          style={{ width: "100%", boxSizing: "border-box", height: 180, marginTop: 14, font: "12px/1.4 monospace", color: c.texto, background: "transparent", border: "1px solid " + c.linea }} />
      )}
    </div>
  );
}
