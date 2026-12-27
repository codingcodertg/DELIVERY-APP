import { tratoDeCotizacion, tratoDeOrden } from "./tratos";
import { conVendedores, nombresDeVendedores, type Vendedor } from "./vendedores";
import { creaUnaPorUna } from "./alta";
import { camposCambiados } from "./candado";
import { enConflicto, type AlmacenDeClientes } from "./almacen";
import type { ArchivoDeCliente } from "./archivos";
import { claveDeEmpresa, juntaEnMemoria, motivoDeLaCola, sospechosos } from "./duplicados";
import type { Sugerencia } from "./empresas";
import type { Cliente, Parche } from "./reglas";
import { cuerpoDePeticionDeTienda, cuerpoDeSolicitud, solicitudDeLaBase, type SolicitudDeCliente } from "./solicitud-de-cliente";
import { cuerpoDeEdicion, historialDeLaBase, type HistorialDeCliente } from "./edicion-como-solicitud";
import type { NotaInterna } from "./notas-internas";
import { asociadasDe, asociadosDesdeLaLista, buscaParaAsociar, claveDePar, empresaEnMisTiendas, parNormalizado, puedeAsociar, type ParDeEmpresas } from "./asociaciones";

/**
 * Clientes INVENTADOS para el modo demo (`NEXT_PUBLIC_LOCAL_MODE`), que no tiene base. Ni un dato real: los nombres
 * dicen «Demo», los teléfonos son 555-01xx y los correos acaban en example.com. Fijos —no al azar— para que una
 * captura de hoy y otra de mañana enseñen lo mismo. Los estados, historiales y tiendas sí son los del Excel, porque
 * son clasificación nuestra y la pantalla los traduce.
 */
/** D-683: los vendedores del demo (los de Leads). */
export const VENDEDORES_DEMO: readonly Vendedor[] = [{ id: "demo-ana", full_name: "Ana Demo", store: "MCA" }, { id: "demo-beto", full_name: "Beto Demo", store: "MCA" }];
const NOMBRES_DEMO = nombresDeVendedores(VENDEDORES_DEMO);

const base = (n: number, c: Partial<Cliente>): Cliente => ({
  id: n, store: "MCA", account: `Demo Builder ${n}`, unified_account: null, house_no: n, added_batch: "1", qb_status: "ACTIVE",
  activity_status: null, status_store: null, status_group: null, history_store: null, history_group: null,
  crm_type_store: null, crm_type_group: null, associated_with: null, rep_history: null, rep_qb: null, rep_store: null, rep_id: null, rep_name: null, contact_name: null, contact_title: null, address: null, phone: null, email: null,
  credit_limit: null, euler_limit: null, terms: null, account_no: null, notes: null, updated_at: "2026-10-16T12:00:00Z", updated_by: null,
  archived_at: null, archived_reason: null, company_id: `demo-empresa-${n}`,
  ...c,
});

