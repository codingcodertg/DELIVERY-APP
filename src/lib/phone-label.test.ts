import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Pedido del dueño, literal y en mayúsculas: «SALE NUMBER PERO TIENE QUE DECIR PHONE NUMBER».
// El campo del teléfono en la ficha de pedido se etiquetaba «Number» / «Número» a secas, debajo
// de «Contact name», en una pantalla que también maneja número de orden, de factura y de SO.

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8");

const norm = (s: string) => s.split("\\").join("/");
const RAIZ = norm(process.cwd());
const tsx: string[] = [];
const recorre = (dir: string) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) recorre(p);
    else if (f.endsWith(".tsx")) tsx.push(norm(p).replace(RAIZ + "/", ""));
  }
};
recorre(join(process.cwd(), "src"));

describe("la etiqueta del teléfono en la ficha de pedido", () => {
  const modal = leer("src/components/OrderModal.tsx");

  it("dice «Phone number», en los dos idiomas y en el mismo `t(...)`", () => {
    // La pantalla no tiene diccionario de claves: cada texto lleva sus dos idiomas en línea.
    expect(modal).toContain('label={t("Phone number", "Número de teléfono")} val={telefonoParaVer(d.delivery_phone)}');
  });
  it("y el par no queda cojo: si el inglés se hace específico, el español también", () => {
    // `t("Phone number", "Número")` habría dejado al español diciendo menos que al inglés.
    expect(modal).not.toContain('t("Phone number", "Número")');
  });
  it("ya no queda ningún «Number» a secas en TODO el repo", () => {
    // Era el único, y es lo que hacía ambiguo el campo: «Number» ahí podía leerse como el número
    // de la orden tanto como el del teléfono.
    const conNumber = tsx.filter((r) => leer(r).includes('t("Number"'));
    expect(conNumber).toEqual([]);
  });
});

describe("el vocabulario que ya había, para que la elección conste", () => {
  it("«Phone» / «Teléfono» aparece en 10 sitios (D-1040: las columnas estándar lo dicen con en/es, no con t())", () => {
    // Patrón EXACTO a propósito. Uno amplio arrastra «Phone call», «Phone interview» y compañía,
    // que no son este campo — y da otro número según cómo de amplio sea: el mismo día, dos
    // sesiones midieron 17 y 41 con patrones distintos y **las dos tenían razón**, porque medían
    // cosas distintas. Un número sin su comando al lado vuelve a bailar en cuanto alguien lo
    // recuente. El de aquí se reproduce así:
    //   grep -rn 't("Phone", "Teléfono")' --include=*.tsx src | wc -l
    const ocurrencias = tsx.reduce(
      (n, r) => n + (leer(r).match(/t\("Phone", "Teléfono"\)/g) ?? []).length, 0);
    // Sube de 11 a 12 con App Draft (2026-11-19): el campo «Teléfono» del formulario de cliente nuevo del prototipo.
    // Sube de 10 a 11 con 335 (Leads): el campo «Teléfono» del formulario de teléfono a mano (contratista o propietario).
    expect(
      ocurrencias,
      "Si has añadido una etiqueta de teléfono legítima, sube este número A CONCIENCIA: el canario " +
      "existe para que la decisión de llamarlo de otra forma se tome mirando, no por inercia. " +
      "Ver la nota de arriba y la entrada de la decisión.",
    ).toBe(12);
    // Baja de 14 a 13 con la tanda de tablas estándar (Encuestas): la cabecera «Teléfono» de la lista de contacto
    // pasó a la definición de columnas de `<TablaEstandar>` (`en: "Phone", es: "Teléfono"`). El mismo vocabulario,
    // otra forma de escribirlo; no es una etiqueta nueva ni se quitó una decisión.
    // Sube de 13 a 14 con D-763 (Leads): la tarjeta del cliente cruzado dentro de Leads lleva la etiqueta «Teléfono»
    // junto al número del cliente; es el teléfono de un cliente, el vocabulario de siempre.
    // Sube de 12 a 13 con D-728 (Clientes): la etiqueta «Teléfono» a la izquierda del número de cada contacto.
    // BAJA de 13 a 12 con la rama `feat/expediente-acciones` (migración 159): el expediente de RR. HH. tenía
    // dos «Phone» (la columna de la lista y el campo de la ficha) y ahora que hay DOS teléfonos por persona
    // se llaman por su nombre —«Office phone» y «Personal phone»—, porque «Phone» a secas ya no dice cuál.
    // Queda uno, el del contacto de emergencia, que va bajo su propio título y no se confunde con nada. Las columnas pasan de 5 a 4.
    // Sube de 12 a 13 con Encuestas (migración 155): la columna del teléfono del CLIENTE que pidió que lo
    // contacten, en `src/app/surveys/Encuestas.tsx`. Cabecera de tabla, y en esa tabla no hay número de orden
    // con el que confundirlo: vale el vocabulario de siempre, por la razón de D-256.
    // Sube de 11 a 12 con el Estimador (T-0408, D-413): el teléfono INTERNO del cliente en
    // `src/app/estimator/Estimador.tsx`. Etiqueta de campo, y ahí no hay número de orden con el que
    // confundirlo, así que vale el vocabulario de siempre, por la misma razón que D-256.
    // Sube de 10 a 11 con D-256: la tarjeta del directorio de la compañía. Es una etiqueta de
    // campo, no una cabecera, y usa el vocabulario que ya había A PROPÓSITO — el problema que
    // obligó a decir «Phone number» era la ambigüedad con el número de orden en la ficha de
    // pedido, y en una tarjeta de contacto esa ambigüedad no existe.
  });
  it("y no todas son cabeceras de tabla: dos son etiquetas de formulario con su campo", () => {
    // Es el dato que decide cómo se plantea la elección. Se comprobó porque la primera versión
    // del inventario decía «casi todas son columnas», y no era cierto.
    expect(leer("src/app/(app)/accounts/page.tsx"))
      .toContain('<label>{t("Phone", "Teléfono")}</label><input value={form.phone}');
    expect(leer("src/components/recruiting/ModalHost.tsx"))
      .toContain('<label>{t("Phone", "Teléfono")}</label><input value={f.phone}');
  });
  it("así que «Phone number» es una forma NUEVA, y entra a sabiendas", () => {
    // No se unifica el resto: los otros diez no tienen el problema que tiene este.
    const conPhoneNumber = tsx.filter((r) => leer(r).includes('t("Phone number"'));
    // El borrador del formulario nuevo de Roberto (2026-12-03) usa el mismo par «Phone number» / «Número de teléfono».
    expect(conPhoneNumber).toEqual(["src/components/FormularioNuevoBorrador.tsx", "src/components/OrderModal.tsx"]);
  });
});
