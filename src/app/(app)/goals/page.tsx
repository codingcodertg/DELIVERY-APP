"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { canOpenTab, roleHome } from "@/lib/constants";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { createClient } from "@/lib/supabase/client";
import { kpisDeChoferes } from "@/lib/kpi-de-choferes";
import { diaEnTexas } from "@/lib/almacen-ops/fecha-del-dano";
import { useMarcasContraGps } from "@/lib/useMarcasContraGps";
import { marcasDelDia } from "@/lib/marca-contra-gps";
import { shiftDateISO, todayISO } from "@/lib/utils";
import {
  METRICAS, areaDelRol, cifrasDeChofer, conteoDeLogros, domingoDeLaSemana, poneMetas, resumenDeMetrica, sabadoDe, semanasHasta, seriesDeAlmacen, veElEquipo,
  type Area, type EventoDeAlmacen, type IdMetrica, type OrdenDeAlmacen, type Resumen,
} from "@/lib/kpi-metas";
import { seriesDeDemo } from "@/lib/kpi-metas-demo";
import { estaDadoDeBaja } from "@/lib/baja";
import { celdaSegura } from "@/lib/celda-segura";

/**
 * 🎯 Mis metas (rama kpi-metas). El dueño: que cada quien compita contra sí mismo. Cada persona ve SOLO su tarjeta (esta
 * semana contra su meta, su mejor semana y su racha); admin, logística y gerente ven además la tabla del equipo, que es el
 * informe semanal (imprimir / CSV). Reglas y fuentes: `lib/kpi-metas.ts`.
 */
const LOCAL = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
type Series = Map<IdMetrica, Map<string, number | null>>;
interface Persona { id: string; nombre: string; area: Area; tienda: string | null }
interface Fila extends Persona { rs: Resumen[]; logradas: number; conMeta: number; racha: number }

const fechaCorta = (dia: string, es: boolean) => new Date(dia + "T12:00:00").toLocaleDateString(es ? "es-MX" : "en-US", { month: "short", day: "numeric" });
const conUnidad = (v: number | null, u: string) => (v == null ? "—" : u === "%" ? `${v}%` : u ? `${v} ${u}` : String(v));

