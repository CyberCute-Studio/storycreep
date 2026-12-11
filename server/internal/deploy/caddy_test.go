package deploy

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/CyberCute-Studio/storycreep/server/internal/config"
)

// caddyComposeFile is the Caddy variant of the published compose file, which
// a deployment reads with it, as COMPOSE_FILE names both (README.md,
// "Serving over HTTPS").
const caddyComposeFile = "docker-compose.caddy.yml"

// caddyfileName is the Caddyfile of the Caddy variant, which its compose file
// mounts from the directory of the compose files.
const caddyfileName = "Caddyfile"

// composeFileVar is the variable that names the compose files that Docker
// Compose reads, from the environment or .env, which .env.example sets for
// the Caddy variant.
const composeFileVar = "COMPOSE_FILE"

// caddyProxySubnet is the default range of the Caddy variant's proxy network,
// over which Caddy reaches the server, and which the server trusts.
const caddyProxySubnet = "172.16.255.240/28"

// dockerDefaultPools returns the ranges that Docker gives the networks that it
// creates without a range of their own, unless its daemon is configured
// otherwise: 172.17.0.0/16 to 172.31.0.0/16, and then the /20 ranges of
// 192.168.0.0/16.
func dockerDefaultPools() []netip.Prefix {
	pools := make([]netip.Prefix, 0, 16)
	for b := byte(17); b <= 31; b++ {
		pools = append(pools, netip.PrefixFrom(netip.AddrFrom4([4]byte{172, b, 0, 0}), 16))
	}
	return append(pools, netip.MustParsePrefix("192.168.0.0/16"))
}

// caddyRootCertificate is where Caddy keeps the root certificate of its local
// authority, in its data volume, which README.md tells users to copy.
const caddyRootCertificate = "/data/caddy/pki/authorities/local/root.crt"

// caddyEnvVar matches a variable of Caddy's environment that a Caddyfile
// reads, as {$NAME} or {$NAME:default}, and captures its name.
var caddyEnvVar = regexp.MustCompile(`\{\$([A-Z0-9_]+)(?::[^}]*)?\}`)

// caddySnippet matches the definition of a snippet of the Caddyfile that the
// site imports for STORYCREEP_TLS, and captures the value that picks it.
var caddySnippet = regexp.MustCompile(`(?m)^\(tls_([a-z]+)\) \{$`)

// portTaken matches Docker's error of a port of the Caddy variant's, 80 or
// 443, over TCP or UDP, that it cannot publish, as something on the machine
// holds it: Docker Engine's "address already in use" or "port is already
// allocated", and Docker Desktop's "Only one usage of each socket address" on
// Windows.
var portTaken = regexp.MustCompile(`(?i):(?:80|443)\b[^\n]*(?:address already in use|port is already allocated|` +
	`only one usage of each socket address)`)

