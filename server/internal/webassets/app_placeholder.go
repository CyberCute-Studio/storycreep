//go:build !webdist

package webassets

// A binary built without the webdist tag serves the placeholder pages.
var (
	app         = sub(placeholders, "app")
	appBundled  = false
	site        = sub(placeholders, "site")
	siteBundled = false
)
