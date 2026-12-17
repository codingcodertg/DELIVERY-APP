"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { canOpenTab, roleHome } from "@/lib/constants";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { OrderModal } from "@/components/OrderModalLazy";
import { cambio, HUECO_MUERTO_MIN, kpisDeChoferes, type DiaDeChofer, type KpiDeChofer } from "@/lib/kpi-de-choferes";
import { periodoAnterior } from "@/lib/faltas-de-ventas";
import { shiftDateISO, startOfMonthISO, endOfMonthISO, shiftMonthISO, todayISO, fmtMoney } from "@/lib/utils";
import type { Delivery } from "@/lib/types";
import { useMarcasContraGps } from "@/lib/useMarcasContraGps";
import { marcasPorOrden, resumenPorChofer, MINUTOS_DE_MARCA_TARDIA, type MarcaContraGps } from "@/lib/marca-contra-gps";
import { MarcaJuntoAlToque } from "@/components/MarcaContraGps";
import { useEventosDeMarca } from "@/lib/useMarcadoPor";
import { idDelChofer } from "@/lib/marcado-por";
import { sinLosDeBaja } from "@/lib/baja";
import { gpsDeLosInformes, METROS_EN_TIEMPO_REAL, MINUTOS_EN_TIEMPO_REAL, usoDeLaApp, type UsoDeChofer } from "@/lib/uso-de-la-app";
import { AMARILLO_PCT_APP, colorDePct, CSS_DE_COLOR, FACTOR_DE_CARRETERA, META_PCT_APP, MIN_POR_PALLET_CLIENTE, MIN_POR_PALLET_INTERTIENDA, MIN_POR_PARADA, NIVELES_DE_SCORING, pctDeEficiencia, PUNTAJE_MAXIMO, VELOCIDAD_MEDIA_MPH } from "@/lib/metas-de-choferes";
import { desgloseDelChofer, type DesgloseDelChofer } from "@/lib/puntaje-de-choferes";
import { estaFueraPorAusencia } from "@/lib/cupo-del-dia";
import { getCalendarioDeAusencias, type FilaDelCalendario } from "@/app/timetracker/clock-in/actions/timeoff";
import { tiemposGpsPorDia } from "@/lib/eficiencia-gps";
import { EficienciaDelDia } from "@/components/EficienciaDelDia";

/**
 * KPIs de choferes (admin y logística). El dueño: «finish the drivers KPIs». Una fila por chofer en el rango (por
 * defecto los últimos 30 días) con la flecha contra el periodo anterior; pulsar un chofer abre su día a día en una
 * tarjeta, y pulsar una parada abre la orden ahí mismo. Las reglas de cada cifra: `lib/kpi-de-choferes.ts`.
 */
type Atajo = "30" | "7" | "semana" | "semanaPasada" | "mes" | "mesPasado" | "otro";

/** El domingo de la semana de `dia` (las semanas del negocio van de domingo a sábado, como los KPI de almacén). */
const domingoDe = (dia: string) => shiftDateISO(dia, -new Date(dia + "T12:00:00").getDay());

const horaCorta = (iso: string | null, es: boolean) =>
  iso ? new Date(iso).toLocaleTimeString(es ? "es-MX" : "en-US", { hour: "numeric", minute: "2-digit" }) : "—";
const fechaCorta = (dia: string, es: boolean) =>
  new Date(dia + "T12:00:00").toLocaleDateString(es ? "es-MX" : "en-US", { weekday: "short", month: "short", day: "numeric" });
const n = (v: number | null | undefined, suf = "") => (v == null ? "—" : `${v}${suf}`);

/** La flecha contra el periodo anterior. `mejorSiSube` decide el color. */
function Flecha({ d, mejorSiSube = true, suf = "" }: { d: number | null; mejorSiSube?: boolean; suf?: string }) {
  if (d == null || d === 0) return null;
  const bueno = d > 0 === mejorSiSube;
  return <span className="kpi-ch-flecha" style={{ color: bueno ? "var(--green)" : "var(--red)" }}>{d > 0 ? "▲" : "▼"}{Math.abs(d)}{suf}</span>;
}

