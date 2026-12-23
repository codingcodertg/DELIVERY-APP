/**
 * El motor de rutas: tipos (D-314). Diseño en `docs/route-algorithm-design.md`.
 *
 * Todo lo que entra y sale de aquí es dato plano: nada de red, de base ni de reloj. La matriz de tiempos
 * es una ENTRADA. Por eso el motor es determinista, se prueba sin simular nada, y un plan guardado con su
 * entrada se puede volver a calcular dentro de un año y sale igual.
 *
 * Unidades, para que ninguna suma dependa de cómo redondea un decimal:
 *   · tiempo   → minutos enteros desde la medianoche del día de la ruta;
 *   · pallets  → entran con decimales (0.15, 2.5) y por dentro se cuentan en CENTÉSIMAS enteras;
 *   · millas   → entran con decimales y por dentro se cuentan en centésimas de milla enteras.
 */

/** La clave de un sitio en la matriz de tiempos: una tienda, un destino. */
export type Punto = string;

export type Tramo = { minutos: number; millas: number };

/** `matriz[a][b]` = ir de `a` a `b`. De un punto a sí mismo no hace falta: es cero. */
export type Matriz = Record<Punto, Record<Punto, Tramo>>;

/** Cada cuántos minutos cambia el bloque horario del tráfico. Media hora: el grano de la caché. */
export const MINUTOS_POR_BLOQUE = 30;

/**
 * Tiempos CON tráfico, que dependen de la hora a la que se sale: `porHora[a][b][bloque]`, donde el bloque
 * es la media hora de salida (16 = 08:00–08:29). Es un DATO, no una función: así un plan calculado con
 * tráfico se guarda entero, y EVALUAR su secuencia vuelve a dar las mismas horas. (Volver a PLANIFICAR con
 * él no tiene por qué dar el mismo plan: solo trae tráfico para los tramos que se probaron.) Donde falte un
 * tramo o un bloque, vale la `matriz` base.
 */
export type TiemposPorHora = Record<Punto, Record<Punto, Record<number, Tramo>>>;

export interface OrdenEntrada {
  id: string;
  /** El código humano de la orden; segundo criterio de desempate. */
  codigo?: string | null;
  /** D-782 (223): el nombre del sitio de una recogida LIBRE (no es tienda), para la parada P del plan. */
  nombreDeRecogida?: string | null;
  /** Fecha y hora en que entró, en un texto que ordene bien ("2026-09-18 0815"). Primer criterio de
   *  desempate: «la que entró primero va primero». Sin ella, va detrás de las que la tienen. */
  entrada?: string | null;
  /** La tienda donde se recoge, y el sitio donde se entrega. `null` = la orden no tiene punto. */
  origen: Punto | null;
  destino: Punto | null;
  pallets: number;
  /** Ventana de entrega en minutos `[abre, cierra]`, o `null` si no tiene. */
  ventana: [number, number] | null;
  /** Ventana estrecha: no se llega tarde nunca. Qué ventanas lo son lo dice Ajustes, no el motor. */
  estrecha?: boolean;
  builder?: boolean;
  /** Lo que esta orden suma a su visita de carga (con el modelo GPS, solo la parte por pallet). */
  servicioRecogidaMin: number;
  servicioEntregaMin: number;
  /** Minutos fijos de la visita de carga en su tienda (`cargaFijaDeTienda`): se cobran una vez por visita. Sin él, 0. */
  cargaFijaMin?: number;
  /** D-994: no se puede EMPEZAR a recoger antes de este minuto (si el camión llega antes, espera). Lo usa el paso b de un
   *  relevo: la carga no está en la tienda de relevo hasta que el paso a llega (más el margen, `MARGEN_DEL_RELEVO_MIN`).
   *  Sin él, nada cambia. */
  recogidaDesde?: number | null;
  /** El chofer que ya puso una persona: se respeta el CHOFER; la posición la decide el motor. */
  choferFijado?: string | null;
  /** La recogida ya ocurrió: la carga va en el camión de `choferFijado` desde el principio, y solo queda
   *  la entrega. */
  recogidaHecha?: boolean;
  /** La prioridad de la orden (D-412), como OptimoRoute. Sin ella —una base sin la 147, un plan guardado de
   *  antes—, normal: el motor planifica exactamente como antes de que existiera. */
  prioridad?: PrioridadDeOrden | null;
  /** El arranque numerado (D-722, 208): 1, 2, 3… Lo que lo lleva abre UNA ruta, en ese orden, y nada se mete delante.
   *  Sin él —o una base sin la 208—, nada cambia. */
  puesto?: number | null;
  /** Lo que pide del camión (D-418, 151; OptimoRoute `skills`): solo va con un chofer que lo tenga todo. Sin ella, o
   *  vacía, va con cualquiera, como antes. Un chofer fijado por una persona se respeta aunque no lo tenga. */
  requisitos?: string[] | null;
  /** La zona de la entrega (D-421, 152): la CIUDAD de su dirección, como la columna «Ciudad de entrega» del Gestor. Sin
   *  ella —sin ciudad, o sin ningún chofer con zonas—, ninguna preferencia la toca. Se compara sin mayúsculas. */
  zona?: string | null;
  /** La zona de la RECOGIDA (D-427): la ciudad de la tienda donde se carga. Es la otra punta de la orden: ir a
   *  recogerla a la zona de otro chofer también es entrar en su zona. Sin ella, o con la recogida ya hecha, solo cuenta
   *  la entrega, como antes. */
  zonaRecogida?: string | null;
  /** D-834: afinidad aprendida de las rutas publicadas: chofer (nombre, en minúsculas) → 0..1. Llevarla con un chofer
   *  cuesta `historia` × (1 − su afinidad). Sin ella, nada cambia. */
  afinidad?: Record<string, number> | null;
}

