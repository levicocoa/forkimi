export type ReverbPresetName = 'imax' | 'classic';

export interface ReverbPreset {
  rt60: number;
  preDelayMs: number;
  earlyMs: number[];
  earlyGain: number;
  lateGain: number;
  wet: number;
  sendLowCutHz: number;
  sendHighCutHz: number;
  wetLowShelfHz: number;
  wetLowShelfDb: number;
  dampFromHz: number;
  dampToHz: number;
  seed: number;
}

export const REVERB_PRESETS: Record<ReverbPresetName, ReverbPreset>;

export interface ImpulseResponse {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  length: number;
}

export function createImpulseResponse(preset: ReverbPreset, options?: { sampleRate?: number }): ImpulseResponse;