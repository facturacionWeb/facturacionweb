# Facturación: autorización puntual de crédito

Esta versión conserva el inicio de sesión existente (`users` y `sessionStorage`). No usa Firebase Authentication ni Cloud Functions y no requiere cambios al plan contratado.

## Comportamiento

- Efectivo y transferencia no consultan mora ni requieren autorización por deuda vencida.
- Una venta a crédito consulta las facturas del cliente desde el servidor, sin aceptar una consulta de deuda solamente desde caché. Bloquea si hay deuda vencida o si no puede comprobarla.
- Una factura está vencida desde el día siguiente a su vencimiento, según `America/Managua`. Se consideran facturas de crédito con saldo positivo que no estén anuladas. Una factura histórica sin `anulada` se considera activa.
- El vendedor prepara la venta y solicita aprobación con un motivo. La solicitud no genera factura ni reserva/descarga IMEIs.
- El permiso de acceso `autorizacionescredito` permite resolver solicitudes desde `autorizacionescredito.html`. Quien solicita no puede resolver su propia solicitud.
- La aprobación dura 24 horas desde la decisión y corresponde exclusivamente al cliente, vendedor, productos/IMEIs, cantidades, precios, descuentos, envío, ruta, forma de pago y plazo solicitados.
- Al enviar o recuperar una solicitud pendiente o aprobada, los datos autorizados quedan bloqueados. «Cancelar solicitud y editar» conserva el borrador, cancela explícitamente la solicitud y habilita los controles para modificarlo y enviar una nueva.
- Cada vendedor ve únicamente sus solicitudes pendientes y aprobadas, y puede recuperarlas después de cerrar la pantalla. No puede crear otra solicitud pendiente para el mismo cliente hasta que la anterior sea resuelta o cancelada.
- Antes de emitir se consulta nuevamente la mora y se verifica la autorización vigente. La factura, el consumo de aprobación y la salida de los IMEIs se confirman en una sola transacción. Si no hay inventario, no se consume la aprobación. Los reintentos con la misma referencia recuperan la factura existente.
- Si el cliente ya pagó la mora, se emite por el flujo normal y la solicitud activa se cierra sin consumir una excepción.

## Activación

1. Publicar juntos los HTML modificados y los archivos `credit-policy.js`, `credit-service.js`, `billing-credit.js`, `credit-review.js` y `autorizacionescredito.html`. Los recursos nuevos usan rutas relativas.
2. Con una cuenta que ya tenga permiso de **Administrar Usuarios**, marcar **Autorizar ventas a crédito con mora** en las cuentas responsables. No se asigna automáticamente a nadie. Se necesita al menos otra persona para resolver solicitudes de un vendedor.
3. Volver a iniciar sesión con esas cuentas para actualizar los accesos visibles en el menú. Las operaciones de solicitud, decisión y emisión también revisan los permisos actuales en `users`.
4. Revisar facturas históricas con saldo pendiente y corregir, si corresponde, las que no tengan fecha/plazo confiables. No se ejecuta una migración automática ni se sobrescriben fechas antiguas. Para estas facturas el crédito falla con el identificador que requiere revisión; el contado sigue disponible.
5. Verificar en un entorno de prueba que las reglas **ya desplegadas** permitan las operaciones descritas abajo. El repositorio no contenía las reglas reales del proyecto; esta entrega no las reemplaza, despliega ni abre permisos públicos.
6. Realizar una prueba con dos cuentas y datos de prueba antes de activar el flujo con clientes reales.

### Datos y compatibilidad

