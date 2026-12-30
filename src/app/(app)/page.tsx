"use client";

import { useContextoDeAyuda } from "@/lib/ayuda-ubicacion-hook";
import { contextoDeEntregas } from "@/lib/ayuda-contextos";
import { choferesTemporales } from "@/lib/chofer-temporal";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { useConfirm } from "@/lib/confirm";
import { preguntaDelBloque, reparteParaElBloque } from "@/lib/cambio-en-bloque";
import { AUTO_CANCEL_LATE_ENABLED, canCreate, driverNames, filterStagesFor, puedeAnular, ROLE_DEFAULT_COLUMNS, STAGES, stageInfo, stageLabel, stageShort } from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";
import { colocaColumna, mueveColumna, ordenEfectivo } from "@/lib/orden-de-columnas";
import { CLAVE_DE_COLUMNAS, anchosDeUnRol, anchosValidos, claveDelNavegador, columnasDe, columnasDeVentas, guardaColumnas, hayQueSembrar, leeColumnas, semillaDelNavegador, valorDeColumnas, type AnchosPorRol, type ClienteDePrefs, type ColumnasPorRol, type FiltroGuardado, type PlantillaDeColumnas } from "@/lib/user-prefs";
import { VISTA_VACIA, aplicaFiltroGuardado, borraFiltro, claveDeFiltrosEnElNavegador, coincideConLaVista, filtroLlamado, filtrosAlEntrar, filtrosDelNavegador, fotoDeOrdenes, guardaFiltro, persisteFiltros, renombraFiltro, textoDeLoIgnorado, textoDelRechazoDeFiltro, type VistaDeTabla } from "@/lib/filtros-guardados";
import { FiltrosGuardados, type RespuestaDeFiltro } from "@/components/FiltrosGuardados";
import { JuntarOrdenes } from "@/components/JuntarOrdenes";
import { aplicaEnOrdenes, borraPlantilla, claveDePlantillasEnElNavegador, guardaPlantilla, persistePlantillas, plantillasDelNavegador, textoDelRechazo } from "@/lib/plantillas-de-columnas";
import { PlantillasDeColumnas } from "@/components/PlantillasDeColumnas";
import { faltaParaAnular, MOTIVO_POR_RETRASO, motivoDeAnulacion, motivosDeAnulacion, pideTextoLibre } from "@/lib/cancel-reasons";
import { OrdersTable, ORDER_COLUMNS, DEFAULT_COLUMNS, columnaVisiblePara } from "@/components/OrdersTable";
import { PESTANA_DOCUMENTO_PENDIENTE, presetAlElegirPastilla, tiendasDeQuienMira } from "@/lib/documento-pendiente";
import { pastillasDeOrdenes, PASTILLA_TODAS } from "@/lib/pastillas-de-ordenes";
import { esSuyaParaAnular, ordenesVisibles } from "@/lib/ordenes-visibles";
import { alternaTodasLasVisibles } from "@/lib/marcar-todas";
import { cuentasDeOrdenes, filasDeOrdenes } from "@/lib/filas-de-ordenes";
import { PESTANA_ATRASADAS } from "@/lib/atrasadas";
import { PESTANA_FECHA_PENDIENTE } from "@/lib/fecha-pendiente-pestana";
import { PESTANA_LLEGO, ordenesQueLlegaron } from "@/lib/llego-pestana";
import { useCierraAlSalir } from "@/lib/menu-desplegable";
import { OrdersBoard } from "@/components/OrdersBoard";
import { OrderModal } from "@/components/OrderModalLazy";
import { ImportOrdersModal } from "@/components/ImportOrdersModal";
import { awaitingDriver, daysBetween, deliveryColumns, downloadCSV, LATE_GRACE_DAYS, orderLabel, isOverdue, isPendingUrgent, isToday, isTomorrow, orderOwner, toCSV, seesAllHistory, todayISO, withinRetention } from "@/lib/utils";
import { AVISO_FECHA_PASADA, fechaDeEntregaPasada, minFechaDeEntrega } from "@/lib/fecha-de-entrega";
import { maxFechaDeEntrega, problemaAlAgendar, textoDelProblema } from "@/lib/dia-de-entrega";
import { pideConfirmarMismoDia, preguntaMismoDia } from "@/lib/same-day";
import { exportExcelByEmployee, exportPDFByEmployee } from "@/lib/export";
import { ventasVeLaOrden } from "@/lib/visibilidad-ventas";
import { tiendasDeAlmacen } from "@/lib/almacen";
import { orderTypeRule } from "@/lib/required";
import { adminPasaSinDatos } from "@/lib/admin-sin-bloqueos";
import { resumenSinFactura, resumenSinTienda } from "@/lib/factura-obligatoria";
import type { Delivery, Stage, UserRole } from "@/lib/types";
import { todasLasMiasAutoAprueban } from "@/lib/auto-aprueban-las-mias";
import { presetInicialDe, type PresetDeFechas } from "@/lib/preset-inicial";
import { COLUMNAS_DE_MANANA_PARA_VENTAS, mananaDeTodosParaVentas } from "@/lib/manana-de-ventas";
import { BuscadorConBorrar } from "@/components/BuscadorConBorrar";
import { MenuDeAcciones } from "@/components/MenuDeAcciones";

// Quick saved views — one-tap presets layered on top of the stage chip.
type Preset = PresetDeFechas | "overdue" | "unassigned" | "mine";

// Column choices are remembered per role — so switching "View as" in local
// demo mode (or just different people on different roles) doesn't clobber
// each other's picks, and each role starts from its own sensible default.
// La clave del navegador es la de siempre (`rtg_order_columns_<rol>`): sigue siendo la red si la base no contesta.
const colsKey = claveDelNavegador;
const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const defaultColsFor = (role: UserRole) => ROLE_DEFAULT_COLUMNS[role] ?? DEFAULT_COLUMNS;

