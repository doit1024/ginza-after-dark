// Physically-inspired urban material roughness & F0 parameters (Section 11)

export const MATERIAL_PRESETS = {
  wetAsphalt: { roughness: 0.14, f0: 0.04, metallic: 0.0 },
  puddle:     { roughness: 0.045, f0: 0.025, metallic: 0.0 },
  glass:      { roughness: 0.065, f0: 0.05, metallic: 0.0 },
  metal:      { roughness: 0.18, f0: 0.62, metallic: 0.82 },
  stone:      { roughness: 0.58, f0: 0.04, metallic: 0.0 },
  concrete:   { roughness: 0.76, f0: 0.035, metallic: 0.0 },
};

export function getMaterialUniformArray() {
  return new Float32Array([
    MATERIAL_PRESETS.wetAsphalt.roughness,
    MATERIAL_PRESETS.puddle.roughness,
    MATERIAL_PRESETS.glass.roughness,
    MATERIAL_PRESETS.metal.roughness,
    MATERIAL_PRESETS.stone.roughness,
    MATERIAL_PRESETS.concrete.roughness,
  ]);
}
