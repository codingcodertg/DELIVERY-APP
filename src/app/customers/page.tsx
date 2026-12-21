import { createClient } from "@/lib/supabase/server";
import { esVendedor, puedeArchivar, puedeAsignarVendedores, puedeEditar } from "@/lib/customers/reglas";
import { puedePedirVendedor } from "@/lib/customers/pedir-vendedor";
import { altaEsSolicitud, puedeDarDeAlta } from "@/lib/customers/solicitud-de-cliente";
import { edicionEsSolicitud } from "@/lib/customers/edicion-como-solicitud";
import type { UserRole } from "@/lib/types";
import { rolEnClientes, veNotasInternas } from "@/lib/customers/admin-de-clientes";
import { BarraDeClientes } from "@/components/customers/barra";
import { Clientes } from "./Clientes";
import { TIENDAS } from "@/lib/customers/reglas";

export const dynamic = "force-dynamic";
const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * «Clientes» (migración 180): la lista maestra de clientes, con el tema del ERP.
 *
 * El servidor solo dice QUIÉN mira (su rol del hub, para saber si edita, y lo que la barra pinta): los clientes los
 * lee la pantalla con la sesión de quien mira, para que la RLS de la 180 sea la que decide; y que pueda editar aquí
 * solo enseña botones: `erp.customers_can_write()` lo vuelve a comprobar en cada escritura. La puerta (quién entra)
 * está en `layout.tsx`.
 */
export default async function CustomersPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (SIN_BASE) {
    // D-NEXT (385), solo en modo local sin base: `?como=PHR` enseña la vista de un vendedor de esa tienda (sin clientes
    // propios), y `&todo=1` como si su tienda tuviera «el vendedor ve toda la tienda» encendido.
    const sp = (await searchParams) ?? {};
    const como = typeof sp.como === "string" ? sp.como.trim().toUpperCase() : "";
    const tienda = [...TIENDAS, { code: "MIS", nombre: "RDZ Mission" }].find((x) => x.code === como);
    // `&yo=demo-ana`: un vendedor de la demo CON clientes propios (para ver el filtro de entrada «suyos + sin asignar»).
    const yo = typeof sp.yo === "string" && /^demo-[a-z]+$/.test(sp.yo) ? sp.yo : "demo-rep";
    // D-NEXT (438): `&traslado=MCA:12`: se fue de McAllen y le quedan 12 días (0 = ya venció).
    const mt = /^([A-Z]{3}):(\d{1,2})$/.exec(typeof sp.traslado === "string" ? sp.traslado : "");
    // D-NEXT (427): `&oficina=1` con `?como=`: la vista de la oficina de esa tienda (ve toda la tienda y pide como ventas).
    if (tienda && sp.oficina === "1") {
      return (
        <>
          <BarraDeClientes role="accounting" fullName={`Demo office ${tienda.code}`} email="demo@example.com" moduleAccess={null} />
          <Clientes demo puedeEditar={false} puedeDarDeAlta altaComoSolicitud edicionComoSolicitud puedePedirVendedor veNotas userId="demo-office" miTienda={tienda.nombre} />
        </>
      );
    }
    if (tienda) {
      return (
        <>
          <BarraDeClientes role="sales" fullName={`Demo rep ${tienda.code}`} email="demo@example.com" moduleAccess={null} />
          <Clientes demo puedeEditar esVendedor edicionComoSolicitud userId={yo} miTienda={tienda.nombre} demoTiendasQueVenTodo={sp.todo === "1" ? [tienda.code] : []} demoTraslado={mt ? { tienda: mt[1], dias: Number(mt[2]) } : undefined} />
        </>
      );
    }
    return (
      <>
        <BarraDeClientes role="admin" fullName="Demo" email="demo@example.com" moduleAccess={null} />
        <Clientes demo puedeEditar esAdmin puedeDecidirSolicitudes puedeArchivar veNotas userId="demo" />
      </>
    );
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  let role: UserRole = "sales";
  let rolDelHub: UserRole = "sales";
  let fullName: string | null = null;
  let moduleAccess: string[] | null = null;
  // D-767: la tienda de quien mira, para dejarla marcada en el alta.
  let miTienda: string | null = null;
  if (user) {
    const { data } = await supabase.from("profiles").select("full_name, role, module_access, store, customers_role").eq("id", user.id).maybeSingle();
    miTienda = (data?.store as string | null | undefined) ?? null;
    role = (data?.role as UserRole | undefined) ?? "sales";
    // 241: admin SOLO de Clientes (`customers_role`). Las reglas de aquí se leen con el rol de Clientes; la barra, con el del hub.
    rolDelHub = role;
    role = rolEnClientes(data);
    fullName = data?.full_name?.trim() || null;
    moduleAccess = (data?.module_access as string[] | null) ?? null;
  }
  return (
    <>
      <BarraDeClientes
        role={rolDelHub}
        esAdminDeClientes={role === "admin"}
        fullName={fullName}
        email={user?.email ?? ""}
        // ¿Hay hub al que volver? Lo decide la casa de la barra con `canReachHub`, como en todas las apps (D-643).
        moduleAccess={moduleAccess}
      />
      {/* El id va a la clave de las columnas elegidas (por persona, en el navegador). Sin sesión no se llega aquí (layout). */}
      {/* D-728: asignan vendedores admin y gerente; el vendedor no ve crédito, campos ocultos ni archivos. */}
      {/* D-742: asigna solo el admin; el gerente pide el vendedor al admin y, como el vendedor, ve solo su tienda. */}
      <Clientes demo={false} puedeEditar={puedeEditar(role)} puedeDarDeAlta={puedeDarDeAlta(role)} esAdmin={puedeAsignarVendedores(role)} puedeDecidirSolicitudes={role === "admin"} puedeArchivar={puedeArchivar(role)} esVendedor={esVendedor(role)} veNotas={veNotasInternas(role)} puedePedirVendedor={puedePedirVendedor(role)} altaComoSolicitud={altaEsSolicitud(role)} edicionComoSolicitud={edicionEsSolicitud(role)} userId={user?.id ?? "anon"} miTienda={miTienda} />
    </>
  );
}