- Nueva colección: `autorizacionesFacturacion`. Guarda `estado`, `clientId`, `solicitante`, `clienteNombre`, `venta`, `motivo`, `creadaAt`, `invoiceId`, deuda consultada y, al decidir, `resueltaPor`, `observacion`, `resueltaAt`, `venceAt`. Al emitir guarda `facturaEmitidaId` y `utilizadaAt`. Al cancelar, el motivo y fecha.
- Estados persistidos: `pendiente`, `aprobada`, `rechazada`, `utilizada`, `cancelada`. **Vencida** se calcula desde `venceAt`; no necesita tareas programadas.
- Facturas nuevas de crédito: `fechaVencimiento` como fecha de calendario `YYYY-MM-DD`. Cuando se utiliza una excepción, se añade `autorizacionId`.
- Para facturas anteriores, el vencimiento se obtiene de la fecha original y `diasCredito`; si falta el plazo, se reconoce el texto histórico «Crédito a N días». Nunca se toma el plazo actual del cliente para recalcular una factura antigua ni se inventa la fecha de emisión.
- `saldo` es el saldo vigente cuando existe, porque las devoluciones de productos también lo modifican. Cuando falta se calcula `total - abonos`. El estado de cuenta usa la misma regla y muestra **Revisar vencimiento** si la fecha/plazo no son confiables.
- Todas las consultas nuevas usan igualdades de un solo campo (`clientId` o `solicitante.username`) y ordenan en la aplicación. No requieren índices compuestos nuevos, suponiendo que los índices simples habituales estén habilitados.

### Operaciones que necesitan permitir las reglas existentes

- Leer los datos necesarios de `users`, clientes, facturas, abonos e inventario según los accesos existentes.
- Crear, leer y actualizar solicitudes en `autorizacionesFacturacion`.
- Crear la factura, actualizar su solicitud y eliminar sus documentos de `Articulos_X_IMEI` dentro de la misma transacción. Si una escritura es rechazada por las reglas, toda la emisión falla sin consumir la aprobación.

La identidad se conserva según la decisión de alcance: los permisos se controlan en la aplicación, y no constituyen una identidad verificable para las reglas de Firestore. No debe reemplazarse la configuración existente por una regla global abierta. Esta versión es un control operativo y no protege frente a manipulación de `sessionStorage` o escrituras directas a la base. La consulta de mora se hace antes de la transacción; no ofrece una garantía transaccional sobre la totalidad de la cartera ante cambios concurrentes de deuda. Una solicitud ya aprobada sí se relee dentro de la transacción para impedir su doble uso por este flujo.

## Autorización de anulación de facturas

- El permiso `autorizacionesanulacion` habilita la página independiente `autorizacionesanulacion.html`. Se mantiene separada de las autorizaciones de crédito para que ambos flujos no compartan estados ni decisiones.
- Desde `facturas.html`, **Solicitar anulación** registra el motivo y mantiene activa la factura. Una factura solo puede tener una solicitud pendiente de anulación.
- Quien solicita ve sus propias solicitudes y puede cancelar una mientras siga pendiente. El solicitante no puede aprobar su propia anulación.
- Al aprobar, la factura se marca como anulada y sus IMEI regresan al inventario dentro de una sola transacción. Si la factura cambió o existe un conflicto de inventario, no se modifica la factura, la solicitud ni el inventario.
- La colección `solicitudesAnulacionFactura` conserva la factura revisada, solicitante, motivo, decisión, observación y fechas. Sus estados son `pendiente`, `aprobada`, `rechazada` y `cancelada`.
- Una cuenta con acceso a **Administrar Usuarios** debe marcar **Autorizar anulación de facturas** en las cuentas responsables. Es necesario volver a iniciar sesión para actualizar el menú.

## Autorización de descuentos por artículo

- El permiso `autorizacionesdescuentos` habilita la página independiente `autorizacionesdescuentos.html`. Este flujo no comparte colecciones ni decisiones con crédito o anulaciones.
- El descuento se expresa únicamente mediante un nuevo precio de venta. Ya no se captura un porcentaje ni se modifica el precio de un IMEI de forma individual.
- La tabla **Precios por artículo** agrupa todos los IMEI del mismo `articleId`; el precio solicitado se aplica a cada uno de ellos.
- Una venta con precio menor al precio de lista no puede facturarse sin una autorización aprobada y vigente que coincida con cliente, vendedor, productos, IMEI, precios, ruta, envío y forma de pago.
- La aprobación dura 24 horas, pertenece al vendedor solicitante y se utiliza una sola vez. El solicitante no puede aprobar su propia solicitud.
- La colección `solicitudesDescuentoFactura` conserva la venta, precios de lista y solicitados, ahorro, solicitante, autorizador, observaciones y fechas.
- Una cuenta con acceso a **Administrar Usuarios** debe marcar **Autorizar descuentos de facturas** en las cuentas responsables. El menú actualiza los permisos al volver al inicio.

