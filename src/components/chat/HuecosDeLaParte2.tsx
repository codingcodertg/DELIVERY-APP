import type { Adjunto, AdjuntoPorEnviar, FuenteDelChat, ResultadoDeBusqueda } from "@/lib/chat/contrato";
import { AdjuntosDelMensaje } from "./archivos/AdjuntosDelMensaje";
import { BotonDeAdjuntar } from "./archivos/BotonDeAdjuntar";
import { TiraDeArchivosPorEnviar } from "./archivos/TiraDeArchivosPorEnviar";
import { BuscarMensajes } from "./buscar/BuscarMensajes";

/**
 * Por aquí entran las piezas de archivos (archivos/) y de búsqueda (buscar/) en el resto de la pantalla, y aquí se dice qué
 * recibe cada una. Todas llevan «hay»: si la base dice que esa capacidad no está, no pintan nada (el «+» se queda, sin archivos).
 */

/** Bajo el texto de un mensaje (en la conversación y en el hilo). Solo se monta si el mensaje tiene archivos. */
export interface PropsDeAdjuntosDelMensaje { mensajeId: string; adjuntos: readonly Adjunto[]; fuente: FuenteDelChat }

/** Un archivo elegido y todavía sin enviar. Solo uno «listo» lleva «subido», y solo esos se envían. */
export interface ArchivoPorEnviar {
  clave: string; nombre: string; tipo: string; tamano: number;
  estado: "subiendo" | "listo" | "fallo";
  subido?: AdjuntoPorEnviar;
  /** La foto ya reducida (o el archivo), por si la tira quiere enseñarla. */
  blob?: Blob;
}
/** Se cambia con una función: una subida termina más tarde, cuando la lista ya puede ser otra. */
export type CambiaArchivos = (f: (lista: readonly ArchivoPorEnviar[]) => readonly ArchivoPorEnviar[]) => void;
/** De dónde se eligen los archivos: «archivo» y «archivos» son lo mismo, todos los que se admiten. */
export type DeDonde = "archivo" | "camara" | "fotos" | "archivos";
/** El «+», a la izquierda del campo de escribir: elige, reduce, sube a esa conversación y apunta cada archivo en la lista. */
export interface PropsDeBotonDeAdjuntar {
  conversacionId: string; archivos: readonly ArchivoPorEnviar[]; onCambia: CambiaArchivos; fuente: FuenteDelChat;
  /** Las entradas del menú. También sin la capacidad de archivos: el «+» sirve para órdenes y rutas. */
  entradas: (cierra: () => void, abre: (de: DeDonde) => void) => React.ReactNode;
}
/** La tira, encima del campo: lo elegido, cómo va, y quitar. Solo se monta si hay algo en la lista. */
export interface PropsDeTiraDeArchivos { archivos: readonly ArchivoPorEnviar[]; onCambia: CambiaArchivos }

/** Buscar en los mensajes: una tarjeta propia (con <Dialogo>). Se llega desde «Ir a…», con lo que ya se escribió allí. */
export interface PropsDeBuscarMensajes {
  consulta: string;
  /** La conversación abierta, para poder buscar solo en ella. */
  conversacionId: string | null;
  fuente: FuenteDelChat;
  /** Abre su conversación con ese mensaje a la vista (o su hilo, si es una respuesta). Cierra la tarjeta. */
  onIr: (r: ResultadoDeBusqueda) => void;
  onCerrar: () => void;
}

export const HUECOS = { AdjuntosDelMensaje, BotonDeAdjuntar, TiraDeArchivos: TiraDeArchivosPorEnviar, BuscarMensajes };
