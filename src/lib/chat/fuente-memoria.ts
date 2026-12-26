import {
  ACCESO_CERRADO, ErrorDeChat, LARGO_MAXIMO_DE_MENSAJE, MAXIMO_EN_UN_GRUPO, MENSAJES_POR_PAGINA, NOMBRE_DE_CANAL,
  type Ajustes, type CodigoDeError, type Conversacion, type FilaDeResumen, type FuenteDelChat, type Mensaje, type Miembro, type Persona, type Senal,
} from "./contrato";

/**
 * La fuente de MEMORIA: el demo del hub (NEXT_PUBLIC_LOCAL_MODE) y las pruebas. Sin base, sin red y sin sesión: personas
 * inventadas y las MISMAS reglas que la migración 441 (cada una dice de qué función sale), para que la pantalla se
 * encuentre aquí los mismos «no» que en la de verdad. Al recargar, todo vuelve a la siembra.
 *
 * A producción no llega: solo la pide `fuenteDelChat()` (fuente.ts) y solo con la variable de compilación del demo.
 * Los parámetros de dirección ?como=admin|ventas|chofer ?acceso=cerrado|sin-aviso y ?cierre=falta se leen aquí y en ningún otro sitio.
 */
export type Papel = "admin" | "ventas" | "chofer";
export interface OpcionesDeMemoria { como?: Papel; acceso?: "cerrado" | "sin-aviso"; cierre?: "falta"; ahora?: () => number }

type FilaDeMiembro = Pick<FilaDeResumen, "avisos" | "silenciado" | "destacado" | "seccion" | "oculto" | "leido_hasta"> & { rol: Miembro["rol"]; unido_en: string };
type FilaDeMensaje = Mensaje & { versiones: number };
type FilaDeConversacion = Conversacion & { clave: string | null; miembros: Map<string, FilaDeMiembro> };

const uuid = (grupo: number, n: number) => `00000000-0000-4000-8${String(grupo).padStart(3, "0")}-${String(n).padStart(12, "0")}`;
const P = (n: number) => uuid(1, n);
const QUIEN: Record<Papel, string> = { admin: P(1), ventas: P(2), chofer: P(3) };

const persona = (n: number, full_name: string, store: string | null, role: string, title: string | null, left_at: string | null = null): Persona =>
  ({ id: P(n), full_name, store, role, title, avatar_url: null, left_at });
const PERSONAS: readonly Persona[] = [
  persona(1, "Alma Demo", "Oficina", "admin", "Administración"),
  persona(2, "Ana Prueba", "Tienda Norte", "sales", "Ventas"),
  persona(3, "Bruno Ejemplo", "Almacén", "driver", "Chofer"),
  persona(4, "Carla Muestra", "Tienda Norte", "manager", "Gerencia"),
  persona(5, "Darío Ficticio", "Tienda Sur", "sales", "Ventas"),
  persona(6, "Elena Inventada", "Oficina", "accounting", "Oficina"),
  persona(7, "Fabián Modelo", "Almacén", "warehouse", "Bodega"),
  persona(8, "Gema Supuesta", "Tienda Sur", "manager", "Gerencia"),
  persona(9, "Hugo Simulado", "Almacén", "driver", "Chofer"),
  // Dos personas con el mismo nombre: en la lista de @ las distingue su tienda.
  persona(10, "Ana Prueba", "Tienda Sur", "sales", "Ventas"),
  persona(11, "Maximiliano Alejandro de los Ejemplos Larguísimos y Prueba", "Tienda Sur", "sales", "Ventas"),
  persona(12, "Otro Admin", "Oficina", "admin", "Administración"),
  persona(13, "Persona Antigua", "Tienda Norte", "sales", "Ventas", "2026-01-15T18:00:00Z"),
];

/** Los motores vivos, para que la página de piezas pueda hacer que «otra persona» escriba. */
const provocadores = new WeakMap<FuenteDelChat, (conversacionId?: string) => boolean>();
/** Otra persona de la siembra escribe ahora (y me menciona). false si la fuente no es la de memoria. */
export const escribeOtraPersona = (fuente: FuenteDelChat, conversacionId?: string): boolean => provocadores.get(fuente)?.(conversacionId) ?? false;

