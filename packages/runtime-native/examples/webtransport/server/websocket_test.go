package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// wsTestServerURL starts a real loopback WebSocket endpoint at the game path and hands each
// upgraded connection to handler. The URL is ws://, the same server code path a TLS
// listener drives once the upgrade completes.
func wsTestServerURL(t *testing.T, handler func(*websocket.Conn)) string {
	t.Helper()
	upgrader := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		handler(conn)
	}))
	t.Cleanup(srv.Close)
	return "ws" + strings.TrimPrefix(srv.URL, "http") + gamePath
}

// wsHandshakeServer starts a loopback WebSocket endpoint that runs only the /game
// handshake and reports each connection's result.
func wsHandshakeServer(t *testing.T, cfg Config) (string, <-chan error) {
	t.Helper()
	results := make(chan error, 64)
	url := wsTestServerURL(t, func(conn *websocket.Conn) {
		_, _, err := ServeGameWebSocket(conn, cfg)
		results <- err
	})
	return url, results
}

func wsWriteBinary(t *testing.T, conn *websocket.Conn, data []byte) {
	t.Helper()
	if err := conn.WriteMessage(websocket.BinaryMessage, data); err != nil {
		t.Fatalf("writing websocket message: %v", err)
	}
}

func wsWriteFrame(t *testing.T, conn *websocket.Conn, kind byte, channel uint16, payload []byte) {
	t.Helper()
	wsWriteBinary(t, conn, EncodeFrame(kind, channel, payload))
}

func wsReadFrame(t *testing.T, conn *websocket.Conn) Frame {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	messageType, raw, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("reading websocket message: %v", err)
	}
	if messageType != websocket.BinaryMessage {
		t.Fatalf("server sent message type %d, want binary", messageType)
	}
	frame, err := decodeWebSocketFrame(raw, 0)
	if err != nil {
		t.Fatalf("decoding server frame: %v", err)
	}
	return frame
}

// wsReadChannel reads frames until one arrives on the wanted channel, skipping the
// simulation's snapshot messages that share the single socket.
func wsReadChannel(t *testing.T, conn *websocket.Conn, channel uint16, maxFrames int) Frame {
	t.Helper()
	for i := 0; i < maxFrames; i++ {
		frame := wsReadFrame(t, conn)
		if frame.Kind == kindData && frame.Channel == channel {
			return frame
		}
	}
	t.Fatalf("no DATA frame on channel %d in %d frames", channel, maxFrames)
	return Frame{}
}

// wsExpectClosed asserts the server closed the socket without ever sending a WELCOME.
func wsExpectClosed(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	for {
		messageType, raw, err := conn.ReadMessage()
		if err != nil {
			var netErr net.Error
			if errors.As(err, &netErr) && netErr.Timeout() {
				t.Fatalf("connection stayed open after a rejected handshake")
			}
			return
		}
		if messageType == websocket.BinaryMessage {
			if frame, decodeErr := decodeWebSocketFrame(raw, 0); decodeErr == nil && frame.Kind == kindWelcome {
				t.Fatalf("a rejected handshake still sent a WELCOME")
			}
		}
	}
}

// wsExpectSessionEnd asserts the server ends an established session after a malformed game
// frame, reporting a protocol close instead of leaving the connection open.
func wsExpectSessionEnd(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	for {
		_, _, err := conn.ReadMessage()
		if err != nil {
			var netErr net.Error
			if errors.As(err, &netErr) && netErr.Timeout() {
				t.Fatalf("session stayed open after a malformed game frame")
			}
			var closeErr *websocket.CloseError
			if errors.As(err, &closeErr) && closeErr.Code != websocket.CloseProtocolError {
				t.Fatalf("session closed with code %d, want protocol error", closeErr.Code)
			}
			return
		}
	}
}

func wsExpectServerError(t *testing.T, results <-chan error) error {
	t.Helper()
	select {
	case err := <-results:
		if err == nil {
			t.Fatalf("server reported success where a rejection was required")
		}
		return err
	case <-time.After(5 * time.Second):
		t.Fatalf("server produced no handshake result")
		return nil
	}
}

