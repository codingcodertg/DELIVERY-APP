/**
 * Los cinco corredores del Derby, uno por nivel (dibujo propio, SVG en línea, mirando a la derecha). Se distinguen por la
 * SILUETA, no solo por el color: rocín flaco con la cabeza baja, burro sentado de orejas largas, mula de carga al paso,
 * caballo al galope y caballo de carreras con jinete y bandera. `currentColor` es el cuerpo; `--nivel`, el color del nivel.
 * Decorativo: el nivel y el puntaje van siempre escritos al lado.
 */
const patas = (d: string, ancho = 4.6) => <path d={d} fill="none" stroke="currentColor" strokeWidth={ancho} strokeLinecap="round" strokeLinejoin="round" />;
const manta = (d: string) => <path d={d} fill="var(--nivel)" stroke="var(--card)" strokeWidth="1.4" strokeLinejoin="round" />;

/** Caballo a la carrera: el mismo cuerpo para el verde y el azul. */
const Galope = () => (
  <>
    {patas("M30 36 L20 44 L8 45 M33 38 L26 49 L15 54 M64 36 L77 42 L89 38 M61 38 L72 48 L84 50")}
    <path d="M25 27 C16 22 9 24 2 31 C8 29 11 31 13 35 C16 30 20 30 26 33 Z" fill="currentColor" />
    <path d="M24 30 C25 22 34 21 43 23 C50 24 55 22 60 18 L73 6 L74 1 L78 5 C82 6 85 9 87 13 L93 19 C94 22 91 25 88 23 L80 19 C76 21 73 26 70 32 C67 41 58 40 48 39 C40 38 35 43 29 40 C25 38 24 34 24 30 Z" fill="currentColor" />
    <path d="M72 5 C64 8 58 13 53 20 C58 20 62 18 65 15 C68 12 71 9 74 8 Z" fill="currentColor" stroke="var(--card)" strokeWidth="1" />
  </>
);

export function AnimalDelDerby({ indice, className }: { indice: number; className?: string }) {
  return (
    <svg viewBox="0 0 96 62" className={className} aria-hidden="true" focusable="false">
      {indice === 0 && (
        // Rocín: puro contorno, costillas a la vista y la cabeza caída.
        <g fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 25 C30 19 38 25 48 24 C54 23 58 21 62 24 C66 28 72 34 76 40 L84 47 C85 50 82 52 79 51 L71 47 C66 43 62 39 58 37 C50 40 34 40 25 37 C19 35 17 29 20 25 Z" fill="var(--card)" />
          <path d="M73 38 L77 33 L79 40" />
          <path d="M32 26 L31 36 M38 27 L37 38 M44 27 L43 38 M50 26 L50 37" strokeWidth="2" />
          <path d="M23 36 L21 46 L23 58 M30 38 L30 47 L28 58 M52 38 L53 47 L51 58 M58 37 L60 46 L60 58" />
          <path d="M20 26 C14 29 14 37 12 43" />
          <circle cx="75" cy="44" r="1.2" fill="currentColor" stroke="none" />
        </g>
      )}
      {indice === 1 && (
        // Burro sentado: no quiere andar.
        <g>
          {patas("M60 34 L62 46 L61 57 M54 36 L55 47 L53 57", 4.4)}
          {patas("M28 50 L40 55 L48 56", 5.4)}
          <path d="M17 50 C10 52 6 48 4 42" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M16 46 C15 38 24 35 32 31 C41 27 50 24 57 19 L66 12 C70 9 75 11 78 14 L86 22 C88 26 84 29 80 27 L72 24 C69 28 68 33 64 37 C58 43 46 44 40 50 C35 57 17 58 16 46 Z" fill="currentColor" />
          <path d="M66 13 C61 9 58 4 58 0 C64 1 69 6 71 11 Z M71 11 C69 6 70 2 73 -1 C77 3 77 8 75 12 Z" fill="currentColor" stroke="var(--card)" strokeWidth="1" />
          {manta("M34 30 L49 24 L55 36 L41 42 Z")}
          <circle cx="76" cy="18" r="1.4" fill="var(--card)" />
        </g>
      )}
      {indice === 2 && (
        // Mula de carga, al paso.
        <g>
          {patas("M26 36 L22 46 L16 57 M32 37 L35 47 L33 57 M56 37 L53 47 L47 57 M61 36 L67 45 L67 57")}
          <path d="M20 26 C14 30 14 38 11 45" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          <path d="M19 27 C23 21 34 23 44 23 C52 23 57 20 61 16 L69 8 C73 5 78 8 80 11 L88 19 C90 23 86 26 82 24 L75 20 C71 24 69 30 66 35 C61 41 52 39 42 39 C34 39 28 41 23 38 C18 35 16 31 19 27 Z" fill="currentColor" />
          <path d="M69 9 C65 6 64 2 65 -1 C70 1 73 4 74 8 Z M74 8 C73 4 74 1 77 -1 C80 2 80 6 78 9 Z" fill="currentColor" stroke="var(--card)" strokeWidth="1" />
          {manta("M31 15 C31 12 34 11 37 11 L47 11 C50 11 52 13 52 15 L53 31 C53 33 51 34 49 34 L35 34 C33 34 31 33 31 31 Z")}
          <path d="M31 21 L53 21" stroke="var(--card)" strokeWidth="1.4" />
          <circle cx="78" cy="15" r="1.4" fill="var(--card)" />
        </g>
      )}
      {indice === 3 && (
        <g><Galope />{manta("M36 21 C42 23 48 24 53 22 L55 33 C49 35 42 35 37 33 Z")}<circle cx="82" cy="12" r="1.4" fill="var(--card)" /></g>
      )}
      {indice >= 4 && (
        <g>
          <path d="M31 24 L22 1" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M22 1 L6 4 L10 9 L7 15 L25 11 Z" fill="var(--nivel)" />
          <Galope />
          {manta("M35 21 C41 23 48 24 54 22 L56 33 C49 35 42 35 36 33 Z")}
          <path d="M42 22 C40 14 45 9 53 9 L58 13 L64 15 M46 21 L55 24 L52 31" fill="none" stroke="var(--nivel)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="58" cy="6" r="4.6" fill="var(--nivel)" stroke="var(--card)" strokeWidth="1.2" />
          <circle cx="82" cy="12" r="1.4" fill="var(--card)" />
        </g>
      )}
    </svg>
  );
}