export default function OrdersPage() {
  const { me, users, deliveries, settings, ready, teaching, realRole, updateDelivery, setStage, notify, ensureDeliveriesSince } = useData();
  // An admin previewing a role (view-as) sees EVERY order — none of the
  // role-scoped/date-window restrictions apply, so they can test with all data.
  // Quién ve el historial entero: admin y gerente de logística (D-239). Antes era
  // `realRole === "admin"` aquí y otra condición distinta en cada pantalla. Cambia
  // también el NOMBRE: `veTodoElHistorial` ya no diría la verdad con logística dentro,
  // y un nombre que miente es lo que hace que la siguiente lectura sea falsa.
  const veTodoElHistorial = seesAllHistory(realRole, me?.permissions);
  const { lang, t } = usePrefs();
  const confirmAction = useConfirm();

  // Automation: an active order more than LATE_GRACE_DAYS days past its delivery
  // date (i.e. never reprogrammed) is auto-canceled. Runs once per session when
  // the board loads, and only for roles allowed to cancel (admin / office /
  // logistics / accounting) — the DB guard enforces the same.
  const sweptRef = useRef(false);
  useEffect(() => {
    if (!AUTO_CANCEL_LATE_ENABLED) return;   // feature off until activated
    if (sweptRef.current || teaching || !ready || !me) return;
    if (!["admin", "manager", "logistics", "accounting"].includes(me.role)) return;
    if (deliveries.length === 0) return;
    sweptRef.current = true;
    const stale = deliveries.filter(
      (d) => !["delivered", "canceled", "rejected"].includes(d.stage)
        && d.delivery_date != null
        && daysBetween(todayISO(), d.delivery_date) > LATE_GRACE_DAYS,
    );
    for (const d of stale) {
      // Con motivo, como cualquier otra anulación: si un día se enciende, no deja órdenes anuladas
      // sin poder explicar por qué (122). El guard rechazaría la escritura sin ella.
      void setStage(d.id, "canceled", "Auto-canceled: 2+ days late without reprogramming",
        { canceled_reason: MOTIVO_POR_RETRASO });
    }
  }, [ready, teaching, me, deliveries, setStage]);

  // Every store auto-approves → nothing ever sits in "Pending Approval", so
  // that stage's filter chip is dropped and manager/sales land on Programmed.
  // D-801: las tiendas que VE quien entra (un vendedor de Pharr, que auto-aprueba, entraba en «Pendiente» vacío).
  const autoApproveAll = todasLasMiasAutoAprueban(settings.stores, me);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState<string>("all");
  // El chip de fechas es «Todas · Hoy · Mañana» (D-588; «Reciente» de D-350 se quitó: el dueño, «remove reciente y que
  // sea todas hoy y manana en deliveries app»). «Hoy» por defecto; ventas nace en «Todas» (D-507): su cartera es pequeña
  // y lo que necesita ver de entrada es todo lo suyo. Qué le toca a cada rol lo decide `presetInicialDe`.
  // Se aplica UNA vez, cuando llega el perfil —al montar, `me` todavía puede ser null—, y nunca después: a partir
  // de ahí manda lo que la persona haya pulsado.
  const [preset, setPreset] = useState<Preset>("today");
  const presetPuesto = useRef(false);
  useEffect(() => {
    if (presetPuesto.current || !me) return;
    presetPuesto.current = true;
    setPreset(presetInicialDe(me.role));
  }, [me]);
  const [q, setQ] = useState("");
  // G-16: the provider keeps a window of orders; an admin typing a search may be looking for an
  // old one, so the first non-empty search asks for the whole history (once; idempotent). Sales
  // are capped at 30 days below anyway, well inside the window.
  // Y «Todas» con historial (D-350) pide lo mismo: la ventana del proveedor no llega a agosto.
  useEffect(() => { if ((veTodoElHistorial && (q.trim() || preset === "all")) || (me?.role === "manager" && q.trim())) void ensureDeliveriesSince(null); }, [q, preset, veTodoElHistorial, ensureDeliveriesSince, me?.role]);
  const [view, setView] = useState<"table" | "board">("table");
  const [open, setOpen] = useState<Delivery | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // Bulk selection (#1) + user-chosen columns (#13, persisted per browser).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cols, setCols] = useState<string[]>(DEFAULT_COLUMNS);
  // Lo que la base tiene guardado para esta persona, por rol. `null` = no se pudo leer (o aún no): no se escribe.
  const prefsDeLaBase = useRef<ColumnasPorRol | null>(null);
  // El ORDEN de las columnas, aparte de cuáles se ven (D-332). `null` = la persona no ha reordenado: el canónico.
  // Solo vive en la base: en el navegador nunca hubo un orden que sembrar.
  const [orden, setOrden] = useState<string[] | null>(null);
  const ordenDeLaBase = useRef<ColumnasPorRol>({});
  // El ANCHO de las columnas (D-338), la tercera mitad de la misma fila. `null` = nada guardado: manda el navegador.
  const [anchos, setAnchos] = useState<Record<string, number> | null>(null);
  const anchosDeLaBase = useRef<AnchosPorRol>({});
  // Las PLANTILLAS (D-394), la cuarta mitad: de la persona, no del rol. La `ref` es lo leído (lo que se escribe); el estado,
  // lo que pinta el menú, y solo cambia cuando la base aceptó la escritura.
  const plantillasDeLaBase = useRef<PlantillaDeColumnas[]>([]);
  const [plantillas, setPlantillas] = useState<PlantillaDeColumnas[]>([]);
  // Los FILTROS GUARDADOS (D-440), la quinta mitad: de la persona. La `ref` es lo que se escribe en la base; el estado, lo que
  // pintan las pastillas ★ (y puede venir solo del navegador si la base no contestó).
  const filtrosDeLaBase = useRef<FiltroGuardado[]>([]);
  const [filtrosGuardados, setFiltrosGuardados] = useState<FiltroGuardado[]>([]);
  const [verFiltrosGuardados, setVerFiltrosGuardados] = useState(false);
  const [avisoDeFiltro, setAvisoDeFiltro] = useState<string | null>(null);
  // Los filtros de columna y el orden de la tabla viven AQUÍ desde D-440 (antes, dentro de `OrdersTable`): así se guardan y
  // se vuelven a poner.
  const [vistaTabla, setVistaTabla] = useState<VistaDeTabla>(VISTA_VACIA);
  // La fila se escribe ENTERA y por UN solo sitio, con las cinco mitades tal como están: así guardar una no borra las otras.
  const escribeLaFila = () => guardaColumnas(createClient() as unknown as ClienteDePrefs, me!.id, prefsDeLaBase.current ?? {}, CLAVE_DE_COLUMNAS, ordenDeLaBase.current, anchosDeLaBase.current, plantillasDeLaBase.current, filtrosDeLaBase.current);
  const [showCols, setShowCols] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  // Elegir y aplicar son DOS pasos (D-372): aquí vive lo elegido hasta que se pulsa el botón y se confirma.
  const [fechaEnBloque, setFechaEnBloque] = useState("");
  const [choferEnBloque, setChoferEnBloque] = useState("");
  /** Anular en bloque pide el motivo UNA vez y lo escribe en cada orden. Antes este camino no
   *  mandaba motivo ninguno, así que convivía con «en la ficha es obligatorio» (122). */
  const [bulkCancel, setBulkCancel] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkReasonNote, setBulkReasonNote] = useState("");

  // Managers land on Pending Approval instead of All — that's the queue they
  // actually need to act on. Only applied once per role, on first load, so
  // manually picking a different chip afterward isn't fought.
  const defaultFilterApplied = useRef<UserRole | null>(null);
  useEffect(() => {
    if (!me || defaultFilterApplied.current === me.role) return;
    defaultFilterApplied.current = me.role;
    // Each role lands on the queue it actually acts on first.
    if (me.role === "manager" || me.role === "sales") setFilter(autoApproveAll ? "approved" : "pending");
    else if (me.role === "warehouse") setFilter("approved");
    else if (me.role === "driver") setFilter("ready");
  }, [me?.role]);

  // If every store auto-approves (so the Pending chip is hidden), never leave
  // the board stuck on the now-invisible "pending" filter.
  useEffect(() => {
    if (autoApproveAll && filter === "pending") setFilter("approved");
  }, [autoApproveAll, filter]);

  // Reloads whenever the role changes too (e.g. the local-demo "View as"
  // switcher), so each role shows its own saved columns, defaulting to
  // ROLE_DEFAULT_COLUMNS the first time that role is seen in this browser.
  // Sales is the exception: there's no self-customizing for that role — an
  // admin sets the one fixed list for everyone in Settings, so it's read
  // straight from there (and stays reactive if an admin changes it live).
  useEffect(() => {
    if (!me) return;
    const esVentas = me.role === "sales";
    // Lo del navegador, YA: la pantalla no espera a la base para pintar las columnas de siempre.
    let delNavegador: ColumnasPorRol = {};
    if (esVentas) setCols(columnasDeVentas(settings.sales_columns, defaultColsFor("sales")));
    else {
      try { delNavegador = semillaDelNavegador((k) => localStorage.getItem(k)); } catch { /* sin localStorage, sin semilla */ }
      setCols(columnasDe(me.role, null, delNavegador, defaultColsFor(me.role)).columnas);
    }
    prefsDeLaBase.current = null;
    ordenDeLaBase.current = {};
    anchosDeLaBase.current = {};
    setOrden(null);
    setAnchos(null);
    // Las plantillas: en el demo, las de este navegador; con base, nada hasta leerla.
    plantillasDeLaBase.current = SIN_BASE ? plantillasDelNavegador((k) => { try { return localStorage.getItem(k); } catch { return null; } }, CLAVE_DE_COLUMNAS) : [];
    setPlantillas(plantillasDeLaBase.current);
    // Los filtros guardados: los de este navegador YA (la red, y todo lo que hay en el demo); la base, al leerla, manda.
    const filtrosDeAqui = filtrosDelNavegador((k) => { try { return localStorage.getItem(k); } catch { return null; } }, me.id);
    filtrosDeLaBase.current = [];
    setFiltrosGuardados(filtrosDeAqui);
    if (SIN_BASE) return;
    // Y después la base, que es la que manda (D-330): la elección es de la persona, no del navegador.
    let vivo = true;
    const rol = me.role, yo = me.id;
    void (async () => {
      const supabase = createClient() as unknown as ClienteDePrefs;
      const leido = await leeColumnas(supabase, yo);
      if (!vivo || !leido.leida) return;
      prefsDeLaBase.current = leido.columnas;
      ordenDeLaBase.current = leido.orden;
      anchosDeLaBase.current = leido.anchos;
      setOrden(leido.orden[rol] ?? null);
      setAnchos(leido.anchos[rol] ?? null);
      plantillasDeLaBase.current = leido.plantillas;
      setPlantillas(leido.plantillas);
      filtrosDeLaBase.current = leido.filtros;
      setFiltrosGuardados(filtrosAlEntrar(leido, filtrosDeAqui));
      // Ventas lee la base solo por el ANCHO de sus columnas: cuáles ve sigue saliendo de Ajustes.
      if (leido.hayFila) { if (!esVentas) setCols(columnasDe(rol, leido.columnas, delNavegador, defaultColsFor(rol)).columnas); return; }
      // Sin fila: se siembra UNA vez desde este navegador — nunca durante una suplantación (el navegador es del
      // admin y la sesión, de otra persona), y si no se sabe si la hay, tampoco.
      let suplantando: boolean | null = null;
      try { const e = await (await fetch("/api/impersonate/state")).json() as { como?: string }; suplantando = !!e?.como; } catch { /* no se sabe */ }
      // …y con las columnas, los anchos que este navegador tuviera arrastrados para este rol.
      let anchosDelNavegador: AnchosPorRol = {};
      try { anchosDelNavegador = anchosValidos({ [rol]: JSON.parse(localStorage.getItem(`rtg_colw_orders_${rol}`) ?? "null") }); } catch { /* nada que valga */ }
      if (!vivo || !hayQueSembrar({ baseLeida: true, hayFila: false, suplantando }, delNavegador, anchosDelNavegador)) return;
      prefsDeLaBase.current = delNavegador;
      anchosDeLaBase.current = anchosDelNavegador;
      void escribeLaFila();
    })();
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.role, me?.id, settings.sales_columns]);

  // Revenue/Mile (Roberto): el admin la ve sin tener que buscarla en el selector, y la puede quitar. Va aparte de las
  // columnas guardadas (una marca en el navegador) para no pelear con la carga asíncrona de las preferencias de la base.
  const MARCA_REV_MILE = "rtg_rev_mile_oculta";
  const [revMileOculta, setRevMileOculta] = useState(false);
  useEffect(() => { try { setRevMileOculta(localStorage.getItem(MARCA_REV_MILE) === "1"); } catch { /* ignore */ } }, []);
  const verRevMile = me?.role === "admin" && !revMileOculta;
  const colsQueSeVen = useMemo(() => {
    const sin = cols.filter((k) => k !== "rpm");
    if (!verRevMile) return sin;
    const i = sin.indexOf("fee");
    return i >= 0 ? [...sin.slice(0, i + 1), "rpm", ...sin.slice(i + 1)] : [...sin, "rpm"];
  }, [cols, verRevMile]);
  const alternaRevMile = () => {
    const oculta = !revMileOculta;
    setRevMileOculta(oculta);
    try { localStorage.setItem(MARCA_REV_MILE, oculta ? "1" : "0"); } catch { /* ignore */ }
  };

  const saveCols = (next: string[]) => {
    setCols(next);
    if (!me || me.role === "sales") return;
    // El navegador SIEMPRE: es la red. Y la base, si se pudo leer — si no, no se escribe a ciegas encima de lo que haya.
    try { localStorage.setItem(colsKey(me.role), JSON.stringify(next)); } catch { /* ignore */ }
    if (SIN_BASE || prefsDeLaBase.current === null) return;
    prefsDeLaBase.current = { ...prefsDeLaBase.current, [me.role]: next };
    void escribeLaFila();
  };

  // Reordenar (D-332): flechas en «⚙ Columnas» y, desde D-661, también arrastrando la cabecera; las dos guardan por aquí.
  // `null` = restablecer: se BORRA el orden de este rol en vez de igualarlo al canónico, para que una columna futura entre
  // donde diga el canónico.
  const guardaOrden = (next: string[] | null) => {
    setOrden(next);
    if (!me || me.role === "sales" || SIN_BASE || prefsDeLaBase.current === null) return;
    const todos: ColumnasPorRol = { ...ordenDeLaBase.current };
    if (next) todos[me.role] = next; else delete todos[me.role];
    ordenDeLaBase.current = todos;
    // Y la visibilidad va con él, tal como está: reordenar no la pisa.
    prefsDeLaBase.current = { ...prefsDeLaBase.current, [me.role]: cols };
    void escribeLaFila();
  };
  // El ancho (D-338): la tabla avisa UNA vez, al soltar. Vale para todos los roles, también ventas. Sin base leída no se
  // escribe a ciegas: queda en el navegador, como siempre.
  const guardaAnchos = (next: Record<string, number>) => {
    // Lo que se pinta sigue a lo arrastrado (D-394): si no, aplicar una plantilla con los MISMOS anchos que ya había en
    // `anchos` no cambiaría nada que la tabla viera, y lo arrastrado después se quedaría.
    setAnchos(next);
    if (!me || SIN_BASE || prefsDeLaBase.current === null) return;
    const todos: AnchosPorRol = { ...anchosDeLaBase.current };
    const suyos = anchosDeUnRol(next, ["__id", ...ORDER_COLUMNS.map((c) => c.key)]);
    if (Object.keys(suyos).length) todos[me.role] = suyos; else delete todos[me.role];
    anchosDeLaBase.current = todos;
    void escribeLaFila();
  };
  const ordenDelSelector = ordenEfectivo(ORDER_COLUMNS.map((c) => c.key), orden);
  // La flecha se apaga cuando pulsarla no movería nada (el tope, contando que una visible salta sobre las ocultas).
  const seMueve = (clave: string, delta: -1 | 1) => mueveColumna(ordenDelSelector, clave, delta, cols).join() !== ordenDelSelector.join();

  // PLANTILLAS (D-394). El dueño: «add template in columns … so if they change it and then want to go back to the old one
  // they can». Una plantilla es la foto de lo que se ve: columnas, orden y anchos. Aplicarla pone EXACTAMENTE esa foto, y
  // «Por defecto» (`null`) pone lo que trae la app para el rol: sus columnas, el orden canónico y los anchos de partida.
  const claveDeAnchos = (rol: UserRole) => `rtg_colw_orders_${rol}`;
  const aplicaPlantilla = (p: PlantillaDeColumnas | null) => {
    if (!me || me.role === "sales") return;
    const r = p ? aplicaEnOrdenes(p, ORDER_COLUMNS.map((c) => c.key)) : { visibles: defaultColsFor(me.role), orden: null, anchos: {} };
    setCols(r.visibles);
    setOrden(r.orden);
    setAnchos(r.anchos);
    // El navegador, como siempre (la red de D-330 y los anchos de `useColWidthMap`): el demo lo lee al recargar.
    try { localStorage.setItem(colsKey(me.role), JSON.stringify(r.visibles)); localStorage.setItem(claveDeAnchos(me.role), JSON.stringify(r.anchos)); } catch { /* ignore */ }
    if (SIN_BASE || prefsDeLaBase.current === null) return;
    // Las tres mitades de ESTE rol, en una escritura; los otros roles y las plantillas, tal como se leyeron.
    prefsDeLaBase.current = { ...prefsDeLaBase.current, [me.role]: r.visibles };
    const ordenes: ColumnasPorRol = { ...ordenDeLaBase.current };
    if (r.orden) ordenes[me.role] = r.orden; else delete ordenes[me.role];
    ordenDeLaBase.current = ordenes;
    const anchosTodos: AnchosPorRol = { ...anchosDeLaBase.current };
    if (Object.keys(r.anchos).length) anchosTodos[me.role] = r.anchos; else delete anchosTodos[me.role];
    anchosDeLaBase.current = anchosTodos;
    void escribeLaFila();
  };
  // Dónde van las plantillas de Órdenes: la cuarta mitad de la misma fila, o el navegador en el demo.
  const destinoDePlantillas = {
    sinBase: SIN_BASE,
    guardaEnElNavegador: (lista: PlantillaDeColumnas[]) => localStorage.setItem(claveDePlantillasEnElNavegador(CLAVE_DE_COLUMNAS), JSON.stringify(lista)),
    baseLeida: prefsDeLaBase.current !== null,
    filaCon: (lista: PlantillaDeColumnas[]) => valorDeColumnas({ visibles: prefsDeLaBase.current ?? {}, orden: ordenDeLaBase.current, anchos: anchosDeLaBase.current, plantillas: lista, filtros: filtrosDeLaBase.current }),
    escribe: async (lista: PlantillaDeColumnas[]) => {
      const antes = plantillasDeLaBase.current;
      plantillasDeLaBase.current = lista;
      const ok = await escribeLaFila();
      if (!ok) plantillasDeLaBase.current = antes;
      return ok;
    },
  };
  const cambiaPlantillas = async (lista: PlantillaDeColumnas[], crece: boolean): Promise<string | null> => {
    const problema = await persistePlantillas(lista, crece, destinoDePlantillas, t);
    if (problema) return problema;
    plantillasDeLaBase.current = lista;
    setPlantillas(lista);
    return null;
  };
  const guardaPlantillaActual = (nombre: string) => {
    if (!me) return Promise.resolve(null);
    // Los anchos que se VEN: `anchos` si hay (la base, una plantilla o lo último arrastrado); si no, lo que la tabla lee del
    // navegador, que es lo que pinta con `anchos` a `null`.
    let anchosQueSeVen: Record<string, number> = anchos ?? {};
    if (!anchos) { try { anchosQueSeVen = anchosDeUnRol(JSON.parse(localStorage.getItem(claveDeAnchos(me.role)) ?? "null")); } catch { /* ninguno */ } }
    const r = guardaPlantilla(plantillasDeLaBase.current, nombre, { v: cols, o: orden ?? undefined, a: anchosQueSeVen });
    return r.ok ? cambiaPlantillas(r.lista, true) : Promise.resolve(textoDelRechazo(r.motivo, t));
  };
  const borraPlantillaGuardada = (nombre: string) => cambiaPlantillas(borraPlantilla(plantillasDeLaBase.current, nombre), false);

  // FILTROS GUARDADOS (D-440). El dueño: «create cuztomizable filters that the user sorts different columns and that stays as
  // a filter». Qué se guarda, cómo se aplica y qué se ignora lo decide `lib/filtros-guardados`; aquí solo dónde se guarda.
  const destinoDeFiltros = {
    sinBase: SIN_BASE,
    guardaEnElNavegador: (lista: FiltroGuardado[]) => localStorage.setItem(claveDeFiltrosEnElNavegador(me!.id), JSON.stringify(lista)),
    baseLeida: prefsDeLaBase.current !== null,
    filaCon: (lista: FiltroGuardado[]) => valorDeColumnas({ visibles: prefsDeLaBase.current ?? {}, orden: ordenDeLaBase.current, anchos: anchosDeLaBase.current, plantillas: plantillasDeLaBase.current, filtros: lista }),
    escribe: async (lista: FiltroGuardado[]) => {
      const antes = filtrosDeLaBase.current;
      filtrosDeLaBase.current = lista;
      const ok = await escribeLaFila();
      if (!ok) filtrosDeLaBase.current = antes;
      return ok;
    },
  };
  const estadoDeOrdenes = { pastilla: filter, preset, vista: vistaTabla, lang };
  /** Guarda la lista nueva y dice qué pasó. Lo que no quedó en ningún sitio no se pinta. */
  const cambiaFiltrosGuardados = async (lista: FiltroGuardado[], crece: boolean, hecho: string): Promise<RespuestaDeFiltro> => {
    const r = await persisteFiltros(lista, crece, destinoDeFiltros, t);
    if (r.guardado === "no") return { texto: r.texto ?? "", mal: true };
    setFiltrosGuardados(lista);
    return r.texto ? { texto: r.texto, mal: true } : { texto: hecho, mal: false };
  };
  const guardaFiltroActual = (nombre: string, conPastilla: boolean) => {
    const r = guardaFiltro(filtrosGuardados, nombre, fotoDeOrdenes(estadoDeOrdenes, conPastilla));
    return r.ok ? cambiaFiltrosGuardados(r.lista, true, t(`Saved “${nombre}”.`, `Guardado «${nombre}».`)) : Promise.resolve({ texto: textoDelRechazoDeFiltro(r.motivo, t), mal: true });
  };
  // Actualizar: la foto de ahora con el mismo nombre; la pastilla, solo si el guardado ya la guardaba.
  const actualizaFiltroGuardado = (nombre: string) => {
    const antes = filtroLlamado(filtrosGuardados, nombre);
    if (!antes) return Promise.resolve({ texto: textoDelRechazoDeFiltro("no-existe", t), mal: true });
    const r = guardaFiltro(filtrosGuardados, antes.n, fotoDeOrdenes(estadoDeOrdenes, antes.f !== undefined));
    return r.ok ? cambiaFiltrosGuardados(r.lista, true, t(`Updated “${antes.n}”.`, `Actualizado «${antes.n}».`)) : Promise.resolve({ texto: textoDelRechazoDeFiltro(r.motivo, t), mal: true });
  };
  const renombraFiltroGuardado = (viejo: string, nuevo: string) => {
    const r = renombraFiltro(filtrosGuardados, viejo, nuevo);
    return r.ok ? cambiaFiltrosGuardados(r.lista, true, t(`Renamed to “${nuevo}”.`, `Renombrado a «${nuevo}».`)) : Promise.resolve({ texto: textoDelRechazoDeFiltro(r.motivo, t), mal: true });
  };
  const borraFiltroGuardado = (nombre: string) => cambiaFiltrosGuardados(borraFiltro(filtrosGuardados, nombre), false, t(`Deleted “${nombre}”.`, `Borrado «${nombre}».`));

  // «⚙ Columnas» se cierra con un clic fuera o con Escape (D-275); antes solo con su botón.
  // El contenedor envuelve botón y menú: pulsar el botón con el menú abierto lo cierra, y marcar
  // casillas no.
  const colsRef = useRef<HTMLDivElement>(null);
  useCierraAlSalir(showCols, () => setShowCols(false), () => [colsRef.current]);

  // Keyboard shortcuts (#12): "n" new order, "/" focus search, "Esc" clear.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
      if (typing) {
        if (e.key === "Escape") (el as HTMLInputElement).blur();
        return;
      }
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key.toLowerCase() === "n" && me && canCreate(me)) { e.preventDefault(); setCreating(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [me]);

  // Deep-link: /?order=<id> (e.g. from a notification) opens that order.
  const orderParam = searchParams.get("order");
  useEffect(() => {
    if (!orderParam || !ready) return;
    const found = deliveries.find((d) => d.id === orderParam);
    if (found) setOpen(found);
    // Clear the param so re-navigating to the same order works again.
    router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderParam, ready, deliveries]);

  // Everything this person can see, before the stage chip / preset narrow it
  // further — the "All" count and every stage chip's count come from this,
  // not the full company-wide `deliveries`, so the numbers on the chips
  // always match what actually shows up in the table below them.
  // Ventas tenía aquí un tope de búsqueda de 30 días: desde D-392 nadie fuera de admin y logística
  // busca antes de ayer, así que ese tope ya no decidía nada y se fue.
  /**
   * Las dos listas de la pantalla (D-313). La decisión —quién ve qué, y qué corta la ventana de
   * fechas— vive en `ordenesVisibles`, no aquí: la pestaña de factura pendiente necesita una lista
   * distinta de la normal, y dos listas parecidas escritas en dos sitios acaban discrepando.
   *
   * `visibles` es la de siempre y de ella salen «Todas» y las cuentas por etapa (con las atrasadas
   * dentro, D-407); `conPendientes` es la de «Factura pendiente»: lo abierto con cualquier fecha y lo
   * entregado de ayer en adelante, para todos (D-407, D-465).
   */
  // D-744: lo tecleado se difiere (React `useDeferredValue`): el campo responde al instante y el filtrado de toda la
  // empresa corre cuando el teclado para, no en cada pulsación.
  const qDiferida = useDeferredValue(q);
  const { visibles: visible, conPendientes, atrasadas, alcancePendientes, alcanceLista } = useMemo(
    () => ordenesVisibles(deliveries, {
      me,
      teaching,
      veTodoElHistorial,
      busqueda: qDiferida,
      reglas: settings.order_type_rules ?? {},
      tiendas: settings.stores,
      // Almacén solo ve lo de sus tiendas, también aquí (antes era solo en su cola).
      tiendasDeAlmacen: me?.role === "warehouse" ? tiendasDeAlmacen(me.store, settings.stores) : [],
      // Ventas con «Mañana» ve las de todos para mañana (D-588, `esMananaDeTodos`); con «Todas» y «Hoy», lo de siempre.
      chip: preset,
    }),
    [deliveries, qDiferida, me, teaching, veTodoElHistorial, settings.order_type_rules, settings.stores, preset],
  );
  // Y en ese caso la tabla lleva las columnas de la tabla de paradas de «Ruta de hoy», no las suyas. La ficha de una ajena
  // no se abre: lo decide `puedeAbrirLaOrden` (D-544) en la puerta de la ficha (`OrderModalLazy`), que avisa y la cierra.
  const mananaDeTodos = mananaDeTodosParaVentas(me, preset);

  // ¿Pasa el chip de fechas («Todas / Hoy / Mañana») que está pulsado? Lo usan la lista Y las cuentas por etapa
  // (D-357): el dueño vio «Programadas 9» con «Hoy» pulsado y una sola fila. Las cuentas dicen lo que la lista va a
  // enseñar, o no dicen nada.
  // D-744: estable entre renders; antes era una función nueva en cada uno, y con ella cada fila volvía a calcularse.
  const esUrgente = useCallback((d: Delivery) => {
    const cutoff = me?.role === "manager" ? settings.manager_pending_cutoff
      : me?.role === "sales" ? settings.sales_pending_cutoff
      : null;
    return isPendingUrgent(d, cutoff);
  }, [me?.role, settings.manager_pending_cutoff, settings.sales_pending_cutoff]);

  const pasaElPreset = useCallback((d: Delivery): boolean => {
    // La búsqueda filtra DENTRO del periodo elegido (Roberto, ayuda bbad5235, 2026-12-09: con «Today» salían órdenes de
    // todas las fechas). D-1213 la había hecho global; ahora lo global es «All» o el botón «Search all dates» del aviso.
    if (preset === "today" && !isToday(d.delivery_date)) return false;
    if (preset === "tomorrow" && !isTomorrow(d.delivery_date)) return false;
    if (preset === "overdue" && !isOverdue(d)) return false;
    // A draft has no driver either, but it isn't waiting for one — nobody
    // has submitted it. It was showing up as work to schedule.
    if (preset === "unassigned" && !awaitingDriver(d)) return false;
    if (preset === "mine" && orderOwner(d) !== me?.id) return false;
    return true;
  }, [preset, me?.id]);

  // Las cuentas y las filas salen de la MISMA función de `lib` y de las mismas tres listas (D-384):
  // antes eran dos `useMemo` escritos aquí, y cada pastilla con lista propia tenía que acordarse de
  // contar sobre la lista de la que listaba. Cómo cuenta cada una —la normal por el chip de fecha
  // (D-357), factura pendiente y «Outdated» por el chip solo estando dentro (D-380)— está allí.
  // «Llegó» (D-NEXT): lo que llegó de otra tienda a las mías. Admin y logística ven todas las tiendas; los demás, la suya
  // y su grupo (`tiendasDeAlmacen`, el mismo corte que Recepción de almacén).
  const llegadas = useMemo(() => {
    if (!me) return [];
    const todas = me.role === "admin" || me.role === "logistics";
    return ordenesQueLlegaron(deliveries, {
      reglas: settings.order_type_rules ?? {},
      misTiendas: todas ? null : tiendasDeAlmacen(me.store, settings.stores),
    });
  }, [deliveries, me, settings.order_type_rules, settings.stores]);
  const listas = useMemo(() => ({ visibles: visible, conPendientes, atrasadas, llegadas }), [visible, conPendientes, atrasadas, llegadas]);
  const counts = useMemo(
    () => cuentasDeOrdenes(listas, filter, pasaElPreset, settings.order_type_rules ?? {}),
    [listas, filter, pasaElPreset, settings.order_type_rules],
  );

  const rows = useMemo(
    // The board shows every stage as its own column, so ignore the stage chip there.
    () => filasDeOrdenes(listas, view === "board" || qDiferida.trim() ? PASTILLA_TODAS : filter, pasaElPreset, settings.order_type_rules ?? {}),
    [listas, filter, view, pasaElPreset, settings.order_type_rules, qDiferida],
  );

  // Lo que una solicitud de ayuda dirá de esta pantalla (D-901): vista, fechas, etapa, y qué hay abierto encima. La
  // ficha de la orden se nombra sola (`OrderModal`).
  useContextoDeAyuda("entregas", contextoDeEntregas({
    etapa: filter, preset, vista: view, buscando: !!q.trim(), seleccionadas: selected.size, importando: importing, columnasAbiertas: showCols,
  }));

  const presets: { id: Preset; en: string; es: string }[] = [
    { id: "all", en: "All", es: "Todas" },
    { id: "today", en: "Today", es: "Hoy" },
    { id: "tomorrow", en: "Tomorrow", es: "Mañana" },
  ];

  const motivos = useMemo(() => motivosDeAnulacion(settings), [settings]);

  if (!me) return null;

  // Qué pastillas hay, en qué orden y cuál está encendida lo decide `pastillasDeOrdenes` (D-313). Se calcula aquí y no dentro
  // del JSX porque un filtro guardado (D-440) necesita saber qué pastillas tiene este rol antes de poner la suya.
  const pastillas = pastillasDeOrdenes({
    etapas: filterStagesFor(me.role),
    todasAprueban: autoApproveAll,
    cuentas: counts,
    filtro: filter,
    // «Outdated» sale para todos desde D-404, con lo que cada uno ve. «Factura pendiente»
    // sale con 0 a quien no tiene tienda, para que dentro lea por qué (D-404).
    pendientesSinTienda: alcancePendientes.tipo === "sin-tienda",
  });
  const nombreDePastilla = (key: string) => key === PASTILLA_TODAS
    ? t("All", "Todas")
    : key === PESTANA_DOCUMENTO_PENDIENTE
      ? t("Invoice Pending", "Factura pendiente")
      : key === PESTANA_ATRASADAS
        ? t("Outdated", "Expiradas")
        : key === PESTANA_FECHA_PENDIENTE
          ? t("Pending Delivery Date", "Fecha pendiente")
          : key === PESTANA_LLEGO
            ? t("Arrived", "Llegó")
            // Roberto (2026-12-15): en las pastillas, mayúscula solo en la primera letra de cada palabra («Pend Mat»).
            : enTitulo(stageShort(key, lang));
  // Aplicar un filtro guardado: lo que se pueda, tal cual; lo que no, fuera y dicho. Pulsar el encendido lo apaga: quita los
  // filtros de columna y el orden, como pulsar la pastilla de etapa encendida vuelve a «Todas» (D-313).
  const aplicaGuardado = (g: FiltroGuardado, encendido: boolean) => {
    if (encendido) { setVistaTabla(VISTA_VACIA); setAvisoDeFiltro(null); return; }
    const r = aplicaFiltroGuardado(g, {
      columnas: ["__id", ...ORDER_COLUMNS.map((c) => c.key)],
      visibles: ["__id", ...cols],
      pastillas: pastillas.map((p) => p.key),
      lang,
    });
    if (r.pastilla !== null) setFilter(r.pastilla);
    if (r.preset !== null) setPreset(r.preset as Preset);
    setVistaTabla(r.vista);
    const nombreDe = (k: string) => {
      const col = ORDER_COLUMNS.find((c) => c.key === k);
      if (col) return lang === "es" ? col.es : col.en;
      return pastillas.some((p) => p.key === k) || STAGES.some((s) => s.key === k) ? nombreDePastilla(k) : k;
    };
    setAvisoDeFiltro(r.avisos.length ? `★ ${g.n}: ` + textoDeLoIgnorado(r.avisos, t, nombreDe) : null);
  };

  // Who gets the checkbox column.
  //
  // Kept to the roles that dispatch work. Sales had it for a single action
  // (submit for approval) — a whole column of screen for one button — and
  // accounting had it for approve / cancel / set-date, which are decisions
  // worth making one order at a time rather than eight at once.
  //
  // Drivers and warehouse never had it: every control in the bulk bar is
  // gated to office roles, so the column would select rows nothing could
  // then act on.
  //
  // The bar's own buttons are gated to the same roles, so this is the single
  // switch — nothing below can be reached without it.
  const bulkCapable = ["admin", "manager", "logistics"].includes(me.role);

  // ---- Bulk actions (#1) ----
  const toggle = (id: string) =>
    setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // «Todas» son las que la tabla enseña tras SUS filtros de columna (D-576); antes era `rows`, que no los conoce,
  // y desmarcar vaciaba la selección entera, ocultas incluidas.
  const toggleAll = (idsVisibles: string[]) => setSelected((prev) => alternaTodasLasVisibles(prev, idsVisibles));
  const chosen = rows.filter((r) => selected.has(r.id));

  /**
   * Un cambio en bloque de fecha o de chofer: se elige, se PREGUNTA con el número y una muestra, y solo entonces se hace
   * (D-372). Antes el `<input type="date">` aplicaba en su `onChange`, o sea al elegir el día, y el 2026-09-23 eso cambió
   * la fecha de 162 órdenes de golpe, 110 de ellas ya entregadas. Las entregadas y anuladas ya no entran: `reparteParaElBloque`.
   */
  const cambioEnBloque = async (accion: { en: string; es: string }, parche: Partial<Delivery>, hecho: (n: number) => { en: string; es: string }) => {
    const { entran, saltadas } = reparteParaElBloque(chosen);
    if (!entran.length) {
      notify(t(`Nothing to change: all ${chosen.length} selected are delivered or canceled.`, `Nada que cambiar: las ${chosen.length} seleccionadas están entregadas o anuladas.`));
      return;
    }
    const pregunta = preguntaDelBloque({ accion, entran, saltadas, etiqueta: (d) => orderLabel(d), etiquetaDeEtapa: stageLabel });
    if (!(await confirmAction(t(pregunta.en, pregunta.es), { danger: false, confirmLabel: t("Apply", "Aplicar") }))) return;
    setBulkBusy(true);
    for (const d of entran) await updateDelivery(d.id, parche);
    setBulkBusy(false);
    const fin = hecho(entran.length);
    notify(t(fin.en, fin.es));
    setSelected(new Set());
  };

  const bulkAssignDriver = (driver: string) => cambioEnBloque(
    { en: `Assign these orders to ${driver}?`, es: `¿Asignar estas órdenes a ${driver}?` },
    { assigned_driver: driver },
    (n) => ({ en: `Assigned ${n} order(s) to ${driver}`, es: `${n} orden(es) asignadas a ${driver}` }));

  const bulkSetDate = async (date: string) => {
    // Un día pasado no se agenda (D-532): «que no se pueda agendar orden a dias pasados».
    if (fechaDeEntregaPasada(date)) { notify(t(AVISO_FECHA_PASADA.en, AVISO_FECHA_PASADA.es)); return; }
    // Ni domingo ni un año imposible (D-658), sin caso especial: la tanda no lleva casilla ni motivo.
    const problemaDeLaFecha = problemaAlAgendar(date, null, { rol: me?.role });
    if (problemaDeLaFecha) { const m = textoDelProblema(problemaDeLaFecha, me?.role, { sinCasilla: true }); notify(t(m.en, m.es)); return; }
    // La tanda es de gerente, admin y logística; si algún día llega a quien no asigna y la pone para hoy, se pregunta (`same-day`).
    if (pideConfirmarMismoDia(date, null, { rol: me?.role }) && !(await preguntaMismoDia(confirmAction, t))) return;
    return cambioEnBloque(
    { en: `Set the delivery date to ${date}?`, es: `¿Fijar la fecha de entrega en ${date}?` },
    { delivery_date: date },
    (n) => ({ en: `Set delivery date on ${n} order(s)`, es: `Fecha de entrega fijada en ${n} orden(es)` }));
  };

  /** Se enseña el botón si hay algo en la selección que este rol pueda anular desde su etapa; lo que
   *  no se pueda lo rechazará la base orden por orden, como cualquier otra tanda. La dueñez cuenta para ventas, que anula
   *  SU orden hasta «Listo» (D-656, 191; D-663, 192). */
  const puedeAnularAlgoDeLaSeleccion = chosen.some((d) => puedeAnular(me.role, d.stage, esSuyaParaAnular(d, me)));

  /** En bloque el resumen tapa el aviso de cada orden. Al admin se le dice dentro el motivo de la última que no se movió. */
  const motivoDelBloque = () => {
    let motivo = "";
    return { alFallar: (m: string) => { motivo = m; }, porQueNo: () => (motivo && adminPasaSinDatos(me.role) ? `. ${motivo}` : "") };
  };

  const bulkStage = async (to: "pending" | "approved" | "canceled", extra?: Partial<Delivery>, nota?: string) => {
    if (!chosen.length) return;
    setBulkBusy(true);
    // Las que se quedan por la factura, nombradas en el resumen (D-399): el aviso de cada una lo pisa este.
    const sinFactura = resumenSinFactura(chosen, to, settings.order_type_rules, orderLabel, lang, me.role);
    const sinTienda = resumenSinTienda(chosen, to, settings.order_type_rules, orderLabel, lang, me.role);
    const { alFallar, porQueNo } = motivoDelBloque();
    let ok = 0;
    for (const d of chosen) { if (await setStage(d.id, to, nota, extra, undefined, { alFallar })) ok++; }
    setBulkBusy(false);
    notify(t(`${ok} of ${chosen.length} order(s) updated`, `${ok} de ${chosen.length} orden(es) actualizadas`) + sinFactura + sinTienda + porQueNo());
    setSelected(new Set());
  };

  // Admin-only shortcut for onboarding: close a backlog of orders that were
  // already delivered in real life before the system existed. Jumps the whole
  // selection straight to Delivered (skipping picked-up etc.) and stamps each
  // order's history with who did it, so it's a traceable manual close.
  const bulkMarkDelivered = async () => {
    if (!chosen.length) return;
    const list = chosen.slice(0, 8).map((d) => `#${orderLabel(d)}`).join(", ") + (chosen.length > 8 ? "…" : "");
    const ok = await confirmAction(t(
      `Mark ${chosen.length} order(s) as Delivered?\n\n${list}\n\nUse this to close orders already delivered before the system was in place. Each order's history will show you marked it delivered.`,
      `¿Marcar ${chosen.length} orden(es) como Entregadas?\n\n${list}\n\nUsa esto para cerrar órdenes ya entregadas antes de tener el sistema. El historial de cada orden mostrará que tú la marcaste como entregada.`,
    ), { danger: false, confirmLabel: t("Mark delivered", "Marcar entregadas") });
    if (!ok) return;
    setBulkBusy(true);
    const sinFactura = resumenSinFactura(chosen, "delivered", settings.order_type_rules, orderLabel, lang, me.role);
    const sinTienda = resumenSinTienda(chosen, "delivered", settings.order_type_rules, orderLabel, lang, me.role);
    const { alFallar, porQueNo } = motivoDelBloque();
    let done = 0;
    for (const d of chosen) {
      const note = t(
        `Admin ${me.full_name} marked this delivered (closed during system onboarding)`,
        `El administrador ${me.full_name} la marcó como entregada (cierre durante la implementación del sistema)`,
      );
      if (await setStage(d.id, "delivered", note, undefined, undefined, { alFallar })) done++;
    }
    setBulkBusy(false);
    notify(t(`${done} of ${chosen.length} order(s) marked delivered`, `${done} de ${chosen.length} orden(es) marcadas como entregadas`) + sinFactura + sinTienda + porQueNo());
    setSelected(new Set());
  };

  // Admin-only: force any status on the selection, skipping the normal workflow
  // steps. One confirmation for the whole batch, and every order records the
  // override in its own activity history so it's never a silent change.
  const bulkOverride = async (to: Stage) => {
    if (!to || !chosen.length) return;
    const label = stageLabel(to, lang);
    const list = chosen.slice(0, 8).map((d) => `#${orderLabel(d)}`).join(", ") + (chosen.length > 8 ? "…" : "");
    const ok = await confirmAction(t(
      `Override ${chosen.length} order(s) to "${label}"?\n\n${list}\n\nThis skips the normal workflow steps. Each order's history will record the override.`,
      `¿Forzar ${chosen.length} orden(es) a "${label}"?\n\n${list}\n\nEsto omite los pasos normales del flujo. El historial de cada orden registrará el cambio.`,
    ), { danger: true, confirmLabel: t("Override", "Forzar") });
    if (!ok) return;
    setBulkBusy(true);
    const sinFactura = resumenSinFactura(chosen, to, settings.order_type_rules, orderLabel, lang, me.role);
    const sinTienda = resumenSinTienda(chosen, to, settings.order_type_rules, orderLabel, lang, me.role);
    const { alFallar, porQueNo } = motivoDelBloque();
    let done = 0;
    for (const d of chosen) {
      const note = t(
        `Status overridden ${stageLabel(d.stage, lang)} → ${label} by ${me.full_name}`,
        `Estado forzado ${stageLabel(d.stage, lang)} → ${label} por ${me.full_name}`,
      );
      if (await setStage(d.id, to, note, undefined, undefined, { alFallar })) done++;
    }
    setBulkBusy(false);
    notify(t(`${done} of ${chosen.length} order(s) set to ${label}`, `${done} de ${chosen.length} orden(es) a ${label}`) + sinFactura + sinTienda + porQueNo());
    setSelected(new Set());
  };

  const exportSelected = () => {
    if (!chosen.length) return;
    const headers = deliveryColumns(chosen[0]).map(([h]) => h).concat("Stage");
    const data = chosen.map((d) => deliveryColumns(d).map(([, v]) => v).concat(d.stage));
    downloadCSV(`deliveries_selected_${todayISO()}.csv`, toCSV(headers, data));
  };

  const exportCSV = () => {
    if (!rows.length) return;
    const headers = deliveryColumns(rows[0]).map(([h]) => h).concat("Stage");
    const data = rows.map((d) => deliveryColumns(d).map(([, v]) => v).concat(d.stage));
    downloadCSV(`deliveries_${todayISO()}.csv`, toCSV(headers, data));
  };

  // ---- Solo de pantalla (vista previa de diseño): el punto de color de las pastillas y la tabla vacía ----
  // El color de cada etapa es el de su pastilla `.sema` (`STAGES`), pasado como variable CSS: la hoja lo usa para el punto
  // de la pastilla de filtro, así la pastilla de arriba y la de la fila dicen lo mismo con el mismo color.
  /** «PEND MAT» → «Pend Mat»: solo para las pastillas de arriba; la píldora de la fila sigue igual. */
  function enTitulo(s: string): string { return s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()); }
  const esEtapa = (key: string) => STAGES.some((s) => s.key === key);
  const colorDeEtapa = (key: string): React.CSSProperties | undefined =>
    esEtapa(key) ? ({ ["--etapa" as string]: stageInfo(key).color } as React.CSSProperties) : undefined;
  const presetActual = presets.find((p) => p.id === preset);
  const etiquetaDelPreset = presetActual
    ? (presetActual.id === "all" ? t("All dates", "Todas las fechas") : t(presetActual.en, presetActual.es))
    : null;
  // La tabla vacía dice POR QUÉ está vacía y ofrece la salida, en vez de una línea gris. Los botones hacen exactamente lo
  // que ya hacen la ✕ del buscador, el chip «Todas» de fechas y la pastilla «Todas» de etapa; nada nuevo.
  // «Factura pendiente» sin tienda conserva su texto de siempre (D-404): ahí la tabla no pasa `vacio`.
  const vacioDeOrdenes = filter === PESTANA_DOCUMENTO_PENDIENTE && alcancePendientes.tipo === "sin-tienda" ? undefined : (
    <div className="entregas-vacio" data-tabla-vacia role="status">
      <b>
        {q.trim()
          ? t(`Nothing matches “${q.trim()}”`, `Nada coincide con «${q.trim()}»`)
          : t("No orders match this view.", "No hay órdenes en esta vista.")}
      </b>
      <span>
        {q.trim()
          ? (preset !== "all" && etiquetaDelPreset
            ? t(`Searching only in ${etiquetaDelPreset.toLowerCase()}. Search all dates, or clear the search.`, `Se busca solo en ${etiquetaDelPreset.toLowerCase()}. Busque en todas las fechas, o borre la búsqueda.`)
            : t("Check the number or name, or clear the search to see every order again.", "Revise el número o el nombre, o borre la búsqueda para volver a verlas todas."))
          : preset !== "all" && etiquetaDelPreset
            ? (filter === PASTILLA_TODAS
              ? t(`No orders for ${(etiquetaDelPreset ?? "").toLowerCase()}. Other days may have some.`,
                `No hay órdenes para ${(etiquetaDelPreset ?? "").toLowerCase()}. Puede haber en otros días.`)
              : t(`Nothing in ${nombreDePastilla(filter)} for ${(etiquetaDelPreset ?? "").toLowerCase()}. Other days may have some.`,
                `Nada en ${nombreDePastilla(filter)} para ${(etiquetaDelPreset ?? "").toLowerCase()}. Puede haber en otros días.`))
            : filter === PASTILLA_TODAS
              ? t("There are no orders to show yet.", "Todavía no hay órdenes que enseñar.")
              : t("No order is in this stage right now.", "Ahora mismo no hay ninguna orden en esta etapa.")}
      </span>
      <span className="entregas-vacio-acciones">
        {q.trim() && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQ("")}>✕ {t("Clear search", "Borrar la búsqueda")}</button>}
        {preset !== "all" && <button type="button" className="btn btn-ghost btn-sm" data-buscar-todas-las-fechas onClick={() => setPreset("all")}>{q.trim() ? t("Search all dates", "Buscar en todas las fechas") : t("Show all dates", "Ver todas las fechas")}</button>}
        {!q.trim() && filter !== PASTILLA_TODAS && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setFilter(PASTILLA_TODAS); setPreset((antes) => presetAlElegirPastilla(PASTILLA_TODAS, antes, "all")); }}>
            {t("Show every stage", "Ver todas las etapas")}
          </button>
        )}
      </span>
    </div>
  );

  return (
    <>
      <div className="entregas-ordenes" data-vista={view}>
      {/* Vista previa de diseño (rama design/entregas-preview), versión compacta: UNA fila arriba con el título, el
          buscador, tabla o tablero, las fechas y las acciones; lo que se usa poco (Excel, PDF, CSV, Importar) va en el
          menú «Más ▾». Así la tabla empieza más arriba y caben más filas. Estilos en `entregas.css`. */}
      <div className="page-head entregas-cabecera">
        <h2>{t("Orders", "Órdenes")} <span className="count-tag">{rows.length}</span></h2>
        {/* Con su «✕» para borrar (D-546). */}
        <BuscadorConBorrar
          ref={searchRef}
          maxWidth={260}
          placeholder={t("Search…  (press / )", "Buscar…  (tecla / )")}
          valor={q}
          onValor={setQ}
        />
        {view === "table" && (
          <button type="button" className={"btn btn-ghost btn-sm" + (verFiltrosGuardados ? " on" : "")} data-abre-filtros-guardados
            aria-expanded={verFiltrosGuardados} onClick={() => setVerFiltrosGuardados((v) => !v)}>
            ★ {t("Save filter", "Guardar filtro")}{filtrosGuardados.length ? ` (${filtrosGuardados.length})` : ""}
          </button>
        )}
        <div className="entregas-vistas">
          <div className="viewtoggle">
            <button className={"vt " + (view === "table" ? "on" : "")} onClick={() => setView("table")}>☰ {t("Table", "Tabla")}</button>
            <button className={"vt " + (view === "board" ? "on" : "")} onClick={() => setView("board")}>▦ {t("Board", "Tablero")}</button>
          </div>
          {/* All / Today rides with the view switch — both answer "what am I
              looking at", so they belong on the same line. */}
          <div className="viewtoggle">
            {presets.map((p) => (
              <button key={p.id} className={"vt " + (preset === p.id ? "on" : "")} onClick={() => setPreset(p.id)}>
                {t(p.en, p.es)}
              </button>
            ))}
          </div>
        </div>
        <div className="entregas-acciones">
          {/* Column picking is an office habit. Sales get a fixed list set by
              an admin, and a driver has one job on a phone — the button was
              just taking room from the list. */}
          {view === "table" && !["sales", "driver"].includes(me.role) && (
            <div ref={colsRef} style={{ position: "relative" }}>
              <button className="btn btn-ghost" aria-label={t("Columns", "Columnas")} onClick={() => setShowCols((s) => !s)}>⚙ <span className="entregas-rotulo">{t("Columns", "Columnas")}</span></button>
              {showCols && (
                <div className="col-menu">
                  <div className="col-menu-head">
                    <b>{t("Show and order columns", "Mostrar y ordenar columnas")}</b>
                    <button className="notif-clear" onClick={() => saveCols(defaultColsFor(me.role))}>{t("Reset", "Restablecer")}</button>
                    {orden && <button className="notif-clear" onClick={() => guardaOrden(null)}>{t("Reset order", "Restablecer orden")}</button>}
                  </div>
                  <PlantillasDeColumnas plantillas={plantillas} onAplicar={aplicaPlantilla} onGuardar={guardaPlantillaActual} onBorrar={borraPlantillaGuardada} t={t} />
                  {ordenDelSelector.map((k) => ORDER_COLUMNS.find((c) => c.key === k)!).map((c) => (!columnaVisiblePara(c, me.role) ? null : 
                    <div key={c.key} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <label className="col-opt" style={{ flex: 1 }}>
                      <input
                        type="checkbox"
                        checked={c.key === "rpm" ? verRevMile : cols.includes(c.key)}
                        onChange={() => c.key === "rpm" ? alternaRevMile() : saveCols(cols.includes(c.key) ? cols.filter((k) => k !== c.key) : [...cols, c.key])}
                      />
                      {lang === "es" ? c.es : c.en}
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!seMueve(c.key, -1)} aria-label={t(`Move ${c.en} up`, `Subir ${c.es}`)} onClick={() => guardaOrden(mueveColumna(ordenDelSelector, c.key, -1, cols))}>↑</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!seMueve(c.key, 1)} aria-label={t(`Move ${c.en} down`, `Bajar ${c.es}`)} onClick={() => guardaOrden(mueveColumna(ordenDelSelector, c.key, 1, cols))}>↓</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Data exports (Excel / PDF report / CSV) and Import are admin-only. Se usan poco: van juntas en «Más ▾»
              (el menú de acciones de la ficha, D-497), con el mismo `title` y el mismo apagado sin filas que tenían. */}
          {me.role === "admin" && (
            <MenuDeAcciones rotulo={t("More", "Más")} className="btn btn-ghost" opciones={[
              { id: "excel", texto: `📊 ${t("Excel", "Excel")}`, titulo: t("Excel grouped by employee, collapsible", "Excel agrupado por empleado, colapsable"),
                deshabilitada: rows.length ? null : t("No orders in this view", "No hay órdenes en esta vista"),
                alPulsar: () => { exportExcelByEmployee(rows, users, lang).catch((e: unknown) => alert(t("Could not load the Excel exporter: ", "No se pudo cargar el exportador de Excel: ") + ((e as { message?: string })?.message || ""))); } },
              { id: "pdf", texto: `🖨 ${t("PDF", "PDF")}`, deshabilitada: rows.length ? null : t("No orders in this view", "No hay órdenes en esta vista"),
                alPulsar: () => exportPDFByEmployee(rows, users, lang) },
              { id: "csv", texto: `⬇ ${t("CSV", "CSV")}`, deshabilitada: rows.length ? null : t("No orders in this view", "No hay órdenes en esta vista"),
                alPulsar: exportCSV },
              { id: "importar", texto: `⬆ ${t("Import", "Importar")}`, titulo: t("Bulk-create orders from a CSV file", "Crear órdenes en masa desde un archivo CSV"),
                alPulsar: () => setImporting(true) },
            ]} />
          )}
          {canCreate(me) && (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>+ {t("New order", "Nueva orden")}</button>
          )}
        </div>
      </div>

      <div className="filters filters-oneline entregas-etapas">
        {view === "table" && (
          <>
            {/* Qué pastillas hay, en qué orden y cuál está encendida lo decide `pastillasDeOrdenes`
                (D-313): «Todas» la primera —antes no existía y volver a verlas todas era volver a
                pulsar la encendida, que nadie descubre—, las etapas del rol, y la de «Factura
                pendiente» (D-310) al final, solo si hay algo o si se está en ella. */}
            {pastillas.map((p) => (
              <button
                key={p.key}
                className={"chip " + (p.clase ? p.clase + " " : "") + (p.activa ? "on" : "")}
                data-etapa={p.key}
                data-punto={esEtapa(p.key) ? "" : undefined}
                style={colorDeEtapa(p.key)}
                onClick={() => {
                  // Pulsar la encendida vuelve a «Todas» (D-313), y de ahí sale la clave que de
                  // verdad queda puesta. El chip de FECHA lo decide `presetAlElegirPastilla`
                  // (D-380): solo las pestañas de factura pendiente y «Outdated» lo mueven, y solo a «Todas».
                  const queda = p.activa ? PASTILLA_TODAS : p.key;
                  setFilter(queda);
                  setPreset((antes) => presetAlElegirPastilla(queda, antes, "all"));
                }}
              >
                {nombreDePastilla(p.key)} <span className="cnt">{p.cuenta}</span>
              </button>
            ))}
            {/* Los filtros guardados de esta persona (D-440), detrás de las fijas y con su ★: se distinguen de ellas. Se
                encienden cuando lo que se ve es exactamente lo que guardan. */}
            {filtrosGuardados.map((g) => {
              const encendido = coincideConLaVista(g, estadoDeOrdenes);
              return (
                <button key={"★" + g.n} className={"chip chip-guardado" + (encendido ? " on" : "")} data-filtro-guardado={g.n}
                  title={t(`Saved filter: tap to apply “${g.n}”`, `Filtro guardado: pulse para aplicar «${g.n}»`)}
                  onClick={() => aplicaGuardado(g, encendido)}>
                  ★ {g.n}
                </button>
              );
            })}
          </>
        )}
      </div>
      {view === "table" && avisoDeFiltro && (
        <div className="hint filtro-aviso" role="status" data-aviso-filtro>
          {avisoDeFiltro} <button type="button" className="notif-clear" onClick={() => setAvisoDeFiltro(null)} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
      )}
      {view === "table" && verFiltrosGuardados && (
        <FiltrosGuardados lista={filtrosGuardados} onGuardar={guardaFiltroActual} onActualizar={actualizaFiltroGuardado}
          onRenombrar={renombraFiltroGuardado} onBorrar={borraFiltroGuardado} onCerrar={() => setVerFiltrosGuardados(false)} t={t} />
      )}

      {view === "table" && chosen.length > 0 && (
        <div className="bulk-bar entregas-lote">
          <b>{chosen.length} {t("selected", "seleccionadas")}</b>
          <span style={{ flex: 1 }} />
          {me.role === "admin" && (
            <select value={choferEnBloque} disabled={bulkBusy} onChange={(e) => setChoferEnBloque(e.target.value)} style={{ width: "auto" }}>
              <option value="">🚚 {t("Assign driver…", "Asignar chofer…")}</option>
              {driverNames(users).map((n) => <option key={n} value={n}>{n}</option>)}
              {choferesTemporales(settings.route_buckets, users).map((n) => <option key={n} value={n}>{n} {t("(temp)", "(temporal)")}</option>)}
            </select>
          )}
          {/* Elegir no aplica: aplicar es este botón, y pregunta antes (D-372). */}
          {me.role === "admin" && choferEnBloque && (
            <button className="btn btn-primary btn-sm" disabled={bulkBusy}
              onClick={async () => { await bulkAssignDriver(choferEnBloque); setChoferEnBloque(""); }}>
              {t(`Assign to ${choferEnBloque}…`, `Asignar a ${choferEnBloque}…`)}
            </button>
          )}
          {me.role === "admin" && (
            <select
              defaultValue=""
              disabled={bulkBusy}
              title={t("Force any status, skipping the workflow", "Forzar cualquier estado, omitiendo el flujo")}
              onChange={(e) => { const v = e.target.value as Stage; e.target.value = ""; if (v) bulkOverride(v); }}
              style={{ width: "auto" }}
            >
              <option value="">⚡ {t("Override status…", "Forzar estado…")}</option>
              {STAGES.map((s) => <option key={s.key} value={s.key}>{stageLabel(s.key, lang)}</option>)}
            </select>
          )}
          {canCreate(me) && (
            <button className="btn btn-ghost btn-sm" disabled={bulkBusy} onClick={() => bulkStage("pending")}>{t("Submit for approval", "Enviar a aprobación")}</button>
          )}
          {["manager", "admin", "logistics"].includes(me.role) && (
            <button className="btn btn-green btn-sm" disabled={bulkBusy} onClick={() => bulkStage("approved")}>{t("Approve", "Aprobar")}</button>
          )}
{/* Anular en bloque: el motivo se pide UNA vez para toda la selección y se escribe en cada
              orden. Logística ya no lo ve — veía el botón y la base le rechazaba la escritura (122). */}
          {puedeAnularAlgoDeLaSeleccion && !bulkCancel && (
            <button className="btn btn-danger btn-sm" disabled={bulkBusy} onClick={() => { setBulkCancel(true); setBulkReason(""); setBulkReasonNote(""); }}>{t("Cancel", "Cancelar")}</button>
          )}
          {puedeAnularAlgoDeLaSeleccion && bulkCancel && (
            <>
              <select value={bulkReason} disabled={bulkBusy} style={{ width: "auto" }} onChange={(e) => { setBulkReason(e.target.value); setBulkReasonNote(""); }}>
                <option value="">{t("Cancellation reason…", "Motivo de anulación…")}</option>
                {motivos.map((r) => <option key={r.key} value={r.key}>{t(r.en, r.es)}</option>)}
              </select>
              {pideTextoLibre(bulkReason, motivos) && (
                <input style={{ width: 220 }} value={bulkReasonNote} disabled={bulkBusy} onChange={(e) => setBulkReasonNote(e.target.value)} placeholder={t("Say why (required)", "Escriba por qué (obligatorio)")} />
              )}
              <button className="btn btn-ghost btn-sm" disabled={bulkBusy} onClick={() => setBulkCancel(false)}>{t("Back", "Atrás")}</button>
              <button
                className="btn btn-danger btn-sm"
                disabled={bulkBusy || !!faltaParaAnular(bulkReason, bulkReasonNote, motivos, lang)}
                onClick={async () => {
                  if (!(await confirmAction(t(`Cancel ${chosen.length} selected order(s)?`, `¿Anular ${chosen.length} orden(es) seleccionada(s)?`), { danger: true, confirmLabel: t("Cancel orders", "Anular órdenes") }))) return;
                  // La nota del evento es el motivo legible, como en la ficha: es también el que lleva el aviso a la oficina
                  // cuando anula un vendedor (D-656).
                  const anulacion = { canceled_reason: bulkReason, canceled_reason_note: bulkReasonNote.trim() || null };
                  await bulkStage("canceled", anulacion, motivoDeAnulacion(anulacion, motivos, lang));
                  setBulkCancel(false);
                }}
              >{t("Confirm cancel", "Confirmar anulación")}</button>
            </>
          )}
          {me.role === "admin" && (
            <button className="btn btn-green btn-sm" disabled={bulkBusy} onClick={bulkMarkDelivered} title={t("Close orders already delivered before the system (onboarding)", "Cerrar órdenes ya entregadas antes del sistema (implementación)")}>✅ {t("Mark delivered", "Marcar entregadas")}</button>
          )}
          {(me.role === "manager" || me.role === "admin" || me.role === "logistics") && (
            <label style={{ margin: 0, display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }} title={t("Set delivery date on all selected", "Fijar fecha de entrega en las seleccionadas")}>
              📅
              <input type="date" value={fechaEnBloque} min={minFechaDeEntrega()} disabled={bulkBusy} onChange={(e) => setFechaEnBloque(e.target.value)} max={maxFechaDeEntrega()} style={{ width: "auto", padding: "4px 6px" }} />
            </label>
          )}
          {/* Igual que el chofer: la fecha elegida no se aplica hasta pulsar, y entonces se pregunta (D-372). */}
          {(me.role === "manager" || me.role === "admin" || me.role === "logistics") && fechaEnBloque && (
            <button className="btn btn-primary btn-sm" disabled={bulkBusy}
              onClick={async () => { await bulkSetDate(fechaEnBloque); setFechaEnBloque(""); }}>
              {t(`Set date ${fechaEnBloque}…`, `Fijar fecha ${fechaEnBloque}…`)}
            </button>
          )}
          {/* 373: juntar órdenes del mismo cliente, dirección y fecha (admin y logística). */}
          <JuntarOrdenes key={chosen.map((d) => d.id).join(",")} marcadas={chosen} onListo={() => setSelected(new Set())} />
          {me.role === "admin" && <button className="btn btn-ghost btn-sm" disabled={bulkBusy} onClick={exportSelected}>⬇ {t("Export", "Exportar")}</button>}
          <button className="btn btn-sm entregas-lote-cerrar" onClick={() => setSelected(new Set())} aria-label={t("Clear selection", "Quitar la selección")} title={t("Clear selection", "Quitar la selección")}>✕</button>
        </div>
      )}

      {/* Gerente y ventas ven solo su tienda y su grupo; los demás, solo al buscar (D-405). Sin tienda,
          ninguna, y se dice por qué con el MISMO alcance que cortó la lista (D-237, D-396, D-404). */}
      {alcanceLista.tipo === "sin-tienda" && (
        <div className="card" data-ordenes-sin-tienda style={{ marginBottom: 8 }}>
          <p className="hint" style={{ margin: 0 }}>
            🏬 {q.trim()
              ? t("No store assigned: the search finds only your store's orders. Ask an admin to assign your store in Users.",
                "Sin tienda asignada: la búsqueda encuentra solo órdenes de su tienda. Pida a un admin que se la asigne en Usuarios.")
              : t("No store assigned: Orders shows only your store's orders. Ask an admin to assign your store in Users.",
                "Sin tienda asignada: Órdenes enseña solo las órdenes de su tienda. Pida a un admin que se la asigne en Usuarios.")}
          </p>
        </div>
      )}
      {ready ? (
        view === "board" ? (
          <OrdersBoard rows={rows} onOpen={setOpen} />
        ) : (
          <OrdersTable
            rows={rows}
            resizeKey={`orders_${me.role}`}
            anchos={anchos}
            onAnchos={guardaAnchos}
            onOpen={setOpen}
            // «Factura pendiente» es solo de la tienda propia y su grupo (D-404): sin tienda, ninguna, y
            // se dice por qué, como el Panel (D-396). Un campo vacío no amplía lo que se ve (D-237).
            empty={filter === PESTANA_DOCUMENTO_PENDIENTE && alcancePendientes.tipo === "sin-tienda"
              ? t("🏬 No store assigned: Invoice pending shows only your store's orders. Ask an admin to assign your store in Users.",
                "🏬 Sin tienda asignada: Factura pendiente enseña solo las órdenes de su tienda. Pida a un admin que se la asigne en Usuarios.")
              : t("No orders match this view.", "No hay órdenes en esta vista.")}
            vacio={vacioDeOrdenes}
            visible={mananaDeTodos ? [...COLUMNAS_DE_MANANA_PARA_VENTAS] : colsQueSeVen}
            orden={me?.role === "sales" ? null : orden}
            // The checkbox column only earns its space for roles that have a
            // bulk action in the bar above (approve, cancel, reassign, set a
            // date, export). A driver has none, so it was pure clutter.
            selectable={bulkCapable}
            // Phones: one collapsed card per order, opened with the chevron.
            collapsible
            porTienda={filter === PESTANA_DOCUMENTO_PENDIENTE}
            tiendasPrimero={tiendasDeQuienMira(me)}
            vista={vistaTabla}
            onVista={setVistaTabla}
            selected={selected}
            onToggle={toggle}
            onToggleAll={toggleAll}
            // Arrastrar cabeceras (D-661): quien tiene «⚙ Columnas» (no ventas ni chofer), con el mismo guardado que las flechas.
            onMoverColumna={!["sales", "driver"].includes(me.role) ? (clave, destino) => guardaOrden(colocaColumna(ordenDelSelector, clave, destino)) : undefined}
            isUrgent={esUrgente}
          />
        )
      ) : (
        <div className="empty">{t("Loading…", "Cargando…")}</div>
      )}
      </div>

      {open && <OrderModal me={me} existing={open} startEditing={false} onClose={() => setOpen(null)} />}
      {creating && <OrderModal me={me} existing={null} startEditing onClose={() => setCreating(false)} />}
      {importing && <ImportOrdersModal onClose={() => setImporting(false)} />}
    </>
  );
}
