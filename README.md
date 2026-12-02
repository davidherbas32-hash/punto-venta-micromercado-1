# Punto de Venta para Micromercado

Aplicación web de punto de venta (POS) para tiendas de barrio y micromercados.
Funciona **sin instalación, sin servidor y sin conexión a internet**: solo abra
`index.html` en el navegador. Todos los datos se guardan en el propio navegador
(`localStorage`).

Hecha con HTML, CSS y JavaScript puro, sin dependencias externas ni paso de compilación.

## Cómo usar

1. Descargue o clone este repositorio.
2. Abra el archivo `index.html` con un navegador moderno (Chrome, Edge, Firefox).
   - Doble clic en el archivo es suficiente (funciona con `file://`).
   - Opcional: también puede servirlo con cualquier servidor estático, por ejemplo
     `python3 -m http.server` y luego abrir `http://localhost:8000`.
3. Inicie sesión. La primera vez use el usuario **`admin`** y la contraseña **`admin123`**:
   el programa le pedirá cambiarla de inmediato (mínimo 4 caracteres).
4. El sistema empieza **vacío**: sin productos de ejemplo, sin ventas, solo con la categoría
   "General" y el usuario `admin`. Cargue sus categorías y productos desde **Productos** (o
   escaneándolos en **Ingreso de mercadería**, ver abajo).
5. Desde **Usuarios** cree una cuenta para cada cajera.

> **Importante:** abriendo `index.html` directamente, los datos quedan guardados solo en el
> navegador y equipo donde se usa. Con la versión de escritorio (`PuntoVenta.exe`) además se
> guarda todo en una base de datos SQLite que resiste cortes de luz (ver **Datos y cortes de luz**). Exporte respaldos periódicamente
> desde **Configuración**.

> **Fusión con MICROMARK PRO:** esta versión incorpora las funciones del antiguo sistema de
> escritorio MICROMARK PRO (Python + SQLite) —categorías, clientes y crédito, empleados y
> asistencia, ingresos/egresos de caja, conteo físico de inventario, cierre de turno con
> contraseña, número de factura, exportación a Excel y bloqueo por intentos fallidos— manteniendo
> la interfaz moderna y la separación entre la ventana de administración y la de caja.
> Los datos de una tienda que usaba MICROMARK se pueden pasar completos: ver
> **Pasar de MICROMARK PRO al Punto de Venta**.

## Usuarios y roles (dos ventanas)

Al abrir el programa aparece la pantalla de **inicio de sesión** (usuario y contraseña).
Según el rol del usuario se abre una de dos ventanas completamente separadas:

| | **Administrador** — "Panel de Administración" (cabecera azul/violeta) | **Cajera/Cajero** — "Caja - Ventas" (cabecera verde) |
|---|---|---|
| Vender (pantalla de cobro) | ❌ No | ✅ Sí |
| Abrir caja y cerrar turno | Ve todas las cajas; puede cerrar una caja que quedó abierta | ✅ Solo su propia caja (cierre con su contraseña) |
| Ventas | Historial completo, filtros, anular ventas (con motivo), Excel | "Mis ventas": solo sus ventas de hoy, ver y reimprimir ticket |
| Elegir cliente / vender a crédito | ❌ | ✅ (solo a clientes registrados, dentro de su límite) |
| Productos, categorías, ingreso de mercadería, conteo físico | ✅ | ❌ |
| Clientes, abonos y deudas | ✅ | ❌ |
| Empleados y asistencia | ✅ | ❌ |
| Ingresos y egresos de caja | ✅ | ❌ |
| Reportes (ganancia, por día, cajera y turno) y Excel | ✅ | ❌ |
| Configuración, respaldo, reinicio | ✅ | ❌ |
| Usuarios (y desbloqueo de cuentas) | ✅ | ❌ |
| Cambiar su propia contraseña | ✅ | ❌ (se la cambia el administrador desde **Usuarios**) |

- **Cuenta inicial:** usuario `admin`, contraseña `admin123`. Al ingresar por primera vez
  **se obliga a cambiar la contraseña**. Cámbiela por una que solo usted conozca.
- **Usuarios** (solo administrador): crear (nombre completo, usuario, contraseña y rol), editar,
  cambiar contraseña, activar/desactivar y eliminar. El nombre de usuario no distingue
  mayúsculas de minúsculas. No se puede eliminar ni desactivar el propio usuario, ni dejar
  el sistema sin un administrador activo.
- **Las cajeras no cambian su contraseña**: no tienen el botón "Cambiar contraseña" y el sistema lo
  rechaza aunque se intente. Si una cajera olvida su contraseña, el administrador le pone una
  nueva desde **Usuarios** (no se le pide cambiarla al ingresar).
- Cada cajera debe **abrir su caja** antes de vender; cada una tiene su propio turno y arqueo.
- Cada venta guarda **quién la atendió** ("Atendido por" en el ticket y en el historial), y
  cada caja guarda quién la abrió y quién la cerró.
- La sesión dura mientras la ventana esté abierta: al cerrar la ventana o pulsar
  **Cerrar sesión** hay que volver a ingresar.
- Las contraseñas se guardan cifradas con SHA-256 y una "sal" aleatoria por usuario
  (nunca en texto plano).
- **Bloqueo por intentos fallidos:** tras **5 contraseñas incorrectas seguidas** la cuenta se
  bloquea **5 minutos**. La pantalla de inicio muestra cuántos intentos quedan y, si está
  bloqueada, cuánto falta. El administrador puede desbloquearla antes desde **Usuarios**.
- **Último acceso:** cada usuario guarda su último ingreso y su última actividad, visibles en **Usuarios**.
- Todos los permisos se verifican en `js/store.js` (no solo ocultando botones): una cajera no puede
  crear clientes, categorías, empleados, movimientos, ajustes de inventario, etc., aunque lo intente
  desde la consola del navegador.
- Si ya usaba una versión anterior sin usuarios, al actualizar se crea automáticamente la
  cuenta `admin` / `admin123` y **se conservan todos los productos, ventas y cajas**.

> **Importante sobre la seguridad:** el inicio de sesión evita que una cajera entre por
> descuido o curiosidad a la administración, pero **no es una protección fuerte**. Todos los
> datos se guardan en el navegador de esta computadora; una persona con conocimientos técnicos
> y acceso a la PC podría leerlos o modificarlos. Proteja también la cuenta de Windows y
> exporte respaldos con frecuencia.

## Funcionalidades

### 🧾 Venta (pantalla de cobro, solo cajeras)
- **Número de factura correlativo** (000001, 000002…) visible antes de cobrar y en cada ticket.
- **Cliente:** por defecto **"Consumidor Final"**; opcionalmente se elige un cliente registrado
  (su nombre y CI/NIT salen en el ticket).
- Teclas al estilo MICROMARK: **F1 = COBRAR** (F9 sigue funcionando), **Supr = QUITAR ITEM**
  elegido, **Esc = LIMPIAR TODO** (pide confirmación si hay productos), **↑ / ↓** para elegir
  el ítem del carrito, **Enter** en el buscador agrega el producto y **F2** enfoca el buscador.
  Los botones muestran su tecla: "COBRAR (F1)", "QUITAR ITEM (Supr)", "LIMPIAR TODO (Esc)".
