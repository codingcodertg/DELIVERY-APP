"use client";

import { useEffect, useRef, useState } from "react";
import { loadGoogleMaps, MAPS_MAP_ID } from "@/lib/google-maps-loader";
import { colorZona, ESTILO_ZONA } from "@/lib/delivery-zone";
import { casaDeTienda, dibujoTiendaUrl, estiloTienda, Z_CASITA_DESPACHO } from "@/lib/store-pins";
import { centroInicial, encuadreFinal } from "@/lib/encuadre-del-mapa";
import type { LiveDriver, MapLine, MapPoint, StoreMarker } from "@/components/LeafletMap";
import { unCamionPorChofer } from "@/lib/recorrido-contra-plan";
import { LADO_DEL_CAMION, svgDelCamion, tarjetaDelCamion, tarjetaDelChoferConCamion, Z_CAMION, type TruckMarker } from "@/lib/tracksolid/marca";

// ============================================================
// The dispatch map, drawn with the Google Maps JavaScript API.
//
// Deliberately exposes the SAME props as LeafletMap so the Map and Routes
// pages are untouched by the switch — see MapView, which picks between them.
// Everything the pages rely on is reproduced here: order pins (plain dots and
// numbered route stops), traced routes with dashing and side-by-side offsets,
// store landmarks, live driver trucks with accuracy halos, framing, and the
// right-click pin picker used by the order form.
// ============================================================

// Sin `center`, el mapa nace en el primer punto que sirve o en el centro de las tiendas (D-580; antes, un centro fijo
// del Valle): `centroInicial`, en lib/encuadre-del-mapa.

/** Marker artwork as data-URI SVG. Classic markers take an icon rather than
 * arbitrary HTML, and an inline SVG keeps the look identical to the Leaflet
 * version without needing a Cloud-configured Map ID. */
function dotIcon(color: string, dimmed?: boolean): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">` +
    `<circle cx="9" cy="9" r="6" fill="${color}" stroke="#fff" stroke-width="2" opacity="${dimmed ? 0.45 : 1}"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function pinIcon(color: string, badge: string, dimmed?: boolean): string {
  // A teardrop with the stop number inside, matching the route planner's pins.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="38" viewBox="0 0 32 38">` +
    `<g opacity="${dimmed ? 0.45 : 1}">` +
    `<path d="M16 1C8.8 1 3 6.8 3 14c0 9.2 13 23 13 23s13-13.8 13-23C29 6.8 23.2 1 16 1z" ` +
    `fill="${color}" stroke="#fff" stroke-width="2.5"/>` +
    `<text x="16" y="19" text-anchor="middle" font-family="sans-serif" font-size="12" ` +
    `font-weight="700" fill="#fff">${badge.replace(/[<>&]/g, "")}</text></g></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function storeIcon(): string {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(casaDeTienda())}`;
}

/** Grey once the fix has gone stale — the truck's last known spot, not where
 * it is. Colour carries that, rather than a subtle fade nobody notices on a
 * busy map. */
const STALE_GREY = "#8b95a3";

