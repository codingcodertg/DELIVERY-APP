// Genera las zonas de entrega (Local / Regional) desde trazo.json.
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

const regional = turf.polygon([cierra(t.regional.anillo)]);
const piezas = [
  ...t.tiendas.map((s) => turf.circle(ll(s.punto), t.radioMillas, { units: "miles", steps: 72 })),
  // Bloque recto (rectángulo) de tienda a tienda, anchoBloqueMillas a cada lado de la línea.
  ...t.bloques.map((b) => {
    const A = ll(b.de), B = ll(b.a), rumbo = turf.bearing(A, B), w = t.anchoBloqueMillas, o = { units: "miles" };
    const q = (p, d) => turf.destination(p, w, rumbo + d, o).geometry.coordinates;
    const r = [q(A, -90), q(B, -90), q(B, 90), q(A, 90)]; r.push(r[0]);
    return turf.polygon([r]);
  }),
];
let local = turf.union(turf.featureCollection(piezas));
local = turf.intersect(turf.featureCollection([local, regional]));
local = turf.simplify(local, { tolerance: 0.0008, highQuality: true });
// Lo local puede quedar en varias piezas (el Valle alto y Brownsville no se tocan); ninguna con huecos.
const polis = local.geometry.type === "Polygon" ? [local.geometry.coordinates] : local.geometry.coordinates;
if (polis.some((p) => p.length !== 1)) throw new Error("Una pieza de la zona local tiene huecos");
const r5 = (n) => Math.round(n * 1e5) / 1e5;
const anillosLocal = polis.map((p) => p[0].slice(0, -1).map(([lng, lat]) => [r5(lat), r5(lng)]));
const anilloRegional = t.regional.anillo;

const fc = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { zona: "local", nombre: "Local" }, geometry: { type: "MultiPolygon", coordinates: anillosLocal.map((a) => [cierra(a)]) } },
    { type: "Feature", properties: { zona: "regional", nombre: "Regional (borde exterior; lo local va dentro)" }, geometry: { type: "Polygon", coordinates: [cierra(anilloRegional)] } },
    ...t.tiendas.map((s) => ({ type: "Feature", properties: { tienda: s.nombre }, geometry: { type: "Point", coordinates: ll(s.punto) } })),
  ],
};
writeFileSync(join(raiz, "src/lib/zonas-de-entrega.geojson"), JSON.stringify(fc));
const fmt = (a) => "[\n" + a.map((p) => `  [${p[0]}, ${p[1]}],`).join("\n") + "\n]";
writeFileSync(join(raiz, "src/lib/zonas-de-entrega-datos.ts"),
`// GENERADO por scripts/zonas-de-entrega/generar.mjs desde trazo.json. No editar a mano.
// Vértices [lat, lng]. Local = círculos de ${t.radioMillas} mi alrededor de las tiendas + bloques rectos de ${t.anchoBloqueMillas} mi a cada lado
// de la autopista entre tiendas (I-2/US-83, I-69C), recortado al borde regional. Regional = la línea roja cerrada por el río.

// Una entrada por pieza separada de la zona local.
export const ANILLOS_LOCAL: [number, number][][] = [
${anillosLocal.map(fmt).join(",\n")},
];

export const ANILLO_REGIONAL: [number, number][] = ${fmt(anilloRegional)};
`);
console.log("local piezas:", anillosLocal.map((a) => a.length), "regional:", anilloRegional.length);
