"use client";

import { rechazoAlCrear } from "./tienda-fuera-de-alcance";
import { faltaFacturaAlAgendar, faltaParaAprobarLaSO, faltaVentanaAlAgendar, lePoneFecha, porQueNoSeAgenda } from "./formulario-nuevo-borrador";
import { porQueNoSeProgramaSinMaterial } from "./pendiente-de-material";
import { dejaEnSuDia, diaAlMarcarEntregada, loQueSeVacia, marcaLaOficina } from "./dia-de-la-entrega";
import { hoyCentral } from "./hoy-central";
import { notaDeArrastre, planDeFechaDelRelevo } from "@/lib/relevo-fechas";
import { puestoEn, type Numeracion } from "@/lib/mover-parada";
import { esDeLaOrden, pideEnUnaOrden } from "@/lib/customers/abrir-trato";
import { falloAlTomar, mensajeDelFallo, sePuedeBuscar, type OrdenParaTomar } from "@/lib/tomar-orden";
import { soloActivos } from "@/lib/baja";
import { EVENTO_ENSENANZA, escribeEnsenanza, leeEnsenanza } from "@/lib/boton-general";
import { conTelefonoEstandar } from "@/lib/telefono-de-la-orden";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import { fallóElRegistro } from "@/lib/security-log-notice";
import type { Delivery, DriverAvailability, DriverIncident, DriverLocation, DriverShift, OrderEvent, Profile, Settings, Stage, UserRole, EstadoAutoDeRuta } from "@/lib/types";
import { type AppNotification, assignmentNotification, avisoDeReprogramacion, notificationsForStage } from "@/lib/notifications";
import { canTransition, knownModules, type ModuleAccessKey } from "@/lib/constants";
import { borrarOrden } from "@/lib/deshacer-y-borrar";
import { orderOwner, orderLabel, changedFieldsNote, shiftDateISO, todayISO } from "@/lib/utils";
import { deviceId } from "@/lib/device-id";
import { change, type SecurityKind } from "@/lib/security-log";
import { detalleAConsola, mensajeEscrituraPerfil } from "@/lib/user-write-error";
import { informarErrorDeEscritura } from "@/lib/fallas/cliente";
import { leeRespuestaDeContrasena, type ResultadoDeContrasena } from "@/lib/contrasena-nueva";
import { EVENTO_NO_ENCONTRADA, NOTA_NO_ENCONTRADA, avisoUbicacion, claveDireccion, necesitaUbicacion, parcheDeUbicacion, resultadoDeRespuesta } from "@/lib/geocode-on-save";
import { EVENTO_FUERA_DE_REGION, NOTA_FUERA_DE_REGION, avisoFueraDeLaRegion, puntoDentroDeLaRegion } from "@/lib/direccion-completa";
import { nextOrderCode, codeBand } from "@/lib/order-code";
import { applyOutbox, avisoParaEstaPersona, esFalloPasajero, ETAPAS_DE_LA_COLA, guardaEnOutbox, isOfflineError, loadOutbox, outboxDe, pendingIds, vaciaOutbox, type OrdenDelHito, type OutboxItem, type SinDueno } from "@/lib/outbox";
import { APP_VERSIONS } from "@/lib/app-versions";
import { enqueueFix, flushFixes, loadGpsOutbox, posicionesDe, quitaEnviadas, saveGpsOutbox, type QueuedFix } from "@/lib/gps-outbox";
import { appDelTurno } from "@/lib/gps-del-turno";
import { isNativeApp } from "@/lib/native-bridge";
import { applyShiftOutbox, enqueueShiftOp, fichajesDe, flushShiftOps, loadShiftOutbox, quitaResueltos, saveShiftOutbox, type ShiftOp } from "@/lib/shift-outbox";
import { ALL_QUERIES, queriesForTables, type QueryName } from "@/lib/realtime-reload";
import { conReintentosDeRed, esFalloDeRed } from "@/lib/reintenta-la-red";
import { crearAlmacenDeUbicaciones, UbicacionesDeChoferesCtx, type FuenteDeUbicaciones } from "@/lib/ubicaciones-de-choferes";
import { cumpleFiltroDeLaLista, fusionarFilas, planDeRafaga, porCampoDesc, porCreatedAtDesc, porOrderNoDesc, type EventoRealtime, type PlanDeTabla, type TablaPorFila, type TipoDeEvento } from "@/lib/recarga-por-fila";
import { avisoDePartirSola, cargasAlGuardar, esFuncionAusente, parteEnCadena, restosParaPartir } from "@/lib/cargas-partidas";
import { ETAPAS_PARA_PARTIR, hayQuePartirla } from "./intertienda-cliente";
import { entraEnElCamion, mensajeDelRelevo, pasosDelRelevo as pasosDeLaFamilia, pasosParaVer, porQueNoSeRecoge, relevoParaElAviso, type PasoParaVer } from "@/lib/relevo";
import { argumentosDeDevolucion, codigoDeDevolucion, mensajeDeDevolucion } from "@/lib/devolucion";
import { capacidadDelChofer } from "@/lib/agregar-material-avisos";
import { argumentosDeReprogramar, caminoTrasReprogramar, notaDeReprogramacion } from "@/lib/reprogramar-orden";
import { planDeDeshacer, type FotoDeReprogramacion } from "@/lib/deshacer-reprogramar";
import { problemaAlAgendar, textoDelProblema } from "@/lib/dia-de-entrega";
import { blankDelivery } from "@/lib/blank-delivery";
import { avisoNoVaANingunSitio, escrituraQueNoVaANingunSitio } from "@/lib/order-sites";
import { avisoSinFactura, escrituraSinFactura } from "@/lib/factura-obligatoria";
import { adminPasaSinDatos, avisoDeLaBaseAlAdmin, esFacturaParaAgendar, leDetiene, LoQueQuedoSinPoner, MS_DEL_AVISO } from "@/lib/admin-sin-bloqueos";
import { escrituraSinTienda, origenDeLaCopia } from "@/lib/required";
import { faltaParaAnular, motivosDeAnulacion } from "@/lib/cancel-reasons";
import { mensajeDelGuard } from "@/lib/recogida-del-chofer";
import {
  avisosDeRestaurar, CAMPOS_DE_LA_ANULACION, COLUMNAS_DE_LA_FAMILIA, escrituraDeRestaurar, esMotivoIntocable, filtroDeLaFamilia,
  notaDeRestaurar, planDeRestaurar, puedeRestaurar, type Familiar, type PlanDeRestaurar,
} from "@/lib/restaurar-orden";
import { EVENTO_DEJADO } from "@/lib/leave-at-store";
import { avisoDeEventoFallido } from "@/lib/evento-fallido";
import { llamarCargaParcial, type ResultadoCargaParcial } from "@/lib/carga-parcial";
import { metaDeFotosAlGuardar, type LectorDeFotos } from "@/lib/fotos-de-la-orden";
import { AVISO_CONFLICTO, AVISO_OTRA_ORDEN, AVISO_SIN_GUARDAR, escritorDeOrdenes, guardaOrdenConCandado } from "@/lib/guardado-con-candado";
import { COLUMNAS_DE_LA_LISTA, COLUMNAS_DE_LA_LISTA_SIN_CONTEO, COLUMNAS_OPCIONALES_DE_LA_LISTA, faltaPhotoCount, sinPhotoCount } from "@/lib/columnas-de-la-lista";
import { leeConOpcionales, nombraLaColumna } from "@/lib/columnas-opcionales";
import { claveDeRutaAuto } from "@/lib/auto-optimiza-la-ruta";
import { faltaLaTabla } from "@/lib/rutas-bloqueadas";
import { falloAlGuardarDocumento, valorDeDocumento } from "@/lib/documento-pendiente";
import type { EscrituraDeMaterial } from "@/lib/agregar-material";
import type { CampoDeDocumento } from "@/lib/order-document";
import { checkSession } from "@/lib/session-guard";
import { SessionExpired } from "@/components/SessionExpired";
import { eventosVisibles } from "@/lib/eventos-visibles";
import { crearColaDeCarga, crearReintentador, fallosDeLaCarga } from "@/lib/reintento-con-espera";
import { mensajeDeJuntar } from "@/lib/juntar-ordenes";
import { fechaAlRecoger } from "@/lib/fecha-al-recoger";

const DEFAULT_SETTINGS: Settings = {
  id: 1,
  app_name: "RTG·HUB",
  stores: [
    { name: "Brownsville", address: "" },
    { name: "Weslaco", address: "" },
    { name: "Pharr", address: "" },
    { name: "McAllen", address: "" },
    { name: "Mission", address: "" },
    { name: "Edinburg", address: "" },
  ],
  order_types: ["Customer", "Intertienda", "Transfer", "Proveedor"],
  order_type_rules: {
    Customer:    { storeToStore: false, docRef: "invoice" },
    Intertienda: { storeToStore: true,  docRef: "any", homeIsDestination: true },
    Transfer:    { storeToStore: true,  docRef: "estimate" },
    // Sale de una tienda y va a un proveedor (D-511): no es tienda-a-tienda —su dirección es
    // libre— y no tiene cliente detrás, así que no lleva papel ni recibe el aviso de cliente.
    Proveedor:   { storeToStore: false, hasCustomer: false, docRef: "hidden" },
  },
  pickup_min_per_pallet: 4,
  delivery_min_per_pallet: 5,
  rc_calls_enabled: false,
  rc_auto_sms_enabled: false,
  manager_pending_cutoff: "16:00",
  sales_pending_cutoff: "16:15",
};

export interface DataState {
  ready: boolean;
  /** The EFFECTIVE user — role is overridden while an admin is "viewing as"
   * another role (the sandbox preview). Everything role-gated follows this. */
  me: Profile | null;
  /** The signed-in user's real role, never overridden — use this to decide
   * whether to show the admin-only "view as" control itself. */
  realRole: UserRole | null;
  /** Which role an admin is previewing as, or null when viewing as themselves. */
  viewAs: UserRole | null;
  setViewAs: (r: UserRole | null) => void;
  /** Teaching (training) mode: a purely LOCAL sandbox layered over the live
   * data. Creates/edits/deletes go to an in-memory overlay and never touch the
   * DB; the real rows keep updating underneath, so others' live changes still
   * appear. Turning it off discards the overlay. */
  teaching: boolean;
  setTeaching: (v: boolean) => void;
  /** Discard the local practice overlay and reset the sandbox to the current
   * real data. Nothing in the DB is touched. */
  clearTrainingData: () => Promise<void>;
  settings: Settings;
  users: Profile[];
  deliveries: Delivery[];
  /** Extend the loaded order history back to `fromISO` (null = all of it). Idempotent: does
   * nothing if that range is already loaded. For the screens that look further back than the
   * DELIVERIES_WINDOW_DAYS the provider keeps by default (G-16). */
  ensureDeliveriesSince: (fromISO: string | null) => Promise<void>;
  events: OrderEvent[];
  notifications: AppNotification[];
  toast: string;
  notify: (msg: string, opciones?: OpcionesDelAviso) => void;

  // in-app notifications (role-targeted workflow alerts)
  markNotifRead: (id: string) => Promise<void>;
  markAllNotifsRead: () => Promise<void>;
  /** Insert arbitrary notifications directly (e.g. the pending-approval
   * deadline escalation) — bypasses the stage-transition fan-out. */
  pushNotifs: (seeds: import("@/lib/notifications").NotifSeed[]) => Promise<void>;

  // delivery CRUD
  /** `motivo`: por qué va a aprobación (D-639); se apunta en el historial y viaja en el aviso a la oficina. */
  /** `alFallar`: recibe el mismo motivo que se avisa, para quien da después un aviso suyo que lo taparía. */
  addDelivery: (d: Partial<Delivery>, opts?: { motivo?: string; alFallar?: (motivo: string) => void }) => Promise<Delivery | null>;
  /** `quiet` suppresses the error toast, for background patches the user
   * never asked for and can do nothing about — a failure there must not look
   * like a failure of whatever they just did. */
  updateDelivery: (id: string, patch: Partial<Delivery>, opts?: {
    quiet?: boolean;
    /** Edición manual de la ventana (lote 2): el `updated_at` que tenía la orden al abrirla. Si otra persona la cambió, no se pisa. */
    versionEsperada?: string | null;
    /** Las fotos que tenía la pantalla al abrirla: con `photos` en el parche, se unen con las de la base y no se reescriben enteras. */
    fotosAntes?: readonly string[];
    /** Recibe el `updated_at` nuevo tras guardar (o el actual si hubo conflicto), para que la ventana siga su versión. */
    alGuardar?: (updated_at: string | null) => void;
  }) => Promise<boolean>;
  /** El documento que falta, puesto desde la fila de la tabla: escribe SOLO ese campo (D-310). */
  ponerDocumento: (id: string, campo: CampoDeDocumento, valor: string) => Promise<boolean>;
  /**
   * Ventas agrega material a su orden (D-339): una factura más y/o más pallets, en UNA escritura.
   * Deja el evento con la nota y, si la orden ya está en preparación, avisa a almacén.
   */
  agregarMaterial: (id: string, parche: EscrituraDeMaterial, nota: string) => Promise<boolean>;
  /**
   * «📅 Reprogramar» (D-500, D-534, D-549): la fecha nueva y la nota, por la función de la base `reprogramar_orden` (173),
   * que cambia SOLO la fecha y deja la nota en el historial. Sin la función, como antes: `updateDelivery` + `addNote`.
   * `nota` es lo que escribió la persona, sin componer. `true` si quedó guardada.
   */
  /** El 5.º argumento era la casilla del domingo (D-658), quitada el 2026-12-01: se deja vacío para no mover `opciones`. */
  /** `opciones.deshacer` (D-861): es el «Deshacer» del aviso; vuelve a la foto de antes, sin las preguntas de agendar. */
  reprogramarOrden: (id: string, fecha: string, nota: string, lang: "en" | "es", _sinCaso?: undefined, opciones?: { deshacer?: FotoDeReprogramacion; alFallar?: (motivo: string) => void }) => Promise<boolean>;
  /**
   * El chofer busca una factura en TODAS las órdenes por recoger (D-625, 188: `buscar_factura_para_recoger`), también en
   * las que no son suyas y que la RLS no le deja leer. `null` si falló (y lo avisa).
   */
  buscarFacturaParaRecoger: (texto: string) => Promise<import("@/lib/tomar-orden").OrdenParaTomar[] | null>;
  /** El chofer toma una orden ajena para recogerla, con motivo (D-625, 188: `tomar_orden_para_recoger`). `true` si quedó suya. */
  tomarOrdenParaRecoger: (id: string, motivo: string, lang: "en" | "es") => Promise<boolean>;
  /** Renumber a route's stops: `orderedIds` in their new visiting order gets
   * route_seq 0..n-1. Applied to local state FIRST and held there until every
   * write lands, so a realtime refetch can't interleave and snap stops back to
   * the old order. Returns false (and restores the previous order) on failure.
   * `loadNoById` optionally stamps each stop's truckload in the SAME guarded
   * write — needed when reordering whole truckloads, so the new grouping sticks
   * instead of being re-derived from truck capacity. */
  /** `loadAuto` records WHO grouped these loads: true = the optimizer (free to
   * regroup later), false = a person (leave it alone). Omitted leaves it as it
   * was, for moves that change order without changing the grouping. */
  /** `desde` (D-433): el primer `route_seq` —la secuencia va de `desde` a `desde`+n-1—. Las flechas y el selector de viaje
   * del Gestor numeran DESPUÉS de lo que el chofer ya recogió o entregó ese día (`inicioDeLaSecuencia`), para no empatar
   * con ello en «Mi ruta». Sin darlo, 0, como siempre. */
  /** `pickupSeqById` (D-443): where each order's pickup goes in the list. Only pass it when the database has the column
   *  (`tienePosicionDeRecogida`): writing a column that doesn't exist fails the whole update. */
  reorderStops: (orderedIds: string[], loadNoById?: Record<string, number | null>, loadAuto?: boolean, desde?: Numeracion, pickupSeqById?: Record<string, number | null>) => Promise<boolean>;
  /** Auto-optimizar al asignar (348): true si la base tiene `route_fixed` y `route_auto_state`. Sin las dos no se escribe nada. */
  hayAutoOptimizar: boolean;
  /** Fija (`fija` = true) o libera (false) las paradas que una persona colocó a mano (`route_fixed`). No-op si no hay 348. */
  fijaParadas: (ids: readonly string[], fija: boolean) => Promise<boolean>;
  /** Estado de la auto-optimización por ruta y día; la clave es `${plan_date}|${lane}` (ver claveDeRutaAuto). */
  estadoAutoDeRutas: ReadonlyMap<string, EstadoAutoDeRuta>;
  /** Guarda el estado de una ruta (upsert). Sin `huella`/`nota` conserva lo que había; `sumaIntento` suma uno a `intentos`. */
  marcaAutoDeRuta: (dia: string, lane: string, estado: EstadoAutoDeRuta["estado"], datos?: { huella?: string | null; nota?: string | null; sumaIntento?: boolean }) => Promise<boolean>;
  /** Las CARGAS de una orden que no cabe en el camión (D-452, migración 157): órdenes hermanas `#Xa`, `#Xb`.
   *  `partirCarga` mueve `resto` pallets de la orden `id` a una carga hermana NUEVA y devuelve su id (`null` si no se
   *  pudo: la base lo dice, o no tiene la 157). */
  partirCarga: (id: string, resto: number) => Promise<string | null>;
  /** La reentrega como carga de la misma orden (D-618, 185): `reentrega_como_carga`. Devuelve el id de la carga nueva. */
  reentregaComoCarga: (id: string, pallets: number, motivo: string, cargo: number) => Promise<string | null>;
  /** Cambia cuántos pallets lleva cada una de dos cargas hermanas; la suma no cambia. */
  reparteCargas: (a: string, b: string, palletsA: number) => Promise<boolean>;
  /** Cambia los pallets de VARIAS cargas hermanas a la vez (366, `reparte_cargas_varias`): la suma no cambia, cada una ≥ 1.
   *  Sin la 366 aplicada, con dos cargas usa `reparte_cargas` (157). */
  editarCargas: (cargas: { id: string; pallets: number }[], extra?: { quitar: string[]; nuevas: number[] }) => Promise<boolean>;
  /** Devuelve los pallets de `b` a `a` y borra `b` (queda en `deliveries_borradas`, 142). */
  juntarCargas: (a: string, b: string) => Promise<boolean>;
  /** «Juntar órdenes» (373): `principal` se queda con las facturas, pallets y cargo de `otras`, que quedan anuladas
   *  («Merged into #…»). Todo en `juntar_ordenes`, en una transacción; solo admin y logística. */
  juntarOrdenes: (principal: string, otras: string[]) => Promise<boolean>;
  /** TRANSFERENCIA POR RELEVO de una orden de tienda a tienda (D-898, migración 256; regla en `lib/relevo`). La orden pasa
   *  a ser el paso a («Tr-1111-a», hasta la tienda de relevo) y nace el paso b («Tr-1111-b», de ahí al destino), que se
   *  recoge el día `fecha`. Devuelve el id del paso b (`null` si no se pudo: la base lo dice, o no tiene la 256). */
  activarRelevo: (id: string, tienda: string, fecha: string) => Promise<string | null>;
  /** «↩ Iniciar devolución» (440, `iniciar_devolucion`): crea la orden DE-… que recoge lo entregado y lo lleva a una tienda.
   *  El error vuelve dicho en claro, con su código, para que la tarjeta lo enseñe sin cerrarse. */
  iniciarDevolucion: (datos: import("@/lib/devolucion").DatosDeDevolucion) => Promise<import("@/lib/devolucion").ResultadoDeDevolucion>;
  /** Deshace el relevo mientras el paso a no se haya recogido: vuelve a ser UNA orden, con su destino final. */
  deshacerRelevo: (id: string) => Promise<boolean>;
  /** Los pasos del relevo de esa orden con quién y cuándo (`pasos_del_relevo`: también los que la RLS no deja leer a un
   *  chofer). Sin la función, o en el demo, salen de las filas a la vista. */
  pasosDelRelevo: (id: string) => Promise<import("@/lib/relevo").PasoParaVer[]>;
  /** Borra una orden. `true` solo si la base devolvió la fila (D-383): un DELETE que la política no deja
   * pasar vuelve limpio con CERO filas, y entonces la orden se queda en la lista y se avisa. */
  deleteDelivery: (id: string) => Promise<boolean>;
  /** Move an order to a new workflow stage and log the event. `extra` merges
   * additional column updates into the SAME write (e.g. proof-of-delivery),
   * so they persist atomically instead of being clobbered by a follow-up save. */
  /**
   * Mueve la etapa, escribe `extra` con ella y deja el evento de auditoría.
   *
   * `kind` es opcional y por defecto es la propia etapa, que es como se ha escrito siempre. Existe
   * para los gestos que **no son «la etapa cambió» a secas** y que hay que poder distinguir en el
   * historial años después: hoy, «Dejar en tienda» (D-224), que vuelve a `ready` igual que una
   * reversión normal pero significa otra cosa.
   */
  setStage: (id: string, stage: Stage, note?: string, extra?: Partial<Delivery>, kind?: string, opciones?: { alFallar?: (motivo: string) => void }) => Promise<boolean>;
  /**
   * Carga parcial al recoger en UNA escritura en la base (357, `carga_parcial`): el resto y la original, o nada.
   * `estado: "sin-funcion"` = la 357 no está aplicada (o modo enseñanza): quien llama usa el camino de antes.
   */
  cargaParcial: (args: { pedido: Delivery; pallets: number; clave: string; cambios: Record<string, unknown>; nota: string; notaResto: string }) => Promise<ResultadoCargaParcial>;
  /** «Restaurar orden» (admin, D-NEXT): a dónde volvería una anulada, o por qué no puede, con sus órdenes ligadas leídas ahora. */
  planDeRestaurarOrden: (id: string) => Promise<PlanDeRestaurar>;
  /** La restaura. `fecha`: la nueva, cuando el plan la pide. `false` si no se guardó (ya se avisó por qué). */
  restaurarOrden: (id: string, fecha: string | null) => Promise<boolean>;
  eventsFor: (deliveryId: string) => OrderEvent[];
  /** Append a free-text note to an order's activity thread. */
  addNote: (deliveryId: string, text: string) => Promise<void>;
  /** Deja en el historial un gesto del chofer que NO cambia la etapa: saltar, retomar o «rechazada por el cliente»
   *  (D-487, `lib/acciones-parada.ts`). `true` si quedó guardado. */
  marcarParada: (deliveryId: string, kind: string, note: string | null) => Promise<boolean>;

  // settings
  saveSettings: (patch: Partial<Settings>) => Promise<void>;

