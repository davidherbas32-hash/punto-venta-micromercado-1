//go:build !windows

package main

import (
	"log"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

// cerrarOtraInstancia (Linux/macOS, para pruebas): cierra el proceso que escucha en 8765.
func cerrarOtraInstancia() {
	out, _ := exec.Command("lsof", "-t", "-i", "tcp:8765", "-sTCP:LISTEN").Output()
	for _, s := range strings.Fields(string(out)) {
		if pid, err := strconv.Atoi(s); err == nil && pid != os.Getpid() {
			log.Println("Cerrando versión anterior, PID", pid)
			syscall.Kill(pid, syscall.SIGKILL)
		}
	}
}
