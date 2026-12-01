/* Generación e impresión del ticket (comprobante) de venta para papel de 80 mm. */
'use strict';

var Ticket = (function () {
  var NOMBRES_METODO = { efectivo: 'Efectivo', qr: 'QR', tarjeta: 'Tarjeta', credito: 'Crédito' };

  function nombreMetodo(m) { return NOMBRES_METODO[m] || m; }

  /** Número de factura para mostrar; las ventas importadas de MICROMARK conservan su número original (p. ej. F-000123). */
  function numero(v) { return v.numeroTexto ? String(v.numeroTexto) : String(v.numero).padStart(6, '0'); }

  /** Método de pago de una venta; en las importadas se agrega el original si era otro (p. ej. "QR (Transferencia)"). */
  function metodoVenta(v) {
    var n = nombreMetodo(v.metodo);
    return v.metodoOriginal && String(v.metodoOriginal).toLowerCase() !== String(n).toLowerCase() ? n + ' (' + v.metodoOriginal + ')' : n;
  }

  /** Cantidad de una línea vendida con su unidad: "1.250 kg", "3 L" o "2". */
  function cantidadLinea(l) {
    var u = l.unidad && DB.UNIDADES[l.unidad] && l.unidad !== 'unidad' ? ' ' + DB.UNIDADES[l.unidad] : '';
    return (l.granel ? U.r3(l.cantidad).toFixed(3) : U.fmtCant(l.cantidad)) + u;
  }

  /** Nombre de una línea vendida ("(manual)" si no es del catálogo). */
  function nombreLinea(l) { return l.manual ? l.nombre + ' (manual)' : l.nombre; }

  /** HTML del ticket para una venta. */
  function html(v) {
    var c = DB.data.config;
    var e = U.esc;
    var filas = v.items.map(function (l) {
      var u = l.unidad && l.unidad !== 'unidad' ? '/' + (DB.UNIDADES[l.unidad] || '') : '';
      return '<tr><td colspan="3" class="t-nombre">' + e(nombreLinea(l)) + '</td></tr>' +
        '<tr><td>' + e(cantidadLinea(l)) + ' x ' + e(U.r2(l.precio).toFixed(2) + u) + '</td>' +
        '<td></td><td class="t-der">' + e(U.r2(l.subtotal).toFixed(2)) + '</td></tr>';
    }).join('');
    return '<div class="ticket">' +
      '<div class="t-centro t-titulo">' + e(c.nombre) + '</div>' +
      (c.direccion ? '<div class="t-centro">' + e(c.direccion) + '</div>' : '') +
      (c.telefono ? '<div class="t-centro">Tel.: ' + e(c.telefono) + '</div>' : '') +
      (c.nit ? '<div class="t-centro">NIT: ' + e(c.nit) + '</div>' : '') +
      '<div class="t-linea"></div>' +
      '<div>Factura N°: ' + e(numero(v)) + '</div>' +
      '<div>Fecha: ' + e(U.fmtFecha(v.fecha)) + '</div>' +
      '<div>Cliente: ' + e(v.clienteNombre || 'Consumidor Final') + '</div>' +
      (v.clienteDocumento ? '<div>CI/NIT: ' + e(v.clienteDocumento) + '</div>' : '') +
      (v.usuarioNombre ? '<div>Atendido por: ' + e(v.usuarioNombre) + '</div>' : '') +
      (v.anulada ? '<div class="t-centro t-anulada">*** VENTA ANULADA ***</div>' : '') +
      '<div class="t-linea"></div>' +
      '<table class="t-tabla"><tbody>' + filas + '</tbody></table>' +
      '<div class="t-linea"></div>' +
      '<table class="t-tabla"><tbody>' +
      '<tr><td>Subtotal</td><td class="t-der">' + e(U.fmt(v.subtotal)) + '</td></tr>' +
      (v.descuento > 0 ? '<tr><td>Descuento</td><td class="t-der">-' + e(U.fmt(v.descuento)) + '</td></tr>' : '') +
      '<tr class="t-total"><td>TOTAL</td><td class="t-der">' + e(U.fmt(v.total)) + '</td></tr>' +
      '<tr><td>Pago: ' + e(metodoVenta(v)) + '</td><td></td></tr>' +
      (v.metodo === 'efectivo'
        ? '<tr><td>Recibido</td><td class="t-der">' + e(U.fmt(v.recibido)) + '</td></tr>' +
          '<tr><td>Cambio</td><td class="t-der">' + e(U.fmt(v.cambio)) + '</td></tr>'
        : '') +
      (v.metodo === 'credito' ? '<tr><td colspan="2">Venta a crédito: el saldo se suma a la cuenta del cliente.</td></tr>' : '') +
      '</tbody></table>' +
      '<div class="t-linea"></div>' +
      (c.mensajeTicket ? '<div class="t-centro">' + e(c.mensajeTicket) + '</div>' : '') +
      '</div>';
  }

  /** Imprime el ticket usando window.print y el CSS de impresión. */
  function imprimir(v) { imprimirHtml(html(v)); }

  /** Imprime cualquier contenido (ticket, resumen de turno…) en el formato de 80 mm. */
  function imprimirHtml(contenido) {
    var area = U.$('#area-impresion');
    area.innerHTML = contenido;
    document.body.classList.add('imprimiendo');
    var limpiar = function () {
      document.body.classList.remove('imprimiendo');
      window.removeEventListener('afterprint', limpiar);
    };
    window.addEventListener('afterprint', limpiar);
    setTimeout(function () {
      window.print();
      // Algunos navegadores no disparan afterprint
      setTimeout(limpiar, 1000);
    }, 50);
  }

  /** Muestra una vista previa del ticket con botón para imprimir. */
  function mostrar(v, titulo) {
    U.modal({
      titulo: titulo || ('Factura N° ' + numero(v)),
      ancho: '420px',
      html: '<div class="ticket-previa">' + html(v) + '</div>',
      botones: [
        { texto: 'Cerrar', clase: '' },
        { texto: '🖨 Imprimir', clase: 'primario', accion: function () { imprimir(v); return false; } }
      ]
    });
  }

  return { cantidadLinea: cantidadLinea, nombreLinea: nombreLinea, html: html, imprimir: imprimir, imprimirHtml: imprimirHtml, mostrar: mostrar, nombreMetodo: nombreMetodo, metodoVenta: metodoVenta, numero: numero };
})();
