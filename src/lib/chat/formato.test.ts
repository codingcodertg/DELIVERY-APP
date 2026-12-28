import { describe, expect, it } from "vitest";
import { aplicaMarca, cuerpoLlano, leeFormato, marcasEn, saltoEnLista, textoLlano, tieneFormato, type Bloque, type EnLinea, type Marca } from "./formato";
import { troceaCuerpo } from "./vista";

const ANA = { id: "ana", nombre: "Ana Prueba" }, YO = { id: "yo", nombre: "Yo Mismo" }, GENTE = [ANA, YO];
/** Los bloques en corto, para leer las pruebas: cada marca con su etiqueta. */
const ETIQUETA = { negrita: "b", cursiva: "i", tachado: "s", codigo: "c", enlace: "a", mencion: "m" } as const;
const corto = (x: EnLinea): string => {
  if (x.clase === "texto") return x.texto;
  const e = ETIQUETA[x.clase];
  return "<" + e + (x.clase === "enlace" ? " " + x.href : "") + ">" + ("trozos" in x ? x.trozos.map(corto).join("") : x.texto) + "</" + e + ">";
};
const bloque = (b: Bloque): string => {
  const v = (t: readonly EnLinea[]) => t.map(corto).join("");
  if (b.clase === "lista") return b.puntos.map((p) => "• " + v(p)).join(" | ");
  if (b.clase === "numerada") return b.puntos.map((p) => p.n + ") " + v(p.trozos)).join(" | ");
  return (b.clase === "cita" ? "cita: " : "") + v(b.trozos);
};
const ve = (s: string) => leeFormato(s, GENTE, "yo").map(bloque);
const uno = (s: string) => { const b = ve(s); expect(b).toHaveLength(1); return b[0]; };

describe("leer: sin marcas es lo mismo que un mensaje sin formato", () => {
  it.each([
    "hola", "  con blancos  delante", "uno\n\n\ndos\n", "@Ana Prueba ¿vienes? (@Yo Mismo)", "correo@Ana Prueba", "@Ana Pruebas no es ella",
    "mira https://ejemplo.test/a_(b)_c. Y (https://ejemplo.test/x), ¿sí?", "https://ejemplo.test/_a_/b~c~d*e?x=1_2&y=*z", "http:// nada", "a < b > c \"d\"", "https://ejemplo.test/@Ana Prueba",
    "2*3*4 = 24", "nombre_de_fichero_largo.pdf", "5 * 3 * 2", "precio ~5 a 7", "[sin enlace] (nota)", "-sin blanco", "1.sin blanco", "año 2026. Fin", ">sin blanco", "😀 *", "",
  ])("«%s»", (s) => {
    const t = troceaCuerpo(s, GENTE, "yo");
    expect(leeFormato(s, GENTE, "yo")).toEqual([{ clase: "parrafo", trozos: t }]);
    expect(tieneFormato(s)).toBe(false);
    expect(textoLlano(s)).toBe(s);
  });
});