## Cortes de ruta bajo demanda

- **Cuadrar Ruta** acumula las ventas de contado y los abonos en efectivo o transferencia del usuario conectado desde su último corte, sin reiniciarse al cambiar de día.
- Al **aprobar y realizar el corte** se guardan de forma transaccional el período, los totales y los movimientos incluidos. Dos intentos sobre el mismo período no pueden avanzar dos veces el último corte.
- El vendedor no ejecuta el corte directamente: envía una solicitud con motivo. Una persona distinta con el permiso `autorizacionescortesruta` debe aprobarla desde `autorizacionescortesruta.html`; la aprobación guarda el corte y avanza el período en la misma transacción.
- El solicitante puede cancelar mientras esté pendiente. La decisión exige observación, no permite autoaprobación y vuelve a validar que el período y cada movimiento continúen iguales.
- Las colecciones `cortesRuta` y `estadoCortesRuta` conservan respectivamente el historial inmutable y el último límite de cada usuario. El intervalo incluye el instante inicial y excluye el final; una operación exactamente en el límite pertenece al corte siguiente.
- El permiso `reportecortesruta` habilita `reportecortesruta.html`, donde se puede filtrar por vendedor y fecha, revisar el detalle e imprimir cada corte.
- El primer corte de un usuario comienza en `configuracion/cortesRuta.activoDesde`; nunca toma todo el historial. Para esta activación se definió el **17/11/2026 a las 12:00 a. m. de Nicaragua**. Se omiten facturas anuladas, ventas a crédito y abonos mediante nota de crédito.

## Transferencias de IMEI entre rutas

- `cargamasivaimei.html` genera una hoja virtual antes de cambiar la ruta de los IMEI. La misma página permite crear y recibir transferencias.
- El usuario selecciona únicamente la ruta destino; la ubicación anterior de cada IMEI se detecta y conserva internamente como historial. El IMEI mantiene esa ubicación hasta que el receptor lo acepta, momento en que la hoja y `Articulos_X_IMEI_X_Ruta` se actualizan en una sola transacción.
- La colección `transferenciasRuta` conserva el encabezado, detalle, progreso, usuarios, fechas y observaciones. `transferenciasRutaPendientes` impide incluir un mismo IMEI en dos transferencias activas.
- El emisor puede cancelar solamente antes de iniciar la recepción. Los usuarios de una ruta ven las transferencias destinadas a ella y las que ellos mismos crearon; una cuenta con ruta `TODOS` puede consultarlas todas.
- El permiso `cargamasivaimei` permite abrir la página y recibir transferencias. El permiso adicional `generartransferenciasimei` muestra la pestaña de generación y es validado nuevamente en Firebase antes de crear una hoja. No se modifica la lógica de facturación, artículos, reportes o autorizaciones.

## Pruebas locales sin datos reales

Con Node.js 22 o superior:

```sh
node --test tests/*.test.cjs
```

Prueba opcional del recorrido completo en navegador, con Playwright disponible en la resolución de módulos y su Chromium instalado:

```sh
node tests/browser-credit.cjs
node tests/browser-invoice-void.cjs
node tests/browser-discount.cjs
```

Puede indicarse el ejecutable de Chrome/Edge con la variable `BROWSER_PATH`. La prueba intercepta todas las solicitudes de red y usa una base simulada con transacciones y conflictos optimistas. No inicia sesión ni escribe en el Firebase real. Las pruebas simuladas no validan las reglas desplegadas del proyecto.
