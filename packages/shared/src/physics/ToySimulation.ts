import {
  CHAMBER,
  FIXED_DT,
  INITIAL_RING_POSES,
  MAX_STACK_PER_PEG,
  NOZZLE_X,
  PEDESTAL_HEIGHT,
  PEDESTAL_RADIUS,
  PEG_BASE_Y,
  PEG_POSITIONS,
  PEG_RADIUS,
  PEG_TIP_Y,
  PHYSICS_PRESETS,
  PLACEMENT_MAX_ANGULAR_SPEED,
  PLACEMENT_RADIAL_FACTOR,
  R_INNER,
  R_MID,
  R_TUBE,
  RING_COUNT,
  RING_SEGMENTS,
  STACK_SPACING_Y,
  type DifficultyId,
  type PhysicsPreset,
  type RingTransform,
} from '../constants.js';
import { SeededRng } from '../rng.js';
import { getRapier } from './rapier.js';
import type RAPIER from '@dimforge/rapier3d-compat';

export type { RingTransform };

// Rapier interaction groups: (membership << 16) | filter
// Rings keep their genuine 12-capsule hollow torus against pegs/walls,
// while colliding with other rings through a solid convex disc hull so
// rings can stack and bounce naturally without ever threading or interlocking.
const GROUP_WORLD = 1 << 0; // Chamber walls, ramps, pedestals, and pegs
const GROUP_RING_TORUS = 1 << 1; // 12-capsule hollow torus (collides with world & pegs)
const GROUP_RING_HULL = 1 << 2; // Solid convex roundCylinder hull (collides with other rings only)

const COLLISION_WORLD = (GROUP_WORLD << 16) | GROUP_RING_TORUS;
const COLLISION_RING_TORUS = (GROUP_RING_TORUS << 16) | GROUP_WORLD;
const COLLISION_RING_HULL = (GROUP_RING_HULL << 16) | GROUP_RING_HULL;

export interface SimulationSnapshot {
  elapsedMs: number;
  jetLeft: number;
  jetRight: number;
  pumpLeft: boolean;
  pumpRight: boolean;
  placedCount: number;
  completed: boolean;
  finishTimeMs: number;
  rings: RingTransform[];
  collisionIntensity: number;
}

export interface ToySimulationCallbacks {
  onRingPlaced?: (ringIndex: number, pegIndex: number, placedCount: number, elapsedMs: number) => void;
  onCollision?: (intensity: number) => void;
}

interface RingEntry {
  index: number;
  body: RAPIER.RigidBody;
  placedPeg: number;
  settleTimer: number;
  candidatePeg: number;
  placedAtMs: number;
  prevSpeed: number;
}

/**
 * Rotate a vector (0, 1, 0) to target tangent (-sin(theta), 0, cos(theta))
 * using unit quaternion around axis (cos(theta), 0, sin(theta)) by +90 deg:
 * q = (cos(theta)*sqrt(1/2), 0, sin(theta)*sqrt(1/2), sqrt(1/2))
 *
 * Verify:
 * Let u = (c, 0, s), theta_rot = pi/2, q = (c*a, 0, s*a, a) where a = SQRT1_2.
 * v = (0, 1, 0) -> q * v * q^-1 = (2*(q.y*q.z - q.w*q.x), 1 - 2*(q.x^2+q.z^2), 2*(q.x*q.y + q.w*q.z))
 * Wait:
 *   x' = 2*(0 - a*c*a) = -c  (Wait: that's radial, let's compute tangent carefully!)
 * To map Y=(0,1,0) to tangent T=(-sin θ, 0, cos θ):
 *   axis = normalize(Y x T) = normalize((cos θ, 0, sin θ))
 *   angle = +pi/2 -> q = (cos θ * √½, 0, sin θ * √½, √½)
 *   Checking Rodrigues: v' = (Y·axis)axis + (axis×Y)sin(π/2) = 0 + (cos θ, 0, sin θ) × (0, 1, 0)
 *   = (0 - sin θ, 0, cos θ - 0) = (-sin θ, 0, cos θ) = T!
 * Exact quaternion verified!
 */
