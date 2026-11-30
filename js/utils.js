/* Utilidades generales: escape HTML, dinero, fechas, modales y avisos. */
'use strict';

var U = (function () {
  /** Escapa texto para insertarlo de forma segura en HTML. */
  function esc(valor) {
    if (valor === null || valor === undefined) return '';
    return String(valor)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Redondea a 2 decimales evitando errores de coma flotante. */
  function r2(n) {
    n = Number(n);
    if (!isFinite(n)) return 0;
    return Math.round((n + (n >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
  }

  /** Redondea cantidades (permite fracciones, p. ej. kg) a 3 decimales. */
  function r3(n) {
    n = Number(n);
    if (!isFinite(n)) return 0;
    return Math.round(n * 1000) / 1000;
  }

  /** Suma y resta de cantidades (stock) en milésimas enteras: 37.5 kg − 0.625 kg sin errores de coma flotante. */
  function sumaCant(a, b) { return (Math.round(Number(a || 0) * 1000) + Math.round(Number(b || 0) * 1000)) / 1000; }
  function restaCant(a, b) { return (Math.round(Number(a || 0) * 1000) - Math.round(Number(b || 0) * 1000)) / 1000; }

  /** Multiplica precio x cantidad trabajando en centavos. */
  function mul(precio, cantidad) {
    return r2(Math.round(Number(precio) * 100) * Number(cantidad) / 100);
  }

  /** Suma una lista de montos trabajando en centavos enteros. */
  function sum(lista) {
    var c = 0;
    for (var i = 0; i < lista.length; i++) c += Math.round(Number(lista[i] || 0) * 100);
    return c / 100;
  }

  /** Resta b de a en centavos. */
  function sub(a, b) {
    return (Math.round(Number(a || 0) * 100) - Math.round(Number(b || 0) * 100)) / 100;
  }

  /** Convierte texto de entrada (acepta coma decimal) a número. */
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (v === null || v === undefined) return 0;
    var s = String(v).trim().replace(/\s/g, '').replace(',', '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }

  function moneda() {
    return (window.DB && DB.data && DB.data.config && DB.data.config.moneda) || 'Bs.';
  }

  /** Formatea un monto, p. ej. "Bs. 1,234.50". */
  function fmt(n) {
    var v = r2(n);
    var neg = v < 0;
    var partes = Math.abs(v).toFixed(2).split('.');
    partes[0] = partes[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + moneda() + ' ' + partes.join('.');
  }

  /** Formatea cantidades (enteras o con hasta 3 decimales). */
  function fmtCant(n) {
    var v = r3(n);
    return Number.isInteger(v) ? String(v) : String(v);
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function fmtFecha(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** Fecha local en formato AAAA-MM-DD (para inputs type=date). */
  function fechaInput(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /** Inicio y fin (ms) del rango local entre dos fechas AAAA-MM-DD. */
  function rangoDia(desde, hasta) {
    var a = desde ? new Date(desde + 'T00:00:00').getTime() : -Infinity;
    var b = hasta ? new Date(hasta + 'T23:59:59.999').getTime() : Infinity;
    return [a, b];
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }

  /* ---------- Avisos (toasts) ---------- */
  function toast(msg, tipo) {
    var cont = $('#toasts');
    if (!cont) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (tipo || 'ok');
    el.textContent = msg;
    cont.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 2600);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3000);
  }

  /* ---------- Modal ---------- */
  var alCerrarModal = null;

  /**
   * Abre un modal. op: { titulo, html, botones: [{texto, clase, accion}], ancho, alCerrar, alAbrir }
   * Si accion devuelve false, el modal no se cierra.
   */
  function modal(op) {
    cerrarModal(true);
    var fondo = $('#modal-fondo');
    var caja = $('#modal');
    caja.style.maxWidth = op.ancho || '560px';
    var botones = (op.botones || []).map(function (b, i) {
      return '<button type="button" class="btn ' + esc(b.clase || '') + '" data-i="' + i + '">' + esc(b.texto) + '</button>';
    }).join('');
    caja.innerHTML =
      '<div class="modal-cab"><h3>' + esc(op.titulo || '') + '</h3>' +
      '<button type="button" class="modal-x" aria-label="Cerrar">&times;</button></div>' +
      '<div class="modal-cuerpo">' + (op.html || '') + '</div>' +
      (botones ? '<div class="modal-pie">' + botones + '</div>' : '');
    fondo.hidden = false;
    alCerrarModal = op.alCerrar || null;
    $('.modal-x', caja).onclick = function () { cerrarModal(); };
    $$('.modal-pie button', caja).forEach(function (btn) {
      btn.onclick = function () {
        var b = op.botones[Number(btn.getAttribute('data-i'))];
        var r = b.accion ? b.accion(caja) : undefined;
        if (r !== false) cerrarModal();
      };
    });
    // Enviar formulario con Enter = primer botón primario
    var form = $('form', caja);
    if (form) {
      form.onsubmit = function (e) {
        e.preventDefault();
        var prim = $('.modal-pie .btn.primario', caja);
        if (prim) prim.click();
      };
    }
    if (op.alAbrir) op.alAbrir(caja);
    var primero = $('[autofocus]', caja) || $('.modal-cuerpo input, .modal-cuerpo select, .modal-cuerpo textarea', caja);
    // Enfocar el primer campo, salvo que el usuario (o un lector de códigos) ya esté escribiendo en el modal
    if (primero) {
      setTimeout(function () {
        if (caja.contains(document.activeElement) && document.activeElement !== caja) return;
        primero.focus();
        if (primero.select) primero.select();
      }, 30);
    }
    return caja;
  }

  function cerrarModal(silencioso) {
    var fondo = $('#modal-fondo');
    if (!fondo || fondo.hidden) return;
    fondo.hidden = true;
    $('#modal').innerHTML = '';
    var cb = alCerrarModal;
    alCerrarModal = null;
    if (cb && !silencioso) cb();
  }

  function modalAbierto() {
    var f = $('#modal-fondo');
    return !!(f && !f.hidden);
  }

  /** Descarga un texto como archivo. */
  function descargar(nombre, contenido, tipo) {
    var blob = new Blob([contenido], { type: tipo || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); document.body.removeChild(a); }, 500);
  }

  return {
    esc: esc, r2: r2, r3: r3, mul: mul, sumaCant: sumaCant, restaCant: restaCant, sum: sum, sub: sub, num: num, fmt: fmt, fmtCant: fmtCant,
    fmtFecha: fmtFecha, fechaInput: fechaInput, rangoDia: rangoDia, uid: uid,
    $: $, $$: $$, toast: toast, modal: modal, cerrarModal: cerrarModal,
    modalAbierto: modalAbierto, descargar: descargar, moneda: moneda
  };
})();
