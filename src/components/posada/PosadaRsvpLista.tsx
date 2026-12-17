"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import { exportaTablaExcel } from "@/lib/export-tabla";
import { ORIGEN_DE_POSADA } from "@/lib/posada/host";
import { POSADA_DEMO } from "@/lib/posada/demo";

// «Posada 2026», dentro de la app QR Codes (admin y RR. HH.): quién confirmó desde la invitación pública
// (posada.rdztilegroup.com). Tabla estándar, cuenta Sí / No, Excel, y cada fila se abre en tarjeta. Borrar: solo admin
// (la RLS de la migración 426 lo decide; a quien no puede, la base no le borra nada y se le dice).

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

export interface FilaRsvp { id: string; nombre: string; asistencia: "si" | "no"; created_at: string }

function fecha(iso: string, lang: string): string {
  return new Date(iso).toLocaleString(lang === "en" ? "en-US" : "es-MX", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
}

export function PosadaRsvpLista() {
  const { t, lang } = usePrefs();
  const supabase = useMemo(() => (DEMO ? null : createClient()), []);
  const [filas, setFilas] = useState<FilaRsvp[]>(DEMO ? [...POSADA_DEMO] : []);
  const [cargando, setCargando] = useState(!DEMO);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [abierta, setAbierta] = useState<FilaRsvp | null>(null);

  const cargar = useCallback(async () => {
    if (!supabase) return;
    setCargando(true);
    const { data, error: e } = await supabase.from("posada_rsvp").select("id, nombre, asistencia, created_at").order("created_at", { ascending: false });
    if (e) setError(e.code === "42P01" || /does not exist|schema cache/i.test(e.message)
      ? t("The RSVP table is not created yet (migration 426).", "La tabla de confirmaciones todavía no existe (migración 426).")
      : e.message);
    else { setFilas((data ?? []) as FilaRsvp[]); setError(null); }
    setCargando(false);
  }, [supabase, t]);

  useEffect(() => { void cargar(); }, [cargar]);

  const si = filas.filter((f) => f.asistencia === "si").length;
  const no = filas.length - si;

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return q ? filas.filter((f) => f.nombre.toLowerCase().includes(q)) : filas;
  }, [filas, busqueda]);

  const textoAsiste = useCallback((f: FilaRsvp) => (f.asistencia === "si" ? t("Yes", "Sí") : t("No", "No")), [t]);

  const columnas: ColumnaEstandar<FilaRsvp>[] = [
    { key: "nombre", en: "Name", es: "Nombre", valor: (f) => f.nombre, ancho: 260, fija: true },
    { key: "asiste", en: "Attending", es: "¿Va?", valor: textoAsiste, ancho: 100,
      celda: (f) => <span className={`chip ${f.asistencia === "si" ? "chip-llego" : "chip-late"}`}>{textoAsiste(f)}</span> },
    { key: "fecha", en: "Replied", es: "Confirmó", valor: (f) => f.created_at, etiqueta: (v) => (v ? fecha(String(v), lang) : "—"),
      celda: (f) => fecha(f.created_at, lang), ancho: 200 },
  ];

  async function borrar(f: FilaRsvp) {
    if (!window.confirm(t(`Delete ${f.nombre}'s reply?`, `¿Borrar la confirmación de ${f.nombre}?`))) return;
    if (!supabase) { setFilas((p) => p.filter((x) => x.id !== f.id)); setAbierta(null); return; }
    const { data, error: e } = await supabase.from("posada_rsvp").delete().eq("id", f.id).select("id");
    if (e) { setError(e.message); return; }
    if (!data?.length) { setError(t("Only an admin can delete replies.", "Solo el admin puede borrar confirmaciones.")); return; }
    setAbierta(null);
    await cargar();
  }

  const excel = () => exportaTablaExcel("posada-2026-confirmaciones.xlsx", "Posada 2026",
    [t("Name", "Nombre"), t("Attending", "¿Va?"), t("Replied", "Confirmó")],
    filtradas.map((f) => [f.nombre, textoAsiste(f), fecha(f.created_at, lang)]));

  return (
    <div className="posada-rsvp" style={{ display: "grid", gap: 14, minWidth: 0, gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div className="card" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontWeight: 800 }}>🎄 {t("Posada 2026 — replies", "Posada 2026 — confirmaciones")}</div>
          <div className="hint">
            <a href={DEMO ? "/posada" : ORIGEN_DE_POSADA} target="_blank" rel="noopener noreferrer">{DEMO ? "/posada" : ORIGEN_DE_POSADA.replace("https://", "")}</a>
            {DEMO ? ` · ${t("Demo data.", "Datos de demostración.")}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-posada-cuenta>
          <span style={{ cursor: "default" }} className="chip chip-llego">{t("Yes", "Sí")}: {si}</span>
          <span style={{ cursor: "default" }} className="chip chip-late">{t("No", "No")}: {no}</span>
          <span style={{ cursor: "default" }} className="chip">{t("Total", "Total")}: {filas.length}</span>
        </div>
      </div>

      {error && <div className="card" role="alert" style={{ color: "var(--red)" }}>{error}</div>}

      <TablaEstandar<FilaRsvp>
        id="posada-2026-rsvp"
        data-tabla="posada-2026-rsvp"
        columnas={columnas}
        filas={filtradas}
        claveDe={(f) => f.id}
        onFila={(f) => setAbierta(f)}
        ordenInicial={{ clave: "fecha", direccion: "desc" }}
        barra={
          <>
            <input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder={t("Search name…", "Buscar nombre…")}
              aria-label={t("Search name", "Buscar nombre")} style={{ height: 34, flex: "0 1 260px", minWidth: 140 }} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void excel()} disabled={!filtradas.length}>⬇ Excel</button>
            {!DEMO && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void cargar()}>↻ {t("Refresh", "Actualizar")}</button>}
          </>
        }
        vacio={cargando ? t("Loading…", "Cargando…") : t("No replies yet.", "Todavía no hay confirmaciones.")}
      />

      {abierta && (
        <div className="overlay" onClick={() => setAbierta(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={abierta.nombre} style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") setAbierta(null); }} data-posada-tarjeta>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{abierta.nombre}</h3>
              <button type="button" className="btn-ghost btn-sm" aria-label={t("Close", "Cerrar")} onClick={() => setAbierta(null)} autoFocus>✕</button>
            </div>
            <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 14px", margin: 0 }}>
              <dt className="hint">{t("Attending", "¿Va?")}</dt>
              <dd style={{ margin: 0 }}><span className={`chip ${abierta.asistencia === "si" ? "chip-llego" : "chip-late"}`}>
                {abierta.asistencia === "si" ? t("Yes, will be there", "Sí, ahí estará") : t("Can't make it", "No podrá ir")}</span></dd>
              <dt className="hint">{t("Replied", "Confirmó")}</dt>
              <dd style={{ margin: 0 }}>{fecha(abierta.created_at, lang)}</dd>
            </dl>
            <div className="modal-actions" style={{ marginTop: 16 }}>
              <button type="button" className="btn btn-ghost btn-sm" style={{ color: "var(--red)" }} onClick={() => void borrar(abierta)}>🗑 {t("Delete", "Borrar")}</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setAbierta(null)}>{t("Close", "Cerrar")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
