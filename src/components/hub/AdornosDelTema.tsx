import type { CSSProperties } from "react";
import type { TemaActivo } from "@/lib/temas-del-hub";
import { CuentaDelHub, GorroDelHub, LucesDelHub, NieveDelHub, primerNombre } from "@/components/hub/TemaNavidad";
import { AnioDelHub, BanderinesDelHub, FueguitosDelHub, FuegosDelHub, GorritoDelHub } from "@/components/hub/TemaAnoNuevo";
import { TrineoDeSanta } from "@/components/hub/TrineoDeSanta";

/* Qué piezas enseña cada tema de temporada, por su id. El hub pone los cuatro sitios (fondo, tarjeta, marca, saludo) y
 * aquí se elige: así un tema nunca enseña lo de otro. */

type T = (en: string, es: string) => string;

/** Detrás de la tarjeta. */
export function FondoDelTema({ tema }: { tema: TemaActivo }) {
  return tema.id === "navidad" ? <NieveDelHub /> : <FuegosDelHub />;
}

/** El borde de arriba y la esquina de la tarjeta. */
export function TarjetaDelTema({ tema, t }: { tema: TemaActivo; t: T }) {
  if (tema.id === "navidad") return <><LucesDelHub /><CuentaDelHub tema={tema} t={t} /><TrineoDeSanta t={t} /></>;
  return <><BanderinesDelHub /><AnioDelHub anio={tema.anio} t={t} /></>;
}

/** Sobre la marca. */
export function MarcaDelTema({ tema }: { tema: TemaActivo }) {
  return tema.id === "navidad" ? <GorroDelHub /> : <GorritoDelHub />;
}

/** El saludo, encima del «Hola» invisible que marca la altura. */
export function SaludoDelTema({ tema, nombre, t }: { tema: TemaActivo; nombre: string; t: T }) {
  const n = primerNombre(nombre);
  if (tema.id === "navidad") return <span className="tema-saludo" data-tema-saludo>{t(`Merry Christmas, ${n}!`, `¡Feliz Navidad, ${n}!`)}</span>;
  const texto = n ? t(`Happy New Year, ${n}!`, `¡Feliz Año Nuevo, ${n}!`) : t("Happy New Year!", "¡Feliz Año Nuevo!");
  // Es más largo que el de Navidad: con un nombre largo la letra se encoge lo justo (--largo) en vez de cortarse.
  return <><span className="tema-saludo" data-tema-saludo style={{ "--largo": texto.length } as CSSProperties}>{texto}</span><FueguitosDelHub /></>;
}
