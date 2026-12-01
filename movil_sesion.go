package main

// Inicio de sesión en el teléfono (página movil.html o app de Android).
//
// El teléfono, además del código de conexión (k) del QR, inicia sesión con el
// usuario y la contraseña del Punto de Venta. La computadora valida contra la
// base de datos y manda cada escaneo SOLO a la ventana de ese usuario:
//   - Administrador: los códigos van a Ingreso de mercadería / Productos.
//   - Cajera/Cajero: los códigos van a su caja; el teléfono ve el carrito y puede pedir COBRAR.
//
// Rutas en la red (https://IP:8766), cuerpo JSON:
//   POST /__movil/login   {k, usuario, clave} -> 200 {sesion, rol, nombre, usuarioId}
//        401 {"error":"token"}  código de conexión vencido (volver a escanear el QR)
//        401 {"error":"clave"}  usuario o contraseña incorrectos (+ "restantes")
//        403 {"error":"inactivo"|"cambiar_clave"}   429 {"error":"bloqueado","segundos":N}
//   POST /__movil/salir   {k, s}               -> 204
//   POST /__movil/escaneo {k, s, codigo, cantidad} -> 204 / 401 {"error":"token"|"sesion"}
//   POST /__movil/accion  {k, s, accion}       -> 204; acciones: cajero "cobrar", "limpiar",
//        "quitar_ultimo"; administrador "registrar_ingreso", "limpiar_ingreso"
//   GET  /__movil/pantalla?k=&s=&v=N           -> espera hasta 25 s a que cambie lo que
//        muestra la ventana del usuario: {v, estado, pcConectada, usuario:{nombre, rol}}
// Ruta local (127.0.0.1:8765, cabecera X-PuntoVenta: 1):
//   POST /__movil/pantalla {usuario: id, estado: {...}} -> 204 (la ventana publica su
//        carrito / lote para el teléfono; conviene repetirlo cada ~20 s como latido)
//   GET  /__movil/escaneos?desde=N&usuario=ID   (ver movil.go) devuelve también
//        "telefonos": nombres de los teléfonos con sesión de ese usuario.

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	sesionDuracion  = 14 * time.Hour
	maxIntentosTel  = 5  // por usuario
	maxIntentosIP   = 15 // por teléfono (varios usuarios pueden equivocarse en el mismo)
	bloqueoTel      = 5 * time.Minute
	telefonoActivo  = 90 * time.Second
	pcActivaMaximo  = 60 * time.Second
	maxEstadoBytes  = 64 << 10
	maxSesionesUser = 5
)

type sesionMovil struct {
	id        string
	usuarioID string
	rol       string
	nombre    string
	equipo    string
	creada    time.Time
	visto     time.Time
	guardado  time.Time // última vez que se escribió "visto" en el archivo
}

// Las sesiones se guardan en movil-sesiones.json para que los teléfonos no tengan
// que volver a entrar cuando se reinicia el programa o la computadora.
type sesionArchivo struct {
	ID        string    `json:"id"`
	UsuarioID string    `json:"usuarioId"`
	Rol       string    `json:"rol"`
	Nombre    string    `json:"nombre"`
	Equipo    string    `json:"equipo"`
	Creada    time.Time `json:"creada"`
	Visto     time.Time `json:"visto"`
}

func (p *puenteMovil) archivoSesiones() string {
	return filepath.Join(p.carpeta, "movil-sesiones.json")
}

// guardarSesiones escribe las sesiones vigentes (atómico). Requiere p.mu.
func (p *puenteMovil) guardarSesiones() {
	var lista []sesionArchivo
	for _, s := range p.sesiones {
		if time.Since(s.visto) > sesionDuracion {
			continue
		}
		lista = append(lista, sesionArchivo{s.id, s.usuarioID, s.rol, s.nombre, s.equipo, s.creada, s.visto})
		s.guardado = time.Now()
	}
	b, _ := json.Marshal(lista)
	tmp := p.archivoSesiones() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err == nil {
		os.Rename(tmp, p.archivoSesiones())
	}
}