export const CLIENTES_DEMO: Cliente[] = [
  // 1 y 2 son la MISMA empresa en dos tiendas (189): la lista pinta una fila y la ficha cambia de tienda.
  base(1, { store: "MCA", account: "Demo Homes LLC", company_id: "demo-empresa-1", unified_account: "Demo Homes LLC", status_store: "ACTIVE INC", status_group: "ACTIVE INC", history_store: "LARGE", history_group: "LARGE", rep_store: "IM", rep_qb: "IM", rep_history: "IM", rep_id: "demo-ana", rep_name: "Ana Demo", contact_name: "Ana Demo", contact_title: "Owner", phone: "555-0101", email: "ana@example.com", terms: "Net 30", credit_limit: 20000, euler_limit: 50000, account_no: "EULER", crm_type_store: "LARGE", crm_type_group: "LARGE", associated_with: "DEMO GROUP",
    // D-668: cinco contactos (193), para que la ficha enseñe tres pastillas y «+2».
    contacts: [
      { name: "ANA DEMO", title: "OWNER", phones: ["(956) 555-0101", "(956) 555-0111"], emails: ["ana@example.com", "pagos@example.com"], note: null },
      { name: "LUIS DEMO", title: "A/P", phones: ["(956) 555-0121"], emails: ["luis@example.com"], note: "solo para POs" },
      { name: "MARTA DEMO", title: "OFFICE", phones: ["(956) 555-0131"], emails: [], note: null },
      { name: "PEDRO DEMO", title: null, phones: [], emails: ["pedro@example.com"], note: null },
      { name: "SOFIA DEMO", title: "PM", phones: ["(956) 555-0141"], emails: [], note: null },
    ] }),
  base(2, { store: "PHR", account: "Demo Homes LLC", company_id: "demo-empresa-1", unified_account: "Demo Homes LLC", status_store: "ACTIVE DEC", status_group: "ACTIVE INC", history_store: "SMALL", history_group: "LARGE", rep_store: "FR", rep_qb: "IM", rep_history: "IM", phone: "555-0101", email: "ana@example.com", terms: "Net 30", credit_limit: 20000 }),
  base(3, { store: "BRO", account: "Demo Drywall Inc", status_store: "NEW", status_group: "NEW", history_store: "INSIGNIFICANT", history_group: "SMALL", rep_store: "CRR", phone: "956-555-0102", terms: "Due on receipt" }),
  base(4, { store: "EDG", account: "Demo Tile Gallery", status_store: "LOST", status_group: "LOST", history_store: "MID", history_group: "MID", rep_store: "YG", rep_qb: "YG", phone: "956-555-0104 - Luis, A/P", email: "gallery@example.com", tax_terms: "exempt", website: "demotilegallery.example.com", terms: "25 Days", credit_limit: 6000, account_no: "INTERNAL CREDIT" }),
  base(5, { store: "WES", account: "Demo Walk-in", qb_status: "NOT FOUND IN UPDATE", activity_status: "walk in", status_store: "NONE SALE", status_group: "NONE SALE", history_store: "INSIGNIFICANT", history_group: "INSIGNIFICANT" }),
  base(6, { store: "MCA", account: "Demo Construction Group", status_store: "ACTIVE INC", history_store: "MID", rep_store: "SCG", contact_name: "Beto Demo", phone: "(555) 010-3", email: "beto@example.com", terms: "NET 15", credit_limit: 10000, notes: "Demo note." }),
  // Dos SOSPECHOSOS para «Decidir si se juntan» (189): 9 se parece a 3 y tiene su teléfono, en otra tienda (juntar =
  // misma empresa); 10 se parece a 6 en la MISMA tienda (juntar = una sola fila, la 10 se archiva).
  base(9, { store: "EDG", account: "Demo Drywal Inc", status_store: "ACTIVE INC", history_store: "SMALL", rep_store: "YG", phone: "(956) 555-0102", contact_name: "Carla Demo" }),
  base(10, { store: "MCA", account: "Demo Construction Grp", status_store: "NONE SALE", rep_store: "MR-PRE", rep_id: "demo-beto", rep_name: "Beto Demo", rep2_id: "demo-ana", rep2_name: "Ana Demo", rep2_store: "AD", phone: "(555) 010-3", contact_title: "Owner", credit_limit: 5000, notes: "Otra nota demo." }),
  // Dos archivados (181), para que el chip «Archivados» y la ficha atenuada tengan qué enseñar en el demo.
  base(7, { store: "PHR", account: "VENTA AL MOSTRADOR", activity_status: "Internal", archived_at: "2026-10-16T13:00:00Z", archived_reason: "comodin de QuickBooks" }),
  base(8, { store: "MCA", account: "Demo Supplies Co", activity_status: "Supplier", archived_at: "2026-10-16T13:00:00Z", archived_reason: "interno/proveedor/competencia" }),
];

/** Las sugerencias del demo: las que encuentra la MISMA función que llena la cola de verdad (`sospechosos`). */
export const SUGERENCIAS_DEMO: Sugerencia[] = sospechosos(CLIENTES_DEMO).map((s, i) => ({
  id: i + 1, a_id: s.a_id, b_id: s.b_id, reason: motivoDeLaCola(s.motivos), score: s.score, status: "pending", created_at: "2026-10-21T12:00:00Z",
}));

/**
 * El almacén del demo: la misma interfaz que la base, sobre listas en memoria. Todo el mundo puede escribir. UNO por
 * pestaña (no uno por pantalla): al ir de la lista a «Decidir si se juntan» y volver, lo juntado sigue juntado.
 */
let compartido: AlmacenDeClientes | null = null;
export function almacenDemo(): AlmacenDeClientes {
  if (!compartido) compartido = almacenDemoNuevo(SOLICITUDES_DEMO);
  return compartido;
}