// TestCaddyComposeFile checks the Caddy variant of the published compose file
// (PRD NFR-SEC-15, §10.8): a third service, Caddy, which publishes ports 80
// and 443, keeps its certificates in volumes of its own, and reaches the
// server over an internal network of a fixed range, which the server
// trusts, and which nothing else is on; the server's public URL is Caddy's
// https URL; and the Caddyfile serves the domain that the compose file gives
// it, with the authority that STORYCREEP_TLS picks, and passes every request
// on to the server's port. Every setting that the variant reads is described
// in .env.example, which names both files in COMPOSE_FILE.
//
// Verifies: NFR-SEC-15
func TestCaddyComposeFile(t *testing.T) {
	f, text := readCompose(t, caddyComposeFile)
	if got := slices.Sorted(maps.Keys(f.Services)); !slices.Equal(got, []string{"app", "caddy"}) {
		t.Fatalf("the services are %q, want app, which the variant changes, and caddy", got)
	}
	app, caddy := f.Services["app"], f.Services["caddy"]

	if caddy.Image != "caddy:2" {
		t.Errorf("caddy's image is %q, want caddy:2, the official Caddy 2 image", caddy.Image)
	}
	if caddy.Restart != "unless-stopped" {
		t.Errorf("caddy restarts %q, want unless-stopped", caddy.Restart)
	}
	if caddy.Healthcheck == nil || len(caddy.Healthcheck.Test) == 0 {
		t.Error("caddy has no health check")
	}
	if dep, ok := caddy.DependsOn["app"]; !ok || dep.Condition != "service_started" || len(caddy.DependsOn) != 1 {
		t.Errorf("caddy depends on %v, want app, once it has started", caddy.DependsOn)
	}
	if want := []string{"80:80", "443:443", "443:443/udp"}; !slices.Equal(caddy.Ports, want) {
		t.Errorf("caddy publishes %q, want %q: plain HTTP, which it redirects and answers ACME's challenges on, "+
			"and HTTPS, over TCP and HTTP/3's UDP", caddy.Ports, want)
	}
	if want := []string{"./" + caddyfileName + ":/etc/caddy/Caddyfile:ro", "caddy_data:/data",
		"caddy_config:/config"}; !slices.Equal(caddy.Volumes.Short, want) {
		t.Errorf("caddy mounts %q, want %q", caddy.Volumes.Short, want)
	}
	// The Caddyfile is a bind mount of the long syntax, whose missing source
	// Docker Engine refuses, rather than make it a directory, as it does for
	// the short syntax.
	if m, ok := caddy.Volumes.Long[0]; !ok || m.Type != "bind" || m.Bind.CreateHostPath == nil ||
		*m.Bind.CreateHostPath {
		t.Errorf("caddy mounts the Caddyfile as %+v, want a bind mount that does not create its source", m)
	}
	if got := slices.Sorted(maps.Keys(f.Volumes)); !slices.Equal(got, []string{"caddy_config", "caddy_data"}) {
		t.Errorf("the named volumes are %q, want caddy_config and caddy_data", got)
	}

	// The server keeps the default network, which reaches the database, and
	// joins the proxy network, which Caddy reaches it over; Caddy's ports and
	// its requests for certificates go over a network of its own, so that no
	// connection that Docker forwards to the server comes from the proxy
	// network's range.
	if got := slices.Sorted(maps.Keys(f.Networks)); !slices.Equal(got, []string{"edge", "proxy"}) {
		t.Fatalf("the networks are %q, want edge and proxy", got)
	}
	if !slices.Equal(app.Networks, []string{"default", "proxy"}) {
		t.Errorf("app is on the networks %q, want default and proxy", app.Networks)
	}
	if !slices.Equal(caddy.Networks, []string{"edge", "proxy"}) {
		t.Errorf("caddy is on the networks %q, want edge and proxy", caddy.Networks)
	}
	proxy := f.Networks["proxy"]
	if !proxy.Internal {
		t.Error("the proxy network is not internal, so it would reach elsewhere")
	}
	// Docker gives the machine no address on the proxy network, which it
	// would give its gateway, so that no program of the machine connects to
	// the server from the range that the server trusts.
	if proxy.DriverOpts["com.docker.network.bridge.inhibit_ipv4"] != "true" {
		t.Errorf("the proxy network's driver options are %v, want com.docker.network.bridge.inhibit_ipv4 true, so "+
			"that the machine has no address in its range", proxy.DriverOpts)
	}
	if f.Networks["edge"].Internal {
		t.Error("the edge network is internal, so Caddy could neither publish its ports nor get certificates")
	}
	if len(proxy.IPAM.Config) != 1 {
		t.Fatalf("the proxy network has %d ranges, want one, which the server trusts", len(proxy.IPAM.Config))
	}
	subnet := proxy.IPAM.Config[0].Subnet
	if want := "${STORYCREEP_PROXY_SUBNET:-" + caddyProxySubnet + "}"; subnet != want {
		t.Errorf("the proxy network's range is %q, want %q", subnet, want)
	}
	if p, err := netip.ParsePrefix(caddyProxySubnet); err != nil || !p.Addr().IsPrivate() || p != p.Masked() {
		t.Errorf("the proxy network's default range %s is not a private network's range: %v", caddyProxySubnet, err)
	} else {
		// Docker would refuse the range wherever a network that it gave a
		// range of its own pools held it first, as the instance's own default
		// or edge network does when Compose creates either before the proxy
		// network, on a machine whose networks hold the pools before it.
		for _, pool := range dockerDefaultPools() {
			if p.Overlaps(pool) {
				t.Errorf("the proxy network's default range %s overlaps %s, which Docker gives the networks that it "+
					"creates", caddyProxySubnet, pool)
			}
		}
	}

	// The variant changes the server's public URL and trusted proxies alone,
	// and leaves its port, its image, and its volume as docker-compose.yml
	// has them.
	if app.Image != "" || len(app.Ports) != 0 || len(app.Volumes.Short) != 0 || app.Healthcheck != nil {
		t.Errorf("the variant changes app's image, ports, volumes, or health check: %+v", app)
	}
	domain := caddy.Environment["STORYCREEP_DOMAIN"]
	if !strings.HasPrefix(domain, "${STORYCREEP_DOMAIN:?") {
		t.Errorf("caddy's STORYCREEP_DOMAIN is %q, want the required ${STORYCREEP_DOMAIN:?…}", domain)
	}
	for name, want := range map[string]string{
		"STORYCREEP_PUBLIC_URL":      "https://" + domain,
		"STORYCREEP_TRUSTED_PROXIES": subnet,
	} {
		if got := app.Environment[name]; got != want {
			t.Errorf("app sets %s to %q, want %q", name, got, want)
		}
	}
	for name := range app.Environment {
		if !slices.Contains(config.Variables(), name) {
			t.Errorf("app sets %s, which the server does not read", name)
		}
	}
	if len(app.Environment) != 2 {
		t.Errorf("app sets %d variables, want STORYCREEP_PUBLIC_URL and STORYCREEP_TRUSTED_PROXIES alone",
			len(app.Environment))
	}
	tlsVar := caddy.Environment["STORYCREEP_TLS"]
	if want := "${STORYCREEP_TLS:-public}"; tlsVar != want {
		t.Errorf("caddy's STORYCREEP_TLS is %q, want %q", tlsVar, want)
	}

	// The Caddyfile reads exactly the variables that the compose file gives
	// Caddy, serves the domain, with its certificate for a client that names
	// no server, as a browser names none for an IP address, imports the
	// snippet of STORYCREEP_TLS, of which there is one for public, the
	// default, and one for internal, and passes the requests on to the
	// server's port.
	b, err := os.ReadFile(filepath.Join(deployDir, caddyfileName))
	if err != nil {
		t.Fatal(err)
	}
	caddyfile := string(b)
	// Its directives, without its comments, which name {$NAME} as such.
	var directives strings.Builder
	for line := range strings.Lines(caddyfile) {
		if !strings.HasPrefix(strings.TrimSpace(line), "#") {
			directives.WriteString(line)
		}
	}
	var read []string
	for _, m := range caddyEnvVar.FindAllStringSubmatch(directives.String(), -1) {
		if !slices.Contains(read, m[1]) {
			read = append(read, m[1])
		}
	}
	if got, want := slices.Sorted(slices.Values(read)), slices.Sorted(maps.Keys(caddy.Environment)); !slices.Equal(got,
		want) {
		t.Errorf("the Caddyfile reads %q, and the compose file gives Caddy %q; want the same", got, want)
	}
	var snippets []string
	for _, m := range caddySnippet.FindAllStringSubmatch(caddyfile, -1) {
		snippets = append(snippets, m[1])
	}
	if !slices.Equal(slices.Sorted(slices.Values(snippets)), []string{"internal", "public"}) {
		t.Errorf("the Caddyfile has the snippets of STORYCREEP_TLS %q, want internal and public", snippets)
	}
	base, _ := readCompose(t, "docker-compose.yml")
	if port := base.Services["app"].Environment["STORYCREEP_HTTP_ADDR"]; port != ":8080" {
		t.Errorf("docker-compose.yml's server listens on %q, which the Caddyfile does not pass requests to", port)
	}
	for _, want := range []string{"\n{\n\tdefault_sni {$STORYCREEP_DOMAIN}\n}\n", "\n{$STORYCREEP_DOMAIN} {\n",
		"\n\timport tls_{$STORYCREEP_TLS}\n", "\n\treverse_proxy app:8080 {\n", "\n\t\theader_up -traceparent\n"} {
		if !strings.Contains(caddyfile, want) {
			t.Errorf("the Caddyfile does not hold %q", strings.TrimSpace(want))
		}
	}

	required, optional := interpolatedVars(text)
	if !slices.Equal(required, []string{"STORYCREEP_DOMAIN"}) {
		t.Errorf("the variant requires %q, want STORYCREEP_DOMAIN alone", required)
	}
	documented := envExampleVars(t)
	for _, name := range append(required, optional...) {
		if !slices.Contains(documented, name) {
			t.Errorf(".env.example does not describe %s, which the variant reads", name)
		}
	}
	if got, want := envExampleValue(t, composeFileVar), "docker-compose.yml:"+caddyComposeFile; got != want {
		t.Errorf(".env.example shows %s=%q, want %q", composeFileVar, got, want)
	}
}

