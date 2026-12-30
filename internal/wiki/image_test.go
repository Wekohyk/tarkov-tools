package wiki

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"net/http"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const goodImage = "https://static.wikia.nocookie.net/world/images/Map.png/revision/latest?cb=123"

func TestImageURLFilter(t *testing.T) {
	for _, raw := range []string{"", "javascript:alert(1)", "http://static.wikia.nocookie.net/map.png", "https://localhost/a", "https://127.0.0.1/map", "https://[::1]/",
		"https://169.254.169.254/meta", "https://192.168.1.1/", "https://static.wikia.nocookie.net.evil.com/a", "https://fandom.com/a",
		"https://evilfandom.com/", "https://.fandom.com/", "https://a..fandom.com/", "https://evil.com@a.fandom.com/", "https://a.fandom.com@localhost/",
		"https://a.fandom.com:8443/", "https://a.fandom.com:/", "https://foo.fandom.com./", "//a.fandom.com/x", "https://a.fandom.com/#fragment", goodImage + strings.Repeat("x", 4096)} {
		if _, ok := imageURL(raw); ok {
			t.Errorf("allowed invalid URL %.90q", raw)
		}
	}
	for _, raw := range []string{goodImage, "https://escapefromtarkov.fandom.com/wiki/a.png", "https://images.en.fandom.com:443/abc", "https://STATIC.WIKIA.NOCOOKIE.NET/image"} {
		if _, ok := imageURL(raw); !ok {
			t.Errorf("blocked %s", raw)
		}
	}
}

func TestImageTransportRejectsInternalAddresses(t *testing.T) {
	for _, ip := range []string{"0.0.0.0", "0.1.2.3", "10.0.0.1", "100.64.1.1", "127.0.0.1", "169.254.169.254", "172.17.0.1", "192.168.5.6", "198.18.1.2", "224.0.0.4", "240.0.0.1", "::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1", "64:ff9b::7f00:1", "fe80::1", "fc00::1", "2001:db8::1", "2002:7f00:1::1"} {
		addr := netip.MustParseAddr(ip)
		if safeIP(addr) || cdnTunnel("user.fandom.com", addr) {
			t.Errorf("accepted address %s", ip)
		}
	}
	for _, ip := range []string{"1.1.1.1", "2606:4700:4700::1111"} {
		if !safeIP(netip.MustParseAddr(ip)) {
			t.Errorf("blocked public IP %s", ip)
		}
	}
	conn, err := dialImage(t.Context(), "tcp", "127.0.0.1:443")
	if conn != nil {
		conn.Close()
	}
	if !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("loopback was not stopped before connect: %v", err)
	}
}

func tinyPNG(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestImageProxyCache(t *testing.T) {
	payload := tinyPNG(t)
	var calls atomic.Int32
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected guide request") })
	c.images.Transport = localTransport(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "image/png")
		w.Write(payload)
	})
	now := time.Unix(1800000000, 0)
	c.now = func() time.Time { return now }
	for _, tc := range []struct {
		delta time.Duration
		want  int32
	}{{0, 1}, {24*time.Hour - time.Second, 1}, {time.Second, 2}} {
		now = now.Add(tc.delta)
		img, err := c.Image(t.Context(), goodImage)
		if err != nil || img.MediaType != "image/png" || !bytes.Equal(img.Payload, payload) || calls.Load() != tc.want {
			t.Fatalf("image: %v calls=%d", err, calls.Load())
		}
	}
}

func TestImageProxyRejectsUnsafeResponses(t *testing.T) {
	payload := tinyPNG(t)
	for _, name := range []string{"redirect", "mismatch", "html", "svg", "too large", "chunked too large"} {
		t.Run(name, func(t *testing.T) {
			c := newClient(t, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected guide request") })
			var calls atomic.Int32
			c.images.Transport = localTransport(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.Header().Set("Content-Type", "image/png")
				switch name {
				case "redirect":
					http.Redirect(w, r, "https://127.0.0.1/private", http.StatusFound)
				case "mismatch":
					w.Write([]byte("<html>not a PNG</html>"))
				case "html":
					w.Header().Set("Content-Type", "text/html")
					w.Write(payload)
				case "svg":
					w.Header().Set("Content-Type", "image/svg+xml")
					w.Write([]byte("<svg onload='alert(1)'/>"))
				case "too large":
					w.Header().Set("Content-Length", "8388609")
					w.WriteHeader(200)
				case "chunked too large":
					w.(http.Flusher).Flush()
					w.Write(payload)
					w.Write(make([]byte, maxImage))
				}
			})
			_, err := c.Image(t.Context(), goodImage)
			cached, queryErr := c.store.WikiImage(t.Context(), goodImage, 0)
			if !errors.Is(err, ErrUnavailable) || queryErr != nil || len(cached.Payload) > 0 || calls.Load() != 1 {
				t.Fatalf("err=%v cached=%v calls=%d", err, cached, calls.Load())
			}
		})
	}
}

func TestNoImageUpstreamOnCanceledOrInvalidRequest(t *testing.T) {
	c := newClient(t, func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected request") })
	c.images.Transport = transportFunc(func(r *http.Request) (*http.Response, error) { t.Error("network called"); return nil, ErrUnavailable })
	if _, err := c.Image(t.Context(), "https://127.0.0.1/"); !errors.Is(err, ErrInvalidImage) {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.Image(ctx, goodImage); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
