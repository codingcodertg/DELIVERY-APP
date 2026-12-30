// ---- Roles ----------------------------------------------------------------
export type UserRole = "admin" | "manager" | "sales" | "warehouse" | "driver" | "logistics" | "accounting";

export interface Profile {
  id: string;
  full_name: string;
  /** Login name for people with no email address. They sign in as
   * `<username>@users.rdztilegroup.net` (see lib/username), which is derived,
   * never looked up. Null for anyone who signs in with a real email. */
  username?: string | null;
  role: UserRole;
  /** Extra capabilities granted to this specific person by an admin, on top of
   * whatever their role already allows (see Capability in lib/constants). */
  permissions?: string[] | null;
  // Store a warehouse worker / driver belongs to. Scopes what they see
  // (they only handle orders picked up from their store). null for others.
  store?: string | null;
  /**
   * Las tiendas cuyas órdenes ve esta persona (D-315, migración 131). Vacío o null = todas, que es
   * como queda todo el mundo al aplicarla.
   *
   * **No es lo mismo que `store`**, y a propósito: `store` es *su* tienda (la que amarra al almacén y
   * ancla al chofer); esto es qué puede ver. Quien decide de verdad es la política RLS de
   * `deliveries`, no el navegador: aquí llega para poder pintarlo en el diálogo de usuario.
   */
  visible_stores?: string[] | null;
  avatar_url?: string | null;
  /** Role INSIDE the recruiting module (admin|manager|recruiter). Independent
   * of `role` above — a deliveries `sales` user can also be a recruiting
   * `admin`. Null = no role there. See D-050. */
  recruiting_role?: string | null;
  /** Which modules besides deliveries itself this identity may enter. Today
   * "recruiting" and/or "timetracker", or empty. Empty/null = deliveries
   * only. See D-050. */
  module_access?: string[] | null;
  /** Role INSIDE the timetracker module (admin|employee). Independent of
   * `role` above, same shape as recruiting_role. Null = no role there.
   * See D-064. */
  timetracker_role?: string | null;
  /** Role INSIDE the ERP module (staff|manager|admin). Independent of `role`.
   * Gates ERP cost/margin visibility (#29) and catalog authority. Null = no ERP
   * tier. Its own column so an office manager of Deliveries doesn't inherit ERP
   * cost by accident (was keyed on `role` until D-181). See D-181. */
  erp_role?: string | null;
  /** Nivel INSIDE Warehouse Ops (admin|store_admin|full|scrap_only), migración 265. Null = manda el rol del hub
   * (`warehouse` solo merma; los demás, todos los reportes). Ver `src/lib/almacen-ops/nivel.ts`. */
  warehouse_ops_role?: string | null;
  /** Título escrito a mano para ESTA persona, que sustituye a la etiqueta del
   * rol en su pastilla (D-252). Null o vacío = la pastilla es la del rol, como
   * siempre. No se traduce: sale igual en los dos idiomas. Solo un admin lo
   * escribe, y lo hace cumplir la base (guard_profile_privileged_columns, 104):
   * un título libre editable por su dueño sería una forma de hacerse pasar por
   * otra cosa. */
  title?: string | null;
  /** Color de esa pastilla, como token de la paleta (`--purple`). Solo los siete
   * de TITLE_COLORS; la base rechaza el resto. Solo cuenta si hay título. */
  title_color?: string | null;
  /** Fecha de baja (205, la copia del expediente de RR. HH.). Nula = activo. D-707: `soloActivos` en los selectores. */
  left_at?: string | null;
  /** employee | manager | owner inside clock-in (071). Null = no access. */
}

// ---- Workflow stages ------------------------------------------------------
// draft → pending → approved → fulfilling → ready → delivered
// off-ramps: rejected (manager), canceled
// pending_material (392): la factura de una Customer Sales Order espera sus SO (Intertiendas) y pasa sola a approved.
export type Stage =
  | "draft"
  | "pending_material"
  | "pending"
  | "approved"
  | "rejected"
  | "fulfilling"
  | "ready"
  | "picked_up"
  | "delivered"
  | "canceled";

// ---- Role-targeted notes --------------------------------------------------
/** Who a note is primarily meant for. Everyone still sees every note; the tag
 * just says whose attention it wants. "everyone" is a general note. */
export type NoteRole = "everyone" | "sales" | "warehouse" | "logistics" | "driver";

/** A short heads-up left on an order and tagged with the role it's for — e.g.
 * "Warehouse: double-wrap this one". Added on demand so an order with no notes
 * shows nothing, keeping the form uncluttered. */
export interface RoleNote {
  id: string;
  role: NoteRole;
  text: string;
  by: string | null;        // author user id
  by_name: string | null;   // author display name (denormalized for display)
  at: string;               // ISO timestamp
}


// ---- Delivery order -------------------------------------------------------
/** Estado de la auto-optimización de UNA ruta y día (migración 348, tabla `route_auto_state`). */
export interface EstadoAutoDeRuta {
  estado: "pendiente" | "hecha" | "fallo";
  /** Huella de la ruta al optimizar: si cambia, la ruta cambió desde entonces. */
  huella: string | null;
  intentos: number;
  nota: string | null;
}

