package db

import (
	"context"
	"database/sql"
	"errors"
)

func (s *Store) WikiGuide(ctx context.Context, mode, id string) ([]byte, int64, error) {
	var payload []byte
	var updated int64
	err := s.conn.QueryRowContext(ctx, "SELECT payload,updated_at FROM wiki_guide_cache WHERE mode=? AND task_id=?", mode, id).Scan(&payload, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, nil
	}
	return payload, updated, err
}

func (s *Store) SaveWikiGuide(ctx context.Context, mode, id string, payload []byte, updated int64) error {
	_, err := s.conn.ExecContext(ctx, `INSERT INTO wiki_guide_cache(mode,task_id,payload,updated_at) VALUES(?,?,?,?)
 ON CONFLICT(mode,task_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`, mode, id, payload, updated)
	return err
}

type WikiImage struct {
	MediaType string
	Payload   []byte
}

func (s *Store) WikiImage(ctx context.Context, url string, after int64) (WikiImage, error) {
	var img WikiImage
	err := s.conn.QueryRowContext(ctx, "SELECT media_type,payload FROM wiki_image_cache WHERE url=? AND updated_at>?", url, after).Scan(&img.MediaType, &img.Payload)
	if errors.Is(err, sql.ErrNoRows) {
		return img, nil
	}
	return img, err
}

func (s *Store) SaveWikiImage(ctx context.Context, url string, img WikiImage, updated, cutoff int64) error {
	// Reclaim expired screenshots on writes, without a timer or startup scan.
	return s.transaction(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "DELETE FROM wiki_image_cache WHERE updated_at<=?", cutoff); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO wiki_image_cache(url,media_type,payload,updated_at) VALUES(?,?,?,?)
 ON CONFLICT(url) DO UPDATE SET media_type=excluded.media_type,payload=excluded.payload,updated_at=excluded.updated_at`, url, img.MediaType, img.Payload, updated)
		return err
	})
}
