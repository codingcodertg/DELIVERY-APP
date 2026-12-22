import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { versionDeLatestYml } from "@/lib/version-latest-yml";

describe("/api/descargas/ifloor (link público del instalador)", () => {
  it("lee la versión de latest.yml", () => {
    expect(versionDeLatestYml("version: 1.7.4\nfiles:\n  - url: RTG-Hub-Setup-1.7.4.exe\n")).toBe("1.7.4");
    expect(versionDeLatestYml("files: []\n")).toBeNull();
    expect(versionDeLatestYml("version: ../../x\n")).toBeNull();
  });
  it("es pública (sin sesión), sirve el exe de Blob y no apunta a GitHub", () => {
    const s = readFileSync("src/app/api/descargas/ifloor/route.ts", "utf8");
    expect(s).toContain('get("apps/RTG-Hub-Setup.exe", { access: "private" })');
    expect(s).not.toContain("createClient");
    expect(s).not.toContain("github.com");
  });
});
