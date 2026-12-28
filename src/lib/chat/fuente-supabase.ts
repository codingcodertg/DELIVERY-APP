import { createClient } from "@/lib/supabase/client";
import {
  ACCESO_CERRADO, ALMACEN_DEL_CHAT, API_CONVERSACION, API_ENVIAR, API_MENSAJE, COLUMNAS_DE_ADJUNTO, COLUMNAS_DE_CONVERSACION,
  COLUMNAS_DE_FIJADO, COLUMNAS_DE_GUARDADO, COLUMNAS_DE_MENSAJE, COLUMNAS_DE_MIEMBRO, COLUMNAS_DE_REACCION, EVENTO_DE_SENAL, ErrorDeChat, FIJADOS_POR_CONVERSACION, MENSAJES_POR_PAGINA,
  RESULTADOS_POR_PAGINA, SIN_PARTE_2, temaDe,
  type Acceso, type Actividad, type AccionDeConversacion, type AccionDeMensaje, type Adjunto, type AdjuntoParaAdmin, type Ajustes, type Capacidades,
  type CodigoDeError, type Conversacion, type ConversacionParaAdmin, type Enviado, type Envio, type FilaDeResumen, type FuenteDelChat,
  type Mensaje, type MensajeParaAdmin, type Miembro, type MiHilo, type MisAvisos, type Persona, type Reaccion, type ResultadoDeBusqueda,
  type Fijado, type Guardado, type ResultadoConFiltros, type ResumenDeHilo, type Senal,
} from "./contrato";
import { API_ARCHIVO, API_REVISAR_ARCHIVO, nombreLimpio, porQueNoSeSube, tipoBase } from "./archivos";
import { API_PANTALLA, EVENTO_DE_PANTALLA, leeSenalDePantalla, type PedidoDePantalla, type RespuestaDePantalla, type SenalDePantalla } from "./pantalla";
import { TEXTO_DEL_ERROR, codigoDelAlmacen, traduceError } from "./servidor/errores";

/**
 * La fuente de verdad del chat, en el navegador. Lee las tablas con la sesión de la persona (la RLS decide); lo que avisa
 * a otros pasa por las rutas /api/chat/*; lo personal y lo de administrador son funciones de la base. Sin sondeo.
 */

const PAGINA_AL_DIA = 500;
/** Cuántos ids caben en una consulta «in (…)»: viajan en la dirección, que tiene un largo máximo. */
const IDS_POR_TANDA = 100;
const LIMITE_MS = 20_000;
/** La revisión baja el archivo entero en el servidor, que tiene 60 segundos. */
const LIMITE_DE_LA_REVISION_MS = 65_000;
const REABRIR_MS = 5000;
const REABRIR_MAXIMO_MS = 60_000;

// ---------------------------------------------------------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------------------------------------------------------

type Contestacion = { data: unknown; error: { code?: string; message?: string } | null };
/** Espera una consulta de Supabase; cualquier fallo sale como ErrorDeChat, sin el texto de la base. */
async function listo<T>(consulta: PromiseLike<Contestacion>): Promise<T> {
  let r: Awaited<typeof consulta>;
  try { r = await consulta; } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error) throw new ErrorDeChat(traduceError(r.error).codigo);
  return r.data as T;
}

/** Lo mismo, del almacén de archivos. */
async function delAlmacen<T>(peticion: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  let r: Awaited<typeof peticion>;
  try { r = await peticion; } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error || !r.data) throw new ErrorDeChat(codigoDelAlmacen(r.error as { status?: number; statusCode?: string } | null));
  return r.data;
}

function codigoDeLaRespuesta(estado: number, cuerpo: unknown): CodigoDeError {
  const c = (cuerpo as { codigo?: unknown } | null)?.codigo;
  if (typeof c === "string" && Object.prototype.hasOwnProperty.call(TEXTO_DEL_ERROR, c)) return c as CodigoDeError;
  if (estado === 401 || estado === 403) return "sin-permiso";
  if (estado === 404) return "no-disponible";
  if (estado === 429) return "muy-seguido";
  return estado === 400 ? "no-valido" : "sin-conexion";
}

