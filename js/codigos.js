/* Asignar códigos de barras (solo administrador): para los productos con código manual (p. ej. los importados de
   MICROMARK PRO con códigos escritos a mano como "A12", "ARROZ1" o "001") o con código interno (G0001…).
   - Escanear primero: si el código ya es de un producto se avisa "Ya asignado a X"; si es nuevo se pregunta
     "¿De qué producto es este código?" con un buscador por nombre (↑ ↓ Enter / clic) y se asigna.
   - Producto primero: en la lista "Productos sin código de barras" se pulsa "Asignar" y el siguiente escaneo es de él.
   - El código anterior queda como código alterno (DB.asignarCodigoBarras): se sigue encontrando en la caja, el lector,
     el teléfono, el ingreso y el conteo. "Deshacer último" revierte la última asignación.
   Recibe los escaneos del lector USB (Lector) y del teléfono del administrador (Telefono) con esta pantalla abierta. */
'use strict';

var Codigos = (function () {
  var MAX_RESULTADOS = 15;
  var pendiente = null;    // Código escaneado que no es de ningún producto (esperando elegir el producto)
  var objetivoId = null;   // Producto elegido con "Asignar" (el siguiente escaneo es su código)
  var resultados = [];
  var marcada = 0;
  var pila = [];           // Asignaciones de esta sesión para "Deshacer último": { registroId, nombre, codigo, anterior }
  var ultimo = null;       // Último resultado (para el teléfono): { estado, codigo, nombre, texto }
  var resaltar = null;     // Producto a resaltar en la lista
  var tResaltar = null;

  function e(s) { return U.esc(s); }
  function sinAcentos(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function visible() { return App.vistaActual() === 'codigos' && !U.$('#app').hidden; }
  function sinBarras(p) { return !DB.tieneCodigoDeBarras(p); }

  /* ---------- Mensajes ---------- */
  function mensaje(texto, clase) {
    var el = U.$('#cod-resultado');
    el.hidden = !texto;
    el.className = 'cod-resultado' + (clase ? ' ' + clase : '');
    el.textContent = texto || '';
  }

  function recordar(estado, codigo, p, texto) {
    ultimo = { estado: estado, codigo: String(codigo || '').slice(0, 64), nombre: p ? String(p.nombre).slice(0, 60) : '', texto: String(texto || '').slice(0, 200) };
    if (window.Telefono) Telefono.cambio();
  }

  /* ---------- Lista "Productos sin código de barras" ---------- */
  function lista() {
    var q = sinAcentos(U.$('#cod-buscar').value.trim());
    var todos = U.$('#cod-todos').checked;
    return DB.productosActivos().filter(function (p) {
      if (!todos && sinBarras(p) === false && p.id !== objetivoId) return false;
      if (!q) return true;
      return sinAcentos(p.nombre).indexOf(q) >= 0 || DB.codigoContiene(p, q);
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }

  function contar() {
    var activos = DB.productosActivos();
    var faltan = activos.filter(sinBarras).length;
    return { faltan: faltan, total: activos.length };
  }

  function renderTabla() {
    var filas = lista();
    var tbody = U.$('#cod-tabla tbody');
    var todos = U.$('#cod-todos').checked;
    if (!filas.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="vacio">' + (todos || U.$('#cod-buscar').value.trim()
        ? 'No hay productos que coincidan.' : '¡Todos los productos tienen código de barras!') + '</td></tr>';
    } else {
      tbody.innerHTML = filas.map(function (p) {
        var clase = p.id === objetivoId ? 'fila-objetivo' : p.id === resaltar ? 'fila-resaltada' : '';
        return '<tr data-id="' + e(p.id) + '" class="' + clase + '">' +
          '<td class="mono">' + e(p.codigo || '—') + (p.codigoInterno ? ' <small class="badge">interno</small>' : '') +
          (sinBarras(p) ? '' : ' <small class="badge ok" title="Ya tiene código de barras">con código</small>') + '</td>' +
          '<td>' + e(p.nombre) + '</td>' +
          '<td>' + e(p.categoria) + '</td>' +
          '<td class="mono">' + e((p.codigosAlternos || []).join(', ') || '—') + '</td>' +
          '<td class="acciones-fila"><button type="button" class="btn btn-chico' + (p.id === objetivoId ? ' primario' : '') + '" data-acc="asignar">' +
          (p.id === objetivoId ? 'Elegido' : 'Asignar') + '</button></td></tr>';
      }).join('');
    }
    var c = contar();
    U.$('#cod-contador').textContent = 'Faltan ' + c.faltan + ' de ' + c.total + ' productos';
  }

  function renderObjetivo() {
    var el = U.$('#cod-objetivo');
    var p = objetivoId ? DB.producto(objetivoId) : null;
    if (!p) { objetivoId = null; el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = 'Producto elegido: <strong>' + e(p.nombre) + '</strong> (código actual <span class="mono">' + e(p.codigo || '—') +
      '</span>). <strong>Escanee su código de barras.</strong> ' +
      '<button type="button" class="btn btn-chico" id="cod-objetivo-cancelar">Cancelar (Esc)</button>';
  }

  function renderDeshacer() {
    var b = U.$('#cod-deshacer');
    var u = pila[pila.length - 1];
    b.disabled = !u;
    b.title = u ? 'Quitar el código ' + u.codigo + ' de "' + u.nombre + '" (vuelve a ' + (u.anterior || 'su código anterior') + ')' : 'No hay asignaciones para deshacer';
  }

  /* ---------- Buscador "¿De qué producto es este código?" ---------- */
  function buscar(q) {
    var t = sinAcentos(String(q || '').trim());
    return DB.productosActivos().filter(function (p) {
      if (!t) return sinBarras(p);
      return sinAcentos(p.nombre).indexOf(t) >= 0 || DB.codigoContiene(p, t);
    }).sort(function (a, b) {
      // Primero los que no tienen código de barras; luego los que empiezan con lo escrito
      var pa = (sinBarras(a) ? 0 : 2) + (t && sinAcentos(a.nombre).indexOf(t) === 0 ? 0 : 1);
      var pb = (sinBarras(b) ? 0 : 2) + (t && sinAcentos(b.nombre).indexOf(t) === 0 ? 0 : 1);
      return pa - pb || a.nombre.localeCompare(b.nombre, 'es');
    }).slice(0, MAX_RESULTADOS);
  }

  function renderResultados() {
    var ul = U.$('#cod-resultados');
    var q = U.$('#cod-nombre').value;
    resultados = buscar(q);
    if (marcada >= resultados.length) marcada = 0;
    if (!resultados.length) {
      ul.innerHTML = '<li class="sin-resultados">' + (q.trim() ? 'Ningún producto coincide con "' + e(q.trim()) + '".' : 'Escriba parte del nombre del producto.') + '</li>';
      return;
    }
    ul.innerHTML = resultados.map(function (p, i) {
      return '<li role="option" data-id="' + e(p.id) + '"' + (i === marcada ? ' class="marcada" aria-selected="true"' : '') + '>' +
        '<span class="sug-nombre">' + e(p.nombre) + '</span>' +
        '<small class="mono">' + e(p.codigo || '') + '</small>' +
        (sinBarras(p) ? '' : '<small class="badge ok sug-tag">ya tiene código de barras</small>') +
        '<small>' + e(p.categoria) + '</small></li>';
    }).join('');
    var m = U.$('li.marcada', ul);
    if (m && m.scrollIntoView) m.scrollIntoView({ block: 'nearest' });
  }

  function abrirElegir(codigo) {
    pendiente = codigo;
    marcada = 0;
    U.$('#cod-pendiente').textContent = codigo;
    U.$('#cod-elegir').hidden = false;
    U.$('#cod-nombre').value = '';
    renderResultados();
    U.$('#cod-nombre').focus();
  }

  function cerrarElegir() {
    pendiente = null;
    resultados = [];
    U.$('#cod-elegir').hidden = true;
    U.$('#cod-nombre').value = '';
  }

  /** Campo que debe tener el foco en esta pantalla. */
  function campoFoco() { return pendiente ? '#cod-nombre' : '#cod-scan'; }

  function enfocar() {
    if (!visible() || U.modalAbierto()) return;
    var el = U.$(campoFoco());
    if (document.activeElement !== el) el.focus();
  }

  /* ---------- Asignar ---------- */
  /** Asigna `codigo` al producto. Devuelve el resultado (estado 'asignado' o 'error'). */
  function asignar(productoId, codigo, op) {
    op = op || {};
    var p = DB.producto(productoId);
    var r;
    try {
      r = DB.asignarCodigoBarras(productoId, codigo);
    } catch (err) {
      Lector.pitar(false);
      mensaje('✗ ' + err.message, 'error');
      recordar('error', codigo, p, err.message);
      U.$('#cod-scan').value = '';
      if (!pendiente) enfocar();
      return { estado: 'error', codigo: codigo, producto: p, mensaje: err.message };
    }
    Lector.pitar(true);
    pila.push({ registroId: r.registroId, nombre: r.producto.nombre, codigo: r.producto.codigo, anterior: r.anterior });
    var texto = '✓ Código ' + r.producto.codigo + ' asignado a "' + r.producto.nombre + '"' +
      (r.anterior ? ' (el código anterior ' + r.anterior + ' queda como alterno).' : '.');
    mensaje(texto, 'ok');
    recordar('asignado', r.producto.codigo, r.producto, texto);
    objetivoId = null;
    cerrarElegir();
    marcar(r.producto.id);
    renderObjetivo();
    renderTabla();
    renderDeshacer();
    U.$('#cod-scan').value = '';
    if (!op.sinFoco) enfocar();
    if (window.Ingresos) Ingresos.refrescarHistorial();
    App.actualizarEstado();
    return { estado: 'asignado', codigo: r.producto.codigo, producto: r.producto, mensaje: texto };
  }

  function marcar(id) {
    resaltar = id;
    clearTimeout(tResaltar);
    tResaltar = setTimeout(function () { resaltar = null; if (visible()) renderTabla(); }, 4000);
  }

  /**
   * Código recibido (lector USB, teléfono o Enter en el campo de escaneo).
   * Devuelve { estado: 'asignado' | 'existe' | 'nuevo' | 'error', codigo, producto, mensaje }.
   */
  function escaneado(texto, op) {
    op = op || {};
    var codigo = Lector.extraerCodigo(texto);
    U.$('#cod-scan').value = '';
    if (!codigo) return { estado: 'error', codigo: '', producto: null, mensaje: 'Código vacío.' };
    if (objetivoId) return asignar(objetivoId, codigo, op); // Producto elegido antes con "Asignar"
    var p = DB.porCodigo(codigo, true);
    if (p) {
      cerrarElegir();
      Lector.pitar(true);
      var alterno = String(p.codigo || '').toLowerCase() !== codigo.toLowerCase();
      var txt = 'Ya asignado a "' + p.nombre + '"' + (alterno ? ' (es su código alterno; el principal es ' + p.codigo + ')' : '') +
        (p.inactivo ? ' — producto inactivo' : '') + '.';
      mensaje('✓ ' + txt, 'ok');
      recordar('existe', codigo, p, txt);
      marcar(p.id);
      renderTabla();
      var fila = U.$('#cod-tabla tr[data-id="' + (window.CSS && CSS.escape ? CSS.escape(p.id) : p.id) + '"]');
      if (fila && fila.scrollIntoView) fila.scrollIntoView({ block: 'nearest' });
      if (!op.sinFoco) enfocar();
      return { estado: 'existe', codigo: codigo, producto: p, mensaje: txt };
    }
    if (codigo.length > 64) {
      Lector.pitar(false);
      mensaje('✗ El código es demasiado largo (máximo 64 caracteres).', 'error');
      recordar('error', codigo, null, 'Código demasiado largo.');
      enfocar();
      return { estado: 'error', codigo: codigo, producto: null, mensaje: 'Código demasiado largo.' };
    }
    mensaje('Código nuevo: ' + codigo + '. Busque el producto por su nombre y pulse Enter.', 'info');
    abrirElegir(codigo);
    recordar('nuevo', codigo, null, 'Código nuevo: elija el producto en la computadora.');
    return { estado: 'nuevo', codigo: codigo, producto: null, mensaje: 'Código nuevo: elija el producto en la computadora.' };
  }

  function cancelar() {
    if (pendiente) {
      cerrarElegir();
      mensaje('Cancelado. Escanee el siguiente producto.', 'info');
      recordar('cancelado', '', null, 'Cancelado en la computadora.');
    } else if (objetivoId) {
      objetivoId = null;
      renderObjetivo();
      renderTabla();
      mensaje('', '');
    }
    enfocar();
  }

  function deshacer() {
    var u = pila[pila.length - 1];
    if (!u) return;
    var r;
    try {
      r = DB.deshacerCodigoBarras(u.registroId);
    } catch (err) {
      pila.pop();
      renderDeshacer();
      mensaje('✗ ' + err.message, 'error');
      enfocar();
      return;
    }
    pila.pop();
    var texto = 'Se deshizo: "' + r.producto.nombre + '" vuelve a tener el código ' + r.codigo + ' (se quitó ' + r.quitado + ').';
    mensaje('↶ ' + texto, 'info');
    recordar('deshecho', r.codigo, r.producto, texto);
    marcar(r.producto.id);
    renderTabla();
    renderDeshacer();
    if (window.Ingresos) Ingresos.refrescarHistorial();
    enfocar();
  }

  /* ---------- Eventos ---------- */
  function teclaNombre(ev) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!resultados.length) return;
      marcada = (marcada + (ev.key === 'ArrowDown' ? 1 : -1) + resultados.length) % resultados.length;
      renderResultados();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      var texto = U.$('#cod-nombre').value.trim();
      var p = resultados[marcada];
      if (!p && /^\d{8,14}$/.test(texto)) { escaneado(texto); return; } // Un código escaneado en este campo (lector sin la opción)
      if (!p) { U.toast('Elija un producto de la lista.', 'error'); return; }
      asignar(p.id, pendiente);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      cancelar();
    }
  }

  function mostrar() {
    renderObjetivo();
    renderTabla();
    renderDeshacer();
    if (pendiente) { U.$('#cod-elegir').hidden = false; renderResultados(); }
    setTimeout(enfocar, 0);
    if (window.Telefono) Telefono.cambio();
  }

  function iniciar() {
    var scan = U.$('#cod-scan');
    scan.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (scan.value.trim()) escaneado(scan.value);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        cancelar();
      }
    });
    U.$('#cod-nombre').addEventListener('input', function () { marcada = 0; renderResultados(); });
    U.$('#cod-nombre').addEventListener('keydown', teclaNombre);
    U.$('#cod-resultados').addEventListener('mousedown', function (ev) { ev.preventDefault(); }); // No quitar el foco al buscador
    U.$('#cod-resultados').addEventListener('click', function (ev) {
      var li = ev.target.closest('li[data-id]');
      if (li && pendiente) asignar(li.getAttribute('data-id'), pendiente);
    });
    U.$('#cod-cancelar').addEventListener('click', cancelar);
    U.$('#cod-objetivo').addEventListener('click', function (ev) { if (ev.target.id === 'cod-objetivo-cancelar') cancelar(); });
    U.$('#cod-buscar').addEventListener('input', renderTabla);
    U.$('#cod-todos').addEventListener('change', renderTabla);
    U.$('#cod-volver').addEventListener('click', function () { App.ir('productos'); });
    U.$('#cod-deshacer').addEventListener('click', deshacer);
    U.$('#cod-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc="asignar"]');
      if (!b) return;
      var p = DB.producto(b.closest('tr').getAttribute('data-id'));
      if (!p) return;
      cerrarElegir();
      objetivoId = p.id === objetivoId ? null : p.id;
      renderObjetivo();
      renderTabla();
      mensaje(objetivoId ? 'Escanee el código de barras de "' + p.nombre + '".' : '', 'info');
      recordar('objetivo', '', objetivoId ? p : null, objetivoId ? 'Escanee el código de "' + p.nombre + '".' : '');
      U.$('#cod-scan').focus();
    });
    // El campo de escaneo (o el buscador por nombre) conserva el foco, también sin la opción del lector
    var vista = U.$('#vista-codigos');
    vista.addEventListener('click', function () {
      setTimeout(function () { if (!Lector.editable(document.activeElement)) enfocar(); }, 0);
    });
    vista.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !U.modalAbierto() && !Lector.editable(ev.target)) { ev.preventDefault(); cancelar(); }
    });
    window.addEventListener('focus', function () { setTimeout(function () { if (!Lector.editable(document.activeElement)) enfocar(); }, 0); });
  }

  /** Estado para el teléfono del administrador con esta pantalla abierta. */
  function resumen() {
    var c = contar();
    var obj = objetivoId ? DB.producto(objetivoId) : null;
    return { faltan: c.faltan, total: c.total, pendiente: pendiente, objetivo: obj ? String(obj.nombre).slice(0, 60) : null, ultimo: ultimo };
  }

  return {
    iniciar: iniciar, mostrar: mostrar, escaneado: escaneado, campoFoco: campoFoco, resumen: resumen,
    pendiente: function () { return pendiente; }, objetivo: function () { return objetivoId; }
  };
})();
