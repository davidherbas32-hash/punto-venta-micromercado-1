package main

// Recuperar la contraseña del administrador.
//
// Solo quien tiene acceso a ESTA computadora puede hacerlo: el código de un solo uso se
// escribe en un archivo dentro de la carpeta de datos del programa (no se muestra en la
// pantalla ni se puede pedir desde el celular o la red).
//
// Rutas locales (127.0.0.1:8765, cabecera X-PuntoVenta: 1):
//   POST /__recuperar/iniciar   -> {"archivo": "..."}  crea un código de 8 dígitos (vence en 15 min)
//                                  y abre la carpeta con el archivo seleccionado (Windows).
//   POST /__recuperar/verificar {"codigo":"..."} -> {"ok":true,"permiso":"..."} o
//                                  401 {"error":"codigo","restantes":n} / 410 {"error":"vencido"}
//        5 intentos como máximo por código; el código se borra al usarlo.

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type recuperacion struct {
	mu       sync.Mutex
	carpeta  string
	codigo   string
	vence    time.Time
	intentos int
}

func (rc *recuperacion) archivo() string {
	return filepath.Join(rc.carpeta, "RECUPERAR-CONTRASENA.txt")
}

func registrarRecuperacion(mux *http.ServeMux, carpeta string) {
	rc := &recuperacion{carpeta: carpeta}
	mux.HandleFunc("/__recuperar/iniciar", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		n, _ := rand.Int(rand.Reader, big.NewInt(100000000))
		codigo := fmt.Sprintf("%08d", n.Int64())
		rc.mu.Lock()
		rc.codigo, rc.vence, rc.intentos = codigo, time.Now().Add(15*time.Minute), 0
		rc.mu.Unlock()
		texto := "RECUPERAR LA CONTRASEÑA DEL ADMINISTRADOR - Punto de Venta\r\n\r\n" +
			"Código: " + codigo[:4] + " " + codigo[4:] + "\r\n\r\n" +
			"Escríbalo en la pantalla de entrada del programa (vence a las " + rc.vence.Format("15:04") + ").\r\n" +
			"Si usted no pidió recuperar la contraseña, borre este archivo.\r\n"
		if err := os.WriteFile(rc.archivo(), []byte(texto), 0o600); err != nil {
			http.Error(w, "no se pudo crear el archivo: "+err.Error(), http.StatusInternalServerError)
			return
		}
		log.Println("Recuperación de contraseña: código creado en", rc.archivo())
		if runtime.GOOS == "windows" {
			exec.Command("explorer", "/select,"+rc.archivo()).Start()
		}
		escribirJSON(w, map[string]any{"archivo": rc.archivo()})
	})
	mux.HandleFunc("/__recuperar/verificar", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		var d struct{ Codigo string }
		if !leerJSON(r, &d) {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		codigo := strings.Map(func(c rune) rune {
			if c >= '0' && c <= '9' {
				return c
			}
			return -1
		}, d.Codigo)
		rc.mu.Lock()
		defer rc.mu.Unlock()
		if rc.codigo == "" || time.Now().After(rc.vence) {
			rc.codigo = ""
			os.Remove(rc.archivo())
			jsonError(w, http.StatusGone, map[string]any{"error": "vencido"})
			return
		}
		if subtle.ConstantTimeCompare([]byte(codigo), []byte(rc.codigo)) != 1 {
			rc.intentos++
			restantes := 5 - rc.intentos
			if restantes <= 0 {
				rc.codigo = ""
				os.Remove(rc.archivo())
				jsonError(w, http.StatusGone, map[string]any{"error": "vencido"})
				return
			}
			jsonError(w, http.StatusUnauthorized, map[string]any{"error": "codigo", "restantes": restantes})
			return
		}
		rc.codigo = ""
		os.Remove(rc.archivo())
		b := make([]byte, 16)
		rand.Read(b)
		log.Println("Recuperación de contraseña: código correcto")
		escribirJSON(w, map[string]any{"ok": true, "permiso": hex.EncodeToString(b)})
	})
}
