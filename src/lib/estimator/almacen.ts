import type { SupabaseClient } from "@supabase/supabase-js";
import type { EstimadoHallado, AprobacionEstado } from "./validar";
import {
  DEFAULT_DISPLAY_LEVEL, DEFAULT_SALUTATION, DISPLAY_LEVELS, SALUTATIONS, hoyLocal, resumenDeTotales,
  type Customer, type Delivery, type DisplayLevel, type QuoteDraft, type QuoteLine,
  tasaDeImpuesto, telefonoAlEscribir,
} from "./modelo";
import {
  aplicaAlcance, aplicaFiltro, cortaTanda, piesCuadradosPedidos, rangoDeTanda,
  type AlcanceDeLista, type Consulta, type CotizacionResumen, type FiltroDeCotizaciones,
} from "./lista-admin";
import { lineasConPriceMatch, marcaDeFila } from "./price-match";
import type { Asignacion, VendedorElegible } from "./vendedor-de-la-cotizacion";
import { soloActivos } from "@/lib/baja";

/**
 * Dónde se guardan las cotizaciones: `public.estimator_quotes` y `public.estimator_approvals`
 * (migración 148). Una interfaz con dos implementaciones —la base y el demo— para que la pantalla
 * sea la misma en las dos.
 *
 * **La pantalla tiene que funcionar sin la tabla**, igual que la prioridad funcionaba sin la 147: el
 * código llega a producción antes de que se aplique la migración. Si la tabla no está, buscar
 * devuelve `sinTabla` y la pantalla se queda en «se puede armar e imprimir, pero no guardar», y lo
 * dice. Cualquier OTRO error se enseña como error: confundir «no hay tabla» con «falló la red»
 * escondería una avería detrás de un aviso tranquilo.
 */

/**
 * `sinLead` (D-558): se guardó, pero SIN el enlace al lead, porque la columna `lead_id` (migración 175) aún no está.
 * El guardado no falla por eso: el código llega antes que la migración.
 */
export type Resultado<T> = { ok: true; valor: T; sinLead?: boolean; /** D-NEXT: guardada sin las notas internas (falta la 379). */ sinNotas?: boolean; /** D-876: la tienda con la que quedó al guardar. */ store?: string | null } | { ok: false; sinTabla: boolean; error: string; duplicado?: boolean };

export interface CotizacionGuardada {
  id: string;
  /** El lead del que salió (175, D-558), o null: no salió de un lead, o la 175 aún no está aplicada. */
  lead_id?: string | null;
  owner_id: string | null;
  owner_name: string | null;
  /** La tienda de la cotización (148: la del perfil del dueño al crearla, la pone el disparador). Sale en la hoja (D-451). */
  store: string | null;
  print_count: number;
  draft: QuoteDraft;
}

export interface AprobacionPendiente {
  approval_id: string;
  quote_id: string;
  estimate_num: string;
  requester_name: string | null;
  requested_at: string;
}

export interface AlmacenDeCotizaciones {
  buscar(num: string): Promise<Resultado<EstimadoHallado | null>>;
  cargar(quoteId: string): Promise<Resultado<CotizacionGuardada>>;
  /**
   * Nuevo si `quoteId` es null. Devuelve el id: sin id de vuelta, «guardado» sería una suposición. `leadId` (D-558)
   * solo cuenta al CREAR: el enlace al lead se pone una vez y una edición no lo manda (`filaNueva`).
   */
  guardar(quoteId: string | null, draft: QuoteDraft, leadId?: string | null, asignacion?: Partial<Asignacion>): Promise<Resultado<string>>;
  /** D-876: los vendedores activos (rol `sales`) con su tienda, para el desplegable del admin. */
  vendedores(): Promise<Resultado<VendedorElegible[]>>;
  pedirAprobacion(quoteId: string, approvalId: string | null): Promise<Resultado<AprobacionEstado>>;
  pendientes(): Promise<Resultado<AprobacionPendiente[]>>;
  decidir(approvalId: string, estado: "approved" | "denied"): Promise<Resultado<null>>;
  marcarImpresa(quoteId: string, printCount: number): Promise<Resultado<null>>;
  /**
   * La lista de cotizaciones (D-476; D-484: también para el no-admin, solo las suyas), filtradas y de la más reciente a
   * la más vieja, por tandas de `TANDA`. El `alcance` va EN LA CONSULTA: el no-admin pide `owner_id = su id`. La RLS de
   * la 148 le dejaría leer además las de su tienda y las que le aprobaron; la pantalla no las pide.
   */
  listarTodas(filtro: FiltroDeCotizaciones, tanda: number, alcance: AlcanceDeLista): Promise<Resultado<{ filas: CotizacionResumen[]; hayMas: boolean }>>;
}