export interface Delivery {
  id: string;
  /** Internal sequential number — kept for the DB sequence, sorting, and
   * split-load links. Not shown in the UI; order_code is the human-facing id. */
  order_no: number;
  /** Human-facing order id, e.g. "FA100" (year letter · week letter · counter).
   * Assigned at creation from the created date. See lib/order-code.ts. */
  order_code: string | null;
  /** Split-load letter. When a driver can only load part of an order, it
   * splits: the loaded part becomes e.g. #1001a and the remainder is a new
   * linked order #1001b (same order_no, next letter). Null = never split. */
  order_suffix: string | null;
  /** Paso de una TRANSFERENCIA POR RELEVO (D-898, migración 256): 1 = paso a (tienda de origen → tienda de relevo),
   * 2 = paso b (tienda de relevo → destino final)… `null`/ausente = no es un relevo (una orden normal o una carga partida).
   * Los pasos son cargas hermanas (misma `order_no`, letra en `order_suffix`) y se nombran «Tr-1111-a». Solo lo escriben
   * las funciones `activar_relevo` / `deshacer_relevo`. Opcional: una base sin la 256 no la trae. */
  /** Borrador del formulario nuevo (377, SIN aplicar): una orden de venta (SO1, SO2…) de una Customer Sales Order apunta
   * a su factura (la entrega al cliente). La factura no se agenda hasta que todas sus SO estén entregadas. */
  sales_order_of?: string | null;
  /** El número de pestaña de esa SO (1 = SO1…). */
  sales_order_tab?: number | null;
  /** Fecha tentativa de una Customer Sales Order (392, SOP 2026-12-10): solo informa al cliente/oficina; NO programa, no
   *  cuenta para cupo ni rutas. Se enseña en la ficha y como sugerencia al agendar cuando llega el material. */
  tentative_date?: string | null;
  /** 474: el cliente la RECOGE en la tienda («Sales Order for Customer Pickup»). Se lee con `recogeElCliente`. Opcional: una base
   *  sin la 474 no la trae, y entonces el tipo no se ofrece. */
  customer_pickup?: boolean;
  relay_step?: number | null;

  stage: Stage;
  rejected_reason: string | null;
  /** Por qué se anuló, como **clave estable** de `settings.cancel_reasons` — nunca la etiqueta
   * traducida, que es lo que se guardaba antes de la 122 (y por eso en los eventos viejos hay motivos
   * en dos idiomas). La pantalla traduce la clave; una clave que el admin haya borrado de la lista se
   * enseña tal cual. */
  canceled_reason: string | null;
  /** El texto libre que acompaña al motivo, obligatorio cuando la clave es `other`. */
  canceled_reason_note: string | null;
  /** Quién anuló y cuándo. **Los estampa la base** (guard de la 122), no el cliente. */
  canceled_by: string | null;
  canceled_at: string | null;
  /** True for orders created in Teaching (training) mode — kept in the same
   * table but shown only while teaching mode is on. */
  is_training: boolean;

  // Re-delivery tracking: when an order has to be delivered again (warehouse
  // error, damage, etc.) it's re-recorded as a NEW order linked to the original,
  // with a reason — so repeats are measurable for the end-of-week review.
  redelivery_of: string | null;       // original delivery id, or null
  redelivery_reason: string | null;

  // Data columns (from the spec)
  order_type: string | null;
  store: string | null;
  po2: string | null;
  so_num: string | null;
  invoice_num: string | null;
  /**
   * Las facturas **añadidas después** de crear la orden (D-339, migración 138): el cliente pidió
   * más material y va en el mismo envío. `invoice_num` sigue siendo «la» factura y no cambia de
   * significado — la leen trece sitios—; esta lista va aparte y solo crece.
   *
   * En la base es `not null default '{}'`, así que nunca llega nula desde Postgres. Se tipa
   * tolerante igualmente porque el proveedor local de demostración y las filas cacheadas de antes
   * de la migración sí pueden no traerla, y `facturasDeLaOrden` es quien lo resuelve en un sitio.
   */
  invoices_extra?: string[] | null;
  /** Internal reference for store-to-store moves (Transfer): an estimate #
   * instead of a customer invoice / PO / SO. */
  estimate_num: string | null;
  input_date: string | null;
  input_time: string | null;
  delivery_date: string | null;
  pickup_name: string | null;
  pickup_address: string | null;
  pickup_duration: string | null;
  // What the salesperson is charging the customer for this delivery (USD).
  delivery_fee: number | null;
  /** El vendedor eligió el precio CON DESCUENTO de la tabla (casilla «Discounted delivery fee», migración 374, dueño
   *  2026-12-03). Opcional: las filas leídas antes de aplicar la 374 no lo traen; ausente = precio de lista. */
  fee_discounted?: boolean;
  est_pallets: number | null;        // estimated by sales
  actual_pallets: number | null;      // revised/confirmed by warehouse
  assigned_driver: string | null;
  /** This order's stop position (0-based) in its driver's route for the day,
   * set by the Logistics Manager's route optimizer. null = not sequenced yet
   * (newly assigned, or the driver's route hasn't been optimized/reordered). */
  route_seq: number | null;
  /** HISTÓRICO (D-443): which load/trip of the driver's day this order rode on (null or 1 = the first). Since D-443 a
   * driver's day is ONE list with no trips: nothing writes a trip number any more (saving a route leaves it null), and
   * route_seq is the position in the whole day. Only read to order a route saved with trips that nobody touched since.
   * Dropping the column is a separate step, pending the owner's approval. */
  load_no: number | null;
  /** Where this order's PICKUP goes in its driver's list, on the same scale as route_seq (D-443, migration 154): between
   * the positions of the delivery before and the one after. Optional: absent (not even null) when the database doesn't
   * have the column yet — then the pickup is placed by the rule in `listaDelChofer`. */
  pickup_seq?: number | null;
  /** true = una persona colocó esta parada a mano: la auto-optimización al asignar (migración 348) no la mueve. Lo quita
   * el botón Optimizar, que rehace toda la ruta. Absent cuando la base no tiene la columna todavía. */
  route_fixed?: boolean | null;
  /** Who decided this order's truckload. true = the optimizer grouped it and
   * may regroup it; false = a person put it there on purpose, so optimizing
   * leaves the grouping alone. Without this the two are indistinguishable and
   * the optimizer must either trample deliberate splits or never regroup. */
  load_auto: boolean;
  delivery_duration: string | null;
  /** Named dropoff point (saved site name), paired with delivery_address. */
  delivery_name: string | null;
  delivery_address: string | null;
  /** Set by the driver at delivery when they had to drop off somewhere OTHER
   * than delivery_address (an override, reported in the audit log). Null =
   * delivered at the ordered address. */
  delivered_address?: string | null;
  delivery_windows: string | null;
  account: string | null;
  contact: string | null;
  delivery_phone: string | null;
  delivery_notes: string | null;
  /** Role-targeted notes added on demand (see RoleNote). Optional so existing
   * rows / constructors don't need it; read defensively with `?? []`. */
  role_notes?: RoleNote[] | null;
  /** Set when an order that missed its day is reprogrammed for a later date and
   * flagged to go out FIRST thing the next morning. Drives a badge + bumps the
   * stop to the front of the driver's route. */
  morning_priority?: boolean | null;

