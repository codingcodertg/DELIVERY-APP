"use client";

import { useState } from "react";
import { Button } from "@/components/erp/ui/button";
import { cn } from "@/lib/erp/utils";
import { usePrefs } from "@/lib/prefs";
import { APP_VERSIONS } from "@/lib/app-versions";
import { enviaSolicitudDeAyuda, pideContactoDeAyuda, rolDeQuienEscribe } from "@/lib/help-send";
import { nombreDeTienda, TIENDAS, type Cliente } from "@/lib/customers/reglas";
import { mensajeDePeticionDeTienda, paginaDeLaPeticion } from "@/lib/customers/pedir-vendedor";
import { selCls } from "./FichaDeCliente";

type T = (en: string, es: string) => string;

/**
 * «Pedir otra tienda» (ayuda 74d37fae): el vendedor pide al admin que el cliente se agregue a otra tienda o se cambie a
 * ella. Igual que `PedirVendedor`: va como solicitud de ayuda (`/api/help`) y no toca el cliente.
 */
export function PedirTienda({ cliente, hermanas, onClose, t }: { cliente: Cliente; /** Las filas de la empresa, una por tienda. */ hermanas: readonly Cliente[]; onClose: () => void; t: T }) {
  const { lang } = usePrefs();
  const yaEsta = new Set((hermanas.length ? hermanas : [cliente]).map((h) => h.store));
  const opciones = TIENDAS.filter((x) => !yaEsta.has(x.code));
  const [tienda, setTienda] = useState(opciones[0]?.code ?? "");
  const [modo, setModo] = useState<"agregar" | "cambiar">("agregar");
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const etiqueta = (code: string) => { const x = TIENDAS.find((y) => y.code === code); return x ? `${x.nombre} (${x.code})` : nombreDeTienda(code); };

  const enviar = async () => {
    if (!tienda) return;
    setOcupado(true);
    setAviso(null);
    const quien = await pideContactoDeAyuda();
    if (!quien) { setOcupado(false); setAviso({ ok: false, texto: t("Could not send: no session.", "No se pudo mandar: sin sesión.") }); return; }
    const r = await enviaSolicitudDeAyuda({
      userId: quien.id,
      message: mensajeDePeticionDeTienda({ cliente, tiendasHoy: Array.from(yaEsta).map(etiqueta), tiendaPedida: etiqueta(tienda), modo, nota }, lang),
      ficheros: [],
      page: paginaDeLaPeticion(cliente.id),
      senderName: quien.nombre,
      role: rolDeQuienEscribe(quien.rol, lang),
      appVersion: APP_VERSIONS.customers,
      lang,
    });
    setOcupado(false);
    if (r.tipo === "enviada" || r.tipo === "sin-correo") {
      setAviso({ ok: true, texto: t("Sent to the admin ✓ They will see it under Help requests in the hub.", "Enviada al admin ✓ La verá en «Solicitudes de ayuda» del hub.") });
      return;
    }
    setAviso({ ok: false, texto: t("Could not send the request. Try again.", "No se pudo mandar la solicitud. Inténtalo otra vez.") });
  };

  return (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} data-pedir-tienda>
      <div className="modal" style={{ maxWidth: 520 }} role="dialog" aria-modal="true" aria-label={t("Request another store", "Pedir otra tienda")}>
        <div className="flex items-start gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">📩 {t("Request another store", "Pedir otra tienda")}</h2>
            <p className="text-xs text-slate-500">
              {t("Only the admin changes stores. This sends them a request for", "Solo el admin cambia tiendas. Esto le manda una solicitud para")} <b>{cliente.account}</b>. {t("Store today:", "Tienda hoy:")} <b>{Array.from(yaEsta).map(etiqueta).join(", ")}</b>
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
