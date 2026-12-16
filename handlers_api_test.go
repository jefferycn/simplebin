package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestServeBlobMobileconfigHeaders(t *testing.T) {
	dataDir := t.TempDir()
	blobPath := "blobs/aa/bb/item"
	fullPath := filepath.Join(dataDir, filepath.FromSlash(blobPath))
	if err := os.MkdirAll(filepath.Dir(fullPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fullPath, []byte("profile bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := &App{store: &Store{dataDir: dataDir}}

	tests := []struct {
		name            string
		filename        string
		target          string
		wantContentType string
		wantDisposition string
	}{
		{
			name:            "mobileconfig blob",
			filename:        "tvOS-26-Beta.mobileconfig",
			target:          "/blob",
			wantContentType: "application/x-apple-aspen-config",
			wantDisposition: `inline; filename="tvOS-26-Beta.mobileconfig"`,
		},
		{
			name:            "mobileconfig download",
			filename:        "tvOS-26-Beta.mobileconfig",
			target:          "/blob?download=1",
			wantContentType: "application/x-apple-aspen-config",
			wantDisposition: `inline; filename="tvOS-26-Beta.mobileconfig"`,
		},
		{
			name:            "mobileconfig uppercase extension",
			filename:        "PROFILE.MOBILECONFIG",
			target:          "/blob?download=1",
			wantContentType: "application/x-apple-aspen-config",
			wantDisposition: `inline; filename="PROFILE.MOBILECONFIG"`,
		},
		{
			name:            "ordinary file download unchanged",
			filename:        "notes.txt",
			target:          "/blob?download=1",
			wantContentType: "text/plain; charset=utf-8",
			wantDisposition: `attachment; filename="notes.txt"`,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.target, nil)
			rec := httptest.NewRecorder()
			app.serveBlob(rec, req, &Item{Filename: tc.filename, BlobPath: blobPath})

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
			}
			if got := rec.Header().Get("Content-Type"); got != tc.wantContentType {
				t.Errorf("Content-Type = %q, want %q", got, tc.wantContentType)
			}
			if got := rec.Header().Get("Content-Disposition"); got != tc.wantDisposition {
				t.Errorf("Content-Disposition = %q, want %q", got, tc.wantDisposition)
			}
			if got := rec.Body.String(); got != "profile bytes" {
				t.Errorf("body = %q, want original bytes", got)
			}
		})
	}
}