  /** Regreso a tienda (migración 311): el despachador le ordena al chofer dejar esta orden, que va en el camión, en su
   * tienda. Mientras no la deje, `return_to_store_at` es cuándo se pidió y `return_to_store_by` quién. Ambas nulas =
   * no hay solicitud. Opcionales: una base sin la 311 no las trae, y entonces no hay solicitud. */
  return_to_store_at?: string | null;
  return_to_store_by?: string | null;
  /** 367 — CAMBIO CON REGRESO (otra cosa que lo de arriba): la orden es un cambio; tras entregar, el chofer recoge el material
   * del cliente y lo deja en `return_store` (o la tienda de recogida). Opcionales: una base sin la 367 no las trae. */
  has_return?: boolean | null;
  return_pallets?: number | null;
  return_store?: string | null;
  return_note?: string | null;
  return_dropped_at?: string | null;
  return_dropped_by?: string | null;
  /** 371 — la tienda donde se dejó DE VERDAD lo devuelto (null = la planeada). Opcional: una base sin la 371 no la trae. */
  return_dropped_store?: string | null;
  /** 371 — en el Transfer de seguimiento: la orden con regreso de la que viene. */
  return_of?: string | null;
  /** 440 — DEVOLUCIÓN de una orden entregada (otra cosa que las dos de arriba): esta orden recoge donde se entregó la original y
   * la deja en una tienda. `devolucion_num` es la marca (1, 2…); las escribe solo `iniciar_devolucion`. Opcionales: una base
   * sin la 440 no las trae, y entonces la opción no sale. */
  devolucion_de?: string | null;
  devolucion_num?: number | null;
  /** La factura con la que se nombraba la original («DE-170059»): el chofer puede no ver la original. */
  devolucion_factura?: string | null;
  devolucion_motivo?: string | null;
  devolucion_nota?: string | null;
  /** 340: la hora con la que se ORDENA una entrega ya hecha que el admin acomodó a mano (la real no cambia). */
  done_sort_at?: string | null;

  // Auto-computed route (pickup → delivery) from the routing service.
  route_miles: number | null;
  route_duration: string | null;   // e.g. "1 h 12 min"
  route_provider: string | null;   // Google Maps / Mapbox / OpenStreetMap
  route_traffic: boolean | null;   // true when the ETA includes live traffic

  // Proof of delivery (captured by the driver at the doorstep).
  pod_received_by: string | null;   // who signed for it
  pod_signature: string | null;     // signature image as a data: URL
  pod_delivered_at: string | null;  // when it was actually handed over
  /** Photos of the material taken by the driver (data: URLs), e.g. the load on
   * the truck or the goods dropped at the door.
   *
   * OJO (D-562, 177): las filas de la LISTA (`useData().deliveries`) NO traen `photos` ni `photo_meta` —pesan MB—.
   * Para contarlas, `conteoDeFotos(d)`; para verlas, `useFotosDeLaOrden` (lib/fotos-de-la-orden.ts). */
  photos: string[] | null;
  /** Cuántas fotos hay en `photos`. Lo calcula la base (disparador de la 177); el cliente nunca lo escribe. Ausente en
   * filas que no vienen de la base (demo) y si la 177 no está aplicada. */
  photo_count?: number | null;

  // When the driver set off toward the pickup (drive-to-pickup leg). Used as
  // the start of "active" time for the idle-time KPI when present.
  departed_at: string | null;
  // When the driver reached the delivery stop — splits transit into driving
  // (pickup → arrived) and dwell/service at the stop (arrived → delivered).
  arrived_at: string | null;
  // GPS stamps — where the driver actually was at each milestone. Captured from
  // the device at the moment of the action (no continuous tracking).
  pickup_lat: number | null;
  pickup_lng: number | null;
  pickup_gps_at: string | null;
  pod_lat: number | null;
  pod_lng: number | null;
  pod_accuracy: number | null;      // metres of uncertainty reported by the device

  // Planned delivery location, for the dispatch map + driver navigation.
  // Auto-geocoded from delivery_address and cached here the first time the
  // map needs it — OR set manually (a dropped pin) when there's no real
  // address yet, e.g. a construction site. "manual" pins are never
  // overwritten by re-geocoding.
  delivery_lat: number | null;
  delivery_lng: number | null;
  delivery_pin_source: "geocoded" | "manual" | null;
  /** D-782 (223): el punto de una recogida LIBRE (Otro, Proveedor): la dirección tecleada, geocodificada al guardar.
   *  Opcionales: la lista los pide como columnas opcionales (sin la 223, llegan sin ellos). */
  pickup_point_lat?: number | null;
  pickup_point_lng?: number | null;

