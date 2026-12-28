/**
 * iFloor Chat · leer del hub las órdenes y rutas compartidas. LA INTERFAZ: las pantallas solo hablan con esto, y la piden con
 * `fuenteDeRegistros()` (fuente-de-registros.ts). Hay dos, la de Supabase y la del demo, con las MISMAS reglas (registros-reglas.ts).
 *
 * Todo se lee con la sesión de QUIEN MIRA, y en dos pasos: primero lo que hace falta para decidir si puede verlo, y solo si puede,
 * lo que se enseña. Nada se sondea ni se escucha: se lee al pedirlo.
 *
 * Qué pasa si algo falla:
 *  · `{ ve: false }` es una sola respuesta para «no existe», «no puedes verlo» y «la base contestó y no se pudo decidir» (sin el
 *    módulo de Entregas, sin ajustes, lectura rechazada). La pantalla dice lo mismo en todos: «no está disponible para ti».
 *  · Sin red (la petición no llegó a la base) se lanza ErrorDeChat("sin-conexion"), para que la pantalla ofrezca reintentar.
 *  · En las listas para elegir (`buscaOrdenes`, `choferes`) cualquier lectura fallida lanza lo mismo: una lista vacía mentiría.
 */

import type { MiDia } from "./registros-reglas";

/** Una orden, lo justo para una ficha. */
export interface OrdenBreve {
  id: string;
  /** Lo que la nombra: su factura, si no «PO …», si no su código con «#». */
  numero: string;
  /** Su código («#AB123») cuando lo principal es la factura o el PO; si no, null. */
  codigo: string | null;
  cliente: string | null;
  /** La clave de la etapa («approved», «canceled»…): se pinta con stageInfo / stageLabel. */
  etapa: string;
  /** El día de entrega, AAAA-MM-DD. */
  dia: string | null;
  anulada: boolean;
}
export type OrdenVista = { ve: true; orden: OrdenBreve } | { ve: false };

export interface ChoferBreve { id: string; nombre: string }
/** «paradas»: cuántas líneas tiene la ruta entera, recogidas y entregas; lo mismo que mide `paradas` en `ruta()`. */
export interface ResumenDeRuta { chofer: ChoferBreve; dia: string; paradas: number }
export type ResumenDeRutaVista = { ve: true; resumen: ResumenDeRuta } | { ve: false };

/**
 * Una línea de la ruta: la recogida o la entrega de UNA orden. Si no puedo abrir esa orden (`puedo_abrir: false`), de ella solo
 * viaja qué es, si está hecha y en qué etapa va: ni código, ni cliente, ni lugar, ni horas, ni pallets.
 */
export interface ParadaBreve {
  /** Única en la ruta, para la lista. */
  clave: string;
  clase: "recogida" | "entrega";
  orden_id: string;
  /** "" si no puedo abrir la orden. */
  numero: string;
  codigo: string | null;
  /** null también si no puedo abrir la orden. */
  cliente: string | null;
  /** Dónde recoge; en una entrega, la ciudad (o la tienda que recibe). Nunca la dirección. null si no puedo abrir la orden. */
  lugar: string | null;
  /** Solo en las entregas: la prometida al cliente, ya escrita «09:00-11:00». */
  ventana: string | null;
  /** Solo en las entregas, instante ISO, si se apuntó en la orden. */
  llego_en: string | null;
  /** Instante ISO real de la recogida o de la entrega. Puede faltar aunque esté hecha: para saber si lo está, «hecha». */
  hecha_en: string | null;
  hecha: boolean;
  /** null si no puedo abrir la orden. */
  pallets: number | null;
  /** Lo que lleva el camión después. null si solo veo parte de la ruta, o si alguna de sus órdenes no puedo abrirla: restando saldrían sus pallets. */
  a_bordo_despues: number | null;
  etapa: string;
  puedo_abrir: boolean;
}
/** Lo hecho primero, en el orden en que pasó, y luego lo pendiente: el orden de «Mi ruta». Sin paradas: `paradas: []`. */
export type RutaVista = { ve: true; chofer: ChoferBreve; dia: string; paradas: ParadaBreve[] } | { ve: false };

export interface FuenteDeRegistros {
  /** Por lote. El mapa trae una respuesta por cada id pedido (la llave, en minúsculas). */
  ordenes(ids: readonly string[]): Promise<Map<string, OrdenVista>>;
  /** Solo las que puedo abrir, la más nueva primero, hasta 20. Con menos de 3 letras, las recientes. */
  buscaOrdenes(texto: string): Promise<OrdenBreve[]>;
  /** Los que puedo ver, por nombre. */
  choferes(): Promise<ChoferBreve[]>;
  /** Por lote. Llave: claveDeRuta(chofer, dia). */
  rutas(refs: readonly { chofer: string; dia: string }[]): Promise<Map<string, ResumenDeRutaVista>>;
  /** Cuántas entregas hay ese día, de las que me tocan. null: no se pudo decidir. Una lectura fallida lanza: un cero mentiría. */
  miDia(dia: string): Promise<MiDia | null>;
  /** Entera, como está AHORA. */
  ruta(chofer: string, dia: string): Promise<RutaVista>;
}
