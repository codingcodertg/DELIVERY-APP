// Un order_event que no se pudo escribir (bug de «Dejar en tienda», 412): logEvent ignoraba el error y el historial
// perdía la entrada sin que nadie lo supiera. Ahora se reporta, sin romper el flujo que lo llamó (la escritura
// principal ya quedó; logEvent corre con `void` y desde el vaciador del outbox).
//
// Puro: decide qué hacer con el error. Una etapa repetida («repetido», check_violation del trigger
// order_events_sello_del_servidor) es lo normal cuando el outbox reintenta algo que ya entró: va a consola, sin aviso.

export interface ErrorDeEvento { message: string; code?: string | null }

export function esEventoRepetido(error: ErrorDeEvento): boolean {
  return /repetido/i.test(error.message);
}

/** El aviso para la persona, o null si basta con la consola. */
export function avisoDeEventoFallido(error: ErrorDeEvento, lang: "en" | "es"): string | null {
  if (esEventoRepetido(error)) return null;
  return lang === "es"
    ? "El cambio se guardó, pero no quedó en el historial de la orden. Avise a logística."
    : "The change was saved, but it didn't make it into the order history. Let logistics know.";
}
