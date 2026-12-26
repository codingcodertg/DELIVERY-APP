import { parseWindow } from "@/lib/dispatch";
import { cargaDeLaOrdenMin, cargaFijaDeTienda, descargaDeLaOrdenMin } from "@/lib/tiempos-de-servicio";
import { serviceMin } from "@/lib/trip-timing";
import { isStoreToStore, type OrderTypeRules } from "@/lib/required";
import { origenDeLaRecogida } from "@/lib/recogida-libre";
import { tipoDeClienteDeLaOrden } from "@/lib/customer-type";
import { esTramoEntreTiendas } from "@/lib/relevo-etiqueta";
import { paresDeRelevo, type PasoParaElRelevo } from "@/lib/relevo-a-tiempo";
import { tiendaConPuntoDeAjustes } from "@/lib/tienda-de-ajustes";
import { choferParaElMotor, COLUMNAS_DE_CHOFER, COLUMNAS_OPCIONALES_DE_CHOFER, esVentanaDura, opcionesDeReparto, pesosDeRuta, topeDeRetrasoMin, type ChoferParaElMotor } from "@/lib/route-settings";
import { prioridadDe } from "@/lib/prioridad";
import { catalogoDeRequisitos, habilidadesDelChofer, requisitosDeLaOrden } from "@/lib/requisitos";
import { zonaDeLaOrden, zonaDeLaRecogida, zonasDelChofer } from "@/lib/zonas";
import { ajustesDelDia, type BasesDelDia } from "@/lib/base-del-dia";
import { leeConOpcionales, type LecturaConError } from "@/lib/columnas-opcionales";
import {
  PARAMETROS_POR_DEFECTO, TOLERANCIA_DE_PASO, type ChoferEntrada, type Entrada, type OrdenEntrada, type Parametros, type Plan, type Punto,
} from "@/lib/route-engine";
import type { LatLng } from "@/lib/route-times/claves";
import type { Delivery, DriverSettings, NamedLocation, Profile, Settings } from "@/lib/types";
import { ETAPAS_RUTEABLES, ordenDeLaParte, type EscrituraDeOrden } from "./publicar";
import { palletsDeLaOrden } from "../pallets";
import { aprendeAfinidad, PESO_DE_HISTORIA_POR_DEFECTO, type Antecedente } from "../route-engine/afinidad";

/**
 * De lo que hay en la base a lo que entiende el motor, y de vuelta (D-320). Puro: recibe filas y devuelve
 * datos. Plan en `docs/PLAN-133-route-plans.md`.
 *
 * Lo que se decide aquí, y conviene saber:
 *   · El ORIGEN de una orden es su tienda (`pickup_name`, y si falta, `store`): su punto es el de Ajustes. Una
 *     tienda sin punto, o una orden sin tienda, deja la orden sin origen y el motor la saca «sin punto».
 *   · El DESTINO es el pin de la orden (`delivery_lat/lng`). En un movimiento entre tiendas, si no hay pin, el
 *     punto de la tienda que recibe. **No se geocodifica nada aquí** (D-223): sin pin no hay destino.
 *   · Una orden metida en un «route bucket» —un chofer ficticio— queda FUERA del plan: es un carril manual.
 *   · El chofer que ya trae una orden se respeta SOLO si lo puso una persona: si coincide con lo que escribió
 *     el último plan publicado de esa fecha, lo puso el motor y la orden es libre. Sin esto, re-planificar un
 *     día ya publicado no podría mover nada.
 */

export const puntoDeTienda = (nombre: string): Punto => `tienda:${nombre.trim().toLowerCase()}`;
export const puntoDeOrden = (id: string): Punto => `orden:${id}`;
/** D-782 (223): el origen de una orden con recogida LIBRE: su propio punto, no el de una tienda. */
export const puntoDeRecogida = (id: string): Punto => `recogida:${id}`;

