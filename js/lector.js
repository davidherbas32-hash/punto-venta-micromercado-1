/* Lector de códigos de barras / QR en modo teclado (USB o Bluetooth HID).
   El lector "escribe" el código muy rápido (pocos ms entre caracteres) y termina con Enter o Tab.
   Con la opción activada (Configuración → Lector de códigos) en la pantalla de venta:
   - se detecta el escaneo aunque el foco esté en otro campo y se agrega el producto por código;
   - el buscador conserva el foco (sin quitárselo a modales ni a campos donde se está escribiendo);
   - "3*" escrito antes de escanear agrega 3 unidades;
   - de un QR con URL o JSON se extrae el código (codigo / code / id…). */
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

  /* ---------- Detección en la pantalla de venta ---------- */
  function enVenta() {
    return activo() && !U.$('#app').hidden && Auth.puedeVer('venta') && App.vistaActual() === 'venta';
  }

  function editable(el) {
    if (!el) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    return el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color)$/i.test(el.type || '');
  }

  function reiniciar() { buffer = ''; objetivo = null; previo = null; }

  /** Quita del campo con foco los caracteres que escribió el lector. */
  function restaurar() {
    if (!objetivo || previo === null || !document.contains(objetivo) || objetivo.id === 'pos-buscar') return;
    if (objetivo.value === previo) return;
    objetivo.value = previo;
    objetivo.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function alTeclear(ev) {
    if (!enVenta()) { if (buffer) reiniciar(); return; }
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
    if (!esLector) { reiniciar(); return; }
    if (U.modalAbierto()) {
      // Solo se acepta sobre el ticket de la venta recién registrada (se cierra y se sigue vendiendo)
      if (!POS.ticketAbierto()) { reiniciar(); return; }
      U.cerrarModal();
    }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    var buscar = U.$('#pos-buscar');
    var prefijo = objetivo === buscar ? (previo || '') : buscar.value;
    var texto = buffer;
    var msPorCar = buffer.length > 1 ? (ultimo - inicio) / (buffer.length - 1) : 0;
    restaurar();
    reiniciar();
    api.ultimo = { texto: texto, msPorCaracter: Math.round(msPorCar * 10) / 10 };
    POS.escaneado(texto, prefijo);
  }

  /** Devuelve el foco al buscador si nadie está escribiendo en otro campo ni hay un modal. */
  function reenfocar(forzar) {
    if (!enVenta() || U.modalAbierto()) return;
    var a = document.activeElement;
    if (!forzar && editable(a)) return;
    var b = U.$('#pos-buscar');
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
    iniciar: iniciar, extraerCodigo: extraerCodigo, pitar: pitar, activo: activo,
    reenfocar: reenfocar, editable: editable,
    ultimo: null, ultimoSonido: null
  };
  return api;
})();
