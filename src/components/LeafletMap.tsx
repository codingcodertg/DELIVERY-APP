"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import type { Map as LeafletMapInstance, Marker, Polyline, Polygon as LeafletPolygon, LatLng } from "leaflet";
import { colorZona, ESTILO_ZONA } from "@/lib/delivery-zone";
import { centroInicial, encuadreFinal } from "@/lib/encuadre-del-mapa";
import { casaDeTienda, dibujoTienda, estiloTienda, TIENDA_CLASICA, Z_CASITA_DESPACHO, type PapelTienda } from "@/lib/store-pins";
import { unCamionPorChofer } from "@/lib/recorrido-contra-plan";
import { etiquetaHtmlDelCamion, LADO_DEL_CAMION, svgDelCamion, tarjetaDelCamion, tarjetaDelChoferConCamion, Z_CAMION, type TruckMarker } from "@/lib/tracksolid/marca";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type L = any;

/** Shift a polyline sideways by `d` screen pixels (perpendicular to its
 * direction) so parallel routes on the same road sit side by side. Computed
 * in pixel space, so the gap stays constant as you zoom. */
function offsetLatLngs(L: L, map: LeafletMapInstance, base: [number, number][], d: number): LatLng[] {
  if (!d) return base.map((p) => L.latLng(p[0], p[1]));
  const pts = base.map((p) => map.latLngToLayerPoint(L.latLng(p[0], p[1])));
  const out: LatLng[] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
    let nx = 0, ny = 0;
    if (prev) { const dx = cur.x - prev.x, dy = cur.y - prev.y; const len = Math.hypot(dx, dy) || 1; nx += -dy / len; ny += dx / len; }
    if (next) { const dx = next.x - cur.x, dy = next.y - cur.y; const len = Math.hypot(dx, dy) || 1; nx += -dy / len; ny += dx / len; }
    const nlen = Math.hypot(nx, ny) || 1;
    out.push(map.layerPointToLatLng(L.point(cur.x + (nx / nlen) * d, cur.y + (ny / nlen) * d)));
  }
  return out;
}

// ============================================================
// Thin wrapper around Leaflet (free OpenStreetMap tiles, no API key) — used
// by the dispatch map (color-coded points) and the "drop an exact pin"
// picker in the order form. Leaflet touches the DOM directly, so it's only
// ever imported inside useEffect (client-only, never during SSR).
// ============================================================

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string;
  /** Shown inside the marker itself (e.g. a route stop number), not just on
   * hover — used by the route planner so a driver's stop order is visible
   * at a glance. Omit for a plain dot (the default everywhere else). */
  badge?: string;
  /** Faded back (low opacity) — used to push everything that isn't the
   * currently-focused driver into the background. */
  dimmed?: boolean;
  /**
   * Desplazamiento en PÍXELES sobre el punto real, para abrir en abanico las marcas que comparten coordenada (D-367).
   * Lo decide la página con `abanicoDeMarcas`, no el motor: aquí solo se suma al ancla del icono. Sin él, el punto se pinta
   * exactamente donde se pintaba — que es lo que siguen haciendo las otras seis pantallas que montan un mapa.
   */
  offset?: { x: number; y: number };
}

/** A store / branch location, drawn as a blue house (D-348; it was a big red point) that's always visible
 * on top of everything else — the fixed landmarks the fleet works around. */
export interface StoreMarker {
  name: string;
  lat: number;
  lng: number;
  /**
   * Qué es esta tienda **para el pedido que se edita** (D-222): `origen` la del pedido,
   * `otra` las demás. Solo lo pasa el selector de pin de la ficha.
   *
   * Ausente —los cuatro mapas de despacho— es la casita azul de `casaDeTienda` (D-348; antes, un punto
   * rojo): allí no hay pedido con el que comparar.
   */
  papel?: PapelTienda;
}

/** A driver's live position, drawn as a moving truck marker on top of
 * everything else with a halo showing how precise the fix is. */
