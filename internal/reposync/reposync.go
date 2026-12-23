// Package reposync mirrors shared review state between the local SQLite store
// and merge-friendly JSON files under <repo>/.local-review/.
// Personal state such as reviewed_files is never written to the repository.
package reposync

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"local-review/internal/store"
)

const (
	// DirName is the directory inside a git repository holding shared review JSON files.
	DirName = ".local-review"
	// SchemaVersion is written to meta.json for forward compatibility.
	SchemaVersion = 1
)

const timeFmt = time.RFC3339

// ReviewMeta is the on-disk representation of <review-uid>/meta.json.
// repo_path is intentionally omitted so files are portable across machines.
type ReviewMeta struct {
	Version   int                `json:"version"`
	UID       string             `json:"uid"`
	BaseRef   string             `json:"base_ref"`
	HeadRef   string             `json:"head_ref"`
	HeadSHA   string             `json:"head_sha"`
	Status    store.ReviewStatus `json:"status"`
	Summary   string             `json:"summary"`
	CreatedAt string             `json:"created_at"`
	UpdatedAt string             `json:"updated_at"`
}

// CommentFile is the on-disk representation of comments/<comment-uid>.json.
type CommentFile struct {
	UID       string            `json:"uid"`
	FilePath  string            `json:"file_path"`
	StartLine int               `json:"start_line"`
	EndLine   int               `json:"end_line"`
	Snippet   string            `json:"snippet"`
	Type      store.CommentType `json:"type"`
	Body      string            `json:"body"`
	Author    string            `json:"author"`
	Resolved  bool              `json:"resolved"`
	CommitSHA string            `json:"commit_sha"`
	Worktree  bool              `json:"worktree"`
	Indexed   bool              `json:"indexed"`
	Deleted   bool              `json:"deleted"`
	CreatedAt string            `json:"created_at"`
	UpdatedAt string            `json:"updated_at"`
}

