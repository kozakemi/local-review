package reposync

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"local-review/internal/store"
)

func openTempStore(t *testing.T) *store.Store {
	t.Helper()
	s, err := store.Open(filepath.Join(t.TempDir(), "review.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestMetaExcludesRepoPathAndIsPrettyPrinted(t *testing.T) {
	repo := t.TempDir()
	uid := store.NewUID()
	r := store.Review{
		UID:       uid,
		RepoPath:  repo,
		BaseRef:   "main",
		HeadRef:   "feat/sync",
		HeadSHA:   "deadbeef",
		Status:    store.StatusDraft,
		Summary:   "looks good",
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
	if err := WriteReviewMeta(repo, r); err != nil {
		t.Fatalf("WriteReviewMeta: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(repo, DirName, "reviews", uid, "meta.json"))
	if err != nil {
		t.Fatalf("read meta.json: %v", err)
	}
	content := string(raw)
	if !strings.HasSuffix(content, "\n") {
		t.Error("meta.json missing trailing newline")
	}
	if !strings.Contains(content, "\n  \"uid\":") {
		t.Errorf("meta.json not indented:\n%s", content)
	}
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("unmarshal meta.json: %v", err)
	}
	if _, has := obj["repo_path"]; has {
		t.Errorf("meta.json must not contain repo_path: %v", obj)
	}
	if _, has := obj["reviewed_files"]; has {
		t.Errorf("meta.json must not contain reviewed_files: %v", obj)
	}
}

func TestTwoDatabasesRoundTripAndTombstone(t *testing.T) {
	repo := t.TempDir()
	db1 := openTempStore(t)
	db2 := openTempStore(t)

	// 1. Create review + comment in DB1 and write to repo.
	rev1, err := db1.CreateOrGetReview(repo, "main", "feat/team", "sha1")
	if err != nil {
		t.Fatalf("db1.CreateOrGetReview: %v", err)
	}
	if rev1.UID == "" {
		t.Fatal("expected rev1.UID to be populated")
	}
	if err := db1.SetReviewSummary(rev1.ID, "initial summary"); err != nil {
		t.Fatalf("SetReviewSummary: %v", err)
	}
	if err := db1.SetFilesReviewed(rev1.ID, []store.FileReviewMark{{Path: "a.go", ContentHash: "hash1"}}, true, store.SideHead); err != nil {
		t.Fatalf("SetFilesReviewed: %v", err)
	}
	rev1, err = db1.GetReview(rev1.ID)
	if err != nil {
		t.Fatalf("db1.GetReview: %v", err)
	}
	c1, err := db1.AddComment(store.Comment{
		ReviewID:  rev1.ID,
		FilePath:  "a.go",
		StartLine: 10,
		EndLine:   12,
		Snippet:   "func foo()",
		Type:      store.CommentSuggestion,
		Body:      "rename this",
		Author:    "alice",
		CommitSHA: "sha1",
		Side:      store.SideWorktree,
	})
	if err != nil {
		t.Fatalf("db1.AddComment: %v", err)
	}
	if err := WriteReviewMeta(repo, *rev1); err != nil {
		t.Fatalf("WriteReviewMeta: %v", err)
	}
	if err := WriteComment(repo, rev1.UID, *c1, false); err != nil {
		t.Fatalf("WriteComment: %v", err)
	}

	fp1 := Fingerprint(repo)
	if fp1 == "" {
		t.Fatal("expected non-empty Fingerprint")
	}

	// 2. Sync to DB2; verify review & comment arrive, reviewed_files stays local.
	changed, err := SyncFromRepo(repo, db2)
	if err != nil {
		t.Fatalf("SyncFromRepo db2: %v", err)
	}
	if !changed {
		t.Fatal("expected changed=true on initial sync to db2")
	}
	// Idempotent second sync.
	changed, err = SyncFromRepo(repo, db2)
	if err != nil {
		t.Fatalf("second SyncFromRepo db2: %v", err)
	}
	if changed {
		t.Fatal("expected changed=false on idempotent re-sync")
	}

	rev2, err := db2.GetReviewByUID(rev1.UID)
	if err != nil {
		t.Fatalf("db2.GetReviewByUID: %v", err)
	}
	if rev2.Summary != "initial summary" {
		t.Errorf("rev2.Summary = %q, want %q", rev2.Summary, "initial summary")
	}
	if len(rev2.ReviewedFiles) != 0 {
		t.Errorf("reviewed_files must not sync, got %v", rev2.ReviewedFiles)
	}
	if len(rev2.Comments) != 1 {
		t.Fatalf("len(rev2.Comments) = %d, want 1", len(rev2.Comments))
	}
	c2 := rev2.Comments[0]
	if c2.UID != c1.UID || c2.Body != "rename this" || c2.Author != "alice" || c2.Side != store.SideWorktree {
		t.Errorf("unexpected synced comment: %+v", c2)
	}

	// 3. Reply in DB2 and write to repo; sync back to DB1.
	rep2, _, err := db2.AddReply(c2.ID, "good catch, renamed", "bob")
	if err != nil {
		t.Fatalf("db2.AddReply: %v", err)
	}
	if err := WriteReply(repo, rev2.UID, c2.UID, *rep2, false); err != nil {
		t.Fatalf("WriteReply: %v", err)
	}
	fp2 := Fingerprint(repo)
	if fp2 == fp1 {
		t.Error("expected Fingerprint to change after WriteReply")
	}

	changed, err = SyncFromRepo(repo, db1)
	if err != nil {
		t.Fatalf("SyncFromRepo db1: %v", err)
	}
	if !changed {
		t.Fatal("expected changed=true syncing reply to db1")
	}
	c1After, err := db1.GetCommentByUID(c1.UID)
	if err != nil {
		t.Fatalf("db1.GetCommentByUID: %v", err)
	}
	if len(c1After.Replies) != 1 || c1After.Replies[0].Body != "good catch, renamed" || c1After.Replies[0].Author != "bob" {
		t.Fatalf("unexpected synced reply in db1: %+v", c1After.Replies)
	}

	// 4. Soft-delete comment in DB1; sync tombstone to DB2.
	if _, err := db1.DeleteComment(c1.ID); err != nil {
		t.Fatalf("db1.DeleteComment: %v", err)
	}
	if err := WriteComment(repo, rev1.UID, *c1After, true); err != nil {
		t.Fatalf("WriteComment tombstone: %v", err)
	}

	changed, err = SyncFromRepo(repo, db2)
	if err != nil {
		t.Fatalf("SyncFromRepo db2 tombstone: %v", err)
	}
	if !changed {
		t.Fatal("expected changed=true syncing tombstone to db2")
	}
	rev2After, err := db2.GetReviewByUID(rev1.UID)
	if err != nil {
		t.Fatalf("db2.GetReviewByUID after delete: %v", err)
	}
	if len(rev2After.Comments) != 0 {
		t.Fatalf("expected 0 comments in db2 after tombstone sync, got %d", len(rev2After.Comments))
	}
}

func TestFingerprintMissingDir(t *testing.T) {
	if fp := Fingerprint(t.TempDir()); fp != "" {
		t.Fatalf("expected empty fingerprint for repo without .local-review, got %q", fp)
	}
}

func TestSyncFromRepoMissingDir(t *testing.T) {
	db := openTempStore(t)
	changed, err := SyncFromRepo(t.TempDir(), db)
	if err != nil || changed {
		t.Fatalf("SyncFromRepo missing dir = (%v, %v), want (false, nil)", changed, err)
	}
}
