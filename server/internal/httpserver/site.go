package httpserver

import (
	"bytes"
	"fmt"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
)

// sitePlaceholderOrigin is the origin that the public site's build writes
// its absolute URLs with, as its canonical URLs, its Open Graph metadata,
// its JSON-LD, its sitemap, the sitemap's line in robots.txt (PRD
// FR-PUB-02), and the changelog's Atom feeds, their ids and links and their
// entries' (FR-PUB-09): PUBLIC_ORIGIN, in web/site/src/settings.ts, which
// TestSitePlaceholderOrigin holds this to. The server replaces it with its
// own public URL as it loads the site (withOrigin), so that each instance
// that serves the site names itself, and its sitemap lists pages of its own
// host.
const sitePlaceholderOrigin = "https://public-url.storycreep.invalid"

// The site's files that the server answers otherwise than as pages: its home
// page, at /, the page that says that it has no page at a path, and the
// directory where Astro writes the files whose names hold a hash of their
// content, which therefore never change.
const (
	siteHome     = "index.html"
	siteNotFound = "404.html"
	siteAssets   = "_astro/"
)

// siteSearch is the documentation's search page (PRD FR-PUB-06 AC2), the one
// page of the site that runs a script: web/site's SEARCH_PAGE, which
// TestSiteSearchPage holds this to. It is served with searchPolicy, and so is
// its version in each of siteLanguages.
const siteSearch = "docs/search.html"

// siteLanguages are the languages of the public site but English, each of
// whose pages are under a directory of its tag, as cs/features.html, served
// at /cs/features (PRD FR-PUB-08): web/site's LOCALES but its source locale,
// which TestSiteLanguages holds this to. The server answers a path under a
// language's directory that no route matches with the language's own
// not-found page, as cs/404.html, if the site has it.
var siteLanguages = []string{"cs"}

// isSiteSearch reports whether the site's file name is the documentation's
// search page, in English or in one of siteLanguages.
func isSiteSearch(name string) bool {
	if name == siteSearch {
		return true
	}
	for _, lang := range siteLanguages {
		if name == lang+"/"+siteSearch {
			return true
		}
	}
	return false
}

// notFoundPageOf returns the site's file name of the not-found page of the
// path p: the page of the language under whose directory p is, if the site
// has it in notFound, its not-found pages, or else siteNotFound.
func notFoundPageOf(p string, notFound map[string]bool) string {
	for _, lang := range siteLanguages {
		page := lang + "/" + siteNotFound
		if notFound[page] && (p == "/"+lang || strings.HasPrefix(p, "/"+lang+"/")) {
			return page
		}
	}
	return siteNotFound
}

// searchPolicy is the Content-Security-Policy of the site's search page: the
// server's own, which lets a page run the scripts of its own origin, and
// 'wasm-unsafe-eval', which lets it compile WebAssembly, as the script of
// Pagefind, which searches the index that the site's build wrote, does in
// the page (plan note N116). It lets nothing run a string as a script, which
// 'unsafe-eval' would, and no other page of the site has it.
const searchPolicy = contentSecurityPolicy + "; script-src 'self' 'wasm-unsafe-eval'"

// pageCache is the Cache-Control of the site's pages, and of its files whose
// names do not change with their content, which an upgrade of the server
// may change: a browser may keep them, but fetches each again, whole, before
// it uses it again, since the server sends no validator, such as an ETag,
// that would let it answer that the file has not changed.
const pageCache = "no-cache"

// siteSearchIndex is the directory of the search's index, which Pagefind
// writes as the site builds (web/site's SEARCH_INDEX_DIR).
const siteSearchIndex = "pagefind/"

// isHashedSearchFile reports whether the site's file name is one of the
// search's index whose name holds a hash of its content, and which
// therefore never changes, as the files of siteAssets: the index's
// metadata, as pagefind/pagefind.en_6808aab188.pf_meta, and its chunks,
// fragments, and filters, under pagefind/index/, pagefind/fragment/, and
// pagefind/filter/. Pagefind's script reaches them by the names that
// pagefind-entry.json leads to, which it fetches again on each search page,
// as it does its script and its WebAssembly, whose names stay; TestSite
// and TestSiteSearchPage hold this to them.
func isHashedSearchFile(name string) bool {
	rest, ok := strings.CutPrefix(name, siteSearchIndex)
	if !ok {
		return false
	}
	for _, dir := range []string{"index/", "fragment/", "filter/"} {
		if strings.HasPrefix(rest, dir) {
			return true
		}
	}
	return strings.HasSuffix(rest, ".pf_meta") && !strings.Contains(rest, "/")
}

// closedRobots is robots.txt with the public site off: crawlers read
// nothing of the instance, whose / is the tool's sign-in screen (PRD
// FR-PUB-04).
const closedRobots = "User-agent: *\nDisallow: /\n"

// originTypes are the extensions of the site's files whose text may hold
// sitePlaceholderOrigin: its pages, its sitemap, robots.txt, and the
// changelog's Atom feeds, as changelog.atom.
var originTypes = map[string]bool{".html": true, ".xml": true, ".txt": true, ".atom": true}

