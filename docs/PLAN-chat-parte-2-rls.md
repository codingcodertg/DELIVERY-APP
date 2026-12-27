# Plan — iFloor Chat, parte 2 · permisos en la base (migración 443)

**Estado:** ESCRITA, SIN APLICAR. Demostrada en un Postgres en memoria; falta el ensayo contra la base real.
**Fecha:** 2026-12-26 · **SQL:** `supabase/migrations/443_chat_parte_2.sql` · **Va encima de:** la 441 (`docs/PLAN-chat-rls.md`)
**Pruebas:** `src/lib/chat/rls-443.test.ts` (permisos), `src/lib/chat/migracion-443.test.ts` (el SQL como texto, y correrla otra vez) y
`src/lib/chat/pruebas/matriz-441-con-443.test.ts` (toda la matriz de la 441, con la 443 puesta)
**Ensayo:** `scripts/chat/ensayo-443.mjs`, dentro de una transacción que siempre termina en ROLLBACK

---

## El problema, en una línea

Hilos, reacciones, archivos y búsqueda son cuatro formas nuevas de llegar a un mensaje. Ninguna puede enseñar algo que esa
persona no pueda leer ya con un select normal, y un archivo tiene que cerrarse en el mismo momento que su mensaje.

## 1. Las tablas, y quién lee qué

«Puede leer la conversación» es `chat_legibles()` de la 441, sin cambios: sesión propia, cuenta activa, chat encendido para ella, y
miembro o canal público.

| Qué | Qué guarda | Quién lo lee desde el navegador |
|---|---|---|
| `chat_reacciones` | quién puso qué emoji a qué mensaje | quien puede leer la conversación. Al borrar el mensaje, sus reacciones se borran |
| `chat_adjuntos` | un renglón por archivo de un mensaje | quien puede leer la conversación, si el mensaje no está borrado |
| `chat_hilos_seguidos` | quién sigue cada hilo y hasta dónde leyó | nadie. Lo propio llega por `chat_mis_hilos()`. El servidor (`service_role`) sí la lee, para no avisar de lo ya leído |
| cubo `chat-files` (privado) | los bytes | quien puede leer AHORA el mensaje del que cuelgan; quien lo subió, mientras no va en ningún mensaje; un admin, con rastro de ese archivo de hace menos de 5 minutos |

Escribir: nadie escribe en las tablas; todo es por función. En el cubo se sube, y nada más: sin cambiar ni borrar.

**Las reacciones de un mensaje borrado** se borran con un disparador, en vez de mirar el mensaje en cada lectura: la política se
queda en una comparación con `chat_legibles()`. Quien reacciona toma el mensaje (`for no key update`), así que no puede nacer una reacción
mientras lo borran.

## 2. La tabla de puertas

Las ocho puertas son las de `docs/PLAN-chat-rls.md` §3. «sí» = lo exige; si falta, rechaza o no enseña nada. «—» = no aplica. «no» = a propósito.

