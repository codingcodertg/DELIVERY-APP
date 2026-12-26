import { afterEach, describe, it, expect, vi } from "vitest";
import { missingPermissions, type DriverPermissionState } from "./native-bridge";

// The gate built on this function locks a driver out of the app. Getting it
// wrong in the cautious direction leaves a truck untracked; getting it wrong in
// the strict direction leaves a driver standing at a customer's door unable to
// mark the delivery. These tests pin the second one down.
describe("missingPermissions", () => {
  it("reports nothing when there is no native bridge at all", () => {
    // A browser has none of these settings. Gating there would lock the office
    // out of its own app.
    expect(missingPermissions(null)).toEqual([]);
  });

  it("reports nothing for an APK too old to answer", () => {
    // permissionState() didn't exist before v1.3.3; every field is undefined.
    expect(missingPermissions({})).toEqual([]);
  });

  it("never counts an ABSENT setting as denied", () => {
    // Android 9: no background-location permission, no notification
    // permission, no hibernation. Only battery is readable, and it's granted.
    const old: DriverPermissionState = { location: true, battery: true, sdk: 28 };
    expect(missingPermissions(old)).toEqual([]);
  });

  it("counts only the ones explicitly denied", () => {
    const s: DriverPermissionState = {
      location: true,
      backgroundLocation: false,
      notifications: true,
      battery: false,
      hibernation: true,
    };
    expect(missingPermissions(s)).toEqual(["backgroundLocation", "battery"]);
  });

  it("reports every requirement when a driver denied the lot", () => {
    const s: DriverPermissionState = {
      location: false, backgroundLocation: false, notifications: false, battery: false, hibernation: false,
    };
    expect(missingPermissions(s)).toEqual(["location", "backgroundLocation", "notifications", "battery", "hibernation"]);
  });

  it("is empty once everything is granted, so the gate opens", () => {
    const s: DriverPermissionState = {
      location: true, backgroundLocation: true, notifications: true, battery: true, hibernation: true,
    };
    expect(missingPermissions(s)).toEqual([]);
  });

  it("ignores the descriptive fields that ride along", () => {
    // manufacturer/hasOemSettings/sdk are context, not requirements — and
    // hasOemSettings is false on most phones, which must not read as denied.
    const s: DriverPermissionState = {
      location: true, battery: true, manufacturer: "samsung", hasOemSettings: false, sdk: 34,
    };
    expect(missingPermissions(s)).toEqual([]);
  });

  it("orders the result so the driver is asked in a workable sequence", () => {
    // Background location cannot be granted before foreground location, so
    // foreground must always come first in the list the gate walks.
    const s: DriverPermissionState = { location: false, backgroundLocation: false };
    expect(missingPermissions(s)[0]).toBe("location");
  });
});

describe("D-492 · «No pausar la app»: abre «Info de la app» y dice los pasos", () => {
  it("el botón abre la info de la app; la pantalla dedicada queda de segundo botón; los pasos se ven", async () => {
    const { readFileSync } = await import("node:fs");
    const gate = readFileSync("src/components/DriverGate.tsx", "utf8");
    expect(gate).toContain('else if (k === "hibernation") await openAppSettingsPage();');
    expect(gate).toContain('action: t("Open app info", "Abrir info de la app")');
    expect(gate).toContain("data-pasos-no-pausar");
    expect(gate).toContain("onClick={() => void requestHibernationExemption()}");
    expect(gate).toContain("Pausar actividad de la app si no se usa");
  });
});

