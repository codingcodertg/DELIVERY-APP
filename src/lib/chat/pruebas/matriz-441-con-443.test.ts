import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import "../rls.test";

// TODA la matriz de la 441 (../rls.test.ts, sin copiarla) otra vez, ahora con la 443 puesta encima: donde ese fichero pide una
// base con la 441, aquí recibe una con las dos. Así, lo que la parte 2 rompiera de la parte 1 falla en la prueba de siempre.
const cambiada = vi.hoisted(() => ({ veces: 0 }));
vi.mock("./base-de-prueba", async (original) => {
  const m = await original<typeof import("./base-de-prueba")>();
  return { ...m, baseCon441: async () => {
    const b = await m.baseCon443();
    if ((await b.uno("select to_regclass('public.chat_reacciones') is not null si")).si) cambiada.veces++;
    return b;
  } };
});
// Si el cambio dejara de hacerse, esto sería la matriz de siempre dos veces: dos bases (apagado y encendido), las dos con la 443.
afterAll(() => { expect(cambiada.veces).toBe(2); });

/** Las DOS que cambian a propósito. Lo que dicen ahora se comprueba en ../rls-443.test.ts («lo que cambia de la parte 1»). */
const CAMBIAN = [
  "la lista exacta de funciones que el navegador puede ejecutar es esta",
  "vacío, demasiado largo, con archivos, o con un hilo de otra conversación: rechazado por su motivo",
];
beforeEach((ctx) => { if (CAMBIAN.includes(ctx.task.name)) ctx.skip("cambia con la 443: ver rls-443.test.ts"); });

it("las que se saltan existen con ese nombre, y son solo esas dos", () => {
  const texto = readFileSync(join(process.cwd(), "src", "lib", "chat", "rls.test.ts"), "utf8");
  for (const n of CAMBIAN) expect(texto.split('it("' + n + '"')).toHaveLength(2);
  expect(CAMBIAN).toHaveLength(2);
});
