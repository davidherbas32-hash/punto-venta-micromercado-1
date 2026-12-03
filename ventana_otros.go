//go:build !windows

package main

import (
	"os"
	"path/filepath"
)

// ventanaAbierta (Linux/macOS, para pruebas): Chrome deja el enlace SingletonLock en el perfil.
func ventanaAbierta(perfil string) bool {
	_, err := os.Lstat(filepath.Join(perfil, "SingletonLock"))
	return err == nil
}
