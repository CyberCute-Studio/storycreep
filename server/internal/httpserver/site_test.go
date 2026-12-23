package httpserver

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
	"github.com/CyberCute-Studio/storycreep/server/internal/webassets"
)

// testOrigin is the public URL that the tests of the site serve it at.
const testOrigin = "https://storycreep.example.com"

// testSite is a build of the public site as Astro writes it (web/site), with
// its absolute URLs at sitePlaceholderOrigin.
func testSite() fstest.MapFS {
	page := func(name string) *fstest.MapFile {
		return &fstest.MapFile{Data: []byte(`<!doctype html><title>` + name + `</title>` +
			`<link rel="canonical" href="` + sitePlaceholderOrigin + `/` + name + `">` +
			`<link rel="stylesheet" href="/_astro/Page.abc.css"><main>` + name + `</main>`)}
	}
	return fstest.MapFS{
		"index.html":                           page(""),
		"features.html":                        page("features"),
		"legal/licence.html":                   page("legal/licence"),
		"docs.html":                            page("docs"),
		"docs/reference/configuration.html":    page("docs/reference/configuration"),
		"docs/search.html":                     page("docs/search"),
		"cs.html":                              page("cs"),
		"cs/features.html":                     page("cs/features"),
		"cs/docs/search.html":                  page("cs/docs/search"),
		"cs/404.html":                          {Data: []byte(`<!doctype html><title>Nenalezeno</title><main>stránka není</main>`)},
		"pagefind/pagefind.js":                 {Data: []byte("export async function search() {}")},
		"pagefind/pagefind-entry.json":         {Data: []byte(`{"languages":{"en":{"hash":"en_abc"}}}`)},
		"pagefind/pagefind.en_abc.pf_meta":     {Data: []byte("\x1f\x8b\x08\x00")},
		"pagefind/fragment/en_abc.pf_fragment": {Data: []byte("\x1f\x8b\x08\x00")},
		"404.html":                             {Data: []byte(`<!doctype html><title>Not found</title><main>no such page</main>`)},
		"robots.txt": {Data: []byte("User-agent: *\nDisallow: /app/\n\nSitemap: " + sitePlaceholderOrigin +
			"/sitemap.xml\n")},
		"sitemap.xml": {Data: []byte(`<urlset><url><loc>` + sitePlaceholderOrigin + `/</loc></url>` +
			`<url><loc>` + sitePlaceholderOrigin + `/features</loc></url></urlset>`)},
		"changelog.atom": {Data: []byte(`<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">` +
			`<id>` + sitePlaceholderOrigin + `/changelog.atom</id></feed>`)},
		"cs/changelog.atom": {Data: []byte(`<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">` +
			`<id>` + sitePlaceholderOrigin + `/cs/changelog.atom</id></feed>`)},
		"favicon.svg":            {Data: []byte("<svg></svg>")},
		"_astro/Page.abc.css":    {Data: []byte("body{color:red}")},
		"_astro/canvas.abc.avif": {Data: []byte("\x00\x00\x00\x1cftypavif")},
	}
}

// withTestOrigin returns the site's file name as the server serves it, with
// its absolute URLs at testOrigin.
func withTestOrigin(t *testing.T, site fs.FS, name string) string {
	t.Helper()
	data, err := fs.ReadFile(site, name)
	if err != nil {
		t.Fatal(err)
	}
	return strings.ReplaceAll(string(data), sitePlaceholderOrigin, testOrigin)
}

// siteHomeAt returns the home page of the site that the binary embeds, its
// build or its placeholder, as a server whose public URL is origin serves
// it, with origin in place of sitePlaceholderOrigin.
func siteHomeAt(t testing.TB, origin string) []byte {
	t.Helper()
	home, err := fs.ReadFile(webassets.Site(), siteHome)
	if err != nil {
		t.Fatal(err)
	}
	return bytes.ReplaceAll(home, []byte(sitePlaceholderOrigin), []byte(origin))
}

