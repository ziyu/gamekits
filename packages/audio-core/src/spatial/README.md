# World-space sound sources

Use `resolveAudioSpatialMix(listener, source, definition)` for a distance-based mix
and `distanceToAudioSource` for queries. A source transform optionally declares
`sourceShape: { kind: "sphere", radius }` or
`sourceShape: { kind: "polyline", points, radius }`. Polyline points are offsets
from the source position, in world axes. A waterfall or stream can be audible
along its entire length. The listener inside an audible source volume has zero
distance. The source center does not have to be on screen.

For a strategy camera, pass a world-space acoustic observation position and
orientation, not screen coordinates. Its zoom model belongs to the camera
adapter: e.g. virtual listening height above the focus can be based on the actual
world-space viewing span. Retain the same listening position when only the
viewing direction changes. Do not multiply gain by projected pixel size or
frustum visibility. World discovery/enable state remains the game's semantic
policy. Do not apply attenuation twice when using the spatial playback backend.

The shared curve is full gain inside minDistance and exactly silent at
maxDistance. Inverse and exponential are normalized to the finite audible range;
linear factor 1 is the ordinary linear curve and other factors change its shape.
A backend should smooth changes over audio time, and limit its active voices.
