import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// La app de Windows no tiene window.prompt: el botón no hacía nada. `pideTexto` lo reemplaza en todas las apps.
function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? ficheros(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
}

describe("nadie usa window.prompt", () => {
  it("ni con window. ni sin él", () => {
    const malos = ficheros("src").filter((f) => readFileSync(f, "utf8").split("\n").some((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /(window\.|[=(\s])prompt\((?!\))/.test(l)));
    expect(malos).toEqual([]);
  });
});
