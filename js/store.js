/* Persistencia en localStorage y operaciones sobre los datos.
   Todas las operaciones que modifican datos verifican aquí el rol del usuario
   (Auth.exigirAdmin / exigirCajero / exigirSesion), no solo en la interfaz. */
'use strict';

var DB = (function () {
  var CLAVE = 'pos_micromercado_v1';
  var VERSION = 3;
  var USUARIO_INICIAL = 'admin';
  var CLAVE_INICIAL = 'admin123';
  var MAX_INTENTOS = 5;            // Intentos fallidos antes de bloquear la cuenta
  var BLOQUEO_MS = 5 * 60 * 1000;  // Duración del bloqueo (5 minutos)
  var CONSUMIDOR_FINAL = 'Consumidor Final';
  var METODOS = ['efectivo', 'qr', 'tarjeta', 'credito'];
  var ESTADOS_ASISTENCIA = ['presente', 'falta', 'permiso', 'tardanza'];
  var CATEGORIAS_CLIENTE = ['regular', 'frecuente', 'mayorista'];

  function configInicial() {
    return {
      nombre: window.PV_NOMBRE_INICIAL || 'Micromercado', // nombre de fábrica del paquete de la tienda
      direccion: '',
      nit: '',
      telefono: '',
      moneda: 'Bs.',
      mensajeTicket: '¡Gracias por su compra!',
      permitirManual: true,   // Permitir artículos manuales (fuera del catálogo) en la caja
      lector: lectorInicial()
    };
  }

  /** Opciones del lector de códigos (QR / barras) en modo teclado. */
  function lectorInicial() {
    return {
      activo: false,          // Trabajar con lector QR / código de barras
      autoAgregar: true,      // Agregar el producto al carrito apenas se escanea
      sonido: true,           // Pitido al escanear (otro tono si no se encuentra)
      sufijo: 'Enter',        // Tecla que el lector envía al final: 'Enter' o 'Tab'
      minLargo: 3,            // Largo mínimo de un código escaneado
      msMax: 40,              // Tiempo máximo entre caracteres para considerarlo lector (ms)
      multiplicador: true,    // "3*" antes de escanear agrega 3 unidades
      telefono: false         // Usar el teléfono como lector (por la red local, solo con PuntoVenta.exe)
    };
  }

  function normalizarLector(l) {
    var b = lectorInicial();
    l = l && typeof l === 'object' ? l : {};
    var entero = function (v, min, max, def) {
      var n = Math.round(Number(v));
      return isFinite(n) && n >= min && n <= max ? n : def;
    };
    return {
      activo: l.activo === undefined ? b.activo : !!l.activo,
      autoAgregar: l.autoAgregar === undefined ? b.autoAgregar : !!l.autoAgregar,
      sonido: l.sonido === undefined ? b.sonido : !!l.sonido,
      sufijo: l.sufijo === 'Tab' ? 'Tab' : 'Enter',
      minLargo: entero(l.minLargo, 1, 50, b.minLargo),
      msMax: entero(l.msMax, 10, 200, b.msMax),
      multiplicador: l.multiplicador === undefined ? b.multiplicador : !!l.multiplicador,
      telefono: !!l.telefono
    };
  }

  function vacio() {
    return {
      version: VERSION,
      rev: 0,           // Revisión: aumenta en 1 con cada guardado (ver js/persistencia.js)
      config: configInicial(),
      productos: [],
      categorias: [],   // [{id, nombre, descripcion, activo}]
      ventas: [],
      cajas: [],
      ingresos: [],     // Ingresos de mercadería (historial de entradas de stock)
      movimientos: [],  // Otros ingresos/egresos de caja
      clientes: [],
      abonos: [],       // Pagos de clientes que reducen su crédito usado
      empleados: [],
      asistencias: [],  // [{empleadoId, fecha: 'AAAA-MM-DD', estado}] única por empleado y día
      auditorias: [],   // Conteos físicos de inventario
      usuarios: [],
      secuencia: { venta: 0, interno: 0 }, // interno: códigos internos (G0001…) de productos sin código de barras
      sembrado: false
    };
  }

  /** Unidades de venta: unidad (por defecto), kilogramo, litro y metro. */
  var UNIDADES = { unidad: 'u.', kg: 'kg', litro: 'L', metro: 'm' };

  /** Tipos de registro del historial de ingresos (ver registrarMovimientoStock). */
  var TIPOS_REGISTRO = ['ingreso', 'alta', 'ajuste', 'precio', 'datos', 'baja'];

  function ahora() { return new Date().toISOString(); }
  function txt(v) { return String(v === null || v === undefined ? '' : v).trim(); }
  function mismo(a, b) { return txt(a).toLowerCase() === txt(b).toLowerCase(); }
  function buscar(lista, id) { return lista.find(function (x) { return x.id === id; }) || null; }
  function fechaValida(f) { return /^\d{4}-\d{2}-\d{2}$/.test(String(f || '')); }

  var api = {
    data: vacio(),
    CONSUMIDOR_FINAL: CONSUMIDOR_FINAL,
    METODOS: METODOS,
    ESTADOS_ASISTENCIA: ESTADOS_ASISTENCIA,
    CATEGORIAS_CLIENTE: CATEGORIAS_CLIENTE,
    UNIDADES: UNIDADES,
    TIPOS_REGISTRO: TIPOS_REGISTRO,
    MAX_INTENTOS: MAX_INTENTOS,

    /**
     * Carga los datos. Normalmente vienen de localStorage; si son demasiado grandes para localStorage
     * (p. ej. después de importar MICROMARK con muchas ventas) solo están en la base de datos del programa:
     * Persistencia los deja en DB.datosEnMemoria y en localStorage queda solo una marca {soloServidor, rev}.
     * Devuelve false si en localStorage hay una marca y no hay datos en memoria (hay que leer el servidor).
     */
    cargar: function () {
      var crudo = null;
      var migrado = false;
      var enMemoria = api.datosEnMemoria;
      api.datosEnMemoria = null;
      if (!enMemoria) {
        try { crudo = localStorage.getItem(CLAVE); } catch (e) { crudo = null; }
        if (crudo && crudo.length < 500 && crudo.indexOf('"soloServidor"') >= 0) {
          if (api.cargado) return false; // Otra ventana guardó: los datos se leen del servidor (ver App)
          // Al iniciar sin poder leer el servidor: no hay datos; no se guarda nada hasta reabrir
          api.sinDatos = true;
          api.data = vacio();
          return false;
        }
      } else {
        api.soloServidor = true;
      }
      api.sinDatos = false;
      if (enMemoria || crudo) {
        try {
          var leido = enMemoria || JSON.parse(crudo);
          var nCat = Array.isArray(leido.categorias) ? leido.categorias.length : -1;
          api.data = normalizar(leido);
          // Datos de una versión anterior (o categorías nuevas detectadas): se guardan ya migrados
          migrado = leido.version !== VERSION || api.data.categorias.length !== nCat;
        } catch (e) {
          console.warn('Datos corruptos en localStorage, se reinician.', e);
          api.data = vacio();
        }
      } else {
        api.data = vacio();
      }
      var cambio = asegurarAdmin(api.data) || migrado;
      if (!api.data.sembrado) {
        sembrar();
        api.data.sembrado = true;
        cambio = true;
      }
      if (sincronizarCategorias(api.data)) cambio = true;
      api.cargado = true;
      if (cambio) api.guardar();
      return true;
    },

    /** Datos recibidos del servidor que no caben en localStorage (los usa la próxima llamada a cargar). */
    datosEnMemoria: null,
    /** true si los datos ya no caben en localStorage y se guardan solo en la base de datos del programa. */
    soloServidor: false,
    /** true si al iniciar no se pudieron leer los datos (solo en la base de datos y el servidor no respondió). */
    sinDatos: false,
    cargado: false,

    /**
     * Guarda el estado en localStorage. Si no cabe y está el lanzador de escritorio (Persistencia), queda
     * solo en la base de datos del programa y en localStorage se deja una marca pequeña. Devuelve false si no se pudo.
     */
    guardarLocal: function (datos) {
      var servidor = !!(window.Persistencia && Persistencia.activo());
      if (!api.soloServidor || datos) {
        try {
          localStorage.setItem(CLAVE, JSON.stringify(datos || api.data));
          if (datos) api.soloServidor = false;
          return true;
        } catch (e) {
          if (!servidor) { U.toast('No se pudo guardar en el navegador: ' + e.message, 'error'); return false; }
          api.soloServidor = true;
          if (datos) api.datosEnMemoria = datos;
        }
      }
      try {
        localStorage.setItem(CLAVE, JSON.stringify({ soloServidor: true, rev: Number((datos || api.data).rev) || 0 }));
      } catch (e2) { /* sin acceso a localStorage */ }
      return true;
    },

    /**
     * Guarda en localStorage y avisa a Persistencia. Cada guardado aumenta `rev`.
     * urgente = true para operaciones críticas (venta, anulación, caja, stock, usuarios…):
     * se envían a la base de datos de inmediato, sin esperar.
     */
    guardar: function (urgente) {
      if (api.sinDatos) {
        U.toast('Los datos todavía no se leyeron de la base de datos. Cierre y vuelva a abrir el programa.', 'error');
        return;
      }
      marcarAcceso();
      api.data.rev = (Number(api.data.rev) || 0) + 1;
      if (!api.guardarLocal()) return;
      // Copia en archivo cuando corre dentro del lanzador de escritorio (ver js/persistencia.js)
      if (window.Persistencia) Persistencia.cambio(!!urgente);
    },

    /** Estado completo en el mismo formato que el respaldo JSON (también se guarda en archivo). */
    estadoCompleto: function () {
      return JSON.stringify({ app: 'pos-micromercado', rev: api.data.rev || 0, exportado: ahora(), datos: api.data });
    },

    /** Clave de localStorage donde se guardan los datos. */
    CLAVE: CLAVE,

    /* ---------- Productos ---------- */
    producto: function (id) { return buscar(api.data.productos, id); },

    /** Símbolo de la unidad de venta de un producto ("kg", "L", "m" o "u."). */
    unidad: function (p) { return UNIDADES[p && p.unidad] || UNIDADES.unidad; },

    /** Cantidad con su unidad: a granel con 3 decimales ("37.500 kg"); por unidad, como siempre ("12"). */
    fmtCant: function (p, n) {
      if (p && p.granel) return U.r3(n).toFixed(3) + ' ' + api.unidad(p);
      if (p && p.unidad && p.unidad !== 'unidad') return U.fmtCant(n) + ' ' + api.unidad(p);
      return U.fmtCant(n);
    },

    /**
     * Producto por código: el código principal o un código alterno (p. ej. el código manual de MICROMARK que
     * quedó al asignarle su código de barras). Primero la coincidencia exacta del principal, luego la del alterno y
     * por último sin distinguir mayúsculas. Los inactivos (dados de baja en MICROMARK) no se encuentran, salvo con todos = true.
     */
    porCodigo: function (codigo, todos) {
      codigo = String(codigo || '').trim();
      if (!codigo) return null;
      var lista = api.data.productos;
      var vale = function (p) { return todos || !p.inactivo; };
      var bajo = codigo.toLowerCase();
      return lista.find(function (p) { return p.codigo && p.codigo === codigo && vale(p); }) ||
        lista.find(function (p) { return vale(p) && alternos(p).indexOf(codigo) >= 0; }) ||
        lista.find(function (p) {
          return vale(p) && codigosDe(p).some(function (c) { return c.toLowerCase() === bajo; });
        }) || null;
    },

    /** Todos los códigos de un producto: el principal y luego los alternos. */
    codigosDe: function (p) { return codigosDe(p); },

    /** ¿Algún código del producto (principal o alterno) contiene el texto? (búsquedas; q en minúsculas) */
    codigoContiene: function (p, q) {
      q = String(q || '').toLowerCase();
      return !!q && codigosDe(p).some(function (c) { return c.toLowerCase().indexOf(q) >= 0; });
    },

    /**
     * ¿Tiene un código de barras real? No lo tienen los de código interno (G0001…) ni los de código escrito a mano
     * (p. ej. "A12", "ARROZ1", "001"): se considera código de barras uno de solo dígitos de 8, 12, 13 o 14 cifras
     * (EAN-8, UPC-A, EAN-13, GTIN-14).
     */
    tieneCodigoDeBarras: function (p) {
      return !!p && !p.codigoInterno && /^(\d{8}|\d{12,14})$/.test(String(p.codigo || ''));
    },

    /** Producto (activo o inactivo) que usa el código como principal o alterno, sin contar excluirId. */
    duenoCodigo: function (codigo, excluirId) { return duenoCodigo(codigo, excluirId); },

    /** Productos activos (los inactivos no aparecen en la caja ni en las búsquedas). */
    productosActivos: function () {
      return api.data.productos.filter(function (p) { return !p.inactivo; });
    },

    /**
     * Guarda un producto. Sin código de barras se le asigna un código interno correlativo (G0001…) para
     * poder buscarlo; esos productos salen en el botón rápido "Sin código / a granel" de la caja.
     * unidad: 'unidad' | 'kg' | 'litro' | 'metro'; granel = se vende fraccionado (con decimales, por peso o medida);
     * presentacion = presentación de compra por defecto {nombre, contenido} (p. ej. Bolsa de 50 kg).
     */
    guardarProducto: function (p) {
      var u = Auth.exigirAdmin();
      var codigo = txt(p.codigo);
      var anterior = p.id ? api.producto(p.id) : null;
      if (codigo) {
        var dup = duenoCodigo(codigo, p.id);
        if (dup) throw new Error('El código de barras ya está asignado a "' + dup.nombre + '".');
      }
      // Códigos alternos: los que vienen del formulario (se pueden quitar) o, si no vienen, los que tenía
      var listaAlt = p.codigosAlternos === undefined ? (anterior ? alternos(anterior) : []) : p.codigosAlternos;
      var alt = [];
      (Array.isArray(listaAlt) ? listaAlt : []).forEach(function (c) {
        c = txt(c);
        if (!c || mismo(c, codigo) || alt.some(function (x) { return mismo(x, c); })) return;
        var otro = duenoCodigo(c, p.id);
        if (otro) throw new Error('El código alterno ' + c + ' ya está asignado a "' + otro.nombre + '".');
        alt.push(c.slice(0, 64));
      });
      var interno = !codigo || !!(anterior && anterior.codigoInterno && anterior.codigo === codigo);
      var unidad = UNIDADES[p.unidad] ? p.unidad : 'unidad';
      var limpio = {
        id: p.id || U.uid(),
        codigo: codigo,
        codigoInterno: interno,
        codigosAlternos: alt,
        unidad: unidad,
        granel: !!p.granel,
        presentacion: normalizarPresentacion(p.presentacion === undefined && anterior ? anterior.presentacion : p.presentacion),
        nombre: txt(p.nombre),
        categoria: txt(p.categoria) || 'General',
        ubicacion: txt(p.ubicacion),
        precioCompra: U.r2(U.num(p.precioCompra)),
        precioVenta: U.r2(U.num(p.precioVenta)),
        stock: U.r3(U.num(p.stock)),
        stockMinimo: U.r3(U.num(p.stockMinimo)),
        inactivo: p.inactivo === undefined ? !!(anterior && anterior.inactivo) : !!p.inactivo
      };
      if (!limpio.nombre) throw new Error('El nombre es obligatorio.');
      if (limpio.precioVenta <= 0) throw new Error('El precio de venta debe ser mayor a 0.');
      if (limpio.precioCompra < 0 || limpio.stockMinimo < 0) throw new Error('Los valores no pueden ser negativos.');
      if (limpio.granel && unidad === 'unidad') throw new Error('Un producto a granel necesita una unidad de medida (kg, litro o metro).');
      if (!limpio.codigo) limpio.codigo = codigoInterno(); // Recién con los datos válidos (no se gastan números)
      // La categoría se elige de la lista; si no existe (p. ej. datos antiguos) se crea.
      limpio.categoria = asegurarCategoria(api.data, limpio.categoria).nombre;
      var i = api.data.productos.findIndex(function (x) { return x.id === limpio.id; });
      var fecha = ahora();
      var registros = 0;
      if (i >= 0) {
        var ant = api.data.productos[i];
        limpio.creado = ant.creado;
        ['importado', 'mmId'].forEach(function (k) { if (ant[k] !== undefined) limpio[k] = ant[k]; });
        api.data.productos[i] = limpio;
        // Historial: cambio de stock (ajuste) y/o de precios hechos desde Productos
        var dif = U.restaCant(limpio.stock, U.r3(U.num(ant.stock)));
        if (dif !== 0) {
          registrarMovimientoStock('ajuste', u, limpio, {
            cantidad: dif, stockAnterior: U.r3(U.num(ant.stock)), stockNuevo: limpio.stock,
            costo: limpio.precioCompra, monto: U.mul(limpio.precioCompra, dif), nota: 'Actualización de stock (Productos)'
          }, fecha);
          registros++;
        }
        var pcA = U.r2(U.num(ant.precioCompra)), pvA = U.r2(U.num(ant.precioVenta));
        if (pcA !== limpio.precioCompra || pvA !== limpio.precioVenta) {
          registrarMovimientoStock('precio', u, limpio, {
            cantidad: 0, stockAnterior: limpio.stock, stockNuevo: limpio.stock, costo: limpio.precioCompra, monto: 0,
            compraAnterior: pcA, compraNueva: limpio.precioCompra, ventaAnterior: pvA, ventaNueva: limpio.precioVenta,
            nota: 'Actualización de precios (Productos)'
          }, fecha);
          registros++;
        }
        // Historial: cualquier otro cambio de datos (nombre, código, categoría, unidad, ubicación, stock mínimo)
        var CAMPOS = [['nombre', 'Nombre'], ['codigo', 'Código'], ['codigosAlternos', 'Códigos alternos'], ['categoria', 'Categoría'], ['unidad', 'Unidad'],
          ['granel', 'A granel'], ['ubicacion', 'Ubicación'], ['stockMinimo', 'Stock mínimo'], ['inactivo', 'Inactivo']];
        var verValor = function (k, v) {
          if (k === 'granel' || k === 'inactivo') return v ? 'sí' : 'no';
          if (k === 'codigosAlternos') return Array.isArray(v) && v.length ? v.join(', ') : '(ninguno)';
          if (k === 'stockMinimo') return String(U.r3(U.num(v)));
          return (v === undefined || v === null || v === '') ? '(vacío)' : String(v);
        };
        var cambios = CAMPOS.filter(function (c) { return verValor(c[0], ant[c[0]]) !== verValor(c[0], limpio[c[0]]); })
          .map(function (c) { return c[1] + ': ' + verValor(c[0], ant[c[0]]) + ' → ' + verValor(c[0], limpio[c[0]]); });
        if (cambios.length) {
          registrarMovimientoStock('datos', u, limpio, {
            cantidad: 0, stockAnterior: limpio.stock, stockNuevo: limpio.stock, costo: limpio.precioCompra, monto: 0,
            nota: cambios.join('; ').slice(0, 300)
          }, fecha);
          registros++;
        }
      } else {
        limpio.creado = fecha;
        api.data.productos.push(limpio);
        // Historial: alta de producto (siempre, aunque empiece con stock 0)
        registrarMovimientoStock('alta', u, limpio, {
          cantidad: limpio.stock, stockAnterior: 0, stockNuevo: limpio.stock,
          costo: limpio.precioCompra, monto: U.mul(limpio.precioCompra, limpio.stock), nota: 'Alta de producto'
        }, fecha);
        registros++;
      }
      api.guardar(registros > 0); // Un cambio de stock o precio se escribe de inmediato
      return limpio;
    },

    eliminarProducto: function (id) {
      var u = Auth.exigirAdmin();
      var p = api.producto(id);
      api.data.productos = api.data.productos.filter(function (x) { return x.id !== id; });
      if (p) {
        // Historial: baja del producto (queda constancia de con cuánto stock se eliminó)
        registrarMovimientoStock('baja', u, p, {
          cantidad: 0, stockAnterior: U.r3(U.num(p.stock)), stockNuevo: 0, costo: U.r2(U.num(p.precioCompra)), monto: 0,
          nota: 'Producto eliminado (tenía ' + api.fmtCant(p, p.stock) + ')'
        });
      }
      api.guardar(true);
    },

    /**
     * Pone el código de barras (escaneado) a un producto que tenía un código manual o interno. El código anterior
     * pasa a los códigos alternos (se sigue encontrando con él en la caja, el lector, el teléfono…).
     * Queda en el historial (tipo 'datos'). Devuelve { producto, anterior, registroId }.
     */
    asignarCodigoBarras: function (productoId, nuevoCodigo) {
      var u = Auth.exigirAdmin();
      var p = api.producto(productoId);
      if (!p) throw new Error('Producto no encontrado.');
      var nuevo = txt(nuevoCodigo);
      if (!nuevo) throw new Error('Escanee o escriba el código de barras.');
      if (nuevo.length > 64) throw new Error('El código es demasiado largo (máximo 64 caracteres).');
      if (/[\u0000-\u001f]/.test(nuevo)) throw new Error('El código tiene caracteres no válidos.');
      var otro = duenoCodigo(nuevo, p.id);
      if (otro) throw new Error('El código ' + nuevo + ' ya está asignado a "' + otro.nombre + '".');
      if (mismo(p.codigo, nuevo)) throw new Error('"' + p.nombre + '" ya tiene el código ' + p.codigo + '.');
      var anterior = p.codigo;
      var eraInterno = !!p.codigoInterno;
      var alt = alternos(p).filter(function (c) { return !mismo(c, nuevo); }); // Si era un alterno, pasa a principal
      if (anterior && !alt.some(function (c) { return mismo(c, anterior); })) alt.push(anterior);
      p.codigo = nuevo;
      p.codigoInterno = false;
      p.codigosAlternos = alt;
      var r = registrarMovimientoStock('datos', u, p, {
        cantidad: 0, stockAnterior: p.stock, stockNuevo: p.stock, costo: p.precioCompra, monto: 0,
        nota: 'Código de barras: ' + (anterior || '(vacío)') + ' → ' + nuevo + ' (el anterior queda como código alterno)'
      });
      r.cambioCodigo = { anterior: anterior, nuevo: nuevo, eraInterno: eraInterno };
      api.guardar(true);
      return { producto: p, anterior: anterior, registroId: r.id };
    },

    /**
     * Deshace una asignación de código de barras (registroId de asignarCodigoBarras): vuelve el código anterior como
     * principal, lo quita de los alternos y descarta el código asignado por error. Queda en el historial.
     */
    deshacerCodigoBarras: function (registroId) {
      var u = Auth.exigirAdmin();
      var r = buscar(api.data.ingresos, registroId);
      if (!r || !r.cambioCodigo) throw new Error('No se encontró la asignación a deshacer.');
      if (r.deshecho) throw new Error('Esa asignación ya se deshizo.');
      var p = api.producto(r.productoId);
      if (!p) throw new Error('El producto ya no existe.');
      var c = r.cambioCodigo;
      if (p.codigo !== c.nuevo) throw new Error('El código de "' + p.nombre + '" cambió después (' + p.codigo + '): no se puede deshacer.');
      if (c.anterior) {
        var otro = duenoCodigo(c.anterior, p.id);
        if (otro) throw new Error('El código ' + c.anterior + ' ahora es de "' + otro.nombre + '": no se puede deshacer.');
      }
      p.codigosAlternos = alternos(p).filter(function (x) { return !mismo(x, c.anterior); });
      p.codigo = c.anterior;
      p.codigoInterno = !!c.eraInterno;
      if (!p.codigo) { p.codigo = codigoInterno(); p.codigoInterno = true; }
      r.deshecho = true;
      registrarMovimientoStock('datos', u, p, {
        cantidad: 0, stockAnterior: p.stock, stockNuevo: p.stock, costo: p.precioCompra, monto: 0,
        nota: 'Código de barras deshecho: ' + c.nuevo + ' → ' + p.codigo + ' (se quitó el código asignado por error)'
      });
      api.guardar(true);
      return { producto: p, codigo: p.codigo, quitado: c.nuevo };
    },

    /** Ingreso de mercadería: suma stock y deja registro (fecha, cantidad, costo, monto, usuario, notas). */
    ingresarStock: function (id, cantidad, costo, nota) {
      var u = Auth.exigirAdmin();
      var p = validarIngreso(id, cantidad, costo);
      aplicarIngreso(u, p, cantidad, costo, nota, ahora());
      api.guardar(true);
      return p;
    },

    /**
     * Ingreso de un lote de mercadería (varios productos a la vez, p. ej. escaneados uno tras otro).
     * items: [{productoId, cantidad, costo, detalle, presentacion}] (detalle: texto de la presentación de compra,
     * p. ej. "1 Bolsa de 50 kg a Bs. 400.00"; presentacion: {nombre, contenido} para recordarla). Se valida todo antes de aplicar nada; cada producto queda
     * como un ingreso propio en el historial (misma fecha y nota) y se guarda una sola vez, de inmediato.
     */
    ingresarLote: function (items, nota) {
      var u = Auth.exigirAdmin();
      if (!items || !items.length) throw new Error('No hay productos en el ingreso.');
      var productos = items.map(function (it) { return validarIngreso(it.productoId, it.cantidad, it.costo); });
      var fecha = ahora();
      items.forEach(function (it, i) {
        var p = productos[i];
        aplicarIngreso(u, p, it.cantidad, it.costo, nota, fecha, it.detalle);
        if (it.presentacion) p.presentacion = normalizarPresentacion(it.presentacion); // Se recuerda para el próximo ingreso
      });
      api.guardar(true);
      return productos;
    },

    /** Nombres de categoría usados por productos (para filtros). */
    categorias: function () {
      var set = {};
      api.data.productos.forEach(function (p) { if (p.categoria) set[p.categoria] = true; });
      return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'es'); });
    },

    stockBajo: function () {
      return api.data.productos.filter(function (p) { return !p.inactivo && p.stock <= p.stockMinimo; })
        .sort(function (a, b) { return a.stock - b.stock; });
    },

    /* ---------- Categorías ---------- */
    listaCategorias: function () {
      return api.data.categorias.slice().sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    },

    categoria: function (id) { return buscar(api.data.categorias, id); },

    productosEnCategoria: function (nombre) {
      return api.data.productos.filter(function (p) { return p.categoria === nombre; }).length;
    },

    guardarCategoria: function (c) {
      Auth.exigirAdmin();
      var existente = c.id ? api.categoria(c.id) : null;
      if (c.id && !existente) throw new Error('Categoría no encontrada.');
      var nombre = txt(c.nombre);
      if (!nombre) throw new Error('El nombre de la categoría es obligatorio.');
      if (nombre.length > 40) throw new Error('El nombre de la categoría es demasiado largo (máximo 40).');
      var dup = api.data.categorias.find(function (x) { return mismo(x.nombre, nombre) && (!existente || x.id !== existente.id); });
      if (dup) throw new Error('Ya existe la categoría "' + dup.nombre + '".');
      var limpio = { nombre: nombre, descripcion: txt(c.descripcion), activo: c.activo === undefined ? true : !!c.activo };
      if (existente) {
        var anterior = existente.nombre;
        Object.assign(existente, limpio);
        if (anterior !== nombre) {
          api.data.productos.forEach(function (p) { if (p.categoria === anterior) p.categoria = nombre; });
        }
        api.guardar();
        return existente;
      }
      var nueva = Object.assign({ id: U.uid(), creado: ahora() }, limpio);
      api.data.categorias.push(nueva);
      api.guardar();
      return nueva;
    },

    eliminarCategoria: function (id) {
      Auth.exigirAdmin();
      var c = api.categoria(id);
      if (!c) throw new Error('Categoría no encontrada.');
      var n = api.productosEnCategoria(c.nombre);
      if (n) throw new Error('La categoría tiene ' + n + ' producto(s). Cámbielos de categoría o desactívela.');
      api.data.categorias = api.data.categorias.filter(function (x) { return x.id !== id; });
      api.guardar();
    },

    /* ---------- Caja (cada usuario tiene su propia caja) ---------- */
    /** Caja abierta de un usuario (por defecto, el usuario con sesión iniciada). */
    cajaAbierta: function (usuarioId) {
      if (usuarioId === undefined) {
        var u = Auth.usuario();
        if (!u) return null;
        usuarioId = u.id;
      }
      return api.data.cajas.find(function (c) { return c.estado === 'abierta' && c.usuarioId === usuarioId; }) || null;
    },

    cajasAbiertas: function () {
      return api.data.cajas.filter(function (c) { return c.estado === 'abierta'; });
    },

    caja: function (id) { return buscar(api.data.cajas, id); },

    abrirCaja: function (montoInicial, nota) {
      var u = Auth.exigirCajero();
      if (api.cajaAbierta(u.id)) throw new Error('Usted ya tiene una caja abierta.');
      var monto = U.r2(U.num(montoInicial));
      if (monto < 0) throw new Error('El monto inicial no puede ser negativo.');
      var c = {
        id: U.uid(), estado: 'abierta', apertura: ahora(),
        montoInicial: monto, nota: txt(nota),
        usuarioId: u.id, usuarioNombre: u.nombre
      };
      api.data.cajas.push(c);
      api.guardar(true);
      return c;
    },

    /** Resumen del turno: ventas válidas, totales por método, movimientos, efectivo esperado y productos vendidos. */
    resumenCaja: function (caja) {
      var todas = api.data.ventas.filter(function (v) { return v.cajaId === caja.id; });
      var ventas = todas.filter(function (v) { return !v.anulada; });
      var metodos = { efectivo: 0, qr: 0, tarjeta: 0, credito: 0 };
      ventas.forEach(function (v) { metodos[v.metodo] = U.sum([metodos[v.metodo] || 0, v.total]); });
      var total = U.sum(ventas.map(function (v) { return v.total; }));
      var movs = api.data.movimientos.filter(function (m) { return m.cajaId === caja.id && m.metodo === 'efectivo'; });
      var movIngresos = U.sum(movs.filter(function (m) { return m.tipo === 'ingreso'; }).map(function (m) { return m.monto; }));
      var movEgresos = U.sum(movs.filter(function (m) { return m.tipo === 'egreso'; }).map(function (m) { return m.monto; }));
      var esperado = U.sub(U.sum([caja.montoInicial, metodos.efectivo, movIngresos]), movEgresos);
      return {
        cantidad: ventas.length, anuladas: todas.length - ventas.length, metodos: metodos, total: total,
        movIngresos: movIngresos, movEgresos: movEgresos, esperado: esperado,
        productos: agruparProductos(ventas)
      };
    },

    /**
     * Cierra una caja (cierre de turno). La cajera solo puede cerrar la suya y debe volver a
     * escribir su contraseña; el administrador puede cerrar cualquiera (p. ej. si quedó abierta).
     */
    cerrarCaja: function (cajaId, contado, nota, clave) {
      var u = Auth.exigirSesion();
      var c = api.caja(cajaId);
      if (!c || c.estado !== 'abierta') throw new Error('No hay caja abierta.');
      if (c.usuarioId !== u.id && u.rol !== 'admin') throw new Error('Solo puede cerrar su propia caja.');
      if (c.usuarioId === u.id && !Auth.claveCorrecta(u, clave)) {
        throw new Error('Contraseña incorrecta. Para cerrar su turno escriba su contraseña.');
      }
      if (txt(contado) === '') throw new Error('Ingrese el efectivo contado.');
      var r = api.resumenCaja(c);
      c.estado = 'cerrada';
      c.cierre = ahora();
      c.contado = U.r2(U.num(contado));
      c.esperado = r.esperado;
      c.diferencia = U.sub(c.contado, r.esperado);
      c.resumen = r;
      c.notaCierre = txt(nota);
      c.cerradoPorId = u.id;
      c.cerradoPorNombre = u.nombre;
      api.guardar(true);
      return c;
    },

    /* ---------- Ventas ---------- */
    /** Número que tendrá la próxima factura. */
    proximoNumero: function () { return (api.data.secuencia.venta || 0) + 1; },

    /**
     * Registra una venta. items: [{productoId, cantidad}] o artículos manuales
     * [{manual: true, nombre, precio, cantidad}] (fuera del catálogo: no mueven stock, sin costo).
     * pago: {metodo, recibido, descuento, clienteId}
     * Crédito: solo a un cliente registrado y activo, sin superar su límite (aumenta su crédito usado).
     */
    registrarVenta: function (items, pago) {
      var u = Auth.exigirCajero();
      var caja = api.cajaAbierta(u.id);
      if (!caja) throw new Error('Debe abrir su caja antes de vender.');
      if (!items.length) throw new Error('El carrito está vacío.');
      var lineas = items.map(function (it) {
        if (it.manual) {
          if (!api.permiteManual()) throw new Error('Los artículos manuales están desactivados por el administrador.');
          var nom = txt(it.nombre).slice(0, 80);
          var precio = U.r2(U.num(it.precio));
          var cm = U.r3(U.num(it.cantidad));
          if (!nom) throw new Error('Escriba la descripción del artículo manual.');
          if (precio <= 0) throw new Error('El precio de "' + nom + '" debe ser mayor a 0.');
          if (cm <= 0) throw new Error('Cantidad inválida para "' + nom + '".');
          return {
            productoId: null, manual: true, codigo: '', nombre: nom, cantidad: cm,
            precio: precio, costo: 0, subtotal: U.mul(precio, cm)
          };
        }
        var p = api.producto(it.productoId);
        if (!p) throw new Error('Un producto del carrito ya no existe.');
        var cant = U.r3(it.cantidad);
        if (cant <= 0) throw new Error('Cantidad inválida para "' + p.nombre + '".');
        if (cant > p.stock) throw new Error('Stock insuficiente para "' + p.nombre + '" (disponible: ' + api.fmtCant(p, p.stock) + ').');
        var subtotal = U.mul(p.precioVenta, cant);
        // A granel "por monto" (p. ej. Bs 5 de arroz): el importe pedido se respeta si corresponde a la cantidad
        if (p.granel && it.importe !== undefined && it.importe !== null) {
          var imp = U.r2(U.num(it.importe));
          if (imp > 0 && Math.abs(imp - U.r2(p.precioVenta * cant)) <= U.r2(p.precioVenta * 0.0005) + 0.01) subtotal = imp;
        }
        var linea = {
          productoId: p.id, codigo: p.codigo, nombre: p.nombre, cantidad: cant,
          precio: p.precioVenta, costo: p.precioCompra, subtotal: subtotal
        };
        if (p.granel || (p.unidad && p.unidad !== 'unidad')) { linea.unidad = p.unidad; linea.granel = !!p.granel; }
        return linea;
      });
      var subtotal = U.sum(lineas.map(function (l) { return l.subtotal; }));
      var descuento = U.r2(U.num(pago.descuento));
      if (descuento < 0 || descuento > subtotal) throw new Error('El descuento no es válido.');
      var total = U.sub(subtotal, descuento);
      var metodo = METODOS.indexOf(pago.metodo) >= 0 ? pago.metodo : 'efectivo';
      var cliente = null;
      if (pago.clienteId) {
        cliente = api.cliente(pago.clienteId);
        if (!cliente) throw new Error('El cliente seleccionado no existe.');
        if (!cliente.activo) throw new Error('El cliente "' + nombreCliente(cliente) + '" está inactivo.');
      }
      if (metodo === 'credito') {
        if (!cliente) throw new Error('Para vender a crédito seleccione un cliente registrado.');
        var disponible = U.sub(cliente.limiteCredito, cliente.creditoUsado);
        if (total > disponible) {
          throw new Error('Crédito insuficiente para ' + nombreCliente(cliente) + ': disponible ' + U.fmt(Math.max(disponible, 0)) + '.');
        }
      }
      var recibido = metodo === 'efectivo' ? U.r2(U.num(pago.recibido)) : metodo === 'credito' ? 0 : total;
      if (metodo === 'efectivo' && recibido < total) throw new Error('El monto recibido es menor al total.');

      lineas.forEach(function (l) {
        if (l.manual) return; // Los artículos manuales no mueven stock
        var p = api.producto(l.productoId);
        p.stock = U.restaCant(p.stock, l.cantidad);
      });
      if (metodo === 'credito') cliente.creditoUsado = U.sum([cliente.creditoUsado, total]);
      api.data.secuencia.venta = (api.data.secuencia.venta || 0) + 1;
      var venta = {
        id: U.uid(),
        numero: api.data.secuencia.venta,   // Número de factura correlativo
        fecha: ahora(),
        items: lineas,
        subtotal: subtotal,
        descuento: descuento,
        total: total,
        metodo: metodo,
        recibido: recibido,
        cambio: metodo === 'efectivo' ? U.sub(recibido, total) : 0,
        clienteId: cliente ? cliente.id : null,
        clienteNombre: cliente ? nombreCliente(cliente) : CONSUMIDOR_FINAL,
        clienteDocumento: cliente ? cliente.documento : '',
        cajaId: caja.id,
        usuarioId: u.id,
        usuarioNombre: u.nombre,
        anulada: false
      };
      api.data.ventas.push(venta);
      api.guardar(true);
      return venta;
    },

    venta: function (id) { return buscar(api.data.ventas, id); },

    /** Anula una venta (solo administrador, con motivo obligatorio). Devuelve el stock y, si fue a crédito, el saldo del cliente. */
    anularVenta: function (id, motivo) {
      var admin = Auth.exigirAdmin();
      var v = api.venta(id);
      if (!v) throw new Error('Venta no encontrada.');
      if (v.anulada) throw new Error('La venta ya está anulada.');
      motivo = txt(motivo);
      if (motivo.length < 3) throw new Error('Indique el motivo de la anulación.');
      if (v.cajaId) {
        var c = api.caja(v.cajaId);
        if (c && c.estado === 'cerrada') throw new Error('No se puede anular: la caja de esta venta ya fue cerrada.');
      }
      v.items.forEach(function (l) {
        var p = !l.manual && l.productoId ? api.producto(l.productoId) : null;
        if (p) p.stock = U.sumaCant(p.stock, l.cantidad);
      });
      if (v.metodo === 'credito' && v.clienteId) {
        var cl = api.cliente(v.clienteId);
        if (cl) cl.creditoUsado = Math.max(0, U.sub(cl.creditoUsado, v.total));
      }
      v.anulada = true;
      v.fechaAnulacion = ahora();
      v.motivoAnulacion = motivo;
      v.anuladaPorId = admin.id;
      v.anuladaPorNombre = admin.nombre;
      api.guardar(true);
      return v;
    },

    /* ---------- Clientes y crédito ---------- */
    cliente: function (id) { return id ? buscar(api.data.clientes, id) : null; },

    clientesActivos: function () {
      return api.data.clientes.filter(function (c) { return c.activo; })
        .sort(function (a, b) { return nombreCliente(a).localeCompare(nombreCliente(b), 'es'); });
    },

    nombreCliente: function (c) { return c ? nombreCliente(c) : CONSUMIDOR_FINAL; },

    creditoDisponible: function (c) { return c ? Math.max(0, U.sub(c.limiteCredito, c.creditoUsado)) : 0; },

    guardarCliente: function (c) {
      Auth.exigirAdmin();
      var existente = c.id ? api.cliente(c.id) : null;
      if (c.id && !existente) throw new Error('Cliente no encontrado.');
      var limpio = {
        nombre: txt(c.nombre), apellido: txt(c.apellido), documento: txt(c.documento),
        telefono: txt(c.telefono),
        limiteCredito: U.r2(U.num(c.limiteCredito)),
        categoria: CATEGORIAS_CLIENTE.indexOf(c.categoria) >= 0 ? c.categoria : 'regular',
        activo: c.activo === undefined ? (existente ? existente.activo : true) : !!c.activo
      };
      if (!limpio.nombre) throw new Error('El nombre del cliente es obligatorio.');
      if (!limpio.documento) throw new Error('La cédula o NIT es obligatoria.');
      if (limpio.limiteCredito < 0) throw new Error('El límite de crédito no puede ser negativo.');
      var dup = api.data.clientes.find(function (x) { return mismo(x.documento, limpio.documento) && (!existente || x.id !== existente.id); });
      if (dup) throw new Error('La cédula/NIT ' + limpio.documento + ' ya está registrada para ' + nombreCliente(dup) + '.');
      if (existente) {
        Object.assign(existente, limpio);
        api.guardar();
        return existente;
      }
      var nuevo = Object.assign({ id: U.uid(), creditoUsado: 0, creado: ahora() }, limpio);
      api.data.clientes.push(nuevo);
      api.guardar();
      return nuevo;
    },

    eliminarCliente: function (id) {
      Auth.exigirAdmin();
      var c = api.cliente(id);
      if (!c) throw new Error('Cliente no encontrado.');
      if (c.creditoUsado > 0) throw new Error('El cliente tiene una deuda de ' + U.fmt(c.creditoUsado) + '. Registre el pago antes de eliminarlo o desactívelo.');
      api.data.clientes = api.data.clientes.filter(function (x) { return x.id !== id; });
      api.guardar();
    },

    /** Abono (pago) de un cliente: reduce su crédito usado. */
    registrarAbono: function (clienteId, monto, metodo, nota) {
      var u = Auth.exigirAdmin();
      var c = api.cliente(clienteId);
      if (!c) throw new Error('Cliente no encontrado.');
      monto = U.r2(U.num(monto));
      if (monto <= 0) throw new Error('El monto del abono debe ser mayor a 0.');
      if (monto > c.creditoUsado) throw new Error('El abono supera la deuda del cliente (' + U.fmt(c.creditoUsado) + ').');
      c.creditoUsado = U.sub(c.creditoUsado, monto);
      var a = {
        id: U.uid(), clienteId: c.id, clienteNombre: nombreCliente(c), monto: monto,
        metodo: ['efectivo', 'qr', 'tarjeta'].indexOf(metodo) >= 0 ? metodo : 'efectivo',
        nota: txt(nota), fecha: ahora(), saldo: c.creditoUsado, usuarioId: u.id, usuarioNombre: u.nombre
      };
      api.data.abonos.push(a);
      api.guardar(true);
      return a;
    },

    /* ---------- Empleados y asistencia ---------- */
    empleado: function (id) { return buscar(api.data.empleados, id); },

    guardarEmpleado: function (e) {
      Auth.exigirAdmin();
      var existente = e.id ? api.empleado(e.id) : null;
      if (e.id && !existente) throw new Error('Empleado no encontrado.');
      var limpio = {
        nombre: txt(e.nombre), apellido: txt(e.apellido), cedula: txt(e.cedula), puesto: txt(e.puesto),
        salarioBase: U.r2(U.num(e.salarioBase)),
        fechaIngreso: fechaValida(e.fechaIngreso) ? e.fechaIngreso : '',
        activo: e.activo === undefined ? (existente ? existente.activo : true) : !!e.activo
      };
      if (!limpio.nombre) throw new Error('El nombre del empleado es obligatorio.');
      if (!limpio.cedula) throw new Error('La cédula es obligatoria.');
      if (limpio.salarioBase < 0) throw new Error('El salario no puede ser negativo.');
      var dup = api.data.empleados.find(function (x) { return mismo(x.cedula, limpio.cedula) && (!existente || x.id !== existente.id); });
      if (dup) throw new Error('La cédula ' + limpio.cedula + ' ya está registrada.');
      if (existente) {
        Object.assign(existente, limpio);
        api.guardar();
        return existente;
      }
      var nuevo = Object.assign({ id: U.uid(), creado: ahora() }, limpio);
      api.data.empleados.push(nuevo);
      api.guardar();
      return nuevo;
    },

    eliminarEmpleado: function (id) {
      Auth.exigirAdmin();
      if (!api.empleado(id)) throw new Error('Empleado no encontrado.');
      api.data.empleados = api.data.empleados.filter(function (x) { return x.id !== id; });
      api.data.asistencias = api.data.asistencias.filter(function (a) { return a.empleadoId !== id; });
      api.guardar();
    },

    asistencia: function (empleadoId, fecha) {
      return api.data.asistencias.find(function (a) { return a.empleadoId === empleadoId && a.fecha === fecha; }) || null;
    },

    /** Marca la asistencia del día (una sola por empleado y fecha; marcar de nuevo la reemplaza). estado '' la borra. */
    marcarAsistencia: function (empleadoId, fecha, estado, nota) {
      var u = Auth.exigirAdmin();
      var emp = api.empleado(empleadoId);
      if (!emp) throw new Error('Empleado no encontrado.');
      if (!fechaValida(fecha)) throw new Error('Fecha no válida.');
      var existente = api.asistencia(empleadoId, fecha);
      if (!estado) {
        if (existente) api.data.asistencias = api.data.asistencias.filter(function (a) { return a !== existente; });
        api.guardar();
        return null;
      }
      if (ESTADOS_ASISTENCIA.indexOf(estado) < 0) throw new Error('Estado de asistencia no válido.');
      var reg = existente || { id: U.uid(), empleadoId: empleadoId, fecha: fecha };
      reg.estado = estado;
      reg.nota = txt(nota);
      reg.marcado = ahora();
      reg.usuarioId = u.id;
      reg.usuarioNombre = u.nombre;
      if (!existente) api.data.asistencias.push(reg);
      api.guardar();
      return reg;
    },

    /** Resumen mensual ('AAAA-MM'): por empleado, cantidad de días por estado. */
    resumenAsistencia: function (mes) {
      return api.data.empleados.slice().sort(function (a, b) {
        return (a.nombre + ' ' + a.apellido).localeCompare(b.nombre + ' ' + b.apellido, 'es');
      }).map(function (emp) {
        var r = { empleado: emp, presente: 0, falta: 0, permiso: 0, tardanza: 0, total: 0 };
        api.data.asistencias.forEach(function (a) {
          if (a.empleadoId === emp.id && a.fecha.slice(0, 7) === mes && r[a.estado] !== undefined) { r[a.estado]++; r.total++; }
        });
        return r;
      });
    },

    /* ---------- Otros ingresos / egresos de caja ---------- */
    registrarMovimiento: function (m) {
      var u = Auth.exigirAdmin();
      var tipo = m.tipo === 'egreso' ? 'egreso' : 'ingreso';
      var monto = U.r2(U.num(m.monto));
      var concepto = txt(m.concepto);
      if (!concepto) throw new Error('El concepto es obligatorio.');
      if (monto <= 0) throw new Error('El monto debe ser mayor a 0.');
      var caja = m.cajaId ? api.caja(m.cajaId) : null;
      if (m.cajaId && (!caja || caja.estado !== 'abierta')) throw new Error('La caja seleccionada ya no está abierta.');
      var metodo = ['efectivo', 'qr', 'tarjeta'].indexOf(m.metodo) >= 0 ? m.metodo : 'efectivo';
      if (caja && metodo !== 'efectivo') throw new Error('Solo los movimientos en efectivo se asignan a una caja.');
      var fecha = ahora();
      if (fechaValida(m.fecha) && m.fecha !== U.fechaInput()) fecha = new Date(m.fecha + 'T12:00:00').toISOString();
      var mov = {
        id: U.uid(), tipo: tipo, concepto: concepto, monto: monto, fecha: fecha, metodo: metodo,
        cajaId: caja ? caja.id : null, cajaNombre: caja ? caja.usuarioNombre : '',
        notas: txt(m.notas), usuarioId: u.id, usuarioNombre: u.nombre, registrado: ahora()
      };
      api.data.movimientos.push(mov);
      api.guardar(true);
      return mov;
    },

    eliminarMovimiento: function (id) {
      Auth.exigirAdmin();
      var m = buscar(api.data.movimientos, id);
      if (!m) throw new Error('Movimiento no encontrado.');
      var c = m.cajaId ? api.caja(m.cajaId) : null;
      if (c && c.estado === 'cerrada') throw new Error('No se puede eliminar: la caja de este movimiento ya fue cerrada.');
      api.data.movimientos = api.data.movimientos.filter(function (x) { return x.id !== id; });
      api.guardar();
    },

    /* ---------- Conteo físico (auditoría de inventario) ---------- */
    auditoria: function (id) { return buscar(api.data.auditorias, id); },

    /** Número correlativo del conteo (#1, #2…); los conteos antiguos sin número se numeran por fecha de inicio. */
    numeroAuditoria: function (a) { return numeroAuditoria(api.data.auditorias, a); },

    /**
     * Cambia el período (desde–hasta, AAAA-MM-DD) del conteo en curso. Las cantidades físicas ya
     * escritas se conservan; el stock inicial, ingresos, vendido y esperado se recalculan.
     */
    cambiarRangoAuditoria: function (id, desde, hasta) {
      Auth.exigirAdmin();
      var a = api.auditoria(id);
      if (!a || a.estado !== 'en_curso') throw new Error('El conteo no está en curso.');
      if (!fechaValida(desde) || !fechaValida(hasta)) throw new Error('Escriba las fechas "Desde" y "Hasta" completas.');
      if (desde > hasta) throw new Error('La fecha "Desde" no puede ser posterior a "Hasta".');
      if (hasta > U.fechaInput()) throw new Error('La fecha "Hasta" no puede ser posterior a hoy.');
      if (a.desde === desde && a.hasta === hasta) return a;
      a.desde = desde;
      a.hasta = hasta;
      a.fecha = hasta;
      api.guardar();
      return a;
    },

    auditoriaEnCurso: function () {
      return api.data.auditorias.find(function (a) { return a.estado === 'en_curso'; }) || null;
    },

    /**
     * Inicia un conteo físico para el período desde–hasta (AAAA-MM-DD; por defecto del día 1 del
     * mes a hoy). Para cada producto se calcula stock inicial, ingresos, vendido y stock esperado.
     */
    iniciarAuditoria: function (desde, hasta, nota) {
      var u = Auth.exigirAdmin();
      if (api.auditoriaEnCurso()) throw new Error('Ya hay un conteo físico en curso. Finalícelo o cancélelo primero.');
      if (!api.productosActivos().length) throw new Error('No hay productos para contar.');
      var hoy = new Date();
      if (!fechaValida(hasta)) hasta = U.fechaInput(hoy);
      if (!fechaValida(desde)) desde = U.fechaInput(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
      if (desde > hasta) throw new Error('La fecha "Desde" no puede ser posterior a "Hasta".');
      if (hasta > U.fechaInput(hoy)) throw new Error('La fecha "Hasta" no puede ser posterior a hoy.');
      var a = {
        id: U.uid(), numero: api.data.auditorias.reduce(function (m, x) { return Math.max(m, numeroAuditoria(api.data.auditorias, x)); }, 0) + 1,
        fecha: hasta, desde: desde, hasta: hasta, inicio: ahora(), estado: 'en_curso',
        nota: txt(nota), usuarioId: u.id, usuarioNombre: u.nombre,
        items: api.productosActivos().sort(function (x, y) { return x.nombre.localeCompare(y.nombre, 'es'); }).map(function (p) {
          return {
            productoId: p.id, codigo: p.codigo, nombre: p.nombre, categoria: p.categoria, ubicacion: p.ubicacion || '',
            costo: p.precioCompra, stockInicial: p.stock, fisico: null
          };
        })
      };
      api.data.auditorias.push(a);
      api.guardar();
      return a;
    },

    /** Registra la cantidad física contada de un producto ('' = sin contar). */
    registrarConteo: function (auditoriaId, productoId, fisico) {
      Auth.exigirAdmin();
      var a = api.auditoria(auditoriaId);
      if (!a || a.estado !== 'en_curso') throw new Error('El conteo no está en curso.');
      var it = a.items.find(function (x) { return x.productoId === productoId; });
      if (!it) throw new Error('El producto no forma parte de este conteo.');
      if (txt(fisico) === '') {
        it.fisico = null;
      } else {
        var n = U.r3(U.num(fisico));
        if (n < 0) throw new Error('La cantidad contada no puede ser negativa.');
        it.fisico = n;
      }
      api.guardar();
      return it;
    },

    /**
     * Cruce stock esperado vs físico. Mientras el conteo está en curso el esperado es el stock
     * actual del sistema (incluye ventas e ingresos hechos durante el conteo); al finalizar queda fijo.
     */
    cruceAuditoria: function (a) {
      var enCurso = a.estado === 'en_curso';
      var mov = a.desde ? movimientosStock(a.desde, a.hasta, a.id) : null;
      var filas = a.items.map(function (it) {
        var p = api.producto(it.productoId);
        var esperado, calc = null;
        if (enCurso) {
          if (mov) {
            calc = calculoRango(it, p, mov);
            esperado = calc.esperado;
          } else {
            esperado = p ? p.stock : it.stockInicial;
          }
        } else {
          esperado = it.esperado !== undefined ? it.esperado : it.stockInicial;
          if (it.stockRango !== undefined) {
            calc = { inicial: it.stockRango, ingresos: it.ingresosRango, vendido: it.vendidoRango, ajustes: it.ajustesRango || 0, reconstruido: it.reconstruido !== false };
          }
        }
        var fisico = it.fisico === undefined ? null : it.fisico;
        var dif = fisico === null ? null : U.r3(fisico - esperado);
        return {
          productoId: it.productoId, codigo: it.codigo, nombre: it.nombre, categoria: it.categoria, ubicacion: it.ubicacion,
          costo: it.costo, esperado: esperado, fisico: fisico,
          inicial: calc ? calc.inicial : null, ingresos: calc ? calc.ingresos : null, vendido: calc ? calc.vendido : null,
          ajustes: calc ? calc.ajustes : null, reconstruido: calc ? calc.reconstruido : null,
          diferencia: dif, valor: dif === null ? null : U.mul(it.costo, dif), existe: !!p
        };
      });
      var t = { contados: 0, conDiferencia: 0, faltante: 0, sobrante: 0, valorFaltante: 0, valorSobrante: 0, valorNeto: 0 };
      filas.forEach(function (f) {
        if (f.fisico === null) return;
        t.contados++;
        if (f.diferencia !== 0) t.conDiferencia++;
        if (f.diferencia < 0) { t.faltante = U.r3(t.faltante - f.diferencia); t.valorFaltante = U.sub(t.valorFaltante, f.valor); }
        if (f.diferencia > 0) { t.sobrante = U.r3(t.sobrante + f.diferencia); t.valorSobrante = U.sum([t.valorSobrante, f.valor]); }
      });
      t.valorNeto = U.sub(t.valorSobrante, t.valorFaltante);
      return { filas: filas, totales: t };
    },

    /** Finaliza el conteo: ajusta el stock de los productos contados al valor físico y guarda el historial. */
    finalizarAuditoria: function (id) {
      var u = Auth.exigirAdmin();
      var a = api.auditoria(id);
      if (!a || a.estado !== 'en_curso') throw new Error('El conteo no está en curso.');
      if (!a.items.some(function (it) { return it.fisico !== null && it.fisico !== undefined; })) {
        throw new Error('Registre al menos una cantidad contada antes de finalizar.');
      }
      var ajustes = 0;
      var fin = ahora();
      var nota = 'Conteo físico #' + numeroAuditoria(api.data.auditorias, a);
      var mov = a.desde ? movimientosStock(a.desde, a.hasta, a.id) : null;
      a.items.forEach(function (it) {
        var p = api.producto(it.productoId);
        if (mov) {
          // Se guarda el cálculo del período tal como quedó al finalizar
          var c = calculoRango(it, p, mov);
          it.stockRango = c.inicial;
          it.ingresosRango = c.ingresos;
          it.vendidoRango = c.vendido;
          it.ajustesRango = c.ajustes;
          it.reconstruido = c.reconstruido;
          it.esperado = c.esperado;
        } else {
          it.esperado = p ? p.stock : it.stockInicial;
        }
        if (it.fisico === null || it.fisico === undefined || !p) return;
        it.diferencia = U.r3(it.fisico - it.esperado);
        // Se corrige el stock por la diferencia (si el período termina hoy, el stock queda igual a lo contado)
        if (it.diferencia !== 0) {
          var anterior = p.stock;
          p.stock = U.r3(p.stock + it.diferencia);
          ajustes++;
          // Queda en el historial de ingresos como ajuste (no se vuelve a contar en la reconstrucción del stock)
          api.data.ingresos.push(registroAjusteConteo(a, it, u, fin, nota, p, anterior));
        }
      });
      a.estado = 'finalizada';
      a.fin = fin;
      a.finalizadaPorId = u.id;
      a.finalizadaPorNombre = u.nombre;
      a.ajustes = ajustes;
      a.totales = api.cruceAuditoria(a).totales;
      api.guardar(true);
      return a;
    },

    cancelarAuditoria: function (id) {
      var u = Auth.exigirAdmin();
      var a = api.auditoria(id);
      if (!a || a.estado !== 'en_curso') throw new Error('El conteo no está en curso.');
      a.estado = 'cancelada';
      a.fin = ahora();
      a.finalizadaPorId = u.id;
      a.finalizadaPorNombre = u.nombre;
      api.guardar();
      return a;
    },

    /* ---------- Usuarios ---------- */
    usuario: function (id) { return buscar(api.data.usuarios, id); },

    /** Busca por nombre de usuario sin distinguir mayúsculas/minúsculas. */
    porUsuario: function (nombreUsuario) {
      var k = String(nombreUsuario || '').trim().toLowerCase();
      if (!k) return null;
      return api.data.usuarios.find(function (u) { return u.usuario.toLowerCase() === k; }) || null;
    },

    adminsActivos: function () {
      return api.data.usuarios.filter(function (u) { return u.rol === 'admin' && u.activo; });
    },

    /**
     * Crea o edita un usuario (solo administrador).
     * u: { id?, nombre, usuario, rol, activo, clave (obligatoria al crear) }
     */
    guardarUsuario: function (u) {
      var yo = Auth.exigirAdmin();
      var existente = u.id ? api.usuario(u.id) : null;
      if (u.id && !existente) throw new Error('Usuario no encontrado.');
      var limpio = {
        nombre: txt(u.nombre),
        usuario: txt(u.usuario),
        rol: u.rol === 'admin' ? 'admin' : 'cajero',
        activo: u.activo === undefined ? (existente ? existente.activo : true) : !!u.activo
      };
      if (!limpio.nombre) throw new Error('El nombre completo es obligatorio.');
      if (!/^\S{3,30}$/.test(limpio.usuario)) throw new Error('El usuario debe tener entre 3 y 30 caracteres, sin espacios.');
      var dup = api.porUsuario(limpio.usuario);
      if (dup && (!existente || dup.id !== existente.id)) throw new Error('El usuario "' + limpio.usuario + '" ya existe.');
      if (existente) {
        if (existente.id === yo.id && (limpio.rol !== 'admin' || !limpio.activo)) {
          throw new Error('No puede quitarse el rol de administrador ni desactivar su propio usuario.');
        }
        if (existente.rol === 'admin' && existente.activo && (limpio.rol !== 'admin' || !limpio.activo) &&
            api.adminsActivos().length <= 1) {
          throw new Error('Debe quedar al menos un administrador activo.');
        }
        Object.assign(existente, limpio);
        if (existente.rol === 'cajero') existente.debeCambiarClave = false; // A las cajeras no se les pide cambiarla
        // Mantener el nombre actualizado en su caja abierta
        api.data.cajas.forEach(function (c) {
          if (c.usuarioId === existente.id && c.estado === 'abierta') c.usuarioNombre = existente.nombre;
        });
        api.guardar(true);
        return existente;
      }
      validarClave(u.clave);
      var sal = Auth.nuevaSal();
      var nuevo = Object.assign({
        id: U.uid(), sal: sal, hash: Auth.hashClave(sal, u.clave),
        debeCambiarClave: false, creado: ahora(), ultimoIngreso: null, ultimoAcceso: null,
        intentosFallidos: 0, bloqueadoHasta: null
      }, limpio);
      api.data.usuarios.push(nuevo);
      api.guardar(true);
      return nuevo;
    },

    /**
     * Cambia la contraseña. El administrador puede cambiar la de cualquiera;
     * cada usuario puede cambiar la suya indicando la contraseña actual.
     */
    cambiarClave: function (id, nueva, actual) {
      var yo = Auth.exigirSesion(true);
      if (yo.debeCambiarClave && id !== yo.id) throw new Error('Debe cambiar su contraseña antes de continuar.');
      var u = api.usuario(id);
      if (!u) throw new Error('Usuario no encontrado.');
      // Las cajeras no cambian contraseñas (ni la propia): lo hace el administrador desde Usuarios
      if (yo.rol !== 'admin') throw new Error('Solo el administrador puede cambiar contraseñas (desde Usuarios).');
      if (u.id === yo.id && actual !== undefined && !Auth.claveCorrecta(u, actual)) {
        throw new Error('La contraseña actual no es correcta.');
      }
      validarClave(nueva);
      if (Auth.claveCorrecta(u, nueva) && u.debeCambiarClave) throw new Error('La nueva contraseña debe ser distinta de la actual.');
      u.sal = Auth.nuevaSal();
      u.hash = Auth.hashClave(u.sal, nueva);
      delete u.hashMicromark; // Ya no se usa la contraseña de MICROMARK
      u.debeCambiarClave = false;
      u.intentosFallidos = 0;
      u.bloqueadoHasta = null;
      api.guardar(true);
      return u;
    },

    eliminarUsuario: function (id) {
      var yo = Auth.exigirAdmin();
      var u = api.usuario(id);
      if (!u) throw new Error('Usuario no encontrado.');
      if (u.id === yo.id) throw new Error('No puede eliminar su propio usuario.');
      if (u.rol === 'admin' && u.activo && api.adminsActivos().length <= 1) throw new Error('Debe quedar al menos un administrador activo.');
      if (api.cajaAbierta(u.id)) throw new Error('El usuario tiene una caja abierta. Ciérrela antes de eliminarlo.');
      api.data.usuarios = api.data.usuarios.filter(function (x) { return x.id !== id; });
      api.guardar(true);
    },

    /** Inicio de sesión correcto: guarda último ingreso/acceso y reinicia los intentos fallidos. */
    registrarIngreso: function (id) {
      var u = api.usuario(id);
      if (!u) return;
      u.ultimoIngreso = ahora();
      u.ultimoAcceso = u.ultimoIngreso;
      u.intentosFallidos = 0;
      u.bloqueadoHasta = null;
      api.guardar();
    },

    /** Milisegundos que faltan para que se desbloquee la cuenta (0 si no está bloqueada). */
    bloqueoRestante: function (u) {
      if (!u || !u.bloqueadoHasta) return 0;
      var ms = new Date(u.bloqueadoHasta).getTime() - Date.now();
      return ms > 0 ? ms : 0;
    },

    /**
     * Contraseña incorrecta: suma un intento. Al llegar a MAX_INTENTOS bloquea la cuenta 5 minutos.
     * Devuelve { restantes, bloqueadoMs }. No requiere sesión (se usa desde la pantalla de inicio).
     */
    registrarIntentoFallido: function (id) {
      var u = api.usuario(id);
      if (!u) return { restantes: MAX_INTENTOS, bloqueadoMs: 0 };
      if (u.bloqueadoHasta && !api.bloqueoRestante(u)) { u.bloqueadoHasta = null; u.intentosFallidos = 0; }
      u.intentosFallidos = (u.intentosFallidos || 0) + 1;
      var res = { restantes: Math.max(0, MAX_INTENTOS - u.intentosFallidos), bloqueadoMs: 0 };
      if (u.intentosFallidos >= MAX_INTENTOS) {
        u.bloqueadoHasta = new Date(Date.now() + BLOQUEO_MS).toISOString();
        u.intentosFallidos = 0;
        res.bloqueadoMs = BLOQUEO_MS;
      }
      api.guardar();
      return res;
    },

    /**
     * Recuperación de la contraseña de un administrador SIN sesión: solo con el permiso que
     * entrega el programa de la computadora tras escribir el código del archivo local
     * (ver js/recuperar.js y recuperacion.go). Desbloquea y reactiva la cuenta.
     */
    restablecerClaveRecuperacion: function (permiso, id, nueva) {
      if (!window.Recuperacion || !Recuperacion.permisoValido(permiso)) throw new Error('El código de recuperación no es válido o venció. Vuelva a empezar.');
      var u = api.usuario(id);
      if (!u || u.rol !== 'admin') throw new Error('Elija un usuario administrador.');
      validarClave(nueva);
      u.sal = Auth.nuevaSal();
      u.hash = Auth.hashClave(u.sal, nueva);
      delete u.hashMicromark;
      u.debeCambiarClave = false;
      u.intentosFallidos = 0;
      u.bloqueadoHasta = null;
      u.activo = true;
      api.guardar(true);
      return u;
    },

    desbloquearUsuario: function (id) {
      Auth.exigirAdmin();
      var u = api.usuario(id);
      if (!u) throw new Error('Usuario no encontrado.');
      u.intentosFallidos = 0;
      u.bloqueadoHasta = null;
      api.guardar(true);
    },

    /** Indica si la cuenta inicial sigue con la contraseña de fábrica. */
    claveInicialPendiente: function () {
      var u = api.porUsuario(USUARIO_INICIAL);
      return !!(u && u.activo && u.debeCambiarClave && Auth.claveCorrecta(u, CLAVE_INICIAL));
    },

    /* ---------- Configuración ---------- */
    guardarConfig: function (nuevo) {
      Auth.exigirAdmin();
      Object.assign(api.data.config, nuevo);
      api.guardar();
    },

    /** ¿Se permiten artículos manuales (fuera del catálogo) en la caja? (por defecto sí) */
    permiteManual: function () { return api.data.config.permitirManual !== false; },

    /** Opciones del lector de códigos (solo el administrador las cambia; se aplican en la caja). */
    lector: function () { return api.data.config.lector || lectorInicial(); },

    guardarLector: function (nuevo) {
      Auth.exigirAdmin();
      api.data.config.lector = normalizarLector(Object.assign({}, api.lector(), nuevo || {}));
      api.guardar(true);
    },

    /* ---------- Respaldo ---------- */
    exportar: function () {
      Auth.exigirAdmin();
      return JSON.stringify(JSON.parse(api.estadoCompleto()), null, 2);
    },

    importar: function (texto) {
      Auth.exigirAdmin();
      var obj = JSON.parse(texto);
      var datos = obj && obj.datos ? obj.datos : obj;
      if (!datos || typeof datos !== 'object' || !Array.isArray(datos.productos) || !Array.isArray(datos.ventas)) {
        throw new Error('El archivo no tiene el formato de respaldo esperado.');
      }
      var usuariosActuales = api.data.usuarios;
      var nuevos = normalizar(datos);
      // Respaldos antiguos (sin usuarios): se conservan las cuentas actuales
      if (!Array.isArray(datos.usuarios) || !datos.usuarios.length) nuevos.usuarios = usuariosActuales;
      asegurarAdmin(nuevos);
      nuevos.rev = api.data.rev || 0; // La revisión sigue avanzando aunque el respaldo sea antiguo
      api.data = nuevos;
      api.data.sembrado = true;
      api.guardar(true);
    },

    /* ---------- Importación desde MICROMARK PRO (ver js/micromark.js) ---------- */
    /**
     * ¿Instalación nueva? Sin productos, ventas, clientes ni cajas, sin una importación anterior y solo con
     * la cuenta inicial admin / admin123 sin usar. En ese caso se puede importar sin iniciar sesión.
     */
    esInstalacionNueva: function () {
      var d = api.data;
      return !api.sinDatos && !d.productos.length && !d.ventas.length && !d.clientes.length && !d.cajas.length &&
        !d.ingresos.length && !d.empleados.length && !d.importacionMicromark && d.usuarios.length === 1 && api.claveInicialPendiente();
    },

    /** ¿Hay datos del negocio que una importación reemplazaría? (ventas o productos) */
    tieneDatosNegocio: function () { return api.data.ventas.length > 0 || api.data.productos.length > 0; },

    /** "Empezar sin importar" en la pantalla de inicio: no se vuelve a ofrecer allí (sí en Configuración). */
    omitirMicromark: function () {
      if (!api.esInstalacionNueva()) return;
      api.data.config.micromarkOmitido = true;
      api.guardar(true);
    },

    /**
     * Reemplaza TODOS los datos por los importados de MICROMARK (armados y validados en memoria por
     * Micromark.convertir). En una instalación nueva no requiere sesión; si no, el administrador debe
     * escribir su contraseña. Se conserva la configuración (con el nombre del negocio que indique la
     * importación) y la revisión sigue avanzando. Se guarda una sola vez, de inmediato.
     */
    reemplazarConImportacion: function (nuevos, clave) {
      if (!api.esInstalacionNueva()) {
        var admin = Auth.exigirAdmin();
        if (!Auth.claveCorrecta(admin, clave)) throw new Error('La contraseña de administrador no es correcta.');
      }
      var d = normalizar(nuevos);
      asegurarAdmin(d);
      d.rev = Number(api.data.rev) || 0;
      d.sembrado = true;
      var anterior = api.data;
      api.data = d;
      try {
        // Totales de los conteos importados (para el historial), calculados con los datos ya convertidos
        d.auditorias.forEach(function (a) { if (a.importado && !a.totales) a.totales = api.cruceAuditoria(a).totales; });
      } catch (e) {
        api.data = anterior;
        throw e;
      }
      api.guardar(true);
      return d;
    },

    /**
     * Primer ingreso de un usuario importado de MICROMARK: su contraseña ya se verificó con la base de
     * MICROMARK; se guarda con el formato propio (sal + SHA-256) y se borra la de MICROMARK. No requiere sesión.
     */
    migrarClaveMicromark: function (id, clave) {
      var u = api.usuario(id);
      if (!u || !u.hashMicromark) return;
      u.sal = Auth.nuevaSal();
      u.hash = Auth.hashClave(u.sal, clave);
      delete u.hashMicromark;
      u.debeCambiarClave = false;
      api.guardar(true);
    },

    /**
     * "Empezar de cero": borra todos los datos del negocio (productos, categorías, ventas, cajas, ingresos,
     * movimientos, clientes, empleados, conteos…). Se conservan las cuentas de usuario y la configuración.
     * Exige la contraseña del administrador. Se guarda en el disco de inmediato.
     */
    reiniciar: function (clave) {
      var admin = Auth.exigirAdmin();
      if (!Auth.claveCorrecta(admin, clave)) throw new Error('La contraseña no es correcta.');
      var usuarios = api.data.usuarios;
      var config = api.data.config;
      var rev = api.data.rev || 0;
      api.data = vacio();
      api.data.rev = rev;
      api.data.usuarios = usuarios;
      api.data.config = config;
      asegurarAdmin(api.data);
      sembrar();
      api.data.sembrado = true;
      api.guardar(true);
    }
  };

  function validarIngreso(id, cantidad, costo) {
    var p = api.producto(id);
    if (!p) throw new Error('Producto no encontrado.');
    if (U.r3(U.num(cantidad)) <= 0) throw new Error('La cantidad de "' + p.nombre + '" debe ser mayor a 0.');
    if (costo !== null && costo !== undefined && String(costo).trim() !== '' && U.num(costo) < 0) {
      throw new Error('El costo de "' + p.nombre + '" no puede ser negativo.');
    }
    return p;
  }

  function aplicarIngreso(u, p, cantidad, costo, nota, fecha, detalle) {
    cantidad = U.r3(U.num(cantidad));
    var stockAnterior = p.stock;
    p.stock = U.sumaCant(p.stock, cantidad);
    if (costo !== null && costo !== undefined && costo !== '' && U.num(costo) > 0) {
      p.precioCompra = U.r2(U.num(costo));
    }
    var ing = registrarMovimientoStock('ingreso', u, p, {
      cantidad: cantidad, stockAnterior: stockAnterior, stockNuevo: p.stock,
      costo: p.precioCompra, monto: U.mul(p.precioCompra, cantidad), nota: txt(nota)
    }, fecha);
    if (detalle) ing.detalle = txt(detalle).slice(0, 120);
  }

  /**
   * Agrega un registro al historial de ingresos (api.data.ingresos). tipo:
   *  'ingreso' = ingreso de mercadería (suma al "monto total al costo");
   *  'alta'    = producto creado con stock inicial (cantidad = stock inicial, costo = precio de compra);
   *  'ajuste'  = cambio de stock desde Productos o por un conteo físico (cantidad con signo);
   *  'precio'  = cambio del precio de compra y/o venta (cantidad 0).
   */
  function registrarMovimientoStock(tipo, u, p, datos, fecha) {
    var r = Object.assign({
      id: U.uid(), tipo: tipo, productoId: p.id, codigo: p.codigo, nombre: p.nombre
    }, datos, {
      nota: txt(datos.nota), fecha: fecha || ahora(),
      usuarioId: u ? u.id : null, usuarioNombre: u ? u.nombre : ''
    });
    if (p.granel || (p.unidad && p.unidad !== 'unidad')) r.unidad = p.unidad;
    if (p.granel) r.granel = true;
    api.data.ingresos.push(r);
    return r;
  }

  /** Registro de historial del ajuste de un producto por un conteo finalizado (id fijo: no se duplica). */
  function registroAjusteConteo(a, it, u, fecha, nota, p, anterior) {
    var r = {
      id: 'conteo-' + a.id + '-' + it.productoId, tipo: 'ajuste', auditoriaId: a.id,
      productoId: it.productoId, codigo: it.codigo, nombre: it.nombre, cantidad: it.diferencia,
      costo: U.r2(U.num(it.costo)), monto: U.mul(U.num(it.costo), it.diferencia), nota: nota, fecha: fecha,
      usuarioId: u ? u.id : (a.finalizadaPorId || null), usuarioNombre: u ? u.nombre : (a.finalizadaPorNombre || '')
    };
    if (anterior !== undefined) { r.stockAnterior = U.r3(anterior); r.stockNuevo = U.r3(anterior + it.diferencia); }
    if (p && (p.granel || (p.unidad && p.unidad !== 'unidad'))) r.unidad = p.unidad;
    if (p && p.granel) r.granel = true;
    return r;
  }

  /** Número del conteo: el guardado o, en conteos antiguos, su posición por fecha de inicio. */
  function numeroAuditoria(lista, a) {
    if (a.numero) return a.numero;
    var orden = lista.slice().sort(function (x, y) { return String(x.inicio || '') < String(y.inicio || '') ? -1 : 1; });
    return orden.indexOf(a) + 1 || lista.length + 1;
  }

  /** Presentación de compra por defecto: {nombre, contenido > 0} o null. */
  function normalizarPresentacion(x) {
    if (!x || typeof x !== 'object') return null;
    var contenido = U.r3(U.num(x.contenido));
    if (contenido <= 0) return null;
    return { nombre: txt(x.nombre).slice(0, 30) || 'Paquete', contenido: contenido };
  }

  /** Códigos alternos de un producto (los anteriores, p. ej. el manual de MICROMARK). */
  function alternos(p) { return p && Array.isArray(p.codigosAlternos) ? p.codigosAlternos : []; }

  /** Código principal y alternos (sin vacíos). */
  function codigosDe(p) {
    if (!p) return [];
    return (p.codigo ? [p.codigo] : []).concat(alternos(p)).filter(function (c) { return !!c; });
  }

  /** Producto (también inactivo) cuyo código principal o alterno es `codigo` (sin distinguir mayúsculas), salvo excluirId. */
  function duenoCodigo(codigo, excluirId) {
    codigo = txt(codigo).toLowerCase();
    if (!codigo) return null;
    return api.data.productos.find(function (x) {
      return x.id !== excluirId && codigosDe(x).some(function (c) { return c.toLowerCase() === codigo; });
    }) || null;
  }

  /** Siguiente código interno libre (G0001, G0002…) para productos sin código de barras. */
  function codigoInterno() {
    var sec = api.data.secuencia;
    var codigo;
    do {
      sec.interno = (Number(sec.interno) || 0) + 1;
      codigo = 'G' + String(sec.interno).padStart(4, '0');
    } while (api.porCodigo(codigo, true));
    return codigo;
  }

  function validarClave(clave) {
    if (String(clave || '').length < 4) throw new Error('La contraseña debe tener al menos 4 caracteres.');
  }

  function nombreCliente(c) { return (c.nombre + ' ' + (c.apellido || '')).trim(); }

  /**
   * Costo de una línea vendida para calcular la ganancia. Los artículos manuales no tienen costo
   * conocido: se toma su importe como costo, así su ganancia cuenta como 0.
   */
  function costoLinea(l) { return l.manual ? U.r2(l.subtotal) : U.mul(l.costo || 0, l.cantidad); }
  api.costoLinea = costoLinea;

  /** Costo (para la ganancia) de todas las líneas de una venta. */
  api.costoVenta = function (v) { return U.sum(v.items.map(costoLinea)); };

  /** Importe de los artículos manuales de una lista de ventas (sin costo: ganancia 0). */
  api.importeManual = function (ventas) {
    return U.sum(ventas.map(function (v) {
      return U.sum(v.items.filter(function (l) { return l.manual; }).map(function (l) { return l.subtotal; }));
    }));
  };

  /** Agrupa los productos vendidos: [{productoId, codigo, nombre, cantidad, importe, costo, manual}] (más vendidos primero). */
  function agruparProductos(ventas) {
    var mapa = {};
    ventas.forEach(function (v) {
      v.items.forEach(function (l) {
        var k = l.manual ? 'manual:' + String(l.nombre).toLowerCase() : l.productoId || l.nombre;
        if (!mapa[k]) {
          mapa[k] = {
            productoId: l.productoId || null, codigo: l.codigo || '', nombre: l.manual ? l.nombre + ' (manual)' : l.nombre,
            cantidad: 0, importe: 0, costo: 0, manual: !!l.manual, unidad: l.unidad || 'unidad', granel: !!l.granel
          };
        }
        mapa[k].cantidad = U.sumaCant(mapa[k].cantidad, l.cantidad);
        mapa[k].importe = U.sum([mapa[k].importe, l.subtotal]);
        mapa[k].costo = U.sum([mapa[k].costo, costoLinea(l)]);
      });
    });
    return Object.keys(mapa).map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return b.cantidad - a.cantidad || b.importe - a.importe; });
  }
  api.agruparProductos = agruparProductos;

  /**
   * Movimientos de stock por producto: dentro del período desde–hasta y posteriores a "hasta".
   * { dentro: {id: {ingresos, vendido, ajustes}}, despues: {id: {...}} }. Las ventas anuladas no cuentan
   * (su stock se devolvió). Los ajustes son los de conteos finalizados (excepto `excluirAuditoria`).
   */
  function movimientosStock(desde, hasta, excluirAuditoria) {
    var r = U.rangoDia(desde, hasta);
    var out = { dentro: {}, despues: {} };
    var sumar = function (fecha, id, campo, n) {
      var t = new Date(fecha).getTime();
      if (!id || !(t >= r[0])) return;
      var grupo = t <= r[1] ? out.dentro : out.despues;
      var x = grupo[id] || (grupo[id] = { ingresos: 0, vendido: 0, ajustes: 0 });
      x[campo] = U.r3(x[campo] + (Number(n) || 0));
    };
    api.data.ingresos.forEach(function (i) {
      // Ingresos y altas de producto suman como ingresos; los ajustes de stock hechos en Productos, como
      // ajustes. Los ajustes de conteos ya se cuentan abajo (desde las auditorías) y los cambios de precio no mueven stock.
      var tipo = i.tipo || 'ingreso';
      if (tipo === 'ingreso' || tipo === 'alta') sumar(i.fecha, i.productoId, 'ingresos', i.cantidad);
      else if (tipo === 'ajuste' && !i.auditoriaId) sumar(i.fecha, i.productoId, 'ajustes', i.cantidad);
    });
    api.data.ventas.forEach(function (v) {
      if (v.anulada) return;
      v.items.forEach(function (l) { sumar(v.fecha, l.productoId, 'vendido', l.cantidad); });
    });
    api.data.auditorias.forEach(function (a) {
      if (a.estado !== 'finalizada' || a.id === excluirAuditoria) return;
      a.items.forEach(function (it) { if (it.diferencia) sumar(a.fin, it.productoId, 'ajustes', it.diferencia); });
    });
    return out;
  }

  /**
   * Cálculo del período para un ítem de conteo: stock esperado al final del período (stock actual del
   * sistema menos lo ocurrido después) y stock inicial reconstruido = esperado − ingresos + vendido − ajustes.
   * Si la reconstrucción da negativa (p. ej. stock editado a mano), se usa el stock al iniciar el conteo.
   */
  function calculoRango(it, p, mov) {
    var cero = { ingresos: 0, vendido: 0, ajustes: 0 };
    var d = mov.dentro[it.productoId] || cero, x = mov.despues[it.productoId] || cero;
    var actual = p ? p.stock : it.stockInicial;
    var esperado = U.r3(actual - x.ingresos + x.vendido - x.ajustes);
    var inicial = U.r3(esperado - d.ingresos + d.vendido - d.ajustes);
    var reconstruido = inicial >= 0;
    if (!reconstruido) inicial = it.stockInicial;
    return { inicial: inicial, ingresos: d.ingresos, vendido: d.vendido, ajustes: d.ajustes, esperado: esperado, reconstruido: reconstruido };
  }

  /** Actualiza el último acceso del usuario con sesión (como máximo una vez por minuto). */
  function marcarAcceso() {
    var u = window.Auth ? Auth.usuario() : null;
    if (!u) return;
    var t = u.ultimoAcceso ? new Date(u.ultimoAcceso).getTime() : 0;
    if (Date.now() - t > 60000) u.ultimoAcceso = ahora();
  }

  /** Devuelve la categoría con ese nombre (sin distinguir mayúsculas); si no existe, la crea. */
  function asegurarCategoria(d, nombre) {
    var c = d.categorias.find(function (x) { return mismo(x.nombre, nombre); });
    if (c) return c;
    c = { id: U.uid(), nombre: txt(nombre), descripcion: '', activo: true, creado: ahora() };
    d.categorias.push(c);
    return c;
  }

  /** Garantiza que toda categoría usada por un producto exista en la lista (migra las categorías de texto libre). */
  function sincronizarCategorias(d) {
    var antes = d.categorias.length;
    d.productos.forEach(function (p) {
      p.categoria = asegurarCategoria(d, p.categoria || 'General').nombre;
    });
    return d.categorias.length !== antes;
  }

  /**
   * Garantiza que exista al menos un administrador activo. Si no hay ninguno
   * (primer uso o datos anteriores a los usuarios) crea la cuenta inicial
   * admin / admin123, que pide cambiar la contraseña al ingresar.
   * Devuelve true si modificó los datos.
   */
  function asegurarAdmin(d) {
    if (d.usuarios.some(function (u) { return u.rol === 'admin' && u.activo; })) return false;
    var sal = Auth.nuevaSal();
    var existente = d.usuarios.find(function (u) { return u.usuario.toLowerCase() === USUARIO_INICIAL; });
    var admin = existente || { id: U.uid(), usuario: USUARIO_INICIAL, creado: ahora(), ultimoIngreso: null, ultimoAcceso: null };
    Object.assign(admin, {
      nombre: existente ? existente.nombre : 'Administrador', rol: 'admin', activo: true,
      sal: sal, hash: Auth.hashClave(sal, CLAVE_INICIAL), debeCambiarClave: true,
      intentosFallidos: 0, bloqueadoHasta: null
    });
    if (!existente) d.usuarios.push(admin);
    return true;
  }

  /** Primer uso: base vacía (sin productos de ejemplo), solo la categoría "General". */
  function sembrar() {
    asegurarCategoria(api.data, 'General');
  }

  /** Normaliza datos guardados o importados. Migra datos de versiones anteriores sin perder nada. */
  function normalizar(d) {
    var base = vacio();
    var lista = function (k) { return Array.isArray(d[k]) ? d[k] : []; };
    var out = {
      version: VERSION,
      rev: Math.max(0, Math.floor(Number(d.rev)) || 0), // Datos anteriores sin revisión: 0
      config: Object.assign(configInicial(), d.config || {}),
      productos: lista('productos'),
      categorias: lista('categorias'),
      ventas: lista('ventas'),
      cajas: lista('cajas'),
      ingresos: lista('ingresos'),
      movimientos: lista('movimientos'),
      clientes: lista('clientes'),
      abonos: lista('abonos'),
      empleados: lista('empleados'),
      asistencias: lista('asistencias'),
      auditorias: lista('auditorias'),
      usuarios: lista('usuarios'),
      secuencia: Object.assign(base.secuencia, d.secuencia || {}),
      sembrado: !!d.sembrado
    };
    out.config.lector = normalizarLector(out.config.lector);
    out.config.permitirManual = out.config.permitirManual !== false;
    out.productos.forEach(function (p) {
      p.id = p.id || U.uid();
      p.precioCompra = U.r2(U.num(p.precioCompra));
      p.precioVenta = U.r2(U.num(p.precioVenta));
      p.stock = U.r3(U.num(p.stock));
      p.stockMinimo = U.r3(U.num(p.stockMinimo));
      p.codigo = String(p.codigo || '');
      p.nombre = String(p.nombre || '');
      p.categoria = String(p.categoria || 'General').trim() || 'General';
      p.ubicacion = String(p.ubicacion || '');
      p.unidad = UNIDADES[p.unidad] ? p.unidad : 'unidad';
      p.granel = !!p.granel && p.unidad !== 'unidad';
      p.codigoInterno = !!p.codigoInterno;
      p.codigosAlternos = Array.isArray(p.codigosAlternos)
        ? p.codigosAlternos.map(function (c) { return txt(c); }).filter(function (c) { return !!c; }) : [];
      p.presentacion = normalizarPresentacion(p.presentacion);
      p.inactivo = !!p.inactivo;
    });
    out.categorias = out.categorias.filter(function (c) { return c && txt(c.nombre); });
    out.categorias.forEach(function (c) {
      c.id = c.id || U.uid();
      c.nombre = txt(c.nombre);
      c.descripcion = String(c.descripcion || '');
      c.activo = c.activo !== false;
    });
    sincronizarCategorias(out);
    out.ventas.forEach(function (v) {
      v.clienteNombre = v.clienteNombre || CONSUMIDOR_FINAL;
      v.clienteId = v.clienteId || null;
    });
    out.ingresos.forEach(function (i) {
      if (i.monto === undefined) i.monto = U.mul(i.costo || 0, i.cantidad || 0);
      if (TIPOS_REGISTRO.indexOf(i.tipo) < 0) i.tipo = 'ingreso'; // Registros anteriores: ingresos de mercadería
    });
    // Ajustes de conteos finalizados antes de este historial: se agregan una sola vez (id fijo)
    var ids = {};
    out.ingresos.forEach(function (i) { ids[i.id] = 1; });
    out.auditorias.forEach(function (a) {
      if (!a || a.estado !== 'finalizada' || !Array.isArray(a.items)) return;
      var nota = 'Conteo físico #' + numeroAuditoria(out.auditorias, a);
      a.items.forEach(function (it) {
        if (!it.diferencia || typeof it.diferencia !== 'number') return;
        if (ids['conteo-' + a.id + '-' + it.productoId]) return;
        var p = out.productos.find(function (x) { return x.id === it.productoId; });
        out.ingresos.push(registroAjusteConteo(a, it, null, a.fin || a.inicio, nota, p));
      });
    });
    out.clientes.forEach(function (c) {
      c.id = c.id || U.uid();
      c.nombre = String(c.nombre || '');
      c.apellido = String(c.apellido || '');
      c.documento = String(c.documento || '');
      c.limiteCredito = U.r2(U.num(c.limiteCredito));
      c.creditoUsado = U.r2(U.num(c.creditoUsado));
      c.categoria = CATEGORIAS_CLIENTE.indexOf(c.categoria) >= 0 ? c.categoria : 'regular';
      c.activo = c.activo !== false;
    });
    out.empleados.forEach(function (e) {
      e.id = e.id || U.uid();
      e.activo = e.activo !== false;
      e.salarioBase = U.r2(U.num(e.salarioBase));
    });
    out.usuarios = out.usuarios.filter(function (u) { return u && u.usuario; });
    out.usuarios.forEach(function (u) {
      u.id = u.id || U.uid();
      u.nombre = String(u.nombre || u.usuario);
      u.usuario = String(u.usuario);
      u.rol = u.rol === 'admin' ? 'admin' : 'cajero';
      u.activo = u.activo !== false;
      u.debeCambiarClave = u.rol === 'admin' && !!u.debeCambiarClave; // Solo al administrador se le pide cambiarla
      u.intentosFallidos = Number(u.intentosFallidos) || 0;
      u.bloqueadoHasta = u.bloqueadoHasta || null;
      if (u.ultimoAcceso === undefined) u.ultimoAcceso = u.ultimoIngreso || null;
    });
    var maxNum = out.ventas.reduce(function (m, v) { return Math.max(m, Number(v.numero) || 0); }, 0);
    if (out.secuencia.venta < maxNum) out.secuencia.venta = maxNum;
    // Importación desde MICROMARK PRO: datos de la importación y archivo completo de las tablas originales
    if (d.importacionMicromark && typeof d.importacionMicromark === 'object') out.importacionMicromark = d.importacionMicromark;
    if (Array.isArray(d.archivoMicromark)) out.archivoMicromark = d.archivoMicromark;
    return out;
  }

  return api;
})();
