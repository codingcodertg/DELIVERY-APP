"use client";

// Bridge to the Electron desktop shell (timetracker-clean/desktop), ported
// from timetracker-clean's web/src/lib/desktop.js (D-074). Every function
// here no-ops when there is no window.ttDesktop — i.e. always, in a plain
// browser tab — so this file is safe to import from a route that renders in
// both the browser and the desktop shell.
//
// Unlike the original (a Vite app that never runs on the server), this is a
// Next.js client component module: `window` doesn't exist during SSR, so
// isDesktop() is a function checked at call time, never a load-time
// constant.

export type DesktopShotData = {
  sessionId: string | null;
  dataUrl?: string;
  blank?: boolean;
  activityPercent?: number;
};

export type DesktopUpdateState = {
  state: "idle" | "checking" | "downloading" | "ready" | "none" | "error";
  version?: string;
  percent?: number;
  message?: string;
};

export type DesktopStartOpts = { sessionId: string; intervalMin?: number; idleLimitMin?: number; autoStopMin?: number };

/** Contadores de la fila. `idle*` solo en 0.0.50+ (idle-monitor.js); su ausencia = escritorio viejo. */
export type DesktopActivity = {
  keystrokes: number; clicks: number; moves: number;
  idleSeconds?: number; idle?: boolean; idleSinceMs?: number | null;
};

/** `detail` de 'idle-start' | 'idle-end' | 'idle-autostop' (0.0.50+). */
export type DesktopPowerDetail = { idleSeconds?: number; idleSince?: number; reason?: string };

type DesktopBridge = {
  isDesktop: boolean;
  /** idleLimitMin / autoStopMin: límites de inactividad (0.0.50+; los viejos los ignoran). */
  start: (opts: DesktopStartOpts) => Promise<{ ok: boolean }>;
  stop: () => Promise<{ ok: boolean }>;
  onShot: (cb: (data: DesktopShotData) => void) => () => void;
  getActivity: () => Promise<DesktopActivity>;
  getContext?: () => Promise<{ app: string; title: string; movement: number } | null>;
  onPower?: (cb: (reason: string, at?: number, detail?: DesktopPowerDetail | null) => void) => () => void;
  getVersion?: () => Promise<string>;
  /** info.id: the saved row, so the toast's Delete button can name it (desktop 0.0.47+). */
  notifyShotStatus?: (status: string, info?: { id?: string }) => Promise<boolean>;
  /** The toast's Delete button was pressed (desktop 0.0.47+). cb gets the row id the page sent with "saved". */
  onShotDelete?: (cb: (id: string) => void) => () => void;
  onUpdate?: (cb: (u: DesktopUpdateState) => void) => () => void;
  getUpdateState?: () => Promise<DesktopUpdateState>;
  checkForUpdates?: () => Promise<boolean>;
  installUpdate?: () => Promise<boolean>;
  /** Pulso de «el latido se guardó» (D-470). Solo lo tienen los cascarones nuevos; el 0.0.45 no. */
  heartbeat?: (h: { sessionId: string; at: number }) => void;
};

declare global {
  interface Window {
    ttDesktop?: DesktopBridge;
  }
}

export function isDesktop(): boolean {
  return typeof window !== "undefined" && !!window.ttDesktop?.isDesktop;
}

// The main process fires exactly one screenshot per fixed 10-min window
// (desktop/main.js's WINDOW_MS) regardless of any interval setting; this is
// only the display label the original showed, kept for parity.
export const DESKTOP_SHOT_MIN = 10;

export function desktopStart(opts: DesktopStartOpts) {
  if (!isDesktop()) return;
  try { window.ttDesktop!.start(opts); } catch { /* ignore */ }
}

export function desktopStop() {
  if (!isDesktop()) return;
  try { window.ttDesktop!.stop(); } catch { /* ignore */ }
}

/**
 * Le dice al cascarón que el latido se guardó de verdad (D-470). Con él, el proceso principal
 * puede vigilar por su cuenta —y avisar con su ventana flotante y un pitido— cuando la página
 * deja de grabar. En el 0.0.45 instalado no existe y esto no hace nada.
 */
export function desktopHeartbeat(h: { sessionId: string; at: number }) {
  if (!isDesktop()) return;
  try { window.ttDesktop!.heartbeat?.(h); } catch { /* ignore */ }
}

export function desktopOnShot(cb: (data: DesktopShotData) => void): () => void {
  if (!isDesktop()) return () => {};
  try { return window.ttDesktop!.onShot(cb); } catch { return () => {}; }
}

export function desktopNotifyShotStatus(status: string, info?: { id?: string }) {
  if (!isDesktop()) return;
  try { window.ttDesktop!.notifyShotStatus?.(status, info); } catch { /* ignore */ }
}

/** Delete button on the desktop toast. No-op on the web and on shells older than 0.0.47. */
export function desktopOnShotDelete(cb: (id: string) => void): () => void {
  if (!isDesktop() || !window.ttDesktop!.onShotDelete) return () => {};
  try { return window.ttDesktop!.onShotDelete(cb); } catch { return () => {}; }
}

export async function desktopGetActivity(): Promise<DesktopActivity | null> {
  if (!isDesktop()) return null;
  try { return await window.ttDesktop!.getActivity(); } catch { return null; }
}

// { app, title, movement } for smart-idle (on-screen motion counts as
// activity even with no keyboard/mouse input). Null on web or if unavailable.
export async function desktopGetContext() {
  if (!isDesktop() || !window.ttDesktop!.getContext) return null;
  try { return await window.ttDesktop!.getContext!(); } catch { return null; }
}

// Subscribe to OS lock/sleep events. Returns an unsubscribe function; no-ops
// on web.
export function desktopOnPower(cb: (reason: string, at?: number, detail?: DesktopPowerDetail | null) => void): () => void {
  if (!isDesktop() || !window.ttDesktop!.onPower) return () => {};
  try { return window.ttDesktop!.onPower!(cb); } catch { return () => {}; }
}

export async function desktopGetVersion() {
  if (!isDesktop() || !window.ttDesktop!.getVersion) return null;
  try { return await window.ttDesktop!.getVersion!(); } catch { return null; }
}

// --- auto-update (desktop only; all no-op on web) ---
export function desktopOnUpdate(cb: (u: DesktopUpdateState) => void): () => void {
  if (!isDesktop() || !window.ttDesktop!.onUpdate) return () => {};
  try { return window.ttDesktop!.onUpdate!(cb); } catch { return () => {}; }
}

export async function desktopGetUpdateState(): Promise<DesktopUpdateState | null> {
  if (!isDesktop() || !window.ttDesktop!.getUpdateState) return null;
  try { return await window.ttDesktop!.getUpdateState!(); } catch { return null; }
}

export function desktopCheckUpdate() {
  try { window.ttDesktop?.checkForUpdates?.(); } catch { /* ignore */ }
}

export function desktopInstallUpdate() {
  try { window.ttDesktop?.installUpdate?.(); } catch { /* ignore */ }
}