/**
 * D-865: unas solicitudes de ejemplo para la pantalla del demo (no para las pruebas, que empiezan sin ninguna): un alta
 * pendiente, una edición pendiente de la fila 1 y un alta rechazada.
 */
export const SOLICITUDES_DEMO: readonly SolicitudDeCliente[] = [
  solicitudDeLaBase({ id: 3, kind: "alta", requested_by: "demo-beto", requested_name: "Beto Demo", stores: ["PHR"], status: "pending", created_at: "2026-11-04T15:10:00Z",
    payload: { account: "DEMO STONE CO", phone: "(956) 555-0161", contact_name: "EVA DEMO", contact_title: "OWNER", address: "120 N Main St, Pharr, TX", rep_id: "demo-beto",
      contacts: [{ name: "EVA DEMO", title: "OWNER", phones: ["(956) 555-0161"], emails: ["eva@example.com"], note: null }] } }),
  // Ayuda (Robert, solicitud #51): una edición aprobada de contacto, para ver la ficha con lo cambiado en rojo.
  solicitudDeLaBase({ id: 4, kind: "edicion", customer_id: 1, requested_by: "demo-ana", requested_name: "Ana Demo", stores: ["MCA"], status: "approved", created_at: "2026-11-05T17:20:00Z", decided_at: "2026-11-05T19:00:00Z",
    payload: { contact_name: "JOSE DEMO", contact_title: "OWNER", phone: "(956) 555-0199", terms: "Net 15" },
    before: { account: "Demo Homes LLC", contact_name: "MARIA DEMO", contact_title: "A/P", phone: "(956) 555-0100", terms: "Net 30" }, note: "Cambió el dueño" }),
  solicitudDeLaBase({ id: 2, kind: "edicion", customer_id: 1, requested_by: "demo-ana", requested_name: "Ana Demo", stores: ["MCA"], status: "pending", created_at: "2026-11-03T18:40:00Z",
    payload: { terms: "Net 15", credit_limit: 25000 }, before: { account: "Demo Homes LLC", terms: "Net 30", credit_limit: 20000 }, note: "El cliente pide más crédito y paga a 15 días" }),
  // D-NEXT (429): pedir otra tienda (la fila 3, de Brownsville, también en McAllen) y un alta aprobada sin capturar en QuickBooks.
  solicitudDeLaBase({ id: 5, kind: "tienda", customer_id: 3, requested_by: "demo-beto", requested_name: "Beto Demo", stores: ["MCA"], status: "pending", created_at: "2026-12-18T16:30:00Z",
    payload: { modo: "agregar" }, note: "Also buys at McAllen" }),
  solicitudDeLaBase({ id: 6, kind: "alta", requested_by: "demo-beto", requested_name: "Beto Demo", stores: ["MCA"], status: "approved", created_at: "2026-12-17T16:55:00Z", decided_at: "2026-12-17T18:00:00Z",
    payload: { account: "DEMO TILE SERVICES", phone: "(956) 555-0177", contact_name: "CARLOS DEMO", contact_title: "OWNER", address: "500 S 10th St, McAllen, TX", contacts: [] }, created_ids: [] }),
  solicitudDeLaBase({ id: 1, kind: "alta", requested_by: "demo-ana", requested_name: "Ana Demo", stores: ["MCA", "BRO"], status: "rejected", created_at: "2026-11-01T14:00:00Z", decided_at: "2026-11-01T16:00:00Z",
    decision_note: "Ya existe como Demo Homes LLC", payload: { account: "DEMO HOMES", contacts: [] } }),
];

