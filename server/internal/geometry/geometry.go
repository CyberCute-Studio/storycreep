// Package geometry holds the numbers of what is placed on a board's canvas, a
// node (package node) or an annotation (package annotation): its position and
// its size, in units of the canvas, each read from a payload exactly as the
// decimal that it is written as, kept to 2 decimal places, and written back
// without its trailing zeros, so that one position is written one way (PRD
// FR-EDIT-02 AC4).
package geometry

import (
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strconv"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/input"
	"github.com/CyberCute-Studio/storycreep/server/internal/value"
)

// The bounds of a position and a size, in units of the canvas, which the
// database holds them to as well (migrations 00023 and 00051), so that the
// undo of a change of one, which sets the stored one back, holds none that
// the payload's schema refuses: change them all at once.
const (
	// MaxCoordinate is the greatest distance from the canvas's origin, either
	// way, of a position.
	MaxCoordinate = 1_000_000_000
	// MinLength and MaxLength are the least and the greatest width or height.
	MinLength = 1
	MaxLength = 100_000
)

// Coord is a coordinate of a position, a number from -MaxCoordinate to
// MaxCoordinate, as a payload writes it, which is kept to 2 decimal places
// (PRD FR-EDIT-02 AC4), or none, as the zero Coord is. A payload's is read
// exactly as the decimal that it is written as, rounded half away from zero,
// so that 0.125 is 0.13 however a double would hold it, and the same position
// written as 240, 240.0, or 2.4e2 is the same, which is written back without
// its trailing zeros, as 240 (§6.2).
type Coord struct {
	raw string
}

// Length is a width or a height, a number from MinLength to MaxLength, as a
// payload writes it, which is kept to 2 decimal places as a Coord is, or
// none, as the zero Length is.
type Length struct {
	raw string
}

// numberSchema returns a new schema of a number from least to most. Each
// field of a Coord or a Length has one of its own, since huma writes the
// field's tags, as its doc, into the schema that it is given.
func numberSchema(least, most float64) *huma.Schema {
	return &huma.Schema{Type: huma.TypeNumber, Minimum: &least, Maximum: &most}
}

// Schema gives huma the schema of a Coord (huma.SchemaProvider), which
// validates a command's payload and describes the field in the OpenAPI
// document.
func (Coord) Schema(huma.Registry) *huma.Schema { return numberSchema(-MaxCoordinate, MaxCoordinate) }

// Schema gives huma the schema of a Length (huma.SchemaProvider).
func (Length) Schema(huma.Registry) *huma.Schema { return numberSchema(MinLength, MaxLength) }

// UnmarshalJSON keeps the JSON of the coordinate as it is, which a payload's
// Check reads (Hundredths), as value.Value keeps a value's.
func (c *Coord) UnmarshalJSON(data []byte) error {
	c.raw = string(data)
	return nil
}

// UnmarshalJSON keeps the JSON of the length as it is, as a Coord does.
func (l *Length) UnmarshalJSON(data []byte) error {
	l.raw = string(data)
	return nil
}

// MarshalJSON writes the coordinate as it was read, a payload's as the client
// wrote it, which the operation log keeps, or as a stored one is shown,
// without trailing zeros, or null for none.
func (c Coord) MarshalJSON() ([]byte, error) { return marshalNumber(c.raw) }

// MarshalJSON writes the length as a Coord's MarshalJSON writes a
// coordinate.
func (l Length) MarshalJSON() ([]byte, error) { return marshalNumber(l.raw) }

func marshalNumber(raw string) ([]byte, error) {
	if raw == "" {
		return []byte("null"), nil
	}
	return []byte(raw), nil
}

// IsZero reports whether c is none, so that a field that a payload left out,
// tagged omitzero, stays out when the pipeline encodes the payload again.
func (c Coord) IsZero() bool { return c.raw == "" }

// IsZero reports whether l is none, as Coord.IsZero does.
func (l Length) IsZero() bool { return l.raw == "" }

// CoordOf returns the coordinate of n hundredths, as a stored one is shown.
func CoordOf(n int64) Coord { return Coord{raw: Format(n)} }

// LengthOf returns the length of n hundredths, as a stored one is shown.
func LengthOf(n int64) Length { return Length{raw: Format(n)} }

// Hundredths returns the coordinate c, a payload's, in hundredths of a unit,
// rounded half away from zero, or says what is wrong with it.
func (c Coord) Hundredths() (int64, string) {
	return hundredthsWithin(c.raw, -MaxCoordinate, MaxCoordinate)
}