export default function MetasPage() {
  const { me, users, deliveries, shifts, incidents, settings, ensureDeliveriesSince } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const hoy = todayISO();
  const semanas = useMemo(() => semanasHasta(hoy), [hoy]);
  const [semana, setSemana] = useState(semanas[semanas.length - 1]);
  const equipo = veElEquipo(me?.role);
  const miArea = areaDelRol(me?.role);
  const [areaEquipo, setAreaEquipo] = useState<Area>("driver");
  const [abierta, setAbierta] = useState<string | null>(null);

  useEffect(() => { void ensureDeliveriesSince(semanas[0]); }, [semanas, ensureDeliveriesSince]);

  // ---- Choferes: `kpisDeChoferes` una vez por semana (las mismas reglas de «KPIs de choferes», D-1248).
  const nombrePorId = useMemo(() => { const m = new Map(users.map((u) => [u.id, u.full_name])); return (id: string) => m.get(id); }, [users]);
  const seriesCh = useMemo(() => {
    const out = new Map<string, Series>();
    if (LOCAL) return out;
    for (const s of semanas) {
      for (const k of kpisDeChoferes({ ordenes: deliveries, turnos: shifts, incidentes: incidents, nombrePorId, desde: s, hasta: sabadoDe(s), reglas: settings.order_type_rules, diaLocal: (ms) => diaEnTexas(new Date(ms)) })) {
        const ser = out.get(k.chofer) ?? new Map();
        for (const [id, v] of Object.entries(cifrasDeChofer(k)) as [IdMetrica, number | null][]) { const m = ser.get(id) ?? new Map(); m.set(s, v); ser.set(id, m); }
        out.set(k.chofer, ser);
      }
    }
    return out;
  }, [semanas, deliveries, shifts, incidents, nombrePorId, settings.order_type_rules]);

  // Marcas tardías contra el GPS (junta del 4 dic): solo gerencia la puede leer, y solo 31 días.
  const marcas = useMarcasContraGps(shiftDateISO(hoy, -30), hoy, { activo: equipo && !LOCAL });
  const tardiasPorChofer = useMemo(() => {
    const acc = new Map<string, Map<string, { c: number; t: number }>>();
    for (const inf of marcas.informes) {
      const s = domingoDeLaSemana(inf.fecha);
      const m = acc.get(inf.chofer) ?? new Map();
      const a = m.get(s) ?? { c: 0, t: 0 };
      for (const x of marcasDelDia(inf)) { a.c++; if (x.tardia) a.t++; }
      m.set(s, a); acc.set(inf.chofer, m);
    }
    const out = new Map<string, Map<string, number | null>>();
    for (const [ch, m] of acc) out.set(ch, new Map([...m].map(([s, a]) => [s, a.c ? Math.round((a.t / a.c) * 100) : null])));
    return out;
  }, [marcas.informes]);

  // ---- Almacén: los eventos llegan del servidor (cada quien solo los suyos, salvo gerencia).
  const quiereAlmacen = equipo || miArea === "warehouse";
  const [almacen, setAlmacen] = useState<{ estado: "cargando" | "listo" | "error"; eventos: EventoDeAlmacen[]; ordenes: OrdenDeAlmacen[] }>({ estado: "cargando", eventos: [], ordenes: [] });
  useEffect(() => {
    if (!quiereAlmacen || LOCAL) return;
    let vivo = true;
    fetch(`/api/kpi-metas/almacen?from=${semanas[0]}`).then(async (r) => {
      const j = (await r.json().catch(() => null)) as { ok?: boolean; eventos?: EventoDeAlmacen[]; ordenes?: OrdenDeAlmacen[] } | null;
      if (vivo) setAlmacen(r.ok && j?.ok ? { estado: "listo", eventos: j.eventos ?? [], ordenes: j.ordenes ?? [] } : { estado: "error", eventos: [], ordenes: [] });
    }).catch(() => { if (vivo) setAlmacen({ estado: "error", eventos: [], ordenes: [] }); });
    return () => { vivo = false; };
  }, [quiereAlmacen, semanas]);
  const seriesAl = useMemo(() => seriesDeAlmacen(almacen.eventos, almacen.ordenes, diaEnTexas), [almacen]);

  // ---- Metas a mano del admin (migración 378). Sin la tabla, no se ofrece.
  const [aMano, setAMano] = useState<Map<string, number>>(new Map());
  const [hayTabla, setHayTabla] = useState(LOCAL);
  useEffect(() => {
    if (LOCAL || !me) return;
    void createClient().from("kpi_goal_overrides").select("person_id, metric, goal").then(({ data, error }) => {
      if (error) { setHayTabla(false); return; }
      setHayTabla(true);
      setAMano(new Map((data ?? []).map((r: { person_id: string; metric: string; goal: number }) => [`${r.person_id}:${r.metric}`, Number(r.goal)])));
    });
  }, [me]);
  const guardaMeta = async (persona: string, metrica: IdMetrica, valor: number | null) => {
    const clave = `${persona}:${metrica}`;
    if (!LOCAL) {
      const sb = createClient();
      const { error } = valor == null
        ? await sb.from("kpi_goal_overrides").delete().eq("person_id", persona).eq("metric", metrica)
        : await sb.from("kpi_goal_overrides").upsert({ person_id: persona, metric: metrica, goal: valor, set_at: new Date().toISOString() });
      if (error) return false;
    }
    setAMano((prev) => { const n = new Map(prev); if (valor == null) n.delete(clave); else n.set(clave, valor); return n; });
    return true;
  };

  // ---- Personas y resúmenes.
  // El gerente ve a la gente de SUS tiendas (como el Panel); admin y logística, a todos. Los de baja no salen.
  const tiendasMias = useMemo(() => {
    if (!me || me.role !== "manager") return null;
    const t = [me.store ?? "", ...(me.visible_stores ?? [])].map((s) => s.trim()).filter(Boolean);
    return t.length ? new Set(t) : null;
  }, [me]);
  const personas = useMemo<Persona[]>(() => users
    .filter((u) => (u.role === "driver" || u.role === "warehouse") && !estaDadoDeBaja(u.left_at) && (!tiendasMias || tiendasMias.has((u.store ?? "").trim())))
    .map((u) => ({ id: u.id, nombre: u.full_name, area: u.role === "driver" ? "driver" as const : "warehouse" as const, tienda: u.store ?? null })), [users, tiendasMias]);

  const seriesDe = (p: Persona): Series => {
    if (LOCAL) return seriesDeDemo(p.id, p.area, semanas, hoy);
    if (p.area === "warehouse") return seriesAl.get(p.id) ?? new Map();
    const s = new Map(seriesCh.get(p.nombre) ?? new Map());
    const tard = tardiasPorChofer.get(p.nombre);
    if (tard) s.set("ch_marcas_tarde", tard);
    return s;
  };
  const resumenesDe = (p: Persona, conEquipo: boolean): Resumen[] => {
    const ser = seriesDe(p);
    return METRICAS.filter((m) => m.area === p.area && (conEquipo || !m.soloEquipo))
      .map((m) => resumenDeMetrica(m, ser.get(m.id) ?? new Map(), semana, hoy, aMano.get(`${p.id}:${m.id}`) ?? null));
  };
  const filas: Fila[] = equipo ? personas.filter((p) => p.area === areaEquipo).map((p) => {
    const rs = resumenesDe(p, true);
    const c = conteoDeLogros(rs);
    return { ...p, rs, logradas: c.logradas, conMeta: c.conMeta, racha: Math.max(0, ...rs.map((r) => r.racha)) };
  }) : [];

  if (!me) return null;
  if (!canOpenTab("goals", me)) {
    return <div className="page-head"><h2>{t("My goals", "Mis metas")}</h2><Link href={roleHome(me.role)} className="btn btn-primary">← {t("Back", "Volver")}</Link></div>;
  }
  const yo: Persona | null = miArea ? { id: me.id, nombre: me.full_name, area: miArea, tienda: me.store ?? null } : null;
  const i = semanas.indexOf(semana);
  const enCurso = semana === semanas[semanas.length - 1];
  const persona = abierta ? personas.find((p) => p.id === abierta) ?? null : null;
  const metricasDelArea = METRICAS.filter((m) => m.area === areaEquipo);

  const columnas: ColumnaEstandar<Fila>[] = [
    { key: "nombre", en: "Person", es: "Persona", fija: true, ancho: 170, valor: (f) => f.nombre, celda: (f) => <b>{f.nombre}</b> },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 100, valor: (f) => f.tienda },
    { key: "logros", en: "Goals hit", es: "Metas logradas", numerico: true, ancho: 120, valor: (f) => (f.conMeta ? f.logradas / f.conMeta : null),
      celda: (f) => (f.conMeta ? `${f.logradas} / ${f.conMeta}` : t("building", "armando base")) },
    { key: "racha", en: "Best streak", es: "Mejor racha", numerico: true, ancho: 110, valor: (f) => f.racha, celda: (f) => (f.racha ? `🔥 ${f.racha}` : "—") },
    ...metricasDelArea.map((m): ColumnaEstandar<Fila> => ({
      key: m.id, en: m.en, es: m.es, numerico: true, ancho: 130,
      valor: (f) => f.rs.find((r) => r.metrica.id === m.id)?.actual ?? null,
      celda: (f) => { const r = f.rs.find((x) => x.metrica.id === m.id); return r ? <CeldaDeMeta r={r} /> : "—"; },
    })),
  ];

  const csv = () => {
    const cab = ["Person", "Store", "Goals hit", "Best streak", ...metricasDelArea.flatMap((m) => [m.en, `${m.en} goal`])];
    const lineas = filas.map((f) => [f.nombre, f.tienda ?? "", f.conMeta ? `${f.logradas}/${f.conMeta}` : "", f.racha, ...metricasDelArea.flatMap((m) => { const r = f.rs.find((x) => x.metrica.id === m.id); return [r?.actual ?? "", r?.meta ?? ""]; })]);
    const texto = [cab, ...lineas].map((l) => l.map((c) => `"${String(celdaSegura(c)).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: "text/csv" }));
    a.download = `kpi-${areaEquipo}-${semana}.csv`;
    a.click();
  };

  return (
    <div className="metas-pagina" data-metas>
      <div className="page-head metas-cabeza">
        <h2 style={{ margin: 0 }}>🎯 {t("My goals", "Mis metas")}</h2>
        <div className="metas-semana" data-semana={semana}>
          <button type="button" className="btn btn-sm" disabled={i <= 4} onClick={() => setSemana(semanas[i - 1])} aria-label={t("Previous week", "Semana anterior")}>‹</button>
          <span>{fechaCorta(semana, es)} – {fechaCorta(sabadoDe(semana), es)}{enCurso ? ` · ${t("this week", "esta semana")}` : ""}</span>
          <button type="button" className="btn btn-sm" disabled={enCurso} onClick={() => setSemana(semanas[i + 1])} aria-label={t("Next week", "Semana siguiente")}>›</button>
        </div>
      </div>
      <p className="hint metas-no-imprimir">{t("You vs. you: each goal is your own average of your last 4 weeks, 10% better. No comparing with anyone else.", "Tú contra ti: cada meta es tu propio promedio de tus últimas 4 semanas, 10 % mejor. Sin comparar con nadie.")}</p>

      {quiereAlmacen && almacen.estado === "error" && (
        <div className="hint" role="alert">{t("Warehouse numbers could not be loaded right now. Try again in a moment.", "No se pudieron cargar las cifras de almacén. Inténtalo en un momento.")}</div>
      )}
      {yo && <TarjetaDeMetas persona={yo} rs={resumenesDe(yo, false)} es={es} t={t} cargando={yo.area === "warehouse" && !LOCAL && almacen.estado === "cargando"} />}

      {equipo && (
        <section data-metas-equipo style={{ marginTop: 12 }}>
          <div className="section-label">{t("Team · weekly KPI report", "Equipo · informe semanal de KPI")}</div>
          <TablaEstandar id="kpi-metas-equipo" columnas={columnas} filas={filas} claveDe={(f) => f.id} onFila={(f) => setAbierta(f.id)}
            ordenInicial={{ clave: "nombre", direccion: "asc" }}
            vacio={t("No one in this area yet.", "Aún no hay nadie en esta área.")}
            barra={<>
              <div className="metas-area">
                <button type="button" className={"btn btn-sm" + (areaEquipo === "driver" ? " btn-primary" : "")} onClick={() => setAreaEquipo("driver")}>🚚 {t("Drivers", "Choferes")}</button>
                <button type="button" className={"btn btn-sm" + (areaEquipo === "warehouse" ? " btn-primary" : "")} onClick={() => setAreaEquipo("warehouse")}>🏭 {t("Warehouse", "Almacén")}</button>
              </div>
              <button type="button" className="btn btn-sm metas-no-imprimir" onClick={() => window.print()}>🖨 {t("Print", "Imprimir")}</button>
              <button type="button" className="btn btn-sm metas-no-imprimir" onClick={csv}>⬇ CSV</button>
            </>} />
          <details className="hint metas-no-imprimir" style={{ marginTop: 6 }}>
            <summary>{t("What each number measures", "Qué mide cada cifra")}</summary>
            <ul style={{ margin: "4px 0 0 16px", padding: 0 }}>
              {METRICAS.map((m) => <li key={m.id}><b>{es ? m.es : m.en}</b>: {es ? m.fuenteEs : m.fuenteEn}</li>)}
            </ul>
          </details>
        </section>
      )}

      {persona && (
        <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) setAbierta(null); }}>
          <div className="modal metas-modal" role="dialog" aria-modal="true">
            <TarjetaDeMetas persona={persona} rs={resumenesDe(persona, true)} es={es} t={t} onCerrar={() => setAbierta(null)}
              onMeta={poneMetas(me.role) && hayTabla ? (m, v) => guardaMeta(persona.id, m, v) : undefined} />
          </div>
        </div>
      )}
    </div>
  );
}

function CeldaDeMeta({ r }: { r: Resumen }) {
  const u = r.metrica.unidad;
  return (
    <span className={r.logrado ? "metas-celda metas-ok" : "metas-celda"}>
      {conUnidad(r.actual, u === "%" ? "%" : "")}{r.meta != null && <span className="metas-celda-meta"> / {conUnidad(r.meta, u === "%" ? "%" : "")}</span>}{r.logrado ? " ✓" : ""}
    </span>
  );
}

function TarjetaDeMetas({ persona, rs, es, t, cargando, onCerrar, onMeta }: {
  persona: Persona; rs: Resumen[]; es: boolean; t: (en: string, es: string) => string; cargando?: boolean;
  onCerrar?: () => void; onMeta?: (m: IdMetrica, v: number | null) => Promise<boolean>;
}) {
  const { logradas, conMeta } = conteoDeLogros(rs);
  const [editando, setEditando] = useState<IdMetrica | null>(null);
  const [texto, setTexto] = useState("");
  return (
    <section className="card metas-tarjeta" data-tarjeta-metas={persona.id}>
      <div className="metas-tarjeta-cabeza">
        <h3 style={{ margin: 0, flex: 1 }}>{persona.area === "driver" ? "🚚" : "🏭"} {persona.nombre}</h3>
        <span className="metas-logros">{!conMeta ? t("Building your baseline", "Armando tu base")
          : rs.some((r) => r.cerrada) ? t(`${logradas} of ${conMeta} goals`, `${logradas} de ${conMeta} metas`)
          : logradas ? t(`✓ ${logradas} goals hit so far`, `✓ ${logradas} metas logradas hasta hoy`) : t("Week in progress", "Semana en curso")}</span>
        <button type="button" className="btn btn-sm metas-no-imprimir" onClick={() => window.print()} aria-label={t("Print", "Imprimir")}>🖨</button>
        {onCerrar && <button type="button" className="btn btn-sm metas-no-imprimir" onClick={onCerrar} aria-label={t("Close", "Cerrar")}>✕</button>}
      </div>
      {cargando && <div className="hint">{t("Loading…", "Cargando…")}</div>}
      <div className="metas-rejilla">
        {rs.map((r) => {
          const m = r.metrica, u = m.unidad;
          const record = r.actual != null && r.mejor != null && (m.mejorSiSube ? r.actual > r.mejor : r.actual < r.mejor);
          return (
            <div key={m.id} className={"metas-cifra" + (r.logrado ? " metas-ok" : "")} data-metrica={m.id}>
              <div className="metas-cifra-nombre">{es ? m.es : m.en}</div>
              <div className="metas-cifra-valor">{conUnidad(r.actual, u)}{r.logrado ? " ✓" : ""}</div>
              {r.avance != null && <div className="metas-barra"><div style={{ width: `${Math.round(r.avance * 100)}%` }} /></div>}
              <div className="metas-cifra-pie">
                {m.sinMeta ? t("Info only", "Solo dato")
                  : r.meta != null ? <>{t("Goal", "Meta")} {conUnidad(r.meta, u)}{r.metaAMano ? " ✎" : ""}{m.volumen && !r.cerrada && r.actual != null && r.logrado == null ? ` · ${t("so far", "hasta hoy")}` : ""}</>
                  : t("Building your baseline", "Armando tu base")}
              </div>
              <div className="metas-cifra-pie">
                {record ? <b>⭐ {t("Best week yet!", "¡Tu mejor semana!")}</b> : r.mejor != null ? <>{t("Best", "Mejor")}: {conUnidad(r.mejor, u)} · {fechaCorta(r.mejorSemana!, es)}</> : null}
                {r.racha >= 1 && <> · 🔥 {r.racha} {r.racha === 1 ? t("week", "semana") : t("weeks", "semanas")}</>}
              </div>
              {onMeta && !m.sinMeta && (editando === m.id ? (
                <form className="metas-editar" onSubmit={async (e) => { e.preventDefault(); const v = texto.trim() === "" ? null : Number(texto); if (v != null && (!Number.isFinite(v) || v < 0)) return; if (await onMeta(m.id, v)) setEditando(null); }}>
                  <input className="input" inputMode="decimal" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={t("auto", "auto")} aria-label={t("Goal", "Meta")} autoFocus />
                  <button type="submit" className="btn btn-sm btn-primary">{t("Save", "Guardar")}</button>
                </form>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm metas-no-imprimir" onClick={() => { setEditando(m.id); setTexto(r.metaAMano && r.meta != null ? String(r.meta) : ""); }}>✎ {t("Set goal", "Poner meta")}</button>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
