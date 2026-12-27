import { codigoDeTiendaDelPerfil } from "./visibilidad";
import type { SupabaseClient } from "@supabase/supabase-js";
import { soloActivos } from "@/lib/baja";
import { creaUnaPorUna, type ResultadoDelAlta } from "./alta";
import { camposCambiados } from "./candado";
import { archivoDeLaBase, CUBO_DE_ARCHIVOS, MAX_BYTES_DE_ARCHIVO, rutaDeArchivo, type ArchivoDeCliente, type ClaseDeArchivo } from "./archivos";
import { sugerenciaDeLaBase, type Sugerencia } from "./empresas";
import { clienteDeLaBase, type Cliente, type Parche } from "./reglas";
import { clienteDeBusqueda } from "./vendedor-por-tienda";
import { cuerpoDePeticionDeTienda, cuerpoDeSolicitud, solicitudDeLaBase, type ModoDeTienda, type SolicitudDeCliente } from "./solicitud-de-cliente";
import { cuerpoDeEdicion, historialDeLaBase, nombraVendedores, vendedoresDelHistorial, type HistorialDeCliente } from "./edicion-como-solicitud";
import { leeTratos, type TratosLeidos } from "./tratos-de-la-base";
import { asociadoDeLaBase, pendienteDeLaBase, resultadoDeLaBase, type Asociado, type AsociacionPendiente, type EmpresaParaAsociar, type ResultadoDePropuesta } from "./asociaciones";
import { conVendedores, nombresDeVendedores, type Vendedor } from "./vendedores";
import type { Cambiadas } from "@/lib/al-volver";
import { trasladoDeLaBase, type ClienteDelTraslado } from "./traslado";
import { COLUMNAS_DE_NOTA, notaDeLaBase, type NotaInterna } from "./notas-internas";

/**
 * Dónde viven los clientes: `erp.customers` (migración 180). Una interfaz con dos implementaciones —la base y el
 * demo— para que la pantalla sea la misma en las dos.
 *
 * **Se lee y se escribe con la sesión de quien mira**, con el cliente del ERP (esquema `erp`): la política decide
 * (`has_customers_access()` para leer, `erp.customers_can_write()` para escribir). Un UPDATE que la política no deja
 * pasar NO es un error para PostgREST: vuelve con cero filas. Por eso cada escritura pide la fila de vuelta
 * (`.select()`), y «cero filas» se cuenta como «no se guardó» y se dice.
 *
 * Sin la 180 aplicada (el código llega antes que la migración) se devuelve `sinTabla` y la pantalla lo dice.
 */
export type Res<T> = { ok: true; valor: T } | { ok: false; sinTabla: boolean; sinPermiso: boolean; duplicado: boolean; error: string; /** Otra persona cambió la fila: así está ahora. No se escribió nada. */ conflicto?: Cliente };

/** D-NEXT (385): una tienda y si sus vendedores ven todos sus clientes. */
export type TiendaDeClientes = { id: string; name: string; reps_see_all_customers: boolean; /** D-NEXT (389): otras tiendas cuyos sin vendedor ven sus vendedores. Sin la 389, vacío. */ reps_see_unassigned_from?: string[] };

