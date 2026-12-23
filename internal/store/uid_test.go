package store

import (
	"database/sql"
	"strings"
	"testing"
	"time"
)

func TestNewUIDFormatAndUniqueness(t *testing.T) {
	seen := make(map[string]bool, 50)
	for i := 0; i < 50; i++ {
		uid := NewUID()
		parts := strings.Split(uid, "-")
		if len(parts) != 5 || len(uid) != 36 {
			t.Fatalf("unexpected UUID format: %q", uid)
		}
		if parts[2][0] != '4' {
			t.Fatalf("expected UUID v4, got %q", uid)
		}
		if seen[uid] {
			t.Fatalf("duplicate UUID generated: %q", uid)
		}
		seen[uid] = true
	}
}

func TestUIDHelpersAndUpserts(t *testing.T) {
	s := openTemp(t)
	t0 := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)

	// UpsertReviewByUID inserts and matches by UID.
	rUID := NewUID()
	rev, changed, err := s.UpsertReviewByUID(Review{
		UID:       rUID,
		RepoPath:  "/repo",
		BaseRef:   "main",
		HeadRef:   "feat",
		HeadSHA:   "aaa",
		Status:    StatusDraft,
		Summary:   "v1",
		CreatedAt: t0,
		UpdatedAt: t0,
	})
	if err != nil || !changed || rev.UID != rUID {
		t.Fatalf("UpsertReviewByUID insert = (%+v, %v, %v)", rev, changed, err)
	}

	// Older update is ignored.
	_, changed, err = s.UpsertReviewByUID(Review{
		UID:       rUID,
		RepoPath:  "/repo",
		BaseRef:   "main",
		HeadRef:   "feat",
		HeadSHA:   "old",
		Status:    StatusDraft,
		Summary:   "stale",
		CreatedAt: t0,
		UpdatedAt: t0,
	})
	if err != nil || changed {
		t.Fatalf("expected stale review upsert to be ignored, got changed=%v err=%v", changed, err)
	}

	// Newer update wins.
	rev, changed, err = s.UpsertReviewByUID(Review{
		UID:       rUID,
		RepoPath:  "/repo",
		BaseRef:   "main",
		HeadRef:   "feat",
		HeadSHA:   "bbb",
		Status:    StatusExported,
		Summary:   "v2",
		CreatedAt: t0,
		UpdatedAt: t1,
	})
	if err != nil || !changed || rev.Summary != "v2" || rev.Status != StatusExported {
		t.Fatalf("expected newer review upsert to apply, got (%+v, %v, %v)", rev, changed, err)
	}

	// Comment upsert, resolved tie-breaker, and tombstone delete.
	cUID := NewUID()
	c, changed, err := s.UpsertCommentByUID(Comment{
		UID:       cUID,
		ReviewID:  rev.ID,
		FilePath:  "main.go",
		StartLine: 1,
		EndLine:   2,
		Type:      CommentBug,
		Body:      "bug",
		Author:    "alice",
		Resolved:  false,
		Side:      SideIndex,
		CreatedAt: t0,
		UpdatedAt: t0,
	}, false)
	if err != nil || !changed || c.Side != SideIndex {
		t.Fatalf("UpsertCommentByUID insert = (%+v, %v, %v)", c, changed, err)
	}

	// Same updated_at with toggled resolved updates resolved.
	c, changed, err = s.UpsertCommentByUID(Comment{
		UID:       cUID,
		ReviewID:  rev.ID,
		FilePath:  "main.go",
		StartLine: 1,
		EndLine:   2,
		Type:      CommentBug,
		Body:      "bug",
		Author:    "alice",
		Resolved:  true,
		Side:      SideIndex,
		CreatedAt: t0,
		UpdatedAt: t0,
	}, false)
	if err != nil || !changed || !c.Resolved {
		t.Fatalf("expected resolved toggle to sync on equal timestamp, got (%+v, %v, %v)", c, changed, err)
	}

	// Reply upsert and delete.
	repUID := NewUID()
	rep, changed, err := s.UpsertReplyByUID(Reply{
		UID:       repUID,
		CommentID: c.ID,
		Body:      "fixed",
		Author:    "bob",
		CreatedAt: t0,
		UpdatedAt: t0,
	}, false)
	if err != nil || !changed || rep.UID != repUID {
		t.Fatalf("UpsertReplyByUID insert = (%+v, %v, %v)", rep, changed, err)
	}
	if _, changed, err := s.UpsertReplyByUID(Reply{UID: repUID}, true); err != nil || !changed {
		t.Fatalf("UpsertReplyByUID delete = (%v, %v)", changed, err)
	}
	if _, err := s.GetReplyByUID(repUID); err != sql.ErrNoRows {
		t.Fatalf("expected ErrNoRows after reply delete, got %v", err)
	}

	// Tombstone comment delete.
	if _, changed, err := s.UpsertCommentByUID(Comment{UID: cUID}, true); err != nil || !changed {
		t.Fatalf("UpsertCommentByUID delete = (%v, %v)", changed, err)
	}
	if _, err := s.GetCommentByUID(cUID); err != sql.ErrNoRows {
		t.Fatalf("expected ErrNoRows after comment delete, got %v", err)
	}
}