  // user management
  /** Either `email` or `username` — a person with no company address signs in
   * with a username instead (see lib/username). */
  addUser: (input: { email?: string; username?: string; full_name: string; role: UserRole; password?: string; store?: string | null; quiet?: boolean }) => Promise<{ ok: boolean; id?: string; email?: string; username?: string | null; signInWith?: string; password?: string; can_reset_own_password?: boolean; error?: string }>;
  /** Change how someone signs in. Admin only; never touches passwords. */
  setUserIdentity: (id: string, patch: { username?: string | null; email?: string | null }) => Promise<{ ok: boolean; error?: string }>;
  /** Give someone a new password: the one passed in, or (without it) one generated server-side and returned once.
   * For the account with no email that can't reset its own. The caller shows why a password was rejected. */
  resetUserPassword: (id: string, password?: string) => Promise<ResultadoDeContrasena>;
  updateUserRole: (userId: string, role: Profile["role"]) => Promise<void>;
  updateUserName: (userId: string, name: string) => Promise<void>;
  /** El título escrito a mano de la pastilla de esta persona, y su color (D-252).
   * Vacío = null en las dos columnas: la pastilla vuelve a ser la del rol. Solo un
   * admin puede escribirlas y lo hace cumplir la base (guard_profile_privileged_columns,
   * 104), no este método. */
  updateUserTitle: (userId: string, patch: { title: string | null; title_color: string | null }) => Promise<void>;
  /** Assign the store a warehouse worker / driver is scoped to (null = none). */
  updateUserStore: (userId: string, store: string | null) => Promise<void>;
  /** Qué tiendas ve esa persona (D-315). Lista vacía = todas, como antes de la 131. */
  updateUserVisibleStores: (userId: string, stores: string[]) => Promise<void>;
  /** Grant a specific person extra capabilities on top of their role. */
  updateUserPermissions: (userId: string, permissions: string[]) => Promise<void>;
  /** Grant or revoke access to another module (today: recruiting) and its
   * permission tier there. Deliberately separate from updateUserRole — this
   * writes recruiting_role/module_access, never the deliveries `role` column
   * on the same shared profiles row (D-053; see D-050/D-052 for the bug this
   * confusion caused before). `recruiting_role` is ignored when
   * `granted` is false. */
  updateUserRecruitingAccess: (userId: string, patch: { granted: boolean; recruiting_role: string | null }) => Promise<void>;
  /** Same shape as updateUserRecruitingAccess, for the timetracker module
   * (D-064). Writes timetracker_role/module_access, never `role`. */
  /** Fichaje no tiene rol propio (084): el escalafón es el de Time Tracker. Esto solo
   *  otorga o quita el módulo. */
  /** ERP access = the module flag, plus its own tier `erp_role` (staff|manager|admin) since
   *  D-181. On grant without an explicit role, defaults to the lowest tier (staff). Same shape
   *  as updateUserRecruitingAccess/Timetracker: the role selector calls this with the tier. */
  updateUserErpAccess: (userId: string, patch: { granted: boolean; erp_role?: string | null }) => Promise<void>;
  /** RTG PROMOS (migración 140): solo la casilla. No hay columna de rol que escribir — quién aprueba
   *  sale de `role` y de la tienda, y eso ya se edita en Identidad. */
  updateUserPromosAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserEstimatorAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserSurveysAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserLeadsAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserCustomersAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserWarehouseOpsAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  /** D-908 (265): el nivel dentro de Warehouse Ops (`profiles.warehouse_ops_role`). No toca la casilla. */
  updateUserWarehouseOpsRole: (userId: string, nivel: string) => Promise<void>;
  /** Deliveries is granted like any other module since D-100 — `role` stays put. */
  updateUserDeliveriesAccess: (userId: string, patch: { granted: boolean }) => Promise<void>;
  updateUserTimetrackerAccess: (userId: string, patch: { granted: boolean; timetracker_role: string | null }) => Promise<void>;
  /**
   * Otorga y/o quita VARIOS módulos a la MISMA persona en UNA sola escritura (D-936). Resuelve el
   * «lost update» de llamar a los `updateUser…Access` uno por uno en el mismo handler: cada uno leía
   * el `module_access` del closure (sin refrescar entre llamadas), así que al conceder varios a la
   * vez cada escritura partía del array viejo y pisaba las anteriores — solo persistía el último.
   *
   * Aquí se lee la fila FRESCA de la base una sola vez (`module_access`, `recruiting_role`,
   * `timetracker_role`), se aplican TODOS los grant/revoke juntos, se ajustan los roles de escalafón
   * (recruiting → recruiter/null, timetracker → employee/null) cuando esos módulos están en el plan,
   * y se hace UN solo `update`. Optimista en memoria una vez. Error → avisa, `reloadAll`, `{ ok:false }`.
   */
  updateUserModules: (userId: string, cambios: { grant?: ModuleAccessKey[]; revoke?: ModuleAccessKey[] }) => Promise<{ ok: boolean }>;
  deleteUser: (userId: string) => Promise<boolean>;

  /** Milestones completed with no signal, still waiting to reach the server.
   * Drives the "saved, will send" banner so a driver can see nothing is lost. */
  pendingSync: number;
  /** True while the queue is being replayed. */
  syncing: boolean;

  // live driver GPS (las posiciones de los choferes van en `useUbicacionesDeChoferes()`, fuera de este contexto)
  /** Report this device's position. Silent on failure — the next fix is
   * seconds away and a driver doesn't need an error for a dropped ping. */
  pushLocation: (fix: {
    lat: number; lng: number;
    accuracy_m?: number | null; speed_mps?: number | null; heading?: number | null;
    battery_pct?: number | null; recorded_at?: string;
  }) => Promise<boolean>;

  // driver availability (vacation / sick / vehicle maintenance)
  availability: DriverAvailability[];
  addAvailability: (seed: Omit<DriverAvailability, "id" | "created_at" | "created_by">) => Promise<void>;
  removeAvailability: (id: string) => Promise<void>;

  // driver shift clock (idle-time KPI)
  shifts: DriverShift[];
  clockIn: (driverId: string, note?: string | null) => Promise<void>;
  /** `at` (ISO): a qué hora terminó de verdad, si no es ahora (el corte del GPS cierra el turno automático a su hora). */
  clockOut: (driverId: string, at?: string) => Promise<void>;
  /** D-714: el rastreador escribe el último estado del GPS en el turno abierto (migración 206). */
  marcaGpsDelTurno: (shiftId: string, gps: string) => Promise<void>;

  // logistics-manager driver incident log (things that cost the company money)
  incidents: DriverIncident[];
  addIncident: (inc: Omit<DriverIncident, "id" | "created_at" | "created_by">) => Promise<boolean>;
  removeIncident: (id: string) => Promise<void>;
}

// Teaching-mode sandbox: a local diff over the live data. `created` are orders
// that exist only in the sandbox; `updated` are field patches keyed by real id;
// `deleted` are real ids hidden while practising. None of this ever hits the DB.
type Overlay = { created: Delivery[]; updated: Record<string, Partial<Delivery>>; deleted: Set<string>; events: OrderEvent[] };
const emptyOverlay = (): Overlay => ({ created: [], updated: {}, deleted: new Set(), events: [] });
// The teaching sandbox is persisted here so practice changes survive reloads
// until "Reset sandbox" is pressed (the Set is stored as an array for JSON).
const TEACHING_OVERLAY_KEY = "rtg_teaching_overlay";

/** El botón que puede llevar el aviso de abajo (D-861, «Deshacer» tras reprogramar). */
export interface AccionDelAviso { etiqueta: string; alTocar: () => void }
export interface OpcionesDelAviso { accion?: AccionDelAviso; ms?: number }

export const Ctx = createContext<DataState | null>(null);

export function useData(): DataState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useData must be used within DataProvider");
  return ctx;
}

/** How much order history the client keeps in memory. See reloadAll(). */
const EVENTS_WINDOW = 1000;
/**
 * How far back the deliveries the client holds reach, in days (G-16, D-201).
 *
 * `deliveries.select("*")` came down whole on every load and every realtime reload, growing
 * forever. The window is by DATE, not by count: everything with a delivery_date or input_date in
 * the last N days, PLUS everything not finished yet (so an old pending order never drops out),
 * PLUS anything still undated. Why 120: the working queues reach back one day (RETENTION_DAYS_BACK),
 * a salesperson can search 30 days back, the dashboard defaults to 30 and the summary offers up to
 * 90 — 120 covers a quarter of KPIs with margin. Older history is loaded ON DEMAND by the screens
 * that need it (`ensureDeliveriesSince`), never by this provider on its own.
 */
export const DELIVERIES_WINDOW_DAYS = 120;
/** Cuántas filas de una ruta se escriben a la vez al reordenarla (D-1145). */
export const ESCRITURAS_A_LA_VEZ = 6;
/** D-805: cuánto espera, como mínimo, entre dos recargas por volver a la app. */
export const RECARGA_AL_VOLVER_MS = 20_000;
/** Stages that are finished: an order in any other stage stays loaded no matter how old. */
const OPEN_STAGES_FILTER = "stage.not.in.(delivered,canceled)";

/**
 * `soloOrden` (D-879): el proveedor para la ficha de UNA orden fuera de Entregas (el historial de Clientes). Pide solo
 * esa orden y sus eventos, más ajustes y perfiles (lo que la ficha lee); nada de avisos, turnos ni ubicaciones. Las
 * escrituras y la RLS son las mismas: es el mismo proveedor, con la lectura acotada (`lib/customers/abrir-trato.ts`).
 */
