"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { RequestDrawer } from "@/components/erp/request-drawer";
import { Badge } from "@/components/erp/ui/badge";
import { Button } from "@/components/erp/ui/button";
import { Input } from "@/components/erp/ui/input";
import { usePrefs } from "@/lib/prefs";
import { money } from "@/lib/erp/utils";
import { statusLabel, PILL } from "@/lib/erp/status";
import { decideRequest } from "@/lib/erp/actions";
import { failText } from "@/lib/erp/messages";
import { TIPOS_DEL_EJECUTOR, etiquetaDeCampo, type TipoDeSolicitud } from "@/lib/erp/solicitud-campos";
import type { RequestPickers } from "@/lib/erp/request-pickers";
import {
  CAMPOS_DE_COMPARACION, ESTADOS_DE_LISTA, ROTULO_DE_ESTADO, cambia, marcaDescontinuado, estadoDeLista, propuesto, puedeDecidir, similares,
  type EstadoDeLista, type Prod,
} from "@/lib/erp/lista-de-articulos";

export type FilaDeLista = {
  id: number;
  type: string;
  status: string;
  requester_status?: string | null;
  product_id: number | null;
  payload: Record<string, unknown> | null;
  reason: string | null;
  requester: string | null;
  requester_store: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  product: Prod | null;
  requester_name: string | null;
  decided_by_name: string | null;
};

const PILL_DE_ESTADO: Record<EstadoDeLista, string> = {
  draft: PILL.gray, pending_approval: PILL.blue, approved: PILL.green, rejected: PILL.red,
};

const ROTULOS_EXTRA: Record<string, { en: string; es: string }> = {
  category_path: { en: "Category", es: "Categoría" },
  vendor_name: { en: "Preferred vendor", es: "Proveedor preferido" },
  status: { en: "Commercial status", es: "Estado comercial" },
  qoh: { en: "QOH (all stores)", es: "Existencia (todas las tiendas)" },
};

const fecha = (s: string | null) => (s ? new Date(s).toLocaleDateString() : "—");

function valor(k: string, v: unknown, t: (en: string, es: string) => string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (k === "price" || k === "cost") return money(v as number);
  if (k === "status") return t(statusLabel(String(v)).en, statusLabel(String(v)).es);
  return String(v);
}

