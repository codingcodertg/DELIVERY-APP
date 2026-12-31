import { extensionDe, nombreLimpio, porQueNoSeSube, tipoBase } from "./archivos";
import {
  ACCESO_CERRADO, ARCHIVOS_POR_MENSAJE, ErrorDeChat, FIJADOS_POR_CONVERSACION, GUARDADOS_POR_PERSONA, LARGO_MAXIMO_DE_MENSAJE, MAXIMO_EN_UN_GRUPO, MENSAJES_POR_PAGINA, NOMBRE_DE_CANAL,
  RESULTADOS_POR_PAGINA, SIN_PARTE_2,
  type Actividad, type Adjunto, type AdjuntoPorEnviar, type Ajustes, type CodigoDeError, type Conversacion, type FilaDeResumen, type Fijado, type FuenteDelChat, type Guardado, type Mensaje,
  type MiHilo, type Miembro, type Persona, type Reaccion, type ResumenDeHilo, type Senal, type TrasElArchivo,
} from "./contrato";
import { enLineaPrincipal, ordenaHilos, resumeHilo } from "./hilos";
import { CHOFER_CON_RUTA, MENSAJE_CON, ORDEN, OTRO_CHOFER, P, hoyDe, uuid } from "./muestra-de-registros";
import { shiftDateISO } from "@/lib/utils";
import { AVISOS_DE_FABRICA } from "./niveles";
import { leePedido, leeSenalDePantalla, type SenalDePantalla } from "./pantalla";
import { alternaReaccion, cabeLaReaccion, esEmoji } from "./reacciones";
import { metaDelEnvio } from "./meta";
import { fraseDe, metaDeRegistros, validaRegistros, type Registro } from "./registros";

/**
 * La fuente de MEMORIA: el demo del hub (NEXT_PUBLIC_LOCAL_MODE) y las pruebas. Sin base, sin red y sin sesión: personas
 * inventadas y las MISMAS reglas que las migraciones 441, 443 y 451 (cada una dice de qué función sale), para que la pantalla se
 * encuentre aquí los mismos «no» que en la de verdad. Al recargar, todo vuelve a la siembra.
 *
 * A producción no llega: solo la pide `fuenteDelChat()` (fuente.ts) y solo con la variable de compilación del demo.
 * Los parámetros de dirección ?como=admin|ventas|chofer|almacen|contabilidad ?acceso=cerrado ?cierre=falta ?parte2=falta (como si la 443
 * no estuviera aplicada), ?reportes=1 (con el canal de la 476), ?avisos=falta (lo mismo con la 450) y ?parte3=falta (con la 451) se leen aquí y en ningún otro sitio.
 */
export type Papel = "admin" | "ventas" | "chofer" | "almacen" | "contabilidad" | "gerente";
export interface OpcionesDeMemoria { como?: Papel; acceso?: "cerrado"; cierre?: "falta"; parte2?: "falta"; avisos?: "falta"; parte3?: "falta"; /** «1»: con los canales del hub y lo que publica iFloor (455). */ bots?: "1"; /** «1»: con el canal privado de los reportes de órdenes (476). */ reportes?: "1"; ahora?: () => number }

type FilaDeMiembro = Pick<FilaDeResumen, "avisos" | "silenciado" | "destacado" | "seccion" | "oculto" | "leido_hasta"> & { rol: Miembro["rol"]; unido_en: string; avisos_hilos?: boolean | null };
type FilaDeMensaje = Mensaje & { versiones: number };
type FilaDeConversacion = Conversacion & { clave: string | null; miembros: Map<string, FilaDeMiembro> };

const QUIEN: Record<Papel, string> = { admin: P(1), ventas: P(2), chofer: P(3), almacen: P(7), contabilidad: P(6), gerente: P(4) };
/** Quién soy en el demo: el papel que se pida o, si no, el de la dirección. Para que la fuente de registros mire como la misma persona. */
export const quienMiraElDemo = (como: Papel | undefined = opcionesDeLaDireccion().como): string => QUIEN[como ?? "admin"];

const persona = (n: number, full_name: string, store: string | null, role: string, title: string | null, left_at: string | null = null): Persona =>
  ({ id: P(n), full_name, store, role, title, avatar_url: null, left_at });
export const PERSONAS: readonly Persona[] = [
  persona(1, "Alma Demo", "Oficina", "admin", "Administración"),
  persona(2, "Ana Prueba", "Tienda Norte", "sales", "Ventas"),
  persona(3, "Bruno Ejemplo", "Almacén", "driver", "Chofer"),
  persona(4, "Carla Muestra", "Tienda Norte", "manager", "Gerencia"),
  persona(5, "Darío Ficticio", "Tienda Sur", "sales", "Ventas"),
  persona(6, "Elena Inventada", "Oficina", "accounting", "Oficina"),
  persona(7, "Fabián Modelo", "Almacén", "warehouse", "Bodega"),
  persona(8, "Gema Supuesta", "Tienda Sur", "manager", "Gerencia"),
  persona(9, "Hugo Simulado", "Almacén", "driver", "Chofer"),
  // Dos personas con el mismo nombre: en la lista de @ las distingue su tienda.
  persona(10, "Ana Prueba", "Tienda Sur", "sales", "Ventas"),
  persona(11, "Maximiliano Alejandro de los Ejemplos Larguísimos y Prueba", "Tienda Sur", "sales", "Ventas"),
  persona(12, "Otro Admin", "Oficina", "admin", "Administración"),
  persona(13, "Persona Antigua", "Tienda Norte", "sales", "Ventas", "2026-01-15T18:00:00Z"),
];

/** Los motores vivos, para que la página de piezas pueda hacer que «otra persona» escriba, y las pruebas miren el rastro. */
interface Motor {
  muestras: () => Pick<Adjunto, "ruta" | "tipo">[];
  escribe: (conversacionId?: string) => boolean;
  /** Otra persona responde en el hilo de la siembra, o reacciona al último mensaje de #ventas. */
  provoca: (que: "hilo" | "mencion" | "reaccion") => boolean;
  rastro: { adjunto_id: string; admin_id: string; en: string }[];
  reportes: MotorDeReportes;
}
/** Lo que la fuente de reportes del demo (reportes-memoria.ts) necesita del chat: lo que en la base hace la 476. */
export interface MotorDeReportes {
  yo: string;
  /** null: no soy miembro, o el demo no lo lleva. */
  canal: string | null;
  esMio: (mensajeId: string) => boolean;
  fotos: (mensajeId: string) => number;
  /** Un mensaje de iFloor en el canal; su id. */
  publica: (meta: Record<string, unknown>) => string;
  cambia: (mensajeId: string, meta: Record<string, unknown>) => void;
}
const motores = new WeakMap<FuenteDelChat, Motor>();
/** Otra persona de la siembra escribe ahora (y me menciona). false si la fuente no es la de memoria. */
export const escribeOtraPersona = (fuente: FuenteDelChat, conversacionId?: string): boolean => motores.get(fuente)?.escribe(conversacionId) ?? false;
/** Dónde están la foto y el PDF de la siembra, para enseñarlos en la página de piezas. */
export const archivosDeMuestra = (fuente: FuenteDelChat): readonly Pick<Adjunto, "ruta" | "tipo">[] => motores.get(fuente)?.muestras() ?? [];
export const provocaEnLaParte2 = (fuente: FuenteDelChat, que: "hilo" | "mencion" | "reaccion"): boolean => motores.get(fuente)?.provoca(que) ?? false;
export const motorDeReportes = (fuente: FuenteDelChat): MotorDeReportes | null => motores.get(fuente)?.reportes ?? null;
/** Lo que la vista de administrador dejó apuntado al abrir archivos ajenos. */
export const rastroDeArchivos = (fuente: FuenteDelChat): readonly Motor["rastro"][number][] => motores.get(fuente)?.rastro ?? [];

