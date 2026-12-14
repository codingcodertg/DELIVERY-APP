import { redirect } from "next/navigation";
import { Header } from "@/components/erp/header";
import { getSessionInfo, canSeeCost } from "@/lib/erp/auth";
import { createClient } from "@/lib/erp/supabase/server";
import { unwrap } from "@/lib/erp/db-result";
import { Tx } from "@/components/erp/tx";
import { GroupTabs } from "@/components/erp/group-tabs";
import { loadRequestPickers } from "@/lib/erp/request-pickers";
import { ItemCreationList, type FilaDeLista } from "@/components/erp/item-creation-list";
import { CAMPOS_DE_COMPARACION, type Prod } from "@/lib/erp/lista-de-articulos";

// Item Creation List (Robert, Notion). Una LISTA de todas las solicitudes de artículo (crear, copiar,
// cambiar, reactivar, desactivar, descontinuar) en todos sus estados, con «Comparar» en tarjeta.
// Lee lo que ya existe (erp.product_requests + app_products): sin tablas nuevas.

export const dynamic = "force-dynamic";
export const metadata = { title: "Item Creation List — RTG Inventory" };

const LIMITE = 500;

export default async function ItemCreationListPage() {
  const session = await getSessionInfo();
  if (!session) redirect("/login");
  const supabase = await createClient();
  const managerPlus = canSeeCost(session.role);

  const reqs = (unwrap(
    await supabase.from("product_requests").select("*").order("created_at", { ascending: false }).limit(LIMITE),
    "items: product_requests",
  ) ?? []) as Omit<FilaDeLista, "product" | "requester_name" | "decided_by_name">[];

  const cols = [...new Set(["id", "record_status", ...CAMPOS_DE_COMPARACION])].filter((c) => managerPlus || c !== "cost");
  const ids = [...new Set(reqs.map((r) => r.product_id).filter(Boolean))] as number[];
  const prods = ids.length
    ? ((unwrap(await supabase.from("app_products").select(cols.join(",")).in("id", ids), "items: app_products") ?? []) as unknown as Prod[])
    : [];
  const prodMap = new Map(prods.map((p) => [p.id, p]));

  // Parecidos para «Comparar» en artículos nuevos/copias: publicados con el mismo material.
  const materiales = [...new Set(prods.map((p) => p.material).filter(Boolean))] as string[];
  const parecidos = materiales.length
    ? ((unwrap(
        await supabase.from("app_products").select(cols.join(",")).in("material", materiales).eq("record_status", "published").limit(600),
        "items: similares",
      ) ?? []) as unknown as Prod[])
    : [];

  const personas = [...new Set(reqs.flatMap((r) => [r.requester, r.decided_by]).filter(Boolean))] as string[];
  const profs = personas.length
    ? (unwrap(await supabase.schema("public").from("perfiles_publicos").select("id,full_name").in("id", personas), "items: profiles") ?? [])
    : [];
  const nombre = new Map((profs as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]));

  // El costo propuesto solo viaja al navegador de quien puede verlo (la tarjeta tampoco lo pinta).
  const sinCosto = (pl: Record<string, unknown> | null) => {
    if (managerPlus || !pl) return pl;
    const { cost: _cost, ...resto } = pl;
    return resto;
  };
  const filas: FilaDeLista[] = reqs.map((r) => ({
    ...r,
    payload: sinCosto(r.payload),
    product: r.product_id ? prodMap.get(r.product_id) ?? null : null,
    requester_name: r.requester ? nombre.get(r.requester) ?? null : null,
    decided_by_name: r.decided_by ? nombre.get(r.decided_by) ?? null : null,
  }));
  const pickers = await loadRequestPickers(supabase, "catalog");

  return (
    <>
      <Header />
      <main className="mx-auto max-w-screen-2xl px-4 py-6">
        <GroupTabs grupo="catalog" role={session.role} />
        <h1 className="text-2xl font-semibold"><Tx en="Item Creation List" es="Lista de creación de artículos" /></h1>
        <p className="mb-4 max-w-3xl text-sm text-slate-500">
          <Tx en="Every item request — create, copy, change, reactivate, deactivate, discontinue — in every state. Click a row to compare it side by side with the current item or similar ones. Managers and admins approve." es="Todas las solicitudes de artículo — crear, copiar, cambiar, reactivar, desactivar, descontinuar — en todos sus estados. Haz clic en una fila para compararla lado a lado con el artículo actual o con parecidos. Aprueban managers y admins." />
        </p>
        <ItemCreationList filas={filas} parecidos={parecidos} managerPlus={managerPlus} pickers={pickers} limite={LIMITE} />
      </main>
    </>
  );
}
