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
3. En el primer uso se cargan automáticamente 16 productos de ejemplo
   (arroz, azúcar, aceite, leche, pan, gaseosa, fideo, huevos, etc.).

> **Importante:** los datos quedan guardados solo en el navegador y equipo donde se usa.
> Exporte respaldos periódicamente desde **Configuración**.

## Funcionalidades

### 🧾 Venta (pantalla de cobro)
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
- Ver el detalle de cada venta, **reimprimir el ticket** y **anular** la venta
  (devuelve el stock). No se pueden anular ventas de un turno de caja ya cerrado.

### 💵 Caja
- **Apertura** con monto inicial.
- Resumen en vivo del turno: ventas por método de pago y efectivo esperado.
- **Cierre (arqueo)**: ingrese el efectivo contado y se calcula la diferencia
  (sobrante o faltante). Resumen imprimible.
- Historial de cierres anteriores.
- Se puede vender sin caja abierta (se muestra un aviso), pero esas ventas no
  quedan asociadas a ningún turno.

### 📊 Reportes
- Total vendido, número de ventas, **ganancia estimada** y ticket promedio
  (por defecto del día de hoy, con rango de fechas configurable).
- Ventas por método de pago.
- **Productos más vendidos** (top 10).
- Lista de productos con stock bajo.

### ⚙️ Configuración
- Nombre del negocio, dirección, NIT, teléfono, mensaje del ticket y
  **símbolo de moneda** (por defecto `Bs.`).
- **Exportar** todos los datos a un archivo JSON (respaldo).
- **Importar** un respaldo JSON (reemplaza los datos actuales).
- **Reiniciar datos** con doble confirmación (escribir `BORRAR`), con opción de
  volver a cargar los productos de ejemplo.

## Atajos de teclado

| Tecla | Acción |
|-------|--------|
| `F2`  | Ir a Venta y enfocar el buscador |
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
js/store.js         Datos y persistencia en localStorage, productos de ejemplo
js/ticket.js        Generación e impresión del ticket
js/pos.js           Pantalla de venta
js/productos.js     Productos e inventario
js/ventas.js        Historial de ventas
js/caja.js          Apertura y cierre de caja
js/reportes.js      Reportes
js/config.js        Configuración y respaldo
js/app.js           Navegación, atajos de teclado y arranque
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