function opcionesDeLaDireccion(): OpcionesDeMemoria {
  if (typeof window === "undefined") return {};
  const q = new URLSearchParams(window.location.search);
  const como = q.get("como");
  const acceso = q.get("acceso");
  return {
    como: como === "ventas" || como === "chofer" ? como : "admin",
    acceso: acceso === "cerrado" || acceso === "sin-aviso" ? acceso : undefined,
    cierre: q.get("cierre") === "falta" ? "falta" : undefined,
  };
}

const no = (codigo: CodigoDeError, mensaje?: string): never => { throw new ErrorDeChat(codigo, mensaje); };
const limpio = (s: string | null | undefined) => (s ?? "").trim() || null;
const cuerpoLimpio = (s: string) => s.replace(/\r\n/g, "\n").trim();

export function fuenteDeMemoria(opciones: OpcionesDeMemoria = opcionesDeLaDireccion()): FuenteDelChat {
  const ahora = opciones.ahora ?? Date.now;
  const iso = (ms = ahora()) => new Date(ms).toISOString();
  const inicio = ahora();
  const yo = QUIEN[opciones.como ?? "admin"];
  const gente = new Map(PERSONAS.map((p) => [p.id, p]));

  const ajustes: Ajustes = {
    activo: opciones.acceso !== "cerrado", piloto: [], vista_admin: opciones.acceso !== "cerrado",
    mencion_masiva_roles: ["admin", "manager"], borrados_dias: 90, actualizado_en: iso(),
  };
  const conversaciones = new Map<string, FilaDeConversacion>();
  const mensajes: FilaDeMensaje[] = [];
  const aceptaron = new Set(PERSONAS.map((p) => p.id));
  if (opciones.acceso === "sin-aviso") aceptaron.delete(yo);
  const oyentes = new Set<(s: Senal) => void>();
  let seq = 0;
  let nuevos = 0;

  // ---- Quién puede qué (secciones 0, 3 y 6 de la 441) ----
  const esAdmin = (id: string) => gente.get(id)?.role === "admin" && !gente.get(id)?.left_at;
  const puedeUsar = (id: string) => { const p = gente.get(id); return !!p && !p.left_at && (ajustes.activo || ajustes.piloto.includes(id)); };   // chat_puede_usar
  const conRed = () => { if (typeof navigator !== "undefined" && navigator.onLine === false) no("sin-conexion"); };
  const exigeEscritor = () => { conRed(); if (!puedeUsar(yo)) no("no-disponible"); };
  // chat_exige_aviso: publicar o cambiar lo que otros ven. Leer, marcar leído, salir y borrar no lo piden.
  const exigeAviso = () => { exigeEscritor(); if (!aceptaron.has(yo)) no("falta-aviso"); };
  const exigeAdmin = () => { exigeAviso(); if (!esAdmin(yo)) no("sin-permiso"); };
  const exigeVistaAdmin = () => { conRed(); if (!esAdmin(yo) || !puedeUsar(yo) || !ajustes.vista_admin) no("sin-permiso"); };
  const soyMiembro = (id: string) => !!conversaciones.get(id)?.miembros.has(yo);
  const legible = (id: string) => { const c = conversaciones.get(id); return !!c && puedeUsar(yo) && ((c.tipo === "canal" && !c.privado) || c.miembros.has(yo)); };   // chat_legibles
  /** El canal que un admin va a cambiar. Uno privado en el que no está, solo con la vista de administrador encendida. */
  const canalQueGobierno = (id: string): FilaDeConversacion => {
    exigeAdmin();
    const c = conversaciones.get(id);
    if (!c || c.tipo !== "canal") return no("no-valido", "canal no encontrado");
    if (c.privado && !c.miembros.has(yo)) exigeVistaAdmin();
    return c;
  };

  const nuevoMiembro = (rol: Miembro["rol"] = "miembro"): FilaDeMiembro =>
    ({ rol, unido_en: iso(), leido_hasta: 0, avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false });
  const meteMiembros = (c: FilaDeConversacion, ids: readonly string[]) => {
    for (const id of ids) if (gente.has(id) && !gente.get(id)!.left_at && !c.miembros.has(id)) c.miembros.set(id, nuevoMiembro());
  };
  const deLaConversacion = (id: string) => mensajes.filter((m) => m.conversacion_id === id);
  const visibles = (id: string) => deLaConversacion(id).filter((m) => !m.borrado_en);   // la política no devuelve lo borrado

  /** La señal llega después de responder, como en la de verdad, y solo si quien la oye es miembro. */
  const senala = (s: Senal, aunqueNoSeaMiembro = false) => {
    if (!puedeUsar(yo) || (!aunqueNoSeaMiembro && !soyMiembro(s.c))) return;
    void Promise.resolve().then(() => { for (const f of [...oyentes]) f(s); });
  };

  const copiaDeMensaje = ({ versiones: _v, ...m }: FilaDeMensaje): Mensaje => ({ ...m, menciones: [...m.menciones], meta: { ...m.meta } });
  const copiaDeConversacion = ({ clave: _c, miembros: _m, ...c }: FilaDeConversacion): Conversacion => ({ ...c });

  function crea(c: Partial<Conversacion> & Pick<Conversacion, "tipo">, ids: readonly string[], clave: string | null = null): FilaDeConversacion {
    const f: FilaDeConversacion = {
      id: uuid(2, ++nuevos), privado: c.tipo !== "canal", nombre: null, tema: null, descripcion: null, es_general: false, solo_admin_publica: false,
      creado_en: iso(), archivado_en: null, ...c, clave, miembros: new Map(),
    };
    conversaciones.set(f.id, f);
    for (const x of ids) f.miembros.set(x, nuevoMiembro());
    return f;
  }
  function guarda(c: FilaDeConversacion, autor: string, cuerpo: string, a: { id?: string; cuando?: number; menciones?: readonly string[] } = {}): FilaDeMensaje {
    const m: FilaDeMensaje = {
      id: a.id ?? uuid(3, seq + 1), seq: ++seq, conversacion_id: c.id, autor_id: autor, autor_nombre: gente.get(autor)?.full_name ?? "?", cuerpo,
      hilo_de: null, tambien_al_canal: false, menciones: [...new Set(a.menciones ?? [])].filter((x) => x !== autor && c.miembros.has(x)), mencion_masiva: null,
      tipo: "normal", meta: {}, creado_en: iso(a.cuando), editado_en: null, borrado_en: null, versiones: 0,
    };
    mensajes.push(m);
    for (const f of c.miembros.values()) f.oculto = false;
    return m;
  }
  const clavePara = (ids: readonly string[]) => [...ids].sort().join(":");

  // ---- La siembra ----
  function siembra() {
    const activas = PERSONAS.filter((p) => !p.left_at).map((p) => p.id);
    const min = (n: number) => inicio - n * 60000;
    const general = crea({ tipo: "canal", nombre: "general", es_general: true, tema: "Avisos y dudas de toda la empresa" }, activas);
    const ventas = crea({ tipo: "canal", nombre: "ventas", tema: "Cotizaciones, clientes y dudas del mostrador", descripcion: "Para el equipo de ventas de todas las tiendas." }, activas);
    const entregas = crea({ tipo: "canal", nombre: "entregas-hoy", tema: "Lo que sale y lo que se atora" }, [P(1), P(2), P(3), P(4), P(7), P(9)]);
    const gerencia = crea({ tipo: "canal", nombre: "gerencia", privado: true, tema: "Solo gerentes" }, [P(1), P(2), P(4), P(8)]);
    const anuncios = crea({ tipo: "canal", nombre: "anuncios", solo_admin_publica: true, tema: "Solo escriben los administradores" }, activas);
    crea({ tipo: "canal", nombre: "ideas", tema: "Ideas para mejorar", descripcion: "Todavía sin mensajes: escribe la primera." }, [P(4), P(5)]);
    const feria = crea({ tipo: "canal", nombre: "feria-del-verano", archivado_en: iso(min(90000)), tema: "Terminada" }, activas);
    const directo = (...ids: string[]) => crea({ tipo: ids.length === 2 ? "directo" : "grupo" }, ids, clavePara(ids));

    guarda(feria, yo, "Gracias a todos por ayudar.", { cuando: min(90010) });
    guarda(general, P(12), "Bienvenidos. Aquí van los avisos para todos.", { cuando: min(4000) });
    guarda(general, P(6), "Recuerden mandar sus facturas antes del viernes.", { cuando: min(1500) });

    const frases = ["¿Queda piso gris en existencia?", "Sí, quedan cajas en el almacén.", "El cliente pasa por la tarde.", "Ya mandé la cotización.", "Perfecto, gracias.",
      "¿Alguien puede cubrir el mostrador de una a dos?", "Yo puedo.", "Llegó el pedido de la mañana, completo."];
    for (let i = 0; i < 198; i++) {
      const autor = [P(2), P(4), P(5), P(8), P(1), P(3)][Math.floor(i / 2) % 6];
      guarda(ventas, autor, frases[(i * 3) % frases.length] + (i % 9 === 0 ? ` (${i + 1})` : ""), { cuando: min(5000 - Math.floor(i / 2) * 48) });
    }
    guarda(ventas, P(4), "La lista de precios nueva está en https://ejemplo.test/precios (es la de enero).", { cuando: min(210) });
    const editado = guarda(ventas, P(4), "Cambian tres líneas de piso; lo demás queda igual.", { cuando: min(210) });
    editado.editado_en = iso(min(205)); editado.versiones = 1;
    for (const f of ventas.miembros.values()) f.leido_hasta = seq;
    guarda(ventas, P(5), "¿Quién tiene la muestra del porcelanato claro?", { cuando: min(40) });
    guarda(ventas, P(8), `@${gente.get(yo)!.full_name} avísale al cliente que el camión sale a las once, por favor.`, { cuando: min(32), menciones: [yo] });

    guarda(gerencia, P(4), "¿Nos vemos a las cuatro para revisar el mes?", { cuando: min(300) });
    guarda(gerencia, P(8), "Sí, llevo los números.", { cuando: min(290) });
    guarda(anuncios, P(2), "Mañana hay capacitación a las nueve.", { cuando: min(20000) });   // de cuando el canal era abierto
    guarda(anuncios, P(12), "El lunes abrimos una hora más tarde.", { cuando: min(1400) });

    const otro = P(4);
    const viejo = directo(yo, P(13));   // ya no está en la empresa: se lee, no se le escribe
    guarda(viejo, P(13), "Gracias por todo.", { cuando: min(400000) });
    const grupo = directo(yo, P(5), P(6), P(7));
    guarda(grupo, P(6), "¿Quién lleva la caja de recibos?", { cuando: min(900) });
    guarda(grupo, P(7), "Yo la llevo mañana.", { cuando: min(890) });
    const largo = directo(yo, P(11));
    guarda(largo, yo, "Buen día. Ya quedó tu acceso.", { cuando: min(700) });
    const uno = directo(yo, otro);
    guarda(uno, otro, "Hola, ¿me ayudas con una cotización?", { cuando: min(130) });
    guarda(uno, yo, "Claro, mándame las medidas.", { cuando: min(128) });
    for (const c of conversaciones.values()) if (c !== ventas) for (const f of c.miembros.values()) f.leido_hasta = seq;

    guarda(entregas, P(9), "Salió la ruta dos.", { cuando: min(95) });
    guarda(entregas, P(7), "Faltan dos tarimas de la ruta tres; van en la siguiente vuelta.", { cuando: min(60) });
    guarda(uno, otro, "Son doce por ocho metros.", { cuando: min(12) });
    guarda(uno, otro, "Y quiere zoclo del mismo color.", { cuando: min(12) });
  }
  siembra();

  const filaPropia = (id: string) => conversaciones.get(id)?.miembros.get(yo);

  const fuente: FuenteDelChat = {
    async acceso() {
      try {
        const puedo = puedeUsar(yo);
        const soy_admin = esAdmin(yo);
        return { yo, puedo, aviso_aceptado: aceptaron.has(yo), para_todos: ajustes.activo, soy_admin, vista_admin: soy_admin && puedo && ajustes.vista_admin };
      } catch { return { ...ACCESO_CERRADO, yo: null }; }
    },
    async aceptarAviso() {
      exigeEscritor();
      aceptaron.add(yo);
      for (const c of conversaciones.values()) if (c.es_general) meteMiembros(c, [yo]);
    },

    // chat_resumen
    async resumen() {
      conRed();
      if (!puedeUsar(yo)) return [];
      const filas: FilaDeResumen[] = [];
      for (const c of conversaciones.values()) {
        const f = c.miembros.get(yo);
        if (!f) continue;
        const suyos = visibles(c.id);
        const ultimo = suyos.at(-1);
        const sinLeer = suyos.filter((m) => m.seq > f.leido_hasta && m.autor_id !== yo);
        filas.push({
          conversacion_id: c.id, tipo: c.tipo, privado: c.privado, nombre: c.nombre, tema: c.tema, es_general: c.es_general, archivado: !!c.archivado_en,
          miembros: c.tipo === "canal" ? null : [...c.miembros.keys()].sort(),
          avisos: f.avisos, silenciado: f.silenciado, destacado: f.destacado, seccion: f.seccion, oculto: f.oculto, leido_hasta: f.leido_hasta,
          ultimo_seq: ultimo?.seq ?? null, ultimo_en: ultimo?.creado_en ?? null,
          sin_leer: sinLeer.length, menciones: sinLeer.filter((m) => m.menciones.includes(yo) || m.mencion_masiva).length,
        });
      }
      return filas;
    },
    async personas() { conRed(); return PERSONAS.filter((p) => !p.left_at).map((p) => ({ ...p })); },
    async canalesPublicos() {
      conRed();
      return [...conversaciones.values()].filter((c) => c.tipo === "canal" && !c.privado && legible(c.id)).map(copiaDeConversacion);
    },
    async conversacion(id) { conRed(); return legible(id) ? copiaDeConversacion(conversaciones.get(id)!) : null; },
    async miembros(id) {
      conRed();
      if (!legible(id)) return [];
      return [...conversaciones.get(id)!.miembros].map(([user_id, f]) => ({ conversacion_id: id, user_id, rol: f.rol, unido_en: f.unido_en }));
    },

    async mensajes(id, o = {}) {
      conRed();
      if (!legible(id)) return [];
      return visibles(id).filter((m) => o.antes === undefined || m.seq < o.antes).slice(-(o.limite ?? MENSAJES_POR_PAGINA)).map(copiaDeMensaje);
    },
    async mensajesDesde(id, desde) { conRed(); return legible(id) ? visibles(id).filter((m) => m.seq > desde).map(copiaDeMensaje) : []; },
    async mensaje(id) {
      conRed();
      const m = mensajes.find((x) => x.id === id);
      return m && !m.borrado_en && legible(m.conversacion_id) ? copiaDeMensaje(m) : null;
    },

    // chat_enviar
    async enviar(e) {
      exigeAviso();
      const c = conversaciones.get(e.conversacion_id);
      if (!c || !c.miembros.has(yo)) return no("sin-permiso");
      if (c.archivado_en) no("no-valido");
      if (c.solo_admin_publica && !esAdmin(yo)) no("sin-permiso");
      if (c.tipo !== "canal" && c.miembros.size > 1 && ![...c.miembros.keys()].some((x) => x !== yo && puedeUsar(x))) no("no-valido");
      const cuerpo = cuerpoLimpio(e.cuerpo);
      if (!cuerpo || cuerpo.length > LARGO_MAXIMO_DE_MENSAJE) no("no-valido");
      if (mensajes.filter((m) => m.autor_id === yo && Date.parse(m.creado_en) > ahora() - 60000).length >= 60) no("muy-seguido");
      const ya = mensajes.find((m) => m.id === e.id);
      if (ya && ya.autor_id !== yo) no("no-valido", "id repetido");
      const m = ya ?? guarda(c, yo, cuerpo, { id: e.id, menciones: e.menciones });
      if (!ya) senala({ t: "mensaje", c: c.id, m: m.id, s: m.seq, a: yo });
      return { id: m.id, seq: m.seq, creado_en: m.creado_en };
    },
    // chat_editar
    async editar(id, texto, menciones) {
      exigeAviso();
      const m = mensajes.find((x) => x.id === id);
      if (!m || m.autor_id !== yo || m.borrado_en || m.tipo !== "normal" || !soyMiembro(m.conversacion_id)) return no("sin-permiso");
      const c = conversaciones.get(m.conversacion_id)!;
      if (c.archivado_en) no("no-valido");
      if (c.solo_admin_publica && !esAdmin(yo)) no("sin-permiso");
      const cuerpo = cuerpoLimpio(texto);
      if (!cuerpo || cuerpo.length > LARGO_MAXIMO_DE_MENSAJE) no("no-valido");
      if (cuerpo === m.cuerpo) return;
      m.cuerpo = cuerpo; m.editado_en = iso(); m.versiones++;
      if (menciones) m.menciones = [...new Set(menciones)].filter((x) => x !== yo && c.miembros.has(x));
      senala({ t: "cambio", c: m.conversacion_id, m: id });
    },
    // chat_borrar: quien no es miembro recibe lo mismo que si no existiera; en una archivada no se borra nada
    async borrar(id) {
      exigeEscritor();
      const m = mensajes.find((x) => x.id === id);
      if (!m || m.borrado_en || !soyMiembro(m.conversacion_id)) return;
      if (m.autor_id !== yo && !esAdmin(yo)) no("sin-permiso");
      if (conversaciones.get(m.conversacion_id)!.archivado_en) no("no-valido");
      m.borrado_en = iso();
      senala({ t: "cambio", c: m.conversacion_id, m: id });
    },

    async marcarLeido(id, hasta) {
      exigeEscritor();
      const f = filaPropia(id);
      const tope = Math.min(Math.max(hasta, 0), deLaConversacion(id).at(-1)?.seq ?? 0);
      if (f && f.leido_hasta < tope) f.leido_hasta = tope;
    },
    async marcarNoLeido(id, desde) {
      exigeEscritor();
      const f = filaPropia(id);
      if (f && f.leido_hasta >= desde) f.leido_hasta = Math.max(desde - 1, 0);
    },
    async preferencias(id, cambios) { exigeEscritor(); const f = filaPropia(id); if (f) Object.assign(f, cambios); },

    // chat_abrir_directo
    async abrirDirecto(otros) {
      exigeAviso();
      const todos = [...new Set([...otros, yo])];
      if (todos.length < 2 || todos.length > MAXIMO_EN_UN_GRUPO || !todos.every(puedeUsar)) no("no-valido");
      const clave = clavePara(todos);
      const ya = [...conversaciones.values()].find((c) => c.clave === clave);
      if (ya) { ya.miembros.get(yo)!.oculto = false; return ya.id; }
      const c = crea({ tipo: todos.length === 2 ? "directo" : "grupo" }, todos, clave);
      senala({ t: "conversacion", c: c.id });
      return c.id;
    },
    async crearCanal(d) {
      exigeAdmin();
      const nombre = d.nombre.trim().toLowerCase();
      if (!NOMBRE_DE_CANAL.test(nombre) || (limpio(d.descripcion)?.length ?? 0) > 250) no("no-valido");
      if ([...conversaciones.values()].some((c) => c.nombre === nombre)) no("ya-existe");
      const c = crea({ tipo: "canal", nombre, privado: d.privado, descripcion: limpio(d.descripcion) }, []);
      c.miembros.set(yo, nuevoMiembro("gestor"));
      meteMiembros(c, d.miembros ?? []);
      senala({ t: "conversacion", c: c.id });
      return c.id;
    },
    async editarCanal(id, k) {
      const c = canalQueGobierno(id);
      if (c.es_general && (k.privado || k.archivado)) no("no-valido");
      const nombre = k.nombre?.trim().toLowerCase();
      if (nombre !== undefined && !NOMBRE_DE_CANAL.test(nombre)) no("no-valido");
      if (nombre !== undefined && [...conversaciones.values()].some((x) => x !== c && x.nombre === nombre)) no("ya-existe");
      if ((limpio(k.tema)?.length ?? 0) > 250 || (limpio(k.descripcion)?.length ?? 0) > 250) no("no-valido");
      if (nombre !== undefined) c.nombre = nombre;
      if (k.tema !== undefined) c.tema = limpio(k.tema);
      if (k.descripcion !== undefined) c.descripcion = limpio(k.descripcion);
      if (k.privado !== undefined) c.privado = k.privado;
      if (k.solo_admin_publica !== undefined) c.solo_admin_publica = k.solo_admin_publica;
      if (k.archivado !== undefined) c.archivado_en = k.archivado ? c.archivado_en ?? iso() : null;
      senala({ t: "conversacion", c: id });
    },
    async cambiarMiembros(id, agregar, quitar) {
      const c = canalQueGobierno(id);
      const estaba = c.miembros.has(yo);
      meteMiembros(c, agregar);
      if (!c.es_general) for (const x of quitar) c.miembros.delete(x);
      senala({ t: "conversacion", c: id }, estaba);
    },
    async unirse(id) {
      exigeAviso();
      const c = conversaciones.get(id);
      if (!c || c.tipo !== "canal" || c.privado || c.archivado_en) return no("sin-permiso");
      meteMiembros(c, [yo]);
      senala({ t: "conversacion", c: id });
    },
    async salir(id) {
      exigeEscritor();
      const c = conversaciones.get(id);
      if (c && (c.es_general || c.tipo !== "canal")) no("no-valido");
      if (c?.miembros.delete(yo)) senala({ t: "conversacion", c: id }, true);
    },

    escuchar(alLlegar, alEstado) {
      let vivo = true;
      const oye = (s: Senal) => { if (vivo) alLlegar(s); };
      const dice = () => { if (vivo) alEstado?.(typeof navigator !== "undefined" && navigator.onLine === false ? "sin-conexion" : "conectado"); };
      const enVentana = typeof window !== "undefined" && typeof window.addEventListener === "function";
      oyentes.add(oye);
      void Promise.resolve().then(dice);
      if (enVentana) { window.addEventListener("online", dice); window.addEventListener("offline", dice); }
      return () => {
        vivo = false;
        oyentes.delete(oye);
        if (enVentana) { window.removeEventListener("online", dice); window.removeEventListener("offline", dice); }
      };
    },

    admin: {
      async ajustes() { conRed(); return esAdmin(yo) ? { ...ajustes, piloto: [...ajustes.piloto], mencion_masiva_roles: [...ajustes.mencion_masiva_roles] } : null; },
      async cambiarAjustes(k) {
        conRed();
        if (!esAdmin(yo)) no("sin-permiso");
        if (k.borrados_dias !== undefined && !(Number.isInteger(k.borrados_dias) && k.borrados_dias >= 0 && k.borrados_dias <= 3650)) no("no-valido");
        Object.assign(ajustes, k, { actualizado_en: iso() });
      },
      async listoParaTodos() { return opciones.cierre !== "falta"; },
      async conversaciones() {
        exigeVistaAdmin();
        return [...conversaciones.values()].map((c) => ({
          conversacion_id: c.id, tipo: c.tipo, privado: c.privado, nombre: c.nombre, miembros: [...c.miembros.keys()].sort(),
          mensajes: deLaConversacion(c.id).length, ultimo_en: deLaConversacion(c.id).at(-1)?.creado_en ?? null, soy_miembro: c.miembros.has(yo),
        }));
      },
      // chat_admin_mensajes: todo, también lo borrado
      async mensajes(id, o = {}) {
        exigeVistaAdmin();
        return deLaConversacion(id).filter((m) => o.antes === undefined || m.seq < o.antes).slice(-Math.min(Math.max(o.limite ?? 50, 1), 200))
          .map((m) => ({ id: m.id, seq: m.seq, autor_id: m.autor_id, autor_nombre: m.autor_nombre, cuerpo: m.cuerpo, hilo_de: m.hilo_de, creado_en: m.creado_en, editado_en: m.editado_en, borrado_en: m.borrado_en, versiones: m.versiones }));
      },
    },
  };

  provocadores.set(fuente, (id) => {
    const c = id ? conversaciones.get(id) : [...conversaciones.values()].find((x) => x.nombre === "ventas");
    const autor = c && [...c.miembros.keys()].find((x) => x !== yo && puedeUsar(x) && (!c.solo_admin_publica || esAdmin(x)));
    if (!c || !autor || c.archivado_en) return false;
    const m = guarda(c, autor, `@${gente.get(yo)!.full_name} mensaje de prueba que llega en vivo.`, { menciones: [yo] });
    senala({ t: "mensaje", c: c.id, m: m.id, s: m.seq, a: autor, ...(m.menciones.includes(yo) ? { x: 1 as const } : {}) });
    return true;
  });
  return fuente;
}
