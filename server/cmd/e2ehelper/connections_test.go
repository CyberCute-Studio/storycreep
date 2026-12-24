package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"maps"
	"net"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"go.yaml.in/yaml/v3"
)

// The end-to-end tests' servers' connections (PRD ADR-026, SC5,
// NFR-SEC-11): where STORYCREEP_E2E_CONNECT_LOG names a directory, on Linux,
// every server that the end-to-end tests start runs under strace, which logs
// each connect() that the server makes to a file of the directory
// (web/app/e2e/instance.ts, serverCommand), and TestNoUnexpectedConnections
// reads them, once the tests are done, as CI's e2e job runs it.
//
// What a server is expected to connect to was read from real traces of the
// binary, as CI's e2e job builds it, natively, with cgo, run under strace
// with a PostgreSQL server at localhost:5432, set up, and signed in to,
// which logged a TCP connection to 127.0.0.1:5432 or [::1]:5432, to which
// localhost resolves, for each connection of the server's pools, and
// nothing else: Go's resolver reads localhost from /etc/hosts. Where Go
// leaves the lookup to the C library, as it does where /etc/nsswitch.conf
// names a source that Go does not read, which GODEBUG=netdns=cgo forced in
// a trace, glibc's getaddrinfo also asked nscd, through its Unix socket,
// and connected a UDP socket to each address, of port 0, to choose the
// source address that the address would be reached from (RFC 6724), which
// sends no packet; with several addresses of one family, glibc dissolves
// the socket's association to reuse it, a connect() of AF_UNSPEC, as a
// trace of curl showed, as it does with an IPv6 socket for an IPv4 address
// after it, whose addresses strace writes in brackets of their own. A name
// that only DNS resolves showed as UDP sockets to the DNS server's port 53,
// of the resolver in /etc/resolv.conf, and to each address that it
// answered, of the same port, before the TCP connection: those are
// unexpected, since the database's host, localhost in CI, needs no DNS.
//
// strace logs connect() alone, so a datagram that a socket sends without
// one, to an address that sendto() or sendmsg() gives, is neither in the
// log nor checked: the server's code opens no such socket, every client of
// its own being of TCP, and Go's resolver connecting its UDP sockets.
//
// Nor does the log name a call that a server was killed at the start of, as
// where it exits while another of its threads starts one: strace writes
// ??? for it (killedCall). The kernel makes no such call, so the server
// connected to nothing by it, but whether it was about to, and where to,
// stays unknown.

// connection is a connect() that strace logged.
type connection struct {
	// line is the line of the log that has the call.
	line int
	// text is the line.
	text string
	// protocol is the socket's, as strace's -yy names it: TCP, TCPv6, UDP,
	// UDPv6, UNIX-STREAM, and so on, or "" if strace named none.
	protocol string
	// family is the address's family, as AF_INET, AF_INET6, or AF_UNIX.
	family string
	// addr is the address and port of an AF_INET or AF_INET6 address.
	addr netip.AddrPort
	// path is the path of an AF_UNIX address, which starts with @ for one of
	// the abstract namespace.
	path string
}

var (
	// connectCall is a connect() call, as strace -f -yy logs it, after the
	// thread's ID: the socket, with its protocol and its inode, or its
	// addresses once it has them, each of IPv6 in brackets of its own, the
	// address, of its family, and the address's length, then the result, or,
	// where another thread's call came between, <unfinished ...>, which a
	// line of <... connect resumed> completes. A call that the server was
	// killed in has the result ?, or, where strace did not see the thread
	// exit, ends in <detached ...>, which is of strace's source, and was not
	// seen. The kernel may have made either, so its address is checked as any
	// other.
	connectCall = regexp.MustCompile(`^connect\(\d+(?:<([A-Za-z0-9-]+):\[(?:[^\[\]]|\[[^\[\]]*\])*\]>)?, ` +
		`\{[a-z0-9]+_family=(AF_[A-Z0-9]+)(.*?)\}, \d+(?:\) = .*| <(?:unfinished|detached) \.\.\.>)$`)
	threadID    = regexp.MustCompile(`^\d+\s+`)
	inetAddr    = regexp.MustCompile(`^, sin_port=htons\((\d+)\), sin_addr=inet_addr\("([0-9.]+)"\)$`)
	inet6Addr   = regexp.MustCompile(`^, sin6_port=htons\((\d+)\),.* inet_pton\(AF_INET6, "([0-9a-fA-F:.]+)", &sin6_addr\)`)
	unixAddr    = regexp.MustCompile(`^, sun_path=(@?)("(?:[^"\\]|\\.)*")$`)
	resumedCall = regexp.MustCompile(`^<\.\.\. connect resumed>`)
	// killedCall is a call that strace stopped a thread at the start of, but
	// could not read, so that ??? stands for its name, and no argument
	// follows. strace stops each thread but the first at every call until
	// the thread's first connect(), so this may be any call, a connect()
	// among them, but it is one that was never made, as the sources of
	// strace 6.19, which CI has, and of Linux 7.0 show. strace writes ???
	// where ptrace() fails as it reads a call that starts
	// (syscall_entering_decode), which it does for a stopped thread only
	// once the thread is being killed, as each other thread of a process
	// that exits is; and Linux skips a call whose thread has a fatal signal
	// pending when it leaves that stop (__seccomp_filter,
	// ptrace_report_syscall).
	//
	// By its source, strace writes such a call as ???( <unfinished ...> or
	// ???() = ? too, where two threads are killed at once, or the thread had
	// connected before. Neither was seen, and both fail the check, as every
	// line that it does not know.
	killedCall = regexp.MustCompile(`^\?\?\?\( <detached \.\.\.>$`)
)

