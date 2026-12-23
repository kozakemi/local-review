package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"local-review/internal/reposync"
	"local-review/internal/store"
)

func doReq(t *testing.T, fn http.HandlerFunc, method, target, body string, pathIDVal int64) *httptest.ResponseRecorder {
	t.Helper()
	var buf *bytes.Reader
	if body != "" {
		buf = bytes.NewReader([]byte(body))
	} else {
		buf = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, target, buf)
	if pathIDVal > 0 {
		req.SetPathValue("id", strconv.FormatInt(pathIDVal, 10))
	}
	rec := httptest.NewRecorder()
	fn(rec, req)
	return rec
}

func TestAuthorDefaultAndPreservation(t *testing.T) {
	r := newRepo(t)
	r.write("a.txt", "hello\nworld\n")
	r.commitAll("init")
	r.git("config", "user.name", "Alice Reviewer")
	s := r.server()

	rec := doReq(t, handle(s.handleCreateReview), http.MethodPost, "/api/reviews",
		`{"repo":"`+r.name+`","base":"main","head":"main"}`, 0)
	if rec.Code != http.StatusOK {
		t.Fatalf("create review: %d %s", rec.Code, rec.Body.String())
	}
	var rev store.Review
	if err := json.Unmarshal(rec.Body.Bytes(), &rev); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name       string
		inAuthor   string
		wantAuthor string
	}{
		{"empty uses git user.name", "", "Alice Reviewer"},
		{"reviewer uses git user.name", "reviewer", "Alice Reviewer"},
		{"agent preserved", "agent", "agent"},
		{"named agent preserved", "security-review-agent", "security-review-agent"},
	}

	var firstCommentID int64
	for _, tc := range cases {
		body := `{"filePath":"a.txt","startLine":1,"endLine":1,"type":"general","body":"note","author":"` + tc.inAuthor + `"}`
		cRec := doReq(t, handle(s.handleAddComment), http.MethodPost, "/api/reviews/1/comments", body, rev.ID)
		if cRec.Code != http.StatusOK {
			t.Fatalf("%s comment: %d %s", tc.name, cRec.Code, cRec.Body.String())
		}
		var c store.Comment
		if err := json.Unmarshal(cRec.Body.Bytes(), &c); err != nil {
			t.Fatal(err)
		}
		if c.Author != tc.wantAuthor {
			t.Errorf("%s comment author = %q, want %q", tc.name, c.Author, tc.wantAuthor)
		}
		if firstCommentID == 0 {
			firstCommentID = c.ID
		}

		rBody := `{"body":"reply","author":"` + tc.inAuthor + `"}`
		rRec := doReq(t, handle(s.handleAddReply), http.MethodPost, "/api/comments/1/replies", rBody, firstCommentID)
		if rRec.Code != http.StatusOK {
			t.Fatalf("%s reply: %d %s", tc.name, rRec.Code, rRec.Body.String())
		}
		var rep store.Reply
		if err := json.Unmarshal(rRec.Body.Bytes(), &rep); err != nil {
			t.Fatal(err)
		}
		if rep.Author != tc.wantAuthor {
			t.Errorf("%s reply author = %q, want %q", tc.name, rep.Author, tc.wantAuthor)
		}
	}

	// Empty git user.name falls back to "reviewer".
	r.git("config", "user.name", "")
	cRec := doReq(t, handle(s.handleAddComment), http.MethodPost, "/api/reviews/1/comments",
		`{"filePath":"a.txt","startLine":1,"endLine":1,"type":"nit","body":"fallback","author":""}`, rev.ID)
	if cRec.Code != http.StatusOK {
		t.Fatalf("fallback comment: %d %s", cRec.Code, cRec.Body.String())
	}
	var fallback store.Comment
	if err := json.Unmarshal(cRec.Body.Bytes(), &fallback); err != nil {
		t.Fatal(err)
	}
	if fallback.Author != "reviewer" {
		t.Errorf("fallback author = %q, want reviewer", fallback.Author)
	}
}

func setCollabMode(t *testing.T, s *Server, mode string) *httptest.ResponseRecorder {
	t.Helper()
	return doReq(t, handle(s.handleSetCollabMode), http.MethodPost, "/api/settings/collab-mode",
		`{"mode":"`+mode+`"}`, 0)
}

