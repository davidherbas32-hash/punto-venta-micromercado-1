/* Reportes: totales, ganancia estimada, productos más vendidos y stock bajo. */
'use strict';

var Reportes = (function () {
  function e(s) { return U.esc(s); }

  function render() {
    var desde = U.$('#rep-desde').value;
    var hasta = U.$('#rep-hasta').value;
    var r = U.rangoDia(desde, hasta);
    var ventas = DB.data.ventas.filter(function (v) {
      var t = new Date(v.fecha).getTime();
      return !v.anulada && t >= r[0] && t <= r[1];
    });
    var anuladas = DB.data.ventas.filter(function (v) {
      var t = new Date(v.fecha).getTime();
      return v.anulada && t >= r[0] && t <= r[1];
    }).length;

    var total = U.sum(ventas.map(function (v) { return v.total; }));
    var costo = U.sum(ventas.map(function (v) {
      return U.sum(v.items.map(function (l) { return U.mul(l.costo || 0, l.cantidad); }));
    }));
    var ganancia = U.sub(total, costo);
    var ticketProm = ventas.length ? U.r2(total / ventas.length) : 0;
    var metodos = { efectivo: 0, qr: 0, tarjeta: 0 };
    ventas.forEach(function (v) { metodos[v.metodo] = U.sum([metodos[v.metodo] || 0, v.total]); });

    // Productos más vendidos
    var mapa = {};
    ventas.forEach(function (v) {
      v.items.forEach(function (l) {
        var k = l.productoId;
        if (!mapa[k]) mapa[k] = { nombre: l.nombre, cantidad: 0, importe: 0 };
        mapa[k].cantidad = U.r3(mapa[k].cantidad + l.cantidad);
        mapa[k].importe = U.sum([mapa[k].importe, l.subtotal]);
      });
    });
    var top = Object.keys(mapa).map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b.cantidad - a.cantidad || b.importe - a.importe; }).slice(0, 10);
    var maxCant = top.length ? top[0].cantidad : 1;

    // Ventas por cajera
    var porUsuario = {};
    ventas.forEach(function (v) {
      var k = v.usuarioId || '-';
      if (!porUsuario[k]) {
        var usr = v.usuarioId ? DB.usuario(v.usuarioId) : null;
        porUsuario[k] = { nombre: usr ? usr.nombre : (v.usuarioNombre || 'Sin usuario (ventas anteriores)'), cantidad: 0, total: 0 };
      }
      porUsuario[k].cantidad++;
      porUsuario[k].total = U.sum([porUsuario[k].total, v.total]);
    });
    var cajeras = Object.keys(porUsuario).map(function (k) { return porUsuario[k]; })
      .sort(function (a, b) { return b.total - a.total; });

    var bajos = DB.stockBajo();
    var periodo = desde === hasta && desde === U.fechaInput() ? 'Hoy' :
      (desde ? U.fmtFecha(desde + 'T00:00:00').slice(0, 10) : '…') + ' – ' + (hasta ? U.fmtFecha(hasta + 'T00:00:00').slice(0, 10) : '…');

    var html = '<p class="nota">Período: <strong>' + e(periodo) + '</strong>' +
      (anuladas ? ' · ' + e(anuladas) + ' venta(s) anulada(s) excluida(s)' : '') + '</p>' +
      '<div class="tarjetas">' +
      tarjeta('Total vendido', U.fmt(total), 'rep-total') +
      tarjeta('N° de ventas', String(ventas.length), 'rep-cantidad') +
      tarjeta('Ganancia estimada', U.fmt(ganancia), 'rep-ganancia') +
      tarjeta('Ticket promedio', U.fmt(ticketProm), 'rep-promedio') +
      '</div>' +
      '<div class="rep-grid">' +
      '<div class="panel"><h2>Ventas por método de pago</h2>' +
      '<table class="tabla compacta"><tbody>' +
      '<tr><td>💵 Efectivo</td><td class="num">' + e(U.fmt(metodos.efectivo)) + '</td></tr>' +
      '<tr><td>📱 QR</td><td class="num">' + e(U.fmt(metodos.qr)) + '</td></tr>' +
      '<tr><td>💳 Tarjeta</td><td class="num">' + e(U.fmt(metodos.tarjeta)) + '</td></tr>' +
      '</tbody></table>' +
      '<p class="nota">La ganancia estimada usa el precio de compra registrado al momento de cada venta.</p></div>' +
      '<div class="panel"><h2>Ventas por cajera</h2>' +
      (cajeras.length ? '<table class="tabla compacta" id="rep-cajeras"><thead><tr><th>Cajera</th><th class="num">N° ventas</th><th class="num">Total</th></tr></thead><tbody>' +
        cajeras.map(function (c) {
          return '<tr><td>' + e(c.nombre) + '</td><td class="num">' + e(c.cantidad) + '</td><td class="num">' + e(U.fmt(c.total)) + '</td></tr>';
        }).join('') + '</tbody></table>'
        : '<p class="vacio">Sin ventas en el período.</p>') +
      '</div>' +
      '<div class="panel"><h2>Productos más vendidos</h2>' +
      (top.length ? '<table class="tabla compacta" id="rep-top"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">Importe</th></tr></thead><tbody>' +
        top.map(function (t) {
          var pct = Math.max(4, Math.round(t.cantidad / maxCant * 100));
          return '<tr><td>' + e(t.nombre) + '<div class="barra"><span style="width:' + pct + '%"></span></div></td>' +
            '<td class="num">' + e(U.fmtCant(t.cantidad)) + '</td><td class="num">' + e(U.fmt(t.importe)) + '</td></tr>';
        }).join('') + '</tbody></table>'
        : '<p class="vacio">Sin ventas en el período.</p>') +
      '</div>' +
      '<div class="panel"><h2>Productos con stock bajo</h2>' +
      (bajos.length ? '<table class="tabla compacta" id="rep-bajo"><thead><tr><th>Producto</th><th class="num">Stock</th><th class="num">Mínimo</th></tr></thead><tbody>' +
        bajos.map(function (p) {
          return '<tr class="fila-bajo"><td>' + e(p.nombre) + '</td><td class="num">' + e(U.fmtCant(p.stock)) +
            '</td><td class="num">' + e(U.fmtCant(p.stockMinimo)) + '</td></tr>';
        }).join('') + '</tbody></table>'
        : '<p class="vacio">Todos los productos tienen stock suficiente.</p>') +
      '</div></div>';
    U.$('#rep-contenido').innerHTML = html;
  }

  function tarjeta(titulo, valor, id) {
    return '<div class="tarjeta" id="' + id + '"><span>' + e(titulo) + '</span><strong>' + e(valor) + '</strong></div>';
  }

  function hoy() {
    U.$('#rep-desde').value = U.fechaInput();
    U.$('#rep-hasta').value = U.fechaInput();
    render();
  }

  function iniciar() {
    U.$('#rep-desde').value = U.fechaInput();
    U.$('#rep-hasta').value = U.fechaInput();
    U.$('#rep-desde').addEventListener('change', render);
    U.$('#rep-hasta').addEventListener('change', render);
    U.$('#rep-hoy').addEventListener('click', hoy);
  }

  return { iniciar: iniciar, mostrar: render };
})();