// parseConnections reads a log of strace -f -qq -yy -e trace=connect -e
// signal=none, and returns its calls of connect(), or an error that names
// the first line that is neither one nor a call that was never made
// (killedCall), so that a log of another form, as of another release of
// strace, fails rather than pass unread.
func parseConnections(r io.Reader) ([]connection, error) {
	var conns []connection
	sc := bufio.NewScanner(r)
	sc.Buffer(nil, 1<<20)
	for n := 1; sc.Scan(); n++ {
		text := sc.Text()
		call := threadID.ReplaceAllString(strings.TrimSpace(text), "")
		if call == "" || resumedCall.MatchString(call) || killedCall.MatchString(call) {
			continue
		}
		m := connectCall.FindStringSubmatch(call)
		if m == nil {
			return nil, fmt.Errorf("line %d is no connect() that the check reads: %s", n, text)
		}
		c := connection{line: n, text: text, protocol: m[1], family: m[2]}
		switch c.family {
		case "AF_INET", "AF_INET6":
			re := inetAddr
			if c.family == "AF_INET6" {
				re = inet6Addr
			}
			a := re.FindStringSubmatch(m[3])
			if a == nil {
				return nil, fmt.Errorf("line %d has an address of %s that the check does not read: %s", n, c.family, text)
			}
			port, err := strconv.ParseUint(a[1], 10, 16)
			if err != nil {
				return nil, fmt.Errorf("line %d has the port %s: %s", n, a[1], text)
			}
			addr, err := netip.ParseAddr(a[2])
			if err != nil {
				return nil, fmt.Errorf("line %d has the address %s: %s", n, a[2], text)
			}
			c.addr = netip.AddrPortFrom(addr.Unmap(), uint16(port))
		case "AF_UNIX":
			a := unixAddr.FindStringSubmatch(m[3])
			if a == nil {
				return nil, fmt.Errorf("line %d has a Unix address that the check does not read: %s", n, text)
			}
			path, err := strconv.Unquote(a[2])
			if err != nil {
				return nil, fmt.Errorf("line %d has the Unix path %s: %s", n, a[2], text)
			}
			c.path = a[1] + path
		}
		conns = append(conns, c)
	}
	return conns, sc.Err()
}

// dbHost is the PostgreSQL server of the end-to-end tests' servers: the
// host and port that a STORYCREEP_E2E_DATABASE_* URL names, and the
// addresses that the host resolves to.
type dbHost struct {
	host  string
	port  uint16
	addrs []netip.Addr
}

// has reports whether addr is an address of the database's host: any loopback
// address of localhost, as Go and glibc read it from /etc/hosts, which may
// name it as 127.0.0.1, ::1, or both.
func (d dbHost) has(addr netip.Addr) bool {
	if isLocalhost(d.host) && addr.IsLoopback() {
		return true
	}
	return slices.Contains(d.addrs, addr)
}

func isLocalhost(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	return host == "localhost" || strings.HasSuffix(host, ".localhost")
}

