"use client";

import { useEffect, useRef, useState } from "react";
import { useData } from "@/lib/data-provider";
import { diaDelPunto, topeDelDia } from "@/lib/corte-del-gps";
import { shouldSend, heartbeatDue, HEARTBEAT_MS, MIN_MOVE_M } from "@/lib/location-filter";
import { directUploadAvailable, isNativeApp, paraElRelojNativo, startDirectUpload, startNativeWatch, startTimedPositions, type NativeFix } from "@/lib/native-bridge";

/** D-838: la llave del turno para que Android suba las posiciones solo. null si no se pudo (la página sube como antes). */
async function pideLlaveDeGps(): Promise<string | null> {
  try {
    const r = await fetch("/api/gps/token", { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { token?: string };
    return typeof j.token === "string" ? j.token : null;
  } catch { return null; }
}

// ============================================================
// Shares the driver's position with the office WHILE THEY ARE ON SHIFT.
//
// Deliberately shift-bound: tracking starts at clock-in and stops at
// clock-out, so the app never records where someone is on their own time.
//
// Inside the driver APK this runs through Android's foreground service, so it
// keeps reporting with the phone locked in the truck — and Android shows a
// permanent notification the whole time.
//
// The browser fallback below (the page's own geolocation, only while the app is
// open) is IMPLEMENTED but NOT REACHABLE today: LocationTracker.tsx only turns
// this hook on inside the APK (`return isNativeApp()`), on purpose — a browser
// is someone reviewing, not someone driving. A driver in mobile Chrome reports
// nothing, and status stays "off". Enabling the fallback is the owner's call
// (G-26, D-198); this comment used to promise it as if it were live (D-044).
// ============================================================

export type LocationStatus = "off" | "starting" | "live" | "denied" | "unavailable";

/**
 * How often the native side offers a position regardless of movement.
 *
 * Note this is the OFFER rate, not the storage rate: each one still goes
 * through shouldSend, so a parked truck is written once per HEARTBEAT_MS
 * (5 min) and the one-minute offers in between are dropped. Roughly 170 rows
 * across an eight-hour day (the estimate in location-filter.ts).
 *
 * That indirection is the point. The heartbeat used to be a JavaScript timer,
 * and Android suspends those the moment the app is backgrounded — so it never
 * fired when it was most needed. Now the beat comes from native code that
 * keeps running, and shouldSend simply decides which offers are worth a row.
 *
 * Offering more often than the heartbeat also means a truck that starts moving
 * is noticed within a minute rather than five.
 */
const TIMED_INTERVAL_MS = 15_000; // D-831: era 60 s; el reloj nativo sobrevive al segundo plano, así que es el que de verdad dibuja el recorrido.

interface BatteryManager { level: number }

/**
 * The phone's battery level, 0–100, or null when the browser won't say.
 *
 * Recorded with every fix because it is the first thing anyone asks when a
 * truck vanishes off the map — "was the phone dead?" — and until now the
 * column existed but was never filled, so the question had no answer.
 *
 * The BatteryManager is cached: `getBattery()` returns a live object, so it is
 * fetched once and read thereafter.
 */
let batteryRef: Promise<BatteryManager | null> | null = null;
async function batteryPct(): Promise<number | null> {
  if (typeof navigator === "undefined") return null;
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
  if (!nav.getBattery) return null;
  batteryRef ??= nav.getBattery().catch(() => null);
  const b = await batteryRef;
  if (!b || typeof b.level !== "number") return null;
  return Math.max(0, Math.min(100, Math.round(b.level * 100)));
}

/**
 * Watch and report position while `active` is true. `sinRed`: el turno se marcó sin señal y aún no llegó al servidor; mientras,
 * Android no sube solo (la ingesta tira lo que no cae en un turno que ella conozca) y la página lo hace, con su propia cola. En
 * cuanto llega, la página le pasa la subida a Android: es el único que sigue con el teléfono bloqueado y se apaga en el corte.
 */
export function useLiveLocation(active: boolean, sinRed = false): { status: LocationStatus; lastAt: string | null; native: boolean } {
  const { pushLocation } = useData();
  const [status, setStatus] = useState<LocationStatus>("off");
  const [lastAt, setLastAt] = useState<string | null>(null);
  const [native, setNative] = useState(false);
  const lastRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
  // The newest fix the phone offered, whether or not it was worth writing.
  // The heartbeat re-sends this when the truck stops moving and the watcher
  // therefore stops calling back at all.
  const latestFixRef = useRef<NativeFix | null>(null);
  // Keep the latest pushLocation without restarting the GPS watch on rerender.
  const pushRef = useRef(pushLocation);
  pushRef.current = pushLocation;
  // One push at a time (G-22, D-200). D-835: what arrives while a push is in flight WAITS in `pendingRef` instead of
  // being dropped. Android hands a backgrounded app its fixes in one burst when it wakes; dropping all but the first
  // is what drew Ernesto's 20-minute straight lines on 2026-11-04.
  const inFlightRef = useRef(false);
  const pendingRef = useRef<NativeFix[]>([]);
  // The last fix that passed the filter (queued or sent): the burst is filtered against it, by the DEVICE's clock.
  const acceptedRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
  // D-838: con la APK 7, Android sube las posiciones solo: la página ya no sube nada, solo enseña el estado.
  const directRef = useRef(false);
  const sinRedRef = useRef(sinRed);
  sinRedRef.current = sinRed;
  const entregaRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!active) { setStatus("off"); lastRef.current = null; acceptedRef.current = null; pendingRef.current = []; return; }
    // D-835: a fix taken before tracking started is the previous trip's last position, not where the truck is.
    const startedAt = Date.now();
    // Nada capturado desde las 7 PM del día en que empezó: una página congelada despierta al día siguiente con la noche en cola.
    const tope = topeDelDia(diaDelPunto(startedAt));

    let cancelled = false;
    let stopNative: (() => void) | null = null;
    let stopTimed: (() => void) | null = null;
    let stopDirect: (() => void) | null = null;
    let browserWatchId: number | null = null;
    let vigilante: { watcherId?: string } | null = null;
    let entregando = false;
    // Lo capturado antes de este instante lo sube la página aunque le llegue después: Android empezó aquí. 0 = Android desde el principio.
    let desdeAndroid = 0;

    // D-838 (APK 7): Android sube las posiciones solo, cada 5 s / 10 m, aunque la página esté congelada. La llave se renueva cada
    // vez que la app vuelve al frente. false si esta APK no sabe, el turno aún no está en el servidor o no hubo llave: sube la página.
    const pasaAAndroid = async (alEmpezar = false): Promise<boolean> => {
      if (cancelled || entregando || !vigilante || directRef.current || sinRedRef.current || !directUploadAvailable()) return false;
      entregando = true;
      try {
        const llave = await pideLlaveDeGps();
        const directo = llave && !cancelled ? await startDirectUpload(`${window.location.origin}/api/gps/ingest`, llave, () => {
          if (cancelled) return;
          setStatus("live"); setLastAt(new Date().toISOString());
        }, undefined, vigilante.watcherId) : null;
        if (cancelled) { directo?.stop(); return false; }
        if (!directo) return false;
        desdeAndroid = alEmpezar ? 0 : Date.now();
        directRef.current = true;
        const renueva = () => { if (!document.hidden) void pideLlaveDeGps().then((t) => { if (t && !cancelled) directo.renueva(t); }); };
        document.addEventListener("visibilitychange", renueva);
        stopDirect = () => { document.removeEventListener("visibilitychange", renueva); directo.stop(); directRef.current = false; };
        // Sin reloj propio puede quedar el de la página anterior a una recarga: con Android subiendo, sobra.
        if (stopTimed) stopTimed(); else paraElRelojNativo();
        stopTimed = null;
        return true;
      } finally { entregando = false; }
    };
    entregaRef.current = () => void pasaAAndroid();

    // Shared by both sources: filter, then write.
    const report = async (fix: NativeFix) => {
      if (cancelled) return;
      setStatus("live");
      latestFixRef.current = fix;
      // D-835: the interval is measured on the DEVICE's clock (when the fix was taken), not when the callback ran:
      // a burst of 20 minutes of fixes delivered in one second is 20 minutes of road, not 240 duplicates.
      const at = Date.parse(fix.recorded_at ?? "") || Date.now();
      // D-838: con la subida directa de Android, la página no sube nada (no duplicar filas).
      if (directRef.current && at >= desdeAndroid) { setLastAt(new Date().toISOString()); return; }
      if (at < startedAt - 60_000) return;
      if (at >= tope) return;
      if (!shouldSend({ lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy_m }, acceptedRef.current, at)) return;
      acceptedRef.current = { lat: fix.lat, lng: fix.lng, at };
      pendingRef.current.push(fix);
      if (inFlightRef.current) return;
      // Drain in order. G-22 (D-200): `lastRef` (what the heartbeat trusts) advances only when a push got through or was
      // queued for replay; a rejection leaves it where it was.
      inFlightRef.current = true;
      // Una ráfaga (cola de Android al despertar) marca "última vez" UNA vez al final, no una por posición.
      let algunaSubio = false;
      try {
        while (pendingRef.current.length && !cancelled) {
          const next = pendingRef.current.shift()!;
          let ok = false;
          try { ok = await pushRef.current({ ...next, battery_pct: await batteryPct() }); } catch { ok = false; }
          if (ok) { lastRef.current = { lat: next.lat, lng: next.lng, at: Date.now() }; algunaSubio = true; }
        }
      } finally {
        inFlightRef.current = false;
        if (algunaSubio && !cancelled) setLastAt(new Date().toISOString());
      }
    };

    // HEARTBEAT.
    //
    // The watcher only calls back when the truck moves MIN_MOVE_M (25 m), so a truck parked
    // at a long stop goes completely silent — indistinguishable in the data
    // from a phone whose app Android killed. That ambiguity is why "the app
    // paused" can't be proved after the fact, and it also trips the
    // dispatcher's 15-minute "not reporting" flag on drivers who are merely
    // unloading.
    //
    // So: while nothing new arrives, re-send the last known position. It is
    // stamped NOW because that is what it means — as of now, the driver is
    // still here and the app is still alive.
    //
    // LIMIT, measured in production: this is a JS timer, and Android suspends
    // the WebView's timers once the app is backgrounded — fixes captured
    // natively have shown up over an hour late, queued until the app woke. So
    // a PRESENT heartbeat proves the app is alive and foregrounded; a MISSING
    // one does not prove it is dead. Reliable background heartbeats would
    // need native work the GPS plugin doesn't offer.
    const beat = setInterval(() => {
      if (cancelled || directRef.current) return;
      // Sin llave al empezar (sin señal un momento), se vuelve a intentar.
      if (stopTimed) void pasaAAndroid();
      const fix = latestFixRef.current;
      const last = lastRef.current;
      if (!fix || !last || !heartbeatDue(last.at, Date.now())) return;
      const now = Date.now();
      if (inFlightRef.current || now >= tope) return;
      void (async () => {
        inFlightRef.current = true;
        let ok = false;
        try {
          ok = await pushRef.current({
            ...fix,
            // Standing still, by definition: this is the same point as last time.
            speed_mps: 0,
            recorded_at: new Date(now).toISOString(),
            battery_pct: await batteryPct(),
          });
        } finally { inFlightRef.current = false; }
        if (!ok || cancelled) return; // failed AND not queued: keep the window open, retry next beat
        lastRef.current = { lat: fix.lat, lng: fix.lng, at: now };
        setLastAt(new Date(now).toISOString());
      })();
    }, 60_000);

    // SEED A FIX ON EVERY WAKE-UP.
    //
    // The watcher only calls back after MIN_MOVE_M (25 m) of movement, and it deliberately
    // refuses the phone's cached position. So a driver who reopens the app
    // while parked reports NOTHING until the truck rolls — which is how a
    // reopened app took 45 minutes to come back as LIVE.
    //
    // The heartbeat can't rescue that either: it re-sends the last known
    // position, and after a restart there isn't one.
    //
    // So ask for a position outright whenever the app wakes: at start, and
    // every time the driver comes back to it. A fix up to two minutes old is
    // accepted here — recent enough to be where they actually are, and far
    // better than the alternative of nothing at all. (The watcher still
    // refuses cached fixes; this is a bounded exception, not the rule.)
    const seed = () => {
      if (cancelled || typeof navigator === "undefined" || !navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c = pos.coords;
          void report({
            lat: c.latitude,
            lng: c.longitude,
            accuracy_m: c.accuracy ?? null,
            speed_mps: c.speed ?? null,
            heading: c.heading ?? null,
            recorded_at: new Date(pos.timestamp || Date.now()).toISOString(),
          });
        },
        () => { /* no fix right now; the watcher and the next wake-up still try */ },
        { enableHighAccuracy: true, maximumAge: 120_000, timeout: 20_000 },
      );
    };
    seed();
    const onWake = () => { if (!document.hidden) seed(); };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);

    setStatus("starting");

    (async () => {
      // Preferred path: the APK's background service.
      if (isNativeApp()) {
        const stop = await startNativeWatch(
          (fix) => void report(fix),
          (_msg, denied) => { if (!cancelled) setStatus(denied ? "denied" : "unavailable"); },
          // Android forces a permanent notification for a background location
          // service and no app may suppress it, so this text is always visible
          // to the driver. Kept factual: the service does run for the duration
          // of the shift. Android additionally shows its own location indicator
          // in the status bar, independent of anything written here.
          {
            title: "RTG Hub",
            message: "Turno en curso",
          },
          MIN_MOVE_M,
        );
        if (cancelled) { stop?.(); return; }
        if (stop) {
          stopNative = stop;
          setNative(true);
          vigilante = stop;
          // Si no arranca, sigue el camino de siempre (abajo) y se vuelve a intentar.
          if (await pasaAAndroid(true) || cancelled) return;
          // Distance reporting alone leaves a parked truck silent for hours.
          // This adds a fix on a clock, so a stop is a stop rather than a
          // hole. Its own timestamps survive the app being backgrounded, so
          // the track is right even when the upload arrives in bursts.
          const stopClock = await startTimedPositions((f) => {
            void report({
              lat: f.lat,
              lng: f.lng,
              accuracy_m: f.accuracy ?? null,
              speed_mps: f.speed ?? null,
              heading: f.bearing ?? null,
              recorded_at: new Date(f.time ?? Date.now()).toISOString(),
            });
          }, TIMED_INTERVAL_MS, stop.watcherId);
          if (cancelled || directRef.current) { stopClock?.(); return; }
          stopTimed = stopClock;
          // El turno pudo llegar al servidor mientras arrancaba el reloj.
          void pasaAAndroid();
          return;
        }
        // No plugin despite being native — fall through to the browser API.
      }

      if (typeof navigator === "undefined" || !navigator.geolocation) {
        if (!cancelled) setStatus("unavailable");
        return;
      }
      browserWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          const c = pos.coords;
          void report({
            lat: c.latitude,
            lng: c.longitude,
            accuracy_m: c.accuracy ?? null,
            speed_mps: c.speed ?? null,
            heading: c.heading ?? null,
            recorded_at: new Date(pos.timestamp || Date.now()).toISOString(),
          });
        },
        (err) => { if (!cancelled) setStatus(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"); },
        {
          enableHighAccuracy: true,
          // A fix up to 20s old is fine — it avoids waking the GPS chip for
          // every callback, which is what actually drains a phone on a route.
          maximumAge: 20_000,
          timeout: 30_000,
        },
      );
    })();

    return () => {
      cancelled = true;
      entregaRef.current = null;
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      clearInterval(beat);
      stopTimed?.();
      stopDirect?.();
      stopNative?.();
      if (browserWatchId != null) navigator.geolocation.clearWatch(browserWatchId);
    };
  }, [active]);

  useEffect(() => { if (!sinRed) entregaRef.current?.(); }, [sinRed]);

  return { status, lastAt, native };
}