- Búsqueda de productos por **nombre, categoría o código de barras**.
- Compatible con **lectores de código de barras y QR** (USB o Bluetooth en modo teclado): al
  escanear el producto se agrega directamente al carrito. Ver **Lector de códigos (QR / barras)**.
- Si escribe un nombre y presiona *Enter*, se agrega el primer resultado
  (use las flechas ↑ ↓ para elegir otro).
- Filtro rápido por categoría (botones) y grilla de productos con indicador de stock bajo/agotado. Un clic en
  el producto lo agrega. El botón **"Sin código / a granel"** muestra los productos sin código de barras
  (pan, huevos sueltos…) y los que se venden a granel.
- **Artículo manual** (botón **"ARTÍCULO MANUAL (F4)"**): para vender algo que no está en el catálogo,
  escribiendo descripción, precio y cantidad. No descuenta stock; queda en la venta marcado como manual
  (en el ticket sale "(manual)") y en los reportes su ganancia cuenta como 0 (no tiene costo). El
  administrador lo permite o no en **Configuración → Caja** ("Permitir artículos manuales en caja",
  activado por defecto; también se verifica en `js/store.js`).
- **Productos a granel** (por kg, litro o metro): al agregarlos se pregunta **"¿Cuántos kg?"**, por
  cantidad (0.5, 1.25… o con los botones rápidos ¼ ½ 1 2 5 kg) o **por monto** ("Bs 5 de arroz": se
  calcula 5 ÷ precio = 0.625 kg y la línea vale exactamente Bs 5.00). El carrito muestra
  "1.125 kg × Bs 8.00/kg"; el ticket, los reportes y los Excel muestran la unidad. El stock se descuenta
  con 3 decimales sin errores de redondeo y la alerta de stock bajo funciona en kg.
- Carrito con botones **+ / −**, cantidad editable y botón para quitar.
- Subtotal, **descuento opcional** (monto fijo o porcentaje) y total.
- Método de pago: **efectivo, QR, tarjeta o crédito**. El **crédito** solo se permite a un cliente
  registrado y activo, y sin superar su **límite de crédito**; la venta aumenta su deuda
  (crédito usado). Si se anula, la deuda se descuenta.
- En efectivo: monto recibido (con botones rápidos de billetes) y **cálculo de cambio**.
  Si el campo queda vacío se asume pago exacto.
- Al confirmar: se descuenta el stock, se guarda la venta y se muestra el **ticket**
  listo para imprimir en papel térmico de **80 mm**.
- No permite vender más unidades que el stock disponible.

### 📦 Productos / Inventario
- Alta, edición y eliminación de productos: código de barras, nombre, **categoría (elegida de la
  lista)**, **ubicación** (estante/pasillo), precio de compra, precio de venta, stock y stock mínimo.
- **Código de barras opcional:** si se deja vacío se asigna un **código interno** correlativo (`G0001`,
  `G0002`…) para poder buscarlo; esos productos salen en el botón "Sin código / a granel" de la caja.
- **Unidad de venta:** unidad (por defecto), kilogramo, litro o metro, y la opción **"Se vende a granel /
  fraccionado"** (con decimales; el precio es por kg, litro o metro). El stock se muestra con la unidad
  ("37.500 kg").
- **Presentación de compra** (opcional): por ejemplo "Bolsa" de 50 kg, para cargar el ingreso por bolsas
  (ver **Ingreso de mercadería**).
- **Con lector o teléfono en esta pantalla:** al escanear un código que existe se abre su edición; si no
  existe, el formulario de producto nuevo con el código ya escrito (y nombre / precio si el QR los trae).
- Muestra la ganancia por unidad al cargar precios.
- Productos con **stock bajo resaltados** (stock ≤ stock mínimo).
- Búsqueda, filtro por categoría y filtro "solo stock bajo".
- **Ingreso de mercadería**: suma stock y opcionalmente actualiza el precio de compra.
- Valor total del inventario a precio de compra. Exportación de la lista a **Excel** (con la columna
  "Códigos alternos").
- **Códigos alternos:** un producto puede tener, además de su código principal, códigos anteriores (por ejemplo el
  código manual de MICROMARK después de ponerle su código de barras). Se ven en la lista ("alt.: A12") y en el
  formulario del producto, donde se pueden quitar con ✕. Ver **Poner códigos de barras a productos con código manual**.

### 🏷️ Categorías
- Lista de categorías con **nombre, descripción y estado (activa/inactiva)**.
- Al renombrar una categoría se actualizan sus productos. No se puede eliminar una categoría con
  productos (se puede desactivar: deja de ofrecerse para productos nuevos).
- Las categorías escritas a mano en versiones anteriores se pasan automáticamente a la lista.

### 🚚 Ingreso de mercadería
Arriba está el **nuevo ingreso** (una lista de productos que se van juntando antes de guardarlos):
- Campo **"Escanee o escriba código / nombre"**: con el lector (o el teléfono) cada código escaneado agrega
  el producto a la lista con **cantidad 1** y el **último precio de compra** como costo, y deja el cursor en
  la cantidad. Escanear otra vez el mismo producto **suma 1** (o lo indicado con el multiplicador `3*`).
  *Enter* en la cantidad vuelve al campo de escaneo para el siguiente producto.
- **Sin lector:** escriba parte del nombre (o el código); aparece una lista de coincidencias que se elige con
  **↑ ↓ y Enter** o con un clic.
- **Código que no existe:** aparece *"El código XXX no existe. ¿Crear producto?"*. Al aceptar se abre el
  formulario de producto con el código (y con nombre y precio si el QR los trae en JSON o URL, por ejemplo
  `{"codigo":"777…","nombre":"Galleta","precio":3.5}`). Al guardarlo, el producto se agrega solo al ingreso.
- En la lista se pueden cambiar la **cantidad** y el **costo unitario** de cada producto o quitarlo.
- **Por presentación** (bolsa, caja…): con "📦 Por presentación" se escribe, por ejemplo, *1 Bolsa de 50 kg a
  Bs 400*: se suman 50 kg y se calcula y muestra el costo por kg (Bs 8.00). Con "Recordar", la próxima vez
  el producto entra ya como "1 Bolsa de 50 kg". La carga por unidad sigue funcionando igual.
- **Nota / proveedor** para todo el ingreso y botón **REGISTRAR INGRESO**: guarda todos los productos de una
  vez (cada uno queda como un ingreso propio en el historial, con la misma nota) y lo escribe en el disco
  de inmediato.

Historial:
- Queda registrado **todo lo que entra o se actualiza**, con **fecha y hora**, usuario y nota. Cada registro
  tiene un **tipo** (con su color):
  - **Ingreso**: ingreso de mercadería (lote, "+ Registrar ingreso" o "+ Stock" en Productos).
  - **Alta**: producto creado en Productos con stock inicial (cantidad = stock inicial, costo = precio de compra).
  - **Ajuste de stock**: el stock se cambió al editar un producto (anterior → nuevo, diferencia con signo, p. ej.
    +5 o −3) o por un **conteo físico** finalizado (nota "Conteo físico #N").
  - **Cambio de precio**: precio de compra y/o de venta cambiado en Productos (anterior → nuevo).
