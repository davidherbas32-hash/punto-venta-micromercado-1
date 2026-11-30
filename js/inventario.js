/* Inventario (solo administrador): historial de ingresos de mercadería y conteo físico (auditoría). */
'use strict';

/** Pone en dos campos de fecha el mes actual (del día 1 a hoy). */
function mesActual(selDesde, selHasta) {
  var hoy = new Date();
  U.$(selDesde).value = U.fechaInput(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  U.$(selHasta).value = U.fechaInput(hoy);
}

/* ---------- Ingreso de mercadería ---------- */
var Ingresos = (function () {
  function e(s) { return U.esc(s); }

  function filtrados() {
    var r = U.rangoDia(U.$('#ing-desde').value, U.$('#ing-hasta').value);
    var q = U.$('#ing-buscar').value.trim().toLowerCase();
    return DB.data.ingresos.filter(function (i) {
      var t = new Date(i.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      if (!q) return true;
      return [i.nombre, i.codigo, i.nota, i.usuarioNombre].some(function (x) { return String(x || '').toLowerCase().indexOf(q) >= 0; });
    }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  }

  function render() {
    var lista = filtrados();
    var tbody = U.$('#ing-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="vacio">No hay ingresos de mercadería en el rango seleccionado.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(function (i) {
        return '<tr><td>' + e(U.fmtFecha(i.fecha)) + '</td>' +
          '<td>' + e(i.nombre) + (i.codigo ? ' <small class="mono">' + e(i.codigo) + '</small>' : '') + '</td>' +
          '<td class="num">' + e(U.fmtCant(i.cantidad)) + '</td>' +
          '<td class="num">' + e(U.fmt(i.costo)) + '</td>' +
          '<td class="num">' + e(U.fmt(i.monto)) + '</td>' +
          '<td>' + e(i.usuarioNombre || '—') + '</td>' +
          '<td>' + e(i.nota || '') + '</td></tr>';
      }).join('');
    }
    var total = U.sum(lista.map(function (i) { return i.monto; }));
    var unidades = U.r3(lista.reduce(function (s, i) { return s + (Number(i.cantidad) || 0); }, 0));
    var productos = {};
    lista.forEach(function (i) { productos[i.productoId || i.nombre] = 1; });
    U.$('#ing-tarjetas').innerHTML =
      '<div class="tarjeta"><span>Período</span><strong>' + e(periodo('#ing-desde', '#ing-hasta')) + '</strong></div>' +
      '<div class="tarjeta"><span>Ingresos registrados</span><strong id="ing-total-cantidad">' + e(lista.length) + '</strong></div>' +
      '<div class="tarjeta"><span>Productos distintos / unidades</span><strong>' + e(Object.keys(productos).length + ' / ' + U.fmtCant(unidades)) + '</strong></div>' +
      '<div class="tarjeta t-ok"><span>Monto total al costo</span><strong id="ing-total-monto">' + e(U.fmt(total)) + '</strong></div>';
    U.$('#ing-resumen').innerHTML = e(lista.length + ' ingreso(s)') + ' · Monto total al costo: <strong>' + e(U.fmt(total)) + '</strong>';
  }

  /** Texto del período elegido ("01/11/2026 al 30/11/2026"). */
  function periodo(selDesde, selHasta) {
    var f = function (v) { return v ? v.split('-').reverse().join('/') : ''; };
    var d = U.$(selDesde).value, h = U.$(selHasta).value;
    if (!d && !h) return 'Todo';
    if (!d) return 'Hasta el ' + f(h);
    if (!h) return 'Desde el ' + f(d);
    return f(d) + ' al ' + f(h);
  }

  function nuevo() {
    var prods = DB.data.productos.slice().sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    if (!prods.length) { U.toast('Primero registre productos.', 'error'); return; }
    U.modal({
      titulo: 'Registrar ingreso de mercadería',
      html: '<form class="form-grid" autocomplete="off">' +
        '<label class="col-2">Buscar producto <input type="search" name="filtro" placeholder="Nombre o código de barras"></label>' +
        '<label class="col-2">Producto * <select name="producto" size="6">' + prods.map(function (p) {
          return '<option value="' + e(p.id) + '">' + e(p.nombre) + (p.codigo ? ' · ' + e(p.codigo) : '') + ' — stock ' + e(U.fmtCant(p.stock)) + '</option>';
        }).join('') + '</select></label>' +
        '<label>Cantidad que ingresa * <input type="text" inputmode="decimal" name="cantidad"></label>' +
        '<label>Costo unitario (precio de compra) <input type="text" inputmode="decimal" name="costo" placeholder="Sin cambio"></label>' +
        '<label class="col-2">Notas (proveedor, factura…) <input type="text" name="nota" maxlength="120"></label>' +
        '<button type="submit" hidden></button></form>',
      alAbrir: function (caja) {
        var f = U.$('form', caja);
        f.filtro.addEventListener('input', function () {
          var q = f.filtro.value.trim().toLowerCase();
          var primero = null;
          U.$$('option', f.producto).forEach(function (o) {
            var ok = !q || o.textContent.toLowerCase().indexOf(q) >= 0;
            o.hidden = !ok;
            if (ok && !primero) primero = o;
          });
          if (primero) f.producto.value = primero.value;
        });
        f.filtro.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { ev.preventDefault(); f.cantidad.focus(); }
        });
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Registrar ingreso', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (!f.producto.value) { U.toast('Elija un producto.', 'error'); return false; }
            try {
              var p = DB.ingresarStock(f.producto.value, f.cantidad.value, f.costo.value, f.nota.value);
              U.toast('Stock actualizado: ' + p.nombre + ' = ' + U.fmtCant(p.stock));
            } catch (err) { U.toast(err.message, 'error'); return false; }
            render();
            App.actualizarEstado();
          }
        }
      ]
    });
  }

  function exportar() {
    var lista = filtrados();
    XLSX.descargar('ingresos-mercaderia-' + (U.$('#ing-desde').value || 'inicio') + '_' + (U.$('#ing-hasta').value || 'hoy'), [{
      nombre: 'Ingresos de mercadería', moneda: [4, 5],
      filas: [['Fecha', 'Código', 'Producto', 'Cantidad', 'Costo unitario', 'Monto', 'Usuario', 'Notas']].concat(lista.map(function (i) {
        return [U.fmtFecha(i.fecha), i.codigo || '', i.nombre, i.cantidad, i.costo, i.monto, i.usuarioNombre || '', i.nota || ''];
      })).concat([['', '', 'TOTAL', '', '', U.sum(lista.map(function (i) { return i.monto; })), '', '']]),
      negritas: [lista.length + 1]
    }]);
  }

  var rangoTocado = false; // El usuario cambió las fechas (si no, siguen al mes actual)

  /** Al entrar: período del mes actual (salvo que el usuario haya elegido otro) y lista cargada. */
  function mostrar() {
    if (!rangoTocado) mesActual('#ing-desde', '#ing-hasta');
    render();
  }

  function actualizar() {
    render();
    U.toast('Ingresos actualizados: ' + periodo('#ing-desde', '#ing-hasta') + '.');
  }

  function iniciar() {
    mesActual('#ing-desde', '#ing-hasta');
    ['#ing-desde', '#ing-hasta'].forEach(function (s) {
      U.$(s).addEventListener('change', function () { rangoTocado = true; render(); });
    });
    U.$('#ing-buscar').addEventListener('input', render);
    U.$('#ing-nuevo').addEventListener('click', nuevo);
    U.$('#ing-excel').addEventListener('click', exportar);
    U.$('#ing-actualizar').addEventListener('click', actualizar);
  }

  return { iniciar: iniciar, mostrar: mostrar, periodo: periodo };
})();

