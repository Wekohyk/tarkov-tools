package wiki

import (
	"context"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"syscall"
	"time"

	"tarkov-toolbox/internal/db"
)

const (
	maxImage = 8 << 20
	imageCDN = "static.wikia.nocookie.net"
)

var fandomHost = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+fandom\.com$`)
var benchmark = netip.MustParsePrefix("198.18.0.0/15")
var publicIPv6 = netip.MustParsePrefix("2000::/3")

func imageURL(raw string) (*url.URL, bool) {
	if len(raw) > 4096 || strings.ContainsAny(raw, "\\\r\n#") {
		return nil, false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return nil, false
	}
	host := strings.ToLower(u.Hostname())
	if len(host) > 253 || (host != imageCDN && !fandomHost.MatchString(host)) {
		return nil, false
	}
	if !strings.EqualFold(u.Host, host) && !strings.EqualFold(u.Host, host+":443") {
		return nil, false
	}
	u.Host = host
	return u, true
}

var blockedNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	benchmark, netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20"),
}

func safeIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !publicIPv6.Contains(ip)) {
		return false
	}
	for _, prefix := range blockedNetworks {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

// Some system tunnels assign synthetic DNS addresses in the benchmarking
// range. Accept these only for the fixed, TLS-verified CDN, never for a
// caller-selected Fandom subdomain or a redirect.
func cdnTunnel(host string, ip netip.Addr) bool {
	if host != imageCDN || !benchmark.Contains(ip) {
		return false
	}
	interfaces, _ := net.Interfaces()
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagPointToPoint == 0 {
			continue
		}
		addrs, _ := iface.Addrs()
		for _, addr := range addrs {
			prefix, err := netip.ParsePrefix(addr.String())
			if err == nil && benchmark.Contains(prefix.Addr()) && prefix.Addr() != ip && prefix.Contains(ip) {
				return true
			}
		}
	}
	return false
}

func dialImage(ctx context.Context, network, address string) (net.Conn, error) {
	// Check each actual socket address after resolution, immediately before
	// connect. Never re-resolve a validated name or delegate DNS to a proxy.
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return nil, ErrInvalidImage
	}
	dialer := net.Dialer{Timeout: 8 * time.Second, ControlContext: func(_ context.Context, _, address string, _ syscall.RawConn) error {
		addr, err := netip.ParseAddrPort(address)
		if err != nil || addr.Port() != 443 || !(safeIP(addr.Addr()) || cdnTunnel(host, addr.Addr())) {
			return ErrInvalidImage
		}
		return nil
	}}
	return dialer.DialContext(ctx, network, address)
}

func imageClient() *http.Client {
	return &http.Client{
		Timeout: 20 * time.Second, CheckRedirect: noRedirects,
		Transport: &http.Transport{
			DialContext: dialImage, TLSHandshakeTimeout: 8 * time.Second,
			IdleConnTimeout: 60 * time.Second, MaxConnsPerHost: 4, ForceAttemptHTTP2: true,
		},
	}
}

func (c *Client) Image(ctx context.Context, raw string) (db.WikiImage, error) {
	u, ok := imageURL(raw)
	if !ok {
		return db.WikiImage{}, ErrInvalidImage
	}
	if err := ctx.Err(); err != nil {
		return db.WikiImage{}, err
	}
	key := u.String()
	value, err, _ := c.screenshots.Do(key, func() (any, error) {
		img, err := c.store.WikiImage(c.lifetime, key, c.now().Add(-TTL).Unix())
		if err != nil || len(img.Payload) > 0 {
			return img, err
		}
		img, err = c.download(c.lifetime, key)
		if err != nil {
			return nil, err
		}
		now := c.now()
		return img, c.store.SaveWikiImage(c.lifetime, key, img, now.Unix(), now.Add(-TTL).Unix())
	})
	if err != nil {
		return db.WikiImage{}, err
	}
	return value.(db.WikiImage), nil
}

func (c *Client) download(ctx context.Context, key string) (db.WikiImage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, key, nil)
	if err != nil {
		return db.WikiImage{}, ErrInvalidImage
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "image/webp,image/png,image/jpeg,image/gif")
	resp, err := c.images.Do(req)
	if err != nil {
		return db.WikiImage{}, ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxImage {
		return db.WikiImage{}, ErrUnavailable
	}
	// Only inert raster formats may be served from the application's origin.
	media, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || (media != "image/webp" && media != "image/png" && media != "image/jpeg" && media != "image/gif") {
		return db.WikiImage{}, ErrUnavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxImage+1))
	if err != nil || len(body) > maxImage || http.DetectContentType(body) != media {
		return db.WikiImage{}, ErrUnavailable
	}
	return db.WikiImage{MediaType: media, Payload: body}, nil
}
