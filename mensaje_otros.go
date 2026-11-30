//go:build !windows

package main

import "log"

func mensaje(texto string) { log.Println(texto) }
