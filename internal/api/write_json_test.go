package api

import (
	"bytes"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"syscall"
	"testing"
)

// Rédacteur qui échoue comme une connexion fermée par le navigateur, ou
// comme une autre erreur d'écriture.
type failingWriter struct {
	header http.Header
	err    error
}

func (f *failingWriter) Header() http.Header       { return f.header }
func (f *failingWriter) WriteHeader(int)           {}
func (f *failingWriter) Write([]byte) (int, error) { return 0, f.err }

func captureLog(t *testing.T, fn func()) string {
	t.Helper()
	var buf bytes.Buffer
	prev := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(prev)
	fn()
	return buf.String()
}

func TestWriteJSON_ClientGoneIsNotLogged(t *testing.T) {
	gone := &net.OpError{Op: "write", Net: "tcp", Err: os.NewSyscallError("wsasend", syscall.ECONNABORTED)}
	out := captureLog(t, func() {
		writeJSON(&failingWriter{header: http.Header{}, err: gone}, http.StatusOK, map[string]string{"ok": "1"})
	})
	if out != "" {
		t.Fatalf("connexion fermée par le client journalisée : %q", out)
	}
}

func TestWriteJSON_OtherWriteErrorIsLogged(t *testing.T) {
	out := captureLog(t, func() {
		writeJSON(&failingWriter{header: http.Header{}, err: errors.New("disque plein")}, http.StatusOK, map[string]string{"ok": "1"})
	})
	if !strings.Contains(out, "encoding response: disque plein") {
		t.Fatalf("erreur d'écriture non journalisée : %q", out)
	}
}