export interface LiveDriver {
  driver: string;
  lat: number;
  lng: number;
  color: string;
  /** Reported accuracy in metres — drawn as a circle so a vague fix reads as
   * vague instead of looking pin-sharp. */
  accuracy_m?: number | null;
  /** Minutes since the fix; a stale position is faded. */
  ageMin?: number;
  label?: string;
  /** D-903: el chofer lleva camión hoy. Al tocar la marca se abre esta tarjeta en el sitio (qué fuente se usa y la edad
   *  de cada una); con `aviso`, la marca lleva además un punto ámbar («teléfono y camión separados»). */
  tarjeta?: { titulo: string; lineas: string[]; aviso?: string | null };
}

/** A traced route — e.g. one driver's optimized stop-to-stop path. */
export interface MapLine {
  id: string;
  color: string;
  /** [lat, lng] pairs, in driving order, following actual roads. */
  positions: [number, number][];
  /** Dashed rendering — used for the empty return-to-pickup leg and for
   * simulated/preview routes, so they read as tentative next to solid runs. */
  dashed?: boolean;
  /** Faded + thinned, so the focused route stands out over the rest. */
  dimmed?: boolean;
  /** Sideways pixel offset, so parallel routes on one road sit side by side. */
  offset?: number;
  /** Ancho en píxeles; sin él, 6 (4 atenuada). D-846: la ruta planeada se ensancha bajo lo manejado. */
  weight?: number;
  /** Un borde de este color por debajo (2 px a cada lado), para que la línea se lea encima de otra (D-846). */
  borde?: string;
  /** Por encima de las rutas planeadas: lo manejado por el chofer (D-846, `recorrido-contra-plan`). */
  encima?: boolean;
}

/** La misma lista vacía en cada render: sin ella, el efecto de los camiones correría siempre. */
const SIN_CAMIONES: TruckMarker[] = [];

// Leaflet trata una cadena de bindTooltip como HTML. Los nombres de chofer, tienda y camión (este último viene de
// TrackSolid) son datos: se entregan como nodo de texto para que nunca se interpreten como marcado.
function soloTexto(texto: string): HTMLElement {
  const nodo = document.createElement("span");
  nodo.textContent = texto;
  return nodo;
}