// Hundredths returns the length l, a payload's, in hundredths of a unit, as
// Coord.Hundredths does.
func (l Length) Hundredths() (int64, string) {
	return hundredthsWithin(l.raw, MinLength, MaxLength)
}

// hundredthsWithin returns raw, a JSON number, in hundredths of a unit,
// rounded half away from zero, if it is one from least to most, as the
// decimal that it is written as, before it is rounded, or says what is wrong
// with it. Rounded, it is within the bounds too, which are whole. Its
// schema's minimum and maximum, which the pipeline checks first, take the
// double nearest to it: a bound is a double, so the schema refuses no number
// that this takes, but takes one beyond a bound by less than a double tells
// apart, as 1000000000.0000000001, which this refuses, as PRD FR-EDIT-02's
// bounds of the decimal as written do.
func hundredthsWithin(raw string, least, most int64) (int64, string) {
	if !jsonNumber.MatchString(raw) {
		return 0, "is not a number"
	}
	n, problem := toHundredths(raw)
	if problem != "" {
		return 0, problem
	}
	// toHundredths took the number's form, which bounds how long its exact
	// value is.
	exact, ok := new(big.Rat).SetString(raw)
	if !ok || exact.Cmp(big.NewRat(least, 1)) < 0 || exact.Cmp(big.NewRat(most, 1)) > 0 {
		return 0, fmt.Sprintf("is not a number from %d to %d", least, most)
	}
	return n, ""
}

// jsonNumber is the form of a JSON number (RFC 8259), which its schema says
// that a payload's coordinate is, and which a step of an inverse writes.
var jsonNumber = regexp.MustCompile(`^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$`)

// The bounds of how a number of a position or a size is written, which are
// those of a value's (package value): no number needs more characters, or a
// greater exponent, either way, so that one that has them is refused rather
// than read at length.
const (
	maxNumberLength = value.MaxNumberLength
	maxExponent     = value.MaxExponent
)

// maxHundredthsDigits is how many digits a number of hundredths that a bound
// takes has at most, which leaves an int64 room.
const maxHundredthsDigits = 15

// toHundredths returns raw, a JSON number, in hundredths of a unit, rounded
// half away from zero, read exactly as the decimal that it is written as, or
// says why it is not one of maxHundredthsDigits digits at most: that it is
// written with more than maxNumberLength characters, or with an exponent
// beyond ±maxExponent, or that it is too large.
func toHundredths(raw string) (int64, string) {
	const tooLarge = "is too large for a position or a size"
	if len(raw) > maxNumberLength {
		return 0, fmt.Sprintf("is written with more than %d characters", maxNumberLength)
	}
	s, negative := strings.CutPrefix(raw, "-")
	mantissa, exponent := s, ""
	if i := strings.IndexAny(s, "eE"); i >= 0 {
		mantissa, exponent = s[:i], s[i+1:]
	}
	e := 0
	if exponent != "" {
		digits := strings.TrimLeft(strings.TrimLeft(exponent, "+-"), "0")
		n, err := strconv.Atoi(digits)
		if digits != "" && (err != nil || n > maxExponent) {
			return 0, fmt.Sprintf("is written with an exponent beyond ±%d", maxExponent)
		}
		if strings.HasPrefix(exponent, "-") {
			n = -n
		}
		e = n
	}
	whole, fraction, _ := strings.Cut(mantissa, ".")
	digits := strings.TrimLeft(whole+fraction, "0")
	if digits == "" {
		return 0, ""
	}
	// The value is digits times ten to the power of shift, in hundredths,
	// which the bounds of the number's length and its exponent bound.
	shift := e - len(fraction) + 2
	var n int64
	if shift >= 0 {
		if len(digits)+shift > maxHundredthsDigits {
			return 0, tooLarge
		}
		n, _ = strconv.ParseInt(digits+strings.Repeat("0", shift), 10, 64)
	} else {
		keep := len(digits) + shift
		if keep > maxHundredthsDigits {
			return 0, tooLarge
		}
		// The first digit cut off rounds the rest up when it is 5 or more,
		// since what follows it can only add to it.
		first := byte('0')
		if keep >= 0 {
			first = digits[keep]
			n, _ = strconv.ParseInt("0"+digits[:keep], 10, 64)
		}
		if first >= '5' {
			n++
		}
	}
	if negative {
		n = -n
	}
	return n, ""
}