/**
 * ¿Este error es «la 148 no está aplicada»? PostgREST dice PGRST205 (tabla) o PGRST202 (función)
 * cuando no la encuentra en su caché; Postgres, 42P01 / 42883. Solo esos.
 */
export function faltaLaTabla(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  return code === "PGRST205" || code === "PGRST202" || code === "42P01" || code === "42883";
}

/**
 * ¿Este error es «la 175 no está aplicada» (D-558)? Solo si la columna que falta es `lead_id`: PostgREST dice PGRST204
 * («Could not find the 'lead_id' column … in the schema cache») al escribirla, y Postgres 42703 («column
 * estimator_quotes.lead_id does not exist») al leerla. Otra columna que falte NO es esto, y se dice como error.
 */
export function faltaLaColumnaDelLead(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  return (code === "PGRST204" || code === "42703") && /\blead_id\b/.test(error.message ?? "");
}

/** ¿Falta la columna `internal_notes` (migración 379, D-NEXT)? Como `faltaLaColumnaDelLead`, solo si es esa columna. */
export function faltaLaColumnaDeNotas(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  return (code === "PGRST204" || code === "42703") && /\binternal_notes\b/.test(error.message ?? "");
}

type ErrorPg = { code?: string | null; message?: string | null } | null;
function fallo<T>(error: ErrorPg): Resultado<T> {
  return {
    ok: false,
    sinTabla: faltaLaTabla(error),
    duplicado: error?.code === "23505",
    error: error?.message ?? "error",
  };
}

// ---- de la fila al borrador y de vuelta ------------------------------------------------------