// siteMux returns a mux with the pages of app and site, and the public site
// on or off.
func siteMux(site fs.FS, publicSite bool) *api.Mux {
	m := api.NewMux(api.MuxOptions{
		Middleware: []func(http.Handler) http.Handler{securityHeaders(false), noindexApp},
	})
	app := fstest.MapFS{"index.html": {Data: []byte(`<!doctype html><meta nonce="` + noncePlaceholder + `">`)}}
	registerPages(m, app, site, publicSite, testOrigin, nil)
	return m
}

// TestSite checks the public site as the server serves it (PRD FR-PUB-01,
// FR-PUB-02, FR-PUB-04): with the public site on, each page at its path
// without .html, as its canonical URL names it, with a redirect from the
// path with a trailing slash, robots.txt, the sitemap, and the site's other
// files, each with the server's public URL in place of the origin that the
// build writes, the files whose names hold a hash for a year, and a path
// that no route has with the site's not-found page, and 404, but under
// /api/, whose answer is the API's; and with the site off, / with the tool's
// entry page, which no search engine indexes, no page of the site, and a
// robots.txt that keeps crawlers out of the instance.
//
// Verifies: FR-PUB-04/AC3, NFR-SEO-05
func TestSite(t *testing.T) {
	site := testSite()

	t.Run("on", func(t *testing.T) {
		m := siteMux(site, true)
		for path, name := range map[string]string{
			"/": "index.html", "/?from=search": "index.html", "/features": "features.html",
			"/legal/licence": "legal/licence.html", "/robots.txt": "robots.txt", "/sitemap.xml": "sitemap.xml",
			"/favicon.svg": "favicon.svg", "/docs": "docs.html", "/cs": "cs.html", "/cs/features": "cs/features.html",
			"/docs/reference/configuration": "docs/reference/configuration.html",
			"/pagefind/pagefind.js":         "pagefind/pagefind.js",
			"/pagefind/pagefind-entry.json": "pagefind/pagefind-entry.json",
			"/changelog.atom":               "changelog.atom", "/cs/changelog.atom": "cs/changelog.atom",
		} {
			want := withTestOrigin(t, site, name)
			for _, method := range []string{http.MethodGet, http.MethodHead} {
				res := do(m, method, path, nil)
				if res.status != http.StatusOK {
					t.Errorf("%s %s: status %d, want 200: %s", method, path, res.status, res.body)
					continue
				}
				if method == http.MethodGet && string(res.body) != want {
					t.Errorf("GET %s: body %q, want %q", path, res.body, want)
				}
				if got := res.header.Get("Cache-Control"); got != pageCache {
					t.Errorf("%s %s: Cache-Control %q, want %q", method, path, got, pageCache)
				}
				if got, want := res.header.Get("Content-Type"), typeOf(name).contentType; got != want {
					t.Errorf("%s %s: Content-Type %q, want %q", method, path, got, want)
				}
				if got := res.header.Get("Content-Security-Policy"); got != contentSecurityPolicy {
					t.Errorf("%s %s: Content-Security-Policy %q, want the server's", method, path, got)
				}
				if res.header.Get("X-Robots-Tag") != "" {
					t.Errorf("%s %s: X-Robots-Tag %q on a page of the public site", method, path,
						res.header.Get("X-Robots-Tag"))
				}
			}
		}
		if body := string(do(m, http.MethodGet, "/sitemap.xml", nil).body); strings.Contains(body,
			sitePlaceholderOrigin) || !strings.Contains(body, "<loc>"+testOrigin+"/features</loc>") {
			t.Errorf("the sitemap does not name the server's public URL: %s", body)
		}

		// A page compresses, as the tool's files do.
		res := do(m, http.MethodGet, "/features", http.Header{"Accept-Encoding": {"gzip"}})
		if res.header.Get("Content-Encoding") == "gzip" {
			zr, err := gzip.NewReader(bytes.NewReader(res.body))
			if err != nil {
				t.Fatal(err)
			}
			if body, _ := io.ReadAll(zr); string(body) != withTestOrigin(t, site, "features.html") {
				t.Errorf("GET /features, gzipped: %q", body)
			}
		}

		for path, want := range map[string]string{
			"/features/": "/features", "/features/?x=1": "/features?x=1", "/legal/licence/": "/legal/licence",
		} {
			res := do(m, http.MethodGet, path, nil)
			if res.status != http.StatusMovedPermanently || res.header.Get("Location") != want {
				t.Errorf("GET %s: status %d, Location %q; want 301 to %s", path, res.status,
					res.header.Get("Location"), want)
			}
		}

		// The files whose names hold a hash of their content: Astro's, and
		// those of the search's index.
		for path, want := range map[string]string{
			"/_astro/Page.abc.css": "text/css; charset=utf-8", "/_astro/canvas.abc.avif": "image/avif",
			"/pagefind/pagefind.en_abc.pf_meta":     "application/octet-stream",
			"/pagefind/fragment/en_abc.pf_fragment": "application/octet-stream",
		} {
			res := do(m, http.MethodGet, path, nil)
			if res.status != http.StatusOK || res.header.Get("Content-Type") != want ||
				res.header.Get("Cache-Control") != immutable {
				t.Errorf("GET %s: status %d, Content-Type %q, Cache-Control %q; want 200, %s, and a year", path,
					res.status, res.header.Get("Content-Type"), res.header.Get("Cache-Control"), want)
			}
		}

		// A path that no route has is answered with the not-found page of
		// the language under whose directory it is, or else with the English
		// one (PRD FR-PUB-08).
		for name, paths := range map[string][]string{
			siteNotFound: {"/nothing", "/features.html", "/index.html", "/legal", "/legal/", "/404",
				"/404.html", "/favicon.svg/", "/csx", "/csx/features"},
			"cs/" + siteNotFound: {"/cs/nothing", "/cs/docs/nothing", "/cs/404", "/cs/404.html", "/cs/features.html"},
		} {
			notFound, err := fs.ReadFile(site, name)
			if err != nil {
				t.Fatal(err)
			}
			for _, path := range paths {
				for _, method := range []string{http.MethodGet, http.MethodHead} {
					res := do(m, method, path, nil)
					if res.status != http.StatusNotFound || res.header.Get("Content-Type") != "text/html; charset=utf-8" {
						t.Errorf("%s %s: status %d, Content-Type %q; want 404 and the site's page", method, path,
							res.status, res.header.Get("Content-Type"))
					}
					if method == http.MethodGet && !bytes.Equal(res.body, notFound) {
						t.Errorf("GET %s: %q, want the site's not-found page %s", path, res.body, name)
					}
				}
			}
		}
		// The API's answer, and that of a file under /_astro/ or /app/, is the
		// error envelope, as before, and so is that of another method.
		for _, req := range []struct{ method, path string }{
			{http.MethodGet, "/api/v1/nothing"}, {http.MethodGet, "/api"}, {http.MethodGet, "/api%2Fv1%2Fnothing"},
			{http.MethodGet, "/_astro/missing.css"},
			{http.MethodGet, "/_astro/../index.html"}, {http.MethodGet, "/app/missing.js"},
			{http.MethodDelete, "/nothing"},
		} {
			res := do(m, req.method, req.path, nil)
			if res.status != http.StatusNotFound || res.code() != api.CodeNotFound {
				t.Errorf("%s %s: status %d, code %q; want 404 not_found", req.method, req.path, res.status,
					res.code())
			}
		}
	})

	t.Run("off", func(t *testing.T) {
		m := siteMux(site, false)
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			res := do(m, method, "/", nil)
			if res.status != http.StatusOK || !strings.Contains(res.header.Get("Content-Security-Policy"), "'nonce-") {
				t.Errorf("%s /: status %d, Content-Security-Policy %q; want the tool's entry page", method,
					res.status, res.header.Get("Content-Security-Policy"))
			}
			if got := res.header.Get("X-Robots-Tag"); got != "noindex" {
				t.Errorf("%s /: X-Robots-Tag %q, want noindex", method, got)
			}
		}
		res := do(m, http.MethodGet, "/robots.txt", nil)
		if res.status != http.StatusOK || string(res.body) != closedRobots ||
			res.header.Get("Content-Type") != "text/plain; charset=utf-8" {
			t.Errorf("GET /robots.txt: status %d, Content-Type %q, body %q; want 200 and %q", res.status,
				res.header.Get("Content-Type"), res.body, closedRobots)
		}
		for _, path := range []string{"/features", "/legal/licence", "/sitemap.xml", "/favicon.svg",
			"/_astro/Page.abc.css", "/nothing", "/features/", "/docs", "/docs/search", "/pagefind/pagefind.js",
			"/cs", "/cs/features", "/cs/nothing", "/changelog.atom", "/cs/changelog.atom"} {
			res := do(m, http.MethodGet, path, nil)
			if res.status != http.StatusNotFound || res.code() != api.CodeNotFound {
				t.Errorf("GET %s: status %d, code %q; want 404 not_found", path, res.status, res.code())
			}
		}
	})
}

