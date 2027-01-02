import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  installedApkVersion, installedFromPlay, pickSoftReloadJitter, safeToReload, shouldSoftReload, updateAvailable, webUpdateAvailable,
  SOFT_RELOAD_FALLBACK_MS, SOFT_RELOAD_IDLE_MS, SOFT_RELOAD_JITTER_MAX_MS, type SoftReloadInput,
} from "./app-update";

const APK = (n: number) =>
  `Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 RDZDeliveries/${n}`;
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";

describe("installedApkVersion", () => {
  it("reads the build number the shell stamps on the user agent", () => {
    expect(installedApkVersion(APK(3))).toBe(3);
  });

  it("returns null in a plain browser", () => {
    expect(installedApkVersion(CHROME)).toBeNull();
    expect(installedApkVersion("")).toBeNull();
    expect(installedApkVersion(null)).toBeNull();
    expect(installedApkVersion(undefined)).toBeNull();
  });
});

describe("updateAvailable", () => {
  it("offers an update when the published build is newer", () => {
    expect(updateAvailable(APK(1), 2)).toBe(true);
  });

  it("stays quiet when the phone is already current", () => {
    expect(updateAvailable(APK(2), 2)).toBe(false);
  });

  it("never prompts a browser — there is nothing to install", () => {
    expect(updateAvailable(CHROME, 99)).toBe(false);
  });

  it("never prompts a Play install: Play delivers its updates (APK 17)", () => {
    expect(installedFromPlay(`${APK(17)} RDZPlay`)).toBe(true);
    expect(installedFromPlay(APK(17))).toBe(false);
    expect(updateAvailable(`${APK(1)} RDZPlay`, 2)).toBe(false);
    expect(updateAvailable(APK(1), 2)).toBe(true);   // sideload keeps the prompt
  });

  it("does not tell a newer test build to downgrade", () => {
    // Happens while a build is on a phone before its release is published.
    expect(updateAvailable(APK(5), 2)).toBe(false);
  });
});

// ---- Web update detection ---------------------------------------------------
describe("webUpdateAvailable", () => {
  it("spots a newer deploy", () => {
    expect(webUpdateAvailable("1.3.3", "1.3.4")).toBe(true);
  });

  it("says nothing when the page is current", () => {
    expect(webUpdateAvailable("1.3.4", "1.3.4")).toBe(false);
    expect(webUpdateAvailable("1.3.4", " 1.3.4 ")).toBe(false);   // whitespace is not a release
  });

  it("also picks up a rollback", () => {
    // A rollback is a change the page must take, not one to ignore because
    // the number went down.
    expect(webUpdateAvailable("1.3.4", "1.3.3")).toBe(true);
  });

  it("stays quiet when the server can't be read", () => {
    // A failing check that nags on every poll would train drivers to ignore it.
    expect(webUpdateAvailable("1.3.4", null)).toBe(false);
    expect(webUpdateAvailable("1.3.4", undefined)).toBe(false);
    expect(webUpdateAvailable("1.3.4", "")).toBe(false);
  });
});

describe("safeToReload", () => {
  const doc = (match: string | null) => ({ querySelector: (sel: string) => (match === sel ? ({} as Element) : null) });

  it("allows a reload on a quiet page", () => {
    expect(safeToReload(doc(null))).toBe(true);
  });

  it("refuses while a modal or sheet is open", () => {
    // The proof-of-delivery sheet is an .overlay; reloading through it would
    // discard a signature the driver just collected.
    expect(safeToReload(doc(".overlay"))).toBe(false);
  });

  it("refuses while something is being typed into", () => {
    expect(safeToReload(doc("input:focus, textarea:focus, select:focus"))).toBe(false);
  });

  it("refuses when there is no document at all", () => {
    expect(safeToReload(null)).toBe(false);
  });

  it("refuses while a form outside a modal holds unsaved edits (data-unsaved)", () => {
    expect(safeToReload(doc("[data-unsaved]"))).toBe(false);
  });
});

