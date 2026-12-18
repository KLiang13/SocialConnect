package identity

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
	_ "golang.org/x/image/webp"
)

const maxUpload = 50 << 20

type mediaService struct {
	accounts
	store    *minio.Client
	bucket   string
	mu       sync.Mutex
	inflight map[string]int
}

type mediaView struct {
	ID      string `json:"id"`
	Purpose string `json:"purpose"`
	MIME    string `json:"mimeType"`
	Bytes   int64  `json:"bytes"`
	Width   *int   `json:"width"`
	Height  *int   `json:"height"`
	URL     string `json:"url"`
}

func (m *mediaService) reserve(owner string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.inflight[owner] >= 3 {
		return false
	}
	m.inflight[owner]++
	return true
}

func (m *mediaService) release(owner string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.inflight[owner]--
	if m.inflight[owner] == 0 {
		delete(m.inflight, owner)
	}
}

func (m *mediaService) auth(w http.ResponseWriter, r *http.Request) (string, bool) {
	var owner string
	err := m.db.QueryRow(r.Context(), "SELECT u.id::text"+activeSession, m.sessionDigest(r)).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		m.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return "", false
	}
	if err != nil {
		unavailable(w)
		return "", false
	}
	return owner, true
}

var errMultipart = errors.New("invalid multipart upload")
var errSize = errors.New("upload too large")

func readUpload(w http.ResponseWriter, r *http.Request, file *os.File) (string, int64, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload+(64<<10))
	reader, err := r.MultipartReader()
	if err != nil {
		return "", 0, errMultipart
	}
	var purpose string
	var size int64
	var hasPurpose, hasFile bool
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "", 0, err
		}
		switch {
		case part.FormName() == "purpose" && !hasPurpose && part.FileName() == "":
			raw, err := io.ReadAll(io.LimitReader(part, 16))
			if err != nil || len(raw) == 16 {
				return "", 0, errMultipart
			}
			hasPurpose, purpose = true, string(raw)
		case part.FormName() == "file" && !hasFile && part.FileName() != "":
			size, err = io.Copy(file, io.LimitReader(part, maxUpload+1))
			if err != nil {
				return "", 0, err
			}
			if size > maxUpload {
				return "", 0, errSize
			}
			hasFile = true
		default:
			return "", 0, errMultipart
		}
		part.Close()
	}
	if !hasPurpose || !hasFile || size == 0 {
		return "", 0, errMultipart
	}
	switch purpose {
	case "avatar", "cover", "post", "story", "message":
		return purpose, size, nil
	default:
		return "", 0, errMultipart
	}
}

func inspectUpload(file *os.File, v *mediaView) error {
	head := make([]byte, min(512, v.Bytes))
	if _, err := file.ReadAt(head, 0); err != nil {
		return err
	}
	v.MIME = http.DetectContentType(head)
	switch v.MIME {
	case "image/jpeg", "image/png", "image/webp":
		if v.Bytes > 10<<20 {
			return errSize
		}
		cfg, format, err := image.DecodeConfig(io.NewSectionReader(file, 0, v.Bytes))
		if err != nil || "image/"+format != v.MIME || cfg.Width <= 0 ||
			cfg.Height <= 0 || cfg.Width > 24_000_000/cfg.Height {
			return errors.New("invalid image")
		}
		if _, _, err := image.Decode(io.NewSectionReader(file, 0, v.Bytes)); err != nil {
			return err
		}
		v.Width, v.Height = &cfg.Width, &cfg.Height
	case "video/mp4", "video/webm":
		if v.Purpose == "avatar" || v.Purpose == "cover" {
			return errors.New("profile media requires an image")
		}
		if v.MIME == "video/mp4" && !validMP4(file, v.Bytes) {
			return errors.New("invalid MP4 container")
		}
		if v.MIME == "video/webm" && !validWebM(head) {
			return errors.New("invalid WebM header")
		}
	default:
		return errors.New("unsupported media")
	}
	return nil
}

func validMP4(file *os.File, size int64) bool {
	var header [16]byte
	var meta, data bool
	for pos, boxes := int64(0), 0; pos < size; boxes++ {
		if boxes >= 4096 || size-pos < 8 {
			return false
		}
		if _, err := file.ReadAt(header[:8], pos); err != nil {
			return false
		}
		n := uint64(binary.BigEndian.Uint32(header[:4]))
		typ := string(header[4:8])
		minSize := uint64(8)
		if n == 1 {
			if size-pos < 16 {
				return false
			}
			if _, err := file.ReadAt(header[8:], pos+8); err != nil {
				return false
			}
			n = binary.BigEndian.Uint64(header[8:])
			minSize = 16
		} else if n == 0 {
			n = uint64(size - pos)
		}
		if n < minSize || n > uint64(size-pos) || (pos == 0 && (typ != "ftyp" || n < minSize+8)) {
			return false
		}
		meta = meta || (typ == "moov" && n > minSize)
		data = data || (typ == "mdat" && n > minSize)
		pos += int64(n)
	}
	return meta && data
}