// TestSiteReservedPaths checks that the server refuses a build of the site
// with a file at a path of its own pages, the tool, the demo, or the API,
// whose route would take the place of theirs, as it starts, rather than
// serve it.
func TestSiteReservedPaths(t *testing.T) {
	for _, name := range []string{"login.html", "app.html", "app/index.html", "app/x.html", "api/v1/x.json",
		"api.html", "demo.html", "demo/index.html"} {
		t.Run(name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Errorf("a site with %s was served", name)
				}
			}()
			site := testSite()
			site[name] = &fstest.MapFile{Data: []byte("x")}
			siteMux(site, true)
		})
	}
}

// TestSiteOffByDefault checks the public site of the server's own
// configuration: off in self-hosted mode by default, where / is the tool's
// sign-in screen and a page of the site is not there, and on, with the same
// binary, once STORYCREEP_PUBLIC_SITE says so, and in hosted mode.
//
// Verifies: FR-PUB-04/AC1, FR-PUB-04/AC2, FR-PUB-04/AC3
func TestSiteOffByDefault(t *testing.T) {
	for _, tt := range []struct {
		name string
		env  map[string]string
		on   bool
	}{
		{"self-hosted by default", nil, false},
		{"self-hosted with the site on", map[string]string{"STORYCREEP_PUBLIC_SITE": "on"}, true},
		{"hosted by default", map[string]string{"STORYCREEP_MODE": "hosted",
			"STORYCREEP_PUBLIC_URL": testOrigin}, true},
		{"hosted with the site off", map[string]string{"STORYCREEP_MODE": "hosted",
			"STORYCREEP_PUBLIC_URL": testOrigin, "STORYCREEP_PUBLIC_SITE": "off"}, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg := loadConfig(t, tt.env)
			s := newServer(cfg, slog.New(slog.DiscardHandler))
			s.ready.setPhase(phaseStarting)
			res := do(s.main, http.MethodGet, "/", nil)
			site := res.status == http.StatusOK && bytes.Equal(res.body, siteHomeAt(t, cfg.PublicURL.String()))
			entry := res.status == http.StatusOK && strings.Contains(res.header.Get("Content-Security-Policy"),
				"'nonce-")
			if tt.on != site || tt.on == entry {
				t.Errorf("GET /: status %d, the site's home page %t, the tool's entry page %t; want the site %t",
					res.status, site, entry, tt.on)
			}
			robots := do(s.main, http.MethodGet, "/robots.txt", nil)
			if closed := string(robots.body) == closedRobots; closed == tt.on {
				t.Errorf("GET /robots.txt: %q, with the site on %t", robots.body, tt.on)
			}
			if !tt.on {
				res := do(s.main, http.MethodGet, "/features", nil)
				if res.status != http.StatusNotFound || res.code() != api.CodeNotFound {
					t.Errorf("GET /features: status %d, code %q; want 404 not_found", res.status, res.code())
				}
			}
		})
	}
}

