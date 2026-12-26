import { createClient } from "@/lib/supabase/client";
import {
  ACCESO_CERRADO, API_CONVERSACION, API_ENVIAR, API_MENSAJE, COLUMNAS_DE_CONVERSACION, COLUMNAS_DE_MENSAJE, COLUMNAS_DE_MIEMBRO,
  EVENTO_DE_SENAL, ErrorDeChat, MENSAJES_POR_PAGINA, temaDe,
  type Acceso, type AccionDeConversacion, type AccionDeMensaje, type Ajustes, type CodigoDeError, type Conversacion,
  type ConversacionParaAdmin, type Enviado, type Envio, type FilaDeResumen, type FuenteDelChat, type Mensaje, type MensajeParaAdmin,
  type Miembro, type Persona, type Senal,
} from "./contrato";
import { TEXTO_DEL_ERROR, traduceError } from "./servidor/errores";

/**
 * La fuente de verdad del chat, en el navegador. Lee las tablas con la sesión de la persona (la RLS decide); lo que avisa
 * a otros pasa por las rutas /api/chat/*; lo personal y lo de administrador son funciones de la base. Sin sondeo.
 */

const PAGINA_AL_DIA = 500;
const LIMITE_MS = 20_000;
const REABRIR_MS = 5000;
const REABRIR_MAXIMO_MS = 60_000;

// ---------------------------------------------------------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------------------------------------------------------

/** Espera una consulta de Supabase; cualquier fallo sale como ErrorDeChat, sin el texto de la base. */
async function listo<T>(consulta: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<T> {
  let r: Awaited<typeof consulta>;
  try { r = await consulta; } catch { throw new ErrorDeChat("sin-conexion"); }
  if (r.error) throw new ErrorDeChat(traduceError(r.error).codigo);
  return r.data as T;
}

function codigoDeLaRespuesta(estado: number, cuerpo: unknown): CodigoDeError {
  const c = (cuerpo as { codigo?: unknown } | null)?.codigo;
  if (typeof c === "string" && Object.prototype.hasOwnProperty.call(TEXTO_DEL_ERROR, c)) return c as CodigoDeError;
  if (estado === 401 || estado === 403) return "sin-permiso";
  if (estado === 404) return "no-disponible";
  if (estado === 429) return "muy-seguido";
  return estado === 400 ? "no-valido" : "sin-conexion";
}

async function pide<T>(ruta: string, cuerpo: Envio | AccionDeMensaje | AccionDeConversacion): Promise<T> {
  let r: Response, datos: unknown;
  try {
    r = await fetch(ruta, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout?.(LIMITE_MS),
    });
    datos = await r.json().catch(() => null);
  } catch { throw new ErrorDeChat("sin-conexion"); }
  if (!r.ok) throw new ErrorDeChat(codigoDeLaRespuesta(r.status, datos));
  if (!datos) throw new ErrorDeChat("sin-conexion");
  return datos as T;
}

const conSeq = <T extends { seq: number }>(m: T): T => ({ ...m, seq: Number(m.seq) });
const tope = (n: number | undefined) => Math.min(Math.max(Math.trunc(n ?? MENSAJES_POR_PAGINA), 1), 200);

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);

/** Lo que llegó por el tema, si tiene la forma de una señal; solo con sus campos. Es entrada de fuera: si no, null. */
export function leeSenal(x: unknown): Senal | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (!esId(s.c)) return null;
  if (s.t === "conversacion") return { t: "conversacion", c: s.c };
  if (!esId(s.m)) return null;
  if (s.t === "cambio") return { t: "cambio", c: s.c, m: s.m };
  const seq = Number(s.s);
  if (s.t !== "mensaje" || !Number.isSafeInteger(seq) || seq <= 0) return null;
  return { t: "mensaje", c: s.c, m: s.m, s: seq, a: esId(s.a) ? s.a : null, ...(s.x === 1 ? { x: 1 as const } : {}) };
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

  // --- La señal: un solo canal por pestaña, con todos los que escuchan.
  type Estado = "conectado" | "sin-conexion";
  type Oyente = { alLlegar: (s: Senal) => void; alEstado?: (e: Estado) => void };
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
          if (s) for (const o of [...oyentes]) o.alLlegar(s);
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

  return {
    acceso,
    async aceptarAviso() { await listo(cliente().rpc("chat_aceptar_aviso")); guardado = null; },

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
    async mensaje(id) {
      const m = await listo<Mensaje | null>(cliente().from("chat_mensajes").select(COLUMNAS_DE_MENSAJE).eq("id", id).maybeSingle());
      return m && conSeq(m);
    },

    async enviar(envio) {
      const e = await pide<Enviado>(API_ENVIAR, envio);
      return { ...e, seq: Number(e.seq) };
    },
    async editar(id, cuerpo, menciones) { await pide(API_MENSAJE, { accion: "editar", id, cuerpo, menciones }); },
    async borrar(id) { await pide(API_MENSAJE, { accion: "borrar", id }); },

    async marcarLeido(conversacionId, hastaSeq) { await listo(cliente().rpc("chat_marcar_leido", { p_conv: conversacionId, p_hasta: hastaSeq })); },
    async marcarNoLeido(conversacionId, desdeSeq) { await listo(cliente().rpc("chat_marcar_no_leido", { p_conv: conversacionId, p_desde: desdeSeq })); },
    async preferencias(conversacionId, cambios) { await listo(cliente().rpc("chat_mis_preferencias", { p_conv: conversacionId, p_cambios: cambios })); },

    async abrirDirecto(otros) { return (await pide<{ id: string }>(API_CONVERSACION, { accion: "abrir_directo", otros })).id; },
    async crearCanal(datos) { return (await pide<{ id: string }>(API_CONVERSACION, { accion: "crear_canal", ...datos })).id; },
    async editarCanal(conversacionId, cambios) { await pide(API_CONVERSACION, { accion: "editar_canal", conversacion_id: conversacionId, cambios }); },
    async cambiarMiembros(conversacionId, agregar, quitar) { await pide(API_CONVERSACION, { accion: "miembros", conversacion_id: conversacionId, agregar, quitar }); },
    async unirse(conversacionId) { await pide(API_CONVERSACION, { accion: "unirse", conversacion_id: conversacionId }); },
    async salir(conversacionId) { await pide(API_CONVERSACION, { accion: "salir", conversacion_id: conversacionId }); },

    escuchar(alLlegar, alEstado) {
      const o: Oyente = { alLlegar, alEstado };
      oyentes.add(o);
      if (oyentes.size === 1) void abre();
      else if (estado) { const e = estado; queueMicrotask(() => { if (oyentes.has(o)) alEstado?.(e); }); } // llegó con el canal ya abierto
      return () => { if (oyentes.delete(o) && oyentes.size === 0) cierra(); };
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
        const abrir = () => cliente().rpc("chat_admin_abrir", { p_conv: conversacionId });
        const lee = () => cliente().rpc("chat_admin_mensajes", { p_conv: conversacionId, p_antes: opciones?.antes ?? null, p_limite: tope(opciones?.limite) });
        const filas = await listo<MensajeParaAdmin[] | null>((async () => {
          if (opciones?.antes === undefined) { const a = await abrir(); if (a.error) return a; }
          const r = await lee();
          if (r.error?.code !== "55000") return r;
          const a = await abrir();
          return a.error ? a : lee();
        })());
        return (filas ?? []).map(conSeq).reverse();
      },
    },
  };
}