type OrdenDeLaBase = Pick<Delivery,
  "id" | "stage" | "order_code" | "order_type" | "store" | "pickup_name" | "delivery_name" | "delivery_lat" | "delivery_lng" |
  "delivery_windows" | "est_pallets" | "actual_pallets" | "pickup_duration" | "delivery_duration" | "assigned_driver" |
  "input_date" | "input_time" | "account" | "customer_type" | "is_training" | "updated_at"> & { invoice_num?: string | null;
  /** D-782 (223): la dirección y el punto de la recogida libre. Opcionales: una base sin la 223 no los trae. */
  pickup_address?: string | null; pickup_point_lat?: number | null; pickup_point_lng?: number | null;
  /** D-421: de ella sale la zona (la ciudad). Opcional para quien construye la fila a mano; la consulta la pide siempre. */
  delivery_address?: Delivery["delivery_address"];
  /** D-412. Puede no venir: una base sin la 147 no tiene la columna, y entonces la consulta no la pide. */
  priority?: Delivery["priority"];
  /** D-722 (208). Puede no venir: una base sin la 208 no tiene la columna. */
  plan_rank?: Delivery["plan_rank"];
  /** D-418. Puede no venir: una base sin la 151 no tiene la columna. */
  requirements?: Delivery["requirements"];
  /** D-898 (256). Puede no venir: una base sin la 256 no tiene la columna. Marca el tramo a de un relevo (`esTramoEntreTiendas`). */
  relay_step?: number | null;
  /** 440. Puede no venir. La marca de una devolución: su recogida puede ser la casa del cliente (`recogidaLibreDeLaOrden`). */
  devolucion_num?: number | null;
  /** El número de la orden: lo comparten los pasos de un relevo. Opcional para quien construye la fila a mano. */
  order_no?: number | null };

export interface DatosDelDia {
  ordenes: readonly OrdenDeLaBase[];
  /** Los pasos de los relevos de ese día EN CUALQUIER ETAPA (`ordenes` solo trae lo que se rutea): para saber si el paso a ya
   *  se entregó, o va en camino sin hora en el plan (D-NEXT). Sin ellos, cuentan los de `ordenes`. */
  pasosDelRelevo?: readonly PasoParaElRelevo[];
  choferes: readonly Pick<Profile, "id" | "full_name" | "role">[];
  ajustesDeChofer: readonly DriverSettings[];
  settings: Pick<Settings, "stores" | "accounts" | "order_type_rules" | "route_buckets" | "driver_capacity" | "default_truck_capacity" |
    "route_weights" | "route_hard_windows" | "route_late_cap_min" | "delivery_requirements">;
  /** Lo que escribió el último plan publicado de esa fecha, para saber qué chofer puso el motor y cuál una persona. */
  publicadoAntes?: readonly Pick<EscrituraDeOrden, "id" | "assigned_driver">[];
  /** Choferes que ese día no están (vacaciones, baja): por NOMBRE, como lo da `unavailableDriverNames`. */
  noDisponibles?: readonly string[];
  /** Lo que una persona fijó en el borrador anterior de esa fecha (ver `./ajuste`): por chofer, sus paradas en
   *  orden. «Planificar de nuevo» lo respeta: el motor arranca con eso puesto y reparte el resto alrededor. */
  fijadas?: Readonly<Record<string, readonly { orden: string; tipo: "P" | "D" }[]>>;
  /** Rutas bloqueadas 🔒 ese día (`route_locks`, 149; D-414), por la clave del Gestor: el NOMBRE del chofer o de la
   *  ruta temporal. El motor no las toca: el chofer no entra, y sus órdenes quedan fuera del plan tal como están. */
  bloqueadas?: readonly string[];
  /** De qué tienda sale y en cuál termina cada chofer ESE día, por id (166, `driver_day_bases`; `base-del-dia.ts`). Manda
   *  sobre la base de Ajustes; las zonas siguen a la salida (D-479). Sin nada, como siempre. */
  basesDelDia?: BasesDelDia;
  /** D-834: las rutas publicadas de días anteriores, para que el motor aprenda quién suele llevar qué. `fecha` es el día
   *  que se planifica: solo cuenta lo de antes. Sin ella, el motor decide como antes. */
  historia?: { fecha: string; antecedentes: readonly Antecedente[] };
}