// ---- Soft refresh (D-563) ---------------------------------------------------
describe("shouldSoftReload", () => {
  const T0 = 1_000_000_000;
  const JITTER = 3 * 60_000;
  // A page that noticed at T0, whose jitter has just passed, nobody touching it since T0.
  const base: SoftReloadInput = {
    stale: true, trigger: "navigation", hidden: false, unsaved: false, alreadyTried: false,
    now: T0 + JITTER, detectedAt: T0, jitterMs: JITTER, lastInputAt: T0,
  };

  it("does not reload the moment the new version is seen — the jitter has to pass first", () => {
    expect(shouldSoftReload({ ...base, now: T0 })).toBe(false);
    expect(shouldSoftReload({ ...base, now: T0 + JITTER - 1 })).toBe(false);
  });

  it("reloads on a route navigation once the jitter has passed", () => {
    expect(shouldSoftReload({ ...base, trigger: "navigation", now: T0 + JITTER })).toBe(true);
  });

  it("a lunch break is not idle: an hour stale with nobody touching it does not reload (D-NEXT)", () => {
    const now = T0 + JITTER + 60 * 60_000;
    expect(shouldSoftReload({ ...base, trigger: "idle", now, lastInputAt: T0 })).toBe(false);
    // Long stale, but someone was here an hour ago: still no.
    const late = T0 + JITTER + 24 * 60 * 60_000;
    expect(shouldSoftReload({ ...base, trigger: "idle", now: late, lastInputAt: late - 60 * 60_000 })).toBe(false);
  });

  it("never reloads a page that is not stale", () => {
    expect(shouldSoftReload({ ...base, stale: false })).toBe(false);
  });

  it("never reloads with unsaved work on screen", () => {
    expect(shouldSoftReload({ ...base, unsaved: true })).toBe(false);
  });

  it("never reloads a hidden page", () => {
    expect(shouldSoftReload({ ...base, hidden: true })).toBe(false);
  });

  it("does not loop: one automatic attempt per served version", () => {
    expect(shouldSoftReload({ ...base, alreadyTried: true })).toBe(false);
  });

  it("an idle tick alone does not reload before the fallback window", () => {
    const now = T0 + JITTER + SOFT_RELOAD_FALLBACK_MS - 1;
    expect(shouldSoftReload({ ...base, trigger: "idle", now, lastInputAt: T0 })).toBe(false);
  });

  it("idle fallback: nobody stays on the old version forever on a page left open", () => {
    const now = T0 + JITTER + SOFT_RELOAD_FALLBACK_MS;
    expect(shouldSoftReload({ ...base, trigger: "idle", now, lastInputAt: now - SOFT_RELOAD_IDLE_MS })).toBe(true);
  });

  it("idle fallback waits while someone is using the page", () => {
    const now = T0 + JITTER + SOFT_RELOAD_FALLBACK_MS;
    expect(shouldSoftReload({ ...base, trigger: "idle", now, lastInputAt: now - SOFT_RELOAD_IDLE_MS + 1 })).toBe(false);
  });

  it("idle fallback also respects unsaved work", () => {
    const now = T0 + JITTER + SOFT_RELOAD_FALLBACK_MS;
    expect(shouldSoftReload({ ...base, trigger: "idle", now, lastInputAt: T0, unsaved: true })).toBe(false);
  });
});

