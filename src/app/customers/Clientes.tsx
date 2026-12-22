"use client";

import { mensajeDeErrorAlCargar } from "@/lib/mensaje-de-error";
import { useContextoDeAyuda } from "@/lib/ayuda-ubicacion-hook";
import { contextoDeClientes } from "@/lib/ayuda-contextos";
import { conLasCambiadas, desdeCuando, fundeCambiadas, useAlVolver } from "@/lib/al-volver";
import { AvisoDeFallo } from "@/components/AvisoDeFallo";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { solicitudDelEnlace } from "@/lib/customers/avisos-de-solicitud";
import { BarraSuperior } from "@/components/BarraSuperior";
import { ColumnFilterMenu } from "@/components/OrdersTable";
import { posicionDelMenu, useCierraAlSalir } from "@/lib/menu-desplegable";
import { columnasFiltradas, textoDeColumnas } from "@/lib/filtros-activos";
import type { FiltrosPorColumna } from "@/lib/orden-y-filtro";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/erp/supabase/client";
import { Badge } from "@/components/erp/ui/badge";
import { Button } from "@/components/erp/ui/button";
import { Input } from "@/components/erp/ui/input";
import { cn } from "@/lib/erp/utils";
import { SelectorDeColumnas } from "@/components/SelectorDeColumnas";
import { anchoDeTabla, useColWidthMap } from "@/lib/use-col-widths";
import { ANCHO_MINIMO, ANCHO_POR_DEFECTO, anchoDePartida, claveDeAncho, llaveDeAnchos, tiendasDeLaCelda } from "@/lib/customers/anchos";
import { almacenDeLaBase, type AlmacenDeClientes } from "@/lib/customers/almacen";
import { almacenDemo } from "@/lib/customers/demo";
import { FichaEnVentana, selCls } from "./FichaDeCliente";
import { PedirVendedor } from "./PedirVendedor";
import { AjusteDeTiendas } from "./AjusteDeTiendas";
import { veLaFila } from "@/lib/customers/visibilidad";
import { MarcaDelTraslado } from "./AvisoDeTraslado";
import { marcaDeLaEmpresa, trasladoDeLaDemo, type ClienteDelTraslado } from "@/lib/customers/traslado";
import { SolicitudesDeCliente } from "./SolicitudesDeCliente";
import { BorradoresDelAlta } from "./BorradoresDelAlta";
import { borraBorrador, claveDeLosBorradores, leeBorradores, type BorradorGuardado } from "@/lib/customers/borradores-del-alta";
import { claveDelBorradorDelAlta } from "@/lib/customers/borrador-del-alta";
import { pendientes, type SolicitudDeCliente } from "@/lib/customers/solicitud-de-cliente";
import { BarraDeSeleccion } from "./BarraDeSeleccion";
import { MostrarN, useTamanoDeTabla } from "@/components/MostrarN";
import { filasQueSePintan } from "@/lib/mostrar-n";
import { alternaEmpresa, empresasElegidas, estaMarcada, marcaTodas } from "@/lib/customers/seleccion";
import { excelDeLaLista, nombreDelExcel } from "@/lib/customers/excel-de-la-lista";
import { exportaTablaExcel } from "@/lib/export-tabla";
import { vendedoresEnOrden, type Vendedor } from "@/lib/customers/vendedores";
import { columnasDelVendedor, conLosEncontrados, puedeAbrirCliente, RETARDO_DE_BUSQUEDA_MS, seBuscaEnTodaLaEmpresa } from "@/lib/customers/vendedor-por-tienda";
import type { Parche } from "@/lib/customers/reglas";
import { agrupaEnEmpresas, codigoDeMiTienda, empresasPorTienda, filasDeLaEmpresa, tiendasDeLaEmpresa } from "@/lib/customers/empresas";
import { alPulsarCabecera, esOrdenInicial, MAX_NIVELES, nivelDeOrden, opcionesDeColumna, ordenDesdeMenu, ORDENES_INICIALES } from "@/lib/customers/cabeceras";
import { empresasQueSeVen, filtrosQueSeVen, ordenesQueSeVen } from "@/lib/customers/lo-que-se-ve";
import { filtraPorVendedor, filtrosDeEntrada, TAMANO_INICIAL_DE_CLIENTES } from "@/lib/customers/vista-por-defecto";
import {
  alternaColumna, celda, claveDeColumnasDeClientes, CLAVE_HEREDADA_DE_COLUMNAS, colocaColumnaDeClientes, columnasAPintar, columnasDelSelector,
  estadoClase, estadoLabel, estaArchivado, FILTRO_INICIAL, motivoLabel, mueveColumnaDeClientes, nombreDeTienda,
  PREFERENCIA_INICIAL, preferenciaDeTexto, QB_ESTADOS, qbLabel, seMueveColumnaDeClientes, TIENDAS, tieneOrdenPropio,
  type ClaveDeColumna, type Cliente, type Filtro, type Orden, type PreferenciaDeColumnas,
} from "@/lib/customers/reglas";

type Estado = { tipo: "cargando" } | { tipo: "sinTabla" } | { tipo: "error"; texto: string } | { tipo: "listo"; /** La última relectura falló: se sigue viendo la lista de antes. */ fallo?: string };
/** La ficha abierta en su ventana; `editar`: abre ya editando («✏️ Editar» de la página, D-648). */
// D-857: `borrador`, el alta abre con el borrador elegido en «💾 Borradores».
type Ficha = { tipo: "ver"; cliente: Cliente; editar?: boolean } | { tipo: "nuevo"; borrador?: BorradorGuardado };

/** Cuántas filas se pintan de entrada y cuántas más con cada «ver más»: 1.349 filas de golpe pesan en un teléfono. */

/**
 * «Clientes» (migración 180): la lista maestra, con búsqueda, filtros por tienda y por columna, columnas elegibles y la
 * ficha de cada cliente en una ventana centrada (`FichaEnVentana`, D-654), con todos los campos, que edita quien puede. Las reglas viven en `lib/customers/reglas` y están
 * probadas sin navegador; la base las vuelve a exigir (RLS de la 180). Este componente lee, filtra y pinta, y cada
 * escritura va por el almacén, que devuelve la fila como quedó en la base: eso es lo que se pinta.
 */
