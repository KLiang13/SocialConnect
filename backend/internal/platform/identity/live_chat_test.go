package identity

import "testing"

func TestParseLiveCommand(t *testing.T) {
	for _, test := range []struct {
		frame string
		want  bool
	}{
		{`{"type":"typing.set","data":{"conversationId":"58f9a814-065b-4a54-963e-75fdde9b2f62","typing":false}}`, true},
		{`{"type":"typing.set","data":{"conversationId":"58f9a814-065b-4a54-963e-75fdde9b2f62","typing":null}}`, false},
		{`{"type":"typing.set","data":{"conversationId":"58f9a814-065b-4a54-963e-75fdde9b2f62","typing":true,"userId":"someone"}}`, false},
		{`{"type":"presence.subscribe","data":{"userIds":[]}}`, true},
		{`{"type":"presence.subscribe","data":{"userIds":null}}`, false},
		{`{"type":"presence.subscribe","data":{"userIds":["58f9a814-065b-4a54-963e-75fdde9b2f62","58f9a814-065b-4a54-963e-75fdde9b2f62"]}}`, false},
	} {
		if _, ok := parseLiveCommand([]byte(test.frame)); ok != test.want {
			t.Errorf("parseLiveCommand(%s) validity = %t, want %t", test.frame, ok, test.want)
		}
	}
}