const texto = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Lee un `jsonb` que viene de la base sin fiarse de su forma: una fila vieja o tocada a mano no revienta la pantalla. */
export function borradorDeFila(fila: Record<string, unknown>): QuoteDraft {
  const c = (fila.customer ?? {}) as Record<string, unknown>;
  const d = (fila.delivery ?? {}) as Record<string, unknown>;
  const customer: Customer = {
    salutation: (SALUTATIONS as readonly string[]).includes(texto(c.salutation)) ? (c.salutation as Customer["salutation"]) : DEFAULT_SALUTATION,
    full_name: texto(c.full_name),
    // `last_name` / `last_name_edited` de las filas guardadas antes de D-432 se ignoran a propósito: el apellido que se
    // imprime sale del nombre completo, que sí se ve y se corrige en pantalla.
    company: texto(c.company),
    phone: telefonoAlEscribir(texto(c.phone)), // D-850: guardado como «956-555-0123», se abre en la forma única del hub.
    // `address` de las filas guardadas antes de D-451 se ignora: el campo se quitó («remove dirrecion en estimador»).
    // Al volver a guardar esa cotización, el `jsonb` del cliente ya no la lleva.
    // D-874 (245): el cliente elegido, si lo hay (solo entonces aparece la clave).
    ...(num(c.customer_id) !== null ? { customer_id: num(c.customer_id) } : {}),
  };
  // Antes de D-442 la dirección eran cuatro campos (calle, ciudad, estado, zip); se juntan en la línea de hoy para que
  // una cotización vieja se abra con su dirección escrita, lista para buscarla.
  const vieja = [texto(d.street), texto(d.city), [texto(d.state), texto(d.zip)].filter((x) => x.trim()).join(" ")]
    .map((x) => x.trim()).filter(Boolean).join(", ");
  const delivery: Delivery = {
    mode: d.mode === "delivery" ? "delivery" : "pickup",
    address: texto(d.address) || vieja,
    lat: num(d.lat), lng: num(d.lng),
    pin_source: d.pin_source === "manual" || d.pin_source === "geocoded" ? d.pin_source : null,
    store: texto(d.store),
    miles: num(d.miles),
    charge: num(d.charge),
  };
  const crudas = Array.isArray(fila.lines) ? (fila.lines as Record<string, unknown>[]) : [];
  const lines: QuoteLine[] = crudas.map((l, i) => {
    const comun = {
      id: texto(l.id) || `f${i}`,
      item_code: texto(l.item_code),
      internal_description: texto(l.internal_description),
      customer_category: texto(l.customer_category),
      customer_note: texto(l.customer_note),
      // «Price Match» (D-555): en el mismo `jsonb`; una línea vieja o sin marcar no trae las claves y sale sin marca.
      ...marcaDeFila(l),
    };
    if (l.kind === "unit") {
      return {
        kind: "unit", ...comun, quantity: num(l.quantity), unit: texto(l.unit) || "Lot",
        unit_price: num(l.unit_price), lower_unit_price: num(l.lower_unit_price),
      };
    }
    return {
      kind: "sf", ...comun,
      requested_sf: num(l.requested_sf), boxes: num(l.boxes), sf_per_box: num(l.sf_per_box), price_per_sf: num(l.price_per_sf),
      // El precio más bajo (D-442) va en el mismo `jsonb` de líneas; las filas de antes no lo traen y quedan sin descuento.
      lower_price_per_sf: num(l.lower_price_per_sf),
    };
  });
  const nivel = texto(fila.display_level);
  return {
    estimate_num: texto(fila.estimate_num),
    sales_ext: texto(fila.sales_ext),
    customer,
    delivery,
    lines,
    display_level: (DISPLAY_LEVELS as readonly string[]).includes(nivel) ? (nivel as DisplayLevel) : DEFAULT_DISPLAY_LEVEL,
    valid_through: texto(fila.valid_through) || hoyLocal(),
    project_summary: texto(fila.project_summary),
    internal_notes: texto(fila.internal_notes),
  };
}

/** Las columnas de la lista de todas: sin `delivery` (lleva la dirección) y con el dueño por su clave foránea. */
export const COLUMNAS_DE_LA_LISTA =
  "id, estimate_num, owner_id, store, customer, lines, print_count, printed_at, created_at, updated_at";

/**
 * De una fila de `estimator_quotes` (con el dueño embebido) a lo que lista la pestaña de todas. El total se calcula
 * aquí con las mismas reglas que la pantalla (`resumenDeTotales` sobre las líneas leídas con `borradorDeFila`): la
 * base no guarda el total, y guardarlo sería una segunda verdad que caduca con cada cambio de impuesto.
 */
export function resumenDeFila(fila: Record<string, unknown>): CotizacionResumen {
  const borrador = borradorDeFila(fila);
  const dueno = fila.owner as { full_name?: unknown } | { full_name?: unknown }[] | null | undefined;
  const nombre = Array.isArray(dueno) ? dueno[0]?.full_name : dueno?.full_name;
  const store = typeof fila.store === "string" && fila.store.trim() ? fila.store.trim() : null;
  return {
    id: String(fila.id ?? ""),
    estimate_num: borrador.estimate_num,
    owner_id: typeof fila.owner_id === "string" ? fila.owner_id : null,
    owner_name: typeof nombre === "string" && nombre.trim() ? nombre.trim() : null,
    store,
    customer_name: borrador.customer.full_name.trim(),
    sf: piesCuadradosPedidos(borrador.lines),
    // D-776: con la tasa de la tienda de la cotización (Mission 6.25 %).
    total: resumenDeTotales(borrador.lines, tasaDeImpuesto(store)).total,
    price_match_lines: lineasConPriceMatch(borrador.lines),
    print_count: num(fila.print_count) ?? 0,
    printed_at: typeof fila.printed_at === "string" ? fila.printed_at : null,
    created_at: typeof fila.created_at === "string" ? fila.created_at : "",
    updated_at: typeof fila.updated_at === "string" ? fila.updated_at : "",
  };
}

