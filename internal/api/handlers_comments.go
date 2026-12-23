// Comment and reply endpoints: a comment is a thread root carrying the anchor, a reply is body-only.
package api

import (
	"net/http"

	"local-review/internal/git"
	"local-review/internal/reposync"
	"local-review/internal/review"
	"local-review/internal/store"
)

// resolveAuthor uses the repo's git user.name when the author is unspecified or the generic
// browser placeholder "reviewer", falling back to "reviewer". Explicit identities (such as
// "agent" or "security-review-agent") are never overridden.
func resolveAuthor(author string, repo *git.Repo) string {
	if author != "" && author != "reviewer" {
		return author
	}
	if repo != nil {
		if name := repo.UserName(); name != "" {
			return name
		}
	}
	return "reviewer"
}

func (s *Server) syncReviewComment(reviewID int64, c *store.Comment, deleted bool) {
	if !s.isTeamMode() {
		return
	}
	rev, err := s.Store.GetReview(reviewID)
	if err != nil || rev.RepoPath == "" {
		return
	}
	revUID, err := s.Store.EnsureReviewUID(reviewID)
	if err != nil {
		return
	}
	_ = reposync.WriteReviewMeta(rev.RepoPath, *rev)
	_ = reposync.WriteComment(rev.RepoPath, revUID, *c, deleted)
}

func (s *Server) syncReviewReply(reviewID int64, commentID int64, rep *store.Reply, deleted bool) {
	if !s.isTeamMode() {
		return
	}
	rev, err := s.Store.GetReview(reviewID)
	if err != nil || rev.RepoPath == "" {
		return
	}
	revUID, err := s.Store.EnsureReviewUID(reviewID)
	if err != nil {
		return
	}
	commentUID, err := s.Store.EnsureCommentUID(commentID)
	if err != nil {
		return
	}
	_ = reposync.WriteReply(rev.RepoPath, revUID, commentUID, *rep, deleted)
}

type addCommentReq struct {
	FilePath  string            `json:"filePath"`
	StartLine int               `json:"startLine"`
	EndLine   int               `json:"endLine"`
	Type      store.CommentType `json:"type"`
	Body      string            `json:"body"`
	Author    string            `json:"author"`
	// Omitted is the head side, which is what an API agent commenting on committed code wants.
	Side string `json:"side"` // "" (head) | "head" | "worktree" | "index"
}

func (s *Server) handleAddComment(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decodeBody[addCommentReq](w, r)
	if err != nil {
		return err
	}
	if err := validStartLine(req.StartLine); err != nil {
		return err
	}
	// The store accepts any string, so the read endpoints' path rule has to apply here too.
	if err := validPath(req.FilePath); err != nil {
		return err
	}
	if err := validBody(req.Body); err != nil {
		return err
	}
	side, err := sideOf(req.Side)
	if err != nil {
		return err
	}
	if req.EndLine < req.StartLine {
		req.EndLine = req.StartLine
	}
	if req.Type == "" {
		req.Type = store.CommentGeneral
	}
	if err := validCommentType(req.Type); err != nil {
		return err
	}
	repo, headRef, err := s.reviewRepo(id)
	if err != nil {
		return err
	}
	req.Author = resolveAuthor(req.Author, repo)
	sha, _ := repo.ResolveSHA(headRef)
	// Captured server-side so the stored text always matches the file; line-0 file comments stay empty.
	snippet := ""
	if req.StartLine > 0 {
		snippet = review.CaptureSnippet(repo, headRef, req.FilePath, req.StartLine, req.EndLine, side)
	}
	c, err := s.Store.AddComment(store.Comment{
		ReviewID:  id,
		FilePath:  req.FilePath,
		StartLine: req.StartLine,
		EndLine:   req.EndLine,
		Snippet:   snippet,
		Type:      req.Type,
		Body:      req.Body,
		Author:    req.Author,
		CommitSHA: sha,
		Side:      side,
	})
	if err != nil {
		return err
	}
	s.syncReviewComment(id, c, false)
	c = review.AnnotateComment(repo, headRef, sha, c)
	s.notify(id)
	return writeJSON(w, c)
}

func (s *Server) handleListComments(w http.ResponseWriter, r *http.Request) error {
	rev, err := s.loadAnnotatedReview(r)
	if err != nil {
		return err
	}
	comments := rev.Comments
	if author := r.URL.Query().Get("author"); author != "" {
		filtered := make([]store.Comment, 0, len(comments))
		for _, c := range comments {
			if c.Author == author {
				filtered = append(filtered, c)
			}
		}
		comments = filtered
	}
	return writeJSON(w, map[string]any{"comments": comments})
}

// Pointers, so an omitted field keeps its stored value: a body edit that also had to
// restate the range would re-capture the snippet and erase a moved comment's staleness.
// Sending a range is what asks for a re-anchor.
type updateCommentReq struct {
	Body      *string            `json:"body"`
	Type      *store.CommentType `json:"type"`
	StartLine *int               `json:"startLine"`
	EndLine   *int               `json:"endLine"`
}