// ReplyFile is the on-disk representation of replies/<comment-uid>_<reply-uid>.json.
type ReplyFile struct {
	UID        string `json:"uid"`
	CommentUID string `json:"comment_uid"`
	Body       string `json:"body"`
	Author     string `json:"author"`
	Deleted    bool   `json:"deleted"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
}

func reviewsDir(repoPath string) string {
	return filepath.Join(repoPath, DirName, "reviews")
}

func reviewDir(repoPath, reviewUID string) string {
	return filepath.Join(reviewsDir(repoPath), reviewUID)
}

func validUID(uid string) bool {
	if uid == "" || uid == "." || uid == ".." {
		return false
	}
	return !strings.ContainsAny(uid, `/\`) && !strings.Contains(uid, "..")
}

func formatTime(t time.Time) string {
	if t.IsZero() {
		return time.Now().UTC().Format(timeFmt)
	}
	return t.UTC().Format(timeFmt)
}

func parseTime(s string) time.Time {
	t, _ := time.Parse(timeFmt, s)
	return t
}

func writeJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')

	// Write atomically via temp file + rename so watchers never read partial JSON.
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		os.Remove(tmpPath)
		return err
	}
	return nil
}

func readJSON(path string, dst any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, dst)
}

// WriteReviewMeta writes <repo>/.local-review/reviews/<review-uid>/meta.json.
func WriteReviewMeta(repoPath string, r store.Review) error {
	if !validUID(r.UID) {
		return fmt.Errorf("reposync: invalid review uid %q", r.UID)
	}
	status := r.Status
	if status == "" {
		status = store.StatusDraft
	}
	meta := ReviewMeta{
		Version:   SchemaVersion,
		UID:       r.UID,
		BaseRef:   r.BaseRef,
		HeadRef:   r.HeadRef,
		HeadSHA:   r.HeadSHA,
		Status:    status,
		Summary:   r.Summary,
		CreatedAt: formatTime(r.CreatedAt),
		UpdatedAt: formatTime(r.UpdatedAt),
	}
	return writeJSON(filepath.Join(reviewDir(repoPath, r.UID), "meta.json"), meta)
}

// WriteComment writes <repo>/.local-review/reviews/<review-uid>/comments/<comment-uid>.json.
// When deleted is true, a tombstone with deleted=true is written instead of removing the file.
func WriteComment(repoPath, reviewUID string, c store.Comment, deleted bool) error {
	if !validUID(reviewUID) {
		return fmt.Errorf("reposync: invalid review uid %q", reviewUID)
	}
	if !validUID(c.UID) {
		return fmt.Errorf("reposync: invalid comment uid %q", c.UID)
	}
	cf := CommentFile{
		UID:       c.UID,
		FilePath:  c.FilePath,
		StartLine: c.StartLine,
		EndLine:   c.EndLine,
		Snippet:   c.Snippet,
		Type:      c.Type,
		Body:      c.Body,
		Author:    c.Author,
		Resolved:  c.Resolved,
		CommitSHA: c.CommitSHA,
		Worktree:  c.Side == store.SideWorktree,
		Indexed:   c.Side == store.SideIndex,
		Deleted:   deleted,
		CreatedAt: formatTime(c.CreatedAt),
		UpdatedAt: formatTime(c.UpdatedAt),
	}
	path := filepath.Join(reviewDir(repoPath, reviewUID), "comments", c.UID+".json")
	return writeJSON(path, cf)
}

// WriteReply writes <repo>/.local-review/reviews/<review-uid>/replies/<comment-uid>_<reply-uid>.json.
// When deleted is true, a tombstone with deleted=true is written instead of removing the file.
func WriteReply(repoPath, reviewUID, commentUID string, rep store.Reply, deleted bool) error {
	if !validUID(reviewUID) {
		return fmt.Errorf("reposync: invalid review uid %q", reviewUID)
	}
	if !validUID(commentUID) {
		return fmt.Errorf("reposync: invalid comment uid %q", commentUID)
	}
	if !validUID(rep.UID) {
		return fmt.Errorf("reposync: invalid reply uid %q", rep.UID)
	}
	rf := ReplyFile{
		UID:        rep.UID,
		CommentUID: commentUID,
		Body:       rep.Body,
		Author:     rep.Author,
		Deleted:    deleted,
		CreatedAt:  formatTime(rep.CreatedAt),
		UpdatedAt:  formatTime(rep.UpdatedAt),
	}
	name := commentUID + "_" + rep.UID + ".json"
	path := filepath.Join(reviewDir(repoPath, reviewUID), "replies", name)
	return writeJSON(path, rf)
}

// SyncFromRepo reads <repo>/.local-review/reviews/* and idempotently imports or updates
// reviews, comments, and replies into s, keyed by uid. Personal reviewed_files are untouched.
func SyncFromRepo(repoPath string, s *store.Store) (bool, error) {
	root := reviewsDir(repoPath)
	entries, err := os.ReadDir(root)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, err
	}

	changed := false
	for _, entry := range entries {
		if !entry.IsDir() || !validUID(entry.Name()) {
			continue
		}
		rDir := filepath.Join(root, entry.Name())
		var meta ReviewMeta
		if err := readJSON(filepath.Join(rDir, "meta.json"), &meta); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return changed, fmt.Errorf("read %s/meta.json: %w", entry.Name(), err)
		}
		if !validUID(meta.UID) {
			continue
		}
		rev, revChanged, err := s.UpsertReviewByUID(store.Review{
			UID:       meta.UID,
			RepoPath:  repoPath,
			BaseRef:   meta.BaseRef,
			HeadRef:   meta.HeadRef,
			HeadSHA:   meta.HeadSHA,
			Status:    meta.Status,
			Summary:   meta.Summary,
			CreatedAt: parseTime(meta.CreatedAt),
			UpdatedAt: parseTime(meta.UpdatedAt),
		})
		if err != nil {
			return changed, fmt.Errorf("upsert review %s: %w", meta.UID, err)
		}
		if revChanged {
			changed = true
		}

		// Comments first so replies can resolve parent comment_id.
		commentIDByUID := make(map[string]int64)
		cEntries, err := os.ReadDir(filepath.Join(rDir, "comments"))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return changed, fmt.Errorf("read comments dir for %s: %w", meta.UID, err)
		}
		for _, ce := range cEntries {
			if ce.IsDir() || !strings.HasSuffix(ce.Name(), ".json") || strings.HasPrefix(ce.Name(), ".tmp-") {
				continue
			}
			var cf CommentFile
			if err := readJSON(filepath.Join(rDir, "comments", ce.Name()), &cf); err != nil {
				return changed, fmt.Errorf("read comment %s: %w", ce.Name(), err)
			}
			if !validUID(cf.UID) {
				continue
			}
			side := store.SideHead
			switch {
			case cf.Indexed:
				side = store.SideIndex
			case cf.Worktree:
				side = store.SideWorktree
			}
			c, cChanged, err := s.UpsertCommentByUID(store.Comment{
				UID:       cf.UID,
				ReviewID:  rev.ID,
				FilePath:  cf.FilePath,
				StartLine: cf.StartLine,
				EndLine:   cf.EndLine,
				Snippet:   cf.Snippet,
				Type:      cf.Type,
				Body:      cf.Body,
				Author:    cf.Author,
				Resolved:  cf.Resolved,
				CommitSHA: cf.CommitSHA,
				Side:      side,
				CreatedAt: parseTime(cf.CreatedAt),
				UpdatedAt: parseTime(cf.UpdatedAt),
			}, cf.Deleted)
			if err != nil {
				return changed, fmt.Errorf("upsert comment %s: %w", cf.UID, err)
			}
			if cChanged {
				changed = true
			}
			if c != nil {
				commentIDByUID[c.UID] = c.ID
			}
		}

		// Replies next; skip orphaned replies whose parent comment is missing or tombstoned.
		repEntries, err := os.ReadDir(filepath.Join(rDir, "replies"))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return changed, fmt.Errorf("read replies dir for %s: %w", meta.UID, err)
		}
		for _, re := range repEntries {
			if re.IsDir() || !strings.HasSuffix(re.Name(), ".json") || strings.HasPrefix(re.Name(), ".tmp-") {
				continue
			}
			var rf ReplyFile
			if err := readJSON(filepath.Join(rDir, "replies", re.Name()), &rf); err != nil {
				return changed, fmt.Errorf("read reply %s: %w", re.Name(), err)
			}
			if !validUID(rf.UID) || !validUID(rf.CommentUID) {
				continue
			}
			parentID, ok := commentIDByUID[rf.CommentUID]
			if !ok {
				parent, err := s.GetCommentByUID(rf.CommentUID)
				if errors.Is(err, sql.ErrNoRows) {
					continue
				}
				if err != nil {
					return changed, fmt.Errorf("lookup parent comment %s: %w", rf.CommentUID, err)
				}
				parentID = parent.ID
				commentIDByUID[rf.CommentUID] = parentID
			}
			_, repChanged, err := s.UpsertReplyByUID(store.Reply{
				UID:       rf.UID,
				CommentID: parentID,
				Body:      rf.Body,
				Author:    rf.Author,
				CreatedAt: parseTime(rf.CreatedAt),
				UpdatedAt: parseTime(rf.UpdatedAt),
			}, rf.Deleted)
			if err != nil {
				return changed, fmt.Errorf("upsert reply %s: %w", rf.UID, err)
			}
			if repChanged {
				changed = true
			}
		}
	}

	return changed, nil
}

// Fingerprint returns a fast change signal covering file paths, sizes, and mtimes
// under <repo>/.local-review/. Returns "" if the directory does not exist.
func Fingerprint(repoPath string) string {
	root := filepath.Join(repoPath, DirName)
	var records []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".tmp-") {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			rel = path
		}
		records = append(records, fmt.Sprintf("%s:%d:%d", filepath.ToSlash(rel), info.Size(), info.ModTime().UnixNano()))
		return nil
	})
	if err != nil || len(records) == 0 {
		return ""
	}
	sort.Strings(records)
	h := sha256.New()
	for _, rec := range records {
		h.Write([]byte(rec))
		h.Write([]byte{'\n'})
	}
	return hex.EncodeToString(h.Sum(nil))
}
