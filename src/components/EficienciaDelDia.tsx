"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { DiaDelChofer, pide } from "@/components/ReportesDeChoferes";
import { formateadorDeFecha } from "@/lib/formateador";
import { BUSINESS_TZ, todayISO } from "@/lib/utils";
import { MINUTOS_PARA_AUTOMARCAR, PERMANENCIA_LLEGO_S, RADIO_LLEGO_M, type FilaDeEficiencia } from "@/lib/reportes-choferes/eficiencia";

/**
 * «Eficiencia del día» (KPIs de choferes, 2026-12-15): una fila por chofer para UN día, y al pulsarla el mapa del
 * recorrido con sus paradas (la tarjeta «Día del chofer» de Reportes de choferes, en el sitio). Hoy se refresca cada
 * 3 minutos mientras la pestaña está a la vista; un día pasado sale del histórico.
 */
type T = (en: string, es: string) => string;
type Respuesta = { ok?: boolean; error?: string; fecha: string; origen: "historico" | "al_vuelo"; filas: FilaDeEficiencia[] };

export const REFRESCO_DE_HOY_MS = 3 * 60_000;

/** «1 h 05 m», «45 m», «—». */
export function duracion(m: number | null | undefined): string {
  if (m == null) return "—";
  if (m < 60) return `${m} m`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} m`;
}

export function EficienciaDelDia({ fecha, t }: { fecha: string; t: T }) {
  const [r, setR] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState<FilaDeEficiencia | null>(null);
  const hoy = todayISO();

  const carga = useCallback(async (silencio = false) => {
    if (!silencio) setCargando(true);
    try {
      const res = await fetch(`/api/driver-efficiency?date=${fecha}`, { cache: "no-store" });
      const b = (await res.json().catch(() => ({}))) as Respuesta;
      if (!res.ok || !b.ok) throw new Error(String(b.error ?? res.status));
      setR(b); setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "error");
    } finally {
      setCargando(false);
    }
  }, [fecha]);

  useEffect(() => { setR(null); void carga(); }, [carga]);
  // Hoy: cada 3 minutos, solo con la pestaña a la vista (Disk IO).
  useEffect(() => {
    if (fecha !== hoy) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") void carga(true); }, REFRESCO_DE_HOY_MS);
    return () => clearInterval(id);
  }, [fecha, hoy, carga]);

  const hora = useMemo(() => {
    const f = formateadorDeFecha("en-US", { timeZone: BUSINESS_TZ, hour: "numeric", minute: "2-digit" });
    return (ms: number | null) => (ms == null ? "—" : f.format(ms));
  }, []);

  const sinGps = (f: FilaDeEficiencia) => f.fuente === "sin_gps";
  const columnas: ColumnaEstandar<FilaDeEficiencia>[] = [
    { key: "chofer", en: "Driver", es: "Chofer", fija: true, ancho: 170, valor: (f) => f.chofer, celda: (f) => <b>{f.chofer}</b> },
    { key: "fuente", en: "GPS", es: "GPS", ancho: 130,
      valor: (f) => (f.fuente === "camion" ? t("Truck", "Camión") : f.fuente === "telefono" ? t("Phone GPS", "GPS del teléfono") : t("No GPS", "Sin GPS")),
      celda: (f) => (sinGps(f)
        ? <span data-sin-gps style={{ color: "var(--red)" }}>{t("No GPS", "Sin GPS")}</span>
        : <span title={f.escaso ? t("Sparse trail: no GPS miles", "Rastro escaso: sin millas GPS") : undefined}>
            {f.fuente === "camion" ? `🚚 ${f.camion ?? t("Truck", "Camión")}` : `📱 ${t("Phone GPS", "GPS del teléfono")}`}{f.escaso ? " ⚠" : ""}
          </span>) },
    { key: "tienda", en: "At stores", es: "En tienda", numerico: true, ancho: 110, valor: (f) => f.minTienda,
      celda: (f) => (f.minTienda == null ? "—" : <span title={t(`${f.visitasTienda} store visit(s)`, `${f.visitasTienda} visita(s) a tiendas`)}>{duracion(f.minTienda)}</span>) },
    { key: "ruta", en: "On route", es: "En ruta", numerico: true, ancho: 200, valor: (f) => f.minRuta,
      celda: (f) => (f.minRuta == null ? "—" : <span title={`${hora(f.salida)} → ${hora(f.regreso)}${f.volvio ? "" : t(" (end of trail, did not return)", " (fin del rastro, no volvió)")}`}>
        {duracion(f.minRuta)} <span className="hint" style={{ margin: 0, fontSize: 11 }}>{hora(f.salida)}–{hora(f.regreso)}{f.volvio ? "" : "*"}</span></span>) },
    { key: "millasGps", en: "GPS miles", es: "Millas GPS", numerico: true, ancho: 100, valor: (f) => f.millasGps },
    { key: "millasPlan", en: "Planned miles", es: "Millas plan", numerico: true, ancho: 110, valor: (f) => f.millasPlan },
    { key: "entregas", en: "At deliveries", es: "En entregas", numerico: true, ancho: 130, valor: (f) => f.minEntregas,
      celda: (f) => (f.minEntregas == null ? "—" : <span title={t(`${f.entregasConVisita} of ${f.entregas} deliveries with a GPS visit`, `${f.entregasConVisita} de ${f.entregas} entregas con visita GPS`)}>
        {duracion(f.minEntregas)} <span className="hint" style={{ margin: 0, fontSize: 11 }}>{f.entregasConVisita}/{f.entregas}</span></span>) },
    { key: "palletsP", en: "Pallets picked up", es: "Pallets recogidos", numerico: true, ancho: 130, valor: (f) => f.palletsRecogidos },
    { key: "palletsD", en: "Pallets delivered", es: "Pallets entregados", numerico: true, ancho: 130, valor: (f) => f.palletsEntregados },
    { key: "auto", en: "Auto pickups (GPS)", es: "Recogidas auto (GPS)", numerico: true, ancho: 150, valor: (f) => f.pickupsAuto,
      celda: (f) => (f.pickupsAuto ? <span data-pickups-auto={f.pickupsAuto} style={{ color: "var(--amber-text)", fontWeight: 700 }}>⚠ {f.pickupsAuto}</span> : "0") },
  ];

  return (
    <div data-eficiencia-del-dia>
      {error && <div className="hint" style={{ color: "var(--red)" }}>{t("Couldn't load: ", "No se pudo cargar: ")}{error}</div>}
      <TablaEstandar id="kpi-eficiencia-dia" columnas={columnas} filas={r?.filas ?? []} claveDe={(f) => `${f.choferId ?? f.chofer}|${f.fecha}`}
        onFila={(f) => { if (f.choferId) setAbierto(f); }} ordenInicial={{ clave: "ruta", direccion: "desc" }}
        vacio={<div className="empty">{cargando || !r ? t("Loading…", "Cargando…") : t("No driver with orders this day.", "Ningún chofer con órdenes este día.")}</div>} />
      <p className="hint" data-definicion-eficiencia-dia>
        {t(`Arrived = within ${RADIO_LLEGO_M} m for ${PERMANENCIA_LLEGO_S / 60} min or more (stores and deliveries; taps don't count). At stores = all visits to any store. On route = from first leaving a store to returning to one (* = never returned: until the end of the trail). GPS = the truck he drove; without it, his phone. Auto pickups = orders the GPS saw him take (left the store ${MINUTOS_PARA_AUTOMARCAR}+ min ago without marking them): marked picked up by the system, the driver and logistics are notified. ${r?.origen === "historico" ? "Saved day." : fecha === hoy ? "Live: refreshes every 3 min." : "Calculated now."}`,
           `Llegó = a ${RADIO_LLEGO_M} m o menos durante ${PERMANENCIA_LLEGO_S / 60} min o más (tiendas y entregas; los toques no cuentan). En tienda = todas las visitas a cualquier tienda. En ruta = de la primera salida de tienda a la vuelta a una (* = no volvió: hasta el fin del rastro). GPS = el camión que llevó; sin él, su teléfono. Recogidas auto = órdenes que el GPS lo vio llevarse (salió de la tienda hace ${MINUTOS_PARA_AUTOMARCAR}+ min sin marcarlas): el sistema las marcó recogidas y avisó al chofer y a logística. ${r?.origen === "historico" ? "Día guardado." : fecha === hoy ? "En vivo: se refresca cada 3 min." : "Calculado ahora."}`)}
      </p>
      {abierto?.choferId && (
        <DiaDelChofer fecha={abierto.fecha} choferId={abierto.choferId} zona={BUSINESS_TZ} inicial={null} carga={pide} onClose={() => setAbierto(null)} t={t} />
      )}
    </div>
  );
}
