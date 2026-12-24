package httpserver

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"

	"github.com/CyberCute-Studio/storycreep/server/internal/api"
)

// appPrefix is where the server serves the tool's files.
const appPrefix = "/app/"

// appAssets is the directory of the tool's bundle where Vite writes the files
// whose names hold a hash of their content, which therefore never change
// (assetsDir, in web/app/vite.config.ts, which refuses a file of the app's
// public/ there, whose name has none).
const appAssets = "assets/"

// demoPage is the entry page of the demo (PRD FR-PUB-03), the editor on the
// sample project, which keeps everything in the visitor's browser and asks
// the server for nothing: a file of the tool's bundle beside its own entry
// page (demoPage, in web/app/vite.config.ts), which the placeholder of a
// binary built without the bundle does not have. The server serves it at
// demoPath, as a page of the public site, whose pages of the demo are in the
// address's fragment, so that a host of static files can serve it too.
const (
	demoPage = "demo.html"
	demoPath = "/demo"
)

// noncePlaceholder is what the tool's entry page, index.html, and the demo's
// hold where each response of them has the nonce of the response's
// Content-Security-Policy: Vite writes it as the nonce of the page's scripts
// and styles, and of a meta element that the app reads it from
// (web/app/vite.config.ts).
const noncePlaceholder = "__STORYCREEP_CSP_NONCE__"

// immutable is the Cache-Control of the files under appAssets, which a
// browser may keep for a year without asking again.
const immutable = "public, max-age=31536000, immutable"

// fileType is the Content-Type of a file of a bundle, and whether the file
// compresses, as text does, and images and fonts, already compressed, do
// not.
type fileType struct {
	contentType string
	compresses  bool
}

// fileTypes are the types of the files of a bundle, by extension. The server
// names them itself rather than read the operating system's tables, as
// mime.TypeByExtension does, which may name another type: macOS's
// /etc/apache2/mime.types names application/javascript for .js, and a
// Windows registry may name any type for .css, which a browser then refuses
// as a stylesheet, under nosniff. A file of another extension is
// application/octet-stream, whatever the host, and does not compress: a type
// that a bundle needs joins the table, as TestBundleFileTypes, which checks
// each file of the web app's build, says.
var fileTypes = map[string]fileType{
	".atom":        {"application/atom+xml; charset=utf-8", true},
	".avif":        {"image/avif", false},
	".css":         {"text/css; charset=utf-8", true},
	".gif":         {"image/gif", false},
	".html":        {"text/html; charset=utf-8", true},
	".ico":         {"image/vnd.microsoft.icon", true},
	".jpeg":        {"image/jpeg", false},
	".jpg":         {"image/jpeg", false},
	".js":          {"text/javascript; charset=utf-8", true},
	".json":        {"application/json", true},
	".map":         {"application/json", true},
	".mjs":         {"text/javascript; charset=utf-8", true},
	".otf":         {"font/otf", true},
	".png":         {"image/png", false},
	".svg":         {"image/svg+xml", true},
	".ttf":         {"font/ttf", true},
	".txt":         {"text/plain; charset=utf-8", true},
	".wasm":        {"application/wasm", true},
	".webmanifest": {"application/manifest+json", true},
	".webp":        {"image/webp", false},
	".woff":        {"font/woff", false},
	".woff2":       {"font/woff2", false},
	".xml":         {"text/xml; charset=utf-8", true},
}

// typeOf returns the type of the file name.
func typeOf(name string) fileType {
	if t, ok := fileTypes[strings.ToLower(path.Ext(name))]; ok {
		return t
	}
	return fileType{contentType: "application/octet-stream"}
}

