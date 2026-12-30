"use client";

import { notaDeArrastre, planDeFechaDelRelevo } from "@/lib/relevo-fechas";
import { puestoEn, type Numeracion } from "@/lib/mover-parada";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ctx, type AccionDelAviso, type DataState, type OpcionesDelAviso } from "@/lib/data-provider";
import { crearAlmacenDeUbicaciones, UbicacionesDeChoferesCtx } from "@/lib/ubicaciones-de-choferes";
import type { Delivery, DriverAvailability, DriverIncident, DriverLocation, DriverShift, EstadoAutoDeRuta, OrderEvent, Profile, Settings, Stage } from "@/lib/types";
import { claveDeRutaAuto } from "@/lib/auto-optimiza-la-ruta";
import { type AppNotification, notificationsForStage } from "@/lib/notifications";
import { canTransition, puedeAnular } from "@/lib/constants";
import { facturasQueAvanzan, NOTA_MATERIAL_LLEGO, porQueNoSeProgramaSinMaterial } from "@/lib/pendiente-de-material";
import { faltaParaAprobarLaSO } from "@/lib/formulario-nuevo-borrador";
import { esSuyaParaAnular } from "@/lib/ordenes-visibles";
import { borrarOrden, puedeBorrar } from "@/lib/deshacer-y-borrar";
import { changedFieldsNote, orderOwner, todayISO } from "@/lib/utils";
import { diaAlMarcarEntregada, loQueSeVacia, marcaLaOficina } from "@/lib/dia-de-la-entrega";
import { hoyCentral } from "@/lib/hoy-central";
import { nextOrderCode } from "@/lib/order-code";
import { usePrefs } from "@/lib/prefs";
import { avisoNoVaANingunSitio, escrituraQueNoVaANingunSitio } from "@/lib/order-sites";
import { avisoSinFactura, escrituraSinFactura } from "@/lib/factura-obligatoria";
import { adminPasaSinDatos, leDetiene, LoQueQuedoSinPoner, MS_DEL_AVISO } from "@/lib/admin-sin-bloqueos";
import { escrituraSinTienda, origenDeLaCopia } from "@/lib/required";
import { faltaParaAnular, motivosDeAnulacion } from "@/lib/cancel-reasons";
import { deviceId } from "@/lib/device-id";
import { avisosDeRestaurar, CAMPOS_DE_LA_ANULACION, escrituraDeRestaurar, notaDeRestaurar, planDeRestaurar, puedeRestaurar } from "@/lib/restaurar-orden";
import { DEMO_USERS, demoDeliveries, demoEvents, demoNotifications, demoSettings, uid } from "@/lib/demo-data";
import { alJuntar, alRepartir, cambiosDelReparto, validaReparto, avisoDePartirSola, cargasAlGuardar, copiaParaLaCarga, hermanasDe, madreAlPartir, parteEnCadena, restosParaPartir, siguienteLetra } from "@/lib/cargas-partidas";
import { alActivar, alDeshacer, entraEnElCamion, notaDelRelevoYaRecogido, pasosDelRelevo as pasosDeLaFamilia, pasosParaVer, porQueNoSeActiva, porQueNoSeRecoge, primerDiaDelPasoB, puedeGestionarRelevo, relevoParaElAviso, TEXTO_NO_SE_ACTIVA } from "@/lib/relevo";
import { codigoDeDevolucion, filaDeLaDevolucion, mensajeDeDevolucion, notaEnLaOriginal, problemaDeLaDevolucion, puedeIniciarDevolucion } from "@/lib/devolucion";
import { capacidadDelChofer } from "@/lib/agregar-material-avisos";
import { palletsDeLaOrden } from "@/lib/pallets";
import { orderLabel } from "@/lib/utils";
import { notaDeJuntada, porQueNoSeJuntan, puedeJuntarOrdenes, resultadoDeJuntar } from "@/lib/juntar-ordenes";
import { notaDeReprogramacion } from "@/lib/reprogramar-orden";
import { problemaAlAgendar, textoDelProblema } from "@/lib/dia-de-entrega";
import { conTelefonoEstandar } from "@/lib/telefono-de-la-orden";
import { alPartir, ETAPAS_PARA_PARTIR as ETAPAS_DE_PARTIR, hayQuePartirla } from "./intertienda-cliente";
import { ETAPAS_PARA_TOMAR, facturaParaBuscar, notaAlTomar, numerosDeFactura, sePuedeBuscar, sePuedeTomar, type OrdenParaTomar } from "@/lib/tomar-orden";

// ============================================================
// LOCAL DEMO MODE — no backend. Everything is kept in the browser
// (localStorage) so the app is fully usable offline. Same UI, same
// useData() contract as the Supabase-backed DataProvider.
// ============================================================

// Bump this suffix whenever the seed shape changes so existing browsers
// auto-reseed with the richer sample data on next load.
const LS_KEY = "rtg_deliveries_local_v14";

interface Store {
  settings: Settings;
  users: Profile[];
  deliveries: Delivery[];
  events: OrderEvent[];
  notifications: AppNotification[];
  availability: DriverAvailability[];
  shifts: DriverShift[];
  incidents: DriverIncident[];
}

function seed(): Store {
  const settings = demoSettings();
  const deliveries = demoDeliveries(settings);
  return { settings, users: DEMO_USERS, deliveries, events: demoEvents(deliveries), notifications: demoNotifications(deliveries), availability: [], shifts: [], incidents: [] };
}

function load(): Store {
  if (typeof window === "undefined") return seed();
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as Store;
  } catch {
    /* corrupt — reseed */
  }
  const s = seed();
  window.localStorage.setItem(LS_KEY, JSON.stringify(s));
  return s;
}

export function resetLocalData() {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(LS_KEY, JSON.stringify(seed()));
    window.location.reload();
  }
}

