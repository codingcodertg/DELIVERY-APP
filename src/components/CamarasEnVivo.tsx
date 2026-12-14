"use client";

import { useCallback, useEffect, useState } from "react";

// ============================================================
// La tarjeta «Cámaras en vivo» del Gestor de rutas: se abre al tocar «EN VIVO» junto al chofer (solo admin y
// manager) y enseña, en el mismo lugar, la página de video en vivo de TrackSolid de la troca que lleva hoy.
// La página de TrackSolid trae su propio cambio de cámara (camino / cabina). Habla con /api/tracksolid/live.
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
            <div>
              <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 10", background: "var(--ink)", borderRadius: 10, overflow: "hidden" }}>
                <iframe data-camaras-video src={estado.url} title={t("Live video", "Video en vivo")} allow="autoplay; fullscreen" allowFullScreen
                  referrerPolicy="no-referrer" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }} />
              </div>
              <div className="hint" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
                <span>{t("Switch between road and cabin camera inside the player.", "Cambia entre cámara de camino y de cabina dentro del reproductor.")}</span>
                <a href={estado.url} target="_blank" rel="noopener noreferrer" data-camaras-pestana style={{ marginLeft: "auto", fontWeight: 600 }}>
                  ↗ {t("Open in new tab", "Abrir en pestaña nueva")}
                </a>
              </div>
              <div className="hint" style={{ marginTop: 4, fontSize: 11 }}>{t("Video uses the truck's mobile data — close it when you're done.", "El video gasta datos del celular de la troca: ciérralo al terminar.")}</div>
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
