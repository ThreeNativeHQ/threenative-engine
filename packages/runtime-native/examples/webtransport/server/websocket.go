// websocket.go is the PRD-988 WebSocket listener for /game.
//
// WebSocket is the fallback for networks that block UDP. Every WebSocket binary message is
// exactly one wire v1 frame: the handshake (HELLO, WELCOME, BIND, BOUND) and DATA share the
// one socket and route by the header channel ID. This file owns only that framing seam and
// the socket link; HELLO validation, limits negotiation, the binder, the authoritative
// simulation and every payload schema are the code the WebTransport path already runs.
package main

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/quic-go/webtransport-go"
)

// decodeWebSocketFrame decodes one complete wire v1 frame from one WebSocket binary
// message. The message length must equal the 8-byte header plus its declaration, so a
// split frame, a coalesced pair or trailing bytes are malformed, exactly like a
// WebTransport datagram. maxTotal bounds the whole message when nonzero.
func decodeWebSocketFrame(raw []byte, maxTotal uint64) (Frame, error) {
	frame, rest, err := decodeOne(raw, maxTotal)
	if err != nil {
		return Frame{}, err
	}
	if len(rest) != 0 {
		return Frame{}, fmt.Errorf("websocket message has %d trailing bytes", len(rest))
	}
	return frame, nil
}

// gameWebSocket is one WebSocket connection's sessionLink. A WebSocket is ordered and
// reliable, so a reliable reply and an unreliable snapshot both travel as one binary
// message carrying its channel header. Writes take a mutex: the simulation's snapshot
// goroutine and the gameplay loop's replies share the socket.
type gameWebSocket struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

func (l *gameWebSocket) write(frame []byte) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.conn.WriteMessage(websocket.BinaryMessage, frame)
}

func (l *gameWebSocket) SendUnreliable(frame []byte) error { return l.write(frame) }

func (l *gameWebSocket) SendReliable(_ context.Context, _ uint16, frame []byte) error {
	return l.write(frame)
}

// Close ends the socket with a standard WebSocket close code: policy violation for a
// rejected authentication and protocol error for a malformed session. The adapter's own
// WebTransport close codes are not WebSocket close codes and are never sent on the wire.
func (l *gameWebSocket) Close(code webtransport.SessionErrorCode, reason string) {
	closeCode := websocket.CloseProtocolError
	if code == closeAuthentication {
		closeCode = websocket.ClosePolicyViolation
	}
	l.mu.Lock()
	_ = l.conn.WriteControl(websocket.CloseMessage,
		websocket.FormatCloseMessage(closeCode, reason), time.Now().Add(time.Second))
	l.mu.Unlock()
	_ = l.conn.Close()
}

// readGameWebSocketFrame reads the next binary message and decodes its single wire v1
// frame. A text message and a message that is not exactly one frame are both malformed.
func readGameWebSocketFrame(conn *websocket.Conn, maxTotal uint64) (Frame, error) {
	messageType, raw, err := conn.ReadMessage()
	if err != nil {
		return Frame{}, err
	}
	if messageType != websocket.BinaryMessage {
		return Frame{}, fmt.Errorf("websocket message type %d, want binary", messageType)
	}
	return decodeWebSocketFrame(raw, maxTotal)
}

