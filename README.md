# 銀座夜雨 · Ginza After Dark

An interactive, photorealistic 2.5D rainy-night street environment set on a quiet corner in Ginza, Chuo City, Tokyo at 11:45 PM.

Built exclusively with **HTML5, CSS3, Vanilla JavaScript ES Modules, WebGL2, GLSL ES 3.00, Canvas API, TypedArray, Web Workers, Web Audio API, and MediaRecorder API** — zero frameworks, zero npm packages, zero external CDNs, and fully offline-capable after asset generation.

![Ginza After Dark Desktop UI](./screenshots/ui-desktop-ginza-midnight.png)

---

## Quick Start

From the project directory (`ginza-after-dark/`), start the included zero-dependency Python standard-library server:

```bash
python3 server.py --port 8787
```

Then open in a WebGL2-capable browser:

- **Main Experience:** `http://localhost:8787/index.html`
- **Automated Pixel & Renderer Validation:** `http://localhost:8787/tests/validation.html`
- **Asset Inspector:** `http://localhost:8787/tools/asset-viewer.html`
- **Preprocessing Pipeline Tool:** `http://localhost:8787/tools/preprocess.html` *(pass `--allow-save` to `server.py` if you want the browser tool to overwrite workspace assets)*

> You can also serve the folder with any static local HTTP server (e.g. `python3 -m http.server 8787`). Because the app uses ES Modules and `fetch()` for shaders and `.f16z` light layers, open via `http://localhost` rather than `file://`.

---

## Core Capabilities

- **Seven Independently Controllable Light Sources (`L1–L7`)** decomposed in linear RGB from reference-edited photographs:
  - `L1` Street Lamp (neutral warm white, gradual HID warm-up)
  - `L2` Izakaya & Lantern (`居酒屋`, warm amber tungsten with gentle flicker)
  - `L3` Convenience Store (cool white fluorescent startup)
  - `L4` Vertical Red Neon (`珈琲`, muted crimson ignition flicker & reflection removal on adjacent glass/pavement)
  - `L5` Luxury Boutique Window (smooth architectural dimming)
  - `L6` Vending Machine (cool blue-white electronic startup, tied to 50 Hz Tokyo mains hum)
  - `L7` Distant Alley Lamp (delayed warm yellow glow through alley mist)
- **Interactive Dynamic Light Orb:** Optional movable 3D point light with Lambertian diffuse, GGX microfacet specular, material roughness from semantic masks, half-res screen-space contact shadows (24 steps on High), and perspective-stretched wet-asphalt reflections.
- **Physically-Inspired Weather:**
  - 8-layer depth-occluded procedural rain (1/50 s shutter streaks, 6 m focus-plane depth of field, wind shear, and Henyey-Greenstein directional scattering driven live by all 7 lights, orb, and lightning).
  - Raindrop concentric ripples constrained strictly to road and puddle masks, perturbing both static reflections and dynamic GGX highlights consistently.
  - Depth-dependent exponential atmospheric fog (`T = exp(-density * distance)`) with localized 3D scattered haze per light.
  - Seeded procedural branched lightning confined to sky regions with normal-mapped directional flash lighting and distance-delayed thunder.
  - Optional Japanese pedestrian traffic signal (`mask-traffic.png`) with timed green/yellow/red cycle and subtle wet crosswalk glow.
- **Four Camera Modes:** Cinematic Photography (shot + read noise, threshold bloom, vignette, DoF), Japanese Film Photography (lifted matte blacks, warm halation, organic film grain), CCTV (genuine `640×360` offscreen render at `15 FPS` cadence, barrel distortion, scanlines, compression artifacts, local simulated timestamp), and Neutral Diagnostic bypass (`100%` exact pixel match to `original.png`).
- **Procedural Stereo Environmental Audio (Web Audio API):** Layered rain bed, asphalt hiss, glass patter, metal awning ticks, puddle drips, drainage trickle, canyon wind, distant thunder, occasional distant vehicle pass-by, and 50 Hz East-Japan vending/commercial hum. Starts only after explicit user interaction.
- **Six Smooth Scene Presets, 50s Cinematic Demo & Native Video Recording:** Seamless damped transitions across all presets, seeded 50-second demonstration timeline, PNG screenshots, and browser-native `MediaRecorder` WebM capture (`1920×1080 @ 30 FPS`).

---

## Keyboard & Pointer Shortcuts

| Input | Action |
|---|---|
| `1` – `7` | Toggle light sources `L1` through `L7` |
| `L` | Trigger manual lightning strike (with delayed thunder) |
| `O` | Toggle Interactive Dynamic Light Orb |
| `M` | Toggle procedural environmental audio |
| `H` / `Esc` | Toggle immersive hide-UI mode |
| `P` | Collapse / expand right control drawer |
| Pointer / Touch drag | Move Dynamic Light Orb in approximate 3D when enabled |

---

## Scene Presets Gallery

