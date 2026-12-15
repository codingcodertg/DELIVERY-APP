import { randomInt } from "node:crypto";

// SOLO SERVIDOR: usa `randomInt` de `node:crypto` (criptográfico). La regla de la contraseña vive en `contrasena-regla.ts`.

const ADJETIVOS = ["Swift", "Bright", "Bold", "Calm", "Sharp", "Quick", "Solid", "Prime", "Brave", "Clear"] as const;
const SUSTANTIVOS = ["Puma", "Falcon", "Cedar", "River", "Delta", "Comet", "Harbor", "Summit", "Maple", "Forest"] as const;
/** Letras sin las que se confunden al leerlas por teléfono (sin i, l, o). */
const LETRAS_SIN_CONFUSION = "abcdefghjkmnpqrstuvwxyz";

function elegir<T>(a: readonly T[]): T {
  return a[randomInt(a.length)];
}

/**
 * Una contraseña temporal que se puede leer por teléfono: `Palabra-Palabra-1234-abcde-fghjk` (p. ej. `Swift-Puma-4821-kqmtv-pradx`).
 * Cumple la regla de `contrasena-regla.ts` (mínimo 8 caracteres; esta lleva más de 20, con letras y cifras) y sale de `randomInt`, que es
 * criptográfico; antes salía de `Math.random`.
 */
export function generaContrasenaTemporal(): string {
  const cifras = String(randomInt(1000, 10000));
  // Auditoría 2026-12-14 (F-f4f63e334e): 10 letras al final (dos grupos de 5) en vez de 2: de ~25 a ~65 bits.
  const letras = (n: number) => Array.from({ length: n }, () => elegir([...LETRAS_SIN_CONFUSION])).join("");
  const sufijo = `${letras(5)}-${letras(5)}`;
  return `${elegir(ADJETIVOS)}-${elegir(SUSTANTIVOS)}-${cifras}-${sufijo}`;
}
