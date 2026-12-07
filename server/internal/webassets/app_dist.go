//go:build webdist

package webassets

import (
	"embed"
	"io/fs"
)

// bundle is the build of web/app, which pnpm --filter @storycreep/app build
// writes to dist/app, and of web/site, which pnpm --filter @storycreep/site
// build writes to dist/site. A binary built with the webdist tag before the
// app's build does not compile, rather than serve no tool. The site's build
// may be missing, as from a developer's build of the app alone, and the
// binary then serves the site's placeholder, as the server's log says; the
// container image builds both (deploy/Dockerfile), and its tests check that
// it serves the site.
//
//go:embed all:dist/app all:dist
var bundle embed.FS

var (
	app        = sub(bundle, "dist/app")
	appBundled = true
)

var site, siteBundled = func() (fs.FS, bool) {
	if _, err := fs.Stat(bundle, "dist/site/index.html"); err != nil {
		return sub(placeholders, "site"), false
	}
	return sub(bundle, "dist/site"), true
}()
