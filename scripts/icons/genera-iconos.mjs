// Generates every iFloor icon from public/icon.svg (the "iF" logo).
// Run from the repo root: node scripts/icons/genera-iconos.mjs
import sharp from "sharp";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
mkdirSync("tools/indeed-extension/icons", { recursive: true });

const fuente = readFileSync("public/icon.svg", "utf8");
const NAVY = "#0b1220";
const letrasTextura = fuente.match(/<!--logo-->([\s\S]*?)<!--\/logo-->/)[1];
// <= 32 px: same shapes without the brushed-edge filters, so tiny icons stay crisp.
const letrasLisas = letrasTextura.replace(/ filter="url\(#[\w-]+\)"/g, "");
let letras = letrasTextura;

// Logo on a canvas: scale = size of the letters relative to the original 512 artwork.
function svg({ fondo, rx = 0, escala = 1, lado = 512 }) {
  const t = (512 - 512 * escala) / 2;
  const bg = fondo ? `<rect width="512" height="512" rx="${rx}" fill="${fondo}"/>` : "";
  const circulo = fondo === "circle" ? `<circle cx="256" cy="256" r="256" fill="${NAVY}"/>` : "";
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${lado}" height="${lado}">${fondo === "circle" ? circulo : bg}<g transform="translate(${t} ${t}) scale(${escala})">${letras}</g></svg>`);
}
const png = (s, lado) => sharp(s, { density: 72 * Math.max(1, lado / 512) * 4 }).resize(lado, lado).png().toBuffer();

// ICO with PNG entries (Vista+).
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(([lado, buf], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(lado >= 256 ? 0 : lado, e); head.writeUInt8(lado >= 256 ? 0 : lado, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(off, e + 12);
    off += buf.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p[1])]);
}
async function haceIco(destino, hace, lados) {
  writeFileSync(destino, ico(await Promise.all(lados.map(async (l) => [l, await png(conLetras(l, hace), l)]))));
}

const conLetras = (lado, hace) => { letras = lado <= 32 ? letrasLisas : letrasTextura; const s = hace(); letras = letrasTextura; return s; };
const redondo = svg({ fondo: NAVY, rx: 112 });
const redondoF = () => svg({ fondo: NAVY, rx: 112 });
const lleno = svg({ fondo: NAVY });

// Web / PWA
writeFileSync("public/icon-maskable.svg", svg({ fondo: NAVY, escala: 0.8 }));
writeFileSync("public/icon-192.png", await png(redondo, 192));
writeFileSync("public/icon-512.png", await png(redondo, 512));
writeFileSync("public/icon-maskable-512.png", await png(svg({ fondo: NAVY, escala: 0.8 }), 512));
writeFileSync("public/apple-touch-icon.png", await png(svg({ fondo: NAVY, escala: 0.9 }), 180));
await haceIco("public/favicon.ico", redondoF, [16, 32, 48]);

// Desktop (Electron)
writeFileSync("desktop/build/icon.svg", fuente);
await haceIco("desktop/build/icon.ico", redondoF, [16, 24, 32, 48, 64, 256]);

// Android launcher. Legacy square + round, and the adaptive foreground
// (108dp canvas, letters (scale 0.62) inside the 66dp safe circle; background is the navy color resource).
const res = "mobile/android/app/src/main/res";
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, f] of Object.entries(dens)) {
  writeFileSync(`${res}/mipmap-${d}/ic_launcher.png`, await png(svg({ fondo: NAVY, rx: 112, escala: 0.92 }), 48 * f));
  writeFileSync(`${res}/mipmap-${d}/ic_launcher_round.png`, await png(svg({ fondo: "circle", escala: 0.82 }), 48 * f));
  writeFileSync(`${res}/mipmap-${d}/ic_launcher_foreground.png`, await png(svg({ escala: 0.62 }), 108 * f));
}
// Indeed Chrome extension
for (const l of [16, 32, 48, 128]) writeFileSync(`tools/indeed-extension/icons/icon-${l}.png`, await png(conLetras(l, redondoF), l));
console.log("icons generated");