// databases returns the database of the end-to-end tests, as
// web/app/e2e/environment.ts reads it: the hosts of the
// STORYCREEP_E2E_DATABASE_* URLs, or, of each that is not set, the
// development compose file's, localhost, at STORYCREEP_DEV_DB_PORT or 5432.
// A host that is neither localhost nor an address is resolved as the server
// resolves it, which reads a name of /etc/hosts without a connection; one
// that only DNS resolves fails the check all the same, since the server's
// lookup of it connects to a DNS server (verdict), so the check holds a
// database at localhost, as CI's, at an address, or at a name of /etc/hosts.
func databases(ctx context.Context) ([]dbHost, error) {
	devPort := os.Getenv("STORYCREEP_DEV_DB_PORT")
	if devPort == "" {
		devPort = "5432"
	}
	var dbs []dbHost
	for _, name := range []string{"STORYCREEP_E2E_DATABASE_URL", "STORYCREEP_E2E_DATABASE_ADMIN_URL",
		"STORYCREEP_E2E_DATABASE_MAINTENANCE_URL"} {
		raw, ok := os.LookupEnv(name)
		if !ok {
			raw = "postgres://localhost:" + devPort + "/storycreep"
		}
		u, err := url.Parse(raw)
		if err != nil || u.Hostname() == "" {
			return nil, fmt.Errorf("%s names no host of a database", name)
		}
		port := uint64(5432)
		if p := u.Port(); p != "" {
			if port, err = strconv.ParseUint(p, 10, 16); err != nil {
				return nil, fmt.Errorf("%s has the port %s", name, p)
			}
		}
		db := dbHost{host: u.Hostname(), port: uint16(port)}
		if slices.ContainsFunc(dbs, func(d dbHost) bool { return d.host == db.host && d.port == db.port }) {
			continue
		}
		switch addr, err := netip.ParseAddr(db.host); {
		case err == nil:
			db.addrs = []netip.Addr{addr.Unmap()}
		case !isLocalhost(db.host):
			addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", db.host)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", name, err)
			}
			for _, a := range addrs {
				db.addrs = append(db.addrs, a.Unmap())
			}
		}
		dbs = append(dbs, db)
	}
	return dbs, nil
}

// nscdSocket is where glibc asks nscd, the name service's cache, as its
// getaddrinfo does before it reads /etc/hosts.
const nscdSocket = "/var/run/nscd/socket"

// verdict says what c is: toDatabase, if it is a TCP connection to the
// database, and, unless it is one that a server of the end-to-end tests
// makes, why not.
func verdict(c connection, dbs []dbHost) (toDatabase bool, why string) {
	switch c.family {
	case "AF_INET", "AF_INET6":
		addr, port := c.addr.Addr(), c.addr.Port()
		ofDatabase := slices.ContainsFunc(dbs, func(d dbHost) bool { return d.has(addr) })
		switch {
		case strings.HasPrefix(c.protocol, "TCP"):
			if slices.ContainsFunc(dbs, func(d dbHost) bool { return d.has(addr) && d.port == port }) {
				return true, ""
			}
			return false, fmt.Sprintf("a TCP connection to %s, which is not the database's address", c.addr)
		case strings.HasPrefix(c.protocol, "UDP"):
			if port == 53 {
				return false, fmt.Sprintf("a UDP socket to %s, a DNS server's port, as of a name that the server "+
					"looked up through DNS, where the database's host needs none", c.addr)
			}
			// glibc's choice of the source address of an address of the
			// database, which sends no packet.
			if ofDatabase && port == 0 {
				return false, ""
			}
			return false, fmt.Sprintf("a UDP socket to %s, which is not the database's address", c.addr)
		}
		return false, fmt.Sprintf("a socket of %q to %s", c.protocol, c.addr)
	case "AF_UNIX":
		if c.path == nscdSocket {
			return false, ""
		}
		return false, fmt.Sprintf("a Unix socket of %s, which is not nscd's", c.path)
	case "AF_UNSPEC":
		// The end of a UDP socket's association, as glibc's, which connects
		// nothing.
		return false, ""
	}
	return false, fmt.Sprintf("a socket of %s", c.family)
}

// logUUID ends the name of a server's log, which serverCommand
// (web/app/e2e/instance.ts) names after the server's label, and a UUID of
// the log's own, as server-<UUID>.log.
var logUUID = regexp.MustCompile(`-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.log$`)

// logLabel returns the label of the server of the log path, its name
// without its UUID, which the logs of each start of a server that a retried
// test started anew share, or, if it has no UUID, its name.
func logLabel(path string) string {
	name := filepath.Base(path)
	if loc := logUUID.FindStringIndex(name); loc != nil {
		return name[:loc[0]]
	}
	return name
}

