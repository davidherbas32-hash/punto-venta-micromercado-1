/* Página del teléfono: usa la cámara como lector de códigos y envía cada código a la caja.
   Se abre desde el QR que muestra la computadora: https://<IP>:8766/movil.html?k=<TOKEN>
   Cada lectura: POST /__movil/escaneo  { k, codigo, cantidad }  → 204 enviado / 401 token no válido.
   Decodifica con BarcodeDetector (Chrome para Android) o, si no existe, con ZXing (js/vendor).
   Dentro de la app de Android "Lector Punto de Venta" (window.AndroidApp, agente "LectorPuntoVenta/")
   no se muestran los pasos del navegador y se puede volver a escanear el QR de la computadora. */
'use strict';

(function () {
  var TOKEN = new URLSearchParams(location.search).get('k') || '';
  var FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];
  var REPETIDO_MS = 2000;     // El mismo código no se reenvía antes de 2 s
  var INTERVALO_MS = 150;     // Cada cuánto se analiza un cuadro de video
  var video = document.getElementById('m-video');
  var flujo = null;           // MediaStream de la cámara
  var pista = null;           // Pista de video (para la linterna)
  var linterna = false;
  var pausado = false;
  var analizar = null;        // function(): Promise<string|null>
  var temporizador = null;
  var ultimo = { codigo: '', t: 0 };
  var cantidad = 1;
  var tokenMalo = false;
  var audio = null;
  var EN_APP = !!(window.AndroidApp && window.AndroidApp.postMessage) || /LectorPuntoVenta\//.test(navigator.userAgent || '');

  function $(id) { return document.getElementById(id); }

  function estado(txt, clase) {
    var el = $('m-estado');
    el.textContent = txt;
    el.className = 'm-estado' + (clase ? ' ' + clase : '');
  }

  function alerta(html) {
    var el = $('m-alerta');
    el.hidden = !html;
    el.innerHTML = html || '';
  }

  /* ---------- App de Android ---------- */
  function app(accion) {
    if (!window.AndroidApp || !window.AndroidApp.postMessage) return false;
    window.AndroidApp.postMessage(JSON.stringify({ accion: accion }));
    return true;
  }

  // Botón dentro de la alerta que pide a la app volver a la pantalla de escanear el QR.
  function botonApp(texto, accion) {
    if (!EN_APP) return '';
    return '<br><button type="button" class="m-btn m-btn-primario m-btn-app" data-app="' + accion + '">' + esc(texto) + '</button>';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  /* ---------- Sonido y vibración ---------- */
  function pitar(ok) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = audio || new AC();
      if (audio.state === 'suspended' && audio.resume) audio.resume();
      (ok ? [[1760, 0, 0.09]] : [[330, 0, 0.16], [220, 0.2, 0.26]]).forEach(function (t) {
        var o = audio.createOscillator(), g = audio.createGain();
        o.type = 'square'; o.frequency.value = t[0]; g.gain.value = 0.08;
        o.connect(g); g.connect(audio.destination);
        var s = audio.currentTime + t[1];
        o.start(s); o.stop(s + t[2]);
      });
    } catch (e) { /* sin sonido */ }
  }

  function vibrar(ms) {
    // En la app vibra el propio Android (el navegador lo bloquea hasta el primer toque).
    if (EN_APP && window.AndroidApp && window.AndroidApp.postMessage) {
      window.AndroidApp.postMessage(JSON.stringify({ accion: 'vibrar', patron: ms }));
      return;
    }
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* sin vibración */ }
  }

  /* ---------- Envío a la computadora ---------- */
  function historial(codigo, cant, ok, msg) {
    var ul = $('m-historial');
    var vacio = ul.querySelector('.m-vacio');
    if (vacio) ul.removeChild(vacio);
    var li = document.createElement('li');
    li.className = ok ? 'ok' : 'error';
    li.innerHTML = (ok ? 'Enviado ✓ ' : '✕ ') + '<code>' + esc(codigo) + '</code>' + (cant !== 1 ? ' <b>x' + esc(cant) + '</b>' : '') +
      (msg ? '<small>' + esc(msg) + '</small>' : '') + '<time>' + new Date().toLocaleTimeString() + '</time>';
    ul.insertBefore(li, ul.firstChild);
    while (ul.children.length > 30) ul.removeChild(ul.lastChild);
  }

  function mostrarUltimo(codigo, ok) {
    var el = $('m-ultimo');
    el.hidden = false;
    el.className = 'm-ultimo ' + (ok ? 'ok' : 'error');
    el.textContent = (ok ? '✓ ' : '✕ ') + codigo;
    clearTimeout(mostrarUltimo.t);
    mostrarUltimo.t = setTimeout(function () { el.hidden = true; }, 2500);
  }

  function fijarCantidad(n) {
    cantidad = n;
    Array.prototype.forEach.call(document.querySelectorAll('.m-cant'), function (b) {
      var act = Number(b.getAttribute('data-cant')) === n;
      b.classList.toggle('activo', act);
      b.setAttribute('aria-checked', act ? 'true' : 'false');
    });
  }

  function enviar(codigo) {
    codigo = String(codigo || '').trim();
    if (!codigo) return Promise.resolve(false);
    if (tokenMalo) { pitar(false); return Promise.resolve(false); }
    var cant = cantidad;
    return fetch('/__movil/escaneo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ k: TOKEN, codigo: codigo, cantidad: cant }),
      cache: 'no-store'
    }).then(function (r) {
      if (r.status === 204 || r.ok) {
        historial(codigo, cant, true);
        mostrarUltimo(codigo + (cant !== 1 ? '  x' + cant : ''), true);
        fijarCantidad(1);
        estado('Conectado', 'ok');
        return true;
      }
      if (r.status === 401) {
        tokenMalo = true;
        alerta('<strong>Vuelva a escanear el código QR de la computadora.</strong><br>' +
          'El enlace ya no es válido (la caja generó uno nuevo o se apagó la opción).' +
          botonApp('Escanear el nuevo código QR', 'reconectar'));
        estado('Enlace vencido', 'error');
        historial(codigo, cant, false, 'Enlace vencido');
      } else {
        historial(codigo, cant, false, 'La computadora respondió ' + r.status);
      }
      pitar(false); vibrar([80, 60, 80]);
      mostrarUltimo(codigo, false);
      return false;
    }).catch(function () {
      historial(codigo, cant, false, 'Sin conexión con la computadora');
      estado('Sin conexión', 'error');
      pitar(false); vibrar([80, 60, 80]);
      mostrarUltimo(codigo, false);
      return false;
    });
  }

  function leido(codigo) {
    var t = Date.now();
    if (codigo === ultimo.codigo && t - ultimo.t < REPETIDO_MS) { ultimo.t = t; return; }
    ultimo = { codigo: codigo, t: t };
    vibrar(80);
    pitar(true);
    enviar(codigo);
  }

  /* ---------- Decodificadores ---------- */
  function conBarcodeDetector() {
    return BarcodeDetector.getSupportedFormats().then(function (sop) {
      var formatos = FORMATOS.filter(function (f) { return sop.indexOf(f) >= 0; });
      if (!formatos.length) throw new Error('sin formatos');
      var det = new BarcodeDetector({ formats: formatos });
      return function () {
        return det.detect(video).then(function (r) { return r.length ? r[0].rawValue : null; });
      };
    });
  }

  function cargarZXing() {
    if (window.ZXing) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = 'js/vendor/zxing.min.js';
      s.onload = ok;
      s.onerror = function () { mal(new Error('No se pudo cargar el lector de códigos.')); };
      document.head.appendChild(s);
    });
  }

  function conZXing() {
    return cargarZXing().then(function () {
      var Z = window.ZXing;
      var hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A,
        Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.QR_CODE]);
      var lector = new Z.MultiFormatReader();
      lector.setHints(hints);
      var lienzo = document.createElement('canvas');
      var ctx = lienzo.getContext('2d', { willReadFrequently: true });
      return function () {
        var w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) return Promise.resolve(null);
        // Se analiza a lo sumo 800 px de ancho (más rápido en teléfonos modestos)
        var k = Math.min(1, 800 / w);
        lienzo.width = Math.round(w * k);
        lienzo.height = Math.round(h * k);
        ctx.drawImage(video, 0, 0, lienzo.width, lienzo.height);
        try {
          var bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(lienzo)));
          return Promise.resolve(lector.decodeWithState(bmp).getText());
        } catch (e) {
          return Promise.resolve(null); // No hay código en este cuadro
        } finally {
          lector.reset();
        }
      };
    });
  }

  function decodificador() {
    if ('BarcodeDetector' in window) return conBarcodeDetector().catch(conZXing);
    return conZXing();
  }

  function ciclo() {
    clearTimeout(temporizador);
    if (!flujo || pausado || !analizar) return;
    analizar().then(function (codigo) {
      if (codigo) leido(codigo);
    }).catch(function () { /* cuadro no válido */ }).then(function () {
      temporizador = setTimeout(ciclo, INTERVALO_MS);
    });
  }

  /* ---------- Cámara ---------- */
  function sinCamara(err) {
    var nombre = err && err.name;
    if (EN_APP && (nombre === 'NotAllowedError' || nombre === 'SecurityError')) {
      alerta('<strong>No hay permiso para usar la cámara.</strong><br>' +
        'Toque “Encender cámara” y elija <b>Permitir</b>. Si no aparece la pregunta: Ajustes del teléfono → ' +
        'Aplicaciones → Lector Punto de Venta → Permisos → Cámara → Permitir.<br>Mientras tanto puede escribir los códigos a mano.' +
        botonApp('⚙ Abrir los permisos de la app', 'ajustes'));
    } else if (nombre === 'NotAllowedError' || nombre === 'SecurityError') {
      alerta('<strong>No hay permiso para usar la cámara.</strong><br>' +
        'Toque el ícono a la izquierda de la dirección (candado, ⓘ o la ✖ roja) → <b>Permisos</b> → <b>Cámara</b> → <b>Permitir</b>, ' +
        'y vuelva a cargar la página.<br>' +
        'Si el navegador dice <i>“Este sitio web no puede solicitarte permiso”</i>, alguna aplicación está dibujando encima ' +
        'de la pantalla (burbujas de chat, paneles laterales, filtro de luz azul, grabador de pantalla). Ciérrela o use el ' +
        'camino del ícono de arriba.<br>Mientras tanto puede escribir los códigos a mano.');
    } else if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') {
      alerta('<strong>No se encontró una cámara en este teléfono.</strong> Puede escribir los códigos a mano.');
    } else {
      alerta('<strong>No se pudo encender la cámara.</strong> ' + esc(err && err.message ? err.message : '') +
        '<br>Cierre otras aplicaciones que usen la cámara y toque “Encender cámara”. También puede escribir los códigos a mano.');
    }
    $('m-iniciar').hidden = false;
    estado('Sin cámara', 'error');
  }

  function iniciarCamara() {
    if (EN_APP && (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)) {
      sinCamara({ message: 'Este teléfono no permite usar la cámara en la app.' });
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alerta('<strong>La cámara solo funciona en una conexión segura (https).</strong><br>' +
        'Abra la dirección que muestra la computadora, que empieza con <b>https://</b>. Si aparece ' +
        '“La conexión no es privada”, toque <b>Avanzado → Continuar</b> (o “Acceder al sitio”). ' +
        'Mientras tanto puede escribir los códigos a mano.');
      $('m-iniciar').hidden = true;
      estado('Sin cámara', 'error');
      return;
    }
    $('m-iniciar').hidden = true;
    estado('Encendiendo la cámara…');
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    }).then(function (s) {
      flujo = s;
      pista = s.getVideoTracks()[0];
      video.srcObject = s;
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* se reproduce al tocar */ });
      alerta('');
      $('m-pausa').hidden = false;
      try {
        var cap = pista.getCapabilities ? pista.getCapabilities() : {};
        $('m-linterna').hidden = !cap.torch;
      } catch (e) { $('m-linterna').hidden = true; }
      return decodificador();
    }).then(function (fn) {
      if (!fn) return;
      analizar = fn;
      estado(tokenMalo ? 'Enlace vencido' : 'Apunte al código', tokenMalo ? 'error' : 'ok');
      ciclo();
    }).catch(sinCamara);
  }

  function cambiarLinterna() {
    if (!pista) return;
    linterna = !linterna;
    pista.applyConstraints({ advanced: [{ torch: linterna }] }).then(function () {
      $('m-linterna').classList.toggle('activo', linterna);
    }).catch(function () {
      linterna = false;
      $('m-linterna').hidden = true;
    });
  }

  function pausar() {
    pausado = !pausado;
    $('m-pausa').textContent = pausado ? '▶ Seguir' : '⏸ Pausar';
    if (pausado) { video.pause(); estado('En pausa'); } else { video.play(); estado('Apunte al código', 'ok'); ciclo(); }
  }

  /* ---------- Inicio ---------- */
  function iniciar() {
    $('m-iniciar').addEventListener('click', iniciarCamara);
    $('m-linterna').addEventListener('click', cambiarLinterna);
    $('m-pausa').addEventListener('click', pausar);
    $('m-cantidades').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-cant]');
      if (b) fijarCantidad(Number(b.getAttribute('data-cant')));
    });
    $('m-manual').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var input = $('m-codigo');
      var codigo = input.value.trim();
      if (!codigo) { input.focus(); return; }
      enviar(codigo).then(function (ok) { if (ok) { input.value = ''; pitar(true); } });
    });
    document.addEventListener('visibilitychange', function () {
      if (EN_APP) {
        // En la app la cámara se libera en segundo plano y se vuelve a encender al regresar.
        if (document.visibilityState === 'hidden') {
          clearTimeout(temporizador);
          if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); });
          flujo = null; pista = null; linterna = false;
          $('m-linterna').classList.remove('activo');
        } else if (!flujo) {
          iniciarCamara();
        }
        return;
      }
      // Al volver a la página se reanuda el análisis
      if (document.visibilityState === 'visible' && flujo && !pausado) ciclo();
    });
    if (EN_APP) {
      document.body.classList.add('en-app');
      $('m-app').hidden = false;
      $('m-cambiar').addEventListener('click', function () {
        if (window.confirm('¿Conectar a otra computadora? Habrá que escanear su código QR.')) app('reconectar');
      });
      $('m-alerta').addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-app]');
        if (b) app(b.getAttribute('data-app'));
      });
    }
    if (!TOKEN) {
      tokenMalo = true;
      alerta('<strong>Falta el código de conexión.</strong><br>Vuelva a escanear el código QR de la computadora ' +
        '(en la caja: botón “📱 Conectar teléfono”).' + botonApp('Escanear el nuevo código QR', 'reconectar'));
      estado('Sin conexión', 'error');
    }
    iniciarCamara();
  }

  iniciar();
})();