| Función o lectura | Quién la llama | 1 Sesión | 2 Activa | 3 Ensayo | 4 Aviso | 5 Miembro | 6 No archivada | 7 Anuncios | 8 Vista admin | Deja registro |
|---|---|---|---|---|---|---|---|---|---|---|
| `chat_reaccionar` | navegador (por la ruta) | sí | sí | sí | sí | sí | sí | no (a) | — | — |
| `chat_puede_subir` (subir al cubo) | política del almacén | sí | sí | sí | sí | sí | sí | no (b) | — | — |
| `chat_adjuntar_interno` (enviar con archivos) | `chat_enviar` | sí | sí | sí | sí | sí | sí | sí | — | — |
| `chat_reacciones` (leer) | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_adjuntos` (leer) | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_puede_leer_archivo` (leer del cubo) | política del almacén | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_buscar` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_candidatos` (los ids, para chat_buscar) | `chat_buscar` | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_hilos_de` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_mis_hilos` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_marcar_hilo_leido` | navegador | sí | sí | sí | no (c) | sí, o canal público; solo su propia fila | no | — | — | — |
| `chat_seguir_hilo` | navegador | sí | sí | sí | no (c) | sí, o canal público; solo su propia fila | no | — | — | — |
| `chat_admin_adjuntos` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | lo exige: el rastro de hoy |
| `chat_admin_abrir_archivo` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | un renglón por archivo abierto; exige el rastro de hoy |
| `chat_puede_leer_archivo` (admin, archivo ajeno) | política del almacén | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | lo exige: ese archivo, ese admin, menos de 5 minutos |

- **(a)** En un canal de anuncios solo publica el admin, pero reaccionar sí se puede: es la forma de decir «lo vi».
- **(b)** Subir no publica nada. Quien no es admin responde en hilo con archivos; dónde puede ponerlos lo decide `chat_enviar`.
- **(c)** Leer y lo propio (seguir, hasta dónde leí) no piden el aviso, igual que en la 441.

Sin fila propia porque no deciden nada sobre nadie: `chat_parte_2` (la marca), `chat_para_buscar` y `chat_consulta` (transforman un texto).
Sin permiso para el navegador: `chat_tipos_de_archivo`, `chat_conv_de_ruta`, `chat_datos_de_hilo`, `chat_al_borrar_mensaje`,
`chat_hilo_se_sigue_solo`, `chat_un_emoji`, `chat_adjuntar_interno`. Solo el servidor: `chat_a_quien_avisar`.

> Cada celda que empieza por «sí» tiene su prueba: `rls-443.test.ts` lee esta tabla, quita esa condición y comprueba que ya no se puede.

## 3. Caminos de fuga, y cómo se cierra cada uno

| Camino | Cierre | Demostrado |
|---|---|---|
| Buscar algo de un privado o un directo ajeno, un mensaje borrado o la versión vieja de uno editado | `chat_buscar` corre con los permisos de quien busca: lo que devuelve pasa por la política de `chat_mensajes` (§4) | sí |
| Un texto de búsqueda que rompa la consulta o meta operadores | los signos se vuelven espacios antes de armarla | sí, con los 127 signos y casos hechos a mano |
| Pedir un archivo por su ruta | la política pregunta en cada lectura si el mensaje se puede leer ahora | sí, como SQL |
| Seguir leyendo un archivo tras borrarse el mensaje, salir del canal o darse de baja | la misma pregunta; también para quien lo subió | sí, como SQL |
| Un enlace firmado, que valdría después de perder el acceso | la política contesta «no» cuando el almacén dice que está firmando | la condición, sí; que el almacén lo diga, no (§6) |
| Adjuntar un archivo de otra persona o de otra conversación para poder leerlo | tiene que ser de quien envía y estar en la carpeta de esa conversación | sí |
| Decir que un archivo es una foto cuando no lo es, o que pesa menos | tipo y tamaño se leen del almacén | sí |
| Cambiar el archivo después de comprobado | sin política de cambiar ni de borrar | sí, como SQL |
| Un nombre que engaña (barras, controles, marcas que dan la vuelta al texto) | se quitan al guardar | sí |
| Una política de otra aplicación que abra todos los cubos | la migración se para si hay una que no diga su cubo | sí |
| Saber por los hilos algo de un canal ajeno, o el texto de una raíz borrada | funciones con `chat_legibles()` dentro, y sin columna de texto | sí |
| Saber quién sigue un hilo o hasta dónde leyó | la tabla no se lee desde el navegador | sí |
| Un admin que abre un archivo sin dejar rastro | la ruta sola no sirve: sin el renglón guardado la política no suelta el archivo. Provocar un error al abrirlo deshace el renglón y lo deja cerrado | sí |
| «Cambiar usuario» | `chat_sesion_propia()` está en todas | sí, con las 5 formas de la marca y 11 tokens raros |
| Usar una reacción para escribir texto | un solo emoji, reconocido por su forma y no por una lista; 32 caracteres | sí |

## 4. Decisiones

- **Seguir un hilo se guarda, no se calcula.** Un disparador, solo en respuestas de hilo, pone una fila la primera vez que a alguien
  le toca; después no escribe nada. Calcularlo al leer obligaría a recorrer todos los mensajes de esa persona cada vez que abre la
  vista «Hilos». Un mensaje de la línea principal no paga nada.
- **Lo sigue solo** quien escribió el mensaje que lo abre, quien responde, y a quien mencionan en cualquiera de los dos.
- **Dejar de seguir se respeta** aunque después lo mencionen (esa mención sí le avisa, como siempre). Si vuelve a responder, lo vuelve a seguir.
- **Lo anterior no cuenta como nuevo** al empezar a seguir un hilo.
- **La ñ se encuentra escribiendo n**, y los signos separan palabras: «12345» encuentra «SO-12345».
- **Restaurar un mensaje** (hoy no existe esa función) devolvería sus archivos, pero no sus reacciones.

### La búsqueda va en dos pasos

La primera versión era una sola función con los permisos de quien busca (SECURITY INVOKER). Era segura, pero Postgres no usa el índice de
texto por debajo de una política: compara mensaje por mensaje. En la base en memoria, con 20 000 mensajes, tardaba **1,2 s** si la palabra
aparece poco o nada. El líder aprobó partirla en dos (**11 a 110 ms** en las mismas 15 búsquedas, con las mismas filas):

1. `chat_candidatos` elige los mensajes con el índice. **Esta sí es SECURITY DEFINER**: la política no la mira, y por eso puede usarlo.
2. `chat_buscar` lee esos mensajes y los devuelve. **Sigue siendo SECURITY INVOKER**, con la misma firma y las mismas columnas.

Qué la mantiene segura:

- **La política tiene la última palabra.** Todo lo que sale de `chat_buscar` lo ha leído la propia persona, a través de la política de
  `chat_mensajes`. Un fallo en los candidatos haría que faltaran resultados, no que se viera un mensaje ajeno.
- **Los candidatos ponen las mismas condiciones que la política:** sin borrar, y de una conversación de `chat_legibles()`, que ya exige sesión
  propia, cuenta activa y chat encendido. Las versiones viejas están en otra tabla, que ninguna de las dos lee.
- **El navegador puede llamar a `chat_candidatos`** (lo necesita `chat_buscar`, que corre con sus permisos). Da solo ids, y solo de mensajes
  que esa persona ya puede leer.
- **La migración se para** si `chat_buscar` quedara como SECURITY DEFINER.
- **Quien cambie la política de `chat_mensajes` tiene que cambiar también `chat_candidatos`.** Si no, la búsqueda daría de menos o los ids, de más.

`rls-443.test.ts` compara `chat_buscar` con un select normal: cada persona, cada sesión, varios textos y cuatro situaciones del chat; las mismas
filas y en el mismo orden, y los mismos ids en `chat_candidatos`.

## 5. Qué pasa si se aplica, y si no; cómo se deshace

- **Sin aplicar:** `chat_parte_2()` no existe; la web no enseña hilos, reacciones, archivos ni búsqueda. La parte 1, como hoy.
- **Aplicada:** aparecen para quien ya usa el chat nuevo. De lo que había cambia el cuerpo de dos funciones: `chat_adjuntar_interno` y la
  rama de hilos de `chat_a_quien_avisar`. Una prueba compara permisos, políticas, funciones, tablas y columnas de antes y de después.
- **Al aplicar:** candados breves sobre `chat_mensajes` y, al final, sobre `storage.objects`, que usan todas las aplicaciones. Un rato tranquilo.
- **Volver a correrla:** no cambia nada. **Volver a correr la 441 después: no**, devolvería esas dos funciones a su versión anterior.
- **Deshacer:** el orden está al final del SQL. Las dos funciones cambiadas se vuelven a crear con el texto de la 441; no se borran.
  Se pierden reacciones, archivos y quién sigue qué. Los mensajes y sus hilos se quedan.
- **Antes de aplicar:** respaldo activo o `pg_dump` reciente, `migrate-status` antes y después, como en toda migración.

## 6. Sin demostrar

- **El servicio del almacén.** En las pruebas `storage.objects` es una tabla de mentira: se demuestran las políticas como SQL, no el servicio.
  El ensayo mira en la base real lo que se puede mirar sin dejar nada: que los objetos que ya hay traen `owner_id`, `metadata.size` y
  `metadata.mimetype`, y que las políticas dejan pasar o no a cada quien sobre la tabla de verdad.
  **Que `download()` con la sesión de la persona pase por la política no se puede ver en un ensayo**: el servicio usa otra conexión y no ve
  una política sin confirmar. Se comprueba después de aplicar, con las dos personas del ensayo: subir, descargar, borrar el mensaje,
  volver a descargar (tiene que fallar) y pedir un enlace firmado (tiene que fallar).
- **Enlaces firmados.** La política lee el ajuste de sesión `storage.operation` y no llama a ninguna función del almacén: si el ajuste no
  existiera, nada falla y lo demás sigue igual, pero quien puede leer un archivo podría fabricarse un enlace con la llave pública y su
  sesión (la web nunca lo hace). El ensayo mira si la base real usa ese ajuste (S1b) y si la política lo obedece (S4b). Que el almacén
  ponga «sign» al firmar es lo que se recuerda de su código: se comprueba después de aplicar, pidiendo un enlace.
- **Lo que copia el navegador o una descarga guardada** ya está fuera del alcance de la base.
- **Tiempo real.** La base devuelve a quién mandar la señal; que llegue es cosa del servidor.
- **Dos cosas a la vez.** La base en memoria tiene una conexión: los candados de `chat_reaccionar` se han leído, no probado.
- **Archivos huérfanos.** Lo subido y no enviado se queda en el cubo, y no hay tope de cuánto sube una persona. Nada lo limpia todavía.
