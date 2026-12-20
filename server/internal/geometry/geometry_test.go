package geometry

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestHundredths checks that a coordinate is read exactly as the decimal
// that it is written as, rounded half away from zero to 2 decimal places,
// however it is written, that one outside its bounds, or not a number, or
// written beyond the bounds of a number's form, is refused, and that it is
// written back without trailing zeros, so that one position is written one
// way (PRD FR-EDIT-02 AC4).
//
// Verifies: FR-EDIT-02/AC4
func TestHundredths(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		raw  string
		want int64
		out  string
	}{
		{"240", 24000, "240"},
		{"240.0", 24000, "240"},
		{"2.4e2", 24000, "240"},
		{"2400E-1", 24000, "240"},
		{"240.004", 24000, "240"},
		{"240.005", 24001, "240.01"},
		{"0.125", 13, "0.13"},
		{"-0.125", -13, "-0.13"},
		{"1.005", 101, "1.01"},
		{"120.5", 12050, "120.5"},
		{"120.50", 12050, "120.5"},
		{"-0.004", 0, "0"},
		{"-0", 0, "0"},
		{"0.0049999999999999999999999", 0, "0"},
		{"1e-999", 0, "0"},
		{"0.30000000000000004", 30, "0.3"},
		{"1000000000", 100000000000, "1000000000"},
		{"-1000000000.00", -100000000000, "-1000000000"},
		{"999999999.995", 100000000000, "1000000000"},
	} {
		got, problem := Coord{raw: c.raw}.Hundredths()
		if problem != "" || got != c.want {
			t.Errorf("%s reads as %d (%q), want %d", c.raw, got, problem, c.want)
			continue
		}
		if out, err := json.Marshal(CoordOf(got)); err != nil || string(out) != c.out {
			t.Errorf("%s is written as %s (%v), want %s", c.raw, out, err, c.out)
		}
	}
	// The bounds hold the number as it is written, before it is rounded, even
	// one that the schema's minimum and maximum, which take the double
	// nearest to it, take, as 1000000000.0000000001.
	for _, raw := range []string{"1000000000.01", "-1000000000.005", "-1000000000.004", "1000000000.0000000001",
		"1e10", "1e999", `"1"`, "null", "true", "01", "1.", ".5", "+1", "0x10", "1e1000", "1e-1000",
		"1e99999999999999999999", "1e-99999999999999999999", "1" + strings.Repeat("0", 327)} {
		if got, problem := (Coord{raw: raw}).Hundredths(); problem == "" {
			t.Errorf("%s reads as %d, want it refused", raw, got)
		}
	}
	for _, c := range []struct {
		raw string
		ok  bool
	}{{"1", true}, {"1.004", true}, {"0.995", false}, {"0.999999999999999999", false}, {"100000", true},
		{"99999.995", true}, {"100000.004", false}, {"0", false}, {"-1", false}} {
		if _, problem := (Length{raw: c.raw}).Hundredths(); (problem == "") != c.ok {
			t.Errorf("the length %s: %q, want it taken %v", c.raw, problem, c.ok)
		}
	}
}

// TestNumeric checks that hundredths are written to the database as a
// numeric with 2 decimal places, and read back from one whatever its scale.
func TestNumeric(t *testing.T) {
	t.Parallel()
	for _, n := range []int64{0, 1, -1, 12050, -100000000000, 100000000000} {
		got, err := FromNumeric(Numeric(n))
		if err != nil || got != n {
			t.Errorf("%d reads back as %d, %v", n, got, err)
		}
	}
	scaled := Numeric(12050)
	scaled.Int.SetInt64(1205)
	scaled.Exp = -1
	if got, err := FromNumeric(scaled); err != nil || got != 12050 {
		t.Errorf("120.5 with a scale of 1 reads as %d, %v", got, err)
	}
	scaled.Int.SetInt64(121)
	scaled.Exp = 2
	if got, err := FromNumeric(scaled); err != nil || got != 1210000 {
		t.Errorf("12100 with an exponent of 2 reads as %d, %v", got, err)
	}
	scaled.Int.SetInt64(12051)
	scaled.Exp = -3
	if _, err := FromNumeric(scaled); err == nil {
		t.Error("a number with 3 decimal places reads")
	}
}
