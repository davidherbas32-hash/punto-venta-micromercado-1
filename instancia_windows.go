package main

import (
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// esNuestro: el proceso es un Punto de Venta (con cualquiera de los nombres del .exe).
func esNuestro(info string) bool {
	nombres := []string{"puntoventa", "punto de venta", "distribuidora san miguel"}
	if exe, err := os.Executable(); err == nil {
		nombres = append(nombres, strings.ToLower(filepath.Base(exe)))
	}
	for _, n := range nombres {
		if strings.Contains(info, n) {
			return true
		}
	}
	return false
}

// sinVentana ejecuta un comando de Windows sin mostrar una ventana negra.
func sinVentana(nombre string, args ...string) *exec.Cmd {
	c := exec.Command(nombre, args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return c
}

// cerrarOtraInstancia cierra el Punto de Venta viejo que ocupa el puerto 8765
// (solo si el proceso es un PuntoVenta*.exe). Los datos están a salvo: cada
// guardado ya está escrito en la base SQLite.
func cerrarOtraInstancia() {
	out, err := sinVentana("netstat", "-ano", "-p", "tcp").Output()
	if err != nil {
		log.Println("netstat:", err)
		return
	}
	for _, linea := range strings.Split(string(out), "\n") {
		f := strings.Fields(linea)
		// TCP  127.0.0.1:8765  0.0.0.0:0  LISTENING|ESCUCHANDO  1234
		if len(f) < 5 || f[1] != direccion || f[2] != "0.0.0.0:0" {
			continue
		}
		pid, err := strconv.Atoi(f[len(f)-1])
		if err != nil || pid <= 0 {
			continue
		}
		info, _ := sinVentana("tasklist", "/FI", "PID eq "+strconv.Itoa(pid), "/FO", "CSV", "/NH").Output()
		if !esNuestro(strings.ToLower(string(info))) {
			log.Println("El puerto lo ocupa otro programa, no se cierra:", strings.TrimSpace(string(info)))
			continue
		}
		log.Println("Cerrando versión anterior, PID", pid)
		sinVentana("taskkill", "/PID", strconv.Itoa(pid), "/F").Run()
	}
}
