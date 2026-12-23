package store

import "testing"

func TestSettingsGetSet(t *testing.T) {
	s := openTemp(t)

	// Missing key returns "", nil.
	got, err := s.GetSetting("collab_mode")
	if err != nil || got != "" {
		t.Fatalf("missing GetSetting = (%q, %v), want (\"\", nil)", got, err)
	}

	// Set inserts.
	if err := s.SetSetting("collab_mode", "team"); err != nil {
		t.Fatalf("SetSetting insert: %v", err)
	}
	if got, err := s.GetSetting("collab_mode"); err != nil || got != "team" {
		t.Fatalf("GetSetting after insert = (%q, %v), want (\"team\", nil)", got, err)
	}

	// Set again upserts.
	if err := s.SetSetting("collab_mode", "agent"); err != nil {
		t.Fatalf("SetSetting update: %v", err)
	}
	if got, err := s.GetSetting("collab_mode"); err != nil || got != "agent" {
		t.Fatalf("GetSetting after update = (%q, %v), want (\"agent\", nil)", got, err)
	}
}
