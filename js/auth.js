/* Usuarios y sesión: inicio de sesión, roles y permisos. */
'use strict';

var Auth = (function () {
  var CLAVE_SESION = 'pos_sesion';
  var memoria = null; // Respaldo si sessionStorage no está disponible

  var ROLES = {
    // El administrador entra solo al panel de administración (no vende).
    admin: { nombre: 'Administrador', vistas: ['productos', 'ventas', 'caja', 'reportes', 'usuarios', 'config'] },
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

  /** Intenta iniciar sesión. Devuelve { ok, error, usuario }. */
  function iniciarSesion(nombreUsuario, clave) {
    var u = DB.porUsuario(nombreUsuario);
    if (!u || !claveCorrecta(u, clave)) {
      return { ok: false, error: 'Usuario o contraseña incorrectos.' };
    }
    if (!u.activo) {
      return { ok: false, error: 'Este usuario está desactivado. Consulte con el administrador.' };
    }
    escribirSesion({ id: u.id, desde: new Date().toISOString() });
    DB.registrarIngreso(u.id);
    return { ok: true, usuario: u };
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
    usuario: usuario, iniciarSesion: iniciarSesion, cerrarSesion: cerrarSesion,
    esAdmin: esAdmin, puedeVer: puedeVer, vistas: vistas, exigirSesion: exigirSesion,
    exigirAdmin: exigirAdmin, exigirCajero: exigirCajero, nombreRol: nombreRol
  };
})();