// TestSiteSearchPage checks that the documentation's search page, and no
// other page of the site, is served with searchPolicy, which lets it run its
// own scripts and compile Pagefind's WebAssembly (PRD FR-PUB-06 AC2, plan
// note N116), that siteSearch is the page that the site's build writes,
// web/site/src/docs.ts's SEARCH_PAGE, and siteSearchIndex its search's
// index, SEARCH_INDEX_DIR, and which files of the index isHashedSearchFile
// takes for ones whose names hold a hash.
//
// Verifies: FR-PUB-06/AC2
func TestSiteSearchPage(t *testing.T) {
	m := siteMux(testSite(), true)
	for _, path := range []string{"/docs/search?q=godot", "/cs/docs/search?q=godot"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			res := do(m, method, path, nil)
			if res.status != http.StatusOK || res.header.Get("Content-Security-Policy") != searchPolicy {
				t.Errorf("%s %s: status %d, Content-Security-Policy %q; want 200 and %q", method, path,
					res.status, res.header.Get("Content-Security-Policy"), searchPolicy)
			}
		}
	}
	for _, directive := range []string{"script-src 'self' 'wasm-unsafe-eval'", "frame-ancestors 'none'",
		"object-src 'none'"} {
		if !strings.Contains(searchPolicy, directive) {
			t.Errorf("searchPolicy %q has no %s", searchPolicy, directive)
		}
	}
	if strings.Contains(searchPolicy, "'unsafe-eval'") || strings.Contains(searchPolicy, "'unsafe-inline'") {
		t.Errorf("searchPolicy %q lets a page run a string as a script", searchPolicy)
	}
	for _, path := range []string{"/docs", "/docs/reference/configuration", "/features", "/cs/features",
		"/pagefind/pagefind.js"} {
		if got := do(m, http.MethodGet, path, nil).header.Get("Content-Security-Policy"); got != contentSecurityPolicy {
			t.Errorf("GET %s: Content-Security-Policy %q, want the server's", path, got)
		}
	}

	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "site", "src", "docs.ts"))
	if err != nil {
		t.Fatal(err)
	}
	match := regexp.MustCompile(`export const SEARCH_PAGE = "([^"]*)";`).FindSubmatch(src)
	if match == nil || string(match[1]) != siteSearch {
		t.Errorf("web/site/src/docs.ts's SEARCH_PAGE is not %q", siteSearch)
	}
	match = regexp.MustCompile(`export const SEARCH_INDEX_DIR = "([^"]*)";`).FindSubmatch(src)
	if match == nil || string(match[1])+"/" != siteSearchIndex {
		t.Errorf("web/site/src/docs.ts's SEARCH_INDEX_DIR is not %q", strings.TrimSuffix(siteSearchIndex, "/"))
	}

	// The files of the search's index whose names hold a hash of their
	// content, which a browser keeps, and those whose names stay.
	for name, hashed := range map[string]bool{
		"pagefind/pagefind.en_6808aab188.pf_meta": true, "pagefind/index/en_1a2b3c4.pf_index": true,
		"pagefind/fragment/en_1187a94.pf_fragment": true, "pagefind/filter/en_5d6e7f8.pf_filter": true,
		"pagefind/pagefind.js": false, "pagefind/pagefind-entry.json": false, "pagefind/wasm.en.pagefind": false,
		"pagefind/wasm.unknown.pagefind": false, "docs/index/x.pf_meta": false, "pagefind.en_abc.pf_meta": false,
	} {
		if got := isHashedSearchFile(name); got != hashed {
			t.Errorf("isHashedSearchFile(%q) = %t, want %t", name, got, hashed)
		}
	}
}

