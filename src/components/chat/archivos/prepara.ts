import { planDeReduccion } from "@/lib/chat/archivos";
import { comoJpg, seRecodifica, tipoAlRecodificar, type Preparado } from "@/lib/chat/adjuntos-de-pantalla";
import { TAMANO_MAXIMO_DE_ARCHIVO } from "@/lib/chat/contrato";

const CALIDAD = 0.85;
interface Abierta { ancho: number; alto: number; dibujo: CanvasImageSource; suelta: () => void }

/** Abre una foto con el giro de la cámara ya aplicado (el giro es un metadato más, y se va con ellos). null: no sabe abrirla. */
async function abre(blob: Blob): Promise<Abierta | null> {
  try {
    const b = await createImageBitmap(blob, { imageOrientation: "from-image" });
    return { ancho: b.width, alto: b.height, dibujo: b, suelta: () => b.close() };
  } catch { /* un navegador viejo no admite la opción, o no abre este tipo así: se prueba con un <img>, que también gira */ }
  const url = URL.createObjectURL(blob);
  try {
    const foto = new Image();
    foto.src = url;
    await foto.decode();
    return { ancho: foto.naturalWidth, alto: foto.naturalHeight, dibujo: foto, suelta: () => URL.revokeObjectURL(url) };
  } catch { URL.revokeObjectURL(url); return null; }
}

/**
 * Antes de subir una foto. PRIVACIDAD: toda foto que el navegador sepa abrir pasa por el lienzo, aunque no haga falta
 * reducirla, para que suba sin metadatos (pueden llevar el lugar donde se tomó). Si pasa de 2000 px de lado, además se reduce.
 * Un GIF solo se mide. Lo que no se puede abrir (HEIC en una computadora) sube tal cual y sin medidas.
 *
 * Si la foto se abrió pero no se pudo volver a guardar, LANZA: no se sube la original a escondidas con sus metadatos.
 */
export async function preparaArchivo(a: Pick<Preparado, "blob" | "nombre" | "tipo">): Promise<Preparado> {
  const igual: Preparado = { blob: a.blob, nombre: a.nombre, tipo: a.tipo, ancho: null, alto: null };
  if (!a.tipo.startsWith("image/")) return igual;
  const foto = await abre(a.blob);
  if (!foto) return igual;
  try {
    if (!seRecodifica(a.tipo)) return { ...igual, ancho: foto.ancho, alto: foto.alto };
    const plan = planDeReduccion(foto.ancho, foto.alto);
    if (!plan) throw new Error("foto sin medidas");
    const guarda = async (tipo: "image/png" | "image/jpeg") => {
      const lienzo = document.createElement("canvas");
      lienzo.width = plan.ancho; lienzo.height = plan.alto;
      const c = lienzo.getContext("2d");
      if (!c) throw new Error("sin lienzo");
      if (tipo === "image/jpeg") { c.fillStyle = "white"; c.fillRect(0, 0, plan.ancho, plan.alto); }   // un JPEG no tiene transparencia: saldría negro
      c.drawImage(foto.dibujo, 0, 0, plan.ancho, plan.alto);
      const nueva = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, tipo, CALIDAD));
      lienzo.width = lienzo.height = 0;   // suelta la memoria ya: en un teléfono, varias fotos seguidas la llenan
      if (!nueva || nueva.type !== tipo) throw new Error("la foto no se pudo guardar");
      return nueva;
    };
    let nueva = await guarda(tipoAlRecodificar(a.tipo, plan.reduce));
    if (nueva.type === "image/png" && nueva.size > TAMANO_MAXIMO_DE_ARCHIVO) nueva = await guarda("image/jpeg");
    return { blob: nueva, nombre: nueva.type === "image/jpeg" && a.tipo !== "image/jpeg" ? comoJpg(a.nombre) : a.nombre, tipo: nueva.type, ancho: plan.ancho, alto: plan.alto };
  } finally { foto.suelta(); }
}
