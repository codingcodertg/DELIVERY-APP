"use client";

import { useEffect, useState } from "react";
import { mensajeDeErrorAlCargar } from "@/lib/mensaje-de-error";
import { Button } from "@/components/erp/ui/button";
import type { AlmacenDeClientes } from "@/lib/customers/almacen";
import { NOMBRE_NO_DISPONIBLE } from "@/lib/customers/vendedores";
import { cuandoDeNota, MAX_NOTA, notaValida, notasEnOrden, type NotaInterna } from "@/lib/customers/notas-internas";

type T = (en: string, es: string) => string;

/**
 * D-NEXT (427): «Notas internas» de la ficha, aparte de las solicitudes: un botón que despliega la lista (texto, autor,
 * fecha y hora) y un cuadro para agregar otra. No pasa por el admin. D-NEXT (428): la ven SOLO la oficina y los admins (`veNotasInternas`); la base lo exige (428).
 */
export function NotasInternas({ clienteId, almacen, t }: { clienteId: number; almacen: AlmacenDeClientes; t: T }) {
  const [abierto, setAbierto] = useState(false);
  const [notas, setNotas] = useState<NotaInterna[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const disponible = !!almacen.notas && !!almacen.agregarNota;

  useEffect(() => {
    if (!abierto || !almacen.notas) return;
    let vivo = true;
    setNotas(null);
    setError(null);
    void almacen.notas(clienteId).then((r) => {
      if (!vivo) return;
      if (r.ok) setNotas(notasEnOrden(r.valor));
      else setError(r.sinTabla ? t("Internal notes are not available yet (migration 427).", "Las notas internas aún no están disponibles (migración 427).") : mensajeDeErrorAlCargar(r.error));
    });
    return () => { vivo = false; };
  }, [abierto, clienteId, almacen, t]);

  if (!disponible) return null;

  const agregar = async () => {
    if (!notaValida(texto) || !almacen.agregarNota) return;
    setOcupado(true);
    setAviso(null);
    const r = await almacen.agregarNota(clienteId, texto.trim());
    setOcupado(false);
    if (!r.ok) {
      setAviso(r.sinTabla ? t("Not saved: internal notes are not available yet (migration 427).", "No se guardó: las notas internas aún no están disponibles (migración 427).")
        : r.sinPermiso ? t("Not saved: no permission.", "No se guardó: sin permiso.") : r.error);
      return;
    }
    setTexto("");
    setNotas((prev) => notasEnOrden([r.valor, ...(prev ?? [])]));
  };

  return (
    <section className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/50 px-5 py-3" data-notas-internas>
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="outline" onClick={() => setAbierto((v) => !v)} aria-expanded={abierto} data-abrir-notas-internas>
          🗒️ {t("Internal notes", "Notas internas")}{notas && notas.length > 0 ? ` (${notas.length})` : ""} {abierto ? "▴" : "▾"}
        </Button>
        <span className="text-xs text-slate-500">{t("Not a request — only for the team.", "No es una solicitud — solo para el equipo.")}</span>
      </div>
      {abierto && (
        <div className="mt-3 space-y-3">
          <div className="space-y-2">
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={MAX_NOTA}
              rows={3}
              placeholder={t("e.g. Called today about the open balance; will pay Friday.", "p. ej. Llamé hoy por el saldo abierto; paga el viernes.")}
              className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm focus:border-slate-500 focus:outline-none"
              aria-label={t("New internal note", "Nota interna nueva")}
              data-nota-nueva
            />
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => void agregar()} disabled={ocupado || !notaValida(texto)} data-agregar-nota>
                {ocupado ? t("Saving…", "Guardando…") : t("Add note", "Agregar nota")}
              </Button>
              {aviso && <span className="text-xs text-red-600" role="status">{aviso}</span>}
            </div>
          </div>
          {error && <p className="text-xs text-red-600" role="status">{error}</p>}
          {!error && notas === null && <p className="text-xs text-slate-400">{t("Loading…", "Cargando…")}</p>}
          {notas && notas.length === 0 && <p className="text-xs text-slate-500" data-sin-notas>{t("No internal notes yet.", "Aún no hay notas internas.")}</p>}
          {notas && notas.length > 0 && (
            <ul className="divide-y divide-amber-200" data-lista-de-notas>
              {notas.map((n) => (
                <li key={n.id} className="py-2" data-nota={n.id}>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{n.created_by_name ?? (n.created_by ? t(NOMBRE_NO_DISPONIBLE.en, NOMBRE_NO_DISPONIBLE.es) : t("unknown", "desconocido"))}</span>
                    <span>{cuandoDeNota(n.created_at)}</span>
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-900">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
