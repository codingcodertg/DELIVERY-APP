/**
 * Las claves de lo escrito y sin enviar del chat (estado/guardado.ts), y cómo borrarlas. Aparte y SIN importar nada: lo usa también
 * la pantalla de entrada, que no tiene por qué cargar el chat.
 */
export interface Almacen {
  readonly length: number;
  key(i: number): string | null;
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

/** Sin la versión: al borrar se va también lo que dejara una versión anterior. */
export const PREFIJO = "ifloor-chat:escrito:";
export const claveDe = (yo: string): string => PREFIJO + "v1:" + yo;

function borra(almacen: Almacen | null, sobra: (clave: string) => boolean) {
  try {
    if (!almacen) return;
    const claves = Array.from({ length: almacen.length }, (_, i) => almacen.key(i)).filter((k) => k !== null && k.startsWith(PREFIJO) && sobra(k)) as string[];
    for (const k of claves) almacen.removeItem(k);
  } catch { /* sin almacén */ }
}
/** Entró esta persona al chat: lo que otra dejara en esta pestaña se va. */
export const borraLoDeOtros = (almacen: Almacen | null, yo: string): void => borra(almacen, (k) => k !== claveDe(yo));
/** Lo llama la pantalla de entrada: por ahí pasa toda salida. */
export const olvidaTodo = (almacen: Almacen | null): void => borra(almacen, () => true);