describe("leer: las marcas", () => {
  it.each([
    ["*hola*", "<b>hola</b>"], ["_hola_", "<i>hola</i>"], ["~hola~", "<s>hola</s>"], ["`hola`", "<c>hola</c>"],
    ["un *par de* cosas, _dos_.", "un <b>par de</b> cosas, <i>dos</i>."], ["(*a*)¿_b_?", "(<b>a</b>)¿<i>b</i>?"],
    ["*_~todo~_*", "<b><i><s>todo</s></i></b>"], ["_*a* b_", "<i><b>a</b> b</i>"], ["*a*_b_", "<b>a</b><i>b</i>"], ["*año*", "<b>año</b>"], ["*😀*", "<b>😀</b>"],
    ["*2*3*", "<b>2*3</b>"], ["*a_b_c*", "<b>a_b_c</b>"],
  ])("%s", (s, r) => { expect(uno(s)).toBe(r); expect(tieneFormato(s)).toBe(true); });
  it.each([
    "*sin cerrar", "sin abrir*", "* con blancos *", "*a *", "**", "****", "**doble**", "a*b*c", "*a*b", "a*b*", "`sin cerrar", "``", "```tres```", "*de un renglón\na otro*", "`de un renglón\na otro`", "__init__",
  ])("literal: «%s»", (s) => { expect(uno(s)).toBe(s); expect(tieneFormato(s)).toBe(false); });
  it("cruzadas: la que se cierra primero gana y la otra queda literal", () => {
    expect(uno("*a _b* c_")).toBe("<b>a _b</b> c_");
    expect(uno("*a *b*")).toBe("*a <b>b</b>");
  });
  it("dentro de código no se interpreta nada", () => {
    expect(uno("`*a* _b_ https://ejemplo.test @Ana Prueba [x](https://ejemplo.test)`")).toBe("<c>*a* _b_ https://ejemplo.test @Ana Prueba [x](https://ejemplo.test)</c>");
    expect(uno("*a `b* c` d*")).toBe("<b>a <c>b* c</c> d</b>");
  });
  it("una dirección o una mención se envuelven, pero no se parten", () => {
    expect(uno("*https://ejemplo.test/a_b_*")).toBe("<b><a https://ejemplo.test/a_b_>https://ejemplo.test/a_b_</a></b>");
    expect(uno("_https://ejemplo.test/a_")).toBe("<i><a https://ejemplo.test/a>https://ejemplo.test/a</a></i>");
    expect(uno("*@Ana Prueba* y _@Yo Mismo_ y ~@Ana Prueba~")).toBe("<b><m>@Ana Prueba</m></b> y <i><m>@Yo Mismo</m></i> y <s><m>@Ana Prueba</m></s>");
    expect(leeFormato("@Yo Mismo", GENTE, "yo")).toEqual([{ clase: "parrafo", trozos: [{ clase: "mencion", texto: "@Yo Mismo", id: "yo", yo: true }] }]);
  });
});

describe("leer: enlaces con texto", () => {
  it.each([
    ["[la lista](https://ejemplo.test/a)", "<a https://ejemplo.test/a>la lista</a>"], ["*[la lista](http://ejemplo.test/a_(b)_c)*.", "<b><a http://ejemplo.test/a_(b)_c>la lista</a></b>."],
    ["[ejemplo.test/a](https://ejemplo.test/a/)", "<a https://ejemplo.test/a/>ejemplo.test/a</a>"], ["[https://ejemplo.test](https://ejemplo.test)", "<a https://ejemplo.test/>https://ejemplo.test</a>"],
    ["[plano.pdf](https://ejemplo.test/x)", "<a https://ejemplo.test/x>plano.pdf</a>"], ["[son 3.5 metros, p. ej.](https://ejemplo.test/x)", "<a https://ejemplo.test/x>son 3.5 metros, p. ej.</a>"],
  ])("%s", (s, r) => { expect(uno(s)).toBe(r); expect(tieneFormato(s)).toBe(true); });
  it.each([
    "[x](javascript:alert(1))", "[x](JaVaScRiPt:alert(1))", "[x](data:text/html,a)", "[x](//ejemplo.test)", "[x](/home)", "[x](mailto:a@ejemplo.test)", "[x](https://)", "[](https://)", "[x] (nota)", "[a\nb](ftp://x)",
  ])("no es un enlace: «%s»", (s) => expect(uno(s)).toBe(s));
  it.each([
    "[https://banco.example](https://otro.example)", "[banco.example](https://otro.example)", "[www.banco.example/entrar](https://otro.example/entrar)", "[entra en banco.example ya](https://otro.example)",
    "[https://banco.example/a](https://otro.example/a)", "[HTTPS://BANCO.EXAMPLE](https://otro.example)", "[banco.example](https://banco.example@otro.example)", "[ban\u{200B}co.example](https://otro.example)",
    "[banco。example](https://otro.example)", "[\u{202E}elpmaxe.ocnab](https://otro.example)", "[10.0.0.1](https://otro.example)", "[banco.example](https://banco.example/otra)", "[banco.example/x.pdf](https://otro.example)",
    // No son nombres de fichero: llevan un signo de dirección.
    "[banco.example?x.pdf](https://otro.example)", "[banco.example#x.pdf](https://otro.example)", "[banco.example:x.pdf](https://otro.example)", "[banco.example@x.pdf](https://otro.example)", "[banco.example\\x.pdf](https://otro.example)", "[banco.example/x.pdf](https://otro.example)",
    "[banco.example？x.pdf](https://otro.example)", "[banco.example;x.pdf](https://otro.example)",
    // Con algo que no se ve antes del punto, después, dentro del dominio o en su terminación.
    ...["\u{FE0F}", "\u{34F}", "\u{3164}", "\u{E0100}"].flatMap((x) => ["banco" + x + ".example", "banco." + x + "example", "ban" + x + "co.example", "banco.e" + x + "xample"]).map((s) => "[" + s + "](https://otro.example)"),
    "[banco\u{338}.example](https://otro.example)",
  ])("se hace pasar por otra dirección, y queda literal sin ningún enlace: «%s»", (s) => { expect(leeFormato(s)).toEqual([{ clase: "parrafo", trozos: [{ clase: "texto", texto: s }] }]); });
  it("un enlace con texto lleva el dominio de verdad, como lo da URL; uno suelto, no: ya se lee", () => {
    const dominio = (s: string) => { const b = leeFormato(s)[0], x = "trozos" in b && b.trozos[0]; return x && x.clase === "enlace" ? x.dominio : null; };
    expect(leeFormato("[las medidas](https://ejemplo.test/a)")).toEqual([{ clase: "parrafo", trozos: [{ clase: "enlace", texto: "las medidas", href: "https://ejemplo.test/a", dominio: "ejemplo.test" }] }]);
    expect(dominio("[x](https://EJEMPLO.test:8080/a?b#c)")).toBe("ejemplo.test");
    expect(dominio("[x](https://banco.example@otro.example/banco.example)")).toBe("otro.example");
    expect(dominio("[x](https://b\u{430}nco.example)")).toMatch(/^xn--[a-z0-9-]+\.example$/);
    expect(dominio("https://ejemplo.test/a")).toBeUndefined();
    expect(textoLlano("[las medidas](https://ejemplo.test/a)")).toBe("las medidas");
  });
  it("un texto que no se ve no tapa a dónde va: sale la dirección", () => {
    for (const x of ["\u{FE0F}", "\u{34F}", " \u{3164}"]) expect(uno("[" + x + "](https://ejemplo.test/a)")).toBe("[" + x + "](<a https://ejemplo.test/a>https://ejemplo.test/a</a>)");
    expect(uno("[ ](https://ejemplo.test/a)")).toBe("[ ](<a https://ejemplo.test/a>https://ejemplo.test/a</a>)");
  });
});

