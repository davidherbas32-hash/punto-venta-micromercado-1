/* Historial de ventas: filtros, detalle, reimpresión y anulación. */
'use strict';

var Ventas = (function () {
  function e(s) { return U.esc(s); }

  function filtradas() {
    var r = U.rangoDia(U.$('#ventas-desde').value, U.$('#ventas-hasta').value);
    var met = U.$('#ventas-metodo').value;
    var usu = U.$('#ventas-usuario').value;
    var anuladas = U.$('#ventas-anuladas').checked;
    var q = U.$('#ventas-buscar').value.trim().toLowerCase();
    return DB.data.ventas.filter(function (v) {
      var t = new Date(v.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      if (met && v.metodo !== met) return false;
      if (usu === '-' && v.usuarioId) return false;
      if (usu && usu !== '-' && v.usuarioId !== usu) return false;
      if (!anuladas && v.anulada) return false;
      if (q && Ticket.numero(v).indexOf(q.replace(/^0+/, '')) < 0 &&
          String(v.clienteNombre || '').toLowerCase().indexOf(q) < 0 &&
          String(v.clienteDocumento || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) { return b.numero - a.numero; });
  }

  function resumenItems(v) {
    var txt = v.items.map(function (l) { return Ticket.cantidadLinea(l) + '× ' + Ticket.nombreLinea(l); }).join(', ');
    return txt.length > 70 ? txt.slice(0, 67) + '…' : txt;
  }

  /** Opciones del filtro por cajera: todos los usuarios (incluso inactivos) y ventas sin usuario. */
  function renderFiltroUsuarios() {
    var sel = U.$('#ventas-usuario');
    var actual = sel.value;
    var usuarios = DB.data.usuarios.slice().sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    var hayAnteriores = DB.data.ventas.some(function (v) { return !v.usuarioId; });
    sel.innerHTML = '<option value="">Todas las cajeras</option>' +
      usuarios.map(function (u) {
        return '<option value="' + e(u.id) + '">' + e(u.nombre) + (u.activo ? '' : ' (inactivo)') + '</option>';
      }).join('') +
      (hayAnteriores ? '<option value="-">Sin usuario (ventas anteriores)</option>' : '');
    sel.value = actual;
    if (sel.value !== actual) sel.value = '';
  }

  function render() {
    renderFiltroUsuarios();
    var lista = filtradas();
    var tbody = U.$('#ventas-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="vacio">No hay ventas en el rango seleccionado.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(function (v) {
        return '<tr class="' + (v.anulada ? 'fila-anulada' : '') + '" data-id="' + e(v.id) + '">' +
          '<td class="mono">' + e(Ticket.numero(v)) + '</td>' +
          '<td>' + e(U.fmtFecha(v.fecha)) + '</td>' +
          '<td>' + e(v.usuarioNombre || '—') + '</td>' +
          '<td>' + e(v.clienteNombre || 'Consumidor Final') + '</td>' +
          '<td class="celda-items" title="' + e(resumenItems(v)) + '">' + e(resumenItems(v)) + '</td>' +
          '<td>' + e(Ticket.nombreMetodo(v.metodo)) + '</td>' +
          '<td class="num">' + e(U.fmt(v.total)) + '</td>' +
          '<td>' + (v.anulada
            ? '<span class="badge peligro" title="' + e('Anulada por ' + (v.anuladaPorNombre || '—') + ' el ' + U.fmtFecha(v.fechaAnulacion) +
              (v.motivoAnulacion ? ' · Motivo: ' + v.motivoAnulacion : '')) + '">Anulada</span>' +
              '<small class="motivo-anulacion">' + e((v.anuladaPorNombre || '') + (v.motivoAnulacion ? ': ' + v.motivoAnulacion : '')) + '</small>'
            : '<span class="badge ok">Válida</span>') + '</td>' +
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
      return '<tr><td>' + e(Ticket.nombreLinea(l)) + (l.manual ? ' <span class="badge aviso">sin costo</span>' : '') +
        '</td><td class="num">' + e(Ticket.cantidadLinea(l)) + '</td>' +
        '<td class="num">' + e(U.fmt(l.precio)) + '</td><td class="num">' + e(U.fmt(l.subtotal)) + '</td></tr>';
    }).join('');
    var html = '<div class="detalle-venta">' +
      '<p><strong>Factura N° ' + e(Ticket.numero(v)) + '</strong> · ' + e(U.fmtFecha(v.fecha)) +
      (v.anulada ? ' · <span class="badge peligro">Anulada el ' + e(U.fmtFecha(v.fechaAnulacion)) + '</span>' : '') + '</p>' +
      '<p>Cliente: <strong>' + e(v.clienteNombre || 'Consumidor Final') + '</strong>' +
      (v.clienteDocumento ? ' (CI/NIT ' + e(v.clienteDocumento) + ')' : '') + '</p>' +
      '<p>Atendido por: <strong>' + e(v.usuarioNombre || '—') + '</strong>' +
      (v.anulada && v.anuladaPorNombre ? ' · Anulada por: ' + e(v.anuladaPorNombre) : '') + '</p>' +
      (v.anulada && v.motivoAnulacion ? '<p>Motivo: ' + e(v.motivoAnulacion) + '</p>' : '') +
      '<table class="tabla compacta"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Subtotal</th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table>' +
      '<div class="totales-detalle">' +
      '<div>Subtotal: <strong>' + e(U.fmt(v.subtotal)) + '</strong></div>' +
      (v.descuento > 0 ? '<div>Descuento: <strong>-' + e(U.fmt(v.descuento)) + '</strong></div>' : '') +
      '<div class="grande">Total: <strong>' + e(U.fmt(v.total)) + '</strong></div>' +
      '<div>Método de pago: ' + e(Ticket.metodoVenta(v)) + '</div>' +
      (v.importado ? '<div class="nota">Venta importada de MICROMARK PRO.</div>' : '') +
      (v.metodo === 'efectivo' ? '<div>Recibido: ' + e(U.fmt(v.recibido)) + ' · Cambio: ' + e(U.fmt(v.cambio)) + '</div>' : '') +
      '</div></div>';
    var botones = [
      { texto: 'Cerrar' },
      { texto: '🖨 Reimprimir', clase: 'primario', accion: function () { Ticket.imprimir(v); return false; } }
    ];
    if (!v.anulada && Auth.esAdmin()) {
      botones.splice(1, 0, { texto: 'Anular venta', clase: 'peligro', accion: function () { anular(id); return false; } });
    }
    U.modal({ titulo: 'Detalle de venta', ancho: '640px', html: html, botones: botones });
  }

  function anular(id) {
    var v = DB.venta(id);
    if (!v) return;
    if (!Auth.esAdmin()) { U.toast('Solo el administrador puede anular ventas.', 'error'); return; }
    U.modal({
      titulo: 'Anular factura N° ' + Ticket.numero(v),
      ancho: '480px',
      html: '<form autocomplete="off"><p>Venta de <strong>' + e(U.fmt(v.total)) + '</strong> del ' + e(U.fmtFecha(v.fecha)) +
        ' (' + e(v.clienteNombre || 'Consumidor Final') + ').<br>Se devolverá el stock de los productos' +
        (v.metodo === 'credito' ? ' y se descontará la deuda del cliente' : '') + '.</p>' +
        '<label>Motivo de la anulación * <input type="text" name="motivo" id="anular-motivo" maxlength="150" ' +
        'placeholder="Ej.: error de cobro, devolución del cliente"></label>' +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Anular venta', clase: 'peligro primario', accion: function (caja) {
            var motivo = U.$('form', caja).motivo.value.trim();
            if (motivo.length < 3) { U.toast('Indique el motivo de la anulación.', 'error'); return false; }
            try {
              DB.anularVenta(id, motivo);
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            U.toast('Factura N° ' + Ticket.numero(v) + ' anulada. Stock restaurado.');
            render();
            App.actualizarEstado();
          }
        }
      ]
    });
  }

  function exportar() {
    var lista = filtradas().slice().reverse();
    XLSX.descargar('ventas-' + (U.$('#ventas-desde').value || 'inicio') + '_' + (U.$('#ventas-hasta').value || 'hoy'), [
      {
        nombre: 'Ventas', moneda: [7, 8, 9],
        filas: [['Factura N°', 'Fecha', 'Atendido por', 'Cliente', 'CI/NIT', 'Método', 'Productos', 'Subtotal', 'Descuento', 'Total',
          'Estado', 'Anulada por', 'Fecha anulación', 'Motivo']].concat(lista.map(function (v) {
          return [Ticket.numero(v), U.fmtFecha(v.fecha), v.usuarioNombre || '', v.clienteNombre || 'Consumidor Final', v.clienteDocumento || '',
            Ticket.nombreMetodo(v.metodo), resumenItems(v), v.subtotal, v.descuento, v.total, v.anulada ? 'Anulada' : 'Válida',
            v.anuladaPorNombre || '', v.fechaAnulacion ? U.fmtFecha(v.fechaAnulacion) : '', v.motivoAnulacion || ''];
        }))
      },
      {
        nombre: 'Detalle', moneda: [5, 6, 7],
        filas: [['Factura N°', 'Fecha', 'Código', 'Producto', 'Cantidad', 'Precio', 'Subtotal', 'Costo', 'Estado', 'Unidad', 'Tipo']].concat(
          lista.reduce(function (acc, v) {
            return acc.concat(v.items.map(function (l) {
              return [Ticket.numero(v), U.fmtFecha(v.fecha), l.manual ? 'MANUAL' : l.codigo || '', l.nombre, l.cantidad, l.precio, l.subtotal,
                l.manual ? '' : U.mul(l.costo || 0, l.cantidad), v.anulada ? 'Anulada' : 'Válida',
                DB.UNIDADES[l.unidad] || DB.UNIDADES.unidad, l.manual ? 'Artículo manual (sin costo)' : 'Catálogo'];
            }));
          }, []))
      }
    ]);
  }

  function iniciar() {
    var hoy = new Date();
    var hace7 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 6);
    U.$('#ventas-desde').value = U.fechaInput(hace7);
    U.$('#ventas-hasta').value = U.fechaInput(hoy);
    ['#ventas-desde', '#ventas-hasta', '#ventas-metodo', '#ventas-usuario', '#ventas-anuladas'].forEach(function (s) {
      U.$(s).addEventListener('change', render);
    });
    U.$('#ventas-buscar').addEventListener('input', render);
    U.$('#ventas-excel').addEventListener('click', exportar);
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

/* Mis ventas: ventas del día de la cajera con sesión iniciada (solo ver y reimprimir). */
var MisVentas = (function () {
  function e(s) { return U.esc(s); }

  function render() {
    var u = Auth.usuario();
    var cont = U.$('#misventas-contenido');
    if (!u) { cont.innerHTML = ''; return; }
    var r = U.rangoDia(U.fechaInput(), U.fechaInput());
    var lista = DB.data.ventas.filter(function (v) {
      var t = new Date(v.fecha).getTime();
      return v.usuarioId === u.id && t >= r[0] && t <= r[1];
    }).sort(function (a, b) { return b.numero - a.numero; });
    var validas = lista.filter(function (v) { return !v.anulada; });
    var metodos = { efectivo: 0, qr: 0, tarjeta: 0, credito: 0 };
    validas.forEach(function (v) { metodos[v.metodo] = U.sum([metodos[v.metodo] || 0, v.total]); });
    var total = U.sum(validas.map(function (v) { return v.total; }));

    var html = '<div class="tarjetas">' +
      '<div class="tarjeta"><span>Ventas de hoy</span><strong id="mis-cantidad">' + e(validas.length) + '</strong></div>' +
      '<div class="tarjeta"><span>Total vendido</span><strong id="mis-total">' + e(U.fmt(total)) + '</strong></div>' +
      '<div class="tarjeta"><span>💵 Efectivo</span><strong>' + e(U.fmt(metodos.efectivo)) + '</strong></div>' +
      '<div class="tarjeta"><span>📱 QR / 💳 Tarjeta</span><strong>' + e(U.fmt(U.sum([metodos.qr, metodos.tarjeta]))) + '</strong></div>' +
      (metodos.credito ? '<div class="tarjeta"><span>📒 Crédito</span><strong>' + e(U.fmt(metodos.credito)) + '</strong></div>' : '') +
      '</div><div class="panel"><div class="tabla-scroll"><table class="tabla" id="mis-tabla"><thead><tr>' +
      '<th>Factura N°</th><th>Hora</th><th>Cliente</th><th>Productos</th><th>Método</th><th class="num">Total</th><th>Estado</th><th>Acciones</th>' +
      '</tr></thead><tbody>';
    if (!lista.length) {
      html += '<tr><td colspan="8" class="vacio">Todavía no registró ventas hoy.</td></tr>';
    } else {
      html += lista.map(function (v) {
        var items = v.items.map(function (l) { return Ticket.cantidadLinea(l) + '× ' + Ticket.nombreLinea(l); }).join(', ');
        if (items.length > 70) items = items.slice(0, 67) + '…';
        return '<tr class="' + (v.anulada ? 'fila-anulada' : '') + '" data-id="' + e(v.id) + '">' +
          '<td class="mono">' + e(Ticket.numero(v)) + '</td>' +
          '<td>' + e(U.fmtFecha(v.fecha).slice(11)) + '</td>' +
          '<td>' + e(v.clienteNombre || 'Consumidor Final') + '</td>' +
          '<td class="celda-items" title="' + e(items) + '">' + e(items) + '</td>' +
          '<td>' + e(Ticket.nombreMetodo(v.metodo)) + '</td>' +
          '<td class="num">' + e(U.fmt(v.total)) + '</td>' +
          '<td>' + (v.anulada ? '<span class="badge peligro">Anulada</span>' : '<span class="badge ok">Válida</span>') + '</td>' +
          '<td class="acciones-fila">' +
          '<button type="button" class="btn btn-chico" data-acc="ver">Ver ticket</button>' +
          '<button type="button" class="btn btn-chico" data-acc="imprimir">Reimprimir</button>' +
          '</td></tr>';
      }).join('');
    }
    html += '</tbody></table></div>' +
      '<p class="nota">Si necesita anular una venta, avise al administrador.</p></div>';
    cont.innerHTML = html;

    U.$('#mis-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var v = DB.venta(b.closest('tr').getAttribute('data-id'));
      if (!v || v.usuarioId !== u.id) return;
      if (b.getAttribute('data-acc') === 'ver') Ticket.mostrar(v);
      else Ticket.imprimir(v);
    });
  }

  return { mostrar: render };
})();
