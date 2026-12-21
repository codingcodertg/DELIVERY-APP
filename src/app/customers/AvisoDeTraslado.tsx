"use client";

import { useState } from "react";
import { Button } from "@/components/erp/ui/button";
import { cn } from "@/lib/erp/utils";
import type { AlmacenDeClientes } from "@/lib/customers/almacen";
import { fecha, nombreDeTienda, TIENDAS, type Cliente } from "@/lib/customers/reglas";
import type { ClienteDelTraslado, MarcaDeTraslado } from "@/lib/customers/traslado";
import { PedirTienda } from "./PedirTienda";

type T = (en: string, es: string) => string;

/** La marca pequeña de la lista: los días que quedan o que ya se pidió. */
export function MarcaDelTraslado({ marca, t }: { marca: MarcaDeTraslado; t: T }) {
  const pedida = marca.tipo === "pedida";
  const texto = pedida ? t("Requested, waiting for the admin", "Pedida, esperando al admin")
    : marca.dias === 1 ? t("Last day to add it to your new store", "Último día para añadirla a tu tienda nueva")
    : t(`${marca.dias} days left to add it to your new store`, `Quedan ${marca.dias} días para añadirla a tu tienda nueva`);
  return (
    <span className={cn("shrink-0 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-xs font-medium", pedida ? "border-sky-200 bg-sky-50 text-sky-800" : marca.dias <= 7 ? "border-red-200 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-900")}
      title={texto} aria-label={texto} data-marca-traslado={pedida ? "pedida" : marca.dias}>
      {pedida ? <>📩 {t("Requested", "Pedida")}</> : <>⏳ {marca.dias} d</>}
    </span>
  );
}

/**
 * El aviso al abrir una cuenta de la tienda de la que el vendedor se fue (438): los días que quedan y el botón de siempre
 * para pedirla en su tienda nueva; pedida, que espera al admin; o que ya está allí y no pierde nada.
 */
export function AvisoDeTraslado({ dato: d, cliente, hermanas, almacen, onPedida, t }: { dato: ClienteDelTraslado; cliente: Cliente; hermanas: readonly Cliente[]; almacen: AlmacenDeClientes; onPedida: () => void; t: T }) {
  const [pidiendo, setPidiendo] = useState(false);
  const de = nombreDeTienda(d.from_store);
  const a = d.to_store ? nombreDeTienda(d.to_store) : null;
  // Nunca otra tienda en su lugar: si «Pedir otra tienda» no ofrece la suya, no hay botón.
  const pide = d.add_to_store && TIENDAS.some((x) => x.code === d.add_to_store) ? nombreDeTienda(d.add_to_store) : null;
  const ultimo = fecha(d.last_day);
  const estado = d.in_new_store ? "ya-esta" : d.requested ? "pedida" : "cuenta";
  const apremia = estado === "cuenta" && d.days_left <= 7;
  return (
    <div className={cn("flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center",
      estado === "cuenta" ? (apremia ? "border-red-300 bg-red-50 text-red-900" : "border-amber-300 bg-amber-50 text-amber-900") : "border-sky-200 bg-sky-50 text-sky-900")}
      role="status" data-aviso-traslado={estado} data-dias={d.days_left}>
      <div className="min-w-0 flex-1">
        {estado === "ya-esta" && <>
          <p className="font-semibold">✓ {t(`Already in your new store (${pide ?? a})`, `Ya está en tu tienda nueva (${pide ?? a})`)}</p>
          {d.days_left > 0 && <p>{t(`You keep it there. This ${de} record leaves your list after ${ultimo}.`, `Ahí la conservas. Esta ficha de ${de} sale de tu lista después del ${ultimo}.`)}</p>}
        </>}
        {estado === "pedida" && <>
          <p className="font-semibold">📩 {t("Requested, waiting for the admin", "Pedida, esperando al admin")}</p>
          <p>{t(`You asked to add it to ${pide ?? a}. You keep seeing it until they decide`, `Pediste añadirla a ${pide ?? a}. La sigues viendo hasta que decidan`)}
            {d.days_left > 0 ? t(`, and in any case through ${ultimo}.`, ` y, en todo caso, hasta el ${ultimo}.`) : "."}</p>
        </>}
        {estado === "cuenta" && <>
          <p className="font-semibold">⏳ {d.days_left === 1
            ? t("Last day: after today you won't see this account", "Último día: después de hoy no verás esta cuenta")
            : t(`${d.days_left} days left to add this account to your new store`, `Quedan ${d.days_left} días para añadir esta cuenta a tu tienda nueva`)}</p>
          <p>{t(`You moved from ${de}${a ? ` to ${a}` : ""}. If it isn't added, you will see it through ${ultimo}.`, `Pasaste de ${de}${a ? ` a ${a}` : " a otra tienda"}. Si no se añade, la verás hasta el ${ultimo}.`)}</p>
        </>}
      </div>
      {estado === "cuenta" && pide && (
        <Button size="sm" className="h-auto min-h-9 w-full shrink-0 whitespace-normal sm:w-auto" onClick={() => setPidiendo(true)} data-pedir-mi-tienda-nueva>
          📩 {t(`Request to add to ${pide}`, `Pedir que se añada a ${pide}`)}
        </Button>
      )}
      {pidiendo && <PedirTienda cliente={cliente} hermanas={hermanas} almacen={almacen} tiendaInicial={d.add_to_store} onPedida={onPedida} onClose={() => setPidiendo(false)} t={t} />}
    </div>
  );
}