/** Las columnas de una orden que lee «Planificar el día». `priority` (147) y `requirements` (151) no están: las añade
 *  `leeOrdenesDelDia` solo si la base las tiene. */
export const COLUMNAS_DE_ORDEN =
  "id, stage, order_code, order_type, store, pickup_name, pickup_address, delivery_name, delivery_address, delivery_lat, delivery_lng, delivery_windows, est_pallets, actual_pallets, pickup_duration, delivery_duration, assigned_driver, input_date, input_time, account, customer_type, order_no, is_training, updated_at, invoice_num";

/** Las que se piden si la base las tiene, en este orden. */
export const COLUMNAS_OPCIONALES_DE_ORDEN = ["priority", "requirements", "plan_rank", "pickup_point_lat", "pickup_point_lng", "relay_step", "devolucion_num"] as const;

type Lectura = LecturaConError<unknown[] | null>;
export { leeConOpcionales };

/** Las columnas de un paso de relevo, y los números de las órdenes del día que tienen un paso b (o c…): si no hay, no se lee nada. */
export const COLUMNAS_DE_PASO = "id, order_no, relay_step, stage, is_training";
export const numerosConRelevo = (ordenes: readonly Pick<OrdenDeLaBase, "order_no" | "relay_step">[]): number[] =>
  [...new Set(ordenes.filter((o) => (o.relay_step ?? 0) > 1 && o.order_no != null).map((o) => o.order_no as number))].sort((a, b) => a - b);

/**
 * Lee las órdenes del día pidiendo también `priority` (147) y `requirements` (151). Sin una de ellas, se lee sin ella:
 * todas normales (`prioridadDe`), o ninguna pide nada (`requisitosDeLaOrden`).
 */
export async function leeOrdenesDelDia(lee: (columnas: string) => PromiseLike<Lectura>,
  /** Columnas de más, siempre presentes en la base (D-429: `route_seq, load_no`, para la copia de un publicado). */
  extra = ""): Promise<Lectura> {
  return leeConOpcionales(lee, COLUMNAS_DE_ORDEN + extra, COLUMNAS_OPCIONALES_DE_ORDEN);
}

/** Las columnas de `settings` que lee «Planificar el día»; el catálogo de requisitos (151) se pide aparte, como opcional.
 *  Las de `driver_settings` (`COLUMNAS_DE_CHOFER`) viven en `route-settings`, porque las lee también Ajustes. */
export const COLUMNAS_DE_AJUSTES =
  "stores, accounts, order_type_rules, route_buckets, driver_capacity, default_truck_capacity, route_weights, route_hard_windows, route_late_cap_min";
export { COLUMNAS_DE_CHOFER, COLUMNAS_OPCIONALES_DE_CHOFER };

export type FueraDelPlan = { id: string; motivo: "en_un_carril_manual" | "chofer_no_rutea" | "en_ruta_bloqueada" };

export interface EntradaDelDia {
  entrada: Entrada;
  parametros: Parametros;
  puntos: Record<Punto, LatLng>;
  /** Para guardar con el plan: cada orden con su `updated_at`, que es contra lo que se compara al publicar. */
  /** `factura`: la que tenía la orden AL PLANIFICAR, para la historia. En pantalla la factura se lee en vivo. */
  fotos: { id: string; updated_at: string; factura: string | null }[];
  /** Órdenes que ni entran al motor, con su porqué. */
  fuera: FueraDelPlan[];
  /** Choferes que no rutean, y qué les falta: para que la pantalla lo diga en vez de callarlo. */
  choferesFuera: { id: string; nombre: string; motivo: "no_rutea" | "base" | "base_sin_punto" | "no_disponible" | "ruta_bloqueada" }[];
}

