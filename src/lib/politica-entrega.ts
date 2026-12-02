import { ESTILO_IMPRESION_LIMPIA } from "@/lib/impresion-limpia";

// ============================================================
// «Política de Entrega» de Rodriguez Tile Group (Roberto, 2026-12-02): la hoja que el cliente firma para autorizar
// una entrega adentro de la propiedad. Él: «customer fills out the address so we prevent mistakes like Edinburg but
// was actually Edcouch». Por eso la DIRECCIÓN va SIEMPRE en blanco: la escribe el cliente a mano. Solo se rellena lo
// que ya se sabe y es seguro: fecha de hoy, factura, nombre y teléfono si ya se escribieron.
//
// Un solo diseño con un `modo`: hoy "print" (hoja carta, una página, se imprime con `imprimeDocumento`). Cuando
// haya tabletas, un modo "firma" reutiliza el mismo cuerpo (`cuerpoDePoliticaDeEntrega`) con campos para firmar.
// ============================================================

export type IdiomaDePolitica = "es" | "en";
export type ModoDePolitica = "print";

export interface DatosDePolitica {
  fecha?: string | null;
  nombre?: string | null;
  telefono?: string | null;
  factura?: string | null;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Una línea para escribir a mano, con el valor ya puesto si se sabe. */
const linea = (valor?: string | null, clase = "") =>
  `<span class="linea ${clase}">${valor && valor.trim() ? esc(valor.trim()) : "&nbsp;"}</span>`;

export const TEXTOS_DE_POLITICA = {
  es: {
    titulo: "POLÍTICA DE ENTREGA",
    saludo: "Estimado Cliente:",
    p1: "Las entregas se hacen solamente donde el vehículo pueda accesar. Nuestro personal no está autorizado a bajar los productos a mano ni colocarlos dentro de la casa o de la cochera.",
    p2: "Cualquier entrega adentro de la propiedad se requiere una autorización por escrito firmada por la persona responsable de recibir el material. Esto es con la finalidad de evitar daños en las cocheras y en los “driveways.”",
    subtitulo: "Autorización de Entrega Adentro de la Propiedad",
    fecha: "Fecha", nombre: "Nombre completo", tel: "Tel", factura: "Número de Factura",
    yo: "Yo,",
    autorizo: "autorizo al chofer de Rodriguez Floor & Tile para que ingrese el material adentro de la cochera o que lo deje en el “driveway.” De la misma manera me hago responsable de cualquier daño que suceda al momento de ingresar el material a la cochera o adentro de la propiedad, la cual está ubicada en la siguiente dirección:",
    firma: "Firma de la persona responsable", fechaF: "Fecha",
    impreso: "Nombre impreso de la persona responsable", celular: "Número de celular",
    firmaChofer: "Firma del Chofer", impresoChofer: "Nombre impreso del Chofer",
  },
  en: {
    titulo: "DELIVERY POLICY",
    saludo: "Dear Customer:",
    p1: "Deliveries are made only where the vehicle can access. Our staff is not authorized to unload products by hand or to place them inside the house or the garage.",
    p2: "Any delivery inside the property requires a written authorization signed by the person responsible for receiving the material. This is to prevent damage to garages and driveways.",
    subtitulo: "Authorization for Delivery Inside the Property",
    fecha: "Date", nombre: "Full name", tel: "Phone", factura: "Invoice Number",
    yo: "I,",
    autorizo: "authorize the Rodriguez Floor & Tile driver to bring the material inside the garage or to leave it on the driveway. Likewise, I take responsibility for any damage that occurs while the material is brought into the garage or inside the property, which is located at the following address:",
    firma: "Signature of the responsible person", fechaF: "Date",
    impreso: "Printed name of the responsible person", celular: "Cell phone number",
    firmaChofer: "Driver’s signature", impresoChofer: "Driver’s printed name",
  },
} as const;

/** La fecha de hoy como se escribe a mano: 12/02/2026. */
export function fechaDeHoy(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`;
}

/** El cuerpo de la hoja (sin <html>): lo comparten la impresión y, más adelante, la firma en tableta. */
export function cuerpoDePoliticaDeEntrega(idioma: IdiomaDePolitica, datos: DatosDePolitica, _modo: ModoDePolitica = "print"): string {
  void _modo;
  const T = TEXTOS_DE_POLITICA[idioma];
  const firma = (a: string, b?: string) => `<div class="firmas"><div class="f"><span class="linea"></span>${esc(a)}</div>${b ? `<div class="f c"><span class="linea"></span>${esc(b)}</div>` : '<div class="f c"></div>'}</div>`;
  return `
  <div class="hoja">
    <div class="marca"><div class="logo">RODRIGUEZ</div><div class="logo2">TILE GROUP</div></div>
    <h1>${T.titulo}</h1>
    <p class="saludo">${T.saludo}</p>
    <p>${esc(T.p1)}</p>
    <p>${esc(T.p2)}</p>
    <hr />
    <h2>${esc(T.subtitulo)}</h2>
    <div class="fila">${T.fecha}: ${linea(datos.fecha, "corta")}</div>
    <div class="fila">${T.nombre}: ${linea(datos.nombre, "larga")} ${T.tel}: ${linea(datos.telefono, "media")}</div>
    <div class="fila">${T.factura}: ${linea(datos.factura, "media")}</div>
    <p class="autoriza">${T.yo} ${linea(null, "larga")} ${esc(T.autorizo)}</p>
    <div class="fila"><span class="linea total" data-direccion>&nbsp;</span></div>
    <div class="fila"><span class="linea total" data-direccion>&nbsp;</span></div>
    ${firma(T.firma, T.fechaF)}
    ${firma(T.impreso, T.celular)}
    ${firma(T.firmaChofer, T.fechaF)}
    ${firma(T.impresoChofer)}
  </div>`;
}

export const CSS_DE_POLITICA = `
  @page{size:letter;margin:0}
  *{box-sizing:border-box}
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;background:#fff}
  .hoja{max-width:7.5in;margin:0 auto;padding:.2in .2in;font-size:12pt;line-height:1.4}
  @media print{.hoja{padding:.5in .5in}}
  .marca{text-align:center;margin-bottom:6px}
  .logo{font-family:Georgia,'Times New Roman',serif;font-size:30pt;font-weight:700;letter-spacing:3px;line-height:1}
  .logo2{font-size:11pt;letter-spacing:8px;font-weight:700}
  h1{text-align:center;font-size:18pt;margin:10px 0 10px;letter-spacing:1px}
  h2{text-align:center;font-size:14pt;margin:10px 0 14px}
  p{margin:0 0 10px;text-align:justify}
  .saludo{font-weight:700}
  hr{border:0;border-top:4px solid #111;margin:14px 0}
  .fila{margin:0 0 12px;display:flex;align-items:flex-end;gap:6px;flex-wrap:nowrap}
  .linea{display:inline-block;border-bottom:1px solid #111;min-height:1.3em;padding:0 4px;vertical-align:bottom}
  .corta{width:2in}.media{width:2.2in}.larga{flex:1;min-width:2.6in}.total{flex:1;width:100%}
  .autoriza{margin-top:4px}
  .autoriza .linea{width:2.8in}
  .firmas{display:flex;gap:.4in;margin-top:22px;font-size:10.5pt}
  .firmas .f{flex:2;display:flex;flex-direction:column}.firmas .c{flex:1}
  .firmas .linea{width:100%;margin-bottom:3px}
`;

/** El documento completo, listo para `imprimeDocumento`: se imprime solo al cargar. */
export function htmlDePoliticaDeEntrega(idioma: IdiomaDePolitica, datos: DatosDePolitica, autoImprimir = true): string {
  const T = TEXTOS_DE_POLITICA[idioma];
  return `<!doctype html><html lang="${idioma}"><head><meta charset="utf-8"><title>${T.titulo}</title>
<style>${CSS_DE_POLITICA}</style>${ESTILO_IMPRESION_LIMPIA}</head><body>
${cuerpoDePoliticaDeEntrega(idioma, datos, "print")}
${autoImprimir ? "<script>window.onload=function(){setTimeout(function(){window.print();},200);};</script>" : ""}
</body></html>`;
}
