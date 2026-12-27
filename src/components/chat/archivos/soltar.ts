/** ¿Lo que se arrastra son archivos? (y no un trozo de texto) */
export const traeArchivos = (e: Pick<DragEvent, "dataTransfer">): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/**
 * Soltar un archivo donde nadie lo recoge haría que el navegador lo abriera ENCIMA del chat, y se perdería lo escrito. Pasa
 * también donde no hay cuadro de escribir (una archivada, un canal de anuncios), así que no puede depender del botón de adjuntar:
 * se escucha una vez, al cargar esta pieza, y solo actúa dentro del chat y si nadie lo recogió antes.
 */
export function noLoAbras(e: DragEvent): void {
  if (e.defaultPrevented || !traeArchivos(e) || !(e.target as Element | null)?.closest?.(".chat-marco")) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "none";
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("dragover", noLoAbras);
  window.addEventListener("drop", noLoAbras);
}
