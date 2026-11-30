package main

// Teléfono como lector de códigos.
//
// Cuando la caja activa la opción, se abre un segundo servidor HTTPS en la red
// local (puerto 8766, certificado autofirmado) que sirve SOLO la página del
// teléfono (movil.html y sus archivos) y recibe los códigos escaneados.
// Los datos del negocio (/__datos) nunca se exponen en la red.
//
// Rutas locales (127.0.0.1:8765, cabecera X-PuntoVenta: 1):
//   POST /__movil/activar {"nuevo":bool} -> {"urls":[...], "token":"..."}; reinicia la cola.
//        El token se guarda en movil-token.txt y se mantiene entre usos para que el
//        teléfono (o la app de Android) recuerde la conexión; con "nuevo": true se cambia
//        y los teléfonos conectados deben volver a escanear el QR.
//   POST /__movil/desactivar  -> 204; cierra el servidor de red
//   GET  /__movil/escaneos?desde=N -> espera hasta 25 s:
//        {"ultimo":M,"escaneos":[{"n":1,"codigo":"...","cantidad":1}]}
// Ruta en la red (https://IP:8766):
//   POST /__movil/escaneo {"k":TOKEN,"codigo":"...","cantidad":N} -> 204 / 401

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"io/fs"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const puertoMovil = 8766

type escaneo struct {
	N         int     `json:"n"`
	Tipo      string  `json:"tipo"` // "codigo" o "accion"
	Codigo    string  `json:"codigo,omitempty"`
	Cantidad  float64 `json:"cantidad,omitempty"`
	Accion    string  `json:"accion,omitempty"`
	UsuarioID string  `json:"usuarioId"`
}

type puenteMovil struct {
	mu       sync.Mutex
	carpeta  string
	estatico fs.FS
	token    string
	cola     []escaneo
	ultimo   int
	aviso    chan struct{} // se cierra cuando llega un escaneo nuevo
	srv      *http.Server
	ultimos  map[string]time.Time // límite de envíos por IP

	alm       *almacen                 // para validar usuario y contraseña
	sesiones  map[string]*sesionMovil  // sesión del teléfono -> usuario
	pantallas map[string]*pantallaCaja // usuarioId -> lo que muestra su ventana
	avisoPant chan struct{}            // se cierra cuando cambia alguna pantalla
	fallos    map[string]*fallosLogin  // por usuario y por IP
}

func nuevoPuente(carpeta string, estatico fs.FS, alm *almacen) *puenteMovil {
	p := &puenteMovil{carpeta: carpeta, estatico: estatico, aviso: make(chan struct{}), ultimos: map[string]time.Time{},
		alm: alm, sesiones: map[string]*sesionMovil{}, pantallas: map[string]*pantallaCaja{},
		avisoPant: make(chan struct{}), fallos: map[string]*fallosLogin{}}
	p.cargarSesiones()
	return p
}

func localPermitido(w http.ResponseWriter, r *http.Request) bool {
	if r.Host != direccion || r.Header.Get("X-PuntoVenta") != "1" {
		http.Error(w, "prohibido", http.StatusForbidden)
		return false
	}
	if o := r.Header.Get("Origin"); o != "" && o != "http://"+direccion {
		http.Error(w, "prohibido", http.StatusForbidden)
		return false
	}
	return true
}

func (p *puenteMovil) registrar(mux *http.ServeMux) {
	p.registrarPantallaLocal(mux)
	mux.HandleFunc("/__movil/activar", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		var cuerpo struct {
			Nuevo bool `json:"nuevo"`
		}
		json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&cuerpo)
		urls, token, err := p.activar(cuerpo.Nuevo)
		if err != nil {
			log.Println("No se pudo activar el teléfono:", err)
			http.Error(w, "No se pudo abrir el puerto "+strconv.Itoa(puertoMovil)+": "+err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		p.mu.Lock()
		ultimo := p.ultimo
		p.mu.Unlock()
		// "ultimo": la ventana escucha desde aquí (no recibe escaneos viejos).
		json.NewEncoder(w).Encode(map[string]any{"urls": urls, "token": token, "ultimo": ultimo})
	})
	mux.HandleFunc("/__movil/desactivar", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		p.desactivar()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/__movil/escaneos", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		desde, _ := strconv.Atoi(r.URL.Query().Get("desde"))
		usuario := r.URL.Query().Get("usuario")
		limite := time.NewTimer(25 * time.Second)
		defer limite.Stop()
		for {
			p.mu.Lock()
			var nuevos []escaneo
			for _, e := range p.cola {
				if e.N > desde && e.UsuarioID == usuario {
					nuevos = append(nuevos, e)
				}
			}
			ultimo, aviso := p.ultimo, p.aviso
			tel := p.telefonosDe(usuario)
			p.mu.Unlock()
			if len(nuevos) > 0 {
				p.responder(w, ultimo, nuevos, tel)
				return
			}
			select {
			case <-aviso:
			case <-limite.C:
				p.responder(w, ultimo, []escaneo{}, tel)
				return
			case <-r.Context().Done():
				return
			}
		}
	})
}

