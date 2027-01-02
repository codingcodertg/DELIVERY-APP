"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AccionEnElMenu } from "@/components/AccionEnElMenu";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { aLaDecima, palletsDeLaOrden } from "@/lib/pallets";
import {
  ajustaAlCambiar, cargaDe, cargasEditables, etiquetaDeCarga, hermanasDe, parteOtraCarga, sePuedePartirAMano, pedidoDeEdicion, quitaCarga, sePuedenEditarLasCargas, siguienteLetra,
  textoDelErrorDelReparto, validaEdicion, type FilaDeCarga,
} from "@/lib/cargas-partidas";
import { stageLabel } from "@/lib/constants";
import { orderLabel } from "@/lib/utils";
import type { Delivery } from "@/lib/types";

/**
 * «✎ Editar cargas» (366). El dueño, 2026-12-01, desde el Gestor de Rutas, con una orden partida en 10 y 4: «que uno también
 * pueda cambiar esos montos a 8 y 6». Un número por carga; con dos, cambiar una mueve la otra; con tres o más, se valida
 * la suma. Solo las cargas pendientes de ruta se editan (las ya recogidas o entregadas se ven, sin campo). La regla vive en
 * `lib/cargas-partidas` y la repite la base (`reparte_cargas_varias`).
 *
 * Se abre en su sitio, como tarjeta (igual que el ⇄ del relevo), desde la parada de la ruta, la tabla de paradas y la ficha.
 */
