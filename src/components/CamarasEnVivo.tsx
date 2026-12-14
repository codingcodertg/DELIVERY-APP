"use client";

import { useCallback, useEffect, useState } from "react";

// ============================================================
// La tarjeta «Cámaras en vivo» del Gestor de rutas: se abre al tocar «EN VIVO» junto al chofer (solo admin y
// manager) y enseña, en el mismo lugar, la página de video en vivo de TrackSolid de la troca que lleva hoy.
// La página de TrackSolid trae su propio cambio de cámara (CH1 camino / CH2 cabina) y NO arranca sola: hay que tocar
// «Select All». Se abre en pestaña nueva, no en iframe (ver el comentario del estado «live»). Habla con /api/tracksolid/live.
// ============================================================

type Respuesta =
  | { state: "live"; truck: string; lastSeen: string | null; url: string }
  | { state: "no_truck" }
  | { state: "offline"; truck: string; lastSeen: string | null }
  | { state: "wait"; truck: string; lastSeen: string | null; seconds: number }
  | { state: "error"; truck?: string; code?: number; message?: string }
  | { state: "disabled" };

type Estado = { cargando: true } | ({ cargando: false } & Respuesta);

function horaYFecha(iso: string | null | undefined, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(lang === "es" ? "es-MX" : "en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function CamarasEnVivo(props: {
  driverId: string;
  chofer: string;
  lang: string;
  t: (en: string, es: string) => string;
  onCierra: () => void;
  /** «Ver en mapa»: lo que hacía antes «EN VIVO». */
  onVerEnMapa?: () => void;
}) {
  const { t } = props;
  const [estado, setEstado] = useState<Estado>({ cargando: true });

  const carga = useCallback(async () => {
    setEstado({ cargando: true });
    try {
      const r = await fetch(`/api/tracksolid/live?driver=${encodeURIComponent(props.driverId)}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as (Respuesta & { error?: string }) | null;
      if (!r.ok || !j || !("state" in j)) setEstado({ cargando: false, state: "error", code: r.status, message: j?.error ?? "request failed" });
      else setEstado({ cargando: false, ...j });
    } catch {
      setEstado({ cargando: false, state: "error", code: -2, message: "network" });
    }
  }, [props.driverId]);

  useEffect(() => { void carga(); }, [carga]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") props.onCierra(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [props]);

  const truck = !estado.cargando && "truck" in estado ? estado.truck : null;
  const aviso = (icono: string, titulo: string, detalle?: string, reintentar = true) => (
    <div data-camaras-estado style={{ textAlign: "center", padding: "36px 12px", background: "var(--paper)", borderRadius: 10 }}>
      <div style={{ fontSize: 34 }}>{icono}</div>
      <div style={{ fontWeight: 700, marginTop: 6 }}>{titulo}</div>
      {detalle && <div className="hint" style={{ marginTop: 4 }}>{detalle}</div>}
      {reintentar && <button className="btn btn-sm" style={{ marginTop: 12 }} onClick={() => void carga()}>↻ {t("Try again", "Reintentar")}</button>}
    </div>
  );

  return (
    <div className="overlay" data-camaras-en-vivo onClick={(e) => { if (e.target === e.currentTarget) props.onCierra(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t("Live cameras", "Cámaras en vivo")} style={{ maxWidth: 860 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "nowrap" }}>
          <h3 style={{ margin: 0, flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            🎥 {props.chofer}{truck ? <span className="hint" style={{ fontWeight: 400 }}> · {truck}</span> : null}
          </h3>
          {props.onVerEnMapa && <button className="btn btn-sm btn-ghost" data-camaras-ver-en-mapa onClick={props.onVerEnMapa} style={{ whiteSpace: "nowrap" }}>📍 {t("Map", "Mapa")}</button>}
          <button className="btn btn-sm" data-cerrar-camaras onClick={props.onCierra} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>

        {estado.cargando ? aviso("⏳", t("Connecting to the truck's cameras…", "Conectando con las cámaras de la troca…"), undefined, false)
          : estado.state === "live" ? (
            // Sin iframe: la página de TrackSolid guarda su sesión en una cookie JSESSIONID SameSite=Lax, que el
            // navegador NO guarda dentro de un iframe de otro sitio. Embebida, la página pinta los cuadros pero al tocar
            // «Select All» no pide el video (probado 2026-12-14 sin cookies previas: cero peticiones de stream). En su
            // propia pestaña sí arranca (CH1 en 5–15 s). Por eso la tarjeta abre el reproductor en pestaña nueva.
            <div data-camaras-listo style={{ textAlign: "center", padding: "24px 12px", background: "var(--paper)", borderRadius: 10 }}>
              <a href={estado.url} target="_blank" rel="noopener noreferrer" data-camaras-abrir className="btn"
                style={{ display: "inline-block", fontSize: 16, fontWeight: 700, padding: "12px 22px" }}>
                ▶ {t("Open live video", "Abrir video en vivo")}
              </a>
              <ol data-camaras-instruccion style={{ textAlign: "left", maxWidth: 460, margin: "16px auto 0", paddingLeft: 20, fontSize: 13, lineHeight: 1.5 }}>
                <li>{t("It opens TrackSolid's player in a new tab.", "Se abre el reproductor de TrackSolid en una pestaña nueva.")}</li>
                <li>{t("Tap «Select All» at the top (or choose CH1 in «Select camera»). The video doesn't start on its own.", "Toca «Select All» arriba (o elige CH1 en «Select camera»). El video no arranca solo.")}</li>
                <li>{t("CH1 = road camera. Takes 5–15 s to start.", "CH1 = cámara del camino. Tarda 5–15 s en arrancar.")}</li>
              </ol>
              <div className="hint" style={{ marginTop: 10, fontSize: 11 }}>
                {t("The link is valid for a few minutes; if the player shows up empty, come back and tap Try again.", "El enlace vale unos minutos; si el reproductor sale vacío, vuelve aquí y toca Reintentar.")}
                {" · "}{t("Video uses the truck's mobile data — close it when you're done.", "El video gasta datos del celular de la troca: ciérralo al terminar.")}
              </div>
              <button className="btn btn-sm btn-ghost" style={{ marginTop: 8 }} onClick={() => void carga()}>↻ {t("Try again", "Reintentar")}</button>
            </div>
          ) : estado.state === "no_truck" ? aviso("🚫", t("No truck assigned today", "Sin camión asignado hoy"), t("Assign this driver a truck for today to see its cameras.", "Asígnale a este chofer un camión de hoy para ver sus cámaras."), false)
          : estado.state === "offline" ? aviso("📴", t("Camera offline", "Equipo desconectado"), `${t("Last connection", "Última conexión")}: ${horaYFecha(estado.lastSeen, props.lang)}`)
          : estado.state === "wait" ? aviso("⏱", t("TrackSolid asks to wait", "TrackSolid pide esperar"), t(`Try again in about ${estado.seconds} s.`, `Vuelve a intentar en unos ${estado.seconds} s.`))
          : estado.state === "disabled" ? aviso("⚙", t("TrackSolid is not set up", "TrackSolid no está configurado"), undefined, false)
          : aviso("⚠", t("TrackSolid error", "Error de TrackSolid"), `${estado.code ?? ""} ${estado.message ?? ""}`.trim())}
      </div>
    </div>
  );
}
