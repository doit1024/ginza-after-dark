// Pure JS IEEE-754 Float16 <-> Float32 + .f16z compressed HDR binary format
// Header (16 bytes, little-endian):
//   0..3:  ASCII "GLHT" (Ginza Light HDR Texture)
//   4..5:  uint16 version = 1
//   6..7:  uint16 width
//   8..9:  uint16 height
//   10..11: uint16 channels (4 = RGBA)
//   12..13: uint16 flags (bit 0 = deflate compressed payload)
//   14..15: uint16 reserved = 0

const _f32View = new Float32Array(1);
const _u32View = new Uint32Array(_f32View.buffer);

export function float32ToFloat16(val) {
  _f32View[0] = val;
  const x = _u32View[0];
  const sign = (x >> 16) & 0x8000;
  let mantissa = x & 0x007fffff;
  let exp = (x >> 23) & 0xff;

  if (exp === 0xff) {
    // NaN or Inf
    return sign | 0x7c00 | (mantissa ? 0x0200 : 0);
  }
  const newExp = exp - 127 + 15;
  if (newExp >= 31) {
    return sign | 0x7bff; // clamp to max finite half (~65504)
  }
  if (newExp <= 0) {
    if (newExp < -10) return sign;
    mantissa = (mantissa | 0x00800000) >> (1 - newExp);
    return sign | ((mantissa + 0x00001000) >> 13);
  }
  return sign | (newExp << 10) | ((mantissa + 0x00001000) >> 13);
}

export function float16ToFloat32(h) {
  const sign = (h & 0x8000) << 16;
  const exp = (h >> 10) & 0x1f;
  const mant = h & 0x03ff;

  if (exp === 0) {
    if (mant === 0) {
      _u32View[0] = sign;
      return _f32View[0];
    }
    // subnormal
    let m = mant;
    let e = -14;
    while ((m & 0x0400) === 0) {
      m <<= 1;
      e--;
    }
    m &= 0x03ff;
    _u32View[0] = sign | ((e + 127) << 23) | (m << 13);
    return _f32View[0];
  }
  if (exp === 31) {
    _u32View[0] = sign | 0x7f800000 | (mant << 13);
    return _f32View[0];
  }
  _u32View[0] = sign | ((exp - 15 + 127) << 23) | (mant << 13);
  return _f32View[0];
}

export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c) {
  const clamped = c <= 0 ? 0 : c;
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1.0 / 2.4) - 0.055;
}

// Precomputed 8-bit sRGB -> linear LUT for fast preprocessing
export const SRGB8_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SRGB8_TO_LINEAR[i] = srgbToLinear(i / 255.0);
}

async function deflateBytes(u8) {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: u8, compressed: false };
  }
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  writer.write(u8);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return { bytes: new Uint8Array(buf), compressed: true };
}

async function inflateBytes(u8) {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  writer.write(u8);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Encode RGBA Float32Array (length = w*h*4) into compact .f16z Uint8Array.
 */
export async function encodeF16Z(floatRGBA, width, height) {
  const count = width * height * 4;
  const half = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    half[i] = float32ToFloat16(floatRGBA[i]);
  }
  const rawBytes = new Uint8Array(half.buffer);
  const { bytes: payload, compressed } = await deflateBytes(rawBytes);

  const out = new Uint8Array(16 + payload.byteLength);
  const dv = new DataView(out.buffer);
  out[0] = 0x47; // G
  out[1] = 0x4c; // L
  out[2] = 0x48; // H
  out[3] = 0x54; // T
  dv.setUint16(4, 1, true);
  dv.setUint16(6, width, true);
  dv.setUint16(8, height, true);
  dv.setUint16(10, 4, true);
  dv.setUint16(12, compressed ? 1 : 0, true);
  dv.setUint16(14, 0, true);
  out.set(payload, 16);
  return out;
}

/**
 * Decode .f16z ArrayBuffer -> { width, height, channels, halfData: Uint16Array }
 */
export async function decodeF16Z(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  if (bytes[0] !== 0x47 || bytes[1] !== 0x4c || bytes[2] !== 0x48 || bytes[3] !== 0x54) {
    throw new Error('Invalid GLHT float16 header');
  }
  const width = dv.getUint16(6, true);
  const height = dv.getUint16(8, true);
  const channels = dv.getUint16(10, true);
  const flags = dv.getUint16(12, true);
  const payload = bytes.subarray(16);
  const raw = (flags & 1) ? await inflateBytes(payload) : payload.slice();
  const halfData = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  return { width, height, channels, halfData };
}

export function halfArrayToFloat32(halfData) {
  const out = new Float32Array(halfData.length);
  for (let i = 0; i < halfData.length; i++) {
    out[i] = float16ToFloat32(halfData[i]);
  }
  return out;
}
