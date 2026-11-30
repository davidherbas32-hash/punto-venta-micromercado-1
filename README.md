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
4. En el primer uso se cargan automáticamente 16 productos de ejemplo
   (arroz, azúcar, aceite, leche, pan, gaseosa, fideo, huevos, etc.).
5. Desde **Usuarios** cree una cuenta para cada cajera.

> **Importante:** los datos quedan guardados solo en el navegador y equipo donde se usa.
> Exporte respaldos periódicamente desde **Configuración**.

## Usuarios y roles (dos ventanas)

Al abrir el programa aparece la pantalla de **inicio de sesión** (usuario y contraseña).
Según el rol del usuario se abre una de dos ventanas completamente separadas:

| | **Administrador** — "Panel de Administración" (cabecera azul/violeta) | **Cajera/Cajero** — "Caja - Ventas" (cabecera verde) |
|---|---|---|
| Vender (pantalla de cobro) | ❌ No | ✅ Sí |
| Abrir y cerrar caja | Ve todas las cajas; puede cerrar una caja que quedó abierta | ✅ Solo su propia caja |
| Ventas | Historial completo, filtro por cajera, anular ventas | "Mis ventas": solo sus ventas de hoy, ver y reimprimir ticket |
| Productos, precios e inventario | ✅ | ❌ |
| Reportes (ganancia, precios de compra, ventas por cajera) | ✅ | ❌ |
| Configuración, respaldo, reinicio | ✅ | ❌ |
| Usuarios | ✅ | ❌ |
| Cambiar su propia contraseña | ✅ | ✅ |

- **Cuenta inicial:** usuario `admin`, contraseña `admin123`. Al ingresar por primera vez
  **se obliga a cambiar la contraseña**. Cámbiela por una que solo usted conozca.
- **Usuarios** (solo administrador): crear (nombre completo, usuario, contraseña y rol), editar,
  cambiar contraseña, activar/desactivar y eliminar. El nombre de usuario no distingue
  mayúsculas de minúsculas. No se puede eliminar ni desactivar el propio usuario, ni dejar
  el sistema sin un administrador activo.
- Cada cajera debe **abrir su caja** antes de vender; cada una tiene su propio turno y arqueo.
- Cada venta guarda **quién la atendió** ("Atendido por" en el ticket y en el historial), y
  cada caja guarda quién la abrió y quién la cerró.
- La sesión dura mientras la ventana esté abierta: al cerrar la ventana o pulsar
  **Cerrar sesión** hay que volver a ingresar.
- Las contraseñas se guardan cifradas con SHA-256 y una "sal" aleatoria por usuario
  (nunca en texto plano).
- Si ya usaba una versión anterior sin usuarios, al actualizar se crea automáticamente la
  cuenta `admin` / `admin123` y **se conservan todos los productos, ventas y cajas**.

> **Importante sobre la seguridad:** el inicio de sesión evita que una cajera entre por
> descuido o curiosidad a la administración, pero **no es una protección fuerte**. Todos los
> datos se guardan en el navegador de esta computadora; una persona con conocimientos técnicos
> y acceso a la PC podría leerlos o modificarlos. Proteja también la cuenta de Windows y
> exporte respaldos con frecuencia.

## Funcionalidades

### 🧾 Venta (pantalla de cobro, solo cajeras)
- Búsqueda de productos por **nombre, categoría o código de barras**.
- Compatible con **lectores de código de barras USB**: al escanear (el lector envía *Enter*)
  el producto se agrega directamente al carrito.
- Si escribe un nombre y presiona *Enter*, se agrega el primer resultado
  (use las flechas ↑ ↓ para elegir otro).
- Filtro rápido por categoría y grilla de productos con indicador de stock bajo/agotado.
- Carrito con botones **+ / −**, cantidad editable y botón para quitar.
- Subtotal, **descuento opcional** (monto fijo o porcentaje) y total.
- Método de pago: **efectivo, QR o tarjeta**.
- En efectivo: monto recibido (con botones rápidos de billetes) y **cálculo de cambio**.
  Si el campo queda vacío se asume pago exacto.
- Al confirmar: se descuenta el stock, se guarda la venta y se muestra el **ticket**
  listo para imprimir en papel térmico de **80 mm**.
- No permite vender más unidades que el stock disponible.