func wsHelloPayload(t *testing.T, credential string, channels []Channel) []byte {
	t.Helper()
	channelJSON := make([]map[string]any, len(channels))
	for i, channel := range channels {
		channelJSON[i] = map[string]any{"id": channel.ID, "delivery": string(channel.Delivery)}
	}
	raw, err := json.Marshal(map[string]any{
		"applicationProtocol":     "threenative-smoke/1",
		"credential":              credential,
		"channels":                channelJSON,
		"maxReliableMessageBytes": 65536,
		"maxQueuedReliableBytes":  1048576,
		"maxQueuedDatagrams":      256,
	})
	if err != nil {
		t.Fatalf("encoding HELLO payload: %v", err)
	}
	return raw
}

// TestWebSocketVectors applies the shared literal wire v1 vectors to the WebSocket message
// decoder: a WebSocket binary message must be exactly one frame, so every case that fails
// as a WebTransport datagram fails here too and every valid frame decodes identically.
func TestWebSocketVectors(t *testing.T) {
	vectors := loadVectors(t)
	for _, v := range vectors.Valid {
		raw := mustHex(t, v.Hex)
		payload := mustHex(t, v.PayloadHex)
		frame, err := decodeWebSocketFrame(raw, 0)
		if err != nil {
			t.Fatalf("%s: websocket decode: %v", v.Name, err)
		}
		if frame.Kind != v.Kind || frame.Channel != v.Channel || !bytes.Equal(frame.Payload, payload) {
			t.Fatalf("%s: websocket frame mismatch", v.Name)
		}
		// The same bytes through the WebTransport path agree frame for frame.
		if v.Kind == kindData {
			datagram, err := DecodeDatagram(raw)
			if err != nil {
				t.Fatalf("%s: datagram decode: %v", v.Name, err)
			}
			if datagram.Kind != frame.Kind || datagram.Channel != frame.Channel ||
				!bytes.Equal(datagram.Payload, frame.Payload) {
				t.Fatalf("%s: websocket and datagram decoders disagree", v.Name)
			}
			continue
		}
		frames, err := NewDecoder(maxHelloLen).Feed(raw)
		if err != nil {
			t.Fatalf("%s: stream decode: %v", v.Name, err)
		}
		if len(frames) != 1 || frames[0].Kind != frame.Kind || frames[0].Channel != frame.Channel ||
			!bytes.Equal(frames[0].Payload, frame.Payload) {
			t.Fatalf("%s: websocket and stream decoders disagree", v.Name)
		}
	}
	for _, v := range vectors.Invalid {
		raw := mustHex(t, v.Hex)
		if _, err := decodeWebSocketFrame(raw, 0); err == nil {
			t.Fatalf("%s: invalid vector %s decoded as a websocket message", v.Name, v.Hex)
		}
	}

	// One message is one frame: a coalesced pair is as malformed as trailing bytes.
	coalesced := append(EncodeFrame(kindData, 1, []byte("a")), EncodeFrame(kindData, 1, []byte("b"))...)
	if _, err := decodeWebSocketFrame(coalesced, 0); err == nil {
		t.Fatalf("coalesced frames accepted in one websocket message")
	}
}

