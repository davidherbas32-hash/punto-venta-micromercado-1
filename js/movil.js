/* Página del teléfono: inicio de sesión, cámara como lector de códigos y pantalla de la computadora.
   Se abre desde el QR que muestra la computadora: https://<IP>:8766/movil.html?k=<TOKEN>
   (o dentro de la app de Android "Lector Punto de Venta", que carga esta misma página).
   1) Inicio de sesión con el usuario y la contraseña del Punto de Venta:
        POST /__movil/login {k, usuario, clave, equipo} → {sesion, rol, nombre, usuarioId}
        La sesión (no la contraseña) se guarda en localStorage junto con k: al volver a abrir no se pide
        otra vez hasta que venza (401 {"error":"sesion"}). Se recuerda el último usuario.
   2) Cada código: POST /__movil/escaneo {k, s, codigo, cantidad}. La computadora lo manda solo a la
      ventana de ese usuario: Cajera/Cajero → su carrito; Administrador → Ingreso de mercadería.
   3) Botones: POST /__movil/accion {k, s, accion}: caja "cobrar", "quitar_ultimo", "limpiar";
      administrador "registrar_ingreso", "limpiar_ingreso".
   4) Espejo: GET /__movil/pantalla?k&s&v (espera hasta 25 s) → {v, estado, pcConectada, usuario} con el
      carrito / ingreso que publica la ventana del usuario en la computadora.
   Errores: 401 token (volver a escanear el QR), 401 sesion, 401 clave (+restantes), 403 inactivo /
   cambiar_clave / accion, 429 bloqueado (+segundos).
   Decodifica con BarcodeDetector (Chrome para Android) o, si no existe, con ZXing (js/vendor).
   Dentro de la app de Android (window.AndroidApp, agente "LectorPuntoVenta/") no se muestran los pasos
   del navegador y se puede volver a escanear el QR de la computadora. */
'use strict';