function segmentQuaternion(theta: number): { x: number; y: number; z: number; w: number } {
  const a = Math.SQRT1_2;
  return {
    x: Math.cos(theta) * a,
    y: 0,
    z: Math.sin(theta) * a,
    w: a,
  };
}

/**
 * Rotates local +Y axis (0, 1, 0) by unit quaternion (qx, qy, qz, qw).
 * Returns world-space ring normal Y component (for uprightness check).
 */
function ringNormalY(qx: number, _qy: number, qz: number, _qw: number): number {
  return 1 - 2 * (qx * qx + qz * qz);
}

/**
 * Rotates local +Y axis (0, 1, 0) by unit quaternion (qx, qy, qz, qw).
 */
function ringNormal(qx: number, qy: number, qz: number, qw: number): { x: number; y: number; z: number } {
  return {
    x: 2 * (qx * qy - qw * qz),
    y: 1 - 2 * (qx * qx + qz * qz),
    z: 2 * (qy * qz + qw * qx),
  };
}

/**
 * Authoritative 3D Rapier physics simulation for ONE handheld Waterful toy.
 * Runs identically in Node.js (server) and Browser (Solo mode).
 */
export class ToySimulation {
  private readonly rapier: typeof RAPIER;
  private readonly world: RAPIER.World;
  private readonly preset: PhysicsPreset;
  private readonly rng: SeededRng;
  private readonly callbacks: ToySimulationCallbacks;
  private readonly targetRings: number;

  private rings: RingEntry[] = [];
  private pegStack: [number, number] = [0, 0];
  private jet: [number, number] = [0, 0];
  private held: [boolean, boolean] = [false, false];
  private elapsedSec = 0;
  private placedCount = 0;
  private finishTimeMs = 0;
  private lastCollisionIntensity = 0;
  private disposed = false;

  // Deterministic symmetric starting ring poses resting near the lower tank
  static readonly INITIAL_RING_POSES = INITIAL_RING_POSES;

  constructor(options: {
    seed?: number;
    difficulty?: DifficultyId;
    targetRings?: number;
    callbacks?: ToySimulationCallbacks;
  } = {}) {
    this.rapier = getRapier();
    this.preset = PHYSICS_PRESETS[options.difficulty ?? 'classic'];
    this.rng = new SeededRng(options.seed ?? 1337);
    this.callbacks = options.callbacks ?? {};
    this.targetRings = Math.max(1, Math.min(RING_COUNT, options.targetRings ?? RING_COUNT));

    this.world = new this.rapier.World({ x: 0.0, y: this.preset.gravityY, z: 0.0 });
    this.world.timestep = FIXED_DT;

    this.buildStaticChamber();
    this.buildRings();
  }

