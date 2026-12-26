# Plan — iFloor Chat · permisos en la base (migración 441)

**Estado:** ESCRITA, SIN APLICAR. Demostrada en un Postgres en memoria; falta el ensayo contra la base real.
**Fecha:** 2026-12-26 · **SQL:** `supabase/migrations/441_chat_canales.sql`
**Pruebas:** `src/lib/chat/rls.test.ts` (permisos) y `src/lib/chat/migracion-441.test.ts` (el SQL como texto, y correrla otra vez)
**Ensayo:** `scripts/chat/ensayo-441.mjs`, dentro de una transacción que siempre termina en ROLLBACK

---

## El problema, en una línea

El chat de hoy (184) es de persona a persona. El nuevo tiene canales, privados y directos de grupo: hay que garantizar
**en la base**, no en la pantalla, que cada quien lee solo lo suyo, que nadie escribe como otro y que un admin solo lee
lo ajeno por una puerta aparte que deja rastro. El ensayo con personas será con dos admins, así que lo que le pasa a
quien no es admin se demuestra con pruebas.

---

## 1. Las tablas, y quién lee qué

Una persona **lee una conversación** si se cumplen las cuatro a la vez: su sesión es propia (no es «Cambiar usuario»),
sigue en la empresa, el chat está encendido para ella, y es miembro o es un canal público. Es una sola función,
`chat_legibles()`, y la usan todas las políticas.

| Tabla | Qué guarda | Quién la lee desde el navegador |
|---|---|---|
| `chat_conversaciones` | canales, directos y grupos | quien puede leer esa conversación |
| `chat_miembros` | quién está dónde, y lo personal (leído, silencio, sección) | quien puede leer la conversación, y **solo** las columnas de quién está. Lo personal no se concede a nadie: lo propio llega por `chat_resumen()` |
| `chat_mensajes` | los mensajes | quien puede leer la conversación, salvo los borrados |
| `chat_aviso_aceptado` | quién aceptó el aviso | cada quien, su fila |
| `chat_ajustes` | interruptores y lista del ensayo | solo un admin, en su propia sesión |
| `chat_mensajes_versiones` | textos anteriores | nadie; la vista de administrador dice cuántas hubo |
| `chat_lecturas_admin` | rastro de lecturas de un admin | nadie |
| `chat_registro` | cambios de canales, miembros y ajustes | nadie; se consulta por SQL |
| `chat_puente_omitidos` | lo que el puente dejó fuera | nadie |

Anónimo: nada, en ninguna. No hay «o es admin» en ninguna política de mensajes, miembros o conversaciones: así la barra,
los contadores y las señales de un admin nunca incluyen lo ajeno por accidente.

## 2. Por qué solo SELECT

El navegador no puede insertar, cambiar ni borrar en ninguna tabla nueva: no tiene ni permiso ni política. Toda escritura
pasa por una función que comprueba dentro quién es, si puede, y qué cambia. Una política de escritura ve la fila nueva,
pero no puede decir «solo cambiaste tu puntero de leído» ni calcular a quién avisar; una función sí. Y hay un solo sitio
que revisar por acción.

En Supabase lo nuevo de `public` nace con permisos para anónimo y para cualquier sesión. Por eso cada tabla y cada
función lleva su `revoke`, y la migración falla sola si queda alguno de más.

---

## 3. La tabla de puertas

Sacada del SQL de `supabase/migrations/441_chat_canales.sql` (checksum del cuerpo 0b8b2a33…a0cb) el 2026-12-26. «sí» = lo exige y, si falta, rechaza. «—» = no aplica a esa función. «no» = a propósito no lo exige (con su porqué abajo).

Las ocho puertas:
1. **Sesión propia**: no es una sesión de «Cambiar usuario» (`chat_sesion_propia()`, por el `amr` del token).
2. **Cuenta activa**: `profiles.left_at` vacío.
3. **Ensayo o encendido**: el interruptor general está encendido, o la persona está en la lista del ensayo. Nadie pasa por ser admin.
4. **Aviso aceptado**: la persona aceptó el aviso de la empresa.
5. **Miembro**: es miembro de esa conversación.
6. **No archivada**: la conversación no está archivada.
7. **Canal de anuncios**: en un canal donde solo publica el admin, solo el admin.
8. **Vista de administrador**: admin real + interruptor `vista_admin` encendido + puertas 1 a 3.

