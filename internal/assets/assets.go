// Package assets holds the curated, self-contained reference material.
package assets

import (
	"embed"
	"encoding/json"
	"fmt"
)

//go:embed data/*.json
//go:embed maps/2d/*.webp maps/2d/*.jpg maps/2d-layers/*.webp
//go:embed maps/satellite/*.webp maps/satellite/layers/*.webp
//go:embed maps/3d/*.webp
var FS embed.FS

func ReadData(name string, v any) error {
	b, err := FS.ReadFile("data/" + name + ".json")
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, v); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	return nil
}