// ---- Dos archivos de mentira, hechos aquí: no se guarda ningún binario en el repo ----
const ANCHO_DE_LA_FOTO = 240, ALTO_DE_LA_FOTO = 160;
/** Un PNG de un piso de losetas: paleta de cuatro colores y los datos sin comprimir. */
function fotoDeMentira(): Blob {
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const de32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const trozo = (tipo: string, datos: number[]) => { const b = Uint8Array.from([...[...tipo].map((x) => x.charCodeAt(0)), ...datos]); return [...de32(datos.length), ...b, ...de32(crc(b))]; };
  const crudo: number[] = [];
  for (let y = 0; y < ALTO_DE_LA_FOTO; y++) {
    crudo.push(0);
    for (let x = 0; x < ANCHO_DE_LA_FOTO; x++) crudo.push(x % 40 < 2 || y % 40 < 2 ? 3 : (Math.floor(x / 40) * 7 + Math.floor(y / 40) * 3) % 3);
  }
  let a = 1, b = 0;
  for (const x of crudo) { a = (a + x) % 65521; b = (b + a) % 65521; }
  const n = crudo.length;   // cabe en un solo bloque (menos de 65536)
  const datos = [0x78, 0x01, 1, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255, ...crudo, ...de32(((b << 16) | a) >>> 0)];
  return new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10,
    ...trozo("IHDR", [...de32(ANCHO_DE_LA_FOTO), ...de32(ALTO_DE_LA_FOTO), 8, 3, 0, 0, 0]),
    ...trozo("PLTE", [214, 201, 180, 198, 184, 160, 226, 216, 199, 142, 132, 118]), ...trozo("IDAT", datos), ...trozo("IEND", [])])], { type: "image/png" });
}
/** Un PDF de una página con un renglón. Los lectores rehacen la tabla de posiciones, que aquí no va. */
const pdfDeMentira = (): Blob => new Blob([
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n",
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n",
  "4 0 obj<</Length 48>>stream\nBT /F1 14 Tf 40 100 Td (Lista de ejemplo) Tj ET   \nendstream endobj\n",
  "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"], { type: "application/pdf" });

const palabras = (s: string): string[] => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function opcionesDeLaDireccion(): OpcionesDeMemoria {
  if (typeof window === "undefined") return {};
  const q = new URLSearchParams(window.location.search);
  const como = q.get("como");
  const acceso = q.get("acceso");
  return {
    como: como && Object.hasOwn(QUIEN, como) ? (como as Papel) : "admin",
    acceso: acceso === "cerrado" ? acceso : undefined,
    cierre: q.get("cierre") === "falta" ? "falta" : undefined,
    parte2: q.get("parte2") === "falta" ? "falta" : undefined,
    avisos: q.get("avisos") === "falta" ? "falta" : undefined,
    bots: q.get("bots") === "1" ? "1" : undefined,
    reportes: q.get("reportes") === "1" ? "1" : undefined,
    parte3: q.get("parte3") === "falta" ? "falta" : undefined,
  };
}

const CLAVE_DE_REPORTES = "reportes";
const CANAL_DE_PANTALLA = "demo-chat-pantalla";
/** Los turnos de ESTA página: en el demo hacen de firma del servidor. */
const turnosDePantalla = new Map<string, { c: string; s: string; d: number }>();
const no = (codigo: CodigoDeError, mensaje?: string): never => { throw new ErrorDeChat(codigo, mensaje); };
const limpio = (s: string | null | undefined) => (s ?? "").trim() || null;
const cuerpoLimpio = (s: string) => s.replace(/\r\n/g, "\n").trim();

