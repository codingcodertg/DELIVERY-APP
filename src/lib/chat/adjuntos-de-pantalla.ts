import { extensionDe, nombreLimpio, porQueNoSeSube, seVeEnElMensaje, tipoBase, type MotivoDeRechazo } from "./archivos";
import { ARCHIVOS_POR_MENSAJE, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO, type Adjunto, type AdjuntoPorEnviar, type CodigoDeError } from "./contrato";

/**
 * Los archivos en pantalla, lo puro: qué entra de lo que se elige, la cola de subida y cómo se colocan los de un mensaje.
 * Las reglas de tipo y tamaño son las de archivos.ts; aquí no se repite ninguna.
 */

// ---- Lo que se elige --------------------------------------------------------------------------------------------------

const POR_EXTENSION = new Map<string, string>(TIPOS_DE_ARCHIVO.map((t) => [extensionDe(t)!, t]));
POR_EXTENSION.set("jpeg", "image/jpeg");
const extensionDelNombre = (nombre: string): string => /\.([A-Za-z0-9]{1,8})$/.exec(nombre)?.[1].toLowerCase() ?? "";
/** Lo que un sistema dice cuando no sabe qué es; y lo que dice de un CSV una computadora con hoja de cálculo. */
const SIN_TIPO: readonly string[] = ["", "application/octet-stream"];
const DE_UN_CSV: readonly string[] = [...SIN_TIPO, "application/vnd.ms-excel", "application/csv", "text/x-csv", "text/plain"];

/** El tipo con el que se sube. Solo se mira la extensión si el sistema no lo dijo; un tipo que no se admite no se disfraza. */
export function tipoDeLoElegido(a: { name: string; type: string }): string {
  const tipo = tipoBase(a.type), ext = extensionDelNombre(a.name);
  if (ext === "csv" && DE_UN_CSV.includes(tipo)) return "text/csv";
  if (tipo === "image/jpg" || tipo === "image/pjpeg") return "image/jpeg";
  return SIN_TIPO.includes(tipo) ? POR_EXTENSION.get(ext) ?? tipo : tipo;
}

/**
 * ¿Esta foto se vuelve a guardar antes de subir? SIEMPRE que se pueda abrir, aunque ya sea chica: una foto lleva dentro sus
 * metadatos, y entre ellos puede ir el lugar donde se tomó. Al pasar por el lienzo salen solo los puntos de color. Un GIF no
 * (perdería el movimiento), y lo que no es foto tampoco. HEIC sí, donde el navegador sepa abrirlo; donde no, sube como está.
 */
const FOTOS_QUE_SE_RECODIFICAN: readonly string[] = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const seRecodifica = (tipo: string): boolean => FOTOS_QUE_SE_RECODIFICAN.includes(tipoBase(tipo));
/** Con qué tipo sale: un PNG que no se reduce sigue siendo PNG (letra nítida y transparencia); todo lo demás, JPEG. */
export const tipoAlRecodificar = (tipo: string, reduce: boolean): "image/png" | "image/jpeg" => (tipoBase(tipo) === "image/png" && !reduce ? "image/png" : "image/jpeg");

/** El tope de una foto ANTES de reducirla: solo cordura (abrirla gasta memoria). El de verdad se mira después. */
export const TOPE_DE_FOTO_SIN_REDUCIR = 60 * 1024 * 1024;
const motivoAlElegir = (tipo: string, tamano: number): MotivoDeRechazo | null => {
  const motivo = porQueNoSeSube({ tipo, tamano });
  return motivo === "tamano" && seRecodifica(tipo) && tamano <= TOPE_DE_FOTO_SIN_REDUCIR ? null : motivo;
};
/** El rechazo que solo se sabe tras prepararla: ni reducida cabe (o no se pudo abrir para reducirla). */
export const noCupo = (x: ArchivoEnCola): boolean => x.estado === "fallo" && x.codigo === "no-valido" && x.tamano > TAMANO_MAXIMO_DE_ARCHIVO;

export interface Rechazado { nombre: string; motivo: MotivoDeRechazo | "cuantos" }
/** Qué entra y qué no, antes de subir nada. «yaHay»: los que ya están en la lista (cuentan para el tope). */
export function revisaLoElegido<A extends { name: string; type: string; size: number }>(elegidos: readonly A[], yaHay: number): { entran: A[]; rechazados: Rechazado[] } {
  const entran: A[] = [], rechazados: Rechazado[] = [];
  for (const a of elegidos) {
    const motivo = motivoAlElegir(tipoDeLoElegido(a), a.size) ?? (yaHay + entran.length >= ARCHIVOS_POR_MENSAJE ? "cuantos" : null);
    if (motivo) rechazados.push({ nombre: nombreLimpio(a.name), motivo }); else entran.push(a);
  }
  return { entran, rechazados };
}

// ---- La cola de subida ------------------------------------------------------------------------------------------------

export const SUBIDAS_A_LA_VEZ = 2;

/** Un archivo de la lista. Lo opcional lo pone la cola: quien solo mire «estado» y «subido» no lo necesita. */
export interface ArchivoEnCola {
  clave: string; nombre: string; tipo: string; tamano: number;
  estado: "subiendo" | "listo" | "fallo";
  subido?: AdjuntoPorEnviar;
  blob?: Blob;
  /** «subiendo» que todavía no le toca. */
  enEspera?: boolean;
  /** Ya se midió (y se redujo, si era una foto grande): al reintentar no se repite. */
  preparado?: boolean;
  ancho?: number | null; alto?: number | null;
  /** Por qué falló. */
  codigo?: CodigoDeError;
}
export interface Preparado { blob: Blob; nombre: string; tipo: string; ancho: number | null; alto: number | null }

