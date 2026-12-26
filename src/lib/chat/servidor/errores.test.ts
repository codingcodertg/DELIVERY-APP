import { expect, it } from "vitest";
import { traduceError } from "./errores";

it.each([
  ["42501", "chat: no eres miembro", "sin-permiso", 403],
  ["42501", "chat: falta aceptar el aviso", "falta-aviso", 403],
  ["42501", "chat: no disponible para esta cuenta", "no-disponible", 403],
  ["42501", "chat: no disponible dentro de la sesion de otra persona", "no-disponible", 403],
  ["22023", "chat: conversacion archivada", "no-valido", 400],
  ["23514", "", "no-valido", 400],
  ["22P02", "", "no-valido", 400],
  ["23505", "", "ya-existe", 409],
  ["54000", "chat: demasiados mensajes seguidos", "muy-seguido", 429],
  ["42883", "", "no-disponible", 404],
  ["42P01", "", "no-disponible", 404],
  ["PGRST202", "", "no-disponible", 404],
  ["PGRST205", "", "no-disponible", 404],
  ["XX000", "algo interno", "sin-conexion", 500],
  ["", "TypeError: Failed to fetch", "sin-conexion", 500],
  ["toString", "", "sin-conexion", 500],
])("%s «%s» → %s", (code, message, codigo, estado) => {
  const t = traduceError({ code, message });
  expect(t).toMatchObject({ codigo, estado });
  if (message) expect(t.error).not.toContain(message);
});
it("sin error que leer", () => expect(traduceError(null).codigo).toBe("sin-conexion"));
