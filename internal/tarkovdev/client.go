package tarkovdev

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"tarkov-toolbox/internal/db"
)

const (
	cacheSchemaVersion = 3
	BaseURL            = "https://json.tarkov.dev"
	TTL                = 12 * time.Hour
	maxSize            = 48 << 20
)

type Client struct {
	store *db.Store
	http  *http.Client
	base  string
	slots chan struct{}
	delay time.Duration
	now   func() time.Time
}

func New(store *db.Store, base string, transport *http.Client) *Client {
	if base == "" {
		base = BaseURL
	}
	if transport == nil {
		// Keep Go's proxy, TLS verification, connection reuse and transparent
		// gzip support. Large responses need time beyond the TLS handshake.
		transport = &http.Client{Timeout: time.Minute}
		if baseTransport, ok := http.DefaultTransport.(*http.Transport); ok {
			tr := baseTransport.Clone()
			tr.TLSHandshakeTimeout = 20 * time.Second
			tr.ResponseHeaderTimeout = 30 * time.Second
			transport.Transport = tr
		}
	}
	return &Client{store, transport, strings.TrimRight(base, "/"), make(chan struct{}, 2), 250 * time.Millisecond, time.Now}
}

type resource struct {
	key    string
	decode func([]byte, *int) ([]byte, error)
}

// Decode into a temporary value. A broken upstream response cannot partially
// overwrite a working snapshot, even if only its last field is malformed.
func bind[T any](key string, target *T, valid func(T) bool) resource {
	return resource{key, func(body []byte, cachedSchema *int) ([]byte, error) {
		var wire struct {
			Schema int `json:"schema"`
			Data   T   `json:"data"`
		}
		if err := json.Unmarshal(body, &wire); err != nil {
			return nil, err
		}
		if !valid(wire.Data) {
			return nil, errors.New("missing resource data")
		}
		*target = wire.Data
		if cachedSchema != nil {
			*cachedSchema = wire.Schema
			return nil, nil
		}
		wire.Schema = cacheSchemaVersion
		return json.Marshal(wire)
	}}
}

func resources(mode string, d *Data) []resource {
	p := mode + "/"
	out := []resource{
		bind(p+"items", &d.Items, func(x Items) bool { return len(x.Items) > 0 }),
		bind(p+"tasks", &d.Tasks, func(x Tasks) bool { return len(x.Tasks) > 0 }),
		bind(p+"maps", &d.Maps, func(x Maps) bool { return len(x.Maps) > 0 }),
		bind(p+"hideout", &d.Hideout, func(x map[string]Station) bool { return len(x) > 0 }),
		bind(p+"crafts", &d.Crafts, func(x []Craft) bool { return len(x) > 0 }),
		bind("regular/traders", &d.Traders, func(x map[string]Trader) bool { return len(x) > 0 }),
	}
	translated := func(x map[string]string) bool { return x != nil }
	for _, pair := range []struct {
		key string
		t   *Translations
	}{
		{p + "items", &d.ItemText}, {p + "tasks", &d.TaskText}, {p + "maps", &d.MapText},
		{p + "hideout", &d.StationText}, {"regular/traders", &d.TraderText},
	} {
		out = append(out, bind(pair.key+"_zh", &pair.t.ZH, translated), bind(pair.key+"_en", &pair.t.EN, translated))
	}
	return out
}

// Load tolerates partial outages. Missing resources are reported separately
// from expired records that can still be read locally.
func (c *Client) Load(ctx context.Context, mode string, refresh bool) (*Data, error) {
	if !db.ValidMode(mode) {
		return nil, db.ErrInvalid
	}
	d := &Data{Updated: map[string]int64{}, Missing: []string{}, Stale: []string{}, Issues: map[string]string{}}
	// All resources share two request slots. Bound the entire batch as well
	// as individual requests so a slow network cannot serially exhaust every retry.
	batch, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, r := range resources(mode, d) {
		wg.Go(func() {
			stamp, stale, err := c.loadOne(batch, r, refresh)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				d.Issues[r.key] = failureReason(err)
				if !stale {
					d.Missing = append(d.Missing, r.key)
					return
				}
				d.Stale = append(d.Stale, r.key)
			}
			d.Updated[r.key] = stamp
		})
	}
	wg.Wait()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	slices.Sort(d.Stale)
	slices.Sort(d.Missing)
	for key, reason := range d.Issues {
		log.Printf("json.tarkov.dev/%s: %s", key, reason)
	}
	// Translations, traders and raw craft IDs alone cannot populate a page.
	if len(d.Items.Items)+len(d.Tasks.Tasks)+len(d.Maps.Maps)+len(d.Hideout) == 0 {
		return nil, &UnavailableError{mode + "/items", d.Issues[mode+"/items"]}
	}
	return d, nil
}

