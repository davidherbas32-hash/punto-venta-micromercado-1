package main

import (
	"os"
	"path/filepath"
	"strings"
)

// ventanaAbierta dice si Edge/Chrome sigue usando el perfil del Punto de Venta.
//  1. Mientras el navegador está abierto mantiene bloqueado el archivo "lockfile" del
//     perfil: si existe y no se puede borrar, la ventana sigue abierta.
//  2. Comprobación de respaldo: se pregunta a Windows si hay un msedge.exe o chrome.exe
//     abierto con este perfil (aunque la ventana esté dormida o minimizada).
func ventanaAbierta(perfil string) bool {
	lock := filepath.Join(perfil, "lockfile")
	if _, err := os.Stat(lock); err == nil && os.Remove(lock) != nil {
		return true
	}
	filtro := strings.ToLower(filepath.Base(filepath.Dir(perfil))) // "puntoventamicromercado"
	script := `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" | ` +
		`Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains('` + filtro + `') } | ` +
		`Measure-Object | ForEach-Object { $_.Count }`
	out, err := sinVentana("powershell", "-NoProfile", "-NonInteractive", "-Command", script).Output()
	if err != nil {
		return false
	}
	n := strings.TrimSpace(string(out))
	return n != "" && n != "0"
}
