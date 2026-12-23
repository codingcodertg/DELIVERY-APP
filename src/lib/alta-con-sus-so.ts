import type { Delivery, NamedLocation } from "./types";
import type { Bilingue, PestanaSO } from "./formulario-nuevo-borrador";
import { escrituraSinFactura } from "./factura-obligatoria";
import { normalizaLugar } from "./order-endpoints";
import { escrituraQueNoVaANingunSitio } from "./order-sites";
import { escrituraSinTienda, type OrderTypeRules } from "./required";

/**
 * El alta de una Customer Sales Order: la factura y sus SO, todas o ninguna.
 *
 * Una persona eligió en la SO como «Vendido desde» su propia tienda, que es a donde llega el material. La guarda de D-276
 * la rechazaba, pero DESPUÉS de crear la factura, y el aviso final («No se pudieron crear las órdenes de venta») tapaba el
 * motivo: lo intentó siete veces sin saber qué corregir. Por eso aquí se revisa ANTES de escribir, con las MISMAS guardas
 * que `addDelivery` y sobre las mismas filas, y se dice qué SO, qué campo y qué hacer.
 */

/** Por qué una SO no se podría crear, y el campo que la persona puede cambiar para arreglarlo. */
export type ProblemaDeSO = Bilingue & {
  /** Su pestaña, desde 0. */
  indice: number;
  campo: keyof PestanaSO;
  /** Verdadero: se contradice (se dice ya al elegir). Falso: le falta algo (se dice al enviar). */
  choque: boolean;
};

const mismo = (a: unknown, b: unknown) => normalizaLugar(a as string) === normalizaLugar(b as string);

/** Las guardas de `addDelivery` sobre cada SO, como si se fuera a crear ya enviada. Vacío = pasan todas. */
export function problemasDeLasSO(ventas: readonly Partial<Delivery>[], reglas: OrderTypeRules, tiendas: NamedLocation[]): ProblemaDeSO[] {
  return ventas.flatMap((venta, indice) => {
    const fila: Partial<Delivery> = { ...venta, stage: "pending" };
    const destino = fila.delivery_name ?? "";
    const vistos = new Set<string>();
    return [
      ...escrituraQueNoVaANingunSitio(undefined, fila, reglas, tiendas),
      ...escrituraSinFactura(undefined, fila, reglas),
      ...escrituraSinTienda(undefined, fila, reglas),
    ].map((m): ProblemaDeSO => {
      if (m.conflict && m.key === "store") {
        return {
          indice, campo: "store", choque: true,
          en: `"Store sold from" can't be ${fila.store}, because the material goes to ${destino}. Choose the store that is selling it to you.`,
          es: `"Vendido desde" no puede ser ${fila.store}, porque el material va a ${destino}. Elija la tienda que se lo vende.`,
        };
      }
      // El destino de una SO es automático: lo que la persona puede cambiar es la recogida.
      if (m.conflict && m.key === "delivery_address") {
        return mismo(fila.pickup_name, destino)
          ? {
            indice, campo: "pickup_name", choque: true,
            en: `"Pickup warehouse" can't be ${fila.pickup_name}, because the material goes to ${destino}. Choose the store where it is picked up.`,
            es: `"Almacén de recolección" no puede ser ${fila.pickup_name}, porque el material va a ${destino}. Elija la tienda donde se recoge.`,
          }
          : {
            indice, campo: "pickup_address", choque: true,
            en: `"Pickup Address" is the same address the material goes to (${destino}). Enter the address where it is picked up.`,
            es: `"Dirección de recolección" es la misma dirección a la que va el material (${destino}). Ponga la dirección donde se recoge.`,
          };
      }
      const campo: keyof PestanaSO = m.key === "invoice_num" ? "invoice_num" : "store";
      return { indice, campo, choque: !!m.conflict, en: m.conflict ? m.en : `Missing: ${m.en}`, es: m.conflict ? m.es : `Falta: ${m.es}` };
    }).filter((p) => !vistos.has(p.campo) && !!vistos.add(p.campo));
  });
}

/** El aviso de enviar: cada problema con el nombre de su SO. */
export function avisoDeProblemas(problemas: readonly ProblemaDeSO[], lang: "en" | "es"): string {
  return problemas.map((p) => `SO${p.indice + 1}: ${p[lang]}`).join("\n");
}

/** Añade el motivo de verdad a un aviso, sin el «Error: » o «No se guardó: » con el que lo empieza el proveedor. */
export function conSuMotivo(aviso: string, motivo: string | null, lang: "en" | "es"): string {
  const m = (motivo ?? "").replace(/^(Error:|(No se guardó|Not saved)(:| —))\s*/i, "").trim();
  return m ? `${aviso}\n${lang === "es" ? "Motivo" : "Reason"}: ${m}` : aviso;
}

/** El aviso cuando una SO falló al crearse por algo que no se podía saber antes (red, base). */
export function avisoDeSOFallida(r: { indice: number; motivo: string | null; deshecho: boolean }, numero: string | number, lang: "en" | "es"): string {
  const so = `SO${r.indice + 1}`;
  const base = lang === "es"
    ? `No se pudo crear la ${so}. ` + (r.deshecho ? "No se guardó nada." : `Una parte de la orden #${numero} quedó guardada y no se pudo borrar: avise a la oficina.`)
    : `Could not create ${so}. ` + (r.deshecho ? "Nothing was saved." : `Part of order #${numero} stayed saved and could not be deleted: tell the office.`);
  return conSuMotivo(base, r.motivo, lang);
}

export type ResultadoDelAlta =
  | { tipo: "rechazada"; problemas: ProblemaDeSO[] }
  | { tipo: "sin-factura" }
  | { tipo: "so-fallida"; madre: Delivery; indice: number; motivo: string | null; deshecho: boolean }
  | { tipo: "creada"; madre: Delivery; filasSO: Delivery[] };

/**
 * Revisa todas las SO y solo entonces escribe: la factura y después cada SO. Si una SO falla se borra lo creado, y el
 * motivo que dio `addDelivery` vuelve a quien llama en vez de perderse.
 */
export async function creaFacturaConSusSO(p: {
  ventas: readonly Partial<Delivery>[];
  reglas: OrderTypeRules;
  tiendas: NamedLocation[];
  crearFactura: () => Promise<Delivery | null>;
  crearSO: (venta: Partial<Delivery>, madre: Delivery, alFallar: (motivo: string) => void) => Promise<Delivery | null>;
  borrar: (id: string) => Promise<boolean>;
}): Promise<ResultadoDelAlta> {
  const problemas = problemasDeLasSO(p.ventas, p.reglas, p.tiendas);
  if (problemas.length) return { tipo: "rechazada", problemas };
  const madre = await p.crearFactura();
  if (!madre) return { tipo: "sin-factura" };
  const filasSO: Delivery[] = [];
  for (const [indice, venta] of p.ventas.entries()) {
    let motivo: string | null = null;
    const fila = await p.crearSO(venta, madre, (m) => { motivo = m; });
    if (!fila) {
      let deshecho = true;
      for (const id of [...filasSO.map((x) => x.id), madre.id]) deshecho = (await p.borrar(id)) && deshecho;
      return { tipo: "so-fallida", madre, indice, motivo, deshecho };
    }
    filasSO.push(fila);
  }
  return { tipo: "creada", madre, filasSO };
}
