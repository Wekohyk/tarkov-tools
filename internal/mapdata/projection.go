package mapdata

import "math"

type Bounds [2][2]float64
type Calibration struct {
	Bounds            Bounds
	ReverseCoordinate bool
	PositionRotation  float64
}

type Satellite struct {
	CoordinateRotation float64
	Transform          [4]float64
	Zoom               int
	Crop               struct{ X, Y, Width, Height float64 }
}

type Extent struct {
	Height [2]float64
	Bounds []Bounds
}

func rotate(x, y, degrees float64) (float64, float64) {
	s, c := math.Sincos(degrees * math.Pi / 180)
	return x*c - y*s, x*s + y*c
}

func (c Calibration) Project(x, z float64) (u, v float64, ok bool) {
	a, b := c.Bounds[0], c.Bounds[1]
	if a[0] == b[0] || a[1] == b[1] {
		return 0, 0, false
	}
	u, v = (x-a[0])/(b[0]-a[0]), (z-a[1])/(b[1]-a[1])
	if c.ReverseCoordinate {
		u, v = v, u
	}
	if c.PositionRotation != 0 {
		u, v = rotate(u-.5, v-.5, c.PositionRotation)
		u += .5
		v += .5
	}
	if !(u >= -.08 && u <= 1.08 && v >= -.08 && v <= 1.08) {
		return 0, 0, false
	}
	return min(1, max(0, u)), min(1, max(0, v)), true
}

func (s Satellite) Project(x, z float64) (u, v float64, ok bool) {
	if s.Crop.Width <= 0 || s.Crop.Height <= 0 {
		return 0, 0, false
	}
	rx, rz := rotate(x, z, s.CoordinateRotation)
	scale := math.Ldexp(1, s.Zoom)
	u = (scale*(s.Transform[0]*rx+s.Transform[1]) - s.Crop.X) / s.Crop.Width
	v = (scale*(-s.Transform[2]*rz+s.Transform[3]) - s.Crop.Y) / s.Crop.Height
	return u, v, !math.IsNaN(u) && !math.IsNaN(v) && !math.IsInf(u, 0) && !math.IsInf(v, 0)
}

func between(n, a, b float64) bool { return n >= min(a, b) && n <= max(a, b) }

// Project applies only the calibration of the selected style. Reference
// views have no world-to-image transform.
func (s MapStyle) Project(calibration Calibration, x, z float64) (u, v float64, ok bool) {
	switch s.Kind {
	case "2d":
		return calibration.Project(x, z)
	case "satellite":
		if s.satellite != nil {
			u, v, ok = s.satellite.Project(x, z)
			return u, v, ok && u >= 0 && u <= 1 && v >= 0 && v <= 1
		}
	}
	return 0, 0, false
}

func (l MapLayer) Matches(x, z float64, y *float64) bool {
	return y != nil && l.Intersects(x, z, *y, *y)
}

// Intersects includes exact point heights. A vertical interval that only
// touches the next floor's boundary does not extend into that floor.
func (l MapLayer) Intersects(x, z, low, high float64) bool {
	for _, e := range l.Extents {
		a, b := e.Height[0], e.Height[1]
		if low == high {
			if !between(low, a, b) {
				continue
			}
		} else if max(low, min(a, b)) >= min(high, max(a, b)) {
			continue
		}
		if len(e.Bounds) == 0 {
			return true
		}
		for _, b := range e.Bounds {
			if between(x, b[0][0], b[1][0]) && between(z, b[0][1], b[1][1]) {
				return true
			}
		}
	}
	return false
}
