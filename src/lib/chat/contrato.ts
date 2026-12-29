import type { FuenteDeLaPantalla } from "./pantalla";
import type { Registro } from "./registros";

/**
 * iFloor Chat · EL CONTRATO (partes 1 y 2). Tipos, nombres y rutas que comparten la base (migración 441), el servidor y las
 * pantallas. Quien necesite cambiar algo de aquí lo dice antes: este fichero tiene un solo dueño.
 *
 * Tres reglas que no se negocian, y que la base repite por su cuenta (la pantalla nunca es la barrera):
 *  1. El navegador solo LEE tablas (con RLS). Toda escritura es una función de la base; las que avisan a otras
 *     personas pasan por una ruta del servidor, que llama a la función CON LA SESIÓN de quien escribe.
 *  2. La llave de servicio solo se usa para dos cosas: emitir la señal (ids, nunca texto) y mandar el aviso al teléfono.
 *  3. Sin la 441, o con sus interruptores como nacen, todo se comporta como hoy: «acceso()» contesta «no» y nada se pinta.
 */

/** El nombre del producto. Igual en los dos idiomas (decisión del dueño, 2026-12-26). */
export const NOMBRE_DEL_CHAT = "iFloor Chat";
export const RUTA_DEL_CHAT = "/home/chat";
export const RUTA_DE_AJUSTES = "/home/chat/ajustes";
export const RUTA_DE_ADMINISTRADOR = "/home/chat/administrador";

/** La dirección de una conversación (y, si se da, de un mensaje dentro). Es lo que abre un aviso al tocarlo. */
export function urlDeConversacion(conversacionId: string, mensajeId?: string | null): string {
  const q = new URLSearchParams({ c: conversacionId });
  if (mensajeId) q.set("m", mensajeId);
  return RUTA_DEL_CHAT + "?" + q.toString();
}

// ---------------------------------------------------------------------------------------------------------------------
// Lo que hay en la base (441). Los nombres de campo son los de las columnas.
// ---------------------------------------------------------------------------------------------------------------------
export type TipoDeConversacion = "canal" | "directo" | "grupo";
export type NivelDeAvisos = "todo" | "menciones" | "nada";
/** «predeterminado»: lo que diga mi valor general (MisAvisos). */
export type AvisosDeConversacion = "predeterminado" | NivelDeAvisos;
/** chat_mis_avisos() (450): mi valor general para los canales y para los hilos, y las conversaciones con su propio valor de hilos. */
export interface MisAvisos { canales: NivelDeAvisos; hilos: boolean; hilos_en: Readonly<Record<string, boolean>> }
/** Lo que cambio de una conversación mía. «avisos_hilos» (450): null vuelve al valor general. */
/** «destacado»: favorita. «seccion»: el nombre de mi sección para esa conversación (hasta 60 letras); null o vacío la saca de su sección. */
export type MisPreferencias = Partial<Pick<FilaDeResumen, "avisos" | "silenciado" | "destacado" | "seccion" | "oculto">> & { avisos_hilos?: boolean | null };

export interface Conversacion {
  id: string;
  tipo: TipoDeConversacion;
  privado: boolean;
  /** Solo los canales tienen nombre (minúsculas, sin espacios). Un directo se nombra con sus personas. */
  nombre: string | null;
  tema: string | null;
  descripcion: string | null;
  es_general: boolean;
  /** Canal de anuncios: solo un admin escribe. */
  solo_admin_publica: boolean;
  creado_en: string;
  archivado_en: string | null;
}

/** De otra persona solo se sabe que es miembro. Lo personal (leído, silencio…) viene SOLO en el resumen propio. */
export interface Miembro { conversacion_id: string; user_id: string; rol: "miembro" | "gestor"; unido_en: string }

