// ============================================================
// D-NEXT: QUÉ NÚMERO nombra una orden, en un solo sitio.
//
// El dueño, 2026-12-08 (orden FY540, Intertienda sin factura y con PO 17263, que en «Sin asignar» salía como «#FY540»):
// «¿por qué en esa orden no aparece el PO? Te había dicho la jerarquía: invoice, y si no PO, y si no ID; de verdad el ID
// no me importa».
//
// La jerarquía:
//   1. La FACTURA (`invoice_num`; si está vacía, la primera de `invoices_extra`).
//   2. Sin factura, el PO (`po2`, el único campo de PO de `deliveries`), enseñado como «PO 17263».
//   3. Sin ninguno de los dos, el código de la orden, «#FY540».
//
// Antes cada etiquetador decidía por su cuenta (`facturaYId`, `etiquetaDeOrden`, `nombreDeLaOrden`,
// `textoQueAbreLaOrden`, la foto de la ruta, «Mi ruta», Llegadas…) y todos saltaban de la factura al ID. Ahora todos
// pasan por `numeroDeLaOrden`.
//
// `po2` es OBLIGATORIO en el tipo de entrada a propósito: una pantalla cuya fila no traiga el PO no compila, en vez de
// seguir enseñando el ID sin que nadie se entere.
//
// Puro: sin React, sin base y sin importar `utils` (para no hacer un ciclo).
// ============================================================

import { esPasoDeRelevo, numeroConLetra } from "./relevo-etiqueta";
import { facturaDeLaDevolucion } from "./devolucion-etiqueta";

export interface OrdenConNumero {
  invoice_num?: string | null;
  invoices_extra?: readonly (string | null)[] | null;
  /** El PO. Obligatorio (aunque sea `null`): ver arriba. */
  po2: string | null | undefined;
  order_code?: string | null;
  order_no?: number | null;
  order_suffix?: string | null;
  relay_step?: number | null;
  /** 440: una devolución se nombra «DE-<factura de la original>», guardada en ella. */
  devolucion_num?: number | null;
  devolucion_factura?: string | null;
}

export type TipoDeNumero = "factura" | "po" | "id";

export interface NumeroDeLaOrden {
  tipo: TipoDeNumero;
  /** Lo que se enseña: «172636», «PO 17263» o «#FY540». */
  texto: string;
  /** Las facturas, limpias y sin repetir (vacío si no hay). */
  facturas: string[];
  /** El PO limpio (sin un «PO» delante que alguien haya escrito), o null. */
  po: string | null;
  /** El código de la orden con su letra («FY540», «FA100a», «Tr-FA100-a»), sin «#». Vacío si no hay ni número. */
  codigo: string;
}

const limpia = (x: string | null | undefined): string => (x ?? "").trim();

/** El PO limpio: «PO# 123» y «po 123» quedan en «123», para no enseñar «PO PO 123». */
export function poLimpio(po: string | null | undefined): string | null {
  const t = limpia(po).replace(/^p\.?o\.?\s*[#:-]?\s*/i, "").trim();
  return t || null;
}

function facturasDe(d: OrdenConNumero): string[] {
  const salida: string[] = [];
  const vistas = new Set<string>();
  for (const bruta of [d.invoice_num, ...(d.invoices_extra ?? [])]) {
    const t = limpia(bruta);
    const k = t.toLowerCase();
    if (!t || vistas.has(k)) continue;
    vistas.add(k);
    salida.push(t);
  }
  return salida;
}

/**
 * El número que nombra la orden. `todasLasFacturas`: con varias facturas, las enseña todas («177966, 177987»), como la
 * hoja de carga y «Mi ruta»; sin él, la principal tal cual está escrita.
 */
export function numeroDeLaOrden(d: OrdenConNumero, opciones: { todasLasFacturas?: boolean } = {}): NumeroDeLaOrden {
  const base = limpia(d.order_code) || (d.order_no != null ? String(d.order_no) : "");
  const codigo = base ? numeroConLetra(base, d) : "";
  const facturas = facturasDe(d);
  const po = poLimpio(d.po2);
  const devuelta = facturaDeLaDevolucion(d);
  if (devuelta) {
    const texto = numeroConLetra(devuelta, d);
    return { tipo: "factura", texto, facturas: [texto], po, codigo };
  }
  if (facturas.length) {
    const principal = limpia(d.invoice_num) || facturas[0];
    const texto = esPasoDeRelevo(d) ? numeroConLetra(facturas[0], d) : opciones.todasLasFacturas ? facturas.join(", ") : principal;
    return { tipo: "factura", texto, facturas, po, codigo };
  }
  if (po) return { tipo: "po", texto: `PO ${po}`, facturas, po, codigo };
  return { tipo: "id", texto: codigo ? `#${codigo}` : "—", facturas, po, codigo };
}
