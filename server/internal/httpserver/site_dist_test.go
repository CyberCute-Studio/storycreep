//go:build webdist

package httpserver

import (
	"bytes"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"testing"

	"github.com/CyberCute-Studio/storycreep/server/internal/webassets"
)

// TestSiteOfBundle checks the public site's build that the binary embeds, as
// the server serves it with the site on (PRD FR-PUB-01 AC3): every page at
// its path, every other file at its name, each with the server's public URL
// in place of the origin that the build writes, which no response holds any
// more, and none under /app/ or /api/. CI runs it once it has built the web
// app and the site (.github/workflows/ci.yml).
//
// Verifies: FR-PUB-01/AC3
func TestSiteOfBundle(t *testing.T) {
	if !webassets.SiteBundled() {
		t.Fatal("the binary embeds the site's placeholder: build web/site first (pnpm --filter @storycreep/site build)")
	}
	site := webassets.Site()
	m := siteMux(site, true)
	pages := 0
	err := fs.WalkDir(site, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		route := sitePath(name)
		status := http.StatusOK
		switch {
		case name == siteHome:
			route = "/"
		case name == siteNotFound:
			route, status = "/no-such-page", http.StatusNotFound
		case path.Base(name) == siteNotFound:
			// A language's not-found page, under its directory.
			route, status = "/"+path.Dir(name)+"/no-such-page", http.StatusNotFound
		}
		res := do(m, http.MethodGet, route, nil)
		if res.status != status {
			t.Errorf("GET %s, for %s: status %d, want %d", route, name, res.status, status)
			return nil
		}
		if path.Ext(name) == ".html" {
			pages++
		}
		if bytes.Contains(res.body, []byte(sitePlaceholderOrigin)) {
			t.Errorf("GET %s: the answer still names %s", route, sitePlaceholderOrigin)
		}
		if originTypes[path.Ext(name)] && !strings.HasPrefix(name, siteAssets) {
			want := withTestOrigin(t, site, name)
			if string(res.body) != want {
				t.Errorf("GET %s: not %s with the server's public URL", route, name)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if pages < 2 {
		t.Errorf("the site has %d pages", pages)
	}
	robots := string(do(m, http.MethodGet, "/robots.txt", nil).body)
	if !strings.Contains(robots, "Sitemap: "+testOrigin+"/sitemap.xml") || !strings.Contains(robots, "Disallow: /app/") {
		t.Errorf("robots.txt does not keep crawlers out of the tool, or does not name the sitemap:\n%s", robots)
	}
	// The changelog's Atom feed in each language, whose ids and links name
	// the server's public URL (PRD FR-PUB-09).
	feeds := []string{"/changelog.atom"}
	for _, lang := range siteLanguages {
		feeds = append(feeds, "/"+lang+"/changelog.atom")
	}
	for _, route := range feeds {
		res := do(m, http.MethodGet, route, nil)
		if res.status != http.StatusOK || res.header.Get("Content-Type") != "application/atom+xml; charset=utf-8" ||
			!strings.Contains(string(res.body), "<id>"+testOrigin+route+"</id>") {
			t.Errorf("GET %s: status %d, Content-Type %q; want 200, Atom's type, and the feed's id at the server's public URL",
				route, res.status, res.header.Get("Content-Type"))
		}
	}
	if home := string(do(m, http.MethodGet, "/", nil).body); !strings.Contains(home,
		`<link rel="canonical" href="`+testOrigin+`/">`) {
		t.Errorf("the home page's canonical URL is not the server's public URL")
	}

	// The documentation, its search page with the policy that lets it run
	// Pagefind's WebAssembly, and the search's index, which the page reads
	// (PRD FR-PUB-06).
	if _, err := fs.Stat(site, siteSearch); err != nil {
		t.Errorf("the site has no search page, %s: %v", siteSearch, err)
	}
	for _, route := range []string{"/docs/search", "/cs/docs/search"} {
		search := do(m, http.MethodGet, route, nil)
		if search.status != http.StatusOK || search.header.Get("Content-Security-Policy") != searchPolicy {
			t.Errorf("GET %s: status %d, Content-Security-Policy %q; want 200 and %q", route, search.status,
				search.header.Get("Content-Security-Policy"), searchPolicy)
		}
	}
	// The site in each other language (PRD FR-PUB-08), with its not-found
	// page under its directory.
	for _, lang := range siteLanguages {
		for _, route := range []string{"/" + lang, "/" + lang + "/docs", "/" + lang + "/docs/getting-started"} {
			if res := do(m, http.MethodGet, route, nil); res.status != http.StatusOK {
				t.Errorf("GET %s: status %d, want 200", route, res.status)
			}
		}
		res := do(m, http.MethodGet, "/"+lang+"/no-such-page", nil)
		want, err := fs.ReadFile(site, lang+"/"+siteNotFound)
		if err != nil {
			t.Fatal(err)
		}
		if res.status != http.StatusNotFound || string(res.body) != strings.ReplaceAll(string(want), sitePlaceholderOrigin, testOrigin) {
			t.Errorf("GET /%s/no-such-page: status %d; want 404 and %s/%s", lang, res.status, lang, siteNotFound)
		}
	}
	for _, route := range []string{"/docs", "/docs/getting-started", "/pagefind/pagefind.js",
		"/pagefind/pagefind-entry.json"} {
		if res := do(m, http.MethodGet, route, nil); res.status != http.StatusOK {
			t.Errorf("GET %s: status %d, want 200", route, res.status)
		}
	}
}
