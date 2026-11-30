/* Otros ingresos y egresos de caja (solo administrador). */
'use strict';

var Movimientos = (function () {
  function e(s) { return U.esc(s); }

  function filtrados() {
    var r = U.rangoDia(U.$('#mov-desde').value, U.$('#mov-hasta').value);
    var tipo = U.$('#mov-tipo').value;
    return DB.data.movimientos.filter(function (m) {
      var t = new Date(m.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      return !tipo || m.tipo === tipo;
    }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  }

  function totales(lista) {
    var ing = U.sum(lista.filter(function (m) { return m.tipo === 'ingreso'; }).map(function (m) { return m.monto; }));
    var egr = U.sum(lista.filter(function (m) { return m.tipo === 'egreso'; }).map(function (m) { return m.monto; }));
    return { ingresos: ing, egresos: egr, saldo: U.sub(ing, egr) };
  }

  function render() {
    var lista = filtrados();
    var t = totales(lista);
    U.$('#mov-tarjetas').innerHTML =
      '<div class="tarjeta t-ok" id="mov-total-ingresos"><span>Otros ingresos</span><strong>' + e(U.fmt(t.ingresos)) + '</strong></div>' +
      '<div class="tarjeta t-peligro" id="mov-total-egresos"><span>Egresos</span><strong>' + e(U.fmt(t.egresos)) + '</strong></div>' +
      '<div class="tarjeta"><span>Saldo del período</span><strong>' + e(U.fmt(t.saldo)) + '</strong></div>';
    U.$('#mov-periodo').textContent = 'Período: ' + Ingresos.periodo('#mov-desde', '#mov-hasta') + ' · ' + lista.length + ' movimiento(s).';
    var tbody = U.$('#mov-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="vacio">No hay movimientos en el rango seleccionado.</td></tr>';
      return;
    }
    tbody.innerHTML = lista.map(function (m) {
      var caja = m.cajaId ? DB.caja(m.cajaId) : null;
      var borrable = !caja || caja.estado !== 'cerrada';
      return '<tr data-id="' + e(m.id) + '"><td>' + e(U.fmtFecha(m.fecha)) + '</td>' +
        '<td>' + (m.tipo === 'ingreso' ? '<span class="badge ok">Ingreso</span>' : '<span class="badge peligro">Egreso</span>') + '</td>' +
        '<td>' + e(m.concepto) + '</td>' +
        '<td>' + e(Ticket.nombreMetodo(m.metodo)) + '</td>' +
        '<td>' + e(m.cajaId ? 'Caja de ' + (m.cajaNombre || '—') : '—') + '</td>' +
        '<td class="num ' + (m.tipo === 'ingreso' ? 'txt-ok' : 'txt-peligro') + '">' + (m.tipo === 'egreso' ? '-' : '') + e(U.fmt(m.monto)) + '</td>' +
        '<td>' + e(m.usuarioNombre || '—') + '</td>' +
        '<td>' + e(m.notas || '') + '</td>' +
        '<td>' + (borrable ? '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>' : '') + '</td></tr>';
    }).join('');
  }

  function nuevo() {
    var abiertas = DB.cajasAbiertas();
    U.modal({
      titulo: 'Nuevo ingreso / egreso de caja',
      html: '<form class="form-grid" autocomplete="off">' +
        '<label>Tipo <select name="tipo"><option value="egreso">Egreso (salida de dinero)</option>' +
        '<option value="ingreso">Ingreso (entrada de dinero)</option></select></label>' +
        '<label>Monto * <input type="text" inputmode="decimal" name="monto"></label>' +
        '<label class="col-2">Concepto * <input type="text" name="concepto" maxlength="80" placeholder="Ej.: pago de luz, compra de bolsas, aporte de cambio"></label>' +
        '<label>Fecha <input type="date" name="fecha" value="' + e(U.fechaInput()) + '"></label>' +
        '<label>Método <select name="metodo"><option value="efectivo">Efectivo</option><option value="qr">QR</option>' +
        '<option value="tarjeta">Tarjeta</option></select></label>' +
        '<label class="col-2">Caja (opcional, solo efectivo) <select name="caja"><option value="">— Ninguna —</option>' +
        abiertas.map(function (c) {
          return '<option value="' + e(c.id) + '">Caja abierta de ' + e(c.usuarioNombre || '(sin usuario)') + '</option>';
        }).join('') + '</select></label>' +
        '<label class="col-2">Notas <input type="text" name="notas" maxlength="120"></label>' +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Registrar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            try {
              DB.registrarMovimiento({
                tipo: f.tipo.value, monto: f.monto.value, concepto: f.concepto.value, fecha: f.fecha.value,
                metodo: f.metodo.value, cajaId: f.caja.value || null, notas: f.notas.value
              });
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast('Movimiento registrado.');
            render();
          }
        }
      ]
    });
  }

  function exportar() {
    var lista = filtrados();
    var t = totales(lista);
    XLSX.descargar('ingresos-egresos-' + (U.$('#mov-desde').value || 'inicio') + '_' + (U.$('#mov-hasta').value || 'hoy'), [{
      nombre: 'Movimientos', moneda: [3],
      filas: [['Fecha', 'Tipo', 'Concepto', 'Monto', 'Método', 'Caja', 'Registrado por', 'Notas']].concat(lista.map(function (m) {
        return [U.fmtFecha(m.fecha), m.tipo === 'ingreso' ? 'Ingreso' : 'Egreso', m.concepto, m.tipo === 'egreso' ? -m.monto : m.monto,
          Ticket.nombreMetodo(m.metodo), m.cajaNombre || '', m.usuarioNombre || '', m.notas || ''];
      })).concat([
        ['', '', 'Total ingresos', t.ingresos],
        ['', '', 'Total egresos', -t.egresos],
        ['', '', 'Saldo', t.saldo]
      ]),
      negritas: [lista.length + 1, lista.length + 2, lista.length + 3]
    }]);
  }

  var rangoTocado = false; // El usuario cambió las fechas (si no, siguen al mes actual)

  /** Al entrar: período del mes actual (salvo que el usuario haya elegido otro) y lista cargada. */
  function mostrar() {
    if (!rangoTocado) mesActual('#mov-desde', '#mov-hasta');
    render();
  }

  function iniciar() {
    mesActual('#mov-desde', '#mov-hasta');
    ['#mov-desde', '#mov-hasta'].forEach(function (s) {
      U.$(s).addEventListener('change', function () { rangoTocado = true; render(); });
    });
    U.$('#mov-tipo').addEventListener('change', render);
    U.$('#mov-actualizar').addEventListener('click', function () {
      render();
      U.toast('Ingresos y egresos actualizados: ' + Ingresos.periodo('#mov-desde', '#mov-hasta') + '.');
    });
    U.$('#mov-nuevo').addEventListener('click', nuevo);
    U.$('#mov-excel').addEventListener('click', exportar);
    U.$('#mov-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc="eliminar"]');
      if (!b) return;
      if (!confirm('¿Eliminar este movimiento?')) return;
      try { DB.eliminarMovimiento(b.closest('tr').getAttribute('data-id')); } catch (err) { U.toast(err.message, 'error'); return; }
      U.toast('Movimiento eliminado.');
      render();
    });
  }

  return { iniciar: iniciar, mostrar: mostrar, totales: totales };
})();
