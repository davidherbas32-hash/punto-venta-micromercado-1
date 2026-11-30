package main

import (
	"log"
	"syscall"
	"unsafe"
)

// mensaje muestra un cuadro de diálogo de Windows.
func mensaje(texto string) {
	log.Println(texto)
	box := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	t, _ := syscall.UTF16PtrFromString(texto)
	c, _ := syscall.UTF16PtrFromString("Punto de Venta")
	box.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10)
}