export function LeafletMap({
  points = [],
  zone,
  lines = [],
  stores = [],
  liveDrivers = [],
  trucks = SIN_CAMIONES,
  onPointClick,
  onLineClick,
  fitTo,
  center,
  zoom = 11,
  pickable = false,
  onPick,
  pickedPoint,
  height = 420,
  mosaicos = "osm",
  recentrar = 0,
}: {
  points?: MapPoint[];
  /** Contorno de la zona local, pintado en verde bajo todo lo demás (D-219). Opcional: los
   *  mapas que no la pasan quedan exactamente igual. */
  zone?: { lat: number; lng: number }[] | { lat: number; lng: number }[][];
  /** Route traces drawn under the pins (e.g. per-driver optimized paths). */
  lines?: MapLine[];
  /** Store/branch locations — always drawn as blue houses on top (D-348). */
  stores?: StoreMarker[];
  /** Drivers currently on shift, drawn where their phone last reported. */
  liveDrivers?: LiveDriver[];
  /** Los camiones por su rastreador GPS (TrackSolid, D-900). */
  trucks?: TruckMarker[];
  onPointClick?: (id: string) => void;
  /** Click a traced route — used to focus that route's driver. */
  onLineClick?: (id: string) => void;
  /** Coordinates the map should frame; refits whenever this set changes. */
  fitTo?: [number, number][];
  center?: [number, number];
  zoom?: number;
  /** Click-to-place-a-pin mode (used by the manual location picker). */
  pickable?: boolean;
  onPick?: (lat: number, lng: number) => void;
  /** The currently-picked point, shown as its own marker in pickable mode. */
  pickedPoint?: [number, number] | null;
  /** Píxeles, o un largo de CSS (el Gestor pasa `var(--alto-mapa-gestor)`, D-862). */
  height?: number | string;
  /**
   * De dónde salen los mosaicos (D-678). `osm` (lo de siempre): OpenStreetMap, gratis. `google`: los de Google por
   * /api/map-tiles (la llave se queda en el servidor; si falla, el mismo proxy devuelve OSM). Solo lo pide la foto de la
   * ruta (`FotoDeLaRuta`), que tiene que parecerse al mapa de Google del Gestor: son unas decenas de mosaicos por foto.
   */
  mosaicos?: "osm" | "google";
  /** D-1146: cada vez que este número cambia, el mapa vuelve a su encuadre (el botón «centrar» de `MapView`). */
  recentrar?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMapInstance | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const storeMarkersRef = useRef<Marker[]>([]);
  // Truck markers + accuracy halos, cleared and redrawn as fixes arrive.
  const liveLayerRef = useRef<{ remove: () => void }[]>([]);
  /** D-903: de qué chofer está abierta la tarjeta «chofer + camión», para reabrirla cuando sus marcas se rehacen. */
  const liveAbiertoRef = useRef<string | null>(null);
  const trucksRef = useRef(new Map<string, { marker: Marker; firma: string }>());
  const linesRef = useRef<Polyline[]>([]);
  const zoneRef = useRef<LeafletPolygon | null>(null);
  // Polylines that need their sideways offset recomputed whenever the map is
  // zoomed/reset (the offset is in pixels, the stored path is in lat/lng).
  const offsetLinesRef = useRef<{ poly: Polyline; hit: Polyline; base: [number, number][]; offset: number }[]>([]);
  const pickMarkerRef = useRef<Marker | null>(null);
  const hoverMarkerRef = useRef<Marker | null>(null);
  const fitSigRef = useRef<string>("");
  const recentradoRef = useRef(recentrar);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onClickRef = useRef(onPointClick);
  onClickRef.current = onPointClick;
  const onLineClickRef = useRef(onLineClick);
  onLineClickRef.current = onLineClick;

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    const camionesPintados = trucksRef.current;
    let map: LeafletMapInstance | null = null;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !containerRef.current) return;
      // Sin `center`, el primer punto que sirve o el centro de las tiendas (D-580; antes, un centro fijo del Valle).
      const inicio = centroInicial(points.map((p) => [p.lat, p.lng] as const), stores);
      const startCenter: [number, number] = center ?? [inicio.lat, inicio.lng];
      // Sin tope de alejamiento (D-587): la región es el encuadre por defecto, no un candado.
      map = L.map(containerRef.current).setView(startCenter, zoom);
      // Sin el prefijo «Leaflet» (y su bandera) en la esquina; las atribuciones de los mosaicos se quedan.
      map.attributionControl.setPrefix(false);
      // Free OpenStreetMap tiles (no billing). The Google-tiles proxy at /api/map-tiles is used only where a page asks
      // for it (`mosaicos="google"`: the route PNG, D-678), to keep Map Tiles API charges to a few tiles per photo.
      if (mosaicos === "google") {
        L.tileLayer("/api/map-tiles/{z}/{x}/{y}", { attribution: "Map data © Google", maxZoom: 19 }).addTo(map);
      } else {
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "© OpenStreetMap contributors",
          maxZoom: 19,
        }).addTo(map);
      }
      mapRef.current = map;

      if (pickable) {
        // Hover shows a light preview of where the pin would land; a
        // right-click commits it. Two-handed but far less error-prone than
        // a plain left-click, which fires on every accidental click while
        // panning around to find the right spot.
        const previewIcon = L.divIcon({
          className: "",
          html: `<div style="font-size:28px;line-height:1;opacity:.45;transform:translate(-50%,-90%)">📍</div>`,
          iconSize: [0, 0],
        });
        map.on("mousemove", (e: { latlng: { lat: number; lng: number } }) => {
          if (hoverMarkerRef.current) hoverMarkerRef.current.setLatLng(e.latlng);
          else if (mapRef.current) hoverMarkerRef.current = L.marker(e.latlng, { icon: previewIcon, interactive: false }).addTo(mapRef.current);
        });
        map.on("mouseout", () => {
          hoverMarkerRef.current?.remove();
          hoverMarkerRef.current = null;
        });
        map.on("contextmenu", (e: { latlng: { lat: number; lng: number }; originalEvent?: MouseEvent }) => {
          e.originalEvent?.preventDefault?.();
          onPickRef.current?.(e.latlng.lat, e.latlng.lng);
        });
      }

      // Re-apply each line's pixel offset after a zoom (pixel↔latlng scale
      // changes), so parallel routes stay side by side at every zoom.
      map.on("zoomend", () => {
        if (!mapRef.current) return;
        for (const it of offsetLinesRef.current) {
          const ll = offsetLatLngs(L, mapRef.current, it.base, it.offset);
          it.poly.setLatLngs(ll);
          it.hit.setLatLngs(ll);
        }
      });

      // Force a resize pass — Leaflet miscalculates tile bounds when its
      // container was hidden/zero-size at construction time (e.g. inside a
      // modal that just opened).
      setTimeout(() => map?.invalidateSize(), 50);
    })();
    return () => {
      cancelled = true;
      hoverMarkerRef.current?.remove();
      hoverMarkerRef.current = null;
      // Leaflet no cancela el final de un zoom animado: 250 ms después buscaba un mapa ya quitado (`_leaflet_pos`).
      if (map) (map as unknown as { _animatingZoom?: boolean })._animatingZoom = false;
      map?.remove();
      mapRef.current = null;
      camionesPintados.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La zona local, en verde y por debajo de todo: al soltar el pin se ve de un vistazo si cae
  // dentro. Se dibuja en su propio efecto para que no dependa de `lines` ni al revés.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      zoneRef.current?.remove();
      zoneRef.current = null;
      // Una zona puede venir en varias piezas (multipolígono: cada pieza en su propio arreglo, no como hueco).
      const piezas = (zone && zone.length && Array.isArray(zone[0]) ? zone : [zone ?? []]) as { lat: number; lng: number }[][];
      const validas = piezas.filter((p) => p.length >= 3);
      if (!validas.length) return;
      const color = colorZona();
      zoneRef.current = L.polygon(validas.map((pz) => [pz.map((p) => [p.lat, p.lng] as [number, number])]), {
        color,
        weight: ESTILO_ZONA.strokeWeight,
        opacity: ESTILO_ZONA.strokeOpacity,
        fillColor: color,
        fillOpacity: ESTILO_ZONA.fillOpacity,
        interactive: false,
      }).addTo(mapRef.current);
      zoneRef.current.bringToBack();
    })();
    return () => { cancelled = true; };
  }, [zone]);

  // Keep the traced routes in sync with `lines`. Drawn each time so they
  // stay underneath the pins (markers are re-added after this runs). Dimmed
  // routes are drawn first so focused ones paint on top of them.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      linesRef.current.forEach((l) => l.remove());
      linesRef.current = [];
      offsetLinesRef.current = [];
      // Leaflet apila por orden de dibujo: lo atenuado, lo planeado y, encima, lo manejado por el chofer (D-846).
      const capa = (l: MapLine) => (l.encima ? 2 : l.dimmed ? 0 : 1);
      const ordered = [...lines].sort((a, b) => capa(a) - capa(b));
      for (const line of ordered) {
        if (line.positions.length < 2) continue;
        const off = line.offset ?? 0;
        const ll = offsetLatLngs(L, mapRef.current!, line.positions, off);
        // A fat invisible line under each makes routes easy to click even
        // where they're thin or overlapping.
        const hit = L.polyline(ll, { color: line.color, weight: 20, opacity: 0 }).addTo(mapRef.current!);
        const ancho = line.weight ?? (line.dimmed ? 4 : 6);
        if (line.borde && !line.dashed) {
          const borde = L.polyline(ll, { color: line.borde, weight: ancho + 4, opacity: line.dimmed ? 0.3 : 0.9, interactive: false }).addTo(mapRef.current!);
          linesRef.current.push(borde);
          offsetLinesRef.current.push({ poly: borde, hit: borde, base: line.positions, offset: off });
        }
        const poly = L.polyline(ll, {
          color: line.color,
          weight: ancho,
          opacity: line.dimmed ? 0.3 : 0.95,
          dashArray: line.dashed ? "3 9" : undefined,
        }).addTo(mapRef.current!);
        const fire = () => onLineClickRef.current?.(line.id);
        hit.on("click", fire);
        poly.on("click", fire);
        if (onLineClickRef.current) { hit.getElement()?.setAttribute("style", "cursor:pointer"); }
        linesRef.current.push(hit, poly);
        offsetLinesRef.current.push({ poly, hit, base: line.positions, offset: off });
      }
    })();
    return () => { cancelled = true; };
  }, [lines]);

  // Reframe the map whenever the caller's focus set changes (e.g. selecting
  // a driver zooms to just their stops).
  useEffect(() => {
    let cancelled = false;
    // D-1146: «centrar» pide el encuadre otra vez aunque los puntos sean los mismos (la persona movió o acercó el mapa).
    const pedido = recentradoRef.current !== recentrar;
    if (pedido) { recentradoRef.current = recentrar; fitSigRef.current = ""; }
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      // Fuera el 0,0, lo no numérico y lo que cae a más de 300 km de las tiendas; sin nada válido, la región (D-580).
      const enc = encuadreFinal(fitTo, stores);
      if (!enc) {
        // Un mapa que no encuadra (la ficha, Almacén): «centrar» lo devuelve a donde nació.
        if (pedido) { const inicio = centroInicial(points.map((p) => [p.lat, p.lng] as const), stores); mapRef.current.setView(center ?? [inicio.lat, inicio.lng], zoom); }
        return;
      }
      const sig = JSON.stringify(enc.validos);
      if (sig === fitSigRef.current) return;
      fitSigRef.current = sig;
      if (enc.descartados.length && process.env.NODE_ENV !== "production") {
        console.warn(`[mapa] ${enc.descartados.length} punto(s) fuera del encuadre (0,0, no numéricos o a >300 km de las tiendas)`, enc.descartados);
      }
      const bounds = L.latLngBounds(enc.validos.map((c) => L.latLng(c[0], c[1])));
      mapRef.current.fitBounds(bounds, { padding: [45, 45], maxZoom: 14, animate: true });
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `points`, `center` y `zoom` solo se leen al pulsar «centrar».
  }, [fitTo, stores, recentrar]);

  // Keep the colored fleet markers in sync with `points`.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      // Dimmed pins first, so focused ones sit above them.
      const orderedPts = [...points].sort((a, b) => Number(!!b.dimmed) - Number(!!a.dimmed));
      for (const p of orderedPts) {
        // A badge (a stop number, or "P" for a pickup/base) → a proper
        // teardrop map pin with the label inside. No badge → a plain dot
        // (unassigned orders, and every other map in the app).
        const icon = p.badge
          ? L.divIcon({
              className: "",
              html: `<div style="width:30px;height:30px"><div style="width:26px;height:26px;transform:rotate(-45deg);background:${p.color};border:2px solid #fff;border-radius:50% 50% 50% 0;box-shadow:0 2px 5px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center"><span style="transform:rotate(45deg);color:#fff;font-weight:800;font-size:12px;font-family:sans-serif;line-height:1">${p.badge}</span></div></div>`,
              iconSize: [30, 30],
              iconAnchor: [13 - (p.offset?.x ?? 0), 28 - (p.offset?.y ?? 0)],
            })
          : L.divIcon({
              className: "",
              html: `<div style="width:16px;height:16px;border-radius:50%;background:${p.color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5)"></div>`,
              iconSize: [16, 16],
              iconAnchor: [8 - (p.offset?.x ?? 0), 8 - (p.offset?.y ?? 0)],
            });
        const marker = L.marker([p.lat, p.lng], { icon, opacity: p.dimmed ? 0.35 : 1, zIndexOffset: p.dimmed ? 0 : 500 }).addTo(mapRef.current!);
        marker.bindTooltip(soloTexto(p.label));
        marker.on("click", () => onClickRef.current?.(p.id));
        markersRef.current.push(marker);
      }
    })();
    return () => { cancelled = true; };
  }, [points]);

  // Store/branch markers: blue houses (D-348), never dimmed — the fixed landmarks the whole map is built around.
  // Desde D-365 ya no van encima del pin de una orden: `Z_CASITA_DESPACHO`. Con la recogida en la tienda las dos marcas
  // caen en el mismo punto, y la casita se comia la cola del pin y su clic.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      storeMarkersRef.current.forEach((m) => m.remove());
      storeMarkersRef.current = [];
      for (const s of stores) {
        if (s.lat == null || s.lng == null) continue;
        // Con papel (el selector de pin de la ficha): el cuadrado del módulo compartido, el mismo
        // SVG que dibuja el mapa de Google. Sin papel: la casita azul de los mapas de despacho (D-348).
        const estilo = s.papel ? estiloTienda(s.papel) : null;
        const dib = estilo ? dibujoTienda(estilo, s.name) : null;
        const icon = dib
          ? L.divIcon({
              className: "",
              html: dib.svg,
              iconSize: [dib.ancho, dib.alto],
              iconAnchor: [dib.anclaX, dib.anclaY],
            })
          : L.divIcon({
              className: "",
              // La casita azul (D-348), el mismo SVG que pinta Google. La sombra va por `filter` porque ya no es un círculo.
              html: `<div style="width:${TIENDA_CLASICA.diametro}px;height:${TIENDA_CLASICA.diametro}px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))">${casaDeTienda()}</div>`,
              iconSize: [TIENDA_CLASICA.diametro, TIENDA_CLASICA.diametro],
              iconAnchor: [TIENDA_CLASICA.diametro / 2, TIENDA_CLASICA.diametro / 2],
            });
        const marker = L.marker([s.lat, s.lng], { icon, zIndexOffset: estilo ? estilo.zIndex : Z_CASITA_DESPACHO, interactive: true }).addTo(mapRef.current!);
        // El nombre de la destacada ya va dentro del dibujo; el resto lo enseña al pasar el ratón.
        if (!estilo?.etiquetaPermanente) marker.bindTooltip(soloTexto(`🏬 ${s.name}`), { permanent: false, direction: "top" });
        storeMarkersRef.current.push(marker);
      }
    })();
    return () => { cancelled = true; };
  }, [stores]);

  // Live driver positions: a truck marker plus an accuracy halo, always on top
  // of the order pins. A fix that's gone stale is faded rather than removed —
  // "last seen here 20 min ago" is still useful, but shouldn't look current.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      // D-903: las marcas se rehacen con cada posición; la tarjeta que estaba abierta se vuelve a abrir en la suya.
      const abierta = liveAbiertoRef.current;
      liveLayerRef.current.forEach((m) => m.remove());
      liveLayerRef.current = [];
      liveAbiertoRef.current = null;
      // D-846: UNA marca por chofer, la de su posición más nueva (la misma regla que el mapa de Google).
      for (const d of unCamionPorChofer(liveDrivers)) {
        if (d.lat == null || d.lng == null) continue;
        // Grey once the fix goes stale: this is where the truck WAS, not where
        // it is. Matches the Google map so the two never disagree.
        const stale = (d.ageMin ?? 0) > 10;
        const STALE_GREY = "#8b95a3";
        const shade = stale ? STALE_GREY : d.color;
        const opacity = stale ? 0.75 : 1;
        if (d.accuracy_m && d.accuracy_m > 25) {
          const halo = L.circle([d.lat, d.lng], {
            radius: d.accuracy_m, color: shade, weight: 1,
            fillColor: shade, fillOpacity: stale ? 0.05 : 0.12, opacity: stale ? 0.25 : 0.5,
          }).addTo(mapRef.current!);
          liveLayerRef.current.push(halo);
        }
        const icon = L.divIcon({
          className: "",
          html:
            `<div style="width:34px;height:34px;display:flex;align-items:center;justify-content:center;` +
            `border-radius:50%;background:${shade};border:3px solid #fff;` +
            `box-shadow:0 2px 8px rgba(0,0,0,.5);font-size:16px;opacity:${opacity};position:relative"${d.tarjeta ? ` data-chofer-con-camion="${d.tarjeta.aviso ? "aviso" : "ok"}"` : ""}>🚚` +
            (d.tarjeta?.aviso ? `<span style="position:absolute;right:-5px;top:-5px;width:13px;height:13px;border-radius:50%;background:#f59e0b;border:2px solid #fff;font:700 9px/13px sans-serif;color:#fff;text-align:center">!</span>` : "") +
            `</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });
        const marker = L.marker([d.lat, d.lng], { icon, zIndexOffset: 1500 }).addTo(mapRef.current!);
        marker.bindTooltip(soloTexto(d.label ?? d.driver), { direction: "top" });
        if (d.tarjeta) {
          marker.bindPopup(tarjetaDelChoferConCamion(d.tarjeta), { autoPan: false });
          if (abierta === d.driver) { marker.openPopup(); liveAbiertoRef.current = d.driver; }
          marker.on("popupopen", () => { liveAbiertoRef.current = d.driver; });
          marker.on("popupclose", () => { if (liveAbiertoRef.current === d.driver && mapRef.current?.hasLayer(marker)) liveAbiertoRef.current = null; });
        }
        liveLayerRef.current.push(marker);
      }
    })();
    return () => { cancelled = true; };
  }, [liveDrivers]);

  // Los camiones de la empresa por su rastreador (TrackSolid, D-900): cuadrado con 🚛, etiqueta debajo y, al tocarlo,
  // su tarjeta en el sitio. Las marcas se MUEVEN de un refresco a otro (por IMEI), así la tarjeta abierta no se cierra.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      const vistos = new Set<string>();
      for (const c of trucks) {
        vistos.add(c.id);
        const firma = `${c.color}|${c.estado}|${c.etiqueta}`;
        const icon = () => L.divIcon({
          className: "",
          html: `<div data-camion-tracksolid="${c.estado}" style="position:relative;width:${LADO_DEL_CAMION}px;height:${LADO_DEL_CAMION}px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))">${svgDelCamion(c.color, c.estado)}${etiquetaHtmlDelCamion(c)}</div>`,
          iconSize: [LADO_DEL_CAMION, LADO_DEL_CAMION],
          iconAnchor: [17, 19],
        });
        let it = trucksRef.current.get(c.id);
        if (!it) {
          const marker = L.marker([c.lat, c.lng], { icon: icon(), zIndexOffset: Z_CAMION }).addTo(mapRef.current!);
          marker.bindPopup(tarjetaDelCamion(c), { autoPan: false });
          it = { marker, firma };
          trucksRef.current.set(c.id, it);
        } else {
          it.marker.setLatLng([c.lat, c.lng]);
          if (it.firma !== firma) { it.marker.setIcon(icon()); it.firma = firma; }
          it.marker.setPopupContent(tarjetaDelCamion(c));
        }
      }
      for (const [k, it] of trucksRef.current) if (!vistos.has(k)) { it.marker.remove(); trucksRef.current.delete(k); }
    })();
    return () => { cancelled = true; };
  }, [trucks]);

  // Keep the single "picked" marker in sync (manual pin picker mode).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !mapRef.current) return;
      pickMarkerRef.current?.remove();
      pickMarkerRef.current = null;
      if (pickedPoint) {
        const icon = L.divIcon({
          className: "",
          html: `<div style="font-size:28px;line-height:1;transform:translate(-50%,-90%)">📍</div>`,
          iconSize: [0, 0],
        });
        pickMarkerRef.current = L.marker(pickedPoint, { icon }).addTo(mapRef.current);
      }
    })();
    return () => { cancelled = true; };
  }, [pickedPoint]);

  return <div ref={containerRef} style={{ height, borderRadius: 12, border: "1px solid var(--line)" }} />;
}
