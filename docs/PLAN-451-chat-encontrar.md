# Plan — iFloor Chat, entrega 1B · permisos en la base (migración 451)

**Estado:** ESCRITA, SIN APLICAR NI ENSAYAR. Demostrada en un Postgres en memoria; falta el ensayo contra la base real.
**Fecha:** 2026-12-27 · **SQL:** `supabase/migrations/451_chat_encontrar.sql` · **Va encima de:** la 441 y la 443 (`docs/PLAN-chat-rls.md`, `docs/PLAN-chat-parte-2-rls.md`)
**Pruebas:** `src/lib/chat/rls-451.test.ts` (permisos) y `src/lib/chat/migracion-451.test.ts` (el SQL como texto)

---

## El problema, en una línea

Fijar, guardar, buscar con filtros, «Actividad» y la lista de archivos son cinco formas nuevas de llegar a un mensaje. Ninguna puede
enseñar algo que esa persona no pueda leer ya con un select normal.

## 1. Las tablas, y quién lee qué

«Puede leer la conversación» es `chat_legibles()` de la 441, sin cambios: sesión propia, cuenta activa, chat encendido para ella, y
miembro o canal público.

| Qué | Qué guarda | Política | Quién lo lee desde el navegador |
|---|---|---|---|
| `chat_fijados` | qué mensaje está fijado, en qué conversación, quién y cuándo | `chat_fijados_lee` | quien puede leer la conversación |
| `chat_guardados` | qué guardó cada quien, y si ya lo hizo | `chat_guardados_lee` | solo su dueño, y solo mientras pueda leer la conversación. Ni un admin |
| `chat_adjuntos` (443, sin cambios) | los archivos | `chat_adjuntos_lee` de la 443 | quien puede leer la conversación, si el mensaje no está borrado |

Nadie escribe en las dos tablas nuevas: todo es por función. El servidor (`service_role`) tampoco las lee. Ninguna entra en tiempo real: al
fijar o soltar, la ruta manda a los miembros la señal `{ t: "fijados", c }`, sin texto. Guardar no manda señal: es solo de uno.

## 2. La tabla de puertas

Las puertas son las de `docs/PLAN-chat-rls.md` §3. «sí» = lo exige; «—» = no aplica; «no» = a propósito.

| Función o lectura | Quién la llama | Sesión | Activa | Ensayo | Miembro | No archivada | Anuncios |
|---|---|---|---|---|---|---|---|
| `chat_fijar` (fijar y soltar) | navegador (por la ruta) | sí | sí | sí | sí | sí | sí: solo admin |
| `chat_guardar` (guardar) | navegador | sí | sí | sí | sí, o canal público | no | no |
| `chat_guardar` (quitar) | navegador | sí | sí | sí | no: solo toca su propia fila | no | no |
| `chat_guardado_hecho` | navegador | sí | sí | sí | sí, o canal público; solo su propia fila | no | no |
| `chat_fijados`, `chat_guardados` (leer) | navegador | sí | sí | sí | sí, o canal público | no | — |
| `chat_buscar_con_filtros`, `chat_candidatos_con_filtros` | navegador | sí | sí | sí | sí, o canal público | no | — |
| `chat_actividad` | navegador | sí | sí | sí | sí, o canal público (los avisos a todo el canal, solo si es miembro) | no | — |

`chat_parte_3` es la marca y no dice nada de nadie. La vista de administrador no abre nada de esto: no tiene función propia.

## 3. Qué pasa con cada persona

| Quién | Qué puede |
|---|---|
| Miembro | todo |
| Quien no es miembro, canal público | leer lo fijado, guardar, buscar; no fija ni suelta |
| Quien no es miembro, privado o directo | nada |
| Ex miembro | nada. Lo que guardó deja de verse y no le quita sitio; lo puede quitar, y si vuelve a entrar reaparece |
| Persona de baja, o fuera del ensayo | nada |
| Admin | en lo suyo, lo mismo que cualquiera, y además fija en los canales de anuncios. En lo ajeno, nada |
| Dentro de «Cambiar usuario» | nada: ni ver, ni fijar, ni guardar en nombre de otra persona |
| Anónimo | nada |

## 4. Decisiones

- **Borrar un mensaje lo quita de fijados y de los guardados de todos**, con un disparador que solo corre al borrar. Restaurarlo no los devuelve.
- **Topes:** 50 fijados por conversación y 500 guardados por persona. El segundo cuenta solo lo que esa persona puede leer.
- **Cualquiera que pueda escribir suelta lo que fijó otra persona.** Fijar no deja renglón en `chat_registro`, igual que reaccionar.
- **Buscar en dos pasos**, como `chat_buscar`: por debajo de una política Postgres no usa el índice de texto. No se filtra lo que da
  `chat_candidatos`, porque corta a 100 antes del filtro y faltarían resultados.
- **«Desde» entra y «hasta» no.** «Hasta el día 5 inclusive» se pide con el principio del día 6.
- **«Actividad» va por la hora, no por `seq`:** una reacción no tiene `seq`, y la de hoy a un mensaje viejo saldría al final. Lo de una misma hora
  no se parte entre dos páginas, así que una puede traer alguna fila de más. Devuelve ids, nunca texto: el mensaje se lee después, con la política.
- **Los archivos de una conversación** no piden nada nuevo. Los de un mensaje comparten hora: la página se desempata por mensaje y orden.

## 5. Lo que cuesta

Medido una vez en el Postgres en memoria, con 30.200 mensajes, 10.068 reacciones y una persona con 991 hilos seguidos. Es una guía, no lo que tardará la base real.

| Consulta | Mediana de 5 |
|---|---|
| Texto (frecuente / raro) | 33 / 3 ms |
| Persona · conversación activa · conversación quieta | 5 · 4 · 13 ms |
| Fechas (recientes / sin nada) | 4 / 8 ms |
| Actividad (con / sin el índice de avisos a todo el canal) | 57 / 81 ms |

Buscar solo por conversación o por fechas recorre los mensajes por orden de llegada, sin índice propio: crece con el total. La parte de
reacciones de «Actividad» crece con lo que la persona ha escrito. Si pesa, un índice `chat_reacciones (creado_en desc)` bajó esa parte de 32 a
menos de 1 ms en esta medida; no se añadió porque lo pagaría cada reacción y puede no ayudar a quien casi no recibe.

## 6. Sin demostrar

- Dos personas a la vez: la base de pruebas tiene una sola conexión. Los candados de los topes y del borrado están escritos, no probados.
- Cuánto tardan en la base real los candados sobre `chat_mensajes` (el disparador y el índice). Si no los consigue en 5 segundos, la migración se para.
- Los filtros tal como los traduce la API de la base (sobre todo el desempate de los archivos), y la llegada de la señal por tiempo real.
- El ensayo contra la base real.