export interface Mensaje {
  id: string;
  /** Orden único en todo el chat y puntero de «leído hasta». Llega como número (cabe de sobra). */
  seq: number;
  conversacion_id: string;
  autor_id: string | null;
  /** El nombre tal como era al escribir: se pinta este si la persona ya no está. */
  autor_nombre: string;
  cuerpo: string;
  /** Respuesta en hilo: el id del mensaje que lo abre (un solo nivel). null = línea principal. */
  hilo_de: string | null;
  tambien_al_canal: boolean;
  menciones: string[];
  mencion_masiva: "canal" | "aqui" | "todos" | null;
  tipo: "normal" | "sistema" | "bot";
  /** Datos sueltos. De órdenes y rutas compartidas lleva solo el tipo y los ids (registros.ts), nunca sus datos. */
  meta: Record<string, unknown>;
  creado_en: string;
  editado_en: string | null;
  /**
   * Un mensaje borrado DEJA DE LEERSE: la política de la base no lo devuelve, así que aquí siempre llega null.
   * Al recibir la señal «cambio», la pantalla pide mensaje(id); si contesta null, el mensaje se quita de la lista.
   * (El texto borrado solo lo ve la vista de administrador, por MensajeParaAdmin.)
   */
  borrado_en: string | null;
}
export const COLUMNAS_DE_MENSAJE =
  "id, seq, conversacion_id, autor_id, autor_nombre, cuerpo, hilo_de, tambien_al_canal, menciones, mencion_masiva, tipo, meta, creado_en, editado_en, borrado_en";
export const COLUMNAS_DE_CONVERSACION = "id, tipo, privado, nombre, tema, descripcion, es_general, solo_admin_publica, creado_en, archivado_en";
/** OJO: de chat_miembros el navegador solo tiene permiso sobre ESTAS columnas; pedir otra (o «*») falla entero. */
export const COLUMNAS_DE_MIEMBRO = "conversacion_id, user_id, rol, unido_en";

/** Una fila de chat_resumen(): una conversación MÍA con lo mío. Es lo que pinta la barra lateral. */
export interface FilaDeResumen {
  conversacion_id: string;
  tipo: TipoDeConversacion;
  privado: boolean;
  nombre: string | null;
  tema: string | null;
  es_general: boolean;
  archivado: boolean;
  /** Directo y grupo: los ids de sus personas (yo incluido). Canal: null. */
  miembros: string[] | null;
  avisos: AvisosDeConversacion;
  silenciado: boolean;
  destacado: boolean;
  seccion: string | null;
  oculto: boolean;
  leido_hasta: number;
  ultimo_seq: number | null;
  ultimo_en: string | null;
  /** Mensajes de otros después de «leído hasta» (línea principal). */
  sin_leer: number;
  /** De esos, los que me mencionan. Es el número rojo. */
  menciones: number;
}

/** chat_mi_acceso(). Si la función no existe (441 sin aplicar) o falla, es ACCESO_CERRADO y no se pinta nada nuevo. */
export interface Acceso {
  /** Puedo usar el chat nuevo: encendido para todos, o estoy en la lista del ensayo; cuenta activa; sesión propia. */
  puedo: boolean;
  /** Desde la 448 no hace falta aceptar nada: la base contesta que sí a toda sesión propia y ninguna pantalla lo mira. */
  aviso_aceptado: boolean;
  /** Encendido para todos. Mientras sea false, la burbuja sigue con el chat de siempre. */
  para_todos: boolean;
  /** Admin de verdad, en su propia sesión: ve los ajustes AUNQUE «puedo» sea false (así arranca el ensayo). */
  soy_admin: boolean;
  /** La vista de administrador está encendida y es para mí. */
  vista_admin: boolean;
}
export const ACCESO_CERRADO: Acceso = { puedo: false, aviso_aceptado: false, para_todos: false, soy_admin: false, vista_admin: false };

/** Los ajustes (una fila). Solo los lee y cambia un admin de verdad. */
export interface Ajustes {
  activo: boolean;
  piloto: string[];
  vista_admin: boolean;
  mencion_masiva_roles: string[];
  borrados_dias: number;
  actualizado_en: string;
}
export type CambioDeAjustes = Partial<Pick<Ajustes, "activo" | "piloto" | "vista_admin" | "mencion_masiva_roles" | "borrados_dias">>;

/** Lo que se sabe de una persona para pintarla (sale de perfiles_publicos; nunca correo ni permisos). */
export interface Persona { id: string; full_name: string; store: string | null; role: string | null; title: string | null; avatar_url: string | null; left_at: string | null }