  /** Who took each photo, keyed by its URL. Written automatically whenever
   * photos are saved (see data-provider). Absent for anything uploaded before
   * this existed — an unattributed photo, not a wrong one. */
  photo_meta?: Record<string, { by: string; at: string }> | null;

  created_by: string | null;
  /** Set when an office/admin/driver creates the order on behalf of a sales
   * rep (see OrderModal's Sales Rep picker). `created_by` always stays the
   * actual creator; this is who the order is FOR — see lib/utils.ts's
   * orderOwner() for the one place that resolves "whose order is this". */
  assigned_sales_rep: string | null;
  approved_by: string | null;
  approved_at: string | null;
  /** Customer satisfaction on a delivered order: 1–5 stars + an optional note.
   * Recorded from the order form. Feeds the CSAT KPI. */
  csat_rating?: number | null;
  csat_comment?: string | null;
  /** Builder o mostrador (D-316, migración 129). `null` en lo que no va a un cliente, y en lo anterior
   *  a este campo. Opcional en el tipo porque una base sin la 129 no lo trae. */
  customer_type?: CustomerType | null;
  /** Prioridad de la orden (D-412, migración 147): baja, normal, alta o crítica; `normal` por defecto. Opcional en el
   *  tipo porque una base sin la 147 no la trae; se lee siempre con `prioridadDe` (lib/prioridad.ts). */
  priority?: OrderPriority | null;
  /** Arranque numerado del plan (D-722, 208): 1, 2, 3… «Armar las rutas del día» abre una ruta con estas, en este orden.
   *  Opcional en el tipo porque una base sin la 208 no lo trae; la lista lo pide como columna opcional. */
  plan_rank?: number | null;
  /** D-874 (245): la fila de Clientes de esta orden. La pone la base (disparador) por la cuenta y la tienda; el cliente
   *  no la escribe. Opcional: sin la 245 la columna no existe. */
  customer_id?: number | null;
  /** Avisos al cliente (D-416, migración 150): su correo, cómo quiere los avisos y su idioma. Opcionales en el tipo
   *  porque una base sin la 150 no los trae; se leen con `preferenciaDe` / `idiomaDe` (lib/avisos-cliente.ts). */
  customer_email?: string | null;
  notify_pref?: "both" | "sms" | "email" | "none" | null;
  customer_lang?: "en" | "es" | null;
  /** Lo que la orden pide del camión (D-418, migración 151): nombres del catálogo de Ajustes (`delivery_requirements`),
   *  p. ej. «Liftgate». Vacío = nada. Opcional en el tipo porque una base sin la 151 no lo trae; se lee con
   *  `requisitosDeLaOrden` (lib/requisitos.ts), que ignora lo que ya no está en el catálogo. */
  requirements?: string[] | null;
  created_at: string;
  updated_at: string;
}

/** A window when a driver is unavailable (vacation / sick / vehicle
 * maintenance / other). Consumed by the dispatch board + optimizer. */
