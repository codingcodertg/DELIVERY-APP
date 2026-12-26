/**
 * iFloor Chat · EL CONTRATO (parte 1). Tipos, nombres y rutas que comparten la base (migración 441), el servidor y las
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
export type AvisosDeConversacion = "predeterminado" | "todo" | "menciones" | "nada";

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
  /** Hilos: parte 2. En la parte 1 siempre null. */
  hilo_de: string | null;
  tambien_al_canal: boolean;
  menciones: string[];
  mencion_masiva: "canal" | "aqui" | "todos" | null;
  tipo: "normal" | "sistema" | "bot";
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
  | { t: "mensaje"; c: string; m: string; s: number; a: string | null; x?: 1 }
  /** Un mensaje cambió (editado o borrado): se vuelve a leer ese mensaje. */
  | { t: "cambio"; c: string; m: string }
  /** Algo de la conversación cambió (nombre, miembros, me agregaron, me quitaron): se vuelve a pedir el resumen. */
  | { t: "conversacion"; c: string };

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
}
export interface Enviado { id: string; seq: number; creado_en: string }
export type AccionDeMensaje =
  | { accion: "editar"; id: string; cuerpo: string; menciones?: string[] }
  | { accion: "borrar"; id: string };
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
// Los errores, con un código que la pantalla sabe decir en los dos idiomas.
// ---------------------------------------------------------------------------------------------------------------------
export type CodigoDeError =
  | "sin-permiso"      // la base dijo que no (42501): no eres miembro, no eres admin, canal de anuncios…
  | "falta-aviso"      // hay que aceptar el aviso de la empresa antes de escribir
  | "no-disponible"    // el chat no está encendido para esta cuenta, o la 441 no está
  | "no-valido"        // texto vacío o demasiado largo, nombre de canal no válido, grupo de más de nueve…
  | "ya-existe"        // un canal con ese nombre
  | "muy-seguido"      // tope de envíos
  | "sin-conexion";    // la red o el servidor no contestaron: se puede reintentar
export class ErrorDeChat extends Error {
  readonly codigo: CodigoDeError;
  constructor(codigo: CodigoDeError, mensaje?: string) { super(mensaje ?? codigo); this.name = "ErrorDeChat"; this.codigo = codigo; }
}

// ---------------------------------------------------------------------------------------------------------------------
// LA FUENTE DE DATOS. Las pantallas solo hablan con esto. Hay dos: la de verdad (Supabase + rutas) y la de memoria
// (el demo NEXT_PUBLIC_LOCAL_MODE y las pruebas). Cambiar de una a otra no toca ningún componente.
// Todo lo que falla lanza ErrorDeChat, salvo «acceso()», que NUNCA lanza.
// ---------------------------------------------------------------------------------------------------------------------
export interface FuenteDelChat {
  /** Quién soy para el chat. Nunca lanza: ante cualquier fallo, ACCESO_CERRADO. Se llama UNA vez por carga. */
  acceso(): Promise<Acceso & { yo: string | null }>;
  aceptarAviso(): Promise<void>;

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
  preferencias(conversacionId: string, cambios: Partial<Pick<FilaDeResumen, "avisos" | "silenciado" | "destacado" | "oculto">>): Promise<void>;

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
  };
}