  private buildStaticChamber(): void {
    const R = this.rapier;
    const t = CHAMBER.WALL_THICKNESS;
    const staticBody = this.world.createRigidBody(R.RigidBodyDesc.fixed());

    // Floor
    this.world.createCollider(
      R.ColliderDesc.cuboid(CHAMBER.WIDTH / 2 + t, t / 2, CHAMBER.DEPTH / 2 + t)
        .setTranslation(0, CHAMBER.MIN_Y - t / 2, 0)
        .setFriction(0.22)
        .setRestitution(0.22)
        .setCollisionGroups(COLLISION_WORLD),
      staticBody
    );

    // Ceiling
    this.world.createCollider(
      R.ColliderDesc.cuboid(CHAMBER.WIDTH / 2 + t, t / 2, CHAMBER.DEPTH / 2 + t)
        .setTranslation(0, CHAMBER.MAX_Y + t / 2, 0)
        .setFriction(0.15)
        .setRestitution(0.25)
        .setCollisionGroups(COLLISION_WORLD),
      staticBody
    );

    // Left & right walls
    for (const s of [-1, 1]) {
      this.world.createCollider(
        R.ColliderDesc.cuboid(t / 2, CHAMBER.HEIGHT / 2 + t, CHAMBER.DEPTH / 2 + t)
          .setTranslation(s * (CHAMBER.WIDTH / 2 + t / 2), CHAMBER.HEIGHT / 2, 0)
          .setFriction(0.15)
          .setRestitution(0.28)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );
    }

    // Back & front acrylic walls (tight Z pocket keeps rings readable & near peg plane)
    for (const s of [-1, 1]) {
      this.world.createCollider(
        R.ColliderDesc.cuboid(CHAMBER.WIDTH / 2 + t, CHAMBER.HEIGHT / 2 + t, t / 2)
          .setTranslation(0, CHAMBER.HEIGHT / 2, s * (CHAMBER.DEPTH / 2 + t / 2))
          .setFriction(0.08)
          .setRestitution(0.20)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );
    }

    // Sloped floor ramps funneling rings toward the two jet nozzles (X = ±1.95)
    // Outer ramps pushing inward from walls toward ±1.95
    for (const s of [-1, 1]) {
      const rampAngle = s * -0.26;
      const qz = Math.sin(rampAngle / 2);
      const qw = Math.cos(rampAngle / 2);
      this.world.createCollider(
        R.ColliderDesc.cuboid(0.58, 0.14, CHAMBER.DEPTH / 2)
          .setTranslation(s * 2.55, 0.12, 0)
          .setRotation({ x: 0, y: 0, z: qz, w: qw })
          .setFriction(0.10)
          .setRestitution(0.18)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );
    }

    // Gentle center mound pushing resting rings toward left or right nozzle
    for (const s of [-1, 1]) {
      const moundAngle = s * 0.24;
      const qz = Math.sin(moundAngle / 2);
      const qw = Math.cos(moundAngle / 2);
      this.world.createCollider(
        R.ColliderDesc.cuboid(0.62, 0.14, CHAMBER.DEPTH / 2)
          .setTranslation(s * 0.42, 0.08, 0)
          .setRotation({ x: 0, y: 0, z: qz, w: qw })
          .setFriction(0.10)
          .setRestitution(0.18)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );
    }

    // Two molded pedestals and vertical rounded-tip peg capsules
    for (const px of PEG_POSITIONS) {
      // Pedestal cylinder from Y=0 to Y=PEG_BASE_Y
      this.world.createCollider(
        R.ColliderDesc.cylinder(PEDESTAL_HEIGHT / 2, PEDESTAL_RADIUS * 0.92)
          .setTranslation(px, PEDESTAL_HEIGHT / 2, 0)
          .setFriction(0.45)
          .setRestitution(0.12)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );

      // Vertical rounded peg capsule from PEG_BASE_Y to PEG_TIP_Y
      // Capsule total height = 2 * halfHeight + 2 * radius
      const totalSpan = PEG_TIP_Y - PEG_BASE_Y;
      const halfHeight = Math.max(0.1, totalSpan / 2 - PEG_RADIUS);
      const centerY = PEG_BASE_Y + totalSpan / 2;
      this.world.createCollider(
        R.ColliderDesc.capsule(halfHeight, PEG_RADIUS)
          .setTranslation(px, centerY, 0)
          .setFriction(0.32)
          .setRestitution(0.18)
          .setCollisionGroups(COLLISION_WORLD),
        staticBody
      );
    }
  }

