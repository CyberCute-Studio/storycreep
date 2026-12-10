package cli

import "golang.org/x/sys/unix"

// diskSpace returns how many bytes of the file system that holds path an
// unprivileged user may still write, and how many it has. Linux counts the
// blocks in fragments of Frsize bytes, which Bsize, the size that the file
// system reads and writes best, need not be, as on NFS.
func diskSpace(path string) (free, total uint64, err error) {
	var st unix.Statfs_t
	if err := unix.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	size := uint64(st.Frsize) //nolint:gosec // a fragment's size is positive
	if size == 0 {
		size = uint64(st.Bsize) //nolint:gosec // a block's size is positive
	}
	return st.Bavail * size, st.Blocks * size, nil
}
