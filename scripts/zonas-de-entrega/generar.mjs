// Genera las zonas de entrega (Local / Regional) desde trazo.json (v3: líneas negra y roja de DEL FEE (1).xlsx).
// Turf no es dependencia del proyecto: instálalo en una carpeta aparte y pásala:
//   node scripts/zonas-de-entrega/generar.mjs <carpeta-con-node_modules/@turf/turf>
// Escribe src/lib/zonas-de-entrega.geojson y src/lib/zonas-de-entrega-datos.ts.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, "..", "..");
const turf = createRequire(join(process.argv[2] ?? process.cwd(), "x.js"))("@turf/turf");
const t = JSON.parse(readFileSync(join(aqui, "trazo.json"), "utf8"));
const ll = ([lat, lng]) => [lng, lat];
const cierra = (a) => { const r = a.map(ll); r.push(r[0]); return r; };

// v4 (dueño, 2026-12-03, #6): el borde sur de lo regional es la línea roja Y el río: regional = dentro de la roja Y al norte
// del río (lado de EE. UU.). Donde el río sube por encima de la recta, manda el río; al sur del río nunca hay local ni regional.
// lado-eeuu.json = condados Starr/Hidalgo/Cameron/Willacy (Census TIGER), cuyo borde sur es el río.
const ladoEEUU = turf.feature(JSON.parse(readFileSync(join(aqui, "lado-eeuu.json"), "utf8")).geometry);
const regional = turf.intersect(turf.featureCollection([turf.polygon([cierra(t.regional.anillo)]), ladoEEUU]));
const piezas = (f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)
  .filter((p) => turf.area(turf.polygon(p)) > 1e5); // fuera migajas de menos de 0.1 km² que deja el corte
// v3: lo local es la línea negra de la hoja del dueño, recortada al borde regional (río/costa).
let local = turf.intersect(turf.featureCollection([turf.polygon([cierra(t.local.anillo)]), regional]));
// Lo local puede quedar en varias piezas (el Valle alto y Brownsville no se tocan); ninguna con huecos.
const polis = piezas(local);
const polisR = piezas(regional);
if ([...polis, ...polisR].some((p) => p.length !== 1)) throw new Error("Una pieza de las zonas tiene huecos");
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const anillosLocal = polis.map((p) => p[0].slice(0, -1).map(([lng, lat]) => [r5(lat), r5(lng)]));
const anillosRegional = polisR.map((p) => p[0].slice(0, -1).map(([lng, lat]) => [r5(lat), r5(lng)]));

const fc = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { zona: "local", nombre: "Local" }, geometry: { type: "MultiPolygon", coordinates: anillosLocal.map((a) => [cierra(a)]) } },
    { type: "Feature", properties: { zona: "regional", nombre: "Regional (borde exterior; lo local va dentro)" }, geometry: { type: "MultiPolygon", coordinates: anillosRegional.map((a) => [cierra(a)]) } },
    ...t.tiendas.map((s) => ({ type: "Feature", properties: { tienda: s.nombre }, geometry: { type: "Point", coordinates: ll(s.punto) } })),
  ],
};
writeFileSync(join(raiz, "src/lib/zonas-de-entrega.geojson"), JSON.stringify(fc));
const fmt = (a) => "[\n" + a.map((p) => `  [${p[0]}, ${p[1]}],`).join("\n") + "\n]";
writeFileSync(join(raiz, "src/lib/zonas-de-entrega-datos.ts"),
`// GENERADO por scripts/zonas-de-entrega/generar.mjs desde trazo.json. No editar a mano.
// Vértices [lat, lng]. Local = línea negra de la hoja DEL FEE (1).xlsx; Regional = línea roja ∩ lado de EE. UU. del río (lo local va dentro).

// Una entrada por pieza separada de la zona local.
export const ANILLOS_LOCAL: [number, number][][] = [
${anillosLocal.map(fmt).join(",\n")},
];

// Una entrada por pieza separada de la zona regional.
export const ANILLOS_REGIONAL: [number, number][][] = [
${anillosRegional.map(fmt).join(",\n")},
];
`);
console.log("local piezas:", anillosLocal.map((a) => a.length), "regional piezas:", anillosRegional.map((a) => a.length));
