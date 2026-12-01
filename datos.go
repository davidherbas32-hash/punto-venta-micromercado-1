package main

// Guardado de los datos de la aplicación en una base de datos SQLite.
//
// Contrato con la página (js/persistencia.js):
//   GET  /__datos  -> 200 con el JSON completo, o 204 si aún no hay nada guardado.
//   PUT  /__datos  -> guarda el JSON completo (también se acepta POST) y responde
//                     204 solo DESPUÉS de que los datos están escritos en el disco.
//                     409 si trae una revisión (datos.rev) más vieja que la guardada, o la
//                     misma revisión con otro contenido: así una ventana con datos viejos
//                     nunca pisa lo que guardó otra.
// Todas las peticiones deben llevar la cabecera "X-PuntoVenta: 1" y el Host
// 127.0.0.1:8765; así otras páginas web no pueden leer ni escribir los datos.
//
// Base de datos: %LOCALAPPDATA%\PuntoVentaMicromercado\puntoventa.db
//   - Cada lista del estado (productos, ventas, usuarios, cajas, clientes...)
//     es una tabla con columnas id, orden y datos (JSON del registro).
//     Se puede consultar con json_extract, p. ej.:
//       SELECT json_extract(datos,'$.nombre') FROM productos;
//   - Los demás valores (configuración, secuencias, rev...) van en la tabla meta.
// Resistencia a cortes de luz: modo WAL + synchronous=FULL; cada guardado es una
// transacción, así que tras un corte la base queda en el último guardado completo.
// Al iniciar se verifica la base; si estuviera dañada se aparta y se restaura la
// copia de seguridad más reciente. Copias: cada 15 minutos y al cerrar, en la
// carpeta "copias" (las 96 últimas + una por día durante 60 días).

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

const maxDatos = 1 << 30 // 1 GB (historiales muy grandes importados de MICROMARK)

type almacen struct {
	mu      sync.Mutex
	db      *sql.DB
	ruta    string
	copias  string
	cache   map[string]map[string]string // tabla -> id -> json
	orden   map[string]map[string]int    // tabla -> id -> orden
	ultCopy string
	rev     int64  // datos.rev guardado
	huella  string // sha256 del objeto "datos" guardado con esa revisión
}

var errConflicto = errors.New("revisión más vieja que la guardada")

func abrirAlmacen(carpeta string) (*almacen, error) {
	a := &almacen{
		ruta:   filepath.Join(carpeta, "puntoventa.db"),
		copias: filepath.Join(carpeta, "copias"),
	}
	os.MkdirAll(a.copias, 0o755)
	if err := a.abrir(); err != nil {
		log.Println("Base de datos dañada o ilegible:", err)
		if rerr := a.restaurarCopia(); rerr != nil {
			return nil, fmt.Errorf("%v; además no se pudo restaurar una copia: %v", err, rerr)
		}
		mensaje("La base de datos estaba dañada (posible corte de luz) y se restauró la copia de seguridad más reciente.\n\nRevise las últimas ventas. El archivo dañado se guardó aparte en la carpeta de datos.")
	}
	if err := a.cargarCache(); err != nil {
		return nil, err
	}
	var rv string
	if a.db.QueryRow(`SELECT valor FROM meta WHERE clave='datos.rev'`).Scan(&rv) == nil {
		a.rev, _ = strconv.ParseInt(strings.TrimSpace(rv), 10, 64)
	}
	a.migrarJSON(filepath.Join(carpeta, "datos.json"))
	return a, nil
}

