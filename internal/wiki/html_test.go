package wiki

import (
	"net/url"
	"strings"
	"testing"
)

func TestSanitizeWalkthrough(t *testing.T) {
	const input = `<div class="mw-parser-output"><div class="toc"><h2>Guide</h2>unrelated table of contents</div>
	<h2>Objectives</h2>unrelated objectives
	<div class="mw-heading"><h2><span class="mw-headline">Guide</span><span class="mw-editsection">[edit]</span></h2></div>
	<p id="test" style="background:url(bad)" onclick="bad()">Head to <a href="/wiki/Customs#Dorms" onclick="bad()">Customs</a> and find the key.</p>
	<script>bad()</script><style>bad()</style><iframe srcdoc="bad">bad</iframe><svg><script>bad()</script></svg>
	<math><mtext>bad</mtext></math><form><input value="bad"></form><span hidden>bad</span>
	<a href="java&#x73;cript:bad()">no URL</a><a href="data:text/html,bad">no URL</a><a href="//bad.example/wiki/test">no URL</a>
	<a href="/wiki/Customs?action=edit">[edit]</a><span class="mw-editsection">[edit]</span>
	<table class="navbox va-navbox-border"><tr><td>bad</td></tr></table><div class="ad-slot">bad</div>
	<h3>Route &amp; map</h3><ul class="gallery mw-gallery-packed"><li class="gallerybox"><div class="thumb">
	<a href="https://static.wikia.nocookie.net/map.png"><img src="data:image/gif;base64,tiny" onerror="bad()" alt="Dorms &amp; truck"
	data-src="https://static.wikia.nocookie.net/wiki/images/Map.png/revision/latest/scale-to-width-down/450?cb=123&amp;lang=en" width="300" height="169"></a>
	</div><div class="gallerytext">Dorms location</div></li></ul>
	<img src="https://bad.example/track.png"><img src="https://static.wikia.nocookie.net/tiny.gif" width="1" height="1">
	<img src="https://static.wikia.nocookie.net/identify.svg/revision/latest">
	<img src="//images.fandom.com/map.png" width="1" height="1" data-src="https://images.fandom.com/full.png">
	<p>&lt;img src=x&gt;</p><h2>Rewards</h2>unrelated rewards</div>`
	sections, images := extract(input, "en")
	if len(sections) != 1 || sections[0].Title != "Guide" {
		t.Fatalf("unexpected sections: %#v", sections)
	}
	body := sections[0].HTML
	for _, bad := range []string{"unrelated", "[edit]", "javascript:", "data:", "bad", "<button", "<details", "<summary", " title=", "<svg", "<math", "<script", "<style", "<iframe", "onerror", "onclick", "style=", "data-src", "navbox", "scale-to-width", "tiny.gif", "<img src=x>", "src=\"https:"} {
		if strings.Contains(body, bad) {
			t.Errorf("%q survived sanitization: %s", bad, body)
		}
	}
	first := "https://static.wikia.nocookie.net/wiki/images/Map.png/revision/latest?cb=123&lang=en"
	if len(images) != 2 || images[0] != first || images[1] != "https://images.fandom.com/full.png" {
		t.Fatalf("wrong image URLs: %v", images)
	}
	for _, want := range []string{`href="https://escapefromtarkov.fandom.com/wiki/Customs#Dorms" target="_blank" rel="noopener noreferrer"`, `<h5>Route &amp; map</h5>`, `<ul class="wiki-gallery">`, `<div class="wiki-image" role="button" tabindex="0"`, `src="/api/wiki/image?url=` + url.QueryEscape(first), `alt="Dorms &amp; truck"`, `<small>Dorms location</small>`, `&lt;img src=x&gt;`} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q in %s", want, body)
		}
	}
}

func TestLocalizedRelativeLinks(t *testing.T) {
	for _, tc := range []struct{ raw, lang, want string }{
		{"/wiki/Room_205", "zh", origin + "/zh/wiki/Room_205"},
		{"/zh/wiki/Room_205", "zh", origin + "/zh/wiki/Room_205"},
		{"/wiki/Room_205", "en", origin + "/wiki/Room_205"},
		{"https://escapefromtarkov.fandom.com/wiki/Room_205", "zh", origin + "/wiki/Room_205"},
		{"https://user@escapefromtarkov.fandom.com/wiki/Room", "zh", ""},
		{"javascript:alert(1)", "zh", ""},
		{"//other.example/wiki/Room", "zh", ""},
	} {
		if got := wikiLink(tc.raw, tc.lang); got != tc.want {
			t.Errorf("%q %s: got %q, want %q", tc.raw, tc.lang, got, tc.want)
		}
	}
}

func TestEmptySectionsCannotContributeImages(t *testing.T) {
	s, images := extract(`<h2>指南</h2><p>暂无攻略</p><img src="https://static.wikia.nocookie.net/icon.png" width="64" height="64"><h2>完成方法</h2><ol><li>打开房门</li><li>带回文件</li></ol>`, "zh")
	if len(s) != 1 || s[0].Title != "完成方法" || len(images) != 0 {
		t.Fatalf("got %+v %v", s, images)
	}
}

func TestEnglishTitle(t *testing.T) {
	for raw, want := range map[string]string{
		origin + "/wiki/A%26B_-_Part_1?x=1#Notes": "A&B - Part 1",
		origin + "/wiki/Category%3AExample":       "Category:Example",
		origin + "/wiki/":                         "From name", "": "From name", "https://invalid/%": "From name",
	} {
		if title := englishTitle(Task{English: "From name", Wiki: raw}); title != want {
			t.Errorf("%s => %s", raw, title)
		}
	}
}

func TestRelatedItemsCollapse(t *testing.T) {
	sections, _ := extract(`<h2>Guide</h2><p>Visit the checkpoint and retrieve the key.</p><table><tr><th>Related Quest Items</th></tr><tr><td>Key</td></tr></table>`, "en")
	if len(sections) != 1 || !strings.Contains(sections[0].HTML, `<div class="wiki-collapse" data-wiki-collapse><div class="wiki-collapse-trigger" role="button" tabindex="0" aria-expanded="false">Related Quest Items</div><div class="wiki-collapse-body" hidden>`) || !strings.Contains(sections[0].HTML, "<td>Key</td>") {
		t.Fatalf("unexpected collapse: %+v", sections)
	}
}

func TestLegacyWikiControls(t *testing.T) {
	old := `<details><summary>任务相关物品</summary><button type="button" class="wiki-image" aria-label="放大"><img alt="地图"></button></details>`
	want := collapseStart + "任务相关物品" + collapseBody + imageStart + ` aria-label="放大"><img alt="地图"></div></div></div>`
	if got := legacyControls.Replace(old); got != want || legacyControls.Replace(got) != want {
		t.Fatalf("unexpected upgraded markup: %s", got)
	}
}