func (p *puenteMovil) cargarSesiones() {
	b, err := os.ReadFile(p.archivoSesiones())
	if err != nil {
		return
	}
	var lista []sesionArchivo
	if json.Unmarshal(b, &lista) != nil {
		return
	}
	for _, s := range lista {
		if s.ID != "" && time.Since(s.Visto) < sesionDuracion {
			p.sesiones[s.ID] = &sesionMovil{id: s.ID, usuarioID: s.UsuarioID, rol: s.Rol, nombre: s.Nombre,
				equipo: s.Equipo, creada: s.Creada, visto: s.Visto, guardado: time.Now()}
		}
	}
}

type pantallaCaja struct {
	v      int
	estado json.RawMessage
	cuando time.Time
}

type fallosLogin struct {
	n     int
	hasta time.Time
}

type usuarioDB struct {
	ID               string `json:"id"`
	Usuario          string `json:"usuario"`
	Nombre           string `json:"nombre"`
	Rol              string `json:"rol"`
	Activo           *bool  `json:"activo"`
	Sal              string `json:"sal"`
	Hash             string `json:"hash"`
	HashMicromark    string `json:"hashMicromark"`
	DebeCambiarClave bool   `json:"debeCambiarClave"`
	BloqueadoHasta   string `json:"bloqueadoHasta"`
}

func (u *usuarioDB) activo() bool { return u.Activo == nil || *u.Activo }

// usuarios lee los usuarios guardados en la base (tabla usuarios).
func (a *almacen) usuarios() []usuarioDB {
	a.mu.Lock()
	defer a.mu.Unlock()
	var lista []usuarioDB
	for _, j := range a.cache["usuarios"] {
		var u usuarioDB
		if json.Unmarshal([]byte(j), &u) == nil && u.ID != "" {
			lista = append(lista, u)
		}
	}
	return lista
}

func (a *almacen) usuarioPorID(id string) *usuarioDB {
	for _, u := range a.usuarios() {
		if u.ID == id {
			uu := u
			return &uu
		}
	}
	return nil
}

func jsonError(w http.ResponseWriter, codigo int, datos map[string]any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(codigo)
	json.NewEncoder(w).Encode(datos)
}

func leerJSON(r *http.Request, v any) bool {
	return r.Method == http.MethodPost && json.NewDecoder(io.LimitReader(r.Body, maxEstadoBytes+1024)).Decode(v) == nil
}