/** Los cuatro niveles de la 147. El motor no importa `lib/prioridad`: se queda sin nada de fuera. */
export type PrioridadDeOrden = "low" | "normal" | "high" | "critical";

/** Qué mide el balance entre choferes (OptimoRoute `balanceBy`): los minutos de jornada, o las entregas. */
export type BalancePor = "tiempo" | "ordenes";

export interface ChoferEntrada {
  id: string;
  nombre: string;
  base: Punto;
  capacidad: number;
  /** Turno, en minutos desde la medianoche. */
  entrada: number;
  salida: number;
  vuelveABase: boolean;
  /** Dónde TERMINA la jornada si vuelve (`vuelveABase`), cuando no es donde sale: la tienda que se eligió para ese día
   *  (166, `driver_day_bases`; `src/lib/base-del-dia.ts`). Sin él, vuelve a `base`, como siempre: una entrada sin fin
   *  planifica byte a byte lo mismo que antes. */
  fin?: Punto;
  /** Lo que tiene su camión (D-418, 151; OptimoRoute `vehicleFeatures`). Se compara sin mayúsculas. */
  habilidades?: string[] | null;
  /** Sus zonas preferidas (D-421, 152): ciudades de entrega. Es PREFERENCIA, no regla: llevar una entrega de una zona que
   *  prefiere OTRO chofer le cuesta el peso `zona`; nunca la prohíbe. Sin zonas, no paga nada por ninguna. */
  zonas?: string[] | null;
}

export type TipoDeParada = "P" | "D";

/** Una parada, sin evaluar: de qué orden es y si es su recogida o su entrega. */
export type ParadaRef = { orden: string; tipo: TipoDeParada };

/** Los pesos de los cuatro objetivos suaves, en el orden que dio el dueño. Vienen de Ajustes. */
export interface Pesos {
  /** Por minuto que tarda en llegar la entrega de un builder desde que su chofer empieza el turno. */
  builder: number;
  /** Por minuto de manejo, y por milla. Los dos son «ruta más corta». */
  manejo: number;
  millas: number;
  /** Por minuto tarde en una ventana ancha. */
  tarde: number;
  /** Por minuto de diferencia entre el chofer más cargado y el menos. */
  balance: number;
  /** Por punta —entrega o recogida (D-427)— que un chofer con zonas hace FUERA de ellas, en una zona que prefiere otro chofer (D-421). En
   *  minutos equivalentes, como `manejo`. Ausente = el de por defecto; 0 = las zonas no deciden nada. */
  zona?: number;
  /** Por RECOGIDA en la tienda de la zona de otro chofer (D-479, `motor-8`): la punta cara. En minutos equivalentes, como
   *  `zona`, y en su lugar para esa punta (no encima). Ausente = el de por defecto; 0 = la recogida cuesta lo que `zona`. */
  zonaRecogida?: number;
  /** D-834: por orden que lleva un chofer que nunca la habría llevado (afinidad 0), en minutos equivalentes; con afinidad
   *  p cuesta (1 − p) de esto. Ausente o 0 = la historia no decide nada. */
  historia?: number;
  /** El umbral de la zona, en millas (D-423): por debajo, la zona gana al builder y al balance. No es un peso —no entra
   *  en el coste—, pero se guarda con ellos en `route_weights`. Ausente = el de por defecto; 0 = solo el peso `zona`. */
  zonaMillas?: number;
}

