package app

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"tarkov-toolbox/internal/wiki"
)

func (s *Server) guideTask(ctx context.Context, mode, id string, previous wiki.Task) (wiki.Task, error) {
	// Prefer the same task the user is viewing, even if a catalog refresh
	// is due. A direct request after restart can use the stored titles.
	slot := s.modes[mode]
	slot.mu.Lock()
	catalog := slot.catalog
	slot.mu.Unlock()
	if catalog == nil || slices.Contains(catalog.Missing, mode+"/tasks") {
		if previous != (wiki.Task{}) {
			return previous, nil
		}
		var err error
		catalog, err = s.load(ctx, mode, false)
		if err != nil || slices.Contains(catalog.Missing, mode+"/tasks") {
			return wiki.Task{}, wiki.ErrUnavailable
		}
	}
	task, ok := catalog.Tasks[id]
	if !ok {
		return wiki.Task{}, wiki.ErrUnknownTask
	}
	return wiki.Task{Name: task.Name, English: task.English, Wiki: task.Wiki}, nil
}

func (s *Server) guide(w http.ResponseWriter, r *http.Request) {
	mode := modeOf(w, r)
	if mode == "" {
		return
	}
	guide, err := s.wiki.Guide(r.Context(), mode, r.PathValue("taskId"), r.URL.Query().Get("refresh") == "1")
	switch {
	case errors.Is(err, wiki.ErrUnknownTask), errors.Is(err, wiki.ErrNoGuide):
		problem(w, http.StatusNotFound, err.Error())
	case errors.Is(err, wiki.ErrUnavailable):
		problem(w, http.StatusBadGateway, err.Error())
	case result(w, err):
		respond(w, guide)
	}
}

func (s *Server) wikiImage(w http.ResponseWriter, r *http.Request) {
	img, err := s.wiki.Image(r.Context(), r.URL.Query().Get("url"))
	switch {
	case errors.Is(err, wiki.ErrInvalidImage):
		problem(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, wiki.ErrUnavailable):
		problem(w, http.StatusBadGateway, "Wiki 图片暂时无法加载")
	case result(w, err):
		w.Header().Set("Content-Type", img.MediaType)
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(img.Payload)
	}
}
