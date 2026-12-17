import { describe, expect, it } from "vitest";
import { idDeFichaEnUrl, sinParamFicha } from "./ficha-por-url";

describe("ficha por URL", () => {
  it("lee el id de ?candidato=", () => {
    expect(idDeFichaEnUrl("?candidato=3f2a1b4c-0000-4000-8000-123456789abc")).toBe("3f2a1b4c-0000-4000-8000-123456789abc");
    expect(idDeFichaEnUrl("?x=1&candidato=c-1")).toBe("c-1");
  });
  it("rechaza vacío o con forma rara", () => {
    expect(idDeFichaEnUrl("")).toBeNull();
    expect(idDeFichaEnUrl("?candidato=")).toBeNull();
    expect(idDeFichaEnUrl("?candidato=%3Cscript%3E")).toBeNull();
    expect(idDeFichaEnUrl("?candidato=" + "a".repeat(65))).toBeNull();
  });
  it("limpia solo ese parámetro", () => {
    expect(sinParamFicha("?candidato=c-1")).toBe("");
    expect(sinParamFicha("?x=1&candidato=c-1")).toBe("?x=1");
  });
});