| Función | Quién la llama | 1 Sesión | 2 Activa | 3 Ensayo | 4 Aviso | 5 Miembro | 6 No archivada | 7 Anuncios | 8 Vista admin | Deja registro |
|---|---|---|---|---|---|---|---|---|---|---|
| `chat_enviar` | navegador (por la ruta) | sí | sí | sí | sí | sí | sí | sí | — | — |
| `chat_editar` | navegador (por la ruta) | sí | sí | sí | sí | sí, y ser el autor | sí | sí | — | versión anterior guardada |
| `chat_borrar` (también «deshacer») | navegador (por la ruta) | sí | sí | sí | no (a) | sí; el autor, o un admin que sea miembro | sí (b) | no (c) | — | `borrado_por` |
| `chat_abrir_directo` | navegador (por la ruta) | sí | sí | sí, y TODAS las personas del directo | sí | — (lo crea) | — | — | — | sí, al crearlo |
| `chat_crear_canal` | navegador (por la ruta) | sí | sí | sí | sí | — (lo crea); solo admin | — | — | — | sí |
| `chat_editar_canal` (nombre, tema, privado, anuncios, archivar) | navegador (por la ruta) | sí | sí | sí | sí | solo admin; en un privado, ser miembro | no (d) | — | sí, si es un privado del que NO es miembro | sí, con lo que había antes |
| `chat_miembros_de_canal` | navegador (por la ruta) | sí | sí | sí | sí | solo admin; en un privado, ser miembro | no (d) | — | sí, si es un privado del que NO es miembro | sí, con quién entró y quién salió |
| `chat_unirse` | navegador (por la ruta) | sí | sí | sí | sí | — (solo canal público) | sí | — | — | sí |
| `chat_salir` | navegador (por la ruta) | sí | sí | sí | no (a) | sí; si no lo es, no hace nada y contesta igual que si no existiera | no | — | — | sí |
| `chat_aceptar_aviso` | navegador | sí | sí | sí | — | — | — | — | — | fila propia en `chat_aviso_aceptado` |
| `chat_marcar_leido` | navegador | sí | sí | sí | no (e) | solo su propia fila | no | — | — | — |
| `chat_marcar_no_leido` | navegador | sí | sí | sí | no (e) | solo su propia fila | no | — | — | — |
| `chat_mis_preferencias` | navegador | sí | sí | sí | no (e) | solo su propia fila | no | — | — | — |
| `chat_resumen` | navegador | sí | sí | sí | no (e) | solo sus propias filas | — | — | — | — |
| `chat_legibles` (la usan las políticas) | políticas de lectura; también navegador | sí | sí | sí | no (e) | sí, o canal público | — | — | — | — |
| `chat_es_miembro` | funciones; también navegador | contesta «no» | — | — | — | contesta solo sobre quien llama | — | — | — | — |
| `chat_mi_acceso` | navegador | contesta «no» a todo lo de la persona, también al aviso | contesta «no» | contesta «no» | lo informa | — | — | — | lo informa | — |
| `chat_admin_conversaciones` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | — |
| `chat_admin_abrir` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | una fila por admin, conversación y día; no devuelve nada |
| `chat_admin_mensajes` | navegador (admin) | sí | sí | sí | no | no (es la vista de admin) | — | — | sí | no lo deja: lo exige (i) |
| `chat_admin_ajustes` | navegador (admin) | sí | sí | no (f) | no | — | — | — | no (f) | sí, con lo de antes y lo de después |
| `chat_admin_real` | política de ajustes y funciones; también navegador | sí | sí | — | — | — | — | — | — | — |
| `chat_puente_del_184` (disparador) | alta en `chat_messages` | sí (g) | sí (g) | no (h) | no (h) | — | — | — | — | lo que no pasa, en `chat_puente_omitidos` |
| `chat_copiar_del_184` | la migración y `chat_admin_ajustes` | — | — | — | — | — | — | — | — | no trae lo omitido |
| `chat_a_quien_avisar` | solo el servidor (`service_role`) | — | — | cada avisado, activo y con el chat encendido | — | cada avisado, miembro | — | — | — | — |
| `chat_puede_usar`, `chat_exige_escritor`, `chat_exige_aviso`, `chat_exige_admin_real`, `chat_exige_vista_admin`, `chat_apunta`, `chat_adjuntar_interno` | solo otras funciones (sin permiso de ejecución para el navegador) | — | — | — | — | — | — | — | — | — |

Notas, cada una con su porqué:

