"use client";

// ============================================================
// Warehouse · Llegadas (D-1125). La lógica pura vive en `@/lib/almacen-llegadas`; aquí, los datos y la pantalla.
// Sigue al Gestor de Rutas en vivo: chofer, orden y recogida de las órdenes (`deliveries`, realtime); las horas, las que el
// Gestor apuntó o, si no, estimadas en línea recta (`almacen-llegadas-estimadas`). Lo que hace almacén (Listo, Recibir,
// quitar, asignar) se ve al momento.
// ============================================================

import { numeroDeLaOrden } from "@/lib/numero-de-la-orden";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { orderLabel, todayISO } from "@/lib/utils";
import { orderTypeRule } from "@/lib/required";
import { idsRecibidasPorAlmacen, puedeRecibir, recibirOrden } from "@/lib/recibir";
import { subirFotosDeEntrega, type AlmacenDeFotos } from "@/lib/fotos-en-storage";
import { OrderModal } from "@/components/OrderModalLazy";
import { PARADAS_DEMO } from "@/lib/almacen-llegadas-demo";
import {
  choferesDeLaTienda, hhmm, minutosDeHoy, ordenaChoferes, pasadaMasCercana, picoDeCarga, type ParadaDeAlmacen,
} from "@/lib/almacen-llegadas";
import type { Delivery } from "@/lib/types";
import { firmaDeLasRutas, horasDelChofer, paradasEstimadasDelChofer } from "@/lib/almacen-llegadas-estimadas";
import { DAY_START_MIN } from "@/lib/usa-medida-de-rutas";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const CAPACIDAD = 10;
const HECHAS = ["ready", "picked_up", "delivered"];
const RAZONES_QUITAR = [["Not ready", "No está lista"], ["Customer canceled", "Cliente canceló"], ["Doesn't fit", "No cabe"], ["Other", "Otro"], ["No reason", "Sin razón"]] as const;
/** eta de una parada sin hora (ni el Gestor ni un plan publicado la tienen). */
const SIN_HORA = -1;
/** En el demo las órdenes viven en el día real; corre ese día lo mismo que la fecha elegida se aleja del día del demo. */
const demoDia = (f: string) => { const d = new Date(todayISO() + "T12:00:00"); d.setDate(d.getDate() + Math.round((Date.parse(f) - Date.parse("2026-11-23")) / 864e5)); return d.toISOString().slice(0, 10); };
const L = (m: number) => ((m - 450) / 600) * 100 + "%";
const ciudad = (dir?: string | null) => (dir ?? "").split(",").map((x) => x.trim()).filter(Boolean)[1] ?? "";

const leeComoDataUrl = (f: File) => new Promise<string>((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => mal(r.error); r.readAsDataURL(f); });


// Ayuda 3287d06d (el dueño): las tarjetas enseñaban «FY538 #2165 · Inv 173046», con el ID grande. Manda la jerarquía de
// `numeroDeLaOrden`: la factura, y si no el PO; si hay las dos, las dos. El ID solo cuando no hay ninguna.
function facturaYPo(d: Parameters<typeof numeroDeLaOrden>[0]): { inv: string; po: string } {
  const n = numeroDeLaOrden(d);
  return { inv: n.tipo === "factura" ? n.texto : "", po: n.po ? `PO ${n.po}` : "" };
}
/** Lo que se enseña en grande: la factura, si no el PO, si no el código. */
const nombreDeParada = (p: { inv: string; po?: string; code: string }) => p.inv || p.po || p.code;
/** Lo de al lado, en gris: el PO cuando también hay factura. */
const segundoNumero = (p: { inv: string; po?: string }) => (p.inv && p.po ? p.po : "");