// TestSiteLanguages checks that siteLanguages are the languages of the site
// but English, web/site/src/locales.ts's LOCALES, whose not-found pages and
// search pages the server serves as the English ones (PRD FR-PUB-08).
func TestSiteLanguages(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "site", "src", "locales.ts"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`export const LOCALES = \[([^\]]*)\] as const;`).FindSubmatch(src)
	if m == nil {
		t.Fatal("web/site/src/locales.ts has no LOCALES")
	}
	var want []string
	for _, tag := range regexp.MustCompile(`"([^"]+)"`).FindAllSubmatch(m[1], -1) {
		if string(tag[1]) != "en" {
			want = append(want, string(tag[1]))
		}
	}
	if !slices.Equal(siteLanguages, want) {
		t.Errorf("siteLanguages = %q, want web/site's LOCALES but English, %q", siteLanguages, want)
	}
	for name, search := range map[string]bool{
		"docs/search.html": true, "cs/docs/search.html": true, "cs/docs/search/x.html": false,
		"de/docs/search.html": false, "x/cs/docs/search.html": false, "docs/search": false,
	} {
		if got := isSiteSearch(name); got != search {
			t.Errorf("isSiteSearch(%q) = %t, want %t", name, got, search)
		}
	}
}

// TestSiteFeeds checks the changelog's Atom feeds as the server serves them
// with the public site on (PRD FR-PUB-09, plan note N135): each at its
// path, the English one's and each language's, with Atom's media type,
// which web/site/src/feed.ts's FEED_TYPE names, and the server's public URL
// in place of the origin that the build writes, which the feed's ids and
// links name, as a feed reader that fetches it from the instance reads it.
func TestSiteFeeds(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "site", "src", "feed.ts"))
	if err != nil {
		t.Fatal(err)
	}
	feedType := regexp.MustCompile(`export const FEED_TYPE = "([^"]*)";`).FindSubmatch(src)
	feedPath := regexp.MustCompile(`export const FEED_PATH = "([^"]*)";`).FindSubmatch(src)
	if feedType == nil || feedPath == nil {
		t.Fatal("web/site/src/feed.ts has no FEED_TYPE or no FEED_PATH")
	}
	want := string(feedType[1]) + "; charset=utf-8"
	if got := typeOf(string(feedPath[1])).contentType; got != want {
		t.Errorf("the feed, %s, is served as %q, want %q", feedPath[1], got, want)
	}
	m := siteMux(testSite(), true)
	paths := []string{string(feedPath[1])}
	for _, lang := range siteLanguages {
		paths = append(paths, "/"+lang+string(feedPath[1]))
	}
	for _, path := range paths {
		res := do(m, http.MethodGet, path, nil)
		if res.status != http.StatusOK || res.header.Get("Content-Type") != want {
			t.Errorf("GET %s: status %d, Content-Type %q; want 200 and %q", path, res.status,
				res.header.Get("Content-Type"), want)
		}
		if body := string(res.body); strings.Contains(body, sitePlaceholderOrigin) ||
			!strings.Contains(body, "<id>"+testOrigin+path+"</id>") {
			t.Errorf("GET %s: the feed does not name the server's public URL: %s", path, body)
		}
	}
}

// TestSitePlaceholderOrigin checks that sitePlaceholderOrigin is the origin
// that the site's build writes its absolute URLs with.
func TestSitePlaceholderOrigin(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "web", "site", "src", "settings.ts"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`export const PUBLIC_ORIGIN = "([^"]*)";`).FindSubmatch(src)
	if m == nil || string(m[1]) != sitePlaceholderOrigin {
		t.Errorf("web/site/src/settings.ts's PUBLIC_ORIGIN is not %q", sitePlaceholderOrigin)
	}
}

// TestSitePath checks the paths that the site's files are served at.
func TestSitePath(t *testing.T) {
	for name, want := range map[string]string{
		"features.html": "/features", "legal/licence.html": "/legal/licence", "legal/index.html": "/legal",
		"robots.txt": "/robots.txt", "_astro/a.css": "/_astro/a.css",
	} {
		if got := sitePath(name); got != want {
			t.Errorf("sitePath(%q) = %q, want %q", name, got, want)
		}
	}
}
