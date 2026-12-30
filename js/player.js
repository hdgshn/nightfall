// NIGHTFALL — first person controller (mouse + touch)
import * as THREE from 'three';
import { clamp, damp, lerp } from './utils.js';

export class Player {
  constructor(camera, world, audio) {
    this.camera = camera;
    this.world = world;
    this.audio = audio;
    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.radius = 0.42;
    this.height = 1.78;
    this.eye = 1.66;
    this.crouchEye = 1.12;
    this.crouching = false;
    this.sprinting = false;
    this.onGround = true;
    this.health = 100;
    this.maxHealth = 100;
    this.armor = 0;
    this.dead = false;
    this.bobT = 0;
    this.stepT = 0;
    this.shake = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.adsT = 0;
    this.speedScale = 1;
    this.lastDamage = 0;
  }

  spawn(x, z, yaw = 0) {
    this.pos.set(x, this.world.groundHeightAt(x, z), z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw; this.pitch = 0;
    this.health = this.maxHealth; this.armor = 0; this.dead = false;
    this.crouching = false; this.sprinting = false;
  }

  look(dx, dy, sens = 1) {
    if (this.dead) return;
    this.yaw -= dx * 0.0022 * sens;
    this.pitch -= dy * 0.0022 * sens;
    this.pitch = clamp(this.pitch, -1.35, 1.35);
  }

  addRecoil(p, y) {
    this.recoilPitch += p;
    this.recoilYaw += y;
  }

  takeDamage(amount, fromDir) {
    if (this.dead) return;
    const absorbed = Math.min(this.armor, amount * 0.6);
    this.armor -= absorbed;
    this.health -= (amount - absorbed);
    this.lastDamage = performance.now();
    this.shake = Math.min(1, this.shake + 0.5);
    this.audio.hurt();
    if (this.health <= 0) { this.health = 0; this.dead = true; }
  }

  update(dt, input) {
    if (this.dead) {
      this.camera.position.set(this.pos.x, this.pos.y + 0.35, this.pos.z);
      return;
    }
    // look (touch deltas arrive through input)
    if (input.lookDX || input.lookDY) this.look(input.lookDX, input.lookDY, input.touchSens || 1);

    // desired movement in local space
    let mx = 0, mz = 0;
    if (input.touchActive) { mx = input.moveX; mz = input.moveZ; }
    else {
      if (input.keys['KeyW']) mz -= 1;
      if (input.keys['KeyS']) mz += 1;
      if (input.keys['KeyA']) mx -= 1;
      if (input.keys['KeyD']) mx += 1;
    }
    const mag = Math.hypot(mx, mz);
    if (mag > 1) { mx /= mag; mz /= mag; }

    this.crouching = !!input.crouch;
    this.sprinting = !!input.sprint && !this.crouching && mag > 0.1;

    const baseSpeed = this.crouching ? 2.4 : (this.sprinting ? 7.6 : 4.7);
    const speed = baseSpeed * this.speedScale;

    // rotate input into world space
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // camera basis in three.js: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
    // The old mapping used the opposite handedness, which mirrored the whole move vector:
    // correct at yaw 0 and 180, fully inverted at +-90 (forward went back and right went left).
    const wishX = (mx * cos + mz * sin) * speed;
    const wishZ = (-mx * sin + mz * cos) * speed;

    const accel = this.onGround ? 14 : 3.5;
    this.vel.x = damp(this.vel.x, wishX, accel, dt);
    this.vel.z = damp(this.vel.z, wishZ, accel, dt);

    // gravity / jump
    if (input.jump && this.onGround) {
      this.vel.y = 5.4;
      this.onGround = false;
      input.jump = false;
    }
    this.vel.y -= 19 * dt;

    // integrate
    let nx = this.pos.x + this.vel.x * dt;
    let nz = this.pos.z + this.vel.z * dt;
    const bodyH = this.crouching ? 1.15 : this.height;
    const res = this.world.collider.resolve(nx, nz, this.radius, this.pos.y + 0.2, bodyH);
    nx = res.x; nz = res.z;

    const gh = this.world.groundHeightAt(nx, nz);
    let ny = this.pos.y + this.vel.y * dt;
    if (ny <= gh) { ny = gh; this.vel.y = 0; this.onGround = true; }
    else this.onGround = false;

    this.pos.set(nx, ny, nz);

    // keep inside the map
    const lim = this.world.mapLimit || 400;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);

    // head bob + footsteps
    const planarSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && planarSpeed > 0.6) {
      this.bobT += dt * (this.sprinting ? 11.5 : 8.2);
      this.stepT -= dt * planarSpeed;
      if (this.stepT <= 0) {
        this.stepT = this.sprinting ? 2.1 : 2.9;
        this.audio.footstep(this.sprinting);
      }
    } else {
      this.bobT = damp(this.bobT, Math.round(this.bobT / Math.PI) * Math.PI, 8, dt);
    }

    // recoil recovery
    this.recoilPitch = damp(this.recoilPitch, 0, 9, dt);
    this.recoilYaw = damp(this.recoilYaw, 0, 9, dt);
    this.shake = damp(this.shake, 0, 6, dt);

    // camera
    const bobAmp = this.onGround ? Math.min(planarSpeed / 7, 1) * (this.sprinting ? 0.055 : 0.032) : 0;
    const bobY = Math.sin(this.bobT) * bobAmp;
    const bobX = Math.cos(this.bobT * 0.5) * bobAmp * 0.6;
    const eyeH = this.crouching ? this.crouchEye : this.eye;
    const shakeX = (Math.random() - 0.5) * this.shake * 0.06;
    const shakeY = (Math.random() - 0.5) * this.shake * 0.06;
    this.camera.position.set(this.pos.x + bobX + shakeX, this.pos.y + eyeH + bobY + shakeY, this.pos.z);
    const yaw = this.yaw + this.recoilYaw + (Math.random() - 0.5) * this.shake * 0.02;
    const pitch = this.pitch + this.recoilPitch + (Math.random() - 0.5) * this.shake * 0.02;
    this.camera.rotation.set(0, 0, 0);
    this.camera.rotateY(yaw);
    this.camera.rotateX(pitch);
    // slight roll when strafing
    const roll = clamp((this.vel.x * Math.cos(this.yaw) + this.vel.z * Math.sin(this.yaw)) * 0.004, -0.03, 0.03);
    this.camera.rotateZ(roll);
  }

  get eyePos() {
    return new THREE.Vector3(this.pos.x, this.pos.y + (this.crouching ? this.crouchEye : this.eye), this.pos.z);
  }
}