export interface DriverAvailability {
  id: string;
  driver_id: string;
  kind: "vacation" | "sick" | "maintenance" | "other";
  start_date: string;
  end_date: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

// A driver work session: clock-in → clock-out. ended_at null means the driver
// is on the clock right now. Idle time = on-clock time minus time actively
// working a delivery (pickup → delivered).
export interface DriverShift {
  id: string;
  driver_id: string;
  started_at: string;
  ended_at: string | null;
  note: string | null;
  /** Opaque per-install id of the phone that clocked in. Only that phone
   * reports position for this shift, so a second device signed into the same
   * account (the office checking something) doesn't mix its own position into
   * the driver's day. Null = unknown, which tracks permissively. */
  device_id: string | null;
  created_at: string;
  /** D-714 (migración 206): desde qué app se marcó la entrada («apk/6» o «navegador»). Nula en turnos viejos. */
  app?: string | null;
  /** D-714: el último estado del rastreo en este turno (live, starting, denied, unavailable, off), y cuándo. */
  gps?: string | null;
  gps_at?: string | null;
}

/** One GPS fix from a driver's phone, sent only while they're on shift.
 * `accuracy_m` is the radius the device claims the point is good to — a coarse
 * fix is shown differently rather than trusted like a precise one. */
export interface DriverLocation {
  id: string;
  driver_id: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading: number | null;
  battery_pct: number | null;
  recorded_at: string;
  created_at: string;
}

/** A logistics-manager record of something a driver did that cost the company
 * money (wasted trips, damage, bad attitude leading to inefficiency, etc.).
 * `cost` is the estimated $ impact; `delivery_id` optionally links the order it
 * relates to. */
export interface DriverIncident {
  id: string;
  driver_name: string;
  delivery_id: string | null;
  incident_date: string;   // yyyy-mm-dd
  description: string;
  cost: number;
  created_by: string | null;
  created_at: string;
}

export interface OrderEvent {
  id: string;
  delivery_id: string;
  kind: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

/** A named place with a map-searchable address (stores, driver home bases). */
export interface NamedLocation {
  name: string;
  address: string;
  /** Stores only: when true, orders sold from this store skip manager approval
   * and are created already Approved. Undefined/false = normal approval flow. */
  auto_approve?: boolean;
  /** Stores only (D-787): true = this entry is a WAREHOUSE, not a store. It still sells and is a pickup point, but
   * the screens that list «the stores» (the promos warning, the survey QR per store) leave it out. Absent = store. */
  bodega?: boolean;
  /** Confirmed geocoded pinpoint, saved when an admin taps "Verify" and the
   * address is found. Its presence means the address is verified; routing can
   * use this exact point instead of re-geocoding. Cleared when the address is
   * edited (so it always reflects a real confirmation). */
  lat?: number | null;
  lng?: number | null;
  /** Stores only: the short code the company directory groups by (D-261). Several stores
   * can share one. Absent or empty = no code. */
  directory_code?: string | null;
  /** Stores only: the store's phone extension shown in the company directory (D-273, 117). Typed
   * in Datos → Tiendas, never derived from the staff extensions. Absent or empty = none shown. */
  directory_ext?: string | null;
  /** Stores only: tiendas que **trabajan juntas** (D-293). Las que comparten este valor comparten la
   * cola de almacén, se venden la una desde la otra y se prestan vendedores y choferes; siguen siendo
   * tiendas distintas en los datos, en el directorio y en los informes. Ausente o vacío = va sola, que
   * es lo que le pasa a cualquier tienda hasta que un admin la agrupe en Datos.
   *
   * Deliberadamente **no** es `directory_code`: ese agrupa el directorio telefónico y lo lee la base
   * (la vista `phone_book`, 111/116/117), así que reusarlo convertiría un ajuste cosmético en un
   * permiso — un admin retocando cómo se agrupan los teléfonos cambiaría quién ve y trabaja qué
   * órdenes sin enterarse. */
  group?: string | null;
  /** Stores only: el **grupo de promociones** (RTG PROMOS, migración 140). Las tiendas que comparten
   * este valor **deciden juntas** qué productos entran en promoción: una sola decisión por producto
   * para todas ellas, que es lo que pidió el dueño para las dos tiendas que su hoja de Excel trae
   * juntas. Ausente o vacío = esa tienda no decide nada todavía, y es el valor seguro: sin grupo,
   * `promo_group_of_user()` devuelve nulo y su gerente no puede aprobar ni rechazar.
   *
   * **Es el TERCER campo de agrupar, y a propósito no es ninguno de los otros dos.** `directory_code`
   * agrupa el directorio telefónico y `group` agrupa quién trabaja con quién; reusar cualquiera de
   * los dos ataría el calendario de las promociones al de otra cosa, y un admin reagrupando teléfonos
   * movería en silencio quién decide una promoción. Tres hechos distintos, tres campos. */
  promo_group?: string | null;
  /** Stores only: los choferes que trabajan SOLO para esta tienda (D-544), por su nombre. En «Ruta de hoy» la gente de
   * esta tienda ve solo a estos choferes, y la de las demás tiendas (fuera de su grupo, D-293) no los ve; admin, logística
   * y gerente ven a todos. Ausente o vacío = la tienda no tiene choferes dedicados, que es el caso de partida y no cambia
   * nada. Lo decide `lib/gestor/choferes-por-tienda.ts`; es de pantalla, la base no lo mira. */
  choferes_dedicados?: string[] | null;
  /** Stores only: la tarifa mínima que un **vendedor** puede cobrar en las órdenes vendidas desde esta tienda
   * (D-546). Con valor, al rol `sales` no se le ofrece el botón «Descuento» y una tarifa por debajo —o vacía— no
   * se envía, en los tipos que cobran tarifa. Oficina, gerente y admin no cambian. Ausente = sin mínimo. Lo decide
   * `lib/tarifa-minima.ts`; es de pantalla, la base no lo mira. */
  tarifa_minima_ventas?: number | null;
}

/** A saved customer/site account — picking it on an order auto-fills who to
 * contact there, the same way picking a saved pickup/dropoff fills its address. */
export interface AccountRecord {
  name: string;
  contact: string;
  phone: string;
  /** The account's usual delivery site — filled in (along with contact/phone)
   * when the account is picked on a customer order, so recurring customers
   * don't get re-typed. Optional; older saved accounts won't have it. */
  address?: string;
  /** An internal branch account (store-to-store). Picking it on an order
   * defaults the type to Intertienda; a customer account defaults to Customer. */
  intertienda?: boolean;
  /**
   * Esta cuenta SIEMPRE pasa por oficina (D-292): sus órdenes nacen `pending` aunque la tienda
   * apruebe sola o la cree la propia oficina. Lo mismo lo hace cumplir el guard de la base (123),
   * no solo la pantalla.
   */
  requires_approval?: boolean;
  /**
   * Builder o venta al mostrador (D-316). Es el valor POR DEFECTO de sus órdenes; cada orden lleva el
   * suyo (`deliveries.customer_type`) y puede cambiarlo. Una cuenta sin marcar es de mostrador. Vive en
   * este JSON, como `intertienda`: no necesita migración.
   */
  customer_type?: CustomerType;
}

/** Builder o venta al mostrador. El motor de rutas da prioridad a los builders. */
export type CustomerType = "builder" | "counter_sale";

/** Los cuatro niveles de la 147, como OptimoRoute (baja, media, alta, crítica). */
export type OrderPriority = "low" | "normal" | "high" | "critical";

/** Los pesos de los objetivos suaves del motor de rutas, en el orden que dio el dueño (D-316). */
export interface RouteWeights {
  builder: number;
  manejo: number;
  millas: number;
  tarde: number;
  balance: number;
  /** Zonas preferidas (D-421): por entrega que un chofer lleva fuera de su zona siendo de la zona de otro. Opcional: un
   *  `route_weights` guardado antes no lo trae, y entonces vale el de por defecto (`PESO_DE_ZONA_POR_DEFECTO`). Vive
   *  dentro del mismo jsonb que los otros cinco: no hace falta columna. */
  zona?: number;
  /** Por RECOGIDA en la tienda de la zona de otro chofer (D-479, `motor-8`): la punta cara. Opcional, como `zona`, y en el
   *  mismo jsonb: sin él, `PESO_DE_ZONA_RECOGIDA_POR_DEFECTO`. */
  zonaRecogida?: number;
  /** D-834: peso de lo aprendido de las rutas publicadas (minutos equivalentes por orden); 0 lo apaga. */
  historia?: number;
  /** El umbral de la zona, en millas (D-423): por debajo, la zona gana al builder y al balance. Opcional, como `zona`, y
   *  en el mismo jsonb: sin él, `UMBRAL_DE_ZONA_POR_DEFECTO_MI`. */
  zonaMillas?: number;
}

/** Los parámetros de «Esa vuelta no compensa» tal como se guardan (D-642). Cada uno, si falta o no es > 0, vale el de
 * por defecto (`PARAMETROS_DE_VUELTA_POR_DEFECTO`). */
export interface VueltaLejanaGuardada {
  /** Veces la distancia entre las demás tiendas a partir de las cuales una tienda es lejana. */
  factor?: number;
  /** Por debajo de estos pallets, la vuelta no compensa. */
  pallets?: number;
  /** Millas alrededor de la tienda lejana que todavía son «allí». */
  radio_mi?: number;
  /** Días de trabajo hacia delante en los que se busca dónde juntarlas. */
  dias?: number;
}

/**
 * Las opciones de reparto del motor (D-415, OptimoRoute `balanceBy` y «use all drivers»). Se guardan DENTRO de
 * `settings.route_weights`, junto a los pesos, porque cambian cómo se mide el peso `balance`: así no hace falta
 * columna nueva. Ausentes = por tiempo, y sin forzar a usar todos.
 */
export interface RouteBalanceOptions {
  balance_por?: "tiempo" | "ordenes";
  usar_todos?: boolean;
  /** «Esa vuelta no compensa» (D-642): cuándo el Gestor recomienda reprogramar las cargas chicas con la tienda lejana.
   *  En el mismo jsonb, como las opciones de reparto: sin columna nueva. Ausente = los de por defecto (`parametrosDeVuelta`). */
  vuelta_lejana?: VueltaLejanaGuardada | null;
}

/**
 * Lo que el motor de rutas necesita saber de un chofer y no estaba en ningún sitio: su base, su camión y
 * su turno (D-316, tabla `driver_settings`, migración 128). Por `profile_id`, no por nombre: el nombre
 * sigue siendo lo que se escribe en `deliveries.assigned_driver`, y esto no lo toca.
 */
export interface DriverSettings {
  profile_id: string;
  /** El NOMBRE de una tienda de `settings.stores`: de ahí sale y ahí vuelve. */
  base_store: string | null;
  capacity_pallets: number | null;
  /** "HH:MM" o "HH:MM:SS", hora local del negocio. */
  shift_start: string;
  shift_end: string;
  returns_to_base: boolean;
  /** `false` = el motor no le da trabajo. No lo borra ni lo esconde de ningún otro sitio. */
  routable: boolean;
  /** Lo que tiene el camión de este chofer (D-418, migración 151): nombres del catálogo de Ajustes. Una orden que
   *  pide algo que no está aquí no se le da en automático. Opcional: una base sin la 151 no lo trae. */
  features?: string[] | null;
  /** Sus zonas preferidas (D-421, migración 152): ciudades de entrega, como las enseña «Ciudad de entrega». Preferencia,
   *  no regla. Opcional: una base sin la 152 no lo trae. */
  preferred_zones?: string[] | null;
  updated_at?: string;
  updated_by?: string | null;
}

/** Explicit field-requirement rules for one order type. Replaces guessing the
 * rules from the type's name. */
export interface OrderTypeRule {
  /** Store-to-store move (branch → branch): the destination is another store,
   * so no external customer contact/phone is collected. */
  storeToStore?: boolean;
  /** Which document reference the type uses:
   *  - "invoice": Invoice # (and a delivery fee) required
   *  - "any": any one of PO # / SO # / Invoice #
   *  - "po": PO # required, specifically
   *  - "none": no document reference required (shows the PO/SO/Invoice fields)
   *  - "estimate": shows a single optional Estimate # field instead
   *  - "hidden": no document at all — the PO/SO/Invoice fields are NOT shown
   *    (D-511). Distinto de "none" a propósito: "none" dice «no lo exijas» y
   *    sigue pintando los tres campos, que es lo que quiere un pickup donde la
   *    factura puede llegar después. "hidden" dice «este tipo no lleva papel»,
   *    y es para una orden que sale a un proveedor. Se añadió en vez de cambiar
   *    el significado de "none" porque "none" es configurable desde Datos y
   *    redefinirlo cambiaría en silencio lo que ya hubiera elegido alguien. */
  docRef?: "invoice" | "any" | "po" | "none" | "estimate" | "hidden";
  /** The rep's own store is the DESTINATION, not the origin (a "receiving"
   * branch move, e.g. Intertienda). On a new order the delivery defaults to the
   * rep's store and the rep chooses the "Sold From" (origin) store instead of
   * it being auto-locked to their own. */
  homeIsDestination?: boolean;
  /**
   * ¿Hay un cliente detrás de esta orden? (D-511)
   *
   * Hasta ahora «no hay cliente» y «el destino es una de mis tiendas» eran la
   * misma bandera, `storeToStore`, y por eso no se podía describir una orden a
   * un **proveedor**: necesita lo primero (no es un cliente — no se le manda el
   * aviso de cliente, no se le pone tipo de cliente, no entra en Cuentas) y
   * **no** lo segundo (la dirección del proveedor es libre, no es una de
   * nuestras tiendas, y su destino no se elige de un desplegable).
   *
   * Sin declarar vale `!storeToStore`, que es exactamente lo que se hacía
   * antes: los tres tipos que existen hoy no cambian de comportamiento.
   */
  hasCustomer?: boolean;
  /**
   * Origen libre (D-537): el vendedor puede elegir CUALQUIER tienda como «Vendido desde», no solo
   * la suya o las de su grupo (D-293). El dueño, 2026-10-13, al pedir el tipo «Other»: *«INICIANDO SE
   * PUEDE ELEGIR OTRA TIENDA DE ORIGIEN NO NECESARIAMENTE LA DEL ORIGIN DEL SALES GUY»*. Sin declarar,
   * `false`: los tipos que ya existen no cambian.
   */
  anyOrigin?: boolean;
}

/** La app de un tutorial, para agruparlo en el hub (D-268). Sin app = General. */
export type TutorialApp = "deliveries" | "recruiting" | "timetracker" | "clockin" | "erp";

/** A how-to video shown in the hub's Tutorials tool (D-268; it lived in the account view). Hosted
 * externally (YouTube / Loom / Vimeo / Drive) and embedded by its link. */
export interface Tutorial {
  id: string;
  title: string;
  description?: string | null;
  url: string;
  /** Which app it explains. Missing or unknown = General. */
  app?: TutorialApp | null;
  /** Who it is for: role keys of ROLE_INFO (Deliveries role). Empty or missing = everyone. A role that
   *  no one has hides it from everyone but admins, so the admin view flags unknown roles (D-269, 114). */
  roles?: string[];
  added_by?: string | null;
  added_at?: string;
}

/** Un motivo de anulación de la lista que edita el admin en Datos (122).
 *
 * La `key` es lo que se guarda en la orden y **no cambia nunca**: renombrar la etiqueta no reescribe
 * la historia de lo ya anulado. Las etiquetas son las dos, porque la app es bilingüe y antes se
 * guardaba la traducida —el mismo motivo quedaba escrito en dos idiomas según quién anulara—. */
export interface CancelReason {
  key: string;
  en: string;
  es: string;
  /** Exige un texto libre además de elegirlo. Hoy solo el motivo «otro». */
  free_text?: boolean;
}

export interface Settings {
  id: number;
  app_name: string;
  stores: NamedLocation[];
  order_types: string[];
  /** Motivos de anulación, editables por el admin en Datos. Ausente = los sembrados
   * (`MOTIVOS_SEMBRADOS` en lib/cancel-reasons). */
  cancel_reasons?: CancelReason[];
  /** Per-type field rules, keyed by the order-type name. Types without an
   * entry fall back to name-keyword defaults (see required.ts). */
  order_type_rules?: Record<string, OrderTypeRule>;
  /** Saved pickup points (warehouses, yards, suppliers). Picking a name fills
   * the address; a new one typed on an order can be saved back here. */
  pickup_locations?: NamedLocation[];
  /** Saved dropoff points (recurring customer sites, job sites). */
  delivery_locations?: NamedLocation[];
  /** Saved accounts — picking one on an order auto-fills its contact name
   * + phone. A new account typed on an order can be saved back here. */
  accounts?: AccountRecord[];
  // NOTE: drivers are NOT stored here — they're users with the "driver" role.
  // Use driverNames(users) from lib/constants. Keeping them in one place stops
  // the Settings list and the Users list drifting apart.
  // Minutes of duration added per pallet, used to auto-calculate the
  // pickup and delivery durations on each order. Editable by admins.
  pickup_min_per_pallet: number;
  delivery_min_per_pallet: number;