// The rule above is only as good as what the banner feeds it (the component is a .tsx the
// test can't import). These read the source for the arguments that decide the outcome.
describe("AppUpdateBanner feeds shouldSoftReload", () => {
  const src = readFileSync(join(process.cwd(), "src/components/AppUpdateBanner.tsx"), "utf8").split("\r\n").join("\n");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("passes the real unsaved/hidden/already-tried state, not constants", () => {
    expect(code).toContain("unsaved: !safeToReload(document),");
    expect(code).toContain("hidden: document.hidden,");
    expect(code).toContain("alreadyTried: softReloadTried(served),");
    expect(code).toContain("jitterMs: jitterRef.current,");
  });

  it("a route change is a trigger; coming back to the tab is not, it only counts as activity (D-NEXT)", () => {
    expect(code).toContain('attemptRef.current?.("navigation")');
    expect([...code.matchAll(/attempt\("(\w+)"\)/g)].map((m) => m[1])).toEqual(["idle"]);
    expect(code).toContain('document.addEventListener("visibilitychange", onInput);');
    expect(code).toContain("const onInput = () => { lastInputRef.current = Date.now(); };");
  });

  it("reloads in exactly one place, and only after the rule said yes", () => {
    // La recarga vive en `conexion/recarga.ts`, que espera a que el sitio conteste y avisa al cronómetro antes.
    expect(code).not.toContain("location.reload()");
    expect(code.split("recargaCuandoConteste();").length - 1).toBe(1);
    const recarga = readFileSync(join(process.cwd(), "src/lib/conexion/recarga.ts"), "utf8");
    expect(recarga.split("window.location.reload()").length - 1).toBe(1);
    expect(recarga.indexOf('new Event("rtg:before-reload")')).toBeLessThan(recarga.indexOf("window.location.reload()"));
    const i = code.indexOf("if (!go) return;");
    expect(i).toBeGreaterThan(-1);
    expect(code.indexOf("reloadSola();", i)).toBeGreaterThan(i);
    expect(code.slice(0, i)).not.toMatch(/reload(?:Now|Sola)\(\);/);
    // La que decide la app vuelve a mirar si hay algo a medias DESPUÉS de esperar al sitio.
    expect(recarga.replace(/\r\n/g, "\n")).toContain("await esperaAlSitio();\n  if (paginaLibre()) recarga();");
  });
});

describe("pickSoftReloadJitter", () => {
  it("spreads clients across [0, 5 min)", () => {
    expect(SOFT_RELOAD_JITTER_MAX_MS).toBe(5 * 60_000);
    expect(pickSoftReloadJitter(() => 0)).toBe(0);
    expect(pickSoftReloadJitter(() => 0.5)).toBe(150_000);
    const top = pickSoftReloadJitter(() => 0.9999999);
    expect(top).toBeLessThan(SOFT_RELOAD_JITTER_MAX_MS);
    expect(top).toBeGreaterThan(SOFT_RELOAD_JITTER_MAX_MS - 1_000);
  });

  it("a broken random source never yields a negative or out-of-range delay", () => {
    expect(pickSoftReloadJitter(() => -3)).toBe(0);
    expect(pickSoftReloadJitter(() => 7)).toBeLessThan(SOFT_RELOAD_JITTER_MAX_MS);
    expect(pickSoftReloadJitter(() => NaN)).toBe(0);
  });
});

describe("D-638: el APK publicado, el aviso y la cáscara dicen el mismo número", () => {
  it("LATEST_APK_VERSION_CODE = versionCode de build.gradle = RDZDeliveries/<n> de capacitor.config.ts; y el manifiesto pide la cámara", async () => {
    const { readFileSync } = await import("node:fs");
    const { LATEST_APK_VERSION_CODE } = await import("./app-update");
    const gradle = readFileSync("mobile/android/app/build.gradle", "utf8");
    const config = readFileSync("mobile/capacitor.config.ts", "utf8");
    const manifiesto = readFileSync("mobile/android/app/src/main/AndroidManifest.xml", "utf8");
    // La cáscara y su versionCode dicen SIEMPRE lo mismo. La APK compilada puede ir ADELANTE de la publicada (APK 15/16 se
    // compila y se prueba en teléfonos antes de subirla); el aviso se sube a ese número solo al publicarla.
    const versionCode = Number(/versionCode (\d+)/.exec(gradle)?.[1]);
    expect(Number(/appendUserAgent: "RDZDeliveries\/(\d+)"/.exec(config)?.[1])).toBe(versionCode);
    expect(versionCode).toBeGreaterThanOrEqual(LATEST_APK_VERSION_CODE);
    // 15 y 16 se compilaron pero no se publicaron como APK; 17 es la de Play. 18 trae la actualización de Play, 19 el corte del GPS y 20 el botón «Atrás». Hasta 6 por delante.
    expect(versionCode - LATEST_APK_VERSION_CODE).toBeLessThanOrEqual(6);
    expect(LATEST_APK_VERSION_CODE).toBeGreaterThanOrEqual(6);
    // La cámara de varias fotos (D-637) usa getUserMedia: sin el permiso declarado, Android lo niega sin preguntar.
    expect(manifiesto).toContain('<uses-permission android:name="android.permission.CAMERA" />');
  });
});