export default function WarehouseArrivalsPage() {
  const { me, realRole, deliveries, settings, events, setStage, updateDelivery, addNote, notify } = useData();
  const { t } = usePrefs();
  const hora = (m: number) => (m === SIN_HORA ? t("no time", "sin hora") : hhmm(m));
  const esAdmin = realRole === "admin" || me?.role === "admin";
  // D-1126: el admin cambia de día con las flechas o el calendario; almacén siempre ve hoy.
  const hoy = DEMO ? "2026-11-23" : todayISO();
  const [fechaElegida, setFechaElegida] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [pasada, setPasada] = useState<number | null | undefined>(undefined);
  // Almacén (D-NEXT): ayer / hoy / mañana, para revisar en la noche la orden del día siguiente. Solo hoy se marca.
  const corre = (n: number) => { const d = new Date(hoy + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const ayer = corre(-1), manana = corre(1);
  const fecha = fechaElegida && (esAdmin || fechaElegida === ayer || fechaElegida === manana) ? fechaElegida : hoy;
  /** Almacén en un día que no es hoy: solo mirar (ayer ya pasó, mañana es para revisar). El admin sigue como antes. */
  const soloLectura = !esAdmin && fecha !== hoy;
  const eligeDia = (f: string | null) => { setFechaElegida(f); setSel(null); setPasada(undefined); };
  const mueveDia = (n: number) => { const d = new Date(fecha + "T12:00:00"); d.setDate(d.getDate() + n); setFechaElegida(d.toISOString().slice(0, 10)); setSel(null); setPasada(undefined); };
  const [tiendaElegida, setTiendaElegida] = useState<string>("");
  const suya = DEMO && me?.store && !me.store.startsWith("RDZ ") ? "RDZ " + me.store : (me?.store ?? "");
  const tienda = esAdmin ? (tiendaElegida || suya || "RDZ Pharr") : suya;

  // ---- La ruta del día. La verdad es la del Gestor de Rutas: chofer, orden y recogida en `deliveries` (assigned_driver,
  // route_seq, pickup_seq), que llegan en vivo por realtime (data-provider). Logística arma la ruta asignando y ordenando y
  // casi nunca pulsa «Publicar» (`route_plans`): por eso las paradas salen SIEMPRE de las órdenes vivas, en el orden que
  // las lee el Gestor (`listaDelChofer`), y el plan publicado ya no manda en el orden (era una foto vieja).
  // Las horas, por chofer: las que el Gestor midió y apuntó (`delivery_eta_plans`, solo las apunta para HOY) o, si no, las
  // del plan publicado; si a su ruta le falta alguna, la ruta entera ESTIMADA en línea recta (`almacen-llegadas-estimadas`),
  // sin Google. Ayuda 0256f2d1 (Carlos Fuentes) y el dueño, 2026-12-10: mañana salía «sin ruta publicada» con la ruta hecha.
  const [plan, setPlan] = useState<{ etas: Map<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Lo que define las rutas del día: al cambiar (reasignar, reordenar, recoger…) se vuelven a leer las horas apuntadas. */
  const firma = useMemo(() => firmaDeLasRutas(deliveries.filter((d) => d.delivery_date === fecha)), [deliveries, fecha]);
  const [recarga, setRecarga] = useState(0);
  useEffect(() => { if (DEMO) return; const i = setTimeout(() => setRecarga((n) => n + 1), 1500); return () => clearTimeout(i); }, [firma]);
  useEffect(() => { if (DEMO) return; const i = setInterval(() => setRecarga((n) => n + 1), 60000); return () => clearInterval(i); }, []);
  useEffect(() => { setPlan(null); setError(null); }, [fecha]);
  useEffect(() => {
    if (DEMO) return;
    let vivo = true;
    void (async () => {
      const db = createClient();
      const [{ data: et, error: e0 }, { data: p }] = await Promise.all([
        db.from("delivery_eta_plans").select("delivery_id, kind, eta").eq("plan_date", fecha).range(0, 4999),
        db.from("route_plans").select("id").eq("plan_date", fecha).eq("status", "published").order("version", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (!vivo) return;
      const etas = new Map<string, number>();
      for (const x of e0 ? [] : et ?? []) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(x.eta ?? ""));
        if (m && x.delivery_id) etas.set(`${x.kind === "P" ? "P" : "D"}:${x.delivery_id}`, Number(m[1]) * 60 + Number(m[2]));
      }
      if (!etas.size && p) {
        const { data: s } = await db.from("route_plan_stops").select("delivery_id, kind, eta").eq("plan_id", p.id);
        if (!vivo) return;
        for (const x of s ?? []) if (x.delivery_id && typeof x.eta === "number") etas.set(`${x.kind === "P" ? "P" : "D"}:${x.delivery_id}`, x.eta);
      }
      setPlan({ etas });
      setError(null);
    })().catch((e: unknown) => { if (vivo) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vivo = false; };
  }, [fecha, recarga]);

  // ---- En el demo, lo que se marca vive aquí (no hay base).
  const [demo, setDemo] = useState<{ dueno: Record<string, string | null>; etapa: Record<string, string> }>({ dueno: {}, etapa: {} });

  const porId = useMemo(() => new Map(deliveries.map((d) => [d.id, d])), [deliveries]);
  // En el demo no hay base: hoy enseña `PARADAS_DEMO`; `?sinplan` (o cualquier otro día) arma la ruta de las órdenes del demo
  // con las horas estimadas, como en producción sin horas apuntadas.
  const [sinPlanDemo, setSinPlanDemo] = useState(false);
  useEffect(() => { if (DEMO) setSinPlanDemo(new URLSearchParams(window.location.search).has("sinplan")); }, []);
  const { paradas, estimados } = useMemo((): { paradas: ParadaDeAlmacen[]; estimados: ReadonlySet<string> } => {
    if (DEMO && !sinPlanDemo && fecha === hoy) return { paradas: PARADAS_DEMO.map((p) => ({ ...p, stage: demo.etapa[p.id] ?? p.stage })), estimados: new Set() };
    const delDia = deliveries.filter((d) => d.delivery_date === (DEMO ? demoDia(fecha) : fecha) && d.assigned_driver && !["canceled", "draft", "pending_material"].includes(d.stage));
    const porChofer = new Map<string, Delivery[]>();
    for (const d of delDia) { const k = (d.assigned_driver as string).trim(); (porChofer.get(k) ?? porChofer.set(k, []).get(k)!).push(d); }
    const coordsDeTienda = (nombre: string | null) => {
      const n = (nombre ?? "").trim().toLowerCase();
      const s = n ? (settings.stores ?? []).find((x) => x.name.trim().toLowerCase() === n) : undefined;
      return s?.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null;
    };
    const out: ParadaDeAlmacen[] = [];
    const conEstimada = new Set<string>();
    for (const [dr, ordenes] of porChofer) {
      const capacidad = settings.driver_capacity?.[dr] ?? settings.default_truck_capacity ?? CAPACIDAD;
      const lista = paradasEstimadasDelChofer(ordenes, { capacidad, inicioMin: DAY_START_MIN, coordsDeTienda });
      const { horas, estimada } = horasDelChofer(lista, plan?.etas);
      if (estimada) conEstimada.add(dr);
      for (const s of lista) {
        const d = porId.get(s.id);
        if (!d) continue;
        const from = d.pickup_name || d.store || "";
        out.push({ id: d.id, dr: d.assigned_driver as string, seq: s.puesto, k: s.tipo, place: s.tipo === "P" ? from : "", eta: horas.get(s.clave) ?? SIN_HORA,
          code: orderLabel(d), no: d.order_no, ...facturaYPo(d), type: d.order_type ?? "", from, to: d.delivery_name ?? "",
          pal: Number(d.actual_pallets ?? d.est_pallets ?? 0), stage: d.stage, win: d.delivery_windows ?? "", city: ciudad(d.delivery_address) });
      }
    }
    return { paradas: out, estimados: conEstimada };
  }, [plan, porId, demo, fecha, hoy, sinPlanDemo, deliveries, settings.stores, settings.driver_capacity, settings.default_truck_capacity]);
  const dueno = useCallback((p: ParadaDeAlmacen): string | null => {
    if (DEMO) return p.id in demo.dueno ? demo.dueno[p.id] : p.dr;
    const d = porId.get(p.id);
    return d ? (d.assigned_driver || null) : p.dr;
  }, [porId, demo]);

  // ---- La hora (cada minuto)
  const [reloj, setReloj] = useState(() => (DEMO ? 500 : minutosDeHoy(new Date())));
  const ahora = fecha === hoy ? reloj : fecha < hoy ? 24 * 60 : 0;
  useEffect(() => { if (DEMO) return; const i = setInterval(() => setReloj(minutosDeHoy(new Date())), 60000); return () => clearInterval(i); }, []);

  const choferes = useMemo(() => ordenaChoferes(choferesDeLaTienda(paradas, tienda, dueno), tienda, ahora), [paradas, tienda, dueno, ahora]);
  const actual = choferes.find((x) => x.c.dr === sel) ?? choferes[0] ?? null;
  const pasadaVista = pasada === undefined ? (actual ? pasadaMasCercana(actual.c, ahora) : null) : pasada;
  const grupo = actual && pasadaVista != null ? actual.c.pasadas.find((g) => g[0].eta === pasadaVista) ?? null : null;
  const enGrupo = (p: ParadaDeAlmacen) => !grupo || grupo.some((x) => x.id === p.id && x.k === p.k);
  const deja = actual ? actual.c.aqui.filter((p) => p.k === "D" && enGrupo(p)) : [];
  const lleva = actual ? actual.c.aqui.filter((p) => p.k === "P" && enGrupo(p)) : [];
  const estaAqui = actual?.e.tipo === "aqui";

  // ---- Sin asignar: órdenes de hoy que salen de esta tienda y no tienen chofer.
  const sinAsignar = useMemo(() => {
    if (DEMO) return PARADAS_DEMO.filter((p) => p.k === "P" && p.place === tienda && demo.dueno[p.id] === null);
    return deliveries.filter((d) => d.delivery_date === fecha && !d.assigned_driver && (d.pickup_name || d.store) === tienda && !["delivered", "canceled", "draft"].includes(d.stage))
      .map((d) => ({ id: d.id, dr: "", seq: 0, k: "P" as const, place: tienda, eta: 0, code: orderLabel(d), no: d.order_no, ...facturaYPo(d), type: d.order_type ?? "", from: tienda, to: d.delivery_name ?? "", pal: Number(d.actual_pallets ?? d.est_pallets ?? 0), stage: d.stage, win: d.delivery_windows ?? "", city: ciudad(d.delivery_address) }));
  }, [deliveries, fecha, tienda, demo]);

  // ---- Acciones
  const recibidas = useMemo(() => idsRecibidasPorAlmacen(events), [events]);
  const [abierta, setAbierta] = useState<Delivery | null>(null);
  const [quitando, setQuitando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; deshacer?: () => void } | null>(null);
  const [fotos, setFotos] = useState<Record<string, number>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [verRuta, setVerRuta] = useState(false);
  // Teléfono (D-1133): otra disposición, no otra pantalla. Se decide por el ancho de la ventana.
  const [movil, setMovil] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 760px)");
    const pon = () => setMovil(m.matches);
    pon();
    m.addEventListener("change", pon);
    return () => m.removeEventListener("change", pon);
  }, []);
  const [pestana, setPestana] = useState<"deja" | "lleva" | null>(null);
  const tam = movil ? { ok: 52, boton: 44 } : { ok: 46, boton: 40 };

  const hechaLleva = (p: ParadaDeAlmacen) => HECHAS.includes(p.stage);
  const hechaDeja = (p: ParadaDeAlmacen) => p.stage === "delivered" || recibidas.has(p.id);

  async function listo(p: ParadaDeAlmacen) {
    if (soloLectura || hechaLleva(p)) return;
    if (DEMO) { setDemo((s) => ({ ...s, etapa: { ...s.etapa, [p.id]: "ready" } })); return; }
    setOcupado(p.id);
    await setStage(p.id, "ready", t("Ready (Warehouse · arrivals)", "Lista (Almacén · llegadas)"));
    setOcupado(null);
  }
  async function recibir(p: ParadaDeAlmacen) {
    if (soloLectura || hechaDeja(p)) return;
    if (DEMO) { setDemo((s) => ({ ...s, etapa: { ...s.etapa, [p.id]: "delivered" } })); return; }
    const d = porId.get(p.id);
    if (!d || !puedeRecibir(me, d, orderTypeRule(d.order_type, settings.order_type_rules), settings.stores)) {
      notify(t("This order can't be received yet (it has to be on its way to your store).", "Esta orden aún no se puede recibir (tiene que venir en camino a tu tienda)."));
      return;
    }
    setOcupado(p.id);
    await recibirOrden(setStage, p.id);
    setOcupado(null);
  }
  async function quitar(p: ParadaDeAlmacen, razon: string | null) {
    setQuitando(null);
    if (soloLectura) return;
    const antes = dueno(p);
    const texto = t(`${nombreDeParada(p)} is now unassigned`, `${nombreDeParada(p)} quedó sin asignar`) + (razon ? ` · ${razon}` : "");
    if (DEMO) {
      setDemo((s) => ({ ...s, dueno: { ...s.dueno, [p.id]: null } }));
      setAviso({ texto, deshacer: () => { setDemo((s) => ({ ...s, dueno: { ...s.dueno, [p.id]: antes } })); setAviso(null); } });
      return;
    }
    setOcupado(p.id);
    const ok = await updateDelivery(p.id, { assigned_driver: null } as Partial<Delivery>);
    if (ok) await addNote(p.id, t(`Warehouse removed it from ${antes ?? "—"}'s route`, `Almacén la quitó de la ruta de ${antes ?? "—"}`) + (razon ? ` · ${razon}` : ""));
    setOcupado(null);
    if (ok) setAviso({ texto, deshacer: async () => { setAviso(null); await updateDelivery(p.id, { assigned_driver: antes } as Partial<Delivery>); } });
  }
  async function asignar(p: ParadaDeAlmacen, dr: string) {
    if (!estaAqui || soloLectura) return;
    if (DEMO) { setDemo((s) => ({ ...s, dueno: { ...s.dueno, [p.id]: dr } })); setAviso({ texto: t(`${nombreDeParada(p)} assigned to ${dr}`, `${nombreDeParada(p)} asignada a ${dr}`) }); return; }
    setOcupado(p.id);
    const ok = await updateDelivery(p.id, { assigned_driver: dr } as Partial<Delivery>);
    if (ok) await addNote(p.id, t(`Warehouse assigned it to ${dr} at the store`, `Almacén se la asignó a ${dr} en la tienda`));
    setOcupado(null);
    if (ok) setAviso({ texto: t(`${nombreDeParada(p)} assigned to ${dr}`, `${nombreDeParada(p)} asignada a ${dr}`), deshacer: async () => { setAviso(null); await updateDelivery(p.id, { assigned_driver: null } as Partial<Delivery>); } });
  }
  async function subeFotos(p: ParadaDeAlmacen, files: FileList | null) {
    const lista = Array.from(files ?? []);
    if (!lista.length || soloLectura) return;
    if (DEMO) { setFotos((f) => ({ ...f, [p.id]: (f[p.id] ?? 0) + lista.length })); return; }
    const d = porId.get(p.id);
    if (!d) return;
    setOcupado(p.id);
    try {
      const datos = await Promise.all(lista.map(leeComoDataUrl));
      const r = await subirFotosDeEntrega(createClient().storage as unknown as AlmacenDeFotos, p.id, datos, Date.now());
      if (!r.ok) { notify(t("Couldn't upload the photos: ", "No se pudieron subir las fotos: ") + r.message); return; }
      const ok = await updateDelivery(p.id, { photos: [...((d.photos as string[] | null) ?? []), ...r.rutas] } as Partial<Delivery>);
      if (ok) setFotos((f) => ({ ...f, [p.id]: (f[p.id] ?? 0) + lista.length }));
    } finally { setOcupado(null); }
  }
  const abre = (p: ParadaDeAlmacen) => { const d = porId.get(p.id); if (d) setAbierta(d); else notify(t("Order card isn't available in the demo.", "La ficha no está en el demo.")); };

  // ---- Pantalla
  const tiendas = DEMO ? ["RDZ McAllen", "RDZ Pharr", "RDZ Brownsville", "RDZ Weslaco", "RDZ Edinburg", "RDZ Mission"] : (settings.stores ?? []).map((s) => s.name);
  const cabecera = (num: string, titulo: string, sub: string, color: string, fondo: string, cuenta: string, todo?: () => void, todoTxt?: string) => (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", background: fondo, borderBottom: "1px solid var(--line)" }}>
      <span style={{ width: 30, height: 30, flex: "none", borderRadius: 9, background: color, color: "var(--on-color, #fff)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 800 }}>{num}</span>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}><b style={{ fontSize: 16 }}>{titulo}</b><span className="hint" style={{ margin: 0 }}>{sub}</span></span>
      <b style={{ color }}>{cuenta}</b>
      {todo && <button className="btn btn-sm" style={{ border: `1px solid ${color}`, color, background: "var(--card)" }} onClick={todo}>{todoTxt}</button>}
    </div>
  );
  const fila = (p: ParadaDeAlmacen, tipo: "deja" | "lleva") => {
    const hecha = tipo === "deja" ? hechaDeja(p) : hechaLleva(p);
    const color = tipo === "deja" ? "var(--green)" : "var(--amber-text)";
    const nf = fotos[p.id] ?? 0;
    return (
      <div key={p.id + p.k} style={{ borderBottom: "1px solid var(--row-line)", background: hecha ? "var(--green-soft)" : "var(--card)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px" }}>
          <button aria-label={tipo === "deja" ? t("Receive", "Recibir") : t("Ready", "Listo")} title={tipo === "deja" ? t("Receive", "Recibir") : t("Ready", "Listo")}
            disabled={ocupado === p.id || soloLectura} onClick={() => void (tipo === "deja" ? recibir(p) : listo(p))}
            style={{ flex: "none", width: tam.ok, height: tam.ok, opacity: soloLectura && !hecha ? 0.4 : 1, borderRadius: 12, border: `2px solid ${color}`, background: hecha ? color : "var(--card)", color: hecha ? "var(--on-color, #fff)" : color, fontSize: 22, fontWeight: 800 }}>✓</button>
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <span><button onClick={() => abre(p)} style={{ padding: movil ? "6px 0" : 0, fontSize: 16, fontWeight: 800, color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--line)", textUnderlineOffset: 3 }}>{nombreDeParada(p)}</button>
              {segundoNumero(p) && <span className="hint" style={{ margin: "0 0 0 8px" }}>{segundoNumero(p)}</span>}</span>
            <span className="hint" style={{ margin: 0, fontSize: 13 }}>
              {tipo === "deja" ? `${p.eta === SIN_HORA ? t("Arrives · no time", "Llega · sin hora") : t("Arrives", "Llega") + " " + hora(p.eta)} · ${t("From", "Viene de")} ${p.from.replace("RDZ ", "")}` : `${p.eta === SIN_HORA ? t("Picks up · no time", "Recoge · sin hora") : t("Picks up", "Recoge") + " " + hora(p.eta)} · ${p.type === "Intertienda" ? t("To store", "A tienda") + " " + p.to.replace("RDZ ", "") : t("Customer in", "Cliente en") + " " + p.city}`} · {p.pal} pallet{p.win ? ` · ${t("window", "ventana")} ${p.win}` : ""}
            </span>
            {nf > 0 && <span style={{ fontSize: 12, fontWeight: 700, color: "var(--green)" }}>{nf} {t(nf === 1 ? "photo" : "photos", nf === 1 ? "foto" : "fotos")}</span>}
          </span>
          <span style={{ flex: "none", display: "flex", flexDirection: movil ? "column" : "row", gap: movil ? 6 : 10 }}>
          {!soloLectura && <label title={t("Photos: camera or gallery, as many as you want", "Fotos: cámara o galería, las que quieras")} className="btn btn-sm" style={{ flex: "none", width: tam.boton, height: tam.boton, justifyContent: "center", border: "1px solid var(--line)", background: "var(--card)", cursor: "pointer", padding: 0 }}>
            📷<input type="file" accept="image/*" multiple hidden onChange={(e) => { void subeFotos(p, e.target.files); e.target.value = ""; }} />
          </label>}
          {tipo === "lleva" && !soloLectura && (
            <button aria-label={t("Unassign", "Quitar")} title={t("Unassign", "Quitar")} onClick={() => setQuitando(quitando === p.id ? null : p.id)}
              style={{ flex: "none", width: tam.boton, height: tam.boton, borderRadius: 8, border: "1px solid var(--line)", background: "var(--card)", color: "var(--red)", fontSize: 18 }}>✕</button>
          )}
          </span>
        </div>
        {quitando === p.id && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: movil ? "0 12px 12px" : "0 12px 12px 68px", alignItems: "center" }}>
            <span style={{ flexBasis: "100%", fontSize: 12, fontWeight: 700, color: "var(--red-chip-text)" }}>{t("Why isn't it going?", "¿Por qué no se va?")} <span className="hint" style={{ margin: 0 }}>· {t("optional", "opcional")}</span></span>
            {RAZONES_QUITAR.map(([en, es]) => <button key={en} className="chip" style={movil ? { minHeight: 40, padding: "0 14px" } : undefined} onClick={() => void quitar(p, en === "No reason" ? null : t(en, es))}>{t(en, es)}</button>)}
          </div>
        )}
      </div>
    );
  };

  // ---- Teléfono (D-1133): los mismos datos, acomodados para el dedo.
  const pestanaVista: "deja" | "lleva" = pestana ?? (deja.length || !lleva.length ? "deja" : "lleva");
  const etiquetaDe = (e: (typeof choferes)[number]["e"]) => soloLectura && fecha === manana ? { tag: t("Tomorrow · review", "Mañana · revisión"), cls: "var(--accent-soft)" } : ({
    tag: e.tipo === "aqui" ? t("At the store", "En la tienda") : e.tipo === "viene" ? t(`On the way · ${e.min} min`, `Viene para acá · ${e.min} min`) : e.tipo === "antes" ? t(`${e.paradas} stops before · ${hora(e.llega)}`, `${e.paradas} paradas antes · ${hora(e.llega)}`) : t("Done here", "Ya pasó"),
    cls: e.tipo === "aqui" ? "var(--green-soft)" : e.tipo === "viene" ? "var(--amber-soft)" : "var(--paper)",
  });
  const bloqueRuta = actual ? (
            <div className="card" style={{ margin: "6px 0 0", padding: 0, overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px" }}>
                <b style={{ flex: 1, minWidth: 0 }}>{fecha === hoy ? t("Today's whole route", "Toda su ruta de hoy") : fecha === manana ? t("Tomorrow's whole route", "Toda su ruta de mañana") : fecha === ayer ? t("Yesterday's whole route", "Toda su ruta de ayer") : t("Whole route that day", "Toda su ruta ese día")} · {new Set(actual.c.mias.map((x) => x.id)).size} {t("orders", "órdenes")}</b>
                <button className="btn btn-sm btn-ghost" style={movil ? { minHeight: 40 } : undefined} onClick={() => setVerRuta(!verRuta)}>{verRuta ? t("Hide", "Ocultar") : t("See all", "Ver todas")}</button>
              </div>
              {verRuta && Array.from(new Set(actual.c.mias.map((x) => x.id))).map((id) => {
                const P = paradas.find((x) => x.id === id && x.k === "P"), D = paradas.find((x) => x.id === id && x.k === "D");
                if (!P) return null;
                return (
                  <div key={id} style={{ borderTop: "1px solid var(--row-line)", padding: "8px 12px", display: "grid", gap: 2 }}>
                    <span className="between"><button onClick={() => abre(P)} style={{ padding: 0, fontWeight: 800, textDecoration: "underline", textDecorationColor: "var(--line)", textUnderlineOffset: 3 }}>{nombreDeParada(P)}</button>{segundoNumero(P) && <span className="hint" style={{ margin: "0 0 0 6px" }}>{segundoNumero(P)}</span>}
                      {P.place === tienda && <span style={{ fontSize: 11, fontWeight: 700, color: "var(--amber-text)" }}>{t("Leaves from here", "Sale de aquí")}</span>}</span>
                    <span className="hint" style={{ margin: 0, overflowWrap: "anywhere" }}>{P.place.replace("RDZ ", "")} {hora(P.eta)} → {P.type === "Intertienda" ? P.to.replace("RDZ ", "") : P.city} {D ? hora(D.eta) : ""} · {P.pal} pallet</span>
                  </div>
                );
              })}
            </div>
  ) : null;
  const bloqueSinAsignar = actual && sinAsignar.length > 0 && !soloLectura ? (
            <div className="card" style={{ margin: 0, background: "var(--accent-soft)" }}>
              <div className="between" style={{ flexWrap: "wrap", gap: 6 }}>
                <b>{t("Unassigned at this store", "Sin asignar en esta tienda")}</b>
                <span className="hint" style={{ margin: 0 }}>{t(`Truck up to ${picoDeCarga(paradas, actual.c.dr, dueno)} of ${CAPACIDAD} pallets`, `Camión hasta ${picoDeCarga(paradas, actual.c.dr, dueno)} de ${CAPACIDAD} pallets`)}</span>
              </div>
              {!estaAqui && <div className="hint" style={{ color: "var(--amber-text)", fontWeight: 700 }}>{t("You can only assign to a driver while they're here at the store. For other stops, contact the logistics manager.", "Solo se le puede asignar cuando está aquí en la tienda. Para cambios en otras paradas, contacta al logistic manager.")}</div>}
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                {sinAsignar.map((p) => {
                  const pk = picoDeCarga(paradas, actual.c.dr, dueno, p.id), cabe = pk <= CAPACIDAD, nombre = actual.c.dr.split(" ")[0];
                  return (
                    <div key={p.id} style={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                      <span style={{ flex: "1 1 220px", minWidth: 0 }}><button onClick={() => abre(p)} style={{ padding: 0, fontWeight: 800, textDecoration: "underline", textDecorationColor: "var(--line)", textUnderlineOffset: 3 }}>{nombreDeParada(p)}</button>{segundoNumero(p) && <span className="hint" style={{ margin: "0 0 0 6px" }}>{segundoNumero(p)}</span>}
                        <span className="hint" style={{ margin: 0, display: "block" }}>{p.type === "Intertienda" ? t("To store", "A tienda") + " " + p.to.replace("RDZ ", "") : p.city} · {p.pal} pallet</span></span>
                      <button className={"btn btn-sm " + (estaAqui ? (cabe ? "btn-primary" : "btn-ghost") : "")} disabled={!estaAqui || ocupado === p.id} onClick={() => void asignar(p, actual.c.dr)}
                        style={!estaAqui ? { background: "var(--paper)", color: "var(--gray)" } : !cabe ? { color: "var(--amber-text)", boxShadow: "inset 0 0 0 1.5px var(--amber)" } : undefined}>
                        {!estaAqui ? t("Only while at the store", "Solo cuando esté en la tienda") : cabe ? t(`Assign to ${nombre} · fits ${pk}/${CAPACIDAD}`, `Asignar a ${nombre} · cabe ${pk}/${CAPACIDAD}`) : t(`Assign to ${nombre} · over ${pk}/${CAPACIDAD}`, `Asignar a ${nombre} · se pasa ${pk}/${CAPACIDAD}`)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
  ) : null;

  if (!me) return null;
  if (!tienda) return <div className="card empty">{t("You're not assigned to a store yet — ask an admin to set one in Users.", "Aún no tienes tienda asignada — pide a un administrador que te asigne una en Usuarios.")}</div>;

  return (
    <div style={{ paddingBottom: 96 }}>
      {!esAdmin && (
        <div data-dias-almacen style={{ display: "flex", flexWrap: "nowrap", alignItems: "center", gap: 8, marginBottom: 12, overflowX: "auto" }}>
          <span style={{ display: "inline-flex", flex: "none", gap: 2, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 8, padding: 2 }}>
            {([[ayer, t("Yesterday", "Ayer")], [hoy, t("Today", "Hoy")], [manana, t("Tomorrow", "Mañana")]] as const).map(([f, txt]) => (
              <button key={f} aria-pressed={fecha === f} onClick={() => eligeDia(f === hoy ? null : f)}
                style={{ padding: movil ? "8px 14px" : "5px 12px", minHeight: movil ? 40 : undefined, borderRadius: 6, fontSize: 13, fontWeight: 700, background: fecha === f ? "var(--accent)" : "transparent", color: fecha === f ? "var(--on-color, #fff)" : "var(--ink-soft)" }}>{txt}</button>
            ))}
          </span>
          {soloLectura && <span className="hint" style={{ margin: 0, flex: "none", whiteSpace: "nowrap" }}>{fecha === manana ? t("Review only", "Solo revisión") : t("View only", "Solo lectura")}</span>}
        </div>
      )}
      {esAdmin && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button className="btn btn-sm btn-ghost" aria-label={t("Previous day", "Día anterior")} onClick={() => mueveDia(-1)}>◀</button>
            <input type="date" value={fecha} onChange={(e) => { if (e.target.value) { setFechaElegida(e.target.value); setSel(null); setPasada(undefined); } }} style={{ width: "auto", padding: "5px 7px" }} />
            <button className="btn btn-sm btn-ghost" aria-label={t("Next day", "Día siguiente")} onClick={() => mueveDia(1)}>▶</button>
            {fecha !== hoy && <button className="btn btn-sm btn-primary" onClick={() => { setFechaElegida(null); setSel(null); setPasada(undefined); }}>{t("Today", "Hoy")}</button>}
          </span>
          <span className="hint" style={{ margin: 0 }}>{t("Store", "Tienda")}</span>
          <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 2, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 8, padding: 2 }}>
            {tiendas.map((s) => <button key={s} onClick={() => { setTiendaElegida(s); setSel(null); setPasada(undefined); }}
              style={{ padding: "5px 10px", borderRadius: 6, fontSize: 12, fontWeight: 600, background: s === tienda ? "var(--accent)" : "transparent", color: s === tienda ? "var(--on-color, #fff)" : "var(--ink-soft)" }}>{s.replace("RDZ ", "")}</button>)}
          </span>
        </div>
      )}

      {choferes.some(({ c }) => estimados.has(c.dr.trim())) && <div className="banner" data-horas-estimadas>{t("≈ Estimated times: the Routes Manager hasn't recorded measured times for this day yet, so they come from its route order (straight line). They update by themselves when logistics changes the route.", "≈ Horas estimadas: el Gestor de Rutas aún no apuntó horas medidas para este día, así que salen del orden de su ruta (en línea recta). Se actualizan solas cuando logística cambia la ruta.")}</div>}
      {error && <div className="banner err">{t("Couldn't read the route: ", "No se pudo leer la ruta: ")}{error}</div>}

      {movil ? (
        <div data-almacen-movil style={{ display: "grid", gap: 12 }}>
          {!choferes.length && <div className="card empty" style={{ margin: 0 }}>{plan || DEMO ? (fecha === hoy ? t("No driver comes by this store today.", "Ningún chofer pasa por esta tienda hoy.") : t("No route passes by this store that day.", "Ninguna ruta pasa por esta tienda ese día.")) : t("Loading today's route…", "Cargando la ruta de hoy…")}</div>}
          {/* Los choferes: fichas que se deslizan de lado. */}
          <div data-choferes-movil style={{ display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none", scrollSnapType: "x proximity" }}>
            {choferes.map(({ c, e }) => {
              const on = actual?.c.dr === c.dr;
              const { tag, cls } = etiquetaDe(e);
              return (
                <button key={c.dr} className="card" onClick={() => { setSel(c.dr); setPasada(undefined); setPestana(null); }}
                  style={{ margin: 0, flex: "0 0 auto", minWidth: 172, padding: "10px 12px", textAlign: "left", scrollSnapAlign: "start", border: on ? "2px solid var(--ink)" : undefined, background: on ? "var(--accent-soft)" : undefined }}>
                  <b style={{ fontSize: 16, display: "block" }}>{c.dr}</b>
                  <span style={{ display: "inline-block", marginTop: 6, fontSize: 12, fontWeight: 700, padding: "3px 8px", borderRadius: 999, background: cls }}>{tag}</span>
                  <div className="hint" style={{ margin: "4px 0 0" }}>{t(`Drops ${c.aqui.filter((x) => x.k === "D").length} · Takes ${c.aqui.filter((x) => x.k === "P").length}`, `Deja ${c.aqui.filter((x) => x.k === "D").length} · Se lleva ${c.aqui.filter((x) => x.k === "P").length}`)}</div>
                </button>
              );
            })}
          </div>
          {actual && (
            <>
              {/* Las horas en que pasa: botones grandes en lugar de la línea del día. */}
              <div data-pasadas-movil style={{ display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none" }}>
                <button className={"chip" + (pasadaVista == null ? " on" : "")} style={{ flex: "0 0 auto", minHeight: 44, padding: "0 16px", fontSize: 15 }} onClick={() => { setPasada(null); setPestana(null); }}>{t("All", "Todas")}</button>
                {actual.c.pasadas.map((g) => (
                  <button key={g[0].eta} className={"chip" + (pasadaVista === g[0].eta ? " on" : "")} style={{ flex: "0 0 auto", minHeight: 44, padding: "0 16px", fontSize: 15 }} onClick={() => { setPasada(g[0].eta); setPestana(null); }}>
                    {hora(g[0].eta)} <span className="cnt">{g.length}</span>
                  </button>
                ))}
              </div>
              {/* Una lista a la vez. */}
              <div className="viewtoggle" role="tablist" style={{ display: "flex", width: "100%" }}>
                <button role="tab" aria-selected={pestanaVista === "deja"} className={"vt " + (pestanaVista === "deja" ? "on" : "")} style={{ flex: 1, minHeight: 46, fontSize: 15 }} onClick={() => setPestana("deja")}>
                  📥 {t("Drops", "Deja")} · {deja.filter(hechaDeja).length}/{deja.length}
                </button>
                <button role="tab" aria-selected={pestanaVista === "lleva"} className={"vt " + (pestanaVista === "lleva" ? "on" : "")} style={{ flex: 1, minHeight: 46, fontSize: 15 }} onClick={() => setPestana("lleva")}>
                  📤 {t("Takes", "Se lleva")} · {lleva.filter(hechaLleva).length}/{lleva.length}
                </button>
              </div>
              <div className="card" style={{ margin: 0, padding: 0, overflow: "hidden" }}>
                {pestanaVista === "lleva" && !soloLectura && lleva.some((p) => !hechaLleva(p)) && (
                  <div style={{ padding: "10px 12px", borderBottom: "1px solid var(--row-line)" }}>
                    <button className="btn btn-ghost" style={{ width: "100%", justifyContent: "center", minHeight: 44 }} onClick={() => { for (const p of lleva) void listo(p); }}>✓ {t("All ready", "Listo todo")}</button>
                  </div>
                )}
                {(pestanaVista === "deja" ? deja : lleva).length
                  ? (pestanaVista === "deja" ? deja : lleva).map((p) => fila(p, pestanaVista))
                  : <div className="hint" style={{ padding: 16, margin: 0 }}>{pestanaVista === "deja" ? t("Nothing to drop at this store.", "No trae nada para esta tienda.") : t("Nothing to pick up here.", "No recoge nada aquí.")}</div>}
              </div>
              {bloqueSinAsignar}
              {bloqueRuta}
            </>
          )}
        </div>
      ) : (
        <>
      <div className="card" style={{ overflowX: "auto" }}>
        <div style={{ minWidth: 640, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 10 }}>
            <span style={{ width: 150, flex: "none" }} />
            <div style={{ position: "relative", flex: 1, height: 20 }}>
              {[8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map((h) => <span key={h} className="hint" style={{ position: "absolute", left: L(h * 60), transform: "translateX(-50%)", margin: 0, fontSize: 11 }}>{(h > 12 ? h - 12 : h) + (h >= 12 ? "pm" : "am")}</span>)}
            </div>
          </div>
          {choferes.map(({ c }) => {
            const todasOn = actual?.c.dr === c.dr && pasadaVista == null;
            return (
              <div key={c.dr} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 150, flex: "none", display: "flex", alignItems: "center", gap: 8 }}>
                  <b style={{ flex: 1, minWidth: 0 }}>{c.dr.split(" ")[0]}</b>
                  <button className={"chip" + (todasOn ? " on" : "")} style={{ padding: "3px 10px" }} onClick={() => { setSel(c.dr); setPasada(null); }}>{t("All", "Todas")}</button>
                </span>
                <div style={{ position: "relative", flex: 1, height: 34, borderRadius: 10, background: "var(--paper)" }}>
                  <span style={{ position: "absolute", left: L(ahora), top: -4, bottom: -4, width: 2, background: "var(--red)" }} />
                  {c.pasadas.map((g) => {
                    const t0 = g[0].eta, t1 = g[g.length - 1].eta;
                    const aqui = ahora >= t0 && ahora <= t1 + 15, paso = ahora > t1 + 15;
                    const on = actual?.c.dr === c.dr && pasadaVista === t0;
                    return <button key={t0} onClick={() => { setSel(c.dr); setPasada(t0); }} title={hhmm(t0)}
                      style={{ position: "absolute", left: L(t0), top: "50%", transform: "translate(-50%,-50%)", minWidth: 46, height: 26, padding: "0 8px", borderRadius: 999, border: `3px solid ${on ? "var(--ink)" : "var(--card)"}`, background: aqui ? "var(--green)" : paso ? "var(--gray)" : "var(--amber)", color: "var(--on-color, #fff)", fontSize: 11, fontWeight: 800 }}>
                      {hhmm(t0).replace(" am", "").replace(" pm", "")}</button>;
                  })}
                </div>
              </div>
            );
          })}
          {!choferes.length && <div className="hint">{plan || DEMO ? (fecha === hoy ? t("No driver comes by this store today.", "Ningún chofer pasa por esta tienda hoy.") : t("No route passes by this store that day.", "Ninguna ruta pasa por esta tienda ese día.")) : t("Loading today's route…", "Cargando la ruta de hoy…")}</div>}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
        <div style={{ flex: "1 1 260px", maxWidth: 320, minWidth: 0, display: "grid", gap: 8 }}>
          <span className="hint" style={{ margin: 0, fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase" }}>{t("Drivers coming by", "Choferes que pasan por")} {tienda.replace("RDZ ", "")}</span>
          {choferes.map(({ c, e }) => {
            const on = actual?.c.dr === c.dr;
            const { tag, cls } = etiquetaDe(e);
            return (
              <button key={c.dr} className="card" onClick={() => { setSel(c.dr); setPasada(undefined); }}
                style={{ margin: 0, padding: 12, textAlign: "left", border: on ? "2px solid var(--ink)" : undefined, background: on ? "var(--accent-soft)" : undefined }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b style={{ fontSize: 16 }}>{c.dr}</b><span className="hint" style={{ margin: 0 }}>{(estimados.has(c.dr.trim()) ? "≈ " : "") + hora((c.aqui.find((h) => h.eta > ahora) ?? c.aqui[0]).eta)}</span></div>
                <span style={{ display: "inline-block", marginTop: 6, fontSize: 12, fontWeight: 700, padding: "3px 8px", borderRadius: 999, background: cls }}>{tag}</span>
                <div className="hint">{t(`Drops ${c.aqui.filter((x) => x.k === "D").length} · Takes ${c.aqui.filter((x) => x.k === "P").length}`, `Deja ${c.aqui.filter((x) => x.k === "D").length} · Se lleva ${c.aqui.filter((x) => x.k === "P").length}`)}</div>
              </button>
            );
          })}
          {bloqueRuta}
        </div>

        <div style={{ flex: "999 1 600px", minWidth: 0, display: "grid", gap: 16 }}>
          {actual && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", gap: 16, alignItems: "start" }}>
              <div className="card" style={{ margin: 0, padding: 0, overflow: "hidden" }}>
                {cabecera("1", t("Dropping off", "Viene a dejar"), t("Tap ✓ when you receive it", "Toca ✓ al recibirlo"), "var(--green)", "var(--green-soft)", `${deja.filter(hechaDeja).length}/${deja.length}`)}
                {deja.length ? deja.map((p) => fila(p, "deja")) : <div className="hint" style={{ padding: 16, margin: 0 }}>{t("Nothing to drop at this store.", "No trae nada para esta tienda.")}</div>}
              </div>
              <div className="card" style={{ margin: 0, padding: 0, overflow: "hidden" }}>
                {cabecera("2", t("Taking", "Se va a llevar"), t("Tap ✓ when it's ready", "Toca ✓ cuando esté listo"), "var(--amber-text)", "var(--amber-soft)", `${lleva.filter(hechaLleva).length}/${lleva.length}`,
                  !soloLectura && lleva.some((p) => !hechaLleva(p)) ? () => { for (const p of lleva) void listo(p); } : undefined, t("All ready", "Listo todo"))}
                {lleva.length ? lleva.map((p) => fila(p, "lleva")) : <div className="hint" style={{ padding: 16, margin: 0 }}>{t("Nothing to pick up here.", "No recoge nada aquí.")}</div>}
              </div>
            </div>
          )}

          {bloqueSinAsignar}
        </div>
      </div>
        </>
      )}

      {aviso && (
        <div role="status" className="toast-de-llegadas" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", width: "min(92vw, 520px)", background: "var(--ink)", color: "var(--on-color, #fff)", borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12, zIndex: 60 }}>
          <b style={{ flex: 1 }}>{aviso.texto}</b>
          {aviso.deshacer && <button className="btn btn-sm" style={{ color: "var(--on-color, #fff)", border: "1px solid var(--on-color, #fff)" }} onClick={() => void aviso.deshacer?.()}>{t("Undo", "Deshacer")}</button>}
          <button aria-label={t("Close", "Cerrar")} style={{ color: "var(--on-color, #fff)", fontSize: 16 }} onClick={() => setAviso(null)}>✕</button>
        </div>
      )}
      {abierta && <OrderModal me={me} existing={abierta} startEditing={false} onClose={() => setAbierta(null)} />}
    </div>
  );
}