/** Vista de administrador: una conversación cualquiera, y sus mensajes (también los borrados y lo antiguo). */
export interface ConversacionParaAdmin {
  conversacion_id: string; tipo: TipoDeConversacion; privado: boolean; nombre: string | null;
  miembros: string[]; mensajes: number; ultimo_en: string | null; soy_miembro: boolean;
}
export interface MensajeParaAdmin {
  id: string; seq: number; autor_id: string | null; autor_nombre: string; cuerpo: string; hilo_de: string | null;
  creado_en: string; editado_en: string | null; borrado_en: string | null; versiones: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// La señal en vivo. Un tema PRIVADO por persona; lleva ids y nada más: el texto se lee después, con RLS.
// ---------------------------------------------------------------------------------------------------------------------
export const temaDe = (userId: string): string => "chat:u:" + userId;
export const EVENTO_DE_SENAL = "chat";
export type Senal =
  /** Mensaje nuevo en c. s = su seq, a = quién lo escribió, x = 1 si ME menciona. */
  /** Parte 2: h = el mensaje que abre el hilo, si es una respuesta; k = 1 si además va «también al canal». */
  | { t: "mensaje"; c: string; m: string; s: number; a: string | null; x?: 1; h?: string; k?: 1 }
  /** Un mensaje cambió (editado o borrado): se vuelve a leer ese mensaje. r = 1: lo que cambió son sus reacciones. */
  | { t: "cambio"; c: string; m: string; r?: 1 }
  /** Algo de la conversación cambió (nombre, miembros, me agregaron, me quitaron): se vuelve a pedir el resumen. */
  | { t: "conversacion"; c: string }
  /** Fase 3 · 1B (451). Se fijó o se soltó un mensaje en c: se vuelve a pedir su lista. Al BORRAR o EDITAR uno fijado llega «cambio», no esta. */
  | { t: "fijados"; c: string };

// ---------------------------------------------------------------------------------------------------------------------
// Las rutas del servidor. Todas POST, JSON, con la sesión de la persona. Responden { error, codigo } con 4xx si la base dice no.
// ---------------------------------------------------------------------------------------------------------------------
export const API_ENVIAR = "/api/chat/enviar";
export const API_MENSAJE = "/api/chat/mensaje";
export const API_CONVERSACION = "/api/chat/conversacion";

export interface Envio {
  conversacion_id: string;
  cuerpo: string;
  /** Lo genera el navegador (uuid): reintentar el mismo envío NO lo duplica. */
  id: string;
  menciones?: string[];
  /** Parte 2. Respuesta en hilo: el id del mensaje que lo abre. */
  hilo_de?: string | null;
  /** Parte 2. Solo con hilo_de: la respuesta sale también en la línea principal. */
  tambien_al_canal?: boolean;
  /** Parte 2. Archivos YA subidos por mí a la carpeta de esta conversación. Con archivos, el texto puede ir vacío. */
  adjuntos?: AdjuntoPorEnviar[];
  /** Órdenes y rutas compartidas. Si no hay texto, el navegador pone en «cuerpo» la frase de `fraseDe` (registros.ts). */
  registros?: Registro[];
  /** Fase 3. El mensaje nace con formato (meta.f): su texto se pinta con las marcas de formato.ts. Sin esto, tal cual. */
  formato?: boolean;
  /** Fase 3. Es copia de ese mensaje (meta.reenviado). Solo el id: de quién era lo lee después quien mira, si puede. */
  reenviado_de?: string;
}
export interface Enviado { id: string; seq: number; creado_en: string }
export type AccionDeMensaje =
  | { accion: "editar"; id: string; cuerpo: string; menciones?: string[] }
  | { accion: "borrar"; id: string }
  /** Parte 2. Pone mi reacción; si ya estaba, la quita. */
  | { accion: "reaccionar"; id: string; emoji: string }
  /** Fase 3 · 1B (451). Fija el mensaje en su conversación, o lo suelta. Repetirlo no falla. */
  | { accion: "fijar"; id: string; fijar: boolean };
export type CambiosDeCanal = { nombre?: string; tema?: string | null; descripcion?: string | null; privado?: boolean; solo_admin_publica?: boolean; archivado?: boolean };
export type AccionDeConversacion =
  | { accion: "abrir_directo"; otros: string[] }
  | { accion: "crear_canal"; nombre: string; privado: boolean; descripcion?: string | null; miembros?: string[] }
  | { accion: "editar_canal"; conversacion_id: string; cambios: CambiosDeCanal }
  | { accion: "miembros"; conversacion_id: string; agregar?: string[]; quitar?: string[] }
  | { accion: "unirse"; conversacion_id: string }
  | { accion: "salir"; conversacion_id: string };

/** Límites que comparten pantalla, servidor y base (la base tiene los suyos y manda). */
export const LARGO_MAXIMO_DE_MENSAJE = 10000;
export const MAXIMO_EN_UN_GRUPO = 9;
export const NOMBRE_DE_CANAL = /^[a-z0-9áéíóúüñ][a-z0-9áéíóúüñ_-]{0,79}$/;
export const MENSAJES_POR_PAGINA = 50;

// ---------------------------------------------------------------------------------------------------------------------
// PARTE 2 (migración 443): hilos, reacciones, archivos, búsqueda. Silenciar y el nivel de avisos ya venían en la 441.
// Nada de esto se enseña si la 443 no está aplicada: «capacidades()» lo dice, y solo se pregunta DENTRO de /home/chat
// (nunca desde la burbuja). La web tiene que funcionar igual antes y después de aplicarla.
// ---------------------------------------------------------------------------------------------------------------------
/** chat_parte_2() y, desde «fijar», chat_parte_3() (451). Lo de una función que no existe o falla va en false; si faltan las dos, SIN_PARTE_2. */
export interface Capacidades {
  hilos: boolean; reacciones: boolean; archivos: boolean; buscar: boolean;
  fijar: boolean; guardar: boolean; filtros: boolean; actividad: boolean; archivosDeConversacion: boolean;
}
export const SIN_PARTE_2: Capacidades = {
  hilos: false, reacciones: false, archivos: false, buscar: false,
  fijar: false, guardar: false, filtros: false, actividad: false, archivosDeConversacion: false,
};

/** chat_hilos_de(): lo que la línea principal sabe de un hilo SIN leer sus respuestas. Nunca lleva texto. */
export interface ResumenDeHilo {
  raiz_id: string;
  conversacion_id: string;
  raiz_seq: number;
  raiz_creado_en: string;
  /** El mensaje que abre el hilo se borró: sus respuestas siguen, y en su sitio va «mensaje borrado». */
  raiz_borrada: boolean;
  /** Respuestas sin borrar. */
  respuestas: number;
  ultimo_seq: number | null;
  ultima_en: string | null;
  /** Hasta tres personas distintas que respondieron, la más reciente primero. */
  autores: string[];
}
/** chat_mis_hilos(): los hilos que sigo (lo abrí, respondí, me mencionaron o lo seguí a mano), con lo mío. */
export interface MiHilo extends ResumenDeHilo {
  sigo: boolean;
  /** Mi puntero de leído DENTRO del hilo (seq). */
  leido_hasta: number;
  /** Respuestas de otros después de mi puntero. */
  nuevas: number;
}
export interface Reaccion { mensaje_id: string; conversacion_id: string; user_id: string; emoji: string; creado_en: string }
export const COLUMNAS_DE_REACCION = "mensaje_id, conversacion_id, user_id, emoji, creado_en";
/** Un archivo de un mensaje. «ruta» es su sitio en el almacén privado: <conversacion_id>/<uuid>.<ext>. No es un enlace. */
export interface Adjunto {
  id: string; mensaje_id: string; conversacion_id: string; subido_por: string | null;
  ruta: string; nombre: string; tipo: string; tamano: number; ancho: number | null; alto: number | null; creado_en: string;
  /** Su sitio dentro del mensaje (0, 1, 2…): el orden en que se eligieron. */
  orden: number;
}
export const COLUMNAS_DE_ADJUNTO = "id, mensaje_id, conversacion_id, subido_por, ruta, nombre, tipo, tamano, ancho, alto, creado_en, orden";
/** Lo que el navegador dice de un archivo que acaba de subir. El tipo y el tamaño de verdad los lee la base del almacén. */
export interface AdjuntoPorEnviar { ruta: string; nombre: string; tipo: string; tamano: number; ancho?: number | null; alto?: number | null }
export interface AdjuntoParaAdmin extends Adjunto { borrado_en: string | null }
/** chat_buscar(): solo devuelve lo que esa persona puede leer con un select normal. */
export interface ResultadoDeBusqueda {
  mensaje_id: string; conversacion_id: string; seq: number; autor_id: string | null; autor_nombre: string;
  cuerpo: string; creado_en: string; hilo_de: string | null;
}

/** El almacén privado de los archivos del chat. El navegador no lo lee: el servidor da un pase de segundos en cada lectura. */
export const ALMACEN_DEL_CHAT = "chat-files";
export const ARCHIVOS_POR_MENSAJE = 10;
/** 25 MB por archivo (la base y el almacén tienen el mismo tope y mandan). */
export const TAMANO_MAXIMO_DE_ARCHIVO = 25 * 1024 * 1024;
/** Lo que se GUARDA. Nada que el navegador pueda ejecutar: ni HTML ni SVG. La base y el almacén repiten la lista. */
export const TIPOS_DE_ARCHIVO: readonly string[] = [
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "application/pdf", "text/plain", "text/csv",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "video/mp4", "video/quicktime",
];
/**
 * Fotos que se pueden ELEGIR pero nunca se guardan así: el navegador las convierte a JPEG antes de subir (y con eso salen
 * sin metadatos). Si no sabe abrirlas (HEIC en una computadora o en Android), no se suben y la pantalla lo dice.
 */
export const FOTOS_QUE_SE_CONVIERTEN: readonly string[] = ["image/heic", "image/heif"];
/** Los que se pintan dentro del mensaje (desde un blob, nunca desde una dirección). El resto se descarga. */
export const TIPOS_QUE_SE_VEN: readonly string[] = ["image/jpeg", "image/png", "image/webp", "image/gif"];
/** Las reacciones de un toque. */
export const REACCIONES_RAPIDAS: readonly string[] = ["👍", "✅", "👀", "❤️", "😂", "🙏"];
export const REACCIONES_DISTINTAS_POR_MENSAJE = 20;
export const LARGO_MAXIMO_DE_REACCION = 32;
export const RESULTADOS_POR_PAGINA = 30;

/** Lo que la parte 2 añade a la fuente de datos. Las dos fuentes (la de verdad y la de memoria) lo cumplen entero. */
export interface FuenteDeLaParte2 {
  /** Qué hay de la parte 2 en esta base. Nunca lanza. Se llama UNA vez por carga de /home/chat. */
  capacidades(): Promise<Capacidades>;