export function LocalDataProvider({ children, me }: { children: React.ReactNode; me: Profile }) {
  const [store, setStore] = useState<Store>(() => (typeof window === "undefined" ? seed() : { settings: seed().settings, users: DEMO_USERS, deliveries: [], events: [], notifications: [], availability: [], shifts: [], incidents: [] }));
  const { lang } = usePrefs();
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mirror of `store` that is updated SYNCHRONOUSLY on every write.
  //
  // setStore() is async: React doesn't re-render until the current task yields,
  // so a caller doing several mutations in a row (a bulk action looping over
  // `await setStage(...)`) would read the same stale state every iteration and
  // each write would clobber the last — only the final order would stick.
  // Every mutation reads from this ref instead, so sequential writes compose.
  const storeRef = useRef<Store>(store);

  const commit = useCallback((next: Store) => {
    storeRef.current = next;
    setStore(next);
    if (typeof window !== "undefined") window.localStorage.setItem(LS_KEY, JSON.stringify(next));
  }, []);

  // Load from localStorage on mount (client only).
  useEffect(() => {
    const s = load();
    storeRef.current = s;
    setStore(s);
    setReady(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LS_KEY) return;
      const fresh = load();
      storeRef.current = fresh;
      setStore(fresh);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /** Apply a change to the freshest store and persist it. */
  const persist = useCallback((next: Store) => commit(next), [commit]);

  // D-861: el aviso puede llevar UN botón (p. ej. «Deshacer» tras reprogramar) y quedarse más rato (`ms`).
  const [accionDelAviso, setAccionDelAviso] = useState<AccionDelAviso | null>(null);
  const avisaTalCual = useCallback((msg: string, opciones?: OpcionesDelAviso) => {
    setToast(msg);
    setAccionDelAviso(opciones?.accion ?? null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => { setToast(""); setAccionDelAviso(null); }, opciones?.ms ?? 2600);
  }, []);
  // Lo que el admin dejó sin poner al aprobar, avanzar o entregar (`admin-sin-bloqueos`): sale pegado al aviso siguiente.
  const sinPoner = useRef<LoQueQuedoSinPoner | null>(null);
  sinPoner.current ??= new LoQueQuedoSinPoner();
  const notify = useCallback((msg: string, opciones?: OpcionesDelAviso) => {
    const falta = sinPoner.current?.toma(lang);
    if (falta) avisaTalCual(`${msg}. ${falta}`, { ...opciones, ms: Math.max(opciones?.ms ?? 0, MS_DEL_AVISO) });
    else avisaTalCual(msg, opciones);
  }, [avisaTalCual, lang]);
  /** Tras una escritura del admin que salió bien: se apunta lo que quedó sin poner y, si hay algo, se dice ya. */
  const anotaSinPoner = useCallback((etiqueta: string, faltas: readonly { en: string; es: string }[], callado = false) => {
    sinPoner.current?.apunta(etiqueta, faltas);
    if (faltas.length && !callado) avisaTalCual(sinPoner.current?.texto(lang) ?? "", { ms: MS_DEL_AVISO });
  }, [avisaTalCual, lang]);
  // Como el proveedor real: el mismo aviso, y su texto a quien llamó.
  const avisaTambienA = useCallback((alFallar?: (motivo: string) => void) => (msg: string) => { avisaTalCual(msg); alFallar?.(msg); }, [avisaTalCual]);

  const addEvent = (s: Store, deliveryId: string, kind: string, note?: string): OrderEvent[] => [
    { id: uid(), delivery_id: deliveryId, kind, note: note ?? null, created_by: me.id, created_at: new Date().toISOString() },
    ...s.events,
  ];

  // Fan a stage change out to the people who need to act next.
  const addNotifs = (
    s: Store,
    args: { stage: Stage; order_no: number | null; order_code?: string | null; delivery_id: string; creatorId: string | null; reason?: string | null; etiqueta?: string | null; faltanPasos?: boolean },
  ): AppNotification[] => {
    const seeds = notificationsForStage({ ...args, actorId: me.id, actorRole: me.role, users: s.users });
    const now = new Date().toISOString();
    const fresh = seeds.map((seed) => ({ ...seed, id: uid(), read: false, created_at: now }));
    return [...fresh, ...s.notifications];
  };

  // ---- Intertienda Customer (346): como el proveedor real, la orden que pasa por la tienda que vende se parte sola al
  // aprobarse (`alPartir`, con las mismas reglas), con los dos eventos del relevo. Sin cambio, devuelve `s` tal cual.
  const conLaPartidaDeLaTienda = useCallback((s: Store, id: string): Store => {
    const fila = s.deliveries.find((c) => c.id === id);
    if (!fila) return s;
    const hermanas = s.deliveries.filter((x) => x.id !== id && x.order_no === fila.order_no && !!x.is_training === !!fila.is_training);
    if (!hayQuePartirla(fila, hermanas, s.settings.order_type_rules, s.settings.stores ?? [])) return s;
    const ahora = new Date().toISOString();
    const r = alPartir(fila, s.settings.order_type_rules, s.settings.stores ?? [], { id: uid(), ahora, creador: me.id, hoy: todayISO() });
    if (!r) return s;
    const a = { ...fila, ...r.madre, updated_at: ahora } as Delivery;
    const paso = r.paso;
    let next: Store = { ...s, deliveries: [paso, ...s.deliveries.map((c) => (c.id === id ? a : c))] };
    next = { ...next, events: addEvent(next, id, "edited", `Intertienda Customer: this order is now step ${orderLabel(a)} (${fila.pickup_name} -> ${a.delivery_name}); step ${orderLabel(paso)} (${paso.pickup_name} -> ${paso.delivery_name}) is picked up after step A arrives`) };
    next = { ...next, events: addEvent(next, paso.id, "created", `Intertienda Customer: step ${orderLabel(paso)}: ${paso.pickup_name} -> ${paso.delivery_name}`) };
    return next;
  }, [me]);

  const addDelivery = useCallback<DataState["addDelivery"]>(async (dIn, opts) => {
    const notify = avisaTambienA(opts?.alFallar);
    const d = conTelefonoEstandar(dIn); // como el proveedor real (D-630)
    const s = storeRef.current;
    // Same write guard as the real provider (D-276).
    const choqueAlCrear = escrituraQueNoVaANingunSitio(undefined, d, s.settings.order_type_rules, s.settings.stores);
    if (choqueAlCrear.length) { notify(avisoNoVaANingunSitio(choqueAlCrear, "en")); return null; }
    // Same invoice guard as the real provider (D-399).
    const sinFacturaAlCrear = escrituraSinFactura(undefined, d, s.settings.order_type_rules);
    if (leDetiene(me.role, sinFacturaAlCrear)) { notify(avisoSinFactura(sinFacturaAlCrear, "en")); return null; }
    const sinTiendaAlCrear = escrituraSinTienda(undefined, d, s.settings.order_type_rules, origenDeLaCopia(d, s.deliveries));
    if (leDetiene(me.role, sinTiendaAlCrear)) { notify(avisoSinFactura(sinTiendaAlCrear, "en")); return null; }
    const nextNo = s.deliveries.reduce((m, x) => Math.max(m, x.order_no), 1000) + 1;
    const now = new Date().toISOString();
    const row: Delivery = {
      ...seedRow(nextNo),
      ...d,
      id: uid(),
      // Split loads (#1001b) pass in the original's order_no + order_code.
      order_no: d.order_no ?? nextNo,
      order_code: d.order_code ?? nextOrderCode(s.deliveries.map((x) => x.order_code), new Date()),
      // created_by is always the actual actor — a non-sales creator assigning
      // the order to a rep (OrderModal's Sales Rep picker) sets assigned_sales_rep
      // instead, which is what orderOwner() resolves for own-orders visibility.
      created_by: me.id,
      created_at: now,
      updated_at: now,
    } as Delivery;
    let next: Store = { ...s, deliveries: [row, ...s.deliveries], events: addEvent(s, row.id, "created") };
    if (row.stage && row.stage !== "draft") {
      next = { ...next, notifications: addNotifs(next, { stage: row.stage, order_no: row.order_no, order_code: row.order_code, delivery_id: row.id, creatorId: orderOwner(row) }) };
    }
    persist(conLaPartidaDeLaTienda(next, row.id));
    if (adminPasaSinDatos(me.role)) anotaSinPoner(orderLabel(row), [...sinFacturaAlCrear, ...sinTiendaAlCrear]);
    return row;
  }, [me, persist, avisaTambienA, anotaSinPoner, conLaPartidaDeLaTienda]);

  const updateDelivery = useCallback<DataState["updateDelivery"]>(async (id, patchCrudo) => {
    const patch = conTelefonoEstandar(patchCrudo); // como el proveedor real (D-630)
    const s = storeRef.current;
    // Same write guard as the real provider (D-276).
    const choqueAlEditar = escrituraQueNoVaANingunSitio(s.deliveries.find((c) => c.id === id), patch, s.settings.order_type_rules, s.settings.stores);
    if (choqueAlEditar.length) { notify(avisoNoVaANingunSitio(choqueAlEditar, "en")); return false; }
    const sinFacturaAlEditar = escrituraSinFactura(s.deliveries.find((c) => c.id === id), patch, s.settings.order_type_rules);
    if (leDetiene(me.role, sinFacturaAlEditar)) { notify(avisoSinFactura(sinFacturaAlEditar, "en")); return false; }
    const sinTiendaAlEditar = escrituraSinTienda(s.deliveries.find((c) => c.id === id), patch, s.settings.order_type_rules);
    if (leDetiene(me.role, sinTiendaAlEditar)) { notify(avisoSinFactura(sinTiendaAlEditar, "en")); return false; }
    // Pending Material (392), como el proveedor real y la base.
    const sinMaterial = porQueNoSeProgramaSinMaterial(s.deliveries.find((c) => c.id === id), patch);
    if (sinMaterial) { notify(sinMaterial.en); return false; }
    // La MISMA nota que el proveedor de verdad (D-372): «Delivery Date: 2026-09-20 → 2026-12-25». El demo la escribía
    // vacía, así que el historial del incidente no se podía ni mirar aquí — y esta pantalla existe justo para mirarla.
    const antes = s.deliveries.find((c) => c.id === id) as unknown as Record<string, unknown> | undefined;
    const despues: Store = {
      ...s,
      deliveries: s.deliveries.map((c) => (c.id === id ? { ...c, ...patch, updated_at: new Date().toISOString() } : c)),
      events: addEvent(s, id, "edited", antes ? changedFieldsNote(antes, patch as Record<string, unknown>) || undefined : undefined),
    };
    // Intertienda Customer (346): si toca la tienda, el tipo, el recogedor o el cliente de una orden aprobada, se parte sola.
    const tocaLaTienda = ["stage", "store", "pickup_name", "order_type", "delivery_name"].some((k) => k in patch);
    persist(tocaLaTienda ? conLaPartidaDeLaTienda(despues, id) : despues);
    // Como el proveedor real (D-640): si ya no cabe en el camión de su chofer, se parte sola. Por referencia: `partirCarga`
    // se declara más abajo.
    await parteSiNoCabeRef.current?.(id, antes as unknown as Delivery | undefined, patch);
    return true;
  }, [me, persist, notify, conLaPartidaDeLaTienda]);   // `me` en las dependencias: `addEvent` firma con `me.id` (D-373)
  const parteSiNoCabeRef = useRef<((id: string, antes: Delivery | undefined, patch: Partial<Delivery>) => Promise<void>) | null>(null);

  // Auto-optimizar al asignar (348): el demo tiene las dos cosas en memoria, así que siempre está activo.
  const hayAutoOptimizar = true;
  const [estadoAutoDeRutas, setEstadoAutoDeRutas] = useState<ReadonlyMap<string, EstadoAutoDeRuta>>(() => new Map());

  // Igual que el real: marca las paradas puestas a mano, sin tocar el orden.
  const fijaParadas = useCallback<DataState["fijaParadas"]>(async (ids, fija) => {
    const aFijar = new Set(ids);
    if (aFijar.size === 0) return true;
    const s = storeRef.current;
    persist({
      ...s,
      deliveries: s.deliveries.map((c) => (aFijar.has(c.id) ? { ...c, route_fixed: fija, updated_at: new Date().toISOString() } : c)),
    });
    return true;
  }, [persist]);

  const marcaAutoDeRuta = useCallback<DataState["marcaAutoDeRuta"]>(async (dia, lane, estado, datos) => {
    const clave = claveDeRutaAuto(dia, lane);
    setEstadoAutoDeRutas((m) => {
      const previo = m.get(clave);
      return new Map(m).set(clave, {
        estado,
        huella: datos?.huella !== undefined ? datos.huella : (previo?.huella ?? null),
        intentos: (previo?.intentos ?? 0) + (datos?.sumaIntento ? 1 : 0),
        nota: datos?.nota !== undefined ? datos.nota : (previo?.nota ?? null),
      });
    });
    return true;
  }, []);

  // Renumber a route's stops (see the real provider) — one local write, so the
  // whole new sequence lands at once.
  const reorderStops = useCallback<DataState["reorderStops"]>(async (orderedIds, loadNoById, loadAuto, desde = 0, pickupSeqById) => {
    const s = storeRef.current;
    const seqById = new Map(orderedIds.map((id, i) => [id, puestoEn(desde, i)]));
    persist({
      ...s,
      deliveries: s.deliveries.map((c) =>
        seqById.has(c.id)
          ? {
              ...c,
              route_seq: seqById.get(c.id)!,
              ...(loadNoById ? { load_no: loadNoById[c.id] ?? null } : {}),
              ...(pickupSeqById ? { pickup_seq: pickupSeqById[c.id] ?? null } : {}),
              ...(loadAuto === undefined ? {} : { load_auto: loadAuto }),
              updated_at: new Date().toISOString(),
            }
          : c),
    });
    return true;
  }, [persist]);

  // ---- Las cargas de una orden (D-452, 157): el demo hace en memoria lo que `partir_carga`, `reparte_cargas` y
  // `juntar_cargas` hacen en la base, con la MISMA copia (`copiaParaLaCarga`) y las mismas reglas de pallets y letra.
  const partirCarga = useCallback<DataState["partirCarga"]>(async (id, resto) => {
    const s = storeRef.current;
    const madre = s.deliveries.find((c) => c.id === id);
    const cambio = madre ? madreAlPartir(madre, resto) : null;
    const letra = madre ? siguienteLetra(hermanasDe(s.deliveries, madre)) : null;
    if (!madre || !cambio || !letra) { notify("That load can't be split."); return null; }
    const ahora = new Date().toISOString();
    const hija = copiaParaLaCarga(madre, { id: uid(), letra, resto, ahora, creador: me.id });
    const total = palletsDeLaOrden(madre);
    const etiqueta = `#${orderLabel({ ...madre, order_suffix: cambio.order_suffix ?? null })}`;
    let next: Store = { ...s, deliveries: [hija, ...s.deliveries.map((c) => (c.id === id ? { ...c, ...cambio, updated_at: ahora } : c))] };
    next = { ...next, events: addEvent(next, id, "edited", `Split at planning: ${total - resto} of ${total} pallets stay as ${etiqueta}; ${resto} pallets go to #${orderLabel(hija)}`) };
    next = { ...next, events: addEvent(next, hija.id, "created", `Split of ${etiqueta} at planning: ${resto} pallets`) };
    persist(next);
    return hija.id;
  }, [me, persist, notify]);
  /** D-640, la misma regla que el proveedor real (`cargasAlGuardar`), con `partirCarga` del demo en cadena. */
  const parteSiNoCabe = useCallback(async (id: string, antes: Delivery | undefined, patch: Partial<Delivery>) => {
    const settings = storeRef.current.settings;
    const capacidadDe = (chofer: string) => capacidadDelChofer(chofer, settings);
    const cargas = cargasAlGuardar(antes, patch, capacidadDe, me.role);
    if (!antes || !cargas.length) return;
    const chofer = String({ ...antes, ...patch }.assigned_driver ?? "").trim();
    const nuevas = await parteEnCadena(partirCarga, id, restosParaPartir(cargas.map((pallets) => ({ pallets }))));
    notify(avisoDePartirSola({ orden: orderLabel(antes), chofer, capacidad: capacidadDe(chofer), cargas, nacidas: nuevas.length }).en);
  }, [me, partirCarga, notify]);
  parteSiNoCabeRef.current = parteSiNoCabe;
  /** Sin base en el modo local: la reentrega se registra con `borradorDeReentrega` (el modal lo sabe por `teaching`). */
  const reentregaComoCarga = useCallback<DataState["reentregaComoCarga"]>(async () => null, []);
  const reparteCargas = useCallback<DataState["reparteCargas"]>(async (idA, idB, palletsA) => {
    const s = storeRef.current;
    const a = s.deliveries.find((c) => c.id === idA), b = s.deliveries.find((c) => c.id === idB);
    const r = a && b && a.order_no === b.order_no ? alRepartir(a, b, palletsA) : null;
    if (!a || !b || !r) { notify("Those loads can't be re-split."); return false; }
    const ahora = new Date().toISOString();
    persist({ ...s, deliveries: s.deliveries.map((c) => (c.id === a.id ? { ...c, ...r.a, updated_at: ahora } : c.id === b.id ? { ...c, ...r.b, updated_at: ahora } : c)) });
    return true;
  }, [persist, notify]);
  const editarCargas = useCallback<DataState["editarCargas"]>(async (lista, extra) => {
    // Partir otra carga o quitar una (366): el mismo orden que `editar_cargas` en la base: juntar, repartir, partir.
    if (extra && (extra.quitar.length || extra.nuevas.length)) {
      const masNuevas = extra.nuevas.reduce((n, x) => n + x, 0);
      for (const q of extra.quitar) if (!(await juntarCargasRef.current?.(lista[0].id, q))) return false;
      const reparto = lista.map((x, i) => ({ id: x.id, pallets: i === 0 ? x.pallets + masNuevas : x.pallets }));
      const s0 = storeRef.current;
      const cambios = new Map(cambiosDelReparto(reparto.map((x) => s0.deliveries.find((c) => c.id === x.id)!).filter(Boolean), reparto.map((x) => x.pallets)).map((c) => [c.id, c.cambio]));
      if (cambios.size) persist({ ...s0, deliveries: s0.deliveries.map((c) => (cambios.has(c.id) ? { ...c, ...cambios.get(c.id) } : c)) });
      for (const n of extra.nuevas) if (!(await partirCarga(lista[0].id, n))) return false;
      return true;
    }
    const s = storeRef.current;
    const cargas = lista.map((x) => s.deliveries.find((c) => c.id === x.id));
    const ok = cargas.every((c): c is Delivery => !!c && !!c.order_suffix && c.order_no === cargas[0]?.order_no)
      && validaReparto(cargas.map((c) => palletsDeLaOrden(c!)), lista.map((x) => x.pallets)).ok;
    if (!ok) { notify("Those loads can't be edited."); return false; }
    const cambios = new Map(cambiosDelReparto(cargas as Delivery[], lista.map((x) => x.pallets)).map((c) => [c.id, c.cambio]));
    const total = cargas.reduce((n, c) => n + palletsDeLaOrden(c!), 0);
    const ahora = new Date().toISOString();
    let next: Store = { ...s, deliveries: s.deliveries.map((c) => (cambios.has(c.id) ? { ...c, ...cambios.get(c.id), updated_at: ahora } : c)) };
    for (const [i, c] of (cargas as Delivery[]).entries()) {
      if (cambios.has(c.id)) next = { ...next, events: addEvent(next, c.id, "edited", `Loads re-split: #${orderLabel(c)} takes ${lista[i].pallets} of ${total} pallets`) };
    }
    persist(next);
    return true;
  }, [me, persist, notify, partirCarga]);   // `me`: `addEvent` firma con `me.id`
  const juntarCargasRef = useRef<DataState["juntarCargas"] | null>(null);
  const juntarCargas = useCallback<DataState["juntarCargas"]>(async (idA, idB) => {
    const s = storeRef.current;
    const a = s.deliveries.find((c) => c.id === idA), b = s.deliveries.find((c) => c.id === idB);
    if (!a || !b || a.id === b.id || a.order_no !== b.order_no || !a.order_suffix || !b.order_suffix) { notify("Those loads can't be joined."); return false; }
    const cambio = alJuntar(a, b, hermanasDe(s.deliveries, a).length - 1);
    const ahora = new Date().toISOString();
    let next: Store = { ...s, deliveries: s.deliveries.filter((c) => c.id !== b.id).map((c) => (c.id === a.id ? { ...c, ...cambio, updated_at: ahora } : c)) };
    next = { ...next, events: addEvent(next, a.id, "edited", `Loads joined: #${orderLabel({ ...a, order_suffix: cambio.order_suffix ?? null })} takes back the ${palletsDeLaOrden(b)} pallets of #${orderLabel(b)}`) };
    persist(next);
    return true;
  }, [me, persist, notify]);   // `me` en las dependencias: `addEvent` firma con `me.id` (D-373)
  juntarCargasRef.current = juntarCargas;
  /** «Juntar órdenes» (373) en memoria, con las mismas reglas que `juntar_ordenes` (`lib/juntar-ordenes`). */
  const juntarOrdenes = useCallback<DataState["juntarOrdenes"]>(async (idPrincipal, idsOtras) => {
    const s = storeRef.current;
    if (!puedeJuntarOrdenes(me.role)) { notify("Only admin or logistics can merge orders."); return false; }
    const principal = s.deliveries.find((c) => c.id === idPrincipal);
    const otras = idsOtras.map((id) => s.deliveries.find((c) => c.id === id)).filter((c): c is Delivery => !!c);
    if (!principal || otras.length !== idsOtras.length) { notify("An order was not found."); return false; }
    const no = porQueNoSeJuntan(principal, otras, s.settings.order_type_rules);
    if (no) { notify(no.en); return false; }
    const r = resultadoDeJuntar(principal, otras);
    const ahora = new Date().toISOString();
    const antes = Number(principal.actual_pallets ?? principal.est_pallets ?? 0) || 0;
    const pallets = principal.actual_pallets != null ? { actual_pallets: r.pallets } : { est_pallets: r.pallets };
    const nota = notaDeJuntada(principal);
    const ids = new Set(idsOtras);
    let next: Store = { ...s, deliveries: s.deliveries.map((c) => c.id === principal.id
      ? { ...c, ...pallets, invoices_extra: r.facturasExtra.length ? r.facturasExtra : c.invoices_extra, delivery_fee: r.cargo, po2: r.po, so_num: r.so, updated_at: ahora }
      : ids.has(c.id) ? { ...c, stage: "canceled" as Stage, canceled_reason: "other", canceled_reason_note: nota, canceled_by: me.id, canceled_at: ahora, updated_at: ahora } : c) };
    const lista = otras.map((d) => "#" + orderLabel(d)).join(", ");
    next = { ...next, events: addEvent(next, principal.id, "edited", `Merged ${lista} into this order: invoices ${r.nuevas.join(", ") || "none new"}; pallets ${antes} → ${r.pallets}`) };
    for (const d of otras) next = { ...next, events: addEvent(next, d.id, "canceled", `${nota} (invoice ${d.invoice_num || "—"})`) };
    persist(next);
    return true;
  }, [me, persist, notify]);

  // ---- Transferencia por relevo (D-898, 256): el demo hace en memoria lo que `activar_relevo` y `deshacer_relevo` hacen
  // en la base, con las MISMAS reglas (`lib/relevo`): quién puede, qué orden lo admite, qué tienda, qué día.
  const activarRelevo = useCallback<DataState["activarRelevo"]>(async (id, tienda, fecha) => {
    const s = storeRef.current;
    if (!puedeGestionarRelevo(me)) { notify("Only route planners (or an admin) can set up a relay transfer."); return null; }
    const madre = s.deliveries.find((c) => c.id === id);
    if (!madre) return null;
    const no = porQueNoSeActiva(madre, hermanasDe(s.deliveries, madre));
    if (no) { notify(TEXTO_NO_SE_ACTIVA[no].en); return null; }
    const hoy = todayISO();
    if (!fecha || fecha < primerDiaDelPasoB(madre.delivery_date, hoy)) { notify("Step b can't be picked up before today or before step a's day."); return null; }
    const lugar = s.settings.stores.find((t) => t.name.trim().toLowerCase() === tienda.trim().toLowerCase());
    const ahora = new Date().toISOString();
    const r = lugar ? alActivar(madre, lugar, fecha, { id: uid(), ahora, creador: me.id }) : null;
    if (!r) { notify("The relay store must be a store from Settings other than the origin and the destination."); return null; }
    const a = { ...madre, ...r.madre, updated_at: ahora };
    let next: Store = { ...s, deliveries: [r.paso, ...s.deliveries.map((c) => (c.id === id ? a : c))] };
    next = { ...next, events: addEvent(next, id, "edited", `Relay transfer set up: this order is now step ${orderLabel(a)} (${madre.pickup_name} -> ${a.delivery_name}); step ${orderLabel(r.paso)} (${r.paso.pickup_name} -> ${r.paso.delivery_name}) is picked up on ${fecha}`) };
    // 321/359: con la orden ya recogida, el paso a SIGUE recogido (el chofer va en camino); la nota va en los dos pasos.
    if (madre.stage === "picked_up") {
      const nota = notaDelRelevoYaRecogido(r.paso.pickup_name ?? "?", madre.assigned_driver);
      next = { ...next, events: addEvent(next, id, "note", nota) };
      next = { ...next, events: addEvent(next, r.paso.id, "created", nota) };
    } else {
      next = { ...next, events: addEvent(next, r.paso.id, "created", `Relay transfer step ${orderLabel(r.paso)}: ${r.paso.pickup_name} -> ${r.paso.delivery_name}, pickup day ${fecha}`) };
    }
    persist(next);
    return r.paso.id;
  }, [me, persist, notify]);
  // 440: lo que `iniciar_devolucion` hace en la base, con las mismas reglas (`lib/devolucion`).
  const iniciarDevolucion = useCallback<DataState["iniciarDevolucion"]>(async (datos) => {
    const s = storeRef.current;
    const d = s.deliveries.find((c) => c.id === datos.orden);
    const problema = !puedeIniciarDevolucion(me) ? "FORBIDDEN" : !d ? "NO_ENCONTRADA" : problemaDeLaDevolucion(d, s.deliveries, datos, s.settings.stores, s.settings.order_type_rules, todayISO());
    if (problema || !d) return { ok: false, codigo: codigoDeDevolucion(`DEVOLUCION_${problema}`), mensaje: mensajeDeDevolucion(`DEVOLUCION_${problema}`, lang) };
    const chofer = datos.chofer ? s.users.find((u) => u.id === datos.chofer)?.full_name ?? null : null;
    const nueva = filaDeLaDevolucion(d, s.deliveries, datos, chofer, s.settings.stores, s.settings.order_type_rules);
    const ahora = new Date().toISOString();
    const row: Delivery = { ...seedRow(s.deliveries.reduce((m, x) => Math.max(m, x.order_no), 1000) + 1), ...nueva, id: uid(), created_by: me.id, approved_by: me.id, approved_at: ahora, created_at: ahora, updated_at: ahora };
    let next: Store = { ...s, deliveries: [row, ...s.deliveries] };
    next = { ...next, events: addEvent(next, row.id, "created", row.delivery_notes ?? undefined) };
    next = { ...next, events: addEvent(next, d.id, "note", notaEnLaOriginal(row)) };
    next = { ...next, notifications: addNotifs(next, { stage: row.stage, order_no: row.order_no, order_code: row.order_code, delivery_id: row.id, creatorId: me.id }) };
    persist(next);
    return { ok: true, id: row.id };
  }, [me, persist, lang]);
  const deshacerRelevo = useCallback<DataState["deshacerRelevo"]>(async (id) => {
    const s = storeRef.current;
    if (!puedeGestionarRelevo(me)) { notify("Only route planners (or an admin) can undo a relay transfer."); return false; }
    const d = s.deliveries.find((c) => c.id === id);
    const r = d ? alDeshacer(pasosDeLaFamilia(s.deliveries, d)) : null;
    if (!r) { notify("The relay can no longer be undone: step b (or a later one) was already picked up or delivered."); return false; }
    const ahora = new Date().toISOString();
    let next: Store = { ...s, deliveries: s.deliveries.filter((c) => !r.borrar.includes(c.id)).map((c) => (c.id === r.id ? { ...c, ...r.cambio, updated_at: ahora } : c)) };
    next = { ...next, events: addEvent(next, r.id, "edited", "Relay transfer undone: it is one order again, to its final destination") };
    persist(next);
    return true;
  }, [me, persist, notify]);
  const pasosDelRelevo = useCallback<DataState["pasosDelRelevo"]>(async (id) => {
    const s = storeRef.current;
    const d = s.deliveries.find((c) => c.id === id);
    return d ? pasosParaVer(pasosDeLaFamilia(s.deliveries, d), s.events, (uid2) => s.users.find((u) => u.id === uid2)?.full_name ?? null) : [];
  }, []);

  // Local demo mode: positions live only in this browser session, so the
  // driver view can be exercised without a backend. Van en su propio almacén (sin fuente: no hay base).
  const [almacenUbicaciones] = useState(() => crearAlmacenDeUbicaciones());
  // Solo demo local: deja el almacén a mano para simular ráfagas de GPS desde el navegador (prueba del error #185).
  useEffect(() => {
    (window as unknown as { __almacenUbicaciones?: typeof almacenUbicaciones }).__almacenUbicaciones = almacenUbicaciones;
  }, [almacenUbicaciones]);
  const marcaGpsDelTurno = useCallback<DataState["marcaGpsDelTurno"]>(async () => { /* demo: no hay turno en la base */ }, []);
  const pushLocation = useCallback<DataState["pushLocation"]>(async (fix) => {
    const row: DriverLocation = {
      id: `local-${Date.now()}`,
      driver_id: me.id,
      lat: fix.lat,
      lng: fix.lng,
      accuracy_m: fix.accuracy_m ?? null,
      speed_mps: fix.speed_mps ?? null,
      heading: fix.heading ?? null,
      battery_pct: fix.battery_pct ?? null,
      recorded_at: fix.recorded_at ?? new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    almacenUbicaciones.aplicar(row);
    return true;
  }, [me.id, almacenUbicaciones]);

  const deleteDelivery = useCallback<DataState["deleteDelivery"]>(async (id) => {
    const s = storeRef.current;
    // Espejo de la política de borrar de la 142 (D-383): aquí no hay base que diga que no, así que la
    // respuesta de cero filas se simula con `puedeBorrar`, y pasa por el mismo `borrarOrden` que el
    // proveedor real. Sin esto, el demo borraba cualquier orden y nunca enseñaba el «no se borró».
    // `me` y no la fila de `s.users`: es el mismo perfil con el que la ficha decide si pinta «Eliminar»
    // (el selector «Ver como» del demo le pone una tienda que la lista de usuarios no tiene).
    const orden = s.deliveries.find((c) => c.id === id);
    return borrarOrden({
      borrar: async () => ({ data: orden && puedeBorrar(me, orden, s.settings.stores) ? [{ id }] : [], error: null }),
      quitarDeLaLista: () => persist({ ...s, deliveries: s.deliveries.filter((c) => c.id !== id) }),
      avisar: notify,
      lang: "en",
    });
  }, [me, persist, notify]);

  // Sin base no hay carga partida en una escritura: que quien llama use el camino de siempre.
  const cargaParcial = useCallback<DataState["cargaParcial"]>(async () => ({ estado: "sin-funcion" }), []);
  const setStage = useCallback<DataState["setStage"]>(async (id, stage, note, extra, kind, opciones) => {
    const notify = avisaTambienA(opciones?.alFallar);
    const s = storeRef.current;
    // Hard guard: an order can't reach the warehouse without manager approval.
    // Admins may override to any status.
    const cur = s.deliveries.find((c) => c.id === id);
    if (cur && me.role !== "admin" && !canTransition(cur.stage, stage)) {
      notify("This order must be approved by a manager first.");
      return false;
    }
    // Same write guard as the real provider (D-276).
    const choqueAlMover = escrituraQueNoVaANingunSitio(cur, { stage, ...extra }, s.settings.order_type_rules, s.settings.stores);
    if (leDetiene(me.role, choqueAlMover)) { notify(avisoNoVaANingunSitio(choqueAlMover, "en")); return false; }
    const sinFacturaAlMover = escrituraSinFactura(cur, { stage, ...extra }, s.settings.order_type_rules);
    if (leDetiene(me.role, sinFacturaAlMover)) { notify(avisoSinFactura(sinFacturaAlMover, "en")); return false; }
    const sinTiendaAlMover = cur ? escrituraSinTienda(cur, { stage, ...extra }, s.settings.order_type_rules) : [];
    if (leDetiene(me.role, sinTiendaAlMover)) { notify(avisoSinFactura(sinTiendaAlMover, "en")); return false; }
    const soSinPO = faltaParaAprobarLaSO(cur, stage, extra);
    if (leDetiene(me.role, soSinPO)) { notify(soSinPO!.en); return false; }
    // Mismo espejo del guard que el proveedor real (D-291, 122).
    const entrandoEnAnulada = stage === "canceled" && (!cur || cur.stage !== "canceled");
    // Quién anula y desde dónde: aquí no hay guard que lo diga, así que lo dice su espejo (`puedeAnular`, con la dueñez
    // que ventas necesita desde D-656, 191), con el mismo texto que la base. Sin esto el demo anulaba cualquier orden
    // desde la tanda de la lista, que enseña el botón si ALGUNA de la selección se puede.
    // El admin pasa por aquí también: `puedeAnular` le deja todo menos una entregada, que es la invariante de la 122.
    if (entrandoEnAnulada && cur && !puedeAnular(me.role, cur.stage, esSuyaParaAnular(cur, me))) {
      notify(`${me.role} cannot move an order from ${cur.stage} to canceled`);
      return false;
    }
    if (entrandoEnAnulada) {
      const falta = faltaParaAnular(
        (extra?.canceled_reason as string | null | undefined) ?? null,
        (extra?.canceled_reason_note as string | null | undefined) ?? null,
        motivosDeAnulacion(s.settings), "en",
      );
      if (falta) { notify(falta); return false; }
    }
    // D-898 (256): la regla del orden del relevo, como el proveedor real (y como `guard_relevo` en la base).
    if (cur && entraEnElCamion(cur.stage, stage)) {
      const espera = porQueNoSeRecoge(cur, s.deliveries);
      if (espera) { notify(espera.en); return false; }
    }
    const patch: Partial<Delivery> = { stage, ...extra, ...loQueSeVacia(cur, stage, extra, me.role), updated_at: new Date().toISOString() };
    // Espejo de `entregada_fija_fecha` (473): la oficina la deja en su día programado; el chofer, en el real.
    if (cur && cur.stage !== "delivered" && stage === "delivered") patch.delivery_date = marcaLaOficina(me.role) ? diaAlMarcarEntregada(cur.delivery_date, hoyCentral()) : hoyCentral();
    if (stage === "approved") { patch.approved_by = me.id; patch.approved_at = new Date().toISOString(); }
    if (stage === "rejected") patch.rejected_reason = note ?? null;
    // Quien y cuando los estampa el guard en producción; aquí no hay guard, así que los pone el
    // proveedor para que el modo local enseñe lo mismo que la app de verdad.
    if (entrandoEnAnulada) { patch.canceled_by = me.id; patch.canceled_at = new Date().toISOString(); }
    const base: Store = {
      ...s,
      deliveries: s.deliveries.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      // `kind` por defecto es la etapa, como en el proveedor real; «Recibir» (D-409) y «Dejar en tienda»
      // pasan el suyo. Antes el demo lo ignoraba y los dos salían como una etapa más.
      events: addEvent(s, id, kind ?? (stage as Stage), note),
    };
    const despues: Store = {
      ...base,
      notifications: addNotifs(base, { stage, order_no: cur?.order_no ?? null, order_code: cur?.order_code ?? null, delivery_id: id, creatorId: cur ? orderOwner(cur) : null, reason: note, ...(cur ? relevoParaElAviso(cur, s.deliveries) : {}) }),
    };
    // Intertienda Customer (346): al aprobarse (o pasar a una etapa de ETAPAS_DE_PARTIR) se parte sola.
    const alPasarAEtapa = !!cur && ETAPAS_DE_PARTIR.includes(stage) && !ETAPAS_DE_PARTIR.includes(cur.stage);
    let final = alPasarAEtapa ? conLaPartidaDeLaTienda(despues, id) : despues;
    // Pending Material (392): la SO que llega a la tienda deja pasar sola a su factura a Programmed (espejo de la base).
    const movida = final.deliveries.find((c) => c.id === id);
    for (const fid of facturasQueAvanzan(final.deliveries, movida)) {
      const ahora = new Date().toISOString();
      final = { ...final, deliveries: final.deliveries.map((c) => (c.id === fid ? { ...c, stage: "approved" as Stage, approved_at: ahora, updated_at: ahora } : c)), events: addEvent(final, fid, "approved", NOTA_MATERIAL_LLEGO) };
    }
    persist(final);
    if (cur && adminPasaSinDatos(me.role)) anotaSinPoner(orderLabel(cur), [...choqueAlMover, ...sinFacturaAlMover, ...sinTiendaAlMover, ...(soSinPO?.falta ?? [])]);
    return true;
  }, [me, persist, avisaTambienA, anotaSinPoner, conLaPartidaDeLaTienda]);

  // «Restaurar orden» (D-NEXT): el mismo plan y la misma escritura que el proveedor real, con lo que hay en el demo.
  const planDeRestaurarOrden = useCallback<DataState["planDeRestaurarOrden"]>(async (id) => {
    const s = storeRef.current;
    const orden = s.deliveries.find((c) => c.id === id);
    if (!orden) return { ok: false, bloqueo: { en: "Order not found.", es: "No se encontró la orden." } };
    return planDeRestaurar({ orden, familia: s.deliveries, eventos: s.events.filter((e) => e.delivery_id === id), reglas: s.settings.order_type_rules, tiendas: s.settings.stores });
  }, []);

  const restaurarOrden = useCallback<DataState["restaurarOrden"]>(async (id, fecha) => {
    const s = storeRef.current;
    const orden = s.deliveries.find((c) => c.id === id);
    if (!orden || !puedeRestaurar(me.role, orden.stage)) { notify("Only an admin can restore a canceled order."); return false; }
    const plan = await planDeRestaurarOrden(id);
    if (!plan.ok) { notify(plan.bloqueo.en); return false; }
    if (plan.pideFecha && !fecha) { notify("Pick a new date."); return false; }
    const ahora = new Date().toISOString();
    const patch = { ...escrituraDeRestaurar(orden, plan, fecha, me.id, ahora), ...CAMPOS_DE_LA_ANULACION, updated_at: ahora };
    const avisos = avisosDeRestaurar(orden, plan.destino, s.users, me.id).map((x) => ({ ...x, id: uid(), read: false, created_at: ahora }));
    persist({
      ...s,
      deliveries: s.deliveries.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      events: addEvent(s, id, plan.destino, notaDeRestaurar(plan, orden, fecha)),
      notifications: [...avisos, ...s.notifications],
    });
    return true;
  }, [me, persist, notify, planDeRestaurarOrden]);

  const eventsFor = useCallback((deliveryId: string) => store.events.filter((e) => e.delivery_id === deliveryId), [store.events]);

  const addNote = useCallback<DataState["addNote"]>(async (deliveryId, text) => {
    const body = text.trim();
    if (!body) return;
    const s = storeRef.current;
    persist({ ...s, events: addEvent(s, deliveryId, "note", body) });
  }, [me, persist]);           // idem: la nota la firma quien la escribe (D-373)

  const marcarParada = useCallback<DataState["marcarParada"]>(async (deliveryId, kind, note) => {
    const s = storeRef.current;
    persist({ ...s, events: addEvent(s, deliveryId, kind, note ?? undefined) });
    return true;
  }, [me, persist]);           // el evento lo firma quien lo marca, como las notas

  const markNotifRead = useCallback<DataState["markNotifRead"]>(async (id) => {
    const s = storeRef.current;
    persist({ ...s, notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) });
  }, [persist]);

  const markAllNotifsRead = useCallback<DataState["markAllNotifsRead"]>(async () => {
    const s = storeRef.current;
    persist({ ...s, notifications: s.notifications.map((n) => (n.user_id === me.id ? { ...n, read: true } : n)) });
  }, [me, persist]);

  const pushNotifs = useCallback<DataState["pushNotifs"]>(async (seeds) => {
    if (!seeds.length) return;
    const s = storeRef.current;
    const now = new Date().toISOString();
    const fresh = seeds.map((seed) => ({ ...seed, id: uid(), read: false, created_at: now }));
    persist({ ...s, notifications: [...fresh, ...s.notifications] });
  }, [persist]);

  const saveSettings = useCallback<DataState["saveSettings"]>(async (patch) => {
    const s = storeRef.current;
    persist({ ...s, settings: { ...s.settings, ...patch } });
  }, [persist]);

  // Demo mode has no auth at all, so identity is just a label on the row.
  const setUserIdentity = useCallback<DataState["setUserIdentity"]>(async (id, patch) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === id ? { ...u, username: patch.username ?? u.username ?? null } : u)) });
    return { ok: true };
  }, [persist]);

  // Demo mode has no auth, so there is no password to reset.
  const resetUserPassword = useCallback<DataState["resetUserPassword"]>(async () => ({ ok: false, error: "Not available in demo mode" }), []);

  const addUser = useCallback<DataState["addUser"]>(async (input) => {
    const s = storeRef.current;
    const name = input.full_name.trim() || input.username || (input.email ?? "").split("@")[0] || "User";
    if (s.users.some((u) => u.full_name.toLowerCase() === name.toLowerCase())) {
      notify("A user with that name already exists.");
      return { ok: false };
    }
    const user: Profile = { id: uid(), full_name: name, username: input.username ?? null, role: input.role, store: input.store ?? null };
    persist({ ...s, users: [...s.users, user] });
    if (!input.quiet) notify(`User "${name}" created`);
    return { ok: true };
  }, [persist, notify]);

  const updateUserRole = useCallback<DataState["updateUserRole"]>(async (userId, role) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, role } : u)) });
  }, [persist]);

  const updateUserName = useCallback<DataState["updateUserName"]>(async (userId, name) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, full_name: name } : u)) });
  }, [persist]);

  // El modo local no tiene base ni guard: aquí cualquiera es admin de su propio
  // navegador. La regla de que solo un admin escribe el título vive en 104, y este
  // provider no la imita — igual que no imita ninguna otra RLS.
  const updateUserTitle = useCallback<DataState["updateUserTitle"]>(async (userId, patch) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, ...patch } : u)) });
  }, [persist]);

  const updateUserStore = useCallback<DataState["updateUserStore"]>(async (userId, storeName) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, store: storeName } : u)) });
  }, [persist]);

  // En local no hay RLS que recorte nada: esto solo guarda lo marcado para que el diálogo lo enseñe
  // igual que en la app de verdad. Quien decide qué se ve es la política 131, que aquí no existe.
  const updateUserVisibleStores = useCallback<DataState["updateUserVisibleStores"]>(async (userId, stores) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, visible_stores: stores } : u)) });
  }, [persist]);

  const updateUserPermissions = useCallback<DataState["updateUserPermissions"]>(async (userId, permissions) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.map((u) => (u.id === userId ? { ...u, permissions } : u)) });
  }, [persist]);

  // Recruiting has no local provider (D-050) — the UI section that calls this
  // is gated to !LOCAL_MODE and never renders here, so this only exists to
  // satisfy the shared DataState contract.
  const updateUserRecruitingAccess = useCallback<DataState["updateUserRecruitingAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Same reasoning as updateUserRecruitingAccess above — timetracker has no
  // local provider either (D-064).
  const updateUserTimetrackerAccess = useCallback<DataState["updateUserTimetrackerAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Same reasoning again — demo mode has no ERP catalog to grant access to.
  const updateUserErpAccess = useCallback<DataState["updateUserErpAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Y lo mismo con promociones: en demo no hay ninguna ronda que decidir, así que conceder el
  // módulo no llevaría a ninguna parte. Se contesta como los demás en vez de callarse.
  const updateUserPromosAccess = useCallback<DataState["updateUserPromosAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // El Estimador tampoco se concede en demo: en demo se entra directo a /estimator.
  const updateUserEstimatorAccess = useCallback<DataState["updateUserEstimatorAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Encuestas tampoco: en demo se entra directo a /surveys.
  const updateUserSurveysAccess = useCallback<DataState["updateUserSurveysAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Leads tampoco: en demo se entra directo a /leads.
  const updateUserLeadsAccess = useCallback<DataState["updateUserLeadsAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  const updateUserWarehouseOpsAccess = useCallback<DataState["updateUserWarehouseOpsAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  const updateUserWarehouseOpsRole = useCallback<DataState["updateUserWarehouseOpsRole"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // Clientes tampoco: en demo se entra directo a /customers.
  const updateUserCustomersAccess = useCallback<DataState["updateUserCustomersAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // En demo todo el mundo tiene Entregas — es lo único que hay — así que quitarla no
  // significaría nada aquí. Se responde como los demás módulos en vez de callarse.
  const updateUserDeliveriesAccess = useCallback<DataState["updateUserDeliveriesAccess"]>(async () => {
    notify("Not available in demo mode");
  }, [notify]);

  // D-936: cambios de módulo en bloque. Como los updaters por módulo de arriba, en demo no hay nada
  // que conceder (todo está abierto), así que se contesta igual y se devuelve {ok:false}.
  const updateUserModules = useCallback<DataState["updateUserModules"]>(async () => {
    notify("Not available in demo mode");
    return { ok: false };
  }, [notify]);

  const deleteUser = useCallback<DataState["deleteUser"]>(async (userId) => {
    const s = storeRef.current;
    persist({ ...s, users: s.users.filter((u) => u.id !== userId) });
    notify("User removed");
    return true;
  }, [persist, notify]);

  const addAvailability = useCallback<DataState["addAvailability"]>(async (seedRow) => {
    const s = storeRef.current;
    const row: DriverAvailability = { id: uid(), created_at: new Date().toISOString(), created_by: me.id, ...seedRow };
    persist({ ...s, availability: [row, ...(s.availability ?? [])] });
  }, [persist, me.id]);
  const removeAvailability = useCallback<DataState["removeAvailability"]>(async (id) => {
    const s = storeRef.current;
    persist({ ...s, availability: (s.availability ?? []).filter((r) => r.id !== id) });
  }, [persist]);

  const clockIn = useCallback<DataState["clockIn"]>(async (driverId) => {
    const s = storeRef.current;
    if ((s.shifts ?? []).some((sh) => sh.driver_id === driverId && !sh.ended_at)) return;
    const row: DriverShift = { id: uid(), driver_id: driverId, started_at: new Date().toISOString(), ended_at: null, note: null, device_id: deviceId(), created_at: new Date().toISOString() };
    persist({ ...s, shifts: [row, ...(s.shifts ?? [])] });
  }, [persist]);
  const clockOut = useCallback<DataState["clockOut"]>(async (driverId, at) => {
    const s = storeRef.current;
    const now = at ?? new Date().toISOString();
    persist({ ...s, shifts: (s.shifts ?? []).map((sh) => (sh.driver_id === driverId && !sh.ended_at ? { ...sh, ended_at: now } : sh)) });
  }, [persist]);

  const addIncident = useCallback<DataState["addIncident"]>(async (inc) => {
    const s = storeRef.current;
    const row: DriverIncident = { ...inc, id: uid(), created_by: me.id, created_at: new Date().toISOString() };
    persist({ ...s, incidents: [row, ...(s.incidents ?? [])] });
    return true;
  }, [persist, me.id]);
  const removeIncident = useCallback<DataState["removeIncident"]>(async (id) => {
    const s = storeRef.current;
    persist({ ...s, incidents: (s.incidents ?? []).filter((r) => r.id !== id) });
  }, [persist]);

  const value: DataState = useMemo(() => ({
    ready, me, realRole: me.role, viewAs: null, setViewAs: () => {}, teaching: false, setTeaching: () => {}, clearTrainingData: async () => {}, settings: store.settings, users: store.users, deliveries: store.deliveries, ensureDeliveriesSince: async () => {}, events: store.events,
    notifications: store.notifications.filter((n) => n.user_id === me.id),
    toast, notify, markNotifRead, markAllNotifsRead, pushNotifs,
    addDelivery, updateDelivery,
    // El demo local no tiene base que rechace nada: el documento en fila es una edición más.
    ponerDocumento: (id, campo, valor) => updateDelivery(id, { [campo]: valor.trim() }),
    // El demo local no tiene guard que rechace nada ni almacén a quien avisar: agregar material es
    // una edición más, con su nota en el historial.
    agregarMaterial: async (id, parche, nota) => {
      const ok = await updateDelivery(id, parche);
      if (ok && nota) addNote(id, nota);
      return ok;
    },
    // El demo no tiene la función `reprogramar_orden` (173) ni guard: la fecha y la nota, como antes (D-500).
    reprogramarOrden: async (id, fecha, nota, lang, _sinCaso, opciones) => {
      const antes = storeRef.current.deliveries.find((c) => c.id === id)?.delivery_date ?? null;
      // D-861: el «Deshacer» del aviso vuelve a un estado que ya estuvo: sin las reglas de agendar (el demo no saca de la ruta).
      const deshacer = !!opciones?.deshacer;
      // La misma regla que el proveedor de verdad (D-658): ni domingo sin el caso especial ni un año imposible.
      // Una orden para hoy (mismo día): aquí no se bloquea; lo pregunta la pantalla (`ReprogramarOrden`, `same-day`).
      const problema = deshacer ? null : problemaAlAgendar(fecha, antes, { rol: me?.role });
      if (problema) { const m = textoDelProblema(problema, me?.role); notify(lang === "es" ? m.es : m.en); return false; }
      // D-1018: la misma regla de fechas del relevo que el proveedor de verdad.
      if (!deshacer) {
        const todas = storeRef.current.deliveries;
        const paso = todas.find((c) => c.id === id);
        const plan = paso ? planDeFechaDelRelevo(paso, fecha, todas) : null;
        if (plan?.bloqueo) { notify(plan.bloqueo[lang]); return false; }
        for (const x of plan?.arrastra ?? []) {
          if (!(await updateDelivery(x.id, { delivery_date: x.fecha }))) return false;
          await addNote(x.id, notaDeArrastre(x.fecha, lang));
        }
      }
      const ok = await updateDelivery(id, { delivery_date: fecha });
      if (ok) await addNote(id, notaDeReprogramacion(antes, fecha, nota, lang));
      return ok;
    },
    // El demo no tiene las funciones de la 188: la misma búsqueda (con la copia de `numeros_de_factura`) y la misma
    // escritura, sobre lo que hay en este navegador.
    buscarFacturaParaRecoger: async (texto) => {
      if (!sePuedeBuscar(texto)) return [];
      const q = facturaParaBuscar(texto);
      const yo = me?.full_name ?? null;
      return storeRef.current.deliveries
        .filter((d) => ETAPAS_PARA_TOMAR.has(d.stage) && !d.is_training)
        .filter((d) => numerosDeFactura(d.invoice_num).includes(q) || (d.invoices_extra ?? []).some((x) => numerosDeFactura(x).includes(q)))
        .slice(0, 10)
        .map((d): OrdenParaTomar => ({
          id: d.id, order_no: d.order_no, order_suffix: d.order_suffix ?? null, order_code: d.order_code ?? null,
          invoice_num: d.invoice_num ?? null, account: d.account ?? null, store: d.store ?? null, pickup_name: d.pickup_name ?? null,
          delivery_name: d.delivery_name ?? null, delivery_address: d.delivery_address ?? null, delivery_date: d.delivery_date ?? null,
          stage: d.stage, assigned_driver: d.assigned_driver ?? null, est_pallets: d.est_pallets ?? null, es_mia: !!yo && d.assigned_driver === yo,
        }));
    },
    tomarOrdenParaRecoger: async (id, motivo, lang) => {
      const d = storeRef.current.deliveries.find((x) => x.id === id);
      const yo = me?.full_name ?? "";
      if (!d || !yo || !ETAPAS_PARA_TOMAR.has(d.stage) || d.assigned_driver === yo || !sePuedeTomar(d, motivo)) return false;
      const ok = await updateDelivery(id, { assigned_driver: yo, route_seq: null, pickup_seq: null, load_no: null, delivery_date: todayISO() });
      if (ok) await addNote(id, notaAlTomar({ yo, antes: d.assigned_driver, motivo, lang }));
      return ok;
    },
    reorderStops, hayAutoOptimizar, fijaParadas, estadoAutoDeRutas, marcaAutoDeRuta, partirCarga, reentregaComoCarga, reparteCargas, editarCargas, juntarCargas, juntarOrdenes, activarRelevo, iniciarDevolucion, deshacerRelevo, pasosDelRelevo, deleteDelivery, setStage, planDeRestaurarOrden, restaurarOrden, cargaParcial, eventsFor, addNote, marcarParada, setUserIdentity, resetUserPassword,
    saveSettings, addUser, updateUserRole, updateUserName, updateUserTitle, updateUserStore, updateUserVisibleStores, updateUserPermissions, updateUserRecruitingAccess, updateUserTimetrackerAccess, updateUserErpAccess, updateUserPromosAccess, updateUserEstimatorAccess, updateUserSurveysAccess, updateUserLeadsAccess, updateUserCustomersAccess, updateUserWarehouseOpsAccess, updateUserWarehouseOpsRole, updateUserDeliveriesAccess, updateUserModules, deleteUser,
    availability: store.availability ?? [], addAvailability, removeAvailability,
    shifts: store.shifts ?? [], clockIn, clockOut, marcaGpsDelTurno,
    incidents: store.incidents ?? [], addIncident, removeIncident,
    pushLocation,
    // Local demo mode writes straight to this browser, so nothing is ever
    // waiting on a connection.
    pendingSync: 0, syncing: false,
  }), [ready, me, store, toast, notify, markNotifRead, markAllNotifsRead, pushNotifs, addDelivery, updateDelivery, reorderStops, hayAutoOptimizar, fijaParadas, estadoAutoDeRutas, marcaAutoDeRuta, partirCarga, reentregaComoCarga, reparteCargas, editarCargas, juntarCargas, juntarOrdenes, activarRelevo, iniciarDevolucion, deshacerRelevo, pasosDelRelevo, deleteDelivery, setStage, planDeRestaurarOrden, restaurarOrden, cargaParcial, eventsFor, addNote, marcarParada, saveSettings, addUser, updateUserRole, updateUserName, updateUserTitle, updateUserStore, updateUserVisibleStores, deleteUser, addAvailability, removeAvailability, clockIn, clockOut, marcaGpsDelTurno, addIncident, removeIncident, pushLocation]);

  return (
    <UbicacionesDeChoferesCtx.Provider value={almacenUbicaciones}>
    <Ctx.Provider value={value}>
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
          {accionDelAviso && (
            // Una sola vez: al tocarlo se quita, y quien lo puso avisa del resultado.
            <button type="button" className="toast-accion" data-accion-del-aviso
              onClick={() => { const a = accionDelAviso; setAccionDelAviso(null); a.alTocar(); }}>
              {accionDelAviso.etiqueta}
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
    </UbicacionesDeChoferesCtx.Provider>
  );
}

// A blank delivery with all required non-null fields, used as the base for inserts.
function seedRow(n: number): Delivery {
  const now = new Date().toISOString();
  return {
    id: "", order_no: n, order_code: null, order_suffix: null, stage: "draft", rejected_reason: null, canceled_reason: null, canceled_reason_note: null, canceled_by: null, canceled_at: null,
    is_training: false, redelivery_of: null, redelivery_reason: null,
    order_type: null, store: null,
    po2: null, so_num: null, invoice_num: null, estimate_num: null, input_date: todayISO(), input_time: null,
    delivery_date: null, pickup_name: null, pickup_address: null, pickup_duration: null,
    delivery_fee: null, est_pallets: null, actual_pallets: null, assigned_driver: null, delivery_duration: null,
    delivery_name: null, delivery_address: null,
    delivery_windows: null, account: null, contact: null, delivery_phone: null, delivery_notes: null,
    route_miles: null, route_duration: null, route_provider: null, route_traffic: null,
    pod_received_by: null, pod_signature: null, pod_delivered_at: null, departed_at: null, arrived_at: null, photos: null,
    pickup_lat: null, pickup_lng: null, pickup_gps_at: null,
    pod_lat: null, pod_lng: null, pod_accuracy: null,
    delivery_lat: null, delivery_lng: null, delivery_pin_source: null,
    route_seq: null, load_no: null, load_auto: false,
    created_by: null, assigned_sales_rep: null, approved_by: null, approved_at: null, created_at: now, updated_at: now,
  };
}