const igual = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export function entradaDelDia(datos: DatosDelDia): EntradaDelDia {
  const { settings } = datos;
  const tiendas: readonly NamedLocation[] = settings.stores ?? [];
  const reglas = settings.order_type_rules as OrderTypeRules | undefined;
  const puntos: Record<Punto, LatLng> = {};
  const tiendaConPunto = (nombre: string | null | undefined): Punto | null => {
    const t = tiendaConPuntoDeAjustes(tiendas, nombre);
    if (!t) return null;
    puntos[puntoDeTienda(t.name)] = { lat: t.lat, lng: t.lng };
    return puntoDeTienda(t.name);
  };

  // El catálogo de requisitos (D-418, 151): lo que no está en él no cuenta, ni en la orden ni en el chofer.
  const catalogo = catalogoDeRequisitos(settings);

  // ---- Choferes ----
  // Con lo elegido para ESE día (166): la base de cada fila es la tienda de la que sale, sus zonas siguen a la salida, y
  // aparte dónde termina el que no termina donde sale. Sin nada elegido, las mismas filas.
  const delDia = ajustesDelDia(datos.ajustesDeChofer, datos.choferes, datos.basesDelDia, tiendas);
  const filaDe = new Map(delDia.filas.map((f) => [f.profile_id, f]));
  const paraElMotor: ChoferParaElMotor[] = datos.choferes.filter((p) => p.role === "driver").map((p) => choferParaElMotor(p, filaDe.get(p.id), settings));
  const choferes: ChoferEntrada[] = [];
  const choferesFuera: EntradaDelDia["choferesFuera"] = [];
  const bloqueada = (nombre: string | null | undefined) => !!(nombre ?? "").trim() && (datos.bloqueadas ?? []).some((b) => igual(b, nombre));
  for (const c of paraElMotor) {
    const base = c.rutea ? tiendaConPunto(c.base) : null;
    // Con la ruta bloqueada 🔒, el chofer no entra al motor: ni se le quita ni se le da nada (D-414).
    const motivo = bloqueada(c.nombre) ? "ruta_bloqueada" as const
      : (datos.noDisponibles ?? []).some((n) => igual(n, c.nombre)) ? "no_disponible" as const
      : c.falta[0] ?? (!c.rutea || !base ? "no_rutea" as const : null);
    if (motivo || !base) { choferesFuera.push({ id: c.id, nombre: c.nombre, motivo: motivo ?? "no_rutea" }); continue; }
    // Lo que tiene su camión (D-418, 151), solo si tiene algo: sin requisitos, la entrada que se guarda es la de siempre.
    const habilidades = habilidadesDelChofer(filaDe.get(c.id), catalogo);
    // Sus zonas preferidas (D-421, 152), también solo si tiene alguna.
    const zonas = zonasDelChofer(filaDe.get(c.id));
    // Dónde termina ESE día, si vuelve y no es donde sale (166). Una tienda sin punto no vale: vuelve a la base.
    const fin = c.vuelveABase && delDia.fin.has(c.id) ? tiendaConPunto(delDia.fin.get(c.id)) : null;
    choferes.push({ id: c.id, nombre: c.nombre, base, capacidad: c.capacidad, entrada: c.entradaMin, salida: c.salidaMin, vuelveABase: c.vuelveABase,
      ...(fin && fin !== base ? { fin } : {}),
      ...(habilidades.length ? { habilidades } : {}), ...(zonas.length ? { zonas } : {}) });
  }
  const idPorNombre = new Map(paraElMotor.map((c) => [c.nombre.trim().toLowerCase(), c.id]));
  const ruteables = new Set(choferes.map((c) => c.id));
  const puestoPorElMotor = new Map((datos.publicadoAntes ?? []).map((w) => [w.id, w.assigned_driver]));
  const carriles = settings.route_buckets ?? [];
  // La zona de cada entrega (D-421) solo se apunta si algún chofer que rutea tiene zonas: sin ellas, la entrada que se
  // guarda con el plan es la de siempre, byte a byte.
  const hayZonas = choferes.some((c) => c.zonas?.length);
  // Las zonas de los choferes, como ciudades conocidas: una dirección escrita sin comas («9 W Robles EDINBURG TX») se lee
  // con ellas (D-423). Una ciudad que no es zona de nadie no decide nada en el motor, así que no hace falta más lista.
  const zonasConocidas = choferes.flatMap((c) => c.zonas ?? []);

  // ---- Lo aprendido (D-834) ----
  const pesoHistoria = pesosDeRuta(settings).historia ?? PESO_DE_HISTORIA_POR_DEFECTO;
  const afinidadDe = datos.historia && pesoHistoria > 0 ? aprendeAfinidad(datos.historia.antecedentes, choferes.map((c) => c.nombre), datos.historia.fecha) : null;

  // ---- Órdenes ----
  const ordenes: OrdenEntrada[] = [];
  const fotos: EntradaDelDia["fotos"] = [];
  const fuera: FueraDelPlan[] = [];
  for (const d of datos.ordenes) {
    if (d.is_training || !ETAPAS_RUTEABLES.includes(d.stage)) continue;
    const asignado = (d.assigned_driver ?? "").trim();
    if (asignado && carriles.some((b) => igual(b, asignado))) { fuera.push({ id: d.id, motivo: "en_un_carril_manual" }); continue; }
    // En una ruta bloqueada 🔒: fuera del plan, lo pusiera quien lo pusiera. Publicar no escribe lo que está fuera.
    if (bloqueada(asignado)) { fuera.push({ id: d.id, motivo: "en_ruta_bloqueada" }); continue; }

    // ¿Lo puso una persona? Solo si NO es lo que escribió el último plan publicado.
    const loPusoUnaPersona = !!asignado && !igual(puestoPorElMotor.get(d.id), asignado);
    const choferFijado = loPusoUnaPersona ? idPorNombre.get(asignado.toLowerCase()) ?? null : null;
    if (loPusoUnaPersona && (!choferFijado || !ruteables.has(choferFijado))) { fuera.push({ id: d.id, motivo: "chofer_no_rutea" }); continue; }

    const entreTiendas = isStoreToStore(d.order_type, reglas) || esTramoEntreTiendas(d);
    // D-782 (223): una recogida LIBRE (Otro, Proveedor) no sale de una tienda: su origen es el punto de la dirección
    // tecleada (geocodificado al guardar). Sin punto, la orden queda sin origen y el motor la saca «sin punto», en vez
    // de mandar al chofer a la tienda que casualmente lleva ese nombre (FV594: «Pickup is in harlingen but it put weslaco»).
    // Una Intertienda con «Origen libre» marcado sale de su tienda, salvo que traiga un punto tecleado (D-NEXT).
    const recogida = origenDeLaRecogida(d, tiendas, reglas);
    const recogidaLibre = recogida.libre;
    let origen: Punto | null;
    if (recogida.libre) {
      origen = recogida.punto ? puntoDeRecogida(d.id) : null;
      if (origen && recogida.punto) puntos[origen] = recogida.punto;
    } else {
      origen = tiendaConPunto(recogida.tienda?.name);
    }
    // La zona de la recogida (D-427): la ciudad de la dirección de la tienda de origen —la misma de arriba— o, en una
    // recogida libre, la de su dirección.
    const zonaRecogida = hayZonas ? zonaDeLaRecogida(d, tiendas, zonasConocidas, reglas) : "";
    // motor-11: una entrega A UNA TIENDA usa el punto DE LA TIENDA, el mismo de quien recoge ahí. Antes, con pin propio, era
    // «orden:<id>»: para el motor, descargar en Pharr y cargar en Pharr eran dos sitios distintos, así que no podía saber que
    // era una sola visita ni poner la descarga antes que la carga (la queja del dueño, 2026-11-24). El pin de la orden solo
    // manda cuando el destino no es una tienda de Ajustes con punto.
    let destino: Punto | null = entreTiendas ? tiendaConPunto(d.delivery_name) : null;
    if (!destino && d.delivery_lat != null && d.delivery_lng != null) {
      destino = puntoDeOrden(d.id);
      puntos[destino] = { lat: d.delivery_lat, lng: d.delivery_lng };
    }

    const pallets = palletsDeLaOrden(d);
    ordenes.push({
      id: d.id, codigo: d.order_code ?? null,
      entrada: d.input_date ? `${d.input_date} ${(d.input_time ?? "").padStart(4, "0")}` : null,
      origen, destino, pallets: Number.isFinite(pallets) && pallets > 0 ? pallets : 0,
      ...(recogidaLibre && (d.pickup_name ?? "").trim() ? { nombreDeRecogida: (d.pickup_name ?? "").trim() } : {}),
      ventana: parseWindow(d.delivery_windows), estrecha: esVentanaDura(d.delivery_windows, settings),
      builder: tipoDeClienteDeLaOrden(d, reglas) === "builder",
      // Modelo GPS (`lib/tiempos-de-servicio`), por pallets y tienda —no el texto guardado, que en órdenes viejas era 4 y 5 min por
      // pallet—: la carga suma su parte por pallet a la visita, que cobra lo fijo de la tienda una vez (`cargaFijaMin`).
      servicioRecogidaMin: cargaDeLaOrdenMin(d), servicioEntregaMin: descargaDeLaOrdenMin(d, serviceMin),
      ...(recogidaLibre ? {} : { cargaFijaMin: cargaFijaDeTienda(d.pickup_name || d.store) }),
      choferFijado,
      // El arranque numerado (D-722, 208): solo un número positivo cuenta.
      ...(Number(d.plan_rank) > 0 ? { puesto: Number(d.plan_rank) } : {}),
      // Solo si no es normal: sin la 147, o con todo en normal, la entrada que se guarda es la de siempre.
      ...(prioridadDe(d) !== "normal" ? { prioridad: prioridadDe(d) } : {}),
      // Lo mismo con los requisitos (D-418): solo si pide algo del catálogo.
      ...(requisitosDeLaOrden(d, catalogo).length ? { requisitos: requisitosDeLaOrden(d, catalogo) } : {}),
      // Y la zona: la ciudad de la dirección de entrega, la misma de la columna «Ciudad de entrega» (D-408).
      ...(hayZonas && zonaDeLaOrden(d, zonasConocidas) ? { zona: zonaDeLaOrden(d, zonasConocidas) } : {}),
      // Y la de la recogida (D-427): recoger en la tienda de la zona de otro chofer también es entrar en su zona.
      ...(zonaRecogida ? { zonaRecogida } : {}),
      // Lo aprendido (D-834): quién suele llevar órdenes de esta tienda, este cliente, este sitio.
      ...(() => {
        if (!afinidadDe) return {};
        const tienda = recogidaLibre ? null : (tiendas.find((t) => igual(t.name, d.pickup_name))?.name ?? d.store);
        const a = afinidadDe({ tienda, cuenta: d.account, lat: d.delivery_lat, lng: d.delivery_lng });
        return a ? { afinidad: a } : {};
      })(),
    });
    fotos.push({ id: d.id, updated_at: d.updated_at, factura: d.invoice_num ?? null });
  }

  // Lo fijado solo vale si sigue teniendo sentido HOY: el chofer rutea, y la orden sigue en el plan.
  const enElPlan = new Set(ordenes.map((o) => o.id));
  const secuenciaFijada: NonNullable<Entrada["secuenciaFijada"]> = {};
  for (const [chofer, paradas] of Object.entries(datos.fijadas ?? {})) {
    const validas = ruteables.has(chofer) ? paradas.filter((p) => enElPlan.has(ordenDeLaParte(p.orden))) : [];
    if (validas.length) secuenciaFijada[chofer] = validas.map((p) => ({ orden: p.orden, tipo: p.tipo }));
  }
  // Los relevos del día (D-NEXT): el paso b que entra al plan y su paso a sin entregar, esté o no en el plan. Se miran ANTES
  // de apartar nada: un a en una ruta bloqueada o ya en camino también cuenta (no tendrá hora, y se avisa).
  const pasos = new Map<string, PasoParaElRelevo>([...datos.ordenes.map((d) => ({ ...d, order_no: d.order_no ?? null })), ...(datos.pasosDelRelevo ?? [])].map((d) => [d.id, d]));
  const relevos = paresDeRelevo([...pasos.values()]).filter((r) => enElPlan.has(r.paso));
  // Entregar antes lo que está de paso (D-464): «Armar rutas» lo lleva siempre, con la banda de siempre; el motor solo, no.
  const parametros: Parametros = { ...PARAMETROS_POR_DEFECTO, pesos: { ...pesosDeRuta(settings), ...(afinidadDe ? { historia: pesoHistoria } : {}) }, topeTardeAnchaMin: topeDeRetrasoMin(settings), ...opcionesDeReparto(settings), dePaso: TOLERANCIA_DE_PASO };
  return { entrada: { ordenes, choferes, matriz: {}, ...(Object.keys(secuenciaFijada).length ? { secuenciaFijada } : {}), ...(relevos.length ? { relevos } : {}) }, parametros, puntos, fotos, fuera, choferesFuera };
}