export interface AlmacenDeClientes {
  leer(): Promise<Res<Cliente[]>>;
  /** Con `abierta` (la fila que tenía la ficha) solo escribe si nadie la cambió desde entonces; si no, `conflicto` y no se pisa nada. */
  guardar(id: number, parche: Parche, abierta?: Cliente): Promise<Res<Cliente>>;
  crear(fila: Parche): Promise<Res<Cliente>>;
  /**
   * El alta en varias tiendas (D-664): una fila por tienda (`filasDelAlta`). La que choca (la cuenta ya existe en esa
   * tienda) no se crea y se dice cuál; las demás, sí. Si no se crea ninguna, el fallo de siempre.
   */
  crearVarias(filas: Parche[]): Promise<Res<ResultadoDelAlta>>;
  /** Migración 189: la cola «Decidir si se juntan», solo las pendientes. Sin la 189, `sinTabla`. */
  sugerencias(): Promise<Res<Sugerencia[]>>;
  /** Juntar las empresas de dos filas (`erp.junta_clientes`): UNA llamada; la base hace todo o nada. Luego se relee. */
  juntar(aId: number, bId: number): Promise<Res<string>>;
  /** «No son la misma» (`erp.rechaza_sugerencia_de_clientes`): no se vuelve a proponer. */
  rechazar(sugerenciaId: number): Promise<Res<null>>;
  /** D-672 (195): los archivos de una fila (una tienda). Sin la 195, `sinTabla`. */
  archivos(clienteId: number): Promise<Res<ArchivoDeCliente[]>>;
  /** Sube el fichero al cubo y apunta su fila; si apuntarla falla, el fichero se quita (no queda huérfano). */
  subirArchivo(clienteId: number, fichero: File, clase: ClaseDeArchivo): Promise<Res<ArchivoDeCliente>>;
  /** Quita la fila y el fichero. */
  quitarArchivo(a: ArchivoDeCliente): Promise<Res<null>>;
  /** Un enlace para abrirlo (firmado, una hora). */
  enlaceDeArchivo(a: ArchivoDeCliente): Promise<Res<string>>;
  /** D-683 (198): los vendedores del hub (perfiles con rol `sales`), para el desplegable y para poner nombre a `rep_id`. */
  vendedores(): Promise<Res<Vendedor[]>>;
  /** D-684: pone el vendedor (null = libre) a muchas filas de golpe; devuelve cuántas cambió la base. */
  asignarVendedor(ids: readonly number[], repId: string | null): Promise<Res<number>>;
  /** D-685: el mismo parche a muchas filas de golpe (la barra de lo elegido); devuelve cuántas cambió la base. */
  guardarVarios(ids: readonly number[], parche: Parche): Promise<Res<number>>;
  /**
   * D-740 (215): la búsqueda a nivel de toda la empresa, saltando la política de la fila, con pocas columnas (sin
   * teléfonos, correos ni direcciones). Para el vendedor, que en su lista solo tiene su tienda y los suyos.
   */
  buscarEnTodaLaEmpresa(q: string): Promise<Res<Cliente[]>>;
  /** D-743 (216): el alta de vendedor y gerente es una solicitud; el admin la aprueba (crea las filas) o la rechaza. */
  solicitarAlta(parche: Parche, tiendas: readonly string[]): Promise<Res<SolicitudDeCliente>>;
  /** Las solicitudes que la política deja ver: las suyas, o todas si es admin. Con el nombre de quien pidió. */
  solicitudes(): Promise<Res<SolicitudDeCliente[]>>;
  /** Cuáles esperan decisión, como «id:estado»: para saber, al volver a la ventana, si hay que releerlas. El demo no la tiene. */
  solicitudesAbiertas?(): Promise<Res<string[]>>;
  /** Las filas tocadas desde esa hora y cuántas ve ahora quien mira: la relectura barata al volver. El demo no la tiene. */
  cambiados?(desde: string): Promise<Res<Cambiadas<Cliente>>>;
  aprobarSolicitud(id: number): Promise<Res<number[]>>;
  rechazarSolicitud(id: number, nota: string): Promise<Res<null>>;
  /** D-780 (221): la edición de vendedor y gerente es una solicitud (solo lo que cambia, con lo que había y el porqué). */
  solicitarEdicion(cliente: Cliente, parche: Parche, nota: string): Promise<Res<SolicitudDeCliente>>;
  /** D-865 (242): ¿tiene la base «Revisar» y la corrección de solicitudes? Sin la 242, la pantalla las esconde. */
  revisionDeSolicitudes(): Promise<boolean>;
  /** D-865 (242): «Revisar»: en espera, con la nota de qué hay que comprobar (`erp.revisa_solicitud_de_cliente`). */
  revisarSolicitud(id: number, nota: string): Promise<Res<null>>;
  /** D-865 (242): guarda en la solicitud lo que corrigió el admin (`erp.corrige_solicitud_de_cliente`); aprobar lo aplica. */
  corregirSolicitud(id: number, payload: Record<string, unknown>): Promise<Res<null>>;
  /** El admin aplica la edición pedida (`erp.aprueba_edicion_de_cliente`), con nota opcional. */
  aprobarEdicion(id: number, nota: string): Promise<Res<null>>;
  /** D-NEXT (429): «pedir otra tienda» como solicitud de cliente (clase 'tienda'); aprobarla copia la fila a esa tienda. */
  solicitarTienda?(cliente: Cliente, tienda: string, modo: ModoDeTienda, nota: string): Promise<Res<SolicitudDeCliente>>;
  /** D-NEXT (429): marca (o quita) «capturada en QuickBooks» en una solicitud aprobada (`erp.marca_capturada_en_qb`). */
  marcarCapturadaEnQb?(id: number, valor: boolean): Promise<Res<null>>;
  /** El historial de una fila (`erp.customer_history`), lo más nuevo primero. Sin la 221, `sinTabla`. */
  historial(clienteId: number): Promise<Res<HistorialDeCliente[]>>;
  /** D-874 (245): el historial principal: las órdenes de Entregas y las cotizaciones del Quote Builder de esta fila. */
  tratos(cliente: Pick<Cliente, "id" | "account">): Promise<Res<TratosLeidos>>;
  /** D-884 (249): las empresas asociadas a una («En asociación con»). Sin la 249, `sinTabla`. Opcional: los dobles de
   *  las pruebas no la tienen y la ficha entonces no pinta la sección. */
  asociados?(companyId: string): Promise<Res<Asociado[]>>;
  /** D-884 (249): asocia dos empresas (solo quien edita directo; la RLS lo exige). */
  asociar?(companyA: string, companyB: string): Promise<Res<null>>;
  /** D-884 (249): quita un par por su id. */
  desasociar?(parId: number): Promise<Res<null>>;
  /** D-884 (249): las filas de una empresa que quien mira puede ver (para abrir una asociada en una tarjeta). */
  filasDeEmpresa?(companyId: string): Promise<Res<Cliente[]>>;
  /** D-886 (250): el buscador de asociaciones; el no admin solo recibe empresas de sus tiendas. */
  buscarParaAsociar?(q: string): Promise<Res<EmpresaParaAsociar[]>>;
  /** Las tiendas (códigos) en las que busca el no admin: su tienda y `visible_stores` (`erp.mis_tiendas_de_clientes`). */
  misTiendasParaAsociar?(): Promise<Res<string[]>>;
  /** D-NEXT (385): las tiendas con su ajuste «el vendedor ve toda la tienda» (`erp.tiendas_de_clientes`). */
  tiendasDeClientes?(): Promise<Res<TiendaDeClientes[]>>;
  /** D-NEXT (385): lo cambia el admin (`erp.fija_reps_ven_todos_los_clientes`). */
  fijaRepsVenTodo?(tienda: string, valor: boolean): Promise<Res<null>>;
  /** D-886 (250): añade y quita varias de una vez. El admin aplica; los demás crean solicitudes por aprobar. */
  proponerAsociaciones?(clienteId: number, add: readonly string[], remove: readonly number[], nota: string): Promise<Res<ResultadoDePropuesta>>;
  /** D-886 (250): las propuestas abiertas de una empresa («pendiente de aprobación»). */
  asociacionesPendientes?(companyId: string): Promise<Res<AsociacionPendiente[]>>;
  /** D-886 (250): el admin aprueba una solicitud de asociación (la aplica). Rechazar es `rechazarSolicitud`. */
  aprobarAsociacion?(id: number, nota: string): Promise<Res<null>>;
  /** D-NEXT (438): mis cuentas de la tienda de la que me fui, con los días que quedan. Sin la 438, `sinTabla`. */
  clientesDelTraslado?(): Promise<Res<Map<number, ClienteDelTraslado>>>;
  /** D-NEXT (427): las notas internas de una fila (`erp.customer_notes`), con el nombre de quien escribió. Sin la 427, `sinTabla`. */
  notas?(clienteId: number): Promise<Res<NotaInterna[]>>;
  /** D-NEXT (427): agrega una nota; autor y fecha los pone la base. */
  agregarNota?(clienteId: number, texto: string): Promise<Res<NotaInterna>>;
}