/**
 * Las columnas que el cliente escribe. **No** van `owner_id`, `prepared_by`, `store` ni las fechas:
 * esas las pone el disparador de la 148 con `auth.uid()`, y mandarlas sería invitar a la base a
 * creerse un dueño que dice el navegador.
 */
export function filaDeBorrador(d: QuoteDraft) {
  return {
    estimate_num: d.estimate_num.trim(),
    sales_ext: d.sales_ext.trim(),
    customer: d.customer,
    delivery: d.delivery,
    lines: d.lines,
    display_level: d.display_level,
    valid_through: d.valid_through,
    project_summary: d.project_summary,
    internal_notes: d.internal_notes,
  };
}

/** La fila sin las notas internas: para una base sin la 379, que rechazaría la fila entera. */
function sinNotasInternas<T extends { internal_notes?: string }>(f: T): Omit<T, "internal_notes"> {
  const { internal_notes: _fuera, ...resto } = f;
  void _fuera;
  return resto;
}

/**
 * La fila de una cotización NUEVA (D-558): la de siempre y, si sale de un lead, su `lead_id`. Sin lead, la clave ni
 * se manda: así una base sin la 175 la acepta igual. Una edición usa `filaDeBorrador` a secas y nunca toca el enlace.
 */
export function filaNueva(d: QuoteDraft, leadId: string | null | undefined) {
  return leadId ? { ...filaDeBorrador(d), lead_id: leadId } : filaDeBorrador(d);
}

/** Lo que `cargar` pide. Con la 175, también `lead_id`; sin ella, se vuelve a pedir sin esa columna. */
const COLUMNAS_DE_CARGAR =
  "id, owner_id, store, print_count, estimate_num, sales_ext, customer, delivery, lines, display_level, valid_through, project_summary";

// ---- la base -----------------------------------------------------------------------------------

