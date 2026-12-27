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
| `chat_archivos_subidos` | un renglón por sitio pedido para subir: de quién, qué declaró, cómo acabó la revisión y qué objeto se revisó | nadie. El servidor la lee con su llave (`select`) y solo la cambia por función |
| cubo `chat-files` (privado) | los bytes | **nadie**: el cubo no tiene ninguna política. Los entrega el servidor, después de preguntar `chat_puede_leer_archivo` con la sesión de la persona |

Escribir: nadie escribe en las tablas; todo es por función. En el cubo solo escribe el servidor, o quien lleva un pase suyo para una ruta.

**Las reacciones de un mensaje borrado** se borran con un disparador, en vez de mirar el mensaje en cada lectura: la política se
queda en una comparación con `chat_legibles()`. Quien reacciona toma el mensaje (`for no key update`), así que no puede nacer una reacción
mientras lo borran.

## 2. La tabla de puertas

Las ocho puertas son las de `docs/PLAN-chat-rls.md` §3. «sí» = lo exige; si falta, rechaza o no enseña nada. «—» = no aplica. «no» = a propósito.

| Función o lectura | Quién la llama | 1 Sesión | 2 Activa | 3 Ensayo | 4 Aviso | 5 Miembro | 6 No archivada | 7 Anuncios | 8 Vista admin | Deja registro |
|---|---|---|---|---|---|---|---|---|---|---|
| `chat_reaccionar` | navegador (por la ruta) | sí | sí | sí | ya no (448) | sí | sí | no (a) | — | — |
| `chat_archivo_nuevo` | navegador (por la ruta) | sí | sí | sí | ya no (448) | sí | sí | no (b) | — | — |
| `chat_adjuntar_interno` (enviar con archivos) | `chat_enviar` | sí | sí | sí | ya no (448) | sí | sí | sí | — | — |
| `chat_reacciones` (leer) | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_adjuntos` (leer) | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_puede_leer_archivo` | el servidor, con la sesión de la persona | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_buscar` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_candidatos` (los ids, para chat_buscar) | `chat_buscar` | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_hilos_de` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_mis_hilos` | navegador | sí | sí | sí | no (c) | sí, o canal público | no | — | — | — |
| `chat_marcar_hilo_leido` | navegador | sí | sí | sí | no (c) | sí, o canal público; solo su propia fila | no | — | — | — |
| `chat_seguir_hilo` | navegador | sí | sí | sí | no (c) | sí, o canal público; solo su propia fila | no | — | — | — |
| `chat_admin_adjuntos` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | lo exige: el rastro de hoy |
| `chat_admin_abrir_archivo` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | un renglón por archivo abierto; exige el rastro de hoy |
| `chat_puede_leer_archivo` (admin, archivo ajeno) | el servidor, con la sesión de la persona | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | lo exige: ese archivo, ese admin, menos de 5 minutos |

- **(a)** En un canal de anuncios solo publica el admin, pero reaccionar sí se puede: es la forma de decir «lo vi».
- **(b)** Pedir sitio para un archivo no publica nada. Tope: 40 por persona cada diez minutos. Quien no es admin responde en hilo con archivos; dónde puede ponerlos lo decide `chat_enviar`.
- **(c)** Leer y lo propio (seguir, hasta dónde leí) no piden el aviso, igual que en la 441.

Sin fila propia porque no deciden nada sobre nadie: `chat_parte_2` (la marca), `chat_para_buscar` y `chat_consulta` (transforman un texto).
Sin permiso para el navegador: `chat_tipos_de_archivo`, `chat_conv_de_ruta`, `chat_datos_de_hilo`, `chat_al_borrar_mensaje`,
`chat_hilo_se_sigue_solo`, `chat_un_emoji`, `chat_extension_de`, `chat_adjuntar_interno`. Solo el servidor (`service_role`): `chat_a_quien_avisar`,
`chat_huella_de_objeto` y `chat_archivo_revisado`.

