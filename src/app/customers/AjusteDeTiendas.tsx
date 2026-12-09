"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/erp/ui/button";
import { cn } from "@/lib/erp/utils";
import type { AlmacenDeClientes, TiendaDeClientes } from "@/lib/customers/almacen";

type T = (en: string, es: string) => string;

/**
 * D-NEXT (385, solicitud 4013a8e6): por tienda, si el VENDEDOR ve todos los clientes de su tienda o solo los suyos y los
 * sin vendedor. Lo cambia el admin (o admin de Clientes); la base lo guarda en `erp.stores.reps_see_all_customers` y lo
 * impone la RLS (`erp.customers_ve_la_fila`). Gerente y oficina siguen viendo su tienda entera.
 */
export function AjusteDeTiendas({ almacen, onClose, onCambio, t }: { almacen: AlmacenDeClientes; onClose: () => void; onCambio?: () => void; t: T }) {
  const [tiendas, setTiendas] = useState<TiendaDeClientes[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    if (!almacen.tiendasDeClientes) { setError(t("Not available.", "No disponible.")); return; }
    void almacen.tiendasDeClientes().then((r) => {
      if (!vivo) return;
      if (r.ok) setTiendas(r.valor);
      else setError(r.sinTabla ? t("Apply migration 385 first.", "Falta aplicar la migración 385.") : r.error);
    });
    return () => { vivo = false; };
  }, [almacen, t]);

  const cambia = async (id: string, valor: boolean) => {
    if (!almacen.fijaRepsVenTodo) return;
    setGuardando(id);
    setError(null);
    const r = await almacen.fijaRepsVenTodo(id, valor);
    setGuardando(null);
    if (!r.ok) { setError(r.error); return; }
    setTiendas((ts) => (ts ?? []).map((x) => (x.id === id ? { ...x, reps_see_all_customers: valor } : x)));
    onCambio?.();
  };

  return (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} data-ajuste-de-tiendas>
      <div className="modal" style={{ maxWidth: 520 }} role="dialog" aria-modal="true" aria-label={t("What reps see, by store", "Qué ven los vendedores, por tienda")}>
        <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">🏬 {t("What reps see, by store", "Qué ven los vendedores, por tienda")}</h2>
            <p className="text-xs text-slate-500">
              {t(
                "On: the store's reps see all the store's customers. Off: only their own and the unassigned ones. Reps can open their own and the unassigned. Managers and office always see the whole store.",
                "Encendido: los vendedores de la tienda ven todos sus clientes. Apagado: solo los suyos y los sin vendedor. El vendedor abre los suyos y los sin vendedor. Gerente y oficina siempre ven la tienda entera.",
              )}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded px-2 text-lg text-slate-400 hover:bg-slate-100" aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        {tiendas === null && !error && <p className="mt-3 text-sm text-slate-500">{t("Loading…", "Cargando…")}</p>}
        {tiendas && (
          <ul className="mt-3 divide-y divide-slate-100">
            {tiendas.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2" data-tienda={s.id}>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-900">{s.name} <span className="text-xs text-slate-400">{s.id}</span></div>
                  <div className="text-xs text-slate-500">
                    {s.reps_see_all_customers ? t("Reps see every customer of the store", "Los vendedores ven todos los clientes de la tienda") : t("Reps see their own + unassigned", "Los vendedores ven los suyos + sin vendedor")}
                  </div>
                  {(s.reps_see_unassigned_from ?? []).length > 0 && (
                    <div className="text-xs text-slate-500" data-sin-vendedor-de={(s.reps_see_unassigned_from ?? []).join(",")}>
                      {t("Also the unassigned of: ", "También los sin vendedor de: ")}{(s.reps_see_unassigned_from ?? []).map((c) => tiendas?.find((x) => x.id === c)?.name ?? c).join(", ")}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={s.reps_see_all_customers}
                  aria-label={s.name}
                  disabled={guardando !== null}
                  onClick={() => void cambia(s.id, !s.reps_see_all_customers)}
                  className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", s.reps_see_all_customers ? "bg-clay-600" : "bg-slate-300")}
                  data-ve-todo={s.reps_see_all_customers ? "1" : "0"}
                >
                  <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", s.reps_see_all_customers ? "left-[22px]" : "left-0.5")} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="mt-3 rounded-md bg-red-50 p-2 text-sm text-red-800" role="status">{error}</p>}
        <div className="mt-4 flex justify-end">
          <Button variant="ghost" onClick={onClose}>{t("Close", "Cerrar")}</Button>
        </div>
      </div>
    </div>
  );
}
