"use client";

import { TablaEstandar } from "@/components/TablaEstandar";
import { useContextoDeAyuda } from "@/lib/ayuda-ubicacion-hook";
import { contextoDeLeads } from "@/lib/ayuda-contextos";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HUECO_DE_LA_BARRA } from "@/components/BarraDeApp";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { type ClienteCruzado, almacenDeLaBase, type AlmacenDeLeads, type Res } from "@/lib/leads/almacen";
import { ALCANCE_SIN_REGLA, codigoDeTiendaDelPerfil, conCruzadosDeMiTienda, eligeTienda, esCruzadoDeMiTienda, leadsDelBanco, privadosVisibles, veElPoolPrivado, type Alcance } from "@/lib/leads/alcance";
import { almacenDemo, PERSONAS_DEMO, personaDeLaPractica } from "@/lib/leads/demo";
import {
  cuantosVistosMasDeUna, delExcel, dinero, enlaceSeguro, etapaDe, etapaIcono, etapaLabel, etapaTono, eventoLabel, fecha, filtrar,
  filtroDePool, coincideConCliente, esPrivado, ETAPAS, mapsUrl, negativaTexto, notaLimpia, NOTA_MAX, numero, ordenar, poolInicial, poolLabel,
  poolsDe, POOL_TODAS, resumenDeTodas, tableroPorTienda, tableroPorVendedor, telUrl, TIPOS_DE_ACCION, type TipoDeAccion, type Etapa, valoresDe, vecesVisto,
  ORDEN_INICIAL, vigentes, type EventoLead, type FiltroCategoria, type Lead, type Orden, type Persona, puedeVerEstadisticas,
  vendedoresDeLeads, leadsDeLaVista, type VistaDePool, origenDe, deOrigen, type FiltroDeOrigen,
  GRUPOS_DE_ETAPA, type GrupoDeEtapa, requiereNota, faltaNota,
} from "@/lib/leads/reglas";
import { contadores } from "@/lib/leads/contadores";
import { pasaSemanaSTXP, poolDelFiltro, unirPoolUnico } from "@/lib/leads/pool-unico";
import { parecidosDe, tituloDeOtros, type Parecido } from "@/lib/leads/parecidos";
// 337: las llamadas de RingCentral de la ficha y la pestaña de estadísticas (admin y gerente).
import type { LlamadaDeLead } from "@/lib/leads/llamadas-rc";
import { conLasCambiadas, desdeCuando, fundeCambiadas, useAlVolver } from "@/lib/al-volver";
import { estadoTrasLeer, textoDelFallo, trasLeerPanel, type EstadoDeLista, type Panel } from "@/lib/leads/lectura";
import { mensajeDeErrorAlCargar } from "@/lib/mensaje-de-error";
import { AvisoDeFallo } from "@/components/AvisoDeFallo";
import { Estadisticas } from "./Estadisticas";
import { LlamadasDelLead } from "./LlamadasDelLead";
import { etiquetaDeSemana, etiquetaDeSubida, semanaInicial, semanasDelPool } from "@/lib/leads/semanas";
import { textoDeUltimaCarga, ultimaCarga } from "@/lib/leads/ultima-carga";
import { cotizacionesPorLead, enlaceACotizacion, enlaceACotizar, idDeParametro, puedeCotizarLead, type CotizacionDeLead } from "@/lib/leads/cotizar";
import { enlaceDeLaBase, enlaceDemo, type AlmacenDelEnlace } from "@/lib/leads/enlace";
// D-850: los teléfonos se enseñan en la forma única del hub; el Excel los trae de mil maneras («956.555.0123», «956-555-0123»).
import { telefonoEstandar } from "@/lib/recruiting/formato";
// 335: teléfono a mano, sugerencias de otro permiso o del cliente, búsqueda y las cuentas de la pestaña del admin.
import { enlaceDeBusqueda, sinTelefono, sinTelefonoPorPool, sugerenciaDeTelefono, telefonoDeContratista, telefonoDeOtro, telefonoParaMostrar, telefonosAMano, tieneTelefono, validaTelefono, type Sugerencia } from "@/lib/leads/telefonos";
import { terminoLabel } from "@/lib/customers/terminos";

type Pestana = "banco" | "sin_nota" | "admin" | "estadisticas";
type Dialogo =
  | { tipo: "nota"; lead: Lead }
  | { tipo: "cliente"; lead: Lead; cliente: ClienteCruzado };

/** La semana del STXP Pool que eligió cada persona, en ESTE navegador (como los avisos ocultos del Gestor). */
const claveSemanaSTXP = (id: string) => `rtg_leads_stxp_semana_${id}`;
function leeSemanaSTXP(id: string): string | null {
  try { return localStorage.getItem(claveSemanaSTXP(id)); } catch { return null; }
}
function guardaSemanaSTXP(id: string, valor: string): void {
  try { localStorage.setItem(claveSemanaSTXP(id), valor); } catch { /* sin almacenamiento: no se recuerda, y ya */ }
}

/** Cuántas tarjetas se pintan de entrada y cuántas más con cada «ver más»: en un teléfono, 140 tarjetas de golpe pesan. */
const TANDA = 30;

/**
 * «Leads» (migración 162; por etapas desde la 328): el banco de leads por tienda (en la pantalla, «GOV Pool»), el
 * STXP Pool y lo del admin. Quién alcanza los leads de qué tienda lo decide la base (migración 163) y aquí solo se pinta.
 *
 * Desde la 328 nadie toma un lead: quien lo ve anota una nota de avance con una etapa, y la etapa es lo que el lead es.
 * Todas las reglas viven en `lib/leads/reglas` y están probadas sin navegador; la base las vuelve a exigir. Este
 * componente lee, filtra y pinta, y cada acción va por el almacén, que devuelve el lead como quedó en la base.
 */