// checkLogs reads every log of dir, *.log, and returns what is wrong: a
// connection that a server of the end-to-end tests does not make, named
// with its log and line; a server none of whose logs holds a connection to
// the database, as of a strace that logged no call, which a log that tells
// nothing would otherwise pass, a server's logs being those of its label
// (logLabel), so that a start that failed before it reached the database,
// as at a port that another process took, which the test's retry started
// anew, passes beside the retry's; and no log of the server that Playwright
// starts, server-*.log, or of its peer, peer-*.log (web/app/e2e), or no log
// at all, as of servers that ran without strace. It returns the number of
// logs and of connections, too.
func checkLogs(dir string, dbs []dbHost) (problems []string, logs, conns int) {
	paths, err := filepath.Glob(filepath.Join(dir, "*.log"))
	if err != nil {
		return []string{err.Error()}, 0, 0
	}
	if len(paths) == 0 {
		return []string{fmt.Sprintf("%s has no log of a server's connections: the end-to-end tests started no "+
			"server under strace", dir)}, 0, 0
	}
	for _, prefix := range []string{"server-", "peer-"} {
		if !slices.ContainsFunc(paths, func(p string) bool { return strings.HasPrefix(filepath.Base(p), prefix) }) {
			problems = append(problems, fmt.Sprintf("%s has no %s*.log: that server ran without strace", dir, prefix))
		}
	}
	// The logs that were read of each label, and whether one of them holds a
	// connection to the database.
	read := map[string][]string{}
	reached := map[string]bool{}
	for _, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			problems = append(problems, err.Error())
			continue
		}
		cs, err := parseConnections(f)
		f.Close()
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", path, err))
			continue
		}
		label := logLabel(path)
		read[label] = append(read[label], path)
		conns += len(cs)
		for _, c := range cs {
			db, why := verdict(c, dbs)
			if db {
				reached[label] = true
			}
			if why != "" {
				problems = append(problems, fmt.Sprintf("%s:%d: %s: %s", path, c.line, why, c.text))
			}
		}
	}
	for _, label := range slices.Sorted(maps.Keys(read)) {
		switch files := read[label]; {
		case reached[label]:
		case len(files) == 1:
			problems = append(problems, fmt.Sprintf("%s holds no connection to the database: strace logged no "+
				"connect() of the server", files[0]))
		default:
			problems = append(problems, fmt.Sprintf("no log of the server %s holds a connection to the database, of "+
				"%s: strace logged no connect() of the server", label, strings.Join(files, ", ")))
		}
	}
	return problems, len(paths), conns
}

// TestNoUnexpectedConnections checks that the servers that the end-to-end
// tests started, the binary as a self-hosted instance runs it, connected to
// nothing but their database, of what CI's e2e job's run of the tests
// logged, where STORYCREEP_E2E_CONNECT_LOG names the directory of the logs.
// The servers are given no mail server, bucket, collector of traces, or
// error reporting, the only other connections that the server makes, and
// those only where its administrator configures them (PRD ADR-026).
//
// Verifies: NFR-SEC-11
func TestNoUnexpectedConnections(t *testing.T) {
	dir := os.Getenv("STORYCREEP_E2E_CONNECT_LOG")
	if dir == "" {
		t.Skip("STORYCREEP_E2E_CONNECT_LOG names no directory of the end-to-end tests' servers' connections")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	dbs, err := databases(ctx)
	if err != nil {
		t.Fatal(err)
	}
	problems, logs, conns := checkLogs(dir, dbs)
	for _, p := range problems {
		t.Error(p)
	}
	t.Logf("%d connect() calls in %d logs of %s", conns, logs, dir)
}

// TestCIChecksConnections holds CI's e2e job to the check of the servers'
// connections: it runs on Linux, installs strace, runs the end-to-end tests
// with STORYCREEP_E2E_CONNECT_LOG set, and then TestNoUnexpectedConnections,
// with the same directory, after tests that failed too, which it would
// otherwise skip, and so pass.
func TestCIChecksConnections(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "..", ".github", "workflows", "ci.yml"))
	if err != nil {
		t.Fatal(err)
	}
	type step struct {
		Name string            `yaml:"name"`
		If   string            `yaml:"if"`
		Run  string            `yaml:"run"`
		Env  map[string]string `yaml:"env"`
	}
	var w struct {
		Jobs map[string]struct {
			RunsOn string `yaml:"runs-on"`
			Steps  []step `yaml:"steps"`
		} `yaml:"jobs"`
	}
	if err := yaml.Unmarshal(b, &w); err != nil {
		t.Fatal(err)
	}
	job := w.Jobs["e2e"]
	if !strings.HasPrefix(job.RunsOn, "ubuntu-") {
		t.Errorf("the e2e job runs on %s, where strace may not run: want Linux", job.RunsOn)
	}
	find := func(part string) (int, step) {
		for i, s := range job.Steps {
			if strings.Contains(s.Run, part) {
				return i, s
			}
		}
		return -1, step{}
	}
	install, _ := find("apt-get install -y strace")
	tests, e2e := find("pnpm e2e")
	check, checkStep := find("-run '^TestNoUnexpectedConnections$' ./cmd/e2ehelper")
	switch {
	case install < 0 || tests < 0 || check < 0:
		t.Fatalf("the e2e job has no step that installs strace (%d), runs the tests (%d), or checks their "+
			"connections (%d)", install, tests, check)
	case !(install < tests && tests < check):
		t.Errorf("the e2e job installs strace at step %d, runs the tests at %d, and checks their connections at "+
			"%d: want them in that order", install, tests, check)
	}
	dir := e2e.Env["STORYCREEP_E2E_CONNECT_LOG"]
	if dir == "" || checkStep.Env["STORYCREEP_E2E_CONNECT_LOG"] != dir {
		t.Errorf("the tests log to %q and the check reads %q: want one directory", dir,
			checkStep.Env["STORYCREEP_E2E_CONNECT_LOG"])
	}
	if !strings.Contains(checkStep.If, "!cancelled()") {
		t.Errorf("the check runs if %q: want it after tests that failed too", checkStep.If)
	}
}