func (p *puenteMovil) responder(w http.ResponseWriter, ultimo int, es []escaneo, telefonos []string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if telefonos == nil {
		telefonos = []string{}
	}
	json.NewEncoder(w).Encode(map[string]any{"ultimo": ultimo, "escaneos": es, "telefonos": telefonos})
}

func (p *puenteMovil) activar(nuevo bool) ([]string, string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.token = p.tokenGuardado(nuevo)
	if nuevo {
		p.sesiones = map[string]*sesionMovil{} // con un código nuevo, los teléfonos vuelven a conectarse
		p.cola = nil
		p.guardarSesiones()
	}
	if p.srv == nil {
		cert, err := p.certificado()
		if err != nil {
			return nil, "", err
		}
		ln, err := net.Listen("tcp", ":"+strconv.Itoa(puertoMovil))
		if err != nil {
			return nil, "", err
		}
		mux := http.NewServeMux()
		mux.HandleFunc("/__movil/escaneo", p.recibir)
		p.registrarSesiones(mux)
		estaticos := http.FileServer(http.FS(p.estatico))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			ruta := r.URL.Path
			if ruta == "/" {
				http.Redirect(w, r, "/movil.html", http.StatusFound)
				return
			}
			// Solo la página del teléfono y sus recursos.
			if ruta != "/movil.html" && !strings.HasPrefix(ruta, "/js/") && !strings.HasPrefix(ruta, "/css/") {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			if ruta == "/movil.html" {
				if html, err := fs.ReadFile(p.estatico, "movil.html"); err == nil {
					w.Header().Set("Content-Type", "text/html; charset=utf-8")
					w.Write(conVersion(html, ""))
					return
				}
			}
			estaticos.ServeHTTP(w, r)
		})
		p.srv = &http.Server{
			Handler:           mux,
			TLSConfig:         &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12},
			ReadHeaderTimeout: 10 * time.Second,
		}
		srv := p.srv
		go func() {
			if err := srv.ServeTLS(ln, "", ""); err != nil && err != http.ErrServerClosed {
				log.Println("Servidor del teléfono:", err)
			}
		}()
		log.Println("Teléfono como lector: activado en el puerto", puertoMovil)
	}
	var urls []string
	for _, ip := range ipsLocales() {
		urls = append(urls, "https://"+ip+":"+strconv.Itoa(puertoMovil)+"/movil.html?k="+p.token)
	}
	if urls == nil {
		urls = []string{}
	}
	return urls, p.token, nil
}

func (p *puenteMovil) desactivar() {
	p.mu.Lock()
	srv := p.srv
	p.srv = nil
	p.token = ""
	p.mu.Unlock()
	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		srv.Shutdown(ctx)
		cancel()
		log.Println("Teléfono como lector: desactivado")
	}
}