export function almacenDemoNuevo(semilla: readonly SolicitudDeCliente[] = [], quien: { esAdmin?: boolean; misTiendas?: readonly string[] } = {}): AlmacenDeClientes {
  // D-886 (250): quien usa la demo. Por defecto el admin (aplica directo); con `esAdmin: false`, propone y espera.
  const esAdmin = quien.esAdmin ?? true;
  const misTiendas = quien.misTiendas ?? [];
  let lista = CLIENTES_DEMO.map((c) => ({ ...c }));
  let cola = SUGERENCIAS_DEMO.map((s) => ({ ...s }));
  let siguiente = Math.max(...lista.map((c) => c.id)) + 1;
  let empresaNueva = 0;
  let archivos: ArchivoDeCliente[] = [];
  // D-743 (216): las solicitudes de cliente nuevo, en memoria.
  let solicitudes: SolicitudDeCliente[] = semilla.map((x) => ({ ...x }));
  let solicitudNueva = Math.max(0, ...semilla.map((x) => x.id));
  // D-780 (221): el historial, en memoria; lo escribe `guardar` (como el disparador) y las decisiones de edición.
  let historial: HistorialDeCliente[] = [];
  let historialNuevo = 0;
  // D-NEXT (427): las notas internas, en memoria. Una de ejemplo en la fila 1.
  let notas: NotaInterna[] = [{ id: 1, customer_id: 1, body: "Called about the open balance; they will pay Friday.", created_by: "demo-marta", created_by_name: "Marta Demo (Office)", created_at: "2026-12-15T16:20:00Z" }];
  // D-NEXT (385/389): el ajuste por tienda, como queda tras el script de la junta 2026-12-08 (todas apagadas; MIS → MCA).
  const tiendasDemo = [["BRO", "Brownsville"], ["EDG", "Edinburg"], ["MCA", "McAllen"], ["MIS", "Mission"], ["PHR", "Pharr"], ["WES", "Weslaco"]]
    .map(([id, name]) => ({ id, name, reps_see_all_customers: false, reps_see_unassigned_from: id === "MIS" ? ["MCA"] : [] }));
  const apunta = (h: Omit<HistorialDeCliente, "id" | "at" | "by" | "by_name" | "requested_name"> & Partial<Pick<HistorialDeCliente, "requested_name">>) => {
    historial = [historialDeLaBase({ ...h, id: ++historialNuevo, at: new Date().toISOString(), by: "demo", by_name: "Demo", requested_name: h.requested_name ?? null }), ...historial];
  };
  let pares: ParDeEmpresas[] = [];
  let parNuevo = 0;
  const apuntaPar = (a: string, b: string, kind: "associate" | "dissociate") => {
    const nombre = (k: string) => lista.find((c) => c.company_id === k)?.account ?? k;
    for (const [aqui, alli] of [[a, b], [b, a]] as const) {
      for (const c of lista.filter((x) => x.company_id === aqui)) {
        apunta({ customer_id: c.id, kind, before: null, after: { associated_customer: nombre(alli), associated_company: alli }, note: null, request_id: null, requested_by: null, decision_note: null });
      }
    }
  };
  const diff = (antes: Cliente, despues: Cliente) => {
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const k of Object.keys(despues) as (keyof Cliente)[]) {
      if (k === "updated_at" || k === "updated_by" || k === "rep_name") continue;
      if (JSON.stringify(antes[k] ?? null) !== JSON.stringify(despues[k] ?? null)) { before[k] = antes[k] ?? null; after[k] = despues[k] ?? null; }
    }
    return { before, after };
  };
  let archivoNuevo = 0;
  const enlaces = new Map<number, string>();
  // D-865 (242): se decide desde «pending» o «review».
  const abierta = (s: SolicitudDeCliente) => s.status === "pending" || s.status === "review";
  const sinFila = { ok: false as const, sinTabla: false, sinPermiso: true, duplicado: false, error: "not saved: no row came back" };
  const almacen: AlmacenDeClientes = {
    async leer() { return { ok: true, valor: lista.map((c) => ({ ...c })) }; },
    async solicitarAlta(parche, tiendas) {
      const c = cuerpoDeSolicitud(parche, tiendas);
      if (!c.stores.length) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "no store chosen" };
      const s = solicitudDeLaBase({ id: ++solicitudNueva, requested_by: "demo", requested_name: "Demo", stores: c.stores, payload: c.payload, status: "pending", created_at: new Date().toISOString() });
      solicitudes = [s, ...solicitudes];
      return { ok: true, valor: { ...s } };
    },
    async solicitudes() { return { ok: true, valor: solicitudes.map((s) => ({ ...s })) }; },
    async solicitarEdicion(cliente, parche, nota) {
      const c = cuerpoDeEdicion(cliente, parche, nota);
      if (!Object.keys(c.payload).length) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "nothing changed" };
      const s = solicitudDeLaBase({ id: ++solicitudNueva, requested_by: "demo", requested_name: "Demo", status: "pending", created_at: new Date().toISOString(), ...c });
      solicitudes = [s, ...solicitudes];
      return { ok: true, valor: { ...s } };
    },
    async solicitarTienda(cliente, tienda, modo, nota) {
      const s = solicitudDeLaBase({ id: ++solicitudNueva, requested_by: "demo", requested_name: "Demo", status: "pending", created_at: new Date().toISOString(), ...cuerpoDePeticionDeTienda(cliente, tienda, modo, nota) });
      solicitudes = [s, ...solicitudes];
      return { ok: true, valor: { ...s } };
    },
    async marcarCapturadaEnQb(id, valor) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || s.status !== "approved") return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not approved" };
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, qb_entered_at: valor ? new Date().toISOString() : null, qb_entered_by: valor ? "demo" : null, qb_entered_name: valor ? "Demo" : null } : x));
      return { ok: true, valor: null };
    },
    async aprobarEdicion(id, nota) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s) || s.kind !== "edicion" || s.customer_id === null) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not pending" };
      const antes = lista.find((c) => c.id === s.customer_id);
      if (!antes) return sinFila;
      const r = await almacen.guardar(s.customer_id, s.payload as Parche);
      if (!r.ok) return r;
      // La fila que dejó `guardar` ('edit') se reescribe como 'approved', con la solicitud y las notas (como hace el disparador).
      historial = historial.map((h, i) => (i === 0 && h.customer_id === s.customer_id ? { ...h, kind: "approved", note: s.note, request_id: id, requested_by: s.requested_by, requested_name: s.requested_name, decision_note: nota.trim() || null } : h));
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, status: "approved", decided_at: new Date().toISOString(), decision_note: nota.trim() || null } : x));
      return { ok: true, valor: null };
    },
    async revisionDeSolicitudes() { return true; },
    async revisarSolicitud(id, nota) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s)) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not open" };
      if (!nota.trim()) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "a note is required" };
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, status: "review", review_note: nota.trim(), reviewed_at: new Date().toISOString() } : x));
      return { ok: true, valor: null };
    },
    async corregirSolicitud(id, payload) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s)) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not open" };
      if (s.kind === "alta" ? !String(payload.account ?? "").trim() : !Object.keys(payload).length) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "check_violation" };
      // Como la 242: cada campo nuevo de una edición entra en `before` con el valor de hoy de la fila.
      const fila = s.kind === "edicion" ? (lista.find((c) => c.id === s.customer_id) as unknown as Record<string, unknown> | undefined) : undefined;
      const before = s.kind === "edicion" ? { ...(s.before ?? {}) } : s.before;
      if (before && fila) for (const k of Object.keys(payload)) if (!(k in before)) before[k] = fila[k] ?? null;
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, payload: { ...payload }, before, payload_original: x.payload_original ?? x.payload, corrected_at: new Date().toISOString() } : x));
      return { ok: true, valor: null };
    },
    // D-874 (245): en el demo, una orden y una cotización de muestra para cualquier fila.
    async tratos(cliente) {
      return { ok: true, valor: { unidos: true, fallan: [], sinPermiso: [], tratos: [
        tratoDeOrden({ id: `demo-o-${cliente.id}`, order_code: "FA100", invoice_num: "INV-1001", stage: "delivered", store: "RDZ Brownsville", assigned_driver: "Demo Driver", delivery_fee: 85, est_pallets: 3, delivery_date: "2026-10-20" }),
        tratoDeCotizacion({ id: `demo-q-${cliente.id}`, estimate_num: "E-2001", store: "RDZ Brownsville", lines: [], created_at: "2026-10-15T10:00:00Z" }),
      ] } };
    },
    // D-884 (249): las asociaciones, en memoria, con su historial en las dos empresas (como el disparador).
    async asociados(companyId) { return { ok: true, valor: asociadosDesdeLaLista(companyId, pares, lista) }; },
    async asociar(a, b) {
      const par = parNormalizado(a, b);
      if (!par || !puedeAsociar(a, b, asociadasDe(a, pares))) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: true, error: "duplicate or self" };
      pares = [...pares, { id: ++parNuevo, ...par }];
      apuntaPar(par.company_a, par.company_b, "associate");
      return { ok: true, valor: null };
    },
    async desasociar(parId) {
      const p = pares.find((x) => x.id === parId);
      if (!p) return { ok: false, sinTabla: false, sinPermiso: true, duplicado: false, error: "not found" };
      pares = pares.filter((x) => x.id !== parId);
      apuntaPar(p.company_a, p.company_b, "dissociate");
      return { ok: true, valor: null };
    },
    // D-886 (250): proponer varias, con aprobación para el no admin y solo empresas de sus tiendas.
    async buscarParaAsociar(q) { return { ok: true, valor: buscaParaAsociar(lista, null, [], q, misTiendas, esAdmin, 30) }; },
    async misTiendasParaAsociar() { return { ok: true, valor: [...misTiendas] }; },
    // D-NEXT (385): el ajuste por tienda, en memoria.
    async tiendasDeClientes() { return { ok: true, valor: tiendasDemo.map((x) => ({ ...x })) }; },
    async fijaRepsVenTodo(tienda, valor) {
      const x = tiendasDemo.find((s) => s.id === tienda.trim().toUpperCase());
      if (!x) return { ok: false as const, sinTabla: false, sinPermiso: false, duplicado: false, error: "Store not found" };
      x.reps_see_all_customers = valor;
      return { ok: true, valor: null };
    },
    async proponerAsociaciones(clienteId, add, remove, nota) {
      const fila = lista.find((c) => c.id === clienteId);
      if (!fila?.company_id) return sinFila;
      const yo = fila.company_id;
      const no = (error: string, sinPermiso = false, duplicado = false) => ({ ok: false as const, sinTabla: false, sinPermiso, duplicado, error });
      for (const otra of add) {
        if (!parNormalizado(yo, otra)) return no("self");
        const filas = lista.filter((c) => c.company_id === otra);
        if (!filas.length) return no("Customer not found");
        if (!empresaEnMisTiendas(filas, misTiendas, esAdmin)) return no("You can only associate customers of your store(s)", true);
        if (!puedeAsociar(yo, otra, asociadasDe(yo, pares))) return no("They are already associated", false, true);
      }
      let aplicadas = 0;
      const nuevas: number[] = [];
      const pide = (op: "add" | "remove", otra: string) => {
        const nombre = lista.find((c) => c.company_id === otra)?.account ?? otra;
        const s = solicitudDeLaBase({ id: ++solicitudNueva, kind: "asociacion", customer_id: clienteId, requested_by: "demo", requested_name: "Demo", stores: [fila.store ?? "?"], status: "pending", created_at: new Date().toISOString(), note: nota.trim() || null, payload: { op, company: yo, other: otra, account: fila.account, associated_customer: nombre } });
        solicitudes = [s, ...solicitudes];
        nuevas.push(s.id);
      };
      for (const otra of add) {
        if (esAdmin) { const r = await almacen.asociar!(yo, otra); if (!r.ok) return r; aplicadas++; } else pide("add", otra);
      }
      for (const id of remove) {
        const p = pares.find((x) => x.id === id);
        if (!p || (p.company_a !== yo && p.company_b !== yo)) return no("Association not found");
        if (esAdmin) { await almacen.desasociar!(id); aplicadas++; } else pide("remove", p.company_a === yo ? p.company_b : p.company_a);
      }
      return { ok: true, valor: { aplicadas, solicitudes: nuevas } };
    },
    async asociacionesPendientes(companyId) {
      return { ok: true, valor: solicitudes.filter((s) => s.kind === "asociacion" && abierta(s) && (s.payload.company === companyId || s.payload.other === companyId)).map((s) => {
        const mia = s.payload.company === companyId;
        return { id: s.id, op: s.payload.op === "remove" ? "remove" : "add", company_id: String(mia ? s.payload.other : s.payload.company), account: String((mia ? s.payload.associated_customer : s.payload.account) ?? ""), status: s.status === "review" ? "review" : "pending" } as const;
      }) };
    },
    async aprobarAsociacion(id, nota) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s) || s.kind !== "asociacion") return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not pending" };
      const a = String(s.payload.company);
      const b = String(s.payload.other);
      const antes = historial.length;
      if (s.payload.op === "remove") {
        const k = claveDePar(a, b);
        const p = pares.find((x) => claveDePar(x.company_a, x.company_b) === k);
        if (p) await almacen.desasociar!(p.id);
      } else if (puedeAsociar(a, b, asociadasDe(a, pares))) await almacen.asociar!(a, b);
      // Como el disparador con la solicitud: las filas nuevas del historial llevan quién pidió y las notas.
      const n = historial.length - antes;
      historial = historial.map((h, i) => (i < n ? { ...h, note: s.note, request_id: id, requested_by: s.requested_by, requested_name: s.requested_name, decision_note: nota.trim() || null } : h));
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, status: "approved", decided_at: new Date().toISOString(), decision_note: nota.trim() || null } : x));
      return { ok: true, valor: null };
    },
    async filasDeEmpresa(companyId) { return { ok: true, valor: lista.filter((c) => c.company_id === companyId).map((c) => ({ ...c })) }; },
    async historial(clienteId) { return { ok: true, valor: historial.filter((h) => h.customer_id === clienteId).map((h) => ({ ...h })) }; },
    async notas(clienteId) { return { ok: true, valor: notas.filter((n) => n.customer_id === clienteId).map((n) => ({ ...n })) }; },
    async agregarNota(clienteId, texto) {
      if (!lista.some((c) => c.id === clienteId)) return { ok: false, sinTabla: false, sinPermiso: true, duplicado: false, error: "not saved: no row came back" };
      const n: NotaInterna = { id: Math.max(0, ...notas.map((x) => x.id)) + 1, customer_id: clienteId, body: texto.trim(), created_by: "demo", created_by_name: "Demo", created_at: new Date().toISOString() };
      notas = [n, ...notas];
      return { ok: true, valor: { ...n } };
    },
    async aprobarSolicitud(id) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s) || s.kind === "asociacion") return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not pending" };
      // D-NEXT (429): pedir otra tienda: la fila de origen, copiada a la tienda pedida, en la misma empresa.
      const origen = s.kind === "tienda" ? lista.find((c) => c.id === s.customer_id) : undefined;
      if (s.kind === "tienda" && !origen) return sinFila;
      const filas = origen
        ? s.stores.map((store) => { const { id: _id, updated_at: _u, updated_by: _b, rep_name: _r, ...resto } = origen; return { ...(resto as Parche), store, qb_status: null, status_store: null, history_store: null, rep_qb: null, rep_store: null, account_no: null }; })
        : s.stores.map((store) => ({ ...(s.payload as Parche), store, company_id: `demo-solicitud-${id}` }));
      const r = await almacen.crearVarias(filas);
      if (!r.ok) return r;
      const ids = r.valor.creados.map((c) => c.id);
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, status: "approved", decided_at: new Date().toISOString(), created_ids: ids } : x));
      return { ok: true, valor: ids };
    },
    async rechazarSolicitud(id, nota) {
      const s = solicitudes.find((x) => x.id === id);
      if (!s || !abierta(s)) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "request not pending" };
      solicitudes = solicitudes.map((x) => (x.id === id ? { ...x, status: "rejected", decided_at: new Date().toISOString(), decision_note: nota.trim() || null } : x));
      if ((s.kind === "edicion" || s.kind === "asociacion") && s.customer_id !== null) apunta({ customer_id: s.customer_id, kind: "rejected", before: s.before, after: s.payload, note: s.note, request_id: id, requested_by: s.requested_by, requested_name: s.requested_name, decision_note: nota.trim() || null });
      return { ok: true, valor: null };
    },
    async buscarEnTodaLaEmpresa(q) {
      const s = q.trim().toLowerCase();
      return { ok: true, valor: lista.filter((c) => c.account.toLowerCase().includes(s)).map((c) => ({ ...c })) };
    },
    async vendedores() { return { ok: true, valor: VENDEDORES_DEMO.map((v) => ({ ...v })) }; },
    async asignarVendedor(ids, repId) { return almacen.guardarVarios(ids, { rep_id: repId }); },
    async guardarVarios(ids, parche: Parche) {
      const set = new Set(ids);
      let n = 0;
      lista = lista.map((c) => {
        if (!set.has(c.id)) return c;
        n++;
        return conVendedores([{ ...c, ...(parche as Partial<Cliente>), updated_at: new Date().toISOString() }], NOMBRES_DEMO)[0];
      });
      return { ok: true, valor: n };
    },
    async guardar(id, parche: Parche, tenia) {
      const i = lista.findIndex((c) => c.id === id);
      if (i < 0) return sinFila;
      if (tenia && tenia.updated_at !== lista[i].updated_at && camposCambiados(tenia, lista[i]).length) return enConflicto({ ...lista[i] });
      const nuevo = conVendedores([{ ...lista[i], ...(parche as Partial<Cliente>), updated_at: new Date().toISOString() } as Cliente], NOMBRES_DEMO)[0];
      {
        const d = diff(lista[i], nuevo);
        if (Object.keys(d.after).length) apunta({ customer_id: id, kind: lista[i].archived_at === null && nuevo.archived_at !== null ? "archive" : lista[i].archived_at !== null && nuevo.archived_at === null ? "restore" : "edit", before: d.before, after: d.after, note: null, request_id: null, requested_by: null, decision_note: null });
      }
      lista = lista.map((c, j) => (j === i ? nuevo : c));
      return { ok: true, valor: { ...nuevo } };
    },
    async crear(fila: Parche) {
      // Como el índice único de la 180 (`customers_store_account_unico`): una cuenta por tienda, sin mayúsculas ni espacios.
      const clave = (c: { store?: unknown; account?: unknown }) => `${String(c.store ?? "").trim().toUpperCase()}|${String(c.account ?? "").trim().toLowerCase()}`;
      if (lista.some((c) => clave(c) === clave(fila))) {
        return { ok: false, sinTabla: false, sinPermiso: false, duplicado: true, error: "duplicate key value violates unique constraint" };
      }
      const nuevo = conVendedores([base(siguiente++, { ...(fila as Partial<Cliente>), updated_at: new Date().toISOString() })], NOMBRES_DEMO)[0];
      lista = [...lista, nuevo];
      return { ok: true, valor: { ...nuevo } };
    },
    async crearVarias(filas: Parche[]) { return creaUnaPorUna(filas, (f) => almacen.crear(f)); },
    async sugerencias() { return { ok: true, valor: cola.filter((s) => s.status === "pending").map((s) => ({ ...s })) }; },
    async juntar(aId, bId) {
      try {
        const r = juntaEnMemoria(lista, aId, bId, new Date().toISOString(), () => `demo-junta-${++empresaNueva}`);
        lista = r.filas;
        const a = lista.find((c) => c.id === aId)!;
        // Como la base: este par, decidido; y lo pendiente que ya queda dentro de una empresa, también.
        const misma = (s: Sugerencia) => {
          const x = lista.find((c) => c.id === s.a_id), y = lista.find((c) => c.id === s.b_id);
          return !!x && !!y && claveDeEmpresa(x) === claveDeEmpresa(y);
        };
        cola = cola.map((s) => (s.status === "pending" && ((s.a_id === Math.min(aId, bId) && s.b_id === Math.max(aId, bId)) || misma(s)) ? { ...s, status: "merged" } : s));
        return { ok: true, valor: claveDeEmpresa(a) };
      } catch (e) {
        return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: (e as Error).message };
      }
    },
    async rechazar(id) {
      const s = cola.find((x) => x.id === id && x.status === "pending");
      if (!s) return { ok: false, sinTabla: false, sinPermiso: false, duplicado: false, error: "That suggestion is not pending" };
      cola = cola.map((x) => (x.id === id ? { ...x, status: "rejected" } : x));
      return { ok: true, valor: null };
    },
    // D-672: los archivos del demo, en memoria (el fichero, como un enlace del propio navegador).
    async archivos(clienteId) { return { ok: true, valor: archivos.filter((a) => a.customer_id === clienteId).map((a) => ({ ...a })) }; },
    async subirArchivo(clienteId, fichero, clase) {
      const a: ArchivoDeCliente = { id: ++archivoNuevo, customer_id: clienteId, kind: clase, name: fichero.name, path: `${clienteId}/${fichero.name}`,
        size_bytes: fichero.size, content_type: fichero.type || null, uploaded_at: new Date().toISOString() };
      enlaces.set(a.id, typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(fichero) : "about:blank");
      archivos = [a, ...archivos];
      return { ok: true, valor: { ...a } };
    },
    async quitarArchivo(a) { archivos = archivos.filter((x) => x.id !== a.id); return { ok: true, valor: null }; },
    async enlaceDeArchivo(a) { return { ok: true, valor: enlaces.get(a.id) ?? "about:blank" }; },
  };
  return almacen;
}