> Cada celda que empieza por «sí» tiene su prueba: `rls-443.test.ts` lee esta tabla, quita esa condición y comprueba que ya no se puede.

## 3. Caminos de fuga, y cómo se cierra cada uno

| Camino | Cierre | Demostrado |
|---|---|---|
| Buscar algo de un privado o un directo ajeno, un mensaje borrado o la versión vieja de uno editado | `chat_buscar` corre con los permisos de quien busca: lo que devuelve pasa por la política de `chat_mensajes` (§4) | sí |
| Un texto de búsqueda que rompa la consulta o meta operadores | los signos se vuelven espacios antes de armarla | sí, con los 127 signos y casos hechos a mano |
| Leer, subir, cambiar, borrar o firmar en el almacén desde el navegador | el cubo no tiene ninguna política, y la migración se para si alguna lo nombra | sí, como SQL |
| Pedir un archivo por su ruta | el servidor pregunta en cada lectura si el mensaje se puede leer ahora | la respuesta de la base, sí; la ruta del servidor es de otra prueba |
| Seguir leyendo un archivo tras borrarse el mensaje, salir del canal o darse de baja | la misma pregunta; también para quien lo subió. Un pase ya dado dura 30 segundos | sí, salvo esos segundos |
| Adjuntar un archivo de otra persona, de otra conversación, rechazado o sin revisar | tiene que ser de quien envía, de esa conversación y estar revisado; las cuatro contestan sin decir cuál | sí |
| Decir que un archivo es una foto cuando no lo es, o que pesa menos | tipo y tamaño son los que comprobó el servidor mirando los bytes | en la base, sí |
| Cambiar el archivo mientras se revisa, o después de revisado | la revisión guarda la huella del objeto (id, versión, eTag y tamaño). Se compara al terminar de revisar y otra vez al adjuntar | sí |
| Volver a subir a la misma ruta tras un rechazo | un rechazado no vuelve nunca a pendiente ni a revisado | sí |
| Aprobar uno mismo su archivo | `chat_archivo_revisado` es solo del servidor | sí |
| Un nombre que engaña (barras, controles, marcas que dan la vuelta al texto) | se quitan al guardar | sí |
| Una política de otra aplicación que abra todos los cubos | la migración se para si hay una que no diga su cubo | sí |
| Saber por los hilos algo de un canal ajeno, o el texto de una raíz borrada | funciones con `chat_legibles()` dentro, y sin columna de texto | sí |
| Saber quién sigue un hilo o hasta dónde leyó | la tabla no se lee desde el navegador | sí |
| Un admin que abre un archivo sin dejar rastro | la ruta sola no sirve: sin el renglón guardado `chat_puede_leer_archivo` dice que no. Provocar un error al abrirlo deshace el renglón y lo deja cerrado | sí |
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

### Los archivos pasan por el servidor

La primera versión dejaba al navegador leer y subir en el almacén con dos políticas. Una revisión encontró dos fallos: cerrar los enlaces
firmados dependía de un ajuste interno del almacén que nadie había podido comprobar, y nadie miraba los bytes. El líder cambió el diseño:

| | Políticas para el navegador (antes) | Por el servidor (ahora) |
|---|---|---|
| Quién decide el permiso | la base, si el almacén rellena su operación, su dueño y sus metadatos como se espera | solo la base |
| Un pase que dure más que el permiso | el navegador podía fabricarse uno | solo los da el servidor; el de lectura, de 30 segundos |
| Los bytes | nadie los miraba: el tipo era el que decía el navegador | el servidor los revisa antes de que entren en un mensaje |
| Coste | ninguno en el servidor | una llamada corta por lectura, y una bajada de hasta 25 MB por archivo subido |

Los bytes no pasan por el servidor al leer ni al subir: van directos entre el almacén y el navegador, con un pase para una sola ruta.

El camino en la base:

1. `chat_archivo_nuevo(p_conv uuid, p_tipo text, p_tamano bigint) returns text`, con la sesión de la persona: apunta la fila «pendiente» y
   devuelve la ruta.