// TestWebSocketHelloNegativeCases applies the same HELLO negative cases the WebTransport
// handshake test runs: every malformed or unauthorized HELLO is rejected over WebSocket
// with no WELCOME and no player allocated.
func TestWebSocketHelloNegativeCases(t *testing.T) {
	now := time.Now()
	store := newTokenStore(func() time.Time { return now })
	cfg := Config{
		ApplicationProtocol: "threenative-smoke/1",
		Channels:            []Channel{{ID: 1, Delivery: DeliveryUnreliable}, {ID: 2, Delivery: DeliveryReliable}},
		Limits:              defaultLimits(),
		Validator:           store.validator("networking-proof"),
	}
	url, results := wsHandshakeServer(t, cfg)
	good := `{"applicationProtocol":"threenative-smoke/1","credential":"opaque-token",` +
		`"channels":[{"id":1,"delivery":"unreliable"},{"id":2,"delivery":"reliable-ordered"}],` +
		`"maxReliableMessageBytes":65536,"maxQueuedReliableBytes":1048576,"maxQueuedDatagrams":256}`
	rejects := map[string]string{
		"unknown key":             strings.Replace(good, `"credential"`, `"credentialX"`, 1),
		"missing key":             strings.Replace(good, `"credential":"opaque-token",`, ``, 1),
		"duplicate id":            strings.Replace(good, `{"id":2,`, `{"id":1,`, 1),
		"unknown delivery":        strings.Replace(good, `"reliable-ordered"`, `"reliable"`, 1),
		"wrong protocol":          strings.Replace(good, `threenative-smoke/1`, `other/1`, 1),
		"empty credential":        strings.Replace(good, `"opaque-token"`, `""`, 1),
		"float limit":             strings.Replace(good, `:65536,`, `:65536.5,`, 1),
		"string limit":            strings.Replace(good, `:65536,`, `:"65536",`, 1),
		"bad utf8":                string(append([]byte(good[:10]), 0xff)),
		"bad json":                good[:40],
		"trailing JSON":           good + " {}",
		"duplicate top-level key": strings.Replace(good, `"channels"`, `"channels","channels":[1],"x-channels"`, 1),
		"unknown credential":      good,
	}
	for name, payload := range rejects {
		t.Run(name, func(t *testing.T) {
			conn, _, err := websocket.DefaultDialer.Dial(url, nil)
			if err != nil {
				t.Fatalf("dial: %v", err)
			}
			defer conn.Close()
			wsWriteFrame(t, conn, kindHello, 0, []byte(payload))
			wsExpectClosed(t, conn)
			wsExpectServerError(t, results)
		})
	}

	frames := []struct {
		name string
		kind byte
		data []byte
	}{
		{"truncated HELLO frame", kindHello, mustHex(t, "0101000000000001")},
		{"huge declaration", kindHello, mustHex(t, "01010000ffffffff")},
		{"HELLO on channel 1", kindHello, EncodeFrame(kindHello, 1, []byte(good))},
		{"first frame is BIND", kindBind, EncodeFrame(kindBind, 2, nil)},
	}
	for _, item := range frames {
		t.Run(item.name, func(t *testing.T) {
			conn, _, err := websocket.DefaultDialer.Dial(url, nil)
			if err != nil {
				t.Fatalf("dial: %v", err)
			}
			defer conn.Close()
			wsWriteBinary(t, conn, item.data)
			wsExpectClosed(t, conn)
			wsExpectServerError(t, results)
		})
	}

	t.Run("text HELLO message", func(t *testing.T) {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		defer conn.Close()
		if err := conn.WriteMessage(websocket.TextMessage, EncodeFrame(kindHello, 0, []byte(good))); err != nil {
			t.Fatalf("writing text message: %v", err)
		}
		wsExpectClosed(t, conn)
		wsExpectServerError(t, results)
	})

	t.Run("expired token", func(t *testing.T) {
		clock := time.Now()
		expiring := newTokenStore(func() time.Time { return clock })
		expiredCfg := cfg
		expiredCfg.Validator = expiring.validator("networking-proof")
		expiredURL, expiredResults := wsHandshakeServer(t, expiredCfg)
		issued := issueFixtureToken(t, expiring, "networking-proof", "player-a")
		clock = clock.Add(61 * time.Second)
		conn, _, err := websocket.DefaultDialer.Dial(expiredURL, nil)
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		defer conn.Close()
		wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, issued.Credential, expiredCfg.Channels))
		wsExpectClosed(t, conn)
		wsExpectServerError(t, expiredResults)
	})

	t.Run("wrong room", func(t *testing.T) {
		wrongRoom := newTokenStore(time.Now)
		wrongRoomCfg := cfg
		wrongRoomCfg.Validator = wrongRoom.validator("networking-proof")
		wrongRoomURL, wrongRoomResults := wsHandshakeServer(t, wrongRoomCfg)
		issued := issueFixtureToken(t, wrongRoom, "room-b", "player-a")
		conn, _, err := websocket.DefaultDialer.Dial(wrongRoomURL, nil)
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		defer conn.Close()
		wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, issued.Credential, wrongRoomCfg.Channels))
		wsExpectClosed(t, conn)
		wsExpectServerError(t, wrongRoomResults)
		// The wrong-room attempt must not consume the token for its own room.
		if _, _, ok := wrongRoom.validator("room-b").ValidateCredential(issued.Credential); !ok {
			t.Fatalf("wrong-room attempt consumed the token")
		}
	})

	t.Run("replayed token", func(t *testing.T) {
		conn, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		// The shared store's token "opaque-token" was never issued, so every earlier
		// case above was rejected without consuming anything; mint a fresh player token.
		fresh := issueFixtureToken(t, store, "networking-proof", "player-replay")
		wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, fresh.Credential, cfg.Channels))
		welcome := wsReadFrame(t, conn)
		if welcome.Kind != kindWelcome {
			t.Fatalf("first HELLO was rejected: kind %d", welcome.Kind)
		}
		// Finish the bindings so the first handshake is a complete valid session.
		wsWriteFrame(t, conn, kindBind, 2, nil)
		if bound := wsReadFrame(t, conn); bound.Kind != kindBound || bound.Channel != 2 {
			t.Fatalf("BOUND = kind %d channel %d", bound.Kind, bound.Channel)
		}
		if err := <-results; err != nil {
			t.Fatalf("first handshake: %v", err)
		}
		conn.Close()

		replay, _, err := websocket.DefaultDialer.Dial(url, nil)
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		defer replay.Close()
		wsWriteFrame(t, replay, kindHello, 0, wsHelloPayload(t, fresh.Credential, cfg.Channels))
		wsExpectClosed(t, replay)
		wsExpectServerError(t, results)
	})
}

