/* Empleados y asistencia (solo administrador): alta, edición, asistencia diaria y resumen mensual. */
'use strict';

var Empleados = (function () {
  function e(s) { return U.esc(s); }
  var pestana = 'lista';
  var fechaDia = '';
  var mes = '';
  var ESTADOS = [
    ['presente', 'Presente', '✅'], ['tardanza', 'Tardanza', '⏰'], ['permiso', 'Permiso', '📝'], ['falta', 'Falta', '❌']
  ];
  var NOMBRE_ESTADO = { presente: 'Presente', tardanza: 'Tardanza', permiso: 'Permiso', falta: 'Falta' };

  function nombre(emp) { return (emp.nombre + ' ' + (emp.apellido || '')).trim(); }

  function ordenados(soloActivos) {
    return DB.data.empleados.filter(function (x) { return !soloActivos || x.activo; }).sort(function (a, b) {
      if (a.activo !== b.activo) return a.activo ? -1 : 1;
      return nombre(a).localeCompare(nombre(b), 'es');
    });
  }

  function render() {
    U.$$('#emp-pestanas [data-tab]').forEach(function (b) { b.classList.toggle('activo', b.getAttribute('data-tab') === pestana); });
    var cont = U.$('#emp-contenido');
    if (pestana === 'dia') cont.innerHTML = htmlDia();
    else if (pestana === 'mes') cont.innerHTML = htmlMes();
    else cont.innerHTML = htmlLista();
  }

  function htmlLista() {
    var lista = ordenados(false);
    return '<div class="panel"><div class="cab-panel"><h2>Empleados</h2><div class="acciones">' +
      '<button type="button" class="btn primario" id="emp-nuevo">+ Nuevo empleado</button></div></div>' +
      '<div class="tabla-scroll"><table class="tabla" id="emp-tabla"><thead><tr><th>Nombre</th><th>Cédula</th><th>Puesto</th>' +
      '<th class="num">Salario base</th><th>Fecha de ingreso</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>' +
      (lista.length ? lista.map(function (x) {
        return '<tr class="' + (x.activo ? '' : 'fila-inactiva') + '" data-id="' + e(x.id) + '">' +
          '<td><strong>' + e(nombre(x)) + '</strong></td><td class="mono">' + e(x.cedula) + '</td><td>' + e(x.puesto || '—') + '</td>' +
          '<td class="num">' + e(U.fmt(x.salarioBase)) + '</td>' +
          '<td>' + e(x.fechaIngreso ? U.fmtFecha(x.fechaIngreso + 'T00:00:00').slice(0, 10) : '—') + '</td>' +
          '<td>' + (x.activo ? '<span class="badge ok">Activo</span>' : '<span class="badge peligro">Inactivo</span>') + '</td>' +
          '<td class="acciones-fila"><button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
          '<button type="button" class="btn btn-chico" data-acc="activo">' + (x.activo ? 'Desactivar' : 'Activar') + '</button>' +
          '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button></td></tr>';
      }).join('') : '<tr><td colspan="7" class="vacio">Todavía no hay empleados registrados.</td></tr>') +
      '</tbody></table></div></div>';
  }

  function htmlDia() {
    var lista = ordenados(true);
    var marcados = lista.filter(function (x) { return DB.asistencia(x.id, fechaDia); }).length;
    return '<div class="panel"><div class="cab-panel"><h2>Asistencia del día</h2>' +
      '<div class="barra-filtros"><label>Fecha <input type="date" id="asis-fecha" value="' + e(fechaDia) + '"></label>' +
      '<button type="button" class="btn btn-chico" id="asis-todos">Marcar pendientes como Presente</button></div></div>' +
      '<p class="nota">' + e(marcados + ' de ' + lista.length) + ' empleados marcados. Cada empleado tiene una sola marca por día; ' +
      'al elegir otra opción se reemplaza.</p>' +
      '<div class="tabla-scroll"><table class="tabla" id="asis-tabla"><thead><tr><th>Empleado</th><th>Puesto</th><th>Asistencia</th></tr></thead><tbody>' +
      (lista.length ? lista.map(function (x) {
        var a = DB.asistencia(x.id, fechaDia);
        return '<tr data-id="' + e(x.id) + '"><td><strong>' + e(nombre(x)) + '</strong></td><td>' + e(x.puesto || '—') + '</td>' +
          '<td><div class="asis-opciones" role="radiogroup">' + ESTADOS.map(function (s) {
            var act = a && a.estado === s[0];
            return '<button type="button" class="chip asis-' + s[0] + (act ? ' activo' : '') + '" data-estado="' + s[0] + '" aria-checked="' + act + '">' +
              s[2] + ' ' + s[1] + '</button>';
          }).join('') + (a ? '<button type="button" class="chip" data-estado="" title="Quitar la marca">↺</button>' : '') +
          '</div></td></tr>';
      }).join('') : '<tr><td colspan="3" class="vacio">No hay empleados activos.</td></tr>') +
      '</tbody></table></div></div>';
  }

  function htmlMes() {
    var res = DB.resumenAsistencia(mes).filter(function (r) { return r.empleado.activo || r.total; });
    return '<div class="panel"><div class="cab-panel"><h2>Resumen mensual de asistencia</h2>' +
      '<div class="barra-filtros"><label>Mes <input type="month" id="asis-mes" value="' + e(mes) + '"></label>' +
      '<button type="button" class="btn btn-chico" id="asis-excel">⬇ Excel</button></div></div>' +
      '<div class="tabla-scroll"><table class="tabla" id="asis-resumen"><thead><tr><th>Empleado</th><th>Puesto</th>' +
      '<th class="num">Presente</th><th class="num">Tardanza</th><th class="num">Permiso</th><th class="num">Falta</th>' +
      '<th class="num">Días marcados</th></tr></thead><tbody>' +
      (res.length ? res.map(function (r) {
        return '<tr><td>' + e(nombre(r.empleado)) + '</td><td>' + e(r.empleado.puesto || '—') + '</td>' +
          '<td class="num txt-ok">' + e(r.presente) + '</td><td class="num txt-aviso">' + e(r.tardanza) + '</td>' +
          '<td class="num">' + e(r.permiso) + '</td><td class="num txt-peligro">' + e(r.falta) + '</td>' +
          '<td class="num"><strong>' + e(r.total) + '</strong></td></tr>';
      }).join('') : '<tr><td colspan="7" class="vacio">No hay empleados.</td></tr>') +
      '</tbody></table></div></div>';
  }

  function abrirFormulario(id) {
    var x = id ? DB.empleado(id) : null;
    var v = x || { nombre: '', apellido: '', cedula: '', puesto: '', salarioBase: '', fechaIngreso: U.fechaInput() };
    U.modal({
      titulo: x ? 'Editar empleado' : 'Nuevo empleado',
      html: '<form class="form-grid" autocomplete="off">' +
        '<label>Nombre * <input type="text" name="nombre" maxlength="60" value="' + e(v.nombre) + '"></label>' +
        '<label>Apellido <input type="text" name="apellido" maxlength="60" value="' + e(v.apellido) + '"></label>' +
        '<label>Cédula * <input type="text" name="cedula" maxlength="30" value="' + e(v.cedula) + '"></label>' +
        '<label>Puesto <input type="text" name="puesto" maxlength="40" placeholder="Cajera, reponedor…" value="' + e(v.puesto) + '"></label>' +
        '<label>Salario base (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="salario" value="' + e(v.salarioBase) + '"></label>' +
        '<label>Fecha de ingreso <input type="date" name="fechaIngreso" value="' + e(v.fechaIngreso) + '"></label>' +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            try {
              DB.guardarEmpleado({
                id: x ? x.id : null, nombre: f.nombre.value, apellido: f.apellido.value, cedula: f.cedula.value,
                puesto: f.puesto.value, salarioBase: f.salario.value, fechaIngreso: f.fechaIngreso.value
              });
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast(x ? 'Empleado actualizado.' : 'Empleado registrado.');
            render();
          }
        }
      ]
    });
  }

  function exportarMes() {
    var res = DB.resumenAsistencia(mes);
    var detalle = DB.data.asistencias.filter(function (a) { return a.fecha.slice(0, 7) === mes; })
      .sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
    XLSX.descargar('asistencia-' + mes, [
      {
        nombre: 'Resumen ' + mes,
        filas: [['Empleado', 'Cédula', 'Puesto', 'Presente', 'Tardanza', 'Permiso', 'Falta', 'Días marcados']].concat(res.map(function (r) {
          return [nombre(r.empleado), r.empleado.cedula, r.empleado.puesto || '', r.presente, r.tardanza, r.permiso, r.falta, r.total];
        }))
      },
      {
        nombre: 'Detalle',
        filas: [['Fecha', 'Empleado', 'Asistencia', 'Marcado por']].concat(detalle.map(function (a) {
          var emp = DB.empleado(a.empleadoId);
          return [a.fecha, emp ? nombre(emp) : '(eliminado)', NOMBRE_ESTADO[a.estado] || a.estado, a.usuarioNombre || ''];
        }))
      }
    ]);
  }

  function iniciar() {
    fechaDia = U.fechaInput();
    mes = fechaDia.slice(0, 7);
    U.$('#emp-pestanas').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-tab]');
      if (!b) return;
      pestana = b.getAttribute('data-tab');
      render();
    });
    var cont = U.$('#emp-contenido');
    cont.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('#emp-nuevo')) { abrirFormulario(null); return; }
      if (t.closest('#asis-excel')) { exportarMes(); return; }
      if (t.closest('#asis-todos')) {
        try {
          ordenados(true).forEach(function (x) { if (!DB.asistencia(x.id, fechaDia)) DB.marcarAsistencia(x.id, fechaDia, 'presente'); });
        } catch (err) { U.toast(err.message, 'error'); }
        render();
        return;
      }
      var est = t.closest('[data-estado]');
      if (est) {
        try { DB.marcarAsistencia(est.closest('tr').getAttribute('data-id'), fechaDia, est.getAttribute('data-estado')); } catch (err) { U.toast(err.message, 'error'); return; }
        render();
        return;
      }
      var b = t.closest('#emp-tabla [data-acc]');
      if (!b) return;
      var x = DB.empleado(b.closest('tr').getAttribute('data-id'));
      if (!x) return;
      var acc = b.getAttribute('data-acc');
      if (acc === 'editar') { abrirFormulario(x.id); return; }
      try {
        if (acc === 'activo') {
          DB.guardarEmpleado(Object.assign({}, x, { activo: !x.activo }));
          U.toast(x.activo ? 'Empleado activado.' : 'Empleado desactivado.');
        } else if (acc === 'eliminar') {
          if (!confirm('¿Eliminar a "' + nombre(x) + '" y todo su registro de asistencia? Si solo dejó de trabajar, mejor desactívelo.')) return;
          DB.eliminarEmpleado(x.id);
          U.toast('Empleado eliminado.');
        }
      } catch (err) { U.toast(err.message, 'error'); return; }
      render();
    });
    cont.addEventListener('change', function (ev) {
      if (ev.target.id === 'asis-fecha') { fechaDia = ev.target.value || U.fechaInput(); render(); }
      else if (ev.target.id === 'asis-mes') { mes = ev.target.value || U.fechaInput().slice(0, 7); render(); }
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
