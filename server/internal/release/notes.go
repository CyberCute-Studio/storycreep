package release

import "fmt"

// repository is the repository's address on GitHub.
const repository = "https://github.com/CyberCute-Studio/storycreep"

// Notes returns the notes of the release v on GitHub, in Markdown: its note
// of the repository at root, which the changelog shows too, and how to run
// it.
func Notes(root string, v Version) (string, error) {
	n, ok, err := ReadNote(root, v)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", fmt.Errorf("%s holds no note of %s", NotesDir, v)
	}
	guide := fmt.Sprintf("%s/blob/%s/deploy/README.md", repository, v.Tag())
	return fmt.Sprintf(`%s

### Running it

The container image is `+"`%s:%s`"+`, for linux/amd64 and linux/arm64. [Run it with Docker Compose](%s), or [upgrade an instance](%s#upgrading), which says how to back it up first.
`, n.Body, Image, v, guide, guide), nil
}