// wsGameFixture runs the real reference game over a loopback WebSocket endpoint.
type wsGameFixture struct {
	cfg        Config
	simulation *GameSimulation
	store      *tokenStore
	url        string
	results    chan error
}

func newWSGameFixture(t *testing.T) *wsGameFixture {
	t.Helper()
	store := newTokenStore(time.Now)
	simulation := NewGameSimulation(time.Now())
	runCtx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go simulation.Run(runCtx)
	cfg := Config{
		ApplicationProtocol: "threenative-smoke/1",
		Channels: []Channel{
			{ID: channelInput, Delivery: DeliveryUnreliable},
			{ID: channelState, Delivery: DeliveryUnreliable},
			{ID: channelActions, Delivery: DeliveryReliable},
			{ID: channelClock, Delivery: DeliveryReliable},
		},
		Limits:    defaultLimits(),
		Validator: store.validator("networking-proof"),
	}
	fixture := &wsGameFixture{cfg: cfg, simulation: simulation, store: store, results: make(chan error, 64)}
	fixture.url = wsTestServerURL(t, func(conn *websocket.Conn) {
		ready, binder, err := ServeGameWebSocket(conn, cfg)
		if err != nil {
			fixture.results <- err
			return
		}
		fixture.results <- ServeWebSocketGame(context.Background(), conn, ready, binder, simulation)
	})
	return fixture
}

// dial performs a valid HELLO and the reliable channel bindings, returning the connected
// client positioned at the first DATA frame.
func (f *wsGameFixture) dial(t *testing.T, playerID string) (*websocket.Conn, Limits, string) {
	t.Helper()
	issued := issueFixtureToken(t, f.store, "networking-proof", playerID)
	conn, _, err := websocket.DefaultDialer.Dial(f.url, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, issued.Credential, f.cfg.Channels))
	welcome := wsReadFrame(t, conn)
	if welcome.Kind != kindWelcome || welcome.Channel != 0 {
		t.Fatalf("WELCOME frame = kind %d channel %d", welcome.Kind, welcome.Channel)
	}
	limits, sessionID, err := parseWelcome(welcome.Payload, f.cfg, f.cfg.Channels)
	if err != nil {
		t.Fatalf("WELCOME payload: %v", err)
	}
	if !validSessionID(sessionID) {
		t.Fatalf("WELCOME session id %q is not 32 lowercase hex", sessionID)
	}
	for _, channel := range []uint16{channelActions, channelClock} {
		wsWriteFrame(t, conn, kindBind, channel, nil)
		bound := wsReadFrame(t, conn)
		if bound.Kind != kindBound || bound.Channel != channel || len(bound.Payload) != 0 {
			t.Fatalf("BOUND for channel %d = kind %d channel %d payload %d",
				channel, bound.Kind, bound.Channel, len(bound.Payload))
		}
	}
	return conn, limits, sessionID
}