func (a *almacen) abrir() error {
	dsn := "file:" + filepath.ToSlash(a.ruta) +
		"?_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_pragma=busy_timeout(10000)&_pragma=foreign_keys(ON)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(1)
	var r string
	if err := db.QueryRow("PRAGMA quick_check").Scan(&r); err != nil || r != "ok" {
		db.Close()
		if err == nil {
			err = errors.New("verificación: " + r)
		}
		return err
	}
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS meta (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)`); err != nil {
		db.Close()
		return err
	}
	a.db = db
	return nil
}

// restaurarCopia aparta la base dañada y copia encima la copia más reciente.
func (a *almacen) restaurarCopia() error {
	sello := time.Now().Format("2006-01-02_150405")
	for _, suf := range []string{"", "-wal", "-shm"} {
		if _, err := os.Stat(a.ruta + suf); err == nil {
			os.Rename(a.ruta+suf, a.ruta+suf+".danado-"+sello)
		}
	}
	lista, _ := filepath.Glob(filepath.Join(a.copias, "puntoventa-*.db"))
	sort.Strings(lista)
	for i := len(lista) - 1; i >= 0; i-- {
		b, err := os.ReadFile(lista[i])
		if err != nil {
			continue
		}
		if err := os.WriteFile(a.ruta, b, 0o644); err != nil {
			return err
		}
		if err := a.abrir(); err == nil {
			log.Println("Restaurada la copia", lista[i])
			return nil
		}
		os.Remove(a.ruta)
	}
	// Sin copias válidas: empezar con una base nueva (la dañada quedó apartada).
	return a.abrir()
}

var nombreValido = regexp.MustCompile(`^[a-z][a-z0-9_]{0,40}$`)

func nombreTabla(clave string) (string, bool) {
	t := strings.ToLower(clave)
	if !nombreValido.MatchString(t) || t == "meta" || strings.HasPrefix(t, "sqlite") {
		return "", false
	}
	return t, true
}

func (a *almacen) cargarCache() error {
	a.cache = map[string]map[string]string{}
	a.orden = map[string]map[string]int{}
	var cols string
	err := a.db.QueryRow(`SELECT valor FROM meta WHERE clave='__colecciones'`).Scan(&cols)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var lista []string
	json.Unmarshal([]byte(cols), &lista)
	for _, t := range lista {
		a.cache[t] = map[string]string{}
		a.orden[t] = map[string]int{}
		filas, err := a.db.Query(`SELECT id, orden, datos FROM "` + t + `"`)
		if err != nil {
			return err
		}
		for filas.Next() {
			var id, d string
			var o int
			filas.Scan(&id, &o, &d)
			a.cache[t][id] = d
			a.orden[t][id] = o
		}
		filas.Close()
	}
	return nil
}

func (a *almacen) migrarJSON(archivo string) {
	b, err := os.ReadFile(archivo)
	if err != nil || len(a.cache) > 0 {
		return
	}
	if err := a.guardar(b); err != nil {
		log.Println("No se pudo migrar datos.json:", err)
		return
	}
	os.Rename(archivo, archivo+".migrado")
	log.Println("datos.json migrado a SQLite")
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
		b, err := a.leer()
		if err != nil {
			log.Println("Error leyendo datos:", err)
			http.Error(w, "error", http.StatusInternalServerError)
			return
		}
		if b == nil {
			w.WriteHeader(http.StatusNoContent)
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
			if errors.Is(err, errConflicto) {
				http.Error(w, "la base de datos tiene una revisión más nueva", http.StatusConflict)
				return
			}
			log.Println("Error guardando datos:", err)
			http.Error(w, "error", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
	}
}

// guardar descompone el estado y lo escribe en una sola transacción,
// tocando solo los registros que cambiaron.
func (a *almacen) guardar(b []byte) error {
	var raiz map[string]json.RawMessage
	if err := json.Unmarshal(b, &raiz); err != nil {
		return err
	}
	meta := map[string]string{}
	listas := map[string][]json.RawMessage{}
	for k, v := range raiz {
		if k != "datos" {
			meta["raiz."+k] = string(v)
		}
	}
	if d, ok := raiz["datos"]; ok {
		var datos map[string]json.RawMessage
		if json.Unmarshal(d, &datos) != nil {
			meta["raiz.datos"] = string(d)
		} else {
			for k, v := range datos {
				var lista []json.RawMessage
				t, okNombre := nombreTabla(k)
				if okNombre && bytes.HasPrefix(bytes.TrimSpace(v), []byte("[")) && json.Unmarshal(v, &lista) == nil {
					listas[t] = lista
					meta["lista."+t] = k
				} else {
					meta["datos."+k] = string(v)
				}
			}
		}
	}

	rev, huella := revYHuella(raiz)

	a.mu.Lock()
	defer a.mu.Unlock()
	if rev < a.rev || (rev == a.rev && a.huella != "" && huella != a.huella) {
		log.Printf("Rechazado un guardado con revisión %d (guardada: %d)", rev, a.rev)
		return errConflicto
	}
	tx, err := a.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	nuevaCache := map[string]map[string]string{}
	nuevoOrden := map[string]map[string]int{}
	var colecciones []string
	for t, lista := range listas {
		colecciones = append(colecciones, t)
		if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS "` + t + `" (id TEXT PRIMARY KEY, orden INTEGER NOT NULL, datos TEXT NOT NULL)`); err != nil {
			return err
		}
		vieja, viejoOrden := a.cache[t], a.orden[t]
		nc, no := map[string]string{}, map[string]int{}
		for i, reg := range lista {
			id := idDe(reg, i)
			if _, dup := nc[id]; dup {
				id = id + "#" + strconv.Itoa(i)
			}
			s := string(reg)
			nc[id], no[id] = s, i
			if vieja[id] == s && viejoOrden[id] == i {
				if _, existe := vieja[id]; existe {
					continue
				}
			}
			if _, err := tx.Exec(`INSERT INTO "`+t+`"(id,orden,datos) VALUES(?,?,?)
				ON CONFLICT(id) DO UPDATE SET orden=excluded.orden, datos=excluded.datos`, id, i, s); err != nil {
				return err
			}
		}
		for id := range vieja {
			if _, sigue := nc[id]; !sigue {
				if _, err := tx.Exec(`DELETE FROM "`+t+`" WHERE id=?`, id); err != nil {
					return err
				}
			}
		}
		nuevaCache[t], nuevoOrden[t] = nc, no
	}
	// Tablas que ya no vienen en el estado: vaciarlas.
	for t := range a.cache {
		if _, sigue := listas[t]; !sigue {
			tx.Exec(`DELETE FROM "` + t + `"`)
		}
	}
	sort.Strings(colecciones)
	cj, _ := json.Marshal(colecciones)
	meta["__colecciones"] = string(cj)
	meta["__actualizado"] = strconv.Quote(time.Now().Format(time.RFC3339))
	if _, err := tx.Exec(`DELETE FROM meta`); err != nil {
		return err
	}
	for k, v := range meta {
		if _, err := tx.Exec(`INSERT INTO meta(clave,valor) VALUES(?,?)`, k, v); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	a.cache, a.orden = nuevaCache, nuevoOrden
	a.rev, a.huella = rev, huella
	a.copiaHoraria()
	return nil
}