- Columnas: fecha y hora, tipo, producto, cantidad (a granel con 3 decimales y unidad), stock anterior → nuevo,
  costo / cambios de precio, monto, usuario y nota.
- Al entrar se muestra **todo el historial** (Desde vacío = desde el primer registro, Hasta = hoy), el más
  reciente arriba. Se puede elegir otro período (Desde / Hasta), filtrar por **tipo** y buscar por texto.
  La lista se actualiza sola al registrar un ingreso o al volver de Productos; **ACTUALIZAR INGRESOS** vuelve a
  cargarla.
- Totales: cantidad de registros, **monto total al costo** (solo ingresos y altas), valor de los ajustes de stock
  (aparte, no suma al monto) y cambios de precio. Exportación a Excel con todas las columnas (tipo, stock
  anterior/nuevo, precios anteriores/nuevos, unidad y presentación).
- Los ingresos registrados con versiones anteriores se conservan (se muestran como "Ingreso"), y los ajustes de
  conteos ya finalizados se agregan al historial una sola vez.
- También se puede registrar un ingreso suelto con "+ Registrar ingreso" o con "+ Stock" en Productos.

### 🔍 Conteo físico (auditoría de inventario)
- **Iniciar un conteo** para un **período (Desde / Hasta)**, por defecto el mes actual (las fechas se pueden
  escribir; "Hasta" no puede ser posterior a hoy). Para cada producto se escribe la **cantidad física
  contada** (Enter pasa al siguiente).
- En el conteo en curso, las fechas **del … al …** de la cabecera se pueden cambiar escribiéndolas: se guarda el
  nuevo período y se recalculan al momento el stock inicial, ingresos, vendido y esperado, conservando las
  cantidades físicas ya escritas.
- Para cada producto: **stock inicial** (al empezar el período) **+ ingresos** del período
  **− vendido** en el período (sin ventas anuladas) **= stock esperado**, luego **físico**,
  **diferencia en unidades** y **valor al costo**, con totales de faltante, sobrante y diferencia
  neta. Filtros "sin contar" y "con diferencia".
  - El stock inicial se reconstruye con los movimientos registrados: ingresos y altas de productos (en
    "+ Ingresos"), ventas, y ajustes de stock hechos en Productos o por otros conteos (en "± Ajustes", que
    aparece si hubo alguno en el período). Cada ajuste cuenta una sola vez. Si no se puede reconstruir
    (p. ej. un stock editado a mano antes de esta versión), se muestra "≈" y se usa el stock que había al
    iniciar el conteo.
- **Finalizar** (con confirmación) corrige el stock de los productos contados por la diferencia
  (si el período termina hoy, queda igual a lo contado). También se puede cancelar. Queda el
  **historial de conteos** con su período y el cálculo de cada producto.
- Exportación del **cruce a Excel** (en curso o del historial), con Desde/Hasta, stock inicial,
  ingresos, vendido y stock esperado.

### 📋 Ventas (historial)
- Lista de ventas con número, fecha, productos, método de pago y total.
- Filtro por **rango de fechas** y por método de pago.
- Columna y filtro **"Atendido por"** (por cajera).
- Columna **Cliente** y búsqueda por número de factura o cliente.
- Ver el detalle de cada venta, **reimprimir el ticket** y **anular** la venta
  (devuelve el stock; solo el administrador). **El motivo es obligatorio**; se guarda quién la
  anuló y cuándo, y se muestra en el historial. No se pueden anular ventas de un turno ya cerrado.
- Exportación del historial a **Excel** (hoja de ventas y hoja con el detalle de productos).
- Las cajeras tienen **"Mis ventas"**: sus ventas del día, con opción de ver y reimprimir el ticket.

### 💵 Caja
- Cada cajera tiene **su propia caja**. El administrador ve las cajas abiertas de todas y el historial completo.
- **Apertura** con monto inicial (obligatoria para poder vender).
- Resumen en vivo del turno: ventas por método de pago y efectivo esperado.
- **Cerrar turno (arqueo)**: la cajera escribe el efectivo contado y **vuelve a escribir su
  contraseña**. Si no hubo ventas pregunta *"No hay ventas. ¿Cerrar turno igualmente?"*.
- **Resumen del turno**: número de ventas, totales por método de pago (efectivo, QR, tarjeta,
  crédito), efectivo esperado vs contado, diferencia y **productos vendidos con sus cantidades**.
  Se puede **imprimir** (80 mm) y **exportar a Excel**.
- Historial de cierres anteriores.
- Si una cajera olvidó cerrar su caja, el administrador puede cerrarla desde **Cajas**.

### 🤝 Clientes y crédito
- Alta y edición: **nombre, apellido, cédula/NIT (única), teléfono, límite de crédito,
  categoría (regular / frecuente / mayorista)** y estado (activo/inactivo).
- **Abonos**: registrar pagos que reducen el crédito usado (no pueden superar la deuda).
- Filtro **"Solo con deuda"**, deuda total por cobrar, últimos abonos y **estado de cuenta** por
  cliente (compras a crédito y abonos). Exportación a Excel (clientes, deudas y abonos).
- No se puede eliminar un cliente con deuda (se puede desactivar).

### 🪪 Empleados y asistencia
- Alta y edición: **nombre, apellido, cédula, puesto, salario base, fecha de ingreso** y estado.
- **Asistencia del día**: presente, falta, permiso o tardanza (**una sola marca por empleado y
  día**; volver a marcar la reemplaza). Botón para marcar como presentes a los pendientes.
- **Resumen mensual** por empleado y exportación a Excel.

### 💱 Ingresos y egresos de caja
- Otros movimientos de dinero: **concepto, monto, fecha, método, usuario y notas**
  (p. ej. pago de luz, compra de bolsas, aporte de cambio).
- Un movimiento en efectivo puede asignarse a una **caja abierta**: se suma o resta de su
  efectivo esperado.
- Muestra los movimientos del **período elegido (Desde / Hasta)**: al entrar se carga el **mes
  actual** y el botón **ACTUALIZAR INGRESOS** vuelve a cargar la lista. Totales del período: otros
  ingresos, egresos y saldo.
- Se incluyen en los reportes. Exportación a Excel.

### 📊 Reportes
- Los **artículos manuales** no tienen costo: su ganancia se cuenta como 0 y el reporte lo indica con la nota
  "artículos manuales sin costo" (en Excel: fila "Artículos manuales (sin costo, ganancia 0)" y tipo
  "Artículo manual" en Productos vendidos).
- Total vendido, número de ventas, **ganancia estimada**, ticket promedio, otros ingresos,
  egresos y **resultado neto** (ganancia + otros ingresos − egresos).
- Filtros por **día o rango de fechas**, por **cajera** y por **turno** (caja).
- Ventas por método de pago (incluye crédito y abonos cobrados), **por cajera**, **por día** y
  **por turno**.
- **Productos más vendidos** (top 10) y lista de productos con stock bajo.
- **Exportar a Excel** con varias hojas (resumen, por día, por cajera, por turno, productos
  vendidos, ventas, ingresos y egresos).

