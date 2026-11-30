extends GutTest

# The private addresses, to which plain HTTP needs no opt-in (PRD
# NFR-SEC-18): loopback, private, and link-local, as Go's net.IP has them.

const Addresses := preload("res://addons/storycreep/editor/connection/addresses.gd")


# Verifies: NFR-SEC-18
func test_loopback_private_and_link_local_addresses_are_private():
	for a in ["127.0.0.1", "127.255.0.9", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.254",
			"192.168.0.1", "192.168.255.255", "169.254.10.20", "::1", "0:0:0:0:0:0:0:1", "fc00::1",
			"fd12:3456:789a::5", "FD00::1", "fe80::1", "fe80::1%eth0", "febf::1", "::ffff:192.168.1.20",
			"::ffff:10.1.2.3", "::ffff:127.0.0.1"]:
		assert_true(Addresses.is_private(a), a)


# Verifies: NFR-SEC-18
func test_other_addresses_are_not_private():
	for a in ["8.8.8.8", "1.1.1.1", "203.0.113.10", "172.15.255.255", "172.32.0.1", "192.167.1.1",
			"169.253.1.1", "100.64.0.1", "0.0.0.0", "255.255.255.255", "::", "2001:db8::1", "fec0::1",
			"ff02::1", "::ffff:8.8.8.8", "::ffff:203.0.113.10", "64:ff9b::a00:1"]:
		assert_false(Addresses.is_private(a), a)


func test_what_is_not_an_address_is_not_private():
	for a in ["", "localhost", "nas.local", "192.168.1", "192.168.1.1.1", "192.168.01.1", "256.1.1.1",
			"+1.2.3.4", "1.2.3.4 ", "1::2::3", "12345::1", "g::1", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7",
			"::ffff:999.1.1.1", ":::1", "[::1]", "1.2.3.4::5", "1.2.3.4::", "192.168.1.20::1", "::1.2.3.4:5"]:
		assert_false(Addresses.is_private(a), "'%s'" % a)
		assert_false(Addresses.is_address(a), "'%s'" % a)


func test_link_local_ipv6_addresses_are_known():
	for a in ["fe80::1", "FE80::1%eth0", "febf:ffff::1"]:
		assert_true(Addresses.is_link_local6(a), a)
	for a in ["fd00::1", "fec0::1", "::1", "169.254.10.20", "::ffff:169.254.10.20", "nas.local", ""]:
		assert_false(Addresses.is_link_local6(a), a)


func test_ipv6_addresses_are_read_whole():
	assert_eq(Addresses.ipv6("::1"), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
	assert_eq(Addresses.ipv6("fd00:1::2:3"), [0xfd, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 3])
	assert_eq(Addresses.ipv6("1:2:3:4:5:6:7:8"), [0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8])
	assert_eq(Addresses.ipv6("::ffff:192.168.1.20"), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 168, 1, 20])
	assert_eq(Addresses.ipv6("1:2:3:4:5:6:1.2.3.4"), [0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 1, 2, 3, 4])
	assert_eq(Addresses.ipv4("192.168.1.20"), [192, 168, 1, 20])


# Godot's HTTP client refuses a host shorter than four characters, as ::1, so
# the HTTP layer connects to an IPv6 address written whole.
func test_ipv6_addresses_are_written_whole():
	assert_eq(Addresses.ipv6_full("::1"), "0:0:0:0:0:0:0:1")
	assert_eq(Addresses.ipv6_full("FD00:1::2:3"), "fd00:1:0:0:0:0:2:3")
	assert_eq(Addresses.ipv6_full("fe80::1%eth0"), "fe80:0:0:0:0:0:0:1")
	assert_eq(Addresses.ipv6_full("::ffff:192.168.1.20"), "0:0:0:0:0:ffff:c0a8:114")
	assert_eq(Addresses.ipv6_full("192.168.1.20"), "")
	assert_eq(Addresses.ipv6_full("nas.local"), "")


# An instance URL writes an IPv6 address as browsers do, and as RFC 5952 does
# but for an IPv4 address mapped into IPv6, which browsers write in hex, so
# that each address has one URL.
func test_ipv6_addresses_are_written_as_rfc_5952_does():
	var cases := {
		"FD00:0:0:0:0:0:0:0005": "fd00::5",
		"0:0:0:0:0:0:0:1": "::1",
		"::": "::",
		"1:0:0:2:0:0:0:3": "1:0:0:2::3",
		"1:0:0:2:0:0:3:4": "1::2:0:0:3:4",
		"1:0:2:3:4:5:6:7": "1:0:2:3:4:5:6:7",
		"fd00:1:2:3:4:5:6:0": "fd00:1:2:3:4:5:6:0",
		"fe80::1%eth0": "fe80::1",
		"::ffff:192.168.1.20": "::ffff:c0a8:114",
		"2001:db8:0:0:1:0:0:0": "2001:db8:0:0:1::",
		"192.168.1.20": "",
		"nas.local": "",
	}
	for text in cases:
		assert_eq(Addresses.ipv6_text(text), cases[text], text)
