// Package identity provides the credentials used by the identity service.
package identity

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"time"
)

const csrfLifetime = 2 * time.Hour

var encoding = base64.RawURLEncoding

type Tokens struct{ key []byte }

func NewTokens(key []byte) (Tokens, error) {
	if len(key) < 32 {
		return Tokens{}, errors.New("session HMAC key must contain at least 32 bytes")
	}
	return Tokens{key: append([]byte(nil), key...)}, nil
}

func (t Tokens) NewSession() (string, []byte, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", nil, err
	}
	token := encoding.EncodeToString(raw)
	return token, t.digest("session", nil, raw), nil
}

func (t Tokens) SessionDigest(token string) ([]byte, error) {
	raw, err := encoding.Strict().DecodeString(token)
	if err != nil || len(raw) != 32 || encoding.EncodeToString(raw) != token {
		return nil, errors.New("malformed session token")
	}
	return t.digest("session", nil, raw), nil
}

// IssueCSRF binds a token to a validated session ID. An empty sessionID
// issues a token for an anonymous request, with its own nonce.
func (t Tokens) IssueCSRF(sessionID string, now time.Time) (string, error) {
	data := make([]byte, 8+32)
	binary.BigEndian.PutUint64(data, uint64(now.Unix()))
	if _, err := rand.Read(data[8:]); err != nil {
		return "", err
	}
	return encoding.EncodeToString(append(data, t.digest("csrf", []byte(sessionID), data)...)), nil
}

func (t Tokens) ValidCSRF(cookie, header, sessionID string, now time.Time) bool {
	if len(cookie) != encoding.EncodedLen(72) || !hmac.Equal([]byte(cookie), []byte(header)) {
		return false
	}
	raw, err := encoding.Strict().DecodeString(cookie)
	if err != nil || len(raw) != 72 || encoding.EncodeToString(raw) != cookie {
		return false
	}
	issued := int64(binary.BigEndian.Uint64(raw[:8]))
	if issued > now.Unix() || issued < now.Add(-csrfLifetime).Unix() {
		return false
	}
	return hmac.Equal(raw[40:], t.digest("csrf", []byte(sessionID), raw[:40]))
}

func (t Tokens) digest(purpose string, scope, data []byte) []byte {
	mac := hmac.New(sha256.New, t.key)
	mac.Write([]byte(purpose))
	var length [8]byte
	binary.BigEndian.PutUint64(length[:], uint64(len(scope)))
	mac.Write(length[:])
	mac.Write(scope)
	mac.Write(data)
	return mac.Sum(nil)
}