### 📗 Exportación a Excel
Los archivos `.xlsx` se generan en el propio navegador, **sin librerías externas**
(`js/xlsx.js` arma el ZIP y los XML de Office Open XML). La primera fila de cada hoja va en
negrita y los números se guardan como números (los montos con formato `0.00`), así que se
pueden sumar y ordenar en Excel, LibreOffice o Google Sheets.

### ⚙️ Configuración
- Nombre del negocio, dirección, NIT, teléfono, mensaje del ticket y
  **símbolo de moneda** (por defecto `Bs.`).
- **Caja:** "Permitir artículos manuales en caja" (activado por defecto).
- **Lector de códigos (QR / barras)** y **teléfono como lector** (ver las secciones de abajo).
- **Exportar** todos los datos (incluidos los usuarios) a un archivo JSON (respaldo).
- **Importar** un respaldo JSON (reemplaza los datos actuales; si el respaldo es de una
  versión sin usuarios, se conservan las cuentas actuales).
- **Empezar de cero (borrar datos):** ver **Empezar de cero** más abajo.

## Empezar de cero

- Una instalación nueva empieza **vacía**: solo el usuario `admin` / `admin123` (se pide cambiar la
  contraseña), la categoría "General" y ningún producto ni venta.
- Para borrar todo y volver a empezar sin desinstalar: **Configuración → Zona de peligro → "Empezar de cero
  (borrar datos)"**. Borra productos, categorías, ventas, cajas (turnos), ingresos de mercadería, ingresos y
  egresos, clientes y deudas, empleados y asistencia, y conteos físicos. **Se conservan los usuarios y la
  configuración** (datos del negocio, lector…). Pide escribir `BORRAR` y la **contraseña del
  administrador**, y se guarda en la base de datos al instante. No se cargan productos de ejemplo.
- Para una instalación **totalmente nueva** (también sin usuarios ni configuración): cierre el programa y
  borre la carpeta `%LOCALAPPDATA%\PuntoVentaMicromercado` (escriba esa ruta en la barra del Explorador de
  Windows). Al abrir `PuntoVenta.exe` de nuevo, todo empieza desde cero. Exporte antes un respaldo si
  quiere conservar algo.

## Pasar de MICROMARK PRO al Punto de Venta

Para una tienda que hoy trabaja con **MICROMARK PRO** (por ejemplo "Distribuidora San Miguel Arcángel"):
el Punto de Venta encuentra la base de datos de MICROMARK en la computadora y **pasa todo**: productos y
categorías, stock actual, todas las ventas (también las anuladas), usuarios **con sus mismas contraseñas**,
clientes y sus deudas, empleados y asistencia, ingresos de mercadería, otros ingresos de caja y auditorías
de inventario. Funciona solo con el programa de escritorio (`PuntoVenta.exe`).

### Pasos en la computadora de la tienda

1. **Cierre MICROMARK PRO** (así su base queda con lo último guardado).
2. Copie `PuntoVenta.exe` a la computadora y ábralo (doble clic).
3. La primera vez, antes del inicio de sesión, el programa busca la base de MICROMARK
   (`micromarkt.db` u otro archivo `.db` con las tablas de MICROMARK) en `%APPDATA%` y
   `%LOCALAPPDATA%` (carpetas `DistribuidoraSanMiguelArcangel`, `MicromarkProV2`…), en la ruta que
   MICROMARK recuerda (`micromark_database_path.txt`), junto al programa, en el Escritorio, Documentos y
   Descargas.
   - Si la encuentra aparece **"Se encontró la base de datos de MICROMARK en esta computadora"** con la
     ruta, la fecha de la última modificación y cuántos productos, ventas, usuarios y clientes tiene.
     Si hay varias, elija cuál (primero aparece la que tiene más ventas).
   - Si no la encuentra aparece **"No se encontró la base de MICROMARK automáticamente"**. Con
     **"Elegir archivo a mano"** puede elegir el archivo aunque tenga otro nombre o esté en otra carpeta
     o en un pendrive.
4. Toque **"Importar todo"**. Se muestra una **vista previa**: cuántos registros hay de cada cosa y cómo
   se importan, el total de las ventas válidas, el período de las ventas, cómo se interpretan las horas,
   cómo quedan los roles y los métodos de pago, y avisos (por ejemplo, ventas de un producto que ya se
   borró). Revise y toque **IMPORTAR**.
5. Al terminar se ve el **informe** (cantidades de MICROMARK e importadas, y la comprobación de que el
   total de ventas, la cantidad de productos y las unidades en stock cuadran), con **"Descargar informe"**.
6. **Entre con su usuario y contraseña de MICROMARK** (los mismos de siempre). Cada usuario debe entrar
   una vez en la computadora: en ese momento su contraseña pasa al formato de este programa y desde ahí
   funciona aunque ya no esté el archivo de MICROMARK (también en el teléfono).
7. **Deje de usar MICROMARK.** Las ventas que se hagan en MICROMARK después de importar **no** se
   incluyen. Si se vendió algo en MICROMARK, vuelva a importar (Configuración → **Importar desde MICROMARK
   PRO**) **antes** de empezar a vender en el Punto de Venta.

Si no quiere importar, toque **"Empezar sin importar"**: aparece el inicio de sesión normal
(`admin` / `admin123`). La importación sigue disponible en **Configuración → Importar desde MICROMARK PRO**
(solo administrador). Si el programa ya tiene ventas o productos, allí la importación **reemplaza** todos
los datos: pide escribir `BORRAR` y la contraseña del administrador y **antes descarga un respaldo
automático** (JSON). Volver a importar no duplica nada.

### La base original nunca se modifica

El programa **copia** la base de MICROMARK (con sus archivos `-wal`/`-shm`) y lee la copia. Las copias
quedan en `%LOCALAPPDATA%\PuntoVentaMicromercado\importacion`. Si algo falla, no se cambia nada: la
importación se arma y se verifica completa antes de reemplazar los datos (todo o nada).

### Cómo se pasan los datos

