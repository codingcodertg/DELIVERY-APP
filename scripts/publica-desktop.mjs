// Publica la app de escritorio para que las instaladas se actualicen solas (D-811).
//
//   cd desktop && npm install && npm run dist && cd ..
//   node --env-file=.env.local scripts/publica-desktop.mjs
//
// Sube al almacén privado de Blob (BLOB_READ_WRITE_TOKEN, el mismo de /api/download) los DOS ficheros que
// electron-builder deja en desktop/dist, con nombre estable:
//   desktop/dist/latest.yml              → apps/latest.yml
//   desktop/dist/RTG-Hub-Setup-<v>.exe   → apps/RTG-Hub-Setup.exe
// Siempre los dos juntos: el sha512 del yml tiene que ser el del exe que se sirve, o la app descarta la descarga.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { eligeInstalador } from "./elige-instalador.mjs";
const { put } = createRequire(import.meta.url)("@vercel/blob");

if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error("Falta BLOB_READ_WRITE_TOKEN (usa --env-file=.env.local)."); process.exit(2); }
const dist = join("desktop", "dist");
// El instalador de la versión de desktop/package.json, no «el primero que haya» (publicó uno viejo la primera vez).
const versionPaquete = JSON.parse(readFileSync(join("desktop", "package.json"), "utf8")).version;
const elegido = eligeInstalador(readdirSync(dist), versionPaquete);
if (!elegido.ok) { console.error(elegido.error); process.exit(1); }
const exe = elegido.exe;
const yml = readFileSync(join(dist, "latest.yml"), "utf8");
if (!yml.includes(exe)) { console.error(`latest.yml no nombra ${exe}: son de compilaciones distintas.`); process.exit(1); }
const versionYml = /version:\s*(\S+)/.exec(yml)?.[1];
if (versionYml !== versionPaquete) { console.error(`latest.yml dice ${versionYml} y desktop/package.json ${versionPaquete}: compila otra vez.`); process.exit(1); }
console.log(`Publicando ${exe} (${(readFileSync(join(dist, exe)).length / 1048576).toFixed(0)} MB) y latest.yml…`);
const subidas = [
  ["apps/RTG-Hub-Setup.exe", readFileSync(join(dist, exe)), "application/octet-stream"],
  ["apps/latest.yml", yml, "text/yaml"],
];
for (const [nombre, cuerpo, contentType] of subidas) {
  const r = await put(nombre, cuerpo, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType });
  console.log(`  ${nombre} → ${r.pathname}`);
}
const version = /version:\s*(\S+)/.exec(yml)?.[1] ?? "?";// Copia pública en GitHub Releases: link fijo sin login que siempre da la última versión
//   https://github.com/codingcodertg/DELIVERY-APP/releases/latest/download/RTG-Hub-Setup.exe
try {
  const tmp = mkdtempSync(join(tmpdir(), "ifloor-"));
  const fijo = join(tmp, "RTG-Hub-Setup.exe");
  copyFileSync(join(dist, exe), fijo);
  execFileSync("gh", ["release", "create", `hub-desktop-v${version}`, "-R", "codingcodertg/DELIVERY-APP",
    "--title", `iFloor ${version} — escritorio Windows`, "--latest",
    "--notes", "Link fijo a la última versión: https://github.com/codingcodertg/DELIVERY-APP/releases/latest/download/RTG-Hub-Setup.exe",
    join(dist, exe), fijo], { stdio: "inherit" });
  console.log("  GitHub Release publicado (link público fijo actualizado).");
} catch (e) { console.error("  Aviso: no se pudo crear el GitHub Release:", e.message); }
console.log(`Listo: ${version}. Las apps instaladas (1.2.0+) la bajan solas en ≤ 4 h.`);
