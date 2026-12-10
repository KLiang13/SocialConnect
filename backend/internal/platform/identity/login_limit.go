package identity

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
)

const reserveLogin = `
local keys = KEYS
for _, key in ipairs(keys) do
	if tonumber(redis.call('HGET', key, 'count') or '0') >= 5 then
		return {tostring(math.max(1, redis.call('TTL', key)))}
	end
end
local reserved = {}
for _, key in ipairs(keys) do
	local window = redis.call('HGET', key, 'window')
	if not window then
		window = ARGV[1]
		redis.call('HSET', key, 'window', window, 'count', 0)
		redis.call('EXPIRE', key, 900)
	end
	redis.call('HINCRBY', key, 'count', 1)
	table.insert(reserved, window)
end
return reserved`

const refundLogin = `
for i, key in ipairs(KEYS) do
	if redis.call('HGET', key, 'window') == ARGV[i] then
		local count = tonumber(redis.call('HGET', key, 'count') or '0')
		if count > 0 then redis.call('HINCRBY', key, 'count', -1) end
	end
end
return 1`

// reserveLoginAttempt counts simultaneous attempts before checking credentials.
// Only invalid credentials retain the reservation after the attempt finishes.
func (a accounts) reserveLoginAttempt(w http.ResponseWriter, r *http.Request, email string) (func(), bool) {
	if a.redis == nil {
		unavailable(w)
		return nil, false
	}
	keys := make([]string, 0, 2)
	for _, value := range []string{"ip:" + a.clientIP(r), "email:" + email} {
		keys = append(keys, "sc:login-window:"+encoding.EncodeToString(a.tokens.digest("rate", nil, []byte(value))))
	}
	result, err := a.redis.Eval(r.Context(), reserveLogin, keys, uuid.NewString()).StringSlice()
	if err != nil {
		unavailable(w)
		return nil, false
	}
	if len(result) == 1 {
		retry, err := strconv.Atoi(result[0])
		if err != nil {
			unavailable(w)
			return nil, false
		}
		w.Header().Set("Retry-After", fmt.Sprint(retry))
		writeError(w, 429, "RATE_LIMITED", "Hãy thử lại sau")
		return nil, false
	}
	if len(result) != len(keys) {
		unavailable(w)
		return nil, false
	}
	return func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = a.redis.Eval(ctx, refundLogin, keys, result[0], result[1]).Err()
	}, true
}
