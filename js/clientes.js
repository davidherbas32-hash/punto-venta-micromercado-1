/* Clientes y créditos (solo administrador): alta, edición, abonos y deudas. */
'use strict';

var Clientes = (function () {
  function e(s) { return U.esc(s); }
  var NOMBRES_CAT = { regular: 'Regular', frecuente: 'Frecuente', mayorista: 'Mayorista' };

  function filtrados() {
    var q = U.$('#cli-buscar').value.trim().toLowerCase();
    var cat = U.$('#cli-categoria').value;
    var deuda = U.$('#cli-deuda').checked;
    return DB.data.clientes.filter(function (c) {
      if (cat && c.categoria !== cat) return false;
      if (deuda && !(c.creditoUsado > 0)) return false;
      if (!q) return true;
      return [c.nombre, c.apellido, c.documento, c.telefono].some(function (x) { return String(x || '').toLowerCase().indexOf(q) >= 0; });
    }).sort(function (a, b) {
      if (a.activo !== b.activo) return a.activo ? -1 : 1;
      return DB.nombreCliente(a).localeCompare(DB.nombreCliente(b), 'es');
    });
  }

  function render() {
    var lista = filtrados();
    var todos = DB.data.clientes;
    var deudores = todos.filter(function (c) { return c.creditoUsado > 0; });
    var deudaTotal = U.sum(deudores.map(function (c) { return c.creditoUsado; }));
    U.$('#cli-tarjetas').innerHTML =
      '<div class="tarjeta"><span>Clientes registrados</span><strong>' + e(todos.length) + '</strong></div>' +
      '<div class="tarjeta t-aviso"><span>Clientes con deuda</span><strong>' + e(deudores.length) + '</strong></div>' +
      '<div class="tarjeta t-peligro" id="cli-deuda-total"><span>Deuda total por cobrar</span><strong>' + e(U.fmt(deudaTotal)) + '</strong></div>';
    var tbody = U.$('#cli-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="vacio">No hay clientes que coincidan.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(function (c) {
        return '<tr class="' + (c.activo ? '' : 'fila-inactiva') + '" data-id="' + e(c.id) + '">' +
          '<td><strong>' + e(DB.nombreCliente(c)) + '</strong>' + (c.telefono ? '<br><small>' + e(c.telefono) + '</small>' : '') + '</td>' +
          '<td class="mono">' + e(c.documento) + '</td>' +
          '<td><span class="badge cat-' + e(c.categoria) + '">' + e(NOMBRES_CAT[c.categoria] || c.categoria) + '</span></td>' +
          '<td class="num">' + e(U.fmt(c.limiteCredito)) + '</td>' +
          '<td class="num ' + (c.creditoUsado > 0 ? 'txt-peligro' : '') + '">' + e(U.fmt(c.creditoUsado)) + '</td>' +
          '<td class="num">' + e(U.fmt(DB.creditoDisponible(c))) + '</td>' +
          '<td>' + (c.activo ? '<span class="badge ok">Activo</span>' : '<span class="badge peligro">Inactivo</span>') + '</td>' +
          '<td class="acciones-fila">' +
          (c.creditoUsado > 0 ? '<button type="button" class="btn btn-chico primario" data-acc="abono">Abonar</button>' : '') +
          '<button type="button" class="btn btn-chico" data-acc="cuenta">Cuenta</button>' +
          '<button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
          '<button type="button" class="btn btn-chico" data-acc="activo">' + (c.activo ? 'Desactivar' : 'Activar') + '</button>' +
          (c.creditoUsado > 0 ? '' : '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>') +
          '</td></tr>';
      }).join('');
    }
    var abonos = DB.data.abonos.slice().sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; }).slice(0, 15);
    U.$('#cli-abonos').innerHTML = abonos.length
      ? '<div class="tabla-scroll"><table class="tabla compacta" id="cli-abonos-tabla"><thead><tr><th>Fecha</th><th>Cliente</th><th>Método</th>' +
        '<th class="num">Monto</th><th class="num">Saldo después</th><th>Registrado por</th><th>Nota</th></tr></thead><tbody>' +
        abonos.map(function (a) {
          return '<tr><td>' + e(U.fmtFecha(a.fecha)) + '</td><td>' + e(a.clienteNombre) + '</td><td>' + e(Ticket.nombreMetodo(a.metodo)) + '</td>' +
            '<td class="num txt-ok">' + e(U.fmt(a.monto)) + '</td><td class="num">' + e(U.fmt(a.saldo)) + '</td>' +
            '<td>' + e(a.usuarioNombre || '—') + '</td><td>' + e(a.nota || '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="vacio">Todavía no hay abonos registrados.</p>';
  }

  function abrirFormulario(id) {
    var c = id ? DB.cliente(id) : null;
    var v = c || { nombre: '', apellido: '', documento: '', telefono: '', limiteCredito: 0, categoria: 'regular' };
    U.modal({
      titulo: c ? 'Editar cliente' : 'Nuevo cliente',
      html: '<form class="form-grid" autocomplete="off">' +
        '<label>Nombre * <input type="text" name="nombre" maxlength="60" value="' + e(v.nombre) + '"></label>' +
        '<label>Apellido <input type="text" name="apellido" maxlength="60" value="' + e(v.apellido) + '"></label>' +
        '<label>Cédula / NIT * <input type="text" name="documento" maxlength="30" value="' + e(v.documento) + '"></label>' +
        '<label>Teléfono <input type="text" name="telefono" maxlength="30" value="' + e(v.telefono || '') + '"></label>' +
        '<label>Límite de crédito (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="limite" value="' + e(v.limiteCredito) + '"></label>' +
        '<label>Categoría <select name="categoria">' + DB.CATEGORIAS_CLIENTE.map(function (k) {
          return '<option value="' + k + '"' + (v.categoria === k ? ' selected' : '') + '>' + NOMBRES_CAT[k] + '</option>';
        }).join('') + '</select></label>' +
        (c ? '<p class="col-2 nota">Crédito usado (deuda actual): <strong>' + e(U.fmt(c.creditoUsado)) +
          '</strong>. Se reduce registrando abonos.</p>' : '<p class="col-2 nota">Con límite 0 el cliente no puede comprar a crédito.</p>') +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            try {
              DB.guardarCliente({
                id: c ? c.id : null, nombre: f.nombre.value, apellido: f.apellido.value, documento: f.documento.value,
                telefono: f.telefono.value, limiteCredito: f.limite.value, categoria: f.categoria.value
              });
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast(c ? 'Cliente actualizado.' : 'Cliente registrado.');
            render();
          }
        }
      ]
    });
  }

  function abonar(id) {
    var c = DB.cliente(id);
    if (!c) return;
    U.modal({
      titulo: 'Registrar abono de ' + DB.nombreCliente(c),
      ancho: '460px',
      html: '<form autocomplete="off"><p>Deuda actual: <strong class="txt-peligro">' + e(U.fmt(c.creditoUsado)) + '</strong></p>' +
        '<label>Monto del abono * <input type="text" inputmode="decimal" name="monto"></label>' +
        '<label>Método <select name="metodo"><option value="efectivo">Efectivo</option><option value="qr">QR</option>' +
        '<option value="tarjeta">Tarjeta</option></select></label>' +
        '<label>Nota <input type="text" name="nota" maxlength="120"></label>' +
        '<button type="button" class="btn btn-chico" id="abono-total">Pagar todo (' + e(U.fmt(c.creditoUsado)) + ')</button>' +
        '<button type="submit" hidden></button></form>',
      alAbrir: function (caja) {
        U.$('#abono-total', caja).addEventListener('click', function () { U.$('form', caja).monto.value = c.creditoUsado.toFixed(2); });
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Registrar abono', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            var a;
            try { a = DB.registrarAbono(c.id, f.monto.value, f.metodo.value, f.nota.value); } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast('Abono registrado. Saldo pendiente: ' + U.fmt(a.saldo));
            render();
          }
        }
      ]
    });
  }

  /** Estado de cuenta: ventas a crédito y abonos del cliente. */
  function cuenta(id) {
    var c = DB.cliente(id);
    if (!c) return;
    var mov = DB.data.ventas.filter(function (v) { return v.clienteId === c.id && v.metodo === 'credito'; }).map(function (v) {
      return { fecha: v.fecha, detalle: 'Factura N° ' + Ticket.numero(v) + (v.anulada ? ' (anulada)' : ''), cargo: v.anulada ? 0 : v.total, abono: 0 };
    }).concat(DB.data.abonos.filter(function (a) { return a.clienteId === c.id; }).map(function (a) {
      return { fecha: a.fecha, detalle: 'Abono (' + Ticket.nombreMetodo(a.metodo) + ')' + (a.nota ? ' · ' + a.nota : ''), cargo: 0, abono: a.monto };
    })).sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
    var compras = DB.data.ventas.filter(function (v) { return v.clienteId === c.id && !v.anulada; });
    U.modal({
      titulo: 'Cuenta de ' + DB.nombreCliente(c),
      ancho: '680px',
      html: '<p>Cédula/NIT: <strong>' + e(c.documento) + '</strong> · Categoría: ' + e(NOMBRES_CAT[c.categoria]) +
        ' · Compras: ' + e(compras.length) + ' por ' + e(U.fmt(U.sum(compras.map(function (v) { return v.total; })))) + '</p>' +
        '<div class="tarjetas"><div class="tarjeta"><span>Límite</span><strong>' + e(U.fmt(c.limiteCredito)) + '</strong></div>' +
        '<div class="tarjeta t-peligro"><span>Deuda</span><strong>' + e(U.fmt(c.creditoUsado)) + '</strong></div>' +
        '<div class="tarjeta t-ok"><span>Disponible</span><strong>' + e(U.fmt(DB.creditoDisponible(c))) + '</strong></div></div>' +
        (mov.length ? '<table class="tabla compacta"><thead><tr><th>Fecha</th><th>Detalle</th><th class="num">Cargo</th><th class="num">Abono</th></tr></thead><tbody>' +
          mov.map(function (m) {
            return '<tr><td>' + e(U.fmtFecha(m.fecha)) + '</td><td>' + e(m.detalle) + '</td><td class="num">' + (m.cargo ? e(U.fmt(m.cargo)) : '') +
              '</td><td class="num txt-ok">' + (m.abono ? e(U.fmt(m.abono)) : '') + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="vacio">Sin compras a crédito.</p>'),
      botones: [{ texto: 'Cerrar' }]
    });
  }

  function exportar() {
    var lista = filtrados();
    XLSX.descargar('clientes-' + U.fechaInput(), [
      {
        nombre: 'Clientes', moneda: [6, 7, 8],
        filas: [['Nombre', 'Apellido', 'Cédula / NIT', 'Teléfono', 'Categoría', 'Estado', 'Límite de crédito', 'Deuda', 'Disponible']]
          .concat(lista.map(function (c) {
            return [c.nombre, c.apellido, c.documento, c.telefono || '', NOMBRES_CAT[c.categoria], c.activo ? 'Activo' : 'Inactivo',
              c.limiteCredito, c.creditoUsado, DB.creditoDisponible(c)];
          }))
      },
      {
        nombre: 'Deudas', moneda: [2],
        filas: [['Cliente', 'Cédula / NIT', 'Deuda']].concat(DB.data.clientes.filter(function (c) { return c.creditoUsado > 0; })
          .sort(function (a, b) { return b.creditoUsado - a.creditoUsado; })
          .map(function (c) { return [DB.nombreCliente(c), c.documento, c.creditoUsado]; }))
      },
      {
        nombre: 'Abonos', moneda: [3, 4],
        filas: [['Fecha', 'Cliente', 'Método', 'Monto', 'Saldo después', 'Registrado por', 'Nota']].concat(DB.data.abonos.map(function (a) {
          return [U.fmtFecha(a.fecha), a.clienteNombre, Ticket.nombreMetodo(a.metodo), a.monto, a.saldo, a.usuarioNombre || '', a.nota || ''];
        }))
      }
    ]);
  }

  function iniciar() {
    U.$('#cli-nuevo').addEventListener('click', function () { abrirFormulario(null); });
    U.$('#cli-excel').addEventListener('click', exportar);
    U.$('#cli-buscar').addEventListener('input', render);
    U.$('#cli-categoria').addEventListener('change', render);
    U.$('#cli-deuda').addEventListener('change', render);
    U.$('#cli-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var c = DB.cliente(b.closest('tr').getAttribute('data-id'));
      if (!c) return;
      var acc = b.getAttribute('data-acc');
      if (acc === 'editar') abrirFormulario(c.id);
      else if (acc === 'abono') abonar(c.id);
      else if (acc === 'cuenta') cuenta(c.id);
      else if (acc === 'activo') {
        try {
          DB.guardarCliente(Object.assign({}, c, { activo: !c.activo }));
        } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast(c.activo ? 'Cliente activado.' : 'Cliente desactivado.');
        render();
      } else if (acc === 'eliminar') {
        if (!confirm('¿Eliminar al cliente "' + DB.nombreCliente(c) + '"? Sus ventas anteriores conservan el nombre.')) return;
        try { DB.eliminarCliente(c.id); } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Cliente eliminado.');
        render();
      }
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
