package main

// Guardado de los datos de la aplicación en archivos del disco.
//
// Contrato con la página (js):
//   GET  /__datos  -> 200 con el JSON completo, o 204 si aún no hay nada guardado.
//   PUT  /__datos  -> guarda el JSON completo (también se acepta POST).
// Todas las peticiones deben llevar la cabecera "X-PuntoVenta: 1" y el Host
// 127.0.0.1:8765; así otras páginas web no pueden leer ni escribir los datos.
//
// Se escribe de forma atómica (archivo temporal + renombrar) y se guarda una
// copia de seguridad por hora en la carpeta "copias" (se conservan las 72 últimas
// por hora y una por día durante 60 días).

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const maxDatos = 100 << 20 // 100 MB

type almacen struct {
	mu      sync.Mutex
	archivo string
	copias  string
}

func nuevoAlmacen(carpeta string) *almacen {
	a := &almacen{
		archivo: filepath.Join(carpeta, "datos.json"),
		copias:  filepath.Join(carpeta, "copias"),
	}
	os.MkdirAll(a.copias, 0o755)
	return a
}

func (a *almacen) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Host != direccion || r.Header.Get("X-PuntoVenta") != "1" {
		http.Error(w, "prohibido", http.StatusForbidden)
		return
	}
	if o := r.Header.Get("Origin"); o != "" && o != "http://"+direccion {
		http.Error(w, "prohibido", http.StatusForbidden)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	switch r.Method {
	case http.MethodGet:
		a.mu.Lock()
		b, err := os.ReadFile(a.archivo)
		a.mu.Unlock()
		if os.IsNotExist(err) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if err != nil {
			log.Println("Error leyendo datos:", err)
			http.Error(w, "error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Write(b)
	case http.MethodPut, http.MethodPost:
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			http.Error(w, "tipo no válido", http.StatusUnsupportedMediaType)
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, maxDatos+1))
		if err != nil || len(b) > maxDatos || !json.Valid(b) {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		if err := a.guardar(b); err != nil {
			log.Println("Error guardando datos:", err)
			http.Error(w, "error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
	}
}

func (a *almacen) guardar(b []byte) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	tmp := a.archivo + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, a.archivo); err != nil {
		return err
	}
	a.copiaHoraria(b)
	return nil
}

// copiaHoraria guarda una copia por hora (si no existe ya) y limpia las antiguas.
func (a *almacen) copiaHoraria(b []byte) {
	nombre := filepath.Join(a.copias, "datos-"+time.Now().Format("2006-01-02_15")+"h.json")
	if _, err := os.Stat(nombre); err == nil {
		return
	}
	if err := os.WriteFile(nombre, b, 0o644); err != nil {
		log.Println("Error en copia de seguridad:", err)
		return
	}
	a.limpiarCopias()
}

func (a *almacen) limpiarCopias() {
	lista, _ := filepath.Glob(filepath.Join(a.copias, "datos-*h.json"))
	sort.Strings(lista) // el nombre ordena por fecha
	diasVistos := map[string]bool{}
	for i := len(lista) - 1; i >= 0; i-- {
		base := filepath.Base(lista[i])
		dia := base[len("datos-") : len("datos-")+10]
		reciente := len(lista)-i <= 72
		fecha, err := time.Parse("2006-01-02", dia)
		if reciente {
			diasVistos[dia] = true
			continue
		}
		if !diasVistos[dia] && err == nil && time.Since(fecha) < 60*24*time.Hour {
			diasVistos[dia] = true // la última copia de cada día
			continue
		}
		os.Remove(lista[i])
	}
}