export function ItemCreationList({
  filas, parecidos, managerPlus, pickers, limite,
}: {
  filas: FilaDeLista[];
  parecidos: Prod[];
  managerPlus: boolean;
  pickers: RequestPickers;
  limite: number;
}) {
  const { t } = usePrefs();
  const [estado, setEstado] = useState<EstadoDeLista | "all">("all");
  const [soloDesc, setSoloDesc] = useState(false);
  const [abierta, setAbierta] = useState<FilaDeLista | null>(null);
  const [nuevo, setNuevo] = useState(false);

  const cuenta = useMemo(() => {
    const c: Record<string, number> = { all: filas.length };
    for (const f of filas) c[estadoDeLista(f)] = (c[estadoDeLista(f)] ?? 0) + 1;
    return c;
  }, [filas]);
  const visibles = useMemo(
    () => filas.filter((f) => (estado === "all" || estadoDeLista(f) === estado) && (!soloDesc || marcaDescontinuado(f, f.product) !== null)),
    [filas, estado, soloDesc],
  );

  const columnas = useMemo<ColumnaEstandar<FilaDeLista>[]>(() => [
    { key: "id", en: "#", es: "#", ancho: 64, numerico: true, fija: true, valor: (f) => f.id },
    { key: "fecha", en: "Date", es: "Fecha", ancho: 100, valor: (f) => f.created_at.slice(0, 10), celda: (f) => fecha(f.created_at) },
    { key: "tipo", en: "Request", es: "Solicitud", ancho: 130, valor: (f) => t(statusLabel(f.type).en, statusLabel(f.type).es) },
    { key: "sku", en: "Item #", es: "Artículo #", ancho: 120, valor: (f) => f.product?.sku ?? null, celda: (f) => <span className="font-mono text-xs">{f.product?.sku ?? "—"}</span> },
    { key: "nombre", en: "Description", es: "Descripción", ancho: 260, valor: (f) => f.product?.name ?? (f.payload?.name as string | undefined) ?? null },
    {
      key: "estado", en: "Status", es: "Estado", ancho: 170, fija: true,
      valor: (f) => t(ROTULO_DE_ESTADO[estadoDeLista(f)].en, ROTULO_DE_ESTADO[estadoDeLista(f)].es),
      celda: (f) => { const e = estadoDeLista(f); return <Badge className={PILL_DE_ESTADO[e]}>{t(ROTULO_DE_ESTADO[e].en, ROTULO_DE_ESTADO[e].es)}</Badge>; },
    },
    {
      key: "desc", en: "Discontinued", es: "Descontinuado", ancho: 180,
      valor: (f) => { const m = marcaDescontinuado(f, f.product); return m === "discontinued" ? t("Yes", "Sí") : m === "requested" ? t("Requested", "Solicitado") : t("No", "No"); },
      celda: (f) => <MarcaDesc m={marcaDescontinuado(f, f.product)} />,
    },
    { key: "solicitante", en: "Requested by", es: "Pidió", ancho: 140, valor: (f) => f.requester_name },
    { key: "tienda", en: "Store", es: "Tienda", ancho: 80, valor: (f) => f.requester_store },
    { key: "motivo", en: "Reason", es: "Motivo", ancho: 240, envuelve: true, valor: (f) => f.reason },
    { key: "decidio", en: "Decided by", es: "Decidió", ancho: 140, oculta: true, valor: (f) => f.decided_by_name },
    { key: "nota", en: "Executor comments", es: "Comentario del ejecutor", ancho: 220, oculta: true, envuelve: true, valor: (f) => f.decision_note },
  ], [t]);

  const chip = (k: EstadoDeLista | "all", en: string, es: string) => (
    <button
      key={k}
      type="button"
      onClick={() => setEstado(k)}
      aria-pressed={estado === k}
      className={"whitespace-nowrap rounded-full border px-3 py-1 text-xs " + (estado === k ? "border-clay-300 bg-clay-50 font-medium text-clay-700" : "border-slate-200 bg-white text-slate-600")}
    >
      {t(en, es)} <span className="text-slate-400">{cuenta[k] ?? 0}</span>
    </button>
  );

  return (
    <>
      <TablaEstandar
        id="erp-item-creation-list"
        columnas={columnas}
        filas={visibles}
        claveDe={(f) => String(f.id)}
        onFila={setAbierta}
        vacio={t("No item requests here.", "No hay solicitudes de artículo aquí.")}
        barra={
          <div className="flex flex-wrap items-center gap-2">
            {chip("all", "All", "Todas")}
            {ESTADOS_DE_LISTA.map((e) => chip(e, ROTULO_DE_ESTADO[e].en, ROTULO_DE_ESTADO[e].es))}
            <label className="flex items-center gap-1 whitespace-nowrap text-xs text-slate-600">
              <input type="checkbox" checked={soloDesc} onChange={(e) => setSoloDesc(e.target.checked)} />
              {t("Discontinued only", "Solo descontinuados")}
            </label>
            <Button size="sm" onClick={() => setNuevo(true)}>{t("+ New item", "+ Artículo nuevo")}</Button>
          </div>
        }
      />
      {filas.length >= limite && (
        <p className="mt-2 text-xs text-slate-400">{t(`Showing the latest ${limite} requests.`, `Se muestran las últimas ${limite} solicitudes.`)}</p>
      )}
      {abierta && <TarjetaDeSolicitud fila={abierta} parecidos={parecidos} managerPlus={managerPlus} onClose={() => setAbierta(null)} />}
      {nuevo && <RequestDrawer pickers={pickers} canSeeCost={managerPlus} onClose={() => setNuevo(false)} />}
    </>
  );
}

function MarcaDesc({ m }: { m: "discontinued" | "requested" | null }) {
  const { t } = usePrefs();
  if (m === "discontinued") return <Badge className={PILL.slate}>{t("Discontinued", "Descontinuado")}</Badge>;
  if (m === "requested") return <Badge className={PILL.amber}>{t("Discontinue requested", "Descontinuar solicitado")}</Badge>;
  return <span className="text-slate-300">—</span>;
}