### 📦 Productos / Inventario
- Alta, edición y eliminación de productos: código de barras, nombre, categoría,
  precio de compra, precio de venta, stock y stock mínimo.
- Muestra la ganancia por unidad al cargar precios.
- Productos con **stock bajo resaltados** (stock ≤ stock mínimo).
- Búsqueda, filtro por categoría y filtro "solo stock bajo".
- **Ingreso de mercadería**: suma stock y opcionalmente actualiza el precio de compra.
- Valor total del inventario a precio de compra.

### 📋 Ventas (historial)
- Lista de ventas con número, fecha, productos, método de pago y total.
- Filtro por **rango de fechas** y por método de pago.
- Columna y filtro **"Atendido por"** (por cajera).
- Ver el detalle de cada venta, **reimprimir el ticket** y **anular** la venta
  (devuelve el stock; solo el administrador). No se pueden anular ventas de un turno de caja ya cerrado.
- Las cajeras tienen **"Mis ventas"**: sus ventas del día, con opción de ver y reimprimir el ticket.

### 💵 Caja
- Cada cajera tiene **su propia caja**. El administrador ve las cajas abiertas de todas y el historial completo.
- **Apertura** con monto inicial (obligatoria para poder vender).
- Resumen en vivo del turno: ventas por método de pago y efectivo esperado.
- **Cierre (arqueo)**: ingrese el efectivo contado y se calcula la diferencia
  (sobrante o faltante). Resumen imprimible.
- Historial de cierres anteriores.
- Si una cajera olvidó cerrar su caja, el administrador puede cerrarla desde **Cajas**.

### 📊 Reportes
- Total vendido, número de ventas, **ganancia estimada** y ticket promedio
  (por defecto del día de hoy, con rango de fechas configurable).
- Ventas por método de pago y **ventas por cajera**.
- **Productos más vendidos** (top 10).
- Lista de productos con stock bajo.

### ⚙️ Configuración
- Nombre del negocio, dirección, NIT, teléfono, mensaje del ticket y
  **símbolo de moneda** (por defecto `Bs.`).
- **Exportar** todos los datos (incluidos los usuarios) a un archivo JSON (respaldo).
- **Importar** un respaldo JSON (reemplaza los datos actuales; si el respaldo es de una
  versión sin usuarios, se conservan las cuentas actuales).
- **Reiniciar datos** con doble confirmación (escribir `BORRAR`), con opción de
  volver a cargar los productos de ejemplo. Las cuentas de usuario se conservan.

## Atajos de teclado

| Tecla | Acción |
|-------|--------|
| `F2`  | Ir a Venta y enfocar el buscador (cajeras) |
| `F9`  | Cobrar la venta actual |
| `Enter` (en el buscador) | Agregar producto escaneado o primer resultado |
| `↑` / `↓` (en el buscador) | Elegir producto de la lista |
| `Enter` (en "Recibido") | Cobrar |
| `Esc` | Cerrar ventanas / limpiar búsqueda |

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
js/utils.js         Utilidades: escape HTML, dinero, fechas, modales, avisos
js/sha256.js        SHA-256 en JavaScript puro (contraseñas)
js/store.js         Datos y persistencia en localStorage, productos de ejemplo, permisos
js/auth.js          Inicio de sesión, roles y permisos
js/ticket.js        Generación e impresión del ticket
js/pos.js           Pantalla de venta
js/productos.js     Productos e inventario
js/ventas.js        Historial de ventas y "Mis ventas" de la cajera
js/caja.js          Apertura y cierre de caja
js/reportes.js      Reportes
js/config.js        Configuración y respaldo
js/usuarios.js      Administración de usuarios
js/app.js           Inicio de sesión, navegación, atajos de teclado y arranque
```

## Versión de escritorio para Windows (.exe)

`main.go` es un lanzador que incrusta la aplicación en un solo archivo `PuntoVenta.exe`.
Al abrirlo, sirve la app en `http://127.0.0.1:8765` y la muestra en una ventana propia de
Microsoft Edge (o Google Chrome). Se cierra solo al cerrar la ventana. Si algo falla, revise `%LOCALAPPDATA%\PuntoVentaMicromercado\registro.txt`. Los datos se guardan en
`%LOCALAPPDATA%\PuntoVentaMicromercado\perfil`.

Para compilarlo (requiere Go 1.24+):

```bash
GOOS=windows GOARCH=386 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o PuntoVenta.exe .
```