// registerPages registers the pages of the web interface, whose files the
// binary embeds (package webassets), app the tool's and site the public
// site's: the tool's files under /app/, and, if publicSite, the PublicSite
// capability, is on, the public site, whose absolute URLs name origin, the
// server's public URL (registerSite), with its home page at /. With the
// public site off, / is the tool's entry page, whose router shows its
// sign-in screen there, and which no search engine indexes, and robots.txt
// keeps crawlers out of the whole instance (PRD FR-PUB-04, NFR-SEO-05). The
// demo's entry page is served with the public site alone, at /demo, which no
// search engine indexes either, for a session as for none (registerDemo).
// /login redirects to the sign-in screen, with the request's query, whose
// redirect names where signing in goes back to. An authenticated request to
// / or /login goes where land says instead (FR-PUB-05), with a 302, whatever
// the public site; a nil land, as of a test of the files alone, answers every
// request as without a session. The tool's entry page is served for every
// path under /app/ that is not a file of its bundle, but for one that names a
// file, whose last segment has an extension, as a file of an older bundle
// does, so that the app's router shows the page of a link to it. The app's
// service worker answers a navigation under /app/ with the entry page that it
// keeps where this answers with the entry page, by the paths of
// schema/app-shell/paths.json, which TestShellPaths runs, so a change of which
// paths those are changes the file and the worker's answersWithShell
// (web/app/src/sw/shell.ts) too.
func registerPages(m *api.Mux, app, site fs.FS, publicSite bool, origin string, land lander) {
	entry, err := fs.ReadFile(app, "index.html")
	if err != nil {
		// The bundle and the placeholder both have one, which TestPages
		// checks of the placeholder, and the image's tests of the bundle.
		panic(err)
	}
	if land == nil {
		land = func(http.ResponseWriter, *http.Request) (string, bool) { return "", false }
	}
	appFiles := newFiles(app)
	var siteFiles *files
	if publicSite {
		site, err := withOrigin(site, origin)
		if err != nil {
			// The site is embedded in the binary, whose files can be read.
			panic(err)
		}
		siteFiles = newFiles(site)
		registerSite(m, site, siteFiles)
		registerDemo(m, app)
	} else {
		m.HandlePage("/robots.txt", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			h := w.Header()
			h.Set("Content-Type", "text/plain; charset=utf-8")
			h.Set("Content-Length", strconv.Itoa(len(closedRobots)))
			h.Set("Cache-Control", pageCache)
			// An error here means that the client has gone.
			_, _ = io.WriteString(w, closedRobots)
		}))
	}
	m.HandlePage("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if target, ok := land(w, r); ok {
			http.Redirect(w, r, target, http.StatusFound)
			return
		}
		if publicSite {
			siteFiles.serve(w, r, siteHome, pageCache)
			return
		}
		// The tool, which no search engine indexes, as under /app.
		w.Header().Set("X-Robots-Tag", "noindex")
		serveEntry(w, entry)
	}))
	m.HandlePage("/login", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		target, ok := land(w, r)
		if !ok {
			target = appPrefix + "login"
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
		}
		http.Redirect(w, r, target, http.StatusFound)
	}))
	// The tool's relative links resolve against /app/, so /app redirects
	// there, and so does /app/index.html, whose path the app's router has no
	// page of.
	toApp := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirectTo(w, r, appPrefix)
	})
	m.HandlePage("/app", toApp)
	m.HandlePage(appPrefix+"*", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, appPrefix)
		switch {
		case name == "":
			serveEntry(w, entry)
		case name == "index.html":
			toApp(w, r)
		case name == demoPage:
			// The file as it is has no nonce that a policy allows.
			if publicSite && isFile(app, demoPage) {
				redirectTo(w, r, demoPath)
				return
			}
			api.WriteError(w, r, api.NewError(api.CodeNotFound))
		case !fs.ValidPath(strings.TrimSuffix(name, "/")):
			// A path with . or .. in it, or an empty segment, names no page.
			api.WriteError(w, r, api.NewError(api.CodeNotFound))
		case name == strings.TrimSuffix(appAssets, "/") || strings.HasPrefix(name, appAssets):
			appFiles.serve(w, r, name, immutable)
		case isFile(app, name):
			appFiles.serve(w, r, name, "")
		case path.Ext(path.Base(name)) != "":
			api.WriteError(w, r, api.NewError(api.CodeNotFound))
		default:
			// A page of the app, which its router shows, or says that it
			// does not have.
			serveEntry(w, entry)
		}
	}))
}

// registerDemo registers the demo's entry page, of the tool's bundle app, at
// /demo, and a redirect to it from /demo/, if the bundle has it.
func registerDemo(m *api.Mux, app fs.FS) {
	page, err := fs.ReadFile(app, demoPage)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		// The bundle is embedded in the binary, whose files can be read.
		panic(err)
	}
	m.HandlePage(demoPath, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex")
		serveEntry(w, page)
	}))
	m.HandlePage(demoPath+"/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirectTo(w, r, demoPath)
	}))
}

// redirectTo redirects r to target for good, with the request's query.
func redirectTo(w http.ResponseWriter, r *http.Request, target string) {
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	http.Redirect(w, r, target, http.StatusMovedPermanently)
}

// entryPolicy is the Content-Security-Policy of a response of the tool's
// entry page: the server's, with the response's nonce added to the sources
// of scripts and styles (PRD NFR-SEC-09), which the page's own scripts and
// styles carry, and which the app gives the styles that a library adds to
// the page, as a dialog's scroll lock.
func entryPolicy(nonce string) string {
	source := "'self' 'nonce-" + nonce + "'"
	return contentSecurityPolicy + "; script-src " + source + "; style-src " + source
}

// serveEntry answers with page, the tool's entry page or the demo's, whose
// nonce placeholders hold a new nonce, which the response's
// Content-Security-Policy allows. The nonce is 130 random bits, as base32,
// whose letters and digits are among those of a nonce's base64 (CSP Level 3).
// No HTTP cache stores the page, since each response has a nonce of its own;
// the app's service worker keeps the tool's, and gives each of its own
// answers of it a new nonce, of the same form, in place of this one, in the
// page and in the policy alike (web/app/src/sw/shell.ts).
func serveEntry(w http.ResponseWriter, page []byte) {
	nonce := rand.Text()
	body := bytes.ReplaceAll(page, []byte(noncePlaceholder), []byte(nonce))
	h := w.Header()
	h.Set("Content-Security-Policy", entryPolicy(nonce))
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	// An error here means that the client has gone.
	_, _ = w.Write(body)
}