// Lines of real traces: of the server, of its database at localhost:5432
// (default.log), with Go's lookup left to glibc (GODEBUG=netdns=cgo,
// cgo.log), and of the server's database given by a name that DNS resolves
// (dns.log), and of curl (curl.log), run under strace 6.13, as the check's
// comment above says.
const (
	tracedTCP4       = `136   connect(7<TCP:[1760878]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("127.0.0.1")}, 16) = -1 EINPROGRESS (Operation now in progress)`
	tracedTCP6       = `131   connect(7<TCPv6:[1759051]>, {sa_family=AF_INET6, sin6_port=htons(5432), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "::1", &sin6_addr), sin6_scope_id=0}, 28) = -1 EINPROGRESS (Operation now in progress)`
	tracedUnfinished = `132   connect(11<TCP:[1774218]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("127.0.0.1")}, 16 <unfinished ...>`
	tracedResumed    = `132   <... connect resumed>)            = -1 EINPROGRESS (Operation now in progress)`
	tracedNscd       = `131   connect(7<UNIX-STREAM:[1778337]>, {sa_family=AF_UNIX, sun_path="/var/run/nscd/socket"}, 110) = -1 ENOENT (No such file or directory)`
	tracedSource4    = `131   connect(7<UDP:[1778347]>, {sa_family=AF_INET, sin_port=htons(0), sin_addr=inet_addr("127.0.0.1")}, 16) = 0`
	tracedSource6    = `131   connect(7<UDPv6:[1778349]>, {sa_family=AF_INET6, sin6_port=htons(0), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "::1", &sin6_addr), sin6_scope_id=0}, 28) = 0`
	tracedDNS        = `117   connect(7<UDP:[1884609]>, {sa_family=AF_INET, sin_port=htons(53), sin_addr=inet_addr("192.168.65.7")}, 16) = 0`
	tracedDNSSource  = `117   connect(7<UDP:[1884610]>, {sa_family=AF_INET, sin_port=htons(53), sin_addr=inet_addr("172.66.147.243")}, 16) = 0`
	tracedRemote     = `117   connect(7<TCP:[1882707]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("172.66.147.243")}, 16) = -1 EINPROGRESS (Operation now in progress)`
	tracedUnspec     = `126   connect(5<UDP:[172.17.0.6:43131->172.66.147.243:80]>, {sa_family=AF_UNSPEC, sa_data="\0\0\0\0\0\0\0\0\0\0\0\0\0\0"}, 16) = 0`
	tracedHTTP       = `123   connect(4<TCP:[1868784]>, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("172.66.147.243")}, 16) = -1 EINPROGRESS (Operation now in progress)`
	tracedSourceHTTP = `124   connect(5<UDP:[1873023]>, {sa_family=AF_INET, sin_port=htons(80), sin_addr=inet_addr("172.66.147.243")}, 16) = 0`
)

// unspec6 is the dissolution of an IPv6 socket's association, of the form
// that strace gives the socket's addresses, each in brackets of its own, as
// glibc's lookup does where an IPv6 address comes before another.
const unspec6 = `126   connect(5<UDPv6:[[::1]:43131->[::1]:0]>, {sa_family=AF_UNSPEC, sa_data="\0\0\0\0\0\0\0\0\0\0\0\0\0\0"}, 16) = 0`

// tracedKilled is the line of a call that a server was killed at the start
// of, of a log of CI's e2e job, under strace 6.19.
const tracedKilled = `11453 ???( <detached ...>`

// The lines of a connect() that a server was killed in, of the forms that
// strace's source gives them, none of a real trace: with ? for its result, to
// another address than the database's; and cut off, to the database, to
// another address, and with its address by pointer, as where strace could no
// longer read it.
const (
	killedRemote = `117   connect(7<TCP:[1882707]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("172.66.147.243")}, 16) = ?`

	cutTCP4    = `132   connect(11<TCP:[1774218]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("127.0.0.1")}, 16 <detached ...>`
	cutRemote  = `117   connect(7<TCP:[1882707]>, {sa_family=AF_INET, sin_port=htons(5432), sin_addr=inet_addr("172.66.147.243")}, 16 <detached ...>`
	cutPointer = `132   connect(11<TCP:[1774218]>, 0xc000123456, 16 <detached ...>`
)

