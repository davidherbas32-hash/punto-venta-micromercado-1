/* Importación desde MICROMARK PRO (programa anterior de la tienda, Python + SQLite).

   El programa de escritorio (micromark.go) busca la base de MICROMARK, la COPIA y lee la copia
   (el original nunca se modifica) y entrega las tablas tal cual. Aquí se convierten al formato de
   esta aplicación, se muestra una vista previa y, al confirmar, se reemplazan los datos de una vez.

   Rutas (solo con PuntoVenta.exe; con file:// o en el teléfono no existen y la función se oculta):
     GET  /__micromark/buscar  -> {bases:[{ruta, modificado, tamano, conteos}]}
     POST /__micromark/leer    {ruta} -> {copia, tablas:{usuarios:[...], ...}}
     POST /__micromark/subir   (cuerpo = archivo .db) -> igual que leer
     POST /__micromark/clave   {hash, clave} -> {ok}  (lo usa Auth en el primer ingreso de cada usuario)

   Decisiones de la conversión (ver también README, "Pasar de MICROMARK PRO al Punto de Venta"):
   - Ids estables con prefijo "mm-" (mm-p-12 = producto 12): volver a importar nunca duplica.
   - El stock actual de MICROMARK es la verdad: importar ventas, ingresos o conteos NO cambia el stock.
   - Fechas: los textos sin zona horaria se interpretan según lo que muestre la propia base (se compara
     ventas.fecha con ventas.fecha_creacion, que SQLite guarda en UTC); los que traen zona se toman tal cual.
   - Todo se arma y se verifica en memoria; si algo falla no se toca nada (todo o nada).
   - Además se guarda el contenido completo de las tablas originales (archivoMicromark) para no perder
     ningún dato aunque no tenga lugar en esta aplicación. */
'use strict';

