package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"
)

// 大文件分片上传：浏览器把文件切成 8MB 一片逐个传，服务端收齐后拼成条目。
// 这样单个请求体只有 8MB 多一点，不会被 DSM 反代的请求体上限拦下。

var uploadIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

func (a *App) uploadDir(userID int64, uploadID string) string {
	return filepath.Join(a.store.dataDir, "uploads", strconv.FormatInt(userID, 10)+"-"+uploadID)
}

func chunkPath(dir string, index int) string {
	return filepath.Join(dir, fmt.Sprintf("chunk-%06d", index))
}

func expectedChunks(totalSize int64) int {
	return int((totalSize + uploadChunkSize - 1) / uploadChunkSize)
}

func expectedChunkSize(totalSize int64, total, index int) int64 {
	if index < total-1 {
		return uploadChunkSize
	}
	return totalSize - int64(uploadChunkSize)*int64(total-1)
}

func validUploadMeta(uploadID string, totalSize int64, total int) bool {
	return uploadIDRe.MatchString(uploadID) && totalSize > 0 && totalSize <= maxUploadSize && total == expectedChunks(totalSize)
}

func (a *App) uploadChunkHandler(w http.ResponseWriter, r *http.Request, u *User) {
	r.Body = http.MaxBytesReader(w, r.Body, maxChunkRequestSize)
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		writeErr(w, http.StatusBadRequest, "分片太大或格式错误")
		return
	}
	uploadID := r.FormValue("upload_id")
	index, errIndex := strconv.Atoi(r.FormValue("index"))
	total, errTotal := strconv.Atoi(r.FormValue("total"))
	totalSize, errSize := strconv.ParseInt(r.FormValue("total_size"), 10, 64)
	if errIndex != nil || errTotal != nil || errSize != nil || !validUploadMeta(uploadID, totalSize, total) || index < 0 || index >= total {
		writeErr(w, http.StatusBadRequest, "分片参数错误")
		return
	}
	f, hdr, err := r.FormFile("file")
	if err != nil {
		writeErr(w, http.StatusBadRequest, "没有收到分片文件")
		return
	}
	defer f.Close()
	if hdr.Size != expectedChunkSize(totalSize, total, index) {
		writeErr(w, http.StatusBadRequest, "分片大小不正确")
		return
	}
	dir := a.uploadDir(u.ID, uploadID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		writeErr(w, http.StatusInternalServerError, "保存分片失败")
		return
	}
	final := chunkPath(dir, index)
	tmpPath := final + ".tmp"
	tmp, err := os.Create(tmpPath)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "保存分片失败")
		return
	}
	_, copyErr := io.Copy(tmp, f)
	closeErr := tmp.Close()
	if copyErr != nil || closeErr != nil {
		os.Remove(tmpPath)
		writeErr(w, http.StatusInternalServerError, "保存分片失败")
		return
	}
	if err := os.Rename(tmpPath, final); err != nil {
		os.Remove(tmpPath)
		writeErr(w, http.StatusInternalServerError, "保存分片失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "index": index})
}

func (a *App) completeUploadHandler(w http.ResponseWriter, r *http.Request, u *User) {
	var req struct {
		UploadID    string `json:"upload_id"`
		Filename    string `json:"filename"`
		TotalSize   int64  `json:"total_size"`
		TotalChunks int    `json:"total_chunks"`
	}
	if err := decodeJSON(r, &req); err != nil || !validUploadMeta(req.UploadID, req.TotalSize, req.TotalChunks) {
		writeErr(w, http.StatusBadRequest, "上传参数错误")
		return
	}
	if req.Filename == "" {
		req.Filename = "file"
	}
	dir := a.uploadDir(u.ID, req.UploadID)
	files := make([]*os.File, 0, req.TotalChunks)
	readers := make([]io.Reader, 0, req.TotalChunks)
	closeFiles := func() {
		for _, f := range files {
			f.Close()
		}
	}
	for i := 0; i < req.TotalChunks; i++ {
		p := chunkPath(dir, i)
		info, err := os.Stat(p)
		if err != nil || info.Size() != expectedChunkSize(req.TotalSize, req.TotalChunks, i) {
			closeFiles()
			writeErr(w, http.StatusBadRequest, "分片不完整，请重新上传")
			return
		}
		f, err := os.Open(p)
		if err != nil {
			closeFiles()
			writeErr(w, http.StatusInternalServerError, "读取分片失败")
			return
		}
		files = append(files, f)
		readers = append(readers, f)
	}
	it, err := a.createFileItem(u.ID, req.Filename, io.MultiReader(readers...))
	closeFiles()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "保存文件失败")
		return
	}
	os.RemoveAll(dir)
	writeJSON(w, http.StatusCreated, it)
}

// cleanupStaleUploads 删除超过 24 小时还没拼完的分片目录，返回删掉的个数。
func (a *App) cleanupStaleUploads() int {
	root := filepath.Join(a.store.dataDir, "uploads")
	entries, err := os.ReadDir(root)
	if err != nil {
		return 0
	}
	cutoff := time.Now().Add(-24 * time.Hour)
	n := 0
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.ModTime().Before(cutoff) {
			continue
		}
		if err := os.RemoveAll(filepath.Join(root, e.Name())); err == nil {
			n++
		}
	}
	return n
}