  /** El mensaje que abre el hilo (null si se borró o no lo puedo leer) y sus respuestas, de la más vieja a la más nueva. */
  hilo(raizId: string): Promise<{ raiz: Mensaje | null; respuestas: Mensaje[] }>;
  /** Los hilos de un tramo de la línea principal (por seq de su raíz, los dos extremos incluidos). */
  hilosDe(conversacionId: string, desdeSeq: number, hastaSeq: number): Promise<ResumenDeHilo[]>;
  /** La vista «Hilos»: los que sigo, primero los que tienen respuestas nuevas. */
  misHilos(): Promise<MiHilo[]>;
  /** Solo avanza. */
  marcarHiloLeido(raizId: string, hastaSeq: number): Promise<void>;
  seguirHilo(raizId: string, sigo: boolean): Promise<void>;

  reacciones(mensajeIds: string[]): Promise<Reaccion[]>;
  /** Pone mi reacción; si ya estaba, la quita. */
  reaccionar(mensajeId: string, emoji: string): Promise<void>;

  adjuntos(mensajeIds: string[]): Promise<Adjunto[]>;
  /**
   * Sube UN archivo a esa conversación. El navegador no tiene permisos sobre el almacén: el servidor pide a la base la ruta
   * (permiso, tipo y tamaño), da un pase de un solo uso para subir ESE objeto, y después REVISA los bytes (que el tipo sea
   * el que dice y que una foto no lleve metadatos). Solo lo revisado se puede poner en un mensaje. Lanza «no-valido» si el
   * tipo, el tamaño o la revisión no pasan. Lo que devuelve (tipo y tamaño) es lo que comprobó el servidor.
   */
  subirArchivo(conversacionId: string, archivo: Blob, datos: { nombre: string; tipo: string; ancho?: number | null; alto?: number | null }): Promise<AdjuntoPorEnviar>;
  /**
   * Los bytes. En CADA lectura el servidor pregunta a la base, con mi sesión, si puedo leer ahora ese archivo, y solo
   * entonces da un pase que dura segundos. El navegador no puede leer el almacén ni fabricar pases por su cuenta.
   */
  descargarArchivo(ruta: string): Promise<Blob>;

