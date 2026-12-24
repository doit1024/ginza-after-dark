// WebGL2 Texture Loader, Capability Probe & Mask Packer (Section 19)
import { decodeF16Z, halfArrayToFloat32, SRGB8_TO_LINEAR } from './utils/float16.js';

export function probeWebGL2Capabilities(gl) {
  const extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
  const extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
  const extHalfFloatLinear = gl.getExtension('OES_texture_half_float_linear');
  const extFloatLinear = gl.getExtension('OES_texture_float_linear');

  return {
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxTextureUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
    maxArrayTextureLayers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS),
    colorBufferFloat: Boolean(extColorBufferFloat),
    colorBufferHalfFloat: Boolean(extColorBufferHalfFloat || extColorBufferFloat),
    halfFloatLinear: Boolean(extHalfFloatLinear || true), // WebGL2 core guarantees RGBA16F linear filtering
    floatLinear: Boolean(extFloatLinear),
    renderer: (() => {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    })(),
  };
}

async function loadImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error(`Failed to load texture: ${url}`));
    img.src = url;
  });
  return img;
}

function imageToPixels(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
}

function create2DTextureFromImage(gl, img, filter = gl.LINEAR) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
  return tex;
}

function create2DTextureFromRGBA(gl, data, width, height, filter = gl.LINEAR) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return tex;
}