// envExampleValue returns the value that .env.example sets name to, or shows
// it with in a comment, as #NAME=value.
func envExampleValue(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(deployDir, ".env.example"))
	if err != nil {
		t.Fatal(err)
	}
	s := bufio.NewScanner(bytes.NewReader(b))
	for s.Scan() {
		line := strings.TrimPrefix(strings.TrimSpace(s.Text()), "#")
		if n, value, ok := strings.Cut(line, "="); ok && n == name {
			return value
		}
	}
	return ""
}

// TestComposeCaddy starts the Caddy variant as a user does, with the three
// files in a directory of their own, COMPOSE_FILE naming both compose files,
// and STORYCREEP_DOMAIN, here localhost, with Caddy's local authority, and
// checks that the three services come up healthy; that Caddy serves the
// instance over HTTPS, with a certificate of the authority whose root
// certificate its data volume holds, to a client that names no server too,
// and redirects plain HTTP there; that Caddy reads the Caddyfile of
// STORYCREEP_TLS=public, and of internal, with the authority that each
// picks, for a domain other than localhost, whose certificate Caddy takes
// from its local authority whatever the Caddyfile says; that the server
// sends HSTS, as its public URL is https; that it takes a client's address
// from Caddy's X-Forwarded-For, which it trusts, rather than taking Caddy's
// own; and that the real-time channel's WebSocket passes through (PRD
// NFR-SEC-15, §10.8, FR-RT-01).
//
// Caddy publishes ports 80 and 443 on every address of this machine, as the
// variant does, so the test skips where something on this machine answers on
// either, at any of its addresses, or holds either, so that Docker cannot
// publish it, as a server of HTTP/3 holds UDP port 443, on which nothing
// answers a connection, and where a network holds the range of the variant's
// proxy network.
//
// Verifies: NFR-SEC-15
func TestComposeCaddy(t *testing.T) {
	image := os.Getenv("STORYCREEP_TEST_IMAGE")
	if image == "" {
		t.Skip("STORYCREEP_TEST_IMAGE names no image to run the Caddy variant with; CI's image job sets it")
	}
	if addr := answering(t, 80, 443); addr != "" {
		t.Skipf("something on this machine answers at %s, whose port the Caddy variant publishes", addr)
	}
	ctx := context.Background()
	if deadline, ok := t.Deadline(); ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, deadline.Add(-2*time.Minute))
		defer cancel()
	}
	// Docker refuses to create the proxy network where another network holds
	// its range, as an instance of the variant's does, or one that a run of
	// this test left, killed before its cleanup.
	if name := networkOverlapping(t, ctx, netip.MustParsePrefix(caddyProxySubnet)); name != "" {
		t.Skipf("the network %s holds addresses of %s, the Caddy variant's proxy network's range, which Docker "+
			"then refuses to create", name, caddyProxySubnet)
	}

	const owner, origin = "owner@example.com", "https://localhost"
	password := "a password of the owner " + rand.Text()
	// Docker Compose separates the files of COMPOSE_FILE as the platform
	// separates paths: with ; on Windows, and : elsewhere.
	c := newInstanceOf(t, ctx, image, []string{"docker-compose.yml", caddyComposeFile, caddyfileName},
		composeFileVar+"=docker-compose.yml"+string(os.PathListSeparator)+caddyComposeFile,
		"STORYCREEP_DOMAIN=localhost", "STORYCREEP_TLS=internal", "STORYCREEP_SETUP_OWNER_EMAIL="+owner,
		"STORYCREEP_SETUP_OWNER_NAME=Owner", "STORYCREEP_SETUP_OWNER_PASSWORD="+password,
		"STORYCREEP_SETUP_WORKSPACE_NAME=Caddy")
	if _, err := c.run(ctx, nil, upArgs...); err != nil {
		if portTaken.MatchString(err.Error()) {
			t.Skipf("something on this machine holds a port that the Caddy variant publishes:\n%v", err)
		}
		t.Fatal(err)
	}
	checkHealthy(t, func(args ...string) (string, error) { return c.run(c.ctx, nil, args...) }, "app", "caddy", "db")

	// Caddy makes its local authority as it starts; README.md tells users to
	// copy its root certificate as the test does.
	var root []byte
	for wait := time.Now().Add(time.Minute); ; time.Sleep(time.Second) {
		_, err := c.run(ctx, nil, "cp", "caddy:"+caddyRootCertificate, "root.crt")
		if err == nil {
			if root, err = os.ReadFile(filepath.Join(c.dir, "root.crt")); err != nil {
				t.Fatal(err)
			}
			break
		}
		if time.Now().After(wait) {
			t.Fatal(err)
		}
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(root) {
		t.Fatalf("%s holds no certificate:\n%s", caddyRootCertificate, root)
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{
		Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}},
		Jar:       jar,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	do := func(req *http.Request) (*http.Response, []byte, error) {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		res, err := client.Do(req.WithContext(ctx))
		if err != nil {
			return nil, nil, err
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		return res, body, err
	}
	get := func(url string) (*http.Response, []byte, error) {
		req, err := http.NewRequest(http.MethodGet, url, nil)
		if err != nil {
			t.Fatal(err)
		}
		return do(req)
	}

	// Caddy gets the site's certificate from its authority as it starts.
	var res *http.Response
	var body []byte
	for wait := time.Now().Add(time.Minute); ; time.Sleep(time.Second) {
		if res, body, err = get(origin + "/readyz"); err == nil || time.Now().After(wait) {
			break
		}
	}
	if err != nil {
		t.Fatalf("GET %s/readyz: %v", origin, err)
	}
	if res.StatusCode != http.StatusOK || !bytes.HasPrefix(body, []byte(`{"status":"ready"}`)) {
		t.Errorf("GET %s/readyz: %d %s; want 200 and ready", origin, res.StatusCode, body)
	}
	if got := res.Header.Get("Strict-Transport-Security"); got != "max-age=31536000" {
		t.Errorf("Strict-Transport-Security is %q, want the server's max-age=31536000 of an https public URL", got)
	}
	if res, _, err := get("http://localhost/app/"); err != nil || res.StatusCode != http.StatusPermanentRedirect ||
		res.Header.Get("Location") != origin+"/app/" {
		t.Errorf("GET http://localhost/app/: %v, %v; want a permanent redirect to %s/app/", res, err, origin)
	}

	// A client that names no server, as a browser names none for an IP
	// address, as STORYCREEP_DOMAIN=192.168.1.20 of README.md, gets the
	// domain's certificate too, rather than none for the address that it
	// reached Caddy at, its container's.
	dialer := &tls.Dialer{NetDialer: &net.Dialer{Timeout: 10 * time.Second}, Config: &tls.Config{
		// With no ServerName, the client names no server; VerifyConnection
		// verifies the certificate as the domain's.
		InsecureSkipVerify: true,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return errors.New("no certificate")
			}
			intermediates := x509.NewCertPool()
			for _, cert := range cs.PeerCertificates[1:] {
				intermediates.AddCert(cert)
			}
			_, err := cs.PeerCertificates[0].Verify(x509.VerifyOptions{DNSName: "localhost", Roots: pool,
				Intermediates: intermediates})
			return err
		},
	}}
	if conn, err := dialer.DialContext(ctx, "tcp", "127.0.0.1:443"); err != nil {
		t.Errorf("a TLS handshake that names no server: %v", err)
	} else {
		conn.Close()
	}

	// Caddy reads the Caddyfile of the default, STORYCREEP_TLS=public, for a
	// domain of the internet, which the test cannot get a certificate for:
	// the domain, with no local authority.
	adapted, err := c.run(ctx, nil, "exec", "-T", "--env", "STORYCREEP_DOMAIN=storycreep.example.com", "--env",
		"STORYCREEP_TLS=public", "caddy", "caddy", "adapt", "--config", "/etc/caddy/Caddyfile")
	if err != nil {
		t.Fatal(err)
	}
	if !json.Valid([]byte(adapted)) || !strings.Contains(adapted, `"host":["storycreep.example.com"]`) ||
		!strings.Contains(adapted, `"default_sni":"storycreep.example.com"`) ||
		strings.Contains(adapted, `"module":"internal"`) {
		t.Errorf("Caddy adapts the Caddyfile of STORYCREEP_TLS=public to %s; want the domain, with no local "+
			"authority", adapted)
	}
	// And the Caddyfile of STORYCREEP_TLS=internal, for an address of a local
	// network, as README.md's, with the local authority: the test's localhost
	// would have it whatever the snippet said.
	adapted, err = c.run(ctx, nil, "exec", "-T", "--env", "STORYCREEP_DOMAIN=192.168.1.20", "--env",
		"STORYCREEP_TLS=internal", "caddy", "caddy", "adapt", "--config", "/etc/caddy/Caddyfile")
	if err != nil {
		t.Fatal(err)
	}
	if !json.Valid([]byte(adapted)) || !strings.Contains(adapted, `"host":["192.168.1.20"]`) ||
		!strings.Contains(adapted, `"default_sni":"192.168.1.20"`) || !strings.Contains(adapted, `"module":"internal"`) {
		t.Errorf("Caddy adapts the Caddyfile of STORYCREEP_TLS=internal to %s; want the address, with the local "+
			"authority", adapted)
	}

	// This machine has no address on the proxy network, which Docker would
	// give its gateway, so that no program of it, as this test, connects to
	// the server from the range that the server trusts. (Docker Desktop's
	// host reaches no container's address at all.)
	id, err := c.run(ctx, nil, "ps", "--quiet", "app")
	if err != nil {
		t.Fatal(err)
	}
	inspect := exec.CommandContext(ctx, "docker", "inspect", "--format",
		`{{(index .NetworkSettings.Networks "`+c.project+`_proxy").IPAddress}}`, strings.TrimSpace(id))
	inspect.Env = c.env
	out, err := inspect.Output()
	if err != nil {
		t.Fatalf("docker inspect of app: %v", err)
	}
	addr, err := netip.ParseAddr(strings.TrimSpace(string(out)))
	if err != nil || !netip.MustParsePrefix(caddyProxySubnet).Contains(addr) {
		t.Fatalf("app's address on the proxy network is %q, want one of %s: %v", out, caddyProxySubnet, err)
	}
	proxied := netip.AddrPortFrom(addr, 8080).String()
	if conn, err := net.DialTimeout("tcp", proxied, 2*time.Second); err == nil {
		conn.Close()
		t.Errorf("this machine connects to the server at %s, on the proxy network, whose range the server trusts",
			proxied)
	}

	// The session's address is the client's, as Caddy saw it, and not Caddy's
	// own on the proxy network.
	credentials, err := json.Marshal(map[string]string{"email": owner, "password": password})
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, origin+"/api/v1/auth/login", bytes.NewReader(credentials))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin)
	res, body, err = do(req)
	if err != nil {
		t.Fatalf("POST /api/v1/auth/login: %v", err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/v1/auth/login: %d %s", res.StatusCode, body)
	}
	var login struct {
		Session struct {
			IP string `json:"ip"`
		} `json:"session"`
	}
	if err := json.Unmarshal(body, &login); err != nil {
		t.Fatalf("POST /api/v1/auth/login: %v\n%s", err, body)
	}
	ip, err := netip.ParseAddr(login.Session.IP)
	if err != nil || netip.MustParsePrefix(caddyProxySubnet).Contains(ip) {
		t.Errorf("the session's address is %q, want the client's, not Caddy's on the proxy network %s: %v",
			login.Session.IP, caddyProxySubnet, err)
	}

	// The WebSocket of the session, from a page of the instance's origin.
	// websocket.Dial takes its time from the context, and refuses a client of
	// a timeout of its own.
	wsCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, wsRes, err := websocket.Dial(wsCtx, "wss://localhost/api/v1/ws", &websocket.DialOptions{
		HTTPClient: client,
		HTTPHeader: http.Header{"Origin": {origin}},
	})
	if err != nil {
		t.Fatalf("the real-time channel's WebSocket through Caddy: %v, %v", err, wsRes)
	}
	conn.Close(websocket.StatusNormalClosure, "")
}