describe("leer: renglones", () => {
  it("listas, numeradas con su número y citas, con marcas dentro", () => {
    expect(ve("- uno\n- *dos*\n- @Ana Prueba")).toEqual(["• uno | • <b>dos</b> | • <m>@Ana Prueba</m>"]);
    expect(ve("3. piso\n4. zoclo\n9. fin")).toEqual(["3) piso | 4) zoclo | 9) fin"]);
    expect(ve("> uno\n> \n> _dos_")).toEqual(["cita: uno\n\n<i>dos</i>"]);
  });
  it("mezclados con texto: los renglones en blanco pegados a una lista no se repiten; entre párrafos se quedan", () => {
    expect(ve("Hola\n\nqué tal\n\n- a\n- b\n\n1. c\n> d\n\nfin")).toEqual(["Hola\n\nqué tal", "• a | • b", "1) c", "cita: d", "fin"]);
  });
  it("un punto vacío, un número larguísimo o un prefijo a mitad de renglón no son nada", () => {
    for (const s of ["- ", "1. ", "> ", "2026. Fue un buen año", "a - b", " - a", "* a"]) expect(uno(s)).toBe(s);
  });
});

describe("texto llano", () => {
  it("sin marcas, con el texto de los enlaces y las viñetas como «• »", () => {
    expect(textoLlano("*Hola* _a_ ~todos~, usen `npm`\n- [la lista](https://ejemplo.test/a)\n- https://ejemplo.test/b_c_\n2. dos\n> cita *b*\n\nfin 2*3*4"))
      .toBe("Hola a todos, usen npm\n• la lista\n• https://ejemplo.test/b_c_\n2. dos\ncita b\n\nfin 2*3*4");
  });
  it("de un mensaje: solo si nació con formato", () => {
    expect(cuerpoLlano({ cuerpo: "- *a*", meta: { f: 1 } })).toBe("• a");
    for (const meta of [{}, null, undefined, { f: true }, { registros: [] }]) expect(cuerpoLlano({ cuerpo: "- *a*", meta })).toBe("- *a*");
  });
});

