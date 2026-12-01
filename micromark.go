package main

// Importación desde MICROMARK PRO (programa anterior, Python + SQLite).
//
// La base original (micromarkt.db) NUNCA se modifica: se copia (con sus
// archivos -wal/-shm) a la carpeta "importacion" y se lee la copia en modo
// solo lectura. La conversión al formato del Punto de Venta la hace la página
// (js), que recibe las tablas tal cual.
//
// Rutas locales (127.0.0.1:8765, cabecera X-PuntoVenta: 1):
//   GET  /__micromark/buscar -> {"bases":[{ruta, modificado, tamano, conteos:{tabla:n}}]}
//        Reconoce cualquier archivo .db que tenga las tablas de MICROMARK (no solo micromarkt.db).
//        Busca en %APPDATA% y %LOCALAPPDATA% (MicromarkProV2, DistribuidoraSanMiguelArcangel
//        y cualquier carpeta que tenga micromarkt.db), en las rutas guardadas en
//        micromark_database_path.txt, junto a este programa, Escritorio, Documentos y Descargas.
//   POST /__micromark/leer  {"ruta": "..."} -> {"copia": "...", "tablas": {"productos":[{...}], ...}}
//   POST /__micromark/subir (cuerpo = el archivo .db, Content-Type application/octet-stream)
//        -> igual que leer (para cuando la base está en otra parte o en un pendrive)
//   POST /__micromark/clave {"hash": "...", "clave": "..."} -> {"ok": true|false}
//        Verifica una contraseña de MICROMARK (bcrypt, o sha256 antiguo) para que los
//        usuarios importados entren con su misma contraseña.