  /** Texto en los mensajes que puedo leer; del más nuevo al más viejo. «antes»: seq para paginar. */
  buscar(texto: string, opciones?: { conversacion_id?: string; antes?: number; limite?: number }): Promise<ResultadoDeBusqueda[]>;
  /** Para saltar a un resultado: ese mensaje de la línea principal con «cada» mensajes antes y después, en orden. */
  mensajesAlrededor(conversacionId: string, seq: number, cada?: number): Promise<Mensaje[]>;
}
/** Vista de administrador, parte 2. Cada archivo que se abre deja rastro ANTES de salir un byte. */
export interface AdminDeLaParte2 {
  adjuntos(conversacionId: string): Promise<AdjuntoParaAdmin[]>;
  descargarArchivo(adjuntoId: string): Promise<Blob>;
}

// ---------------------------------------------------------------------------------------------------------------------
// FASE 3 · 1B (migración 451): fijar, guardar para después, buscar con filtros, actividad y los archivos de una conversación.
// Nada de esto se enseña si la 451 no está: lo dice «capacidades()». El plan de permisos: docs/PLAN-451-chat-encontrar.md.
// ---------------------------------------------------------------------------------------------------------------------
/** Topes que la base también pone (y manda). Al llegar, «no-valido». El de guardados cuenta solo lo que sigo pudiendo leer. */
export const FIJADOS_POR_CONVERSACION = 50;
export const GUARDADOS_POR_PERSONA = 500;

/** Un mensaje fijado. «mensaje» se lee aparte, con mis permisos: null si se borró en ese instante (la pantalla se lo salta). */
export interface Fijado { mensaje_id: string; conversacion_id: string; fijado_por: string | null; fijado_en: string; mensaje: Mensaje | null }
export const COLUMNAS_DE_FIJADO = "mensaje_id, conversacion_id, fijado_por, fijado_en";
/** Algo que guardé para después. Solo lo veo yo. «hecho_en» null: por hacer. */
export interface Guardado { mensaje_id: string; conversacion_id: string; guardado_en: string; hecho_en: string | null; mensaje: Mensaje | null }
export const COLUMNAS_DE_GUARDADO = "mensaje_id, conversacion_id, guardado_en, hecho_en";

/** chat_buscar_con_filtros(). Todos se cumplen a la vez. Sin texto hace falta al menos uno (conversación, autor o una fecha). */
export interface FiltrosDeBusqueda {
  /** Vacío: solo los filtros. Escrito pero sin nada que buscar (una letra, signos): no da nada, aunque haya filtros. */
  texto?: string;
  conversacion_id?: string;
  autor_id?: string;
  /** Desde esa hora, incluida. */
  desde?: string;
  /** Hasta esa hora, SIN incluirla: para «hasta el día 5 inclusive» va el principio del día 6. Con zona (toISOString). */
  hasta?: string;
  /** seq del último que tengo, para la página siguiente. */
  antes?: number;
  limite?: number;
}
/** Con «meta», para saber si el texto lleva formato, registros o es reenviado. */
export interface ResultadoConFiltros extends ResultadoDeBusqueda { meta: Record<string, unknown>; tipo: Mensaje["tipo"] }

/**
 * chat_actividad(): algo que me toca. mencion: me nombran, o avisan a todo un canal mío. respuesta: en un hilo que sigo (si además
 * me nombra, sale solo como mención). reaccion: a un mensaje mío. Nunca lo mío, ni de bots, ni avisos del sistema.
 */
export type ClaseDeActividad = "mencion" | "respuesta" | "reaccion";
export interface Actividad {
  clase: ClaseDeActividad;
  mensaje_id: string;
  conversacion_id: string;
  /** El del MENSAJE. En una reacción no dice cuándo reaccionaron: el orden y las páginas van por «creado_en». */
  seq: number;
  /** Quién escribió o reaccionó. null: su cuenta se borró. */
  de: string | null;
  emoji: string | null;
  /** Cuándo pasó: el del mensaje o, en una reacción, el de la reacción. */
  creado_en: string;
  mensaje: Mensaje | null;
}

/** Dónde se quedó una lista de archivos: vale el último Adjunto tal cual. La fecha sola no basta: los de un mensaje comparten hora. */
export type TrasElArchivo = Pick<Adjunto, "creado_en" | "mensaje_id" | "orden">;

/** Lo que la 1B añade a la fuente. Las fechas para paginar se devuelven TAL CUAL llegaron: pasarlas por Date les quita precisión. */
export interface FuenteDeLaParte3 {
  /** Los de una conversación, lo último que se fijó primero. Todos (como mucho FIJADOS_POR_CONVERSACION). */
  fijados(conversacionId: string): Promise<Fijado[]>;
  /** Puede quien puede escribir en la línea principal: miembro, sin archivar, y en un canal de anuncios solo el admin. */
  fijar(mensajeId: string, si: boolean): Promise<void>;

