"use client";

import { useCallback, useMemo, useState } from "react";
import { useData } from "@/lib/data-provider";
import { tiendasDelGrupo } from "@/lib/store-group";
import { normalizaLugar, tiendasDeLaOrden } from "@/lib/order-endpoints";
import { filtraLaVistaDeAlmacen, reparteLaColaDeAlmacen, type FiltroDeVista } from "@/lib/almacen";
import { FiltrosDeAlmacen } from "@/components/FiltrosDeAlmacen";
import { orderTypeRule } from "@/lib/required";
import { usePrefs } from "@/lib/prefs";
import { canFulfill, ROLE_DEFAULT_COLUMNS } from "@/lib/constants";
import { idsRecibidasPorAlmacen, pastillaDeEtapa, puedeRecibir, recibirOrden } from "@/lib/recibir";
import { useMarcadoPor } from "@/lib/useMarcadoPor";
import { TextoDeEtapa, tituloDeEtapa } from "@/components/TextoDeEtapa";
import { useConfirm } from "@/lib/confirm";
import { OrdersTable } from "@/components/OrdersTable";
import { TablaEstandar } from "@/components/TablaEstandar";
import { OrderModal } from "@/components/OrderModalLazy";
import { ReprogramarOrden } from "@/components/ReprogramarOrden";
import { useEtapaEnLaFila } from "@/components/EtapaEnLaFila";
import { puedeReprogramar } from "@/lib/reprogramar-orden";
import { printLoadSheets } from "@/lib/slip";
import { ETAPAS_DE_LA_HOJA_DE_CARGA, ETAPAS_DE_LA_RUTA_DEL_DIA, rutaPorChofer, SIN_CHOFER } from "@/lib/ruta-del-dia";
import { choferesEnVivo, marcaEnVivo } from "@/lib/choferes-en-vivo";
import { usePosicionesDeChoferes } from "@/lib/tracksolid/useCamionDelDia";
import { colorDeChofer } from "@/lib/map-legend";
import dynamic from "next/dynamic";
import type { MapPoint } from "@/components/MapView";

// El mapa entra solo cuando la pantalla lo pinta (como en Ajustes): arrastra Leaflet/Google enteros.
const MapView = dynamic(() => import("@/components/MapView").then((m) => m.MapView), {
  ssr: false,
  loading: () => <div style={{ minHeight: 320 }} aria-hidden />,
});
import { fmtWindows, nombreDeLaOrden, orderLabel, seesAllHistory, todayISO, withinRetention } from "@/lib/utils";
import type { Delivery } from "@/lib/types";

const TABS = [
  { key: "approved", label: "Approved (new)", label_es: "Aprobado (nuevo)" },
  { key: "fulfilling", label: "Preparing", label_es: "Preparando" },
  { key: "ready", label: "Ready", label_es: "Listo" },
  { key: "picked_up", label: "Out for delivery", label_es: "En reparto" },
  { key: "delivered", label: "Delivered", label_es: "Entregado" },
  { key: "all", label: "All", label_es: "Todas" },
] as const;

