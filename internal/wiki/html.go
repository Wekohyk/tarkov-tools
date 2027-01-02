package wiki

import (
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
)

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Namespace == "" && a.Key == key {
			return a.Val
		}
	}
	return ""
}

func skip(n *html.Node) bool {
	if n.Type != html.ElementNode {
		return n.Type != html.TextNode && n.Type != html.DocumentNode
	}
	if n.Namespace != "" || attr(n, "role") == "navigation" || attr(n, "aria-hidden") == "true" {
		return true
	}
	switch n.Data {
	case "head", "script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript",
		"audio", "video", "form", "input", "button", "nav", "aside", "footer", "link", "meta":
		return true
	}
	for _, a := range n.Attr {
		if a.Key == "hidden" {
			return true
		}
	}
	for class := range strings.FieldsSeq(strings.ToLower(attr(n, "class"))) {
		switch class {
		case "toc", "ambox", "infobox", "va-infobox", "reference", "references", "mw-references-wrap",
			"noprint", "mw-empty-elt", "ad", "ads", "advertisement", "stub", "magnify", "printfooter":
			return true
		}
		if strings.Contains(class, "navbox") || strings.HasPrefix(class, "mw-editsection") || strings.HasPrefix(class, "mw-cite-") ||
			strings.HasPrefix(class, "ad-") || strings.HasPrefix(class, "wikia-ad") || strings.HasPrefix(class, "fandom-ad") {
			return true
		}
	}
	return n.Data == "a" && strings.Contains(attr(n, "href"), "action=edit")
}

func textContent(n *html.Node) string {
	var b strings.Builder
	var read func(*html.Node)
	read = func(n *html.Node) {
		if skip(n) {
			return
		}
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		for child := range n.ChildNodes() {
			read(child)
		}
	}
	read(n)
	return strings.TrimSpace(b.String())
}

func guideTitle(title string) bool {
	switch strings.ToLower(strings.Join(strings.Fields(title), "")) {
	case "攻略", "指南", "任务攻略", "任务指南", "任务流程", "完成方法", "步骤", "任务步骤", "注意事项", "备注", "提示",
		"任務攻略", "任務指南", "步驟", "注意事項", "備註", "guide", "notes", "walkthrough", "tips", "strategy":
		return true
	}
	return false
}

type sectionBuilder struct {
	lang          string
	markup, prose strings.Builder
	images        []string
	hasScreenshot bool
}

func (b *sectionBuilder) substantive() bool {
	if b.hasScreenshot {
		return true
	}
	s := strings.ToLower(strings.Join(strings.Fields(b.prose.String()), ""))
	if utf8.RuneCountInString(s) < 80 {
		for _, stub := range []string{"待补充", "暂无内容", "暂无攻略", "待完善", "待翻译", "尚未编写", "尚无内容", "小作品", "underconstruction", "comingsoon", "thissectionisastub", "tobeadded"} {
			if strings.Contains(s, stub) {
				return false
			}
		}
	}
	// A short Chinese instruction can be as useful as a longer English one.
	weight := 0
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			weight += 3
		} else if unicode.IsLetter(r) || unicode.IsDigit(r) {
			weight++
		}
	}
	return weight >= 12
}

// Split only on actual headings, including MediaWiki's wrapped headings.
// Keep nested maps/steps within their parent until a peer section starts.
func extract(raw, lang string) ([]Section, []string) {
	root, err := html.Parse(strings.NewReader(raw))
	if err != nil {
		return nil, nil
	}
	var sections []Section
	images := []string{}
	seen := make(map[string]bool)
	var b *sectionBuilder
	var title string
	var level byte
	flush := func() {
		if b != nil && b.substantive() {
			sections = append(sections, Section{title, strings.TrimSpace(b.markup.String())})
			for _, src := range b.images {
				if !seen[src] {
					seen[src] = true
					images = append(images, src)
				}
			}
		}
		b = nil
	}
	var visit func(*html.Node)
	visit = func(n *html.Node) {
		if skip(n) {
			return
		}
		if n.Type == html.ElementNode && len(n.Data) == 2 && n.Data[0] == 'h' && n.Data[1] >= '1' && n.Data[1] <= '6' {
			name := strings.TrimSpace(strings.TrimSuffix(strings.TrimSuffix(textContent(n), "[edit]"), "[编辑]"))
			if b != nil && n.Data[1] > level {
				b.markup.WriteString("<h5>" + html.EscapeString(name) + "</h5>")
				return
			}
			flush()
			if guideTitle(name) {
				b, title, level = &sectionBuilder{lang: lang}, name, n.Data[1]
			}
			return
		}
		switch n.Data {
		case "", "html", "body", "div", "section", "article", "main":
			if n.Type == html.TextNode {
				break
			}
			for child := range n.ChildNodes() {
				visit(child)
			}
			return
		}
		if b != nil {
			b.write(n)
		}
	}
	visit(root)
	flush()
	return sections, images
}

func wikiLink(raw, lang string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.User != nil || u.Opaque != "" || strings.Contains(u.Path, "\\") {
		return ""
	}
	if u.Scheme == "" && u.Host == "" && strings.HasPrefix(u.Path, "/wiki/") && lang == "zh" {
		u.Path = "/zh" + u.Path
	}
	if u.Scheme == "" && u.Host == "" {
		u.Scheme, u.Host = "https", "escapefromtarkov.fandom.com"
	}
	if u.Scheme != "https" || u.Host != "escapefromtarkov.fandom.com" ||
		(!strings.HasPrefix(u.Path, "/wiki/") && !strings.HasPrefix(u.Path, "/zh/wiki/")) {
		return ""
	}
	return u.String()
}