func TestParseConnections(t *testing.T) {
	log := strings.Join([]string{tracedTCP4, tracedTCP6, tracedUnfinished, tracedResumed, tracedNscd,
		tracedUnspec, unspec6, tracedKilled, cutTCP4, ""}, "\n")
	conns, err := parseConnections(strings.NewReader(log))
	if err != nil {
		t.Fatal(err)
	}
	type got struct {
		line             int
		protocol, family string
		addr, path       string
	}
	var gots []got
	for _, c := range conns {
		addr := ""
		if c.addr.IsValid() {
			addr = c.addr.String()
		}
		gots = append(gots, got{c.line, c.protocol, c.family, addr, c.path})
	}
	want := []got{
		{1, "TCP", "AF_INET", "127.0.0.1:5432", ""},
		{2, "TCPv6", "AF_INET6", "[::1]:5432", ""},
		{3, "TCP", "AF_INET", "127.0.0.1:5432", ""},
		{5, "UNIX-STREAM", "AF_UNIX", "", "/var/run/nscd/socket"},
		{6, "UDP", "AF_UNSPEC", "", ""},
		{7, "UDPv6", "AF_UNSPEC", "", ""},
		{9, "TCP", "AF_INET", "127.0.0.1:5432", ""},
	}
	if !slices.Equal(gots, want) {
		t.Errorf("parseConnections:\n got %+v\nwant %+v", gots, want)
	}

	mapped := `9   connect(3<TCPv6:[1]>, {sa_family=AF_INET6, sin6_port=htons(5432), sin6_flowinfo=htonl(0), inet_pton(AF_INET6, "::ffff:127.0.0.1", &sin6_addr), sin6_scope_id=0}, 28) = 0`
	if conns, err := parseConnections(strings.NewReader(mapped)); err != nil || conns[0].addr.String() != "127.0.0.1:5432" {
		t.Errorf("an IPv4-mapped address: %v, %v; want 127.0.0.1:5432", conns, err)
	}

	for name, line := range map[string]string{
		"another call":           `136   sendto(7<UDP:[1]>, "\x12", 1, 0, NULL, 0) = 1`,
		"a signal":               `136   --- SIGURG {si_signo=SIGURG, si_code=SI_TKILL, si_pid=1, si_uid=0} ---`,
		"an exit":                `136   +++ exited with 0 +++`,
		"an address by pointer":  `136   connect(7<TCP:[1]>, 0xc000123456, 16) = -1 EFAULT (Bad address)`,
		"an IPv4 address unread": `136   connect(7<TCP:[1]>, {sa_family=AF_INET, sin_addr=inet_addr("127.0.0.1")}, 16) = 0`,

		"a cut call's address by pointer": cutPointer,
		"a cut call without its address":  `136   connect( <detached ...>`,
		"a cut call within its address":   `136   connect(7<TCP:[1]>, {sa_family=AF_INET <detached ...>`,
		"another call, cut":               `136   sendto(7<UDP:[1]>, "\x12", 1, 0, NULL, 0 <detached ...>`,
		"a call unread, and unfinished":   `136   ???( <unfinished ...>`,
		"a call unread, with a result":    `136   ???()                             = ?`,
		"a call unread, with an argument": `136   ???(0x7 <detached ...>`,
		"a call unread, then another":     tracedKilled + ` ` + tracedRemote,
		"a call unread, after another":    `136   connect(7<TCP:[1]>, ???( <detached ...>`,
	} {
		_, err := parseConnections(strings.NewReader(tracedTCP4 + "\n" + line + "\n"))
		if err == nil || !strings.HasPrefix(err.Error(), "line 2 ") {
			t.Errorf("%s: parseConnections returned %v, want an error of line 2", name, err)
		}
	}
}

