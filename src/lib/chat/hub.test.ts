import { describe, expect, it, vi } from "vitest";

const g = vi.hoisted(() => ({ error: null as { code: string; message?: string } | null, pedidas: [] as unknown[][] }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc: async (...a: unknown[]) => { g.pedidas.push(a); return { data: g.error ? null : { canales: [] }, error: g.error }; } }) }));
import { fuenteDelHub, pendiente } from "./hub";

describe("el hub, contra la base", () => {
  it("sin la 455 aplicada no hay nada que enseñar; otro fallo sí se dice", async () => {
    for (const code of ["PGRST202", "42883"]) { g.error = { code }; expect(await fuenteDelHub().estado(), code).toBeNull(); }
    g.error = { code: "42501", message: "chat: solo un administrador" };
    await expect(fuenteDelHub().estado()).rejects.toMatchObject({ codigo: "sin-permiso" });
    g.error = { code: "57014" };
    await expect(fuenteDelHub().estado()).rejects.toMatchObject({ codigo: "sin-conexion" });
  });
  it("al crear devuelve la huella que se vio, y si la lista cambió lo dice", async () => {
    g.error = null; g.pedidas = [];
    await fuenteDelHub().aplicaCanales("h1"); await fuenteDelHub().cambiaBots({ anulada: true });
    expect(g.pedidas).toEqual([["chat_admin_hub_canales", { p_huella: "h1" }], ["chat_admin_bots", { p_cambios: { anulada: true } }]]);
    g.error = { code: "22023" };
    await expect(fuenteDelHub().aplicaCanales("h1")).rejects.toMatchObject({ codigo: "no-valido" });
  });
  it("cuenta lo que falta", () => {
    const c = { clave: "a", nombre: "a", tiendas: [], archivado: false, miembros: 0 };
    expect(pendiente({ canales: [{ ...c, conversacion_id: null, entran: ["1", "2"], salen: [] }, { ...c, conversacion_id: "x", entran: ["3"], salen: ["4"] }] })).toEqual({ crear: 1, entran: 3, salen: 1 });
  });
});