// isFile reports whether fsys has a file, rather than a directory, at name.
func isFile(fsys fs.FS, name string) bool {
	info, err := fs.Stat(fsys, name)
	return err == nil && !info.IsDir()
}

// files serves the files of a bundle, fsys, which never change, since the
// binary embeds them. It keeps the gzip of each file that compresses once it
// has made it, for each later request that accepts it.
type files struct {
	fsys fs.FS
	mu   sync.Mutex
	gzip map[string]*gzipped
}

// gzipped is the gzip of a file once it is made: nil if the file does not
// compress to less than its size, or could not be read.
type gzipped struct {
	once sync.Once
	data []byte
}

// newFiles returns the files of fsys.
func newFiles(fsys fs.FS) *files {
	return &files{fsys: fsys, gzip: map[string]*gzipped{}}
}

// serve answers r with the file name, or with not_found if there is no such
// file, as for a directory or a path with a .. in it, with the
// Cache-Control cache if it is set. A file that compresses goes as its gzip
// to a request that accepts gzip, and as it is to one that does not, with a
// Vary that says so. Otherwise serve copies the file to the response as it
// reads it, without a copy of its own.
func (b *files) serve(w http.ResponseWriter, r *http.Request, name, cache string) {
	b.serveStatus(w, r, name, cache, http.StatusOK)
}

// serveStatus answers r as serve does, with the status status rather than
// 200 if the file is there.
func (b *files) serveStatus(w http.ResponseWriter, r *http.Request, name, cache string, status int) {
	f, err := b.fsys.Open(name)
	var info fs.FileInfo
	if err == nil {
		defer f.Close()
		info, err = f.Stat()
	}
	if err == nil && info.IsDir() {
		err = fs.ErrNotExist
	}
	switch {
	case errors.Is(err, fs.ErrNotExist), errors.Is(err, fs.ErrInvalid):
		api.WriteError(w, r, api.NewError(api.CodeNotFound))
		return
	case err != nil:
		api.WriteError(w, r, err)
		return
	}
	t := typeOf(name)
	h := w.Header()
	h.Set("Content-Type", t.contentType)
	if cache != "" {
		h.Set("Cache-Control", cache)
	}
	if t.compresses {
		h.Add("Vary", "Accept-Encoding")
		if acceptsGzip(r.Header.Values("Accept-Encoding")) {
			if data := b.gzipOf(name); data != nil {
				h.Set("Content-Encoding", "gzip")
				h.Set("Content-Length", strconv.Itoa(len(data)))
				w.WriteHeader(status)
				// An error here means that the client has gone.
				_, _ = w.Write(data)
				return
			}
		}
	}
	h.Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(status)
	// An error here comes after the status was sent, and leaves the body short
	// of its Content-Length, which tells the client.
	_, _ = io.Copy(w, f)
}

// gzipOf returns the gzip of the file name, made when it is first asked
// for, or nil if the file does not compress to less than its size.
func (b *files) gzipOf(name string) []byte {
	b.mu.Lock()
	g := b.gzip[name]
	if g == nil {
		// Only a file that exists gets here, so the map holds at most one
		// entry for each file of the bundle.
		g = &gzipped{}
		b.gzip[name] = g
	}
	b.mu.Unlock()
	g.once.Do(func() {
		data, err := fs.ReadFile(b.fsys, name)
		if err != nil {
			return
		}
		var buf bytes.Buffer
		zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		if err != nil {
			return
		}
		if _, err := zw.Write(data); err != nil || zw.Close() != nil {
			return
		}
		if buf.Len() < len(data) {
			g.data = buf.Bytes()
		}
	})
	return g.data
}

// acceptsGzip reports whether the values of a request's Accept-Encoding
// header accept gzip: as gzip, or x-gzip, its old name, or else as *, with a
// weight, q, above 0 (RFC 9110, section 12.5.3). A weight that is not a
// number from 0 to 1 refuses it.
func acceptsGzip(values []string) bool {
	named, star := -1.0, -1.0
	for _, value := range values {
		for coding := range strings.SplitSeq(value, ",") {
			name, params, _ := strings.Cut(coding, ";")
			q := 1.0
			for param := range strings.SplitSeq(params, ";") {
				key, weight, ok := strings.Cut(param, "=")
				if ok && strings.EqualFold(strings.TrimSpace(key), "q") {
					var err error
					if q, err = strconv.ParseFloat(strings.TrimSpace(weight), 64); err != nil || !(q >= 0 && q <= 1) {
						q = 0
					}
				}
			}
			switch strings.ToLower(strings.TrimSpace(name)) {
			case "gzip", "x-gzip":
				named = max(named, q)
			case "*":
				star = max(star, q)
			}
		}
	}
	if named >= 0 {
		return named > 0
	}
	return star > 0
}