type PedidoDeArchivo = { conversacion_id: string; tipo: string; tamano: number } | { ruta: string };
/** `cuerpo` null: solo se lee (GET). */
async function pide<T>(ruta: string, cuerpo: Envio | AccionDeMensaje | AccionDeConversacion | PedidoDeArchivo | PedidoDePantalla | null, limite = LIMITE_MS): Promise<T> {
  let r: Response, datos: unknown;
  try {
    r = await fetch(ruta, {
      ...(cuerpo ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) } : { cache: "no-store" as const }),
      signal: AbortSignal.timeout?.(limite),
      ...(cuerpo && "accion" in cuerpo && cuerpo.accion === "cierra" ? { keepalive: true } : {}), // sale también si la página se está cerrando
    });
    datos = await r.json().catch(() => null);
  } catch { throw new ErrorDeChat("sin-conexion"); }
  if (!r.ok) {
    const motivo = (datos as { motivo?: unknown } | null)?.motivo;
    throw new ErrorDeChat(codigoDeLaRespuesta(r.status, datos), undefined, typeof motivo === "string" ? motivo : undefined);
  }
  if (!datos) throw new ErrorDeChat("sin-conexion");
  return datos as T;
}

const conSeq = <T extends { seq: number }>(m: T): T => ({ ...m, seq: Number(m.seq) });
const tope = (n: number | undefined) => Math.min(Math.max(Math.trunc(n ?? MENSAJES_POR_PAGINA), 1), 200);
const numero = (x: number | string | null) => (x === null ? null : Number(x));
const conHilo = <T extends ResumenDeHilo>(h: T): T =>
  ({ ...h, raiz_seq: Number(h.raiz_seq), respuestas: Number(h.respuestas), ultimo_seq: numero(h.ultimo_seq), autores: h.autores ?? [] });
const conTamano = <T extends Adjunto>(a: T): T => ({ ...a, tamano: Number(a.tamano) });
/** Una medida de imagen que la base acepta, o null. */
const medida = (n: number | null | undefined) => (n && n >= 1 && n < 99_999 ? Math.round(n) : null);

/** Lee lo que cuelga de unos mensajes: en tandas de ids, y cada tanda hasta el final (la base corta cada respuesta). */
async function deLosMensajes<T>(ids: string[], pagina: (tanda: string[], desde: number, hasta: number) => PromiseLike<Contestacion>): Promise<T[]> {
  const unicos = [...new Set(ids)], tandas: string[][] = [];
  for (let i = 0; i < unicos.length; i += IDS_POR_TANDA) tandas.push(unicos.slice(i, i + IDS_POR_TANDA));
  return (await Promise.all(tandas.map(async (tanda) => {
    const todas: T[] = [];
    for (let desde = 0; ; desde += PAGINA_AL_DIA) {
      const filas = (await listo<T[] | null>(pagina(tanda, desde, desde + PAGINA_AL_DIA - 1))) ?? [];
      todas.push(...filas);
      if (filas.length < PAGINA_AL_DIA) return todas;
    }
  }))).flat();
}

/** La fila de chat_parte_2() o chat_parte_3(), si trae TODOS sus booleanos; solo con ellos. */
function leeMarca<K extends string>(data: unknown, claves: readonly K[]): Record<K, boolean> | null {
  const f = (Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data) as Record<string, unknown> | null | undefined;
  if (!f || typeof f !== "object" || !claves.every((k) => typeof f[k] === "boolean")) return null;
  return Object.fromEntries(claves.map((k) => [k, f[k]])) as Record<K, boolean>;
}
const DE_LA_PARTE_2 = ["hilos", "reacciones", "archivos", "buscar"] as const;
const DE_LA_PARTE_3 = ["fijar", "guardar", "filtros", "actividad", "archivos"] as const;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
/** Una hora como la escribe la base: con su fracción y su zona. */
const HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:\d{2})?)$/;