  private buildRings(): void {
    const R = this.rapier;
    const segmentHalfHeight = (Math.PI * R_MID) / RING_SEGMENTS; // ~0.111

    for (let i = 0; i < RING_COUNT; i++) {
      const pose = ToySimulation.INITIAL_RING_POSES[i];
      const bodyDesc = R.RigidBodyDesc.dynamic()
        .setTranslation(pose.x, pose.y, pose.z)
        .setCcdEnabled(true)
        .setLinearDamping(1.1)
        .setAngularDamping(1.8);

      const body = this.world.createRigidBody(bodyDesc);

      // 12-capsule compound torus collider creating a genuine physical hole
      for (let seg = 0; seg < RING_SEGMENTS; seg++) {
        const theta = (seg + 0.5) * ((Math.PI * 2) / RING_SEGMENTS);
        const lx = R_MID * Math.cos(theta);
        const lz = R_MID * Math.sin(theta);
        const q = segmentQuaternion(theta);

        const colDesc = R.ColliderDesc.capsule(segmentHalfHeight, R_TUBE)
          .setTranslation(lx, 0, lz)
          .setRotation(q)
          .setDensity(1.0)
          .setFriction(0.30)
          .setRestitution(0.24)
          .setCollisionGroups(COLLISION_RING_TORUS);

        this.world.createCollider(colDesc, body);
      }

      // Solid convex disc matching the exact outer silhouette of the torus
      // (outer radius = R_MID + R_TUBE = 0.540, half-height = R_TUBE = 0.115).
      // Collides ONLY with other rings so rings stack and bounce realistically
      // but can NEVER pass through each other's holes or become chain-linked.
      const hullHalfH = 0.005;
      const hullBorder = R_TUBE - hullHalfH;
      const hullRadius = R_MID + hullHalfH;
      const hullDesc = R.ColliderDesc.roundCylinder(hullHalfH, hullRadius, hullBorder)
        .setDensity(0.0)
        .setFriction(0.16)
        .setRestitution(0.24)
        .setCollisionGroups(COLLISION_RING_HULL);
      this.world.createCollider(hullDesc, body);

      this.rings.push({
        index: i,
        body,
        placedPeg: -1,
        settleTimer: 0,
        candidatePeg: -1,
        placedAtMs: 0,
        prevSpeed: 0,
      });
    }
  }