export function Leads({ demo, yo: yoReal, cotiza = false }: {
  demo: boolean; yo: Persona | null;
  /** Tiene el Quote Builder (D-558): se ofrece «Crear cotización» y se cuentan las cotizaciones de cada lead. */
  cotiza?: boolean;
}) {
  const { t, lang } = usePrefs();

  // En el demo sin sesión se elige quién se es, para poder enseñar la parte del admin y las otras tiendas. Con sesión
  // (modo enseñanza), la práctica enseña a la persona de verdad: lo que vería sin el modo (D-770, `personaDeLaPractica`).
  const [idDemo, setIdDemo] = useState(PERSONAS_DEMO[0].id);
  const yo: Persona | null = demo ? personaDeLaPractica(yoReal, idDemo) : yoReal;
  const quien = useRef<Persona>(PERSONAS_DEMO[0]);
  useEffect(() => { if (yo) quien.current = yo; });
  const almacen: AlmacenDeLeads = useMemo(() => (demo ? almacenDemo(() => quien.current) : almacenDeLaBase(createClient())), [demo]);

  const [leads, setLeads] = useState<Lead[]>([]);
  const [alcance, setAlcance] = useState<Alcance>(ALCANCE_SIN_REGLA);
  const [estado, setEstado] = useState<EstadoDeLista>({ tipo: "cargando" });
  const [pestana, setPestana] = useState<Pestana>("banco");
  // El hueco de la barra de arriba (junto a la casa): los controles de la fila 1 suben ahí por un portal. Se busca después de montar.
  const [hueco, setHueco] = useState<HTMLElement | null>(null);
  useEffect(() => { setHueco(document.getElementById(HUECO_DE_LA_BARRA)); }, []);
  const [pool, setPool] = useState<string | null>(null);
  // Mientras nadie elige a mano, la entrada se recalcula: el alcance y los leads llegan después del primer pintado (D-631).
  const [poolAMano, setPoolAMano] = useState(false);
  // D-798 (el dueño): «todas las categorías que sea default». Antes, «Sirve + podría servir».
  const [categoria, setCategoria] = useState<FiltroCategoria>("todas");
  // Las etapas son los filtros (328): una a la vez, «» = todas.
  const [etapa, setEtapa] = useState<Etapa | "">("");
  // El grupo de etapas (el filtro de la fila de arriba). null = todos; con uno de más de una etapa, sale su segunda fila.
  const [grupo, setGrupo] = useState<GrupoDeEtapa | null>(null);
  const [buena, setBuena] = useState(false);
  const [tipo, setTipo] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [busca, setBusca] = useState("");
  const [orden, setOrden] = useState<Orden>(ORDEN_INICIAL);
  const [cuantos, setCuantos] = useState(TANDA);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tono: "rojo" | "verde"; texto: string } | null>(null);
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  // Por qué no se guardó la nota: se dice dentro de su ventana, que tapa el aviso de la lista.
  const [errorDeNota, setErrorDeNota] = useState<string | null>(null);
  const [historial, setHistorial] = useState<Panel<EventoLead> | null>(null);
  // 337: las llamadas de RingCentral a los teléfonos del lead (arriba, con los demás estados: no después de un return).
  const [llamadasDe, setLlamadasDe] = useState<Panel<LlamadaDeLead> | null>(null);
  // Lo que una solicitud de ayuda dirá de esta pantalla (D-901). Del lead no se nombra a la persona.
  useContextoDeAyuda("leads", contextoDeLeads({
    pestana, pool, etapa, grupo, buscando: !!busca.trim(), dialogo: dialogo?.tipo ?? null, historialAbierto: historial !== null, demo,
  }));

  const cargar = useCallback(async () => {
    const r = await almacen.leer();
    setEstado((antes) => estadoTrasLeer(antes, r));
    if (!r.ok) return;
    setLeads(r.valor.leads);
    setAlcance(r.valor.alcance);
  }, [almacen]);
  // En el demo, cambiar de persona es cambiar de sesión: se relee, porque cada una alcanza leads distintos.
  useEffect(() => { void cargar(); }, [cargar, idDemo]);
  // «Actualizar» relee la lista y, en Estadísticas, también el historial y las llamadas.
  const [vuelta, setVuelta] = useState(0);
  const refresca = () => { setVuelta((n) => n + 1); void cargar(); };
  // Al volver a la ventana: solo los leads tocados desde lo último que se tiene. Si no cuadra cuántos alcanza (uno que se
  // fue a otra tienda, o se borró), la lista entera. Con una nota a medias se espera; en Admin y Estadísticas no se hace,
  // porque sus números releen todo el historial con cada cambio de la lista.
  useAlVolver(async () => {
    const desde = desdeCuando(leads);
    if (estado.tipo !== "listo" || !desde || !almacen.cambiados) { await cargar(); return; }
    const r = await almacen.cambiados(desde);
    if (!r.ok) return;
    if (!conLasCambiadas(leads, r.valor)) { await cargar(); return; }
    setLeads((prev) => fundeCambiadas(prev, r.valor.filas));
    setEstado({ tipo: "listo" });
  }, { activo: !demo, pausado: dialogo !== null || pestana === "admin" || pestana === "estadisticas" });

  // Las cotizaciones de cada lead (D-558): las que quien mira VE en el Quote Builder (RLS de la 148) y salieron de un
  // lead (`lead_id`, 175). Sin el módulo no se piden; sin la 175 vuelven cero, y no es un error.
  const enlace: AlmacenDelEnlace = useMemo(() => (demo ? enlaceDemo() : enlaceDeLaBase(createClient())), [demo]);
  const [cotizaciones, setCotizaciones] = useState<Map<string, CotizacionDeLead[]>>(() => new Map());
  useEffect(() => {
    if (!cotiza) return;
    void enlace.cotizacionesConLead().then((r) => { if (r.ok) setCotizaciones(cotizacionesPorLead(r.valor)); });
  }, [cotiza, enlace]);
  // `?lead=<id>` (el enlace «De lead» de una cotización): ese lead se enseña arriba, si quien mira lo alcanza.
  const [enfocado, setEnfocado] = useState<string | null>(null);
  useEffect(() => { setEnfocado(idDeParametro(new URLSearchParams(window.location.search).get("lead"))); }, []);

  // El banco que se enseña: todas las tiendas a quien las alcanza; a los demás, SOLO la suya.
  // D-760 (218): el «STXP Pool» (leads de la fuente privada) es una pestaña aparte, solo para quien tiene la casilla y el
  // admin. Reusa los mismos filtros, orden y tarjetas que el GOV Pool.
  const veStxp = !!yo && veElPoolPrivado(yo);
  const privadosBase = useMemo(() => (yo ? privadosVisibles(leads, yo) : []), [leads, yo]);
  // D-762: de los cruzados, el cliente (enlace a su ficha) y el vendedor que lo lleva. Una lectura por tanda de ids.
  const [clientes, setClientes] = useState<Map<number, ClienteCruzado>>(() => new Map());
  const idsCruzados = useMemo(() => leads.map((l) => l.customer_match_id).filter((n): n is number => n != null).sort().join(","), [leads]);
  // Si no se leen, los cruzados con mi tienda no se reconocen y faltarían sin que nadie lo diga.
  const [falloDeCruzados, setFalloDeCruzados] = useState<string | null>(null);
  const [otraDeCruzados, setOtraDeCruzados] = useState(0);
  useEffect(() => {
    if (!idsCruzados) { setClientes(new Map()); setFalloDeCruzados(null); return; }
    let vivo = true;
    void almacen.clientesCruzados(idsCruzados.split(",").map(Number)).then((r) => {
      if (!vivo) return;
      if (r.ok) setClientes(r.valor);
      setFalloDeCruzados(r.ok ? null : r.error);
    });
    return () => { vivo = false; };
  }, [almacen, idsCruzados, otraDeCruzados]);
  // D-763: la búsqueda también encuentra por el cliente cruzado y su vendedor.
  const textoExtra = useCallback((l: Lead) => {
    const c = l.customer_match_id != null ? clientes.get(l.customer_match_id) : undefined;
    return c ? [c.account, c.rep_name, c.contact_name].filter(Boolean).join(" · ") : "";
  }, [clientes]);
  const [coinciden, setCoinciden] = useState(false);
  // 335: el filtro «Sin teléfono» (sin teléfono de contratista, ni de mano ni del Excel).
  const [sinTel, setSinTel] = useState(false);
  // «⚠ Posibles duplicados»: solo los que tienen la etiqueta posible_duplicado (parecidos.ts).
  const [soloPosibles, setSoloPosibles] = useState(false);
  // La pestaña única: qué se enseña del STXP y del GOV. «todas» = los dos (lo que se ve al entrar).
  const [origen, setOrigen] = useState<FiltroDeOrigen>("todas");
  // D-1145 (D-1145, reunión del 23 nov 2026): el filtro «Vendedor» (quien hizo el último contacto de cada lead). "" = todos.
  const [vendedorElegido, setVendedorElegido] = useState("");
  // El tablero de estadísticas (la pestaña del admin) enseña un pool o los dos. Al entrar, el del pool en el que estabas.
  const [vistaStats, setVistaStats] = useState<VistaDePool>("gov");
  // D-799 (225): lo cruzado con un cliente de MI tienda también se ve, aunque su pool sea otra tienda.
  const miCodigo = codigoDeTiendaDelPerfil(yo?.store);
  const cruzadoDeMiTienda = useCallback((l: Lead) => esCruzadoDeMiTienda(l, clientes, miCodigo), [clientes, miCodigo]);
  const privados = useMemo(
    () => (veStxp ? conCruzadosDeMiTienda(privadosBase, leads.filter((l) => l.source === "privado"), cruzadoDeMiTienda) : privadosBase),
    [privadosBase, leads, cruzadoDeMiTienda, veStxp],
  );
  // Los filtros como al entrar: al cambiar de pestaña y con «Quitar filtros». El orden no es un filtro y se queda.
  const limpiaFiltros = () => {
    setCategoria("todas"); setEtapa(""); setBuena(false); setTipo(""); setCiudad(""); setBusca(""); setCoinciden(false); setSinTel(false); setSoloPosibles(false); setVendedorElegido("");
    setOrigen("todas"); setGrupo(null);
  };
  const cambiaPestana = (p: Pestana) => {
    if (p === "admin") setVistaStats("gov");
    setPestana(p);
    limpiaFiltros();
  };
  // El STXP Pool se parte por semanas (un import = una semana, ver semanas.ts). Se enseñan TODAS, salvo que la
  // persona haya elegido una semana: esa elección se recuerda por persona en este navegador.
  const yoId = yo?.id ?? null;
  const semanasSTXP = useMemo(() => semanasDelPool(leads), [leads]);
  const [semanaGuardada, setSemanaGuardada] = useState<string | null>(null);
  useEffect(() => { setSemanaGuardada(yoId ? leeSemanaSTXP(yoId) : null); }, [yoId]);
  const semanaActiva = semanaInicial(semanaGuardada, semanasSTXP.semanas);
  const eligeSemana = (valor: string) => {
    setSemanaGuardada(valor);
    if (yoId) guardaSemanaSTXP(yoId, valor);
  };
  // La semana filtra solo el STXP (y solo si quien mira lo ve): el GOV nunca se esconde por ella.
  const semanaFiltro = veStxp && semanaActiva !== "todas" ? semanaActiva : null;
  // La pestaña única: el GOV de su banco y el STXP que le toca, cada uno con su origen (ver `unirPoolUnico`).
  // Los parecidos (lugar compartido, posible duplicado) se miran en TODOS los leads cargados: una semana 3 puede parecerse a una 1.
  const parecidos = useMemo(() => parecidosDe(leads), [leads]);
  const tabsPorId = useMemo(() => new Map(leads.map((l) => [l.id, l.tabs_project])), [leads]);
  const idsPosibles = useMemo(() => new Set([...parecidos].filter(([, p]) => p.clase === "posible_duplicado").map(([id]) => id)), [parecidos]);
  const deTodasLasSemanas = useMemo(
    () => unirPoolUnico(
      conCruzadosDeMiTienda(leadsDelBanco(leads, alcance), leads.filter((l) => l.source !== "privado"), cruzadoDeMiTienda),
      privados,
    ),
    [leads, alcance, privados, cruzadoDeMiTienda],
  );
  const delBanco = useMemo(
    () => deTodasLasSemanas.filter((l) => pasaSemanaSTXP(l, semanasSTXP.semanaDeLead, semanaFiltro)),
    [deTodasLasSemanas, semanaFiltro, semanasSTXP],
  );
  const pools = useMemo(() => poolsDe(delBanco), [delBanco]);
  const elige = eligeTienda(alcance);
  // Se entra en el pool de SU tienda; cambiar de persona en el demo vuelve a elegirlo.
  const tienda = yo?.store ?? null;
  // Ayuda 47316d6c (2026-12-15: «Make "All" the default for users»): todo el que puede elegir tienda entra en «Todas las
  // tiendas» (antes solo el admin, D-631); quien solo tiene una, en la suya (no hay «Todas» que ofrecerle).
  const todasPorDefecto = elige;
  useEffect(() => {
    setPool((p) => (poolAMano && p && ((p === POOL_TODAS && elige && pools.length > 1) || pools.some((x) => x.pool === p))
      ? p : poolInicial(pools, tienda, todasPorDefecto)));
  }, [pools, tienda, todasPorDefecto, elige, poolAMano]);

  // D-770: en el STXP Pool de quien no elige tienda, el pool no filtra: ve su tienda y la cercana que le tocó.
  // El selector de tienda filtra el GOV; el STXP lo sigue solo si quien mira puede elegir tienda (ver `poolDelFiltro`).
  const poolFiltro = filtroDePool(pool);
  // 225: el cruzado con mi tienda pasa el filtro de pool aunque su pool sea otro.
  const delPool = useMemo(() => delBanco.filter((l) => {
    const p = poolDelFiltro(l, poolFiltro, elige);
    return p === null || l.pool === p || cruzadoDeMiTienda(l);
  }), [delBanco, poolFiltro, elige, cruzadoDeMiTienda]);
  // El origen también cuenta en los números: lo que cuenta un chip es lo que se ve con ese origen.
  const delOrigen = useMemo(() => delPool.filter((l) => deOrigen(l, origen)), [delPool, origen]);
  // «Last updated» (D-NEXT): la última carga de lo que se ve con este origen (Roberto, junta 2026-12-08).
  const ultima = useMemo(() => ultimaCarga(delOrigen), [delOrigen]);
  // Los números de los chips, de la tienda y de la semana respetan TODOS los demás filtros (contadores.ts). Salen de lo
  // que hay antes de elegir tienda y semana, porque esas dos también llevan su número.
  const cuentas = useMemo(
    () => contadores(deTodasLasSemanas, {
      categoria, tipo, ciudad, busca, etapa, grupo, buena, coinciden, sinTelefono: sinTel, textoExtra, quien: vendedorElegido, origen, soloPosibles, idsPosibles,
      semana: semanaFiltro, semanaDeLead: semanasSTXP.semanaDeLead,
      pasaTienda: (l) => { const p = poolDelFiltro(l, poolFiltro, elige); return p === null || l.pool === p || cruzadoDeMiTienda(l); },
    }),
    [deTodasLasSemanas, categoria, tipo, ciudad, busca, etapa, grupo, buena, coinciden, sinTel, textoExtra, vendedorElegido, origen, soloPosibles, idsPosibles, semanaFiltro, semanasSTXP, poolFiltro, elige, cruzadoDeMiTienda],
  );
  const { porEtapa, porGrupo, buenas, posibles: posiblesCuenta } = cuentas;
  // Las tiendas que se ofrecen son siempre las mismas (una en 0 no desaparece); solo cambia su número.
  const tiendas = pools.map((p) => ({ ...p, total: cuentas.porTienda.get(p.pool) ?? 0 }));
  // Lo que hay en el pool sin ningún filtro, para explicar una lista vacía.
  const enElPool = useMemo(() => vigentes(delPool).length, [delPool]);
  // Los mismos que se cuentan arriba: también el cruzado con mi tienda cuyo pool es otra (D-799).
  const visibles = useMemo(
    () => ordenar(filtrar(delPool, { pool: null, categoria, tipo, ciudad, busca, etapa, grupo, buena, coinciden, sinTelefono: sinTel, textoExtra, quien: vendedorElegido, origen, soloDeIds: soloPosibles ? idsPosibles : null }), orden),
    [delPool, categoria, tipo, ciudad, busca, etapa, grupo, buena, coinciden, sinTel, textoExtra, orden, vendedorElegido, origen, soloPosibles, idsPosibles],
  );
  // D-1218: los leads del pool que se ve, en una etapa que pide nota y sin ella (pestaña «Missing Note»).
  const sinNota = useMemo(() => ordenar(delPool.filter(faltaNota), orden), [delPool, orden]);
  // Las personas que han hecho algún último contacto en el banco que se ve (para el filtro «Vendedor»).
  const vendedoresBanco = useMemo(() => vendedoresDeLeads(delBanco), [delBanco]);
  useEffect(() => { setCuantos(TANDA); }, [pool, categoria, tipo, ciudad, busca, etapa, grupo, buena, coinciden, sinTel, soloPosibles, orden, semanaFiltro, vendedorElegido, origen]);

  if (!yo) return <div className="ld-wrap leads-app"><p className="hint">{t("No session.", "Sin sesión.")}</p></div>;

  /** Lo que devolvió la base se pone en su sitio; un rechazo se dice con sus palabras y se relee. */
  const tras = async (id: string, r: Res<Lead>, hecho: string, enSuVentana = false): Promise<boolean> => {
    setOcupado(null);
    if (r.ok) {
      setLeads((prev) => prev.map((l) => (l.id === r.valor.id ? r.valor : l)));
      setAviso({ tono: "verde", texto: hecho });
      if (historial?.id === id) setHistorial(null);
      return true;
    }
    // Si su ventana ya lo dice, no se repite detrás.
    setAviso(enSuVentana ? null : { tono: "rojo", texto: textoDelFallo(r, lang) });
    void cargar();
    return false;
  };

  /** 335: pone (o quita) el teléfono a mano; la base devuelve el lead y se pone en su sitio, como las notas. */
  const guardaTelefono = async (l: Lead, quien: "owner" | "tenant", telefono: string | null, ext: string | null, contacto: string | null): Promise<boolean> => {
    setOcupado(l.id);
    const r = await almacen.guardarTelefono(l.id, quien, telefono, ext, contacto);
    return tras(l.id, r, telefono ? t("Phone saved.", "Teléfono guardado.") : t("Phone removed.", "Teléfono quitado."));
  };

  const leeHistorial = async (l: Lead) => {
    setHistorial({ id: l.id, filas: null });
    const r = await almacen.historial(l.id);
    setHistorial((h) => trasLeerPanel(h, l.id, r));
  };
  const leeLlamadas = async (l: Lead) => {
    setLlamadasDe({ id: l.id, filas: null });
    const r = await almacen.llamadasDeLead(l.id);
    // A quien la base se las niega (no ve el lead), la lista vacía: ver `llamadasDeLead` en el almacén.
    setLlamadasDe((h) => trasLeerPanel(h, l.id, r, ["sin_permiso", "no_existe"]));
  };
  const verHistorial = (l: Lead) => { if (historial?.id === l.id) setHistorial(null); else void leeHistorial(l); };
  const verLlamadas = (l: Lead) => { if (llamadasDe?.id === l.id) setLlamadasDe(null); else void leeLlamadas(l); };

  const tarjeta = (l: Lead) => (
    <Tarjeta
      key={l.id} lead={l} ocupado={ocupado === l.id} almacen={almacen}
      historial={historial?.id === l.id ? historial : undefined}
      llamadas={llamadasDe?.id === l.id ? llamadasDe : undefined}
      onNota={() => { setErrorDeNota(null); setDialogo({ tipo: "nota", lead: l }); }}
      onHistorial={() => verHistorial(l)} onReintentaHistorial={() => void leeHistorial(l)}
      onLlamadas={() => verLlamadas(l)} onReintentaLlamadas={() => void leeLlamadas(l)}
      cotizar={puedeCotizarLead(cotiza)} cotizaciones={cotiza ? (cotizaciones.get(l.id) ?? []) : []}
      semana={semanasSTXP.semanaDeLead.get(l.id)}
      parecido={parecidos.get(l.id)}
      otrosTabs={tituloDeOtros((parecidos.get(l.id)?.otros ?? []).map((id) => tabsPorId.get(id) ?? id))}
      cliente={l.customer_match_id != null ? clientes.get(l.customer_match_id) : undefined}
      onCliente={(c) => setDialogo({ tipo: "cliente", lead: l, cliente: c })}
      sugerencia={sinTelefono(l) ? sugerenciaDeTelefono(l, leads, clientes) : null}
      onTelefono={(quien, tel, ext, contacto) => guardaTelefono(l, quien, tel, ext, contacto)}
    />
  );
  const leadEnfocado = enfocado ? leads.find((l) => l.id === enfocado) ?? null : null;

  // Los controles de la fila 1: las pestañas, la tienda (o la fija) y la semana. Con la barra de arriba, suben a ella por un
  // portal (ver `hueco`); sin barra se quedan en su fila de siempre. Mismo bloque en los dos sitios.
  const enPoolTab = pestana === "banco";
  // El selector de tienda (o la tienda fija de quien no elige): va en la fila de filtros, no en la barra de arriba.
  const selectorDeTienda = elige ? (
    <label className="ld-selector" title={t("GOV Pool (nearest store)", "GOV Pool (tienda más cercana)")}>
      <span aria-hidden="true">🏬</span>
      <select data-pool value={pool ?? ""} aria-label={t("GOV Pool (nearest store)", "GOV Pool (tienda más cercana)")} onChange={(e) => { setPool(e.target.value); setPoolAMano(true); }}>
        {pools.length > 1 && (() => {
          const todas = resumenDeTodas(tiendas);
          return (
            <option value={POOL_TODAS}>
              {t("All stores", "Todas las tiendas")} — {todas.total} {t("leads", "leads")}
            </option>
          );
        })()}
        {tiendas.map((p) => (
          <option key={p.pool} value={p.pool}>
            {poolLabel(p.pool, lang)} — {p.total} {t("leads", "leads")}
          </option>
        ))}
      </select>
    </label>
  ) : (
    /* Su tienda y, si ve el STXP, la más cercana que le toque (D-770): se nombran las que le tocan, en orden. */
    <p className="ld-selector ld-fijo" data-pool-fijo>
      {t("Leads of your store", "Leads de tu tienda")}
      <br />
      <b>{pools.length ? tiendas.map((p) => `${poolLabel(p.pool, lang)} (${p.total})`).join(" → ") : (alcance.tienda ? poolLabel(alcance.tienda, lang) : "—")}</b>
    </p>
  );
  const bloque = (
    <div className="ld-en-la-barra" data-leads-en-la-barra>
      <div className="ld-pestanas" role="tablist">
        {/* La pestaña única (primera): el GOV y el STXP juntos; cada lead lleva su etiqueta (D-1015 puso el STXP primero). */}
        <button type="button" role="tab" aria-selected={pestana === "banco"} className={`chip${pestana === "banco" ? " on" : ""}`} data-pestana="banco" onClick={() => cambiaPestana("banco")}>
          🏦 {t("Leads Pool", "Pool de leads")}
        </button>
        <button type="button" role="tab" aria-selected={pestana === "sin_nota"} className={`chip${pestana === "sin_nota" ? " on" : ""}`} data-pestana="sin_nota" onClick={() => cambiaPestana("sin_nota")}>
          📝 {t("Missing Note", "Sin nota")} <span className="count-tag" data-cuenta-sin-nota>{sinNota.length}</span>
        </button>
        {yo.admin && (
          <button type="button" role="tab" aria-selected={pestana === "admin"} className={`chip${pestana === "admin" ? " on" : ""}`} data-pestana="admin" onClick={() => cambiaPestana("admin")}>
            🛠 Admin
          </button>
        )}
        {puedeVerEstadisticas(yo) && (
          <button type="button" role="tab" aria-selected={pestana === "estadisticas"} className={`chip${pestana === "estadisticas" ? " on" : ""}`} data-pestana="estadisticas" onClick={() => cambiaPestana("estadisticas")}>
            📊 {t("Stats", "Estadísticas")}
          </button>
        )}
      </div>
      <div className="ld-en-la-barra-selectores">
        {enPoolTab && (
          <>
            {veStxp && semanasSTXP.semanas.length > 0 && (
              <label className="ld-selector" data-semana-stxp title={t("Week", "Semana")}>
                <select data-semana value={String(semanaActiva)} aria-label={t("Week", "Semana")} onChange={(e) => eligeSemana(e.target.value)}>
                  <option value="todas">{t("All weeks", "Todas las semanas")} ({cuentas.todasLasSemanas})</option>
                  {semanasSTXP.semanas.map((s) => (
                    <option key={s.numero} value={String(s.numero)}>{etiquetaDeSemana(s, lang)} ({cuentas.porSemana.get(s.numero) ?? 0})</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </div>
    </div>
  );
  const refrescar = (
    <button type="button" className="btn btn-ghost btn-sm ld-releer" onClick={refresca}>↻ {t("Refresh", "Actualizar")}</button>
  );

  return (
    <div className="ld-wrap leads-app">
      {/* Sin cabecera grande (Dueño, estilo de Merma): el nombre de la app ya está en la barra de arriba. Solo queda,
          si hay demo, su aviso y el «Demo: eres». */}
      {demo && (
        <div className="ld-cabecera">
          <span className="hint">{t("Demo data (invented).", "Datos de demostración (inventados).")}</span>
          {!yoReal && (
            <label className="ld-demo">
              {t("Demo: you are", "Demo: eres")}
              <select data-persona-demo value={idDemo} onChange={(e) => {
                const p = PERSONAS_DEMO.find((x) => x.id === e.target.value) ?? PERSONAS_DEMO[0];
                quien.current = p;
                setIdDemo(p.id); setPool(null); setPoolAMano(false); setPestana("banco"); setAviso(null);
              }}>
                {PERSONAS_DEMO.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role}{p.store ? ` · ${p.store}` : ""})</option>)}
              </select>
            </label>
          )}
        </div>
      )}

      {estado.tipo === "sinTabla" && (
        <div className="ld-aviso ambar" data-aviso-sin-tabla>
          {t(
            "The leads tables are not in the database yet (migration 162 is not applied). Nothing to show.",
            "Las tablas de leads aún no están en la base (falta aplicar la migración 162). No hay nada que enseñar.",
          )}
        </div>
      )}
      {estado.tipo === "error" && (
        <AvisoDeFallo className="ld-aviso rojo" data-aviso-error onReintentar={() => void cargar()}
          texto={`${t("Could not read the leads", "No se pudieron leer los leads")}: ${mensajeDeErrorAlCargar(estado.texto, lang)}`} />
      )}
      {estado.tipo === "cargando" && <p className="hint">{t("Loading…", "Cargando…")}</p>}
      {estado.tipo === "listo" && falloDeCruzados !== null && (
        <AvisoDeFallo className="ld-aviso rojo" data-cruzados-no-leidos onReintentar={() => setOtraDeCruzados((n) => n + 1)}
          texto={`${t("The matched customers could not be read, so some leads may be missing here", "No se pudieron leer los clientes cruzados; aquí pueden faltar leads")}: ${mensajeDeErrorAlCargar(falloDeCruzados, lang)}`} />
      )}

      {estado.tipo === "listo" && (
        <>
          {/* Con la barra de arriba a la vista, los controles van a ella (portal); la fila queda solo con Actualizar, en
              Admin y Estadísticas. Sin barra (primer pintado, o una página sin ella), la fila lleva los controles de siempre. */}
          {hueco && createPortal(bloque, hueco)}
          {(!hueco || !enPoolTab) && (
            <div className="ld-fila-de-filtros" data-fila-de-filtros>
              {!hueco && bloque}
              {refrescar}
            </div>
          )}

          {estado.fallo !== undefined && (
            <AvisoDeFallo className="ld-aviso rojo" data-aviso-relectura onReintentar={() => void cargar()}
              texto={`${t("The list could not be refreshed; this is the last one loaded", "No se pudo actualizar la lista; esta es la última que se cargó")}: ${mensajeDeErrorAlCargar(estado.fallo, lang)}`} />
          )}

          {aviso && <div className={`ld-aviso ${aviso.tono}`} data-aviso={aviso.tono} role="status">{aviso.texto}</div>}

          {/* El lead de una cotización (D-558): llega por `?lead=`. Solo si quien mira lo alcanza (la RLS ya lo filtró). */}
          {enfocado && (
            <div className="card" data-lead-enfocado={leadEnfocado ? "si" : "no"}>
              <h2 className="ld-h2">🧮 {t("Lead of the quote", "Lead de la cotización")}</h2>
              {leadEnfocado
                ? <div className="ld-lista">{tarjeta(leadEnfocado)}</div>
                : <p className="hint">{t("That lead is not visible to you.", "Ese lead no lo puedes ver.")}</p>}
            </div>
          )}

          {pestana === "banco" && (
            <>
              <div className="ld-filtros">
                {/* Fila 2 (como Merma): el título de la lista y su cuenta. Con la barra a la vista, Actualizar va al final de esta fila. */}
                <div className="ld-titulo-fila">
                  <h3 className="ld-titulo-de-lista">
                    {t("Leads in this pool", "Leads en este pool")} <span className="count-tag" data-cuenta-banco>{visibles.length}</span>
                  </h3>
                  <span className="ld-ultima-carga" data-ultima-carga={ultima ?? ""}>{t("Last updated", "Última actualización")}: {textoDeUltimaCarga(ultima, lang)}</span>
                  {hueco && refrescar}
                </div>
                {/* El origen (la pestaña única): STXP, GOV o los dos. Solo lo ve quien tiene el STXP; si no, no hay nada que elegir. */}
                {veStxp && (
                  <div className="ld-origen-fila filters-oneline" role="group" aria-label={t("Source", "Origen")} data-filtro-origen-fila>
                    {(["todas", "stxp", "gov"] as const).map((o) => (
                      <button key={o} type="button" className={`chip${origen === o ? " on" : ""}`} data-filtro-origen={o} aria-pressed={origen === o} onClick={() => setOrigen(o)}>
                        {o === "todas" ? t("All", "Todos") : o === "stxp" ? "STXP" : "GOV"} <span className="ld-cuenta" data-cuenta-origen={o}>{cuentas.origen[o]}</span>
                      </button>
                    ))}
                  </div>
                )}
                {/* Las etapas son el filtro: una por chip, con cuántos leads hay en cada una en este pool. Todas en una línea. */}
                <div className="ld-etapas filters-oneline" role="group" aria-label={t("Stage", "Etapa")} data-etapas>
                  <button type="button" className={`chip${etapa === "" && grupo === null ? " on" : ""}`} data-etapa="" data-grupo-de-etapa="todas"
                    onClick={() => { setGrupo(null); setEtapa(""); }}
                    title={`${t("Pending, Progress and Closed.", "Pendiente, En progreso y Cerrado.")} «${t("No good", "No sirve")}» (${etapaLabel("no_answer", lang)}, ${etapaLabel("lost", lang)}, ${etapaLabel("bad_lead", lang)}) ${t("is its own filter.", "tiene su propio filtro.")}`}>
                    {t("All stages", "Todas las etapas")} <span className="ld-cuenta">{cuentas.todasLasEtapas}</span>
                  </button>
                  {/* Los cinco chips de grupo (el dueño, 2026-11-24): Pendiente, En progreso, Cerrado y No sirve. */}
                  {GRUPOS_DE_ETAPA.map((g) => (
                    <button key={g.clave} type="button" className={`chip${grupo === g.clave ? " on" : ""}`} data-grupo-de-etapa={g.clave} aria-pressed={grupo === g.clave}
                      onClick={() => { setGrupo(grupo === g.clave ? null : g.clave); setEtapa(""); }}>
                      {g.icono} {t(g.en, g.es)} <span className="ld-cuenta">{porGrupo[g.clave]}</span>
                    </button>
                  ))}
                  <button type="button" className={`chip${buena ? " on" : ""}`} data-buena aria-pressed={buena} onClick={() => setBuena((v) => !v)}>
                    {t("Good category", "Categoría buena")} <span className="ld-cuenta">{buenas}</span>
                  </button>
                  {/* 335: los que no tienen teléfono de contratista (ni de mano ni del Excel): para trabajarlos. */}
                  <button type="button" className={`chip${sinTel ? " on" : ""}`} data-sin-telefono aria-pressed={sinTel} onClick={() => setSinTel((v) => !v)}>
                    📵 {t("No phone", "Sin teléfono")} <span className="ld-cuenta" data-cuenta-sin-telefono>{cuentas.sinTelefono}</span>
                  </button>
                  {/* D-760: el cruce con Clientes (lo pone el importador); solo tiene sentido donde hay cruzados. */}
                  {delOrigen.some(coincideConCliente) && (
                    <button type="button" className={`chip${coinciden ? " on" : ""}`} data-coinciden onClick={() => setCoinciden((v) => !v)}>
                      🤝 {t("Match customers", "Coinciden con clientes")} <span className="ld-cuenta">{cuentas.coinciden}</span>
                    </button>
                  )}
                  {/* El selector de tienda va en esta fila, después de «Match customers», alineado a la izquierda. */}
                  {/* Los posibles duplicados (lugar compartido e igual en lo demás): solo los que tienen esa etiqueta. */}
                  <button type="button" className={`chip${soloPosibles ? " on" : ""}`} data-filtro-parecidos aria-pressed={soloPosibles} onClick={() => setSoloPosibles((v) => !v)}>
                    ⚠ {t("Possible duplicates", "Posibles duplicados")} <span className="ld-cuenta">{posiblesCuenta}</span>
                  </button>
                  {enPoolTab && selectorDeTienda}
                </div>
                {/* Un grupo de más de una etapa abre una segunda fila con sus etapas: una sola, con sus colores y su cuenta. */}
                {grupo !== null && GRUPOS_DE_ETAPA.find((g) => g.clave === grupo)!.etapas.length > 1 && (
                  <div className="ld-etapas filters-oneline ld-etapas-de-grupo" role="group" aria-label={t("Stage", "Etapa")} data-etapas-de-grupo>
                    {GRUPOS_DE_ETAPA.find((g) => g.clave === grupo)!.etapas.map((e) => (
                      <button key={e} type="button" className={`chip ${etapaTono(e)}${etapa === e ? " on" : ""}`} data-etapa={e} aria-pressed={etapa === e}
                        onClick={() => setEtapa(etapa === e ? "" : e)}>
                        {etapaIcono(e)} {etapaLabel(e, lang)} <span className="ld-cuenta">{porEtapa[e]}</span>
                      </button>
                    ))}
                  </div>
                )}
                {/* Fila 3 (como Merma): el buscador a la izquierda; los filtros, compactos y en línea (cada uno dice
                    su nombre en el título y en la primera opción); «Quitar filtros» a la derecha. */}
                <div className="ld-barra" data-barra>
                  <input
                    type="search" data-busca value={busca} onChange={(e) => setBusca(e.target.value)}
                    placeholder={t("Search anything: project, address, owner, phone, sales rep, customer…", "Buscar lo que sea: proyecto, dirección, dueño, teléfono, vendedor, cliente…")}
                    aria-label={t("Search", "Buscar")}
                  />
                  <select data-vendedor value={vendedorElegido} onChange={(e) => setVendedorElegido(e.target.value)} aria-label={t("Rep", "Vendedor")} title={t("Rep", "Vendedor")}>
                    <option value="">{t("👤 All reps", "👤 Todos los vendedores")}</option>
                    {vendedoresBanco.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
                  </select>
                  <select data-categoria value={categoria} onChange={(e) => setCategoria(e.target.value)} aria-label={t("Category", "Categoría")} title={t("Category", "Categoría")}>
                    <option value="utiles">{t("Useful + might be useful", "Sirve + podría servir")}</option>
                    <option value="todas">{t("All categories", "Todas las categorías")}</option>
                    {valoresDe(delPool, "category").map((c) => <option key={c} value={c}>{delExcel(c, lang)}</option>)}
                  </select>
                  <select data-tipo value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label={t("Project type", "Tipo de proyecto")} title={t("Project type", "Tipo de proyecto")}>
                    <option value="">{t("All project types", "Todos los tipos")}</option>
                    {valoresDe(delPool, "project_type").map((c) => <option key={c} value={c}>{delExcel(c, lang)}</option>)}
                  </select>
                  <select data-ciudad value={ciudad} onChange={(e) => setCiudad(e.target.value)} aria-label={t("Site city", "Ciudad de la obra")} title={t("Site city", "Ciudad de la obra")}>
                    <option value="">{t("All cities", "Todas las ciudades")}</option>
                    {valoresDe(delPool, "site_city").map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select data-orden value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label={t("Sort by", "Ordenar por")} title={t("Sort by", "Ordenar por")}>
                    <option value="pies">↕ {t("Square feet (largest first)", "Pies² (lo más grande)")}</option>
                    <option value="distancia">↕ {t("Distance (nearest first)", "Distancia (lo más cerca)")}</option>
                    <option value="costo">↕ {t("Estimated cost (highest first)", "Costo estimado (lo más alto)")}</option>
                    <option value="fecha">↕ {t("Registered (newest first)", "Registro (lo más nuevo)")}</option>
                    <option value="nombre">↕ {t("Builder / customer (A–Z)", "Constructor / cliente (A–Z)")}</option>
                  </select>
                  <button type="button" className="btn btn-ghost btn-sm" data-quitar-filtros onClick={limpiaFiltros}>
                    ✕ {t("Reset filters", "Quitar filtros")}
                  </button>
                </div>
              </div>
              {!elige && !alcance.tienda && (
                <div className="ld-aviso ambar" data-aviso-sin-tienda>
                  {t(
                    "Your user has no store assigned, so there is no GOV Pool to show you. Ask an admin to set your store.",
                    "Tu usuario no tiene tienda asignada, así que no hay GOV Pool que enseñarte. Pide a un admin que te ponga tu tienda.",
                  )}
                </div>
              )}
              {visibles.length === 0 && (
                /* Vacío con su porqué: o el pool no tiene nada, o lo esconden los filtros (y se ofrece quitarlos). */
                <div className="ld-vacio" data-vacio={enElPool === 0 ? "pool" : "filtros"}>
                  <p className="hint">{t("No leads with these filters.", "No hay leads con estos filtros.")}</p>
                  {enElPool === 0
                    ? <span>{t("This pool has no leads yet: they arrive with the next import.", "Este pool todavía no tiene leads: llegan con el próximo import.")}</span>
                    : <span>
                        {t(`This pool has ${enElPool}, but the stage, filters or search hide them all.`, `Este pool tiene ${enElPool}, pero la etapa, los filtros o la búsqueda los esconden todos.`)}{" "}
                        <button type="button" className="ld-enlace" data-vacio-quitar onClick={limpiaFiltros}>{t("Reset filters", "Quitar filtros")}</button>
                      </span>}
                </div>
              )}
              <div className="ld-lista" data-lista-banco>{visibles.slice(0, cuantos).map((l) => tarjeta(l))}</div>
              {visibles.length > cuantos && (
                <button type="button" className="btn btn-ghost ld-mas" data-ver-mas onClick={() => setCuantos((n) => n + TANDA)}>
                  {t("Show more", "Ver más")} ({visibles.length - cuantos})
                </button>
              )}
            </>
          )}

          {pestana === "sin_nota" && (
            <div className="card" data-lista-sin-nota>
              <h3 className="ld-titulo-de-lista">
                {t("Leads in a stage with no note", "Leads en una etapa sin nota")} <span className="count-tag">{sinNota.length}</span>
              </h3>
              <p className="hint">{t("Every stage except Didn't Answer needs a note. Open each one and add what happened.", "Toda etapa, salvo No contestó, necesita una nota. Abre cada uno y anota qué pasó.")}</p>
              {sinNota.length === 0
                ? <p className="hint">{t("Nothing missing.", "No falta ninguna.")}</p>
                : <div className="ld-lista">{sinNota.slice(0, cuantos).map(tarjeta)}</div>}
              {sinNota.length > cuantos && <button type="button" className="btn btn-ghost" onClick={() => setCuantos((n) => n + TANDA)}>{t("Show more", "Ver más")}</button>}
            </div>
          )}
          {pestana === "admin" && yo.admin && (
            <Admin
              leads={leads} almacen={almacen} demo={demo}
              vista={veStxp ? vistaStats : "gov"} puedeStxp={veStxp} onVista={setVistaStats}
            />
          )}

          {pestana === "estadisticas" && puedeVerEstadisticas(yo) && <Estadisticas almacen={almacen} leads={leads} puedeStxp={veStxp} vuelta={vuelta} onReintentar={() => setVuelta((n) => n + 1)} />}
        </>
      )}

      {dialogo?.tipo === "cliente" && <FichaCruzada dialogo={dialogo} onCerrar={() => setDialogo(null)} />}
      {dialogo && dialogo.tipo !== "cliente" && (
        <Accion
          dialogo={dialogo} almacen={almacen}
          error={errorDeNota}
          onCerrar={() => setDialogo(null)}
          onHecho={async (id, r, texto) => {
            setErrorDeNota(r.ok ? null : textoDelFallo(r, lang));
            if (await tras(id, r, texto, true)) setDialogo(null);
          }}
        />
      )}
    </div>
  );
}

/** La etapa de un lead, como píldora de color. «New» (sin etapa) es gris. */
function PildoraEtapa({ e }: { e: Etapa }) {
  const { lang } = usePrefs();
  return <span className={`ld-pildora ${etapaTono(e)}`} data-pildora-etapa={e}>{etapaIcono(e)} {etapaLabel(e, lang)}</span>;
}

/** La etiqueta del origen del lead, junto a su etapa: STXP (el privado) o GOV (el banco del estado). Solo lectura. */
function EtiquetaDeOrigen({ lead }: { lead: Lead }) {
  const o = origenDe(lead);
  return <span className="chip ld-origen" data-origen={o}>{o === "stxp" ? "STXP" : "GOV"}</span>;
}

/** La etiqueta de un lead que comparte lugar con otro del mismo origen: «posible duplicado» o «mismo lugar», con su cuenta. */
function EtiquetaDeParecido({ parecido, otrosTabs }: { parecido: Parecido; otrosTabs: string }) {
  const { t } = usePrefs();
  const n = parecido.cuantos;
  const texto = parecido.clase === "posible_duplicado"
    ? t(`⚠ Possible duplicate ×${n}`, `⚠ Posible duplicado ×${n}`)
    : t(`📍 Same location ×${n}`, `📍 Mismo lugar ×${n}`);
  return <span className="chip ld-parecido" data-parecido={parecido.clase} title={otrosTabs}>{texto}</span>;
}

function Tarjeta({ lead: l, ocupado, almacen, historial, llamadas, onNota, onHistorial, onReintentaHistorial, onLlamadas, onReintentaLlamadas, cotizar, cotizaciones, cliente, onCliente, semana, sugerencia, onTelefono, parecido, otrosTabs }: {
  lead: Lead; ocupado: boolean; almacen: AlmacenDeLeads;
  /** Si comparte lugar con otro del mismo origen (parecidos.ts), y los números de esos otros para el título. */
  parecido?: Parecido; otrosTabs?: string;
  /** El historial abierto (sin `filas` = cargando, o su fallo); undefined = cerrado. Igual las llamadas de RingCentral (337). */
  historial: Panel<EventoLead> | undefined;
  llamadas: Panel<LlamadaDeLead> | undefined;
  onNota: () => void; onHistorial: () => void; onReintentaHistorial: () => void; onLlamadas: () => void; onReintentaLlamadas: () => void;
  /** 335: un teléfono que este lead no tiene y otro lead (o el cliente) sí. Solo si el contratista no tiene ninguno. */
  sugerencia: Sugerencia | null;
  /** 335: pone (o quita, con telefono null) el teléfono a mano de un lado. Devuelve si se guardó. */
  onTelefono: (quien: "owner" | "tenant", telefono: string | null, ext: string | null, contacto: string | null) => Promise<boolean>;
  /** `puedeCotizarLead` (D-558): se ofrece «Crear cotización». */
  cotizar: boolean;
  /** Las cotizaciones de este lead que quien mira ve en el Quote Builder (D-558). */
  cotizaciones: CotizacionDeLead[];
  /** D-762: el cliente con el que coincide (218), si ya se leyó: para el enlace y el vendedor. */
  cliente?: ClienteCruzado;
  /** D-763: abre la tarjeta del cliente aquí mismo (el dueño no quiere saltar a la app de Clientes). */
  onCliente: (c: ClienteCruzado) => void;
  /** El número de semana del STXP Pool de este lead (un import = una semana); solo los privados la tienen. */
  semana?: number;
}) {
  const { t, lang } = usePrefs();
  const mapa = mapsUrl(l);
  const tdlr = enlaceSeguro(l.tdlr_link);
  const etapa = etapaDe(l);
  const veces = vecesVisto(l);
  // Ya trabajado: quien hizo el último contacto y cuándo (`last_by` y `last_at` van juntos desde la nota de avance).
  const trabajado = !!l.last_by && !!l.last_at;
  const subido = etiquetaDeSubida(l.imported_at, lang);
  return (
    <article className="ld-tarjeta" data-lead={l.id} data-estado={l.status} data-etapa={etapa}>
      {/* Ya trabajado: una franja de color arriba (quién, cuándo y la etapa en texto). Sin trabajar, la cabecera de siempre. */}
      {trabajado && (
        <div className="ld-franja" data-franja-vendedor data-etapa-franja={etapa}>
          <b data-ultimo-contacto>👤 {l.last_by_name ?? "—"}</b>
          <span className="ld-franja-der">
            <span>{fecha(l.last_at)}</span>
            <EtiquetaDeOrigen lead={l} />{parecido && <EtiquetaDeParecido parecido={parecido} otrosTabs={otrosTabs ?? ""} />}
            <span data-pildora-etapa-texto={etapa}>{etapaIcono(etapa)} {etapaLabel(etapa, lang)}</span>
          </span>
        </div>
      )}
      <header>
        <h3>{l.project_name ?? l.facility_name ?? l.tabs_project}</h3>
        {/* Sin trabajar: la etapa y, si la hay, quién hizo el último contacto, en la misma fila que el título. */}
        {!trabajado && (
          <div className="ld-cabeza-der">
            <PildoraEtapa e={etapa} />
            <EtiquetaDeOrigen lead={l} />{parecido && <EtiquetaDeParecido parecido={parecido} otrosTabs={otrosTabs ?? ""} />}
            {l.last_at && (
              <span className="ld-ultimo" data-ultimo-contacto>👤 {l.last_by_name ?? "—"} · {fecha(l.last_at)}</span>
            )}
          </div>
        )}
      </header>
      <p className="ld-meta">
        {semana != null && <><span className="badge ld-semana" data-semana-lead>{t("Week", "Semana")} {semana}</span>{" "}</>}
        {subido && <><span className="badge ld-carga" data-subido-lead title={l.imported_at ?? ""}>📥 {subido}</span>{" "}</>}
        <span className="ld-dist">{l.distance_miles === null ? "—" : `${l.distance_miles.toFixed(1)} mi`}</span>{" · "}
        <span className="badge ld-cat">{delExcel(l.category, lang)}</span> {delExcel(l.project_type, lang)}
        {l.type_of_work ? ` · ${l.type_of_work}` : ""}
      </p>
      {veces > 1 && (
        <p className="ld-visto" data-visto={veces} title={`${t("Last import that had it", "Última carga que lo trajo")}: ${fecha(l.last_seen_at ?? l.imported_at ?? null)}`}>
          🔁 {t(`seen in ${veces} imports`, `visto en ${veces} importaciones`)}
        </p>
      )}
      {l.customer_match_note && (
        <p className="ld-cliente" data-cliente={l.customer_match_id ?? ""}>
          🤝 {t("Customer", "Cliente")}:{" "}
          {cliente
            ? <button type="button" className="ld-enlace" data-ficha-cliente onClick={() => onCliente(cliente)}>{cliente.account} ({cliente.store})</button>
            : l.customer_match_note}
          {cliente && <> · {t("Sales rep", "Vendedor")}: <b data-vendedor-cliente>{cliente.rep_name ?? t("Unassigned", "Sin asignar")}</b></>}
          {cliente && <span className="hint"> · {l.customer_match_note}</span>}
        </p>
      )}

      {l.follow_up_note && (
        <p className="ld-avance" data-avance>
          📝 {l.follow_up_note}{" "}
          <span className="hint">· {fecha(l.follow_up_at)}</span>
        </p>
      )}

      <p className="ld-dir">
        📍 {mapa ? <a href={mapa} target="_blank" rel="noopener noreferrer" data-mapa>{[l.site_address, l.site_city, l.site_zip].filter(Boolean).join(", ")}</a> : "—"}
      </p>
      <div className="ld-contacto" data-contacto>
        {/* D-760: en un lead privado el que va aquí es el CONTRATISTA (a quien se le vende); el propietario, abajo. */}
        <p>{esPrivado(l) ? <>🏗 {t("Contractor", "Contratista")}: </> : "👤 "}{l.owner_name ?? "—"}{l.owner_contact ? ` · ${l.owner_contact}` : ""}</p>
        <FilaTelefono
          quien="owner" lead={l} ocupado={ocupado} sugerencia={sugerencia}
          numero={telefonoDeContratista(l)} deMano={!!(l.owner_phone_manual ?? "").trim()}
          contacto={l.owner_phone_manual_contact ?? null} porNombre={l.owner_phone_manual_by_name ?? null} cuando={l.owner_phone_manual_at ?? null}
          busqueda={sinTelefono(l) ? enlaceDeBusqueda(l) : null}
          onGuardar={(tel, ext, contacto) => onTelefono("owner", tel, ext, contacto)}
        />
        {l.tenant_name && (
          <>
            <p>{esPrivado(l) ? <>🏠 {t("Owner", "Propietario")}</> : <>🏪 {t("Tenant", "Inquilino")}</>}: {l.tenant_name}</p>
            <FilaTelefono
              quien="tenant" lead={l} ocupado={ocupado} sugerencia={null}
              numero={telefonoDeOtro(l)} deMano={!!(l.tenant_phone_manual ?? "").trim()}
              contacto={l.tenant_phone_manual_contact ?? null} porNombre={l.tenant_phone_manual_by_name ?? null} cuando={l.tenant_phone_manual_at ?? null}
              busqueda={null}
              onGuardar={(tel, ext, contacto) => onTelefono("tenant", tel, ext, contacto)}
            />
          </>
        )}
        {l.design_firm_name && (
          <p>📐 {t("Design firm", "Despacho")}: {l.design_firm_name}{l.design_firm_phone ? <> · {telUrl(l.design_firm_phone) ? <a href={telUrl(l.design_firm_phone)!}>📞 {telefonoEstandar(l.design_firm_phone)}</a> : telefonoEstandar(l.design_firm_phone)}</> : null}</p>
        )}
      </div>
      <dl className="ld-datos">
        <div><dt>{t("Est. cost", "Costo est.")}</dt><dd>{dinero(l.estimated_cost)}</dd></div>
        <div><dt>{t("Sq ft", "Pies²")}</dt><dd>{numero(l.square_footage)}</dd></div>
        <div><dt>{t("Start", "Inicio")}</dt><dd>{fecha(l.est_start_date)}</dd></div>
        <div><dt>{t("Completion", "Fin")}</dt><dd>{fecha(l.est_completion_date)}</dd></div>
        <div><dt>{t("Registered", "Registro")}</dt><dd>{fecha(l.registered_date)}</dd></div>
      </dl>
      {l.scope_of_work && <p className="ld-alcance">{l.scope_of_work}</p>}
      {l.reason && <p className="hint">💬 {l.reason}</p>}
      {cotizaciones.length > 0 && (
        <p className="ld-cotizaciones" data-cotizaciones={cotizaciones.length}>
          🧮 {cotizaciones.length === 1 ? t("1 quote", "1 cotización") : t(`${cotizaciones.length} quotes`, `${cotizaciones.length} cotizaciones`)}:{" "}
          {cotizaciones.map((c, i) => (
            <span key={c.id}>{i > 0 ? " · " : ""}<Link href={enlaceACotizacion(c.id)} data-cotizacion={c.id}>#{c.estimate_num}</Link></span>
          ))}
        </p>
      )}

      <footer>
        <button type="button" className="btn btn-primary" data-nota disabled={ocupado} onClick={onNota}>📝 {t("Add note / stage", "Anotar / etapa")}</button>
        {cotizar && (
          <Link className="btn btn-ghost btn-sm" href={enlaceACotizar(l.id)} data-crear-cotizacion>🧮 {t("Create quote", "Crear cotización")}</Link>
        )}
        <button type="button" className="btn btn-ghost btn-sm" data-historial onClick={onHistorial}>🕘 {t("History", "Historial")}</button>
        <button type="button" className="btn btn-ghost btn-sm" data-llamadas onClick={onLlamadas}>📞 {t("Calls", "Llamadas")}</button>
        {tdlr && <a className="btn btn-ghost btn-sm" href={tdlr} target="_blank" rel="noopener noreferrer" data-tdlr>TDLR ↗</a>}
        <span className="hint ld-tabs">{l.tabs_project}</span>
      </footer>
      {historial?.fallo !== undefined && (
        <AvisoDeFallo className="ld-aviso rojo" data-historial-fallo onReintentar={onReintentaHistorial}
          texto={`${t("The history could not be read", "No se pudo leer el historial")}: ${mensajeDeErrorAlCargar(historial.fallo, lang)}`} />
      )}
      {historial && historial.fallo === undefined && (
        <ul className="ld-historial" data-historial-lista>
          {historial.filas === null && <li className="hint">{t("Loading…", "Cargando…")}</li>}
          {historial.filas?.length === 0 && <li className="hint">{t("No history yet.", "Sin historial todavía.")}</li>}
          {historial.filas?.map((e) => (
            <li key={e.id}>
              <b>{eventoLabel(e, lang)}</b> · {e.actor_name ?? e.subject_name ?? "—"} · {fecha(e.at)}
              {e.note ? <> — «{e.note}»</> : null}
            </li>
          ))}
        </ul>
      )}
      {llamadas !== undefined && <LlamadasDelLead lead={l} lista={llamadas.filas} almacen={almacen} onReintentar={onReintentaLlamadas}
        fallo={llamadas.fallo === undefined ? undefined : mensajeDeErrorAlCargar(llamadas.fallo, lang)} />}
    </article>
  );
}

/**
 * 335: la línea del teléfono de un lado (contratista o propietario). Con teléfono: el número con su enlace de llamada, la
 * marca ✍ si lo puso una persona (quién y cuándo al tocarla) y el lápiz para corregirlo. Sin teléfono: «Añadir», la
 * sugerencia («Usar este») si la hay, y «Buscar» en Google (solo del contratista).
 */
function FilaTelefono({ quien, lead, ocupado, sugerencia, numero, deMano, contacto, porNombre, cuando, busqueda, onGuardar }: {
  quien: "owner" | "tenant"; lead: Lead; ocupado: boolean; sugerencia: Sugerencia | null;
  numero: string | null; deMano: boolean; contacto: string | null; porNombre: string | null; cuando: string | null;
  busqueda: string | null;
  onGuardar: (telefono: string | null, ext: string | null, contacto: string | null) => Promise<boolean>;
}) {
  const { t } = usePrefs();
  const [modo, setModo] = useState<"ver" | "editar">("ver");
  const [quienVerla, setQuienVerla] = useState(false);
  const tieneNum = tieneTelefono(numero);
  const url = tieneNum ? telUrl(numero) : null;
  const sugiere = !tieneNum && sugerencia && quien === "owner" ? sugerencia : null;
  const sugerenciaValida = sugiere ? validaTelefono(sugiere.telefono) : null;

  if (modo === "editar") {
    return (
      <FormaTelefono
        quien={quien} numeroInicial={numero && deMano ? numero : ""} contactoInicial={contacto ?? ""} puedeQuitar={deMano}
        ocupado={ocupado}
        onGuardar={async (tel, ext, c) => { const ok = await onGuardar(tel, ext, c); if (ok) setModo("ver"); return ok; }}
        onCancelar={() => setModo("ver")}
      />
    );
  }

  return (
    <div className="ld-tel-fila" data-telefono-fila={quien}>
      {tieneNum ? (
        <>
          {url
            ? <a href={url} data-tel data-telefono-de={quien}>📞 {telefonoParaMostrar(numero)}</a>
            : <span data-telefono-de={quien}>📞 {telefonoParaMostrar(numero)}</span>}
          {deMano && (
            <>
              <button type="button" className="ld-mano" data-telefono-a-mano aria-expanded={quienVerla} title={t("Added by hand: tap for who and when", "Añadido a mano: toca para ver quién y cuándo")}
                onClick={() => setQuienVerla((v) => !v)}>✍</button>
              {quienVerla && (
                <span className="hint" data-quien-telefono>
                  {t("Added by", "Añadido por")} {porNombre ?? "—"}{cuando ? ` · ${fecha(cuando)}` : ""}{contacto ? ` · ${contacto}` : ""}
                </span>
              )}
            </>
          )}
          <button type="button" className="btn btn-ghost btn-sm" data-editar-telefono disabled={ocupado} onClick={() => setModo("editar")}>
            ✏️ {t("Edit", "Editar")}
          </button>
        </>
      ) : sugiere && sugerenciaValida?.ok ? (
        <>
          <span data-sugerencia={sugiere.origen.tipo}>
            💡 {telefonoParaMostrar(sugiere.telefono)}{" "}
            <span className="hint">
              {sugiere.origen.tipo === "permiso"
                ? `· ${t("phone from another permit of this contractor", "teléfono de otro permiso de este contratista")} (${sugiere.origen.tabs})`
                : `· ${t("phone from the customer record", "teléfono de la ficha del cliente")} (${sugiere.origen.cuenta})`}
            </span>
          </span>
          <button type="button" className="btn btn-sm" data-usar-sugerencia disabled={ocupado}
            onClick={() => void onGuardar(sugerenciaValida.valor.telefono, sugerenciaValida.valor.ext, null)}>
            {t("Use this", "Usar este")}
          </button>
        </>
      ) : sugiere ? (
        <span className="hint" data-sugerencia-sin-formato>💡 {sugiere.telefono}</span>
      ) : (
        // Roberto (16 nov, ayuda): «some leads dont have phone #». El aviso se ve, no en gris.
        <span className="ld-aviso-sin-telefono" data-sin-telefono-de={quien}>📵 {t("No phone", "Sin teléfono")}</span>
      )}
      {!tieneNum && (
        <button type="button" className="btn btn-primary btn-sm" data-anadir-telefono={quien} disabled={ocupado} onClick={() => setModo("editar")}>
          ➕ {t("Add phone", "Añadir teléfono")}
        </button>
      )}
      {!tieneNum && busqueda && (
        <a className="ld-buscar" href={busqueda} target="_blank" rel="noopener noreferrer" data-buscar-telefono>🔎 {t("Search", "Buscar")}</a>
      )}
    </div>
  );
}

/** 335: el formulario del teléfono a mano: número (teclado numérico), extensión opcional, nombre de contacto opcional. */
function FormaTelefono({ quien, numeroInicial, contactoInicial, puedeQuitar, ocupado, onGuardar, onCancelar }: {
  quien: "owner" | "tenant"; numeroInicial: string; contactoInicial: string; puedeQuitar: boolean; ocupado: boolean;
  onGuardar: (telefono: string | null, ext: string | null, contacto: string | null) => Promise<boolean>;
  onCancelar: () => void;
}) {
  const { t } = usePrefs();
  const [numero, setNumero] = useState(numeroInicial);
  const [ext, setExt] = useState("");
  const [contacto, setContacto] = useState(contactoInicial);
  const [error, setError] = useState<string | null>(null);
  const motivos: Record<"vacio" | "digitos" | "ext", string> = {
    vacio: t("Type the phone number.", "Escribe el teléfono."),
    digitos: t("A US phone has 10 digits (area code first).", "Un teléfono de EE. UU. tiene 10 dígitos (primero el área)."),
    ext: t("The extension is up to 6 digits.", "La extensión es de hasta 6 dígitos."),
  };
  const enviar = async () => {
    const v = validaTelefono(numero, ext);
    if (!v.ok) { setError(motivos[v.motivo]); return; }
    setError(null);
    const ok = await onGuardar(v.valor.telefono, v.valor.ext, contacto.trim() || null);
    if (!ok) setError(t("It was not saved. See the message above.", "No se guardó. Mira el aviso de arriba."));
  };
  return (
    <form className="ld-telefono-form" data-forma-telefono={quien} onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
      <div className="ld-tel-campos">
        <label>
          {t("Phone", "Teléfono")}
          <input type="tel" inputMode="tel" autoComplete="tel" value={numero} onChange={(e) => setNumero(e.target.value)}
            placeholder="(956) 555-0123" data-telefono-numero />
        </label>
        <label className="ld-ext">
          {t("Ext.", "Ext.")}
          <input type="text" inputMode="numeric" maxLength={6} value={ext} onChange={(e) => setExt(e.target.value.replace(/\D/g, ""))} data-telefono-ext />
        </label>
      </div>
      <label>
        {t("Contact name (optional)", "Nombre de contacto (opcional)")}
        <input type="text" maxLength={80} value={contacto} onChange={(e) => setContacto(e.target.value)} data-telefono-contacto />
      </label>
      {error && <p className="ld-telefono-error" role="alert" data-telefono-error>{error}</p>}
      <div className="ld-tel-botones">
        <button type="submit" className="btn btn-primary" disabled={ocupado} data-guardar-telefono>{t("Save", "Guardar")}</button>
        <button type="button" className="btn btn-ghost" onClick={onCancelar} data-cancelar-telefono>{t("Cancel", "Cancelar")}</button>
        {puedeQuitar && (
          <button type="button" className="btn btn-danger btn-sm" disabled={ocupado} data-quitar-telefono
            onClick={() => void onGuardar(null, null, null)}>
            {t("Remove the phone added by hand", "Quitar el teléfono a mano")}
          </button>
        )}
      </div>
    </form>
  );
}

/** D-763: la tarjeta del cliente con el que coincide un lead cruzado, dentro de Leads. Solo lectura. */
function FichaCruzada({ dialogo, onCerrar }: { dialogo: Extract<Dialogo, { tipo: "cliente" }>; onCerrar: () => void }) {
  const { t } = usePrefs();
  const c = dialogo.cliente;
  const filas: [string, string | null][] = [
    [t("Store", "Tienda"), c.store],
    [t("Sales rep", "Vendedor"), c.rep_name ?? t("Unassigned", "Sin asignar")],
    [t("Contact", "Contacto"), [c.contact_name, c.contact_title].filter(Boolean).join(" · ") || null],
    [t("Phone", "Teléfono"), telefonoEstandar(c.phone) || null],
    [t("Email", "Correo"), c.email],
    [t("Address", "Dirección"), c.address],
    [t("Account no.", "N.º de cuenta"), c.account_no],
    // Los términos con su etiqueta de Clientes («30 days» / «30 días»); uno viejo, tal cual.
    [t("Terms", "Términos"), c.terms?.trim() ? terminoLabel(c.terms, t) : null],
    [t("Credit limit", "Límite de crédito"), c.credit_limit == null ? null : dinero(c.credit_limit)],
    [t("Status", "Estado"), [c.activity_status, c.status_store].filter(Boolean).join(" · ") || null],
    [t("Notes", "Notas"), c.notes],
    [t("Why it matched", "Por qué coincide"), dialogo.lead.customer_match_note ?? null],
  ];
  return (
    <div className="ld-velo" role="dialog" aria-modal="true" data-dialogo="cliente" onClick={onCerrar}>
      <div className="ld-dialogo" onClick={(e) => e.stopPropagation()}>
        <h2>🤝 {c.account}</h2>
        <dl className="ld-ficha" data-ficha-cruzada={c.id}>
          {filas.map(([k, v]) => v ? <div key={k}><dt>{k}</dt><dd>{v}</dd></div> : null)}
        </dl>
        <div className="ld-botones">
          <Link className="btn btn-ghost" href={`/customers/${c.id}`} data-abrir-en-clientes>{t("Open in Customers", "Abrir en Clientes")} ↗</Link>
          <button type="button" className="btn" onClick={onCerrar} data-cerrar-ficha>{t("Close", "Cerrar")}</button>
        </div>
      </div>
    </div>
  );
}

/** El diálogo de una acción sobre un lead: anotar, con etapa o solo con una nota. */
export function Accion({ dialogo, almacen, error, onCerrar, onHecho }: {
  dialogo: Dialogo; almacen: AlmacenDeLeads;
  /** Por qué no se guardó la última vez. Lo escrito se queda en su sitio hasta que se guarde o se cancele. */
  error: string | null;
  onCerrar: () => void; onHecho: (id: string, r: Res<Lead>, texto: string) => Promise<void>;
}) {
  const { t, lang } = usePrefs();
  const l = dialogo.lead;
  const [nota, setNota] = useState("");
  const [etapa, setEtapa] = useState<TipoDeAccion | null>(null);
  const [enviando, setEnviando] = useState(false);
  // D-1218: la nota es obligatoria siempre, salvo con «No contestó».
  const notaOk = notaLimpia(nota) !== null;
  const puedeAnotar = notaOk || (etapa !== null && !requiereNota(etapa));
  const enviar = async (hace: () => Promise<Res<Lead>>, texto: string) => {
    setEnviando(true);
    await onHecho(l.id, await hace(), texto);
    setEnviando(false);
  };

  return (
    <div className="ld-velo" role="dialog" aria-modal="true" data-dialogo={dialogo.tipo}>
      <div className="ld-dialogo">
        <h2>{l.project_name ?? l.tabs_project}</h2>
        {dialogo.tipo === "nota" && (
          <>
            <p className="hint">
              {t(
                "Pick the stage this lead is in now. Any note you add moves it to that stage. Choosing Closed means a sale.",
                "Elige la etapa en la que está ahora. Cualquier nota que añadas la mueve a esa etapa. Cerrado significa venta.",
              )}
            </p>
            <p className="hint">{t("Now", "Ahora")}: <b>{etapaLabel(etapaDe(l), lang)}</b></p>
            <div className="ld-acciones" role="radiogroup" aria-label={t("Stage", "Etapa")} data-acciones>
              {TIPOS_DE_ACCION.map((a) => (
                <button key={a} type="button" role="radio" aria-checked={etapa === a} data-accion={a} data-pildora-etapa={a}
                  className={`ld-pildora ${etapaTono(a)}${etapa === a ? " on" : ""}`} onClick={() => setEtapa(etapa === a ? null : a)}>
                  {etapaIcono(a)} {etapaLabel(a, lang)}
                </button>
              ))}
            </div>
          </>
        )}
        <label className="ld-nota">
          {requiereNota(etapa) ? t("Note (required)", "Nota (obligatoria)") : t("Note (optional for Didn't Answer)", "Nota (opcional con No contestó)")}
          <textarea data-nota-texto value={nota} maxLength={NOTA_MAX} rows={4} onChange={(e) => setNota(e.target.value)}
            placeholder={t("What happened: who you spoke with, what they said, what is next…", "Qué pasó: con quién hablaste, qué dijeron, qué sigue…")} />
        </label>
        {error && (
          <p className="ld-telefono-error" role="alert" data-nota-error>
            {t("The note was not saved. What you wrote is still here.", "La nota no se guardó. Lo que escribiste sigue aquí.")} {error}
          </p>
        )}
        <div className="ld-botones">
          <button type="button" className="btn btn-ghost" data-cancelar onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
          {dialogo.tipo === "nota" && (
            <button type="button" className="btn btn-primary" data-guardar disabled={enviando || !puedeAnotar}
              onClick={() => void enviar(() => almacen.anotar(l.id, nota, etapa), t("Note saved.", "Nota guardada."))}>
              {t("Save note", "Guardar nota")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** La pestaña del admin: el tablero por tienda y por persona, los leads que volvieron en más de una carga, y cómo se importa. */
function Admin({ leads, almacen, demo, vista, puedeStxp, onVista }: {
  leads: Lead[]; almacen: AlmacenDeLeads; demo: boolean;
  /** Qué pool enseña el tablero (D-1145, reunión del 23 nov 2026). Sin STXP para quien no lo ve: siempre «gov». */
  vista: VistaDePool;
  /** ¿Puede ver el STXP Pool? Solo entonces hay interruptor y números de STXP. */
  puedeStxp: boolean;
  onVista: (v: VistaDePool) => void;
}) {
  const { t, lang } = usePrefs();
  // null = aún no llegó (o falló): lo que sale del historial se enseña con «—», no con ceros.
  const [eventos, setEventos] = useState<EventoLead[] | null>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const [vuelta, setVuelta] = useState(0);
  // El historial se relee cuando cambian los leads: una nota nueva cambia el tablero.
  useEffect(() => {
    let vivo = true;
    void almacen.eventos().then((r) => { if (!vivo) return; if (r.ok) setEventos(r.valor); setFallo(r.ok ? null : r.error); });
    return () => { vivo = false; };
  }, [almacen, leads, vuelta]);

  // Todo el tablero cuenta solo los leads de la vista (y su historial): el pool que se eligió, o los dos.
  const leadsDeVista = useMemo(() => leadsDeLaVista(leads, vista), [leads, vista]);
  const eventosDeVista = useMemo(() => {
    const ids = new Set(leadsDeVista.map((l) => l.id));
    return (eventos ?? []).filter((e) => ids.has(e.lead_id));
  }, [eventos, leadsDeVista]);
  const etiquetaVista = vista === "stxp" ? "STXP Pool" : vista === "gov" ? "GOV Pool" : t("Both", "Los dos");

  const porTienda = tableroPorTienda(leadsDeVista, eventosDeVista);
  const vendedores = tableroPorVendedor(eventosDeVista);
  const vistos = cuantosVistosMasDeUna(leadsDeVista);

  return (
    <div className="ld-admin">
      {fallo !== null && (
        <AvisoDeFallo className="ld-aviso rojo ld-ancho-total" data-historial-no-leido onReintentar={() => setVuelta((n) => n + 1)}
          texto={`${t("The history could not be read, so the numbers that come from it are missing or old", "No se pudo leer el historial; los números que salen de él faltan o son viejos")}: ${mensajeDeErrorAlCargar(fallo, lang)}`} />
      )}
      {puedeStxp && (
        <div className="card ld-ancho-total" data-bloque="vista">
          <div className="ld-segmento" role="tablist" aria-label={t("Pool of the numbers", "Pool de los números")}>
            {(["gov", "stxp", "ambos"] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={vista === v} className={`chip${vista === v ? " on" : ""}`}
                data-pool-de-numeros={v} onClick={() => onVista(v)}>
                {v === "gov" ? "GOV Pool" : v === "stxp" ? "STXP Pool" : t("Both", "Los dos")}
              </button>
            ))}
          </div>
          <p className="hint" data-pool-de-numeros-actual>{t("These numbers are for:", "Estos números son de:")} <b>{etiquetaVista}</b></p>
        </div>
      )}
      <div className="card ld-ancho-total" data-bloque="etapas">
        <h2>🏬 {t("By GOV Pool and stage", "Por GOV Pool y etapa")}</h2>
        <TablaEstandar id="leads-por-tienda" data-tabla="por-tienda" sinCaja filas={porTienda} claveDe={(p) => p.pool} columnas={[
          { key: "pool", en: "GOV Pool", es: "GOV Pool", ancho: 200, fija: true, valor: (p) => poolLabel(p.pool, lang) },
          ...ETAPAS.map((e) => ({ key: e, en: etapaLabel(e, "en"), es: etapaLabel(e, "es"), ancho: 120, numerico: true, valor: (p: (typeof porTienda)[number]) => p.porEtapa[e] })),
          { key: "cotizados", en: "Ever quoted", es: "Alguna vez cotizado", ancho: 130, numerico: true, valor: (p) => (eventos === null ? null : p.cotizadosAlgunaVez) },
          { key: "total", en: "Total", es: "Total", ancho: 110, numerico: true, valor: (p) => p.total },
        ]} />
      </div>

      {/* 335: el hueco de teléfonos por pool, y los que se añadieron a mano este mes y quién los añadió. */}
      <div className="card" data-bloque="telefonos">
        <h2>📞 {t("Phones", "Teléfonos")}</h2>
        <p className="hint" data-sin-telefono-por-pool>
          <b>{t("No phone (contractor):", "Sin teléfono (contratista):")}</b>{" "}
          {sinTelefonoPorPool(leadsDeVista).map((p) => `${poolLabel(p.pool, lang)} ${p.n}`).join(" · ") || "—"}
        </p>
        <p className="hint" data-a-mano-este-mes>
          <b>{t("Added by hand this month:", "Añadidos a mano este mes:")} {eventos === null ? "—" : telefonosAMano(eventosDeVista, new Date()).total}</b>
          {telefonosAMano(eventosDeVista, new Date()).porPersona.length > 0 && (
            <> — {telefonosAMano(eventosDeVista, new Date()).porPersona.map((x) => `${x.nombre} ${x.n}`).join(" · ")}</>
          )}
        </p>
      </div>

      <div className="card" data-bloque="vendedores">
        <h2>👥 {t("By person (from the history)", "Por persona (del historial)")}</h2>
        {eventos === null ? <p className="hint">{fallo === null ? t("Loading…", "Cargando…") : "—"}</p> : vendedores.length === 0 ? <p className="hint">{t("Nobody has added a note yet.", "Nadie ha anotado todavía.")}</p> : (
          <TablaEstandar id="leads-por-persona" data-tabla="por-persona" sinCaja filas={vendedores} claveDe={(v) => String(v.id)} columnas={[
            { key: "nombre", en: "Person", es: "Persona", ancho: 220, fija: true, valor: (v) => v.nombre },
            { key: "notas", en: "Notes", es: "Notas", ancho: 110, numerico: true, valor: (v) => v.notas },
            { key: "cotizaciones", en: "Quotes", es: "Cotizaciones", ancho: 120, numerico: true, valor: (v) => v.cotizaciones },
            { key: "ventas", en: "Sales", es: "Ventas", ancho: 110, numerico: true, valor: (v) => v.ventas },
          ]} />
        )}
      </div>

      <div className="card" data-bloque="vistos">
        <h2>🔁 {t("Seen in more than one import", "Visto en más de una carga")}</h2>
        <p className="hint" data-vistos>
          <b>{vistos}</b> {t("leads came back in a new import. Each import that brings a lead back adds one to its count.", "leads volvieron en una carga nueva. Cada carga que trae un lead de vuelta le suma uno a su cuenta.")}
        </p>
      </div>

      <div className="card ld-ancho-total" data-bloque="importar">
        <h2>📥 {t("Import or update leads", "Importar o actualizar leads")}</h2>
        <p className="hint">
          {t(
            "Leads are loaded from the Excel by a script, not from this screen. A re-import updates the data of the leads already here, adds the new ones and counts each lead that came back. It never touches a lead's stage or its history.",
            "Los leads se cargan desde el Excel con un guion, no desde esta pantalla. Un re-import actualiza los datos de los leads que ya están, añade los nuevos y cuenta cada lead que volvió. Nunca toca la etapa de un lead ni su historial.",
          )}
        </p>
        <code className="ld-comando">node scripts/leads/importa-leads.mjs &lt;file.xlsx&gt; --aplicar</code>
        {demo && <p className="hint">{t("Not available in demo mode.", "No disponible en modo demo.")}</p>}
      </div>
    </div>
  );
}