export function DataProvider({ children, me, soloOrden }: { children: React.ReactNode; me: Profile | null; soloOrden?: string }) {
  const supabase = useMemo(() => createClient(), []);
  // Offline messages are read by a driver mid-route, so they follow the
  // app language like everything else they see.
  const { lang } = usePrefs();
  const [ready, setReady] = useState(false);
  const [authGone, setAuthGone] = useState(false);

  // ---- Admin "view as" sandbox: preview the app as any role, admin-only. ----
  const realRole: UserRole | null = me?.role ?? null;
  const [viewAs, setViewAsState] = useState<UserRole | null>(null);
  useEffect(() => {
    if (realRole !== "admin") { setViewAsState(null); return; }
    try {
      const raw = localStorage.getItem("rtg_view_as");
      if (raw && raw !== "admin") setViewAsState(raw as UserRole);
    } catch { /* ignore */ }
  }, [realRole]);
  const setViewAs = useCallback((r: UserRole | null) => {
    setViewAsState(r);
    try {
      if (r) localStorage.setItem("rtg_view_as", r);
      else localStorage.removeItem("rtg_view_as");
    } catch { /* ignore */ }
  }, []);
  // D-744: memoizado: solo cambia cuando cambia el perfil, el rol real o «ver como»; antes era un objeto nuevo por render al suplantar.
  const effectiveMe: Profile | null = useMemo(
    () => (me && realRole === "admin" && viewAs ? { ...me, role: viewAs } : me),
    [me, realRole, viewAs],
  );

  // ---- Teaching mode: local sandbox overlay on the live data (see Overlay). ----
  const [teaching, setTeachingState] = useState(false);
  useEffect(() => {
    setTeachingState(leeEnsenanza(localStorage));
    // La burbuja general (D-623) la enciende y la apaga desde cualquier app y avisa con este evento.
    const alCambiar = () => setTeachingState(leeEnsenanza(localStorage));
    window.addEventListener(EVENTO_ENSENANZA, alCambiar);
    return () => window.removeEventListener(EVENTO_ENSENANZA, alCambiar);
  }, []);
  const setTeaching = useCallback((v: boolean) => {
    setTeachingState(v);
    // Con las cookies: el mismo interruptor vale para todas las apps (D-626).
    escribeEnsenanza(localStorage, v, { doc: document, idioma: lang });
    window.dispatchEvent(new CustomEvent(EVENTO_ENSENANZA));
  }, [lang]);

  // D-990: un CHOFER de verdad (no un admin «viendo como» chofer) nunca queda en práctica: en ruta, una marca de
  // «recogido/entregado» que solo se simula es una entrega perdida. Si lo trae prendido, se apaga solo.
  useEffect(() => {
    if (realRole === "driver" && teaching) setTeaching(false);
  }, [realRole, teaching, setTeaching]);

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [users, setUsers] = useState<Profile[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  // Auto-optimizar al asignar (348): dos cosas de la base, comprobadas en cada carga (`cargaEstadoAuto`). Sin las dos,
  // `hayAutoOptimizar` es false y la app se comporta como antes.
  const [columnaFijadaOk, setColumnaFijadaOk] = useState(false);
  const [tablaAutoOk, setTablaAutoOk] = useState(false);
  const [estadoAutoDeRutas, setEstadoAutoDeRutas] = useState<ReadonlyMap<string, EstadoAutoDeRuta>>(() => new Map());
  const hayAutoOptimizar = columnaFijadaOk && tablaAutoOk;
  // Set while a multi-row write (e.g. renumbering a route's stops) is in
  // flight. Realtime echoes arriving mid-write would otherwise refetch a
  // half-committed snapshot and visibly undo the change.
  const writingRef = useRef(false);
  // Guards against two flushes overlapping (the timer firing while the
  // "online" event is already replaying) and double-sending a milestone.
  const flushingRef = useRef(false);
  // reloadAll is defined below; the flusher reaches it through a ref so it
  // doesn't have to be declared before it.
  const reloadAllRef = useRef<(() => Promise<void>) | null>(null);
  const logEventRef = useRef<((id: string, kind: string, note?: string) => Promise<void>) | null>(null);
  // Dónde está cada chofer AHORA: un almacén aparte (lib/ubicaciones-de-choferes.tsx). Un ping de GPS ya no
  // repinta a los consumidores de `useData()`; solo a quien usa `useUbicacionesDeChoferes()`.
  const [almacenUbicaciones] = useState(() => crearAlmacenDeUbicaciones());
  // ---- Teaching-mode sandbox ----
  // Teaching mode is a purely LOCAL overlay on top of the real, live data:
  // creations, edits and deletions are recorded here and NEVER written to the
  // database, so nothing a user does in teaching mode is visible to anyone else.
  // Because the real `deliveries` keep updating from realtime, changes other
  // people make to the LIVE data still flow in underneath the sandbox while you
  // practice. The sandbox PERSISTS (localStorage) across reloads and across
  // toggling teaching off/on — practice changes stay until "Reset sandbox".
  const [overlay, setOverlay] = useState<Overlay>(emptyOverlay);
  const overlayLoaded = useRef(false);
  // Restore a saved sandbox on first load.
  useEffect(() => {
    if (overlayLoaded.current) return;
    overlayLoaded.current = true;
    try {
      const raw = localStorage.getItem(TEACHING_OVERLAY_KEY);
      if (raw) {
        const o = JSON.parse(raw);
        setOverlay({
          created: Array.isArray(o.created) ? o.created : [],
          updated: o.updated && typeof o.updated === "object" ? o.updated : {},
          deleted: new Set(Array.isArray(o.deleted) ? o.deleted : []),
          events: Array.isArray(o.events) ? o.events : [],
        });
      }
    } catch { /* ignore */ }
  }, []);
  // Persist the sandbox whenever it changes; clear the key once it's empty.
  useEffect(() => {
    if (!overlayLoaded.current) return;
    try {
      const empty = overlay.created.length === 0 && Object.keys(overlay.updated).length === 0
        && overlay.deleted.size === 0 && overlay.events.length === 0;
      if (empty) localStorage.removeItem(TEACHING_OVERLAY_KEY);
      else localStorage.setItem(TEACHING_OVERLAY_KEY, JSON.stringify({ ...overlay, deleted: [...overlay.deleted] }));
    } catch { /* ignore */ }
  }, [overlay]);
  const [events, setEvents] = useState<OrderEvent[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [availability, setAvailability] = useState<DriverAvailability[]>([]);
  const [shifts, setShifts] = useState<DriverShift[]>([]);
  // G-8 (D-200): clock in / out tapped with no signal wait here; `shifts` below is the
  // server's list with the queue applied over it, so a queued "out" ends the shift on screen
  // (and stops the GPS) the moment the driver taps.
  const [shiftOutbox, setShiftOutbox] = useState<ShiftOp[]>([]);
  useEffect(() => { if (typeof window !== "undefined") setShiftOutbox(loadShiftOutbox(window.localStorage)); }, []);
  const shiftsView = useMemo(() => applyShiftOutbox(shifts, fichajesDe(shiftOutbox, me?.id)), [shifts, shiftOutbox, me?.id]);
  const [incidents, setIncidents] = useState<DriverIncident[]>([]);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  /** El mismo aviso, dándole además el texto a quien llamó (`alFallar` de `addDelivery` y `setStage`). */
  const avisaTambienA = useCallback((alFallar?: (motivo: string) => void) => (msg: string) => { avisaTalCual(msg); alFallar?.(msg); }, [avisaTalCual]);

  // What the app actually renders. In live mode that's just the real rows; in
  // teaching mode it's the real rows with the local sandbox diff applied on top
  // (hide deleted, patch updated, prepend sandbox-created).
  // ---- Outbox: milestones completed with no signal -------------------------
  const [colaEntera, setOutbox] = useState<OutboxItem[]>([]);
  /** Solo lo de esta persona: es lo que se pinta y lo que se cuenta como pendiente. */
  const outbox = useMemo(() => outboxDe(colaEntera, me, deliveries), [colaEntera, me, deliveries]);
  /** De quién es la sesión del navegador ahora: pudo cambiar en otra pestaña después de cargar esta. */
  const quienTieneLaSesion = useCallback(async () => (await supabase.auth.getSession()).data.session?.user.id ?? null, [supabase]);
  const [syncing, setSyncing] = useState(false);
  // Loaded after mount so the server render and the first client render agree.
  useEffect(() => { setOutbox(loadOutbox()); }, []);

  const enqueue = useCallback((item: OutboxItem) => {
    guardaEnOutbox(item);
    setOutbox((prev) => [...prev, item]);
  }, []);

  /** Message shown when a milestone is stored instead of sent. */
  const t_offlineSaved = useCallback(
    () => (lang === "es"
      ? "Sin señal — guardado y se enviará solo"
      : "No signal — saved, will send by itself"),
    [lang],
  );

  /**
   * Replay everything waiting. Each item is removed only once the server has
   * taken it, so a failure mid-queue leaves the rest to try again rather than
   * dropping work. Solo sale lo de quien tiene la sesión (`vaciaOutbox`).
   */
  const sinDuenoPreguntados = useRef({ de: "", mapa: new Map<string, SinDueno>() });
  const flushOutbox = useCallback(async () => {
    if (flushingRef.current || !me) return;
    if (!loadOutbox().length) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    flushingRef.current = true;
    setSyncing(true);
    let resueltos: string[] = [];
    const hoy = new Date().toLocaleDateString("en-CA");
    // Con otra persona, u otro día, se vuelve a preguntar.
    if (sinDuenoPreguntados.current.de !== `${me.id}@${hoy}`) sinDuenoPreguntados.current = { de: `${me.id}@${hoy}`, mapa: new Map() };
    try {
      const r = await vaciaOutbox({
        yo: me,
        quien: quienTieneLaSesion,
        preguntados: sinDuenoPreguntados.current.mapa,
        ordenDe: async (id) => {
          const { data, error } = await supabase.from("deliveries").select("assigned_driver, stage, order_no, order_code, order_suffix").eq("id", id).maybeSingle();
          if (error) throw error;
          return data as OrdenDelHito;
        },
        envia: async (it, parche) => {
          const escribe = (p: Partial<Delivery>) => supabase.from("deliveries").update({ ...p, stage: it.stage }).eq("id", it.deliveryId);
          let { error, status } = await escribe(parche);
          // Como en `setStage`: si hoy es un día cerrado, la recogida va sin la fecha que puso la app.
          if (error && parche.delivery_date && /closed for deliveries/i.test(error.message ?? "")) {
            const sinFecha = { ...parche };
            delete sinFecha.delivery_date;
            ({ error, status } = await escribe(sinFecha));
          }
          if (error) {
            if (esFalloPasajero(error, status)) return "offline";
            if (await quienTieneLaSesion() !== me.id) return "offline";   // lo rechazó la sesión de otra persona
            // The server refused it (e.g. the order moved on without us).
            // Retrying forever would never help, so drop it and say so.
            notify(lang === "es"
              ? `No se pudo enviar un cambio: ${avisoDeLaBaseAlAdmin(realRole, error.message, lang) ?? mensajeDelGuard(error.message, lang) ?? error.message}`
              : `A queued change was rejected: ${avisoDeLaBaseAlAdmin(realRole, error.message, lang) ?? mensajeDelGuard(error.message, lang) ?? error.message}`);
            return "rejected";
          }
          if (await quienTieneLaSesion() === me.id) void logEventRef.current?.(it.deliveryId, it.kind ?? it.stage, it.note);
          return "ok";
        },
      });
      resueltos = r.resueltos;
      // Una vez por persona, en cualquier pestaña; lo que hay que marcar de nuevo, una vez al día y más rato en pantalla.
      const aviso = await quienTieneLaSesion() === me.id ? avisoParaEstaPersona(me, r, lang, hoy) : null;
      if (aviso) notify(aviso, { ms: r.porMarcar.length ? 20_000 : 9000 });
    } finally {
      if (resueltos.length) setOutbox((prev) => prev.filter((i) => !resueltos.includes(i.id)));
      flushingRef.current = false;
      setSyncing(false);
      if (resueltos.length) void reloadAllRef.current?.();
    }
  }, [supabase, notify, lang, me, realRole, quienTieneLaSesion]);

  // D-805 (Roberto: el chofer «skipped the Edinburg stop because it didn't show on the app and he had to refresh
  // it»): al VOLVER a la app (la pestaña vuelve a verse, la ventana recupera el foco, vuelve la red) se recarga todo,
  // como mucho una vez cada 20 s. El canal de realtime no avisa cuando muere con el teléfono dormido (`subscribe()`
  // sin estado), y hasta aquí una parada asignada mientras tanto no aparecía hasta recargar a mano.
  const ultimaRecargaAlVolver = useRef(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const alVolver = () => {
      if (document.visibilityState === "hidden") return;
      const ahora = Date.now();
      if (ahora - ultimaRecargaAlVolver.current < RECARGA_AL_VOLVER_MS) return;
      ultimaRecargaAlVolver.current = ahora;
      void reloadAllRef.current?.();
    };
    window.addEventListener("online", alVolver);
    window.addEventListener("focus", alVolver);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.removeEventListener("online", alVolver);
      window.removeEventListener("focus", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, []);

  // Try whenever the connection comes back, when the driver returns to the
  // app, and on a slow timer as a backstop for a flaky signal that never
  // fires a clean "online" event.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBack = () => void flushOutbox();
    window.addEventListener("online", onBack);
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    const id = setInterval(onBack, 60_000);
    void flushOutbox();
    return () => {
      window.removeEventListener("online", onBack);
      window.removeEventListener("focus", onBack);
      document.removeEventListener("visibilitychange", onBack);
      clearInterval(id);
    };
  }, [flushOutbox]);

  const effectiveDeliveries = useMemo(() => {
    if (!teaching) return applyOutbox(deliveries, outbox);
    const base = deliveries
      .filter((c) => !overlay.deleted.has(c.id))
      .map((c) => (overlay.updated[c.id] ? { ...c, ...overlay.updated[c.id] } : c));
    return [...overlay.created, ...base];
  }, [teaching, deliveries, overlay, outbox]);

  // Los eventos, con los de la capa local en enseñanza (D-540): sin esto, «📍 Llegué» no cambiaba nada en «Mi ruta».
  const effectiveEvents = useMemo(() => eventosVisibles(events, overlay.events, teaching), [events, overlay.events, teaching]);

  // Make sure the access token isn't stale before reading. Without this, a
  // token that expired while the tab sat in the background (browsers
  // throttle background timers, so the client's own auto-refresh can lag)
  // doesn't fail loudly — RLS just treats the request as effectively
  // anonymous, PostgREST returns 200 with an empty array, and reloadAll
  // below cheerfully overwrites real state with nothing (`if (d.data)` is
  // true for `[]` too). Looks exactly like "all the data disappeared" with
  // no error anywhere — this pattern hit the Users page, timetracker, and
  // this board itself the same day, always fixed by a manual re-login.
  // Refreshing proactively here catches the common case (ordinary expiry)
  // before a fetch ever runs, instead of discovering it after the fact.
  // Marcado cuando una carga se cae. El efecto de abajo lo mira para reintentar; sin él,
  // "no tener que refrescar" dependería de que el primer intento gane la carrera contra
  // la navegación que lo canceló.
  const loadFailedRef = useRef(false);
  // La sesión se murió del todo. En un ref además de en el estado porque el efecto de
  // recuperación se monta una sola vez y no vuelve a leer las props.
  const authGoneRef = useRef(false);
  // Si el último fallo de la carga entera vale la pena reintentarlo solo (5xx, tiempo agotado, red) o no (un 4xx):
  // lo lee el reintentador de abajo (D-NEXT carga de Supabase). Los intentos de la racha los lleva él.
  const loadRetryableRef = useRef(true);
  // Una carga entera a la vez (crearColaDeCarga): con una en vuelo, las que llegan comparten UNA en cola que empieza al
  // terminar aquella, así quien recarga tras guardar ve su escritura.
  const [colaDeCarga] = useState(() => crearColaDeCarga());
  const ensureSession = useCallback(async () => {
    // Devuelve si HAY sesión, y eso es lo importante ahora. Antes solo refrescaba y se
    // encogía de hombros; reloadAll seguía y disparaba las consultas igual.
    //
    // Sin sesión, supabase-js manda la clave anónima como Authorization, así que las
    // consultas salían como `anon`. Eso venía "funcionando" porque anon tenía SELECT sobre
    // todo — es decir, la app servía datos sin autenticar y no se notaba. Al retirarle esos
    // permisos (081) el error salió a la luz: 401 "permission denied for table profiles".
    //
    // Se sigue tragando cualquier excepción, por la razón de D-088: un fetch cancelado a
    // media navegación no debe tumbar la carga. Pero ahora dice que no la tiene, y quien
    // llama decide en vez de preguntar a la base sin credenciales.
    // Tres estados, no dos (ver session-guard.ts). El que faltaba es "gone": la sesión
    // caducó de verdad y reintentar no la va a resucitar. Antes ese caso se confundía con
    // un fallo pasajero, se reintentaba en vano y la pantalla se quedaba vacía y muda.
    const estado = await checkSession(supabase);
    if (estado === "gone") { authGoneRef.current = true; setAuthGone(true); }
    // Y se puede VOLVER de «gone» (D-229). Antes esto era un camino de ida: el ref se ponía a
    // `true` y no lo bajaba nadie, así que un aviso levantado por una carrera entre clientes
    // —dos refrescando el mismo token a la vez— se quedaba puesto aunque la sesión estuviera
    // viva, y solo se salía recargando la página.
    else if (estado === "ok" && authGoneRef.current) { authGoneRef.current = false; setAuthGone(false); }
    return estado === "ok";
  }, [supabase]);

  // Envuelto entero, y no solo ensureSession() (D-088). Aquel arreglo tapó UNA de las
  // formas de que reloadAll() muriera antes de setReady(true); las consultas de abajo
  // pueden hacer lo mismo. Un fetch cancelado a media navegación —y abrir la app o
  // cambiar de módulo ES una navegación— hace que Promise.all rechace, y la pantalla
  // se queda como estaba: vacía, sin error, hasta que alguien refresca a mano.
  //
  // Dos cosas, porque una sola no basta:
  //   · finally { setReady(true) } — nunca se queda colgada en "cargando";
  //   · un reintento marcado, que el efecto de recuperación dispara al volver el foco
  //     o la conexión. Sin eso, "no tener que refrescar" seguiría dependiendo de que
  //     el primer intento gane la carrera.
  // Floor of the order history currently loaded (YYYY-MM-DD), or null once a screen asked for
  // all of it. reloadAll and the realtime reloads read it so they never load LESS than a screen
  // already extended to.
  const deliveriesFloorRef = useRef<string | null>(shiftDateISO(todayISO(), -DELIVERIES_WINDOW_DAYS));
  // Sin `photos` ni `photo_meta` (D-562, 177): las fotos van en base64 dentro de la fila, y con `select("*")` la lista
  // llegó a 6,4 MB por carga —4 entregas con ~5 MB de fotos— y la app se quedaba en «Cargando…». La ficha de una orden
  // baja sus fotos aparte (lib/fotos-de-la-orden.ts). Si la 177 aún no está aplicada, `photo_count` no existe y se
  // reintenta sin él: pedir una columna que falta tumbaría la lista entera.
  const deliveriesQuery = useCallback(async () => {
    const pedir = (columnas: string) => {
      const q = supabase.from("deliveries").select(columnas).eq("is_training", false);
      if (soloOrden) return q.eq("id", soloOrden);
      const floor = deliveriesFloorRef.current;
      return (floor
        ? q.or(`delivery_date.gte.${floor},input_date.gte.${floor},delivery_date.is.null,${OPEN_STAGES_FILTER}`)
        : q
      ).order("order_no", { ascending: false });
    };
    // Las opcionales (D-722: plan_rank) se piden con `leeConOpcionales`: si la base no las tiene, se quitan y se vuelve a
    // leer, en vez de perder la lista entera. Es lo que ya hacía `faltaPhotoCount` para photo_count, a mano.
    const conOpcionales = (base: string) => leeConOpcionales((columnas) => pedir(columnas), base, COLUMNAS_OPCIONALES_DE_LA_LISTA);
    const r = await conOpcionales(COLUMNAS_DE_LA_LISTA);
    return faltaPhotoCount(r.error) ? await conOpcionales(COLUMNAS_DE_LA_LISTA_SIN_CONTEO) : r;
  }, [supabase, soloOrden]);

  /**
   * One loader per query (G-15, D-201): `reloadAll` runs all nine; a realtime event runs ONLY
   * the one for the table that changed (see lib/realtime-reload.ts). Each loader fetches and
   * applies its own state, and returns the raw result so the caller can spot a returned error.
   */
  const loaders = useMemo<Record<QueryName, () => Promise<{ error: unknown } | { data: unknown }>>>(() => {
    const todos: Record<QueryName, () => Promise<{ error: unknown } | { data: unknown }>> = {
    settings: async () => {
      const r = await supabase.from("settings").select("*").eq("id", 1).maybeSingle();
      if (r.data) setSettings(r.data as Settings);
      return r;
    },
    // `username` and `permissions` were missing here, and both are read by
    // the UI. The username never reached the browser, so the Users dialog
    // showed an empty box for a name that WAS saved, hid the "remove email"
    // button, and turned clearing an email into "give them a username
    // first" — a message about a value that was sitting in the database all
    // along. Select what the app actually uses.
    // recruiting_role/timetracker_role + module_access ride along here (not
    // just on `me` in the layout) so the Users page can show/edit another
    // person's module access without a second round trip (D-053, D-064).
    profiles: async () => {
      // M1 (290): la LISTA de gente (nombre/rol/tienda… de TODOS) viene de la VISTA pública `perfiles_publicos`, que no
      // expone lo sensible. Los campos sensibles (`username`, `permissions`) se leen APARTE de `profiles`: la RLS
      // devuelve todas las filas para admin/RR. HH. (sus paneles los necesitan) y solo la propia para los demás. Se
      // juntan por id. `warehouse_ops_role` ya va en la vista.
      const pub = await supabase.from("perfiles_publicos")
        .select("id, full_name, role, store, visible_stores, avatar_url, recruiting_role, module_access, timetracker_role, erp_role, customers_role, warehouse_ops_role, title, title_color, left_at")
        .order("full_name");
      if (pub.error) {
        // La vista aún no existe (290 sin aplicar, p. ej. deploy antes de la migración): se cae a la tabla como antes,
        // con el nivel de Warehouse Ops en una lectura aparte y tolerante (265).
        const [r, niveles] = await Promise.all([
          supabase.from("profiles").select("id, full_name, username, role, store, visible_stores, permissions, avatar_url, recruiting_role, module_access, timetracker_role, erp_role, title, title_color, left_at").order("full_name"),
          supabase.from("profiles").select("id, warehouse_ops_role").not("warehouse_ops_role", "is", null),
        ]);
        if (r.data) {
          const nivelDe = new Map(((niveles.error ? [] : niveles.data) ?? []).map((n) => [n.id as string, n.warehouse_ops_role as string | null]));
          setUsers((r.data as Profile[]).map((u) => ({ ...u, warehouse_ops_role: nivelDe.get(u.id) ?? null })));
        }
        return r;
      }
      const sens = await supabase.from("profiles").select("id, username, permissions");
      const sensDe = new Map(((sens.error ? [] : sens.data) ?? []).map((s) => [s.id as string, s as { username: string | null; permissions: string[] | null }]));
      setUsers((pub.data as Profile[]).map((u) => {
        const s = sensDe.get(u.id);
        return { ...u, username: s?.username ?? null, permissions: s?.permissions ?? [] } as Profile;
      }));
      return pub;
    },
    // Teaching mode never loads from the DB — the live (non-training) rows are
    // always the base, and the sandbox lives only in the local overlay.
    // Windowed (G-16): see DELIVERIES_WINDOW_DAYS. `deliveriesQuery` honours whatever a
    // screen already asked for on demand, so a realtime reload never narrows it back.
    deliveries: async () => {
      const r = await deliveriesQuery();
      if (r.data) setDeliveries(r.data as unknown as Delivery[]);
      return r;
    },
    // Bounded, and it was not before. 855 rows / 376 kB today, downloaded in full on EVERY
    // page load and growing forever — the single biggest thing between opening the app and
    // seeing it. The two screens that read it (the audit feed and the dashboard's approval
    // turnaround) both work on recent activity; neither pages back through the whole history.
    // The audit page says when it is showing a capped window.
    order_events: async () => {
      const base = supabase.from("order_events").select("*");
      const r = await (soloOrden ? base.eq("delivery_id", soloOrden) : base).order("created_at", { ascending: false }).limit(EVENTS_WINDOW);
      if (r.data) setEvents(r.data as OrderEvent[]);
      return r;
    },
    notifications: async () => {
      if (!me) return { data: [] as AppNotification[] };
      const r = await supabase.from("notifications").select("*").eq("user_id", me.id).order("created_at", { ascending: false }).limit(50);
      if (r.data) setNotifications(r.data as AppNotification[]);
      return r;
    },
    driver_availability: async () => {
      const r = await supabase.from("driver_availability").select("*").order("start_date", { ascending: false });
      if (r.data) setAvailability(r.data as DriverAvailability[]);
      return r;
    },
    driver_shifts: async () => {
      const r = await supabase.from("driver_shifts").select("*").order("started_at", { ascending: false });
      if (r.data) setShifts(r.data as DriverShift[]);
      return r;
    },
    driver_incidents: async () => {
      const r = await supabase.from("driver_incidents").select("*").order("incident_date", { ascending: false });
      if (r.data) setIncidents(r.data as DriverIncident[]);
      return r;
    },
    // Las posiciones de los choferes (driver_locations) NO van aquí: las carga el almacén de
    // lib/ubicaciones-de-choferes.tsx, solo mientras alguna pantalla las usa (fuenteDeUbicaciones).
    };
    if (!soloOrden) return todos;
    // Una sola orden: lo que la ficha no lee no se pide (se queda vacío).
    const nada = async () => ({ data: [] as unknown[] });
    return Object.fromEntries((Object.keys(todos) as QueryName[]).map((q) => [q, pideEnUnaOrden(q) ? todos[q] : nada])) as typeof todos;
  }, [supabase, me, deliveriesQuery, soloOrden]);

  // Lee la columna `route_fixed` (con una consulta de cero filas) y la tabla `route_auto_state`. Un fallo que NO es
  // "no existe" se deja como estaba: no es razon para apagar la función.
  const cargaEstadoAuto = useCallback(async () => {
    const col = await supabase.from("deliveries").select("route_fixed").limit(1);
    if (!col.error) setColumnaFijadaOk(true);
    else if ((col.error.code === "42703" || col.error.code === "PGRST204") && nombraLaColumna(col.error.message ?? "", "route_fixed")) setColumnaFijadaOk(false);
    const tabla = await supabase.from("route_auto_state").select("plan_date, lane, estado, huella, intentos, nota");
    if (tabla.data) {
      setTablaAutoOk(true);
      const filas = tabla.data as { plan_date: string; lane: string; estado: EstadoAutoDeRuta["estado"]; huella: string | null; intentos: number; nota: string | null }[];
      setEstadoAutoDeRutas(new Map(filas.map((f) => [claveDeRutaAuto(f.plan_date, f.lane), { estado: f.estado, huella: f.huella, intentos: f.intentos, nota: f.nota }])));
    } else if (tabla.error && faltaLaTabla(tabla.error)) {
      setTablaAutoOk(false);
      setEstadoAutoDeRutas(new Map());
    }
  }, [supabase]);

  // Igual que reorderStops: de seis en seis, con reintento de red. Solo cambia la marca; no toca el orden de la ruta.
  const fijaParadas = useCallback<DataState["fijaParadas"]>(async (ids, fija) => {
    if (!hayAutoOptimizar || teaching || ids.length === 0) return true;
    const aFijar = [...new Set(ids)];
    const bien = new Set<string>();
    for (let i = 0; i < aFijar.length; i += ESCRITURAS_A_LA_VEZ) {
      const tanda = aFijar.slice(i, i + ESCRITURAS_A_LA_VEZ);
      await Promise.all(tanda.map((id) =>
        // `.select("id")`: un UPDATE que la RLS deja en cero filas no da error; sin filas no está fijada.
        conReintentosDeRed(() => supabase.from("deliveries").update({ route_fixed: fija }).eq("id", id).select("id"))
          .then((r) => { if (!r.error && (r.data?.length ?? 0) > 0) bien.add(id); return r; }),
      ));
    }
    setDeliveries((prev) => prev.map((c) => (bien.has(c.id) ? { ...c, route_fixed: fija } : c)));
    if (bien.size < aFijar.length) {
      notify(lang === "es"
        ? "No se pudieron fijar todas las paradas: inténtelo de nuevo."
        : "Could not pin every stop — try again.");
      return false;
    }
    return true;
  }, [supabase, hayAutoOptimizar, teaching, notify, lang]);

  const marcaAutoDeRuta = useCallback<DataState["marcaAutoDeRuta"]>(async (dia, lane, estado, datos) => {
    if (!hayAutoOptimizar || teaching) return false;
    const clave = claveDeRutaAuto(dia, lane);
    const previo = estadoAutoDeRutas.get(clave);
    const huella = datos?.huella !== undefined ? datos.huella : (previo?.huella ?? null);
    const nota = datos?.nota !== undefined ? datos.nota : (previo?.nota ?? null);
    const intentos = (previo?.intentos ?? 0) + (datos?.sumaIntento ? 1 : 0);
    const r = await conReintentosDeRed(() => supabase.from("route_auto_state").upsert({ plan_date: dia, lane, estado, huella, nota, intentos }, { onConflict: "plan_date,lane" }));
    if (r.error) return false;
    setEstadoAutoDeRutas((m) => new Map(m).set(clave, { estado, huella, intentos, nota }));
    return true;
  }, [supabase, hayAutoOptimizar, teaching, estadoAutoDeRutas]);

  const reloadAll = useCallback((): Promise<void> => colaDeCarga.pedir(async () => {
    try {
      // Sin sesión no se pregunta: una consulta anónima ya no devuelve datos, devuelve
      // 401. Se marca como fallida y el efecto de recuperación reintenta en cuanto la
      // sesión aparezca — que es lo que pasa un instante después al hidratar.
      if (!(await ensureSession())) {
        loadFailedRef.current = true;
        loadRetryableRef.current = true;
        return;
      }
      const results = await Promise.all(ALL_QUERIES.map((q) => loaders[q]()));
      void cargaEstadoAuto();
      setReady(true);

      // Un error DEVUELTO no es una excepción: supabase-js contesta { data: null, error }
      // sin lanzar nada, así que Promise.all resolvía tan tranquilo, los setters se
      // saltaban por `if (x.data)` y la pantalla quedaba vacía y "lista". Ese es el
      // camino exacto del 401 anónimo: ni un error visible, ni un reintento.
      const fallo = fallosDeLaCarga(results);
      loadFailedRef.current = !!fallo;
      loadRetryableRef.current = fallo ? fallo.reintentable : true;
    } catch {
      loadFailedRef.current = true;
      loadRetryableRef.current = true;
    } finally {
      setReady(true);
    }
  }), [colaDeCarga, ensureSession, loaders, cargaEstadoAuto]);


  /**
   * Re-run only the queries behind the tables a realtime burst touched (G-15). Same session
   * gate as reloadAll; a returned error marks the load as failed so the recovery effect retries.
   */
  const reloadTables = useCallback(async (tables: string[]) => {
    const names = queriesForTables(tables);
    if (!names.length) return;
    try {
      if (!(await ensureSession())) { loadFailedRef.current = true; return; }
      const results = await Promise.all(names.map((q) => loaders[q]()));
      if (results.some((r) => r && "error" in r && r.error)) loadFailedRef.current = true;
    } catch {
      loadFailedRef.current = true;
    }
  }, [ensureSession, loaders]);

  /**
   * Lectores POR FILA (D-564, lib/recarga-por-fila.ts): leen solo los ids de la ráfaga y los funden en el estado.
   * Mismas columnas y mismo filtro que su consulta entera; lo que no vuelve (RLS, borrado) se quita del estado.
   */
  const lectoresPorFila = useMemo<Record<TablaPorFila, (plan: PlanDeTabla) => Promise<{ error: unknown } | { data: unknown }>>>(() => ({
    deliveries: async (plan) => {
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        // Las MISMAS columnas que la consulta entera, opcionales incluidas (relay_step, route_fixed, return_*…). Antes se
        // pedía solo COLUMNAS_DE_LA_LISTA, que las deja fuera, y la fila leída REEMPLAZA a la del estado: tras cualquier
        // cambio en tiempo real la orden perdía su relay_step y dejaba de verse como relevo, sin «Deshacer relevo»
        // (FY553, 2026-12-09) hasta recargar la página.
        const pedir = (columnas: string) => supabase.from("deliveries").select(columnas).in("id", plan.leer);
        const conOpcionales = (base: string) => leeConOpcionales((columnas) => pedir(columnas), base, COLUMNAS_OPCIONALES_DE_LA_LISTA);
        r = await conOpcionales(COLUMNAS_DE_LA_LISTA);
        if (faltaPhotoCount(r.error as { code?: string; message?: string } | null)) r = await conOpcionales(COLUMNAS_DE_LA_LISTA_SIN_CONTEO);
        if (r.error) return r;
      }
      const leidas = (r.data ?? []) as Delivery[];
      const floor = deliveriesFloorRef.current;
      setDeliveries((prev) => fusionarFilas(prev, leidas, plan, (d) => (soloOrden ? esDeLaOrden(soloOrden, { id: d.id }) : cumpleFiltroDeLaLista(d, floor)), porOrderNoDesc));
      return r;
    },
    order_events: async (plan) => {
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        r = await supabase.from("order_events").select("*").in("id", plan.leer);
        if (r.error) return r;
      }
      setEvents((prev) => fusionarFilas(prev, (r.data ?? []) as OrderEvent[], plan, (e) => !soloOrden || esDeLaOrden(soloOrden, e), porCreatedAtDesc, EVENTS_WINDOW));
      return r;
    },
    // Las tres sin ventana de fechas (la lista entera, como su consulta): una fila que vuelve se pone en su sitio, y una
    // que no vuelve (RLS, borrada) se quita. Mismo orden que su consulta (`order(..., desc)`).
    driver_shifts: async (plan) => {
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        r = await supabase.from("driver_shifts").select("*").in("id", plan.leer);
        if (r.error) return r;
      }
      setShifts((prev) => fusionarFilas(prev, (r.data ?? []) as DriverShift[], plan, () => true, porCampoDesc<DriverShift>("started_at")));
      return r;
    },
    driver_incidents: async (plan) => {
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        r = await supabase.from("driver_incidents").select("*").in("id", plan.leer);
        if (r.error) return r;
      }
      setIncidents((prev) => fusionarFilas(prev, (r.data ?? []) as DriverIncident[], plan, () => true, porCampoDesc<DriverIncident>("incident_date")));
      return r;
    },
    driver_availability: async (plan) => {
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        r = await supabase.from("driver_availability").select("*").in("id", plan.leer);
        if (r.error) return r;
      }
      setAvailability((prev) => fusionarFilas(prev, (r.data ?? []) as DriverAvailability[], plan, () => true, porCampoDesc<DriverAvailability>("start_date")));
      return r;
    },
    notifications: async (plan) => {
      if (!me) return { data: [] };
      let r: { data: unknown; error: unknown } = { data: [], error: null };
      if (plan.leer.length) {
        r = await supabase.from("notifications").select("*").eq("user_id", me.id).in("id", plan.leer);
        if (r.error) return r;
      }
      const mio = me.id;
      setNotifications((prev) => fusionarFilas(prev, (r.data ?? []) as AppNotification[], plan, (n) => n.user_id === mio, porCreatedAtDesc, 50));
      return r;
    },
  }), [supabase, me, soloOrden]);

  /**
   * Una ráfaga realtime: las tablas que caen a lista entera van por `reloadTables` (D-201); las demás, fila a fila.
   * Misma puerta de sesión y misma marca de fallo.
   */
  const aplicarRafaga = useCallback(async (eventos: EventoRealtime[]) => {
    const plan = planDeRafaga(eventos, { meId: me?.id ?? null });
    const porFila = Object.entries(plan.porFila) as [TablaPorFila, PlanDeTabla][];
    if (!porFila.length) { await reloadTables(plan.listas); return; }
    try {
      if (!(await ensureSession())) { loadFailedRef.current = true; return; }
      const results = await Promise.all([
        ...porFila.map(([t, p]) => lectoresPorFila[t](p)),
        ...queriesForTables(plan.listas).map((q) => loaders[q]()),
      ]);
      if (results.some((r) => r && "error" in r && r.error)) loadFailedRef.current = true;
    } catch {
      loadFailedRef.current = true;
    }
  }, [me, ensureSession, loaders, lectoresPorFila, reloadTables]);

  // Recuperación de una carga fallida.
  //
  // El caso real es abrir la app o cambiar de módulo: el navegador cancela las peticiones
  // en vuelo, la carga se cae y la pantalla se queda vacía. Antes solo se salía de ahí
  // refrescando a mano.
  //
  // **Se monta UNA vez y cuenta los intentos**, y las dos cosas son el arreglo de un bucle
  // que metí yo: el efecto dependía de `reloadAll`, y cada reintento provocaba un render que
  // volvía a armar los temporizadores. Con la carga fallando, eso reintentaba cada 400 ms
  // indefinidamente y redibujaba el proveedor entero cada vez — en la app de escritorio se
  // sentía como si se quedara pegada al cambiar de pestaña.
  //
  // El tope es lo que separa "una segunda oportunidad" de "machacar al servidor": cinco
  // intentos por racha, y el contador vuelve a cero en cuanto una carga sale bien, para que
  // un fallo de dentro de una hora tenga sus cinco.
  const reloadRef = useRef(reloadAll);
  reloadRef.current = reloadAll;
  // Igual que `reloadRef`: el efecto de recuperación se monta una sola vez y no vuelve a leer
  // las props, así que la comprobación de sesión se alcanza por referencia.
  const ensureSessionRef = useRef(ensureSession);
  ensureSessionRef.current = ensureSession;
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Reintentos con espera creciente (D-NEXT carga de Supabase, auditoría de caídas de Supabase): 1 s, 2 s, 4 s… hasta 60 s con
    // jitter, ocho por racha; un 4xx que no se arregla reintentando no se reintenta solo. Ver reintento-con-espera.ts.
    const reintentador = crearReintentador({
      cargar: () => reloadRef.current(),
      fallo: () => (loadFailedRef.current ? { reintentable: loadRetryableRef.current } : null),
      // Sin sesión no se reintenta: cada intento sale como anónimo y desde 081 eso es un
      // 401. Lo que desbloquea esto es volver a entrar, y para eso está el aviso.
      bloqueado: () => authGoneRef.current,
      ocupado: () => colaDeCarga.ocupada,
    });
    // El primer vistazo, por si la carga inicial ya se cayó (antes: intentos fijos a 0,4 / 1,5 / 4 s).
    const primero = setTimeout(reintentador.revisar, 400);
    // Latido BARATO: no toca la red; solo arma el temporizador de espera si alguna carga (la de una ráfaga de
    // realtime, por ejemplo) marcó fallo entretanto. Antes este latido de 15 s era el reintento mismo.
    const tick = setInterval(reintentador.revisar, 5_000);
    // Volver a la ventana o recuperar la conexión da una racha NUEVA: el tope está para que
    // la app no machaque al servidor sola, no para castigar a quien vuelve una hora después
    // y se encuentra la pantalla vacía. `focus`, `online` y `visibilitychange` llegan juntos: el
    // reintentador deja pasar uno cada 5 s.
    const fresh = () => {
      // Volver a la ventana vuelve a preguntar por la sesión **aunque se la haya dado por
      // muerta**. Es el momento exacto del fallo: el ordenador despierta, los temporizadores
      // de los cinco clientes disparan a la vez, uno gana la carrera del refresco y los demás
      // reciben «Already Used». Si para entonces la sesión está viva, el aviso se retira solo.
      //
      // Solo en este gesto y no en el latido: con la sesión muerta de verdad, un
      // sondeo periódico sería una llamada de refresco cada pocos segundos contra un token
      // que no va a revivir.
      if (authGoneRef.current) {
        // Con la pestaña ocultándose, no. `visibilitychange` dispara también AL IRSE, y
        // preguntar por la sesión de una ventana que deja de verse es una petición que nadie
        // va a aprovechar.
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void ensureSessionRef.current().then((ok) => { if (ok) void reloadRef.current(); });
        return;
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      reintentador.nuevo();
    };
    window.addEventListener("focus", fresh);
    window.addEventListener("online", fresh);
    document.addEventListener("visibilitychange", fresh);
    return () => {
      reintentador.parar();
      clearTimeout(primero);
      clearInterval(tick);
      window.removeEventListener("focus", fresh);
      window.removeEventListener("online", fresh);
      document.removeEventListener("visibilitychange", fresh);
    };
    // Sin dependencias A PROPÓSITO: ver arriba. reloadAll se lee de un ref.
  }, []);


  // In the overlay model there's nothing in the DB to clear — the sandbox is
  // purely local — so "clear" just resets the local overlay back to empty.
  const clearTrainingData = useCallback(async () => {
    setOverlay(emptyOverlay());
    notify("Practice sandbox reset");
  }, [notify]);

  // Multiple concurrent sessions per account are allowed: a user can be signed
  // in on several devices/tabs at once (phone + desktop, or different roles in
  // separate browsers) without any of them being forced to sign out. The old
  // single-device lock (stamp active_session_id, sign out on mismatch) was
  // removed on purpose.

  useEffect(() => {
    reloadAll();
    // Coalesce realtime refetches. A single action often writes many rows at
    // once (e.g. reordering a driver's stops writes route_seq on every stop),
    // and each row change echoes its own postgres_changes event. Firing a full
    // reloadAll per event caused a storm of overlapping 8-table fetches — and an
    // EARLY-triggered fetch could read a half-committed snapshot yet resolve
    // LAST, clobbering the correct state (a stop would visibly move, then snap
    // back). Debouncing means exactly one reload runs after the burst settles,
    // reading fully-committed data.
    //
    // G-15 (D-201): the burst collects WHICH tables changed, and only their queries re-run
    // (lib/realtime-reload.ts) — a driver's "delivered" costs two queries in every other
    // session, not nine. The debounce is unchanged.
    //
    // D-564: la ráfaga guarda los EVENTOS (tabla, tipo, id), no solo las tablas, y `deliveries`,
    // `order_events` y `notifications` leen solo las filas que cambiaron (lib/recarga-por-fila.ts):
    // un UPDATE de una orden ya no baja la lista entera en cada sesión abierta. Sin id, o con
    // más de MAX_IDS_POR_RAFAGA, esa tabla cae a su consulta entera como antes.
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let pending: EventoRealtime[] = [];
    const rearmar = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        // A multi-row write is still going — refetching now would read a
        // half-written sequence. Try again once it's finished.
        if (writingRef.current) { rearmar(); return; }
        const eventos = pending;
        pending = [];
        void aplicarRafaga(eventos);
      }, 250);
    };
    const onTable = (table: string) => (payload: { eventType: string; new: unknown; old: unknown }) => {
      pending.push({
        table,
        eventType: payload.eventType as TipoDeEvento,
        new: payload.new as EventoRealtime["new"],
        old: payload.old as EventoRealtime["old"],
      });
      rearmar();
    };
    const channel = supabase
      .channel("deliveries-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "deliveries" }, onTable("deliveries"))
      .on("postgres_changes", { event: "*", schema: "public", table: "order_events" }, onTable("order_events"))
      .on("postgres_changes", { event: "*", schema: "public", table: "settings" }, onTable("settings"))
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, onTable("profiles"))
      .on("postgres_changes", { event: "*", schema: "public", table: "driver_availability" }, onTable("driver_availability"))
      .on("postgres_changes", { event: "*", schema: "public", table: "driver_shifts" }, onTable("driver_shifts"))
      .on("postgres_changes", { event: "*", schema: "public", table: "driver_incidents" }, onTable("driver_incidents"))
      // Las posiciones GPS (driver_locations) tienen su propio canal, en el almacén de ubicaciones: no pasan por aquí.
      .subscribe();
    // Las notificaciones van en su propio canal, filtradas a esta persona EN LA BASE: antes llegaban las de todos y se
    // descartaban en el cliente (`planDeRafaga`), y cada aviso de cualquiera era un evento más para cada sesión abierta.
    const meId = me?.id ?? null;
    const canalNotificaciones = meId
      ? supabase
          .channel(`notificaciones:${meId}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${meId}` }, onTable("notifications"))
          .subscribe()
      : null;
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      supabase.removeChannel(channel);
      if (canalNotificaciones) supabase.removeChannel(canalNotificaciones);
    };
  }, [supabase, me, reloadAll, aplicarRafaga]);

  // ---------------- Event log helper ----------------
  const logEvent = useCallback(
    async (deliveryId: string, kind: string, note?: string) => {
      const { data, error } = await supabase.from("order_events").insert({
        delivery_id: deliveryId,
        kind,
        note: note ?? null,
        created_by: me?.id ?? null,
      }).select().single();
      // Antes el error se tiraba y el historial perdía la entrada en silencio (412). Se reporta sin lanzar: quien
      // llama ya guardó lo suyo y no espera a esto.
      if (error) {
        console.error(`order_events ${kind} (${deliveryId}):`, error.message);
        const aviso = avisoDeEventoFallido(error, lang);
        if (aviso) notify(aviso);
        return;
      }
      // En la lista en cuanto se escribe, sin esperar la recarga por tiempo real: la pastilla
      // «Received» (D-409) sale del evento, y sin esto la orden se pintaba «Delivered» unos segundos.
      if (data) setEvents((prev) => (prev.some((e) => e.id === (data as OrderEvent).id) ? prev : [data as OrderEvent, ...prev]));
    },
    [supabase, me, notify, lang],
  );
  // Published for the outbox flusher, which is declared above these two and so
  // can't reference them directly.
  logEventRef.current = logEvent;
  reloadAllRef.current = reloadAll;

  const ensureDeliveriesSince = useCallback<DataState["ensureDeliveriesSince"]>(async (fromISO) => {
    const floor = deliveriesFloorRef.current;
    if (floor === null) return;                       // everything is already here
    if (fromISO !== null && fromISO >= floor) return;  // already covered
    deliveriesFloorRef.current = fromISO;
    const { data } = await deliveriesQuery();
    if (data) setDeliveries(data as unknown as Delivery[]);
  }, [deliveriesQuery]);

  // ---------------- Notification fan-out ----------------
  // Insert one row per recipient. Realtime pushes them to each user's bell.
  const emitStageNotifs = useCallback(
    async (args: { stage: Stage; order_no: number | null; order_code?: string | null; delivery_id: string; creatorId: string | null; reason?: string | null; etiqueta?: string | null; faltanPasos?: boolean }) => {
      const seeds = notificationsForStage({ ...args, actorId: me?.id ?? null, actorRole: me?.role ?? null, users });
      if (!seeds.length) return;
      const { error } = await supabase.from("notifications").insert(seeds);
      if (error) console.error("notification insert failed:", error.message);
    },
    [supabase, me, users],
  );

  const pushNotifs = useCallback<DataState["pushNotifs"]>(
    async (seeds) => {
      if (!seeds.length) return;
      const { error } = await supabase.from("notifications").insert(seeds);
      if (error) console.error("notification insert failed:", error.message);
    },
    [supabase],
  );

  // ---------------- Ubicar un pedido al guardarlo (D-223) ----------------
  // Va aquí y no en la ficha por el mismo motivo por el que la autoría de las fotos vive en
  // `updateDelivery`: **todas** las formas de crear o editar un pedido pasan por estas dos
  // escrituras —la ficha, la importación de CSV, los repartos— y una regla que dependa de que
  // cada sitio se acuerde de invocarla es una regla que se pierde. Antes de esto, el punto solo
  // aparecía si alguien abría Mapa o Rutas con ese pedido dentro del día que miraba.
  //
  // `updateDelivery` está declarada MÁS ABAJO y llama a esto, así que se accede por referencia,
  // igual que hace el vaciador del outbox con `logEvent`. La recursión no existe: el parche que
  // se escribe trae las coordenadas, así que la segunda vuelta ya no necesita ubicación.
  const updateDeliveryRef = useRef<DataState["updateDelivery"] | null>(null);
  // Intertienda Customer (346): `parteSiPasaPorLaTienda` se declara más abajo (junto al relevo); las escrituras la llaman por aquí.
  const partirRef = useRef<((fila: Delivery) => Promise<void>) | null>(null);
  // Direcciones que el proveedor dice no conocer. Reintentarlas daría el mismo 404, así que no se
  // repiten mientras dure la sesión: es lo que separa «una llamada por pedido» de un bucle. Los
  // fallos temporales NO entran aquí, a propósito — esos sí se reintentan al volver a guardar.
  const direccionesSinPunto = useRef(new Set<string>());
  // Lo que se está buscando ahora mismo, para que dos guardados seguidos no pidan lo mismo dos veces.
  const ubicacionesEnCurso = useRef(new Set<string>());

  const ubicarSiHaceFalta = useCallback(async (id: string, fila: Delivery | Partial<Delivery>) => {
    if (teaching) return;                                  // el sandbox no gasta cuota de nadie
    if (!necesitaUbicacion(fila)) return;
    const clave = claveDireccion(fila.delivery_address);
    if (direccionesSinPunto.current.has(clave) || ubicacionesEnCurso.current.has(clave)) return;
    ubicacionesEnCurso.current.add(clave);
    try {
      let resultado;
      try {
        const res = await fetch("/api/geocode-point", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: fila.delivery_address }),
        });
        // Un cuerpo ilegible es un fallo temporal, no una dirección inexistente.
        const cuerpo = await res.json().catch(() => null);
        resultado = resultadoDeRespuesta(res.status, cuerpo);
      } catch {
        resultado = { kind: "falloTemporal" } as const;
      }
      if (resultado.kind === "ok" && puntoDentroDeLaRegion(resultado.lat, resultado.lng, settings.stores) === false) {
        // Fuera de la región de D-580 (la #1071, «4408 QUEEN PALM», cayó en Florida): el punto NO se escribe (D-589).
        // La ficha ya corta antes de guardar; esto cubre el CSV y cualquier otra escritura que no pase por ella.
        direccionesSinPunto.current.add(clave);
        await logEvent(id, EVENTO_FUERA_DE_REGION, `${NOTA_FUERA_DE_REGION}: ${fila.delivery_address}`);
        notify(avisoFueraDeLaRegion("entrega", lang));
        return;
      }
      if (resultado.kind === "ok") {
        // `quiet` porque el pedido ya se guardó: esta es la segunda escritura, y un error suyo no
        // debe parecer que falló el guardado. El evento de campos cambiados que deja
        // `updateDelivery` ES el registro de que el punto lo puso la máquina.
        await updateDeliveryRef.current?.(id, parcheDeUbicacion(resultado), { quiet: true });
        return;
      }
      // Aquí acaba el silencio de `useAutoGeocode`: hasta hoy esto era un `catch {}`.
      if (resultado.kind === "noEncontrada") {
        direccionesSinPunto.current.add(clave);
        await logEvent(id, EVENTO_NO_ENCONTRADA, `${NOTA_NO_ENCONTRADA}: ${fila.delivery_address}`);
      }
      const aviso = avisoUbicacion(resultado, lang);
      if (aviso) notify(aviso);
    } finally {
      ubicacionesEnCurso.current.delete(clave);
    }
  }, [teaching, logEvent, notify, lang, settings.stores]);

  // ---------------- Delivery CRUD ----------------
  const addDelivery = useCallback<DataState["addDelivery"]>(
    async (dIn, opts) => {
      // El teléfono, siempre «(956) 555-0100» al guardar, venga de donde venga (D-630).
      const d = conTelefonoEstandar(dIn);
      const notify = avisaTambienA(opts?.alFallar);
      // No order goes into pending or approved going to its own place, from any screen (D-276).
      const choqueAlCrear = escrituraQueNoVaANingunSitio(undefined, d, settings.order_type_rules, settings.stores);
      if (choqueAlCrear.length) { notify(avisoNoVaANingunSitio(choqueAlCrear, lang)); return null; }
      // Una orden cuyo tipo pide factura no nace fuera de borrador sin ella (D-399, 146). Al admin no lo para (`admin-sin-bloqueos`).
      const sinFacturaAlCrear = escrituraSinFactura(undefined, d, settings.order_type_rules);
      if (leDetiene(effectiveMe?.role, sinFacturaAlCrear)) { notify(avisoSinFactura(sinFacturaAlCrear, lang)); return null; }
      // Ni sin «Store (Sold From)» (Roberto, 2026-12-17; `escrituraSinTienda`).
      const sinTiendaAlCrear = escrituraSinTienda(undefined, d, settings.order_type_rules, origenDeLaCopia(d, effectiveDeliveries));
      if (leDetiene(effectiveMe?.role, sinTiendaAlCrear)) { notify(avisoSinFactura(sinTiendaAlCrear, lang)); return null; }
      // Teaching mode: build the order entirely client-side and keep it in the
      // local overlay. It never touches the DB, so no order number/code is
      // consumed, no events are logged, and nobody else is notified.
      if (teaching) {
        const nowIso = new Date().toISOString();
        const row = blankDelivery({
          ...d,
          id: d.id && d.id.length ? d.id : `teach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          order_code: d.order_code ?? nextOrderCode(effectiveDeliveries.map((x) => x.order_code), new Date()),
          order_no: d.order_no ?? (effectiveDeliveries.reduce((m, x) => Math.max(m, x.order_no || 0), 900000) + 1),
          is_training: true,
          created_by: me?.id ?? null,
          created_at: nowIso,
          updated_at: nowIso,
        });
        setOverlay((o) => ({ ...o, created: [row, ...o.created] }));
        return row;
      }
      // created_by is always the actual actor — a non-sales creator assigning
      // the order to a rep (OrderModal's Sales Rep picker) sets assigned_sales_rep
      // instead, which is what orderOwner() resolves for own-orders visibility.
      // Sin `photo_count`: lo pone la base (177). Llega aquí cuando se parte una orden copiando la fila de la lista.
      const payload: Partial<Delivery> = sinPhotoCount({ ...d, created_by: me?.id ?? null, is_training: false });
      // Assign the human-facing order code (split remainders pass one in). On a
      // rare race two orders can compute the same code — a unique index rejects
      // the second, so re-fetch the band's codes and retry a few times.
      let data: Delivery | null = null;
      let error: { code?: string; message: string } | null = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        if (payload.order_code == null) {
          // D-460: el código lo da el SERVIDOR, que ve todos los de la banda. Calcularlo aquí con lo que la persona
          // ve fallaba para ventas (RLS: solo sus órdenes) — su «máximo + 1» ya era de otro, y el reintento leía con la
          // misma RLS. Si el servidor no contesta, queda el cálculo local de siempre.
          let delServidor: string | null = null;
          try {
            const r = await fetch("/api/next-order-code", { cache: "no-store" });
            if (r.ok) delServidor = ((await r.json()) as { code?: string }).code ?? null;
          } catch { /* sin red: cálculo local */ }
          payload.order_code = delServidor ?? nextOrderCode(deliveries.filter((x) => !x.is_training).map((x) => x.order_code), new Date());
        }
        const res = await supabase.from("deliveries").insert(payload).select().single();
        data = res.data as Delivery | null;
        error = res.error;
        if (!error) break;
        if (error.code === "23505" && (error.message || "").includes("order_code")) {
          payload.order_code = null; // collision — recompute and retry
          continue;
        }
        break;
      }
      if (error || !data) {
        informarErrorDeEscritura("deliveries", error); notify(rechazoAlCrear(error?.message, effectiveMe, d)?.[lang === "es" ? "es" : "en"] ?? avisoDeLaBaseAlAdmin(effectiveMe?.role, error?.message, lang) ?? "Error: " + (error?.message ?? "insert failed"));
        return null;
      }
      const row = data as Delivery;
      if (adminPasaSinDatos(effectiveMe?.role)) anotaSinPoner(orderLabel(row), [...sinFacturaAlCrear, ...sinTiendaAlCrear]);
      setDeliveries((prev) => [row, ...prev]);
      // Sin `await`: el pedido ya está creado y la ficha no espera a esto. Si el proveedor tarda
      // o falla, la orden se guardó igual — que es como se comportaba antes.
      void ubicarSiHaceFalta(row.id, row);
      await logEvent(row.id, "created", opts?.motivo);
      // An order created straight into "pending" (Submit for approval) alerts managers.
      if (row.stage && row.stage !== "draft") {
        await emitStageNotifs({ stage: row.stage, order_no: row.order_no, order_code: row.order_code, delivery_id: row.id, creatorId: orderOwner(row), reason: opts?.motivo });
      }
      void partirRef.current?.(row);
      return row;
    },
    [supabase, me, effectiveMe, avisaTambienA, anotaSinPoner, logEvent, emitStageNotifs, teaching, deliveries, effectiveDeliveries, ubicarSiHaceFalta, settings.order_type_rules, settings.stores, lang],
  );

  /**
   * D-640: si el guardado que acaba de pasar deja la orden más grande que el camión de su chofer —le dio chofer, o le
   * cambió los pallets ya asignada—, se parte SOLA en cargas hermanas (`partir_carga`, 157, en cadena como «Armar
   * rutas»), sin que nadie pulse ✂. La regla vive en `cargasAlGuardar`; la capacidad es la del Gestor
   * (`capacidadDelChofer`: la del chofer en Ajustes → la de flota → 12). La carga nueva copia el chofer de la madre y nace
   * sin puesto. Nunca hace fallar el guardado: lo asignado ya está escrito; si la base no deja partir (quien guarda no
   * puede, o no hay 157) se calla, y si falla por otra cosa se dice y queda el ✂.
   */
  const parteSiNoCabe = useCallback(async (id: string, before: Delivery | undefined, patch: Partial<Delivery>) => {
    const capacidadDe = (chofer: string) => capacidadDelChofer(chofer, settings);
    const cargas = cargasAlGuardar(before, patch, capacidadDe, realRole);
    if (!before || !cargas.length) return;
    const chofer = String({ ...before, ...patch }.assigned_driver ?? "").trim();
    let fallo: { code?: string | null; message: string } | null = null;
    const nuevas = await parteEnCadena(async (de, resto) => {
      const { data, error } = await supabase.rpc("partir_carga", { p_id: de, p_resto: resto });
      if (error) { fallo = error; return null; }
      return typeof data === "string" ? data : null;
    }, id, restosParaPartir(cargas.map((pallets) => ({ pallets }))));
    if (nuevas.length) await reloadTables(["deliveries", "order_events"]);
    const f = fallo as { code?: string | null; message: string } | null;
    // Sin la 157, o quien guarda no puede partir (`CARGA_FORBIDDEN`, 42501): no se dice nada, el ✂ sigue ahí.
    if (!nuevas.length && f && (esFuncionAusente(f) || f.code === "42501")) return;
    const aviso = avisoDePartirSola({ orden: orderLabel(before), chofer, capacidad: capacidadDe(chofer), cargas, nacidas: nuevas.length });
    notify(lang === "es" ? aviso.es : aviso.en);
    if (f) console.error("partir_carga al guardar:", f.message);
    else await logEvent(id, "note", `Split automatically into ${cargas.join(" + ")} pallets: it didn't fit in ${chofer}'s truck (${capacidadDe(chofer)})`);
  }, [supabase, settings, realRole, reloadTables, notify, lang, logEvent]);

  const updateDelivery = useCallback<DataState["updateDelivery"]>(
    async (id, patchCrudo, opts) => {
      // El teléfono, siempre «(956) 555-0100» al guardar (D-630).
      const patchIn = conTelefonoEstandar(patchCrudo);
      // No order goes into pending or approved going to its own place, from any screen (D-276).
      const choqueAlEditar = escrituraQueNoVaANingunSitio(effectiveDeliveries.find((c) => c.id === id), patchIn, settings.order_type_rules, settings.stores);
      if (choqueAlEditar.length) { if (!opts?.quiet) notify(avisoNoVaANingunSitio(choqueAlEditar, lang)); return false; }
      // Ni se le vacia la factura, ni se cambia a un tipo que la pide sin ponerla (D-399, 146).
      const sinFacturaAlEditar = escrituraSinFactura(effectiveDeliveries.find((c) => c.id === id), patchIn, settings.order_type_rules);
      if (leDetiene(effectiveMe?.role, sinFacturaAlEditar)) { if (!opts?.quiet) notify(avisoSinFactura(sinFacturaAlEditar, lang)); return false; }
      const sinTiendaAlEditar = escrituraSinTienda(effectiveDeliveries.find((c) => c.id === id), patchIn, settings.order_type_rules);
      if (leDetiene(effectiveMe?.role, sinTiendaAlEditar)) { if (!opts?.quiet) notify(avisoSinFactura(sinTiendaAlEditar, lang)); return false; }
      // Pending Material (392): ni fecha, ni chofer, ni ruta hasta que llegue el material. La base lo repite.
      const sinMaterial = porQueNoSeProgramaSinMaterial(effectiveDeliveries.find((c) => c.id === id), patchIn);
      if (sinMaterial) { if (!opts?.quiet) notify(sinMaterial[lang]); return false; }
      // Customer Sales Order (377, borrador): la entrega al cliente no recibe fecha mientras falte alguna de sus SO. La base lo repite.
      // «Entregada el …» del admin (D-1213) no agenda nada: dice qué día se entregó una orden que ya cerró.
      // «Cambiar entrega» del Gestor (2026-12-31), igual: la orden ya está entregada y no cambia de etapa.
      const yaEntregada = !("stage" in patchIn) && effectiveDeliveries.find((c) => c.id === id)?.stage === "delivered";
      const diceCuandoSeEntrego = adminPasaSinDatos(effectiveMe?.role) && (!!patchIn.pod_delivered_at || yaEntregada);
      if (lePoneFecha(patchIn) && !diceCuandoSeEntrego) { const espera = porQueNoSeAgenda({ id }, effectiveDeliveries); if (espera) { if (!opts?.quiet) notify(espera[lang]); return false; }
        const sinVentana = faltaVentanaAlAgendar(effectiveDeliveries.find((c) => c.id === id) ?? { id }, patchIn, effectiveDeliveries);
        if (sinVentana) { if (!opts?.quiet) notify(sinVentana[lang]); return false; }
        // Tercer paso (D-1269): con las SO ya en la tienda, agendar pide el Invoice #.
        const sinFactura = faltaFacturaAlAgendar(effectiveDeliveries.find((c) => c.id === id) ?? { id }, patchIn, effectiveDeliveries);
        if (sinFactura) { if (!opts?.quiet) notify(sinFactura[lang]); return false; } }
      let patch = patchIn;
      // Teaching mode: record the edit in the local overlay only.
      if (teaching) {
        setOverlay((o) => {
          if (o.created.some((c) => c.id === id)) {
            return { ...o, created: o.created.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
          }
          return { ...o, updated: { ...o.updated, [id]: { ...o.updated[id], ...patch } } };
        });
        return true;
      }
      const before = deliveries.find((c) => c.id === id);

      // Stamp WHO took each new photo. Done here rather than at each call
      // site because every uploader — the driver's card, the delivery sheet,
      // the office view — goes through this one write, and an attribution
      // that depends on remembering to add it is an attribution that goes
      // missing.
      //
      // Keyed by URL and merged, so removing a photo drops its entry and the
      // survivors keep their authors.
      // D-527: la regla vive en `autoresDeFotos` porque la entrega con cámara del chofer firma sus fotos en su propia
      // escritura (la de la etapa), no aquí.
      //
      // D-562 (177): la fila de la lista ya NO trae `photo_meta`, así que los autores de las fotos que ya había se leen
      // de la base justo antes; con el de la fila de la lista (vacío) cada foto vieja quedaría firmada por quien guarda ahora.
      // Si esa lectura falla, no se guarda: perder los autores no se deshace.
      // Con `fotosAntes` (la ventana de la orden, lote 2) las fotos se unen dentro de `guardaOrdenConCandado`, que lee la base.
      if (patch.photos && me && opts?.fotosAntes === undefined) {
        const meta = await metaDeFotosAlGuardar(supabase as unknown as LectorDeFotos, id, patch.photos, me.id, new Date().toISOString());
        if (!meta) {
          if (!opts?.quiet) notify(lang === "es" ? "No se pudieron leer las fotos de la orden; no se guardó. Reintente." : "Could not read the order's photos; nothing was saved. Try again.");
          return false;
        }
        patch = { ...patch, photo_meta: meta };
      }
      patch = sinPhotoCount(patch);   // lo pone la base (177)

      // Lote 2: 0 filas es un fallo (no «guardado»), y con `versionEsperada` o `fotosAntes` no se pisa lo que otra persona cambió.
      const r = await guardaOrdenConCandado(escritorDeOrdenes(supabase), id, patch as Record<string, unknown>, {
        versionEsperada: opts?.versionEsperada,
        fotosAntes: opts?.fotosAntes,
        autor: me ? { quien: me.id, ahora: new Date().toISOString() } : undefined,
      });
      if (!r.ok) {
        if (r.motivo === "conflicto") {
          if (!opts?.quiet) notify(lang === "es" ? AVISO_CONFLICTO.es : AVISO_CONFLICTO.en);
          // Se recarga la orden con lo que hay ahora, para que la siguiente vez que guarde sea sobre la versión nueva.
          opts?.alGuardar?.(r.updated_at);
          await reloadTables(["deliveries"]);
          return false;
        }
        if (!opts?.quiet) {
          if (r.motivo === "error") {
            // D-1018: lo que rechaza el guard del relevo (fechas, 302; orden, 256) se dice en claro, no como error de la base.
            notify(mensajeDelGuard(r.mensaje, lang) ?? avisoDeLaBaseAlAdmin(effectiveMe?.role, r.mensaje, lang) ?? "Error: " + r.mensaje);
          } else if (r.motivo === "otra_orden") {
            notify(lang === "es" ? AVISO_OTRA_ORDEN.es : AVISO_OTRA_ORDEN.en);
          } else if (r.motivo === "no_leida") {
            notify(lang === "es" ? "No se pudieron leer las fotos de la orden; no se guardó. Reintente." : "Could not read the order's photos; nothing was saved. Try again.");
          } else {
            notify(lang === "es" ? AVISO_SIN_GUARDAR.es : AVISO_SIN_GUARDAR.en);
          }
        }
        return false;
      }
      patch = r.patch as Partial<Delivery>;
      if (before && adminPasaSinDatos(effectiveMe?.role)) anotaSinPoner(orderLabel(before), [...sinFacturaAlEditar, ...sinTiendaAlEditar], opts?.quiet);
      setDeliveries((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch, updated_at: r.updated_at } as Delivery : c)));
      opts?.alGuardar?.(r.updated_at);
      // Being handed the work is its own event. Every way an order gets a
      // driver — the modal, Routes Manager, the map, bulk assign — comes
      // through here, so this is the one place that can't be bypassed.
      if ("assigned_driver" in patch && patch.assigned_driver !== before?.assigned_driver) {
        const seed = assignmentNotification({
          driverName: patch.assigned_driver,
          order_no: before?.order_no ?? null,
          order_code: before?.order_code ?? null,
          delivery_id: id,
          delivery_date: (patch.delivery_date ?? before?.delivery_date) ?? null,
          users,
          actorId: me?.id ?? null,
        });
        // Never blocks the assignment: a dispatcher's board must not fail
        // because a notification couldn't be written.
        if (seed) {
          // The bell row is the record. The push is best-effort on top: it can
          // fail (no phone registered, Firebase down) without the assignment
          // itself looking like it failed.
          //
          // SIN `.select("id")` (D-308). Este aviso no llegó nunca: `INSERT … RETURNING` aplica la
          // política de lectura a la fila devuelta, y `notif read own` solo deja leer al destinatario
          // — quien asigna no es el chofer, así que Postgres rechazaba la sentencia entera y aquí se
          // descartaba el error. Medido en producción con ROLLBACK (2026-09-17): con `returning id`,
          // «new row violates row-level security policy»; sin él, permitido. El id que necesita el
          // push se genera aquí; la ruta lo sigue leyendo con service role, así que su seguridad no
          // cambia. Sin `randomUUID` (navegador viejo) se inserta sin id y no se empuja: un id que no
          // sea uuid reventaría la columna, y la campana llega igual por tiempo real.
          const id = globalThis.crypto?.randomUUID?.();
          const { error } = await supabase.from("notifications").insert([id ? { id, ...seed } : seed]);
          if (error) console.error("notification insert failed:", error.message);
          if (id && !error) {
            void fetch("/api/push", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ notification_id: id }),
            }).catch(() => undefined);
          }
        }
      }
      // Con la fila COMO QUEDA, no con el parche: un guardado que no toca la dirección deja un
      // pedido que sigue teniéndola y sigue sin punto, y es exactamente el que hay que ubicar.
      void ubicarSiHaceFalta(id, { ...(before ?? {}), ...patch });
      // Record WHICH fields changed, so the activity log / audit is field-level.
      await logEvent(id, "edited", before ? (changedFieldsNote(before as unknown as Record<string, unknown>, patch as Record<string, unknown>) || undefined) : undefined);
      // Una orden que ya no cabe en el camión de su chofer se parte sola (D-640). Después del registro: el historial
      // cuenta primero la asignación y después la partición.
      await parteSiNoCabe(id, before, patch);
      // Intertienda Customer (346): si la orden pasa por la tienda que vende y ya está aprobada, se parte sola.
      if (before && ["stage", "store", "pickup_name", "order_type", "delivery_name"].some((k) => k in patch)) void partirRef.current?.({ ...before, ...patch } as Delivery);
      return true;
    },
    [supabase, notify, logEvent, teaching, deliveries, users, me, effectiveMe?.role, anotaSinPoner, ubicarSiHaceFalta, effectiveDeliveries, settings.order_type_rules, settings.stores, lang, parteSiNoCabe, reloadTables],
  );
  // Publicada para `ubicarSiHaceFalta`, que se declara antes y no puede nombrarla.
  updateDeliveryRef.current = updateDelivery;

  // El documento que falta, desde la fila (D-310). Camino propio y no `updateDelivery` por dos cosas:
  // el parche lleva UN campo y nada mas -- la migracion 125 le deja a ventas escribir `invoice_num` en
  // su orden solo si es lo unico que cambia, y un sello de mas convierte el guardado en un rechazo --,
  // y pide `.select("id")`: un UPDATE que la RLS deja en cero filas vuelve sin error y pareceria
  // guardado. Quien escribe puede leer la fila (la tiene delante), asi que el RETURNING no choca con
  // la politica de lectura como le pasaba al aviso del chofer (D-308).
  const ponerDocumento = useCallback<DataState["ponerDocumento"]>(
    async (id, campo, escrito) => {
      const valor = valorDeDocumento(escrito);
      if (!valor) return false;
      if (teaching) return updateDelivery(id, { [campo]: valor });
      const before = deliveries.find((c) => c.id === id);
      const { data, error } = await supabase.from("deliveries").update({ [campo]: valor }).eq("id", id).select("id");
      const fallo = falloAlGuardarDocumento(error, data);
      informarErrorDeEscritura("deliveries", error);
      if (fallo) { notify("Error: " + fallo); return false; }
      setDeliveries((prev) => prev.map((c) => (c.id === id ? { ...c, [campo]: valor } : c)));
      await logEvent(id, "edited", before ? (changedFieldsNote(before as unknown as Record<string, unknown>, { [campo]: valor }) || undefined) : undefined);
      return true;
    },
    [supabase, notify, logEvent, teaching, deliveries, updateDelivery],
  );

  /**
   * Ventas agrega material a su orden (D-339, migración 138).
   *
   * Camino propio y no `updateDelivery`, por lo mismo que `ponerDocumento`: el guard solo deja pasar
   * esta escritura si lo ÚNICO que cambia es lo permitido —facturas, pallets y las dos duraciones—,
   * y un sello de más la convierte en un rechazo. Y con `.select("id")`, que es la lección de D-310:
   * un UPDATE que la RLS deja en cero filas vuelve sin error y parecería guardado.
   *
   * El aviso a almacén va **solo en `fulfilling`**: antes de eso la orden todavía no es de nadie y
   * el evento se ve al abrirla. Sin SMS ni correo.
   */
  const agregarMaterial = useCallback<DataState["agregarMaterial"]>(
    async (id, parche, nota) => {
      if (!Object.keys(parche).length) return false;
      const antes = deliveries.find((c) => c.id === id);
      if (teaching) {
        const ok = await updateDelivery(id, parche);
        if (ok && nota) await logEvent(id, "note", nota);
        return ok;
      }
      const { data, error } = await supabase.from("deliveries").update(parche).eq("id", id).select("id");
      const fallo = falloAlGuardarDocumento(error, data);
      informarErrorDeEscritura("deliveries", error);
      if (fallo) { notify("Error: " + fallo); return false; }
      setDeliveries((prev) => prev.map((c) => (c.id === id ? { ...c, ...parche } : c)));
      // D-NEXT (398): una nota, no un evento con `kind` = la etapa en curso; la base ya no acepta un evento de etapa repetido.
      if (nota) await logEvent(id, "note", nota);
      // Almacén ya la agarró: se le dice, o se entera cuando abra la orden y ya haya cargado.
      if (antes?.stage === "fulfilling") {
        await pushNotifs(soloActivos(users).filter((u) => u.role === "warehouse" && u.id !== me?.id).map((u) => ({
          user_id: u.id, delivery_id: id, order_no: antes.order_no ?? null,
          kind: "material_added", message: nota,
        })));
      }
      return true;
    },
    [supabase, notify, logEvent, teaching, deliveries, updateDelivery, pushNotifs, users, me],
  );

  // Renumber a route's stops in one shot. The local order is applied FIRST and
  // a write-guard blocks realtime refetches until every row has landed, so the
  // reorder can't be undone mid-flight by a refetch reading a partially
  // committed sequence. On any failure the previous order is restored, so the
  // list never silently disagrees with the database.
  const reorderStops = useCallback<DataState["reorderStops"]>(
    async (orderedIds, loadNoById, loadAuto, desde = 0, pickupSeqById) => {
      if (!orderedIds.length) return true;
      const seqById = new Map(orderedIds.map((id, i) => [id, puestoEn(desde, i)]));
      // The full patch for one stop: its new position, plus its truckload when
      // whole truckloads are being reordered.
      const patchFor = (id: string): Partial<Delivery> => ({
        route_seq: seqById.get(id)!,
        ...(loadNoById ? { load_no: loadNoById[id] ?? null } : {}),
        ...(pickupSeqById ? { pickup_seq: pickupSeqById[id] ?? null } : {}),
        ...(loadAuto === undefined ? {} : { load_auto: loadAuto }),
      });
      if (teaching) {
        setOverlay((o) => ({
          ...o,
          created: o.created.map((c) => (seqById.has(c.id) ? { ...c, ...patchFor(c.id) } : c)),
          updated: orderedIds.reduce((acc, id) => ({ ...acc, [id]: { ...acc[id], ...patchFor(id) } }), { ...o.updated }),
        }));
        return true;
      }
      const prev = deliveries;
      setDeliveries((cur) => cur.map((d) => (seqById.has(d.id) ? { ...d, ...patchFor(d.id) } : d)));
      writingRef.current = true;
      try {
        // Skip rows already exactly where they should be — fewer writes, fewer echoes.
        const cambian = [...seqById.keys()].filter((id) => {
          const was = prev.find((d) => d.id === id);
          const patch = patchFor(id);
          return !(was && was.route_seq === patch.route_seq && (!loadNoById || (was.load_no ?? null) === (patch.load_no ?? null))
            && (!pickupSeqById || Number(was.pickup_seq ?? NaN) === Number(patch.pickup_seq ?? NaN) || (was.pickup_seq == null && patch.pickup_seq == null)));
        });
        // Ids cuyo UPDATE ya se guardó en esta llamada: si una escritura posterior falla, se devuelven a su valor de antes.
        const escritas: string[] = [];
        // The old values of one stop, for putting it back: the same fields this call writes, taken from `prev`.
        const patchAnterior = (id: string): Partial<Delivery> => {
          const was = prev.find((d) => d.id === id)!;
          return {
            route_seq: was.route_seq,
            ...(loadNoById ? { load_no: was.load_no ?? null } : {}),
            ...(pickupSeqById ? { pickup_seq: was.pickup_seq ?? null } : {}),
            ...(loadAuto === undefined ? {} : { load_auto: was.load_auto }),
          };
        };
        // D-1145: de 6 en 6, no una detrás de otra. Subir una parada de la 15 a la 1 cambia quince filas: una a una eran
        // varios segundos con el Gestor sin dejar mover nada más («a veces no me deja»); todas a la vez es lo que saturó
        // la base en D-1144. Seis a la vez es el mismo paso que «Vaciar ruta».
        for (let i = 0; i < cambian.length; i += ESCRITURAS_A_LA_VEZ) {
          const tanda = cambian.slice(i, i + ESCRITURAS_A_LA_VEZ);
          const hechas = await Promise.all(tanda.map((id) =>
            // `.select("id")`: 0 filas (RLS) cuenta como fallo, para que se deshaga lo ya escrito y no se diga «ordenada».
            conReintentosDeRed(() => supabase.from("deliveries").update(patchFor(id)).eq("id", id).select("id"))
              .then((r) => {
                if (!r.error && (r.data?.length ?? 0) > 0) { escritas.push(id); return r; }
                return r.error ? r : { ...r, error: { message: lang === "es" ? AVISO_SIN_GUARDAR.es : AVISO_SIN_GUARDAR.en, details: "", hint: "", code: "SIN_FILAS" } };
              }),
          ));
          const fallo = hechas.find((r) => r.error);
          if (fallo?.error) {
            // Un fallo que no se arregló reintentando no puede dejar la base a medias: se devuelve lo ya escrito.
            const deRed = esFalloDeRed(fallo.error);
            const aDeshacer = escritas.filter((id) => prev.some((d) => d.id === id));
            let deshechoTodo = true;
            for (let j = 0; j < aDeshacer.length; j += ESCRITURAS_A_LA_VEZ) {
              const vuelta = aDeshacer.slice(j, j + ESCRITURAS_A_LA_VEZ);
              const revertidas = await Promise.all(vuelta.map((id) =>
                conReintentosDeRed(() => supabase.from("deliveries").update(patchAnterior(id)).eq("id", id)),
              ));
              if (revertidas.some((r) => r.error)) deshechoTodo = false;
            }
            if (deshechoTodo) {
              setDeliveries(prev);          // put the old order back
              notify(deRed
                ? (lang === "es"
                  ? "No se pudo guardar el nuevo orden: falló la conexión. No se movió nada: inténtelo de nuevo."
                  : "Could not save the new order: the connection failed. Nothing was moved — try again.")
                : "Error: " + fallo.error.message);
            } else {
              // No se pudo volver atrás del todo: no se finge. Se vuelve a leer la base y se avisa.
              await reloadTables(["deliveries"]);
              notify(lang === "es"
                ? "La conexión se cayó mientras se guardaba el nuevo orden. La lista se volvió a cargar del servidor: revísela antes de mover algo más."
                : "The connection dropped while saving the new order. The list was reloaded from the server — check it before moving anything else.");
            }
            return false;
          }
        }
        return true;
      } finally {
        writingRef.current = false;
      }
    },
    [supabase, notify, teaching, deliveries, reloadTables, lang],
  );

  // ---- Las cargas de una orden (D-452, 157): partir, repartir y juntar, por las funciones de la base ---------------
  // Las tres son `rpc`: la base decide (quién puede, que sean hermanas, que la suma no cambie) y escribe en UNA
  // transacción. Sin la 157 la función no existe (`esFuncionAusente`): se dice, en vez de fallar a medias. Después se
  // vuelven a leer las órdenes y los eventos, sin esperar al eco del realtime.
  const trasLasCargas = useCallback(async (error: { code?: string | null; message: string } | null): Promise<boolean> => {
    if (error) {
      notify(esFuncionAusente(error)
        ? "Splitting loads needs the database update (migration 157). Nothing was changed."
        : "Error: " + error.message);
      return false;
    }
    await reloadTables(["deliveries", "order_events"]);
    return true;
  }, [notify, reloadTables]);
  const reentregaComoCarga = useCallback<DataState["reentregaComoCarga"]>(async (id, pallets, motivo, cargo) => {
    if (teaching) { notify("Not available in teaching mode."); return null; }
    const { data, error } = await supabase.rpc("reentrega_como_carga", { p_id: id, p_pallets: pallets, p_motivo: motivo, p_cargo: cargo });
    return (await trasLasCargas(error)) && typeof data === "string" ? data : null;
  }, [supabase, teaching, notify, trasLasCargas]);
  const partirCarga = useCallback<DataState["partirCarga"]>(async (id, resto) => {
    if (teaching) { notify("Not available in teaching mode."); return null; }
    const { data, error } = await supabase.rpc("partir_carga", { p_id: id, p_resto: resto });
    return (await trasLasCargas(error)) && typeof data === "string" ? data : null;
  }, [supabase, teaching, notify, trasLasCargas]);
  const reparteCargas = useCallback<DataState["reparteCargas"]>(async (a, b, palletsA) => {
    if (teaching) { notify("Not available in teaching mode."); return false; }
    const { error } = await supabase.rpc("reparte_cargas", { p_a: a, p_b: b, p_pallets_a: palletsA });
    return trasLasCargas(error);
  }, [supabase, teaching, notify, trasLasCargas]);
  const editarCargas = useCallback<DataState["editarCargas"]>(async (cargas, extra) => {
    if (teaching) { notify("Not available in teaching mode."); return false; }
    // Partir otra carga o quitar una (366): todo en `editar_cargas`, en una transacción.
    if (extra && (extra.quitar.length || extra.nuevas.length)) {
      const r = await supabase.rpc("editar_cargas", { p_cargas: cargas.map((c) => c.id), p_pallets: cargas.map((c) => c.pallets), p_quitar: extra.quitar, p_nuevas: extra.nuevas });
      if (r.error && esFuncionAusente(r.error)) { notify("Adding or removing loads needs the database update (migration 366). Nothing was changed."); return false; }
      return trasLasCargas(r.error);
    }
    const { error } = await supabase.rpc("reparte_cargas_varias", { p_cargas: cargas.map((c) => c.id), p_pallets: cargas.map((c) => c.pallets) });
    // La 366 sin aplicar: con dos cargas, la función de siempre hace lo mismo (157).
    if (error && esFuncionAusente(error) && cargas.length === 2) {
      const r = await supabase.rpc("reparte_cargas", { p_a: cargas[0].id, p_b: cargas[1].id, p_pallets_a: cargas[0].pallets });
      return trasLasCargas(r.error);
    }
    if (error && esFuncionAusente(error)) { notify("Editing three or more loads needs the database update (migration 366). Nothing was changed."); return false; }
    return trasLasCargas(error);
  }, [supabase, teaching, notify, trasLasCargas]);
  const juntarCargas = useCallback<DataState["juntarCargas"]>(async (a, b) => {
    if (teaching) { notify("Not available in teaching mode."); return false; }
    const { error } = await supabase.rpc("juntar_cargas", { p_a: a, p_b: b });
    return trasLasCargas(error);
  }, [supabase, teaching, notify, trasLasCargas]);
  const juntarOrdenes = useCallback<DataState["juntarOrdenes"]>(async (principal, otras) => {
    if (teaching) { notify("Not available in teaching mode."); return false; }
    const { error } = await supabase.rpc("juntar_ordenes", { p_principal: principal, p_otras: otras });
    if (error) {
      notify(esFuncionAusente(error)
        ? "Merging orders needs the database update (migration 373). Nothing was changed."
        : mensajeDeJuntar(error.message, lang) ?? "Error: " + error.message);
      return false;
    }
    await reloadTables(["deliveries", "order_events"]);
    return true;
  }, [supabase, teaching, notify, reloadTables, lang]);

  // ---- Transferencia por relevo (D-898, 256): la base hace el trabajo (`activar_relevo`, `deshacer_relevo`) y dice por
  // qué no cuando no deja; aquí solo se llama, se traduce el error (`mensajeDelRelevo`) y se recarga.
  const trasElRelevo = useCallback(async (error: { code?: string | null; message: string } | null): Promise<boolean> => {
    if (error) {
      notify(esFuncionAusente(error)
        ? (lang === "es" ? "La transferencia por relevo necesita la actualización de la base (migración 256). No se cambió nada." : "Relay transfers need the database update (migration 256). Nothing was changed.")
        : mensajeDelRelevo(error.message, lang) ?? "Error: " + error.message);
      return false;
    }
    await reloadTables(["deliveries", "order_events"]);
    return true;
  }, [notify, reloadTables, lang]);
  const activarRelevo = useCallback<DataState["activarRelevo"]>(async (id, tienda, fecha) => {
    if (teaching) { notify("Not available in teaching mode."); return null; }
    const { data, error } = await supabase.rpc("activar_relevo", { p_id: id, p_tienda: tienda, p_fecha: fecha });
    return (await trasElRelevo(error)) && typeof data === "string" ? data : null;
  }, [supabase, teaching, notify, trasElRelevo]);
  const deshacerRelevo = useCallback<DataState["deshacerRelevo"]>(async (id) => {
    if (teaching) { notify("Not available in teaching mode."); return false; }
    const { error } = await supabase.rpc("deshacer_relevo", { p_id: id });
    return trasElRelevo(error);
  }, [supabase, teaching, notify, trasElRelevo]);
  const iniciarDevolucion = useCallback<DataState["iniciarDevolucion"]>(async (datos) => {
    if (teaching) return { ok: false, codigo: null, mensaje: lang === "es" ? "No está disponible en modo de enseñanza." : "Not available in teaching mode." };
    const { data, error } = await supabase.rpc("iniciar_devolucion", argumentosDeDevolucion(datos));
    if (error || typeof data !== "string") {
      const sinBase = !!error && esFuncionAusente(error);
      return { ok: false, codigo: codigoDeDevolucion(error?.message), mensaje: sinBase
        ? (lang === "es" ? "Las devoluciones necesitan la actualización de la base (migración 440). No se cambió nada." : "Returns need the database update (migration 440). Nothing was changed.")
        : mensajeDeDevolucion(error?.message, lang) };
    }
    // Ya está creada: lo que sigue (avisar al almacén, recargar) no puede hacerla parecer un fallo.
    try {
      const { data: fila } = await supabase.from("deliveries").select("order_no, order_code, stage").eq("id", data).maybeSingle();
      if (fila) await emitStageNotifs({ stage: fila.stage as Stage, order_no: fila.order_no as number, order_code: fila.order_code as string, delivery_id: data, creatorId: me?.id ?? null });
      await reloadTables(["deliveries", "order_events"]);
    } catch { /* se verá en la próxima recarga */ }
    return { ok: true, id: data };
  }, [supabase, teaching, lang, me, emitStageNotifs, reloadTables]);
  // Intertienda Customer (migración 346): la orden que pasa por la tienda que vende se parte sola en el paso a (X → Y) y el
  // paso b (Y → cliente) cuando está aprobada. Va DESPUÉS de la escritura de la orden: si la partición falla, la orden ya
  // está guardada y el error se dice como el del relevo. Sin la función (346 sin aplicar) no pasa nada.
  const parteSiPasaPorLaTienda = useCallback(async (fila: Delivery): Promise<void> => {
    if (teaching) return;
    try {
      const hermanas = deliveries.filter((x) => x.id !== fila.id && x.order_no === fila.order_no && !!x.is_training === !!fila.is_training);
      if (!hayQuePartirla(fila, hermanas, settings.order_type_rules, settings.stores ?? [])) return;
      const { data, error } = await supabase.rpc("activar_intertienda_cliente", { p_id: fila.id });
      if (error) {
        const sinFuncion = error.code === "PGRST202" || error.code === "42883"
          || (/activar_intertienda_cliente/i.test(error.message) && /not find|does not exist|schema cache/i.test(error.message));
        if (sinFuncion) return;
        notify(mensajeDelRelevo(error.message, lang) ?? "Error: " + error.message);
        return;
      }
      if (typeof data === "string") await trasElRelevo(null);
    } catch { /* la orden ya se guardó; la partición se puede rehacer */ }
  }, [teaching, deliveries, settings.order_type_rules, settings.stores, supabase, notify, lang, trasElRelevo]);
  partirRef.current = parteSiPasaPorLaTienda;
  const pasosDelRelevo = useCallback<DataState["pasosDelRelevo"]>(async (id) => {
    const d = effectiveDeliveries.find((c) => c.id === id);
    const aLaVista = d ? pasosParaVer(pasosDeLaFamilia(effectiveDeliveries, d), events, (uid) => users.find((u) => u.id === uid)?.full_name ?? null) : [];
    if (teaching) return aLaVista;
    const { data, error } = await supabase.rpc("pasos_del_relevo", { p_id: id });
    // Sin la función (256 sin aplicar) o si no devuelve nada, lo que esta persona ya tiene a la vista.
    return !error && Array.isArray(data) && data.length ? (data as PasoParaVer[]) : aLaVista;
  }, [supabase, teaching, effectiveDeliveries, events, users]);

  // Report this device's position. Called on a timer while the driver is on
  // shift (and by the Android app's background service). Deliberately quiet:
  // a dropped fix is not worth a toast on the driver's screen, and the next
  // one is seconds away.
  /**
   * Replay the GPS outbox (G-22, D-200): fixes captured with no signal, in recorded_at order,
   * in batches. Stops at the first "still offline"; drops what the server rejects. Runs when the
   * connection comes back and after the next fix that does get through.
   */
  const gpsFlushingRef = useRef(false);
  const flushGpsOutbox = useCallback(async () => {
    if (!me || teaching || gpsFlushingRef.current) return;
    if (typeof window === "undefined") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const items = posicionesDe(loadGpsOutbox(window.localStorage), me.id);
    if (!items.length) return;
    gpsFlushingRef.current = true;
    try {
      const { remaining } = await flushFixes(items, async (batch) => {
        if (await quienTieneLaSesion() !== me.id) return "offline";   // la sesión ya es de otra persona: esperan a su dueño
        const rows = batch.map((f) => ({
          driver_id: me.id, lat: f.lat, lng: f.lng, accuracy_m: f.accuracy_m, speed_mps: f.speed_mps,
          heading: f.heading, battery_pct: f.battery_pct, recorded_at: f.recorded_at,
        }));
        try {
          const { error, status } = await supabase.from("driver_locations").insert(rows);
          if (!error) return "ok";
          return esFalloPasajero(error, status) || await quienTieneLaSesion() !== me.id ? "offline" : "rejected";
        } catch { return "offline"; }
      });
      saveGpsOutbox(window.localStorage, quitaEnviadas(loadGpsOutbox(window.localStorage), items, remaining));
    } finally {
      gpsFlushingRef.current = false;
    }
  }, [supabase, me, teaching, quienTieneLaSesion]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBack = () => void flushGpsOutbox();
    window.addEventListener("online", onBack);
    void flushGpsOutbox();
    return () => window.removeEventListener("online", onBack);
  }, [flushGpsOutbox]);

  const pushLocation = useCallback<DataState["pushLocation"]>(
    async (fix) => {
      if (!me || teaching) return false;
      const row = {
        driver_id: me.id,
        lat: fix.lat,
        lng: fix.lng,
        accuracy_m: fix.accuracy_m ?? null,
        speed_mps: fix.speed_mps ?? null,
        heading: fix.heading ?? null,
        battery_pct: fix.battery_pct ?? null,
        recorded_at: fix.recorded_at ?? new Date().toISOString(),
      };
      let error: { message: string } | null = null;
      try {
        const res = await supabase.from("driver_locations").insert(row);
        error = res.error;
      } catch (e) {
        error = { message: e instanceof Error ? e.message : "network error" };
      }
      if (error) {
        // G-22 (D-200): no signal is not "lost". The fix goes to the GPS outbox with the
        // recorded_at the device stamped, and replays when there is a connection. Counts as
        // sent for the caller (the heartbeat may advance); a server rejection still does not.
        if (isOfflineError(error)) {
          try {
            const queued: QueuedFix = { ...row, device_id: deviceId() };
            saveGpsOutbox(window.localStorage, enqueueFix(loadGpsOutbox(window.localStorage), queued));
          } catch { /* storage blocked — this fix is lost, the next one is seconds away */ }
          return true;
        }
        return false;
      }
      // Reflect our own dot immediately rather than waiting for the echo.
      almacenUbicaciones.aplicar({ ...row, id: `local-${Date.now()}`, created_at: row.recorded_at } as DriverLocation);
      // A fix got through: whatever queued while there was no signal can follow it now.
      void flushGpsOutbox();
      return true;
    },
    [supabase, me, teaching, flushGpsOutbox, almacenUbicaciones],
  );

  // De dónde salen las posiciones de los choferes: la consulta de las últimas (3 h) y el canal de realtime. Sin
  // sesión (`me`) no hay fuente, como antes en `reloadAll`; la consulta arranca cuando una pantalla las pide.
  const fuenteDeUbicaciones = useMemo<FuenteDeUbicaciones | null>(() => {
    if (!me || soloOrden) return null;
    return {
      cargar: async () => {
        if (!(await ensureSessionRef.current())) return null;
        // Solo la cola reciente: el mapa quiere la posición ACTUAL de cada chofer, no todo el historial.
        const r = await supabase.from("driver_locations").select("*")
          .gte("recorded_at", new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString())
          .order("recorded_at", { ascending: false })
          .limit(2000);
        return r.data ? (r.data as DriverLocation[]) : null;
      },
      escuchar: (alLlegar) => {
        // Los pings llegan sin parar: van directo al almacén, nunca a `reloadAll` (que bajaría todas las tablas).
        const canal = supabase
          .channel("ubicaciones-de-choferes")
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "driver_locations" }, (payload) => {
            const row = payload.new as DriverLocation;
            if (row?.driver_id) alLlegar(row);
          })
          .subscribe();
        return () => { void supabase.removeChannel(canal); };
      },
    };
  }, [supabase, me, soloOrden]);
  useEffect(() => {
    almacenUbicaciones.fijarFuente(fuenteDeUbicaciones);
  }, [almacenUbicaciones, fuenteDeUbicaciones]);

  const deleteDelivery = useCallback<DataState["deleteDelivery"]>(
    async (id) => {
      // Teaching mode: hide the row locally — drop it if it was sandbox-created,
      // otherwise mark the real id deleted in the overlay. The DB is untouched.
      if (teaching) {
        setOverlay((o) => {
          if (o.created.some((c) => c.id === id)) {
            return { ...o, created: o.created.filter((c) => c.id !== id) };
          }
          const deleted = new Set(o.deleted); deleted.add(id);
          const updated = { ...o.updated }; delete updated[id];
          return { ...o, deleted, updated };
        });
        return true;
      }
      // `.select("id")` y contar (D-383, 142): sin él, un borrado que la política rechaza parecía hecho y
      // la fila desaparecía de la lista hasta recargar. La fila solo se quita si la base la devolvió.
      return borrarOrden({
        borrar: async () => await supabase.from("deliveries").delete().eq("id", id).select("id"),
        quitarDeLaLista: () => setDeliveries((prev) => prev.filter((c) => c.id !== id)),
        avisar: notify,
        lang,
      });
    },
    [supabase, notify, teaching, lang],
  );

  const setStage = useCallback<DataState["setStage"]>(
    async (id, stage, note, extra, kind, opciones) => {
      const notify = avisaTambienA(opciones?.alFallar);
      // Hard guard: reject illegal workflow moves (e.g. straight to fulfilling
      // without manager approval). Admins may override to any status.
      const current = effectiveDeliveries.find((c) => c.id === id);
      if (current && me?.role !== "admin" && !canTransition(current.stage, stage)) {
        notify("This order must be approved by a manager first.");
        return false;
      }
      // No order goes into pending or approved going to its own place, from any screen (D-276).
      // Al admin no lo para nada de lo que falte (`admin-sin-bloqueos`, con el rol efectivo): pasa y al final se le dice qué quedó.
      const rol = effectiveMe?.role;
      const choqueAlMover = escrituraQueNoVaANingunSitio(current, { stage, ...extra }, settings.order_type_rules, settings.stores);
      if (leDetiene(rol, choqueAlMover)) { notify(avisoNoVaANingunSitio(choqueAlMover, lang)); return false; }
      // Sin factura no se envia, aprueba ni entrega: «Marcar entregada ya», los botones en bloque y el
      // «Forzar estado» del admin pasan por aqui (D-399, 146; el admin pasa desde la 469).
      const sinFacturaAlMover = escrituraSinFactura(current, { stage, ...extra }, settings.order_type_rules);
      if (leDetiene(rol, sinFacturaAlMover)) { notify(avisoSinFactura(sinFacturaAlMover, lang)); return false; }
      // Ni sale del borrador sin tienda o sin sitio de recogida, desde ningún botón. Entre etapas vivas no se para (`escrituraSinTienda`).
      // Una orden que esta pantalla no tiene cargada no se puede juzgar: pasa, como con las otras guardas.
      const sinTiendaAlMover = current ? escrituraSinTienda(current, { stage, ...extra }, settings.order_type_rules) : [];
      if (leDetiene(rol, sinTiendaAlMover)) { notify(avisoSinFactura(sinTiendaAlMover, lang)); return false; }
      // SOP 2026-12-10: la SO (Intertienda de una Customer Sales Order) no se aprueba sin PO y fecha de llegada; los pone la oficina.
      const soSinPO = faltaParaAprobarLaSO(current, stage, extra);
      if (leDetiene(rol, soSinPO)) { notify(soSinPO![lang]); return false; }
      const quedaSinPoner = [...choqueAlMover, ...sinFacturaAlMover, ...sinTiendaAlMover, ...(soSinPO?.falta ?? [])];
      const anota = () => { if (current && adminPasaSinDatos(rol)) anotaSinPoner(orderLabel(current), quedaSinPoner); };
      // Anular deja motivo, siempre y desde donde sea (D-291, 122). Es el espejo del guard: la base
      // rechazaría la escritura igual, pero un camino que la manda y falla deja al usuario mirando un
      // error de Postgres. El que llegaba aquí sin motivo era el botón de anular en bloque.
      if (stage === "canceled" && (!current || current.stage !== "canceled")) {
        const falta = faltaParaAnular(
          (extra?.canceled_reason as string | null | undefined) ?? null,
          (extra?.canceled_reason_note as string | null | undefined) ?? null,
          motivosDeAnulacion(settings), lang,
        );
        if (falta) { notify(falta); return false; }
      }
      // D-898 (256): el paso b de una transferencia por relevo no se recoge (ni se da por entregado) hasta que el paso a
      // esté entregado en la tienda de relevo. Vale para todos, admin incluido; la base lo repite (`guard_relevo`), y es
      // ella quien decide cuando el paso anterior es de otro chofer y esta persona no lo tiene a la vista.
      if (current && entraEnElCamion(current.stage, stage)) {
        const espera = porQueNoSeRecoge(current, effectiveDeliveries);
        if (espera) { notify(espera[lang]); return false; }
      }
      const fechaAuto = fechaAlRecoger(current, stage, extra);
      const patch: Partial<Delivery> = { stage, ...extra, ...fechaAuto, ...loQueSeVacia(current, stage, extra, realRole) };
      // La oficina la marca: se queda en su día programado (473). El chofer, con su cuenta, como siempre: el día real.
      const diaDeOficina = current && current.stage !== "delivered" && stage === "delivered" && marcaLaOficina(realRole)
        ? diaAlMarcarEntregada(current.delivery_date, hoyCentral()) : null;
      if (stage === "approved") {
        patch.approved_by = me?.id ?? null;
        patch.approved_at = new Date().toISOString();
      }
      if (stage === "rejected") patch.rejected_reason = note ?? null;
      // Teaching mode: apply the stage change to the local overlay only.
      if (teaching) {
        anota();
        if (diaDeOficina) patch.delivery_date = diaDeOficina;
        setOverlay((o) => {
          if (o.created.some((c) => c.id === id)) {
            return { ...o, created: o.created.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
          }
          return { ...o, updated: { ...o.updated, [id]: { ...o.updated[id], ...patch } } };
        });
        return true;
      }
      // A milestone the driver just completed must not be lost to a dead zone.
      // If the write can't reach the server, it goes to the outbox and replays
      // when there's signal; the row still reads as done in the meantime.
      const queueable = ETAPAS_DE_LA_COLA.includes(stage);
      let error: { message: string } | null = null;
      // «Dejar en tienda» del CHOFER (412): la escritura directa deja assigned_driver = null y el chofer deja de ver la
      // orden, así que RLS la rechaza. La hace la función dejar_en_tienda (comprueba que es su orden, en su camión, y
      // escribe el evento en la misma transacción). El resto de roles sigue con la escritura directa.
      const viaFuncion = kind === EVENTO_DEJADO && realRole === "driver";
      let eventoDeLaFuncion: OrderEvent | null = null;
      try {
        if (viaFuncion) {
          const res = await supabase.rpc("dejar_en_tienda", {
            p_delivery_id: id, p_tienda: (extra?.store as string | undefined) ?? "", p_nota: note ?? null,
          });
          error = res.error;
          eventoDeLaFuncion = (res.data as OrderEvent | null) ?? null;
        } else {
          let res = await supabase.from("deliveries").update(patch).eq("id", id);
          // Hoy es un día cerrado (bloquea_dia_cerrado): la recogida no se pierde por la fecha que puso la app; va sin ella.
          // Y una factura con órdenes de venta no admite fecha sin su número (392): el admin la recoge igual, sin fecha.
          const sinFechaPorFactura = !!res.error && adminPasaSinDatos(rol) && esFacturaParaAgendar(res.error.message);
          if (res.error && fechaAuto && (/closed for deliveries/i.test(res.error.message ?? "") || sinFechaPorFactura)) {
            if (sinFechaPorFactura) quedaSinPoner.push({ en: "Delivery Date", es: "Fecha de Entrega" });
            delete patch.delivery_date;
            res = await supabase.from("deliveries").update(patch).eq("id", id);
          }
          error = res.error;
        }
      } catch (e) {
        // supabase-js normally returns errors, but a hard network failure can
        // still throw — treat it the same way.
        error = { message: e instanceof Error ? e.message : "network error" };
      }
      if (error) {
        if (queueable && isOfflineError(error)) {
          enqueue({
            id: `q${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            deliveryId: id, stage, patch, note, kind, at: new Date().toISOString(), tries: 0, userId: me?.id,
          });
          notify(t_offlineSaved());
          return true;   // as far as the driver is concerned, it's done
        }
        // El error del guard que el chofer no tiene por qué leer (D-527): sin la 168, «Recoger de todos modos» contesta
        // «driver cannot move an order from approved to picked_up»; se le dice qué pasa y a quién avisar.
        notify(avisoDeLaBaseAlAdmin(rol, error.message, lang) ?? mensajeDelGuard(error.message, lang) ?? error.message);
        return false;
      }
      anota();
      if (diaDeOficina) {
        const queda = await dejaEnSuDia({
          leeDia: () => supabase.from("deliveries").select("delivery_date").eq("id", id).maybeSingle(),
          ponDia: (dia) => supabase.from("deliveries").update({ delivery_date: dia }).eq("id", id).eq("stage", "delivered").select("id"),
        }, diaDeOficina, !!patch.pod_delivered_at);
        patch.delivery_date = queda;
        if (queda !== diaDeOficina) notify(lang === "es" ? `Entregada, pero su fecha quedó en ${queda}.` : `Delivered, but its date stayed on ${queda}.`);
      }
      setDeliveries((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      // The stage itself is saved above — that's what the caller is waiting on.
      // The audit entry and the notification fan-out are two more round trips
      // that nobody is watching, so they run without holding the UI. A driver
      // pressing "Pick up" was waiting through all three.
      const order = deliveries.find((c) => c.id === id);
      // `kind` por defecto es la etapa, como siempre. Un gesto con nombre propio —«Dejar en
      // tienda»— lo pasa, para que en el historial no se confunda con una reversión cualquiera.
      if (eventoDeLaFuncion) {
        const ev = eventoDeLaFuncion;
        setEvents((prev) => (prev.some((e) => e.id === ev.id) ? prev : [ev, ...prev]));
      } else void logEvent(id, kind ?? stage, note);
      void emitStageNotifs({ stage, order_no: order?.order_no ?? null, order_code: order?.order_code ?? null, delivery_id: id, creatorId: order ? orderOwner(order) : null, reason: note, ...(order ? relevoParaElAviso(order, deliveries) : {}) });
      // (El aviso «en camino» al cliente, D-416, se quitó: matriz del dueño 2026-12-07, lista de quitados.)
      // Intertienda Customer (346): al aprobarse (o pasar a una etapa de ETAPAS_PARA_PARTIR) se parte sola.
      if (current && ETAPAS_PARA_PARTIR.includes(stage) && !ETAPAS_PARA_PARTIR.includes(current.stage)) void partirRef.current?.({ ...current, ...patch } as Delivery);
      return true;
    },
    [supabase, me, effectiveMe?.role, realRole, avisaTambienA, anotaSinPoner, logEvent, deliveries, effectiveDeliveries, emitStageNotifs, teaching, settings.order_type_rules, settings.stores, lang],
  );

  // «Restaurar orden» (D-NEXT). No pasa por `setStage`: ese pondría una aprobación nueva, avisaría «aprobada» y partiría
  // sola una Intertienda. La familia se lee de la base: la lista del navegador es una ventana de días y le pueden faltar.
  const planDeRestaurarOrden = useCallback<DataState["planDeRestaurarOrden"]>(async (id) => {
    const orden = effectiveDeliveries.find((c) => c.id === id);
    const noSePudo: PlanDeRestaurar = { ok: false, bloqueo: { en: "Couldn't check its linked orders. Try again.", es: "No se pudieron revisar sus órdenes ligadas. Intente de nuevo." } };
    if (!orden) return noSePudo;
    const reglas = { reglas: settings.order_type_rules, tiendas: settings.stores };
    if (teaching) return planDeRestaurar({ orden, familia: effectiveDeliveries, eventos: effectiveEvents.filter((e) => e.delivery_id === id), ...reglas });
    const [f, e] = await Promise.all([
      supabase.from("deliveries").select(COLUMNAS_DE_LA_FAMILIA).or(filtroDeLaFamilia(orden)),
      supabase.from("order_events").select("kind, created_at").eq("delivery_id", id).order("created_at", { ascending: false }).limit(200),
    ]);
    if (f.error || e.error) return noSePudo;
    const familia = (f.data ?? []) as unknown as Familiar[];
    const fresca = familia.find((x) => x.id === id);
    return planDeRestaurar({ orden: { ...orden, ...fresca } as Delivery, familia, eventos: (e.data ?? []) as OrderEvent[], ...reglas });
  }, [supabase, effectiveDeliveries, effectiveEvents, settings.order_type_rules, settings.stores, teaching]);

  const restaurarOrden = useCallback<DataState["restaurarOrden"]>(async (id, fecha) => {
    const orden = effectiveDeliveries.find((c) => c.id === id);
    if (!orden || !puedeRestaurar(me?.role, orden.stage)) {
      notify(lang === "es" ? "Solo un admin puede restaurar una orden anulada." : "Only an admin can restore a canceled order.");
      return false;
    }
    // Se vuelve a mirar al guardar: entre abrir la confirmación y pulsar, otra persona pudo mover una orden ligada.
    const plan = await planDeRestaurarOrden(id);
    if (!plan.ok) { notify(plan.bloqueo[lang]); return false; }
    if (plan.pideFecha && !fecha) { notify(lang === "es" ? "Elija una fecha nueva." : "Pick a new date."); return false; }
    const patch = escrituraDeRestaurar(orden, plan, fecha, me?.id ?? null, new Date().toISOString());
    const completo: Partial<Delivery> = { ...patch, ...CAMPOS_DE_LA_ANULACION };
    if (teaching) {
      setOverlay((o) => (o.created.some((c) => c.id === id)
        ? { ...o, created: o.created.map((c) => (c.id === id ? { ...c, ...completo } : c)) }
        : { ...o, updated: { ...o.updated, [id]: { ...o.updated[id], ...completo } } }));
      return true;
    }
    // `eq("stage", "canceled")`: si alguien la movió ya, no se escribe nada encima.
    const escribe = (x: Partial<Delivery>) => supabase.from("deliveries").update(x).eq("id", id).eq("stage", "canceled").select("id");
    let escrito = completo;
    let res = await escribe(completo);
    // Sin la 434 la base no deja vaciar el motivo (122). La orden vuelve igual; el motivo viejo se queda guardado y no se
    // enseña, porque ya no está anulada.
    if (res.error && esMotivoIntocable(res.error.message)) { escrito = patch; res = await escribe(patch); }
    if (res.error) { notify(avisoDeLaBaseAlAdmin(me?.role, res.error.message, lang) ?? mensajeDelGuard(res.error.message, lang) ?? res.error.message); return false; }
    if (!res.data?.length) {
      notify(lang === "es" ? "La orden cambió mientras tanto. Recargue y mírela de nuevo." : "The order changed in the meantime. Reload and check it again.");
      return false;
    }
    setDeliveries((prev) => prev.map((c) => (c.id === id ? { ...c, ...escrito } : c)));
    void logEvent(id, plan.destino, notaDeRestaurar(plan, orden, fecha));
    void pushNotifs(avisosDeRestaurar(orden, plan.destino, users, me?.id ?? null));
    return true;
  }, [supabase, effectiveDeliveries, me, users, lang, notify, logEvent, pushNotifs, planDeRestaurarOrden, teaching]);

  /**
   * Carga parcial al recoger (357). Antes de llamar hace las mismas comprobaciones que addDelivery (el resto) y
   * setStage (la original); después pone los mismos avisos y la ubicación que hacían esas dos llamadas.
   */
  const cargaParcial = useCallback<DataState["cargaParcial"]>(
    async ({ pedido, pallets, clave, cambios, nota, notaResto }) => {
      // El modo enseñanza no escribe en la base: que siga el camino de siempre, que sí va a la superposición local.
      if (teaching) return { estado: "sin-funcion" };
      const current = effectiveDeliveries.find((c) => c.id === pedido.id) ?? pedido;
      const total = pedido.actual_pallets ?? pedido.est_pallets ?? 0;
      const restante = total - pallets;
      const sinEscribir = { estado: "error", mensaje: "", reintentable: false } as const;

      // Lo que se crea: el resto, con lo que addDelivery comprobaba. La tienda no se mira: el resto es copia de una orden que ya
      // está en la calle, y si a esa le falta se deja partir igual (`escrituraSinTienda`).
      const resto: Partial<Delivery> = { ...pedido, stage: "ready", order_suffix: pedido.order_suffix ?? "a", est_pallets: restante, actual_pallets: restante, assigned_driver: null };
      const choqueAlCrear = escrituraQueNoVaANingunSitio(undefined, resto, settings.order_type_rules, settings.stores);
      if (leDetiene(effectiveMe?.role, choqueAlCrear)) { notify(avisoNoVaANingunSitio(choqueAlCrear, lang)); return sinEscribir; }
      const sinFacturaAlCrear = escrituraSinFactura(undefined, resto, settings.order_type_rules);
      if (leDetiene(effectiveMe?.role, sinFacturaAlCrear)) { notify(avisoSinFactura(sinFacturaAlCrear, lang)); return sinEscribir; }

      // Lo que cambia: la original, con lo que setStage comprobaba.
      const patchOriginal: Partial<Delivery> = { stage: "picked_up", ...cambios, ...fechaAlRecoger(current, "picked_up", cambios) };
      if (me?.role !== "admin" && !canTransition(current.stage, "picked_up")) {
        notify("This order must be approved by a manager first.");
        return sinEscribir;
      }
      const choqueAlMover = escrituraQueNoVaANingunSitio(current, patchOriginal, settings.order_type_rules, settings.stores);
      if (leDetiene(effectiveMe?.role, choqueAlMover)) { notify(avisoNoVaANingunSitio(choqueAlMover, lang)); return sinEscribir; }
      const sinFacturaAlMover = escrituraSinFactura(current, patchOriginal, settings.order_type_rules);
      if (leDetiene(effectiveMe?.role, sinFacturaAlMover)) { notify(avisoSinFactura(sinFacturaAlMover, lang)); return sinEscribir; }
      if (entraEnElCamion(current.stage, "picked_up")) {
        const espera = porQueNoSeRecoge(current, effectiveDeliveries);
        if (espera) { notify(espera[lang]); return sinEscribir; }
      }

      const res = await llamarCargaParcial(
        (fn, args) => supabase.rpc(fn, args),
        { orden: pedido.id, pallets, clave, cambios, nota, notaResto },
        (mensaje) => avisoDeLaBaseAlAdmin(effectiveMe?.role, mensaje, lang) ?? mensajeDelGuard(mensaje, lang) ?? mensaje,
      );
      if (res.estado !== "ok") {
        if (res.estado === "error" && res.mensaje) notify(res.mensaje);
        return res;
      }

      if (adminPasaSinDatos(effectiveMe?.role)) anotaSinPoner(orderLabel(current), [...choqueAlMover, ...sinFacturaAlMover]);
      // La base ya escribió las dos filas y sus historiales. Aquí van los avisos y la vista local, como antes.
      const { data: filaResto } = await leeConOpcionales((columnas) => supabase.from("deliveries").select(columnas).eq("id", res.restoId).maybeSingle(), COLUMNAS_DE_LA_LISTA, COLUMNAS_OPCIONALES_DE_LA_LISTA);
      const resto2 = (filaResto ?? null) as Delivery | null;
      const letra = pedido.order_suffix ?? "a";
      setDeliveries((prev) => {
        const sinResto = resto2 ? prev.filter((c) => c.id !== resto2.id) : prev;
        const movida = sinResto.map((c) => (c.id === pedido.id ? { ...c, ...patchOriginal, order_suffix: letra, actual_pallets: pallets } : c));
        return resto2 ? [resto2, ...movida] : movida;
      });
      void emitStageNotifs({ stage: "picked_up", order_no: current.order_no, order_code: current.order_code ?? null, delivery_id: pedido.id, creatorId: orderOwner(current), reason: nota, ...relevoParaElAviso(current, deliveries) });
      if (ETAPAS_PARA_PARTIR.includes("picked_up") && !ETAPAS_PARA_PARTIR.includes(current.stage)) void partirRef.current?.({ ...current, ...patchOriginal } as Delivery);
      if (resto2) {
        void ubicarSiHaceFalta(resto2.id, resto2);
        void emitStageNotifs({ stage: resto2.stage, order_no: resto2.order_no, order_code: resto2.order_code, delivery_id: resto2.id, creatorId: orderOwner(resto2), reason: null });
        void partirRef.current?.(resto2);
      }
      return res;
    },
    [supabase, me, effectiveMe?.role, notify, anotaSinPoner, lang, teaching, effectiveDeliveries, deliveries, settings.order_type_rules, settings.stores, emitStageNotifs, ubicarSiHaceFalta],
  );

  const eventsFor = useCallback(
    (deliveryId: string) => {
      const real = events.filter((e) => e.delivery_id === deliveryId);
      if (!teaching) return real;
      // Fold in sandbox-only notes for this order (newest first).
      const local = overlay.events.filter((e) => e.delivery_id === deliveryId);
      return [...local, ...real];
    },
    [events, teaching, overlay.events],
  );

  const addNote = useCallback<DataState["addNote"]>(
    async (deliveryId, text) => {
      const body = text.trim();
      if (!body) return;
      // Teaching mode: keep the note in the local overlay — never write to DB
      // (a sandbox order id doesn't exist in the DB, which would error anyway).
      if (teaching) {
        const ev: OrderEvent = {
          id: `teach-ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          delivery_id: deliveryId,
          kind: "note",
          note: body,
          created_by: me?.id ?? null,
          created_at: new Date().toISOString(),
        };
        setOverlay((o) => ({ ...o, events: [ev, ...o.events] }));
        return;
      }
      const { data, error } = await supabase
        .from("order_events")
        .insert({ delivery_id: deliveryId, kind: "note", note: body, created_by: me?.id ?? null })
        .select()
        .single();
      if (error) { informarErrorDeEscritura("order_events", error); notify("Error: " + error.message); return; }
      setEvents((prev) => [data as OrderEvent, ...prev]);
    },
    [supabase, me, notify, teaching],
  );

  // «📅 Reprogramar» por la función de la base (D-549, 173). Qué hacer con la respuesta lo decide `caminoTrasReprogramar`:
  // sin la función (la migración va después de fusionar), el camino de antes, `updateDelivery` + `addNote`.
  const reprogramarOrden = useCallback<DataState["reprogramarOrden"]>(
    async (id, fecha, nota, lang, _sinCaso, opciones) => {
      const antes = deliveries.find((c) => c.id === id)?.delivery_date ?? null;
      const deshacer = opciones?.deshacer;
      // D-NEXT (2026-12-06): «Reprogramar N» junta los motivos y los dice al final; sin `alFallar`, el aviso de siempre.
      const avisa = (m: string) => (opciones?.alFallar ? opciones.alFallar(m) : notify(m));
      // D-861: el «Deshacer» vuelve a un estado que ya estuvo; no se le vuelve a juzgar como una fecha nueva.
      const problema = deshacer ? null : problemaAlAgendar(fecha, antes, { rol: me?.role });
      // Ni domingo sin el caso especial ni un año imposible (D-658). Aquí pasan el 📅 de cada fila y «Reprogramar a …»
      // de Recomendaciones: un solo sitio para los dos. La función de la base (173) no lo mira.
      // Una orden para hoy (mismo día): aquí no se bloquea; lo pregunta la pantalla (`ReprogramarOrden`, `same-day`).
      if (problema) { const m = textoDelProblema(problema, me?.role); avisa(lang === "es" ? m.es : m.en); return false; }
      // Pending Material (392): sin fecha hasta que llegue el material.
      if (fecha && !deshacer) { const sinMaterial = porQueNoSeProgramaSinMaterial(deliveries.find((c) => c.id === id), { delivery_date: fecha }); if (sinMaterial) { avisa(sinMaterial[lang === "es" ? "es" : "en"]); return false; } }
      // Customer Sales Order (377, borrador): sin fecha hasta que lleguen todas sus SO.
      if (fecha && !deshacer) { const espera = porQueNoSeAgenda({ id }, deliveries); if (espera) { avisa(espera[lang === "es" ? "es" : "en"]); return false; }
        const sinVentana = faltaVentanaAlAgendar(deliveries.find((c) => c.id === id) ?? { id }, { delivery_date: fecha }, deliveries);
        if (sinVentana) { avisa(sinVentana[lang === "es" ? "es" : "en"]); return false; }
        const sinFactura = faltaFacturaAlAgendar(deliveries.find((c) => c.id === id) ?? { id }, { delivery_date: fecha }, deliveries);
        if (sinFactura) { avisa(sinFactura[lang === "es" ? "es" : "en"]); return false; } }
      // D-1018: un paso de relevo nunca queda con día anterior al del paso que le precede; y si este se va más tarde que
      // los que le siguen, esos se mueven con él (del último al primero). La base lo repite (302, `guard_relevo_fecha`).
      if (!deshacer) {
        const paso = deliveries.find((c) => c.id === id);
        const plan = paso ? planDeFechaDelRelevo(paso, fecha, deliveries) : null;
        if (plan?.bloqueo) { avisa(plan.bloqueo[lang]); return false; }
        for (const x of plan?.arrastra ?? []) {
          if (!(await updateDelivery(x.id, { delivery_date: x.fecha }))) return false;
          await addNote(x.id, notaDeArrastre(x.fecha, lang));
        }
      }
      // Si la 172 la sacó de la ruta, la devuelve con su chofer y su posición (el guard decide si este rol puede).
      // Solo en el camino de la base: el de respaldo (y el modo enseñanza) no pasa por la 172 y no le quita el chofer.
      const devuelveLaRuta = async () => {
        if (!deshacer) return true;
        const { data: ahora } = await supabase.from("deliveries").select("assigned_driver").eq("id", id).maybeSingle();
        if (!ahora) return true;
        const plan = planDeDeshacer(deshacer, ahora as { assigned_driver: string | null }, me?.role, lang);
        return plan.parcheDeRuta ? updateDelivery(id, plan.parcheDeRuta) : true;
      };
      const comoAntes = async () => {
        const ok = await updateDelivery(id, { delivery_date: fecha });
        if (ok) await addNote(id, notaDeReprogramacion(antes, fecha, nota, lang));
        if (ok && !teaching) await avisaAlVendedor();
        return ok;
      };
      // D-880: su vendedor se entera (aviso importante). El «Deshacer» no avisa: vuelve a lo que ya sabía.
      const avisaAlVendedor = async () => {
        const orden = deliveries.find((c) => c.id === id);
        if (deshacer || !orden) return;
        const semilla = avisoDeReprogramacion({ ownerId: orderOwner(orden), actorId: me?.id ?? null, order_no: orden.order_no, order_code: orden.order_code, delivery_id: id, fechaAntes: antes, fechaNueva: fecha });
        if (semilla) await pushNotifs([semilla]);
      };
      if (teaching) return comoAntes();
      const { error } = await supabase.rpc("reprogramar_orden", argumentosDeReprogramar(id, fecha, nota, lang));
      const camino = caminoTrasReprogramar(error);
      if (camino === "respaldo") return comoAntes();
      informarErrorDeEscritura("reprogramar_orden", error);
      if (camino === "error") { avisa(opciones?.alFallar ? (error?.message ?? "") : "Error: " + (error?.message ?? "")); return false; }
      await avisaAlVendedor();
      await reloadTables(["deliveries", "order_events"]);
      if (deshacer) { const ok = await devuelveLaRuta(); if (ok) await reloadTables(["deliveries", "order_events"]); return ok; }
      return true;
    },
    [supabase, notify, teaching, deliveries, updateDelivery, addNote, reloadTables, me, pushNotifs],
  );

  const buscarFacturaParaRecoger = useCallback<DataState["buscarFacturaParaRecoger"]>(
    async (texto) => {
      if (!sePuedeBuscar(texto)) return [];
      const { data, error } = await supabase.rpc("buscar_factura_para_recoger", { p_texto: texto });
      if (error) {
        // Sin la 188 aplicada la búsqueda de ajenas, simplemente, no encuentra nada: el chofer busca SUS facturas con
        // este mismo cuadro, y un aviso en cada búsqueda sería ruido. El resto de fallos sí se dicen.
        const fallo = falloAlTomar(error);
        if (fallo === "sin-funcion") return [];
        notify(mensajeDelFallo(fallo, (en, es) => (lang === "en" ? en : es)));
        return null;
      }
      return (data ?? []) as OrdenParaTomar[];
    },
    [supabase, notify, lang],
  );

  const tomarOrdenParaRecoger = useCallback<DataState["tomarOrdenParaRecoger"]>(
    async (id, motivo, lang) => {
      const t = (en: string, es: string) => (lang === "en" ? en : es);
      // El modo enseñanza no escribe en la base: tomar una orden ajena es un cambio real que avisa a la oficina.
      if (teaching) { notify(t("Not available in teaching mode.", "No está disponible en el modo enseñanza.")); return false; }
      const { error } = await supabase.rpc("tomar_orden_para_recoger", { p_id: id, p_motivo: motivo, p_lang: lang });
      if (error) { notify(mensajeDelFallo(falloAlTomar(error), t)); return false; }
      await reloadTables(["deliveries", "order_events", "notifications"]);
      notify(t("It's yours now: pick it up as usual.", "Ya es tuya: recógela como siempre."));
      return true;
    },
    [supabase, notify, teaching, reloadTables],
  );

  const marcarParada = useCallback<DataState["marcarParada"]>(
    async (deliveryId, kind, note) => {
      const ev: OrderEvent = {
        id: `teach-ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        delivery_id: deliveryId, kind, note, created_by: me?.id ?? null, created_at: new Date().toISOString(),
      };
      // Modo enseñanza: solo en la capa local, como las notas.
      if (teaching) { setOverlay((o) => ({ ...o, events: [ev, ...o.events] })); return true; }
      const { data, error } = await supabase
        .from("order_events")
        .insert({ delivery_id: deliveryId, kind, note, created_by: me?.id ?? null })
        .select()
        .single();
      if (error) { informarErrorDeEscritura("order_events", error); notify("Error: " + error.message); return false; }
      setEvents((prev) => (prev.some((e) => e.id === (data as OrderEvent).id) ? prev : [data as OrderEvent, ...prev]));
      return true;
    },
    [supabase, me, notify, teaching],
  );

  // ---------------- Notifications ----------------
  const markNotifRead = useCallback<DataState["markNotifRead"]>(
    async (id) => {
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      await supabase.from("notifications").update({ read: true }).eq("id", id);
    },
    [supabase],
  );

  const markAllNotifsRead = useCallback<DataState["markAllNotifsRead"]>(async () => {
    if (!me) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await supabase.from("notifications").update({ read: true }).eq("user_id", me.id).eq("read", false);
  }, [supabase, me]);

  // ---------------- Settings ----------------
  const saveSettings = useCallback<DataState["saveSettings"]>(
    async (patch) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      const { error } = await supabase.from("settings").update(patch).eq("id", 1);
      if (error) { informarErrorDeEscritura("settings", error); notify("Error: " + error.message); }
    },
    [supabase, notify],
  );

  // ---------------- User management ----------------
  const addUser = useCallback<DataState["addUser"]>(
    async (input) => {
      const { quiet, ...payload } = input;
      const res = await fetch("/api/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { if (!quiet) notify(body.error || "Could not create user"); return { ok: false, error: body.error || "Could not create user" }; }
      if (!quiet) { notify(`User ${input.email} created`); reloadAll(); }
      return { ok: true, id: body.id, email: body.email, password: body.password, signInWith: body.signInWith, can_reset_own_password: body.can_reset_own_password };
    },
    [notify, reloadAll],
  );

  // Role, store, permissions and name are written straight from the browser,
  // so they are logged here rather than in an API route. Never blocks the
  // change it describes: a missing line beats a refused edit.
  const logSecurityClient = useCallback(async (
    targetId: string, kind: SecurityKind, detail: string | null,
  ) => {
    if (!me) return;
    const target = users.find((u) => u.id === targetId);
    // El `error` de un `insert` NO se descartaba por descuido de estilo: `insert()` **no lanza**
    // cuando la base rechaza, devuelve `{ error }`. El `catch` de antes solo cazaba fallos de
    // red, así que un permiso mal puesto se iba sin dejar rastro — ni la fila, ni el aviso, ni
    // una línea en la consola. Un registro que puede fallar así es un registro a medias
    // (D-245).
    //
    // No bloquea: el cambio que se acaba de hacer ya ocurrió, y deshacerlo por no poder
    // apuntarlo sería peor. Pero se dice, **una vez**: quien está cambiando permisos a diez
    // personas no necesita diez avisos iguales, necesita saber que el registro no está
    // funcionando.
    try {
      const { error } = await supabase.from("security_events").insert({
        actor_id: me.id, target_id: targetId,
        target_name: target?.full_name ?? null, kind, detail,
      });
      if (error) fallóElRegistro(error.message, notify, lang);
    } catch (e) {
      fallóElRegistro(e instanceof Error ? e.message : String(e), notify, lang);
    }
  }, [supabase, me, users, notify, lang]);

  const setUserIdentity = useCallback<DataState["setUserIdentity"]>(async (id, patch) => {
    const res = await fetch("/api/user-identity", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { informarErrorDeEscritura("api /api/user-identity", { message: data.error || res.statusText }); notify("Error: " + (data.error || res.statusText)); return { ok: false, error: data.error }; }
    await reloadAll();
    notify("Sign-in details updated");
    return { ok: true };
  }, [notify, reloadAll]);

  const resetUserPassword = useCallback<DataState["resetUserPassword"]>(async (id, password) => {
    const res = await fetch("/api/reset-password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, password }),
    });
    const data = await res.json().catch(() => ({}));
    // Una contraseña corta o débil (con `codigo`) es una respuesta normal, no una falla de la app.
    if (!res.ok && !data.codigo) informarErrorDeEscritura("api /api/reset-password", { message: data.error || res.statusText });
    return leeRespuestaDeContrasena(res.ok, data);
  }, []);

  const updateUserRole = useCallback<DataState["updateUserRole"]>(
    async (userId, role) => {
      const before = users.find((u) => u.id === userId)?.role ?? null;
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role } : u)));
      const { error } = await supabase.from("profiles").update({ role }).eq("id", userId);
      if (error) { notify(error.message); reloadAll(); return; }
      void logSecurityClient(userId, "role_changed", change(before, role));
    },
    [supabase, notify, reloadAll, users, logSecurityClient],
  );

  const updateUserName = useCallback<DataState["updateUserName"]>(
    async (userId, name) => {
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, full_name: name } : u)));
      const { error } = await supabase.from("profiles").update({ full_name: name }).eq("id", userId);
      if (error) notify(error.message);
    },
    [supabase, notify],
  );

  // Escribe SOLO title/title_color, nunca `role`: la pastilla puede decir lo que el
  // dueño quiera, y el rol sigue decidiendo lo que la persona puede hacer. Son dos
  // cosas distintas y esta función es la frontera entre las dos (misma regla que
  // D-053/D-057 para las columnas de rol de cada módulo).
  const updateUserTitle = useCallback<DataState["updateUserTitle"]>(
    async (userId, patch) => {
      const before = users.find((u) => u.id === userId)?.title ?? null;
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...patch } : u)));
      const { error } = await supabase.from("profiles").update(patch).eq("id", userId);
      // Un no-admin que lo intente choca con el trigger, no con un aviso local: el
      // error de la base es el que se enseña, y reloadAll deshace lo pintado.
      if (error) { notify(error.message); reloadAll(); return; }
      void logSecurityClient(userId, "title_changed", change(before, patch.title));
    },
    [supabase, notify, reloadAll, users, logSecurityClient],
  );

  const updateUserStore = useCallback<DataState["updateUserStore"]>(
    async (userId, store) => {
      const before = users.find((u) => u.id === userId)?.store ?? null;
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, store } : u)));
      const { error } = await supabase.from("profiles").update({ store }).eq("id", userId);
      if (error) { notify(error.message); reloadAll(); return; }
      void logSecurityClient(userId, "store_changed", change(before, store));
    },
    [supabase, notify, reloadAll, users, logSecurityClient],
  );

  /**
   * Qué tiendas ve esa persona (D-315). Lo escribe **solo un admin**, y eso no lo decide esta
   * función: lo hace cumplir el guardia de `profiles` (131). Si un no-admin llegara aquí, la base
   * responde un error y `reloadAll` deshace lo pintado, como en las demás.
   */
  const updateUserVisibleStores = useCallback<DataState["updateUserVisibleStores"]>(
    async (userId, stores) => {
      const before = users.find((u) => u.id === userId)?.visible_stores ?? [];
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, visible_stores: stores } : u)));
      const { error } = await supabase.from("profiles").update({ visible_stores: stores }).eq("id", userId);
      if (error) { notify(error.message); reloadAll(); return; }
      void logSecurityClient(userId, "visible_stores_changed", change(before, stores));
    },
    [supabase, notify, reloadAll, users, logSecurityClient],
  );

  const updateUserPermissions = useCallback<DataState["updateUserPermissions"]>(
    async (userId, permissions) => {
      const before = users.find((u) => u.id === userId)?.permissions ?? [];
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, permissions } : u)));
      const { error } = await supabase.from("profiles").update({ permissions }).eq("id", userId);
      if (error) { notify(error.message); reloadAll(); return; }
      void logSecurityClient(userId, "permissions_changed", change(before, permissions));
    },
    [supabase, notify, reloadAll, users, logSecurityClient],
  );

  // Writes recruiting_role / module_access, never `role` — see the interface
  // comment above. A plain client-side update, not a service-role API route:
  // the guard_recruiting_access_change trigger on profiles is the actual
  // authority here, and it already requires the caller to be a DELIVERIES
  // admin (current_user_role() = 'admin') for a browser-authenticated write.
  // This page is already gated to deliveries admins (users/page.tsx), so the
  // trigger passes for exactly the people this UI lets reach the toggle — no
  // second route to keep in sync, and no service-role bypass of that check
  // (D-053; that bypass pattern was the actual authorization gap in
  // recruiting's own former Users page, see D-050/D-052).
  const updateUserRecruitingAccess = useCallback<DataState["updateUserRecruitingAccess"]>(
    async (userId, { granted, recruiting_role }) => {
      const target = users.find((u) => u.id === userId);
      const beforeRole = target?.recruiting_role ?? null;
      const nextRole = granted ? (recruiting_role ?? "recruiter") : null;
      // El array de partida es el de la fila, que puede traer palabras que la base ya no
      // acepta ('clockin'): sin filtrar, conceder un módulo arrastraba la palabra vieja y el
      // constraint profiles_module_access_known tumbaba el UPDATE entero (D-217).
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "recruiting"]))
        : actuales.filter((m) => m !== "recruiting");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, recruiting_role: nextRole, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ recruiting_role: nextRole, module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      void logSecurityClient(userId, "recruiting_access_changed", change(beforeRole, nextRole));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );


  /** Entregas dejó de ser implícita (D-100): ahora se otorga y se quita como el resto.
   *  Solo toca module_access — `role` es el rol DENTRO de entregas y no se pierde al
   *  quitarle el acceso, para que devolvérselo no obligue a recordar qué era. */
  const updateUserDeliveriesAccess = useCallback<DataState["updateUserDeliveriesAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("deliveries");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "deliveries"]))
        : actuales.filter((m) => m !== "deliveries");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      void logSecurityClient(userId, "deliveries_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  const updateUserErpAccess = useCallback<DataState["updateUserErpAccess"]>(
    async (userId, { granted, erp_role }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("erp");
      const beforeRole = target?.erp_role ?? null;
      // On grant: keep an explicit tier if given, else the current one, else the lowest (staff).
      // On revoke: clear the tier. Mirrors recruiting/timetracker so the DB (erp_role) and the
      // module flag never drift (D-181).
      const nextRole = granted ? (erp_role ?? target?.erp_role ?? "staff") : null;
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "erp"]))
        : actuales.filter((m) => m !== "erp");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, erp_role: nextRole, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ erp_role: nextRole, module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "erp_access_changed", change(String(before), String(granted)));
      if (beforeRole !== nextRole) void logSecurityClient(userId, "erp_role_changed", change(beforeRole, nextRole));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  const updateUserPromosAccess = useCallback<DataState["updateUserPromosAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("promos");
      // Solo la casilla: no hay `promos_role` que escribir, a diferencia de recruiting/TT/ERP.
      // `knownModules` filtra las palabras que la app ya no lee, así que 'promos' tiene que estar
      // en MODULE_ACCESS antes de esto — si no, esta escritura la tiraría en silencio.
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "promos"]))
        : actuales.filter((m) => m !== "promos");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "promos_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // El Estimador (148): la misma forma que promos, solo la casilla.
  const updateUserEstimatorAccess = useCallback<DataState["updateUserEstimatorAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("estimator");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "estimator"]))
        : actuales.filter((m) => m !== "estimator");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "estimator_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // Encuestas (155): la misma forma que el Estimador, solo la casilla.
  const updateUserSurveysAccess = useCallback<DataState["updateUserSurveysAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("surveys");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "surveys"]))
        : actuales.filter((m) => m !== "surveys");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "surveys_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // Leads (162): la misma forma que Encuestas, solo la casilla.
  const updateUserLeadsAccess = useCallback<DataState["updateUserLeadsAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("leads");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "leads"]))
        : actuales.filter((m) => m !== "leads");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "leads_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // Clientes (180): la misma forma que Leads, solo la casilla.
  const updateUserCustomersAccess = useCallback<DataState["updateUserCustomersAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("customers");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "customers"]))
        : actuales.filter((m) => m !== "customers");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "customers_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // Operaciones de almacén (247, D-883): la misma forma que Clientes, solo la casilla.
  const updateUserWarehouseOpsAccess = useCallback<DataState["updateUserWarehouseOpsAccess"]>(
    async (userId, { granted }) => {
      const target = users.find((u) => u.id === userId);
      const before = (target?.module_access ?? []).includes("warehouse_ops");
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "warehouse_ops"]))
        : actuales.filter((m) => m !== "warehouse_ops");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      if (before !== granted) void logSecurityClient(userId, "warehouse_ops_access_changed", change(String(before), String(granted)));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // D-908 (265): el nivel dentro de Warehouse Ops. Escribe SOLO `warehouse_ops_role`; la casilla es de la función de
  // arriba. La base lo valida (check de la 265) y solo deja a un admin del hub (guardia de profiles).
  const updateUserWarehouseOpsRole = useCallback<DataState["updateUserWarehouseOpsRole"]>(
    async (userId, nivel) => {
      const target = users.find((u) => u.id === userId);
      const before = target?.warehouse_ops_role ?? null;
      if (before === nivel) return;
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, warehouse_ops_role: nivel } : u)));
      const { error } = await supabase.from("profiles").update({ warehouse_ops_role: nivel }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      void logSecurityClient(userId, "warehouse_ops_role_changed", change(before, nivel));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  const updateUserTimetrackerAccess = useCallback<DataState["updateUserTimetrackerAccess"]>(
    async (userId, { granted, timetracker_role }) => {
      const target = users.find((u) => u.id === userId);
      const beforeRole = target?.timetracker_role ?? null;
      const nextRole = granted ? (timetracker_role ?? "employee") : null;
      const actuales = knownModules(target?.module_access);
      const nextModules = granted
        ? Array.from(new Set([...actuales, "timetracker"]))
        : actuales.filter((m) => m !== "timetracker");
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, timetracker_role: nextRole, module_access: nextModules } : u)));
      const { error } = await supabase.from("profiles").update({ timetracker_role: nextRole, module_access: nextModules }).eq("id", userId);
      if (error) { console.error(detalleAConsola(error)); notify(mensajeEscrituraPerfil(error, lang)); reloadAll(); return; }
      void logSecurityClient(userId, "timetracker_access_changed", change(beforeRole, nextRole));
    },
    [supabase, notify, reloadAll, users, logSecurityClient, lang],
  );

  // D-936: conceder/quitar VARIOS módulos a la misma persona de una sola vez, sin el «lost update»
  // de encadenar los updaters de arriba (cada uno leía el module_access del closure). Lee la fila
  // fresca de la base, compone el array final con TODOS los cambios, ajusta los roles de escalafón y
  // hace UN solo update. El guard de profiles sigue siendo la autoridad (admin del hub), igual que
  // en los updaters por módulo.
  const updateUserModules = useCallback<DataState["updateUserModules"]>(
    async (userId, cambios) => {
      const grant = cambios.grant ?? [];
      const revoke = cambios.revoke ?? [];
      if (grant.length === 0 && revoke.length === 0) return { ok: true };

      // Fuente de verdad FRESCA de la base, no del estado de React (que no se refresca entre
      // llamadas de un mismo handler): ahí estaba el lost update.
      const { data: fresh, error: readErr } = await supabase
        .from("profiles")
        .select("module_access, recruiting_role, timetracker_role")
        .eq("id", userId)
        .single();
      if (readErr || !fresh) {
        console.error(detalleAConsola(readErr));
        notify(mensajeEscrituraPerfil(readErr, lang));
        reloadAll();
        return { ok: false };
      }

      const actuales = knownModules(fresh.module_access);
      const antes = new Set(actuales);
      const set = new Set(actuales);
      for (const k of grant) set.add(k);
      for (const k of revoke) set.delete(k);
      const nextModules = Array.from(set);

      // Roles de escalafón: solo se tocan si su módulo está en el plan (igual que los updaters por
      // módulo). Conceder conserva el nivel que ya hubiera, o pone el de entrada; quitar lo deja null.
      const update: Record<string, unknown> = { module_access: nextModules };
      let nextRecruiting = fresh.recruiting_role ?? null;
      let nextTimetracker = fresh.timetracker_role ?? null;
      // Quitar el ERP deja su escalafón en null (auditoría 2026-12-14, hallazgo 2): con erp_role puesto, las
      // funciones del esquema erp seguían dando costos y permisos de gerente a quien ya no tenía el módulo.
      const quitaErp = revoke.includes("erp") && !grant.includes("erp");
      if (quitaErp) update.erp_role = null;
      if (grant.includes("recruiting") || revoke.includes("recruiting")) {
        nextRecruiting = grant.includes("recruiting") ? (fresh.recruiting_role ?? "recruiter") : null;
        update.recruiting_role = nextRecruiting;
      }
      if (grant.includes("timetracker") || revoke.includes("timetracker")) {
        nextTimetracker = grant.includes("timetracker") ? (fresh.timetracker_role ?? "employee") : null;
        update.timetracker_role = nextTimetracker;
      }

      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, module_access: nextModules, recruiting_role: nextRecruiting, timetracker_role: nextTimetracker, ...(quitaErp ? { erp_role: null } : {}) } : u)));
      const { error } = await supabase.from("profiles").update(update).eq("id", userId);
      if (error) {
        console.error(detalleAConsola(error));
        notify(mensajeEscrituraPerfil(error, lang));
        reloadAll();
        return { ok: false };
      }

      // Una línea de seguridad por cada módulo que de verdad cambió de estado.
      const KIND: Record<ModuleAccessKey, SecurityKind> = {
        deliveries: "deliveries_access_changed",
        recruiting: "recruiting_access_changed",
        timetracker: "timetracker_access_changed",
        erp: "erp_access_changed",
        promos: "promos_access_changed",
        estimator: "estimator_access_changed",
        surveys: "surveys_access_changed",
        leads: "leads_access_changed",
        customers: "customers_access_changed",
        warehouse_ops: "warehouse_ops_access_changed",
        app_draft: "app_draft_access_changed",
      };
      // Se registra por ACCESO EFECTIVO, no solo por la pertenencia al modulo: en RR. HH. y
      // Time Tracker el acceso tambien lo da el rol de escalafon, asi que una fila drifteada
      // (rol puesto pero sin el modulo) que se revoca si cambia el acceso y debe quedar en el log.
      for (const k of new Set([...grant, ...revoke])) {
        let antesEf = antes.has(k);
        let despuesEf = set.has(k);
        if (k === "recruiting") { antesEf = antesEf || !!fresh.recruiting_role; despuesEf = despuesEf || !!nextRecruiting; }
        if (k === "timetracker") { antesEf = antesEf || !!fresh.timetracker_role; despuesEf = despuesEf || !!nextTimetracker; }
        if (antesEf !== despuesEf) void logSecurityClient(userId, KIND[k], change(String(antesEf), String(despuesEf)));
      }
      return { ok: true };
    },
    [supabase, notify, reloadAll, logSecurityClient, lang],
  );

  const deleteUser = useCallback<DataState["deleteUser"]>(
    async (userId) => {
      const res = await fetch("/api/delete-user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { notify(body.error || "Delete failed"); return false; }
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      notify("User removed");
      return true;
    },
    [notify],
  );

  const addAvailability = useCallback<DataState["addAvailability"]>(async (seed) => {
    const { error } = await supabase.from("driver_availability").insert({ ...seed, created_by: me?.id ?? null });
    if (error) { informarErrorDeEscritura("driver_availability", error); notify("Error: " + error.message); return; }
    await reloadAll();
  }, [supabase, me, notify, reloadAll]);

  const removeAvailability = useCallback<DataState["removeAvailability"]>(async (id) => {
    const { error } = await supabase.from("driver_availability").delete().eq("id", id);
    if (error) { informarErrorDeEscritura("driver_availability", error); notify("Error: " + error.message); return; }
    await reloadAll();
  }, [supabase, notify, reloadAll]);

  const queueShiftOp = useCallback((op: ShiftOp) => {
    if (typeof window !== "undefined") saveShiftOutbox(window.localStorage, enqueueShiftOp(loadShiftOutbox(window.localStorage), op));
    setShiftOutbox((prev) => enqueueShiftOp(prev, op));
  }, []);

  /**
   * Replay queued punches in tap order (G-8, D-200). "in" inserts the shift with the tapped
   * started_at; "out" closes the driver's open shift with the tapped ended_at — if the server
   * has no open shift for them, the "out" is dropped (nothing to close). Stops at the first
   * "still offline". Runs when the connection comes back and on the outbox timer below.
   */
  const shiftFlushingRef = useRef(false);
  const flushShiftOutbox = useCallback(async () => {
    if (!me || shiftFlushingRef.current || typeof window === "undefined") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const items = fichajesDe(loadShiftOutbox(window.localStorage), me.id);
    if (!items.length) return;
    shiftFlushingRef.current = true;
    try {
      const deOtro = async () => await quienTieneLaSesion() !== me.id;
      const { remaining } = await flushShiftOps(items, async (op) => {
        try {
          if (await deOtro()) return "offline";   // la sesión ya es de otra persona: espera a su dueño
          if (op.kind === "in") {
            const { error, status } = await supabase.from("driver_shifts").insert({ driver_id: op.driverId, device_id: op.deviceId, started_at: op.at, app: op.app ?? null, note: op.note ?? null });
            if (!error) return "ok";
            return esFalloPasajero(error, status) || await deOtro() ? "offline" : "rejected";
          }
          const { data: open, error: readErr, status: readStatus } = await supabase
            .from("driver_shifts").select("id").eq("driver_id", op.driverId).is("ended_at", null)
            .order("started_at", { ascending: false }).limit(1).maybeSingle();
          if (readErr) return esFalloPasajero(readErr, readStatus) || await deOtro() ? "offline" : "rejected";
          if (!open) return await deOtro() ? "offline" : "rejected"; // nothing open on the server: nothing to close
          const { error, status } = await supabase.from("driver_shifts").update({ ended_at: op.at }).eq("id", open.id);
          if (!error) return "ok";
          return esFalloPasajero(error, status) || await deOtro() ? "offline" : "rejected";
        } catch { return "offline"; }
      });
      saveShiftOutbox(window.localStorage, quitaResueltos(loadShiftOutbox(window.localStorage), items, remaining));
      setShiftOutbox((prev) => quitaResueltos(prev, items, remaining));
      if (remaining.length !== items.length) void reloadAllRef.current?.();
    } finally {
      shiftFlushingRef.current = false;
    }
  }, [supabase, me, quienTieneLaSesion]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onBack = () => void flushShiftOutbox();
    window.addEventListener("online", onBack);
    const id = setInterval(onBack, 60_000);
    void flushShiftOutbox();
    return () => { window.removeEventListener("online", onBack); clearInterval(id); };
  }, [flushShiftOutbox]);

  /** D-714: desde qué app se marca la entrada; lo lee el UA (la APK se firma) o el bridge. */
  const appActual = () => appDelTurno(typeof navigator === "undefined" ? null : navigator.userAgent, isNativeApp());

  const marcaGpsDelTurno = useCallback<DataState["marcaGpsDelTurno"]>(async (shiftId, gps) => {
    // Un turno que solo existe en la cola (`local-…`) aún no tiene fila; el estado se vuelve a escribir al cambiar.
    if (teaching || shiftId.startsWith("local-")) return;
    // D-836: y la versión web que corre este teléfono, para saber si ya tomó lo último.
    try { await supabase.from("driver_shifts").update({ gps, gps_at: new Date().toISOString(), app: `${appActual()} · web ${APP_VERSIONS.deliveries}` }).eq("id", shiftId); }
    catch { /* sin red: el siguiente cambio de estado lo vuelve a intentar */ }
  }, [supabase, teaching]);

  const clockIn = useCallback<DataState["clockIn"]>(async (driverId, note) => {
    // Guard against a second open shift (also enforced by a partial unique index). Looks at
    // the queue too, so a queued "in" is not tapped twice.
    if (shiftsView.some((sh) => sh.driver_id === driverId && !sh.ended_at)) return;
    const at = new Date().toISOString();
    // Which phone started the shift — only it reports position for it.
    let error: { message: string } | null = null;
    try {
      const res = await supabase.from("driver_shifts").insert({ driver_id: driverId, device_id: deviceId(), started_at: at, app: appActual(), note: note ?? null });
      error = res.error;
    } catch (e) { error = { message: e instanceof Error ? e.message : "network error" }; }
    if (error) {
      // G-8 (D-200): no signal → the punch queues and the day starts on screen now.
      if (isOfflineError(error)) {
        queueShiftOp({ id: `s${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind: "in", driverId, at, deviceId: deviceId(), app: appActual(), note: note ?? null });
        notify(t_offlineSaved());
        return;
      }
      informarErrorDeEscritura("driver_shifts", error); notify("Error: " + error.message);
      return;
    }
    await reloadAll();
  }, [supabase, shiftsView, notify, reloadAll, queueShiftOp, t_offlineSaved]);

  const clockOut = useCallback<DataState["clockOut"]>(async (driverId, alCorte) => {
    const open = shiftsView.find((sh) => sh.driver_id === driverId && !sh.ended_at);
    if (!open) return;
    const at = alCorte ?? new Date().toISOString();
    // A shift that only exists in the queue (id `local-…`) cannot be closed on the server yet:
    // queue the "out" behind the "in" and let the replay do both in order.
    if (open.id.startsWith("local-")) {
      queueShiftOp({ id: `s${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind: "out", driverId, at, deviceId: deviceId() });
      notify(t_offlineSaved());
      return;
    }
    let error: { message: string } | null = null;
    try {
      const res = await supabase.from("driver_shifts").update({ ended_at: at }).eq("id", open.id);
      error = res.error;
    } catch (e) { error = { message: e instanceof Error ? e.message : "network error" }; }
    if (error) {
      // G-8 (D-200): no signal → the "out" queues; the shift reads as ended on screen right
      // now, so LocationTracker stops the GPS at the tap, not when the network returns.
      if (isOfflineError(error)) {
        queueShiftOp({ id: `s${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind: "out", driverId, at, deviceId: deviceId() });
        notify(t_offlineSaved());
        return;
      }
      informarErrorDeEscritura("driver_shifts", error); notify("Error: " + error.message);
      return;
    }
    await reloadAll();
  }, [supabase, shiftsView, notify, reloadAll, queueShiftOp, t_offlineSaved]);

  const addIncident = useCallback<DataState["addIncident"]>(async (inc) => {
    const { error } = await supabase.from("driver_incidents").insert({ ...inc, created_by: me?.id ?? null });
    if (error) { informarErrorDeEscritura("driver_incidents", error); notify("Error: " + error.message); return false; }
    await reloadAll();
    return true;
  }, [supabase, me, notify, reloadAll]);

  const removeIncident = useCallback<DataState["removeIncident"]>(async (id) => {
    const { error } = await supabase.from("driver_incidents").delete().eq("id", id);
    if (error) { informarErrorDeEscritura("driver_incidents", error); notify("Error: " + error.message); return; }
    await reloadAll();
  }, [supabase, notify, reloadAll]);

  // D-744: el mismo objeto mientras nada cambie. Antes era un literal nuevo en cada render del proveedor, y cada uno
  // volvía a pintar a los ~100 consumidores de `useData()` aunque no hubiera cambiado nada.
  const value: DataState = useMemo(() => ({
    ready, me: effectiveMe, realRole, viewAs, setViewAs, teaching, setTeaching, clearTrainingData, settings, users, deliveries: effectiveDeliveries, ensureDeliveriesSince, events: effectiveEvents, notifications, toast, notify,
    markNotifRead, markAllNotifsRead, pushNotifs,
    addDelivery, updateDelivery, ponerDocumento, agregarMaterial, reprogramarOrden, buscarFacturaParaRecoger, tomarOrdenParaRecoger, reorderStops, hayAutoOptimizar, fijaParadas, estadoAutoDeRutas, marcaAutoDeRuta, partirCarga, reentregaComoCarga, reparteCargas, editarCargas, juntarCargas, juntarOrdenes, activarRelevo, iniciarDevolucion, deshacerRelevo, pasosDelRelevo, deleteDelivery, setStage, planDeRestaurarOrden, restaurarOrden, cargaParcial, eventsFor, addNote, marcarParada,
    saveSettings, addUser, setUserIdentity, resetUserPassword, updateUserRole, updateUserName, updateUserTitle, updateUserStore, updateUserVisibleStores, updateUserPermissions, updateUserRecruitingAccess, updateUserTimetrackerAccess, updateUserErpAccess, updateUserPromosAccess, updateUserEstimatorAccess, updateUserSurveysAccess, updateUserLeadsAccess, updateUserCustomersAccess, updateUserWarehouseOpsAccess, updateUserWarehouseOpsRole, updateUserDeliveriesAccess, updateUserModules, deleteUser,
    availability, addAvailability, removeAvailability,
    shifts: shiftsView, clockIn, clockOut, marcaGpsDelTurno,
    incidents, addIncident, removeIncident,
    pushLocation,
    pendingSync: outbox.length, syncing,
  }), [ready, effectiveMe, realRole, viewAs, setViewAs, teaching, setTeaching, clearTrainingData, settings, users, effectiveDeliveries, ensureDeliveriesSince, effectiveEvents, notifications, toast, notify, markNotifRead, markAllNotifsRead, pushNotifs, addDelivery, updateDelivery, ponerDocumento, agregarMaterial, reprogramarOrden, buscarFacturaParaRecoger, tomarOrdenParaRecoger, reorderStops, hayAutoOptimizar, fijaParadas, estadoAutoDeRutas, marcaAutoDeRuta, partirCarga, reentregaComoCarga, reparteCargas, editarCargas, juntarCargas, juntarOrdenes, activarRelevo, iniciarDevolucion, deshacerRelevo, pasosDelRelevo, deleteDelivery, setStage, planDeRestaurarOrden, restaurarOrden, cargaParcial, eventsFor, addNote, marcarParada, saveSettings, addUser, setUserIdentity, resetUserPassword, updateUserRole, updateUserName, updateUserTitle, updateUserStore, updateUserVisibleStores, updateUserPermissions, updateUserRecruitingAccess, updateUserTimetrackerAccess, updateUserErpAccess, updateUserPromosAccess, updateUserEstimatorAccess, updateUserSurveysAccess, updateUserLeadsAccess, updateUserCustomersAccess, updateUserWarehouseOpsAccess, updateUserWarehouseOpsRole, updateUserDeliveriesAccess, updateUserModules, deleteUser, availability, addAvailability, removeAvailability, shiftsView, clockIn, clockOut, marcaGpsDelTurno, incidents, addIncident, removeIncident, pushLocation, outbox.length, syncing]);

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
      {authGone && <SessionExpired />}
    </Ctx.Provider>
    </UbicacionesDeChoferesCtx.Provider>
  );
}