export interface Parametros {
  pesos: Pesos;
  /** Una ventana ancha admite retraso hasta aquí; por encima, la orden no cabe. */
  topeTardeAnchaMin: number;
  /** Lo mínimo que dura una visita a una tienda para cargar, se recoja lo que se recoja. */
  recargaMinimaMin: number;
  /** Cuántos movimientos de mejora se aplican como mucho. Se corta por CUENTA, nunca por reloj: un
   *  límite de tiempo haría que el plan dependiera de lo rápida que sea la máquina. */
  maxMovimientos: number;
  /** Qué reparte el peso `balance`. Ausente = `"tiempo"`, lo de siempre: un plan guardado antes de que
   *  existiera se revalida igual. */
  balancePor?: BalancePor;
  /** «Usar todos los choferes disponibles» (OptimoRoute): a cada chofer que rutea se le da al menos una
   *  orden si hay con qué, aunque cueste más manejo. Nunca a costa de dejar una orden fuera. Ausente = no. */
  usarTodos?: boolean;
  /** Entregar antes lo que está de paso (D-464): ya repartido y mejorado el plan, cada ruta se reordena —sin cambiar
   *  de chofer ni de órdenes— al orden que menos carga pasea (pallets a bordo por milla) de los que miden casi lo mismo:
   *  esta banda de jornada y millas de más, sin sumar retraso, minutos-builder ni violaciones. Ausente o `null` = no:
   *  un plan guardado antes de que existiera se revalida igual (`motor-6`). */
  dePaso?: ToleranciaDePaso | null;
  /** Buscar a fondo (motor-12): reintentar lo que quedó fuera y sacudir el plan sin empeorar nada. Ausente = no: un plan
   *  guardado antes de que existiera se revalida igual (`motor-11`). */
  aFondo?: boolean;
}

/** La banda de «casi lo mismo» del criterio de carga: hasta este tanto por ciento de jornada de más —y nunca más de
 *  `maxMin` minutos— y hasta estas millas de más. La de verdad vive en `de-paso.ts` (`TOLERANCIA_DE_PASO`). */
export interface ToleranciaDePaso { porcientoDeJornada: number; maxMin: number; millas: number }

export interface Entrada {
  ordenes: OrdenEntrada[];
  choferes: ChoferEntrada[];
  matriz: Matriz;
  /** Opcional: tiempos con tráfico por hora de salida, encima de la matriz base. */
  porHora?: TiemposPorHora;
  /** Paradas que el despachador fijó: se quedan con ese chofer y en ese orden entre sí. El motor coloca
   *  lo demás alrededor. */
  secuenciaFijada?: Record<string, ParadaRef[]>;
  /** Los relevos del día (D-NEXT): `paso` no se recoge hasta que `anterior` llegue a la tienda de relevo (+1 h, D-994).
   *  `planifica` y `evaluaPlan` no los miran: los cumple `lib/planifica-con-relevos`. Sin ninguno, ausente. */
  relevos?: { paso: string; anterior: string }[];
}

/** Los cuatro términos del coste, por separado. Nunca se enseña solo el total. */
export interface Desglose {
  /** Minutos-builder: suma de lo que tarda en llegar cada builder. */
  builder: number;
  manejoMin: number;
  millas: number;
  tardeMin: number;
  /** Diferencia entre el chofer más cargado y el menos, en minutos. Con `balancePor: "ordenes"`, las
   *  entregas de diferencia pasadas a minutos (`MINUTOS_POR_ORDEN_EN_BALANCE` cada una). */
  balanceMin: number;
  /** Puntas fuera de la zona de su chofer (D-421; desde D-427, cada orden cuenta su entrega y su recogida, cada una por
   *  separado). SOLO está si algún chofer tiene zonas: sin zonas, el desglose es
   *  exactamente el de antes, byte a byte. */
  fueraDeZona?: number;
  /** De esas puntas, cuántas son RECOGIDAS en la tienda de la zona de otro (D-479): las que cuestan `zonaRecogida`. Va con
   *  `fueraDeZona`: solo si algún chofer tiene zonas. Un desglose guardado antes no la trae y vale cero (todo a `zona`). */
  recogidasFueraDeZona?: number;
  /** D-834: (1 − afinidad) × 1000 sumado sobre las entregas. Solo si alguna orden trae afinidad. */
  historiaMil?: number;
  /** La suma ponderada, en unidades internas enteras. Solo sirve para comparar dos planes. */
  total: number;
}

export type TipoDeViolacion =
  | "precedencia"
  | "capacidad"
  | "ventana_estrecha"
  | "retraso_sobre_el_tope"
  | "fuera_de_turno"
  | "sin_tiempo_de_viaje"
  | "chofer_distinto_del_fijado";

