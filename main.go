// Lanzador de escritorio para Windows del Punto de Venta.
// Sirve la aplicación (incrustada en el .exe) en http://127.0.0.1:8765
// y la abre en una ventana propia de Microsoft Edge o Google Chrome
// (o en el navegador predeterminado). El puerto es fijo para que los datos
// (localStorage) se conserven entre usos.
//
// Los datos se guardan en la base SQLite
// %LOCALAPPDATA%\PuntoVentaMicromercado\puntoventa.db con copias de seguridad
// por hora (ver datos.go).
//
// La página envía un "latido" cada pocos segundos; cuando todas las ventanas
// se cierran y dejan de llegar latidos, el programa termina solo.
package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed index.html movil.html css js
var archivos embed.FS

const direccion = "127.0.0.1:8765"
const url = "http://" + direccion + "/"

var ultimoLatido atomic.Int64

// version se fija al compilar: -ldflags "-X main.version=2026.11.30-2100"
var version = "desarrollo"

// nombreInicial: nombre del negocio con el que sale de fábrica un paquete para una tienda
// concreta (solo se usa en una instalación nueva). Se fija al compilar:
//
//	-ldflags "-X 'main.nombreInicial=Distribuidora San Ignacio'"
var nombreInicial = ""

// conVersion agrega una etiqueta pequeña con la versión en la esquina de la página,
// para saber de un vistazo qué versión está corriendo (en la computadora y en el teléfono).
func conVersion(html []byte, extra string) []byte {
	etiqueta := `<div id="pv-version" style="position:fixed;right:6px;bottom:3px;font:11px Arial,sans-serif;color:#777;opacity:.85;z-index:99999;pointer-events:none">Versión ` + version + `</div>`
	return bytes.Replace(html, []byte("</body>"), []byte(extra+etiqueta+"</body>"), 1)
}

// scriptLatido avisa que la ventana sigue abierta y, si el programa se actualizó
// mientras la ventana estaba abierta, la recarga para usar la versión nueva.
func scriptLatido() string {
	return `<script>(function(){var v=` + strconv.Quote(version) + `;function l(){fetch('/__latido',{cache:'no-store'}).then(function(r){var n=r.headers.get('X-Version');if(n&&n!==v)location.reload();}).catch(function(){})}l();setInterval(l,3000)})();</script>`
}