- **(a) Borrar y salir no piden el aviso.** El aviso se pide para publicar o cambiar lo que otros ven. Quitar lo propio o irse no publica nada.
- **(b) En una conversación archivada no se borra nada**, ni lo propio, ni el admin. Un archivo es un registro que ya no se mueve. Si se pudiera borrar, cualquiera podría quitar sus mensajes después de los hechos sin que se note. Quien lo necesite pide a un admin que la desarchive, y eso queda en el registro.
- **(c) En un canal de anuncios, quien ya no puede publicar sí puede borrar lo suyo.** Borrar no publica nada, y el texto sigue en la vista de administrador mientras dure la retención. Editar sí está cerrado: editar es publicar un texto nuevo.
- **(d) Un canal archivado sí se puede editar y cambiar de miembros**, por un admin. Es la única forma de desarchivarlo, y decidir quién lee un archivo sigue siendo trabajo del admin. Todo queda en el registro.
- **(e) Leer y llevar la cuenta de lo leído no piden el aviso.** La pantalla lo enseña antes de nada, pero la barrera del aviso en la base es para escribir.
- **(f) Los ajustes no piden estar en el ensayo ni la vista de administrador.** Es lo que arranca el ensayo: un admin real, en su propia sesión, tiene que poder poner la lista cuando todavía está vacía. Cada cambio queda en el registro con lo de antes y lo de después, también encender y apagar la vista de administrador.
- **(g) El puente nunca rechaza el alta en el chat de hoy.** Si la sesión no pasa las puertas 1 y 2 (o el autor no es quien dice la sesión), el mensaje se guarda en la 184 como hoy y simplemente NO pasa al chat nuevo. La hora la pone la base.
- **(h) El puente no mira el ensayo ni el aviso.** Trae lo que dos personas se escriben por el chat de siempre para que, al encender, su conversación esté completa. No abre nada a nadie: leerlo en el chat nuevo sigue pidiendo las puertas 1 a 3.
- **(i) Leer exige haber dejado el rastro antes.** Si ese admin no pasó hoy por `chat_admin_abrir` para esa conversación, `chat_admin_mensajes` falla (55000). El rastro va en otra llamada para que un error provocado al leer no pueda deshacerlo.

### Lo que se revisó en cada función «hermana» (hallazgo 2 de la revisión automática)

| Caso | Qué pasa |
|---|---|
| Admin que no es miembro se añade a un canal privado | Rechazado, salvo con la vista de administrador encendida; entonces queda en el rastro y en el registro con `admin_no_miembro` |
| Admin que no es miembro hace público un privado, lo renombra o lo archiva | Igual: rechazado salvo vista de administrador; registrado con lo que había antes |
| Admin que no es miembro saca a alguien de un privado | Igual |
| Admin se une a un privado con `chat_unirse` | Rechazado: solo canales públicos sin archivar |
| Admin se añade a un directo o a un directo de grupo | No existe función que lo permita: `chat_miembros_de_canal` y `chat_editar_canal` solo aceptan canales. Probado |
| Añadir a alguien a un directo de grupo que ya existe | No existe: otra lista de personas es otra conversación |
| Admin se mete en la lista del ensayo | Permitido (es su trabajo) y registrado. Estar en la lista no abre ninguna conversación ajena |
| Admin enciende la vista de administrador, lee y la apaga | Cada encendido y apagado queda en el registro; cada lectura, en el rastro |
| Canal general | No se hace privado, no se archiva, nadie sale y a nadie se le saca |
| Carrera: unirse mientras el canal se hace privado | `chat_unirse` toma el canal con `for share` y `chat_editar_canal` con `for update`: uno espera al otro |

### Dónde está probado

`src/lib/chat/rls.test.ts` (matriz en un Postgres en memoria). Los casos de los tres hallazgos de la revisión automática están ahí por su nombre: el puente con sesión de «Cambiar usuario», con cuenta de baja y con hora falsa; el privado ajeno con la vista apagada y encendida; editar y borrar en archivado y en canal de anuncios.

> Cada celda que empieza por «sí» tiene su prueba: `rls.test.ts` lee esta tabla de este documento, quita esa condición y
> comprueba el rechazo. Si se cambia una celda, cambia la prueba.

---

## 4. Caminos de fuga, y cómo se cierra cada uno