export function almacenDeLaBase(supabase: SupabaseClient): AlmacenDeCotizaciones {
  return {
    async buscar(numero) {
      const { data, error } = await supabase.rpc("estimator_find_estimate", { p_num: numero.trim() });
      if (error) return fallo(error);
      const filas = (data ?? []) as EstimadoHallado[];
      return { ok: true, valor: filas[0] ?? null };
    },

    async cargar(quoteId) {
      const leer = (columnas: string) => supabase.from("estimator_quotes").select(columnas).eq("id", quoteId).maybeSingle();
      // Con las notas internas (379, D-NEXT) y el lead (175). Si falta alguna columna, se vuelve a pedir sin ella.
      let extra = ["lead_id", "internal_notes"];
      let { data, error } = await leer([COLUMNAS_DE_CARGAR, ...extra].join(", "));
      for (let i = 0; i < 2 && error; i++) {
        const quitar = faltaLaColumnaDelLead(error) ? "lead_id" : faltaLaColumnaDeNotas(error) ? "internal_notes" : null;
        if (!quitar || !extra.includes(quitar)) break;
        extra = extra.filter((c) => c !== quitar);
        ({ data, error } = await leer([COLUMNAS_DE_CARGAR, ...extra].join(", ")));
      }
      if (error) return fallo(error);
      if (!data) return { ok: false, sinTabla: false, error: "not visible" };
      const fila = data as unknown as Record<string, unknown>;
      return {
        ok: true,
        valor: {
          id: String(fila.id),
          lead_id: typeof fila.lead_id === "string" ? fila.lead_id : null,
          owner_id: (fila.owner_id as string | null) ?? null,
          owner_name: null,
          store: typeof fila.store === "string" && fila.store.trim() ? fila.store.trim() : null,
          print_count: num(fila.print_count) ?? 0,
          draft: borradorDeFila(fila),
        },
      };
    },

    async guardar(quoteId, draft, leadId, asignacion = {}) {
      // Una edición NUNCA manda `lead_id` (no se reenvía lo que la acción no cambia); una nueva, si sale de un lead.
      let fila: Partial<ReturnType<typeof filaNueva>> & Record<string, unknown> = quoteId ? filaDeBorrador(draft) : filaNueva(draft, leadId);
      // D-876: el dueño y la tienda que eligió el admin (`filaDeAsignacion`: vacía para el no-admin). Los guardas la base.
      const escribir = (f: Record<string, unknown>) => quoteId
        ? supabase.from("estimator_quotes").update({ ...f, ...asignacion }).eq("id", quoteId).select("id, store")
        : supabase.from("estimator_quotes").insert({ ...f, ...asignacion }).select("id, store");
      let { data, error } = await escribir(fila);
      let sinLead = false;
      let sinNotas = false;
      // Sin la 175 (D-558) o sin la 379 (notas internas, D-NEXT): PostgREST rechaza la fila entera ANTES de escribir
      // nada (PGRST204), así que se vuelve a mandar sin esa columna y se dice. La cotización no se pierde por eso.
      for (let i = 0; i < 2 && error; i++) {
        if ("lead_id" in fila && faltaLaColumnaDelLead(error)) {
          const { lead_id: _l, ...resto } = fila; void _l; fila = resto; sinLead = true;
        } else if ("internal_notes" in fila && faltaLaColumnaDeNotas(error)) {
          fila = sinNotasInternas(fila); sinNotas = true;
        } else break;
        ({ data, error } = await escribir(fila));
      }
      if (error) return fallo(error);
      // Un UPDATE que la RLS no deja pasar vuelve limpio con cero filas: eso NO es guardado.
      const vuelta = (data as { id: string; store?: string | null }[] | null)?.[0];
      const id = vuelta?.id;
      if (!id) return { ok: false, sinTabla: false, error: "0 rows" };
      // La tienda solo si la base la devolvió (undefined = no se sabe; la pantalla se queda con la elegida).
      const tienda = vuelta && "store" in vuelta ? { store: typeof vuelta.store === "string" && vuelta.store.trim() ? vuelta.store.trim() : null } : {};
      return { ok: true, valor: id, ...(sinLead ? { sinLead } : {}), ...(sinNotas && draft.internal_notes.trim() ? { sinNotas } : {}), ...tienda };
    },

    async vendedores() {
      // Como Clientes (`almacen.vendedores()`): perfiles con rol de vendedor, solo los que no están de baja.
      const { data, error } = await supabase.from("perfiles_publicos").select("id, full_name, store, left_at").eq("role", "sales").order("full_name");
      if (error) return fallo(error);
      const filas = soloActivos((data ?? []) as { id: string; full_name: string | null; store: string | null; left_at: string | null }[]);
      return { ok: true, valor: filas.map((p) => ({ id: p.id, full_name: p.full_name ?? "", store: p.store?.trim() || null })) };
    },

    async pedirAprobacion(quoteId, approvalId) {
      const q = approvalId
        ? supabase.from("estimator_approvals").update({ status: "pending" }).eq("id", approvalId).select("status")
        : supabase.from("estimator_approvals").insert({ quote_id: quoteId }).select("status");
      const { data, error } = await q;
      if (error) return fallo(error);
      const st = (data as { status: AprobacionEstado }[] | null)?.[0]?.status;
      if (!st) return { ok: false, sinTabla: false, error: "0 rows" };
      return { ok: true, valor: st };
    },

    async pendientes() {
      const { data, error } = await supabase.rpc("estimator_pending_approvals");
      if (error) return fallo(error);
      return { ok: true, valor: (data ?? []) as AprobacionPendiente[] };
    },

    async decidir(approvalId, estado) {
      const { data, error } = await supabase
        .from("estimator_approvals").update({ status: estado }).eq("id", approvalId).select("id");
      if (error) return fallo(error);
      if (!(data as unknown[] | null)?.length) return { ok: false, sinTabla: false, error: "0 rows" };
      return { ok: true, valor: null };
    },

    async marcarImpresa(quoteId, printCount) {
      const { data, error } = await supabase
        .from("estimator_quotes")
        .update({ print_count: printCount, printed_at: new Date().toISOString(), policy_ack_at: new Date().toISOString() })
        .eq("id", quoteId)
        .select("id");
      if (error) return fallo(error);
      if (!(data as unknown[] | null)?.length) return { ok: false, sinTabla: false, error: "0 rows" };
      return { ok: true, valor: null };
    },

    async listarTodas(filtro, tanda, alcance) {
      const { desde, hasta } = rangoDeTanda(tanda);
      const base = supabase.from("estimator_quotes").select(COLUMNAS_DE_LA_LISTA);
      // El filtro se aplica por la interfaz mínima (`Consulta`): con los genéricos de PostgREST, `tsc` se pierde (TS2589).
      const filtrada = aplicaFiltro(aplicaAlcance(base as unknown as Consulta, alcance), filtro) as unknown as typeof base;
      const { data, error } = await filtrada
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(desde, hasta);
      if (error) return fallo(error);
      // M1 (290): el nombre del dueño ya no viene por embed de `profiles` (la tabla quedó cerrada); se busca por la
      // vista pública `perfiles_publicos` y se inyecta como `owner.full_name` para que `resumenDeFila` no cambie.
      const filas = (data ?? []) as Record<string, unknown>[];
      const ids = [...new Set(filas.map((f) => f.owner_id).filter((x): x is string => typeof x === "string"))];
      let nombres = new Map<string, string | null>();
      if (ids.length) {
        const { data: ps } = await supabase.from("perfiles_publicos").select("id, full_name").in("id", ids);
        nombres = new Map(((ps ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));
      }
      return { ok: true, valor: cortaTanda(filas.map((f) => resumenDeFila({ ...f, owner: { full_name: nombres.get(f.owner_id as string) ?? null } }))) };
    },
  };
}

// ---- el catálogo del ERP, para autocompletar ---------------------------------------------------

export interface ProductoDelCatalogo {
  sku: string;
  name: string;
  size_in: string | null;
  sf_per_box: number | null;
  /** $/SF para la línea, o null si el precio del ERP no es por SF y no se puede convertir. */
  price_per_sf: number | null;
}

/**
 * Del precio del ERP a $/SF. `erp.products.price` va en la unidad de venta (`sell_unit`): por SF se
 * usa tal cual; por caja, entre los SF de la caja. Por pieza, bolsa o cubeta **no se inventa**: el
 * vendedor lo escribe.
 */
export function precioPorSf(price: number | null, sellUnit: string | null, sfPorCaja: number | null): number | null {
  if (price === null || !Number.isFinite(price)) return null;
  if (sellUnit === "sqft") return price;
  if (sellUnit === "box" && sfPorCaja !== null && sfPorCaja > 0) return Math.round((price / sfPorCaja) * 100) / 100;
  return null;
}

/** Escapa `%` y `_` para un `ilike` por prefijo: un código con guion bajo no debe ser comodín. */
export function prefijoIlike(codigo: string): string {
  return codigo.trim().replace(/[\\%_]/g, (c) => `\\${c}`) + "%";
}

/**
 * Busca por código en `erp.app_products` con el cliente del ERP. **Quien no tiene el módulo ERP
 * recibe cero filas** (la puerta restrictiva de la 066): no es un fallo, es que se escribe a mano.
 */
// El cliente del ERP va atado al esquema `erp` y el tipo lo lleva; aquí da igual cuál sea.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function buscarEnCatalogo(erp: SupabaseClient<any, any, any>, codigo: string): Promise<ProductoDelCatalogo[]> {
  if (!codigo.trim()) return [];
  const { data, error } = await erp
    .from("app_products")
    .select("sku, name, size_in, sf_per_box, price, sell_unit")
    .ilike("sku", prefijoIlike(codigo))
    .limit(8);
  if (error || !data) return [];
  return (data as { sku: string; name: string; size_in: string | null; sf_per_box: number | null; price: number | null; sell_unit: string | null }[])
    .map((p) => ({
      sku: p.sku, name: p.name, size_in: p.size_in, sf_per_box: p.sf_per_box,
      price_per_sf: precioPorSf(p.price, p.sell_unit, p.sf_per_box),
    }));
}