func TestVerdict(t *testing.T) {
	dbs := []dbHost{{host: "localhost", port: 5432}}
	for line, want := range map[string]struct {
		toDatabase bool
		why        string
	}{
		tracedTCP4:       {true, ""},
		tracedTCP6:       {true, ""},
		tracedUnfinished: {true, ""},
		cutTCP4:          {true, ""},
		cutRemote:        {false, "a TCP connection to 172.66.147.243:5432, which is not the database's address"},
		killedRemote:     {false, "a TCP connection to 172.66.147.243:5432, which is not the database's address"},
		tracedNscd:       {false, ""},
		tracedSource4:    {false, ""},
		tracedSource6:    {false, ""},
		tracedUnspec:     {false, ""},
		tracedDNS:        {false, "a UDP socket to 192.168.65.7:53, a DNS server's port"},
		tracedDNSSource:  {false, "a UDP socket to 172.66.147.243:53, a DNS server's port"},
		tracedRemote:     {false, "a TCP connection to 172.66.147.243:5432, which is not the database's address"},
		tracedHTTP:       {false, "a TCP connection to 172.66.147.243:80, which is not the database's address"},
		tracedSourceHTTP: {false, "a UDP socket to 172.66.147.243:80, which is not the database's address"},
		`1   connect(3<TCP:[1]>, {sa_family=AF_INET, sin_port=htons(5433), sin_addr=inet_addr("127.0.0.1")}, 16) = 0`: {
			false, "a TCP connection to 127.0.0.1:5433, which is not the database's address"},
		`1   connect(3<UDP:[1]>, {sa_family=AF_INET, sin_port=htons(0), sin_addr=inet_addr("10.1.2.3")}, 16) = 0`: {
			false, "a UDP socket to 10.1.2.3:0, which is not the database's address"},
		`1   connect(3<UNIX-STREAM:[1]>, {sa_family=AF_UNIX, sun_path="/var/run/docker.sock"}, 110) = 0`: {
			false, "a Unix socket of /var/run/docker.sock, which is not nscd's"},
		`1   connect(3<UNIX-STREAM:[1]>, {sa_family=AF_UNIX, sun_path=@"/tmp/.X11-unix/X0"}, 20) = 0`: {
			false, "a Unix socket of @/tmp/.X11-unix/X0, which is not nscd's"},
		`1   connect(3<NETLINK:[1]>, {nl_family=AF_NETLINK, nl_pid=0, nl_groups=00000000}, 12) = 0`: {
			false, "a socket of AF_NETLINK"},
	} {
		conns, err := parseConnections(strings.NewReader(line))
		if err != nil {
			t.Errorf("%s: %v", line, err)
			continue
		}
		toDatabase, why := verdict(conns[0], dbs)
		if toDatabase != want.toDatabase || !strings.HasPrefix(why, want.why) || (want.why == "") != (why == "") {
			t.Errorf("%s:\n got %v, %q\nwant %v, %q", line, toDatabase, why, want.toDatabase, want.why)
		}
	}

	// A database of an IP address is that address alone.
	ip := []dbHost{{host: "10.1.2.3", port: 5432, addrs: []netip.Addr{netip.MustParseAddr("10.1.2.3")}}}
	conns, _ := parseConnections(strings.NewReader(tracedTCP4))
	if toDatabase, why := verdict(conns[0], ip); toDatabase || why == "" {
		t.Errorf("127.0.0.1:5432 is a connection to the database at 10.1.2.3:5432: %v, %q", toDatabase, why)
	}
}