// TestWebSocketHandshakeAndGameplay proves a full authenticated session on one WebSocket
// socket: HELLO/WELCOME, one BIND/BOUND per reliable channel in ascending order, then DATA
// routed by channel header through the same simulation and parsers the WebTransport path
// uses. Movement, a reliable action acknowledgement, a clock reply and a 20 Hz snapshot all
// arrive on the same socket.
func TestWebSocketHandshakeAndGameplay(t *testing.T) {
	fixture := newWSGameFixture(t)
	conn, limits, _ := fixture.dial(t, "player-a")
	defer conn.Close()
	if limits.MaxReliableMessageBytes != 65536 || limits.MaxQueuedReliableBytes != 1048576 ||
		limits.MaxQueuedDatagrams != 256 {
		t.Fatalf("negotiated limits %+v", limits)
	}

	// Input on unreliable channel 1 reaches the authoritative simulation.
	wsWriteFrame(t, conn, kindData, channelInput, []byte(`{"tick":1,"x":1,"z":0}`))

	// A reliable action on channel 3 is acknowledged on the same socket.
	wsWriteFrame(t, conn, kindData, channelActions, []byte(`{"id":7}`))
	reply := wsReadChannel(t, conn, channelActions, 200)
	var ack gameplayActionReply
	if err := json.Unmarshal(reply.Payload, &ack); err != nil {
		t.Fatalf("action reply JSON: %v", err)
	}
	if ack.ID != 7 || !ack.Accepted {
		t.Fatalf("action reply = %+v, want id 7 accepted", ack)
	}
	// A duplicate action id is rejected with the same reply shape.
	wsWriteFrame(t, conn, kindData, channelActions, []byte(`{"id":7}`))
	reply = wsReadChannel(t, conn, channelActions, 200)
	if err := json.Unmarshal(reply.Payload, &ack); err != nil {
		t.Fatalf("duplicate action reply JSON: %v", err)
	}
	if ack.ID != 7 || ack.Accepted {
		t.Fatalf("duplicate action reply = %+v, want id 7 rejected", ack)
	}

	// A clock probe on channel 4 is answered with the server's receive/send samples.
	wsWriteFrame(t, conn, kindData, channelClock, []byte(`{"probeId":3,"clientSentMs":12.5}`))
	reply = wsReadChannel(t, conn, channelClock, 200)
	var clock gameplayClockReply
	if err := json.Unmarshal(reply.Payload, &clock); err != nil {
		t.Fatalf("clock reply JSON: %v", err)
	}
	if clock.ProbeID != 3 || clock.ClientSentMs != 12.5 || clock.ServerReceivedMs > clock.ServerSentMs {
		t.Fatalf("clock reply = %+v", clock)
	}

	// The shared 20 Hz simulation reaches the socket on channel 2, and shows the server
	// integrated the input it accepted above rather than trusting a client position.
	deadline := time.Now().Add(5 * time.Second)
	for {
		frame := wsReadChannel(t, conn, channelState, 200)
		var snapshot gameplaySnapshot
		if err := json.Unmarshal(frame.Payload, &snapshot); err != nil {
			t.Fatalf("snapshot JSON: %v", err)
		}
		if snapshot.Player.ID == "player-a" && snapshot.Player.X > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("no snapshot carried the integrated input: %+v", snapshot)
		}
	}
}