func main() {
	carpeta := filepath.Join(os.Getenv("LOCALAPPDATA"), "PuntoVentaMicromercado")
	os.MkdirAll(carpeta, 0o755)
	if f, err := os.OpenFile(filepath.Join(carpeta, "registro.txt"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644); err == nil {
		log.SetOutput(f)
	}
	log.Println("Iniciando punto de venta")

	log.Println("Versión", version)
	ln, err := net.Listen("tcp", direccion)
	if err != nil {
		// Ya hay un Punto de Venta abierto. Si es esta misma versión, solo se abre otra
		// ventana. Si es OTRA versión (p. ej. se reemplazó el .exe con el programa viejo
		// todavía abierto), se cierra la vieja y se usa esta; si no, la ventana seguiría
		// mostrando la versión anterior.
		if r, e := http.Get(url + "__version"); e == nil {
			b, _ := io.ReadAll(io.LimitReader(r.Body, 100))
			r.Body.Close()
			if r.StatusCode == 200 && strings.TrimSpace(string(b)) == version {
				log.Println("Ya estaba en ejecución; abriendo otra ventana")
				abrirVentana(carpeta)
				return
			}
		}
		log.Println("Hay otra versión abierta; se cierra para usar esta")
		cerrarOtraInstancia()
		for i := 0; i < 50 && err != nil; i++ {
			time.Sleep(200 * time.Millisecond)
			ln, err = net.Listen("tcp", direccion)
		}
		if err != nil {
			mensaje("No se pudo iniciar el Punto de Venta: el puerto 8765 está ocupado por otro programa.\n\nCierre el Punto de Venta anterior (o reinicie la computadora) y vuelva a abrirlo.\n\n" + err.Error())
			return
		}
	}

	sub, _ := fs.Sub(archivos, ".")
	estaticos := http.FileServer(http.FS(sub))
	indice, _ := archivos.ReadFile("index.html")
	indice = conVersion(indice, scriptLatido())
	if nombreInicial != "" {
		ini, _ := json.Marshal(nombreInicial)
		indice = bytes.Replace(indice, []byte("</head>"), []byte("<script>window.PV_NOMBRE_INICIAL="+string(ini)+";</script></head>"), 1)
	}

	alm, err := abrirAlmacen(carpeta)
	if err != nil {
		mensaje("No se pudo abrir la base de datos del Punto de Venta:\n\n" + err.Error())
		return
	}
	defer alm.cerrar()

	mux := http.NewServeMux()
	mux.Handle("/__datos", alm)
	mux.HandleFunc("/__respaldo", alm.ServeRespaldo)
	puente := nuevoPuente(carpeta, sub, alm)
	puente.registrar(mux)
	registrarMicromark(mux, carpeta)
	registrarRecuperacion(mux, carpeta)
	defer puente.desactivar()
	mux.HandleFunc("/__version", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, version)
	})
	mux.HandleFunc("/__latido", func(w http.ResponseWriter, r *http.Request) {
		ultimoLatido.Store(time.Now().Unix())
		w.Header().Set("X-Version", version)
		w.WriteHeader(204)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.Write(indice)
			return
		}
		// Sin caché: al cambiar el .exe, la ventana usa siempre los archivos nuevos.
		w.Header().Set("Cache-Control", "no-store")
		estaticos.ServeHTTP(w, r)
	})
	go func() {
		if err := http.Serve(ln, mux); err != nil {
			log.Println("Error del servidor:", err)
		}
	}()

	if !abrirVentana(carpeta) {
		mensaje("No se pudo abrir el navegador.\nAbra manualmente esta dirección en su navegador:\n\n" + url)
	}

	// Esperar: 2 minutos de gracia para el primer latido, luego salir
	// cuando pasen 20 segundos sin latidos (todas las ventanas cerradas).
	//
	// IMPORTANTE: la falta de latidos NO basta para cerrar. Tras una suspensión de la
	// computadora, con la pantalla apagada o con la ventana minimizada que Edge "duerme"
	// para ahorrar energía, los latidos se detienen aunque la ventana siga abierta. Si el
	// programa se cerrara, las ventas siguientes no se guardarían. Por eso solo se cierra
	// si, además, la ventana del Punto de Venta (perfil propio de Edge/Chrome) ya no existe.
	perfil := filepath.Join(carpeta, "perfil")
	inicio := time.Now()
	avisado := false
	seguidos := 0 // comprobaciones seguidas sin latido (cada 5 s, con la computadora despierta)
	for {
		time.Sleep(5 * time.Second)
		u := ultimoLatido.Load()
		sinLatido := (u == 0 && time.Since(inicio) > 2*time.Minute) || (u != 0 && time.Now().Unix()-u > 20)
		if !sinLatido {
			avisado = false
			seguidos = 0
			continue
		}
		// Tras despertar de una suspensión el reloj "salta": se exigen 30 s seguidos sin
		// latido con la computadora despierta, así la ventana alcanza a avisar que sigue abierta.
		seguidos++
		if seguidos < 6 {
			continue
		}
		if ventanaAbierta(perfil) {
			if !avisado {
				log.Println("Sin latidos, pero la ventana sigue abierta (suspensión o ventana dormida): se sigue funcionando")
				avisado = true
			}
			continue
		}
		log.Println("Ventanas cerradas; terminando")
		return
	}
}

func abrirVentana(carpeta string) bool {
	perfil := filepath.Join(carpeta, "perfil")
	for _, nav := range navegadores() {
		if _, err := os.Stat(nav); err != nil {
			continue
		}
		cmd := exec.Command(nav, "--app="+url, "--user-data-dir="+perfil,
			"--no-first-run", "--no-default-browser-check", "--window-size=1280,800")
		if err := cmd.Start(); err != nil {
			log.Println("Falló", nav, err)
			continue
		}
		log.Println("Abierto con", nav)
		go cmd.Wait()
		return true
	}
	if err := exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start(); err != nil {
		log.Println("Falló navegador predeterminado:", err)
		return false
	}
	log.Println("Abierto con el navegador predeterminado")
	return true
}

func navegadores() []string {
	var lista []string
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("ProgramW6432"), os.Getenv("LOCALAPPDATA")} {
		if base == "" {
			continue
		}
		lista = append(lista,
			filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe"))
	}
	return lista
}
