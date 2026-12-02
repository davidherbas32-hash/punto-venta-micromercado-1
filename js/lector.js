/* Lector de códigos de barras / QR en modo teclado (USB o Bluetooth HID).
   El lector "escribe" el código muy rápido (pocos ms entre caracteres) y termina con Enter o Tab.
   Con la opción activada (Configuración → Lector de códigos):
   - en la pantalla de venta (cajera) se detecta el escaneo aunque el foco esté en otro campo y se agrega
     el producto por código; el buscador conserva el foco (sin quitárselo a modales ni a campos donde se
     está escribiendo);
   - en Ingreso de mercadería (administrador) el código va al lote del ingreso (Ingresos.escaneado) y el
     campo "Escanee o escriba código / nombre" conserva el foco;
   - en Productos (administrador) se abre el producto escaneado, o el formulario nuevo con el código;
   - en Asignar códigos de barras (administrador) el código se asigna al producto (Codigos.escaneado);
   - "3*" escrito antes de escanear agrega 3 unidades;
   - de un QR con URL o JSON se extrae el código (codigo / code / id…) y, para crear productos,
     también el nombre y los precios si vienen (extraerDatos). */
'use strict';

var Lector = (function () {
  var CLAVES = ['codigo', 'código', 'code', 'barcode', 'ean', 'sku', 'id'];
  var buffer = '';
  var ultimo = 0;     // Momento de la última tecla de la ráfaga (ms)
  var inicio = 0;     // Momento de la primera tecla de la ráfaga
  var objetivo = null; // Elemento con foco al empezar la ráfaga
  var previo = null;   // Su valor antes de la ráfaga (para quitar lo que escribió el lector)
  var audio = null;

  function op() { return DB.lector(); }
  function activo() { return !!op().activo; }
  function ahora() { return window.performance && performance.now ? performance.now() : Date.now(); }

  /* ---------- Código dentro de un QR ---------- */
  function campo(obj) {
    var mapa = {};
    Object.keys(obj).forEach(function (k) { mapa[k.toLowerCase()] = obj[k]; });
    for (var i = 0; i < CLAVES.length; i++) {
      var v = mapa[CLAVES[i]];
      if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
    }
    return '';
  }

  /**
   * Devuelve el código a buscar a partir del texto escaneado: si es una URL se usa su parámetro
   * codigo / code / id (…); si es JSON, su campo codigo / code / id (…); si no, el texto tal cual.
   */
  function extraerCodigo(texto) {
    var t = String(texto === null || texto === undefined ? '' : texto).trim();
    if (!t) return '';
    if (/^[{[]/.test(t)) {
      try {
        var o = JSON.parse(t);
        if (Array.isArray(o)) o = o[0];
        if (o && typeof o === 'object') { var v = campo(o); if (v) return v; }
      } catch (e) { /* no es JSON */ }
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(www\.|\?)/i.test(t) || /[?&][^=\s&]+=/.test(t)) {
      try {
        var u = new URL(/^www\./i.test(t) ? 'http://' + t : t, 'http://x/');
        var params = {};
        u.searchParams.forEach(function (val, k) { if (!(k.toLowerCase() in params)) params[k.toLowerCase()] = val; });
        var c = campo(params);
        if (c) return c;
      } catch (e) { /* no es URL */ }
    }
    return t;
  }

  /** Campos de un QR con JSON o URL ({} si es texto simple), con las claves en minúsculas. */
  function camposQR(texto) {
    var t = String(texto === null || texto === undefined ? '' : texto).trim();
    var mapa = {};
    if (/^[{[]/.test(t)) {
      try {
        var o = JSON.parse(t);
        if (Array.isArray(o)) o = o[0];
        if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { mapa[k.toLowerCase()] = o[k]; });
        return mapa;
      } catch (e) { /* no es JSON */ }
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(www\.|\?)/i.test(t) || /[?&][^=\s&]+=/.test(t)) {
      try {
        var u = new URL(/^www\./i.test(t) ? 'http://' + t : t, 'http://x/');
        u.searchParams.forEach(function (val, k) { if (!(k.toLowerCase() in mapa)) mapa[k.toLowerCase()] = val; });
      } catch (e) { /* no es URL */ }
    }
    return mapa;
  }

  function primero(mapa, claves) {
    for (var i = 0; i < claves.length; i++) {
      var v = mapa[claves[i]];
      if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
    }
    return '';
  }

  /**
   * Datos para crear un producto a partir de lo escaneado: { codigo, nombre, precioVenta, precioCompra, categoria }.
   * Si el QR trae JSON o una URL con campos nombre / precio / costo / categoria (…), se toman; si no, solo el código.
   */
  function extraerDatos(texto) {
    var m = camposQR(texto);
    return {
      codigo: extraerCodigo(texto),
      nombre: primero(m, ['nombre', 'name', 'producto', 'descripcion', 'descripción', 'description', 'title']),
      precioVenta: primero(m, ['precio', 'precioventa', 'precio_venta', 'pv', 'price', 'pvp']),
      precioCompra: primero(m, ['costo', 'preciocompra', 'precio_compra', 'pc', 'cost']),
      categoria: primero(m, ['categoria', 'categoría', 'category'])
    };
  }

  /** "3*" (o "1.5*") al inicio: cantidad con multiplicador. Devuelve { cantidad, resto } o null. */
  function multiplicador(texto) {
    var m = /^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.*)$/.exec(texto || '');
    if (!m) return null;
    var c = U.r3(parseFloat(m[1].replace(',', '.')));
    return c > 0 ? { cantidad: c, resto: m[2] } : null;
  }

  /* ---------- Sonido ---------- */
  /** Pitido corto (ok) o dos tonos graves (no encontrado / error). */
  function pitar(ok) {
    if (!op().sonido) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = audio || new AC();
      if (audio.state === 'suspended' && audio.resume) audio.resume();
      var tonos = ok ? [[1760, 0, 0.08]] : [[330, 0, 0.16], [220, 0.2, 0.26]];
      tonos.forEach(function (t) {
        var osc = audio.createOscillator();
        var vol = audio.createGain();
        osc.type = 'square';
        osc.frequency.value = t[0];
        vol.gain.value = 0.06;
        osc.connect(vol);
        vol.connect(audio.destination);
        var s = audio.currentTime + t[1];
        osc.start(s);
        osc.stop(s + t[2]);
      });
      api.ultimoSonido = ok ? 'ok' : 'error';
    } catch (e) { /* sin sonido */ }
  }

  /* ---------- Pantallas donde se usa el lector ---------- */
  /**
   * Pantalla actual que recibe escaneos, o null. input = campo propio de escaneo (conserva el foco y lo
   * limpia la propia pantalla); conModal = qué modal se puede cerrar con un escaneo.
   */
  function contexto() {
    if (!activo() || U.$('#app').hidden) return null;
    var v = App.vistaActual();
    if (v === 'venta' && Auth.puedeVer('venta')) {
      return { input: '#pos-buscar', recibir: function (t, pre) { POS.escaneado(t, pre); }, conModal: POS.ticketAbierto };
    }
    if (v === 'ingresos' && Auth.puedeVer('ingresos')) {
      return { input: '#ing-scan', recibir: function (t, pre) { Ingresos.escaneado(t, pre); } };
    }
    if (v === 'productos' && Auth.puedeVer('productos')) {
      return { input: null, recibir: function (t) { Productos.escaneado(t); } };
    }
    if (v === 'codigos' && Auth.puedeVer('codigos')) {
      // foco: el campo de escaneo o, si se está eligiendo el producto de un código nuevo, el buscador por nombre
      // En el buscador por nombre, una ráfaga sin dígitos es alguien escribiendo rápido un nombre, no un escaneo
      return {
        input: '#cod-scan', foco: Codigos.campoFoco, recibir: function (t) { Codigos.escaneado(t); },
        aceptar: function (t, el) { return !(el && el.id === 'cod-nombre' && !/\d/.test(t)); }
      };
    }
    return null;
  }

  function editable(el) {
    if (!el) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    return el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color)$/i.test(el.type || '');
  }

  function reiniciar() { buffer = ''; objetivo = null; previo = null; }

  /** Quita del campo con foco los caracteres que escribió el lector (salvo en el campo propio de escaneo). */
  function restaurar(propio) {
    if (!objetivo || previo === null || !document.contains(objetivo) || objetivo === propio) return;
    if (objetivo.value === previo) return;
    objetivo.value = previo;
    objetivo.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function alTeclear(ev) {
    var ctx = contexto();
    if (!ctx) { if (buffer) reiniciar(); return; }
    if (ev.isComposing || ev.ctrlKey || ev.altKey || ev.metaKey) { reiniciar(); return; }
    var o = op();
    var t = ahora();
    if (ev.key && ev.key.length === 1) {
      if (!buffer || t - ultimo > o.msMax) {
        // Empieza una ráfaga nueva
        buffer = '';
        inicio = t;
        objetivo = document.activeElement;
        previo = editable(objetivo) && 'value' in objetivo ? objetivo.value : null;
      }
      buffer += ev.key;
      ultimo = t;
      return;
    }
    if (ev.key === 'Shift' || ev.key === 'CapsLock') return;
    if (ev.key !== o.sufijo) { reiniciar(); return; }
    // Tecla final: ¿fue una ráfaga del lector?
    var esLector = buffer.length >= o.minLargo && t - ultimo <= o.msMax * 2;
    // La pantalla puede descartar ráfagas que son escritura rápida (p. ej. un nombre en su buscador)
    if (esLector && ctx.aceptar && !ctx.aceptar(buffer, objetivo)) esLector = false;
    if (!esLector) { reiniciar(); return; }
    if (U.modalAbierto()) {
      // En la venta solo se acepta sobre el ticket recién registrado (se cierra y se sigue vendiendo).
      // Con otra ventana abierta (p. ej. el formulario de producto) el campo con foco recibe el código tal cual.
      if (!ctx.conModal || !ctx.conModal()) { reiniciar(); return; }
      U.cerrarModal();
    }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    var campo = ctx.input ? U.$(ctx.input) : null;
    var prefijo = !campo ? '' : objetivo === campo ? (previo || '') : campo.value;
    var texto = buffer;
    var msPorCar = buffer.length > 1 ? (ultimo - inicio) / (buffer.length - 1) : 0;
    restaurar(campo);
    reiniciar();
    api.ultimo = { texto: texto, msPorCaracter: Math.round(msPorCar * 10) / 10 };
    ctx.recibir(texto, prefijo);
  }

  /** Devuelve el foco al campo de escaneo si nadie está escribiendo en otro campo ni hay un modal. */
  function reenfocar(forzar) {
    var ctx = contexto();
    if (!ctx || !ctx.input || U.modalAbierto()) return;
    var a = document.activeElement;
    if (!forzar && editable(a)) return;
    var b = U.$(ctx.foco ? ctx.foco() : ctx.input);
    if (a !== b) b.focus();
  }

  function luego() { setTimeout(function () { reenfocar(false); }, 0); }

  function iniciar() {
    // Fase de captura: se ve la tecla antes que cualquier campo de la página
    document.addEventListener('keydown', alTeclear, true);
    document.addEventListener('click', luego);
    document.addEventListener('focusout', luego);
    window.addEventListener('focus', luego);
  }

  var api = {
    iniciar: iniciar, extraerCodigo: extraerCodigo, extraerDatos: extraerDatos, multiplicador: multiplicador, pitar: pitar, activo: activo,
    contexto: contexto,
    reenfocar: reenfocar, editable: editable,
    ultimo: null, ultimoSonido: null
  };
  return api;
})();
