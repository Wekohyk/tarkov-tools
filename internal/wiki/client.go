// Package wiki reads individual public task guides. It has no refresh loop:
// only a guide request or a browser loading its screenshot can start a fetch.
package wiki

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"golang.org/x/sync/singleflight"

	"tarkov-toolbox/internal/db"
)

const TTL = 24 * time.Hour

var (
	ErrUnknownTask  = errors.New("未找到该模式下的任务")
	ErrNoGuide      = errors.New("中英文 Wiki 暂无可用攻略")
	ErrUnavailable  = errors.New("暂时无法读取 Wiki，请稍后重试")
	ErrInvalidImage = errors.New("不支持的 Wiki 图片地址")
)

type Task struct {
	Name, English, Wiki string
}

type Section struct {
	Title string `json:"title"`
	HTML  string `json:"html"`
}

type Guide struct {
	Language     string    `json:"language"`
	FallbackUsed bool      `json:"fallbackUsed"`
	WikiURL      string    `json:"wikiUrl"`
	EnWikiURL    string    `json:"enWikiUrl"`
	PageTitle    string    `json:"pageTitle"`
	Sections     []Section `json:"sections"`
	Images       []string  `json:"images"`
	UpdatedAt    int64     `json:"updatedAt"`
	ExpiresAt    int64     `json:"expiresAt"`
	Cached       bool      `json:"cached"`
	Stale        bool      `json:"stale"`
	Warning      string    `json:"warning,omitempty"`
}

// Keep the lookup inputs so a cold start or a refresh of an expired guide
// doesn't depend on reloading the entire tarkov.dev catalog.
type record struct {
	Task  Task
	Guide Guide
}

type Lookup func(ctx context.Context, mode, id string, previous Task) (Task, error)

type Client struct {
	store               *db.Store
	lifetime            context.Context
	lookup              Lookup
	api, images         *http.Client
	guides, screenshots singleflight.Group
	now                 func() time.Time
}

func New(store *db.Store, lifetime context.Context, lookup Lookup) *Client {
	return &Client{
		store: store, lifetime: lifetime, lookup: lookup, now: time.Now,
		api:    &http.Client{Timeout: 10 * time.Second, CheckRedirect: noRedirects},
		images: imageClient(),
	}
}

func noRedirects(_ *http.Request, _ []*http.Request) error {
	return http.ErrUseLastResponse
}

func (c *Client) cached(ctx context.Context, mode, id string) (record, error) {
	b, updated, err := c.store.WikiGuide(ctx, mode, id)
	if err != nil || len(b) == 0 {
		return record{}, err
	}
	var r record
	if json.Unmarshal(b, &r) != nil || len(r.Guide.Sections) == 0 {
		return record{}, nil
	}
	for i, section := range r.Guide.Sections {
		r.Guide.Sections[i].HTML = legacyControls.Replace(section.HTML)
	}
	r.Guide.UpdatedAt = updated
	r.Guide.ExpiresAt = time.Unix(updated, 0).Add(TTL).Unix()
	r.Guide.Cached = true
	return r, nil
}

func (c *Client) Guide(ctx context.Context, mode, id string, refresh bool) (Guide, error) {
	// A normal read of a fresh row needn't wait for a manual refresh.
	if !refresh {
		r, err := c.cached(ctx, mode, id)
		if err != nil || c.now().Unix() < r.Guide.ExpiresAt {
			return r.Guide, err
		}
	}
	if err := ctx.Err(); err != nil {
		return Guide{}, err
	}
	value, err, _ := c.guides.Do(mode+"/"+id, func() (any, error) {
		// Another request may have completed between our first read and Do.
		// Use server lifetime so a closed drawer cannot cancel other readers.
		r, err := c.cached(c.lifetime, mode, id)
		if err != nil || (!refresh && c.now().Unix() < r.Guide.ExpiresAt) {
			return r.Guide, err
		}
		task, err := c.lookup(c.lifetime, mode, id, r.Task)
		var g Guide
		if err == nil {
			g, err = c.fetch(c.lifetime, task)
		}
		if err != nil {
			if !r.Guide.Cached {
				return nil, err
			}
			r.Guide.Stale = true
			r.Guide.Warning = "Wiki 攻略更新失败，当前显示上次缓存的版本，内容可能已过时。"
			return r.Guide, nil
		}
		now := c.now()
		g.UpdatedAt, g.ExpiresAt = now.Unix(), now.Add(TTL).Unix()
		payload, err := json.Marshal(record{task, g})
		if err != nil {
			return nil, err
		}
		return g, c.store.SaveWikiGuide(c.lifetime, mode, id, payload, g.UpdatedAt)
	})
	if err != nil {
		return Guide{}, err
	}
	return value.(Guide), nil
}
