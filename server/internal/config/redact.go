package config

import "regexp"

// userInfoPattern is the user and the password of a URL: what comes between
// the scheme and the last @ before white space, as url.Parse reads a password
// with an @ that is not escaped. A password may hold a /, a ?, or a # that is
// not escaped too, which an error may quote, so an @ of a path, a query, or a
// fragment is read as the end of the credentials as well, which redacts more
// than them rather than leave a password.
var userInfoPattern = regexp.MustCompile(`(://)\S+@`)

// RedactCredentials returns s with the user and the password of each URL in
// it replaced by <redacted>, as a value of the configuration that is not a
// secret key may hold, such as a database's URL, or an error may quote: the
// support bundle and the instance admin screens show what is left (PRD
// FR-ADMIN-03 AC2, NFR-OBS-05).
func RedactCredentials(s string) string {
	return userInfoPattern.ReplaceAllString(s, "${1}<redacted>@")
}
