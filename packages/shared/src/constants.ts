/**
 * Shared physical dimensions, gameplay tuning, and network constants
 * for Project Waterful. Used identically by the authoritative Node.js
 * server and the browser client.
 */

export const GAME_VERSION = '1.0.0';
export const ROOM_NAME = 'waterful_match';

// Chamber interior physical dimensions (meters-equivalent arcade scale)
export const CHAMBER = {
  MIN_X: -3.0,
  MAX_X: 3.0,
  WIDTH: 6.0,
  MIN_Y: 0.0,
  MAX_Y: 7.6,
  HEIGHT: 7.6,
  MIN_Z: -0.72,
  MAX_Z: 0.72,
  DEPTH: 1.44,
  WALL_THICKNESS: 0.4,
} as const;

// Ring torus dimensions — 12-capsule compound collider matches visual TorusGeometry
export const RING_COUNT = 6;
export const R_MAJOR = 0.44;
export const R_TUBE = 0.115;
export const R_MID = 0.425;
export const R_INNER = R_MID - R_TUBE; // 0.310 clear inner hole radius
export const RING_SEGMENTS = 12;
export const RING_COLORS = [
  '#ff477e', // Coral Pink
  '#ffd23f', // Sunny Yellow
  '#2ee68a', // Mint Green
  '#ff8a2a', // Tangerine
  '#a855f7', // Berry Purple
  '#f8fafc', // Pearl White
] as const;

// Vertical pegs with sculpted rounded tips rising from molded pedestals
export const PEG_POSITIONS = [-1.15, 1.15] as const;
export const PEG_Z = 0.0;
export const PEG_BASE_Y = 1.05;
export const PEG_TIP_Y = 3.25;
export const PEG_RADIUS = 0.135; // Inner hole clearance ratio = 0.310 / 0.135 = 2.30x
export const PEDESTAL_RADIUS = 0.48;
export const PEDESTAL_HEIGHT = PEG_BASE_Y;
export const MAX_STACK_PER_PEG = 6;

// Water jet nozzles embedded in the sloped lower floor
export const NOZZLE_X = [-1.95, 1.95] as const;
export const NOZZLE_Y = 0.12;

// Simulation timing & lifecycle
export const FIXED_DT = 1 / 60;
export const SERVER_PATCH_RATE_MS = 1000 / 30; // 30 Hz authoritative delta snapshots
export const COUNTDOWN_SEC = 3;
export const RECONNECT_GRACE_SEC = 25;
export const CLOSE_CODE_ROOM_EXPIRED = 4008;
export const WAITING_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const FINISHED_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes

// Placement detection thresholds
export const SETTLE_REQUIRED_SEC = 0.45;
export const PLACEMENT_RADIAL_FACTOR = 0.98;
export const PLACEMENT_MIN_NORMAL_Y = 0.62;
export const PLACEMENT_MAX_LINEAR_SPEED = 0.70;
export const PLACEMENT_MAX_ANGULAR_SPEED = 2.4;
export const STACK_SPACING_Y = R_TUBE * 2.02;

// Difficulty presets (Online competitive always uses 'classic')
export type DifficultyId = 'chill' | 'classic' | 'pro';

export interface PhysicsPreset {
  readonly id: DifficultyId;
  readonly label: string;
  readonly description: string;
  readonly gravityY: number;
  readonly jetThrust: number;
  readonly jetHeldFloor: number;
  readonly jetDecayRate: number;
  readonly settleRequiredSec: number;
  readonly maxLinearSpeed: number;
  readonly minNormalY: number;
  readonly turbulence: number;
}

export const PHYSICS_PRESETS: Record<DifficultyId, PhysicsPreset> = {
  chill: {
    id: 'chill',
    label: 'Chill',
    description: 'Gentle gravity, extra forgiving settles',
    gravityY: -3.2,
    jetThrust: 27.0,
    jetHeldFloor: 0.44,
    jetDecayRate: 2.9,
    settleRequiredSec: 0.32,
    maxLinearSpeed: 0.85,
    minNormalY: 0.56,
    turbulence: 0.22,
  },
  classic: {
    id: 'classic',
    label: 'Classic',
    description: 'Authentic handheld Waterful feel',
    gravityY: -3.8,
    jetThrust: 30.0,
    jetHeldFloor: 0.42,
    jetDecayRate: 3.1,
    settleRequiredSec: SETTLE_REQUIRED_SEC,
    maxLinearSpeed: PLACEMENT_MAX_LINEAR_SPEED,
    minNormalY: PLACEMENT_MIN_NORMAL_Y,
    turbulence: 0.30,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    description: 'Livelier currents, crisp peg alignment',
    gravityY: -4.4,
    jetThrust: 33.5,
    jetHeldFloor: 0.40,
    jetDecayRate: 3.4,
    settleRequiredSec: 0.55,
    maxLinearSpeed: 0.55,
    minNormalY: 0.70,
    turbulence: 0.45,
  },
};

// Available handheld toy shell colors
export interface ShellTheme {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly accent: string;
  readonly trim: string;
}

export const SHELL_THEMES: readonly ShellTheme[] = [
  { id: 'coral', name: 'Coral Red', color: '#e6423d', accent: '#ffd23f', trim: '#ff7d6b' },
  { id: 'cobalt', name: 'Ocean Blue', color: '#1b7ec2', accent: '#ffd23f', trim: '#5ec5ff' },
  { id: 'teal', name: 'Retro Teal', color: '#149a9b', accent: '#ffcf48', trim: '#63e2dc' },
  { id: 'amber', name: 'Sunny Amber', color: '#ea861e', accent: '#fff066', trim: '#ffc15e' },
];

export interface RingTransform {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  placedPeg: number; // -1 if free, 0 or 1 if settled on peg
}

// Deterministic symmetric starting ring poses resting near the lower tank
export const INITIAL_RING_POSES: ReadonlyArray<{ x: number; y: number; z: number }> = [
  { x: -2.28, y: 0.56, z: -0.04 },
  { x: -2.22, y: 1.06, z: 0.05 },
  { x: -0.14, y: 0.48, z: 0.04 },
  { x: 0.14, y: 0.96, z: -0.04 },
  { x: 2.22, y: 1.06, z: -0.05 },
  { x: 2.28, y: 0.56, z: 0.04 },
];

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const MAX_NICKNAME_LENGTH = 18;
