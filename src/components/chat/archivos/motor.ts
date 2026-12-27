import { porQueNoSeSube } from "@/lib/chat/archivos";
import { ErrorDeChat, type AdjuntoPorEnviar, type CodigoDeError } from "@/lib/chat/contrato";
import { FalloAlPreparar, lesToca, type AccionDeCola, type ArchivoEnCola, type Preparado } from "@/lib/chat/adjuntos-de-pantalla";

/** Quien sube los archivos de una lista, de dos en dos. La lista es de otro: aquí solo se lee y se le mandan acciones. */
export interface PiezasDelMotor {
  /** La lista de AHORA: tiene que verse ya cambiada en cuanto `cambia` vuelve. */
  lee: () => readonly ArchivoEnCola[];
  cambia: (a: AccionDeCola) => void;
  /** Mide, reduce y quita los metadatos. Si lanza, el archivo no se sube. */
  prepara: (a: Pick<Preparado, "blob" | "nombre" | "tipo">) => Promise<Preparado>;
  sube: (a: Preparado) => Promise<AdjuntoPorEnviar>;
}

/** El servidor puede decir además por qué («metadatos», «tipo»): va en un campo «motivo» del error, si viene. */
function comoFalla(e: unknown): { codigo: CodigoDeError; motivo?: string } {
  if (e instanceof FalloAlPreparar) return { codigo: "no-valido", motivo: e.motivo };
  const motivo = (e as { motivo?: unknown } | null)?.motivo;
  return { codigo: e instanceof ErrorDeChat ? e.codigo : "sin-conexion", ...(typeof motivo === "string" ? { motivo } : {}) };
}

export function creaMotor({ lee, cambia, prepara, sube }: PiezasDelMotor) {
  const enMarcha = new Set<string>();
  let vivo = true;
  const busca = (clave: string) => lee().find((x) => x.clave === clave);

  const uno = async (clave: string) => {
    try {
      cambia({ t: "empieza", clave });
      let x = busca(clave);
      if (x?.blob && !x.preparado) {
        const con = await prepara({ blob: x.blob, nombre: x.nombre, tipo: x.tipo });
        if (!vivo) return;
        cambia({ t: "preparado", clave, con });
        x = busca(clave);
      }
      if (!x?.blob) return;   // se quitó mientras se preparaba: no se gasta la subida
      // El tope de verdad, sobre lo que va a subir: una foto enorme ya reducida sí cabe.
      if (porQueNoSeSube({ tipo: x.tipo, tamano: x.blob.size })) throw new ErrorDeChat("no-valido");
      const subido = await sube({ blob: x.blob, nombre: x.nombre, tipo: x.tipo, ancho: x.ancho ?? null, alto: x.alto ?? null });
      if (vivo) cambia({ t: "subido", clave, subido });
    } catch (e) {
      if (vivo) cambia({ t: "falla", clave, ...comoFalla(e) });
    } finally {
      enMarcha.delete(clave);
      empuja();
    }
  };
  /** Pone en marcha a los que les toca. Se puede llamar cuantas veces haga falta. */
  function empuja() {
    if (!vivo) return;
    for (const x of lesToca(lee(), enMarcha)) { enMarcha.add(x.clave); void uno(x.clave); }
  }
  return {
    empuja,
    /** El cuadro se fue: lo que quede a medias ya no toca la lista (puede ser la de otra conversación). */
    para() { vivo = false; },
    sigue() { vivo = true; empuja(); },
  };
}
export type Motor = ReturnType<typeof creaMotor>;