export function EditarCargas({ pedido, compacto = false, soloLectura = false }: {
  pedido: Delivery;
  /** En una fila de tabla: solo el ✎. */
  compacto?: boolean;
  soloLectura?: boolean;
}) {
  const { me, deliveries, editarCargas } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const hermanas = useMemo(() => hermanasDe(deliveries, pedido), [deliveries, pedido]);
  // Una orden aún entera (370): admin y logística la parten a mano; el cuadro empieza con una carga = el total.
  const entera = useMemo(() => sePuedePartirAMano(pedido, hermanas, me?.role), [pedido, hermanas, me?.role]);
  const editables = useMemo(() => (entera ? [pedido] : cargasEditables(hermanas)), [entera, pedido, hermanas]);
  const [abierto, setAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [filas, setFilas] = useState<FilaDeCarga[]>([]);
  const [textos, setTextos] = useState<string[]>([]);

  if (soloLectura || !(entera || sePuedenEditarLasCargas(pedido, hermanas, me?.role))) return null;

  const actuales = editables.map((c) => ({ id: c.id, pallets: palletsDeLaOrden(c) }));
  const total = aLaDecima(actuales.reduce((s, a) => s + a.pallets, 0));
  const v = validaEdicion(actuales, filas);
  const pon = (nuevas: FilaDeCarga[], escrito?: { i: number; texto: string }) => {
    setFilas(nuevas);
    setTextos(nuevas.map((f, k) => (escrito && k === escrito.i ? escrito.texto : f.pallets == null ? "" : String(aLaDecima(f.pallets)))));
  };
  const abrir = () => { pon(actuales.map((a) => ({ ...a }))); setAbierto(true); };
  const cerrar = () => { if (!guardando) setAbierto(false); };
  const cambia = (i: number, texto: string) => {
    const n = texto.trim() === "" ? null : Number(texto);
    const valores = ajustaAlCambiar(filas.map((f) => f.pallets), i, n != null && Number.isFinite(n) ? n : null, total);
    pon(filas.map((f, k) => ({ ...f, pallets: valores[k] })), { i, texto });
  };
  const partirOtra = () => { const r = parteOtraCarga(filas); if (r) pon(r); };
  const quitar = (i: number) => pon(quitaCarga(filas, i));
  const guardar = async () => {
    if (!v.ok || guardando) return;
    const p = pedidoDeEdicion(actuales, filas);
    setGuardando(true);
    const hecho = await editarCargas(p.cargas, { quitar: p.quitar, nuevas: p.nuevas });
    setGuardando(false);
    if (hecho) setAbierto(false);
  };
  const numero = pedido.order_code || String(pedido.order_no);
  const error = !v.ok && v.error !== "sin_cambios" ? textoDelErrorDelReparto(v) : null;
  // Las cargas ya salidas (sin campo) y las filas del cuadro, numeradas como quedarán: «carga n de m» sobre todas.
  const fijas = hermanas.filter((h) => !editables.some((c) => c.id === h.id));
  const de = fijas.length + filas.length;
  const sobranLetras = siguienteLetra(hermanas) != null || !filas.some((f) => f.id == null);

  return (
    <span className={compacto ? "accion-de-fila" : undefined} data-editar-cargas onClick={(e) => e.stopPropagation()}>
      {compacto ? (
        <button type="button" className="btn-icono-fila" data-abre-editar-cargas={pedido.id} onClick={abrir}
          aria-label={entera ? t("Split into loads", "Partir en cargas") : t("Edit loads", "Editar cargas")} title={entera ? t("Split this order into loads, choosing the pallets of each", "Partir esta orden en cargas, eligiendo los pallets de cada una") : t("Edit the pallets of each load", "Editar los pallets de cada carga")}>✎</button>
      ) : (
        <AccionEnElMenu id="editar_cargas" texto={`✎ ${t("Edit loads", "Editar cargas")}`} titulo={t("Change how many pallets each load takes", "Cambiar cuántos pallets lleva cada carga")} alPulsar={abrir}>
        <button type="button" className="btn btn-ghost btn-sm" data-abre-editar-cargas={pedido.id} onClick={abrir}
          title={t("Change how many pallets each load takes", "Cambiar cuántos pallets lleva cada carga")}>✎ {t("Edit loads", "Editar cargas")}</button>
        </AccionEnElMenu>
      )}

      {/* En un portal: dentro de una celda de tabla (nowrap, desplazable) la tarjeta no se ajustaba al teléfono. */}
      {abierto && createPortal(
        <div className="overlay" data-dialogo-editar-cargas onClick={(e) => { if (e.target === e.currentTarget) cerrar(); }}>
          <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 420 }}>
            <h3 style={{ marginTop: 0 }}>✎ {t("Edit loads", "Editar cargas")} · #{numero}</h3>
            <p className="hint" style={{ marginTop: 0 }}>
              {filas.length === 1
                ? t(`${total} pallets in total. Use «Split another load» to split it, then choose the pallets of each load.`, `${total} pallets en total. Usa «Partir otra carga» para partirla y luego elige los pallets de cada carga.`)
                : filas.length === 2
                ? t(`${total} pallets in total. Change one load and the other takes the rest.`, `${total} pallets en total. Cambia una carga y la otra se queda con el resto.`)
                : t(`${total} pallets in total. The loads must add up to ${total}, at least 1 each.`, `${total} pallets en total. Las cargas tienen que sumar ${total}, al menos 1 cada una.`)}
            </p>
            <div style={{ display: "grid", gap: 8 }}>
              {fijas.map((h) => (
                <div key={h.id} style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between" }}>
                  <span>#{orderLabel(h)}{h.assigned_driver ? <span className="hint" style={{ margin: 0 }}> · {h.assigned_driver}</span> : null}</span>
                  <span className="hint" style={{ margin: 0 }} title={t("Already left the store: it isn't changed", "Ya salió de la tienda: no se cambia")}>
                    {aLaDecima(palletsDeLaOrden(h))} · {stageLabel(h.stage, lang)} 🔒
                  </span>
                </div>
              ))}
              {filas.map((f, i) => {
                const h = f.id ? editables.find((c) => c.id === f.id) : undefined;
                const nombre = `${h ? `#${orderLabel(h)}` : t("New load", "Carga nueva")} · ${etiquetaDeCarga({ numero: fijas.length + i + 1, de }, es)}`;
                return (
                  <div key={f.id ?? `nueva-${i}`} data-carga-editable={f.id ?? "nueva"} style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{nombre}{h?.assigned_driver ? <span className="hint" style={{ margin: 0 }}> · {h.assigned_driver}</span> : null}</span>
                    <input type="number" inputMode="decimal" min={1} step={1} value={textos[i] ?? ""} disabled={guardando}
                      data-pallets-de-carga={f.id ?? "nueva"} style={{ width: 80, textAlign: "right" }}
                      aria-label={t(`Pallets on ${nombre}`, `Pallets de ${nombre}`)} onChange={(e) => cambia(i, e.target.value)} />
                    <button type="button" className="btn btn-ghost btn-sm" data-quita-carga={f.id ?? "nueva"} disabled={guardando || filas.length <= 1}
                      title={t("Remove this load: its pallets go back to the first one", "Quitar esta carga: sus pallets vuelven a la primera")} aria-label={t("Remove load", "Quitar carga")}
                      onClick={() => quitar(i)}>✕</button>
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" data-parte-otra-carga style={{ marginTop: 10 }}
              disabled={guardando || !sobranLetras || parteOtraCarga(filas) == null} onClick={partirOtra}
              title={t("Split the biggest load in two; then adjust the numbers. Each new load has its own P and D.", "Parte la carga más grande en dos; luego ajusta los números. Cada carga nueva lleva su P y su D.")}>
              ＋ {t("Split another load", "Partir otra carga")}
            </button>
            <p className="hint" data-suma-de-cargas style={{ margin: "10px 0 0", color: error ? "var(--red, #b91c1c)" : undefined }}>
              {error ? (es ? error.es : error.en) : t(`Total: ${total} pallets`, `Total: ${total} pallets`)}
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" className="btn btn-ghost" onClick={cerrar} disabled={guardando}>{t("Cancel", "Cancelar")}</button>
              <button type="button" className="btn btn-primary" data-guarda-cargas onClick={() => void guardar()} disabled={!v.ok || guardando}>
                {guardando ? t("Saving…", "Guardando…") : t("Save", "Guardar")}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </span>
  );
}
