/**
 * Las reglas del validador (`route-engine/validador.ts`) dichas para una persona. La nota de una ruta guarda las CLAVES
 * («#7034: orden_mayor_que_el_camion»); aquí se traducen al enseñarla, así que las notas ya guardadas también se leen bien.
 */
export const REGLAS_EN_PALABRAS: Readonly<Record<string, { en: string; es: string }>> = {
  entrega_sin_recogida: { en: "a delivery has no pickup before it", es: "una entrega no tiene su recogida antes" },
  recogida_sin_entrega: { en: "a pickup has no delivery after it", es: "una recogida no tiene su entrega después" },
  parada_repetida: { en: "the same stop is on the route twice", es: "la misma parada está dos veces en la ruta" },
  recogida_de_mas: { en: "it picks up something already on the truck", es: "recoge algo que ya va en el camión" },
  carga_antes_de_descarga: { en: "at a store it loads before unloading", es: "en una tienda carga antes de descargar" },
  recoge_llevando_para_esa_tienda: { en: "it picks up at a store without first dropping what it carries for that store", es: "recoge en una tienda sin dejar antes lo que lleva para ella" },
  regreso_a_la_misma_tienda: { en: "it goes back to a store it already visited", es: "vuelve a una tienda donde ya estuvo" },
  sobre_capacidad: { en: "the truck would go over its capacity", es: "el camión se pasaría de su capacidad" },
  orden_mayor_que_el_camion: { en: "the order is bigger than the truck", es: "la orden es más grande que el camión" },
  descarga_de_lo_que_no_va_a_bordo: { en: "it delivers something before picking it up", es: "entrega algo antes de recogerlo" },
  parada_hecha_movida: { en: "a finished stop would move", es: "se movería una parada ya hecha" },
  parada_hecha_ausente: { en: "a finished stop is missing", es: "falta una parada ya hecha" },
  fuera_de_ventana_estrecha: { en: "it arrives late to a strict window", es: "llega tarde a una ventana estricta" },
  llegadas_no_cuadran: { en: "the arrival times don't match the stops", es: "las llegadas no cuadran con las paradas" },
  orden_saltada: { en: "an assigned order is not on the route", es: "una orden asignada no está en la ruta" },
  parada_sin_punto: { en: "a stop has no map pin", es: "una parada no tiene punto en el mapa" },
  orden_desconocida: { en: "a stop belongs to an unknown order", es: "una parada es de una orden desconocida" },
  dia_cambiado: { en: "assigned but not placed: the day was changed before it finished", es: "asignada pero sin colocar: se cambió de día antes de terminar" },
  tras_su_paso_a: { en: "it goes after its relay step A", es: "va detrás de su paso A del relevo" },
  delante_de_su_paso_b: { en: "placed right before its relay step B instead", es: "puesta justo delante de su paso B del relevo" },
  paso_b_antes_del_a: { en: "a relay's step B would be picked up before its step A arrives", es: "el paso B de un relevo se recogería antes de que llegue su paso A" },
  sin_punto: { en: "an order has no map pin", es: "una orden no tiene punto en el mapa" },
};

/** Una nota guardada, con sus claves dichas en palabras. Lo que no es una clave (un número de orden, un aviso) se queda igual. */
export function notaEnPalabras(nota: string | null | undefined, idioma: "en" | "es"): string {
  return (nota ?? "").replace(/[a-z]+(?:_[a-z]+)+/g, (k) => REGLAS_EN_PALABRAS[k]?.[idioma] ?? k);
}
