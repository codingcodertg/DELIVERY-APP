// Ayuda de Roberto (2026-12-05, Clientes · lista): «Allow admin to export to excel». El Excel lleva lo que se VE: las
// empresas que deja el filtro, en el orden de la tabla, con las columnas visibles y en su orden. Lo puro, aquí.
import { diaDe } from "@/lib/customers/fechas";
import { tiendasDeLaEmpresa } from "@/lib/customers/empresas";
import { celda, nombreDeTienda, type ClaveDeColumna, type Cliente } from "@/lib/customers/reglas";

type T = (en: string, es: string) => string;
type Columna = { key: ClaveDeColumna; en: string; es: string };
type Empresa = { filas: readonly Cliente[]; principal: Cliente };

export function excelDeLaLista(empresas: readonly Empresa[], columnas: readonly Columna[], t: T): { cabeceras: string[]; filas: string[][] } {
  const cabeceras = columnas.map((c) => t(c.en, c.es));
  const filas = empresas.map(({ filas: deLaEmpresa, principal }) =>
    columnas.map((c) => {
      // La celda «Tienda» enseña una y «+N»; en el Excel van todas, separadas por coma.
      if (c.key === "store") return [...new Set(deLaEmpresa.map((f) => nombreDeTienda(f.store)))].join(", ");
      if (c.key === "store_count") return String(tiendasDeLaEmpresa({ filas: [...deLaEmpresa] }));
      const v = celda(principal, c.key, t);
      return v === "—" ? "" : v;
    }),
  );
  return { cabeceras, filas };
}

export const nombreDelExcel = (hoy = new Date()): string => `customers-${diaDe(hoy.toISOString())}.xlsx`;