/** Lo que llegó por el tema, si tiene la forma de una señal; solo con sus campos. Es entrada de fuera: si no, null. */
export function leeSenal(x: unknown): Senal | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (!esId(s.c)) return null;
  if (s.t === "conversacion") return { t: "conversacion", c: s.c };
  if (s.t === "fijados") return { t: "fijados", c: s.c };
  if (!esId(s.m)) return null;
  if (s.t === "cambio") return { t: "cambio", c: s.c, m: s.m, ...(s.r === 1 ? { r: 1 as const } : {}) };
  const seq = Number(s.s);
  if (s.t !== "mensaje" || !Number.isSafeInteger(seq) || seq <= 0) return null;
  return {
    t: "mensaje", c: s.c, m: s.m, s: seq, a: esId(s.a) ? s.a : null, ...(s.x === 1 ? { x: 1 as const } : {}),
    ...(esId(s.h) ? { h: s.h, ...(s.k === 1 ? { k: 1 as const } : {}) } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// La fuente
// ---------------------------------------------------------------------------------------------------------------------
export function fuenteDeSupabase(): FuenteDelChat {
  // El cliente se crea al usarlo: este fichero también se carga en el servidor y en el demo, donde no hace falta.
  const cliente = () => createClient();

  // --- Quién soy. Una llamada por carga de página (y por persona: al cambiar de sesión sin recargar se vuelve a preguntar).
  let guardado: { yo: string; acceso: Promise<Acceso> } | null = null;
  const preguntaAcceso = async (): Promise<Acceso> => {
    try {
      const { data, error } = await cliente().rpc("chat_mi_acceso");
      const f = (Array.isArray(data) ? data[0] : data) as Partial<Acceso> | null;
      if (error || !f) return ACCESO_CERRADO;
      return {
        puedo: f.puedo === true, aviso_aceptado: f.aviso_aceptado === true, para_todos: f.para_todos === true,
        soy_admin: f.soy_admin === true, vista_admin: f.vista_admin === true,
      };
    } catch { return ACCESO_CERRADO; }
  };
  const acceso: FuenteDelChat["acceso"] = async () => {
    let yo: string | null = null;
    try {
      const { data } = await cliente().auth.getSession();
      yo = data.session?.user?.id ?? null;
    } catch { /* sin sesión legible: cerrado */ }
    if (!yo) return { ...ACCESO_CERRADO, yo: null };
    if (guardado?.yo !== yo) guardado = { yo, acceso: preguntaAcceso() };
    return { ...(await guardado.acceso), yo };
  };

  let genteGuardada: Promise<Persona[]> | null = null;

  /** Qué hay de cada parte: una pregunta, aunque la hagan varios a la vez. Se guarda solo lo que la base contestó bien. Nunca lanza. */
  const marca = <K extends string>(pregunta: () => PromiseLike<Contestacion>, claves: readonly K[]) => {
    let guardada: Promise<Record<K, boolean> | null> | null = null;
    const lee = async () => {
      try { const { data, error } = await pregunta(); return error ? null : leeMarca(data, claves); } catch { return null; }
    };
    return async () => {
      const mia = (guardada ??= lee());
      const hay = await mia;
      if (!hay && guardada === mia) guardada = null;
      return hay;
    };
  };
  const parte2 = marca(() => cliente().rpc("chat_parte_2"), DE_LA_PARTE_2);
  const parte3 = marca(() => cliente().rpc("chat_parte_3"), DE_LA_PARTE_3);

  /** De qué conversación es cada archivo que la vista de administrador listó: hace falta para volver a dejar el rastro. */
  const conversacionDelArchivo = new Map<string, string>();
  const dejaRastro = (conversacionId: string) => cliente().rpc("chat_admin_abrir", { p_conv: conversacionId });
  /** Si la base dice que falta el rastro de hoy (55000), se deja y se reintenta UNA vez. */
  const conRastro = async (conversacionId: string | undefined, lee: () => PromiseLike<Contestacion>): Promise<Contestacion> => {
    const r = await lee();
    if (r.error?.code !== "55000" || !conversacionId) return r;
    const a = await dejaRastro(conversacionId);
    return a.error ? a : lee();
  };
  /** En cada lectura el servidor pregunta a la base y da un pase de segundos, que se gasta aquí y no se enseña ni se guarda. */
  const descarga = async (ruta: string): Promise<Blob> => {
    const { url } = await pide<{ url?: unknown }>(API_ARCHIVO + "?" + new URLSearchParams({ ruta }).toString(), null);
    if (typeof url !== "string" || !url) throw new ErrorDeChat("sin-conexion");
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (r.ok) return await r.blob();
    } catch { /* la red */ }
    throw new ErrorDeChat("sin-conexion"); // también un pase caducado: se vuelve a pedir
  };
  const lineaPrincipal = (conversacionId: string) => cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE)
    .eq("conversacion_id", conversacionId).or("hilo_de.is.null,tambien_al_canal.is.true");
  const leeMensaje = async (id: string): Promise<Mensaje | null> => {
    const m = await listo<Mensaje | null>(cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).eq("id", id).maybeSingle());
    return m && conSeq(m);
  };

  /** A cada fila, su mensaje, leído con mis permisos. null: entre las dos lecturas se borró o dejé de poder leerlo. */
  const conSuMensaje = async <T extends { mensaje_id: string }>(filas: T[]): Promise<(T & { mensaje: Mensaje | null })[]> => {
    const ms = await deLosMensajes<Mensaje>(filas.map((f) => f.mensaje_id), (ids, desde, hasta) =>
      cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).in("id", ids).order("seq").range(desde, hasta));
    const por = new Map(ms.map((m) => [m.id, conSeq(m)]));
    return filas.map((f) => ({ ...f, mensaje: por.get(f.mensaje_id) ?? null }));
  };

  // --- La señal: un solo canal por pestaña, con todos los que escuchan.
  type Estado = "conectado" | "sin-conexion";
  type Oyente = { alLlegar?: (s: Senal) => void; alEstado?: (e: Estado) => void; alPantalla?: (s: SenalDePantalla) => void };
  const oyentes = new Set<Oyente>();
  let canal: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
  let estado: Estado | null = null;
  let vuelta = 0; // cada apertura o cierre invalida lo que quedara a medias de la anterior
  let cierre: Promise<unknown> = Promise.resolve();
  let reloj: ReturnType<typeof setTimeout> | undefined;
  let espera = REABRIR_MS;
  const di = (e: Estado) => { estado = e; for (const o of [...oyentes]) o.alEstado?.(e); };

  const abre = async () => {
    const mia = ++vuelta;
    try {
      await cierre; // mientras el anterior se cierra, pedir el mismo tema devolvería el que se está cerrando
      const a = await acceso();
      if (mia !== vuelta) return;
      if (!a.puedo || !a.yo) { di("sin-conexion"); return; }
      const sb = cliente();
      await sb.realtime.setAuth(); // un tema privado se pide con el token de la sesión: sin esto, el primer intento va sin él
      if (mia !== vuelta) return;
      canal = sb.channel(temaDe(a.yo), { config: { private: true } })
        .on("broadcast", { event: EVENTO_DE_SENAL }, (m: { payload?: unknown }) => {
          const s = mia === vuelta ? leeSenal(m.payload) : null;
          if (s) for (const o of [...oyentes]) o.alLlegar?.(s);
        })
        .on("broadcast", { event: EVENTO_DE_PANTALLA }, (m: { payload?: unknown }) => {
          const s = mia === vuelta ? leeSenalDePantalla(m.payload) : null;
          if (s) for (const o of [...oyentes]) o.alPantalla?.(s);
        });
      canal.subscribe((st) => {
        if (mia !== vuelta) return;
        if (st === "SUBSCRIBED") { espera = REABRIR_MS; di("conectado"); return; }
        di("sin-conexion");
        // Tras un error el cliente reintenta solo. Un canal que cerró el servidor no vuelve: se abre otro, cada vez con más calma.
        if (st === "CLOSED") {
          canal = null;
          clearTimeout(reloj);
          reloj = setTimeout(() => { if (mia === vuelta) void abre(); }, espera);
          espera = Math.min(espera * 2, REABRIR_MAXIMO_MS);
        }
      });
    } catch { if (mia === vuelta) di("sin-conexion"); }
  };
  const cierra = () => {
    vuelta++;
    clearTimeout(reloj);
    estado = null;
    espera = REABRIR_MS;
    const c = canal;
    canal = null;
    if (c) cierre = cliente().removeChannel(c).catch(() => undefined);
  };

  const oye = (o: Oyente): (() => void) => {
    oyentes.add(o);
    if (oyentes.size === 1) void abre();
    else if (estado) { const e = estado; queueMicrotask(() => { if (oyentes.has(o)) o.alEstado?.(e); }); } // llegó con el canal ya abierto
    return () => { if (oyentes.delete(o) && oyentes.size === 0) cierra(); };
  };

  return {
    acceso,

    async resumen() {
      const filas = await listo<FilaDeResumen[] | null>(cliente().rpc("chat_resumen"));
      return (filas ?? []).map((f) => ({ ...f, leido_hasta: Number(f.leido_hasta), ultimo_seq: f.ultimo_seq === null ? null : Number(f.ultimo_seq) }));
    },
    personas() {
      genteGuardada ??= listo<Persona[] | null>(cliente().from("perfiles_publicos")
        .select("id, full_name, store, role, title, avatar_url, left_at").is("left_at", null).order("full_name"))
        .then((l) => (l ?? []).map((p) => ({ ...p, full_name: p.full_name ?? "" })))
        .catch((e) => { genteGuardada = null; throw e; });
      return genteGuardada;
    },
    /** También los archivados (con su archivado_en): la pantalla decide si los enseña. */
    async canalesPublicos() {
      return (await listo<Conversacion[] | null>(cliente().from("chat_conversaciones").select(COLUMNAS_DE_CONVERSACION)
        .eq("tipo", "canal").eq("privado", false).order("nombre"))) ?? [];
    },
    conversacion: (id) => listo<Conversacion | null>(cliente().from("chat_conversaciones").select(COLUMNAS_DE_CONVERSACION).eq("id", id).maybeSingle()),
    async miembros(conversacionId) {
      return (await listo<Miembro[] | null>(cliente().from("chat_miembros").select(COLUMNAS_DE_MIEMBRO).eq("conversacion_id", conversacionId))) ?? [];
    },

    async mensajes(conversacionId, opciones) {
      let q = cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).eq("conversacion_id", conversacionId)
        .or("hilo_de.is.null,tambien_al_canal.is.true");
      if (opciones?.antes !== undefined) q = q.lt("seq", opciones.antes);
      const filas = await listo<Mensaje[] | null>(q.order("seq", { ascending: false }).limit(tope(opciones?.limite)));
      return (filas ?? []).map(conSeq).reverse();
    },
    async mensajesDesde(conversacionId, desdeSeq) {
      const todos: Mensaje[] = [];
      for (let desde = desdeSeq; ;) {
        const filas = (await listo<Mensaje[] | null>(cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).eq("conversacion_id", conversacionId)
          .or("hilo_de.is.null,tambien_al_canal.is.true").gt("seq", desde).order("seq", { ascending: true }).limit(PAGINA_AL_DIA)) ?? []).map(conSeq);
        todos.push(...filas);
        if (filas.length < PAGINA_AL_DIA) return todos;
        desde = filas[filas.length - 1].seq;
      }
    },
    mensaje: leeMensaje,

    async enviar(envio) {
      const e = await pide<Enviado>(API_ENVIAR, envio);
      return { ...e, seq: Number(e.seq) };
    },
    async editar(id, cuerpo, menciones) { await pide(API_MENSAJE, { accion: "editar", id, cuerpo, menciones }); },
    async borrar(id) { await pide(API_MENSAJE, { accion: "borrar", id }); },

    async marcarLeido(conversacionId, hastaSeq) { await listo(cliente().rpc("chat_marcar_leido", { p_conv: conversacionId, p_hasta: hastaSeq })); },
    async marcarNoLeido(conversacionId, desdeSeq) { await listo(cliente().rpc("chat_marcar_no_leido", { p_conv: conversacionId, p_desde: desdeSeq })); },
    async preferencias(conversacionId, cambios) { await listo(cliente().rpc("chat_mis_preferencias", { p_conv: conversacionId, p_cambios: cambios })); },

    async misAvisos() {
      try {
        const f = (await listo<MisAvisos[] | null>(cliente().rpc("chat_mis_avisos")))?.[0];
        return f ? { canales: f.canales, hilos: f.hilos, hilos_en: f.hilos_en ?? {} } : null;
      } catch (e) {
        if (e instanceof ErrorDeChat && e.codigo === "no-disponible") return null;   // la función no existe: base sin la 450
        throw e;
      }
    },
    async cambiarMisAvisos(cambios) { await listo(cliente().rpc("chat_poner_mis_avisos", { p_cambios: cambios })); },

    async abrirDirecto(otros) { return (await pide<{ id: string }>(API_CONVERSACION, { accion: "abrir_directo", otros })).id; },
    async crearCanal(datos) { return (await pide<{ id: string }>(API_CONVERSACION, { accion: "crear_canal", ...datos })).id; },
    async editarCanal(conversacionId, cambios) { await pide(API_CONVERSACION, { accion: "editar_canal", conversacion_id: conversacionId, cambios }); },
    async cambiarMiembros(conversacionId, agregar, quitar) { await pide(API_CONVERSACION, { accion: "miembros", conversacion_id: conversacionId, agregar, quitar }); },
    async unirse(conversacionId) { await pide(API_CONVERSACION, { accion: "unirse", conversacion_id: conversacionId }); },
    async salir(conversacionId) { await pide(API_CONVERSACION, { accion: "salir", conversacion_id: conversacionId }); },

    // --- Parte 2 (443) ---
    async capacidades() {
      const [dos, tres] = await Promise.all([parte2(), parte3()]);
      // «archivos» de la 451 es otra cosa que «archivos» de la 443: se pasa a mano.
      return {
        ...SIN_PARTE_2, ...dos,
        ...(tres ? { fijar: tres.fijar, guardar: tres.guardar, filtros: tres.filtros, actividad: tres.actividad, archivosDeConversacion: tres.archivos } : {}),
      };
    },

    async hilo(raizId) {
      const respuestas = async () => {
        const todas: Mensaje[] = [];
        for (let desde = 0; ;) {
          const filas = (await listo<Mensaje[] | null>(cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).eq("hilo_de", raizId)
            .gt("seq", desde).order("seq", { ascending: true }).limit(PAGINA_AL_DIA)) ?? []).map(conSeq);
          todas.push(...filas);
          if (filas.length < PAGINA_AL_DIA) return todas;
          desde = filas[filas.length - 1].seq;
        }
      };
      const [raiz, lista] = await Promise.all([leeMensaje(raizId), respuestas()]);
      return { raiz, respuestas: lista };
    },
    async hilosDe(conversacionId, desdeSeq, hastaSeq) {
      const filas = await listo<ResumenDeHilo[] | null>(cliente().rpc("chat_hilos_de", { p_conv: conversacionId, p_desde: desdeSeq, p_hasta: hastaSeq }));
      return (filas ?? []).map(conHilo);
    },
    async misHilos() {
      const filas = ((await listo<MiHilo[] | null>(cliente().rpc("chat_mis_hilos"))) ?? [])
        .map((h) => ({ ...conHilo(h), leido_hasta: Number(h.leido_hasta), nuevas: Number(h.nuevas) }));
      return filas.sort((a, b) => Number(b.nuevas > 0) - Number(a.nuevas > 0) || (b.ultimo_seq ?? 0) - (a.ultimo_seq ?? 0));
    },
    async marcarHiloLeido(raizId, hastaSeq) { await listo(cliente().rpc("chat_marcar_hilo_leido", { p_raiz: raizId, p_hasta: hastaSeq })); },
    async seguirHilo(raizId, sigo) { await listo(cliente().rpc("chat_seguir_hilo", { p_raiz: raizId, p_sigue: sigo })); },

    reacciones: (mensajeIds) => deLosMensajes<Reaccion>(mensajeIds, (ids, desde, hasta) => cliente().from("chat_reacciones").select(COLUMNAS_DE_REACCION)
      .in("mensaje_id", ids).order("creado_en").order("mensaje_id").order("user_id").order("emoji").range(desde, hasta)),
    async reaccionar(mensajeId, emoji) { await pide(API_MENSAJE, { accion: "reaccionar", id: mensajeId, emoji }); },

    async adjuntos(mensajeIds) {
      return (await deLosMensajes<Adjunto>(mensajeIds, (ids, desde, hasta) => cliente().from("chat_adjuntos").select(COLUMNAS_DE_ADJUNTO)
        .in("mensaje_id", ids).order("creado_en").order("mensaje_id").order("orden").range(desde, hasta))).map(conTamano);
    },
    async subirArchivo(conversacionId, archivo, datos) {
      const tipo = tipoBase(datos.tipo), motivo = porQueNoSeSube({ tipo, tamano: archivo.size });
      if (motivo || !esId(conversacionId)) throw new ErrorDeChat("no-valido", undefined, motivo ?? undefined);
      const { ruta, token } = await pide<{ ruta: string; token: string }>(API_ARCHIVO, { conversacion_id: conversacionId, tipo, tamano: archivo.size });
      // De un Blob, el almacén guarda el tipo que lleva PUESTO y no mira contentType: se le pone el comprobado.
      const cuerpo = archivo.type === tipo ? archivo : new Blob([archivo], { type: tipo });
      await delAlmacen(cliente().storage.from(ALMACEN_DEL_CHAT).uploadToSignedUrl(ruta, token, cuerpo, { contentType: tipo, cacheControl: "0" }));
      const bien = await pide<{ ruta: string; tipo: string; tamano: number }>(API_REVISAR_ARCHIVO, { ruta }, LIMITE_DE_LA_REVISION_MS);
      return { ruta, nombre: nombreLimpio(datos.nombre), tipo: bien.tipo, tamano: Number(bien.tamano), ancho: medida(datos.ancho), alto: medida(datos.alto) };
    },
    descargarArchivo: descarga,

    async buscar(texto, opciones) {
      const p_texto = texto.trim();
      if (!p_texto) return [];
      const filas = await listo<ResultadoDeBusqueda[] | null>(cliente().rpc("chat_buscar", {
        p_texto, p_conv: opciones?.conversacion_id ?? null, p_antes: opciones?.antes ?? null, p_limite: Math.min(tope(opciones?.limite ?? RESULTADOS_POR_PAGINA), 100),
      }));
      return (filas ?? []).map(conSeq);
    },
    async mensajesAlrededor(conversacionId, seq, cada = 25) {
      const n = tope(cada);
      const [antes, despues] = await Promise.all([
        listo<Mensaje[] | null>(lineaPrincipal(conversacionId).lte("seq", seq).order("seq", { ascending: false }).limit(n + 1)),
        listo<Mensaje[] | null>(lineaPrincipal(conversacionId).gt("seq", seq).order("seq", { ascending: true }).limit(n)),
      ]);
      return [...(antes ?? []).reverse(), ...(despues ?? [])].map(conSeq);
    },

    // --- Fase 3 · 1B (451) ---
    async fijados(conversacionId) {
      return conSuMensaje((await listo<Omit<Fijado, "mensaje">[] | null>(cliente().from("chat_fijados").select(COLUMNAS_DE_FIJADO)
        .eq("conversacion_id", conversacionId).order("fijado_en", { ascending: false }).order("mensaje_id").limit(FIJADOS_POR_CONVERSACION))) ?? []);
    },
    async fijar(mensajeId, si) { await pide(API_MENSAJE, { accion: "fijar", id: mensajeId, fijar: si }); },

    async guardados(opciones) {
      let q = cliente().from("chat_guardados").select(COLUMNAS_DE_GUARDADO);
      if (opciones?.hecho !== undefined) q = opciones.hecho ? q.not("hecho_en", "is", null) : q.is("hecho_en", null);
      if (opciones?.antes !== undefined) q = q.lt("guardado_en", opciones.antes);
      return conSuMensaje((await listo<Omit<Guardado, "mensaje">[] | null>(
        q.order("guardado_en", { ascending: false }).order("mensaje_id").limit(tope(opciones?.limite)))) ?? []);
    },
    async guardar(mensajeId, si) { await listo(cliente().rpc("chat_guardar", { p_mensaje: mensajeId, p_guardar: si })); },
    async guardadoHecho(mensajeId, hecho) { await listo(cliente().rpc("chat_guardado_hecho", { p_mensaje: mensajeId, p_hecho: hecho })); },

    async buscarConFiltros(f) {
      const p_texto = f.texto?.trim() || null;
      if (!p_texto && !f.conversacion_id && !f.autor_id && !f.desde && !f.hasta) return [];
      if ([f.desde, f.hasta].some((x) => x && Number.isNaN(Date.parse(x)))) throw new ErrorDeChat("no-valido");
      const filas = await listo<ResultadoConFiltros[] | null>(cliente().rpc("chat_buscar_con_filtros", {
        p_texto, p_conv: f.conversacion_id || null, p_autor: f.autor_id || null, p_desde: f.desde || null, p_hasta: f.hasta || null,
        p_antes: f.antes ?? null, p_limite: Math.min(tope(f.limite ?? RESULTADOS_POR_PAGINA), 100),
      }));
      return (filas ?? []).map(conSeq);
    },
    async actividad(opciones) {
      const filas = await listo<Omit<Actividad, "mensaje">[] | null>(cliente().rpc("chat_actividad", {
        p_antes: opciones?.antes ?? null, p_limite: Math.min(tope(opciones?.limite ?? RESULTADOS_POR_PAGINA), 100),
      }));
      return conSuMensaje((filas ?? []).map(conSeq));
    },
    async archivosDe(conversacionId, opciones) {
      let q = cliente().from("chat_adjuntos").select(COLUMNAS_DE_ADJUNTO).eq("conversacion_id", conversacionId);
      const tras = opciones?.tras;
      if (tras) {
        // Va escrito dentro de un filtro: solo si es una hora, un id y un número.
        if (!esId(tras.mensaje_id) || !Number.isSafeInteger(tras.orden) || !HORA.test(tras.creado_en)) throw new ErrorDeChat("no-valido");
        const misma = `creado_en.eq."${tras.creado_en}"`;
        q = q.or(`creado_en.lt."${tras.creado_en}",and(${misma},mensaje_id.gt.${tras.mensaje_id}),and(${misma},mensaje_id.eq.${tras.mensaje_id},orden.gt.${tras.orden})`);
      }
      const filas = await listo<Adjunto[] | null>(q.order("creado_en", { ascending: false }).order("mensaje_id").order("orden").limit(tope(opciones?.limite)));
      return (filas ?? []).map(conTamano);
    },

    escuchar: (alLlegar, alEstado) => oye({ alLlegar, alEstado }),

    pantalla: {
      manda: (p) => pide<RespuestaDePantalla>(API_PANTALLA, p),
      escucha: (alPantalla) => oye({ alPantalla }),
    },

    admin: {
      ajustes: () => listo<Ajustes | null>(cliente().from("chat_ajustes")
        .select("activo, piloto, vista_admin, mencion_masiva_roles, borrados_dias, actualizado_en").eq("id", 1).maybeSingle()),
      // Puede cambiar mi propio acceso (entrar o salir del ensayo): se vuelve a preguntar.
      async cambiarAjustes(cambios) { await listo(cliente().rpc("chat_admin_ajustes", { p_cambios: cambios })); guardado = null; },
      async listoParaTodos() {
        try { return (await cliente().rpc("chat_cierre_del_chat_viejo")).data === true; } catch { return false; }
      },
      async conversaciones() { return (await listo<ConversacionParaAdmin[] | null>(cliente().rpc("chat_admin_conversaciones"))) ?? []; },
      /**
       * Como «mensajes»: del más viejo al más nuevo. La base pide dejar antes el rastro del día (chat_admin_abrir): se deja
       * con la primera página, y otra vez si el día cambió mientras se leía (55000), con un solo reintento.
       */
      async mensajes(conversacionId, opciones) {
        const lee = () => cliente().rpc("chat_admin_mensajes", { p_conv: conversacionId, p_antes: opciones?.antes ?? null, p_limite: tope(opciones?.limite) });
        const filas = await listo<MensajeParaAdmin[] | null>((async () => {
          if (opciones?.antes === undefined) { const a = await dejaRastro(conversacionId); if (a.error) return a; }
          return conRastro(conversacionId, lee);
        })());
        return (filas ?? []).map(conSeq).reverse();
      },
      async adjuntos(conversacionId) {
        const filas = (await listo<AdjuntoParaAdmin[] | null>(
          conRastro(conversacionId, () => cliente().rpc("chat_admin_adjuntos", { p_conv: conversacionId })))) ?? [];
        for (const a of filas) conversacionDelArchivo.set(a.id, conversacionId);
        return filas.map(conTamano);
      },
      /** Primero el rastro de ESTE archivo, que es lo que devuelve su ruta; sin él no se pide ni un byte. */
      async descargarArchivo(adjuntoId) {
        const ruta = await listo<string | null>(
          conRastro(conversacionDelArchivo.get(adjuntoId), () => cliente().rpc("chat_admin_abrir_archivo", { p_adjunto: adjuntoId })));
        if (typeof ruta !== "string" || !ruta) throw new ErrorDeChat("sin-permiso");
        return descarga(ruta);
      },
    },
  };
}