func TestDatabases(t *testing.T) {
	t.Setenv("STORYCREEP_E2E_DATABASE_URL", "postgres://storycreep:x@localhost:5432/storycreep")
	t.Setenv("STORYCREEP_E2E_DATABASE_ADMIN_URL", "postgres://postgres:x@localhost/storycreep")
	t.Setenv("STORYCREEP_E2E_DATABASE_MAINTENANCE_URL", "postgres://m:x@[::1]:6543/storycreep")
	dbs, err := databases(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	want := []dbHost{{host: "localhost", port: 5432}, {host: "::1", port: 6543, addrs: []netip.Addr{netip.IPv6Loopback()}}}
	if len(dbs) != len(want) || dbs[0].host != want[0].host || dbs[0].port != want[0].port ||
		dbs[1].host != want[1].host || dbs[1].port != want[1].port || !slices.Equal(dbs[1].addrs, want[1].addrs) {
		t.Errorf("databases: %+v, want %+v", dbs, want)
	}

	// Without the variables, the development compose file's database, as
	// web/app/e2e/environment.ts has it.
	for _, name := range []string{"STORYCREEP_E2E_DATABASE_URL", "STORYCREEP_E2E_DATABASE_ADMIN_URL",
		"STORYCREEP_E2E_DATABASE_MAINTENANCE_URL"} {
		t.Setenv(name, "")
		os.Unsetenv(name)
	}
	t.Setenv("STORYCREEP_DEV_DB_PORT", "5433")
	dbs, err = databases(context.Background())
	if err != nil || len(dbs) != 1 || dbs[0].host != "localhost" || dbs[0].port != 5433 {
		t.Errorf("databases of the development compose file: %+v, %v; want localhost:5433", dbs, err)
	}

	t.Setenv("STORYCREEP_E2E_DATABASE_URL", "postgres:///storycreep")
	if _, err := databases(context.Background()); err == nil {
		t.Error("databases of a URL without a host returned no error")
	}
}

// checkLogs fails a directory without logs, or without the server's or the
// peer's, a server none of whose logs holds a connection to the database,
// and a connection that is not expected, which it names with its log and
// line, also where the server was killed in it.
func TestCheckLogs(t *testing.T) {
	dbs := []dbHost{{host: "localhost", port: 5432}}
	write := func(dir, name string, lines ...string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	dir := t.TempDir()
	if problems, _, _ := checkLogs(dir, dbs); len(problems) != 1 ||
		!strings.Contains(problems[0], "has no log of a server's connections") {
		t.Errorf("no logs: %q", problems)
	}

	write(dir, "server-1.log", tracedTCP4, tracedTCP6, tracedNscd, tracedSource4, tracedSource6)
	write(dir, "peer-2.log", tracedUnfinished, tracedResumed)
	write(dir, "storycreep_e2e_lan-3.log", tracedTCP4)
	problems, logs, conns := checkLogs(dir, dbs)
	if len(problems) != 0 || logs != 3 || conns != 7 {
		t.Errorf("expected connections alone: %q, %d logs, %d connections; want none, 3, and 7", problems, logs, conns)
	}

	write(dir, "storycreep_e2e_proxy-4.log", tracedTCP4, tracedDNS)
	write(dir, "storycreep_e2e_none-5.log")
	problems, _, _ = checkLogs(dir, dbs)
	want := []string{
		filepath.Join(dir, "storycreep_e2e_proxy-4.log") + ":2: a UDP socket to 192.168.65.7:53, a DNS server's port",
		filepath.Join(dir, "storycreep_e2e_none-5.log") + " holds no connection to the database",
	}
	if len(problems) != len(want) {
		t.Fatalf("checkLogs: %q, want %d problems", problems, len(want))
	}
	for i := range want {
		if !strings.HasPrefix(problems[i], want[i]) {
			t.Errorf("problem %d is %q, want one that starts %q", i, problems[i], want[i])
		}
	}
	if !strings.HasSuffix(problems[0], tracedDNS) {
		t.Errorf("the problem of the DNS server does not quote its line: %q", problems[0])
	}

	// The logs of a label are of one server, which a retried test started
	// anew: one of a start that failed before it reached the database, empty,
	// passes beside the retry's, but not without it.
	dir = t.TempDir()
	write(dir, "server-0b0a4f6e-6a0e-4d0c-9a59-6f1d3c1a2b3c.log", tracedTCP4)
	write(dir, "peer-1c1b5a7f-7b1f-4e1d-8b6a-7a2e4d2b3c4d.log", tracedTCP6)
	write(dir, "storycreep_e2e_lan-2d2c6b80-8c20-4f2e-9c7b-8b3f5e3c4d5e.log")
	write(dir, "storycreep_e2e_lan-3e3d7c91-9d31-4a3f-8d8c-9c4a6f4d5e6f.log", tracedTCP4)
	write(dir, "storycreep_e2e_tls-4f4e8da2-ae42-4b40-9e9d-ad5b7a5e6f70.log")
	write(dir, "storycreep_e2e_tls-5a5f9eb3-bf53-4c51-8fae-be6c8b6f7081.log")
	problems, _, _ = checkLogs(dir, dbs)
	want = []string{"no log of the server storycreep_e2e_tls holds a connection to the database, of " +
		filepath.Join(dir, "storycreep_e2e_tls-4f4e8da2-ae42-4b40-9e9d-ad5b7a5e6f70.log") + ", " +
		filepath.Join(dir, "storycreep_e2e_tls-5a5f9eb3-bf53-4c51-8fae-be6c8b6f7081.log") + ":"}
	if len(problems) != len(want) || !strings.HasPrefix(problems[0], want[0]) {
		t.Errorf("checkLogs of the logs of retried servers: %q, want %q", problems, want)
	}

	// A call that a server was killed at the start of passes, but is no
	// connection to the database, and one that it was killed in is checked.
	dir = t.TempDir()
	write(dir, "server-1.log", tracedTCP4, tracedKilled)
	write(dir, "peer-2.log", cutTCP4, tracedKilled)
	if problems, logs, conns := checkLogs(dir, dbs); len(problems) != 0 || logs != 2 || conns != 2 {
		t.Errorf("killed servers: %q, %d logs, %d connections; want none, 2, and 2", problems, logs, conns)
	}
	write(dir, "storycreep_e2e_killed-3.log", tracedKilled)
	write(dir, "storycreep_e2e_lan-4.log", tracedTCP4, tracedKilled, cutRemote)
	problems, _, _ = checkLogs(dir, dbs)
	want = []string{
		filepath.Join(dir, "storycreep_e2e_lan-4.log") + ":3: a TCP connection to 172.66.147.243:5432",
		filepath.Join(dir, "storycreep_e2e_killed-3.log") + " holds no connection to the database",
	}
	if len(problems) != len(want) {
		t.Fatalf("checkLogs of killed servers: %q, want %d problems", problems, len(want))
	}
	for i := range want {
		if !strings.HasPrefix(problems[i], want[i]) {
			t.Errorf("problem %d of killed servers is %q, want one that starts %q", i, problems[i], want[i])
		}
	}

	dir = t.TempDir()
	write(dir, "server-1.log", tracedTCP4)
	write(dir, "storycreep_e2e_lan-3.log", "garbage")
	problems, _, _ = checkLogs(dir, dbs)
	want = []string{
		dir + " has no peer-*.log",
		filepath.Join(dir, "storycreep_e2e_lan-3.log") + ": line 1 is no connect() that the check reads",
	}
	if len(problems) != len(want) {
		t.Fatalf("checkLogs: %q, want %d problems", problems, len(want))
	}
	for i := range want {
		if !strings.HasPrefix(problems[i], want[i]) {
			t.Errorf("problem %d is %q, want one that starts %q", i, problems[i], want[i])
		}
	}
}
