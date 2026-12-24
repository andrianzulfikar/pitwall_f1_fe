import monza from './monza.json';
import monaco from './monaco.json';
import silverstone from './silverstone.json';
import spa from './spa.json';
import suzuka from './suzuka.json';
import redbullring from './redbullring.json';

export type CircuitId = 'monza' | 'monaco' | 'silverstone' | 'spa' | 'suzuka' | 'redbullring';

export interface CircuitCameraPreset {
  pos: number[];
  target: number[];
}

export interface CircuitBounds {
  centerX: number;
  centerZ: number;
  span: number;
  maxX: number;
}

export interface CircuitConfig {
  id: string;
  name: string;
  lengthMeters: number;
  totalLaps?: number;
  trackWidth: number;
  pitWidth: number;
  groundColor?: number;
  kerbColor?: number;
  harborWater?: boolean;
  /** Pegunungan Alpen: cemara lebih rapat dan bukit hijau dekat sirkuit. */
  alpine?: boolean;
  /** Elevasi = bukit (tanah ikut naik), bukan jembatan berpagar. */
  hills?: boolean;
  /** Kedalaman paddock di belakang gedung pit (m); sirkuit sempit tanpa motorhome & truk. */
  paddockDepthM?: number;
  /** Terowongan, dalam posisi lap (0..1). */
  tunnel?: { from: number; to: number };
  /** Poligon laut/pelabuhan [x, z] (m). */
  water?: number[][];
  /** Garis asli (setelah warp, sebelum dihaluskan) untuk tes kemiripan bentuk. */
  ref?: number[][];
  mainSpline: number[][];
  pitSpline: number[][];
  cameras: Record<'wide' | 'line' | 'paddock' | 'circuit', CircuitCameraPreset>;
}

export const CIRCUITS: Record<CircuitId, CircuitConfig> = {
  monza: monza as CircuitConfig,
  monaco: monaco as CircuitConfig,
  silverstone: silverstone as CircuitConfig,
  spa: spa as CircuitConfig,
  suzuka: suzuka as CircuitConfig,
  redbullring: redbullring as CircuitConfig,
};
