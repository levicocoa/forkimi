export type CinemaRenderTier = 'low' | 'full';

export declare const LOW_TIER_MAX_SHORT_SIDE: number;
export declare const LOW_TIER_MAX_CORES: number;
export declare const LOW_TIER_MAX_MEMORY_GB: number;
export declare const LOW_TIER_MAX_PIXELS: number;
export declare const FULL_TIER_LIGHT_SAMPLE_MS: number;
export declare const LOW_TIER_LIGHT_SAMPLE_MS: number;
export declare const FULL_TIER_SAMPLE_STEP: number;
export declare const LOW_TIER_SAMPLE_STEP: number;

export declare function resolveRenderTier(device?: {
  coarsePointer?: boolean;
  viewportShortSide?: number;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}): CinemaRenderTier;

export declare function computeRenderPixelRatio(input?: {
  quality?: 'low' | 'balanced' | 'high';
  tier?: CinemaRenderTier;
  dpr?: number;
  width?: number;
  height?: number;
}): number;

export declare function shadowMapSizeFor(input?: {
  quality?: 'low' | 'balanced' | 'high';
  tier?: CinemaRenderTier;
}): number;