func TestCollabModeSettingAndAgentIsolation(t *testing.T) {
	r := newRepo(t)
	r.write("a.txt", "line1\nline2\n")
	r.commitAll("init")
	s := r.server()

	// Default mode is "agent".
	getRec := doReq(t, handle(s.handleGetCollabMode), http.MethodGet, "/api/settings/collab-mode", "", 0)
	if getRec.Code != http.StatusOK || !strings.Contains(getRec.Body.String(), `"mode":"agent"`) {
		t.Fatalf("default get collab-mode: %d %s", getRec.Code, getRec.Body.String())
	}

	// Invalid mode is rejected with 400.
	if badRec := setCollabMode(t, s, "invalid"); badRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid mode: %d %s, want 400", badRec.Code, badRec.Body.String())
	}

	// In default agent mode, review + summary + comment + reply must NOT create .local-review/.
	rec := doReq(t, handle(s.handleCreateReview), http.MethodPost, "/api/reviews",
		`{"repo":"`+r.name+`","base":"main","head":"main"}`, 0)
	if rec.Code != http.StatusOK {
		t.Fatalf("create review: %d %s", rec.Code, rec.Body.String())
	}
	var rev store.Review
	if err := json.Unmarshal(rec.Body.Bytes(), &rev); err != nil {
		t.Fatal(err)
	}
	if rec := doReq(t, handle(s.handleSetSummary), http.MethodPost, "/api/reviews/x/summary",
		`{"summary":"agent summary"}`, rev.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("set summary: %d %s", rec.Code, rec.Body.String())
	}
	cRec := doReq(t, handle(s.handleAddComment), http.MethodPost, "/api/reviews/x/comments",
		`{"filePath":"a.txt","startLine":1,"endLine":1,"type":"bug","body":"local only","author":"agent"}`, rev.ID)
	if cRec.Code != http.StatusOK {
		t.Fatalf("add comment: %d %s", cRec.Code, cRec.Body.String())
	}
	var c store.Comment
	if err := json.Unmarshal(cRec.Body.Bytes(), &c); err != nil {
		t.Fatal(err)
	}
	if rRec := doReq(t, handle(s.handleAddReply), http.MethodPost, "/api/comments/x/replies",
		`{"body":"local reply","author":"agent"}`, c.ID); rRec.Code != http.StatusOK {
		t.Fatalf("add reply: %d %s", rRec.Code, rRec.Body.String())
	}

	syncDir := filepath.Join(r.dir, reposync.DirName)
	if _, err := os.Stat(syncDir); !os.IsNotExist(err) {
		t.Fatalf(".local-review should not exist in agent mode (stat err: %v)", err)
	}

	// Switch to team mode -> meta.json gets written on mutation.
	if rec := setCollabMode(t, s, "team"); rec.Code != http.StatusOK {
		t.Fatalf("set team mode: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doReq(t, handle(s.handleSetSummary), http.MethodPost, "/api/reviews/x/summary",
		`{"summary":"team summary"}`, rev.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("team set summary: %d %s", rec.Code, rec.Body.String())
	}
	metaPath := filepath.Join(syncDir, "reviews", rev.UID, "meta.json")
	if _, err := os.Stat(metaPath); err != nil {
		t.Fatalf("expected meta.json in team mode: %v", err)
	}

	// Switching back to agent mode must NOT delete existing .local-review/ files.
	if rec := setCollabMode(t, s, "agent"); rec.Code != http.StatusOK {
		t.Fatalf("set agent mode: %d %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(metaPath); err != nil {
		t.Fatalf("switching back to agent mode should not delete meta.json: %v", err)
	}
}

func TestRepoSyncRoundTripAcrossServers(t *testing.T) {
	r := newRepo(t)
	r.write("a.txt", "line1\nline2\n")
	r.commitAll("init")
	r.git("config", "user.name", "Alice")

	s1 := r.server()
	s2 := r.server()
	if rec := setCollabMode(t, s1, "team"); rec.Code != http.StatusOK {
		t.Fatalf("s1 set team mode: %d %s", rec.Code, rec.Body.String())
	}
	if rec := setCollabMode(t, s2, "team"); rec.Code != http.StatusOK {
		t.Fatalf("s2 set team mode: %d %s", rec.Code, rec.Body.String())
	}

	// Create review on s1.
	rec := doReq(t, handle(s1.handleCreateReview), http.MethodPost, "/api/reviews",
		`{"repo":"`+r.name+`","base":"main","head":"main"}`, 0)
	if rec.Code != http.StatusOK {
		t.Fatalf("s1 create review: %d %s", rec.Code, rec.Body.String())
	}
	var rev1 store.Review
	if err := json.Unmarshal(rec.Body.Bytes(), &rev1); err != nil {
		t.Fatal(err)
	}
	if rev1.UID == "" {
		t.Fatal("review UID should be non-empty")
	}

	// Summary update writes meta.json.
	if rec := doReq(t, handle(s1.handleSetSummary), http.MethodPost, "/api/reviews/x/summary",
		`{"summary":"looks great"}`, rev1.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("set summary: %d %s", rec.Code, rec.Body.String())
	}

	// Mark file reviewed — must stay strictly local.
	if rec := doReq(t, handle(s1.handleSetReviewed), http.MethodPost, "/api/reviews/x/reviewed",
		`{"filePaths":["a.txt"],"reviewed":true}`, rev1.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("set reviewed: %d %s", rec.Code, rec.Body.String())
	}

	// Add comment + reply on s1.
	cRec := doReq(t, handle(s1.handleAddComment), http.MethodPost, "/api/reviews/x/comments",
		`{"filePath":"a.txt","startLine":1,"endLine":1,"type":"bug","body":"fix me","author":"reviewer"}`, rev1.ID)
	if cRec.Code != http.StatusOK {
		t.Fatalf("add comment: %d %s", cRec.Code, cRec.Body.String())
	}
	var c1 store.Comment
	if err := json.Unmarshal(cRec.Body.Bytes(), &c1); err != nil {
		t.Fatal(err)
	}
	rRec := doReq(t, handle(s1.handleAddReply), http.MethodPost, "/api/comments/x/replies",
		`{"body":"working on it","author":"security-review-agent"}`, c1.ID)
	if rRec.Code != http.StatusOK {
		t.Fatalf("add reply: %d %s", rRec.Code, rRec.Body.String())
	}
	var rep1 store.Reply
	if err := json.Unmarshal(rRec.Body.Bytes(), &rep1); err != nil {
		t.Fatal(err)
	}

	// Verify meta.json has no repo_path or reviewed_files.
	metaPath := filepath.Join(r.dir, reposync.DirName, "reviews", rev1.UID, "meta.json")
	metaBytes, err := os.ReadFile(metaPath)
	if err != nil {
		t.Fatalf("read meta.json: %v", err)
	}
	metaStr := string(metaBytes)
	if strings.Contains(metaStr, "repo_path") || strings.Contains(metaStr, "reviewed_files") {
		t.Errorf("meta.json leaked local field: %s", metaStr)
	}
	if !strings.Contains(metaStr, "looks great") {
		t.Errorf("meta.json missing summary: %s", metaStr)
	}

	// Open same repo in s2 — should sync review, summary, comment, reply (not reviewedFiles).
	rec2 := doReq(t, handle(s2.handleCreateReview), http.MethodPost, "/api/reviews",
		`{"repo":"`+r.name+`","base":"main","head":"main"}`, 0)
	if rec2.Code != http.StatusOK {
		t.Fatalf("s2 create review: %d %s", rec2.Code, rec2.Body.String())
	}
	var rev2 store.Review
	if err := json.Unmarshal(rec2.Body.Bytes(), &rev2); err != nil {
		t.Fatal(err)
	}
	if rev2.UID != rev1.UID {
		t.Errorf("s2 uid = %q, want %q", rev2.UID, rev1.UID)
	}
	if rev2.Summary != "looks great" {
		t.Errorf("s2 summary = %q, want %q", rev2.Summary, "looks great")
	}
	if len(rev2.ReviewedFiles) != 0 {
		t.Errorf("s2 reviewedFiles = %v, want empty (must stay local)", rev2.ReviewedFiles)
	}
	if len(rev2.Comments) != 1 || rev2.Comments[0].Author != "Alice" {
		t.Fatalf("s2 comments = %+v, want 1 by Alice", rev2.Comments)
	}
	if len(rev2.Comments[0].Replies) != 1 || rev2.Comments[0].Replies[0].Author != "security-review-agent" {
		t.Fatalf("s2 replies = %+v, want 1 by security-review-agent", rev2.Comments[0].Replies)
	}

	// Delete reply on s1 -> tombstone written -> s2 sees it deleted on GET.
	if rec := doReq(t, handle(s1.handleDeleteReply), http.MethodDelete, "/api/replies/x", "", rep1.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("delete reply: %d %s", rec.Code, rec.Body.String())
	}
	get2 := doReq(t, handle(s2.handleGetReview), http.MethodGet, "/api/reviews/x", "", rev2.ID)
	if get2.Code != http.StatusOK {
		t.Fatalf("s2 get review: %d %s", get2.Code, get2.Body.String())
	}
	var rev2AfterReplyDel store.Review
	if err := json.Unmarshal(get2.Body.Bytes(), &rev2AfterReplyDel); err != nil {
		t.Fatal(err)
	}
	if len(rev2AfterReplyDel.Comments) != 1 || len(rev2AfterReplyDel.Comments[0].Replies) != 0 {
		t.Fatalf("s2 after reply delete: %+v, want 1 comment with 0 replies", rev2AfterReplyDel.Comments)
	}

	// Delete comment on s1 -> tombstone written -> s2 sees it deleted on GET.
	if rec := doReq(t, handle(s1.handleDeleteComment), http.MethodDelete, "/api/comments/x", "", c1.ID); rec.Code != http.StatusNoContent {
		t.Fatalf("delete comment: %d %s", rec.Code, rec.Body.String())
	}
	get2b := doReq(t, handle(s2.handleGetReview), http.MethodGet, "/api/reviews/x", "", rev2.ID)
	if get2b.Code != http.StatusOK {
		t.Fatalf("s2 get review after comment delete: %d %s", get2b.Code, get2b.Body.String())
	}
	var rev2AfterCommentDel store.Review
	if err := json.Unmarshal(get2b.Body.Bytes(), &rev2AfterCommentDel); err != nil {
		t.Fatal(err)
	}
	if len(rev2AfterCommentDel.Comments) != 0 {
		t.Fatalf("s2 after comment delete: %+v, want 0 comments", rev2AfterCommentDel.Comments)
	}
}
