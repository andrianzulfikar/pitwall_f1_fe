import monza from './monza.json';
import monaco from './monaco.json';
import silverstone from './silverstone.json';
import spa from './spa.json';
import suzuka from './suzuka.json';

export type CircuitId = 'monza' | 'monaco' | 'silverstone' | 'spa' | 'suzuka';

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
  mainSpline: number[][];
  pitSpline: number[][];
  cameras: Record<'wide' | 'line' | 'pit' | 'paddock' | 'circuit', CircuitCameraPreset>;
}

export const CIRCUITS: Record<CircuitId, CircuitConfig> = {
  monza: monza as CircuitConfig,
  monaco: monaco as CircuitConfig,
  silverstone: silverstone as CircuitConfig,
  spa: spa as CircuitConfig,
  suzuka: suzuka as CircuitConfig,
};