func (p *puenteMovil) recibir(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var d struct {
		K        string  `json:"k"`
		S        string  `json:"s"`
		Codigo   string  `json:"codigo"`
		Cantidad float64 `json:"cantidad"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&d); err != nil {
		http.Error(w, "datos no válidos", http.StatusBadRequest)
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	ses, ok := p.validar(w, r, d.K, d.S)
	if !ok {
		return
	}
	codigo := strings.TrimSpace(d.Codigo)
	if codigo == "" || len(codigo) > 512 {
		http.Error(w, "código vacío o demasiado largo", http.StatusBadRequest)
		return
	}
	if d.Cantidad <= 0 || d.Cantidad > 10000 {
		d.Cantidad = 1
	}
	p.encolar(escaneo{Tipo: "codigo", Codigo: codigo, Cantidad: d.Cantidad, UsuarioID: ses.usuarioID})
	w.WriteHeader(http.StatusNoContent)
}

// encolar agrega un elemento a la cola y despierta a las ventanas que esperan. Requiere p.mu.
func (p *puenteMovil) encolar(e escaneo) {
	p.ultimo++
	e.N = p.ultimo
	p.cola = append(p.cola, e)
	if len(p.cola) > 500 {
		p.cola = p.cola[len(p.cola)-500:]
	}
	close(p.aviso)
	p.aviso = make(chan struct{})
}

// tokenGuardado devuelve el código de conexión guardado, o crea uno nuevo si no hay
// o si se pide uno nuevo.
func (p *puenteMovil) tokenGuardado(nuevo bool) string {
	archivo := filepath.Join(p.carpeta, "movil-token.txt")
	if !nuevo {
		if b, err := os.ReadFile(archivo); err == nil {
			if t := strings.TrimSpace(string(b)); len(t) == 32 {
				if _, err := hex.DecodeString(t); err == nil {
					return t
				}
			}
		}
	}
	b := make([]byte, 16)
	rand.Read(b)
	t := hex.EncodeToString(b)
	if err := os.WriteFile(archivo, []byte(t), 0o600); err != nil {
		log.Println("No se pudo guardar el código del teléfono:", err)
	}
	return t
}

// certificado carga o crea un certificado autofirmado para la red local.
func (p *puenteMovil) certificado() (tls.Certificate, error) {
	cf := filepath.Join(p.carpeta, "movil-cert.pem")
	kf := filepath.Join(p.carpeta, "movil-clave.pem")
	if c, err := tls.LoadX509KeyPair(cf, kf); err == nil {
		if x, err := x509.ParseCertificate(c.Certificate[0]); err == nil && time.Now().Before(x.NotAfter.Add(-24*time.Hour)) {
			return c, nil
		}
	}
	clave, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serie, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 62))
	plantilla := x509.Certificate{
		SerialNumber: serie,
		Subject:      pkix.Name{CommonName: "Punto de Venta (red local)", Organization: []string{"Punto de Venta"}},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().AddDate(10, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{"localhost"},
	}
	for _, ip := range ipsLocales() {
		plantilla.IPAddresses = append(plantilla.IPAddresses, net.ParseIP(ip))
	}
	der, err := x509.CreateCertificate(rand.Reader, &plantilla, &plantilla, &clave.PublicKey, clave)
	if err != nil {
		return tls.Certificate{}, err
	}
	kder, _ := x509.MarshalECPrivateKey(clave)
	cp := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	kp := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kder})
	os.WriteFile(cf, cp, 0o644)
	os.WriteFile(kf, kp, 0o600)
	return tls.X509KeyPair(cp, kp)
}

// ipsLocales devuelve las IPv4 privadas de las tarjetas de red activas,
// primero la de la red principal (la que tiene la salida por defecto) y al final
// las típicas de adaptadores virtuales (VirtualBox, Hyper-V, WSL).
func ipsLocales() []string {
	var principal string
	if c, err := net.Dial("udp", "8.8.8.8:80"); err == nil { // no envía datos
		if a, ok := c.LocalAddr().(*net.UDPAddr); ok && a.IP.To4() != nil && a.IP.IsPrivate() {
			principal = a.IP.To4().String()
		}
		c.Close()
	}
	var ips, virtuales []string
	if principal != "" {
		ips = append(ips, principal)
	}
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			n, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := n.IP.To4()
			if ip4 == nil || !ip4.IsPrivate() || ip4.String() == principal {
				continue
			}
			nombre := strings.ToLower(i.Name)
			if strings.HasPrefix(ip4.String(), "192.168.56.") || ip4[0] == 172 ||
				strings.Contains(nombre, "virtual") || strings.Contains(nombre, "vethernet") || strings.Contains(nombre, "wsl") {
				virtuales = append(virtuales, ip4.String())
				continue
			}
			ips = append(ips, ip4.String())
		}
	}
	return append(ips, virtuales...)
}
