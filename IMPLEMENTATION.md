# Ginza After Dark — Technical Architecture & Implementation Report

## 1. System Architecture

The application separates **offline/tool-time asset preprocessing** (`tools/`) from the **real-time WebGL2 runtime** (`src/`, `shaders/`) via the declarative scene manifest [`assets/scene.json`](./assets/scene.json).

```
assets/scene.json + textures/
        │
        ▼
tools/preprocess.html ──► tools/worker.js (Web Worker) + tools/alignment.js
   • Pyramid NCC alignment (08.1)
   • sRGB → Linear Float32 (08.2)
   • Robust per-channel exposure/WB gain (08.3)
   • L_i = P - Q_i extraction (08.4)
   • Per-pixel median shared-noise suppression (08.5)
   • 3D inverse-square shared ambient recovery R = LowPass(B - A) (08.6)
   • Deflate-compressed IEEE-754 Float16 binary export (.f16z)
        │
        ▼
src/main.js ──► src/textures.js (RGBA16F TEXTURE_2D_ARRAY + packed RGBA8 masks)
        │
        ▼
src/renderer.js (Native WebGL2 Multi-Pass Pipeline)
   ├─ Pass 0 (Optional): shaders/shadow.frag       — Half-res 24-step depth contact shadows
   ├─ Pass 1:            shaders/scene.frag        — Linear/HDR 7-light composition, ripples,
   │                                                 GGX dynamic orb, wet reflections, lightning,
   │                                                 8-layer HG rain, depth fog, traffic signal
   ├─ Pass 1.5:          shaders/bloom.frag        — Downsampled soft-knee bright extract + separable blur
   └─ Pass 2:            shaders/postprocess.frag  — Cinematic / Japanese Film / CCTV (640×360@15FPS) / Neutral
```

---

## 2. Floating-Point HDR Light Layer Format (`.f16z`)

To avoid 8-bit quantization and browser Canvas2D premultiplied-alpha corruption, extracted light layers are exported in a documented IEEE-754 half-float binary container (`src/utils/float16.js`):

| Byte Offset | Type | Field |
|---|---|---|
| `0..3` | `char[4]` | Magic `"GLHT"` (Ginza Light HDR Texture) |
| `4..5` | `uint16 LE` | Format version (`1`) |
| `6..7` | `uint16 LE` | Image width (`1344`) |
| `8..9` | `uint16 LE` | Image height (`756`) |
| `10..11` | `uint16 LE` | Channel count (`4` = RGBA: linear RGB delta + influence mask alpha) |
| `12..13` | `uint16 LE` | Flags (`bit 0 = 1` indicates browser-native `deflate` stream payload) |
| `14..15` | `uint16 LE` | Reserved (`0`) |
| `16..EOF` | `bytes` | Deflate-compressed IEEE-754 binary16 `Uint16Array` (`W × H × 4` half-floats) |

At load time, `src/textures.js` inflates the payload via browser-native `DecompressionStream('deflate')` and uploads all seven slices directly into a single `gl.TEXTURE_2D_ARRAY` (`gl.RGBA16F`, `gl.HALF_FLOAT`), consuming only **1 texture unit** for all 7 HDR light layers.

---

## 3. Preprocessing Pipeline Metrics (Verified on Workspace Assets)

Measured during execution of `tools/preprocess.html` on the `1344×756` Ginza asset set (`assets/textures/lights/stats.json`):

| Light | Registration Shift `(dx, dy)` | Edge NCC | Exposure Gains `(R, G, B)` | Max Linear | Mean Lum |
|---|---|---|---|---|---|
| `L1` Street Lamp | `(0.000, 0.000)` | `0.99050` | `(1.0312, 1.0305, 1.0280)` | `1.0260` | `0.00321` |
| `L2` Izakaya | `(0.000, 0.000)` | `0.99897` | `(1.0315, 1.0349, 1.0320)` | `1.0321` | `0.00481` |
| `L3` Konbini | `(0.000, 0.000)` | `0.99822` | `(1.0554, 1.0506, 1.0390)` | `1.0291` | `0.01158` |
| `L4` Red Neon `珈琲` | `(0.000, 0.000)` | `0.99958` | `(1.0394, 1.0304, 1.0238)` | `1.0236` | `0.00462` |
| `L5` Boutique | `(0.000, 0.000)` | `0.99850` | `(1.0371, 1.0405, 1.0278)` | `1.0460` | `0.02825` |
| `L6` Vending Machine | `(0.000, 0.000)` | `0.99950` | `(1.0000, 1.0000, 1.0000)` | `1.0214` | `0.00390` |
| `L7` Distant Alley | `(0.000, 0.000)` | `0.99383` | `(1.0676, 1.0814, 1.0778)` | `1.0153` | `0.00453` |

