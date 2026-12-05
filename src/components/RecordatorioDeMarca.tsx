"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import { recordatorioDeMarca, HORAS_DEL_RECORDATORIO, type ParadaPorMarcar, type Recordatorio } from "@/lib/marca-contra-gps";
import type { PuntoDeRastro } from "@/lib/reportes-choferes/rastro";
import type { Delivery, NamedLocation } from "@/lib/types";

/**
 * «Mi ruta»: avisa al chofer cuando está en una parada que no ha marcado, y cuando se fue de una sin marcarla (junta del 4
 * dic: Ernesto marcaba las entregas mucho después de hacerlas). La regla, pura: `recordatorioDeMarca`.
 *
 * De dónde sale su posición: su propio rastro del teléfono (`driver_locations`, que la app ya sube; la RLS deja a cada
 * chofer leer el suyo) y lo que esta página toma al abrirse, al volver al frente y cada minuto mientras se ve. NO vigila con
 * la pantalla apagada: Android congela la página. Por eso se vuelve a mirar al volver al frente (`visibilitychange`/`focus`).
 * «Luego» lo calla 15 min para esa parada. No marca nada por él: solo avisa.
 */
const CLAVE_PUNTOS = "rtg:recordatorio-marca:puntos";
const CLAVE_CALLADOS = "rtg:recordatorio-marca:callados";
const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const CALLAR_MS = 15 * 60_000;

const leeJson = <T,>(k: string, def: T): T => { try { const v = sessionStorage.getItem(k); return v ? (JSON.parse(v) as T) : def; } catch { return def; } };
const guardaJson = (k: string, v: unknown) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento: no pasa nada */ } };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Las paradas de hoy aún sin marcar, con su punto: la recogida (su pin o su tienda) y la entrega (su dirección). */
export function paradasPorMarcar(stops: readonly Delivery[], tiendas: readonly NamedLocation[]): ParadaPorMarcar[] {
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const out: ParadaPorMarcar[] = [];
  for (const d of stops) {
    if (d.stage === "canceled" || d.stage === "delivered" || d.stage === "rejected") continue;
    const nombre = d.invoice_num?.trim() ? `#${d.invoice_num.trim()}` : `#${d.order_no}`;
    if (d.stage !== "picked_up") {
      let lat = num(d.pickup_point_lat), lng = num(d.pickup_point_lng);
      if (lat == null || lng == null) {
        const t = tiendas.find((s) => norm(s.name) === norm(d.pickup_name)) ?? tiendas.find((s) => norm(s.name) === norm(d.store));
        lat = num(t?.lat); lng = num(t?.lng);
      }
      if (lat != null && lng != null) out.push({ clave: `P:${d.id}`, ordenId: d.id, tipo: "P", nombre: `${nombre} · ${d.pickup_name?.trim() || d.store || ""}`, lat, lng });
    }
    const lat = num(d.delivery_lat), lng = num(d.delivery_lng);
    if (lat != null && lng != null) out.push({ clave: `D:${d.id}`, ordenId: d.id, tipo: "D", nombre: `${nombre} · ${d.delivery_name?.trim() || d.account?.trim() || ""}`, lat, lng });
  }
  return out;
}