// answering returns an address of this machine, with one of ports, at which
// something answers, or "" if nothing does at any: the loopback addresses,
// and every address of the machine's interfaces but a link-local IPv6 one,
// which a connection needs the interface's zone for. A service that listens
// at one address alone, as a web server at a LAN address, holds the port
// there, which Docker then cannot publish on every address. It tries them
// all at once, so that it takes no longer than the timeout of one.
func answering(t *testing.T, ports ...uint16) string {
	t.Helper()
	addrs := []netip.Addr{netip.MustParseAddr("127.0.0.1"), netip.IPv6Loopback()}
	ifaddrs, err := net.InterfaceAddrs()
	if err != nil {
		t.Fatalf("the addresses of this machine's interfaces: %v", err)
	}
	for _, a := range ifaddrs {
		p, err := netip.ParsePrefix(a.String())
		if err != nil {
			continue
		}
		addr := p.Addr().Unmap()
		if !(addr.Is6() && addr.IsLinkLocalUnicast()) && !slices.Contains(addrs, addr) {
			addrs = append(addrs, addr)
		}
	}
	found := make(chan string, len(addrs)*len(ports))
	var wg sync.WaitGroup
	for _, addr := range addrs {
		for _, port := range ports {
			target := netip.AddrPortFrom(addr, port).String()
			wg.Go(func() {
				if conn, err := net.DialTimeout("tcp", target, time.Second); err == nil {
					conn.Close()
					found <- target
				}
			})
		}
	}
	wg.Wait()
	close(found)
	// "" once the channel is closed and empty.
	return <-found
}

// networkOverlapping returns the name of a Docker network that holds
// addresses of prefix, or "" if none does.
func networkOverlapping(t *testing.T, ctx context.Context, prefix netip.Prefix) string {
	t.Helper()
	ids, err := exec.CommandContext(ctx, "docker", "network", "ls", "--quiet").Output()
	if err != nil {
		t.Fatalf("docker network ls: %v", err)
	}
	// A network that is removed meanwhile fails the command, which still
	// prints the others.
	out, _ := exec.CommandContext(ctx, "docker", append([]string{"network", "inspect", "--format",
		"{{.Name}}{{range .IPAM.Config}} {{.Subnet}}{{end}}"}, strings.Fields(string(ids))...)...).Output()
	for line := range strings.Lines(string(out)) {
		fields := strings.Fields(line)
		for i := 1; i < len(fields); i++ {
			if p, err := netip.ParsePrefix(fields[i]); err == nil && p.Overlaps(prefix) {
				return fields[0]
			}
		}
	}
	return ""
}