  // ---- RingCentral integrations (opt-in, OFF by default) ----
  // Both cost money / contact customers, so nothing fires unless an admin
  // deliberately turns it on here.
  /** Show the "Call via RingCentral" (RingOut) buttons. */
  rc_calls_enabled: boolean;
  /** Automatically text the customer their tracking link when an order is created. */
  rc_auto_sms_enabled: boolean;

  // ---- Avisos al cliente, como OptimoRoute (D-416, migración 150). APAGADOS por defecto. ----
  // Opcionales: una base sin la 150 no los trae, y Ajustes no enseña los interruptores hasta que existan.
  /** El aviso de la noche antes de la entrega. */
  notify_night_before_enabled?: boolean;
  /** A qué hora de Texas sale (12-20). */
  notify_night_before_hour?: number;
  /** El aviso «en camino»: la parada del cliente es la siguiente del chofer. */
  notify_on_the_way_enabled?: boolean;

  /** Admin-editable "What I can do" list per role, shown on each Account page.
   * Absent / empty for a role = fall back to the built-in bilingual defaults. */
  role_permissions?: Partial<Record<UserRole, string[]>>;

  // ---- End-of-day pending-approval deadline (configurable) ----
  // Once it's this time of day and an order is still "pending", its row
  // turns red and an escalation notification fires: managers first, then
  // (a bit later) the sales rep who submitted it. Both "HH:MM", 24h.
  manager_pending_cutoff?: string;
  sales_pending_cutoff?: string;