func (s *Server) handleUpdateComment(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decodeBody[updateCommentReq](w, r)
	if err != nil {
		return err
	}
	existing, err := s.Store.GetComment(id)
	if err != nil {
		return storeErr(err)
	}
	body := existing.Body
	if req.Body != nil {
		if err := validBody(*req.Body); err != nil {
			return err
		}
		body = *req.Body
	}
	commentType := existing.Type
	if req.Type != nil {
		if err := validCommentType(*req.Type); err != nil {
			return err
		}
		commentType = *req.Type
	}
	startLine, endLine := existing.StartLine, existing.EndLine
	reanchor := req.StartLine != nil || req.EndLine != nil
	if req.StartLine != nil {
		startLine = *req.StartLine
	}
	if req.EndLine != nil {
		endLine = *req.EndLine
	}
	if err := validStartLine(startLine); err != nil {
		return err
	}
	if endLine < startLine {
		endLine = startLine
	}
	// Best-effort: an unreadable review still gets its body edit, just without a re-anchor.
	repo, headRef, err := s.reviewRepo(existing.ReviewID)
	if err != nil {
		repo, headRef = nil, ""
	}
	snippet := existing.Snippet
	commitSHA := existing.CommitSHA
	// Empty unless the re-anchor resolved it; AnnotateComment resolves head itself when it has to.
	headSHA := ""
	if reanchor {
		snippet = ""
		if startLine > 0 && repo != nil {
			snippet = review.CaptureSnippet(repo, headRef, existing.FilePath, startLine, endLine, existing.Side)
			if sha, err := repo.ResolveSHA(headRef); err == nil {
				commitSHA, headSHA = sha, sha
			}
		}
	}
	c, err := s.Store.UpdateComment(id, body, commentType, startLine, endLine, snippet, commitSHA)
	if err != nil {
		return storeErr(err)
	}
	reviewID := c.ReviewID
	s.syncReviewComment(reviewID, c, false)
	c = review.AnnotateComment(repo, headRef, headSHA, c)
	s.notify(reviewID)
	return writeJSON(w, c)
}

func (s *Server) handleDeleteComment(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	existing, _ := s.Store.GetComment(id)
	reviewID, err := s.Store.DeleteComment(id)
	if err != nil {
		return storeErr(err)
	}
	if existing != nil {
		s.syncReviewComment(reviewID, existing, true)
	}
	s.notify(reviewID)
	return noContent(w)
}

type setResolvedReq struct {
	Resolved bool `json:"resolved"`
}

func (s *Server) handleSetResolved(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decodeBody[setResolvedReq](w, r)
	if err != nil {
		return err
	}
	reviewID, err := s.Store.SetCommentResolved(id, req.Resolved)
	if err != nil {
		return storeErr(err)
	}
	if c, err := s.Store.GetComment(id); err == nil {
		s.syncReviewComment(reviewID, c, false)
	}
	s.notify(reviewID)
	return noContent(w)
}

// --- replies ---

type replyReq struct {
	Body   string `json:"body"`
	Author string `json:"author"`
}

func (s *Server) handleAddReply(w http.ResponseWriter, r *http.Request) error {
	commentID, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decodeBody[replyReq](w, r)
	if err != nil {
		return err
	}
	if err := validBody(req.Body); err != nil {
		return err
	}
	var repo *git.Repo
	if comment, err := s.Store.GetComment(commentID); err == nil {
		repo, _, _ = s.reviewRepo(comment.ReviewID)
	}
	req.Author = resolveAuthor(req.Author, repo)
	rep, reviewID, err := s.Store.AddReply(commentID, req.Body, req.Author)
	if err != nil {
		return storeErr(err)
	}
	s.syncReviewReply(reviewID, commentID, rep, false)
	s.notify(reviewID)
	return writeJSON(w, rep)
}

func (s *Server) handleUpdateReply(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	req, err := decodeBody[replyReq](w, r)
	if err != nil {
		return err
	}
	if err := validBody(req.Body); err != nil {
		return err
	}
	rep, reviewID, err := s.Store.UpdateReply(id, req.Body)
	if err != nil {
		return storeErr(err)
	}
	s.syncReviewReply(reviewID, rep.CommentID, rep, false)
	s.notify(reviewID)
	return writeJSON(w, rep)
}

func (s *Server) handleDeleteReply(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	existing, _ := s.Store.GetReply(id)
	reviewID, err := s.Store.DeleteReply(id)
	if err != nil {
		return storeErr(err)
	}
	if existing != nil {
		s.syncReviewReply(reviewID, existing.CommentID, existing, true)
	}
	s.notify(reviewID)
	return noContent(w)
}
