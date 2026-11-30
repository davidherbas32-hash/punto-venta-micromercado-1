/* Caja: apertura con monto inicial y cierre de turno (arqueo) con resumen imprimible y exportable a Excel. */
'use strict';

var Caja = (function () {
  function e(s) { return U.esc(s); }

  function tablaResumen(montoInicial, r) {
    var m = r.metodos || {};
    return '<table class="tabla compacta resumen-caja"><tbody>' +
      '<tr><td>Monto inicial</td><td class="num">' + e(U.fmt(montoInicial)) + '</td></tr>' +
      '<tr><td>Ventas en efectivo</td><td class="num">' + e(U.fmt(m.efectivo || 0)) + '</td></tr>' +
      '<tr><td>Ventas por QR</td><td class="num">' + e(U.fmt(m.qr || 0)) + '</td></tr>' +
      '<tr><td>Ventas con tarjeta</td><td class="num">' + e(U.fmt(m.tarjeta || 0)) + '</td></tr>' +
      '<tr><td>Ventas a crédito</td><td class="num">' + e(U.fmt(m.credito || 0)) + '</td></tr>' +
      (r.movIngresos ? '<tr><td>Otros ingresos en efectivo</td><td class="num">' + e(U.fmt(r.movIngresos)) + '</td></tr>' : '') +
      (r.movEgresos ? '<tr><td>Egresos en efectivo</td><td class="num">-' + e(U.fmt(r.movEgresos)) + '</td></tr>' : '') +
      '<tr class="destacada"><td>Total vendido (' + e(r.cantidad) + ' ventas)</td><td class="num">' + e(U.fmt(r.total)) + '</td></tr>' +
      '<tr class="destacada"><td>Efectivo esperado en caja</td><td class="num">' + e(U.fmt(r.esperado)) + '</td></tr>' +
      '</tbody></table>';
  }

  function tablaProductos(r) {
    var prods = r.productos || [];
    if (!prods.length) return '<p class="vacio">No se vendieron productos en este turno.</p>';
    return '<table class="tabla compacta tabla-productos-turno"><thead><tr><th>Producto</th><th class="num">Cant.</th>' +
      '<th class="num">Importe</th></tr></thead><tbody>' +
      prods.map(function (p) {
        return '<tr><td>' + e(p.nombre) + '</td><td class="num">' + e(Ticket.cantidadLinea(p)) + '</td><td class="num">' + e(U.fmt(p.importe)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function render() {
    var u = Auth.usuario();
    if (!u) return;
    var admin = u.rol === 'admin';
    U.$('#caja-titulo').textContent = admin ? 'Cajas' : 'Mi caja';
    var cont = U.$('#caja-contenido');
    var html = admin ? htmlAbiertasAdmin() : htmlMiCaja(u);

    var cerradas = DB.data.cajas.filter(function (c) {
      return c.estado === 'cerrada' && (admin || c.usuarioId === u.id);
    }).sort(function (a, b) { return a.cierre < b.cierre ? 1 : -1; }).slice(0, admin ? 60 : 30);
    html += '<div class="panel"><h2>' + (admin ? 'Cierres anteriores (todas las cajeras)' : 'Mis cierres anteriores') + '</h2>';
    if (!cerradas.length) {
      html += '<p class="vacio">Todavía no hay cierres de caja.</p>';
    } else {
      html += '<div class="tabla-scroll"><table class="tabla" id="caja-historial"><thead><tr>' +
        (admin ? '<th>Cajera</th>' : '') +
        '<th>Apertura</th><th>Cierre</th><th class="num">Inicial</th><th class="num">Total ventas</th>' +
        '<th class="num">Esperado</th><th class="num">Contado</th><th class="num">Diferencia</th><th></th></tr></thead><tbody>' +
        cerradas.map(function (c) {
          return '<tr data-id="' + e(c.id) + '">' +
            (admin ? '<td>' + e(c.usuarioNombre || '—') + '</td>' : '') +
            '<td>' + e(U.fmtFecha(c.apertura)) + '</td><td>' + e(U.fmtFecha(c.cierre)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.montoInicial)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.resumen ? c.resumen.total : 0)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.esperado)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.contado)) + '</td>' +
            '<td class="num ' + claseDif(c.diferencia) + '">' + e(U.fmt(c.diferencia)) + '</td>' +
            '<td class="acciones-fila"><button type="button" class="btn btn-chico" data-acc="ver">Ver</button>' +
            '<button type="button" class="btn btn-chico" data-acc="excel">⬇ Excel</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div>';
    cont.innerHTML = html;

    var fAbrir = U.$('#caja-abrir', cont);
    if (fAbrir) {
      fAbrir.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try {
          DB.abrirCaja(fAbrir.monto.value, fAbrir.nota.value);
        } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Caja abierta. Ya puede vender.');
        render();
        App.actualizarEstado();
      });
    }
    var fCerrar = U.$('#caja-cerrar', cont);
    if (fCerrar) prepararCierre(fCerrar, DB.cajaAbierta(u.id), true, function (c) {
      U.toast('Turno cerrado.');
      render();
      App.actualizarEstado();
      verCierre(c);
    });

    var abiertas = U.$('#caja-abiertas');
    if (abiertas) {
      abiertas.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc]');
        if (!b) return;
        var c = DB.caja(b.closest('tr').getAttribute('data-id'));
        if (!c) return;
        if (b.getAttribute('data-acc') === 'cerrar') cerrarDesdeAdmin(c);
        else verAbierta(c);
      });
    }
    var hist = U.$('#caja-historial');
    if (hist) {
      hist.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc]');
        if (!b) return;
        var c = DB.caja(b.closest('tr').getAttribute('data-id'));
        if (!c) return;
        if (b.getAttribute('data-acc') === 'excel') exportarTurno(c);
        else verCierre(c);
      });
    }
  }

  /** Panel de la cajera: abrir su caja o ver el turno y cerrarlo. */
  function htmlMiCaja(u) {
    var abierta = DB.cajaAbierta(u.id);
    if (!abierta) {
      return '<div class="panel caja-panel">' +
        '<h2>Abrir mi caja</h2>' +
        '<p>Registre el monto con el que inicia su turno (cambio disponible en efectivo). Debe abrir su caja para poder vender.</p>' +
        '<form id="caja-abrir" class="form-linea" autocomplete="off">' +
        '<label>Monto inicial (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="monto" id="caja-monto-inicial" value="0" required></label>' +
        '<label>Nota <input type="text" name="nota" maxlength="80" placeholder="Turno mañana, tarde…"></label>' +
        '<button type="submit" class="btn primario">Abrir caja</button>' +
        '</form></div>';
    }
    var r = DB.resumenCaja(abierta);
    return '<div class="panel caja-panel">' +
      '<h2>Caja abierta <span class="badge ok">desde ' + e(U.fmtFecha(abierta.apertura)) + '</span></h2>' +
      (abierta.nota ? '<p>Nota: ' + e(abierta.nota) + '</p>' : '') +
      '<div class="caja-columnas"><div>' + tablaResumen(abierta.montoInicial, r) + '</div>' +
      '<div><h3 class="sub">Productos vendidos en el turno</h3>' + tablaProductos(r) + '</div></div>' +
      '<h2 class="separado">Cerrar turno (arqueo)</h2>' +
      '<p class="nota">Cuente el efectivo de la caja, escríbalo y confirme con su contraseña.</p>' +
      formCierre(true) + '</div>';
  }

  function formCierre(conClave) {
    return '<form id="caja-cerrar" class="form-linea" autocomplete="off">' +
      '<label>Efectivo contado (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="contado" id="caja-contado" required></label>' +
      '<label>Observaciones <input type="text" name="nota" maxlength="120"></label>' +
      (conClave ? '<label>Su contraseña <input type="password" name="clave" id="caja-clave" autocomplete="current-password"></label>' : '') +
      '<div class="diferencia" id="caja-diferencia">Diferencia: —</div>' +
      '<button type="submit" class="btn peligro">' + (conClave ? 'Cerrar turno' : 'Cerrar caja') + '</button>' +
      '</form>';
  }

  /** Conecta el formulario de cierre (cálculo de diferencia, confirmaciones y envío). */
  function prepararCierre(form, caja, conClave, alCerrar) {
    var r = DB.resumenCaja(caja);
    form.contado.addEventListener('input', function () {
      var txt = form.contado.value.trim();
      var div = U.$('.diferencia', form);
      if (!txt) { div.textContent = 'Diferencia: —'; div.className = 'diferencia'; return; }
      var dif = U.sub(U.r2(U.num(txt)), r.esperado);
      div.textContent = 'Diferencia: ' + U.fmt(dif) + (dif === 0 ? ' (cuadra)' : dif > 0 ? ' (sobrante)' : ' (faltante)');
      div.className = 'diferencia ' + claseDif(dif);
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!form.contado.value.trim()) { U.toast('Ingrese el efectivo contado.', 'error'); return; }
      if (conClave && !form.clave.value) { U.toast('Escriba su contraseña para cerrar el turno.', 'error'); form.clave.focus(); return; }
      var res = DB.resumenCaja(caja);
      if (res.cantidad === 0) {
        if (!confirm('No hay ventas. ¿Cerrar turno igualmente?')) return;
      } else if (!confirm('¿Cerrar el turno? Después no se podrán anular las ventas de este turno.')) {
        return;
      }
      var c;
      try {
        c = DB.cerrarCaja(caja.id, form.contado.value, form.nota.value, conClave ? form.clave.value : undefined);
      } catch (err) {
        U.toast(err.message, 'error');
        if (conClave) { form.clave.value = ''; form.clave.focus(); }
        return;
      }
      alCerrar(c);
    });
  }

  /** Panel del administrador: cajas abiertas de todas las cajeras. */
  function htmlAbiertasAdmin() {
    var abiertas = DB.cajasAbiertas().sort(function (a, b) { return a.apertura < b.apertura ? -1 : 1; });
    var html = '<div class="panel"><h2>Cajas abiertas ahora</h2>';
    if (!abiertas.length) {
      html += '<p class="vacio">No hay cajas abiertas. Cada cajera abre su propia caja desde su ventana de ventas.</p>';
    } else {
      html += '<div class="tabla-scroll"><table class="tabla" id="caja-abiertas"><thead><tr>' +
        '<th>Cajera</th><th>Apertura</th><th class="num">Inicial</th><th class="num">N° ventas</th>' +
        '<th class="num">Total vendido</th><th class="num">Efectivo esperado</th><th>Acciones</th></tr></thead><tbody>' +
        abiertas.map(function (c) {
          var r = DB.resumenCaja(c);
          return '<tr data-id="' + e(c.id) + '"><td>' + e(c.usuarioNombre || '(sin usuario)') + '</td>' +
            '<td>' + e(U.fmtFecha(c.apertura)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.montoInicial)) + '</td>' +
            '<td class="num">' + e(r.cantidad) + '</td>' +
            '<td class="num">' + e(U.fmt(r.total)) + '</td>' +
            '<td class="num">' + e(U.fmt(r.esperado)) + '</td>' +
            '<td class="acciones-fila"><button type="button" class="btn btn-chico" data-acc="ver">Ver</button>' +
            '<button type="button" class="btn btn-chico peligro" data-acc="cerrar">Cerrar caja</button></td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<p class="nota">Normalmente cada cajera cierra su turno con su contraseña. Use "Cerrar caja" solo si alguna quedó abierta.</p>';
    }
    return html + '</div>';
  }

  function verAbierta(c) {
    var r = DB.resumenCaja(c);
    U.modal({
      titulo: 'Caja abierta de ' + (c.usuarioNombre || '(sin usuario)'),
      ancho: '560px',
      html: '<p>Apertura: <strong>' + e(U.fmtFecha(c.apertura)) + '</strong></p>' +
        (c.nota ? '<p>Nota: ' + e(c.nota) + '</p>' : '') + tablaResumen(c.montoInicial, r) +
        '<h3 class="sub">Productos vendidos</h3>' + tablaProductos(r),
      botones: [{ texto: 'Cerrar' }]
    });
  }

  function cerrarDesdeAdmin(c) {
    U.modal({
      titulo: 'Cerrar la caja de ' + (c.usuarioNombre || '(sin usuario)'),
      ancho: '560px',
      html: tablaResumen(c.montoInicial, DB.resumenCaja(c)) + formCierre(false),
      alAbrir: function (caja) {
        var form = U.$('form', caja);
        // El modal genérico intercepta el submit; se reemplaza por el del cierre
        form.onsubmit = null;
        prepararCierre(form, c, false, function (cerrada) {
          U.cerrarModal(true);
          U.toast('Caja cerrada.');
          render();
          App.actualizarEstado();
          verCierre(cerrada);
        });
      },
      botones: [{ texto: 'Cancelar' }]
    });
  }

  function claseDif(d) { return d === 0 ? 'txt-ok' : d > 0 ? 'txt-aviso' : 'txt-peligro'; }

  /** Resumen guardado del turno (compatible con cierres de versiones anteriores, sin productos). */
  function resumenDe(c) {
    var r = c.resumen || { cantidad: 0, metodos: {}, total: 0, esperado: c.esperado };
    if (!r.productos) {
      r = Object.assign({}, r, {
        productos: DB.agruparProductos(DB.data.ventas.filter(function (v) { return v.cajaId === c.id && !v.anulada; }))
      });
    }
    return r;
  }

  function htmlCierre(c) {
    var r = resumenDe(c);
    return '<div class="resumen-turno"><p>Cajera: <strong>' + e(c.usuarioNombre || '—') + '</strong><br>' +
      'Apertura: <strong>' + e(U.fmtFecha(c.apertura)) + '</strong><br>' +
      'Cierre: <strong>' + e(U.fmtFecha(c.cierre)) + '</strong>' +
      (c.cerradoPorNombre ? '<br>Cerrada por: <strong>' + e(c.cerradoPorNombre) + '</strong>' : '') + '</p>' +
      tablaResumen(c.montoInicial, r) +
      '<table class="tabla compacta resumen-caja"><tbody>' +
      '<tr><td>Efectivo esperado</td><td class="num">' + e(U.fmt(c.esperado)) + '</td></tr>' +
      '<tr><td>Efectivo contado</td><td class="num">' + e(U.fmt(c.contado)) + '</td></tr>' +
      '<tr class="destacada"><td>Diferencia</td><td class="num ' + claseDif(c.diferencia) + '">' + e(U.fmt(c.diferencia)) + '</td></tr>' +
      '</tbody></table>' +
      (c.notaCierre ? '<p>Observaciones: ' + e(c.notaCierre) + '</p>' : '') +
      '<h3 class="sub">Productos vendidos</h3>' + tablaProductos(r) + '</div>';
  }

  function verCierre(c) {
    U.modal({
      titulo: 'Resumen de cierre de turno',
      ancho: '560px',
      html: htmlCierre(c),
      botones: [
        { texto: 'Cerrar' },
        { texto: '⬇ Excel', accion: function () { exportarTurno(c); return false; } },
        {
          texto: '🖨 Imprimir', clase: 'primario', accion: function () {
            Ticket.imprimirHtml('<div class="ticket"><div class="t-centro t-titulo">' + e(DB.data.config.nombre) + '</div>' +
              '<div class="t-centro">CIERRE DE TURNO</div><div class="t-linea"></div>' + htmlCierre(c) + '</div>');
            return false;
          }
        }
      ]
    });
  }

  /** Exporta el resumen del turno a Excel: hojas Resumen, Productos y Ventas. */
  function exportarTurno(c) {
    var r = resumenDe(c);
    var m = r.metodos || {};
    var ventas = DB.data.ventas.filter(function (v) { return v.cajaId === c.id; })
      .sort(function (a, b) { return a.numero - b.numero; });
    var M = function (n) { return XLSX.monto(n || 0); };
    XLSX.descargar('turno-' + (c.usuarioNombre || 'caja') + '-' + (c.cierre || c.apertura).slice(0, 10), [
      {
        nombre: 'Resumen',
        filas: [
          ['Concepto', 'Valor'],
          ['Negocio', DB.data.config.nombre],
          ['Cajera', c.usuarioNombre || ''],
          ['Apertura', U.fmtFecha(c.apertura)],
          ['Cierre', c.cierre ? U.fmtFecha(c.cierre) : '(abierta)'],
          ['Cerrada por', c.cerradoPorNombre || ''],
          ['N° de ventas', r.cantidad],
          ['Ventas anuladas', r.anuladas || 0],
          ['Monto inicial', M(c.montoInicial)],
          ['Ventas en efectivo', M(m.efectivo)],
          ['Ventas por QR', M(m.qr)],
          ['Ventas con tarjeta', M(m.tarjeta)],
          ['Ventas a crédito', M(m.credito)],
          ['Otros ingresos en efectivo', M(r.movIngresos)],
          ['Egresos en efectivo', M(r.movEgresos)],
          ['Total vendido', M(r.total)],
          ['Efectivo esperado', M(c.esperado !== undefined ? c.esperado : r.esperado)],
          ['Efectivo contado', c.contado !== undefined ? M(c.contado) : ''],
          ['Diferencia', c.diferencia !== undefined ? M(c.diferencia) : ''],
          ['Observaciones', c.notaCierre || '']
        ]
      },
      {
        nombre: 'Productos vendidos', moneda: [3],
        filas: [['Código', 'Producto', 'Cantidad', 'Importe', 'Unidad']].concat((r.productos || []).map(function (p) {
          return [p.codigo, p.nombre, p.cantidad, p.importe, DB.UNIDADES[p.unidad] || DB.UNIDADES.unidad];
        }))
      },
      {
        nombre: 'Ventas', moneda: [5],
        filas: [['Factura N°', 'Fecha', 'Cliente', 'Método', 'Estado', 'Total']].concat(ventas.map(function (v) {
          return [Ticket.numero(v), U.fmtFecha(v.fecha), v.clienteNombre || 'Consumidor Final', Ticket.nombreMetodo(v.metodo),
            v.anulada ? 'Anulada' : 'Válida', v.total];
        }))
      }
    ]);
  }

  return { mostrar: render, exportarTurno: exportarTurno };
})();
