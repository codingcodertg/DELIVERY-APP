import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const lee = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const reloj = lee("src/components/timetracker/Cronometro.tsx");

describe("el handoff no puede tocar el reloj", () => {
  it("stop() no sabe que existe: parar no lo espera ni lo llama", () => {
    const stop = reloj.slice(reloj.indexOf("  async function stop() {"));
    expect(stop.slice(0, stop.indexOf("\n  }\n"))).not.toMatch(/handoff/i);
  });
  it("se monta en las dos vistas del cronómetro, detrás de una barrera de errores", () => {
    expect(reloj.match(/\{handoff\}/g)).toHaveLength(2);
    expect(lee("src/components/timetracker/HandoffDelCronometro.tsx")).toContain("getDerivedStateFromError");
  });
});

describe("Nómina", () => {
  it("solo el admin lee los de todos: a otra persona le saldría «falta» en días ajenos", () => {
    expect(lee("src/components/timetracker/Handoff.tsx")).toContain('useHandoffs(desde, hasta, undefined, me.role === "admin")');
  });
});