var Micromark = (function () {
  var NOMBRE_TIENDA = 'Distribuidora San Miguel Arcángel';
  var CARPETA_TIENDA = 'distribuidorasanmiguelarcangel';
  var NOMBRE_POR_DEFECTO = 'Micromercado';
  var FILAS_POR_PARTE = 2000; // Filas por registro del archivo de tablas originales
  var TABLAS = ['usuarios', 'categorias', 'productos', 'ventas', 'detalle_ventas', 'clientes', 'empleados', 'asistencia',
    'ingresos', 'auditorias_inventario', 'detalle_auditoria_inventario', 'ingresos_auditoria'];
  var NOMBRES_TABLA = {
    usuarios: 'Usuarios', categorias: 'Categorías', productos: 'Productos', ventas: 'Ventas', detalle_ventas: 'Líneas de venta',
    clientes: 'Clientes', empleados: 'Empleados', asistencia: 'Asistencia', ingresos: 'Ingresos',
    auditorias_inventario: 'Auditorías de inventario', detalle_auditoria_inventario: 'Detalle de auditorías',
    ingresos_auditoria: 'Ingresos de auditorías'
  };
  var ROLES = { admin: 'admin', supervisor: 'admin', cajero: 'cajero' };

  function e(s) { return U.esc(s); }
  function txt(v) { return String(v === null || v === undefined ? '' : v).trim(); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function clave(v) { return txt(v).toLowerCase().replace(/\s+/g, ' '); }
  function esperar() { return new Promise(function (ok) { setTimeout(ok, 0); }); }

  /** Solo con el programa de escritorio (PuntoVenta.exe): sirve las rutas /__micromark y agrega la etiqueta de versión. */
  function disponible() {
    return !!(window.Persistencia && Persistencia.activo() && document.getElementById('pv-version') && window.fetch);
  }

  /* ---------- Comunicación con el programa de escritorio ---------- */
  function pedir(url, op) {
    op = op || {};
    op.headers = Object.assign({ 'X-PuntoVenta': '1' }, op.headers || {});
    op.cache = 'no-store';
    return fetch(url, op).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (err) { j = null; }
        if (!r.ok) throw new Error((j && j.error) || txt(t) || ('el programa respondió ' + r.status));
        if (!j) throw new Error('respuesta no válida del programa');
        return j;
      });
    });
  }
  /**
   * Bases de MICROMARK encontradas. Se descarta la propia base de este programa (PuntoVentaMicromercado\puntoventa.db
   * y sus copias): también tiene tablas "usuarios", "productos" y "ventas", pero no "detalle_ventas".
   */
  function buscar() {
    return pedir('/__micromark/buscar').then(function (r) {
      return (r.bases || []).filter(function (b) {
        var ruta = String(b.ruta || '').replace(/\\/g, '/').toLowerCase();
        return !/\/puntoventamicromercado\//.test(ruta) && !/\/puntoventa[^\/]*\.db$/.test(ruta) &&
          b.conteos && b.conteos.detalle_ventas !== undefined;
      });
    });
  }

  /** ¿Las tablas leídas son de MICROMARK? (y no, por ejemplo, la base de datos de este mismo programa) */
  function validarTablas(tablas) {
    var t = tablas || {};
    var f = (t.productos || [])[0] || (t.usuarios || [])[0] || (t.ventas || [])[0];
    if (!Array.isArray(t.productos) || !Array.isArray(t.ventas) || !Array.isArray(t.usuarios)) throw new Error('el archivo no tiene las tablas de MICROMARK.');
    if (f && Object.prototype.hasOwnProperty.call(f, 'datos') && Object.prototype.hasOwnProperty.call(f, 'orden')) {
      throw new Error('ese archivo es la base de datos de este Punto de Venta, no la de MICROMARK.');
    }
  }
  function leer(ruta) {
    return pedir('/__micromark/leer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ruta: ruta }) });
  }
  function subir(archivo) {
    return pedir('/__micromark/subir', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: archivo });
  }

  /* ---------- Fechas ---------- */
  /**
   * Interpreta una fecha de MICROMARK: 'AAAA-MM-DD HH:MM:SS(.ffffff)', ISO con 'T' y zona ('+00:00', 'Z'),
   * solo fecha 'AAAA-MM-DD' o 'DD/MM/AAAA HH:MM'. Devuelve {ms, naive, soloFecha} donde ms son los
   * milisegundos tomando la hora escrita como si fuera UTC (naive) o el instante exacto (con zona).
   */
  function leerFecha(v) {
    var s = txt(v);
    if (!s) return null;
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(s);
    var y, mo, d, h, mi, se, frac, zona;
    if (m) {
      y = +m[1]; mo = +m[2]; d = +m[3]; h = m[4]; mi = m[5]; se = m[6]; frac = m[7]; zona = m[8];
    } else {
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
      if (!m) return null;
      d = +m[1]; mo = +m[2]; y = +m[3]; h = m[4]; mi = m[5]; se = m[6];
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2200) return null;
    var ms = Date.UTC(y, mo - 1, d, +(h || 0), +(mi || 0), +(se || 0), frac ? Math.round(Number('0.' + frac) * 1000) : 0);
    if (!isFinite(ms)) return null;
    if (zona) {
      if (zona.toUpperCase() !== 'Z') {
        var zm = /^([+-])(\d{2}):?(\d{2})?$/.exec(zona);
        var min = +zm[2] * 60 + +(zm[3] || 0);
        ms -= (zm[1] === '-' ? -1 : 1) * min * 60000;
      }
      return { ms: ms, naive: false, soloFecha: false };
    }
    return { ms: ms, naive: true, soloFecha: h === undefined };
  }

  /**
   * ¿En qué hora están las fechas sin zona? Se comparan ventas.fecha y ventas.fecha_creacion (esta la pone
   * SQLite con CURRENT_TIMESTAMP, en UTC) en las ventas que tienen ambas sin zona. Si la diferencia mediana
   * es casi una cantidad entera de horas (dentro de ±14 h), las fechas son hora local con ese desfase
   * (p. ej. +4 h = Bolivia, UTC−4); si es ~0, están en UTC. Si no se puede verificar, se asume UTC como
   * hace MICROMARK al mostrarlas (DATE(fecha, 'localtime')).
   */
  function detectarHora(ventas) {
    var comparables = 0, difs = [], conZona = 0, sinZona = 0;
    ventas.forEach(function (v) {
      var f = leerFecha(v.fecha);
      if (f && !f.naive) conZona++;
      if (f && f.naive) sinZona++;
      var c = leerFecha(v.fecha_creacion);
      if (!f || !c || !f.naive || !c.naive || f.soloFecha || c.soloFecha) return;
      comparables++;
      var h = (c.ms - f.ms) / 3600000;
      if (Math.abs(h) <= 14) difs.push(h);
    });
    var r = { desfase: 0, verificado: false, comparables: comparables, cercanas: difs.length, mediana: null, conZona: conZona, sinZona: sinZona };
    if (!difs.length || difs.length < comparables * 0.5) return r;
    difs.sort(function (a, b) { return a - b; });
    var n = difs.length;
    var med = n % 2 ? difs[(n - 1) / 2] : (difs[n / 2 - 1] + difs[n / 2]) / 2;
    r.mediana = Math.round(med * 100) / 100;
    var entero = Math.round(med);
    if (Math.abs(med - entero) > 0.25) return r;
    r.desfase = entero;
    r.verificado = true;
    return r;
  }

  function zonaTexto(desfase) {
    if (!desfase) return 'UTC';
    var h = -desfase;
    return 'UTC' + (h < 0 ? '−' : '+') + Math.abs(h);
  }

  function textoHora(hora) {
    var t;
    if (hora.verificado && hora.desfase) {
      t = 'Las fechas de MICROMARK sin zona horaria están en HORA LOCAL de la tienda (' + zonaTexto(hora.desfase) + '): verificado ' +
        'comparando la fecha de ' + hora.cercanas + ' venta(s) con su fecha de registro (diferencia mediana ' + hora.mediana + ' h). ' +
        'Se convierten a la hora exacta y se muestran en la hora de esta computadora.';
    } else if (hora.verificado) {
      t = 'Las fechas de MICROMARK sin zona horaria están en UTC: verificado comparando la fecha de ' + hora.cercanas +
        ' venta(s) con su fecha de registro (diferencia mediana ' + hora.mediana + ' h). Se muestran en la hora de esta computadora.';
    } else {
      t = 'No se pudo verificar la zona horaria con las fechas de registro (' + hora.comparables + ' venta(s) comparables, ' + hora.cercanas +
        ' cercanas): se asume UTC, igual que MICROMARK al mostrarlas. Se muestran en la hora de esta computadora.';
    }
    if (hora.conZona) t += ' ' + hora.conZona + ' venta(s) traen la zona horaria escrita (p. ej. +00:00) y se toman tal cual.';
    return t;
  }

  /* ---------- Conversión ---------- */
  /**
   * Convierte las tablas de MICROMARK al formato de esta aplicación (todo en memoria).
   * origen: {ruta, copia, nombre, manual, modificado}; actual: DB.data (para conservar configuración y cuentas).
   * Devuelve { datos, resumen }. Lanza un error si la verificación final no cuadra.
   */
  function convertir(tablas, origen, actual) {
    var T = function (n) { return Array.isArray(tablas[n]) ? tablas[n] : []; };
    var avisos = [];
    var porId = function (a, b) { return num(a.id) - num(b.id); };
    var hora = detectarHora(T('ventas'));
    var malas = 0;
    /** ISO de una fecha. utc = columna con CURRENT_TIMESTAMP (siempre UTC). */
    var fecha = function (v, utc) {
      var f = leerFecha(v);
      if (!f) { if (txt(v)) malas++; return null; }
      var ms = f.ms;
      if (f.naive) {
        if (f.soloFecha) ms += 12 * 3600000; // Solo fecha: mediodía (no cambia de día al convertir)
        if (!utc) ms += hora.desfase * 3600000;
      }
      return new Date(ms).toISOString();
    };
    var soloFecha = function (v) {
      var s = txt(v);
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
      if (m) return m[0];
      var f = leerFecha(s);
      return f ? new Date(f.ms).toISOString().slice(0, 10) : '';
    };
    var ahora = new Date().toISOString();
    var cfgActual = (actual && actual.config) || {};

    /* Usuarios */
    var mmUsuarios = T('usuarios').slice().sort(porId);
    var adminMM = mmUsuarios.some(function (u) { return num(u.activo === null || u.activo === undefined ? 1 : u.activo) !== 0 && ROLES[clave(u.rol)] === 'admin'; });
    var actuales = (actual && actual.usuarios) || [];
    var usuarios = [];
    var porUsuario = {}, porNombre = {}, nombreRepetido = {};
    var conservados = actuales.filter(function (u) {
      if (/^mm-u-/.test(u.id)) return false; // Los importados antes se vuelven a importar
      var fabrica = clave(u.usuario) === 'admin' && u.debeCambiarClave && Auth.claveCorrecta(u, 'admin123');
      if (fabrica && adminMM) return false; // La cuenta inicial admin/admin123 se quita si MICROMARK tiene un administrador
      return true;
    });
    var tomados = {};
    conservados.forEach(function (u) { tomados[clave(u.usuario)] = u; });
    var rolesVistos = {};
    var quitados = [];
    mmUsuarios.forEach(function (m) {
      var nombreUsuario = txt(m.username).replace(/\s+/g, '') || ('usuario' + m.id);
      var rolMM = clave(m.rol) || 'cajero';
      var rol = ROLES[rolMM] || 'cajero';
      if (!ROLES[rolMM]) avisos.push('El usuario "' + nombreUsuario + '" tiene el rol "' + m.rol + '" en MICROMARK: se importa como Cajera/Cajero.');
      rolesVistos[rolMM] = rol;
      var previo = tomados[clave(nombreUsuario)];
      if (previo) {
        var fabrica = clave(previo.usuario) === 'admin' && previo.debeCambiarClave;
        if (fabrica) {
          nombreUsuario = nombreUsuario + '_mm';
          avisos.push('MICROMARK no tiene un administrador activo: se conserva la cuenta inicial "admin" y el usuario "' + m.username + '" de MICROMARK se importa como "' + nombreUsuario + '".');
        } else {
          conservados = conservados.filter(function (x) { return x !== previo; });
          quitados.push(previo.usuario);
        }
      }
      var id = 'mm-u-' + m.id;
      var existente = actuales.find(function (x) { return x.id === id; });
      var u = {
        id: id, usuario: nombreUsuario, nombre: txt(m.nombre) || nombreUsuario, rol: rol,
        activo: num(m.activo === null || m.activo === undefined ? 1 : m.activo) !== 0,
        debeCambiarClave: false, creado: fecha(m.fecha_creacion, true) || ahora,
        ultimoAcceso: fecha(m.ultimo_acceso), ultimoIngreso: fecha(m.ultimo_acceso),
        intentosFallidos: 0, bloqueadoHasta: null, rolMicromark: txt(m.rol), importado: 'micromark', mmId: m.id
      };
      if (existente && existente.sal && existente.hash) {
        // Ya entró antes con esta aplicación: se conserva su contraseña (ya convertida)
        u.sal = existente.sal; u.hash = existente.hash;
        if (existente.ultimoIngreso) { u.ultimoIngreso = existente.ultimoIngreso; u.ultimoAcceso = existente.ultimoAcceso || u.ultimoAcceso; }
      } else {
        u.hashMicromark = txt(m.password);
        if (!u.hashMicromark) avisos.push('El usuario "' + nombreUsuario + '" no tiene contraseña en MICROMARK: el administrador debe asignarle una en Usuarios.');
      }
      tomados[clave(nombreUsuario)] = u;
      usuarios.push(u);
      porUsuario[clave(m.username)] = u;
      var kn = clave(u.nombre);
      if (porNombre[kn]) nombreRepetido[kn] = true; else porNombre[kn] = u;
    });
    if (quitados.length) avisos.push('Usuario(s) de esta aplicación reemplazados por el de MICROMARK con el mismo nombre de usuario: ' + quitados.join(', ') + '.');
    var defaultQuitado = adminMM && actuales.some(function (u) { return !/^mm-u-/.test(u.id) && clave(u.usuario) === 'admin' && u.debeCambiarClave; });
    usuarios = conservados.concat(usuarios);
    /** Usuario por texto de MICROMARK (ventas.cajero, ingresos.usuario…): primero nombre de usuario, luego nombre. */
    var usuarioDe = function (t) {
      var k = clave(t);
      if (!k) return null;
      return porUsuario[k] || (!nombreRepetido[k] && porNombre[k]) || null;
    };

    /* Categorías */
    var categorias = [], catPorId = {}, catPorNombre = {};
    T('categorias').slice().sort(porId).forEach(function (c) {
      var nombre = txt(c.nombre) || ('Categoría ' + c.id);
      var k = clave(nombre);
      if (catPorNombre[k]) { catPorId[c.id] = catPorNombre[k]; avisos.push('Categoría repetida "' + nombre + '": se une con "' + catPorNombre[k].nombre + '".'); return; }
      var cat = {
        id: 'mm-c-' + c.id, nombre: nombre.slice(0, 40), descripcion: txt(c.descripcion),
        activo: num(c.activo === null || c.activo === undefined ? 1 : c.activo) !== 0, creado: fecha(c.fecha_creacion, true) || ahora,
        importado: 'micromark', mmId: c.id
      };
      categorias.push(cat);
      catPorId[c.id] = cat;
      catPorNombre[k] = cat;
    });

    /* Productos */
    var mmProductos = T('productos').slice().sort(porId);
    var ocupados = {};
    mmProductos.forEach(function (p) { if (txt(p.codigo)) ocupados[txt(p.codigo)] = true; });
    var interno = 0;
    var nuevoInterno = function () {
      var c;
      do { interno++; c = 'G' + String(interno).padStart(4, '0'); } while (ocupados[c]);
      ocupados[c] = true;
      return c;
    };
    var vistos = {};
    var productos = [], prodPorId = {}, prodPorCodigo = {};
    var nGranel = 0, nInternos = 0, nInactivos = 0, sinCategoria = 0;
    mmProductos.forEach(function (p) {
      var nombre = txt(p.nombre) || ('Producto ' + p.id);
      var codigo = txt(p.codigo);
      var esInterno = false;
      if (!codigo || vistos[codigo]) {
        if (codigo) avisos.push('Código repetido "' + codigo + '" en "' + nombre + '": se le asigna un código interno.');
        codigo = nuevoInterno();
        esInterno = true;
        nInternos++;
      }
      vistos[codigo] = true;
      var cat = catPorId[p.categoria_id];
      if (!cat) sinCategoria++;
      var unidad = unidadPorNombre(nombre);
      if (unidad) nGranel++;
      var prod = {
        id: 'mm-p-' + p.id, codigo: codigo, codigoInterno: esInterno, codigosAlternos: [], unidad: unidad || 'unidad', granel: !!unidad, presentacion: null,
        nombre: nombre, categoria: cat ? cat.nombre : 'General', ubicacion: txt(p.ubicacion),
        precioCompra: U.r2(num(p.precio_costo)), precioVenta: U.r2(num(p.precio_venta)),
        stock: U.r3(num(p.stock)), stockMinimo: U.r3(p.stock_minimo === null || p.stock_minimo === undefined ? 0 : num(p.stock_minimo)),
        inactivo: num(p.activo === null || p.activo === undefined ? 1 : p.activo) === 0,
        creado: fecha(p.fecha_creacion, true) || ahora, importado: 'micromark', mmId: p.id
      };
      if (prod.inactivo) nInactivos++;
      productos.push(prod);
      prodPorId[p.id] = prod;
      if (!prodPorCodigo[txt(p.codigo)]) prodPorCodigo[txt(p.codigo)] = prod;
    });
    if (sinCategoria) avisos.push(sinCategoria + ' producto(s) sin categoría válida en MICROMARK: quedan en "General".');

    /* Clientes */
    var clientes = [], cliPorNombre = {}, cliRepetido = {}, cliPorId = {};
    T('clientes').slice().sort(porId).forEach(function (c) {
      var catCli = clave(c.categoria);
      var cli = {
        id: 'mm-cl-' + c.id, nombre: txt(c.nombre), apellido: txt(c.apellido), documento: txt(c.cedula) || ('MM-' + c.id), telefono: '',
        limiteCredito: U.r2(num(c.limite_credito)), creditoUsado: U.r2(num(c.credito_usado)),
        categoria: DB.CATEGORIAS_CLIENTE.indexOf(catCli) >= 0 ? catCli : 'regular',
        activo: clave(c.estado || 'activo') === 'activo', creado: fecha(c.fecha_registro, true) || ahora,
        importado: 'micromark', mmId: c.id
      };
      if (catCli && DB.CATEGORIAS_CLIENTE.indexOf(catCli) < 0) cli.categoriaMicromark = txt(c.categoria);
      clientes.push(cli);
      cliPorId[c.id] = cli;
      var k = clave(cli.nombre + ' ' + cli.apellido);
      if (cliPorNombre[k]) cliRepetido[k] = true; else cliPorNombre[k] = cli;
    });

    /* Ventas */
    var lineasPorVenta = {};
    var mmDetalle = T('detalle_ventas').slice().sort(porId);
    mmDetalle.forEach(function (l) { (lineasPorVenta[l.venta_id] || (lineasPorVenta[l.venta_id] = [])).push(l); });
    var metodos = {}; // original -> {destino, cantidad}
    var lineasHuerfanas = 0, ventasSinLineas = 0, ventasSinFecha = 0, sinUsuario = {};
    var numerosUsados = {}, sinNumero = [], maxNumero = 0;
    var ventas = [];
    var mmVentasOrden = T('ventas').slice().sort(porId);
    var ventaIds = {};
    mmVentasOrden.forEach(function (v) { ventaIds[v.id] = true; });
    mmVentasOrden.forEach(function (v) {
      var fv = fecha(v.fecha) || fecha(v.fecha_creacion, true);
      if (!fv) { ventasSinFecha++; fv = ahora; }
      var met = metodoPago(v.metodo_pago);
      var mk = txt(v.metodo_pago) || '(vacío)';
      if (!metodos[mk]) metodos[mk] = { destino: met.metodo, cantidad: 0, desconocido: met.desconocido };
      metodos[mk].cantidad++;
      var items = (lineasPorVenta[v.id] || []).map(function (l) {
        var p = prodPorId[l.producto_id];
        var linea = {
          productoId: p ? p.id : null, codigo: p ? p.codigo : '',
          nombre: txt(l.nombre_producto) || (p ? p.nombre : 'Producto #' + l.producto_id),
          cantidad: U.r3(num(l.cantidad)), precio: U.r2(num(l.precio_unitario)), costo: U.r2(num(l.costo_unitario)),
          subtotal: U.r2(num(l.subtotal))
        };
        if (num(l.descuento)) linea.descuento = U.r2(num(l.descuento));
        if (p && p.granel) { linea.unidad = p.unidad; linea.granel = true; }
        if (!p) { linea.importado = true; linea.mmProductoId = l.producto_id; lineasHuerfanas++; }
        return linea;
      });
      if (!items.length) ventasSinLineas++;
      var numero = null;
      var mn = /(\d+)\D*$/.exec(txt(v.numero_factura));
      if (mn) numero = parseInt(mn[1], 10);
      if (!numero || numerosUsados[numero] || numero > 1e12) { sinNumero.push(v.id); numero = null; } else { numerosUsados[numero] = true; maxNumero = Math.max(maxNumero, numero); }
      var cajero = usuarioDe(v.cajero);
      if (!cajero && txt(v.cajero)) sinUsuario[txt(v.cajero)] = true;
      var kc = clave(v.cliente);
      var cli = kc && !cliRepetido[kc] ? cliPorNombre[kc] : null;
      var anulada = num(v.anulada) !== 0;
      var total = U.r2(num(v.total));
      var venta = {
        id: 'mm-v-' + v.id, numero: numero, numeroTexto: txt(v.numero_factura) || null, fecha: fv, items: items,
        subtotal: U.r2(num(v.subtotal)), descuento: U.r2(num(v.descuento)), total: total,
        metodo: met.metodo, recibido: 0, cambio: 0,
        clienteId: cli ? cli.id : null, clienteNombre: cli ? (cli.nombre + ' ' + cli.apellido).trim() : (txt(v.cliente) || DB.CONSUMIDOR_FINAL),
        clienteDocumento: cli ? cli.documento : '',
        cajaId: null, usuarioId: cajero ? cajero.id : null, usuarioNombre: cajero ? cajero.nombre : txt(v.cajero),
        anulada: anulada, importado: 'micromark', mmId: v.id
      };
      if (txt(v.metodo_pago) && txt(v.metodo_pago) !== Ticket.nombreMetodo(met.metodo)) venta.metodoOriginal = txt(v.metodo_pago);
      if (num(v.impuesto)) venta.impuesto = U.r2(num(v.impuesto));
      if (v.ganancia !== null && v.ganancia !== undefined) venta.gananciaMicromark = U.r2(num(v.ganancia));
      if (met.metodo === 'efectivo') {
        venta.recibido = v.efectivo_recibido === null || v.efectivo_recibido === undefined ? total : U.r2(num(v.efectivo_recibido));
        venta.cambio = v.efectivo_cambio === null || v.efectivo_cambio === undefined ? U.sub(venta.recibido, total) : U.r2(num(v.efectivo_cambio));
      } else if (met.metodo !== 'credito') {
        venta.recibido = total;
      }
      if (anulada) {
        var porQuien = usuarioDe(v.anulada_por);
        venta.motivoAnulacion = txt(v.motivo_anulacion);
        venta.fechaAnulacion = fecha(v.fecha_anulacion) || fv;
        venta.anuladaPorId = porQuien ? porQuien.id : null;
        venta.anuladaPorNombre = porQuien ? porQuien.nombre : txt(v.anulada_por);
      }
      ventas.push(venta);
    });
    // Ventas sin número utilizable: siguen después del mayor
    var ventaPorMm = {};
    ventas.forEach(function (v) { ventaPorMm[v.mmId] = v; });
    sinNumero.forEach(function (mmId) {
      var v = ventaPorMm[mmId];
      maxNumero++;
      v.numero = maxNumero;
      if (!v.numeroTexto) v.numeroTexto = null;
    });
    if (sinNumero.length) avisos.push(sinNumero.length + ' venta(s) sin número de factura utilizable: se numeran a continuación (se conserva el texto original).');
    ventas.forEach(function (v) { if (!v.numeroTexto) delete v.numeroTexto; });
    var huerfanasDetalle = mmDetalle.filter(function (l) { return !ventaIds[l.venta_id]; }).length;
    if (lineasHuerfanas) avisos.push(lineasHuerfanas + ' línea(s) de venta de un producto que ya no existe: se conserva(n) con su nombre.');
    if (huerfanasDetalle) avisos.push(huerfanasDetalle + ' línea(s) de detalle sin su venta: quedan solo en el archivo de MICROMARK.');
    if (ventasSinLineas) avisos.push(ventasSinLineas + ' venta(s) sin líneas de detalle: se importan con su total.');
    if (ventasSinFecha) avisos.push(ventasSinFecha + ' venta(s) sin fecha válida: se les pone la fecha de hoy.');
    var nombresSinUsuario = Object.keys(sinUsuario);
    if (nombresSinUsuario.length) avisos.push('Cajero(s) de ventas que no son usuarios de MICROMARK (se guarda el nombre como texto): ' + nombresSinUsuario.slice(0, 10).join(', ') + (nombresSinUsuario.length > 10 ? '…' : '') + '.');
    Object.keys(metodos).forEach(function (k) {
      if (metodos[k].desconocido) avisos.push('Método de pago "' + k + '" (' + metodos[k].cantidad + ' venta/s) no reconocido: se importa como Efectivo y se conserva el nombre original.');
    });

    /* Empleados y asistencia */
    var empleados = [], empPorId = {};
    T('empleados').slice().sort(porId).forEach(function (x) {
      var emp = {
        id: 'mm-e-' + x.id, nombre: txt(x.nombre), apellido: txt(x.apellido), cedula: txt(x.cedula) || ('MM-' + x.id), puesto: txt(x.puesto),
        salarioBase: U.r2(num(x.salario_base)), fechaIngreso: soloFecha(x.fecha_ingreso),
        activo: clave(x.estado || 'activo') === 'activo', creado: fecha(x.fecha_registro, true) || ahora, importado: 'micromark', mmId: x.id
      };
      empleados.push(emp);
      empPorId[x.id] = emp;
    });
    var asistencias = [], asisVistas = {}, asisSueltas = 0;
    T('asistencia').slice().sort(porId).forEach(function (a) {
      var emp = empPorId[a.empleado_id];
      var dia = soloFecha(a.fecha);
      if (!emp || !dia) { asisSueltas++; return; }
      var k = emp.id + '|' + dia;
      if (asisVistas[k]) { asisSueltas++; return; }
      asisVistas[k] = true;
      var est = clave(a.estado);
      var mapa = { presente: 'presente', falta: 'falta', ausente: 'falta', permiso: 'permiso', justificado: 'permiso', licencia: 'permiso', tardanza: 'tardanza', tarde: 'tardanza', atraso: 'tardanza' };
      var reg = { id: 'mm-a-' + a.id, empleadoId: emp.id, fecha: dia, estado: mapa[est] || 'presente', nota: mapa[est] ? '' : 'MICROMARK: ' + txt(a.estado), importado: 'micromark', mmId: a.id };
      asistencias.push(reg);
    });
    if (asisSueltas) avisos.push(asisSueltas + ' registro(s) de asistencia sin empleado o repetidos: quedan solo en el archivo de MICROMARK.');

    /* Ingresos: con producto y cantidad = mercadería (historial de ingresos); sin producto = otros ingresos de caja */
    var ingresos = [], movimientos = [];
    T('ingresos').slice().sort(porId).forEach(function (i) {
      var u = usuarioDe(i.usuario);
      var cant = U.r3(num(i.cantidad));
      var monto = U.r2(num(i.monto));
      var f = fecha(i.fecha) || fecha(i.fecha_registro, true) || ahora;
      var conProducto = i.producto_id !== null && i.producto_id !== undefined && txt(i.producto_id) !== '' && cant > 0;
      if (conProducto) {
        var p = prodPorId[i.producto_id];
        var reg = {
          id: 'mm-i-' + i.id, tipo: 'ingreso', productoId: p ? p.id : null, codigo: p ? p.codigo : '',
          nombre: p ? p.nombre : (txt(i.concepto) || 'Producto #' + i.producto_id),
          cantidad: cant, costo: U.r2(monto / cant), monto: monto,
          nota: [txt(i.notas), txt(i.concepto)].filter(Boolean).join(' · '), fecha: f,
          usuarioId: u ? u.id : null, usuarioNombre: u ? u.nombre : txt(i.usuario),
          metodoPago: txt(i.metodo_pago), importado: 'micromark', mmId: i.id
        };
        if (p && p.granel) { reg.unidad = p.unidad; reg.granel = true; }
        ingresos.push(reg);
      } else {
        var mp = metodoPago(i.metodo_pago).metodo;
        movimientos.push({
          id: 'mm-m-' + i.id, tipo: 'ingreso', concepto: txt(i.concepto) || 'Ingreso', monto: monto, fecha: f,
          metodo: ['efectivo', 'qr', 'tarjeta'].indexOf(mp) >= 0 ? mp : 'efectivo', metodoOriginal: txt(i.metodo_pago),
          cajaId: null, cajaNombre: '', notas: txt(i.notas), usuarioId: u ? u.id : null, usuarioNombre: u ? u.nombre : txt(i.usuario),
          registrado: fecha(i.fecha_registro, true) || f, importado: 'micromark', mmId: i.id
        });
      }
    });

    /* Auditorías de inventario -> historial de conteos físicos (sin ajustar stock) */
    var detallePorAud = {};
    T('detalle_auditoria_inventario').slice().sort(porId).forEach(function (d) { (detallePorAud[d.auditoria_id] || (detallePorAud[d.auditoria_id] = [])).push(d); });
    var auditorias = [];
    var mmAud = T('auditorias_inventario').slice().sort(function (a, b) {
      var fa = (leerFecha(a.fecha) || { ms: 0 }).ms, fb = (leerFecha(b.fecha) || { ms: 0 }).ms;
      return fa - fb || num(a.id) - num(b.id);
    });
    var abiertas = 0;
    mmAud.forEach(function (a, i) {
      var per = /(\d{4}-\d{2}-\d{2})\s*(?:-|a|al|–)\s*(\d{4}-\d{2}-\d{2})/.exec(txt(a.periodo));
      var fa = fecha(a.fecha) || fecha(a.fecha_creacion, true) || ahora;
      var hasta = per ? per[2] : U.fechaInput(new Date(fa));
      var desde = per ? per[1] : hasta;
      var u = usuarioDe(a.usuario);
      var estado = clave(a.estado || 'abierto');
      var cerrada = /cerrad|finaliz|complet/.test(estado);
      if (!cerrada) abiertas++;
      var items = (detallePorAud[a.id] || []).map(function (d) {
        var p = prodPorCodigo[txt(d.referencia)] || null;
        return {
          productoId: p ? p.id : null, codigo: txt(d.referencia), nombre: txt(d.nombre), categoria: p ? p.categoria : '',
          ubicacion: p ? p.ubicacion : '', costo: U.r2(num(d.costo)),
          stockInicial: U.r3(num(d.stock_inicial)), stockRango: U.r3(num(d.stock_inicial)), ingresosRango: U.r3(num(d.ingresos)),
          vendidoRango: U.r3(num(d.vendido)), ajustesRango: 0, reconstruido: true, esperado: U.r3(num(d.stock_esperado)),
          fisico: d.stock_fisico === null || d.stock_fisico === undefined || txt(d.stock_fisico) === '' ? null : U.r3(num(d.stock_fisico))
        };
      });
      auditorias.push({
        id: 'mm-aud-' + a.id, numero: i + 1, fecha: hasta, desde: desde, hasta: hasta,
        inicio: fecha(a.fecha_creacion, true) || fa, fin: fa, estado: 'finalizada',
        nota: 'Importado de MICROMARK PRO' + (txt(a.origen) ? ' (' + txt(a.origen) + ')' : '') +
          (cerrada ? '' : ' · estaba "' + txt(a.estado || 'abierto') + '" en MICROMARK: solo lectura, no se aplicaron ajustes'),
        usuarioId: u ? u.id : null, usuarioNombre: u ? u.nombre : txt(a.usuario),
        finalizadaPorId: u ? u.id : null, finalizadaPorNombre: u ? u.nombre : txt(a.usuario),
        ajustes: 0, items: items, importado: 'micromark', estadoMicromark: txt(a.estado), mmId: a.id
      });
    });
    if (abiertas) avisos.push(abiertas + ' auditoría(s) abierta(s) en MICROMARK: se importan como conteos finalizados de solo lectura, sin ajustar stock.');

    /* Archivo completo de las tablas originales */
    var archivo = [];
    var conteos = {};
    Object.keys(tablas).forEach(function (t) {
      var filas = Array.isArray(tablas[t]) ? tablas[t] : [];
      conteos[t] = filas.length;
      var cols = [];
      var vistasCols = {};
      filas.forEach(function (f) { Object.keys(f).forEach(function (c) { if (!vistasCols[c]) { vistasCols[c] = true; cols.push(c); } }); });
      for (var i = 0, parte = 0; i < filas.length || (i === 0 && parte === 0); i += FILAS_POR_PARTE, parte++) {
        archivo.push({
          id: 'mm-tabla-' + t + '-' + parte, tabla: t, parte: parte, columnas: cols,
          filas: filas.slice(i, i + FILAS_POR_PARTE).map(function (f) { return cols.map(function (c) { return f[c] === undefined ? null : f[c]; }); })
        });
        if (!filas.length) break;
      }
    });
    if (malas) avisos.push(malas + ' fecha(s) con un formato no reconocido: se usó la fecha de registro (el texto original queda en el archivo).');

    /* Configuración: se conserva. Si el nombre sigue el de fábrica y la base es la de la distribuidora
       (MICROMARK la guarda en la carpeta DistribuidoraSanMiguelArcangel), se propone ese nombre.
       En la vista previa el nombre del negocio se puede escribir antes de importar. */
    var config = JSON.parse(JSON.stringify(cfgActual));
    delete config.micromarkOmitido;
    var rutaTxt = (txt(origen.ruta) + ' ' + txt(origen.nombre)).toLowerCase().replace(/[\s_\-]/g, '');
    var nombreCambiado = false;
    if ((!txt(config.nombre) || txt(config.nombre) === NOMBRE_POR_DEFECTO) && rutaTxt.indexOf(CARPETA_TIENDA) >= 0) {
      config.nombre = NOMBRE_TIENDA;
      nombreCambiado = true;
    }

    var mmVentasValidas = T('ventas').filter(function (v) { return num(v.anulada) === 0; });
    var info = {
      importado: ahora, origen: txt(origen.ruta) || txt(origen.nombre), copia: txt(origen.copia), manual: !!origen.manual,
      modificado: origen.modificado || null, version: versionDetectada(tablas), conteos: conteos,
      hora: { desfase: hora.desfase, verificado: hora.verificado, mediana: hora.mediana, comparables: hora.comparables, texto: textoHora(hora) },
      totales: {
        ventasValidas: U.sum(mmVentasValidas.map(function (v) { return v.total; })),
        productos: T('productos').length,
        stock: U.r3(T('productos').reduce(function (s, p) { return U.sumaCant(s, num(p.stock)); }, 0))
      }
    };

    var datos = {
      version: 3, rev: 0, config: config, productos: productos, categorias: categorias, ventas: ventas, cajas: [],
      ingresos: ingresos, movimientos: movimientos, clientes: clientes, abonos: [], empleados: empleados,
      asistencias: asistencias, auditorias: auditorias, usuarios: usuarios,
      secuencia: { venta: maxNumero, interno: interno }, sembrado: true,
      importacionMicromark: info, archivoMicromark: archivo
    };

    // Resumen para la vista previa y el informe
    var validas = ventas.filter(function (v) { return !v.anulada; });
    var fechas = ventas.map(function (v) { return v.fecha; }).sort();
    var resumen = {
      origen: origen, hora: hora, textoHora: textoHora(hora), avisos: avisos, conteos: conteos, info: info,
      nombreCambiado: nombreCambiado, nombreTienda: config.nombre, defaultQuitado: defaultQuitado, adminMM: adminMM,
      usuarios: usuarios.filter(function (u) { return u.importado; }), rolesVistos: rolesVistos, metodos: metodos,
      productos: { total: productos.length, inactivos: nInactivos, granel: nGranel, internos: nInternos },
      categorias: { total: categorias.length, inactivas: categorias.filter(function (c) { return !c.activo; }).length },
      ventas: {
        total: ventas.length, anuladas: ventas.length - validas.length, lineas: ventas.reduce(function (s, v) { return s + v.items.length; }, 0),
        monto: U.sum(validas.map(function (v) { return v.total; })), desde: fechas[0] || null, hasta: fechas[fechas.length - 1] || null,
        huerfanas: lineasHuerfanas, siguiente: maxNumero + 1
      },
      clientes: { total: clientes.length, deuda: U.sum(clientes.map(function (c) { return c.creditoUsado; })), inactivos: clientes.filter(function (c) { return !c.activo; }).length },
      empleados: empleados.length, asistencias: asistencias.length, ingresos: ingresos.length, movimientos: movimientos.length,
      montoIngresos: U.sum(ingresos.map(function (i) { return i.monto; })), montoMovimientos: U.sum(movimientos.map(function (m) { return m.monto; })),
      auditorias: auditorias.length, abiertas: abiertas,
      stock: U.r3(productos.reduce(function (s, p) { return U.sumaCant(s, p.stock); }, 0)),
      archivoFilas: Object.keys(conteos).reduce(function (s, k) { return s + conteos[k]; }, 0)
    };
    verificar(datos, resumen, tablas);
    return { datos: datos, resumen: resumen };
  }

  /** Comprobaciones antes de reemplazar nada: si algo no cuadra se cancela la importación. */
  function verificar(d, r, tablas) {
    var T = function (n) { return Array.isArray(tablas[n]) ? tablas[n] : []; };
    var errores = [];
    var igual = function (a, b, que) { if (a !== b) errores.push(que + ': MICROMARK ' + b + ', convertido ' + a); };
    igual(d.productos.length, T('productos').length, 'Productos');
    igual(d.ventas.length, T('ventas').length, 'Ventas');
    igual(d.clientes.length, T('clientes').length, 'Clientes');
    igual(d.empleados.length, T('empleados').length, 'Empleados');
    igual(d.usuarios.filter(function (u) { return u.importado; }).length, T('usuarios').length, 'Usuarios');
    igual(d.ingresos.length + d.movimientos.length, T('ingresos').length, 'Ingresos');
    igual(d.auditorias.length, T('auditorias_inventario').length, 'Auditorías');
    var conVenta = {};
    T('ventas').forEach(function (v) { conVenta[v.id] = true; });
    igual(r.ventas.lineas, T('detalle_ventas').filter(function (l) { return conVenta[l.venta_id]; }).length, 'Líneas de venta');
    igual(r.ventas.monto, r.info.totales.ventasValidas, 'Total de ventas válidas');
    igual(r.stock, r.info.totales.stock, 'Unidades en stock');
    ['productos', 'ventas', 'clientes', 'usuarios', 'categorias', 'ingresos', 'movimientos', 'empleados', 'asistencias', 'auditorias', 'archivoMicromark'].forEach(function (k) {
      var ids = {};
      d[k].forEach(function (x) { if (ids[x.id]) errores.push('Id repetido en ' + k + ': ' + x.id); ids[x.id] = true; });
    });
    var codigos = {};
    d.productos.forEach(function (p) { if (codigos[p.codigo]) errores.push('Código repetido: ' + p.codigo); codigos[p.codigo] = true; });
    var numeros = {};
    d.ventas.forEach(function (v) {
      if (!(v.numero > 0)) errores.push('Venta sin número: ' + v.id);
      if (numeros[v.numero]) errores.push('Número de venta repetido: ' + v.numero);
      numeros[v.numero] = true;
      if (isNaN(new Date(v.fecha).getTime())) errores.push('Venta con fecha inválida: ' + v.id);
    });
    if (errores.length) throw new Error('La verificación de la importación no cuadra; no se cambió nada. ' + errores.slice(0, 5).join('; '));
  }

  /** Unidad de venta según el nombre: solo si indica claramente que es a granel (p. ej. "(kg)" o "granel"). */
  function unidadPorNombre(nombre) {
    var n = String(nombre || '').toLowerCase();
    if (/\(\s*(kg|kgs|kilo|kilos|kilogramo|kilogramos)\s*\)/.test(n)) return 'kg';
    if (/\(\s*(l|lt|lts|litro|litros)\s*\)/.test(n)) return 'litro';
    if (/\(\s*(m|mt|mts|metro|metros)\s*\)/.test(n)) return 'metro';
    if (/granel/.test(n)) return /litro|\blts?\b/.test(n) ? 'litro' : 'kg';
    return null;
  }

  /** Método de pago de MICROMARK -> efectivo | qr | tarjeta | credito. */
  function metodoPago(m) {
    var k = clave(m).normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!k || /efectivo|contado|cash/.test(k)) return { metodo: 'efectivo' };
    if (/tarjeta|debito|visa|master/.test(k)) return { metodo: 'tarjeta' };
    if (/\bqr\b|transfer|deposito|banco|yape|tigo/.test(k)) return { metodo: 'qr' };
    if (/credito|fiado/.test(k)) return { metodo: 'credito' };
    return { metodo: 'efectivo', desconocido: true };
  }

  function versionDetectada(tablas) {
    var tiene = function (t, c) { var f = (tablas[t] || [])[0]; return f ? Object.prototype.hasOwnProperty.call(f, c) : null; };
    var partes = [];
    if (tablas.auditorias_inventario) partes.push('con auditorías de inventario');
    if (tiene('detalle_ventas', 'nombre_producto')) partes.push('líneas con nombre de producto');
    if (tiene('ingresos', 'producto_id')) partes.push('ingresos de mercadería');
    return 'MICROMARK PRO 2.x' + (tablas.auditorias_inventario && tablas.ingresos_auditoria ? ' (2.2 o posterior)' : '') +
      (partes.length ? ' — ' + partes.join(', ') : '');
  }

  /* ---------- Textos para mostrar ---------- */
  function fmtTam(b) {
    b = num(b);
    return b >= 1048576 ? U.r2(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  }
  function fmtF(iso) { return iso ? U.fmtFecha(iso) : '—'; }
  function n(x) { return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function htmlBase(b, i, elegida, varias) {
    var c = b.conteos || {};
    return '<label class="mm-base' + (varias ? ' mm-elegible' : '') + '">' +
      (varias ? '<input type="radio" name="mm-base" value="' + i + '"' + (elegida ? ' checked' : '') + '> ' : '') +
      '<span><strong class="mm-ruta">' + e(b.ruta) + '</strong><br><small>Modificada: ' + e(fmtF(b.modificado)) + ' · ' + e(fmtTam(b.tamano)) + '</small>' +
      '<span class="mm-conteos">' + ['productos', 'ventas', 'usuarios', 'clientes', 'categorias', 'empleados', 'ingresos'].filter(function (k) { return c[k] !== undefined; }).map(function (k) {
        return '<span><b>' + e(n(c[k])) + '</b> ' + e(NOMBRES_TABLA[k].toLowerCase()) + '</span>';
      }).join('') + '</span></span></label>';
  }

  function nombreRolMM(r) { return { admin: 'Administrador', cajero: 'Cajera/Cajero' }[r] || r; }

  /** Vista previa: qué se importa y cómo. */
  function htmlVistaPrevia(r) {
    var c = r.conteos;
    var fila = function (t, como) {
      return '<tr><td>' + e(NOMBRES_TABLA[t] || t) + '</td><td class="num">' + e(n(c[t] || 0)) + '</td><td>' + como + '</td></tr>';
    };
    var roles = Object.keys(r.rolesVistos).map(function (k) { return e(k) + ' → ' + e(nombreRolMM(r.rolesVistos[k])); }).join(' · ');
    var metodos = Object.keys(r.metodos).map(function (k) {
      var m = r.metodos[k];
      return '<li>' + e(k) + ' (' + e(n(m.cantidad)) + ') → <strong>' + e(Ticket.nombreMetodo(m.destino)) + '</strong>' +
        (k.toLowerCase() !== Ticket.nombreMetodo(m.destino).toLowerCase() ? ' <small>(se conserva “' + e(k) + '” en la venta)</small>' : '') + '</li>';
    }).join('');
    var usuarios = r.usuarios.slice(0, 40).map(function (u) {
      return '<tr><td>' + e(u.usuario) + '</td><td>' + e(u.nombre) + '</td><td>' + e(u.rolMicromark) + ' → ' + e(nombreRolMM(u.rol)) + '</td><td>' +
        (u.activo ? '<span class="badge ok">activo</span>' : '<span class="badge">inactivo</span>') + '</td></tr>';
    }).join('');
    return '<div class="mm-previa" id="mm-previa">' +
      '<p class="mm-origen"><strong>Base:</strong> ' + e(r.info.origen) + (r.info.copia ? '<br><small>Se leyó una copia: ' + e(r.info.copia) + ' (el original no se modifica).</small>' : '') +
      '<br><small>Versión detectada: ' + e(r.info.version) + '</small></p>' +
      '<div class="tarjetas mm-tarjetas">' +
      '<div class="tarjeta t-ok"><span>Ventas válidas (' + e(n(r.ventas.total - r.ventas.anuladas)) + ')</span><strong id="mm-total-ventas">' + e(U.fmt(r.ventas.monto)) + '</strong></div>' +
      '<div class="tarjeta"><span>Período de ventas</span><strong class="mm-chico" id="mm-rango">' + e(r.ventas.desde ? fmtF(r.ventas.desde).slice(0, 10) + ' al ' + fmtF(r.ventas.hasta).slice(0, 10) : '—') + '</strong></div>' +
      '<div class="tarjeta"><span>Productos</span><strong id="mm-productos">' + e(n(r.productos.total)) + '</strong></div>' +
      '<div class="tarjeta"><span>Unidades en stock</span><strong id="mm-stock">' + e(U.fmtCant(r.stock)) + '</strong></div>' +
      '</div>' +
      '<div class="tabla-scroll"><table class="tabla compacta" id="mm-tabla-previa"><thead><tr><th>MICROMARK</th><th class="num">Registros</th><th>Se importa como</th></tr></thead><tbody>' +
      fila('usuarios', 'Usuarios con su misma contraseña (' + roles + ')' + (r.defaultQuitado ? '. Se quita la cuenta inicial admin/admin123.' : r.adminMM ? '' : '. MICROMARK no tiene administrador activo: se conserva la cuenta admin/admin123.')) +
      fila('categorias', 'Categorías' + (r.categorias.inactivas ? ' (' + r.categorias.inactivas + ' inactiva/s)' : '')) +
      fila('productos', 'Productos con su stock actual' + (r.productos.inactivos ? '; ' + r.productos.inactivos + ' inactivo(s): ocultos en la caja y en las listas' : '') +
        (r.productos.granel ? '; ' + r.productos.granel + ' a granel por su nombre (kg)' : '; todos por unidad (MICROMARK no tiene unidades)') +
        (r.productos.internos ? '; ' + r.productos.internos + ' sin código: código interno' : '')) +
      fila('ventas', 'Historial de ventas' + (r.ventas.anuladas ? ' (' + r.ventas.anuladas + ' anulada/s)' : '') + ', sin cambiar el stock. Próxima factura: N° ' + r.ventas.siguiente) +
      fila('detalle_ventas', 'Líneas de las ventas (' + n(r.ventas.lineas) + ')') +
      fila('clientes', 'Clientes con su crédito (deuda total ' + U.fmt(r.clientes.deuda) + ')') +
      fila('empleados', 'Empleados') +
      fila('asistencia', 'Asistencia') +
      fila('ingresos', r.ingresos + ' ingreso(s) de mercadería al historial (' + U.fmt(r.montoIngresos) + ', sin cambiar el stock) y ' + r.movimientos + ' otro(s) ingreso(s) de caja (' + U.fmt(r.montoMovimientos) + ')') +
      fila('auditorias_inventario', 'Historial de conteos físicos (finalizados, sin ajustar stock)') +
      fila('detalle_auditoria_inventario', 'Productos de cada conteo') +
      (c.ingresos_auditoria !== undefined ? fila('ingresos_auditoria', 'Solo en el archivo de MICROMARK') : '') +
      '</tbody></table></div>' +
      '<h3>Fechas y horas</h3><p class="nota" id="mm-hora">' + e(r.textoHora) + '</p>' +
      '<h3>Métodos de pago</h3><ul class="mm-lista" id="mm-metodos">' + (metodos || '<li>Sin ventas</li>') + '</ul>' +
      (usuarios ? '<h3>Usuarios y roles</h3><div class="tabla-scroll"><table class="tabla compacta" id="mm-usuarios"><thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Estado</th></tr></thead><tbody>' +
        usuarios + '</tbody></table></div>' : '') +
      (r.avisos.length ? '<h3>Avisos</h3><ul class="mm-lista mm-avisos" id="mm-avisos">' + r.avisos.map(function (a) { return '<li>' + e(a) + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="nota">Además se guarda el contenido completo de las ' + Object.keys(c).length + ' tablas de MICROMARK (' + n(r.archivoFilas) +
      ' filas) dentro de los datos, para no perder nada. ' + (r.nombreCambiado ? 'El nombre del negocio pasa a ser “' + e(r.nombreTienda) + '”.' : '') + '</p>' +
      '</div>';
  }

  /** Comprobaciones del informe final: [texto, ok]. */
  function comprobaciones(r) {
    var t = r.info.totales;
    return [
      ['Total de ventas válidas: MICROMARK ' + U.fmt(t.ventasValidas) + ' = importado ' + U.fmt(r.ventas.monto), t.ventasValidas === r.ventas.monto],
      ['Productos: MICROMARK ' + t.productos + ' = importados ' + r.productos.total, t.productos === r.productos.total],
      ['Unidades en stock: MICROMARK ' + U.fmtCant(t.stock) + ' = importadas ' + U.fmtCant(r.stock), t.stock === r.stock]
    ];
  }

  function filasInforme(r) {
    return [
      ['Usuarios', r.conteos.usuarios, r.usuarios.length],
      ['Categorías', r.conteos.categorias, r.categorias.total],
      ['Productos', r.conteos.productos, r.productos.total],
      ['Ventas', r.conteos.ventas, r.ventas.total],
      ['Líneas de venta', r.conteos.detalle_ventas, r.ventas.lineas],
      ['Clientes', r.conteos.clientes, r.clientes.total],
      ['Empleados', r.conteos.empleados, r.empleados],
      ['Asistencia', r.conteos.asistencia, r.asistencias],
      ['Ingresos (mercadería + caja)', r.conteos.ingresos, r.ingresos + r.movimientos],
      ['Auditorías de inventario', r.conteos.auditorias_inventario, r.auditorias]
    ].map(function (f) { return [f[0], f[1] === undefined ? 0 : f[1], f[2]]; });
  }

  function htmlInforme(r) {
    return '<div class="mm-informe" id="mm-informe">' +
      '<p class="mm-exito"><strong>Importación terminada. Entre con su usuario y contraseña de MICROMARK.</strong></p>' +
      '<div class="tabla-scroll"><table class="tabla compacta" id="mm-tabla-informe"><thead><tr><th>Datos</th><th class="num">En MICROMARK</th><th class="num">Importados</th></tr></thead><tbody>' +
      filasInforme(r).map(function (f) { return '<tr><td>' + e(f[0]) + '</td><td class="num">' + e(n(f[1])) + '</td><td class="num">' + e(n(f[2])) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<ul class="mm-lista mm-comprobaciones" id="mm-comprobaciones">' + comprobaciones(r).map(function (c) {
        return '<li class="' + (c[1] ? 'txt-ok' : 'txt-peligro') + '">' + (c[1] ? '✓ ' : '✗ ') + e(c[0]) + '</li>';
      }).join('') + '</ul>' +
      '<p class="nota">Las ventas que se hagan en MICROMARK después de esta importación no se incluyen. Deje de usar MICROMARK; ' +
      'si vendió algo allí, vuelva a importar desde Configuración antes de empezar a vender en este programa.</p>' +
      '</div>';
  }

  function textoInforme(r) {
    var l = [];
    l.push('INFORME DE IMPORTACIÓN DESDE MICROMARK PRO');
    l.push('Fecha: ' + U.fmtFecha(r.info.importado));
    l.push('Base: ' + r.info.origen);
    if (r.info.copia) l.push('Copia leída: ' + r.info.copia);
    l.push('Versión detectada: ' + r.info.version);
    l.push('');
    l.push('Datos                          MICROMARK   Importados');
    filasInforme(r).forEach(function (f) { l.push((f[0] + '                              ').slice(0, 30) + ' ' + ('          ' + f[1]).slice(-10) + '   ' + ('          ' + f[2]).slice(-10)); });
    l.push('');
    l.push('Comprobaciones:');
    comprobaciones(r).forEach(function (c) { l.push((c[1] ? '  [OK] ' : '  [NO] ') + c[0]); });
    l.push('');
    l.push('Ventas anuladas: ' + r.ventas.anuladas + ' · Período: ' + (r.ventas.desde ? fmtF(r.ventas.desde) + ' al ' + fmtF(r.ventas.hasta) : '—'));
    l.push('Próxima factura en este programa: N° ' + r.ventas.siguiente);
    l.push('Deuda total de clientes: ' + U.fmt(r.clientes.deuda));
    l.push('Fechas: ' + r.textoHora);
    l.push('Métodos de pago: ' + Object.keys(r.metodos).map(function (k) { return k + ' (' + r.metodos[k].cantidad + ') -> ' + Ticket.nombreMetodo(r.metodos[k].destino); }).join('; '));
    l.push('Usuarios: ' + r.usuarios.map(function (u) { return u.usuario + ' (' + u.rolMicromark + ' -> ' + nombreRolMM(u.rol) + (u.activo ? '' : ', inactivo') + ')'; }).join('; '));
    if (r.avisos.length) { l.push(''); l.push('Avisos:'); r.avisos.forEach(function (a) { l.push('  - ' + a); }); }
    l.push('');
    l.push('Importación terminada. Entre con su usuario y contraseña de MICROMARK.');
    return l.join('\r\n');
  }

  function descargarInforme(r) {
    U.descargar('informe-importacion-micromark-' + U.fechaInput() + '.txt', textoInforme(r), 'text/plain;charset=utf-8');
  }

  /* ---------- Panel (pantalla de inicio o Configuración) ---------- */
  /**
   * Un panel de importación en el contenedor `cont`. modo 'inicio' = instalación nueva (antes de iniciar sesión);
   * 'config' = Configuración (solo administrador; si ya hay datos pide BORRAR y la contraseña, y descarga un respaldo).
   */
  function Panel(cont, modo) {
    var st = { bases: null, elegida: 0, conv: null, ocupado: false, fase: 'buscar' };

    function progreso(msg) {
      st.ocupado = true;
      cont.innerHTML = '<div class="mm-progreso" id="mm-progreso" role="status"><span class="mm-girando" aria-hidden="true"></span> ' + e(msg) + '</div>';
    }
    function botonManual(texto) {
      return '<label class="btn mm-manual" for="mm-archivo-' + modo + '">' + e(texto || 'Elegir archivo a mano') + '</label>' +
        '<input type="file" id="mm-archivo-' + modo + '" class="mm-archivo" accept=".db,*/*" hidden>';
    }
    function conectarManual() {
      var inp = U.$('#mm-archivo-' + modo, cont);
      if (!inp) return;
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        importarDe(function () { return subir(f); }, { nombre: f.name, manual: true, modificado: f.lastModified ? new Date(f.lastModified).toISOString() : null },
          'Leyendo el archivo "' + f.name + '"…');
      });
    }

    function buscarYMostrar() {
      st.fase = 'buscar';
      progreso('Buscando la base de datos de MICROMARK en esta computadora…');
      return buscar().then(function (bases) {
        st.ocupado = false;
        st.bases = bases;
        st.elegida = 0;
        mostrarBases();
      }, function (err) {
        st.ocupado = false;
        st.bases = [];
        mostrarBases('No se pudo buscar: ' + err.message);
      });
    }

    function mostrarBases(error) {
      st.fase = 'bases';
      var bases = st.bases || [];
      if (modo === 'inicio') {
        alternarLogin(!bases.length);
        U.$('.login-caja').classList.toggle('mm-ancha', bases.length > 0);
      }
      if (!bases.length) {
        cont.innerHTML = '<div class="mm-tarjeta mm-no-encontrada" id="mm-no-encontrada">' +
          '<p><strong>No se encontró la base de MICROMARK automáticamente.</strong>' + (error ? ' <small>' + e(error) + '</small>' : '') + '</p>' +
          '<p class="nota">Si usaba MICROMARK PRO en esta computadora, elija el archivo de la base (por ejemplo <code>micromarkt.db</code>; ' +
          'puede tener otro nombre o estar en un pendrive). El original no se modifica.</p>' +
          '<div class="acciones-col">' + botonManual() +
          (modo === 'config' ? '<button type="button" class="btn" data-mm="buscar">Buscar otra vez</button>' : '') + '</div></div>';
      } else {
        var varias = bases.length > 1;
        cont.innerHTML = '<div class="mm-tarjeta mm-encontrada" id="mm-encontrada">' +
          (modo === 'inicio' ? '<h2>Se encontró la base de datos de MICROMARK en esta computadora</h2>' +
            '<p class="nota">Puede pasar todo (productos, ventas, usuarios con sus contraseñas, clientes, empleados…) a este programa. ' +
            'Primero verá un resumen; la base original no se modifica.</p>'
            : '<h3>' + (varias ? 'Se encontraron ' + bases.length + ' bases de MICROMARK' : 'Se encontró la base de MICROMARK') + '</h3>') +
          (varias ? '<p class="nota">Elija cuál importar (primero la que tiene más ventas):</p>' : '') +
          '<div class="mm-bases" id="mm-bases">' + bases.map(function (b, i) { return htmlBase(b, i, i === st.elegida, varias); }).join('') + '</div>' +
          '<div class="mm-acciones">' +
          '<button type="button" class="btn primario" data-mm="leer" id="mm-importar-todo">Importar todo</button>' +
          (modo === 'inicio' ? '<button type="button" class="btn" data-mm="omitir" id="mm-omitir">Empezar sin importar</button>' : '<button type="button" class="btn" data-mm="buscar">Buscar otra vez</button>') +
          botonManual() + '</div></div>';
      }
      conectarManual();
    }

    function importarDe(obtener, origen, msg) {
      if (st.ocupado) return;
      if (modo === 'inicio') alternarLogin(false);
      progreso(msg + ' (se copia la base; el original no se modifica)');
      var copia = '';
      obtener().then(function (res) {
        copia = res.copia || '';
        progreso('Convirtiendo los datos…');
        return esperar().then(function () {
          origen.copia = copia;
          validarTablas(res.tablas);
          return convertir(res.tablas || {}, origen, DB.data);
        });
      }).then(function (conv) {
        st.ocupado = false;
        st.conv = conv;
        mostrarPrevia();
      }).catch(function (err) {
        st.ocupado = false;
        mostrarError('No se pudo leer la base de MICROMARK: ' + err.message);
      });
    }

    function mostrarError(msg) {
      st.fase = 'error';
      if (modo === 'inicio') alternarLogin(true);
      cont.innerHTML = '<div class="mm-tarjeta"><p class="login-error" id="mm-error">' + e(msg) + '</p><div class="mm-acciones">' +
        '<button type="button" class="btn" data-mm="buscar">Volver a buscar</button>' + botonManual() + '</div></div>';
      conectarManual();
    }

    function mostrarPrevia() {
      st.fase = 'previa';
      var r = st.conv.resumen;
      if (modo === 'inicio') { alternarLogin(false); U.$('.login-caja').classList.add('mm-ancha'); }
      cont.innerHTML = '<div class="mm-tarjeta">' +
        '<h2>Vista previa de la importación</h2>' + htmlVistaPrevia(r) +
        (modo === 'config' && DB.tieneDatosNegocio()
          ? '<p class="login-error mm-reemplazo">Los datos actuales de este programa (' + DB.data.productos.length + ' productos, ' + DB.data.ventas.length +
            ' ventas…) se REEMPLAZARÁN por los de MICROMARK. Antes se descargará automáticamente un respaldo (JSON).</p>' : '') +
        '<p><label class="mm-nombre">Nombre del negocio (sale en la ventana y en los tickets) ' +
          '<input type="text" id="mm-nombre-negocio" maxlength="60" value="' + U.esc(st.conv.datos.config.nombre || '') + '"></label></p>' +
        '<div class="mm-acciones"><button type="button" class="btn primario btn-grande" data-mm="importar" id="mm-importar">IMPORTAR</button>' +
        '<button type="button" class="btn" data-mm="cancelar">Cancelar</button></div></div>';
      var t = U.$('#mm-importar', cont);
      if (t) t.focus();
    }

    function confirmarConfig() {
      var hayDatos = DB.tieneDatosNegocio();
      U.modal({
        titulo: 'Importar desde MICROMARK PRO',
        ancho: '520px',
        html: '<form autocomplete="off">' +
          (hayDatos ? '<p><strong>Se reemplazarán TODOS los datos actuales</strong> (productos, ventas, cajas, ingresos, clientes, empleados, ' +
            'conteos y usuarios con el mismo nombre de usuario) por los de MICROMARK. Antes se descargará un respaldo automático en JSON.</p>' +
            '<label>Escriba <strong>BORRAR</strong> para confirmar <input type="text" name="confirmacion" autocomplete="off"></label>'
            : '<p>Se cargarán los datos de MICROMARK en este programa.</p>') +
          '<label>Su contraseña de administrador <input type="password" name="clave" autocomplete="current-password"></label>' +
          '<button type="submit" hidden></button></form>',
        botones: [
          { texto: 'Cancelar' },
          {
            texto: hayDatos ? 'Reemplazar e importar' : 'Importar', clase: 'primario' + (hayDatos ? ' peligro' : ''), accion: function (caja) {
              var f = U.$('form', caja);
              if (hayDatos && f.confirmacion.value.trim().toUpperCase() !== 'BORRAR') { U.toast('Escriba BORRAR para confirmar.', 'error'); return false; }
              if (!f.clave.value) { U.toast('Escriba su contraseña.', 'error'); f.clave.focus(); return false; }
              var admin = Auth.usuario();
              if (!admin || !Auth.claveCorrecta(admin, f.clave.value)) { U.toast('La contraseña de administrador no es correcta.', 'error'); f.clave.select(); return false; }
              var clave = f.clave.value;
              setTimeout(function () { aplicar(clave, hayDatos); }, 0);
            }
          }
        ]
      });
    }

    function aplicar(claveAdmin, respaldo) {
      if (st.ocupado || !st.conv) return;
      var conv = st.conv;
      progreso('Importando… no cierre el programa.');
      progreso('Haciendo copia de seguridad de la base de datos antes de importar…');
      // 1) Copia de seguridad completa de la base del programa ANTES de guardar nada.
      //    Si no se puede hacer, la importación se cancela y no se toca nada.
      fetch('/__respaldo', { method: 'POST', headers: { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo: 'antes-de-importar-micromark' }), cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) return r.text().then(function (t) { throw new Error(t || ('respuesta ' + r.status)); });
          return r.json();
        })
        .then(function (res) {
          st.respaldo = res && res.archivo;
          if (respaldo) {
            // Además, respaldo de los datos actuales en un archivo descargado
            U.descargar('respaldo-antes-de-importar-micromark-' + U.fechaInput() + '.json', DB.exportar(), 'application/json');
          }
          return esperar();
        }, function (err) {
          throw new Error('no se pudo hacer la copia de seguridad de la base de datos (' + (err && err.message ? err.message : err) + '). No se cambió nada.');
        })
      .then(function () {
        progreso('Importando… no cierre el programa.');
        var nombreNegocio = st.nombreNegocio || ''; // leído al pulsar IMPORTAR (la pantalla ya cambió)
        if (nombreNegocio && nombreNegocio !== conv.datos.config.nombre) {
          conv.datos.config.nombre = nombreNegocio;
          conv.resumen.nombreTienda = nombreNegocio;
          conv.resumen.nombreCambiado = true;
        }
        DB.reemplazarConImportacion(conv.datos, claveAdmin);
        progreso('Guardando en la base de datos del programa…');
        return Persistencia.esperarGuardado(120000).then(function () { return true; }, function () { return false; });
      }).then(function (guardado) {
        st.ocupado = false;
        st.fase = 'final';
        App.actualizarEstado();
        var aviso = (st.respaldo ? '<p class="nota">Copia de seguridad hecha antes de importar: <span class="mono">' + U.esc(st.respaldo) + '</span></p>' : '') +
          (guardado ? '' : '<p class="login-error">La base de datos del programa todavía no confirmó el guardado; no cierre el programa hasta que la cabecera diga “Guardado ✓”.</p>');
        if (modo === 'inicio') {
          U.$('.login-caja').classList.add('mm-ancha');
          cont.innerHTML = '<div class="mm-tarjeta mm-final">' + aviso + htmlInforme(conv.resumen) +
            '<div class="mm-acciones"><button type="button" class="btn" data-mm="informe" id="mm-descargar-informe">⬇ Descargar informe</button></div></div>';
          alternarLogin(true);
          U.$('#login-usuario').value = '';
          U.$('#login-ayuda').hidden = !DB.claveInicialPendiente();
          setTimeout(function () { U.$('#login-usuario').focus(); }, 0);
        } else {
          App.recargarTodo();
          st.fase = 'inicial';
          cont.innerHTML = '';
          renderConfig();
          U.modal({
            titulo: 'Importación desde MICROMARK PRO', ancho: '640px', html: aviso + htmlInforme(conv.resumen),
            botones: [{ texto: '⬇ Descargar informe', accion: function () { descargarInforme(conv.resumen); return false; } }, { texto: 'Cerrar', clase: 'primario' }]
          });
        }
      }).catch(function (err) {
        st.ocupado = false;
        mostrarError('No se importó nada: ' + err.message);
      });
    }

    cont.addEventListener('change', function (ev) {
      if (ev.target.name === 'mm-base') st.elegida = Number(ev.target.value) || 0;
    });
    cont.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-mm]');
      if (!b || st.ocupado) return;
      var acc = b.getAttribute('data-mm');
      if (acc === 'buscar') buscarYMostrar();
      else if (acc === 'leer') {
        var base = (st.bases || [])[st.elegida];
        if (base) importarDe(function () { return leer(base.ruta); }, { ruta: base.ruta, modificado: base.modificado }, 'Leyendo la base de MICROMARK…');
      } else if (acc === 'omitir') {
        DB.omitirMicromark();
        cont.innerHTML = '';
        cont.hidden = true;
        alternarLogin(true);
        setTimeout(function () { U.$('#login-usuario').focus(); }, 0);
      } else if (acc === 'cancelar') {
        st.conv = null;
        if (modo === 'inicio') U.$('.login-caja').classList.remove('mm-ancha');
        mostrarBases();
      } else if (acc === 'importar') {
        var campo = U.$('#mm-nombre-negocio', cont);
        st.nombreNegocio = campo ? campo.value.trim().slice(0, 60) : '';
        if (modo === 'config') confirmarConfig(); else aplicar('', false);
      } else if (acc === 'informe') {
        if (st.conv) descargarInforme(st.conv.resumen);
      }
    });

    return {
      buscar: buscarYMostrar, fase: function () { return st.fase; }, ocupado: function () { return st.ocupado; },
      conectarManual: conectarManual
    };
  }

  /* ---------- Pantalla de inicio (instalación nueva) ---------- */
  var panelInicio = null, panelConfig = null;

  /** Muestra u oculta el formulario de inicio de sesión mientras se ofrece la importación. */
  function alternarLogin(visible) {
    U.$('#login-form').hidden = !visible;
  }

  /** Llamado al mostrar el inicio de sesión: en una instalación nueva busca la base de MICROMARK. */
  function alMostrarLogin() {
    var cont = U.$('#mm-inicio');
    if (!cont) return;
    if (panelInicio && (panelInicio.ocupado() || panelInicio.fase() === 'previa')) return;
    if (!disponible() || !DB.esInstalacionNueva() || DB.data.config.micromarkOmitido) {
      // (también al cerrar sesión después de importar: el informe final ya no se muestra)
      cont.hidden = true;
      cont.innerHTML = '';
      U.$('.login-caja').classList.remove('mm-ancha');
      return;
    }
    cont.hidden = false;
    if (!panelInicio) panelInicio = Panel(cont, 'inicio');
    panelInicio.buscar();
  }

  /* ---------- Configuración ---------- */
  function renderConfig() {
    var cont = U.$('#mm-config');
    if (!cont) return;
    var info = DB.data.importacionMicromark;
    U.$('#mm-config-info').innerHTML = info
      ? 'Última importación: <strong>' + e(U.fmtFecha(info.importado)) + '</strong> desde ' + e(info.origen || '—') +
        ' (' + e(n((info.conteos || {}).ventas || 0)) + ' ventas, ' + e(n((info.conteos || {}).productos || 0)) + ' productos). ' +
        'El contenido completo de las tablas originales está guardado en los datos y en cada respaldo.'
      : '';
    if (!disponible()) {
      cont.innerHTML = '<p class="nota" id="mm-no-disponible">Disponible solo en el programa de escritorio (PuntoVenta.exe), en la computadora donde ' +
        'está MICROMARK o con el archivo de su base de datos.</p>';
      panelConfig = null;
      return;
    }
    if (!panelConfig || !cont.firstChild) {
      cont.innerHTML = '<div class="mm-acciones"><button type="button" class="btn primario" data-mm="buscar" id="mm-buscar">Buscar la base de MICROMARK</button>' +
        '<label class="btn mm-manual" for="mm-archivo-config">Elegir archivo a mano</label>' +
        '<input type="file" id="mm-archivo-config" class="mm-archivo" accept=".db,*/*" hidden></div>';
      if (!panelConfig) panelConfig = Panel(cont, 'config');
      panelConfig.conectarManual();
    }
  }

  function iniciar() {
    // Al importar en otra ventana o al volver a Configuración se redibuja con Config.mostrar
  }

  return {
    iniciar: iniciar, disponible: disponible, alMostrarLogin: alMostrarLogin, renderConfig: renderConfig,
    // Para pruebas y diagnóstico
    convertir: convertir, leerFecha: leerFecha, detectarHora: detectarHora, unidadPorNombre: unidadPorNombre, metodoPago: metodoPago,
    textoInforme: textoInforme
  };
})();