// tokenValido comprueba el código de conexión del QR. Requiere p.mu.
func (p *puenteMovil) tokenValido(r *http.Request, k string) bool {
	if p.token != "" && subtle.ConstantTimeCompare([]byte(k), []byte(p.token)) == 1 {
		return true
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if t, ok := p.ultimos[ip]; ok && time.Since(t) < time.Second {
		time.Sleep(time.Second) // frenar intentos de adivinar el código
	}
	p.ultimos[ip] = time.Now()
	return false
}

// validar comprueba código de conexión y sesión; responde el error si no valen. Requiere p.mu.
func (p *puenteMovil) validar(w http.ResponseWriter, r *http.Request, k, s string) (*sesionMovil, bool) {
	if !p.tokenValido(r, k) {
		jsonError(w, http.StatusUnauthorized, map[string]any{"error": "token"})
		return nil, false
	}
	ses := p.sesiones[s]
	if ses == nil || s == "" || time.Since(ses.visto) > sesionDuracion {
		if ses != nil {
			delete(p.sesiones, s)
			p.guardarSesiones()
		}
		jsonError(w, http.StatusUnauthorized, map[string]any{"error": "sesion"})
		return nil, false
	}
	// El usuario puede haber sido desactivado o cambiado de rol en la computadora.
	if u := p.alm.usuarioPorID(ses.usuarioID); u == nil || !u.activo() || u.Rol != ses.rol {
		delete(p.sesiones, s)
		p.guardarSesiones()
		jsonError(w, http.StatusUnauthorized, map[string]any{"error": "sesion"})
		return nil, false
	}
	ses.visto = time.Now()
	if time.Since(ses.guardado) > 10*time.Minute {
		p.guardarSesiones()
	}
	return ses, true
}

// telefonosDe lista los teléfonos con sesión activa de un usuario. Requiere p.mu.
func (p *puenteMovil) telefonosDe(usuarioID string) []string {
	var lista []string
	for _, s := range p.sesiones {
		if s.usuarioID == usuarioID && time.Since(s.visto) < telefonoActivo {
			lista = append(lista, s.equipo)
		}
	}
	return lista
}

func nuevoID() string {
	b := make([]byte, 24)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (p *puenteMovil) registrarSesiones(mux *http.ServeMux) {
	mux.HandleFunc("/__movil/login", p.login)

	mux.HandleFunc("/__movil/salir", func(w http.ResponseWriter, r *http.Request) {
		var d struct{ K, S string }
		if !leerJSON(r, &d) {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		p.mu.Lock()
		if _, ok := p.sesiones[d.S]; ok {
			delete(p.sesiones, d.S)
			p.guardarSesiones()
		}
		p.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})

	mux.HandleFunc("/__movil/accion", func(w http.ResponseWriter, r *http.Request) {
		var d struct{ K, S, Accion string }
		if !leerJSON(r, &d) {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		ses, ok := p.validar(w, r, d.K, d.S)
		if !ok {
			return
		}
		permitidas := map[string][]string{
			"cajero": {"cobrar", "limpiar", "quitar_ultimo"},
			"admin":  {"registrar_ingreso", "limpiar_ingreso"},
		}
		valida := false
		for _, a := range permitidas[ses.rol] {
			if a == d.Accion {
				valida = true
			}
		}
		if !valida {
			jsonError(w, http.StatusForbidden, map[string]any{"error": "accion"})
			return
		}
		p.encolar(escaneo{Tipo: "accion", Accion: d.Accion, UsuarioID: ses.usuarioID})
		w.WriteHeader(http.StatusNoContent)
	})

	mux.HandleFunc("/__movil/pantalla", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		v, _ := strconv.Atoi(q.Get("v"))
		p.mu.Lock()
		ses, ok := p.validar(w, r, q.Get("k"), q.Get("s"))
		if !ok {
			p.mu.Unlock()
			return
		}
		uid, nombre, rol := ses.usuarioID, ses.nombre, ses.rol
		p.mu.Unlock()
		limite := time.NewTimer(25 * time.Second)
		defer limite.Stop()
		for {
			p.mu.Lock()
			pant := p.pantallas[uid]
			aviso := p.avisoPant
			if s := p.sesiones[q.Get("s")]; s != nil {
				s.visto = time.Now()
			}
			var resp map[string]any
			if pant != nil && pant.v > v || pant == nil && v != 0 {
				resp = respuestaPantalla(pant, nombre, rol)
			}
			p.mu.Unlock()
			if resp != nil {
				escribirJSON(w, resp)
				return
			}
			select {
			case <-aviso:
			case <-limite.C:
				p.mu.Lock()
				resp = respuestaPantalla(p.pantallas[uid], nombre, rol)
				p.mu.Unlock()
				escribirJSON(w, resp)
				return
			case <-r.Context().Done():
				return
			}
		}
	})
}

func respuestaPantalla(pant *pantallaCaja, nombre, rol string) map[string]any {
	resp := map[string]any{"v": 0, "estado": nil, "pcConectada": false, "usuario": map[string]string{"nombre": nombre, "rol": rol}}
	if pant != nil {
		resp["v"] = pant.v
		resp["estado"] = pant.estado
		resp["pcConectada"] = time.Since(pant.cuando) < pcActivaMaximo
	}
	return resp
}

func escribirJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

func (p *puenteMovil) login(w http.ResponseWriter, r *http.Request) {
	var d struct {
		K, Usuario, Clave, Equipo string
	}
	if !leerJSON(r, &d) {
		http.Error(w, "datos no válidos", http.StatusBadRequest)
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	nombreUsuario := strings.ToLower(strings.TrimSpace(d.Usuario))

	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.tokenValido(r, d.K) {
		jsonError(w, http.StatusUnauthorized, map[string]any{"error": "token"})
		return
	}
	// Límite de intentos por usuario y por teléfono (IP).
	for _, clave := range []string{"u:" + nombreUsuario, "ip:" + ip} {
		if f := p.fallos[clave]; f != nil && time.Now().Before(f.hasta) {
			jsonError(w, http.StatusTooManyRequests, map[string]any{"error": "bloqueado", "segundos": int(time.Until(f.hasta).Seconds()) + 1})
			return
		}
	}
	var u *usuarioDB
	for _, x := range p.alm.usuarios() {
		if strings.ToLower(x.Usuario) == nombreUsuario {
			xx := x
			u = &xx
		}
	}
	correcta := false
	if u != nil && u.Sal != "" && u.Hash != "" {
		h := sha256.Sum256([]byte(u.Sal + ":" + d.Clave))
		correcta = subtle.ConstantTimeCompare([]byte(hex.EncodeToString(h[:])), []byte(strings.ToLower(u.Hash))) == 1
	} else if u != nil && u.HashMicromark != "" {
		// Usuario importado de MICROMARK que todavía no entró en la computadora
		correcta = verificarClaveMicromark(u.HashMicromark, d.Clave)
	}
	if u != nil && u.BloqueadoHasta != "" {
		if t, err := time.Parse(time.RFC3339, u.BloqueadoHasta); err == nil && time.Now().Before(t) {
			jsonError(w, http.StatusTooManyRequests, map[string]any{"error": "bloqueado", "segundos": int(time.Until(t).Seconds()) + 1})
			return
		}
	}
	if !correcta {
		restantes := maxIntentosTel
		for _, clave := range []string{"u:" + nombreUsuario, "ip:" + ip} {
			f := p.fallos[clave]
			if f == nil || (!f.hasta.IsZero() && time.Now().After(f.hasta)) {
				f = &fallosLogin{}
				p.fallos[clave] = f
			}
			f.n++
			limite := maxIntentosTel
			if clave[0] == 'i' {
				limite = maxIntentosIP
			}
			if f.n >= limite {
				f.hasta = time.Now().Add(bloqueoTel)
				f.n = 0
			}
			if clave[0] == 'u' {
				restantes = maxIntentosTel - f.n
				if !f.hasta.IsZero() && time.Now().Before(f.hasta) {
					restantes = 0
				}
			}
		}
		jsonError(w, http.StatusUnauthorized, map[string]any{"error": "clave", "restantes": restantes})
		return
	}
	delete(p.fallos, "u:"+nombreUsuario)
	delete(p.fallos, "ip:"+ip)
	if !u.activo() {
		jsonError(w, http.StatusForbidden, map[string]any{"error": "inactivo"})
		return
	}
	if u.DebeCambiarClave {
		jsonError(w, http.StatusForbidden, map[string]any{"error": "cambiar_clave"})
		return
	}
	if u.Rol != "admin" && u.Rol != "cajero" {
		jsonError(w, http.StatusForbidden, map[string]any{"error": "inactivo"})
		return
	}
	// Limitar sesiones por usuario: se descarta la más antigua.
	var mias []*sesionMovil
	for _, s := range p.sesiones {
		if s.usuarioID == u.ID {
			mias = append(mias, s)
		}
	}
	for len(mias) >= maxSesionesUser {
		viejo := 0
		for i := range mias {
			if mias[i].visto.Before(mias[viejo].visto) {
				viejo = i
			}
		}
		delete(p.sesiones, mias[viejo].id)
		mias = append(mias[:viejo], mias[viejo+1:]...)
	}
	equipo := strings.TrimSpace(d.Equipo)
	if equipo == "" || len(equipo) > 40 {
		equipo = "Teléfono"
	}
	ses := &sesionMovil{id: nuevoID(), usuarioID: u.ID, rol: u.Rol, nombre: u.Nombre, equipo: equipo, creada: time.Now(), visto: time.Now()}
	p.sesiones[ses.id] = ses
	p.guardarSesiones()
	escribirJSON(w, map[string]any{"sesion": ses.id, "rol": u.Rol, "nombre": u.Nombre, "usuarioId": u.ID})
}

// publicarPantalla guarda lo que muestra la ventana de un usuario para su teléfono.
func (p *puenteMovil) registrarPantallaLocal(mux *http.ServeMux) {
	mux.HandleFunc("/__movil/pantalla", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		var d struct {
			Usuario string          `json:"usuario"`
			Estado  json.RawMessage `json:"estado"`
		}
		if !leerJSON(r, &d) || d.Usuario == "" || len(d.Estado) > maxEstadoBytes {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		p.mu.Lock()
		pant := p.pantallas[d.Usuario]
		if pant == nil {
			pant = &pantallaCaja{}
			p.pantallas[d.Usuario] = pant
		}
		if string(pant.estado) != string(d.Estado) {
			pant.v++
			pant.estado = d.Estado
			close(p.avisoPant)
			p.avisoPant = make(chan struct{})
		}
		pant.cuando = time.Now()
		p.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
}