| Preset | Preview |
|---|---|
| **01 · 银座深夜 — Ginza Midnight** | ![Ginza Midnight](./screenshots/preset-01-ginza-midnight.png) |
| **02 · 最后的居酒屋 — Last Izakaya (Film)** | ![Last Izakaya](./screenshots/preset-02-last-izakaya.png) |
| **03 · 东京暴雨 — Tokyo Downpour (Lightning)** | ![Tokyo Downpour](./screenshots/preset-03-tokyo-downpour.png) |
| **04 · 停电之后 — Blackout** | ![Blackout](./screenshots/preset-04-blackout.png) |
| **05 · 凌晨便利店 — Midnight Konbini** | ![Midnight Konbini](./screenshots/preset-05-midnight-konbini.png) |
| **06 · 监控视角 — CCTV (640×360 @ 15 FPS)** | ![CCTV](./screenshots/preset-06-cctv.png) |
| **Dynamic Light Orb (3D Relighting + Shadows)** | ![Dynamic Light Orb](./screenshots/feature-dynamic-orb.png) |

---

## Browser Compatibility & Performance Settings

- **Supported Browsers:** Modern Chromium (Chrome, Edge, Arc, Brave), Safari 16+, and Firefox with WebGL2 enabled.
- **Fallbacks:**
  - If `EXT_color_buffer_float` / `EXT_color_buffer_half_float` is unavailable, offscreen buffers gracefully fall back to `RGBA8`.
  - If `MediaRecorder` or `captureStream` is unavailable, PNG screenshot capture remains active and recording controls disable cleanly.
  - If WebGL2 is unavailable, the application renders a clean static fallback of `assets/textures/original.png`.
- **Quality Tiers (`Quality / 画質`):**
  - **Auto (Default):** Dynamically adjusts between High, Medium, and Low based on smoothed frame time.
  - **High:** `1.0×` scale, 8 rain layers, 24 half-res contact shadow steps, 2-iteration separable bloom.
  - **Medium:** `0.8×` scale, 5 rain layers, 12 half-res contact shadow steps, 1-iteration bloom.
  - **Low:** `0.62×` scale, 3 rain layers, contact shadows disabled, simplified bloom.
  - **Reduced Motion:** Disables aggressive flickering and intense multi-pulse lightning flashes, and slows temporal noise cadence.

---

## Known Limitations & Documented Approximations

1. **Native Source Resolution:** The built-in AI image generator produced a `1344×756` (16:9) master photograph rather than native 4K (`3840×2160`). All derived textures, Float16 light layers, and neutral pixel validations operate at `1344×756`, with default video recording upscaling smoothly to `1920×1080 @ 30 FPS`.
2. **Light `L6` (Vending Machine) Residual Derivation:** After generating the master photograph, `light-off-01..05.png`, `light-off-07.png`, and `all-off.png` via the built-in image generator, the 8th reference edit hit a `RESOURCE_EXHAUSTED (429)` quota limit. Rather than regenerating unrelated scenes or calling external services, `light-off-06.png` was mathematically isolated locally in linear RGB from `original.png`, the AI-generated `all-off.png` (which already includes the unlit vending machine cabinet and darkened alley asphalt), and the other six AI light-off edits.
3. **2.5D Single-View Geometry:** Depth, camera-space normals, albedo, and semantic masks are calibrated from the single photograph (`35 mm` perspective ground plane + architectural façade planes + luminance micro-relief). Hidden back-faces, off-screen geometry, and physically exact multi-bounce reflections cannot be reconstructed from a single image; contact shadows and dynamic reflections are screen-space approximations.
4. **Shared Indirect Illumination Recovery:** Missing low-frequency shared bounce light (`R = LowPass(B - A)`) is redistributed across the seven lights via normalized inverse-square 3D distance weights. This is a visual approximation of shared indirect illumination rather than physically accurate global illumination.
5. **Real-Time Browser Recording:** `MediaRecorder` operates in real time and cannot guarantee deterministic 4K 60 FPS capture across all hardware; `1920×1080 @ 30 FPS` WebM is the tested default.

---

## Creating Another Scene with This Engine

All scene-specific geometry, camera intrinsics, light positions, colors, startup profiles, and asset paths live in [`assets/scene.json`](./assets/scene.json) — no Ginza coordinates are hardcoded inside the renderer or shaders.

To author a new rainy-night photographic scene:

1. Place a 16:9 master photograph at `assets/textures/original.png`, along with reference-edited `light-off-01.png` .. `light-off-07.png` and `all-off.png`.
2. Supply pixel-aligned `depth.png` (log-normalized near-dark/far-bright matching `camera.nearMeters` / `farMeters`), `normal.png` (camera-space RGB), `albedo.png`, and masks in `assets/textures/masks/`.
3. Update `assets/scene.json` with the new camera intrinsics, 7 light metadata entries (image/world positions, colors, radii, startup animation types, influence masks, exposure reference regions), and optional `trafficSignal` (`enabled: false` if none is present).
4. Start `python3 server.py --port 8787 --allow-save` and run `http://localhost:8787/tools/preprocess.html` to align, compensate exposure, denoise shared residuals, recover indirect ambient bounce, and export fresh Float16 `.f16z` light layers.
5. Verify pixel fidelity and per-light isolation in `http://localhost:8787/tests/validation.html`.