function TarjetaDeSolicitud({ fila: r, parecidos, managerPlus, onClose }: { fila: FilaDeLista; parecidos: Prod[]; managerPlus: boolean; onClose: () => void }) {
  const { t } = usePrefs();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [nota, setNota] = useState("");
  const [rechazando, setRechazando] = useState(false);
  const [pending, startTransition] = useTransition();

  const e = estadoDeLista(r);
  const creaBorrador = r.type === "new" || r.type === "copy";
  const prop = propuesto({ type: r.type, payload: r.payload }, r.product);
  // Contra qué se compara: el artículo actual (cambios) o hasta tres parecidos (nuevos / copias).
  const contra: { titulo: string; p: Record<string, unknown> | null }[] = creaBorrador
    ? similares(prop, parecidos).map((p) => ({ titulo: `${t("Similar", "Parecido")}: ${p.sku}`, p }))
    : [{ titulo: t("Current", "Actual"), p: r.product }];
  const campos = CAMPOS_DE_COMPARACION.filter((k) => managerPlus || k !== "cost");
  const rotulo = (k: string) => (ROTULOS_EXTRA[k] ? t(ROTULOS_EXTRA[k].en, ROTULOS_EXTRA[k].es) : etiquetaDeCampo(k, t));
  const decideAqui = puedeDecidir(r, managerPlus) && (TIPOS_DEL_EJECUTOR as readonly string[]).includes(r.type as TipoDeSolicitud);

  function decidir(aprobar: boolean) {
    setErr(null);
    startTransition(async () => {
      const res = await decideRequest(r.id, aprobar, aprobar ? undefined : nota);
      if (!res.ok) setErr(failText(res, t));
      else { onClose(); router.refresh(); }
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/30" onClick={onClose} />
      <div role="dialog" aria-label={t(`Item request #${r.id}`, `Solicitud de artículo #${r.id}`)} className="relative flex max-h-full w-full max-w-4xl flex-col overflow-hidden bg-white shadow-xl sm:rounded-2xl">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <span className="font-mono text-xs text-slate-400">#{r.id}</span>
          <Badge className={PILL.gray}>{t(statusLabel(r.type).en, statusLabel(r.type).es)}</Badge>
          <Badge className={PILL_DE_ESTADO[e]}>{t(ROTULO_DE_ESTADO[e].en, ROTULO_DE_ESTADO[e].es)}</Badge>
          <MarcaDesc m={marcaDescontinuado(r, r.product)} />
          <span className="min-w-0 flex-1 truncate font-medium">{r.product?.name ?? "—"}</span>
          <button type="button" onClick={onClose} className="rounded px-2 text-lg text-slate-400 hover:text-slate-700" aria-label={t("Close", "Cerrar")}>×</button>
        </div>
        <div className="overflow-y-auto px-4 py-3">
          <p className="mb-2 text-xs text-slate-500">
            {t("Requested by", "Pidió")} {r.requester_name ?? "—"}{r.requester_store ? ` · ${r.requester_store}` : ""} · {fecha(r.created_at)}
            {r.decided_at && <> · {t("Decided by", "Decidió")} {r.decided_by_name ?? "—"} · {fecha(r.decided_at)}</>}
          </p>
          {r.reason && <p className="mb-2 text-sm text-slate-700">&ldquo;{r.reason}&rdquo;</p>}
          {r.decision_note && <p className="mb-2 text-sm text-slate-500">{t("Executor comments", "Comentario del ejecutor")}: {r.decision_note}</p>}

          <h2 className="mb-1 mt-3 text-sm font-semibold">{t("Compare", "Comparar")}</h2>
          {creaBorrador && contra.length === 0 && (
            <p className="mb-2 text-xs text-slate-400">{t("No similar published items (same material and two more matches).", "Sin parecidos publicados (mismo material y dos coincidencias más).")}</p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="py-1 pr-3 font-medium">{t("Field", "Campo")}</th>
                  {contra.map((c) => <th key={c.titulo} className="py-1 pr-3 font-medium">{c.titulo}</th>)}
                  <th className="py-1 pr-3 font-medium text-clay-700">{creaBorrador ? t("New item", "Artículo nuevo") : t("Proposed", "Propuesto")}</th>
                </tr>
              </thead>
              <tbody>
                {campos.map((k) => {
                  const dif = !creaBorrador && cambia(r.product?.[k], prop[k]);
                  return (
                    <tr key={k} className={"border-t border-slate-100 " + (dif ? "bg-amber-50" : "")}>
                      <td className="py-1 pr-3 text-slate-500">{rotulo(k)}</td>
                      {contra.map((c) => <td key={c.titulo} className="py-1 pr-3">{valor(k, c.p?.[k], t)}</td>)}
                      <td className={"py-1 pr-3 " + (dif ? "font-medium text-clay-700" : "")}>{valor(k, prop[k], t)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-3">
          {decideAqui ? (
            rechazando ? (
              <>
                <Input placeholder={t("Reason for rejection…", "Motivo del rechazo…")} value={nota} onChange={(ev) => setNota(ev.target.value)} className="max-w-sm" />
                <Button size="sm" variant="outline" onClick={() => decidir(false)} disabled={pending}>{t("Confirm reject", "Confirmar rechazo")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setRechazando(false)}>{t("Cancel", "Cancelar")}</Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={() => decidir(true)} disabled={pending}>{t("Approve", "Aprobar")}</Button>
                <Button size="sm" variant="outline" onClick={() => setRechazando(true)} disabled={pending}>{t("Reject…", "Rechazar…")}</Button>
              </>
            )
          ) : (
            <p className="text-xs text-slate-500">
              {e === "draft" && t("Draft: the requester has not marked it ready.", "Borrador: el solicitante aún no la marcó como lista.")}
              {e === "pending_approval" && creaBorrador && t("A new item / copy is approved by publishing its draft in Catalog › Drafts.", "Un artículo nuevo o copia se aprueba publicando su borrador en Catálogo › Borradores.")}
              {e === "pending_approval" && !creaBorrador && !managerPlus && t("Waiting for a manager or admin to approve.", "Esperando a que un manager o admin la apruebe.")}
              {(e === "approved" || e === "rejected") && t("Already decided.", "Ya decidida.")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