/** ¿Es «la 180 no está aplicada»? PGRST205 (tabla) de PostgREST; 42P01 de Postgres. Solo esos. */
export function faltaLaTabla(error: { code?: string | null } | null | undefined): boolean {
  const code = error?.code ?? "";
  return code === "PGRST205" || code === "42P01";
}

/** ¿La base dijo que no por permisos? 42501 es insufficient_privilege (también lo que lanza una política RLS al escribir). */
export function esSinPermiso(error: { code?: string | null; message?: string } | null | undefined): boolean {
  const code = error?.code ?? "";
  return code === "42501" || /row-level security|permission denied/i.test(error?.message ?? "");
}

/** Las columnas que la pantalla usa. */
export const COLUMNAS =
  "id, store, account, unified_account, house_no, added_batch, qb_status, activity_status, status_store, status_group, " +
  "history_store, history_group, crm_type_store, crm_type_group, associated_with, rep_history, rep_qb, rep_store, contact_name, contact_title, address, phone, email, " +
  "credit_limit, euler_limit, terms, account_no, notes, updated_at, updated_by, archived_at, archived_reason, company_id, contacts, tax_terms, website, socials, rep_id, created_by, rep2_id, rep2_store";

/** Las tres de la 182 (CRM). El código llega antes que la migración: si la base aún no las tiene, se lee sin ellas. */
export const COLUMNAS_DE_LA_182 = ["crm_type_store", "crm_type_group", "associated_with"] as const;
/** La de la 189 (la empresa). Igual: si la base aún no la tiene, se lee sin ella y cada fila es su propia empresa. */
export const COLUMNAS_DE_LA_189 = ["company_id"] as const;
/** La de la 193 (los contactos, D-668). Sin ella, los contactos salen de las cuatro columnas de antes (`contactosDe`). */
export const COLUMNAS_DE_LA_193 = ["contacts"] as const;
/** Las de la 195 (D-672): los impuestos de la tienda y el sitio web. Sin ella llegan como null. */
export const COLUMNAS_DE_LA_195 = ["tax_terms", "website"] as const;
/** La de la 197 (D-682): las redes sociales. Sin ella llega como null. */
export const COLUMNAS_DE_LA_197 = ["socials"] as const;
/** La de la 198 (D-683): el vendedor. Sin ella llega como null. */
export const COLUMNAS_DE_LA_198 = ["rep_id"] as const;
/** Las de la 382 (D-NEXT): el segundo vendedor de comisión y sus iniciales. Sin ella llegan como null. */
export const COLUMNAS_DE_LA_382 = ["rep2_id", "rep2_store"] as const;
const sin = (fuera: readonly string[]) => COLUMNAS.split(",").map((c) => c.trim()).filter((c) => !fuera.includes(c)).join(", ");
export const COLUMNAS_SIN_382 = sin(COLUMNAS_DE_LA_382);
export const COLUMNAS_SIN_198 = sin([...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);
export const COLUMNAS_SIN_197 = sin([...COLUMNAS_DE_LA_197, ...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);
export const COLUMNAS_SIN_195 = sin([...COLUMNAS_DE_LA_195, ...COLUMNAS_DE_LA_197, ...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);
export const COLUMNAS_SIN_193 = sin([...COLUMNAS_DE_LA_193, ...COLUMNAS_DE_LA_195, ...COLUMNAS_DE_LA_197, ...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);
export const COLUMNAS_SIN_189 = sin([...COLUMNAS_DE_LA_189, ...COLUMNAS_DE_LA_193, ...COLUMNAS_DE_LA_195, ...COLUMNAS_DE_LA_197, ...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);
export const COLUMNAS_SIN_182 = sin([...COLUMNAS_DE_LA_182, ...COLUMNAS_DE_LA_189, ...COLUMNAS_DE_LA_193, ...COLUMNAS_DE_LA_195, ...COLUMNAS_DE_LA_197, ...COLUMNAS_DE_LA_198, ...COLUMNAS_DE_LA_382]);

/** ¿«La 182 no está aplicada»? 42703 es undefined_column (Postgres); PGRST204 es lo mismo dicho por PostgREST. Solo esos. */
export function faltaLa182(error: { code?: string | null } | null | undefined): boolean {
  const code = error?.code ?? "";
  return code === "42703" || code === "PGRST204";
}

/**
 * Una lectura con respaldo: con las columnas de hoy, y si la base dice que una no existe, otra vez sin las de la 382
 * (`rep2_id`, `rep2_store`), luego sin la de la 198
 * (`rep_id`), luego sin la de la 197
 * (`socials`), luego sin las de la 195, luego sin la de la 193
 * (`contacts`: salen de las cuatro de antes), luego también sin la de la 189 (`company_id`: cada fila, su empresa), y si
 * aún falta, también sin las tres de la 182 (llegan como null). Así la lista no se queda en blanco el rato entre el
 * deploy y la migración. Una escritura con `.select(cols)` falla ENTERA si una columna pedida no existe (no escribe
 * nada), así que también se puede repetir así; la que ESCRIBE `contacts` sin la 193 falla las cuatro veces y se dice.
 */
export async function leeConRespaldo<T>(consulta: (columnas: string) => PromiseLike<{ data: T; error: { code?: string | null; message: string } | null }>) {
  let r = await consulta(COLUMNAS);
  for (const cols of [COLUMNAS_SIN_382, COLUMNAS_SIN_198, COLUMNAS_SIN_197, COLUMNAS_SIN_195, COLUMNAS_SIN_193, COLUMNAS_SIN_189, COLUMNAS_SIN_182]) {
    if (!(r.error && faltaLa182(r.error))) return r;
    r = await consulta(cols);
  }
  return r;
}

/**
 * D-NEXT (432): la vista de lectura de los clientes. Trae las mismas columnas que `erp.customers`, pero las de «Crédito y
 * términos» (`terms`, `credit_limit`, `euler_limit`, `account_no`, `tax_terms`) llegan en null a quien no puede verlas
 * (el vendedor). En la tabla esas cinco ya no se pueden leer con sesión, así que TODA lectura de fichas pasa por aquí y
 * una escritura solo pide de vuelta el `id`.
 */
export const VISTA_DE_CLIENTES = "customers_ficha";
/** D-NEXT (432): las solicitudes, sin las claves de crédito dentro de `payload` / `before` / `payload_original` para el vendedor. */
export const VISTA_DE_SOLICITUDES = "customer_requests_ficha";

/** Lee fichas por la vista de la 432; sin ella (el código llega antes que la migración), por la tabla, como antes. */
export async function leeFichas<T>(consulta: (tabla: string, columnas: string) => PromiseLike<{ data: T; error: { code?: string | null; message: string } | null }>) {
  const r = await consulta(VISTA_DE_CLIENTES, COLUMNAS);
  if (!(r.error && faltaLaTabla(r.error))) return r;
  return leeConRespaldo((cols) => consulta("customers", cols));
}

/** Las columnas de una solicitud de cliente (216) y, desde la 221, su clase, la fila, lo que había y la nota. */
export const COLUMNAS_DE_SOLICITUD_216 = "id, requested_by, stores, payload, status, created_at, decided_at, decision_note, created_ids";
export const COLUMNAS_DE_SOLICITUD = COLUMNAS_DE_SOLICITUD_216 + ", kind, customer_id, before, note";
/** D-865 (242): la nota de «Revisar» y lo que mandó quien pidió si el admin lo corrigió. */
export const COLUMNAS_DE_SOLICITUD_242 = COLUMNAS_DE_SOLICITUD + ", review_note, reviewed_at, payload_original, corrected_at";
/** D-NEXT (429): la marca «capturada en QuickBooks». */
export const COLUMNAS_DE_SOLICITUD_429 = COLUMNAS_DE_SOLICITUD_242 + ", qb_entered_at, qb_entered_by";
/** D-NEXT (432): lo que una solicitud recién escrita devuelve: sin las tres jsonb, que con sesión solo se leen por la vista. */
export const COLUMNAS_AL_PEDIR = "id, requested_by, stores, status, created_at, decided_at, decision_note, created_ids, kind, customer_id, note";
/** Las columnas del historial (221). */
export const COLUMNAS_DE_HISTORIAL = "id, customer_id, at, by, kind, before, after, note, request_id, requested_by, decision_note";

/** Las tablas, para lo que no toca crédito: contar filas y mirar el estado de una solicitud. */
const TABLA_DE_CLIENTES = "customers";
const TABLA_DE_SOLICITUDES = "customer_requests";
/** Una solicitud espera decisión, o ya la tiene (216, 242). */
const ABIERTAS: readonly string[] = ["pending", "review"];
const DECIDIDAS: readonly string[] = ["approved", "rejected"];

/** PostgREST corta en 1.000 filas por petición: se pagina hasta que una página venga corta. */
export const PAGINA = 1000;
export const MAX_PAGINAS = 20;

/** La clave natural (tienda + cuenta) ya existe: 23505 es unique_violation. */
export function esDuplicado(error: { code?: string | null } | null | undefined): boolean {
  return (error?.code ?? "") === "23505";
}

const fallo = (error: { code?: string | null; message: string }): Res<never> =>
  ({ ok: false, sinTabla: faltaLaTabla(error), sinPermiso: esSinPermiso(error), duplicado: esDuplicado(error), error: error.message });

/** Otra persona guardó antes: la fila como está ahora, para enseñarla y guardar encima solo si quien escribe lo decide. */
export const enConflicto = (ahora: Cliente): Res<never> => ({ ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "changed by someone else", conflicto: ahora });
/** Cero filas de vuelta: la política no dejó pasar la escritura (o la fila ya no existe). PostgREST no lo cuenta como error. */
const sinFila = (): Res<never> => ({ ok: false, sinTabla: false, sinPermiso: true, duplicado: false, error: "not saved: no row came back" });

// El cliente del ERP (esquema `erp`): su tipo lleva el esquema, y el de Entregas no vale.
export function almacenDeLaBase(sb: SupabaseClient<any, "erp", "erp">): AlmacenDeClientes {
  // D-683: los nombres de los vendedores, una vez; cada fila que vuelve de la base sale con el suyo (`rep_name`).
  // Entran TODOS los vendedores, también los que ya se fueron (D-707), y quien lleva un cliente sin ser hoy vendedor.
  const nombres = new Map<string, string>();
  let leidos = false;
  const buscados = new Set<string>();
  const conNombres = async <T extends Pick<Cliente, "rep_id"> & { rep2_id?: string | null }>(filas: T[]) => {
    if (!leidos) await almacen.vendedores();
    const faltan = [...new Set(filas.flatMap((f) => [f.rep_id, f.rep2_id]))].filter((id): id is string => !!id && !nombres.has(id) && !buscados.has(id));
    if (leidos && faltan.length) {
      const r = await nombresPorId(faltan);
      // A quien no tiene nombre no se le vuelve a preguntar; si falló la lectura, sí.
      if (r) for (const id of faltan) { buscados.add(id); if (r[id]) nombres.set(id, r[id]!); }
    }
    return conVendedores(filas, nombres);
  };
  /** El nombre de cada persona por su id (un nombre vacío no entra). null si la lectura falla. */
  const nombresPorId = async (ids: readonly string[]): Promise<Record<string, string> | null> => {
    const mapa = new Map<string, string>();
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await sb.schema("public").from("perfiles_publicos").select("id, full_name").in("id", ids.slice(i, i + 100) as string[]);
        if (error) return null;
        for (const [id, n] of nombresDeVendedores((data ?? []) as { id: string; full_name: string | null }[])) mapa.set(id, n);
      }
    } catch { return null; }
    return Object.fromEntries(mapa);
  };
  // D-NEXT (427): el nombre de quien escribió cada nota.
  const nombraAutores = async (notas: NotaInterna[]) => {
    const ids = [...new Set(notas.map((n) => n.created_by).filter((x): x is string => !!x))];
    if (!ids.length) return;
    try {
      const { data: perfiles } = await sb.schema("public").from("perfiles_publicos").select("id, full_name").in("id", ids);
      const nombre = new Map(((perfiles ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));
      for (const n of notas) n.created_by_name = n.created_by ? nombre.get(n.created_by) ?? null : null;
    } catch { /* sin nombres */ }
  };
  /** D-NEXT (432): las filas recién escritas, releídas por la vista (la tabla ya no devuelve crédito a nadie con sesión). */
  const relee = async (ids: readonly number[]) => {
    const { data, error } = await leeFichas((tabla, cols) => sb.from(tabla).select(cols).in("id", ids as number[]));
    const filas = new Map(((data ?? []) as unknown as Record<string, unknown>[]).map(clienteDeLaBase).map((c) => [c.id, c]));
    return { filas, error };
  };
  /** Lo creado ya está en la base: si releerlo falla, se devuelve con lo que se mandó y su id (decir «falló» haría crearlo dos veces). */
  const creadas = async (mandadas: readonly Parche[], devueltas: readonly { id: unknown }[]): Promise<Cliente[]> => {
    const ids = devueltas.map((d) => Number(d.id));
    const { filas } = await relee(ids);
    return ids.map((id, i) => filas.get(id) ?? clienteDeLaBase({ ...(mandadas[i] as Record<string, unknown>), id }));
  };
  /** Escribe una solicitud. Lo pedido ya se sabe (es lo que se manda): de vuelta solo lo que pone la base. */
  const pide = async (cuerpo: Record<string, unknown>): Promise<Res<SolicitudDeCliente>> => {
    const { data, error } = await sb.from("customer_requests").insert(cuerpo).select(COLUMNAS_AL_PEDIR).maybeSingle();
    if (error) return fallo(error);
    if (!data) return sinFila();
    return { ok: true, valor: solicitudDeLaBase({ ...cuerpo, ...(data as unknown as Record<string, unknown>) }) };
  };
  const almacen: AlmacenDeClientes = {
    async leer() {
      const todos: Cliente[] = [];
      for (let p = 0; p < MAX_PAGINAS; p++) {
        const { data, error } = await leeFichas((tabla, cols) => sb.from(tabla).select(cols).order("account").order("id").range(p * PAGINA, (p + 1) * PAGINA - 1));
        if (error) return fallo(error);
        for (const f of data ?? []) todos.push(clienteDeLaBase(f as unknown as Record<string, unknown>));
        if ((data ?? []).length < PAGINA) break;
      }
      return { ok: true, valor: await conNombres(todos) };
    },
    async buscarEnTodaLaEmpresa(q) {
      const { data, error } = await sb.rpc("busca_clientes_en_toda_la_empresa", { p_q: q });
      if (error) return fallo(error);
      return { ok: true, valor: await conNombres(((data ?? []) as Record<string, unknown>[]).map(clienteDeBusqueda)) };
    },
    async solicitarAlta(parche, tiendas) {
      return pide(cuerpoDeSolicitud(parche, tiendas));
    },
    async solicitudes() {
      // Sin la 221 (el código llega antes que la migración), las columnas de la 216.
      // Primero TODAS las que esperan decisión, por páginas; aparte, las últimas 500 decididas. Juntas y con el tope de 500,
      // las aprobadas (que ordenan antes) dejaban fuera a las pendientes.
      const lee = (estados: readonly string[], desde: number, hasta: number) => (cols: string, tabla = "customer_requests") =>
        sb.from(tabla).select(cols).in("status", estados as string[]).order("created_at", { ascending: false }).order("id", { ascending: false }).range(desde, hasta);
      const consulta = lee(ABIERTAS, 0, PAGINA - 1);
      let conQue: [string, string?] = [COLUMNAS_DE_SOLICITUD_429, VISTA_DE_SOLICITUDES];
      const prueba = (cols: string, tabla?: string) => { conQue = [cols, tabla]; return consulta(cols, tabla); };
      // Y sin la 242, sin sus columnas.
      // Y sin la 429, sin la marca de QuickBooks.
      // D-NEXT (432): por la vista; sin la 432, por la tabla.
      let r = await prueba(COLUMNAS_DE_SOLICITUD_429, VISTA_DE_SOLICITUDES);
      if (r.error && faltaLaTabla(r.error)) r = await prueba(COLUMNAS_DE_SOLICITUD_429);
      if (r.error && faltaLa182(r.error)) r = await prueba(COLUMNAS_DE_SOLICITUD_242);
      if (r.error && faltaLa182(r.error)) r = await prueba(COLUMNAS_DE_SOLICITUD);
      if (r.error && faltaLa182(r.error)) r = await prueba(COLUMNAS_DE_SOLICITUD_216);
      if (r.error) return fallo(r.error);
      const crudas = [...((r.data ?? []) as unknown as Record<string, unknown>[])];
      for (let p = 1; p < MAX_PAGINAS && crudas.length === p * PAGINA; p++) {
        const mas = await lee(ABIERTAS, p * PAGINA, (p + 1) * PAGINA - 1)(...conQue);
        if (mas.error) return fallo(mas.error);
        crudas.push(...((mas.data ?? []) as unknown as Record<string, unknown>[]));
      }
      const decididas = await lee(DECIDIDAS, 0, 499)(...conQue);
      if (decididas.error) return fallo(decididas.error);
      // Una que se decidió entre las dos lecturas sale en ambas: vale la decidida.
      const porId = new Map([...crudas, ...((decididas.data ?? []) as unknown as Record<string, unknown>[])].map((f) => [Number(f.id), f]));
      const filas = [...porId.values()].map(solicitudDeLaBase);
      // Los nombres: quien pidió, quien la capturó y los vendedores que salen en lo pedido. Si no se pueden leer, se dice que no se saben.
      const deVendedor = (f: SolicitudDeCliente) => [f.payload, f.before, f.payload_original].flatMap((x) => [x?.rep_id, x?.rep2_id]).filter((x): x is string => typeof x === "string" && x !== "");
      const ids = [...new Set(filas.flatMap((f) => [f.requested_by, f.qb_entered_by ?? "", ...deVendedor(f)]).filter(Boolean))];
      const nombre = await nombresPorId(ids);
      if (nombre) for (const f of filas) {
        f.requested_name = nombre[f.requested_by] ?? null;
        if (f.qb_entered_by) f.qb_entered_name = nombre[f.qb_entered_by] ?? null;
        f.nombres_de_vendedor = Object.fromEntries(deVendedor(f).filter((id) => nombre[id]).map((id) => [id, nombre[id]!]));
      }
      return { ok: true, valor: filas };
    },
    async solicitudesAbiertas() {
      // Solo id y estado, de la tabla: ni crédito ni jsonb, y vale igual con la 432 que sin ella.
      const { data, error } = await sb.from(TABLA_DE_SOLICITUDES).select("id, status").in("status", ABIERTAS as string[]).order("id").range(0, PAGINA - 1);
      if (error) return fallo(error);
      return { ok: true, valor: ((data ?? []) as { id: number; status: string }[]).map((f) => `${f.id}:${f.status}`) };
    },
    async cambiados(desde) {
      const [r, n] = await Promise.all([
        leeFichas((tabla, cols) => sb.from(tabla).select(cols).gte("updated_at", desde).order("updated_at").range(0, PAGINA - 1)),
        sb.from(TABLA_DE_CLIENTES).select("id", { count: "exact", head: true }),
      ]);
      const error = r.error ?? n.error;
      if (error) return fallo(error);
      const filas = ((r.data ?? []) as unknown as Record<string, unknown>[]).map(clienteDeLaBase);
      return { ok: true, valor: { filas: await conNombres(filas), total: n.count ?? -1, completa: filas.length < PAGINA } };
    },
    async aprobarSolicitud(id) {
      const { data, error } = await sb.rpc("aprueba_solicitud_de_cliente", { p_id: id });
      if (error) return fallo(error);
      return { ok: true, valor: Array.isArray(data) ? data.map(Number) : [] };
    },
    async rechazarSolicitud(id, nota) {
      const { error } = await sb.rpc("rechaza_solicitud_de_cliente", { p_id: id, p_nota: nota || null });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async revisionDeSolicitudes() {
      // Sin la 242 la columna no existe (42703): ni «Revisar» ni corregir. Cualquier otro fallo, tampoco: mejor esconder.
      const mira = (tabla: string) => sb.from(tabla).select("id, review_note, payload_original").range(0, 0);
      let { error } = await mira(VISTA_DE_SOLICITUDES);
      if (error && faltaLaTabla(error)) ({ error } = await mira("customer_requests"));
      return !error;
    },
    async revisarSolicitud(id, nota) {
      const { error } = await sb.rpc("revisa_solicitud_de_cliente", { p_id: id, p_nota: nota });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async corregirSolicitud(id, payload) {
      const { error } = await sb.rpc("corrige_solicitud_de_cliente", { p_id: id, p_payload: payload });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async solicitarEdicion(cliente, parche, nota) {
      return pide(cuerpoDeEdicion(cliente, parche, nota));
    },
    async solicitarTienda(cliente, tienda, modo, nota) {
      return pide(cuerpoDePeticionDeTienda(cliente, tienda, modo, nota));
    },
    async marcarCapturadaEnQb(id, valor) {
      const { error } = await sb.rpc("marca_capturada_en_qb", { p_id: id, p_valor: valor });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async aprobarEdicion(id, nota) {
      const { error } = await sb.rpc("aprueba_edicion_de_cliente", { p_id: id, p_nota: nota || null });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async notas(clienteId) {
      const { data, error } = await sb.from("customer_notes").select(COLUMNAS_DE_NOTA).eq("customer_id", clienteId).order("created_at", { ascending: false }).range(0, 499);
      if (error) return fallo(error);
      const filas = ((data ?? []) as unknown as Record<string, unknown>[]).map(notaDeLaBase);
      await nombraAutores(filas);
      return { ok: true, valor: filas };
    },
    async agregarNota(clienteId, texto) {
      const { data, error } = await sb.from("customer_notes").insert({ customer_id: clienteId, body: texto }).select(COLUMNAS_DE_NOTA).maybeSingle();
      if (error) return fallo(error);
      if (!data) return sinFila();
      const nota = notaDeLaBase(data as unknown as Record<string, unknown>);
      await nombraAutores([nota]);
      return { ok: true, valor: nota };
    },
    async historial(clienteId) {
      const { data, error } = await sb.from("customer_history").select(COLUMNAS_DE_HISTORIAL).eq("customer_id", clienteId).order("at", { ascending: false }).range(0, 199);
      if (error) return fallo(error);
      const filas = ((data ?? []) as unknown as Record<string, unknown>[]).map(historialDeLaBase);
      const ids = [...new Set(filas.flatMap((f) => [f.by, f.requested_by, ...vendedoresDelHistorial(f)]).filter((x): x is string => !!x))];
      if (ids.length) {
        try {
          const { data: perfiles } = await sb.schema("public").from("perfiles_publicos").select("id, full_name").in("id", ids);
          const nombre = new Map(((perfiles ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));
          for (const f of filas) { f.by_name = f.by ? nombre.get(f.by) ?? null : null; f.requested_name = f.requested_by ? nombre.get(f.requested_by) ?? null : null; }
          // D-874: el vendedor del cambio, con su nombre en vez del uuid.
          for (const f of filas) nombraVendedores(f, (id) => nombre.get(id) ?? null);
        } catch { /* sin nombres */ }
      }
      return { ok: true, valor: filas };
    },
    async asociados(companyId) {
      const { data, error } = await sb.rpc("asociados_de_la_empresa", { p_company: companyId });
      // Sin la 249: ni la función (PGRST202 / 42883) ni la tabla.
      if (error) return { ...fallo(error), sinTabla: faltaLaTabla(error) || error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: ((data ?? []) as Record<string, unknown>[]).map(asociadoDeLaBase) };
    },
    async asociar(companyA, companyB) {
      const { error } = await sb.from("customer_associations").insert({ company_a: companyA, company_b: companyB });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async desasociar(parId) {
      const { data, error } = await sb.from("customer_associations").delete().eq("id", parId).select("id");
      if (error) return fallo(error);
      if (!data?.length) return sinFila();
      return { ok: true, valor: null };
    },
    async buscarParaAsociar(q) {
      const { data, error } = await sb.rpc("busca_clientes_para_asociar", { p_q: q });
      if (error) return { ...fallo(error), sinTabla: faltaLaTabla(error) || error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: ((data ?? []) as Record<string, unknown>[]).map((f) => {
        const a = asociadoDeLaBase({ ...f, id: 0 });
        return { company_id: a.company_id, account: a.account, stores: a.stores, crm_type: a.crm_type };
      }) };
    },
    async tiendasDeClientes() {
      const { data, error } = await sb.rpc("tiendas_de_clientes");
      if (error) return { ...fallo(error), sinTabla: error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: ((data ?? []) as Record<string, unknown>[]).map((f) => ({ id: String(f.id), name: String(f.name ?? f.id), reps_see_all_customers: f.reps_see_all_customers === true, reps_see_unassigned_from: Array.isArray(f.reps_see_unassigned_from) ? (f.reps_see_unassigned_from as unknown[]).map(String) : [] })) };
    },
    async clientesDelTraslado() {
      const { data, error } = await sb.rpc("mis_clientes_del_traslado");
      if (error) return { ...fallo(error), sinTabla: error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: trasladoDeLaBase((data ?? []) as Record<string, unknown>[]) };
    },
    async fijaRepsVenTodo(tienda, valor) {
      const { error } = await sb.rpc("fija_reps_ven_todos_los_clientes", { p_store: tienda, p_valor: valor });
      if (error) return { ...fallo(error), sinTabla: error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: null };
    },
    async misTiendasParaAsociar() {
      const { data, error } = await sb.rpc("mis_tiendas_de_clientes");
      if (error) return { ...fallo(error), sinTabla: error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: ((data ?? []) as unknown[]).map(String) };
    },
    async proponerAsociaciones(clienteId, add, remove, nota) {
      const { data, error } = await sb.rpc("propone_asociaciones", { p_customer: clienteId, p_add: [...add], p_remove: [...remove], p_nota: nota.trim() || null });
      if (error) return { ...fallo(error), sinTabla: faltaLaTabla(error) || error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: resultadoDeLaBase(data) };
    },
    async asociacionesPendientes(companyId) {
      const { data, error } = await sb.rpc("asociaciones_pendientes", { p_company: companyId });
      if (error) return { ...fallo(error), sinTabla: faltaLaTabla(error) || error.code === "PGRST202" || error.code === "42883" };
      return { ok: true, valor: ((data ?? []) as Record<string, unknown>[]).map(pendienteDeLaBase) };
    },
    async aprobarAsociacion(id, nota) {
      const { error } = await sb.rpc("aprueba_asociacion", { p_id: id, p_nota: nota || null });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async filasDeEmpresa(companyId) {
      const { data, error } = await leeFichas((tabla, cols) => sb.from(tabla).select(cols).eq("company_id", companyId).order("id"));
      if (error) return fallo(error);
      return { ok: true, valor: await conNombres(((data ?? []) as unknown as Record<string, unknown>[]).map(clienteDeLaBase)) };
    },
    async tratos(cliente) {
      try { return { ok: true, valor: await leeTratos(sb, cliente) }; } catch (e) { return fallo({ message: e instanceof Error ? e.message : String(e) }); }
    },
    async guardar(id, parche, abierta) {
      // D-NEXT (432): la escritura solo pide el id; la fila entera (con crédito, si quien mira lo ve) se relee por la vista.
      const escribe = (version?: string | null) => {
        let q = sb.from("customers").update(parche).eq("id", id);
        if (version === null) q = q.is("updated_at", null);
        else if (version !== undefined) q = q.eq("updated_at", version);
        return q.select("id").maybeSingle();
      };
      let { data, error } = await escribe(abierta?.updated_at);
      if (!error && !data && abierta) {
        // Cero filas: o la cambiaron, o la política no deja. Se relee para saberlo.
        const r = await relee([id]);
        if (r.error) return fallo(r.error);
        const ahora = r.filas.get(id);
        if (!ahora || ahora.updated_at === abierta.updated_at) return sinFila();
        if (camposCambiados(abierta, ahora).length) return enConflicto((await conNombres([ahora]))[0]);
        // Solo se movió la fecha (p. ej. la barra de lo elegido, que pinta su cambio sin releer): no hay nada que pisar.
        ({ data, error } = await escribe(ahora.updated_at));
        if (!error && !data) return enConflicto((await conNombres([ahora]))[0]); // y justo ahora entró otra
      }
      if (error) return fallo(error);
      if (!data) return sinFila();
      const r = await relee([id]);
      if (r.error) return fallo(r.error);
      const fila = r.filas.get(id);
      return fila ? { ok: true, valor: (await conNombres([fila]))[0] } : sinFila();
    },
    async crear(fila) {
      const { data, error } = await sb.from("customers").insert(fila).select("id").maybeSingle();
      if (error) return fallo(error);
      if (!data) return sinFila();
      return { ok: true, valor: (await conNombres(await creadas([fila], [data as { id: unknown }])))[0] };
    },
    async asignarVendedor(ids, repId) { return almacen.guardarVarios(ids, { rep_id: repId }); },
    async guardarVarios(ids, parche) {
      // Por tandas: una URL con miles de ids se corta. Cuenta lo que la base devuelve (una fila que la RLS no deja, no vuelve).
      let n = 0;
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await sb.from("customers").update(parche).in("id", ids.slice(i, i + 200) as number[]).select("id");
        if (error) return fallo(error);
        n += (data ?? []).length;
      }
      if (ids.length && n === 0) return sinFila();
      return { ok: true, valor: n };
    },
    async vendedores() {
      // Los perfiles son de `public`, no de `erp`. Si no se pueden leer, la lista sale igual, sin nombres.
      try {
        const { data, error } = await sb.schema("public").from("perfiles_publicos").select("id, full_name, left_at, store").eq("role", "sales").order("full_name");
        if (error) return fallo(error);
        const todos = (data ?? []) as { id: string; full_name: string | null; left_at: string | null; store?: string | null }[];
        for (const [id, n] of nombresDeVendedores(todos)) nombres.set(id, n);
        leidos = true;
        // D-707: los nombres de todos (un cliente viejo sigue diciendo quién lo llevaba); para elegir, solo activos.
        const valor = soloActivos(todos).map((p) => ({ id: p.id, full_name: p.full_name ?? "", ...(p.store ? { store: codigoDeTiendaDelPerfil(p.store) } : {}) }));
        return { ok: true, valor };
      } catch (e) {
        return fallo({ message: e instanceof Error ? e.message : String(e) });
      }
    },
    // D-664: primero UNA llamada con todas las filas. Si una choca (23505) la sentencia entera no escribe nada (es una
    // sola sentencia: todo o nada), y entonces se repite una por una para saber cuál choca y crear las demás.
    async crearVarias(filas) {
      if (filas.length === 0) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "no store chosen" };
      const { data, error } = await sb.from("customers").insert(filas).select("id");
      if (error) {
        if (esDuplicado(error) && filas.length > 1) return creaUnaPorUna(filas, (f) => almacen.crear(f));
        return fallo(error);
      }
      if (!data?.length) return sinFila();
      const creados = await conNombres(await creadas(filas, data as { id: unknown }[]));
      return { ok: true, valor: { creados, noCreadas: [] } };
    },
    async sugerencias() {
      const { data, error } = await sb.from("customer_merge_suggestions")
        .select("id, a_id, b_id, reason, score, status, created_at").eq("status", "pending").order("id").range(0, 4999);
      if (error) return fallo(error);
      return { ok: true, valor: (data ?? []).map((f) => sugerenciaDeLaBase(f as Record<string, unknown>)) };
    },
    async juntar(aId, bId) {
      const { data, error } = await sb.rpc("junta_clientes", { p_a: aId, p_b: bId });
      if (error) return fallo(error);
      if (!data) return sinFila();
      return { ok: true, valor: String(data) };
    },
    async rechazar(sugerenciaId) {
      const { error } = await sb.rpc("rechaza_sugerencia_de_clientes", { p_id: sugerenciaId });
      if (error) return fallo(error);
      return { ok: true, valor: null };
    },
    async archivos(clienteId) {
      const { data, error } = await sb.from("customer_files").select("id, customer_id, kind, name, path, size_bytes, content_type, uploaded_at")
        .eq("customer_id", clienteId).order("uploaded_at", { ascending: false }).range(0, 199);
      if (error) return fallo(error);
      return { ok: true, valor: (data ?? []).map((f) => archivoDeLaBase(f as Record<string, unknown>)) };
    },
    async subirArchivo(clienteId, fichero, clase) {
      if (fichero.size > MAX_BYTES_DE_ARCHIVO) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "file over 25 MB" };
      const path = rutaDeArchivo(clienteId, fichero.name, new Date(), crypto.randomUUID());
      const cubo = sb.storage.from(CUBO_DE_ARCHIVOS);
      const subido = await cubo.upload(path, fichero, { contentType: fichero.type || undefined, upsert: false });
      if (subido.error) return { ok: false, sinTabla: false, sinPermiso: /row-level security|unauthori[sz]ed|permission/i.test(subido.error.message), duplicado: false, error: subido.error.message };
      const { data, error } = await sb.from("customer_files")
        .insert({ customer_id: clienteId, kind: clase, name: fichero.name, path, size_bytes: fichero.size, content_type: fichero.type || null })
        .select("id, customer_id, kind, name, path, size_bytes, content_type, uploaded_at").maybeSingle();
      if (error || !data) {
        await cubo.remove([path]);
        return error ? fallo(error) : sinFila();
      }
      return { ok: true, valor: archivoDeLaBase(data as Record<string, unknown>) };
    },
    async quitarArchivo(a) {
      const { data, error } = await sb.from("customer_files").delete().eq("id", a.id).select("id");
      if (error) return fallo(error);
      if (!data?.length) return sinFila();
      await sb.storage.from(CUBO_DE_ARCHIVOS).remove([a.path]);
      return { ok: true, valor: null };
    },
    async enlaceDeArchivo(a) {
      const { data, error } = await sb.storage.from(CUBO_DE_ARCHIVOS).createSignedUrl(a.path, 3600);
      if (error || !data?.signedUrl) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: error?.message ?? "no link" };
      return { ok: true, valor: data.signedUrl };
    },
  };
  return almacen;
}

/** Cuántas sugerencias pendientes hay (la pastilla de la barra). null = no se sabe (sin la 189, sin permiso, error). */
export async function cuentaPendientes(sb: SupabaseClient<any, "erp", "erp">): Promise<number | null> {
  const { count, error } = await sb.from("customer_merge_suggestions").select("id", { count: "exact", head: true }).eq("status", "pending");
  return error ? null : count ?? 0;
}