// Format writes n hundredths as a JSON number, without trailing
// zeros after its point, or without its point if it is integral, as 240,
// 120.5, or -0.05.
func Format(n int64) string {
	sign := ""
	if n < 0 {
		sign, n = "-", -n
	}
	whole, cents := n/100, n%100
	switch {
	case cents == 0:
		return sign + strconv.FormatInt(whole, 10)
	case cents%10 == 0:
		return fmt.Sprintf("%s%d.%d", sign, whole, cents/10)
	}
	return fmt.Sprintf("%s%d.%02d", sign, whole, cents)
}

// Numeric returns n hundredths as a column of numeric(12, 2).
func Numeric(n int64) pgtype.Numeric {
	return pgtype.Numeric{Int: big.NewInt(n), Exp: -2, Valid: true}
}

// FromNumeric returns the column n of numeric(12, 2), which is not null, in
// hundredths of a unit.
func FromNumeric(n pgtype.Numeric) (int64, error) {
	if !n.Valid || n.NaN || n.InfinityModifier != pgtype.Finite || n.Int == nil {
		return 0, errors.New("geometry: a number of a position or a size is not finite")
	}
	v := new(big.Int).Set(n.Int)
	ten := big.NewInt(10)
	switch e := int(n.Exp) + 2; {
	case e > 0:
		v.Mul(v, new(big.Int).Exp(ten, big.NewInt(int64(e)), nil))
	case e < 0:
		var rem big.Int
		v.QuoRem(v, new(big.Int).Exp(ten, big.NewInt(int64(-e)), nil), &rem)
		if rem.Sign() != 0 {
			return 0, errors.New("geometry: a number of a position or a size has more than 2 decimal places")
		}
	}
	if !v.IsInt64() {
		return 0, errors.New("geometry: a number of a position or a size is out of range")
	}
	return v.Int64(), nil
}

// CheckPosition returns the problems of a payload's position, x and y, at the
// field at: each coordinate is a number within the bounds.
func CheckPosition(at string, x, y Coord) input.FieldErrors {
	var errs input.FieldErrors
	for _, c := range []struct {
		name  string
		coord Coord
	}{{"x", x}, {"y", y}} {
		if _, problem := c.coord.Hundredths(); problem != "" {
			errs = append(errs, input.FieldError{Field: at + "." + c.name, Message: problem})
		}
	}
	return errs
}

// CheckSize returns the problems of a payload's size, width and height, at the
// field at: each is a number within the bounds.
func CheckSize(at string, width, height Length) input.FieldErrors {
	var errs input.FieldErrors
	for _, l := range []struct {
		name   string
		length Length
	}{{"width", width}, {"height", height}} {
		if _, problem := l.length.Hundredths(); problem != "" {
			errs = append(errs, input.FieldError{Field: at + "." + l.name, Message: problem})
		}
	}
	return errs
}

// PositionColumns returns the payload's position x and y, which CheckPosition
// took, as columns.
func PositionColumns(x, y Coord) (pgtype.Numeric, pgtype.Numeric) {
	px, _ := x.Hundredths()
	py, _ := y.Hundredths()
	return Numeric(px), Numeric(py)
}

// SizeColumns returns the payload's size width and height, which CheckSize
// took, as columns.
func SizeColumns(width, height Length) (pgtype.Numeric, pgtype.Numeric) {
	w, _ := width.Hundredths()
	h, _ := height.Hundredths()
	return Numeric(w), Numeric(h)
}

// PositionOf returns the position of the columns x and y, which are not null,
// as a stored one is shown.
func PositionOf(x, y pgtype.Numeric) (Coord, Coord, error) {
	px, err := FromNumeric(x)
	if err != nil {
		return Coord{}, Coord{}, err
	}
	py, err := FromNumeric(y)
	if err != nil {
		return Coord{}, Coord{}, err
	}
	return CoordOf(px), CoordOf(py), nil
}

// SizeOf returns the size of the columns width and height, which are not null,
// as a stored one is shown.
func SizeOf(width, height pgtype.Numeric) (Length, Length, error) {
	w, err := FromNumeric(width)
	if err != nil {
		return Length{}, Length{}, err
	}
	h, err := FromNumeric(height)
	if err != nil {
		return Length{}, Length{}, err
	}
	return LengthOf(w), LengthOf(h), nil
}

// Same reports whether the columns a and b hold the same number, or are both
// null.
func Same(a, b pgtype.Numeric) bool {
	if a.Valid != b.Valid {
		return false
	}
	if !a.Valid {
		return true
	}
	x, errA := FromNumeric(a)
	y, errB := FromNumeric(b)
	return errA == nil && errB == nil && x == y
}