describe("un mensaje de 10.000 caracteres hecho para atascarlo", () => {
  const largo = (x: string) => x.repeat(Math.ceil(10_000 / x.length)).slice(0, 10_000);
  it.each(["*a ", "*", "* ", "_*~", "*a _b ~c ", "*a* ", "a_", "[", "[a](", "[a](https://", "[a](https://a(", "[a](https://a(b)", "[-a.", "[a-", "`", "`a", "` ", "@", "@Ana ", "_@Ana Prueba_ ", "https://a_ ", "_https://a.test/_ ", "- *a\n", "1. \n", "> \n", "\n", "a.", "a-", " "])("«%s» repetido", (x) => {
    const s = largo(x), antes = performance.now();
    leeFormato(s, GENTE, "yo"); textoLlano(s); marcasEn(s, { desde: 0, hasta: s.length }, GENTE);
    expect(performance.now() - antes).toBeLessThan(700);
  });
  it("el árbol nunca pasa de tres marcas de fondo", () => {
    const fondo = (t: readonly EnLinea[]): number => Math.max(0, ...t.map((x) => ("trozos" in x ? 1 + fondo(x.trozos) : 0)));
    for (const x of ["*a _b ~c ", "*(_(~(", "a* b_ c~ "]) {
      const b = leeFormato(largo(x) + "z* z_ z~ z* z_ z~")[0];
      expect("trozos" in b && fondo(b.trozos)).toBeLessThanOrEqual(3);
    }
  });
});

/** «ab[cd]e»: el texto con la selección; «ab|cd»: con el cursor. */
const lee = (s: string) => {
  const i = s.indexOf("|");
  if (i !== -1) return { texto: s.replace("|", ""), desde: i, hasta: i };
  const a = s.indexOf("«"), b = s.indexOf("»");
  return { texto: s.replace(/[«»]/g, ""), desde: a, hasta: b - 1 };
};
const pinta = (r: { texto: string; desde: number; hasta: number }) => (r.desde === r.hasta ? r.texto.slice(0, r.desde) + "|" + r.texto.slice(r.desde)
  : r.texto.slice(0, r.desde) + "«" + r.texto.slice(r.desde, r.hasta) + "»" + r.texto.slice(r.hasta));
const pon = (s: string, m: Marca) => { const { texto, ...sel } = lee(s); return pinta(aplicaMarca(texto, sel, m, GENTE)); };

