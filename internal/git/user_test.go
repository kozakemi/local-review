package git

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func initTestRepo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run("init")
	run("config", "user.name", "Test Reviewer")
	run("config", "user.email", "test@example.com")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run("add", "a.txt")
	run("commit", "-m", "init")
	return dir
}

func TestUserName(t *testing.T) {
	dir := initTestRepo(t)
	r := New(dir)
	if got := r.UserName(); got != "Test Reviewer" {
		t.Fatalf("UserName() = %q, want %q", got, "Test Reviewer")
	}
}

func TestLocalReviewDirExcludedFromDiffAndFingerprint(t *testing.T) {
	dir := initTestRepo(t)
	r := New(dir)

	fpBefore, err := r.WorktreeFingerprint()
	if err != nil {
		t.Fatalf("WorktreeFingerprint before: %v", err)
	}

	reviewFile := filepath.Join(dir, ".local-review", "reviews", "abc", "meta.json")
	if err := os.MkdirAll(filepath.Dir(reviewFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(reviewFile, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	files, err := r.DiffWorktree("HEAD")
	if err != nil {
		t.Fatalf("DiffWorktree untracked: %v", err)
	}
	if len(files) != 0 {
		t.Fatalf("expected .local-review to be excluded from DiffWorktree, got %+v", files)
	}

	fpAfterUntracked, err := r.WorktreeFingerprint()
	if err != nil {
		t.Fatalf("WorktreeFingerprint after untracked: %v", err)
	}
	if fpAfterUntracked != fpBefore {
		t.Fatalf("expected WorktreeFingerprint to ignore untracked .local-review file")
	}

	// Stage and commit the review JSON file; ensure Diff still excludes it.
	cmd := exec.Command("git", "-C", dir, "add", ".local-review")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git add: %v\n%s", err, out)
	}
	files, err = r.DiffStaged("HEAD")
	if err != nil {
		t.Fatalf("DiffStaged: %v", err)
	}
	if len(files) != 0 {
		t.Fatalf("expected .local-review to be excluded from DiffStaged, got %+v", files)
	}

	cmd = exec.Command("git", "-C", dir, "commit", "-m", "add review")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git commit: %v\n%s", err, out)
	}
	files, err = r.Diff("HEAD~1", "HEAD")
	if err != nil {
		t.Fatalf("Diff: %v", err)
	}
	if len(files) != 0 {
		t.Fatalf("expected .local-review to be excluded from Diff, got %+v", files)
	}
}
