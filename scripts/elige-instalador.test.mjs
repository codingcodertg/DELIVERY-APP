import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { eligeInstalador } from "./elige-instalador.mjs";

describe("publica-desktop elige el instalador de la versión de desktop/package.json", () => {
  it("elige el de la versión aunque haya otros más viejos antes en la lista", () => {
    const r = eligeInstalador(["RTG-Hub-Setup-1.6.7.exe", "RTG-Hub-Setup-1.6.7.exe.blockmap", "RTG-Hub-Setup-1.7.2.exe", "latest.yml"], "1.7.2");
    expect(r).toEqual({ ok: true, exe: "RTG-Hub-Setup-1.7.2.exe" });
  });
  it("si no está el de la versión, falla y dice cuáles hay", () => {
    const r = eligeInstalador(["RTG-Hub-Setup-1.6.7.exe", "latest.yml"], "1.7.2");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("RTG-Hub-Setup-1.7.2.exe");
    expect(r.error).toContain("RTG-Hub-Setup-1.6.7.exe");
  });
  it("no confunde 1.7.2 con 1.7.20 ni con un .blockmap", () => {
    expect(eligeInstalador(["RTG-Hub-Setup-1.7.20.exe", "RTG-Hub-Setup-1.7.2.exe.blockmap"], "1.7.2").ok).toBe(false);
  });
  it("dos que solo cambian en mayúsculas: ambiguo", () => {
    const r = eligeInstalador(["RTG-Hub-Setup-1.7.2.exe", "rtg-hub-setup-1.7.2.EXE"], "1.7.2");
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Ambiguo/);
  });
  it("sin versión válida, falla", () => {
    expect(eligeInstalador(["RTG-Hub-Setup-1.7.2.exe"], "").ok).toBe(false);
  });
  it("publica-desktop.mjs usa eligeInstalador con la versión de desktop/package.json", () => {
    const s = readFileSync("scripts/publica-desktop.mjs", "utf8");
    expect(s).toContain("eligeInstalador(");
    expect(s).toContain("desktop/package.json");
  });
});