- **Blackout Reconstruction Error (`P - ΣL_i` vs `all-off.png`):**
  - Linear MAE before shared ambient recovery: `0.01600`
  - Linear MAE after 3D inverse-square shared ambient recovery: **`0.00749`** (53% error reduction)
  - Linear RMSE after recovery: `0.01846`

---

## 4. Real-Time Lighting & Rendering Mathematics

### 4.1 Hybrid Display/HDR 7-Light Composition (`shaders/includes/lighting.glsl`)
- **Dimming & Extinguishing (`k_i < 1`):**
  $$D = \max\Big(P + \sum_{i=1}^{7} \min(k_i - 1, 0)\, L_i, \; 0\Big)$$
- **Brightening (`k_i > 1`):**
  Display-linear $D$ is mapped into invertible Reinhard HDR space $H = \frac{\text{clamp}(D, 0, c_{\max})}{1 - \text{clamp}(D, 0, c_{\max})}$, positive deltas $\sum \max(k_i - 1, 0)\, L_i$ are accumulated in HDR, and the result is mapped back via $H / (1 + H)$. Because negative and positive deltas both vanish at $k_i = 1$, continuity across $k_i = 1$ is exact and neutral illumination matches $P$.

### 4.2 Spatial Reconstruction & Dynamic Light Orb (`depth.glsl`, `materials.glsl`, `shadow.glsl`, `reflection.glsl`)
- Logarithmic depth decoding: $z(d) = z_{\text{near}} \cdot (z_{\text{far}} / z_{\text{near}})^d$ with $z_{\text{near}} = 2.4\text{ m}, z_{\text{far}} = 65.0\text{ m}$.
- Perspective back-projection uses camera height $1.6\text{ m}$ and 35 mm vertical FOV (`32.27°`).
- Dynamic orb shading evaluates Lambertian diffuse + Cook-Torrance GGX specular (`D_GGX`, `G_Smith`, `F_Schlick`), roughness driven by packed semantic masks (`puddle: 0.045`, `glass: 0.065`, `wet asphalt: 0.14`, `metal: 0.18`, `stone: 0.58`, `concrete: 0.72`), half-resolution depth-raymarched contact shadows (24 steps High / 12 Medium / 0 Low), and anisotropic perspective-stretched wet-asphalt reflection across the mirrored ground plane $Y = 0$.

### 4.3 Rain, Ripples, Fog & Lightning
- **Rain (`rain.glsl`):** 8 depth layers spanning `3.2 m` to `29.5 m`, occluded by `sceneDepthMeters`, with `1/50 s` (~18 cm) physical streak projection, focus-plane DoF broadening around `6.0 m`, wind shear, and forward-biased Henyey-Greenstein scattering ($g = 0.62$) summed over all 7 active lights, dynamic orb, and lightning.
- **Wet Road & Ripples (`ripple.glsl`):** Two overlapping world-space concentric ring grids constrained to `mask-puddles` and `mask-road`, generating synchronized UV refraction (gated by neighbor water mask so building/curb edges never bleed) and normal perturbations.
- **Fog (`fog.glsl`):** Exponential transmittance $T = \exp(-\sigma \cdot \max(0, z - 3.5))$ combined with analytical ray-to-light closest-point 3D volumetric inscatter halos per active light.
- **CCTV Cadence (`camera.js`, `renderer.js`):** Renders Pass 1 and Pass 2 into dedicated `640×360` offscreen framebuffers only when the `1/15 s` accumulator fires; between ticks, the cached `640×360` frame is blitted via a fullscreen shader pass (`uPass == 3` in `bloom.frag`) to guarantee compatibility across Metal/ANGLE, D3D11, and Vulkan default framebuffers.

---

## 5. Browser Validation Results (`tests/validation.html`)

Verified on `ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)` with **0 console errors, 0 shader errors, and 0 failed network requests**:

| Validation Check | Result | Measured Metrics |
|---|---|---|
| Neutral Diagnostic Bypass (`1344×756`) | **PASS** | `maxChannelError = 0/255`, `avgChannelError = 0.0000/255`, `exactMatch = 100%` |
| Independent Light Isolation (`L1–L7`) | **PASS** | `L1:-0.00764, L2:-0.01147, L3:-0.01919, L4:-0.01133, L5:-0.04674, L6:-0.00835, L7:-0.01013` |
| All-Off Blackout Reconstruction | **PASS** | Mean luminance drops `0.2410 → 0.1185` (retains nocturnal sky ambient) |
| HDR Brightening Continuity (`k = 2.0`) | **PASS** | Mean luminance rises smoothly `0.2410 → 0.2990` |
| CCTV `640×360 @ 15 FPS` Cadence | **PASS** | `15` updates per 60 ticks (`1.0 s`), FBO exact `640×360` |
| Live Interactive QA (`index.html`) | **PASS** | All 7 lights, orb drag, lightning, 4 camera modes, audio toggle, hide UI, 6 presets, and `390×844` mobile layout verified |