func validWebM(head []byte) bool {
	if !bytes.HasPrefix(head, []byte{0x1a, 0x45, 0xdf, 0xa3}) {
		return false
	}
	size, width := ebmlLength(head[4:])
	start := 4 + width
	if width == 0 || size > uint64(len(head)-start) {
		return false
	}
	end := start + int(size)
	return bytes.Contains(head[start:end], []byte{0x42, 0x82, 0x84, 'w', 'e', 'b', 'm'}) &&
		bytes.HasPrefix(head[end:], []byte{0x18, 0x53, 0x80, 0x67})
}

func ebmlLength(raw []byte) (uint64, int) {
	if len(raw) == 0 || raw[0] == 0 {
		return 0, 0
	}
	for i, mask := 1, byte(128); i <= 8; i, mask = i+1, mask>>1 {
		if raw[0]&mask != 0 {
			if len(raw) < i {
				return 0, 0
			}
			value := uint64(raw[0] & (mask - 1))
			for _, b := range raw[1:i] {
				value = value<<8 | uint64(b)
			}
			return value, i
		}
	}
	return 0, 0
}

func (m *mediaService) upload(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	if !m.checkCSRF(w, r) {
		return
	}
	owner, ok := m.auth(w, r)
	if !ok {
		return
	}
	if m.store == nil {
		unavailable(w)
		return
	}
	typ, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || typ != "multipart/form-data" {
		writeError(w, 415, "UNSUPPORTED_MEDIA", "Yêu cầu tệp multipart")
		return
	}
	if !m.rateWithLimit(w, r, "upload", time.Minute, 10, owner) {
		return
	}
	if !m.reserve(owner) {
		w.Header().Set("Retry-After", "1")
		writeError(w, 429, "RATE_LIMITED", "Đang có quá nhiều lượt tải lên")
		return
	}
	defer m.release(owner)
	file, err := os.CreateTemp("", "sc-upload-*")
	if err != nil {
		unavailable(w)
		return
	}
	defer os.Remove(file.Name())
	defer file.Close()
	purpose, size, err := readUpload(w, r, file)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.Is(err, errSize) || errors.As(err, &tooLarge) {
			writeError(w, 413, "FILE_TOO_LARGE", "Tệp vượt quá giới hạn")
		} else {
			writeError(w, 400, "INVALID_REQUEST", "Tệp hoặc mục đích không hợp lệ")
		}
		return
	}
	view := mediaView{ID: uuid.NewString(), Purpose: purpose, Bytes: size}
	if err := inspectUpload(file, &view); err != nil {
		if errors.Is(err, errSize) {
			writeError(w, 413, "FILE_TOO_LARGE", "Tệp vượt quá giới hạn")
		} else {
			writeError(w, 415, "UNSUPPORTED_MEDIA", "Định dạng tệp không hợp lệ")
		}
		return
	}
	// An uncommitted upload must finish well before the orphan retention window.
	ctx, cancelUpload := context.WithTimeout(r.Context(), 4*time.Minute)
	defer cancelUpload()
	key := uuid.NewString()
	if _, err = m.store.PutObject(ctx, m.bucket, key, io.NewSectionReader(file, 0, size), size,
		minio.PutObjectOptions{ContentType: view.MIME}); err != nil {
		unavailable(w)
		return
	}
	cleanup := true
	defer func() {
		if cleanup {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			_ = m.store.RemoveObject(ctx, m.bucket, key, minio.RemoveObjectOptions{})
		}
	}()
	tx, err := m.db.Begin(ctx)
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	if guard(ctx, tx, false) != nil {
		unavailable(w)
		return
	}
	var current string
	err = tx.QueryRow(ctx, "SELECT u.id::text"+activeSession+" FOR UPDATE OF u", m.sessionDigest(r)).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && current != owner) {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	var usage int64
	err = tx.QueryRow(ctx, `SELECT COALESCE(sum(bytes),0)::bigint FROM media_assets
		WHERE owner_id=$1 AND created_at>now()-interval '24 hours'`, owner).Scan(&usage)
	if err != nil {
		unavailable(w)
		return
	}
	if usage+size > 500<<20 {
		w.Header().Set("Retry-After", "86400")
		writeError(w, 429, "RATE_LIMITED", "Đã vượt hạn mức tải lên")
		return
	}
	_, err = tx.Exec(ctx, `INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes,width,height)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, view.ID, owner, key, purpose, view.MIME, size, view.Width, view.Height)
	if err != nil {
		unavailable(w)
		return
	}
	// A failed COMMIT response may mean the row committed. The orphan sweeper
	// must resolve that case; deleting the object here could break a live row.
	cleanup = false
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	view.URL = "/api/v1/media/" + view.ID
	data(w, 201, view)
}

func (m *mediaService) read(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil || r.URL.RawQuery != "" {
		writeError(w, 400, "INVALID_REQUEST", "Mã tệp không hợp lệ")
		return
	}
	var hasViewer bool
	var key, contentType *string
	var size *int64
	err = m.db.QueryRow(r.Context(), viewerCTE+`
		SELECT v.id IS NOT NULL, asset.object_key, asset.mime_type, asset.bytes
		FROM (VALUES (1)) seed(n) LEFT JOIN viewer v ON true
		LEFT JOIN LATERAL (
			SELECT a.object_key,a.mime_type,a.bytes FROM media_assets a JOIN users u ON u.id=a.owner_id
			WHERE v.id IS NOT NULL AND a.id=$2 AND a.deleted_at IS NULL AND (
				(a.attached_at IS NULL AND a.owner_id=v.id AND a.created_at>now()-interval '24 hours')
				OR (a.attached_at IS NOT NULL AND a.detached_at IS NULL AND a.purpose='story'
					AND EXISTS(SELECT 1 FROM stories s WHERE s.media_id=a.id AND s.author_id=u.id AND `+storyVisible+`))
				OR (a.attached_at IS NOT NULL AND a.detached_at IS NULL AND a.purpose='message'
					AND EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
						JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=v.id AND mine.left_at IS NULL
						WHERE m.media_id=a.id AND `+chatVisible+" AND "+chatMessageVisible("m")+`))
				OR (a.attached_at IS NOT NULL AND a.detached_at IS NULL AND a.purpose='post'
					AND EXISTS(SELECT 1 FROM post_media pm JOIN posts p ON p.id=pm.post_id
						WHERE pm.media_id=a.id AND p.original_post_id IS NULL AND `+postVisible("p", "v")+`))
				OR (a.detached_at IS NULL AND ((a.purpose='avatar' AND u.avatar_media_id=a.id)
				OR (a.purpose='cover' AND u.cover_media_id=a.id)) AND `+profileVisible+`)
			)
		) asset ON true`, m.sessionDigest(r), id).Scan(&hasViewer, &key, &contentType, &size)
	if err != nil {
		unavailable(w)
		return
	}
	if !hasViewer {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if key == nil {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy tệp")
		return
	}
	m.stream(w, r, *key, *contentType, *size)
}

func (m *mediaService) stream(w http.ResponseWriter, r *http.Request, key, contentType string, size int64) {
	if m.store == nil {
		unavailable(w)
		return
	}
	start, end, partial, valid := byteRange(r.Header.Values("Range"), size)
	w.Header().Set("Accept-Ranges", "bytes")
	if !valid {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
		writeError(w, 416, "RANGE_NOT_SATISFIABLE", "Khoảng byte không hợp lệ")
		return
	}
	opts := minio.GetObjectOptions{}
	if partial && opts.SetRange(start, end) != nil {
		unavailable(w)
		return
	}
	object, err := m.store.GetObject(r.Context(), m.bucket, key, opts)
	if err != nil {
		unavailable(w)
		return
	}
	defer object.Close()
	// MinIO GetObject is lazy. Read before committing success headers.
	prefix := make([]byte, min(end-start+1, 4096))
	if _, err := io.ReadFull(object, prefix); err != nil {
		unavailable(w)
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", "inline")
	w.Header().Set("Content-Length", strconv.FormatInt(end-start+1, 10))
	if partial {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
		w.WriteHeader(206)
	}
	_, _ = io.CopyN(w, io.MultiReader(bytes.NewReader(prefix), object), end-start+1)
}

func byteRange(values []string, size int64) (start, end int64, partial, valid bool) {
	if len(values) == 0 {
		return 0, size - 1, false, size > 0
	}
	if len(values) != 1 || !strings.HasPrefix(values[0], "bytes=") || size < 1 {
		return
	}
	left, right, ok := strings.Cut(strings.TrimPrefix(values[0], "bytes="), "-")
	if !ok {
		return
	}
	parse := func(value string) (int64, bool) {
		n, err := strconv.ParseUint(value, 10, 63)
		return int64(n), err == nil
	}
	if left == "" {
		n, ok := parse(right)
		if !ok || n == 0 {
			return
		}
		return max(0, size-n), size - 1, true, true
	}
	start, ok = parse(left)
	if !ok || start >= size {
		return 0, 0, false, false
	}
	end = size - 1
	if right != "" {
		end, ok = parse(right)
		if !ok || end < start {
			return 0, 0, false, false
		}
		end = min(end, size-1)
	}
	return start, end, true, true
}