  /**
   * Direct pose setter intended for physics unit testing & diagnostics ONLY.
   * Never exposed as a client network message.
   */
  setRingPoseForTest(
    ringIndex: number,
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number; w: number } = { x: 0, y: 0, z: 0, w: 1 }
  ): void {
    const entry = this.rings[ringIndex];
    if (!entry) return;
    entry.body.setTranslation(pos, true);
    entry.body.setRotation(rot, true);
    entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    entry.settleTimer = 0;
    entry.candidatePeg = -1;
  }

  setPump(side: 0 | 1, pressed: boolean): void {
    if (this.disposed) return;
    const was = this.held[side];
    this.held[side] = pressed;
    if (pressed && !was) {
      // Rising-edge pressure burst reproduces the crisp vintage handheld pump kick
      this.jet[side] = 1.0;
    }
  }

  getJet(side: 0 | 1): number {
    return this.jet[side];
  }

  getPlacedCount(): number {
    return this.placedCount;
  }

  isCompleted(): boolean {
    return this.placedCount >= this.targetRings;
  }

  getFinishTimeMs(): number {
    return this.finishTimeMs;
  }

  getElapsedMs(): number {
    return this.elapsedSec * 1000;
  }

  step(dt: number = FIXED_DT): void {
    if (this.disposed) return;
    this.elapsedSec += dt;
    this.lastCollisionIntensity = 0;

    // Decay pressure bursts smoothly to held steady floor
    for (let j = 0; j < 2; j++) {
      const floor = this.held[j] ? this.preset.jetHeldFloor : 0;
      this.jet[j] = Math.max(this.jet[j] * Math.exp(-this.preset.jetDecayRate * dt), floor);
      if (this.jet[j] < 0.005) this.jet[j] = 0;
    }

    // Apply hydrodynamics & jet impulses to all unplaced rings
    for (const entry of this.rings) {
      if (entry.placedPeg >= 0) continue;

      const body = entry.body;
      const pos = body.translation();
      const vel = body.linvel();
      const rot = body.rotation();
      const ang = body.angvel();
      const mass = Math.max(0.05, body.mass());

      let fx = 0;
      let fy = 0;
      let fz = 0;
      let tx = 0;
      let ty = 0;
      let tz = 0;

      // Water jet force cones from left & right floor nozzles
      for (let j = 0; j < 2; j++) {
        const power = this.jet[j];
        if (power <= 0.01) continue;
        const jx = NOZZLE_X[j];
        const dx = pos.x - jx;
        const heightNorm = Math.max(0, Math.min(1, pos.y / CHAMBER.HEIGHT));
        const radial = Math.exp(-((dx / 1.55) ** 2));
        const depthBoost = 0.55 + 0.55 * (1 - heightNorm * 0.7);
        const fJet = power * radial * depthBoost;

        // Upward water thrust (scaled by body mass for consistent arcade feel)
        fy += this.preset.jetThrust * fJet * 0.88 * mass;

        // Inward circulation swirl near the top of the chamber (guides rings over pegs!)
        const swirlDir = j === 0 ? 1 : -1;
        const swirlStrength = pos.y > 4.0 ? 5.2 : pos.y > 2.6 ? 2.8 : 0.9;
        fx += swirlDir * power * swirlStrength * (0.35 + radial * 0.65) * mass;

        // Off-center hydrodynamic torque produces natural 3D tumbling
        tz += -dx * fJet * 0.42 * mass;
        tx += (pos.z * -0.55 + (this.rng.next() - 0.5) * 0.12) * fJet * mass;
        ty += (this.rng.next() - 0.5) * 0.08 * fJet * mass;
      }

      // Anisotropic water drag (flat face drags more -> realistic fluttering & leveling)
      const n = ringNormal(rot.x, rot.y, rot.z, rot.w);
      const vn = vel.x * n.x + vel.y * n.y + vel.z * n.z;
      const normalDrag = 1.65 * mass;
      fx += -vn * n.x * normalDrag;
      fy += -vn * n.y * normalDrag;
      fz += -vn * n.z * normalDrag;

      // Hydrodynamic righting torque: cross(n, targetUp) = (-n.z, 0, n.x)
      // Gentle leveling lets rings flutter authentically rather than snapping flat instantly
      const upSign = n.y >= 0 ? 1 : -1;
      tx += -n.z * upSign * 0.045 * mass;
      tz += n.x * upSign * 0.045 * mass;

      // Gentle Z-centering water cushion keeps rings readable and clear of wall friction
      fz += -pos.z * 0.9 * mass;

      // Subtle deterministic micro-turbulence
      const turb = this.preset.turbulence * (0.35 + this.jet[0] + this.jet[1]) * mass;
      fx += (this.rng.next() - 0.5) * turb;
      fz += (this.rng.next() - 0.5) * turb * 0.2;
      tz += (this.rng.next() - 0.5) * turb * 0.12;

      body.applyImpulse({ x: fx * dt, y: fy * dt, z: fz * dt }, true);
      body.applyTorqueImpulse({ x: tx * dt, y: ty * dt, z: tz * dt }, true);

      // Cap extreme speeds to guarantee stability on low-spec devices
      const spd = Math.hypot(vel.x, vel.y, vel.z);
      if (spd > 9.5) {
        const s = 9.5 / spd;
        body.setLinvel({ x: vel.x * s, y: vel.y * s, z: vel.z * s }, true);
      }
      const angSpd = Math.hypot(ang.x, ang.y, ang.z);
      if (angSpd > 10) {
        const s = 10 / angSpd;
        body.setAngvel({ x: ang.x * s, y: ang.y * s, z: ang.z * s }, true);
      }
      entry.prevSpeed = spd;
    }

    // Step Rapier 3D rigid-body world
    this.world.step();

    // Post-step checks: safety bounds, collision intensity hint, physical peg placement
    let peakDeltaSpeed = 0;
    for (const entry of this.rings) {
      if (entry.placedPeg >= 0) continue;

      const body = entry.body;
      const pos = body.translation();
      const vel = body.linvel();
      const rot = body.rotation();
      const ang = body.angvel();

      // Safety clamp in case of pathological solver impulse (should never fire under normal play)
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
        const fallback = ToySimulation.INITIAL_RING_POSES[entry.index];
        body.setTranslation(fallback, true);
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        continue;
      }

      // Hard chamber containment guard — prevents any ring from tunneling out under high impulses
      const minX = CHAMBER.MIN_X + R_TUBE;
      const maxX = CHAMBER.MAX_X - R_TUBE;
      const minY = CHAMBER.MIN_Y + R_TUBE;
      const maxY = CHAMBER.MAX_Y - R_TUBE;
      const minZ = -CHAMBER.DEPTH / 2 + R_TUBE;
      const maxZ = CHAMBER.DEPTH / 2 - R_TUBE;
      const tol = 0.15;
      if (
        pos.x < minX - tol ||
        pos.x > maxX + tol ||
        pos.y < minY - tol ||
        pos.y > maxY + tol ||
        pos.z < minZ - tol ||
        pos.z > maxZ + tol
      ) {
        body.setTranslation(
          {
            x: Math.max(minX, Math.min(maxX, pos.x)),
            y: Math.max(minY, Math.min(maxY, pos.y)),
            z: Math.max(minZ, Math.min(maxZ, pos.z)),
          },
          true
        );
        body.setLinvel({ x: vel.x * 0.35, y: vel.y * 0.35, z: vel.z * 0.35 }, true);
      }

      const spd = Math.hypot(vel.x, vel.y, vel.z);
      const deltaV = Math.max(0, entry.prevSpeed - spd);
      if (deltaV > peakDeltaSpeed) peakDeltaSpeed = deltaV;

      // Physical ring-around-peg detection
      let matchedPeg = -1;
      for (let i = 0; i < PEG_POSITIONS.length; i++) {
        if (this.pegStack[i] >= MAX_STACK_PER_PEG) continue;
        const pegX = PEG_POSITIONS[i];
        const radialDist = Math.hypot(pos.x - pegX, pos.z);
        const ny = Math.abs(ringNormalY(rot.x, rot.y, rot.z, rot.w));
        const stackHeight = this.pegStack[i] * STACK_SPACING_Y;
        const expectedRestY = PEG_BASE_Y + R_TUBE + stackHeight;

        const enclosed = radialDist < R_INNER * PLACEMENT_RADIAL_FACTOR;
        const inPegVerticalBand = pos.y >= PEG_BASE_Y - 0.05 && pos.y < PEG_TIP_Y - 0.18;
        const flatEnough = ny > this.preset.minNormalY;
        const restingHeight = pos.y <= expectedRestY + 0.42;

        if (enclosed && inPegVerticalBand && flatEnough && restingHeight) {
          matchedPeg = i;
          break;
        }
      }

      const angSpd = Math.hypot(ang.x, ang.y, ang.z);
      const settledVelocity =
        spd < this.preset.maxLinearSpeed && angSpd < PLACEMENT_MAX_ANGULAR_SPEED;

      if (matchedPeg >= 0 && settledVelocity) {
        if (entry.candidatePeg === matchedPeg) {
          entry.settleTimer += dt;
        } else {
          entry.candidatePeg = matchedPeg;
          entry.settleTimer = dt;
        }

        if (entry.settleTimer >= this.preset.settleRequiredSec) {
          // Lock ring at its ACTUAL physical resting pose (zero teleporting!)
          entry.placedPeg = matchedPeg;
          entry.placedAtMs = this.elapsedSec * 1000;
          entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          entry.body.setBodyType(this.rapier.RigidBodyType.Fixed, true);

          this.pegStack[matchedPeg]++;
          this.placedCount++;
          if (this.placedCount >= this.targetRings && this.finishTimeMs === 0) {
            this.finishTimeMs = entry.placedAtMs;
          }
          this.callbacks.onRingPlaced?.(entry.index, matchedPeg, this.placedCount, entry.placedAtMs);
        }
      } else {
        entry.settleTimer = Math.max(0, entry.settleTimer - dt * 2.0);
        if (entry.settleTimer === 0) entry.candidatePeg = -1;
      }
    }

    if (peakDeltaSpeed > 1.35) {
      const intensity = Math.min(1, (peakDeltaSpeed - 1.35) / 3.8);
      this.lastCollisionIntensity = intensity;
      this.callbacks.onCollision?.(intensity);
    }
  }

  getSnapshot(): SimulationSnapshot {
    const rings: RingTransform[] = this.rings.map((entry) => {
      const p = entry.body.translation();
      const q = entry.body.rotation();
      return {
        x: p.x,
        y: p.y,
        z: p.z,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        placedPeg: entry.placedPeg,
      };
    });
    return {
      elapsedMs: this.elapsedSec * 1000,
      jetLeft: this.jet[0],
      jetRight: this.jet[1],
      pumpLeft: this.held[0],
      pumpRight: this.held[1],
      placedCount: this.placedCount,
      completed: this.isCompleted(),
      finishTimeMs: this.finishTimeMs,
      rings,
      collisionIntensity: this.lastCollisionIntensity,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.world.free();
  }
}