import (
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const nombreBaseMicromark = "micromarkt.db"

var tablasMicromark = []string{
	"usuarios", "categorias", "productos", "ventas", "detalle_ventas", "clientes", "empleados",
	"asistencia", "ingresos", "auditorias_inventario", "detalle_auditoria_inventario", "ingresos_auditoria",
}

type baseMicromark struct {
	Ruta       string         `json:"ruta"`
	Modificado time.Time      `json:"modificado"`
	Tamano     int64          `json:"tamano"`
	Conteos    map[string]int `json:"conteos"`
}

// carpetasMicromark devuelve las carpetas donde puede estar la base de MICROMARK.
func carpetasMicromark() []string {
	var dirs []string
	agregar := func(d string) {
		if d != "" {
			dirs = append(dirs, d)
		}
	}
	raices := []string{os.Getenv("APPDATA"), os.Getenv("LOCALAPPDATA")}
	for _, r := range raices {
		if r == "" {
			continue
		}
		for _, n := range []string{"MicromarkProV2", "DistribuidoraSanMiguelArcangel", "MICROMARK PRO", "MicromarkPro"} {
			agregar(filepath.Join(r, n))
		}
		// Cualquier carpeta de primer nivel que tenga micromarkt.db o micromark_database_path.txt
		if lista, err := os.ReadDir(r); err == nil {
			for _, e := range lista {
				if e.IsDir() {
					agregar(filepath.Join(r, e.Name()))
				}
			}
		}
	}
	if exe, err := os.Executable(); err == nil {
		agregar(filepath.Dir(exe))
	}
	if home, err := os.UserHomeDir(); err == nil {
		for _, n := range []string{"Desktop", "Escritorio", "Documents", "Documentos", "Downloads", "Descargas", "OneDrive\\Desktop", "OneDrive\\Escritorio", "OneDrive\\Documents", "OneDrive\\Documentos"} {
			agregar(filepath.Join(home, n))
		}
	}
	// Rutas recordadas por MICROMARK
	for _, d := range append([]string{}, dirs...) {
		if b, err := os.ReadFile(filepath.Join(d, "micromark_database_path.txt")); err == nil {
			ruta := strings.TrimSpace(string(b))
			if strings.EqualFold(filepath.Ext(ruta), ".db") {
				ruta = filepath.Dir(ruta)
			}
			agregar(ruta)
		}
	}
	return dirs
}

// contarMicromark abre una base en solo lectura y cuenta sus registros; error si no es de MICROMARK.
func contarMicromark(ruta string) (map[string]int, error) {
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(ruta)+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	conteos := map[string]int{}
	for _, t := range tablasMicromark {
		var n int
		if err := db.QueryRow(`SELECT COUNT(*) FROM "` + t + `"`).Scan(&n); err == nil {
			conteos[t] = n
		}
	}
	for _, t := range []string{"usuarios", "productos", "ventas", "detalle_ventas"} {
		if _, ok := conteos[t]; !ok {
			return nil, errors.New("no es una base de MICROMARK (falta la tabla " + t + ")")
		}
	}
	return conteos, nil
}

func buscarMicromark(propia string) []baseMicromark {
	vistos := map[string]bool{}
	propia = strings.ToLower(filepath.Clean(propia))
	var res []baseMicromark
	for _, d := range carpetasMicromark() {
		// micromarkt.db y cualquier otro .db de la carpeta que tenga las tablas de MICROMARK
		rutas, _ := filepath.Glob(filepath.Join(d, "*.db"))
		if len(rutas) > 30 {
			rutas = rutas[:30]
		}
		for _, ruta := range rutas {
			clave := strings.ToLower(filepath.Clean(ruta))
			// Nunca la base de este mismo programa (ni sus copias de seguridad)
			if propia != "" && strings.HasPrefix(clave, propia) {
				continue
			}
			if vistos[clave] {
				continue
			}
			vistos[clave] = true
			info, err := os.Stat(ruta)
			if err != nil || info.IsDir() || info.Size() < 1024 {
				continue
			}
			conteos, err := contarMicromark(ruta)
			if err != nil {
				continue // no es una base de MICROMARK
			}
			res = append(res, baseMicromark{Ruta: ruta, Modificado: info.ModTime(), Tamano: info.Size(), Conteos: conteos})
		}
	}
	// Primero la que tiene más ventas (la que se usa de verdad)
	sort.Slice(res, func(i, j int) bool {
		if res[i].Conteos["ventas"] != res[j].Conteos["ventas"] {
			return res[i].Conteos["ventas"] > res[j].Conteos["ventas"]
		}
		return res[i].Modificado.After(res[j].Modificado)
	})
	return res
}

func copiarArchivo(origen, destino string) error {
	in, err := os.Open(origen)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(destino)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// copiarMicromark copia la base (y su -wal/-shm, para incluir lo último guardado) a carpeta/importacion.
func copiarMicromark(carpeta, ruta string) (string, error) {
	dir := filepath.Join(carpeta, "importacion")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	destino := filepath.Join(dir, "micromarkt-"+time.Now().Format("2006-01-02_150405.000000000")+".db")
	if err := copiarArchivo(ruta, destino); err != nil {
		return "", err
	}
	for _, suf := range []string{"-wal", "-shm"} {
		if _, err := os.Stat(ruta + suf); err == nil {
			if err := copiarArchivo(ruta+suf, destino+suf); err != nil {
				return "", err
			}
		}
	}
	return destino, nil
}

// leerTablasMicromark devuelve todas las filas de las tablas conocidas como objetos JSON.
func leerTablasMicromark(ruta string) (map[string][]map[string]any, error) {
	// La copia se abre en lectura/escritura solo para que SQLite pueda integrar su -wal;
	// el original nunca se abre así.
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(ruta)+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	var r string
	if err := db.QueryRow("PRAGMA quick_check").Scan(&r); err != nil || r != "ok" {
		return nil, fmt.Errorf("la base de MICROMARK está dañada (%v %s)", err, r)
	}
	res := map[string][]map[string]any{}
	for _, t := range tablasMicromark {
		filas, err := db.Query(`SELECT * FROM "` + t + `"`)
		if err != nil {
			continue // tabla que no existe en esa versión
		}
		cols, _ := filas.Columns()
		lista := []map[string]any{}
		for filas.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := filas.Scan(ptrs...); err != nil {
				filas.Close()
				return nil, err
			}
			fila := map[string]any{}
			for i, c := range cols {
				if b, ok := vals[i].([]byte); ok {
					fila[c] = string(b)
				} else {
					fila[c] = vals[i]
				}
			}
			lista = append(lista, fila)
		}
		filas.Close()
		res[t] = lista
	}
	if _, ok := res["productos"]; !ok {
		return nil, errors.New("no es una base de MICROMARK")
	}
	return res, nil
}

func verificarClaveMicromark(hash, clave string) bool {
	hash = strings.TrimSpace(hash)
	if strings.HasPrefix(hash, "$2") {
		return bcrypt.CompareHashAndPassword([]byte(hash), []byte(clave)) == nil
	}
	// Formato antiguo: sha256 en hexadecimal
	h := sha256.Sum256([]byte(clave))
	return len(hash) == 64 && subtle.ConstantTimeCompare([]byte(strings.ToLower(hash)), []byte(hex.EncodeToString(h[:]))) == 1
}

func registrarMicromark(mux *http.ServeMux, carpeta string) {
	responderLectura := func(w http.ResponseWriter, copia string) {
		tablas, err := leerTablasMicromark(copia)
		if err != nil {
			log.Println("MICROMARK: no se pudo leer", copia, err)
			jsonError(w, http.StatusUnprocessableEntity, map[string]any{"error": err.Error()})
			return
		}
		log.Println("MICROMARK: leída la copia", copia)
		escribirJSON(w, map[string]any{"copia": copia, "tablas": tablas})
	}
	mux.HandleFunc("/__micromark/buscar", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		bases := buscarMicromark(carpeta)
		if bases == nil {
			bases = []baseMicromark{}
		}
		escribirJSON(w, map[string]any{"bases": bases})
	})
	mux.HandleFunc("/__micromark/leer", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		var d struct{ Ruta string }
		if !leerJSON(r, &d) || !strings.EqualFold(filepath.Ext(d.Ruta), ".db") {
			http.Error(w, "ruta no válida", http.StatusBadRequest)
			return
		}
		if _, err := contarMicromark(d.Ruta); err != nil {
			jsonError(w, http.StatusUnprocessableEntity, map[string]any{"error": err.Error()})
			return
		}
		copia, err := copiarMicromark(carpeta, d.Ruta)
		if err != nil {
			jsonError(w, http.StatusInternalServerError, map[string]any{"error": "no se pudo copiar la base: " + err.Error()})
			return
		}
		responderLectura(w, copia)
	})
	mux.HandleFunc("/__micromark/subir", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		dir := filepath.Join(carpeta, "importacion")
		os.MkdirAll(dir, 0o755)
		copia := filepath.Join(dir, "micromarkt-subida-"+time.Now().Format("2006-01-02_150405.000000000")+".db")
		f, err := os.Create(copia)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		_, err = io.Copy(f, io.LimitReader(r.Body, 2<<30))
		f.Close()
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if _, err := contarMicromark(copia); err != nil {
			os.Remove(copia)
			jsonError(w, http.StatusUnprocessableEntity, map[string]any{"error": err.Error()})
			return
		}
		responderLectura(w, copia)
	})
	mux.HandleFunc("/__micromark/clave", func(w http.ResponseWriter, r *http.Request) {
		if !localPermitido(w, r) {
			return
		}
		var d struct{ Hash, Clave string }
		if !leerJSON(r, &d) {
			http.Error(w, "datos no válidos", http.StatusBadRequest)
			return
		}
		escribirJSON(w, map[string]any{"ok": verificarClaveMicromark(d.Hash, d.Clave)})
	})
}