function truckIcon(color: string, stale?: boolean, aviso?: boolean): string {
  const fill = stale ? STALE_GREY : color;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">` +
    `<g opacity="${stale ? 0.75 : 1}">` +
    `<circle cx="18" cy="18" r="14" fill="${fill}" stroke="#fff" stroke-width="3"/>` +
    `<text x="18" y="24" text-anchor="middle" font-size="16"${stale ? ' opacity="0.65"' : ""}>🚚</text></g>` +
    // D-903: teléfono y camión llevan un rato separados — un punto ámbar, discreto, en la esquina.
    (aviso ? `<circle cx="29" cy="7" r="6" fill="#f59e0b" stroke="#fff" stroke-width="2"/><text x="29" y="10.5" text-anchor="middle" font-family="sans-serif" font-size="9" font-weight="700" fill="#fff">!</text>` : "") +
    `</svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

/** Dashes for a polyline — Google draws these as repeated symbols. */
function dashSymbols(maps: typeof google.maps) {
  return [{
    icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 3 },
    offset: "0",
    repeat: "12px",
  }];
}

/** La misma lista vacía en cada render: sin ella, el efecto de los camiones correría siempre. */
const SIN_CAMIONES: TruckMarker[] = [];

export function GoogleMapView({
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
  recentrar = 0,
}: {
  points?: MapPoint[];
  /** Contorno de la zona local, en verde y por debajo de todo (D-219). Opcional: sin él, este
   *  mapa se comporta exactamente igual que antes. */
  zone?: { lat: number; lng: number }[] | { lat: number; lng: number }[][];
  lines?: MapLine[];
  stores?: StoreMarker[];
  liveDrivers?: LiveDriver[];
  /** Los camiones por su rastreador GPS (TrackSolid, D-900). */
  trucks?: TruckMarker[];
  onPointClick?: (id: string) => void;
  onLineClick?: (id: string) => void;
  fitTo?: [number, number][];
  center?: [number, number];
  zoom?: number;
  pickable?: boolean;
  onPick?: (lat: number, lng: number) => void;
  pickedPoint?: [number, number] | null;
  /** Píxeles, o un largo de CSS (el Gestor pasa `var(--alto-mapa-gestor)`, D-862). */
  height?: number | string;
  /** D-1146: cada vez que este número cambia, el mapa vuelve a su encuadre (el botón «centrar» de `MapView`). */
  recentrar?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const mapsRef = useRef<typeof google.maps | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const markersRef = useRef<google.maps.Marker[]>([]);
  const storeMarkersRef = useRef<google.maps.Marker[]>([]);
  const liveRef = useRef<(google.maps.Marker | google.maps.Circle)[]>([]);
  // D-837: los camiones en vivo por chofer, para MOVERLOS en vez de borrarlos y volver a crearlos (parpadeaban).
  const liveByDriverRef = useRef(new Map<string, { marker: google.maps.Marker; circle: google.maps.Circle | null; icon: string; tarjeta: string | null }>());
  const liveInfoRef = useRef<google.maps.InfoWindow | null>(null);
  const liveAbiertoRef = useRef<string | null>(null);
  // D-837: lo último dibujado, para no repintar lo que no cambió.
  const pointsSigRef = useRef("");
  const linesById = useRef(new Map<string, { poly: google.maps.Polyline; borde: google.maps.Polyline | null; estilo: string }>());
  const linesRef = useRef<google.maps.Polyline[]>([]);
  const zoneRef = useRef<google.maps.Polygon | null>(null);
  const offsetLinesRef = useRef<{ poly: google.maps.Polyline; base: [number, number][]; offset: number }[]>([]);
  const pickMarkerRef = useRef<google.maps.Marker | null>(null);
  const hoverMarkerRef = useRef<google.maps.Marker | null>(null);
  const infoRef = useRef<google.maps.InfoWindow | null>(null);
  const trucksRef = useRef(new Map<string, { marker: google.maps.Marker; firma: string; tarjeta: string }>());
  const truckInfoRef = useRef<google.maps.InfoWindow | null>(null);
  const truckAbiertoRef = useRef<string | null>(null);
  const fitSigRef = useRef("");
  const recentradoRef = useRef(recentrar);

  // Callbacks change every render; keep them in refs so listeners bound once
  // stay current without rebuilding the map.
  const onPickRef = useRef(onPick); onPickRef.current = onPick;
  const onClickRef = useRef(onPointClick); onClickRef.current = onPointClick;
  const onLineClickRef = useRef(onLineClick); onLineClickRef.current = onLineClick;

  /**
   * En el selector de pin, el clic derecho SOBRE una marca (la tienda, el punto de la dirección) también marca: Google se lo
   * da a la marca y no al mapa, y «Guardar pin» se quedaba apagado sin decir nada (dueño, 2026-12-30). Va al punto exacto de
   * la marca: quien pulsa encima de la tienda quiere la tienda.
   */
  const marcaTambienElige = (marker: google.maps.Marker) => {
    marker.addListener("rightclick", () => {
      const p = marker.getPosition();
      if (p) onPickRef.current?.(p.lat(), p.lng());
    });
  };

  // ---- Create the map once ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const maps = await loadGoogleMaps();
        if (cancelled || !containerRef.current) return;
        mapsRef.current = maps;
        const start = center ? { lat: center[0], lng: center[1] } : centroInicial(points.map((p) => [p.lat, p.lng] as const), stores);
        const map = new maps.Map(containerRef.current, {
          center: start,
          zoom,
          // Sin tope de alejamiento (D-587): la región es el encuadre POR DEFECTO, no un candado. El dueño: «the map
          // has a lock on the zoom out». D-580 lo había puesto como tope; se quita.
          mapId: MAPS_MAP_ID || undefined,
          // Dispatch wants the map itself, not Google's chrome.
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "greedy",
        });
        mapRef.current = map;
        infoRef.current = new maps.InfoWindow({ disableAutoPan: true });

        if (pickable) {
          // Hover previews where the pin would land; RIGHT-click commits it.
          // A plain left-click would fire on every stray click while panning
          // around looking for the spot.
          map.addListener("mousemove", (e: google.maps.MapMouseEvent) => {
            if (!e.latLng) return;
            if (hoverMarkerRef.current) hoverMarkerRef.current.setPosition(e.latLng);
            else {
              hoverMarkerRef.current = new maps.Marker({
                map, position: e.latLng, clickable: false,
                icon: {
                  url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(
                    `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><text x="2" y="24" font-size="24" opacity="0.45">📍</text></svg>`)}`,
                  anchor: new maps.Point(6, 28),
                },
              });
            }
          });
          map.addListener("mouseout", () => { hoverMarkerRef.current?.setMap(null); hoverMarkerRef.current = null; });
          map.addListener("rightclick", (e: google.maps.MapMouseEvent) => {
            if (e.latLng) onPickRef.current?.(e.latLng.lat(), e.latLng.lng());
          });
        }

        // Pixel offsets are recomputed per zoom, same as the Leaflet version.
        map.addListener("zoom_changed", () => reapplyOffsets());
        setReady(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Shift a path sideways by `px` screen pixels, perpendicular to its
   * direction, so routes sharing a road sit beside each other instead of on
   * top. Computed in world coordinates scaled by zoom, so the gap looks
   * constant however far you zoom. */
  const offsetPath = (base: [number, number][], px: number): google.maps.LatLngLiteral[] => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!maps || !map || !px) return base.map(([lat, lng]) => ({ lat, lng }));
    const projection = map.getProjection();
    if (!projection) return base.map(([lat, lng]) => ({ lat, lng }));
    const scale = Math.pow(2, map.getZoom() ?? 11);
    const pts = base.map(([lat, lng]) => {
      const p = projection.fromLatLngToPoint(new maps.LatLng(lat, lng))!;
      return { x: p.x * scale, y: p.y * scale };
    });
    const out: google.maps.LatLngLiteral[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
      let nx = 0, ny = 0;
      if (prev) { const dx = cur.x - prev.x, dy = cur.y - prev.y; const len = Math.hypot(dx, dy) || 1; nx += -dy / len; ny += dx / len; }
      if (next) { const dx = next.x - cur.x, dy = next.y - cur.y; const len = Math.hypot(dx, dy) || 1; nx += -dy / len; ny += dx / len; }
      const nlen = Math.hypot(nx, ny) || 1;
      const moved = new maps.Point((cur.x + (nx / nlen) * px) / scale, (cur.y + (ny / nlen) * px) / scale);
      const ll = projection.fromPointToLatLng(moved)!;
      out.push({ lat: ll.lat(), lng: ll.lng() });
    }
    return out;
  };

  const reapplyOffsets = () => {
    for (const it of offsetLinesRef.current) it.poly.setPath(offsetPath(it.base, it.offset));
  };

  // ---- Zona local ----
  // El mismo polígono verde que pinta el mapa de Leaflet, con la geometría y el color salidos del
  // mismo módulo: `MapView` elige uno u otro según haya llave de navegador, y la zona tiene que
  // verse igual por los dos caminos. `zIndex: 0` y `clickable: false` para que quede debajo y no
  // robe el clic derecho con el que se suelta el pin.
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    zoneRef.current?.setMap(null);
    zoneRef.current = null;
    // Una zona puede venir en varias piezas (p. ej. Valle alto y Brownsville separados).
    const piezas = (zone && zone.length && Array.isArray(zone[0]) ? zone : [zone ?? []]) as { lat: number; lng: number }[][];
    if (!piezas.some((p) => p.length >= 3)) return;
    const color = colorZona();
    zoneRef.current = new maps.Polygon({
      map,
      paths: piezas.filter((p) => p.length >= 3).map((pz) => pz.map((p) => ({ lat: p.lat, lng: p.lng }))),
      strokeColor: color,
      strokeWeight: ESTILO_ZONA.strokeWeight,
      strokeOpacity: ESTILO_ZONA.strokeOpacity,
      fillColor: color,
      fillOpacity: ESTILO_ZONA.fillOpacity,
      clickable: false,
      zIndex: 0,
    });
  }, [zone, ready]);

  // ---- Routes ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    // D-837: una línea con el mismo id y el mismo estilo se ALARGA (setPath); solo se crea lo nuevo y se quita lo que ya no
    // está. Antes se borraban y creaban todas a cada posición nueva del chofer: el Recorrido parpadeaba cada segundo.
    const vivos = new Set<string>();
    linesRef.current = [];
    offsetLinesRef.current = [];
    // Dimmed first so focused routes paint over them.
    const ordered = [...lines].sort((a, b) => Number(!!b.dimmed) - Number(!!a.dimmed));
    for (const line of ordered) {
      if (line.positions.length < 2) continue;
      const off = line.offset ?? 0;
      const estilo = `${line.color}|${!!line.dimmed}|${!!line.dashed}|${off}|${line.weight ?? ""}|${line.borde ?? ""}|${!!line.encima}`;
      const previa = linesById.current.get(line.id);
      if (previa && previa.estilo === estilo) {
        previa.poly.setPath(offsetPath(line.positions, off));
        previa.borde?.setPath(offsetPath(line.positions, off));
        vivos.add(line.id);
        linesRef.current.push(previa.poly);
        offsetLinesRef.current.push({ poly: previa.poly, base: line.positions, offset: off });
        if (previa.borde) offsetLinesRef.current.push({ poly: previa.borde, base: line.positions, offset: off });
        continue;
      }
      previa?.poly.setMap(null);
      previa?.borde?.setMap(null);
      const ancho = line.weight ?? (line.dimmed ? 4 : 6);
      // D-846: lo manejado va ENCIMA de la ruta planeada (z 4, su borde z 3); lo planeado, debajo, como siempre.
      const z = line.encima ? 4 : line.dimmed ? 1 : 2;
      const borde = line.borde && !line.dashed ? new maps.Polyline({
        map,
        path: offsetPath(line.positions, off),
        strokeColor: line.borde,
        strokeWeight: ancho + 4,
        strokeOpacity: line.dimmed ? 0.3 : 0.9,
        clickable: false,
        zIndex: z - 1,
      }) : null;
      const poly = new maps.Polyline({
        map,
        path: offsetPath(line.positions, off),
        strokeColor: line.color,
        strokeWeight: ancho,
        strokeOpacity: line.dashed ? 0 : (line.dimmed ? 0.3 : 0.95),
        icons: line.dashed ? dashSymbols(maps) : undefined,
        zIndex: z,
      });
      if (onLineClickRef.current) {
        poly.addListener("click", () => onLineClickRef.current?.(line.id));
      }
      linesRef.current.push(poly);
      offsetLinesRef.current.push({ poly, base: line.positions, offset: off });
      if (borde) offsetLinesRef.current.push({ poly: borde, base: line.positions, offset: off });
      linesById.current.set(line.id, { poly, borde, estilo });
      vivos.add(line.id);
    }
    for (const [id, l] of linesById.current) if (!vivos.has(id)) { l.poly.setMap(null); l.borde?.setMap(null); linesById.current.delete(id); }
  }, [lines, ready]);

  // ---- Order pins ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    // D-837: los mismos pines no se repintan (una lista nueva con lo mismo dentro era un parpadeo).
    const sig = JSON.stringify(points.map((p) => [p.id, p.lat, p.lng, p.color, p.badge, p.dimmed, p.label, p.offset?.x, p.offset?.y]));
    if (sig === pointsSigRef.current && markersRef.current.length) return;
    pointsSigRef.current = sig;
    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];
    const ordered = [...points].sort((a, b) => Number(!!b.dimmed) - Number(!!a.dimmed));
    for (const p of ordered) {
      const marker = new maps.Marker({
        map,
        position: { lat: p.lat, lng: p.lng },
        title: p.label,
        zIndex: p.dimmed ? 10 : 500,
        icon: p.badge
          // El ancla lleva restado el desplazamiento del abanico (D-367): mover el icono a la derecha es anclar más a la izquierda.
          ? { url: pinIcon(p.color, p.badge, p.dimmed), anchor: new maps.Point(16 - (p.offset?.x ?? 0), 36 - (p.offset?.y ?? 0)) }
          : { url: dotIcon(p.color, p.dimmed), anchor: new maps.Point(9 - (p.offset?.x ?? 0), 9 - (p.offset?.y ?? 0)) },
      });
      marker.addListener("click", () => onClickRef.current?.(p.id));
      if (pickable) marcaTambienElige(marker);
      markersRef.current.push(marker);
    }
  }, [points, ready]);

  // ---- Store landmarks ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    storeMarkersRef.current.forEach((m) => m.setMap(null));
    storeMarkersRef.current = [];
    for (const s of stores) {
      if (s.lat == null || s.lng == null) continue;
      // Con papel (el selector de pin de la ficha): el cuadrado del módulo compartido, el mismo
      // SVG que dibuja el mapa de Leaflet. Sin papel: la casita azul de los mapas de despacho (D-348).
      const estilo = s.papel ? estiloTienda(s.papel) : null;
      const dib = estilo ? dibujoTiendaUrl(estilo, s.name) : null;
      const marker = new maps.Marker({
        map,
        position: { lat: s.lat, lng: s.lng },
        title: `🏬 ${s.name}`,
        // Debajo del pin de la orden, encima del apagado (D-365): ver `Z_CASITA_DESPACHO`.
        zIndex: estilo ? estilo.zIndex : Z_CASITA_DESPACHO,
        icon: dib
          ? { url: dib.url, anchor: new maps.Point(dib.anclaX, dib.anclaY) }
          : { url: storeIcon(), anchor: new maps.Point(13, 13) },
      });
      if (pickable) marcaTambienElige(marker);
      storeMarkersRef.current.push(marker);
    }
  }, [stores, ready]);

  // ---- Live drivers ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    // D-837: cada camión se MUEVE (setPosition) en vez de borrarse y crearse: así no parpadea a cada posición nueva.
    const vistos = new Set<string>();
    liveRef.current = [];
    // D-846: UNA marca por chofer, la de su posición más nueva, aunque la lista traiga dos posiciones suyas.
    for (const d of unCamionPorChofer(liveDrivers)) {
      if (d.lat == null || d.lng == null) continue;
      const stale = (d.ageMin ?? 0) > 10;
      const icon = truckIcon(d.color, stale, !!d.tarjeta?.aviso);
      const tarjeta = d.tarjeta ? tarjetaDelChoferConCamion(d.tarjeta) : null;
      const pos = { lat: d.lat, lng: d.lng };
      const conCirculo = !!(d.accuracy_m && d.accuracy_m > 25);
      let it = liveByDriverRef.current.get(d.driver);
      if (!it) {
        it = { marker: new maps.Marker({ map, position: pos, title: d.label ?? d.driver, zIndex: 1500, icon: { url: icon, anchor: new maps.Point(18, 18) } }), circle: null, icon, tarjeta };
        const nuevo = it;
        // D-903: con camión hoy, la marca abre su tarjeta en el sitio (sin camión no hay tarjeta y no pasa nada).
        nuevo.marker.addListener("click", () => {
          if (!nuevo.tarjeta) return;
          if (!liveInfoRef.current) {
            liveInfoRef.current = new maps.InfoWindow({ disableAutoPan: true });
            liveInfoRef.current.addListener("closeclick", () => { liveAbiertoRef.current = null; });
          }
          liveAbiertoRef.current = d.driver;
          liveInfoRef.current.setContent(nuevo.tarjeta);
          liveInfoRef.current.open({ map, anchor: nuevo.marker });
        });
        liveByDriverRef.current.set(d.driver, it);
      } else {
        it.tarjeta = tarjeta;
        if (liveAbiertoRef.current === d.driver) { if (tarjeta) liveInfoRef.current?.setContent(tarjeta); else { liveInfoRef.current?.close(); liveAbiertoRef.current = null; } }
        it.marker.setPosition(pos);
        it.marker.setTitle(d.label ?? d.driver);
        if (it.icon !== icon) { it.marker.setIcon({ url: icon, anchor: new maps.Point(18, 18) }); it.icon = icon; }
      }
      if (conCirculo) {
        const opts = { center: pos, radius: d.accuracy_m!, strokeColor: stale ? STALE_GREY : d.color, strokeOpacity: stale ? 0.25 : 0.5, fillColor: stale ? STALE_GREY : d.color, fillOpacity: stale ? 0.05 : 0.12 };
        if (it.circle) it.circle.setOptions(opts);
        else it.circle = new maps.Circle({ map, strokeWeight: 1, clickable: false, ...opts });
      } else if (it.circle) { it.circle.setMap(null); it.circle = null; }
      vistos.add(d.driver);
      liveRef.current.push(it.marker);
      if (it.circle) liveRef.current.push(it.circle);
    }
    for (const [k, it] of liveByDriverRef.current) if (!vistos.has(k)) { if (liveAbiertoRef.current === k) { liveInfoRef.current?.close(); liveAbiertoRef.current = null; } it.marker.setMap(null); it.circle?.setMap(null); liveByDriverRef.current.delete(k); }
  }, [liveDrivers, ready]);

  // ---- Camiones por su rastreador (TrackSolid, D-900) ----
  // Se MUEVEN por IMEI (como los de arriba, D-837). Al tocar uno se abre su tarjeta en el sitio, y un refresco la
  // actualiza sin cerrarla.
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    if (!truckInfoRef.current) {
      truckInfoRef.current = new maps.InfoWindow({ disableAutoPan: true });
      truckInfoRef.current.addListener("closeclick", () => { truckAbiertoRef.current = null; });
    }
    const info = truckInfoRef.current;
    const vistos = new Set<string>();
    for (const c of trucks) {
      vistos.add(c.id);
      const firma = `${c.color}|${c.estado}`;
      const pos = { lat: c.lat, lng: c.lng };
      const icono = () => ({ url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svgDelCamion(c.color, c.estado))}`, anchor: new maps.Point(17, 19), labelOrigin: new maps.Point(17, LADO_DEL_CAMION + 8) });
      const etiqueta = { text: c.etiqueta, className: "etiqueta-camion", fontSize: "11px", fontWeight: "700", color: c.estado === "stale" ? "#475569" : "#0f172a" };
      const it = trucksRef.current.get(c.id);
      if (!it) {
        const marker = new maps.Marker({ map, position: pos, zIndex: Z_CAMION, icon: icono(), label: etiqueta });
        const nuevo = { marker, firma, tarjeta: tarjetaDelCamion(c) };
        marker.addListener("click", () => {
          truckAbiertoRef.current = c.id;
          info.setContent(nuevo.tarjeta);
          info.open({ map, anchor: marker });
        });
        trucksRef.current.set(c.id, nuevo);
      } else {
        it.marker.setPosition(pos);
        it.marker.setLabel(etiqueta);
        if (it.firma !== firma) { it.marker.setIcon(icono()); it.firma = firma; }
        it.tarjeta = tarjetaDelCamion(c);
        if (truckAbiertoRef.current === c.id) info.setContent(it.tarjeta);
      }
    }
    for (const [k, it] of trucksRef.current) {
      if (vistos.has(k)) continue;
      if (truckAbiertoRef.current === k) { info.close(); truckAbiertoRef.current = null; }
      it.marker.setMap(null);
      trucksRef.current.delete(k);
    }
  }, [trucks, ready]);

  // ---- Framing ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    // D-1146: «centrar» pide el encuadre otra vez aunque los puntos sean los mismos (la persona movió o acercó el mapa).
    const pedido = recentradoRef.current !== recentrar;
    if (pedido) { recentradoRef.current = recentrar; fitSigRef.current = ""; }
    // Fuera el 0,0, lo no numérico y lo que cae a más de 300 km de las tiendas; sin nada válido, la región (D-580).
    const enc = encuadreFinal(fitTo, stores);
    if (!enc) {
      // Un mapa que no encuadra (la ficha, Almacén): «centrar» lo devuelve a donde nació.
      if (pedido) { map.setCenter(center ? { lat: center[0], lng: center[1] } : centroInicial(points.map((p) => [p.lat, p.lng] as const), stores)); map.setZoom(zoom); }
      return;
    }
    const sig = JSON.stringify(enc.validos);
    if (sig === fitSigRef.current) return;
    fitSigRef.current = sig;
    if (enc.descartados.length && process.env.NODE_ENV !== "production") {
      console.warn(`[mapa] ${enc.descartados.length} punto(s) fuera del encuadre (0,0, no numéricos o a >300 km de las tiendas)`, enc.descartados);
    }
    const bounds = new maps.LatLngBounds();
    for (const [lat, lng] of enc.validos) bounds.extend({ lat, lng });
    map.fitBounds(bounds, 45);
    // fitBounds can zoom in absurdly far on a single point.
    const once = maps.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 14) map.setZoom(14);
    });
    return () => maps.event.removeListener(once);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `points`, `center` y `zoom` solo se leen al pulsar «centrar».
  }, [fitTo, stores, ready, recentrar]);

  // ---- Manual pin picker ----
  useEffect(() => {
    const maps = mapsRef.current, map = mapRef.current;
    if (!ready || !maps || !map) return;
    pickMarkerRef.current?.setMap(null);
    pickMarkerRef.current = null;
    if (pickedPoint) {
      pickMarkerRef.current = new maps.Marker({
        map,
        position: { lat: pickedPoint[0], lng: pickedPoint[1] },
        zIndex: 1000,       // por delante de la tienda (900): puesto encima de ella quedaba tapado
        clickable: false,   // el clic derecho pasa al mapa: así el pin se puede corregir un poco sin moverse de encima
        icon: {
          url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><text x="2" y="24" font-size="24">📍</text></svg>`)}`,
          anchor: new maps.Point(6, 28),
        },
      });
    }
  }, [pickedPoint, ready]);

  if (failed) {
    return (
      <div style={{ height, borderRadius: 12, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, textAlign: "center", fontSize: 13.5 }}>
        No se pudo cargar Google Maps. Revisa que la llave del navegador permita este dominio.
      </div>
    );
  }

  return <div ref={containerRef} style={{ height, borderRadius: 12, border: "1px solid var(--line)", overflow: "hidden" }} />;
}