export type AccionDeCola =
  | { t: "agrega"; archivos: readonly ArchivoEnCola[] }
  | { t: "empieza"; clave: string }
  | { t: "preparado"; clave: string; con: Preparado }
  | { t: "subido"; clave: string; subido: AdjuntoPorEnviar }
  | { t: "falla"; clave: string; codigo: CodigoDeError }
  | { t: "reintenta"; clave: string }
  | { t: "quita"; clave: string };

/** Lo que llega de un archivo que ya se quitó no hace nada: la subida termina cuando termina. */
export function cola(lista: readonly ArchivoEnCola[], a: AccionDeCola): readonly ArchivoEnCola[] {
  if (a.t === "agrega") return [...lista, ...a.archivos].slice(0, ARCHIVOS_POR_MENSAJE);
  if (a.t === "quita") return lista.filter((x) => x.clave !== a.clave);
  const cambia = (x: ArchivoEnCola): ArchivoEnCola => {
    switch (a.t) {
      case "empieza": return { ...x, enEspera: false };
      case "preparado": return { ...x, ...a.con, tamano: a.con.blob.size, preparado: true };
      case "subido": return { ...x, estado: "listo", subido: a.subido, enEspera: false, codigo: undefined };
      case "falla": return { ...x, estado: "fallo", enEspera: false, codigo: a.codigo };
      case "reintenta": return x.estado === "fallo" ? { ...x, estado: "subiendo", enEspera: true, codigo: undefined } : x;
    }
  };
  return lista.map((x) => (x.clave === a.clave ? cambia(x) : x));
}

export const porSubir = (nombre: string, tipo: string, blob: Blob, clave: string): ArchivoEnCola =>
  ({ clave, nombre: nombreLimpio(nombre), tipo, tamano: blob.size, blob, estado: "subiendo", enEspera: true });

/** A cuáles les toca ahora, por orden, sin pasar de las que pueden ir a la vez. */
export const lesToca = (lista: readonly ArchivoEnCola[], enMarcha: ReadonlySet<string>): ArchivoEnCola[] =>
  lista.filter((x) => x.estado === "subiendo" && !!x.blob && !enMarcha.has(x.clave)).slice(0, Math.max(0, SUBIDAS_A_LA_VEZ - enMarcha.size));

export const haySubidas = (lista: readonly ArchivoEnCola[]): boolean => lista.some((x) => x.estado === "subiendo");
export const losListos = (lista: readonly ArchivoEnCola[]): AdjuntoPorEnviar[] => lista.flatMap((x) => (x.estado === "listo" && x.subido ? [x.subido] : []));
/** Reintentar no arregla un archivo que no se admite. */
export const sePuedeReintentar = (x: ArchivoEnCola): boolean => x.estado === "fallo" && !!x.blob && x.codigo !== "no-valido";

// ---- Los de un mensaje ------------------------------------------------------------------------------------------------

export function agrupaPorMensaje<A extends Pick<Adjunto, "mensaje_id">>(adjuntos: readonly A[]): Map<string, A[]> {
  const m = new Map<string, A[]>();
  for (const a of adjuntos) { const l = m.get(a.mensaje_id); if (l) l.push(a); else m.set(a.mensaje_id, [a]); }
  return m;
}
export function separaFotos<A extends Pick<Adjunto, "tipo">>(adjuntos: readonly A[]): { fotos: A[]; otros: A[] } {
  return { fotos: adjuntos.filter((a) => seVeEnElMensaje(a.tipo)), otros: adjuntos.filter((a) => !seVeEnElMensaje(a.tipo)) };
}

export const FOTOS_A_LA_VISTA = 6;
/** Cuántas columnas y cuántas fotos se enseñan; las demás se ven en el visor («+4» sobre la última). */
export function rejilla(cuantas: number): { columnas: 1 | 2 | 3; aLaVista: number; resto: number } {
  const aLaVista = Math.min(cuantas, FOTOS_A_LA_VISTA);
  return { columnas: cuantas <= 1 ? 1 : cuantas === 2 || cuantas === 4 ? 2 : 3, aLaVista, resto: cuantas - aLaVista };
}

export const CAJA_DE_UNA_FOTO = { ancho: 360, alto: 300 } as const;
const LADO_MINIMO = 56;
/** El hueco de una foto sola, antes de tener sus bytes: la lista no salta al llegar. Sin medidas, uno fijo. */
export function huecoDeFoto(ancho: number | null, alto: number | null): { ancho: number; alto: number } {
  if (!ancho || !alto || !(ancho > 0) || !(alto > 0)) return { ancho: 240, alto: 180 };
  const escala = Math.min(1, CAJA_DE_UNA_FOTO.ancho / ancho, CAJA_DE_UNA_FOTO.alto / alto);
  return { ancho: Math.max(LADO_MINIMO, Math.round(ancho * escala)), alto: Math.max(LADO_MINIMO, Math.round(alto * escala)) };
}

const igualada = (e: string): string => (e === "jpeg" ? "jpg" : e === "heif" ? "heic" : e);
/**
 * El nombre con el que se guarda en la computadora. La extensión es siempre la de su TIPO: un «factura.html» subido como texto
 * se guarda como «factura.html.txt» y no se abre como página.
 */
export function nombreParaGuardar(nombre: string, tipo: string): string {
  const limpio = nombreLimpio(nombre), ext = extensionDe(tipo);
  if (!ext) return limpio + ".bin";
  return igualada(extensionDelNombre(limpio)) === igualada(ext) ? limpio : limpio + "." + ext;
}
/** Una foto que se volvió a guardar como JPEG cambia de extensión. */
export const comoJpg = (nombre: string): string => (nombreLimpio(nombre).replace(/\.[A-Za-z0-9]{1,8}$/, "") || "foto") + ".jpg";