// UnavailableError contains only a known resource path and a safe description.
// Transport errors can include private proxy URLs or credentials.
type UnavailableError struct{ Resource, Reason string }

func (e *UnavailableError) Error() string {
	return fmt.Sprintf("无法加载 json.tarkov.dev/%s，%s", e.Resource, e.Reason)
}

type resourceProblem string

func (p resourceProblem) Error() string { return string(p) }

func failureReason(err error) string {
	var problem resourceProblem
	var op *net.OpError
	var dns *net.DNSError
	var cert *tls.CertificateVerificationError
	var network net.Error
	switch {
	case errors.As(err, &problem):
		return string(problem)
	case errors.As(err, &op) && op.Op == "proxyconnect":
		return "无法连接代理，请检查 HTTPS_PROXY 地址和代理服务"
	case errors.As(err, &dns):
		return "域名解析失败，请检查 DNS 或代理"
	case errors.As(err, &cert):
		return "TLS 证书验证失败，请检查系统时间和代理证书"
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout():
		return "请求超时，请检查网络或代理后重试"
	case errors.Is(err, io.ErrUnexpectedEOF):
		return "下载中断，请检查网络后重试"
	default:
		return "连接失败，请检查网络或代理后重试"
	}
}

// A stale result includes the refresh error so callers can explain the fallback.
func (c *Client) loadOne(ctx context.Context, r resource, refresh bool) (int64, bool, error) {
	cached, err := c.store.Cache(ctx, r.key)
	if err != nil {
		return 0, false, resourceProblem("无法读取本机缓存，请检查数据库权限")
	}
	if len(cached.Payload) > 0 {
		var version int
		if _, err = r.decode(cached.Payload, &version); err != nil {
			cached = db.CacheEntry{}
		} else if version < cacheSchemaVersion {
			cached.ETag = ""
		} else if !refresh && c.now().Sub(time.Unix(cached.UpdatedAt, 0)) < TTL {
			return cached.UpdatedAt, false, nil
		}
	}
	if !refresh && len(cached.Payload) > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
	}
attempts:
	for attempt := 0; attempt < 4; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				err = ctx.Err()
				break attempts
			case <-time.After(c.delay << (attempt - 1)):
			}
		}
		var entry db.CacheEntry
		var retry bool
		entry, retry, err = c.fetch(ctx, r, cached)
		if err == nil {
			if err = c.store.SaveCache(ctx, r.key, entry); err != nil {
				return 0, false, resourceProblem("无法保存本机缓存，请检查磁盘空间和数据库权限")
			}
			return entry.UpdatedAt, false, nil
		}
		if !retry {
			break
		}
	}
	if len(cached.Payload) > 0 {
		return cached.UpdatedAt, true, err
	}
	return 0, false, err
}

func (c *Client) fetch(ctx context.Context, r resource, cached db.CacheEntry) (db.CacheEntry, bool, error) {
	var empty db.CacheEntry
	select {
	case c.slots <- struct{}{}:
		defer func() { <-c.slots }()
	case <-ctx.Done():
		return empty, false, ctx.Err()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/"+r.key, nil)
	if err != nil {
		return empty, false, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Tarkov-Toolbox/1.0")
	if cached.ETag != "" {
		req.Header.Set("If-None-Match", cached.ETag)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return empty, true, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified && cached.ETag != "" && len(cached.Payload) > 0 {
		cached.UpdatedAt = c.now().Unix()
		return cached, false, nil
	}
	if resp.StatusCode != http.StatusOK {
		retry := resp.StatusCode >= 500 || resp.StatusCode == 429 || resp.StatusCode == 408
		hint := "请检查网络或代理"
		if resp.StatusCode == http.StatusTooManyRequests {
			hint = "请求过于频繁，请稍后再试"
		} else if retry {
			hint = "公开数据服务暂不可用，请稍后重试"
		}
		return empty, retry, resourceProblem(fmt.Sprintf("上游返回 HTTP %d，%s", resp.StatusCode, hint))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if err != nil {
		return empty, true, err
	}
	if len(body) > maxSize {
		return empty, false, resourceProblem("公开数据超出大小限制，请检查工具箱版本")
	}
	payload, err := r.decode(body, nil)
	if err != nil {
		var syntax *json.SyntaxError
		if errors.As(err, &syntax) {
			return empty, true, resourceProblem("响应不是有效 JSON，请检查代理或稍后重试")
		}
		return empty, true, resourceProblem("公开数据格式不匹配，请检查工具箱版本")
	}
	return db.CacheEntry{ETag: resp.Header.Get("ETag"), Payload: payload, UpdatedAt: c.now().Unix()}, false, nil
}