| MICROMARK | En el Punto de Venta |
|---|---|
| Usuarios | Mismo usuario, nombre y contraseña. Roles: `admin` → Administrador, `supervisor` → Administrador, `cajero` → Cajera/Cajero. Los inactivos siguen sin poder entrar. No se pide cambiar la contraseña. Si MICROMARK tiene un administrador activo se quita la cuenta inicial `admin`/`admin123`. |
| Categorías | Con su estado (activa/inactiva). |
| Productos | Código, nombre, categoría, precios de compra y venta, **stock actual**, stock mínimo y ubicación. Los dados de baja en MICROMARK quedan **inactivos**: no aparecen en la caja ni en las búsquedas; en Productos se ven con "Mostrar inactivos" (y se pueden reactivar). Sin código → código interno. MICROMARK no tiene unidades: todo queda "por unidad", salvo los que dicen claramente "granel" o "(kg)" en el nombre, que quedan a granel por kg. |
| Ventas y su detalle | Con su número de factura original (p. ej. `F-000123`), fecha, cajero, cliente, descuento, método de pago, recibido/cambio y anulación (motivo, fecha y quién). Las líneas de productos que ya no existen se conservan con su nombre. **No cambian el stock** (el stock de MICROMARK ya las descuenta). No pertenecen a ningún turno de caja. Las facturas nuevas siguen después del número más alto. |
| Métodos de pago | Efectivo → Efectivo; QR → QR; Tarjeta Crédito/Débito → Tarjeta; Transferencia → QR; Crédito → Crédito. Se guarda el nombre original y se ve en el detalle y el ticket (p. ej. "QR (Transferencia)"). |
| Clientes | Nombre, apellido, cédula, límite y **crédito usado (deuda)**, categoría y estado. |
| Empleados y asistencia | Tal cual. |
| Ingresos con producto | Historial de ingresos de mercadería (cantidad, costo = monto / cantidad, monto, nota, usuario, fecha), sin cambiar el stock. |
| Ingresos sin producto | Otros ingresos de caja (concepto, monto, método, usuario, notas). |
| Auditorías de inventario | Historial de conteos físicos (marcados "MICROMARK"), con período, stock inicial, ingresos, vendido, esperado y físico. No ajustan stock; las que estaban abiertas se importan como finalizadas de solo lectura. |
| Todo lo demás | El **contenido completo de todas las tablas** de MICROMARK queda guardado dentro de los datos (y en cada respaldo), aunque algún campo no tenga lugar en este programa. |

- **Horas:** MICROMARK guarda fechas sin zona horaria. El programa lo verifica en la propia base
  (compara la fecha de cada venta con su fecha de registro, que SQLite guarda en UTC): si difieren en
  horas exactas (p. ej. 4 h en Bolivia) las fechas son hora local; si no, se toman como UTC. Las que
  traen la zona escrita (`+00:00`) se toman tal cual. La vista previa muestra lo detectado.
- Si el nombre del negocio todavía es el de fábrica y la base está en la carpeta
  `DistribuidoraSanMiguelArcangel`, el negocio pasa a llamarse "Distribuidora San Miguel Arcángel".
- Bases grandes (decenas de miles de ventas) se importan en segundos. Si los datos no caben en el
  almacenamiento del navegador (unos 5 MB), quedan solo en la base de datos del programa
  (`puntoventa.db`) y se leen de allí al abrir.

## Poner códigos de barras a productos con código manual

Muchas tiendas que usaban **MICROMARK PRO** tienen productos con códigos **escritos a mano** ("A12", "ARROZ1",
"001"…) en lugar del código de barras del envase. Al importarlos se conservan tal cual; después se les pone el código
de barras real escaneándolos, en **Productos → "▥ Asignar códigos de barras"** (también en el menú lateral, debajo de
Productos, como **Asignar códigos**). Solo el administrador puede hacerlo (también se verifica en `js/store.js`).

**Escaneando primero (lo más rápido, producto por producto en el estante):**
1. Con el cursor en **"Escanee el código de barras del producto"**, escanee el envase con el lector USB (o con el
   teléfono, ver abajo). También se puede escribir el código y pulsar *Enter*.
2. Si el código ya es de un producto aparece en verde **"Ya asignado a …"** y se resalta en la lista.
3. Si es nuevo aparece **"¿De qué producto es este código?"** con el cursor en un buscador: escriba parte del nombre,
   elija con **↑ ↓** y **Enter** (o con un clic). Primero salen los productos que todavía no tienen código de barras.
   *Esc* cancela.
4. Suena el pitido de confirmación, se ve **"✓ Código … asignado a …"** y el cursor vuelve al campo de escaneo para el
   siguiente producto.

**Eligiendo el producto primero:** la lista **"Productos sin código de barras"** (ordenada por nombre, con buscador y
el contador **"Faltan N de M productos"**) tiene un botón **Asignar** en cada fila: el siguiente escaneo es el código de
ese producto. Se consideran sin código de barras los de código interno (G0001…) y los de código que no tiene solo
dígitos con 8, 12, 13 o 14 cifras (EAN-8, UPC-A, EAN-13, GTIN-14). Con **"Mostrar todos los productos"** se ven todos.

- **El código anterior no se pierde:** queda como **código alterno**. Escanear o escribir el código viejo ("A12") en la
  caja, en Ingreso de mercadería, en el teléfono, en Productos o en el conteo físico sigue encontrando el producto. En el
  ticket y en las listas se muestra el código principal (el nuevo).
- Un código no puede ser de dos productos (ni como principal ni como alterno): si ya lo usa otro producto se avisa
  **"El código … ya está asignado a …"** y no se cambia nada.
- **"↶ Deshacer último"** revierte la última asignación (por si se escaneó el producto equivocado): el producto vuelve a
  su código anterior y se descarta el código asignado.
- Cada asignación (y cada deshacer) queda en el **historial de Ingreso de mercadería** como cambio de datos, con la
  nota "Código de barras: A12 → 7790001234567 (el anterior queda como código alterno)", usuario y fecha.
- **Con el teléfono:** si el administrador tiene esta pantalla abierta en la computadora, lo que escanea su teléfono
  va aquí. El teléfono muestra "Código asignado a …" o "Código nuevo: elija el producto en la computadora" (y
  elige el producto en la computadora con el buscador).
- Los códigos alternos se pueden quitar desde el formulario del producto (✕ junto a cada uno) y salen en el Excel de
  productos (columna "Códigos alternos").

## Lector de códigos (QR / barras)

En **Configuración → Lector de códigos (QR / barras)** el administrador activa
**"Trabajar con lector QR / código de barras"** (viene desactivado). La opción se aplica en la
pantalla de venta de las cajeras, que ven **"Lector: activo"** en la cabecera, y en las pantallas
**Ingreso de mercadería** y **Productos** del administrador:
- **Ingreso de mercadería:** cada código escaneado entra a la lista del nuevo ingreso (o suma 1 si ya está);
  si no existe, se ofrece crear el producto (ver **Ingreso de mercadería**). El campo de escaneo conserva el
  foco igual que en la caja, y `3*` + escaneo suma 3.
- **Productos:** el código escaneado abre el producto, o el formulario nuevo con ese código.
- **Asignar códigos de barras:** el código escaneado se asigna al producto (ver **Poner códigos de barras a productos
  con código manual**).
- Con una ventana abierta (por ejemplo el formulario de producto) el lector escribe en el campo que tiene el
  cursor, como un teclado.

**Requisito:** un lector **USB o Bluetooth configurado en modo teclado (HID)**, que "escribe"
el código y termina con *Enter* (o *Tab*). La cámara de la computadora **no** se usa para leer
códigos (Chrome y Edge para Windows no traen el lector de códigos por cámara).

Con el lector activado, en la pantalla de venta:
- **El buscador mantiene el foco**: después de agregar, cobrar o hacer clic en un área vacía,
  el cursor vuelve al buscador. No se le quita el foco a una ventana abierta (modal) ni a un
  campo en el que se está escribiendo (descuento, recibido, cantidad, cliente).