// reservedSitePaths are the paths of the server's own pages, which no file
// of the site may take, and reservedSitePrefixes those of the tool and the
// API, under which none may be.
var (
	reservedSitePaths    = map[string]bool{"/": true, "/login": true, "/app": true, "/api": true}
	reservedSitePrefixes = []string{"/app/", "/api/"}
)

// withOrigin returns site with sitePlaceholderOrigin replaced with origin in
// each of its text files, which it reads once, here. The site's other files
// are read from site as they are served.
func withOrigin(site fs.FS, origin string) (fs.FS, error) {
	replaced := map[string][]byte{}
	err := fs.WalkDir(site, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !originTypes[path.Ext(name)] {
			return err
		}
		data, err := fs.ReadFile(site, name)
		if err != nil {
			return err
		}
		replaced[name] = bytes.ReplaceAll(data, []byte(sitePlaceholderOrigin), []byte(origin))
		return nil
	})
	if err != nil {
		return nil, err
	}
	return overlayFS{FS: site, files: replaced}, nil
}

// sitePath returns the path that the server serves the site's file name at:
// a page, name.html, at its name without .html, as /features for
// features.html, and dir/index.html at /dir; any other file at its name, as
// /robots.txt.
func sitePath(name string) string {
	if p, ok := strings.CutSuffix(name, ".html"); ok {
		if dir, ok := strings.CutSuffix(p, "/index"); ok {
			return "/" + dir
		}
		return "/" + p
	}
	return "/" + name
}

// registerSite registers the public site's files, site, served from
// siteFiles, but its home page, which / serves: each page at its path,
// which the site's canonical URLs name, with a redirect to it from the path
// with a trailing slash, the documentation's search pages with
// searchPolicy; each other file at its name, as the search's index, under
// pagefind/; the files of siteAssets, and those of the search's index whose
// names hold a hash (isHashedSearchFile), which a browser may keep for a
// year; and the pages that say that the site has no page at a path, which
// the server answers a GET of a path that no route matches with, outside
// the API, with 404 (PRD FR-PUB-01): the page of the language under whose
// directory the path is, or else the English one (notFoundPageOf). It panics
// on a file of the site at a path that the server's own pages, the tool, or
// the API have, which a build of the site does not write
// (web/site/src/check.ts).
func registerSite(m *api.Mux, site fs.FS, siteFiles *files) {
	notFound := map[string]bool{}
	for _, lang := range siteLanguages {
		notFound[lang+"/"+siteNotFound] = false
	}
	err := fs.WalkDir(site, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || name == siteHome || strings.HasPrefix(name, siteAssets) {
			return err
		}
		if _, ok := notFound[name]; ok || name == siteNotFound {
			notFound[name] = true
			return nil
		}
		route := sitePath(name)
		if reservedSitePaths[route] || strings.HasPrefix(route, reservedSitePrefixes[0]) ||
			strings.HasPrefix(route, reservedSitePrefixes[1]) {
			return fmt.Errorf("the site's file %s would be served at %s, which the server's own routes have", name, route)
		}
		cache := pageCache
		if isHashedSearchFile(name) {
			cache = immutable
		}
		m.HandlePage(route, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isSiteSearch(name) {
				w.Header().Set("Content-Security-Policy", searchPolicy)
			}
			siteFiles.serve(w, r, name, cache)
		}))
		if path.Ext(name) == ".html" {
			m.HandlePage(route+"/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				target := route
				if r.URL.RawQuery != "" {
					target += "?" + r.URL.RawQuery
				}
				http.Redirect(w, r, target, http.StatusMovedPermanently)
			}))
		}
		return nil
	})
	if err != nil {
		// The site is embedded in the binary, whose files can be read.
		panic(err)
	}
	if notFound[siteNotFound] {
		m.HandleNotFoundPage(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			siteFiles.serveStatus(w, r, notFoundPageOf(r.URL.Path, notFound), "", http.StatusNotFound)
		}))
	}
	m.HandlePage("/"+siteAssets+"*", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		if !fs.ValidPath(name) {
			api.WriteError(w, r, api.NewError(api.CodeNotFound))
			return
		}
		siteFiles.serve(w, r, name, immutable)
	}))
}

// overlayFS is a file system whose files are those of FS, but where files
// has a file of the same name, which takes its place.
type overlayFS struct {
	fs.FS
	files map[string][]byte
}

func (o overlayFS) Open(name string) (fs.File, error) {
	if data, ok := o.files[name]; ok {
		return &memFile{Reader: bytes.NewReader(data), name: path.Base(name), size: int64(len(data))}, nil
	}
	return o.FS.Open(name)
}

// memFile is a file of overlayFS's files.
type memFile struct {
	*bytes.Reader
	name string
	size int64
}

func (f *memFile) Stat() (fs.FileInfo, error) { return f, nil }
func (f *memFile) Close() error               { return nil }
func (f *memFile) Name() string               { return f.name }
func (f *memFile) Size() int64                { return f.size }
func (f *memFile) Mode() fs.FileMode          { return 0o444 }
func (f *memFile) ModTime() time.Time         { return time.Time{} }
func (f *memFile) IsDir() bool                { return false }
func (f *memFile) Sys() any                   { return nil }
