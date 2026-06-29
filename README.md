# OBSCURA — Luxury Watch Experience

A dark, cinematic product site. The hero watch animation is an image frame sequence scrubbed frame-by-frame by scroll (GSAP ScrollTrigger + canvas), with Lenis smooth scrolling and a subtle Three.js particle layer.

## Run it

The video needs to be served over HTTP (not opened as a `file://`):

```bash
cd web-watch1
python3 -m http.server 8000
# open http://localhost:8000
```

## Structure

```
index.html       — markup (sections are commented)
style.css        — dark luxury theme, hover FX, responsive
script.js        — frame-sequence scrub, reveals, Three.js, cursor, magnetic buttons
assets/
  frames/        — frame_0001.jpg … frame_0093.jpg (hero scroll animation)
  wewatch.mov    — source master (not loaded by the site; safe to remove
                   from the repo to keep it light)
```

## Replacing placeholder images

Every grey block is a `.ph-img` element with an HTML comment above it
(`<!-- PLACEHOLDER IMAGE: ... -->`). Replace the inner content with a real
image and keep the class so parallax/zoom keeps working:

```html
<div class="ph-img bento__media">
  <img src="assets/movement.jpg" alt="" style="width:100%;height:100%;object-fit:cover" />
</div>
```

## Swapping the hero animation

The hero scrubs a JPG frame sequence (`assets/frames/`) on a canvas —
pre-decoded images mean instant painting, so the scrub is perfectly smooth
in both scroll directions. To use a new video:

```bash
# extract frames (24fps, 1080px tall, web-friendly quality)
ffmpeg -i assets/yourvideo.mov -vf "fps=24,scale=-2:1080" \
  -qscale:v 4 assets/frames/frame_%04d.jpg
```

Then update `FRAME_COUNT` at the top of section 2 in `script.js` to match
the number of extracted frames. `HERO_FRAME_ZOOM` (just below it) controls
how much of the frame is visible (0.9 ≈ 90%).

## Libraries (CDN)

- GSAP 3 + ScrollTrigger
- Lenis (smooth scroll)
- Three.js r160
