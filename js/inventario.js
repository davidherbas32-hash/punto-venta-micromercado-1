/* Inventario (solo administrador): historial de ingresos de mercadería y conteo físico (auditoría). */
'use strict';

/** Pone en dos campos de fecha el mes actual (del día 1 a hoy). */
function mesActual(selDesde, selHasta) {
  var hoy = new Date();
  U.$(selDesde).value = U.fechaInput(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  U.$(selHasta).value = U.fechaInput(hoy);
}

/* ---------- Ingreso de mercadería ----------
   Arriba, el ingreso en curso (lote): con el lector, el teléfono o escribiendo el nombre/código se van
   juntando productos con su cantidad y costo (o por presentación de compra: "1 Bolsa de 50 kg a Bs 400"
   → 50 kg a Bs 8.00/kg). "REGISTRAR INGRESO" guarda todo junto (un ingreso por producto, una sola
   escritura inmediata). Abajo, el historial de ingresos del período. */
var Ingresos = (function () {
  function e(s) { return U.esc(s); }
  var lote = [];     // [{productoId, modo: 'unidad'|'paquete', cantidad, costo, paquetes, paqNombre, contenido, precioPaq, recordar}]
  var actual = null; // productoId de la fila abierta (la última escaneada)
  var sugerencias = [];
  var marcada = 0;   // Sugerencia elegida con ↑ ↓
  var MAX_SUGERENCIAS = 8;

  /* ---------- Lote (ingreso en curso) ---------- */
  function filaLote(id) { return lote.find(function (x) { return x.productoId === id; }) || null; }

  /** Cantidad y costo unitario efectivos de una fila (en modo presentación se calculan). */
  function efectivo(x) {
    if (x.modo === 'paquete') {
      var cont = U.num(x.contenido), paq = U.num(x.paquetes);
      var cantidad = U.r3(paq * cont);
      var costo = cont > 0 ? U.r2(U.num(x.precioPaq) / cont) : 0;
      return { cantidad: cantidad, costo: costo, monto: U.r2(U.num(x.precioPaq) * paq) };
    }
    var c = U.r3(U.num(x.cantidad));
    var k = U.r2(U.num(x.costo));
    return { cantidad: c, costo: k, monto: U.mul(k, c) };
  }

  /** Texto de la presentación de una fila: "2 Bolsa de 50 kg a Bs. 400.00". */
  function detallePaquete(x, p) {
    return U.fmtCant(U.num(x.paquetes)) + ' ' + (x.paqNombre || 'Paquete') + ' de ' + U.fmtCant(U.num(x.contenido)) + ' ' +
      DB.unidad(p) + ' a ' + U.fmt(U.num(x.precioPaq));
  }

  /**
   * Agrega un producto al ingreso en curso (o suma a su fila si ya está).
   * op.enfocar = deja el cursor en la cantidad de la fila.
   */
  function agregarALote(id, cantidad, op) {
    op = op || {};
    var p = DB.producto(id);
    if (!p) return;
    cantidad = cantidad > 0 ? U.r3(cantidad) : 1;
    var x = filaLote(id);
    if (x) {
      if (x.modo === 'paquete') x.paquetes = U.fmtCant(U.sumaCant(U.num(x.paquetes), cantidad));
      else x.cantidad = U.fmtCant(U.sumaCant(U.num(x.cantidad), cantidad));
      lote.splice(lote.indexOf(x), 1);
    } else {
      x = { productoId: id, modo: 'unidad', cantidad: U.fmtCant(cantidad), costo: p.precioCompra ? p.precioCompra.toFixed(2) : '' };
      if (p.presentacion) {
        // Presentación de compra recordada: "1 Bolsa de 50 kg" con el precio de la última compra
        x.modo = 'paquete';
        x.paquetes = U.fmtCant(cantidad);
        x.paqNombre = p.presentacion.nombre;
        x.contenido = U.fmtCant(p.presentacion.contenido);
        x.precioPaq = p.precioCompra ? U.mul(p.precioCompra, p.presentacion.contenido).toFixed(2) : '';
        x.recordar = true;
      }
    }
    lote.unshift(x);
    actual = id;
    renderLote();
    if (op.enfocar) enfocarFila(id);
  }

  function enfocarFila(id) {
    var campo = U.$('#ing-lote tr[data-id="' + id + '"] ' + (filaLote(id) && filaLote(id).modo === 'paquete' ? '.lote-paquetes' : '.lote-cant'));
    if (campo) { campo.focus(); campo.select(); }
  }

  function renderLote() {
    lote = lote.filter(function (x) { return DB.producto(x.productoId); });
    var tbody = U.$('#ing-lote tbody');
    if (!lote.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="vacio">Escanee o busque un producto para empezar el ingreso.</td></tr>';
    } else {
      tbody.innerHTML = lote.map(function (x) {
        var p = DB.producto(x.productoId);
        var ef = efectivo(x);
        var paq = x.modo === 'paquete';
        var u = DB.unidad(p);
        return '<tr data-id="' + e(p.id) + '" class="' + (x.productoId === actual ? 'fila-actual' : '') + '">' +
          '<td class="mono">' + e(p.codigo || '—') + '</td>' +
          '<td>' + e(p.nombre) + (p.granel ? ' <span class="badge aviso">a granel</span>' : '') +
          '<div><button type="button" class="enlace" data-acc="modo">' + (paq ? '↩ Ingresar por ' + e(u === 'u.' ? 'unidad' : u) : '📦 Por presentación (bolsa, caja…)') + '</button></div>' +
          (paq ? '<div class="paq-campos">' +
            '<label>Cant. <input type="text" inputmode="decimal" class="input-cant lote-paquetes" value="' + e(x.paquetes) + '" aria-label="Cantidad de presentaciones"></label>' +
            '<label>Presentación <input type="text" class="lote-paq-nombre" maxlength="30" value="' + e(x.paqNombre || '') + '" placeholder="Bolsa"></label>' +
            '<label>de <input type="text" inputmode="decimal" class="input-cant lote-contenido" value="' + e(x.contenido || '') + '" aria-label="Contenido"> ' + e(u) + '</label>' +
            '<label>a <input type="text" inputmode="decimal" class="input-costo lote-precio-paq" value="' + e(x.precioPaq || '') + '" aria-label="Precio de cada presentación"> c/u</label>' +
            '<label class="check"><input type="checkbox" class="lote-recordar"' + (x.recordar ? ' checked' : '') + '> Recordar</label>' +
            '</div>' : '') + '</td>' +
          '<td class="num">' + e(DB.fmtCant(p, p.stock)) + '</td>' +
          '<td class="num">' + (paq
            ? '<strong class="lote-cant-calc">' + e(DB.fmtCant(p, ef.cantidad)) + '</strong>'
            : '<input type="text" inputmode="decimal" class="input-cant lote-cant" value="' + e(x.cantidad) + '" aria-label="Cantidad de ' + e(p.nombre) + '">' +
              (u !== 'u.' ? ' ' + e(u) : '')) + '</td>' +
          '<td class="num">' + (paq
            ? '<strong class="lote-costo-calc">' + e(U.fmt(ef.costo)) + '/' + e(u) + '</strong>'
            : '<input type="text" inputmode="decimal" class="input-costo lote-costo" value="' + e(x.costo) + '" aria-label="Costo unitario de ' + e(p.nombre) + '">') + '</td>' +
          '<td class="num lote-sub">' + e(U.fmt(ef.monto)) + '</td>' +
          '<td><button type="button" class="btn-quitar" data-acc="quitar" aria-label="Quitar" title="Quitar">✕</button></td></tr>';
      }).join('');
    }
    totalLote();
  }

  function totalLote() {
    var monto = U.sum(lote.map(function (x) { return efectivo(x).monto; }));
    U.$('#ing-lote-total').innerHTML = lote.length
      ? e(lote.length + ' producto(s)') + ' · Total al costo: <strong>' + e(U.fmt(monto)) + '</strong>' : '';
    U.$('#ing-lote-registrar').disabled = !lote.length;
    U.$('#ing-lote-vaciar').disabled = !lote.length;
    if (window.Telefono) Telefono.cambio(); // El teléfono del administrador ve la lista
  }

  /** Actualiza los cálculos de una fila sin volver a dibujarla (para no perder el foco al escribir). */
  function recalcularFila(tr, x) {
    var p = DB.producto(x.productoId);
    var ef = efectivo(x);
    U.$('.lote-sub', tr).textContent = U.fmt(ef.monto);
    var c = U.$('.lote-cant-calc', tr);
    if (c) c.textContent = DB.fmtCant(p, ef.cantidad);
    var k = U.$('.lote-costo-calc', tr);
    if (k) k.textContent = U.fmt(ef.costo) + '/' + DB.unidad(p);
    totalLote();
  }

  /**
   * Guarda el ingreso en curso. op.remoto = pedido desde el teléfono (ya confirmado allí).
   * Devuelve { ok, productos, monto } o { error }.
   */
  function registrarLote(op) {
    op = op && op.remoto ? op : {};
    if (!lote.length) {
      U.toast('Agregue productos al ingreso.', 'error');
      if (!op.remoto) U.$('#ing-scan').focus();
      return { error: 'La lista del ingreso está vacía.' };
    }
    var items = lote.map(function (x) {
      var p = DB.producto(x.productoId);
      var ef = efectivo(x);
      var it = { productoId: x.productoId, cantidad: ef.cantidad, costo: x.modo === 'paquete' ? ef.costo : x.costo };
      if (x.modo === 'paquete') {
        it.detalle = detallePaquete(x, p);
        if (x.recordar) it.presentacion = { nombre: x.paqNombre, contenido: x.contenido };
      }
      return it;
    });
    var r;
    try {
      r = DB.ingresarLote(items, U.$('#ing-lote-nota').value);
    } catch (err) { U.toast(err.message, 'error'); return { error: err.message }; }
    var monto = U.sum(items.map(function (it, i) { return U.mul(r[i].precioCompra, it.cantidad); }));
    lote = [];
    actual = null;
    U.$('#ing-lote-nota').value = '';
    renderLote();
    render();
    App.actualizarEstado();
    U.toast((op.remoto ? 'Ingreso registrado desde el teléfono: ' : 'Ingreso registrado: ') + r.length + ' producto(s) por ' + U.fmt(monto) + '.');
    if (!op.remoto || !U.modalAbierto()) U.$('#ing-scan').focus();
    return { ok: true, productos: r.length, monto: monto };
  }

  /** Vacía el ingreso en curso. forzar = sin preguntar (el teléfono ya lo confirmó). Devuelve cuántos quitó. */
  function vaciarLote(forzar) {
    var n = lote.length;
    if (!n) return 0;
    if (forzar !== true && !confirm('¿Quitar los ' + n + ' producto(s) del ingreso en curso?')) return 0;
    lote = [];
    actual = null;
    renderLote();
    if (forzar !== true) U.$('#ing-scan').focus();
    return n;
  }

  /** Ingreso en curso para el teléfono del administrador (textos ya formateados). */
  function resumen() {
    var items = lote.map(function (x) {
      var p = DB.producto(x.productoId);
      var ef = efectivo(x);
      return {
        nombre: p ? p.nombre : '?',
        cantidad: p && p.granel ? U.r3(ef.cantidad).toFixed(3) : U.fmtCant(ef.cantidad),
        unidad: p ? DB.unidad(p) : 'u.',
        costo: U.fmt(ef.costo),
        monto: U.fmt(ef.monto)
      };
    });
    return { items: items, total: U.fmt(U.sum(lote.map(function (x) { return efectivo(x).monto; }))) };
  }

  /* ---------- Escaneo y búsqueda ---------- */
  function sinAcentos(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

  function buscarProductos(q) {
    var t = sinAcentos(q.trim());
    if (!t) return [];
    return DB.data.productos.filter(function (p) {
      if (p.inactivo) return false;
      return sinAcentos(p.nombre).indexOf(t) >= 0 || DB.codigoContiene(p, t);
    }).sort(function (a, b) {
      var exacto = function (p) { return DB.codigosDe(p).some(function (c) { return c.toLowerCase() === t; }); };
      var pa = exacto(a) ? 0 : sinAcentos(a.nombre).indexOf(t) === 0 ? 1 : 2;
      var pb = exacto(b) ? 0 : sinAcentos(b.nombre).indexOf(t) === 0 ? 1 : 2;
      return pa - pb || a.nombre.localeCompare(b.nombre, 'es');
    }).slice(0, MAX_SUGERENCIAS);
  }

  function renderSugerencias() {
    var ul = U.$('#ing-sugerencias');
    var input = U.$('#ing-scan');
    var texto = input.value;
    var mult = Lector.multiplicador(texto);
    var q = mult && mult.resto ? mult.resto : mult ? '' : texto;
    sugerencias = buscarProductos(q);
    if (marcada >= sugerencias.length) marcada = 0;
    if (!q.trim()) {
      ul.hidden = true;
    } else {
      ul.hidden = false;
      ul.innerHTML = sugerencias.length ? sugerencias.map(function (p, i) {
        return '<li role="option" data-id="' + e(p.id) + '" class="' + (i === marcada ? 'marcada' : '') + '"' + (i === marcada ? ' aria-selected="true"' : '') + '>' +
          '<span class="sug-nombre">' + e(p.nombre) + '</span>' +
          '<small class="mono">' + e(p.codigo || '') + '</small>' +
          '<small>Stock ' + e(DB.fmtCant(p, p.stock)) + ' · costo ' + e(U.fmt(p.precioCompra)) + '</small></li>';
      }).join('') : '<li class="sin-resultados">Sin coincidencias. Enter: crear producto con este código.</li>';
    }
    input.setAttribute('aria-expanded', ul.hidden ? 'false' : 'true');
  }

  function cerrarSugerencias() {
    sugerencias = [];
    marcada = 0;
    U.$('#ing-sugerencias').hidden = true;
    U.$('#ing-scan').setAttribute('aria-expanded', 'false');
  }

  /** Elige un producto de la lista (Enter o clic). */
  function elegir(p, cantidad) {
    U.$('#ing-scan').value = '';
    cerrarSugerencias();
    agregarALote(p.id, cantidad, { enfocar: true });
  }

  /** Enter en el campo "Escanee o escriba código / nombre" (escritura a mano o lector sin la opción activa). */
  function enterBuscador() {
    var input = U.$('#ing-scan');
    var texto = input.value.trim();
    if (!texto) return;
    var cantidad = 1;
    var mult = Lector.multiplicador(texto);
    if (mult && mult.resto) { cantidad = mult.cantidad; texto = mult.resto.trim(); }
    var codigo = Lector.extraerCodigo(texto);
    var p = DB.porCodigo(codigo) || DB.porCodigo(texto);
    if (p) { Lector.pitar(true); elegir(p, cantidad); return; }
    if (sugerencias.length) { elegir(sugerencias[marcada] || sugerencias[0], cantidad); return; }
    if (/^(?=\S*\d)\S{3,}$/.test(texto) || codigo !== texto) {
      // Parece un código: se ofrece crear el producto
      input.value = '';
      cerrarSugerencias();
      Lector.pitar(false);
      noExiste(texto, cantidad);
      return;
    }
    U.toast('No se encontró ningún producto para "' + texto + '".', 'error');
    input.select();
  }

  /**
   * Código recibido del lector (Lector) o del teléfono (Telefono) con la pantalla abierta.
   * prefijo = lo escrito antes en el buscador ("3*" suma 3). op.remoto = teléfono; op.cantidad = cantidad fija.
   */
  function escaneado(texto, prefijo, op) {
    op = op || {};
    var mult = DB.lector().multiplicador ? Lector.multiplicador(prefijo) : null;
    var cantidad = op.cantidad > 0 ? U.r3(op.cantidad) : mult && !mult.resto ? mult.cantidad : 1;
    var codigo = Lector.extraerCodigo(texto);
    var p = DB.porCodigo(codigo) || (codigo !== String(texto).trim() ? DB.porCodigo(texto) : null);
    var input = U.$('#ing-scan');
    if (!op.remoto || mult) input.value = '';
    cerrarSugerencias();
    if (!p) {
      Lector.pitar(false);
      noExiste(texto, cantidad);
      return false;
    }
    Lector.pitar(true);
    // Desde el teléfono no se le quita el foco a otro campo donde se esté escribiendo
    var a = document.activeElement;
    var enfocar = !op.remoto || !Lector.editable(a) || a === input || !!(a && a.closest && a.closest('#ing-lote'));
    agregarALote(p.id, cantidad, { enfocar: enfocar && !U.modalAbierto() });
    return true;
  }

  /** ¿Con un modal abierto se puede recibir un escaneo del teléfono? (el aviso "no existe" se reemplaza) */
  function aceptaEscaneoConModal() { return !!U.$('#modal #ing-no-existe'); }

  /** Código que no existe: "El código XXX no existe. ¿Crear producto?" → formulario → se agrega al ingreso. */
  function noExiste(texto, cantidad) {
    var datos = Lector.extraerDatos(texto);
    U.modal({
      titulo: 'Código no encontrado',
      ancho: '460px',
      html: '<p class="aviso-movil" id="ing-no-existe">El código ' + e(datos.codigo) + ' no existe. ¿Crear producto?</p>' +
        '<p class="nota">Se abrirá el formulario de producto con el código' + (datos.nombre ? ', el nombre' : '') +
        (datos.precioVenta ? ' y el precio' : '') + ' ya cargados. Al guardarlo se agrega a este ingreso.</p>',
      alAbrir: function (caja) { setTimeout(function () { var b = U.$('#ing-no-existe', caja) && U.$('.modal-pie .btn.primario', caja); if (b) b.focus(); }, 40); },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Crear producto', clase: 'primario', accion: function () {
            Productos.abrirFormulario(null, {
              datos: datos,
              alGuardar: function (p) {
                agregarALote(p.id, cantidad);
                U.toast('"' + p.nombre + '" agregado al ingreso.');
                setTimeout(function () { enfocarFila(p.id); }, 60);
              }
            });
            return false; // El formulario de producto reemplaza este aviso
          }
        }
      ],
      alCerrar: function () { Lector.reenfocar(true); }
    });
  }

  function iniciarLote() {
    var input = U.$('#ing-scan');
    input.addEventListener('input', function () { marcada = 0; renderSugerencias(); });
    input.addEventListener('keydown', function (ev) {
      if (U.modalAbierto()) return;
      if (ev.key === 'Enter') {
        ev.preventDefault();
        enterBuscador();
      } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (!sugerencias.length) return;
        ev.preventDefault();
        marcada = (marcada + (ev.key === 'ArrowDown' ? 1 : -1) + sugerencias.length) % sugerencias.length;
        renderSugerencias();
      } else if (ev.key === 'Escape' && (input.value || !U.$('#ing-sugerencias').hidden)) {
        ev.preventDefault();
        input.value = '';
        cerrarSugerencias();
      }
    });
    input.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== input) U.$('#ing-sugerencias').hidden = true; }, 150); });
    input.addEventListener('focus', function () { if (input.value.trim()) renderSugerencias(); });
    U.$('#ing-sugerencias').addEventListener('mousedown', function (ev) {
      var li = ev.target.closest('li[data-id]');
      if (!li) return;
      ev.preventDefault(); // Sin perder el foco antes del clic
      var p = DB.producto(li.getAttribute('data-id'));
      var mult = Lector.multiplicador(input.value);
      if (p) elegir(p, mult && mult.resto ? mult.cantidad : 1);
    });

    var tabla = U.$('#ing-lote');
    var campos = { 'lote-cant': 'cantidad', 'lote-costo': 'costo', 'lote-paquetes': 'paquetes', 'lote-paq-nombre': 'paqNombre',
      'lote-contenido': 'contenido', 'lote-precio-paq': 'precioPaq' };
    tabla.addEventListener('input', function (ev) {
      var tr = ev.target.closest('tr[data-id]');
      if (!tr) return;
      var x = filaLote(tr.getAttribute('data-id'));
      if (!x) return;
      Object.keys(campos).forEach(function (c) { if (ev.target.classList.contains(c)) x[campos[c]] = ev.target.value; });
      recalcularFila(tr, x);
    });
    tabla.addEventListener('change', function (ev) {
      if (!ev.target.classList.contains('lote-recordar')) return;
      var x = filaLote(ev.target.closest('tr').getAttribute('data-id'));
      if (x) x.recordar = ev.target.checked;
    });
    tabla.addEventListener('focusin', function (ev) {
      var tr = ev.target.closest('tr[data-id]');
      if (!tr || tr.getAttribute('data-id') === actual) return;
      actual = tr.getAttribute('data-id');
      U.$$('#ing-lote tr.fila-actual').forEach(function (f) { f.classList.remove('fila-actual'); });
      tr.classList.add('fila-actual');
    });
    tabla.addEventListener('keydown', function (ev) {
      // Enter en la fila confirma y vuelve al buscador para el siguiente producto
      if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        input.focus();
      }
    });
    tabla.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var id = b.closest('tr').getAttribute('data-id');
      var x = filaLote(id);
      if (!x) return;
      if (b.getAttribute('data-acc') === 'quitar') {
        lote.splice(lote.indexOf(x), 1);
        if (actual === id) actual = null;
        renderLote();
        input.focus();
      } else if (b.getAttribute('data-acc') === 'modo') {
        var p = DB.producto(id);
        if (x.modo === 'paquete') {
          var ef = efectivo(x);
          x.modo = 'unidad';
          x.cantidad = U.fmtCant(ef.cantidad);
          x.costo = ef.costo ? ef.costo.toFixed(2) : x.costo;
        } else {
          x.modo = 'paquete';
          x.paquetes = '1';
          x.paqNombre = x.paqNombre || (p.presentacion ? p.presentacion.nombre : 'Bolsa');
          x.contenido = x.contenido || (p.presentacion ? U.fmtCant(p.presentacion.contenido) : '');
          x.precioPaq = x.precioPaq || '';
          x.recordar = true;
        }
        actual = id;
        renderLote();
        var f = U.$('#ing-lote tr[data-id="' + id + '"] ' + (x.modo === 'paquete' ? (x.contenido ? '.lote-precio-paq' : '.lote-contenido') : '.lote-cant'));
        if (f) { f.focus(); f.select(); }
      }
    });
    U.$('#ing-lote-registrar').addEventListener('click', function () { registrarLote(); });
    U.$('#ing-lote-vaciar').addEventListener('click', function () { vaciarLote(); });
  }

  function estadoLector() {
    var l = DB.lector();
    U.$('#ing-lector-estado').textContent = l.activo ? '· Lector: activo' : l.telefono ? '· Teléfono: entre con su usuario en el teléfono y escanee (📱 en la cabecera)' : '· Sin lector: escriba el nombre o el código';
  }

  var TIPOS = {
    ingreso: { txt: 'Ingreso', clase: 'ok' },
    alta: { txt: 'Alta', clase: 'tipo-alta' },
    ajuste: { txt: 'Ajuste de stock', clase: 'tipo-ajuste' },
    precio: { txt: 'Cambio de precio', clase: 'tipo-precio' },
    datos: { txt: 'Edición de datos', clase: 'tipo-datos' },
    baja: { txt: 'Baja de producto', clase: 'tipo-baja' }
  };
  /** Registros sin cantidad ni monto (solo informan un cambio). */
  function informativo(tipo) { return tipo === 'precio' || tipo === 'datos' || tipo === 'baja'; }
  function tipoDe(i) { return TIPOS[i.tipo] ? i.tipo : 'ingreso'; }
  /** ¿Suma al monto total al costo? (ingresos de mercadería y altas con stock inicial) */
  function esEntrada(i) { var t = tipoDe(i); return t === 'ingreso' || t === 'alta'; }

  /** ¿El registro es de un producto a granel? (los antiguos no lo guardan: se mira el producto) */
  function granelDe(i) {
    if (i.granel) return true;
    var p = i.productoId ? DB.producto(i.productoId) : null;
    return !!(p && p.granel && (p.unidad || 'unidad') === (i.unidad || 'unidad'));
  }
  /** Cantidad del registro con su unidad (a granel con 3 decimales). conSigno = "+" en las positivas. */
  function cantReg(i, n, conSigno) {
    n = Number(n) || 0;
    var u = i.unidad && i.unidad !== 'unidad' ? ' ' + (DB.UNIDADES[i.unidad] || '') : '';
    var t = granelDe(i) ? U.r3(Math.abs(n)).toFixed(3) : U.fmtCant(Math.abs(n));
    return (n < 0 ? '−' : conSigno && n > 0 ? '+' : '') + t + u;
  }
  function hayStock(i) { return i.stockAnterior !== undefined && i.stockAnterior !== null && i.stockNuevo !== undefined && i.stockNuevo !== null; }

  function filtrados() {
    var r = U.rangoDia(U.$('#ing-desde').value, U.$('#ing-hasta').value);
    var q = U.$('#ing-buscar').value.trim().toLowerCase();
    var tipo = U.$('#ing-tipo').value;
    return DB.data.ingresos.filter(function (i) {
      var t = new Date(i.fecha).getTime();
      if (t < r[0] || t > r[1]) return false;
      if (tipo && tipoDe(i) !== tipo) return false;
      if (!q) return true;
      return [i.nombre, i.codigo, i.nota, i.usuarioNombre, TIPOS[tipoDe(i)].txt].some(function (x) { return String(x || '').toLowerCase().indexOf(q) >= 0; });
    }).sort(function (a, b) {
      // Más recientes primero (en la misma fecha y hora, el último registrado arriba)
      return a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : DB.data.ingresos.indexOf(b) - DB.data.ingresos.indexOf(a);
    });
  }

  /** Texto de los cambios de precio: "Compra 5.00 → 6.00 · Venta 7.00 → 8.00". */
  function cambiosPrecio(i) {
    var out = [];
    if (i.compraAnterior !== i.compraNueva) out.push('Compra ' + U.fmt(i.compraAnterior) + ' → ' + U.fmt(i.compraNueva));
    if (i.ventaAnterior !== i.ventaNueva) out.push('Venta ' + U.fmt(i.ventaAnterior) + ' → ' + U.fmt(i.ventaNueva));
    return out;
  }

  function filaHtml(i) {
    var tipo = tipoDe(i);
    var precio = tipo === 'precio';
    var info = informativo(tipo);
    var cantidad = info ? '—' : cantReg(i, i.cantidad, tipo === 'ajuste');
    var clsCant = tipo === 'ajuste' ? (i.cantidad < 0 ? ' txt-peligro' : ' txt-ok') : '';
    return '<tr data-tipo="' + e(tipo) + '"><td class="ing-fecha">' + e(U.fmtFecha(i.fecha)) + '</td>' +
      '<td><span class="badge ' + TIPOS[tipo].clase + '">' + e(TIPOS[tipo].txt) + '</span></td>' +
      '<td>' + e(i.nombre) + (i.codigo ? ' <small class="mono">' + e(i.codigo) + '</small>' : '') +
      (i.detalle ? '<br><small class="nota">' + e(i.detalle) + '</small>' : '') + '</td>' +
      '<td class="num' + clsCant + '">' + e(cantidad) + '</td>' +
      '<td class="num">' + (hayStock(i) ? e(cantReg(i, i.stockAnterior) + ' → ' + cantReg(i, i.stockNuevo)) : '—') + '</td>' +
      '<td class="num">' + (precio ? cambiosPrecio(i).map(e).join('<br>') : info ? '—' : e(U.fmt(i.costo))) + '</td>' +
      '<td class="num' + (tipo === 'ajuste' ? ' txt-suave' : '') + '"' + (tipo === 'ajuste' ? ' title="Valor del ajuste al costo (no suma al monto ingresado)"' : '') + '>' +
      (info ? '—' : e(U.fmt(i.monto))) + '</td>' +
      '<td>' + e(i.usuarioNombre || '—') + '</td>' +
      '<td>' + e(i.nota || '') + '</td></tr>';
  }

  function render() {
    var lista = filtrados();
    var tbody = U.$('#ing-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="vacio">No hay registros en el rango seleccionado.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(filaHtml).join('');
    }
    // Monto total al costo: solo ingresos y altas. Los ajustes y cambios de precio tienen su propio total.
    var entradas = lista.filter(esEntrada);
    var ajustes = lista.filter(function (i) { return tipoDe(i) === 'ajuste'; });
    var precios = lista.filter(function (i) { return tipoDe(i) === 'precio'; });
    var total = U.sum(entradas.map(function (i) { return i.monto; }));
    var valorAjustes = U.sum(ajustes.map(function (i) { return i.monto; }));
    var unidades = U.r3(entradas.reduce(function (s, i) { return s + (Number(i.cantidad) || 0); }, 0));
    var productos = {};
    entradas.forEach(function (i) { productos[i.productoId || i.nombre] = 1; });
    U.$('#ing-tarjetas').innerHTML =
      '<div class="tarjeta"><span>Período</span><strong>' + e(periodo('#ing-desde', '#ing-hasta')) + '</strong></div>' +
      '<div class="tarjeta"><span>Registros</span><strong id="ing-total-cantidad">' + e(lista.length) + '</strong></div>' +
      '<div class="tarjeta"><span>Ingresos y altas: productos / unidades</span><strong>' + e(entradas.length + ' · ' + Object.keys(productos).length + ' / ' + U.fmtCant(unidades)) + '</strong></div>' +
      '<div class="tarjeta t-ok"><span>Monto total al costo (ingresos y altas)</span><strong id="ing-total-monto">' + e(U.fmt(total)) + '</strong></div>' +
      '<div class="tarjeta t-aviso"><span>Ajustes de stock (' + e(ajustes.length) + ') · valor al costo</span><strong id="ing-total-ajustes">' + e(U.fmt(valorAjustes)) + '</strong></div>' +
      '<div class="tarjeta"><span>Cambios de precio</span><strong id="ing-total-precios">' + e(precios.length) + '</strong></div>';
    U.$('#ing-resumen').innerHTML = e(lista.length + ' registro(s)') + ' · Monto total al costo (ingresos y altas): <strong>' + e(U.fmt(total)) + '</strong>' +
      (ajustes.length ? ' · Ajustes de stock: ' + e(U.fmt(valorAjustes)) + ' (no suman al monto)' : '');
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
    var prods = DB.productosActivos().sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    if (!prods.length) { U.toast('Primero registre productos.', 'error'); return; }
    U.modal({
      titulo: 'Registrar ingreso de mercadería',
      html: '<form class="form-grid" autocomplete="off">' +
        '<label class="col-2">Buscar producto <input type="search" name="filtro" placeholder="Nombre o código de barras"></label>' +
        '<label class="col-2">Producto * <select name="producto" size="6">' + prods.map(function (p) {
          return '<option value="' + e(p.id) + '">' + e(p.nombre) + (p.codigo ? ' · ' + e(p.codigo) : '') + ' — stock ' + e(DB.fmtCant(p, p.stock)) + '</option>';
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
              U.toast('Stock actualizado: ' + p.nombre + ' = ' + DB.fmtCant(p, p.stock));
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
    var num = function (v) { return v === undefined || v === null ? '' : v; };
    var entradas = lista.filter(esEntrada);
    var ajustes = lista.filter(function (i) { return tipoDe(i) === 'ajuste'; });
    XLSX.descargar('ingresos-mercaderia-' + (U.$('#ing-desde').value || 'inicio') + '_' + (U.$('#ing-hasta').value || 'hoy'), [{
      nombre: 'Ingresos de mercadería', moneda: [8, 9, 10, 11, 12, 13],
      filas: [['Fecha y hora', 'Tipo', 'Código', 'Producto', 'Cantidad', 'Unidad', 'Stock anterior', 'Stock nuevo', 'Costo unitario', 'Monto',
        'Precio compra anterior', 'Precio compra nuevo', 'Precio venta anterior', 'Precio venta nuevo', 'Usuario', 'Notas', 'Presentación']]
        .concat(lista.map(function (i) {
          var precio = informativo(tipoDe(i));
          return [U.fmtFecha(i.fecha), TIPOS[tipoDe(i)].txt, i.codigo || '', i.nombre, precio ? '' : i.cantidad,
            DB.UNIDADES[i.unidad] || DB.UNIDADES.unidad, num(i.stockAnterior), num(i.stockNuevo), i.costo, precio ? '' : i.monto,
            precio ? num(i.compraAnterior) : '', precio ? num(i.compraNueva) : '', precio ? num(i.ventaAnterior) : '', precio ? num(i.ventaNueva) : '',
            i.usuarioNombre || '', i.nota || '', i.detalle || ''];
        }))
        .concat([['', '', '', 'TOTAL INGRESOS Y ALTAS (al costo)', '', '', '', '', '', U.sum(entradas.map(function (i) { return i.monto; })), '', '', '', '', '', '', ''],
          ['', '', '', 'AJUSTES DE STOCK (valor al costo, no suma)', '', '', '', '', '', U.sum(ajustes.map(function (i) { return i.monto; })), '', '', '', '', '', '', '']]),
      negritas: [lista.length + 1, lista.length + 2]
    }]);
  }

  var rangoTocado = false; // El usuario cambió las fechas (si no: todo el historial hasta hoy)

  /** Período por defecto: desde el primer registro (Desde vacío) hasta hoy. */
  function rangoPorDefecto() {
    U.$('#ing-desde').value = '';
    U.$('#ing-hasta').value = U.fechaInput();
  }

  /** Al entrar: todo el historial hasta hoy (salvo que el usuario haya elegido otro período) y lista cargada. */
  function mostrar() {
    if (!rangoTocado) rangoPorDefecto();
    render();
    renderLote();
    estadoLector();
    setTimeout(function () { if (!U.modalAbierto() && !Lector.editable(document.activeElement)) U.$('#ing-scan').focus(); }, 0);
  }

  /** Vuelve a dibujar el historial (tras un ingreso, un alta o un cambio desde Productos o el conteo). */
  function refrescarHistorial() {
    if (!U.$('#ing-tabla')) return;
    if (!rangoTocado) rangoPorDefecto();
    render();
  }

  function actualizar() {
    render();
    U.toast('Ingresos actualizados: ' + periodo('#ing-desde', '#ing-hasta') + '.');
  }

  function iniciar() {
    rangoPorDefecto();
    ['#ing-desde', '#ing-hasta'].forEach(function (s) {
      U.$(s).addEventListener('change', function () { rangoTocado = true; render(); });
    });
    U.$('#ing-buscar').addEventListener('input', render);
    U.$('#ing-tipo').addEventListener('change', render);
    U.$('#ing-nuevo').addEventListener('click', nuevo);
    U.$('#ing-excel').addEventListener('click', exportar);
    U.$('#ing-actualizar').addEventListener('click', actualizar);
    iniciarLote();
  }

  return {
    iniciar: iniciar, mostrar: mostrar, refrescarHistorial: refrescarHistorial, periodo: periodo, escaneado: escaneado, agregarALote: agregarALote,
    aceptaEscaneoConModal: aceptaEscaneoConModal, registrarLote: registrarLote, vaciarLote: vaciarLote, resumen: resumen, lote: function () { return lote.map(function (x) { return Object.assign({}, x, efectivo(x)); }); }
  };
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
        (conAjustes ? '<th class="num" title="Ajustes de stock del período: cambios hechos en Productos y diferencias de otros conteos finalizados">± Ajustes</th>' : '') : '') +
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
      if ([f.nombre, f.codigo, f.ubicacion, f.categoria].some(function (x) { return String(x || '').toLowerCase().indexOf(q) >= 0; })) return true;
      return DB.codigoContiene(DB.producto(f.productoId), q); // También por código alterno (p. ej. el manual anterior)
    });
  }

  function render() {
    var cont = U.$('#aud-contenido');
    var a = DB.auditoriaEnCurso();
    var html = '';
    if (a) {
      var cr = DB.cruceAuditoria(a);
      html += '<div class="panel">' +
        '<div class="cab-panel"><h2>Conteo en curso <span class="badge aviso chip-rango" id="aud-periodo">' +
        '<label>del <input type="date" id="aud-desde" value="' + e(a.desde || '') + '" max="' + e(U.fechaInput()) + '" aria-label="Desde (inicio del período del conteo)"></label> ' +
        '<label>al <input type="date" id="aud-hasta" value="' + e(a.hasta || '') + '" max="' + e(U.fechaInput()) + '" aria-label="Hasta (fin del período del conteo)"></label>' +
        '</span></h2>' +
        '<div class="acciones">' +
        '<button type="button" class="btn" id="aud-excel">⬇ Exportar cruce (Excel)</button>' +
        '<button type="button" class="btn peligro" id="aud-cancelar">Cancelar conteo</button>' +
        '<button type="button" class="btn primario" id="aud-finalizar">Finalizar y ajustar stock</button>' +
        '</div></div>' +
        '<p class="nota">Iniciado por ' + e(a.usuarioNombre) + ' el ' + e(U.fmtFecha(a.inicio)) + (a.nota ? ' · ' + e(a.nota) : '') +
        '. Escriba la cantidad contada en la columna <strong>Físico</strong> (Enter pasa al siguiente). ' +
        (a.desde ? 'Stock esperado = stock inicial (al empezar el período) + ingresos − vendido (sin anuladas) en el período. ' +
          'El stock inicial se reconstruye con los movimientos registrados (ingresos, altas, ajustes de stock y ventas); "≈" indica que no se pudo y se usa el stock al iniciar el conteo. '
          : 'El stock esperado es el stock actual del sistema. ') +
        'Al finalizar, el stock de los productos contados se corrige por la diferencia.</p>' +
        '<p class="nota nota-rango">Puede escribir otras fechas en <strong>del … al …</strong>: el stock inicial, los ingresos, ' +
        'lo vendido y el esperado se recalculan al momento y se conservan las cantidades físicas ya escritas.</p>' +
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
        '<label>Desde <input type="date" name="desde" required max="' + e(U.fechaInput()) + '" value="' + e(U.fechaInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1))) + '"></label>' +
        '<label>Hasta <input type="date" name="hasta" required max="' + e(U.fechaInput()) + '" value="' + e(U.fechaInput()) + '"></label>' +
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
            '<td>' + (fin ? '<span class="badge ok">Finalizado</span>' : '<span class="badge">Cancelado</span>') +
            (x.importado ? ' <span class="badge" title="' + e(x.nota || '') + '">MICROMARK</span>' : '') + '</td>' +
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
      conectarRango(a);
      U.$('#aud-buscar').addEventListener('input', function (ev) {
        filtro.q = ev.target.value;
        var cr = DB.cruceAuditoria(a);
        U.$('#aud-tabla').closest('.tabla-scroll').outerHTML = tablaCruce(filtrar(cr.filas), true, 'aud-tabla', a);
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
        if (window.Ingresos) Ingresos.refrescarHistorial(); // Los ajustes del conteo quedan en el historial de ingresos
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

  /** Vuelve a dibujar tarjetas y tabla del cruce (sin tocar los campos de fecha que se están escribiendo). */
  function redibujarCruce(a) {
    var cr = DB.cruceAuditoria(a);
    U.$('#aud-resumen').innerHTML = tarjetas(cr.totales, cr.filas.length);
    U.$('#aud-tabla').closest('.tabla-scroll').outerHTML = tablaCruce(filtrar(cr.filas), true, 'aud-tabla', a);
    conectarTabla(a);
  }

  /**
   * Fechas del conteo en curso escritas a mano en la cabecera ("del … al …"): con una fecha completa y
   * válida se guarda el período y se recalcula el cruce al momento (las cantidades físicas se conservan).
   * Una fecha inválida se marca; al salir del campo se avisa y vuelve a la fecha guardada.
   */
  function conectarRango(a) {
    var fd = U.$('#aud-desde'), fh = U.$('#aud-hasta');
    var aplicar = function (avisar) {
      var d = fd.value, h = fh.value;
      var completo = /^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{4}-\d{2}-\d{2}$/.test(h) && d >= '2000' && h >= '2000';
      if (!completo) { if (avisar) error('Escriba las fechas "del" y "al" completas.'); return; }
      if (d === a.desde && h === a.hasta) { marcar(''); return; }
      var conRango = !!a.desde;
      try { DB.cambiarRangoAuditoria(a.id, d, h); } catch (err) { if (avisar) error(err.message); else marcar(err.message); return; }
      marcar('');
      if (!conRango) { render(); return; } // Conteo antiguo sin período: cambian las columnas
      redibujarCruce(a);
    };
    var marcar = function (msg) {
      [fd, fh].forEach(function (f) { f.classList.toggle('invalido', !!msg); f.title = msg; });
    };
    var error = function (msg) {
      U.toast(msg, 'error');
      fd.value = a.desde || '';
      fh.value = a.hasta || '';
      marcar('');
    };
    [fd, fh].forEach(function (f) {
      f.addEventListener('change', function () { aplicar(false); });
      f.addEventListener('blur', function () {
        setTimeout(function () {
          // Al pasar de un campo de fecha al otro no se avisa todavía
          if (document.activeElement === fd || document.activeElement === fh) return;
          if (fd.value !== (a.desde || '') || fh.value !== (a.hasta || '')) aplicar(true);
        }, 0);
      });
      f.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); aplicar(true); }
      });
    });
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
