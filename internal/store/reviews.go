package store

import (
	"database/sql"
	"fmt"
	"time"
)

type ReviewStatus string

const (
	StatusDraft    ReviewStatus = "draft"
	StatusExported ReviewStatus = "exported"
)

type Review struct {
	ID            int64        `json:"id"`
	UID           string       `json:"uid,omitempty"`
	RepoPath      string       `json:"repoPath"`
	BaseRef       string       `json:"baseRef"`
	HeadRef       string       `json:"headRef"`
	HeadSHA       string       `json:"headSha"`
	Status        ReviewStatus `json:"status"`
	Summary       string       `json:"summary"`
	CreatedAt     time.Time    `json:"createdAt"`
	UpdatedAt     time.Time    `json:"updatedAt"`
	Comments      []Comment    `json:"comments"`
	ReviewedFiles []string     `json:"reviewedFiles"`

	// Set by the API layer, never persisted, when the repo or head couldn't be read and nothing was annotated.
	AnnotationError string `json:"annotationError,omitempty"`
}

// The SELECT order here and the Scan order in scanReview must move together.
const reviewCols = `id, uid, repo_path, base_ref, head_ref, head_sha, status, created_at, updated_at, summary`

func scanReview(sc rowScanner) (Review, error) {
	var r Review
	var created, updated string
	if err := sc.Scan(&r.ID, &r.UID, &r.RepoPath, &r.BaseRef, &r.HeadRef, &r.HeadSHA, &r.Status, &created, &updated, &r.Summary); err != nil {
		return Review{}, err
	}
	r.CreatedAt, _ = time.Parse(timeFmt, created)
	r.UpdatedAt, _ = time.Parse(timeFmt, updated)
	return r, nil
}

