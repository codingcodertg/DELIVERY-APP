import { expect, it } from "vitest";
import { codigoDelAlmacen, traduceError } from "./errores";

it.each([
  ["42501", "chat: no eres miembro", "sin-permiso", 403],
  ["42501", "chat: falta aceptar el aviso", "falta-aviso", 403],
  ["42501", "chat: no disponible para esta cuenta", "no-disponible", 403],
  ["42501", "chat: no disponible dentro de la sesion de otra persona", "no-disponible", 403],
  ["22023", "chat: conversacion archivada", "no-valido", 400],
  ["22023", "chat: demasiadas reacciones distintas", "no-valido", 400],
  ["42501", "chat: el archivo no esta subido por ti", "sin-permiso", 403],
  ["42501", "chat: ese hilo no se puede leer", "sin-permiso", 403],
  ["55000", "chat: abre primero la conversacion", "sin-conexion", 500],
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

it.each([
  [{ status: 400, statusCode: "404" }, "sin-permiso"], [{ status: 400, statusCode: "403" }, "sin-permiso"], [{ status: 401 }, "sin-permiso"], [{ status: 403, statusCode: "ENSENANZA" }, "sin-permiso"],
  [{ status: 400, statusCode: "413" }, "no-valido"], [{ status: 400, statusCode: "415" }, "no-valido"], [{ status: 400, statusCode: "InvalidMimeType" }, "no-valido"],
  [{ status: 429 }, "muy-seguido"], [{ status: 500 }, "sin-conexion"], [{ status: 400, statusCode: "409" }, "sin-conexion"], [{}, "sin-conexion"], [null, "sin-conexion"],
])("del almacén %j → %s", (e, codigo) => expect(codigoDelAlmacen(e)).toBe(codigo));
