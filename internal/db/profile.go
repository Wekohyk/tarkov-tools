package db

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"time"
)

type PlayerProfile struct {
	Level        int                `json:"level"`
	Faction      string             `json:"faction"`
	Edition      string             `json:"edition"`
	Prestige     int                `json:"prestige"`
	RepOverrides map[string]float64 `json:"repOverrides"`
}

// Missing profiles in v1 backups bypass this method. Explicit nulls must
// not silently become a default profile or a zero reputation override.
func (p *PlayerProfile) UnmarshalJSON(data []byte) error {
	type profile PlayerProfile
	var input struct {
		profile
		RepOverrides map[string]*float64 `json:"repOverrides"`
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&input); err != nil {
		return err
	}
	v := PlayerProfile(input.profile)
	v.RepOverrides = map[string]float64{}
	for id, n := range input.RepOverrides {
		if n == nil {
			return ErrInvalid
		}
		v.RepOverrides[id] = *n
	}
	if !v.valid() {
		return ErrInvalid
	}
	*p = v
	return nil
}

func DefaultProfile() PlayerProfile {
	return PlayerProfile{Level: 1, Faction: "USEC", Edition: "standard", RepOverrides: map[string]float64{}}
}

func (p PlayerProfile) valid() bool {
	if p.Level < 1 || p.Level > 79 || p.Faction != "USEC" && p.Faction != "BEAR" || p.Prestige < 0 || p.Prestige > 10 || len(p.RepOverrides) > 32 {
		return false
	}
	switch p.Edition {
	case "standard", "left-behind", "prepare-for-escape", "eod", "unheard":
	default:
		return false
	}
	for id, v := range p.RepOverrides {
		if !validID.MatchString(id) || math.IsNaN(v) || v < -50 || v > 50 {
			return false
		}
	}
	return true
}

func (p PlayerProfile) fromBackup() PlayerProfile {
	if p.Level == 0 && p.Faction == "" && p.Edition == "" && p.Prestige == 0 && p.RepOverrides == nil {
		return DefaultProfile()
	}
	return p
}

func readProfile(tx *sql.Tx, uid string, mode string) (PlayerProfile, error) {
	var p PlayerProfile
	var reps string
	err := tx.QueryRow("SELECT level,faction,edition,prestige,rep_overrides FROM player_profile WHERE user_id=? AND mode=?", uid, mode).Scan(&p.Level, &p.Faction, &p.Edition, &p.Prestige, &reps)
	if errors.Is(err, sql.ErrNoRows) {
		return DefaultProfile(), nil
	}
	if err != nil {
		return p, err
	}
	err = json.Unmarshal([]byte(reps), &p.RepOverrides)
	return p, err
}

func writeProfile(tx *sql.Tx, uid string, mode string, p PlayerProfile) error {
	if p.RepOverrides == nil {
		p.RepOverrides = map[string]float64{}
	}
	reps, err := json.Marshal(p.RepOverrides)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO player_profile(user_id,mode,level,faction,edition,prestige,rep_overrides,updated_at)
 VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id,mode) DO UPDATE SET level=excluded.level,faction=excluded.faction,
 edition=excluded.edition,prestige=excluded.prestige,rep_overrides=excluded.rep_overrides,updated_at=excluded.updated_at`,
		uid, mode, p.Level, p.Faction, p.Edition, p.Prestige, string(reps), time.Now().Unix())
	return err
}

func (s *Store) SaveProfile(ctx context.Context, mode string, p PlayerProfile) error {
	uid := UserID(ctx)
	if !ValidMode(mode) || !p.valid() {
		return ErrInvalid
	}
	return s.transaction(ctx, func(tx *sql.Tx) error { return writeProfile(tx, uid, mode, p) })
}
