package api

import (
	"net/http"

	"local-review/internal/store"
)

const (
	collabModeSettingKey = "collab_mode"
	collabModeAgent      = "agent"
	collabModeTeam       = "team"
)

type collabModeReq struct {
	Mode string `json:"mode"`
}

func storeCollabMode(st *store.Store) string {
	if st == nil {
		return collabModeAgent
	}
	v, err := st.GetSetting(collabModeSettingKey)
	if err != nil || v != collabModeTeam {
		return collabModeAgent
	}
	return collabModeTeam
}

func (s *Server) isTeamMode() bool {
	return storeCollabMode(s.Store) == collabModeTeam
}

func (s *Server) handleGetCollabMode(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, map[string]string{"mode": storeCollabMode(s.Store)})
}

func (s *Server) handleSetCollabMode(w http.ResponseWriter, r *http.Request) error {
	req, err := decodeBody[collabModeReq](w, r)
	if err != nil {
		return err
	}
	if req.Mode != collabModeAgent && req.Mode != collabModeTeam {
		return badRequestf("invalid collab mode %q (want %q or %q)", req.Mode, collabModeAgent, collabModeTeam)
	}
	if err := s.Store.SetSetting(collabModeSettingKey, req.Mode); err != nil {
		return err
	}
	return writeJSON(w, map[string]string{"mode": req.Mode})
}
