package node

import (
	"fmt"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/CyberCute-Studio/storycreep/server/internal/geometry"
	"github.com/CyberCute-Studio/storycreep/server/internal/input"
)

// NodePosition is where a node is on its board's canvas: its x, rightward,
// and its y, downward, in units of the canvas.
type NodePosition struct {
	X geometry.Coord `json:"x" doc:"The node's position across its board's canvas, rightward, in units of the canvas: a number from -1000000000 to 1000000000, read as the decimal that it is written as, and kept to 2 decimal places, rounded half away from zero, as 0.125 is 0.13 (PRD FR-EDIT-02 AC4). The node is shown with it written without trailing zeros, as 240 or 120.5."`
	Y geometry.Coord `json:"y" doc:"The node's position down its board's canvas, downward, in units of the canvas: a number from -1000000000 to 1000000000, read and kept as x is."`
}

// NodeSize is a node's width and height, in units of its board's canvas, or
// none, which the canvas then lays the node out by itself for: a payload
// sets both, or neither, as {}, for none.
type NodeSize struct {
	Width  geometry.Length `json:"width,omitzero" doc:"The node's width, in units of its board's canvas: a number from 1 to 100000, read and kept as a position's x is. With height, or neither of them, for none."`
	Height geometry.Length `json:"height,omitzero" doc:"The node's height, in units of its board's canvas: a number from 1 to 100000, read and kept as a position's x is. With width, or neither of them, for none."`
}

// checkPosition returns the problems of a payload's position at the field at:
// each coordinate is a number within the bounds.
func checkPosition(at string, p NodePosition) input.FieldErrors {
	return geometry.CheckPosition(at, p.X, p.Y)
}

// CheckPosition returns the problems of a payload's position at the field at,
// as a node's position's: each coordinate is a number within the bounds, as
// package clipboard checks a clipboard's positions and a paste's offset.
func CheckPosition(at string, p NodePosition) input.FieldErrors { return checkPosition(at, p) }

// Shifted returns the position p moved by offset: each coordinate the sum of
// p's and offset's, each kept to 2 decimal places as a node's is, as a paste
// places what it pastes (package clipboard), or says what is wrong with it,
// as of one beyond the bounds, at the coordinate's field, x or y. p and offset
// are positions that CheckPosition takes.
func Shifted(p, offset NodePosition) (NodePosition, input.FieldErrors) {
	var out NodePosition
	var errs input.FieldErrors
	for _, c := range []struct {
		name    string
		at, by  geometry.Coord
		shifted *geometry.Coord
	}{{"x", p.X, offset.X, &out.X}, {"y", p.Y, offset.Y, &out.Y}} {
		at, problem := c.at.Hundredths()
		by, byProblem := c.by.Hundredths()
		sum := at + by
		switch {
		case problem != "" || byProblem != "":
			errs = append(errs, input.FieldError{Field: c.name, Message: "is not a coordinate"})
		case sum < -geometry.MaxCoordinate*100 || sum > geometry.MaxCoordinate*100:
			errs = append(errs, input.FieldError{Field: c.name, Message: fmt.Sprintf("is %s once the offset is "+
				"added, beyond the bounds of a coordinate, from -%d to %d", geometry.Format(sum), geometry.MaxCoordinate,
				geometry.MaxCoordinate)})
		default:
			*c.shifted = geometry.CoordOf(sum)
		}
	}
	return out, errs
}

// checkSize returns the problems of a payload's size at the field at: both
// its width and its height, each within the bounds, or neither.
func checkSize(at string, s NodeSize) input.FieldErrors {
	switch {
	case s.Width.IsZero() && s.Height.IsZero():
		return nil
	case s.Width.IsZero():
		return field(at+".width", "is missing, which a size with a height needs")
	case s.Height.IsZero():
		return field(at+".height", "is missing, which a size with a width needs")
	}
	return geometry.CheckSize(at, s.Width, s.Height)
}

// position returns the payload's position p, which checkPosition took, as
// columns.
func position(p NodePosition) (x, y pgtype.Numeric) { return geometry.PositionColumns(p.X, p.Y) }

// size returns the payload's size s, which checkSize took, as columns, null
// for none.
func size(s NodeSize) (width, height pgtype.Numeric) {
	if s.Width.IsZero() {
		return pgtype.Numeric{}, pgtype.Numeric{}
	}
	return geometry.SizeColumns(s.Width, s.Height)
}

// positionOf returns the position of the columns x and y as a node's is
// shown.
func positionOf(x, y pgtype.Numeric) (NodePosition, error) {
	px, py, err := geometry.PositionOf(x, y)
	if err != nil {
		return NodePosition{}, err
	}
	return NodePosition{X: px, Y: py}, nil
}

// sizeOf returns the size of the columns width and height as a node's is
// shown, or nil for none.
func sizeOf(width, height pgtype.Numeric) (*NodeSize, error) {
	if !width.Valid {
		return nil, nil
	}
	w, h, err := geometry.SizeOf(width, height)
	if err != nil {
		return nil, err
	}
	return &NodeSize{Width: w, Height: h}, nil
}
