//go:build !linux && !darwin && !windows

package cli

import "errors"

// diskSpace returns an error: doctor reads the free space of a disk on Linux,
// macOS, and Windows, where the server runs, and on no other system, whose
// file systems count their blocks each in a way of its own.
func diskSpace(string) (free, total uint64, err error) {
	return 0, 0, errors.New("doctor reads it on Linux, macOS, and Windows alone")
}
