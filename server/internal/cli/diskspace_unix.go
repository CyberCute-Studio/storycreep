//go:build unix

package cli

import "golang.org/x/sys/unix"

// diskSpace returns how many bytes of the file system that holds path an
// unprivileged user may still write, and how many it has.
func diskSpace(path string) (free, total uint64, err error) {
	var st unix.Statfs_t
	if err := unix.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	size := uint64(st.Bsize) //nolint:gosec // a block's size is positive
	return st.Bavail * size, st.Blocks * size, nil
}
