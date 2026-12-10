package identity

import (
	"bytes"
	"testing"
	"time"
)

func TestSessionAndCSRFBinding(t *testing.T) {
	tokens, err := NewTokens(bytes.Repeat([]byte{1}, 32))
	if err != nil {
		t.Fatal(err)
	}
	session, digest, err := tokens.NewSession()
	if err != nil {
		t.Fatal(err)
	}
	actual, err := tokens.SessionDigest(session)
	if err != nil || !bytes.Equal(actual, digest) {
		t.Fatal("session digest did not round trip")
	}

	now := time.Unix(123456, 0)
	token, err := tokens.IssueCSRF("active-session", now)
	if err != nil {
		t.Fatal(err)
	}
	if !tokens.ValidCSRF(token, token, "active-session", now) {
		t.Fatal("valid token rejected")
	}
	for _, tc := range []struct {
		cookie, header, scope string
		clock                 time.Time
	}{
		{token, token, "", now},
		{token, token, "another-session", now},
		{token, session, "active-session", now},
		{session, session, "active-session", now},
		{token, token, "active-session", now.Add(-time.Second)},
		{token, token, "active-session", now.Add(2*time.Hour + time.Second)},
	} {
		if tokens.ValidCSRF(tc.cookie, tc.header, tc.scope, tc.clock) {
			t.Fatal("invalid token accepted")
		}
	}
}
