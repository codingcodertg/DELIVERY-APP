/**
 * Guarda en un Map que vive en el módulo sin dejarlo crecer: pasado `max`, sale lo que lleva más tiempo sin escribirse. Para
 * recuerdos que se pueden volver a calcular; perder uno solo cuesta otra lectura.
 */
export function guardaAcotado<K, V>(mapa: Map<K, V>, clave: K, valor: V, max: number): void {
  mapa.delete(clave);
  mapa.set(clave, valor);
  while (mapa.size > max) mapa.delete(mapa.keys().next().value as K);
}