// TestWebSocketMalformedGameFrames rejects every post-handshake frame that is not a DATA
// frame on a bound channel, exactly like the WebTransport reader closes the session for a
// malformed stream frame.
func TestWebSocketMalformedGameFrames(t *testing.T) {
	cases := []struct {
		name string
		send func(t *testing.T, conn *websocket.Conn)
	}{
		{"text message", func(t *testing.T, conn *websocket.Conn) {
			if err := conn.WriteMessage(websocket.TextMessage, EncodeFrame(kindData, channelInput, []byte(`{"tick":2,"x":0,"z":0}`))); err != nil {
				t.Fatalf("writing text message: %v", err)
			}
		}},
		{"DATA on unknown channel", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindData, 9, []byte(`{}`))
		}},
		{"BIND after readiness", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindBind, channelActions, nil)
		}},
		{"second HELLO", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, "opaque-token", []Channel{{ID: 1, Delivery: DeliveryUnreliable}}))
		}},
		{"trailing bytes", func(t *testing.T, conn *websocket.Conn) {
			wsWriteBinary(t, conn, append(EncodeFrame(kindData, channelInput, []byte(`{}`)), 0xff))
		}},
		{"truncated DATA", func(t *testing.T, conn *websocket.Conn) {
			wsWriteBinary(t, conn, mustHex(t, "01100001000000056162"))
		}},
	}
	for index, item := range cases {
		t.Run(item.name, func(t *testing.T) {
			fixture := newWSGameFixture(t)
			conn, _, _ := fixture.dial(t, fmt.Sprintf("player-bad-%d", index))
			defer conn.Close()
			item.send(t, conn)
			wsExpectSessionEnd(t, conn)
			wsExpectServerError(t, fixture.results)
		})
	}
}

// TestWebSocketHandshakeOrdering rejects a bindings phase that is not exactly one BIND per
// reliable channel in ascending channel order.
func TestWebSocketHandshakeOrdering(t *testing.T) {
	cases := []struct {
		name string
		send func(t *testing.T, conn *websocket.Conn)
	}{
		{"duplicate BIND", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindBind, channelActions, nil)
			wsWriteFrame(t, conn, kindBind, channelActions, nil)
		}},
		{"reversed BIND order", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindBind, channelClock, nil)
		}},
		{"unknown channel BIND", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindBind, 11, nil)
		}},
		{"BIND with payload", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindBind, channelActions, []byte{1})
		}},
		{"DATA before bindings complete", func(t *testing.T, conn *websocket.Conn) {
			wsWriteFrame(t, conn, kindData, channelInput, []byte(`{"tick":1,"x":0,"z":0}`))
		}},
	}
	for index, item := range cases {
		t.Run(item.name, func(t *testing.T) {
			fixture := newWSGameFixture(t)
			issued := issueFixtureToken(t, fixture.store, "networking-proof", fmt.Sprintf("player-order-%d", index))
			conn, _, err := websocket.DefaultDialer.Dial(fixture.url, nil)
			if err != nil {
				t.Fatalf("dial: %v", err)
			}
			defer conn.Close()
			wsWriteFrame(t, conn, kindHello, 0, wsHelloPayload(t, issued.Credential, fixture.cfg.Channels))
			welcome := wsReadFrame(t, conn)
			if welcome.Kind != kindWelcome {
				t.Fatalf("HELLO rejected: kind %d", welcome.Kind)
			}
			item.send(t, conn)
			wsExpectClosed(t, conn)
			wsExpectServerError(t, fixture.results)
		})
	}
}

// TestWebSocketOriginCheck proves the WebSocket upgrade reuses originChecker: an allowlisted
// origin upgrades, an unlisted browser origin is refused before any frame is exchanged.
func TestWebSocketOriginCheck(t *testing.T) {
	upgrader := websocket.Upgrader{CheckOrigin: originChecker([]string{"https://game.test:443"})}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		conn.Close()
	}))
	t.Cleanup(srv.Close)
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + gamePath

	allowedHeader := http.Header{"Origin": []string{"https://game.test"}}
	conn, _, err := websocket.DefaultDialer.Dial(url, allowedHeader)
	if err != nil {
		t.Fatalf("allowlisted origin rejected: %v", err)
	}
	conn.Close()

	unlistedHeader := http.Header{"Origin": []string{"https://evil.test"}}
	if _, resp, err := websocket.DefaultDialer.Dial(url, unlistedHeader); err == nil {
		t.Fatalf("unlisted origin upgraded")
	} else if resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("unlisted origin status = %v, want 403", resp)
	}

	// A non-browser client (no Origin) is still decided by credential identity, exactly as
	// originChecker documents for the WebTransport path.
	conn, _, err = websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("non-browser client rejected: %v", err)
	}
	conn.Close()
}