(function () {
  var TOKEN = new URLSearchParams(location.search).get('k') || '';
  var FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];
  var REPETIDO_MS = 2000;     // El mismo código no se reenvía antes de 2 s
  var INTERVALO_MS = 150;     // Cada cuánto se analiza un cuadro de video
  var CLAVE_SESION = 'pv_movil_sesion';
  var CLAVE_USUARIO = 'pv_movil_usuario';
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

  var ses = null;             // { s, rol, nombre, usuarioId }
  var vuelta = 0;             // Aumenta al salir: las esperas anteriores se ignoran
  var pedidoPantalla = null;  // AbortController de la espera del espejo
  var reintento = null;
  var versionPantalla = 0;
  var pantalla = null;        // Última respuesta de /__movil/pantalla
  var esperandoCobro = false; // Se pidió COBRAR: se muestra hasta que la computadora responda
  var mensajeVisto = 0;
  var mensajeVistoT = 0;
  var tRepintar = null;
  var DURA_MENSAJE = 20000;  // Un aviso se muestra 20 s
  var equipo = '';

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

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function guardar(clave, valor) {
    try { if (valor === null) localStorage.removeItem(clave); else localStorage.setItem(clave, valor); } catch (e) { /* sin localStorage */ }
  }
  function leer(clave) {
    try { return localStorage.getItem(clave); } catch (e) { return null; }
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

  /* ---------- Nombre del teléfono (se muestra en la computadora: "📱 Moto G conectado") ---------- */
  function modeloDelAgente() {
    var ua = navigator.userAgent || '';
    var m = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?\s*[;)]/.exec(ua);
    var modelo = m ? m[1].trim() : '';
    if (/^(K|wv|Linux|U|Mobile)$/i.test(modelo) || /^[a-z]{2}[-_][a-z]{2}$/i.test(modelo)) modelo = '';
    if (modelo) return modelo;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) return 'Android';
    return '';
  }

  function calcularEquipo() {
    var armar = function (modelo) {
      modelo = String(modelo || '').replace(/\s+/g, ' ').trim();
      var n = EN_APP ? 'App Lector' + (modelo && modelo !== 'Android' ? ' (' + modelo + ')' : '') : (modelo || 'Teléfono');
      return n.length > 38 ? n.slice(0, 38) : n;
    };
    equipo = armar(modeloDelAgente());
    // Chrome reciente esconde el modelo en el agente: se pide aparte (si el navegador lo permite).
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        navigator.userAgentData.getHighEntropyValues(['model']).then(function (d) {
          if (d && d.model) equipo = armar(d.model);
        }).catch(function () { /* sin modelo */ });
      }
    } catch (e) { /* sin modelo */ }
  }

  /* ---------- Peticiones a la computadora ---------- */
  function post(ruta, datos) {
    return fetch(ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos),
      cache: 'no-store'
    }).then(function (r) {
      if (r.status === 204) return { status: 204, datos: null };
      return r.text().then(function (t) {
        var d = null;
        try { d = t ? JSON.parse(t) : null; } catch (e) { d = null; }
        return { status: r.status, datos: d };
      });
    });
  }

  /** Respuesta de error común (código de conexión o sesión vencidos). Devuelve true si la atendió. */
  function errorComun(r) {
    var err = r.datos && r.datos.error;
    if (r.status === 401 && err === 'token') { enlaceVencido(); return true; }
    if (r.status === 401 && err === 'sesion') { cerrarLocal('Su sesión terminó, vuelva a entrar.'); return true; }
    return false;
  }

  function enlaceVencido() {
    tokenMalo = true;
    salirDeTrabajo();
    guardar(CLAVE_SESION, null);
    ses = null;
    alerta('<strong>Vuelva a escanear el código QR de la computadora.</strong><br>' +
      'El enlace ya no es válido (en la computadora se generó un código nuevo o se apagó la opción).' +
      botonApp('Escanear el nuevo código QR', 'reconectar'));
    estado('Enlace vencido', 'error');
    mostrarLogin('');
    // En la app de Android no hace falta tocar nada: se vuelve sola a la pantalla del QR.
    if (EN_APP) setTimeout(function () { app('reconectar_vencido'); }, 2500);
  }

  /* ---------- Sesión ---------- */
  function nombreRol(rol) { return rol === 'admin' ? 'Administrador' : 'Cajera/Cajero'; }

  function leerSesion() {
    var d = null;
    try { d = JSON.parse(leer(CLAVE_SESION) || 'null'); } catch (e) { d = null; }
    if (!d || !d.s || d.k !== TOKEN || (d.rol !== 'admin' && d.rol !== 'cajero')) return null;
    return d;
  }

  function mostrarLogin(msg) {
    $('m-trabajo').hidden = true;
    $('m-login').hidden = false;
    $('m-salir').hidden = true;
    $('m-quien').hidden = true;
    $('m-titulo').textContent = '📷 Punto de Venta';
    document.body.classList.remove('rol-admin', 'rol-cajero');
    errorLogin(msg);
    var u = $('m-login-usuario');
    if (!u.value) u.value = leer(CLAVE_USUARIO) || '';
    $('m-login-clave').value = '';
    $('m-entrar').disabled = tokenMalo;
    if (!tokenMalo) estado('Sin sesión');
  }

  function errorLogin(msg) {
    var el = $('m-login-error');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function mensajeLogin(r) {
    var d = r.datos || {};
    if (d.error === 'clave') {
      var n = Number(d.restantes);
      if (!(n > 0)) return 'Usuario o contraseña incorrectos. Bloqueado por demasiados intentos. Espere 5 min.';
      return 'Usuario o contraseña incorrectos (' + (n === 1 ? 'queda 1 intento' : 'quedan ' + n + ' intentos') + ').';
    }
    if (d.error === 'bloqueado') return 'Bloqueado por demasiados intentos. Espere ' + Math.max(1, Math.ceil((Number(d.segundos) || 60) / 60)) + ' min.';
    if (d.error === 'inactivo') return 'Usuario desactivado.';
    if (d.error === 'cambiar_clave') return 'Debe entrar primero en la computadora para cambiar su contraseña.';
    return 'La computadora respondió ' + r.status + '. Intente de nuevo.';
  }

  function iniciarSesion(ev) {
    ev.preventDefault();
    if (tokenMalo) return;
    var usuario = $('m-login-usuario').value.trim();
    var clave = $('m-login-clave').value;
    if (!usuario || !clave) { errorLogin('Escriba su usuario y su contraseña.'); (usuario ? $('m-login-clave') : $('m-login-usuario')).focus(); return; }
    var boton = $('m-entrar');
    boton.disabled = true;
    boton.textContent = 'Entrando…';
    errorLogin('');
    post('/__movil/login', { k: TOKEN, usuario: usuario, clave: clave, equipo: equipo }).then(function (r) {
      if (r.status === 200 && r.datos && r.datos.sesion) {
        guardar(CLAVE_USUARIO, usuario);
        var nueva = { k: TOKEN, s: r.datos.sesion, rol: r.datos.rol, nombre: r.datos.nombre, usuarioId: r.datos.usuarioId };
        guardar(CLAVE_SESION, JSON.stringify(nueva));
        $('m-login-clave').value = '';
        entrar(nueva);
        return;
      }
      if (r.status === 401 && r.datos && r.datos.error === 'token') { enlaceVencido(); return; }
      errorLogin(mensajeLogin(r));
      $('m-login-clave').value = '';
      $('m-login-clave').focus();
      vibrar([80, 60, 80]);
    }).catch(function () {
      errorLogin('Sin conexión con la computadora. Revise que el teléfono esté en la misma red WiFi y que el Punto de Venta esté abierto.');
    }).then(function () {
      boton.disabled = tokenMalo;
      boton.textContent = 'ENTRAR';
    });
  }

  function entrar(d) {
    ses = d;
    tokenMalo = false;
    alerta('');
    var admin = ses.rol === 'admin';
    document.body.classList.toggle('rol-admin', admin);
    document.body.classList.toggle('rol-cajero', !admin);
    $('m-login').hidden = true;
    $('m-trabajo').hidden = false;
    $('m-salir').hidden = false;
    $('m-titulo').textContent = admin ? '📦 Ingresar productos' : '🧾 Cobrar';
    $('m-quien').hidden = false;
    $('m-quien').textContent = ses.nombre + ' · ' + nombreRol(ses.rol);
    var modo = $('m-modo');
    modo.className = 'm-modo' + (admin ? ' admin' : '');
    modo.textContent = admin ? 'Los códigos van a Ingreso de mercadería' : 'Los códigos van a su caja';
    pantalla = null;
    versionPantalla = 0;
    esperandoCobro = false;
    mensajeVisto = 0;
    $('m-historial').innerHTML = '<li class="m-vacio">Todavía no se envió ningún código.</li>';
    pintarEspejo();
    var mia = ++vuelta;
    esperarPantalla(mia);
    iniciarCamara();
  }

  /** Deja la pantalla de trabajo: corta la espera del espejo y apaga la cámara. */
  function salirDeTrabajo() {
    vuelta++;
    clearTimeout(reintento);
    if (pedidoPantalla) { try { pedidoPantalla.abort(); } catch (e) { /* nada */ } pedidoPantalla = null; }
    apagarCamara();
  }

  /** Vuelve al inicio de sesión (sesión vencida o cerrada) con un mensaje. */
  function cerrarLocal(msg) {
    salirDeTrabajo();
    ses = null;
    guardar(CLAVE_SESION, null);
    mostrarLogin(msg);
  }

  function cerrarSesion() {
    if (!ses) return;
    if (!window.confirm('¿Cerrar la sesión de ' + ses.nombre + ' en este teléfono?')) return;
    var s = ses.s;
    post('/__movil/salir', { k: TOKEN, s: s }).catch(function () { /* la sesión vence sola */ });
    $('m-login-usuario').value = leer(CLAVE_USUARIO) || '';
    cerrarLocal('');
    setTimeout(function () { $('m-login-clave').focus(); }, 0);
  }

  /* ---------- Envío de códigos ---------- */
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
    if (tokenMalo || !ses) { pitar(false); return Promise.resolve(false); }
    var cant = cantidad;
    return post('/__movil/escaneo', { k: TOKEN, s: ses.s, codigo: codigo, cantidad: cant }).then(function (r) {
      if (r.status === 204 || (r.status >= 200 && r.status < 300)) {
        historial(codigo, cant, true);
        mostrarUltimo(codigo + (cant !== 1 ? '  x' + cant : ''), true);
        fijarCantidad(1);
        return true;
      }
      if (!errorComun(r)) historial(codigo, cant, false, 'La computadora respondió ' + r.status);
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

  /* ---------- Botones (acciones en la computadora) ---------- */
  var TEXTOS_ACCION = {
    cobrar: 'Cobro enviado. Cobre en la computadora…',
    quitar_ultimo: 'Se pidió quitar el último producto.',
    limpiar: 'Se pidió vaciar el carrito.',
    registrar_ingreso: 'Registrando el ingreso en la computadora…',
    limpiar_ingreso: 'Se pidió vaciar la lista del ingreso.'
  };

  function accion(nombre) {
    if (!ses || tokenMalo) return;
    var est = pantalla && pantalla.estado;
    var n = est && Array.isArray(est.items) ? est.items.length : 0;
    if (nombre === 'limpiar' && !window.confirm('¿Vaciar el carrito? Se quitarán ' + n + ' producto(s).')) return;
    if (nombre === 'limpiar_ingreso' && !window.confirm('¿Vaciar la lista del ingreso? Se quitarán ' + n + ' producto(s).')) return;
    if (nombre === 'registrar_ingreso' && !window.confirm('¿Registrar el ingreso de ' + n + ' producto(s)' +
      (est && est.total ? ' por ' + est.total : '') + '? El stock se actualiza en la computadora.')) return;
    if (nombre === 'cobrar') {
      var uv = est && est.ultimaVenta;
      var marca = { numero: uv ? uv.numero : null, n: est && est.mensaje ? est.mensaje.n : 0, t: Date.now() };
      esperandoCobro = marca;
      setTimeout(function () { if (esperandoCobro === marca) { esperandoCobro = false; pintarAcciones(); } }, 20000);
    }
    mensajeLocal(TEXTOS_ACCION[nombre] || 'Enviado.', '');
    var botones = $('m-acciones').querySelectorAll('button');
    Array.prototype.forEach.call(botones, function (b) { b.disabled = true; });
    post('/__movil/accion', { k: TOKEN, s: ses.s, accion: nombre }).then(function (r) {
      if (r.status === 204) { vibrar(60); return; }
      esperandoCobro = false;
      if (errorComun(r)) return;
      mensajeLocal(r.status === 403 ? 'Esta acción no está permitida para su usuario.' : 'La computadora respondió ' + r.status + '.', 'error');
      pitar(false);
    }).catch(function () {
      esperandoCobro = false;
      mensajeLocal('Sin conexión con la computadora. Intente de nuevo.', 'error');
      pitar(false);
    }).then(function () { $('m-acciones').removeAttribute('data-html'); pintarAcciones(); });
  }

  var local = null; // Mensaje propio del teléfono { texto, clase, t }
  function mensajeLocal(texto, clase) {
    local = { texto: texto, clase: clase, t: Date.now() };
    pintarEspejo();
  }

  /* ---------- Espejo de la computadora ---------- */
  function esperarPantalla(mia) {
    if (mia !== vuelta || !ses) return;
    var ctrl = window.AbortController ? new AbortController() : null;
    pedidoPantalla = ctrl;
    var limite = setTimeout(function () { if (ctrl) ctrl.abort(); }, 35000);
    var url = '/__movil/pantalla?k=' + encodeURIComponent(TOKEN) + '&s=' + encodeURIComponent(ses.s) + '&v=' + versionPantalla;
    fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined }).then(function (r) {
      return r.text().then(function (t) {
        var d = null;
        try { d = t ? JSON.parse(t) : null; } catch (e) { d = null; }
        return { status: r.status, datos: d };
      });
    }).then(function (r) {
      clearTimeout(limite);
      if (mia !== vuelta) return;
      if (r.status !== 200 || !r.datos) {
        if (errorComun(r)) return;
        throw new Error('respuesta ' + r.status);
      }
      fallosPantalla = 0;
      pantalla = r.datos;
      versionPantalla = Number(pantalla.v) || 0;
      if (pantalla.usuario && pantalla.usuario.nombre) $('m-quien').textContent = pantalla.usuario.nombre + ' · ' + nombreRol(ses.rol);
      pintarEspejo();
      esperarPantalla(mia);
    }).catch(function () {
      clearTimeout(limite);
      if (mia !== vuelta) return;
      fallosPantalla++;
      pantalla = pantalla ? Object.assign({}, pantalla, { sinRed: true }) : { sinRed: true };
      pintarEspejo();
      reintento = setTimeout(function () { esperarPantalla(mia); }, Math.min(1500 * fallosPantalla, 8000));
    });
  }
  var fallosPantalla = 0;

  function indicador(texto, clase) { return '<span class="m-ind' + (clase ? ' ' + clase : '') + '">' + esc(texto) + '</span>'; }

  function hora(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function pintarEspejo() {
    if (!ses) return;
    var admin = ses.rol === 'admin';
    var p = pantalla || {};
    var est = p.estado && typeof p.estado === 'object' ? p.estado : null;
    var conectada = !!p.pcConectada && !p.sinRed && !!est && !est.sinSesion;
    var ind = '';
    if (p.sinRed) ind += indicador('Sin conexión con la computadora', 'error');
    else ind += indicador(conectada ? 'Computadora: conectada' : 'Computadora: sin conexión', conectada ? 'ok' : 'error');
    if (!admin && est && !est.sinSesion) ind += indicador(est.cajaAbierta ? 'Caja: abierta' : 'Caja: cerrada', est.cajaAbierta ? 'ok' : 'error');
    $('m-indicadores').innerHTML = ind;
    if (p.sinRed) estado('Sin conexión', 'error');
    else if (!tokenMalo) estado(conectada ? 'Conectado' : 'Sin la computadora', conectada ? 'ok' : 'error');

    // Mensaje: el último de la computadora o el propio del teléfono (el más nuevo)
    var msg = null;
    if (est && est.mensaje && est.mensaje.texto) msg = { texto: est.mensaje.texto, clase: est.mensaje.error ? 'error' : 'ok', n: est.mensaje.n };
    if (msg && msg.n !== mensajeVisto) { mensajeVisto = msg.n; mensajeVistoT = Date.now(); local = null; }
    if (msg && Date.now() - mensajeVistoT > DURA_MENSAJE) msg = null; // Los avisos se ven un rato
    if (local && Date.now() - local.t > DURA_MENSAJE) local = null;
    if (local) msg = local;
    clearTimeout(tRepintar);
    if (msg) tRepintar = setTimeout(pintarEspejo, DURA_MENSAJE + 100);
    if (!p.sinRed && (!est || est.sinSesion || !p.pcConectada)) {
      msg = { texto: 'Abra sesión como ' + ses.nombre + ' en la computadora' + (admin ? '.' : ' (pantalla Venta).'), clase: 'error' };
    }
    var m = $('m-mensaje');
    m.hidden = !msg;
    m.className = 'm-mensaje' + (msg && msg.clase ? ' ' + msg.clase : '');
    m.textContent = msg ? msg.texto : '';

    var info = $('m-info');
    var lista = $('m-lista');
    var items = est && Array.isArray(est.items) ? est.items : [];
    var htmlInfo = '';
    var claseInfo = 'm-info';
    if (admin) {
      // A dónde van los escaneos del administrador (según la pantalla abierta en la computadora)
      var modo = $('m-modo');
      var txtModo = est && est.pantalla === 'codigos' ? 'Los códigos van a Asignar códigos de barras'
        : est && est.pantalla === 'productos' ? 'Los códigos van a Productos' : 'Los códigos van a Ingreso de mercadería';
      if (modo.textContent !== txtModo) modo.textContent = txtModo;
    }
    if (admin && est && est.pantalla === 'codigos' && est.codigos) {
      var cs = est.codigos;
      var uc = cs.ultimo;
      if (cs.pendiente) {
        htmlInfo = 'Código nuevo <b>' + esc(cs.pendiente) + '</b>: elija el producto en la computadora.';
      } else if (cs.objetivo) {
        htmlInfo = 'Escanee el código de <b>' + esc(cs.objetivo) + '</b>.';
      } else if (uc && uc.estado === 'asignado') {
        htmlInfo = 'Código asignado a <b>' + esc(uc.nombre) + '</b> (' + esc(uc.codigo) + ')';
      } else if (uc && uc.estado === 'existe') {
        htmlInfo = 'Código ' + esc(uc.codigo) + ' ya asignado a <b>' + esc(uc.nombre) + '</b>';
      } else if (uc && uc.estado === 'error') {
        htmlInfo = esc(uc.texto);
        claseInfo += ' error';
      } else {
        htmlInfo = 'Escanee un producto para ponerle su código de barras.';
      }
      htmlInfo += '<br>Faltan <b>' + esc(cs.faltan) + '</b> de ' + esc(cs.total) + ' productos sin código de barras.';
    } else if (admin) {
      var u = est && est.ultimo;
      if (u && u.noExiste) {
        htmlInfo = 'Código <b>' + esc(u.codigo) + '</b> no existe — créelo en la computadora.';
        claseInfo += ' error';
      } else if (u) {
        htmlInfo = 'Último: <b>' + esc(u.nombre) + '</b><br>Código ' + esc(u.codigo) + ' · Stock actual: <b>' + esc(u.stock) + '</b>' + (u.unidad ? ' ' + esc(u.unidad) : '');
      }
      if (est && est.ultimoIngreso && !items.length) {
        htmlInfo = (htmlInfo ? htmlInfo + '<br>' : '') + 'Ingreso registrado ✓ ' + esc(est.ultimoIngreso.productos) + ' producto(s) por <b>' +
          esc(est.ultimoIngreso.total) + '</b> · ' + esc(est.ultimoIngreso.hora);
      }
    } else if (est && est.ultimaVenta && !items.length) {
      htmlInfo = 'Venta registrada ✓ N° ' + esc(est.ultimaVenta.numero) + ' · <b>' + esc(est.ultimaVenta.total) + '</b>' +
        (est.ultimaVenta.cambio ? ' · Cambio: ' + esc(est.ultimaVenta.cambio) : '') + ' · ' + esc(est.ultimaVenta.hora);
    }
    if (esperandoCobro && est && ((est.ultimaVenta ? est.ultimaVenta.numero : null) !== esperandoCobro.numero ||
      (est.mensaje ? est.mensaje.n : 0) !== esperandoCobro.n)) esperandoCobro = false;
    info.hidden = !htmlInfo;
    info.className = claseInfo;
    info.innerHTML = htmlInfo;

    if (!items.length) {
      lista.innerHTML = '<li class="m-vacio">' + (admin ? 'La lista del ingreso está vacía. Escanee los productos que llegaron.'
        : 'El carrito está vacío. Escanee los productos.') + '</li>';
    } else {
      lista.innerHTML = items.map(function (it) {
        return '<li><span class="m-l-cant">' + esc(it.cantidad) + (it.unidad && it.unidad !== 'u.' ? ' ' + esc(it.unidad) : '') + '</span>' +
          '<span class="m-l-nombre">' + esc(it.nombre) + (admin && it.costo ? ' <small>a ' + esc(it.costo) + '</small>' : '') + '</span>' +
          '<span class="m-l-monto">' + esc(admin ? it.monto : it.subtotal) + '</span></li>';
      }).join('') + (est.mas ? '<li class="m-vacio">… y ' + esc(est.mas) + ' más (vea la computadora)</li>' : '');
    }
    $('m-total').innerHTML = items.length && est.total ? '<span>' + (admin ? 'Total al costo' : 'Total') + '</span><span id="m-total-monto">' + esc(est.total) + '</span>' : '';
    pintarAcciones();
  }

  function pintarAcciones() {
    if (!ses) return;
    var admin = ses.rol === 'admin';
    var p = pantalla || {};
    var est = p.estado && typeof p.estado === 'object' && !p.estado.sinSesion ? p.estado : null;
    var listo = !!est && !!p.pcConectada && !p.sinRed;
    var hay = listo && Array.isArray(est.items) && est.items.length > 0;
    var cont = $('m-acciones');
    var html = admin
      ? '<button type="button" class="m-btn m-btn-primario m-principal" data-accion="registrar_ingreso"' + (hay ? '' : ' disabled') + '>REGISTRAR INGRESO</button>' +
        '<button type="button" class="m-btn m-btn-peligro" data-accion="limpiar_ingreso"' + (hay ? '' : ' disabled') + '>Vaciar lista</button>'
      : '<button type="button" class="m-btn m-btn-primario m-principal" data-accion="cobrar"' + (hay && est.cajaAbierta ? '' : ' disabled') + '>' +
          (esperandoCobro ? 'COBRANDO…' : 'COBRAR' + (hay && est.total ? ' ' + esc(est.total) : '')) + '</button>' +
        '<button type="button" class="m-btn" data-accion="quitar_ultimo"' + (hay ? '' : ' disabled') + '>Quitar último</button>' +
        '<button type="button" class="m-btn m-btn-peligro" data-accion="limpiar"' + (hay ? '' : ' disabled') + '>Vaciar</button>';
    if (cont.getAttribute('data-html') !== html) {
      cont.innerHTML = html;
      cont.setAttribute('data-html', html);
    }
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
      return;
    }
    if (flujo || encendiendo) return;
    encendiendo = true;
    $('m-iniciar').hidden = true;
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    }).then(function (s) {
      encendiendo = false;
      if (!ses) { s.getTracks().forEach(function (t) { t.stop(); }); return null; } // Se cerró la sesión mientras se encendía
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
      if (!ses) { apagarCamara(); return; } // Se cerró la sesión mientras se encendía
      ciclo();
    }).catch(function (err) { encendiendo = false; sinCamara(err); });
  }
  var encendiendo = false;

  function apagarCamara() {
    clearTimeout(temporizador);
    if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); });
    flujo = null; pista = null; linterna = false; pausado = false;
    try { video.srcObject = null; } catch (e) { /* nada */ }
    $('m-linterna').classList.remove('activo');
    $('m-linterna').hidden = true;
    $('m-pausa').hidden = true;
    $('m-pausa').textContent = '⏸ Pausar';
    $('m-iniciar').hidden = false;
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
    if (pausado) video.pause(); else { video.play(); ciclo(); }
  }

  /* ---------- Inicio ---------- */
  function iniciar() {
    calcularEquipo();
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
      input.value = ''; // Se puede escribir el siguiente mientras se envía
      enviar(codigo).then(function (ok) {
        if (ok) pitar(true);
        else if (!input.value) input.value = codigo; // No se envió: el código vuelve al campo
      });
    });
    $('m-acciones').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-accion]');
      if (b && !b.disabled) accion(b.getAttribute('data-accion'));
    });
    $('m-login-form').addEventListener('submit', iniciarSesion);
    $('m-ver-clave').addEventListener('click', function () {
      var c = $('m-login-clave');
      c.type = c.type === 'password' ? 'text' : 'password';
      this.setAttribute('aria-label', c.type === 'password' ? 'Mostrar la contraseña' : 'Ocultar la contraseña');
    });
    $('m-salir').addEventListener('click', cerrarSesion);
    document.addEventListener('visibilitychange', function () {
      if (EN_APP) {
        // En la app la cámara se libera en segundo plano y se vuelve a encender al regresar.
        if (document.visibilityState === 'hidden') apagarCamara();
        else if (!flujo && ses) iniciarCamara();
      } else if (document.visibilityState === 'visible' && flujo && !pausado) {
        ciclo(); // Al volver a la página se reanuda el análisis
      }
      // Al volver, el espejo se actualiza enseguida (el teléfono pudo cortar la espera en segundo plano)
      if (document.visibilityState === 'visible' && ses && fallosPantalla) {
        clearTimeout(reintento);
        if (pedidoPantalla) { try { pedidoPantalla.abort(); } catch (e) { /* nada */ } }
        var mia = ++vuelta;
        esperarPantalla(mia);
      }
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
        '(botón “📱 Conectar teléfono” en la cabecera).' + botonApp('Escanear el nuevo código QR', 'reconectar'));
      estado('Sin conexión', 'error');
      mostrarLogin('');
      return;
    }
    var guardada = leerSesion();
    if (guardada) { entrar(guardada); return; }
    guardar(CLAVE_SESION, null); // Sesión de otro código de conexión: ya no vale
    mostrarLogin('');
    setTimeout(function () { ($('m-login-usuario').value ? $('m-login-clave') : $('m-login-usuario')).focus(); }, 0);
  }

  iniciar();
})();