describe("recargar la página a media jornada (cada versión publicada lo hace) no deja a Android leyendo el GPS", () => {
  // Un Android de mentira: los vigilantes, el reloj y la subida directa sobreviven a location.reload(), como en el plugin.
  // sessionStorage también; la memoria de la página, no, y nadie corre su limpieza.
  let n = 0, vigilantes: string[] = [], minimo = 9, falla = false;
  const encendido = { directa: false, reloj: false };
  const plugins = {
    BackgroundGeolocation: {
      addWatcher: async () => { const id = `w${++n}`; vigilantes.push(id); return id; },
      removeWatcher: async ({ id }: { id: string }) => { if (falla) throw new Error("no"); vigilantes = vigilantes.filter((x) => x !== id); minimo = Math.min(minimo, vigilantes.length); },
      openSettings: async () => {},
    },
    BatteryGuard: {
      addListener: async () => ({ remove: () => {} }),
      startDirectUpload: async () => { encendido.directa = true; return { started: true }; }, stopDirectUpload: async () => { encendido.directa = false; return { stopped: true }; },
      startTimedPositions: async () => { encendido.reloj = true; return { started: true }; }, stopTimedPositions: async () => { encendido.reloj = false; return { stopped: true }; },
    },
  };
  const arranca = () => {
    vigilantes = []; minimo = 9; falla = false; encendido.directa = encendido.reloj = false;
    const almacen = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => void almacen.set(k, v) });
    vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: plugins } });
  };
  const pagina = async () => {
    vi.resetModules();
    const b = await import("./native-bridge");
    const enTurno = async () => { const w = await b.startNativeWatch(() => {}, () => {}, { title: "", message: "" }); const d = await b.startDirectUpload("u", "t", () => {}, 5000, w!.watcherId); return () => { d!.stop(); w!(); }; };
    return { enTurno, apaga: b.apagaElGpsNativo };
  };
  const nada = () => new Promise((r) => setTimeout(r, 0));
  afterEach(() => { vi.unstubAllGlobals(); });

  it("la página nueva se queda con un solo vigilante, sin pasar por ninguno, y al terminar el turno no queda nada", async () => {
    arranca();
    await (await pagina()).enTurno();
    const fin = await (await pagina()).enTurno();
    await nada();
    expect([vigilantes.length, minimo]).toEqual([1, 1]);
    fin(); await nada();
    expect([vigilantes, encendido.directa]).toEqual([[], false]);
  });
  it("si la página nueva abre con el GPS ya apagado (pasó el corte), apaga lo que dejó la anterior", async () => {
    arranca(); encendido.reloj = true;
    await (await pagina()).enTurno();
    (await pagina()).apaga(); await nada();
    expect([vigilantes, encendido]).toEqual([[], { directa: false, reloj: false }]);
  });
  it("el que no se pudo quitar se vuelve a intentar", async () => {
    arranca();
    const { enTurno, apaga } = await pagina();
    const fin = await enTurno();
    falla = true; fin(); await nada();
    expect(vigilantes).toHaveLength(1);
    falla = false; apaga(); await nada();
    expect(vigilantes).toEqual([]);
  });
  it("sin sessionStorage, y en un navegador, no revienta", async () => {
    arranca(); vi.stubGlobal("sessionStorage", undefined);
    const p = await pagina(); (await p.enTurno())(); await nada();
    expect(vigilantes).toEqual([]);
    vi.stubGlobal("window", {}); expect(() => p.apaga()).not.toThrow();
  });
  it("LocationTracker lo apaga cuando consta que no toca rastrear, y le dice al GPS si el turno aún no llegó al servidor", async () => {
    const { readFileSync } = await import("node:fs");
    const lt = readFileSync("src/components/LocationTracker.tsx", "utf8");
    expect(lt).toContain("const seguroApagado = !track && (apagado || (ready && deliveries.length > 0 && shifts.length > 0));");
    expect(lt).toContain("if (seguroApagado && isNativeApp()) apagaElGpsNativo();");
    expect(lt).toContain('useLiveLocation(track, !!shift?.id.startsWith("local-"));');
  });
});

describe("volver al frente en la app de Google Play (18 y 19): nada de esto puede tumbar la pantalla", () => {
  const conPlay = (addListener: unknown) => vi.stubGlobal("window", { Capacitor: { isNativePlatform: () => true, Plugins: { PlayUpdate: { addListener } } } });
  const nada = () => new Promise((r) => setTimeout(r, 0));
  afterEach(() => { vi.unstubAllGlobals(); });

  // Así lo devuelve native-bridge.js de Capacitor: el objeto, sin promesa. Con `.then` la app se caía al abrir.
  for (const [forma, envuelve] of [["el objeto tal cual", (h: unknown) => h], ["una promesa", (h: unknown) => Promise.resolve(h)]] as const) {
    it(`escucha y deja de escuchar si Android devuelve ${forma}`, async () => {
      const { alVolverAlFrente } = await import("./native-bridge");
      let avisa = () => {};
      const remove = vi.fn(async () => {}), cb = vi.fn();
      conPlay((_: string, f: () => void) => { avisa = f; return envuelve({ remove }); });
      const quita = alVolverAlFrente(cb);
      await nada();
      avisa();
      expect(cb).toHaveBeenCalledTimes(1);
      quita(); avisa();
      expect([remove.mock.calls.length, cb.mock.calls.length]).toEqual([1, 1]);
    });
  }
  it("si se deja de escuchar antes de que Android conteste, también se quita", async () => {
    const { alVolverAlFrente } = await import("./native-bridge");
    const remove = vi.fn(async () => {});
    conPlay(() => ({ remove }));
    alVolverAlFrente(() => {})();
    await nada();
    expect(remove).toHaveBeenCalledTimes(1);
  });
  it("si Android falla al escuchar, o no hay plugin, no se lanza nada", async () => {
    const { alVolverAlFrente } = await import("./native-bridge");
    conPlay(() => { throw new Error("no"); });
    expect(() => alVolverAlFrente(() => {})()).not.toThrow();
    vi.stubGlobal("window", {});
    expect(() => alVolverAlFrente(() => {})()).not.toThrow();
    await nada();
  });
});