// D-728: `esAdmin` es «puede asignar vendedores» (admin y gerente, `puedeAsignarVendedores`); `esVendedor` esconde tarjetas de la ficha.
// D-742: `puedePedirVendedor` es el gerente: no asigna, lo pide al admin; y ve solo su tienda, sin pastillas de tiendas.
// D-743 (216): `altaComoSolicitud` (vendedor, gerente): el alta se manda como solicitud y la aprueba el admin.
export function Clientes({ demo, puedeEditar, puedeDarDeAlta = false, esAdmin = false, puedeDecidirSolicitudes = false, puedeArchivar = false, esVendedor = false, veNotas = false, puedePedirVendedor = false, altaComoSolicitud = false, edicionComoSolicitud = false, userId, miTienda = null, demoTiendasQueVenTodo, demoTraslado }: { demo: boolean; puedeEditar: boolean; /** D-800 (226): la oficina pide altas sin editar. */ puedeDarDeAlta?: boolean; esAdmin?: boolean; /** D-865: decide solicitudes de cliente el admin del hub o el admin de Clientes (`rolEnClientes` → "admin", 241); no el gerente. */ puedeDecidirSolicitudes?: boolean; /** D-778: archiva solo el admin. */ puedeArchivar?: boolean; esVendedor?: boolean; /** D-NEXT (428): ve las notas internas (oficina y admins). */ veNotas?: boolean; puedePedirVendedor?: boolean; altaComoSolicitud?: boolean; /** D-780 (221): la edición del vendedor y del gerente es una solicitud que revisa el admin. */ edicionComoSolicitud?: boolean; userId: string; /** D-767: la tienda de quien mira (`profiles.store`): el alta la deja marcada. */ miTienda?: string | null; /** D-NEXT (385): solo la demo local de un vendedor (`?como=`): filtra como la base. */ demoTiendasQueVenTodo?: readonly string[]; /** D-NEXT (438): solo la demo: de qué tienda se fue y cuántos días le quedan. */ demoTraslado?: { tienda: string; dias: number } }) {
  const { t, lang } = usePrefs();
  const almacen: AlmacenDeClientes = useMemo(() => (demo ? almacenDemo() : almacenDeLaBase(createClient())), [demo]);

  const [lista, setLista] = useState<Cliente[]>([]);
  const [estado, setEstado] = useState<Estado>({ tipo: "cargando" });
  const [filtro, setFiltro] = useState<Filtro>(FILTRO_INICIAL);
  // El orden en niveles (D-650): el 1 manda, el 2 y el 3 desempatan. Y los filtros por columna, que se suman a los de
  // arriba. Son de la pantalla: al salir se pierden, como en las tablas del Gestor (D-360).
  const [ordenes, setOrdenes] = useState<Orden[]>([...ORDENES_INICIALES]);
  const [filtrosCol, setFiltrosCol] = useState<FiltrosPorColumna>({});
  const [prefCols, setPrefCols] = useState<PreferenciaDeColumnas>(PREFERENCIA_INICIAL);
  // «Mostrar 10/50/100/Todos» (sustituye al «Ver más»; D-918: «Todos» en vez de 1000): orden y filtros van sobre la lista entera; esto solo recorta lo pintado.
  const [cuantos, setCuantos] = useTamanoDeTabla("clientes", TAMANO_INICIAL_DE_CLIENTES);
  const [ficha, setFicha] = useState<Ficha | null>(null);
  // D-779: la ventana «Asignar vendedores» por iniciales (D-684) se quitó: el dueño la pidió solo para la carga inicial.
  // D-685: elegir varios clientes (filas de la base, todas las tiendas de cada empresa marcada) y hacerles lo mismo.
  const [elegidos, setElegidos] = useState<Set<number>>(() => new Set());
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  useEffect(() => {
    if (!esAdmin && !puedePedirVendedor) return;
    let cancelado = false;
    void almacen.vendedores().then((r) => { if (!cancelado && r.ok) setVendedores(vendedoresEnOrden(r.valor)); });
    return () => { cancelado = true; };
  }, [almacen, esAdmin, puedePedirVendedor]);
  // D-742: la ventana «Pedir vendedor al admin» del gerente, para el cliente de la ficha abierta.
  const [pidiendo, setPidiendo] = useState<Cliente | null>(null);
  // D-748: la vista ACOTADA es la de todos menos el admin (vendedor, gerente, oficina): su tienda, cuatro columnas fijas,
  // sin «⚙ Columnas», sin arrastre, sin pastillas de tiendas ni «Archivados», y la búsqueda en toda la empresa.
  const vistaAcotada = !esAdmin;
  // Help 2026-12-08 (Everto Prado): el vendedor pide al admin que un cliente que ve (sin asignar o de otro) sea suyo.
  const pideParaSi = esVendedor && !puedePedirVendedor && ficha?.tipo === "ver" && ficha.cliente.rep_id !== userId;
  const soloSuTienda = vistaAcotada;
  const cajaRef = useRef<HTMLDivElement>(null);

  const cargar = useCallback(async () => {
    const r = await almacen.leer();
    if (!r.ok) {
      const texto = mensajeDeErrorAlCargar(r.error);
      setEstado((antes) => (antes.tipo === "listo" ? { tipo: "listo", fallo: texto } : r.sinTabla ? { tipo: "sinTabla" } : { tipo: "error", texto }));
      return;
    }
    // D-NEXT (385): en la demo de un vendedor, la lista que le daría la base (en la base real lo hace la RLS).
    setLista(demo && esVendedor ? r.valor.filter((c) => veLaFila({ store: c.store, rep_id: c.rep_id ?? null, rep2_id: c.rep2_id ?? null, created_by: c.created_by ?? null }, { id: userId, role: "sales", store: miTienda, tiendasQueVenTodo: demoTiendasQueVenTodo ?? [], tiendasVencidas: demoTraslado && demoTraslado.dias <= 0 ? [demoTraslado.tienda] : [] })) : r.valor);
    setEstado({ tipo: "listo" });
  }, [almacen, demo, esVendedor, userId, miTienda, demoTiendasQueVenTodo, demoTraslado]);
  useEffect(() => { void cargar(); }, [cargar]);
  // La vista de entrada (`vista-por-defecto`): quien no es admin entra viendo SUS clientes, con el filtro de la columna
  // «Vendedor de comisión» puesto. Se pone UNA vez, al llegar la lista; después manda lo que la persona haga.
  const entradaPuesta = useRef(false);
  useEffect(() => {
    if (estado.tipo !== "listo" || entradaPuesta.current) return;
    entradaPuesta.current = true;
    const deEntrada = filtrosDeEntrada(lista, userId, esAdmin, esVendedor);
    if (Object.keys(deEntrada).length) setFiltrosCol((f) => (Object.keys(f).length ? f : deEntrada));
  }, [estado.tipo, lista, userId, esAdmin, esVendedor]);

  // D-743 (216): las solicitudes de cliente nuevo. El admin las ve todas (y decide); vendedor y gerente, las suyas.
  const [solicitudes, setSolicitudes] = useState<SolicitudDeCliente[]>([]);
  const [verSolicitudes, setVerSolicitudes] = useState(false);
  const [avisoDeSolicitud, setAvisoDeSolicitud] = useState<string | null>(null);
  const [falloDeSolicitudes, setFalloDeSolicitudes] = useState<string | null>(null);
  const cargaSolicitudes = useCallback(async () => {
    if (!esAdmin && !altaComoSolicitud && !edicionComoSolicitud) return;
    const r = await almacen.solicitudes();
    if (r.ok) setSolicitudes(r.valor);
    setFalloDeSolicitudes(r.ok ? null : mensajeDeErrorAlCargar(r.error));
  }, [almacen, esAdmin, altaComoSolicitud, edicionComoSolicitud]);
  useEffect(() => { void cargaSolicitudes(); }, [cargaSolicitudes]);
  // D-NEXT (438): las cuentas de la tienda de la que se fue, con sus días. Sin la 438 no hay ninguna y nada cambia.
  const [traslado, setTraslado] = useState<ReadonlyMap<number, ClienteDelTraslado>>(() => new Map());
  const cargaTraslado = useCallback(async () => {
    if (!esVendedor) return;
    if (demo) {
      if (!demoTraslado) return;
      const [l, s] = await Promise.all([almacen.leer(), almacen.solicitudes()]);
      if (l.ok && s.ok) setTraslado(trasladoDeLaDemo(l.valor, s.valor, { id: userId, store: miTienda }, demoTraslado));
      return;
    }
    const r = await almacen.clientesDelTraslado?.();
    if (r?.ok) setTraslado(r.valor);
  }, [almacen, demo, demoTraslado, esVendedor, userId, miTienda]);
  useEffect(() => { void cargaTraslado(); }, [cargaTraslado]);
  // `?solicitudes=1` abre el panel; `?solicitud=N` (el enlace de un aviso de la campana, D-867) lo abre con esa
  // solicitud ya abierta. Con `useSearchParams`: pulsar un aviso estando ya en Clientes también lo abre.
  const params = useSearchParams();
  const [solicitudInicial, setSolicitudInicial] = useState<number | null>(null);
  useEffect(() => {
    const una = solicitudDelEnlace(params.get("solicitud"));
    if (una !== null) { setSolicitudInicial(una); setVerSolicitudes(true); }
    else if (params.get("solicitudes")) setVerSolicitudes(true);
  }, [params]);
  const solicitudesPendientes = pendientes(solicitudes).length;

  // D-857 («show the list of the drafts separately so you can have many»): los borradores del alta de quien mira, en
  // este navegador (`borradores-del-alta.ts`). Leerlos pasa a la lista el borrador único de D-847, una vez. Se releen al
  // guardar o borrar uno en la ficha, y si cambian en otra pestaña (evento `storage`).
  const puedeCrear = puedeEditar || puedeDarDeAlta;
  const [borradores, setBorradores] = useState<BorradorGuardado[]>([]);
  const [verBorradores, setVerBorradores] = useState(false);
  const [verAjusteDeTiendas, setVerAjusteDeTiendas] = useState(false);
  // D-NEXT (389): qué otras tiendas aportan sus sin vendedor a este vendedor (Mission → McAllen), leído de la base.
  const [sinVendedorDeOtras, setSinVendedorDeOtras] = useState<Record<string, string[]> | null>(null);
  useEffect(() => {
    if (!esVendedor || !almacen.tiendasDeClientes) return;
    let vivo = true;
    void almacen.tiendasDeClientes().then((r) => {
      if (vivo && r.ok && r.valor.some((s) => Array.isArray(s.reps_see_unassigned_from))) setSinVendedorDeOtras(Object.fromEntries(r.valor.map((s) => [s.id, s.reps_see_unassigned_from ?? []])));
    });
    return () => { vivo = false; };
  }, [almacen, esVendedor]);
  // Lo que una solicitud de ayuda dirá de esta pantalla (D-901). Del cliente, solo el nombre de la cuenta.
  useContextoDeAyuda("clientes", contextoDeClientes({
    ficha: ficha?.tipo === "ver" ? { tipo: "ver", cuenta: ficha.cliente.account, editar: ficha.editar } : ficha ? { tipo: "nuevo" } : null,
    solicitudes: verSolicitudes, borradores: verBorradores, pidiendoVendedorPara: pidiendo?.account ?? null,
    buscando: !!filtro.busca?.trim(), elegidos: elegidos.size,
  }));
  const releeBorradores = useCallback(() => {
    if (!puedeCrear) return;
    setBorradores(leeBorradores(() => window.localStorage, userId));
  }, [puedeCrear, userId]);
  useEffect(() => {
    releeBorradores();
    const alCambiar = (e: StorageEvent) => {
      if (e.key === null || e.key === claveDeLosBorradores(userId) || e.key === claveDelBorradorDelAlta(userId)) releeBorradores();
    };
    window.addEventListener("storage", alCambiar);
    return () => window.removeEventListener("storage", alCambiar);
  }, [releeBorradores, userId]);
  const borrarBorrador = (b: BorradorGuardado) => {
    const ok = borraBorrador(() => window.localStorage, userId, b.id);
    releeBorradores();
    return ok;
  };

  // D-740 (215): el vendedor busca en TODA la empresa. Con dos letras o más, y tras un respiro, se pregunta a la base;
  // lo que llegue y no esté ya en su lista se pinta como fila que no se abre (`puedeAbrirCliente`).
  const [encontrados, setEncontrados] = useState<Cliente[]>([]);
  // Si esa búsqueda falla, no se dice «nada coincide»: no se sabe.
  const [falloDeBusqueda, setFalloDeBusqueda] = useState<string | null>(null);
  const [otraBusqueda, setOtraBusqueda] = useState(0);
  useEffect(() => {
    setFalloDeBusqueda(null);
    if (!seBuscaEnTodaLaEmpresa(filtro.busca, vistaAcotada)) { setEncontrados([]); return; }
    let vivo = true;
    const h = setTimeout(() => {
      void almacen.buscarEnTodaLaEmpresa(filtro.busca.trim()).then((r) => {
        if (!vivo) return;
        setEncontrados(r.ok ? r.valor : []);
        setFalloDeBusqueda(r.ok ? null : mensajeDeErrorAlCargar(r.error));
      });
    }, RETARDO_DE_BUSQUEDA_MS);
    return () => { vivo = false; clearTimeout(h); };
  }, [filtro.busca, vistaAcotada, almacen, otraBusqueda]);
  // Lo que solo llegó por la búsqueda viene con pocas columnas: no se abre, aunque diga ser suyo (438: la cuenta ya vencida).
  const enLista = useMemo(() => new Set(lista.map((c) => c.id)), [lista]);
  const listaConEncontrados = useMemo(() => conLosEncontrados(lista, encontrados), [lista, encontrados]);

  // «✏️ Editar» de la página del cliente (D-648) llega con `?editar=<id>`: al cargar la lista se abre la ventana de ese
  // cliente ya editando (D-654) y el parámetro se quita, para que recargar no la vuelva a abrir.
  const [editarPendiente, setEditarPendiente] = useState<number | null>(null);
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get("editar"));
    if (Number.isInteger(n) && n > 0) setEditarPendiente(n);
  }, []);
  useEffect(() => {
    if (editarPendiente == null || estado.tipo !== "listo") return;
    const c = lista.find((x) => x.id === editarPendiente);
    if (c) setFicha({ tipo: "ver", cliente: c, editar: true });
    setEditarPendiente(null);
    try { window.history.replaceState(null, "", window.location.pathname); } catch { /* sin historial: se queda el parámetro */ }
  }, [editarPendiente, estado.tipo, lista]);

  // Qué columnas y en qué orden: POR PERSONA, en este navegador (clave con el id del usuario, como los filtros guardados
  // de Órdenes). Si no hay nada suyo, se hereda la clave vieja sin usuario (`customers_cols`); si no hay nada o está
  // roto, las de entrada.
  useEffect(() => {
    try {
      const guardado = window.localStorage.getItem(claveDeColumnasDeClientes(userId)) ?? window.localStorage.getItem(CLAVE_HEREDADA_DE_COLUMNAS);
      if (guardado) setPrefCols(preferenciaDeTexto(guardado));
    } catch { /* privado, bloqueado o basura: se queda lo de entrada */ }
  }, [userId]);
  const cambiaColumnas = (f: (p: PreferenciaDeColumnas) => PreferenciaDeColumnas) => {
    setPrefCols((p) => {
      const next = f(p);
      try { window.localStorage.setItem(claveDeColumnasDeClientes(userId), JSON.stringify(next)); } catch { /* no se recuerda */ }
      return next;
    });
  };
  const alternar = (key: string) => cambiaColumnas((p) => ({ ...p, elegidas: alternaColumna(p.elegidas, key) }));

  // UNA fila por EMPRESA (189): las filas de la misma compañía en varias tiendas se pintan juntas, con sus tiendas en
  // pastillas; con una tienda elegida sale toda empresa con fila allí, enseñando la fila de esa tienda.
  // Ayuda 2026-12-16 (Everto): quien ve solo su tienda ve cada empresa por la fila de SU tienda (si la tiene).
  const tiendaPreferida = vistaAcotada ? codigoDeMiTienda(miTienda) : null;
  const empresas = useMemo(() => agrupaEnEmpresas(listaConEncontrados, filtro, tiendaPreferida), [listaConEncontrados, filtro, tiendaPreferida]);
  // D-740: el vendedor ve cuatro columnas fijas (cuenta, N.º tiendas, estado, vendedor), sin selector ni arrastre.
  const colsVisibles = vistaAcotada ? columnasDelVendedor() : columnasAPintar(prefCols);
  // Solo filtran y ordenan las columnas que se VEN (como Órdenes, D-360): el filtro o el orden de una columna escondida
  // con «⚙ Columnas» no manda a escondidas, y vuelve si se vuelve a enseñar. Con «Tienda» filtrada, cada empresa enseña
  // la fila de una tienda marcada, no otra con la marcada dentro del «+N» (`lo-que-se-ve`).
  const claveDeVistas = colsVisibles.map((c) => c.key).join("|");
  const clavesVistas = useMemo(() => claveDeVistas.split("|"), [claveDeVistas]);
  const filtrosVistos = useMemo(() => filtrosQueSeVen(filtrosCol, clavesVistas), [filtrosCol, clavesVistas]);
  const ordenesVistas = useMemo(() => ordenesQueSeVen(ordenes, clavesVistas), [ordenes, clavesVistas]);
  const enVista = (o: Orden[]) => ordenesQueSeVen(o, clavesVistas);
  const visibles = useMemo(() => empresasQueSeVen(empresas, filtrosVistos, ordenesVistas, clavesVistas), [empresas, filtrosVistos, ordenesVistas, clavesVistas]);
  // Los archivados (181) se esconden por defecto: las cuentas de las tiendas y el «N clientes» son de lo que se está viendo
  // (vivos, o archivados con el chip), no de la tabla entera. Y cuentan EMPRESAS, no filas.
  const vista = useMemo(() => agrupaEnEmpresas(lista, { ...FILTRO_INICIAL, archivados: filtro.archivados }), [lista, filtro.archivados]);
  const archivados = useMemo(() => agrupaEnEmpresas(lista, { ...FILTRO_INICIAL, archivados: true }).length, [lista]);
  const porTienda = useMemo(() => empresasPorTienda(vista), [vista]);
  // D-673: anchos que se arrastran, como en Órdenes (`tbl-resize`): nada salta de línea y lo que no cabe se corta con «…».
  const colw = useColWidthMap(llaveDeAnchos(userId), ANCHO_POR_DEFECTO, { minimo: ANCHO_MINIMO });
  const ancho = (k: string) => colw.widthOf(claveDeAncho(k), anchoDePartida(k));
  const filtradas = columnasFiltradas(filtrosVistos, clavesVistas);
  const nombreDe = (k: string) => { const c = columnasDelSelector(prefCols).find((x) => x.key === k); return c ? t(c.en, c.es) : k; };

  // El menú de la columna (el de Órdenes, D-275), en un portal: la caja de la tabla se desplaza y lo recortaría.
  const [abierta, setAbierta] = useState<ClaveDeColumna | null>(null);
  const [ancla, setAncla] = useState<DOMRect | null>(null);
  const celdas = useRef(new Map<string, HTMLElement>());
  const menuRef = useRef<HTMLDivElement>(null);
  const abrir = (key: ClaveDeColumna) => {
    if (abierta === key) { setAbierta(null); return; }
    const el = celdas.current.get(key);
    if (el) setAncla(el.getBoundingClientRect());
    setAbierta(key);
  };
  useEffect(() => {
    if (!abierta) return;
    const recoloca = () => { const el = celdas.current.get(abierta); if (el) setAncla(el.getBoundingClientRect()); };
    window.addEventListener("scroll", recoloca, true);
    window.addEventListener("resize", recoloca);
    return () => { window.removeEventListener("scroll", recoloca, true); window.removeEventListener("resize", recoloca); };
  }, [abierta]);
  useCierraAlSalir(!!abierta, () => setAbierta(null), () => [menuRef.current, abierta ? celdas.current.get(abierta) : null]);
  // Ayuda de Roberto (2026-12-05): «Allow admin to export to excel». Solo el admin (`puedeArchivar`, D-778); lo que se ve.
  const [exportando, setExportando] = useState(false);
  const exportaExcel = async () => {
    setExportando(true);
    try {
      const { cabeceras, filas } = excelDeLaLista(visibles, colsVisibles, t);
      await exportaTablaExcel(nombreDelExcel(), t("Customers", "Clientes"), cabeceras, filas);
    } finally { setExportando(false); }
  };
  // «Need a select all option»: la casilla de la cabecera marca o desmarca todas las empresas que deja el filtro.
  const todasMarcadas = visibles.length > 0 && visibles.every((e) => estaMarcada(elegidos, e.filas.map((f) => f.id)));
  const algunaMarcada = visibles.some((e) => e.filas.some((f) => elegidos.has(f.id)));
  const quitaFiltroDe = (key: string) => setFiltrosCol((f) => { const n = { ...f }; delete n[key]; return n; });

  // Arrastrar una cabecera y soltarla en otra (D-650): HTML5 drag & drop, de escritorio; en el teléfono las columnas
  // se mueven con las flechas de «⚙ Columnas». El orden es el mismo que guarda el selector.
  const [arrastrada, setArrastrada] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const suelta = (destino: string) => {
    if (arrastrada && arrastrada !== destino) cambiaColumnas((p) => colocaColumnaDeClientes(p, arrastrada, destino));
    setArrastrada(null);
    setSobre(null);
  };

  /** Lo que devolvió la base se pone en su sitio. */
  // `creados`: en un alta en varias tiendas (D-664), todas las filas nuevas, para que la ventana enseñe sus pastillas.
  // Lo que la barra guardó, pintado sin releer: el parche, y el nombre del vendedor si lo lleva.
  const alGuardarVarios = (ids: readonly number[], parche: Parche) => {
    const set = new Set(ids);
    const conNombre = {
      ...("rep_id" in parche ? { rep_name: vendedores.find((v) => v.id === parche.rep_id)?.full_name ?? null } : {}),
      ...("rep2_id" in parche ? { rep2_name: vendedores.find((v) => v.id === parche.rep2_id)?.full_name ?? null } : {}),
    };
    setLista((l) => l.map((c) => (set.has(c.id) ? ({ ...c, ...(parche as Partial<Cliente>), ...conNombre } as Cliente) : c)));
  };
  const alGuardar = (c: Cliente, creados: Cliente[] = []) => {
    const nuevas = [c, ...creados.filter((x) => x.id !== c.id)];
    setLista((l) => nuevas.reduce((acc, n) => (acc.some((x) => x.id === n.id) ? acc.map((x) => (x.id === n.id ? n : x)) : [...acc, n]), l));
    setFicha({ tipo: "ver", cliente: c });
  };

  // Al volver a la ventana (`al-volver.ts`): solo los clientes tocados desde lo último que se tiene; si no cuadra cuántos
  // ve (uno que pasó a otro vendedor), la lista entera. Y las solicitudes, solo si cambió cuáles esperan decisión.
  useAlVolver(async () => {
    const desde = desdeCuando(lista);
    if (estado.tipo !== "listo" || !desde || !almacen.cambiados) await cargar();
    else {
      const r = await almacen.cambiados(desde);
      if (r.ok && !conLasCambiadas(lista, r.valor)) await cargar();
      else if (r.ok) { setLista((prev) => fundeCambiadas(prev, r.valor.filas)); setEstado({ tipo: "listo" }); }
    }
    if ((!esAdmin && !altaComoSolicitud && !edicionComoSolicitud) || !almacen.solicitudesAbiertas) return;
    const abiertas = await almacen.solicitudesAbiertas();
    const mias = solicitudes.filter((s) => s.status === "pending" || s.status === "review").map((s) => `${s.id}:${s.status}`);
    if (falloDeSolicitudes !== null || (abiertas.ok && [...abiertas.valor].sort().join() !== mias.sort().join())) await cargaSolicitudes();
  }, { activo: !demo, pausado: !!ficha || verSolicitudes || verBorradores || verAjusteDeTiendas || !!pidiendo || !!abierta });

  // La tabla vacía dice por qué (solo texto: nada de esto cambia qué filas salen).
  const porQueVacia = () => {
    if (falloDeBusqueda) return t("The search in the whole company did not work, so there may be matches that are not here.", "La búsqueda en toda la empresa no funcionó; puede haber coincidencias que aquí no salen.");
    if (lista.length === 0) return t("No customers yet.", "Aún no hay clientes.");
    if (filtro.archivados && vista.length === 0) return t("Nothing is archived.", "No hay nada archivado.");
    if (filtro.busca.trim()) return t(`Nothing matches «${filtro.busca.trim()}». Check the spelling or clear the search.`, `Nada coincide con «${filtro.busca.trim()}». Revisa cómo está escrito o borra la búsqueda.`);
    if (filtro.tienda && (porTienda.get(filtro.tienda) ?? 0) === 0) return t(`No customers buy at ${nombreDeTienda(filtro.tienda)}.`, `Ningún cliente compra en ${nombreDeTienda(filtro.tienda)}.`);
    return t("The filters hide every customer. «Clear filters» shows them all.", "Los filtros esconden a todos los clientes. «Quitar filtros» los enseña todos.");
  };

  return (
    // Vista previa de diseño (rama design/clientes-preview): `clientes-app` ancla la capa visual de `clientes.css`.
    <main className="clientes-app mx-auto max-w-screen-2xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3" data-cli-cabecera>
        <div className="cli-titulo">
          <h1 className="text-2xl font-semibold">{t("Customers", "Clientes")}</h1>
          <p className="text-sm text-slate-500" title={t(
              "The master customer list: one row per company, with the stores where it buys. Click a row to open its card and switch stores.",
              "La lista maestra de clientes: una fila por empresa, con las tiendas donde compra. Toca una fila para abrir su ficha y cambiar de tienda.",
            )}>
            {t(
              "The master customer list: one row per company, with the stores where it buys. Click a row to open its card and switch stores.",
              "La lista maestra de clientes: una fila por empresa, con las tiendas donde compra. Toca una fila para abrir su ficha y cambiar de tienda.",
            )}
          </p>
        </div>
        <div className="cli-acciones flex items-center gap-2">
          {!vistaAcotada && (
          <SelectorDeColumnas
            columnas={columnasDelSelector(prefCols)}
            elegidas={prefCols.elegidas}
            onAlterna={alternar}
            rotulo={(c) => t(c.en, c.es)}
            titulo={t("Columns", "Columnas")}
            nota={t("All the columns of the Excel. Remembered for you in this browser.", "Todas las columnas del Excel. Se recuerdan para ti en este navegador.")}
            t={t}
            mover={{
              seMueve: (key, delta) => seMueveColumnaDeClientes(prefCols, key, delta),
              onMueve: (key, delta) => cambiaColumnas((p) => mueveColumnaDeClientes(p, key, delta)),
              ordenPropio: tieneOrdenPropio(prefCols.orden),
              onRestablece: () => cambiaColumnas((p) => ({ ...p, orden: null })),
            }}
          />
          )}
          {puedeArchivar && estado.tipo === "listo" && (
            <Button variant="outline" onClick={() => void exportaExcel()} disabled={exportando || visibles.length === 0} data-exportar-excel
              title={t("Download what you see (filters, sort and columns) as an Excel file", "Descarga lo que ves (filtros, orden y columnas) en un Excel")}>
              ⬇ {exportando ? t("Exporting…", "Exportando…") : t("Export to Excel", "Exportar a Excel")}
            </Button>
          )}
          {/* D-NEXT (385): qué ve el vendedor en cada tienda; lo cambia el admin. */}
          {puedeDecidirSolicitudes && (
            <Button variant="outline" onClick={() => setVerAjusteDeTiendas(true)} data-abrir-ajuste-de-tiendas
              title={t("What sales reps see in each store", "Qué ven los vendedores en cada tienda")}>
              🏬 {t("Rep visibility", "Vista del vendedor")}
            </Button>
          )}
          {(esAdmin || altaComoSolicitud || edicionComoSolicitud) && (
            <Button variant="outline" onClick={() => setVerSolicitudes(true)} data-abrir-solicitudes>
              📝 {t("Requests", "Solicitudes")} {solicitudesPendientes > 0 && <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800" data-solicitudes-pendientes>{solicitudesPendientes}</span>}
              {falloDeSolicitudes !== null && <span className="ml-1 rounded-full bg-red-100 px-1.5 text-xs text-red-800" title={t("The requests could not be read", "No se pudieron leer las solicitudes")} data-solicitudes-fallo>!</span>}
            </Button>
          )}
          {/* D-857: los borradores del alta, aparte, junto a «+ Nuevo cliente». Solo si hay alguno y solo quien puede crear. */}
          {puedeCrear && borradores.length > 0 && (
            <Button variant="outline" onClick={() => setVerBorradores(true)} data-abrir-borradores>
              💾 {t("Drafts", "Borradores")} <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600" data-cuantos-borradores>{borradores.length}</span>
            </Button>
          )}
          {/* D-800 (226): la oficina no edita pero sí pide el alta (`puedeDarDeAlta`). */}
          {(puedeEditar || puedeDarDeAlta) && <Button onClick={() => setFicha({ tipo: "nuevo" })}>+ {altaComoSolicitud ? t("Request new customer", "Solicitar cliente nuevo") : t("New customer", "Nuevo cliente")}</Button>}
        </div>
      </div>

      {/* Tiendas y filtros en una sola fila (la vista previa de diseño): son dos grupos, como antes, dentro de `cli-barra`. */}
      <div className="cli-barra">
      {/* Las tiendas, con su cuenta: pulsar una filtra; otra vez, todas. */}
      <div className="cli-tiendas mb-3 flex flex-wrap gap-2" role="group" aria-label={t("Stores", "Tiendas")}>
        {/* D-742: quien ve solo su tienda (vendedor, gerente) no tiene pastillas de tiendas que elegir. */}
        {!soloSuTienda && (
          <>
        <button type="button" onClick={() => setFiltro((f) => ({ ...f, tienda: "" }))} className={chip(filtro.tienda === "")} data-pastillas-de-tiendas>
          {t("All stores", "Todas las tiendas")} <span className="text-slate-400">{vista.length}</span>
        </button>
        {[...TIENDAS.map((x) => x.code), ...[...porTienda.keys()].filter((k) => !TIENDAS.some((x) => x.code === k))].map((code) => (
          <button key={code} type="button" onClick={() => setFiltro((f) => ({ ...f, tienda: f.tienda === code ? "" : code }))} className={chip(filtro.tienda === code)}>
            {nombreDeTienda(code)} <span className="text-slate-400">{porTienda.get(code) ?? 0}</span>
          </button>
        ))}
          </>
        )}
        {/* Los archivados (181): escondidos por defecto; el chip enseña SOLO esos. */}
        {esAdmin && (
        <button
          type="button"
          onClick={() => setFiltro((f) => ({ ...f, archivados: !f.archivados }))}
          className={cn(chip(filtro.archivados), "ml-auto")}
          aria-pressed={filtro.archivados}
          data-chip-archivados
        >
          {t("Archived", "Archivados")} <span className="text-slate-400">{archivados}</span>
        </button>
        )}
      </div>

      <div className="cli-filtros mb-4 flex flex-wrap items-center gap-2">
        <Input
          className="max-w-xs"
          placeholder={t("Search account, contact, phone, email, rep…", "Buscar cuenta, contacto, teléfono, correo, vendedor…")}
          value={filtro.busca}
          onChange={(e) => setFiltro((f) => ({ ...f, busca: e.target.value }))}
        />
        {/* Sin el desplegable de estado (D-650, el dueño: «we don't need the all statuses in the customer view»): el estado
            se filtra en el menú de su columna, «Estado (tienda)». */}
        <select className={selCls} value={filtro.qb} onChange={(e) => setFiltro((f) => ({ ...f, qb: e.target.value }))} aria-label="QuickBooks">
          <option value="">{t("QB: all", "QB: todos")}</option>
          {QB_ESTADOS.map((q) => <option key={q} value={q}>{qbLabel(q, t)}</option>)}
        </select>
        {(filtro.busca || filtro.tienda || filtro.qb || filtro.archivados || filtradas.length > 0) && (
          <Button variant="ghost" size="sm" onClick={() => { setFiltro(FILTRO_INICIAL); setFiltrosCol({}); }}>{t("Clear filters", "Quitar filtros")}</Button>
        )}
        <span className="ml-auto text-sm text-slate-500">
          {visibles.length === vista.length ? `${vista.length}` : `${visibles.length} / ${vista.length}`}{" "}
          {filtro.archivados ? t("archived", "archivados") : t("customers", "clientes")}
        </span>
      </div>
      </div>

      {/* Qué columnas filtran y por qué columnas se ordena, dicho con palabras: un filtro que se olvida puesto esconde
          clientes (D-297), y el orden en niveles no se lee de un vistazo en las flechas. */}
      {(filtradas.length > 0 || !esOrdenInicial(ordenesVistas)) && (
        <div className="cli-aviso-filtros mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
          {filtradas.length > 0 && (
            // «Have X to allow clear filters»: cada columna filtrada con su ✕, y «✕ Clear filters» para todas.
            <span className="inline-flex flex-wrap items-center gap-1" data-filtrado-por title={textoDeColumnas(filtradas.map(nombreDe), t("and", "y"), (n) => t(`${n} more`, `${n} más`))}>
              🔎 <b>{t("Filtered by", "Filtrado por")}:</b>
              {filtradas.map((k) => (
                <span key={k} className="inline-flex items-center gap-1 rounded-full border border-clay-200 bg-clay-50 py-0.5 pl-2 pr-1 text-xs text-clay-700" data-filtro-puesto={k}>
                  {nombreDe(k)}
                  <button type="button" className="rounded-full px-1 leading-none hover:bg-clay-200" onClick={() => quitaFiltroDe(k)}
                    aria-label={t(`Remove the ${nombreDe(k)} filter`, `Quitar el filtro de ${nombreDe(k)}`)} title={t("Remove this filter", "Quitar este filtro")} data-quitar-filtro={k}>✕</button>
                </span>
              ))}
              <Button variant="ghost" size="sm" onClick={() => setFiltrosCol({})} data-quitar-filtros-de-columna>✕ {t("Clear filters", "Quitar filtros")}</Button>
            </span>
          )}
          {!esOrdenInicial(ordenesVistas) && (
            <span className="inline-flex flex-wrap items-center gap-1" data-ordenado-por>
              <b>{t("Sorted by", "Ordenado por")}:</b>
              {ordenesVistas.map((o, i) => (
                <span key={o.por} className="rounded-full border border-clay-200 bg-clay-50 px-2 py-0.5 text-xs text-clay-700">
                  {i + 1} · {nombreDe(o.por)} {o.desc ? "↓" : "↑"}
                </span>
              ))}
              <Button variant="ghost" size="sm" onClick={() => setOrdenes([...ORDENES_INICIALES])}>✕ {t("Remove sort", "Quitar orden")}</Button>
            </span>
          )}
        </div>
      )}

      {avisoDeSolicitud && (
        <p className="mb-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status" data-aviso-de-solicitud data-cli-aviso="ok">
          {avisoDeSolicitud} <button type="button" className="ml-2 underline" onClick={() => setAvisoDeSolicitud(null)}>{t("Close", "Cerrar")}</button>
        </p>
      )}
      {estado.tipo === "cargando" && <p className="text-sm text-slate-500">{t("Loading…", "Cargando…")}</p>}
      {estado.tipo === "sinTabla" && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" data-cli-aviso="ambar">
          {t("The customers table does not exist yet (migration 180 is not applied).", "La tabla de clientes aún no existe (la migración 180 no está aplicada).")}
        </p>
      )}
      {estado.tipo === "error" && <AvisoDeFallo className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-cli-aviso="error" onReintentar={() => void cargar()} texto={t("Could not load the customers: ", "No se pudieron cargar los clientes: ") + estado.texto} />}
      {estado.tipo === "listo" && estado.fallo !== undefined && (
        <AvisoDeFallo className="mb-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-cli-aviso="relectura" onReintentar={() => void cargar()}
          texto={t("The list could not be refreshed; this is the last one loaded: ", "No se pudo actualizar la lista; esta es la última que se cargó: ") + estado.fallo} />
      )}
      {estado.tipo === "listo" && falloDeBusqueda !== null && (
        <AvisoDeFallo className="mb-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-busqueda-fallida onReintentar={() => setOtraBusqueda((n) => n + 1)}
          texto={t("Could not search the whole company: ", "No se pudo buscar en toda la empresa: ") + falloDeBusqueda} />
      )}

      {/* Cabecera bloqueada y barra de arriba (D-649), como Órdenes desde D-398. Roberto: «Need to be able to scroll down and
          still see headers» y «the bar is at the very bottom so probably better to have the bar above the locked headers». La
          caja lleva alto propio (el de la ventana menos 150 px, el de `.tbl-caja`): se desplaza ella en las dos direcciones, la
          cabecera se pega a su borde de arriba (`sticky top-0`) y su barra de abajo queda en pantalla; `BarraSuperior` pone
          otra encima de la cabecera que mueve la caja a lo ancho. */}
      {estado.tipo === "listo" && esAdmin && elegidos.size > 0 && (
        <BarraDeSeleccion ids={[...elegidos]} empresas={empresasElegidas(elegidos, visibles)} totalVisibles={visibles.length} vendedores={vendedores}
          almacen={almacen} onGuardados={alGuardarVarios} onTodas={() => setElegidos((s) => marcaTodas(s, visibles))} onLimpia={() => setElegidos(new Set())} t={t} />
      )}
      {estado.tipo === "listo" && <BarraSuperior caja={cajaRef} />}
      {estado.tipo === "listo" && (
        <div ref={cajaRef} data-caja-de-clientes className="max-h-[calc(100dvh-150px)] overflow-auto rounded-lg border border-slate-200 bg-white">
          <table className="tbl-resize text-sm" style={anchoDeTabla(colsVisibles.map((c) => ancho(c.key)))} data-tabla-de-clientes>
            <colgroup>{colsVisibles.map((c) => <col key={c.key} style={{ width: ancho(c.key) }} />)}</colgroup>
            <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 shadow-[0_1px_0_0_rgb(226,232,240)]">
              <tr>
                {colsVisibles.map((c) => {
                  // D-650: el nombre ordena (Mayús+clic añade un nivel), el ▾ abre el menú de la columna, y la cabecera
                  // entera se arrastra para cambiarla de sitio.
                  const nivel = nivelDeOrden(ordenesVistas, c.key);
                  const hayFiltro = (filtrosCol[c.key]?.size ?? 0) > 0;
                  return (
                    <th
                      key={c.key}
                      data-columna={c.key}
                      draggable={!vistaAcotada}
                      onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.key); e.dataTransfer.effectAllowed = "move"; setArrastrada(c.key); }}
                      onDragOver={(e) => { if (arrastrada && arrastrada !== c.key) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setSobre(c.key); } }}
                      onDragLeave={() => setSobre((s) => (s === c.key ? null : s))}
                      onDrop={(e) => { e.preventDefault(); suelta(c.key); }}
                      onDragEnd={() => { setArrastrada(null); setSobre(null); }}
                      className={cn(
                        "select-none whitespace-nowrap px-3 py-2",
                        arrastrada === c.key && "opacity-40",
                        sobre === c.key && "bg-clay-100",
                      )}
                      aria-sort={nivel?.nivel === 1 ? (nivel.desc ? "descending" : "ascending") : "none"}
                    >
                      {c.key === "account" && esAdmin && (
                        <input type="checkbox" className="mr-1.5 h-4 w-4 cursor-pointer align-middle accent-clay-600" checked={todasMarcadas}
                          ref={(el) => { if (el) el.indeterminate = algunaMarcada && !todasMarcadas; }}
                          onChange={() => setElegidos(todasMarcadas ? new Set() : (s) => marcaTodas(s, visibles))}
                          onMouseDown={(e) => e.stopPropagation()} draggable={false}
                          aria-label={t("Select all", "Elegir todos")} title={todasMarcadas ? t("Clear selection", "Quitar selección") : t(`Select all ${visibles.length}`, `Elegir los ${visibles.length}`)} data-elegir-todos />
                      )}
                      <span className="inline-flex items-center gap-0.5" ref={(el) => { if (el) celdas.current.set(c.key, el); else celdas.current.delete(c.key); }}>
                        <button
                          type="button"
                          className="cursor-grab hover:text-clay-700"
                          onClick={(e) => setOrdenes((o) => alPulsarCabecera(enVista(o), c.key, e.shiftKey))}
                          title={t("Click: sort by this · Shift+click: add as next sort level · Drag: move the column", "Clic: ordenar por esta · Mayús+clic: añadirla como siguiente orden · Arrastrar: mover la columna")}
                        >
                          {t(c.en, c.es)}
                          {nivel && (
                            <span className="ml-1 font-semibold text-clay-700" data-nivel={nivel.nivel}>
                              <sup>{nivel.nivel}</sup>{nivel.desc ? "↓" : "↑"}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          className={cn("rounded px-1 text-sm leading-none", hayFiltro ? "bg-clay-100 font-bold text-clay-700" : "text-slate-400 hover:bg-slate-100 hover:text-slate-700")}
                          onClick={(e) => { e.stopPropagation(); abrir(c.key); }}
                          aria-label={t(`Sort and filter ${c.en}`, `Ordenar y filtrar ${c.es}`)}
                          title={t("Sort and filter", "Ordenar y filtrar")}
                          data-filtro-de={c.key}
                          data-filtrada={hayFiltro ? "1" : undefined}
                        >
                          ▾
                        </button>
                      </span>
                      {/* D-673: el asa para ensanchar la columna (doble clic: vuelve a su ancho de partida). Su `mousedown` no
                          deja empezar el arrastre de la cabecera (D-650): `startResize` lo cancela. */}
                      <span className="col-resizer" onMouseDown={colw.startResize(claveDeAncho(c.key), anchoDePartida(c.key))} onDoubleClick={() => colw.resetCol(claveDeAncho(c.key))}
                        title={t("Drag to change the width; double-click to reset", "Arrastra para cambiar el ancho; doble clic para restablecer")} data-asa-de={c.key} />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibles.length === 0 && (
                <tr data-cli-vacia><td colSpan={colsVisibles.length} className="px-3 py-6 text-center text-slate-500">
                  {porQueVacia()}
                  {/* Con el filtro de vendedor puesto (el de entrada de quien no es admin), «Ver todos» a un clic. */}
                  {filtraPorVendedor(filtrosVistos) && (
                    <Button variant="outline" size="sm" className="ml-2" data-ver-todos onClick={() => setFiltrosCol(({ rep_id: _mios, ...resto }) => resto)}>
                      {t("Show all customers", "Ver todos los clientes")}
                    </Button>
                  )}
                </td></tr>
              )}
              {visibles.slice(0, filasQueSePintan(cuantos, visibles.length)).map(({ clave, filas, principal: c }) => {
                // D-740: el vendedor abre solo los suyos; los demás se ven y no se abren.
                const abrible = puedeAbrirCliente(c, { esVendedor, userId, miTienda, sinVendedorDeOtras }) && (!esVendedor || enLista.has(c.id));
                const marca = traslado.size ? marcaDeLaEmpresa(filas, traslado) : null;
                return (
                <tr
                  key={clave}
                  onClick={() => { if (abrible) setFicha({ tipo: "ver", cliente: c }); }}
                  className={cn("border-t border-slate-100", abrible ? "cursor-pointer hover:bg-clay-50" : "cursor-not-allowed text-slate-500", estaArchivado(c) && "opacity-60")}
                  data-archivado={estaArchivado(c) ? "1" : undefined}
                  data-no-se-abre={abrible ? undefined : "1"}
                  title={abrible ? undefined : c.rep_id === userId ? t("From your previous store: it can't be opened anymore", "De tu tienda anterior: ya no se abre") : t("Another rep's customer: it can't be opened", "Cliente de otro vendedor: no se abre")}
                >
                  {colsVisibles.map((col) => (
                    <td key={col.key} className={cn("px-3 py-2", col.key === "account" && "font-medium text-slate-900", (col.key === "credit_limit" || col.key === "euler_limit" || col.key === "store_count") && "text-right tabular-nums")}
                      title={col.key === "account" ? c.account : col.key === "store" ? undefined : celda(c, col.key, t)}>
                      {col.key === "account" ? (
                        <span className="inline-flex items-center gap-1.5">
                          {/* D-685: la casilla para elegir la empresa entera (todas sus tiendas). Su clic no abre la ficha. */}
                          {esAdmin && (
                            <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer accent-clay-600" checked={estaMarcada(elegidos, filas.map((f) => f.id))}
                              onClick={(e) => e.stopPropagation()} onChange={() => setElegidos((s) => alternaEmpresa(s, filas.map((f) => f.id)))}
                              aria-label={t(`Select ${c.account}`, `Elegir ${c.account}`)} data-elegir={c.id} />
                          )}
                          {estaArchivado(c) ? (
                            <>
                              <span className="line-through">{c.account}</span>
                              <Badge className="border-slate-200 bg-slate-100 text-slate-500">{t("Archived", "Archivado")} · {motivoLabel(c.archived_reason, t)}</Badge>
                            </>
                          ) : c.account}
                          {marca && <MarcaDelTraslado marca={marca} t={t} />}
                          {/* Sin enlace «ficha» (D-654): el clic en la fila ya abre la ficha completa, en su ventana. */}
                        </span>
                      ) : col.key === "store" ? (
                        // Las tiendas de la empresa (189): la que se enseña, y «+N» por las demás, que se nombran en su título
                        // (D-673, Roberto: «Instead of showing all, show store+3 or +2 so it doesnt take up more space»).
                        (() => {
                          const { principal: p, otras } = tiendasDeLaCelda(filas, c);
                          return (
                            <span className="inline-flex items-center gap-1" data-tiendas={filas.length}>
                              <span className="whitespace-nowrap rounded-full border border-clay-200 bg-clay-50 px-2 py-0.5 text-xs font-medium text-clay-700" title={p.account}>{nombreDeTienda(p.store)}</span>
                              {otras.length > 0 && (
                                <span className="whitespace-nowrap rounded-full border border-slate-200 px-1.5 py-0.5 text-xs text-slate-500" data-mas-tiendas={otras.length}
                                  title={otras.map((f) => nombreDeTienda(f.store)).join(", ")}>+{otras.length}</span>
                              )}
                            </span>
                          );
                        })()
                      ) : col.key === "store_count" ? (
                        <span data-n-tiendas={tiendasDeLaEmpresa({ filas })}>{tiendasDeLaEmpresa({ filas })}</span>
                      ) : col.key === "status_store" || col.key === "status_group" ? (
                        <Badge className={cn("whitespace-nowrap", estadoClase(c[col.key]))}>{estadoLabel(c[col.key], t)}</Badge>
                      ) : col.key === "qb_status" && c.qb_status === "NOT FOUND IN UPDATE" ? (
                        <span className="text-amber-700">{qbLabel(c.qb_status, t)}</span>
                      ) : (
                        celda(c, col.key, t)
                      )}
                    </td>
                  ))}
                </tr>
                );
              })}
            </tbody>
          </table>
          {visibles.length > 10 && (
            <div className="border-t border-slate-100 p-3">
              <MostrarN valor={cuantos} onCambio={setCuantos} total={visibles.length} />
            </div>
          )}
        </div>
      )}

      {abierta && ancla && createPortal(
        (() => {
          const col = colsVisibles.find((c) => c.key === abierta);
          if (!col) return null;
          const opciones = opcionesDeColumna(empresas, filtrosVistos, abierta, t);
          const nivel = nivelDeOrden(ordenesVistas, abierta);
          return (
            <ColumnFilterMenu
              key={abierta}
              menuRef={menuRef}
              col={col}
              options={opciones}
              active={filtrosCol[abierta]}
              orden={nivel ? (nivel.desc ? "desc" : "asc") : null}
              onOrdenar={(dir) => { setOrdenes((o) => ordenDesdeMenu(enVista(o), abierta, dir)); setAbierta(null); }}
              masOrden={!nivel && (
                // En una línea: el menú mide 320 px y con dos líneas «Limpiar» y «Aplicar» quedaban cortados (medido a 1440).
                <button
                  type="button"
                  className="col-opt col-orden"
                  data-anade-nivel
                  onClick={() => { setOrdenes((o) => alPulsarCabecera(enVista(o), abierta, true)); setAbierta(null); }}
                  title={ordenesVistas.length < MAX_NIVELES
                    ? t("Add as the next sort: it breaks ties of the levels above", "Añadir como siguiente orden: desempata a los niveles de arriba")
                    : t(`Replaces level ${MAX_NIVELES}, the last one to break ties`, `Sustituye al nivel ${MAX_NIVELES}, el último en desempatar`)}
                >
                  + {t(`Then by this (level ${Math.min(ordenesVistas.length + 1, MAX_NIVELES)})`, `Añadir como nivel ${Math.min(ordenesVistas.length + 1, MAX_NIVELES)}`)}
                </button>
              )}
              lang={lang}
              t={t}
              style={posicionDelMenu(ancla, { ancho: window.innerWidth, alto: window.innerHeight })}
              // Con todo marcado no filtra nada: se quita, para que el ▾ no diga que hay filtro.
              onApply={(marcados) => {
                if (opciones.every((o) => marcados.has(o.key))) quitaFiltroDe(abierta);
                else setFiltrosCol((f) => ({ ...f, [abierta]: marcados }));
                setAbierta(null);
              }}
              onClear={() => { quitaFiltroDe(abierta); setAbierta(null); }}
              onClose={() => setAbierta(null)}
            />
          );
        })(),
        document.body,
      )}

      {/* La ficha en una ventana centrada, como la de una orden en Entregas (D-654): el clic en una fila la abre; se cierra
          con un clic fuera, ✕ o Escape. Sustituye al cajón lateral. */}
      {ficha && (
        <FichaEnVentana
          cliente={ficha.tipo === "ver" ? ficha.cliente : null}
          hermanas={ficha.tipo === "ver" ? filasDeLaEmpresa(lista, lista.find((x) => x.id === ficha.cliente.id) ?? ficha.cliente) : []}
          lista={lista}
          onCambia={(c) => setFicha({ tipo: "ver", cliente: c })}
          // D-NEXT (427): la oficina no edita, pero pide la edición (como ventas): la ficha le enseña «Solicitar edición».
          puedeEditar={puedeEditar || (ficha.tipo === "ver" && edicionComoSolicitud) || (ficha.tipo === "nuevo" && puedeDarDeAlta)}
          puedeSubirArchivos={puedeEditar}
          puedeArchivar={puedeArchivar}
          esVendedor={esVendedor}
          veNotas={veNotas}
          puedePedirVendedor={puedePedirVendedor || pideParaSi}
          onPedirVendedor={ficha.tipo === "ver" ? () => setPidiendo(ficha.cliente) : undefined}
          pedirParaMi={pideParaSi}
          yo={userId}
          miTienda={miTienda}
          altaComoSolicitud={altaComoSolicitud}
          edicionComoSolicitud={edicionComoSolicitud}
          lang={lang}
          onSolicitado={(s) => { setFicha(null); setAvisoDeSolicitud(t(`Request #${s.id} sent to the admin ✓ You'll see it under Requests.`, `Solicitud #${s.id} enviada al admin ✓ La verás en «Solicitudes».`)); void cargaSolicitudes(); }}
          almacen={almacen}
          traslado={ficha.tipo === "ver" ? traslado.get(ficha.cliente.id) ?? null : null}
          onTiendaPedida={() => { void cargaSolicitudes(); void cargaTraslado(); }}
          onClose={() => setFicha(null)}
          onGuardado={alGuardar}
          editarAlAbrir={ficha.tipo === "ver" && ficha.editar === true}
          borradorAlAbrir={ficha.tipo === "nuevo" ? ficha.borrador ?? null : null}
          onBorradores={releeBorradores}
          t={t}
        />
      )}
      {verBorradores && (
        <BorradoresDelAlta
          borradores={borradores}
          lang={lang}
          onAbrir={(b) => { setVerBorradores(false); setFicha({ tipo: "nuevo", borrador: b }); }}
          onBorrar={borrarBorrador}
          onClose={() => setVerBorradores(false)}
          t={t}
        />
      )}
      {verSolicitudes && (
        <SolicitudesDeCliente inicial={solicitudInicial} solicitudes={solicitudes} clientes={lista} esAdmin={puedeDecidirSolicitudes} esVendedor={esVendedor} almacen={almacen} onDecidida={() => { void cargar(); void cargaSolicitudes(); }} onClose={() => { setVerSolicitudes(false); setSolicitudInicial(null); }} t={t} fallo={falloDeSolicitudes} onReintentar={() => void cargaSolicitudes()} />
      )}
      {verAjusteDeTiendas && <AjusteDeTiendas almacen={almacen} onClose={() => setVerAjusteDeTiendas(false)} t={t} />}
      {pidiendo && <PedirVendedor cliente={pidiendo} vendedores={vendedores} paraMi={esVendedor && !puedePedirVendedor} onClose={() => setPidiendo(null)} t={t} />}
    </main>
  );
}

const chip = (activo: boolean) =>
  cn("rounded-full border px-3 py-1 text-sm", activo ? "border-clay-200 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50");