/* ---------- Conteo físico / auditoría de inventario ---------- */
var Auditoria = (function () {
  function e(s) { return U.esc(s); }
  var filtro = { q: '', modo: '' };

  function claseDif(d) { return d === null ? '' : d === 0 ? 'txt-ok' : d > 0 ? 'txt-aviso' : 'txt-peligro'; }
  function txtDif(d) { return d === null ? '—' : (d > 0 ? '+' : '') + U.fmtCant(d); }

  function tarjetas(t, total) {
    return '<div class="tarjetas" id="aud-tarjetas">' +
      '<div class="tarjeta"><span>Productos contados</span><strong>' + e(t.contados + ' / ' + total) + '</strong></div>' +
      '<div class="tarjeta"><span>Con diferencia</span><strong>' + e(t.conDiferencia) + '</strong></div>' +
      '<div class="tarjeta t-peligro"><span>Faltante (' + e(U.fmtCant(t.faltante)) + ' u.)</span><strong>' + e(U.fmt(t.valorFaltante)) + '</strong></div>' +
      '<div class="tarjeta t-aviso"><span>Sobrante (' + e(U.fmtCant(t.sobrante)) + ' u.)</span><strong>' + e(U.fmt(t.valorSobrante)) + '</strong></div>' +
      '<div class="tarjeta"><span>Diferencia neta al costo</span><strong class="' + claseDif(t.valorNeto) + '">' + e(U.fmt(t.valorNeto)) + '</strong></div>' +
      '</div>';
  }

  function cant(n) { return n === null || n === undefined ? '—' : U.fmtCant(n); }

  /** Período del conteo para mostrar ("01/11/2026 al 30/11/2026"); conteos antiguos: su fecha. */
  function periodoTxt(a) {
    var f = function (v) { return String(v || '').split('-').reverse().join('/'); };
    return a.desde ? f(a.desde) + ' al ' + f(a.hasta) : f(a.fecha);
  }

  function filaHtml(f, editable, conRango, conAjustes) {
    return '<tr data-id="' + e(f.productoId) + '" class="' + (f.diferencia ? 'fila-dif' : '') + '">' +
      '<td class="mono">' + e(f.codigo || '—') + '</td>' +
      '<td>' + e(f.nombre) + (f.existe ? '' : ' <span class="badge peligro">eliminado</span>') + '</td>' +
      '<td>' + e(f.ubicacion || '—') + '</td>' +
      (conRango
        ? '<td class="num cruce-calc"' + (f.reconstruido === false ? ' title="No se pudo reconstruir con los movimientos: stock al iniciar el conteo"' : '') + '>' +
          (f.reconstruido === false ? '≈ ' : '') + e(cant(f.inicial)) + '</td>' +
          '<td class="num cruce-calc">+' + e(cant(f.ingresos)) + '</td>' +
          '<td class="num cruce-calc">−' + e(cant(f.vendido)) + '</td>' +
          (conAjustes ? '<td class="num cruce-calc">' + (f.ajustes > 0 ? '+' : '') + e(cant(f.ajustes)) + '</td>' : '')
        : '') +
      '<td class="num"><strong>' + e(U.fmtCant(f.esperado)) + '</strong></td>' +
      '<td class="num">' + (editable
        ? '<input type="text" inputmode="decimal" class="input-cant aud-fisico" value="' + e(f.fisico === null ? '' : U.fmtCant(f.fisico)) + '" aria-label="Cantidad física de ' + e(f.nombre) + '">'
        : e(f.fisico === null ? '—' : U.fmtCant(f.fisico))) + '</td>' +
      '<td class="num ' + claseDif(f.diferencia) + '" data-c="dif">' + e(txtDif(f.diferencia)) + '</td>' +
      '<td class="num">' + e(U.fmt(f.costo)) + '</td>' +
      '<td class="num ' + claseDif(f.valor) + '" data-c="valor">' + e(f.valor === null ? '—' : U.fmt(f.valor)) + '</td></tr>';
  }

  function tablaCruce(filas, editable, id, a) {
    var conRango = !!(a && a.desde);
    var conAjustes = conRango && filas.some(function (f) { return f.ajustes; });
    var columnas = 8 + (conRango ? 3 : 0) + (conAjustes ? 1 : 0);
    return '<div class="tabla-scroll"><table class="tabla compacta" id="' + id + '"><thead><tr>' +
      '<th>Código</th><th>Producto</th><th>Ubicación</th>' +
      (conRango ? '<th class="num">Stock inicial</th><th class="num">+ Ingresos</th><th class="num">− Vendido</th>' +
        (conAjustes ? '<th class="num" title="Ajustes de otros conteos finalizados en el período">± Ajustes</th>' : '') : '') +
      '<th class="num">' + (conRango ? '= ' : '') + 'Stock esperado</th><th class="num">Físico</th>' +
      '<th class="num">Diferencia</th><th class="num">Costo</th><th class="num">Valor dif.</th></tr></thead><tbody>' +
      (filas.length ? filas.map(function (f) { return filaHtml(f, editable, conRango, conAjustes); }).join('')
        : '<tr><td colspan="' + columnas + '" class="vacio">No hay productos que coincidan.</td></tr>') +
      '</tbody></table></div>';
  }

  function filtrar(filas) {
    var q = filtro.q.toLowerCase();
    return filas.filter(function (f) {
      if (filtro.modo === 'pendientes' && f.fisico !== null) return false;
      if (filtro.modo === 'diferencias' && !f.diferencia) return false;
      if (!q) return true;
      return [f.nombre, f.codigo, f.ubicacion, f.categoria].some(function (x) { return String(x || '').toLowerCase().indexOf(q) >= 0; });
    });
  }

  function render() {
    var cont = U.$('#aud-contenido');
    var a = DB.auditoriaEnCurso();
    var html = '';
    if (a) {
      var cr = DB.cruceAuditoria(a);
      html += '<div class="panel">' +
        '<div class="cab-panel"><h2>Conteo en curso <span class="badge aviso" id="aud-periodo">' + (a.desde ? 'del ' : '') + e(periodoTxt(a)) + '</span></h2>' +
        '<div class="acciones">' +
        '<button type="button" class="btn" id="aud-excel">⬇ Exportar cruce (Excel)</button>' +
        '<button type="button" class="btn peligro" id="aud-cancelar">Cancelar conteo</button>' +
        '<button type="button" class="btn primario" id="aud-finalizar">Finalizar y ajustar stock</button>' +
        '</div></div>' +
        '<p class="nota">Iniciado por ' + e(a.usuarioNombre) + ' el ' + e(U.fmtFecha(a.inicio)) + (a.nota ? ' · ' + e(a.nota) : '') +
        '. Escriba la cantidad contada en la columna <strong>Físico</strong> (Enter pasa al siguiente). ' +
        (a.desde ? 'Stock esperado = stock inicial (al empezar el período) + ingresos − vendido (sin anuladas) en el período. ' +
          'El stock inicial se reconstruye con los movimientos registrados; "≈" indica que no se pudo y se usa el stock al iniciar el conteo. '
          : 'El stock esperado es el stock actual del sistema. ') +
        'Al finalizar, el stock de los productos contados se corrige por la diferencia.</p>' +
        '<div id="aud-resumen">' + tarjetas(cr.totales, cr.filas.length) + '</div>' +
        '<div class="barra-filtros">' +
        '<input type="search" id="aud-buscar" placeholder="Buscar producto, código o ubicación" value="' + e(filtro.q) + '">' +
        '<select id="aud-modo"><option value="">Todos</option><option value="pendientes">Sin contar</option>' +
        '<option value="diferencias">Con diferencia</option></select></div>' +
        tablaCruce(filtrar(cr.filas), true, 'aud-tabla', a) + '</div>';
    } else {
      html += '<div class="panel caja-panel"><h2>Iniciar un conteo físico</h2>' +
        '<p>Registra lo que realmente hay en los estantes y lo compara con el stock del sistema. Al finalizar se ajusta el stock ' +
        'y queda guardado el historial con las diferencias en unidades y en valor al costo.</p>' +
        '<form id="aud-iniciar" class="form-linea" autocomplete="off">' +
        '<label>Desde <input type="date" name="desde" value="' + e(U.fechaInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1))) + '"></label>' +
        '<label>Hasta <input type="date" name="hasta" value="' + e(U.fechaInput()) + '"></label>' +
        '<label>Nota <input type="text" name="nota" maxlength="80" placeholder="Ej.: inventario de fin de mes"></label>' +
        '<button type="submit" class="btn primario">Iniciar conteo</button></form></div>';
    }
    var hist = DB.data.auditorias.filter(function (x) { return x.estado !== 'en_curso'; })
      .sort(function (x, y) { return x.inicio < y.inicio ? 1 : -1; });
    html += '<div class="panel"><h2>Historial de conteos</h2>' + (hist.length
      ? '<div class="tabla-scroll"><table class="tabla" id="aud-historial"><thead><tr><th>Período</th><th>Estado</th><th>Responsable</th>' +
        '<th class="num">Contados</th><th class="num">Ajustes</th><th class="num">Faltante</th><th class="num">Sobrante</th>' +
        '<th class="num">Neto</th><th>Acciones</th></tr></thead><tbody>' +
        hist.map(function (x) {
          var t = x.totales || DB.cruceAuditoria(x).totales;
          var fin = x.estado === 'finalizada';
          return '<tr data-id="' + e(x.id) + '"><td>' + e(periodoTxt(x)) + '</td>' +
            '<td>' + (fin ? '<span class="badge ok">Finalizado</span>' : '<span class="badge">Cancelado</span>') + '</td>' +
            '<td>' + e(x.finalizadaPorNombre || x.usuarioNombre) + '</td>' +
            '<td class="num">' + e(t.contados) + '</td><td class="num">' + e(fin ? x.ajustes || 0 : '—') + '</td>' +
            '<td class="num txt-peligro">' + e(U.fmt(t.valorFaltante)) + '</td>' +
            '<td class="num txt-aviso">' + e(U.fmt(t.valorSobrante)) + '</td>' +
            '<td class="num ' + claseDif(t.valorNeto) + '">' + e(U.fmt(t.valorNeto)) + '</td>' +
            '<td class="acciones-fila"><button type="button" class="btn btn-chico" data-acc="ver">Ver cruce</button>' +
            '<button type="button" class="btn btn-chico" data-acc="excel">⬇ Excel</button></td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="vacio">Todavía no hay conteos finalizados.</p>') + '</div>';
    cont.innerHTML = html;
    conectar(a);
  }

  function actualizarFila(a, productoId) {
    var cr = DB.cruceAuditoria(a);
    var f = cr.filas.find(function (x) { return x.productoId === productoId; });
    var tr = U.$('#aud-tabla tr[data-id="' + productoId.replace(/"/g, '') + '"]');
    if (f && tr) {
      var dif = U.$('[data-c="dif"]', tr), val = U.$('[data-c="valor"]', tr);
      dif.textContent = txtDif(f.diferencia);
      dif.className = 'num ' + claseDif(f.diferencia);
      val.textContent = f.valor === null ? '—' : U.fmt(f.valor);
      val.className = 'num ' + claseDif(f.valor);
      tr.classList.toggle('fila-dif', !!f.diferencia);
    }
    U.$('#aud-resumen').innerHTML = tarjetas(cr.totales, cr.filas.length);
  }

  function conectar(a) {
    var fIni = U.$('#aud-iniciar');
    if (fIni) {
      fIni.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try { DB.iniciarAuditoria(fIni.desde.value, fIni.hasta.value, fIni.nota.value); } catch (err) { U.toast(err.message, 'error'); return; }
        filtro = { q: '', modo: '' };
        U.toast('Conteo físico iniciado.');
        render();
      });
    }
    if (a) {
      U.$('#aud-modo').value = filtro.modo;
      conectarTabla(a);
      U.$('#aud-buscar').addEventListener('input', function (ev) {
        filtro.q = ev.target.value;
        var cr = DB.cruceAuditoria(a);
        U.$('#aud-tabla').outerHTML = tablaCruce(filtrar(cr.filas), true, 'aud-tabla', a);
        conectarTabla(a);
      });
      U.$('#aud-modo').addEventListener('change', function (ev) { filtro.modo = ev.target.value; render(); });
      U.$('#aud-excel').addEventListener('click', function () { exportar(a); });
      U.$('#aud-cancelar').addEventListener('click', function () {
        if (!confirm('¿Cancelar el conteo en curso? No se ajustará el stock. Quedará en el historial como cancelado.')) return;
        try { DB.cancelarAuditoria(a.id); } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Conteo cancelado.');
        render();
      });
      U.$('#aud-finalizar').addEventListener('click', function () {
        // Guardar el valor que se esté editando
        var act = document.activeElement;
        if (act && act.classList && act.classList.contains('aud-fisico')) act.dispatchEvent(new Event('change', { bubbles: true }));
        var t = DB.cruceAuditoria(a).totales;
        if (!t.contados) { U.toast('Registre al menos una cantidad contada antes de finalizar.', 'error'); return; }
        if (!confirm('¿Finalizar el conteo y ajustar el stock?\n\n' + t.contados + ' producto(s) contado(s), ' + t.conDiferencia +
          ' con diferencia.\nFaltante: ' + U.fmt(t.valorFaltante) + ' · Sobrante: ' + U.fmt(t.valorSobrante) +
          '\n\nEl stock de los productos contados quedará igual a lo contado. Esta acción no se puede deshacer.')) return;
        var fin;
        try { fin = DB.finalizarAuditoria(a.id); } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Conteo finalizado: ' + fin.ajustes + ' producto(s) ajustado(s).');
        render();
        App.actualizarEstado();
      });
    }
    var hist = U.$('#aud-historial');
    if (hist) {
      hist.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc]');
        if (!b) return;
        var x = DB.auditoria(b.closest('tr').getAttribute('data-id'));
        if (!x) return;
        if (b.getAttribute('data-acc') === 'excel') exportar(x); else ver(x);
      });
    }
  }

  // Tras redibujar solo la tabla (búsqueda), se vuelven a conectar sus eventos
  function conectarTabla(a) {
    var tabla = U.$('#aud-tabla');
    tabla.addEventListener('change', function (ev) {
      if (!ev.target.classList.contains('aud-fisico')) return;
      var id = ev.target.closest('tr').getAttribute('data-id');
      try { DB.registrarConteo(a.id, id, ev.target.value); } catch (err) { U.toast(err.message, 'error'); ev.target.value = ''; return; }
      actualizarFila(a, id);
    });
    tabla.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' || !ev.target.classList.contains('aud-fisico')) return;
      ev.preventDefault();
      var inputs = U.$$('.aud-fisico', tabla);
      var i = inputs.indexOf(ev.target);
      ev.target.dispatchEvent(new Event('change', { bubbles: true }));
      if (inputs[i + 1]) { inputs[i + 1].focus(); inputs[i + 1].select(); }
    });
  }

  function ver(a) {
    var cr = DB.cruceAuditoria(a);
    U.modal({
      titulo: 'Conteo físico ' + (a.desde ? 'del ' : 'del ') + periodoTxt(a) + (a.estado === 'cancelada' ? ' (cancelado)' : ''),
      ancho: '980px',
      html: '<p class="nota">Iniciado por ' + e(a.usuarioNombre) + ' el ' + e(U.fmtFecha(a.inicio)) +
        (a.fin ? ' · ' + (a.estado === 'cancelada' ? 'Cancelado' : 'Finalizado') + ' por ' + e(a.finalizadaPorNombre) + ' el ' + e(U.fmtFecha(a.fin)) : '') +
        (a.nota ? ' · ' + e(a.nota) : '') + '</p>' +
        tarjetas(cr.totales, cr.filas.length) +
        tablaCruce(cr.filas.filter(function (f) { return f.fisico !== null; }), false, 'aud-ver', a),
      botones: [{ texto: 'Cerrar' }, { texto: '⬇ Excel', clase: 'primario', accion: function () { exportar(a); return false; } }]
    });
  }

  /** Exporta el cruce (esperado vs físico) a Excel. */
  function exportar(a) {
    var cr = DB.cruceAuditoria(a);
    var t = cr.totales;
    var rango = !!a.desde;
    XLSX.descargar('conteo-fisico-' + (rango ? a.desde + '_' + a.hasta : a.fecha) + (a.estado === 'en_curso' ? '-en-curso' : ''), [
      {
        nombre: 'Cruce', moneda: rango ? [12, 13] : [7, 8],
        filas: [['Código', 'Producto', 'Categoría', 'Ubicación'].concat(rango ? ['Desde', 'Hasta', 'Stock inicial', 'Ingresos', 'Vendido', 'Ajustes'] : [])
          .concat(['Stock esperado', 'Físico', 'Diferencia (u.)', 'Costo unitario', 'Valor diferencia'])]
          .concat(cr.filas.map(function (f) {
            return [f.codigo, f.nombre, f.categoria, f.ubicacion || '']
              .concat(rango ? [a.desde, a.hasta, f.inicial, f.ingresos, f.vendido, f.ajustes] : [])
              .concat([f.esperado, f.fisico, f.diferencia, f.costo, f.valor]);
          }))
      },
      {
        nombre: 'Resumen',
        filas: [
          ['Concepto', 'Valor'],
          ['Fecha del conteo', a.fecha],
          ['Estado', a.estado === 'en_curso' ? 'En curso' : a.estado === 'finalizada' ? 'Finalizado' : 'Cancelado']
        ].concat(rango ? [['Desde', a.desde], ['Hasta', a.hasta]] : []).concat([
          ['Iniciado por', a.usuarioNombre],
          ['Finalizado por', a.finalizadaPorNombre || ''],
          ['Productos en el conteo', cr.filas.length],
          ['Productos contados', t.contados],
          ['Con diferencia', t.conDiferencia],
          ['Unidades faltantes', t.faltante],
          ['Unidades sobrantes', t.sobrante],
          ['Valor faltante (costo)', XLSX.monto(t.valorFaltante)],
          ['Valor sobrante (costo)', XLSX.monto(t.valorSobrante)],
          ['Diferencia neta (costo)', XLSX.monto(t.valorNeto)]
        ])
      }
    ]);
  }

  function iniciar() { /* La vista se arma al mostrarla */ }

  return { iniciar: iniciar, mostrar: render };
})();