export default function KpisDeChoferesPage() {
  const { me, deliveries, shifts, incidents, users, settings, ensureDeliveriesSince } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const hoy = todayISO();
  const [desde, setDesde] = useState(() => shiftDateISO(hoy, -29));
  const [hasta, setHasta] = useState(hoy);
  const [atajo, setAtajo] = useState<Atajo>("30");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [orden, setOrden] = useState<Delivery | null>(null);
  // 2026-12-15: «Eficiencia del día» — un día, una fila por chofer, con el mapa del recorrido al pulsar.
  const [vista, setVista] = useState<"resumen" | "dia">("resumen");
  const [diaEf, setDiaEf] = useState(hoy);

  const anterior = useMemo(() => periodoAnterior(desde, hasta), [desde, hasta]);
  useEffect(() => { void ensureDeliveriesSince(anterior.desde); }, [anterior.desde, ensureDeliveriesSince]);

  const nombrePorId = useMemo(() => { const m = new Map(users.map((u) => [u.id, u.full_name])); return (id: string) => m.get(id); }, [users]);
  // Días libres (junta del 16-dic: «they have to mark him as vacation so it doesn't affect his thing»): las ausencias
  // APROBADAS de vacaciones / enfermedad de Time Tracker (las mismas que sacan al chofer del cupo en /calendar).
  const [ausencias, setAusencias] = useState<{ clave: string; filas: FilaDelCalendario[]; error: string | null } | null>(null);
  useEffect(() => {
    let vivo = true;
    const clave = `${desde}|${hasta}`;
    void getCalendarioDeAusencias(desde, hasta).then((r) => { if (vivo) setAusencias({ clave, filas: r.ok ? r.ausencias : [], error: r.ok ? null : r.message }); })
      .catch((e: unknown) => { if (vivo) setAusencias({ clave, filas: [], error: e instanceof Error ? e.message : String(e) }); });
    return () => { vivo = false; };
  }, [desde, hasta]);
  const diasLibres = useMemo(() => {
    const m = new Map<string, Set<string>>();
    if (!ausencias) return m;
    // Revisión de seguridad: por id del empleado, no por nombre (dos personas pueden llamarse igual); solo choferes.
    for (const u of users) {
      if (u.role !== "driver") continue;
      for (let f = desde; f <= hasta; f = shiftDateISO(f, 1)) {
        if (!estaFueraPorAusencia(f, u.id, ausencias.filas)) continue;
        const s = m.get(u.id) ?? new Set<string>(); s.add(f); m.set(u.id, s);
      }
    }
    return m;
  }, [ausencias, users, desde, hasta]);
  const idDe = useMemo(() => (nombre: string) => idDelChofer(nombre, users), [users]);
  const entrada = { ordenes: deliveries, idDe, turnos: shifts, incidentes: incidents, nombrePorId, reglas: settings.order_type_rules, tiendas: settings.stores ?? [] };

  // Junta del 4 dic: la hora que el chofer TOCA contra la que dice el GPS (camión o teléfono), de «Reportes de choferes».
  const marcas = useMarcasContraGps(desde, hasta, { activo: !!me && canOpenTab("driver-kpis", me) });
  // Efficiency (2026-12-14): los minutos reales salen de ese mismo GPS, no de las marcas.
  const gps = useMemo(() => (marcas.estado === "listo" ? tiemposGpsPorDia(marcas.informes) : undefined), [marcas.estado, marcas.informes]);
  // 2026-12-14: quien está de baja ya no sale (Maximo Garza); sus órdenes siguen con su nombre.
  const filas = useMemo(() => sinLosDeBaja(kpisDeChoferes({ ...entrada, desde, hasta, gps, diasLibres }), (k) => k.chofer, users),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deliveries, shifts, incidents, nombrePorId, settings.order_type_rules, settings.stores, desde, hasta, users, gps, diasLibres]);
  const previas = useMemo(() => new Map(kpisDeChoferes({ ...entrada, desde: anterior.desde, hasta: anterior.hasta }).map((k) => [k.chofer, k])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deliveries, shifts, incidents, nombrePorId, settings.order_type_rules, anterior]);

  const resumenDeMarcas = useMemo(() => resumenPorChofer(marcas.informes), [marcas.informes]);
  const marcasDeOrden = useMemo(() => marcasPorOrden(marcas.informes), [marcas.informes]);

  // D-NEXT: «Uso de la app» y «Precisión de la app» (bono de choferes). Reglas: `lib/uso-de-la-app.ts`. Los eventos se
  // leen una semana antes del rango: una orden se recoge a veces el día antes de su fecha de entrega.
  const eventosDeMarca = useEventosDeMarca(shiftDateISO(desde, -7), { extra: !!me && canOpenTab("driver-kpis", me) });
  // Precisión (Robert, versión final): en tiempo real ÷ las que él marcó.
  const uso = useMemo(() => usoDeLaApp({
    ordenes: deliveries, eventos: eventosDeMarca.eventos, personas: users, desde, hasta,
    gps: marcas.estado === "listo" ? gpsDeLosInformes(marcas.informes, marcasDeOrden) : null,
    diaLibre: (choferId, fecha) => (choferId ? !!diasLibres.get(choferId)?.has(fecha) : false),
  }), [deliveries, eventosDeMarca.eventos, users, desde, hasta, marcas.estado, marcas.informes, marcasDeOrden, diasLibres]);
  // 16-dic: la Precisión y el Puntaje dependen del GPS. Mientras se lee, NO se enseña un número provisional (Robert vio
  // 156 y luego 117 para Julio en el mismo filtro): «…» hasta que esté; si el GPS falla, «—».
  const gpsListo = marcas.estado === "listo" || marcas.estado === "demo";
  const desgloses = useMemo(() => new Map(filas.map((k) => [k.chofer, desgloseDelChofer(k, uso.get(k.chofer))])), [filas, uso]);

  if (!me) return null;
  if (!canOpenTab("driver-kpis", me)) {
    return (
      <div className="page-head"><h2>{t("Driver KPIs", "KPIs de choferes")}</h2>
        <Link href={roleHome(me.role)} className="btn btn-primary">← {t("Back", "Volver")}</Link></div>
    );
  }

  const eligeAtajo = (a: Atajo) => {
    setAtajo(a);
    if (a === "30") { setDesde(shiftDateISO(hoy, -29)); setHasta(hoy); }
    if (a === "7") { setDesde(shiftDateISO(hoy, -6)); setHasta(hoy); }
    if (a === "semana") { setDesde(domingoDe(hoy)); setHasta(hoy); }
    if (a === "semanaPasada") { const dom = shiftDateISO(domingoDe(hoy), -7); setDesde(dom); setHasta(shiftDateISO(dom, 6)); }
    if (a === "mes") { setDesde(startOfMonthISO()); setHasta(hoy); }
    if (a === "mesPasado") {
      const ancla = new Date(shiftMonthISO(startOfMonthISO(), -1) + "T12:00:00");
      setDesde(startOfMonthISO(ancla)); setHasta(endOfMonthISO(ancla));
    }
  };

  const conFlecha = (k: KpiDeChofer, campo: keyof KpiDeChofer, texto: ReactNode, mejorSiSube = true, suf = "") => {
    const p = previas.get(k.chofer);
    return <>{texto}<Flecha d={cambio(k[campo] as number | null, p ? (p[campo] as number | null) : null)} mejorSiSube={mejorSiSube} suf={suf} /></>;
  };

  const columnas: ColumnaEstandar<KpiDeChofer>[] = [
    { key: "chofer", en: "Driver", es: "Chofer", fija: true, ancho: 170, valor: (k) => k.chofer, celda: (k) => <b>{k.chofer}</b> },
    { key: "usoApp", en: "App use", es: "Uso de la app", numerico: true, ancho: 130, valor: (k) => desgloses.get(k.chofer)?.usoPct ?? null,
      celda: (k) => <CeldaDeUso d={desgloses.get(k.chofer)} cual="uso" t={t} cargando={eventosDeMarca.estado === "cargando"} /> },
    { key: "precisionApp", en: "App accuracy", es: "Precisión de la app", numerico: true, ancho: 150, valor: (k) => (gpsListo ? desgloses.get(k.chofer)?.precisionPct ?? null : null),
      celda: (k) => <CeldaDeUso d={desgloses.get(k.chofer)} cual="precision" t={t} cargando={eventosDeMarca.estado === "cargando" || marcas.estado === "cargando"} sinGps={!gpsListo && marcas.estado !== "cargando"} /> },
    { key: "scoring", en: "Score", es: "Puntaje", numerico: true, ancho: 130,
      valor: (k) => (gpsListo ? desgloses.get(k.chofer)?.puntaje ?? null : null),
      celda: (k) => {
        if (marcas.estado === "cargando" || eventosDeMarca.estado === "cargando") return <span className="hint" style={{ margin: 0 }}>…</span>;
        if (!gpsListo) return <span title={t("Couldn't read the GPS: no score.", "No se pudo leer el GPS: sin puntaje.")}>—</span>;
        const d = desgloses.get(k.chofer);
        if (!d || d.puntaje == null || !d.nivel) return <span title={t("Needs App use and App accuracy", "Hace falta Uso y Precisión")}>—</span>;
        return (
          <span data-scoring={d.puntaje} style={{ border: `2px solid ${d.nivel.color}`, borderRadius: 6, padding: "0 6px", fontWeight: 700 }}
            title={`${d.cuenta}${d.sinEficiencia ? t(" (no Efficiency data: × 1)", " (sin dato de Efficiency: × 1)") : ""} · ${t(d.nivel.en, d.nivel.es)}`}>
            {d.nivel.icono} {d.puntaje}
          </span>
        );
      } },
    { key: "eficiencia", en: "Efficiency", es: "Efficiency", numerico: true, ancho: 110, valor: (k) => k.eficiencia,
      celda: (k) => {
        if (k.eficiencia == null) {
          if (marcas.estado === "cargando") return <span className="hint" style={{ margin: 0 }}>…</span>;
          return <span title={marcas.estado === "demo" ? t("Demo: there is no GPS history here.", "Demo: aquí no hay historial de GPS.")
            : t(`No day with GPS (truck or phone) — 0 of ${k.diasConParadas} day(s)`, `Ningún día con GPS (camión o teléfono): 0 de ${k.diasConParadas} día(s)`)}>—</span>;
        }
        const pct = pctDeEficiencia(k.eficiencia)!, ant = pctDeEficiencia(previas.get(k.chofer)?.eficiencia);
        return (
          <span data-eficiencia={k.eficiencia} style={{ color: pct >= 100 ? "var(--green)" : undefined }}
            title={t(`(${k.diasConEficiencia}/${k.diasConParadas}) = days with GPS ÷ days with stops. 100% = as expected or faster (max).`, `(${k.diasConEficiencia}/${k.diasConParadas}) = días con GPS ÷ días con paradas. 100 % = lo esperado o más rápido (máximo).`)}>
            {pct}% <span className="hint" style={{ margin: 0, fontSize: 11 }}>({k.diasConEficiencia}/{k.diasConParadas} {t("GPS days", "días GPS")})</span><Flecha d={cambio(pct, ant)} suf="%" />
          </span>
        );
      } },
    { key: "dias", en: "Days worked", es: "Días trabajados", numerico: true, ancho: 110, valor: (k) => k.dias,
      celda: (k) => <span title={t(`Days with at least one delivered stop or a clock-in${k.diasLibres ? ` · ${k.diasLibres} approved day(s) off don't count` : ""}`, `Días con al menos una parada entregada o un turno fichado${k.diasLibres ? ` · ${k.diasLibres} día(s) libre(s) aprobado(s) no cuentan` : ""}`)}>{conFlecha(k, "dias", k.dias)}{k.diasLibres ? <span className="hint" style={{ margin: 0, fontSize: 11 }}> +{k.diasLibres} 🌴</span> : null}</span> },
    { key: "entregas", en: "Delivered", es: "Entregadas", numerico: true, ancho: 110, valor: (k) => k.entregas, celda: (k) => conFlecha(k, "entregas", k.entregas) },
    { key: "traslados", en: "Transfers", es: "Traslados", numerico: true, ancho: 100, valor: (k) => k.traslados },
    { key: "pallets", en: "Pallets", es: "Pallets", numerico: true, ancho: 90, valor: (k) => k.pallets },
    { key: "millas", en: "Miles (×2)", es: "Millas (×2)", numerico: true, ancho: 110, valor: (k) => k.millas, celda: (k) => conFlecha(k, "millas", k.millas) },
    { key: "atiempo", en: "On-time", es: "A tiempo", numerico: true, ancho: 110, valor: (k) => k.aTiempoPct,
      celda: (k) => <span title={t(`${k.baseATiempo} deliveries with POD time`, `${k.baseATiempo} entregas con hora de POD`)}>{conFlecha(k, "aTiempoPct", n(k.aTiempoPct, "%"), true, "")}</span> },
    { key: "paradasDia", en: "Stops / day", es: "Paradas / día", numerico: true, ancho: 110, valor: (k) => k.paradasPorDia, celda: (k) => conFlecha(k, "paradasPorDia", n(k.paradasPorDia)) },
    { key: "minParada", en: "Min / stop", es: "Min / parada", numerico: true, ancho: 110, valor: (k) => k.minutosPorParada, celda: (k) => conFlecha(k, "minutosPorParada", n(k.minutosPorParada), false) },
    { key: "pod", en: "Proof of delivery (photo/signature)", es: "Prueba de entrega (foto/firma)", numerico: true, ancho: 150, valor: (k) => k.podPct,
      celda: (k) => <span title={t("POD = proof of delivery: % of delivered stops with a photo or signature", "POD = prueba de entrega: % de paradas entregadas con foto o firma")}>{conFlecha(k, "podPct", n(k.podPct, "%"))}</span> },
    { key: "fallidas", en: "Failed / redel.", es: "Fallidas / reentr.", numerico: true, ancho: 130, valor: (k) => k.fallidas, celda: (k) => conFlecha(k, "fallidas", k.fallidas || "—", false) },
    { key: "incidentes", en: "Incidents", es: "Incidentes", numerico: true, ancho: 110, valor: (k) => k.incidentes,
      celda: (k) => (k.incidentes ? <span title={fmtMoney(k.costoIncidentes)}>{conFlecha(k, "incidentes", k.incidentes, false)}</span> : "—") },
    { key: "marcas", en: "Late marks (GPS)", es: "Marcas tardías (GPS)", numerico: true, ancho: 150, valor: (k) => resumenDeMarcas.get(k.chofer)?.tardias ?? null,
      celda: (k) => {
        if (marcas.estado === "cargando") return <span className="hint" style={{ margin: 0 }}>…</span>;
        if (marcas.estado !== "listo") return <span title={marcas.estado === "demo" ? t("Demo: there is no GPS history here.", "Demo: aquí no hay historial de GPS.") : t("Couldn't read the GPS.", "No se pudo leer el GPS.")}>—</span>;
        const r = resumenDeMarcas.get(k.chofer);
        if (!r || !r.comparadas) return <span title={t("No stop with both a tap and GPS", "Ninguna parada con toque y GPS a la vez")}>—</span>;
        return (
          <span data-marcas-tardias={r.tardias} style={{ color: r.tardias ? "var(--red)" : undefined, fontWeight: r.tardias ? 700 : undefined }}
            title={t(`${r.tardias} of ${r.comparadas} taps came more than ${MINUTOS_DE_MARCA_TARDIA} min after the GPS shows the truck left${r.peorMin ? ` (worst +${r.peorMin} min)` : ""}`,
                     `${r.tardias} de ${r.comparadas} toques llegaron más de ${MINUTOS_DE_MARCA_TARDIA} min después de que el GPS lo ve salir${r.peorMin ? ` (peor +${r.peorMin} min)` : ""}`)}>
            {r.tardias ? `⚠ ${r.tardias}` : "0"} / {r.comparadas}
          </span>
        );
      } },
    { key: "muerto", en: "Idle (est.)", es: "Tiempo muerto (est.)", numerico: true, ancho: 140, valor: (k) => k.muertoMin,
      celda: (k) => (k.muertoMin == null ? "—" : conFlecha(k, "muertoMin", `${Math.round(k.muertoMin / 6) / 10} h`, false)) },
  ];

  const elChofer = abierto ? filas.find((k) => k.chofer === abierto) ?? null : null;

  return (
    <div className="kpi-ch-app">
      <style>{`
        .kpi-ch-barra{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;overflow-x:auto;background:var(--nav-bg,#1f2937);color:#fff;border-radius:10px;padding:6px 10px;margin-bottom:10px;white-space:nowrap}
        .kpi-ch-barra h2{margin:0;font-size:16px;color:#fff}
        .kpi-ch-barra select,.kpi-ch-barra input[type=date]{width:auto;padding:4px 6px;font-size:13px}
        .kpi-ch-barra .esp{flex:1}
        .kpi-ch-barra .hint{color:#cbd5e1;margin:0;font-size:12px}
        .kpi-ch-flecha{font-size:10px;font-weight:700;margin-left:4px}
        @media (max-width:480px){.kpi-ch-barra h2 .largo{display:none}.kpi-ch-barra{gap:4px;padding:6px 6px}.kpi-ch-barra input[type=date]{width:106px;min-width:0;padding:4px 2px;font-size:12px}.kpi-ch-barra select{max-width:112px;font-size:12px;padding:4px 2px}.kpi-ch-barra .hint{display:none}}
      `}</style>
      <div className="kpi-ch-barra" data-kpi-choferes-barra>
        <h2>🚚 <span className="largo">{t("Driver KPIs", "KPIs de choferes")}</span></h2>
        <select value={vista} aria-label={t("Report", "Reporte")} data-vista-kpi onChange={(e) => setVista(e.target.value as "resumen" | "dia")}>
          <option value="resumen">{t("Summary", "Resumen")}</option>
          <option value="dia">{t("Day efficiency", "Eficiencia del día")}</option>
        </select>
        {vista === "dia" ? (<>
          <input type="date" value={diaEf} max={hoy} aria-label={t("Day", "Día")} data-dia-eficiencia onChange={(e) => { if (e.target.value) setDiaEf(e.target.value); }} />
          <span className="esp" />
        </>) : (<>
        <select value={atajo} aria-label={t("Period", "Periodo")} onChange={(e) => eligeAtajo(e.target.value as Atajo)}>
          <option value="30">{t("Last 30 days", "Últimos 30 días")}</option>
          <option value="7">{t("Last 7 days", "Últimos 7 días")}</option>
          <option value="semana">{t("This week", "Esta semana")}</option>
          <option value="semanaPasada">{t("Last week", "Semana pasada")}</option>
          <option value="mes">{t("This month", "Este mes")}</option>
          <option value="mesPasado">{t("Last month", "Mes pasado")}</option>
          <option value="otro">{t("Custom", "Otro")}</option>
        </select>
        <input type="date" value={desde} max={hasta} aria-label={t("From", "Desde")} onChange={(e) => { if (e.target.value) { setDesde(e.target.value); setAtajo("otro"); } }} />
        <input type="date" value={hasta} min={desde} max={hoy} aria-label={t("To", "Hasta")} onChange={(e) => { if (e.target.value) { setHasta(e.target.value); setAtajo("otro"); } }} />
        <span className="esp" />
        <span className="hint">{t("vs", "vs")} {fechaCorta(anterior.desde, es)} – {fechaCorta(anterior.hasta, es)}</span>
        </>)}
      </div>

      {vista === "dia" ? <EficienciaDelDia fecha={diaEf} t={t} /> : (<>

      <TablaEstandar id="kpi-choferes" columnas={columnas} filas={filas} claveDe={(k) => k.chofer} onFila={(k) => setAbierto(k.chofer)}
        ordenInicial={{ clave: "entregas", direccion: "desc" }}
        vacio={<div className="empty">{t("No driver activity in this range.", "Sin actividad de choferes en este rango.")}</div>} />
      <p className="hint" data-definicion-uso-app>
        {t(`App use = orders the driver marked himself (pickup or delivery) ÷ assigned orders (picked up or delivered). Accuracy = orders he marked in real time ÷ orders he marked himself — the same number. Real time: the delivery mark (or pickup, if no delivery) tapped within ${METROS_EN_TIEMPO_REAL} m of the stop and ≤ ${MINUTOS_EN_TIEMPO_REAL} min after the GPS shows him leaving it (without GPS, ≤ ${MINUTOS_EN_TIEMPO_REAL} min after his «Arrived»). One order = 1 (its pickup and delivery together); 4 orders picked up at one store = 4, on both sides. Approved vacation/sick days (Time Tracker) don't count against him. Colors: green ≥ ${META_PCT_APP}%, yellow ${AMARILLO_PCT_APP}–${META_PCT_APP - 1}%, red < ${AMARILLO_PCT_APP}%.`,
           `Uso de la app = órdenes que el chofer marcó él mismo (recogida o entrega) ÷ órdenes asignadas (recogidas o entregadas). Precisión = órdenes que marcó en tiempo real ÷ órdenes que marcó él mismo — el mismo número. Tiempo real: la marca de entrega (o la de recogida, si no hay entrega) a ${METROS_EN_TIEMPO_REAL} m o menos de la parada y ≤ ${MINUTOS_EN_TIEMPO_REAL} min después de que el GPS lo ve salir de ella (sin GPS, ≤ ${MINUTOS_EN_TIEMPO_REAL} min después de su «Llegué»). Una orden = 1 (su recogida y su entrega juntas); 4 órdenes recogidas en una tienda = 4, arriba y abajo. Los días de vacaciones / enfermedad aprobados (Time Tracker) no cuentan en su contra. Colores: verde ≥ ${META_PCT_APP}%, amarillo ${AMARILLO_PCT_APP}–${META_PCT_APP - 1}%, rojo < ${AMARILLO_PCT_APP}%.`)}
        {ausencias?.error ? <b> {t(`(Days off couldn't be read: ${ausencias.error})`, `(No se pudieron leer los días libres: ${ausencias.error})`)}</b> : null}
      </p>
      <p className="hint" data-definicion-eficiencia>
        {t(`Efficiency = expected minutes ÷ actual minutes, from 0 to 100% — 100% = as expected or faster (it never goes over 100%), 80% = slower. Expected = planned drive (pickup → delivery, from the order; if the order has none, estimated as straight line × ${FACTOR_DE_CARRETERA} ÷ ${VELOCIDAD_MEDIA_MPH} mph) + pallets × ${MIN_POR_PALLET_CLIENTE} (customer) or × ${MIN_POR_PALLET_INTERTIENDA} (inter-store) + ${MIN_POR_PARADA} per stop. Actual = GPS of the truck he drove that day (or his phone if no truck): from leaving the first pickup to finishing the last delivery (or clock-out). Taps don't count; a day without GPS has no score. (n/m) = days with GPS / days with stops.`,
           `Efficiency = minutos esperados ÷ minutos reales, de 0 a 100 % — 100 % = lo esperado o más rápido (nunca pasa de 100 %), 80 % = más lento. Esperados = manejo planeado (recogida → entrega, de la orden; si la orden no lo tiene, estimado: línea recta × ${FACTOR_DE_CARRETERA} ÷ ${VELOCIDAD_MEDIA_MPH} mph) + pallets × ${MIN_POR_PALLET_CLIENTE} (cliente) o × ${MIN_POR_PALLET_INTERTIENDA} (intertienda) + ${MIN_POR_PARADA} por parada. Reales = GPS del camión que llevó ese día (o su teléfono si no llevó camión): de que sale de la primera recogida a que termina la última entrega (o el fin del turno). Las marcas no cuentan; un día sin GPS no tiene puntaje. (n/m) = días con GPS / días con paradas.`)}
      </p>
      <div className="hint" data-scoring-leyenda style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <b>{t(`Score (0–${PUNTAJE_MAXIMO}):`, `Puntaje (0–${PUNTAJE_MAXIMO}):`)}</b>
        {NIVELES_DE_SCORING.map((nv, i) => (
          <span key={nv.desde} style={{ border: `2px solid ${nv.color}`, borderRadius: 6, padding: "1px 6px" }}>
            {nv.icono} {nv.desde}{NIVELES_DE_SCORING[i + 1] ? `–${NIVELES_DE_SCORING[i + 1].desde}` : "+"} {t(nv.en, nv.es)}
          </span>
        ))}
        <span>{t("· Score = (App use % + App accuracy %) × Efficiency (0–1). Max 200 = 100% + 100% × 1. E.g. 100% + 100% at 50% efficiency = 100 (yellow). No GPS day at all → × 1, and it says so. Click a driver to see his numbers worked out.", "· Puntaje = (Uso % + Precisión %) × Efficiency (0–1). Máx. 200 = 100 % + 100 % × 1. Ej.: 100 % + 100 % con 50 % de Efficiency = 100 (amarillo). Sin ningún día con GPS → × 1, y lo dice. Pulsa un chofer para ver la cuenta.")}</span>
      </div>
      <p className="hint">
        {t(`Stops = delivered orders (customer + transfers). Miles = route miles × 2. On-time only counts deliveries with a POD time. Idle = gaps over ${HUECO_MUERTO_MIN} min between pickup/POD stamps (estimate). Arrows compare with the previous period of the same length. Late marks = the driver's own tap came more than ${MINUTOS_DE_MARCA_TARDIA} min after the truck/phone GPS shows them leaving the stop (from Driver reports${marcas.recortado ? ", last 31 days of the range" : ""}).`,
           `Paradas = órdenes entregadas (clientes + traslados). Millas = millas de ruta × 2. A tiempo solo cuenta entregas con hora de POD. Tiempo muerto = huecos de más de ${HUECO_MUERTO_MIN} min entre marcas de recogida/POD (estimado). Las flechas comparan con el periodo anterior de la misma duración. Marcas tardías = el toque del propio chofer llegó más de ${MINUTOS_DE_MARCA_TARDIA} min después de que el GPS del camión o del teléfono lo ve salir de la parada (de Reportes de choferes${marcas.recortado ? ", últimos 31 días del rango" : ""}).`)}
      </p>
      </>)}

      {elChofer && (
        <TarjetaDelChofer k={elChofer} d={desgloses.get(elChofer.chofer)} gpsListo={gpsListo} es={es} t={t} ordenes={deliveries} marcas={marcasDeOrden} onOrden={setOrden} onCerrar={() => setAbierto(null)} />
      )}
      {orden && <OrderModal me={me} existing={orden} startEditing={false} onClose={() => setOrden(null)} />}
    </div>
  );
}

/** Una celda de «Uso de la app» o «Precisión»: el % con n/N, y el desglose en el `title`. Cifras de `desgloseDelChofer`. */
function CeldaDeUso({ d, cual, t, cargando, sinGps = false }: { d: DesgloseDelChofer | undefined; cual: "uso" | "precision"; t: (en: string, es: string) => string; cargando: boolean; sinGps?: boolean }) {
  if (cargando) return <span className="hint" style={{ margin: 0 }}>…</span>;
  if (!d || !d.asignadas) return <span title={t("No assigned orders picked up or delivered", "Sin órdenes asignadas recogidas o entregadas")}>—</span>;
  if (sinGps && cual === "precision") return <span title={t("Couldn't read the GPS.", "No se pudo leer el GPS.")}>—</span>;
  const n = cual === "uso" ? d.marcadasPorEl : d.enTiempoReal;
  const base = cual === "uso" ? d.asignadas : d.marcadasPorEl;
  const p = cual === "uso" ? d.usoPct : d.precisionPct;
  const color = colorDePct(p);
  const titulo = cual === "uso"
    ? t(`${d.marcadasPorEl} of ${d.asignadas} assigned orders marked by the driver himself · ${d.porOtro} by someone else · ${d.sinDato} unknown`,
        `${d.marcadasPorEl} de ${d.asignadas} órdenes asignadas marcadas por el propio chofer · ${d.porOtro} por otra persona · ${d.sinDato} sin dato`)
    : t(`${d.enTiempoReal} of the ${d.marcadasPorEl} he marked were in real time · far (>${METROS_EN_TIEMPO_REAL} m) ${d.lejos} · late ${d.tarde} · can't verify ${d.sinVerificar}`,
        `${d.enTiempoReal} de las ${d.marcadasPorEl} que marcó fueron en tiempo real · lejos (>${METROS_EN_TIEMPO_REAL} m) ${d.lejos} · tarde ${d.tarde} · sin verificar ${d.sinVerificar}`);
  return (
    <span title={titulo} data-uso-app={cual} data-color={color ?? undefined} style={{ fontWeight: 600, color: color ? CSS_DE_COLOR[color] : undefined }}>
      {p == null ? "—" : `${p}%`} <span className="hint" style={{ margin: 0, fontWeight: 400 }}>{n}/{base}</span>
    </span>
  );
}

function TarjetaDelChofer({ k, d: des, gpsListo, es, t, ordenes, marcas, onOrden, onCerrar }: {
  k: KpiDeChofer; d: DesgloseDelChofer | undefined; gpsListo: boolean; es: boolean; t: (en: string, es: string) => string; ordenes: readonly Delivery[]; marcas: ReadonlyMap<string, MarcaContraGps[]>;
  onOrden: (d: Delivery) => void; onCerrar: () => void;
}) {
  const [dia, setDia] = useState<string | null>(null);
  const paradasDelDia = dia
    ? ordenes.filter((d) => d.assigned_driver === k.chofer && (d.delivery_date || d.input_date || d.created_at.slice(0, 10)) === dia && (d.stage === "delivered" || d.stage === "rejected"))
        .sort((a, b) => (a.pod_delivered_at ?? "~").localeCompare(b.pod_delivered_at ?? "~"))
    : [];
  const columnas: ColumnaEstandar<DiaDeChofer>[] = [
    { key: "fecha", en: "Day", es: "Día", fija: true, ancho: 130, valor: (d) => d.fecha, celda: (d) => <>{fechaCorta(d.fecha, es)}{d.libre ? <span title={t("Approved day off (Time Tracker)", "Día libre aprobado (Time Tracker)")}> 🌴</span> : null}</> },
    { key: "paradas", en: "Stops", es: "Paradas", numerico: true, ancho: 80, valor: (d) => d.paradas },
    { key: "entregas", en: "Delivered", es: "Entregadas", numerico: true, ancho: 100, valor: (d) => d.entregas },
    { key: "pallets", en: "Pallets", es: "Pallets", numerico: true, ancho: 80, valor: (d) => d.pallets },
    { key: "millas", en: "Miles", es: "Millas", numerico: true, ancho: 80, valor: (d) => d.millas },
    { key: "atiempo", en: "On-time", es: "A tiempo", numerico: true, ancho: 90, valor: (d) => (d.baseATiempo ? d.aTiempo / d.baseATiempo : null),
      celda: (d) => (d.baseATiempo ? `${d.aTiempo}/${d.baseATiempo}` : "—") },
    { key: "horario", en: "First → last", es: "Primera → última", ancho: 150, valor: (d) => d.primera, celda: (d) => (d.primera ? `${horaCorta(d.primera, es)} → ${horaCorta(d.ultima, es)}` : "—") },
    { key: "minParada", en: "Min / stop", es: "Min / parada", numerico: true, ancho: 100, valor: (d) => d.minutosPorParada, celda: (d) => n(d.minutosPorParada) },
    { key: "eficiencia", en: "Efficiency", es: "Efficiency", numerico: true, ancho: 100, valor: (d) => d.eficiencia,
      celda: (d) => (d.eficiencia == null ? "—" : <span data-eficiencia-dia={d.eficiencia}
        title={`${d.esperadosMin} min ${es ? "esperados" : "expected"}${d.manejoEstimado ? (es ? ` (${d.manejoEstimado} con manejo estimado)` : ` (${d.manejoEstimado} with estimated drive)`) : ""} / ${d.realesMin} min ${es ? "reales" : "actual"} · GPS ${d.fuenteReal === "camion" ? (es ? "camión" : "truck") : (es ? "teléfono" : "phone")}${d.finPorTurno ? (es ? ", fin = turno" : ", end = clock-out") : ""}`}>{pctDeEficiencia(d.eficiencia)}%{d.manejoEstimado ? "*" : ""}</span>) },
    { key: "muerto", en: "Idle", es: "Muerto", numerico: true, ancho: 80, valor: (d) => d.muertoMin, celda: (d) => (d.muertoMin ? `${d.muertoMin}m` : "—") },
    { key: "pod", en: "Photo/sign. (POD)", es: "Foto/firma (POD)", numerico: true, ancho: 120, valor: (d) => d.podCompletas, celda: (d) => (d.paradas ? `${d.podCompletas}/${d.paradas}` : "—") },
    { key: "fallidas", en: "Failed", es: "Fallidas", numerico: true, ancho: 80, valor: (d) => d.fallidas, celda: (d) => d.fallidas || "—" },
    { key: "incidentes", en: "Incid.", es: "Incid.", numerico: true, ancho: 70, valor: (d) => d.incidentes, celda: (d) => d.incidentes || "—" },
  ];
  const cifra = (rotulo: string, valor: string) => (
    <div className="card" style={{ padding: 8, margin: 0 }}><div className="hint" style={{ margin: 0 }}>{rotulo}</div><b>{valor}</b></div>
  );
  return (
    <div className="overlay" data-tarjeta-chofer={k.chofer} onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 980, width: "100%" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <h3 style={{ margin: 0, flex: 1 }}>🚚 {k.chofer}</h3>
          <button type="button" className="btn btn-sm" onClick={onCerrar} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 6, marginBottom: 12 }} data-cifras-chofer>
          {cifra(t("Days worked", "Días trabajados"), k.diasLibres ? `${k.dias} (+${k.diasLibres} 🌴)` : String(k.dias))}
          {cifra(t("Delivered", "Entregadas"), String(k.entregas))}
          {cifra(t("Miles", "Millas"), String(k.millas))}
          {cifra(t("On-time", "A tiempo"), n(k.aTiempoPct, "%"))}
          {cifra(t("Stops / day", "Paradas / día"), n(k.paradasPorDia))}
          {cifra(t("Min / stop", "Min / parada"), n(k.minutosPorParada))}
          {cifra(t("Proof photo/signature", "Prueba: foto/firma"), n(k.podPct, "%"))}
          {cifra(t("Incidents", "Incidentes"), k.incidentes ? `${k.incidentes} · ${fmtMoney(k.costoIncidentes)}` : "0")}
        </div>
        <ComoSeCalcula d={des} k={k} gpsListo={gpsListo} t={t} />
        <TablaEstandar id="kpi-choferes-dias" columnas={columnas} filas={k.detalle} claveDe={(d) => d.fecha}
          onFila={(d) => setDia(d.fecha === dia ? null : d.fecha)} ordenInicial={{ clave: "fecha", direccion: "desc" }}
          claseDeFila={(d) => (d.fecha === dia ? "fila-marcada" : undefined)} />
        {dia && (
          <div data-paradas-del-dia style={{ marginTop: 10 }}>
            <div className="section-label">{fechaCorta(dia, es)} · {t("stops", "paradas")}</div>
            {paradasDelDia.length === 0 && <div className="hint">{t("No stops this day.", "Sin paradas este día.")}</div>}
            {paradasDelDia.map((d) => (
              <button key={d.id} type="button" className="btn btn-ghost btn-sm" style={{ display: "flex", flexWrap: "wrap", width: "100%", justifyContent: "space-between", gap: 8, textAlign: "left" }}
                onClick={() => onOrden(d)}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>#{d.order_no} · {d.delivery_name ?? "—"}{d.stage === "rejected" ? ` · ${t("rejected", "rechazada")}` : ""}</span>
                <span className="hint" style={{ margin: 0, whiteSpace: "nowrap" }}>
                  <MarcaJuntoAlToque m={marcas.get(d.id)?.find((x) => x.tipo === "D")} es={es} t={t} />
                  {horaCorta(d.pod_delivered_at, es)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


/** La cuenta de cada cifra del puntaje, en palabras y con los números del chofer (junta del 16-dic: «how did they calculate this?»). */
function ComoSeCalcula({ d, k, gpsListo, t }: { d: DesgloseDelChofer | undefined; k: KpiDeChofer; gpsListo: boolean; t: (en: string, es: string) => string }) {
  if (!d) return null;
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
  const fila = (clave: string, rotulo: string, cuenta: ReactNode, explica: string) => (
    <div data-como={clave} style={{ display: "grid", gridTemplateColumns: "minmax(110px, 160px) 1fr", gap: 8, padding: "4px 0", borderTop: "1px solid var(--line)" }}>
      <b>{rotulo}</b>
      <div><div>{cuenta}</div><div className="hint" style={{ margin: 0 }}>{explica}</div></div>
    </div>
  );
  return (
    <div className="card" data-como-se-calcula style={{ padding: 10, margin: "0 0 12px" }}>
      <div className="section-label" style={{ marginTop: 0 }}>{t("How the score is calculated", "Cómo se calcula el puntaje")}</div>
      {fila("uso", t("App use", "Uso de la app"),
        <>{d.marcadasPorEl} ÷ {d.asignadas} = <b>{pct(d.usoPct)}</b></>,
        t(`Orders he marked himself (pickup or delivery) ÷ orders assigned to him. Not by him: ${d.porOtro} marked by someone else, ${d.sinDato} with no data.${d.enDiaLibre ? ` ${d.enDiaLibre} order(s) on approved days off left out.` : ""}`,
          `Órdenes que marcó él mismo (recogida o entrega) ÷ órdenes que tenía asignadas. No suyas: ${d.porOtro} las marcó otra persona, ${d.sinDato} sin dato.${d.enDiaLibre ? ` ${d.enDiaLibre} orden(es) de días libres aprobados no cuentan.` : ""}`))}
      {fila("precision", t("Accuracy", "Precisión"),
        gpsListo ? <>{d.enTiempoReal} ÷ {d.marcadasPorEl} = <b>{pct(d.precisionPct)}</b></> : <span className="hint" style={{ margin: 0 }}>…</span>,
        t(`Orders marked in real time ÷ orders he marked himself (the ${d.marcadasPorEl} above). Real time = tapped within ${METROS_EN_TIEMPO_REAL} m of the stop and ≤ ${MINUTOS_EN_TIEMPO_REAL} min after GPS. Not real time: ${d.lejos} far, ${d.tarde} late, ${d.sinVerificar} can't verify.`,
          `Órdenes marcadas en tiempo real ÷ órdenes que marcó él (las ${d.marcadasPorEl} de arriba). Tiempo real = tocó a ≤ ${METROS_EN_TIEMPO_REAL} m de la parada y ≤ ${MINUTOS_EN_TIEMPO_REAL} min de lo que dice el GPS. No en tiempo real: ${d.lejos} lejos, ${d.tarde} tarde, ${d.sinVerificar} sin verificar.`))}
      {fila("eficiencia", "Efficiency",
        d.eficiencia == null ? <>{t("no GPS day", "ningún día con GPS")} → × 1</> : <>{d.esperadosMin} {t("expected min", "min esperados")} ÷ {d.realesMin} {t("actual min", "min reales")} = <b>{d.eficienciaPct}%</b>{d.esperadosMin > d.realesMin ? t(" (faster than expected: max 100%)", " (más rápido de lo esperado: máx. 100 %)") : ""}</>,
        t(`Expected = planned drive + pallets × ${MIN_POR_PALLET_CLIENTE} (customer) or × ${MIN_POR_PALLET_INTERTIENDA} (inter-store) + ${MIN_POR_PARADA} per stop. Actual = truck/phone GPS. Days with GPS: ${d.diasConEficiencia} of ${d.diasConParadas} days with stops.`,
          `Esperados = manejo planeado + pallets × ${MIN_POR_PALLET_CLIENTE} (cliente) o × ${MIN_POR_PALLET_INTERTIENDA} (intertienda) + ${MIN_POR_PARADA} por parada. Reales = GPS del camión o teléfono. Días con GPS: ${d.diasConEficiencia} de ${d.diasConParadas} días con paradas.`))}
      {fila("puntaje", t("Score", "Puntaje"),
        !gpsListo ? <span className="hint" style={{ margin: 0 }}>…</span> : d.cuenta ? <span data-cuenta-puntaje>{d.cuenta.replace(/ = (\d+)$/, "")} = <b style={{ border: `2px solid ${d.nivel?.color}`, borderRadius: 6, padding: "0 6px" }}>{d.nivel?.icono} {d.puntaje}</b> {d.nivel ? t(d.nivel.en, d.nivel.es) : ""}</span> : "—",
        t(`(App use + Accuracy) × Efficiency. Max ${PUNTAJE_MAXIMO}.${d.sinEficiencia ? " No Efficiency data, so × 1." : ""}`, `(Uso + Precisión) × Efficiency. Máx. ${PUNTAJE_MAXIMO}.${d.sinEficiencia ? " Sin dato de Efficiency, así que × 1." : ""}`))}
      {fila("dias", t("Days worked", "Días trabajados"), <>{k.dias}{k.diasLibres ? <> · {k.diasLibres} 🌴 {t("off", "libres")}</> : null}</>,
        t("Days with a delivered stop or a clock-in. Approved vacation/sick days (Time Tracker → Time off) don't count against him.", "Días con una parada entregada o un turno fichado. Los días de vacaciones / enfermedad aprobados (Time Tracker → Ausencias) no cuentan en su contra."))}
    </div>
  );
}