export function fuenteDeMemoria(opciones: OpcionesDeMemoria = opcionesDeLaDireccion()): FuenteDelChat {
  const ahora = opciones.ahora ?? Date.now;
  const iso = (ms = ahora()) => new Date(ms).toISOString();
  const inicio = ahora();
  const yo = QUIEN[opciones.como ?? "admin"];
  const gente = new Map(PERSONAS.map((p) => [p.id, p]));

  const ajustes: Ajustes = {
    activo: opciones.acceso !== "cerrado", piloto: [], vista_admin: opciones.acceso !== "cerrado",
    mencion_masiva_roles: ["admin", "manager"], borrados_dias: 90, actualizado_en: iso(),
  };
  const conversaciones = new Map<string, FilaDeConversacion>();
  const mensajes: FilaDeMensaje[] = [];
  const oyentes = new Set<(s: Senal) => void>();
  let seq = 0;
  let nuevos = 0;
  // Parte 2 (443)
  const hayParte2 = opciones.parte2 !== "falta";
  // La 450: mi valor general de avisos.
  const hay450 = opciones.avisos !== "falta";
  const misAvisos = { canales: AVISOS_DE_FABRICA.canales, hilos: AVISOS_DE_FABRICA.hilos };
  let reacciones: Reaccion[] = [];
  const adjuntos: Adjunto[] = [];
  /** El almacén: lo subido, cuelgue o no de un mensaje. */
  const almacen = new Map<string, { conversacion_id: string; subido_por: string; blob: Blob; tipo: string }>();
  const seguidos = new Map<string, Map<string, { sigue: boolean; leido_hasta: number }>>();
  const rastro: Motor["rastro"] = [];
  // La 451, que va encima de la 443: lo fijado, y lo que YO guardé (lo de otra persona no se ve ni aquí).
  const hay451 = hayParte2 && opciones.parte3 !== "falta";
  let fijados: Omit<Fijado, "mensaje">[] = [];
  let guardados: Omit<Guardado, "mensaje">[] = [];

  // ---- Quién puede qué (secciones 0, 3 y 6 de la 441) ----
  const esAdmin = (id: string) => gente.get(id)?.role === "admin" && !gente.get(id)?.left_at;
  const puedeUsar = (id: string) => { const p = gente.get(id); return !!p && !p.left_at && (ajustes.activo || ajustes.piloto.includes(id)); };   // chat_puede_usar
  const conRed = () => { if (typeof navigator !== "undefined" && navigator.onLine === false) no("sin-conexion"); };
  const exigeEscritor = () => { conRed(); if (!puedeUsar(yo)) no("no-disponible"); };
  const exigeAdmin = () => { exigeEscritor(); if (!esAdmin(yo)) no("sin-permiso"); };
  const exigeVistaAdmin = () => { conRed(); if (!esAdmin(yo) || !puedeUsar(yo) || !ajustes.vista_admin) no("sin-permiso"); };
  const soyMiembro = (id: string) => !!conversaciones.get(id)?.miembros.has(yo);
  const legible = (id: string) => { const c = conversaciones.get(id); return !!c && puedeUsar(yo) && ((c.tipo === "canal" && !c.privado) || c.miembros.has(yo)); };   // chat_legibles
  /** El canal que un admin va a cambiar. Uno privado en el que no está, solo con la vista de administrador encendida. */
  const canalQueGobierno = (id: string): FilaDeConversacion => {
    exigeAdmin();
    const c = conversaciones.get(id);
    if (!c || c.tipo !== "canal") return no("no-valido", "canal no encontrado");
    if (c.privado && !c.miembros.has(yo)) exigeVistaAdmin();
    return c;
  };

  const nuevoMiembro = (rol: Miembro["rol"] = "miembro"): FilaDeMiembro =>
    ({ rol, unido_en: iso(), leido_hasta: 0, avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false });
  const meteMiembros = (c: FilaDeConversacion, ids: readonly string[]) => {
    for (const id of ids) if (gente.has(id) && !gente.get(id)!.left_at && !c.miembros.has(id)) c.miembros.set(id, nuevoMiembro());
  };
  const deLaConversacion = (id: string) => mensajes.filter((m) => m.conversacion_id === id);
  const visibles = (id: string) => deLaConversacion(id).filter((m) => !m.borrado_en);   // la política no devuelve lo borrado
  const principal = (id: string) => visibles(id).filter(enLineaPrincipal);
  const mensajeLegible = (id: string) => mensajes.find((m) => m.id === id && !m.borrado_en && legible(m.conversacion_id));

  // ---- Hilos (443) ----
  /** Sin la 443, sus funciones no existen. */
  const exigeParte2 = () => { conRed(); if (!hayParte2) no("no-disponible"); };
  const exigeParte3 = () => { conRed(); if (!hay451) no("no-disponible"); };
  const respuestasDe = (raizId: string) => mensajes.filter((m) => m.hilo_de === raizId && !m.borrado_en);
  const resumenDelHilo = (raiz: Mensaje): ResumenDeHilo | null => resumeHilo(
    { raiz_id: raiz.id, conversacion_id: raiz.conversacion_id, raiz_seq: raiz.seq, raiz_creado_en: raiz.creado_en, raiz_borrada: !!raiz.borrado_en }, respuestasDe(raiz.id));
  const sigueElHilo = (raizId: string, quien: string, cambios: { sigue?: boolean; leido_hasta?: number }) => {
    const suyos = seguidos.get(raizId) ?? new Map<string, { sigue: boolean; leido_hasta: number }>();
    seguidos.set(raizId, suyos);
    const f = suyos.get(quien);
    suyos.set(quien, { sigue: cambios.sigue ?? f?.sigue ?? true, leido_hasta: Math.max(f?.leido_hasta ?? 0, cambios.leido_hasta ?? 0) });
  };
  /**
   * chat_hilo_se_sigue_solo: con una respuesta empiezan a seguir el hilo quien la escribe, quien lo abrió y los mencionados
   * (en la raíz o en ella), con lo anterior por leído. Quien dijo que no solo vuelve si responde: una mención no lo devuelve.
   */
  const alResponder = (m: Mensaje, alEditar = false) => {
    const raiz = mensajes.find((x) => x.id === m.hilo_de);
    if (!raiz) return;
    const fila = (x: string) => seguidos.get(raiz.id)?.get(x);
    if (!alEditar && m.autor_id && !fila(m.autor_id)?.sigue) sigueElHilo(raiz.id, m.autor_id, { sigue: true, leido_hasta: m.seq });
    for (const x of [raiz.autor_id, ...raiz.menciones, ...m.menciones]) if (x && x !== m.autor_id && !fila(x)) sigueElHilo(raiz.id, x, { leido_hasta: m.seq - 1 });
  };

  /** La señal llega después de responder, como en la de verdad, y solo si quien la oye es miembro. */
  const senala = (s: Senal, aunqueNoSeaMiembro = false) => {
    if (!puedeUsar(yo) || (!aunqueNoSeaMiembro && !soyMiembro(s.c))) return;
    void Promise.resolve().then(() => { for (const f of [...oyentes]) f(s); });
  };

  const copiaDeMensaje = ({ versiones: _v, ...m }: FilaDeMensaje): Mensaje => ({ ...m, menciones: [...m.menciones], meta: JSON.parse(JSON.stringify(m.meta)) });
  const copiaDeConversacion = ({ clave: _c, miembros: _m, ...c }: FilaDeConversacion): Conversacion => ({ ...c });

  function crea(c: Partial<Conversacion> & Pick<Conversacion, "tipo">, ids: readonly string[], clave: string | null = null): FilaDeConversacion {
    const f: FilaDeConversacion = {
      id: uuid(2, ++nuevos), privado: c.tipo !== "canal", nombre: null, tema: null, descripcion: null, es_general: false, solo_admin_publica: false,
      creado_en: iso(), archivado_en: null, ...c, clave, miembros: new Map(),
    };
    conversaciones.set(f.id, f);
    for (const x of ids) f.miembros.set(x, nuevoMiembro());
    return f;
  }
  function guarda(c: FilaDeConversacion, autor: string, cuerpo: string, a: { id?: string; cuando?: number; menciones?: readonly string[]; hilo_de?: string | null; tambien?: boolean; meta?: Record<string, unknown> } = {}): FilaDeMensaje {
    const m: FilaDeMensaje = {
      id: a.id ?? uuid(3, seq + 1), seq: ++seq, conversacion_id: c.id, autor_id: autor, autor_nombre: gente.get(autor)?.full_name ?? "?", cuerpo,
      hilo_de: a.hilo_de ?? null, tambien_al_canal: !!a.hilo_de && !!a.tambien, menciones: [...new Set(a.menciones ?? [])].filter((x) => x !== autor && c.miembros.has(x)), mencion_masiva: null,
      tipo: "normal", meta: a.meta ?? {}, creado_en: iso(a.cuando), editado_en: null, borrado_en: null, versiones: 0,
    };
    mensajes.push(m);
    if (m.hilo_de) alResponder(m);
    for (const f of c.miembros.values()) f.oculto = false;
    return m;
  }
  /** chat_adjuntar_interno: el tipo y el tamaño los dice el almacén, no el navegador. */
  function adjunta(m: FilaDeMensaje, lista: readonly AdjuntoPorEnviar[]) {
    for (const [orden, x] of lista.entries()) {
      const a = almacen.get(x.ruta)!;
      adjuntos.push({
        id: uuid(4, adjuntos.length + 1), mensaje_id: m.id, conversacion_id: m.conversacion_id, subido_por: a.subido_por, ruta: x.ruta, orden, nombre: nombreLimpio(x.nombre),
        tipo: a.tipo, tamano: a.blob.size, ancho: x.ancho ?? null, alto: x.alto ?? null, creado_en: m.creado_en,
      });
    }
  }
  /** ¿Se pueden colgar? Subidos por esa persona a ESTA conversación, sin colgar de otro mensaje, sin repetir y hasta diez. */
  const sePuedenAdjuntar = (c: string, quien: string, lista: readonly AdjuntoPorEnviar[]) =>
    lista.length <= ARCHIVOS_POR_MENSAJE && new Set(lista.map((x) => x.ruta)).size === lista.length && lista.every((x) => {
      const a = almacen.get(x.ruta);
      return a?.conversacion_id === c && a.subido_por === quien && !adjuntos.some((y) => y.ruta === x.ruta);
    });
  function guardaEnElAlmacen(c: string, quien: string, blob: Blob, d: { nombre: string; tipo: string; ancho?: number | null; alto?: number | null }): AdjuntoPorEnviar {
    const tipo = tipoBase(d.tipo);
    const ruta = `${c}/${uuid(5, almacen.size + 1)}.${extensionDe(tipo)}`;
    almacen.set(ruta, { conversacion_id: c, subido_por: quien, blob, tipo });
    return { ruta, nombre: nombreLimpio(d.nombre), tipo, tamano: blob.size, ancho: d.ancho ?? null, alto: d.alto ?? null };
  }
  const clavePara = (ids: readonly string[]) => [...ids].sort().join(":");

  // ---- La siembra ----
  function siembra() {
    const activas = PERSONAS.filter((p) => !p.left_at).map((p) => p.id);
    const min = (n: number) => inicio - n * 60000;
    const general = crea({ tipo: "canal", nombre: "general", es_general: true, tema: "Avisos y dudas de toda la empresa" }, activas);
    const ventas = crea({ tipo: "canal", nombre: "ventas", tema: "Cotizaciones, clientes y dudas del mostrador", descripcion: "Para el equipo de ventas de todas las tiendas." }, activas);
    const entregas = crea({ tipo: "canal", nombre: "entregas-hoy", tema: "Lo que sale y lo que se atora" }, [...new Set([P(1), P(2), P(3), P(4), P(7), P(9), yo])]);
    const gerencia = crea({ tipo: "canal", nombre: "gerencia", privado: true, tema: "Solo gerentes" }, [P(1), P(2), P(4), P(8)]);
    const anuncios = crea({ tipo: "canal", nombre: "anuncios", solo_admin_publica: true, tema: "Solo escriben los administradores" }, activas);
    crea({ tipo: "canal", nombre: "ideas", tema: "Ideas para mejorar", descripcion: "Todavía sin mensajes: escribe la primera." }, [P(4), P(5)]);
    const feria = crea({ tipo: "canal", nombre: "feria-del-verano", archivado_en: iso(min(90000)), tema: "Terminada" }, activas);
    if (opciones.reportes) crea({ tipo: "canal", nombre: "order-reports", privado: true, tema: "report DM101, name, what happened · reporte DM101, nombre, qué pasó" }, [P(1), P(4), P(12)], CLAVE_DE_REPORTES);
    const directo = (...ids: string[]) => crea({ tipo: ids.length === 2 ? "directo" : "grupo" }, ids, clavePara(ids));

    guarda(feria, yo, "Gracias a todos por ayudar.", { cuando: min(90010) });
    guarda(general, P(12), "Bienvenidos. Aquí van los avisos para todos.", { cuando: min(4000) });
    guarda(general, P(6), "Recuerden mandar sus facturas antes del viernes.", { cuando: min(1500) });

    const frases = ["¿Queda piso gris en existencia?", "Sí, quedan cajas en el almacén.", "El cliente pasa por la tarde.", "Ya mandé la cotización.", "Perfecto, gracias.",
      "¿Alguien puede cubrir el mostrador de una a dos?", "Yo puedo.", "Llegó el pedido de la mañana, completo."];
    for (let i = 0; i < 198; i++) {
      const autor = [P(2), P(4), P(5), P(8), P(1), P(3)][Math.floor(i / 2) % 6];
      guarda(ventas, autor, frases[(i * 3) % frases.length] + (i % 9 === 0 ? ` (${i + 1})` : ""), { cuando: min(5000 - Math.floor(i / 2) * 48) });
    }
    const lista = guarda(ventas, P(4), "La lista de precios nueva está en https://ejemplo.test/precios (es la de enero).", { cuando: min(210) });
    const editado = guarda(ventas, P(4), "Cambian tres líneas de piso; lo demás queda igual.", { cuando: min(210) });
    editado.editado_en = iso(min(205)); editado.versiones = 1;
    if (hayParte2) {
      const enHilo = (autor: string, cuerpo: string, hace: number, tambien = false) => guarda(ventas, autor, cuerpo, { cuando: min(hace), hilo_de: lista.id, tambien });
      enHilo(P(5), "¿El zoclo también cambia?", 200);
      enHilo(P(4), "No, el zoclo queda igual.", 198);
      enHilo(yo, "Gracias. Ya la imprimí para el mostrador.", 196);
      enHilo(P(8), "Ojo: la lista vieja deja de valer hoy.", 190, true);
      sigueElHilo(lista.id, yo, { leido_hasta: seq });
      adjunta(editado, [guardaEnElAlmacen(ventas.id, P(4), pdfDeMentira(), { nombre: "Lista de enero.pdf", tipo: "application/pdf" })]);
      reacciona(lista, "👍", P(5), P(8), P(6)); reacciona(lista, "✅", ...new Set([yo, P(7)])); reacciona(editado, "👀", P(6));
    }
    for (const f of ventas.miembros.values()) f.leido_hasta = seq;
    const muestra = guarda(ventas, P(5), "¿Quién tiene la muestra del porcelanato claro?", { cuando: min(40) });
    guarda(ventas, P(8), `@${gente.get(yo)!.full_name} avísale al cliente que el camión sale a las once, por favor.`, { cuando: min(32), menciones: [yo] });
    if (hayParte2) {
      adjunta(muestra, [guardaEnElAlmacen(ventas.id, P(5), fotoDeMentira(), { nombre: "muestra.png", tipo: "image/png", ancho: ANCHO_DE_LA_FOTO, alto: ALTO_DE_LA_FOTO })]);
      guarda(ventas, P(5), "¿Me guardas una copia de la lista?", { cuando: min(10), hilo_de: lista.id });
      // Un hilo cuyo primer mensaje se borró: las respuestas siguen.
      const borrado = guarda(general, P(4), "Mañana cerramos a las cinco.", { cuando: min(1400) });
      guarda(general, P(5), "¿Las dos tiendas?", { cuando: min(1390), hilo_de: borrado.id });
      guarda(general, yo, "Pregunto y aviso por aquí.", { cuando: min(1380), hilo_de: borrado.id });
      guarda(general, P(6), "Era solo el viernes; ya quedó.", { cuando: min(1370), hilo_de: borrado.id });
      borrado.borrado_en = iso(min(1360));
      sigueElHilo(borrado.id, yo, { leido_hasta: seq });
    }

    if (hay451) {   // sobre mensajes que ya hay: un fijado de otra persona y uno mío; un guardado por hacer y uno hecho
      const marca = (m: Mensaje) => ({ mensaje_id: m.id, conversacion_id: m.conversacion_id });
      fijados = [{ ...marca(lista), fijado_por: P(4), fijado_en: iso(min(209)) }, { ...marca(editado), fijado_por: yo, fijado_en: iso(min(100)) }];
      guardados = [{ ...marca(lista), guardado_en: iso(min(180)), hecho_en: iso(min(120)) }, { ...marca(muestra), guardado_en: iso(min(30)), hecho_en: null }];
    }

    guarda(gerencia, P(4), "¿Nos vemos a las cuatro para revisar el mes?", { cuando: min(300) });
    guarda(gerencia, P(8), "Sí, llevo los números.", { cuando: min(290) });
    guarda(anuncios, P(2), "Mañana hay capacitación a las nueve.", { cuando: min(20000) });   // de cuando el canal era abierto
    guarda(anuncios, P(12), "El lunes abrimos una hora más tarde.", { cuando: min(1400) });

    const otro = P(4);
    const viejo = directo(yo, P(13));   // ya no está en la empresa: se lee, no se le escribe
    guarda(viejo, P(13), "Gracias por todo.", { cuando: min(400000) });
    const grupo = directo(...new Set([yo, P(5), P(6), P(7)]));
    guarda(grupo, P(6), "¿Quién lleva la caja de recibos?", { cuando: min(900) });
    guarda(grupo, P(7), "Yo la llevo mañana.", { cuando: min(890) });
    const largo = directo(yo, P(11));
    guarda(largo, yo, "Buen día. Ya quedó tu acceso.", { cuando: min(700) });
    const uno = directo(yo, otro);
    guarda(uno, otro, "Hola, ¿me ayudas con una cotización?", { cuando: min(130) });
    const claro = guarda(uno, yo, "Claro, mándame las medidas.", { cuando: min(128) });
    if (hayParte2) reacciona(claro, "🙏", otro);
    // Órdenes y rutas compartidas (muestra-de-registros.ts), ya leídas.
    const comparte = (id: string, autor: string, hace: number, registros: Registro[], cuerpo = fraseDe(registros, "es")) =>
      guarda(entregas, autor, cuerpo, { id, cuando: min(hace), meta: metaDeRegistros(registros) });
    comparte(MENSAJE_CON.orden, P(4), 180, [{ t: "orden", id: ORDEN.entregada }], "¿Ya quedó esta?");
    comparte(MENSAJE_CON.ruta, P(7), 170, [{ t: "ruta", chofer: CHOFER_CON_RUTA, dia: hoyDe(inicio) }]);
    comparte(MENSAJE_CON.dos, P(4), 160, [{ t: "orden", id: ORDEN.pendiente }, { t: "orden", id: ORDEN.ajena }], "Estas dos van en el mismo camión.");
    comparte(MENSAJE_CON.anulada, P(4), 150, [{ t: "orden", id: ORDEN.anulada }], "Esta ya no sale.");
    comparte(MENSAJE_CON.inexistente, P(9), 140, [{ t: "orden", id: ORDEN.inexistente }], "¿Alguien sabe algo de esta?");
    // La ruta del chofer de otra tienda (no todos la ven) y una de hace días que ya no tiene paradas.
    comparte(MENSAJE_CON.rutaDeOtro, P(7), 135, [{ t: "ruta", chofer: OTRO_CHOFER, dia: hoyDe(inicio) }], "La de Hugo, para quien la necesite.");
    comparte(MENSAJE_CON.rutaQueNoEsta, P(7), 132, [{ t: "ruta", chofer: CHOFER_CON_RUTA, dia: shiftDateISO(hoyDe(inicio), -3) }]);
    for (const c of conversaciones.values()) if (c !== ventas) for (const f of c.miembros.values()) f.leido_hasta = seq;

    guarda(entregas, P(9), "Salió la ruta dos.", { cuando: min(95) });
    guarda(entregas, P(7), "Faltan dos tarimas de la ruta tres; van en la siguiente vuelta.", { cuando: min(60) });
    guarda(uno, otro, "Son doce por ocho metros.", { cuando: min(12) });
    guarda(uno, otro, "Y quiere zoclo del mismo color.", { cuando: min(12) });
    entregas.miembros.get(yo)!.silenciado = true;   // con mensajes sin leer: sale atenuada y sin número
  }
  function reacciona(m: Mensaje, emoji: string, ...quienes: string[]) {
    quienes.forEach((user_id, i) => reacciones.push({ mensaje_id: m.id, conversacion_id: m.conversacion_id, user_id, emoji, creado_en: iso(Date.parse(m.creado_en) + (reacciones.length + i + 1) * 1000) }));
  }
  siembra();
  if (opciones.bots) {
    const min = (n: number) => inicio - n * 60000;
    const publica = (c: FilaDeConversacion, hace: number, cuerpo: string, meta: Record<string, unknown>) =>
      Object.assign(guarda(c, "", cuerpo, { cuando: min(hace), meta }), { autor_id: null, autor_nombre: "iFloor", tipo: "bot" as const });
    const fichas = (...ids: string[]) => metaDeRegistros(ids.map((id) => ({ t: "orden" as const, id })));
    const avisos = crea({ tipo: "canal", nombre: "avisos-entregas", privado: true, solo_admin_publica: true, tema: "Lo que se salió del plan" }, [P(1), P(2), P(4), P(6), P(8), P(12)]);
    const norte = crea({ tipo: "canal", nombre: "tienda-norte", privado: true }, [P(1), P(2), P(3), P(4), P(12)]);
    publica(avisos, 300, "Orden anulada · Order canceled", { bot: { aviso: "anulada", n: 1 }, ...fichas(ORDEN.anulada) });
    const rechazo = publica(avisos, 150, "El cliente rechazó una entrega · Delivery refused by the customer", { bot: { aviso: "rechazada", n: 1 }, ...fichas(ORDEN.pendiente) });
    if (hayParte2) guarda(avisos, P(4), "Pidió otro tono. Ya hablé con él, se la llevamos mañana.", { cuando: min(140), hilo_de: rechazo.id });
    publica(avisos, 35, "No salió en su día y cambió de fecha · Missed its day and was rescheduled", { bot: { aviso: "no_salio", n: 7 }, ...fichas(ORDEN.ajena, ORDEN.manana, ORDEN.deHugo, ORDEN.entregada, ORDEN.inexistente) });
    publica(norte, 560, "Así empieza la tienda hoy · How the store starts today", { bot: { aviso: "manana", cuentas: { hoy: 12, listas: 7, sin_preparar: 4, sin_chofer: 1, llegan: 3, atrasadas: 2 } } });
    guarda(norte, P(4), "Yo preparo las 4 que faltan.", { cuando: min(550) });
    // Alguien que copia la marca: sale como lo que es, un mensaje suyo.
    guarda(norte, P(2), "Gracias, Carla.", { cuando: min(540), meta: { bot: { aviso: "anulada", n: 1 } } });
    publica(norte, 5, "Así cierra la tienda hoy · How the store closes today", { bot: { aviso: "cierre", cuentas: { entregadas: 10, rechazadas: 1, cambiaron: 1, quedan: 0, siguiente: 9, siguiente_sin_preparar: 5 } } });
  }

  /** Lo que la señal dice de una respuesta de hilo. */
  const deHilo = (m: Mensaje): { h?: string; k?: 1 } => (m.hilo_de ? { h: m.hilo_de, ...(m.tambien_al_canal ? { k: 1 as const } : {}) } : {});
  const conMensaje = <T extends { mensaje_id: string }>(x: T): T & { mensaje: Mensaje | null } => { const m = mensajeLegible(x.mensaje_id); return { ...x, mensaje: m ? copiaDeMensaje(m) : null }; };
  const masNuevo = (a: string, b: string): number => (a < b ? 1 : a > b ? -1 : 0);
  const filaPropia = (id: string) => conversaciones.get(id)?.miembros.get(yo);

  const fuente: FuenteDelChat = {
    async acceso() {
      try {
        const puedo = puedeUsar(yo);
        const soy_admin = esAdmin(yo);
        return { yo, puedo, aviso_aceptado: true, para_todos: ajustes.activo, soy_admin, vista_admin: soy_admin && puedo && ajustes.vista_admin };
      } catch { return { ...ACCESO_CERRADO, yo: null }; }
    },

    // chat_resumen
    async resumen() {
      conRed();
      if (!puedeUsar(yo)) return [];
      const filas: FilaDeResumen[] = [];
      for (const c of conversaciones.values()) {
        const f = c.miembros.get(yo);
        if (!f) continue;
        const suyos = principal(c.id);
        const ultimo = suyos.at(-1);
        const nuevosPara = (ms: FilaDeMensaje[]) => ms.filter((m) => m.seq > f.leido_hasta && m.autor_id !== yo);
        const sinLeer = nuevosPara(suyos);
        filas.push({
          conversacion_id: c.id, tipo: c.tipo, privado: c.privado, nombre: c.nombre, tema: c.tema, es_general: c.es_general, archivado: !!c.archivado_en,
          miembros: c.tipo === "canal" ? null : [...c.miembros.keys()].sort(),
          avisos: f.avisos, silenciado: f.silenciado, destacado: f.destacado, seccion: f.seccion, oculto: f.oculto, leido_hasta: f.leido_hasta,
          ultimo_seq: ultimo?.seq ?? null, ultimo_en: ultimo?.creado_en ?? null,
          sin_leer: sinLeer.length, menciones: nuevosPara(visibles(c.id)).filter((m) => m.menciones.includes(yo) || m.mencion_masiva).length,
        });
      }
      return filas;
    },
    async personas() { conRed(); return PERSONAS.filter((p) => !p.left_at).map((p) => ({ ...p })); },
    async canalesPublicos() {
      conRed();
      return [...conversaciones.values()].filter((c) => c.tipo === "canal" && !c.privado && legible(c.id)).map(copiaDeConversacion);
    },
    async conversacion(id) { conRed(); return legible(id) ? copiaDeConversacion(conversaciones.get(id)!) : null; },
    async miembros(id) {
      conRed();
      if (!legible(id)) return [];
      return [...conversaciones.get(id)!.miembros].map(([user_id, f]) => ({ conversacion_id: id, user_id, rol: f.rol, unido_en: f.unido_en }));
    },

    async mensajes(id, o = {}) {
      conRed();
      if (!legible(id)) return [];
      return principal(id).filter((m) => o.antes === undefined || m.seq < o.antes).slice(-(o.limite ?? MENSAJES_POR_PAGINA)).map(copiaDeMensaje);
    },
    async mensajesDesde(id, desde) { conRed(); return legible(id) ? principal(id).filter((m) => m.seq > desde).map(copiaDeMensaje) : []; },
    async mensaje(id) {
      conRed();
      const m = mensajeLegible(id);
      return m ? copiaDeMensaje(m) : null;
    },

    // chat_enviar
    async enviar(e) {
      exigeEscritor();
      const c = conversaciones.get(e.conversacion_id);
      if (!c || !c.miembros.has(yo)) return no("sin-permiso");
      if (c.archivado_en) no("no-valido");
      // Canal de anuncios: quien no es admin solo responde en hilo, y sin mandarlo también al canal.
      if (c.solo_admin_publica && !esAdmin(yo) && (!e.hilo_de || e.tambien_al_canal)) no("sin-permiso");
      if (c.tipo !== "canal" && c.miembros.size > 1 && ![...c.miembros.keys()].some((x) => x !== yo && puedeUsar(x))) no("no-valido");
      const cuerpo = cuerpoLimpio(e.cuerpo);
      const archivos = e.adjuntos ?? [];
      if ((!cuerpo && !archivos.length) || cuerpo.length > LARGO_MAXIMO_DE_MENSAJE) no("no-valido");
      // La ruta del servidor mira la forma; la base, que quepa. La clave «origen», que la base quita, aquí no puede llegar.
      const registros = validaRegistros(e.registros);
      const meta = registros ? metaDelEnvio({ registros, formato: e.formato, reenviado_de: e.reenviado_de }) : no("no-valido");
      if (new TextEncoder().encode(JSON.stringify(meta)).length > 2000) no("no-valido");
      if (mensajes.filter((m) => m.autor_id === yo && Date.parse(m.creado_en) > ahora() - 60000).length >= 60) no("muy-seguido");
      const ya = mensajes.find((m) => m.id === e.id);
      if (ya && ya.autor_id !== yo) no("no-valido", "id repetido");
      if (ya) return { id: ya.id, seq: ya.seq, creado_en: ya.creado_en };
      // Un solo nivel: el hilo cuelga de un mensaje de la línea principal de esta conversación (aunque ya esté borrado).
      if (e.hilo_de && !mensajes.some((x) => x.id === e.hilo_de && x.conversacion_id === c.id && !x.hilo_de)) no("no-valido", "el hilo no es de esta conversación");
      if (archivos.length && (!hayParte2 || !sePuedenAdjuntar(c.id, yo, archivos))) no("no-valido");
      const m = guarda(c, yo, cuerpo, { id: e.id, menciones: e.menciones, hilo_de: e.hilo_de, tambien: e.tambien_al_canal, meta });
      adjunta(m, archivos);
      senala({ t: "mensaje", c: c.id, m: m.id, s: m.seq, a: yo, ...deHilo(m) });
      return { id: m.id, seq: m.seq, creado_en: m.creado_en };
    },
    // chat_editar
    async editar(id, texto, menciones) {
      exigeEscritor();
      const m = mensajes.find((x) => x.id === id);
      if (!m || m.autor_id !== yo || m.borrado_en || m.tipo !== "normal" || !soyMiembro(m.conversacion_id)) return no("sin-permiso");
      const c = conversaciones.get(m.conversacion_id)!;
      if (c.archivado_en) no("no-valido");
      if (c.solo_admin_publica && !esAdmin(yo) && enLineaPrincipal(m)) no("sin-permiso");
      const cuerpo = cuerpoLimpio(texto);
      if (!cuerpo || cuerpo.length > LARGO_MAXIMO_DE_MENSAJE) no("no-valido");
      if (cuerpo === m.cuerpo) return;
      m.cuerpo = cuerpo; m.editado_en = iso(); m.versiones++;
      if (menciones) m.menciones = [...new Set(menciones)].filter((x) => x !== yo && c.miembros.has(x));
      if (menciones && m.hilo_de) alResponder(m, true);
      senala({ t: "cambio", c: m.conversacion_id, m: id });
    },
    // chat_borrar: quien no es miembro recibe lo mismo que si no existiera; en una archivada no se borra nada
    async borrar(id) {
      exigeEscritor();
      const m = mensajes.find((x) => x.id === id);
      if (!m || m.borrado_en || !soyMiembro(m.conversacion_id)) return;
      if (m.autor_id !== yo && !esAdmin(yo)) no("sin-permiso");
      if (conversaciones.get(m.conversacion_id)!.archivado_en) no("no-valido");
      m.borrado_en = iso();
      // chat_al_borrar_quita_marcas (451): deja de estar fijado y guardado, y no vuelve solo.
      fijados = fijados.filter((x) => x.mensaje_id !== id); guardados = guardados.filter((x) => x.mensaje_id !== id);
      senala({ t: "cambio", c: m.conversacion_id, m: id });
    },

    async marcarLeido(id, hasta) {
      exigeEscritor();
      const f = filaPropia(id);
      const tope = Math.min(Math.max(hasta, 0), deLaConversacion(id).at(-1)?.seq ?? 0);
      if (f && f.leido_hasta < tope) f.leido_hasta = tope;
    },
    async marcarNoLeido(id, desde) {
      exigeEscritor();
      const f = filaPropia(id);
      if (f && f.leido_hasta >= desde) f.leido_hasta = Math.max(desde - 1, 0);
    },
    async preferencias(id, { avisos_hilos, seccion, ...cambios }) {
      exigeEscritor();
      const f = filaPropia(id);
      // Como la base: btrim (solo espacios), 60 letras, y vacía es ninguna. Sin el campo, se queda la que había.
      const suya = seccion === undefined ? {} : { seccion: [...(seccion ?? "").replace(/^ +| +$/g, "")].slice(0, 60).join("") || null };
      if (f) Object.assign(f, cambios, suya, hay450 && avisos_hilos !== undefined ? { avisos_hilos } : {});   // sin la 450, la base no conoce ese campo
    },
    // chat_mis_avisos y chat_poner_mis_avisos (450)
    async misAvisos() {
      conRed();
      if (!hay450 || !puedeUsar(yo)) return null;
      const propios = [...conversaciones.values()].flatMap((c) => { const x = c.miembros.get(yo)?.avisos_hilos; return typeof x === "boolean" ? [[c.id, x] as const] : []; });
      return { ...misAvisos, hilos_en: Object.fromEntries(propios) };
    },
    async cambiarMisAvisos(cambios) { exigeEscritor(); if (!hay450) no("no-disponible"); Object.assign(misAvisos, cambios); },

    // chat_abrir_directo
    async abrirDirecto(otros) {
      exigeEscritor();
      const todos = [...new Set([...otros, yo])];
      if (todos.length < 2 || todos.length > MAXIMO_EN_UN_GRUPO || !todos.every(puedeUsar)) no("no-valido");
      const clave = clavePara(todos);
      const ya = [...conversaciones.values()].find((c) => c.clave === clave);
      if (ya) { ya.miembros.get(yo)!.oculto = false; return ya.id; }
      const c = crea({ tipo: todos.length === 2 ? "directo" : "grupo" }, todos, clave);
      senala({ t: "conversacion", c: c.id });
      return c.id;
    },
    async crearCanal(d) {
      exigeAdmin();
      const nombre = d.nombre.trim().toLowerCase();
      if (!NOMBRE_DE_CANAL.test(nombre) || (limpio(d.descripcion)?.length ?? 0) > 250) no("no-valido");
      if ([...conversaciones.values()].some((c) => c.nombre === nombre)) no("ya-existe");
      const c = crea({ tipo: "canal", nombre, privado: d.privado, descripcion: limpio(d.descripcion) }, []);
      c.miembros.set(yo, nuevoMiembro("gestor"));
      meteMiembros(c, d.miembros ?? []);
      senala({ t: "conversacion", c: c.id });
      return c.id;
    },
    async editarCanal(id, k) {
      const c = canalQueGobierno(id);
      if (c.es_general && (k.privado || k.archivado)) no("no-valido");
      const nombre = k.nombre?.trim().toLowerCase();
      if (nombre !== undefined && !NOMBRE_DE_CANAL.test(nombre)) no("no-valido");
      if (nombre !== undefined && [...conversaciones.values()].some((x) => x !== c && x.nombre === nombre)) no("ya-existe");
      if ((limpio(k.tema)?.length ?? 0) > 250 || (limpio(k.descripcion)?.length ?? 0) > 250) no("no-valido");
      if (nombre !== undefined) c.nombre = nombre;
      if (k.tema !== undefined) c.tema = limpio(k.tema);
      if (k.descripcion !== undefined) c.descripcion = limpio(k.descripcion);
      if (k.privado !== undefined) c.privado = k.privado;
      if (k.solo_admin_publica !== undefined) c.solo_admin_publica = k.solo_admin_publica;
      if (k.archivado !== undefined) c.archivado_en = k.archivado ? c.archivado_en ?? iso() : null;
      senala({ t: "conversacion", c: id });
    },
    async cambiarMiembros(id, agregar, quitar) {
      const c = canalQueGobierno(id);
      const estaba = c.miembros.has(yo);
      meteMiembros(c, agregar);
      if (!c.es_general) for (const x of quitar) c.miembros.delete(x);
      senala({ t: "conversacion", c: id }, estaba);
    },
    async unirse(id) {
      exigeEscritor();
      const c = conversaciones.get(id);
      if (!c || c.tipo !== "canal" || c.privado || c.archivado_en) return no("sin-permiso");
      meteMiembros(c, [yo]);
      senala({ t: "conversacion", c: id });
    },
    async salir(id) {
      exigeEscritor();
      const c = conversaciones.get(id);
      if (c && (c.es_general || c.tipo !== "canal")) no("no-valido");
      if (c?.miembros.delete(yo)) senala({ t: "conversacion", c: id }, true);
    },

    // ---- Parte 2 (443) ----
    async capacidades() {
      const sinRed = typeof navigator !== "undefined" && navigator.onLine === false;
      if (!hayParte2 || sinRed) return { ...SIN_PARTE_2 };
      return { hilos: true, reacciones: true, archivos: true, buscar: true, fijar: hay451, guardar: hay451, filtros: hay451, actividad: hay451, archivosDeConversacion: hay451 };
    },
    async hilo(raizId) {
      conRed();
      const raiz = mensajes.find((m) => m.id === raizId);
      if (!raiz || !legible(raiz.conversacion_id)) return { raiz: null, respuestas: [] };
      return { raiz: raiz.borrado_en ? null : copiaDeMensaje(raiz), respuestas: respuestasDe(raizId).map(copiaDeMensaje) };
    },
    async hilosDe(id, desde, hasta) {
      exigeParte2();
      if (!legible(id)) return [];
      return deLaConversacion(id).filter((m) => !m.hilo_de && m.seq >= desde && m.seq <= hasta).map(resumenDelHilo).filter((h): h is ResumenDeHilo => !!h);
    },
    async misHilos() {
      exigeParte2();
      const mios: MiHilo[] = [];
      for (const [raizId, suyos] of seguidos) {
        const f = suyos.get(yo);
        const raiz = mensajes.find((m) => m.id === raizId);
        const h = f?.sigue && raiz && legible(raiz.conversacion_id) ? resumenDelHilo(raiz) : null;
        if (h && f) mios.push({ ...h, sigo: true, leido_hasta: f.leido_hasta, nuevas: respuestasDe(raizId).filter((m) => m.seq > f.leido_hasta && m.autor_id !== yo).length });
      }
      return ordenaHilos(mios);
    },
    /** Solo avanza, con tope en la última respuesta. A quien no sigue el hilo no le guarda nada. */
    async marcarHiloLeido(raizId, hasta) {
      exigeParte2(); exigeEscritor();
      if (seguidos.get(raizId)?.has(yo)) sigueElHilo(raizId, yo, { leido_hasta: Math.min(hasta, respuestasDe(raizId).at(-1)?.seq ?? 0) });
    },
    async seguirHilo(raizId, sigo) {
      exigeParte2(); exigeEscritor();
      const raiz = mensajes.find((m) => m.id === raizId && !m.hilo_de);
      const ultima = respuestasDe(raizId).at(-1)?.seq;
      if (!raiz || !legible(raiz.conversacion_id) || (raiz.borrado_en && !ultima)) return no("sin-permiso");
      // Quien empieza a seguirlo a mano lo sigue desde ahora: lo anterior no le sale como nuevo. Repetirlo no cambia nada.
      const antes = seguidos.get(raizId)?.get(yo);
      if (antes?.sigue !== sigo) sigueElHilo(raizId, yo, { sigue: sigo, ...(sigo || !antes ? { leido_hasta: ultima ?? 0 } : {}) });
    },

    async reacciones(ids) {
      exigeParte2();
      const de = new Set(ids.filter((id) => mensajeLegible(id)));
      return reacciones.filter((r) => de.has(r.mensaje_id)).map((r) => ({ ...r }));
    },
    // chat_reaccionar: miembro y sin archivar. En un canal de anuncios reacciona cualquiera.
    async reaccionar(id, emoji) {
      exigeParte2(); exigeEscritor();
      const m = mensajeLegible(id);
      if (!m || !soyMiembro(m.conversacion_id)) return no("sin-permiso");
      if (conversaciones.get(m.conversacion_id)!.archivado_en || !esEmoji(emoji)) no("no-valido");
      const suyas = reacciones.filter((r) => r.mensaje_id === id);
      const mia: Reaccion = { mensaje_id: id, conversacion_id: m.conversacion_id, user_id: yo, emoji, creado_en: iso() };
      if (!cabeLaReaccion(suyas, emoji)) no("no-valido");
      reacciones = alternaReaccion(reacciones, mia);
      senala({ t: "cambio", c: m.conversacion_id, m: id, r: 1 });
    },

    async adjuntos(ids) {
      exigeParte2();
      const de = new Set(ids.filter((id) => mensajeLegible(id)));
      return adjuntos.filter((a) => de.has(a.mensaje_id)).map((a) => ({ ...a }));
    },
    async subirArchivo(id, archivo, datos) {
      exigeParte2(); exigeEscritor();
      if (!soyMiembro(id)) no("sin-permiso");
      if (conversaciones.get(id)!.archivado_en || porQueNoSeSube({ tipo: datos.tipo, tamano: archivo.size })) no("no-valido");
      return guardaEnElAlmacen(id, yo, archivo, datos);
    },
    /** La política del almacén: se lee si cuelga de un mensaje que puedo leer AHORA. Lo subido y sin enviar, solo quien lo subió. */
    async descargarArchivo(ruta) {
      exigeParte2();
      const a = adjuntos.find((x) => x.ruta === ruta);
      const suelto = almacen.get(ruta);
      const puedo = a ? !!mensajeLegible(a.mensaje_id) : suelto?.subido_por === yo && legible(suelto.conversacion_id);
      return puedo ? suelto!.blob : no("sin-permiso");
    },

    // chat_buscar: sin acentos ni mayúsculas, cada palabra escrita es el principio de una del mensaje
    async buscar(texto, o = {}) {
      exigeParte2();
      const quiere = palabras(texto.slice(0, 200)).slice(0, 10);
      if (!quiere.some((x) => x.length >= 2)) return [];
      return mensajes.filter((m) => !m.borrado_en && legible(m.conversacion_id) && (!o.conversacion_id || m.conversacion_id === o.conversacion_id) && (o.antes === undefined || m.seq < o.antes))
        .filter((m) => { const tiene = palabras(m.cuerpo); return quiere.every((q) => tiene.some((x) => x.startsWith(q))); })
        .reverse().slice(0, Math.min(Math.max(o.limite ?? RESULTADOS_POR_PAGINA, 1), 100))
        .map((m) => ({ mensaje_id: m.id, conversacion_id: m.conversacion_id, seq: m.seq, autor_id: m.autor_id, autor_nombre: m.autor_nombre, cuerpo: m.cuerpo, creado_en: m.creado_en, hilo_de: m.hilo_de }));
    },
    // ---- Fase 3 · 1B (451) ----
    async fijados(id) {
      exigeParte3();
      return legible(id) ? fijados.filter((x) => x.conversacion_id === id).sort((a, b) => masNuevo(a.fijado_en, b.fijado_en)).map(conMensaje) : [];
    },
    // chat_fijar: las puertas de escribir en la línea principal; repetir no falla ni señala
    async fijar(id, si) {
      exigeParte3(); exigeEscritor();
      const m = mensajes.find((x) => x.id === id && !x.borrado_en);
      if (!m || !soyMiembro(m.conversacion_id)) return no("sin-permiso");
      const c = conversaciones.get(m.conversacion_id)!;
      if (c.archivado_en) no("no-valido");
      if (c.solo_admin_publica && !esAdmin(yo)) no("sin-permiso");
      if (fijados.some((x) => x.mensaje_id === id) === si) return;
      if (si && fijados.filter((x) => x.conversacion_id === c.id).length >= FIJADOS_POR_CONVERSACION) no("no-valido");
      fijados = si ? [...fijados, { mensaje_id: id, conversacion_id: c.id, fijado_por: yo, fijado_en: iso() }] : fijados.filter((x) => x.mensaje_id !== id);
      senala({ t: "fijados", c: c.id });
    },
    async guardados(o = {}) {
      exigeParte3();
      return guardados.filter((x) => legible(x.conversacion_id) && (o.hecho === undefined || !!x.hecho_en === o.hecho) && (o.antes === undefined || x.guardado_en < o.antes))
        .sort((a, b) => masNuevo(a.guardado_en, b.guardado_en)).slice(0, Math.min(Math.max(o.limite ?? MENSAJES_POR_PAGINA, 1), 200)).map(conMensaje);
    },
    // chat_guardar: quitar nunca falla; el tope cuenta solo lo que veo
    async guardar(id, si) {
      exigeParte3(); exigeEscritor();
      if (!si) { guardados = guardados.filter((x) => x.mensaje_id !== id); return; }
      const m = mensajeLegible(id);
      if (!m) return no("sin-permiso");
      // Ya lo tenía: vuelve a «por hacer» y conserva su fecha (como la base).
      if (guardados.some((x) => x.mensaje_id === id)) { guardados = guardados.map((x) => (x.mensaje_id === id ? { ...x, hecho_en: null } : x)); return; }
      if (guardados.filter((x) => legible(x.conversacion_id)).length >= GUARDADOS_POR_PERSONA) no("no-valido");
      guardados = [...guardados, { mensaje_id: id, conversacion_id: m.conversacion_id, guardado_en: iso(), hecho_en: null }];
    },
    async guardadoHecho(id, hecho) {
      exigeParte3(); exigeEscritor();
      if (!guardados.some((x) => x.mensaje_id === id && legible(x.conversacion_id))) no("sin-permiso");
      guardados = guardados.map((x) => (x.mensaje_id === id ? { ...x, hecho_en: hecho ? x.hecho_en ?? iso() : null } : x));
    },
    // chat_buscar_con_filtros: «desde» entra y «hasta» no; un texto que no se puede buscar no da nada, aunque haya filtros
    async buscarConFiltros(f) {
      exigeParte3();
      const texto = f.texto?.trim() ?? "";
      if (!texto && !f.conversacion_id && !f.autor_id && !f.desde && !f.hasta) return [];
      const quiere = palabras(texto.slice(0, 200)).slice(0, 10);
      if (texto && !quiere.some((x) => x.length >= 2)) return [];
      const desde = f.desde ? Date.parse(f.desde) : -Infinity, hasta = f.hasta ? Date.parse(f.hasta) : Infinity;
      if (Number.isNaN(desde) || Number.isNaN(hasta)) no("no-valido");
      return mensajes.filter((m) => !m.borrado_en && legible(m.conversacion_id) && (!f.conversacion_id || m.conversacion_id === f.conversacion_id) && (!f.autor_id || m.autor_id === f.autor_id)
          && Date.parse(m.creado_en) >= desde && Date.parse(m.creado_en) < hasta && (f.antes === undefined || m.seq < f.antes))
        .filter((m) => { const tiene = palabras(m.cuerpo); return quiere.every((q) => tiene.some((x) => x.startsWith(q))); })
        .reverse().slice(0, Math.min(Math.max(f.limite ?? RESULTADOS_POR_PAGINA, 1), 100)).map(copiaDeMensaje)
        .map((m) => ({ mensaje_id: m.id, conversacion_id: m.conversacion_id, seq: m.seq, autor_id: m.autor_id, autor_nombre: m.autor_nombre, cuerpo: m.cuerpo, creado_en: m.creado_en, hilo_de: m.hilo_de, meta: m.meta, tipo: m.tipo }));
    },
    // chat_actividad: por la hora en que pasó; los de la misma hora no se parten entre dos páginas
    async actividad(o = {}) {
      exigeParte3();
      const cosas: Omit<Actividad, "mensaje">[] = [];
      for (const m of mensajes) {
        if (m.borrado_en || m.tipo !== "normal" || !legible(m.conversacion_id)) continue;
        const suyo = { mensaje_id: m.id, conversacion_id: m.conversacion_id, seq: m.seq };
        if (m.autor_id === yo) {
          for (const r of reacciones) if (r.mensaje_id === m.id && r.user_id !== yo) cosas.push({ clase: "reaccion", ...suyo, de: r.user_id, emoji: r.emoji, creado_en: r.creado_en });
        } else if (m.menciones.includes(yo) || (m.mencion_masiva && soyMiembro(m.conversacion_id))) cosas.push({ clase: "mencion", ...suyo, de: m.autor_id, emoji: null, creado_en: m.creado_en });
        else if (m.hilo_de && seguidos.get(m.hilo_de)?.get(yo)?.sigue) cosas.push({ clase: "respuesta", ...suyo, de: m.autor_id, emoji: null, creado_en: m.creado_en });
      }
      const orden = cosas.filter((x) => o.antes === undefined || x.creado_en < o.antes).sort((a, b) => masNuevo(a.creado_en, b.creado_en) || b.seq - a.seq);
      const corte = orden[Math.min(Math.max(o.limite ?? RESULTADOS_POR_PAGINA, 1), 100) - 1]?.creado_en;
      return orden.filter((x) => corte === undefined || x.creado_en >= corte).map(conMensaje);
    },
    async archivosDe(id, o = {}) {
      exigeParte3();
      const t = o.tras;
      const orden = (a: TrasElArchivo, b: TrasElArchivo) => masNuevo(a.creado_en, b.creado_en) || (a.mensaje_id < b.mensaje_id ? -1 : a.mensaje_id > b.mensaje_id ? 1 : a.orden - b.orden);
      return adjuntos.filter((a) => a.conversacion_id === id && mensajeLegible(a.mensaje_id) && (!t || orden(a, t) > 0))
        .sort(orden).slice(0, Math.min(Math.max(o.limite ?? MENSAJES_POR_PAGINA, 1), 200)).map((a) => ({ ...a }));
    },

    async mensajesAlrededor(id, en, cada = 25) {
      conRed();
      if (!legible(id)) return [];
      const ms = principal(id);
      return [...ms.filter((m) => m.seq <= en).slice(-(cada + 1)), ...ms.filter((m) => m.seq > en).slice(0, cada)].map(copiaDeMensaje);
    },

    escuchar(alLlegar, alEstado) {
      let vivo = true;
      const oye = (s: Senal) => { if (vivo) alLlegar(s); };
      const dice = () => { if (vivo) alEstado?.(typeof navigator !== "undefined" && navigator.onLine === false ? "sin-conexion" : "conectado"); };
      const enVentana = typeof window !== "undefined" && typeof window.addEventListener === "function";
      oyentes.add(oye);
      void Promise.resolve().then(dice);
      if (enVentana) { window.addEventListener("online", dice); window.addEventListener("offline", dice); }
      return () => {
        vivo = false;
        oyentes.delete(oye);
        if (enVentana) { window.removeEventListener("online", dice); window.removeEventListener("offline", dice); }
      };
    },

    /** Entre pestañas del mismo navegador: el demo no tiene servidor. Mismas reglas que `/api/chat/pantalla`, y sin relevo. */
    pantalla: {
      async manda(pedido) {
        exigeEscritor();
        const x = leePedido(pedido) ?? no("no-valido");
        const c = conversaciones.get(x.c);
        if (!c?.miembros.has(yo) || (c.archivado_en && x.accion !== "cierra")) no("sin-permiso");
        const miembros = [...c!.miembros.keys()].filter(puedeUsar);
        if (x.accion === "relevo") return { iceServers: null };
        const mio = x.accion === "senal" || !x.pase ? undefined : turnosDePantalla.get(x.pase);
        if (x.accion !== "senal" && x.pase && mio?.c !== x.c) no("sin-permiso");
        if (x.accion === "latido" && c!.solo_admin_publica && !esAdmin(yo)) no("sin-permiso");
        if (x.accion === "senal" && !miembros.includes(x.para)) no("sin-permiso");
        const pase = "demo-" + crypto.randomUUID(), turno = mio ?? { c: x.c, s: crypto.randomUUID(), d: Date.now() };
        const s: SenalDePantalla = x.accion === "latido" ? { t: "abierta", ...turno, q: yo, p: x.p, r: pase }
          : x.accion === "cierra" ? { t: "cerrada", c: x.c, s: turno.s, q: yo } : { t: "para-ti", c: x.c, s: x.s, q: yo, de: x.de, a: x.a, dato: x.dato };
        const canal = new BroadcastChannel(CANAL_DE_PANTALLA);
        canal.postMessage({ para: x.accion === "senal" ? [x.para] : miembros, s });
        canal.close();
        if (x.accion !== "latido") return {};
        turnosDePantalla.set(pase, turno);
        return { miembros, s: turno.s, d: turno.d, pase, relevo: pase };
      },
      escucha(alLlegar) {
        const canal = new BroadcastChannel(CANAL_DE_PANTALLA);
        canal.onmessage = (e: MessageEvent<{ para?: string[]; s?: unknown }>) => {
          const s = e.data?.para?.includes(yo) ? leeSenalDePantalla(e.data.s) : null;
          if (s) alLlegar(s);
        };
        return () => canal.close();
      },
    },

    admin: {
      async ajustes() { conRed(); return esAdmin(yo) ? { ...ajustes, piloto: [...ajustes.piloto], mencion_masiva_roles: [...ajustes.mencion_masiva_roles] } : null; },
      async cambiarAjustes(k) {
        conRed();
        if (!esAdmin(yo)) no("sin-permiso");
        if (k.borrados_dias !== undefined && !(Number.isInteger(k.borrados_dias) && k.borrados_dias >= 0 && k.borrados_dias <= 3650)) no("no-valido");
        Object.assign(ajustes, k, { actualizado_en: iso() });
      },
      async listoParaTodos() { return opciones.cierre !== "falta"; },
      async conversaciones() {
        exigeVistaAdmin();
        return [...conversaciones.values()].map((c) => ({
          conversacion_id: c.id, tipo: c.tipo, privado: c.privado, nombre: c.nombre, miembros: [...c.miembros.keys()].sort(),
          mensajes: deLaConversacion(c.id).length, ultimo_en: deLaConversacion(c.id).at(-1)?.creado_en ?? null, soy_miembro: c.miembros.has(yo),
        }));
      },
      // chat_admin_mensajes: todo, también lo borrado
      async mensajes(id, o = {}) {
        exigeVistaAdmin();
        return deLaConversacion(id).filter((m) => o.antes === undefined || m.seq < o.antes).slice(-Math.min(Math.max(o.limite ?? 50, 1), 200))
          .map((m) => ({ id: m.id, seq: m.seq, autor_id: m.autor_id, autor_nombre: m.autor_nombre, cuerpo: m.cuerpo, hilo_de: m.hilo_de, creado_en: m.creado_en, editado_en: m.editado_en, borrado_en: m.borrado_en, versiones: m.versiones }));
      },
      // chat_admin_adjuntos: también los de mensajes borrados
      async adjuntos(id) {
        exigeParte2(); exigeVistaAdmin();
        return adjuntos.filter((a) => a.conversacion_id === id).map((a) => ({ ...a, borrado_en: mensajes.find((m) => m.id === a.mensaje_id)?.borrado_en ?? null }));
      },
      // chat_admin_abrir_archivo: el rastro queda ANTES de soltar un byte
      async descargarArchivo(adjuntoId) {
        exigeParte2(); exigeVistaAdmin();
        const a = adjuntos.find((x) => x.id === adjuntoId);
        if (!a) return no("no-valido");
        rastro.push({ adjunto_id: a.id, admin_id: yo, en: iso() });
        return almacen.get(a.ruta)!.blob;
      },
    },
  };

  const deVentas = () => [...conversaciones.values()].find((x) => x.nombre === "ventas");
  const provoca: Motor["provoca"] = (que) => {
    const c = deVentas();
    if (!c || !hayParte2) return false;
    if (que === "reaccion") {
      const m = principal(c.id).at(-1);
      if (!m) return false;
      reacciones = alternaReaccion(reacciones, { mensaje_id: m.id, conversacion_id: c.id, user_id: P(6), emoji: "🎉", creado_en: iso() });
      senala({ t: "cambio", c: c.id, m: m.id, r: 1 });
      return true;
    }
    const raiz = mensajes.find((m) => m.conversacion_id === c.id && !m.hilo_de && !m.borrado_en && respuestasDe(m.id).length > 0);
    if (!raiz) return false;
    const m = guarda(c, P(5), "Otra respuesta de prueba, en vivo.", { hilo_de: raiz.id, menciones: que === "mencion" ? [yo] : [] });
    senala({ t: "mensaje", c: c.id, m: m.id, s: m.seq, a: P(5), ...deHilo(m), ...(m.menciones.includes(yo) ? { x: 1 as const } : {}) });
    return true;
  };
  const canalDeReportes = [...conversaciones.values()].find((c) => c.clave === CLAVE_DE_REPORTES);
  const reportes: MotorDeReportes = {
    yo, canal: canalDeReportes?.miembros.has(yo) ? canalDeReportes.id : null,
    esMio: (id) => mensajes.some((m) => m.id === id && m.autor_id === yo && m.conversacion_id === canalDeReportes?.id && !m.hilo_de && !m.borrado_en),
    fotos: (id) => adjuntos.filter((a) => a.mensaje_id === id).length,
    publica(meta) {
      const m = guarda(canalDeReportes!, yo, "Order report · Reporte de orden", { meta });
      Object.assign(m, { tipo: "bot", autor_id: null, autor_nombre: "iFloor" });
      senala({ t: "mensaje", c: m.conversacion_id, m: m.id, s: m.seq, a: null });
      return m.id;
    },
    cambia(id, meta) {
      const m = mensajes.find((x) => x.id === id);
      if (m) { m.meta = meta; senala({ t: "cambio", c: m.conversacion_id, m: id }); }
    },
  };
  motores.set(fuente, { rastro, reportes, provoca, muestras: () => adjuntos.map((a) => ({ ruta: a.ruta, tipo: a.tipo })), escribe: (id) => {
    const c = id ? conversaciones.get(id) : deVentas();
    const autor = c && [...c.miembros.keys()].find((x) => x !== yo && puedeUsar(x) && (!c.solo_admin_publica || esAdmin(x)));
    if (!c || !autor || c.archivado_en) return false;
    const m = guarda(c, autor, `@${gente.get(yo)!.full_name} mensaje de prueba que llega en vivo.`, { menciones: [yo] });
    senala({ t: "mensaje", c: c.id, m: m.id, s: m.seq, a: autor, ...(m.menciones.includes(yo) ? { x: 1 as const } : {}) });
    return true;
  } });
  return fuente;
}
