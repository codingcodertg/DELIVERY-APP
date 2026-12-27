import { planDeReduccion } from "@/lib/chat/archivos";
import { caminoDeSubida, comoJpg, FalloAlPreparar, tipoAlRecodificar, type Preparado } from "@/lib/chat/adjuntos-de-pantalla";
import { estaLimpia, sinMetadatos, tipoReal } from "@/lib/chat/bytes-de-archivo";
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

/** Pinta la foto y la guarda otra vez, ya reducida. null: este equipo no pudo (sin memoria, sin lienzo). */
async function repinta(foto: Abierta, tipo: string): Promise<{ blob: Blob; ancho: number; alto: number } | null> {
  const plan = planDeReduccion(foto.ancho, foto.alto);
  if (!plan) return null;
  const guarda = async (sale: "image/png" | "image/jpeg"): Promise<Blob | null> => {
    const lienzo = document.createElement("canvas");
    lienzo.width = plan.ancho; lienzo.height = plan.alto;
    const c = lienzo.getContext("2d");
    if (!c) return null;
    if (sale === "image/jpeg") { c.fillStyle = "white"; c.fillRect(0, 0, plan.ancho, plan.alto); }   // un JPEG no tiene transparencia: saldría negro
    c.drawImage(foto.dibujo, 0, 0, plan.ancho, plan.alto);
    const nueva = await new Promise<Blob | null>((listo) => lienzo.toBlob(listo, sale, CALIDAD));
    lienzo.width = lienzo.height = 0;   // suelta la memoria ya: en un teléfono, varias fotos seguidas la llenan
    return nueva?.type === sale ? nueva : null;
  };
  try {
    let blob = await guarda(tipoAlRecodificar(tipo, plan.reduce));
    if (blob?.type === "image/png" && blob.size > TAMANO_MAXIMO_DE_ARCHIVO) blob = await guarda("image/jpeg");
    return blob && { blob, ancho: plan.ancho, alto: plan.alto };
  } catch { return null; }
}

/** La única puerta de salida de una foto: o sus bytes, revisados, no llevan nada de más, o no sale. */
async function soloLimpia(foto: Preparado): Promise<Preparado> {
  const bytes = new Uint8Array(await foto.blob.arrayBuffer());
  if (estaLimpia(bytes, foto.tipo)) return foto;
  const limpia = sinMetadatos(bytes, foto.tipo);
  if (!limpia) throw new FalloAlPreparar("no-se-puede-limpiar");
  return { ...foto, blob: new Blob([limpia as BlobPart], { type: foto.tipo }) };
}

/**
 * Antes de subir. PRIVACIDAD: una foto puede llevar dentro el lugar donde se tomó, así que ninguna sube como vino. Si se puede
 * abrir, se vuelve a guardar (y se reduce si pasa de 2000 px); si no, se le quitan los metadatos a sus propios bytes. En los dos
 * casos lo que va a salir se revisa (hay navegadores que al guardar añaden los suyos). Si algo no se puede asegurar, LANZA
 * FalloAlPreparar y no se sube. Qué camino toma cada una lo decide caminoDeSubida.
 */
export async function preparaArchivo(a: Pick<Preparado, "blob" | "nombre" | "tipo">): Promise<Preparado> {
  const igual: Preparado = { blob: a.blob, nombre: a.nombre, tipo: a.tipo, ancho: null, alto: null };
  if (!a.tipo.startsWith("image/")) return igual;
  const real = tipoReal(new Uint8Array(await a.blob.slice(0, 256).arrayBuffer()));
  const foto = await abre(a.blob);
  try {
    let camino = caminoDeSubida({ tipo: a.tipo, real, se_abre: !!foto });
    if (camino === "lienzo" && foto) {
      const nueva = await repinta(foto, a.tipo);
      if (nueva) {
        const tipo = nueva.blob.type;
        return await soloLimpia({ ...nueva, tipo, nombre: tipo === "image/jpeg" && a.tipo !== "image/jpeg" ? comoJpg(a.nombre) : a.nombre });
      }
      camino = caminoDeSubida({ tipo: a.tipo, real, se_abre: true, lienzo_fallo: true });
    }
    if (camino === "formato-de-iphone") throw new FalloAlPreparar("formato-de-iphone");
    // Una clase de imagen que nadie esperaba tampoco pasa: soloLimpia no sabe recorrerla. Un HEIC, lo mismo.
    return await soloLimpia({ ...igual, ancho: foto?.ancho ?? null, alto: foto?.alto ?? null });
  } finally { foto?.suelta(); }
}
