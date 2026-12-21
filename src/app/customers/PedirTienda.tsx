"use client";

import { useState } from "react";
import { Button } from "@/components/erp/ui/button";
import { cn } from "@/lib/erp/utils";
import { mensajeDeError } from "@/lib/mensaje-de-error";
import type { AlmacenDeClientes } from "@/lib/customers/almacen";
import { nombreDeTienda, TIENDAS, type Cliente } from "@/lib/customers/reglas";
import { selCls } from "./FichaDeCliente";

type T = (en: string, es: string) => string;

/**
 * «Pedir otra tienda» (ayuda 74d37fae): el vendedor pide al admin que el cliente se agregue a otra tienda o se cambie a
 * ella. D-NEXT (429, caso Everto/Nick 2026-12-19): ya no va como solicitud de ayuda: es una solicitud de cliente de clase
 * 'tienda' que sale en «Solicitudes de cliente» para quien revisa; aprobarla copia la fila a esa tienda.
 */
export function PedirTienda({ cliente, hermanas, almacen, tiendaInicial = null, onPedida, onClose, t }: { cliente: Cliente; /** Las filas de la empresa, una por tienda. */ hermanas: readonly Cliente[]; almacen: AlmacenDeClientes; /** D-NEXT (438): la tienda ya elegida (la nueva del vendedor que se mudó). */ tiendaInicial?: string | null; /** Se mandó la solicitud. */ onPedida?: () => void; onClose: () => void; t: T }) {
  const yaEsta = new Set((hermanas.length ? hermanas : [cliente]).map((h) => h.store));
  const opciones = TIENDAS.filter((x) => !yaEsta.has(x.code));
  const [tienda, setTienda] = useState((opciones.find((x) => x.code === tiendaInicial) ?? opciones[0])?.code ?? "");
  const [modo, setModo] = useState<"agregar" | "cambiar">("agregar");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const etiqueta = (code: string) => { const x = TIENDAS.find((y) => y.code === code); return x ? `${x.nombre} (${x.code})` : nombreDeTienda(code); };

  const enviar = async () => {
    if (!tienda) return;
    if (!almacen.solicitarTienda) { setAviso({ ok: false, texto: t("Not available.", "No disponible.") }); return; }
    setOcupado(true);
    setAviso(null);
    const r = await almacen.solicitarTienda(cliente, tienda, modo, nota);
    setOcupado(false);
    if (r.ok) {
      setAviso({ ok: true, texto: t("Request sent ✓ It is under Customer requests until it is approved.", "Solicitud enviada ✓ Queda en «Solicitudes de cliente» hasta que la aprueben.") });
      onPedida?.();
      return;
    }
    setAviso({ ok: false, texto: t("Could not send the request: ", "No se pudo mandar la solicitud: ") + mensajeDeError(r.error) });
  };

  return (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} data-pedir-tienda>
      <div className="modal" style={{ maxWidth: 520 }} role="dialog" aria-modal="true" aria-label={t("Request another store", "Pedir otra tienda")}>
        <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">📩 {t("Request another store", "Pedir otra tienda")}</h2>
            <p className="text-xs text-slate-500">
              {t("Only the admin changes stores. This creates a customer request for", "Solo el admin cambia tiendas. Esto crea una solicitud de cliente para")} <b>{cliente.account}</b>. {t("Store today:", "Tienda hoy:")} <b>{Array.from(yaEsta).map(etiqueta).join(", ")}</b>
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded px-2 text-lg text-slate-400 hover:bg-slate-100" aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        {opciones.length === 0 ? (
          <p className="mt-3 text-sm text-slate-700">{t("This customer is already in every store.", "Este cliente ya está en todas las tiendas.")}</p>
        ) : (
          <>
            <label className="mt-3 block space-y-1">
              <span className="text-xs text-slate-500">{t("Store", "Tienda")}</span>
              <select className={cn(selCls, "w-full")} value={tienda} onChange={(e) => setTienda(e.target.value)} data-tienda-pedida>
                {opciones.map((x) => <option key={x.code} value={x.code}>{x.nombre} ({x.code})</option>)}
              </select>
            </label>
            <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-700" role="radiogroup">
              <label className="flex items-center gap-1.5"><input type="radio" checked={modo === "agregar"} onChange={() => setModo("agregar")} data-modo-agregar /> {t("Add it (keep the current store too)", "Agregarla (sigue también en la de hoy)")}</label>
              <label className="flex items-center gap-1.5"><input type="radio" checked={modo === "cambiar"} onChange={() => setModo("cambiar")} data-modo-cambiar /> {t("Move it to that store", "Cambiarlo a esa tienda")}</label>
            </div>
          </>
        )}
        <label className="mt-3 block space-y-1">
          <span className="text-xs text-slate-500">{t("Note for the admin (optional)", "Nota para el admin (opcional)")}</span>
          <textarea className={cn(selCls, "min-h-20 w-full")} value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
        {aviso && <p className={cn("mt-3 rounded-md p-2 text-sm", aviso.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800")} role="status">{aviso.texto}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{aviso?.ok ? t("Close", "Cerrar") : t("Cancel", "Cancelar")}</Button>
          {!aviso?.ok && opciones.length > 0 && <Button disabled={ocupado || !tienda} onClick={() => void enviar()} data-enviar-peticion-tienda>{ocupado ? t("Sending…", "Enviando…") : t("Send request", "Enviar solicitud")}</Button>}
        </div>
      </div>
    </div>
  );
}
