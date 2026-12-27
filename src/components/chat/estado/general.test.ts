import { describe, expect, it, vi } from "vitest";
import { ErrorDeChat, type Conversacion } from "@/lib/chat/contrato";
import { entraEnElGeneral } from "./general";

const canal = (id: string, es_general: boolean) => ({ id, es_general }) as Conversacion;
const fuente = (canales: Conversacion[], unirse = vi.fn(async () => {})) => ({ canalesPublicos: vi.fn(async () => canales), unirse });

describe("entrar en el canal general al abrir el chat", () => {
  it("quien ya está no pregunta ni pide nada", async () => {
    const f = fuente([canal("g", true)]);
    expect(await entraEnElGeneral(f, [{ es_general: false }, { es_general: true }])).toBe(false);
    expect(f.canalesPublicos).not.toHaveBeenCalled();
    expect(f.unirse).not.toHaveBeenCalled();
  });
  it("quien no está se une al general, y a ningún otro", async () => {
    const f = fuente([canal("a", false), canal("g", true)]);
    expect(await entraEnElGeneral(f, [])).toBe(true);
    expect(f.unirse.mock.calls).toEqual([["g"]]);
  });
  it("si no hay general, o la base no deja (una sin la 448, o sin red), el chat sigue", async () => {
    expect(await entraEnElGeneral(fuente([canal("a", false)]), [])).toBe(false);
    expect(await entraEnElGeneral(fuente([canal("g", true)], vi.fn(async () => { throw new ErrorDeChat("falta-aviso"); })), [])).toBe(false);
  });
});