// CreateOrGetReview matches regardless of status, so exporting never orphans an in-progress review.
func (s *Store) CreateOrGetReview(repoPath, base, head, sha string) (*Review, error) {
	// Check-then-insert in one transaction, so concurrent callers can't create duplicate rows.
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var id int64
	var uid string
	err = tx.QueryRow(
		`SELECT id, uid FROM reviews WHERE repo_path=? AND base_ref=? AND head_ref=? ORDER BY id DESC LIMIT 1`,
		repoPath, base, head).Scan(&id, &uid)
	now := nowStr()
	switch err {
	case nil:
		if uid == "" {
			uid = NewUID()
		}
		if _, err := tx.Exec(`UPDATE reviews SET head_sha=?, uid=?, updated_at=? WHERE id=?`, sha, uid, now, id); err != nil {
			return nil, err
		}
	case sql.ErrNoRows:
		uid = NewUID()
		res, err := tx.Exec(
			`INSERT INTO reviews (uid, repo_path, base_ref, head_ref, head_sha, status, created_at, updated_at)
			 VALUES (?,?,?,?,?, 'draft', ?, ?)`,
			uid, repoPath, base, head, sha, now, now)
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
	default:
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetReview(id)
}

func (s *Store) GetReview(id int64) (*Review, error) {
	r, err := scanReview(s.db.QueryRow(`SELECT `+reviewCols+` FROM reviews WHERE id=?`, id))
	if err != nil {
		return nil, err
	}
	comments, err := s.listComments(id)
	if err != nil {
		return nil, err
	}
	replies, err := s.listReplies(id)
	if err != nil {
		return nil, err
	}
	byComment := make(map[int64][]Reply, len(replies))
	for _, rep := range replies {
		byComment[rep.CommentID] = append(byComment[rep.CommentID], rep)
	}
	for i := range comments {
		if rs := byComment[comments[i].ID]; rs != nil {
			comments[i].Replies = rs
		}
	}
	r.Comments = comments
	reviewed, err := s.listReviewedFiles(id)
	if err != nil {
		return nil, err
	}
	r.ReviewedFiles = reviewed
	return &r, nil
}

func (s *Store) GetReviewByUID(uid string) (*Review, error) {
	if uid == "" {
		return nil, sql.ErrNoRows
	}
	var id int64
	if err := s.db.QueryRow(`SELECT id FROM reviews WHERE uid=?`, uid).Scan(&id); err != nil {
		return nil, err
	}
	return s.GetReview(id)
}

// EnsureReviewUID returns the review's uid, assigning and persisting a new UUID v4 if empty.
func (s *Store) EnsureReviewUID(id int64) (string, error) {
	var uid string
	if err := s.db.QueryRow(`SELECT uid FROM reviews WHERE id=?`, id).Scan(&uid); err != nil {
		return "", err
	}
	if uid != "" {
		return uid, nil
	}
	uid = NewUID()
	if _, err := s.db.Exec(`UPDATE reviews SET uid=? WHERE id=?`, uid, id); err != nil {
		return "", err
	}
	return uid, nil
}

// UpsertReviewByUID imports or updates a review keyed by uid, falling back to matching
// (repo_path, base_ref, head_ref) so two machines opening the same branch converge on one row.
// Existing rows are only updated when r.UpdatedAt is newer than the local row (or local uid is empty).
func (s *Store) UpsertReviewByUID(r Review) (*Review, bool, error) {
	if r.UID == "" {
		return nil, false, fmt.Errorf("upsert review: empty uid")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()

	var (
		id      int64
		curUID  string
		curSHA  string
		curStat ReviewStatus
		curSum  string
		curUpd  string
	)
	err = tx.QueryRow(
		`SELECT id, uid, head_sha, status, summary, updated_at FROM reviews WHERE uid=?`,
		r.UID).Scan(&id, &curUID, &curSHA, &curStat, &curSum, &curUpd)
	if err == sql.ErrNoRows {
		err = tx.QueryRow(
			`SELECT id, uid, head_sha, status, summary, updated_at FROM reviews
			 WHERE repo_path=? AND base_ref=? AND head_ref=? ORDER BY id DESC LIMIT 1`,
			r.RepoPath, r.BaseRef, r.HeadRef).Scan(&id, &curUID, &curSHA, &curStat, &curSum, &curUpd)
	}

	status := r.Status
	if status == "" {
		status = StatusDraft
	}
	created := formatTime(r.CreatedAt)
	updated := formatTime(r.UpdatedAt)

	changed := false
	switch err {
	case sql.ErrNoRows:
		res, err := tx.Exec(
			`INSERT INTO reviews (uid, repo_path, base_ref, head_ref, head_sha, status, summary, created_at, updated_at)
			 VALUES (?,?,?,?,?,?,?,?,?)`,
			r.UID, r.RepoPath, r.BaseRef, r.HeadRef, r.HeadSHA, status, r.Summary, created, updated)
		if err != nil {
			return nil, false, err
		}
		id, _ = res.LastInsertId()
		changed = true
	case nil:
		localUpd, _ := time.Parse(timeFmt, curUpd)
		incomingUpd, _ := time.Parse(timeFmt, updated)
		adoptUID := curUID == ""
		updateFields := incomingUpd.After(localUpd)
		if adoptUID || updateFields {
			newUID := curUID
			if adoptUID {
				newUID = r.UID
			}
			newSHA, newStat, newSum, newUpd := curSHA, curStat, curSum, curUpd
			if updateFields {
				newSHA = r.HeadSHA
				newStat = status
				newSum = r.Summary
				newUpd = updated
			}
			if _, err := tx.Exec(
				`UPDATE reviews SET uid=?, head_sha=?, status=?, summary=?, updated_at=? WHERE id=?`,
				newUID, newSHA, newStat, newSum, newUpd, id); err != nil {
				return nil, false, err
			}
			changed = true
		}
	default:
		return nil, false, err
	}
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	rev, err := s.GetReview(id)
	return rev, changed, err
}

func (s *Store) ReviewRepoHead(id int64) (repoPath, headRef string, err error) {
	err = s.db.QueryRow(`SELECT repo_path, head_ref FROM reviews WHERE id=?`, id).Scan(&repoPath, &headRef)
	return
}

func (s *Store) CountReviews() (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM reviews`).Scan(&n)
	return n, err
}

// ResetReview clears comments, marks and summary but keeps the row, so reopening the branch resumes it empty.
func (s *Store) ResetReview(id int64) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM comments WHERE review_id=?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM reviewed_files WHERE review_id=?`, id); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE reviews SET summary='', updated_at=? WHERE id=?`, nowStr(), id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetReviewSummary reports a missing review via RowsAffected, since an empty summary is a legitimate value.
func (s *Store) SetReviewSummary(id int64, summary string) error {
	res, err := s.db.Exec(`UPDATE reviews SET summary=?, updated_at=? WHERE id=?`,
		summary, nowStr(), id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SetStatus(id int64, status ReviewStatus) error {
	_, err := s.db.Exec(`UPDATE reviews SET status=?, updated_at=? WHERE id=?`,
		status, nowStr(), id)
	return err
}

func (s *Store) PruneDrafts(olderThan time.Duration) (int64, error) {
	cutoff := time.Now().UTC().Add(-olderThan).Format(timeFmt)
	res, err := s.db.Exec(`DELETE FROM reviews WHERE status='draft' AND updated_at < ?`, cutoff)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return n, nil
}

func (s *Store) Touch(reviewID int64) error {
	_, err := s.db.Exec(`UPDATE reviews SET updated_at=? WHERE id=?`,
		nowStr(), reviewID)
	if err != nil {
		return fmt.Errorf("touch review: %w", err)
	}
	return nil
}