| Camino | Cierre | Demostrado |
|---|---|---|
| Pedir un mensaje, un canal o sus miembros por id | `chat_legibles()` en todas las políticas | sí, por cada papel que no es admin |
| Un filtro que revienta y enseña el texto en el error | la política se evalúa antes que el filtro | sí |
| Ver hasta dónde leyó otro, o si silenció | esas columnas no se conceden: ni pedirlas, ni filtrar, ni ordenar | sí |
| Escribir directamente en una tabla | sin permiso y sin política | sí, en todas |
| Llamar a una función interna | sin permiso de ejecución; la lista de las permitidas es exacta | sí |
| Mencionar a alguien de fuera | solo se guardan y avisan menciones de miembros, también al editar | sí |
| Aviso o señal a quien no debe | los calcula la base: miembros activos con el chat encendido | sí |
| Editar para saltarse el aviso, el archivo o el canal de anuncios | editar tiene las mismas puertas que enviar | sí |
| Escuchar el tema en vivo de otra persona | política sobre `realtime.messages`: solo el propio; la señal lleva ids, nunca texto | la política, sí; con una sesión real, no (§7) |
| «Cambiar usuario» | la marca `amr` del token cierra todas las funciones y políticas de conversaciones | sí, en las dos formas de la marca, y también con un token que no la trae |
| El chat de siempre como puerta trasera | el puente no pasa lo escrito en «Cambiar usuario» ni por una cuenta de baja; la hora la pone la base | sí |
| Persona de baja, ex miembro, fuera del ensayo | se mira en cada llamada, no al entrar | sí |
| Un admin que abre un privado por su cuenta | rechazado sin la vista de administrador; con ella, queda en rastro y registro | sí |
| Saber quién silenció una conversación | enviar no lo dice; la lista de avisados solo la pide el servidor | sí |
| Leer lo ajeno sin dejar rastro | el rastro se deja en una llamada anterior, y sin él no se lee | sí |
| Tablas temporales con el mismo nombre | todas las funciones llevan `search_path` vacío | sí |

### Los siete agujeros que encontró la revisión, y cómo se cerró cada uno

Ninguno dejaba que alguien que no es admin leyera o escribiera mensajes ajenos. Los siete están cerrados en el SQL, y cada uno
conserva su prueba en `rls.test.ts` («ataques»).

| # | Qué pasaba | Cómo se cerró |
|---|---|---|
| 1 | Un admin podía leer un mensaje ajeno sin dejar rastro: pidiendo el texto convertido a número, el error lo enseñaba y deshacía la fila del rastro | El rastro se deja antes, con `chat_admin_abrir`; sin él, `chat_admin_mensajes` no contesta |
| 2 | Quien enviaba podía saber si la otra persona lo había silenciado: `chat_enviar` devolvía a quién avisar | Ya no lo devuelve. Lo calcula `chat_a_quien_avisar`, que solo ejecuta el servidor |
| 3 | Dentro de «Cambiar usuario» se veía si la persona aceptó el aviso y si era miembro de una conversación | La política del aviso, `chat_mi_acceso` y `chat_es_miembro` exigen sesión propia |
| 4 | Reutilizando en la 184 el id de un mensaje del chat nuevo se adelantaba lo leído de otra persona al repetir la copia | La copia solo mira mensajes que vinieron de la 184 |
| 5 | Las secuencias de `chat_mensajes` y `chat_registro` nacían con permisos para anónimo y para cualquier sesión | Revocados, y la migración falla si alguna queda usable |
| 6 | Un mensaje que el puente dejó fuera creaba un directo vacío al repetir la copia | La copia ignora lo omitido también al crear conversaciones y miembros |
| 7 | `chat_salir` contestaba distinto ante un directo ajeno que ante uno inexistente | Contesta lo mismo a quien no es miembro |

Además, un token que no dice cómo se abrió la sesión (sin `amr`, vacío, que no es una lista, o con una entrada que no dice su método) contaba como sesión propia.
Ahora cuenta como ajena: ante la duda, cerrado.

### Lo que esta migración deja como está, a propósito

- **El chat de siempre no cambia.** Dentro de «Cambiar usuario» se siguen pudiendo leer y escribir los directos de la 184,
  como hoy, hasta que se encienda el chat para todos (ver la decisión de abajo).

### Decidido: dentro de «Cambiar usuario» el chat queda cerrado del todo, también para leer

Lo decidió el dueño, y vale también para los directos del chat de siempre:

- **Hasta encender el chat para todos,** el chat de hoy sigue como hoy, también en esas sesiones.
- **Al encenderlo para todos,** la pantalla cierra la burbuja en esas sesiones. Eso solo no basta: la tabla vieja se seguiría
  pudiendo leer sin pasar por la pantalla.
- **La base lo cierra con políticas restrictivas sobre `chat_messages`,** que van junto con el interruptor general y no en la
  441: escribir (paso 2), leer y marcar leído (paso 2b) de `replica/propuesta-cerrar-la-184.sql`, en la carpeta de la misión.
  Está escrito como propuesta: todavía no es una migración ni está probado.

### Apunte: los tokens sin la marca `amr`