- **El escaneo se detecta aunque el cursor esté en otro campo**: los caracteres que llegan muy
  seguidos (menos de ~40 ms entre uno y otro, configurable), con un largo mínimo (3 por defecto)
  y terminados en *Enter* o *Tab*, se toman como un código y se agrega el producto. Lo que el
  lector escribió en ese otro campo se borra. La escritura a mano, más lenta, no se confunde
  con un escaneo.
- **Código no encontrado:** se muestra un aviso visible *"Código no encontrado: XXX"* con un
  tono de error. Si los artículos manuales están permitidos, el aviso trae el botón **"Agregar como
  artículo manual"** (con la descripción ya escrita con el código); si no, la cajera avisa al administrador
  para cargar el producto.
- Si se escanea con el ticket de la venta anterior en pantalla, el ticket se cierra y empieza la
  siguiente venta.

Opciones:
- **Agregar automáticamente al escanear** (activada): si se desactiva, el código queda en el
  buscador y se agrega con *Enter*.
- **Sonido al escanear** (activada): pitido corto al agregar; dos tonos graves si no se encontró.
- **El lector termina el código con:** *Enter* o *Tab* (según cómo esté configurado el lector).
- **Cantidad con multiplicador** (activada): escriba `3*` y luego escanee para agregar 3 unidades
  (también acepta decimales, `1.5*`).
- **Largo mínimo del código** y **máximo de milisegundos entre caracteres** (para lectores lentos).
- **Códigos QR con más información:** si el QR contiene una dirección web, se usa su parámetro
  `codigo`, `code` o `id` (por ejemplo `https://tienda.bo/p?codigo=7771234000011`); si contiene
  JSON, su campo `codigo`, `code` o `id` (por ejemplo `{"codigo":"7771234000011"}`). Si no, se usa
  el texto leído tal cual.
- **Probar lector:** escanee en el recuadro y verá el texto recibido, el código extraído, la
  velocidad (ms por carácter), si se detectó como lector y si coincide con un producto.

En el formulario de producto el campo **Código de barras** también acepta el lector: el *Enter*
final pasa al campo Nombre sin guardar el formulario, y de un QR se toma el código.

> Si el lector escribe caracteres equivocados (por ejemplo en direcciones web o JSON de un QR),
> configure el lector y Windows con la misma distribución de teclado (Español o EE. UU.).

## Usar el teléfono como lector

Con el programa de escritorio (`PuntoVenta.exe`) la cámara de un celular puede leer los códigos y
enviarlos a la caja por la red WiFi. (Abriendo `index.html` directamente no está disponible.)

1. El administrador activa **Configuración → Lector de códigos → "Usar teléfono como lector"**.
2. En la cabecera aparece el botón **"📱 Conectar teléfono"** (en la caja y en la ventana del
   administrador). Al pulsarlo se muestra un **código QR**. Toda ventana con la sesión iniciada recibe
   sola lo de su teléfono: no hay que pulsar nada para "activar".
3. La primera vez, Windows puede preguntar si permite el acceso a la red de `PuntoVenta.exe`
   (**Firewall de Windows**): marque **Redes privadas** y pulse **"Permitir acceso"**. Si lo
   rechazó por error, permítalo en *Panel de control → Firewall de Windows Defender → Permitir una
   aplicación*. La red WiFi de la tienda debe estar configurada como **privada**.
4. Conecte el teléfono a la **misma red WiFi** que la computadora, abra la app **Lector Punto de Venta**
   (ver abajo) o la **cámara** del teléfono, apunte al código QR y toque el enlace.
5. En el navegador aparecerá una advertencia (*"La conexión no es privada"*): toque **Avanzado →
   Continuar** (o *"Acceder al sitio"*). Es normal: la conexión es cifrada con un certificado propio
   de esta computadora, que no está firmado por una empresa externa. (En la app no aparece.)
6. **Inicie sesión en el teléfono** con su **usuario y contraseña** del Punto de Venta (los mismos de la
   computadora) y **permita el uso de la cámara**.

**El código QR es siempre el mismo** (también después de apagar la computadora): el teléfono lo recuerda.
Solo cambia con **"Generar nuevo código"**, que además cierra la sesión de todos los teléfonos.

### Inicio de sesión en el teléfono

- El teléfono recuerda el **último usuario** (nunca la contraseña) y la **sesión**: al volver a abrirlo no
  pide la contraseña hasta que la sesión vence (14 horas sin usarlo) o se reinicia el programa en la
  computadora. Entonces muestra *"Su sesión terminó, vuelva a entrar"*.
- **"Cerrar sesión"** (arriba a la derecha) sale en ese teléfono.
- Mensajes: *"Usuario o contraseña incorrectos (quedan N intentos)"*; tras 5 errores, *"Bloqueado por
  demasiados intentos. Espere 5 min."*; *"Usuario desactivado"*; *"Debe entrar primero en la computadora
  para cambiar su contraseña"* (el administrador nuevo debe cambiar la contraseña inicial en la computadora).
- **Cada teléfono manda solo a la ventana de su usuario.** Lo que escanea el administrador nunca llega a
  la caja, y lo de la cajera nunca llega al administrador. En la cabecera de cada ventana se ve qué
  teléfono está conectado (**"📱 Moto G conectado"**).

### Cajera/Cajero: "Cobrar"

- Cada código leído vibra, suena y se agrega al **carrito de su caja** (si la ventana estaba en otra
  pantalla, pasa sola a **Venta**). Los productos a granel piden los kg en la computadora.
- El teléfono muestra el **carrito** (productos, cantidades, total), **"Caja: abierta / cerrada"** y
  **"Computadora: conectada / sin conexión"**.
- **COBRAR** hace lo mismo que **F1** en la computadora: registra la venta con el método de pago y el monto
  recibido que estén elegidos en la pantalla de venta (efectivo exacto si no se escribió el monto) y muestra
  el ticket en la computadora para imprimirlo. El teléfono muestra *"Venta registrada ✓"* con el total.
  Si la caja está cerrada o falta algo (por ejemplo, el cliente para el crédito), el teléfono lo avisa.
- **Quitar último** quita el último producto agregado; **Vaciar** (pide confirmación) vacía el carrito.

### Administrador: "Ingresar productos"

- Los códigos van a **Ingreso de mercadería** (si la ventana estaba en otra pantalla, pasa sola a esa
  pantalla), con la cantidad elegida en el teléfono. Si la ventana está en **Productos**, el código abre
  el producto (o el formulario de producto nuevo con ese código). Si está en **Asignar códigos de barras**, el
  código se asigna al producto y el teléfono muestra *"Los códigos van a Asignar códigos de barras"*, *"Código
  asignado a …"* o *"Código nuevo: elija el producto en la computadora"* (ver **Poner códigos de barras a productos
  con código manual**).
- El teléfono muestra la **lista del ingreso** (producto, cantidad, costo, total) y el **último producto**
  leído con su stock actual, o *"Código XXX no existe — créelo en la computadora"* (la computadora ofrece
  crearlo).
- **REGISTRAR INGRESO** (pide confirmación en el teléfono) guarda el ingreso y actualiza el stock sin
  preguntar otra vez en la computadora. **Vaciar lista** quita todo el ingreso en curso.