// ServeGameWebSocket runs the /game handshake over one WebSocket connection: the same HELLO
// parsing, credential validation, limits negotiation and binder as ServeGame, with one
// binary message per wire v1 frame. Nothing is allocated for a player before the credential
// validates, and a rejected handshake closes the socket without a WELCOME.
func ServeGameWebSocket(conn *websocket.Conn, cfg Config) (*Ready, *Binder, error) {
	if err := cfg.validate(); err != nil {
		return nil, nil, err
	}
	link := &gameWebSocket{conn: conn}
	if cfg.Validator == nil {
		link.Close(closeAuthentication, "game unavailable")
		return nil, nil, ErrUnavailable
	}
	timeout := cfg.ConnectTimeout
	if timeout == 0 {
		timeout = 10 * time.Second
	}
	// The handshake is bounded by the same connect timeout as the WebTransport session: a
	// silent peer cannot hold a half-open socket past it.
	conn.SetReadDeadline(time.Now().Add(timeout))
	conn.SetReadLimit(maxMessageBytesCeiling + headerLen)

	hello, err := readGameWebSocketFrame(conn, maxHelloLen+headerLen)
	if err != nil {
		link.Close(closeMalformed, "malformed HELLO")
		return nil, nil, fmt.Errorf("reading HELLO: %w", err)
	}
	if hello.Kind != kindHello || hello.Channel != 0 {
		link.Close(closeMalformed, "first message is not HELLO")
		return nil, nil, fmt.Errorf("first message is kind %d channel %d, want HELLO/0",
			hello.Kind, hello.Channel)
	}
	credential, clientLimits, err := parseHello(hello.Payload, cfg)
	if err != nil {
		link.Close(closeAuthentication, "HELLO rejected")
		return nil, nil, fmt.Errorf("%w: %v", ErrAuthentication, err)
	}
	_, playerID, ok := cfg.Validator.ValidateCredential(credential)
	if !ok || !validPlayerID.MatchString(playerID) {
		link.Close(closeAuthentication, "HELLO rejected")
		return nil, nil, ErrAuthentication
	}
	welcomePayload, sessionID, limits, err := buildWelcome(cfg, clientLimits)
	if err != nil {
		link.Close(closeMalformed, "cannot negotiate limits")
		return nil, nil, err
	}
	if err := link.write(EncodeFrame(kindWelcome, 0, welcomePayload)); err != nil {
		return nil, nil, fmt.Errorf("writing WELCOME: %w", err)
	}

	// DATA after readiness is bounded by the negotiated message limit; the pre-negotiation
	// ceiling above stays in force until here.
	conn.SetReadLimit(int64(limits.MaxReliableMessageBytes + headerLen))
	binder := NewBinder(cfg.Channels)
	for _, ch := range slices.Sorted(maps.Keys(binder.channels)) {
		if binder.channels[ch] != DeliveryReliable {
			binder.bound[ch] = true // Unreliable channels need no binding.
			continue
		}
		bind, err := readGameWebSocketFrame(conn, limits.MaxReliableMessageBytes+headerLen)
		if err != nil {
			link.Close(closeMalformed, "malformed BIND")
			return nil, nil, fmt.Errorf("reading BIND for channel %d: %w", ch, err)
		}
		if bind.Kind != kindBind || bind.Channel != ch || len(bind.Payload) != 0 {
			link.Close(closeMalformed, "invalid BIND")
			return nil, nil, fmt.Errorf("invalid BIND kind %d channel %d payload %d",
				bind.Kind, bind.Channel, len(bind.Payload))
		}
		if err := binder.Bind(ch); err != nil {
			link.Close(closeMalformed, "duplicate BIND")
			return nil, nil, err
		}
		if err := link.write(EncodeFrame(kindBound, ch, nil)); err != nil {
			return nil, nil, fmt.Errorf("writing BOUND for channel %d: %w", ch, err)
		}
	}
	conn.SetReadDeadline(time.Time{})
	return &Ready{
		Link:      link,
		Limits:    limits,
		SessionID: sessionID,
		Channels:  cfg.Channels,
		PlayerID:  playerID,
		Transport: "websocket",
	}, binder, nil
}

// ServeWebSocketGame runs the authenticated reference game over one WebSocket connection:
// the shared gameplay loop with every inbound DATA frame read from the one socket. A frame
// that is not DATA on a bound channel fails closed and ends the session.
func ServeWebSocketGame(
	ctx context.Context,
	conn *websocket.Conn,
	ready *Ready,
	binder *Binder,
	simulation *GameSimulation,
) error {
	gameCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	events := make(chan gameplayEvent, 64)
	errs := make(chan error, 1)
	go receiveWebSocketGameplay(gameCtx, conn, binder, ready.Limits.MaxReliableMessageBytes, events, errs)
	err := runGameplay(gameCtx, ready, simulation, events, errs)
	if err != nil && ctx.Err() == nil {
		// Tell the peer why before closing; a session that failed closed must not look like a
		// clean goodbye.
		ready.Link.Close(closeMalformed, "malformed game frame")
	}
	// Unblock the reader when the loop ends for any reason.
	_ = conn.Close()
	return err
}

func receiveWebSocketGameplay(
	ctx context.Context,
	conn *websocket.Conn,
	binder *Binder,
	maxMessage uint64,
	events chan<- gameplayEvent,
	errs chan<- error,
) {
	for {
		frame, err := readGameWebSocketFrame(conn, maxMessage+headerLen)
		if err != nil {
			errs <- err
			return
		}
		if frame.Kind != kindData {
			errs <- fmt.Errorf("gameplay message carries kind %d, want DATA", frame.Kind)
			return
		}
		if err := binder.CheckData(frame.Channel); err != nil {
			errs <- err
			return
		}
		select {
		case events <- gameplayEvent{channel: frame.Channel, payload: frame.Payload}:
		case <-ctx.Done():
			return
		}
	}
}