func dimension(n *html.Node, name string) int {
	v, err := strconv.Atoi(attr(n, name))
	if err != nil || v < 1 || v > 16384 {
		return 0
	}
	return v
}

func imageSource(n *html.Node) string {
	for _, name := range []string{"data-src", "src"} {
		raw := strings.TrimSpace(attr(n, name))
		if strings.HasPrefix(raw, "//") {
			raw = "https:" + raw
		}
		u, ok := imageURL(raw)
		if !ok {
			continue
		}
		// Fandom transforms originals by adding resize instructions after
		// revision/latest. Retain the revision query and the original file.
		if base, suffix, found := strings.Cut(u.Path, "/revision/latest/"); found &&
			(strings.HasPrefix(suffix, "scale-to-") || strings.HasPrefix(suffix, "thumbnail/") || strings.HasPrefix(suffix, "smart/")) {
			u.Path, u.RawPath = base+"/revision/latest", ""
		}
		if strings.HasSuffix(strings.ToLower(strings.TrimSuffix(u.Path, "/revision/latest")), ".svg") {
			continue
		}
		return u.String()
	}
	return ""
}

func (b *sectionBuilder) image(n *html.Node) {
	src := imageSource(n)
	w, h := dimension(n, "width"), dimension(n, "height")
	if src == "" || (w == 1 && h == 1 && attr(n, "data-src") == "") {
		return
	}
	alt := strings.TrimSpace(attr(n, "alt"))
	if alt == "" {
		alt = "攻略配图"
	}
	b.images = append(b.images, src)
	b.hasScreenshot = b.hasScreenshot || w >= 180 || h >= 140
	fmt.Fprintf(&b.markup, imageStart+` aria-label="放大%s"><img loading="lazy" decoding="async" src="/api/wiki/image?url=%s" alt="%s"`, html.EscapeString(alt), url.QueryEscape(src), html.EscapeString(alt))
	if w > 1 && h > 1 {
		fmt.Fprintf(&b.markup, ` width="%d" height="%d"`, w, h)
	}
	b.markup.WriteString("></div>")
}

// Rebuild from a small set of inert tags. Never serialize upstream attributes,
// styles, raw text nodes, arbitrary URLs, or foreign namespaces to the browser.
func (b *sectionBuilder) write(n *html.Node) {
	if skip(n) {
		return
	}
	if n.Type == html.TextNode {
		if s := strings.TrimSpace(n.Data); s == "[edit]" || s == "[编辑]" {
			return
		}
		b.markup.WriteString(html.EscapeString(n.Data))
		b.prose.WriteString(n.Data)
		return
	}
	var start, end string
	switch n.Data {
	case "img":
		b.image(n)
		return
	case "br":
		b.markup.WriteString("<br>")
		return
	case "a":
		if href := wikiLink(attr(n, "href"), b.lang); href != "" {
			start, end = `<a href="`+html.EscapeString(href)+`" target="_blank" rel="noopener noreferrer">`, "</a>"
			for child := range n.ChildNodes() {
				if child.Type == html.ElementNode && child.Data == "img" {
					start, end = "", ""
				}
			}
		}
	case "p", "ul", "ol", "li", "dl", "dt", "dd", "strong", "b", "em", "i", "u", "small", "s", "sub", "sup", "code", "blockquote", "figure", "figcaption", "thead", "tbody", "tfoot", "tr", "td", "th", "caption":
		start, end = "<"+n.Data+">", "</"+n.Data+">"
		if n.Data == "ul" && slices.Contains(strings.Fields(attr(n, "class")), "gallery") {
			start = `<ul class="wiki-gallery">`
		}
		if n.Data == "li" && n.Parent.Data != "ol" && n.Parent.Data != "ul" {
			start, end = "", ""
		}
		if n.Data == "td" || n.Data == "th" {
			if span := dimension(n, "colspan"); span > 1 && span <= 32 {
				start = fmt.Sprintf(`<%s colspan="%d">`, n.Data, span)
			}
		}
	case "table":
		start, end = `<div class="wiki-table"><table>`, "</table></div>"
		for child := range n.Descendants() {
			if child.Type == html.ElementNode && (child.Data == "th" || child.Data == "td") {
				t := textContent(child)
				if t == "Related Quest Items" || t == "任务相关物品" {
					// An item checklist or its icon alone is not a walkthrough.
					table := &sectionBuilder{lang: b.lang}
					for row := range n.ChildNodes() {
						table.write(row)
					}
					b.images = append(b.images, table.images...)
					b.markup.WriteString(collapseStart + t + collapseBody + start + table.markup.String() + end + "</div></div>")
					return
				}
				break
			}
		}
	case "div":
		if slices.Contains(strings.Fields(attr(n, "class")), "gallerytext") {
			start, end = "<small>", "</small>"
		}
	}
	b.markup.WriteString(start)
	for child := range n.ChildNodes() {
		b.write(child)
	}
	b.markup.WriteString(end)
}

const (
	collapseStart = `<div class="wiki-collapse" data-wiki-collapse><div class="wiki-collapse-trigger" role="button" tabindex="0" aria-expanded="false">`
	collapseBody  = `</div><div class="wiki-collapse-body" hidden>`
	imageStart    = `<div class="wiki-image" role="button" tabindex="0"`
)

// Upgrade existing allowlisted guide rows even when the Wiki is offline.
var legacyControls = strings.NewReplacer(
	`<details><summary>`, collapseStart,
	`</summary>`, collapseBody,
	`</details>`, "</div></div>",
	`<button type="button" class="wiki-image"`, imageStart,
	`</button>`, "</div>",
)