Si el mismo usuario tiene **dos ventanas** abiertas, recibe la última que se abrió; la otra muestra
**"📱 Teléfono conectado a otra ventana"** y, pulsándolo, vuelve a recibir. Usuarios distintos no se
molestan entre sí.

En el teléfono también hay botones de **cantidad** (x2, x3, x5… para el próximo código), un campo
para **escribir el código a mano**, **linterna** (si el teléfono la tiene) y la lista de códigos
enviados. El mismo código no se repite si se lee dos veces en menos de 2 segundos.
Si el teléfono muestra *"Vuelva a escanear el código QR de la computadora"*, el código cambió (se pulsó
"Generar nuevo código") o se apagó la opción. Al apagar la opción el acceso por la red se cierra; al cerrar
sesión en una ventana, el acceso sigue abierto para las demás (el teléfono de ese usuario muestra
*"Abra sesión como … en la computadora"*).

> **Alternativa:** hay aplicaciones gratuitas que convierten el celular en un lector que "escribe"
> como un teclado Bluetooth o por WiFi (busque *"barcode scanner keyboard"* en la tienda de
> aplicaciones). Con ellas se usa la opción normal "Trabajar con lector QR / código de barras".

## App de Android (Lector)

En lugar del navegador del teléfono se puede usar la app **"Lector Punto de Venta"**
(`LectorPuntoVenta.apk`). Hace lo mismo que la página del teléfono, pero no hay que aceptar
advertencias de seguridad ni dar permisos en el navegador, y **recuerda la computadora y la sesión**:
después de la primera vez basta con abrir la app. El inicio de sesión (usuario y contraseña) y los modos
**Cobrar** / **Ingresar productos** son los mismos que en el navegador (ver arriba).

**Instalar** (una sola vez):
1. Pase el archivo `LectorPuntoVenta.apk` al teléfono (por WhatsApp, cable USB, Google Drive…) y
   tóquelo para abrirlo.
2. Android pedirá permitir **"instalar apps de fuentes desconocidas"** para la aplicación con la que
   lo abrió (Archivos, WhatsApp, Chrome…): toque **Configuración**, active **"Permitir de esta
   fuente"** y vuelva atrás.
3. Toque **Instalar**. Si *Play Protect* avisa **"app desconocida"** o "app no verificada", toque
   **Más detalles → Instalar de todas formas** (la app no está en Play Store; es solo para esta tienda).
4. Al abrirla, permita el uso de la **cámara**.