2. El servidor lee la fila en `chat_archivos_subidos` con su llave y pide `chat_huella_de_objeto(p_ruta text) returns text` **antes** de bajar
   los bytes.
3. `chat_archivo_revisado(p_ruta text, p_bien boolean, p_tipo text, p_tamano bigint, p_motivo text, p_huella text) returns boolean`:
   `true`, quedó revisado; `false`, quedó rechazado. **Con `p_bien = true` también puede contestar `false`**: el objeto cambió o desapareció
   mientras se revisaba. No es un error porque un error desharía el apunte y el archivo seguiría pendiente. Si la fila no estaba
   pendiente, error 55000.
4. `chat_adjuntar_interno` exige la fila revisada, de esa persona y esa conversación, y vuelve a comparar la huella.
5. `chat_puede_leer_archivo(p_ruta text) returns boolean`, con la sesión de la persona, en cada lectura.

Lo que sigue siendo posible para quien suba a mano:

- Nada entra en un mensaje sin la revisión del servidor, pero esa revisión no mira los metadatos de videos, PDF ni documentos de oficina: un
  video del teléfono puede llevar el lugar.
- Un archivo con cabecera válida y contenido raro detrás pasa. En el hub no se abre ni se ejecuta.
- Lo pendiente que nadie revisa, y lo que se suba a una ruta ya rechazada con un pase todavía vivo, se queda en el almacén. Nadie puede
  leerlo, pero ocupa sitio y nada lo limpia.
- La huella no se compara al leer. Para cambiar un objeto ya enviado haría falta un pase que sobrescriba, y el servidor no los da.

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
- **Al aplicar:** candados breves sobre `chat_mensajes`. Sobre `storage.objects`, ninguno que pare a las demás aplicaciones (hay una prueba).
- **Con la 442:** da igual que esté o no. Encima de ella, el cierre del chat de siempre sigue puesto y encender para todos lo sigue exigiendo.
- **Volver a correrla:** no cambia nada. **Volver a correr la 441 después: no**, devolvería esas dos funciones a su versión anterior.
- **Deshacer:** el orden está al final del SQL. Las dos funciones cambiadas se vuelven a crear con el texto de la 441; no se borran.
  Se pierden reacciones, archivos y quién sigue qué. Los mensajes y sus hilos se quedan.
- **Antes de aplicar:** respaldo activo o `pg_dump` reciente, `migrate-status` antes y después, como en toda migración.

## 6. Sin demostrar

- **El servicio del almacén.** En las pruebas `storage.objects` es una tabla de mentira. No están probados los pases de subida y de lectura, ni que el
  de subida no sobrescriba, ni la revisión de los bytes (eso es del servidor). Se comprueba después de aplicar, con las dos personas del
  ensayo: subir, enviar, leer, borrar el mensaje y volver a pedirlo (tiene que decir que no).
- **La huella en la base real.** El ensayo dice si `storage.objects` tiene `id` (sin él, MAL) y cuántos objetos traen versión, eTag y tamaño. Con solo
  el `id`, un objeto borrado y vuelto a subir se nota; uno sobrescrito que conservara el `id`, no.
- **Una política ajena y demasiado ancha.** La migración se para si una política nombra este cubo o no nombra ninguno. Una como «cualquier cubo menos
  aquel» no la reconoce leyendo el texto: la descubre el ensayo, que prueba a leer, subir, cambiar y borrar de verdad (S2, S3, S5).
- **Lo que copia el navegador o una descarga guardada** ya está fuera del alcance de la base.
- **Tiempo real.** La base devuelve a quién mandar la señal; que llegue es cosa del servidor.
- **Dos cosas a la vez.** La base en memoria tiene una conexión: los candados de `chat_reaccionar` se han leído, no probado.
- **Archivos huérfanos.** Lo subido y no enviado se queda en el cubo; el único tope es de ritmo (40 archivos cada 10 minutos por persona), no de total. Nada lo limpia todavía.