  /** Hora de corte y cupo de la mañana que mandan la orden del vendedor a aprobación (D-639, migración 190). Sin la
   * columna o un campo vacío, los defectos de `aprobacion-por-hora-y-cupo`. */
  approval_rules?: { corte?: string; cupo?: Record<string, number>; tiendas_sin_cupo?: string[] } | null;

  /** Named driver colors for the delivery map (assigned by a manager/admin in
   * Settings). Driver full name → any CSS color string. */
  driver_colors?: Record<string, string>;

  /** Each driver's truck capacity in pallets, set by Logistics/admin in the
   * Routes tool. When a driver's assigned pallets exceed this, the route
   * optimizer splits their day into multiple round trips back to their home
   * store to reload. Driver full name → pallet count. */
  driver_capacity?: Record<string, number>;

  /** Fleet-wide default truck capacity in pallets — used for any driver who
   * doesn't have their own capacity set. Raise it so a truck carries several
   * orders in one trip (drop → drop) instead of reloading between them. */
  default_truck_capacity?: number;

  /** Named "route buckets" (e.g. "Route 1", "Route 2") used to build routes in
   * the Routes Manager before a real driver exists. Orders assigned to a bucket
   * park under its name (assigned_driver) until the whole route is handed off to
   * an actual driver. Just the bucket names; the orders live on the deliveries. */
  route_buckets?: string[];