  /** Los míos, lo último guardado primero. «hecho»: solo los hechos o solo los pendientes. «antes»: guardado_en del último. */
  guardados(opciones?: { hecho?: boolean; antes?: string; limite?: number }): Promise<Guardado[]>;
  /** Guardar pide poder leerlo ahora. Quitar nunca falla, aunque ya no exista o ya no lo pueda leer. */
  guardar(mensajeId: string, si: boolean): Promise<void>;
  guardadoHecho(mensajeId: string, hecho: boolean): Promise<void>;

  /** Del más nuevo al más viejo; hasta 100 por página. */
  buscarConFiltros(filtros: FiltrosDeBusqueda): Promise<ResultadoConFiltros[]>;
  /** De lo más nuevo a lo más viejo. «antes»: creado_en del último. Una página puede traer alguno más que «limite» (los de la misma hora). */
  actividad(opciones?: { antes?: string; limite?: number }): Promise<Actividad[]>;
  /** Los archivos de una conversación, los más nuevos primero (dentro de un mensaje, en su orden). */
  archivosDe(conversacionId: string, opciones?: { tras?: TrasElArchivo; limite?: number }): Promise<Adjunto[]>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Los errores, con un código que la pantalla sabe decir en los dos idiomas.
// ---------------------------------------------------------------------------------------------------------------------
export type CodigoDeError =
  | "sin-permiso"      // la base dijo que no (42501): no eres miembro, no eres admin, canal de anuncios…
  | "falta-aviso"      // solo una base sin la 448: todavía pide el aviso que ya no existe. Se puede reintentar
  | "no-disponible"    // el chat no está encendido para esta cuenta, o la 441 no está
  | "no-valido"        // texto vacío o demasiado largo, nombre de canal no válido, grupo de más de nueve…
  | "ya-existe"        // un canal con ese nombre
  | "muy-seguido"      // tope de envíos
  | "sin-conexion";    // la red o el servidor no contestaron: se puede reintentar
export class ErrorDeChat extends Error {
  readonly codigo: CodigoDeError;
  /** Al subir un archivo: por qué no pasó (MotivoDeRechazo o MotivoDeRevision, en archivos.ts), si se sabe. */
  readonly motivo?: string;
  constructor(codigo: CodigoDeError, mensaje?: string, motivo?: string) {
    super(mensaje ?? codigo); this.name = "ErrorDeChat"; this.codigo = codigo; this.motivo = motivo;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// LA FUENTE DE DATOS. Las pantallas solo hablan con esto. Hay dos: la de verdad (Supabase + rutas) y la de memoria
// (el demo NEXT_PUBLIC_LOCAL_MODE y las pruebas). Cambiar de una a otra no toca ningún componente.
// Todo lo que falla lanza ErrorDeChat, salvo «acceso()», que NUNCA lanza.
// ---------------------------------------------------------------------------------------------------------------------
export interface FuenteDelChat extends FuenteDeLaParte2, FuenteDeLaPantalla, FuenteDeLaParte3 {
  /** Quién soy para el chat. Nunca lanza: ante cualquier fallo, ACCESO_CERRADO. Se llama UNA vez por carga. */
  acceso(): Promise<Acceso & { yo: string | null }>;

  /** Mis conversaciones con mis contadores. Se pide al entrar, al reconectar y al volver a la ventana; no en bucle. */
  resumen(): Promise<FilaDeResumen[]>;
  /** Las personas activas (para nombres, directos y menciones). Se pide una vez y se guarda. */
  personas(): Promise<Persona[]>;
  /** Canales públicos que puedo ver (para «Explorar canales»): los míos y los que aún no. */
  canalesPublicos(): Promise<Conversacion[]>;
  conversacion(id: string): Promise<Conversacion | null>;
  miembros(conversacionId: string): Promise<Miembro[]>;

  /** La línea principal, del más viejo al más nuevo. «antes»: seq desde el que se pide hacia atrás (paginar). */
  mensajes(conversacionId: string, opciones?: { antes?: number; limite?: number }): Promise<Mensaje[]>;
  /** Lo que llegó después de ese seq (ponerse al día sin volver a pedir todo). */
  mensajesDesde(conversacionId: string, desdeSeq: number): Promise<Mensaje[]>;
  mensaje(id: string): Promise<Mensaje | null>;

  enviar(envio: Envio): Promise<Enviado>;
  editar(id: string, cuerpo: string, menciones?: string[]): Promise<void>;
  borrar(id: string): Promise<void>;

  /** Solo avanza. La pantalla lo llama con calma (como mucho una vez cada pocos segundos por conversación). */
  marcarLeido(conversacionId: string, hastaSeq: number): Promise<void>;
  /** «Marcar como no leído desde aquí». */
  marcarNoLeido(conversacionId: string, desdeSeq: number): Promise<void>;
  preferencias(conversacionId: string, cambios: MisPreferencias): Promise<void>;
  /** Mis valores generales de avisos. null: la base aún no los tiene (sin la 450). Se pide al entrar y al reconectar. */
  misAvisos(): Promise<MisAvisos | null>;
  cambiarMisAvisos(cambios: Partial<Pick<MisAvisos, "canales" | "hilos">>): Promise<void>;

  /** Devuelve el id de la conversación (la que ya existía, si existía). */
  abrirDirecto(otros: string[]): Promise<string>;
  crearCanal(datos: { nombre: string; privado: boolean; descripcion?: string | null; miembros?: string[] }): Promise<string>;
  editarCanal(conversacionId: string, cambios: CambiosDeCanal): Promise<void>;
  cambiarMiembros(conversacionId: string, agregar: string[], quitar: string[]): Promise<void>;
  unirse(conversacionId: string): Promise<void>;
  salir(conversacionId: string): Promise<void>;

  /**
   * La señal en vivo. Devuelve cómo dejar de escuchar. «alEstado» avisa de «conectado» (también al REconectar: ahí la
   * pantalla pide el resumen y se pone al día) y «sin-conexion». Si el tema no abre, el chat sigue funcionando sin vivo.
   */
  escuchar(alLlegar: (senal: Senal) => void, alEstado?: (estado: "conectado" | "sin-conexion") => void): () => void;

  /** Solo para un admin de verdad; la base lo comprueba en cada llamada. */
  admin: {
    ajustes(): Promise<Ajustes | null>;
    cambiarAjustes(cambios: CambioDeAjustes): Promise<void>;
    /** ¿Está aplicada la migración que cierra el chat de siempre en sesiones ajenas? Sin ella no se enciende para todos. */
    listoParaTodos(): Promise<boolean>;
    conversaciones(): Promise<ConversacionParaAdmin[]>;
    mensajes(conversacionId: string, opciones?: { antes?: number; limite?: number }): Promise<MensajeParaAdmin[]>;
  } & AdminDeLaParte2;
}