export function RecordatorioDeMarca({ driverId, stops, tiendas, onAbrir }: {
  driverId: string | null | undefined; stops: readonly Delivery[]; tiendas: readonly NamedLocation[];
  onAbrir: (d: Delivery, paso: "recoger" | "entregar") => void;
}) {
  const { t } = usePrefs();
  const [puntos, setPuntos] = useState<PuntoDeRastro[]>([]);
  const [ahora, setAhora] = useState(() => Date.now());
  const [callados, setCallados] = useState<Record<string, number>>({});
  const paradas = useMemo(() => paradasPorMarcar(stops, tiendas), [stops, tiendas]);

  const mira = useCallback(async () => {
    const desde = Date.now() - HORAS_DEL_RECORDATORIO * 3_600_000;
    const locales = leeJson<PuntoDeRastro[]>(CLAVE_PUNTOS, []).filter((p) => p.t >= desde);
    let delServidor: PuntoDeRastro[] = [];
    if (!SIN_BASE && driverId) {
      const { data } = await createClient().from("driver_locations").select("lat, lng, accuracy_m, recorded_at")
        .eq("driver_id", driverId).gte("recorded_at", new Date(desde).toISOString()).order("recorded_at").limit(2000);
      delServidor = ((data ?? []) as { lat: number; lng: number; accuracy_m: number | null; recorded_at: string }[])
        .filter((p) => p.accuracy_m == null || p.accuracy_m <= 100).map((p) => ({ t: Date.parse(p.recorded_at), lat: p.lat, lng: p.lng }));
    }
    setPuntos([...delServidor, ...locales].sort((a, b) => a.t - b.t));
    setAhora(Date.now());
    setCallados(leeJson<Record<string, number>>(CLAVE_CALLADOS, {}));
  }, [driverId]);

  // La posición de ahora, si el teléfono la da (sin pedir permiso de nuevo si ya lo negó: el navegador decide).
  const tomaPosicion = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { void mira(); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (pos.coords.accuracy <= 100) {
          const desde = Date.now() - HORAS_DEL_RECORDATORIO * 3_600_000;
          const lista = [...leeJson<PuntoDeRastro[]>(CLAVE_PUNTOS, []).filter((p) => p.t >= desde), { t: pos.timestamp || Date.now(), lat: pos.coords.latitude, lng: pos.coords.longitude }].slice(-400);
          guardaJson(CLAVE_PUNTOS, lista);
        }
        void mira();
      },
      () => { void mira(); },
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
    );
  }, [mira]);

  useEffect(() => {
    if (!driverId) return;
    tomaPosicion();
    const alVolver = () => { if (document.visibilityState === "visible") tomaPosicion(); };
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    const cada = window.setInterval(() => { if (document.visibilityState === "visible") tomaPosicion(); }, 60_000);
    return () => { document.removeEventListener("visibilitychange", alVolver); window.removeEventListener("focus", alVolver); window.clearInterval(cada); };
  }, [driverId, tomaPosicion]);

  const r: Recordatorio | null = useMemo(() => {
    const libres = paradas.filter((p) => !(callados[p.clave] && callados[p.clave] > ahora));
    return recordatorioDeMarca(libres, puntos, ahora);
  }, [paradas, puntos, ahora, callados]);
  if (!r) return null;
  const d = stops.find((x) => x.id === r.parada.ordenId);
  if (!d) return null;
  const paso = r.parada.tipo === "P" ? "recoger" : "entregar";
  const accion = r.parada.tipo === "P" ? t("Picked up", "Recogido") : t("Delivered", "Entregado");
  const hora = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const calla = () => {
    const nuevos = { ...callados, [r.parada.clave]: Date.now() + CALLAR_MS };
    guardaJson(CLAVE_CALLADOS, nuevos); setCallados(nuevos);
  };
  return (
    <div className={`banner ${r.tipo === "se_fue_sin_marcar" ? "warn" : ""}`} role="status" data-recordatorio-de-marca={r.tipo}
      style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
      <span style={{ flex: "1 1 220px" }}>
        {r.tipo === "en_la_parada"
          ? <>📍 <b>{t("You're at", "Estás en")} {r.parada.nombre}</b> {t(`(since ${hora(r.desde)}). Tap «${accion}» as soon as you finish, not later.`, `(desde las ${hora(r.desde)}). Toca «${accion}» en cuanto termines, no después.`)}</>
          : <>⚠ <b>{t("You left", "Saliste de")} {r.parada.nombre} {t("without marking it", "sin marcarla")}</b> {t(`(left at ${hora(r.salida)}). Mark it now.`, `(saliste a las ${hora(r.salida)}). Márcala ahora.`)}</>}
      </span>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => onAbrir(d, paso)}>{accion}</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={calla}>{t("Later", "Luego")}</button>
    </div>
  );
}
