/* Reportes: por día o rango de fechas, por cajera y por turno; ganancia, productos más vendidos,
   otros ingresos/egresos, abonos de clientes y stock bajo. Exportable a Excel. */
'use strict';

var Reportes = (function () {
  function e(s) { return U.esc(s); }

  function renderFiltros() {
    var desde = U.$('#rep-desde').value, hasta = U.$('#rep-hasta').value;
    var r = U.rangoDia(desde, hasta);
    var selC = U.$('#rep-cajera');
    var actualC = selC.value;
    var usuarios = DB.data.usuarios.filter(function (u) { return u.rol === 'cajero' || DB.data.ventas.some(function (v) { return v.usuarioId === u.id; }); })
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    selC.innerHTML = '<option value="">Todas las cajeras</option>' + usuarios.map(function (u) {
      return '<option value="' + e(u.id) + '">' + e(u.nombre) + '</option>';
    }).join('');
    selC.value = actualC;
    if (selC.value !== actualC) selC.value = '';

    // Turnos (cajas) que se cruzan con el rango y la cajera elegida
    var selT = U.$('#rep-turno');
    var actualT = selT.value;
    var turnos = DB.data.cajas.filter(function (c) {
      var a = new Date(c.apertura).getTime();
      var b = c.cierre ? new Date(c.cierre).getTime() : Date.now();
      if (b < r[0] || a > r[1]) return false;
      return !selC.value || c.usuarioId === selC.value;
    }).sort(function (a, b) { return a.apertura < b.apertura ? 1 : -1; });
    selT.innerHTML = '<option value="">Todos los turnos</option>' + turnos.map(function (c) {
      return '<option value="' + e(c.id) + '">' + e((c.usuarioNombre || '(sin usuario)') + ' · ' + U.fmtFecha(c.apertura) +
        (c.estado === 'abierta' ? ' (abierta)' : ' → ' + U.fmtFecha(c.cierre).slice(11))) + '</option>';
    }).join('');
    selT.value = actualT;
    if (selT.value !== actualT) selT.value = '';
  }

  /** Calcula todos los datos del reporte según los filtros actuales. */
  function calcular() {
    var desde = U.$('#rep-desde').value;
    var hasta = U.$('#rep-hasta').value;
    var cajera = U.$('#rep-cajera').value;
    var turno = U.$('#rep-turno').value;
    var r = U.rangoDia(desde, hasta);
    var enFiltro = function (v) {
      if (turno) return v.cajaId === turno; // Un turno se muestra completo
      var t = new Date(v.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      return !cajera || v.usuarioId === cajera;
    };
    var todas = DB.data.ventas.filter(enFiltro);
    var ventas = todas.filter(function (v) { return !v.anulada; });
    var anuladas = todas.length - ventas.length;

    var total = U.sum(ventas.map(function (v) { return v.total; }));
    // Artículos manuales: sin costo conocido, su ganancia cuenta como 0 (DB.costoLinea toma su importe como costo)
    var manual = DB.importeManual(ventas);
    var costo = U.sub(U.sum(ventas.map(DB.costoVenta)), manual); // Costo de los productos del catálogo
    var descuentos = U.sum(ventas.map(function (v) { return v.descuento || 0; }));
    var ganancia = U.sub(U.sub(total, costo), manual);
    var ticketProm = ventas.length ? U.r2(total / ventas.length) : 0;
    var metodos = { efectivo: 0, qr: 0, tarjeta: 0, credito: 0 };
    ventas.forEach(function (v) { metodos[v.metodo] = U.sum([metodos[v.metodo] || 0, v.total]); });

    var productos = DB.agruparProductos(ventas);

    // Ventas por cajera
    var porUsuario = {};
    ventas.forEach(function (v) {
      var k = v.usuarioId || '-';
      if (!porUsuario[k]) {
        var usr = v.usuarioId ? DB.usuario(v.usuarioId) : null;
        porUsuario[k] = { nombre: usr ? usr.nombre : (v.usuarioNombre || 'Sin usuario (ventas anteriores)'), cantidad: 0, total: 0, ganancia: 0 };
      }
      porUsuario[k].cantidad++;
      porUsuario[k].total = U.sum([porUsuario[k].total, v.total]);
      porUsuario[k].ganancia = U.sum([porUsuario[k].ganancia, U.sub(v.total, DB.costoVenta(v))]);
    });
    var cajeras = Object.keys(porUsuario).map(function (k) { return porUsuario[k]; }).sort(function (a, b) { return b.total - a.total; });

    // Ventas por día
    var porDia = {};
    ventas.forEach(function (v) {
      var k = U.fechaInput(new Date(v.fecha));
      if (!porDia[k]) porDia[k] = { fecha: k, cantidad: 0, total: 0, ganancia: 0 };
      porDia[k].cantidad++;
      porDia[k].total = U.sum([porDia[k].total, v.total]);
      porDia[k].ganancia = U.sum([porDia[k].ganancia, U.sub(v.total, DB.costoVenta(v))]);
    });
    var dias = Object.keys(porDia).sort().map(function (k) { return porDia[k]; });

    // Ventas por turno
    var porTurno = {};
    ventas.forEach(function (v) {
      var k = v.cajaId || '-';
      if (!porTurno[k]) {
        var c = v.cajaId ? DB.caja(v.cajaId) : null;
        porTurno[k] = {
          cajera: c ? c.usuarioNombre || '(sin usuario)' : v.usuarioNombre || '—', apertura: c ? c.apertura : '', cierre: c ? c.cierre || '' : '',
          estado: c ? c.estado : '', cantidad: 0, total: 0, diferencia: c && c.estado === 'cerrada' ? c.diferencia : null
        };
      }
      porTurno[k].cantidad++;
      porTurno[k].total = U.sum([porTurno[k].total, v.total]);
    });
    var turnos = Object.keys(porTurno).map(function (k) { return porTurno[k]; }).sort(function (a, b) { return a.apertura < b.apertura ? -1 : 1; });

    // Otros ingresos/egresos y abonos del período (no dependen de cajera/turno salvo los asignados a la caja)
    var enRango = function (x) { var t = new Date(x.fecha).getTime(); return t >= r[0] && t <= r[1]; };
    var movs = DB.data.movimientos.filter(function (m) { return turno ? m.cajaId === turno : enRango(m); });
    var mov = Movimientos.totales(movs);
    var abonos = turno || cajera ? [] : DB.data.abonos.filter(enRango);
    var totalAbonos = U.sum(abonos.map(function (a) { return a.monto; }));
    var neto = U.sub(U.sum([ganancia, mov.ingresos]), mov.egresos);

    return {
      desde: desde, hasta: hasta, cajera: cajera, turno: turno, ventas: ventas, anuladas: anuladas, total: total, costo: costo,
      descuentos: descuentos, ganancia: ganancia, manual: manual, ticketProm: ticketProm, metodos: metodos, productos: productos, cajeras: cajeras,
      dias: dias, turnos: turnos, movimientos: movs, mov: mov, abonos: abonos, totalAbonos: totalAbonos, neto: neto
    };
  }

  function periodoTexto(d) {
    if (d.turno) {
      var c = DB.caja(d.turno);
      return 'Turno de ' + (c ? (c.usuarioNombre || '(sin usuario)') + ' · ' + U.fmtFecha(c.apertura) : '');
    }
    var p = d.desde === d.hasta && d.desde === U.fechaInput() ? 'Hoy' :
      (d.desde ? U.fmtFecha(d.desde + 'T00:00:00').slice(0, 10) : '…') + ' – ' + (d.hasta ? U.fmtFecha(d.hasta + 'T00:00:00').slice(0, 10) : '…');
    if (d.cajera) { var u = DB.usuario(d.cajera); p += ' · Cajera: ' + (u ? u.nombre : ''); }
    return p;
  }

  function render() {
    renderFiltros();
    var d = calcular();
    var top = d.productos.slice(0, 10);
    var maxCant = top.length ? top[0].cantidad : 1;
    var bajos = DB.stockBajo();
    var tabla = function (id, cab, filas, vacio) {
      return filas.length ? '<table class="tabla compacta" id="' + id + '"><thead><tr>' + cab + '</tr></thead><tbody>' + filas.join('') + '</tbody></table>'
        : '<p class="vacio">' + vacio + '</p>';
    };

    var html = '<p class="nota">Período: <strong>' + e(periodoTexto(d)) + '</strong>' +
      (d.anuladas ? ' · ' + e(d.anuladas) + ' venta(s) anulada(s) excluida(s)' : '') + '</p>' +
      '<div class="tarjetas">' +
      tarjeta('Total vendido', U.fmt(d.total), 'rep-total') +
      tarjeta('N° de ventas', String(d.ventas.length), 'rep-cantidad') +
      tarjeta('Ganancia estimada', U.fmt(d.ganancia), 'rep-ganancia') +
      tarjeta('Ticket promedio', U.fmt(d.ticketProm), 'rep-promedio') +
      tarjeta('Otros ingresos', U.fmt(d.mov.ingresos), 'rep-otros-ingresos') +
      tarjeta('Egresos', U.fmt(d.mov.egresos), 'rep-egresos') +
      tarjeta('Resultado neto', U.fmt(d.neto), 'rep-neto') +
      '</div>' +
      '<div class="rep-grid">' +
      '<div class="panel"><h2>Ventas por método de pago</h2>' +
      '<table class="tabla compacta"><tbody>' +
      '<tr><td>💵 Efectivo</td><td class="num">' + e(U.fmt(d.metodos.efectivo)) + '</td></tr>' +
      '<tr><td>📱 QR</td><td class="num">' + e(U.fmt(d.metodos.qr)) + '</td></tr>' +
      '<tr><td>💳 Tarjeta</td><td class="num">' + e(U.fmt(d.metodos.tarjeta)) + '</td></tr>' +
      '<tr><td>📒 Crédito</td><td class="num">' + e(U.fmt(d.metodos.credito)) + '</td></tr>' +
      (d.totalAbonos ? '<tr><td>Abonos de clientes cobrados</td><td class="num txt-ok">' + e(U.fmt(d.totalAbonos)) + '</td></tr>' : '') +
      '</tbody></table>' +
      '<p class="nota">Ganancia = ventas − costo (precio de compra al momento de cada venta). ' +
      'Resultado neto = ganancia + otros ingresos − egresos.</p>' +
      (d.manual ? '<p class="nota aviso" id="rep-nota-manual">Incluye ' + e(U.fmt(d.manual)) + ' en artículos manuales sin costo: ' +
        'su ganancia se cuenta como 0.</p>' : '') + '</div>' +
      '<div class="panel"><h2>Ventas por cajera</h2>' +
      tabla('rep-cajeras', '<th>Cajera</th><th class="num">N° ventas</th><th class="num">Total</th><th class="num">Ganancia</th>',
        d.cajeras.map(function (c) {
          return '<tr><td>' + e(c.nombre) + '</td><td class="num">' + e(c.cantidad) + '</td><td class="num">' + e(U.fmt(c.total)) +
            '</td><td class="num">' + e(U.fmt(c.ganancia)) + '</td></tr>';
        }), 'Sin ventas en el período.') + '</div>' +
      '<div class="panel"><h2>Ventas por día</h2>' +
      tabla('rep-dias', '<th>Día</th><th class="num">N° ventas</th><th class="num">Total</th><th class="num">Ganancia</th>',
        d.dias.map(function (x) {
          return '<tr><td>' + e(U.fmtFecha(x.fecha + 'T00:00:00').slice(0, 10)) + '</td><td class="num">' + e(x.cantidad) + '</td><td class="num">' +
            e(U.fmt(x.total)) + '</td><td class="num">' + e(U.fmt(x.ganancia)) + '</td></tr>';
        }), 'Sin ventas en el período.') + '</div>' +
      '<div class="panel"><h2>Ventas por turno</h2>' +
      tabla('rep-turnos', '<th>Cajera</th><th>Apertura</th><th class="num">N° ventas</th><th class="num">Total</th><th class="num">Dif. caja</th>',
        d.turnos.map(function (x) {
          return '<tr><td>' + e(x.cajera) + '</td><td>' + e(x.apertura ? U.fmtFecha(x.apertura) : '—') + (x.estado === 'abierta' ? ' <span class="badge ok">abierta</span>' : '') +
            '</td><td class="num">' + e(x.cantidad) + '</td><td class="num">' + e(U.fmt(x.total)) + '</td><td class="num">' +
            e(x.diferencia === null ? '—' : U.fmt(x.diferencia)) + '</td></tr>';
        }), 'Sin ventas en el período.') + '</div>' +
      '<div class="panel"><h2>Productos más vendidos</h2>' +
      tabla('rep-top', '<th>Producto</th><th class="num">Cant.</th><th class="num">Importe</th>', top.map(function (t) {
        var pct = Math.max(4, Math.round(t.cantidad / maxCant * 100));
        return '<tr><td>' + e(t.nombre) + '<div class="barra"><span style="width:' + pct + '%"></span></div></td>' +
          '<td class="num">' + e(Ticket.cantidadLinea(t)) + '</td><td class="num">' + e(U.fmt(t.importe)) + '</td></tr>';
      }), 'Sin ventas en el período.') + '</div>' +
      '<div class="panel"><h2>Productos con stock bajo</h2>' +
      tabla('rep-bajo', '<th>Producto</th><th class="num">Stock</th><th class="num">Mínimo</th>', bajos.map(function (p) {
        return '<tr class="fila-bajo"><td>' + e(p.nombre) + '</td><td class="num">' + e(DB.fmtCant(p, p.stock)) +
          '</td><td class="num">' + e(DB.fmtCant(p, p.stockMinimo)) + '</td></tr>';
      }), 'Todos los productos tienen stock suficiente.') +
      '</div></div>';
    U.$('#rep-contenido').innerHTML = html;
  }

  function tarjeta(titulo, valor, id) {
    return '<div class="tarjeta" id="' + id + '"><span>' + e(titulo) + '</span><strong>' + e(valor) + '</strong></div>';
  }

  function exportar() {
    var d = calcular();
    var M = function (n) { return XLSX.monto(n || 0); };
    XLSX.descargar('reporte-' + (d.turno ? 'turno' : (d.desde || 'inicio') + '_' + (d.hasta || 'hoy')), [
      {
        nombre: 'Resumen',
        filas: [
          ['Concepto', 'Valor'],
          ['Negocio', DB.data.config.nombre],
          ['Período', periodoTexto(d)],
          ['Generado', U.fmtFecha(new Date().toISOString())],
          ['N° de ventas', d.ventas.length],
          ['Ventas anuladas (excluidas)', d.anuladas],
          ['Total vendido', M(d.total)],
          ['Descuentos otorgados', M(d.descuentos)],
          ['Costo de lo vendido', M(d.costo)],
          ['Artículos manuales (sin costo, ganancia 0)', M(d.manual)],
          ['Ganancia estimada', M(d.ganancia)],
          ['Ticket promedio', M(d.ticketProm)],
          ['Ventas en efectivo', M(d.metodos.efectivo)],
          ['Ventas por QR', M(d.metodos.qr)],
          ['Ventas con tarjeta', M(d.metodos.tarjeta)],
          ['Ventas a crédito', M(d.metodos.credito)],
          ['Abonos de clientes', M(d.totalAbonos)],
          ['Otros ingresos', M(d.mov.ingresos)],
          ['Egresos', M(d.mov.egresos)],
          ['Resultado neto', M(d.neto)]
        ]
      },
      {
        nombre: 'Por día', moneda: [2, 3],
        filas: [['Día', 'N° ventas', 'Total', 'Ganancia']].concat(d.dias.map(function (x) { return [x.fecha, x.cantidad, x.total, x.ganancia]; }))
      },
      {
        nombre: 'Por cajera', moneda: [2, 3],
        filas: [['Cajera', 'N° ventas', 'Total', 'Ganancia']].concat(d.cajeras.map(function (c) { return [c.nombre, c.cantidad, c.total, c.ganancia]; }))
      },
      {
        nombre: 'Por turno', moneda: [5, 6],
        filas: [['Cajera', 'Apertura', 'Cierre', 'Estado', 'N° ventas', 'Total', 'Diferencia de caja']].concat(d.turnos.map(function (x) {
          return [x.cajera, x.apertura ? U.fmtFecha(x.apertura) : '', x.cierre ? U.fmtFecha(x.cierre) : '', x.estado, x.cantidad, x.total, x.diferencia];
        }))
      },
      {
        nombre: 'Productos vendidos', moneda: [3, 4, 5],
        filas: [['Código', 'Producto', 'Cantidad', 'Importe', 'Costo', 'Ganancia', 'Unidad', 'Tipo']].concat(d.productos.map(function (p) {
          return [p.manual ? 'MANUAL' : p.codigo, p.nombre, p.cantidad, p.importe, p.manual ? '' : p.costo, U.sub(p.importe, p.costo),
            DB.UNIDADES[p.unidad] || DB.UNIDADES.unidad, p.manual ? 'Artículo manual (sin costo)' : 'Catálogo'];
        }))
      },
      {
        nombre: 'Ventas', moneda: [5],
        filas: [['Factura N°', 'Fecha', 'Cajera', 'Cliente', 'Método', 'Total']].concat(d.ventas.slice().sort(function (a, b) { return a.numero - b.numero; }).map(function (v) {
          return [Ticket.numero(v), U.fmtFecha(v.fecha), v.usuarioNombre || '', v.clienteNombre || 'Consumidor Final', Ticket.nombreMetodo(v.metodo), v.total];
        }))
      },
      {
        nombre: 'Ingresos y egresos', moneda: [3],
        filas: [['Fecha', 'Tipo', 'Concepto', 'Monto', 'Método', 'Registrado por', 'Notas']].concat(d.movimientos.map(function (m) {
          return [U.fmtFecha(m.fecha), m.tipo === 'ingreso' ? 'Ingreso' : 'Egreso', m.concepto, m.tipo === 'egreso' ? -m.monto : m.monto,
            Ticket.nombreMetodo(m.metodo), m.usuarioNombre || '', m.notas || ''];
        }))
      }
    ]);
  }

  function hoy() {
    U.$('#rep-desde').value = U.fechaInput();
    U.$('#rep-hasta').value = U.fechaInput();
    U.$('#rep-turno').value = '';
    render();
  }

  function iniciar() {
    U.$('#rep-desde').value = U.fechaInput();
    U.$('#rep-hasta').value = U.fechaInput();
    ['#rep-desde', '#rep-hasta', '#rep-cajera', '#rep-turno'].forEach(function (s) { U.$(s).addEventListener('change', render); });
    U.$('#rep-hoy').addEventListener('click', hoy);
    U.$('#rep-excel').addEventListener('click', exportar);
  }

  return { iniciar: iniciar, mostrar: render };
})();
