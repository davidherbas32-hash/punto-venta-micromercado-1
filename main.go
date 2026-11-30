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
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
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

// conVersion agrega una etiqueta pequeña con la versión en la esquina de la página,
// para saber de un vistazo qué versión está corriendo (en la computadora y en el teléfono).
func conVersion(html []byte, extra string) []byte {
	etiqueta := `<div id="pv-version" style="position:fixed;right:6px;bottom:3px;font:11px Arial,sans-serif;color:#777;opacity:.85;z-index:99999;pointer-events:none">Versión ` + version + `</div>`
	return bytes.Replace(html, []byte("</body>"), []byte(extra+etiqueta+"</body>"), 1)
}

const scriptLatido = `<script>(function(){function l(){fetch('/__latido',{cache:'no-store'}).catch(function(){})}l();setInterval(l,3000)})();</script>`

func main() {
	carpeta := filepath.Join(os.Getenv("LOCALAPPDATA"), "PuntoVentaMicromercado")
	os.MkdirAll(carpeta, 0o755)
	if f, err := os.OpenFile(filepath.Join(carpeta, "registro.txt"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644); err == nil {
		log.SetOutput(f)
	}
	log.Println("Iniciando punto de venta")

	ln, err := net.Listen("tcp", direccion)
	if err != nil {
		// Probablemente ya está abierto: comprobar y abrir otra ventana.
		if r, e := http.Get(url + "__latido"); e == nil && r.StatusCode == 204 {
			log.Println("Ya estaba en ejecución; abriendo otra ventana")
			abrirVentana(carpeta)
			return
		}
		mensaje("No se pudo iniciar el Punto de Venta: el puerto 8765 está ocupado por otro programa.\n\n" + err.Error())
		return
	}

	sub, _ := fs.Sub(archivos, ".")
	estaticos := http.FileServer(http.FS(sub))
	indice, _ := archivos.ReadFile("index.html")
	indice = conVersion(indice, scriptLatido)

	alm, err := abrirAlmacen(carpeta)
	if err != nil {
		mensaje("No se pudo abrir la base de datos del Punto de Venta:\n\n" + err.Error())
		return
	}
	defer alm.cerrar()

	mux := http.NewServeMux()
	mux.Handle("/__datos", alm)
	puente := nuevoPuente(carpeta, sub, alm)
	puente.registrar(mux)
	defer puente.desactivar()
	mux.HandleFunc("/__latido", func(w http.ResponseWriter, r *http.Request) {
		ultimoLatido.Store(time.Now().Unix())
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
	inicio := time.Now()
	for {
		time.Sleep(5 * time.Second)
		u := ultimoLatido.Load()
		if u == 0 {
			if time.Since(inicio) > 2*time.Minute {
				log.Println("No llegó ninguna conexión; cerrando")
				return
			}
			continue
		}
		if time.Now().Unix()-u > 20 {
			log.Println("Ventanas cerradas; terminando")
			return
		}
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