**Primera conexión:**
1. Active el teléfono en la computadora (**Configuración → Lector de códigos → "Usar teléfono como
   lector"**, permita el acceso en el Firewall de Windows como se explica arriba).
2. En la computadora toque **"📱 Conectar teléfono"**: aparece un código QR.
3. Abra la app y apunte la cámara al QR. Se conecta sola y pide **usuario y contraseña**: la cajera
   entra con el suyo para cobrar; el administrador, con el suyo para ingresar productos.
   Si la cámara no lee el QR, toque *"¿No puede escanear? Escribir los datos a mano"* y escriba la
   **dirección IP** de la computadora y el **código** (lo que va después de `k=` en la dirección que
   aparece debajo del QR).

Desde entonces la app abre directamente el lector de esa computadora, aunque se apague y se vuelva
a encender. El código solo cambia si en la computadora se pulsa **"Generar nuevo código"**: entonces
la app muestra **"Escanear el nuevo código QR"**. Para usar otra computadora toque **"Cambiar de
computadora"** al final de la pantalla del lector. El botón *Atrás* minimiza la app (no la cierra).

**Si no se conecta**, la app muestra *"No se pudo conectar con la computadora"* con el motivo y
vuelve a intentarlo cada 5 segundos (o toque **REINTENTAR**). Revise que:
- el teléfono esté en la **misma red WiFi** que la computadora;
- la computadora esté encendida y **PuntoVenta.exe** abierto;
- la opción **"Usar teléfono como lector"** esté activada;
- la persona tenga la **sesión iniciada** con su usuario en la computadora (si no, el teléfono muestra
  *"Abra sesión como … en la computadora"*).

Si la computadora cambió de dirección IP (por ejemplo, después de cambiar el router), toque
**"Conectar a otra computadora"** y escanee otra vez el QR. Si la app avisa *"El certificado de la
computadora cambió"* (pasa si se reinstaló el programa o se borró su carpeta de datos), toque
**Volver a conectar** y escanee el QR; si no hubo cambios en la computadora, consulte antes: podría
ser otro equipo haciéndose pasar por ella.

Cómo compilar la app y su clave de firma: ver `android/README.md`.

## Trabajar sin lector

Todo funciona también sin lector de códigos ni teléfono:
- **Venta:** escriba parte del nombre (o el código) en el buscador; la grilla muestra las coincidencias.
  Con **↑ ↓** elige y con **Enter** agrega (o haga clic en el producto). Los **botones de categoría** y el
  botón **"Sin código / a granel"** muestran los productos para tocarlos directamente (pan, huevos sueltos,
  arroz a granel…). Lo que no está en el catálogo se vende con **ARTÍCULO MANUAL (F4)**.
- **Ingreso de mercadería:** escriba parte del nombre en "Escanee o escriba código / nombre", elija de la
  lista con ↑ ↓ y Enter (o clic), ajuste cantidad y costo y pulse **REGISTRAR INGRESO**.
- **Productos:** el código de barras es opcional (sin código se asigna uno interno `G0001`…).

## Atajos de teclado

| Tecla | Acción |
|-------|--------|
| `F1`  | **COBRAR** la venta actual |
| `F9`  | Cobrar (se mantiene por costumbre) |
| `F2`  | Ir a Venta y enfocar el buscador (cajeras) |
| `F4`  | **ARTÍCULO MANUAL**: vender algo que no está en el catálogo (si está permitido) |
| `Supr` | **QUITAR ITEM**: quita el ítem elegido del carrito |
| `Esc` | Cerrar ventanas; en el buscador con texto, lo limpia; si no, **LIMPIAR TODO** el carrito (con confirmación) |
| `↑` / `↓` | Con texto en el buscador: elegir producto de la lista. Sin texto: elegir ítem del carrito |
| `Enter` (en el buscador) | Agregar producto escaneado o primer resultado |
| `Enter` (en "Recibido") | Cobrar |

## Impresión de tickets

El ticket se imprime con la función de impresión del navegador (`window.print`) usando
estilos específicos para papel de 80 mm. Para mejores resultados en la impresora térmica:
- Seleccione la impresora térmica y tamaño de papel de 80 mm.
- Ponga los márgenes en "Ninguno" y desactive "Encabezados y pies de página".
- En Chrome puede usar el modo kiosco con `--kiosk-printing` para imprimir sin diálogo.

## Detalles técnicos

- Los montos se calculan en centavos enteros y se redondean a 2 decimales para evitar
  errores de coma flotante (por ejemplo, `0.1 + 0.2`).
- Todo texto ingresado por el usuario se escapa antes de mostrarse en HTML.
- Interfaz adaptable para laptop y tablet.

### Estructura de archivos

```
index.html          Estructura de la interfaz
css/styles.css      Estilos (incluye estilos de impresión 80 mm)
css/movil.css       Estilos de la página del teléfono
movil.html          Página del teléfono como lector de códigos (servida por el lanzador en la red local)
android/            App de Android "Lector Punto de Venta" (ver android/README.md)
js/utils.js         Utilidades: escape HTML, dinero, fechas, modales, avisos
js/sha256.js        SHA-256 en JavaScript puro (contraseñas)
js/store.js         Datos y persistencia en localStorage, migraciones, permisos, ventas (incluye artículos manuales y a granel)
js/persistencia.js  Guardado en la base de datos del lanzador (/__datos), revisión y reintentos
js/lector.js        Lector de códigos QR / barras: detección de escaneo, foco, sonido y QR con URL/JSON
js/telefono.js      Teléfono como lector (caja y administrador): código QR, escaneos y acciones de su usuario, pantalla para el teléfono
js/movil.js         Página del teléfono: inicio de sesión, cámara, envío de códigos, carrito/ingreso y botones COBRAR / REGISTRAR INGRESO
js/vendor/          zxing.min.js (@zxing/library, Apache 2.0) y qrcode.js (qrcode-generator, MIT), con sus licencias
js/xlsx.js          Generador de archivos Excel (.xlsx) sin librerías
js/auth.js          Inicio de sesión, roles, permisos y bloqueo por intentos fallidos
js/ticket.js        Generación e impresión del ticket
js/pos.js           Pantalla de venta
js/productos.js     Productos e inventario
js/ventas.js        Historial de ventas y "Mis ventas" de la cajera
js/caja.js          Apertura de caja y cierre de turno (resumen, impresión y Excel)
js/reportes.js      Reportes
js/config.js        Configuración y respaldo
js/usuarios.js      Administración de usuarios
js/categorias.js    Categorías de productos
js/inventario.js    Ingreso de mercadería (lote con lector, teléfono o búsqueda; presentaciones), historial y conteo físico
js/movimientos.js   Ingresos y egresos de caja
js/clientes.js      Clientes, crédito y abonos
js/empleados.js     Empleados y asistencia
js/micromark.js     Importación desde MICROMARK PRO: búsqueda, vista previa, conversión e informe
js/app.js           Inicio de sesión, navegación, atajos de teclado y arranque
```

## Versión de escritorio para Windows (.exe)

`main.go` es un lanzador que incrusta la aplicación en un solo archivo `PuntoVenta.exe`.
Al abrirlo, sirve la app en `http://127.0.0.1:8765` y la muestra en una ventana propia de
Microsoft Edge (o Google Chrome). Se cierra solo al cerrar la ventana. Si algo falla, revise `%LOCALAPPDATA%\PuntoVentaMicromercado\registro.txt`. Los datos se guardan en
la base de datos `%LOCALAPPDATA%\PuntoVentaMicromercado\puntoventa.db` (y el perfil del
navegador en `%LOCALAPPDATA%\PuntoVentaMicromercado\perfil`).

### Datos y cortes de luz

Con `PuntoVenta.exe` todos los datos se guardan en una **base de datos SQLite** en el disco:

```
%LOCALAPPDATA%\PuntoVentaMicromercado\puntoventa.db
```

- **Cada venta se escribe en el disco en el mismo momento en que se cobra.** Lo mismo pasa al
  anular una venta, abrir o cerrar una caja, ingresar mercadería, finalizar un conteo físico y
  crear usuarios o cambiar contraseñas. Los demás cambios se guardan en menos de un segundo.
- Por eso, **si se corta la luz y la computadora se apaga, al volver a encenderla todas las
  ventas cobradas siguen ahí.** Solo se pierde la venta que todavía estaba en el carrito sin
  cobrar.
- La base de datos usa el modo seguro de SQLite (registro WAL con escritura completa al disco):
  el programa confirma un cambio recién cuando ya está escrito, y un corte a mitad de una
  escritura no daña lo guardado antes. Al abrir, el programa revisa la base de datos; si
  estuviera dañada, la aparta y recupera la última copia de seguridad (avisando con un mensaje).
- **Copias de seguridad automáticas** en la carpeta `copias`
  (`%LOCALAPPDATA%\PuntoVentaMicromercado\copias`): cada 15 minutos y al cerrar el programa. Se
  guardan las últimas 96 y además una por día durante 60 días.
- Si tenía datos de una versión anterior (`datos.json`), pasan solos a la base de datos.
- En la cabecera de las dos ventanas se ve el estado del guardado: **"Guardado ✓"** (verde),
  **"Guardando…"** o **"Sin conexión con la base de datos — reintentando"** (rojo). En ese último
  caso puede seguir trabajando: los cambios quedan en la computadora y se envían solos apenas la
  base de datos responda (reintenta cada 1, 2, 5 y luego 10 segundos).
- Aun así, exporte un respaldo desde **Configuración** de vez en cuando y guárdelo en otro lugar
  (memoria USB, correo).

### Contrato entre la app y el lanzador (`/__datos`)

Cuando la app corre dentro del lanzador (dirección `http://127.0.0.1:8765`), además de
`localStorage` guarda todos los datos en la base de datos del lanzador (`js/persistencia.js`):

- Todas las peticiones llevan la cabecera `X-PuntoVenta: 1` (sin ella el lanzador responde 403).
- Formato (igual que el respaldo): `{ "app", "rev", "exportado", "datos": { …, "rev" } }`.
  **`datos.rev`** es la revisión: un número que aumenta en 1 con cada cambio (se repite en la
  raíz como `rev`). Datos anteriores sin revisión cuentan como 0.
- Al abrir, **antes** de mostrar el inicio de sesión: `GET /__datos`.
  - `200` → JSON con el estado completo. Si la revisión guardada en el navegador es **mayor**
    (el último envío no llegó al disco), se conservan los datos del navegador y se envían a la
    base de datos; si no, la base de datos manda y se copia a `localStorage`.
  - `204` → todavía no hay datos: la app envía su estado actual.
  - Si falla, la app arranca con los datos del navegador y reintenta la lectura; no envía nada
    hasta poder leer la base de datos.
- Después de cada cambio: `PUT /__datos` con `Content-Type: application/json` y el estado
  completo más reciente. Las operaciones críticas se envían al instante; las demás agrupando
  ~150 ms. El lanzador responde `204` cuando el cambio ya está en disco. Si falla, se reintenta
  hasta lograrlo (nunca se descartan cambios). Un `409` (revisión rechazada) detiene los envíos.
- Al cerrar u ocultar la ventana se envían los cambios pendientes (`fetch` con `keepalive`;
  el lanzador acepta también `POST`).
- Si el estado no cabe en `localStorage` (p. ej. tras importar MICROMARK con muchas ventas), en
  `localStorage` queda solo la marca `{"soloServidor": true, "rev": N}` y los datos se leen siempre de
  `/__datos` (al abrir se espera hasta 60 s). Otra ventana abierta se pone al día leyendo `/__datos`.

Abriendo `index.html` con doble clic (`file://`) no hay base de datos: los datos quedan solo en
el navegador.

Para compilarlo (requiere Go 1.24+):

```bash
GOOS=windows GOARCH=386 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o PuntoVenta.exe .
```
