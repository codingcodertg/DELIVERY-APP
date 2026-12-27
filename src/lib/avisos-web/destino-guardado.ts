import { queHaceEstaPestana, rutaDelAviso } from "./estado";

/**
 * El respaldo de tocar un aviso. En un iPhone el sistema puede traer la app al frente sin llevarla a la pantalla que se pidió
 * (WebKit 263687 y 268797, abiertos), y una página congelada no contesta al worker. Por eso `public/avisos-sw.js` apunta a
 * dónde iba el toque, y la página lo mira al arrancar y al ponerse delante. No es solo de iPhone: vale en cualquier navegador.
 *
 * Un solo uso, dos minutos, y solo para la persona a la que se mandó el aviso. La ruta se vuelve a mirar aquí.
 */
export interface DestinoGuardado { ruta: string; para: string; t: number }
export const DESTINO_VALE_MS = 2 * 60_000;
/** Al ponerse delante, cuándo se mira: iOS puede enseñar la página antes de que el worker haya apuntado nada. */
export const MIRADAS_MS = [300, 1200, 3000];
/** Pantallas de paso: ellas mismas llevan a otra. Al cambiar de ruta se vuelve a mirar. */
const DE_PASO = /^\/(login|entrar|auth)(\/|$)/;

export type QueHacer = "borra" | "espera" | { ve: string };
export function queHacerCon(g: DestinoGuardado, p: {
  ahora: number;
  /** Quién está dentro. `null`: nadie. `undefined`: no se pudo saber. */
  quien: string | null | undefined;
  aqui: { origin: string; pathname: string; search: string };
  /** La dirección con la que cargó esta página, y cuándo. */
  carga: { url: string; t: number };
  libre: boolean;
}): QueHacer {
  const edad = p.ahora - g.t;
  if (!(edad >= 0 && edad <= DESTINO_VALE_MS)) return "borra";
  const ruta = rutaDelAviso(g.ruta, p.aqui.origin);
  if (ruta === "/") return "borra";
  if (queHaceEstaPestana(ruta, p.aqui, false) === "exacta") return "borra";
  if (p.carga.t >= g.t && rutaDelAviso(p.carga.url, p.aqui.origin) === ruta) return "borra";  // esta ventana la abrió el toque
  if (!p.quien) return "espera";
  if (p.quien !== g.para) return "borra";
  return p.libre && !DE_PASO.test(p.aqui.pathname) ? { ve: ruta } : "espera";
}

// ---- Dónde se guarda: IndexedDB, lo único que comparten la página y el worker sin abrir una caché. Mismos nombres en avisos-sw.js.
const BASE = "rtg-avisos", TABLA = "toque", CLAVE = "ultimo";
const esDestino = (x: unknown): x is DestinoGuardado => {
  const g = x as Partial<DestinoGuardado> | null | undefined;
  return !!g && typeof g.ruta === "string" && typeof g.para === "string" && typeof g.t === "number";
};

/** Una transacción. Nunca lanza: sin IndexedDB no hay respaldo, y todo lo demás sigue igual. */
function enLaBase<T>(modo: IDBTransactionMode, hace: (t: IDBObjectStore, pon: (v: T) => void) => void, siNo: T): Promise<T> {
  return new Promise((listo) => {
    try {
      const a = indexedDB.open(BASE, 1);
      a.onupgradeneeded = () => { a.result.createObjectStore(TABLA); };
      a.onerror = a.onblocked = () => listo(siNo);
      a.onsuccess = () => {
        let sale = siNo;
        const acaba = (v: T) => { a.result.close(); listo(v); };
        try {
          const tx = a.result.transaction(TABLA, modo);
          tx.oncomplete = () => acaba(sale);
          tx.onerror = tx.onabort = () => acaba(siNo);
          hace(tx.objectStore(TABLA), (v) => { sale = v; });
        } catch { acaba(siNo); }
      };
    } catch { listo(siNo); }
  });
}
export const leeDestino = (): Promise<DestinoGuardado | null> => enLaBase<DestinoGuardado | null>("readonly", (t, pon) => {
  const r = t.get(CLAVE);
  r.onsuccess = () => pon(esDestino(r.result) ? r.result : null);
}, null);
/** Lo quita si sigue siendo ese. `true` solo para quien lo quitó: con dos pestañas delante, va una. */
export const tomaDestino = (g: DestinoGuardado): Promise<boolean> => enLaBase<boolean>("readwrite", (t, pon) => {
  const r = t.get(CLAVE);
  r.onsuccess = () => { if (esDestino(r.result) && r.result.t === g.t && r.result.ruta === g.ruta) { t.delete(CLAVE); pon(true); } };
}, false);
