package git

import "strings"

// UserName returns the repository's configured git user.name, trimmed, or "" on error or if unset.
func (r *Repo) UserName() string {
	out, err := r.runEnv(optionalLocksOff, "config", "user.name")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(out)
}