export interface Violacion {
  tipo: TipoDeViolacion;
  chofer: string;
  orden?: string;
  detalle?: string;
}

export interface ParadaEvaluada extends ParadaRef {
  punto: Punto;
  /** «P1», «D1»… El número lo comparte el par, y empieza en 1. */
  etiqueta: string;
  /** Paradas seguidas en el mismo sitio son una sola visita física: comparten este número. */
  visita: number;
  tramoMin: number;
  tramoMillas: number;
  llegada: number;
  esperaMin: number;
  inicioServicio: number;
  servicioMin: number;
  salida: number;
  tardeMin: number;
  /** Pallets a bordo al salir de esta parada, con sus decimales. */
  cargaAlSalir: number;
  fijada: boolean;
}

export interface RutaEvaluada {
  chofer: string;
  paradas: ParadaEvaluada[];
  inicio: number;
  fin: number;
  duracionMin: number;
  manejoMin: number;
  millas: number;
  tardeMin: number;
  builderMin: number;
  /** Puntas de esta ruta fuera de las zonas de su chofer (D-421, D-427: entrega y recogida). Solo si el chofer tiene zonas. */
  fueraDeZona?: number;
  /** De esas, las recogidas en la tienda de la zona de otro (D-479). Solo si el chofer tiene zonas. */
  recogidasFueraDeZona?: number;
  /** D-834: suma de (1 − afinidad) × 1000 de las entregas de esta ruta. Solo si alguna orden trae afinidad. */
  historiaMil?: number;
  violaciones: Violacion[];
}

export type MotivoSinAsignar =
  | "sin_punto"
  | "sin_chofer_disponible"
  | "supera_capacidad"
  | "ventana_imposible"
  | "retraso_sobre_el_tope"
  | "fuera_de_turno"
  | "chofer_fijado_sin_hueco"
  | "no_cabe_con_el_resto"
  /** Ningún chofer que rutea tiene lo que pide (D-418). `faltan` dice qué. */
  | "falta_requisito"
  /** El paso b de un relevo que no cabe después de que llegue su paso a, o cuyo paso a no va hoy (D-NEXT, `lib/planifica-con-relevos`). */
  | "espera_al_relevo";

export interface SinAsignar {
  orden: string;
  motivo: MotivoSinAsignar;
  /** Solo con `falta_requisito`: lo que le falta al chofer que más cerca estaba de tenerlo todo. */
  faltan?: string[];
}

/** Lo que costaría llevar una orden con OTRO chofer, término a término. `null` = con ese no se puede. */
export interface Alternativa {
  chofer: string;
  diferencia: Desglose | null;
  motivo?: TipoDeViolacion | "no_permitido" | "falta_requisito";
  /** Solo con `falta_requisito`: lo que ese chofer no tiene. */
  faltan?: string[];
}

export interface Explicacion {
  orden: string;
  chofer: string;
  /** Lo que aporta esta orden al coste del plan: quitarla lo bajaría en esto. */
  aporta: Desglose;
  alternativas: Alternativa[];
}

export interface PlanEvaluado {
  rutas: RutaEvaluada[];
  coste: Desglose;
  violaciones: Violacion[];
}

/**
 * Una juntada de visitas (`unaSolaVisitaCuandoCabe`) que se adoptó y dejó a alguna orden LLEGANDO TARDE a su ventana, para
 * que el plan lo diga: en qué tienda, qué órdenes llegan tarde y por cuántos minutos, y cuántas millas ahorró. El dueño,
 * 2026-11-25: «no regresar a la tienda» gana a la ventana estrecha, pero el retraso se marca, no se esconde.
 */
export interface UnionDeVisitas {
  chofer: string;
  /** Las tiendas cuya segunda visita se juntó con la primera. */
  tiendas: string[];
  /** Las órdenes que llegan tarde por la juntada que antes no llegaban tarde, con sus minutos de retraso. */
  tarde: { orden: string; tardeMin: number }[];
  /** Millas que la juntada ahorra frente a la ruta sin juntar. */
  millasAhorradas: number;
}

export interface Plan extends PlanEvaluado {
  sinAsignar: SinAsignar[];
  /** Las juntadas de visitas que dejaron a una orden tarde (ver `UnionDeVisitas`). Ausente si no hubo ninguna. */
  uniones?: UnionDeVisitas[];
  explicaciones: Explicacion[];
  /** Una orden mayor que el camión se parte en cargas del mismo chofer: aquí, qué partes salieron de cuál. */
  partes: Record<string, string[]>;
  movimientos: number;
  /** `false` = se agotó `maxMovimientos` antes de dejar de mejorar. El plan vale; no es el mejor posible. */
  convergio: boolean;
  version: string;
}