describe("poner y quitar una marca", () => {
  it.each([
    ["un «par» de", "negrita", "un *«par»* de"], ["un «par» de", "cursiva", "un _«par»_ de"], ["un «par» de", "tachado", "un ~«par»~ de"], ["un «par» de", "codigo", "un `«par»` de"],
    ["*un «par» de*", "cursiva", "*un _«par»_ de*"], ["«uno\n\ndos»", "negrita", "*«uno*\n\n*dos»*"], ["- «uno\n- dos»", "negrita", "- *«uno*\n- *dos»*"],
  ] as [string, Marca, string][])("%s con %s, y otra vez vuelve a como estaba", (s, m, r) => {
    expect(pon(s, m)).toBe(r);
    const x = lee(r);
    expect(marcasEn(x.texto, x, GENTE)).toContain(m);
    expect(pon(r, m)).toBe(s);
  });
  it.each([
    ["un« par »de", "negrita", "un *«par»* de"],   // los blancos de las puntas, fuera
    ["pa«la»bra", "negrita", "*«palabra»*"],   // media palabra no se puede marcar: la palabra
    ["*a* «b»", "negrita", "*a* *«b»*"], ["«a *b* c»", "negrita", "*«a b c»*"], ["*a «b* c»", "negrita", "*«a b c»*"], ["*a*«, b»", "negrita", "*«a, b»*"],
    ["_a «b_ c»", "negrita", "*«_a b_ c»*"],   // no se cruza con otra
    ["ve https://ejem«plo».test/a ya", "negrita", "ve *«https://ejemplo.test/a»* ya"], ["@Ana «Prueba» ven", "negrita", "*«@Ana Prueba»* ven"], ["`a «b» c`", "negrita", "*«`a b c`»*"],
    ["«a `b` c»", "codigo", "`«a b c»`"],
  ] as [string, Marca, string][])("%s con %s", (s, m, r) => expect(pon(s, m)).toBe(r));
  it("lo que se pone se puede leer: siempre queda marcado", () => {
    for (const s of ["«hola»", "a«b»c", "(«x»)", "«x, y.»", "«https://ejemplo.test/a_b»", "«@Ana Prueba»", "«[la lista](https://ejemplo.test)»", "- «a»"]) {
      for (const m of ["negrita", "cursiva", "tachado", "codigo"] as const) {
        const { texto, ...sel } = lee(s), r = aplicaMarca(texto, sel, m, GENTE);
        expect(marcasEn(r.texto, r, GENTE), s + " " + m).toContain(m);
      }
    }
  });
  it("donde no se podría leer, pegada a un signo suelto igual, no se pone nada", () => {
    expect(pon("«x*» y", "negrita")).toBe("«x*» y");
    expect(pon("«https://ejemplo.test/a_»", "cursiva")).toBe("«https://ejemplo.test/a_»");
  });
  it("solo con el cursor: abre un par, y otra vez lo quita; en una palabra, la palabra; al final de lo marcado, sale", () => {
    expect(pon("hola |", "negrita")).toBe("hola *|*");
    expect(pon("hola *|*", "negrita")).toBe("hola |");
    expect(pon("|", "codigo")).toBe("`|`");
    expect(pon("un pa|r", "negrita")).toBe("un *pa|r*");
    expect(pon("un par|", "negrita")).toBe("un *par|*");
    expect(pon("un *par|*", "negrita")).toBe("un *par*|");
    expect(pon("un *p|ar*", "negrita")).toBe("un p|ar");
    expect(pon("- |", "negrita")).toBe("- *|*");
  });
  it("enlace: a un texto le falta la dirección (seleccionada para pegarla), a una dirección su texto; otra vez, lo quita", () => {
    expect(pon("ve «la lista» ya", "enlace")).toBe("ve [la lista](«https://») ya");
    expect(pon("ve «https://ejemplo.test/a» ya", "enlace")).toBe("ve [|](https://ejemplo.test/a) ya");
    expect(pon("ve |", "enlace")).toBe("ve [|](https://)");
    expect(pon("ve [la «lista»](https://ejemplo.test/a) ya", "enlace")).toBe("ve «la lista» ya");
    expect(pon("«*la* [lista]»", "enlace")).toBe("[la lista](«https://»)");
    expect(marcasEn("[la lista](https://ejemplo.test/a)", { desde: 3, hasta: 3 })).toEqual(["enlace"]);
  });
});

describe("listas y citas al escribir", () => {
  it.each([
    ["«uno\ndos»", "lista", "- «uno\n- dos»"], ["«uno\n\ndos»", "numerada", "1. «uno\n\n2. dos»"], ["u|no", "cita", "> u|no"], ["|", "lista", "- |"], ["a\nb|", "lista", "a\n- b|"],
  ] as [string, Marca, string][])("%s con %s, y otra vez lo quita", (s, m, r) => {
    expect(pon(s, m)).toBe(r);
    const x = lee(r);
    expect(marcasEn(x.texto, x)).toContain(m);
    expect(pon(r, m)).toBe(s);
  });
  it("cambia un prefijo por otro, sigue la numeración de encima y un renglón apenas tocado al arrastrar no cuenta", () => {
    expect(pon("- «uno\n- dos»", "numerada")).toBe("1. «uno\n2. dos»");
    expect(pon("4. uno\ndos|", "numerada")).toBe("4. uno\n5. dos|");
    expect(pon("«uno\n»dos", "lista")).toBe("- «uno\n»dos");
    expect(pon("\n|a", "numerada")).toBe("\n1. |a");
  });
  const salta = (s: string) => { const { texto, desde } = lee(s), r = saltoEnLista(texto, desde); return r && pinta({ texto: r.texto, desde: r.cursor, hasta: r.cursor }); };
  it("Enter sigue la lista, corre los números de debajo y en un punto vacío la termina", () => {
    expect(salta("- uno|")).toBe("- uno\n- |");
    expect(salta("- uno| dos")).toBe("- uno\n- |dos");
    expect(salta("9. uno|")).toBe("9. uno\n10. |");
    expect(salta("1. uno|\n2. dos\n3. tres\n7. siete")).toBe("1. uno\n2. |\n3. dos\n4. tres\n7. siete");
    expect(salta("- uno\n- |")).toBe("- uno\n|");
    expect(salta("- uno\n- |\nfin")).toBe("- uno\n|\nfin");
    for (const s of ["hola|", "> cita|", "|- uno", "-|", "- uno\nfin|"]) expect(salta(s)).toBeNull();
  });
});
