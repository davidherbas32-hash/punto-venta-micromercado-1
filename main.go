// Lanzador de escritorio para Windows del Punto de Venta.
// Sirve la aplicación (incrustada en el .exe) en http://127.0.0.1:8765
// y la abre en una ventana propia de Microsoft Edge o Google Chrome.
// El puerto es fijo para que los datos (localStorage) se conserven entre usos.
package main

import (
	"embed"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

//go:embed index.html css js
var archivos embed.FS

const direccion = "127.0.0.1:8765"
const url = "http://" + direccion + "/"

func main() {
	ln, err := net.Listen("tcp", direccion)
	if err != nil {
		// Ya hay una instancia en ejecución: solo abrir otra ventana.
		abrirVentana(false)
		return
	}
	sub, _ := fs.Sub(archivos, ".")
	go http.Serve(ln, http.FileServer(http.FS(sub)))
	time.Sleep(200 * time.Millisecond)

	if !abrirVentana(true) {
		// Navegador predeterminado: el servidor sigue activo en segundo plano.
		select {}
	}
}

// abrirVentana abre la app en modo ventana. Si esperar es true y se usó
// Edge/Chrome, espera a que el usuario cierre la ventana y devuelve true.
func abrirVentana(esperar bool) bool {
	perfil := filepath.Join(os.Getenv("LOCALAPPDATA"), "PuntoVentaMicromercado", "perfil")
	for _, nav := range navegadores() {
		if _, err := os.Stat(nav); err != nil {
			continue
		}
		cmd := exec.Command(nav, "--app="+url, "--user-data-dir="+perfil,
			"--no-first-run", "--no-default-browser-check", "--window-size=1280,800")
		if err := cmd.Start(); err != nil {
			continue
		}
		if esperar {
			cmd.Wait()
		}
		return true
	}
	exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	return false
}

func navegadores() []string {
	var lista []string
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		if base == "" {
			continue
		}
		lista = append(lista,
			filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe"))
	}
	return lista
}