function resolveAssetUrl(relPath) {
  return new URL('../' + relPath.replace(/^\.?\//, ''), import.meta.url).href;
}

export async function loadSceneAssetBundle(scene, onProgress = () => {}) {
  onProgress('Loading master photograph and auxiliary maps…', 0.1);
  const [
    originalImg,
    depthImg,
    normalImg,
    albedoImg,
    skyImg,
    roadImg,
    puddlesImg,
    sidewalkImg,
    glassImg,
    metalImg,
    buildingsImg,
    emissiveImg,
    trafficImg,
  ] = await Promise.all([
    loadImage(resolveAssetUrl(scene.assets.original)),
    loadImage(resolveAssetUrl(scene.assets.depth)),
    loadImage(resolveAssetUrl(scene.assets.normal)),
    loadImage(resolveAssetUrl(scene.assets.albedo)),
    loadImage(resolveAssetUrl(scene.assets.masks.sky)),
    loadImage(resolveAssetUrl(scene.assets.masks.road)),
    loadImage(resolveAssetUrl(scene.assets.masks.puddles)),
    loadImage(resolveAssetUrl(scene.assets.masks.sidewalk)),
    loadImage(resolveAssetUrl(scene.assets.masks.glass)),
    loadImage(resolveAssetUrl(scene.assets.masks.metal)),
    loadImage(resolveAssetUrl(scene.assets.masks.buildings)),
    loadImage(resolveAssetUrl(scene.assets.masks.emissive)),
    loadImage(resolveAssetUrl(scene.assets.masks.traffic)),
  ]);

  const width = originalImg.naturalWidth;
  const height = originalImg.naturalHeight;

  onProgress('Decoding 7 Float16 HDR light layers…', 0.45);
  const lightSlices = [];
  for (let i = 0; i < scene.lights.length; i++) {
    const l = scene.lights[i];
    if (l.lightLayerF16Z) {
      const res = await fetch(resolveAssetUrl(l.lightLayerF16Z));
      if (res.ok) {
        const decoded = await decodeF16Z(await res.arrayBuffer());
        lightSlices.push({ format: 'f16', data: decoded.halfData, width: decoded.width, height: decoded.height });
        onProgress(`Decoded HDR layer ${l.id}…`, 0.45 + ((i + 1) / scene.lights.length) * 0.45);
        continue;
      }
    }
    // Graceful fallback to PNG light layer decoded to linear float
    const img = await loadImage(resolveAssetUrl(l.lightLayerTexture));
    const px = imageToPixels(img).data;
    const f32 = new Float32Array(width * height * 4);
    for (let k = 0; k < px.length; k += 4) {
      f32[k]     = SRGB8_TO_LINEAR[px[k]];
      f32[k + 1] = SRGB8_TO_LINEAR[px[k + 1]];
      f32[k + 2] = SRGB8_TO_LINEAR[px[k + 2]];
      f32[k + 3] = 1.0;
    }
    lightSlices.push({ format: 'f32', data: f32, width, height });
  }

  // Keep CPU copy of depth & original pixels for 3D orb raycasting and neutral pixel validation
  const originalPx = imageToPixels(originalImg).data;
  const depthPx = imageToPixels(depthImg).data;
  const depthFloat01 = new Float32Array(width * height);
  for (let i = 0; i < depthFloat01.length; i++) {
    depthFloat01[i] = depthPx[i * 4] / 255.0;
  }

  // Pack masks into MaskA (sky, road, puddles, sidewalk) and MaskB (glass, metal, buildings, emissive)
  const skyPx = imageToPixels(skyImg).data;
  const roadPx = imageToPixels(roadImg).data;
  const puddlesPx = imageToPixels(puddlesImg).data;
  const sidewalkPx = imageToPixels(sidewalkImg).data;
  const glassPx = imageToPixels(glassImg).data;
  const metalPx = imageToPixels(metalImg).data;
  const buildingsPx = imageToPixels(buildingsImg).data;
  const emissivePx = imageToPixels(emissiveImg).data;

  const maskAData = new Uint8Array(width * height * 4);
  const maskBData = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    maskAData[p]     = skyPx[p];
    maskAData[p + 1] = roadPx[p];
    maskAData[p + 2] = puddlesPx[p];
    maskAData[p + 3] = sidewalkPx[p];

    maskBData[p]     = glassPx[p];
    maskBData[p + 1] = metalPx[p];
    maskBData[p + 2] = buildingsPx[p];
    maskBData[p + 3] = emissivePx[p];
  }

  onProgress('Assets ready.', 1.0);
  return {
    width,
    height,
    originalImg,
    originalPx,
    depthImg,
    depthFloat01,
    normalImg,
    albedoImg,
    maskAData,
    maskBData,
    trafficImg,
    lightSlices,
  };
}

export function uploadSceneTextures(gl, bundle, caps) {
  const { width, height } = bundle;
  const textures = {
    original: create2DTextureFromImage(gl, bundle.originalImg, gl.LINEAR),
    depth: create2DTextureFromImage(gl, bundle.depthImg, gl.LINEAR),
    normal: create2DTextureFromImage(gl, bundle.normalImg, gl.LINEAR),
    albedo: create2DTextureFromImage(gl, bundle.albedoImg, gl.LINEAR),
    maskA: create2DTextureFromRGBA(gl, bundle.maskAData, width, height, gl.LINEAR),
    maskB: create2DTextureFromRGBA(gl, bundle.maskBData, width, height, gl.LINEAR),
    maskTraffic: create2DTextureFromImage(gl, bundle.trafficImg, gl.LINEAR),
    lightArray: null,
  };

  // Upload all 7 HDR light layers into a single WebGL2 TEXTURE_2D_ARRAY (RGBA16F)
  const layerCount = bundle.lightSlices.length;
  const lightArray = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, lightArray);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

  const allHalf = bundle.lightSlices.every((s) => s.format === 'f16');
  if (allHalf && caps.maxArrayTextureLayers >= layerCount) {
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, width, height, layerCount);
    for (let i = 0; i < layerCount; i++) {
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0,
        0, 0, i,
        width, height, 1,
        gl.RGBA, gl.HALF_FLOAT,
        bundle.lightSlices[i].data
      );
    }
  } else {
    // Fallback to RGBA8 normalized texture array if half-float fails
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, width, height, layerCount);
    for (let i = 0; i < layerCount; i++) {
      const sl = bundle.lightSlices[i];
      const f32 = sl.format === 'f16' ? halfArrayToFloat32(sl.data) : sl.data;
      const u8 = new Uint8Array(width * height * 4);
      for (let k = 0; k < u8.length; k++) {
        u8[k] = Math.max(0, Math.min(255, Math.round(Math.max(0, f32[k]) * 255)));
      }
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0,
        0, 0, i,
        width, height, 1,
        gl.RGBA, gl.UNSIGNED_BYTE,
        u8
      );
    }
  }

  textures.lightArray = lightArray;
  return textures;
}

export function deleteSceneTextures(gl, textures) {
  if (!textures) return;
  for (const key of Object.keys(textures)) {
    if (textures[key]) gl.deleteTexture(textures[key]);
  }
}
