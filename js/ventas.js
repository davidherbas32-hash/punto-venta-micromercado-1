/* Historial de ventas: filtros, detalle, reimpresión y anulación. */
'use strict';

var Ventas = (function () {
  function e(s) { return U.esc(s); }

  function filtradas() {
    var r = U.rangoDia(U.$('#ventas-desde').value, U.$('#ventas-hasta').value);
    var met = U.$('#ventas-metodo').value;
    var anuladas = U.$('#ventas-anuladas').checked;
    return DB.data.ventas.filter(function (v) {
      var t = new Date(v.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      if (met && v.metodo !== met) return false;
      if (!anuladas && v.anulada) return false;
      return true;
    }).sort(function (a, b) { return b.numero - a.numero; });
  }

  function resumenItems(v) {
    var txt = v.items.map(function (l) { return U.fmtCant(l.cantidad) + '× ' + l.nombre; }).join(', ');
    return txt.length > 70 ? txt.slice(0, 67) + '…' : txt;
  }

  function render() {
    var lista = filtradas();
    var tbody = U.$('#ventas-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="vacio">No hay ventas en el rango seleccionado.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(function (v) {
        return '<tr class="' + (v.anulada ? 'fila-anulada' : '') + '" data-id="' + e(v.id) + '">' +
          '<td class="mono">' + e(Ticket.numero(v)) + '</td>' +
          '<td>' + e(U.fmtFecha(v.fecha)) + '</td>' +
          '<td class="celda-items" title="' + e(resumenItems(v)) + '">' + e(resumenItems(v)) + '</td>' +
          '<td>' + e(Ticket.nombreMetodo(v.metodo)) + '</td>' +
          '<td class="num">' + e(U.fmt(v.total)) + '</td>' +
          '<td>' + (v.anulada ? '<span class="badge peligro">Anulada</span>' : '<span class="badge ok">Válida</span>') + '</td>' +
          '<td class="acciones-fila">' +
          '<button type="button" class="btn btn-chico" data-acc="ver">Ver</button>' +
          '<button type="button" class="btn btn-chico" data-acc="imprimir">Reimprimir</button>' +
          (v.anulada ? '' : '<button type="button" class="btn btn-chico peligro" data-acc="anular">Anular</button>') +
          '</td></tr>';
      }).join('');
    }
    var validas = lista.filter(function (v) { return !v.anulada; });
    var total = U.sum(validas.map(function (v) { return v.total; }));
    U.$('#ventas-resumen').innerHTML = e(validas.length + ' ventas válidas') +
      (lista.length !== validas.length ? e(' (' + (lista.length - validas.length) + ' anuladas)') : '') +
      ' · Total: <strong>' + e(U.fmt(total)) + '</strong>';
  }

  function detalle(id) {
    var v = DB.venta(id);
    if (!v) return;
    var filas = v.items.map(function (l) {
      return '<tr><td>' + e(l.nombre) + '</td><td class="num">' + e(U.fmtCant(l.cantidad)) + '</td>' +
        '<td class="num">' + e(U.fmt(l.precio)) + '</td><td class="num">' + e(U.fmt(l.subtotal)) + '</td></tr>';
    }).join('');
    var html = '<div class="detalle-venta">' +
      '<p><strong>Venta N° ' + e(Ticket.numero(v)) + '</strong> · ' + e(U.fmtFecha(v.fecha)) +
      (v.anulada ? ' · <span class="badge peligro">Anulada el ' + e(U.fmtFecha(v.fechaAnulacion)) + '</span>' : '') + '</p>' +
      (v.anulada && v.motivoAnulacion ? '<p>Motivo: ' + e(v.motivoAnulacion) + '</p>' : '') +
      '<table class="tabla compacta"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Subtotal</th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table>' +
      '<div class="totales-detalle">' +
      '<div>Subtotal: <strong>' + e(U.fmt(v.subtotal)) + '</strong></div>' +
      (v.descuento > 0 ? '<div>Descuento: <strong>-' + e(U.fmt(v.descuento)) + '</strong></div>' : '') +
      '<div class="grande">Total: <strong>' + e(U.fmt(v.total)) + '</strong></div>' +
      '<div>Método de pago: ' + e(Ticket.nombreMetodo(v.metodo)) + '</div>' +
      (v.metodo === 'efectivo' ? '<div>Recibido: ' + e(U.fmt(v.recibido)) + ' · Cambio: ' + e(U.fmt(v.cambio)) + '</div>' : '') +
      '</div></div>';
    var botones = [
      { texto: 'Cerrar' },
      { texto: '🖨 Reimprimir', clase: 'primario', accion: function () { Ticket.imprimir(v); return false; } }
    ];
    if (!v.anulada) {
      botones.splice(1, 0, { texto: 'Anular venta', clase: 'peligro', accion: function () { anular(id); return false; } });
    }
    U.modal({ titulo: 'Detalle de venta', ancho: '640px', html: html, botones: botones });
  }

  function anular(id) {
    var v = DB.venta(id);
    if (!v) return;
    var motivo = prompt('¿Anular la venta N° ' + Ticket.numero(v) + ' por ' + U.fmt(v.total) +
      '?\nSe devolverá el stock de los productos.\n\nMotivo (opcional):', '');
    if (motivo === null) return;
    try {
      DB.anularVenta(id, motivo);
    } catch (err) {
      U.toast(err.message, 'error');
      return;
    }
    U.cerrarModal(true);
    U.toast('Venta N° ' + Ticket.numero(v) + ' anulada. Stock restaurado.');
    render();
    App.actualizarEstado();
  }

  function iniciar() {
    var hoy = new Date();
    var hace7 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 6);
    U.$('#ventas-desde').value = U.fechaInput(hace7);
    U.$('#ventas-hasta').value = U.fechaInput(hoy);
    ['#ventas-desde', '#ventas-hasta', '#ventas-metodo', '#ventas-anuladas'].forEach(function (s) {
      U.$(s).addEventListener('change', render);
    });
    U.$('#ventas-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var id = b.closest('tr').getAttribute('data-id');
      var acc = b.getAttribute('data-acc');
      if (acc === 'ver') detalle(id);
      else if (acc === 'imprimir') { var v = DB.venta(id); if (v) Ticket.imprimir(v); }
      else if (acc === 'anular') anular(id);
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