export default function WarehousePage() {
  const { me, users, deliveries, settings, ready, realRole, events, setStage, notify, updateDelivery, addNote, reprogramarOrden } = useData();
  const { lang, t } = usePrefs();
  // D-903: el teléfono del chofer o el rastreador del camión que lleva hoy, lo mejor de los dos (`posicionesDeChoferes`).
  const { posiciones: posicionesAhora } = usePosicionesDeChoferes(!!me);
  const confirmAction = useConfirm();
  // Las entregadas que recibió almacén (D-409), para la pastilla de la Ruta del día.
  const recibidas = useMemo(() => idsRecibidasPorAlmacen(events), [events]);
  const marcadoPor = useMarcadoPor();
  const [recibiendo, setRecibiendo] = useState<string | null>(null);
  /** «Recibir» desde la fila de Recepción: la misma escritura que la ficha (`recibirOrden`), con pregunta antes. */
  const recibir = async (d: Delivery) => {
    if (!(await confirmAction(t(`Mark #${orderLabel(d)} as received at your store?`, `¿Marcar #${orderLabel(d)} como recibida en su tienda?`), { confirmLabel: t("Receive", "Recibir") }))) return;
    setRecibiendo(d.id);
    const ok = await recibirOrden(setStage, d.id);
    setRecibiendo(null);
    if (ok) notify(t("Received", "Recibida"));
  };
  const [open, setOpen] = useState<Delivery | null>(null);
  /** «📅 Reprogramar» en la fila (D-534): el MISMO cuadro del Gestor (D-500), la fecha siguiente y una nota obligatoria,
   *  donde `puedeReprogramar` dice que sí (almacén en aprobada/preparando/lista; el admin, como en el Gestor). */
  const reprogramar = (d: Delivery) => puedeReprogramar(me?.role, d.stage)
    ? <ReprogramarOrden pedido={d} rol={me?.role} lang={lang} t={t} reprogramarOrden={reprogramarOrden} notify={notify} compacto />
    : null;
  /**
   * La burbuja de «Etapa» es el selector de etapa (D-573; antes, D-551 ponía una columna aparte al lado).
   * El dueño, 2026-10-16: «Remove next step column and have the stage column do that dropdown function. Dropdown should
   * give all stage options not just the next one. Whatever stage they choose, if stages required an input it must still
   * ask (like the # of pallets and delivery fee). Also want to keep the colored bubble design». En la Cola y en
   * Recepción: la misma burbuja de color, con un <select> encima donde esta persona puede mover esa orden
   * (`saltosEnLaFila`, medido contra el guard), y los MISMOS diálogos de la ficha cuando el salto confirma algo.
   */
  const etapaEnLaFila = useEtapaEnLaFila();
  // Warehouse starts on the Approved (new) queue — the orders waiting to be
  // prepared — and narrows/expands from there.
  //
  // **Cada vista guarda su búsqueda y su pestaña** (D-390): la Cola y Recepción tienen la misma
  // barra y las mismas pastillas —el mismo componente—, pero buscar una factura en una no deja la
  // otra filtrada al volver. Recepción arranca en «Todas» y no en «Aprobado»: es lo que enseñaba
  // antes de tener pastillas, y lo que entra de otra tienda suele venir ya preparado o en camino, así
  // que arrancar en «Aprobado» la dejaría casi vacía a primera vista.
  const [filtroCola, setFiltroCola] = useState<FiltroDeVista>({ q: "", tab: "approved" });
  const [filtroRecepcion, setFiltroRecepcion] = useState<FiltroDeVista>({ q: "", tab: "all" });
  // Admin can browse any store; a warehouse worker is locked to their own
  // (PU = pickup store). Falls back to "every store" only if unassigned.
  const [storeFilter, setStoreFilter] = useState<string>("");
  const [fechaElegida, setFechaElegida] = useState<string>(todayISO());
  // Tres vistas de lo mismo: la cola por etapa, que es como se trabaja; **Recepción**, con lo que
  // llega de otra tienda; y la ruta del día por chofer (D-287), que es lo que pidió almacén para
  // saber a quién le carga y en qué orden va.
  const [vista, setVista] = useState<"cola" | "recepcion" | "ruta">("cola");
  // A real warehouse worker is locked to their own store. An ADMIN previewing
  // the warehouse role is NOT locked — they get the store picker (defaulting to
  // all stores) so they can try each store and see every order.
  const lockedToOwnStore = me?.role === "warehouse" && realRole !== "admin";
  const effectiveStore = lockedToOwnStore ? (me?.store ?? "") : storeFilter;

  /**
   * El día de las hojas de carga y de la Ruta del día.
   *
   * **Almacén ya no tiene calendario**: el dueño, *«warehouse, el botón de cambiar date no lo
   * ocupa»*, y preguntado eligió quitárselo. Para él la fecha es HOY y no hay control que la
   * mueva.
   *
   * Se calcula en cada pintado en vez de guardarse en el estado: una pestaña que se queda abierta
   * toda la noche amanecería enseñando la ruta de ayer, y eso es peor que no tener calendario,
   * porque no se nota. `todayISO()` cuesta un `Intl.format`.
   *
   * **Quien NO está fijado a su tienda lo conserva**, y eso es a propósito: esta pantalla la ve
   * también un admin (`canFulfill` = admin y almacén, más a quien se le haya marcado `fulfill` a
   * mano), y quitarle el calendario a él no lo pidió nadie. Es la misma frontera que ya decide
   * quién puede elegir tienda.
   */
  const loadDate = lockedToOwnStore ? todayISO() : fechaElegida;

  // An order is "at" a warehouse store if it's sold from there OR physically
  // picked up there — so a warehouse worker also sees pickup orders staged at
  // their store even when the order was sold from another branch (e.g. an
  // Intertienda picked up from their warehouse).
  // Las tiendas cuya cola se prepara aquí. Quien está fijado a la suya ve también las que trabajan
  // con ella (D-293); el admin que elige una tienda a mano ve ESA y nada más, porque eligió una.
  const tiendasDeLaCola = useMemo(
    () => (lockedToOwnStore ? tiendasDelGrupo(me?.store, settings.stores) : effectiveStore ? [effectiveStore] : []),
    [lockedToOwnStore, me?.store, effectiveStore, settings.stores],
  );
  const colaNormalizada = useMemo(() => tiendasDeLaCola.map(normalizaLugar), [tiendasDeLaCola]);
  const direccionesDeLaCola = useMemo(
    () => tiendasDeLaCola
      .map((n) => settings.stores.find((s) => s.name === n)?.address?.trim() || "")
      .filter(Boolean),
    [tiendasDeLaCola, settings.stores],
  );
  const atStore = useMemo(
    () => (d: Delivery) => {
      // Las tiendas de la orden salen de una función compartida (D-309): en un movimiento
      // tienda-a-tienda son la que vende, la que envía y la que recibe, y esta cola y el tablero de
      // Órdenes tienen que contestar lo mismo. Antes estaban escritas aquí a mano y se dejaban fuera
      // el destino.
      const suyas = tiendasDeLaOrden(d, orderTypeRule(d.order_type, settings.order_type_rules)).map(normalizaLugar);
      if (colaNormalizada.some((c) => suyas.includes(c))) return true;
      if (direccionesDeLaCola.includes((d.pickup_address || "").trim())) return true;
      return false;
    },
    [colaNormalizada, direccionesDeLaCola, settings.order_type_rules],
  );

  // Lo de sus tiendas, SIN buscar y SIN ventana de fechas: eso lo aplica cada vista por su cuenta
  // (D-390), con su propio texto de búsqueda. Antes la búsqueda se aplicaba aquí, antes del
  // reparto, y por eso una sola barra filtraba la Cola y Recepción a la vez.
  const scoped = useMemo(
    () => (tiendasDeLaCola.length > 0 ? deliveries.filter((d) => atStore(d)) : deliveries),
    [deliveries, tiendasDeLaCola, atStore],
  );

  // Near-term work only: ayer en adelante, más lo atrasado y abierto. Older history is reachable by
  // the invoice search, que se salta esta ventana dentro de `filtraLaVistaDeAlmacen`.
  // Quien ve todo el historial (admin y logística, D-239) no se filtra, y se mira el rol REAL: un
  // admin previsualizando almacén sigue viendo todo.
  const veTodoElHistorial = seesAllHistory(realRole, me?.permissions);
  const dentroDeLaVentana = useCallback((d: Delivery) => veTodoElHistorial || withinRetention(d, undefined, false), [veTodoElHistorial]);   // D-458: sin las expiradas

  // El día elegido, en las tiendas que toquen. **Dos listas y no una** (D-380): qué etapas lleva
  // cada una lo decide `lib/ruta-del-dia`, con el porqué escrito allí. En corto: la hoja de carga
  // es lo que queda por cargar, y la ruta del día es el día entero — antes compartían lista y una
  // entregada se caía de la pantalla en el momento de entregarla.
  const delDia = useCallback((etapas: readonly string[]) => deliveries.filter((d) =>
    d.delivery_date === loadDate && etapas.includes(d.stage) && (!effectiveStore || atStore(d))),
    [deliveries, loadDate, effectiveStore, atStore]);

  const cargasDelDia = useMemo(() => delDia(ETAPAS_DE_LA_HOJA_DE_CARGA), [delDia]);
  const paradasDelDia = useMemo(() => delDia(ETAPAS_DE_LA_RUTA_DEL_DIA), [delDia]);

  const ruta = useMemo(() => rutaPorChofer(paradasDelDia), [paradasDelDia]);

  // Las paradas del día en el mapa: las que tienen punto. Una dirección sin geocodificar no se
  // inventa aquí — eso es de la ficha del pedido.
  const puntos = useMemo<MapPoint[]>(() => paradasDelDia.flatMap((d) => (
    d.delivery_lat == null || d.delivery_lng == null ? [] : [{
      id: d.id,
      lat: d.delivery_lat,
      lng: d.delivery_lng,
      color: colorDeChofer(settings.driver_colors, d.assigned_driver),
      label: `#${orderLabel(d)} · ${d.account || d.delivery_name || ""}`,
      badge: d.route_seq != null ? String(d.route_seq) : undefined,
    }]
  )), [paradasDelDia, settings.driver_colors]);

  // Por dónde va cada camión (D-289). Llega desde la 121: hasta ella, la política de
  // `driver_locations` no dejaba leer a almacén y esta lista salía siempre vacía —sin error y sin
  // aviso—, que es justo lo que el dueño no podía ver. Misma regla de «en vivo» que el mapa de
  // despacho y el gestor de rutas.
  const enVivo = useMemo(() => {
    const nombrePorId = new Map(users.map((u) => [u.id, u.full_name]));
    const color = (n: string) => colorDeChofer(settings.driver_colors, n);
    return choferesEnVivo(posicionesAhora, nombrePorId, color).map((c) => marcaEnVivo(c, t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posicionesAhora, users, settings.driver_colors]);

  // El reparto en dos listas: lo que sale de sus tiendas y lo que ENTRA (D-374). El dueño: *«for
  // warehouse a new view where the loads intertienda going to his store will be visible; these
  // orders will be extracted from his list and passed to that one»* — «extracted» es literal, así
  // que lo de Recepción sale de la cola en vez de salir en las dos.
  //
  // Se hace aquí, sobre `scoped`, y no en la consulta: lo que puede LEER ya lo decidió la base
  // (131); esto solo decide en qué lista sale. Y se calcula de una vez para que el contador de la
  // pestaña y la tabla no puedan decir cosas distintas.
  const reparto = useMemo(
    () => reparteLaColaDeAlmacen(scoped, (d) => orderTypeRule(d.order_type, settings.order_type_rules), colaNormalizada),
    [scoped, colaNormalizada, settings.order_type_rules],
  );

  // Cada lista con SU búsqueda y SU pestaña, por la misma función (D-390). La de Recepción mira
  // solo `reparto.recepcion`: buscar ahí una orden que está en la Cola no la encuentra, y al revés.
  const cola = useMemo(
    () => filtraLaVistaDeAlmacen(reparto.cola, filtroCola, dentroDeLaVentana),
    [reparto, filtroCola, dentroDeLaVentana],
  );
  const recepcion = useMemo(
    () => filtraLaVistaDeAlmacen(reparto.recepcion, filtroRecepcion, dentroDeLaVentana),
    [reparto, filtroRecepcion, dentroDeLaVentana],
  );

  // El aviso de las Intertiendas sin destino cuenta las que la Cola enseña con SU búsqueda y SU
  // ventana, en cualquier pestaña: lo mismo que contaba cuando el reparto se hacía sobre la lista
  // ya buscada.
  const sinDestino = useMemo(() => {
    const enLaCola = new Set(cola.visibles);
    return reparto.sinDestino.filter((d) => enLaCola.has(d));
  }, [reparto, cola]);

  if (!me) return null;
  if (!canFulfill(me)) return <div className="empty">{t("You don’t have access to the warehouse queue.", "No tienes acceso a la cola del almacén.")}</div>;

  return (
    // `entregas-almacen`: solo de pantalla (vista previa de diseño). Pone la cabecera y Cola/Recepción/Ruta en una fila.
    <div className="entregas-almacen">
      <div className="page-head">
        <h2>{t("Warehouse", "Almacén")} <span className="count-tag">{vista === "recepcion" ? recepcion.filas.length : cola.filas.length}</span></h2>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {!lockedToOwnStore && (
            <label style={{ margin: 0, textTransform: "none", letterSpacing: 0, display: "flex", alignItems: "center", gap: 8 }}>
              {t("Store", "Tienda")}
              <select value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)} style={{ width: "auto" }}>
                <option value="">{t("All stores", "Todas las tiendas")}</option>
                {settings.stores.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
            </label>
          )}
          {/* Print the day's load sheets (one page per driver) for the scoped store.
              El calendario solo lo ve quien no está fijado a su tienda; para almacén es hoy. */}
          {!lockedToOwnStore && (
            <label style={{ margin: 0, textTransform: "none", letterSpacing: 0, display: "flex", alignItems: "center", gap: 6 }}>
              📅 <input type="date" value={loadDate} onChange={(e) => setFechaElegida(e.target.value)} style={{ width: "auto", padding: "5px 7px" }} />
            </label>
          )}
          <button
            className="btn btn-ghost"
            title={lockedToOwnStore
              ? t("Print one load sheet per driver for today", "Imprimir una hoja de carga por chofer para hoy")
              : t("Print one load sheet per driver for the chosen day", "Imprimir una hoja de carga por chofer para el día elegido")}
            onClick={() => printLoadSheets(cargasDelDia, settings, lang, loadDate)}
          >
            🖨 {t("Load sheets", "Hojas de carga")}
          </button>
        </div>
      </div>

      {lockedToOwnStore && !me.store && (
        <div className="hint" style={{ marginBottom: 10 }}>
          {t("You're not assigned to a store yet — ask an admin to set one in Users. Showing every store for now.", "Aún no tiene una tienda asignada — pida a un administrador que le asigne una en Usuarios. Mostrando todas las tiendas por ahora.")}
        </div>
      )}

      <div className="filters filters-oneline">
        <div className="viewtoggle">
          <button className={"vt " + (vista === "cola" ? "on" : "")} onClick={() => setVista("cola")}>☰ {t("Queue", "Cola")}</button>
          {/* El contador va en la pestaña a propósito: lo que llega de otra tienda no se ve en la
              cola, así que sin número no habría forma de enterarse de que hay algo esperando. */}
          <button className={"vt " + (vista === "recepcion" ? "on" : "")} onClick={() => setVista("recepcion")}>
            📥 {t("Receiving", "Recepción")} <span className="cnt">{recepcion.visibles.length}</span>
          </button>
          <button className={"vt " + (vista === "ruta" ? "on" : "")} onClick={() => setVista("ruta")}>🧭 {t("Day's route", "Ruta del día")}</button>
        </div>
      </div>

      {/* La misma barra y las mismas pastillas en las dos vistas (D-390), cada una con su estado.
          El `key` hace que al cambiar de vista React monte otra barra en vez de reutilizar la
          misma caja de texto con el valor de la otra. En Recepción sin tienda elegida no sale:
          ahí no hay lista que filtrar, solo el aviso de que elija una. */}
      {vista === "cola" && (
        <FiltrosDeAlmacen key="cola" pestanas={TABS} filtro={filtroCola} onCambio={setFiltroCola} vista={cola} />
      )}
      {vista === "recepcion" && colaNormalizada.length > 0 && (
        <FiltrosDeAlmacen key="recepcion" pestanas={TABS} filtro={filtroRecepcion} onCambio={setFiltroRecepcion} vista={recepcion} />
      )}

      {!ready ? (
        <div className="empty">{t("Loading…", "Cargando…")}</div>
      ) : vista === "cola" ? (
        <div style={{ display: "grid", gap: 10 }}>
          {/* El aviso va DONDE ESTAN esas ordenes, que es aqui.
              Estaba en Recepcion, y ahi decia una cosa cierta en el sitio equivocado: quien abre
              Recepcion no las tiene delante, y quien trabaja la Cola —que si las tiene— no se
              enteraba de que esas dos no estan clasificadas. Un aviso que no ve quien puede actuar
              no es un aviso, es una nota al pie. */}
          {sinDestino.length > 0 && (
            <div className="hint" style={{ margin: 0 }}>
              ⚠️ {sinDestino.length} {t(
                "store-to-store order(s) in this queue have no destination, so they can't be sorted into Receiving — check them.",
                "orden(es) de tienda a tienda de esta cola no tienen destino, así que no se pueden mandar a Recepción — revíselas.",
              )}
            </div>
          )}
          <OrdersTable rows={cola.filas} resizeKey="warehouse" onOpen={setOpen} visible={ROLE_DEFAULT_COLUMNS.warehouse} empty={t("Nothing in this queue.", "Nada en esta cola.")}
            accionDeFila={reprogramar} celdaDeEtapa={etapaEnLaFila.celda} />
        </div>
      ) : vista === "recepcion" ? (
        /* Recepción: las Intertiendas cuyo DESTINO es una de sus tiendas y que no salen de ellas.
           El destino se lee de `delivery_name` y no de la cuenta, aunque el dueño lo dijera por la
           cuenta: la cuenta es una copia que se puede teclear encima, y el 2026-09-23 se midió que
           de 123 Intertiendas coincidía en 51. El porqué entero, en `src/lib/almacen.ts`. */
        <div style={{ display: "grid", gap: 10 }}>
          {colaNormalizada.length === 0 ? (
            <div className="empty">
              {t("Pick a store above to see what's coming into it.", "Elija una tienda arriba para ver lo que llega a ella.")}
            </div>
          ) : (
            <OrdersTable
              rows={recepcion.filas}
              resizeKey="warehouse-recepcion"
              onOpen={setOpen}
              visible={ROLE_DEFAULT_COLUMNS.warehouse}
              empty={t("Nothing coming in from another store.", "No llega nada de otra tienda.")}
              celdaDeEtapa={etapaEnLaFila.celda}
              // «Recibir» en la propia fila (D-409), solo donde `puedeRecibir` dice que sí: almacén, en
              // `picked_up`, y la orden va a su tienda. Recepción ya es esa lista, pero la regla se pregunta
              // igual: un admin eligiendo tienda aquí no recibe, y una lista y un permiso no son lo mismo.
              accionDeFila={(d) => {
                const recibe = puedeRecibir(me, d, orderTypeRule(d.order_type, settings.order_type_rules), settings.stores);
                const repro = reprogramar(d);
                if (!recibe && !repro) return null;
                return (
                  <>
                    {recibe && <button className="btn btn-green btn-sm" disabled={recibiendo === d.id} onClick={() => void recibir(d)}>📥 {t("Receive", "Recibir")}</button>}
                    {repro}
                  </>
                );
              }}
            />
          )}
        </div>
      ) : (
        /* La ruta del día, de SOLO LECTURA (D-287). Sale de las órdenes que almacén ya puede
           leer: chofer asignado, secuencia de ruta, ventana y dirección. Lo que NO está aquí es
           dónde va el camión ahora mismo: esas posiciones (la tabla driver_locations) solo las
           leen admin, logística y gerencia, y abrirlas es otra decisión. Se puede abrir una orden
           desde aquí, que es el mismo modal de siempre y con los mismos permisos. */
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "minmax(0, 1fr)" }}>
          {ruta.length === 0 && <div className="empty">{t("Nothing on this day's route.", "Nada en la ruta de este día.")}</div>}
          {puntos.length > 0 && (
            <div>
              {/* El mapa es para MIRAR: no se asigna ni se reordena desde aquí, que es del gestor
                  de rutas. Se pinta cada parada con el color de su chofer y, encima, dónde está
                  cada camión ahora. */}
              <MapView points={puntos} liveDrivers={enVivo} height={320} />
              <div className="hint" style={{ marginTop: 4 }}>
                {enVivo.length > 0
                  ? t(`${enVivo.length} truck(s) reporting now`, `${enVivo.length} camión(es) reportando ahora`)
                  : t("No truck is reporting its position right now.", "Ningún camión está reportando su posición ahora mismo.")}
              </div>
            </div>
          )}
          {ruta.map((g) => (
            <div key={g.chofer || "sin-chofer"} className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
                <b>🚚 {g.chofer === SIN_CHOFER ? t("Unassigned", "Sin asignar") : g.chofer}</b>
                <span className="hint" style={{ margin: 0 }}>
                  {g.paradas.length} {t("stops", "paradas")} · {g.pallets} {t("pallets", "pallets")}
                </span>
              </div>
              {/* Estándar de tablas (`TablaEstandar`): ▾ ⚙ mover y anchos. «#» es el número de parada en la ruta
                  (no cambia al ordenar). La etapa lleva su pastilla (D-380) y «📅 Reprogramar» (D-534) no abre la ficha. */}
              {/* Se desliza dentro de su tarjeta en el teléfono (si no, la página entera se mueve de lado). */}
              <div style={{ marginTop: 8, minWidth: 0, maxWidth: "100%", overflowX: "auto" }}>
                <TablaEstandar id="almacen-paradas" sinCaja data-tabla="almacen-paradas" filas={g.paradas} claveDe={(d) => d.id}
                  onFila={(d) => setOpen(d)}
                  columnas={[
                    { key: "parada", en: "#", es: "#", ancho: 50, numerico: true, valor: (d) => g.paradas.indexOf(d) + 1 },
                    // Factura, si no PO, y el ID solo como último recurso (`nombreDeLaOrden`): almacén busca por factura.
                    { key: "orden", en: "Invoice / PO", es: "Factura / PO", ancho: 130, fija: true, valor: (d) => nombreDeLaOrden(d), celda: (d) => <b>{nombreDeLaOrden(d)}</b> },
                    { key: "cuenta", en: "Account", es: "Cuenta", ancho: 180, valor: (d) => d.account || d.delivery_name || null },
                    { key: "direccion", en: "Address", es: "Dirección", ancho: 240, valor: (d) => d.delivery_address || null },
                    { key: "ventana", en: "Window", es: "Ventana", ancho: 130, valor: (d) => fmtWindows(d.delivery_windows) || null },
                    { key: "pallets", en: "Pallets", es: "Pallets", ancho: 90, numerico: true, valor: (d) => d.actual_pallets ?? d.est_pallets ?? null },
                    {
                      key: "etapa", en: "Stage", es: "Etapa", ancho: 170, clase: "td-pastillas",
                      // La pastilla, con el color de la etapa y las clases de Órdenes (D-380). «Received» si la recibió
                      // almacén (D-409); si no, su etapa. Sin ella, una parada terminada se leería igual que una en espera.
                      valor: (d) => pastillaDeEtapa(d, recibidas, lang, me).texto,
                      celda: (d) => { const p = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor(d)); return <span className="sema" title={tituloDeEtapa(p)} style={{ background: p.color, color: "#fff" }}><TextoDeEtapa p={p} /></span>; },
                    },
                  ]}
                  acciones={(d) => reprogramar(d)} anchoDeAcciones={130} />
              </div>
            </div>
          ))}
        </div>
      )}

      {open && <OrderModal me={me} existing={open} startEditing={false} onClose={() => setOpen(null)} />}
      {/* El diálogo del salto elegido en una burbuja de etapa (tarifa, pallets, motivo…), fuera de la tabla. */}
      {etapaEnLaFila.dialogo}
    </div>
  );
}