export interface FilaDeParada {
  driver_id: string; driver_name: string; seq: number; kind: "P" | "D"; delivery_id: string; order_ref: string; label: string; visit: number;
  place: string | null; lat: number | null; lng: number | null; window_start: number | null; window_end: number | null; is_hard: boolean;
  eta: number; etd: number; wait_min: number; service_min: number; late_min: number; load_after: number; leg_minutes: number; leg_miles: number; pinned: boolean;
}

/** Un plan del motor, como filas de `route_plan_stops`. */
export function filasDeParadas(plan: Pick<Plan, "rutas">, entrada: Pick<Entrada, "ordenes" | "choferes">, puntos: Readonly<Record<Punto, LatLng>>, tiendas: readonly NamedLocation[]): FilaDeParada[] {
  const ordenDe = new Map(entrada.ordenes.map((o) => [o.id, o]));
  const nombreDe = new Map(entrada.choferes.map((c) => [c.id, c.nombre]));
  // El sitio de la parada: la tienda del punto; en una recogida libre (223), el nombre tecleado en la orden.
  const lugar = (p: Punto, o: { nombreDeRecogida?: string | null } | undefined): string | null =>
    p.startsWith("tienda:") ? tiendas.find((s) => puntoDeTienda(s.name) === p)?.name ?? null
      : p.startsWith("recogida:") ? o?.nombreDeRecogida ?? null : null;
  return plan.rutas.flatMap((r) => r.paradas.map((p, seq): FilaDeParada => {
    const o = ordenDe.get(ordenDeLaParte(p.orden));
    const ventana = p.tipo === "D" ? o?.ventana ?? null : null;
    return {
      driver_id: r.chofer, driver_name: nombreDe.get(r.chofer) ?? "", seq, kind: p.tipo, delivery_id: ordenDeLaParte(p.orden), order_ref: p.orden,
      label: p.etiqueta, visit: p.visita, place: lugar(p.punto, o), lat: puntos[p.punto]?.lat ?? null, lng: puntos[p.punto]?.lng ?? null,
      window_start: ventana?.[0] ?? null, window_end: ventana?.[1] ?? null, is_hard: p.tipo === "D" && !!o?.estrecha,
      eta: p.llegada, etd: p.salida, wait_min: p.esperaMin, service_min: p.servicioMin, late_min: p.tardeMin, load_after: p.cargaAlSalir,
      leg_minutes: p.tramoMin, leg_miles: p.tramoMillas, pinned: p.fijada,
    };
  }));
}