// revYHuella devuelve datos.rev (o rev de la raíz; 0 si no hay) y la huella del objeto datos.
func revYHuella(raiz map[string]json.RawMessage) (int64, string) {
	var rev int64
	d := raiz["datos"]
	var datos struct {
		Rev json.Number `json:"rev"`
	}
	if json.Unmarshal(d, &datos) == nil && datos.Rev != "" {
		rev, _ = datos.Rev.Int64()
	} else if r, ok := raiz["rev"]; ok {
		json.Unmarshal(r, &rev)
	}
	h := sha256.Sum256(d)
	return rev, hex.EncodeToString(h[:])
}

func idDe(reg json.RawMessage, i int) string {
	var o struct {
		ID json.RawMessage `json:"id"`
	}
	if json.Unmarshal(reg, &o) == nil && len(o.ID) > 0 && string(o.ID) != "null" {
		var s string
		if json.Unmarshal(o.ID, &s) == nil {
			return s
		}
		return string(o.ID)
	}
	return "#" + strconv.Itoa(i)
}

// leer reconstruye el JSON del estado; nil si no hay nada guardado.
func (a *almacen) leer() ([]byte, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	filas, err := a.db.Query(`SELECT clave, valor FROM meta`)
	if err != nil {
		return nil, err
	}
	raiz := map[string]json.RawMessage{}
	datos := map[string]json.RawMessage{}
	hay := false
	for filas.Next() {
		var k, v string
		filas.Scan(&k, &v)
		switch {
		case strings.HasPrefix(k, "raiz."):
			raiz[k[5:]] = json.RawMessage(v)
			hay = true
		case strings.HasPrefix(k, "datos."):
			datos[k[6:]] = json.RawMessage(v)
		case strings.HasPrefix(k, "lista."):
			t := k[6:]
			regs := a.cache[t]
			ids := make([]string, 0, len(regs))
			for id := range regs {
				ids = append(ids, id)
			}
			sort.Slice(ids, func(i, j int) bool { return a.orden[t][ids[i]] < a.orden[t][ids[j]] })
			var buf bytes.Buffer
			buf.WriteByte('[')
			for i, id := range ids {
				if i > 0 {
					buf.WriteByte(',')
				}
				buf.WriteString(regs[id])
			}
			buf.WriteByte(']')
			datos[v] = json.RawMessage(buf.Bytes())
		}
	}
	filas.Close()
	if !hay && len(datos) == 0 {
		return nil, nil
	}
	if _, ok := raiz["datos"]; !ok && len(datos) > 0 {
		d, _ := json.Marshal(datos)
		raiz["datos"] = d
	}
	return json.Marshal(raiz)
}

