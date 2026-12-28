import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alPedirMenu } from "./AvisosPorCanal";
import type { Dedo } from "./Mensaje";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));

describe("el menú de una fila", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", new EventTarget()); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const prepara = () => {
    const abre = vi.fn(), d: Dedo = { x: 0, y: 0 }, m = alPedirMenu(d, abre);
    const p = (x: number, y: number, pointerType = "touch") => ({ pointerType, clientX: x, clientY: y } as unknown as React.PointerEvent);
    const menu = (x: number, y: number, pointerType: string) => ({ clientX: x, clientY: y, nativeEvent: { pointerType }, preventDefault: vi.fn(), currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 50 }) } } as unknown as React.MouseEvent);
    return { abre, m, p, menu };
  };
  it("con el dedo se abre al mantener, una sola vez aunque Android mande además su «contextmenu»", () => {
    const { abre, m, p, menu } = prepara();
    m.onPointerDown(p(5, 6)); vi.runAllTimers();
    const e = menu(5, 6, "touch"); m.onContextMenu(e);
    expect(abre.mock.calls).toEqual([[{ x: 5, y: 6 }]]);
    expect(e.preventDefault).toHaveBeenCalled();
  });
  it("si el «contextmenu» del teléfono llega antes, abre ese y no el reloj", () => {
    const { abre, m, p, menu } = prepara();
    m.onPointerDown(p(5, 6)); m.onContextMenu(menu(5, 6, "touch")); vi.runAllTimers();
    expect(abre).toHaveBeenCalledTimes(1);
  });
  it("un toque corto o rodar la lista no lo abre; pulsar con el ratón tampoco", () => {
    const { abre, m, p } = prepara();
    m.onPointerDown(p(5, 6)); m.onPointerUp(); vi.runAllTimers();
    m.onPointerDown(p(5, 6)); m.onPointerMove(p(5, 30)); vi.runAllTimers();
    m.onPointerDown(p(5, 6, "mouse")); vi.runAllTimers();
    expect(abre).not.toHaveBeenCalled();
  });
  it("con el ratón sale donde se pulsó, y con el teclado junto a la fila", () => {
    const { abre, m, menu } = prepara();
    m.onContextMenu(menu(80, 90, "mouse")); m.onContextMenu(menu(0, 0, ""));
    expect(abre.mock.calls).toEqual([[{ x: 80, y: 90 }], [{ x: 34, y: 50 }]]);
  });
});
