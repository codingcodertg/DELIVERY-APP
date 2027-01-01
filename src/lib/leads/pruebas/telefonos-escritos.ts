/** Valores escritos a mano (inventados) y los números que llevan. */
export const TELEFONOS_ESCRITOS: [valor: string | null, numeros: string[]][] = [
  ["(956) 555-0101", ["9565550101"]],
  ["+1 956.555.0101 ext 12", ["9565550101"]],
  ["956-555-0101 / 956-555-0102", ["9565550101", "9565550102"]],
  ["95655501019565550102", ["9565550101", "9565550102"]],
  ["oficina 956 555 0101 x 201, cel. 1-956-555-0102", ["9565550101", "9565550102"]],
  ["956-555-0101 / +528995550103", ["9565550101", "8995550103"]],
  ["(956) - 555-0101", ["9565550101"]],
  ["956 -- 555 -- 0101", ["9565550101"]],
  ["956 -- 555 -- 0101 956-555-0102", ["9565550101", "9565550102"]],
  ["55 1234 5678 - +52 55 8765 4321", ["5512345678", "5587654321"]],
  ["956 y 555 y 0101", ["9565550101"]],
  ["555-0101", []],
  ["pendiente", []],
  ["", []],
  [null, []],
];

/** Valores generados, siempre los mismos: de uno a tres números, con todo tipo de separadores, prefijos y extensiones. */
export function telefonosGenerados(cuantos: number): [valor: string, numeros: string[]][] {
  let s = 7;
  const al = (n: number) => (s = (s * 48271) % 2147483647) % n;
  const uno = <T,>(xs: readonly T[]) => xs[al(xs.length)];
  return Array.from({ length: cuantos }, () => {
    const numeros = Array.from({ length: 1 + al(3) }, () => `${2 + al(8)}${String(al(1e9)).padStart(9, "0")}`);
    const valor = numeros.map((n) => {
      const [a, b] = uno([[3, 6], [2, 6]] as const);
      return uno(["", "+1 ", "1-", "+52", "+52 1 ", "cel "]) + [n.slice(0, a), n.slice(a, b), n.slice(b)].join(uno(["", " ", "-", ".", " - ", ") ", " -- "]))
        + uno(["", "", " ext 12", " x201", " #7"]);
    }).join(uno([" ", " - ", " -- ", "/", "+", ", ", "\n"]));
    return [valor, numeros];
  });
}