// copiaHoraria hace una copia consistente de la base (VACUUM INTO) cada 15 minutos.
func (a *almacen) copiaHoraria() {
	ahora := time.Now()
	hora := ahora.Format("2006-01-02_15") + "h" + fmt.Sprintf("%02d", ahora.Minute()/15*15)
	if a.ultCopy == hora {
		return
	}
	nombre := filepath.Join(a.copias, "puntoventa-"+hora+".db")
	if _, err := os.Stat(nombre); err == nil {
		a.ultCopy = hora
		return
	}
	if _, err := a.db.Exec(`VACUUM INTO ?`, nombre); err != nil {
		log.Println("Error en copia de seguridad:", err)
		return
	}
	a.ultCopy = hora
	a.limpiarCopias()
}

func (a *almacen) limpiarCopias() {
	lista, _ := filepath.Glob(filepath.Join(a.copias, "puntoventa-*.db"))
	sort.Strings(lista)
	diasVistos := map[string]bool{}
	for i := len(lista) - 1; i >= 0; i-- {
		base := filepath.Base(lista[i])
		dia := base[len("puntoventa-") : len("puntoventa-")+10]
		if len(lista)-i <= 96 { // últimas 24 horas
			diasVistos[dia] = true
			continue
		}
		fecha, err := time.Parse("2006-01-02", dia)
		if !diasVistos[dia] && err == nil && time.Since(fecha) < 60*24*time.Hour {
			diasVistos[dia] = true
			continue
		}
		os.Remove(lista[i])
	}
}

// respaldo hace una copia completa y consistente de la base en copias/respaldo-<motivo>-<fecha>.db.
// Estas copias (pedidas antes de operaciones grandes, como importar) no se borran solas.
func (a *almacen) respaldo(motivo string) (string, error) {
	limpio := strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' {
			return r
		}
		return -1
	}, strings.ToLower(motivo))
	if limpio == "" {
		limpio = "manual"
	}
	if len(limpio) > 40 {
		limpio = limpio[:40]
	}
	nombre := filepath.Join(a.copias, "respaldo-"+limpio+"-"+time.Now().Format("2006-01-02_150405")+".db")
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, err := a.db.Exec(`VACUUM INTO ?`, nombre); err != nil {
		return "", err
	}
	log.Println("Copia de seguridad:", nombre)
	return nombre, nil
}

// ServeRespaldo atiende POST /__respaldo {"motivo": "..."} -> {"archivo": "..."}.
func (a *almacen) ServeRespaldo(w http.ResponseWriter, r *http.Request) {
	if !localPermitido(w, r) {
		return
	}
	var d struct{ Motivo string }
	if !leerJSON(r, &d) {
		http.Error(w, "datos no válidos", http.StatusBadRequest)
		return
	}
	archivo, err := a.respaldo(d.Motivo)
	if err != nil {
		log.Println("Error en copia de seguridad:", err)
		http.Error(w, "no se pudo hacer la copia de seguridad: "+err.Error(), http.StatusInternalServerError)
		return
	}
	escribirJSON(w, map[string]any{"archivo": archivo})
}

func (a *almacen) cerrar() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.db != nil {
		a.ultCopy = ""
		os.Remove(filepath.Join(a.copias, "puntoventa-"+time.Now().Format("2006-01-02_15")+"h"+fmt.Sprintf("%02d", time.Now().Minute()/15*15)+".db"))
		a.copiaHoraria()
		a.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
		a.db.Close()
	}
}