  /** Motor de rutas (D-316, migración 130). Ausentes = los valores por defecto de `route-settings.ts`. */
  route_weights?: (Partial<RouteWeights> & RouteBalanceOptions) | null;
  /** Las ventanas que son DURAS («estrechas»): a esas no se llega tarde nunca. Valores `"HHMM-HHMM"`. */
  route_hard_windows?: string[] | null;
  /** Cuántos minutos de retraso admite, como mucho, una ventana que no es dura. */
  route_late_cap_min?: number | null;
  /** El catálogo de requisitos del camión (D-418, migración 151): «Liftgate», «Montacargas»… Lo edita el admin en
   *  Ajustes → Motor de rutas. Ausente = la base no tiene la columna todavía. */
  delivery_requirements?: string[] | null;

  /** Fixed Orders-table columns for the Sales role, set by an admin in Settings.
   * Sales reps get no "Columns" picker of their own — this is the one list
   * they see, company-wide. Falls back to ROLE_DEFAULT_COLUMNS.sales if unset. */
  sales_columns?: string[] | null;

  /** Where the in-app Help button sends its emails. Any user can tap Help to
   * email this address; an admin sets it in Settings. Falls back to
   * DEFAULT_HELP_EMAIL when unset. */
  help_email?: string;

  /** Optional support phone number. When set, the Help button shows a "Call"
   * link that opens the user's phone dialer (tel:) with this number. */
  help_phone?: string;

  /** When true, a driver can't mark an order Delivered until proof exists — at
   * least one material photo OR a captured signature. Off by default. */
  require_pod?: boolean;
  /** Whether the customer signature pad is offered at delivery. Off means
   * proof rests on the material photos alone. */
  pod_signature_enabled?: boolean;

  /** Per-user customer visibility on the Accounts page, set by an admin on the
   * Users page. "all" = sees every customer (with a Mine/All toggle); "own" =
   * only customers from orders they own. User id → scope. Missing = "all"
   * (preserves the previous behavior for Manager/Logistics). */
  customer_scope?: Record<string, "all" | "own">;

  // ---- Delivery cost model (Epic D) — drives the fuel-cost / cost-per-delivery
  // KPIs, derived from each order's route_miles. All optional; a KPI shows "—"
  // until the pieces it needs are set. ----
  /** Fuel price, $ per gallon. */
  fuel_price?: number | null;
  /** Fleet average fuel economy, miles per gallon. */
  fleet_mpg?: number | null;
  /** Flat overhead cost charged per delivery/stop, in $. */
  cost_per_delivery?: number | null;

  /** How-to videos shown in the hub (admin-managed, everyone views). Read through public.tutorials() (113). */
  tutorials?: Tutorial[];

  // ---- Local-zone delivery pricing ----
  // A delivery to a city in `local_cities` is LOCAL, anything else is NOT LOCAL
  // and gets flagged for manager approval. The PRICE itself is a formula in
  // lib/pricing.ts, keyed on route miles — not a setting.
  //
  // Aquí vivían tres campos más —`local_fee_list`, `local_fee_discount` y
  // `nonlocal_fee_brackets`— que no leía nadie: `grep` sobre todo `src/` no
  // devolvía un solo uso fuera de esta declaración. Se descubrió al explicar de
  // dónde salían los precios (D-144). Sus casillas ya no están en Ajustes, así que
  // el riesgo de verdad —alguien editándolos convencido de que cambiaba precios—
  // ya no existe; lo que quedaba era el tipo, prometiendo una configuración que la
  // aplicación ignora. Las columnas siguen en la base (migración 036) y no se
  // tocan: borrar columnas es irreversible y no gana nada.
  // ---- Puntos (D-250) ----
  // Las dos tasas del sistema de puntos, editables en Ajustes para que cambiar
  // lo que vale un dia puntual no sea un despliegue. Sus columnas nacen con
  // DEFAULT 2 y 100 en la migracion 105; `tasas()` (lib/points.ts) repite esos
  // numeros como respaldo por si la fila llegara sin ellos.
  /** Puntos que gana un empleado por un dia trabajado puntual. */
  points_per_punctual_day?: number | null;
  /** Puntos que cuesta canjear un dia libre pagado. */
  points_per_day_off?: number | null;

  /** Cities that count as the LOCAL delivery zone. Respaldo desde D-219: solo se usa
   *  cuando el pedido no tiene coordenadas. El contorno que decide la zona cuando SÍ hay
   *  punto es `LOCAL_ZONE_DEFAULT` (lib/delivery-zone.ts), constante de código: no hay
   *  columna para él, a propósito, mientras nadie pueda dibujarlo desde Ajustes. */
  local_cities?: string[];
  /** Extra charge ($) added to the delivery fee when the order is for same-day
   * delivery (delivery date = today). Default 0 = feature off. */
  same_day_surcharge?: number | null;

  /** Market Map prospect CRM — status per external place id (Google/OSM).
   * A lightweight sales tracker layered over the live places. */
  prospect_status?: Record<string, {
    status: "contacted" | "interested" | "partner" | "not_interested";
    note?: string | null;
    updated_at?: string;
    updated_by?: string | null;
  }>;
}
