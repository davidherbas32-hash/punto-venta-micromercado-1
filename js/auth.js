/* Usuarios y sesión: inicio de sesión, roles y permisos. */
'use strict';

var Auth = (function () {
  var CLAVE_SESION = 'pos_sesion';
  var memoria = null; // Respaldo si sessionStorage no está disponible

  var ROLES = {
    // El administrador entra solo al panel de administración (no vende).
    admin: {
      nombre: 'Administrador',
      vistas: ['productos', 'codigos', 'categorias', 'ingresos', 'auditoria', 'ventas', 'caja', 'movimientos',
        'clientes', 'empleados', 'reportes', 'usuarios', 'config']
    },
    // La cajera entra solo al punto de venta.
    cajero: { nombre: 'Cajera/Cajero', vistas: ['venta', 'caja', 'misventas'] }
  };

  /* ---------- Contraseñas ---------- */
  function nuevaSal() {
    var bytes = [];
    try {
      var arr = new Uint8Array(16);
      window.crypto.getRandomValues(arr);
      bytes = Array.prototype.slice.call(arr);
    } catch (e) {
      for (var i = 0; i < 16; i++) bytes.push(Math.floor(Math.random() * 256));
    }
    return bytes.map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function hashClave(sal, clave) {
    return SHA256.hex(sal + ':' + String(clave));
  }

  function claveCorrecta(u, clave) {
    return !!(u && u.sal && u.hash && hashClave(u.sal, clave) === u.hash);
  }

  /* ---------- Sesión (sessionStorage: se pierde al cerrar la ventana) ---------- */
  function leerSesion() {
    var crudo = null;
    try { crudo = sessionStorage.getItem(CLAVE_SESION); } catch (e) { crudo = memoria; }
    if (!crudo) return null;
    try { return JSON.parse(crudo); } catch (e) { return null; }
  }

  function escribirSesion(obj) {
    var txt = obj ? JSON.stringify(obj) : null;
    memoria = txt;
    try {
      if (txt) sessionStorage.setItem(CLAVE_SESION, txt);
      else sessionStorage.removeItem(CLAVE_SESION);
    } catch (e) { /* se usa la copia en memoria */ }
  }

  /** Usuario con sesión iniciada (o null si no hay sesión válida). */
  function usuario() {
    var s = leerSesion();
    if (!s || !s.id) return null;
    var u = DB.usuario(s.id);
    if (!u || !u.activo) return null;
    return u;
  }

  /** Texto "m:ss" para un tiempo en milisegundos. */
  function minutos(ms) {
    var s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  /**
   * Intenta iniciar sesión. Devuelve { ok, error, usuario, bloqueadoMs }.
   * Tras 5 contraseñas incorrectas seguidas la cuenta se bloquea 5 minutos.
   */
  function iniciarSesion(nombreUsuario, clave) {
    var u = DB.porUsuario(nombreUsuario);
    if (!u) return { ok: false, error: 'Usuario o contraseña incorrectos.' };
    var resta = DB.bloqueoRestante(u);
    if (resta) {
      return {
        ok: false, bloqueadoMs: resta,
        error: 'Cuenta bloqueada por demasiados intentos fallidos. Intente de nuevo en ' + minutos(resta) + ' min.'
      };
    }
    // Usuario importado de MICROMARK que todavía no entró: su contraseña se verifica con iniciarSesionMicromark
    if (!(u.sal && u.hash) && u.hashMicromark) return { ok: false, micromark: true };
    if (!claveCorrecta(u, clave)) return intentoFallido(u);
    return concluirIngreso(u);
  }

  function intentoFallido(u) {
    var r = DB.registrarIntentoFallido(u.id);
    if (r.bloqueadoMs) {
      return {
        ok: false, bloqueadoMs: r.bloqueadoMs,
        error: 'Demasiados intentos fallidos. La cuenta quedó bloqueada por ' + minutos(r.bloqueadoMs) + ' min.'
      };
    }
    return {
      ok: false,
      error: 'Usuario o contraseña incorrectos. Le queda' + (r.restantes === 1 ? '' : 'n') + ' ' + r.restantes +
        ' intento' + (r.restantes === 1 ? '' : 's') + ' antes del bloqueo.'
    };
  }

  function concluirIngreso(u) {
    if (!u.activo) {
      return { ok: false, error: 'Este usuario está desactivado. Consulte con el administrador.' };
    }
    escribirSesion({ id: u.id, desde: new Date().toISOString() });
    DB.registrarIngreso(u.id);
    return { ok: true, usuario: u };
  }

  /**
   * Primer ingreso de un usuario importado de MICROMARK PRO (tiene hashMicromark y todavía no tiene
   * contraseña propia): el programa de escritorio verifica la contraseña con el formato de MICROMARK
   * (POST /__micromark/clave: bcrypt o sha256 antiguo). Si es correcta se guarda en el formato propio
   * (sal + SHA-256) y se borra la de MICROMARK, así los ingresos siguientes funcionan sin el archivo viejo.
   * Los intentos fallidos y el bloqueo cuentan igual que siempre. Devuelve una promesa con el mismo
   * resultado que iniciarSesion.
   */
  function iniciarSesionMicromark(nombreUsuario, clave) {
    var u = DB.porUsuario(nombreUsuario);
    if (!u) return Promise.resolve({ ok: false, error: 'Usuario o contraseña incorrectos.' });
    if (u.sal && u.hash) return Promise.resolve(iniciarSesion(nombreUsuario, clave));
    var resta = DB.bloqueoRestante(u);
    if (resta) {
      return Promise.resolve({
        ok: false, bloqueadoMs: resta,
        error: 'Cuenta bloqueada por demasiados intentos fallidos. Intente de nuevo en ' + minutos(resta) + ' min.'
      });
    }
    var hash = u.hashMicromark;
    return fetch('/__micromark/clave', {
      method: 'POST', headers: { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash: hash, clave: String(clave) })
    }).then(function (r) {
      if (!r.ok) throw new Error('respuesta ' + r.status);
      return r.json();
    }).then(function (res) {
      var actual = DB.usuario(u.id); // Pudo recargarse el estado mientras se verificaba
      if (!actual) return { ok: false, error: 'Usuario o contraseña incorrectos.' };
      if (actual.sal && actual.hash) return iniciarSesion(nombreUsuario, clave);
      if (!res || res.ok !== true) return intentoFallido(actual);
      DB.migrarClaveMicromark(actual.id, clave);
      return concluirIngreso(actual);
    }, function () {
      return { ok: false, error: 'No se pudo verificar la contraseña de MICROMARK: este usuario entra por primera vez y se necesita el programa de escritorio (PuntoVenta.exe). Intente de nuevo.' };
    });
  }

  function cerrarSesion() {
    escribirSesion(null);
  }

  /* ---------- Permisos ---------- */
  function esAdmin() {
    var u = usuario();
    return !!(u && u.rol === 'admin');
  }

  function puedeVer(vista) {
    var u = usuario();
    if (!u || !ROLES[u.rol]) return false;
    return ROLES[u.rol].vistas.indexOf(vista) >= 0;
  }

  function vistas() {
    var u = usuario();
    return u && ROLES[u.rol] ? ROLES[u.rol].vistas.slice() : [];
  }

  /** Lanza un error si no hay sesión iniciada (o falta el cambio obligatorio de contraseña). Devuelve el usuario. */
  function exigirSesion(permitirCambioPendiente) {
    var u = usuario();
    if (!u) throw new Error('Debe iniciar sesión.');
    if (u.debeCambiarClave && !permitirCambioPendiente) throw new Error('Debe cambiar su contraseña antes de continuar.');
    return u;
  }

  /** Lanza un error si el usuario actual no es administrador. */
  function exigirAdmin() {
    var u = exigirSesion();
    if (u.rol !== 'admin') throw new Error('Solo el administrador puede realizar esta acción.');
    return u;
  }

  /** Lanza un error si el usuario actual no es cajera/cajero (solo ellas venden y abren caja). */
  function exigirCajero() {
    var u = exigirSesion();
    if (u.rol !== 'cajero') throw new Error('Solo las cajeras pueden vender y abrir caja. El administrador no usa el punto de venta.');
    return u;
  }

  function nombreRol(rol) {
    return ROLES[rol] ? ROLES[rol].nombre : String(rol || '');
  }

  return {
    ROLES: ROLES, nuevaSal: nuevaSal, hashClave: hashClave, claveCorrecta: claveCorrecta,
    usuario: usuario, iniciarSesion: iniciarSesion, iniciarSesionMicromark: iniciarSesionMicromark, cerrarSesion: cerrarSesion,
    esAdmin: esAdmin, puedeVer: puedeVer, vistas: vistas, exigirSesion: exigirSesion,
    exigirAdmin: exigirAdmin, exigirCajero: exigirCajero, nombreRol: nombreRol, minutos: minutos
  };
})();