La base los trata como sesión ajena; el middleware del hub los trata como propia. No se cambia en esta parte, porque es el
comportamiento de hoy del hub. Supabase la pone siempre, así que no debería notarse; si alguien quedara fuera del chat sin
motivo, esto es lo primero que hay que mirar.

---

### Orden obligado antes de encender para todos

El interruptor general **no se enciende** hasta que el cierre del chat de siempre (escribir y leer `chat_messages` solo con
sesión propia) sea una **migración aplicada**. Hoy es solo una propuesta, fuera del repo, y no tiene pruebas. Esa migración
crea además la función marcadora `public.chat_cierre_del_chat_viejo()`.

- La pantalla de Ajustes pregunta por esa función (`admin.listoParaTodos()`): mientras no conteste `true`, el control de
  «encender para todos» queda deshabilitado y lo dice. Apagar siempre se puede. La lista del ensayo no depende de esto.
- Es una barrera de pantalla: `chat_admin_ajustes` de la 441 no lo comprueba. La migración del cierre debe volver a crear
  esa función (partiendo de la definición viva) para que rechace `activo: true` si las políticas restrictivas no existen.
- Mientras tanto, con el chat en ensayo, la burbuja de siempre sigue como hoy también dentro de «Cambiar usuario».

### La burbuja falla cerrada

La burbuja decide qué enseñar con `chat_mi_acceso()`. Enseña el chat de siempre solo si la base dice que la función no
existe (`PGRST202` o `42883`: la 441 no está aplicada) o si una respuesta correcta dice que el chat nuevo no le toca.
Cualquier otra cosa (sin red, 401, 403, 5xx, respuesta rara) es «no se sabe»: no se lee `chat_messages`, no se abre su
canal en vivo, el contador queda en 0 y se ofrece reintentar. Ese estado no se guarda.
Apunte: `42883` también saldría si `chat_mi_acceso` existiera y le faltara una función de las que llama; la autocomprobación
del final de la 441 no deja que la migración termine en ese estado.

### El aviso al teléfono no enseña el mensaje

`DETALLE_DEL_AVISO = "neutro"` (`src/lib/chat/reglas.ts`): en directos, grupos y canales privados el aviso dice «Mensaje nuevo
en iFloor Chat», sin autor, sin canal y sin texto; en un canal público, el nombre del canal y nada más. La dirección, la
etiqueta y los datos del aviso llevan solo ids. En ese modo el servidor ni siquiera lee el autor ni el texto. No se cambia a
«texto» hasta que el registro de teléfonos Android (`device_tokens`) esté arreglado y el dueño lo pida: hoy un teléfono que
cambió de manos puede seguir a nombre de la persona anterior.

## 5. Qué pasa si se aplica, y si no

- **Sin aplicar:** la pantalla pregunta por `chat_mi_acceso()`, no existe, y no enseña nada nuevo.
- **Aplicada, con los interruptores como nacen:** nadie ve ni escribe nada nuevo, ni un admin. El chat de hoy sigue igual; lo
  único que recibe es un disparador que copia cada mensaje nuevo y que nunca impide guardar. Una prueba compara políticas,
  permisos, funciones, tablas y publicación de antes y de después: de lo existente solo se añaden ese disparador y la
  política del tema privado.
- **Al aplicar:** toma candados breves sobre `profiles` y `chat_messages`. Conviene un rato tranquilo.
- **Volver a correrla:** no falla, no duplica y no cambia los ajustes.

## 6. Cómo se deshace

Primero, sin tocar la base: apagar `activo`, vaciar la lista del ensayo y apagar `vista_admin` deja todo como hoy.

Para quitarla del todo, el orden está al final del propio SQL: el disparador, la política del tema privado, las funciones
`chat_*` y las tablas nuevas (y su fila en `schema_migrations`). **Se pierden los mensajes escritos en el chat nuevo.** Los de
la 184 no: esa tabla no se toca.

## 7. Qué queda sin demostrar

- **El tema privado con una sesión real.** El servidor de tiempo real no ve una política creada en una transacción que se
  deshace: solo se puede probar después de aplicar, con todo apagado y antes de encender el ensayo.
- **Dos cosas a la vez.** La base en memoria tiene una sola conexión: que dos envíos salgan en orden, o que unirse espere a
  quien está haciendo privado el canal, se ha leído en el SQL pero no se ha probado.
- **Que `amr` llega y se conserva al refrescar el token.** Se mira en una sesión de verdad.
- **La base real.** Las pruebas usan un Supabase de mentira (`src/lib/chat/pruebas/stub-supabase.sql`). El ensayo es lo que lo
  confirma contra las tablas, políticas y disparadores de verdad.
