package wiki

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
)

const (
	origin    = "https://escapefromtarkov.fandom.com"
	userAgent = "Tarkov-Toolbox/1.0 (read-only task guides)"
	maxPage   = 4 << 20
)

func site(lang string) string {
	if lang == "zh" {
		return origin + "/zh"
	}
	return origin
}

func pageURL(lang, title string) string {
	return site(lang) + "/wiki/" + url.PathEscape(strings.ReplaceAll(title, " ", "_"))
}

func englishTitle(t Task) string {
	// Use only the title. No address from the catalog or a language link is
	// ever used as the destination of a MediaWiki API request.
	if u, err := url.Parse(t.Wiki); err == nil {
		if _, name, ok := strings.Cut(u.Path, "/wiki/"); ok {
			if title := strings.TrimSpace(strings.ReplaceAll(name, "_", " ")); title != "" {
				return title
			}
		}
	}
	return strings.TrimSpace(t.English)
}

type page struct {
	Title     string
	Text      string
	LangLinks []struct{ Lang, Title string }
}

func (c *Client) parse(ctx context.Context, lang, title string) (page, error) {
	if title == "" || len(title) > 1024 {
		return page{}, ErrNoGuide
	}
	prop := "text"
	if lang == "en" {
		prop += "|langlinks"
	}
	q := url.Values{
		"action": {"parse"}, "page": {title}, "prop": {prop}, "redirects": {"1"},
		"format": {"json"}, "formatversion": {"2"}, "disableeditsection": {"1"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, site(lang)+"/api.php?"+q.Encode(), nil)
	if err != nil {
		return page{}, ErrUnavailable
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", userAgent)
	resp, err := c.api.Do(req)
	if err != nil {
		return page{}, ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return page{}, ErrUnavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxPage+1))
	var response struct {
		Parse page
		Error struct{ Code string }
	}
	if err != nil || len(body) > maxPage || json.Unmarshal(body, &response) != nil {
		return page{}, ErrUnavailable
	}
	switch response.Error.Code {
	case "missingtitle", "invalidtitle", "nosuchpageid":
		return page{}, ErrNoGuide
	case "":
		if response.Parse.Title != "" {
			return response.Parse, nil
		}
	}
	return page{}, ErrUnavailable
}

func (p page) guide(lang, english string) (Guide, error) {
	g := Guide{
		Language: lang, FallbackUsed: lang == "en", PageTitle: p.Title,
		WikiURL: pageURL(lang, p.Title), EnWikiURL: pageURL("en", english),
	}
	g.Sections, g.Images = extract(p.Text, lang)
	if len(g.Sections) == 0 {
		return Guide{}, ErrNoGuide
	}
	return g, nil
}

func (c *Client) fetch(ctx context.Context, task Task) (Guide, error) {
	english := englishTitle(task)
	zh := strings.TrimSpace(task.Name)
	// A zh langlink isn't always present. A direct hit costs one request.
	// On a miss, ask for links with the English HTML, not a separate query.
	tryChinese := func(title string) (Guide, error) {
		p, err := c.parse(ctx, "zh", title)
		if err != nil {
			return Guide{}, err
		}
		return p.guide("zh", english)
	}
	g, zhErr := tryChinese(zh)
	if zhErr == nil {
		return g, nil
	}
	en, err := c.parse(ctx, "en", english)
	if err == nil {
		english = en.Title
		if zhErr == ErrNoGuide {
			for _, link := range en.LangLinks {
				if link.Lang == "zh" && link.Title != "" && link.Title != zh {
					g, zhErr = tryChinese(link.Title)
					if zhErr == nil {
						return g, nil
					}
					break
				}
			}
		}
		g, err = en.guide("en", english)
	}
	if err != nil && zhErr == ErrUnavailable {
		return Guide{}, ErrUnavailable
	}
	return g, err
}
