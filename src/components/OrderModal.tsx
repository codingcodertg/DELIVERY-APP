"use client";

import { MarcaContraGpsDeLaOrden } from "@/components/MarcaContraGps";
import { soloActivos } from "@/lib/baja";
import { choferesTemporales } from "@/lib/chofer-temporal";
import { useContextoDeAyuda } from "@/lib/ayuda-ubicacion-hook";
import { contextoDeOrden } from "@/lib/ayuda-contextos";
import { lugarDeLaDireccion, lugaresParaEntregarEn } from "@/lib/entregar-en-tienda";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useData } from "@/lib/data-provider";
import { claveDeIntento } from "@/lib/carga-parcial";
import { usePrefs } from "@/lib/prefs";
import { useConfirm } from "@/lib/confirm";
import { pideTexto } from "@/lib/pide-texto";
import { AvisoDeTiendaSinAcceso } from "@/components/AvisoDeTiendaSinAcceso";
import { ChoferYPallets } from "@/components/ChoferYPallets";
import { canCreate, canDeliver, canEditFields, DELIVERY_WINDOW_PRESETS, driverNames, ROLE_INFO, roleLabel, stageInfo, stageLabel, ordersLikeOfficeManager, etapaAnterior, puedeDeshacer, puedeEntregarYa } from "@/lib/constants";
import { avisosAlGuardarOrden } from "@/lib/avisos-al-guardar-orden";
import { duracionesDeLaOrden } from "@/lib/tiempos-de-servicio";
import { colLabel, deliveryColumns, fmtDate, fmtDateShort, fmtDateTime, fmtMilitary, fmtMoney, fmtWindows, nowMilitary, orderLabel, palletDuration, palletVariance, telClean, todayISO } from "@/lib/utils";
import { rcCall } from "@/lib/recruiting/utils";
import { recogidaParaElChofer } from "@/lib/recogida-y-ruta-del-dia";
import { suggestDeliveryFee } from "@/lib/pricing";
import { cuentaRequiereAprobacion, naceAprobada, type QuienCrea } from "@/lib/cuenta-aprobacion";
import { apruebaSusOrdenes } from "@/lib/auto-aprueban-las-mias";
import { motivosDeAprobacion, ocupadasPorVentana, reglasDeAprobacion, textoDelMotivo, tiendaSinCupo, type FilaDeCupo, type MotivoDeAprobacion } from "@/lib/aprobacion-por-hora-y-cupo";
import { porQueEsperaAprobacion } from "@/lib/por-que-espera-aprobacion";
import { aprobacionAlGuardar } from "@/lib/aprueba-la-oficina";
import { consultaDelCupo, franjasDelDia } from "@/lib/franjas-del-dia";
import { FranjasDelDia } from "@/components/FranjasDelDia";
import { esEnvioDeBorrador, etapaAlEnviar } from "@/lib/enviar-borrador";
import { DIAS_DE_BORRADOR, esMia } from "@/lib/ordenes-visibles";
import { ReprogramarOrden } from "@/components/ReprogramarOrden";
import { HablarDeEsto } from "@/components/chat/hablar/HablarDeEsto";
import { EditarCargas } from "@/components/EditarCargas";
import { CambioConRegreso, PastillaDeRegreso } from "@/components/CambioConRegreso";
import { EtiquetaDelPasoAnterior, PastillaDeRelevo, RelevoDeLaOrden } from "@/components/RelevoDeLaOrden";
import { opcionesDeTipo, pasaACliente, pasaPorLaTiendaQueVende, sinNumeroDeSO, subtipoDeIntertienda, SUFIJO_IT_CLIENTE, TEXTO_DEL_SUBTIPO, textoDeLosPasos, valorDelTipo } from "@/lib/intertienda-cliente";
import { esPasoDeRelevo } from "@/lib/relevo-etiqueta";
import { tipoQueSeLee } from "@/lib/gestor/tipo-en-el-gestor";
import { puedeReprogramar } from "@/lib/reprogramar-orden";
import { PedirAsignacion } from "@/components/PedirAsignacion";
import { esRolQuePide, puedeDecidirSolicitudes } from "@/lib/solicitud-de-asignacion";
import { facturaNuevaAlEditar, notaAlJuntar, ofreceJuntar, parcheAlJuntar, puedeJuntarEn } from "@/lib/juntar-intertienda";
import { useJuntarExistente } from "@/components/PreguntaJuntarExistente";
import { agendaEnDiaPasado, AVISO_FECHA_PASADA, minFechaDeEntrega } from "@/lib/fecha-de-entrega";
import { AVISO_ES_SO, pareceSalesOrder, problemaDeNumeroDeFactura } from "@/lib/factura-no-es-so";
import { pideConfirmarMismoDia, preguntaMismoDia, fechaPorDefectoManana } from "@/lib/same-day";
import { maxFechaDeEntrega, problemaAlAgendar, textoDelProblema } from "@/lib/dia-de-entrega";
import { AvisoDeFecha } from "@/components/AvisoDeFecha";
import { alcanceDeEdicion, parcheSoloFecha, type AlcanceDeEdicion } from "@/lib/edicion-de-ventas";
import { avisoDeFacturaEnOtraOrden, escrituraDeAgregarMaterial, facturasDeLaOrden, MAX_LARGO_FACTURA, notaDeAgregarMaterial, problemaDeFactura } from "@/lib/agregar-material";
import { avisosDeAgregarMaterial } from "@/lib/agregar-material-avisos";
import { usePlanPublicadoDelGestor } from "@/lib/route-plan/usePlanPublicado";
import { FeeBreakdownDetails } from "@/components/FeeBreakdown";
import { BotonesDeTarifa } from "@/components/BotonesDeTarifa";
import { AvisoNoLocal, PastillaDeZona } from "@/components/ZonaDeLaEntrega";
import { zonaDecidida } from "@/lib/zona-decidida";
import { bloqueoPorTarifaMinima, ofreceDescuento, sinCostoDeEntrega, textoTarifaMinima } from "@/lib/tarifa-minima";
import { llegaSinTarifa, pideConfirmarTarifa, type EscrituraAlComenzar } from "@/lib/confirmar-tarifa";
import { ConfirmarTarifaAlComenzar } from "@/components/ConfirmarTarifaAlComenzar";
import { ConfirmarPallets } from "@/components/ConfirmarPallets";
import { escrituraAlAnular, notaDelSalto } from "@/lib/etapas-en-la-fila";
import { escribeComenzar, escribeListo, type EscrituraAlMarcarListo } from "@/lib/pasos-de-bodega";
import { imprimeDocumento, printDeliverySlip } from "@/lib/slip";
import { VistaPreviaDePolitica } from "@/components/VistaPreviaDePolitica";
import { fechaDeHoy, htmlDePoliticaDeEntrega, type IdiomaDePolitica } from "@/lib/politica-entrega";
import { documentoPrincipal, filaFacturaOEstimacion } from "@/lib/order-document";
import { ofrecePasarACliente, pideVendedor, tipoDeCliente, vendedoresDeLaTienda, vendedoresParaLaOrden } from "@/lib/sales-reps";
import { faltaParaAnular, motivoDeAnulacion, motivosDeAnulacion, pideTextoLibre } from "@/lib/cancel-reasons";
import { tiendasDelGrupo } from "@/lib/store-group";
import { origenesPermitidos as origenesDelVendedor, origenFijo as origenFijoDelVendedor } from "@/lib/origen-libre";
import { ordenDeMisTiendas, puedeBorrar } from "@/lib/deshacer-y-borrar";
import { saleElCuadroDeFranjas, seOfreceLaVentana, ventanaDelOtroTipoDeDia, ventanaDeTodoElDia, ventanasOfrecidas } from "@/lib/delivery-windows";
import { decisionAlConfirmar, hayQueAvisar, siguienteIndice, sugerenciasPara } from "@/lib/account-combobox";
import { useCierraAlSalir } from "@/lib/menu-desplegable";
import { AddressInput } from "@/components/AddressInput";
import { EtiquetaDeSO, FormularioNuevoBorrador, OrdenesDeVentaDeLaFactura } from "@/components/FormularioNuevoBorrador";
import { opcionesDeLaFichaPara, ordenesDeVentaDe, tipoDeLaFichaDeSiempre, tipoNuevoAlAbrir, TIPOS_NUEVOS, tiposNuevosPara, veElBorrador, type TipoNuevo } from "@/lib/formulario-nuevo-borrador";
import { AvisoSoloCiudad } from "@/components/AvisoSoloCiudad";
import { AVISO_SOLO_CIUDAD, ordenSoloCiudad } from "@/lib/solo-ciudad";
import { LocationCombo } from "@/components/LocationCombo";
import { createPortal } from "react-dom";
import { PhotoUpload } from "@/components/PhotoUpload";
import { AdjuntosDeLaOrden } from "@/components/AdjuntosDeLaOrden";
import { PhotoLightbox } from "@/components/PhotoLightbox";
import { SignaturePad } from "@/components/SignaturePad";
import { MapView, type StoreMarker } from "@/components/MapView";
import { mapaDeLaOrden } from "@/lib/orden-en-el-mapa";
import { LeaveAtStore } from "@/components/LeaveAtStore";
import { RestaurarOrden } from "@/components/RestaurarOrden";
import { MenuDeAcciones, type OpcionDelMenu } from "@/components/MenuDeAcciones";
import { RegistroDeAcciones, useAccionesRegistradas } from "@/components/AccionEnElMenu";
import { accionesDeLaFicha, type IdDeAccion, type Texto } from "@/lib/acciones-de-la-ficha";
import { ReportarFalta } from "@/components/ReportarFalta";
import { IniciarDevolucion, ofertaDeDevolucion } from "@/components/IniciarDevolucion";
import { EnlaceDeDevolucion } from "@/components/EnlaceDeDevolucion";
import { PastillaDeDevolucion } from "@/components/PastillaDeDevolucion";
import { esDevolucion } from "@/lib/devolucion-etiqueta";
import { puedeReportarFalta, responsableDeLaOrden } from "@/lib/faltas-de-ventas";
import { KIND_DIRECCION_MALA } from "@/lib/acciones-parada";
import { LOCAL_LATLNG as LOCAL_ZONE_LATLNG } from "@/lib/zonas-de-entrega";
import { esRespuestaVigente, millasImposibles, MAX_MILLAS_PLAUSIBLES } from "@/lib/distancia-plausible";
import { buscarDireccionAlAbrir, fuenteAlAplicar, pinDraftParaGuardar, vistaDelSelector, type PinSource } from "@/lib/pin-draft";
import { avisoDireccionIncompleta, avisoFueraDeLaRegion, direccionCompleta, direccionesARevisar, puntoDentroDeLaRegion } from "@/lib/direccion-completa";
import { parcheDeUbicacion, resultadoDeRespuesta } from "@/lib/geocode-on-save";
import { tiendasParaElMapa } from "@/lib/store-pins";
import { useStoreMarkers } from "@/lib/useStoreMarkers";
import { suggestDriver, windowConflicts } from "@/lib/dispatch";
import { checkSchedule } from "@/lib/scheduling";
import { faltaTiendaORecogida, faltaTiendaQueVende, isStoreToStore, orderTypeRule, missingFields, missingKeys, sinElPODeOficina, submitBlockers, textoDeBloqueo, type MissingField } from "@/lib/required";
import { AVISO_CUENTA_OBLIGATORIA, faltaLaCuenta } from "@/lib/cuenta-obligatoria";
import { eligeDestino, eligeOrigen, mismaDireccion, opcionesDeDestino, opcionesDeOrigen, origenEsDestino, tiendaDestinoMostrada, eligeRecogida, opcionesDeRecogida } from "@/lib/order-endpoints";
import { conTiendaDeLaRecogida, esTransferenciaSinVenta } from "@/lib/transferencia-sin-venta";
import { admiteRecogidaTecleada, opcionesDeRecogidaLibre, parcheDePuntoDeRecogida, recogidaLibre } from "@/lib/recogida-libre";
import { aplicaTipo, borradorDeReentrega, borradorInicial, type ContextoDelUsuario } from "@/lib/order-sites";
import { pasoFormulario } from "@/lib/order-form-step";
import { borradorDuplicado } from "@/lib/order-duplicate";
import { PALLETS_DE_UN_VIAJE, palletsAConfirmar } from "@/lib/muchos-pallets";
import { captureLocationSplit, geoAvailable, mapLink, type GeoStamp } from "@/lib/geo";
import { claimDelChofer, escrituraRecogida, extraRecogida, podSinCumplir, pruebaPendiente } from "@/lib/one-tap-stop";
import type { AccountRecord, Delivery, NamedLocation, NoteRole, Profile, RoleNote, Settings, Stage } from "@/lib/types";
import { CUENTA_DE_MOSTRADOR, CUENTA_DE_MOSTRADOR_EN, esCuentaDeMostrador, parcheDeTipoDeCliente, tipoDeClientePorDefecto } from "@/lib/customer-type";
import { conPrioridadSiCabe } from "@/lib/prioridad";
import { conAvisosSiCabe } from "@/lib/avisos-cliente";
import { alternaRequisito, catalogoDeRequisitos, conRequisitosSiCabe, laBaseTieneRequisitosEnOrdenes, requisitosDeLaOrden } from "@/lib/requisitos";
import { contactoAlElegirCuenta, laCuentaRecuerda } from "@/lib/cuenta-elegida";
import { clienteDeLaCuenta, contactoDeLaCuenta, opcionesDeCuenta, type ClienteParaOrden, type OrigenDeCuenta } from "@/lib/clientes-para-ordenes";
import { ordenConEsaFactura } from "@/lib/misma-factura";
import { createClient } from "@/lib/supabase/client";
import { facturaEnOtraOrden, type OrdenConEsaFactura } from "@/lib/factura-en-otra-orden";
import { telHref, type PersonaDirectorio } from "@/lib/phone-book";
import { almacenDeLaTienda, codigoDeTienda } from "@/lib/almacen-de-tienda";
import { idsRecibidasPorAlmacen, KIND_RECIBIDA, pastillaDeEtapa, puedeRecibir, recibirOrden, type Pastilla } from "@/lib/recibir";
import { useMarcadoPor } from "@/lib/useMarcadoPor";
import { TextoDeEtapa, tituloDeEtapa } from "@/components/TextoDeEtapa";
import { puedeVerFotos } from "@/lib/fotos-en-la-etapa";
import { etiquetaDeEventoDeParada, llegadasDeParadas, marcasDeParadas, NO_ESTA_LISTA } from "@/lib/acciones-parada";
import { PastillaDeMarca } from "@/components/PastillaDeMarca";
import {
  avisosDeRecogidaSinListo, deshacerRecogida, entregaConCamara, escrituraDeshacerRecogida, notaDeRecogidaSinListo,
  notaSinListoOpcional, puedeRecogerSinListo, puedeEntregarSinRecoger, ETAPAS_QUE_SE_RECOGEN_SIN_LISTO,
  NOTA_SIN_LISTO_POR_OMISION, type DeshacerRecogida,
} from "@/lib/recogida-del-chofer";
import { autoresDeFotos, fotosAlEntregar } from "@/lib/fotos-de-entrega";
import { fotosParaContar, leerFotosDeLaOrden, useFotosDeLaOrden, useUrlsDeFotos, type LectorDeFotos } from "@/lib/fotos-de-la-orden";
import { subirFotosDeEntrega, type AlmacenDeFotos } from "@/lib/fotos-en-storage";
import { adminPasaSinDatos } from "@/lib/admin-sin-bloqueos";
import { comoMarcaLaRecogida, hayRecogidaDelCliente, recogeElCliente } from "@/lib/recogida-del-cliente";
import { notaSinFoto, pideFotoDeLaEntrega, textoDeLaJustificacion, tieneFotoDeLaEntrega, type Justificacion } from "@/lib/foto-o-justificacion";
import { JustificacionSinFoto } from "@/components/JustificacionSinFoto";
import { EntregadaSinFoto } from "@/components/EntregadaSinFoto";
import { MOLDE_DEL_TELEFONO, telefonoAlEscribir, telefonoParaVer } from "@/lib/telefono-de-la-orden";
import { CupoDeDias, revisaCupoAlGuardar, revisaDiaLleno, useChoferes } from "@/components/CupoDeDias";
import { condadoDeOrden } from "@/lib/condado";
import { CorregirPallets } from "@/components/CorregirPallets";
import { puedeCorregirPallets } from "@/lib/corregir-pallets";
import { NOTE_ROLE_META } from "@/lib/notas-de-la-orden";

/** El aviso de capacidad de programación (checkSchedule). Oculto por ahora a petición del dueño. */
const MOSTRAR_CONFLICTO_DE_PROGRAMACION = false;
/** El demo (`NEXT_PUBLIC_LOCAL_MODE`): sin servidor, lo que la ficha pide a una ruta se cuenta en el navegador. */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

type Draft = Partial<Delivery>;

// A new order starts with NO order type. It decides which paperwork is
// required (Intra-Tienda / Pickup / Transfer differ), so it has to be a
// deliberate choice — defaulting it to "Delivery" silently picked for the rep
// and meant the required-field highlight could never fire.
const EMPTY: Draft = {
  stage: "draft",
  input_date: todayISO(),
  // Most orders run all day; reps narrow the window only when the customer asks.
  delivery_windows: "0830-1730",
};

// Standard cancellation reasons (#10) — a fixed pick-list keeps the data clean
// for the end-of-week review, mirroring how rejections capture a reason.
/** Create / edit / view a delivery order with role-gated fields + workflow actions. */
export function OrderModal({
  me,
  existing: abiertaPorLaLista,
  startEditing,
  onClose,
  abrirEn,
  enlaceAparte,
}: {
  me: Profile;
  existing: Delivery | null;
  startEditing: boolean;
  onClose: () => void;
  /**
   * Abrir ya en un paso (D-527), desde «Mi ruta»: `recoger` —la recogida del chofer: «🚚 Recoger» a la vista, o la nota de
   * «Recoger de todos modos» ya abierta si el almacén no la marcó lista— o `entregar` —la prueba de entrega abierta—.
   */
  abrirEn?: "recoger" | "entregar";
  /**
   * D-879: una línea pequeña y secundaria al pie de la ficha, solo cuando se abre FUERA de Entregas (el historial de
   * Clientes la usa para «Abrir en Entregas»). Sin ella la ficha es exactamente la de siempre (D-855).
   */
  enlaceAparte?: React.ReactNode;
  // Nota D-637: `fotosDeEntrega` y `fotoEnCamino` (las fotos de la cámara que «Mi ruta» abría al pulsar «Entregado»)
  // se quitaron con esa cámara: las fotos de la entrega se toman ya dentro de la prueba de entrega.
}) {
  const { settings, users, deliveries, addDelivery, updateDelivery, deleteDelivery, setStage, cargaParcial, eventsFor, addNote, agregarMaterial, reprogramarOrden, reentregaComoCarga, saveSettings, notify, realRole, pushNotifs, teaching } =
    useData();
  const { lang, t } = usePrefs();
  const confirmAction = useConfirm();
  // Cupo del día (calendario de choferes, 362): un día lleno o cerrado no se agenda; se ofrece el siguiente con lugar.
  const choferesDelCupo = useChoferes();
  /** La nota «⚠ Día lleno» a dejar en el historial tras guardar, si el vendedor siguió con un día lleno. */
  const notaDiaLlenoPendiente = useRef<string | null>(null);
  const dejaNotaDiaLleno = (id: string | null | undefined) => {
    const nota = notaDiaLlenoPendiente.current;
    notaDiaLlenoPendiente.current = null;
    if (nota && id) void addNote(id, nota);
  };
  const cupoNoDeja = async (fecha: string | null | undefined): Promise<boolean> => {
    const r = await revisaCupoAlGuardar({ fecha, actual: existing?.delivery_date, excluir: existing?.id, rol: me?.role, es: lang === "es", deliveries, choferes: choferesDelCupo,
      // 375: el cupo del condado de la tienda elegida en la ficha (recogida; si no, la que vendió).
      filtro: { condado: condadoDeOrden(d, settings.stores), tiendas: settings.stores } });
    if (!r) {
      // Día lleno en HORAS de ruta (dia-lleno-en-horas.ts): avisa y sugiere, no bloquea. Si sigue, la orden queda marcada.
      notaDiaLlenoPendiente.current = null;
      // Solo al poner o cambiar la fecha: editar otra cosa de una orden ya agendada no vuelve a avisar.
      if (!isNew && (fecha ?? "").slice(0, 10) === (existing?.delivery_date ?? "").slice(0, 10)) return false;
      const lleno = await revisaDiaLleno({ fecha, excluir: existing?.id, rol: me?.role, es: lang === "es", orden: d, deliveries });
      if (!lleno) return false;
      if (lleno.sugerencia && await confirmAction(lleno.texto, { confirmLabel: t(`Switch to ${lleno.sugerencia}`, `Cambiar al ${lleno.sugerencia}`), cancelLabel: t("Save anyway", "Guardar igual") })) {
        set("delivery_date", lleno.sugerencia);
        return true;
      }
      notaDiaLlenoPendiente.current = lleno.nota;
      return false;
    }
    if (r.siguiente && await confirmAction(r.aviso, { confirmLabel: t(`Use ${r.siguiente}`, `Usar el ${r.siguiente}`), cancelLabel: t("Cancel", "Cancelar") })) set("delivery_date", r.siguiente);
    else if (!r.siguiente) notify(r.aviso);
    return true;
  };
  // Al duplicar, la ficha se queda abierta ENSEÑANDO LA COPIA (D-286). Antes se cerraba y dejaba un
  // aviso con el número: se pulsaba, desaparecía todo y parecía que no había pasado nada. La lista de
  // fuera sigue con la orden de origen; al cerrar, se vuelve a ella.
  const [copia, setCopia] = useState<Delivery | null>(null);
  /**
   * La ficha lee la orden VIVA de la lista, no la foto que le pasó quien la abrió (D-364).
   *
   * Las ocho pantallas que montan esta ficha guardan en su estado el objeto de la fila pulsada. Mientras la ficha está
   * abierta, una acción que cambia la orden —«Marcar entregada ya» o «Deshacer etapa» (D-361)— actualiza la lista, pero esa
   * foto se queda como estaba: se veía el aviso «Etapa deshecha» y, debajo, la etapa vieja y los botones de la etapa vieja.
   * Visto en un navegador el 2026-09-23. Se prestaba a pulsar dos veces sobre una orden que ya había cambiado.
   *
   * No se veía antes porque las acciones de etapa de siempre CIERRAN la ficha; estas dos la dejan abierta a propósito.
   * Se arregla aquí, en la raíz, y no cerrando la ficha: cerrar pierde el sitio donde estabas. Si la orden desaparece de la
   * lista (se borró, o la ventana de fechas la dejó fuera), se sigue enseñando la foto en vez de vaciar la pantalla.
   */
  const abierta = copia ?? abiertaPorLaLista;
  const existing = abierta ? deliveries.find((x) => x.id === abierta.id) ?? abierta : null;
  /**
   * Lote 2: la versión con la que se abrió la orden (su `updated_at`). El guardado manual solo pasa si la orden sigue
   * con esa versión; si otra persona la cambió, no se pisa y se avisa. Se fija al verla por primera vez (o al cambiar de
   * orden) y se pone al día con lo que guarda esta ventana (`alGuardarVersion`). Lo que cambian otros botones de la
   * ventana (salida, llegada) no la pone al día: esa es la razón de no mezclar versiones.
   */
  const versionAbierta = useRef<{ id: string; updated_at: string | null } | null>(null);
  if (existing && versionAbierta.current?.id !== existing.id) {
    versionAbierta.current = { id: existing.id, updated_at: existing.updated_at ?? null };
  }
  const alGuardarVersion = (updated_at: string | null) => {
    if (versionAbierta.current) versionAbierta.current.updated_at = updated_at;
  };
  /**
   * Las fotos de la orden, leídas aparte (D-562, 177): la fila de la lista ya no trae `photos` ni `photo_meta`. Nada
   * de esta ficha lee las fotos de la fila: cuenta con `fotosParaContar` y escribe solo con `fotosOrden.listas`, porque
   * guardar «las de la orden + la nueva» sin las de la orden cargadas borraría las que ya había.
   */
  const fotosOrden = useFotosDeLaOrden(existing);
  // «Acciones ▾» de la cabecera (D-NEXT): lo que apuntan las piezas de arriba, y el hueco donde se pinta el menú.
  const deArriba = useAccionesRegistradas();
  const [ranuraDeAcciones, setRanuraDeAcciones] = useState<HTMLElement | null>(null);
  const fotosQueCuentan = fotosParaContar(fotosOrden, existing);
  // Las fotos viven en el cubo `delivery-photos` y la fila guarda rutas (178, D-565): se firman SOLO las de esta orden.
  const urlsDeLasFotos = useUrlsDeFotos(fotosOrden.photos);
  // Subir una foto nueva al cubo antes de guardarla. En modo enseñanza no se sube nada: el `data:` se queda en la capa local.
  const subirFotos = useCallback(
    (fotos: string[]) => (existing && !teaching
      ? subirFotosDeEntrega(createClient().storage as unknown as AlmacenDeFotos, existing.id, fotos, Date.now())
      : Promise.resolve({ ok: true as const, rutas: fotos })),
    [existing, teaching],
  );
  const isNew = !existing;
  // Formulario nuevo de Roberto: el alta de órdenes de cliente para TODOS (dueño, 2026-12-16). Solo el admin real conserva la
  // casilla para abrir la ficha vieja (`veElBorrador`).
  const borradorNuevo = veElBorrador(realRole, typeof window !== "undefined" ? window.location.search : "");
  const [nuevoFormulario, setNuevoFormulario] = useState(borradorNuevo.encendido);
  // D-1269: el tipo de Roberto elegido en la primera pantalla «Nueva orden» (que se queda, con su desplegable).
  const [tipoNuevo, setTipoNuevo] = useState<TipoNuevo | "">(() => tipoNuevoAlAbrir(me.role));
  // «Sales Order for Customer Pickup» solo se ofrece si la base ya tiene la 474. Lo dice la lista; si no trae ninguna orden, se
  // pregunta una vez.
  const [recogidaEnLaBase, setRecogidaEnLaBase] = useState(false);
  const recogidaSegunLaLista = hayRecogidaDelCliente(deliveries);
  const hayRecogida = recogidaSegunLaLista ?? recogidaEnLaBase;
  const preguntaPorLaRecogida = !existing && recogidaSegunLaLista === null;
  useEffect(() => {
    if (!preguntaPorLaRecogida) return;
    let vivo = true;
    void createClient().from("deliveries").select("customer_pickup").limit(1).then(({ error }) => { if (vivo && !error) setRecogidaEnLaBase(true); });
    return () => { vivo = false; };
  }, [preguntaPorLaRecogida]);
  // La «Política de entrega» sale en el idioma del cliente si se sabe; si no, en el de la app (Roberto, 2026-12-03). El
  // idioma se cambia dentro de la vista previa (`VistaPreviaDePolitica`), no en la cabecera.
  const [vistaPolitica, setVistaPolitica] = useState(false);
  const imprimePolitica = (idioma: IdiomaDePolitica, o: Partial<Delivery>) =>
    imprimeDocumento(htmlDePoliticaDeEntrega(idioma, {
      fecha: fechaDeHoy(),
      factura: o.invoice_num,
      nombre: o.contact || o.account,
      telefono: o.delivery_phone,
    }));
  const stage: Stage = existing?.stage ?? "draft";
  // Pending Material (392): sin fecha, chofer ni ruta hasta que llegue el material (la base lo repite).
  const sinMaterial = stage === "pending_material";
  // Qué puede tocar esta persona en esta orden (D-480): el formulario entero, solo la fecha de entrega (ventas, en
  // una orden suya fuera del borrador) o nada. Una sola respuesta para el botón «Editar», los campos y lo que se guarda.
  const alcance: AlcanceDeEdicion = alcanceDeEdicion({ rol: me.role, miId: me.id, orden: existing });
  const editable = isNew || (startEditing && alcance !== "nada");
  const [editing, setEditing] = useState(editable);
  // Una solicitud de ayuda mandada con esta ficha abierta dice de qué orden es (D-901), la abra la pantalla que la abra.
  useContextoDeAyuda("ficha-de-orden", [contextoDeOrden(existing, editing && !isNew)], { encima: true });
  // A rep assigned to a store starts new orders there (still changeable).
  const [d, setD] = useState<Draft>(existing ?? { ...EMPTY, ...(me.store ? { store: me.store } : {}) });

  // Delivery-window default follows the weekday: Saturdays run the shorter
  // all-day window (8:30–3:30), every other day runs the full weekday all-day
  // window (8:30–5:30). Switching the date between a Saturday and a weekday
  // flips the default BOTH ways — but only when the field is empty or on the
  // other day's default, so a manually-chosen custom window is never fought.
  useEffect(() => {
    if (!editing || !d.delivery_date) return;
    // El día lo decide `esSabado` (D-296), que lee las partes de la fecha en vez de convertirla a un
    // instante: `new Date(iso).getDay()` devuelve el día ANTERIOR en los husos negativos, que son los
    // nuestros, y acierta en UTC — o sea que el fallo no se vería en CI.
    const want = ventanaDeTodoElDia(d.delivery_date);
    const other = ventanaDelOtroTipoDeDia(d.delivery_date);
    if (!d.delivery_windows || d.delivery_windows === other) {
      setD((p) => (p.delivery_windows === want ? p : { ...p, delivery_windows: want }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.delivery_date, editing]);
  const [busy, setBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [showReject, setShowReject] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  /** El texto libre que acompaña al motivo; obligatorio cuando el motivo lo pide (122). */
  const [cancelNote, setCancelNote] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [redeliverReason, setRedeliverReason] = useState("");
  // Entregar ya / deshacer un paso, de office y gerente (D-361, migración 139). El motivo es
  // obligatorio y viaja en la nota del evento: es lo único que va a explicar mañana por qué esta
  // orden se cerró sin firma, o por qué volvió atrás.
  const [showEntregarYa, setShowEntregarYa] = useState(false);
  const [showDeshacer, setShowDeshacer] = useState(false);
  const [motivoDeSalto, setMotivoDeSalto] = useState("");
  // D-1213: el admin, al «Marcar entregada ya», puede decir QUÉ DÍA (uno anterior) y QUÉ CHOFER la entregó.
  const [diaDeEntrega, setDiaDeEntrega] = useState("");
  // Los choferes sin cuenta (Gestor de rutas) se eligen aquí como los demás (D-NEXT).
  const temporales = useMemo(() => choferesTemporales(settings.route_buckets, users), [settings.route_buckets, users]);
  const [choferDeEntrega, setChoferDeEntrega] = useState("");
  const [redeliverCharge, setRedeliverCharge] = useState("");
  /** Cuántos pallets faltan por entregar (D-618): la carga nueva se crea con ese tamaño. */
  const [redeliverPallets, setRedeliverPallets] = useState("");
  const [showRedeliver, setShowRedeliver] = useState(false);
  const [routing, setRouting] = useState(false);
  const [routeErr, setRouteErr] = useState("");
  // D-527: desde «✅ Entregado» de «Mi ruta» la ficha nace con la prueba de entrega abierta.
  // Con «Entregado» sin recoger antes (la orden del chofer en aprobada, preparando o lista) la prueba también nace abierta.
  const [showPod, setShowPod] = useState(abrirEn === "entregar" && !!existing && (existing.stage === "picked_up" || puedeEntregarSinRecoger(me, existing)));
  // «Recoger de todos modos» (D-527, 168): la nota del chofer, y si su paso está abierto. Desde «🚚 Recogido» de «Mi ruta»
  // en una orden que el almacén no marcó lista, la ficha nace con la nota abierta: es a lo que venía.
  const [showSinListo, setShowSinListo] = useState(abrirEn === "recoger" && !!existing && puedeRecogerSinListo(me, existing));
  const [notaSinListo, setNotaSinListo] = useState("");
  // Las fotos que se toman AL ENTREGAR (D-527): se guardan en la MISMA escritura que la entrega, no antes. El guard (157)
  // no le deja al chofer tocar las fotos de una orden en `picked_up` sin cambiar de etapa; al pasar a `delivered`, sí.
  const [fotosDeLaEntrega, setFotosDeLaEntrega] = useState<string[]>([]);
  // D-637: mientras la prueba de entrega lee o comprime fotos (cámara, galería o ráfaga), «Confirmar entregado» espera:
  // entregar en ese momento las dejaría fuera. Antes lo vigilaba `camara.procesando`, la cámara de D-527.
  const [fotosProcesando, setFotosProcesando] = useState(false);
  // D-NEXT: «No puedo tomar la foto» en una orden de cliente (`null`: cerrado), y si la última subida falló. Cambiar las fotos
  // quita las dos cosas: con foto ya no hace falta justificar.
  const [justificacion, setJustificacion] = useState<Justificacion | null>(null);
  const [falloAlSubir, setFalloAlSubir] = useState(false);
  useEffect(() => { setJustificacion(null); setFalloAlSubir(false); }, [fotosDeLaEntrega]);
  // Pallet confirmations: warehouse confirms the count on "Mark ready";
  // the driver confirms what actually fit on the truck at pickup (a short
  // load splits the order into #Na / #Nb).
  // Nota D-551: el número tecleado vive ahora en `ConfirmarPallets`, que abre también la fila de Almacén.
  const [showReadyConfirm, setShowReadyConfirm] = useState(false);
  // «Agregar material» (D-339): la factura nueva y los pallets nuevos, del vendedor dueño de la
  // orden. Los pallets se precargan con los de ahora, porque lo que se teclea es el TOTAL nuevo y
  // no lo que se suma: «tengo 6 en total» es como lo dice quien lo mira.
  const [showAddMaterial, setShowAddMaterial] = useState(false);
  // «📦 Editar pallets» (D-NEXT): almacén corrige los pallets reales de una orden ya lista, desde su fila de la ficha.
  const [showCorregirPallets, setShowCorregirPallets] = useState(false);
  // Faltas de ventas (kpi-ventas): el diálogo «⚠ Reportar».
  const [showFalta, setShowFalta] = useState(false);
  const [showDevolucion, setShowDevolucion] = useState(false);
  const [showRestaurar, setShowRestaurar] = useState(false);
  const [matFactura, setMatFactura] = useState("");
  // El aviso de factura repetida al agregar material pregunta también a la base: la lista cargada puede no traerlas todas.
  const [matEnOtra, setMatEnOtra] = useState<OrdenConEsaFactura | null>(null);
  useEffect(() => {
    setMatEnOtra(null);
    if (!matFactura.trim()) return;
    let vivo = true;
    const espera = setTimeout(() => {
      void facturaEnOtraOrden((fn, args) => createClient().rpc(fn, args), me, matFactura, existing?.id).then((r) => { if (vivo) setMatEnOtra(r); });
    }, 400);
    return () => { vivo = false; clearTimeout(espera); };
  }, [matFactura, me, existing?.id]);
  const [matPallets, setMatPallets] = useState("");
  // El plan PUBLICADO del día de la orden, solo con el diálogo abierto (D-342). Es la lectura que ya hace el
  // Gestor; a quien la RLS de la 133 no le deja leer planes le llega `null`, que es «sin aviso».
  const rutasPublicadas = usePlanPublicadoDelGestor(showAddMaterial ? existing?.delivery_date ?? null : null, 0);
  // Aquí vivía la tarifa que el almacén confirmaba al agarrar la orden (D-143, D-146). Fuera
  // desde D-340, por petición del dueño: «quítale el bloqueo a warehouse con lo de la tarifa».
  // Almacén ya no confirma ni corrige la tarifa; «Comenzar preparación» mueve la etapa y ya.
  //
  // Nota D-450 (2026-09-29): vuelve la confirmación, SIN el bloqueo. El dueño: «they just need to confirm
  // the amount». `tarifaAlComenzar` es el número del campo del diálogo; `null` es el campo vacío.
  // Nota D-551 (2026-10-14): el diálogo salió a `ConfirmarTarifaAlComenzar` (lo abre también la columna «Siguiente
  // paso» de Almacén) y `tarifaAlComenzar` vive ahora dentro de él. Aquí solo queda si está abierto.
  const [showStartConfirm, setShowStartConfirm] = useState(false);
  // Order view opens on a compact preview; the full detail table is behind a toggle.
  const [showAllDetails, setShowAllDetails] = useState(false);
  // New order: start on a small initial step (Order Type + Delivery Address to
  // price the fee) before the whole form. Store-to-store types skip it.
  const [showFullForm, setShowFullForm] = useState(!isNew);
  const [showPickupConfirm, setShowPickupConfirm] = useState(false);
  const [pickupPallets, setPickupPallets] = useState("");
  const [podName, setPodName] = useState("");
  const [podSig, setPodSig] = useState<string | null>(null);
  // Driver override: delivered somewhere other than the ordered address.
  const [deliveredElsewhere, setDeliveredElsewhere] = useState(false);
  const lugaresEntrega = useMemo(() => lugaresParaEntregarEn(settings), [settings]);
  const [deliveredAddress, setDeliveredAddress] = useState("");
  const [noteText, setNoteText] = useState("");
  const [notingBusy, setNotingBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  // A signature shown 90px tall isn't a signature anyone can check.
  const [viewSig, setViewSig] = useState(false);
  const [showPinPicker, setShowPinPicker] = useState(false);
  const [pinDraft, setPinDraft] = useState<[number, number] | null>(null);
  // De dónde vino el borrador, porque no todos los pines son «marcados a mano» (D-221). Un pin
  // que puso el geocodificador al buscar la dirección NO puede guardarse como "manual": eso
  // enciende el aviso del chofer («se marcó un pin exacto para este sitio, Navegar usa el pin»)
  // sobre un punto que salió justamente de la dirección.
  const [pinDraftSource, setPinDraftSource] = useState<PinSource | null>(null);
  // After a successful delivery we keep the modal open on a success screen so the
  // driver can print the slip; holds the fully-updated (delivered) order.
  const [justDelivered, setJustDelivered] = useState<Delivery | null>(null);
  // Held in a ref so the auto-close timer below isn't restarted every time the
  // parent hands down a fresh onClose.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /**
   * Fill in coordinates that arrived after the milestone was already saved.
   *
   * The stage change is what the driver is waiting on, so it never waits for
   * GPS; when the fix shows up a moment later this quietly patches it onto the
   * order. Silent by design — the driver has moved on and there's nothing for
   * them to do about it either way.
   */
  const attachLateFix = async (
    id: string,
    pending: Promise<GeoStamp | null>,
    kind: "pickup" | "pod",
  ) => {
    const gps = await pending;
    if (!gps) return;
    // Quiet on purpose. This lands seconds after the driver already moved on;
    // an error toast here reads as "your delivery failed" when the delivery is
    // long since saved. It said exactly that until v1.3.6.
    await updateDelivery(id, kind === "pickup"
      ? { pickup_lat: gps.lat, pickup_lng: gps.lng, pickup_gps_at: gps.at }
      : { pod_lat: gps.lat, pod_lng: gps.lng, pod_accuracy: gps.accuracy },
      { quiet: true });
  };
  // A backdrop click only closes when the press STARTED on the backdrop too —
  // otherwise a click whose mouseup lands on the just-opened overlay (or a drag
  // release) would instantly close the modal that the same click just opened.
  const overlayDownRef = useRef(false);
  // Abierta desde «🚚 Recogido» de «Mi ruta» (D-527): la recogida a la vista, sin buscarla. En un teléfono los botones del
  // chofer van debajo de los dos pasos, el contacto y las notas, y pueden quedar fuera de la pantalla.
  const fichaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (abrirEn !== "recoger") return;
    const id = setTimeout(() => {
      fichaRef.current?.querySelector("[data-paso-sin-listo], [data-accion-principal]")?.scrollIntoView({ block: "center" });
    }, 50);
    return () => clearTimeout(id);
    // Solo al abrir: después manda el chofer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Local mirrors of the drive-to-pickup / arrival stamps, so the "En route" /
  // "Arrived" indicator updates instantly (the `existing` prop isn't re-synced
  // from the store while the modal stays open).
  const [departedAt, setDepartedAt] = useState<string | null>(existing?.departed_at ?? null);
  const [arrivedAt, setArrivedAt] = useState<string | null>(existing?.arrived_at ?? null);

  const events = existing ? eventsFor(existing.id) : [];
  const marcadoPor = useMarcadoPor();
  // D-670: por qué está pendiente (la cuenta, la Intertienda sin PO, la tienda, o lo apuntado al crearla / enviarla).
  const rolDelCreador = existing ? users.find((u) => u.id === existing.created_by)?.role : null;
  const motivosDePendiente = existing ? porQueEsperaAprobacion(existing, { tiendas: settings.stores, cuentas: settings.accounts, eventos: events, rolDelCreador }) : [];
  const userName = (id: string | null | undefined) =>
    users.find((u) => u.id === id)?.full_name ?? "—";
  // A small colored pill showing a person's role, shown beside their name in
  // the order history (created / assigned / approved / event log).
  const roleTag = (id: string | null | undefined) => {
    const role = users.find((u) => u.id === id)?.role;
    if (!role) return null;
    return (
      <span className="sema" style={{ background: ROLE_INFO[role].color, color: "#fff", marginLeft: 6 }}>
        {roleLabel(role, lang)}
      </span>
    );
  };

  const set = (k: keyof Delivery, v: unknown) => setD((p) => ({ ...p, [k]: v }));

  // A non-sales creator (office, admin, driver) is placing the order on behalf
  // of a sales rep, so it needs to be assigned to one — that's who the order
  // shows up "owned by" everywhere else (own-orders filters, dashboard credit).
  // Intratienda and Transfer are store-to-store — no customer, so no sales rep
  // to credit. Only customer Delivery orders placed on someone's behalf need one.
  // A store can be flagged "auto-approve" (Data page) — orders sold from it
  // skip manager approval and are created already Approved, for any creator.
  // D-NEXT: o el vendedor tiene «Sus órdenes se aprueban solas» y la orden es SUYA (nueva, o la creó él) — la base exige
  // lo mismo (migración 388). Entra como aprobación de la tienda, no de oficina: hora/cupo y cuenta siguen mandando.
  const storeAutoApprove = !!settings.stores.find((s) => s.name === d.store)?.auto_approve
    || (apruebaSusOrdenes(me) && (isNew || existing?.created_by === me.id));
  // La cuenta manda sobre la tienda (D-292): marcada, la orden nace pendiente pase lo que pase.
  // Y cambiarla no salta el paso: quien no aprueba la manda a pendiente si la orden ERA de una cuenta marcada (437).
  const cuentaPideAprobacion = cuentaRequiereAprobacion(settings.accounts, d.account)
    || (!ordersLikeOfficeManager(me.role) && cuentaRequiereAprobacion(settings.accounts, existing?.account));
  // Belt and braces. The PO is now a REQUIRED field for Intertienda (the "po"
  // docRef rule), so submitting without one is refused before this is reached
  // and it should never fire. Kept because the alternative — if validation is
  // ever bypassed — is auto-approving a transfer with no paperwork, and the
  // wrong outcome there is worse than an extra approval step.
  //
  // Until today this rule ran ALONE: validation accepted "any one of PO / SO /
  // invoice", so an Intertienda with only an invoice passed, then landed in
  // Pending with no explanation. Seven orders on 2026-08-17 alone.
  const intertiendaNeedsPo = d.order_type === "Intertienda" && !(d.po2 || "").trim();

  /**
   * En qué etapa aterriza este borrador al enviarlo (D-313). Lo decide `etapaAlEnviar`, que aplica
   * la misma regla que la orden nueva: la misma orden no puede acabar en un sitio o en otro según
   * por qué botón haya salido. Se calcula aquí, con el resto de los datos de los que depende, y se
   * le pasa a los botones ya decidida — ellos solo la pintan.
   */
  // Hora de corte y cupo de la mañana (D-639): le quitan a la orden del vendedor la aprobación de la tienda. El cupo se
  // cuenta en el servidor (`/api/cupo-de-la-manana`), porque ventas solo ve sus órdenes. Solo se mira mientras la orden
  // todavía no ha salido: nueva, borrador o rechazada.
  const reglasVigentes = useMemo(() => reglasDeAprobacion(settings.approval_rules), [settings.approval_rules]);
  const fechaDeCupo = (d.delivery_date ?? "").slice(0, 10);
  const aunNoSale = isNew || existing?.stage === "draft" || existing?.stage === "rejected";
  const miraCupo = aunNoSale
    && (d.delivery_windows ?? "") in reglasVigentes.cupo && /^\d{4}-\d{2}-\d{2}$/.test(fechaDeCupo);
  // Las franjas del día (D-657) se enseñan mientras se elige la fecha: orden nueva o editada entera, o ventas cambiando
  // solo la fecha (D-480). Piden el conteo a la misma ruta: una sola cuenta para las franjas y para D-639. La dirección
  // lleva la fecha, así que cambiar la fecha vuelve a pedirlo.
  const muestraFranjas = editing && (alcance === "todo" || (!isNew && alcance === "solo_fecha"));
  const urlDelCupo = consultaDelCupo(fechaDeCupo, existing?.id, miraCupo || muestraFranjas);
  const [ocupadas, setOcupadas] = useState<Record<string, number> | null>(null);
  // El demo no tiene servidor: cuenta en el navegador, con la misma función que la ruta, lo que tiene en la lista.
  const filasDelDemo = LOCAL_MODE ? deliveries : null;
  const cuentaElCupo = useCallback(async (): Promise<Record<string, number> | null> => {
    if (!urlDelCupo) return null;
    if (filasDelDemo) {
      return ocupadasPorVentana(filasDelDemo.filter((x) => (x.delivery_date ?? "").slice(0, 10) === fechaDeCupo) as FilaDeCupo[], reglasVigentes, existing?.id);
    }
    try {
      const r = await fetch(urlDelCupo, { cache: "no-store" });
      return r.ok ? ((await r.json()) as { ocupadas?: Record<string, number> }).ocupadas ?? null : null;
    } catch { return null; }
  }, [urlDelCupo, filasDelDemo, fechaDeCupo, reglasVigentes, existing?.id]);
  useEffect(() => {
    if (!urlDelCupo) { setOcupadas(null); return; }
    let vivo = true;
    setOcupadas(null); // la cuenta de otra fecha no vale para esta mientras llega la nueva
    void cuentaElCupo().then((o) => { if (vivo) setOcupadas(o); });
    return () => { vivo = false; };
  }, [urlDelCupo, cuentaElCupo]);
  const motivosDeOficina = aunNoSale
    ? motivosDeAprobacion(d, new Date(), ocupadas, reglasVigentes) : [];
  /** Lo mismo, con el cupo contado OTRA VEZ justo al pulsar: entre abrir la ficha y enviarla otro vendedor pudo llenarlo. */
  const motivosAlEnviar = async (orden: Partial<Delivery>): Promise<MotivoDeAprobacion[]> =>
    motivosDeAprobacion(orden, new Date(), miraCupo ? await cuentaElCupo() : null, reglasVigentes);
  const quienCrea = (motivos: MotivoDeAprobacion[]): QuienCrea => ({
    creaComoOficina: ordersLikeOfficeManager(me.role),
    tiendaAutoAprueba: storeAutoApprove,
    cuentaPideAprobacion,
    intertiendaSinPo: intertiendaNeedsPo,
    fueraDeHoraOCupo: motivos.length > 0,
  });
  const textoDeMotivos = (motivos: MotivoDeAprobacion[], es: boolean) => motivos.map((m) => textoDelMotivo(m, es)).join("; ");
  /** Los motivos se le enseñan al vendedor solo cuando cambian algo: sin ellos, la orden se habría aprobado sola. */
  const cambiaLaAprobacion = (motivos: MotivoDeAprobacion[]) =>
    motivos.length > 0 && naceAprobada(quienCrea([])) && !naceAprobada(quienCrea(motivos));
  const avisaMotivos = cambiaLaAprobacion(motivosDeOficina);
  // Las franjas del día (D-657): las de la fecha elegida, lo que queda en cada una y lo que D-639 diría de cada una.
  // Con «todo el día» ya puesto, o en Stock para tienda, el cuadro no sale (D-NEXT, 2026-12-28).
  const franjas = muestraFranjas && saleElCuadroDeFranjas(d.delivery_windows, orderTypeRule(d.order_type, settings.order_type_rules).homeIsDestination === true)
    ? franjasDelDia({ fecha: fechaDeCupo, tienda: d.store, ocupadas, reglas: reglasVigentes, ahora: new Date(), actual: d.delivery_windows }).filter((f) => seOfreceLaVentana(f.ventana, d.delivery_windows))
    : [];

  const etapaDeEnvio = etapaAlEnviar(me.role, quienCrea(motivosDeOficina));

  // Store-to-store moves (Intertienda / Transfer) have no external customer, so
  // no sales rep to credit. Only external-customer orders placed on someone's
  // behalf need one.
  const needsSalesRep = pideVendedor(me.role, isNew, isStoreToStore(d.order_type, settings.order_type_rules));
  // Office abre en Intertienda (D-084) y ahí no hay «Vendedor»: en su hueco, el atajo a una orden de
  // cliente, que es donde está (D-439). Sin tipo de cliente configurado no se pinta.
  const tipoCliente = tipoDeCliente(settings.order_types, settings.order_type_rules);
  const atajoACliente = !!tipoCliente && ofrecePasarACliente(me.role, isNew, isStoreToStore(d.order_type, settings.order_type_rules));
  // Intertienda Customer (346): la orden de cliente que pasa por la tienda que vende (aviso B1), y el subtipo del encabezado (B4).
  const pasaPorTienda = pasaPorLaTiendaQueVende(d as Delivery, settings.order_type_rules, settings.stores ?? []);
  const subtipoDelExistente = existing ? subtipoDeIntertienda(existing, settings.order_type_rules, settings.stores ?? []) : null;
  // Los vendedores que se ofrecen son los de la tienda DE LA ORDEN (`d.store`), no los de quien mira, y
  // «vendedor» es quien puede crear órdenes —no solo el rol `sales`—, que es lo que deja a un gerente que
  // vende elegirse a sí mismo (D-290). La regla entera vive en lib/sales-reps.
  const salesReps = useMemo(() => vendedoresParaLaOrden(users, d.store, d.assigned_sales_rep, settings.stores, me.role === "admin"), [users, d.store, d.assigned_sales_rep, settings.stores, me.role]);
  /** Los motivos de anulación vigentes: los que el admin dejó en Datos, o los sembrados (122). */
  const motivos = useMemo(() => motivosDeAnulacion(settings), [settings]);
  /** Un vendedor con tienda vende desde la suya; si su tienda trabaja con otras, también desde esas
   *  (D-293). Para los demás roles la lista no se toca. Y la tienda que ya tiene la orden se
   *  conserva siempre, como en D-267: un selector vacío con un valor guardado detrás no se corrige. */
  const origenesPermitidos = (todas: string[]): string[] =>
    origenesDelVendedor(todas, me, reglaDelTipo, d.store, settings.stores); // con origen libre, todas (D-537)
  /** El selector queda fijo solo si no hay a dónde moverse: su tienda no trabaja con ninguna otra. */
  // Solo para avisar cuando se está enseñando el respaldo: la tienda está puesta y no tiene a nadie, así
  // que la lista de arriba son todos. Hoy no le pasa a ninguna tienda (medido 2026-09-17).
  const tiendaSinVendedores = !!d.store && vendedoresDeLaTienda(users, d.store, settings.stores).length === 0;

  // ---- Required fields (#31) — see lib/required.ts for the rules ----
  // Live list of what's still missing, used to highlight the empty fields.
  const computeMissing = (draft: Draft): MissingField[] => {
    // «Fecha pendiente» (sin fecha, a propósito): no se cuenta la fecha ni la ventana como «faltante» — es válido
    // dejarlas en blanco; logística le pone el día después.
    // La Intertienda la hace la oficina (SOP 2026-12-10): el PO no se le pide a ventas (`sinElPODeOficina`).
    const base = sinElPODeOficina(missingFields(draft, settings.order_type_rules), draft, settings.order_type_rules, me.role)
      .filter((m) => !(!draft.delivery_date && (m.key === "delivery_date" || m.key === "delivery_windows")));
    if (needsSalesRep && !draft.assigned_sales_rep) {
      return [...base, { key: "assigned_sales_rep", en: "User", es: "Usuario" }];
    }
    return base;
  };
  const missing = computeMissing(d);
  /** Al admin no lo para un dato que falte (la regla, en `lib/admin-sin-bloqueos`): puede guardar, enviar y entregar igual. */
  const pasaSinDatos = adminPasaSinDatos(me.role);
  /** De lo que falta, lo que NO deja enviar (lo demás se puede confirmar). */
  const topes = new Set(pasaSinDatos ? [] : submitBlockers(d, settings.order_type_rules, settings.stores, me.role).filter((m) => !m.conflict).map((m) => m.key));
  const missingSet = new Set(missingKeys(d, settings.order_type_rules));
  // Junta 2026-12-16: una SO en el campo de factura se rechaza (solo si el valor cambió: las viejas siguen editándose).
  const facturaMal = problemaDeNumeroDeFactura(d.invoice_num, { soDeLaOrden: d.so_num, antes: existing?.invoice_num ?? "" });
  if (!d.delivery_date) { missingSet.delete("delivery_date"); missingSet.delete("delivery_windows"); }
  if (sinElPODeOficina([{ key: "po2", en: "", es: "" }], d, settings.order_type_rules, me.role).length === 0) { missingSet.delete("po2"); missingSet.delete("doc_ref"); }
  if (needsSalesRep && !d.assigned_sales_rep) missingSet.add("assigned_sales_rep");
  // Ventas sin cuenta en una orden de cliente (`cuenta-obligatoria`): el campo se pinta en rojo y el envío lo para `blockSubmit`.
  if (faltaLaCuenta(me.role, d, settings.order_type_rules)) missingSet.add("account");

  // Pickup and delivery can't be the same place — an order that "goes" nowhere. The comparison
  // lives in lib/order-endpoints (D-267), shared with `submitBlockers`, so the save below and the
  // create-and-submit button can't disagree about what «the same place» means.
  const pickupEqualsDropoff = mismaDireccion(d);

  // ---- Duplicate-order warning (#34): same account + date + PO already logged ----
  const duplicateOf = (draft: Draft): Delivery | undefined =>
    deliveries.find((x) =>
      x.id !== existing?.id &&
      x.stage !== "canceled" &&
      !!draft.account && (x.account || "").trim().toLowerCase() === draft.account.trim().toLowerCase() &&
      (draft.delivery_date || "") === (x.delivery_date || "") &&
      (draft.po2 || "").trim() === (x.po2 || "").trim() &&
      !!(draft.po2 || "").trim(),
    );

  // ---- Duplicate-invoice warning: same customer invoice # already logged on
  // another (non-canceled) order. Invoice numbers are supposed to be unique
  // per delivery, so this is almost always a typo or a re-entry mistake. ----
  const duplicateInvoiceOf = (draft: Draft): Delivery | undefined =>
    deliveries.find((x) =>
      x.id !== existing?.id &&
      x.stage !== "canceled" &&
      !!(draft.invoice_num || "").trim() &&
      (x.invoice_num || "").trim().toLowerCase() === (draft.invoice_num || "").trim().toLowerCase(),
    );
  const invoiceDup = duplicateInvoiceOf(d);
  // Sharing an invoice across deliveries (one invoice, several drops) is
  // intentional — set when the rep links a past order's invoice, so the
  // duplicate-invoice guard doesn't fight it. Cleared on a manual edit.
  // Ocupado mientras el pin soltado busca su dirección (`geocodePin`).
  const [pinLookupBusy, setPinLookupBusy] = useState(false);
  // La dirección tecleada, encontrada al abrir el selector, para que el mapa abra encima de ella (D-877). Solo
  // referencia: no es borrador ni se guarda. `null` mientras no hay, o si el proveedor no la encontró.
  const [puntoDeDireccion, setPuntoDeDireccion] = useState<[number, number] | null>(null);
  const [buscandoDireccion, setBuscandoDireccion] = useState(false);
  const [sharedInvoice, setSharedInvoice] = useState(false);

  // Local-zone pricing suggestion for the edit form (fee by miles).
  // Only ever a SUGGESTION: the fee stays blank until the rep picks List or
  // Discount (or types an amount). It used to auto-fill with List once the
  // miles resolved, which quietly committed a price nobody had agreed to.
  // El punto que decide la zona es el que el usuario TIENE DELANTE (D-220). Con un pin en
  // borrador —soltado en el mapa y todavía sin «Save pin»— `d.delivery_lat/lng` siguen valiendo
  // lo de antes, así que el aviso se calculaba con el pin viejo (o con ninguno) mientras el mapa
  // ya enseñaba el nuevo dentro del área verde. El borrador NO se escribe en el pedido: solo
  // cambia lo que se enseña, y por eso va aquí y no en `dropPin`.
  //
  // Dos condiciones, no una, y la segunda la encontró el auditor: «Cancelar» descarta el
  // borrador (`setPinDraft(null)`, abajo), pero además el borrador **solo cuenta con el selector
  // abierto**. Si no, un pin soltado y descartado por cualquier otra vía de cierre seguiría
  // decidiendo la zona de un punto que ya nadie ve. Tras «Save pin» el selector se cierra y el
  // borrador deja de contar, pero para entonces `d.delivery_lat/lng` ya tienen ese mismo punto:
  // el resultado no cambia.
  const pinVisible = showPinPicker && pinDraft ? pinDraft : null;

  // ---- Las tiendas, siempre visibles en el mapa del pin (D-222) ----
  // Pedido del dueño: al marcar la ubicación exacta, tener delante dónde están las tiendas. El
  // hook es el mismo que usan Mapa, Rutas, Mi ruta y Rastreo, así que la geocodificación (las 7
  // ya traen `lat`/`lng`, así que no la hay) y su caché se comparten en vez de duplicarse.
  const tiendasDelMapa = useStoreMarkers(settings.stores);
  // La del pedido va destacada: es el origen desde el que se cuentan las millas, y es lo que
  // convierte el mapa en «de aquí a aquí». Se compara por nombre normalizado — ver `store-pins.ts`.
  const tiendasConPapel = useMemo(
    () => tiendasParaElMapa(tiendasDelMapa, d.store),
    [tiendasDelMapa, d.store],
  );
  const feeSuggestion = suggestDeliveryFee(
    pinVisible ? { ...d, delivery_lat: pinVisible[0], delivery_lng: pinVisible[1] } : d,
    settings,
  );
  // El botón «Descuento» no se le ofrece a un vendedor en una tienda con tarifa mínima (D-546): «La tarifa es 100
  // minimo. Tenemos que quitarles esa opcion de descuento». Pasar `null` a `BotonesDeTarifa` es lo que lo esconde.
  const descuentoOfrecido = ofreceDescuento(me.role, d.store, settings.stores) ? feeSuggestion.discount : null;
  /** Unas millas que no pueden ser del Valle, dichas junto a las millas (D-878): 171838 se guardó con 321 mi por 25. */
  const avisoMillas = millasImposibles(d.route_miles) ? (
    <div className="hint" style={{ color: "var(--red)" }}>⚠ {t(
      `${d.route_miles} mi is not a Valley delivery (more than ${MAX_MILLAS_PLAUSIBLES}). The address was probably found in the wrong place: check it and recalculate.`,
      `${d.route_miles} mi no es una entrega del Valle (más de ${MAX_MILLAS_PLAUSIBLES}). La dirección probablemente se ubicó en otro lugar: revísela y vuelva a calcular.`)}</div>
  ) : null;
  // La zona, decidida UNA vez para la pastilla y para el aviso (D-920, `zona-decidida.ts`): los dos leen `zona`.
  const zona = zonaDecidida(feeSuggestion, d.route_miles, t,
    feeSuggestion.zoneSource === "pin" && pinVisible ? (pinDraftSource === "geocoded" ? "geocoded" : "manual") : null);
  /**
   * Esta orden va a salir sin cobrar nada (D-147).
   *
   * Vacío y $0 cuentan igual. Cero es un valor legítimo —una entrega de cortesía, una
   * reentrega que se come la casa— y justo por eso hay que **verlo y confirmarlo**: desde
   * fuera, un cero deliberado y uno olvidado son idénticos.
   *
   * A TODOS los tipos, sin excepción (D-148): también un traslado entre tiendas mueve un
   * camión. Aquí no se decide si hay que cobrar —eso es negocio— solo se dice en voz alta
   * que no se cobró, y confirmarlo lo calla. La excepción es una devolución (440): no es una venta y nunca lleva tarifa.
   */
  const sinCobrar = existing != null && !esDevolucion(existing) && !recogeElCliente(existing) && !sinCostoDeEntrega(existing.order_type, settings.order_type_rules) && llegaSinTarifa(existing.delivery_fee);
  // The document this order's type asks for — invoice, PO or estimate — highlighted when viewing it
  // (D-278). Of the SAVED order: the view shows what is stored, not the draft being typed.
  const documento = existing ? documentoPrincipal(existing, settings.order_type_rules) : null;
  // Una orden ya guardada sin «Store (Sold From)» donde su tipo la pide (Roberto, 2026-12-17): se marca en la ficha.
  const sinTiendaQueVende = !!existing && faltaTiendaQueVende(existing, settings.order_type_rules);
  // De dónde se recoge, para la ficha: la tienda (sin dirección) o la dirección (D-584, `recogidaParaElChofer`).
  const recogida = recogidaParaElChofer(existing ?? d, settings.stores ?? [], settings.order_type_rules);
  const copiaDocumento = async (numero: string) => {
    try {
      await navigator.clipboard.writeText(numero);
      notify(t("Copied", "Copiado"));
    } catch {
      notify(t("Couldn't copy — select the number by hand.", "No se pudo copiar — seleccione el número a mano."));
    }
  };

  // A brand-new order defaults to Order Type "Customer" and the store the
  // salesperson is assigned to in Settings (runs once, after settings load).
  // Office (manager and accounting) too: they open in Customer Sales Order (`tipoNuevoAlAbrir`).
  const defaultedRef = useRef(false);
  useEffect(() => {
    if (!isNew || defaultedRef.current || settings.order_types.length === 0) return;
    defaultedRef.current = true;
    // `borradorInicial` (D-276): the rep's store as Sold From, except when that would make a store
    // move go to its own store — which is exactly what office roles got, by default, until then.
    // Y la fecha por defecto: MAÑANA, siempre (el dueño, 2026-11-10, `same-day`). Si la ponen para hoy, al guardar se
    // pregunta. Se calcula al abrir (no al cargar el módulo) y nunca pisa una fecha que ya traiga el borrador.
    setD((p) => { const b = borradorInicial(p, contextoDelUsuario); return b.delivery_date ? b : { ...b, delivery_date: fechaPorDefectoManana() }; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, settings.order_types.length, me.role]);

  /** Ya se intentó enviar y algo lo paró: debajo de la tienda o de la recogida que falta se dice qué hacer. */
  const [intentoDeEnvio, setIntentoDeEnvio] = useState(false);
  /** La lista roja «Faltan» sale cerrada, y se abre sola cuando lo que falta para el envío (D-NEXT, 2026-12-28). */
  const [faltanAbierto, setFaltanAbierto] = useState(false);
  /** El campo al que hay que llevar a la persona. Un objeto nuevo cada vez, para que un segundo intento vuelva a ir. */
  const [campoAlQueIr, setCampoAlQueIr] = useState<{ campo: string } | null>(null);
  useEffect(() => {
    if (!campoAlQueIr) return;
    const caja = fichaRef.current?.querySelector(`[data-campo="${campoAlQueIr.campo}"]`);
    const campo = caja?.querySelector<HTMLElement>("select, input") ?? fichaRef.current?.querySelector<HTMLElement>("select.invalid, input.invalid");
    campo?.scrollIntoView({ block: "center" });
    campo?.focus({ preventScroll: true });
  }, [campoAlQueIr]);
  /** Hard gate (D-049): pallets and the document reference actually refuse a
   * draft → pending submission — there's nothing to plan a truck for or bill
   * against without them. Every other required field stays a dismissible
   * warning below. Never called for a draft save. */
  const blockSubmit = (draft: Partial<Delivery>): boolean => {
    // La cuenta, para ventas en una orden de cliente (`lib/cuenta-obligatoria.ts`): tope duro con su propio aviso, y el
    // foco va al campo. Vale al crear y al guardar una ya existente que siga sin cuenta.
    if (faltaLaCuenta(me.role, draft, settings.order_type_rules)) {
      notify(t(AVISO_CUENTA_OBLIGATORIA.en, AVISO_CUENTA_OBLIGATORIA.es));
      setFaltanAbierto(true);
      const campo = fichaRef.current?.querySelector<HTMLInputElement>('input[data-campo="account"]');
      campo?.scrollIntoView({ block: "center" });
      campo?.focus();
      return true;
    }
    // Una orden VIEJA ya viva a la que le falta la tienda o la recogida no se para si aquí no se puede poner: almacén edita los
    // bultos con esos campos bloqueados, y «desbloquear» no pasa por el formulario. A quien sí puede ponerla se le pide.
    const deAntes = existing && !salesFields && !esEnvioDeBorrador(existing.stage, "pending")
      ? new Set<string>(faltaTiendaORecogida(existing, settings.order_type_rules).map((m) => m.key)) : new Set<string>();
    // Al admin, lo que FALTA no lo para; que la orden vaya a su propio sitio, al escribirla en el formulario, sí.
    const blockers = submitBlockers(draft, settings.order_type_rules, settings.stores, me.role).filter((m) => !pasaSinDatos || m.conflict);
    if (blockers.every((m) => !m.conflict && deAntes.has(m.key))) return false;
    // What is MISSING and what CONTRADICTS itself read differently (D-267): «still missing: the
    // origin and destination are the same» would make no sense. The wording lives in `textoDeBloqueo`
    // (D-399), shared with the invoice guard of the data providers.
    // Guardar una orden que ya salió del borrador no es enviarla: se dice con su palabra.
    const guardando = !!existing && !esEnvioDeBorrador(existing.stage, "pending") && draft.stage === existing.stage;
    notify((guardando ? t("Can't save — ", "No se puede guardar — ") : t("Can't submit for approval — ", "No se puede enviar a aprobación — ")) + textoDeBloqueo(blockers, lang), { ms: 9000 });
    // Y se lleva a la persona al primer campo que lo para. Desde la vista (enviar un borrador) se abre antes la edición.
    setIntentoDeEnvio(true);
    setFaltanAbierto(true);
    if (!editing && alcance === "todo") setEditing(true);
    setCampoAlQueIr({ campo: blockers[0].key });
    return true;
  };

  /** Domingo o año imposible al PONER la fecha (D-658): avisa y dice que no. La misma regla para todos los caminos de la ficha. */
  const fechaNoVale = (nueva: string | null | undefined): boolean => {
    const p = problemaAlAgendar(nueva, existing?.delivery_date, { rol: me.role });
    if (!p) return false;
    const m = textoDelProblema(p, me.role);
    notify(t(m.en, m.es));
    return true;
  };
  /**
   * Ventas, pasadas las 12 en Texas, poniendo HOY (o mandando a programar para hoy, `agenda`): se le pregunta UNA vez por
   * guardado «¿Seguro? contacta a logística» (`same-day`; no bloquea). `false` = «Cambiar fecha». Logística/admin, exentos.
   */
  const sigueParaHoy = async (nueva: string | null | undefined, { agenda = false }: { agenda?: boolean } = {}): Promise<boolean> =>
    !pideConfirmarMismoDia(nueva, existing?.delivery_date, { rol: me.role, agenda }) || preguntaMismoDia(confirmAction, t);

  /** Shared pre-submit gate. Pallets/document hard-block (above); everything
   * else is listed and the rep chooses whether to continue. */
  const passesChecks = async (draft: Draft, opts: { facturaYaDecidida?: boolean } = {}): Promise<boolean> => {
    if (blockSubmit(draft)) return false;
    // Un día pasado no se agenda (D-532): «que no se pueda agendar orden a dias pasados». Tope duro, sin «¿continuar?».
    if (agendaEnDiaPasado(draft.delivery_date, existing?.delivery_date)) { notify(t(AVISO_FECHA_PASADA.en, AVISO_FECHA_PASADA.es)); return false; }
    // Ni domingo (salvo el caso especial de la oficina) ni un año imposible (D-658). Tope duro, sin «¿continuar?».
    if (fechaNoVale(draft.delivery_date)) return false;
    // Para hoy (mismo día), quien no asigna: «¿Seguro? contacta a logística» (`same-day`). Una vez por envío.
    if (!(await sigueParaHoy(draft.delivery_date))) return false;
    if (await cupoNoDeja(draft.delivery_date)) return false;
    // La tarifa mínima de la tienda, para ventas (D-546). Tope duro, sin «¿continuar?»: es lo que el dueño quitó.
    const bajoMinimo = bloqueoPorTarifaMinima({ rol: me.role, tienda: draft.store, tiendas: settings.stores, tipo: draft.order_type, reglas: settings.order_type_rules, tarifa: draft.delivery_fee });
    if (bajoMinimo) { const m = textoTarifaMinima(bajoMinimo); notify(t(m.en, m.es)); return false; }
    // 1. Required fields — list them and let the rep decide. Al admin no se le pregunta: los tiene en rojo en el formulario.
    const miss = pasaSinDatos ? [] : computeMissing(draft);
    if (miss.length) {
      const list = miss.map((m) => `• ${t(m.en, m.es)}`).join("\n");
      if (!(await confirmAction(t(
        `These required fields are still empty:\n\n${list}\n\nContinue anyway?`,
        `Estos campos obligatorios están vacíos:\n\n${list}\n\n¿Continuar de todos modos?`,
      )))) { setFaltanAbierto(true); return false; }
    }
    const dup = duplicateOf(draft);
    if (dup && !(await confirmAction(t(
      `Order #${orderLabel(dup)} already has the same account, delivery date and PO. Create anyway?`,
      `La orden #${orderLabel(dup)} ya tiene la misma cuenta, fecha y PO. ¿Crear de todos modos?`,
    )))) return false;

    // Una Intertienda nueva que repite la factura de otra abierta ya respondió «Crear duplicada» en la pregunta de tres
    // salidas (D-549): no se le vuelve a preguntar lo mismo con otras palabras.
    const dupInv = duplicateInvoiceOf(draft) ?? (sharedInvoice || opts.facturaYaDecidida ? null
      : await facturaEnOtraOrden((fn, args) => createClient().rpc(fn, args), me, draft.invoice_num, existing?.id));
    if (dupInv && !sharedInvoice && !opts.facturaYaDecidida && !(await confirmAction(t(
      `⚠ Duplicate invoice: order #${orderLabel(dupInv)} already uses invoice #${dupInv.invoice_num}. Create anyway?`,
      `⚠ Factura duplicada: la orden #${orderLabel(dupInv)} ya usa la factura #${dupInv.invoice_num}. ¿Crear de todos modos?`,
    )))) return false;

    // Más de un camión de pallets (D-541): se pregunta si el número es el bueno.
    const muchos = palletsAConfirmar(draft.est_pallets);
    if (muchos != null && !(await confirmAction(t(
      `Are you sure this order is ${muchos} pallets? Anything over ${PALLETS_DE_UN_VIAJE} pallets will require multiple trips.`,
      `¿Seguro que esta orden es de ${muchos} pallets? Más de ${PALLETS_DE_UN_VIAJE} pallets requiere varios viajes.`,
    )))) return false;

    // Scheduling capacity rules — warn, but let the rep request it anyway.
    // Oculto por ahora a petición del dueño (2026-09-17, «hide the scheduling conflict message for now»):
    // ni el aviso al enviar ni la tarjeta en vivo. La regla sigue calculándose; volver a enseñarlo es
    // poner MOSTRAR_CONFLICTO_DE_PROGRAMACION a true.
    const warns = !MOSTRAR_CONFLICTO_DE_PROGRAMACION ? [] : checkSchedule(
      { id: existing?.id, store: draft.store, delivery_date: draft.delivery_date, delivery_windows: draft.delivery_windows },
      deliveries,
    );
    if (warns.length) {
      const list = warns.map((w) => `• ${t(w.en, w.es)}`).join("\n");
      if (!(await confirmAction(t(`⚠ Scheduling conflict:\n\n${list}\n\nRequest anyway?`, `⚠ Conflicto de programación:\n\n${list}\n\n¿Solicitar de todos modos?`)))) return false;
    }
    return true;
  };

  // ---- «Juntar» dos Intertiendas con la misma factura (D-549) ----
  // El dueño, 2026-10-14: «when intertienda has 2 of the same invoice order ask if you want to create a duplicate or to
  // merge the order» y «entonces crea el merge option». La regla (cuándo, quién, qué se escribe) vive en
  // `lib/juntar-intertienda.ts`; aquí la pregunta de tres salidas y la escritura.
  type RespuestaJuntar = "juntar" | "duplicar" | "cancelar";
  const [preguntaJuntar, setPreguntaJuntar] = useState<{ con: Delivery; puede: boolean; resolver: (r: RespuestaJuntar) => void } | null>(null);
  const preguntarJuntar = (con: Delivery, puede: boolean) =>
    new Promise<RespuestaJuntar>((resolver) => setPreguntaJuntar({ con, puede, resolver }));
  const responderJuntar = (r: RespuestaJuntar) => { preguntaJuntar?.resolver(r); setPreguntaJuntar(null); };
  // Nota D-557 (2026-10-15): y al escribir la factura en una orden que YA existe (guardar la ficha, «Agregar material»),
  // «Juntar en #X» anulando una de las dos. La regla, en `lib/juntar-intertienda.ts`; la pregunta, en `PreguntaJuntarExistente`.
  const juntarExistente = useJuntarExistente();
  /** Suma la PO y los pallets de la orden que se iba a crear a `con`, y deja la nota en su historial. No crea nada. */
  const juntarCon = async (con: Delivery, nueva: Draft): Promise<boolean> => {
    const parche = parcheAlJuntar(con, nueva);
    setBusy(true);
    const ok = Object.keys(parche).length ? await updateDelivery(con.id, parche) : true;
    if (ok) await addNote(con.id, notaAlJuntar(nueva, lang));
    setBusy(false);
    if (ok) notify(t(`Joined into order #${orderLabel(con)}: one trip`, `Juntada con la orden #${orderLabel(con)}: un viaje`));
    return ok;
  };

  // Live scheduling warnings shown while editing the date/window (ocultas por ahora, ver arriba).
  const scheduleWarnings = !MOSTRAR_CONFLICTO_DE_PROGRAMACION ? [] : checkSchedule(
    { id: existing?.id, store: d.store, delivery_date: d.delivery_date, delivery_windows: d.delivery_windows },
    deliveries,
  );

  // Durations come from the GPS-measured model (lib/tiempos-de-servicio): fixed + per pallet, plus the store's load adjustment.
  const { pickup_duration: pickupDur, delivery_duration: deliveryDur } = duracionesDeLaOrden(d.est_pallets, d.pickup_name || d.store);

  /** Merge computed durations into a payload; stamp input date/time on creation. */
  const withDurations = (base: Draft): Draft => {
    const payload: Draft = { ...base, pickup_duration: pickupDur, delivery_duration: deliveryDur };
    if (payload.est_pallets === ("" as unknown)) payload.est_pallets = null;
    // fee_discounted (374): sin marcar y en una fila que no trae la columna, no se manda. Así guardar no depende de que la
    // 374 ya esté aplicada mientras nadie marque la casilla.
    if (!payload.fee_discounted && !(existing && "fee_discounted" in existing)) delete payload.fee_discounted;
    // Input date + time are recorded automatically the moment the order is created.
    if (isNew) {
      payload.input_date = todayISO();
      payload.input_time = nowMilitary();
    }
    return payload;
  };

  // (El SMS automático de seguimiento al crear la orden, `autoSendTracking`, se quitó: matriz del dueño 2026-12-07,
  // lista de quitados. El botón manual «Compartir seguimiento» sigue.)

  /**
   * Una dirección a medias no se guarda, ni como borrador (D-589). El dueño, 2026-10-18: «delivery address always need
   * to be completed because right now a half saved delivery was 1500 miles away». La #1071, «4408 QUEEN PALM», se
   * geocodificó en Florida. Qué se revisa lo decide `direccionesARevisar` (la entrega a cliente; la recogida que no es
   * tienda); cada una tiene que estar completa Y su punto caer en la región de D-580. El punto que no existe se busca
   * AQUÍ, antes de escribir —no después, como hacía `geocode-on-save` sola—, y si cae dentro viaja en el guardado para
   * no buscarlo dos veces. Si el proveedor no la encuentra (404) o falla, se deja pasar: el aviso de `geocode-on-save`
   * ya lo cuenta, y un 404 no dice que la dirección esté mal, dice que el proveedor no la conoce.
   */
  const direccionesValidas = async (payload: Draft): Promise<{ ok: true; parche: Partial<Delivery> } | { ok: false }> => {
    const parche: Partial<Delivery> = {};
    for (const r of direccionesARevisar(payload, existing, settings.stores ?? [], settings.order_type_rules)) {
      const c = direccionCompleta(r.texto);
      if (!c.ok) { notify(avisoDireccionIncompleta(r.que, c.falta, lang)); return { ok: false }; }
      let punto = r.punto;
      if (!punto && r.geocodificar && !teaching) {
        try {
          const res = await fetch("/api/geocode-point", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address: r.texto }) });
          const resultado = resultadoDeRespuesta(res.status, await res.json().catch(() => null));
          if (resultado.kind === "ok") {
            punto = { lat: resultado.lat, lng: resultado.lng };
            if (r.que === "entrega") Object.assign(parche, parcheDeUbicacion(punto));
          }
        } catch { /* fallo de red: pasa, y geocode-on-save lo reintentará al guardar */ }
      }
      // D-782 (223): la recogida LIBRE guarda su punto (el que se acaba de buscar; o nada, si la dirección cambió y no se
      // encontró), para que el motor de rutas y el mapa salgan de ahí y no de una tienda.
      if (r.que === "recogida" && r.geocodificar && admiteRecogidaTecleada(reglaDelTipo)) Object.assign(parche, parcheDePuntoDeRecogida(punto));
      // 440: y la devolución que se recoge en casa del cliente, que es un Transfer.
      if (r.que === "recogida" && r.geocodificar && esDevolucion(existing)) Object.assign(parche, parcheDePuntoDeRecogida(punto));
      if (punto && puntoDentroDeLaRegion(punto.lat, punto.lng, settings.stores ?? []) === false) { notify(avisoFueraDeLaRegion(r.que, lang)); return { ok: false }; }
    }
    return { ok: true, parche };
  };

  /** La puerta síncrona del «Enviar» de un borrador que ya existía: completas, y el punto que tenga dentro de la región. */
  const direccionesCompletasDe = (fila: Delivery): boolean => {
    for (const r of direccionesARevisar(fila, fila, settings.stores ?? [], settings.order_type_rules)) {
      const c = direccionCompleta(r.texto);
      if (!c.ok) { notify(avisoDireccionIncompleta(r.que, c.falta, lang)); return false; }
      if (r.punto && puntoDentroDeLaRegion(r.punto.lat, r.punto.lng, settings.stores ?? []) === false) { notify(avisoFueraDeLaRegion(r.que, lang)); return false; }
    }
    return true;
  };

  // La regla —qué pin se guarda y con qué procedencia— vive en `lib/pin-draft.ts`, no aquí: lo que
  // decide son las coordenadas y la fuente que acaban en la base, no cómo se pintan. Aquí solo se
  // le pasa el estado de la ficha.
  const save = async () => {
    // Ventas en una orden suya ya enviada: viaja SOLO la fecha (D-480). No pasa por los avisos de campos obligatorios ni
    // de duplicados: no cambia nada de lo que esos avisos miran.
    if (!isNew && alcance === "solo_fecha") {
      // Con «Fecha pendiente» marcada (sin fecha) se guarda sin día: la orden queda pendiente y logística la agenda.
      // Con una fecha puesta, las validaciones de siempre (día pasado, domingo, mismo día).
      if (d.delivery_date && agendaEnDiaPasado(d.delivery_date, existing!.delivery_date)) { notify(t(AVISO_FECHA_PASADA.en, AVISO_FECHA_PASADA.es)); return; }
      if (fechaNoVale(d.delivery_date)) return;
      if (!(await sigueParaHoy(d.delivery_date))) return;
      if (await cupoNoDeja(d.delivery_date)) return;
      setBusy(true);
      const ok = await updateDelivery(existing!.id, parcheSoloFecha(d), { versionEsperada: versionAbierta.current?.updated_at ?? null, alGuardar: alGuardarVersion });
      setBusy(false);
      if (ok) { dejaNotaDiaLleno(existing!.id); notify(t("Delivery date saved", "Fecha de entrega guardada")); setEditing(false); }
      return;
    }
    // La prioridad (D-412, 147), los avisos (D-416, 150) y los requisitos del camión (D-418, 151) solo viajan si la base
    // ya tiene la columna: mandarlos antes haría fallar la orden entera.
    const payload = conRequisitosSiCabe(conAvisosSiCabe(conPrioridadSiCabe({
      ...withDurations(d),
      // Builder o mostrador (D-316; desde D-337 lo decide la cuenta). Solo si la base ya tiene la columna: las migraciones se aplican
      // después de fusionar, y mandarla antes no fallaría este campo sino el guardado de la orden entera.
      ...parcheDeTipoDeCliente(d, settings.order_type_rules, deliveries),
      // `pinVisible` es EL MISMO valor que decide la zona unas líneas más arriba: lo que se
      // enseña y lo que se guarda salen del mismo dato, no de dos expresiones que hoy coinciden.
      ...(pinDraftParaGuardar({ visible: pinVisible, fuente: pinDraftSource, pedido: d }) ?? {}),
    }, deliveries), deliveries), deliveries);
    // Hard rule: pickup and delivery address may never be identical.
    if (pickupEqualsDropoff) {
      notify(t("Pickup and delivery address can't be the same.", "La dirección de recolección y de entrega no pueden ser iguales."));
      return;
    }
    // Junta 2026-12-16 (Robert): el número de una Sales Order no va en «Invoice #». Tope duro, también en borrador.
    const malFactura = problemaDeNumeroDeFactura(payload.invoice_num, { soDeLaOrden: payload.so_num, antes: existing?.invoice_num ?? "" });
    if (malFactura) { notify(t(malFactura.en, malFactura.es)); return; }
    // Un borrador no pasa por `passesChecks`, pero su fecha tampoco puede ser domingo (sin el caso especial) ni de un año
    // imposible (D-658): enviarlo después no vuelve a escribir la fecha.
    if ((payload.stage ?? "draft") === "draft" && agendaEnDiaPasado(payload.delivery_date, existing?.delivery_date)) { notify(t(AVISO_FECHA_PASADA.en, AVISO_FECHA_PASADA.es)); return; }
    if ((payload.stage ?? "draft") === "draft" && fechaNoVale(payload.delivery_date)) return;
    if ((payload.stage ?? "draft") === "draft" && !(await sigueParaHoy(payload.delivery_date))) return;
    // Completas y dentro de la región, también en un borrador (D-589). Con `busy`: puede ir a buscar el punto.
    setBusy(true);
    const direcciones = await direccionesValidas(payload);
    setBusy(false);
    if (!direcciones.ok) return;
    Object.assign(payload, direcciones.parche);
    // Una Intertienda que ya existe y recibe la factura de otra Intertienda abierta (D-557): «Juntar en #X», «Dejarla
    // aparte» o Cancelar. «Hecho» = se juntó y ya está escrito; «Dejarla aparte» no repite el aviso de factura duplicada.
    let facturaDecidida = false;
    if (!isNew && existing) {
      setBusy(true);
      const salida = await juntarExistente.intentar(existing, payload, facturaNuevaAlEditar(existing, payload));
      setBusy(false);
      if (salida.r === "hecho") { onClose(); return; }
      if (salida.r === "parar") return;
      facturaDecidida = salida.decidida;
    }
    // Enforce required fields once an order is past the draft stage.
    if ((payload.stage ?? "draft") !== "draft" && !(await passesChecks(payload, { facturaYaDecidida: facturaDecidida }))) return;
    setBusy(true);
    if (isNew) {
      const row = await addDelivery(payload);
      setBusy(false);
      if (row) {
        dejaNotaDiaLleno(row.id);
        void pushNotifs(avisosAlGuardarOrden({ antes: null, despues: row, descuento: feeSuggestion.discount, users, actorId: me.id, tiendas: settings.stores }));
        // Un borrador NO queda programado, y hay que decirlo (D-531). Medido el 2026-10-12: un vendedor guardó el sábado
        // una orden con «Guardar borrador», leyó «Orden creada», y el lunes preguntó por qué no estaba programada.
        if ((payload.stage ?? "draft") === "draft") {
          notify(t(`Order #${orderLabel(row)} saved as a DRAFT: it is NOT scheduled. Open it and press Submit to schedule it. Drafts are kept ${DIAS_DE_BORRADOR} days.`,
            `Orden #${orderLabel(row)} guardada como BORRADOR: NO queda programada. Ábrela y pulsa Enviar para programarla. Los borradores se conservan ${DIAS_DE_BORRADOR} días.`));
        } else {
          notify(t(`Order #${orderLabel(row)} created`, `Orden #${orderLabel(row)} creada`));
        }
        onClose();
      }
    } else {
      // Lote 2: con la versión con la que se abrió; si otra persona la cambió, no se pisa (ver `versionAbierta`).
      const ok = await updateDelivery(existing!.id, payload, { versionEsperada: versionAbierta.current?.updated_at ?? null, alGuardar: alGuardarVersion });
      setBusy(false);
      if (ok) {
        dejaNotaDiaLleno(existing!.id);
        notify(t("Saved", "Guardado")); setEditing(false);
        void pushNotifs(avisosAlGuardarOrden({ antes: existing!, despues: { ...existing!, ...payload } as Delivery, descuento: feeSuggestion.discount, users, actorId: me.id, tiendas: settings.stores }));
        // La hizo la oficina y ya no le falta nada: queda aprobada, por el mismo camino que el botón «Aprobar».
        const extra = aprobacionAlGuardar({ yo: me, rolDelCreador, antes: existing!, guardado: payload, cuentas: settings.accounts, reglas: settings.order_type_rules, tiendas: settings.stores });
        if (extra) {
          setBusy(true);
          const aprobada = await setStage(existing!.id, "approved", undefined, extra);
          setBusy(false);
          if (aprobada) { notify(t("Saved and approved", "Guardada y aprobada")); onClose(); }
        }
      }
    }
  };

  // Remembers the last origin→destination pair we routed, so the auto-calc
  // effect doesn't re-fire for an address that's already been resolved.
  const lastRouted = useRef<string>("");
  /** Número del último cálculo pedido (D-878): solo ese puede escribir las millas. Con la ruta calculándose
   *  mientras se teclea, la respuesta tardía de «9402 Solan» pisaba la de la dirección completa (factura 171838). */
  const routeSeq = useRef(0);

  const runRoute = async (origin: string, destination: string, manual: boolean) => {
    if (!origin) { if (manual) setRouteErr(t("Add a pickup address (or store) first.", "Agregue primero una dirección de recolección (o tienda).")); return; }
    if (!destination) { if (manual) setRouteErr(t("Add a delivery address first.", "Agregue primero una dirección de entrega.")); return; }
    setRouteErr("");
    lastRouted.current = `${origin}→${destination}`;
    const pedido = ++routeSeq.current;
    setRouting(true);
    try {
      const res = await fetch("/api/distance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin, destination }),
      });
      const body = await res.json();
      if (!esRespuestaVigente(pedido, routeSeq.current)) return; // llegó tarde: ya se pidió otra dirección
      if (!res.ok) {
        // Let a manual retry re-run this pair.
        lastRouted.current = "";
        // Unas millas imposibles se dicen siempre, también en el cálculo automático, y no dejan el número viejo.
        if (body.implausible) setD((p) => ({ ...p, route_miles: null, route_duration: null, route_provider: null, route_traffic: false }));
        if (manual || body.implausible) setRouteErr(body.error || t("Could not calculate route.", "No se pudo calcular la ruta."));
        return;
      }
      setD((p) => ({
        ...p,
        route_miles: body.miles,
        route_duration: body.duration_text,
        route_provider: body.provider,
        route_traffic: body.traffic,
      }));
    } catch {
      if (!esRespuestaVigente(pedido, routeSeq.current)) return;
      lastRouted.current = "";
      if (manual) setRouteErr(t("Network error — is the machine online?", "Error de red — ¿la máquina está en línea?"));
    } finally {
      if (esRespuestaVigente(pedido, routeSeq.current)) setRouting(false);
    }
  };

  // Store-to-store move (Intertienda / Transfer): the destination is another known store chosen from
  // the dropdown, and there's no external customer. Driven by the order type's configured rule
  // (Data → Order types), not the name.
  //
  // **Decía que cuenta/contacto/teléfono quedaban «bloqueados», y no era verdad** (D-309): no se
  // exigen desde hace tiempo (`required.ts`), pero siguen visibles y editables unas líneas más abajo.
  // El comentario describía una intención, no el código; corregirlo es parte del encargo que quita
  // esos campos de Intertienda.
  const storeToStore = isStoreToStore(d.order_type, settings.order_type_rules);
  // Qué paso enseña el formulario (D-304): UNA decisión para las cuatro condiciones de abajo. Antes
  // eran dos escritas a mano y una Intertienda recién nacida no caía en ninguna: modal vacío.
  const paso = pasoFormulario(isNew, showFullForm, storeToStore);
  // Store-to-store still routes the DESTINATION to another store (dropdown
  // instead of a free address); the customer/contact fields stay visible.
  const isIntraStore = storeToStore;
  // A store move whose origin is its own destination (D-267). Refused at submit by `submitBlockers`;
  // flagged here so the rep sees it before pressing anything.
  /** La regla del tipo de orden, que desde D-302 es lo que se le pasa a las reglas de sitio: un
   *  booleano ya no basta, porque en un tipo «que recibe» el origen es la recogida y no «Vendido desde». */
  const reglaDelTipo = orderTypeRule(d.order_type, settings.order_type_rules);
  const origenIgualDestino = origenEsDestino(d, reglaDelTipo, settings.stores);
  // "Receiving" types (Intertienda): the rep's own store is the DESTINATION, so
  // the delivery defaults to it and the rep picks the "Sold From" (origin).
  const homeIsDestination = reglaDelTipo.homeIsDestination === true;
  /** En un tipo que recibe, la tienda del usuario **recibe**, y ese extremo no se toca (D-312). Lo que
   *  se elige es a qué tienda se le pide el material. Quien no tiene tienda —un admin, u office sin
   *  tienda— se queda con las dos puntas elegibles, como en D-302. */
  const destinoCongelado = homeIsDestination && !!me.store;
  /** El selector de «Vendido desde» queda fijo solo si no hay a dónde moverse: la tienda del vendedor
   *  no trabaja con ninguna otra (D-293). Antes quedaba fijo siempre. */
  const origenFijo = origenFijoDelVendedor(me, reglaDelTipo, settings.stores);
  /** Una transferencia no vende (D-741, Francis: «the store sold from fields should not exist since no sale was made»):
   *  «Vendido desde» no se enseña y `store` sigue al almacén de recogida (`conTiendaDeLaRecogida`). */
  const sinVenta = esTransferenciaSinVenta(reglaDelTipo);
  /** Recogida libre (D-753, Roberto: «Other and Supplier should give option for pickup address to be inputted rather than
   *  saying to pickup at one of our stores»): en «Otro» y «Proveedor» la recogida se teclea y «Vendido desde» no la pisa. */
  const recogidaLibreDelTipo = recogidaLibre(reglaDelTipo);
  // Which document-reference fields this type shows: "estimate" (Transfer) uses
  // a single Estimate #; everything else uses the Invoice # / PO # / SO # trio.
  const docRef = orderTypeRule(d.order_type, settings.order_type_rules).docRef ?? "invoice";

  // Apply a newly-chosen order type's directional defaults. For a receiving
  // type the rep's store becomes the destination and Sold From is theirs to
  // pick; otherwise Sold From defaults back to the rep's store. Lives in
  // `aplicaTipo` (D-276), which also never leaves a store move going to its own store.
  const contextoDelUsuario: ContextoDelUsuario = {
    rol: me.role, miTienda: me.store, tipos: settings.order_types, tiendas: settings.stores, reglas: settings.order_type_rules,
  };
  const withTypeDefaults = (p: Draft, newType: string): Draft => aplicaTipo(p, newType, contextoDelUsuario);
  // «Intertienda · Stock» / «Intertienda · Customer» como dos entradas del desplegable «Tipo de orden». Lo que se guarda no
  // cambia: Stock = el tipo Intertienda; Customer = el tipo de cliente pasando por la tienda que vende (pasaACliente), igual que
  // antes al pulsar el botón «Intertienda Customer» dentro de una Intertienda.
  const tipoIntertienda = useMemo(() => (settings.order_types ?? []).find((x) => {
    const r = orderTypeRule(x, settings.order_type_rules);
    return isStoreToStore(x, settings.order_type_rules) && r.homeIsDestination === true;
  }) ?? null, [settings.order_types, settings.order_type_rules]);
  const opcionesTipo = useMemo(() => opcionesDeTipo(settings.order_types ?? [], tipoIntertienda, tipoCliente, lang), [settings.order_types, tipoIntertienda, tipoCliente, lang]);
  const etiquetasTipo = useMemo(() => Object.fromEntries(opcionesTipo.map((o) => [o.value, o.label])), [opcionesTipo]);
  const [eligioITCliente, setEligioITCliente] = useState(false);
  const valorTipo = valorDelTipo(d.order_type, tipoIntertienda, tipoCliente,
    eligioITCliente || !!pasaPorTienda || (!!existing && existing.order_type === d.order_type && subtipoDelExistente === "customer"));
  // Stock para tienda no lleva SO # (dueño, 2026-12-28).
  const sinSO = sinNumeroDeSO(valorTipo, tipoIntertienda, existing);
  // Stock para tienda y Transfer no llevan costo de entrega (dueño, 2026-12-28). Si una guardada ya tiene uno, se sigue viendo.
  // La que recoge el cliente en la tienda (474), tampoco: ni dirección, fecha, ventana ni pin.
  const laRecogen = isNew ? nuevoFormulario && tipoNuevo === "customer_pickup" : recogeElCliente(existing);
  const sinCosto = laRecogen || (sinCostoDeEntrega(d.order_type, settings.order_type_rules) && !Number(existing?.delivery_fee));
  const eligeTipo = (v: string) => {
    if (tipoIntertienda && tipoCliente && v === tipoIntertienda + SUFIJO_IT_CLIENTE) {
      setEligioITCliente(true);
      setD((p) => { const it = withTypeDefaults(p, tipoIntertienda); return pasaACliente(it, aplicaTipo(it, tipoCliente, contextoDelUsuario), me.store, settings.stores ?? []); });
      setShowFullForm(true);
      return;
    }
    setEligioITCliente(false);
    // Se vacía, no solo se esconde: un SO # tecleado con otro tipo viajaría a la base sin verse.
    setD((p) => {
      const n = withTypeDefaults(p, v);
      if (sinNumeroDeSO(v, tipoIntertienda, existing)) n.so_num = "";
      if (sinCostoDeEntrega(v, settings.order_type_rules) && !Number(existing?.delivery_fee)) { n.delivery_fee = null; n.fee_discounted = false; }
      return n;
    });
    if (v && isStoreToStore(v, settings.order_type_rules)) setShowFullForm(true);
  };
  // Alta con el formulario nuevo (dueño, 2026-12-16): en la ficha de siempre de una orden NUEVA (Transfer, Intertienda Stock,
  // Supplier, Other) el tipo de cliente ya no se queda aquí: vuelve a la primera pantalla nueva, que lo manda al formulario
  // nuevo. «Intertienda · Customer» (cliente por la ficha vieja) no se ofrece: su lugar es Customer Sales Order.
  const altaConFormularioNuevo = isNew && nuevoFormulario;
  // Ventas no ve Transfer, Stock para tienda ni Proveedor, salvo el que la orden ya tiene (D-NEXT, 2026-12-28).
  const valoresDeTipo = opcionesDeLaFichaPara(me.role, opcionesTipo.map((o) => o.value), settings.order_types ?? [], tipoIntertienda, [valorTipo, existing?.order_type]);
  const opcionesTipoDeLaFicha = valoresDeTipo
    .filter((v) => !(altaConFormularioNuevo && tipoIntertienda && v === tipoIntertienda + SUFIJO_IT_CLIENTE));
  const eligeTipoEnLaFicha = (v: string) => {
    if (altaConFormularioNuevo && tipoCliente && v === tipoCliente) {
      eligeTipo(v);
      setTipoNuevo(tipoNuevoAlAbrir(me.role));
      setShowFullForm(false);
      return;
    }
    eligeTipo(v);
  };
  // Which store the current delivery address belongs to (for the dropdown value).
  const deliveryStore = tiendaDestinoMostrada(d, settings.stores);

  // Routing origin: an explicit pickup address wins; otherwise fall back to the
  // selected store's saved (map-searchable) address, then its bare name.
  const storeAddress = settings.stores.find((s) => s.name === d.store)?.address || "";
  const routeOrigin = (d.pickup_address || storeAddress || d.store || "").trim();

  const calcRoute = () =>
    runRoute(routeOrigin, (d.delivery_address || "").trim(), true);

  // Dropping a manual pin also fills in Delivery Address from a reverse
  // geocode of that point, so the field isn't left blank — the rep can
  // still edit it by hand afterward (e.g. to add gate code instructions).
  // Reverse-geocode a point → fill the Delivery Address. Shared by "drop" (so
  // the address appears as soon as the pin lands) and "Save pin".
  // Abre el selector sobre la dirección tecleada cuando el pedido aún no tiene punto (D-877, ayuda abde8b1c).
  const buscarDireccionDelSelector = async () => {
    setPuntoDeDireccion(null);
    if (teaching || !buscarDireccionAlAbrir(d)) return;
    setBuscandoDireccion(true);
    try {
      const res = await fetch("/api/geocode-point", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address: d.delivery_address }) });
      const r = resultadoDeRespuesta(res.status, await res.json().catch(() => null));
      if (r.kind === "ok") setPuntoDeDireccion([r.lat, r.lng]);
    } catch { /* sin red: el mapa abre con el encuadre de siempre */ }
    setBuscandoDireccion(false);
  };
  const vistaSelector = vistaDelSelector({ borrador: pinDraft, pedido: d, direccion: puntoDeDireccion });
  const puntosDeReferencia = vistaSelector.referencia
    ? [{ id: "direccion", lat: vistaSelector.referencia[0], lng: vistaSelector.referencia[1], color: "#2456c9", label: d.delivery_address || "" }]
    : undefined;

  const geocodePin = async (lat: number, lng: number) => {
    setPinLookupBusy(true);
    try {
      const res = await fetch("/api/reverse-geocode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat, lng }),
      });
      if (res.ok) {
        const body = await res.json();
        if (body.address) set("delivery_address", body.address);
      }
    } catch { /* best-effort — the pin itself is already saved either way */ }
    setPinLookupBusy(false);
  };

  // Dropping the pin previews it AND fills the address right away.
  const dropPin = (lat: number, lng: number) => {
    setPinDraft([lat, lng]);
    setPinDraftSource("manual");   // clic derecho en el mapa: esto sí es a mano
    void geocodePin(lat, lng);
  };

  const savePin = async (lat: number, lng: number) => {
    // La procedencia real, no siempre "manual": este botón también cierra un borrador que puso el
    // buscador de direcciones, y etiquetarlo a mano encendería el aviso del chofer sobre un punto
    // que el usuario no colocó. Mismo criterio que al guardar el pedido (D-221).
    set("delivery_lat", lat); set("delivery_lng", lng); set("delivery_pin_source", fuenteAlAplicar(pinDraftSource));
    setShowPinPicker(false);
    // Fill the address if the drop didn't already (e.g. geocode was still in flight).
    if (!(d.delivery_address || "").trim()) await geocodePin(lat, lng);
  };

  // Ayuda de Roberto (1 dic, «When address is inputted, show the pin on the map»): con el mapa abierto, la dirección se
  // buscaba solo al abrirlo; si se tecleaba (o se cambiaba) después, el mapa seguía en el valle entero. Ahora, con el
  // selector abierto y sin pin, cada dirección nueva se busca (con pausa, como la ruta) y el mapa salta encima de ella.
  const direccionBuscada = useRef<string | null>(null);
  useEffect(() => {
    if (!showPinPicker) { direccionBuscada.current = null; return; }
    const texto = (d.delivery_address || "").trim();
    if (direccionBuscada.current === null) { direccionBuscada.current = texto; return; } // al abrir ya se buscó
    if (texto === direccionBuscada.current) return;
    const timer = setTimeout(() => { direccionBuscada.current = texto; void buscarDireccionDelSelector(); }, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPinPicker, d.delivery_address]);

  // Auto-calculate the route as soon as both ends of the trip are known.
  // Debounced so we route once the user stops typing, and skipped if this
  // exact address pair was already resolved.
  useEffect(() => {
    if (!editing) return;
    const origin = routeOrigin;
    const destination = (d.delivery_address || "").trim();
    if (!origin || !destination) return;
    if (`${origin}→${destination}` === lastRouted.current) return;
    const timer = setTimeout(() => runRoute(origin, destination, false), 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, d.pickup_address, d.store, d.delivery_address]);

  const move = async (to: Stage, note?: string) => {
    if (!existing) return;
    // Submitting (or resubmitting) into Pending goes through the same hard
    // gate as creating an order there — this is the button a draft actually
    // leaves through, and it used to skip validation entirely (D-049).
    // Desde D-313 el mismo gesto puede aterrizar en `approved`, así que el corte se mira por de
    // dónde SALE la orden y no por a dónde va: si no, enviar un borrador de una tienda que aprueba
    // sola se saltaría entera la puerta de D-049. `to === "pending"` se queda porque el
    // «desbloquear» del gerente —de `approved` a `pending`— también pasaba por aquí.
    // Al admin no lo para nada de esto (`pasaSinDatos`): igual que al aprobarla o enviarla desde la lista.
    if ((to === "pending" || esEnvioDeBorrador(existing.stage, to)) && !pasaSinDatos && blockSubmit(existing)) return;
    // Un borrador guardado ANTES de D-589 puede llevar la dirección a medias: no sale del borrador así.
    if (esEnvioDeBorrador(existing.stage, to) && !pasaSinDatos && !direccionesCompletasDe(existing)) return;
    // Enviar un borrador o reenviar una rechazada (`esEnvioDeBorrador` cubre las dos) AGENDA aunque no se toque la fecha:
    // enviar a programar una orden con fecha de hoy, quien no asigna: confirma que es para hoy (`same-day`).
    if (esEnvioDeBorrador(existing.stage, to) && !(await sigueParaHoy(existing.delivery_date, { agenda: true }))) return;
    // Enviar un borrador que iba a aprobarse solo: hora y cupo se miran de nuevo al pulsar (D-639). Si alguno salta,
    // va a aprobación con el motivo, que se apunta en el historial y le llega a la oficina en el aviso.
    if (esEnvioDeBorrador(existing.stage, to) && to === "approved") {
      const motivosDelEnvio = await motivosAlEnviar(existing);
      if (motivosDelEnvio.length && etapaAlEnviar(me.role, quienCrea(motivosDelEnvio)) === "pending") {
        to = "pending";
        note = textoDeMotivos(motivosDelEnvio, false);
        notify(t(`Needs office approval: ${note}`, `Necesita aprobación de oficina: ${textoDeMotivos(motivosDelEnvio, true)}`));
      }
    }
    setBusy(true);
    // Stamp the driver's location when they collect the load (never blocks).
    let extra: Partial<Delivery> | undefined;
    let latePickupFix: Promise<GeoStamp | null> | null = null;
    if (to === "picked_up") {
      // Always stamp the pickup time (feeds the pickup/transit KPIs); add GPS
      // coords too when the driver allows location, but never require them.
      const { immediate, eventual } = captureLocationSplit();
      const gps = await immediate;
      extra = extraRecogida(gps, existing);
      // No fix yet? Save now and attach the coordinates when they land, rather
      // than holding the driver at a spinner while the GPS chip wakes up.
      if (!gps) latePickupFix = eventual;
    }
    // Anular escribe el motivo en sus columnas (122). La nota del evento lleva la etiqueta legible,
    // que es lo que se lee en el historial; lo que se cuenta en un reporte es la clave de la columna.
    if (to === "canceled") {
      const anulacion = escrituraAlAnular(cancelReason, cancelNote, motivos, lang);
      extra = { ...extra, ...anulacion.extra };
      note = anulacion.nota;
    }
    // Junta 2026-12-16 (Robert): anular una «Entregada» (el cliente recoge en tienda) sin «Deshacer etapa» antes. La base no
    // deja `delivered → canceled` (122), así que se encadenan los mismos dos pasos que se hacían a mano, cada uno con su
    // guard y su evento: vuelve a «Recogida» y se anula. Solo el admin (`puedeAnularEntregada`).
    const desdeEntregada = to === "canceled" && existing.stage === "delivered";
    if (desdeEntregada && !(await confirmAction(t(
      `Order #${orderLabel(existing)} is marked Delivered. Cancel it anyway? It goes back to Picked up and is canceled right after (both steps stay in the history).`,
      `La orden #${orderLabel(existing)} está marcada Entregada. ¿Cancelarla de todos modos? Vuelve a Recogida y se cancela enseguida (los dos pasos quedan en el historial).`,
    ), { danger: true, confirmLabel: t("Cancel order", "Cancelar orden") }))) { setBusy(false); return; }
    const vuelta = desdeEntregada ? await setStage(existing.id, "picked_up", t("↩ Undone to cancel: ", "↩ Deshecha para cancelar: ") + (note ?? "")) : true;
    let ok = vuelta && await setStage(existing.id, to, note, extra);
    // 437: la base pide a la oficina (la orden salió de una cuenta marcada). Se ofrece mandarla a aprobación: no se queda atascada.
    if (!ok && to === "approved" && esEnvioDeBorrador(existing.stage, to) && !ordersLikeOfficeManager(me.role)
        && await confirmAction(t("It could not be approved. Send it to the office for approval instead?", "No se pudo aprobar. ¿Mandarla a la oficina para que la apruebe?"))) {
      to = "pending";
      ok = await setStage(existing.id, to, note, extra);
    }
    if (desdeEntregada && vuelta && !ok) notify(t("It went back to Picked up but was not canceled — cancel it from there.", "Volvió a Recogida pero no se canceló — cancélala desde ahí."));
    if (ok && latePickupFix) void attachLateFix(existing.id, latePickupFix, "pickup");
    // Matriz 2026-12-07 (filas 6 y 8): enviar un borrador cuenta como «programar» y como guardar el envío.
    if (ok && esEnvioDeBorrador(existing.stage, to)) {
      void pushNotifs(avisosAlGuardarOrden({ antes: existing, despues: { ...existing, stage: to }, descuento: feeSuggestion.discount, users, actorId: me.id, tiendas: settings.stores }));
    }
    setBusy(false);
    if (ok) { notify(t(`Moved to ${stageLabel(to, lang)}`, `Movido a ${stageLabel(to, lang)}`)); onClose(); }
  };

  // Driver sets off toward the pickup — stamps departed_at (drive-to-pickup
  // leg) without changing the stage. Feeds the idle-time KPI. Keeps the dialog
  // open so they can then tap "Pick up" when they've loaded.
  const depart = async () => {
    if (!existing) return;
    const now = new Date().toISOString();
    setBusy(true);
    const ok = await updateDelivery(existing.id, { departed_at: now });
    setBusy(false);
    if (ok) { setDepartedAt(now); notify(t("En route to pickup", "En camino a recoger")); }
  };

  // Driver reaches the delivery stop — stamps arrived_at without changing the
  // stage. Splits transit into driving vs dwell/service time at the stop.
  const arrive = async () => {
    if (!existing) return;
    const now = new Date().toISOString();
    setBusy(true);
    const ok = await updateDelivery(existing.id, { arrived_at: now });
    setBusy(false);
    if (ok) { setArrivedAt(now); notify(t("Arrived at stop", "Llegó a la parada")); }
  };

  // Aquí vivían `startSinTarifa` (D-287) y `confirmStart` (D-146): el almacén confirmaba o
  // corregía la tarifa al agarrar la orden, y de ahí salía el cambio de etapa. Fuera desde
  // D-340. «Comenzar preparación» ahora va por `onMove("fulfilling")`, como cualquier otro
  // paso de etapa.
  //
  // Lo que este comentario decía hasta D-373 —«nadie que no sea ventas escribe ya
  // `delivery_fee`»— describía el agujero, no la intención: al almacén se le fue la
  // escritura de rebote al quitar el diálogo. La escribe por el campo de siempre, con `tarifaEditable`.
  //
  // Nota D-450 (2026-09-29): el dueño pidió que se CONFIRME el monto otra vez —«they just need to confirm the
  // amount»— y, preguntado, «confirmar el monto, sin bloqueo». Vuelve el diálogo, no el bloqueo: `comenzarPreparacion`
  // lo abre solo para los tipos que cobran (`pideConfirmarTarifa`), y sin tarifa hay salida siempre.

  /** «Comenzar preparación»: abre la confirmación del monto si el tipo cobra tarifa; si no, mueve la etapa y ya. */
  const comenzarPreparacion = () => {
    if (!existing) return;
    if (!pideConfirmarTarifa(existing, settings.order_type_rules)) { void confirmarYComenzar(null); return; }
    setShowStartConfirm(true);
  };

  /**
   * Sale del diálogo moviendo la etapa. UNA sola escritura: la etapa y, solo si cambió, la tarifa. En dos, un fallo
   * entre medias dejaría la orden en preparación con la tarifa vieja (D-146). Qué se escribe lo decide
   * `escrituraAlComenzar` (en el diálogo); aquí solo se llama.
   *
   * Nota D-551 (2026-10-14): la escritura es `escribeComenzar` (`lib/pasos-de-bodega`), la MISMA que usa la columna
   * «Siguiente paso» de Almacén. `null` = el tipo no pide confirmación: mueve la etapa sin nota ni `extra`, que es lo que
   * hacía aquí `move("fulfilling")`.
   */
  const confirmarYComenzar = async (escritura: EscrituraAlComenzar | null) => {
    if (!existing) return;
    setBusy(true);
    const ok = await escribeComenzar(setStage, existing.id, escritura, t);
    setBusy(false);
    if (ok) {
      setShowStartConfirm(false);
      notify(t(`Moved to ${stageLabel("fulfilling", lang)}`, `Movido a ${stageLabel("fulfilling", lang)}`));
      onClose();
    }
  };

  /**
   * Guardar «agregar material» (D-339): una sola escritura con la factura, los pallets y las dos
   * duraciones, y su nota en el historial.
   *
   * Lo que decide qué se escribe vive en `lib/agregar-material`, no aquí: lo aplican esta pantalla
   * y el guard de la 138, y dos copias de la misma regla acaban diciendo cosas distintas.
   */
  const guardarMaterial = async () => {
    if (!existing) return;
    const pallets = matPallets.trim() === "" ? null : Number(matPallets);
    const parche = escrituraDeAgregarMaterial({
      pedido: existing, factura: matFactura, pallets,
    });
    if (!parche) { notify(t("Nothing to add.", "No hay nada que agregar.")); return; }
    // La factura agregada puede ser la de otra Intertienda abierta (D-557): la misma pregunta que al guardar la ficha.
    setBusy(true);
    const salida = await juntarExistente.intentar(existing, parche, facturaNuevaAlEditar(existing, parche));
    setBusy(false);
    if (salida.r === "hecho") { setShowAddMaterial(false); return; }
    if (salida.r === "parar") return;
    setBusy(true);
    const ok = await agregarMaterial(existing.id, parche, notaDeAgregarMaterial({
      factura: matFactura, palletsAntes: existing.est_pallets, palletsDespues: parche.est_pallets ?? null, lang,
    }));
    setBusy(false);
    if (ok) { setShowAddMaterial(false); notify(t("Material added", "Material agregado")); }
  };

  // Aquí vivía `volverAPreparar` (D-287): «Volver a preparando», el botón de almacén en `listo`, que
  // preguntaba y escribía una nota fija. Desde D-383 almacén deshace con el diálogo general de
  // «Deshacer etapa» (abajo, `deshacerEtapa`), con motivo obligatorio como office, y en tres pasos, no
  // en uno. Lo que el diálogo de D-287 avisaba —que deja de estar lista para cargar— lo dice ahora la
  // pista del diálogo en `ready`.

  /**
   * Entregar de inmediato (D-361): cierra la orden sin firma ni POD. No pide confirmación aparte
   * porque el motivo obligatorio ya es la confirmación, y el aviso de abajo dice lo que se pierde.
   */
  const entregarYa = async () => {
    if (!existing || (!motivoDeSalto.trim() && !pasaSinDatos)) return;
    setBusy(true);
    const nota = notaDelSalto("motivo_entrega", motivoDeSalto);
    const admin = me.role === "admin";
    const dia = admin && diaDeEntrega && diaDeEntrega <= todayISO() ? diaDeEntrega : "";
    const chofer = admin ? choferDeEntrega.trim() : "";
    const quien = [chofer && t(`by ${chofer}`, `por ${chofer}`), dia && t(`on ${dia}`, `el ${dia}`)].filter(Boolean).join(" ");
    const ok = await setStage(existing.id, "delivered", t(nota.en, nota.es) + (quien ? ` (${t("delivered", "entregada")} ${quien})` : ""));
    // D-1213: el día y el chofer, después de cerrarla (`setStage` sella la entrega con la hora de ahora). Fuera de la ruta.
    let conDiaYChofer = true;
    if (ok && (dia || chofer)) {
      conDiaYChofer = await updateDelivery(existing.id, {
        ...(chofer ? { assigned_driver: chofer } : {}),
        ...(dia ? { delivery_date: dia, pod_delivered_at: new Date(`${dia}T17:00:00-06:00`).toISOString() } : {}),
        route_seq: null, load_no: null,
      });
    }
    setBusy(false);
    if (ok) { setShowEntregarYa(false); setMotivoDeSalto(""); setDiaDeEntrega(""); setChoferDeEntrega(""); notify(conDiaYChofer ? t("Marked delivered", "Marcada entregada") : t("Marked delivered, but the day and driver were not saved", "Marcada entregada, pero no se guardaron el día ni el chofer")); }
  };

  /**
   * «Recibir» (D-409): almacén cierra la Intertienda que llega a SU tienda. Es `delivered` en la base y
   * solo cambia el evento (`received`), que es lo que la pinta «Received». Quién y cuándo lo decide
   * `puedeRecibir`; la escritura, `recibirOrden`, la misma que usa la fila de Recepción.
   */
  const puedeRecibirla = !!existing && puedeRecibir(me, { ...existing, stage }, orderTypeRule(existing.order_type, settings.order_type_rules), settings.stores);
  const recibir = async () => {
    if (!existing) return;
    if (!(await confirmAction(t("Mark this order as received at your store?", "¿Marcar esta orden como recibida en su tienda?"), { confirmLabel: t("Receive", "Recibir") }))) return;
    setBusy(true);
    const ok = await recibirOrden(setStage, existing.id);
    setBusy(false);
    if (ok) notify(t("Received", "Recibida"));
  };

  /** Deshacer UN paso (D-361): a la etapa inmediatamente anterior, con su motivo. Lo firmado no se borra. */
  const deshacerEtapa = async () => {
    const atras = existing ? etapaAnterior(existing.stage) : null;
    if (!existing || !atras || !motivoDeSalto.trim()) return;
    setBusy(true);
    const nota = notaDelSalto("motivo_deshacer", motivoDeSalto);
    const ok = await setStage(existing.id, atras, t(nota.en, nota.es));
    setBusy(false);
    if (ok) { setShowDeshacer(false); setMotivoDeSalto(""); notify(t("Stage undone", "Etapa deshecha")); }
  };

  /**
   * «Recoger de todos modos» (D-527, migración 168). El dueño: «have the driver be able to override a pickup even if the
   * warheouse doesnt have it ready just put a note down for it». La misma escritura que una recogida normal
   * (`escrituraRecogida`: GPS sin bloquear, recuento, claim) con la nota del chofer delante en el evento, y un aviso en la
   * campana al almacén de esa tienda y a logística. Sin la 168 la base lo rechaza y el proveedor enseña
   * «Aún no disponible… avisa a la oficina» (`mensajeDelGuard`): aquí no se avisa a nadie ni se cierra la ficha.
   */
  const recogerSinListo = async () => {
    // La nota es opcional: sin texto (o con menos del mínimo), va la de por omisión. Nunca bloquea.
    const nota = notaSinListoOpcional(notaSinListo, lang);
    if (!existing) return;
    setBusy(true);
    const { immediate, eventual } = captureLocationSplit();
    const gps = await immediate;
    const escritura = escrituraRecogida({ pedido: existing, me, gps, t });
    const ok = await setStage(existing.id, "picked_up", notaDeRecogidaSinListo(nota, escritura.note, lang), escritura.extra);
    setBusy(false);
    if (!ok) return;
    if (!gps) void attachLateFix(existing.id, eventual, "pickup");
    void pushNotifs(avisosDeRecogidaSinListo({
      users, actorId: me.id, pedido: existing, tiendas: settings.stores,
      etiqueta: `#${orderLabel(existing)}`, nota, chofer: me.full_name,
    }));
    setShowSinListo(false); setNotaSinListo("");
    notify(t("Out for delivery — the warehouse and logistics were notified", "En reparto — se avisó al almacén y a logística"));
    onClose();
  };

  /**
   * «↩ Deshacer recogido» del chofer (D-527). El dueño: «the driver can undo an arrive or a pickup». `picked_up → ready`,
   * que el guard ya le deja (157), con confirmación y borrando los sellos de la recogida (`escrituraDeshacerRecogida`).
   * Cuándo se puede lo dice `deshacerRecogida`, la misma regla que el botón de «Mi ruta».
   */
  const deshacerRecogidaDelChofer = async () => {
    if (!existing) return;
    if (!(await confirmAction(
      t(`Undo the pickup of #${orderLabel(existing)}? It goes back to ready at the store, as if you hadn't loaded it.`,
        `¿Deshacer «Recogido» de #${orderLabel(existing)}? Vuelve a «lista» en la tienda, como si no la hubieras cargado.`),
      { danger: true, confirmLabel: t("Undo pickup", "Deshacer recogido") },
    ))) return;
    setBusy(true);
    const { patch, note } = escrituraDeshacerRecogida(t);
    const ok = await setStage(existing.id, "ready", note, patch);
    setBusy(false);
    if (ok) notify(t("Pickup undone — back to ready", "Recogida deshecha — vuelve a lista"));
  };

  // Warehouse confirms the real pallet count as part of marking the order
  // ready — actual_pallets is stamped in the same write as the stage move.
  // Nota D-551 (2026-10-14): qué se escribe lo decide `escrituraAlMarcarListo` y lo escribe `escribeListo`
  // (`lib/pasos-de-bodega`), los mismos que usa la columna «Siguiente paso» de Almacén.
  const confirmReady = async (escritura: EscrituraAlMarcarListo) => {
    if (!existing) return;
    setBusy(true);
    const ok = await escribeListo(setStage, existing.id, escritura, t);
    setBusy(false);
    if (ok) { notify(t(escritura.aviso.en, escritura.aviso.es)); onClose(); }
  };

  // --- Role-targeted notes (add on demand, everyone sees them tagged) ---
  const makeNote = (role: NoteRole, text: string): RoleNote => ({
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    role, text: text.trim(), by: me.id, by_name: me.full_name ?? null, at: new Date().toISOString(),
  });
  // View mode: an existing order — persist the note straight to the DB.
  // Devuelve si se guardó: si la base la rechaza, el redactor se queda abierto con el texto (D-869).
  const addRoleNote = async (role: NoteRole, text: string) => {
    if (!existing || !text.trim()) return false;
    return updateDelivery(existing.id, { role_notes: [...(existing.role_notes ?? []), makeNote(role, text)] });
  };
  const removeRoleNote = async (id: string) => {
    if (!existing) return;
    await updateDelivery(existing.id, { role_notes: (existing.role_notes ?? []).filter((x) => x.id !== id) });
  };
  // Create / edit mode: the order may not exist yet, so notes live in the draft
  // and get saved together with the order.
  const addDraftNote = (role: NoteRole, text: string) => {
    if (!text.trim()) return;
    set("role_notes", [...(d.role_notes ?? []), makeNote(role, text)]);
  };
  const removeDraftNote = (id: string) => set("role_notes", (d.role_notes ?? []).filter((x) => x.id !== id));

  // Clave del intento de carga parcial: se reusa en los reintentos de la misma orden y cifra (src/lib/carga-parcial.ts).
  const claveRef = useRef<{ clave: string; orden: string; pallets: number } | null>(null);
  // Driver confirms what actually fit on the truck. A short load splits the
  // order: this one becomes #Na (loaded part, out for delivery) and the
  // remainder is re-staged as a new linked order #Nb for another trip.
  /**
   * Mark the order loaded and on its way.
   *
   * `quickTotal` is the driver's one-tap path: they take the whole load as
   * counted, with no pallet prompt and no split. The office keeps the detailed
   * flow (confirm a count, split a partial load) by calling with no argument.
   */
  const confirmPickup = async (quickTotal?: number) => {
    if (!existing) return;
    const total = existing.actual_pallets ?? existing.est_pallets ?? 0;
    const quick = quickTotal != null;
    // Sin número, el admin la recoge con los pallets que tenga la orden (o ninguno): no se parte nada.
    const sinContar = !quick && pasaSinDatos && !pickupPallets.trim();
    const n = quick ? quickTotal : sinContar ? total : Number(pickupPallets);
    if (!quick && !sinContar) {
      if (!Number.isFinite(n) || n <= 0) { notify(t("Enter the loaded pallet count.", "Ingrese la cantidad de pallets cargadas.")); return; }
      if (total > 0 && n > total) { notify(t(`Only ${total} pallets on this order.`, `Esta orden solo tiene ${total} pallets.`)); return; }
    }
    setBusy(true);
    const { immediate, eventual } = captureLocationSplit();
    const gps = await immediate;
    const gpsExtra = extraRecogida(gps, existing);
    if (!gps) void attachLateFix(existing.id, eventual, "pickup");
    // A driver who physically loads an order that was never assigned to anyone
    // becomes its driver. Otherwise it goes "out for delivery" belonging to
    // nobody: it vanishes from every driver's queue (they only see their own)
    // and no one is accountable for it.
    const claim = claimDelChofer(me, existing.assigned_driver);

    if (!quick && total > 0 && n < total && esPasoDeRelevo(existing)) {
      // D-898 (256): un paso de relevo se carga ENTERO: no se parte en cargas (la base lo rechaza, `RELEVO_FIJO`).
      setBusy(false);
      notify(t(`This is a relay transfer step: it is loaded complete (${total} pallets). It can't be split at pickup.`, `Es un paso de una transferencia por relevo: se carga entero (${total} pallets). No se parte al recoger.`));
      return;
    }
    if (!quick && total > 0 && n < total) {
      // Una sola escritura en la base (357): o queda partida entera, o no queda nada. La clave del intento se reusa en
      // los reintentos (doble toque, mala señal), así que no se parte dos veces (src/lib/carga-parcial.ts).
      const intento = claveDeIntento(claveRef.current, existing.id, n, () => crypto.randomUUID());
      claveRef.current = intento;
      const mySuffixNuevo = existing.order_suffix ?? "a";
      const nextSuffixNuevo = String.fromCharCode(mySuffixNuevo.charCodeAt(0) + 1);
      const restoNuevo = total - n;
      const etiquetaNueva = existing.order_code || existing.order_no;
      const r = await cargaParcial({
        pedido: existing,
        pallets: n,
        clave: intento.clave,
        cambios: { ...gpsExtra, ...claim },
        nota: t(`Partial load: ${n} of ${total} pallets — remainder split to #${etiquetaNueva}${nextSuffixNuevo}`,
          `Carga parcial: ${n} de ${total} pallets — resto dividido a #${etiquetaNueva}${nextSuffixNuevo}`),
        notaResto: t(`Split of #${etiquetaNueva}${mySuffixNuevo} — ${restoNuevo} pallets left behind.`,
          `División de #${etiquetaNueva}${mySuffixNuevo} — quedaron ${restoNuevo} pallets.`),
      });
      if (r.estado === "ok") {
        setBusy(false);
        notify(t(`Out for delivery as #${etiquetaNueva}${mySuffixNuevo} — #${etiquetaNueva}${nextSuffixNuevo} staged with ${restoNuevo} pallets`,
          `En reparto como #${etiquetaNueva}${mySuffixNuevo} — #${etiquetaNueva}${nextSuffixNuevo} preparada con ${restoNuevo} pallets`));
        claveRef.current = null;
        onClose();
        return;
      }
      if (r.estado === "error") {
        // Un error de negocio (la base lo rechazó) ya se avisó en el proveedor: la próxima vez es otro intento.
        // Sin respuesta de la base (sin red) se conserva la clave: si la base sí escribió, el reintento no parte otra vez.
        setBusy(false);
        if (!r.reintentable) claveRef.current = null;
        return;
      }
      // «sin-funcion»: la 357 todavía no está aplicada en la base. Sigue el camino de antes (abajo), igual que siempre.
    }
    if (!quick && total > 0 && n < total) {
      // Camino de antes (respaldo mientras la 357 no esté aplicada): dos escrituras separadas.
      const mySuffix = existing.order_suffix ?? "a";
      const nextSuffix = String.fromCharCode(mySuffix.charCodeAt(0) + 1);
      const rest = total - n;
      // Remainder: same order number with the next letter, re-staged for a
      // new trip with no driver yet.
      const { id: _id, created_at: _ca, updated_at: _ua, created_by: _cb, route_seq: _rs,
        pickup_lat: _plat, pickup_lng: _plng, pickup_gps_at: _pgps, departed_at: _dep, ...src } = existing;
      const rowB = await addDelivery({
        ...src,
        order_no: existing.order_no,
        order_suffix: nextSuffix,
        est_pallets: rest,
        actual_pallets: rest,
        stage: "ready",
        assigned_driver: null,
        delivery_notes: [existing.delivery_notes, t(`Split of #${existing.order_code || existing.order_no}${mySuffix} — ${rest} pallets left behind.`, `División de #${existing.order_code || existing.order_no}${mySuffix} — quedaron ${rest} pallets.`)].filter(Boolean).join("\n"),
      });
      if (!rowB) { setBusy(false); return; }
      const ok = await setStage(
        existing.id, "picked_up",
        t(`Partial load: ${n} of ${total} pallets — remainder split to #${existing.order_code || existing.order_no}${nextSuffix}`,
          `Carga parcial: ${n} de ${total} pallets — resto dividido a #${existing.order_code || existing.order_no}${nextSuffix}`),
        { ...gpsExtra, ...claim, order_suffix: mySuffix, actual_pallets: n },
      );
      setBusy(false);
      if (ok) {
        notify(t(`Out for delivery as #${existing.order_code || existing.order_no}${mySuffix} — #${existing.order_code || existing.order_no}${nextSuffix} staged with ${rest} pallets`,
          `En reparto como #${existing.order_code || existing.order_no}${mySuffix} — #${existing.order_code || existing.order_no}${nextSuffix} preparada con ${rest} pallets`));
        onClose();
      }
      return;
    }
    // La misma escritura que hace el botón de una parada en Mi ruta (D-218): nota, GPS, claim
    // y el recuento, construidos en lib/one-tap-stop.ts para que el mismo gesto no escriba dos
    // cosas distintas segun desde donde se pulse.
    const escritura = escrituraRecogida({ pedido: existing, me, gps, t, pallets: n });
    const ok = await setStage(existing.id, "picked_up", escritura.note, escritura.extra);
    setBusy(false);
    if (ok) { notify(t("Out for delivery", "En reparto")); onClose(); }
  };

  // Proof of delivery: stamp the signer + signature, then move to delivered.
  /** What still stands between this order and "delivered", in the order the
   * driver would hit it. Null when nothing does. Drives both the inline
   * warning and the disabled state, so the two can never disagree. */
  // Signatures are OFF unless an admin turns them on (see Settings). Off by
  // default because most deliveries here don't need one, and an empty
  // signature box between the driver and "delivered" is pure friction.
  const signatureOn = settings.pod_signature_enabled === true;

  /**
   * Is there anything left to actually collect at the tailgate?
   *
   * With signatures off and the proof requirement already met — either the
   * office doesn't demand proof, or the photos are already on the order — the
   * popup would only ask for a name nobody made mandatory. So pressing
   * Delivered goes straight through instead of putting a form in the way.
   *
   * When proof IS still owed, the sheet opens and says so; one tap is never
   * worth letting a delivery skip the evidence the office asked for.
   */
  // La misma regla que usa el botón de una parada en Mi ruta (D-218): vive en
  // lib/one-tap-stop.ts para que las dos pantallas no puedan discrepar.
  const podFormNeeded = pruebaPendiente(settings, fotosQueCuentan);

  // D-NEXT: una orden de cliente pide la foto de la entrega a quien la entregue; sin foto, una justificación
  // (`lib/foto-o-justificacion`). Va además de `require_pod`: lo que esa regla exige no se salta con una justificación.
  const pideFoto = !!existing && pideFotoDeLaEntrega(existing, settings.order_type_rules);
  const faltaLaFoto = pideFoto && !tieneFotoDeLaEntrega({ pedido: existing, yo: me.id, fotos: fotosOrden, eventos: events });
  // Se ofrece sin foto nueva, y también con ella si no se puede guardar ahora: no subió, o las de la orden no cargan sin señal.
  const seJustifica = faltaLaFoto && !podSinCumplir(settings, fotosQueCuentan, podSig)
    && (!fotosDeLaEntrega.length || falloAlSubir || !fotosOrden.listas);
  const sinFoto = seJustifica && justificacion !== null;

  /**
   * Who took each photo, ready for the grid.
   *
   * Resolved here rather than stored on the row: a name and a role change over
   * time, and the caption should show what someone IS, not what their title
   * was the day they pressed the shutter.
   */
  const photoCredits = useMemo(() => {
    const meta = fotosOrden.photo_meta;
    if (!meta) return undefined;
    const out: Record<string, { name: string; role: string } | undefined> = {};
    for (const [url, info] of Object.entries(meta)) {
      const who = users.find((u) => u.id === info?.by);
      if (who) out[url] = { name: who.full_name, role: roleLabel(who.role, lang) };
    }
    return out;
  }, [fotosOrden.photo_meta, users, lang]);

  /**
   * The order's history as one list, oldest first.
   *
   * Creation and approval live on the delivery row while everything else lives
   * in the event log, so they were rendered as two separate blocks — and the
   * event block runs newest-first. The result read backwards through its own
   * middle. Merging them and sorting by time is the only way the sequence
   * means anything.
   */
  const orderTimeline = useMemo(() => {
    if (!existing) return [];
    type Row = { key: string; label: string; by: string | null; at: string; note?: string | null };
    const rows: Row[] = [];
    if (existing.created_at) {
      rows.push({ key: "created", label: t("Created by", "Creado por"), by: existing.created_by, at: existing.created_at });
    }
    if (existing.approved_at) {
      rows.push({ key: "approved", label: t("Approved by", "Aprobado por"), by: existing.approved_by, at: existing.approved_at });
    }
    for (const e of events) {
      // Creation and approval already have a row of their own above; only drop
      // the approval event when that row is actually shown, so an approval is
      // never hidden entirely.
      if (e.kind === "created") continue;
      if (e.kind === "approved" && existing.approved_at) continue;
      rows.push({ key: e.id, label: eventLabel(e.kind, lang), by: e.created_by, at: e.created_at, note: e.note });
    }
    // Creation is pinned first no matter what the clock says. An auto-approving
    // store stamps approved_at during creation, and on FQ119 it landed two
    // seconds EARLIER — so a faithful sort put "Approved" above "Created",
    // which is the same kind of nonsense this whole change set out to fix.
    // An order cannot precede its own creation.
    const rank = (r: Row) => (r.key === "created" ? 0 : 1);
    return rows.sort((a, b) =>
      rank(a) - rank(b) || new Date(a.at).getTime() - new Date(b.at).getTime());
  }, [existing, events, lang, t]);

  /** El Invoice # de la que recoge el cliente (474), si aún no lo tiene: se pone aquí mismo y se guarda con la entrega. */
  const [facturaDeLaRecogida, setFacturaDeLaRecogida] = useState("");
  const pideFactura = recogeElCliente(existing) && !(existing?.invoice_num ?? "").trim();

  /** Lo que falta para la prueba de entrega. Con `exigeDatos` en falso (el admin) solo queda lo que no se podría guardar bien. */
  const faltaParaEntregar = (exigeDatos: boolean): string | null => {
    if (!existing) return null;
    if (pideFactura) {
      if (exigeDatos && !facturaDeLaRecogida.trim()) return t("Enter the invoice # before the customer takes it.", "Ponga la factura # antes de que el cliente se la lleve.");
      const mal = problemaDeNumeroDeFactura(facturaDeLaRecogida, { soDeLaOrden: ordenesDeVentaDe(deliveries, existing.id).find((s) => pareceSalesOrder(facturaDeLaRecogida, s.so_num))?.so_num ?? existing.so_num });
      if (mal) return t(mal.en, mal.es);
    }
    if (exigeDatos && podFormNeeded && !podName.trim()) return t("Enter who received the delivery.", "Ingrese quién recibió la entrega.");
    if (exigeDatos && deliveredElsewhere && !deliveredAddress.trim()) {
      return t("Enter the address where you actually delivered.", "Ingrese la dirección donde entregó realmente.");
    }
    // D-527: cuentan también las fotos tomadas al entregar, que aún no están en la orden (se guardan con la entrega).
    // Con fotos nuevas, se guardan JUNTO a las de la orden: sin estas cargadas se borrarían (D-562, 177).
    if (!sinFoto && fotosDeLaEntrega.length && !fotosOrden.listas) {
      return t("Loading the order's photos… try again in a moment.", "Cargando las fotos de la orden… inténtelo en un momento.");
    }
    if (!exigeDatos) return null;
    if (podSinCumplir(settings, fotosAlEntregar(fotosQueCuentan, fotosDeLaEntrega), podSig)) {
      // With signatures switched off there's only one way to satisfy this, so
      // say that rather than offering a choice the driver doesn't have.
      return signatureOn
        ? t("A signature or a material photo is required before delivering.", "Se requiere una firma o una foto del material antes de entregar.")
        : t("A material photo is required before delivering.", "Se requiere una foto del material antes de entregar.");
    }
    if (sinFoto && !textoDeLaJustificacion(justificacion)) {
      return t("Write why there is no photo, in a few words.", "Escriba en unas palabras por qué no hay foto.");
    }
    if (faltaLaFoto && !sinFoto && !fotosDeLaEntrega.length) {
      return t("Add a photo of the delivery, or say why you can't take it.", "Ponga la foto de la entrega, o diga por qué no puede tomarla.");
    }
    return null;
  };
  const podBlocker = faltaParaEntregar(!pasaSinDatos);
  /** Al admin se le dice lo que falta, pero confirma igual. */
  const podAviso = podBlocker ? null : faltaParaEntregar(true);

  const deliverWithPod = async () => {
    if (!existing) return;
    // Same check that greys out the button and prints the warning above it —
    // kept in one place so the two can't drift apart and leave a driver
    // pressing a button that silently refuses.
    if (podBlocker) { notify(podBlocker); return; }
    // Hay fotos aún comprimiéndose (D-527; D-637): entregar ahora las dejaría fuera.
    if (fotosProcesando) return;
    setBusy(true);
    // Stamp where the driver actually is. Never blocks: resolves to null if the
    // device refuses, has no signal, or the page isn't served over HTTPS — and
    // a fix that's still coming is attached afterwards rather than waited on.
    // La que recoge el cliente (474) se marca en la tienda: ahí no hay parada que ubicar.
    const recoge = recogeElCliente(existing);
    const { immediate, eventual } = recoge ? { immediate: Promise.resolve(null), eventual: Promise.resolve(null) } : captureLocationSplit();
    const gps = await immediate;
    if (!gps && !recoge) void attachLateFix(existing.id, eventual, "pod");
    const altAddr = deliveredElsewhere ? deliveredAddress.trim() : "";
    // Las fotos tomadas al entregar (D-527) van en ESTA escritura, firmadas por quien entrega: es la única en la que el
    // guard le deja al chofer tocar las fotos (al pasar de `picked_up` a `delivered`).
    const ahora = new Date().toISOString();
    // `podBlocker` ya paró si hay fotos nuevas y las de la orden no han llegado; esto lo vuelve a mirar en el sitio
    // donde se escribe, por si un día alguien cambia el orden de arriba.
    if (!sinFoto && fotosDeLaEntrega.length && !fotosOrden.listas) { setBusy(false); return; }
    // Las fotos de la cámara son `data:` hasta aquí; se suben al cubo ANTES de escribir la entrega (178, D-565) y la fila
    // guarda sus rutas. Si una no sube (el cubo no existe, sin red), no se entrega: la orden no se guarda a medias.
    // D-NEXT: con justificación no se sube ninguna; la foto que no pudo subir se queda en la ficha mientras siga abierta.
    let fotosSubidas: string[] = sinFoto ? [] : fotosDeLaEntrega;
    if (fotosSubidas.length) {
      const subida = await subirFotos(fotosDeLaEntrega);
      if (!subida.ok) {
        setFalloAlSubir(true);
        notify(t(`Couldn't upload the delivery photo: ${subida.message}. Nothing was saved.`, `No se pudo subir la foto de la entrega: ${subida.message}. No se guardó nada.`));
        setBusy(false);
        return;
      }
      fotosSubidas = subida.rutas;
    }
    // Lote 2: las fotos que ya tiene la orden se leen de la base justo antes, no de la pantalla, para no reescribir
    // («pisar») las que otra persona subió después de abrirla. Si no se pueden leer, no se entrega.
    const enBase = fotosSubidas.length ? await leerFotosDeLaOrden(createClient() as unknown as LectorDeFotos, existing.id) : null;
    if (fotosSubidas.length && !enBase) {
      setFalloAlSubir(true);
      notify(t("Could not read the order's photos; nothing was delivered. Try again.", "No se pudieron leer las fotos de la orden; no se entregó. Reintente."));
      setBusy(false);
      return;
    }
    const fotos = enBase ? fotosAlEntregar(enBase.photos, fotosSubidas) : null;
    const pod = {
      pod_received_by: podName.trim() || null,
      pod_signature: podSig,
      pod_delivered_at: ahora,
      pod_lat: gps?.lat ?? null,
      pod_lng: gps?.lng ?? null,
      pod_accuracy: gps?.accuracy ?? null,
      delivered_address: altAddr || null,
      ...(fotos ? { photos: fotos, photo_meta: autoresDeFotos(fotos, enBase?.photo_meta ?? null, me.id, ahora) } : {}),
      ...(pideFactura && facturaDeLaRecogida.trim() ? { invoice_num: facturaDeLaRecogida.trim() } : {}),
    };
    // The audit note reports an off-address delivery loudly so the office sees it.
    const notaDeLaEntrega = altAddr
      ? t(`⚠ Delivered at a DIFFERENT address: ${altAddr} (ordered: ${existing.delivery_address || "—"}). Received by ${podName.trim() || "—"}`,
          `⚠ Entregado en OTRA dirección: ${altAddr} (pedido: ${existing.delivery_address || "—"}). Recibido por ${podName.trim() || "—"}`)
      : recoge
        ? t(`Customer picked up at the store${podName.trim() ? ` — ${podName.trim()}` : ""}`, `El cliente la recogió en la tienda${podName.trim() ? ` — ${podName.trim()}` : ""}`)
      : podName.trim()
        ? t(`Received by ${podName.trim()}`, `Recibido por ${podName.trim()}`)
        : t("Delivered", "Entregado");
    const motivoSinFoto = sinFoto ? textoDeLaJustificacion(justificacion) : null;
    const note = motivoSinFoto ? notaSinFoto(notaDeLaEntrega, motivoSinFoto, t) : notaDeLaEntrega;
    // «Entregado» sin haberla recogido antes (`puedeEntregarSinRecoger`): la base no deja ese salto al chofer, así que
    // primero va la recogida, con la misma escritura que «Recogido» (y la nota de «sin listo» si la etapa lo pide), y luego
    // la entrega. Si la recogida falla, no se entrega nada. Si la entrega falla, la orden se queda recogida (`picked_up`).
    if (recoge) {
      const como = comoMarcaLaRecogida(me, existing);
      if (!como) { setBusy(false); return; }
      // Almacén, desde «Lista»: sus dos pasos de siempre. Si el segundo falla, queda recogida y el botón sigue.
      if (como === "con_recogida" && !(await setStage(existing.id, "picked_up", t("Customer pickup", "Recoge el cliente"), pod.invoice_num ? { invoice_num: pod.invoice_num } : undefined))) { setBusy(false); return; }
    } else if (existing.stage !== "picked_up") {
      if (!puedeEntregarSinRecoger(me, existing)) { setBusy(false); return; }
      const sinListo = (ETAPAS_QUE_SE_RECOGEN_SIN_LISTO as readonly string[]).includes(existing.stage ?? "");
      const notaSinListoDefecto = NOTA_SIN_LISTO_POR_OMISION[lang];
      const recogida = escrituraRecogida({ pedido: existing, me, gps, t });
      const notaDeLaRecogida = sinListo ? notaDeRecogidaSinListo(notaSinListoDefecto, recogida.note, lang) : recogida.note;
      const recogidaOk = await setStage(existing.id, "picked_up", notaDeLaRecogida, recogida.extra);
      if (!recogidaOk) { setBusy(false); return; }
      if (!gps) void attachLateFix(existing.id, eventual, "pickup");
      if (sinListo) {
        void pushNotifs(avisosDeRecogidaSinListo({
          users, actorId: me.id, pedido: existing, tiendas: settings.stores,
          etiqueta: `#${orderLabel(existing)}`, nota: notaSinListoDefecto, chofer: me.full_name,
        }));
      }
    }
    // Persist POD fields + the stage move in ONE write so nothing clobbers them.
    const ok = await setStage(existing.id, "delivered", note, pod);
    setBusy(false);
    if (ok) {
      notify(recoge ? t("Picked up by the customer", "Recogida por el cliente") : podAviso ? t("Delivered — without the complete proof of delivery", "Entregado — sin la prueba de entrega completa") : motivoSinFoto ? t("Delivered — reason for no photo saved", "Entregado — justificación guardada") : t("Delivered — proof captured", "Entregado — comprobante guardado"));
      // Keep the dialog open on a success screen so the driver can print the slip.
      setShowPod(false);
      setJustDelivered({ ...existing, stage: "delivered", ...pod, updated_at: new Date().toISOString() });
    }
  };

  /* The camera belongs HERE, not only further up the order.
  A driver who reached this sheet and was told "a material
  photo is required" had nowhere in it to take one — so he
  typed the name, pressed Confirm, and nothing happened. The
  requirement has to be satisfiable where it is demanded. */
  /* D-527: las fotos de este paso se guardan CON la entrega, en la misma
  escritura, y no al tomarlas: el guard (157) no le deja al chofer tocar las fotos de una orden en reparto
  sin cambiar de etapa —ese `updateDelivery` le contestaba «You cannot edit an order in the picked_up
  stage»—, y al pasar a entregada sí. Cancelar este paso no las pierde mientras la ficha siga abierta.
  Nota D-637: ya no se llega con la cámara abierta; aquí están las tres opciones —«📸 Varias fotos» (la
  ráfaga dentro de la app), «📷 Una foto» (la cámara del teléfono) y «🖼 Galería» (varias ya tomadas)—. */
  // D-NEXT: en una orden de cliente va lo primero de la prueba, con la justificación debajo.
  const fotosDeLaPrueba = (!!settings.require_pod || entregaConCamara(me.role) || fotosDeLaEntrega.length > 0 || pideFoto) && (
    <div style={{ marginTop: 12 }} data-fotos-de-la-entrega>
      <label>
        📷 {pideFoto && laRecogen ? t("Photo of the pickup", "Foto de la recogida") : pideFoto ? t("Photo of the delivery", "Foto de la entrega") : t("Delivery photo", "Foto de la entrega")}
        {!pasaSinDatos && (podSinCumplir(settings, fotosAlEntregar(fotosQueCuentan, fotosDeLaEntrega), podSig) || (faltaLaFoto && !sinFoto && !fotosDeLaEntrega.length)) && (
          <span style={{ color: "var(--amber)", marginLeft: 6 }}>· {t("required", "requerida")}</span>
        )}
      </label>
      {fotosQueCuentan.length > 0 && (
        <div className="hint" style={{ marginTop: 0, marginBottom: 4 }}>
          {!pideFoto ? t(`The order already has ${fotosQueCuentan.length} photo(s).`, `La orden ya tiene ${fotosQueCuentan.length} foto(s).`)
            : !faltaLaFoto ? t("✓ You already added a photo of this delivery.", "✓ Ya agregó una foto de esta entrega.")
            : t(`The order has ${fotosQueCuentan.length} photo(s) from before. Yours of the delivery is missing.`, `La orden tiene ${fotosQueCuentan.length} foto(s) de antes. Falta la suya de la entrega.`)}
        </div>
      )}
      <PhotoUpload photos={fotosDeLaEntrega} disabled={busy} onChange={setFotosDeLaEntrega} t={t} rafaga onOcupado={setFotosProcesando} />
      {falloAlSubir && fotosDeLaEntrega.length > 0 && (
        <div className="hint" role="alert" data-foto-no-subio style={{ marginTop: 6, color: "var(--red)", fontWeight: 600 }}>
          {t("The photo didn't upload. It's still here.", "La foto no subió. Sigue aquí.")}{" "}
          {seJustifica ? t("Try again, or deliver with a reason.", "Intente otra vez, o entregue con una justificación.") : t("Try again.", "Intente otra vez.")}
        </div>
      )}
      {seJustifica && (
        <JustificacionSinFoto valor={justificacion} onChange={setJustificacion} hayFotoSinSubir={fotosDeLaEntrega.length > 0} disabled={busy || fotosProcesando} t={t} />
      )}
    </div>
  );

  // Auto-assign suggestion (#6): least-loaded driver across active orders.
  const suggestAndSet = () => {
    const name = suggestDriver(driverNames(users), deliveries);
    if (name) { set("assigned_driver", name); notify(t(`Suggested: ${name}`, `Sugerido: ${name}`)); }
    else notify(t("No drivers configured.", "No hay choferes configurados."));
  };

  // Window conflict (#5): other active orders with the same driver + date + overlapping window.
  const conflicts = (existing || d.assigned_driver)
    ? windowConflicts({ id: existing?.id, assigned_driver: d.assigned_driver, delivery_date: d.delivery_date, delivery_windows: d.delivery_windows }, deliveries)
    : [];

  const remove = async () => {
    if (!existing) return;
    if (!(await confirmAction(
      t(`Delete order #${orderLabel(existing)}? This cannot be undone.`, `¿Eliminar la orden #${orderLabel(existing)}? No se puede deshacer.`),
      { danger: true, confirmLabel: t("Delete", "Eliminar") },
    ))) return;
    // Solo se da por borrada si la base devolvió la fila (D-383): un DELETE que la política no deja
    // pasar vuelve limpio con cero filas, y el proveedor ya avisó de por qué.
    const borrada = await deleteDelivery(existing.id);
    if (!borrada) return;
    notify(t("Order deleted", "Orden eliminada"));
    onClose();
  };

  // Deshacer y borrar, espejo de la 142 (D-383). Almacén solo deshace en órdenes de sus tiendas, y
  // borrar es del admin, del autor del borrador, y de office/gerente en los borradores de su tienda.
  const deshaceAqui = !!existing && puedeDeshacer(me.role, existing.stage, ordenDeMisTiendas(existing, me.store, settings.stores));
  const borraAqui = !!existing && puedeBorrar(me, existing, settings.stores);

  // Log a repeat delivery (warehouse error, damage, etc.) as a NEW order linked
  // to this one, re-entering the flow as "approved" for the warehouse to redo.
  // The link + reason make repeats measurable for the end-of-week review.
  /**
   * «Registrar reentrega» (D-276 → D-618, 2026-10-20): la reentrega es una CARGA MÁS de la misma orden («FV115 a» entregada,
   * «FV115 b» lo que falta), no una orden con código nuevo. El dueño: «no me creó la orden como FV115 A y B». Lo hace la
   * base (`reentrega_como_carga`, 185): copia la orden sin sellos, letra siguiente, los pallets que faltan, aprobada,
   * enlazada por `redelivery_of` con la razón, y el cargo como costo de entrega. `borradorDeReentrega` queda para el modo
   * de enseñanza (allí no hay base).
   */
  const recordRedelivery = async () => {
    if (!existing || !redeliverReason.trim()) return;
    const pallets = Number(redeliverPallets);
    if (!(pallets > 0)) { notify(t("How many pallets are left?", "¿Cuántos pallets faltan?")); return; }
    setBusy(true);
    const src = existing;
    const chg = redeliverCharge.trim() === "" ? 0 : Number(redeliverCharge);
    let id: string | null = null;
    if (teaching) {
      const row = await addDelivery(borradorDeReentrega(src, { cargo: redeliverCharge, motivo: redeliverReason }));
      id = row?.id ?? null;
    } else {
      id = await reentregaComoCarga(src.id, pallets, redeliverReason.trim(), chg);
    }
    setBusy(false);
    if (id) {
      if (chg > 0) await addNote(id, `Re-delivery additional charge: $${chg.toFixed(2)}`);
      notify(t(`Re-delivery logged as a new load of order #${orderLabel(src)}`, `Reentrega registrada como carga nueva de la orden #${orderLabel(src)}`));
      setRedeliverCharge(""); setRedeliverReason(""); setRedeliverPallets("");
      onClose();
    }
  };

  // Clone this order into a fresh draft (repeat customers, standing orders). Qué se copia y qué no,
  // en `lib/order-duplicate` (D-286), que es donde se puede leer y probar.
  const duplicate = async () => {
    if (!existing) return;
    const payload: Draft = borradorDuplicado(existing, fechaPorDefectoManana());
    // El PO y el SO se copian a propósito, así que la copia puede chocar con una orden que ya existe:
    // misma cuenta, misma fecha y mismo PO. Se avisa ANTES de crearla y se deja seguir, como el aviso
    // de factura duplicada. No se mete en `passesChecks`: ese camino es el de enviar, y esto es crear.
    const choca = duplicateOf(payload);
    if (choca && !(await confirmAction(t(
      `Order #${orderLabel(choca)} already has the same account, delivery date and PO. Duplicate anyway?`,
      `La orden #${orderLabel(choca)} ya tiene la misma cuenta, fecha y PO. ¿Duplicar de todos modos?`,
    )))) return;
    setBusy(true);
    const row = await addDelivery(payload);
    setBusy(false);
    if (row) {
      notify(t(`Duplicated as #${orderLabel(row)} (draft)`, `Duplicada como #${orderLabel(row)} (borrador)`));
      setCopia(row);
      // El formulario también pasa a la copia: con el de la original, «Guardar» mandaba a la copia los datos (y el id) de la
      // otra orden, y la base lo rechazaba («duplicate key … deliveries_pkey», 2026-12-26). Lo que quedara a medias, fuera.
      setD(row);
      setPinDraft(null); setPinDraftSource(null); setShowPinPicker(false); setPuntoDeDireccion(null);
      setSharedInvoice(false); setIntentoDeEnvio(false);
      setDepartedAt(row.departed_at ?? null); setArrivedAt(row.arrived_at ?? null);
      routeSeq.current++; setRouting(false); setRouteErr(""); // una ruta de la original que llegue tarde no escribe aquí
      setEditing(false);
    }
  };

  // ---- Saved pickup / dropoff points ----
  // Pickup options = the stores (always valid pickup points) + any saved extras.
  const pickupOptions = useMemo(() => {
    const seen = new Set<string>();
    return [...settings.stores, ...(settings.pickup_locations ?? [])].filter((l) => {
      if (!l.name || seen.has(l.name)) return false;
      seen.add(l.name);
      return true;
    });
  }, [settings.stores, settings.pickup_locations]);

  // D-782 (223): con recogida libre, el desplegable no ofrece nuestras tiendas (Roberto: «pickup is not a store»), solo
  // los puntos de recogida guardados que no son tienda.
  const opcionesDeRecogidaDelTipo = useMemo(
    () => (recogidaLibreDelTipo ? opcionesDeRecogidaLibre(settings.stores, settings.pickup_locations) : pickupOptions),
    [recogidaLibreDelTipo, settings.stores, settings.pickup_locations, pickupOptions],
  );

  const deliveryOptions = settings.delivery_locations ?? [];

  // Account options: saved accounts (with a contact + phone attached) plus
  // every distinct account name already used on a past order that hasn't
  // been saved with contact info yet — so the list is never missing one,
  // but only saved accounts auto-fill Contact / Delivery Phone Number.
  const savedAccounts = settings.accounts ?? [];

  // Account names (lowercased) that already have at least one Intertienda order
  // in their history — picking such an account defaults the new order to
  // Intertienda, even if it was never saved with the branch flag.
  const intertiendaAccounts = useMemo(() => {
    const s = new Set<string>();
    for (const x of deliveries) {
      if (x.order_type === "Intertienda") {
        const a = (x.account || "").trim().toLowerCase();
        if (a) s.add(a);
      }
    }
    return s;
  }, [deliveries]);

  // La lista maestra de la app de Clientes (D-689, migración 203). Si la función aún no existe o falla, queda vacía y
  // el campo ofrece lo de antes: cuentas guardadas y nombres de órdenes pasadas.
  const [clientesMaestros, setClientesMaestros] = useState<ClienteParaOrden[]>([]);
  useEffect(() => {
    let vivo = true;
    void createClient().rpc("cuentas_de_clientes").then(({ data, error: e }) => {
      if (vivo && !e && Array.isArray(data)) setClientesMaestros(data as ClienteParaOrden[]);
    });
    return () => { vivo = false; };
  }, []);

  const opcionesConOrigen = useMemo(() => opcionesDeCuenta({
    clientes: clientesMaestros,
    guardadas: savedAccounts,
    pasadas: deliveries.map((x) => x.account),
    intertiendaPasadas: intertiendaAccounts,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [clientesMaestros, deliveries, settings.accounts, intertiendaAccounts]);
  const accountOptions = useMemo(() => opcionesConOrigen.map((o) => o.nombre), [opcionesConOrigen]);
  // La marca solo tiene sentido si Clientes respondió: sin la 203, todas serían «no está en Clientes».
  const origenDeCuenta = useMemo(() => {
    const m = new Map<string, OrigenDeCuenta>();
    if (clientesMaestros.length) for (const o of opcionesConOrigen) m.set(o.nombre, o.origen);
    return m;
  }, [opcionesConOrigen, clientesMaestros.length]);

  const saveAccount = (rec: AccountRecord) => {
    const next = [...savedAccounts.filter((a) => a.name.toLowerCase() !== rec.name.toLowerCase()), rec];
    saveSettings({ accounts: next });
    notify(t(`Saved "${rec.name}" as an account`, `"${rec.name}" guardado como cuenta`));
  };

  const savePickupLocation = (loc: NamedLocation) => {
    saveSettings({ pickup_locations: [...(settings.pickup_locations ?? []), loc] });
    notify(t(`Saved "${loc.name}" as a pickup point`, `"${loc.name}" guardado como punto de recolección`));
  };

  const saveDeliveryLocation = (loc: NamedLocation) => {
    saveSettings({ delivery_locations: [...(settings.delivery_locations ?? []), loc] });
    notify(t(`Saved "${loc.name}" as a dropoff site`, `"${loc.name}" guardado como sitio de entrega`));
  };

  // La pastilla de la cabecera: «Received» si la recibió almacén (D-409), con los eventos de ESTA orden.
  // Y «📷» si el chofer subió fotos y esta persona puede verlas (D-577), contadas como las cuenta la ficha (`fotosQueCuentan`).
  // D-NEXT: Recogido/Entregado que marcó otra persona, no el chofer: en rojo, y la frase a la vista (en un teléfono no hay `title`).
  const marcaDeEtapa = existing ? marcadoPor({ id: existing.id, stage, assigned_driver: existing.assigned_driver }) : null;
  const info: Pastilla = existing ? pastillaDeEtapa({ id: existing.id, stage, photo_count: fotosQueCuentan.length }, idsRecibidasPorAlmacen(events), lang, me, marcaDeEtapa) : { texto: stageLabel(stage, lang), color: stageInfo(stage).color };

  // ---- Unsaved-changes lock ----
  // The form must never vanish mid-typing. Any edit makes it "dirty", and the
  // backdrop / ✕ then ask before discarding.
  const dirty = editing && JSON.stringify(d) !== JSON.stringify(existing ?? EMPTY);
  const requestClose = async () => {
    if (dirty && !(await confirmAction(t(
      "You have unsaved changes to this order. Discard them?",
      "Tiene cambios sin guardar en esta orden. ¿Descartarlos?",
    ), { danger: true, confirmLabel: t("Discard", "Descartar") }))) return;
    onClose();
  };

  // Field editability: sales owns order data, warehouse owns fulfillment data.
  const salesFields = editing && alcance === "todo" && (isNew || me.role === "sales" || me.role === "admin" || ordersLikeOfficeManager(me.role));
  /** Ventas cambiando SOLO la fecha de una orden suya (D-480): un campo en vez del formulario. */
  const soloFecha = editing && !isNew && alcance === "solo_fecha";
  // Fecha pendiente (pedido del dueño): programar una orden sin fecha todavía; logística le pone el día después
  // (cae sola en la vista «Expiradas y sin fecha» del Gestor). Pendiente = sin `delivery_date`: basta con dejar la fecha
  // vacía. La casilla que lo repetía se quitó (dueño, 2026-12-28); vaciar la fecha guarda null, como hacía ella.
  const fechaPendiente = !d.delivery_date;
  const ponFecha = (v: string) => set("delivery_date", v || null);
  // True when an existing order is being pushed to a LATER delivery date (a
  // reprogram) — the cue to offer the "deliver first thing in the morning" flag.
  const rescheduledForward = !!existing?.delivery_date && !!d.delivery_date && d.delivery_date > existing.delivery_date;
  const whFields = editing && (me.role === "warehouse" || me.role === "admin");

  /**
   * La tarifa la escriben ventas Y ALMACÉN (D-373). Gate propio, ni `salesFields` ni `whFields`: almacén no entra en los
   * campos de ventas ni ventas en los de almacén; lo único que comparten es este.
   *
   * D-146 hizo que almacén confirmara la tarifa en un diálogo antes de «Comenzar preparación», y D-340 quitó ese diálogo
   * porque el dueño pidió quitarle el bloqueo. Con el diálogo se fue también **la escritura** —lo dejó dicho la propia
   * entrada de D-340— y desde entonces almacén VE la tarifa y no la puede cambiar por ningún lado. El dueño, el 2026-09-23:
   * «delivery fee in customer isn't working for warehouse».
   *
   * Se le devuelve entera, no solo cuando está vacía: en la medición de D-340 almacén **corrigió** la tarifa en 25 de 46
   * órdenes, así que limitarlo a rellenar huecos le quitaría el uso que tenía. Lo que faltaba cuando se cerró —que quedara
   * rastro— ya está: desde D-372 el historial guarda «Delivery Fee: 50 → 75».
   */
  const tarifaEditable = salesFields || whFields;
  // Warehouse may edit only pallets + prepared status; temp & driver are admin-only.
  const adminFields = editing && me.role === "admin";
  // The Warehouse / Fulfillment section is only shown to warehouse & admin.
  const showWarehouse = me.role === "warehouse" || me.role === "admin";

  // Close the confirmation by itself. Nothing on that screen needs an action,
  // and a driver with the tailgate open shouldn't have to dismiss it.
  useEffect(() => {
    if (!justDelivered) return;
    const id = setTimeout(() => onCloseRef.current(), 1000);
    return () => clearTimeout(id);
  }, [justDelivered]);

  // ---------- DELIVERED SUCCESS SCREEN ----------
  // A one-second confirmation, not a form. The driver has already done the
  // work; this exists only to show it landed — delivered, who signed, and the
  // signature itself — then get out of the way so they can drive on.
  if (justDelivered) {
    return (
      <div className="overlay" onClick={onClose}>
        <div className="modal" style={{ maxWidth: 460, textAlign: "center" }}>
          <div style={{ fontSize: 44 }}>✅</div>
          <h3 style={{ marginTop: 8 }}>{t("Delivered", "Entregado")} #{orderLabel(justDelivered)}</h3>
          {justDelivered.pod_received_by && (
            <div className="sub" style={{ justifyContent: "center" }}>
              {t("Received by", "Recibido por")} <b>{justDelivered.pod_received_by}</b>
            </div>
          )}
          {justDelivered.pod_signature && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={justDelivered.pod_signature} alt={t("Signature", "Firma")} style={{ maxHeight: 110, background: "#fff", border: "1px solid var(--line)", borderRadius: 8, margin: "10px auto 0", display: "block" }} />
          )}
        </div>
      </div>
    );
  }

  // The workflow buttons for the order being viewed. Built once here because
  // they render in two different places: the modal footer for office roles, and
  // inside the driver's delivery card (under the notes) for drivers.
  // Desde D-497 son UN botón principal y el menú «Acciones ▾» con todo lo demás —también Duplicar, Eliminar,
  // Marcar entregada ya, Deshacer etapa y Registrar reentrega, que eran botones sueltos fuera de aquí—.
  const stageActions = existing ? (
    <StageActions me={me} stage={stage} busy={busy} pedido={existing}
      deArriba={deArriba.acciones} ranura={ranuraDeAcciones}
      onEdit={() => setEditing(true)}
      edicion={alcance}
      onMove={move}
      etapaDeEnvio={etapaDeEnvio}
      showReject={showReject}
      setShowReject={setShowReject}
      rejectReason={rejectReason}
      showCancel={showCancel}
      setShowCancel={setShowCancel}
      cancelListo={!faltaParaAnular(cancelReason, cancelNote, motivos, lang)}
      onPrint={() => printDeliverySlip(existing, settings, users, lang)}
      onPrintPolicy={() => imprimePolitica(existing.customer_lang ?? lang, existing)}
      // D-527: el chofer, al pulsar «Marcar entregado», va siempre a la prueba de entrega. Nota D-637: ya NO abre la
      // cámara por su cuenta («no que se lo imponga»): la prueba enseña «📸 Varias fotos», «📷 Una foto» y «🖼 Galería»
      // y él elige. Los demás, como antes.
      // El cliente se la llevó (474): siempre por la hoja, para la foto o la justificación y el Invoice # si falta.
      onClienteRecogio={() => setShowPod(true)}
      onRequestDeliver={() => {
        if (entregaConCamara(me.role)) { setShowPod(true); return; }
        // D-NEXT: y quien no es chofer (almacén, admin), también, si es de cliente y le falta la foto de la entrega.
        if (podFormNeeded || faltaLaFoto) setShowPod(true); else void deliverWithPod();
      }}
      podOpen={showPod}
      onAddMaterial={() => { setMatFactura(""); setMatPallets(String(existing.est_pallets ?? "")); setShowAddMaterial(true); }}
      onRequestStart={comenzarPreparacion}
      onRequestReady={() => setShowReadyConfirm(true)}
      pickupConfirmOpen={showPickupConfirm}
      onRequestPickup={() => { setPickupPallets(String(existing.actual_pallets ?? existing.est_pallets ?? "")); setShowPickupConfirm(true); }}
      onConfirmPickup={() => confirmPickup()}
      onQuickPickup={() => confirmPickup(existing.actual_pallets ?? existing.est_pallets ?? 0)}
      onCancelPickup={() => setShowPickupConfirm(false)}
      departedAt={departedAt}
      onDepart={depart}
      // D-520: también la llegada que el chofer marcó con «📍 Llegué» en «Mi ruta» (un evento): sin esto, la ficha le
      // volvía a ofrecer «Llegué a la parada» a quien ya llegó.
      arrivedAt={arrivedAt ?? llegadasDeParadas(events, todayISO()).get(existing.id)?.entregar ?? null}
      onArrive={arrive}
      puedeRecibirla={puedeRecibirla}
      onReceive={() => void recibir()}
      // «↩ Deshacer recogido» del chofer (D-527): la misma regla que el botón de «Mi ruta», con el historial de esta orden.
      deshacerRecogida={deshacerRecogida({ pedido: { ...existing, stage }, yo: me, eventos: events, rechazada: marcasDeParadas(events).has(existing.id) })}
      onDeshacerRecogida={() => void deshacerRecogidaDelChofer()}
      // «Recoger de todos modos» (D-527, 168): su paso, con la nota obligatoria.
      sinListo={{
        abierto: showSinListo, nota: notaSinListo, setNota: setNotaSinListo,
        abrir: () => setShowSinListo(true), cerrar: () => { setShowSinListo(false); setNotaSinListo(""); },
        confirmar: () => void recogerSinListo(), tienda: existing.pickup_name || existing.store || null,
      }}
      deshaceAqui={deshaceAqui}
      borraAqui={borraAqui}
      motivoDeSaltoAbierto={showEntregarYa || showDeshacer}
      onEntregarYa={() => { setMotivoDeSalto(""); setShowEntregarYa(true); }}
      onDeshacer={() => { setMotivoDeSalto(""); setShowDeshacer(true); }}
      reentregaAbierta={showRedeliver}
      onReentrega={() => setShowRedeliver(true)}
      onDuplicate={() => void duplicate()}
      onDelete={() => void remove()}
      reportaFalta={!teaching && puedeReportarFalta(me)}
      onReportarFalta={() => setShowFalta(true)}
      devolucion={ofertaDeDevolucion(me, existing, deliveries, teaching)}
      onIniciarDevolucion={() => setShowDevolucion(true)}
      onRestaurar={() => setShowRestaurar(true)}
    />
  ) : null;

  const fichaNueva = TIPOS_NUEVOS.find((x) => x.valor === tipoNuevo)?.fichaPropia === true;
  if (isNew && nuevoFormulario && fichaNueva && showFullForm && tipoNuevo) {
    return (
      <div className="overlay">
        <div className="modal">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
            <h3>{t("New delivery order", "Nueva orden de entrega")}</h3>
            <button className="btn btn-sm" onClick={onClose} style={{ flex: "0 0 auto" }}>✕</button>
          </div>
          {borradorNuevo.casilla && <div className="sub" data-nuevo-formulario style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <input id="nuevo-formulario" type="checkbox" style={{ width: "auto", margin: 0 }} checked={true} onChange={(e) => { setNuevoFormulario(e.target.checked); setShowFullForm(false); }} />
              <span onClick={() => { setNuevoFormulario(false); setShowFullForm(false); }} style={{ cursor: "pointer" }}>{t("New form (draft)", "Nuevo formulario (borrador)")}</span>
            </div>}
          <FormularioNuevoBorrador campos={CAMPOS_DE_LA_FICHA} me={me} tipo={tipoNuevo} semilla={d} onClose={onClose} onAtras={() => setShowFullForm(false)} />
        </div>
      </div>
    );
  }

  return (
    <>
    {/* Viewing an existing order: clicking the backdrop closes it. While EDITING
        (or creating), a backdrop click does nothing — the only way out is the ✕
        or a button, so a stray click can't discard in-progress edits. */}
    <div className="overlay" data-atras-guarda={dirty ? "propia" : "fotos"}
      onMouseDown={(e) => { overlayDownRef.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && overlayDownRef.current && !isNew && !editing) requestClose(); }}>
      <div className="modal" ref={fichaRef}>
        {/* DOS filas, y solo dos (D-152).
            -------------------------------------------------------------------
            La primera es el número de orden y la ✕. La segunda es TODO lo demás
            —etapa, tipo, factura, fecha, ventana, pallets— en una sola tira de
            pastillas que se envuelve.

            Antes eran cinco: el título, una fila de etiquetas, la lista de
            facturas, y a la derecha tres pastillas apiladas cada una en su
            renglón, porque un contenedor con `flex-wrap` y ancho estrecho apila
            en vez de envolver. Cinco renglones de cabecera en un móvil son media
            pantalla gastada antes de llegar a la primera parada. */}
        <div className={isNew ? "orden-cabecera" : "orden-cabecera orden-cabecera-abierta"} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3>
              {isNew ? t("New delivery order", "Nueva orden de entrega") : `${t("Order", "Orden")} #${orderLabel(existing!)}`}
              {/* D-898 (256): un paso de transferencia por relevo lleva su pastilla junto al número («Orden #Tr-1111-a»). */}
              {!isNew && existing && <PastillaDeRelevo d={existing} lang={lang} style={{ marginLeft: 8 }} />}
              {!isNew && existing && <PastillaDeDevolucion d={existing} lang={lang} style={{ marginLeft: 8 }} />}
              {!isNew && existing && <PastillaDeRegreso d={existing} lang={lang} />}
              {!isNew && existing && <EtiquetaDelPasoAnterior d={existing} todas={deliveries} lang={lang} style={{ marginLeft: 8 }} />}
              {!isNew && existing && <EtiquetaDeSO d={existing} todas={deliveries} lang={lang} style={{ marginLeft: 8 }} />}
              {dirty && <span className="sema" style={{ background: "var(--amber)", color: "#fff", marginLeft: 8 }}>● {t("Unsaved", "Sin guardar")}</span>}
            </h3>
            <div className="sub" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {isNew ? t("Fill in the order details, then save as draft or submit for approval.", "Complete los datos de la orden, luego guárdela como borrador o envíela a aprobación.") : (
                <>
                  <span className="sema" title={tituloDeEtapa(info)} style={{ background: info.color, color: "#fff" }}><TextoDeEtapa p={info} /></span>
                  {info.marcadoPorOtro && <span data-marcado-por-otro-texto style={{ color: "var(--red, #dc2626)", fontWeight: 700, fontSize: 13 }}>{info.marcadoPorOtro}</span>}
                  {/* Saltada hoy o rechazada por el cliente (D-487), con la razón: lo primero que logística tiene que ver. */}
                  {existing && <PastillaDeMarca m={marcasDeParadas(events, todayISO()).get(existing.id)} lang={lang} />}
                  {/* The two things a driver reads off the paperwork, right at
                      the top instead of buried in the detail rows below. Both
                      wrap fully — an order can carry several invoices, and a
                      half-shown number is worse than none. */}
                  {/* Tipo, bandera de tarifa y facturas: para todos MENOS el chofer (D-153).
                      ---------------------------------------------------------------------
                      Reordenar no bastaba. En un móvil la fila mide unos 330 px y estas
                      pastillas suman más del doble, así que envolvían hicieran lo que
                      hicieran. Para que sean DOS filas de verdad hay que quitar cosas, y
                      la pregunta correcta no es cuál cabe sino **cuál usa el chofer ahí
                      arriba**:

                        · El tipo de orden no cambia nada de lo que hace en la calle.
                        · La bandera de tarifa no la puede arreglar — es del almacén y la
                          oficina, y a él solo le ocupa sitio.
                        · Las facturas sí las necesita, pero **en la parada**, no de un
                          vistazo: se bajan al paso 2, donde tienen la tarjeta entera de
                          ancho y no empujan nada. */}
                  {me.role !== "driver" && (
                    <>
                      {existing?.order_type && <span className="hdr-chip">{subtipoDelExistente === "customer" ? t(TEXTO_DEL_SUBTIPO.customer.en, TEXTO_DEL_SUBTIPO.customer.es) : tipoQueSeLee(existing, settings.order_type_rules, lang)}</span>}
                      {/* Junto a la etapa (D-148): quien abre la orden lo ve antes de leer
                          nada, y sin desplegar los detalles. */}
                      {sinCobrar && (
                        <span className="sema" style={{ background: "var(--red)", color: "#fff" }}>
                          🚩 {existing?.delivery_fee == null ? t("NO FEE", "SIN TARIFA") : t("FEE $0", "TARIFA $0")}
                        </span>
                      )}
                      {documento?.numero && (
                        <span className="hdr-chip hdr-chip-num">
                          {documento.corto} {documento.numero}
                        </span>
                      )}
                    </>
                  )}
                  {/* Fecha, ventana y pallets, en la misma tira (D-151, colocadas
                      aquí en D-152). Ocupaban tres tarjetas del ancho de la
                      pantalla para tres datos de una línea. Solo para el chofer:
                      la oficina los tiene en la tabla de detalle, donde además
                      puede filtrarlos. */}
                  {me.role === "driver" && (
                    <>
                      {/* Fecha y ventana en UNA pastilla, y el año fuera: el chofer
                          entrega hoy o mañana, no en 2027, y cada pastilla de más es
                          la que hace que la fila se parta en dos. */}
                      <span className="hdr-chip">
                        📅 {existing?.delivery_date ? fmtDateShort(existing.delivery_date, lang) : t("Pending date", "Fecha pendiente")}
                        {" · "}{fmtWindows(existing?.delivery_windows)}
                      </span>
                      <span className="hdr-chip">📦 {existing?.actual_pallets ?? existing?.est_pallets ?? "—"}</span>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          {/* Un borrador se retoma desde arriba (D-299). El dueño: «si es un draft, arriba debería haber
              un botón que diga continue». Hace lo mismo que «Editar», que está abajo entre otros seis
              botones, y lo ve quien puede editar un borrador — la misma regla de D-286, no una nueva. */}
          {!editing && existing && stage === "draft" && canEditFields(me.role, "draft") && (
            <button
              className="btn btn-primary btn-sm"
              style={{ flex: "0 0 auto" }}
              onClick={() => setEditing(true)}
            >✎ {t("Continue filling order", "Continuar la orden")}</button>
          )}
          {/* «📅 Reprogramar» arriba a la derecha (D-549). El dueño, 2026-10-14: «reprogamar buttom in ther order view put it
              the top right hand side insead» y «all sales people well everybody has the iption to reprogramar». El MISMO
              cuadro del Gestor (D-500); quién puede lo dice `puedeReprogramar` (ventas, solo la suya: `esMia`). */}
          {/* D-898 (256): «⇄ Transferencia por relevo». En un paso de relevo abre la tarjeta (el estado de la orden entera y
              cada paso con quién y cuándo); en cualquier otra orden, quien planifica rutas lo activa desde aquí (el componente
              decide si aplica). */}
          {/* D-NEXT: todo lo de aquí abajo vive en UN «Acciones ▾»; el menú se pinta en esta ranura, con la lista entera (la misma del
              pie). Cada pieza sigue aquí con su cuadro y con lo que informa: la pastilla del relevo, en qué quedó la solicitud. */}
          {!editing && existing && me.role !== "driver" && <span ref={setRanuraDeAcciones} className="ranura-de-acciones" style={{ flex: "0 0 auto" }} />}
          <RegistroDeAcciones value={me.role === "driver" ? null : deArriba.registra}>
          {!editing && existing && !laRecogen && (
            <span style={{ flex: "0 0 auto" }} data-editar-cargas-en-ficha>
              <EditarCargas pedido={existing} />
            </span>
          )}
          {!editing && existing && !laRecogen && (
            <span style={{ flex: "0 0 auto" }} data-relevo-en-ficha>
              <RelevoDeLaOrden pedido={existing} />
            </span>
          )}
          {!editing && existing && puedeReprogramar(me.role, stage, esMia(existing, me)) && (
            <span style={{ flex: "0 0 auto" }} data-reprogramar-en-ficha>
              <ReprogramarOrden pedido={existing} rol={me.role} lang={lang} t={t} reprogramarOrden={reprogramarOrden} notify={notify} />
            </span>
          )}
          {!editing && existing && !teaching && (
            <span className="hablar-hueco" style={{ flex: "0 0 auto" }}>
              <HablarDeEsto orden={existing} stores={settings.stores} yo={me.id} />
            </span>
          )}
          {/* «📅 Pedir para hoy» (D-560, 176): ventas, Office y gerente piden que la orden pase a otro día y a un chofer;
              logística o el admin lo deciden en el Gestor. Aquí también se ve en qué quedó. Sin la tabla, no se pinta. */}
          {!editing && existing && (esRolQuePide(me.role) || puedeDecidirSolicitudes(me.role)) && (
            <span style={{ flex: "0 0 auto", display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }} data-pedir-asignacion-en-ficha>
              <PedirAsignacion pedido={existing} me={me} esSuya={esMia(existing, me)}
                choferes={driverNames(users)} t={t} notify={notify} />
            </span>
          )}
          </RegistroDeAcciones>
          {/* «🖨 Política de entrega» al crear (Roberto, 2026-12-02): la hoja que firma el cliente, con la dirección en blanco. */}
          {isNew && editing && (
            <span style={{ flex: "0 0 auto", display: "inline-flex", gap: 4, alignItems: "center" }} data-politica-en-ficha>
              <button className="btn btn-ghost btn-sm" onClick={() => setVistaPolitica(true)} aria-label={t("Print delivery policy", "Imprimir política de entrega")}
                title={t("Delivery policy the customer signs — the address stays blank so they write it.", "Política que firma el cliente — la dirección queda en blanco para que la escriba.")}>
                🖨<span className="politica-texto"> {t("Print delivery policy", "Imprimir política de entrega")}</span>
              </button>
            </span>
          )}
          {vistaPolitica && (
            <VistaPreviaDePolitica idiomaInicial={existing?.customer_lang ?? lang} t={t} onCerrar={() => setVistaPolitica(false)}
              datos={{ fecha: fechaDeHoy(), factura: d.invoice_num, nombre: d.contact || d.account, telefono: d.delivery_phone }} />
          )}
          <button className="btn btn-sm" onClick={requestClose} style={{ flex: "0 0 auto" }}>✕</button>
        </div>

        {/* D-670: una orden en «Pending Approval» dice POR QUÉ no se aprobó sola (Roberto: «Need to know what needs review
            if it didn't pass the auto approval»). Para quien la mira desde la oficina o la vende; el chofer no la ve aquí. */}
        {!editing && existing && me.role !== "driver" && motivosDePendiente.length > 0 && (
          <div className="card" role="status" data-por-que-pendiente style={{ margin: "10px 0", padding: "10px 12px", borderColor: "var(--amber)", background: "var(--amber-soft)" }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>⏳ {t("Why it needs office approval", "Por qué espera aprobación de oficina")}</div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {motivosDePendiente.map((m, i) => <li key={i} data-motivo-de-pendiente={m.clave}>{lang === "es" ? m.es : m.en}</li>)}
            </ul>
          </div>
        )}

        {/* ---------- VIEW MODE ---------- */}
        {!editing && existing && (
          <>
            {/* 367: cambio con regreso a tienda (el interruptor; el chofer lo ve en Mi ruta como parada R). */}
            {me.role !== "driver" && !esDevolucion(existing) && !laRecogen && <RegistroDeAcciones value={deArriba.registra}><CambioConRegreso pedido={existing} /></RegistroDeAcciones>}
            {me.role === "driver" ? (
              <>
                {/* D-NEXT (380): el chofer corrige los pallets de SU orden lista, con el mismo diálogo que almacén. */}
                {puedeCorregirPallets(me.role, stage, { miNombre: me.full_name, asignado: existing.assigned_driver }) && (
                  <div className="detail-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
                    <span>📦 {t("Pallets", "Pallets")}: <b>{existing.actual_pallets ?? existing.est_pallets ?? "—"}</b></span>
                    <button type="button" className="btn btn-sm btn-ghost" data-editar-pallets onClick={() => setShowCorregirPallets(true)}>
                      {t("📦 Edit pallets", "📦 Editar pallets")}
                    </button>
                  </div>
                )}
                <DriverDeliveryScreen order={existing} settings={settings} notify={notify} t={t} actions={stageActions} />
              </>
            ) : showAllDetails ? (
              // Full detail table (opened from the preview).
              <>
                <button className="btn btn-ghost btn-sm" style={{ marginBottom: 10 }} onClick={() => setShowAllDetails(false)}>
                  ◂ {t("Back to preview", "Volver al resumen")}
                </button>
                <div className="detail-grid">
                  {deliveryColumns(existing).slice(1)
                    // Route/redelivery details only show when they actually have a
                    // value. Assigned Driver hides-when-empty for a salesperson but
                    // always shows for logistics (they own dispatch).
                    .filter(([k, v]) => {
                      if (!v && ["Route Miles", "Est. Travel Time", "Re-delivery reason"].includes(k)) return false;
                      if (k === "Assigned Driver" && !v && me.role === "sales") return false;
                      return true;
                    })
                    .map(([k, v]) => (
                      <div className="detail-row" key={k}>
                        <span className="dk">{colLabel(k, lang)}</span>
                        {k === "Store (Sold From)" && sinTiendaQueVende ? (
                          <span className="dv" data-falta-tienda style={{ color: "var(--red)", fontWeight: 600 }}>⚠ {t("Missing — required", "Falta — obligatorio")}</span>
                        ) : (
                          <span className="dv">{(k === "Order Type" ? tipoQueSeLee(existing, settings.order_type_rules, lang) : v) || "—"}</span>
                        )}
                      </div>
                    ))}
                </div>
              </>
            ) : (
              // Compact preview — the essentials at a glance (two pairs per row).
              // The toggle sits at the top-left, above the preview.
              <>
                <button className="btn btn-ghost btn-sm" style={{ marginBottom: 8 }} onClick={() => setShowAllDetails(true)}>
                  {t("Show all details ▾", "Ver todos los detalles ▾")}
                </button>
                {sinTiendaQueVende && (
                  <div className="hint" data-falta-tienda style={{ color: "var(--red)", fontWeight: 600, marginBottom: 8 }}>
                    ⚠ {t("Store (Sold From) is missing. It's required: edit the order and pick the store.", "Falta «Tienda (Vendido Desde)». Es obligatoria: edite la orden y elija la tienda.")}
                  </div>
                )}
                <div className="card" style={{ padding: 14 }}>
                  {documento && (
                    <div className="doc-destacado">
                      <span className="doc-destacado-etiqueta">{t(documento.en, documento.es)}</span>
                      <span className="doc-destacado-numero">{documento.numero || "—"}</span>
                      {documento.numero && (
                        <button className="btn btn-ghost btn-sm" onClick={() => copiaDocumento(documento.numero)}>
                          📋 {t("Copy", "Copiar")}
                        </button>
                      )}
                    </div>
                  )}
                  <div className="detail-grid">
                    {([
                      [t("Account", "Cuenta"), existing.account || "—"],
                      // La que recoge el cliente (474) no lleva costo, ventana, dirección ni millas; su fecha es el día en que la recogió.
                      ...(laRecogen ? (existing.stage === "delivered" ? [[t("Customer picked it up on", "El cliente la recogió el"), existing.delivery_date || "—"]] : []) : [
                      [t("Delivery Fee", "Costo de Entrega"), existing.delivery_fee == null ? "—" : fmtMoney(existing.delivery_fee)],
                      [t("Delivery Date", "Fecha de Entrega"), existing.delivery_date || t("Pending date", "Fecha pendiente")],
                      [t("Delivery Windows", "Ventana de Entrega"), fmtWindows(existing.delivery_windows)],
                      ]),
                      ...(filaFacturaOEstimacion(existing, documento) ? [[t("Invoice / Estimate #", "Factura / Estimación #"), filaFacturaOEstimacion(existing, documento)!]] : []),
                      // Las facturas AÑADIDAS después (D-339), solo cuando hay alguna: la orden lleva más
                      // material del que se agendó y quien la prepara tiene que verlas todas.
                      ...((existing.invoices_extra ?? []).length ? [[t("Added invoices", "Facturas agregadas"), (existing.invoices_extra ?? []).join(", ")]] : []),
                      [t("Actual Pallets", "Pallets Reales"), puedeCorregirPallets(me.role, stage, { miNombre: me.full_name, asignado: existing.assigned_driver }) ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          {existing.actual_pallets == null ? "—" : String(existing.actual_pallets)}
                          <button type="button" className="btn btn-sm btn-ghost" data-editar-pallets onClick={() => setShowCorregirPallets(true)}>
                            {t("📦 Edit pallets", "📦 Editar pallets")}
                          </button>
                        </span>
                      ) : existing.actual_pallets == null ? "—" : String(existing.actual_pallets)],
                      // En tienda, la tienda y no su dirección (D-584, «When pickup is at a store, no need to put address»).
                      ...(laRecogen ? [[t("Customer picks it up at", "El cliente la recoge en"), `🏬 ${existing.pickup_name || "—"}`]] : [
                      ...(recogida.enTienda ? [[t("Pickup (store)", "Recolección (tienda)"), `🏬 ${recogida.tienda}`]] : [[t("Pickup Address", "Dir. Recolección"), existing.pickup_address || "—"]]),
                      ]),
                      // Solo una ciudad (D-454): se dice en la misma fila de la ficha.
                      ...(laRecogen ? [] : [
                      [t("Delivery Address", "Dir. Entrega"), (existing.delivery_address || "—") + (ordenSoloCiudad(existing) ? ` — ⚠ ${t(AVISO_SOLO_CIUDAD.en, AVISO_SOLO_CIUDAD.es)}` : "")],
                      [t("Route Miles", "Millas"), existing.route_miles == null ? "—" : `${existing.route_miles} mi`],
                      [t("Travel Time", "Tiempo de Viaje"), existing.route_duration || "—"],
                      ]),
                    ] as [string, React.ReactNode][]).map(([k, v]) => (
                      <div className="detail-row" key={k}>
                        <span className="dk">{k}</span>
                        <span className="dv">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            <EntregadaSinFoto pedido={existing} />
            {/* Role-targeted notes — added on demand, everyone sees them tagged. */}
            <RoleNotes notes={existing.role_notes ?? []} me={me} onAdd={addRoleNote} onRemove={removeRoleNote} t={t} lang={lang} />

            {existing.rejected_reason && (
              <div className="card" style={{ marginTop: 14, background: "var(--red-soft)", borderColor: "var(--red)" }}>
                <b style={{ color: "var(--red)" }}>{t("Rejection reason:", "Motivo del rechazo:")}</b> {existing.rejected_reason}
              </div>
            )}
            {/* 2026-12-14: el chofer reportó «Dirección incorrecta»: falla del vendedor (`responsableDeLaOrden`), no del chofer. */}
            {(() => {
              const ev = events.find((e) => e.kind === KIND_DIRECCION_MALA);
              if (!ev) return null;
              const resp = responsableDeLaOrden(existing);
              const quien = resp ? users.find((u) => u.id === resp)?.full_name ?? null : null;
              const chofer = ev.created_by ? users.find((u) => u.id === ev.created_by)?.full_name ?? null : null;
              return (
                <div className="card" data-direccion-mala style={{ marginTop: 14, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
                  <b style={{ color: "var(--amber)" }}>⚠ {t("Wrong address reported by the driver", "El chofer reportó dirección incorrecta")}</b>
                  {chofer ? ` — ${chofer}` : ""}
                  <div className="hint" style={{ marginTop: 4 }}>
                    {esDevolucion(existing) ? t("Doesn't count against the driver's App use / accuracy, nor against a salesperson: this is a return.", "No cuenta contra el Uso / Precisión del chofer ni como falla de un vendedor: es una devolución.") : t(`Doesn't count against the driver's App use / accuracy. Counts as a salesperson miss${quien ? `: ${quien}` : ""}.`,
                       `No cuenta contra el Uso / Precisión del chofer. Cuenta como falla del vendedor${quien ? `: ${quien}` : ""}.`)}
                  </div>
                </div>
              );
            })()}
            <EnlaceDeDevolucion pedido={existing} />
            {existing.redelivery_of && (
              <div className="card" style={{ marginTop: 14, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
                <b style={{ color: "var(--amber)" }}>{t("🔁 Re-delivery", "🔁 Reentrega")}</b>
                {existing.redelivery_reason ? ` — ${existing.redelivery_reason}` : ""}
                <div className="hint" style={{ marginTop: 4 }}>{t("This order repeats an earlier delivery. Logged for the end-of-week review.", "Esta orden repite una entrega anterior. Registrada para la revisión de fin de semana.")}</div>
              </div>
            )}
            {settings.rc_calls_enabled && me.role !== "driver" && telClean(existing.delivery_phone).replace(/\D/g, "").length >= 7 && (
              <div style={{ marginTop: 14 }}>
                <div className="section-label" style={{ marginTop: 0 }}>{t("Call the customer", "Llamar al cliente")}</div>
                <CallClientButton phone={telClean(existing.delivery_phone)} notify={notify} t={t} />
                <div className="hint" style={{ marginTop: 6 }}>{t("Your RingCentral line rings first, then connects to", "Su línea RingCentral suena primero y luego conecta con")} {existing.contact || existing.account || t("the customer", "el cliente")} ({existing.delivery_phone}).</div>
              </div>
            )}
            {/* Sending live tracking is limited to office (manager), logistics,
                admin and drivers. Sales & warehouse only get "Copy link" below;
                accounting gets neither — it bills for the delivery, it doesn't
                tell the customer where the truck is. */}
            {me.role !== "sales" && me.role !== "warehouse" && me.role !== "accounting" && (
              // 440: una devolución no le llega al cliente: no hay seguimiento que mandarle.
              esDevolucion(existing) ? null : <ShareTracking order={existing} enabled={!!settings.rc_auto_sms_enabled} notify={notify} t={t} />
            )}
            {/* Navegar, el mapa y el enlace en UN renglón (D-NEXT). «📍 Ver en el mapa» (Roberto, ayuda 62770f89) se abre aquí mismo. */}
            <UbicacionDeLaOrden orden={existing} tiendas={tiendasDelMapa} t={t} conMapa={!laRecogen}
              viaje={canDeliver(me) && me.role !== "driver" && existing.delivery_address ? {
                origin: (existing.pickup_address || settings.stores.find((s) => s.name === existing.store)?.address || existing.store || "").trim(),
                destination: existing.delivery_address,
              } : null}
              alCopiar={me.role === "accounting" || esDevolucion(existing) || laRecogen ? undefined : () => {
                const url = `${location.origin}/track/${existing.id}`;
                navigator.clipboard?.writeText(url).then(
                  () => notify(t("Tracking link copied", "Enlace de seguimiento copiado")),
                  () => void pideTexto({ titulo: t("Copy this tracking link:", "Copie este enlace de seguimiento:"), inicial: url, es: lang === "es", soloCopiar: true }),
                );
              }} />
            {/* ---------- Material photos (driver captures; sales reps don't see these: `puedeVerFotos`, la misma regla que
                pone la cámara en la pastilla de etapa, D-577) ---------- */}
            {((fotos: (adjuntar?: { abrir: () => void; subiendo: boolean }) => React.ReactNode) =>
              // D-NEXT: en la oficina, adjuntar un archivo es el tercer botón de las fotos. Quien no puede poner fotos, o no las
              // ve, conserva la zona de adjuntos de siempre; el chofer no adjunta archivos.
              !teaching && me.role !== "driver" && puedeVerFotos(me) && canDeliver(me)
                ? <AdjuntosDeLaOrden deliveryId={existing.id} puedeEditar t={t}>{fotos}</AdjuntosDeLaOrden>
                : <>{fotos()}{!teaching && <AdjuntosDeLaOrden deliveryId={existing.id} puedeEditar={me.role !== "driver"} t={t} />}</>
            )((adjuntar) => puedeVerFotos(me) && (canDeliver(me) || fotosQueCuentan.length > 0) && (
              <>
                <div className="section-label">
                  📷 {t("Material photos", "Fotos del material")}
                  {fotosQueCuentan.length > 0 && <span className="count-tag" style={{ marginLeft: 8 }}>{fotosQueCuentan.length}</span>}
                </div>
                {/* D-637: «📸 Varias fotos», «📷 Una foto» y «🖼 Galería», como en la prueba de entrega. En la oficina (D-NEXT), «📷 Tomar
                    fotos» (de 1 a 29), «🖼 Galería» y «📎 Adjuntar archivo»; el chofer sigue sin tope (D-726). */}
                <PhotoUpload
                  photos={fotosOrden.photos ?? []}
                  credits={photoCredits}
                  urls={urlsDeLasFotos}
                  subir={subirFotos}
                  rafaga
                  adjuntar={adjuntar}
                  max={adjuntar ? FOTOS_POR_ORDEN : undefined}
                  disabled={!canDeliver(me) || photoBusy || !fotosOrden.listas}
                  onChange={async (next) => {
                    // `next` sale de las fotos que se enseñan: sin las de la orden cargadas, guardarlo las borraría.
                    if (!fotosOrden.listas) return;
                    setPhotoBusy(true);
                    // Lote 2: `fotosAntes` = las que tenía la pantalla; la escritura une con las de la base y solo quita las
                    // que aquí se quitaron, así que no pisa las que otra persona subió. Solo se dice «actualizadas» si guardó.
                    const ok = await updateDelivery(existing.id, { photos: next }, { fotosAntes: fotosOrden.photos ?? [], alGuardar: alGuardarVersion });
                    setPhotoBusy(false);
                    if (ok) notify(t("Photos updated", "Fotos actualizadas"));
                  }}
                  t={t}
                />
                {!fotosOrden.listas && fotosQueCuentan.length > 0 && <div className="hint">{t("Loading photos…", "Cargando fotos…")}</div>}
                {canDeliver(me) && <div className="hint">{adjuntar
                  ? t(`From 1 to ${FOTOS_POR_ORDEN} photos at once. Files: PDF, images or Office, up to 25 MB; you can also drop them here or paste them (Ctrl+V / ⌘V).`, `De 1 a ${FOTOS_POR_ORDEN} fotos de una vez. Archivos: PDF, imágenes u Office, hasta 25 MB; también puede arrastrarlos aquí o pegarlos (Ctrl+V / ⌘V).`)
                  : t("Photos of the load / material: several in a row, one with the phone's camera, or from the gallery.", "Fotos de la carga / material: varias seguidas, una con la cámara del teléfono, o de la galería.")}</div>}
              </>
            ))}
            {/* Customer satisfaction was removed from the order view. In
                fifty-three orders it was never once filled in — a control
                nobody uses still costs a reading of the screen every time
                someone opens a delivered order. The csat_rating /
                csat_comment columns are left in place, so nothing is lost if
                it ever comes back. */}

            {/* Private notes (the old Activity & notes): only visible to the
                order's creator, an admin, or the office manager. */}
            {(me.role === "admin" || me.role === "manager" || existing.created_by === me.id) && (
              <>
            <div className="section-label">{t("Private notes", "Notas privadas")}</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <input
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder={t("Add a note for the team…", "Agregar una nota para el equipo…")}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && noteText.trim() && !notingBusy) {
                    setNotingBusy(true); await addNote(existing.id, noteText); setNoteText(""); setNotingBusy(false);
                  }
                }}
              />
              <button className="btn btn-ghost" disabled={!noteText.trim() || notingBusy}
                onClick={async () => { setNotingBusy(true); await addNote(existing.id, noteText); setNoteText(""); setNotingBusy(false); }}>
                {t("Post", "Enviar")}
              </button>
            </div>
            {/* Assignment has no timestamp, so it isn't a step in the story —
                it stays a plain fact above it. */}
            {/* Una orden anulada dice por qué, quién y cuándo, arriba del todo de su historia: es lo
                primero que alguien pregunta al abrirla (122). */}
            {existing.stage === "canceled" && (
              <div className="detail-row">
                <span className="dk">{t("Canceled", "Anulada")}</span>
                <span className="dv">
                  {motivoDeAnulacion(existing, motivos, lang) || t("no reason recorded", "sin motivo registrado")}
                  {existing.canceled_by && <> — {userName(existing.canceled_by)}{roleTag(existing.canceled_by)}</>}
                  {existing.canceled_at && <> · {fmtDateTime(existing.canceled_at)}</>}
                </span>
              </div>
            )}
            {existing.assigned_sales_rep && (
              <div className="detail-row"><span className="dk">{t("Assigned to", "Asignado a")}</span><span className="dv">{userName(existing.assigned_sales_rep)}{roleTag(existing.assigned_sales_rep)}</span></div>
            )}
            {/* ONE timeline, oldest first — the order the work actually
                happened in.
                It used to read in two directions at once: "Created" and
                "Approved" were pinned on top ascending, then the events ran
                newest-first underneath, so a delivery at 1:32pm appeared ABOVE
                the pickup at 10:21am that made it possible. */}
            {/* Plegada de entrada (D-496). El dueño, 2026-10-07: «All the activity notes Collpased in the form view because
                is taking to much space». Un toque la abre; el motivo de anulación y el asignado siguen a la vista arriba. */}
            {orderTimeline.length > 0 && (
              <details data-historia-de-la-orden style={{ marginTop: 4 }}>
                <summary style={{ cursor: "pointer", fontWeight: 700, padding: "6px 0" }}>
                  {t(`Activity (${orderTimeline.length})`, `Actividad (${orderTimeline.length})`)}
                </summary>
                {orderTimeline.map((row) => (
                  <div className="log-row" key={row.key}>
                    <span style={{ fontWeight: 700, minWidth: 90 }}>{row.label}</span>
                    <span style={{ color: "var(--gray)" }}>{userName(row.by)}{roleTag(row.by)}</span>
                    <span style={{ color: "var(--gray)" }}>{fmtDateTime(row.at)}</span>
                    {row.note && <span>— {row.note}</span>}
                  </div>
                ))}
                {/* Junta del 4 dic: la hora del GPS junto al toque del chofer (admin, logística, gerente; se pide al pulsar). */}
                {existing && <MarcaContraGpsDeLaOrden orden={existing} />}
              </details>
            )}
              </>
            )}
          </>
        )}

        {existing && <OrdenesDeVentaDeLaFactura campos={CAMPOS_DE_LA_FICHA} factura={existing} todas={deliveries} me={me} />}
        {isNew && borradorNuevo.casilla && (
          <div className="sub" data-nuevo-formulario style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <input id="nuevo-formulario" type="checkbox" style={{ width: "auto", margin: 0 }} checked={nuevoFormulario} onChange={(e) => { setNuevoFormulario(e.target.checked); setTipoNuevo(tipoNuevoAlAbrir(me.role)); }} />
              <span onClick={() => { setNuevoFormulario((v) => !v); setTipoNuevo(tipoNuevoAlAbrir(me.role)); }} style={{ cursor: "pointer" }}>{t("New form (draft)", "Nuevo formulario (borrador)")}</span>
            </div>
        )}
        {/* ---------- INITIAL NEW-ORDER STEP ---------- */}
        {/* A short first screen for a NEW order: pick the type and delivery
            address to price the fee, then Next to the whole form. Store-to-store
            types (Intertienda / Transfer) skip it — no customer fee to calc. */}
        {/* Se salta en tienda-a-tienda, como dice el comentario de arriba — y ahora también cuando la
            orden YA nace de ese tipo (gerente y office empiezan en Intertienda, `borradorInicial`). Antes
            solo se saltaba si alguien cambiaba el tipo a mano aquí, así que una Intertienda recién
            abierta enseñaba este paso con su buscador de direcciones: es lo que vio el dueño. */}
        {editing && !soloFecha && paso === "inicial" && (
          <>
            <div className="section-label" style={{ marginTop: 0 }}>{t("New order", "Nueva orden")}</div>
            <div className="grid g2">
              {nuevoFormulario ? (
                // D-1269: la misma primera pantalla, con los seis tipos de Roberto. Los dos de cliente siguen al formulario nuevo;
                // los demás van a la ficha de siempre CON el tipo elegido (aún no tienen ficha propia). El desplegable sigue siendo
                // el nuevo aunque el tipo no tenga ficha propia (Supplier/Other no saltan de paso): así nadie vuelve aquí a
                // la lista vieja y de ahí a la ficha vieja de cliente.
                <Sel label={t("Order Type", "Tipo de Orden")} val={tipoNuevo} opts={tiposNuevosPara(me.role, hayRecogida).map((x) => x.valor)} disabled={!salesFields}
                  labels={Object.fromEntries(TIPOS_NUEVOS.map((x) => [x.valor, t(x.texto.en, x.texto.es)]))}
                  on={(v) => {
                    const def = TIPOS_NUEVOS.find((x) => x.valor === v);
                    if (!def) { setTipoNuevo(""); return; }
                    if (def.fichaPropia) { setTipoNuevo(def.valor); if (tipoCliente && d.order_type !== tipoCliente) eligeTipo(tipoCliente); return; }
                    const deSiempre = tipoDeLaFichaDeSiempre(def.valor, settings.order_types ?? [], tipoIntertienda);
                    setTipoNuevo(def.valor);
                    if (deSiempre) eligeTipo(deSiempre);
                  }}
                  placeholder={t("Select order type", "Seleccione tipo de orden")} invalid={!tipoNuevo} />
              ) : (
              <Sel label={t("Order Type", "Tipo de Orden")} val={valorTipo} opts={valoresDeTipo} labels={etiquetasTipo} on={eligeTipo} disabled={!salesFields} placeholder={t("Select order type", "Seleccione tipo de orden")} invalid={missingSet.has("order_type")} />
              )}
              {!sinVenta && !(recogidaLibreDelTipo && !!d.store) && (
              <Sel
                label={homeIsDestination ? t("What store are you buying from? (Sold From)", "¿A qué tienda le compras? (Vendido Desde)") : t("Store (Sold From)", "Tienda (Vendido Desde)")}
                val={d.store}
                // In a store move, the destination is not offered as the origin (D-267, D-276).
                opts={origenesPermitidos(opcionesDeOrigen(d, settings.stores, reglaDelTipo))}
                on={(v) => setD((p) => (recogidaLibreDelTipo ? { ...p, store: v } : eligeOrigen(p, v, settings.stores)))}
                disabled={!salesFields || origenFijo}
                placeholder={t("Select store", "Seleccione tienda")}
                invalid={missingSet.has("store")}
              />
              )}
            </div>
            <AvisoDeTiendaSinAcceso yo={me} orden={d} t={t} />
            {laRecogen ? (
              <div className="hint" data-recoge-en-tienda>🏬 {t("The customer picks it up at the store: no delivery address or fee.", "El cliente la recoge en la tienda: sin dirección ni costo de entrega.")}</div>
            ) : (<>
            <AddressInput
              label={t("Delivery Address", "Dirección de Entrega")}
              value={d.delivery_address}
              onChange={(v) => set("delivery_address", v)}
              disabled={!salesFields}
              placeholder={t("Search the address…", "Buscar la dirección…")}
            />

            {/* El punto exacto, soltando un pin. «Buscar dirección en el mapa» se quitó (D-337): la dirección se ubica sola al
                guardar (`geocode-on-save`), y hasta entonces la zona sale de la ciudad, salvo que se suelte el pin. */}
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 4, marginBottom: showPinPicker ? 8 : 0 }}>
              <button className="btn btn-ghost btn-sm" disabled={!salesFields} onClick={() => {
                setPinDraft(d.delivery_lat != null && d.delivery_lng != null ? [d.delivery_lat, d.delivery_lng] : null);
                // Abrir para mirar no cambia la procedencia: se hereda la del pedido.
                setPinDraftSource(d.delivery_pin_source ?? null);
                if (!showPinPicker) void buscarDireccionDelSelector();
                setShowPinPicker((s) => !s);
              }}>
                📍 {t("Set exact location on map", "Marcar ubicación exacta en el mapa")}
              </button>
              {pinLookupBusy ? (
                <span className="hint">{t("Looking up the address…", "Buscando la dirección…")}</span>
              ) : d.delivery_lat != null && d.delivery_lng != null && (
                <span className="hint">
                  {d.delivery_pin_source === "manual"
                    ? t("Exact pin set — the driver will navigate straight to it.", "Pin exacto marcado — el chofer navegará directo a él.")
                    : t("Location found from the address above.", "Ubicación encontrada a partir de la dirección de arriba.")}
                </span>
              )}
            </div>
            {showPinPicker && (
              <div className="card" style={{ marginBottom: 12 }}>
                <div className="hint" style={{ marginBottom: 8 }}>
                  {t("Move the mouse to preview the spot, then right-click to drop the pin.", "Mueva el mouse para previsualizar el punto y haga clic derecho para marcarlo.")}
                </div>
                {buscandoDireccion ? (
                  <div className="hint" style={{ height: 280, display: "flex", alignItems: "center", justifyContent: "center" }}>{t("Looking up the address…", "Buscando la dirección…")}</div>
                ) : (
                <MapView
                  // El centro solo se lee al montar: la clave lo vuelve a montar cuando llega la dirección (D-877).
                  key={vistaSelector.referencia ? vistaSelector.referencia.join(",") : "sin-direccion"}
                  pickable
                  zone={LOCAL_ZONE_LATLNG}
                  // Referencia, no encuadre: las tiendas NO entran en `fitTo` ni en `center`. Con
                  // siete puntos dentro del marco el mapa se alejaría y se perdería el detalle
                  // justo donde importa, que es alrededor del pin.
                  stores={tiendasConPapel}
                  points={puntosDeReferencia}
                  pickedPoint={pinDraft}
                  center={vistaSelector.center}
                  zoom={vistaSelector.zoom}
                  onPick={(lat, lng) => dropPin(lat, lng)}
                  height={280}
                />
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button className="btn btn-primary btn-sm" disabled={!pinDraft} onClick={() => { if (pinDraft) savePin(pinDraft[0], pinDraft[1]); }}>{t("Save pin", "Guardar pin")}</button>
                  {(d.delivery_lat != null || pinDraft) && (
                    <button className="btn btn-ghost btn-sm" onClick={() => {
                      set("delivery_lat", null); set("delivery_lng", null); set("delivery_pin_source", null);
                      setPinDraft(null); setPinDraftSource(null); setShowPinPicker(false);
                    }}>{t("Clear pin", "Quitar pin")}</button>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={() => { setPinDraft(null); setPinDraftSource(null); setShowPinPicker(false); }}>{t("Cancel", "Cancelar")}</button>
                </div>
              </div>
            )}

            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
              <button className="btn btn-ghost" onClick={calcRoute} disabled={routing}>
                {routing ? t("Calculating…", "Calculando…") : sinCosto ? t("🚚 Calculate distance", "🚚 Calcular distancia") : t("🚚 Calculate distance & fee", "🚚 Calcular distancia y tarifa")}
              </button>
              <span className="hint" style={{ margin: 0 }}>{t("Route Miles", "Millas")}: <b>{d.route_miles != null ? `${d.route_miles} mi` : "—"}</b></span>
              {!sinCosto && <span className="hint" style={{ margin: 0 }}>{t("Delivery Fee", "Costo de Entrega")}: <b>{d.delivery_fee == null ? "—" : fmtMoney(d.delivery_fee)}</b></span>}
            </div>
            {routeErr && <div className="hint" style={{ color: "var(--red)" }}>{routeErr}</div>}
            {!routing && avisoMillas}
            {/* Los dos botones otra vez, Lista y Descuento (D-303): D-283 los dejó en uno y el
                dueño pidió el descuento de vuelta el mismo día. */}
            {/* Desde D-450 los botones son `BotonesDeTarifa`, el mismo componente en los tres sitios. */}
            {!sinCosto && <BotonesDeTarifa tarifa={d.delivery_fee} list={feeSuggestion.list} discount={descuentoOfrecido}
              descontada={!!d.fee_discounted} alDescontar={(v) => set("fee_discounted", v)}
              elegir={(v) => set("delivery_fee", v)} t={t} />}
            {/* Y aquí también (D-249). D-244 puso el desglose solo en el bloque de zona local,
                y este es el que ve quien crea un pedido paso a paso — el dueño calculó la
                tarifa desde el mapa y no encontró el «¿Cómo se calculó?». Mismo componente y
                misma condición: rol REAL admin. */}
            {realRole === "admin" && !sinCosto && feeSuggestion.breakdown && (
              <FeeBreakdownDetails desglose={feeSuggestion.breakdown} />
            )}
            {(d.delivery_address || "").trim() && <AvisoNoLocal zona={zona} t={t} />}
            {feeSuggestion.sameDay && (
              <div className="hint" style={{ color: "var(--amber)", fontWeight: 600, marginTop: 6 }}>
                ⚡ {t(`Same-day delivery — includes ${fmtMoney(feeSuggestion.sameDaySurcharge)} surcharge.`, `Entrega mismo día — incluye recargo de ${fmtMoney(feeSuggestion.sameDaySurcharge)}.`)}
              </div>
            )}

            </>)}

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
              <button className="btn btn-primary" onClick={() => setShowFullForm(true)} disabled={!salesFields || (nuevoFormulario && !tipoNuevo)}>{t("Next →", "Siguiente →")}</button>
            </div>
          </>
        )}

        {/* ---------- SOLO LA FECHA (ventas, orden suya ya enviada; D-480) ---------- */}
        {soloFecha && (
          <>
            <div className="section-label">{t("Delivery date", "Fecha de entrega")}</div>
            <div className="sub" style={{ marginBottom: 8 }}>
              {t("You can only change the delivery date of this order. Everything else stays as it is.",
                 "Solo puede cambiar la fecha de entrega de esta orden. Lo demás queda como está.")}
            </div>
            <div className="grid g2">
              <Txt label={t("New delivery date", "Nueva fecha de entrega")} type="date" val={d.delivery_date ?? ""} on={ponFecha} disabled={sinMaterial} min={minFechaDeEntrega()} max={maxFechaDeEntrega()} />
            </div>
            {fechaPendiente && !sinMaterial && (
              <div className="hint" data-campo="fecha-pendiente" style={{ marginTop: 6, marginBottom: 10 }}>📅 {t("No date: it will be scheduled later.", "Sin fecha: se agenda después.")}</div>
            )}
            {!fechaPendiente && <AvisoDeFecha fecha={d.delivery_date} actual={existing?.delivery_date} rol={me.role} t={t} />}
            {!fechaPendiente && <CupoDeDias fecha={d.delivery_date} excluir={existing?.id} rol={me.role} es={lang === "es"} onElige={(v) => set("delivery_date", v)} orden={d} />}
            <FranjasDelDia
              franjas={franjas} actual={d.delivery_windows} es={lang === "es"} onElige={null}
              vaAAprobacion={() => false}
              tiendaFuera={tiendaSinCupo(d.store, reglasVigentes) ? d.store ?? null : null}
            />
          </>
        )}

        {/* ---------- EDIT MODE (full form) ---------- */}
        {editing && !soloFecha && paso === "completo" && (
          <>
            <div className="section-label">{t("Order", "Orden")}</div>
            {/* Sales Rep with the "same invoice as a past order" toggle beside it
                (top-right). Ticking the box reveals a searchable picker of past
                invoices; picking one fills the invoice # and marks it shared. */}
            {(needsSalesRep || salesFields) && (
              <div className="grid g2">
                {needsSalesRep ? (
                  <div className="field">
                    <label>{t("User", "Usuario")}{missingSet.has("assigned_sales_rep") && <span className="req-star"> *</span>}</label>
                    <select
                      className={missingSet.has("assigned_sales_rep") ? "invalid" : ""}
                      value={d.assigned_sales_rep ?? ""}
                      onChange={(e) => set("assigned_sales_rep", e.target.value || null)}
                    >
                      <option value="">{t("Select sales rep…", "Seleccione vendedor…")}</option>
                      {salesReps.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                    </select>
                    {tiendaSinVendedores && (
                      <div className="hint">{t("Nobody is assigned to this store — showing everyone who can create orders.", "Esta tienda no tiene a nadie asignado — se muestran todos los que pueden crear órdenes.")}</div>
                    )}
                  </div>
                ) : atajoACliente && tipoCliente ? (
                  <div className="field" data-atajo-cliente>
                    <label>{t("User", "Usuario")}</label>
                    <div className="hint" style={{ marginBottom: 6 }}>
                      {t("Store-to-store orders have no sales rep. For a customer order, switch it here.", "Una orden entre tiendas no lleva vendedor. Si es para un cliente, cámbiela aquí.")}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      // El tipo, por el mismo camino que el selector de «Tipo de Orden»; y se queda en el
                      // formulario completo para que el «Vendedor» salga aquí mismo, sin volver al paso 1.
                      onClick={() => {
                        // Alta con el formulario nuevo: el cliente vuelve a la primera pantalla nueva (dueño, 2026-12-16).
                        if (altaConFormularioNuevo) { eligeTipoEnLaFicha(tipoCliente); return; }
                        setD((p) => withTypeDefaults(p, tipoCliente)); setShowFullForm(true);
                      }}
                    >
                      {t(`It's for a customer → ${tipoCliente}`, `Es para un cliente → ${tipoCliente}`)}
                    </button>
                  </div>
                ) : <div />}
                {salesFields && (
                  <div className="field" style={{ alignSelf: "flex-end" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", textTransform: "none", letterSpacing: 0 }}>
                      <input
                        type="checkbox"
                        style={{ width: "auto", margin: 0 }}
                        checked={sharedInvoice}
                        onChange={(e) => setSharedInvoice(e.target.checked)}
                      />
                      🔗 {t("Same invoice as a past order", "Misma factura que una orden anterior")}
                    </label>
                    {sharedInvoice && (
                      <BuscaFactura
                        busca={(n) => ordenConEsaFactura(deliveries, n, existing?.id)}
                        onPick={(inv) => setD((p) => ({ ...p, invoice_num: inv }))}
                        t={t}
                      />
                    )}
                    {invoiceDup && (
                      <div className="hint" style={{ color: sharedInvoice ? "var(--green)" : "var(--red)", fontWeight: 600, marginTop: 4 }}>
                        {sharedInvoice
                          ? t(`Sharing invoice #${invoiceDup.invoice_num} with order #${orderLabel(invoiceDup)}.`, `Compartiendo la factura #${invoiceDup.invoice_num} con la orden #${orderLabel(invoiceDup)}.`)
                          : t(`Duplicate — order #${orderLabel(invoiceDup)} already uses #${invoiceDup.invoice_num}.`, `Duplicada — la orden #${orderLabel(invoiceDup)} ya usa #${invoiceDup.invoice_num}.`)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {/* ---- Schedule ---- */}
            {laRecogen ? (
              <div className="hint" data-recoge-en-tienda>🏬 {t("The customer picks this order up at the store: no delivery date, window, address, fee or driver.", "Esta orden la recoge el cliente en la tienda: sin fecha, ventana, dirección, costo ni chofer.")}</div>
            ) : (<>
            {sinMaterial && <div className="hint" data-pend-mat style={{ color: "var(--amber)" }}>⏳ {t("Pending Material: no date, driver or route until the linked Intertienda is delivered at the store.", "Pendiente de material: sin fecha, chofer ni ruta hasta que se entregue en la tienda la Intertienda ligada.")}</div>}
            <div className="grid g2">
              <Txt label={t("Delivery Date", "Fecha de Entrega")} type="date" val={d.delivery_date ?? ""} on={ponFecha} disabled={!salesFields || sinMaterial} invalid={missingSet.has("delivery_date")} min={minFechaDeEntrega()} max={maxFechaDeEntrega()} />
              <WindowSel val={d.delivery_windows} fecha={d.delivery_date} on={(v) => set("delivery_windows", v)} disabled={!salesFields || fechaPendiente} invalid={!fechaPendiente && missingSet.has("delivery_windows")} t={t} />
            </div>
            {salesFields && fechaPendiente && !sinMaterial && (
              <div className="hint" data-campo="fecha-pendiente" style={{ marginTop: 6, marginBottom: 10 }}>📅 {t("No date: it will be scheduled later.", "Sin fecha: se agenda después.")}</div>
            )}
            {salesFields && !fechaPendiente && <AvisoDeFecha fecha={d.delivery_date} actual={existing?.delivery_date} rol={me.role} t={t} />}
            {salesFields && !fechaPendiente && <CupoDeDias fecha={d.delivery_date} excluir={existing?.id} rol={me.role} es={lang === "es"} onElige={(v) => set("delivery_date", v)} orden={d} />}
            <FranjasDelDia
              franjas={franjas} actual={d.delivery_windows} es={lang === "es"}
              onElige={salesFields ? (v) => set("delivery_windows", v) : null}
              vaAAprobacion={(m) => aunNoSale && cambiaLaAprobacion(m)}
              tiendaFuera={tiendaSinCupo(d.store, reglasVigentes) ? d.store ?? null : null}
            />
            {/* Reprogramming a missed order: offer to send it out first thing the
                next morning. Shows when an existing order is pushed to a LATER
                date, or whenever the flag is already on. */}
            {(rescheduledForward || d.morning_priority) && (
              <label className="check" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, cursor: salesFields ? "pointer" : "default" }}>
                <input
                  type="checkbox"
                  checked={!!d.morning_priority}
                  disabled={!salesFields}
                  onChange={(e) => set("morning_priority", e.target.checked)}
                  style={{ width: "auto" }}
                />
                <span>⏰ {t("Priority — deliver first thing in the morning", "Prioridad — entregar a primera hora de la mañana")}</span>
              </label>
            )}
            {/* D-436: la prioridad (D-412) ya no sale en la ficha — el dueño: «no entiendo porque agregaste cosas que no te pedi
                priorirdad, correo del cliente aviso al cliente y idioa alc lciente remueve eso». La columna y el motor siguen. */}
            {/* Requisitos del camión (D-418, 151; OptimoRoute `skills`): lo que la entrega necesita del camión. Solo sale si la
                base ya tiene la columna y el admin puso algo en el catálogo (Ajustes → Motor de rutas). «Planificar el día» y
                «Mejor lugar» no se la dan a un chofer cuyo camión no lo tiene. */}
            {laBaseTieneRequisitosEnOrdenes(deliveries) && catalogoDeRequisitos(settings).length > 0 && (
              <div className="field" style={{ marginTop: 8 }} data-campo="requisitos">
                <label>{t("Truck needs", "Requisitos del camión")}</label>
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {catalogoDeRequisitos(settings).map((r) => (
                    <label key={r} className="col-opt" style={{ margin: 0 }}>
                      <input type="checkbox" data-requisito={r} checked={requisitosDeLaOrden(d, catalogoDeRequisitos(settings)).includes(r)} disabled={!salesFields}
                        onChange={() => set("requirements", alternaRequisito(d.requirements, r, catalogoDeRequisitos(settings)))} />
                      {r}
                    </label>
                  ))}
                </div>
                <div className="hint">{t("Only a driver whose truck has all of these gets it automatically.", "Solo se le da en automático a un chofer cuyo camión lo tenga todo.")}</div>
              </div>
            )}
            </>)}
            {scheduleWarnings.length > 0 && (
              <div className="card" style={{ marginTop: 10, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
                <b style={{ color: "var(--amber-text)" }}>⚠ {t("Scheduling conflict", "Conflicto de programación")}</b>
                <ul style={{ margin: "6px 0 0 18px", fontSize: 12.5, lineHeight: 1.5 }}>
                  {scheduleWarnings.map((w) => <li key={w.code}>{t(w.en, w.es)}</li>)}
                </ul>
                <div className="hint" style={{ marginTop: 4 }}>{t("You can still submit — you'll be asked to confirm.", "Aún puede enviarla — se le pedirá confirmar.")}</div>
              </div>
            )}

            {/* La cuenta de un movimiento entre tiendas es la tienda que recibe y se rellena sola (D-312); desde D-338
                NO se pinta. El dueño: «account in intertienda is extra so remove it because is the same as a store
                destination». Se sigue GUARDANDO, derivada del destino: la leen la tabla, el manifiesto, el volante… */}

            {/* ---- Customer / contact ---- */}
            {/* En un movimiento tienda-a-tienda no hay cliente, así que no hay cuenta, contacto ni
                teléfono (D-309). El dueño: «remove account contact name and phone number from
                intertienda», y al preguntarle si la cuenta también: «los tres».
                No es solo esconderlos: `aplicaTipo` los vacía al cambiar a un tipo tienda-a-tienda,
                para que no viajen a la base invisibles — la cuenta decide si la orden nace pendiente
                (D-292 / 123) y una cuenta que no se ve no se puede explicar. */}
            {!storeToStore && (
            <>
            <div className="grid g3">
              <AccountCombo
                val={d.account}
                on={(elegida) => {
                  // «Venta al mostrador» se guarda SIEMPRE con la misma cadena, se teclee como se teclee (D-337).
                  const v = esCuentaDeMostrador(elegida) ? CUENTA_DE_MOSTRADOR : elegida;
                  // Picking an account pre-fills who to contact there, the phone,
                  // the usual delivery address and the order type (all still
                  // editable). A SAVED account uses its stored record; any other
                  // account falls back to its most recent past order, so a
                  // customer that's only in the order history still pre-fills.
                  // Clientes manda sobre lo guardado en Ajustes; lo que Clientes no tenga lo pone lo guardado (D-689).
                  const guardada = savedAccounts.find((a) => a.name.toLowerCase() === v.toLowerCase());
                  const cliente = clienteDeLaCuenta(clientesMaestros, v);
                  const ficha = contactoDeLaCuenta(cliente, guardada);
                  const rec = ficha ? { contact: ficha.contact ?? "", phone: ficha.phone ?? "", address: ficha.address ?? undefined, intertienda: guardada?.intertienda } : undefined;
                  const past = rec ? undefined : [...deliveries]
                    .filter((x) => (x.account || "").trim().toLowerCase() === v.trim().toLowerCase())
                    .sort((a, b) => b.order_no - a.order_no)[0];
                  const isIntertienda = rec?.intertienda || intertiendaAccounts.has(v.trim().toLowerCase());
                  const fillAddr = rec?.address ?? past?.delivery_address ?? "";
                  setD((p) => {
                    const withAcct: Draft = {
                      ...p,
                      account: v,
                      // Mostrador: vacíos, para teclear los del cliente de paso; nunca los de la última orden (D-337).
                      // Desde D-391 también el destino y la dirección, con su pin y su ruta, aunque se hubieran tecleado.
                      ...contactoAlElegirCuenta({ cuenta: v, guardada: rec, ultimaOrden: past, actual: p }),
                      // El tipo de cliente lo decide la cuenta, y cambia con ella: ya no hay selector (D-337).
                      customer_type: tipoDeClientePorDefecto(v),
                      // La dirección de la ficha de Clientes, solo si la orden aún no tiene una: pisar una ya puesta
                      // dejaría su pin y su ruta apuntando a otro sitio (D-689).
                      ...(cliente?.address?.trim() && !isIntertienda && laCuentaRecuerda(v) && !(p.delivery_address ?? "").trim()
                        ? { delivery_address: cliente.address.trim() } : {}),
                      // Do NOT auto-fill the delivery address — the rep picks the
                      // right site from this customer's saved sites (populated
                      // below), since a customer can have several drop-offs.
                    };
                    // Order type: saved flag → Intertienda/Customer; otherwise the
                    // last order's own type; otherwise the branch/customer default.
                    // Mostrador no trae tipo: el de «la última orden de mostrador» sería el de otro cliente (D-391).
                    const wantType = !v.trim() || esCuentaDeMostrador(v) ? null
                      : rec ? (isIntertienda ? "Intertienda" : "Customer")
                      : (past?.order_type && settings.order_types.includes(past.order_type)
                          ? past.order_type
                          : (isIntertienda ? "Intertienda" : "Customer"));
                    return wantType && settings.order_types.includes(wantType)
                      ? withTypeDefaults(withAcct, wantType)
                      : withAcct;
                  });
                  // Save this customer's known delivery addresses as sites so the
                  // rep can pick one (a nameless site uses the address as its name).
                  if (laCuentaRecuerda(v) && !isIntertienda) {
                    const addrs = new Set<string>();
                    if (fillAddr) addrs.add(fillAddr);
                    for (const x of deliveries) {
                      if ((x.account || "").trim().toLowerCase() === v.trim().toLowerCase() && (x.delivery_address || "").trim()) {
                        addrs.add(x.delivery_address!.trim());
                      }
                    }
                    const sites = settings.delivery_locations ?? [];
                    const have = new Set(sites.map((s) => (s.address || "").trim()));
                    const toAdd = [...addrs].filter((a) => a && !have.has(a)).map((a) => ({ name: a, address: a }));
                    if (toAdd.length) saveSettings({ delivery_locations: [...sites, ...toAdd] });
                  }
                }}
                options={accountOptions}
                marca={(o) => {
                  const origen = origenDeCuenta.get(o);
                  return origen === "fuera" ? t("not in Customers", "no está en Clientes")
                    : origen === "interna" ? t("internal store", "tienda interna") : null;
                }}
                fija={{ valor: CUENTA_DE_MOSTRADOR, etiqueta: t(CUENTA_DE_MOSTRADOR_EN, CUENTA_DE_MOSTRADOR) }}
                disabled={!salesFields}
                placeholder={t("Select account…", "Seleccione cuenta…")}
                invalid={missingSet.has("account")}
                t={t}
              />
              <Txt label={t("Contact name", "Nombre de Contacto")} val={d.contact} on={(v) => set("contact", v)} disabled={!salesFields} invalid={missingSet.has("contact")} />
              {/* Solo números: el formato «(956) 555-0100» se pone solo según se escribe (D-630). */}
              <Txt label={t("Phone number", "Número de teléfono")} val={telefonoParaVer(d.delivery_phone)} on={(v) => set("delivery_phone", telefonoAlEscribir(v))} disabled={!salesFields} invalid={missingSet.has("delivery_phone")}
                type="tel" inputMode="numeric" placeholder={MOLDE_DEL_TELEFONO} />
            </div>
            {/* D-436: correo, avisos e idioma del cliente (D-416) ya no salen en la ficha (ver arriba). Los avisos, si se
                encienden, van por el teléfono de la orden con la preferencia por defecto. */}
            {salesFields && laCuentaRecuerda(d.account) && !!d.contact?.trim() && !!d.delivery_phone?.trim() &&
              !savedAccounts.some((a) => a.name.toLowerCase() === d.account!.trim().toLowerCase() && a.contact === d.contact && a.phone === d.delivery_phone
                && (a.address ?? "") === (storeToStore ? (a.address ?? "") : (d.delivery_address ?? ""))) && (
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ marginTop: -6, marginBottom: 10 }}
                  onClick={() => saveAccount({
                    name: d.account!.trim(),
                    contact: d.contact!.trim(),
                    phone: d.delivery_phone!.trim(),
                    // Remember the delivery site for customer accounts (not for
                    // store-to-store, where the "address" is a store).
                    address: storeToStore ? undefined : (d.delivery_address?.trim() || undefined),
                    intertienda: d.order_type === "Intertienda",
                  })}
                >
                  💾 {t("Save this contact + address for the account", "Guardar contacto + dirección de la cuenta")}
                </button>
            )}
            </>
            )}

            {/* ---- Order type · fee · pallets ---- */}
            <div className={sinCosto ? "grid g2" : "grid g3"}>
              <Sel label={t("Order Type", "Tipo de Orden")} val={valorTipo} opts={opcionesTipoDeLaFicha} labels={etiquetasTipo} on={eligeTipoEnLaFicha} disabled={!salesFields || laRecogen} placeholder={t("Select order type", "Seleccione tipo de orden")} invalid={missingSet.has("order_type")} />
              {!sinCosto && <Txt label={t("Delivery Fee charged ($)", "Costo de Entrega cobrado ($)")} type="number" val={d.delivery_fee ?? ""} on={(v) => set("delivery_fee", v === "" ? null : Number(v))} disabled={!tarifaEditable} placeholder="0.00" invalid={missingSet.has("delivery_fee")} />}
              <Txt label={t("Est. Pallets (sales)", "Pallets Est. (ventas)")} type="number" val={d.est_pallets ?? ""} on={(v) => set("est_pallets", v === "" ? null : Number(v))} disabled={!salesFields} invalid={missingSet.has("est_pallets")} />
            </div>

            {/* Intertienda Stock / Customer (346): ahora son dos entradas del desplegable «Tipo de orden» de arriba. */}
            {/* ---- Local-zone fee suggestion ---- */}
            {/* Los botones de Lista y Descuento van con el mismo gate que el campo: teclear la tarifa a ciegas es peor. */}
            {tarifaEditable && !sinCosto && (d.delivery_address || "").trim() && (
              <div className="card" style={{ marginTop: -4, marginBottom: 10, padding: 10 }}>
                <PastillaDeZona zona={zona} t={t}>
                  {zona.city && <span className="hint" style={{ margin: 0 }}>{zona.city}</span>}
                  {zona.why && <span className="hint" style={{ margin: 0, opacity: 0.85 }}>· {zona.why}</span>}
                  {zona.miles != null && <span className="hint" style={{ margin: 0 }}>· {zona.miles} mi</span>}
                </PastillaDeZona>
                {(feeSuggestion.list != null || feeSuggestion.discount != null) ? (
                  <BotonesDeTarifa tarifa={d.delivery_fee} list={feeSuggestion.list} discount={descuentoOfrecido}
              descontada={!!d.fee_discounted} alDescontar={(v) => set("fee_discounted", v)}
                    elegir={(v) => set("delivery_fee", v)} t={t} />
                ) : (
                  <div className="hint" style={{ marginTop: 6 }}>{t("Calculate the route below to price this delivery by miles.", "Calcule la ruta abajo para cotizar esta entrega por millas.")}</div>
                )}
                {/* La fórmula con los números de este pedido, solo para admin y **por su rol
                    real** (D-244): quien está previsualizando la pantalla de un vendedor con
                    «ver como» tiene que ver lo que ve el vendedor, y esto no lo ve. */}
                {realRole === "admin" && feeSuggestion.breakdown && (
                  <FeeBreakdownDetails desglose={feeSuggestion.breakdown} />
                )}
                <AvisoNoLocal zona={zona} t={t} />
                {feeSuggestion.sameDay && (
                  <div className="hint" style={{ color: "var(--amber)", fontWeight: 600, marginTop: 6 }}>
                    ⚡ {t(`Same-day delivery — includes ${fmtMoney(feeSuggestion.sameDaySurcharge)} surcharge.`, `Entrega mismo día — incluye recargo de ${fmtMoney(feeSuggestion.sameDaySurcharge)}.`)}
                  </div>
                )}
                {/* Cobrar por debajo del DESCUENTO pide aprobación, como antes de D-283 (D-303):
                    el descuento es el suelo de lo que un vendedor puede ofrecer solo. Con el
                    descuento de vuelta, D-283 había dejado el suelo en la lista, que es más
                    estricto y avisaba de cualquier rebaja. */}
                {feeSuggestion.discount != null && d.delivery_fee != null && d.delivery_fee < feeSuggestion.discount && (
                  <div className="hint" style={{ color: "var(--amber)", fontWeight: 600, marginTop: 6 }}>
                    ⚠ {t("Price match (below discount) — requires approval.", "Igualar precio (menor al descuento) — requiere aprobación.")}
                  </div>
                )}
              </div>
            )}

            {/* ---- Document references ---- */}
            {/* `hidden` no pinta ninguno (D-511): el tipo proveedor no lleva papel, y dejar los tres
                campos ahí «por si acaso» es lo que hacía `none` — invitaba a escribir un número que
                luego nada lee. Va PRIMERO en la cadena porque es la única rama que no pinta nada. */}
            {docRef === "hidden" ? null : docRef === "estimate" ? (
              // Transfer: a single internal estimate number, no customer paperwork.
              <div className="grid g2">
                <Txt label={t("Estimate #", "Estimación #")} val={d.estimate_num} on={(v) => set("estimate_num", v)} disabled={!salesFields} invalid={missingSet.has("estimate_num")} />
              </div>
            ) : (
              <>
                <div className={sinSO ? "grid g2" : "grid g3"}>
                  <Txt label={t("Invoice #", "Factura #")} val={d.invoice_num} on={(v) => { set("invoice_num", v); setSharedInvoice(false); }} disabled={!salesFields} invalid={missingSet.has("invoice_num") || (!!invoiceDup && !sharedInvoice) || !!facturaMal} />
                  <Txt label="PO #" val={d.po2} on={(v) => set("po2", v)} disabled={!salesFields} invalid={missingSet.has("po2")} />
                  {!sinSO && <Txt label="SO #" val={d.so_num} on={(v) => set("so_num", v)} disabled={!salesFields} invalid={missingSet.has("so_num")} />}
                </div>
                {facturaMal && <div className="hint" data-factura-es-so style={{ color: "var(--red, #b91c1c)", fontWeight: 600, marginBottom: 8 }}>⚠ {t(facturaMal.en, facturaMal.es)}</div>}
              </>
            )}

            {/* ---- Store (Sold From) + its address ---- */}
            {!sinVenta && !(recogidaLibreDelTipo && !!d.store) && (
            <div className="grid g2">
              <Sel label={homeIsDestination ? t("What store are you buying from? (Sold From)", "¿A qué tienda le compras? (Vendido Desde)") : t("Store (Sold From)", "Tienda (Vendido Desde)")} val={d.store} opts={origenesPermitidos(opcionesDeOrigen(d, settings.stores, reglaDelTipo))} on={(v) => {
                // Choosing a saved store auto-fills the pickup name + address from it.
                setD((p) => (recogidaLibreDelTipo ? { ...p, store: v } : eligeOrigen(p, v, settings.stores)));
              }} disabled={!salesFields || origenFijo} placeholder={t("Select store", "Seleccione tienda")} invalid={missingSet.has("store")} campo="store"
                aviso={intentoDeEnvio && missingSet.has("store") ? t("Choose the store that is selling the material. It's required.", "Elija la tienda que vende el material. Es obligatoria.") : undefined} />
              {/* La dirección de la tienda que vende, de solo lectura y sacada de Ajustes (D-309:
                  «store sold from should have the address»). Desde D-312 «Vendido desde» ya no está
                  congelado en un tipo que recibe: es justo lo que se elige. */}
              <div className="field">
                <label>{t("Store address", "Dirección de tienda")}</label>
                <input value={settings.stores.find((s) => s.name === d.store)?.address ?? ""} disabled placeholder={t("from the selected store", "de la tienda seleccionada")} />
              </div>
            </div>
            )}

            {/* Intertienda Customer (346): aviso de los dos pasos; se parte sola al aprobarse. */}
            {pasaPorTienda && (
              <div className="hint" data-intertienda-cliente style={{ marginBottom: 8 }}>
                {(() => {
                  const pasos = textoDeLosPasos(pasaPorTienda.origen.name, pasaPorTienda.tienda.name, d.account || d.delivery_name);
                  return t(
                    `Intertienda Customer — this order goes in two steps. ${pasos.en}. Step B cannot leave until step A arrives. It splits by itself when the order is approved.`,
                    `Intertienda Customer: esta orden va en dos pasos. ${pasos.es}. El paso B no sale hasta que llegue el paso A. Se parte sola al aprobarse.`,
                  );
                })()}
              </div>
            )}
            {/* ---- Pickup ---- */}
            {homeIsDestination ? (
              // La recogida la rellena el desplegable de arriba con la tienda a la que se le compra (D-312), y
              // desde D-343 se puede cambiar: el material que vende una tienda puede salir de otra. La dirección
              // sale de Ajustes y no se teclea.
              <div className="grid g2">
                <Sel label={t("Pickup (shipping store)", "Recolección (tienda que envía)")} val={d.pickup_name} opts={opcionesDeRecogida(d, settings.stores)}
                  on={(v) => setD((p) => eligeRecogida(p, v, settings.stores))} disabled={!salesFields} placeholder={t("Select store", "Seleccione tienda")} invalid={missingSet.has("pickup_name")} campo="pickup_name" />
                <div className="field">
                  <label>{t("Pickup Address", "Dirección de Recolección")}</label>
                  <input value={d.pickup_address ?? ""} disabled placeholder={t("from the selected store", "de la tienda seleccionada")} />
                </div>
              </div>
            ) : (
            <div className="grid g2">
              <LocationCombo
                nameLabel={recogidaLibreDelTipo ? t("Pickup (name of the place)", "Recolección (nombre del sitio)") : t("Pickup warehouse", "Almacén de recolección")}
                addressLabel={t("Pickup Address", "Dirección de Recolección")}
                name={d.pickup_name}
                address={d.pickup_address}
                options={opcionesDeRecogidaDelTipo}
                escribirPorDefecto={recogidaLibreDelTipo}
                onName={(v) => setD((p) => conTiendaDeLaRecogida({ ...p, pickup_name: v }, settings.stores, reglaDelTipo))}
                onAddress={(v) => set("pickup_address", v)}
                onSave={savePickupLocation}
                disabled={!salesFields}
                campo="pickup_name"
                aviso={intentoDeEnvio && topes.has("pickup_name") ? t("Fill in where the driver picks it up. It's required.", "Ponga dónde recoge el chofer. Es obligatorio.") : undefined}
                nameInvalid={missingSet.has("pickup_name")}
                addressInvalid={missingSet.has("pickup_address")}
                namePlaceholder={recogidaLibreDelTipo ? t("e.g. the supplier's name", "p. ej. el nombre del proveedor") : t("Select a pickup point…", "Seleccione un punto de recolección…")}
                addressPlaceholder={t("Search an address…", "Busca una dirección…")}
                t={t}
              />
            </div>
            )}

            {/* ---- Delivery ---- */}
            {!laRecogen && (<>
            {isIntraStore ? (
              // Intra-store transfer: the destination is another known store, picked
              // from the dropdown — but the dropoff address is always shown too.
              <div className="grid g2">
                {destinoCongelado ? (
                  // Su tienda recibe, y eso no se elige (D-312). Se enseña, para que se vea a dónde va.
                  <div className="field">
                    <label>{t("Store destination", "Tienda destino")}</label>
                    <input value={d.delivery_name ?? ""} disabled />
                  </div>
                ) : (
                <Sel
                  label={t("Store destination", "Tienda destino")}
                  val={deliveryStore}
                  // Neither the origin store nor the pickup address is offered as the destination (D-267, D-276).
                  opts={opcionesDeDestino(d, settings.stores, reglaDelTipo)}
                  // The destination store IS the dropoff name for a transfer.
                  on={(v) => setD((p) => eligeDestino(p, v, settings.stores))}
                  disabled={!salesFields}
                  placeholder={t("Select destination store", "Seleccione tienda destino")}
                  invalid={missingSet.has("delivery_name") || missingSet.has("delivery_address")}
                />
                )}
                {/* En un tipo que recibe, la dirección de entrega **sale de la tienda** del desplegable de
                    al lado y no se teclea (D-302): «como es intertienda, la dirección de entrega debe
                    ser una de las tiendas». En los demás tipo-a-tienda se sigue pudiendo corregir. */}
                <Txt label={t("Delivery Address", "Dirección de Entrega")} val={d.delivery_address} on={(v) => set("delivery_address", v)} disabled={!salesFields || homeIsDestination} placeholder={t("filled from the destination store", "se completa desde la tienda destino")} />
              </div>
            ) : (
              <div className="grid g2">
                <LocationCombo
                  nameLabel={t("Dropoff Name", "Nombre de Destino")}
                  addressLabel={t("Delivery Address (dropoff)", "Dirección de Entrega (destino)")}
                  name={d.delivery_name}
                  address={d.delivery_address}
                  options={deliveryOptions}
                  onName={(v) => set("delivery_name", v)}
                  onAddress={(v) => set("delivery_address", v)}
                  onSave={saveDeliveryLocation}
                  disabled={!salesFields}
                  nameInvalid={missingSet.has("delivery_name")}
                  addressInvalid={missingSet.has("delivery_address")}
                  namePlaceholder={t("Select a saved site…", "Seleccione un sitio guardado…")}
                  addressPlaceholder={t("Start typing an address…", "Empiece a escribir una dirección…")}
                  t={t}
                />
              </div>
            )}

            {/* ---------- Exact pin (for sites with no real address yet, e.g. a construction site) ---------- */}
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: showPinPicker ? 8 : 0 }}>
              <button className="btn btn-ghost btn-sm" disabled={!salesFields} onClick={() => {
                setPinDraft(d.delivery_lat != null && d.delivery_lng != null ? [d.delivery_lat, d.delivery_lng] : null);
                // Abrir para mirar no cambia la procedencia: se hereda la del pedido.
                setPinDraftSource(d.delivery_pin_source ?? null);
                if (!showPinPicker) void buscarDireccionDelSelector();
                setShowPinPicker((s) => !s);
              }}>
                📍 {t("Set exact location on map", "Marcar ubicación exacta en el mapa")}
              </button>
              {pinLookupBusy ? (
                <span className="hint">{t("Looking up the address…", "Buscando la dirección…")}</span>
              ) : d.delivery_lat != null && d.delivery_lng != null && (
                <span className="hint">
                  {d.delivery_pin_source === "manual"
                    ? t("Exact pin set — the driver will navigate straight to it.", "Pin exacto marcado — el chofer navegará directo a él.")
                    : t("Location found from the address above.", "Ubicación encontrada a partir de la dirección de arriba.")}
                </span>
              )}
            </div>
            {showPinPicker && (
              <div className="card" style={{ marginBottom: 12 }}>
                <div className="hint" style={{ marginBottom: 8 }}>
                  {t("Move the mouse to preview the spot, then right-click to drop the pin — useful when there's no formal address yet (a construction site, a lot).", "Mueva el mouse para previsualizar el punto y haga clic derecho para marcarlo — útil cuando aún no hay una dirección formal (un sitio de construcción, un lote).")}
                </div>
                {buscandoDireccion ? (
                  <div className="hint" style={{ height: 280, display: "flex", alignItems: "center", justifyContent: "center" }}>{t("Looking up the address…", "Buscando la dirección…")}</div>
                ) : (
                <MapView
                  // El centro solo se lee al montar: la clave lo vuelve a montar cuando llega la dirección (D-877).
                  key={vistaSelector.referencia ? vistaSelector.referencia.join(",") : "sin-direccion"}
                  pickable
                  zone={LOCAL_ZONE_LATLNG}
                  // Referencia, no encuadre: las tiendas NO entran en `fitTo` ni en `center`. Con
                  // siete puntos dentro del marco el mapa se alejaría y se perdería el detalle
                  // justo donde importa, que es alrededor del pin.
                  stores={tiendasConPapel}
                  points={puntosDeReferencia}
                  pickedPoint={pinDraft}
                  center={vistaSelector.center}
                  zoom={vistaSelector.zoom}
                  onPick={(lat, lng) => dropPin(lat, lng)}
                  height={280}
                />
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button className="btn btn-primary btn-sm" disabled={!pinDraft} onClick={() => {
                    if (!pinDraft) return;
                    savePin(pinDraft[0], pinDraft[1]);
                  }}>{t("Save pin", "Guardar pin")}</button>
                  {(d.delivery_lat != null || pinDraft) && (
                    <button className="btn btn-ghost btn-sm" onClick={() => {
                      set("delivery_lat", null); set("delivery_lng", null); set("delivery_pin_source", null);
                      setPinDraft(null); setPinDraftSource(null); setShowPinPicker(false);
                    }}>{t("Clear pin", "Quitar pin")}</button>
                  )}
                  <button className="btn btn-ghost btn-sm" onClick={() => { setPinDraft(null); setPinDraftSource(null); setShowPinPicker(false); }}>{t("Cancel", "Cancelar")}</button>
                </div>
              </div>
            )}

            </>)}
            {origenIgualDestino && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>
                ⚠ {t("The origin store and the destination store are the same — they must be different.", "La tienda de origen y la de destino son la misma — deben ser diferentes.")}
              </div>
            )}

            {pickupEqualsDropoff && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>
                ⚠ {t("Pickup and delivery address are the same — they must be different.", "La dirección de recolección y de entrega son iguales — deben ser diferentes.")}
              </div>
            )}

            {/* Delivery notes are now entered here as role-targeted notes
                (tag "Driver"/"Everyone") — the old single Delivery Notes field
                was folded into this "Add note" section. */}
            <RoleNotes notes={d.role_notes ?? []} me={me} onAdd={addDraftNote} onRemove={removeDraftNote} t={t} lang={lang} />

            {!laRecogen && (<>
            <div className="section-label">{t("Route", "Ruta")}</div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button className="btn btn-ghost" onClick={calcRoute} disabled={routing}>
                {routing ? t("Calculating…", "Calculando…") : t("🚚 Auto-calculate distance & ETA", "🚚 Calcular distancia y tiempo")}
              </button>
              {/* Miles are auto-calculated only — read-only, never hand-typed. */}
              <div style={{ width: 110 }}>
                <div className="hint" style={{ marginBottom: 2 }}>{t("Miles", "Millas")}</div>
                <div style={{ fontFamily: "Archivo", fontSize: 18, fontWeight: 700 }}>
                  {d.route_miles != null ? `${d.route_miles} mi` : "—"}
                </div>
              </div>
              {d.route_duration && (
                <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                  <span><b style={{ fontFamily: "Archivo", fontSize: 18 }}>{d.route_duration}</b> {t("drive", "manejo")}</span>
                  <span className="sema" style={{ background: d.route_traffic ? "var(--green)" : "var(--gray)", color: "#fff" }}>
                    {d.route_traffic ? t("live traffic", "tráfico en vivo") : t("typical", "típico")} · {d.route_provider}
                  </span>
                </div>
              )}
            </div>
            <div className="hint">{t("Miles come from the live routing service — press Auto-calculate to fill them in.", "Las millas provienen del servicio de ruteo en vivo — presione Calcular para llenarlas.")}</div>
            {routeErr && <div className="hint" style={{ color: "var(--red)" }}>{routeErr}</div>}
            {!routing && avisoMillas}
            {!routing && !routeErr && (d.delivery_address || "").trim() && d.route_miles == null && (
              <div className="hint" style={{ color: "var(--amber)" }}>⚠ {t("Delivery address not verified yet — recalculate to confirm it maps to a real location.", "Dirección de entrega no verificada — recalcule para confirmar que corresponde a una ubicación real.")}</div>
            )}

            </>)}
            {showWarehouse && (
              <>
                <div className="section-label">{t("Warehouse / Preparing", "Almacén / Preparación")}</div>
                <div className="grid g2">
                  <Txt label={t("Actual Pallets (warehouse)", "Pallets Reales (almacén)")} type="number" val={d.actual_pallets ?? ""} on={(v) => set("actual_pallets", v === "" ? null : Number(v))} disabled={!whFields} placeholder={d.est_pallets != null ? t(`est. ${d.est_pallets}`, `est. ${d.est_pallets}`) : ""} />
                  {!laRecogen && <Sel label={t("Assigned Driver", "Chofer Asignado")} val={d.assigned_driver} opts={[...driverNames(users), ...temporales]} labels={Object.fromEntries(temporales.map((n) => [n, `${n} ${t("(temp)", "(temporal)")}`]))} on={(v) => set("assigned_driver", v)} disabled={!adminFields || sinMaterial} placeholder={t("Unassigned", "Sin asignar")} />}
                </div>
                {(() => {
                  const v = palletVariance(d);
                  return v ? (
                    <div className="hint" style={{ color: "var(--amber)", fontWeight: 600, marginTop: 4 }}>
                      ⚠ {t(
                        `Actual pallets (${v.actual}) differ from the sales estimate (${v.est}) by ${v.diff > 0 ? "+" : ""}${v.diff}.`,
                        `Las pallets reales (${v.actual}) difieren del estimado de ventas (${v.est}) por ${v.diff > 0 ? "+" : ""}${v.diff}.`,
                      )}
                    </div>
                  ) : null;
                })()}
                {adminFields && !laRecogen && (
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn btn-ghost btn-sm" onClick={suggestAndSet}>✨ {t("Suggest least-busy driver", "Sugerir chofer menos ocupado")}</button>
                  </div>
                )}
                {conflicts.length > 0 && (
                  <div className="card" style={{ marginTop: 10, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
                    <b style={{ color: "var(--amber-text)" }}>⚠ {t("Schedule conflict", "Conflicto de horario")}</b>
                    <div className="hint" style={{ marginTop: 2 }}>
                      {t(
                        `${d.assigned_driver} already has an overlapping window this day:`,
                        `${d.assigned_driver} ya tiene una ventana que se traslapa ese día:`,
                      )}{" "}
                      {conflicts.map((c) => `#${orderLabel(c)} (${fmtWindows(c.delivery_windows)})`).join(", ")}
                    </div>
                  </div>
                )}
              </>
            )}
            {!whFields && !salesFields && (
              <div className="hint">{t("You have view-only access to this order at its current stage.", "Tiene acceso de solo lectura a esta orden en su etapa actual.")}</div>
            )}
          </>
        )}

        {/* ---------- REJECT REASON ---------- */}
        {showReject && (
          <div className="field" style={{ marginTop: 14 }}>
            <label>{t("Rejection reason (sent back to sales)", "Motivo del rechazo (se envía a ventas)")}</label>
            <textarea rows={2} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} autoFocus placeholder={t("What needs to change?", "¿Qué se necesita cambiar?")} />
          </div>
        )}

        {/* ---------- PALLET CONFIRMATION (pickup) — "ready" is a popup, see below ---------- */}
        {showPickupConfirm && existing && (
          <div style={{ marginTop: 14 }}>
          <ChoferYPallets pedido={existing} />
          <div className="field">
            <label>{t("How many pallets did you load?", "¿Cuántas pallets cargó?")}</label>
            <input type="number" min={1} step="any" value={pickupPallets} onChange={(e) => setPickupPallets(e.target.value)} />
            <div className="hint">
              {t(`Total on this order: ${existing.actual_pallets ?? existing.est_pallets ?? "—"}. Loading fewer splits the order into #${orderLabel({ ...existing, order_suffix: existing.order_suffix ?? "a" })} (this trip) and a new staged trip with the rest.`,
                 `Total de la orden: ${existing.actual_pallets ?? existing.est_pallets ?? "—"}. Cargar menos divide la orden en #${orderLabel({ ...existing, order_suffix: existing.order_suffix ?? "a" })} (este viaje) y un nuevo viaje preparado con el resto.`)}
            </div>
          </div>
          </div>
        )}

        {/* ---------- PROOF OF DELIVERY ---------- */}

        {/* ---------- POD (view, after delivery) ---------- */}
        {!editing && existing?.pod_received_by && (
          <div className="card" style={{ marginTop: 14 }}>
            <b>✅ {t("Delivered to", "Entregado a")}:</b> {existing.pod_received_by}
            {existing.pod_delivered_at && <span className="hint"> · {fmtDateTime(existing.pod_delivered_at)}</span>}
            {existing.delivered_address && (
              <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "var(--amber-soft)", border: "1px solid var(--amber)", fontSize: 13 }}>
                <b style={{ color: "var(--amber-text)" }}>⚠ {t("Delivered at a different address", "Entregado en otra dirección")}</b>
                <div style={{ marginTop: 2 }}>{existing.delivered_address}</div>
                <div className="hint" style={{ marginTop: 2 }}>{t("Ordered:", "Pedido:")} {existing.delivery_address || "—"}</div>
              </div>
            )}
            {existing.pod_lat != null && existing.pod_lng != null && (
              <div style={{ marginTop: 6, fontSize: 12.5 }}>
                📍 <a className="link-tel" href={mapLink(existing.pod_lat, existing.pod_lng)} target="_blank" rel="noopener noreferrer">
                  {t("Delivered at this location", "Entregado en esta ubicación")}
                </a>
                {existing.pod_accuracy != null && <span className="hint"> (±{existing.pod_accuracy} m)</span>}
              </div>
            )}
            {existing.pod_signature && (
              // eslint-disable-next-line @next/next/no-img-element
              <div style={{ marginTop: 8 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={existing.pod_signature}
                  alt="signature"
                  onClick={() => setViewSig(true)}
                  title={t("Open full size", "Ver en grande")}
                  style={{ maxHeight: 90, background: "#fff", border: "1px solid var(--line)", borderRadius: 8, cursor: "zoom-in" }}
                />
              </div>
            )}
          </div>
        )}

        {/* ---------- CANCEL REASON ---------- */}
        {showCancel && (
          <div className="field" style={{ marginTop: 14 }}>
            <label>{t("Cancellation reason (recorded for reporting)", "Motivo de cancelación (registrado para reportes)")}</label>
            {/* Se guarda la CLAVE, no la etiqueta: antes viajaba el texto traducido y el mismo motivo
                quedaba escrito en dos idiomas según quien anulara (122). */}
            <select value={cancelReason} onChange={(e) => { setCancelReason(e.target.value); setCancelNote(""); }} autoFocus>
              <option value="">{t("Select a reason…", "Seleccione un motivo…")}</option>
              {motivos.map((r) => <option key={r.key} value={r.key}>{t(r.en, r.es)}</option>)}
            </select>
            {pideTextoLibre(cancelReason, motivos) && (
              <input
                style={{ marginTop: 8 }}
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder={t("Say why (required)", "Escriba por qué (obligatorio)")}
              />
            )}
          </div>
        )}

        {/* ---------- RE-DELIVERY: record a repeat ----------
            Shown to exactly the roles the DATABASE allows to log one. The
            guard (see the deliveries_guard_stage trigger) accepts warehouse,
            manager, office (`accounting`, since 118) and driver, with admin
            bypassing it entirely.
            It used to be gated on capabilities — canFulfill || canApprove ||
            canDeliver — which also let accounting and logistics in through
            "approve". Verified against the live database: both are refused
            with "Not allowed to log this re-delivery", so those two roles had
            a button that could only ever throw. */}
        {/* ---------- ENTREGAR YA / DESHACER UN PASO (D-361, migración 139) ---------- */}
        {/* Office y el gerente cierran una orden que se entregó sin marcarse (o que el cliente se llevó del
            mostrador), y deshacen la etapa que alguien adelantó por error. El motivo es obligatorio: sin él, en
            el historial queda un salto sin explicación. La base dice lo mismo (139), así que ningún botón de
            aquí puede acabar en un error del guard.
            D-383 (142): almacén también deshace aquí —`delivered`, `ready` y `fulfilling`, un paso— pero solo en
            órdenes de sus tiendas (`deshaceAqui`), y con el mismo motivo obligatorio. Es el que sustituye al
            «Volver a preparando» de D-287. */}
        {/* Sus dos botones («✓ Marcar entregada ya», «↩ Deshacer etapa») están en el menú «Acciones ▾» desde D-497;
            aquí queda el motivo, que se abre desde allí. */}
        {!editing && existing && (puedeEntregarYa(me.role, existing.stage) || deshaceAqui) && (showEntregarYa || showDeshacer) && (
          <div className="field" style={{ marginTop: 14 }}>
            <label>{showEntregarYa
              ? t("Why is this being marked delivered without a signature?", "¿Por qué se marca entregada sin firma?") + (pasaSinDatos ? t(" (optional)", " (opcional)") : "")
              : t("Why is this stage being undone?", "¿Por qué se deshace esta etapa?")}</label>
            <textarea rows={2} value={motivoDeSalto} onChange={(e) => setMotivoDeSalto(e.target.value)} autoFocus
              placeholder={showEntregarYa
                ? t("e.g. customer picked it up at the counter", "ej. el cliente se lo llevó del mostrador")
                : t("e.g. marked by mistake", "ej. se marcó por error")} />
            {showEntregarYa && me.role === "admin" && (
              <div data-entregada-antes style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 12 }}>
                  {t("Delivered on (optional)", "Entregada el (opcional)")}
                  <input type="date" className="inp" value={diaDeEntrega} max={todayISO()} onChange={(e) => setDiaDeEntrega(e.target.value)} />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 12 }}>
                  {t("Delivered by (optional)", "La entregó (opcional)")}
                  <select className="inp" value={choferDeEntrega} onChange={(e) => setChoferDeEntrega(e.target.value)}>
                    <option value="">{existing.assigned_driver ? `${existing.assigned_driver} (${t("current", "actual")})` : "—"}</option>
                    {soloActivos(users).filter((u) => u.role === "driver" && u.full_name && u.full_name !== existing.assigned_driver)
                      .sort((a, b) => a.full_name.localeCompare(b.full_name))
                      .map((u) => <option key={u.id} value={u.full_name}>{u.full_name}</option>)}
                    {temporales.filter((n) => n !== existing.assigned_driver).map((n) => <option key={n} value={n}>{n} {t("(temp)", "(temporal)")}</option>)}
                  </select>
                </label>
              </div>
            )}
            {showEntregarYa && (
              <div className="hint" style={{ color: "var(--amber-text)" }}>
                ⚠ {t("No signature or GPS is recorded. The order closes as delivered and leaves the working queues.",
                      "No se registra firma ni GPS. La orden se cierra como entregada y sale de las colas de trabajo.")}
              </div>
            )}
            {showDeshacer && etapaAnterior(existing.stage) && (
              <div className="hint">{t(`It goes back to ${stageLabel(etapaAnterior(existing.stage)!, lang)}.`, `Vuelve a ${stageLabel(etapaAnterior(existing.stage)!, lang)}.`)}</div>
            )}
            {showDeshacer && existing.stage === "delivered" && (
              <div className="hint">{t("What was signed is kept; only the stage goes back.", "Lo que se firmó se conserva; solo vuelve la etapa.")}</div>
            )}
            {/* Lo que avisaba el «Volver a preparando» de D-287: puede haber un chofer ya en camino. */}
            {showDeshacer && existing.stage === "ready" && (
              <div className="hint" style={{ color: "var(--amber-text)" }}>
                ⚠ {t("It stops being ready to load: a driver may already be on the way to pick it up.",
                      "Deja de estar lista para cargar: puede haber un chofer ya en camino a recogerla.")}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => { setShowEntregarYa(false); setShowDeshacer(false); setMotivoDeSalto(""); }} disabled={busy}>{t("Cancel", "Cancelar")}</button>
              <button className="btn btn-primary btn-sm" disabled={busy || (!motivoDeSalto.trim() && !(showEntregarYa && pasaSinDatos))} onClick={() => void (showEntregarYa ? entregarYa() : deshacerEtapa())}>
                {showEntregarYa ? t("Mark delivered without signature", "Marcar entregada sin firma") : t("Undo stage", "Deshacer etapa")}
              </button>
            </div>
          </div>
        )}

        {/* «🔁 Registrar reentrega» está en el menú «Acciones ▾» desde D-497 (su explicación, en el `title` de la opción);
            aquí queda el formulario, que se abre desde allí. */}
        {!editing && existing && existing.stage === "delivered"
          && (["admin", "warehouse", "driver"].includes(me.role) || ordersLikeOfficeManager(me.role)) && showRedeliver && (
          <div className="field" style={{ marginTop: 14 }}>
            <label>{t("Why does this order need to be delivered again?", "¿Por qué debe entregarse esta orden de nuevo?")}</label>
            <textarea rows={2} value={redeliverReason} onChange={(e) => setRedeliverReason(e.target.value)} autoFocus placeholder={t("e.g. wrong pallet loaded, damaged in transit…", "ej. pallet equivocada, dañado en tránsito…")} />
            <label style={{ marginTop: 10 }}>{t("How many pallets are left to deliver?", "¿Cuántos pallets faltan por entregar?")}</label>
            <input type="number" min={0.1} step="0.1" value={redeliverPallets} onChange={(e) => setRedeliverPallets(e.target.value)} placeholder={t("e.g. 3", "ej. 3")} style={{ maxWidth: 200 }} data-pallets-reentrega />
            <div className="hint">{t(`They become load “b” of the same order (#${orderLabel(existing)}); what was delivered stays as load “a”.`, `Serán la carga «b» de la misma orden (#${orderLabel(existing)}); lo entregado queda como carga «a».`)}</div>
            <label style={{ marginTop: 10 }}>{t("Was there an additional charge to the customer for this re-delivery? ($)", "¿Hubo un cargo adicional al cliente por esta reentrega? ($)")}</label>
            <input type="number" min={0} step="0.01" value={redeliverCharge} onChange={(e) => setRedeliverCharge(e.target.value)} placeholder={t("0 = no extra charge", "0 = sin cargo adicional")} style={{ maxWidth: 200 }} />
            <div className="hint">{t("Leave 0 (or blank) if the re-delivery is free. This becomes the delivery fee on the new load.", "Deje 0 (o vacío) si la reentrega es gratis. Esto será el costo de entrega de la carga nueva.")}</div>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => { setShowRedeliver(false); setRedeliverReason(""); setRedeliverCharge(""); }} disabled={busy}>{t("Cancel", "Cancelar")}</button>
              <button className="btn btn-amber btn-sm" disabled={busy || !redeliverReason.trim() || !(Number(redeliverPallets) > 0)} onClick={recordRedelivery}>{t("Create re-delivery", "Crear reentrega")}</button>
            </div>
          </div>
        )}

        {/* ---------- STILL MISSING (moved to the bottom, right above the buttons) ---------- */}
        {editing && !soloFecha && paso === "completo" && missing.length > 0 && (
          <details className="card" data-faltan open={faltanAbierto} onToggle={(e) => setFaltanAbierto(e.currentTarget.open)} style={{ marginTop: 14, marginBottom: 0, background: "var(--red-tint)", borderColor: "var(--red)" }}>
            <summary style={{ cursor: "pointer", color: "var(--red)", fontWeight: 700 }}>{t("Still missing", "Faltan")} ({missing.length})</summary>
            <ul style={{ margin: "6px 0 0 18px", fontSize: 12.5, lineHeight: 1.5 }}>
              {missing.map((m) => <li key={m.key} data-tope={topes.has(m.key) || undefined}>{topes.has(m.key) ? <b>{t(m.en, m.es)} — {t("required", "obligatorio")}</b> : t(m.en, m.es)}</li>)}
            </ul>
            <div className="hint" style={{ marginTop: 4 }}>{topes.size > 0
              ? t("Marked in red above. The ones marked required must be filled in before you can submit; a draft can be saved without them.", "Marcados en rojo arriba. Los obligatorios hay que llenarlos para poder enviar; un borrador se guarda sin ellos.")
              : pasaSinDatos
                ? t("Marked in red above. You can save and submit without them.", "Marcados en rojo arriba. Puede guardar y enviar sin ellos.")
                : t("Marked in red above. You can still submit — you'll be asked to confirm.", "Marcados en rojo arriba. Aún puede enviar — se le pedirá confirmar.")}</div>
          </details>
        )}

        {/* ---------- POR QUÉ VA A APROBACIÓN (D-639) ---------- */}
        {paso === "completo" && avisaMotivos && (editing || existing?.stage === "draft" || existing?.stage === "rejected") && (
          <div className="card" data-motivos-de-aprobacion style={{ marginTop: 14, marginBottom: 0, background: "var(--amber-soft)", borderColor: "var(--amber)" }}>
            <b style={{ color: "var(--amber-text)" }}>⏳ {t("This order will need office approval", "Esta orden necesitará aprobación de oficina")}</b>
            <ul style={{ margin: "6px 0 0 18px", fontSize: 12.5, lineHeight: 1.5 }}>
              {motivosDeOficina.map((m) => <li key={m.tipo}>{textoDelMotivo(m, lang === "es")}</li>)}
            </ul>
          </div>
        )}

        {/* Adjuntos (204): una orden nueva no tiene id todavía; se adjuntan al guardarla. */}
        {isNew && paso === "completo" && (
          <div className="hint" data-adjuntos-tras-guardar>📎 {t("Attachments (invoice PDF, screenshots) can be added once the order is saved.", "Los adjuntos (factura en PDF, capturas) se añaden una vez guardada la orden.")}</div>
        )}
        {/* ---------- ACTIONS ---------- */}
        {/* Hidden during the initial new-order step (which has its own Next). */}
        {/* Viendo la orden (D-497): el menú «Acciones ▾» y la principal (`stageActions`), sin nada más — «Duplicar» y
            «Eliminar», que iban aquí a la izquierda, están dentro del menú. Editando, el pie es el de siempre: Guardar y
            Cancelar (y Eliminar, si se puede, como hasta ahora). */}
        {enlaceAparte && paso === "completo" && <div className="hint" data-enlace-aparte style={{ marginTop: 12 }}>{enlaceAparte}</div>}
        {paso === "completo" && (
        <div className="modal-actions">
          {editing && existing && borraAqui && (
            <button className="btn btn-danger" onClick={remove} disabled={busy}>{t("Delete", "Eliminar")}</button>
          )}
          {editing && <span style={{ flex: 1 }} />}

          {editing ? (
            <>
              {!isNew && alcance !== "nada" && (
                <button className="btn btn-ghost" onClick={() => { setEditing(false); setD(existing!); }} disabled={busy}>{t("Cancel edit", "Cancelar edición")}</button>
              )}
              {isNew ? (
                <>
                  <button className="btn btn-danger" onClick={async () => { if (await confirmAction(t("Discard this order? Nothing will be saved.", "¿Descartar esta orden? No se guardará nada."), { danger: true, confirmLabel: t("Discard", "Descartar") })) onClose(); }} disabled={busy}>{t("Discard", "Descartar")}</button>
                  {canCreate(me) && <button className="btn btn-ghost" onClick={save} disabled={busy}>{t("Save draft", "Guardar borrador")}</button>}
                  {canCreate(me) && (
                    <button className="btn btn-primary" disabled={busy} onClick={async () => {
                      // Office Managers and Office approve their own orders on the spot, and
                      // any order sold from an auto-approve store is approved on
                      // creation regardless of who places it — EXCEPT an
                      // Intertienda without a PO #, which must go to Pending.
                      const motivos = await motivosAlEnviar(d);
                      const autoApprove = naceAprobada(quienCrea(motivos));
                      const motivoDeOficina = !autoApprove && motivos.length ? textoDeMotivos(motivos, false) : undefined;
                      const payload = withDurations({
                        ...d,
                        stage: autoApprove ? "approved" : "pending",
                        ...(autoApprove ? { approved_by: me.id, approved_at: new Date().toISOString() } : {}),
                      });
                      // Intertienda con la factura de otra Intertienda abierta (D-549): «Juntar» (un viaje), «Crear duplicada»
                      // (otro viaje) o Cancelar. Juntar NO crea nada: suma la PO y los pallets a la otra y cierra.
                      if (blockSubmit(payload)) return;
                      const conQuien = ofreceJuntar(payload, deliveries, settings.order_type_rules);
                      if (conQuien) {
                        const respuesta = await preguntarJuntar(conQuien, puedeJuntarEn(me.role, conQuien.stage));
                        if (respuesta === "cancelar") return;
                        if (respuesta === "juntar") { if (await juntarCon(conQuien, payload)) onClose(); return; }
                      }
                      if (!(await passesChecks(payload, { facturaYaDecidida: !!conQuien }))) return;
                      setBusy(true);
                      const row = await addDelivery(payload, { motivo: motivoDeOficina });
                      setBusy(false);
                      if (row) {
                        void pushNotifs(avisosAlGuardarOrden({ antes: null, despues: row, descuento: feeSuggestion.discount, users, actorId: me.id, tiendas: settings.stores }));
                        notify(autoApprove
                          ? t(`Order #${orderLabel(row)} created and approved`, `Orden #${orderLabel(row)} creada y aprobada`)
                          : motivoDeOficina
                            ? t(`Order #${orderLabel(row)} needs office approval: ${textoDeMotivos(motivos, false)}`, `La orden #${orderLabel(row)} necesita aprobación de oficina: ${textoDeMotivos(motivos, true)}`)
                            : t(`Order #${orderLabel(row)} submitted for approval`, `Orden #${orderLabel(row)} enviada a aprobación`));
                        onClose();
                      }
                    }}>{!naceAprobada(quienCrea(motivosDeOficina))
                      ? t("Create (goes to approval)", "Crear (va a aprobación)")
                      : ordersLikeOfficeManager(me.role)
                        ? t("Create order (approved)", "Crear orden (aprobada)")
                        : t("Create (auto-approved)", "Crear (auto-aprobada)")}</button>
                  )}
                </>
              ) : (
                <button className="btn btn-primary" onClick={save} disabled={busy}>{soloFecha ? t("Save date", "Guardar fecha") : t("Save changes", "Guardar cambios")}</button>
              )}
            </>
          ) : existing && me.role === "driver" ? (
            // The driver's run buttons live up in their delivery card (right
            // under the notes), so all that's left down here is the way out.
            <button className="btn btn-ghost" onClick={requestClose}>{t("Close", "Cerrar")}</button>
          ) : existing ? (
            stageActions
          ) : null}
        </div>
        )}
      </div>
    </div>

    {viewSig && existing?.pod_signature && (
      <PhotoLightbox
        photos={[existing.pod_signature]}
        index={0}
        onIndex={() => undefined}
        onClose={() => setViewSig(false)}
        t={t}
      />
    )}

    {/* «Juntar en #X» al escribir la factura en una Intertienda que ya existe (D-557). */}
    {juntarExistente.dialogo}

    {/* «La factura ya existe» en una Intertienda (D-549): tres salidas en vez del sí/no. «Juntar» solo si la base le deja
        a este rol escribir la otra orden en su etapa (`puedeJuntarEn`); si no, se dice por qué y quién puede. */}
    {preguntaJuntar && (
      <div className="overlay" style={{ zIndex: 10000 }} data-pregunta-juntar onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) responderJuntar("cancelar"); }}>
        <div className="modal" role="dialog" aria-modal="true" style={{ maxWidth: 460 }}>
          <h3 style={{ marginTop: 0 }}>{t("Invoice # already exists", "La factura ya existe")}</h3>
          <p style={{ whiteSpace: "pre-wrap" }}>{t(
            `Order #${orderLabel(preguntaJuntar.con)} (PO ${preguntaJuntar.con.po2 || "—"}, ${preguntaJuntar.con.est_pallets ?? 0} pallets) already has invoice #${preguntaJuntar.con.invoice_num || d.invoice_num}. Would you like to make a separate order (multiple trips) or join the orders for 1 trip?`,
            `La orden #${orderLabel(preguntaJuntar.con)} (PO ${preguntaJuntar.con.po2 || "—"}, ${preguntaJuntar.con.est_pallets ?? 0} pallets) ya tiene la factura #${preguntaJuntar.con.invoice_num || d.invoice_num}. ¿Crear una orden aparte (otro viaje) o juntarlas en un viaje?`,
          )}</p>
          {!preguntaJuntar.puede && (
            <p className="hint" data-juntar-no-permitido>{t(
              `You can't join them: your role can't change that order while it is ${stageLabel(preguntaJuntar.con.stage, lang)}. Office, logistics or a manager can. Ask them, or create it separately.`,
              `No puedes juntarlas: tu rol no puede cambiar esa orden mientras está en ${stageLabel(preguntaJuntar.con.stage, lang)}. Oficina, logística o un gerente sí. Pídeselo, o créala aparte.`,
            )}</p>
          )}
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={() => responderJuntar("cancelar")}>{t("Cancel", "Cancelar")}</button>
            <button type="button" className="btn" data-crear-duplicada onClick={() => responderJuntar("duplicar")}>{t("Create duplicate (another trip)", "Crear duplicada (otro viaje)")}</button>
            {preguntaJuntar.puede && (
              <button type="button" className="btn btn-primary" data-juntar autoFocus onClick={() => responderJuntar("juntar")}>
                {t(`Join with #${orderLabel(preguntaJuntar.con)} (one trip)`, `Juntar con #${orderLabel(preguntaJuntar.con)} (un viaje)`)}
              </button>
            )}
          </div>
        </div>
      </div>
    )}

    {/* CONFIRM-PALLETS POPUP — opens after pressing "Mark ready". The only way
        out is Confirm or Discard; a backdrop click does nothing on purpose. */}
    {/* PROOF-OF-DELIVERY POPUP — opened by "Mark delivered". A focused sheet
        rather than a panel further down the order, because the driver is
        doing this one-handed at the tailgate and shouldn't have to hunt for
        the signature box. Backdrop clicks do nothing: half a signature lost
        to a stray tap is worse than an extra tap on "Back". */}
    {showPod && existing && (
      <div className="overlay" style={{ zIndex: 60 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal" style={{ maxWidth: 460 }}>
          <h3 style={{ marginTop: 0 }}>✅ {laRecogen ? t("Customer picked up", "El cliente la recogió") : t("Confirm delivery", "Confirmar entrega")}</h3>
          <div className="hint" style={{ marginTop: -6, marginBottom: 12 }}>
            #{orderLabel(existing)}{existing.account ? ` · ${existing.account}` : ""}
          </div>
              {pideFactura && (
                <div className="field" style={{ marginBottom: 12 }}>
                  <label>{t("Invoice #", "Factura #")}{!pasaSinDatos && <span className="req-star"> *</span>}</label>
                  <input data-factura-de-la-recogida value={facturaDeLaRecogida} onChange={(e) => setFacturaDeLaRecogida(e.target.value)} />
                </div>
              )}
              {pideFoto && fotosDeLaPrueba}
              <label style={pideFoto ? { marginTop: 14 } : undefined}>{laRecogen ? t("Who picked it up", "Quién la recogió") : t("Received by", "Recibido por")}</label>
              <input value={podName} onChange={(e) => setPodName(e.target.value)} placeholder={laRecogen ? t("Name of the person who took it", "Nombre de quien se la llevó") : t("Name of person who received it", "Nombre de quien recibió")} />
              {signatureOn && (
                <>
                  <label style={{ marginTop: 10 }}>{t("Signature", "Firma")}</label>
                  <SignaturePad onChange={setPodSig} />
                </>
              )}

              {!pideFoto && fotosDeLaPrueba}

              {!laRecogen && (<>
              {/* Override: delivered somewhere other than the ordered address. */}
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, cursor: "pointer", textTransform: "none", letterSpacing: 0 }}>
                <input type="checkbox" style={{ width: "auto", margin: 0 }} checked={deliveredElsewhere} onChange={(e) => setDeliveredElsewhere(e.target.checked)} />
                📍 {t("I delivered at a different address", "Entregué en otra dirección")}
              </label>
              {deliveredElsewhere && (
                <div className="field" style={{ marginTop: 8 }}>
                  <div className="hint" style={{ marginTop: 0, marginBottom: 4 }}>
                    {t("Ordered address:", "Dirección del pedido:")} {existing?.delivery_address || "—"}
                  </div>
                  {/* D-882: lista de tiendas/bodegas (Ernesto: «I also want dropdowns so I can just select the store»).
                      Elegir una llena el mismo texto de abajo (`delivered_address`); escribir a mano sigue valiendo. No hay
                      campo de punto para la entrega (`pod_lat/lng` es el GPS del chofer y no se pisa). */}
                  {lugaresEntrega.length > 0 && (
                    <select
                      data-entregar-en-tienda
                      aria-label={t("Pick a store or warehouse", "Elija una tienda o bodega")}
                      value={lugarDeLaDireccion(lugaresEntrega, deliveredAddress)?.name ?? ""}
                      onChange={(e) => {
                        const l = lugaresEntrega.find((x) => x.name === e.target.value);
                        if (l) setDeliveredAddress(l.address);
                      }}
                      style={{ marginBottom: 8 }}
                    >
                      <option value="">{t("🏬 Pick a store or warehouse…", "🏬 Elija una tienda o bodega…")}</option>
                      {lugaresEntrega.map((l) => (
                        <option key={l.name} value={l.name}>
                          {l.bodega ? "📦 " : "🏬 "}{l.name} — {l.address}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    data-entregar-en-direccion
                    value={deliveredAddress}
                    onChange={(e) => setDeliveredAddress(e.target.value)}
                    placeholder={t("…or type the address where you delivered", "…o escriba la dirección donde entregó")}
                  />
                  <div className="hint" style={{ color: "var(--amber)", fontWeight: 600, marginTop: 4 }}>
                    ⚠ {t("This will be reported to the office.", "Esto se reportará a la oficina.")}
                  </div>
                </div>
              )}

              {/* «📍 Your location will be recorded…» fuera (D-541, el dueño: «remove that message that you location will be
                  recorded»). La ubicación se sigue guardando igual; solo se avisa si NO se puede. */}
              {!geoAvailable() && (
                <div className="hint" style={{ marginTop: 6 }}>
                  {t("📍 Location can't be recorded here (needs a secure https connection).", "📍 No se puede registrar la ubicación aquí (requiere conexión https segura).")}
                </div>
              )}
              </>)}
              {/* Say what's still missing BEFORE the driver taps. This gate used
                  to be invisible until the button was pressed and a toast said
                  no — which reads as "I pressed delivered and nothing happened". */}
              {podBlocker && (
                <div className="hint" style={{ marginTop: 8, color: "var(--amber)", fontWeight: 600 }}>
                  ⚠ {podBlocker}
                </div>
              )}
              {podAviso && (
                <div className="hint" data-entrega-sin-datos style={{ marginTop: 8 }}>
                  {t("Optional for you: you can confirm without it.", "Opcional para usted: puede confirmar sin eso.")} {podAviso}
                </div>
              )}
              {/* Full-size targets: this is tapped standing at a tailgate. */}
              <div className="modal-actions" style={{ marginTop: 14 }}>
                <button className="btn btn-ghost" onClick={() => { setShowPod(false); setPodName(""); setPodSig(null); setJustificacion(null); setDeliveredElsewhere(false); setDeliveredAddress(""); }} disabled={busy}>{t("Cancel", "Cancelar")}</button>
                <button className="btn btn-green" data-confirmar-entregado disabled={busy || !!podBlocker || fotosProcesando} onClick={deliverWithPod}>{laRecogen ? t("Confirm customer pickup", "Confirmar que la recogió") : t("Confirm delivered", "Confirmar entregado")}</button>
              </div>
        </div>
      </div>
    )}

    {/* Agregar material (D-339), del vendedor dueño de la orden. Un vendedor: «a veces agendo un
        Delivery pero luego el cliente me solicita más material… no voy a poder editar sino que voy
        a poder agregar más facturas e incrementar # de Pallets».

        Dos campos y una sola escritura. NO es «editar la orden»: la dirección, la fecha y la tarifa
        no se tocan, y el guard de la 138 lo hace cumplir aunque alguien llegue por otro camino. */}
    {showRestaurar && existing && (
      <RestaurarOrden pedido={existing} rol={me.role} lang={lang} t={t} onClose={() => setShowRestaurar(false)} />
    )}
    {showFalta && existing && (
      <ReportarFalta pedido={existing} users={users} onClose={() => setShowFalta(false)} onSaved={(m) => notify(m)} />
    )}
    {showDevolucion && existing && <IniciarDevolucion pedido={existing} onClose={() => setShowDevolucion(false)} />}
    {showCorregirPallets && existing && <CorregirPallets pedido={existing} onCerrar={() => setShowCorregirPallets(false)} />}
    {showAddMaterial && existing && (() => {
      const problema = matFactura.trim() ? problemaDeFactura(matFactura, existing) : null;
      const palletsAhora = existing.est_pallets ?? 0;
      const palletsPedidos = matPallets.trim() === "" ? null : Number(matPallets);
      const palletsSuben = palletsPedidos != null && Number.isFinite(palletsPedidos) && palletsPedidos > palletsAhora;
      const palletsBajan = palletsPedidos != null && Number.isFinite(palletsPedidos) && palletsPedidos < palletsAhora;
      const enOtra = matFactura.trim() && !problema ? avisoDeFacturaEnOtraOrden(deliveries, matFactura, existing.id) ?? matEnOtra : null;
      const hayAlgo = (!!matFactura.trim() && !problema) || palletsSuben;
      // Camión que se pasa y plan ya publicado (D-342): lo decide `lib/agregar-material-avisos`; aquí solo se pinta.
      const avisos = avisosDeAgregarMaterial({
        pedido: existing, pallets: palletsPedidos, todas: deliveries, settings,
        paradasPublicadas: rutasPublicadas ? rutasPublicadas.flatMap((r) => r.paradas) : null,
      });
      return (
      <div className="overlay" style={{ zIndex: 60 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal" style={{ maxWidth: 420 }}>
          <h3 style={{ marginTop: 0 }}>➕ {t("Add material", "Agregar material")}</h3>
          <p className="hint" style={{ marginTop: 0 }}>
            {t("The same delivery, with more material on it. You can add an invoice and raise the pallets — nothing else changes.",
               "El mismo envío, con más material. Puede agregar una factura y subir los pallets — nada más cambia.")}
          </p>

          <div className="field">
            <label>{t("Additional invoice", "Factura adicional")}</label>
            <input type="text" autoFocus maxLength={MAX_LARGO_FACTURA} value={matFactura}
              onChange={(e) => setMatFactura(e.target.value)} />
            {/* Las que ya tiene, para que nadie repita una mirando otra pantalla. */}
            <div className="hint">
              {t("Already on this order:", "Ya en esta orden:")}{" "}
              <strong>{facturasDeLaOrden(existing).join(" · ") || t("none", "ninguna")}</strong>
            </div>
            {problema === "repetida" && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600 }}>
                ⚠ {t("This order already has that invoice.", "Esta orden ya tiene esa factura.")}
              </div>
            )}
            {problema === "larga" && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600 }}>
                ⚠ {t(`Too long (max ${MAX_LARGO_FACTURA} characters).`, `Demasiado larga (máximo ${MAX_LARGO_FACTURA} caracteres).`)}
              </div>
            )}
            {problema === "es_so" && (
              <div className="hint" data-factura-es-so style={{ color: "var(--red)", fontWeight: 600 }}>
                ⚠ {t(AVISO_ES_SO.en, AVISO_ES_SO.es)}
              </div>
            )}
            {problema === "tope" && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600 }}>
                ⚠ {t("This order already has the maximum number of invoices.", "Esta orden ya tiene el máximo de facturas.")}
              </div>
            )}
            {/* Que el número esté en OTRA orden avisa pero NO bloquea: cuando un cliente pide más
                material lo normal es que la factura nueva sea suya, y el que de verdad importa —
                repetirla en ESTA orden— sí para el guardado. */}
            {enOtra && (
              <div className="hint" style={{ color: "var(--amber)", fontWeight: 600 }}>
                ⚠ {t(`Order #${orderLabel(enOtra)} already uses that invoice.`, `La orden #${orderLabel(enOtra)} ya usa esa factura.`)}
              </div>
            )}
          </div>

          <div className="field">
            <label>{t("Total pallets", "Pallets en total")}</label>
            <input type="number" min={palletsAhora} step="1" value={matPallets}
              onChange={(e) => setMatPallets(e.target.value)} />
            {/* Se teclea el TOTAL, no lo que se suma: es como lo dice quien lo mira, y evita la
                pregunta «¿los 2 son los nuevos o el total?». */}
            <div className="hint">{t(`Now: ${palletsAhora}. Warehouse counts the real ones when it loads.`,
                                     `Ahora: ${palletsAhora}. Almacén cuenta los reales al cargar.`)}</div>
            {palletsBajan && (
              <div className="hint" style={{ color: "var(--red)", fontWeight: 600 }}>
                ⚠ {t("Pallets can only go up here. To lower them, call the office.",
                      "Aquí los pallets solo suben. Para bajarlos, llame a oficina.")}
              </div>
            )}
            {/* Avisan y dejan seguir (D-342): el material va a salir igual; lo que hace falta es que
                ventas sepa que logística tiene que enterarse. */}
            {avisos.desborda && (
              <div className="hint" style={{ color: "var(--amber)", fontWeight: 600 }}>
                ⚠ {t(`This goes over ${avisos.desborda.chofer}'s truck: ${avisos.desborda.usados} already on it + ${avisos.desborda.conEsta} from this order = ${avisos.desborda.usados + avisos.desborda.conEsta} of ${avisos.desborda.capacidad} pallets. You can still add it — let logistics know.`,
                      `Esto se pasa del camión de ${avisos.desborda.chofer}: ${avisos.desborda.usados} que ya lleva + ${avisos.desborda.conEsta} de esta orden = ${avisos.desborda.usados + avisos.desborda.conEsta} de ${avisos.desborda.capacidad} pallets. Puede agregarlo igual — avise a logística.`)}
              </div>
            )}
            {avisos.enPlanPublicado && (
              <div className="hint" style={{ color: "var(--amber)", fontWeight: 600 }}>
                ⚠ {t("This order is already on a published route plan, made with the old pallet count. You can still add it — let logistics know so they re-plan.",
                      "Esta orden ya está en un plan de ruta publicado, hecho con los pallets de antes. Puede agregarlo igual — avise a logística para que vuelva a planificar.")}
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
            <button className="btn btn-ghost" onClick={() => setShowAddMaterial(false)} disabled={busy}>{t("Cancel", "Cancelar")}</button>
            <button className="btn btn-primary" onClick={guardarMaterial} disabled={busy || !hayAlgo}>{t("Add", "Agregar")}</button>
          </div>
        </div>
      </div>
      );
    })()}

    {/* Confirmar el MONTO al comenzar la preparación (D-450). Vuelve el diálogo de D-146 sin su bloqueo: el dueño,
        «they just need to confirm the amount», y preguntado, «confirmar el monto, sin bloqueo». Solo lo abre
        `comenzarPreparacion`, y solo para los tipos que cobran (`pideConfirmarTarifa`).
        Nota D-551 (2026-10-14): el diálogo es ahora `ConfirmarTarifaAlComenzar`, el mismo que abre la columna
        «Siguiente paso» de Almacén; lo que devuelve lo escribe `confirmarYComenzar`. */}
    {showStartConfirm && existing && (
      <ConfirmarTarifaAlComenzar pedido={existing} sugerencia={feeSuggestion} adminReal={realRole === "admin"} ocupado={busy}
        onCancelar={() => setShowStartConfirm(false)} onConfirmar={(escritura) => void confirmarYComenzar(escritura)} />
    )}

    {/* «Marcar listo»: los pallets reales (D-143, D-287). Nota D-551: el diálogo es `ConfirmarPallets`, el mismo de la
        columna «Siguiente paso» de Almacén. */}
    {showReadyConfirm && existing && (
      <ConfirmarPallets pedido={existing} ocupado={busy} opcional={pasaSinDatos} onDescartar={() => setShowReadyConfirm(false)}
        onConfirmar={(escritura) => void confirmReady(escritura)}
        onInvalido={() => notify(t("Enter the confirmed pallet count.", "Ingrese la cantidad confirmada de pallets."))} />
    )}
    </>
  );
}

/** «Misma factura»: se teclea el número COMPLETO y se busca con la lupa (o Enter). No enseña ninguna factura ajena mientras
 *  se escribe; qué casa lo decide `ordenConEsaFactura` (D-337). */
function BuscaFactura({ busca, onPick, t }: {
  busca: (numero: string) => Delivery | null;
  onPick: (invoice: string) => void;
  t: (en: string, es: string) => string;
}) {
  const [q, setQ] = useState("");
  // `undefined`: todavía no se ha buscado. `null`: se buscó y no hay ninguna.
  const [hallada, setHallada] = useState<Delivery | null | undefined>(undefined);
  const buscar = () => {
    if (!q.trim()) return;
    const o = busca(q);
    setHallada(o);
    if (o?.invoice_num) onPick(o.invoice_num.trim());
  };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          placeholder={t("Full invoice number…", "Número de factura completo…")}
          value={q}
          onChange={(e) => { setQ(e.target.value); setHallada(undefined); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); buscar(); } }}
        />
        <button type="button" className="btn btn-ghost btn-sm" disabled={!q.trim()} onClick={buscar} aria-label={t("Search", "Buscar")} title={t("Search", "Buscar")}>🔍</button>
      </div>
      {hallada === null && <div className="hint" style={{ marginTop: 4 }}>{t("No order has that exact invoice number.", "Ninguna orden tiene exactamente ese número de factura.")}</div>}
      {hallada && <div className="hint" style={{ marginTop: 4 }}>✓ {t("Found", "Encontrada")}: #{hallada.invoice_num} · #{orderLabel(hallada)}{hallada.account ? ` · ${hallada.account}` : ""}</div>}
    </div>
  );
}

/** Visual meta for each note tag (label + color). */

/** Role-targeted notes: a tagged list plus an on-demand "Add note" composer.
 * Everyone sees every note; the tag says who it's for. Added only when needed,
 * so an order with no notes shows just the "Add note" affordance. */
function RoleNotes({ notes, me, onAdd, onRemove, t, lang }: {
  notes: RoleNote[];
  me: Profile;
  /** `false` = no se guardó (la base la rechazó): el redactor no se cierra ni pierde el texto (D-869). */
  onAdd: (role: NoteRole, text: string) => void | boolean | Promise<void | boolean>;
  onRemove: (id: string) => void | Promise<void>;
  t: (en: string, es: string) => string;
  lang: string;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<NoteRole>("everyone");
  const [text, setText] = useState("");
  const roleLabel = (r: NoteRole) => (lang === "es" ? NOTE_ROLE_META[r].es : NOTE_ROLE_META[r].en);

  const submit = async () => {
    if (!text.trim()) return;
    if ((await onAdd(role, text)) === false) return;
    setText(""); setRole("everyone"); setOpen(false);
  };

  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div className="section-label" style={{ marginTop: 0 }}>{t("Notes", "Notas")}</div>
        {!open && (
          <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>＋ {t("Add note", "Agregar nota")}</button>
        )}
      </div>

      {notes.length === 0 && !open && (
        <div className="hint" style={{ marginTop: 2 }}>{t("No notes yet.", "Sin notas todavía.")}</div>
      )}

      {notes.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
          {notes.map((n) => {
            const meta = NOTE_ROLE_META[n.role] ?? NOTE_ROLE_META.everyone;
            const canRemove = me.role === "admin" || n.by === me.id;
            return (
              <div key={n.id} className="card" style={{ padding: "8px 10px", display: "flex", alignItems: "flex-start", gap: 8 }}>
                <span style={{ background: meta.bg, color: meta.fg, borderRadius: 6, padding: "2px 7px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>
                  {meta.emoji} {roleLabel(n.role)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{n.text}</div>
                  <div className="hint" style={{ marginTop: 2 }}>{(n.by_name || t("Someone", "Alguien"))} · {fmtDateTime(n.at)}</div>
                </div>
                {canRemove && (
                  <button className="btn btn-sm btn-ghost" title={t("Remove note", "Eliminar nota")} onClick={() => onRemove(n.id)}>✕</button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {open && (
        <div className="card" style={{ marginTop: 8, padding: 10 }}>
          <label style={{ margin: 0, textTransform: "none", letterSpacing: 0, display: "flex", alignItems: "center", gap: 6 }}>
            {t("For", "Para")}
            <select value={role} onChange={(e) => setRole(e.target.value as NoteRole)} style={{ width: "auto" }}>
              {(["everyone", "sales", "warehouse", "logistics", "driver"] as NoteRole[]).map((r) => (
                <option key={r} value={r}>{roleLabel(r)}</option>
              ))}
            </select>
          </label>
          <textarea rows={2} style={{ marginTop: 8 }} autoFocus value={text} onChange={(e) => setText(e.target.value)}
            placeholder={t("Write a short note…", "Escriba una nota corta…")} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => { setOpen(false); setText(""); }}>{t("Cancel", "Cancelar")}</button>
            <button className="btn btn-primary btn-sm" onClick={submit} disabled={!text.trim()}>{t("Add note", "Agregar nota")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Los botones de acción de la ficha (vista, no edición): **la principal fuera y todo lo demás en «Acciones ▾»** (D-497).
 *
 * Qué acciones hay, cuál es la principal y en qué orden salen lo decide `accionesDeLaFicha` (`lib/acciones-de-la-ficha.ts`),
 * con las mismas condiciones que tenía cada botón cuando eran botones sueltos. Aquí solo se enchufa cada una a lo que
 * hacía (`alPulsar`) y se pinta: los avisos («En camino desde…»), el menú, los pasos a medio hacer con su Atrás y su
 * Confirmar, y la principal a la derecha.
 */
function StageActions({
  me, stage, busy, pedido, onEdit, edicion, onMove, etapaDeEnvio, showReject, setShowReject, rejectReason,
  showCancel, setShowCancel, cancelListo, onPrint, onPrintPolicy, onRequestDeliver, podOpen,
  onClienteRecogio, onAddMaterial, onRequestStart, onRequestReady,
  pickupConfirmOpen, onRequestPickup, onConfirmPickup, onCancelPickup, onQuickPickup,
  departedAt, onDepart, arrivedAt, onArrive, puedeRecibirla, onReceive,
  deshaceAqui, deshacerRecogida: deshacerLaRecogida, onDeshacerRecogida, sinListo,
  borraAqui, motivoDeSaltoAbierto, onEntregarYa, onDeshacer, reentregaAbierta, onReentrega, onDuplicate, onDelete,
  reportaFalta, onReportarFalta, devolucion, onIniciarDevolucion, onRestaurar, deArriba, ranura,
}: {
  /** Las acciones de la cabecera (D-NEXT), y el hueco de arriba donde también se pinta el menú. El chofer no tiene ninguno. */
  deArriba: readonly OpcionDelMenu[]; ranura: HTMLElement | null;
  me: Profile; stage: Stage; busy: boolean;
  /** El pedido, para las acciones que necesitan sus datos y no solo su etapa. */
  pedido: Delivery;
  /** «El cliente la recogió» (474). */
  onClienteRecogio: () => void;
  onEdit: () => void;
  /** Qué abre «Editar» para esta persona (D-480): el formulario, solo la fecha, o no hay botón. */
  edicion: AlcanceDeEdicion;
  onMove: (to: Stage, note?: string) => void;
  /** Dónde aterriza esta orden si se envía: `approved` o `pending` (D-313, `etapaAlEnviar`). */
  etapaDeEnvio: Stage;
  showReject: boolean; setShowReject: (v: boolean) => void; rejectReason: string;
  showCancel: boolean; setShowCancel: (v: boolean) => void;
  /** Si el motivo elegido (y su texto libre, cuando lo pide) ya permite confirmar la anulación. */
  cancelListo: boolean;
  onPrint: () => void; onPrintPolicy: () => void; onRequestDeliver: () => void; podOpen: boolean;
  /** Abre el diálogo de «Agregar material» del vendedor dueño de la orden (D-339). */
  onAddMaterial: () => void;
  /** «Comenzar preparación» (D-450): abre la confirmación del monto, o mueve la etapa si el tipo no cobra tarifa. */
  onRequestStart: () => void;
  /** «Marcar listo»: abre la confirmación de pallets (el confirmar/descartar vive allí). */
  onRequestReady: () => void;
  pickupConfirmOpen: boolean; onRequestPickup: () => void; onConfirmPickup: () => void; onCancelPickup: () => void;
  /** Driver's one-tap pickup: takes the full load, no count prompt. */
  onQuickPickup: () => void;
  departedAt: string | null; onDepart: () => void;
  arrivedAt: string | null; onArrive: () => void;
  /** Almacén, en `picked_up`, y la orden va a su tienda (`puedeRecibir`, D-409). */
  puedeRecibirla: boolean; onReceive: () => void;
  /** Deshacer un paso (D-361/D-383) y borrar (D-383): necesitan las tiendas, los calcula la ficha. */
  deshaceAqui: boolean; borraAqui: boolean;
  /** «↩ Deshacer recogido» del chofer (D-527): `deshacerRecogida` con el historial; `null`, no se ofrece. */
  deshacerRecogida: DeshacerRecogida; onDeshacerRecogida: () => void;
  /** «Recoger de todos modos» (D-527, 168): el paso con su nota obligatoria, que se pinta aquí, donde está su botón. */
  sinListo: {
    abierto: boolean; nota: string; setNota: (v: string) => void;
    abrir: () => void; cerrar: () => void; confirmar: () => void;
    /** Dónde se recoge: el aviso dice a qué almacén se avisa. */
    tienda: string | null;
  };
  /** El motivo de «Marcar entregada ya» / «Deshacer etapa» está abierto: sus dos opciones salen del menú. */
  motivoDeSaltoAbierto: boolean; onEntregarYa: () => void; onDeshacer: () => void;
  /** El formulario de reentrega está abierto: su opción sale del menú. */
  reentregaAbierta: boolean; onReentrega: () => void;
  onDuplicate: () => void; onDelete: () => void;
  /** «⚠ Reportar» una falta del vendedor (kpi-ventas). */
  reportaFalta: boolean; onReportarFalta: () => void;
  /** «↩ Iniciar devolución» (440): `null`, no se ofrece. */
  devolucion: ReturnType<typeof ofertaDeDevolucion>; onIniciarDevolucion: () => void;
  /** «↩ Restaurar orden» (admin, en una anulada): abre su confirmación. */
  onRestaurar: () => void;
}) {
  const { t } = usePrefs();
  // «Dejar en tienda» (D-224) se abre desde el menú; su formulario se pinta aquí, en el sitio de su botón de antes.
  const [dejarAbierto, setDejarAbierto] = useState(false);
  const fa = accionesDeLaFicha({
    yo: me, pedido: { ...pedido, stage }, edicion, etapaDeEnvio, puedeRecibirla, deshaceAqui, borraAqui, ocupado: busy, reportaFalta, devolucion, esDevolucion: esDevolucion(pedido),
    deshacerRecogida: deshacerLaRecogida,
    salidaEn: departedAt, llegadaEn: arrivedAt,
    abierto: {
      anular: showCancel, rechazar: showReject, recoger: pickupConfirmOpen, dejar: dejarAbierto, pod: podOpen,
      motivoDeSalto: motivoDeSaltoAbierto, reentrega: reentregaAbierta, recogerSinListo: sinListo.abierto,
    },
  });
  // Lo que hace cada acción: lo MISMO que hacía su botón. Un `Record` completo: una acción nueva sin enchufar no compila.
  const alPulsar: Record<IdDeAccion, () => void> = {
    enviar: () => onMove(etapaDeEnvio),
    reenviar: () => onMove(etapaDeEnvio),
    aprobar: () => onMove("approved"),
    comenzar: onRequestStart,
    marcar_listo: onRequestReady,
    // El chofer recoge con un toque, la carga entera; la oficina confirma el recuento (y parte una carga corta).
    recoger: me.role === "driver" ? onQuickPickup : onRequestPickup,
    recoger_sin_listo: sinListo.abrir,
    deshacer_recogida: onDeshacerRecogida,
    recibir: onReceive,
    marcar_entregado: onRequestDeliver,
    cliente_recogio: onClienteRecogio,
    editar: onEdit,
    agregar_material: onAddMaterial,
    iniciar_viaje: onDepart,
    llegue: onArrive,
    dejar_en_tienda: () => setDejarAbierto(true),
    desbloquear: () => onMove("pending"),
    entregar_ya: onEntregarYa,
    // Sin recoger antes: la misma prueba de entrega; `deliverWithPod` encadena la recogida.
    entregar_sin_recoger: onRequestDeliver,
    deshacer: onDeshacer,
    reentrega: onReentrega,
    imprimir: onPrint,
    politica: onPrintPolicy,
    duplicar: onDuplicate,
    reportar_falta: onReportarFalta,
    iniciar_devolucion: onIniciarDevolucion,
    restaurar: onRestaurar,
    rechazar: () => setShowReject(true),
    anular: () => setShowCancel(true),
    eliminar: onDelete,
  };
  const tx = (x: Texto) => t(x.en, x.es);
  const hora = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const p = fa.principal;
  // La misma lista arriba y abajo (D-NEXT): primero lo de la cabecera, luego lo de la etapa, y lo destructivo al final.
  const opciones: OpcionDelMenu[] = [...deArriba, ...fa.menu.map((a) => ({
    id: a.id,
    texto: tx(a.texto),
    titulo: a.titulo && tx(a.titulo),
    peligro: a.peligro,
    deshabilitada: a.deshabilitada && tx(a.deshabilitada),
    alPulsar: alPulsar[a.id],
  }))];
  // Un paso que se abre en el pie (el motivo, el recuento…), elegido desde el menú de arriba, quedaría fuera de la vista.
  const pie = useRef<HTMLSpanElement>(null);
  const hayPaso = fa.pasos.length > 0 || motivoDeSaltoAbierto || reentregaAbierta;
  useEffect(() => { if (hayPaso && ranura) pie.current?.parentElement?.scrollIntoView({ block: "end" }); }, [hayPaso, ranura]);

  return (
    <>
      {fa.avisos.map((a) => (
        <span key={a.id} className="hint" style={{ alignSelf: "center" }}>
          {a.id === "en_camino"
            ? <>🚗 {t("En route since", "En camino desde")} {hora(a.desde)}</>
            : <>🚦 {t("Arrived", "Llegó")} {hora(a.desde)}</>}
        </span>
      ))}
      <span ref={pie} hidden />
      <MenuDeAcciones rotulo={t("Actions", "Acciones")} opciones={opciones} />
      {ranura && createPortal(<MenuDeAcciones rotulo={t("Actions", "Acciones")} opciones={opciones} className="btn btn-ghost btn-sm" desdeLaIzquierda />, ranura)}
      {fa.pasos.includes("anular") && (
        <>
          <button className="btn btn-ghost" onClick={() => setShowCancel(false)} disabled={busy}>{t("Back", "Atrás")}</button>
          <button className="btn btn-danger" disabled={busy || !cancelListo} onClick={() => onMove("canceled")}>{t("Confirm cancel", "Confirmar cancelación")}</button>
        </>
      )}
      {fa.pasos.includes("rechazar") && (
        <>
          <button className="btn btn-ghost" onClick={() => setShowReject(false)} disabled={busy}>{t("Back", "Atrás")}</button>
          <button className="btn btn-danger" disabled={busy || !rejectReason.trim()} onClick={() => onMove("rejected", rejectReason.trim())}>{t("Confirm reject", "Confirmar rechazo")}</button>
        </>
      )}
      {fa.pasos.includes("recoger") && (
        <>
          <button className="btn btn-ghost" onClick={onCancelPickup} disabled={busy}>{t("Back", "Atrás")}</button>
          <button className="btn btn-primary" onClick={onConfirmPickup} disabled={busy}>🚚 {t("Confirm load & go", "Confirmar carga y salir")}</button>
        </>
      )}
      {fa.pasos.includes("dejar") && (
        <LeaveAtStore pedido={pedido} me={me} disabled={busy} abierto={dejarAbierto} onAbierto={setDejarAbierto} />
      )}
      {/* «Recoger de todos modos» (D-527): la nota es obligatoria y va en el evento; se avisa al almacén y a logística. */}
      {fa.pasos.includes("recoger_sin_listo") && (
        <div data-paso-sin-listo style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="hint" style={{ color: "var(--amber-text)", fontWeight: 700, marginTop: 0 }}>⚠ {t(NO_ESTA_LISTA.en, NO_ESTA_LISTA.es)}</div>
          <label style={{ fontSize: 14, fontWeight: 600 }} htmlFor="nota-sin-listo">
            {t("What's missing, or why are you taking it now? (optional)", "¿Qué falta, o por qué la recoges así? (opcional)")}
          </label>
          <textarea id="nota-sin-listo" data-nota-sin-listo rows={3} value={sinListo.nota} autoFocus disabled={busy}
            onChange={(e) => sinListo.setNota(e.target.value)} style={{ width: "100%" }}
            placeholder={t("e.g. 2 boxes of grout still missing; the customer needs the tile today", "ej. faltan 2 cajas de boquilla; el cliente necesita el piso hoy")} />
          {/* Sin nota, el evento dice que el almacén no la había marcado lista. Nunca bloquea. */}
          <div className="hint" style={{ marginTop: 0 }}>{t("Without a note it is recorded as “warehouse had not marked it ready”.", "Sin nota queda como «almacén no la había marcado lista».")}</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-ghost" style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onClick={sinListo.cerrar} disabled={busy}>{t("Back", "Atrás")}</button>
            <button data-confirmar-sin-listo className="btn btn-amber" style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
              onClick={sinListo.confirmar} disabled={busy}>
              {busy ? t("Saving…", "Guardando…") : `🚚 ${t("Confirm pickup", "Confirmar recogida")}`}
            </button>
          </div>
        </div>
      )}
      {p && (
        <button
          className={"btn " + p.estilo}
          onClick={alPulsar[p.id]}
          disabled={!!p.deshabilitada}
          title={p.deshabilitada ? tx(p.deshabilitada) : p.titulo ? tx(p.titulo) : undefined}
          data-accion-principal={p.id}
        >{tx(p.texto)}</button>
      )}
    </>
  );
}

// Click-to-call the customer via RingCentral RingOut: rings the agent's line
// first, then connects to the client. Works from a desktop (no dialer app).
function CallClientButton({
  phone, notify, t, className = "btn btn-green btn-sm",
}: {
  phone: string;
  notify: (m: string) => void;
  t: (en: string, es: string) => string;
  className?: string;
}) {
  const [calling, setCalling] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [callId, setCallId] = useState<string>("");
  const [ended, setEnded] = useState(false);

  // Human-readable, bilingual label for a RingCentral call status.
  const label = (s: string) => {
    const map: Record<string, [string, string]> = {
      InProgress: ["Ringing…", "Sonando…"],
      Success: ["Connected", "Conectado"],
      Busy: ["Line busy", "Línea ocupada"],
      NoAnswer: ["No answer", "Sin respuesta"],
      Rejected: ["Rejected", "Rechazada"],
      Error: ["Call error", "Error de llamada"],
      Finished: ["Call ended", "Llamada finalizada"],
      Voicemail: ["Voicemail", "Buzón de voz"],
    };
    const m = map[s]; return m ? t(m[0], m[1]) : s;
  };

  const poll = async (id: string) => {
    // Poll up to ~40s; stop once the call reaches a terminal state.
    const terminal = ["Success", "Busy", "NoAnswer", "Rejected", "Error", "Finished", "Voicemail"];
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const res = await fetch(`/api/call?id=${encodeURIComponent(id)}`);
        const b = await res.json().catch(() => ({}));
        if (b.callStatus) { setStatus(b.callStatus); if (terminal.includes(b.callStatus)) break; }
      } catch { /* keep polling */ }
    }
  };

  const call = async () => {
    setCalling(true);
    setStatus("");
    setEnded(false);
    setCallId("");
    try {
      const res = await fetch("/api/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: phone }),
      });
      const b = await res.json().catch(() => ({}));
      if (b.ok) {
        notify(t("Calling… your RingCentral line will ring, then connect to the client.", "Llamando… su línea RingCentral sonará y luego conectará con el cliente."));
        setStatus(b.status || "InProgress");
        if (b.id) { setCallId(b.id); await poll(b.id); }
      } else if (b.dryRun) notify(t("RingCentral calling isn’t configured.", "La llamada por RingCentral no está configurada."));
      else notify(b.error || t("Could not place the call", "No se pudo realizar la llamada"));
    } catch {
      notify(t("Network error placing the call", "Error de red al llamar"));
    } finally {
      setCalling(false);
      setEnded(true);
    }
  };

  const hangUp = async () => {
    if (!callId) return;
    try {
      await fetch(`/api/call?id=${encodeURIComponent(callId)}`, { method: "DELETE" });
      notify(t("Call ended", "Llamada finalizada"));
      setStatus("Finished");
    } catch {
      notify(t("Could not hang up", "No se pudo colgar"));
    }
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      {!calling && !ended && (
        <button className={className} onClick={call}>☎ {t("Call via RingCentral", "Llamar por RingCentral")}</button>
      )}
      {calling && (
        <>
          <button className={className} disabled>☎ {t("Calling…", "Llamando…")}</button>
          {callId && <button className="btn btn-danger btn-sm" onClick={hangUp}>🔴 {t("Hang up", "Colgar")}</button>}
        </>
      )}
      {ended && !calling && (
        <button className={className} onClick={call}>🔁 {t("Redial", "Rellamar")}</button>
      )}
      {status && <span className="sema" style={{ background: "var(--ink)", color: "#fff" }}>{label(status)}</span>}
    </span>
  );
}

/**
 * A quién llamar en una tienda de la parada (D-309).
 *
 * El dueño: *«so driver could click on any pu or del store and see the warehouse phone number so he
 * can call him»*, y eligió que salga **de la gente del directorio**, no de un número escrito por
 * tienda. Medido antes de escribirlo (producción, 2026-09-18): un chofer puede ejecutar `phone_book()`
 * con su sesión, y el departamento «Almacén» identifica mejor que el rol —hay ocho almacenistas sin
 * cuenta en la app que el rol no vería—.
 *
 * **Se pregunta al tocar, no al montar**: la pantalla del chofer se abre en cada parada del día y casi
 * ninguna necesita llamar a un almacén. Una vez preguntado, se guarda: tocar otra vez no vuelve a
 * pedirlo.
 *
 * Si el sitio no es una tienda nuestra —la casa de un cliente— esto no pinta nada.
 */
function AlmacenDeLaParada({
  nombre, tiendas, t,
}: {
  nombre: string | null | undefined;
  tiendas: NamedLocation[];
  t: (en: string, es: string) => string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [filas, setFilas] = useState<PersonaDirectorio[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const codigo = codigoDeTienda(nombre, tiendas);
  if (!codigo) return null;

  const abrir = () => {
    setAbierto((v) => !v);
    if (filas || cargando) return;
    setCargando(true);
    void createClient().rpc("phone_book").then(({ data, error: e }) => {
      setCargando(false);
      // El error se ENSEÑA, como en el directorio: una lista vacía y muda se lee como «no hay nadie»,
      // que es una respuesta distinta de «no se pudo preguntar».
      if (e) { setError(e.message); setFilas([]); return; }
      setFilas((data ?? []) as PersonaDirectorio[]);
    });
  };

  const gente = filas ? almacenDeLaTienda(filas, nombre, tiendas) : null;

  return (
    <div style={{ marginTop: 6 }}>
      <button className="btn btn-ghost btn-sm" onClick={abrir} aria-expanded={abierto}>
        📞 {t("Warehouse", "Almacén")} · {codigo}
      </button>
      {abierto && (
        <div className="box" style={{ marginTop: 6, padding: 10 }}>
          {cargando && <div className="hint" style={{ margin: 0 }}>{t("Loading…", "Cargando…")}</div>}
          {error && <div className="hint" style={{ margin: 0, color: "var(--red)" }}>{error}</div>}
          {gente && gente.length === 0 && !error && (
            <div className="hint" style={{ margin: 0 }}>
              {t("Nobody from the warehouse with a phone at this store.", "Nadie de almacén con teléfono en esta tienda.")}
            </div>
          )}
          {gente?.map((p) => {
            const href = telHref(p.phone);
            return (
              <div key={`${p.full_name}:${p.phone}`} className="detail-row">
                <span className="dk">
                  {p.full_name}
                  {p.title && <span className="hint" style={{ marginLeft: 6 }}>{p.title}</span>}
                </span>
                <span className="dv">
                  {href ? <a href={href}>{telefonoParaVer(p.phone)}</a> : telefonoParaVer(p.phone)}
                  {p.ringcentral_ext && <span className="hint" style={{ marginLeft: 6 }}>ext. {p.ringcentral_ext}</span>}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Driver-optimized delivery screen: large, glanceable delivery info + client
// contact with one-tap Call / Text / Navigate. "Call client" opens the phone's
// native dialer via a tel: link so the driver rings the customer instantly.
function DriverDeliveryScreen({
  order, settings, notify, t, actions,
}: {
  order: Delivery;
  settings: Settings;
  notify: (m: string) => void;
  t: (en: string, es: string) => string;
  /** The run buttons (start drive / pick up / deliver). Shown right under the
   * notes so they're reachable without scrolling to the modal footer. */
  actions?: React.ReactNode;
}) {
  const phone = telClean(order.delivery_phone);
  const hasPhone = phone.replace(/\D/g, "").length >= 7;
  // D-1212: la extensión de RingCentral del chofer (si está en RingCentral → Choferes): «☎️ RingCentral» abre su app.
  const [miExtension, setMiExtension] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    fetch("/api/ringcentral/mi-extension").then((r) => (r.ok ? r.json() : null)).then((b) => { if (vivo && b?.extension) setMiExtension(String(b.extension)); }).catch(() => {});
    return () => { vivo = false; };
  }, []);
  const dest = (order.delivery_address || "").trim();
  const origin = (order.pickup_address || settings.stores.find((s) => s.name === order.store)?.address || order.store || "").trim();
  // An exact pin (manual or auto-geocoded) is more precise than the address
  // text — used for navigation whenever it's available.
  const hasPin = order.delivery_lat != null && order.delivery_lng != null;
  const destParam = hasPin ? `${order.delivery_lat},${order.delivery_lng}` : dest;
  const gmaps = "https://www.google.com/maps/dir/?api=1" + (origin ? `&origin=${encodeURIComponent(origin)}` : "") + `&destination=${encodeURIComponent(destParam)}&travelmode=driving`;
  const waze = hasPin
    ? `https://www.waze.com/ul?ll=${order.delivery_lat},${order.delivery_lng}&navigate=yes`
    : `https://www.waze.com/ul?q=${encodeURIComponent(dest)}&navigate=yes`;

  // Where the driver collects the load — the pickup point's own name if it has
  // one, otherwise the store it's sold from.
  const pickupPlace = order.pickup_name || order.store;

  // El teléfono se toca y ofrece llamar o mensajear (D-150). Cerrado por defecto: se
  // despliega bajo el contacto, no encima, para que no salte nada bajo el pulgar.
  const [telAbierto, setTelAbierto] = useState(false);
  // Navegar hace lo mismo: se toca y elige app (D-151).
  const [navAbierto, setNavAbierto] = useState(false);

  return (
    <div className="drv-screen">
      {/* Step 1: collect. Stated up front so the driver knows where to start. */}
      <div className="drv-banner">
        <span className="drv-banner-step">1</span>
        <div>
          <div className="drv-banner-title">
            📦 {pickupPlace
              ? t(`Pick up in ${pickupPlace}`, `Recoger en ${pickupPlace}`)
              : t("Pick up", "Recoger")}
          </div>
          {origin && <div className="drv-banner-sub">{origin}</div>}
          {/* A quién llamar en la tienda donde recoge (D-309). */}
          <AlmacenDeLaParada nombre={pickupPlace} tiendas={settings.stores} t={t} />
        </div>
        {origin && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(origin)}`, "_blank", "noopener")}
          >
            🧭
          </button>
        )}
      </div>

      {/* Step 2: deliver. */}
      <div className="drv-banner drv-banner-drop">
        <span className="drv-banner-step">2</span>
        <div>
          <div className="drv-banner-title">
            🚚 {order.account || order.delivery_name
              ? t(`Deliver to ${order.account || order.delivery_name}`, `Entregar a ${order.account || order.delivery_name}`)
              : t("Deliver", "Entregar")}
          </div>
          <div className="drv-banner-sub">
            {[order.delivery_name && order.delivery_name !== order.account ? order.delivery_name : null, dest]
              .filter(Boolean).join(" · ") || "—"}
          </div>
          {/* Las facturas, aquí (D-153). Son el papel que se entrega EN la parada, así
              que su sitio es el paso que las usa — y aquí tienen la tarjeta entera de
              ancho, que es lo que una lista de tres números necesita. Se enseñan
              completas: una factura a medias es peor que ninguna. */}
          {order.invoice_num && (
            <div className="drv-banner-sub drv-inv">📄 INV {order.invoice_num}</div>
          )}
          {/* Y en la de destino, si el destino es otra tienda nuestra — una Intertienda (D-309).
              En una entrega a cliente no pinta nada. */}
          <AlmacenDeLaParada nombre={order.delivery_name} tiendas={settings.stores} t={t} />
          {/* La dirección es solo una ciudad (D-454): Navegar lleva al centro de la ciudad, no a la casa. */}
          <AvisoSoloCiudad orden={order} />
          {order.delivery_pin_source === "manual" && (
            <div className="drv-banner-sub" style={{ color: "var(--accent)", fontWeight: 700 }}>
              📍 {t("No formal address — an exact pin was dropped for this site. Navigate uses the pin.", "Sin dirección formal — se marcó un pin exacto para este sitio. Navegar usa el pin.")}
            </div>
          )}
        </div>
      </div>

      {/* Contacto y teléfono en la MISMA fila (D-150).
          ---------------------------------------------------------------------
          El teléfono estaba dos veces: como texto aquí y como dos botones abajo
          —"Llamar cliente" y "Mensaje"— que en la mitad de las órdenes se
          convertían en un "Sin teléfono" ocupando media rejilla para decir que
          no había nada que pulsar. Ahora el número ES el botón: si lo hay se
          toca y elige; si no lo hay, no aparece nada. */}
      <div className="drv-block">
        <div className="drv-k">👤 {t("Client contact", "Contacto del cliente")}</div>
        <div className="drv-contact">
          <span className="drv-v">{order.contact || "—"}</span>
          {hasPhone && (
            <button className="btn btn-green drv-tel" onClick={() => setTelAbierto(!telAbierto)}
              aria-expanded={telAbierto}>
              📞 {order.delivery_phone}
            </button>
          )}
        </div>
        {hasPhone && telAbierto && (
          <div className="drv-opts">
            {miExtension && (
              <a className="btn btn-primary drv-call" data-llamar-por-rc href={rcCall(phone)}
                title={t(`Opens RingCentral and calls from your extension ${miExtension}`, `Abre RingCentral y llama desde tu extensión ${miExtension}`)}>
                ☎️ RingCentral
              </a>
            )}
            <a className="btn btn-green drv-call" href={`tel:${phone}`}>📞 {t("Call", "Llamar")}</a>
            <a className="btn btn-ghost drv-call" href={`sms:${phone}`}>💬 {t("Text", "Mensaje")}</a>
            {/* La llamada por centralita solo si está encendida: sin ella el botón
                llamaría a un servicio que no existe. */}
            {settings.rc_calls_enabled && (
              <CallClientButton phone={phone} notify={notify} t={t} className="btn btn-primary drv-call" />
            )}
          </div>
        )}
      </div>

      {order.delivery_notes && (
        <div className="drv-block drv-notes">
          <div className="drv-k">📝 {t("Notes", "Notas")}</div>
          <div>{order.delivery_notes}</div>
        </div>
      )}

      {/* The run buttons live here, right after the notes — the driver's next
          action is the first thing in reach, not buried at the bottom. */}
      {actions && <div className="drv-run">{actions}</div>}

      {order.pickup_lat != null && order.pickup_lng != null && (
        <div className="drv-block">
          <div className="drv-k">📍 {t("Picked up at", "Recogido en")}</div>
          <a className="link-tel" href={mapLink(order.pickup_lat, order.pickup_lng)} target="_blank" rel="noopener noreferrer">
            {t("View pickup location", "Ver ubicación de recolección")}
          </a>
          {order.pickup_gps_at && <span className="hint"> · {fmtDateTime(order.pickup_gps_at)}</span>}
        </div>
      )}

      {/* Navegar: un botón que pregunta con qué (D-151), igual que el teléfono.
          ---------------------------------------------------------------------
          Antes eran dos botones fijos, "Navegar" y "Waze", y el primero abría
          Maps sin decir que lo hacía — dos puertas del mismo tamaño para la
          misma acción, y el nombre de una de ellas no era el de su app.
          Ahora la acción se llama por su nombre y la app se elige al tocarla.

          El teléfono se fue arriba con el contacto, y el enlace de seguimiento
          estaba DOS VECES en la misma pantalla copiando la misma URL; se quedó
          el de las notas (D-150). */}
      {dest && (
        <div className="drv-nav">
          <button className="btn btn-primary drv-call drv-nav-btn"
            onClick={() => setNavAbierto(!navAbierto)} aria-expanded={navAbierto}>
            🧭 {t("Navigate", "Navegar")}
          </button>
          {navAbierto && (
            <div className="drv-opts">
              <button className="btn btn-primary drv-call" onClick={() => window.open(gmaps, "_blank", "noopener")}>🗺️ Maps</button>
              <button className="btn btn-ghost drv-call" onClick={() => window.open(waze, "_blank", "noopener")}>Waze</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Share the live tracking link with the customer. Three ways:
//  • Text  — opens the phone's SMS app to the customer's number, pre-filled.
//  • WhatsApp — opens WhatsApp with the message ready to send.
//  • Auto SMS — sends server-side via /api/notify (Twilio). No-op with a clear
//    hint until TWILIO_* env vars are set.
function ShareTracking({
  order, enabled, notify, t,
}: {
  order: Delivery;
  /** Whether sending live tracking to the customer is turned on in Settings.
   * When off, no send buttons show — only the parent's "Copy tracking link". */
  enabled: boolean;
  notify: (m: string) => void;
  t: (en: string, es: string) => string;
}) {
  const [sending, setSending] = useState(false);
  // Which SMS provider (if any) the server is configured to send through.
  const [smsProvider, setSmsProvider] = useState<string | null | undefined>(undefined);
  const phoneDigits = telClean(order.delivery_phone).replace(/[^\d+]/g, "");
  const hasPhone = phoneDigits.replace(/\D/g, "").length >= 7;

  useEffect(() => {
    let alive = true;
    fetch("/api/notify")
      .then((r) => r.json())
      .then((d) => { if (alive) setSmsProvider(d.sms ?? null); })
      .catch(() => { if (alive) setSmsProvider(null); });
    return () => { alive = false; };
  }, []);

  const buildMessage = () => {
    const url = `${location.origin}/track/${order.id}`;
    const who = order.contact ? `${order.contact}, ` : "";
    // Include the estimated delivery date + time window when we have them.
    const date = order.delivery_date ? fmtDate(order.delivery_date) : "";
    const win = order.delivery_windows ? ` ${fmtWindows(order.delivery_windows)}` : "";
    const whenEn = date ? ` for ${date}${win}` : "";
    const whenEs = date ? ` para el ${date}${win}` : "";
    return t(
      `Hi ${who}your RDZ delivery #${orderLabel(order)} is scheduled${whenEn}. Track it live here: ${url}`,
      `Hola ${who}su entrega RDZ #${orderLabel(order)} está programada${whenEs}. Siga su estado aquí: ${url}`,
    );
  };

  const openSms = () => {
    const body = encodeURIComponent(buildMessage());
    // "sms:NUMBER?&body=..." is the form both iOS and Android accept.
    window.location.href = `sms:${phoneDigits}?&body=${body}`;
  };

  const openWhatsApp = () => {
    const num = phoneDigits.replace(/\D/g, "");
    window.open(`https://wa.me/${num}?text=${encodeURIComponent(buildMessage())}`, "_blank", "noopener");
  };

  const autoSms = async () => {
    setSending(true);
    try {
      const res = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "sms", to: phoneDigits, message: buildMessage() }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.ok) notify(t(`Tracking SMS sent via ${body.provider || "SMS"}`, `SMS de seguimiento enviado por ${body.provider || "SMS"}`));
      else if (body.dryRun) notify(t("RingCentral isn’t set up yet — add the keys in .env.local and restart.", "RingCentral aún no está configurado — agregue las claves en .env.local y reinicie."));
      else notify(body.error || t("Could not send SMS", "No se pudo enviar el SMS"));
    } catch {
      notify(t("Network error sending SMS", "Error de red al enviar el SMS"));
    } finally {
      setSending(false);
    }
  };

  const configured = smsProvider != null;

  // Live-tracking sending turned off in Settings → hide the whole send section
  // (Send SMS / WhatsApp / SMS app). The parent still offers "Copy tracking link".
  if (!enabled) return null;

  return (
    <div style={{ marginTop: 14 }}>
      <div className="section-label" style={{ marginTop: 0 }}>{t("Send live tracking to customer", "Enviar seguimiento al cliente")}</div>
      {hasPhone ? (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {/* Primary path: server-side send — works on desktop, no phone app needed. */}
            <button className="btn btn-primary btn-sm" onClick={autoSms} disabled={sending || smsProvider === undefined}
              title={configured ? t("Send now via RingCentral", "Enviar ahora por RingCentral") : t("Set up RingCentral in .env.local first", "Configure RingCentral en .env.local primero")}>
              {sending ? t("Sending…", "Enviando…") : `📨 ${t("Send SMS", "Enviar SMS")}${smsProvider ? ` (${smsProvider})` : ""}`}
            </button>
            <button className="btn btn-green btn-sm" onClick={openWhatsApp}>🟢 WhatsApp</button>
            {/* sms: only helps on a phone; offered as a secondary "open SMS app". */}
            <button className="btn btn-ghost btn-sm" onClick={openSms} title={t("Opens your device's SMS app (phone only)", "Abre la app de SMS del dispositivo (solo teléfono)")}>💬 {t("SMS app", "App SMS")}</button>
          </div>
          <div className="hint" style={{ marginTop: 6 }}>
            {smsProvider === undefined
              ? t("Checking SMS setup…", "Comprobando configuración de SMS…")
              : configured
                ? t(`✅ Server SMS is ready (${smsProvider}) — “Send SMS” delivers straight from your desktop.`, `✅ SMS por servidor listo (${smsProvider}) — “Enviar SMS” envía directamente desde el escritorio.`)
                : t("⚠ RingCentral not configured — “Send SMS” won’t work from the desktop until you add the keys in .env.local and restart. WhatsApp works now.", "⚠ RingCentral no configurado — “Enviar SMS” no funcionará desde el escritorio hasta agregar las claves en .env.local y reiniciar. WhatsApp funciona ahora.")}
          </div>
        </>
      ) : (
        <div className="hint">{t("Add a delivery phone number to text the customer their tracking link.", "Agregue un teléfono de entrega para enviar el enlace de seguimiento al cliente.")}</div>
      )}
    </div>
  );
}

/** Cuántas fotos caben en «Fotos del material» desde la oficina (D-NEXT: «no solo 1 sino máximo 29»). */
const FOTOS_POR_ORDEN = 29;

// El renglón de la ubicación (D-NEXT): «🧭 Navegar», que pregunta con qué app (Google Maps con el viaje recogida → entrega, o
// Waze hasta la entrega), «📍 Ver en el mapa» y «🔗 Copiar enlace». Lo que abre cada uno sale debajo del renglón.
// El mapa (ayuda 62770f89, 12 nov) se ve aquí mismo, con el pin de la entrega y la tienda de recogida: nada navega fuera
// (regla del dueño «abrir en tarjeta»). Sin punto de entrega, lo dice.
function UbicacionDeLaOrden({ orden, tiendas, viaje, conMapa, alCopiar, t }: {
  orden: Delivery; tiendas: StoreMarker[]; viaje: { origin: string; destination: string } | null; conMapa: boolean;
  alCopiar?: () => void; t: (en: string, es: string) => string;
}) {
  const [abierto, setAbierto] = useState<"navegar" | "mapa" | null>(null);
  const alterna = (q: "navegar" | "mapa") => setAbierto((v) => (v === q ? null : q));
  if (!viaje && !conMapa && !alCopiar) return null;
  const m = abierto === "mapa" ? mapaDeLaOrden(orden, tiendas) : null;
  const ir = (url: string) => { window.open(url, "_blank", "noopener"); setAbierto(null); };
  return (
    <div style={{ marginTop: 10 }} data-ver-en-el-mapa={orden.id}>
      <div className="fila-de-ubicacion">
        {viaje && (
          <button type="button" className="btn btn-primary btn-sm" aria-expanded={abierto === "navegar"} onClick={() => alterna("navegar")} data-accion="navegar">
            🧭 {t("Navigate", "Navegar")} {abierto === "navegar" ? "▴" : "▾"}
          </button>
        )}
        {conMapa && (
          <button type="button" className={"btn btn-sm " + (abierto === "mapa" ? "btn-primary" : "btn-ghost")} aria-pressed={abierto === "mapa"}
            onClick={() => alterna("mapa")} data-accion="ver-en-el-mapa">
            📍 {abierto === "mapa" ? t("Hide map", "Ocultar mapa") : t("Show on map", "Ver en el mapa")}
          </button>
        )}
        {alCopiar && <button type="button" className="btn btn-ghost btn-sm" onClick={alCopiar} data-accion="copiar-enlace">🔗 {t("Copy link", "Copiar enlace")}</button>}
      </div>
      {viaje && abierto === "navegar" && (
        <div className="fila-de-ubicacion" data-con-que-navegar style={{ marginTop: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir(
            "https://www.google.com/maps/dir/?api=1" + (viaje.origin ? `&origin=${encodeURIComponent(viaje.origin)}` : "") +
            `&destination=${encodeURIComponent(viaje.destination)}&travelmode=driving`)}>🗺️ Google Maps</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => ir(`https://www.waze.com/ul?q=${encodeURIComponent(viaje.destination)}&navigate=yes`)}>🚗 Waze</button>
        </div>
      )}
      {m && (m.sinUbicacion
        ? <div className="hint" data-sin-ubicacion-orden style={{ marginTop: 6 }}>{t("This order has no location on the map yet (no pin for the delivery address).", "Esta orden todavía no tiene ubicación en el mapa (la dirección de entrega no tiene pin).")}</div>
        : <div style={{ marginTop: 8 }}><MapView points={m.puntos} stores={tiendas} fitTo={m.encuadre} height="min(45vh, 340px)" /></div>)}
    </div>
  );
}

// Human label for an activity-log event. Stage kinds reuse the stage labels;
// created/edited get their own wording.
function eventLabel(kind: string, lang: "en" | "es"): string {
  if (kind === "created") return lang === "es" ? "Creada" : "Created";
  if (kind === "edited") return lang === "es" ? "Editada" : "Edited";
  if (kind === "note") return lang === "es" ? "💬 Nota" : "💬 Note";
  if (kind === KIND_RECIBIDA) return lang === "es" ? "📥 Recibida por almacén" : "📥 Received by warehouse";
  // Saltada / retomada / rechazada por el cliente (D-487): la razón del rechazo va en la nota del evento.
  const deParada = etiquetaDeEventoDeParada(kind, lang);
  if (deParada) return deParada;
  const s = stageInfo(kind);
  if (s.key === kind) return stageLabel(kind, lang);
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

// ---- Small field helpers --------------------------------------------------
function Txt({ label, val, on, type = "text", disabled, placeholder, invalid, min, max, inputMode }: {
  label: string; val: unknown; on: (v: string) => void; type?: string; disabled?: boolean; placeholder?: string; invalid?: boolean;
  /** El teclado del teléfono: «numeric» saca solo números (D-630). */
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  /** Tope inferior del selector (fechas: hoy, D-532). El selector no deja elegir antes; lo escrito a mano lo para `passesChecks`. */
  min?: string;
  /** Tope superior (fechas: el último año que se acepta, D-658). */
  max?: string;
}) {
  return (
    <div className="field">
      <label>{label}{invalid && <span className="req-star"> *</span>}</label>
      <input className={invalid ? "invalid" : ""} type={type} step={type === "number" ? "any" : undefined} value={(val as string) ?? ""} disabled={disabled} placeholder={placeholder} min={min} max={max} inputMode={inputMode}
        // Una fecha antes del `min` escrita a mano no entra (D-711): el selector ya la pinta apagada.
        onChange={(e) => { if (type === "date" && min && e.target.value && e.target.value < min) return; on(e.target.value); }} />
    </div>
  );
}

/**
 * Account — UN solo control: se escribe y sugiere (D-305). El dueño: «a search bar that
 * autopopulates automatically when you start typing, so it will be a search and dropdown in the same
 * field». D-299 tenía dos —filtro arriba, `select` abajo— y se veían los dos a la vez.
 *
 * `on(v)` dispara el autorrellenado de contacto, teléfono y tipo (ver el sitio de llamada), así que
 * se llama SOLO al confirmar —clic en una sugerencia, Enter o salir del campo—, nunca por tecla. Qué
 * se confirma lo decide `decisionAlConfirmar`, que es lo que se prueba importado.
 */
function AccountCombo({ val, on, options, marca, fija, disabled, placeholder, invalid, req, t }: {
  val: unknown; on: (v: string) => void;
  /** Marca la cuenta con «*» (el formulario nuevo de Roberto marca todo lo obligatorio). */
  req?: boolean;
  options: string[]; disabled?: boolean; placeholder?: string;
  /** En rojo, como los demás campos obligatorios que faltan (`cuenta-obligatoria`). */
  invalid?: boolean;
  /** Una nota junto a la sugerencia: «no está en Clientes» (D-689). */
  marca?: (o: string) => string | null;
  /** Una opción que está SIEMPRE a mano, fuera de la lista: «Venta al mostrador» (D-337). */
  fija?: { valor: string; etiqueta: string };
  t: (en: string, es: string) => string;
}) {
  const current = (val as string) ?? "";
  // Lo escrito vive aquí hasta confirmar; `current` es lo que la orden tiene de verdad.
  const [texto, setTexto] = useState(current);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const caja = useRef<HTMLDivElement>(null);
  // Si la orden cambia de cuenta por fuera (elegir un cliente guardado, duplicar), el campo la sigue.
  useEffect(() => { setTexto(current); }, [current]);
  useCierraAlSalir(abierto, () => { setAbierto(false); setActivo(-1); }, () => [caja.current]);

  const sugerencias = sugerenciasPara(options, texto, current);

  const confirmar = () => {
    const d = decisionAlConfirmar({ texto, sugerencias, activo });
    setAbierto(false);
    setActivo(-1);
    setTexto(d.valor);
    if (hayQueAvisar(current, d.valor)) on(d.valor);
  };
  const elegir = (v: string) => {
    setAbierto(false);
    setActivo(-1);
    setTexto(v);
    if (hayQueAvisar(current, v)) on(v);
  };

  return (
    <div className="field" ref={caja} style={{ position: "relative" }}>
      <label>{t("Account", "Cuenta")}{req && <span className="req-star"> *</span>}</label>
      <input
        role="combobox"
        data-campo="account"
        className={invalid ? "invalid" : ""}
        aria-expanded={abierto}
        aria-autocomplete="list"
        aria-controls="cuentas-sugeridas"
        // La lista la da SOLO `sugerenciasPara`, a partir de dos letras (D-337, D-391). Sin esto el navegador puede
        // pintar debajo su propio desplegable de lo escrito antes en campos parecidos, que es una lista que no filtra nadie.
        autoComplete="off"
        value={texto}
        disabled={disabled}
        placeholder={placeholder ?? t("Type to search or add…", "Escriba para buscar o agregar…")}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setActivo(-1); }}
        onBlur={() => { if (abierto) confirmar(); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setAbierto(true); setActivo((i) => siguienteIndice(i, sugerencias.length, 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActivo((i) => siguienteIndice(i, sugerencias.length, -1)); }
          else if (e.key === "Enter") { e.preventDefault(); confirmar(); }
          else if (e.key === "Escape") { setAbierto(false); setActivo(-1); }
        }}
      />
      {abierto && !disabled && sugerencias.length > 0 && (
        <ul
          id="cuentas-sugeridas"
          role="listbox"
          className="col-menu"
          style={{ left: 0, right: "auto", width: "100%", listStyle: "none", margin: 0 }}
        >
          {sugerencias.map((o, i) => (
            <li
              key={o}
              role="option"
              aria-selected={i === activo}
              className="col-opt"
              style={i === activo ? { background: "var(--card-hover)" } : undefined}
              // `mousedown` y no `click`: el clic llega después del `blur` del input, que ya habría
              // confirmado lo escrito a medias.
              onMouseDown={(e) => { e.preventDefault(); elegir(o); }}
            >
              {o}
              {marca?.(o) && <span className="muted" style={{ marginLeft: 6, fontSize: "0.85em" }}>· {marca(o)}</span>}
            </li>
          ))}
        </ul>
      )}
      {fija && !disabled && (
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 4 }} aria-pressed={esCuentaDeMostrador(current)}
          // `mousedown`, como las sugerencias: el clic llegaría después del `blur` del input.
          onMouseDown={(e) => { e.preventDefault(); elegir(fija.valor); }}>
          {esCuentaDeMostrador(current) ? "✓ " : ""}{fija.etiqueta}
        </button>
      )}
    </div>
  );
}

/** Delivery Time Windows — a fixed preset list (Early Morning / Morning /
 * Afternoon / All Day) instead of free text. Falls back to showing the raw
 * value as a "Custom" option so existing orders with a non-preset window
 * (e.g. from before this changed) still display correctly. */
function WindowSel({ val, fecha, on, disabled, invalid, req, t }: {
  val: unknown; fecha?: string | null; on: (v: string) => void; disabled?: boolean; invalid?: boolean; t: (en: string, es: string) => string;
  /** «*» siempre (formulario nuevo de Roberto, tercer paso). */
  req?: boolean;
}) {
  const current = (val as string) ?? "";
  const isCustom = current && !DELIVERY_WINDOW_PRESETS.some((p) => p.value === current);
  // La de sábado solo en sábado, y la de entre semana solo el resto de días (D-296). La que la orden
  // ya tiene sigue en la lista aunque no toque ese día, como en los desplegables de tienda (D-267).
  // Por ahora solo «todo el día» (20 nov, falta un chofer): `ventanasOfrecidas`.
  const disponibles = ventanasOfrecidas(fecha, current);
  return (
    <div className="field">
      <label>{t("Delivery Time Window", "Ventana de Entrega")}{(invalid || req) && <span className="req-star"> *</span>}</label>
      <select className={invalid ? "invalid" : ""} value={current} disabled={disabled} onChange={(e) => on(e.target.value)}>
        <option value="">{t("Select a window…", "Seleccione una ventana…")}</option>
        {disponibles.map((p) => <option key={p.key} value={p.value}>{t(p.en, p.es)}</option>)}
        {isCustom && <option value={current}>{t("Custom", "Personalizada")}: {current}</option>}
      </select>
    </div>
  );
}

function Sel({ label, val, opts, on, disabled, placeholder, invalid, labels, campo, aviso }: {
  label: string; val: unknown; opts: string[]; on: (v: string) => void; disabled?: boolean; placeholder?: string; invalid?: boolean; labels?: Record<string, string>;
  /** La clave del campo (`required.ts`), para llevar ahí a la persona, y qué hacer si falta, en rojo debajo. */
  campo?: string; aviso?: string;
}) {
  const list = useMemo(() => opts ?? [], [opts]);
  return (
    <div className="field" data-campo={campo}>
      <label>{label}{invalid && <span className="req-star"> *</span>}</label>
      <select className={invalid ? "invalid" : ""} value={(val as string) ?? ""} disabled={disabled} onChange={(e) => on(e.target.value)}>
        <option value="">{placeholder ?? "—"}</option>
        {list.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
      </select>
      {aviso && <div className="hint" role="alert" style={{ color: "var(--red)", fontWeight: 600 }}>⚠ {aviso}</div>}
    </div>
  );
}

/** Los mismos campos, para el formulario nuevo de Roberto (D-1269), que no puede importar este archivo (carga diferida). */
const CAMPOS_DE_LA_FICHA = { AccountCombo, BuscaFactura, Txt, WindowSel };

export { fmtMilitary };
