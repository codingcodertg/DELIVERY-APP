// El almuerzo que se quedó sin regreso (revisión de nómina del 2026-12-22).
//
// Cuando el turno se cierra sin la persona (el corte de las 8 PM, o un gerente que le marca la salida), su almuerzo abierto
// se cierra a esa misma hora y queda marcado «revisar». No se inventa cuánto duró: se paga solo lo que consta, hasta que
// empezó el almuerzo, y lo de después espera a que un gerente ponga el regreso. La marca vive en la nota de la propia
// pausa (la lee `attachLunch`) y se repite en la nota del turno, que es lo que sale en los archivos.

/** La marca. Texto fijo en inglés, como las demás notas que deja el sistema; las pantallas la traducen. */
export const REVISAR_COMIDA = "Review lunch — return not punched";

/** La nota con la marca, sin repetirla. */
export function conMarcaDeRevisar(nota: string | null | undefined): string {
  const n = nota?.trim() ?? "";
  return n.includes(REVISAR_COMIDA) ? n : [n, REVISAR_COMIDA].filter(Boolean).join(" · ");
}

/** La nota sin la marca (lo que alguien escribió); null si no queda nada. */
export function sinMarcaDeRevisar(nota: string | null | undefined): string | null {
  return (nota ?? "").split(REVISAR_COMIDA).map((p) => p.replace(/^[\s·]+|[\s·]+$/g, "")).filter(Boolean).join(" · ") || null;
}

/** ¿Le falta el regreso a esta pausa? Sigue abierta, o la cerró el sistema y nadie la ha corregido. */
export function faltaElRegreso(p: { returned_at: string | null; note?: string | null }): boolean {
  return !p.returned_at || !!p.note?.includes(REVISAR_COMIDA);
}

/** El regreso que se guarda al cerrar el turno: la hora del cierre, y nunca antes de que empezara el almuerzo. */
export function regresoAlCerrar(empezo: string, cierre: string): string {
  return Date.parse(empezo) > Date.parse(cierre) ? empezo : cierre;
}

// Lo que las acciones responden cuando no se puede seguir. Las pantallas lo traducen con `claveDeAviso`.
export const NO_SE_LEYO = "Could not read the punches or the lunch breaks, so no hours are shown. Try again." as const;
export const COMIDA_SIN_REGRESO = "This shift has a lunch with no return. Enter when it ended, or mark that there was no lunch." as const;

/** La clave de i18n de un aviso de estas acciones; null si es otro mensaje (se enseña tal cual). */
export function claveDeAviso(mensaje: string | null | undefined): "nomina.noSeLeyo" | "nomina.comidaSinRegreso" | null {
  if (mensaje === NO_SE_LEYO) return "nomina.noSeLeyo";
  if (mensaje === COMIDA_SIN_REGRESO) return "nomina.comidaSinRegreso";
  return null;
}
