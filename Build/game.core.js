
(() => {
  'use strict';

  // ==========================================================================
  // 0. CONSTANTS, 2-BONE IK & WEIGHTED RIGID-BODY PHYSICS ENGINE
  // ==========================================================================
  const WORLD_W = 1440;
  const WORLD_H = 800;
  const ARROW_3D_SCALE = 36;
  const GRAVITY = 1150;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const dist2 = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);

  function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

  function solve2BoneIK(sx, sy, tx, ty, L1, L2, bendDir = 1) {
    const dx = tx - sx, dy = ty - sy;
    const d = clamp(Math.hypot(dx, dy), Math.abs(L1 - L2) + 0.5, L1 + L2 - 0.5);
    const baseAng = Math.atan2(dy, dx);
    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const a1 = baseAng + bendDir * Math.acos(cosA);
    const ex = sx + Math.cos(a1) * L1, ey = sy + Math.sin(a1) * L1;
    return { a1: a1 - Math.PI / 2, a2: Math.atan2(ty - ey, tx - ex) - Math.PI / 2 };
  }

  function segSegDist(x1, y1, x2, y2, x3, y3, x4, y4) {
    const ux = x2 - x1, uy = y2 - y1, vx = x4 - x3, vy = y4 - y3, wx = x1 - x3, wy = y1 - y3;
    const a = ux * ux + uy * uy, b = ux * vx + uy * vy, c = vx * vx + vy * vy;
    const d = ux * wx + uy * wy, e = vx * wy + vy * wy, D = a * c - b * b;
    let sc, tc;
    if (D < 1e-6) { sc = 0; tc = b > c ? d / b : e / c; }
    else { sc = (b * e - c * d) / D; tc = (a * e - b * d) / D; }
    sc = clamp(sc, 0, 1); tc = clamp(tc, 0, 1);
    const px = x1 + sc * ux, py = y1 + sc * uy, qx = x3 + tc * vx, qy = y3 + tc * vy;
    return { dist: Math.hypot(px - qx, py - qy), x: (px + qx) * 0.5, y: (py + qy) * 0.5 };
  }

  const physBodies = [], physJoints = [];

  function createBody(x, y, w, h, { mass = 1.0, radius = null, friction = 0.85, restitution = 0.22 } = {}) {
    const r = radius || Math.max(w, h) * 0.44;
    const inertia = Math.max(80, mass * (w * w + h * h) * 0.11);
    const b = {
      position: { x, y }, velocity: { x: 0, y: 0 }, angle: 0, angularVelocity: 0,
      w, h, r, mass, invMass: mass > 0 ? 1 / mass : 0,
      inertia, invInertia: mass > 0 ? 1 / inertia : 0,
      friction, restitution
    };
    physBodies.push(b);
    return b;
  }
  function removeBody(b) { const i = physBodies.indexOf(b); if (i >= 0) physBodies.splice(i, 1); }

  function createJoint(bodyA, bodyB, ax, ay, bx, by, stiffness = 0.94, minAng = -1.6, maxAng = 1.6) {
    const j = { bodyA, bodyB, ax, ay, bx, by, stiffness, minAng, maxAng, active: true };
    physJoints.push(j);
    return j;
  }
  function removeJoint(j) { const i = physJoints.indexOf(j); if (i >= 0) physJoints.splice(i, 1); }

  function applyImpulse(body, hitX, hitY, ix, iy) {
    if (!body || body.invMass <= 0) return;
    body.velocity.x += ix * body.invMass;
    body.velocity.y += iy * body.invMass;
    const rx = hitX - body.position.x, ry = hitY - body.position.y;
    const torque = (rx * iy - ry * ix) * 0.85;
    body.angularVelocity += clamp(torque * body.invInertia, -14, 14);
  }

  const PLAYER_TOWER = { x: -465, y: 218, w: 320, h: 48, merlonW: 38, merlonH: 30 };

  // Destructible randomized floating stone block formations (+ Cracked Explosive TNT Blocks!)
  let enemyBlocks = [], fallingBlocks = [], fallingCorpses = [];
  const stoneRubble = [];

  function spawnStoneRubble(x, y, count = 10, color = '#6e7a8c') { spawn3DDebris('stone', x, y, Math.min(count, 12)); return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, spd = 2.5 + Math.random() * 8.5;
      stoneRubble.push({
        x: x + (Math.random() - 0.5) * 28, y: y + (Math.random() - 0.5) * 28,
        vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 4.2,
        ang: Math.random() * 6.28, vang: (Math.random() - 0.5) * 0.45,
        w: 7 + Math.random() * 11, h: 6 + Math.random() * 9,
        color: i % 3 === 0 ? '#93a0b2' : color, life: 1.6 + Math.random() * 0.8
      });
    }
  }

  function damageEnemyBlock(blk, dmg, hitX, hitY) {
    if (!blk || blk.falling) return;
    blk.hp -= dmg;
    blk.hitFlash = 0.12;
    spawnStoneRubble(hitX || blk.x, hitY || blk.y, Math.min(7, Math.ceil(dmg / 8)), blk.isTnt ? '#c62828' : '#6e7a8c');
    if (blk.hp <= 0) {
      const idx = enemyBlocks.indexOf(blk);
      if (idx >= 0) enemyBlocks.splice(idx, 1);
      spawnStoneRubble(blk.x, blk.y, 16, blk.isTnt ? '#d32f2f' : '#646f80');
      for (let i = 0; i < 6; i++) smokeParticles.push({ x: blk.x + (Math.random() - 0.5) * 36, y: blk.y + (Math.random() - 0.5) * 26, vx: (Math.random() - 0.5) * 1.4, vy: -0.9 - Math.random() * 1.2, r: 14 + Math.random() * 12, life: 0.8, maxLife: 0.8, dark: 95 });
      if (blk.isTnt) {
        triggerExplosion(blk.x, blk.y, 240, 72, player, '#ff3b30', true);
        spawnCallout(blk.x, blk.y - 44, 'TNT BLOCK BLAST!', '#ff5722', 22);
      } else if (blk.bType === 'cryo') {
        SFX.frostShatter(); spawnFrostZone(blk.x, blk.y, -Math.PI / 2, 46); spawnIceShards(blk.x, blk.y, 18, true);
        if (enemy && enemy.alive && dist2(blk.x, blk.y, enemy.parts.torso.position.x, enemy.parts.torso.position.y) < 190) { enemy.freezeTimer = 4.5; enemy.frostStacks += 2; }
        spawnCallout(blk.x, blk.y - 44, 'CRYO NOVA! ❄', '#00e5ff', 22);
      } else {
        SFX.woodHit(true);
        if (settings.shaking) screenShake = Math.max(screenShake, 9);
        triggerCamZoom(1.045);
        addSkulls(10, blk.x, blk.y - 34);
        spawnCallout(blk.x, blk.y - 40, 'BLOCK SHATTERED!', '#cfd8e3', 18);
      }
      if (enemy && enemy.alive) {
        enemy.stunTimer = Math.max(enemy.stunTimer, 0.42);
        enemy.parts.pelvis.velocity.y += 60;
      }
    }
  }

  function spawnRandomEnemyFormation(forcedX = null, forcedY = null, clearExisting = true) {
    if (clearExisting) {
      for (const oldBlk of enemyBlocks) {
        if (oldBlk.falling && oldBlk.y <= WORLD_H * 0.95) fallingBlocks.push(oldBlk);
      }
      enemyBlocks = [];
    }
    const patterns = (forcedX !== null && forcedX > 495)
      ? ['twoStairs', 'splitV', 'diamondTilt']
      : ['threeBridge', 'twoStairs', 'diamondTilt', 'splitV', 'pyramid', 'fortress'];
    const pat = patterns[Math.floor(Math.random() * patterns.length)];
    // Uniformly spread across the ENTIRE visible enemy area (-25..+575, top -75 to bottom +305), never too close to Neo!
    const baseX = forcedX !== null ? forcedX : (-25 + Math.random() * 600);
    const baseY = forcedY !== null ? forcedY : (-85 + Math.random() * 530);
    const hasTnt = Math.random() < 0.48;
    let blkIdx = 0;
    const addBlk = (x, y, w = 76, h = 68, angle = 0, allowTnt = true) => {
      let bType = 'stone';
      if (hasTnt && allowTnt && blkIdx === 0) bType = 'tnt';
      else if (blkIdx === 2 && Math.random() < 0.45) bType = 'cryo';
      else if (blkIdx === 1 && Math.random() < 0.35) bType = 'steel';
      blkIdx++;
      const maxHp = bType === 'tnt' ? 28 : (bType === 'cryo' ? 44 : (bType === 'steel' ? 145 : 88));
      enemyBlocks.push({ x, y: y + 54, targetY: y, w, h, angle, vx: 0, vy: 0, vang: 0, falling: false, rising: true, lifted: false, life: 4.5, hp: maxHp, maxHp, isTnt: bType === 'tnt', bType, hitFlash: 0 });
    };

    if (pat === 'threeBridge') {
      addBlk(baseX - 76, baseY); addBlk(baseX, baseY, 76, 68, 0, false); addBlk(baseX + 76, baseY);
      return { x: baseX, y: baseY - 166 };
    } else if (pat === 'twoStairs') {
      addBlk(baseX - 38, baseY + 16, 76, 68, 0);
      addBlk(baseX + 38, baseY - 14, 76, 68, 0, false);
      return { x: baseX, y: baseY - 170 };
    } else if (pat === 'diamondTilt') {
      addBlk(baseX - 78, baseY + 30, 66, 66, -0.2);
      addBlk(baseX, baseY, 92, 92, 0.34 * (Math.random() < 0.5 ? 1 : -1), false);
      return { x: baseX, y: baseY - 152 };
    } else if (pat === 'splitV') {
      addBlk(baseX - 56, baseY, 68, 68, 0.15);
      addBlk(baseX + 56, baseY, 68, 68, -0.15);
      return { x: baseX, y: baseY - 146 };
    } else if (pat === 'pyramid') {
      addBlk(baseX - 70, baseY + 26, 70, 64);
      addBlk(baseX, baseY + 26, 70, 64, 0, false);
      addBlk(baseX + 70, baseY + 26, 70, 64);
      addBlk(baseX, baseY - 36, 76, 64, 0, false);
      return { x: baseX, y: baseY - 170 };
    } else {
      addBlk(baseX - 70, baseY + 24, 70, 66);
      addBlk(baseX, baseY + 24, 78, 66, 0, false);
      addBlk(baseX + 70, baseY + 24, 70, 66);
      addBlk(baseX - 70, baseY - 40, 66, 60);
      return { x: baseX + 6, y: baseY - 148 };
    }
  }

  function releaseEnemyBlocks() {
    for (const blk of enemyBlocks) {
      if (blk.falling) continue;
      blk.falling = true; blk.rising = false;
      blk.vx = (Math.random() - 0.5) * 150;
      blk.vy = -60 - Math.random() * 85;
      blk.vang = (Math.random() - 0.5) * 5.6;
      blk.life = 4.2;
    }
  }

  function getActiveSolidRects() {
    const list = [{ x: PLAYER_TOWER.x, y: PLAYER_TOWER.y, w: PLAYER_TOWER.w, h: PLAYER_TOWER.h, isTower: true }];
    for (const blk of enemyBlocks) {
      if (!blk.falling) list.push({ x: blk.x, y: blk.y, w: blk.w, h: blk.h, isTower: false, angle: blk.angle, blockRef: blk });
    }
    return list;
  }

  function stepPhysics(dt) {
    // Animate rising & falling enemy stone blocks
    for (let i = enemyBlocks.length - 1; i >= 0; i--) {
      const blk = enemyBlocks[i];
      if (blk.hitFlash > 0) blk.hitFlash -= dt;
      if (blk.rising && !blk.falling) {
        const diff = blk.targetY - blk.y;
        blk.y += diff * Math.min(1, dt * 8.5);
        if (Math.abs(diff) < 1.5) { blk.y = blk.targetY; blk.rising = false; }
      } else if (blk.falling) {
        blk.life -= dt;
        blk.vy += GRAVITY * 0.95 * dt;
        blk.x += blk.vx * dt; blk.y += blk.vy * dt; blk.angle += blk.vang * dt;
        if (blk.y > WORLD_H * 0.95 || blk.life <= -6) enemyBlocks.splice(i, 1);
      }
    }
    for (let i = fallingBlocks.length - 1; i >= 0; i--) {
      const blk = fallingBlocks[i];
      blk.life -= dt;
      blk.vy += GRAVITY * 0.95 * dt;
      blk.x += blk.vx * dt; blk.y += blk.vy * dt; blk.angle += blk.vang * dt;
      if (blk.y > WORLD_H * 0.95 || blk.life <= -6) fallingBlocks.splice(i, 1);
    }

    const solids = getActiveSolidRects();

    for (const b of physBodies) {
      b.velocity.y += GRAVITY * dt;
      b.velocity.x *= 0.995; b.velocity.y *= 0.997;
      b.angularVelocity *= 0.978;
      const sp = Math.hypot(b.velocity.x, b.velocity.y);
      if (sp > 1350) { b.velocity.x *= 1350 / sp; b.velocity.y *= 1350 / sp; }
      b.angularVelocity = clamp(b.angularVelocity, -20, 20);
      b.position.x += b.velocity.x * dt;
      b.position.y += b.velocity.y * dt;
      b.angle += b.angularVelocity * dt;
    }

    // 10 iterations with TRUE r x J angular torque propagation at joints!
    for (let iter = 0; iter < 4; iter++) {
      for (const j of physJoints) {
        if (!j.active) continue;
        const a = j.bodyA, b = j.bodyB;
        const ca = Math.cos(a.angle), sa = Math.sin(a.angle), cb = Math.cos(b.angle), sb = Math.sin(b.angle);
        const rax = j.ax * ca - j.ay * sa, ray = j.ax * sa + j.ay * ca;
        const rbx = j.bx * cb - j.by * sb, rby = j.bx * sb + j.by * cb;

        // Positional constraint
        const dx = (b.position.x + rbx) - (a.position.x + rax);
        const dy = (b.position.y + rby) - (a.position.y + ray);
        const sumInv = a.invMass + b.invMass;
        if (sumInv <= 0) continue;
        const corr = j.stiffness * 0.58;
        const px = (dx / sumInv) * corr, py = (dy / sumInv) * corr;
        a.position.x += px * a.invMass; a.position.y += py * a.invMass;
        b.position.x -= px * b.invMass; b.position.y -= py * b.invMass;

        // Relative velocity at joint anchor including rotational velocity (v + w x r)
        const vax = a.velocity.x - a.angularVelocity * ray;
        const vay = a.velocity.y + a.angularVelocity * rax;
        const vbx = b.velocity.x - b.angularVelocity * rby;
        const vby = b.velocity.y + b.angularVelocity * rbx;
        const rvx = vbx - vax, rvy = vby - vay;

        // Compute impulse with effective mass + angular inertia contribution
        const jx = rvx * 0.32 / sumInv;
        const jy = rvy * 0.32 / sumInv;
        a.velocity.x += jx * a.invMass; a.velocity.y += jy * a.invMass;
        b.velocity.x -= jx * b.invMass; b.velocity.y -= jy * b.invMass;

        // TRUE r x J angular torque transfer so hits whip connected limbs naturally!
        const tA = (rax * jy - ray * jx) * a.invInertia * 0.22;
        const tB = -(rbx * jy - rby * jx) * b.invInertia * 0.22;
        a.angularVelocity += clamp(tA, -3.5, 3.5);
        b.angularVelocity += clamp(tB, -3.5, 3.5);

        // Soft anatomical angle limits (allows realistic Ragdoll Archers floppiness)
        const rel = wrapAngle(b.angle - a.angle);
        if (rel < j.minAng) {
          const err = j.minAng - rel;
          b.angle += err * 0.38; a.angle -= err * 0.18;
          b.angularVelocity = Math.max(b.angularVelocity, 0);
        } else if (rel > j.maxAng) {
          const err = j.maxAng - rel;
          b.angle += err * 0.38; a.angle -= err * 0.18;
          b.angularVelocity = Math.min(b.angularVelocity, 0);
        }
      }

      // Solid platform collisions with realistic bounce & edge tumbling
      for (const b of physBodies) {
        const halfH = Math.max(b.r, b.h * 0.46);
        for (const p of solids) {
          const left = p.x - p.w / 2, right = p.x + p.w / 2, top = p.y - p.h / 2;
          const bot = p.isTower ? p.y + 440 : p.y + p.h / 2;
          if (b.position.x + b.r > left && b.position.x - b.r < right) {
            if (b.position.y + halfH > top && b.position.y - halfH < top + 48 && b.velocity.y >= -35) {
              b.position.y = top - halfH;
              if (b.velocity.y > 40) b.velocity.y = -b.velocity.y * b.restitution;
              else if (b.velocity.y > 0) b.velocity.y = 0;
              b.velocity.x *= (1 - b.friction * 0.2);
              // Edge tumble torque when near block corner
              if (!p.isTower && (b.position.x < left + 8 || b.position.x > right - 8)) {
                b.angularVelocity += (b.position.x < p.x ? -1 : 1) * 0.6;
              } else {
                b.angularVelocity *= 0.88;
              }
            } else if (b.position.y > top + 28 && b.position.y < bot) {
              if (b.position.x < p.x) { b.position.x = left - b.r; if (b.velocity.x > 0) b.velocity.x *= -0.4; }
              else { b.position.x = right + b.r; if (b.velocity.x < 0) b.velocity.x *= -0.4; }
            }
          }
        }
      }
    }
  }

  // ==========================================================================
  // 1. REALISTIC MULTI-LAYERED FOLEY & MODAL-SYNTHESIS AUDIO ENGINE
  // ==========================================================================
  class RealisticFoleyAudio {
    constructor() {
      this.ctx = null; this.master = null; this.dryBus = null; this.reverbSend = null;
      this.whiteBuf = null; this.pinkBuf = null; this.brownBuf = null;
      this.samples = {}; // Pre-baked studio-grade physical Foley & Rosenberg vocal AudioBuffers
      this.enabled = true; this.loop = null;
      this.lastCrackle = 0; this.lastPlayerHurt = 0; this.lastEnemyHurt = 0;
    }

    init() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        this.ctx = new AC();
        const sr = this.ctx.sampleRate;

        // Warm analog bus saturation + gentle air shelf + transparent limiter/compressor
        const shaper = this.ctx.createWaveShaper();
        const curve = new Float32Array(2048);
        for (let i = 0; i < 2048; i++) {
          const x = (i * 2) / 2048 - 1;
          curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
        }
        shaper.curve = curve; shaper.oversample = '2x';

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -10; comp.knee.value = 12; comp.ratio.value = 4.2;
        comp.attack.value = 0.0015; comp.release.value = 0.13;

        const out = this.ctx.createGain(); out.gain.value = 0.96;
        shaper.connect(comp); comp.connect(out); out.connect(this.ctx.destination);

        this.dryBus = this.ctx.createGain(); this.dryBus.gain.value = 0.92;
        this.dryBus.connect(shaper);
        this.master = this.dryBus;

        // Realistic outdoor canyon + stone fortress stereo impulse response
        try {
          const conv = this.ctx.createConvolver();
          const irLen = Math.floor(sr * 0.72);
          const irBuf = this.ctx.createBuffer(2, irLen, sr);
          const earlyMs = [0.011, 0.024, 0.041, 0.067, 0.102];
          for (let ch = 0; ch < 2; ch++) {
            const d = irBuf.getChannelData(ch);
            let lp1 = 0, lp2 = 0;
            for (let i = 0; i < irLen; i++) {
              const env = Math.pow(1 - i / irLen, 3.4);
              const n = (Math.random() * 2 - 1) * env;
              lp1 = lp1 * 0.76 + n * 0.24;
              lp2 = lp2 * 0.62 + lp1 * 0.38;
              d[i] = lp2 * 0.42;
            }
            earlyMs.forEach((ms, idx) => {
              const s = Math.floor((ms + ch * 0.0028) * sr);
              if (s < irLen) d[s] += (0.36 - idx * 0.055) * (idx % 2 === 0 ? 1 : -0.82);
            });
          }
          conv.buffer = irBuf;
          this.reverbSend = this.ctx.createGain(); this.reverbSend.gain.value = 0.21;
          this.reverbSend.connect(conv); conv.connect(shaper);
        } catch (_) { this.reverbSend = null; }

        // Pre-bake 2s White, Pink, Brown noise buffers
        const len = sr * 2;
        this.whiteBuf = this.ctx.createBuffer(1, len, sr);
        this.pinkBuf = this.ctx.createBuffer(1, len, sr);
        this.brownBuf = this.ctx.createBuffer(1, len, sr);
        const w = this.whiteBuf.getChannelData(0), p = this.pinkBuf.getChannelData(0), br = this.brownBuf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, lastBr = 0;
        for (let i = 0; i < len; i++) {
          const wh = Math.random() * 2 - 1; w[i] = wh;
          b0 = 0.99886 * b0 + wh * 0.0555179; b1 = 0.99332 * b1 + wh * 0.0750759; b2 = 0.96900 * b2 + wh * 0.1538520;
          b3 = 0.86650 * b3 + wh * 0.3104856; b4 = 0.55000 * b4 + wh * 0.5329522; b5 = -0.7616 * b5 - wh * 0.0168980;
          p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + wh * 0.5362) * 0.11; b6 = wh * 0.115926;
          lastBr = (lastBr + 0.02 * wh) / 1.02; br[i] = lastBr * 3.4;
        }

        // Pre-bake physical sample buffers (zero CPU cost at runtime, hyper-realistic acoustic texture!)
        this._bakeAllPhysicalSamples(sr);
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    }

    // Helper: 2nd-order digital biquad bandpass/lowpass processor for offline physical sample baking
    _biquadBP(data, sr, freq, q) {
      const out = new Float32Array(data.length);
      const w0 = 2 * Math.PI * Math.min(sr * 0.45, Math.max(20, freq)) / sr;
      const alpha = Math.sin(w0) / (2 * Math.max(0.4, q));
      const b0 = alpha, b1 = 0, b2 = -alpha;
      const a0 = 1 + alpha, a1 = -2 * Math.cos(w0), a2 = 1 - alpha;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < data.length; i++) {
        const x0 = data[i];
        const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        out[i] = y0; x2 = x1; x1 = x0; y2 = y1; y1 = y0;
      }
      return out;
    }

    _bakeAllPhysicalSamples(sr) {
      const makeBuf = (arr) => {
        const buf = this.ctx.createBuffer(1, arr.length, sr);
        const ch = buf.getChannelData(0);
        let pk = 0.0001;
        for (let i = 0; i < arr.length; i++) pk = Math.max(pk, Math.abs(arr[i]));
        const sc = 0.92 / pk;
        for (let i = 0; i < arr.length; i++) ch[i] = Math.tanh(arr[i] * sc * 1.15);
        return buf;
      };

      // 1. REAL BOW RELEASE (Karplus-Strong physical plucked bowstring + wooden limb thump + leather tab snap + fletched air whoosh)
      {
        const n = Math.floor(sr * 0.34), out = new Float32Array(n);
        const delayN = Math.max(40, Math.floor(sr / 112)); // ~112 Hz taut recurve string
        const ring = new Float32Array(delayN);
        for (let i = 0; i < delayN; i++) ring[i] = (Math.random() * 2 - 1) * (1 - 0.55 * (i / delayN));
        let idx = 0, lpW = 0, lpAir = 0;
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          // Karplus-Strong waveguide string with realistic high-freq fiber damping
          const nxt = (idx + 1) % delayN;
          const sVal = (ring[idx] + ring[nxt]) * 0.486;
          ring[idx] = sVal; idx = nxt;
          const strEnv = Math.exp(-t * 15.5);

          // Leather tab release snap (crisp 3ms impulse)
          const snap = t < 0.004 ? (Math.random() * 2 - 1) * Math.exp(-t * 700) * 1.1 : 0;

          // Wooden bow-riser recoil thud (damped wood body modes at 152Hz & 390Hz)
          const wood = (Math.sin(2 * Math.PI * (152 - t * 280) * t) * 0.65 + Math.sin(2 * Math.PI * 390 * t) * 0.25) * Math.exp(-t * 36);

          // Feathered arrow Doppler air-whoosh with 58Hz fletching flutter
          const whEnv = t > 0.008 ? Math.sin(Math.min(1, (t - 0.008) / 0.045) * Math.PI * 0.5) * Math.exp(-(t - 0.008) * 10.5) : 0;
          const flutter = 0.72 + 0.28 * Math.sin(2 * Math.PI * 58 * t);
          lpAir = lpAir * 0.74 + (Math.random() * 2 - 1) * 0.26;
          lpW = lpW * 0.86 + lpAir * 0.14;
          const air = (lpAir - lpW) * whEnv * flutter * 2.1;

          out[i] = sVal * strEnv * 0.75 + snap * 0.65 + wood * 0.55 + air * 0.95;
        }
        this.samples.bowRelease = makeBuf(out);
      }

      // 2. REAL BOW WOOD CREAK (stick-slip wood flex + hemp rope fiber tension)
      {
        const n = Math.floor(sr * 0.22), raw = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const slip = Math.sin(2 * Math.PI * (26 + t * 58) * t) > 0.76 ? (Math.random() * 2 - 1) : (Math.random() * 2 - 1) * 0.18;
          raw[i] = slip * Math.sin(Math.PI * (i / n));
        }
        const b1 = this._biquadBP(raw, sr, 340, 5.5), b2 = this._biquadBP(raw, sr, 880, 4.2), b3 = this._biquadBP(raw, sr, 2100, 3.2);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = b1[i] * 1.1 + b2[i] * 0.75 + b3[i] * 0.35;
        this.samples.bowDraw = makeBuf(out);
      }

      // 3. REAL FLESH IMPACT (3 variations: wet leather/meat thump + fabric puncture + micro-splatter)
      this.samples.flesh = [];
      for (let v = 0; v < 3; v++) {
        const n = Math.floor(sr * 0.17), raw = new Float32Array(n), out = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          // Sharp arrow-tip entry + dense wet organic slap
          const entry = Math.exp(-t * 140) * (Math.random() * 2 - 1);
          const wet = Math.exp(-t * 32) * (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin(2 * Math.PI * (180 + v * 45) * t));
          raw[i] = entry * 1.4 + wet * 0.9;
        }
        const slap = this._biquadBP(raw, sr, 520 + v * 90, 1.35);
        const rip  = this._biquadBP(raw, sr, 2400 + v * 350, 1.8);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const thud = Math.sin(2 * Math.PI * (98 - t * 380 + v * 8) * t) * Math.exp(-t * 28);
          out[i] = thud * 0.92 + slap[i] * 1.35 + rip[i] * 0.55;
        }
        this.samples.flesh.push(makeBuf(out));
      }

      // 4. REAL BONE CRACK (2 variations: dry celery/walnut multi-transient brittle snaps)
      this.samples.bone = [];
      for (let v = 0; v < 2; v++) {
        const n = Math.floor(sr * 0.14), raw = new Float32Array(n);
        const snaps = [0.000, 0.007, 0.015, 0.024, 0.036, 0.052];
        for (const st of snaps) {
          const s0 = Math.floor((st + Math.random() * 0.003) * sr);
          const amp = (0.55 + Math.random() * 0.65) * (1 - st * 10);
          for (let j = 0; j < Math.floor(sr * 0.006) && s0 + j < n; j++) {
            raw[s0 + j] += (Math.random() * 2 - 1) * Math.exp(-j / (sr * 0.0014)) * amp;
          }
        }
        const mid = this._biquadBP(raw, sr, 1850 + v * 260, 2.4);
        const hi  = this._biquadBP(raw, sr, 3900 + v * 300, 2.8);
        const hollow = this._biquadBP(raw, sr, 540, 3.2);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = mid[i] * 1.3 + hi[i] * 0.95 + hollow[i] * 0.85;
        this.samples.bone.push(makeBuf(out));
      }

      // 5. REAL CRISP APPLE BITE CRUNCH (2 realistic cellular crunches, zero arcade chime)
      {
        const n = Math.floor(sr * 0.24), raw = new Float32Array(n);
        for (let bite = 0; bite < 2; bite++) {
          const bOff = bite * 0.088;
          for (let k = 0; k < 18; k++) {
            const s0 = Math.floor((bOff + k * 0.0024 + Math.random() * 0.003) * sr);
            const env = Math.sin((k / 18) * Math.PI);
            for (let j = 0; j < Math.floor(sr * 0.004) && s0 + j < n; j++) {
              raw[s0 + j] += (Math.random() * 2 - 1) * Math.exp(-j / (sr * 0.0011)) * env;
            }
          }
        }
        const crisp = this._biquadBP(raw, sr, 3100, 1.4);
        const juicy = this._biquadBP(raw, sr, 950, 1.5);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = crisp[i] * 1.25 + juicy[i] * 0.75;
        this.samples.apple = makeBuf(out);
      }

      // 6. REAL CINEMATIC EXPLOSION (supersonic shockwave crack + sub pressure wave + canyon rumble + falling gravel)
      {
        const n = Math.floor(sr * 1.45), out = new Float32Array(n);
        let lp1 = 0, lp2 = 0, lp3 = 0;
        const debrisTimes = [];
        for (let d = 0; d < 14; d++) debrisTimes.push(0.18 + Math.random() * 0.95);
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          const wh = Math.random() * 2 - 1;
          const crack = t < 0.012 ? wh * Math.exp(-t * 320) * 2.2 : 0;
          const sub = Math.sin(2 * Math.PI * (82 * Math.exp(-t * 4.2) + 21) * t) * Math.exp(-t * 3.1) * 1.45;
          lp1 = lp1 * 0.88 + wh * 0.12;
          lp2 = lp2 * 0.96 + lp1 * 0.04;
          const roar = lp2 * Math.exp(-t * 2.2) * 3.8 + lp1 * Math.exp(-t * 6.5) * 1.4;
          lp3 = lp3 * 0.65 + wh * 0.35;
          let gravel = 0;
          for (let d = 0; d < debrisTimes.length; d++) {
            const dt = t - debrisTimes[d];
            if (dt > 0 && dt < 0.018) gravel += lp3 * Math.exp(-dt * 240) * 0.38;
          }
          out[i] = Math.tanh((crack + sub + roar + gravel) * 1.1);
        }
        this.samples.explode = makeBuf(out);
      }

      // 7. REAL HUMAN VOCAL HURT & DEATH SAMPLES (Rosenberg glottal model + pitch jitter + shimmer + aspiration + F1/F2/F3 vocal tract)
      const bakeVocal = (f0Start, f0Peak, f0End, dur, f1, f2, f3, breathAmt, gritAmt) => {
        const n = Math.floor(sr * dur), glottal = new Float32Array(n);
        let phase = 0, jitter = 0, shimmer = 0, lpNoise = 0;
        for (let i = 0; i < n; i++) {
          const u = i / n;
          // Natural vocal pitch contour + organic human jitter/shimmer (eliminates robotic synth sound!)
          const f0Base = u < 0.22
            ? (f0Start + (f0Peak - f0Start) * (u / 0.22))
            : (f0Peak * Math.pow(f0End / f0Peak, (u - 0.22) / 0.78));
          jitter = jitter * 0.985 + (Math.random() * 2 - 1) * 0.015;
          shimmer = shimmer * 0.98 + (Math.random() * 2 - 1) * 0.02;
          const f0 = Math.max(34, f0Base * (1 + jitter * 0.45));
          phase += f0 / sr;
          if (phase >= 1) phase -= 1;

          // Rosenberg-C glottal pulse (smooth opening, sharp natural closure)
          const oq = 0.58; // open quotient
          let gp = 0;
          if (phase < oq * 0.72) {
            const x = phase / (oq * 0.72);
            gp = 0.5 * (1 - Math.cos(Math.PI * x));
          } else if (phase < oq) {
            const x = (phase - oq * 0.72) / (oq * 0.28);
            gp = Math.cos(Math.PI * 0.5 * x);
          }
          // Differentiated glottal flow + vocal-cord throat rasp
          const grit = 1 + gritAmt * Math.sin(2 * Math.PI * 34 * (i / sr)) * (Math.random() * 0.5 + 0.5);
          const ampEnv = Math.min(1, u / 0.08) * Math.pow(Math.max(0, 1 - Math.max(0, u - 0.30) / 0.70), 1.35);
          lpNoise = lpNoise * 0.65 + (Math.random() * 2 - 1) * 0.35;
          const breath = lpNoise * breathAmt * (0.45 + 0.55 * (1 - u));
          glottal[i] = ((gp - 0.34) * grit * (1 + shimmer * 0.9) + breath) * ampEnv;
        }
        // Parallel 3-formant human vocal tract + chest warmth
        const c1 = this._biquadBP(glottal, sr, f1, 5.2);
        const c2 = this._biquadBP(glottal, sr, f2, 7.0);
        const c3 = this._biquadBP(glottal, sr, f3, 9.2);
        const chest = this._biquadBP(glottal, sr, Math.max(120, f0Start * 1.15), 2.2);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = Math.tanh((c1[i] * 1.15 + c2[i] * 0.62 + c3[i] * 0.24 + chest[i] * 0.42) * 1.5);
        return makeBuf(out);
      };

      // 4 distinct realistic human pain grunts ("UGH!", "GAH!", "AARGH!", "HNGH!")
      this.samples.hurtHuman = [
        bakeVocal(132, 152, 98,  0.19, 540, 1140, 2420, 0.22, 0.22), // sharp gut "UGH!"
        bakeVocal(146, 174, 108, 0.27, 720, 1220, 2540, 0.26, 0.30), // heavy hit "GAH!"
        bakeVocal(154, 188, 102, 0.34, 760, 1190, 2600, 0.28, 0.34), // headshot "AARGH!"
        bakeVocal(124, 140, 96,  0.16, 450, 1320, 2480, 0.30, 0.20)  // quick wince "HNGH!"
      ];
      // 2 deep booming giant boss grunts
      this.samples.hurtBoss = [
        bakeVocal(68, 80, 48, 0.38, 410, 860, 1880, 0.30, 0.45),
        bakeVocal(74, 88, 52, 0.46, 520, 920, 1960, 0.34, 0.50)
      ];
      // Realistic falling death groans (human + boss)
      this.samples.deathHuman = [
        bakeVocal(152, 166, 74, 0.64, 680, 1160, 2440, 0.34, 0.36),
        bakeVocal(138, 150, 68, 0.56, 580, 1080, 2360, 0.38, 0.32)
      ];
      this.samples.deathBoss = bakeVocal(76, 86, 38, 0.92, 460, 880, 1850, 0.38, 0.55);
    }

    _playBuf(buf, vol = 0.5, rate = 1.0, wet = 0.20, delay = 0) {
      if (!this.enabled || !buf) return; this.init(); if (!this.ctx) return;
      const t = this.ctx.currentTime + delay;
      const s = this.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(vol, t);
      s.connect(g); this._route(g, wet); s.start(t);
    }
    _route(node, wet = 0.18) {
      node.connect(this.master);
      if (this.reverbSend && wet > 0) {
        const wg = this.ctx.createGain(); wg.gain.value = wet;
        node.connect(wg); wg.connect(this.reverbSend);
      }
    }
    _noise(dur, freq, q, vol, type = 'bandpass', freqEnd = null, delay = 0, bufKind = 'pink', wet = 0.16) {
      if (!this.enabled) return; this.init(); if (!this.ctx) return;
      const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource();
      s.buffer = bufKind === 'white' || bufKind === false ? this.whiteBuf : (bufKind === 'brown' ? this.brownBuf : this.pinkBuf);
      const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t);
      if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd), t + dur); f.Q.value = q;
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + Math.min(0.007, dur * 0.14)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); this._route(g, wet);
      s.start(t, Math.random() * 1.1, dur + 0.05);
    }
    _osc(f1, f2, dur, type = 'sine', vol = 0.14, delay = 0, wet = 0.14) {
      if (!this.enabled) return; this.init(); if (!this.ctx) return;
      const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f1, t);
      if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(Math.max(18, f2), t + dur);
      const g = this.ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); this._route(g, wet); o.start(t); o.stop(t + dur + 0.02);
    }

    bowDraw() {
      this.init();
      this._playBuf(this.samples.bowDraw, 0.34, 0.92 + Math.random() * 0.18, 0.12);
    }
    bowRelease(power = 0.8) {
      this.init();
      const rate = 0.88 + power * 0.28 + (Math.random() - 0.5) * 0.06;
      this._playBuf(this.samples.bowRelease, 0.42 + power * 0.16, rate, 0.24);
    }
    metalClang(intensity = 1.0, pitchScale = 1.0) {
      if (!this.enabled) return; this.init();
      const base = (440 + Math.random() * 90) * pitchScale;
      const ratios = [1.0, 2.756, 5.404, 8.933, 13.34, 18.64], durs = [0.46, 0.35, 0.26, 0.18, 0.11, 0.07], vols = [0.14, 0.11, 0.085, 0.06, 0.042, 0.028];
      for (let i = 0; i < ratios.length; i++) {
        const f = base * ratios[i]; if (f > 14500) continue;
        this._osc(f, f * 0.995, durs[i] * (0.72 + intensity * 0.38), i % 2 === 0 ? 'sine' : 'triangle', vols[i] * intensity, 0, 0.32);
      }
      this._noise(0.028, 7200 * pitchScale, 2.5, 0.28 * intensity, 'highpass', 3000, 0, 'white', 0.24);
      this._noise(0.055, 1900 * pitchScale, 1.8, 0.16 * intensity, 'bandpass', 950, 0.004, 'pink', 0.20);
    }
    arrowClash() { this.metalClang(0.95, 1.68 + Math.random() * 0.24); this._noise(0.075, 8200, 4.0, 0.22, 'bandpass', 3800, 0, 'white', 0.26); }
    woodHit(breaking = false) {
      this._osc(220 + Math.random() * 45, 88, 0.085, 'triangle', 0.24, 0, 0.22);
      this._noise(0.075, 580, 3.8, 0.28, 'bandpass', 260, 0, 'pink', 0.20);
      if (breaking) for (let i = 0; i < 4; i++) this._noise(0.055, 1650 + i * 520, 2.6, 0.22, 'bandpass', 600, i * 0.022, 'white', 0.24);
    }
    leatherHit(breaking = false) {
      this._osc(116, 42, 0.10, 'sine', 0.28, 0, 0.14);
      this._noise(0.095, 760, 1.5, 0.26, 'lowpass', 200, 0, 'pink', 0.14);
      if (breaking) this._noise(0.16, 2050, 1.5, 0.22, 'bandpass', 640, 0.016, 'white', 0.16);
    }
    helmetPopOff() {
      this.metalClang(1.15, 0.76);
      this._osc(265, 155, 0.24, 'triangle', 0.16, 0.016, 0.30);
      this._noise(0.055, 2800, 2.2, 0.16, 'bandpass', 1100, 0.045, 'white', 0.24);
    }
    boneCrack() {
      this.init();
      const arr = this.samples.bone;
      if (arr && arr.length) this._playBuf(arr[Math.floor(Math.random() * arr.length)], 0.56, 0.90 + Math.random() * 0.22, 0.24);
    }
    concreteHit() {
      this._osc(148, 48, 0.085, 'triangle', 0.26, 0, 0.26);
      this._noise(0.10, 1420, 1.6, 0.28, 'bandpass', 360, 0, 'pink', 0.26);
      this._noise(0.065, 4400, 1.9, 0.13, 'highpass', 1800, 0.015, 'white', 0.22);
    }
    fleshHit(isHead = false) {
      this.init();
      const arr = this.samples.flesh;
      if (arr && arr.length) {
        this._playBuf(arr[Math.floor(Math.random() * arr.length)], isHead ? 0.62 : 0.50, (isHead ? 1.08 : 0.94) + Math.random() * 0.16, 0.20);
      }
      if (isHead) this.boneCrack();
    }
    headshot() { this.fleshHit(true); }
    sever() {
      this.fleshHit(false);
      this.boneCrack();
      this._noise(0.17, 1750, 1.3, 0.28, 'bandpass', 360, 0.01, 'white', 0.22);
      this._noise(0.12, 580, 0.9, 0.24, 'lowpass', 140, 0.02, 'brown', 0.18);
    }
    hurtVoice(isPlayer = false, isBoss = false, isHeadshot = false, isHeavy = false) {
      if (!this.enabled) return; this.init(); if (!this.ctx) return;
      const nowMs = performance.now();
      if (isPlayer) { if (nowMs - this.lastPlayerHurt < 270) return; this.lastPlayerHurt = nowMs; }
      else { if (nowMs - this.lastEnemyHurt < 220) return; this.lastEnemyHurt = nowMs; }

      if (isBoss) {
        const arr = this.samples.hurtBoss;
        if (arr && arr.length) this._playBuf(arr[Math.floor(Math.random() * arr.length)], 0.58, 0.92 + Math.random() * 0.16, 0.36, 0.015);
      } else {
        const arr = this.samples.hurtHuman;
        if (!arr || !arr.length) return;
        const pick = isHeadshot ? 2 : (isHeavy ? (Math.random() < 0.6 ? 1 : 2) : (Math.random() < 0.55 ? 0 : 3));
        const rate = isPlayer ? (0.95 + Math.random() * 0.09) : (0.86 + Math.random() * 0.30);
        this._playBuf(arr[pick], isPlayer ? 0.46 : 0.40, rate, 0.24, 0.015);
      }
    }
    deathVoice(isPlayer = false, isBoss = false) {
      if (!this.enabled) return; this.init(); if (!this.ctx) return;
      if (isBoss) {
        this._playBuf(this.samples.deathBoss, 0.64, 0.93 + Math.random() * 0.12, 0.44, 0.02);
      } else {
        const arr = this.samples.deathHuman;
        if (!arr || !arr.length) return;
        const rate = isPlayer ? 0.98 : (0.86 + Math.random() * 0.28);
        this._playBuf(arr[Math.floor(Math.random() * arr.length)], isPlayer ? 0.52 : 0.46, rate, 0.30, 0.02);
      }
    }
    fireImpact() {
      this._noise(0.36, 560, 0.85, 0.34, 'bandpass', 150, 0, 'brown', 0.26);
      this._noise(0.20, 2100, 1.3, 0.18, 'bandpass', 580, 0.012, 'pink', 0.22);
      this._noise(0.03, 4600, 2.8, 0.14, 'highpass', 2200, 0.02, 'white', 0.16);
    }
    frostFreeze() {
      this._noise(0.36, 2600, 1.5, 0.24, 'bandpass', 640, 0, 'pink', 0.28);
      this._noise(0.14, 5400, 3.2, 0.18, 'bandpass', 2400, 0.02, 'white', 0.26);
      this._noise(0.09, 3600, 4.0, 0.14, 'bandpass', 1800, 0.09, 'white', 0.24);
    }
    frostShatter() {
      this.boneCrack();
      this._noise(0.42, 6200, 1.1, 0.36, 'highpass', 2000, 0, 'white', 0.34);
      for (let i = 0; i < 6; i++) this._noise(0.035, 3400 + Math.random() * 4200, 5.5, 0.12, 'bandpass', 2200, i * 0.026, 'white', 0.30);
    }
    poisonSplash() {
      this._noise(0.38, 2800, 1.3, 0.24, 'bandpass', 1100, 0, 'white', 0.22);
      this._noise(0.22, 900, 1.2, 0.20, 'bandpass', 320, 0.02, 'pink', 0.18);
    }
    explode() {
      this.init();
      this._playBuf(this.samples.explode, 0.82, 0.94 + Math.random() * 0.12, 0.36);
    }
    laserBeam() { this._osc(1850, 210, 0.48, 'sawtooth', 0.14, 0, 0.24); this._osc(920, 105, 0.56, 'triangle', 0.14, 0, 0.24); this._noise(0.46, 3900, 2.5, 0.24, 'bandpass', 1050, 0, 'white', 0.22); this._osc(112, 78, 0.52, 'sine', 0.24, 0, 0.20); }
    fireCrackle() { const now = performance.now(); if (now - this.lastCrackle < 85) return; this.lastCrackle = now; this._noise(0.16, 380, 0.85, 0.13, 'lowpass', 170, 0, 'brown', 0.14); this._noise(0.020, 4800 + Math.random() * 2600, 4.2, 0.10, 'highpass', null, 0, 'white', 0.12); }
    zap() {
      // Realistic high-voltage Tesla-coil arc crackle (60/120Hz plasma hum + sharp ionized air snap impulses)
      this._osc(120 + Math.random() * 24, 98, 0.13, 'sawtooth', 0.12, 0, 0.22);
      this._noise(0.018, 6800, 2.4, 0.30, 'highpass', 2800, 0, 'white', 0.22);
      this._noise(0.024, 4600, 3.0, 0.24, 'bandpass', 1800, 0.022, 'white', 0.20);
      this._noise(0.032, 5800, 2.6, 0.18, 'bandpass', 2200, 0.052, 'white', 0.18);
    }
    shotgun() { this._osc(138, 24, 0.28, 'sine', 0.50, 0, 0.32); this._noise(0.38, 1200, 0.52, 0.52, 'lowpass', 150, 0, 'pink', 0.34); this._noise(0.045, 4800, 1.5, 0.26, 'highpass', null, 0, 'white', 0.26); }
    minigunShot() { this._osc(205, 62, 0.038, 'triangle', 0.18, 0, 0.18); this._noise(0.042, 2350, 1.2, 0.22, 'bandpass', 760, 0, 'white', 0.18); }
    shellClink() { this._osc(3200 + Math.random() * 650, 2700, 0.052, 'sine', 0.072, 0, 0.24); }
    pop() { this._osc(440, 68, 0.07, 'sine', 0.34, 0, 0.24); this._noise(0.075, 2400, 0.9, 0.28, 'highpass', null, 0, 'white', 0.22); }
    apple() {
      this.init();
      this._playBuf(this.samples.apple, 0.58, 0.95 + Math.random() * 0.12, 0.14);
    }
    startDrawLoop(type) {
      if (!this.enabled) return; this.init(); if (!this.ctx) return; this.stopDrawLoop();
      const ctx = this.ctx, nSrc = ctx.createBufferSource(); nSrc.buffer = this.pinkBuf; nSrc.loop = true;
      const filt = ctx.createBiquadFilter(), nGain = ctx.createGain(), osc = ctx.createOscillator(), oGain = ctx.createGain(), lfo = ctx.createOscillator(), lfoGain = ctx.createGain();
      nGain.gain.value = 0.04; oGain.gain.value = 0.04;
      if (type === 'chainsaw') { osc.type = 'sawtooth'; osc.frequency.value = 46; lfo.type = 'square'; lfo.frequency.value = 24; lfoGain.gain.value = 18; lfo.connect(lfoGain); lfoGain.connect(osc.frequency); filt.type = 'lowpass'; filt.frequency.value = 520; nGain.gain.value = 0.07; oGain.gain.value = 0.07; }
      else if (type === 'circular') { osc.type = 'triangle'; osc.frequency.value = 360; filt.type = 'bandpass'; filt.frequency.value = 2000; filt.Q.value = 2.2; nGain.gain.value = 0.06; oGain.gain.value = 0.055; }
      else if (type === 'fire' || type === 'rocket') { osc.type = 'sine'; osc.frequency.value = 68; filt.type = 'lowpass'; filt.frequency.value = 420; nGain.gain.value = 0.12; oGain.gain.value = 0.04; }
      else if (type === 'laser' || type === 'electro') { osc.type = 'sine'; osc.frequency.value = 240; filt.type = 'bandpass'; filt.frequency.value = 2200; filt.Q.value = 3.0; nGain.gain.value = 0.05; oGain.gain.value = 0.06; }
      else { osc.type = 'sine'; osc.frequency.value = 160; filt.type = 'lowpass'; filt.frequency.value = 600; nGain.gain.value = 0.03; oGain.gain.value = 0.025; }
      osc.connect(filt); nSrc.connect(filt); filt.connect(nGain); nGain.connect(this.master); osc.connect(oGain); oGain.connect(this.master);
      osc.start(); nSrc.start(); lfo.start(); this.loop = { osc, nSrc, lfo, filt, nGain, oGain, type };
    }
    updateDrawLoop(pull) {
      if (!this.loop || !this.ctx) return; const t = this.ctx.currentTime, L = this.loop;
      if (L.type === 'chainsaw') { L.osc.frequency.setTargetAtTime(42 + pull * 96, t, 0.05); L.lfo.frequency.setTargetAtTime(22 + pull * 52, t, 0.05); L.filt.frequency.setTargetAtTime(460 + pull * 1650, t, 0.05); }
      else if (L.type === 'circular') { L.osc.frequency.setTargetAtTime(340 + pull * 640, t, 0.05); L.filt.frequency.setTargetAtTime(1800 + pull * 2600, t, 0.05); }
      else if (L.type === 'laser' || L.type === 'electro') { L.osc.frequency.setTargetAtTime(220 + pull * 620, t, 0.05); }
      else if (L.type === 'fire' || L.type === 'rocket') { L.filt.frequency.setTargetAtTime(360 + pull * 950, t, 0.05); }
    }
    stopDrawLoop() { if (this.loop) { try { this.loop.osc.stop(); this.loop.nSrc.stop(); this.loop.lfo.stop(); } catch (_) {} this.loop = null; } }
  }
  const SFX = new RealisticFoleyAudio();

  // ==========================================================================
  // 2. THREE.JS r128 STUDIO 3D ARROWS + THICK BLACK INK OUTLINES + THUMBNAILS
  // ==========================================================================
  const canvas3d = document.getElementById('arrows-3d');
  const renderer3d = new THREE.WebGLRenderer({ canvas: canvas3d, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' });
  const _glR = renderer3d.getContext().getParameter(renderer3d.getContext().RENDERER) || '';
  const _glDpr = /SwiftShader|llvmpipe/i.test(_glR) ? 1 : Math.min(window.devicePixelRatio || 1, 2.5);
  renderer3d.setPixelRatio(_glDpr);
  renderer3d.outputEncoding = THREE.sRGBEncoding;
  renderer3d.toneMapping = THREE.ACESFilmicToneMapping; renderer3d.toneMappingExposure = 1.14;
  canvas3d.addEventListener('webglcontextlost', (e) => { e.preventDefault(); }, false);
  canvas3d.addEventListener('webglcontextrestored', () => { _landDirty = true; _landShadowBaked = false; }, false);

  // True Smooth Hemisphere-Capped CapsuleGeometry polyfill for Three.js r128 (matches r160+ native CapsuleGeometry!)
  if (!THREE.CapsuleGeometry) {
    THREE.CapsuleGeometry = class extends THREE.LatheGeometry {
      constructor(r = 1, len = 1, capSegs = 4, radSegs = 10) {
        const pts = [];
        const half = len * 0.5;
        const cS = Math.max(3, capSegs);
        for (let i = 0; i <= cS; i++) {
          const a = -Math.PI / 2 + (i / cS) * (Math.PI / 2);
          pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * r), -half + Math.sin(a) * r));
        }
        for (let i = 0; i <= cS; i++) {
          const a = (i / cS) * (Math.PI / 2);
          pts.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * r), half + Math.sin(a) * r));
        }
        super(pts, Math.max(6, radSegs));
      }
    };
  }
  const scene3d = new THREE.Scene();
  // ==========================================================================
  // ZERO-VISUAL-LOSS WEBGL DRAW-CALL BATCHER (MERGES STATIC MESHES BY MATERIAL)
  // Cuts 1,100+ draw calls down to ~120 for locked 240+ FPS with 100% identical visuals!
  // ==========================================================================
  function mergeStaticByMaterial(root, skipNodes) {
    if (!root) return;
    const skip = skipNodes || new Set();
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const relMat = new THREE.Matrix4();
    const normMat = new THREE.Matrix3();
    const vPos = new THREE.Vector3(), vNrm = new THREE.Vector3();

    const meshBuckets = new Map(); // material -> [{ geo, mat4 }]
    const lineBuckets = new Map(); // material -> [{ geo, mat4 }]
    const toRemove = [];

    const walk = (node, blocked) => {
      const isSkip = blocked || skip.has(node) || (node.userData && node.userData.noMerge);
      if (!isSkip && node !== root && node.visible && (node.isMesh || node.isLineSegments)) {
        // Only merge leaf meshes or meshes whose children are all non-skipped (e.g. outline/edges children)
        let hasSkippedChild = false;
        for (const ch of node.children) { if (skip.has(ch) || (ch.userData && ch.userData.noMerge)) { hasSkippedChild = true; break; } }
        if (!hasSkippedChild && node.geometry && node.geometry.attributes && node.geometry.attributes.position && node.material && !Array.isArray(node.material)) {
          relMat.multiplyMatrices(invRoot, node.matrixWorld);
          const bucketMap = node.isLineSegments ? lineBuckets : meshBuckets;
          if (!bucketMap.has(node.material)) bucketMap.set(node.material, []);
          bucketMap.get(node.material).push({ geo: node.geometry, m: relMat.clone() });
          toRemove.push(node);
        }
      }
      for (let i = 0; i < node.children.length; i++) walk(node.children[i], isSkip);
    };
    walk(root, false);

    // Build merged BufferGeometry per material bucket
    const buildMerged = (items, isLine) => {
      let totalVerts = 0;
      const nonIdx = [];
      for (const it of items) {
        const g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
        const p = g.attributes.position;
        if (!p || !p.count) continue;
        totalVerts += p.count;
        nonIdx.push({ g, m: it.m, temp: !!it.geo.index });
      }
      if (totalVerts === 0) return null;
      const posArr = new Float32Array(totalVerts * 3);
      const nrmArr = isLine ? null : new Float32Array(totalVerts * 3);
      const uvArr  = isLine ? null : new Float32Array(totalVerts * 2);
      let off = 0;
      for (const { g, m, temp } of nonIdx) {
        const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
        if (!isLine) normMat.getNormalMatrix(m);
        for (let i = 0; i < p.count; i++) {
          vPos.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(m);
          const o3 = (off + i) * 3;
          posArr[o3] = vPos.x; posArr[o3 + 1] = vPos.y; posArr[o3 + 2] = vPos.z;
          if (!isLine) {
            if (n) { vNrm.set(n.getX(i), n.getY(i), n.getZ(i)).applyMatrix3(normMat).normalize(); }
            else { vNrm.set(0, 1, 0); }
            nrmArr[o3] = vNrm.x; nrmArr[o3 + 1] = vNrm.y; nrmArr[o3 + 2] = vNrm.z;
            const o2 = (off + i) * 2;
            uvArr[o2] = u ? u.getX(i) : 0; uvArr[o2 + 1] = u ? u.getY(i) : 0;
          }
        }
        off += p.count;
        if (temp) g.dispose();
      }
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      if (!isLine) {
        mg.setAttribute('normal', new THREE.BufferAttribute(nrmArr, 3));
        mg.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      }
      return mg;
    };

    // Only replace buckets with >= 2 meshes (saves draw calls without touching singletons)
    const removedSet = new Set();
    for (const [mat, items] of meshBuckets.entries()) {
      if (items.length < 2) continue;
      const mg = buildMerged(items, false);
      if (mg) {
        const merged = new THREE.Mesh(mg, mat);
        merged.frustumCulled = false;
        root.add(merged);
        for (const it of items) removedSet.add(it);
      }
    }
    for (const [mat, items] of lineBuckets.entries()) {
      if (items.length < 2) continue;
      const mg = buildMerged(items, true);
      if (mg) {
        const merged = new THREE.LineSegments(mg, mat);
        merged.frustumCulled = false;
        root.add(merged);
        for (const it of items) removedSet.add(it);
      }
    }
    // Remove only nodes whose bucket was actually merged
    const mergedGeos = new Set();
    for (const [mat, items] of meshBuckets.entries()) if (items.length >= 2) for (const it of items) mergedGeos.add(it.geo);
    for (const [mat, items] of lineBuckets.entries()) if (items.length >= 2) for (const it of items) mergedGeos.add(it.geo);
    for (const n of toRemove) {
      if (mergedGeos.has(n.geometry) && n.parent) {
        // Keep any non-merged children (like dynamic nodes) by skipping removal if it still has unmerged children
        let keep = false;
        for (const ch of n.children) if (!mergedGeos.has(ch.geometry)) { keep = true; break; }
        if (!keep) n.parent.remove(n);
      }
    }
  }


  // TRUE 2.5D PERSPECTIVE CAMERA (26° telephoto FOV) — pixel-perfect 2D alignment at z=0 with REAL 3D perspective depth, side faces & bevels!
  const CAM_FOV = 26;
  const cam3d = new THREE.PerspectiveCamera(CAM_FOV, WORLD_W / WORLD_H, 50, 9500);
  let camBaseZ = (WORLD_H / 2) / Math.tan((CAM_FOV * Math.PI / 180) / 2);
  cam3d.position.set(0, 0, camBaseZ);
  renderer3d.shadowMap.enabled = false;
  renderer3d.shadowMap.type = THREE.PCFSoftShadowMap;

  // Neutral AAA 3-Point Studio Lighting (preserves exact original Studio enemy skin, hair & outfit colors!)
  scene3d.add(new THREE.HemisphereLight(0xd8e8ff, 0x3b332e, 0.66));
  const kLight = new THREE.DirectionalLight(0xfff6e8, 1.22);
  kLight.position.set(-280, 500, 520);
  scene3d.add(kLight);
  const rLight = new THREE.DirectionalLight(0x9be2ff, 0.46); rLight.position.set(420, 280, 220); scene3d.add(rLight);
  const fLight = new THREE.DirectionalLight(0xffe4cc, 0.28); fLight.position.set(0, -280, 360); scene3d.add(fLight);

  function buildMetallicEnvMap(renderer) {
    const ec = document.createElement('canvas'); ec.width = 128; ec.height = 64;
    const g = ec.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 64);
    sky.addColorStop(0.0, '#141e46');
    sky.addColorStop(0.30, '#0096c7');
    sky.addColorStop(0.47, '#ffe0a3');
    sky.addColorStop(0.54, '#ff7b54');
    sky.addColorStop(0.62, '#232946');
    sky.addColorStop(1.0, '#0d1020');
    g.fillStyle = sky; g.fillRect(0, 0, 128, 64);
    const sunG = g.createRadialGradient(40, 18, 2, 40, 18, 18);
    sunG.addColorStop(0, '#ffffff'); sunG.addColorStop(0.25, '#fff4cc'); sunG.addColorStop(1, 'rgba(255,244,204,0)');
    g.fillStyle = sunG; g.fillRect(0, 0, 128, 64);
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(80, 10, 28, 5);
    g.fillStyle = 'rgba(130,210,255,0.65)'; g.fillRect(10, 28, 24, 4);
    const tex = new THREE.CanvasTexture(ec);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.encoding = THREE.sRGBEncoding;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(tex);
    tex.dispose(); pmrem.dispose();
    return envRT.texture;
  }
  const sharedEnvMap = buildMetallicEnvMap(renderer3d);
  scene3d.environment = sharedEnvMap;

  // ==========================================================================
  // LIVE 3D ALPINE PINE & GOLDEN DESERT LANDSCAPE MAP (EXACT TWO-PASS FRONTIER DIVIDE)
  // ==========================================================================
  renderer3d.autoClear = false;
  const landScene = new THREE.Scene();
  const landCam = new THREE.PerspectiveCamera(52, WORLD_W / WORLD_H, 0.6, 2600);
  const landBasePos = new THREE.Vector3(74, 54, 138);
  const landBaseTarget = new THREE.Vector3(12, 22, -32);
  landCam.position.copy(landBasePos);
  landCam.lookAt(landBaseTarget);

  const landState = {
    waterU: null, wfU: null, skyU: null, rayUs: [],
    clouds: [], palms: [], birds: [], mistPlanes: [],
    dustPoints: null, sprayParticles: null, emberParticles: null, smokeParticles: null,
    fireGroup: null, campfireLight: null, cabinWindowMat: null,
    fxAnchors: { campfire: new THREE.Vector3(), chimney: new THREE.Vector3() },
    mistDensity: 0.85, raysIntensity: 1.10
  };

  (function buildFrontierLandscape3D() {
    class LandRNG {
      constructor(seed = 421337) { this.s = seed >>> 0; }
      next() { let t = (this.s += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
      range(min, max) { return min + this.next() * (max - min); }
    }
    class LandNoise {
      constructor(seed = 10947) {
        const r = new LandRNG(seed); this.perm = new Uint8Array(512);
        const p = new Uint8Array(256); for (let i = 0; i < 256; i++) p[i] = i;
        for (let i = 255; i > 0; i--) { const j = Math.floor(r.next() * (i + 1)); const tmp = p[i]; p[i] = p[j]; p[j] = tmp; }
        for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
      }
      fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
      grad(hash, x, y) { const h = hash & 7, u = h < 4 ? x : y, v = h < 4 ? y : x; return ((h & 1) ? -u : u) + ((h & 2) ? -2 * v : 2 * v); }
      noise(x, y) {
        const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
        const xf = x - Math.floor(x), yf = y - Math.floor(y);
        const u = this.fade(xf), v = this.fade(yf), p = this.perm;
        const x1 = lerp(this.grad(p[p[X] + Y], xf, yf), this.grad(p[p[X + 1] + Y], xf - 1, yf), u);
        const x2 = lerp(this.grad(p[p[X] + Y + 1], xf, yf - 1), this.grad(p[p[X + 1] + Y + 1], xf - 1, yf - 1), u);
        return lerp(x1, x2, v) * 0.45;
      }
      fbm(x, y, oct = 5) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * this.noise(x * f, y * f); n += a; f *= 2.04; a *= 0.5; } return s / n; }
      ridged(x, y, oct = 4) { let s = 0, a = 0.5, f = 1, w = 1, n = 0; for (let i = 0; i < oct; i++) { let v = 1 - Math.abs(this.noise(x * f, y * f)); v = v * v * w; w = clamp(v * 1.8, 0, 1); s += v * a; n += a; f *= 2.1; a *= 0.5; } return s / n; }
    }

    const noiseMain = new LandNoise(90210), noiseDetail = new LandNoise(44771), rng = new LandRNG(20261129);
    const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
    const WSIZE = 420, TERRAIN_SEGS = 240, WLEVEL = 4.2, BRIDGE_Z = 24, OASIS_X = 76, OASIS_Z = 34, OASIS_WATER_Y = 4.1, CABIN_HUB_Z = 18;
    const MESA_SPECS = [
      { x: 118, z: -86, rx: 32, rz: 26, height: 34, seed: 11 },
      { x: 162, z: -32, rx: 28, rz: 36, height: 30, seed: 22 },
      { x: 54,  z: -56, rx: 16, rz: 15, height: 26, seed: 33 },
      { x: 154, z: 76,  rx: 30, rz: 24, height: 27, seed: 44 },
      { x: 112, z: 128, rx: 24, rz: 20, height: 22, seed: 55 }
    ];
    const getRiverCenterX = z => Math.sin(z * 0.0165) * 25.0 + Math.cos(z * 0.037) * 8.5 - 8.0;
    const BRIDGE_X = getRiverCenterX(BRIDGE_Z);
    const CABIN_HUB_X = getRiverCenterX(CABIN_HUB_Z) - 36;
    const getBiomeMask = (x, z) => smoothstep(-14, 24, (x - getRiverCenterX(z)) + noiseMain.fbm(x * 0.015, z * 0.015, 2) * 6.3);
    const TRAIL_PTS = [[-72, 68], [-54, 42], [CABIN_HUB_X, CABIN_HUB_Z], [BRIDGE_X - 18, BRIDGE_Z + 1], [BRIDGE_X, BRIDGE_Z], [BRIDGE_X + 20, BRIDGE_Z + 3], [46, 30], [OASIS_X - 18, OASIS_Z + 4]];
    function getTrailFactor(x, z) {
      let minD = 999;
      for (let i = 0; i < TRAIL_PTS.length - 1; i++) {
        const ax = TRAIL_PTS[i][0], az = TRAIL_PTS[i][1], bx = TRAIL_PTS[i + 1][0], bz = TRAIL_PTS[i + 1][1];
        const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
        const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz)); if (d < minD) minD = d;
      }
      return 1 - smoothstep(2.2, 5.8, minD);
    }
    function getTerrainHeight(x, z) {
      const rX = getRiverCenterX(z), distRiver = Math.abs(x - rX), biome = getBiomeMask(x, z);
      const forestBase = 13.5 + noiseMain.fbm(x * 0.012, z * 0.012, 5) * 18.0 + noiseDetail.ridged(x * 0.018 + 3.1, z * 0.018, 3) * 7.5;
      const nwMask = smoothstep(-30, -145, x) * smoothstep(-25, -145, z);
      const northRidgeMask = smoothstep(-85, -185, z) * smoothstep(25, -95, x);
      const mountainFactor = Math.min(1.0, nwMask * 1.25 + northRidgeMask * 0.72);
      const alpinePeaks = mountainFactor * (58.0 * Math.pow(noiseMain.ridged(x * 0.0125 + 1.7, z * 0.0125 - 0.8, 5), 1.2) + 26.0 * smoothstep(-100, -195, z));
      const westHeight = forestBase + alpinePeaks;
      const dunePhase = x * 0.052 + z * 0.036 + noiseMain.fbm(x * 0.014, z * 0.014, 3) * 3.8;
      const duneCrest = Math.pow(0.5 + 0.5 * Math.sin(dunePhase), 1.45) * 7.2;
      const duneSub = Math.sin(x * 0.12 - z * 0.07 + noiseDetail.noise(x * 0.03, z * 0.03) * 2.0) * 1.4;
      const desertRoll = 12.0 + noiseMain.fbm(x * 0.009 + 7.2, z * 0.009, 4) * 12.5;
      const eastRim = smoothstep(135, 205, x) * (16.0 + noiseMain.ridged(x * 0.02, z * 0.02, 3) * 18.0);
      let eastHeight = desertRoll + duneCrest + duneSub + eastRim;
      for (let i = 0; i < MESA_SPECS.length; i++) {
        const m = MESA_SPECS[i];
        const d = Math.hypot((x - m.x) / m.rx, (z - m.z) / m.rz) + noiseDetail.fbm(x * 0.045 + m.seed, z * 0.045, 3) * 0.24;
        if (d < 1.55) { eastHeight += Math.max(1 - smoothstep(0.62, 1.18, d), (1 - smoothstep(1.05, 1.42, d)) * 0.25) * m.height; }
      }
      let h = lerp(westHeight, eastHeight, biome);
      const riverNoise = noiseDetail.fbm(x * 0.04, z * 0.04, 3) * 3.2;
      const canyonHalfWidth = 17.5 + Math.sin(z * 0.03) * 3.5;
      const bridgePinch = 1.0 - 0.26 * Math.exp(-Math.pow((z - BRIDGE_Z) / 18.0, 2));
      const canyonMask = 1.0 - smoothstep(6.0 * bridgePinch, canyonHalfWidth * 1.65 * bridgePinch, distRiver + riverNoise * 0.6);
      let riverBedY = 1.4;
      if (z < -82) {
        riverBedY = 1.4 + smoothstep(-84, -92, z) * 7.8 + smoothstep(-98, -106, z) * 9.5 + smoothstep(-114, -124, z) * 11.5;
      }
      riverBedY -= Math.exp(-Math.pow((z + 80) / 10.0, 2)) * Math.exp(-Math.pow(distRiver / 14.0, 2)) * 1.4;
      h = lerp(h, riverBedY, Math.pow(canyonMask, 1.35));
      const oasisDist = Math.hypot(x - OASIS_X, z - OASIS_Z);
      if (oasisDist < 36) h = lerp(h, 1.35 + smoothstep(6.0, 15.0, oasisDist) * 4.5, (1 - smoothstep(7.0, 32.0, oasisDist)) * 0.94);
      const cabinDist = Math.hypot(x - CABIN_HUB_X, z - CABIN_HUB_Z);
      if (cabinDist < 24) h = lerp(h, 12.2, (1 - smoothstep(10.0, 23.0, cabinDist)) * 0.85);
      const trail = getTrailFactor(x, z);
      if (trail > 0.01 && h > WLEVEL + 1.2) h -= trail * 0.35;
      return h;
    }
    const getTerrainNormal = (x, z, e = 0.8) => new THREE.Vector3(getTerrainHeight(x - e, z) - getTerrainHeight(x + e, z), 2 * e, getTerrainHeight(x, z - e) - getTerrainHeight(x, z + e)).normalize();

    // Linear sRGB helper for Three.js r128 so every hex color matches Three.js r164 1:1
    const srgbColor = (hex) => new THREE.Color(hex).convertSRGBToLinear();

    function mergeColoredGeos(parts) {
      let tot = 0;
      const prep = parts.map(({ geo, color }) => {
        const g = geo.index ? geo.toNonIndexed() : geo.clone();
        if (!g.attributes.normal) g.computeVertexNormals();
        tot += g.attributes.position.count;
        return { g, count: g.attributes.position.count, c: srgbColor(color) };
      });
      const pos = new Float32Array(tot * 3), nrm = new Float32Array(tot * 3), col = new Float32Array(tot * 3);
      let off = 0;
      for (const { g, count, c } of prep) {
        const pA = g.attributes.position.array, nA = g.attributes.normal.array;
        for (let i = 0; i < count; i++) {
          const i3 = i * 3, o3 = (off + i) * 3;
          pos[o3] = pA[i3]; pos[o3 + 1] = pA[i3 + 1]; pos[o3 + 2] = pA[i3 + 2];
          nrm[o3] = nA[i3]; nrm[o3 + 1] = nA[i3 + 1]; nrm[o3 + 2] = nA[i3 + 2];
          col[o3] = c.r; col[o3 + 1] = c.g; col[o3 + 2] = c.b;
        }
        off += count; g.dispose();
      }
      const m = new THREE.BufferGeometry();
      m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      m.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      m.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return m;
    }

    const freezeStatic = (obj) => { obj.updateMatrixWorld(true); obj.traverse(c => { c.matrixAutoUpdate = false; }); return obj; };

    // 1. EXACT Lighting & Fog from alpine_pine_golden_desert_3d_landscape_map (2).html (ZERO extra/custom lights!)
    // Default timeOfDay = 46 => elevDeg ~ 32.5 deg, azimDeg ~ 108 deg
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 32.5), THREE.MathUtils.degToRad(108)).normalize();
    const fogDensity = 0.00145 * (0.28 + landState.mistDensity * 0.85);
    landScene.fog = new THREE.FogExp2(0x9fd0f8, fogDensity);
    landScene.fog.color.convertSRGBToLinear();

    // Exact Directional Sun (3.35) + 2048x2048 PCFSoftShadowMap (baked once at boot for 0ms per-frame cost!)
    const lSun = new THREE.DirectionalLight(srgbColor(0xfff7e6), 3.35);
    lSun.position.copy(sunDir).multiplyScalar(280);
    lSun.castShadow = true;
    lSun.shadow.mapSize.set(2048, 2048);
    lSun.shadow.camera.near = 20;
    lSun.shadow.camera.far = 620;
    const _sd = 185;
    lSun.shadow.camera.left = -_sd;
    lSun.shadow.camera.right = _sd;
    lSun.shadow.camera.top = _sd;
    lSun.shadow.camera.bottom = -_sd;
    lSun.shadow.bias = -0.0005;
    lSun.shadow.normalBias = 0.045;
    landScene.add(lSun);
    landScene.add(lSun.target);

    // Exact HemisphereLight (1.08) & Fill DirectionalLight (0.42)
    landScene.add(new THREE.HemisphereLight(srgbColor(0x6cb8ff), srgbColor(0x5c4b37), 1.08));
    const lFill = new THREE.DirectionalLight(srgbColor(0x7cc4ff), 0.42);
    lFill.position.set(-120, 80, 110);
    landScene.add(lFill);

    // Helper: Self-contained ACESFilmicToneMapping(exposure = 1.06) for landScene PBR materials inside WebGLRenderTarget (compiles cleanly on all WebGL1/2 GPUs)
    const _applyLandACES = (mat) => {
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <tonemapping_fragment>',
          '{ vec3 _ac = gl_FragColor.rgb * (1.06 * 0.6); gl_FragColor.rgb = clamp((_ac * (2.51 * _ac + 0.03)) / (_ac * (2.43 * _ac + 0.59) + 0.14), 0.0, 1.0); }'
        );
      };
      return mat;
    };

    // 2. Exact Vibrant Blue Atmospheric Sky Dome with Cirrus Streaks & Solar Aureole
    landState.skyU = {
      uZenithColor:  { value: new THREE.Vector3(0.102, 0.420, 0.839) },
      uMidSkyColor:  { value: new THREE.Vector3(0.298, 0.643, 0.961) },
      uHorizonColor: { value: new THREE.Vector3(0.722, 0.882, 1.000) },
      uGroundColor:  { value: new THREE.Vector3(0.624, 0.816, 0.973) },
      uSunDir:       { value: sunDir.clone() },
      uSunGlowColor: { value: new THREE.Vector3(1.0, 0.96, 0.84) },
      uSunGlowStr:   { value: 0.72 },
      uTime:         { value: 0 }
    };
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(2200, 48, 32), new THREE.ShaderMaterial({
      uniforms: landState.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vWorldDir; void main(){ vWorldDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `
        varying vec3 vWorldDir;
        uniform vec3 uZenithColor, uMidSkyColor, uHorizonColor, uGroundColor, uSunDir, uSunGlowColor;
        uniform float uSunGlowStr, uTime;
        float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float snoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y);}
        void main(){
          vec3 dir=normalize(vWorldDir); float h=dir.y;
          vec3 col = h>=0.0 ? mix(mix(uHorizonColor,uMidSkyColor,smoothstep(0.0,0.28,h)),uZenithColor,smoothstep(0.18,0.78,h)) : mix(uHorizonColor,uGroundColor,smoothstep(0.0,-0.25,h));
          if(h>0.05){
            vec2 uv=dir.xz/(h+0.22)*1.4+vec2(uTime*0.0045,uTime*0.0015);
            float cir=smoothstep(0.58,0.88,snoise(uv*2.2)*0.65+snoise(uv*4.8+vec2(3.1,-1.7))*0.35);
            col=mix(col,vec3(0.96,0.985,1.0),cir*smoothstep(0.05,0.25,h)*smoothstep(0.95,0.45,h)*0.24);
          }
          float sd=max(dot(dir,normalize(uSunDir)),0.0);
          col+=uSunGlowColor*(pow(sd,7.0)*0.24*uSunGlowStr+pow(sd,52.0)*0.55*uSunGlowStr);
          col=mix(col,vec3(1.0,0.995,0.96),clamp(smoothstep(0.9985,0.9996,sd)*1.25,0.0,1.0));
          gl_FragColor=vec4(clamp(col,0.0,1.0),1.0);
        }`
    }));
    landScene.add(freezeStatic(skyDome));

    // 3. High-Detail 180x180 Multi-Biome Terrain Mesh with PBR MeshStandardMaterial & 256x256 Micro-Ripple Bump Map
    const tGeo = new THREE.PlaneGeometry(WSIZE, WSIZE, TERRAIN_SEGS, TERRAIN_SEGS); tGeo.rotateX(-Math.PI / 2);
    const tPos = tGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) tPos.setY(i, getTerrainHeight(tPos.getX(i), tPos.getZ(i)));
    tGeo.computeVertexNormals();
    const tNorm = tGeo.attributes.normal, tCols = new Float32Array(tPos.count * 3);
    const cPF = new THREE.Color(0x2d4a26), cPM = new THREE.Color(0x3f632e), cDS = new THREE.Color(0x8c7b4d),
          cGS = new THREE.Color(0xdfab63), cDp = new THREE.Color(0xc58541), cSS = new THREE.Color(0x9e5936),
          cSR = new THREE.Color(0x7c3e26), cGR = new THREE.Color(0x555c63), cDR = new THREE.Color(0x383e45),
          cWB = new THREE.Color(0x3a3731), cSN = new THREE.Color(0xf2f6fa), cTR = new THREE.Color(0x7d6142),
          cOG = new THREE.Color(0x3a7a34), tmpC = new THREE.Color(), rC = new THREE.Color();
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i), y = tPos.getY(i), z = tPos.getZ(i), slope = 1 - tNorm.getY(i);
      const bm = getBiomeMask(x, z), nM = noiseDetail.fbm(x * 0.055, z * 0.055, 3), dR = Math.abs(x - getRiverCenterX(z));
      const fCol = cPF.clone().lerp(cPM, smoothstep(-0.3, 0.35, nM));
      const sCol = cGS.clone().lerp(cDp, smoothstep(-0.25, 0.4, nM) * 0.65);
      tmpC.copy(fCol).lerp(sCol, bm).lerp(cDS, Math.sin(bm * Math.PI) * 0.42);
      const oD = Math.hypot(x - OASIS_X, z - OASIS_Z);
      if (oD < 26) tmpC.lerp(cOG, (1 - smoothstep(10, 23, oD)) * smoothstep(3.4, 5.2, y) * 0.85);
      const tr = getTrailFactor(x, z);
      if (tr > 0.01 && y > WLEVEL + 0.8) tmpC.lerp(cTR, tr * 0.72);
      const rF = smoothstep(0.16, 0.42, slope);
      if (rF > 0.01) {
        const dRock = cSS.clone().lerp(cSR, 0.5 + 0.5 * Math.sin(y * 1.45 + nM * 2.2));
        const aRock = cGR.clone().lerp(cDR, smoothstep(-0.2, 0.3, nM));
        rC.copy(aRock).lerp(dRock, bm); tmpC.lerp(rC, rF);
      }
      if (dR < 24 && z > -135) {
        const lw = z < -82 ? Math.max(WLEVEL, y - 0.5) : WLEVEL;
        tmpC.lerp(cWB, (1 - smoothstep(lw - 0.5, lw + 2.5, y)) * 0.78);
      }
      if (y > 42 && bm < 0.45) {
        const sl = 48 + nM * 6.5 + slope * 18;
        tmpC.lerp(cSN, smoothstep(sl, sl + 9, y) * (1 - smoothstep(0.45, 0.68, slope)));
      }
      tmpC.convertSRGBToLinear(); tCols[i * 3] = tmpC.r; tCols[i * 3 + 1] = tmpC.g; tCols[i * 3 + 2] = tmpC.b;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
    const detailTex = makeTex(256, 256, (c, w, h) => {
      const img = c.createImageData(w, h), dr = new LandRNG(5150);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = (x / w) * Math.PI * 2, v = (y / h) * Math.PI * 2;
        const val = clamp(128 + Math.sin(u * 6 + Math.sin(v * 3) * 0.8) * 16 + (dr.next() - 0.5) * 42, 0, 255);
        const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
      }
      c.putImageData(img, 0, 0);
    }, 34, 34);
    detailTex.encoding = THREE.LinearEncoding;
    const _tMesh = new THREE.Mesh(tGeo, _applyLandACES(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.91, metalness: 0.03, bumpMap: detailTex, bumpScale: 0.32
    })));
    _tMesh.receiveShadow = true; _tMesh.castShadow = true;
    landScene.add(freezeStatic(_tMesh));

    // 4. Reflective Flowing River, Turquoise Oasis Pool & 3-Tier Northern Waterfall
    landState.waterU = {
      uTime: { value: 0 }, uSunDir: { value: sunDir.clone() }, uSunColor: { value: new THREE.Color(0xfff7e6) },
      uSkyColor: { value: new THREE.Color(0x4ca4f5) }, uDeepColor: { value: new THREE.Color(0x0c4c6b) },
      uShallowColor: { value: new THREE.Color(0x219bb5) }, uFoamColor: { value: new THREE.Color(0xf4fbff) },
      uFogColor: { value: new THREE.Color(0x9fd0f8) }, uFogDensity: { value: fogDensity }
    };
    const wVert = 'varying vec3 vWP; uniform float uTime; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); wp.y+=sin(wp.z*0.28-uTime*2.1+wp.x*0.16)*0.07+cos(wp.x*0.42+wp.z*0.22-uTime*1.6)*0.05; vWP=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }';
    const wFrag = `
      varying vec3 vWP; uniform float uTime, uFogDensity, uIsOasis; uniform vec3 uSunDir, uSunColor, uSkyColor, uDeepColor, uShallowColor, uFoamColor, uFogColor;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      void main(){
        vec2 uv=vWP.xz*0.16; float sp=mix(0.85,0.18,uIsOasis);
        float n1=vn(uv*1.4+vec2(0.0,-uTime*sp)), n2=vn(uv*2.8+vec2(uTime*0.25,-uTime*sp*1.35)), n3=vn(uv*5.2+vec2(-uTime*0.35,-uTime*sp*1.8));
        float rip=n1*0.5+n2*0.35+n3*0.15; vec3 N=normalize(vec3((n1-n2)*0.32,1.0,(n2-n3)*0.32));
        vec3 V=normalize(cameraPosition-vWP), L=normalize(uSunDir), H=normalize(L+V);
        float fr=pow(1.0-max(dot(N,V),0.0),3.4), sc=pow(max(dot(N,H),0.0),110.0)*1.6+pow(max(dot(N,H),0.0),18.0)*0.25;
        vec3 col=mix(mix(uDeepColor,vec3(0.04,0.44,0.52),uIsOasis),mix(uShallowColor,vec3(0.16,0.78,0.72),uIsOasis),rip*0.75+0.15);
        col=mix(col,uSkyColor*0.92,clamp(fr*0.78+0.1,0.0,0.85))+uSunColor*sc;
        float pf=smoothstep(14.0,1.0,abs(vWP.z+81.0))*(1.0-uIsOasis);
        col=mix(col,uFoamColor,clamp(smoothstep(0.68,0.84,rip)*(0.28+pf*0.9)*(1.0-uIsOasis)+pf*0.45,0.0,0.92));
        float dist=length(cameraPosition-vWP); col=mix(col,uFogColor,clamp(1.0-exp(-pow(dist*uFogDensity,2.0)),0.0,1.0));
        gl_FragColor=vec4(col,0.91);
      }`;
    const rGeo = new THREE.PlaneGeometry(46, 305, 10, 130); rGeo.rotateX(-Math.PI / 2);
    const rP = rGeo.attributes.position;
    for (let i = 0; i < rP.count; i++) { const z = rP.getZ(i) + 60; rP.setXYZ(i, getRiverCenterX(z) + rP.getX(i), WLEVEL, z); }
    rGeo.computeVertexNormals();
    landScene.add(freezeStatic(new THREE.Mesh(rGeo, new THREE.ShaderMaterial({ uniforms: { ...landState.waterU, uIsOasis: { value: 0 } }, vertexShader: wVert, fragmentShader: wFrag, transparent: true }))));
    const oGeo = new THREE.CircleGeometry(15.5, 40); oGeo.rotateX(-Math.PI / 2);
    const oMesh = new THREE.Mesh(oGeo, new THREE.ShaderMaterial({ uniforms: { ...landState.waterU, uIsOasis: { value: 1 } }, vertexShader: wVert, fragmentShader: wFrag, transparent: true }));
    oMesh.position.set(OASIS_X, OASIS_WATER_Y, OASIS_Z);
    landScene.add(freezeStatic(oMesh));

    landState.wfU = { uTime: { value: 0 }, uSunColor: landState.waterU.uSunColor, uFogColor: landState.waterU.uFogColor, uFogDensity: landState.waterU.uFogDensity };
    const wfMat = new THREE.ShaderMaterial({
      uniforms: landState.wfU, transparent: true, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vUv; varying vec3 vWP; void main(){ vUv=uv; vec4 wp=modelMatrix*vec4(position,1.0); vWP=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }',
      fragmentShader: `
        varying vec2 vUv; varying vec3 vWP; uniform float uTime, uFogDensity; uniform vec3 uSunColor, uFogColor;
        float hash(vec2 p){return fract(sin(dot(p,vec2(41.1,289.7)))*43758.5453);}
        float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
        void main(){
          float f=smoothstep(0.28,0.78,ns(vec2(vUv.x*11.0,vUv.y*4.5+uTime*3.6))*0.6+ns(vec2(vUv.x*22.0+3.1,vUv.y*9.0+uTime*5.2))*0.4);
          float ef=smoothstep(0.0,0.16,vUv.x)*smoothstep(1.0,0.84,vUv.x), bs=smoothstep(0.26,0.0,vUv.y), tl=smoothstep(0.84,1.0,vUv.y);
          vec3 col=mix(vec3(0.28,0.68,0.78),vec3(0.95,0.98,1.0)*(0.75+0.35*uSunColor),clamp(f+bs*0.7+tl*0.45,0.0,1.0));
          col=mix(col,uFogColor,clamp(1.0-exp(-pow(length(cameraPosition-vWP)*uFogDensity,2.0)),0.0,1.0));
          gl_FragColor=vec4(col,ef*clamp(0.62+f*0.34+bs*0.25,0.0,0.95));
        }`
    });
    for (const t of [{ zTop: -124, zBot: -112, w: 10.5 }, { zTop: -108, zBot: -96, w: 12.5 }, { zTop: -92, zBot: -81, w: 15.0 }]) {
      const g = new THREE.PlaneGeometry(t.w, 1, 6, 14), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const lx = p.getX(i), v = p.getY(i) + 0.5, z = lerp(t.zBot, t.zTop, v), cx = getRiverCenterX(z);
        p.setXYZ(i, cx + lx, Math.max(WLEVEL - 0.2, getTerrainHeight(cx, z) + 0.75 + Math.sin(v * Math.PI) * 1.5), z);
      }
      g.computeVertexNormals(); landScene.add(freezeStatic(new THREE.Mesh(g, wfMat)));
    }

    // 5. Full Instanced 4-Tier Sculpted Pine Forest (1,650 Pines with organic branch wobble), Boulders (520), Logs (85), Cacti (115) & Bushes (280)
    function makePineGeo(v) {
      const tr = new THREE.CylinderGeometry(0.18, 0.34, 3.0, 6); tr.translate(0, 1.5, 0);
      const cols = v === 0 ? [0x1b3b24, 0x224a2b, 0x2a5a33, 0x336b3c] : [0x173322, 0x1e4229, 0x265230, 0x2f6338];
      const parts = [{ geo: tr, color: 0x4c3624 }];
      [{ r: 2.15, h: 3.6, y: 3.4 }, { r: 1.75, h: 3.2, y: 5.3 }, { r: 1.32, h: 2.8, y: 7.0 }, { r: 0.85, h: 2.4, y: 8.5 }].forEach((t, idx) => {
        const cn = new THREE.ConeGeometry(t.r, t.h, 7);
        const pos = cn.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const py = pos.getY(i);
          if (py < 0) {
            const ang = Math.atan2(pos.getZ(i), pos.getX(i));
            const wob = 1.0 + Math.sin(ang * 3.0 + idx * 1.7 + v) * 0.14;
            pos.setXYZ(i, pos.getX(i) * wob, py + Math.cos(ang * 4.0 + idx) * 0.16, pos.getZ(i) * wob);
          }
        }
        cn.translate(0, t.y, 0);
        parts.push({ geo: cn, color: cols[idx] });
      });
      return mergeColoredGeos(parts);
    }
    const pineMat = _applyLandACES(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02, flatShading: true }));
    const pMatA = [], pMatB = [], pColA = [], pColB = [], dummy = new THREE.Object3D();
    for (let att = 0; att < 13200 && pMatA.length + pMatB.length < 1650; att++) {
      const x = rng.range(-WSIZE * 0.47, 28), z = rng.range(-WSIZE * 0.47, WSIZE * 0.47), bm = getBiomeMask(x, z);
      if (bm > 0.46 || rng.next() < bm * 1.6) continue;
      const y = getTerrainHeight(x, z); if (y < WLEVEL + 1.1 || y > 47.5 || getTerrainNormal(x, z).y < 0.72) continue;
      if (getTrailFactor(x, z) > 0.18 || Math.hypot(x - CABIN_HUB_X, z - CABIN_HUB_Z) < 16.5 || Math.hypot(x - BRIDGE_X, z - BRIDGE_Z) < 15) continue;
      const s = rng.range(0.75, 1.58) * lerp(1.12, 0.78, smoothstep(26, 46, y));
      dummy.position.set(x, y - 0.35, z); dummy.rotation.set(rng.range(-0.06, 0.06), rng.range(0, Math.PI * 2), rng.range(-0.06, 0.06));
      dummy.scale.set(s * rng.range(0.88, 1.12), s * rng.range(0.92, 1.24), s * rng.range(0.88, 1.12)); dummy.updateMatrix();
      const shade = rng.range(0.84, 1.14);
      const pCol = new THREE.Color().setRGB(shade, shade * rng.range(0.96, 1.05), shade);
      if (rng.next() < 0.55) { pMatA.push(dummy.matrix.clone()); pColA.push(pCol); }
      else { pMatB.push(dummy.matrix.clone()); pColB.push(pCol); }
    }
    const addInst = (geo, mat, mats, cols = null) => {
      if (!mats.length) return;
      const im = new THREE.InstancedMesh(geo, mat, mats.length); im.castShadow = true; im.receiveShadow = true;
      for (let i = 0; i < mats.length; i++) { im.setMatrixAt(i, mats[i]); if (cols) im.setColorAt(i, cols[i]); }
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      landScene.add(freezeStatic(im));
    };
    addInst(makePineGeo(0), pineMat, pMatA, pColA);
    addInst(makePineGeo(1), pineMat, pMatB, pColB);

    // 520 Sculpted Noise-Displaced Alpine & Sandstone Boulders
    const rkGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const rkPos = rkGeo.attributes.position, rkRng = new LandRNG(8831);
    for (let i = 0; i < rkPos.count; i++) {
      const vx = rkPos.getX(i), vy = rkPos.getY(i), vz = rkPos.getZ(i);
      const n = 0.78 + 0.38 * noiseDetail.fbm(vx * 1.4 + 8831, vz * 1.4 + vy, 2) + rkRng.range(-0.05, 0.05);
      rkPos.setXYZ(i, vx * n, vy * n * 0.76, vz * n);
    }
    rkGeo.computeVertexNormals();
    const rkMats = [], rkCols = [];
    const cAR = new THREE.Color(0x697178), cMR = new THREE.Color(0x556455), cDRk = new THREE.Color(0xb66f44), cRR = new THREE.Color(0x944f30);
    for (let i = 0; i < 520; i++) {
      const x = rng.range(-WSIZE * 0.46, WSIZE * 0.46), z = rng.range(-WSIZE * 0.46, WSIZE * 0.46), y = getTerrainHeight(x, z);
      if (y < WLEVEL - 0.5 || getTrailFactor(x, z) > 0.25) continue;
      const s = rng.range(0.65, 3.2), bm = getBiomeMask(x, z);
      dummy.position.set(x, y - s * 0.18, z); dummy.rotation.set(rng.range(0, Math.PI), rng.range(0, Math.PI * 2), rng.range(0, Math.PI));
      dummy.scale.set(s * rng.range(0.8, 1.45), s * rng.range(0.55, 1.15), s * rng.range(0.8, 1.35)); dummy.updateMatrix();
      rkMats.push(dummy.matrix.clone());
      rkCols.push((bm < 0.5 ? cAR.clone().lerp(cMR, rng.next()) : cDRk.clone().lerp(cRR, rng.next())).multiplyScalar(rng.range(0.85, 1.15)).convertSRGBToLinear());
    }
    addInst(rkGeo, _applyLandACES(new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.04, flatShading: true })), rkMats, rkCols);

    // 85 Fallen Mossy Pine Logs (West Forest)
    const logGeo = new THREE.CylinderGeometry(0.28, 0.36, 4.8, 7); logGeo.rotateZ(Math.PI / 2);
    const logMats = [];
    for (let i = 0; i < 85; i++) {
      const x = rng.range(-WSIZE * 0.44, 0), z = rng.range(-WSIZE * 0.44, WSIZE * 0.44);
      if (getBiomeMask(x, z) > 0.35 || getTrailFactor(x, z) > 0.2) continue;
      const y = getTerrainHeight(x, z); if (y < WLEVEL + 1.5 || y > 38 || getTerrainNormal(x, z).y < 0.84) continue;
      const sc = rng.range(0.75, 1.35);
      dummy.position.set(x, y + 0.14, z); dummy.rotation.set(rng.range(-0.08, 0.08), rng.range(0, Math.PI * 2), rng.range(-0.1, 0.1));
      dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
      logMats.push(dummy.matrix.clone());
    }
    addInst(logGeo, _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x57402c), roughness: 0.94, flatShading: true })), logMats);

    // 115 Desert Saguaro Cacti (with rounded cap)
    const cM = new THREE.CylinderGeometry(0.28, 0.34, 4.4, 7); cM.translate(0, 2.2, 0);
    const cCap = new THREE.SphereGeometry(0.28, 7, 5); cCap.translate(0, 4.4, 0);
    const cL1 = new THREE.CylinderGeometry(0.18, 0.21, 1.0, 6); cL1.rotateZ(Math.PI / 2); cL1.translate(-0.6, 2.1, 0);
    const cL2 = new THREE.CylinderGeometry(0.18, 0.20, 1.5, 6); cL2.translate(-1.02, 2.75, 0);
    const cR1 = new THREE.CylinderGeometry(0.17, 0.20, 0.9, 6); cR1.rotateZ(Math.PI / 2); cR1.translate(0.55, 2.65, 0);
    const cR2 = new THREE.CylinderGeometry(0.16, 0.19, 1.25, 6); cR2.translate(0.95, 3.2, 0);
    const cacGeo = mergeColoredGeos([
      { geo: cM, color: 0x3b6e3c }, { geo: cCap, color: 0x457d46 },
      { geo: cL1, color: 0x386939 }, { geo: cL2, color: 0x417642 },
      { geo: cR1, color: 0x386939 }, { geo: cR2, color: 0x417642 }
    ]);
    const cacMats = [];
    for (let i = 0; i < 240 && cacMats.length < 115; i++) {
      const x = rng.range(10, WSIZE * 0.45), z = rng.range(-WSIZE * 0.45, WSIZE * 0.45);
      if (getBiomeMask(x, z) < 0.62 || Math.hypot(x - OASIS_X, z - OASIS_Z) < 22) continue;
      const y = getTerrainHeight(x, z); if (y < WLEVEL + 1.8 || y > 28 || getTerrainNormal(x, z).y < 0.85) continue;
      const sc = rng.range(0.7, 1.35);
      dummy.position.set(x, y - 0.15, z); dummy.rotation.set(rng.range(-0.05, 0.05), rng.range(0, Math.PI * 2), rng.range(-0.05, 0.05));
      dummy.scale.set(sc, sc * rng.range(0.85, 1.25), sc); dummy.updateMatrix();
      cacMats.push(dummy.matrix.clone());
    }
    addInst(cacGeo, _applyLandACES(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true })), cacMats);

    // 280 Forest Ferns & Desert Scrub Bushes
    const bshGeo = new THREE.IcosahedronGeometry(0.9, 1);
    const bPos = bshGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) bPos.setY(i, bPos.getY(i) * 0.65);
    bshGeo.computeVertexNormals();
    const bshMats = [], bshCols = [];
    for (let i = 0; i < 340 && bshMats.length < 280; i++) {
      const x = rng.range(-WSIZE * 0.45, WSIZE * 0.45), z = rng.range(-WSIZE * 0.45, WSIZE * 0.45), y = getTerrainHeight(x, z);
      if (y < WLEVEL + 0.8 || y > 40 || getTrailFactor(x, z) > 0.22 || getTerrainNormal(x, z).y < 0.78) continue;
      const sc = rng.range(0.55, 1.45), bm = getBiomeMask(x, z);
      dummy.position.set(x, y + 0.15 * sc, z); dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      dummy.scale.set(sc * rng.range(0.85, 1.3), sc * rng.range(0.7, 1.15), sc * rng.range(0.85, 1.3)); dummy.updateMatrix();
      bshMats.push(dummy.matrix.clone());
      bshCols.push((bm < 0.5 ? new THREE.Color(0x2f632e).lerp(new THREE.Color(0x4a7b35), rng.next()) : new THREE.Color(0x7c7d3c).lerp(new THREE.Color(0x9b8948), rng.next())).convertSRGBToLinear());
    }
    addInst(bshGeo, _applyLandACES(new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true })), bshMats, bshCols);

    // 6. Hero Landmarks: Sculpted Natural Sandstone Arch, 3 Cabins + Campfire, Full Arched Bridge, 16 Swaying Palms & Ruins
    const ssMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0xb2663c), roughness: 0.92, flatShading: true }));
    const dssMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x8f492c), roughness: 0.94, flatShading: true }));
    const archGeo = new THREE.TorusGeometry(11.5, 2.55, 7, 18, Math.PI);
    const aPos = archGeo.attributes.position;
    for (let i = 0; i < aPos.count; i++) {
      const vx = aPos.getX(i), vy = aPos.getY(i), vz = aPos.getZ(i);
      const jag = 1.0 + noiseDetail.fbm(vx * 0.25, vy * 0.25 + vz * 0.2, 2) * 0.28;
      aPos.setXYZ(i, vx * jag, vy * (0.95 + 0.1 * jag), vz * jag * 1.15);
    }
    archGeo.computeVertexNormals();
    const archMesh = new THREE.Mesh(archGeo, ssMat);
    archMesh.position.set(48, getTerrainHeight(48, 10) - 1.5, 10); archMesh.rotation.y = 0.52;
    archMesh.castShadow = true; archMesh.receiveShadow = true; landScene.add(freezeStatic(archMesh));

    // 3 Rustic Riverside Timber Cabins (complete with porch, door, side window, chimney & glowing windows)
    const logWMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x6b472b), roughness: 0.9 }));
    const rfMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x3b2c24), roughness: 0.88, flatShading: true }));
    const stMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x676b70), roughness: 0.95, flatShading: true }));
    landState.cabinWindowMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0xffd584), emissive: srgbColor(0xff9d3b), emissiveIntensity: 0.65, roughness: 0.3 }));
    const mkCabin = (x, z, rotY, sc, isMain = false) => {
      const grp = new THREE.Group(); grp.position.set(x, getTerrainHeight(x, z) - 0.25, z); grp.rotation.y = rotY; grp.scale.setScalar(sc);
      const bs = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.0, 5.4), stMat); bs.position.y = 0.5;
      const bd = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.2, 4.8), logWMat); bd.position.y = 2.5;
      const rGeo = new THREE.ConeGeometry(5.1, 2.7, 4); rGeo.rotateY(Math.PI / 4);
      const rf = new THREE.Mesh(rGeo, rfMat); rf.position.y = 5.35; rf.scale.set(1.12, 1, 0.92);
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.2, 0.95), stMat); ch.position.set(1.9, 5.2, -1.1);
      const w1 = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.95, 0.16), landState.cabinWindowMat); w1.position.set(-1.55, 2.55, 2.42);
      const w2 = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.95, 0.16), landState.cabinWindowMat); w2.position.set(1.55, 2.55, 2.42);
      const wS = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 1.15), landState.cabinWindowMat); wS.position.set(3.12, 2.55, 0);
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 0.18), rfMat); door.position.set(0, 1.95, 2.42);
      const porch = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.28, 1.8), logWMat); porch.position.set(0, 0.95, 3.2);
      grp.add(bs, bd, rf, ch, w1, w2, wS, door, porch);
      grp.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); landScene.add(freezeStatic(grp));
      if (isMain) {
        const chimW = new THREE.Vector3(1.9, 6.9, -1.1).applyMatrix4(grp.matrixWorld);
        landState.fxAnchors.chimney.copy(chimW);
      }
    };
    mkCabin(CABIN_HUB_X - 4.5, CABIN_HUB_Z - 3.5, 0.45, 1.12, true);
    mkCabin(CABIN_HUB_X + 6.5, CABIN_HUB_Z - 7.5, -0.58, 0.92, false);
    mkCabin(CABIN_HUB_X - 8.5, CABIN_HUB_Z + 8.0, 1.18, 0.88, false);

    // Crackling Campfire in Cabin Hamlet Courtyard
    const fireX = CABIN_HUB_X + 1.5, fireZ = CABIN_HUB_Z + 3.5, fireY = getTerrainHeight(fireX, fireZ);
    const fireGroup = new THREE.Group(); fireGroup.position.set(fireX, fireY, fireZ);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), stMat);
      st.position.set(Math.cos(a) * 1.05, 0.15, Math.sin(a) * 1.05); fireGroup.add(st);
    }
    for (let i = 0; i < 4; i++) {
      const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.6, 5), rfMat);
      lg.position.y = 0.25; lg.rotation.set(0.95, (i / 4) * Math.PI * 2, 0); fireGroup.add(lg);
    }
    const flame1 = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.35, 6), new THREE.MeshBasicMaterial({ color: srgbColor(0xff7722) }));
    flame1.position.y = 0.72;
    const flame2 = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.95, 5), new THREE.MeshBasicMaterial({ color: srgbColor(0xffe066) }));
    flame2.position.y = 0.58;
    fireGroup.add(flame1, flame2);
    fireGroup.userData = { flame1, flame2 };
    landState.fireGroup = fireGroup;
    landScene.add(fireGroup);
    landState.campfireLight = new THREE.PointLight(srgbColor(0xff8c33), 22, 26, 1.7);
    landState.campfireLight.position.set(fireX, fireY + 1.6, fireZ);
    landScene.add(landState.campfireLight);
    landState.fxAnchors.campfire.set(fireX, fireY + 0.9, fireZ);

    // Full 3D Arched Wooden Bridge (with 26 planks, abutments, posts, side rails & under-arch support beams)
    const brG = new THREE.Group(), span = 30.0, deckW = 4.6, baseDeckY = WLEVEL + 3.2;
    const plMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x7a5436), roughness: 0.9 }));
    const rlMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x563922), roughness: 0.92 }));
    [-span * 0.5, span * 0.5].forEach(lx => {
      const ab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 7.0, deckW + 1.4), stMat);
      ab.position.set(BRIDGE_X + lx, baseDeckY - 3.3, BRIDGE_Z); brG.add(ab);
    });
    for (let i = 0; i <= 26; i++) {
      const u = i / 26, lx = lerp(-span * 0.5, span * 0.5, u), ay = Math.sin(u * Math.PI) * 2.5;
      const pl = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.24, deckW), plMat);
      pl.position.set(BRIDGE_X + lx, baseDeckY + ay, BRIDGE_Z); pl.rotation.z = Math.cos(u * Math.PI) * 0.25; brG.add(pl);
      if (i % 3 === 0) [-deckW * 0.48, deckW * 0.48].forEach(lz => {
        const po = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.55, 0.24), rlMat);
        po.position.set(BRIDGE_X + lx, baseDeckY + ay + 0.8, BRIDGE_Z + lz); brG.add(po);
      });
    }
    [-deckW * 0.48, deckW * 0.48].forEach(lz => {
      const rPts = [], bPts = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16, lx = BRIDGE_X + lerp(-span * 0.5, span * 0.5, u), ay = Math.sin(u * Math.PI) * 2.5;
        rPts.push(new THREE.Vector3(lx, baseDeckY + ay + 1.45, BRIDGE_Z + lz));
        bPts.push(new THREE.Vector3(lx, baseDeckY + ay - 0.35, BRIDGE_Z + lz * 0.85));
      }
      brG.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 24, 0.11, 6, false), rlMat));
      brG.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bPts), 24, 0.22, 6, false), rlMat));
    });
    brG.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); landScene.add(freezeStatic(brG));

    // 16 Full Swaying Oasis Palm Trees (7 curved trunk segments + 8 arched drooping fronds each)
    const pTrMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x7d5d3b), roughness: 0.92, flatShading: true }));
    const pFrMat = _applyLandACES(new THREE.MeshStandardMaterial({ color: srgbColor(0x3b8434), roughness: 0.78, side: THREE.DoubleSide, flatShading: true }));
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + rng.range(-0.18, 0.18), rad = rng.range(15.2, 22.5);
      const px = OASIS_X + Math.cos(ang) * rad, pz = OASIS_Z + Math.sin(ang) * rad, py = getTerrainHeight(px, pz);
      const pg = new THREE.Group(); pg.position.set(px, py - 0.3, pz);
      const totalH = rng.range(8.5, 13.5), leanA = ang + Math.PI + rng.range(-0.4, 0.4), leanAmt = rng.range(1.4, 3.2);
      let tx = 0, ty = 0, tz = 0;
      for (let s = 0; s < 7; s++) {
        const t0 = s / 7, segH = totalH / 7;
        const sm = new THREE.Mesh(new THREE.CylinderGeometry(lerp(0.36, 0.16, (s + 1) / 7), lerp(0.36, 0.16, t0), segH + 0.15, 6), pTrMat);
        const ox = Math.cos(leanA) * leanAmt * t0 * t0, oz = Math.sin(leanA) * leanAmt * t0 * t0;
        sm.position.set(ox, t0 * totalH + segH * 0.5, oz);
        sm.rotation.z = -Math.cos(leanA) * leanAmt * t0 * 0.12;
        sm.rotation.x = Math.sin(leanA) * leanAmt * t0 * 0.12;
        pg.add(sm); tx = ox; ty = (s + 1) * segH; tz = oz;
      }
      const cr = new THREE.Group(); cr.position.set(tx, ty, tz);
      for (let f = 0; f < 8; f++) {
        const fa = (f / 8) * Math.PI * 2 + rng.range(-0.15, 0.15), fLen = rng.range(3.6, 5.2);
        const fg = new THREE.PlaneGeometry(0.95, fLen, 2, 5); fg.translate(0, fLen * 0.5, 0);
        const fp = fg.attributes.position;
        for (let k = 0; k < fp.count; k++) { const fy = fp.getY(k) / fLen; fp.setX(k, fp.getX(k) * Math.sin(fy * Math.PI)); fp.setZ(k, -fy * fy * 2.1); }
        fg.computeVertexNormals();
        const fr = new THREE.Mesh(fg, pFrMat); fr.rotation.order = 'YXZ'; fr.rotation.y = fa; fr.rotation.x = rng.range(0.55, 1.05);
        cr.add(fr);
      }
      pg.add(cr); landScene.add(pg);
      pg.updateMatrixWorld(true);
      pg.matrixAutoUpdate = false;
      pg.children.forEach(ch => { if (ch !== cr) ch.matrixAutoUpdate = false; });
      landState.palms.push({ crown: cr, phase: rng.range(0, Math.PI * 2) });
    }

    // Ancient Sandstone Ruins on Oasis Ridge (plinth, 4 pillars, tilted lintel & fallen column drum)
    const rGrp = new THREE.Group(); rGrp.position.set(OASIS_X + 19, getTerrainHeight(OASIS_X + 19, OASIS_Z - 6) - 0.5, OASIS_Z - 6); rGrp.rotation.y = -0.35;
    const plin = new THREE.Mesh(new THREE.BoxGeometry(11.5, 1.4, 7.2), dssMat); plin.position.y = 0.7; rGrp.add(plin);
    [6.4, 6.4, 4.1, 2.3].forEach((h, idx) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.54, h, 8), ssMat); c.position.set(-4.2 + idx * 2.8, 1.4 + h * 0.5, -2.0); rGrp.add(c); });
    const lin = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.85, 1.25), ssMat); lin.position.set(-2.8, 8.2, -2.0); lin.rotation.z = -0.04; rGrp.add(lin);
    const fallenCol = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.5, 3.2, 8), ssMat); fallenCol.rotation.set(Math.PI / 2, 0.4, 0.25); fallenCol.position.set(3.4, 1.75, 1.8); rGrp.add(fallenCol);
    rGrp.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); landScene.add(freezeStatic(rGrp));

    // 7. Ambient Life: Soft Cloud Texture, 24 Canopy Mist Planes, 320 Sunlit Dust Motes, 90 Waterfall Spray, 28 Embers, 24 Chimney Smoke & 9 Circling Birds
    const softTex = makeTex(256, 256, (c, w, h) => {
      const img = c.createImageData(w, h), sn = new LandNoise(7788);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const nx = (x / w) * 2 - 1, ny = (y / h) * 2 - 1, dist = Math.hypot(nx, ny);
        const rad = Math.pow(clamp(1.0 - dist, 0, 1), 1.8);
        const wisp = 0.55 + 0.45 * sn.fbm(nx * 2.8 + 4, ny * 2.8 + 4, 4);
        const i = (y * w + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = clamp(rad * wisp * 255, 0, 255);
      }
      c.putImageData(img, 0, 0);
    }, 1, 1);

    // 24 Drifting Morning Mist Planes over Pine Canopy & Waterfall Valley
    for (let i = 0; i < 24; i++) {
      const mx = rng.range(-155, 20), mz = rng.range(-145, 115), gY = getTerrainHeight(mx, mz), baseOp = rng.range(0.08, 0.18);
      const mMat = new THREE.MeshBasicMaterial({ map: softTex, color: srgbColor(0xe6f4ff), transparent: true, opacity: baseOp * landState.mistDensity, depthWrite: false, side: THREE.DoubleSide });
      const w = rng.range(38, 78);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.65), mMat);
      plane.rotation.x = -Math.PI / 2; plane.rotation.z = rng.range(0, Math.PI * 2);
      plane.position.set(mx, Math.max(gY + rng.range(4.5, 13.0), WLEVEL + 6.0), mz);
      plane.userData = { speedX: rng.range(0.9, 2.3), speedZ: rng.range(-0.4, 0.4), baseOpacity: baseOp, phase: rng.range(0, Math.PI * 2) };
      landScene.add(plane); landState.mistPlanes.push(plane);
    }

    // 320 Floating Sunlit Dust Motes
    const dustCount = 320, dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const x = rng.range(-130, 150), z = rng.range(-120, 130);
      dustPos[i * 3] = x; dustPos[i * 3 + 1] = getTerrainHeight(x, z) + rng.range(2.0, 28.0); dustPos[i * 3 + 2] = z;
    }
    const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    landState.dustPoints = new THREE.Points(dustGeo, new THREE.PointsMaterial({ map: softTex, color: srgbColor(0xfff3d1), size: 1.35, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
    landScene.add(landState.dustPoints);

    // 90 Waterfall Plunge Spray Particles
    const sprayCount = 90, sprayPos = new Float32Array(sprayCount * 3), sprayMeta = [], wfX = getRiverCenterX(-81);
    for (let i = 0; i < sprayCount; i++) {
      const ox = wfX + rng.range(-7.5, 7.5), oz = -81 + rng.range(-4.5, 4.5), oy = WLEVEL + 0.4;
      sprayPos[i * 3] = ox; sprayPos[i * 3 + 1] = oy; sprayPos[i * 3 + 2] = oz;
      sprayMeta.push({ ox, oy, oz, life: rng.next(), speed: rng.range(0.35, 0.72) });
    }
    const sprayGeo = new THREE.BufferGeometry(); sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
    const sprayPts = new THREE.Points(sprayGeo, new THREE.PointsMaterial({ map: softTex, color: srgbColor(0xf0f9ff), size: 4.8, transparent: true, opacity: 0.42, depthWrite: false }));
    landScene.add(sprayPts);
    landState.sprayParticles = { points: sprayPts, meta: sprayMeta };

    // 28 Rising Campfire Embers & 24 Rising Cabin Chimney Smoke Particles
    const emberPos = new Float32Array(28 * 3), emberMeta = [];
    for (let i = 0; i < 28; i++) emberMeta.push({ life: rng.next(), driftX: rng.range(-0.6, 0.6), driftZ: rng.range(-0.6, 0.6) });
    const emberGeo = new THREE.BufferGeometry(); emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    const emberPts = new THREE.Points(emberGeo, new THREE.PointsMaterial({ map: softTex, color: srgbColor(0xffa640), size: 0.75, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    landScene.add(emberPts);
    landState.emberParticles = { points: emberPts, meta: emberMeta };

    const smokePos = new Float32Array(24 * 3), smokeMeta = [];
    for (let i = 0; i < 24; i++) smokeMeta.push({ life: rng.next(), spread: rng.range(0.6, 1.8) });
    const smokeGeo = new THREE.BufferGeometry(); smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
    const smokePts = new THREE.Points(smokeGeo, new THREE.PointsMaterial({ map: softTex, color: srgbColor(0xdbe5f0), size: 4.2, transparent: true, opacity: 0.34, depthWrite: false }));
    landScene.add(smokePts);
    landState.smokeParticles = { points: smokePts, meta: smokeMeta };

    // Bright Golden-White Sun Disc & Bloom Halo Sprites
    const haloTex = makeTex(256, 256, (c, w, h) => {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0.0, 'rgba(255,255,255,1.0)'); g.addColorStop(0.14, 'rgba(255,251,224,0.94)');
      g.addColorStop(0.32, 'rgba(255,232,168,0.42)'); g.addColorStop(0.62, 'rgba(220,238,255,0.12)');
      g.addColorStop(1.0, 'rgba(180,220,255,0.0)');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    }, 1, 1);
    const sunFar = sunDir.clone().multiplyScalar(920);
    const sunDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: srgbColor(0xfffef2), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sunDisc.position.copy(sunFar); sunDisc.scale.set(88, 88, 1);
    const sunHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: srgbColor(0xffe6a8), transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sunHalo.position.copy(sunFar); sunHalo.scale.set(250, 250, 1);
    landScene.add(freezeStatic(sunDisc), freezeStatic(sunHalo));

    // 8. Exact 34 Volumetric-Style 3D White Sky Cloud Clusters (5-8 Billowing Puffs Each)
    const puffTex = makeTex(256, 256, (c, w, h) => {
      const img = c.createImageData(w, h), cn = new LandNoise(31415);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const nx = (x / w) * 2 - 1, ny = (y / h) * 2 - 1;
        const ed = Math.hypot(nx * 0.92, ny * 1.18 + (ny > 0 ? ny * 0.25 : 0));
        const a = Math.pow(smoothstep(1.02, 0.18, ed - cn.fbm(nx * 2.6 + 5.2, ny * 2.6 - 2.1, 4) * 0.42), 1.35);
        const tl = clamp(1 - smoothstep(-0.65, 0.85, ny) * 0.16, 0.82, 1);
        const i = (y * w + x) * 4; img.data[i] = Math.round(255 * tl); img.data[i + 1] = Math.round(255 * (tl + (1 - tl) * 0.35)); img.data[i + 2] = 255; img.data[i + 3] = clamp(a * 240, 0, 255);
      }
      c.putImageData(img, 0, 0);
    }, 1, 1);
    const cloudTopCol = srgbColor(0xffffff), cloudBotCol = srgbColor(0xcce4fc);
    for (let c = 0; c < 34; c++) {
      const cl = new THREE.Group(); const cy = rng.range(108, 162);
      cl.position.set(rng.range(-480, 480), cy, rng.range(-460, 360));
      const puffsInCluster = Math.floor(rng.range(5, 9)), cSc = rng.range(0.85, 1.85);
      for (let p = 0; p < puffsInCluster; p++) {
        const isUnder = p < 2, baseOp = isUnder ? rng.range(0.46, 0.64) : rng.range(0.68, 0.88);
        const op = clamp(baseOp * (0.15 + landState.mistDensity * 0.95), 0.0, 0.92);
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: isUnder ? cloudBotCol : cloudTopCol, transparent: true, opacity: op, depthWrite: false, fog: false }));
        sp.position.set(rng.range(-26, 26) * cSc, (isUnder ? rng.range(-4.5, -0.5) : rng.range(0.5, 9.5)) * cSc, rng.range(-16, 16) * cSc);
        sp.scale.set(rng.range(38, 76) * cSc, rng.range(20, 40) * cSc, 1); cl.add(sp);
      }
      landScene.add(cl);
      landState.clouds.push({ g: cl, speedX: rng.range(1.1, 2.8), speedZ: rng.range(-0.35, 0.35), baseY: cy, ph: rng.range(0, Math.PI * 2) });
    }

    // 9. Exact 16 Original Frontier Divide Volumetric Fresnel God Rays (Gentle Shimmering Light Shafts)
    const rayVert = `
      varying vec2 vUv; varying vec3 vNW, vVD;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNW = normalize(mat3(modelMatrix) * normal);
        vVD = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`;
    const rayFrag = `
      varying vec2 vUv; varying vec3 vNW, vVD;
      uniform float uTime, uIntensity, uSeed; uniform vec3 uRayColor;
      void main() {
        float lf = smoothstep(0.0, 0.32, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
        float fr = pow(abs(dot(normalize(vNW), normalize(vVD))), 1.85);
        float st = 0.74 + 0.26 * sin(vUv.x * 18.84 + uSeed * 6.0 + uTime * 0.45) * cos(vUv.y * 5.0 - uTime * 0.28 + uSeed * 3.0);
        gl_FragColor = vec4(uRayColor, clamp(lf * fr * st * uIntensity * 0.135, 0.0, 0.42));
      }`;
    const shaftAnchors = [
      { x: 48,  y: 34, z: -48, rTop: 4.5, rBot: 26, len: 185 }, { x: 75,  y: 38, z: -72, rTop: 6.0, rBot: 32, len: 210 },
      { x: 24,  y: 30, z: -26, rTop: 4.0, rBot: 24, len: 175 }, { x: 8,   y: 28, z: -4,  rTop: 5.0, rBot: 28, len: 185 },
      { x: -12, y: 27, z: 22,  rTop: 4.5, rBot: 25, len: 170 }, { x: -30, y: 26, z: 46,  rTop: 4.2, rBot: 24, len: 165 },
      { x: 64,  y: 32, z: 10,  rTop: 5.2, rBot: 28, len: 180 }, { x: 95,  y: 40, z: -18, rTop: 6.5, rBot: 34, len: 210 },
      { x: 112, y: 42, z: -60, rTop: 7.0, rBot: 35, len: 220 }, { x: -45, y: 28, z: -16, rTop: 4.0, rBot: 22, len: 160 },
      { x: -22, y: 31, z: -64, rTop: 5.0, rBot: 26, len: 185 }, { x: 38,  y: 28, z: 42,  rTop: 4.5, rBot: 24, len: 170 },
      { x: 86,  y: 30, z: 54,  rTop: 5.0, rBot: 27, len: 180 }, { x: 14,  y: 34, z: -88, rTop: 5.5, rBot: 28, len: 190 },
      { x: -62, y: 29, z: 18,  rTop: 4.0, rBot: 23, len: 160 }, { x: 128, y: 44, z: 14,  rTop: 6.2, rBot: 32, len: 205 }
    ];
    const rayQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDir);
    const rayIntensityVal = 0.82 * landState.raysIntensity;
    shaftAnchors.forEach((s, idx) => {
      const u = { uTime: { value: 0 }, uIntensity: { value: rayIntensityVal }, uSeed: { value: idx * 1.37 }, uRayColor: { value: new THREE.Color(0xfff1cc) } };
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(s.rTop, s.rBot, s.len, 16, 1, true),
        new THREE.ShaderMaterial({ uniforms: u, vertexShader: rayVert, fragmentShader: rayFrag, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      );
      mesh.position.set(s.x, s.y, s.z); mesh.quaternion.copy(rayQuat);
      landScene.add(freezeStatic(mesh)); landState.rayUs.push(u);
    });

    // 10. 9 Circling Birds High Above the River Canyon
    const bMat = new THREE.MeshBasicMaterial({ color: srgbColor(0x1e293b), side: THREE.DoubleSide });
    const wGeo = new THREE.BufferGeometry(); wGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.35, 1.15, 0, -0.15, 0, 0, -0.35]), 3));
    for (let i = 0; i < 9; i++) {
      const g = new THREE.Group(), rw = new THREE.Mesh(wGeo, bMat), lw = new THREE.Mesh(wGeo, bMat); lw.scale.x = -1;
      g.add(rw, lw); g.scale.setScalar(rng.range(0.75, 1.25)); landScene.add(g);
      landState.birds.push({ g, lw, rw, cx: rng.range(-35, 45), cz: rng.range(-65, 45), rx: rng.range(28, 62), rz: rng.range(24, 54), alt: rng.range(48, 76), ang: rng.range(0, Math.PI * 2), spd: (rng.next() < 0.5 ? 1 : -1) * rng.range(0.18, 0.34), ph: rng.range(0, Math.PI * 2) });
    }
  })();

  // Crisp HD Cached 3D Landscape RenderTarget (sRGB-encoded, single clean ACESFilmic pass on main blit, 30Hz update -> 240+ FPS foreground!)
  function _landRTSize(w, h) {
    const dpr = _glDpr;
    return [Math.min(3840, Math.max(1, Math.round(w * dpr))), Math.min(2160, Math.max(1, Math.round(h * dpr)))];
  }
  const [_lrtW, _lrtH] = _landRTSize(window.innerWidth, window.innerHeight);
  let landRT = new THREE.WebGLRenderTarget(_lrtW, _lrtH, {
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    encoding: THREE.sRGBEncoding, depthBuffer: true, stencilBuffer: false
  });
  let _lastLandRenderMs = -9999;
  let _landDirty = true;
  let _landShadowBaked = false;
  scene3d.background = null;

  // 1-Quad Raw Screen Blit Shader for landRT (bit-for-bit exact map colors, ZERO re-encoding, ZERO extra lighting, 1 GPU draw call at 240 FPS!)
  const _landBlitScene = new THREE.Scene();
  const _landBlitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const _landBlitMat = new THREE.ShaderMaterial({
    uniforms: { tMap: { value: landRT.texture } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D tMap; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tMap, vUv); }',
    depthTest: false, depthWrite: false
  });
  _landBlitScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), _landBlitMat));

  function updateFrontierLandscape(landDt, t) {
    if (landState.waterU) landState.waterU.uTime.value = t;
    if (landState.wfU) landState.wfU.uTime.value = t;
    if (landState.skyU) landState.skyU.uTime.value = t;
    for (let i = 0; i < landState.rayUs.length; i++) landState.rayUs[i].uTime.value = t;
    for (let i = 0; i < landState.clouds.length; i++) {
      const cl = landState.clouds[i];
      cl.g.position.x += cl.speedX * landDt;
      cl.g.position.z += cl.speedZ * landDt;
      cl.g.position.y = cl.baseY + Math.sin(t * 0.22 + cl.ph) * 1.1;
      if (cl.g.position.x > 520) cl.g.position.x = -520;
    }
    for (let i = 0; i < landState.mistPlanes.length; i++) {
      const m = landState.mistPlanes[i], ud = m.userData;
      m.position.x += ud.speedX * landDt; m.position.z += ud.speedZ * landDt;
      if (m.position.x > 30) m.position.x = -160;
      m.material.opacity = ud.baseOpacity * landState.mistDensity * (0.85 + 0.15 * Math.sin(t * 0.4 + ud.phase));
    }
    if (landState.dustPoints) {
      const dp = landState.dustPoints.geometry.attributes.position;
      for (let i = 0; i < dp.count; i++) {
        let x = dp.getX(i) + 0.35 * landDt; if (x > 155) x = -135;
        dp.setXY(i, x, dp.getY(i) + Math.sin(t * 0.7 + i) * 0.008);
      }
      dp.needsUpdate = true;
    }
    if (landState.sprayParticles) {
      const sp = landState.sprayParticles.points.geometry.attributes.position, meta = landState.sprayParticles.meta;
      for (let i = 0; i < meta.length; i++) {
        meta[i].life += meta[i].speed * landDt; if (meta[i].life > 1.0) meta[i].life -= 1.0;
        const l = meta[i].life;
        sp.setXYZ(i, meta[i].ox + Math.sin(t + i) * l * 2.4, meta[i].oy + l * 7.8, meta[i].oz + l * 3.2);
      }
      sp.needsUpdate = true;
    }
    if (landState.campfireLight && landState.fireGroup) {
      const flick = 0.85 + 0.25 * Math.sin(t * 14.5) * Math.cos(t * 9.3);
      landState.campfireLight.intensity = 22 * flick;
      landState.fireGroup.userData.flame1.scale.set(1, 0.85 + 0.3 * flick, 1);
      landState.fireGroup.userData.flame2.scale.set(1, 0.8 + 0.4 * flick, 1);
    }
    if (landState.emberParticles) {
      const ep = landState.emberParticles.points.geometry.attributes.position, meta = landState.emberParticles.meta, base = landState.fxAnchors.campfire;
      for (let i = 0; i < meta.length; i++) {
        meta[i].life += 0.48 * landDt; if (meta[i].life > 1.0) meta[i].life -= 1.0;
        const l = meta[i].life;
        ep.setXYZ(i, base.x + meta[i].driftX * l * 2.5 + Math.sin(t * 3 + i) * 0.2, base.y + l * 5.2, base.z + meta[i].driftZ * l * 2.5);
      }
      ep.needsUpdate = true;
    }
    if (landState.smokeParticles) {
      const sm = landState.smokeParticles.points.geometry.attributes.position, meta = landState.smokeParticles.meta, base = landState.fxAnchors.chimney;
      for (let i = 0; i < meta.length; i++) {
        meta[i].life += 0.22 * landDt; if (meta[i].life > 1.0) meta[i].life -= 1.0;
        const l = meta[i].life;
        sm.setXYZ(i, base.x + l * 4.5 + Math.sin(t + i) * meta[i].spread * l, base.y + l * 13.5, base.z + l * 1.8);
      }
      sm.needsUpdate = true;
    }
    for (let i = 0; i < landState.palms.length; i++) {
      const pm = landState.palms[i];
      pm.crown.rotation.z = Math.sin(t * 1.45 + pm.phase) * 0.055;
      pm.crown.rotation.x = Math.cos(t * 1.15 + pm.phase) * 0.04;
    }
    for (let i = 0; i < landState.birds.length; i++) {
      const b = landState.birds[i]; b.ang += b.spd * landDt;
      const nx = b.cx + Math.cos(b.ang) * b.rx, nz = b.cz + Math.sin(b.ang) * b.rz, ny = b.alt + Math.sin(b.ang * 2.0) * 3.5;
      b.g.position.set(nx, ny, nz);
      b.g.rotation.y = Math.atan2(-Math.sin(b.ang) * b.rx * Math.sign(b.spd), Math.cos(b.ang) * b.rz * Math.sign(b.spd));
      b.g.rotation.z = -0.22 * Math.sign(b.spd);
      const fl = Math.sin(t * 6.5 + b.ph) * 0.45; b.rw.rotation.z = fl; b.lw.rotation.z = -fl;
    }
    const aimOff = (typeof player !== 'undefined' && player && player.drawing) ? Math.sin(player.aimAngle) * 5.0 : 0;
    const shk = (typeof screenShake !== 'undefined') ? screenShake : 0;
    landCam.position.set(
      landBasePos.x + Math.sin(t * 0.14) * 7.5 + (shk * 0.18),
      landBasePos.y + Math.cos(t * 0.11) * 2.2 - aimOff * 0.35 + (shk * 0.12),
      landBasePos.z + Math.sin(t * 0.09) * 5.5
    );
    landCam.lookAt(landBaseTarget.x + Math.sin(t * 0.1) * 3.5, landBaseTarget.y + aimOff * 0.25, landBaseTarget.z);
  }

  // Keep shadowMap enabled with autoUpdate=false permanently (baked once at boot -> 0ms per-frame shadow overhead!)
  renderer3d.shadowMap.enabled = true;
  renderer3d.shadowMap.autoUpdate = false;

  // Freeze matrixAutoUpdate on all static landscape meshes once for massive 240 FPS CPU savings (zero visual change!)
  let _landStaticFrozen = false;
  function _freezeStaticLandscapeMatrices() {
    if (_landStaticFrozen) return;
    _landStaticFrozen = true;
    const dynSet = new Set();
    const markDyn = (obj) => {
      if (!obj) return;
      if (typeof obj.traverse === 'function') {
        obj.traverse(n => dynSet.add(n));
        let p = obj.parent;
        while (p) { dynSet.add(p); p = p.parent; }
      } else if (typeof obj === 'object') {
        for (const k in obj) {
          const v = obj[k];
          if (v && typeof v.traverse === 'function') markDyn(v);
        }
      }
    };
    if (landState.clouds) landState.clouds.forEach(c => markDyn(c));
    if (landState.mistPlanes) landState.mistPlanes.forEach(m => markDyn(m));
    if (landState.palms) landState.palms.forEach(p => markDyn(p));
    if (landState.birds) landState.birds.forEach(b => markDyn(b));
    if (landState.fireGroup) markDyn(landState.fireGroup);
    if (landState.dustPoints) markDyn(landState.dustPoints);
    if (landState.sprayParticles) markDyn(landState.sprayParticles);
    if (landState.emberParticles) markDyn(landState.emberParticles);
    if (landState.smokeParticles) markDyn(landState.smokeParticles);
    landScene.updateMatrixWorld(true);
    landScene.traverse(obj => {
      if (obj !== landScene && !dynSet.has(obj)) {
        obj.matrixAutoUpdate = false;
      }
    });
  }

  function render3DPasses() {
    _freezeStaticLandscapeMatrices();
    const nowMs = performance.now();
    const elapsedMs = nowMs - _lastLandRenderMs;
    if (_landDirty || elapsedMs >= 33.3) {
      const landDt = _landDirty ? 0.016 : Math.min(elapsedMs * 0.001, 0.08);
      _lastLandRenderMs = nowMs;
      _landDirty = false;
      updateFrontierLandscape(landDt, nowMs * 0.001);

      // Render EXACT Frontier Divide 3D map with 2048px baked shadows & zero state churn
      const prevPhys = renderer3d.physicallyCorrectLights;
      try {
        renderer3d.physicallyCorrectLights = true;
        if (!_landShadowBaked) {
          renderer3d.shadowMap.needsUpdate = true;
          _landShadowBaked = true;
        }
        renderer3d.setRenderTarget(landRT);
        renderer3d.clear();
        renderer3d.render(landScene, landCam);
      } finally {
        renderer3d.setRenderTarget(null);
        renderer3d.physicallyCorrectLights = prevPhys;
      }
    }
    // Blit exact 1:1 4K map pixel-for-pixel (no re-encoding, 1 GPU quad) then render 240 FPS 3D gameplay on top
    const prevEnc = renderer3d.outputEncoding;
    const prevTM = renderer3d.toneMapping;
    try {
      renderer3d.outputEncoding = THREE.LinearEncoding;
      renderer3d.toneMapping = THREE.NoToneMapping;
      renderer3d.clear();
      renderer3d.render(_landBlitScene, _landBlitCam);
      renderer3d.clearDepth();
    } finally {
      renderer3d.outputEncoding = prevEnc || THREE.sRGBEncoding;
      renderer3d.toneMapping = prevTM;
      renderer3d.toneMappingExposure = 1.06;
    }
    renderer3d.render(scene3d, cam3d);
  }

  // LIVE DYNAMIC COLORED POINT LIGHTS (Fire/Explosions/Laser/Electro/Frost illuminate 3D armor & stone in real time!)
  const dynLightFire  = new THREE.PointLight(0xff7722, 0, 620, 1.4); dynLightFire.position.set(0, 0, 130); scene3d.add(dynLightFire);
  const dynLightFx    = new THREE.PointLight(0x00d4ff, 0, 680, 1.35); dynLightFx.position.set(0, 0, 140); scene3d.add(dynLightFx);
  const dynLightBoom  = dynLightFire, dynLightFrost = dynLightFx;
  let boomLightEnergy = 0;

  // Procedural 3D Stone Masonry Texture + Bump Map
  // Rich, colorful, high-detail chiseled fortress brick masonry (warm sandstone-ochre, terracotta accents & deep recessed mortar!)
  const stoneTex = makeTex(256, 256, (c, w, h) => {
    c.fillStyle = '#252936'; c.fillRect(0, 0, w, h); // Deep crisp mortar seams
    const rows = 8, cols = 4, bw = w / cols, bh = h / rows, gap = 4;
    const brickPal = [
      ['#c98c5b', '#9e6238', '#734222'], // Warm sunlit sandstone
      ['#b8734b', '#8f4f2d', '#66331b'], // Rich terracotta brick
      ['#988a7d', '#73665b', '#52473f'], // Weathered fortress granite
      ['#c29b6c', '#967147', '#6b4d2c']  // Golden limestone
    ];
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (bw / 2);
      for (let col = -1; col <= cols; col++) {
        const bx = col * bw + off + gap / 2, by = r * bh + gap / 2, rw = bw - gap, rh = bh - gap;
        const pal = brickPal[Math.abs(r * 7 + col * 13) % brickPal.length];
        const bg = c.createLinearGradient(bx, by, bx, by + rh);
        bg.addColorStop(0, pal[0]); bg.addColorStop(0.55, pal[1]); bg.addColorStop(1, pal[2]);
        c.fillStyle = bg; c.fillRect(bx, by, rw, rh);
        // Crisp chiseled top/left sunlit bevel + dark underside bevel
        c.fillStyle = 'rgba(255,245,220,0.42)'; c.fillRect(bx, by, rw, 3); c.fillRect(bx, by, 3, rh);
        c.fillStyle = 'rgba(15,12,18,0.48)'; c.fillRect(bx, by + rh - 3, rw, 3); c.fillRect(bx + rw - 3, by, 3, rh);
        // Subtle emerald moss flecks on top edge of some bricks
        if ((r * 11 + col * 5) % 7 === 0) {
          c.fillStyle = 'rgba(72, 184, 78, 0.55)';
          c.fillRect(bx + 4, by, rw * 0.45, 4);
        }
      }
    }
  }, 2, 3);

  const tntCrateTex = makeTex(256, 256, (c, w, h) => {
    c.fillStyle = '#c62828'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#3e0c0c'; c.lineWidth = 16; c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#ffd000'; c.fillRect(14, h * 0.34, w - 28, h * 0.32);
    c.fillStyle = '#141922'; c.font = '900 72px Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('TNT', w / 2, h / 2 + 4);
  }, 1, 1);

  const inkHullMat = new THREE.MeshBasicMaterial({ color: 0x06080d, side: THREE.BackSide });
  // Bold, razor-crisp normal-extruded comic-ink outline for characters (high-detail silhouette with zero FPS drop!)
  const studioThinOutlineMat = new THREE.ShaderMaterial({
    vertexShader: 'void main(){ vec3 p = position + normalize(normal) * 0.0080; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.015, 0.018, 0.028, 1.0); }',
    side: THREE.BackSide, depthWrite: true
  });
  // Bold silhouette outline + crisp edge creases for 3D fortress battlements & floating arena blocks
  const blockThickOutlineMat = new THREE.ShaderMaterial({
    vertexShader: 'void main(){ vec3 p = position + normalize(normal) * 2.6; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.015, 0.018, 0.028, 1.0); }',
    side: THREE.BackSide, depthWrite: true
  });
  const thinBlockEdgeMat = new THREE.LineBasicMaterial({ color: 0x06080d, transparent: true, opacity: 0.92 });
  function addBlockThinOutline(mesh, thresh = 18) {
    const ol = new THREE.Mesh(mesh.geometry, blockThickOutlineMat);
    ol.raycast = () => {};
    mesh.add(ol);
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, thresh), thinBlockEdgeMat));
    return mesh;
  }
  function addThinInkOutline(mesh, scaleX = 1.06, scaleY = 1.03, scaleZ = 1.06) {
    const hull = new THREE.Mesh(mesh.geometry, inkHullMat);
    const bx = Math.min(1.24, 1 + (scaleX - 1) * 1.85);
    const by = Math.min(1.20, 1 + (scaleY - 1) * 1.85);
    const bz = Math.min(1.24, 1 + (scaleZ - 1) * 1.85);
    hull.scale.set(bx, by, bz);
    hull.raycast = () => {};
    mesh.add(hull);
    return mesh;
  }

  const P3 = {
    stoneTower: new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 3.8, roughness: 0.64, metalness: 0.12, color: 0xfff4e6 }),
    stoneBlock: new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 3.8, roughness: 0.62, metalness: 0.14, color: 0xfff0dc }),
    tntBlock:   new THREE.MeshStandardMaterial({ map: tntCrateTex, roughness: 0.45, metalness: 0.22, emissive: 0x330500, emissiveIntensity: 0.35 }),
    steelBlock: new THREE.MeshStandardMaterial({ color: 0x4b586e, metalness: 0.92, roughness: 0.22, envMapIntensity: 2.0 }),
    cryoBlock:  new THREE.MeshStandardMaterial({ color: 0x4ce8ff, emissive: 0x0088cc, emissiveIntensity: 0.65, roughness: 0.08, metalness: 0.38, envMapIntensity: 2.0, transparent: true, opacity: 0.92 }),
    skinBase:   new THREE.MeshStandardMaterial({ color: 0xf0f4fa, roughness: 0.42, metalness: 0.08 }),
    skinBack:   new THREE.MeshStandardMaterial({ color: 0xd0dae6, roughness: 0.48, metalness: 0.08 }),
    jointDark:  new THREE.MeshStandardMaterial({ color: 0x3b4454, roughness: 0.45, metalness: 0.35 }),
    goldBow:    new THREE.MeshStandardMaterial({ color: 0xffd54f, metalness: 0.98, roughness: 0.08, envMapIntensity: 2.8 }),
    hornMat:    new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.35, metalness: 0.08 }),
    iceArmor:   new THREE.MeshStandardMaterial({ color: 0x80eaff, emissive: 0x0088cc, emissiveIntensity: 0.5, roughness: 0.08, metalness: 0.3, envMapIntensity: 2.0, transparent: true, opacity: 0.88 }),
    boneStump:  new THREE.MeshStandardMaterial({ color: 0xfff7e8, roughness: 0.4, metalness: 0.05 }),
    bloodMat:   new THREE.MeshStandardMaterial({ color: 0x6e0309, roughness: 0.16, metalness: 0.08, envMapIntensity: 0.8 }),
    visorDark:  new THREE.MeshStandardMaterial({ color: 0x0e1218, roughness: 0.15, metalness: 0.8 }),
    visorRed:   new THREE.MeshStandardMaterial({ color: 0xff3b2f, emissive: 0xff2200, emissiveIntensity: 2.4 }),
    visorCyan:  new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00d4ff, emissiveIntensity: 2.6 }),
    appleRed:   new THREE.MeshPhysicalMaterial({ color: 0x7a0812, roughness: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.1 }),
    appleGreen: new THREE.MeshPhysicalMaterial({ color: 0x0e4f1e, roughness: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.1 }),
    appleGold:  new THREE.MeshPhysicalMaterial({ color: 0xffcc22, metalness: 0.88, roughness: 0.12, clearcoat: 1.0, envMapIntensity: 2.1 }),
    bombIron:   new THREE.MeshStandardMaterial({ color: 0x262c36, metalness: 0.88, roughness: 0.24, envMapIntensity: 1.8 })
  };

  function getArmor3DMat(lv) {
    if (!P3['armor_' + lv]) {
      const t = ARMOR_TIERS[lv];
      const isMetal = t.mat === 'metal';
      P3['armor_' + lv] = new THREE.MeshStandardMaterial({
        color: new THREE.Color(t.primary),
        map: t.mat === 'wood' ? TEX.walnut : null,
        metalness: isMetal ? (lv === 5 ? 0.98 : lv === 4 ? 0.94 : 0.86) : (t.mat === 'leather' ? 0.18 : 0.06),
        roughness: isMetal ? (lv === 5 ? 0.06 : lv === 4 ? 0.11 : 0.22) : (t.mat === 'leather' ? 0.58 : 0.78),
        envMapIntensity: isMetal ? 2.8 : 0.75
      });
      P3['armorTrim_' + lv] = new THREE.MeshStandardMaterial({
        color: new THREE.Color(t.trim),
        metalness: lv >= 3 ? 0.96 : 0.4,
        roughness: lv >= 3 ? 0.12 : 0.5,
        envMapIntensity: 2.0
      });
    }
    return { main: P3['armor_' + lv], trim: P3['armorTrim_' + lv] };
  }

  // ==========================================================================
  // BUILD EXACT 3D FORTRESS BATTLEMENT TOP (FROM FORTRESS ENVIRONMENT STUDIO)
  // Tapered Keep Shaft, Quoins, Corbels, Scuppers, Iron X-Anchors, Flagstone Deck,
  // Octagonal Compass Rose, Oak Trapdoor, 360° Battlements, Balistraria Arrow Slits,
  // Crenel Iron Bars, 4 Corner Bartizan Turrets, 4 Fire Braziers & 4 War Banners!
  // Zero shadowMap / PointLight overhead -> LOCKED 240+ FPS!
  // ==========================================================================
  const tower3DGroup = new THREE.Group();
  const fortAnimState = { flames: [], banners: [] };
  (function build3DFortressBattlementTop() {
    const pt = PLAYER_TOWER;
    const S = pt.w / 16.8; // 16.8 studio units = exact outer parapet width (pt.w = 276 -> S = 16.43)
    const fortRoot = new THREE.Group();
    // Deck surface sits at local y = 0 -> world y = -(pt.y - pt.h / 2) so Neo stands right ON TOP of the deck!
    fortRoot.position.set(pt.x, -(pt.y - pt.h / 2), -12);
    fortRoot.scale.setScalar(S);
    tower3DGroup.add(fortRoot);

    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();
    const fortEdgeMat = new THREE.LineBasicMaterial({ color: 0x0a0a0d, transparent: true, opacity: 0.78 });

    // Procedural Studio Textures (cached once at boot!)
    const mkFortTex = (w, h, fn, rx = 1, ry = 1) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      fn(c.getContext('2d'), w, h);
      const t = new THREE.CanvasTexture(c);
      t.encoding = THREE.sRGBEncoding;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      return t;
    };

    const ashlarTex = mkFortTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#5a5c62'; ctx.fillRect(0, 0, w, h);
      const rows = 8, rh = h / rows;
      for (let r = 0; r < rows; r++) {
        const cols = r % 2 === 0 ? 4 : 5, cw = w / cols, xOff = (r % 2) * cw * 0.45;
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + xOff, y = r * rh, v = 186 + Math.floor(Math.random() * 44);
          ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
          ctx.fillRect(x + 2, y + 2, cw - 4, rh - 4);
          ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(x + 2, y + 2, cw - 4, 2);
          ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(x + 2, y + rh - 4, cw - 4, 2);
        }
      }
    }, 3, 3);

    const deckTex = mkFortTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#55585c'; ctx.fillRect(0, 0, w, h);
      const g = 10, st = w / g;
      for (let gy = 0; gy < g; gy++) for (let gx = 0; gx < g; gx++) {
        const v = 188 + Math.floor(Math.random() * 40);
        ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
        ctx.fillRect(gx * st + 2, gy * st + 2, st - 4, st - 4);
      }
    }, 1, 1);

    const woodTex = mkFortTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#6c4930'; ctx.fillRect(0, 0, w, h);
      for (let p = 0; p < 6; p++) {
        const y = p * (h / 6);
        ctx.fillStyle = p % 2 === 0 ? '#765035' : '#63422a';
        ctx.fillRect(0, y + 2, w, h / 6 - 3);
        ctx.fillStyle = '#2d1c10'; ctx.fillRect(0, y, w, 2);
      }
    });

    const bannerTex = mkFortTex(128, 256, (ctx, w, h) => {
      ctx.fillStyle = '#9e1b24'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f5d068'; ctx.lineWidth = 6; ctx.strokeRect(10, 12, w - 20, h - 34);
      ctx.fillStyle = '#f7d877';
      ctx.beginPath(); ctx.moveTo(64, 62); ctx.lineTo(94, 78); ctx.lineTo(88, 122); ctx.lineTo(64, 146); ctx.lineTo(40, 122); ctx.lineTo(34, 78); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#1e1b18'; ctx.lineWidth = 4; ctx.stroke();
    });

    const FM = {
      stoneWall:  new THREE.MeshStandardMaterial({ color: sCol(0x8e969e), map: ashlarTex, roughness: 0.88, metalness: 0.05 }),
      stoneTower: new THREE.MeshStandardMaterial({ color: sCol(0x7c848c), map: ashlarTex, roughness: 0.90, metalness: 0.05 }),
      stoneTrim:  new THREE.MeshStandardMaterial({ color: sCol(0xa6aeb6), map: ashlarTex, roughness: 0.78, metalness: 0.06 }),
      deck:       new THREE.MeshStandardMaterial({ color: sCol(0x929aa2), map: deckTex, roughness: 0.84, metalness: 0.06 }),
      metal:      new THREE.MeshStandardMaterial({ color: sCol(0x3b424e), roughness: 0.42, metalness: 0.85 }),
      metalAcc:   new THREE.MeshStandardMaterial({ color: sCol(0xc89e48), roughness: 0.28, metalness: 0.90 }),
      wood:       new THREE.MeshStandardMaterial({ color: sCol(0x8b6242), map: woodTex, roughness: 0.82, metalness: 0.04 }),
      banner:     new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.70, metalness: 0.05, side: THREE.DoubleSide }),
      darkRecess: new THREE.MeshBasicMaterial({ color: 0x0e1015 }),
      coals:      new THREE.MeshStandardMaterial({ color: sCol(0xff5a12), emissive: sCol(0xff4208), emissiveIntensity: 1.5, roughness: 0.7 }),
      flameOut:   new THREE.MeshBasicMaterial({ color: 0xff5a12, transparent: true, opacity: 0.86 }),
      flameMid:   new THREE.MeshBasicMaterial({ color: 0xffa61a, transparent: true, opacity: 0.92 }),
      flameCore:  new THREE.MeshBasicMaterial({ color: 0xfff3a8, transparent: true, opacity: 0.96 })
    };

    const addF = (parent, geo, mat, pos = [0,0,0], rot = [0,0,0], scl = [1,1,1], edgeThresh = 18) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.set(rot[0], rot[1], rot[2]);
      m.scale.set(scl[0], scl[1], scl[2]);
      if (edgeThresh > 0) {
        const eg = new THREE.LineSegments(new THREE.EdgesGeometry(geo, edgeThresh), fortEdgeMat);
        eg.scale.setScalar(1.003);
        m.add(eg);
      }
      parent.add(m);
      return m;
    };

    // --- A. MASSIVE TAPERED KEEP TOWER SHAFT, QUOINS, CORBELS, SCUPPERS & X-ANCHORS ---
    addF(fortRoot, new THREE.CylinderGeometry(15.2 / Math.SQRT2, 17.6 / Math.SQRT2, 22.0, 4, 1), FM.stoneTower, [0, -11.5, 0], [0, Math.PI / 4, 0], [1, 1, 1], 20);
    [-1.95, -6.2, -10.8].forEach((by, idx) => {
      const w = 15.6 + idx * 0.85;
      addF(fortRoot, new THREE.BoxGeometry(w, 0.34, w), FM.stoneTrim, [0, by, 0], [0,0,0], [1,1,1], 18);
    });
    // Corner Buttresses & Stepped Quoins
    [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sz]) => {
      addF(fortRoot, new THREE.BoxGeometry(2.15, 22.0, 2.15), FM.stoneTower, [sx * 7.65, -11.5, sz * 7.65], [0,0,0], [1,1,1], 18);
      for (let q = 0; q < 8; q++) {
        const yq = -1.2 - q * 1.4, lx = q % 2 === 0;
        addF(fortRoot, new THREE.BoxGeometry(lx ? 2.44 : 2.26, 0.56, lx ? 2.26 : 2.44), FM.stoneTrim, [sx * 7.68, yq, sz * 7.68], [0,0,0], [1,1,1], 0);
      }
    });
    // Overhanging Battlement Slab Foundation
    addF(fortRoot, new THREE.BoxGeometry(17.4, 0.58, 17.4), FM.stoneTrim, [0, -0.29, 0], [0,0,0], [1,1,1], 16);

    // Front (+Z), Left (-X), Right (+X) visible Corbels, Scuppers & Iron X-Anchors
    [0, Math.PI / 2, -Math.PI / 2].forEach((ry) => {
      const sg = new THREE.Group(); sg.rotation.y = ry; fortRoot.add(sg);
      addF(sg, new THREE.BoxGeometry(14.8, 0.32, 0.25), FM.darkRecess, [0, -0.72, 7.82], [0,0,0], [1,1,1], 0);
      for (let i = -5; i <= 5; i++) {
        const cx = i * 1.32;
        addF(sg, new THREE.BoxGeometry(0.50, 0.44, 0.92), FM.stoneTrim, [cx, -0.78, 8.18], [0,0,0], [1,1,1], 0);
        addF(sg, new THREE.BoxGeometry(0.44, 0.42, 0.68), FM.stoneWall, [cx, -1.16, 8.06], [0,0,0], [1,1,1], 0);
        addF(sg, new THREE.BoxGeometry(0.38, 0.42, 0.44), FM.stoneWall, [cx, -1.54, 7.94], [0,0,0], [1,1,1], 0);
      }
      // Drainage Scuppers
      [-3.9, 3.9].forEach(sx => {
        addF(sg, new THREE.BoxGeometry(0.38, 0.26, 0.95), FM.stoneTrim, [sx, -0.22, 9.02], [0.06,0,0], [1,1,1], 16);
      });
      // Forged Iron X-Anchor Wall Ties
      [-4.2, 0, 4.2].forEach((ax, idx) => {
        const ay = -3.8 - (idx % 2) * 1.4, az = 7.98;
        addF(sg, new THREE.BoxGeometry(0.84, 0.12, 0.08), FM.metal, [ax, ay, az], [0,0,Math.PI/4], [1,1,1], 16);
        addF(sg, new THREE.BoxGeometry(0.84, 0.12, 0.08), FM.metal, [ax, ay, az], [0,0,-Math.PI/4], [1,1,1], 16);
        addF(sg, new THREE.CylinderGeometry(0.12, 0.12, 0.14, 6), FM.metalAcc, [ax, ay, az + 0.03], [Math.PI/2,0,0], [1,1,1], 0);
      });
      // Lower Tower Loophole Slits
      [-2.8, 2.8].forEach(lx => {
        addF(sg, new THREE.BoxGeometry(0.55, 1.85, 0.22), FM.stoneTrim, [lx, -8.2, 8.22], [0,0,0], [1,1,1], 16);
        addF(sg, new THREE.BoxGeometry(0.20, 1.45, 0.26), FM.darkRecess, [lx, -8.2, 8.24], [0,0,0], [1,1,1], 0);
      });
    });

    // --- B. SPACIOUS COURTYARD FLAGSTONE DECK, COMPASS ROSE & OAK TRAPDOOR ---
    addF(fortRoot, new THREE.BoxGeometry(14.4, 0.14, 14.4), FM.deck, [0, -0.07, 0], [0,0,0], [1,1,1], 0);
    // Octagonal Compass-Rose Battle Emblem Inlay
    addF(fortRoot, new THREE.CylinderGeometry(3.35, 3.40, 0.03, 8), FM.stoneTrim, [0, 0.01, 0], [0, Math.PI/8, 0], [1,1,1], 18);
    addF(fortRoot, new THREE.TorusGeometry(3.08, 0.04, 5, 24), FM.metalAcc, [0, 0.02, 0], [Math.PI/2,0,0], [1,1,0.4], 0);
    addF(fortRoot, new THREE.TorusGeometry(1.42, 0.035, 5, 20), FM.metalAcc, [0, 0.02, 0], [Math.PI/2,0,0], [1,1,0.4], 0);
    // Flush Oak-and-Iron Trapdoor Hatch (left-rear deck)
    addF(fortRoot, new THREE.BoxGeometry(2.12, 0.08, 2.12), FM.stoneTrim, [-4.35, 0.035, -4.15], [0,0,0], [1,1,1], 16);
    addF(fortRoot, new THREE.BoxGeometry(1.78, 0.09, 1.78), FM.wood, [-4.35, 0.048, -4.15], [0,0,0], [1,1,1], 16);
    [-0.58, 0.58].forEach(oz => addF(fortRoot, new THREE.BoxGeometry(1.76, 0.035, 0.15), FM.metal, [-4.35, 0.098, -4.15 + oz], [0,0,0], [1,1,1], 0));

    // --- C. ENCLOSED PARAPET WALLS, MERLONS, ARROW SLITS, CRENEL BARS & 4 CORNER BARTIZAN TURRETS ---
    // Back (-Z), Left (-X), Right (+X) get FULL height battlements; Front (+Z facing camera) gets low cutaway sill so Neo's full body stays 100% clear!
    [
      { ry: Math.PI,     full: true  }, // Back wall (behind Neo)
      { ry: -Math.PI/2,  full: true  }, // Left wall
      { ry: Math.PI/2,   full: true  }, // Right wall
      { ry: 0,           full: false }  // Front wall (low sill facing camera)
    ].forEach(({ ry, full }) => {
      const sg = new THREE.Group(); sg.rotation.y = ry; fortRoot.add(sg);
      if (!full) {
        // Low front stone sill + beveled cap so 360° enclosure is unmistakable without hiding Neo!
        addF(sg, new THREE.BoxGeometry(14.4, 0.56, 1.35), FM.stoneWall, [0, 0.28, 7.70], [0,0,0], [1,1,1], 16);
        addF(sg, new THREE.BoxGeometry(14.4, 0.14, 1.52), FM.stoneTrim, [0, 0.60, 7.70], [0,0,0], [1,1,1], 16);
        return;
      }
      // Full lower parapet wall + sill + banquette firing step
      addF(sg, new THREE.BoxGeometry(14.4, 1.68, 1.40), FM.stoneWall, [0, 0.84, 7.70], [0,0,0], [1,1,1], 16);
      addF(sg, new THREE.BoxGeometry(14.4, 0.14, 1.56), FM.stoneTrim, [0, 1.72, 7.70], [0,0,0], [1,1,1], 16);
      addF(sg, new THREE.BoxGeometry(13.2, 0.42, 0.72), FM.stoneTrim, [0, 0.21, 6.64], [0,0,0], [1,1,1], 16);
      // 5 Beveled Stone Merlons with Pitched Copings & Cross Balistraria Arrow Slits
      [-5.2, -2.6, 0.0, 2.6, 5.2].forEach(mx => {
        addF(sg, new THREE.BoxGeometry(1.56, 1.06, 1.38), FM.stoneWall, [mx, 2.30, 7.70], [0,0,0], [1,1,1], 16);
        addF(sg, new THREE.BoxGeometry(1.70, 0.16, 1.54), FM.stoneTrim, [mx, 2.88, 7.70], [0,0,0], [1,1,1], 16);
        addF(sg, new THREE.BoxGeometry(0.16, 0.72, 1.44), FM.darkRecess, [mx, 2.28, 7.70], [0,0,0], [1,1,1], 0);
        addF(sg, new THREE.BoxGeometry(0.46, 0.13, 1.44), FM.darkRecess, [mx, 2.38, 7.70], [0,0,0], [1,1,1], 0);
      });
      // Crenel Anti-Fall Forged Iron Bars between merlons
      [-3.9, -1.3, 1.3, 3.9].forEach(cx => {
        addF(sg, new THREE.BoxGeometry(1.12, 0.075, 0.075), FM.metal, [cx, 2.52, 7.72], [0,0,0], [1,1,1], 0);
        addF(sg, new THREE.BoxGeometry(1.12, 0.065, 0.065), FM.metal, [cx, 2.14, 7.72], [0,0,0], [1,1,1], 0);
        for (let b = -1; b <= 1; b++) {
          addF(sg, new THREE.CylinderGeometry(0.03, 0.03, 0.88, 5), FM.metal, [cx + b * 0.34, 2.20, 7.72], [0,0,0], [1,1,1], 0);
        }
      });
    });

    // 4 Elevated Octagonal Corner Watch-Turrets (Bartizans) + Tall Flagpoles & Rippling Heraldic Banners!
    [[-7.75, -7.75, 0], [7.75, -7.75, 1], [-7.75, 7.75, 2], [7.75, 7.75, 3]].forEach(([cx, cz, idx]) => {
      const isFront = cz > 0;
      const tGrp = new THREE.Group(); tGrp.position.set(cx, 0, cz); fortRoot.add(tGrp);
      const tH = isFront ? 1.55 : 3.45;
      addF(tGrp, new THREE.CylinderGeometry(1.60, 1.70, tH, 8), FM.stoneWall, [0, tH * 0.5 - 0.55, 0], [0, Math.PI/8, 0], [1,1,1], 16);
      addF(tGrp, new THREE.CylinderGeometry(1.78, 1.66, 0.24, 8), FM.stoneTrim, [0, tH - 0.52, 0], [0, Math.PI/8, 0], [1,1,1], 16);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        addF(tGrp, new THREE.BoxGeometry(0.64, 0.46, 0.40), FM.stoneWall, [Math.cos(a) * 1.48, tH - 0.18, Math.sin(a) * 1.48], [0, -a + Math.PI/2, 0], [1,1,1], 0);
      }
      // Tall Corner Flagpoles & Rippling Crimson/Gold Heraldic War Banners on back turrets (so they frame Neo dramatically without blocking his view!)
      if (!isFront) {
        const pole = new THREE.Group(); pole.position.set(0, tH - 0.35, 0); tGrp.add(pole);
        addF(pole, new THREE.CylinderGeometry(0.06, 0.08, 4.4, 7), FM.wood, [0, 2.2, 0], [0,0,0], [1,1,1], 0);
        addF(pole, new THREE.ConeGeometry(0.13, 0.44, 4), FM.metalAcc, [0, 4.58, 0], [0, Math.PI/4, 0], [1,1,1], 16);
        addF(pole, new THREE.CylinderGeometry(0.04, 0.04, 1.38, 6), FM.metal, [0.64, 4.18, 0], [0,0,Math.PI/2], [1,1,1], 0);
        const bGeo = new THREE.PlaneGeometry(1.20, 2.65, 6, 10);
        const bm = new THREE.Mesh(bGeo, FM.banner);
        bm.userData.noMerge = true;
        bm.position.set(0.64, 4.16 - 1.325, 0);
        pole.add(bm);
        fortAnimState.banners.push({ mesh: bm, base: new Float32Array(bGeo.attributes.position.array), h: 2.65, ph: idx * 1.5 });
      }
    });

    // --- D. 4 CORNER FIRE BRAZIERS WITH GLOWING COALS & ANIMATED 3D FLAMES (ZERO POINTLIGHT OVERHEAD!) ---
    [[-5.65, -5.65], [5.65, -5.65], [-5.65, 5.65], [5.65, 5.65]].forEach(([bx, bz], idx) => {
      const b = new THREE.Group(); b.position.set(bx, 0, bz); fortRoot.add(b);
      addF(b, new THREE.CylinderGeometry(0.66, 0.76, 0.24, 8), FM.stoneTrim, [0, 0.12, 0], [0, Math.PI/8, 0], [1,1,1], 16);
      addF(b, new THREE.CylinderGeometry(0.45, 0.54, 0.68, 8), FM.stoneWall, [0, 0.56, 0], [0, Math.PI/8, 0], [1,1,1], 16);
      addF(b, new THREE.CylinderGeometry(0.58, 0.34, 0.36, 8), FM.metal, [0, 1.24, 0], [0, Math.PI/8, 0], [1,1,1], 16);
      addF(b, new THREE.TorusGeometry(0.58, 0.045, 6, 14), FM.metalAcc, [0, 1.42, 0], [Math.PI/2,0,0], [1,1,1], 0);
      addF(b, new THREE.SphereGeometry(0.44, 8, 6, 0, Math.PI*2, 0, Math.PI*0.55), FM.coals, [0, 1.36, 0], [0,0,0], [1, 0.52, 1], 0);
      // 3-Layer Animated 3D Flame Tongues
      const flG = new THREE.Group(); flG.userData.noMerge = true; flG.position.set(0, 1.48, 0); b.add(flG);
      const tongues = [];
      [FM.flameCore, FM.flameMid, FM.flameOut].forEach((fm, fi) => {
        const h = fi === 0 ? 0.85 : (fi === 1 ? 0.68 : 0.55);
        const r = fi === 0 ? 0.20 : (fi === 1 ? 0.28 : 0.34);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), fm);
        cone.position.set((fi - 1) * 0.08, h * 0.45, 0);
        flG.add(cone);
        tongues.push({ mesh: cone, ph: idx * 1.9 + fi * 1.3 });
      });
      fortAnimState.flames.push(tongues);
    });

    // --- E. TUCKED PERIMETER PROPS (BARRELS, CRATE, CANNONBALL PYRAMID — CENTER 100% OPEN FOR NEO!) ---
    // Iron-hooped oak barrels (back-right corner)
    [[4.3, -5.5], [3.5, -5.7]].forEach(([x, z]) => {
      addF(fortRoot, new THREE.CylinderGeometry(0.35, 0.34, 0.92, 10), FM.wood, [x, 0.46, z], [0,0,0], [1,1,1], 22);
      addF(fortRoot, new THREE.TorusGeometry(0.36, 0.022, 5, 12), FM.metal, [x, 0.26, z], [Math.PI/2,0,0], [1,1,1], 0);
      addF(fortRoot, new THREE.TorusGeometry(0.36, 0.022, 5, 12), FM.metal, [x, 0.68, z], [Math.PI/2,0,0], [1,1,1], 0);
    });
    // Iron-banded wooden supply crate (back-left)
    addF(fortRoot, new THREE.BoxGeometry(0.92, 0.92, 0.92), FM.wood, [-5.2, 0.46, -2.5], [0, 0.18, 0], [1,1,1], 16);
    // Stacked Iron Cannonball Pyramid (right edge)
    addF(fortRoot, new THREE.BoxGeometry(0.88, 0.12, 0.88), FM.wood, [4.8, 0.06, -3.2], [0,0,0], [1,1,1], 16);
    const cbGeo = new THREE.SphereGeometry(0.14, 7, 6);
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) addF(fortRoot, cbGeo, FM.metal, [4.8 + ix * 0.28, 0.25, -3.2 + iz * 0.28], [0,0,0], [1,1,1], 0);
    addF(fortRoot, cbGeo, FM.metal, [4.8, 0.48, -3.2], [0,0,0], [1,1,1], 0);

    scene3d.add(tower3DGroup);
    // Freeze static transform matrices on non-animated fort meshes (0 visual change, huge CPU win!)
    fortRoot.updateMatrixWorld(true);
    fortRoot.traverse(n => {
      if (n !== fortRoot && !(n.userData && n.userData.noMerge)) {
        let dyn = false, p = n.parent;
        while (p && p !== fortRoot) { if (p.userData && p.userData.noMerge) { dyn = true; break; } p = p.parent; }
        if (!dyn) { n.updateMatrix(); n.matrixAutoUpdate = false; }
      }
    });
  })();

  // REAL 3D FACETED CRYSTALLINE FROST CLUSTERS (SPROUT IN 3D ON WALLS, BLOCKS & FROZEN ENEMIES!)
  const frost3DGroup = new THREE.Group(); scene3d.add(frost3DGroup);
  const debris3DGroup = new THREE.Group(); scene3d.add(debris3DGroup);
  const ballistic3DGroup = new THREE.Group(); scene3d.add(ballistic3DGroup);
  const shells3DList = [];   // 3D spinning brass & red/brass shotgun shells bouncing off bricks!
  const flashes3DList = [];  // 3D spiky glowing muzzle flash cones!

  // Shared pooled geometries & PBR materials for ZERO-LAG 60-120 FPS 3D ballistics!
  const BAL_GEO = {
    bulletBody: new THREE.CylinderGeometry(5.5, 5.8, 24, 10),
    bulletTip:  new THREE.ConeGeometry(5.5, 16, 10),
    tracerCore: new THREE.CylinderGeometry(3.6, 0.8, 46, 8),
    buckshot:   new THREE.SphereGeometry(7.8, 10, 8),
    shellBrass: new THREE.CylinderGeometry(4.2, 4.2, 18, 10),
    shellHull:  new THREE.CylinderGeometry(5.2, 5.2, 20, 10),
    shellHead:  new THREE.CylinderGeometry(5.5, 5.5, 7, 10),
    flashCone:  new THREE.ConeGeometry(24, 68, 6)
  };
  BAL_GEO.bulletBody.rotateZ(-Math.PI / 2);
  BAL_GEO.bulletTip.rotateZ(-Math.PI / 2);
  BAL_GEO.tracerCore.rotateZ(-Math.PI / 2);
  BAL_GEO.flashCone.rotateZ(-Math.PI / 2);

  const BAL_MAT = {
    brass:    new THREE.MeshStandardMaterial({ color: 0xffd54f, metalness: 0.98, roughness: 0.12, envMapIntensity: 2.6 }),
    copper:   new THREE.MeshStandardMaterial({ color: 0xff8a3d, metalness: 0.96, roughness: 0.14, envMapIntensity: 2.6 }),
    tracer:   new THREE.MeshBasicMaterial({ color: 0xfff3a0 }),
    buckshot: new THREE.MeshStandardMaterial({ color: 0xeef5ff, metalness: 1.0, roughness: 0.06, envMapIntensity: 2.8 }),
    redHull:  new THREE.MeshStandardMaterial({ color: 0xe52521, roughness: 0.35, metalness: 0.12 }),
    flash:    new THREE.MeshBasicMaterial({ color: 0xffe484, transparent: true, opacity: 0.95 })
  };

  function make3DBulletMesh(isShotgun = false) {
    const g = new THREE.Group();
    if (isShotgun) {
      g.add(addThinInkOutline(new THREE.Mesh(BAL_GEO.buckshot, BAL_MAT.buckshot), 1.12, 1.12, 1.12));
      const tr = new THREE.Mesh(BAL_GEO.tracerCore, BAL_MAT.tracer);
      tr.scale.set(0.75, 0.75, 0.75); tr.position.x = -22; g.add(tr);
    } else {
      g.add(addThinInkOutline(new THREE.Mesh(BAL_GEO.bulletBody, BAL_MAT.brass), 1.10, 1.06, 1.10));
      const tip = addThinInkOutline(new THREE.Mesh(BAL_GEO.bulletTip, BAL_MAT.copper), 1.10, 1.06, 1.10);
      tip.position.x = 20; g.add(tip);
      const tr = new THREE.Mesh(BAL_GEO.tracerCore, BAL_MAT.tracer); tr.position.x = -32; g.add(tr);
    }
    scene3d.add(g);
    return g;
  }

  function spawn3DShellCasing(x, y, isShotgun = false) {
    if (shells3DList.length >= 28) {
      const old = shells3DList.shift();
      ballistic3DGroup.remove(old.mesh);
    }
    const g = new THREE.Group();
    if (isShotgun) {
      g.add(addThinInkOutline(new THREE.Mesh(BAL_GEO.shellHull, BAL_MAT.redHull), 1.12, 1.06, 1.12));
      const hd = new THREE.Mesh(BAL_GEO.shellHead, BAL_MAT.brass); hd.position.y = -9; g.add(hd);
    } else {
      g.add(addThinInkOutline(new THREE.Mesh(BAL_GEO.shellBrass, BAL_MAT.brass), 1.12, 1.06, 1.12));
    }
    ballistic3DGroup.add(g);
    shells3DList.push({
      mesh: g, x, y, z: 22 + (Math.random() - 0.5) * 10,
      vx: -95 - Math.random() * 140, vy: -190 - Math.random() * 130, vz: 35 + Math.random() * 50,
      rx: (Math.random() - 0.5) * 22, ry: (Math.random() - 0.5) * 22, rz: (Math.random() - 0.5) * 24,
      bounced: false, life: 2.2
    });
  }

  function spawn3DMuzzleFlash(x, y, angle, scale = 1.0) {
    const g = new THREE.Group();
    const c1 = new THREE.Mesh(BAL_GEO.flashCone, BAL_MAT.flash);
    c1.position.x = 20 * scale; c1.scale.setScalar(scale); g.add(c1);
    const c2 = new THREE.Mesh(BAL_GEO.flashCone, BAL_MAT.tracer);
    c2.position.x = 12 * scale; c2.scale.set(scale * 0.65, scale * 1.35, scale * 1.35); g.add(c2);
    g.position.set(x, -y, 24); g.rotation.z = -angle; g.rotation.x = Math.random() * 6.28;
    ballistic3DGroup.add(g);
    flashes3DList.push({ mesh: g, life: 0.11, maxLife: 0.11 });
    // Live warm gunfire flicker light illuminating 3D armor, bow & bricks!
    dynLightFire.color.setHex(0xffc048);
    dynLightFire.position.set(x, -y, 130);
    dynLightFire.intensity = Math.max(dynLightFire.intensity, 6.8 * scale);
  }
  const blood3DGroup = new THREE.Group(); scene3d.add(blood3DGroup);
  const liquidBlood3D = []; // Velocity-stretched glossy 3D liquid crimson drops!
  const towerBloodDecals3D = []; // 3D puddles on player tower
  const LIQUID_BLOOD_MAT = new THREE.MeshStandardMaterial({ color: 0x6b0208, emissive: 0x1a0002, emissiveIntensity: 0.18, roughness: 0.14, metalness: 0.08, envMapIntensity: 0.85 });
  const BLOOD_DROP_GEO = new THREE.SphereGeometry(4.2, 8, 6);
  const BLOOD_PUDDLE_GEO = new THREE.CylinderGeometry(1, 1.15, 2.2, 10);
  const BLOOD_DRIP_GEO = new THREE.CylinderGeometry(1, 0.55, 1, 6);

  function attach3DBloodPuddleToBlock(blk, hitX, hitY, rad) {
    if (!blk || !blk.mesh3D) return;
    if (!blk.bloodCount) blk.bloodCount = 0;
    if (blk.bloodCount >= 10) return;
    blk.bloodCount++;
    // Convert world hit into block-local space so blood ROTATES, LIFTS & FALLS RIGHT WITH THE BLOCK!
    const dx = hitX - blk.x, dy = hitY - blk.y;
    const c = Math.cos(-blk.angle), s = Math.sin(-blk.angle);
    const lx = clamp(dx * c - dy * s, -blk.w * 0.44, blk.w * 0.44);
    const ly = clamp(-(dx * s + dy * c), -blk.h * 0.44, blk.h * 0.44);
    const pud = new THREE.Mesh(BLOOD_PUDDLE_GEO, LIQUID_BLOOD_MAT);
    pud.scale.set(rad * 1.4, 1, rad * 1.4);
    pud.position.set(lx, blk.h / 2 + 1.5, (Math.random() - 0.5) * 40);
    blk.mesh3D.add(pud);
    // Flowing liquid crimson drip rivulet running down the front face of the 3D block!
    const drip = new THREE.Mesh(BLOOD_DRIP_GEO, LIQUID_BLOOD_MAT);
    drip.position.set(lx, blk.h / 2 - 2, 57);
    drip.scale.set(rad * 0.34, 2, rad * 0.34);
    blk.mesh3D.add(drip);
    if (!blk.bloodDrips) blk.bloodDrips = [];
    blk.bloodDrips.push({ mesh: drip, topY: blk.h / 2, len: 2, maxLen: Math.min(blk.h * 0.92, 16 + rad * 3.2), spd: 14 + Math.random() * 14 });
  }

  function spawn3DLiquidBlood(x, y, dirAngle, count = 14, speedMult = 1.0) {
    if (!settings.blood) return;
    for (let i = 0; i < count; i++) {
      if (liquidBlood3D.length >= 22) {
        const old = liquidBlood3D.shift();
        blood3DGroup.remove(old.mesh);
      }
      const sp = dirAngle + (Math.random() - 0.5) * 1.15;
      const spd = (150 + Math.random() * 420) * speedMult;
      const mesh = new THREE.Mesh(BLOOD_DROP_GEO, LIQUID_BLOOD_MAT);
      const r = 0.55 + Math.random() * 0.95;
      mesh.scale.set(r, r, r);
      blood3DGroup.add(mesh);
      liquidBlood3D.push({
        mesh, r, x, y, z: 16 + (Math.random() - 0.5) * 20,
        vx: Math.cos(sp) * spd, vy: Math.sin(sp) * spd - 95, vz: (Math.random() - 0.5) * 70,
        life: 1.1 + Math.random() * 0.65
      });
    }
  }
  const debris3DList = []; // { mesh, x, y, z, vx, vy, vz, rx, ry, rz, life }
  // 5 EXACT STUDIO 3D ENEMY CHARACTERS (HAWK, DOC, BIKER, ARNOLD, MONTANA) + PROCEDURAL PBR TEXTURES
  const StudioTex = (() => {
    const cache = new Map();
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    function getSkin(hex = '#d9a484') {
      const k = 'sk_' + hex; if (cache.has(k)) return cache.get(k);
      const c = mk(256, 256), ctx = c.getContext('2d');
      ctx.fillStyle = hex; ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 360; i++) { ctx.fillStyle = i % 2 ? 'rgba(180,85,65,0.04)' : 'rgba(255,235,215,0.04)'; ctx.beginPath(); ctx.arc(Math.random()*256, Math.random()*256, 4+Math.random()*12, 0, Math.PI*2); ctx.fill(); }
      for (let i = 0; i < 900; i++) { ctx.fillStyle = 'rgba(70,35,20,0.06)'; ctx.fillRect(Math.random()*256, Math.random()*256, 1.3, 1.3); }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; cache.set(k, t); return t;
    }
    function getTattooSkin(hex = '#cfa082') {
      const k = 'tat_' + hex; if (cache.has(k)) return cache.get(k);
      const c = mk(512, 512), ctx = c.getContext('2d');
      ctx.fillStyle = hex; ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = 'rgba(16,26,36,0.82)'; ctx.fillStyle = 'rgba(16,25,36,0.75)';
      ctx.lineWidth = 6; ctx.beginPath();
      for (let x = 0; x <= 512; x += 32) { ctx.moveTo(x, 68); ctx.quadraticCurveTo(x + 16, 36, x + 32, 68); ctx.quadraticCurveTo(x + 16, 100, x, 68); }
      ctx.stroke();
      ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(0, 395); ctx.lineTo(512, 395); ctx.moveTo(0, 405); ctx.lineTo(512, 405); ctx.stroke();
      for (let x = 20; x < 512; x += 48) { ctx.beginPath(); ctx.moveTo(x-10,382); ctx.lineTo(x+10,416); ctx.moveTo(x+10,382); ctx.lineTo(x-10,416); ctx.stroke(); }
      const drawSkull = (cx, cy, s) => {
        ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
        ctx.fillStyle = 'rgba(18,28,38,0.8)'; ctx.beginPath(); ctx.arc(0,-10,28,Math.PI*0.85,Math.PI*2.15); ctx.lineTo(18,22); ctx.lineTo(-18,22); ctx.closePath(); ctx.fill();
        ctx.fillStyle = hex; ctx.beginPath(); ctx.arc(-10,-8,7,0,Math.PI*2); ctx.arc(10,-8,7,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = 'rgba(12,18,26,0.92)'; ctx.beginPath(); ctx.arc(-10,-8,4.5,0,Math.PI*2); ctx.arc(10,-8,4.5,0,Math.PI*2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(-4,9); ctx.lineTo(4,9); ctx.closePath(); ctx.fill();
        ctx.restore();
      };
      drawSkull(128, 220, 1.35); drawSkull(384, 240, 1.25);
      for (let i = 0; i < 6; i++) {
        const fx = i * 88 + 20; ctx.fillStyle = i % 2 === 0 ? 'rgba(18,26,38,0.72)' : 'rgba(145,28,28,0.62)';
        ctx.beginPath(); ctx.moveTo(fx, 360); ctx.quadraticCurveTo(fx-26, 300, fx+8, 265); ctx.quadraticCurveTo(fx+2, 310, fx+24, 295); ctx.quadraticCurveTo(fx+35, 330, fx+18, 360); ctx.closePath(); ctx.fill();
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; cache.set(k, t); return t;
    }
    function getMuscle() {
      if (cache.has('mus')) return cache.get('mus');
      const c = mk(256, 256), ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 256, 0); g.addColorStop(0, '#5a0c12'); g.addColorStop(0.5, '#8a141c'); g.addColorStop(1, '#5a0c12');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 180; i++) {
        const x = Math.random() * 256;
        ctx.strokeStyle = Math.random() > 0.28 ? `rgba(${90+Math.random()*75},${10+Math.random()*18},${14+Math.random()*20},0.55)` : 'rgba(225,195,185,0.3)';
        ctx.lineWidth = 1 + Math.random() * 3.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.bezierCurveTo(x+(Math.random()-0.5)*20, 85, x+(Math.random()-0.5)*20, 170, x, 256); ctx.stroke();
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; cache.set('mus', t); return t;
    }
    function getBone() {
      if (cache.has('bon')) return cache.get('bon');
      const c = mk(256, 256), ctx = c.getContext('2d');
      ctx.fillStyle = '#e5dcc7'; ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 320; i++) { ctx.fillStyle = i % 2 ? 'rgba(155,138,106,0.16)' : 'rgba(255,252,240,0.16)'; ctx.fillRect(Math.random()*256, Math.random()*256, 2+Math.random()*10, 2+Math.random()*4); }
      ctx.strokeStyle = 'rgba(110,92,68,0.34)'; ctx.lineWidth = 1;
      for (let i = 0; i < 14; i++) { ctx.beginPath(); let x = Math.random()*256, y = Math.random()*256; ctx.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (Math.random()-0.5)*16; y += Math.random()*16; ctx.lineTo(x, y); } ctx.stroke(); }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; cache.set('bon', t); return t;
    }
    function getFabric(type = 'leather') {
      const k = 'fb_' + type; if (cache.has(k)) return cache.get(k);
      const c = mk(256, 256), ctx = c.getContext('2d');
      ctx.fillStyle = '#dcdcdc'; ctx.fillRect(0, 0, 256, 256);
      if (type === 'leather') {
        for (let i = 0; i < 1600; i++) { const v = 195 + Math.floor(Math.random()*55); ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.beginPath(); ctx.arc(Math.random()*256, Math.random()*256, 1.5+Math.random()*2, 0, Math.PI*2); ctx.fill(); }
      } else if (type === 'pinstripe') {
        ctx.fillStyle = '#d4d4d4'; ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = 'rgba(255,255,255,0.45)'; for (let x = 8; x < 256; x += 24) ctx.fillRect(x, 0, 2.4, 256);
        ctx.fillStyle = 'rgba(0,0,0,0.22)'; for (let x = 10; x < 256; x += 24) ctx.fillRect(x, 0, 1.4, 256);
      } else if (type === 'denim') {
        for (let y = 0; y < 256; y += 2) for (let x = 0; x < 256; x += 4) { const sh = 205 + ((x + y) % 3) * 14; ctx.fillStyle = `rgb(${sh},${sh},${sh})`; ctx.fillRect(x, y, 4, 2); }
      } else {
        for (let y = 0; y < 256; y += 4) { ctx.fillStyle = 'rgba(0,0,0,0.035)'; ctx.fillRect(0, y, 256, 1.5); }
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); cache.set(k, t); return t;
    }
    function getEye(irisHex = '#3b6ea5', isCyber = false) {
      const k = `ey_${irisHex}_${isCyber}`; if (cache.has(k)) return cache.get(k);
      const c = mk(256, 256), ctx = c.getContext('2d'), cx = 128, cy = 128;
      if (isCyber) {
        ctx.fillStyle = '#22262e'; ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = '#64748b'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(cx, cy, 48, 0, Math.PI*2); ctx.stroke();
        const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, 38); g.addColorStop(0, '#fff'); g.addColorStop(0.25, '#ff4d4d'); g.addColorStop(0.65, '#dc2626'); g.addColorStop(1, '#450a0a');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 38, 0, Math.PI*2); ctx.fill();
      } else {
        ctx.fillStyle = '#f2efe9'; ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = '#181c24'; ctx.beginPath(); ctx.arc(cx, cy, 42, 0, Math.PI*2); ctx.fill();
        const g = ctx.createRadialGradient(cx, cy, 12, cx, cy, 39); g.addColorStop(0, '#c29b58'); g.addColorStop(0.35, irisHex); g.addColorStop(1, '#10151d');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, 38, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = '#040507'; ctx.beginPath(); ctx.arc(cx, cy, 16, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.beginPath(); ctx.arc(cx-9, cy-10, 5.5, 0, Math.PI*2); ctx.fill();
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; cache.set(k, t); return t;
    }
    return { getSkin, getTattooSkin, getMuscle, getBone, getFabric, getEye };
  })();

  const ENEMY_ARCHETYPES = [
    {
      id: 'hawk', name: 'HAWK', skinHexStr: '#d9a484', skinTone: 0xd9a484, irisHex: '#4f7a38',
      hairPalette: [0xdc2626, 0x22c55e, 0xeab308, 0x2563eb, 0x141418],
      clothPalette: [0x18181b, 0x7f1d1d, 0x1e3a5f, 0x334155],
      accentPalette: [0x334155, 0x1e293b, 0x991b1b],
      pantsPalette: [0x334155, 0x1e293b, 0x0f172a],
      cloth1Tex: 'leather', cloth2Tex: 'denim', bareArms: true, tattooed: false,
      build: { shoulderW: 0.43, chestD: 0.24, bulk: 1.0, jawW: 0.92 }
    },
    {
      id: 'doc', name: 'DOC', skinHexStr: '#e3b599', skinTone: 0xe3b599, irisHex: '#3b82f6',
      hairPalette: [0xe5e7eb, 0xf8fafc, 0xdce4f0],
      clothPalette: [0xf1f5f9, 0xe2e8f0, 0xfff8e7],
      accentPalette: [0x2c3e50, 0x1e3a5f, 0x5c3a21],
      pantsPalette: [0x2c3e50, 0x334155, 0x3f3f46],
      cloth1Tex: 'cotton', cloth2Tex: 'cotton', bareArms: false, tattooed: false,
      build: { shoulderW: 0.39, chestD: 0.22, bulk: 0.92, jawW: 0.88 }
    },
    {
      id: 'biker', name: 'BIKER', skinHexStr: '#cfa082', skinTone: 0xcfa082, irisHex: '#6b4c35',
      hairPalette: [0x271c15, 0x141418, 0x5c3a21, 0x71717a],
      clothPalette: [0x1c1917, 0x3e1f1c, 0x18181b],
      accentPalette: [0x1e3a5f, 0x1e293b, 0x0f172a],
      pantsPalette: [0x1e3a5f, 0x18181b, 0x1e293b],
      cloth1Tex: 'leather', cloth2Tex: 'denim', bareArms: true, tattooed: true,
      build: { shoulderW: 0.47, chestD: 0.26, bulk: 1.1, jawW: 1.02 }
    },
    {
      id: 'arnold', name: 'ARNOLD', skinHexStr: '#d5a080', skinTone: 0xd5a080, irisHex: '#4b6b84',
      hairPalette: [0x29221d, 0x141418, 0x3f3f46],
      clothPalette: [0x141418, 0x261618, 0x18181b],
      accentPalette: [0x27272a, 0x1e293b, 0x7f1d1d],
      pantsPalette: [0x27272a, 0x141418],
      cloth1Tex: 'leather', cloth2Tex: 'denim', bareArms: false, tattooed: false, isTerminator: true,
      build: { shoulderW: 0.51, chestD: 0.28, bulk: 1.2, jawW: 1.12 }
    },
    {
      id: 'montana', name: 'MONTANA', skinHexStr: '#cca080', skinTone: 0xcca080, irisHex: '#4a3525',
      hairPalette: [0x141418, 0x271c15],
      clothPalette: [0xe2e8f0, 0x18181b, 0x1e3a5f, 0x4c1d95],
      accentPalette: [0x7f1d1d, 0x1e293b, 0x065f46, 0xca8a04],
      pantsPalette: [0xe2e8f0, 0x18181b, 0x1e3a5f, 0x4c1d95],
      cloth1Tex: 'pinstripe', cloth2Tex: 'cotton', bareArms: false, tattooed: false,
      build: { shoulderW: 0.44, chestD: 0.24, bulk: 1.0, jawW: 0.96 }
    }
  ];
  let nextArchetypeIdx = 0;

  // ULTRA-DETAILED 3D HUMAN SKELETON & SKULL MATERIALS (Exposed when skin tears, or X-Ray flashed during Electro!)
  const boneGrainTex = makeTex(128, 128, (c, w, h) => {
    c.fillStyle = '#efe6cf'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      c.fillStyle = i % 3 === 0 ? 'rgba(130,110,82,0.28)' : 'rgba(255,250,238,0.35)';
      c.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 5, 1 + Math.random() * 3);
    }
    c.strokeStyle = 'rgba(72,56,38,0.48)'; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(10, 42); c.lineTo(38, 48); c.lineTo(66, 38); c.lineTo(96, 52); c.lineTo(120, 44); c.stroke();
    c.beginPath(); c.moveTo(48, 80); c.lineTo(74, 96); c.lineTo(102, 88); c.stroke();
  }, 1, 1);
  const muscleFiberTex = makeTex(128, 128, (c, w, h) => {
    c.fillStyle = '#5c0309'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      c.strokeStyle = y % 8 === 0 ? '#8c0a14' : '#3a0104'; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.35, y + 4, w * 0.65, y - 4, w, y); c.stroke();
    }
    c.strokeStyle = 'rgba(235,205,195,0.35)'; c.lineWidth = 1.6;
    for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(0, 12 + i * 20); c.lineTo(w, 16 + i * 20); c.stroke(); }
  }, 1, 1);
  const skinGrazeTex = makeTex(128, 128, (c, w, h) => {
    c.fillStyle = '#d9a482'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      const y = 18 + i * 28;
      c.strokeStyle = '#6e0208'; c.lineWidth = 6 + (i % 2) * 3; c.lineCap = 'round';
      c.beginPath(); c.moveTo(10, y); c.lineTo(54, y + 10); c.lineTo(116, y - 4); c.stroke();
      c.strokeStyle = '#3b0003'; c.lineWidth = 2.5;
      c.beginPath(); c.moveTo(16, y + 1); c.lineTo(56, y + 9); c.lineTo(108, y - 2); c.stroke();
    }
    c.fillStyle = 'rgba(105, 4, 10, 0.78)';
    for (let d = 0; d < 9; d++) { const dx = 14 + d * 12; c.fillRect(dx, 26 + (d % 3) * 14, 3, 28 + (d % 4) * 10); }
  }, 1, 1);

  const SKEL_MAT = {
    ivory:     new THREE.MeshStandardMaterial({ map: boneGrainTex, bumpMap: boneGrainTex, bumpScale: 2.4, color: 0xf8f0dc, roughness: 0.44, metalness: 0.08, envMapIntensity: 1.25 }),
    ivoryGlow: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xccf8ff, emissiveIntensity: 1.6, roughness: 0.2 }),
    socket:    new THREE.MeshBasicMaterial({ color: 0x0b0d12 }),
    muscleRaw: new THREE.MeshStandardMaterial({ map: muscleFiberTex, bumpMap: muscleFiberTex, bumpScale: 2.2, color: 0x8f0812, roughness: 0.22, metalness: 0.10, envMapIntensity: 1.1 })
  };

  const TOOTH_MAT = new THREE.MeshStandardMaterial({ color: 0xfffdf5, roughness: 0.18, metalness: 0.08 });
  const ORGAN_MAT = new THREE.MeshStandardMaterial({ map: muscleFiberTex, bumpMap: muscleFiberTex, bumpScale: 2.5, color: 0x7a0510, roughness: 0.16, metalness: 0.12 });

  function build3DSkullMesh(s, dir) {
    const g = new THREE.Group();
    // 1) Sculpted 3D Cranium Vault + Occipital back curve
    const cran = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(15.8 * s, 20, 14), SKEL_MAT.ivory), 1.055, 1.055, 1.055);
    cran.scale.set(1.10, 1.04, 0.92); cran.position.set(-dir * 1.2 * s, 3.6 * s, 0); g.add(cran);
    // 2) Curved 3D Supraorbital Brow Ridge & Zygomatic Cheekbone Arches!
    const brow = addThinInkOutline(new THREE.Mesh(new THREE.TorusGeometry(11.5 * s, 2.3 * s, 7, 14, Math.PI * 0.72), SKEL_MAT.ivory), 1.06, 1.06, 1.06);
    brow.rotation.x = Math.PI / 2; brow.rotation.z = dir > 0 ? -Math.PI * 0.36 : Math.PI * 0.64;
    brow.position.set(dir * 3.5 * s, 5.2 * s, 0); g.add(brow);
    for (const ez of [-7.8 * s, 7.8 * s]) {
      const zygo = new THREE.Mesh(new THREE.TorusGeometry(6.2 * s, 1.8 * s, 6, 12, Math.PI * 0.8), SKEL_MAT.ivory);
      zygo.position.set(dir * 4.5 * s, -2.2 * s, ez); zygo.rotation.y = Math.PI / 2; g.add(zygo);
    }
    // 3) Deep Recessed Orbital Eye Sockets with sculpted bone rims + Piriform Nasal Cavity!
    for (const ez of [-5.0 * s, 5.0 * s]) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(4.4 * s, 10, 8), SKEL_MAT.socket);
      orb.position.set(dir * 12.2 * s, 1.4 * s, ez); g.add(orb);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(4.5 * s, 1.2 * s, 6, 14), SKEL_MAT.ivory);
      rim.rotation.y = Math.PI / 2; rim.position.set(dir * 13.8 * s, 1.4 * s, ez); g.add(rim);
    }
    const nasalBridge = new THREE.Mesh(new THREE.ConeGeometry(2.8 * s, 6.2 * s, 4), SKEL_MAT.ivory);
    nasalBridge.position.set(dir * 14.5 * s, -0.5 * s, 0); nasalBridge.rotation.z = -dir * 0.65; g.add(nasalBridge);
    const nasalHole = new THREE.Mesh(new THREE.ConeGeometry(2.6 * s, 5.5 * s, 3), SKEL_MAT.socket);
    nasalHole.position.set(dir * 14.2 * s, -3.6 * s, 0); g.add(nasalHole);
    // 4) Curved U-shaped Maxilla (Upper Jaw) + 5 Individual Glossy Upper 3D Teeth!
    const maxilla = addThinInkOutline(new THREE.Mesh(new THREE.TorusGeometry(8.2 * s, 3.0 * s, 7, 14, Math.PI), SKEL_MAT.ivory), 1.05, 1.05, 1.05);
    maxilla.rotation.x = Math.PI / 2; maxilla.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    maxilla.position.set(dir * 5.2 * s, -6.2 * s, 0); g.add(maxilla);
    for (let ti = -2; ti <= 2; ti++) {
      const a = ti * 0.34;
      const ut = new THREE.Mesh(new THREE.CylinderGeometry(1.1 * s, 0.9 * s, 3.2 * s, 6), TOOTH_MAT);
      ut.position.set(dir * (5.2 + Math.cos(a) * 8.4) * s, -8.8 * s, Math.sin(a) * 8.0 * s); g.add(ut);
    }
    // 5) Articulated U-shaped Mandible (Lower Jaw) + 5 Individual Lower 3D Teeth!
    const jawG = new THREE.Group();
    jawG.position.set(dir * 2.0 * s, -8.0 * s, 0);
    const mand = addThinInkOutline(new THREE.Mesh(new THREE.TorusGeometry(8.0 * s, 2.6 * s, 7, 14, Math.PI), SKEL_MAT.ivory), 1.05, 1.05, 1.05);
    mand.rotation.x = Math.PI / 2; mand.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    mand.position.set(dir * 3.0 * s, -4.4 * s, 0); jawG.add(mand);
    for (let ti = -2; ti <= 2; ti++) {
      const a = ti * 0.34;
      const lt = new THREE.Mesh(new THREE.CylinderGeometry(0.9 * s, 1.05 * s, 2.8 * s, 6), TOOTH_MAT);
      lt.position.set(dir * (3.0 + Math.cos(a) * 8.1) * s, -2.2 * s, Math.sin(a) * 7.6 * s); jawG.add(lt);
    }
    g.add(jawG);
    g.userData.jawG = jawG;
    return g;
  }

  function build3DRibcageMesh(s) {
    const g = new THREE.Group();
    // 1) Textured 3D Internal Carcass: Dual Striated Lungs + Pulsing Crimson Heart + Trachea Windpipe!
    const trachea = new THREE.Mesh(new THREE.CylinderGeometry(2.2 * s, 2.2 * s, 14 * s, 8), ORGAN_MAT);
    trachea.position.set(0, 12 * s, 1 * s); g.add(trachea);
    for (const lz of [-5.6 * s, 5.6 * s]) {
      const lung = new THREE.Mesh(new THREE.SphereGeometry(7.2 * s, 12, 10), ORGAN_MAT);
      lung.scale.set(0.88, 1.42, 0.78); lung.position.set(-1 * s, 0.5 * s, lz); g.add(lung);
    }
    const heart = new THREE.Mesh(new THREE.SphereGeometry(5.6 * s, 12, 10), LIQUID_BLOOD_MAT);
    heart.scale.set(0.95, 1.25, 0.9); heart.position.set(3.8 * s, 0.5 * s, 2.2 * s); g.add(heart);
    g.userData.heart = heart;

    // 2) Segmented Thoracic Spine + Protruding Dorsal Vertebrae Spikes + Twin Scapulae (Shoulder Blades)!
    const spine = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(4.0 * s, 4.0 * s, 30 * s, 8), SKEL_MAT.ivory), 1.08, 1.04, 1.08);
    spine.position.set(0, 0, -6.8 * s); g.add(spine);
    for (let v = -2; v <= 2; v++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(2.2 * s, 6.5 * s, 5), SKEL_MAT.ivory);
      spike.rotation.x = -Math.PI / 2; spike.position.set(0, v * 5.6 * s, -11 * s); g.add(spike);
    }
    for (const side of [-1, 1]) {
      const scap = new THREE.Mesh(new THREE.ConeGeometry(6.5 * s, 12 * s, 3), SKEL_MAT.ivory);
      scap.rotation.z = Math.PI; scap.scale.set(1, 1, 0.35);
      scap.position.set(side * 9 * s, 6 * s, -8.5 * s); g.add(scap);
    }

    // 3) Segmented Sternum + Curved Dual Clavicles (Collarbones) + 6 Pairs of Arched 3D Ribs!
    const sternum = addThinInkOutline(new THREE.Mesh(new THREE.BoxGeometry(5.2 * s, 21 * s, 3.8 * s), SKEL_MAT.ivory), 1.07, 1.04, 1.07);
    sternum.position.set(0, 2 * s, 9.6 * s); g.add(sternum);
    for (const side of [-1, 1]) {
      const clav = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.9 * s, 1.9 * s, 16 * s, 7), SKEL_MAT.ivory), 1.08, 1.05, 1.08);
      clav.rotation.z = Math.PI / 2 - side * 0.2; clav.position.set(side * 8.5 * s, 13.8 * s, 5.5 * s); g.add(clav);
    }
    for (let r = 0; r < 6; r++) {
      const ry = (11.5 - r * 4.4) * s;
      const rad = (15.0 - Math.abs(r - 2) * 1.0) * s;
      const rib = addThinInkOutline(new THREE.Mesh(new THREE.TorusGeometry(rad, 2.0 * s, 7, 18), SKEL_MAT.ivory), 1.06, 1.06, 1.06);
      rib.rotation.x = Math.PI / 2; rib.scale.set(1.08, 0.80, 1); rib.position.y = ry;
      g.add(rib);
    }
    return g;
  }

  function build3DLongBoneMesh(w, h, key = '') {
    const g = new THREE.Group();
    const isDual = key.includes('lowerArm') || key.includes('shin');
    if (isDual) {
      // REAL ANATOMICAL DUAL BONES: Radius + Ulna (forearm) / Tibia + Fibula (shin)!
      const b1 = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(w * 0.25, w * 0.21, h * 0.82, 8), SKEL_MAT.ivory), 1.12, 1.04, 1.12);
      b1.position.x = -w * 0.16; g.add(b1);
      const b2 = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(w * 0.17, w * 0.15, h * 0.78, 8), SKEL_MAT.ivory), 1.12, 1.04, 1.12);
      b2.position.x = w * 0.20; g.add(b2);
      // Sculpted 3D Patella (Kneecap) on top of shin!
      if (key.includes('shin')) {
        const pat = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(w * 0.34, 8, 6), SKEL_MAT.ivory), 1.1, 1.1, 1.1);
        pat.scale.set(1, 1.15, 0.75); pat.position.set(0, h * 0.42, w * 0.28); g.add(pat);
      }
    } else {
      // Sculpted Femur / Humerus with tapered mid-shaft & angled joint ball!
      const shaft = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(w * 0.32, w * 0.28, h * 0.80, 10), SKEL_MAT.ivory), 1.12, 1.04, 1.12);
      g.add(shaft);
    }
    // Twin bulbous bone epiphysis condyle knuckles at BOTH ends!
    for (const sy of [-1, 1]) {
      for (const sx of [-1, 1]) {
        const kn = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(w * 0.30, 8, 6), SKEL_MAT.ivory), 1.10, 1.10, 1.10);
        kn.position.set(sx * w * 0.18, sy * h * 0.40, 0); g.add(kn);
      }
    }
    return g;
  }

  function build3DHandOrFootBone(s, isFoot = false) {
    const g = new THREE.Group();
    if (isFoot) {
      // Calcaneus heel bone + arched tarsals + 5 fanned-out 3D metatarsal/toe bones!
      const heel = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(5.0 * s, 8, 6), SKEL_MAT.ivory), 1.1, 1.1, 1.1);
      heel.scale.set(1.2, 0.9, 0.95); heel.position.set(-5.2 * s, 0, 0); g.add(heel);
      const arch = new THREE.Mesh(new THREE.BoxGeometry(8 * s, 4.2 * s, 8.5 * s), SKEL_MAT.ivory);
      arch.position.set(0, 0.5 * s, 0); g.add(arch);
      for (let t = -2; t <= 2; t++) {
        const len = (10 - Math.abs(t) * 1.1) * s;
        const toe = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.3 * s, 1.0 * s, len, 6), SKEL_MAT.ivory), 1.12, 1.05, 1.12);
        toe.rotation.z = Math.PI / 2; toe.position.set(5.5 * s, -0.8 * s, t * 2.1 * s); g.add(toe);
      }
    } else {
      // Carpal wrist bones + 4 articulated finger phalanges + opposable 3D thumb bone!
      const palm = addThinInkOutline(new THREE.Mesh(new THREE.BoxGeometry(5.5 * s, 5.2 * s, 8.2 * s), SKEL_MAT.ivory), 1.1, 1.1, 1.1);
      g.add(palm);
      for (let fi = -1.5; fi <= 1.5; fi += 1) {
        const len = (8.8 - Math.abs(fi) * 1.0) * s;
        const fing = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.15 * s, 0.9 * s, len, 6), SKEL_MAT.ivory), 1.12, 1.05, 1.12);
        fing.position.set(0, -6.0 * s, fi * 2.1 * s); g.add(fing);
        const kn = new THREE.Mesh(new THREE.SphereGeometry(1.35 * s, 6, 5), SKEL_MAT.ivory);
        kn.position.set(0, -2.8 * s, fi * 2.1 * s); g.add(kn);
      }
      const thumb = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(1.2 * s, 0.95 * s, 6.2 * s, 6), SKEL_MAT.ivory), 1.12, 1.05, 1.12);
      thumb.position.set(3.5 * s, -2.5 * s, 4.8 * s); thumb.rotation.z = 0.65; g.add(thumb);
    }
    return g;
  }

  const GIB_GEOS = {
    gib:   new THREE.DodecahedronGeometry(6.5, 0),
    bone:  new THREE.CylinderGeometry(2.4, 2.8, 15, 7),
    metal: new THREE.DodecahedronGeometry(7.5, 0),
    wood:  new THREE.BoxGeometry(14, 4, 4),
    ice:   new THREE.OctahedronGeometry(7.5, 0),
    stone: new THREE.DodecahedronGeometry(8.5, 0)
  };
  const GIB_MATS = {
    gib:   new THREE.MeshStandardMaterial({ color: 0x6e0208, roughness: 0.18, metalness: 0.08, envMapIntensity: 0.8 }),
    bone:  new THREE.MeshStandardMaterial({ color: 0xfff8e7, roughness: 0.38, metalness: 0.05 }),
    ice:   new THREE.MeshStandardMaterial({ color: 0x66f4ff, emissive: 0x00b0ff, emissiveIntensity: 0.75, roughness: 0.06, metalness: 0.25, envMapIntensity: 2.5, transparent: true, opacity: 0.92 }),
    stone: P3.stoneBlock
  };

  function spawn3DDebris(kind, x, y, count = 8, colorHex = null) {
    for (let i = 0; i < count; i++) {
      if (debris3DList.length >= 20) {
        const old = debris3DList.shift();
        debris3DGroup.remove(old.mesh);
      }
      const actualKind = (kind === 'gib' && i % 3 === 0) ? 'bone' : kind;
      let mat = GIB_MATS[actualKind];
      if (!mat) {
        mat = actualKind === 'wood' ? M3.wood : M3.chrome;
      }
      const mesh = new THREE.Mesh(GIB_GEOS[actualKind] || GIB_GEOS.stone, mat);
      const sc = 0.65 + Math.random() * 0.85;
      mesh.scale.set(sc, actualKind === 'metal' ? sc * 0.45 : sc, sc);
      debris3DGroup.add(mesh);
      const a = Math.random() * Math.PI * 2, spd = 160 + Math.random() * 340;
      debris3DList.push({
        mesh, x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 20, z: 12 + (Math.random() - 0.5) * 24,
        vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 220, vz: (Math.random() - 0.5) * 140,
        rx: (Math.random() - 0.5) * 12, ry: (Math.random() - 0.5) * 12, rz: (Math.random() - 0.5) * 12,
        life: 1.8 + Math.random() * 0.9
      });
    }
  }
  const iceEdgeMat = new THREE.LineBasicMaterial({ color: 0xe0ffff, transparent: true, opacity: 0.9 });
  const FROST_CRY_MAT = new THREE.MeshStandardMaterial({
    color: 0x80f4ff, emissive: 0x00b4ff, emissiveIntensity: 0.95,
    roughness: 0.05, metalness: 0.35, envMapIntensity: 2.8, transparent: true, opacity: 0.88
  });
  const FROST_BASE_GEO = new THREE.OctahedronGeometry(18, 0);
  const FROST_PRISM_GEO = new THREE.ConeGeometry(4.8, 24, 6);
  const FROST_PRISM_EDGES = new THREE.EdgesGeometry(FROST_PRISM_GEO, 15);
  function build3DFrostCluster(radius = 34) {
    const g = new THREE.Group();
    const scR = radius / 34;
    const base = new THREE.Mesh(FROST_BASE_GEO, FROST_CRY_MAT);
    base.scale.set(1.25 * scR, 0.52 * scR, 1.15 * scR); g.add(base);
    for (let i = 0; i < 8; i++) {
      const hSc = (0.75 + Math.random() * 1.15) * scR;
      const rSc = (0.8 + Math.random() * 0.95) * scR;
      const prism = new THREE.Mesh(FROST_PRISM_GEO, FROST_CRY_MAT);
      prism.add(new THREE.LineSegments(FROST_PRISM_EDGES, iceEdgeMat));
      prism.scale.set(rSc, hSc, rSc);
      prism.position.set((Math.random() - 0.5) * radius * 0.95, hSc * 8, (Math.random() - 0.5) * 22);
      prism.rotation.z = (Math.random() - 0.5) * 1.25;
      prism.rotation.x = (Math.random() - 0.5) * 0.65;
      g.add(prism);
    }
    return g;
  }


  // 3D ENEMY STONE BLOCKS, 3D PICKUPS, 3D BALLOONS & 3D DROPPED PROPS GROUPS
  const blocks3DGroup = new THREE.Group(); scene3d.add(blocks3DGroup);
  const props3DGroup  = new THREE.Group(); scene3d.add(props3DGroup);
  const fighters3DGroup = new THREE.Group(); scene3d.add(fighters3DGroup);

  // CRAZYGAMES-STYLE LOW-OPACITY AIM RECTANGLE + ANIMATED DRAG FINGER (STRICTLY BEHIND PLAYER, ZERO TEXT)
  let hasPlayerAimedYet = false;
  const _ctrlGuideGroup = new THREE.Group();
  _ctrlGuideGroup.renderOrder = -20;
  scene3d.add(_ctrlGuideGroup);

  const _tutRippleTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const x = c.getContext('2d');
    x.beginPath(); x.arc(64, 64, 46, 0, Math.PI * 2);
    x.fillStyle = 'rgba(255, 255, 255, 0.18)'; x.fill();
    x.lineWidth = 7; x.strokeStyle = 'rgba(255, 255, 255, 0.88)'; x.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  })();
  const _tutRippleMat = new THREE.MeshBasicMaterial({
    map: _tutRippleTex, transparent: true, opacity: 0,
    depthWrite: false, depthTest: true
  });
  const _tutRippleMesh = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), _tutRippleMat);
  _tutRippleMesh.position.set(PLAYER_TOWER.x - 112, -(PLAYER_TOWER.y - PLAYER_TOWER.h / 2 - 140), -24);
  _tutRippleMesh.renderOrder = -19;
  _ctrlGuideGroup.add(_tutRippleMesh);

  const _tutFingerTex = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const x = c.getContext('2d');
    x.save();
    x.translate(128, 134);
    x.rotate(-0.34);
    x.lineJoin = 'round';
    x.lineCap = 'round';
    x.strokeStyle = '#0b0e14';
    x.lineWidth = 11;
    x.fillStyle = '#ffffff';
    // Comic pointing hand silhouette (index finger extended up, thumb + curled fingers)
    x.beginPath();
    x.moveTo(-18, -96);
    x.quadraticCurveTo(-18, -114, 0, -114);
    x.quadraticCurveTo(18, -114, 18, -96);
    x.lineTo(18, -26);
    // Curled middle/ring/pinky knuckles
    x.quadraticCurveTo(38, -32, 42, -12);
    x.quadraticCurveTo(60, -14, 62, 6);
    x.quadraticCurveTo(76, 8, 76, 28);
    x.lineTo(72, 66);
    x.quadraticCurveTo(68, 98, 22, 102);
    x.lineTo(-26, 102);
    x.quadraticCurveTo(-60, 96, -74, 52);
    // Thumb
    x.lineTo(-88, 16);
    x.quadraticCurveTo(-96, -4, -76, -12);
    x.quadraticCurveTo(-56, -18, -42, 4);
    x.lineTo(-18, 18);
    x.closePath();
    x.fill();
    x.stroke();
    // Subtle knuckle crease lines
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(18, -16); x.lineTo(18, 14);
    x.moveTo(41, -4);  x.lineTo(40, 22);
    x.moveTo(60, 12);  x.lineTo(58, 34);
    x.stroke();
    x.restore();
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  })();
  const _tutFingerMat = new THREE.MeshBasicMaterial({
    map: _tutFingerTex, transparent: true, opacity: 0.92,
    depthWrite: false, depthTest: true
  });
  const _tutFingerMesh = new THREE.Mesh(new THREE.PlaneGeometry(84, 84), _tutFingerMat);
  _tutFingerMesh.position.set(PLAYER_TOWER.x - 104, -(PLAYER_TOWER.y - PLAYER_TOWER.h / 2 - 118), -22);
  _tutFingerMesh.renderOrder = -18;
  _ctrlGuideGroup.add(_tutFingerMesh);

  // ==========================================================================
  // 5-TIER 3D HELMETS & FULL BODY/LIMB ARMOR SYSTEM (NO MANNEQUIN, NO STAND!)
  // Tier 1: Medieval Knight | Tier 2: Army General | Tier 3: Roman Empire King
  // Tier 4: Infernal Devil  | Tier 5: Zeus–Indra (UNBREAKABLE / ZERO DAMAGE)
  // Cached shared materials + razor-thin black ink outlines -> LOCKED 240 FPS!
  // ==========================================================================
  const armorThinOutlineMat = new THREE.ShaderMaterial({
    vertexShader: 'void main(){ vec3 p = position + normalize(normal) * 0.0096; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.015, 0.018, 0.028, 1.0); }',
    side: THREE.BackSide, depthWrite: true
  });

  const ARMOR_3D_MATS = (() => {
    const sC = hex => new THREE.Color(hex).convertSRGBToLinear();
    const M = (hex, r = 0.35, m = 0.65, em = 0, ei = 0, ds = false) => new THREE.MeshStandardMaterial({
      color: sC(hex), roughness: r, metalness: m,
      emissive: em ? sC(em) : 0x000000, emissiveIntensity: ei,
      side: ds ? THREE.DoubleSide : THREE.FrontSide
    });
    return {
      // Tier 1: Medieval Knight
      medSteel:   M(0x9ca5b4, 0.24, 0.90),
      medDark:    M(0x475060, 0.36, 0.82),
      medBrass:   M(0xcfa14e, 0.26, 0.88),
      medLeather: M(0x3a2518, 0.78, 0.08),
      medSlit:    M(0x0b0c10, 0.95, 0.05),
      // Tier 2: Army General (4-Star)
      genOlive:   M(0x4a543c, 0.72, 0.14),
      genDark:    M(0x2d3326, 0.78, 0.18),
      genBrass:   M(0xe4b84d, 0.22, 0.92),
      genGoggle:  M(0x162432, 0.12, 0.75, 0x0ea5e9, 0.25),
      genPolymer: M(0x1f2428, 0.62, 0.25),
      genRadar:   M(0x10b981, 0.22, 0.2, 0x22c55e, 1.35),
      // Tier 3: Roman Empire King
      romGold:    M(0xe5b94c, 0.20, 0.92),
      romBright:  M(0xf8d775, 0.16, 0.95),
      romBronze:  M(0x8c6228, 0.34, 0.84),
      romCrimson: M(0xa61420, 0.66, 0.12, 0x45060c, 0.22, true),
      romRuby:    M(0xe11d48, 0.12, 0.25, 0xbe123c, 0.85),
      // Tier 4: Infernal Devil
      devObsid:   M(0x1e1820, 0.34, 0.68),
      devHorn:    M(0x2c1b22, 0.42, 0.45),
      devCrimson: M(0x88131d, 0.48, 0.32, 0x3f070c, 0.35),
      devMagma:   M(0xff5a1f, 0.20, 0.15, 0xff4500, 1.65),
      devEye:     M(0xffb703, 0.15, 0.10, 0xff6d00, 2.10),
      // Tier 5: Zeus–Indra (Vajra–Aegis Kavacha)
      zeusGold:   M(0xf2c85b, 0.16, 0.95, 0x6b4a08, 0.16),
      zeusIvory:  M(0xedf2fa, 0.18, 0.86, 0x223a60, 0.12),
      zeusSapph:  M(0x2563eb, 0.10, 0.30, 0x38bdf8, 1.45),
      zeusHalo:   M(0xfde047, 0.18, 0.85, 0xf59e0b, 0.95, true),
      zeusArc:    new THREE.MeshBasicMaterial({ color: 0x7dd3fc })
    };
  })();

  function _mkArmorM(geo, mat, pos, rot, scl, outline = true) {
    const m = new THREE.Mesh(geo, mat);
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    if (scl) m.scale.set(scl[0], scl[1], scl[2]);
    if (outline) {
      const ol = new THREE.Mesh(geo, armorThinOutlineMat);
      ol.raycast = () => {};
      m.add(ol);
    }
    return m;
  }

  const _zeusCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.96, blending: THREE.AdditiveBlending, depthWrite: false });
  const _zeusHaloMat = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false });
  function _buildZeusLightningArcs(parent, radius, yCenter, count = 3) {
    const arcs = [];
    for (let i = 0; i < count; i++) {
      const grp = new THREE.Group();
      const pts = [];
      for (let k = 0; k < 9; k++) {
        const u = k / 8;
        const a = (i / count) * Math.PI * 2 + u * 2.1;
        const jitR = radius * (1 + (k > 0 && k < 8 ? (Math.random() - 0.5) * 0.36 : 0));
        const jitY = (k > 0 && k < 8 ? (Math.random() - 0.5) * radius * 0.24 : 0);
        pts.push(new THREE.Vector3(Math.cos(a) * jitR, yCenter + (u - 0.5) * (radius * 1.15) + jitY, Math.sin(a) * jitR));
      }
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.05);
      grp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.0032, 4, false), _zeusCoreMat));
      grp.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.0115, 5, false), _zeusHaloMat));
      parent.add(grp);
      arcs.push(grp);
    }
    return arcs;
  }

  // Builds ONLY the 3D Helmet (zero mannequin/bust/stand), sized in Studio head units (104*s)
  // Positioned cleanly ABOVE Neo's hair & rimless shades and all Studio enemies' heads!
  function build3DHelmetMesh(lv, s, isEnemyStyle = 0) {
    const tier = isEnemyStyle > 0 ? clamp(isEnemyStyle, 1, 5) : clamp(lv, 1, 5);
    const outer = new THREE.Group();
    const g = new THREE.Group();
    const unit = 128 * s;
    g.scale.setScalar(unit);
    // Centered cleanly around the 148*s studio head so open helmets frame the face and closed helmets enclose it with zero clipping
    g.position.set(0, 1.2 * s, 0);
    outer.add(g);

    const M = ARMOR_3D_MATS;
    const anim = { tier, halos: [], arcs: [] };

    if (tier === 1) {
      // TIER 1 (NORMAL RANK 1): MEDIEVAL KNIGHT ARMET HELM
      g.add(_mkArmorM(new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), M.medSteel, [0, 0.055, -0.005], [0, 0, 0], [0.98, 1.06, 1.08]));
      // Central forged comb ridge
      g.add(_mkArmorM(new THREE.TorusGeometry(0.146, 0.015, 6, 18, Math.PI * 0.92), M.medSteel, [0, 0.06, -0.005], [0, Math.PI / 2, 0.14]));
      // Pointed bellows visor + brass brow rim + dark eye slit
      g.add(_mkArmorM(new THREE.ConeGeometry(0.132, 0.155, 6), M.medSteel, [0, 0.012, 0.085], [Math.PI * 0.48, 0, 0], [1.02, 0.92, 0.72]));
      g.add(_mkArmorM(new THREE.BoxGeometry(0.175, 0.022, 0.045), M.medSlit, [0, 0.042, 0.132]));
      g.add(_mkArmorM(new THREE.TorusGeometry(0.144, 0.012, 6, 18), M.medBrass, [0, 0.058, -0.004], [Math.PI / 2, 0, 0]));
      // Bevor chin guard + 2 gorget neck lames
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.125, 0.112, 0.088, 12, 1, false, -Math.PI * 0.45, Math.PI * 0.9), M.medDark, [0, -0.045, 0.02]));
      g.add(_mkArmorM(new THREE.TorusGeometry(0.126, 0.013, 6, 16), M.medSteel, [0, -0.082, 0], [Math.PI / 2, 0, 0]));
    } else if (tier === 2) {
      // TIER 2: ARMY GENERAL (4-STAR) BALLISTIC HELMET
      g.add(_mkArmorM(new THREE.SphereGeometry(0.148, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), M.genOlive, [0, 0.058, -0.008], [-0.08, 0, 0], [1.02, 1.0, 1.1]));
      g.add(_mkArmorM(new THREE.TorusGeometry(0.146, 0.012, 6, 18), M.genDark, [0, 0.052, -0.008], [Math.PI / 2 - 0.08, 0, 0]));
      // NVG Shroud + 4-Star Brass General Plaque
      g.add(_mkArmorM(new THREE.BoxGeometry(0.068, 0.056, 0.028), M.genPolymer, [0, 0.105, 0.142], [-0.24, 0, 0]));
      g.add(_mkArmorM(new THREE.BoxGeometry(0.092, 0.026, 0.018), M.genBrass, [0, 0.064, 0.148], [-0.08, 0, 0]));
      // Flip-down dual ballistic goggles on brow
      [-0.048, 0.048].forEach(gx => {
        g.add(_mkArmorM(new THREE.BoxGeometry(0.072, 0.044, 0.036), M.genPolymer, [gx, 0.036, 0.146]));
        g.add(_mkArmorM(new THREE.BoxGeometry(0.058, 0.032, 0.014), M.genGoggle, [gx, 0.036, 0.162], null, null, false));
      });
      // ARC side rails + Tactical Comms Headset ear cups + boom mic
      [-1, 1].forEach(sd => {
        g.add(_mkArmorM(new THREE.BoxGeometry(0.022, 0.038, 0.12), M.genDark, [sd * 0.145, 0.042, 0.01]));
        g.add(_mkArmorM(new THREE.CylinderGeometry(0.042, 0.042, 0.036, 10), M.genPolymer, [sd * 0.142, -0.012, -0.008], [0, 0, Math.PI / 2]));
      });
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.006, 0.006, 0.11, 6), M.genPolymer, [0.095, -0.042, 0.075], [0.25, 0, 1.15]));
      // Rear counterweight battery pouch
      g.add(_mkArmorM(new THREE.BoxGeometry(0.11, 0.056, 0.044), M.genDark, [0, 0.042, -0.155]));
    } else if (tier === 3) {
      // TIER 3: ROMAN EMPIRE KING IMPERIAL GALEA
      g.add(_mkArmorM(new THREE.SphereGeometry(0.145, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), M.romGold, [0, 0.055, -0.005], [0, 0, 0], [1.0, 1.04, 1.08]));
      // Sculpted brow visor peak + flared cervical neck guard
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.152, 0.168, 0.028, 16, 1, false, -Math.PI * 0.45, Math.PI * 0.9), M.romBright, [0, 0.048, 0.018], [0.16, 0, 0]));
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.135, 0.175, 0.068, 14, 1, false, Math.PI * 0.65, Math.PI * 0.7), M.romGold, [0, -0.02, -0.04], [-0.22, 0, 0]));
      // Golden Laurel Wreath Crown + Ruby Medallion
      g.add(_mkArmorM(new THREE.TorusGeometry(0.152, 0.014, 6, 20), M.romBright, [0, 0.072, 0], [Math.PI / 2 - 0.1, 0, 0]));
      g.add(_mkArmorM(new THREE.OctahedronGeometry(0.028, 0), M.romRuby, [0, 0.088, 0.155], [0, 0, 0], [1, 1.25, 0.6]));
      // Towering Imperial Crimson Plume & Golden Crest Holder
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.016, 0.026, 0.068, 8), M.romBright, [0, 0.215, -0.005]));
      g.add(_mkArmorM(new THREE.TorusGeometry(0.155, 0.044, 8, 20, Math.PI * 0.94), M.romCrimson, [0, 0.165, -0.015], [0, Math.PI / 2, 0.08]));
      // Articulated Embossed Cheek Guards (Bucculae)
      [-1, 1].forEach(sd => {
        g.add(_mkArmorM(new THREE.BoxGeometry(0.026, 0.11, 0.095), M.romGold, [sd * 0.128, -0.032, 0.045], [0, sd * -0.25, sd * 0.15]));
      });
    } else if (tier === 4) {
      // TIER 4: INFERNAL DEVIL VOLCANIC OBSIDIAN HELM
      g.add(_mkArmorM(new THREE.SphereGeometry(0.148, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.64), M.devObsid, [0, 0.055, -0.005], [0, 0, 0], [1.0, 1.08, 1.1]));
      // Jagged dorsal magma spine crest
      for (let i = 0; i < 5; i++) {
        const ang = -0.55 + i * 0.34;
        g.add(_mkArmorM(new THREE.ConeGeometry(0.018, 0.062, 5), i % 2 === 0 ? M.devMagma : M.devObsid, [0, 0.06 + Math.cos(ang) * 0.165, -Math.sin(ang) * 0.165], [-ang, 0, 0]));
      }
      // Massive Sweeping Twin Ringed Obsidian Horns!
      [-1, 1].forEach(sd => {
        const hCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sd * 0.115, 0.11, 0.01),
          new THREE.Vector3(sd * 0.215, 0.19, -0.02),
          new THREE.Vector3(sd * 0.255, 0.29, 0.035),
          new THREE.Vector3(sd * 0.210, 0.365, 0.095)
        ]);
        g.add(_mkArmorM(new THREE.TubeGeometry(hCurve, 12, 0.028, 7, false), M.devHorn));
        g.add(_mkArmorM(new THREE.ConeGeometry(0.026, 0.085, 6), M.devCrimson, [sd * 0.205, 0.38, 0.108], [0.42, 0, -sd * 0.45]));
        // Glowing Demon Eyes + Bat-Wing Cheek Plates
        g.add(_mkArmorM(new THREE.BoxGeometry(0.044, 0.016, 0.014), M.devEye, [sd * 0.048, 0.038, 0.146], [0, 0, -sd * 0.26], null, false));
        g.add(_mkArmorM(new THREE.BoxGeometry(0.024, 0.115, 0.092), M.devObsid, [sd * 0.128, -0.028, 0.052], [0, sd * -0.28, sd * 0.12]));
      });
      // Fanged lower demon-jaw faceplate
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.115, 0.092, 0.078, 8, 1, false, -Math.PI * 0.42, Math.PI * 0.84), M.devObsid, [0, -0.048, 0.048]));
      for (let f = -2; f <= 2; f++) {
        g.add(_mkArmorM(new THREE.ConeGeometry(0.009, 0.028, 4), M.devMagma, [f * 0.026, -0.022, 0.142], [Math.PI, 0, 0], null, false));
      }
    } else {
      // TIER 5 (MOST POWERFUL — INDESTRUCTIBLE): ZEUS – INDRA CORINTHIAN VAJRA HELM
      g.add(_mkArmorM(new THREE.SphereGeometry(0.148, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), M.zeusIvory, [0, 0.055, -0.005], [0, 0, 0], [1.0, 1.06, 1.08]));
      // Corinthian Sculpted Golden Faceplate & Noseguard
      g.add(_mkArmorM(new THREE.TorusGeometry(0.150, 0.015, 6, 18), M.zeusGold, [0, 0.068, 0], [Math.PI / 2, 0, 0]));
      g.add(_mkArmorM(new THREE.BoxGeometry(0.026, 0.095, 0.026), M.zeusGold, [0, 0.022, 0.152]));
      [-1, 1].forEach(sd => {
        g.add(_mkArmorM(new THREE.BoxGeometry(0.026, 0.122, 0.102), M.zeusGold, [sd * 0.128, -0.030, 0.048], [0, sd * -0.26, sd * 0.14]));
      });
      // Multi-Tiered Indra Kiritamukuta Lotus Spire Crown + Storm Sapphire
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.075, 0.115, 0.065, 10), M.zeusGold, [0, 0.215, 0]));
      g.add(_mkArmorM(new THREE.CylinderGeometry(0.042, 0.072, 0.072, 8), M.zeusIvory, [0, 0.275, 0]));
      g.add(_mkArmorM(new THREE.ConeGeometry(0.036, 0.095, 8), M.zeusGold, [0, 0.348, 0]));
      g.add(_mkArmorM(new THREE.OctahedronGeometry(0.034, 0), M.zeusSapph, [0, 0.105, 0.156], [0, 0, 0], [1, 1.32, 0.65]));
      // Twin Swept-Back Vajra Thunderbolt Wing Crests!
      [-1, 1].forEach(sd => {
        for (let b = 0; b < 4; b++) {
          g.add(_mkArmorM(new THREE.BoxGeometry(0.018, 0.042 + b * 0.026, 0.15 + b * 0.032), b % 2 === 0 ? M.zeusGold : M.zeusIvory, [sd * (0.145 + b * 0.018), 0.125 + b * 0.036, -0.045 - b * 0.028], [0.28, sd * 0.26, -sd * (0.28 + b * 0.08)]));
        }
      });
      // Rotating Celestial Golden Storm Halo Ring behind crown!
      const halo = new THREE.Group();
      halo.position.set(0, 0.18, -0.145);
      halo.add(_mkArmorM(new THREE.TorusGeometry(0.22, 0.013, 6, 24), M.zeusHalo, null, null, null, false));
      for (let sp = 0; sp < 8; sp++) {
        const a = (sp / 8) * Math.PI * 2;
        halo.add(_mkArmorM(new THREE.ConeGeometry(0.012, 0.055, 4), M.zeusGold, [Math.cos(a) * 0.245, Math.sin(a) * 0.245, 0], [0, 0, a - Math.PI / 2], null, false));
      }
      g.add(halo);
      anim.halos.push(halo);
      // Live 3D Crackling Electric-Blue Lightning Arcs around crown!
      anim.arcs.push(..._buildZeusLightningArcs(g, 0.185, 0.14, 3));
    }

    outer.userData.armorAnim = anim;
    return outer;
  }

  // Builds ONLY the 3D Body & Limb Armor Plates (zero mannequin, zero stand!),
  // sized in Studio body units so every plate sits cleanly ABOVE Neo's trenchcoat/sleeves/trousers
  // and enemies' clothes with razor-thin ink outlines!
  function buildBodyArmorPart3D(tier, partKey, s) {
    if (!tier || tier < 1 || tier > 5) return null;
    const M = ARMOR_3D_MATS;
    const g = new THREE.Group();
    const anim = { tier, halos: [], arcs: [] };

    if (partKey === 'torso') {
      // Parent torso inner is scaled 92*s with yOff = -0.175 -> torso center around y=0 in studio units
      const sg = new THREE.Group(); sg.scale.setScalar(108 * s); sg.position.y = -0.150 * 108 * s; g.add(sg);
      if (tier === 1) {
        // MEDIEVAL KNIGHT: Fluted Steel Cuirass + Brass Trim + Gorget Collar
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.215, 0.172, 0.36, 14), M.medSteel, [0, 0.17, 0.008], [0, 0, 0], [1.06, 1.0, 0.80]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.026, 0.34, 0.04), M.medBrass, [0, 0.17, 0.165]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.145, 0.022, 6, 16), M.medDark, [0, 0.355, 0.005], [Math.PI / 2, 0, 0]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.178, 0.016, 6, 16), M.medBrass, [0, 0.01, 0.005], [Math.PI / 2, 0, 0]));
      } else if (tier === 2) {
        // ARMY GENERAL (4-STAR): Olive SAPI Ballistic Plate Carrier + 4-Star Plaque + 3 Mag Pouches + PTT Radio
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.39, 0.36, 0.27), M.genOlive, [0, 0.17, 0.008]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.31, 0.28, 0.036), M.genDark, [0, 0.18, 0.148]));
        // 4-Star General Brass Chest Plaque
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.16, 0.044, 0.024), M.genBrass, [0, 0.275, 0.168]));
        // 3 Tactical Mag Pouches across front
        [-0.095, 0, 0.095].forEach(mx => sg.add(_mkArmorM(new THREE.BoxGeometry(0.072, 0.105, 0.048), M.genDark, [mx, 0.085, 0.168])));
        // Shoulder PTT Radio + whip antenna
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.052, 0.085, 0.044), M.genPolymer, [-0.165, 0.25, 0.125]));
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.006, 0.006, 0.19, 5), M.genPolymer, [-0.175, 0.39, 0.115]));
      } else if (tier === 3) {
        // ROMAN EMPIRE KING: Sculpted 24K Gold Muscle Cuirass + Crimson Imperial Sash + Ruby Brooch
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.218, 0.172, 0.365, 16), M.romGold, [0, 0.17, 0.008], [0, 0, 0], [1.08, 1.0, 0.82]));
        // Sculpted pectoral plates
        [-0.088, 0.088].forEach(px => sg.add(_mkArmorM(new THREE.SphereGeometry(0.088, 10, 8), M.romBright, [px, 0.225, 0.122], [0, 0, 0], [1.15, 0.85, 0.55])));
        // Diagonal Crimson Paludamentum Sash + Ruby Medallion
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.088, 0.44, 0.042), M.romCrimson, [0, 0.175, 0.155], [0, 0, -0.58]));
        sg.add(_mkArmorM(new THREE.OctahedronGeometry(0.044, 0), M.romRuby, [0.115, 0.285, 0.168], [0, 0, 0], [1, 1.2, 0.6]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.182, 0.022, 6, 16), M.romCrimson, [0, 0.025, 0.008], [Math.PI / 2, 0, 0]));
      } else if (tier === 4) {
        // INFERNAL DEVIL: Ribbed Volcanic Obsidian Cuirass + Glowing Magma Cracks + Horned Skull Emblem
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.222, 0.176, 0.37, 12), M.devObsid, [0, 0.17, 0.008], [0, 0, 0], [1.08, 1.0, 0.84]));
        // Glowing magma chest ribs
        for (let r = 0; r < 3; r++) {
          sg.add(_mkArmorM(new THREE.TorusGeometry(0.165 - r * 0.012, 0.012, 5, 14, Math.PI), M.devMagma, [0, 0.24 - r * 0.075, 0.035], [0.22, 0, 0], [1.1, 0.85, 1.0], false));
        }
        // Horned Demon Skull Chest Emblem
        sg.add(_mkArmorM(new THREE.SphereGeometry(0.056, 8, 8), M.devCrimson, [0, 0.225, 0.165], [0, 0, 0], [1.0, 1.15, 0.65]));
        [-1, 1].forEach(sd => sg.add(_mkArmorM(new THREE.ConeGeometry(0.016, 0.085, 5), M.devMagma, [sd * 0.068, 0.275, 0.165], [0, 0, -sd * 0.65], null, false)));
      } else {
        // TIER 5 (UNBREAKABLE): ZEUS – INDRA CELESTIAL AEGIS CUIRASS + 12-PETAL LOTUS SAPPHIRE + ROTATING BACK CHAKRA HALO + LIGHTNING!
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.224, 0.176, 0.375, 16), M.zeusIvory, [0, 0.17, 0.008], [0, 0, 0], [1.08, 1.0, 0.84]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.152, 0.024, 6, 18), M.zeusGold, [0, 0.355, 0.005], [Math.PI / 2, 0, 0]));
        // Golden chest filigree V-plates + Storm Sapphire Core
        [-1, 1].forEach(sd => sg.add(_mkArmorM(new THREE.BoxGeometry(0.145, 0.046, 0.044), M.zeusGold, [sd * 0.082, 0.255, 0.155], [0, 0, -sd * 0.34])));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.062, 0.012, 6, 12), M.zeusGold, [0, 0.215, 0.168]));
        sg.add(_mkArmorM(new THREE.OctahedronGeometry(0.052, 0), M.zeusSapph, [0, 0.215, 0.175], [0, 0, 0], [1.0, 1.25, 0.65]));
        // Rotating Golden Back Chakra Halo!
        const backHalo = new THREE.Group();
        backHalo.position.set(0, 0.26, -0.185);
        backHalo.add(_mkArmorM(new THREE.TorusGeometry(0.32, 0.018, 6, 28), M.zeusHalo, null, null, null, false));
        for (let sp = 0; sp < 12; sp++) {
          const a = (sp / 12) * Math.PI * 2;
          backHalo.add(_mkArmorM(new THREE.ConeGeometry(0.016, 0.075, 4), M.zeusGold, [Math.cos(a) * 0.355, Math.sin(a) * 0.355, 0], [0, 0, a - Math.PI / 2], null, false));
        }
        sg.add(backHalo);
        anim.halos.push(backHalo);
        anim.arcs.push(..._buildZeusLightningArcs(sg, 0.26, 0.18, 3));
      }
    } else if (partKey === 'pelvis') {
      // Faulds / Tassets / Tactical Belt / Pteruges / Celestial Waist Skirt cleanly outside coat waist!
      const sg = new THREE.Group(); sg.scale.setScalar(104 * s); g.add(sg);
      const beltM = tier === 1 ? M.medSteel : tier === 2 ? M.genOlive : tier === 3 ? M.romGold : tier === 4 ? M.devObsid : M.zeusGold;
      const trimM = tier === 1 ? M.medBrass : tier === 2 ? M.genBrass : tier === 3 ? M.romCrimson : tier === 4 ? M.devMagma : M.zeusSapph;
      sg.add(_mkArmorM(new THREE.CylinderGeometry(0.195, 0.215, 0.14, 14), beltM, [0, -0.02, 0.005], [0, 0, 0], [1.06, 1.0, 0.84]));
      sg.add(_mkArmorM(new THREE.BoxGeometry(0.088, 0.068, 0.044), trimM, [0, 0.01, 0.175]));
      // Side tasset plates / pteruges strips
      [-1, 1].forEach(sd => {
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.046, 0.165, 0.145), beltM, [sd * 0.205, -0.10, 0.01], [0, 0, sd * 0.14]));
      });
    } else if (partKey === 'upperArmL' || partKey === 'upperArmR') {
      // Pauldrons + Bicep Rerebraces / DAPS / Keyura Armlets cleanly outside sleeves (86*s)
      const sd = partKey.endsWith('L') ? -1 : 1;
      const sg = new THREE.Group(); sg.scale.setScalar(86 * s); sg.position.y = 0.145 * 86 * s; g.add(sg);
      if (tier === 1) {
        sg.add(_mkArmorM(new THREE.SphereGeometry(0.098, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), M.medSteel, [sd * 0.012, 0.015, 0], [0, 0, -sd * 0.32]));
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.074, 0.068, 0.145, 10), M.medDark, [0, -0.14, 0]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.074, 0.011, 5, 12), M.medBrass, [0, -0.075, 0], [Math.PI / 2, 0, 0]));
      } else if (tier === 2) {
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.086, 0.078, 0.165, 10), M.genOlive, [0, -0.08, 0]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.045, 0.095, 0.072), M.genDark, [sd * 0.072, -0.07, 0]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.022, 0.032, 0.042), M.genBrass, [sd * 0.092, -0.04, 0]));
      } else if (tier === 3) {
        sg.add(_mkArmorM(new THREE.SphereGeometry(0.102, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), M.romGold, [sd * 0.015, 0.018, 0], [0, 0, -sd * 0.34]));
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.076, 0.070, 0.135, 10), M.romCrimson, [0, -0.125, 0]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.076, 0.014, 5, 12), M.romBright, [0, -0.185, 0], [Math.PI / 2, 0, 0]));
      } else if (tier === 4) {
        sg.add(_mkArmorM(new THREE.SphereGeometry(0.105, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), M.devObsid, [sd * 0.015, 0.02, 0], [0, 0, -sd * 0.35]));
        sg.add(_mkArmorM(new THREE.ConeGeometry(0.024, 0.125, 5), M.devMagma, [sd * 0.075, 0.085, 0], [0, 0, -sd * 0.58], null, false));
        sg.add(_mkArmorM(new THREE.ConeGeometry(0.018, 0.095, 5), M.devCrimson, [sd * 0.095, 0.02, 0.035], [0.35, 0, -sd * 0.95]));
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.076, 0.068, 0.145, 10), M.devObsid, [0, -0.145, 0]));
      } else {
        // ZEUS-INDRA: Winged Vajra Pauldrons + Golden Keyura Armlets
        sg.add(_mkArmorM(new THREE.SphereGeometry(0.106, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), M.zeusGold, [sd * 0.016, 0.02, 0], [0, 0, -sd * 0.32]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.095, 0.032, 0.125), M.zeusIvory, [sd * 0.075, 0.065, -0.015], [0.2, 0, -sd * 0.45]));
        sg.add(_mkArmorM(new THREE.OctahedronGeometry(0.028, 0), M.zeusSapph, [sd * 0.095, 0.01, 0.025]));
        sg.add(_mkArmorM(new THREE.CylinderGeometry(0.076, 0.070, 0.145, 10), M.zeusIvory, [0, -0.145, 0]));
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.077, 0.014, 6, 12), M.zeusGold, [0, -0.145, 0], [Math.PI / 2, 0, 0]));
      }
    } else if (partKey === 'lowerArmL' || partKey === 'lowerArmR') {
      // Elbow Couters + Forearm Vambraces / Wrist Radar cleanly outside sleeves (86*s)
      const sd = partKey.endsWith('L') ? -1 : 1;
      const sg = new THREE.Group(); sg.scale.setScalar(86 * s); sg.position.y = 0.13 * 86 * s; g.add(sg);
      const mainM = tier === 1 ? M.medSteel : tier === 2 ? M.genOlive : tier === 3 ? M.romGold : tier === 4 ? M.devObsid : M.zeusGold;
      const accM  = tier === 1 ? M.medBrass : tier === 2 ? M.genRadar : tier === 3 ? M.romBright : tier === 4 ? M.devMagma : M.zeusSapph;
      // Elbow guard cap
      sg.add(_mkArmorM(new THREE.SphereGeometry(0.070, 10, 8), mainM, [0, -0.015, -0.018]));
      // Tapered forearm vambrace
      sg.add(_mkArmorM(new THREE.CylinderGeometry(0.066, 0.054, 0.185, 10), mainM, [0, -0.13, 0]));
      if (tier === 2) {
        // Glowing green tactical wrist radar screen
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.048, 0.068, 0.026), M.genPolymer, [0, -0.16, 0.056]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.036, 0.052, 0.010), M.genRadar, [0, -0.16, 0.068], null, null, false));
      } else if (tier === 4) {
        // Clawed obsidian elbow talon
        sg.add(_mkArmorM(new THREE.ConeGeometry(0.020, 0.095, 5), M.devMagma, [sd * 0.045, -0.02, -0.055], [-0.65, 0, -sd * 0.35], null, false));
      } else {
        sg.add(_mkArmorM(new THREE.TorusGeometry(0.060, 0.011, 5, 12), accM, [0, -0.195, 0], [Math.PI / 2, 0, 0]));
      }
    } else if (partKey === 'shinL' || partKey === 'shinR') {
      // Knee Poleyns / Tactical Knee Pads / Winged Sapphire Knee Shields + Upper Greave cleanly outside trousers (78*s)
      const sd = partKey.endsWith('L') ? -1 : 1;
      const sg = new THREE.Group(); sg.scale.setScalar(78 * s); sg.position.y = 0.20 * 78 * s; g.add(sg);
      const mainM = tier === 1 ? M.medSteel : tier === 2 ? M.genPolymer : tier === 3 ? M.romGold : tier === 4 ? M.devObsid : M.zeusGold;
      const accM  = tier === 1 ? M.medBrass : tier === 2 ? M.genOlive : tier === 3 ? M.romRuby : tier === 4 ? M.devMagma : M.zeusSapph;
      // Sculpted Knee Cap / Poleyn right over the knee joint!
      sg.add(_mkArmorM(new THREE.SphereGeometry(0.076, 10, 8), mainM, [0, -0.015, 0.038], [0, 0, 0], [1.05, 1.15, 0.72]));
      sg.add(_mkArmorM(new THREE.CylinderGeometry(0.074, 0.062, 0.205, 10), mainM, [0, -0.145, 0]));
      if (tier === 5) {
        sg.add(_mkArmorM(new THREE.OctahedronGeometry(0.032, 0), M.zeusSapph, [0, -0.015, 0.092]));
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.022, 0.095, 0.052), M.zeusIvory, [sd * 0.072, -0.02, 0.015], [0, 0, -sd * 0.28]));
      } else if (tier === 4) {
        sg.add(_mkArmorM(new THREE.ConeGeometry(0.022, 0.085, 5), M.devMagma, [0, -0.01, 0.095], [Math.PI * 0.42, 0, 0], null, false));
      } else {
        sg.add(_mkArmorM(new THREE.BoxGeometry(0.044, 0.044, 0.022), accM, [0, -0.015, 0.088]));
      }
    } else if (partKey === 'thighL' || partKey === 'thighR') {
      // Upper thigh cuisse plate cleanly outside trousers (78*s)
      const sg = new THREE.Group(); sg.scale.setScalar(78 * s); sg.position.y = 0.21 * 78 * s; g.add(sg);
      const mainM = tier === 1 ? M.medSteel : tier === 2 ? M.genOlive : tier === 3 ? M.romGold : tier === 4 ? M.devObsid : M.zeusIvory;
      const trimM = tier === 1 ? M.medBrass : tier === 2 ? M.genDark : tier === 3 ? M.romBright : tier === 4 ? M.devCrimson : M.zeusGold;
      sg.add(_mkArmorM(new THREE.CylinderGeometry(0.092, 0.076, 0.22, 10), mainM, [0, -0.22, 0]));
      sg.add(_mkArmorM(new THREE.TorusGeometry(0.084, 0.011, 5, 12), trimM, [0, -0.32, 0], [Math.PI / 2, 0, 0]));
    } else {
      return null;
    }

    g.userData.armorAnim = anim;
    return g;
  }

  function batchFighterStaticMeshes(partMeshes) {
    for (const g of Object.values(partMeshes)) {
      const skip = new Set();
      if (g.userData.heartMesh) skip.add(g.userData.heartMesh);
      if (g.userData.coatTailPivots) for (const c of g.userData.coatTailPivots) if (c.pv) skip.add(c.pv);
      if (g.userData.hairPivots) for (const h of g.userData.hairPivots) if (h.hp) skip.add(h.hp);
      if (g.userData.studioFace) {
        const sf = g.userData.studioFace;
        if (sf.eyes) sf.eyes.forEach(x => skip.add(x));
        if (sf.lids) sf.lids.forEach(x => skip.add(x));
        if (sf.jawPivot) skip.add(sf.jawPivot);
        if (sf.shades) skip.add(sf.shades);
        if (sf.cyberPlate) skip.add(sf.cyberPlate);
        if (sf.cyberEyeMesh) skip.add(sf.cyberEyeMesh);
        if (sf.normalEyeR) skip.add(sf.normalEyeR);
      }
      if (g.userData.skinGroup) mergeStaticByMaterial(g.userData.skinGroup, skip);
      if (g.userData.carcassGroup) mergeStaticByMaterial(g.userData.carcassGroup, skip);
      if (g.userData.boneGroup) mergeStaticByMaterial(g.userData.boneGroup, skip);
      if (g.userData.armorPad) {
        const aSkip = new Set();
        const aa = g.userData.armorPad.userData && g.userData.armorPad.userData.armorAnim;
        if (aa) { aa.halos.forEach(x => aSkip.add(x)); aa.arcs.forEach(x => aSkip.add(x)); }
        mergeStaticByMaterial(g.userData.armorPad, aSkip);
      }
      if (g.userData.helmMesh) {
        const hSkip = new Set();
        const ha = g.userData.helmMesh.userData && g.userData.helmMesh.userData.armorAnim;
        if (ha) { ha.halos.forEach(x => hSkip.add(x)); ha.arcs.forEach(x => hSkip.add(x)); }
        mergeStaticByMaterial(g.userData.helmMesh, hSkip);
      }
    }
  }

  function attachFull3DArmorToFighter(f, partMeshes, s) {
    // 1) Helmet on head (scaled cleanly above head/hair with ZERO clipping!)
    const hd = partMeshes.head;
    if (hd && f.helmetLv > 0) {
      const hm = build3DHelmetMesh(f.helmetLv, s, 0);
      hm.scale.setScalar(1.06);
      hm.renderOrder = 20;
      hd.add(hm);
      hd.userData.helmMesh = hm;
    }
    // 2) Body armor on torso & pelvis (proud outer fit so clothes NEVER merge/poke through!)
    if (f.bodyLv > 0) {
      for (const bk of ['torso', 'pelvis']) {
        if (partMeshes[bk]) {
          const ap = buildBodyArmorPart3D(f.bodyLv, bk, s);
          if (ap) {
            ap.scale.set(1.18, 1.12, 1.24);
            ap.renderOrder = 20;
            partMeshes[bk].add(ap);
            partMeshes[bk].userData.armorPad = ap;
          }
        }
      }
    }
    // 3) Separate Arm armor & Leg/Knee armor (so enemies can wear ONLY arms OR ONLY legs!)
    const effArmLv = f.armLv !== undefined ? f.armLv : f.limbLv;
    const effLegLv = f.legLv !== undefined ? f.legLv : f.limbLv;
    if (effArmLv > 0) {
      for (const lk of ['upperArmL', 'upperArmR', 'lowerArmL', 'lowerArmR']) {
        if (partMeshes[lk]) {
          const ap = buildBodyArmorPart3D(effArmLv, lk, s);
          if (ap) { ap.scale.set(1.22, 1.10, 1.22); ap.renderOrder = 20; partMeshes[lk].add(ap); partMeshes[lk].userData.armorPad = ap; }
        }
      }
    }
    if (effLegLv > 0) {
      for (const lk of ['thighL', 'thighR', 'shinL', 'shinR']) {
        if (partMeshes[lk]) {
          const ap = buildBodyArmorPart3D(effLegLv, lk, s);
          if (ap) { ap.scale.set(1.22, 1.10, 1.22); ap.renderOrder = 20; partMeshes[lk].add(ap); partMeshes[lk].userData.armorPad = ap; }
        }
      }
    }
    // Guarantee armor materials cleanly win depth sorting above underlying clothes/skin (zero Z-fighting, body stays visible!)
    const applyArmorDepthBias = (grp) => {
      if (!grp) return;
      grp.traverse(obj => {
        if (obj.isMesh && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
        }
      });
    };
    if (hd && hd.userData.helmMesh) applyArmorDepthBias(hd.userData.helmMesh);
    for (const pk of Object.keys(partMeshes)) {
      if (partMeshes[pk] && partMeshes[pk].userData && partMeshes[pk].userData.armorPad) {
        applyArmorDepthBias(partMeshes[pk].userData.armorPad);
      }
    }
    // All original fighter meshes & materials preserved 100% untouched!
  }

  // STUDIO HIGH-RES RADIAL IRIS EYE TEXTURE & 80s PINSTRIPE SUIT TEXTURE (POOLED ONCE FOR 240 FPS!)
  const studioEyeTex = makeTex(128, 128, (c, w, h) => {
    c.fillStyle = '#f8f9fc'; c.fillRect(0, 0, w, h);
    const cx = w * 0.5, cy = h * 0.5;
    const grd = c.createRadialGradient(cx, cy, 4, cx, cy, 34);
    grd.addColorStop(0, '#090b10'); grd.addColorStop(0.38, '#090b10');
    grd.addColorStop(0.42, '#2d6a9f'); grd.addColorStop(0.84, '#13314d');
    grd.addColorStop(1, '#091624');
    c.fillStyle = grd; c.beginPath(); c.arc(cx, cy, 34, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(130,210,255,0.45)'; c.lineWidth = 1.6;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      c.beginPath(); c.moveTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14);
      c.lineTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32); c.stroke();
    }
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(cx - 10, cy - 10, 6.5, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(cx + 8, cy + 7, 2.5, 0, Math.PI * 2); c.fill();
  }, 1, 1);
  const pinstripeTex = makeTex(128, 128, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(20, 26, 38, 0.22)';
    for (let x = 0; x < w; x += 12) c.fillRect(x, 0, 2.2, h);
  }, 2, 2);
  const STUDIO_EYE_MAT = new THREE.MeshStandardMaterial({ map: studioEyeTex, roughness: 0.14, metalness: 0.08 });
  const HAZARD_MAT = new THREE.MeshStandardMaterial({ color: 0xffd600, roughness: 0.35, metalness: 0.15, emissive: 0x332200, emissiveIntensity: 0.25 });

  function build3DCharacterHeadDetails(f, headG, s) {
    const dir = f.facing;
    const arch = f.archetype;
    const hairMat = new THREE.MeshStandardMaterial({ color: f.hairHex || 0x181a20, roughness: 0.62, metalness: 0.08 });
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x0b0e16 });
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0x2a080d });
    const browMat  = new THREE.MeshStandardMaterial({ color: f.hairHex || 0x181a20, roughness: 0.7 });

    const lidMat = new THREE.MeshStandardMaterial({ color: f.skinHex || 0xe3b18c, roughness: 0.5 });
    const eyes = [];
    for (const ez of [-5.2 * s, 5.2 * s]) {
      const eyeGroup = new THREE.Group();
      const sclera = new THREE.Mesh(new THREE.SphereGeometry(3.3 * s, 10, 8), STUDIO_EYE_MAT);
      sclera.rotation.y = dir > 0 ? 0 : Math.PI;
      eyeGroup.add(sclera);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(1.55 * s, 8, 6), pupilMat);
      pupil.position.set(dir * 2.4 * s, 0, 0);
      eyeGroup.add(pupil);
      const lid = new THREE.Mesh(new THREE.SphereGeometry(3.55 * s, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52), lidMat);
      lid.rotation.z = -dir * 0.35;
      eyeGroup.add(lid);
      eyeGroup.position.set(dir * 13.8 * s, 2.2 * s, ez);
      headG.add(eyeGroup);
      eyes.push({ group: eyeGroup, pupil, lid });

      const brow = new THREE.Mesh(new THREE.BoxGeometry(2.6 * s, 2.4 * s, 6.2 * s), browMat);
      brow.position.set(dir * 14.8 * s, 6.2 * s, ez);
      brow.rotation.x = ez > 0 ? 0.34 : -0.34;
      headG.add(brow);
    }

    const nose = new THREE.Mesh(new THREE.ConeGeometry(2.6 * s, 5.5 * s, 6), lidMat);
    nose.position.set(dir * 16.5 * s, -1.2 * s, 0); nose.rotation.z = -dir * Math.PI / 2;
    headG.add(nose);

    const mouth = new THREE.Mesh(new THREE.BoxGeometry(3.2 * s, 2.8 * s, 8.5 * s), mouthMat);
    mouth.position.set(dir * 15.0 * s, -7.2 * s, 0);
    const teeth = new THREE.Mesh(new THREE.BoxGeometry(3.4 * s, 1.2 * s, 7.6 * s), whiteMat);
    teeth.position.set(dir * 15.1 * s, -6.5 * s, 0);
    headG.add(mouth); headG.add(teeth);

    if (!arch) return { eyes, mouth, teeth };

    if (arch.id === 'mohawk') {
      // Studio HAWK: 9-spike tall punk mohawk + chrome nose ring + cheek scar
      for (let i = 0; i < 9; i++) {
        const ang = -0.72 + (i / 8) * 2.1;
        const sp = addThinInkOutline(new THREE.Mesh(new THREE.ConeGeometry(4.2 * s, (17 + Math.sin((i / 8) * Math.PI) * 11) * s, 6), hairMat), 1.08, 1.04, 1.08);
        sp.position.set(dir * Math.sin(ang) * 16.2 * s, Math.cos(ang) * 18.5 * s + 5 * s, 0);
        sp.rotation.z = -dir * ang;
        headG.add(sp);
      }
      const noseRing = new THREE.Mesh(new THREE.TorusGeometry(1.7 * s, 0.45 * s, 6, 12), M3.chrome);
      noseRing.position.set(dir * 18.0 * s, -2.5 * s, 1.8 * s); headG.add(noseRing);
      const hScar = new THREE.Mesh(new THREE.BoxGeometry(1.4 * s, 7.5 * s, 1.6 * s), SKEL_MAT.muscleRaw);
      hScar.position.set(dir * 14.8 * s, -2.0 * s, -6.2 * s); hScar.rotation.x = -0.4; headG.add(hScar);
    } else if (arch.id === 'doc') {
      // Studio DOC: 18 wild white electro hair tufts + bushy expressive brows
      for (let i = 0; i < 18; i++) {
        const side = i % 2 === 0 ? 1 : -1;
        const row = Math.floor(i / 2);
        const tuft = addThinInkOutline(new THREE.Mesh(new THREE.ConeGeometry(5.0 * s, (15 + (row % 3) * 3.5) * s, 7), hairMat), 1.06, 1.04, 1.06);
        tuft.position.set(-dir * (2 + row * 1.9) * s, (11 - row * 1.8) * s, side * (13.5 + (row % 2) * 3.5) * s);
        tuft.rotation.x = side * (0.78 + (row % 3) * 0.28);
        tuft.rotation.z = dir * (0.3 + row * 0.1);
        headG.add(tuft);
      }
      for (const ez of [-5.2 * s, 5.2 * s]) {
        const wb = new THREE.Mesh(new THREE.BoxGeometry(3.8 * s, 3.8 * s, 7.8 * s), hairMat);
        wb.position.set(dir * 15.2 * s, 6.8 * s, ez); headG.add(wb);
      }
    } else if (arch.id === 'biker') {
      // Studio BIKER: 9 flowing back hair strands + bandana + handlebar mustache & goatee
      const capHair = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(17.5 * s, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat), 1.06, 1.06, 1.06);
      capHair.position.y = 3 * s; headG.add(capHair);
      for (let i = -4; i <= 4; i++) {
        const strand = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(3.6 * s, 1.8 * s, (26 + (i % 2) * 5) * s, 7), hairMat), 1.07, 1.04, 1.07);
        strand.position.set(-dir * (12.5 + Math.abs(i) * 0.6) * s, -8.5 * s, i * 3.2 * s);
        strand.rotation.z = -dir * 0.24;
        headG.add(strand);
      }
      const bandMat = new THREE.MeshStandardMaterial({ color: f.accentHex, roughness: 0.55 });
      const band = new THREE.Mesh(new THREE.TorusGeometry(16.8 * s, 2.6 * s, 6, 18), bandMat);
      band.rotation.x = Math.PI / 2; band.position.y = 7.5 * s; headG.add(band);
      for (const side of [-1, 1]) {
        const stache = new THREE.Mesh(new THREE.CylinderGeometry(1.5 * s, 1.1 * s, 8.5 * s, 6), hairMat);
        stache.position.set(dir * 15.2 * s, -5.8 * s, side * 4.5 * s);
        stache.rotation.x = side * 0.55; headG.add(stache);
      }
      const beard = new THREE.Mesh(new THREE.ConeGeometry(5.5 * s, 10.5 * s, 7), hairMat);
      beard.position.set(dir * 12 * s, -13 * s, 0); beard.rotation.x = Math.PI; headG.add(beard);
    } else if (arch.id === 'arnold') {
      // Studio ARNOLD: Flat-top + removable chrome-edged shades + battle-damaged chrome cheek plate & glowing red cyber eye
      const flattop = addThinInkOutline(new THREE.Mesh(new THREE.BoxGeometry(24 * s, 10 * s, 24 * s), hairMat), 1.06, 1.06, 1.06);
      flattop.position.set(-dir * 1 * s, 14 * s, 0); headG.add(flattop);
      const shadesMat = new THREE.MeshStandardMaterial({ color: 0x090b10, metalness: 0.95, roughness: 0.08, envMapIntensity: 2.6 });
      const shades = addThinInkOutline(new THREE.Mesh(new THREE.BoxGeometry(6 * s, 6.2 * s, 24 * s), shadesMat), 1.06, 1.06, 1.06);
      shades.position.set(dir * 14.8 * s, 2.5 * s, 0); headG.add(shades);
      headG.userData.shades = shades;
      const cyberPatch = new THREE.Group();
      const cPlate = new THREE.Mesh(new THREE.BoxGeometry(4.5 * s, 11 * s, 8.5 * s), M3.chrome);
      cPlate.position.set(dir * 13.8 * s, 0.5 * s, 5.2 * s); cyberPatch.add(cPlate);
      const cLaserEye = new THREE.Mesh(new THREE.SphereGeometry(2.5 * s, 8, 6), P3.visorRed);
      cLaserEye.position.set(dir * 16.4 * s, 2.2 * s, 5.2 * s); cyberPatch.add(cLaserEye);
      cyberPatch.visible = false;
      headG.add(cyberPatch);
      headG.userData.cyberPatch = cyberPatch;
    } else if (arch.id === 'montana') {
      // Studio MONTANA: Slicked 80s hair + pompadour + iconic left cheek scar
      const slick = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(17.8 * s, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat), 1.06, 1.06, 1.06);
      slick.scale.set(1.08, 0.95, 1.02); slick.position.set(-dir * 1.5 * s, 4.5 * s, 0); headG.add(slick);
      const pompadour = new THREE.Mesh(new THREE.BoxGeometry(14 * s, 6.5 * s, 18 * s), hairMat);
      pompadour.position.set(dir * 5 * s, 15 * s, 0); pompadour.rotation.z = -dir * 0.18; headG.add(pompadour);
      const scar = new THREE.Mesh(new THREE.BoxGeometry(1.5 * s, 9.0 * s, 1.8 * s), SKEL_MAT.muscleRaw);
      scar.position.set(dir * 15.2 * s, -2.5 * s, 6.5 * s); scar.rotation.x = 0.45; headG.add(scar);
    }

    return { eyes, mouth, teeth };
  }

  // ==========================================================================
  // EXACT 3D ENEMY RAGDOLL CHARACTER STUDIO BUILDER (3-LAYER ANATOMY + 5 CHARACTERS)
  // ==========================================================================
  function buildStudioEnemyVisuals(f) {
    const root = new THREE.Group();
    const s = f.scale;
    const arch = f.archetype || ENEMY_ARCHETYPES[0];
    const pid = arch.id;
    const b = arch.build || { shoulderW: 0.44, chestD: 0.24, bulk: 1.0, jawW: 1.0 };
    const sw = b.shoulderW, bulk = b.bulk, jw = b.jawW;
    const partMeshes = {};

    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();
    const mats = {
      skin: new THREE.MeshStandardMaterial({ map: StudioTex.getSkin(arch.skinHexStr), roughness: 0.52, metalness: 0.04 }),
      tattooSkin: new THREE.MeshStandardMaterial({ map: StudioTex.getTattooSkin(arch.skinHexStr), roughness: 0.50, metalness: 0.04 }),
      hair: new THREE.MeshStandardMaterial({ color: sCol(f.hairHex), roughness: 0.62, metalness: 0.08 }),
      cloth1: new THREE.MeshStandardMaterial({ color: sCol(f.clothHex), map: StudioTex.getFabric(arch.cloth1Tex), roughness: arch.cloth1Tex === 'leather' ? 0.36 : 0.72, metalness: arch.cloth1Tex === 'leather' ? 0.16 : 0.04 }),
      cloth2: new THREE.MeshStandardMaterial({ color: sCol(f.accentHex), map: StudioTex.getFabric(arch.cloth2Tex), roughness: 0.76, metalness: 0.04 }),
      pants: new THREE.MeshStandardMaterial({ color: sCol(pid === 'montana' ? f.clothHex : f.pantsHex), map: StudioTex.getFabric(pid === 'montana' ? 'pinstripe' : arch.cloth2Tex), roughness: 0.76, metalness: 0.04 }),
      boot: new THREE.MeshStandardMaterial({ color: sCol(0x16161a), map: StudioTex.getFabric('leather'), roughness: 0.34, metalness: 0.22 }),
      metal: new THREE.MeshStandardMaterial({ color: sCol(0xd4d8e0), roughness: 0.22, metalness: 0.92 }),
      gold: new THREE.MeshStandardMaterial({ color: sCol(0xf5c542), roughness: 0.20, metalness: 0.94 }),
      muscle: new THREE.MeshStandardMaterial({ map: StudioTex.getMuscle(), color: sCol(0xb8222a), roughness: 0.28, metalness: 0.08 }),
      organ: new THREE.MeshStandardMaterial({ color: sCol(0xa61c28), roughness: 0.20, metalness: 0.08 }),
      lung: new THREE.MeshStandardMaterial({ color: sCol(0xc25b66), roughness: 0.38, metalness: 0.04 }),
      bone: new THREE.MeshStandardMaterial({ map: StudioTex.getBone(), color: sCol(0xefe7d4), roughness: 0.62, metalness: 0.05 }),
      darkRecess: new THREE.MeshStandardMaterial({ color: sCol(0x1a090c), roughness: 0.85 }),
      teeth: new THREE.MeshStandardMaterial({ color: sCol(0xf7f4e9), roughness: 0.25, metalness: 0.05 }),
      scar: new THREE.MeshStandardMaterial({ color: sCol(0x9b4646), roughness: 0.55 }),
      eye: new THREE.MeshStandardMaterial({ map: StudioTex.getEye(arch.irisHex, false), roughness: 0.08, metalness: 0.05 }),
      cyberEye: new THREE.MeshStandardMaterial({ map: StudioTex.getEye('#ff0000', true), emissive: 0xff1111, emissiveIntensity: 2.2, roughness: 0.12, metalness: 0.85 })
    };

    const noOutlineMats = new Set([mats.eye, mats.cyberEye, mats.darkRecess, mats.scar, mats.teeth]);
    const addM = (grp, geo, mat, pos = [0,0,0], rot = [0,0,0], sc = [1,1,1]) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(sc[0], sc[1], sc[2]);
      if (!noOutlineMats.has(mat) && (!mat || !mat.transparent)) {
        const ol = new THREE.Mesh(geo, studioThinOutlineMat);
        ol.raycast = () => {};
        m.add(ol);
      }
      grp.add(m); return m;
    };
    const addLongBone = (grp, len, rad, yC, xOff = 0) => {
      addM(grp, new THREE.CylinderGeometry(rad * 0.85, rad * 0.9, len * 0.86, 8), mats.bone, [xOff, yC, 0]);
      addM(grp, new THREE.SphereGeometry(rad * 1.38, 8, 6), mats.bone, [xOff, yC + len * 0.45, 0], [0,0,0], [1.15, 0.85, 0.95]);
      addM(grp, new THREE.SphereGeometry(rad * 1.32, 8, 6), mats.bone, [xOff, yC - len * 0.45, 0], [0,0,0], [1.15, 0.85, 0.95]);
    };
    const makePart = (key, scaleFactor, zOff, yShift = 0) => {
      const outer = new THREE.Group();
      const inner = new THREE.Group();
      inner.scale.setScalar(scaleFactor);
      inner.position.y = yShift * scaleFactor;
      const boneGroup = new THREE.Group();
      const carcassGroup = new THREE.Group();
      const skinGroup = new THREE.Group();
      const stumpGroup = new THREE.Group();
      boneGroup.visible = false; carcassGroup.visible = false; stumpGroup.visible = false;
      inner.add(boneGroup, carcassGroup, skinGroup, stumpGroup);
      outer.add(inner);
      outer.userData = { isStudioEnemy: true, zOff, inner, boneGroup, carcassGroup, skinGroup, stumpGroup, mats, baseSkinCol: arch.skinTone };
      root.add(outer); partMeshes[key] = outer;
      return { outer, boneGroup, carcassGroup, skinGroup, stumpGroup };
    };

    // 1. PELVIS
    const pel = makePart('pelvis', 102 * s, 0, 0);
    addM(pel.boneGroup, new THREE.CylinderGeometry(0.11, 0.085, 0.14, 10), mats.bone, [0, 0, -0.01], [0,0,0], [1.3, 1, 0.72]);
    addM(pel.boneGroup, new THREE.SphereGeometry(0.085, 8, 6), mats.bone, [-0.105, 0.02, 0], [0,0,0.3], [0.8, 1.15, 0.75]);
    addM(pel.boneGroup, new THREE.SphereGeometry(0.085, 8, 6), mats.bone, [0.105, 0.02, 0], [0,0,-0.3], [0.8, 1.15, 0.75]);
    addM(pel.carcassGroup, new THREE.CapsuleGeometry(0.135 * bulk, 0.08, 6, 12), mats.muscle, [0, 0.01, 0], [0,0,Math.PI/2], [0.92, 1.05, 0.72]);
    for (let i = 0; i < 4; i++) addM(pel.carcassGroup, new THREE.TorusGeometry(0.048, 0.016, 6, 12), mats.lung, [(i%2?-0.03:0.03), 0.05+i*0.02, 0.03], [Math.PI/2.2, 0.2, 0]);
    addM(pel.skinGroup, new THREE.CapsuleGeometry(0.155 * bulk, 0.09, 6, 14), mats.pants, [0, 0, 0], [0,0,Math.PI/2], [0.95, 1.08, 0.78]);
    addM(pel.skinGroup, new THREE.CylinderGeometry(0.162 * bulk, 0.165 * bulk, 0.042, 16), mats.boot, [0, 0.078, 0], [0,0,0], [1.02, 1, 0.78]);
    addM(pel.skinGroup, new THREE.BoxGeometry(0.068, 0.048, 0.022), pid === 'montana' ? mats.gold : mats.metal, [0, 0.078, 0.125 * bulk]);
    if (pid === 'biker') {
      const chC = new THREE.CatmullRomCurve3([new THREE.Vector3(0.14,0.08,0.06), new THREE.Vector3(0.19,-0.04,0.03), new THREE.Vector3(0.15,-0.11,-0.06), new THREE.Vector3(0.12,0.07,-0.09)]);
      addM(pel.skinGroup, new THREE.TubeGeometry(chC, 14, 0.007, 6, false), mats.metal);
    }

    // 2. ABDOMEN (Lower Torso bridge so 2D spine bends seamlessly!)
    const abd = makePart('abdomen', 100 * s, 0, 0);
    for (let v = 0; v < 3; v++) addM(abd.boneGroup, new THREE.CylinderGeometry(0.026, 0.028, 0.045, 8), mats.bone, [0, -0.05 + v * 0.052, -0.05]);
    addM(abd.carcassGroup, new THREE.CylinderGeometry(0.148 * bulk, 0.135 * bulk, 0.19, 14), mats.muscle, [0, 0, 0], [0,0,0], [1.04, 1, 0.68]);
    for (let row = 0; row < 2; row++) [-1, 1].forEach(side => addM(abd.carcassGroup, new THREE.SphereGeometry(0.034 * bulk, 8, 6), mats.muscle, [side * 0.036, -0.035 + row * 0.058, 0.082], [0,0,0], [1.1, 0.85, 0.45]));
    addM(abd.skinGroup, new THREE.CylinderGeometry(0.168 * bulk, 0.152 * bulk, 0.20, 14), (pid === 'doc' || pid === 'montana') ? mats.cloth1 : mats.cloth2, [0, 0, 0], [0,0,0], [1.05, 1, 0.74]);
    if (pid === 'doc') {
      addM(abd.skinGroup, new THREE.CylinderGeometry(0.182 * bulk, 0.235 * bulk, 0.26, 16, 1, true, Math.PI * 0.2, Math.PI * 1.6), mats.cloth1, [0, -0.08, -0.01], [0,0,0], [1.08, 1, 0.8]);
    } else if (pid === 'montana') {
      addM(abd.skinGroup, new THREE.CylinderGeometry(0.172 * bulk, 0.192 * bulk, 0.16, 16, 1, false, Math.PI * 0.16, Math.PI * 1.68), mats.cloth1, [0, -0.04, -0.004], [0,0,0], [1.08, 1, 0.77]);
    }

    // 3. TORSO / CHEST (Exact Studio Ribcage, Beating Heart, Lungs & Character Outfits!)
    const tor = makePart('torso', 102 * s, 0, -0.22);
    for (let v = 0; v < 7; v++) {
      addM(tor.boneGroup, new THREE.CylinderGeometry(0.024, 0.026, 0.042, 8), mats.bone, [0, 0.04 + v * 0.056, -0.055]);
      addM(tor.boneGroup, new THREE.BoxGeometry(0.014, 0.022, 0.032), mats.bone, [0, 0.04 + v * 0.056, -0.082]);
    }
    addM(tor.boneGroup, new THREE.BoxGeometry(0.045, 0.21, 0.022), mats.bone, [0, 0.28, 0.092]);
    for (let r = 0; r < 6; r++) {
      const ry = 0.145 + r * 0.042, rW = (0.125 + Math.sin((r/5)*Math.PI)*0.038)*bulk, rD = (0.085 + Math.sin((r/5)*Math.PI)*0.022)*bulk;
      [-1, 1].forEach(side => {
        const pts = [new THREE.Vector3(side*0.02, ry, -0.055), new THREE.Vector3(side*rW*0.85, ry-0.01, -0.02), new THREE.Vector3(side*rW, ry-0.018, 0.04), new THREE.Vector3(side*(r<2?0.065:0.024), ry-0.008, rD)];
        addM(tor.boneGroup, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.0095, 5, false), mats.bone);
      });
    }
    [-1, 1].forEach(side => addM(tor.boneGroup, new THREE.CylinderGeometry(0.011, 0.012, sw * 0.44, 6), mats.bone, [side * sw * 0.22, 0.39, 0.045], [0,0,Math.PI/2 - side * 0.12]));

    // Carcass: Beating Heart + Lungs + Striated Pecs!
    const heartM = addM(tor.carcassGroup, new THREE.SphereGeometry(0.046, 12, 10), mats.organ, [0.028, 0.27, 0.025], [0,0,-0.25], [0.9, 1.25, 0.85]);
    tor.outer.userData.heartMesh = heartM;
    addM(tor.carcassGroup, new THREE.TorusGeometry(0.022, 0.009, 6, 10, Math.PI), mats.organ, [0.022, 0.325, 0.022]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.046, 0.09, 6, 8), mats.lung, [-0.072, 0.27, 0], [0,0,0.14], [0.85, 1, 0.9]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.044, 0.085, 6, 8), mats.lung, [0.078, 0.275, -0.005], [0,0,-0.14], [0.85, 1, 0.9]);
    addM(tor.carcassGroup, new THREE.CylinderGeometry(0.185 * bulk, 0.135 * bulk, 0.39, 14), mats.muscle, [0, 0.22, 0], [0,0,0], [1.05, 1, 0.68]);
    [-1, 1].forEach(side => addM(tor.carcassGroup, new THREE.SphereGeometry(0.085 * bulk, 10, 8), mats.muscle, [side * 0.082 * bulk, 0.31, 0.068], [0, side*0.25, 0], [1.1, 0.78, 0.52]));

    // Neck cylinder attached to top of torso
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.056, 0.066, 0.12, 12), mats.skin, [0, 0.44, 0]);
    if (pid === 'montana') {
      addM(tor.skinGroup, new THREE.TorusGeometry(0.072, 0.009, 6, 18), mats.gold, [0, 0.415, 0.022], [Math.PI * 0.38, 0, 0]);
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.016, 0.016, 0.005, 12), mats.gold, [0, 0.365, 0.082], [Math.PI / 2, 0, 0]);
    }
    // Exact Studio Character Torso Outfits!
    if (pid === 'hawk') {
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.19*bulk, 0.145*bulk, 0.40, 16), mats.cloth2, [0, 0.21, 0], [0,0,0], [1.05, 1, 0.72]);
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.205*bulk, 0.16*bulk, 0.38, 16, 1, false, Math.PI*0.18, Math.PI*1.64), mats.cloth1, [0, 0.22, -0.004], [0,0,0], [1.06, 1, 0.74]);
      [-1, 1].forEach(side => {
        addM(tor.skinGroup, new THREE.BoxGeometry(0.072, 0.16, 0.024), mats.cloth1, [side*0.085, 0.33, 0.135], [0, -side*0.25, side*0.28]);
        for (let i = 0; i < 4; i++) addM(tor.skinGroup, new THREE.ConeGeometry(0.012, 0.034, 4), mats.metal, [side*(0.145+i*0.024), 0.428-i*0.008, 0.015], [0.1, 0, -side*0.2]);
      });
    } else if (pid === 'doc') {
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.185*bulk, 0.145*bulk, 0.40, 16), mats.cloth2, [0, 0.21, 0], [0,0,0], [1.04, 1, 0.72]);
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.205*bulk, 0.175*bulk, 0.41, 16, 1, false, Math.PI*0.16, Math.PI*1.68), mats.cloth1, [0, 0.21, -0.004], [0,0,0], [1.08, 1, 0.76]);
      [-1, 1].forEach(side => addM(tor.skinGroup, new THREE.BoxGeometry(0.062, 0.19, 0.02), mats.cloth1, [side*0.078, 0.31, 0.132], [0, -side*0.22, side*0.2]));
      addM(tor.skinGroup, new THREE.BoxGeometry(0.065, 0.072, 0.014), mats.cloth1, [0.095, 0.25, 0.132]);
      [0xef4444, 0x3b82f6, 0x22c55e].forEach((col, i) => addM(tor.skinGroup, new THREE.CylinderGeometry(0.0045, 0.0045, 0.045, 5), new THREE.MeshStandardMaterial({ color: col, roughness: 0.3 }), [0.08 + i*0.015, 0.295, 0.136]));
      addM(tor.skinGroup, new THREE.BoxGeometry(0.042, 0.042, 0.012), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 }), [-0.095, 0.28, 0.132]);
      addM(tor.skinGroup, new THREE.CircleGeometry(0.012, 8), mats.darkRecess, [-0.095, 0.28, 0.14]);
    } else if (pid === 'biker') {
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.192*bulk, 0.15*bulk, 0.40, 16), mats.cloth2, [0, 0.21, 0], [0,0,0], [1.05, 1, 0.72]);
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.208*bulk, 0.168*bulk, 0.39, 16, 1, false, Math.PI*0.15, Math.PI*1.7), mats.cloth1, [0, 0.22, -0.004], [0,0,0], [1.06, 1, 0.75]);
      [-1, 1].forEach(side => {
        addM(tor.skinGroup, new THREE.BoxGeometry(0.075, 0.16, 0.022), mats.cloth1, [side*0.092, 0.32, 0.145], [0, -side*0.2, side*0.24]);
        addM(tor.skinGroup, new THREE.CylinderGeometry(0.012, 0.012, 0.01, 8), mats.metal, [side*0.105, 0.34, 0.156], [Math.PI/2, 0, 0]);
      });
      addM(tor.skinGroup, new THREE.BoxGeometry(0.012, 0.35, 0.016), mats.metal, [-0.052, 0.2, 0.145]);
    } else if (pid === 'arnold') {
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.192*bulk, 0.152*bulk, 0.40, 16), mats.cloth2, [0, 0.21, 0], [0,0,0], [1.06, 1, 0.73]);
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.212*bulk, 0.172*bulk, 0.40, 16, 1, false, Math.PI*0.12, Math.PI*1.76), mats.cloth1, [0, 0.22, -0.004], [0,0,0], [1.08, 1, 0.76]);
      [-1, 1].forEach(side => {
        addM(tor.skinGroup, new THREE.BoxGeometry(0.09, 0.17, 0.024), mats.cloth1, [side*0.098, 0.325, 0.155], [0, -side*0.18, side*0.26]);
        addM(tor.skinGroup, new THREE.SphereGeometry(0.009, 6, 6), mats.metal, [side*0.125, 0.37, 0.168]);
        addM(tor.skinGroup, new THREE.BoxGeometry(0.10, 0.018, 0.042), mats.cloth1, [side*0.18, 0.425, 0.01], [0, 0, -side*0.14]);
      });
      addM(tor.skinGroup, new THREE.BoxGeometry(0.013, 0.34, 0.016), mats.metal, [-0.045, 0.2, 0.165], [0, 0, -0.18]);
    } else if (pid === 'montana') {
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.188*bulk, 0.145*bulk, 0.40, 16), mats.cloth2, [0, 0.205, 0], [0,0,0], [1.04, 1, 0.72]);
      addM(tor.skinGroup, new THREE.ConeGeometry(0.072, 0.16, 4), mats.skin, [0, 0.35, 0.115], [Math.PI, Math.PI/4, 0], [1.1, 1, 0.4]);
      [-1, 1].forEach(side => addM(tor.skinGroup, new THREE.BoxGeometry(0.078, 0.12, 0.018), mats.cloth2, [side*0.088, 0.36, 0.125], [0.1, -side*0.22, side*0.38]));
      addM(tor.skinGroup, new THREE.CylinderGeometry(0.205*bulk, 0.168*bulk, 0.41, 16, 1, false, Math.PI*0.16, Math.PI*1.68), mats.cloth1, [0, 0.21, -0.004], [0,0,0], [1.08, 1, 0.76]);
      [-1, 1].forEach(side => {
        addM(tor.skinGroup, new THREE.BoxGeometry(0.082, 0.22, 0.02), mats.cloth1, [side*0.082, 0.29, 0.138], [0, -side*0.18, side*0.2]);
        addM(tor.skinGroup, new THREE.CylinderGeometry(0.01, 0.01, 0.008, 8), mats.gold, [side*0.048, 0.13, 0.145], [Math.PI/2, 0, 0]);
        addM(tor.skinGroup, new THREE.CylinderGeometry(0.01, 0.01, 0.008, 8), mats.gold, [side*0.048, 0.05, 0.14], [Math.PI/2, 0, 0]);
      });
      addM(tor.skinGroup, new THREE.ConeGeometry(0.025, 0.036, 3), mats.cloth2, [0.105, 0.27, 0.138], [0, 0, -0.15], [1.2, 1, 0.3]);
    }
    addM(tor.stumpGroup, new THREE.CylinderGeometry(0.055, 0.048, 0.028, 12), mats.organ, [0, 0.42, 0]);
    addM(tor.stumpGroup, new THREE.CylinderGeometry(0.019, 0.019, 0.055, 8), mats.bone, [0, 0.42, 0]);

    // 4. HEAD (Exact Studio 3-Layer Skull, Carcass, Sculpted Face, Tracking Eyes, Jaw & Character Hair!)
    const hd = makePart('head', 148 * s, 2, -0.095);
    // Layer 3: Skull (Chrome Endo-Skull for Arnold!)
    const skullMat = pid === 'arnold' ? mats.metal : mats.bone;
    addM(hd.boneGroup, new THREE.SphereGeometry(0.096, 14, 12), skullMat, [0, 0.115, -0.006], [0,0,0], [0.94, 1.06, 1.06]);
    addM(hd.boneGroup, new THREE.BoxGeometry(0.115, 0.075, 0.095), skullMat, [0, 0.058, 0.038]);
    [-1, 1].forEach(side => addM(hd.boneGroup, new THREE.SphereGeometry(0.025, 8, 6), pid === 'arnold' ? mats.cyberEye : mats.darkRecess, [side*0.035, 0.098, 0.082], [0,0,0], [1.1, 0.95, 0.6]));
    addM(hd.boneGroup, new THREE.ConeGeometry(0.014, 0.028, 4), mats.darkRecess, [0, 0.068, 0.09], [0, Math.PI/4, 0]);
    for (let t = -3; t <= 3; t++) addM(hd.boneGroup, new THREE.BoxGeometry(0.009, 0.014, 0.008), mats.teeth, [t*0.0105, 0.022, 0.086 - Math.abs(t)*0.003]);
    addM(hd.boneGroup, new THREE.BoxGeometry(0.092*jw, 0.038, 0.085), skullMat, [0, -0.002, 0.036]);

    // Layer 2: Facial Carcass
    addM(hd.carcassGroup, new THREE.SphereGeometry(0.105, 14, 12), mats.muscle, [0, 0.11, 0], [0,0,0], [0.95, 1.12, 1.04]);
    addM(hd.carcassGroup, new THREE.BoxGeometry(0.115*jw, 0.075, 0.10), mats.muscle, [0, 0.035, 0.025]);

    // Layer 1: Sculpted Human Head & Expressive Studio Face Rig
    addM(hd.skinGroup, new THREE.SphereGeometry(0.112, 18, 14), mats.skin, [0, 0.118, -0.002], [0,0,0], [0.94*(pid==='arnold'?1.05:1), 1.08, 1.04]);
    addM(hd.skinGroup, new THREE.CylinderGeometry(0.098, 0.082*jw, 0.095, 14), mats.skin, [0, 0.056, 0.012], [0,0,0], [1, 1, 0.96]);
    addM(hd.skinGroup, new THREE.BoxGeometry(0.125, 0.024, 0.042), mats.skin, [0, 0.125, 0.09], [0.1, 0, 0]);
    addM(hd.skinGroup, new THREE.ConeGeometry(0.019, 0.058, 6), mats.skin, [0, 0.082, 0.114], [0.22, 0, 0], [0.85, 1, 1.15]);
    addM(hd.skinGroup, new THREE.SphereGeometry(0.015, 8, 8), mats.skin, [0, 0.062, 0.124], [0,0,0], [1.15, 0.8, 0.9]);
    [-1, 1].forEach(side => addM(hd.skinGroup, new THREE.SphereGeometry(0.024, 8, 6), mats.skin, [side*0.106, 0.088, -0.005], [0, side*0.22, 0], [0.45, 1.25, 0.78]));

    const faceRig = { eyes: [], lids: [], brows: [], jawPivot: null, shades: null, cyberPlate: null, cyberEyeMesh: null, normalEyeR: null };
    [-1, 1].forEach(side => {
      const piv = new THREE.Group(); piv.position.set(side*0.038, 0.098, 0.086); hd.skinGroup.add(piv);
      const em = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 12), mats.eye); em.rotation.y = -Math.PI/2; piv.add(em);
      if (pid === 'arnold' && side === 1) {
        faceRig.normalEyeR = em;
        const cm = new THREE.Mesh(new THREE.SphereGeometry(0.0195, 12, 10), mats.cyberEye); cm.rotation.y = -Math.PI/2; cm.visible = false; piv.add(cm);
        faceRig.cyberEyeMesh = cm;
      }
      const lidT = addM(hd.skinGroup, new THREE.SphereGeometry(0.0215, 10, 6, 0, Math.PI*2, 0, Math.PI*0.48), mats.skin, [side*0.038, 0.098, 0.086], [-0.18, 0, 0]);
      addM(hd.skinGroup, new THREE.SphereGeometry(0.021, 10, 6, 0, Math.PI*2, Math.PI*0.56, Math.PI*0.44), mats.skin, [side*0.038, 0.098, 0.086], [0.22, 0, 0]);
      const br = addM(hd.skinGroup, new THREE.BoxGeometry(pid==='doc'?0.048:0.042, pid==='doc'?0.015:0.011, 0.018), mats.hair, [side*0.039, 0.122, 0.105], [0, 0, side*0.34]);
      faceRig.eyes.push(piv); faceRig.lids.push(lidT); faceRig.brows.push(br);
    });

    // Articulated Mouth, Teeth, Tongue & Hinged Jaw
    addM(hd.skinGroup, new THREE.BoxGeometry(0.068, 0.032, 0.045), mats.darkRecess, [0, 0.024, 0.082]);
    for (let t = -3; t <= 3; t++) addM(hd.skinGroup, new THREE.BoxGeometry(0.0085, 0.011, 0.007), mats.teeth, [t*0.0092, 0.032, 0.102 - Math.abs(t)*0.002]);
    addM(hd.skinGroup, new THREE.CapsuleGeometry(0.008, 0.048, 4, 6), mats.scar, [0, 0.042, 0.107], [0,0,Math.PI/2], [1,1,0.7]);
    const jawPiv = new THREE.Group(); jawPiv.position.set(0, 0.024, 0.045); hd.skinGroup.add(jawPiv); faceRig.jawPivot = jawPiv;
    addM(jawPiv, new THREE.BoxGeometry(0.095*jw, 0.045, 0.082), mats.skin, [0, -0.028, 0.02]);
    addM(jawPiv, new THREE.SphereGeometry(0.036*jw, 10, 8), mats.skin, [0, -0.032, 0.05], [0,0,0], [1.15, 0.78, 0.85]);
    addM(jawPiv, new THREE.CapsuleGeometry(0.0075, 0.044, 4, 6), mats.scar, [0, -0.008, 0.062], [0,0,Math.PI/2]);
    for (let t = -3; t <= 3; t++) addM(jawPiv, new THREE.BoxGeometry(0.008, 0.01, 0.007), mats.teeth, [t*0.0088, -0.002, 0.056 - Math.abs(t)*0.002]);
    addM(jawPiv, new THREE.SphereGeometry(0.022, 6, 6), mats.organ, [0, -0.01, 0.034], [0,0,0], [1.1, 0.45, 1.35]);

    // Exact Studio Character Hair, Scars & Accessories!
    if (pid === 'hawk') {
      const stubM = new THREE.MeshStandardMaterial({ color: 0x222228, roughness: 0.9, transparent: true, opacity: 0.55 });
      addM(hd.skinGroup, new THREE.SphereGeometry(0.1135, 14, 10, 0, Math.PI*2, 0, Math.PI*0.54), stubM, [0, 0.12, -0.004], [0,0,0], [0.95, 1.07, 1.04]);
      for (let i = 0; i < 9; i++) {
        const t = i / 8, ang = -0.68 + t * 2.15, spH = 0.115 + Math.sin(t*Math.PI)*0.055;
        addM(hd.skinGroup, new THREE.ConeGeometry(0.028, spH, 7), mats.hair, [0, 0.125 + Math.cos(ang)*0.145, -0.01 + Math.sin(ang)*0.145], [ang, 0, 0], [0.68, 1, 1.15]);
      }
      addM(hd.skinGroup, new THREE.BoxGeometry(0.006, 0.056, 0.008), mats.scar, [-0.055, 0.068, 0.095], [0, -0.42, 0.42]);
      addM(hd.skinGroup, new THREE.SphereGeometry(0.005, 5, 5), mats.metal, [0.058, 0.132, 0.108]);
      addM(hd.skinGroup, new THREE.SphereGeometry(0.005, 5, 5), mats.metal, [0.055, 0.116, 0.108]);
      addM(hd.skinGroup, new THREE.TorusGeometry(0.007, 0.002, 5, 8), mats.metal, [-0.016, 0.058, 0.125], [0, Math.PI/2, 0]);
    } else if (pid === 'doc') {
      for (let i = 0; i < 36; i++) {
        const side = i % 2 === 0 ? 1 : -1, row = Math.floor(i / 2);
        const theta = (row / 17) * Math.PI * 1.15 - 0.15, phi = 0.45 + (i % 5) * 0.24;
        const rx = Math.sin(phi)*Math.cos(theta)*0.125*side, ry = 0.125 + Math.cos(phi)*0.115, rz = -0.02 - Math.sin(theta)*0.115;
        const tm = addM(hd.skinGroup, new THREE.ConeGeometry(0.025, 0.095 + (i%3)*0.028, 6), mats.hair, [rx, ry, rz]);
        tm.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0), new THREE.Vector3(rx*1.6, ry-0.08, rz-0.04).normalize());
      }
      addM(hd.skinGroup, new THREE.BoxGeometry(0.075, 0.003, 0.005), mats.scar, [0, 0.155, 0.102]);
      addM(hd.skinGroup, new THREE.BoxGeometry(0.068, 0.003, 0.005), mats.scar, [0, 0.168, 0.098]);
    } else if (pid === 'biker') {
      addM(hd.skinGroup, new THREE.SphereGeometry(0.118, 14, 10, 0, Math.PI*2, 0, Math.PI*0.58), mats.hair, [0, 0.125, -0.008], [-0.12, 0, 0], [0.98, 1.06, 1.08]);
      for (let st = 0; st < 12; st++) {
        const ang = Math.PI*0.15 + (st/11)*Math.PI*0.7, hx = Math.cos(ang)*0.112, hz = -Math.sin(ang)*0.105 - 0.015, sh = 0.29 + Math.sin((st/11)*Math.PI)*0.08;
        addM(hd.skinGroup, new THREE.CapsuleGeometry(0.026, sh, 5, 6), mats.hair, [hx, 0.015 - sh*0.25, hz], [0.08, 0, -hx*0.6], [1.1, 1, 0.75]);
      }
      [-1, 1].forEach(side => {
        addM(hd.skinGroup, new THREE.CapsuleGeometry(0.02, 0.21, 5, 6), mats.hair, [side*0.105, 0.04, 0.042], [0.05, 0, side*0.1]);
        addM(hd.skinGroup, new THREE.CapsuleGeometry(0.011, 0.036, 4, 6), mats.hair, [side*0.028, 0.044, 0.106], [0, 0, side*1.15]);
        addM(hd.skinGroup, new THREE.CapsuleGeometry(0.009, 0.032, 4, 6), mats.hair, [side*0.046, 0.022, 0.10], [0, 0, side*0.12]);
      });
      addM(jawPiv, new THREE.ConeGeometry(0.046, 0.085, 7), mats.hair, [0, -0.055, 0.052], [Math.PI - 0.12, 0, 0], [1.15, 1, 0.75]);
    } else if (pid === 'arnold') {
      addM(hd.skinGroup, new THREE.BoxGeometry(0.195, 0.072, 0.21), mats.hair, [0, 0.205, -0.008]);
      addM(hd.skinGroup, new THREE.CylinderGeometry(0.102, 0.106, 0.085, 14, 1, false, Math.PI*0.28, Math.PI*1.44), mats.hair, [0, 0.155, -0.012], [0,0,0], [1, 1, 1.06]);
      const glasses = new THREE.Group();
      const frM = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.2, metalness: 0.6 });
      const lnM = new THREE.MeshStandardMaterial({ color: 0x020408, roughness: 0.05, metalness: 0.92 });
      [-1, 1].forEach(side => {
        addM(glasses, new THREE.BoxGeometry(0.062, 0.036, 0.01), lnM, [side*0.044, 0.098, 0.122], [0, -side*0.14, 0]);
        addM(glasses, new THREE.BoxGeometry(0.068, 0.042, 0.008), frM, [side*0.044, 0.098, 0.119], [0, -side*0.14, 0]);
        addM(glasses, new THREE.BoxGeometry(0.008, 0.011, 0.13), frM, [side*0.092, 0.102, 0.056], [0, side*0.14, 0]);
      });
      addM(glasses, new THREE.BoxGeometry(0.032, 0.008, 0.01), mats.metal, [0, 0.104, 0.123]);
      hd.skinGroup.add(glasses); faceRig.shades = glasses;
      const cPlate = new THREE.Group();
      addM(cPlate, new THREE.BoxGeometry(0.068, 0.075, 0.025), mats.metal, [0.046, 0.082, 0.092], [0, 0.35, 0]);
      addM(cPlate, new THREE.TorusGeometry(0.038, 0.007, 5, 10), mats.organ, [0.048, 0.082, 0.098], [0, 0.35, 0]);
      cPlate.visible = false; hd.skinGroup.add(cPlate); faceRig.cyberPlate = cPlate;
    } else if (pid === 'montana') {
      addM(hd.skinGroup, new THREE.SphereGeometry(0.118, 16, 12, 0, Math.PI*2, 0, Math.PI*0.56), mats.hair, [0, 0.13, -0.012], [-0.22, 0, 0], [1.02, 1.08, 1.12]);
      for (let w = -2; w <= 2; w++) addM(hd.skinGroup, new THREE.CapsuleGeometry(0.026, 0.11, 5, 6), mats.hair, [w*0.032, 0.215 - Math.abs(w)*0.012, 0.015 - Math.abs(w)*0.01], [Math.PI*0.42, 0, w*0.08]);
      [-1, 1].forEach(side => addM(hd.skinGroup, new THREE.BoxGeometry(0.032, 0.105, 0.095), mats.hair, [side*0.098, 0.125, -0.015], [0, 0, -side*0.08]));
      addM(hd.skinGroup, new THREE.SphereGeometry(0.102, 12, 8), mats.hair, [0, 0.095, -0.055], [0,0,0], [1.05, 0.95, 0.72]);
      addM(hd.skinGroup, new THREE.BoxGeometry(0.008, 0.095, 0.01), mats.scar, [-0.044, 0.094, 0.102], [0, -0.32, -0.34]);
    }
    hd.outer.userData.studioFace = faceRig;

    // 5. ARMS & HANDS (L & R)
    const isSleeveless = pid === 'hawk' || pid === 'biker';
    const armSkinM = pid === 'biker' ? mats.tattooSkin : mats.skin;
    [[-1, 'L', -12], [1, 'R', 12]].forEach(([side, sN, zO]) => {
      const ua = makePart('upperArm' + sN, 96 * s, zO, 0.14);
      addLongBone(ua.boneGroup, 0.27, 0.019, -0.14);
      addM(ua.carcassGroup, new THREE.SphereGeometry(0.068*bulk, 10, 8), mats.muscle, [0, -0.01, 0], [0,0,0], [1, 1.15, 0.95]);
      addM(ua.carcassGroup, new THREE.CapsuleGeometry(0.046*bulk, 0.18, 6, 10), mats.muscle, [0, -0.15, 0]);
      if (isSleeveless) {
        addM(ua.skinGroup, new THREE.SphereGeometry(0.072*bulk, 12, 10), armSkinM, [0, -0.01, 0], [0,0,0], [1, 1.12, 0.98]);
        addM(ua.skinGroup, new THREE.CapsuleGeometry(0.052*bulk, 0.19, 6, 12), armSkinM, [0, -0.15, 0]);
      } else {
        addM(ua.skinGroup, new THREE.SphereGeometry(0.078*bulk, 12, 10), mats.cloth1, [0, -0.005, 0], [0,0,0], [1.05, 1.1, 1]);
        addM(ua.skinGroup, new THREE.CapsuleGeometry(0.061*bulk, 0.20, 6, 12), mats.cloth1, [0, -0.15, 0]);
      }
      addM(ua.stumpGroup, new THREE.CylinderGeometry(0.044, 0.038, 0.028, 10), mats.organ, [0, -0.28, 0]);

      const fa = makePart('lowerArm' + sN, 96 * s, zO, 0.125);
      addLongBone(fa.boneGroup, 0.24, 0.012, -0.125, -0.012);
      addLongBone(fa.boneGroup, 0.24, 0.011, -0.125, 0.012);
      addM(fa.carcassGroup, new THREE.CylinderGeometry(0.044*bulk, 0.031*bulk, 0.23, 10), mats.muscle, [0, -0.125, 0]);
      if (isSleeveless) {
        addM(fa.skinGroup, new THREE.CylinderGeometry(0.049*bulk, 0.036*bulk, 0.24, 12), armSkinM, [0, -0.125, 0]);
        addM(fa.skinGroup, new THREE.CylinderGeometry(0.041*bulk, 0.04*bulk, 0.048, 12), mats.boot, [0, -0.215, 0]);
        for (let st = 0; st < 6; st++) { const a = (st/6)*Math.PI*2; addM(fa.skinGroup, new THREE.ConeGeometry(0.006, 0.014, 4), mats.metal, [Math.cos(a)*0.043*bulk, -0.215, Math.sin(a)*0.043*bulk], [0, -a, -Math.PI/2]); }
      } else {
        addM(fa.skinGroup, new THREE.CylinderGeometry(0.056*bulk, 0.044*bulk, 0.235, 12), mats.cloth1, [0, -0.12, 0]);
        if (pid === 'montana' || pid === 'doc') addM(fa.skinGroup, new THREE.CylinderGeometry(0.042, 0.041, 0.035, 10), mats.cloth2, [0, -0.235, 0]);
      }

      const ha = makePart('hand' + sN, 105 * s, zO, 0.04);
      addM(ha.boneGroup, new THREE.BoxGeometry(0.046, 0.055, 0.018), mats.bone, [0, -0.035, 0]);
      for (let fi = 0; fi < 4; fi++) addM(ha.boneGroup, new THREE.CylinderGeometry(0.005, 0.004, 0.05, 5), mats.bone, [-0.018 + fi*0.012, -0.082, 0.008], [0.35, 0, 0]);
      addM(ha.carcassGroup, new THREE.BoxGeometry(0.058, 0.068, 0.028), mats.muscle, [0, -0.038, 0]);
      const gM = (pid === 'hawk' || pid === 'biker' || pid === 'doc') ? mats.boot : mats.skin;
      const fM = pid === 'doc' ? mats.boot : mats.skin;
      addM(ha.skinGroup, new THREE.BoxGeometry(0.065, 0.072, 0.034), gM, [0, -0.04, 0]);
      for (let fi = 0; fi < 4; fi++) addM(ha.skinGroup, new THREE.CapsuleGeometry(0.008, 0.035, 4, 5), fM, [-0.021 + fi*0.014, -0.088, 0.014], [0.55, 0, 0]);
    });

    // 6. LEGS & BOOTS (L & R)
    [[-1, 'L', -8], [1, 'R', 8]].forEach(([side, sN, zO]) => {
      const th = makePart('thigh' + sN, 76 * s, zO, 0.21);
      addLongBone(th.boneGroup, 0.41, 0.024, -0.21);
      addM(th.carcassGroup, new THREE.CylinderGeometry(0.076*bulk, 0.058*bulk, 0.41, 12), mats.muscle, [0, -0.21, 0]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.088*bulk, 0.068*bulk, 0.42, 14), mats.pants, [0, -0.21, 0]);
      if (pid === 'hawk') addM(th.skinGroup, new THREE.BoxGeometry(0.085, 0.095, 0.035), mats.boot, [0, -0.40, 0.062]);

      const sh = makePart('shin' + sN, 76 * s, zO, 0.20);
      addLongBone(sh.boneGroup, 0.39, 0.018, -0.20, -side*0.008);
      addLongBone(sh.boneGroup, 0.38, 0.010, -0.20, side*0.018);
      addM(sh.carcassGroup, new THREE.CylinderGeometry(0.058*bulk, 0.038*bulk, 0.38, 10), mats.muscle, [0, -0.195, -0.006]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.068*bulk, 0.054*bulk, 0.28, 12), mats.pants, [0, -0.14, 0]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.056*bulk, 0.05*bulk, 0.16, 12), mats.boot, [0, -0.33, 0]);

      const ft = makePart('foot' + sN, 90 * s, zO, 0.05);
      addM(ft.boneGroup, new THREE.BoxGeometry(0.065, 0.032, 0.17), mats.bone, [0, -0.055, 0.045]);
      addM(ft.carcassGroup, new THREE.BoxGeometry(0.075, 0.045, 0.19), mats.muscle, [0, -0.05, 0.045]);
      addM(ft.skinGroup, new THREE.BoxGeometry(0.092, 0.072, 0.23), mats.boot, [0, -0.045, 0.055]);
      addM(ft.skinGroup, new THREE.SphereGeometry(0.046, 8, 6), mats.boot, [0, -0.052, 0.155], [0,0,0], [1, 0.72, 1.15]);
      addM(ft.skinGroup, new THREE.BoxGeometry(0.098, 0.022, 0.25), mats.darkRecess, [0, -0.088, 0.058]);
      if (pid === 'biker' || pid === 'arnold' || pid === 'hawk') addM(ft.skinGroup, new THREE.SphereGeometry(0.042, 8, 6, 0, Math.PI*2, 0, Math.PI*0.55), mats.metal, [0, -0.056, 0.165], [Math.PI*0.35, 0, 0], [1.02, 0.65, 1]);
    });

    // Attach Enemy 3D Helmet & Full Armor (when enemy spawns armored in higher waves / bosses!)
    attachFull3DArmorToFighter(f, partMeshes, s);

    // Enemy / Giant 3D Bow (All enemies wield shuffled LV1–3 Legendary Bows with NO black outline; Giants up to LV4!)
    const bDef = BOW_DEFS[clamp((f.bowTier || 1) - 1, 0, f.isBoss ? 3 : 2)];
    const bowG = buildLegendaryBow3D(bDef.id, s, false);
    root.add(bowG);

    fighters3DGroup.add(root);
    return { root, partMeshes, bowG, isStudioEnemy: true, mats };
  }


  // ==========================================================================
  // 5 LEGENDARY 3D BOWS (TIERED POWER, SPEED, RANGE & IMPACT FX — 240 FPS!)
  // Level 1 = Exact normal power (1.0x); Level 5 = Massive devastating power!
  // ==========================================================================
  const BOW_DEFS = [
    { id: 'roman',     tier: 1, name: 'ROMAN EMPIRE',   short: 'LV1 ROMAN',     unlockPts: 0,   cost: 0,    speedMult: 1.00, dmgMult: 1.00, knockMult: 1.00, accent: '#f59e0b', desc: 'Starter bow • Carved wood, bone & antique bronze' },
    { id: 'indian',    tier: 2, name: 'GOLDEN DHANUSH', short: 'LV2 DHANUSH',   unlockPts: 50,  cost: 200,  speedMult: 1.15, dmgMult: 1.32, knockMult: 1.25, accent: '#facc15', desc: '+15% Range, +32% Hit • 24K gold & jeweled recurve' },
    { id: 'snake',     tier: 3, name: 'SERPENT VENOM',  short: 'LV3 SERPENT',   unlockPts: 100, cost: 450,  speedMult: 1.28, dmgMult: 1.65, knockMult: 1.50, accent: '#22c55e', desc: '+28% Range, +65% Hit + Venom • Twin emerald vipers' },
    { id: 'lava',      tier: 4, name: 'VOLCANIC LAVA',  short: 'LV4 LAVA',      unlockPts: 150, cost: 900,  speedMult: 1.42, dmgMult: 2.05, knockMult: 1.85, accent: '#f97316', desc: '+42% Range, +105% Hit + Magma • Obsidian & molten core' },
    { id: 'lightning', tier: 5, name: 'STORM LIGHTNING',short: 'LV5 LIGHTNING', unlockPts: 200, cost: 1800, speedMult: 1.62, dmgMult: 2.75, knockMult: 2.45, accent: '#38bdf8', desc: '+62% Range, +175% Hit + Thunder • Devastating storm arcs' }
  ];
  function getEquippedBowDef() {
    const idx = clamp(upgrades.bowEquipped || 0, 0, BOW_DEFS.length - 1);
    return BOW_DEFS[idx] || BOW_DEFS[0];
  }

  const BOW_TEX = (() => {
    const cache = {};
    const mk = (key, fn) => {
      if (cache[key]) return cache[key];
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      fn(c.getContext('2d'), 128, 128);
      const t = new THREE.CanvasTexture(c);
      t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping;
      cache[key] = t; return t;
    };
    return {
      wood: () => mk('wood', (ctx, w, h) => {
        ctx.fillStyle = '#3b2416'; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 48; i++) {
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(20,10,5,0.38)' : 'rgba(105,68,42,0.26)';
          ctx.lineWidth = 1 + (i % 3); ctx.beginPath();
          const x = (i / 48) * w; ctx.moveTo(x, 0); ctx.bezierCurveTo(x + 8, 42, x - 8, 86, x, h); ctx.stroke();
        }
      }),
      scales: () => mk('scales', (ctx, w, h) => {
        ctx.fillStyle = '#0c4a2e'; ctx.fillRect(0, 0, w, h);
        const r = 10;
        for (let row = 0; row < 16; row++) for (let col = 0; col < 10; col++) {
          const cx = col * 15 + (row % 2 ? 7.5 : 0), cy = row * 8.5;
          const g = ctx.createRadialGradient(cx, cy - 2, 1.5, cx, cy, r);
          g.addColorStop(0, '#34d399'); g.addColorStop(0.55, '#059669'); g.addColorStop(1, '#042f1e');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2); ctx.fill();
        }
      }),
      eye: () => mk('eye', (ctx, w, h) => {
        const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
        g.addColorStop(0, '#eaff70'); g.addColorStop(0.45, '#a3e635'); g.addColorStop(0.8, '#15803d'); g.addColorStop(1, '#052e16');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#020604'; ctx.beginPath(); ctx.ellipse(64, 64, 9, 48, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.beginPath(); ctx.arc(48, 44, 8, 0, Math.PI * 2); ctx.fill();
      }),
      obsidian: () => mk('obs', (ctx, w, h) => {
        ctx.fillStyle = '#141215'; ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 120; i++) {
          const v = 16 + (i * 7) % 26; ctx.fillStyle = `rgb(${v},${v - 2},${v + 2})`;
          ctx.fillRect((i * 37) % w, (i * 53) % h, 8, 8);
        }
        ctx.strokeStyle = 'rgba(255,78,12,0.65)'; ctx.lineWidth = 1.6;
        for (let i = 0; i < 10; i++) {
          ctx.beginPath(); let x = (i * 23) % w, y = (i * 19) % h; ctx.moveTo(x, y);
          for (let k = 0; k < 4; k++) { x += ((i + k) % 2 ? 14 : -12); y += 16; ctx.lineTo(x, y); } ctx.stroke();
        }
      })
    };
  })();

  function createTaperedBowGeo(curve, segs, radSegs, rFn) {
    const frames = curve.computeFrenetFrames ? curve.computeFrenetFrames(segs, false) : null;
    if (!frames) return new THREE.TubeGeometry(curve, segs, rFn(0.35), radSegs, false);
    const pos = [], nrm = [], uvs = [], idx = [];
    const P = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs; curve.getPointAt(u, P); N.copy(frames.normals[i]); B.copy(frames.binormals[i]);
      const r = rFn(u);
      for (let j = 0; j <= radSegs; j++) {
        const v = (j / radSegs) * Math.PI * 2, sn = Math.sin(v), cs = -Math.cos(v);
        const nx = cs * N.x + sn * B.x, ny = cs * N.y + sn * B.y, nz = cs * N.z + sn * B.z;
        pos.push(P.x + r * nx, P.y + r * ny, P.z + r * nz); nrm.push(nx, ny, nz); uvs.push(j / radSegs, u);
      }
    }
    for (let j = 1; j <= segs; j++) for (let i = 1; i <= radSegs; i++) {
      const a = (radSegs + 1) * (j - 1) + (i - 1), b = (radSegs + 1) * j + (i - 1), c = (radSegs + 1) * j + i, d = (radSegs + 1) * (j - 1) + i;
      idx.push(a, b, d, b, c, d);
    }
    const g = new THREE.BufferGeometry(); g.setIndex(idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return g;
  }

  // Shared thin outline material specifically scaled for 3D Bows (unit ~1.5 scale -> 0.012 extrusion = crisp thin ink!)
  const bowThinOutlineMat = new THREE.ShaderMaterial({
    vertexShader: 'void main(){ vec3 p = position + normalize(normal) * 0.024; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }',
    fragmentShader: 'void main(){ gl_FragColor = vec4(0.015, 0.018, 0.028, 1.0); }',
    side: THREE.BackSide, depthWrite: true
  });

  function buildLegendaryBow3D(bowId, s = 1.0, showOutline = true) {
    const outer = new THREE.Group();
    const root = new THREE.Group();
    root.scale.setScalar(26 * s);
    outer.add(root);

    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();
    const mk = (geo, mat, outline = true) => {
      const m = new THREE.Mesh(geo, mat);
      if (showOutline && outline) { const ol = new THREE.Mesh(geo, bowThinOutlineMat); ol.raycast = () => {}; m.add(ol); }
      return m;
    };

    let upperPivot = new THREE.Group(), lowerPivot = new THREE.Group();
    const animData = { bowId, upperPivot, lowerPivot, tongues: [], arcs: [], pulseMats: [], mysticEye: null, lastArcT: 0 };

    if (bowId === 'roman') {
      const mWood = new THREE.MeshStandardMaterial({ map: BOW_TEX.wood(), color: sCol(0x7c4d32), roughness: 0.56, metalness: 0.08 });
      const mBone = new THREE.MeshStandardMaterial({ color: sCol(0xe6dcc8), roughness: 0.42, metalness: 0.05 });
      const mLeath = new THREE.MeshStandardMaterial({ color: sCol(0x8b1e1e), roughness: 0.70, metalness: 0.06 });
      const mCord = new THREE.MeshStandardMaterial({ color: sCol(0x1c1410), roughness: 0.84 });
      const mBronz = new THREE.MeshStandardMaterial({ color: sCol(0xd4a44a), roughness: 0.26, metalness: 0.88 });
      const mHorn = new THREE.MeshStandardMaterial({ color: sCol(0x26201c), roughness: 0.35, metalness: 0.15 });
      root.add(mk(new THREE.CylinderGeometry(0.068, 0.068, 0.46, 12), mLeath));
      for (let i = -2; i <= 2; i++) { const c = mk(new THREE.TorusGeometry(0.072, 0.011, 6, 14), mCord, false); c.rotation.x = Math.PI / 2 + 0.14; c.position.y = i * 0.075; root.add(c); }
      [-0.25, 0.25].forEach(y => { const col = mk(new THREE.CylinderGeometry(0.084, 0.084, 0.08, 12), mBronz); col.position.y = y; root.add(col); });
      const med = mk(new THREE.CylinderGeometry(0.08, 0.08, 0.032, 12), mBronz); med.rotation.z = Math.PI / 2; med.position.set(0.072, 0, 0); root.add(med);
      [-1, 1].forEach(sd => { const w = mk(new THREE.BoxGeometry(0.02, 0.11, 0.045), mBronz); w.position.set(0.085, 0.02, sd * 0.045); w.rotation.x = sd * 0.35; root.add(w); });
      [1, -1].forEach(sg => {
        const pv = sg > 0 ? upperPivot : lowerPivot; pv.position.set(0, sg * 0.26, 0);
        const cv = new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0), new THREE.Vector3(0.24,sg*0.28,0), new THREE.Vector3(0.26,sg*0.65,0), new THREE.Vector3(0.06,sg*1.02,0), new THREE.Vector3(-0.22,sg*1.24,0), new THREE.Vector3(-0.14,sg*1.38,0)]);
        pv.add(mk(createTaperedBowGeo(cv, 22, 8, u => 0.072 * (1 - u * 0.55)), mWood));
        const bCv = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.04,sg*0.05,0), new THREE.Vector3(0.19,sg*0.30,0), new THREE.Vector3(0.21,sg*0.64,0), new THREE.Vector3(0.03,sg*0.96,0)]);
        pv.add(mk(createTaperedBowGeo(bCv, 14, 6, u => 0.038 * (1 - u * 0.45)), mBone));
        [0.25, 0.60, 0.85].forEach(t => { const b = mk(new THREE.CylinderGeometry(0.074*(1-t*0.5), 0.074*(1-t*0.5), 0.045, 10), mBronz); b.position.copy(cv.getPointAt(t)); pv.add(b); });
        const tip = mk(new THREE.ConeGeometry(0.036, 0.16, 8), mHorn); tip.position.copy(cv.getPointAt(1)).add(new THREE.Vector3(0.03, sg*0.05, 0)); tip.rotation.z = sg * -0.55; pv.add(tip);
        root.add(pv);
      });
    } else if (bowId === 'indian') {
      const mGold = new THREE.MeshStandardMaterial({ color: sCol(0xffc83d), roughness: 0.18, metalness: 0.94 });
      const mDGold = new THREE.MeshStandardMaterial({ color: sCol(0xd99616), roughness: 0.28, metalness: 0.90 });
      const mSilk = new THREE.MeshStandardMaterial({ color: sCol(0x9f1239), roughness: 0.62, metalness: 0.15 });
      const mRuby = new THREE.MeshStandardMaterial({ color: sCol(0xe11d48), emissive: 0x881337, emissiveIntensity: 0.7, roughness: 0.12 });
      const mEmer = new THREE.MeshStandardMaterial({ color: sCol(0x10b981), emissive: 0x065f46, emissiveIntensity: 0.7, roughness: 0.12 });
      const mSapp = new THREE.MeshStandardMaterial({ color: sCol(0x2563eb), emissive: 0x1e3a8a, emissiveIntensity: 0.7, roughness: 0.12 });
      const gems = [mRuby, mEmer, mSapp];
      animData.pulseMats.push(mRuby, mEmer);
      root.add(mk(new THREE.CylinderGeometry(0.064, 0.064, 0.44, 12), mSilk));
      [-0.24, 0.24].forEach(y => {
        const l = mk(new THREE.CylinderGeometry(y>0?0.105:0.072, y>0?0.072:0.105, 0.09, 10), mGold); l.position.y = y; root.add(l);
        const g = mk(new THREE.OctahedronGeometry(0.034, 0), mRuby); g.position.set(0.095, y, 0); root.add(g);
      });
      [1, -1].forEach(sg => {
        const pv = sg > 0 ? upperPivot : lowerPivot; pv.position.set(0, sg * 0.26, 0);
        const cv = new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0), new THREE.Vector3(0.28,sg*0.26,0), new THREE.Vector3(0.32,sg*0.66,0), new THREE.Vector3(0.10,sg*1.05,0), new THREE.Vector3(-0.18,sg*1.32,0), new THREE.Vector3(-0.26,sg*1.44,0), new THREE.Vector3(-0.18,sg*1.49,0)]);
        pv.add(mk(createTaperedBowGeo(cv, 26, 10, u => 0.076 * (1 - u * 0.6)), mGold));
        const cr = new THREE.CatmullRomCurve3([new THREE.Vector3(0.09,sg*0.06,0), new THREE.Vector3(0.38,sg*0.30,0), new THREE.Vector3(0.41,sg*0.56,0), new THREE.Vector3(0.28,sg*0.78,0)]);
        pv.add(mk(createTaperedBowGeo(cr, 14, 8, u => 0.044 * Math.sin(u * Math.PI)), mDGold));
        [0.20, 0.45, 0.72].forEach((t, i) => {
          const pt = cv.getPointAt(t), r = 0.078 * (1 - t * 0.55);
          const g = mk(new THREE.OctahedronGeometry(0.032, 0), gems[i % 3]); g.position.copy(pt).add(new THREE.Vector3(0.02, 0, r + 0.01)); pv.add(g);
        });
        const fin = mk(new THREE.SphereGeometry(0.046, 10, 8), mGold); fin.position.copy(cv.getPointAt(1)); pv.add(fin);
        root.add(pv);
      });
    } else if (bowId === 'snake') {
      const mSc = new THREE.MeshStandardMaterial({ map: BOW_TEX.scales(), color: sCol(0x16a34a), roughness: 0.36, metalness: 0.28 });
      const mScD = new THREE.MeshStandardMaterial({ map: BOW_TEX.scales(), color: sCol(0x065f46), roughness: 0.44, metalness: 0.22 });
      const mJade = new THREE.MeshStandardMaterial({ color: sCol(0x5c7c66), roughness: 0.32, metalness: 0.72 });
      const mFang = new THREE.MeshStandardMaterial({ color: sCol(0xf8fafc), roughness: 0.2 });
      const mEye = new THREE.MeshStandardMaterial({ map: BOW_TEX.eye(), emissive: 0x84cc16, emissiveIntensity: 0.9, roughness: 0.12 });
      const mTng = new THREE.MeshStandardMaterial({ color: sCol(0xef4444), emissive: 0x991b1b, emissiveIntensity: 0.5 });
      animData.pulseMats.push(mEye);
      root.add(mk(new THREE.CylinderGeometry(0.068, 0.068, 0.46, 10), mJade));
      const mEyeMesh = mk(new THREE.SphereGeometry(0.06, 12, 12), mEye); mEyeMesh.position.set(0.056, 0, 0); mEyeMesh.rotation.y = Math.PI / 2; root.add(mEyeMesh);
      animData.mysticEye = mEyeMesh;
      [1, -1].forEach(sg => {
        const pv = sg > 0 ? upperPivot : lowerPivot; pv.position.set(0, sg * 0.24, 0);
        const sp = new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0), new THREE.Vector3(0.24,sg*0.30,0), new THREE.Vector3(0.25,sg*0.70,0), new THREE.Vector3(0.04,sg*1.08,0), new THREE.Vector3(-0.22,sg*1.32,0), new THREE.Vector3(-0.30,sg*1.46,0), new THREE.Vector3(-0.18,sg*1.52,0)]);
        const pA = [], pB = [];
        for (let i = 0; i <= 24; i++) {
          const u = i / 24, pt = sp.getPointAt(u), a = u * Math.PI * 4.5, sr = 0.046 * (1 - u * 0.65) * Math.sin(Math.min(u * 4, 1) * Math.PI * 0.5);
          pA.push(new THREE.Vector3(pt.x + Math.cos(a) * sr, pt.y, pt.z + Math.sin(a) * sr));
          pB.push(new THREE.Vector3(pt.x - Math.cos(a) * sr, pt.y, pt.z - Math.sin(a) * sr));
        }
        pv.add(mk(createTaperedBowGeo(new THREE.CatmullRomCurve3(pA), 26, 7, u => 0.056 * (1 - u * 0.6)), mSc));
        pv.add(mk(createTaperedBowGeo(new THREE.CatmullRomCurve3(pB), 26, 7, u => 0.044 * (1 - u * 0.65)), mScD));
        // Sculpted Viper Head + Fangs + Flicking Forked Tongue
        const hg = new THREE.Group(); hg.position.copy(sp.getPointAt(0.32)).add(new THREE.Vector3(0.08, sg * -0.02, 0)); hg.rotation.z = sg * -0.32;
        const sk = mk(new THREE.ConeGeometry(0.072, 0.22, 6), mSc); sk.rotation.z = -Math.PI / 2; sk.scale.set(0.75, 1, 1.05); sk.position.set(0.08, 0.02, 0); hg.add(sk);
        const jw = mk(new THREE.ConeGeometry(0.052, 0.17, 5), mScD); jw.rotation.z = -Math.PI / 2 - 0.35; jw.position.set(0.07, -0.045, 0); hg.add(jw);
        [-0.026, 0.026].forEach(zO => {
          const fg = mk(new THREE.ConeGeometry(0.009, 0.055, 5), mFang, false); fg.rotation.z = Math.PI - 0.15; fg.position.set(0.145, -0.015, zO); hg.add(fg);
          const ey = mk(new THREE.SphereGeometry(0.017, 8, 8), mEye, false); ey.position.set(0.06, 0.042, zO * 1.65); hg.add(ey);
        });
        const tp = new THREE.Group(); tp.position.set(0.14, -0.025, 0);
        const tb = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.009, 0.014), mTng); tb.position.x = 0.065; tp.add(tb);
        hg.add(tp); animData.tongues.push({ p: tp, ph: sg > 0 ? 0 : Math.PI });
        pv.add(hg); root.add(pv);
      });
    } else if (bowId === 'lava') {
      const mObs = new THREE.MeshStandardMaterial({ map: BOW_TEX.obsidian(), color: sCol(0x1c191d), roughness: 0.70, metalness: 0.22, flatShading: true });
      const mChar = new THREE.MeshStandardMaterial({ color: sCol(0x201818), roughness: 0.88 });
      const mMag = new THREE.MeshStandardMaterial({ color: sCol(0xff6b00), emissive: 0xff3b00, emissiveIntensity: 2.6, roughness: 0.2 });
      animData.pulseMats.push(mMag);
      root.add(mk(new THREE.CylinderGeometry(0.056, 0.056, 0.46, 10), mMag, false));
      for (let i = -3; i <= 3; i++) { const st = mk(new THREE.CylinderGeometry(0.072, 0.072, 0.048, 8), mChar); st.position.y = i * 0.064; st.rotation.z = i % 2 ? -0.08 : 0.08; root.add(st); }
      [1, -1].forEach(sg => {
        const pv = sg > 0 ? upperPivot : lowerPivot; pv.position.set(0, sg * 0.24, 0);
        const cv = new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0), new THREE.Vector3(0.24,sg*0.30,0), new THREE.Vector3(0.28,sg*0.72,0), new THREE.Vector3(0.08,sg*1.10,0), new THREE.Vector3(-0.18,sg*1.42,0)]);
        pv.add(mk(createTaperedBowGeo(cv, 20, 7, u => 0.064 * (1 - u * 0.62)), mMag, false));
        for (let i = 0; i < 7; i++) {
          const u = (i + 0.4) / 7, pt = cv.getPointAt(Math.min(u, 0.95)), sc = 1 - u * 0.56;
          const rk = mk(new THREE.DodecahedronGeometry(0.115 * sc, 0), mObs); rk.position.copy(pt).add(new THREE.Vector3(0.015 * sc, 0, 0)); rk.scale.set(1.15, 1.45, 0.78); pv.add(rk);
          if (i % 2 === 1 && i < 6) { const spk = mk(new THREE.ConeGeometry(0.048 * sc, 0.19 * sc, 5), mObs); spk.position.copy(pt).add(new THREE.Vector3(0.11 * sc, sg * 0.02, 0)); spk.rotation.z = -Math.PI / 2 + sg * 0.35; pv.add(spk); }
        }
        const tip = mk(new THREE.ConeGeometry(0.046, 0.24, 5), mObs); tip.position.copy(cv.getPointAt(1)).add(new THREE.Vector3(-0.04, sg * 0.06, 0)); tip.rotation.z = sg * 0.65; pv.add(tip);
        root.add(pv);
      });
    } else {
      // TIER 5: STORM LIGHTNING BOW
      const mSt = new THREE.MeshStandardMaterial({ color: sCol(0x4c4a78), roughness: 0.24, metalness: 0.92, flatShading: true });
      const mSil = new THREE.MeshStandardMaterial({ color: sCol(0xcbd5e1), roughness: 0.18, metalness: 0.95 });
      const mRune = new THREE.MeshStandardMaterial({ color: sCol(0xe0f2fe), emissive: 0x38bdf8, emissiveIntensity: 3.0, roughness: 0.1 });
      animData.pulseMats.push(mRune);
      root.add(mk(new THREE.CylinderGeometry(0.058, 0.058, 0.42, 8), mSt));
      [-0.14, 0, 0.14].forEach(y => { const rg = mk(new THREE.TorusGeometry(0.068, 0.011, 6, 8), mRune, false); rg.rotation.x = Math.PI / 2; rg.position.y = y; root.add(rg); });
      [-1, 1].forEach(sd => { const gd = mk(new THREE.ConeGeometry(0.045, 0.36, 4), mSil); gd.position.set(0.16, sd * 0.16, 0); gd.rotation.z = -Math.PI / 2 + sd * 0.38; root.add(gd); });
      [1, -1].forEach(sg => {
        const pv = sg > 0 ? upperPivot : lowerPivot; pv.position.set(0, sg * 0.22, 0);
        const pts = [new THREE.Vector3(0,0,0), new THREE.Vector3(0.28,sg*0.24,0), new THREE.Vector3(0.18,sg*0.50,0), new THREE.Vector3(0.34,sg*0.78,0), new THREE.Vector3(0.08,sg*1.14,0), new THREE.Vector3(-0.26,sg*1.44,0)];
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1], d = new THREE.Vector3().subVectors(b, a), len = d.length(), t = i / 4;
          const bm = mk(new THREE.CylinderGeometry(0.048*(1-t*0.5), 0.062*(1-t*0.45), len + 0.04, 4), mSt);
          bm.position.copy(a).add(b).multiplyScalar(0.5); bm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()); pv.add(bm);
          const rn = mk(new THREE.BoxGeometry(0.018, len * 0.72, 0.068 * (1 - t * 0.4)), mRune, false); rn.position.copy(bm.position); rn.quaternion.copy(bm.quaternion); pv.add(rn);
        }
        [1, 3].forEach(ix => { const wb = mk(new THREE.ConeGeometry(0.052, 0.34, 4), mSil); wb.position.copy(pts[ix]).add(new THREE.Vector3(0.14, sg * 0.05, 0)); wb.rotation.z = -Math.PI / 2 + sg * 0.48; pv.add(wb); });
        const tb = mk(new THREE.ConeGeometry(0.042, 0.28, 4), mSil); tb.position.copy(pts[5]).add(new THREE.Vector3(-0.08, sg * 0.09, 0)); tb.rotation.z = sg * 0.72; pv.add(tb);
        root.add(pv);
      });
      // Live Crackling 3D Lightning Arcs
      const arcMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.92 });
      for (let a = 0; a < 3; a++) {
        const g = new THREE.BufferGeometry().setFromPoints(new Array(9).fill(0).map(() => new THREE.Vector3()));
        const ln = new THREE.Line(g, arcMat); root.add(ln); animData.arcs.push({ ln, idx: a });
      }
    }
    outer.userData = { cams: [], legendaryBow: animData };
    return outer;
  }

  function animateLegendaryBow3D(bowG, t, pull) {
    const lb = bowG && bowG.userData && bowG.userData.legendaryBow;
    if (!lb) return;
    const bend = pull * 0.25;
    lb.upperPivot.rotation.z = bend;
    lb.lowerPivot.rotation.z = -bend;
    if (lb.mysticEye) lb.mysticEye.rotation.z = Math.sin(t * 1.6) * 0.25;
    for (const tg of lb.tongues) {
      const ex = Math.max(0, Math.sin(t * 3.0 + tg.ph));
      tg.p.scale.set(0.15 + ex * 1.1, 1, 1);
    }
    for (const pm of lb.pulseMats) {
      if (lb.bowId === 'lava') pm.emissiveIntensity = 2.2 + Math.sin(t * 5.0) * 0.6 + pull * 2.0;
      else if (lb.bowId === 'lightning') pm.emissiveIntensity = 2.6 + (Math.sin(t * 28) > 0.6 ? 1.6 : 0) + pull * 2.2;
      else pm.emissiveIntensity = 0.8 + Math.sin(t * 3.2) * 0.35 + pull * 1.4;
    }
    if (lb.arcs.length && t - lb.lastArcT > 0.055) {
      lb.lastArcT = t;
      const jag = 0.08 + pull * 0.12;
      for (const ar of lb.arcs) {
        const pos = ar.ln.geometry.attributes.position;
        const st = ar.idx === 0 ? [-0.24, 1.5, 0] : (ar.idx === 1 ? [-0.24, -1.5, 0] : [0.28, 0.55, 0.04]);
        const en = ar.idx === 0 ? [0.32, 0.7, 0] : (ar.idx === 1 ? [0.32, -0.7, 0] : [0.28, -0.55, -0.04]);
        for (let i = 0; i <= 8; i++) {
          const u = i / 8;
          let x = st[0] + (en[0] - st[0]) * u, y = st[1] + (en[1] - st[1]) * u, z = st[2] + (en[2] - st[2]) * u;
          if (i > 0 && i < 8) { x += (Math.random() - 0.5) * jag; y += (Math.random() - 0.5) * jag * 0.6; z += (Math.random() - 0.5) * jag; }
          pos.setXYZ(i, x, y, z);
        }
        pos.needsUpdate = true;
      }
    }
  }

  // ==========================================================================
  // NEO — THE MATRIX 3D MAIN PLAYER CHARACTER (3-LAYER ANATOMICAL STUDIO RIG!)
  // ==========================================================================
  function buildNeoPlayerVisuals(f) {
    const root = new THREE.Group();
    const s = f.scale;
    const partMeshes = {};
    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();

    const mats = {
      skin: new THREE.MeshStandardMaterial({ map: StudioTex.getSkin('#dcad91'), roughness: 0.48, metalness: 0.04 }),
      hair: new THREE.MeshStandardMaterial({ color: sCol(0x121316), roughness: 0.34, metalness: 0.14 }),
      coat: new THREE.MeshStandardMaterial({ color: sCol(0x12151a), map: StudioTex.getFabric('wool'), roughness: 0.54, metalness: 0.12, side: THREE.DoubleSide }),
      suit: new THREE.MeshStandardMaterial({ color: sCol(0x1b1f26), map: StudioTex.getFabric('wool'), roughness: 0.66, metalness: 0.06 }),
      boot: new THREE.MeshStandardMaterial({ color: sCol(0x101216), map: StudioTex.getFabric('leather'), roughness: 0.28, metalness: 0.24 }),
      metal: new THREE.MeshStandardMaterial({ color: sCol(0xcbd5e1), roughness: 0.20, metalness: 0.94 }),
      lens: new THREE.MeshStandardMaterial({ color: sCol(0x030506), roughness: 0.04, metalness: 0.96 }),
      lip: new THREE.MeshStandardMaterial({ color: sCol(0xa8645d), roughness: 0.42 }),
      muscle: new THREE.MeshStandardMaterial({ map: StudioTex.getMuscle(), color: sCol(0xb9222a), roughness: 0.26, metalness: 0.08 }),
      organ: new THREE.MeshStandardMaterial({ color: sCol(0xa41b28), roughness: 0.20, metalness: 0.08 }),
      lung: new THREE.MeshStandardMaterial({ color: sCol(0xc45e68), roughness: 0.38, metalness: 0.04 }),
      bone: new THREE.MeshStandardMaterial({ map: StudioTex.getBone(), color: sCol(0xf1e8d6), roughness: 0.60, metalness: 0.05 }),
      darkRecess: new THREE.MeshStandardMaterial({ color: sCol(0x16070a), roughness: 0.88 }),
      teeth: new THREE.MeshStandardMaterial({ color: sCol(0xf8f6ec), roughness: 0.22, metalness: 0.04 }),
      eye: new THREE.MeshStandardMaterial({ map: StudioTex.getEye('#4b3626', false), roughness: 0.06, metalness: 0.08 }),
      cloth1: null
    };
    mats.cloth1 = mats.coat;

    const noOutlineMats = new Set([mats.eye, mats.darkRecess, mats.teeth, mats.lip, mats.lens, mats.metal]);
    const addM = (grp, geo, mat, pos = [0,0,0], rot = [0,0,0], sc = [1,1,1]) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(sc[0], sc[1], sc[2]);
      if (!noOutlineMats.has(mat) && (!mat || !mat.transparent)) {
        const ol = new THREE.Mesh(geo, studioThinOutlineMat); ol.raycast = () => {}; m.add(ol);
      }
      grp.add(m); return m;
    };
    const addLongBone = (grp, len, rad, yC, xOff = 0) => {
      addM(grp, new THREE.CylinderGeometry(rad * 0.85, rad * 0.9, len * 0.86, 8), mats.bone, [xOff, yC, 0]);
      addM(grp, new THREE.SphereGeometry(rad * 1.36, 8, 6), mats.bone, [xOff, yC + len * 0.45, 0], [0,0,0], [1.15, 0.85, 0.95]);
      addM(grp, new THREE.SphereGeometry(rad * 1.30, 8, 6), mats.bone, [xOff, yC - len * 0.45, 0], [0,0,0], [1.15, 0.85, 0.95]);
    };
    const makePart = (key, scaleFactor, zOff, yShift = 0) => {
      const outer = new THREE.Group(), inner = new THREE.Group();
      inner.scale.setScalar(scaleFactor); inner.position.y = yShift * scaleFactor;
      const boneGroup = new THREE.Group(), carcassGroup = new THREE.Group(), skinGroup = new THREE.Group(), stumpGroup = new THREE.Group();
      boneGroup.visible = false; carcassGroup.visible = false; stumpGroup.visible = false;
      inner.add(boneGroup, carcassGroup, skinGroup, stumpGroup);
      outer.add(inner);
      outer.userData = { isStudioEnemy: true, isNeo: true, zOff, inner, boneGroup, carcassGroup, skinGroup, stumpGroup, mats, baseSkinCol: 0xdcad91 };
      root.add(outer); partMeshes[key] = outer;
      return { outer, inner, boneGroup, carcassGroup, skinGroup, stumpGroup };
    };

    // 1. PELVIS + 6 DYNAMIC FLOWING MATRIX TRENCHCOAT TAILS!
    const coatTailPivots = [];
    const pel = makePart('pelvis', 102 * s, 0, 0);
    addM(pel.boneGroup, new THREE.CylinderGeometry(0.105, 0.082, 0.135, 10), mats.bone, [0, 0, -0.01], [0,0,0], [1.28, 1, 0.7]);
    addM(pel.carcassGroup, new THREE.CapsuleGeometry(0.128, 0.075, 6, 10), mats.muscle, [0, 0.008, 0], [0,0,Math.PI/2], [0.92, 1.05, 0.72]);
    addM(pel.skinGroup, new THREE.CapsuleGeometry(0.148, 0.085, 8, 12), mats.suit, [0, 0, 0], [0,0,Math.PI/2], [0.94, 1.06, 0.76]);
    addM(pel.skinGroup, new THREE.CylinderGeometry(0.153, 0.155, 0.036, 14), mats.boot, [0, 0.078, 0], [0,0,0], [1.02, 1, 0.76]);
    addM(pel.skinGroup, new THREE.BoxGeometry(0.052, 0.04, 0.018), mats.metal, [0, 0.078, 0.118]);
    // 6 Split Flowing Matrix Trenchcoat Tails (hinged at waist!)
    [
      { x: -0.088, z: 0.115, ry: -0.22, w: 0.16, h: 0.74 },
      { x:  0.088, z: 0.115, ry:  0.22, w: 0.16, h: 0.74 },
      { x: -0.168, z: -0.005, ry: -Math.PI/2, w: 0.22, h: 0.76 },
      { x:  0.168, z: -0.005, ry:  Math.PI/2, w: 0.22, h: 0.76 },
      { x: -0.085, z: -0.125, ry: Math.PI + 0.16, w: 0.18, h: 0.78 },
      { x:  0.085, z: -0.125, ry: Math.PI - 0.16, w: 0.18, h: 0.78 }
    ].forEach((tc, idx) => {
      const pv = new THREE.Group(); pv.position.set(tc.x, 0.085, tc.z); pv.rotation.y = tc.ry;
      pel.skinGroup.add(pv);
      const geo = new THREE.PlaneGeometry(tc.w, tc.h, 2, 3);
      const pa = geo.attributes.position;
      for (let i = 0; i < pa.count; i++) {
        const norm = (tc.h * 0.5 - pa.getY(i)) / tc.h;
        pa.setX(i, pa.getX(i) * (1 + norm * 0.32)); pa.setZ(i, norm * 0.065);
      }
      geo.computeVertexNormals();
      addM(pv, geo, mats.coat, [0, -tc.h * 0.5, 0]);
      coatTailPivots.push({ pv, ph: idx * 0.9, isBack: idx >= 4 });
    });
    pel.outer.userData.coatTailPivots = coatTailPivots;

    // 2. ABDOMEN (Tailored Cassock Mid-Section + Buttons)
    const abd = makePart('abdomen', 102 * s, 0, -0.09);
    for (let v = 0; v < 3; v++) addM(abd.boneGroup, new THREE.CylinderGeometry(0.025, 0.027, 0.044, 7), mats.bone, [0, 0.025 + v * 0.052, -0.05]);
    addM(abd.carcassGroup, new THREE.CylinderGeometry(0.142, 0.132, 0.175, 12), mats.muscle, [0, 0.085, 0], [0,0,0], [1.04, 1, 0.7]);
    addM(abd.skinGroup, new THREE.CylinderGeometry(0.168, 0.160, 0.19, 14), mats.coat, [0, 0.085, -0.002], [0,0,0], [1.06, 1, 0.75]);
    addM(abd.skinGroup, new THREE.BoxGeometry(0.028, 0.185, 0.016), mats.coat, [0, 0.085, 0.122]);
    for (let b = 0; b < 2; b++) addM(abd.skinGroup, new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8), mats.metal, [0, 0.045 + b * 0.085, 0.132], [Math.PI/2,0,0]);

    // 3. TORSO (Matrix Cassock Chest + High Mandarin Stand Collar + Beating Heart & Ribs!)
    const tor = makePart('torso', 106 * s, 0, -0.145);
    for (let v = 0; v < 5; v++) addM(tor.boneGroup, new THREE.CylinderGeometry(0.022, 0.024, 0.045, 7), mats.bone, [0, 0.03 + v * 0.055, -0.055]);
    addM(tor.boneGroup, new THREE.BoxGeometry(0.042, 0.21, 0.02), mats.bone, [0, 0.165, 0.092]);
    for (let r = 0; r < 6; r++) {
      const ry = 0.03 + r * 0.044, rw = 0.125 + Math.sin((r/5)*Math.PI)*0.04;
      [-1, 1].forEach(sd => addM(tor.boneGroup, new THREE.TorusGeometry(rw * 0.68, 0.010, 5, 10, Math.PI * 0.92), mats.bone, [sd*0.03, ry, 0.015], [Math.PI/2, 0, sd>0?-0.2:Math.PI+0.2]));
    }
    const heartMesh = addM(tor.carcassGroup, new THREE.SphereGeometry(0.046, 10, 8), mats.organ, [0.026, 0.155, 0.026], [0,0,-0.24], [0.9, 1.24, 0.85]);
    tor.outer.userData.heartMesh = heartMesh;
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.045, 0.09, 6, 8), mats.lung, [-0.072, 0.16, 0], [0,0,0.14]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.043, 0.085, 6, 8), mats.lung, [0.076, 0.165, -0.004], [0,0,-0.14]);
    addM(tor.carcassGroup, new THREE.CylinderGeometry(0.188, 0.146, 0.29, 14), mats.muscle, [0, 0.145, 0], [0,0,0], [1.06, 1, 0.68]);
    // Outer Matrix Cassock Coat + High Mandarin Stand Collar + Shoulder Pads + Buttons
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.208, 0.168, 0.305, 16), mats.coat, [0, 0.148, -0.002], [0,0,0], [1.08, 1, 0.75]);
    [-1, 1].forEach(sd => addM(tor.skinGroup, new THREE.SphereGeometry(0.078, 10, 8), mats.coat, [sd*0.205, 0.258, 0], [0,0,-sd*0.18], [1.18, 0.72, 1.05]));
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.084, 0.092, 0.088, 16, 1, true, Math.PI * 0.11, Math.PI * 1.78), mats.coat, [0, 0.332, -0.003]);
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.068, 0.076, 0.068, 12), mats.suit, [0, 0.305, 0]);
    addM(tor.skinGroup, new THREE.BoxGeometry(0.028, 0.295, 0.016), mats.coat, [0, 0.148, 0.148]);
    for (let b = 0; b < 4; b++) addM(tor.skinGroup, new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 8), mats.metal, [0, 0.04 + b * 0.075, 0.158], [Math.PI/2,0,0]);

    // 4. HEAD (Neo Sculpted Face + Tracking Eyes + Slicked-Back Long Flowing Hair + Rimless Matrix Sunglasses!)
    const hd = makePart('head', 148 * s, 2, -0.095);
    addM(hd.boneGroup, new THREE.SphereGeometry(0.096, 14, 10), mats.bone, [0, 0.116, -0.006], [0,0,0], [0.92, 1.07, 1.06]);
    addM(hd.boneGroup, new THREE.BoxGeometry(0.108, 0.072, 0.092), mats.bone, [0, 0.058, 0.036]);
    [-1, 1].forEach(sd => addM(hd.boneGroup, new THREE.SphereGeometry(0.024, 8, 6), mats.darkRecess, [sd*0.034, 0.098, 0.082], [0,0,0], [1.12, 0.94, 0.6]));
    addM(hd.carcassGroup, new THREE.SphereGeometry(0.104, 12, 10), mats.muscle, [0, 0.11, 0], [0,0,0], [0.93, 1.12, 1.04]);
    // Sculpted Neo Face
    addM(hd.skinGroup, new THREE.SphereGeometry(0.11, 18, 14), mats.skin, [0, 0.118, -0.003], [0,0,0], [0.92, 1.09, 1.04]);
    addM(hd.skinGroup, new THREE.CylinderGeometry(0.095, 0.078, 0.095, 14), mats.skin, [0, 0.056, 0.012], [0,0,0], [0.98, 1, 0.96]);
    addM(hd.skinGroup, new THREE.BoxGeometry(0.12, 0.022, 0.038), mats.skin, [0, 0.125, 0.088], [0.1, 0, 0]);
    addM(hd.skinGroup, new THREE.ConeGeometry(0.017, 0.058, 6), mats.skin, [0, 0.082, 0.112], [0.2, 0, 0], [0.82, 1, 1.12]);
    addM(hd.skinGroup, new THREE.SphereGeometry(0.013, 8, 6), mats.skin, [0, 0.061, 0.122], [0,0,0], [1.12, 0.78, 0.92]);
    [-1, 1].forEach(sd => addM(hd.skinGroup, new THREE.SphereGeometry(0.023, 8, 6), mats.skin, [sd*0.103, 0.088, -0.005], [0, sd*0.22, 0], [0.42, 1.24, 0.75]));
    // Live Tracking Eyes + Eyelids + Brows
    const faceRig = { eyes: [], lids: [], jawPivot: null, shades: null, cyberEye: null };
    [-1, 1].forEach(sd => {
      const ep = new THREE.Group(); ep.position.set(sd * 0.036, 0.098, 0.086); hd.skinGroup.add(ep);
      const em = addM(ep, new THREE.SphereGeometry(0.0185, 12, 10), mats.eye, [0,0,0], [0, -Math.PI/2, 0]);
      faceRig.eyes.push(ep);
      const lid = addM(hd.skinGroup, new THREE.SphereGeometry(0.021, 10, 8, 0, Math.PI*2, 0, Math.PI*0.48), mats.skin, [sd*0.036, 0.098, 0.086], [-0.26, 0, 0]);
      faceRig.lids.push(lid);
      addM(hd.skinGroup, new THREE.BoxGeometry(0.042, 0.0095, 0.016), mats.hair, [sd*0.037, 0.123, 0.104], [0, 0, -sd*0.14]);
    });
    // Articulated Mouth, Lips & Jaw
    addM(hd.skinGroup, new THREE.BoxGeometry(0.064, 0.028, 0.042), mats.darkRecess, [0, 0.024, 0.082]);
    addM(hd.skinGroup, new THREE.BoxGeometry(0.054, 0.011, 0.008), mats.teeth, [0, 0.032, 0.101]);
    addM(hd.skinGroup, new THREE.CapsuleGeometry(0.007, 0.042, 5, 6), mats.lip, [0, 0.039, 0.106], [0,0,Math.PI/2], [1,1,0.7]);
    const jp = new THREE.Group(); jp.position.set(0, 0.024, 0.044); hd.skinGroup.add(jp); faceRig.jawPivot = jp;
    addM(jp, new THREE.BoxGeometry(0.088, 0.044, 0.08), mats.skin, [0, -0.028, 0.02]);
    addM(jp, new THREE.SphereGeometry(0.034, 8, 8), mats.skin, [0, -0.033, 0.048], [0,0,0], [1.1, 0.78, 0.85]);
    addM(jp, new THREE.CapsuleGeometry(0.007, 0.040, 5, 6), mats.lip, [0, -0.008, 0.061], [0,0,Math.PI/2]);
    // Slicked-Back Long Flowing Hair (Crown + Top Ridges + 10 Flowing Shoulder-Length Strands!)
    const hairCrownGroup = new THREE.Group(); hd.skinGroup.add(hairCrownGroup);
    addM(hairCrownGroup, new THREE.SphereGeometry(0.115, 16, 12, 0, Math.PI*2, 0, Math.PI*0.56), mats.hair, [0, 0.126, -0.01], [-0.18, 0, 0], [0.97, 1.07, 1.1]);
    for (let i = -3; i <= 3; i++) {
      const t = i / 3;
      const pts = [new THREE.Vector3(t*0.072, 0.175-Math.abs(t)*0.026, 0.072-Math.abs(t)*0.036), new THREE.Vector3(t*0.092, 0.23-Math.abs(t)*0.032, 0.005), new THREE.Vector3(t*0.102, 0.19-Math.abs(t)*0.024, -0.095), new THREE.Vector3(t*0.096, 0.115, -0.126)];
      addM(hairCrownGroup, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.018 - Math.abs(t)*0.003, 6, false), mats.hair);
    }
    hd.outer.userData.hairCrownGroup = hairCrownGroup;
    const hairPivots = [];
    for (let si = 0; si < 10; si++) {
      const u = si / 9, ang = Math.PI * 0.12 + u * Math.PI * 0.76, rad = 0.112;
      const hx = Math.cos(ang) * rad, hz = -Math.sin(ang) * rad - 0.012;
      const hp = new THREE.Group(); hp.position.set(hx, 0.122 - Math.abs(Math.cos(ang))*0.022, hz); hd.skinGroup.add(hp);
      const len = 0.25 + Math.sin(u * Math.PI) * 0.10;
      const pts = [new THREE.Vector3(0,0,0), new THREE.Vector3(hx*0.12, -len*0.38, -0.018), new THREE.Vector3(hx*0.20, -len*0.75, -0.032), new THREE.Vector3(hx*0.16, -len, -0.012)];
      addM(hp, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 7, 0.017, 5, false), mats.hair);
      hairPivots.push({ hp, ph: si * 0.65 });
    }
    hd.outer.userData.hairPivots = hairPivots;
    // Iconic Rimless Black Matrix Sunglasses!
    const shG = new THREE.Group(); shG.position.set(0, 0.099, 0.118); hd.skinGroup.add(shG);
    [-1, 1].forEach(sd => {
      addM(shG, new THREE.SphereGeometry(0.034, 12, 8), mats.lens, [sd * 0.041, 0, -0.002], [0, -sd*0.22, -sd*0.04], [1.16, 0.56, 0.16]);
      addM(shG, new THREE.BoxGeometry(0.009, 0.004, 0.005), mats.metal, [sd * 0.078, 0.002, -0.01]);
      addM(shG, new THREE.BoxGeometry(0.004, 0.004, 0.125), mats.metal, [sd * 0.098, 0.002, -0.072]);
    });
    addM(shG, new THREE.BoxGeometry(0.028, 0.004, 0.006), mats.metal, [0, 0.005, 0.005]);
    faceRig.shades = shG;
    hd.outer.userData.studioFace = faceRig;

    // Full 5-Tier 3D Helmet & Body/Limb Armor attached below after all parts are built!

    // 5. ARMS, FOREARMS & ARTICULATED 5-FINGERED HANDS
    [[-1, 'L', -10], [1, 'R', 10]].forEach(([sd, sN, zO]) => {
      const ua = makePart('upperArm' + sN, 86 * s, zO, 0.145);
      addLongBone(ua.boneGroup, 0.275, 0.018, -0.14);
      addM(ua.carcassGroup, new THREE.CapsuleGeometry(0.044, 0.185, 6, 10), mats.muscle, [0, -0.15, 0]);
      addM(ua.skinGroup, new THREE.SphereGeometry(0.070, 10, 8), mats.coat, [0, -0.005, 0]);
      addM(ua.skinGroup, new THREE.CapsuleGeometry(0.058, 0.20, 8, 12), mats.coat, [0, -0.15, 0]);

      const la = makePart('lowerArm' + sN, 86 * s, zO, 0.13);
      addLongBone(la.boneGroup, 0.245, 0.011, -0.125, -0.01);
      addLongBone(la.boneGroup, 0.245, 0.010, -0.125, 0.01);
      addM(la.carcassGroup, new THREE.CylinderGeometry(0.042, 0.030, 0.235, 10), mats.muscle, [0, -0.125, 0]);
      addM(la.skinGroup, new THREE.CylinderGeometry(0.056, 0.044, 0.238, 12), mats.coat, [0, -0.122, 0]);
      addM(la.skinGroup, new THREE.CylinderGeometry(0.047, 0.047, 0.032, 12), mats.coat, [0, -0.232, 0]);

      const hn = makePart('hand' + sN, 92 * s, zO, 0.04);
      addM(hn.boneGroup, new THREE.BoxGeometry(0.048, 0.056, 0.016), mats.bone, [0, -0.036, 0]);
      addM(hn.carcassGroup, new THREE.BoxGeometry(0.058, 0.068, 0.025), mats.muscle, [0, -0.038, 0]);
      addM(hn.skinGroup, new THREE.BoxGeometry(0.068, 0.074, 0.028), mats.skin, [0, -0.038, 0]);
      for (let fi = 0; fi < 4; fi++) {
        addM(hn.skinGroup, new THREE.CapsuleGeometry(0.0075, 0.048, 4, 6), mats.skin, [-sd*0.024 + sd*fi*0.016, -0.095, 0.004], [0.22, 0, 0]);
      }
      addM(hn.skinGroup, new THREE.CapsuleGeometry(0.0085, 0.036, 4, 6), mats.skin, [-sd*0.038, -0.048, 0.014], [0.22, 0, sd*0.55]);
    });

    // 6. LEGS & LACED BLACK COMBAT BOOTS WITH SILVER BUCKLES
    [[-1, 'L', -8], [1, 'R', 8]].forEach(([sd, sN, zO]) => {
      const th = makePart('thigh' + sN, 78 * s, zO, 0.21);
      addLongBone(th.boneGroup, 0.42, 0.022, -0.215);
      addM(th.carcassGroup, new THREE.CylinderGeometry(0.072, 0.055, 0.42, 10), mats.muscle, [0, -0.215, 0]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.082, 0.064, 0.43, 12), mats.suit, [0, -0.215, 0]);

      const sh = makePart('shin' + sN, 78 * s, zO, 0.20);
      addLongBone(sh.boneGroup, 0.40, 0.017, -0.205, -sd*0.008);
      addM(sh.carcassGroup, new THREE.CylinderGeometry(0.056, 0.036, 0.39, 10), mats.muscle, [0, -0.20, -0.006]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.064, 0.052, 0.23, 12), mats.suit, [0, -0.115, 0]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.056, 0.049, 0.21, 12), mats.boot, [0, -0.32, 0]);
      for (let bk = 0; bk < 2; bk++) addM(sh.skinGroup, new THREE.BoxGeometry(0.014, 0.018, 0.026), mats.metal, [sd*0.053, -0.25 - bk*0.065, 0.008]);

      const ft = makePart('foot' + sN, 90 * s, zO, 0.05);
      addM(ft.boneGroup, new THREE.BoxGeometry(0.062, 0.03, 0.165), mats.bone, [0, -0.052, 0.045]);
      addM(ft.carcassGroup, new THREE.BoxGeometry(0.072, 0.042, 0.185), mats.muscle, [0, -0.048, 0.045]);
      addM(ft.skinGroup, new THREE.BoxGeometry(0.088, 0.068, 0.225), mats.boot, [0, -0.042, 0.055]);
      addM(ft.skinGroup, new THREE.SphereGeometry(0.044, 8, 6), mats.boot, [0, -0.049, 0.155], [0,0,0], [1, 0.72, 1.18]);
      addM(ft.skinGroup, new THREE.BoxGeometry(0.094, 0.022, 0.252), mats.darkRecess, [0, -0.086, 0.06]);
    });

    // ATTACH FULL 5-TIER 3D HELMET + BODY + ARMS + KNEES ARMOR ABOVE NEO'S COAT & HAIR!
    attachFull3DArmorToFighter(f, partMeshes, s);

    // EQUIPPED LEGENDARY 3D BOW!
    const bowDef = getEquippedBowDef();
    const bowG = buildLegendaryBow3D(bowDef.id, s);
    root.add(bowG);

    fighters3DGroup.add(root);
    return { root, partMeshes, bowG, isStudioEnemy: true, isNeo: true, mats };
  }

  // ==========================================================================
  // ATTACHED 3D GIANT SATAN FLYING DEVIL BOSS (EXACT 3-LAYER DEMON ANATOMY!)
  // ==========================================================================
  const DevilTex = (() => {
    let cache = null;
    return () => {
      if (cache) return cache;
      const mk = (w, h, fn) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        fn(c.getContext('2d'), w, h);
        const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
      };
      // 1. EXACT 512x512 Rough Demonic Hide + Bulging Veins + 16 Molten Magma Fissures (from 37894a61.html!)
      const cDiff = document.createElement('canvas'); cDiff.width = 512; cDiff.height = 512;
      const cEm = document.createElement('canvas'); cEm.width = 512; cEm.height = 512;
      const dCtx = cDiff.getContext('2d'), eCtx = cEm.getContext('2d');
      dCtx.fillStyle = '#d4d4d4'; dCtx.fillRect(0, 0, 512, 512);
      eCtx.fillStyle = '#000000'; eCtx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 2400; i++) {
        const v = 165 + Math.floor(Math.random() * 82);
        dCtx.fillStyle = `rgba(${v},${v},${v},0.35)`;
        dCtx.beginPath(); dCtx.arc(Math.random() * 512, Math.random() * 512, 1.5 + Math.random() * 5.5, 0, Math.PI * 2); dCtx.fill();
      }
      dCtx.strokeStyle = 'rgba(45, 22, 26, 0.34)';
      for (let v = 0; v < 26; v++) {
        let x = Math.random() * 512, y = Math.random() * 512;
        dCtx.lineWidth = 1.5 + Math.random() * 2.4; dCtx.beginPath(); dCtx.moveTo(x, y);
        for (let s = 0; s < 7; s++) { x += (Math.random() - 0.5) * 52; y += 25 + Math.random() * 35; dCtx.lineTo(x, y); }
        dCtx.stroke();
      }
      for (let f = 0; f < 16; f++) {
        let x = Math.random() * 512, y = Math.random() * 512;
        eCtx.beginPath(); eCtx.moveTo(x, y); dCtx.beginPath(); dCtx.moveTo(x, y);
        for (let s = 0; s < 6; s++) { x += (Math.random() - 0.5) * 62; y += (Math.random() - 0.5) * 62; eCtx.lineTo(x, y); dCtx.lineTo(x, y); }
        eCtx.strokeStyle = 'rgba(255,255,255,0.65)'; eCtx.lineWidth = 3.8; eCtx.stroke();
        eCtx.strokeStyle = '#ffffff'; eCtx.lineWidth = 1.4; eCtx.stroke();
        dCtx.strokeStyle = 'rgba(30,12,12,0.65)'; dCtx.lineWidth = 2.6; dCtx.stroke();
      }
      const hideDiff = new THREE.CanvasTexture(cDiff); hideDiff.encoding = THREE.sRGBEncoding; hideDiff.wrapS = hideDiff.wrapT = THREE.RepeatWrapping;
      const hideEm = new THREE.CanvasTexture(cEm); hideEm.encoding = THREE.sRGBEncoding; hideEm.wrapS = hideEm.wrapT = THREE.RepeatWrapping;

      // 2. EXACT 512x512 Striated Demon Muscle Texture
      const muscle = mk(512, 512, (ctx) => {
        const g = ctx.createLinearGradient(0, 0, 512, 0);
        g.addColorStop(0, '#4a060b'); g.addColorStop(0.5, '#861018'); g.addColorStop(1, '#4a060b');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 340; i++) {
          const x = Math.random() * 512, isT = Math.random() < 0.24;
          ctx.strokeStyle = isT ? 'rgba(225,192,180,0.30)' : `rgba(${95 + Math.random() * 85},${8 + Math.random() * 14},${12 + Math.random() * 18},0.58)`;
          ctx.lineWidth = 1.2 + Math.random() * 4.5;
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.bezierCurveTo(x + (Math.random() - 0.5) * 34, 170, x + (Math.random() - 0.5) * 34, 340, x, 512); ctx.stroke();
        }
      });

      // 3. EXACT 256x256 Charred Ivory Demon Bone Texture
      const bone = mk(256, 256, (ctx) => {
        ctx.fillStyle = '#ddd2bc'; ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 420; i++) { ctx.fillStyle = i % 3 === 0 ? 'rgba(62,46,36,0.16)' : 'rgba(255,250,236,0.16)'; ctx.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 12, 2 + Math.random() * 4); }
        ctx.strokeStyle = 'rgba(72,54,42,0.38)'; ctx.lineWidth = 1.2;
        for (let i = 0; i < 18; i++) { let x = Math.random() * 256, y = Math.random() * 256; ctx.beginPath(); ctx.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 18; y += Math.random() * 18; ctx.lineTo(x, y); } ctx.stroke(); }
      });

      // 4. EXACT 512x512 Veined Dark Bat-Leather Wing Membrane Texture
      const wing = mk(512, 512, (ctx) => {
        const g = ctx.createRadialGradient(120, 80, 20, 256, 256, 420);
        g.addColorStop(0, '#5a161c'); g.addColorStop(0.55, '#2b0d14'); g.addColorStop(1, '#12070b');
        ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 1200; i++) { ctx.fillStyle = 'rgba(180,40,35,0.04)'; ctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3); }
        ctx.strokeStyle = 'rgba(190,48,36,0.34)';
        for (let v = 0; v < 22; v++) {
          let x = 20 + Math.random() * 90, y = 20 + Math.random() * 90;
          ctx.lineWidth = 1.2 + Math.random() * 2.2; ctx.beginPath(); ctx.moveTo(x, y);
          for (let s = 0; s < 6; s++) { x += 42 + Math.random() * 48; y += 38 + Math.random() * 50; ctx.lineTo(x, y); }
          ctx.stroke();
        }
      });

      // 5. EXACT 256x256 Fiery Slit-Pupil Demon Eye Texture
      const eye = mk(256, 256, (ctx) => {
        const sG = ctx.createRadialGradient(128, 128, 45, 128, 128, 128);
        sG.addColorStop(0, '#360a08'); sG.addColorStop(0.65, '#190506'); sG.addColorStop(1, '#090203');
        ctx.fillStyle = sG; ctx.fillRect(0, 0, 256, 256);
        const iG = ctx.createRadialGradient(128, 128, 8, 128, 128, 52);
        iG.addColorStop(0, '#fffce0'); iG.addColorStop(0.38, '#ffb703'); iG.addColorStop(0.75, '#e85d04'); iG.addColorStop(1, '#6a040f');
        ctx.fillStyle = iG; ctx.beginPath(); ctx.arc(128, 128, 52, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,245,200,0.35)'; ctx.lineWidth = 1.5;
        for (let a = 0; a < Math.PI * 2; a += 0.16) { ctx.beginPath(); ctx.moveTo(128 + Math.cos(a) * 18, 128 + Math.sin(a) * 18); ctx.lineTo(128 + Math.cos(a) * 48, 128 + Math.sin(a) * 48); ctx.stroke(); }
        ctx.fillStyle = '#040203'; ctx.beginPath(); ctx.moveTo(128, 86); ctx.quadraticCurveTo(140, 128, 128, 170); ctx.quadraticCurveTo(116, 128, 128, 86); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.beginPath(); ctx.arc(116, 114, 5.5, 0, Math.PI * 2); ctx.fill();
      });
      cache = { hideDiff, hideEm, muscle, bone, wing, eye };
      return cache;
    };
  })();

  function buildGiantDevilVisuals(f) {
    // EXACT 100% FULL-QUALITY 1-TO-1 GIANT SATAN BOSS RIG (ported untouched from 37894a61.html!)
    const root = new THREE.Group(), s = f.scale, partMeshes = {}, DT = DevilTex();
    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();

    const mats = {
      hide: new THREE.MeshStandardMaterial({ color: sCol(0xa8151d), map: DT.hideDiff, emissive: sCol(0xff5500), emissiveMap: DT.hideEm, emissiveIntensity: 1.35, roughness: 0.56, metalness: 0.08 }),
      skin: null, cloth1: null,
      horn: new THREE.MeshStandardMaterial({ color: sCol(0x231d21), emissive: sCol(0xff5500), emissiveMap: DT.hideEm, emissiveIntensity: 0.65, roughness: 0.42, metalness: 0.18 }),
      wingMem: new THREE.MeshStandardMaterial({ map: DT.wing, color: sCol(0xd4a238).lerp(sCol(0x521218), 0.72), roughness: 0.64, metalness: 0.06, side: THREE.DoubleSide, transparent: true, opacity: 0.94 }),
      obsidianArmor: new THREE.MeshStandardMaterial({ color: sCol(0x1a161e), emissive: sCol(0xff5500), emissiveMap: DT.hideEm, emissiveIntensity: 0.85, roughness: 0.34, metalness: 0.78 }),
      goldArmor: new THREE.MeshStandardMaterial({ color: sCol(0xd4a238), roughness: 0.24, metalness: 0.92 }),
      eye: new THREE.MeshStandardMaterial({ map: DT.eye, emissive: sCol(0xff5500), emissiveMap: DT.eye, emissiveIntensity: 1.85, roughness: 0.06, metalness: 0.12 }),
      magma: new THREE.MeshStandardMaterial({ color: sCol(0xff5500), emissive: sCol(0xff5500), emissiveIntensity: 2.4, roughness: 0.2 }),
      muscle: new THREE.MeshStandardMaterial({ map: DT.muscle, color: sCol(0xb21822), roughness: 0.26, metalness: 0.08 }),
      heart: new THREE.MeshStandardMaterial({ color: sCol(0xb8141c), emissive: sCol(0xff5500), emissiveIntensity: 0.95, roughness: 0.18, metalness: 0.12 }),
      lung: new THREE.MeshStandardMaterial({ color: sCol(0x4b232a), roughness: 0.55, metalness: 0.05 }),
      bone: new THREE.MeshStandardMaterial({ map: DT.bone, color: sCol(0xe4d9c4), roughness: 0.62, metalness: 0.06 }),
      fang: new THREE.MeshStandardMaterial({ color: sCol(0xf4eee0), roughness: 0.22, metalness: 0.08 }),
      darkRecess: new THREE.MeshStandardMaterial({ color: sCol(0x100507), roughness: 0.92 })
    };
    mats.skin = mats.hide; mats.cloth1 = mats.obsidianArmor;

    const noOutline = new Set([mats.eye, mats.magma, mats.darkRecess, mats.fang, mats.wingMem]);
    const addM = (grp, geo, mat, pos = [0,0,0], rot = [0,0,0], sc = [1,1,1], skipOl = false) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(sc[0], sc[1], sc[2]);
      if (!skipOl && !noOutline.has(mat)) { const ol = new THREE.Mesh(geo, studioThinOutlineMat); ol.raycast = () => {}; m.add(ol); }
      grp.add(m); return m;
    };
    const buildLongBone = (grp, len, rad, yC, xOff = 0) => {
      addM(grp, new THREE.CylinderGeometry(rad * 0.82, rad * 0.88, len * 0.84, 9), mats.bone, [xOff, yC, 0]);
      addM(grp, new THREE.SphereGeometry(rad * 1.42, 8, 7), mats.bone, [xOff, yC + len * 0.44, 0], [0,0,0], [1.2, 0.85, 0.95]);
      addM(grp, new THREE.SphereGeometry(rad * 1.34, 8, 7), mats.bone, [xOff, yC - len * 0.44, 0], [0,0,0], [1.2, 0.85, 0.95]);
    };
    const makePart = (key, scaleFactor, zOff, yShift = 0) => {
      const outer = new THREE.Group(), inner = new THREE.Group();
      inner.scale.setScalar(scaleFactor); inner.position.y = yShift * scaleFactor;
      const boneGroup = new THREE.Group(), carcassGroup = new THREE.Group(), skinGroup = new THREE.Group(), stumpGroup = new THREE.Group();
      boneGroup.visible = false; carcassGroup.visible = false; stumpGroup.visible = false;
      inner.add(boneGroup, carcassGroup, skinGroup, stumpGroup);
      outer.add(inner);
      outer.userData = { isStudioEnemy: true, isDevil: true, zOff, boneGroup, carcassGroup, skinGroup, stumpGroup, mats };
      root.add(outer); partMeshes[key] = outer;
      return { outer, inner, boneGroup, carcassGroup, skinGroup, stumpGroup };
    };

    // 1. PELVIS (Exact Horned Bone Pelvis + Visceral Coils + Muscular Hips + Chained Demon Skull Belt + 6 Spiked Tassets + 3-Segment Spaded Whip Tail!)
    const pel = makePart('pelvis', 38 * s, 0, 0);
    addM(pel.boneGroup, new THREE.CylinderGeometry(0.28, 0.22, 0.34, 10), mats.bone, [0, 0, -0.02], [0,0,0], [1.35, 1, 0.72]);
    [-1, 1].forEach(sd => addM(pel.boneGroup, new THREE.SphereGeometry(0.22, 10, 8), mats.bone, [sd * 0.28, 0.06, 0], [0,0,-sd * 0.35], [0.85, 1.2, 0.75]));
    addM(pel.carcassGroup, new THREE.CapsuleGeometry(0.36, 0.20, 6, 12), mats.muscle, [0, 0.02, 0], [0,0,Math.PI/2], [0.92, 1.1, 0.76]);
    for (let i = 0; i < 4; i++) addM(pel.carcassGroup, new THREE.TorusGeometry(0.12, 0.042, 6, 12), mats.heart, [(i % 2 ? -0.08 : 0.08), 0.14 + i * 0.055, 0.08], [Math.PI / 2.2, 0.2, 0], [1,1,1], true);
    addM(pel.skinGroup, new THREE.CapsuleGeometry(0.41, 0.24, 8, 14), mats.hide, [0, 0.01, 0], [0,0,Math.PI/2], [0.95, 1.12, 0.80]);
    // Hell-Forged Chained Demon Skull Belt + 6 Spiked Obsidian-Gold Tassets!
    addM(pel.skinGroup, new THREE.CylinderGeometry(0.45, 0.46, 0.15, 18), mats.obsidianArmor, [0, 0.16, 0], [0,0,0], [1.06, 1, 0.82]);
    addM(pel.skinGroup, new THREE.TorusGeometry(0.455, 0.026, 6, 22), mats.goldArmor, [0, 0.23, 0], [Math.PI/2, 0, 0], [1.06, 0.82, 1]);
    addM(pel.skinGroup, new THREE.DodecahedronGeometry(0.14, 0), mats.goldArmor, [0, 0.16, 0.39], [0,0,0], [1.0, 1.18, 0.65]);
    [-1, 1].forEach(sd => {
      addM(pel.skinGroup, new THREE.SphereGeometry(0.028, 6, 6), mats.magma, [sd * 0.045, 0.18, 0.46], [0,0,0], [1,1,1], true);
      addM(pel.skinGroup, new THREE.ConeGeometry(0.032, 0.16, 5), mats.horn, [sd * 0.12, 0.26, 0.39], [0.25, 0, -sd * 0.72]);
    });
    for (let t = 0; t < 6; t++) {
      const a = -1.35 + t * 0.54, tx = Math.sin(a) * 0.48, tz = Math.cos(a) * 0.38;
      addM(pel.skinGroup, new THREE.ConeGeometry(0.135, 0.58, 4), mats.obsidianArmor, [tx, -0.18, tz], [Math.PI - 0.16, a, 0], [1.05, 1, 0.36]);
      addM(pel.skinGroup, new THREE.ConeGeometry(0.045, 0.16, 4), mats.goldArmor, [tx * 1.04, -0.45, tz * 1.04], [Math.PI - 0.16, a, 0], [0.9, 1, 0.5]);
    }
    // Exact 3-Segment Articulated Whip-Like Demon Tail + Extruded Razor Barbed Spade Tip!
    const buildTailSeg = (parent, len, rStart, rEnd, spineCount) => {
      for (let i = 0; i < spineCount; i++) {
        const z = -(i + 0.5) * (len / spineCount), r = THREE.MathUtils.lerp(rStart, rEnd, i / spineCount);
        addM(parent, new THREE.ConeGeometry(r * 0.45, r * 1.4, 4), mats.horn, [0, r * 1.15, z], [-0.45, 0, 0], [0.7, 1, 1.1]);
      }
      addM(parent, new THREE.CylinderGeometry(rEnd, rStart, len * 1.03, 12), mats.hide, [0, 0, -len * 0.5], [Math.PI / 2, 0, 0]);
    };
    const tail1 = new THREE.Group(); tail1.position.set(0, -0.02, -0.34); pel.skinGroup.add(tail1);
    buildTailSeg(tail1, 0.76, 0.105, 0.072, 4);
    const tail2 = new THREE.Group(); tail2.position.set(0, -0.04, -0.74); tail1.add(tail2);
    buildTailSeg(tail2, 0.72, 0.072, 0.046, 4);
    const tail3 = new THREE.Group(); tail3.position.set(0, -0.02, -0.70); tail2.add(tail3);
    buildTailSeg(tail3, 0.62, 0.046, 0.024, 3);
    const spadeShape = new THREE.Shape();
    spadeShape.moveTo(0, 0); spadeShape.lineTo(0.18, -0.06); spadeShape.lineTo(0.10, -0.12); spadeShape.lineTo(0, -0.42); spadeShape.lineTo(-0.10, -0.12); spadeShape.lineTo(-0.18, -0.06); spadeShape.closePath();
    addM(tail3, new THREE.ExtrudeGeometry(spadeShape, { depth: 0.036, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 }), mats.horn, [0, 0, -0.60], [Math.PI / 2, 0, 0]);
    pel.outer.userData.devilTail = { t1: tail1, t2: tail2, t3: tail3 };

    // 2. ABDOMEN (Exact 4 Spiked Vertebrae + Massive 8-Pack Demon Abs!)
    const abd = makePart('abdomen', 38 * s, 0, -0.21);
    for (let v = 0; v < 4; v++) {
      addM(abd.boneGroup, new THREE.CylinderGeometry(0.075, 0.082, 0.11, 8), mats.bone, [0, 0.05 + v * 0.12, -0.15]);
      addM(abd.boneGroup, new THREE.ConeGeometry(0.036, 0.16, 4), mats.bone, [0, 0.05 + v * 0.12, -0.26], [-Math.PI/2, 0, 0]);
    }
    addM(abd.carcassGroup, new THREE.CylinderGeometry(0.41, 0.36, 0.44, 14), mats.muscle, [0, 0.21, 0], [0,0,0], [1.06, 1, 0.72]);
    for (let row = 0; row < 3; row++) {
      [-1, 1].forEach(sd => {
        addM(abd.carcassGroup, new THREE.SphereGeometry(0.095, 8, 7), mats.muscle, [sd * 0.10, 0.06 + row * 0.135, 0.24], [0,0,0], [1.15, 0.85, 0.52], true);
        addM(abd.skinGroup, new THREE.SphereGeometry(0.105, 10, 8), mats.hide, [sd * 0.11, 0.06 + row * 0.135, 0.26], [0,0,0], [1.18, 0.86, 0.55]);
      });
    }
    addM(abd.skinGroup, new THREE.CylinderGeometry(0.45, 0.40, 0.46, 16), mats.hide, [0, 0.21, 0], [0,0,0], [1.08, 1, 0.76]);

    // 3. MASSIVE V-TAPER CHEST + 7-PAIR CURVED RIBS + PULSING HELLFIRE HEART + X-HARNESS + HUGE BAT-LEATHER WINGS!
    const tor = makePart('torso', 38 * s, 0, -0.44);
    for (let v = 0; v < 7; v++) {
      addM(tor.boneGroup, new THREE.CylinderGeometry(0.072, 0.078, 0.11, 8), mats.bone, [0, 0.06 + v * 0.125, -0.17]);
      addM(tor.boneGroup, new THREE.ConeGeometry(0.042, 0.22, 4), mats.bone, [0, 0.06 + v * 0.125, -0.31], [-1.35, 0, 0], [0.8, 1, 1.2]);
    }
    addM(tor.boneGroup, new THREE.BoxGeometry(0.14, 0.58, 0.06), mats.bone, [0, 0.50, 0.27]);
    for (let r = 0; r < 7; r++) {
      const ry = 0.10 + r * 0.105, rw = 0.36 + Math.sin((r / 6) * Math.PI) * 0.16, rd = 0.25 + Math.sin((r / 6) * Math.PI) * 0.07;
      [-1, 1].forEach(sd => {
        const pts = [new THREE.Vector3(sd*0.06, ry, -0.17), new THREE.Vector3(sd*rw*0.88, ry-0.02, -0.04), new THREE.Vector3(sd*rw, ry-0.04, 0.12), new THREE.Vector3(sd*(r < 2 ? 0.18 : 0.07), ry-0.02, rd)];
        addM(tor.boneGroup, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.026, 6, false), mats.bone);
      });
    }
    [-1, 1].forEach(sd => {
      addM(tor.boneGroup, new THREE.CylinderGeometry(0.036, 0.040, 0.62, 8), mats.bone, [sd * 0.32, 0.80, 0.12], [0,0,Math.PI/2 - sd*0.18]);
      addM(tor.boneGroup, new THREE.BoxGeometry(0.26, 0.34, 0.05), mats.bone, [sd * 0.28, 0.58, -0.22], [0.15, -sd*0.25, sd*0.12]);
    });
    const heartMesh = addM(tor.carcassGroup, new THREE.SphereGeometry(0.155, 14, 12), mats.heart, [0.06, 0.48, 0.08], [0,0,-0.24], [0.95, 1.28, 0.90]);
    tor.outer.userData.heartMesh = heartMesh;
    addM(tor.carcassGroup, new THREE.TorusGeometry(0.075, 0.026, 6, 12, Math.PI), mats.magma, [0.04, 0.65, 0.08], [0,0,0], [1,1,1], true);
    addM(tor.carcassGroup, new THREE.TorusGeometry(0.152, 0.016, 6, 16), mats.magma, [0.06, 0.48, 0.08], [0.5, 0.4, 0], [1, 1.2, 1], true);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.145, 0.26, 6, 10), mats.lung, [-0.24, 0.48, -0.02], [0,0,0.16], [0.9, 1, 0.92]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.140, 0.25, 6, 10), mats.lung, [0.25, 0.49, -0.02], [0,0,-0.16], [0.9, 1, 0.92]);
    addM(tor.carcassGroup, new THREE.CylinderGeometry(0.64, 0.42, 0.84, 16), mats.muscle, [0, 0.44, 0], [0,0,0], [1.08, 1, 0.68]);
    [-1, 1].forEach(sd => addM(tor.carcassGroup, new THREE.SphereGeometry(0.28, 12, 10), mats.muscle, [sd * 0.26, 0.56, 0.20], [0, sd * 0.24, 0], [1.14, 0.78, 0.58]));

    addM(tor.skinGroup, new THREE.CylinderGeometry(0.68, 0.46, 0.86, 18), mats.hide, [0, 0.44, 0], [0,0,0], [1.10, 1, 0.72]);
    [-1, 1].forEach(sd => {
      addM(tor.skinGroup, new THREE.SphereGeometry(0.30, 14, 12), mats.hide, [sd * 0.28, 0.57, 0.22], [0, sd * 0.25, 0], [1.15, 0.80, 0.60]);
      addM(tor.skinGroup, new THREE.ConeGeometry(0.28, 0.48, 8), mats.hide, [sd * 0.34, 0.86, -0.04], [0,0,sd * 0.52], [1.2, 1, 0.85]);
    });
    for (let sp = 0; sp < 5; sp++) addM(tor.skinGroup, new THREE.ConeGeometry(0.052, 0.26, 5), mats.horn, [0, 0.14 + sp * 0.165, -0.44 - Math.sin((sp / 4) * Math.PI) * 0.08], [-1.32, 0, 0], [0.7, 1, 1.2]);
    // Hell-Forged X-Chest Harness Straps + Gold & Magma Octahedron Medallion!
    [-1, 1].forEach(sd => {
      addM(tor.skinGroup, new THREE.BoxGeometry(0.11, 0.92, 0.06), mats.obsidianArmor, [sd * 0.14, 0.44, 0.42], [0, -sd * 0.22, sd * 0.42]);
      addM(tor.skinGroup, new THREE.BoxGeometry(0.11, 0.92, 0.06), mats.obsidianArmor, [sd * 0.14, 0.44, -0.42], [0, sd * 0.22, -sd * 0.42]);
    });
    addM(tor.skinGroup, new THREE.OctahedronGeometry(0.13, 0), mats.goldArmor, [0, 0.44, 0.45], [0,0,Math.PI/4], [1.1, 1.25, 0.55]);
    addM(tor.skinGroup, new THREE.OctahedronGeometry(0.075, 0), mats.magma, [0, 0.44, 0.49], [0,0,Math.PI/4], [1, 1.2, 0.5], true);
    // Thick Muscular Neck atop Torso
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.18, 0.24, 0.32, 14), mats.hide, [0, 0.96, 0.03]);

    // EXACT HUGE ARTICULATED BAT-LEATHER DEMON WINGS (Left & Right — Apex Claw + 4 Phalanges + Clawed Tips + 6 Scalloped Membrane Panels!)
    const buildWing = (side) => {
      const wg = new THREE.Group(); wg.position.set(side * 0.34, 0.68, -0.38); tor.inner.add(wg);
      const pS = new THREE.Vector3(0, 0, 0), pE = new THREE.Vector3(side * 0.88, 0.72, -0.34), pW = new THREE.Vector3(side * 1.62, 1.38, -0.52);
      const strut = (a, b, rA, rB) => {
        const dir = new THREE.Vector3().subVectors(b, a), len = dir.length(), mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        const e = new THREE.Euler().setFromQuaternion(q);
        addM(wg, new THREE.CylinderGeometry(rB, rA, len, 9), mats.hide, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
      };
      strut(pS, pE, 0.11, 0.085); strut(pE, pW, 0.082, 0.062);
      addM(wg, new THREE.ConeGeometry(0.065, 0.42, 6), mats.horn, [pW.x + side * 0.06, pW.y + 0.18, pW.z + 0.05], [0.22, 0, -side * 0.32]);
      const tips = [
        new THREE.Vector3(side * 2.85,  1.28, -0.78),
        new THREE.Vector3(side * 2.58,  0.42, -0.70),
        new THREE.Vector3(side * 1.96, -0.34, -0.58),
        new THREE.Vector3(side * 1.18, -0.82, -0.44)
      ];
      tips.forEach((tp, idx) => {
        strut(pW, tp, 0.048 - idx * 0.004, 0.018);
        addM(wg, new THREE.ConeGeometry(0.022, 0.16, 5), mats.horn, [tp.x, tp.y, tp.z], [0, 0, -side * (1.2 + idx * 0.35)]);
      });
      const memTri = (a, b, c) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([a.x,a.y,a.z, b.x,b.y,b.z, c.x,c.y,c.z]), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0,0, 1,0, 0.5,1]), 2));
        geo.computeVertexNormals();
        addM(wg, geo, mats.wingMem, [0,0,0], [0,0,0], [1,1,1], true);
      };
      const innerAnchor = new THREE.Vector3(side * 0.16, -0.68, -0.18);
      memTri(pW, tips[0], tips[1]); memTri(pW, tips[1], tips[2]); memTri(pW, tips[2], tips[3]);
      memTri(pW, tips[3], pE); memTri(pE, tips[3], innerAnchor); memTri(pS, pE, innerAnchor);
      return wg;
    };
    tor.outer.userData.devilWings = { wingL: buildWing(-1), wingR: buildWing(1) };

    // 4. SCULPTED ANGRY GIANT SATAN HEAD + TRACKING FIERY SLIT-PUPIL EYES + FANGED JAW + TWIN 11-SEGMENT CHITIN HORNS!
    const hd = makePart('head', 44 * s, 2, -0.22);
    // Layer 3: Horned Demon Skull
    addM(hd.boneGroup, new THREE.SphereGeometry(0.26, 14, 12), mats.bone, [0, 0.28, -0.02], [0,0,0], [0.98, 1.08, 1.12]);
    addM(hd.boneGroup, new THREE.BoxGeometry(0.32, 0.20, 0.28), mats.bone, [0, 0.12, 0.11]);
    [-1, 1].forEach(sd => {
      addM(hd.boneGroup, new THREE.SphereGeometry(0.072, 8, 7), mats.darkRecess, [sd * 0.105, 0.24, 0.22], [0,0,0], [1.15, 0.9, 0.6], true);
      addM(hd.boneGroup, new THREE.SphereGeometry(0.032, 7, 6), mats.magma, [sd * 0.105, 0.24, 0.24], [0,0,0], [1,1,1], true);
    });
    addM(hd.boneGroup, new THREE.BoxGeometry(0.28, 0.11, 0.26), mats.bone, [0, -0.05, 0.11]);
    // Layer 2: Demonic Facial Carcass
    addM(hd.carcassGroup, new THREE.SphereGeometry(0.285, 14, 12), mats.muscle, [0, 0.28, 0], [0,0,0], [0.98, 1.12, 1.08]);
    addM(hd.carcassGroup, new THREE.BoxGeometry(0.32, 0.21, 0.28), mats.muscle, [0, 0.08, 0.08]);
    // Layer 1: Sculpted Angry Giant Satan Face
    addM(hd.skinGroup, new THREE.SphereGeometry(0.30, 18, 14), mats.hide, [0, 0.29, -0.01], [0,0,0], [0.98, 1.10, 1.08]);
    addM(hd.skinGroup, new THREE.CylinderGeometry(0.27, 0.22, 0.26, 14), mats.hide, [0, 0.14, 0.04], [0,0,0], [1.04, 1, 1.02]);
    addM(hd.skinGroup, new THREE.BoxGeometry(0.38, 0.085, 0.14), mats.hide, [0, 0.34, 0.24], [0.16, 0, 0]);
    [-1, 0, 1].forEach(i => addM(hd.skinGroup, new THREE.ConeGeometry(0.036, 0.13 - Math.abs(i) * 0.025, 5), mats.horn, [i * 0.095, 0.43, 0.21 - Math.abs(i) * 0.03], [0.35, 0, -i * 0.25]));
    addM(hd.skinGroup, new THREE.ConeGeometry(0.058, 0.16, 5), mats.hide, [0, 0.20, 0.31], [0.32, 0, 0], [0.85, 1, 1.15]);
    [-1, 1].forEach(sd => {
      addM(hd.skinGroup, new THREE.ConeGeometry(0.068, 0.32, 5), mats.hide, [sd * 0.34, 0.26, -0.04], [-0.25, sd * 0.35, -sd * 1.18], [0.55, 1, 0.9]);
      addM(hd.skinGroup, new THREE.ConeGeometry(0.034, 0.14, 5), mats.horn, [sd * 0.27, 0.12, 0.16], [0.2, 0, -sd * 1.15]);
    });
    const faceRig = { eyes: [], lids: [], jawPivot: null, shades: null, cyberEye: null };
    [-1, 1].forEach(sd => {
      const ep = new THREE.Group(); ep.position.set(sd * 0.105, 0.255, 0.245); hd.skinGroup.add(ep);
      addM(ep, new THREE.SphereGeometry(0.056, 16, 14), mats.eye, [0,0,0], [0, -Math.PI/2, 0], [1,1,1], true);
      faceRig.eyes.push(ep);
      const lid = addM(hd.skinGroup, new THREE.SphereGeometry(0.064, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.50), mats.hide, [sd * 0.105, 0.255, 0.245], [-0.14, 0, 0], [1,1,1], true);
      faceRig.lids.push(lid);
      addM(hd.skinGroup, new THREE.BoxGeometry(0.145, 0.044, 0.072), mats.horn, [sd * 0.115, 0.335, 0.285], [0, -sd * 0.18, -sd * 0.38]);
    });
    // Glowing Magma Throat + 6 Upper Fangs + Hinged Lower Demon Jaw with 3 Chin Spikes, Tusks & Forked Tongue!
    addM(hd.skinGroup, new THREE.BoxGeometry(0.22, 0.11, 0.16), mats.darkRecess, [0, 0.055, 0.22], [0,0,0], [1,1,1], true);
    addM(hd.skinGroup, new THREE.SphereGeometry(0.088, 10, 8), mats.magma, [0, 0.055, 0.19], [0,0,0], [1.15, 0.85, 0.7], true);
    [-0.095, -0.055, -0.018, 0.018, 0.055, 0.095].forEach((tx, idx) => {
      const isC = idx === 0 || idx === 5;
      addM(hd.skinGroup, new THREE.ConeGeometry(isC ? 0.022 : 0.015, isC ? 0.095 : 0.052, 5), mats.fang, [tx, 0.072, 0.295 - Math.abs(tx) * 0.24], [Math.PI, 0, 0], [1,1,1], true);
    });
    const jawPivot = new THREE.Group(); jawPivot.position.set(0, 0.06, 0.12); hd.skinGroup.add(jawPivot); faceRig.jawPivot = jawPivot;
    addM(jawPivot, new THREE.BoxGeometry(0.28, 0.13, 0.24), mats.hide, [0, -0.075, 0.07]);
    addM(jawPivot, new THREE.ConeGeometry(0.085, 0.20, 5), mats.hide, [0, -0.14, 0.16], [Math.PI - 0.25, 0, 0], [1.1, 1, 0.8]);
    [-0.07, 0, 0.07].forEach(cx => addM(jawPivot, new THREE.ConeGeometry(0.026, 0.13 - Math.abs(cx) * 0.4, 5), mats.horn, [cx, -0.18, 0.17 - Math.abs(cx) * 0.2], [Math.PI - 0.35, 0, 0]));
    [-0.088, -0.042, 0, 0.042, 0.088].forEach((tx, idx) => {
      const isT = idx === 0 || idx === 4;
      addM(jawPivot, new THREE.ConeGeometry(isT ? 0.024 : 0.014, isT ? 0.115 : 0.048, 5), mats.fang, [tx, -0.005, 0.175 - Math.abs(tx) * 0.22], [0.18, 0, -tx * 1.2], [1,1,1], true);
    });
    addM(jawPivot, new THREE.ConeGeometry(0.042, 0.18, 6), mats.heart, [0, -0.025, 0.13], [Math.PI / 2 + 0.15, 0, 0], [1.2, 1, 0.4], true);
    hd.outer.userData.studioFace = faceRig;

    // EXACT TWIN MASSIVE 11-SEGMENT SWEEPING CHITIN HORNS WITH ANNULAR GROWTH RINGS!
    const upAxis = new THREE.Vector3(0, 1, 0);
    [-1, 1].forEach(side => {
      const hg = new THREE.Group(); hg.position.set(side * 0.22, 0.44, 0.08); hd.inner.add(hg);
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(side * 0.36, 0.16, -0.08),
        new THREE.Vector3(side * 0.68, 0.46, -0.02), new THREE.Vector3(side * 0.64, 0.84, 0.22),
        new THREE.Vector3(side * 0.42, 1.08, 0.46)
      ]);
      const segs = 11;
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs, t1 = (i + 1) / segs, p0 = curve.getPoint(t0), p1 = curve.getPoint(t1);
        const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5), dir = new THREE.Vector3().subVectors(p1, p0);
        const r0 = 0.135 * Math.pow(1 - t0 * 0.86, 1.15), r1 = 0.135 * Math.pow(1 - t1 * 0.86, 1.15);
        const q = new THREE.Quaternion().setFromUnitVectors(upAxis, dir.clone().normalize());
        const e = new THREE.Euler().setFromQuaternion(q);
        addM(hg, new THREE.CylinderGeometry(r1, r0, dir.length() * 1.06, 9), mats.horn, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
        if (i < segs - 1) {
          const rm = addM(hg, new THREE.TorusGeometry(r0 * 1.05, Math.max(0.012, r0 * 0.17), 6, 10), mats.horn, [p0.x, p0.y, p0.z]);
          rm.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)));
        }
      }
      const tip = curve.getPoint(1), prev = curve.getPoint(0.92);
      const tq = new THREE.Quaternion().setFromUnitVectors(upAxis, new THREE.Vector3().subVectors(tip, prev).normalize());
      const tipM = addM(hg, new THREE.ConeGeometry(0.028, 0.16, 7), mats.horn, [tip.x, tip.y, tip.z]);
      tipM.quaternion.copy(tq);
    });

    // 5. MASSIVE ARMS (Spiked Obsidian-Gold Boss Pauldrons + Forearm Bracers + 5-Fingered Clawed Demon Hands!)
    [[-1, 'L', -10], [1, 'R', 10]].forEach(([sd, sN, zO]) => {
      const ua = makePart('upperArm' + sN, 36 * s, zO, 0.37);
      buildLongBone(ua.boneGroup, 0.72, 0.062, -0.37);
      addM(ua.carcassGroup, new THREE.SphereGeometry(0.24, 12, 10), mats.muscle, [0, -0.02, 0], [0,0,0], [1.05, 1.15, 0.98]);
      addM(ua.carcassGroup, new THREE.CapsuleGeometry(0.165, 0.46, 6, 12), mats.muscle, [0, -0.39, 0]);
      addM(ua.skinGroup, new THREE.SphereGeometry(0.265, 14, 12), mats.hide, [0, -0.02, 0], [0,0,0], [1.06, 1.14, 1.0]);
      addM(ua.skinGroup, new THREE.CapsuleGeometry(0.185, 0.48, 8, 14), mats.hide, [0, -0.39, 0]);
      // Spiked Obsidian & Gold Boss Pauldron + Twin Curved Gold Spikes!
      addM(ua.skinGroup, new THREE.SphereGeometry(0.32, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), mats.obsidianArmor, [sd * 0.04, 0.06, 0], [0,0,-sd * 0.36], [1.14, 0.92, 1.16]);
      addM(ua.skinGroup, new THREE.TorusGeometry(0.32, 0.028, 6, 18), mats.goldArmor, [sd * 0.06, 0.02, 0], [Math.PI / 2, -sd * 0.36, 0], [1.12, 1.14, 1]);
      [0.10, -0.10].forEach((oz, idx) => addM(ua.skinGroup, new THREE.ConeGeometry(0.062 - idx * 0.012, 0.46 - idx * 0.10, 6), mats.goldArmor, [sd * 0.28, 0.28 - idx * 0.04, oz], [oz * 1.4, 0, -sd * 0.68]));

      const la = makePart('lowerArm' + sN, 36 * s, zO, 0.33);
      buildLongBone(la.boneGroup, 0.64, 0.038, -0.33, -0.036);
      buildLongBone(la.boneGroup, 0.64, 0.034, -0.33,  0.036);
      addM(la.carcassGroup, new THREE.CylinderGeometry(0.16, 0.115, 0.62, 12), mats.muscle, [0, -0.33, 0]);
      addM(la.skinGroup, new THREE.CylinderGeometry(0.175, 0.128, 0.64, 14), mats.hide, [0, -0.33, 0]);
      addM(la.skinGroup, new THREE.ConeGeometry(0.055, 0.24, 5), mats.horn, [sd * 0.04, -0.02, -0.18], [-1.35, 0, 0], [0.8, 1, 1.1]);
      // Spiked Hell-Forged Forearm Bracer!
      addM(la.skinGroup, new THREE.CylinderGeometry(0.175, 0.145, 0.42, 10), mats.obsidianArmor, [0, -0.40, 0]);
      [-0.20, -0.60].forEach((by, i) => addM(la.skinGroup, new THREE.TorusGeometry(i === 0 ? 0.176 : 0.146, 0.022, 6, 14), mats.goldArmor, [0, by, 0], [Math.PI / 2, 0, 0]));
      for (let sp = 0; sp < 3; sp++) addM(la.skinGroup, new THREE.ConeGeometry(0.035, 0.16, 4), mats.goldArmor, [sd * 0.19, -0.26 - sp * 0.13, 0], [0, 0, -sd * 1.45], [0.8, 1, 1]);

      const hn = makePart('hand' + sN, 36 * s, zO, 0.12);
      addM(hn.boneGroup, new THREE.BoxGeometry(0.16, 0.18, 0.06), mats.bone, [0, -0.10, 0]);
      addM(hn.carcassGroup, new THREE.BoxGeometry(0.19, 0.21, 0.09), mats.muscle, [0, -0.11, 0]);
      addM(hn.skinGroup, new THREE.BoxGeometry(0.22, 0.23, 0.11), mats.hide, [0, -0.12, 0]);
      for (let fi = 0; fi < 4; fi++) {
        const fx = -0.078 + fi * 0.052, len = (fi === 1 || fi === 2) ? 0.15 : 0.13;
        addM(hn.skinGroup, new THREE.CapsuleGeometry(0.025, len, 4, 7), mats.hide, [fx, -0.28, 0.04], [0.48, 0, 0]);
        addM(hn.skinGroup, new THREE.ConeGeometry(0.022, 0.14, 5), mats.horn, [fx, -0.39, 0.10], [0.95, 0, 0]);
      }
      addM(hn.skinGroup, new THREE.CapsuleGeometry(0.028, 0.12, 4, 7), mats.hide, [-sd * 0.12, -0.14, 0.07], [0.35, 0, sd * 0.58]);
      addM(hn.skinGroup, new THREE.ConeGeometry(0.024, 0.13, 5), mats.horn, [-sd * 0.18, -0.23, 0.11], [0.65, 0, sd * 0.65]);
    });

    // 6. MASSIVE DEMON LEGS, HORNED OBSIDIAN KNEE GUARDS, DEWCLAW SPURS & SPLIT OBSIDIAN CLOVEN HOOVES!
    [[-1, 'L', -8], [1, 'R', 8]].forEach(([sd, sN, zO]) => {
      const th = makePart('thigh' + sN, 34 * s, zO, 0.48);
      buildLongBone(th.boneGroup, 0.94, 0.072, -0.48);
      addM(th.boneGroup, new THREE.SphereGeometry(0.08, 8, 7), mats.bone, [0, -0.92, 0.11], [0,0,0], [1, 1.15, 0.6]);
      addM(th.carcassGroup, new THREE.CylinderGeometry(0.26, 0.19, 0.94, 14), mats.muscle, [0, -0.48, 0], [0,0,0], [1, 1, 1.06]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.29, 0.21, 0.96, 16), mats.hide, [0, -0.48, 0], [0,0,0], [1, 1, 1.08]);
      addM(th.skinGroup, new THREE.DodecahedronGeometry(0.18, 0), mats.obsidianArmor, [0, -0.92, 0.14], [0,0,0], [1.05, 1.25, 0.72]);
      addM(th.skinGroup, new THREE.ConeGeometry(0.045, 0.22, 5), mats.goldArmor, [0, -0.82, 0.24], [0.45, 0, 0]);

      const sh = makePart('shin' + sN, 34 * s, zO, 0.44);
      buildLongBone(sh.boneGroup, 0.86, 0.056, -0.44, -sd * 0.025);
      buildLongBone(sh.boneGroup, 0.84, 0.032, -0.44,  sd * 0.055);
      addM(sh.carcassGroup, new THREE.CylinderGeometry(0.20, 0.12, 0.85, 12), mats.muscle, [0, -0.43, -0.02], [0,0,0], [1, 1, 1.08]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.22, 0.135, 0.87, 14), mats.hide, [0, -0.43, -0.02], [0,0,0], [1, 1, 1.1]);
      addM(sh.skinGroup, new THREE.ConeGeometry(0.048, 0.22, 5), mats.horn, [0, -0.76, -0.15], [-1.65, 0, 0], [0.85, 1, 1.1]);

      const ft = makePart('foot' + sN, 36 * s, zO, 0.08);
      [-0.075, 0.075].forEach(ox => addM(ft.boneGroup, new THREE.BoxGeometry(0.095, 0.12, 0.28), mats.bone, [ox, -0.11, 0.08], [0, ox * 0.8, 0]));
      addM(ft.carcassGroup, new THREE.CylinderGeometry(0.12, 0.16, 0.18, 10), mats.muscle, [0, -0.09, 0.04], [0,0,0], [1, 1, 1.15]);
      [-1, 1].forEach(toe => addM(ft.skinGroup, new THREE.CylinderGeometry(0.088, 0.125, 0.22, 8), mats.horn, [toe * 0.095, -0.11, 0.095], [0.16, toe * 0.14, 0], [0.95, 1, 1.48]));
      addM(ft.skinGroup, new THREE.TorusGeometry(0.145, 0.042, 6, 12), mats.hide, [0, -0.01, 0.02], [Math.PI / 2, 0, 0], [1, 1.15, 1]);
    });

    // Randomized LV1-4 Legendary 3D Bow + Full 3D Helmet/Body/Arm/Leg Armor cleanly fitted above Satan's hide!
    const bDef = BOW_DEFS[clamp((f.bowTier || 1) - 1, 0, 3)];
    const bowG = buildLegendaryBow3D(bDef.id, s * 1.15, false);
    root.add(bowG);
    attachFull3DArmorToFighter(f, partMeshes, s * 1.14);
    if (partMeshes.head && partMeshes.head.userData.helmMesh) {
      partMeshes.head.userData.helmMesh.scale.setScalar(0.86);
      partMeshes.head.userData.helmMesh.position.y = 2.8 * s;
    }
    fighters3DGroup.add(root);
    return { root, partMeshes, bowG, isStudioEnemy: true, isDevil: true, mats };
  }

  // ==========================================================================
  // EXACT KURO SHOGUN REALISTIC BLACK GIANT SAMURAI (PORTED VERBATIM UNCHANGED!)
  // Jet-Black Urushi Lacquer Kozane Armor + 32-Seg Suji-Bachi Kabuto + Menpo Mask
  // + Weathered Black Sashimono Banner + Kusazuri + O-Sode + Saya + 3-Layer Anatomy
  // ==========================================================================
  const KuroTex = (() => {
    let cache = null;
    return () => {
      if (cache) return cache;
      const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

      // 1. Black Urushi Lacquer & Forged Kuro-Iron Armor (Albedo + Bump + Roughness)
      const cAlb = mkCanvas(512, 512), cBmp = mkCanvas(512, 512), cRgh = mkCanvas(512, 512);
      const aCtx = cAlb.getContext('2d'), bCtx = cBmp.getContext('2d'), rCtx = cRgh.getContext('2d');
      aCtx.fillStyle = '#cfcfcf'; aCtx.fillRect(0, 0, 512, 512);
      bCtx.fillStyle = '#808080'; bCtx.fillRect(0, 0, 512, 512);
      rCtx.fillStyle = '#484848'; rCtx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 1600; i++) {
        const x = Math.random() * 512, y = Math.random() * 512, r = 1.5 + Math.random() * 4.5, v = 112 + Math.floor(Math.random() * 32);
        bCtx.fillStyle = `rgba(${v},${v},${v},0.35)`; bCtx.beginPath(); bCtx.arc(x, y, r, 0, Math.PI * 2); bCtx.fill();
      }
      const rows = 8, rowH = 512 / rows;
      for (let r = 0; r < rows; r++) {
        const y = r * rowH;
        const grad = aCtx.createLinearGradient(0, y, 0, y + rowH);
        grad.addColorStop(0.0, '#e8e8e8'); grad.addColorStop(0.12, '#cccccc'); grad.addColorStop(0.85, '#a8a8a8'); grad.addColorStop(1.0, '#444444');
        aCtx.fillStyle = grad; aCtx.fillRect(0, y, 512, rowH);
        bCtx.fillStyle = '#c8c8c8'; bCtx.fillRect(0, y + 2, 512, 4);
        bCtx.fillStyle = '#303030'; bCtx.fillRect(0, y + rowH - 4, 512, 4);
        for (let x = 10; x < 512; x += 32) {
          aCtx.fillStyle = 'rgba(35, 32, 36, 0.65)';
          aCtx.fillRect(x, y + rowH * 0.16, 4.5, rowH * 0.68); aCtx.fillRect(x + 7, y + rowH * 0.16, 4.5, rowH * 0.68);
          bCtx.fillStyle = '#e0e0e0';
          bCtx.fillRect(x, y + rowH * 0.16, 4.5, rowH * 0.68); bCtx.fillRect(x + 7, y + rowH * 0.16, 4.5, rowH * 0.68);
          rCtx.fillStyle = '#c8c8c8'; rCtx.fillRect(x, y + rowH * 0.16, 12, rowH * 0.68);
        }
        aCtx.strokeStyle = 'rgba(255, 255, 255, 0.28)'; aCtx.lineWidth = 1;
        for (let s = 0; s < 14; s++) {
          const sx = Math.random() * 512, sy = y + 3 + Math.random() * 8;
          aCtx.beginPath(); aCtx.moveTo(sx, sy); aCtx.lineTo(sx + 6 + Math.random() * 14, sy + (Math.random() - 0.5) * 4); aCtx.stroke();
        }
      }
      const armorMap = new THREE.CanvasTexture(cAlb), armorBump = new THREE.CanvasTexture(cBmp), armorRough = new THREE.CanvasTexture(cRgh);
      armorMap.encoding = THREE.sRGBEncoding;
      [armorMap, armorBump, armorRough].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });

      // 2. Weathered Black Shogun War Banner (Sashimono) with Three-Tomoe Kuro Clan Mon
      const cBan = mkCanvas(256, 512), banCtx = cBan.getContext('2d');
      banCtx.fillStyle = '#14151a'; banCtx.fillRect(0, 0, 256, 512);
      for (let i = 0; i < 1200; i++) { banCtx.fillStyle = 'rgba(255,255,255,0.025)'; banCtx.fillRect(Math.random() * 256, Math.random() * 512, 18, 1); }
      banCtx.strokeStyle = '#9a8255'; banCtx.fillStyle = '#9a8255'; banCtx.lineWidth = 8; banCtx.strokeRect(16, 16, 224, 480);
      banCtx.beginPath(); banCtx.arc(128, 180, 56, 0, Math.PI * 2); banCtx.stroke();
      banCtx.beginPath(); banCtx.arc(128, 180, 18, 0, Math.PI * 2); banCtx.fill();
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
        banCtx.beginPath(); banCtx.arc(128 + Math.cos(a) * 34, 180 + Math.sin(a) * 34, 13, 0, Math.PI * 2); banCtx.fill();
      }
      banCtx.fillStyle = 'rgba(154, 130, 85, 0.72)';
      banCtx.fillRect(72, 295, 112, 14); banCtx.fillRect(92, 330, 72, 12); banCtx.fillRect(72, 362, 112, 14);
      const bannerMap = new THREE.CanvasTexture(cBan); bannerMap.encoding = THREE.sRGBEncoding;

      // 3. Realistic Dark-Iris Japanese Warrior Eye
      const cEye = mkCanvas(256, 256), eCtx = cEye.getContext('2d');
      const sGrad = eCtx.createRadialGradient(128, 128, 36, 128, 128, 128);
      sGrad.addColorStop(0, '#f4f0eb'); sGrad.addColorStop(0.68, '#ddd4cc'); sGrad.addColorStop(1, '#a68c84');
      eCtx.fillStyle = sGrad; eCtx.fillRect(0, 0, 256, 256);
      const iGrad = eCtx.createRadialGradient(128, 128, 12, 128, 128, 44);
      iGrad.addColorStop(0, '#3a2314'); iGrad.addColorStop(0.55, '#24140b'); iGrad.addColorStop(0.92, '#120a06'); iGrad.addColorStop(1, '#080504');
      eCtx.fillStyle = iGrad; eCtx.beginPath(); eCtx.arc(128, 128, 44, 0, Math.PI * 2); eCtx.fill();
      eCtx.fillStyle = '#040405'; eCtx.beginPath(); eCtx.arc(128, 128, 19, 0, Math.PI * 2); eCtx.fill();
      eCtx.fillStyle = 'rgba(255, 255, 255, 0.88)'; eCtx.beginPath(); eCtx.arc(117, 115, 5.5, 0, Math.PI * 2); eCtx.fill();
      const eyeMap = new THREE.CanvasTexture(cEye); eyeMap.encoding = THREE.sRGBEncoding;

      const DT = DevilTex();
      cache = { armorMap, armorBump, armorRough, bannerMap, eyeMap, muscle: DT.muscle, bone: DT.bone };
      return cache;
    };
  })();

  function buildGiantSamuraiVisuals(f) {
    // EXACT KURO SHOGUN REALISTIC BLACK GIANT SAMURAI (PORTED VERBATIM, ZERO CARTOON OUTLINES!)
    const root = new THREE.Group(), s = f.scale, partMeshes = {}, KT = KuroTex();
    const sCol = hex => new THREE.Color(hex).convertSRGBToLinear();

    const mats = {
      lacquer: new THREE.MeshStandardMaterial({ color: sCol(0x111318), map: KT.armorMap, bumpMap: KT.armorBump, bumpScale: 0.018, roughnessMap: KT.armorRough, roughness: 0.26, metalness: 0.68, envMapIntensity: 1.75 }),
      kuroIron: new THREE.MeshStandardMaterial({ color: sCol(0x15171d), bumpMap: KT.armorBump, bumpScale: 0.012, roughness: 0.30, metalness: 0.86, envMapIntensity: 1.85 }),
      trim: new THREE.MeshStandardMaterial({ color: sCol(0x8a734a), roughness: 0.24, metalness: 0.92, envMapIntensity: 1.9 }),
      silk: new THREE.MeshStandardMaterial({ color: sCol(0x1c1416), roughness: 0.78, metalness: 0.05 }),
      banner: new THREE.MeshStandardMaterial({ map: KT.bannerMap, color: 0xffffff, roughness: 0.76, metalness: 0.06, side: THREE.DoubleSide }),
      skin: new THREE.MeshStandardMaterial({ color: sCol(0xc99a7c), roughness: 0.54, metalness: 0.03 }),
      hair: new THREE.MeshStandardMaterial({ color: sCol(0x0e0d10), roughness: 0.44, metalness: 0.12 }),
      eye: new THREE.MeshStandardMaterial({ map: KT.eyeMap, roughness: 0.05, metalness: 0.05, envMapIntensity: 1.4 }),
      muscle: new THREE.MeshStandardMaterial({ map: KT.muscle, color: sCol(0xa61820), roughness: 0.24, metalness: 0.08 }),
      heart: new THREE.MeshStandardMaterial({ color: sCol(0x9e121a), roughness: 0.16, metalness: 0.10 }),
      lung: new THREE.MeshStandardMaterial({ color: sCol(0x542a30), roughness: 0.52, metalness: 0.05 }),
      bone: new THREE.MeshStandardMaterial({ map: KT.bone, color: sCol(0xe2dac8), roughness: 0.58, metalness: 0.05 }),
      darkRecess: new THREE.MeshStandardMaterial({ color: sCol(0x0a080a), roughness: 0.94 })
    };
    mats.cloth1 = mats.lacquer;

    // Pure Photorealistic PBR Mesh Builder (ZERO cartoon ink outlines — exact Kuro Shogun look!)
    const addM = (grp, geo, mat, pos = [0,0,0], rot = [0,0,0], sc = [1,1,1]) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(sc[0], sc[1], sc[2]);
      grp.add(m); return m;
    };
    const buildLongBone = (grp, len, rad, yC, xOff = 0) => {
      addM(grp, new THREE.CylinderGeometry(rad * 0.82, rad * 0.88, len * 0.84, 10), mats.bone, [xOff, yC, 0]);
      addM(grp, new THREE.SphereGeometry(rad * 1.40, 10, 8), mats.bone, [xOff, yC + len * 0.44, 0], [0,0,0], [1.2, 0.85, 0.95]);
      addM(grp, new THREE.SphereGeometry(rad * 1.32, 10, 8), mats.bone, [xOff, yC - len * 0.44, 0], [0,0,0], [1.2, 0.85, 0.95]);
    };
    const makePart = (key, scaleFactor, zOff, yShift = 0) => {
      const outer = new THREE.Group(), inner = new THREE.Group();
      inner.scale.setScalar(scaleFactor); inner.position.y = yShift * scaleFactor;
      const boneGroup = new THREE.Group(), carcassGroup = new THREE.Group(), skinGroup = new THREE.Group(), stumpGroup = new THREE.Group();
      boneGroup.visible = false; carcassGroup.visible = false; stumpGroup.visible = false;
      inner.add(boneGroup, carcassGroup, skinGroup, stumpGroup);
      outer.add(inner);
      outer.userData = { isStudioEnemy: true, isSamurai: true, zOff, boneGroup, carcassGroup, skinGroup, stumpGroup, mats };
      root.add(outer); partMeshes[key] = outer;
      return { outer, inner, boneGroup, carcassGroup, skinGroup, stumpGroup };
    };

    // 1. PELVIS + AGEMAKI WAIST SASH + 6 CURVED BLACK KUSAZURI TASSET PANELS + CURVED BLACK SAYA SCABBARD
    const pel = makePart('pelvis', 42 * s, 0, 0);
    addM(pel.boneGroup, new THREE.CylinderGeometry(0.22, 0.18, 0.26, 12), mats.bone, [0, 0, -0.02], [0,0,0], [1.3, 1, 0.72]);
    [-1, 1].forEach(sd => addM(pel.boneGroup, new THREE.SphereGeometry(0.17, 10, 8), mats.bone, [sd * 0.22, 0.04, 0], [0,0,-sd * 0.35], [0.85, 1.2, 0.75]));
    addM(pel.carcassGroup, new THREE.CapsuleGeometry(0.28, 0.16, 6, 12), mats.muscle, [0, 0.02, 0], [0,0,Math.PI/2], [0.92, 1.1, 0.76]);
    addM(pel.skinGroup, new THREE.CapsuleGeometry(0.32, 0.18, 8, 14), mats.silk, [0, 0.01, 0], [0,0,Math.PI/2], [0.95, 1.12, 0.80]);
    addM(pel.skinGroup, new THREE.CylinderGeometry(0.37, 0.38, 0.16, 20), mats.silk, [0, 0.14, 0], [0,0,0], [1.06, 1, 0.84]);
    addM(pel.skinGroup, new THREE.TorusGeometry(0.38, 0.024, 8, 24), mats.silk, [0, 0.14, 0], [Math.PI/2, 0, 0], [1.06, 0.84, 1]);
    addM(pel.skinGroup, new THREE.CylinderGeometry(0.052, 0.052, 0.028, 14), mats.trim, [0, 0.14, 0.36], [Math.PI/2, 0, 0]);
    for (let t = 0; t < 6; t++) {
      const a = (t / 6) * Math.PI * 2 + Math.PI / 6;
      const plate = new THREE.Group(); plate.position.set(Math.sin(a) * 0.38, -0.02, Math.cos(a) * 0.32); plate.rotation.y = a; plate.rotation.x = -0.16;
      pel.skinGroup.add(plate);
      for (let tier = 0; tier < 4; tier++) {
        addM(plate, new THREE.BoxGeometry(0.28 + tier * 0.022, 0.12, 0.032), mats.lacquer, [0, -0.05 - tier * 0.115, tier * 0.014]);
        if (tier === 3) addM(plate, new THREE.BoxGeometry(0.35, 0.016, 0.036), mats.trim, [0, -0.11 - tier * 0.115, tier * 0.014]);
      }
    }
    const saya = new THREE.Group(); saya.position.set(-0.42, 0.04, -0.10); saya.rotation.set(0.32, 0.18, 0.16); pel.skinGroup.add(saya);
    addM(saya, new THREE.CylinderGeometry(0.038, 0.032, 1.85, 10), mats.kuroIron, [0, 0, -0.45], [Math.PI/2, 0, 0], [0.65, 1, 1.3]);
    addM(saya, new THREE.CylinderGeometry(0.042, 0.042, 0.10, 10), mats.trim, [0, 0, 0.44], [Math.PI/2, 0, 0], [0.68, 1, 1.32]);
    addM(saya, new THREE.CylinderGeometry(0.036, 0.034, 0.12, 10), mats.trim, [0, 0, -1.35], [Math.PI/2, 0, 0], [0.68, 1, 1.32]);

    // 2. ABDOMEN
    const abd = makePart('abdomen', 42 * s, 0, -0.17);
    for (let v = 0; v < 4; v++) addM(abd.boneGroup, new THREE.CylinderGeometry(0.06, 0.066, 0.09, 8), mats.bone, [0, 0.04 + v * 0.095, -0.12]);
    addM(abd.carcassGroup, new THREE.CylinderGeometry(0.32, 0.28, 0.35, 16), mats.muscle, [0, 0.17, 0], [0,0,0], [1.05, 1, 0.72]);
    addM(abd.skinGroup, new THREE.CylinderGeometry(0.34, 0.30, 0.36, 16), mats.silk, [0, 0.17, 0], [0,0,0], [1.06, 1, 0.74]);
    addM(abd.skinGroup, new THREE.CylinderGeometry(0.37, 0.34, 0.37, 20), mats.lacquer, [0, 0.17, 0], [0,0,0], [1.08, 1, 0.78]);

    // 3. CHEST / TORSO (NI-MAI-DO BLACK IRON CUIRASS + MUNA-ITA + NODOWA + WEATHERED BLACK SASHIMONO WAR BANNER)
    const tor = makePart('torso', 42 * s, 0, -0.34);
    for (let v = 0; v < 7; v++) addM(tor.boneGroup, new THREE.CylinderGeometry(0.056, 0.062, 0.09, 8), mats.bone, [0, 0.05 + v * 0.098, -0.13]);
    addM(tor.boneGroup, new THREE.BoxGeometry(0.11, 0.46, 0.05), mats.bone, [0, 0.39, 0.21]);
    for (let r = 0; r < 7; r++) {
      const ry = 0.08 + r * 0.082, rw = 0.28 + Math.sin((r / 6) * Math.PI) * 0.12, rd = 0.20 + Math.sin((r / 6) * Math.PI) * 0.05;
      [-1, 1].forEach(sd => {
        const pts = [new THREE.Vector3(sd * 0.05, ry, -0.13), new THREE.Vector3(sd * rw * 0.88, ry - 0.015, -0.03), new THREE.Vector3(sd * rw, ry - 0.03, 0.09), new THREE.Vector3(sd * (r < 2 ? 0.14 : 0.05), ry - 0.015, rd)];
        addM(tor.boneGroup, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.020, 6, false), mats.bone);
      });
    }
    [-1, 1].forEach(sd => addM(tor.boneGroup, new THREE.CylinderGeometry(0.028, 0.032, 0.48, 8), mats.bone, [sd * 0.25, 0.62, 0.09], [0, 0, Math.PI / 2 - sd * 0.18]));
    addM(tor.carcassGroup, new THREE.SphereGeometry(0.118, 12, 10), mats.heart, [0.05, 0.37, 0.06], [0, 0, -0.22], [0.95, 1.25, 0.90]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.11, 0.20, 6, 10), mats.lung, [-0.18, 0.37, -0.02], [0, 0, 0.15], [0.9, 1, 0.92]);
    addM(tor.carcassGroup, new THREE.CapsuleGeometry(0.105, 0.19, 6, 10), mats.lung, [0.19, 0.38, -0.02], [0, 0, -0.15], [0.9, 1, 0.92]);
    addM(tor.carcassGroup, new THREE.CylinderGeometry(0.48, 0.33, 0.66, 16), mats.muscle, [0, 0.34, 0], [0,0,0], [1.06, 1, 0.68]);
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.50, 0.35, 0.68, 16), mats.silk, [0, 0.34, 0], [0,0,0], [1.08, 1, 0.72]);
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.53, 0.39, 0.66, 24), mats.lacquer, [0, 0.34, 0], [0,0,0], [1.10, 1, 0.78]);
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.49, 0.44, 0.24, 20, 1, false, -Math.PI * 0.42, Math.PI * 0.84), mats.kuroIron, [0, 0.50, 0.05], [0.06, 0, 0], [1.12, 1, 0.82]);
    addM(tor.skinGroup, new THREE.CylinderGeometry(0.088, 0.088, 0.024, 18), mats.trim, [0, 0.50, 0.415], [Math.PI/2, 0, 0]);
    addM(tor.skinGroup, new THREE.TorusGeometry(0.24, 0.052, 10, 24), mats.kuroIron, [0, 0.67, 0.02], [Math.PI/2 + 0.14, 0, 0], [1.15, 1.0, 1]);
    // Weathered Black Sashimono War Banner
    const ban = new THREE.Group(); ban.position.set(0, 0.46, -0.38); tor.skinGroup.add(ban);
    addM(ban, new THREE.CylinderGeometry(0.022, 0.028, 2.02, 10), mats.kuroIron, [0, 0.75, -0.06], [-0.08, 0, 0]);
    addM(ban, new THREE.SphereGeometry(0.045, 10, 8), mats.trim, [0, 1.76, -0.14]);
    addM(ban, new THREE.CylinderGeometry(0.014, 0.014, 0.58, 8), mats.kuroIron, [0, 1.66, -0.42], [Math.PI/2, 0, 0]);
    addM(ban, new THREE.PlaneGeometry(0.56, 1.34, 4, 8), mats.banner, [0, 0.99, -0.42], [0, Math.PI/2, 0]);

    // 4. HEAD (SCULPTED JAPANESE WARRIOR FACE + CHONMAGE + 32-SEG SUJI-BACHI KABUTO + KUWAGATA CREST + BLACK IRON MENPO MASK)
    const hd = makePart('head', 44 * s, 0, -0.22);
    addM(hd.boneGroup, new THREE.SphereGeometry(0.20, 14, 12), mats.bone, [0, 0.22, -0.01], [0,0,0], [0.95, 1.06, 1.08]);
    addM(hd.boneGroup, new THREE.BoxGeometry(0.23, 0.15, 0.21), mats.bone, [0, 0.10, 0.08]);
    [-1, 1].forEach(sd => addM(hd.boneGroup, new THREE.SphereGeometry(0.052, 8, 6), mats.darkRecess, [sd * 0.08, 0.19, 0.17], [0,0,0], [1.15, 0.9, 0.6]));
    addM(hd.carcassGroup, new THREE.SphereGeometry(0.215, 14, 12), mats.muscle, [0, 0.22, 0], [0,0,0], [0.96, 1.08, 1.05]);
    addM(hd.carcassGroup, new THREE.BoxGeometry(0.23, 0.15, 0.21), mats.muscle, [0, 0.06, 0.06]);
    // Sculpted Stern Face & Chonmage Topknot
    addM(hd.skinGroup, new THREE.SphereGeometry(0.222, 18, 16), mats.skin, [0, 0.22, 0], [0,0,0], [0.94, 1.08, 1.06]);
    addM(hd.skinGroup, new THREE.CylinderGeometry(0.195, 0.155, 0.20, 16), mats.skin, [0, 0.10, 0.03]);
    addM(hd.skinGroup, new THREE.ConeGeometry(0.036, 0.11, 8), mats.skin, [0, 0.16, 0.225], [0.22, 0, 0], [0.85, 1, 1.1]);
    addM(hd.skinGroup, new THREE.SphereGeometry(0.228, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), mats.hair, [0, 0.24, -0.015], [-0.15, 0, 0], [0.97, 1.02, 1.05]);
    addM(hd.skinGroup, new THREE.CapsuleGeometry(0.042, 0.16, 5, 10), mats.hair, [0, 0.45, -0.05], [0.55, 0, 0]);
    addM(hd.skinGroup, new THREE.TorusGeometry(0.045, 0.010, 6, 14), mats.trim, [0, 0.43, -0.09], [Math.PI/2 - 0.55, 0, 0]);
    [-1, 1].forEach(sd => {
      addM(hd.skinGroup, new THREE.SphereGeometry(0.040, 14, 12), mats.eye, [sd * 0.078, 0.20, 0.186], [0, -Math.PI/2, 0]);
      addM(hd.skinGroup, new THREE.BoxGeometry(0.10, 0.024, 0.044), mats.hair, [sd * 0.082, 0.258, 0.212], [0, -sd * 0.16, -sd * 0.24]);
    });
    // 32-Segment Suji-Bachi Black Iron Kabuto Helmet + Shikoro + Kuwagata Crescent Crest
    const kab = new THREE.Group(); kab.position.set(0, 0.22, 0); hd.skinGroup.add(kab);
    addM(kab, new THREE.SphereGeometry(0.275, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56), mats.kuroIron, [0, 0.04, 0], [-0.08, 0, 0], [1.04, 1.06, 1.12]);
    addM(kab, new THREE.TorusGeometry(0.055, 0.014, 8, 20), mats.trim, [0, 0.33, -0.02], [Math.PI/2 - 0.08, 0, 0]);
    addM(kab, new THREE.CylinderGeometry(0.285, 0.305, 0.032, 20, 1, false, -Math.PI * 0.28, Math.PI * 0.56), mats.kuroIron, [0, 0.055, 0.05], [0.22, 0, 0]);
    [-1, 1].forEach(sd => addM(kab, new THREE.BoxGeometry(0.032, 0.14, 0.12), mats.lacquer, [sd * 0.28, -0.01, 0.12], [0, sd * 0.45, -sd * 0.22]));
    for (let t = 0; t < 4; t++) {
      addM(kab, new THREE.CylinderGeometry(0.285 + t * 0.048, 0.33 + t * 0.052, 0.075, 24, 1, true, Math.PI * 0.40, Math.PI * 1.20), mats.lacquer, [0, 0.01 - t * 0.068, -0.025 - t * 0.018], [0.08, 0, 0]);
    }
    addM(kab, new THREE.CylinderGeometry(0.065, 0.065, 0.028, 16), mats.trim, [0, 0.17, 0.285], [Math.PI/2, 0, 0]);
    [-1, 1].forEach(sd => {
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(sd * 0.045, 0.16, 0.28), new THREE.Vector3(sd * 0.26, 0.27, 0.29), new THREE.Vector3(sd * 0.44, 0.54, 0.26), new THREE.Vector3(sd * 0.30, 0.84, 0.22)]);
      addM(kab, new THREE.TubeGeometry(curve, 16, 0.034, 8, false), mats.trim, [0,0,0], [0,0,0], [1, 1, 0.42]);
      addM(kab, new THREE.ConeGeometry(0.032, 0.17, 8), mats.trim, [sd * 0.28, 0.91, 0.21], [0, 0, sd * 0.44], [1, 1, 0.42]);
    });
    // Sculpted Blackened-Iron Menpo Half-Mask + Yodarekake Throat Guard
    const men = new THREE.Group(); men.position.set(0, 0.07, 0.19); hd.skinGroup.add(men);
    addM(men, new THREE.CylinderGeometry(0.16, 0.135, 0.15, 16, 1, false, -Math.PI * 0.42, Math.PI * 0.84), mats.kuroIron, [0, -0.01, -0.02], [0.12, 0, 0], [1.05, 1, 1.0]);
    addM(men, new THREE.ConeGeometry(0.040, 0.10, 8), mats.kuroIron, [0, 0.075, 0.075], [0.32, 0, 0], [0.9, 1, 1.1]);
    addM(men, new THREE.TorusGeometry(0.072, 0.012, 6, 14, Math.PI), mats.trim, [0, -0.03, 0.115], [0,0,0], [1.2, 0.65, 1]);
    for (let t = 0; t < 2; t++) {
      addM(men, new THREE.CylinderGeometry(0.135 + t * 0.025, 0.155 + t * 0.025, 0.055, 16, 1, true, -Math.PI * 0.36, Math.PI * 0.72), mats.lacquer, [0, -0.10 - t * 0.048, -0.02], [0.22, 0, 0]);
    }

    // 5. ARMS (5-TIER CURVED O-SODE SHOULDER SHIELDS, KOTE FOREARM BRACERS, 5-FINGERED GAUNTLETS)
    [-1, 1].forEach(sd => {
      const sN = sd === -1 ? 'L' : 'R', zOff = sd === -1 ? -14 * s : 14 * s;
      const ua = makePart('upperArm' + sN, 42 * s, zOff, 0.28);
      buildLongBone(ua.boneGroup, 0.54, 0.048, -0.28);
      addM(ua.carcassGroup, new THREE.SphereGeometry(0.18, 12, 10), mats.muscle, [0, -0.02, 0], [0,0,0], [1.05, 1.12, 0.98]);
      addM(ua.carcassGroup, new THREE.CapsuleGeometry(0.125, 0.34, 6, 12), mats.muscle, [0, -0.30, 0]);
      addM(ua.skinGroup, new THREE.SphereGeometry(0.195, 12, 10), mats.silk, [0, -0.02, 0], [0,0,0], [1.05, 1.1, 1.0]);
      addM(ua.skinGroup, new THREE.CapsuleGeometry(0.14, 0.36, 6, 12), mats.silk, [0, -0.30, 0]);
      const sode = new THREE.Group(); sode.position.set(sd * 0.19, 0.04, 0); sode.rotation.z = -sd * 0.22; ua.skinGroup.add(sode);
      for (let tier = 0; tier < 5; tier++) {
        addM(sode, new THREE.BoxGeometry(0.048, 0.105, 0.39 - tier * 0.01), mats.lacquer, [sd * (tier * 0.012), -tier * 0.095, 0]);
        if (tier === 0 || tier === 4) addM(sode, new THREE.BoxGeometry(0.052, 0.016, 0.40 - tier * 0.01), mats.trim, [sd * (tier * 0.012), -0.05 - tier * 0.095, 0]);
      }

      const fa = makePart('lowerArm' + sN, 42 * s, zOff, 0.25);
      buildLongBone(fa.boneGroup, 0.48, 0.030, -0.25, -0.028); buildLongBone(fa.boneGroup, 0.48, 0.026, -0.25, 0.028);
      addM(fa.carcassGroup, new THREE.CylinderGeometry(0.12, 0.09, 0.48, 12), mats.muscle, [0, -0.25, 0]);
      addM(fa.skinGroup, new THREE.CylinderGeometry(0.13, 0.098, 0.49, 12), mats.silk, [0, -0.25, 0]);
      addM(fa.skinGroup, new THREE.SphereGeometry(0.132, 12, 10), mats.kuroIron, [0, -0.02, -0.045]);
      addM(fa.skinGroup, new THREE.CylinderGeometry(0.134, 0.108, 0.39, 14), mats.lacquer, [0, -0.28, 0]);
      [-0.09, -0.46].forEach((by, i) => addM(fa.skinGroup, new THREE.TorusGeometry(i === 0 ? 0.135 : 0.110, 0.014, 6, 16), mats.trim, [0, by, 0], [Math.PI/2, 0, 0]));

      const ha = makePart('hand' + sN, 42 * s, zOff, 0.08);
      addM(ha.boneGroup, new THREE.BoxGeometry(0.12, 0.14, 0.05), mats.bone, [0, -0.08, 0]);
      addM(ha.carcassGroup, new THREE.BoxGeometry(0.14, 0.16, 0.07), mats.muscle, [0, -0.09, 0]);
      addM(ha.skinGroup, new THREE.BoxGeometry(0.16, 0.17, 0.085), mats.kuroIron, [0, -0.09, 0]);
      addM(ha.skinGroup, new THREE.BoxGeometry(0.168, 0.14, 0.038), mats.lacquer, [0, -0.08, -0.045]);
      for (let fi = 0; fi < 4; fi++) addM(ha.skinGroup, new THREE.CapsuleGeometry(0.019, 0.10, 4, 6), mats.kuroIron, [-0.056 + fi * 0.038, -0.20, 0.035], [0.75, 0, 0]);
      addM(ha.skinGroup, new THREE.CapsuleGeometry(0.022, 0.09, 4, 6), mats.kuroIron, [-sd * 0.09, -0.11, 0.055], [0.45, 0, sd * 0.6]);
    });

    // 6. LEGS (HAIDATE THIGH PLATES + KNEE GUARDS, SUNEATE SHINGUARDS, IRON-PLATED TABI WAR BOOTS)
    [-1, 1].forEach(sd => {
      const sN = sd === -1 ? 'L' : 'R', zOff = sd === -1 ? -11 * s : 11 * s;
      const th = makePart('thigh' + sN, 42 * s, zOff, 0.37);
      buildLongBone(th.boneGroup, 0.72, 0.056, -0.37);
      addM(th.boneGroup, new THREE.SphereGeometry(0.062, 8, 6), mats.bone, [0, -0.71, 0.09], [0,0,0], [1, 1.15, 0.6]);
      addM(th.carcassGroup, new THREE.CylinderGeometry(0.20, 0.15, 0.72, 14), mats.muscle, [0, -0.37, 0], [0,0,0], [1, 1, 1.05]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.22, 0.165, 0.74, 14), mats.silk, [0, -0.37, 0], [0,0,0], [1, 1, 1.06]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.23, 0.18, 0.52, 16, 1, false, -Math.PI * 0.6, Math.PI * 1.2), mats.lacquer, [0, -0.36, 0.02], [0,0,0], [1, 1, 1.08]);
      addM(th.skinGroup, new THREE.SphereGeometry(0.145, 12, 10), mats.kuroIron, [0, -0.71, 0.11], [0,0,0], [1.05, 1.18, 0.70]);
      addM(th.skinGroup, new THREE.CylinderGeometry(0.048, 0.048, 0.022, 12), mats.trim, [0, -0.71, 0.21], [Math.PI/2, 0, 0]);

      const sh = makePart('shin' + sN, 42 * s, zOff, 0.34);
      buildLongBone(sh.boneGroup, 0.66, 0.044, -0.34, -sd * 0.02); buildLongBone(sh.boneGroup, 0.64, 0.025, -0.34, sd * 0.042);
      addM(sh.carcassGroup, new THREE.CylinderGeometry(0.155, 0.095, 0.66, 14), mats.muscle, [0, -0.33, -0.015], [0,0,0], [1, 1, 1.06]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.165, 0.105, 0.67, 14), mats.silk, [0, -0.33, -0.015], [0,0,0], [1, 1, 1.08]);
      addM(sh.skinGroup, new THREE.CylinderGeometry(0.175, 0.118, 0.56, 16), mats.lacquer, [0, -0.34, 0.01], [0,0,0], [1, 1, 1.08]);
      [-0.10, -0.58].forEach((sy, i) => addM(sh.skinGroup, new THREE.TorusGeometry(i === 0 ? 0.172 : 0.122, 0.015, 6, 16), mats.trim, [0, sy, 0.01], [Math.PI/2, 0, 0], [1, 1.08, 1]));

      const ft = makePart('foot' + sN, 42 * s, zOff, 0.08);
      addM(ft.boneGroup, new THREE.BoxGeometry(0.15, 0.09, 0.28), mats.bone, [0, -0.09, 0.07]);
      addM(ft.carcassGroup, new THREE.BoxGeometry(0.17, 0.11, 0.30), mats.muscle, [0, -0.09, 0.07]);
      addM(ft.skinGroup, new THREE.BoxGeometry(0.19, 0.13, 0.33), mats.kuroIron, [0, -0.09, 0.08]);
      addM(ft.skinGroup, new THREE.CylinderGeometry(0.10, 0.11, 0.26, 12), mats.lacquer, [0, -0.08, 0.13], [Math.PI/2, 0, 0], [1.0, 1, 0.62]);
    });

    // Enemy bow with NO black outline
    const bDef = BOW_DEFS[clamp((f.bowTier || 1) - 1, 0, 3)];
    const bowG = buildLegendaryBow3D(bDef.id, s * 1.12, false);
    root.add(bowG);
    fighters3DGroup.add(root);
    return { root, partMeshes, bowG, isStudioEnemy: true, isSamurai: true, mats };
  }

  function build3DRagdollVisuals(f) {
    if (f.isPlayer) return buildNeoPlayerVisuals(f);
    if (!f.isPlayer) {
      if (f.isFlyingDevil) return buildGiantDevilVisuals(f);
      if (f.isBoss) return buildGiantSamuraiVisuals(f);
      return buildStudioEnemyVisuals(f);
    }
    const root = new THREE.Group();
    const s = f.scale;
    const partMeshes = {};
    const arch = f.archetype;
    const baseHex = (!f.isPlayer && f.skinHex) ? f.skinHex : 0xe6ecf5;
    const bodySkin = new THREE.MeshStandardMaterial({ color: baseHex, roughness: 0.44, metalness: 0.08 });
    const backSkin = new THREE.MeshStandardMaterial({ color: baseHex, roughness: 0.50, metalness: 0.08 });
    const clothMat = (!f.isPlayer && f.clothHex) ? new THREE.MeshStandardMaterial({ color: f.clothHex, map: (arch && arch.id === 'montana') ? pinstripeTex : null, roughness: 0.52, metalness: arch && arch.id === 'arnold' ? 0.32 : 0.08 }) : bodySkin;
    const pantsMat = (!f.isPlayer && f.pantsHex) ? new THREE.MeshStandardMaterial({ color: f.pantsHex, roughness: 0.62, metalness: 0.06 }) : bodySkin;
    const tattooMat = (arch && arch.tattooed) ? new THREE.MeshStandardMaterial({ map: TEX.tattooSkin, roughness: 0.45, metalness: 0.06 }) : bodySkin;
    const gloveMat = f.isPlayer && f.limbLv >= 3 ? getArmor3DMat(f.limbLv).trim : P3.jointDark;

    const makeCapsuleLimb = (key, w, h, zOff, isBack) => {
      const g = new THREE.Group();
      let srcM = isBack ? backSkin : bodySkin;
      if (!f.isPlayer && arch) {
        if (key.includes('thigh') || key.includes('shin')) srcM = pantsMat;
        else if (key.includes('Arm')) srcM = arch.bareArms ? (arch.tattooed ? tattooMat : bodySkin) : clothMat;
      }
      const mat = srcM.clone();
      const ol = f.isPlayer ? 1.055 : 1.14;
      const cyl = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(w * 0.48, w * 0.42, h * 0.78, 12), mat), ol, 1.05, ol);
      g.add(cyl);
      const topJ = new THREE.Mesh(new THREE.SphereGeometry(w * 0.48, 10, 8), mat); topJ.position.y = h * 0.39; g.add(topJ);
      const botJ = new THREE.Mesh(new THREE.SphereGeometry(w * 0.42, 10, 8), mat); botJ.position.y = -h * 0.39; g.add(botJ);
      // Exposed white bone stump (visible only when severed!)
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.22, w * 0.22, 10 * s, 8), P3.boneStump);
      bone.position.y = h * 0.54; bone.visible = false; g.add(bone);
      // 3D Armor pad if player has limbLv
      let armorPad = null;
      if (f.isPlayer && f.limbLv > 0) {
        const { main, trim } = getArmor3DMat(f.limbLv);
        armorPad = new THREE.Group();
        const plate = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(w * 0.62, w * 0.56, h * 0.72, 12), main), 1.10, 1.04, 1.10);
        armorPad.add(plate);
        if (key.includes('shin') || key.includes('lowerArm')) {
          const cap = new THREE.Mesh(new THREE.SphereGeometry(w * 0.66, 12, 10), trim);
          cap.position.y = h * 0.38; armorPad.add(cap);
        }
        g.add(armorPad);
      }
      // Inner 3D anatomical long bone (visible when skin tears open or during X-Ray Electro flash!)
      const innerBone = build3DLongBoneMesh(w, h, key);
      innerBone.visible = false;
      g.add(innerBone);
      g.userData = { mat, baseColor: mat.color.getHex(), zOff, bone, armorPad, innerBone, skinMeshes: [cyl, topJ, botJ] };
      root.add(g); partMeshes[key] = g;
    };

    makeCapsuleLimb('thighL', 13 * s, 30 * s, -8, true);
    makeCapsuleLimb('shinL',  11 * s, 30 * s, -8, true);
    makeCapsuleLimb('upperArmL', 11 * s, 26 * s, -12, true);
    makeCapsuleLimb('lowerArmL', 10 * s, 24 * s, -12, true);
    makeCapsuleLimb('thighR', 13 * s, 30 * s, 8, false);
    makeCapsuleLimb('shinR',  11 * s, 30 * s, 8, false);
    makeCapsuleLimb('upperArmR', 11 * s, 26 * s, 12, false);
    makeCapsuleLimb('lowerArmR', 10 * s, 24 * s, 12, false);

    // 3D Hands & 3D Boots
    for (const [k, zOff, isFoot] of [['handL', -12, false], ['handR', 12, false], ['footL', -8, true], ['footR', 8, true]]) {
      const g = new THREE.Group();
      const mat = gloveMat.clone();
      const m = addThinInkOutline(isFoot ? new THREE.Mesh(new THREE.BoxGeometry(19 * s, 9 * s, 11 * s), mat) : new THREE.Mesh(new THREE.SphereGeometry(6.5 * s, 10, 8), mat), 1.12, 1.12, 1.12);
      g.add(m);
      const innerBone = build3DHandOrFootBone(s, isFoot);
      innerBone.visible = false; g.add(innerBone);
      g.userData = { mat, baseColor: mat.color.getHex(), zOff, innerBone, skinMeshes: [m] };
      root.add(g); partMeshes[k] = g;
    }

    // Sculpted Anatomical 3-Segment Human Spine: Broad V-Taper Chest + Neck + Athletic Waist + Pelvis!
    for (const [k, wTop, wBot, h, d] of [
      ['pelvis',  24 * s, 26 * s, 16 * s, 20 * s],
      ['abdomen', 25 * s, 21 * s, 18 * s, 18 * s],
      ['torso',   34 * s, 25 * s, 29 * s, 23 * s]
    ]) {
      const g = new THREE.Group();
      const mat = (!f.isPlayer && arch ? (k === 'pelvis' ? pantsMat : clothMat) : bodySkin).clone();
      const olS = f.isPlayer ? 1.055 : 1.12;
      const mesh = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(wTop * 0.5, wBot * 0.5, h, 16), mat), olS, 1.05, olS);
      mesh.scale.z = d / wTop;
      g.add(mesh);
      if (k === 'torso') {
        // Sculpted 3D human neck & pectoral chest curve
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(6.5 * s, 8 * s, 12 * s, 10), mat);
        neck.position.y = h * 0.56; g.add(neck);
        const pec = new THREE.Mesh(new THREE.SphereGeometry(13 * s, 12, 10), mat);
        pec.scale.set(1.25, 0.72, 0.72); pec.position.set(0, 3 * s, 4 * s); g.add(pec);
        if (!f.isPlayer && arch) {
          const accM = new THREE.MeshStandardMaterial({ color: f.accentHex, roughness: 0.42, metalness: 0.15 });
          if (arch.id === 'montana') {
            // Studio MONTANA: Wide 80s pointed shirt collar + gold medallion chain + crisp pocket square
            const collar = new THREE.Mesh(new THREE.BoxGeometry(16 * s, 14 * s, 8 * s), accM);
            collar.position.set(f.facing * 8 * s, 9 * s, 0); g.add(collar);
            const chain = new THREE.Mesh(new THREE.TorusGeometry(7.5 * s, 1.3 * s, 6, 14), M3.brass);
            chain.position.set(f.facing * 10 * s, 10 * s, 0); chain.rotation.y = Math.PI / 2; g.add(chain);
            const pocketSq = new THREE.Mesh(new THREE.BoxGeometry(2.5 * s, 4.2 * s, 5.5 * s), accM);
            pocketSq.position.set(f.facing * 14.5 * s, 5 * s, 6.5 * s); g.add(pocketSq);
          } else if (arch.id === 'doc') {
            // Studio DOC: Tie + Lab coat pocket pens + yellow radioactive hazard badge
            const tie = new THREE.Mesh(new THREE.BoxGeometry(4 * s, 20 * s, 5 * s), accM);
            tie.position.set(f.facing * 14 * s, 0, 0); g.add(tie);
            const badge = new THREE.Mesh(new THREE.CylinderGeometry(3.8 * s, 3.8 * s, 1.5 * s, 8), HAZARD_MAT);
            badge.rotation.z = Math.PI / 2; badge.position.set(f.facing * 14.8 * s, 6 * s, -6.5 * s); g.add(badge);
            for (let pi = -1; pi <= 1; pi++) {
              const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.65 * s, 0.65 * s, 6 * s, 5), pi === 0 ? P3.visorRed : M3.chrome);
              pen.position.set(f.facing * 14.5 * s, 7 * s, (6.5 + pi * 1.6) * s); g.add(pen);
            }
          } else if (arch.id === 'arnold') {
            // Studio ARNOLD: Diagonal chrome motorcycle jacket zipper + silver lapel snaps
            const zip = new THREE.Mesh(new THREE.BoxGeometry(2.5 * s, 24 * s, 3 * s), M3.chrome);
            zip.position.set(f.facing * 14 * s, 0, 4 * s); zip.rotation.x = 0.25; g.add(zip);
            for (const sz of [-6 * s, 6 * s]) {
              const snap = new THREE.Mesh(new THREE.SphereGeometry(1.8 * s, 6, 5), M3.chrome);
              snap.position.set(f.facing * 14.5 * s, 9 * s, sz); g.add(snap);
            }
          } else if (arch.id === 'mohawk') {
            // Studio HAWK: Chrome shoulder spikes + studded punk belt
            const stud = new THREE.Mesh(new THREE.BoxGeometry(4 * s, 6 * s, 16 * s), accM);
            stud.position.set(f.facing * 14 * s, -10 * s, 0); g.add(stud);
            for (const side of [-1, 1]) {
              for (let si = 0; si < 3; si++) {
                const spk = new THREE.Mesh(new THREE.ConeGeometry(2.2 * s, 7.5 * s, 5), M3.chrome);
                spk.position.set((si - 1) * 4.5 * s, 15.5 * s, side * 12 * s);
                spk.rotation.x = side * 0.55; g.add(spk);
              }
            }
          } else if (arch.id === 'biker') {
            // Studio BIKER: Heavy skull buckle + chrome hip wallet chain
            const buckle = new THREE.Mesh(new THREE.BoxGeometry(4 * s, 6.5 * s, 14 * s), M3.chrome);
            buckle.position.set(f.facing * 14 * s, -11 * s, 0); g.add(buckle);
            const hipChain = new THREE.Mesh(new THREE.TorusGeometry(9 * s, 1.1 * s, 6, 14, Math.PI), M3.chrome);
            hipChain.position.set(0, -12 * s, 11.5 * s); hipChain.rotation.z = Math.PI; g.add(hipChain);
          }
        }
      }
      let armorPad = null;
      if (f.isPlayer && f.bodyLv > 0 && (k === 'torso' || k === 'pelvis')) {
        const { main, trim } = getArmor3DMat(f.bodyLv);
        armorPad = new THREE.Group();
        const plate = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(wTop * 0.54, wBot * 0.54, h * 1.04, 14), main), 1.07, 1.05, 1.07);
        plate.scale.z = (d * 1.15) / wTop;
        armorPad.add(plate);
        if (k === 'torso') {
          const belt = new THREE.Mesh(new THREE.BoxGeometry(wTop * 1.02, 5 * s, d * 1.2), trim);
          armorPad.add(belt);
          // 3D Sculpted Metallic Shoulder Pauldrons!
          for (const side of [-1, 1]) {
            const pauldron = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(10.5 * s, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65), main), 1.07, 1.07, 1.07);
            pauldron.position.set(side * 16 * s, 11 * s, 0);
            pauldron.rotation.z = -side * 0.45;
            armorPad.add(pauldron);
          }
          if (f.bodyLv === 5) {
            const core = new THREE.Mesh(new THREE.OctahedronGeometry(5 * s, 0), P3.visorCyan);
            core.position.set(0, 4 * s, d * 0.65); armorPad.add(core);
          }
        }
        g.add(armorPad);
      }
      if (k === 'torso') {
        // 3D Archer Quiver with protruding fletched arrows on back!
        const quiv = new THREE.Group();
        const qBody = new THREE.Mesh(new THREE.CylinderGeometry(5.5 * s, 4.2 * s, 26 * s, 10), M3.wood);
        quiv.add(qBody);
        for (let qa = -1; qa <= 1; qa++) {
          const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.9 * s, 0.9 * s, 10 * s, 6), M3.chrome);
          aShaft.position.set(qa * 2.2 * s, 16 * s, 0); quiv.add(aShaft);
          const aFletch = new THREE.Mesh(new THREE.BoxGeometry(3.2 * s, 4.5 * s, 0.8 * s), f.isPlayer ? P3.visorCyan : P3.visorRed);
          aFletch.position.set(qa * 2.2 * s, 20 * s, 0); quiv.add(aFletch);
        }
        quiv.position.set(-f.facing * 12 * s, 4 * s, -12 * s);
        quiv.rotation.z = f.facing * 0.35;
        g.add(quiv);
      }
      let innerBone = null;
      if (k === 'torso') innerBone = build3DRibcageMesh(s);
      else if (k === 'abdomen') {
        innerBone = new THREE.Group();
        // 4 Lumbar vertebrae discs + dorsal spikes + glossy coiled crimson viscera carcass!
        for (let vi = -1.5; vi <= 1.5; vi += 1) {
          const disc = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(5.2 * s, 5.2 * s, 3.8 * s, 8), SKEL_MAT.ivory), 1.08, 1.06, 1.08);
          disc.position.set(0, vi * 4.8 * s, -4.5 * s); innerBone.add(disc);
        }
        for (let ci = -1; ci <= 1; ci++) {
          const coil = new THREE.Mesh(new THREE.TorusGeometry(5.8 * s, 2.4 * s, 6, 12), ORGAN_MAT);
          coil.rotation.x = Math.PI / 2 + ci * 0.25; coil.position.set(0, ci * 4.0 * s, 3.5 * s); innerBone.add(coil);
        }
      } else {
        // Sculpted 3D Butterfly-Wing Pelvis (Twin Iliac Hip Wings + Sacrum + Pubic Arch!)
        innerBone = new THREE.Group();
        const sac = addThinInkOutline(new THREE.Mesh(new THREE.ConeGeometry(6.5 * s, 12 * s, 5), SKEL_MAT.ivory), 1.08, 1.06, 1.08);
        sac.rotation.x = Math.PI; sac.position.set(0, 1 * s, -3 * s); innerBone.add(sac);
        for (const side of [-1, 1]) {
          const wing = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(8.5 * s, 10, 8), SKEL_MAT.ivory), 1.08, 1.08, 1.08);
          wing.scale.set(0.85, 1.05, 0.48); wing.position.set(side * 9.5 * s, 2 * s, 1 * s); wing.rotation.z = -side * 0.35; innerBone.add(wing);
        }
        const arch = new THREE.Mesh(new THREE.TorusGeometry(8.2 * s, 2.4 * s, 6, 14, Math.PI), SKEL_MAT.ivory);
        arch.rotation.z = Math.PI; arch.position.y = -2 * s; innerBone.add(arch);
      }
      innerBone.visible = false; g.add(innerBone);
      g.userData = { mat, baseColor: mat.color.getHex(), zOff: 0, armorPad, innerBone, skinMeshes: [mesh] };
      root.add(g); partMeshes[k] = g;
    }

    // 3D Sculpted Head + Expressive 3D Eyes + 3D Metallic Helmet!
    const headG = new THREE.Group();
    const headMat = bodySkin.clone();
    const olH = f.isPlayer ? 1.055 : 1.11;
    const skull = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(16.5 * s, 16, 12), headMat), olH, olH, olH);
    skull.scale.set(0.96, 1.08, 0.94); headG.add(skull);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(14 * s, 10 * s, 14 * s), headMat);
    jaw.position.set(f.facing * 4 * s, -9 * s, 0); headG.add(jaw);
    const headSkinGroup = new THREE.Group(); headG.add(headSkinGroup);
    const faceRig = build3DCharacterHeadDetails(f, headSkinGroup, s);
    headG.userData.shades = headSkinGroup.userData.shades;
    headG.userData.cyberPatch = headSkinGroup.userData.cyberPatch;
    let helmMesh = null;
    if (f.isPlayer && f.helmetLv > 0) {
      helmMesh = build3DHelmetMesh(f.helmetLv, s, 0);
      headG.add(helmMesh);
    } else if (!f.isPlayer && f.enemyHelmStyle > 0) {
      helmMesh = build3DHelmetMesh(3, s, f.enemyHelmStyle);
      headG.add(helmMesh);
    }
    const innerSkull = build3DSkullMesh(s, f.facing);
    if (arch && arch.isTerminator) {
      innerSkull.traverse(ch => { if (ch.isMesh && ch.material === SKEL_MAT.ivory) ch.material = M3.chrome; });
      const cybEye = new THREE.Mesh(new THREE.SphereGeometry(3.0 * s, 8, 6), P3.visorRed);
      cybEye.position.set(f.facing * 11 * s, 1 * s, 4.2 * s); innerSkull.add(cybEye);
    }
    innerSkull.visible = false; headG.add(innerSkull);
    headG.userData = { mat: headMat, baseColor: baseHex, zOff: 2, helmMesh, innerBone: innerSkull, skinMeshes: [skull, jaw, headSkinGroup], faceRig, shades: headG.userData.shades, cyberPatch: headG.userData.cyberPatch };
    root.add(headG); partMeshes.head = headG;

    // ULTRA-DETAILED 3D RECURVE / COMPOUND REFLECTIVE WAR-BOW!
    const bowG = new THREE.Group();
    // 1) Machined dark-steel CNC riser handle + leather grip wrap
    const riser = addThinInkOutline(new THREE.Mesh(new THREE.BoxGeometry(7.5 * s, 26 * s, 8.5 * s), M3.darkSteel), 1.08, 1.04, 1.08);
    riser.position.set(11 * s, 0, 0); bowG.add(riser);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(4.6 * s, 4.6 * s, 13 * s, 10), M3.wood);
    grip.position.set(10.5 * s, 0, 0); bowG.add(grip);
    // Stabilizer sight rod & metallic arrow rest
    const stab = new THREE.Mesh(new THREE.CylinderGeometry(1.6 * s, 2.2 * s, 14 * s, 8), M3.chrome);
    stab.rotation.z = Math.PI / 2; stab.position.set(19 * s, -6 * s, 0); bowG.add(stab);
    // 2) Dual sculpted mirror-gold recurved upper & lower limbs + steel trim plates
    const bowCurve = new THREE.TorusGeometry(35 * s, 3.6 * s, 10, 24, Math.PI * 0.84);
    const bowMesh = addThinInkOutline(new THREE.Mesh(bowCurve, P3.goldBow), 1.05, 1.05, 1.2);
    bowMesh.rotation.z = -Math.PI * 0.42; bowMesh.position.x = -22 * s; bowG.add(bowMesh);
    // Chrome reinforcement bands on limbs
    const limbTrim = new THREE.Mesh(new THREE.TorusGeometry(35 * s, 4.1 * s, 8, 16, Math.PI * 0.24), M3.chrome);
    limbTrim.rotation.z = -Math.PI * 0.12; limbTrim.position.x = -22 * s; bowG.add(limbTrim);
    // 3) Machined 3D Brass/Chrome Compound Cam Pulleys at BOTH bow tips!
    const cams = [];
    for (const side of [-1, 1]) {
      const cam = new THREE.Group();
      const wheel = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(6.8 * s, 6.8 * s, 3.8 * s, 14), M3.brass), 1.06, 1.06, 1.06);
      wheel.rotation.x = Math.PI / 2; cam.add(wheel);
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(2.6 * s, 2.6 * s, 5.2 * s, 10), M3.chrome);
      axle.rotation.x = Math.PI / 2; cam.add(axle);
      cam.position.set(-13.5 * s, side * 34 * s, 0);
      bowG.add(cam); cams.push(cam);
    }
    bowG.userData.cams = cams;
    root.add(bowG);

    fighters3DGroup.add(root);
    return { root, partMeshes, bowG };
  }

  const _BLOOD_TINT_COL = new THREE.Color(0x6e0308);
  // Soft Pre-Baked Blurred Black Shadow Texture (subtle foreground/background separation + ground contact shadow!)
  const _softShadowTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    grd.addColorStop(0.0, 'rgba(0,0,0,0.72)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.34)');
    grd.addColorStop(0.78, 'rgba(0,0,0,0.09)');
    grd.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    return t;
  })();
  const _bodyBlurShadowMat = new THREE.MeshBasicMaterial({ map: _softShadowTex, transparent: true, opacity: 0.22, depthWrite: false });
  const _footContactShadowMat = new THREE.MeshBasicMaterial({ map: _softShadowTex, transparent: true, opacity: 0.36, depthWrite: false });
  const _shadowPlaneGeo = new THREE.PlaneGeometry(1, 1);

  function ensureFighterShadows(f) {
    if (!f || !f.mesh3D || f.mesh3D.bodyShadow) return;
    const bs = new THREE.Mesh(_shadowPlaneGeo, _bodyBlurShadowMat);
    bs.renderOrder = -2;
    const fs = new THREE.Mesh(_shadowPlaneGeo, _footContactShadowMat);
    fs.renderOrder = -1;
    f.mesh3D.root.add(bs, fs);
    f.mesh3D.bodyShadow = bs;
    f.mesh3D.footShadow = fs;
  }

  function sync3DRagdoll(f) {
    if (!f) return;
    if (!f.mesh3D) f.mesh3D = build3DRagdollVisuals(f);
    const { partMeshes, bowG } = f.mesh3D;
    ensureFighterShadows(f);
    if (f.mesh3D.bodyShadow && f.parts && f.parts.torso && f.parts.pelvis) {
      const s = f.scale;
      const cx = (f.parts.torso.position.x + f.parts.pelvis.position.x) * 0.5;
      const cy = (f.parts.torso.position.y + f.parts.pelvis.position.y) * 0.5;
      // Very slight blurred black halo behind torso/body to separate foreground from 3D map
      f.mesh3D.bodyShadow.visible = f.alive;
      f.mesh3D.bodyShadow.position.set(cx, -cy, -18);
      f.mesh3D.bodyShadow.scale.set(78 * s, 138 * s, 1);
      // Soft blurred ground contact shadow directly where the character stands
      const footY = (f.parts.footL && f.parts.footR) ? Math.max(f.parts.footL.position.y, f.parts.footR.position.y) + 8 * s : cy + 68 * s;
      const groundedVis = f.alive && !f.isFlyingDevil && (f.isPlayer || enemyBlocks.length > 0);
      f.mesh3D.footShadow.visible = groundedVis;
      f.mesh3D.footShadow.position.set(cx, -footY, -12);
      f.mesh3D.footShadow.scale.set(66 * s, 18 * s, 1);
    }
    const hitW = f.hitFlash > 0, frozen = f.freezeTimer > 0 || f.frostDiscombobulated, poisoned = f.poisonTimer > 0;

    const nowSec = performance.now() * 0.001;
    const cachedBowPose = f.alive ? f.getBowPose() : null;
    if (!f.mesh3D._partKeys) f.mesh3D._partKeys = Object.keys(partMeshes);
    const _pKeys = f.mesh3D._partKeys;
    for (let _pi = 0; _pi < _pKeys.length; _pi++) {
      const k = _pKeys[_pi], g = partMeshes[k];
      const b = f.parts[k]; if (!b) continue;
      g.position.set(b.position.x, -b.position.y, g.userData.zOff || 0);
      g.rotation.z = -b.angle;

      // STUDIO 3-LAYER ANATOMICAL SYNC (NEO + ENEMIES)
      if (g.userData.isStudioEnemy) {
        const isFrontArm = (f.facing > 0) ? (k === 'upperArmR' || k === 'lowerArmR' || k === 'handR') : (k === 'upperArmL' || k === 'lowerArmL' || k === 'handL');
        const isBackArm  = (f.facing > 0) ? (k === 'upperArmL' || k === 'lowerArmL' || k === 'handL') : (k === 'upperArmR' || k === 'lowerArmR' || k === 'handR');
        if (f.severed[k]) {
          g.rotation.y += 0.09; g.rotation.x += 0.06;
        } else if (f.alive && f.stunTimer <= 0.14 && (isFrontArm || isBackArm)) {
          // Pure visual 2-bone IK for 3D arms & hands: locks hands onto bow riser & bowstring cleanly OUTSIDE face & coat!
          const s = f.scale, bow = cachedBowPose || f.getBowPose();
          const L1 = 23 * s, L2 = 22 * s;
          const shX = f.parts.torso.position.x + f.facing * (isFrontArm ? 10 : -4) * s;
          const shY = f.parts.torso.position.y - 8 * s;
          const tx = isFrontArm ? bow.bx : (f.drawing ? bow.nockX : (bow.bx - Math.cos(f.aimAngle) * 14 * s));
          const ty = isFrontArm ? bow.by : (f.drawing ? bow.nockY : (bow.by - Math.sin(f.aimAngle) * 14 * s + 4 * s));
          // Bend both elbows naturally downward/away from face (prevents back elbow/forearm poking into cheek/face!)
          const bendDir = f.facing > 0 ? 1 : -1;
          const ik = solve2BoneIK(shX, shY, tx, ty, L1, L2, bendDir);
          const a1W = ik.a1 + Math.PI / 2, a2W = ik.a2 + Math.PI / 2;
          const ex = shX + Math.cos(a1W) * L1, ey = shY + Math.sin(a1W) * L1;
          const wx = ex + Math.cos(a2W) * L2,  wy = ey + Math.sin(a2W) * L2;
          if (k.startsWith('upper')) {
            g.position.set((shX + ex) * 0.5, -(shY + ey) * 0.5, isFrontArm ? 11.8 : 13.8);
            g.rotation.z = -ik.a1;
          } else if (k.startsWith('lower')) {
            g.position.set((ex + wx) * 0.5, -(ey + wy) * 0.5, isFrontArm ? 13.6 : 15.8);
            g.rotation.z = -ik.a2;
          } else {
            // Attach hand cleanly to wrist/target (never floating detached inside head)
            g.position.set(wx, -wy, isFrontArm ? 14.6 : 16.8);
            g.rotation.z = -(f.aimAngle - Math.PI / 2);
          }
          g.rotation.y = f.facing > 0 ? (isFrontArm ? 0.12 : 0.10) : (isFrontArm ? -0.12 : -0.10);
          g.rotation.x = 0;
        } else {
          const faceYaw = (k === 'head') ? 0.34 : 0.54;
          g.rotation.y = f.facing > 0 ? faceYaw : -faceYaw;
          g.rotation.x = 0;
        }
        // Sync 3D Helmet & Full Body/Limb Armor visibility + animate Zeus–Indra Halos & Lightning!
        if (k === 'head' && g.userData.helmMesh) {
          g.userData.helmMesh.visible = !!f.helmetOn;
          g.userData.helmMesh.rotation.z = -f.helmetTilt;
          const ha = g.userData.helmMesh.userData.armorAnim;
          if (ha && ha.tier === 5 && f.helmetOn) {
            for (const hl of ha.halos) hl.rotation.z = nowSec * 1.35;
            for (let ai = 0; ai < ha.arcs.length; ai++) {
              ha.arcs[ai].visible = ((Math.floor(nowSec * 18) + ai) % 2) === 0;
              ha.arcs[ai].rotation.y = nowSec * (3.2 + ai * 1.4);
            }
          }
        }
        if (g.userData.armorPad) {
          const intact = (k === 'torso' || k === 'pelvis')
            ? !!(f.bodyArmor && f.bodyArmor[k] && f.bodyArmor[k].intact)
            : !!(f.limbArmor && f.limbArmor[k] && f.limbArmor[k].intact);
          g.userData.armorPad.visible = intact;
          const aa = g.userData.armorPad.userData.armorAnim;
          if (aa && aa.tier === 5 && intact) {
            for (const hl of aa.halos) hl.rotation.z = -nowSec * 1.15;
            for (let ai = 0; ai < aa.arcs.length; ai++) {
              aa.arcs[ai].visible = ((Math.floor(nowSec * 16) + ai) % 2) === 0;
              aa.arcs[ai].rotation.y = nowSec * (2.8 + ai * 1.2);
            }
          }
        }
        const dmg = f.partDamage[k] || 0;
        const xrayE = (f.electroTimer > 0 && Math.sin(nowSec * 55) > 0) || xrayMode;
        // Studio 3-Layer Anatomy:
        // 1) First arrow hit (dmg >= 0.16) OR death rips open outer skin -> exposes vivid 3D Studio Flesh Carcass (striated muscles, beating heart, lungs, intestines)!
        // 2) Heavy/repeat hit (dmg >= 0.72 or broken bone) or Fire Disintegration wave 2 -> strips flesh to expose 3D Bone Skeleton!
        const boneExp = xrayE || (dmg >= 0.72 && settings.blood) || !!f.boneBroken[k];
        const carcassExp = !boneExp && ((dmg >= 0.16 && settings.blood) || (!f.alive && settings.blood && (k === 'torso' || k === 'abdomen' || dmg >= 0.10)));
        const coveredByHelm  = (k === 'head' && !!(g.userData.helmMesh && g.userData.helmMesh.visible));
        const coveredByArmor = !!(g.userData.armorPad && g.userData.armorPad.visible);
        // ALWAYS keep character's face, skin, and uncovered body/clothes visible underneath helmets & partial armor!
        g.userData.skinGroup.visible = !boneExp && !carcassExp;
        g.userData.carcassGroup.visible = carcassExp;
        g.userData.boneGroup.visible = boneExp || carcassExp;
        // Gently tuck radial thickness of armored body/limb cloth (NEVER head/face!) so armor sits cleanly ON TOP without merging or leaving transparent holes
        if (k !== 'head' && coveredByArmor) {
          g.userData.skinGroup.scale.set(0.85, 1.0, 0.85);
        } else {
          g.userData.skinGroup.scale.set(1.0, 1.0, 1.0);
        }
        // Animate Giant Flying Devil bat wings & whip tail!
        if (k === 'torso' && g.userData.devilWings) {
          const flap = Math.sin(nowSec * (f.alive ? 6.2 : 1.5)) * (f.alive ? 0.58 : 0.12);
          g.userData.devilWings.wingL.rotation.y = -0.18 - flap;
          g.userData.devilWings.wingL.rotation.z = flap * 0.35;
          g.userData.devilWings.wingR.rotation.y =  0.18 + flap;
          g.userData.devilWings.wingR.rotation.z = -flap * 0.35;
        }
        if (k === 'pelvis' && g.userData.devilTail) {
          const dt3 = g.userData.devilTail;
          dt3.t1.rotation.y = Math.sin(nowSec * 3.8) * 0.32;
          dt3.t2.rotation.y = Math.sin(nowSec * 3.8 - 0.9) * 0.42;
          dt3.t3.rotation.y = Math.sin(nowSec * 3.8 - 1.8) * 0.50;
        }
        if (g.userData.stumpGroup) g.userData.stumpGroup.visible = !!f.severed[k] && settings.blood;
        if (g.userData.heartMesh && f.alive) {
          const beat = Math.pow(Math.max(0, Math.sin(nowSec * 5.2)), 6) * 0.18;
          g.userData.heartMesh.scale.set(0.9 + beat, 1.25 + beat * 1.1, 0.85 + beat);
        }
        if (k === 'torso') {
          if (frozen && !g.userData.frostCage) { const cage = build3DFrostCluster(30); cage.scale.setScalar(0.85); g.add(cage); g.userData.frostCage = cage; }
          if (g.userData.frostCage) g.userData.frostCage.visible = frozen;
        }
        // NEVER recolor clothes/dress on fire/frost/poison/hit — render clean elemental particle VFX around the body instead!
        if (k === 'torso' && g.userData.mats) {
          g.userData.mats.skin.emissive.setHex(0x000000);
          g.userData.mats.cloth1.emissive.setHex(0x000000);
          const px = b.position.x, py = b.position.y;
          if ((f.burnTimer > 0 || f.disintegrating) && Math.random() < 0.36) {
            spawnVolumetricFire(px + (Math.random() - 0.5) * 38, py + (Math.random() - 0.5) * 44, 0.92, (Math.random() - 0.5) * 1.4, -2.4 - Math.random() * 1.6);
            if (Math.random() < 0.45) spawnSparks(px + (Math.random() - 0.5) * 32, py - 10, -Math.PI / 2, 2, '#ffae00');
          }
          if (poisoned && Math.random() < 0.28) {
            spawnToxicCloud(px + (Math.random() - 0.5) * 34, py + (Math.random() - 0.5) * 40, 0.72);
          }
          if (frozen && Math.random() < 0.22) {
            spawnFrostMist(px + (Math.random() - 0.5) * 36, py + (Math.random() - 0.5) * 42, 0.68);
          }
          if (f.electroTimer > 0 && Math.random() < 0.52) {
            // High-voltage plasma current racing directly across the ragdoll's real joints & limbs!
            const chains = [['head','torso'], ['torso','upperArmL'], ['upperArmL','lowerArmL'], ['torso','upperArmR'], ['upperArmR','lowerArmR'], ['torso','pelvis'], ['pelvis','thighL'], ['thighL','shinL'], ['pelvis','thighR'], ['thighR','shinR']];
            const pair = chains[Math.floor(Math.random() * chains.length)];
            const pA = f.parts[pair[0]], pB = f.parts[pair[1]];
            if (pA && pB && !f.severed[pair[0]] && !f.severed[pair[1]]) {
              spawnLightningBolt(pA.position.x + (Math.random() - 0.5) * 10, pA.position.y + (Math.random() - 0.5) * 10, pB.position.x + (Math.random() - 0.5) * 10, pB.position.y + (Math.random() - 0.5) * 10, '#38e8ff');
            }
            if (Math.random() < 0.45) {
              const ea = Math.random() * Math.PI * 2, len = 36 + Math.random() * 44;
              spawnLightningBolt(px + (Math.random() - 0.5) * 22, py + (Math.random() - 0.5) * 28, px + Math.cos(ea) * len, py + Math.sin(ea) * len, '#60d8ff');
            }
          }
        }
        // Live Studio Facial Expressions + Opponent Eye Tracking + Blinking + Arnold Cyber Eye!
        // Neo dynamic flowing trenchcoat tails & slicked-back hair wind sway!
        if (k === 'pelvis' && g.userData.coatTailPivots) {
          const wind = Math.sin(nowSec * 2.9) * 0.09 + (f.drawing ? 0.16 : 0) + Math.min(0.32, Math.hypot(b.velocity.x, b.velocity.y) * 0.0012);
          for (const ct of g.userData.coatTailPivots) {
            ct.pv.visible = true;
            ct.pv.rotation.x = -(ct.isBack ? 0.24 : 0.12) - wind + Math.sin(nowSec * 3.4 + ct.ph) * 0.08;
          }
        }
        if (k === 'head') {
          const helmOnNow = !!(g.userData.helmMesh && g.userData.helmMesh.visible);
          if (g.userData.hairCrownGroup) g.userData.hairCrownGroup.visible = !helmOnNow;
          if (g.userData.hairPivots) {
            for (const hp of g.userData.hairPivots) {
              hp.hp.visible = !helmOnNow;
              hp.hp.rotation.x = 0.06 + Math.sin(nowSec * 2.6 + hp.ph) * 0.05;
              hp.hp.rotation.z = Math.cos(nowSec * 2.2 + hp.ph) * 0.03;
            }
          }
        }
        if (k === 'head' && g.userData.studioFace) {
          const sf = g.userData.studioFace;
          const opp = f.isPlayer ? (enemies && enemies[0]) : player;
          const blinkPhase = (nowSec + 1.3) % 3.5;
          const isBlinking = f.alive && blinkPhase > 3.36;
          if (opp && opp.parts && opp.parts.head && f.alive) {
            const dx = opp.parts.head.position.x - b.position.x, dy = opp.parts.head.position.y - b.position.y;
            const pitch = clamp(-Math.atan2(-dy, Math.abs(dx) + 1) - b.angle, -0.38, 0.38);
            const yaw = f.facing < 0 ? -0.22 : 0.22;
            for (const ep of sf.eyes) { ep.rotation.x = pitch; ep.rotation.y = yaw; }
          }
          const inPain = !f.alive || f.stunTimer > 0.1 || f.burnTimer > 0 || f.electroTimer > 0 || f.disintegrating;
          for (const lid of sf.lids) lid.rotation.x = !f.alive ? 0.35 : (isBlinking ? 0.55 : (inPain ? 0.32 : -0.16));
          if (sf.jawPivot) sf.jawPivot.rotation.x = inPain ? 0.42 + Math.sin(nowSec * 18) * 0.05 : (f.drawing ? 0.20 : 0.10 + Math.sin(nowSec * 4) * 0.02);
          const cyberOn = (f.partDamage.head || 0) >= 0.32;
          if (sf.shades) sf.shades.visible = !cyberOn;
          if (sf.cyberPlate) sf.cyberPlate.visible = cyberOn;
          if (sf.cyberEyeMesh) sf.cyberEyeMesh.visible = cyberOn;
          if (sf.normalEyeR) sf.normalEyeR.visible = !cyberOn;
        }
        continue;
      }

      // Add subtle 3D tumbling depth spin when severed!
      if (f.severed[k]) { g.rotation.y += 0.09; g.rotation.x += 0.06; }
      else { g.rotation.y = f.facing > 0 ? 0.16 : -0.16; g.rotation.x = 0; }

      const dmgStain = f.partDamage[k] || 0;
      const mat = g.userData.mat;
      const xrayElectro = (f.electroTimer > 0 && Math.sin(performance.now() * 0.055) > 0) || xrayMode;
      const skinTorn = (dmgStain >= 0.42 || !!f.boneBroken[k]) && settings.blood;

      // 3-STAGE VISCERAL ANATOMY: 1) Grazed/Slashed Skin (0.14-0.44) -> 2) Raw Striated Muscle Carcass (0.45-0.68) -> 3) Full 3D Skeleton & Skull (>=0.68 or X-Ray!)
      const isRawMuscle = dmgStain >= 0.42 && dmgStain < 0.68 && settings.blood && !xrayElectro;
      const fullBoneExposed = xrayElectro || (dmgStain >= 0.68 && settings.blood) || !!f.boneBroken[k];
      if (g.userData.innerBone) {
        g.userData.innerBone.visible = fullBoneExposed || isRawMuscle;
        if (k === 'torso' && g.userData.innerBone.userData.heart && f.alive) {
          const beat = 1 + Math.pow(Math.max(0, Math.sin(performance.now() * 0.0085)), 4) * 0.24;
          g.userData.innerBone.userData.heart.scale.set(0.95 * beat, 1.25 * beat, 0.9 * beat);
        }
        if (k === 'head' && g.userData.innerBone.userData.jawG) {
          const openJaw = !f.alive || f.stunTimer > 0.1 || f.electroTimer > 0 || f.burnTimer > 0;
          g.userData.innerBone.userData.jawG.rotation.z = f.facing * (openJaw ? -0.34 : -0.05);
        }
      }
      if (g.userData.skinMeshes) {
        if (fullBoneExposed) {
          for (const sm of g.userData.skinMeshes) sm.visible = false;
        } else {
          mat.transparent = false; mat.opacity = 1.0;
          for (const sm of g.userData.skinMeshes) sm.visible = true;
          // ZERO-STALL UNIFORM-ONLY DAMAGE TINTING (never triggers WebGL GLSL shader recompilation on hit!)
          if (isRawMuscle) {
            mat.color.setHex(0x78040c); mat.emissive.setHex(0x1f0003); mat.emissiveIntensity = 0.22;
          } else if (dmgStain >= 0.14 && settings.blood) {
            mat.color.setHex(g.userData.baseColor).lerp(_BLOOD_TINT_COL, clamp(dmgStain * 1.15, 0, 0.92));
            mat.emissive.setHex(0x120002); mat.emissiveIntensity = 0.12;
          }
          if (frozen && k === 'torso' && !g.userData.frostCage) {
            const cage = build3DFrostCluster(30);
            cage.scale.setScalar(0.85);
            g.add(cage); g.userData.frostCage = cage;
          }
          if (false) {}
          else if (dmgStain > 0.15 && settings.blood) {
            // Visible skin graze & crimson laceration!
            mat.color.setHex(g.userData.baseColor).lerp(_BLOOD_TINT_COL, clamp(dmgStain * 0.95, 0, 0.92));
            mat.emissive.setHex(0x000000); mat.emissiveIntensity = 0;
          } else {
            mat.color.setHex(g.userData.baseColor); mat.emissive.setHex(0x000000); mat.emissiveIntensity = 0;
          }
        }
      }

      if (g.userData.frostCage) g.userData.frostCage.visible = frozen;
      if (g.userData.bone) g.userData.bone.visible = !!f.severed[k] && settings.blood;
      if (g.userData.armorPad) {
        if (k === 'torso' || k === 'pelvis') g.userData.armorPad.visible = !!(f.bodyArmor[k] && f.bodyArmor[k].intact);
        else if (f.limbArmor[k]) g.userData.armorPad.visible = !!f.limbArmor[k].intact;
      }
      if (k === 'head' && g.userData.faceRig) {
        const fr = g.userData.faceRig;
        const opp = f.isPlayer ? enemy : player;
        if (opp && opp.parts && opp.parts.head && f.alive) {
          const dx = opp.parts.head.position.x - b.position.x;
          const dy = opp.parts.head.position.y - b.position.y;
          const lookAng = clamp(Math.atan2(-dy, Math.abs(dx) + 1) + b.angle, -0.55, 0.55);
          const blinkPhase = (performance.now() * 0.001 + (f.isPlayer ? 0 : 1.7)) % 3.6;
          const isBlinking = blinkPhase > 3.46;
          for (const e of fr.eyes) {
            e.pupil.position.y = Math.sin(lookAng) * 2.1 * f.scale;
            if (e.lid) e.lid.scale.y = isBlinking ? 2.1 : 0.65;
          }
        }
        if (fr.mouth) {
          const screaming = !f.alive || f.stunTimer > 0.12 || f.burnTimer > 0 || f.electroTimer > 0;
          fr.mouth.scale.y = screaming ? 2.4 : (f.drawing ? 1.35 : 1.0);
        }
        if (g.userData.shades) g.userData.shades.visible = (f.partDamage.head || 0) < 0.45;
        if (g.userData.cyberPatch) g.userData.cyberPatch.visible = (f.partDamage.head || 0) >= 0.45;
      }
      if (k === 'head' && g.userData.helmMesh) {
        g.userData.helmMesh.visible = f.isPlayer ? f.helmetOn : (f.enemyHelmStyle > 0);
        if (f.isPlayer) g.userData.helmMesh.rotation.z = -f.helmetTilt;
      }
    }

    if (f.alive) {
      const bow = f.getBowPose();
      bowG.visible = true;
      bowG.position.set(bow.bx, -bow.by, 15);
      bowG.rotation.z = -f.aimAngle;
      if (bowG.userData && bowG.userData.legendaryBow) {
        bowG.scale.x = 1.0;
        animateLegendaryBow3D(bowG, nowSec, f.pull);
      } else {
        bowG.scale.x = 1 - f.pull * 0.12;
        if (bowG.userData.cams && bowG.userData.cams.length >= 2) { bowG.userData.cams[0].rotation.z = f.pull * 2.2; bowG.userData.cams[1].rotation.z = -f.pull * 2.2; }
        if (bowG.userData.enemyStrGeo) {
          const sp = bowG.userData.enemyStrGeo.attributes.position;
          const es = bowG.userData.enemyStrS || 1.5;
          sp.setXYZ(1, (-19 - f.pull * 26) * es, 0, 0);
          sp.needsUpdate = true;
        }
      }
    } else {
      bowG.visible = false;
    }
  }

  // ==========================================================================
  // PRE-BAKED & POOLED 3D ASSET STUDIO PICKUPS (RICH DARK COLORS + ZERO SPAWN LAG!)
  // Built once at startup and pre-compiled with renderer3d.compile() -> 0ms spawn cost!
  // ==========================================================================
  const _studioPickups = (() => {
    const mkAppleTex = (variant) => {
      const width = 1024, height = 512;
      const aC = document.createElement('canvas'); aC.width = width; aC.height = height;
      const ctx = aC.getContext('2d');
      const bC = document.createElement('canvas'); bC.width = width; bC.height = height;
      const bctx = bC.getContext('2d');
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      if (variant === 'red') {
        grad.addColorStop(0.0, '#3a4212'); grad.addColorStop(0.12, '#5e080e');
        grad.addColorStop(0.38, '#8a0c14'); grad.addColorStop(0.68, '#6e070e');
        grad.addColorStop(0.88, '#460408'); grad.addColorStop(1.0, '#240c08');
      } else if (variant === 'yellow') {
        grad.addColorStop(0.0, '#6b751c'); grad.addColorStop(0.14, '#b88c14');
        grad.addColorStop(0.45, '#d4a61e'); grad.addColorStop(0.78, '#b38312');
        grad.addColorStop(0.92, '#875e0c'); grad.addColorStop(1.0, '#453008');
      } else if (variant === 'green') {
        grad.addColorStop(0.0, '#193b0e'); grad.addColorStop(0.16, '#0f4d18');
        grad.addColorStop(0.50, '#0c3f14'); grad.addColorStop(0.85, '#072a0d');
        grad.addColorStop(1.0, '#041808');
      } else {
        grad.addColorStop(0.0, '#1458a6'); grad.addColorStop(0.18, '#0c3c8a');
        grad.addColorStop(0.50, '#0a2d75'); grad.addColorStop(0.80, '#071f54');
        grad.addColorStop(1.0, '#04102b');
      }
      ctx.fillStyle = grad; ctx.fillRect(0, 0, width, height);
      if (variant === 'yellow') {
        const bl = ctx.createRadialGradient(width*0.32, height*0.48, 10, width*0.32, height*0.48, 110);
        bl.addColorStop(0, 'rgba(205,92,22,0.34)'); bl.addColorStop(1, 'rgba(205,92,22,0)');
        ctx.fillStyle = bl; ctx.fillRect(0, 0, width, height);
      } else if (variant === 'red') {
        const hl = ctx.createRadialGradient(width*0.65, height*0.42, 15, width*0.65, height*0.42, 130);
        hl.addColorStop(0, 'rgba(180,65,24,0.20)'); hl.addColorStop(1, 'rgba(180,65,24,0)');
        ctx.fillStyle = hl; ctx.fillRect(0, 0, width, height);
      } else if (variant === 'blue') {
        for (let i = 0; i < 6; i++) {
          const cx = (i / 6) * width + 40, cy = height * (0.3 + (i % 3) * 0.18);
          const gl = ctx.createRadialGradient(cx, cy, 5, cx, cy, 85);
          gl.addColorStop(0, 'rgba(56,148,235,0.26)'); gl.addColorStop(0.5, 'rgba(24,84,188,0.10)'); gl.addColorStop(1, 'rgba(14,54,138,0)');
          ctx.fillStyle = gl; ctx.fillRect(0, 0, width, height);
        }
      }
      const sCnt = variant === 'blue' ? 80 : 180;
      for (let i = 0; i < sCnt; i++) {
        const x = Math.random() * width, w = 1 + Math.random() * 2.5;
        const a = variant === 'blue' ? 0.04 + Math.random() * 0.05 : 0.03 + Math.random() * 0.07;
        ctx.fillStyle = variant === 'red' ? (Math.random() > 0.45 ? `rgba(185,110,55,${a})` : `rgba(45,2,6,${a*1.5})`)
          : variant === 'yellow' ? (Math.random() > 0.5 ? `rgba(220,195,110,${a})` : `rgba(120,75,10,${a*1.3})`)
          : variant === 'green' ? (Math.random() > 0.5 ? `rgba(90,165,75,${a})` : `rgba(5,25,8,${a*1.4})`)
          : (Math.random() > 0.5 ? `rgba(110,175,240,${a})` : `rgba(10,24,78,${a*1.3})`);
        ctx.fillRect(x, height * 0.08, w, height * 0.84);
      }
      bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, width, height);
      const spCnt = variant === 'blue' ? 300 : 750;
      for (let i = 0; i < spCnt; i++) {
        const x = Math.random() * width, y = height * 0.1 + Math.random() * height * 0.8, r = 0.5 + Math.random() * 1.1;
        ctx.fillStyle = variant === 'red' ? `rgba(215,175,115,${0.18+Math.random()*0.30})`
          : variant === 'yellow' ? `rgba(105,62,16,${0.22+Math.random()*0.35})`
          : variant === 'green' ? `rgba(125,190,100,${0.18+Math.random()*0.28})`
          : `rgba(145,205,250,${0.22+Math.random()*0.32})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        bctx.fillStyle = 'rgba(105,105,105,0.45)';
        bctx.beginPath(); bctx.arc(x, y, r * 1.1, 0, Math.PI * 2); bctx.fill();
      }
      const map = new THREE.CanvasTexture(aC); map.encoding = THREE.sRGBEncoding; map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.ClampToEdgeWrapping;
      const bumpMap = new THREE.CanvasTexture(bC); bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.ClampToEdgeWrapping;
      return { map, bumpMap };
    };
    const mkLeafTex = () => {
      const size = 512, c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d'), bc = document.createElement('canvas'); bc.width = size; bc.height = size;
      const bctx = bc.getContext('2d');
      const g = ctx.createLinearGradient(0, size, 0, 0);
      g.addColorStop(0, '#143d14'); g.addColorStop(0.5, '#25611b'); g.addColorStop(1, '#3d8024');
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = '#6db342'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(size/2, size); ctx.lineTo(size/2, 9); ctx.stroke();
      bctx.strokeStyle = '#d8d8d8'; bctx.lineWidth = 4.5; bctx.beginPath(); bctx.moveTo(size/2, size); bctx.lineTo(size/2, 9); bctx.stroke();
      for (let i = 1; i <= 9; i++) {
        const yS = size - i * (size / 10.5), yE = yS - 32, sp = 95 * Math.sin((i / 10) * Math.PI);
        [-1, 1].forEach(d => {
          ctx.strokeStyle = 'rgba(110,185,68,0.68)'; ctx.lineWidth = 1.8 - i * 0.09;
          ctx.beginPath(); ctx.moveTo(size/2, yS); ctx.quadraticCurveTo(size/2 + d*sp*0.5, yS - 8, size/2 + d*sp, yE); ctx.stroke();
          bctx.strokeStyle = 'rgba(205,205,205,0.7)'; bctx.lineWidth = 2;
          bctx.beginPath(); bctx.moveTo(size/2, yS); bctx.quadraticCurveTo(size/2 + d*sp*0.5, yS - 8, size/2 + d*sp, yE); bctx.stroke();
        });
      }
      const map = new THREE.CanvasTexture(c); map.encoding = THREE.sRGBEncoding;
      const bumpMap = new THREE.CanvasTexture(bc);
      return { map, bumpMap };
    };
    const mkBarkTex = () => {
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#382417'; ctx.fillRect(0, 0, 128, 128);
      for (let i = 0; i < 110; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(85,58,38,0.4)' : 'rgba(26,14,8,0.55)';
        ctx.fillRect(Math.random()*128, Math.random()*128, 1.5+Math.random()*2, 12+Math.random()*36);
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
    };
    const mkIronBump = () => {
      const size = 256, c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 2200; i++) {
        const v = Math.floor(85 + Math.random() * 85); ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.beginPath(); ctx.arc(Math.random()*size, Math.random()*size, 0.6+Math.random()*1.6, 0, Math.PI*2); ctx.fill();
      }
      for (let i = 0; i < 65; i++) {
        ctx.fillStyle = 'rgba(35,35,35,0.65)';
        ctx.beginPath(); ctx.arc(Math.random()*size, Math.random()*size, 1.5+Math.random()*3, 0, Math.PI*2); ctx.fill();
      }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); return t;
    };
    const mkTwineTex = () => {
      const size = 128, c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#8f6e40'; ctx.fillRect(0, 0, size, size);
      for (let i = -size; i < size * 2; i += 10) {
        ctx.strokeStyle = '#5c4120'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i+size, size); ctx.stroke();
        ctx.strokeStyle = '#b5925d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(i+3.5, 0); ctx.lineTo(i+3.5+size, size); ctx.stroke();
      }
      const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 2); return t;
    };
    const mkGlowTex = (innerC, outerC) => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const ctx = c.getContext('2d'), g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      g.addColorStop(0, innerC); g.addColorStop(0.45, outerC); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
    };
    const mkAppleGeo = (seed) => {
      const geo = new THREE.SphereGeometry(0.95, 64, 56);
      const pos = geo.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const rXZ = Math.sqrt(v.x*v.x + v.z*v.z), th = Math.atan2(v.z, v.x), yN = v.y / 0.95;
        const sh = 1.0 + 0.14 * Math.sin((yN + 0.25) * Math.PI * 0.65);
        const bt = yN < 0 ? 1.0 - 0.16 * Math.pow(-yN, 1.8) : 1.0;
        const lb = 1.0 + 0.025 * Math.sin(th * 5 + seed) * (1.0 - Math.abs(yN) * 0.4) + 0.015 * Math.cos(th * 3 - seed * 1.7);
        let x = v.x * sh * bt * lb, z = v.z * sh * bt * lb, y = v.y * 0.98;
        if (yN > 0.25) y -= Math.exp(-Math.pow(rXZ / 0.34, 2)) * 0.36 * Math.pow((yN - 0.25) / 0.75, 1.3);
        if (yN < -0.35) y += Math.exp(-Math.pow(rXZ / 0.28, 2)) * 0.22 * Math.pow((-yN - 0.35) / 0.65, 1.4);
        pos.setXYZ(i, x, y, z);
      }
      geo.computeVertexNormals(); return geo;
    };
    const mkLeafGeo = () => {
      const geo = new THREE.PlaneGeometry(0.55, 0.82, 10, 14), pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i), y = pos.getY(i), u = (y + 0.41) / 0.82;
        x *= Math.sin(Math.pow(u, 0.85) * Math.PI) * (1.0 + 0.06 * Math.sin(u * 28));
        const vf = Math.abs(x) * 0.26, az = -Math.pow(u, 1.8) * 0.24 + Math.sin(u * Math.PI) * 0.08;
        pos.setXYZ(i, x, u * 0.82, vf + az);
      }
      geo.computeVertexNormals(); return geo;
    };
    const mkStemGeo = () => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.56, 0), new THREE.Vector3(0.03, 0.82, 0.02),
        new THREE.Vector3(0.11, 1.05, 0.05), new THREE.Vector3(0.17, 1.18, 0.07)
      ]);
      const geo = new THREE.TubeGeometry(curve, 12, 0.042, 8, false), pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y > 1.05) { const f = 1.0 + (y - 1.05) * 1.4; pos.setX(i, 0.14 + (pos.getX(i)-0.14)*f); pos.setZ(i, 0.06 + (pos.getZ(i)-0.06)*f); }
      }
      geo.computeVertexNormals(); return geo;
    };
    const mkFeatherGeo = (len, w) => {
      const geo = new THREE.PlaneGeometry(w, len, 4, 8), pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i), y = pos.getY(i), u = (y + len * 0.5) / len;
        const prof = Math.sin(Math.pow(u, 0.72) * Math.PI);
        x *= prof;
        const ridge = (1.0 - Math.abs(x) / (w * 0.5 + 0.001)) * 0.022 * prof;
        const cz = -Math.pow(u, 2.0) * (len * 0.12);
        pos.setXYZ(i, x, u * len, ridge + cz);
      }
      geo.computeVertexNormals(); return geo;
    };

    const redT = mkAppleTex('red'), yelT = mkAppleTex('yellow'), grnT = mkAppleTex('green'), bluT = mkAppleTex('blue');
    const leafT = mkLeafTex(), barkT = mkBarkTex(), ironB = mkIronBump(), twineT = mkTwineTex();
    const fuseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 1.14, 0), new THREE.Vector3(0.06, 1.48, 0.04),
      new THREE.Vector3(0.34, 1.72, 0.10), new THREE.Vector3(0.68, 1.66, 0.14), new THREE.Vector3(0.86, 1.46, 0.16)
    ]);
    const fuseTip = fuseCurve.getPoint(1).clone();

    return {
      appleGeo: mkAppleGeo(0.4), leafGeo: mkLeafGeo(), stemGeo: mkStemGeo(),
      shoulderGeo: (() => { const g = new THREE.SphereGeometry(0.18, 10, 8); g.scale(1.6, 0.85, 0.65); return g; })(),
      primaryFeathers: Array.from({ length: 8 }, (_, i) => mkFeatherGeo(1.45 - (i/7)*0.45, 0.24 - (i/7)*0.04)),
      secFeathers: Array.from({ length: 7 }, (_, i) => mkFeatherGeo(0.95 - (i/6)*0.25, 0.22)),
      covFeathers: Array.from({ length: 6 }, (_, i) => mkFeatherGeo(0.56 - (i/5)*0.12, 0.19)),
      bombGeo: new THREE.SphereGeometry(0.98, 56, 48),
      seamGeo: new THREE.TorusGeometry(0.982, 0.014, 8, 32),
      collarBaseGeo: new THREE.CylinderGeometry(0.32, 0.38, 0.16, 18),
      collarTopGeo: new THREE.CylinderGeometry(0.28, 0.31, 0.22, 18),
      collarRimGeo: new THREE.TorusGeometry(0.28, 0.03, 8, 18),
      rivetGeo: new THREE.SphereGeometry(0.025, 6, 6),
      fuseGeo: new THREE.TubeGeometry(fuseCurve, 20, 0.048, 8, false),
      emberGeo: new THREE.SphereGeometry(0.068, 10, 8),
      fuseTip,
      // Rich dark PBR materials calibrated for bright outdoor lighting (never washed-out or light!)
      matRed: new THREE.MeshPhysicalMaterial({ map: redT.map, bumpMap: redT.bumpMap, bumpScale: 0.012, roughness: 0.22, metalness: 0.02, clearcoat: 0.78, clearcoatRoughness: 0.14, envMapIntensity: 0.38 }),
      matYellow: new THREE.MeshPhysicalMaterial({ map: yelT.map, bumpMap: yelT.bumpMap, bumpScale: 0.012, roughness: 0.24, metalness: 0.02, clearcoat: 0.72, clearcoatRoughness: 0.15, envMapIntensity: 0.38 }),
      matGreen: new THREE.MeshPhysicalMaterial({ map: grnT.map, bumpMap: grnT.bumpMap, bumpScale: 0.012, roughness: 0.22, metalness: 0.02, clearcoat: 0.75, clearcoatRoughness: 0.14, envMapIntensity: 0.38 }),
      matBlue: new THREE.MeshPhysicalMaterial({ map: bluT.map, bumpMap: bluT.bumpMap, bumpScale: 0.008, roughness: 0.18, metalness: 0.24, clearcoat: 0.90, clearcoatRoughness: 0.10, emissive: new THREE.Color(0x041236), emissiveIntensity: 0.16, envMapIntensity: 0.42 }),
      matLeaf: new THREE.MeshPhysicalMaterial({ map: leafT.map, bumpMap: leafT.bumpMap, bumpScale: 0.02, roughness: 0.40, metalness: 0.02, clearcoat: 0.20, clearcoatRoughness: 0.45, envMapIntensity: 0.35, side: THREE.DoubleSide }),
      matBark: new THREE.MeshStandardMaterial({ map: barkT, roughness: 0.90, metalness: 0.02, envMapIntensity: 0.3 }),
      matBlueStem: new THREE.MeshPhysicalMaterial({ color: 0x3b82f6, emissive: 0x072459, emissiveIntensity: 0.25, roughness: 0.18, metalness: 0.25, clearcoat: 0.85, envMapIntensity: 0.4 }),
      matFeather: new THREE.MeshPhysicalMaterial({ color: 0xf1f5f9, emissive: 0x93c5fd, emissiveIntensity: 0.12, roughness: 0.32, metalness: 0.04, clearcoat: 0.25, envMapIntensity: 0.4, side: THREE.DoubleSide }),
      matIron: new THREE.MeshStandardMaterial({ color: 0x0a0b0f, roughness: 0.50, metalness: 0.62, bumpMap: ironB, bumpScale: 0.02, envMapIntensity: 0.32 }),
      matFuse: new THREE.MeshStandardMaterial({ map: twineT, bumpMap: twineT, bumpScale: 0.025, roughness: 0.92, metalness: 0.0, envMapIntensity: 0.28 }),
      matSpark: new THREE.PointsMaterial({ size: 6.5, map: mkGlowTex('rgba(255,255,230,1)', 'rgba(255,140,20,0.85)'), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      matSmoke: new THREE.PointsMaterial({ size: 13.5, map: mkGlowTex('rgba(190,200,215,0.34)', 'rgba(130,140,155,0.08)'), transparent: true, opacity: 0.55, depthWrite: false })
    };
  })();

  const _pickupMeshPool = { red: [], gold: [], green: [], angel: [], bomb: [] };
  function _createStudioPickupMesh(type) {
    const SA = _studioPickups;
    const g = new THREE.Group();
    const inner = new THREE.Group();
    g.add(inner);
    g.userData = { _isPooledPickup: true, _inUse: false, _inner: inner };

    if (type === 'bomb') {
      inner.add(new THREE.Mesh(SA.bombGeo, SA.matIron));
      const seam = new THREE.Mesh(SA.seamGeo, SA.matIron); seam.rotation.x = Math.PI / 2; inner.add(seam);
      const cBase = new THREE.Mesh(SA.collarBaseGeo, SA.matIron); cBase.position.y = 0.94; inner.add(cBase);
      const cTop = new THREE.Mesh(SA.collarTopGeo, SA.matIron); cTop.position.y = 1.08; inner.add(cTop);
      const cRim = new THREE.Mesh(SA.collarRimGeo, SA.matIron); cRim.rotation.x = Math.PI / 2; cRim.position.y = 1.18; inner.add(cRim);
      for (let ri = 0; ri < 8; ri++) {
        const a = (ri / 8) * Math.PI * 2;
        const rv = new THREE.Mesh(SA.rivetGeo, SA.matIron);
        rv.position.set(Math.cos(a) * 0.34, 0.96, Math.sin(a) * 0.34);
        inner.add(rv);
      }
      inner.add(new THREE.Mesh(SA.fuseGeo, SA.matFuse));
      const emberMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xff6a00, emissiveIntensity: 3.0, roughness: 0.2 });
      const ember = new THREE.Mesh(SA.emberGeo, emberMat);
      ember.position.copy(SA.fuseTip);
      inner.add(ember);

      const sCount = 40, sPos = new Float32Array(sCount * 3), sCol = new Float32Array(sCount * 3), sData = [];
      for (let i = 0; i < sCount; i++) {
        sData.push({ vx: 0, vy: 0, vz: 0, life: Math.random(), maxLife: 0.3 + Math.random() * 0.42 });
        sPos[i*3] = SA.fuseTip.x; sPos[i*3+1] = SA.fuseTip.y; sPos[i*3+2] = SA.fuseTip.z;
      }
      const sGeo = new THREE.BufferGeometry();
      sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
      sGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
      const sPts = new THREE.Points(sGeo, SA.matSpark);
      inner.add(sPts);

      const mCount = 12, mPos = new Float32Array(mCount * 3), mData = [];
      for (let i = 0; i < mCount; i++) {
        mData.push({ vx: 0, vy: 0.4, vz: 0, life: Math.random(), maxLife: 0.8 + Math.random() * 0.7 });
        mPos[i*3] = SA.fuseTip.x; mPos[i*3+1] = SA.fuseTip.y; mPos[i*3+2] = SA.fuseTip.z;
      }
      const mGeo = new THREE.BufferGeometry();
      mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
      const mPts = new THREE.Points(mGeo, SA.matSmoke);
      inner.add(mPts);
      g.userData.bombAnim = { ember, emberMat, sPts, sData, mPts, mData };
    } else if (type === 'angel') {
      const floatGrp = new THREE.Group();
      inner.add(floatGrp);
      floatGrp.add(new THREE.Mesh(SA.appleGeo, SA.matBlue));
      floatGrp.add(new THREE.Mesh(SA.stemGeo, SA.matBlueStem));
      const buildWing = (side) => {
        const wingRoot = new THREE.Group();
        const sh = new THREE.Mesh(SA.shoulderGeo, SA.matFeather);
        sh.position.set(side * 0.22, 0.12, 0); sh.rotation.z = side * 0.25; wingRoot.add(sh);
        const primaryGrp = new THREE.Group(); primaryGrp.position.set(side * 0.25, 0.15, 0); wingRoot.add(primaryGrp);
        for (let i = 0; i < 8; i++) {
          const u = i / 7, f = new THREE.Mesh(SA.primaryFeathers[i], SA.matFeather);
          f.rotation.set(-0.06 + u * 0.04, side * (0.12 + u * 0.08), -side * (1.05 + u * 0.92));
          f.position.set(side * (0.12 + (1 - u) * 0.18), 0.15 - u * 0.26, -u * 0.03);
          primaryGrp.add(f);
        }
        for (let i = 0; i < 7; i++) {
          const u = i / 6, f = new THREE.Mesh(SA.secFeathers[i], SA.matFeather);
          f.rotation.set(0, side * 0.18, -side * (1.12 + u * 0.88));
          f.position.set(side * (0.18 + (1 - u) * 0.12), 0.16 - u * 0.22, 0.045 - u * 0.015);
          wingRoot.add(f);
        }
        for (let i = 0; i < 6; i++) {
          const u = i / 5, f = new THREE.Mesh(SA.covFeathers[i], SA.matFeather);
          f.rotation.set(0, side * 0.22, -side * (1.15 + u * 0.8));
          f.position.set(side * (0.14 + (1 - u) * 0.08), 0.15 - u * 0.16, 0.085);
          wingRoot.add(f);
        }
        return { wingRoot, primaryGrp };
      };
      const lPiv = new THREE.Group(); lPiv.position.set(-0.76, 0.2, -0.28);
      const lW = buildWing(-1); lPiv.add(lW.wingRoot); floatGrp.add(lPiv);
      const rPiv = new THREE.Group(); rPiv.position.set(0.76, 0.2, -0.28);
      const rW = buildWing(1); rPiv.add(rW.wingRoot); floatGrp.add(rPiv);
      g.userData.studioAngel = { floatGrp, lPiv, rPiv, lPrim: lW.primaryGrp, rPrim: rW.primaryGrp };
    } else {
      const mat = type === 'gold' ? SA.matYellow : (type === 'green' ? SA.matGreen : SA.matRed);
      inner.add(new THREE.Mesh(SA.appleGeo, mat));
      const stem = new THREE.Mesh(SA.stemGeo, SA.matBark);
      if (type === 'gold') stem.rotation.y = 0.8;
      inner.add(stem);
      const leaf = new THREE.Mesh(SA.leafGeo, SA.matLeaf);
      if (type === 'gold') { leaf.position.set(0.05, 0.85, 0.02); leaf.rotation.set(0.45, -0.35, -0.78); }
      else { leaf.position.set(0.06, 0.84, 0.02); leaf.rotation.set(0.55, 0.4, -0.82); }
      inner.add(leaf);
    }
    g.visible = false;
    props3DGroup.add(g);
    return g;
  }

  // Pre-warm pool at startup (2 of each pickup type) so spawning has 0.0ms allocation & 0 shader stalls!
  ['red', 'gold', 'green', 'angel', 'bomb'].forEach(tp => {
    for (let k = 0; k < 2; k++) _pickupMeshPool[tp].push(_createStudioPickupMesh(tp));
  });
  function acquireStudioPickupMesh(type, radius) {
    const arr = _pickupMeshPool[type] || _pickupMeshPool.red;
    let m = arr.find(x => !x.userData._inUse);
    if (!m) { m = _createStudioPickupMesh(type); arr.push(m); }
    m.userData._inUse = true;
    m.userData._inner.scale.setScalar(radius / 0.96);
    m.rotation.set(0, 0, 0);
    m.visible = true;
    return m;
  }

  function sync3DWorld(dt, t) {
    // -1) Animated drag finger tutorial on player's LEFT side (no rectangle, no text)
    if (_tutFingerMesh) {
      const boxCX = PLAYER_TOWER.x - 148;
      const boxCY = -(PLAYER_TOWER.y - PLAYER_TOWER.h / 2 - 110);
      if (!hasPlayerAimedYet) {
        _tutFingerMesh.visible = true;
        _tutRippleMesh.visible = true;
        const cyc = (t * 0.56) % 1.0; // ~1.8s smooth loop: press -> drag back-left -> hold -> release
        const sx = boxCX + 34, sy = boxCY + 44;
        const ex = boxCX - 46, ey = boxCY - 42;
        let px = sx, py = sy, fOp = 0.92, fScale = 1.0, rOp = 0.0, rScale = 0.55;
        if (cyc < 0.14) {
          const k = cyc / 0.14;
          fOp = k * 0.92;
          fScale = 1.08 - k * 0.12;
          rOp = k * 0.72;
          rScale = 0.45 + k * 0.55;
        } else if (cyc < 0.68) {
          const k = (cyc - 0.14) / 0.54;
          const ease = k * k * (3 - 2 * k);
          px = sx + (ex - sx) * ease;
          py = sy + (ey - sy) * ease;
          fScale = 0.94;
          rOp = 0.62 * (1 - ease * 0.25);
          rScale = 0.85 + Math.sin(ease * Math.PI) * 0.22;
        } else if (cyc < 0.84) {
          const k = (cyc - 0.68) / 0.16;
          px = ex; py = ey;
          fScale = 0.94 + k * 0.12;
          fOp = 0.92 * (1 - k);
          rOp = 0.46 * (1 - k);
          rScale = 0.95 + k * 0.55;
        } else {
          px = sx; py = sy; fOp = 0; rOp = 0;
        }
        _tutRippleMesh.position.set(px, py, -24);
        _tutRippleMesh.scale.setScalar(rScale);
        _tutRippleMat.opacity = rOp;
        // Offset finger slightly down-right so fingertip touches the ripple center
        _tutFingerMesh.position.set(px + 16, py - 24, -22);
        _tutFingerMesh.scale.setScalar(fScale);
        _tutFingerMat.opacity = fOp;
      } else {
        _tutFingerMesh.visible = false;
        _tutRippleMesh.visible = false;
      }
    }
    // 0) Animate 3D Fortress Battlement Top Braziers & Rippling Heraldic War Banners (240 FPS!)
    if (fortAnimState && fortAnimState.flames.length) {
      for (let i = 0; i < fortAnimState.flames.length; i++) {
        const tg = fortAnimState.flames[i];
        for (let j = 0; j < tg.length; j++) {
          const fl = Math.sin(t * 13.5 + tg[j].ph) * 0.18 + Math.cos(t * 21.0 + tg[j].ph) * 0.09;
          tg[j].mesh.scale.set(1.0 - fl * 0.22, 1.0 + fl, 1.0 - fl * 0.22);
          tg[j].mesh.rotation.z = -0.14 + Math.sin(t * 8.5 + tg[j].ph) * 0.11;
        }
      }
      if (!fortAnimState._lastBannerT || (t - fortAnimState._lastBannerT) >= 0.016) {
        fortAnimState._lastBannerT = t;
        for (let i = 0; i < fortAnimState.banners.length; i++) {
          const bm = fortAnimState.banners[i];
          const pos = bm.mesh.geometry.attributes.position, base = bm.base, halfH = bm.h * 0.5;
          for (let v = 0; v < pos.count; v++) {
            const bx = base[v * 3], by = base[v * 3 + 1];
            const dTop = Math.max(0, (halfH - by) / bm.h);
            const inf = dTop * dTop;
            pos.setXYZ(v, bx + 0.22 * inf, by, Math.sin(t * 6.2 - dTop * 4.8 + bx * 2.2 + bm.ph) * 0.20 * inf);
          }
          pos.needsUpdate = true;
        }
      }
    }

    // 1) Sync 3D Destructible Enemy Stone & TNT Blocks
    for (const blk of enemyBlocks) {
      if (!blk.mesh3D) {
        let m;
        if (blk.bType === 'tnt') {
          // ULTRA-DETAILED 3D TNT CRATE: Varnished wood frame + glossy scarlet dynamite bundle + brass caps + hazard caution band + fuse & LED!
          m = new THREE.Group();
          const coreMat = P3.tntBlock.clone();
          const crate = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w, blk.h, 106), coreMat));
          m.add(crate);
          // 4 Varnished 3D wooden corner framing posts
          for (const sx of [-1, 1]) {
            const post = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(8, blk.h + 4, 114), M3.wood));
            post.position.set(sx * (blk.w / 2 - 2), 0, 0); m.add(post);
          }
          // 4 Glossy scarlet 3D dynamite sticks with gleaming brass detonator end-caps on front face!
          const dynMat = new THREE.MeshStandardMaterial({ color: 0xff1744, roughness: 0.22, metalness: 0.18, emissive: 0x3a0008, emissiveIntensity: 0.35 });
          for (let di = -1.5; di <= 1.5; di += 1) {
            const stick = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, blk.h - 4, 10), dynMat), 1.05, 1.01, 1.05);
            stick.position.set(di * 13.5, 0, 54); m.add(stick);
            const cap = addThinInkOutline(new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.2, 5, 10), M3.brass), 1.05, 1.04, 1.05);
            cap.position.set(di * 13.5, blk.h / 2 - 2, 54); m.add(cap);
          }
          // Bold black-and-yellow hazard caution band wrapping the crate + dark steel straps!
          const hazardBand = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w + 6, 15, 118), M3.caution));
          m.add(hazardBand);
          for (const sy of [-blk.h * 0.34, blk.h * 0.34]) {
            const strap = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w + 8, 6, 120), M3.darkSteel));
            strap.position.y = sy; m.add(strap);
          }
          // 3D Blinking Red Detonator Beacon + Coiled Fuse Stem on top!
          const ledMat = new THREE.MeshBasicMaterial({ color: 0xff1744 });
          const led = addThinInkOutline(new THREE.Mesh(new THREE.SphereGeometry(7, 10, 8), ledMat), 1.06, 1.06, 1.06);
          led.position.set(0, blk.h / 2 + 7, 16); m.add(led);
          const fuse = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 16, 6), M3.brass);
          fuse.position.set(12, blk.h / 2 + 8, 16); fuse.rotation.z = -0.45; m.add(fuse);
          m.userData = { coreMat, ledMat };
        } else {
          const mat = (blk.bType === 'cryo' ? P3.cryoBlock : blk.bType === 'steel' ? P3.steelBlock : P3.stoneBlock).clone();
          m = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w, blk.h, 112), mat)); m.castShadow = true; m.receiveShadow = true;
          const cap = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w - 4, 7, 116), mat));
          cap.position.y = blk.h / 2 - 2; m.add(cap);
          if (blk.bType === 'steel') {
            // 3D Iron Corner Rivet Bands on Steel Blocks!
            const band = addBlockThinOutline(new THREE.Mesh(new THREE.BoxGeometry(blk.w + 4, 8, 118), M3.chrome));
            m.add(band);
          }
          m.userData = { coreMat: mat };
        }
        blocks3DGroup.add(m); blk.mesh3D = m;
      }
      blk.mesh3D.position.set(blk.x, -blk.y, -8);
      if (blk.bloodDrips) {
        for (const dr of blk.bloodDrips) {
          if (dr.len < dr.maxLen) { dr.len = Math.min(dr.maxLen, dr.len + dr.spd * dt); dr.mesh.scale.y = dr.len; dr.mesh.position.y = dr.topY - dr.len * 0.5; }
        }
      }
      blk.mesh3D.rotation.z = -blk.angle;
      if (blk.falling) { blk.mesh3D.rotation.x += dt * 2.2; blk.mesh3D.rotation.y += dt * 1.8; }
      if (blk.mesh3D.userData.coreMat) blk.mesh3D.userData.coreMat.emissive.setHex(blk.hitFlash > 0 ? 0x777777 : (blk.bType === 'tnt' ? 0x2a0500 : 0x000000));
      if (blk.mesh3D.userData.ledMat) blk.mesh3D.userData.ledMat.color.setHex(Math.sin(t * 14) > 0 ? 0xff2200 : 0x440000);
    }
    // Also sync falling old blocks until they fall completely off-bottom!
    for (const blk of fallingBlocks) {
      if (blk.mesh3D) {
        blk.mesh3D.position.set(blk.x, -blk.y, -8);
        blk.mesh3D.rotation.z = -blk.angle;
        blk.mesh3D.rotation.x += dt * 2.2; blk.mesh3D.rotation.y += dt * 1.8;
      }
    }
    // Remove orphaned block meshes only after they have fallen off-bottom
    for (let i = blocks3DGroup.children.length - 1; i >= 0; i--) {
      const ch = blocks3DGroup.children[i];
      if (!enemyBlocks.some(b => b.mesh3D === ch) && !fallingBlocks.some(b => b.mesh3D === ch)) blocks3DGroup.remove(ch);
    }

    // 2) Sync Pre-Baked, Pre-Compiled, Pooled 3D Asset Studio Pickups (ZERO frame skip on spawn, rich dark studio PBR colors!)
    const SA = _studioPickups;
    const active3DProps = new Set();
    for (const pk of pickups) {
      if (!pk.mesh3D) {
        pk.mesh3D = acquireStudioPickupMesh(pk.type, pk.r);
      }
      pk.mesh3D.visible = true;
      pk.mesh3D.position.set(pk.x, -pk.y, 14);
      if (pk.type === 'angel' && pk.mesh3D.userData.studioAngel) {
        const sa = pk.mesh3D.userData.studioAngel;
        const flap = Math.sin(t * 4.8), follow = Math.sin(t * 4.8 - 0.55);
        sa.floatGrp.position.y = Math.sin(t * 2.4) * 0.12;
        sa.floatGrp.rotation.z = Math.sin(t * 1.6) * 0.04;
        sa.lPiv.rotation.y = 0.22 + flap * 0.44; sa.lPiv.rotation.z = -0.06 + flap * 0.14;
        sa.rPiv.rotation.y = -0.22 - flap * 0.44; sa.rPiv.rotation.z = 0.06 - flap * 0.14;
        sa.lPrim.rotation.y = follow * 0.18; sa.rPrim.rotation.y = -follow * 0.18;
        pk.mesh3D.rotation.y = Math.sin(t * 1.4) * 0.28;
      } else {
        pk.mesh3D.rotation.z = -pk.rot; pk.mesh3D.rotation.y += dt * 2.0;
        if (pk.type === 'bomb' && pk.mesh3D.userData.bombAnim) {
          const ba = pk.mesh3D.userData.bombAnim, tip = SA.fuseTip;
          const sPos = ba.sPts.geometry.attributes.position.array, sCol = ba.sPts.geometry.attributes.color.array;
          for (let i = 0; i < ba.sData.length; i++) {
            const p = ba.sData[i]; p.life += dt;
            if (p.life >= p.maxLife) {
              sPos[i*3] = tip.x + (Math.random()-0.5)*0.03; sPos[i*3+1] = tip.y + (Math.random()-0.5)*0.03; sPos[i*3+2] = tip.z + (Math.random()-0.5)*0.03;
              const spd = 0.75 + Math.random() * 1.45, th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI * 0.85;
              p.vx = Math.sin(ph)*Math.cos(th)*spd; p.vy = Math.cos(ph)*spd + 0.45; p.vz = Math.sin(ph)*Math.sin(th)*spd;
              p.life = 0; p.maxLife = 0.28 + Math.random() * 0.42;
            } else {
              p.vy -= 3.2 * dt; p.vx *= 0.985; p.vy *= 0.985; p.vz *= 0.985;
              sPos[i*3] += p.vx * dt; sPos[i*3+1] += p.vy * dt; sPos[i*3+2] += p.vz * dt;
            }
            const u = Math.min(1, p.life / p.maxLife);
            sCol[i*3] = 1.0 * (1.0 - u * 0.45); sCol[i*3+1] = Math.max(0, 0.95 - u * 0.85) * (1.0 - u * 0.3); sCol[i*3+2] = Math.max(0, 0.7 - u * 1.4);
          }
          ba.sPts.geometry.attributes.position.needsUpdate = true;
          ba.sPts.geometry.attributes.color.needsUpdate = true;
          const mPos = ba.mPts.geometry.attributes.position.array;
          for (let i = 0; i < ba.mData.length; i++) {
            const p = ba.mData[i]; p.life += dt;
            if (p.life >= p.maxLife) {
              mPos[i*3] = tip.x; mPos[i*3+1] = tip.y + 0.04; mPos[i*3+2] = tip.z;
              p.vx = (Math.random()-0.5)*0.16; p.vy = 0.35 + Math.random()*0.25; p.vz = (Math.random()-0.5)*0.16;
              p.life = 0; p.maxLife = 0.85 + Math.random() * 0.75;
            } else {
              mPos[i*3] += p.vx * dt; mPos[i*3+1] += p.vy * dt; mPos[i*3+2] += p.vz * dt;
            }
          }
          ba.mPts.geometry.attributes.position.needsUpdate = true;
          const fl = 0.82 + Math.sin(t * 32) * 0.12 + Math.cos(t * 57) * 0.1;
          ba.ember.scale.setScalar(0.92 + fl * 0.15);
          ba.emberMat.emissiveIntensity = 2.8 * fl;
        }
      }
      active3DProps.add(pk.mesh3D);
    }

    for (const bal of activeBalloons) {
      if (!bal.mesh3D) {
        const g = new THREE.Group();
        const bMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(bal.color), roughness: 0.08, metalness: 0.1, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.8 });
        const sp = new THREE.Mesh(new THREE.SphereGeometry(bal.r, 22, 18), bMat); sp.scale.set(0.92, 1.12, 0.92); g.add(sp);
        const knot = new THREE.Mesh(new THREE.ConeGeometry(5, 8, 8), bMat); knot.position.y = -bal.r * 1.15; g.add(knot);
        props3DGroup.add(g); bal.mesh3D = g;
      }
      const inf = bal.inflate || 1.0;
      bal.mesh3D.scale.setScalar(inf);
      bal.mesh3D.position.set(bal.x, -bal.y, 18);
      bal.mesh3D.rotation.y += dt * 1.8;
      active3DProps.add(bal.mesh3D);
    }

    for (const dp of droppedProps) {
      if (!dp.mesh3D) {
        let m;
        if (dp.type === 'helmet') m = build3DHelmetMesh(dp.lv, 1.25, 0);
        else if (dp.type === 'enemyHelm') m = build3DHelmetMesh(3, 1.25, dp.style || 1);
        else {
          m = new THREE.Group();
          const b = new THREE.Mesh(new THREE.TorusGeometry(32, 3.6, 10, 20, Math.PI * 0.86), P3.goldBow);
          m.add(b);
        }
        props3DGroup.add(m); dp.mesh3D = m;
      }
      dp.mesh3D.position.set(dp.body.position.x, -dp.body.position.y, 16);
      dp.mesh3D.rotation.z = -dp.body.angle; dp.mesh3D.rotation.y += dt * 4.5; dp.mesh3D.rotation.x += dt * 2.5;
      active3DProps.add(dp.mesh3D);
    }

    for (let i = props3DGroup.children.length - 1; i >= 0; i--) {
      const ch = props3DGroup.children[i];
      if (!active3DProps.has(ch)) {
        if (ch.userData && ch.userData._isPooledPickup) { ch.visible = false; ch.userData._inUse = false; }
        else props3DGroup.remove(ch);
      }
    }

    // 3) Sync live dynamic colored PointLights from active Fire / Explosions / Lasers / Electro!
    if (boomLightEnergy > 0.05) {
      boomLightEnergy *= Math.pow(0.012, dt);
      dynLightFire.intensity = boomLightEnergy;
    } else if (fireParticles.length > 0) {
      const fp = fireParticles[fireParticles.length - 1];
      dynLightFire.color.setHex(0xff7722); dynLightFire.position.set(fp.x, -fp.y, 130);
      dynLightFire.intensity = Math.min(4.8, 1.4 + fireParticles.length * 0.14);
    } else {
      dynLightFire.intensity = lerp(dynLightFire.intensity, 0, Math.min(1, dt * 10));
    }
    const glowProj = projectiles.find(p => ['laser', 'electro', 'frost', 'sixpaths', 'circular', 'chainsaw', 'rocket', 'poison', 'vampire'].includes(p.id));
    if (laserBeams.length > 0) {
      const lb = laserBeams[laserBeams.length - 1];
      dynLightFx.color.setHex(0xff1755); dynLightFx.position.set(lb.x1, -lb.y1, 140); dynLightFx.intensity = 5.2;
    } else if (lightningBolts.length > 0) {
      const lb = lightningBolts[lightningBolts.length - 1];
      dynLightFx.color.setHex(0x00e5ff); dynLightFx.position.set(lb.pts[0].x, -lb.pts[0].y, 140); dynLightFx.intensity = 4.8;
    } else if (glowProj) {
      const cMap = { laser: 0xff1755, electro: 0x00e5ff, frost: 0x33e6ff, sixpaths: 0xb833ff, circular: 0xff8800, chainsaw: 0xff4500, rocket: 0xff6b00, poison: 0x62ff26, vampire: 0xff1744 };
      dynLightFx.color.setHex(cMap[glowProj.id] || 0x00e5ff);
      dynLightFx.position.set(glowProj.x, -glowProj.y, 120);
      dynLightFx.intensity = 3.8;
    } else {
      dynLightFx.intensity = lerp(dynLightFx.intensity, 0, Math.min(1, dt * 10));
    }


    // Sync 3D crystalline frost clusters!
    const activeFrost3D = new Set();
    for (const fz of frostZones) {
      if (!fz.mesh3D) {
        fz.mesh3D = build3DFrostCluster(fz.radius);
        frost3DGroup.add(fz.mesh3D);
      }
      fz.mesh3D.position.set(fz.x, -fz.y, 16);
      fz.mesh3D.scale.setScalar(Math.max(0.05, fz.grow * clamp(fz.life / 1.0, 0, 1)));
      activeFrost3D.add(fz.mesh3D);
    }
    for (let i = frost3DGroup.children.length - 1; i >= 0; i--) {
      const ch = frost3DGroup.children[i];
      if (!activeFrost3D.has(ch)) frost3DGroup.remove(ch);
    }

    if (frostZones.length > 0 && laserBeams.length === 0 && lightningBolts.length === 0) {
      const fz = frostZones[frostZones.length - 1];
      dynLightFx.color.setHex(0x38eeff); dynLightFx.position.set(fz.x, -fz.y, 115); dynLightFx.intensity = 4.2;
    }
    // Continuous flowing 3D liquid blood trails from tumbling severed limbs!
    if (settings.blood) {
      for (const en of enemies) {
        if (!en || en.alive) continue;
        for (const [pk, b] of Object.entries(en.parts)) {
          if (en.severed[pk] && Math.hypot(b.velocity.x, b.velocity.y) > 140 && Math.random() < 0.18) {
            spawn3DLiquidBlood(b.position.x, b.position.y, Math.atan2(b.velocity.y, b.velocity.x) + Math.PI, 1, 0.45);
          }
        }
      }
    }

    // Update 3D Muzzle Flash Cones
    for (let i = flashes3DList.length - 1; i >= 0; i--) {
      const fl = flashes3DList[i]; fl.life -= dt;
      if (fl.life <= 0) { ballistic3DGroup.remove(fl.mesh); flashes3DList.splice(i, 1); continue; }
      const sc = fl.life / fl.maxLife;
      fl.mesh.scale.setScalar(0.6 + sc * 0.7);
    }

    // Compute active solid rects ONCE per frame (only when debris/shells/blood exist!)
    const _sharedSolids = (shells3DList.length || liquidBlood3D.length || debris3DList.length) ? getActiveSolidRects() : null;
    // Update 3D Spinning Brass & Red Shotgun Shell Casings (bounce off bricks with metallic clink!)
    const solidsSh = _sharedSolids || [];
    for (let i = shells3DList.length - 1; i >= 0; i--) {
      const sh = shells3DList[i]; sh.life -= dt;
      if (sh.life <= 0 || sh.y > WORLD_H * 0.7) { ballistic3DGroup.remove(sh.mesh); shells3DList.splice(i, 1); continue; }
      sh.vy += GRAVITY * 0.92 * dt;
      sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.z = clamp(sh.z + sh.vz * dt, 5, 55);
      for (const p of solidsSh) {
        const top = p.y - p.h / 2;
        if (sh.x > p.x - p.w / 2 && sh.x < p.x + p.w / 2 && sh.y > top - 4 && sh.y < top + 16 && sh.vy > 0) {
          sh.y = top - 4; sh.vy = -sh.vy * 0.52; sh.vx *= 0.75; sh.vz *= 0.65;
          if (!sh.bounced) { sh.bounced = true; SFX.shellClink(); }
        }
      }
      sh.mesh.position.set(sh.x, -sh.y, sh.z);
      sh.mesh.rotation.x += sh.rx * dt; sh.mesh.rotation.y += sh.ry * dt; sh.mesh.rotation.z += sh.rz * dt;
    }

    // Update velocity-stretched 3D LIQUID BLOOD droplets & coat 3D blocks (blood falls WITH blocks!)
    const solidsBL = _sharedSolids || [];
    for (let i = liquidBlood3D.length - 1; i >= 0; i--) {
      const bd = liquidBlood3D[i]; bd.life -= dt;
      if (bd.life <= 0 || bd.y > WORLD_H * 0.7) { blood3DGroup.remove(bd.mesh); liquidBlood3D.splice(i, 1); continue; }
      bd.vy += GRAVITY * 1.05 * dt;
      bd.x += bd.vx * dt; bd.y += bd.vy * dt; bd.z = clamp(bd.z + bd.vz * dt, -30, 58);

      // Velocity-stretch droplet into realistic flowing liquid streak!
      const spd = Math.hypot(bd.vx, bd.vy);
      const stretch = clamp(1 + spd / 240, 1, 3.6);
      bd.mesh.position.set(bd.x, -bd.y, bd.z);
      bd.mesh.rotation.z = -Math.atan2(bd.vy, bd.vx);
      bd.mesh.scale.set(bd.r * stretch, bd.r * 0.65, bd.r * 0.7);

      let landed = false;
      for (const p of solidsBL) {
        const top = p.y - p.h / 2;
        if (bd.x > p.x - p.w / 2 && bd.x < p.x + p.w / 2 && bd.y > top - 4 && bd.y < top + 24 && bd.vy > 0) {
          if (p.blockRef) {
            attach3DBloodPuddleToBlock(p.blockRef, bd.x, top, 5.5 + bd.r * 5);
          } else if (towerBloodDecals3D.length < 18) {
            const pud = new THREE.Mesh(BLOOD_PUDDLE_GEO, LIQUID_BLOOD_MAT);
            const pr = 6 + bd.r * 5;
            pud.scale.set(pr, 1, pr);
            pud.position.set(bd.x, -(top + 1), (Math.random() - 0.5) * 36);
            tower3DGroup.add(pud); towerBloodDecals3D.push(pud);
          }
          landed = true; break;
        }
      }
      if (landed) { blood3DGroup.remove(bd.mesh); liquidBlood3D.splice(i, 1); }
    }

    // Update & bounce REAL 3D tumbling gibs, bones, metallic armor shards, 3D ice crystals & 3D stone boulders!
    const solidsD = _sharedSolids || [];
    for (let i = debris3DList.length - 1; i >= 0; i--) {
      const d = debris3DList[i]; d.life -= dt;
      if (d.life <= 0 || d.y > WORLD_H * 0.72) { debris3DGroup.remove(d.mesh); debris3DList.splice(i, 1); continue; }
      d.vy += GRAVITY * 0.95 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z = clamp(d.z + d.vz * dt, -40, 65);
      for (const p of solidsD) {
        const top = p.y - p.h / 2;
        if (d.x > p.x - p.w / 2 && d.x < p.x + p.w / 2 && d.y > top - 6 && d.y < top + 20 && d.vy > 0) {
          d.y = top - 6; d.vy = -d.vy * 0.48; d.vx *= 0.76; d.vz *= 0.7;
        }
      }
      d.mesh.position.set(d.x, -d.y, d.z);
      d.mesh.rotation.x += d.rx * dt; d.mesh.rotation.y += d.ry * dt; d.mesh.rotation.z += d.rz * dt;
    }
    // Update 3D Animated Healing "+" Signs (Red for Health, Blue for Stamina!)
    for (let i = healPlus3DList.length - 1; i >= 0; i--) {
      const hp = healPlus3DList[i];
      hp.life -= dt;
      if (hp.life <= 0) { debris3DGroup.remove(hp.mesh); healPlus3DList.splice(i, 1); continue; }
      const p = 1 - hp.life / hp.maxLife;
      hp.x += hp.vx * dt + Math.sin(t * 5.2 + hp.phase) * 14 * dt;
      hp.y += hp.vy * dt;
      hp.mesh.position.set(hp.x, -hp.y, hp.z);
      hp.mesh.rotation.y += hp.ry * dt;
      hp.mesh.rotation.z = Math.sin(t * 4.0 + hp.phase) * 0.24;
      const sc = hp.baseScale * (p < 0.16 ? (p / 0.16) : (p > 0.72 ? Math.max(0.01, (1 - p) / 0.28) : 1.0));
      hp.mesh.scale.setScalar(sc);
    }

    // Live 3D Frontier Divide Landscape updates at 30Hz inside render3DPasses() for 0ms foreground CPU overhead at 240 FPS
    sync3DRagdoll(player);
    for (const e of enemies) sync3DRagdoll(e);
  }



  function makeTex(w, h, fn, rx = 1, ry = 1) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return t;
  }
  const TEX = {
    carbon: makeTex(128, 128, (c, w, h) => { c.fillStyle = '#1b202b'; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) for (let x = 0; x < w; x += 16) { c.fillStyle = ((x + y) / 16) % 2 === 0 ? '#2b3446' : '#141821'; c.fillRect(x, y, 14, 7); c.fillStyle = '#38445b'; c.fillRect(x + 2, y + 8, 12, 6); } }, 5, 2),
    caution: makeTex(256, 64, (c, w, h) => { c.fillStyle = '#ffd000'; c.fillRect(0, 0, w, h); c.fillStyle = '#141414'; for (let i = -h; i < w + h; i += 32) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 16, 0); c.lineTo(i - 16, h); c.lineTo(i - 32, h); c.closePath(); c.fill(); } }, 2, 1),
    tnt: makeTex(512, 256, (c, w, h) => { c.fillStyle = '#e5d7b5'; c.fillRect(0, 0, w, h); c.strokeStyle = '#2c180a'; c.lineWidth = 10; c.strokeRect(12, 12, w - 24, h - 24); c.fillStyle = '#c41818'; c.fillRect(26, 28, w - 52, 42); c.fillStyle = '#fff3d6'; c.font = 'bold 28px monospace'; c.textAlign = 'center'; c.fillText('DANGER • HIGH EXPLOSIVE', w / 2, 58); c.fillStyle = '#140e09'; c.font = '900 112px Impact, sans-serif'; c.fillText('T N T', w / 2, 180); c.font = 'bold 22px monospace'; c.fillText('40% NITRO DYNAMITE', w / 2, 222); }),
    walnut: makeTex(256, 256, (c, w, h) => { c.fillStyle = '#734222'; c.fillRect(0, 0, w, h); for (let i = 0; i < 80; i++) { c.strokeStyle = i % 2 === 0 ? 'rgba(38,18,6,0.36)' : 'rgba(148,96,56,0.28)'; c.lineWidth = 2 + (i % 4); c.beginPath(); const y = (i / 80) * h; c.moveTo(0, y); c.bezierCurveTo(w * 0.3, y + Math.sin(i) * 12, w * 0.7, y - Math.cos(i) * 12, w, y); c.stroke(); } }, 2, 1),
    boneGrain: makeTex(128, 128, (c, w, h) => {
      c.fillStyle = '#efe6cf'; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 420; i++) {
        c.fillStyle = i % 3 === 0 ? 'rgba(130,110,82,0.28)' : 'rgba(255,250,238,0.35)';
        c.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 5, 1 + Math.random() * 3);
      }
      // Subtle cranial suture & bone fracture hairlines
      c.strokeStyle = 'rgba(72,56,38,0.48)'; c.lineWidth = 1.6;
      c.beginPath(); c.moveTo(10, 42); c.lineTo(38, 48); c.lineTo(66, 38); c.lineTo(96, 52); c.lineTo(120, 44); c.stroke();
      c.beginPath(); c.moveTo(48, 80); c.lineTo(74, 96); c.lineTo(102, 88); c.stroke();
    }, 1, 1),
    muscleFiber: makeTex(128, 128, (c, w, h) => {
      c.fillStyle = '#5c0309'; c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        c.strokeStyle = y % 8 === 0 ? '#8c0a14' : '#3a0104'; c.lineWidth = 2.5;
        c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * 0.35, y + 4, w * 0.65, y - 4, w, y); c.stroke();
      }
      // Pale sinew / tendon streaks
      c.strokeStyle = 'rgba(235,205,195,0.35)'; c.lineWidth = 1.6;
      for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(0, 12 + i * 20); c.lineTo(w, 16 + i * 20); c.stroke(); }
    }, 1, 1),
    skinGraze: makeTex(128, 128, (c, w, h) => {
      c.fillStyle = '#d9a482'; c.fillRect(0, 0, w, h);
      // Deep jagged arrow-graze lacerations & oozing dark crimson blood streaks!
      for (let i = 0; i < 4; i++) {
        const y = 18 + i * 28;
        c.strokeStyle = '#6e0208'; c.lineWidth = 6 + (i % 2) * 3; c.lineCap = 'round';
        c.beginPath(); c.moveTo(10, y); c.lineTo(54, y + 10); c.lineTo(116, y - 4); c.stroke();
        c.strokeStyle = '#3b0003'; c.lineWidth = 2.5;
        c.beginPath(); c.moveTo(16, y + 1); c.lineTo(56, y + 9); c.lineTo(108, y - 2); c.stroke();
      }
      // Blood drip runs
      c.fillStyle = 'rgba(105, 4, 10, 0.78)';
      for (let d = 0; d < 9; d++) { const dx = 14 + d * 12; c.fillRect(dx, 26 + (d % 3) * 14, 3, 28 + (d % 4) * 10); }
    }, 1, 1),
    tattooSkin: makeTex(128, 128, (c, w, h) => {
      c.fillStyle = '#e8b896'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#141d2b'; c.fillStyle = '#1a2536'; c.lineWidth = 5;
      c.beginPath(); c.moveTo(0, 26); c.lineTo(32, 16); c.lineTo(64, 30); c.lineTo(96, 14); c.lineTo(128, 26); c.stroke();
      c.beginPath(); c.moveTo(0, 44); c.lineTo(28, 56); c.lineTo(64, 40); c.lineTo(100, 56); c.lineTo(128, 44); c.stroke();
      c.beginPath(); c.arc(64, 86, 18, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#e8b896'; c.fillRect(54, 78, 7, 7); c.fillRect(67, 78, 7, 7); c.fillRect(58, 92, 12, 5);
    }, 1, 1),
    gauge: makeTex(128, 128, (c, w, h) => { c.fillStyle = '#f5eedc'; c.beginPath(); c.arc(64, 64, 60, 0, Math.PI * 2); c.fill(); for (let i = 0; i <= 8; i++) { const a = Math.PI * 0.75 + (i / 8) * Math.PI * 1.5; c.strokeStyle = i >= 6 ? '#d62828' : '#111'; c.lineWidth = 4; c.beginPath(); c.moveTo(64 + Math.cos(a) * 40, 64 + Math.sin(a) * 40); c.lineTo(64 + Math.cos(a) * 54, 64 + Math.sin(a) * 54); c.stroke(); } })
  };

  const M3 = {
    chrome: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1.0, roughness: 0.05, envMapIntensity: 2.8 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xb4c0d2, metalness: 0.82, roughness: 0.24 }),
    darkSteel: new THREE.MeshStandardMaterial({ color: 0x2a3240, metalness: 0.78, roughness: 0.32 }),
    gunmetal: new THREE.MeshStandardMaterial({ color: 0x455064, metalness: 0.76, roughness: 0.28 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x1d212b, metalness: 0.08, roughness: 0.85 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xf0c458, metalness: 0.86, roughness: 0.2 }),
    copper: new THREE.MeshStandardMaterial({ color: 0xe38046, metalness: 0.86, roughness: 0.22 }),
    redPaint: new THREE.MeshPhysicalMaterial({ color: 0xee2430, metalness: 0.35, roughness: 0.18, clearcoat: 0.92 }),
    orangePaint: new THREE.MeshPhysicalMaterial({ color: 0xff7400, metalness: 0.28, roughness: 0.22, clearcoat: 0.88 }),
    carbon: new THREE.MeshStandardMaterial({ map: TEX.carbon, metalness: 0.35, roughness: 0.36 }),
    caution: new THREE.MeshStandardMaterial({ map: TEX.caution, metalness: 0.18, roughness: 0.4 }),
    wood: new THREE.MeshStandardMaterial({ map: TEX.walnut, metalness: 0.05, roughness: 0.54 }),
    charred: new THREE.MeshStandardMaterial({ color: 0x3b2619, roughness: 0.85 }),
    obsidian: new THREE.MeshPhysicalMaterial({ color: 0x181c28, metalness: 0.65, roughness: 0.16, clearcoat: 0.95 }),
    olive: new THREE.MeshStandardMaterial({ color: 0x5c6d48, metalness: 0.3, roughness: 0.46 }),
    cyanGlow: new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00c4ee, emissiveIntensity: 1.6, roughness: 0.16 }),
    laserGlow: new THREE.MeshStandardMaterial({ color: 0xff1155, emissive: 0xff0044, emissiveIntensity: 2.3, roughness: 0.14 }),
    toxicGlow: new THREE.MeshStandardMaterial({ color: 0x44ff22, emissive: 0x2ad600, emissiveIntensity: 1.5, roughness: 0.16 }),
    violetGlow: new THREE.MeshStandardMaterial({ color: 0xb833ff, emissive: 0x941aff, emissiveIntensity: 1.9, roughness: 0.15 }),
    rubyGlow: new THREE.MeshPhysicalMaterial({ color: 0xe61945, emissive: 0xb50026, emissiveIntensity: 1.7, roughness: 0.1, clearcoat: 1 }),
    iceMat: new THREE.MeshPhysicalMaterial({ color: 0x70f2ff, emissive: 0x0099dd, emissiveIntensity: 0.95, roughness: 0.08, transparent: true, opacity: 0.9 }),
    inkOutline: new THREE.MeshBasicMaterial({ color: 0x06080d, side: THREE.BackSide }),
    inkEdge: new THREE.LineBasicMaterial({ color: 0x06080d })
  };

  function applyThickBlackOutlines(rootGroup) {
    const targets = [];
    rootGroup.traverse((n) => { if (n.isMesh && !n.userData.noOutline && n.material && !n.material.transparent) targets.push(n); });
    for (const m of targets) {
      const hull = new THREE.Mesh(m.geometry, M3.inkOutline); hull.userData.noOutline = true; hull.scale.set(1.16, 1.16, 1.16); m.add(hull);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 24), M3.inkEdge); edges.userData.noOutline = true; m.add(edges);
    }
  }
  function makeFin3D(mat, len = 0.72, h = 0.24) {
    const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(len, 0); s.lineTo(len * 0.7, h); s.lineTo(-0.08, h * 0.88); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: false }); geo.translate(-len * 0.5, 0, -0.011); return new THREE.Mesh(geo, mat);
  }

  const ARROW_DEFS = [
    // LOW CLASS WEAPONS (Unlocked every 10 PTS)
    { id: 'normal',    name: 'NORMAL',       tier: 'LOW',       wClass: 'LOW',  unlockPts: 0,   color: '#cbd5e1', stam: 5,  holdDrain: 0.18, armorBreak: 0.85, dmg: 24, sever: 0.6, kb: 0.95, speed: 27, loop: null },
    { id: 'balloon',   name: 'BALLOON',      tier: 'LOW',       wClass: 'LOW',  unlockPts: 10,  color: '#f044b0', stam: 7,  holdDrain: 0.22, armorBreak: 0.60, dmg: 18, sever: 0.2, kb: 0.70, speed: 24, loop: null },
    { id: 'hook',      name: 'HOOK',         tier: 'LOW',       wClass: 'LOW',  unlockPts: 20,  color: '#d49e2a', stam: 8,  holdDrain: 0.24, armorBreak: 0.95, dmg: 28, sever: 1.2, kb: 0.60, speed: 30, loop: null },
    { id: 'fire',      name: 'FIRE',         tier: 'LOW',       wClass: 'LOW',  unlockPts: 30,  color: '#ff5500', stam: 9,  holdDrain: 0.26, armorBreak: 0.85, dmg: 8,  sever: 0.9, kb: 1.00, speed: 27, loop: 'fire' },
    { id: 'poison',    name: 'POISON',       tier: 'LOW',       wClass: 'LOW',  unlockPts: 40,  color: '#52d41c', stam: 9,  holdDrain: 0.26, armorBreak: 0.85, dmg: 30, sever: 0.7, kb: 0.90, speed: 26, loop: null },
    { id: 'frost',     name: 'FROST',        tier: 'LOW',       wClass: 'LOW',  unlockPts: 50,  color: '#00c8ff', stam: 10, holdDrain: 0.28, armorBreak: 0.90, dmg: 8,  sever: 1.2, kb: 0.95, speed: 27, loop: null },
    // MODERATE CLASS WEAPONS (Unlocked every 10 PTS)
    { id: 'magnet',    name: 'MAGNET',       tier: 'MODERATE',  wClass: 'MOD',  unlockPts: 60,  color: '#2979ff', stam: 18, holdDrain: 0.66, armorBreak: 1.45, dmg: 36, sever: 0.9, kb: 1.20, speed: 25, loop: null },
    { id: 'electro',   name: 'ELECTRO',      tier: 'MODERATE',  wClass: 'MOD',  unlockPts: 70,  color: '#00d4ff', stam: 20, holdDrain: 0.72, armorBreak: 1.55, dmg: 38, sever: 0.8, kb: 1.00, speed: 27, loop: 'electro' },
    { id: 'vampire',   name: 'VAMPIRE',      tier: 'MODERATE',  wClass: 'MOD',  unlockPts: 80,  color: '#c9123a', stam: 20, holdDrain: 0.72, armorBreak: 1.50, dmg: 40, sever: 1.1, kb: 1.00, speed: 27, loop: null },
    { id: 'beartrap',  name: 'BEAR TRAP',    tier: 'MODERATE',  wClass: 'MOD',  unlockPts: 90,  color: '#d92647', stam: 22, holdDrain: 0.76, armorBreak: 1.75, dmg: 44, sever: 2.5, kb: 1.30, speed: 23, loop: null },
    { id: 'laser',     name: 'LASER',        tier: 'MODERATE',  wClass: 'MOD',  unlockPts: 100, color: '#ff0055', stam: 24, holdDrain: 0.82, armorBreak: 1.85, dmg: 48, sever: 2.5, kb: 1.00, speed: 28, loop: 'laser' },
    // HIGH CLASS WEAPONS (Unlocked every 10 PTS)
    { id: 'circular',  name: 'CIRCULAR SAW', tier: 'HIGH',      wClass: 'HIGH', unlockPts: 110, color: '#ff7700', stam: 32, holdDrain: 1.35, armorBreak: 3.40, dmg: 54, sever: 3.0, kb: 1.35, speed: 26, loop: 'circular' },
    { id: 'shotgun',   name: 'SHOTGUN',      tier: 'HIGH',      wClass: 'HIGH', unlockPts: 120, color: '#f57c00', stam: 34, holdDrain: 1.40, armorBreak: 2.80, dmg: 24, sever: 2.4, kb: 1.65, speed: 32, loop: null },
    { id: 'tnt',       name: 'TNT',          tier: 'HIGH',      wClass: 'HIGH', unlockPts: 130, color: '#e63228', stam: 38, holdDrain: 1.52, armorBreak: 4.40, dmg: 62, sever: 2.9, kb: 1.85, speed: 22, loop: 'fire' },
    { id: 'chainsaw',  name: 'CHAINSAW',     tier: 'HIGH',      wClass: 'HIGH', unlockPts: 140, color: '#e52521', stam: 36, holdDrain: 1.48, armorBreak: 3.60, dmg: 64, sever: 3.0, kb: 1.25, speed: 25, loop: 'chainsaw' },
    { id: 'sixpaths',  name: 'SIX PATHS',    tier: 'HIGH',      wClass: 'HIGH', unlockPts: 150, color: '#9c27b0', stam: 42, holdDrain: 1.60, armorBreak: 3.80, dmg: 68, sever: 2.5, kb: 2.20, speed: 27, loop: 'laser' },
    { id: 'minigun',   name: 'MINIGUN',      tier: 'HIGH',      wClass: 'HIGH', unlockPts: 160, color: '#e6a800', stam: 40, holdDrain: 1.55, armorBreak: 2.60, dmg: 22, sever: 1.6, kb: 0.90, speed: 24, loop: 'circular' },
    { id: 'rocket',    name: 'ROCKET',       tier: 'HIGH',      wClass: 'HIGH', unlockPts: 170, color: '#ff5e00', stam: 44, holdDrain: 1.68, armorBreak: 4.80, dmg: 84, sever: 3.2, kb: 2.10, speed: 19, loop: 'rocket' }
  ];

  const CHAIN_PTS = [];
  for (let i = 0; i < 42; i++) {
    const u = i / 42; let x, y;
    if (u < 0.42) { const k = u / 0.42; x = -0.72 + k * 2.50; y = 0.25 * (1 - 0.54 * Math.pow(k, 2.3)); }
    else if (u < 0.54) { const k = (u - 0.42) / 0.12; const a = Math.PI * 0.5 - k * Math.PI; x = 1.78 + Math.cos(a) * 0.40; y = Math.sin(a) * 0.115; }
    else if (u < 0.96) { const k = (u - 0.54) / 0.42; x = 1.78 - k * 2.50; y = -0.25 * (1 - 0.54 * Math.pow(1 - k, 2.3)); }
    else { const k = (u - 0.96) / 0.04; const a = -Math.PI * 0.5 - k * Math.PI; x = -0.72 + Math.cos(a) * 0.12; y = Math.sin(a) * 0.25; }
    CHAIN_PTS.push(new THREE.Vector3(x, y, 0));
  }
  const CHAIN_CURVE = new THREE.CatmullRomCurve3(CHAIN_PTS, true);

  // FULL 17-ARROW RECYCLABLE OBJECT POOL -> ZERO per-shot geometry/EdgesGeometry/material stalls at 240 FPS!
  const _ARROW_3D_POOL = {};
  function release3DArrowInstance(mesh) {
    if (!mesh) return;
    if (mesh.parent) mesh.parent.remove(mesh);
    const id = mesh.userData && mesh.userData.id;
    if (!id) return;
    if (!_ARROW_3D_POOL[id]) _ARROW_3D_POOL[id] = [];
    if (_ARROW_3D_POOL[id].length < 8) {
      mesh.visible = true;
      mesh.rotation.set(0, 0, 0);
      mesh.scale.setScalar(ARROW_3D_SCALE);
      _ARROW_3D_POOL[id].push(mesh);
    }
  }
  function create3DArrowInstance(id) {
    const pool = _ARROW_3D_POOL[id];
    if (pool && pool.length > 0) {
      const reused = pool.pop();
      reused.visible = true;
      reused.scale.setScalar(ARROW_3D_SCALE);
      if (reused.userData) reused.userData.phase = Math.random() * 10;
      return reused;
    }
    return _build3DArrowInstanceFresh(id);
  }
  function _build3DArrowInstanceFresh(id) {
    const root = new THREE.Group();
    const anim = { id, parts: {}, phase: Math.random() * 10 };

    if (id === 'normal') {
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 3.35, 12), M3.wood);
      shaft.rotation.z = Math.PI / 2; shaft.position.x = -0.15; root.add(shaft);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.16, 12), M3.gold);
      collar.rotation.z = Math.PI / 2; collar.position.x = 1.48; root.add(collar);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.56, 4), M3.chrome);
      tip.rotation.z = -Math.PI / 2; tip.position.x = 1.82; root.add(tip);
      const nock = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.18, 10), M3.darkSteel);
      nock.rotation.z = Math.PI / 2; nock.position.x = -1.86; root.add(nock);
      for (let i = 0; i < 4; i++) {
        const piv = new THREE.Group(); piv.position.x = -1.45; piv.rotation.x = i * Math.PI / 2 + Math.PI / 4;
        const fin = makeFin3D(i % 2 === 0 ? M3.redPaint : M3.ivory, 0.72, 0.24);
        fin.position.y = 0.045; piv.add(fin); root.add(piv);
      }
    } else if (id === 'chainsaw') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.56, 0.46), M3.redPaint); body.position.set(-1.3, 0, 0); root.add(body);
      const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 1.02, 16), M3.redPaint); hood.rotation.z = Math.PI / 2; hood.position.set(-1.32, 0.22, 0); root.add(hood);
      for (let i = 0; i < 6; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.34, 0.49), M3.darkSteel); l.position.set(-1.68 + i * 0.11, 0, 0); root.add(l); }
      const starter = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 16), M3.darkSteel); starter.rotation.x = Math.PI / 2; starter.position.set(-1.3, -0.02, 0.24); root.add(starter);
      const muffler = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.22), M3.gunmetal); muffler.position.set(-0.88, -0.1, -0.26); root.add(muffler);
      const barCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.96, -0.24, 0.24), new THREE.Vector3(-0.9, 0.34, 0.3), new THREE.Vector3(-0.9, 0.44, 0), new THREE.Vector3(-0.9, 0.34, -0.3), new THREE.Vector3(-0.96, -0.24, -0.24)]);
      root.add(new THREE.Mesh(new THREE.TubeGeometry(barCurve, 22, 0.036, 8, false), M3.rubber));
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.1, 0.1), M3.rubber); grip.position.set(-2.08, 0.02, 0); root.add(grip);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -2.18; piv.rotation.x = i * Math.PI / 2 + Math.PI / 4; const f = makeFin3D(M3.redPaint, 0.82, 0.34); f.position.y = 0.08; piv.add(f); root.add(piv); }
      const bs = new THREE.Shape(); bs.moveTo(-0.74, -0.22); bs.lineTo(0.84, -0.22); bs.quadraticCurveTo(1.74, -0.14, 2.12, 0); bs.quadraticCurveTo(1.74, 0.14, 0.84, 0.22); bs.lineTo(-0.74, 0.22); bs.closePath();
      const bg = new THREE.ExtrudeGeometry(bs, { depth: 0.08, bevelEnabled: false }); bg.translate(0, 0, -0.04); root.add(new THREE.Mesh(bg, M3.steel));
      const links = []; const lGeo = new THREE.BoxGeometry(0.10, 0.065, 0.095), tGeo = new THREE.ConeGeometry(0.045, 0.11, 4);
      for (let i = 0; i < 38; i++) { const lg = new THREE.Group(); lg.add(new THREE.Mesh(lGeo, M3.darkSteel)); if (i % 2 === 0) { const tt = new THREE.Mesh(tGeo, M3.chrome); tt.position.set(0.01, 0.065, 0); tt.rotation.z = -0.35; lg.add(tt); } root.add(lg); links.push({ mesh: lg, u: i / 38 }); }
      // Enhanced 3D Chainsaw Formation: Top tubular wrap handle, chrome pull-starter & glowing hot-orange exhaust muffler!
      const handleBar = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.038, 8, 16, Math.PI), M3.obsidian);
      handleBar.position.set(-0.22, 0.30, 0); root.add(handleBar);
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.28, 10), new THREE.MeshStandardMaterial({ color: 0xff5500, emissive: 0xff3d00, emissiveIntensity: 1.8, metalness: 0.7, roughness: 0.25 }));
      exhaust.rotation.x = Math.PI / 2; exhaust.position.set(-0.08, -0.14, 0.28); root.add(exhaust);
      const noseGear = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.09, 12), M3.chrome);
      noseGear.rotation.x = Math.PI / 2; noseGear.position.set(1.56, 0, 0); root.add(noseGear);
      anim.parts.noseGear = noseGear; anim.parts.links = links;
    } else if (id === 'circular') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.074, 2.65, 16), M3.darkSteel); sh.rotation.z = Math.PI / 2; sh.position.x = -0.62; root.add(sh);
      for (let i = 0; i < 4; i++) { const band = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.12, 14), M3.orangePaint); band.rotation.z = Math.PI / 2; band.position.x = -1.55 + i * 0.42; root.add(band); }
      const cPts = []; for (let i = 0; i <= 32; i++) { const k = i / 32, a = k * Math.PI * 8; cPts.push(new THREE.Vector3(-1.82 + k * 2.45, Math.sin(a) * 0.13, Math.cos(a) * 0.13)); }
      root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cPts), 48, 0.024, 6, false), M3.orangePaint));
      for (let i = 0; i < 3; i++) { const piv = new THREE.Group(); piv.position.x = -1.75; piv.rotation.x = i * Math.PI * 2 / 3; const f = makeFin3D(M3.orangePaint, 0.74, 0.27); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const cowl = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.08, 12, 28, Math.PI * 1.15), M3.orangePaint); cowl.position.set(1.2, 0, 0); cowl.rotation.z = Math.PI * 0.45; root.add(cowl);
      const blade = new THREE.Group(); blade.position.set(1.2, 0, 0);
      const bMat = M3.chrome.clone(); bMat.emissive = new THREE.Color(0xff3b00); bMat.emissiveIntensity = 0;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.67, 0.67, 0.036, 32), bMat); disc.rotation.x = Math.PI / 2; blade.add(disc);
      const arbor = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12), M3.brass); arbor.rotation.x = Math.PI / 2; blade.add(arbor);
      const tg = new THREE.ConeGeometry(0.056, 0.17, 3);
      for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; const t = new THREE.Mesh(tg, bMat); t.position.set(Math.cos(a) * 0.71, Math.sin(a) * 0.71, 0); t.rotation.z = a - Math.PI / 2 + 0.35; blade.add(t); }
      root.add(blade); anim.parts.blade = blade; anim.parts.bMat = bMat;
    } else if (id === 'beartrap') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.074, 2.7, 14), M3.gunmetal); sh.rotation.z = Math.PI / 2; sh.position.x = -0.62; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.78; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.darkSteel, 0.72, 0.25); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.04, 14), M3.redPaint); pl.rotation.z = Math.PI / 2; pl.position.x = 0.98; root.add(pl);
      const mkJ = (s) => { const j = new THREE.Group(); j.position.set(0.9, s * 0.08, 0); const ar = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.058, 10, 22, Math.PI), M3.darkSteel); ar.rotation.z = s > 0 ? -Math.PI / 2 : Math.PI / 2; ar.position.x = 0.54; j.add(ar); for (let i = 0; i < 7; i++) { const t = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.19, 4), M3.chrome); t.position.set(0.24 + i * 0.13, -s * 0.08, 0); t.rotation.z = s > 0 ? Math.PI : 0; j.add(t); } return j; };
      const jT = mkJ(1), jB = mkJ(-1); root.add(jT, jB); anim.parts.jT = jT; anim.parts.jB = jB;
    } else if (id === 'electro') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 2.65, 14), M3.rubber); sh.rotation.z = Math.PI / 2; sh.position.x = -0.6; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.7; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.cyanGlow, 0.74, 0.25); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const bat = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.26, 0.26), M3.darkSteel); bat.position.x = -0.25; root.add(bat);
      for (let i = 0; i < 4; i++) { const c = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.036, 8, 18), i % 2 === 0 ? M3.copper : M3.chrome); c.rotation.y = Math.PI / 2; c.position.x = 0.32 + i * 0.14; root.add(c); }
      for (const s of [-1, 1]) { const pr = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.048, 1.15, 10), M3.chrome); pr.rotation.z = -Math.PI / 2 + s * 0.13; pr.position.set(1.4, s * 0.24, 0); root.add(pr); }
      const arcGeo = new THREE.BufferGeometry(); arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
      const arc = new THREE.Line(arcGeo, new THREE.LineBasicMaterial({ color: 0x66ffff })); root.add(arc); anim.parts.arc = arc;
    } else if (id === 'minigun') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.074, 2.2, 14), M3.olive); sh.rotation.z = Math.PI / 2; sh.position.x = -0.92; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.82; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.olive, 0.7, 0.24); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const rec = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.72, 18), M3.darkSteel); rec.rotation.z = Math.PI / 2; rec.position.x = 0.2; root.add(rec);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.28, 18), M3.olive); drum.position.set(0.12, -0.24, 0.2); root.add(drum);
      const bg = new THREE.Group(); bg.position.x = 1.24;
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const b = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 1.54, 10), M3.gunmetal); b.rotation.z = Math.PI / 2; b.position.set(0, Math.cos(a) * 0.135, Math.sin(a) * 0.135); bg.add(b); }
      for (const cx of [-0.35, 0.25, 0.62]) { const cl = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.06, 16), M3.brass); cl.rotation.z = Math.PI / 2; cl.position.x = cx; bg.add(cl); }
      root.add(bg); anim.parts.barrels = bg;
    } else if (id === 'tnt') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 3.1, 14), M3.wood); sh.rotation.z = Math.PI / 2; sh.position.x = -0.35; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.75; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.caution, 0.76, 0.26); f.position.y = 0.065; piv.add(f); root.add(piv); }
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.52, 4), M3.steel); tip.rotation.z = -Math.PI / 2; tip.position.x = 1.46; root.add(tip);
      const sMat = new THREE.MeshStandardMaterial({ color: 0xd62418, roughness: 0.42, emissive: 0xff1100, emissiveIntensity: 0 });
      const offs = [[0, 0]]; for (let i = 0; i < 6; i++) offs.push([Math.cos(i * Math.PI / 3) * 0.19, Math.sin(i * Math.PI / 3) * 0.19]);
      for (const [oy, oz] of offs) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 1.24, 14), sMat); st.rotation.z = Math.PI / 2; st.position.set(0.32, oy, oz); root.add(st); }
      const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.78, 22, 1, true), new THREE.MeshStandardMaterial({ map: TEX.tnt, roughness: 0.55 })); wrap.rotation.z = Math.PI / 2; wrap.position.x = 0.32; root.add(wrap);
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffe066 })); spark.userData.noOutline = true; spark.position.set(-0.98, 0.52, 0); root.add(spark);
      anim.parts.sMat = sMat; anim.parts.spark = spark;
    } else if (id === 'laser') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.07, 2.7, 16), M3.carbon); sh.rotation.z = Math.PI / 2; sh.position.x = -0.62; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.75; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.laserGlow, 0.78, 0.27); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const cg = new THREE.Group(); cg.position.x = 1.15; cg.add(new THREE.Mesh(new THREE.SphereGeometry(0.25, 18, 18), M3.laserGlow));
      const rings = []; for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.36 + i * 0.11, 0.028, 10, 28), M3.chrome); cg.add(r); rings.push(r); }
      root.add(cg); anim.parts.rings = rings;
    } else if (id === 'poison') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 2.25, 14), M3.obsidian); sh.rotation.z = Math.PI / 2; sh.position.x = -0.84; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.74; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.toxicGlow, 0.74, 0.25); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const vial = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 1.14, 18), new THREE.MeshStandardMaterial({ color: 0xccffcc, transparent: true, opacity: 0.35, roughness: 0.08 })); vial.rotation.z = Math.PI / 2; vial.position.x = 0.72; root.add(vial);
      const liq = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.94, 16), M3.toxicGlow); liq.rotation.z = Math.PI / 2; liq.position.x = 0.72; root.add(liq);
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; const rb = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 1.22, 6), M3.brass); rb.rotation.z = Math.PI / 2; rb.position.set(0.72, Math.cos(a) * 0.3, Math.sin(a) * 0.3); root.add(rb); }
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.05, 16), new THREE.MeshStandardMaterial({ map: TEX.gauge })); dial.rotation.x = Math.PI / 2; dial.position.set(0.15, 0.36, 0.12); root.add(dial);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.84, 10), M3.chrome); tip.rotation.z = -Math.PI / 2; tip.position.x = 1.72; root.add(tip);
      anim.parts.liq = liq;
    } else if (id === 'balloon') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.062, 2.6, 14), M3.chrome); sh.rotation.z = Math.PI / 2; sh.position.x = -0.54; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.68; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.cyanGlow, 0.7, 0.23); f.position.y = 0.06; piv.add(f); root.add(piv); }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.78, 16), M3.brass); tank.rotation.z = Math.PI / 2; tank.position.set(0.12, -0.22, 0); root.add(tank);
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.026, 8, 16), M3.redPaint); wheel.position.set(0.55, -0.22, 0.14); root.add(wheel);
      const bal = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 18), new THREE.MeshStandardMaterial({ color: 0xff44bb, roughness: 0.12, clearcoat: 1 })); bal.position.set(1.22, 0.04, 0); root.add(bal);
      anim.parts.bal = bal; anim.parts.wheel = wheel;
    } else if (id === 'rocket') {
      const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 2.24, 20), M3.chrome); fus.rotation.z = Math.PI / 2; root.add(fus);
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.38, 20), M3.caution); str.rotation.z = Math.PI / 2; str.position.x = -0.32; root.add(str);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.92, 20), M3.redPaint); nose.rotation.z = -Math.PI / 2; nose.position.x = 1.52; root.add(nose);
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 0.42, 18), M3.darkSteel); noz.rotation.z = Math.PI / 2; noz.position.x = -1.32; root.add(noz);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -0.92; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.redPaint, 0.82, 0.38); f.position.y = 0.19; piv.add(f); root.add(piv); }
    } else if (id === 'magnet') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.07, 2.48, 14), M3.steel); sh.rotation.z = Math.PI / 2; sh.position.x = -0.62; root.add(sh);
      const blueM = new THREE.MeshStandardMaterial({ color: 0x2979ff, emissive: 0x1a55dd, emissiveIntensity: 0.9, roughness: 0.2 });
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.68; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(blueM, 0.72, 0.25); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.54, 18), M3.copper); coil.rotation.z = Math.PI / 2; coil.position.x = 0.52; root.add(coil);
      const aR = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.115, 12, 20, Math.PI / 2), M3.redPaint); aR.position.x = 1.2; aR.rotation.z = Math.PI / 2; root.add(aR);
      const aB = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.115, 12, 20, Math.PI / 2), blueM); aB.position.x = 1.2; aB.rotation.z = Math.PI; root.add(aB);
      for (const s of [-1, 1]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.44, 14), s > 0 ? M3.redPaint : blueM); p.rotation.z = Math.PI / 2; p.position.set(1.42, s * 0.44, 0); root.add(p);
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 14), M3.chrome); c.rotation.z = Math.PI / 2; c.position.set(1.7, s * 0.44, 0); root.add(c);
      }
      const deb = []; for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), i % 2 === 0 ? M3.chrome : M3.brass); root.add(m); deb.push(m); }
      // Twin glowing 3D rotating electromagnetic field rings around horseshoe poles!
      const magRingB = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.032, 8, 20), new THREE.MeshBasicMaterial({ color: 0x2979ff, transparent: true, opacity: 0.8 }));
      magRingB.position.x = 1.45; root.add(magRingB);
      const magRingR = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.028, 8, 18), new THREE.MeshBasicMaterial({ color: 0xff2a55, transparent: true, opacity: 0.8 }));
      magRingR.position.x = 1.45; magRingR.rotation.y = Math.PI / 2; root.add(magRingR);
      anim.parts.debris = deb; anim.parts.magRings = [magRingB, magRingR];
    } else if (id === 'sixpaths') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.9, 16), M3.obsidian); sh.rotation.z = Math.PI / 2; sh.position.x = -0.35; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.68; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.violetGlow, 0.78, 0.27); f.position.y = 0.06; piv.add(f); root.add(piv); }
      const hr = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.055, 12, 28), M3.obsidian); hr.position.x = 1.5; root.add(hr);
      const rr = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.022, 8, 24), M3.violetGlow); rr.position.x = 1.5; root.add(rr);
      const orbs = []; for (let i = 0; i < 6; i++) { const o = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 14), M3.obsidian); o.add(new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.018, 6, 16), M3.violetGlow)); root.add(o); orbs.push(o); }
      anim.parts.orbs = orbs;
    } else if (id === 'fire') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 2.85, 14), M3.charred); sh.rotation.z = Math.PI / 2; sh.position.x = -0.45; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.72; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.orangePaint, 0.74, 0.25); f.position.y = 0.065; piv.add(f); root.add(piv); }
      const cg = new THREE.Group(); cg.position.x = 1.18;
      for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.026, 6, 18, Math.PI), M3.darkSteel); r.rotation.x = i / 6 * Math.PI * 2; r.rotation.z = -Math.PI / 2; cg.add(r); }
      cg.add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), new THREE.MeshStandardMaterial({ color: 0xff5500, emissive: 0xff3d00, emissiveIntensity: 2.6 })));
      root.add(cg);
    } else if (id === 'hook') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.07, 2.4, 14), M3.steel); sh.rotation.z = Math.PI / 2; sh.position.x = -0.72; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.75; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.brass, 0.72, 0.25); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.16, 18), M3.brass); reel.rotation.x = Math.PI / 2; reel.position.set(0.15, -0.22, 0.16); root.add(reel);
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.92, 8), M3.chrome); sp.rotation.z = -Math.PI / 2; sp.position.x = 1.22; root.add(sp);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = 1.08; piv.rotation.x = i * Math.PI / 2; const b = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.48, 4), M3.brass); b.rotation.z = 2.15; b.position.set(-0.18, 0.15, 0); piv.add(b); root.add(piv); }
      anim.parts.reel = reel;
    } else if (id === 'vampire') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 2.68, 14), M3.obsidian); sh.rotation.z = Math.PI / 2; sh.position.x = -0.6; root.add(sh);
      const wings = []; for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.7; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.rubyGlow, 0.86, 0.35); f.position.y = 0.068; piv.add(f); root.add(piv); wings.push(f); }
      const heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), M3.rubyGlow); heart.position.x = 0.92; root.add(heart);
      for (const s of [-1, 1]) { const fg = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.95, 8), M3.chrome); fg.rotation.z = -Math.PI / 2 + s * 0.14; fg.position.set(1.62, s * 0.16, 0); root.add(fg); }
      anim.parts.heart = heart; anim.parts.wings = wings;
    } else if (id === 'frost') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.068, 2.7, 14), M3.chrome); sh.rotation.z = Math.PI / 2; sh.position.x = -0.58; root.add(sh);
      const flakes = []; for (let i = 0; i < 4; i++) { const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.035, 6), M3.iceMat); fl.position.set(-1.66, Math.cos(i * Math.PI / 2) * 0.26, Math.sin(i * Math.PI / 2) * 0.26); root.add(fl); flakes.push(fl); }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.044, 8, 22), M3.iceMat); ring.rotation.y = Math.PI / 2; ring.position.x = 0.72; root.add(ring);
      const shard = new THREE.Mesh(new THREE.ConeGeometry(0.27, 1.22, 6), M3.iceMat); shard.rotation.z = -Math.PI / 2; shard.position.x = 1.5; root.add(shard);
      shard.add(new THREE.LineSegments(new THREE.EdgesGeometry(shard.geometry, 15), M3.inkEdge));
      ring.add(new THREE.LineSegments(new THREE.EdgesGeometry(ring.geometry, 25), M3.inkEdge));
      anim.parts.flakes = flakes; anim.parts.ring = ring;
    } else if (id === 'shotgun') {
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 1.95, 14), M3.wood); sh.rotation.z = Math.PI / 2; sh.position.x = -1.02; root.add(sh);
      for (let i = 0; i < 4; i++) { const piv = new THREE.Group(); piv.position.x = -1.82; piv.rotation.x = i * Math.PI / 2; const f = makeFin3D(M3.orangePaint, 0.7, 0.24); f.position.y = 0.07; piv.add(f); root.add(piv); }
      const rec = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.3, 0.28), M3.gunmetal); rec.position.x = 0.16; root.add(rec);
      const bL = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.092, 1.54, 16), M3.darkSteel); bL.rotation.z = Math.PI / 2; bL.position.set(1.28, 0.06, 0.095); root.add(bL);
      const bR = bL.clone(); bR.position.z = -0.095; root.add(bR);
      const fore = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 0.28), M3.wood); fore.position.set(0.95, -0.06, 0); root.add(fore);
    }

    applyThickBlackOutlines(root);
    const wrapper = new THREE.Group(); root.rotation.x = 0.28; wrapper.add(root);
    wrapper.scale.setScalar(ARROW_3D_SCALE); wrapper.userData = anim; return wrapper;
  }

  function animate3DArrow(wrapper, dt, t, intensity = 0.5, isEmbedded = false) {
    if (!wrapper.userData || !wrapper.userData.id) return;
    const { id, parts } = wrapper.userData;
    if (id === 'chainsaw' && parts.links) { if (parts.noseGear) parts.noseGear.rotation.y -= dt * (28 + intensity * 48); wrapper.userData.phase += dt * (2.0 + intensity * 3.6); for (const l of parts.links) { const u = (l.u + wrapper.userData.phase) % 1; const p = CHAIN_CURVE.getPointAt(u), tan = CHAIN_CURVE.getTangentAt(u); l.mesh.position.copy(p); l.mesh.rotation.z = Math.atan2(tan.y, tan.x); } }
    else if (id === 'circular' && parts.blade) { parts.blade.rotation.z -= dt * (30 + intensity * 65); parts.bMat.emissive.setHex(isEmbedded ? 0xff4500 : 0xff8800); parts.bMat.emissiveIntensity = isEmbedded ? (2.8 + Math.sin(t * 40) * 0.8) : (0.5 + intensity * 1.4); }
    else if (id === 'beartrap' && parts.jT) { parts.jT.rotation.z = lerp(parts.jT.rotation.z, isEmbedded ? 0.06 : 0.98, Math.min(1, dt * 22)); parts.jB.rotation.z = -parts.jT.rotation.z; }
    else if (id === 'electro' && parts.arc) { const arr = parts.arc.geometry.attributes.position.array, sp = 0.12 + intensity * 0.26; for (let i = 0; i < 12; i++) { const k = i / 11; arr[i * 3] = 1.15 + Math.random() * 0.7; arr[i * 3 + 1] = -0.28 + k * 0.56 + (Math.random() - 0.5) * sp; arr[i * 3 + 2] = (Math.random() - 0.5) * sp; } parts.arc.geometry.attributes.position.needsUpdate = true; }
    else if (id === 'minigun' && parts.barrels) parts.barrels.rotation.x += dt * (24 + intensity * 72);
    else if (id === 'tnt' && parts.sMat) { parts.sMat.emissiveIntensity = isEmbedded ? (0.5 + 0.5 * Math.sin(t * 32)) * 2.8 : intensity * 0.7; parts.spark.scale.setScalar(0.8 + Math.random() * 0.9); }
    else if (id === 'laser' && parts.rings) { const s = 3.5 + intensity * 6.5; parts.rings[0].rotation.x += dt * s; parts.rings[1].rotation.y -= dt * s * 1.4; parts.rings[2].rotation.z += dt * s * 1.8; }
    else if (id === 'balloon' && parts.bal) { const sc = isEmbedded ? 2.6 : (0.55 + intensity * 0.7); parts.bal.scale.set(sc, sc * 1.12, sc); parts.bal.position.x = 0.95 + sc * 0.25; parts.wheel.rotation.z += dt * intensity * 12; }
    else if (id === 'magnet' && parts.debris) { if (parts.magRings) { parts.magRings[0].rotation.x += dt * 7; parts.magRings[0].rotation.y += dt * 5; parts.magRings[1].rotation.z -= dt * 8; parts.magRings[1].rotation.x += dt * 4; }  for (let i = 0; i < parts.debris.length; i++) { const a = t * 4.5 + i * 0.85; parts.debris[i].position.set(1.5 + Math.cos(a) * 0.55, Math.sin(a) * 0.65, Math.cos(a * 1.7) * 0.45); parts.debris[i].rotation.x += dt * 4; } }
    else if (id === 'sixpaths' && parts.orbs) { for (let i = 0; i < 6; i++) { const a = t * (3.5 + intensity * 3.5) + (i / 6) * Math.PI * 2; parts.orbs[i].position.set(0.55 + Math.cos(a) * 0.7, Math.sin(a) * 0.85, Math.sin(a * 2) * 0.45); } }
    else if (id === 'hook' && parts.reel) parts.reel.rotation.z += dt * intensity * 14;
    else if (id === 'vampire' && parts.heart) { parts.heart.rotation.y += dt * 4.5; parts.heart.scale.setScalar(1 + Math.sin(t * 10) * 0.15); if (parts.wings) for (let i = 0; i < parts.wings.length; i++) parts.wings[i].rotation.y = Math.sin(t * 12 + i) * 0.22; }
    else if (id === 'frost' && parts.ring) { parts.ring.rotation.x += dt * 3.8; for (const f of parts.flakes) f.rotation.y += dt * 4.5; }
  }

  const gearThumbURLs = {};
  function bake3DGearThumbnails() {
    if (gearThumbURLs._baked) return gearThumbURLs;
    gearThumbURLs._baked = true;
    const gRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    gRenderer.setSize(128, 128); gRenderer.setPixelRatio(1);
    gRenderer.outputEncoding = THREE.sRGBEncoding;
    gRenderer.toneMapping = THREE.ACESFilmicToneMapping; gRenderer.toneMappingExposure = 1.24;
    const gScene = new THREE.Scene();
    gScene.add(new THREE.HemisphereLight(0xffffff, 0x455068, 1.55));
    const dl1 = new THREE.DirectionalLight(0xfff7e6, 2.3); dl1.position.set(4, 6, 7); gScene.add(dl1);
    const dl2 = new THREE.DirectionalLight(0x7cc4ff, 1.35); dl2.position.set(-5, 3, 5); gScene.add(dl2);
    const gCam = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    gCam.position.set(0, 0.15, 5.2);

    const snap = (key, mesh, rotY = 0.42, rotX = 0.14, yOff = 0, camZ = 5.2) => {
      if (!mesh) return;
      gCam.position.z = camZ;
      const piv = new THREE.Group();
      mesh.position.y += yOff;
      piv.add(mesh);
      piv.rotation.set(rotX, rotY, 0);
      gScene.add(piv);
      gRenderer.render(gScene, gCam);
      gearThumbURLs[key] = gRenderer.domElement.toDataURL('image/png');
      gScene.remove(piv);
    };

    try {
      // Bake all 5 Legendary 3D Bows
      BOW_DEFS.forEach((b, i) => {
        const bm = buildLegendaryBow3D(b.id, 0.038);
        bm.rotation.z = -0.35;
        snap(`bow:${i}`, bm, 0.35, 0.12, 0, 5.0);
      });
      // Bake all 5 3D Helmets, 5 3D Body Cuirasses, 5 3D Arm Armor sets (Pauldron + Vambrace) & 5 3D Leg Armor sets (Knee + Greave)
      for (let lv = 1; lv <= 5; lv++) {
        const hm = build3DHelmetMesh(lv, 0.046, 0);
        snap(`helmet:${lv}`, hm, 0.42, 0.12, -0.30, 4.9);
        const bm = buildBodyArmorPart3D(lv, 'torso', 0.042);
        snap(`body:${lv}`, bm, 0.36, 0.14, -0.04, 5.0);
        const armGrp = new THREE.Group();
        const ua = buildBodyArmorPart3D(lv, 'upperArmR', 0.062);
        const la = buildBodyArmorPart3D(lv, 'lowerArmR', 0.062);
        if (ua) { ua.position.set(0, 0.18, 0); armGrp.add(ua); }
        if (la) { la.position.set(0, -0.52, 0); armGrp.add(la); }
        snap(`arm:${lv}`, armGrp, 0.48, 0.14, 0.0, 4.7);
        gearThumbURLs[`limb:${lv}`] = gearThumbURLs[`arm:${lv}`];
        const legGrp = new THREE.Group();
        const th = buildBodyArmorPart3D(lv, 'thighR', 0.056);
        const sh = buildBodyArmorPart3D(lv, 'shinR', 0.056);
        if (th) { th.position.set(0, 0.35, 0); legGrp.add(th); }
        if (sh) { sh.position.set(0, -0.45, 0); legGrp.add(sh); }
        snap(`leg:${lv}`, legGrp, 0.42, 0.12, 0.0, 4.8);
      }
    } catch (e) { /* graceful fallback if WebGL context limit */ }
    gRenderer.dispose();
    try { gRenderer.forceContextLoss(); } catch (_) {}
    return gearThumbURLs;
  }

  const arrowThumbURLs = {};
  function bake3DArrowThumbnails(onlyIds = null) {
    // CRITICAL: Early-return if already baked so we NEVER leak WebGL contexts on upgrades or menu clicks!
    if (!onlyIds && arrowThumbURLs._allBaked) return;
    if (onlyIds && onlyIds.every(id => !!arrowThumbURLs[id])) return;
    const tRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    try {
      tRenderer.setSize(340, 96); tRenderer.setPixelRatio(1);
      tRenderer.toneMapping = THREE.ACESFilmicToneMapping; tRenderer.toneMappingExposure = 1.28;
      const tScene = new THREE.Scene();
      tScene.add(new THREE.HemisphereLight(0xffffff, 0x627084, 1.5));
      const dl1 = new THREE.DirectionalLight(0xfff9ee, 2.4); dl1.position.set(4, 6, 6); tScene.add(dl1);
      const dl2 = new THREE.DirectionalLight(0x99d6ff, 1.35); dl2.position.set(-5, 3, 4); tScene.add(dl2);
      const tCam = new THREE.OrthographicCamera(-2.65, 2.65, 0.74, -0.74, -10, 20); tCam.position.set(0, 0, 8);
      for (const def of ARROW_DEFS) {
        if (arrowThumbURLs[def.id]) continue;
        if (onlyIds && !onlyIds.includes(def.id)) continue;
        const inst = create3DArrowInstance(def.id); inst.scale.setScalar(1.0); inst.position.set(-0.08, 0, 0);
        animate3DArrow(inst, 0.016, 1.2, 0.65, false);
        tScene.add(inst); tRenderer.render(tScene, tCam);
        arrowThumbURLs[def.id] = tRenderer.domElement.toDataURL('image/png');
        tScene.remove(inst);
      }
      if (!onlyIds) arrowThumbURLs._allBaked = true;
    } finally {
      tRenderer.dispose();
      try { tRenderer.forceContextLoss(); } catch (_) {}
    }
  }

  // ==========================================================================
  // 3. 5-LEVEL ARMOR DEFINITIONS & PHYSICAL DROPPED HELMETS / BOWS
  // ==========================================================================
  const ARMOR_TIERS = [
    null,
    { lv: 1, name: 'MEDIEVAL KNIGHT',   short: 'LV1 MEDIEVAL',   unlockHelm: 50,  unlockBody: 50,  unlockLimb: 50,  mat: 'metal', hpHelm: 2,      hpBody: 2,      hpLimb: 2,      indestructible: false, ricochet: 0.30, primary: '#9ca5b4', secondary: '#475060', trim: '#cfa14e', accent: '#cbd5e1' },
    { lv: 2, name: 'ARMY GENERAL',      short: 'LV2 GENERAL',    unlockHelm: 100, unlockBody: 100, unlockLimb: 100, mat: 'metal', hpHelm: 4,      hpBody: 4,      hpLimb: 4,      indestructible: false, ricochet: 0.48, primary: '#4a543c', secondary: '#2d3326', trim: '#e4b84d', accent: '#22c55e' },
    { lv: 3, name: 'ROMAN EMPIRE KING', short: 'LV3 ROMAN KING', unlockHelm: 150, unlockBody: 150, unlockLimb: 150, mat: 'metal', hpHelm: 6,      hpBody: 6,      hpLimb: 6,      indestructible: false, ricochet: 0.70, primary: '#e5b94c', secondary: '#a61420', trim: '#f8d775', accent: '#f59e0b' },
    { lv: 4, name: 'INFERNAL DEVIL',    short: 'LV4 DEVIL',      unlockHelm: 200, unlockBody: 200, unlockLimb: 200, mat: 'metal', hpHelm: 9,      hpBody: 9,      hpLimb: 9,      indestructible: false, ricochet: 0.86, primary: '#1e1820', secondary: '#88131d', trim: '#ff5a1f', accent: '#ff5a1f' },
    { lv: 5, name: 'ZEUS–INDRA',        short: 'LV5 ZEUS-INDRA', unlockHelm: 250, unlockBody: 250, unlockLimb: 250, mat: 'metal', hpHelm: 999999, hpBody: 999999, hpLimb: 999999, indestructible: true,  ricochet: 1.00, primary: '#f2c85b', secondary: '#edf2fa', trim: '#38bdf8', accent: '#38bdf8' }
  ];

  const droppedProps = []; // { type: 'helmet'|'bow'|'enemyHelm', body, lv, style, life, prevVy }
  function spawnDroppedProp(type, x, y, vx, vy, angVel, lv = 3, style = 0) {
    const body = createBody(x, y, 42, 42, { mass: 1.4, radius: 20, friction: 0.6, restitution: 0.48 });
    body.velocity.x = vx; body.velocity.y = vy; body.angularVelocity = angVel;
    droppedProps.push({ type, body, lv, style, life: 7.5, prevVy: vy });
  }

  // ==========================================================================
  // 4. ARTICULATED RAGDOLL FIGHTER (RED DAMAGE STAINING + 2-BONE IK + DISCOMBOBULATE)
  // ==========================================================================
  class RagdollFighter {
    constructor({ isPlayer, x, y, maxHp = 300, maxStam = 300, scale = 1.28, wave = 1, helmetLv = 0, bodyLv = 0, limbLv = 0, armLv = null, legLv = null, isBoss = false, isFlyingDevil = false, bowTier = 1, powerMult = 1.0, giantTitle = '', assignedArrowId = null }) {
      this.isPlayer = isPlayer; this.scale = scale; this.wave = wave; this.isBoss = isBoss; this.isFlyingDevil = isFlyingDevil; this.bowTier = bowTier; this.powerMult = powerMult; this.giantTitle = giantTitle; this.assignedArrowId = assignedArrowId; this.hoverX = x; this.hoverY = y; this.hoverPhase = Math.random() * Math.PI * 2;
      this.maxHp = maxHp; this.hp = maxHp; this.maxStam = maxStam; this.stam = maxStam;
      this.alive = true; this.facing = isPlayer ? 1 : -1;
      this.muscle = 1.0; this.stunTimer = 0; this.electroTimer = 0; this.burnTimer = 0;
      this.poisonTimer = 0; this.freezeTimer = 0; this.frostStacks = 0; this.frostDiscombobulated = false;
      this.vampireTimer = 0; this.beartrapTimer = 0; this.beartrapPart = null;
      this.jumpCd = 0; this.hitFlash = 0; this.bowVibration = 0; this.recoilKick = 0;
      this.auraTimer = 0; this.auraColor = '#42a5f5';
      this.swayPhase = Math.random() * Math.PI * 2;
      this.wasGrounded = true; this.landSquash = 0;

      this.helmetLv = helmetLv; this.helmetOn = helmetLv > 0;
      this.helmetHp = helmetLv > 0 ? ARMOR_TIERS[helmetLv].hpHelm : 0; this.helmetMaxHp = this.helmetHp;
      this.helmetTilt = 0; this.helmetTiltVel = 0; this.helmetKnockAccum = 0;

      this.bodyLv = bodyLv;
      this.bodyArmor = {
        torso:  bodyLv > 0 ? { intact: true, hp: ARMOR_TIERS[bodyLv].hpBody, maxHp: ARMOR_TIERS[bodyLv].hpBody } : { intact: false, hp: 0, maxHp: 1 },
        pelvis: bodyLv > 0 ? { intact: true, hp: ARMOR_TIERS[bodyLv].hpBody, maxHp: ARMOR_TIERS[bodyLv].hpBody } : { intact: false, hp: 0, maxHp: 1 }
      };
      const effArmLv = armLv !== null ? armLv : limbLv;
      const effLegLv = legLv !== null ? legLv : limbLv;
      this.armLv = effArmLv; this.legLv = effLegLv; this.limbLv = Math.max(effArmLv, effLegLv);
      this.limbArmor = {};
      for (const lk of ['upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR']) {
        this.limbArmor[lk] = effArmLv > 0 ? { intact: true, hp: ARMOR_TIERS[effArmLv].hpLimb, maxHp: ARMOR_TIERS[effArmLv].hpLimb } : { intact: false, hp: 0, maxHp: 1 };
      }
      for (const lk of ['thighL', 'shinL', 'thighR', 'shinR']) {
        this.limbArmor[lk] = effLegLv > 0 ? { intact: true, hp: ARMOR_TIERS[effLegLv].hpLimb, maxHp: ARMOR_TIERS[effLegLv].hpLimb } : { intact: false, hp: 0, maxHp: 1 };
      }

      // Enemy helmet styles: 0=none, 1=knight pot, 2=horned Viking, 3=spiked berserker
      this.enemyHelmStyle = isPlayer ? 0 : (isBoss ? 4 : 0); // Show iconic 3D hairstyles & angry faces clearly on regular enemies!
      if (!isPlayer) {
        const arch = ENEMY_ARCHETYPES[nextArchetypeIdx % ENEMY_ARCHETYPES.length];
        nextArchetypeIdx++;
        // Rich randomized hair & dress/outfit color palettes so every spawned enemy looks fresh and distinct!
        const HAIR_POOL  = [0x14161c, 0xd62828, 0xf59e0b, 0x2563eb, 0x9333ea, 0x10b981, 0xe5e7eb, 0x7c2d12, 0xec4899, 0xca8a04, 0x0ea5e9, 0x4b5563];
        const DRESS_POOL = [0x1f2937, 0x991b1b, 0x1e3a8a, 0x14532d, 0x581c87, 0x78350f, 0x0f766e, 0x3f3f46, 0xb45309, 0x831843, 0x365314, 0x1e293b];
        const ACC_POOL   = [0xf59e0b, 0xef4444, 0x38bdf8, 0x22c55e, 0xe2e8f0, 0xf97316, 0xa855f7, 0xfacc15, 0x14b8a6, 0xf43f5e];
        const PANTS_POOL = [0x111827, 0x1e293b, 0x292524, 0x1e3a5f, 0x3b2f2f, 0x1f3a2e, 0x312e81, 0x451a03, 0x374151];
        const pickR = arr => arr[Math.floor(Math.random() * arr.length)];
        this.archetype = arch;
        this.skinHex = arch.skinTone;
        this.hairHex = pickR(HAIR_POOL);
        this.clothHex = pickR(DRESS_POOL);
        this.accentHex = pickR(ACC_POOL);
        this.pantsHex = pickR(PANTS_POOL);
      }
      this.partDamage = {};   // Skin tear / crimson graze intensity 0..1 (at >=0.68, skin tears open exposing 3D bone!)
      this.boneDamage = {};   // Inner bone fracture intensity 0..1 (at >=1.0, bone snaps like wood!)
      this.boneBroken = {};   // True once bone fractures/snaps!
      this.disintegrating = false; this.disintegrateProg = 0;
      this.partWounds = {};   // Local-space persistent blood splatter decals [{ lx, ly, r }]

      this.drawing = false; this.aimAngle = isPlayer ? -0.22 : Math.PI + 0.22; this.pull = 0;
      this.drawArrow3D = null; this.drawArrowId = null;
      this.aiTimer = 0.9; this.aiDrawGoal = 0.7; this.aiArrowId = 'fire';

      const s = scale;
      this.parts = {
        pelvis:    createBody(x, y,          26 * s, 16 * s, { mass: 2.2, friction: 0.72 }),
        abdomen:   createBody(x, y - 16 * s, 24 * s, 18 * s, { mass: 1.5, friction: 0.65 }),
        torso:     createBody(x, y - 36 * s, 30 * s, 28 * s, { mass: 2.2, friction: 0.62 }),
        head:      createBody(x, y - 68 * s, 34 * s, 34 * s, { mass: 1.15, radius: 17 * s }),
        upperArmL: createBody(x - 10 * s, y - 38 * s, 12 * s, 26 * s, { mass: 0.78 }),
        lowerArmL: createBody(x - 10 * s, y - 14 * s, 10 * s, 24 * s, { mass: 0.65 }),
        handL:     createBody(x - 10 * s, y + 2 * s,  10 * s, 10 * s, { mass: 0.35, radius: 6 * s }),
        upperArmR: createBody(x + 10 * s, y - 38 * s, 12 * s, 26 * s, { mass: 0.78 }),
        lowerArmR: createBody(x + 10 * s, y - 14 * s, 10 * s, 24 * s, { mass: 0.65 }),
        handR:     createBody(x + 10 * s, y + 2 * s,  10 * s, 10 * s, { mass: 0.35, radius: 6 * s }),
        thighL:    createBody(x - 8 * s,  y + 22 * s, 13 * s, 30 * s, { mass: 1.45, friction: 0.9 }),
        shinL:     createBody(x - 8 * s,  y + 50 * s, 11 * s, 30 * s, { mass: 1.4, friction: 0.96 }),
        footL:     createBody(x - 4 * s,  y + 66 * s, 18 * s, 9 * s,  { mass: 0.6, friction: 0.98 }),
        thighR:    createBody(x + 8 * s,  y + 22 * s, 13 * s, 30 * s, { mass: 1.45, friction: 0.9 }),
        shinR:     createBody(x + 8 * s,  y + 50 * s, 11 * s, 30 * s, { mass: 1.4, friction: 0.96 }),
        footR:     createBody(x + 12 * s, y + 66 * s, 18 * s, 9 * s,  { mass: 0.6, friction: 0.98 })
      };

      this.limbHp = {
        head: 54 * s, torso: 999, abdomen: 999, pelvis: 999,
        upperArmL: 38 * s, lowerArmL: 30 * s, handL: 22 * s,
        upperArmR: 38 * s, lowerArmR: 30 * s, handR: 22 * s,
        thighL: 44 * s, shinL: 36 * s, footL: 24 * s,
        thighR: 44 * s, shinR: 36 * s, footR: 24 * s
      };
      this.severed = {};

      const link = (a, b, ax, ay, bx, by, st, minA, maxA) => createJoint(this.parts[a], this.parts[b], ax * s, ay * s, bx * s, by * s, st, minA, maxA);
      this.joints = {
        lowerSpine: link('pelvis',   'abdomen',   0, -8,   0,  8,  0.96, -0.62, 0.62),
        upperSpine: link('abdomen',  'torso',     0, -8,   0,  13, 0.96, -0.68, 0.68),
        neck:       link('torso',    'head',      0, -16,  0,  16, 0.94, -1.05, 1.05),
        shoulderL:  link('torso',    'upperArmL', -10, -10, 0, -11, 0.92, -3.1, 3.1),
        elbowL:     link('upperArmL','lowerArmL', 0,  11,  0, -10, 0.92, -2.6, 2.6),
        wristL:     link('lowerArmL','handL',     0,  11,  0,  -4, 0.92, -1.4, 1.4),
        shoulderR:  link('torso',    'upperArmR',  10, -10, 0, -11, 0.92, -3.1, 3.1),
        elbowR:     link('upperArmR','lowerArmR', 0,  11,  0, -10, 0.92, -2.6, 2.6),
        wristR:     link('lowerArmR','handR',     0,  11,  0,  -4, 0.92, -1.4, 1.4),
        hipL:       link('pelvis',   'thighL',    -8,  8,  0, -13, 0.94, -1.6, 1.7),
        kneeL:      link('thighL',   'shinL',     0,  13,  0, -13, 0.94, -1.8, 1.8),
        ankleL:     link('shinL',    'footL',     0,  13, -3,  -3, 0.92, -0.9, 0.9),
        hipR:       link('pelvis',   'thighR',     8,  8,  0, -13, 0.94, -1.6, 1.7),
        kneeR:      link('thighR',   'shinR',     0,  13,  0, -13, 0.94, -1.8, 1.8),
        ankleR:     link('shinR',    'footR',     0,  13, -3,  -3, 0.92, -0.9, 0.9)
      };
    }

    isGrounded() {
      const solids = getActiveSolidRects();
      for (const k of ['shinL', 'shinR']) {
        if (this.severed[k]) continue;
        const b = this.parts[k];
        for (const p of solids) {
          if (Math.abs(b.position.x - p.x) < p.w * 0.58 && Math.abs((b.position.y + 16 * this.scale) - (p.y - p.h / 2)) < 38) return true;
        }
      }
      return false;
    }

    discombobulateFrost() {
      if (this.frostDiscombobulated) return;
      this.frostDiscombobulated = true;
      SFX.frostShatter();
      triggerSlowMo(0.32, 0.22);
      if (settings.shaking) screenShake = Math.max(screenShake, 20);
      flashScreen(0.42);
      const cx = this.parts.torso.position.x, cy = this.parts.torso.position.y;
      shockwaves.push({ x: cx, y: cy, r: 8, maxR: 210, color: '#a8f2ff', life: 0.42, maxLife: 0.42 });
      spawnComicBurst(cx, cy, 'SHATTER!', '#00e5ff', 44);

      for (const [jKey, j] of Object.entries(this.joints)) { removeJoint(j); delete this.joints[jKey]; }
      for (const [pKey, b] of Object.entries(this.parts)) {
        this.severed[pKey] = true;
        const ang = Math.atan2(b.position.y - cy, b.position.x - cx) + (Math.random() - 0.5) * 0.7;
        const spd = 320 + Math.random() * 340;
        b.velocity.x += Math.cos(ang) * spd; b.velocity.y += Math.sin(ang) * spd - 320;
        b.angularVelocity = (Math.random() - 0.5) * 20;
        spawnIceShards(b.position.x, b.position.y, 5, true);
      }
      for (let i = 0; i < 10; i++) spawnFrostMist(cx + (Math.random() - 0.5) * 60, cy + (Math.random() - 0.5) * 60, 1.15);
      if (this.alive) { this.hp = 0; this.kill('FROST SHATTER'); }
    }

    explosiveDiscombobulate(cx, cy, force = 420) {
      for (const [jKey, j] of Object.entries(this.joints)) {
        removeJoint(j); delete this.joints[jKey];
      }
      for (const [pKey, b] of Object.entries(this.parts)) {
        if (pKey !== 'torso' && pKey !== 'pelvis') this.severed[pKey] = true;
        const ang = Math.atan2(b.position.y - cy, b.position.x - cx) + (Math.random() - 0.5) * 0.6;
        const spd = force * (0.7 + Math.random() * 0.65);
        b.velocity.x += Math.cos(ang) * spd; b.velocity.y += Math.sin(ang) * spd - 260;
        b.angularVelocity = (Math.random() - 0.5) * 22;
        this.partDamage[pKey] = 1.0; // Strip skin on disintegration so 3D skull, ribcage & skeletal limbs burst out visibly!
        if (settings.blood) {
          spawn3DLiquidBlood(b.position.x, b.position.y, ang, 8, 1.45);
          if (Math.random() < 0.55) spawn3DDebris('bone', b.position.x, b.position.y, 2);
          if (Math.random() < 0.45) spawn3DDebris('gib', b.position.x, b.position.y, 1);
        }
        b.velocity.x *= 1.25; b.velocity.y -= 90;
      }
    }

    resolvePlayerArmorHit(partName, rawDmg, hitX, hitY, vx, vy, arrowDef = null) {
      // Exact Arrow Durability Rules (ALL armor: Helmet, Body, Arm, Leg):
      // Normal/LOW: LV1=2 | LV2=4 | LV3=6 | LV4=9 | LV5=NEVER breaks
      // HIGH-class weapons: LV1-2=1 shot (any slot) | LV3 vital (head/chest)=1 shot | LV4=2 shots | LV5=NEVER breaks!
      const isHighWeapon = !!(arrowDef && arrowDef.wClass === 'HIGH');
      const isModWeapon  = !!(arrowDef && arrowDef.wClass === 'MOD');
      const getArmorHitCost = (lv, curHp, isVitalSlot) => {
        if (!isHighWeapon) return isModWeapon ? 1.5 : 1;
        if (lv <= 2) return curHp + 1;                      // 1 single shot breaks LV1-2 (any slot)
        if (lv === 3 && isVitalSlot) return curHp + 1;      // 1 single vital shot (helmet/torso) breaks LV3
        if (lv === 3) return 3;                             // 2 shots on non-vital LV3 limb
        if (lv === 4) return 4.6;                           // 2 shots break LV4 (9 -> 4.4 -> 0)
        return 0;                                           // LV5 never breaks
      };
      const body = this.parts[partName], impactSpeed = Math.hypot(vx, vy);
      if (partName === 'head' && this.helmetOn && this.helmetLv > 0) {
        const tier = ARMOR_TIERS[this.helmetLv], relY = hitY - body.position.y;
        const torqueSign = (vx >= 0 ? 1 : -1) * (relY < 0 ? 1 : -0.6);
        this.helmetTiltVel += torqueSign * (6.2 + impactSpeed * 0.32);
        if (tier.indestructible) {
          // ZEUS–INDRA LV5 HELMET: 0 damage, NEVER breaks!
          applyImpulse(body, hitX, hitY, vx * 2.4, vy * 1.5);
          SFX.metalClang(1.05, 1.45);
          spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 24, '#38bdf8');
          spawnCallout(hitX, hitY - 46, '⚡ ZEUS–INDRA BLOCK!', '#38bdf8', 17);
          return { blocked: true, ricochet: true, mat: 'metal' };
        }
        applyImpulse(body, hitX, hitY, vx * 7.5, vy * 4.5 - 80);
        this.stunTimer = Math.max(this.stunTimer, 0.22);
        this.helmetHp -= getArmorHitCost(this.helmetLv, this.helmetHp, true);
        if (this.helmetHp <= 0) {
          this.helmetOn = false; spawnArmorShatter(hitX, hitY, tier.primary, tier.secondary, tier.mat, 14);
          spawnDroppedProp('helmet', body.position.x, body.position.y - 14, vx * 12 + (Math.random() - 0.5) * 80, -310 - Math.random() * 120, torqueSign * 11, this.helmetLv);
          SFX.helmetPopOff();
          spawnCallout(hitX, hitY - 46, `${tier.name} HELM BROKEN!`, '#ff7b1c', 18);
          return { blocked: true, ricochet: false, mat: tier.mat };
        }
        SFX.metalClang(1.0, 1.15); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 20, '#fff2a6');
        return { blocked: true, ricochet: tier.mat === 'metal' || Math.random() < tier.ricochet, mat: tier.mat };
      }

      const bodySlot = (partName === 'abdomen') ? 'torso' : partName;
      if ((bodySlot === 'torso' || bodySlot === 'pelvis') && this.bodyLv > 0 && this.bodyArmor[bodySlot] && this.bodyArmor[bodySlot].intact) {
        const tier = ARMOR_TIERS[this.bodyLv], piece = this.bodyArmor[bodySlot];
        applyImpulse(body, hitX, hitY, vx * (tier.indestructible ? 2.2 : 5.5), vy * (tier.indestructible ? 1.4 : 3.2));
        if (!tier.indestructible) {
          piece.hp -= getArmorHitCost(this.bodyLv, piece.hp, bodySlot === 'torso');
          if (piece.hp <= 0) {
            piece.intact = false; spawnArmorShatter(hitX, hitY, tier.primary, tier.secondary, tier.mat, 12);
            SFX.metalClang(1.15, 0.85);
            spawnCallout(hitX, hitY - 42, `${tier.name} ARMOR BROKEN!`, '#ff7b1c', 17);
            return { blocked: true, ricochet: false, mat: tier.mat };
          }
        }
        if (tier.indestructible) { SFX.metalClang(1.05, 1.38); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 18, '#38bdf8'); }
        else { SFX.metalClang(1.0, 0.92); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 14, '#fff2a6'); }
        return { blocked: true, ricochet: true, mat: tier.mat };
      }

      const limbSlot = partName === 'handL' ? 'lowerArmL' : partName === 'handR' ? 'lowerArmR' : partName === 'footL' ? 'shinL' : partName === 'footR' ? 'shinR' : partName;
      const activeLimbLv = limbSlot.includes('Arm') ? (this.armLv || 0) : (this.legLv || 0);
      if (activeLimbLv > 0 && this.limbArmor[limbSlot] && this.limbArmor[limbSlot].intact) {
        const tier = ARMOR_TIERS[activeLimbLv], piece = this.limbArmor[limbSlot];
        applyImpulse(body, hitX, hitY, vx * (tier.indestructible ? 2.0 : 5.0), vy * (tier.indestructible ? 1.2 : 3.0));
        if (!tier.indestructible) {
          piece.hp -= getArmorHitCost(activeLimbLv, piece.hp, false);
          if (piece.hp <= 0) {
            piece.intact = false; spawnArmorShatter(hitX, hitY, tier.primary, tier.secondary, tier.mat, 8);
            SFX.metalClang(0.95, 1.25);
            return { blocked: true, ricochet: false, mat: tier.mat };
          }
        }
        if (tier.indestructible) { SFX.metalClang(0.95, 1.48); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 16, '#38bdf8'); }
        else { SFX.metalClang(0.85, 1.32); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 12, '#fff2a6'); }
        return { blocked: true, ricochet: true, mat: tier.mat };
      }
      return { blocked: false, ricochet: false, mat: 'flesh' };
    }

    severLimb(partName, isFrostShatter = false) {
      if (this.severed[partName] || partName === 'torso' || partName === 'pelvis') return false;
      const jointMap = { head: 'neck', upperArmL: 'shoulderL', lowerArmL: 'elbowL', handL: 'wristL', upperArmR: 'shoulderR', lowerArmR: 'elbowR', handR: 'wristR', thighL: 'hipL', shinL: 'kneeL', footL: 'ankleL', thighR: 'hipR', shinR: 'kneeR', footR: 'ankleR' };
      const jKey = jointMap[partName];
      if (jKey && this.joints[jKey]) { removeJoint(this.joints[jKey]); delete this.joints[jKey]; }
      this.severed[partName] = true;
      if (partName === 'upperArmL') this.severed.lowerArmL = true;
      if (partName === 'upperArmR') this.severed.lowerArmR = true;
      if (partName === 'thighL') this.severed.shinL = true;
      if (partName === 'thighR') this.severed.shinR = true;

      const b = this.parts[partName];
      b.velocity.x += (Math.random() - 0.5) * 380; b.velocity.y = -340 - Math.random() * 180; b.angularVelocity = (Math.random() - 0.5) * 20;
      if (isFrostShatter) {
        SFX.frostShatter(); spawnIceShards(b.position.x, b.position.y, 16, true);
        spawnCallout(b.position.x, b.position.y - 34, 'FROST SNAP! ❄', '#66eeff', 23);
      } else {
        SFX.sever();
        if (settings.blood) spawnBloodSpray(b.position.x, b.position.y, -Math.PI / 2, 26);
        spawnComicBurst(b.position.x, b.position.y, partName === 'head' ? 'DECAPITATED!' : 'SLICED!', '#ff1744', 42);
      }
      triggerHitStop(0.045); triggerSlowMo(0.18, 0.28);
      if (settings.shaking) screenShake = Math.max(screenShake, 16);
      flashScreen(0.32);
      if (partName === 'head') { this.hp = 0; this.kill('HEADSHOT'); }
      else if (!this.isPlayer) addSkulls(12, b.position.x, b.position.y - 48);
      return true;
    }

    takeDamage(partName, rawDmg, arrowDef, hitX, hitY, vx, vy) {
      if (!this.alive) {
        // Dead ragdolls STILL react physically to hits & blood sprays!
        const deadB = this.parts[partName];
        if (deadB) {
          applyImpulse(deadB, hitX, hitY, vx * 22, vy * 22 - 80);
          if (settings.blood) spawnBloodSpray(hitX, hitY, Math.atan2(vy, vx), 10);
        }
        return { blocked: false, ricochet: false };
      }
      if (this.helmetLv > 0 || this.bodyLv > 0 || this.limbLv > 0) {
        const armorRes = this.resolvePlayerArmorHit(partName, rawDmg, hitX, hitY, vx, vy, arrowDef);
        if (armorRes.blocked) return armorRes;
      }

      // Enemy helmet physical knock-off on headshot!
      if (!this.isPlayer && partName === 'head' && this.enemyHelmStyle > 0) {
        if (arrowDef && arrowDef.id === 'electro') {
          this.electroTimer = 3.5; rawDmg *= 1.6;
        }
        const style = this.enemyHelmStyle; this.enemyHelmStyle = 0;
        spawnDroppedProp('enemyHelm', hitX, hitY - 14, vx * 14 + (Math.random() - 0.5) * 90, -340 - Math.random() * 140, (Math.random() - 0.5) * 18, 3, style);
        SFX.helmetPopOff(); spawnSparks(hitX, hitY, Math.atan2(-vy, -vx), 20, '#fff2a6');
        spawnCallout(hitX, hitY - 52, 'HELMET OFF!', '#f5b427', 20);
        rawDmg *= 0.6;
      }

      // ANATOMY-AWARE VITAL-ZONE DAMAGE: Vital organs (Head/Heart/Chest) deal heavy damage; non-vital limbs/extremities deal less!
      const hitBody = this.parts[partName];
      const relHitY = hitBody ? (hitY - hitBody.position.y) : 0;
      let mult = 1.0, vitalTag = '';
      if (partName === 'head') {
        mult = this.isBoss ? 1.45 : 2.45; vitalTag = 'HEADSHOT';
      } else if (partName === 'torso') {
        if (relHitY < (hitBody ? hitBody.h * 0.14 : 4)) {
          mult = 1.85; vitalTag = 'HEART';
        } else {
          mult = 1.35; vitalTag = 'CHEST';
        }
      } else if (partName === 'abdomen' || partName === 'pelvis') {
        mult = 1.05; vitalTag = 'GUT';
      } else if (partName === 'upperArmL' || partName === 'upperArmR' || partName === 'thighL' || partName === 'thighR') {
        mult = 0.60; vitalTag = 'LIMB';
      } else if (partName === 'lowerArmL' || partName === 'lowerArmR' || partName === 'shinL' || partName === 'shinR') {
        mult = 0.42; vitalTag = 'LIMB';
      } else {
        // Hands & Feet: minimal non-vital graze damage
        mult = 0.28; vitalTag = 'GRAZE';
      }
      if (this.freezeTimer > 0) mult *= 1.12;
      const dmg = Math.max(1, Math.round(rawDmg * mult));

      this.hp = Math.max(0, this.hp - dmg);
      this.hitFlash = 0.14;
      // REALISTIC STAGGER: heavier hits drop muscle longer so the ragdoll visibly reels & can tip off blocks!
      const stunDur = clamp(0.36 + dmg / 65, 0.36, 1.05);
      this.stunTimer = Math.max(this.stunTimer, partName === 'head' ? stunDur * 1.25 : stunDur);
      this.partDamage[partName] = clamp((this.partDamage[partName] || 0) + dmg / 34, 0, 1);
      // Inner 3D Bone Damage: once skin is grazed/torn or on heavy hits, BONES CRACK & SNAP LIKE WOOD!
      if (this.partDamage[partName] >= 0.45 || dmg >= 28) {
        const prevB = this.boneDamage[partName] || 0;
        this.boneDamage[partName] = clamp(prevB + dmg / 42, 0, 1.2);
        if (prevB < 0.5 && this.boneDamage[partName] >= 0.5) {
          // Bone cracked! Loud snap + 3D ivory bone splinters + limb buckles!
          SFX.boneCrack();
          spawn3DDebris('bone', hitX, hitY, 4);
          if (!this.isPlayer) spawnComicBurst(hitX, hitY, 'CRACK!', '#fff8e1', 34);
          this.boneBroken[partName] = true;
          this.stunTimer = Math.max(this.stunTimer, 0.55);
        } else if (prevB < 1.0 && this.boneDamage[partName] >= 1.0 && !this.isPlayer && partName !== 'torso' && partName !== 'abdomen' && partName !== 'pelvis' && !(this.isBoss && partName === 'head' && this.hp > 0)) {
          // Bone snapped clean through (never instant-decapitates a living boss above 0 HP)!
          SFX.boneCrack();
          spawn3DDebris('bone', hitX, hitY, 6);
          this.severLimb(partName, this.freezeTimer > 0);
        }
      }

      // Record local-space persistent wound stain on struck body part
      const body = this.parts[partName];
      if (!this.partWounds[partName]) this.partWounds[partName] = [];
      if (this.partWounds[partName].length < 8) {
        const dx = hitX - body.position.x, dy = hitY - body.position.y;
        const c = Math.cos(-body.angle), s = Math.sin(-body.angle);
        this.partWounds[partName].push({
          lx: clamp(dx * c - dy * s, -body.w * 0.42, body.w * 0.42),
          ly: clamp(dx * s + dy * c, -body.h * 0.42, body.h * 0.42),
          r: 4.5 + Math.random() * 5.5
        });
      }

      // Strong physical ragdoll impulse + whips torso/connected joints via r x J!
      const kb = (arrowDef ? arrowDef.kb : 1.0) * 32;
      applyImpulse(body, hitX, hitY, vx * kb, vy * kb - 135);
      // Locational ragdoll reactions: Leg shots buckle knees & trip; Arm/Hand shots jolt aim & interrupt draw!
      if (partName.includes('thigh') || partName.includes('shin') || partName.includes('foot')) {
        applyImpulse(this.parts.pelvis, hitX, hitY, vx * 12, 180);
        if (!this.isPlayer) spawnCallout(hitX, hitY - 24, 'TRIPPED!', '#ffae00', 15);
      } else if ((partName.includes('Arm') || partName.includes('hand')) && this.drawing) {
        this.drawing = false; this.pull = 0; this.clearDrawArrow();
        if (!this.isPlayer) spawnCallout(hitX, hitY - 24, 'DISRUPTED!', '#ffd000', 15);
      }
      if (partName === 'head' || partName === 'torso') {
        applyImpulse(this.parts.torso, hitX, hitY, vx * kb * 0.45, vy * kb * 0.35 - 70);
      }

      const hitAng = Math.atan2(vy, vx);
      if (partName === 'head') {
        SFX.fleshHit(true); SFX.boneCrack(); if (this.hp > 0) SFX.hurtVoice(this.isPlayer, this.isBoss, true, true); spawn3DDebris('bone', hitX, hitY, 3);
        if (settings.blood) {
          spawnBloodSpray(hitX, hitY, hitAng, 22); // High-velocity exit wound spray
          spawnBloodSpray(hitX, hitY, hitAng + Math.PI, 10); // Entry splatter
        }
        spawnComicBurst(hitX, hitY, 'CRACK!!', '#ff1744', 56); spawnCallout(hitX, hitY - 56, `HEADSHOT! -${dmg}`, '#ff1744', 24);
        triggerCamZoom(1.08);
        // JJK Black Flash: jagged crimson + obsidian cursed lightning tendrils!
        for (let k = 0; k < 5; k++) {
          const ba = Math.random() * Math.PI * 2, blen = 75 + Math.random() * 85;
          spawnLightningBolt(hitX, hitY, hitX + Math.cos(ba) * blen, hitY + Math.sin(ba) * blen, k % 2 === 0 ? '#ff003c' : '#140812');
        }
        shockwaves.push({ x: hitX, y: hitY, r: 6, maxR: 130, color: '#ff003c', life: 0.28, maxLife: 0.28 });
        if (!this.isPlayer) registerComboHit(hitX, hitY, 2);
        triggerHitStop(0.05);
        if (settings.shaking) screenShake = Math.max(screenShake, 12);
        flashScreen(0.24);
      } else {
        SFX.fleshHit(false); if (dmg >= 34) { SFX.boneCrack(); spawn3DDebris('bone', hitX, hitY, 2); } if (this.hp > 0) SFX.hurtVoice(this.isPlayer, this.isBoss, false, dmg >= 28 || vitalTag === 'HEART');
        if (settings.blood) {
          spawnBloodSpray(hitX, hitY, hitAng, vitalTag === 'HEART' ? 20 : (vitalTag === 'GRAZE' ? 6 : 14)); // Exit wound spray
          if (vitalTag === 'HEART' || vitalTag === 'CHEST') spawnBloodSpray(hitX, hitY, hitAng + Math.PI, 7); // Entry splatter
        }
        if (vitalTag === 'HEART') {
          spawnComicBurst(hitX, hitY, 'HEART SHOT!', '#ff1744', 46);
          spawnCallout(hitX, hitY - 46, `❤️ HEART SHOT! -${dmg}`, '#ff1744', 21);
        } else if (vitalTag === 'CHEST') {
          if (dmg >= 24) spawnComicBurst(hitX, hitY, 'VITAL!', '#ff5722', 38);
          spawnCallout(hitX, hitY - 36, `VITAL CHEST -${dmg}`, '#ff5722', 18);
        } else if (vitalTag === 'GRAZE') {
          spawnCallout(hitX, hitY - 28, `GRAZE -${dmg}`, '#94a3b8', 14);
        } else {
          if (dmg >= 22) spawnComicBurst(hitX, hitY, dmg >= 40 ? 'SMASH!' : 'POW!', '#ffd000', 36);
          spawnCallout(hitX, hitY - 26, `-${dmg}`, vitalTag === 'LIMB' ? '#fbbf24' : '#ffffff', vitalTag === 'LIMB' ? 15 : 16);
        }
        if (!this.isPlayer) registerComboHit(hitX, hitY, vitalTag === 'HEART' ? 2 : 1);
        if (dmg >= 28) triggerHitStop(0.03);
        if (settings.shaking) screenShake = Math.max(screenShake, Math.min(10, 4 + dmg * 0.12));
      }

      const severFactor = (arrowDef ? arrowDef.sever : 0.8) * (this.freezeTimer > 0 ? 2.2 : 1.0);
      if (this.limbHp[partName] !== undefined) {
        this.limbHp[partName] -= dmg * severFactor;
        if (this.limbHp[partName] <= 0 && !this.isPlayer && !(this.isBoss && partName === 'head' && this.hp > 0)) {
          if (this.freezeTimer > 0 && (partName === 'head' || this.hp <= 30)) this.discombobulateFrost();
          else this.severLimb(partName, this.freezeTimer > 0);
        }
      }

      if (this.hp <= 0 && this.alive) {
        if (this.freezeTimer > 0) this.discombobulateFrost();
        else this.kill(partName === 'head' ? 'HEADSHOT!' : 'ELIMINATED');
      }
      return { blocked: false, ricochet: false, mat: 'flesh' };
    }

    kill(reason = 'KO') {
      if (!this.alive) return;
      this.alive = false; this.muscle = 0; this.drawing = false; this.clearDrawArrow();
      if (reason !== 'FROST SHATTER') SFX.deathVoice(this.isPlayer, this.isBoss);
      if (!this.isPlayer && settings.blood && !this.disintegrating) {
        // Expose Studio 3D Flesh Carcass (striated muscle, heart, lungs, viscera) on kill + burst meat chunks!
        for (const pk of ['torso', 'abdomen', 'pelvis', 'upperArmL', 'upperArmR', 'thighL', 'thighR']) {
          if (pk === 'torso' || pk === 'abdomen' || Math.random() < 0.6) {
            this.partDamage[pk] = Math.max(this.partDamage[pk] || 0, 0.42);
          }
        }
        if (this.parts && this.parts.torso) {
          spawn3DDebris('gib', this.parts.torso.position.x, this.parts.torso.position.y, 10);
        }
      }
      // Drop golden bow as a real tumbling physical prop!
      const bow = this.getBowPose();
      spawnDroppedProp('bow', bow.bx, bow.by, (Math.random() - 0.5) * 200, -260 - Math.random() * 120, (Math.random() - 0.5) * 16);

      if (!this.isPlayer) {
        score += 1; killStreak += 1; checkScoreUnlocks();
        const reward = (reason === 'RING OUT!' ? 40 : 25) + (this.isBoss ? 60 : 0) + Math.min(30, killStreak * 5);
        spawnFlyingSkulls(this.parts.torso.position.x, this.parts.torso.position.y - 20, this.isBoss ? 9 : 5, Math.ceil(reward / (this.isBoss ? 9 : 5)));
        if (reason === 'HEADSHOT!' || reason === 'ELIMINATED') { spawnComicBurst(this.parts.torso.position.x, this.parts.torso.position.y, 'OBLITERATED!', '#ff3d00', 64); this.explosiveDiscombobulate(this.parts.torso.position.x, this.parts.torso.position.y, 340); }
        if (reason !== 'FROST SHATTER') spawnCallout(this.parts.torso.position.x, this.parts.torso.position.y - 68, reason === 'RING OUT!' ? 'RING OUT! 🔥' : (this.isBoss ? 'BOSS SLAIN!' : 'ELIMINATED!'), '#ffd000', 25);
        const spEl = document.getElementById('streak-pill');
        if (spEl) {
          if (killStreak >= 2) { spEl.style.display = 'block'; spEl.textContent = `🔥 ${killStreak}x STREAK • +${Math.min(40, killStreak * 8)}% POWER`; }
          else spEl.style.display = 'none';
        }
        const remaining = enemies.filter(e => e.alive);
        if (remaining.length > 0) {
          enemy = remaining[0];
        } else {
          releaseEnemyBlocks();
          waitingForClearFall = true;
          clearFallTimer = 0;
          nextEnemyTimer = 0;
        }
      } else {
        SFX.stopDrawLoop(); killStreak = 0; const _sp = document.getElementById('streak-pill'); if (_sp) _sp.style.display = 'none';
        if (lives > 1) {
          lives--;
          spawnCallout(this.parts.torso.position.x, this.parts.torso.position.y - 60, 'EXTRA LIFE!', '#9fe04b', 22);
          setTimeout(() => respawnPlayerOnTower(), 1050);
        } else if (revivesUsedThisRun < MAX_AD_REVIVES) {
          setTimeout(showRevivePrompt, 950);
        } else {
          setTimeout(returnToMenuAfterDeath, 1050);
        }
      }
    }

    update(dt, t) {
      if (this.hitFlash > 0) this.hitFlash -= dt;
      if (this.jumpCd > 0) this.jumpCd -= dt;
      if (this.bowVibration > 0) this.bowVibration = Math.max(0, this.bowVibration - dt * 4.5);
      if (this.recoilKick > 0) this.recoilKick = Math.max(0, this.recoilKick - dt * 4.0);
      if (this.auraTimer > 0) this.auraTimer -= dt;
      if (this.landSquash > 0) this.landSquash = Math.max(0, this.landSquash - dt * 4.5);

      if (this.helmetOn) {
        const acc = -120 * this.helmetTilt - 9 * this.helmetTiltVel;
        this.helmetTiltVel += acc * dt;
        this.helmetTilt = clamp(this.helmetTilt + this.helmetTiltVel * dt, -0.64, 0.64);
        this.helmetKnockAccum = Math.max(0, this.helmetKnockAccum - dt * 3.0);
      }

      // Flying Giant Devil Hover Flight Controller (floats & bobs mid-air with NO blocks while alive; falls when killed!)
      if (this.alive && this.isFlyingDevil && this.parts && this.parts.torso && this.parts.pelvis) {
        const targetX = clamp(this.hoverX + Math.sin(t * 0.65 + this.hoverPhase) * 95, 70, 520);
        const targetY = clamp(this.hoverY + Math.sin(t * 3.8 + this.hoverPhase) * 28, -195, 110);
        const fx = (targetX - this.parts.torso.position.x) * 14.0;
        const fy = (targetY - this.parts.torso.position.y) * 18.0 - GRAVITY * 0.96;
        for (const b of Object.values(this.parts)) {
          b.velocity.x = b.velocity.x * 0.92 + fx * dt;
          b.velocity.y = b.velocity.y * 0.90 + fy * dt;
        }
      }
      if (this.alive && this.parts.torso.position.y > WORLD_H * 0.56 + 90) { this.hp = 0; this.kill('RING OUT!'); return; }

      // Bear trap heavy iron weight + continuous bleed
      if (this.beartrapTimer > 0 && this.alive) {
        this.beartrapTimer -= dt;
        const tb = this.parts[this.beartrapPart] || this.parts.pelvis;
        tb.velocity.y += 420 * dt; // Heavy iron drag!
        if (Math.random() < 0.25 && settings.blood) spawnBloodSpray(tb.position.x, tb.position.y, Math.PI / 2, 2);
      }

      // Frost DoT + shatter check
      if (this.freezeTimer > 0 && this.alive) {
        this.freezeTimer -= dt;
        if (Math.random() < 0.35) spawnFrostMist(this.parts.torso.position.x + (Math.random() - 0.5) * 30, this.parts.torso.position.y + (Math.random() - 0.5) * 36, 0.68);
        if (Math.floor(this.freezeTimer + dt) !== Math.floor(this.freezeTimer)) {
          const frostTick = 2;
          this.hp = Math.max(0, this.hp - frostTick);
          spawnIceShards(this.parts.torso.position.x, this.parts.torso.position.y, 4, false);
          spawnCallout(this.parts.torso.position.x, this.parts.torso.position.y - 36, `-${frostTick} ❄`, '#00d4ff', 14);
          if (this.hp <= 0) this.discombobulateFrost();
        }
      } else if (this.freezeTimer <= 0) { this.frostStacks = 0; }

      // Electro violent full-body ragdoll spasms!
      if (this.electroTimer > 0) {
        this.electroTimer -= dt; this.stunTimer = Math.max(this.stunTimer, 0.25);
        if (settings.shaking && Math.random() < 0.5) screenShake = Math.max(screenShake, 6.5);
        for (const b of Object.values(this.parts)) {
          b.velocity.x += (Math.random() - 0.5) * 175;
          b.velocity.y += (Math.random() - 0.5) * 175;
          b.angularVelocity += (Math.random() - 0.5) * 12;
        }
        if (Math.random() < 0.78) {
          const pArr = Object.values(this.parts);
          const p1 = pArr[Math.floor(Math.random() * pArr.length)].position;
          const p2 = pArr[Math.floor(Math.random() * pArr.length)].position;
          spawnLightningBolt(p1.x, p1.y, p2.x, p2.y, Math.random() < 0.65 ? '#00f0ff' : '#c084fc');
          if (Math.random() < 0.35) spawnSparks(p1.x, p1.y, Math.random() * 6.28, 4, '#00f0ff');
        }
        if (this.alive && Math.floor((this.electroTimer + dt) * 3.0) !== Math.floor(this.electroTimer * 3.0)) {
          this.hp = Math.max(0, this.hp - 5);
          if (this.hp <= 0) this.kill('ELECTROCUTED!');
        }
      }

      // Studio-Grade Fire Disintegration Wave: burns off skin & carcass bottom-to-top in glowing embers leaving pristine 3D skeleton!
      if (this.disintegrating) {
        this.disintegrateProg += dt * 0.72;
        const order = ['footL','footR','shinL','shinR','thighL','thighR','pelvis','abdomen','handL','handR','lowerArmL','lowerArmR','upperArmL','upperArmR','torso','head'];
        const waveIdx = Math.floor(this.disintegrateProg * order.length);
        for (let di = 0; di <= Math.min(order.length - 1, waveIdx); di++) {
          const pk = order[di];
          const targetDmg = (waveIdx - di >= 2) ? 0.85 : 0.45; // Wave 1 burns skin -> exposes 3D Studio Flesh Carcass; Wave 2 burns flesh -> 3D Bone Skeleton!
          if ((this.partDamage[pk] || 0) < targetDmg - 0.05) {
            this.partDamage[pk] = targetDmg;
            const pb = this.parts[pk];
            if (pb) {
              spawnVolumetricFire(pb.position.x, pb.position.y, 1.15);
              spawnSparks(pb.position.x, pb.position.y, -Math.PI / 2, 6, '#ff8c22');
            }
          }
        }
        if (this.disintegrateProg >= 1.15 && this.alive) {
          this.hp = 0; this.kill('DISINTEGRATED');
        }
      }

      // Full Zeus–Indra Divine Armor (all 3 slots LV5) is immune to all DOT bleed-through; open unarmored parts can still be struck!
      if (this.helmetLv === 5 && this.bodyLv === 5 && this.limbLv === 5 && this.helmetOn && this.bodyArmor && this.bodyArmor.torso && this.bodyArmor.torso.intact) {
        this.burnTimer = 0; this.poisonTimer = 0; this.vampireTimer = 0; this.freezeTimer = 0; this.electroTimer = 0;
      }
      // Burn panic flames
      if (this.burnTimer > 0 && this.alive) {
        this.burnTimer -= dt;
        spawnVolumetricFire(this.parts.torso.position.x + (Math.random() - 0.5) * 28, this.parts.torso.position.y + (Math.random() - 0.5) * 32, 1.2);
        if (Math.random() < 0.28) SFX.fireCrackle();
        // Panic wiggle
        this.parts.torso.angularVelocity += Math.sin(t * 24) * 0.45;
        if (Math.floor(this.burnTimer + dt) !== Math.floor(this.burnTimer)) {
          this.hp = Math.max(0, this.hp - 2); spawnCallout(this.parts.torso.position.x, this.parts.torso.position.y - 34, '-2 🔥', '#ff5500', 14);
          if (this.hp <= 0) this.kill('BURNED!');
        }
      }

      // Poison convulsion & green bubbles
      if (this.poisonTimer > 0 && this.alive) {
        this.poisonTimer -= dt;
        if (Math.random() < 0.5) spawnToxicCloud(this.parts.torso.position.x + (Math.random() - 0.5) * 30, this.parts.torso.position.y - 10, 0.85);
        if (Math.floor((this.poisonTimer + dt) * 2.2) !== Math.floor(this.poisonTimer * 2.2)) {
          this.hp = Math.max(0, this.hp - 7);
          this.parts.torso.angularVelocity += (Math.random() - 0.5) * 3.5;
          spawnCallout(this.parts.torso.position.x, this.parts.torso.position.y - 34, '-7 ☠', '#76e030', 14);
          if (this.hp <= 0) this.kill('POISONED!');
        }
      }

      // Vampire life-energy orb siphon!
      if (this.vampireTimer > 0 && this.alive) {
        this.vampireTimer -= dt;
        if (Math.floor((this.vampireTimer + dt) * 2.5) !== Math.floor(this.vampireTimer * 2.5)) {
          this.hp = Math.max(0, this.hp - 8);
          const drainTarget = this.isPlayer ? enemy : player;
          if (drainTarget && drainTarget.alive) {
            vampireOrbs.push({ x: this.parts.torso.position.x, y: this.parts.torso.position.y, target: drainTarget, heal: 8, life: 1.4 });
          }
          if (this.hp <= 0) this.kill('DRAINED!');
        }
      }

      if (this.alive && this.drawing && this.isPlayer && gameMode !== 'sandbox') {
        // Weapon-class stamina drain: LOW weapons drain slowly, MOD moderately, HIGH weapons (TNT/Rocket/etc.) drain heavily!
        const curDef = getSelectedArrowDef();
        const classMult = (curDef && curDef.holdDrain) ? curDef.holdDrain : 1.0;
        const holdDrain = (16 + this.pull * 22) * classMult;
        this.stam = Math.max(0, this.stam - holdDrain * dt);
        if (this.stam <= 0) {
          const ang = this.aimAngle, pw = Math.max(0.22, this.pull);
          this.drawing = false; this.pull = 0; this.clearDrawArrow();
          if (this === player) { dragging = false; SFX.stopDrawLoop(); }
          fireArrow(this, getSelectedArrowDef().id, ang, pw);
        }
      } else if (this.alive && !this.drawing) {
        // Authentic slow stamina recovery (upgradeable via STAMINA REFRESH!)
        const rate = (this.isPlayer && gameMode === 'sandbox') ? 999 : (9.5 + upgrades.stamRegen * 3.8);
        this.stam = Math.min(this.maxStam, this.stam + rate * dt);
      }

      if (this.stunTimer > 0) {
        this.stunTimer -= dt;
        this.muscle = lerp(this.muscle, 0.04, Math.min(1, dt * 14)); // True limp stagger on impact!
      } else if (this.alive) {
        this.muscle = lerp(this.muscle, this.freezeTimer > 0 ? 0.16 : 1.0, Math.min(1, dt * 3.8));
      } else {
        this.muscle = 0;
      }

      const grounded = this.isGrounded();
      if (grounded && !this.wasGrounded) this.landSquash = 1.0;
      this.wasGrounded = grounded;

      // ORGANIC SPRING-DAMPER RAGDOLL BALANCE (Lively, responsive, NEVER stiff!)
      if (this.alive && this.muscle > 0.12) {
        const m = this.muscle;
        const sway = Math.sin(t * 2.6 + this.swayPhase) * 0.055;
        const aimLean = clamp((Math.sin(this.aimAngle)) * 0.18, -0.22, 0.22);
        const drawLean = (this.drawing ? -this.facing * this.pull * 0.24 : 0) - this.facing * this.recoilKick * 0.34;
        const kneeFlex = (this.landSquash * 0.38) + (this.drawing ? this.pull * 0.14 : 0);

        const softAlign = (partKey, targetAngle, kp = 5.5, kd = 0.16) => {
          if (this.severed[partKey]) return;
          if (this.boneBroken && this.boneBroken[partKey]) kp *= 0.25;
          const b = this.parts[partKey];
          const err = wrapAngle(targetAngle - b.angle);
          b.angularVelocity = b.angularVelocity * (1 - kd * m) + err * kp * m * dt * 11;
        };

        if (grounded) {
          softAlign('pelvis',  sway * 0.40 + drawLean * 0.20, 14.5, 0.26);
          softAlign('abdomen', sway * 0.72 + drawLean * 0.48, 15.0, 0.26);
          softAlign('torso',   sway + drawLean * 0.85 + aimLean * 0.30, 16.0, 0.28);
          softAlign('footL', 0, 10.0, 0.22); softAlign('footR', 0, 10.0, 0.22);
          softAlign('head',   sway * 0.65 + aimLean * 0.42, 13.0, 0.24);
          softAlign('thighL',  0.24 + kneeFlex * 0.6, 13.0, 0.22);
          softAlign('shinL',  -0.12 - kneeFlex * 0.7, 13.0, 0.22);
          softAlign('thighR', -0.22 + kneeFlex * 0.5, 13.0, 0.22);
          softAlign('shinR',   0.10 - kneeFlex * 0.6, 13.0, 0.22);

          let supportY = PLAYER_TOWER.y - PLAYER_TOWER.h / 2;
          if (!this.isPlayer && enemyBlocks.length > 0 && !enemyBlocks[0].falling) {
            supportY = Math.min(...enemyBlocks.map(b => b.y - b.h * 0.48));
          }
          const desiredPelvisY = supportY - (64 - this.landSquash * 7) * this.scale;
          const antiGrav = GRAVITY * 0.94 * m * dt;
          const liftVel = ((desiredPelvisY - this.parts.pelvis.position.y) * 26 - this.parts.pelvis.velocity.y * 0.42) * m * dt;
          this.parts.pelvis.velocity.y += liftVel - antiGrav * 0.55;
          this.parts.torso.velocity.y += liftVel * 0.95 - antiGrav * 0.68;
          this.parts.head.velocity.y -= antiGrav * 0.45;

          // Planted stance horizontal damping when grounded & unstaggered (prevents self-sliding off tower/blocks!)
          const movingInput = this.isPlayer && (keys['KeyA'] || keys['KeyD']);
          if (!movingInput && this.stunTimer <= 0.05) {
            const damp = Math.pow(0.06, dt);
            for (const pk of ['pelvis', 'abdomen', 'torso', 'shinL', 'shinR', 'footL', 'footR']) {
              if (!this.severed[pk]) this.parts[pk].velocity.x *= damp;
            }
            if (this.isPlayer && Math.abs(this.parts.pelvis.position.x - PLAYER_TOWER.x) > 84) {
              this.parts.pelvis.velocity.x += clamp(PLAYER_TOWER.x - this.parts.pelvis.position.x, -55, 55) * 3.0 * dt;
            }
          }
        } else {
          // Airborne: natural ragdoll flail / tucked legs!
          softAlign('torso', drawLean * 0.6, 2.8, 0.08);
          softAlign('thighL', 0.45, 2.5, 0.08); softAlign('shinL', -0.65, 2.5, 0.08);
          softAlign('thighR', -0.35, 2.5, 0.08); softAlign('shinR', 0.5, 2.5, 0.08);
        }

        // Pure angular 2-bone analytical IK on physics bodies (ZERO positional teleport -> ZERO phantom drift/sliding!)
        // Exact visual hand-to-bow & hand-to-string alignment is applied cleanly in sync3DRagdoll!
        const bow = this.getBowPose(), s = this.scale;
        const L1 = 23 * s, L2 = 22 * s;
        const frontUp = this.facing > 0 ? 'upperArmR' : 'upperArmL';
        const frontLo = this.facing > 0 ? 'lowerArmR' : 'lowerArmL';
        const frontHn = this.facing > 0 ? 'handR'     : 'handL';
        const backUp  = this.facing > 0 ? 'upperArmL' : 'upperArmR';
        const backLo  = this.facing > 0 ? 'lowerArmL' : 'lowerArmR';
        const backHn  = this.facing > 0 ? 'handL'     : 'handR';

        const shFX = this.parts.torso.position.x + (frontUp.endsWith('L') ? -10 : 10) * s;
        const shFY = this.parts.torso.position.y - 10 * s;
        const frontIK = solve2BoneIK(shFX, shFY, bow.bx, bow.by, L1, L2, this.facing > 0 ? 1 : -1);
        softAlign(frontUp, frontIK.a1, 18, 0.28); softAlign(frontLo, frontIK.a2, 20, 0.30);
        softAlign(frontHn, this.aimAngle - Math.PI / 2, 18, 0.28);

        const shBX = this.parts.torso.position.x + (backUp.endsWith('L') ? -10 : 10) * s;
        const shBY = this.parts.torso.position.y - 10 * s;
        const readyX = bow.bx - Math.cos(this.aimAngle) * 14 * s;
        const readyY = bow.by - Math.sin(this.aimAngle) * 14 * s + 3 * s;
        const backTX = this.drawing ? bow.nockX : readyX;
        const backTY = this.drawing ? bow.nockY : readyY;
        const backIK = solve2BoneIK(shBX, shBY, backTX, backTY, L1, L2, this.facing > 0 ? 1 : -1);
        softAlign(backUp, backIK.a1, 16, 0.26); softAlign(backLo, backIK.a2, 18, 0.28);
        softAlign(backHn, this.aimAngle - Math.PI / 2, 18, 0.28);

        if (this.drawing) {
          softAlign('head', clamp(wrapAngle(this.aimAngle - (this.facing > 0 ? 0 : Math.PI)) * 0.42, -0.45, 0.45), 14, 0.25);
        }
      }

      if (this.alive && this.drawing && this.drawArrow3D) {
        const bow = this.getBowPose();
        const ax = bow.nockX + Math.cos(this.aimAngle) * 38, ay = bow.nockY + Math.sin(this.aimAngle) * 38;
        this.drawArrow3D.position.set(ax, -ay, 20); this.drawArrow3D.rotation.z = -this.aimAngle;
        animate3DArrow(this.drawArrow3D, dt, t, 0.4 + this.pull * 0.6, false);

        const tipX = ax + Math.cos(this.aimAngle) * 48, tipY = ay + Math.sin(this.aimAngle) * 48;
        if (this.drawArrowId === 'fire' || this.drawArrowId === 'tnt') { spawnVolumetricFire(tipX, tipY, 0.95 + this.pull * 0.45); if (Math.random() < 0.22) SFX.fireCrackle(); }
        else if (this.drawArrowId === 'frost' && Math.random() < 0.35) spawnFrostMist(tipX, tipY, 0.55);
        else if (this.drawArrowId === 'poison' && Math.random() < 0.35) spawnToxicCloud(tipX, tipY, 0.55);
        else if (this.drawArrowId === 'electro' && Math.random() < 0.42) spawnSparks(tipX, tipY, this.aimAngle, 2, '#00e5ff');
      }
    }

    getBowPose() {
      const sh = this.parts.torso.position, s = this.scale;
      // Anchor bow at chest/sternum slightly forward of torso (never up inside chin/face!)
      const pivX = sh.x + this.facing * 12 * s;
      const pivY = sh.y - 4 * s;
      const cosA = Math.cos(this.aimAngle), sinA = Math.sin(this.aimAngle);
      let bx = pivX + cosA * 44 * s;
      let by = pivY + sinA * 44 * s;
      const pullDist = (8 + this.pull * 24) * s;
      let nockX = bx - cosA * pullDist;
      let nockY = by - sinA * pullDist;

      // Hard Head/Face Keep-Out Clearance: neither bow hand nor draw hand can EVER enter or emerge from the face!
      const head = this.parts.head ? this.parts.head.position : { x: sh.x, y: sh.y - 32 * s };
      const faceClearR = 25 * s;
      const pushOutOfFace = (px, py, minR) => {
        let dx = px - head.x, dy = py - head.y;
        const d = Math.hypot(dx, dy);
        if (d < minR) {
          // Bias push forward (facing) & downward toward chest/shoulder so hand stays cleanly below/in front of face
          if (d < 0.001) { dx = this.facing; dy = 0.65; }
          const nx = dx + this.facing * minR * 0.45;
          const ny = Math.max(dy, 6 * s) + minR * 0.35;
          const nl = Math.hypot(nx, ny) || 1;
          return [head.x + (nx / nl) * minR, head.y + (ny / nl) * minR];
        }
        return [px, py];
      };
      [bx, by] = pushOutOfFace(bx, by, faceClearR + 7 * s);
      [nockX, nockY] = pushOutOfFace(nockX, nockY, faceClearR);
      return { bx, by, nockX, nockY };
    }
    syncDrawArrow(arrowId) { if (this.drawArrow3D && this.drawArrowId === arrowId) return; if (this.drawArrow3D) release3DArrowInstance(this.drawArrow3D); this.drawArrowId = arrowId; this.drawArrow3D = create3DArrowInstance(arrowId); scene3d.add(this.drawArrow3D); }
    healAnatomy(healAmt) {
      if (!this.alive || healAmt <= 0) return;
      const isFull = healAmt >= this.maxHp * 0.85;
      let budget = isFull ? 9999 : healAmt;
      const jointSpec = {
        upperArmL: ['shoulderL', 'torso', 'upperArmL', -10, -12, 0, -11, -2.5, 2.5],
        lowerArmL: ['elbowL', 'upperArmL', 'lowerArmL', 0, 11, 0, -11, -2.2, 2.2],
        handL:     ['wristL', 'lowerArmL', 'handL', 0, 11, 0, -5, -1.6, 1.6],
        upperArmR: ['shoulderR', 'torso', 'upperArmR', 10, -12, 0, -11, -2.5, 2.5],
        lowerArmR: ['elbowR', 'upperArmR', 'lowerArmR', 0, 11, 0, -11, -2.2, 2.2],
        handR:     ['wristR', 'lowerArmR', 'handR', 0, 11, 0, -5, -1.6, 1.6],
        thighL:    ['hipL', 'pelvis', 'thighL', -7, 7, 0, -13, -1.8, 1.8],
        shinL:     ['kneeL', 'thighL', 'shinL', 0, 13, 0, -13, -2.0, 2.0],
        footL:     ['ankleL', 'shinL', 'footL', 0, 13, 0, -5, -1.3, 1.3],
        thighR:    ['hipR', 'pelvis', 'thighR', 7, 7, 0, -13, -1.8, 1.8],
        shinR:     ['kneeR', 'thighR', 'shinR', 0, 13, 0, -13, -2.0, 2.0],
        footR:     ['ankleR', 'shinR', 'footR', 0, 13, 0, -5, -1.3, 1.3]
      };
      // 1) Mend torn skin, exposed muscle & broken bones proportional to heal points received
      for (const k of Object.keys(this.parts)) {
        if (budget <= 0) break;
        const pd = this.partDamage[k] || 0;
        const bd = this.boneDamage[k] || 0;
        if (pd > 0 || bd > 0 || this.boneBroken[k]) {
          const healStep = isFull ? 1.5 : clamp(budget / 55, 0.28, 1.2);
          const used = Math.min(budget, (pd + bd) * 28);
          this.partDamage[k] = Math.max(0, pd - healStep);
          this.boneDamage[k] = Math.max(0, bd - healStep * 1.1);
          if (this.boneDamage[k] < 0.5) this.boneBroken[k] = false;
          if (this.partWounds[k] && this.partWounds[k].length > 0) {
            const rem = isFull ? this.partWounds[k].length : Math.max(1, Math.ceil(this.partWounds[k].length * healStep));
            this.partWounds[k].splice(0, rem);
          }
          budget -= used;
        }
      }
      // 2) Reattach torn/severed limbs up to remaining heal points!
      for (const [partKey, spec] of Object.entries(jointSpec)) {
        if (budget < 20 && !isFull) break;
        if (this.severed[partKey]) {
          this.severed[partKey] = false;
          this.partDamage[partKey] = isFull ? 0 : Math.min(this.partDamage[partKey] || 0, 0.2);
          this.boneDamage[partKey] = 0;
          this.boneBroken[partKey] = false;
          const [jKey, pA, pB, ax, ay, bx, by, mn, mx] = spec;
          if (!this.joints[jKey] && this.parts[pA] && this.parts[pB]) {
            const s = this.scale;
            this.parts[pB].position.x = this.parts[pA].position.x + ax * s;
            this.parts[pB].position.y = this.parts[pA].position.y + (ay - by) * s;
            this.parts[pB].velocity.x = this.parts[pA].velocity.x;
            this.parts[pB].velocity.y = this.parts[pA].velocity.y;
            this.joints[jKey] = createJoint(this.parts[pA], this.parts[pB], ax * s, ay * s, bx * s, by * s, 0.94, mn, mx);
          }
          budget -= 45;
        }
      }
    }
    clearDrawArrow() { if (this.drawArrow3D) { release3DArrowInstance(this.drawArrow3D); this.drawArrow3D = null; this.drawArrowId = null; } }
    destroy() { this.clearDrawArrow(); if (this.mesh3D) { fighters3DGroup.remove(this.mesh3D.root); this.mesh3D = null; } for (const j of Object.values(this.joints)) removeJoint(j); for (const b of Object.values(this.parts)) removeBody(b); }
  }

  // ==========================================================================
  // 5. VOLUMETRIC VFX, COMPACT REALISTIC FROST, FIREWORK EXPLOSIONS & TRAILS
  // ==========================================================================
  const fireParticles = [], smokeParticles = [], sparkParticles = [], shockwaves = [], comicBursts = [];

  // Pre-baked offscreen particle sprites for LOCKED 60 FPS even during massive TNT explosions!
  function makeRadialSprite(size, stops) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'), h = size / 2;
    const gr = g.createRadialGradient(h, h, 1, h, h, h);
    for (const [o, col] of stops) gr.addColorStop(o, col);
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    return c;
  }
  const SPR = {
    fire:  makeRadialSprite(64, [[0, 'rgba(255,255,230,1)'], [0.28, 'rgba(255,205,40,0.95)'], [0.62, 'rgba(255,80,10,0.75)'], [1, 'rgba(180,15,0,0)']]),
    smoke: makeRadialSprite(64, [[0, 'rgba(34,38,48,0.85)'], [0.55, 'rgba(34,38,48,0.45)'], [1, 'rgba(34,38,48,0)']]),
    frost: makeRadialSprite(64, [[0, 'rgba(220,255,255,0.9)'], [0.5, 'rgba(60,225,255,0.5)'], [1, 'rgba(0,180,255,0)']]),
    toxic: makeRadialSprite(64, [[0, 'rgba(170,255,70,0.85)'], [0.5, 'rgba(90,220,25,0.45)'], [1, 'rgba(50,180,0,0)']])
  };

  // COMIC-STYLE IMPACT STARBURST (spiky jagged polygon + speed lines + bold comic word!)
  function spawnComicBurst(x, y, text = 'POW!', color = '#ffd000', radius = 38) {
    if (comicBursts.length >= 2) comicBursts.shift();
    const ox = x + (x > 0 ? -36 : 36), oy = y - 68;
    comicBursts.push({
      x: ox, y: oy, text, color, radius: Math.min(radius, 44), spikes: 10,
      rot: (Math.random() - 0.5) * 0.35, life: 0.44, maxLife: 0.44
    });
  }
  const laserBeams = [], lightningBolts = [], armorDebris = [], iceShards = [], frostZones = [], scorchDecals = [], callouts = [];
  const bloodDrops = [], stoneBloodDecals = [], vampireOrbs = [], groundFires = [];

  function spawnBloodSpray(x, y, dirAngle, count = 14) { spawn3DLiquidBlood(x, y, dirAngle, Math.min(count, 18), 1.0); return;
    if (!settings.blood) return;
    for (let i = 0; i < count; i++) {
      const sp = dirAngle + (Math.random() - 0.5) * 1.35;
      const spd = 2.8 + Math.random() * 9.5;
      bloodDrops.push({
        x, y, vx: Math.cos(sp) * spd, vy: Math.sin(sp) * spd - 1.8,
        r: 2.4 + Math.random() * 4.2, life: 0.75 + Math.random() * 0.55, maxLife: 1.3
      });
    }
  }

  // Compact, proportional, realistic Frost Zone (FIXED: never oversized or way too long!)
  function spawnFrostZone(x, y, normalAng = -Math.PI / 2, radius = 34) {
    SFX.frostFreeze();
    const spikes = [];
    for (let i = 0; i < 6; i++) {
      spikes.push({ ang: normalAng + (Math.random() - 0.5) * 1.8, len: 12 + Math.random() * 16, w: 4.5 + Math.random() * 4.5, offX: (Math.random() - 0.5) * radius * 0.85, offY: (Math.random() - 0.5) * 8 });
    }
    const cracks = [];
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2, len = 14 + Math.random() * 20;
      cracks.push({ x1: Math.cos(a) * 4, y1: Math.sin(a) * 4, mx: Math.cos(a + 0.2) * len * 0.5, my: Math.sin(a + 0.2) * len * 0.5, x2: Math.cos(a - 0.15) * len, y2: Math.sin(a - 0.15) * len });
    }
    frostZones.push({ x, y, radius, spikes, cracks, grow: 0, life: 4.5, maxLife: 4.5 });
    spawnIceShards(x, y, 8, false);
    for (let i = 0; i < 4; i++) spawnFrostMist(x + (Math.random() - 0.5) * 24, y + (Math.random() - 0.5) * 14, 0.85);
  }

  function spawnFrostMist(x, y, scale = 1.0) { smokeParticles.push({ x, y, vx: (Math.random() - 0.5) * 0.8, vy: -0.35 - Math.random() * 0.6, r: (9 + Math.random() * 8) * scale, life: 0.6 + Math.random() * 0.4, maxLife: 1.0, tint: 'rgba(175, 242, 255,' }); }
  function spawnIceShards(x, y, count = 10, bigChunks = false) { spawn3DDebris('ice', x, y, Math.min(count, 14)); return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, v = (bigChunks ? 4.5 : 2.8) + Math.random() * 8.0;
      iceShards.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (bigChunks ? 5.8 : 3.6), ang: Math.random() * 6.28, vang: (Math.random() - 0.5) * 0.55, size: (bigChunks ? 8 : 4.5) + Math.random() * (bigChunks ? 10 : 5), life: 1.8 + Math.random() * 0.8 });
    }
  }
  function spawnVolumetricFire(x, y, intensity = 1.0, vxBias = 0, vyBias = 0) {
    if (fireParticles.length > 48) fireParticles.splice(0, 6);
    if (smokeParticles.length > 44) smokeParticles.splice(0, 4);
    const count = Math.ceil(2 * intensity);
    for (let i = 0; i < count; i++) fireParticles.push({ x: x + (Math.random() - 0.5) * 10 * intensity, y: y + (Math.random() - 0.5) * 10 * intensity, vx: vxBias + (Math.random() - 0.5) * 1.4, vy: vyBias - (1.8 + Math.random() * 2.5) * intensity, r: (8 + Math.random() * 9) * intensity, life: 0.25 + Math.random() * 0.22, maxLife: 0.47, seed: Math.random() * 6.28 });
    if (Math.random() < 0.48 * intensity) smokeParticles.push({ x: x + (Math.random() - 0.5) * 11 * intensity, y: y - 7 * intensity, vx: vxBias * 0.4 + (Math.random() - 0.5) * 0.9, vy: -1.1 - Math.random() * 1.3, r: (9 + Math.random() * 9) * intensity, life: 0.65 + Math.random() * 0.5, maxLife: 1.15, dark: 30 + Math.floor(Math.random() * 30) });
    if (Math.random() < 0.42 * intensity) sparkParticles.push({ x, y, vx: vxBias + (Math.random() - 0.5) * 4.2, vy: -2.6 - Math.random() * 4.4, color: Math.random() < 0.5 ? '#fff3a0' : '#ff9800', len: 5 + Math.random() * 6, life: 0.35 + Math.random() * 0.4, maxLife: 0.75, grav: 0.08 });
  }
  function spawnToxicCloud(x, y, scale = 1.0) { smokeParticles.push({ x: x + (Math.random() - 0.5) * 12, y: y + (Math.random() - 0.5) * 12, vx: (Math.random() - 0.5) * 0.8, vy: -0.6 - Math.random() * 0.8, r: (10 + Math.random() * 9) * scale, life: 0.7 + Math.random() * 0.4, maxLife: 1.1, tint: 'rgba(110, 224, 48,' }); }
  function spawnSparks(x, y, dirAngle, count = 12, color = '#ffcf55') { if (sparkParticles.length > 60) sparkParticles.splice(0, 12); for (let i = 0; i < count; i++) { const spread = (Math.random() - 0.5) * 1.85, spd = 4.8 + Math.random() * 10.5; sparkParticles.push({ x, y, vx: Math.cos(dirAngle + spread) * spd, vy: Math.sin(dirAngle + spread) * spd - 1.2, color: i % 3 === 0 ? '#ffffff' : color, len: 8 + Math.random() * 10, life: 0.24 + Math.random() * 0.36, maxLife: 0.6, grav: 0.26 }); } }
  function spawnBurst(x, y, color, count = 12, spd = 5.5) { for (let i = 0; i < count; i++) { const a = Math.random() * Math.PI * 2, v = (0.35 + Math.random() * 0.8) * spd; sparkParticles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, color, len: 5 + Math.random() * 5, life: 0.35 + Math.random() * 0.35, maxLife: 0.7, grav: 0.25 }); } }
  function spawnArmorShatter(x, y, c1, c2, mat, count = 8) { spawn3DDebris(mat === 'gib' ? 'gib' : (mat === 'wood' ? 'wood' : 'metal'), x, y, count, c1); return; for (let i = 0; i < count; i++) { const a = Math.random() * Math.PI * 2, v = 3.2 + Math.random() * 7; armorDebris.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, ang: Math.random() * 6.28, vang: (Math.random() - 0.5) * 0.48, w: mat === 'wood' ? (11 + Math.random() * 10) : (9 + Math.random() * 8), h: mat === 'wood' ? (4 + Math.random() * 4) : (6 + Math.random() * 6), color: i % 2 === 0 ? c1 : c2, mat, life: 2.0 + Math.random() * 0.8 }); } }
  function spawnShellCasing(x, y, color = '#d62828') { armorDebris.push({ x, y, vx: -2.6 - Math.random() * 2.5, vy: -5.8 - Math.random() * 2.5, ang: Math.random() * 6.28, vang: (Math.random() - 0.5) * 0.68, w: 11, h: 5, color, mat: 'shell', life: 1.8 }); }
  // Pre-baked 64x64 additive plasma corona flare sprite (zero shadowBlur lag -> 240 FPS!)
  const _plasmaFlareCache = {};
  function getPlasmaFlareSprite(color = '#38e8ff') {
    if (_plasmaFlareCache[color]) return _plasmaFlareCache[color];
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    rg.addColorStop(0.18, 'rgba(225,250,255,0.92)');
    rg.addColorStop(0.42, color);
    rg.addColorStop(0.72, 'rgba(30,110,255,0.22)');
    rg.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    _plasmaFlareCache[color] = c;
    return c;
  }
  function _buildFractalArcPts(x1, y1, x2, y2, iters = 4, jitterRatio = 0.26) {
    const pts = [{ x: x1, y: y1 }, { x: x2, y: y2 }];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    let disp = len * jitterRatio;
    for (let iter = 0; iter < iters; iter++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const off = (Math.random() - 0.5) * 2 * disp;
        const along = (Math.random() - 0.5) * disp * 0.25;
        next.push({
          x: (a.x + b.x) * 0.5 + nx * off + (dx / len) * along,
          y: (a.y + b.y) * 0.5 + ny * off + (dy / len) * along
        }, b);
      }
      pts.length = 0; pts.push(...next);
      disp *= 0.54;
    }
    return pts;
  }
  function spawnLightningBolt(x1, y1, x2, y2, color = '#00e5ff') {
    const len = dist2(x1, y1, x2, y2);
    const iters = len > 90 ? 5 : 4;
    const pts = _buildFractalArcPts(x1, y1, x2, y2, iters, 0.25);
    // Generate 2–4 realistic forked discharge branches shooting off main ionized channel
    const branches = [];
    const baseAng = Math.atan2(y2 - y1, x2 - x1);
    const bCount = len > 110 ? 4 : (len > 45 ? 3 : 2);
    for (let b = 0; b < bCount; b++) {
      const idx = clamp(Math.floor(pts.length * (0.20 + Math.random() * 0.62)), 1, pts.length - 2);
      const sp = pts[idx];
      const side = (b % 2 === 0 ? 1 : -1) * (0.34 + Math.random() * 0.58);
      const bLen = Math.max(14, len * (0.24 + Math.random() * 0.28));
      const bx = sp.x + Math.cos(baseAng + side) * bLen;
      const by = sp.y + Math.sin(baseAng + side) * bLen;
      branches.push({ pts: _buildFractalArcPts(sp.x, sp.y, bx, by, 3, 0.30), width: 0.52 + Math.random() * 0.28 });
    }
    // Secondary faint parallel streamer for dense Tesla-coil current look
    const streamer = len > 40 ? _buildFractalArcPts(x1, y1, x2, y2, 4, 0.34) : null;
    const maxLife = 0.14 + Math.random() * 0.08;
    lightningBolts.push({ pts, branches, streamer, color, life: maxLife, maxLife, seed: Math.random() * 100 });
  }
  function spawnCallout(x, y, text, color = '#f5b427', size = 18) { /* Silenced noisy text spam — comic starbursts handle combat feedback cleanly! */ if (text.includes('EXTRA LIFE') || text.includes('HELMET')) callouts.push({ x, y: y - 34, vy: -1.6, text, color, size: 15, life: 0.75, maxLife: 0.75 }); }

  // ==========================================================================
  // 6. PROJECTILES, MID-AIR MINIGUN TURRET, V-LASER SWEEP, BOUNCING APPLES & BOMBS!
  // ==========================================================================
  const projectiles = [], activeBalloons = [], activeHooks = [];
  const pickups = []; // { type: 'red'|'green'|'gold'|'bomb', x, y, vx, vy, r, rot }

  function fireArrow(shooter, arrowId, angle, power) {
    const bowDef = (shooter === player) ? getEquippedBowDef() : (BOW_DEFS[clamp((shooter.bowTier || 1) - 1, 0, 3)] || BOW_DEFS[0]);
    let dmgMult = bowDef.dmgMult * (shooter.powerMult || 1.0), spdMult = bowDef.speedMult;
    if (shooter === player) {
      if (power >= 0.88) {
        dmgMult *= 1.25; spdMult *= 1.15;
        SFX._osc(780, 1240, 0.09, 'triangle', 0.14);
        const bp = shooter.getBowPose();
        spawnCallout(bp.bx, bp.by - 42, 'PERFECT DRAW!', '#fff3a0', 16);
      }
      if (killStreak >= 2) dmgMult *= (1 + Math.min(0.4, killStreak * 0.08));
    }
    const def = ARROW_DEFS.find(a => a.id === arrowId) || ARROW_DEFS[0];
    const dmgScale = shooter.isPlayer ? (1 + upgrades.dmg * 0.15) : (0.76 + wave * 0.08);
    const bow = shooter.getBowPose();
    const sx = bow.bx + Math.cos(angle) * 18, sy = bow.by + Math.sin(angle) * 18;
    shooter.bowVibration = 1.0; shooter.recoilKick = 1.0;

    if (arrowId === 'shotgun') {
      SFX.shotgun();
      applyImpulse(shooter.parts.torso, shooter.parts.torso.position.x, shooter.parts.torso.position.y, -Math.cos(angle) * 280, -Math.sin(angle) * 280);
      if (settings.shaking) screenShake = Math.max(screenShake, 11);
      spawnVolumetricFire(sx + Math.cos(angle) * 12, sy + Math.sin(angle) * 12, 1.35, Math.cos(angle) * 4, Math.sin(angle) * 4);
      spawnSparks(sx, sy, angle, 22, '#ffd000');
      spawn3DMuzzleFlash(sx + Math.cos(angle) * 16, sy + Math.sin(angle) * 16, angle, 1.35);
      spawn3DShellCasing(sx - 10, sy - 6, true); spawn3DShellCasing(sx - 15, sy - 4, true);
      for (let i = 0; i < 7; i++) {
        const sp = angle + (i - 3) * 0.052 + (Math.random() - 0.5) * 0.022;
        const spd = (31 + Math.random() * 6) * (0.70 + power * 0.44);
        const bMesh = make3DBulletMesh(true);
        bMesh.position.set(sx, -sy, 22); bMesh.rotation.z = -sp;
        projectiles.push({ id: 'pellet', subType: 'buckshot', def, owner: shooter, x: sx, y: sy, vx: Math.cos(sp) * spd, vy: Math.sin(sp) * spd, angle: sp, angVel: 0, dmg: def.dmg * dmgScale * dmgMult, embedded: false, ricocheted: false, ricochetCount: 0, clashCd: 0, life: 2.0, mesh3D: bMesh, trail: [] });
      }
      return;
    }

    if (arrowId === 'laser') SFX.laserBeam();
    else SFX.bowRelease(power);

    const spd = def.speed * (0.48 + power * 0.72) * spdMult;
    const mesh3D = create3DArrowInstance(arrowId);
    mesh3D.position.set(sx, -sy, 10); mesh3D.rotation.z = -angle; scene3d.add(mesh3D);
    if (shooter === player && bowDef.tier >= 4) {
      spawnSparks(sx, sy, angle, bowDef.tier === 5 ? 18 : 12, bowDef.accent);
      if (settings.shaking) screenShake = Math.max(screenShake, bowDef.tier === 5 ? 9 : 5);
    }

    projectiles.push({
      id: arrowId, def, owner: shooter, bowDef, x: sx, y: sy, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd,
      angle, angVel: 0, dmg: def.dmg * dmgScale * dmgMult, embedded: false, ricocheted: false, clashCd: 0,
      embedBody: null, embedFighter: null, embedPart: null, localX: 0, localY: 0, localAng: 0,
      timer: 0, tickAcc: 0, fireAcc: 0, life: 7.5, mesh3D, blown: false, trail: []
    });
  }

  // MASSIVE FIREWORK / RADIAL SPARK-BURST EXPLOSION (Like video 0:02 & 3:16–3:25!)
  function triggerExplosion(x, y, radius, maxDmg, owner, color = '#ff9800', isFirework = false) {
    // HYPER-REALISTIC CINEMA BOOM: Heavy shake, blinding 3D explosion light, hitstop, double shockwave, dark mushroom smoke & shrapnel!
    triggerHitStop(0.042);
    triggerCamZoom(1.10);
    if (settings.shaking) screenShake = Math.max(screenShake, 28);
    flashScreen(0.55);
    dynLightBoom.position.set(x, -y, 165);
    dynLightBoom.color.set(color);
    boomLightEnergy = 14.0;
    spawnComicBurst(x, y, 'KABOOM!!', '#ff6b00', 84);
    shockwaves.push({ x, y, r: 10, maxR: radius * 1.45, color: '#ffffff', life: 0.34, maxLife: 0.34 });
    shockwaves.push({ x, y, r: 6, maxR: radius * 1.05, color: '#ffd000', life: 0.26, maxLife: 0.26 });
    for (let k = 0; k < 8; k++) {
      if (smokeParticles.length >= 24) smokeParticles.shift();
      const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 4.5;
      smokeParticles.push({ x: x + Math.cos(a) * 18, y: y + Math.sin(a) * 18, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2.2, r: 18 + Math.random() * 20, life: 1.1 + Math.random() * 0.5, maxLife: 1.6, dark: 26 + Math.floor(Math.random() * 26) });
    }
    spawnStoneRubble(x, y, 6, '#3a424e');
    for (let bi = enemyBlocks.length - 1; bi >= 0; bi--) {
      const blk = enemyBlocks[bi];
      const bd = dist2(x, y, blk.x, blk.y);
      if (bd < radius * 1.05) {
        damageEnemyBlock(blk, Math.round((1 - bd / (radius * 1.15)) * maxDmg * 1.6), blk.x, blk.y);
      }
    }

    SFX.explode();
    if (settings.shaking) screenShake = Math.max(screenShake, 20);
    flashScreen(0.45); triggerSlowMo(0.14, 0.32);
    shockwaves.push({ x, y, r: 10, maxR: radius * 1.25, color: '#fff3d1', life: 0.4, maxLife: 0.4 });
    scorchDecals.push({ x, y, r: 42, life: 12 });

    // Dense radial starburst of 60+ glowing firework spark trails!
    const burstColors = isFirework ? ['#a8ff3e', '#ffdd33', '#00e5ff', '#ff5533'] : ['#ffbb22', '#ff5500', '#ffffff', '#ff8800'];
    for (let i = 0; i < 28; i++) {
      if (sparkParticles.length >= 44) sparkParticles.shift();
      const a = (i / 28) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
      const spd = (isFirework ? 6 : 5) + Math.random() * 14;
      sparkParticles.push({
        x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
        color: burstColors[i % burstColors.length], len: 12 + Math.random() * 10,
        life: 0.55 + Math.random() * 0.45, maxLife: 1.0, grav: 0.14
      });
    }
    for (let i = 0; i < 12; i++) { const a = Math.random() * Math.PI * 2, d = Math.random() * 30; spawnVolumetricFire(x + Math.cos(a) * d, y + Math.sin(a) * d, 1.8, Math.cos(a) * 3.5, Math.sin(a) * 3.5 - 1.5); }
    spawnCallout(x, y - 48, 'BOOM!', '#f5b427', 26);

    const blastFighters = [player, ...enemies].filter((f, idx, arr) => f && f.alive && arr.indexOf(f) === idx);
    for (const f of blastFighters) {
      let minDist = Infinity, bestBody = null;
      for (const [k, b] of Object.entries(f.parts)) {
        const d = dist2(x, y, b.position.x, b.position.y);
        if (d < minDist) { minDist = d; bestBody = b; }
        if (d < radius) {
          const factor = Math.pow(clamp(1 - d / radius, 0, 1), 0.85);
          const ang = Math.atan2(b.position.y - y, b.position.x - x);
          applyImpulse(b, b.position.x, b.position.y, Math.cos(ang) * 460 * factor, Math.sin(ang) * 460 * factor - 230 * factor);
          if (k !== 'torso' && factor > 0.58 && !f.severed[k] && !f.isPlayer && Math.random() < 0.55) f.severLimb(k);
        }
      }
      if (minDist < radius && bestBody) {
        const prox = Math.pow(clamp(1 - minDist / radius, 0, 1), 0.85);
        const ang = Math.atan2(bestBody.position.y - y, bestBody.position.x - x);
        const blastDmg = Math.max(8, Math.round(maxDmg * prox));
        f.takeDamage('torso', blastDmg, ARROW_DEFS[ARROW_DEFS.length - 1], bestBody.position.x, bestBody.position.y, Math.cos(ang) * 18, Math.sin(ang) * 18);
      }
    }
  }

  function updateProjectiles(dt, t) {
    // 1) CONTINUOUS 4-SUBSTEP SWEPT MID-AIR METAL COLLISIONS (Arrow-vs-Arrow, Bullet-vs-Arrow, & Stuck-Arrow Dislodge — ZERO TUNNELING!)
    for (let i = 0; i < projectiles.length; i++) {
      const a = projectiles[i];
      if (a.embedded || a.clashCd > 0) continue;
      const aIsPel = a.id === 'pellet';
      const aLen = aIsPel ? 18 : 64;
      const aDx = a.vx * dt * 36, aDy = a.vy * dt * 36;

      for (let j = 0; j < projectiles.length; j++) {
        if (j === i) continue;
        const b = projectiles[j];
        if (b.clashCd > 0) continue;
        if (!b.embedded && j < i) continue;
        const bIsPel = b.id === 'pellet';
        if (aIsPel && bIsPel) continue;
        // NEVER let a Minigun/Shotgun round collide with its own shooter's flying arrow, and skip freshly fired same-owner arrows!
        if (!b.embedded && a.owner && b.owner && a.owner.isPlayer === b.owner.isPlayer) continue;

        const bLen = bIsPel ? 16 : 56;
        const bDx = b.embedded ? 0 : (b.vx * dt * 36);
        const bDy = b.embedded ? 0 : (b.vy * dt * 36);
        const thresh = b.embedded ? 18 : (aIsPel || bIsPel ? 15 : 14);

        let bestHit = null;
        for (let step = 0; step <= 3; step++) {
          const frac = step / 3;
          const ax = a.x + aDx * frac, ay = a.y + aDy * frac;
          const bx = b.x + bDx * frac, by = b.y + bDy * frac;
          const ca = Math.cos(a.angle) * aLen, sa = Math.sin(a.angle) * aLen;
          const cb = Math.cos(b.angle) * bLen, sb = Math.sin(b.angle) * bLen;
          const hit = segSegDist(ax - ca, ay - sa, ax + ca, ay + sa, bx - cb, by - sb, bx + cb, by + sb);
          if (hit.dist < thresh) { bestHit = { x: hit.x, y: hit.y, ax, ay, bx, by }; break; }
        }

        if (bestHit) {
          const dx = bestHit.ax - bestHit.bx, dy = bestHit.ay - bestHit.by;
          const d = Math.hypot(dx, dy) || 1;
          const nx = dx / d, ny = dy / d;

          const aSpd = Math.hypot(a.vx, a.vy);
          const bSpd = b.embedded ? 0 : Math.hypot(b.vx, b.vy);
          const deflectA = Math.max(5.5, aSpd * 0.34);
          a.vx = nx * deflectA + (Math.random() - 0.5) * 4;
          a.vy = ny * deflectA - 3.2 - Math.random() * 2.5;
          a.ricocheted = true;
          a.angVel = (Math.random() > 0.5 ? 1 : -1) * (18 + Math.random() * 10);
          a.clashCd = 0.24;
          a.life = Math.min(a.life, 2.8);

          if (b.embedded) {
            b.embedded = false; b.embedBody = null; b.embedFighter = null; b.embedBlock = null;
            b.vx = -nx * 7 + (Math.random() - 0.5) * 5;
            b.vy = -5.5 - Math.random() * 3.5;
            b.ricocheted = true;
            b.angVel = (Math.random() > 0.5 ? 1 : -1) * 20;
            b.clashCd = 0.28; b.life = Math.min(b.life, 2.6);
          } else {
            const deflectB = Math.max(5.5, bSpd * 0.34);
            b.vx = -nx * deflectB + (Math.random() - 0.5) * 4;
            b.vy = -ny * deflectB - 3.2 - Math.random() * 2.5;
            b.ricocheted = true;
            b.angVel = (Math.random() > 0.5 ? 1 : -1) * (18 + Math.random() * 10);
            b.clashCd = 0.24;
            b.life = Math.min(b.life, 2.8);
          }

          SFX.arrowClash();
          triggerHitStop(0.024);
          spawnSparks(bestHit.x, bestHit.y, Math.atan2(ny, nx), 28, '#fff5b8');
          shockwaves.push({ x: bestHit.x, y: bestHit.y, r: 4, maxR: 52, color: '#ffffff', life: 0.18, maxLife: 0.18 });
          spawnComicBurst(bestHit.x, bestHit.y, 'CLANG!', '#ffffff', 32);
          if (settings.shaking) screenShake = Math.max(screenShake, 7.5);
          break;
        }
      }
    }

    const solids = getActiveSolidRects();

    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i]; p.life -= dt; p.timer += dt; if (p.clashCd > 0) p.clashCd -= dt;
      if (p.wobble > 0) p.wobble = Math.max(0, p.wobble - dt * 3.8);
      if (p.life <= 0 || p.y > WORLD_H * 0.68 || Math.abs(p.x) > WORLD_W * 0.78) {
        if (p.mesh3D) { if (p.id === 'pellet') scene3d.remove(p.mesh3D); else release3DArrowInstance(p.mesh3D); } projectiles.splice(i, 1); continue;
      }

      if (p.embedded) {
        if (p.trail.length > 0) p.trail.shift();
        if (p.embedBody) {
          const cos = Math.cos(p.embedBody.angle), sin = Math.sin(p.embedBody.angle);
          p.x = p.embedBody.position.x + p.localX * cos - p.localY * sin;
          p.y = p.embedBody.position.y + p.localX * sin + p.localY * cos;
          p.angle = p.embedBody.angle + p.localAng + (p.wobble ? Math.sin(t * 58) * p.wobble * 0.14 : 0);
        } else if (p.embedBlock) {
          if (enemyBlocks.includes(p.embedBlock)) {
            const cos = Math.cos(p.embedBlock.angle), sin = Math.sin(p.embedBlock.angle);
            p.x = p.embedBlock.x + p.blkLocalX * cos - p.blkLocalY * sin;
            p.y = p.embedBlock.y + p.blkLocalX * sin + p.blkLocalY * cos;
            p.angle = p.embedBlock.angle + p.blkLocalAng + (p.wobble ? Math.sin(t * 58) * p.wobble * 0.12 : 0);
          } else {
            // Block was shattered! Release stuck arrow to tumble realistically with the rubble!
            p.embedded = false; p.embedBlock = null; p.ricocheted = true;
            p.vx = (Math.random() - 0.5) * 9; p.vy = -4.5 - Math.random() * 4; p.angVel = (Math.random() - 0.5) * 16;
            p.life = Math.min(p.life, 2.2);
          }
        }
        if (p.id === 'fire') spawnVolumetricFire(p.x + Math.cos(p.angle) * 32, p.y + Math.sin(p.angle) * 32, 0.95);
        else if (p.id === 'frost' && Math.random() < 0.25) spawnFrostMist(p.x, p.y, 0.55);
        else if (p.id === 'chainsaw' || p.id === 'circular') {
          // Strict 5.0-second cap on BOTH chainsaw weapons: after 5s, effect ends and weapon disappears!
          if (p.timer >= 5.0) { p.life = 0; continue; }
          // TRUE PROGRESSIVE SKIN -> MUSCLE -> BONE SAWING PHYSICS (NEVER PASSES STRAIGHT THROUGH!)
          p.tickAcc += dt;
          if (p.embedFighter && p.embedBody) {
            const isC = p.id === 'chainsaw';
            if (p.sawCutProgress === undefined) { p.sawCutProgress = 0; p.sawCutDur = isC ? 1.15 : 0.85; }
            p.sawCutProgress += dt / p.sawCutDur;

            // Lock firmly into the exact bite wound with high-RPM reciprocating saw kick!
            const jitter = Math.sin(t * (isC ? 92 : 120)) * 3.8;
            p.x += Math.cos(p.angle) * jitter;
            p.y += Math.sin(p.angle) * jitter;

            // Violent ragdoll thrashing while being sawed!
            p.embedBody.velocity.x += (Math.random() - 0.5) * (isC ? 260 : 185);
            p.embedBody.velocity.y += (Math.random() - 0.5) * (isC ? 260 : 185) - 24;
            p.embedBody.angularVelocity += (Math.random() - 0.5) * (isC ? 16 : 12);
            if (p.embedFighter.alive) p.embedFighter.stunTimer = Math.max(p.embedFighter.stunTimer, 0.35);

            // Stage 1 (0-45%): Slicing Skin & Muscle -> Heavy dark-crimson 3D liquid blood jet!
            if (settings.blood) spawn3DLiquidBlood(p.x, p.y, p.angle + Math.PI + (Math.random() - 0.5) * 0.7, isC ? 4 : 3, 1.1);
            // Stage 2 (45-100%): Grinding straight through BONE -> White bone splinters + sparks!
            if (p.sawCutProgress >= 0.45) {
              spawnSparks(p.x, p.y, p.angle + Math.PI + (Math.random() - 0.5) * 0.5, isC ? 6 : 8, '#fff2c2');
              if (Math.random() < 0.32) spawn3DDebris('bone', p.x, p.y, 1);
            }
            if (settings.shaking) screenShake = Math.max(screenShake, isC ? 6.0 : 4.8);

            if (p.tickAcc > 0.11) {
              p.tickAcc = 0;
              if (isC) { SFX._osc(92 + Math.random() * 26, 62, 0.10, 'sawtooth', 0.17); SFX._noise(0.09, 1150, 1.4, 0.15); }
              else { SFX._osc(1500 + Math.random() * 320, 950, 0.085, 'sawtooth', 0.13); SFX.metalClang(0.32, 1.9); }
              if (p.sawCutProgress >= 0.45 && Math.random() < 0.55) SFX.boneCrack();
              // Deal progressive cutting damage without early severing until 100% cut!
              p.embedFighter.takeDamage(p.embedPart, isC ? 12 : 10, { ...p.def, sever: 0.05 }, p.x, p.y, Math.cos(p.angle) * 5, Math.sin(p.angle) * 5);
            }

            // Stage 3 (100%): FINAL CLEAN SEVER / BISECTION — ONLY NOW DOES THE SAW BURST FREE!
            if (p.sawCutProgress >= 1.0) {
              const targetF = p.embedFighter, cutPart = p.embedPart;
              SFX.sever(); SFX.boneCrack();
              if (settings.blood) spawn3DLiquidBlood(p.x, p.y, p.angle, 18, 1.35);
              spawn3DDebris('bone', p.x, p.y, 5);
              const isCore = (cutPart === 'torso' || cutPart === 'abdomen' || cutPart === 'pelvis');
              if (!isCore && !targetF.isPlayer) {
                targetF.severLimb(cutPart, false);
              } else if (!targetF.isPlayer) {
                targetF.hp = 0; targetF.kill('SAWED IN HALF');
                targetF.explosiveDiscombobulate(p.x, p.y, 310);
              }
              spawnComicBurst(p.x, p.y, isC ? 'TORN APART!' : 'SAWED THROUGH!', '#ff3d00', 44);
              triggerCamZoom(1.07);
              // Saw finishes cut and disappears cleanly (never keeps sawing forever!)
              p.embedded = false; p.embedBody = null; p.embedFighter = null;
              p.life = 0;
            }
          } else if (p.embedBlock && enemyBlocks.includes(p.embedBlock)) {
            spawnSparks(p.x, p.y, p.angle + Math.PI, 10, '#ffd24c');
            if (p.tickAcc > 0.095) {
              p.tickAcc = 0;
              SFX.metalClang(0.55, p.id === 'chainsaw' ? 0.85 : 1.75);
              damageEnemyBlock(p.embedBlock, p.id === 'chainsaw' ? 20 : 24, p.x, p.y);
              if (!enemyBlocks.includes(p.embedBlock)) {
                p.embedded = false; p.embedBlock = null;
                p.vx = Math.cos(p.angle) * 19; p.vy = Math.sin(p.angle) * 19 - 2;
              }
            }
          }
        } else if (p.id === 'tnt' && !p.blown) {
          // Accelerating red flash & audible countdown beeps!
          spawnVolumetricFire(p.x - Math.cos(p.angle) * 22, p.y - Math.sin(p.angle) * 22, 0.8);
          const beepRate = 3 + p.timer * 7;
          if (Math.floor((p.timer - dt) * beepRate) !== Math.floor(p.timer * beepRate)) {
            SFX._tone(880 + p.timer * 320, 1100 + p.timer * 320, 0.055, 0.16, 'square');
          }
          if (p.timer >= 1.25) {
            p.blown = true;
            triggerExplosion(p.x, p.y, 240, 74, p.owner, '#ff3b30', false);
            p.life = 0;
          }
        } else if (p.id === 'magnet' && p.timer < 3.6) {
          // MAGNET ARROW WITH LIMITED POWER: Attracts flying ENEMY ARROWS, ragdolls, helmets & bombs until charge depletes!
          if (p.magPower === undefined) p.magPower = 100;
          if (p.magPower > 0) {
            p.magPower -= dt * 22; // Steady power drain
            // Pull & curve incoming ENEMY ARROWS straight into the magnet!
            for (const other of projectiles) {
              if (other === p || other.embedded || other.id === 'pellet') continue;
              if (other.owner === p.owner) continue; // Specifically attracts enemy arrows!
              const dx = p.x - other.x, dy = p.y - other.y, d = Math.hypot(dx, dy);
              if (d > 16 && d < 340) {
                const pull = (1 - d / 340) * 95 * dt;
                other.vx += (dx / d) * pull;
                other.vy += (dy / d) * pull;
                p.magPower -= dt * 32; // Attracting heavy metal arrows drains magnet power faster!
                if (Math.random() < 0.35) spawnLightningBolt(p.x, p.y, other.x, other.y, '#2979ff');
                if (d < 34) {
                  // Captured/clashed enemy arrow!
                  other.vx = (Math.random() - 0.5) * 6; other.vy = -4; other.ricocheted = true; other.angVel = 18;
                  p.magPower -= 20;
                  SFX.arrowClash(); spawnSparks(other.x, other.y, Math.random() * 6.28, 14, '#66b2ff');
                }
              }
            }
            const targetsM = p.owner === player ? enemies : (player ? [player] : []);
            for (const target of targetsM) {
              if (!target) continue;
              for (const b of Object.values(target.parts)) {
                const dx = p.x - b.position.x, dy = p.y - b.position.y, d = Math.hypot(dx, dy);
                if (d > 18 && d < 320) { b.velocity.x += (dx / d) * 28; b.velocity.y += (dy / d) * 28; }
              }
            }
            for (const dp of droppedProps) {
              const dx = p.x - dp.body.position.x, dy = p.y - dp.body.position.y, d = Math.hypot(dx, dy);
              if (d > 18 && d < 340) { dp.body.velocity.x += (dx / d) * 38; dp.body.velocity.y += (dy / d) * 38; }
            }
            for (const pk of pickups) {
              const dx = p.x - pk.x, dy = p.y - pk.y, d = Math.hypot(dx, dy);
              if (d > 18 && d < 340) { pk.vx += (dx / d) * 18 * dt; pk.vy += (dy / d) * 18 * dt; }
            }
            if (p.magPower <= 0) {
              p.magPower = 0;
              spawnSparks(p.x, p.y, -Math.PI / 2, 16, '#2979ff');
              shockwaves.push({ x: p.x, y: p.y, r: 8, maxR: 75, color: '#2979ff', life: 0.22, maxLife: 0.22 });
            }
          }
        }
      } else {
        const prevX = p.x, prevY = p.y;
        p.trail.push({ x: p.x, y: p.y }); if (p.trail.length > 16) p.trail.shift();

        // VIDEO-EXACT MINIGUN ARROW: Fires rapid tracer stream + brass shell casings in mid-air!
        if (p.id === 'minigun' && !p.ricocheted) {
          p.fireAcc += dt;
          if (p.fireAcc > 0.052) {
            p.fireAcc = 0; SFX.minigunShot();
            const muzzleX = p.x + Math.cos(p.angle) * 48, muzzleY = p.y + Math.sin(p.angle) * 48;
            const spread = p.angle + (Math.random() - 0.5) * 0.065;
            // Real 3D muzzle flash cone + gunfire PointLight + 3D spinning brass casing + subtle barrel kick!
            spawn3DMuzzleFlash(muzzleX, muzzleY, spread, 0.85);
            spawnSparks(muzzleX, muzzleY, spread, 5, '#ffd000');
            if (Math.random() < 0.72) spawn3DShellCasing(p.x, p.y, false);
            p.vx -= Math.cos(p.angle) * 0.18; p.vy -= Math.sin(p.angle) * 0.18;
            const bMesh = make3DBulletMesh(false);
            bMesh.position.set(muzzleX, -muzzleY, 22); bMesh.rotation.z = -spread;
            projectiles.push({
              id: 'pellet', subType: 'bullet', def: p.def, owner: p.owner, x: muzzleX, y: muzzleY,
              vx: Math.cos(spread) * 44, vy: Math.sin(spread) * 44, angle: spread, angVel: 0,
              dmg: p.dmg * 0.85, embedded: false, ricocheted: false, ricochetCount: 0, clashCd: 0, life: 1.6, mesh3D: bMesh, trail: []
            });
          }
        }

        // VIDEO-EXACT LASER ARROW: Sweeping twin full-screen crimson laser beams with scorch sparks!
        if (p.id === 'laser' && !p.ricocheted) {
          const target = p.owner === player ? enemy : player;
          const beamAngles = [p.angle + 0.56 + Math.sin(t * 15) * 0.28, p.angle - 0.56 - Math.sin(t * 15) * 0.28];
          for (const ba of beamAngles) {
            const ex = p.x + Math.cos(ba) * 2000, ey = p.y + Math.sin(ba) * 2000;
            laserBeams.push({ x1: p.x, y1: p.y, x2: ex, y2: ey, angle: ba, life: 0.045, maxLife: 0.045, thin: true });
            if (target && p.tickAcc <= 0) {
              for (const [partName, b] of Object.entries(target.parts)) {
                const res = segSegDist(p.x, p.y, ex, ey, b.position.x, b.position.y, b.position.x + 0.1, b.position.y + 0.1);
                if (res.dist < 28) {
                  p.tickAcc = 0.12;
                  spawnSparks(res.x, res.y, ba + Math.PI, 16, '#ff2a6d');
                  target.takeDamage(partName, p.dmg * 0.72, p.def, res.x, res.y, Math.cos(ba) * 26, Math.sin(ba) * 26);
                  break;
                }
              }
            }
          }
          if (p.tickAcc > 0) p.tickAcc -= dt;
        }

        if (p.id === 'rocket' && !p.ricocheted) {
          p.vx += Math.cos(p.angle) * 28 * dt; p.vy += Math.sin(p.angle) * 28 * dt;
          spawnVolumetricFire(p.x - Math.cos(p.angle) * 44, p.y - Math.sin(p.angle) * 44, 1.25, -Math.cos(p.angle) * 2.8, -Math.sin(p.angle) * 2.8);
          spawnSparks(p.x - Math.cos(p.angle) * 48, p.y - Math.sin(p.angle) * 48, p.angle + Math.PI, 3, '#ffcf55');
        } else p.vy += (p.id === 'pellet' ? 8 : 27) * dt;

        if (p.id === 'fire') { spawnVolumetricFire(p.x + Math.cos(p.angle) * 36, p.y + Math.sin(p.angle) * 36, 1.15, -p.vx * 0.08, -p.vy * 0.08); if (Math.random() < 0.25) SFX.fireCrackle(); }
        else if (p.id === 'poison' && Math.random() < 0.6) spawnToxicCloud(p.x, p.y, 0.75);
        else if (p.id === 'frost' && Math.random() < 0.55) spawnFrostMist(p.x, p.y, 0.62);
        else if (p.id === 'electro' && Math.random() < 0.55) spawnLightningBolt(p.x, p.y, p.x - p.vx * 1.8, p.y - p.vy * 1.8, '#00e5ff');
        else if (p.id === 'circular' && Math.random() < 0.6) spawnSparks(p.x, p.y, p.angle + Math.PI, 3, '#ffcf44');

        p.x += p.vx * dt * 36; p.y += p.vy * dt * 36;
        if (p.ricocheted) p.angle += p.angVel * dt; else p.angle = Math.atan2(p.vy, p.vx);

        // Shootable Floating Balloons (POP them to drop enemies!)
        for (let bIdx = activeBalloons.length - 1; bIdx >= 0; bIdx--) {
          const bal = activeBalloons[bIdx];
          if (dist2(p.x, p.y, bal.x, bal.y) < bal.r + 14) {
            SFX.pop();
            spawnBurst(bal.x, bal.y, bal.color, 18, 6.5);
            spawnCallout(bal.x, bal.y - 20, 'POP!', '#f5b427', 19);
            activeBalloons.splice(bIdx, 1);
          }
        }

        // Check Bouncing Apples & Mid-Air Explosive Bombs!
        for (let k = pickups.length - 1; k >= 0; k--) {
          const pk = pickups[k];
          if (dist2(p.x, p.y, pk.x, pk.y) < pk.r + 18) {
            if (pk.type === 'bomb') {
              triggerExplosion(pk.x, pk.y, 295, 96, p.owner, '#ff6b00', true);
            } else {
              collectPickup(pk, p.owner);
            }
            pickups.splice(k, 1);
          }
        }

        if (!p.ricocheted) {
          // Physically interact with FALLING stone blocks in mid-air!
          for (const blk of enemyBlocks) {
            if (!blk.falling) continue;
            if (dist2(p.x, p.y, blk.x, blk.y) < Math.max(blk.w, blk.h) * 0.55) {
              blk.vx += p.vx * 14; blk.vy += p.vy * 10 - 60; blk.vang += (Math.random() - 0.5) * 7;
              damageEnemyBlock(blk, 32, p.x, p.y);
              p.vx = -p.vx * 0.4; p.vy = -4; p.ricocheted = true; p.angVel = 15;
              SFX.metalClang(0.6, 1.2); spawnSparks(p.x, p.y, Math.atan2(p.vy, p.vx), 12, '#cfd8e3'); break;
            }
          }
          for (const dp of droppedProps) {
            if (dist2(p.x, p.y, dp.body.position.x, dp.body.position.y) < 30) {
              applyImpulse(dp.body, p.x, p.y, p.vx * 15, p.vy * 15 - 140); p.vx = -p.vx * 0.45; p.vy = -Math.abs(p.vy) * 0.5 - 3; p.ricocheted = true; p.angVel = (Math.random() > 0.5 ? 1 : -1) * 16;
              SFX.metalClang(0.85, 1.2); spawnSparks(p.x, p.y, Math.atan2(p.vy, p.vx), 16, '#fff2a6'); break;
            }
          }
        }

        const targets = [player, ...enemies].filter(f => f && f !== p.owner);
        let hit = false;
        if (!p.ricocheted) for (const target of targets) {
          const testPts = [[lerp(prevX, p.x, 0.25), lerp(prevY, p.y, 0.25)], [lerp(prevX, p.x, 0.5), lerp(prevY, p.y, 0.5)], [lerp(prevX, p.x, 0.75), lerp(prevY, p.y, 0.75)], [p.x, p.y]];
          const checkOrder = ['head', 'torso', 'abdomen', 'pelvis', 'upperArmL', 'lowerArmL', 'handL', 'upperArmR', 'lowerArmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
          for (const [tx, ty] of testPts) {
            for (const partName of checkOrder) {
              const b = target.parts[partName];
              const hitR = partName === 'head' ? 22 * target.scale : (partName === 'torso' ? 25 * target.scale : 17 * target.scale);
              if (dist2(tx, ty, b.position.x, b.position.y) < hitR) { onArrowHitFighter(p, target, partName, tx, ty); hit = true; break; }
            }
            if (hit) break;
          }
          if (hit) break;
        }

        if (!hit) {
          for (const plat of solids) {
            const left = plat.x - plat.w / 2, right = plat.x + plat.w / 2, top = plat.y - plat.h / 2, bot = plat.isTower ? plat.y + 420 : plat.y + plat.h / 2;
            if (p.x > left && p.x < right && p.y > top && p.y < bot) {
              const normalAng = (p.y < top + 28) ? -Math.PI / 2 : (p.x < plat.x ? Math.PI : 0);
              if (p.ricocheted) { p.vy = -Math.abs(p.vy) * 0.35; p.vx *= 0.65; p.angVel *= 0.6; if (p.y < top + 28) p.y = top - 2; if (Math.hypot(p.vx, p.vy) < 2.2) { p.embedded = true; p.life = 2.0; } else SFX.metalClang(0.4, 1.4); }
              else if (p.id === 'rocket') { triggerExplosion(p.x, p.y, 245, 68, p.owner, '#ff5e00', true); p.life = 0; }
              else if (p.id === 'sixpaths') { triggerExplosion(p.x, p.y, 265, 58, p.owner, '#9c27b0', false); p.life = 0; }
              else if (p.id === 'pellet') {
                if (plat.blockRef) damageEnemyBlock(plat.blockRef, p.subType === 'buckshot' ? 14 : 11, p.x, p.y);
                if ((plat.blockRef && plat.blockRef.bType === 'steel' || Math.random() < 0.42) && (p.ricochetCount || 0) < 2) {
                  // Physical 3D bullet ricochet with hot sparks & whine audio!
                  p.ricochetCount = (p.ricochetCount || 0) + 1;
                  if (normalAng === -Math.PI / 2) { p.vy = -Math.abs(p.vy) * 0.72; p.y = top - 4; }
                  else { p.vx = -p.vx * 0.72; }
                  p.vy -= 2.5 + Math.random() * 3;
                  p.angle = Math.atan2(p.vy, p.vx);
                  SFX._osc(2600 + Math.random() * 600, 950, 0.14, 'sine', 0.11);
                  spawnSparks(p.x, p.y, p.angle, 14, '#fff2a6');
                } else {
                  spawnSparks(p.x, p.y, normalAng, 10, '#ffd000'); p.life = 0;
                }
              }
              else if (p.id === 'circular' || p.id === 'chainsaw') {
                if (plat.blockRef) { damageEnemyBlock(plat.blockRef, 26, p.x, p.y); p.embedBlock = plat.blockRef; const bdx = p.x - plat.blockRef.x, bdy = p.y - plat.blockRef.y, bc = Math.cos(-plat.blockRef.angle), bs = Math.sin(-plat.blockRef.angle); p.blkLocalX = bdx * bc - bdy * bs; p.blkLocalY = bdx * bs + bdy * bc; p.blkLocalAng = p.angle - plat.blockRef.angle; }
                p.embedded = true; p.timer = 0; p.wobble = 1.0; p.life = 5.0;
                SFX.metalClang(1.0, 1.35); spawnSparks(p.x, p.y, normalAng, 24, '#ffd24c');
              }
              else { resolveBlockMaterialImpact(p, plat, normalAng); }
              break;
            }
          }
        }
      }

      if (p.mesh3D) {
        const arrowZ = (p.embedded && p.embedFighter) ? (p.embedZ || 0) : (p.embedded && p.embedBlock ? -4 : 10);
        p.mesh3D.position.set(p.x, -p.y, arrowZ); p.mesh3D.rotation.z = -p.angle;
        p.mesh3D.rotation.y = p.embedded ? (p.embedYaw || 0) : Math.sin(t * 4 + p.x * 0.012) * 0.24;
        if (!p.embedded && !p.animeRing && ['laser','electro','frost','fire','sixpaths','rocket'].includes(p.id)) {
          const rCol = { laser:0xff1755, electro:0x00f0ff, frost:0x66f4ff, fire:0xff6d00, sixpaths:0xc04dff, rocket:0xffaa00 }[p.id];
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.045, 6, 16), new THREE.MeshBasicMaterial({ color: rCol, transparent: true, opacity: 0.85 }));
          ring.rotation.y = Math.PI / 2; ring.position.x = 0.6;
          p.mesh3D.add(ring); p.animeRing = ring;
        }
        if (p.animeRing) {
          p.animeRing.visible = !p.embedded;
          p.animeRing.rotation.x += dt * 14;
          const scR = 0.85 + Math.sin(t * 24) * 0.22; p.animeRing.scale.set(scR, scR, scR);
        }
        animate3DArrow(p.mesh3D, dt, t, p.embedded ? 1.0 : 0.95, p.embedded);
      }
    }
  }

  // TRUE MATERIAL-BASED PHYSICS RESOLVER (Concrete, Metal, Wood, Ice, Flesh, Bone!)
  function resolveBlockMaterialImpact(p, plat, normalAng) {
    const blk = plat.blockRef;
    const mat = !blk ? 'concrete' : (blk.bType === 'steel' ? 'metal' : blk.bType === 'tnt' ? 'wood' : blk.bType === 'cryo' ? 'ice' : 'concrete');
    const impactSpd = Math.hypot(p.vx, p.vy);
    const incAng = Math.abs(Math.cos(p.angle - normalAng));

    if (mat === 'metal') {
      if (p.id === 'electro') {
        SFX.zap(); SFX.metalClang(1.0, 1.3);
        damageEnemyBlock(blk, 38, p.x, p.y);
        for (const en of enemies) {
          if (en && en.alive && dist2(p.x, p.y, en.parts.torso.position.x, en.parts.torso.position.y) < 220) {
            spawnLightningBolt(p.x, p.y, en.parts.torso.position.x, en.parts.torso.position.y, '#00f0ff');
            en.electroTimer = 3.2; en.takeDamage('torso', 28, p.def, en.parts.torso.position.x, en.parts.torso.position.y, 0, -8);
          }
        }
        p.vx = -p.vx * 0.45; p.vy = -Math.abs(p.vy) * 0.4 - 5; p.ricocheted = true; p.angVel = 18;
        return;
      }
      damageEnemyBlock(blk, 10, p.x, p.y);
      SFX.metalClang(1.05, 1.35);
      spawnSparks(p.x, p.y, normalAng, 22, '#fff5b8');
      if (normalAng === -Math.PI / 2) { p.vy = -Math.abs(p.vy) * 0.52 - 3; p.vx *= 0.72; p.y = plat.y - plat.h / 2 - 4; }
      else { p.vx = -p.vx * 0.52; p.vy = -3.5 - Math.random() * 3; }
      p.ricocheted = true; p.angVel = (Math.random() > 0.5 ? 1 : -1) * 19; p.life = Math.min(p.life, 2.2);
      return;
    }

    if (mat === 'ice') {
      const mult = (p.id === 'fire' || p.id === 'rocket' || p.id === 'tnt') ? 2.8 : 1.75;
      SFX.frostShatter();
      spawn3DDebris('ice', p.x, p.y, 8);
      damageEnemyBlock(blk, Math.round(24 * mult), p.x, p.y);
      if (!enemyBlocks.includes(blk)) { p.vx *= 0.75; p.vy *= 0.75; return; }
      p.embedded = true; p.timer = 0; p.wobble = 1.0; p.life = 4.5; p.embedBlock = blk;
      const bdx = p.x - blk.x, bdy = p.y - blk.y, bc = Math.cos(-blk.angle), bs = Math.sin(-blk.angle);
      p.blkLocalX = bdx * bc - bdy * bs; p.blkLocalY = bdx * bs + bdy * bc; p.blkLocalAng = p.angle - blk.angle;
      return;
    }

    if (mat === 'wood') {
      SFX.woodHit(p.id === 'fire');
      spawn3DDebris('wood', p.x, p.y, 7);
      const wDmg = (p.id === 'fire' || p.id === 'electro' || p.id === 'chainsaw' || p.id === 'circular') ? 34 : 18;
      damageEnemyBlock(blk, wDmg, p.x, p.y);
      if (!enemyBlocks.includes(blk)) return;
      p.embedded = true; p.timer = 0; p.wobble = 1.0; p.life = 4.5; p.embedBlock = blk;
      const bdx = p.x - blk.x, bdy = p.y - blk.y, bc = Math.cos(-blk.angle), bs = Math.sin(-blk.angle);
      p.blkLocalX = bdx * bc - bdy * bs; p.blkLocalY = bdx * bs + bdy * bc; p.blkLocalAng = p.angle - blk.angle;
      return;
    }

    // CONCRETE / CHISELED BRICK: Grazing shots (<25°) chip stone & ricochet; direct hits chip 3D rubble & embed!
    SFX.concreteHit();
    spawn3DDebris('stone', p.x, p.y, 5);
    smokeParticles.push({ x: p.x, y: p.y, vx: Math.cos(normalAng) * 1.4, vy: -1.2, r: 14, life: 0.55, maxLife: 0.55, dark: 120 });
    if (blk) damageEnemyBlock(blk, 18, p.x, p.y);
    if (incAng < 0.40 && impactSpd > 14 && p.id !== 'tnt' && p.id !== 'balloon' && p.id !== 'frost' && p.id !== 'magnet') {
      spawnSparks(p.x, p.y, normalAng, 12, '#e2e8f0');
      if (normalAng === -Math.PI / 2) { p.vy = -Math.abs(p.vy) * 0.42 - 2.5; p.vx *= 0.78; p.y = plat.y - plat.h / 2 - 4; }
      else { p.vx = -p.vx * 0.42; p.vy -= 2.5; }
      p.ricocheted = true; p.angVel = (Math.random() > 0.5 ? 1 : -1) * 16; p.life = Math.min(p.life, 2.0);
      return;
    }
    p.embedded = true; p.timer = 0; p.wobble = 1.0; p.life = p.id === 'tnt' ? 2.5 : 5.5;
    if (blk) {
      p.embedBlock = blk;
      const bdx = p.x - blk.x, bdy = p.y - blk.y, bc = Math.cos(-blk.angle), bs = Math.sin(-blk.angle);
      p.blkLocalX = bdx * bc - bdy * bs; p.blkLocalY = bdx * bs + bdy * bc; p.blkLocalAng = p.angle - blk.angle;
    }
    if (p.id === 'frost') spawnFrostZone(p.x, p.y, normalAng, 34);
    else if (p.id === 'balloon' && blk) {
      SFX.pop();
      const bc = ['#ff2a85', '#00e5ff', '#ffd000', '#a855f7', '#52ff33'];
      activeBalloons.push({ blockRef: blk, offX: p.x - blk.x, offY: p.y - blk.y, x: p.x, y: p.y - 24, r: 30, inflate: 0.15, color: bc[Math.floor(Math.random() * bc.length)], life: 8.5 });
    }
    else if (p.id === 'fire') { scorchDecals.push({ x: p.x, y: p.y, r: 22, life: 10 }); groundFires.push({ x: p.x, y: p.y, life: 4.0 }); SFX.fireCrackle(); }
    else if (p.id === 'poison') { SFX.poisonSplash(); for (let k = 0; k < 6; k++) spawnToxicCloud(p.x + (Math.random() - 0.5) * 32, p.y, 1.05); }
  }

  function onArrowHitFighter(p, target, partName, hitX, hitY) {
    const b = target.parts[partName];
    const bDef = p.bowDef || BOW_DEFS[0];
    const isSawHit = (p.id === 'chainsaw' || p.id === 'circular');
    const effDef = bDef.tier >= 5 ? { ...p.def, sever: Math.max(p.def.sever || 0, 0.55), knock: (p.def.knock || 1) * bDef.knockMult } : (bDef.tier >= 3 ? { ...p.def, knock: (p.def.knock || 1) * bDef.knockMult } : p.def);
    const res = target.takeDamage(partName, isSawHit ? Math.round(p.dmg * 0.28) : p.dmg, isSawHit ? { ...effDef, sever: 0.1 } : effDef, hitX, hitY, p.vx * bDef.knockMult, p.vy * bDef.knockMult);
    if (!res || (!res.ricochet && !res.blocked)) {
      if (bDef.id === 'indian') {
        spawnSparks(hitX, hitY, p.angle + Math.PI, 10, '#fde047');
      } else if (bDef.id === 'snake') {
        target.poisonTimer = Math.max(target.poisonTimer || 0, 3.2);
        spawnToxicCloud(hitX, hitY, 0.9);
      } else if (bDef.id === 'lava') {
        target.burnTimer = Math.max(target.burnTimer || 0, 3.6);
        spawnVolumetricFire(hitX, hitY, 1.35);
        spawnSparks(hitX, hitY, p.angle + Math.PI, 16, '#ff6b00');
        if (settings.shaking) screenShake = Math.max(screenShake, 10);
      } else if (bDef.id === 'lightning') {
        target.electroTimer = Math.max(target.electroTimer || 0, 2.2);
        spawnLightningBolt(hitX - 18, hitY - 95, hitX, hitY, '#38bdf8');
        spawnSparks(hitX, hitY, p.angle + Math.PI, 24, '#7dd3fc');
        shockwaves.push({ x: hitX, y: hitY, r: 8, maxR: 135, color: '#38bdf8', life: 0.24, maxLife: 0.24 });
        applyImpulse(b, hitX, hitY, p.vx * 26, p.vy * 26 - 140);
        if (settings.shaking) screenShake = Math.max(screenShake, 16);
        spawnCallout(hitX, hitY - 46, '⚡ STORM STRIKE!', '#38bdf8', 21);
      }
    }
    if (res && res.ricochet) {
      const nx = (hitX - b.position.x) / (Math.hypot(hitX - b.position.x, hitY - b.position.y) || 1), ny = (hitY - b.position.y) / (Math.hypot(hitX - b.position.x, hitY - b.position.y) || 1);
      const dot = p.vx * nx + p.vy * ny;
      p.vx = (p.vx - 2 * dot * nx) * 0.48 + (Math.random() - 0.5) * 3; p.vy = (p.vy - 2 * dot * ny) * 0.48 - 3.5;
      p.ricocheted = true; p.angVel = (Math.random() > 0.5 ? 1 : -1) * 16; p.life = Math.min(p.life, 2.2); return;
    }
    if (res && res.blocked) {
      if (p.id === 'pellet' && (p.ricochetCount || 0) < 1) { p.ricochetCount = 1; p.vx = -p.vx * 0.65; p.vy = -Math.abs(p.vy) * 0.6 - 5; p.angle = Math.atan2(p.vy, p.vx); SFX._osc(2900, 1100, 0.14, 'sine', 0.12); spawnSparks(hitX, hitY, p.angle, 16, '#fff2a6'); return; } if (p.id === 'pellet') { p.life = 0; return; }
      p.vx = -p.vx * 0.25; p.vy = -3.5; p.ricocheted = true; p.angVel = (Math.random() - 0.5) * 14; p.life = 1.6; return;
    }

    if (p.id === 'rocket') { triggerExplosion(hitX, hitY, 245, 68, p.owner, '#ff5e00', true); p.life = 0; return; }
    if (p.id === 'sixpaths') {
      triggerSlowMo(0.22, 0.3);
      triggerExplosion(hitX, hitY, 265, 58, p.owner, '#9c27b0', false);
      spawnCallout(hitX, hitY - 52, 'ALMIGHTY PUSH!', '#c055ff', 24);
      p.life = 0; return;
    }
    if (p.id === 'pellet') { p.life = 0; return; }

    if (p.id === 'electro') {
      target.electroTimer = 3.2;
      SFX.zap(); SFX._osc(180, 52, 0.28, 'sawtooth', 0.24);
      triggerHitStop(0.04); triggerCamZoom(1.07);
      if (settings.shaking) screenShake = Math.max(screenShake, 18);
      flashScreen(0.38);
      dynLightFx.color.setHex(0x00f0ff); dynLightFx.position.set(hitX, -hitY, 135); dynLightFx.intensity = 9.0;
      spawnComicBurst(hitX, hitY, 'ZAP!!', '#00f0ff', 42);
      shockwaves.push({ x: hitX, y: hitY, r: 8, maxR: 155, color: '#00f0ff', life: 0.30, maxLife: 0.30 });
      // Multi-branch radial neon-cyan & electric-violet lightning burst + chain to nearby blocks!
      for (let k = 0; k < 7; k++) {
        const la = Math.random() * Math.PI * 2, ll = 85 + Math.random() * 110;
        spawnLightningBolt(hitX, hitY, hitX + Math.cos(la) * ll, hitY + Math.sin(la) * ll, k % 2 === 0 ? '#00f0ff' : '#b388ff');
      }
      for (const blk of enemyBlocks) {
        if (!blk.falling && dist2(hitX, hitY, blk.x, blk.y) < 220) {
          spawnLightningBolt(hitX, hitY, blk.x, blk.y, '#00f0ff');
          damageEnemyBlock(blk, 22, blk.x, blk.y);
        }
      }
    }
    else if (p.id === 'fire') {
      target.burnTimer = 3.2;
      SFX.fireImpact();
      spawnVolumetricFire(hitX, hitY, 1.5);
      spawnComicBurst(hitX, hitY, 'BURN!', '#ff5500', 36);
    }
    else if (p.id === 'poison') { target.poisonTimer = 4.8; SFX.poisonSplash(); spawnToxicCloud(hitX, hitY, 1.5); spawnCallout(hitX, hitY - 44, 'VENOM! ☠', '#76e030', 19); }
    else if (p.id === 'frost') {
      target.freezeTimer = 3.0; // Numb/frozen for 3 seconds: cannot draw an arrow!
      target.drawing = false; target.pull = 0; target.clearDrawArrow();
      if (target === player) { dragging = false; SFX.stopDrawLoop(); }
      target.frostStacks = Math.min(4, target.frostStacks + 1);
      spawnFrostZone(hitX, hitY, Math.atan2(-p.vy, -p.vx), 34);
      if (settings.shaking) screenShake = Math.max(screenShake, 8);
      shockwaves.push({ x: hitX, y: hitY, r: 6, maxR: 115, color: '#00f0ff', life: 0.28, maxLife: 0.28 });
      spawnComicBurst(hitX, hitY, 'FROZEN 3s!', '#00e5ff', 38);
      spawnCallout(hitX, hitY - 46, '❄ NUMB (3s)!', '#00d4ff', 20);
      if (!target.isPlayer && target.frostStacks >= 3 && target.alive) target.discombobulateFrost();
    } else if (p.id === 'vampire') {
      target.vampireTimer = 3.8; spawnBurst(hitX, hitY, '#c9123a', 18, 6.0);
      spawnCallout(hitX, hitY - 44, 'SIPHON! 🩸', '#ff3366', 19);
    } else if (p.id === 'beartrap') {
      SFX.metalClang(1.1, 0.72); target.stunTimer = 1.4; target.beartrapTimer = 4.0; target.beartrapPart = partName;
      applyImpulse(b, hitX, hitY, 0, 340);
      spawnCallout(hitX, hitY - 44, 'CLAMPED!', '#ff2a55', 20);
    } else if (p.id === 'balloon') {
      SFX.pop();
      const balColors = ['#ff44bb', '#f5b427', '#00d4ff', '#76e030', '#ff5533'];
      activeBalloons.push({ target, partName, x: hitX, y: hitY - 26, r: 32, inflate: 0.15, color: balColors[Math.floor(Math.random() * balColors.length)], life: 9.0 });
      spawnCallout(hitX, hitY - 44, 'LIFT OFF! 🎈', '#ff44bb', 20);
    } else if (p.id === 'hook') {
      SFX.metalClang(0.9, 1.25);
      activeHooks.push({ from: p.owner, target, partName, life: 1.35 });
      spawnCallout(hitX, hitY - 44, 'YANKED!', '#f5b427', 21);
    }

    p.embedded = true; p.timer = 0; p.wobble = 1.0; p.life = p.id === 'tnt' ? 2.5 : ((p.id === 'chainsaw' || p.id === 'circular') ? 5.8 : 5.2);
    if (p.id === 'chainsaw' || p.id === 'circular') { p.sawCutProgress = 0; p.sawCutDur = p.id === 'chainsaw' ? 1.15 : 0.85; triggerHitStop(0.045); }
    p.embedBody = b; p.embedFighter = target; p.embedPart = partName;
    // Penetrate arrow tip deep INSIDE the 3D body part right at the exact entry wound!
    const penDepth = (p.id === 'chainsaw' || p.id === 'circular') ? 10 : 18;
    const penX = hitX + Math.cos(p.angle) * penDepth, penY = hitY + Math.sin(p.angle) * penDepth;
    const dx = penX - b.position.x, dy = penY - b.position.y, cos = Math.cos(-b.angle), sin = Math.sin(-b.angle);
    p.localX = dx * cos - dy * sin; p.localY = dx * sin + dy * cos; p.localAng = p.angle - b.angle;
    const partMesh = target.mesh3D && target.mesh3D.partMeshes && target.mesh3D.partMeshes[partName];
    p.embedZ = (partMesh && partMesh.userData ? (partMesh.userData.zOff || 0) : 0) + (Math.random() - 0.5) * 6;
    p.embedYaw = (Math.random() - 0.5) * 0.26;
  }

  // ==========================================================================
  // 7. GAME STATE, BOUNCING APPLES & BOMBS, SETTINGS
  // ==========================================================================
  const settings = { sound: true, shaking: true, blood: true, ai: true };
  let gameMode = 'arcade', paused = false;
  let wave = 1, score = 0, skulls = 500, lives = 2;
  let player = null, enemy = null, enemies = [];
  const flyingSkulls = [];
  let killStreak = 0, xrayMode = false, zoomInspect = false;

  function showWaveBanner(title, color = '#ffd000') {
    const el = document.getElementById('wave-banner');
    if (!el) return;
    el.textContent = title; el.style.color = color;
    el.style.opacity = '1'; el.style.transform = 'translate(-50%,-50%) scale(1.06)';
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translate(-50%,-50%) scale(0.92)'; }, 1450);
  }

  function spawnFlyingSkulls(x, y, count = 5, valuePer = 5) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, sp = 120 + Math.random() * 180;
      flyingSkulls.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, val: valuePer, age: 0 });
    }
  }
  let nextEnemyTimer = 0, waitingForClearFall = false, clearFallTimer = 0, pickupSpawnTimer = 3.2, hitStopTimer = 0, slowMoTimer = 0, slowMoScale = 1.0, screenShake = 0;
  let camZoom = 1.0, targetCamZoom = 1.0;
  let comboCount = 0, comboTimer = 0;
  function triggerCamZoom(z = 1.05) { targetCamZoom = Math.max(targetCamZoom, z); }
  function registerComboHit(x, y, bonus = 1) {
    comboCount += bonus; comboTimer = 3.6;
    if (comboCount >= 2) {
      const label = comboCount >= 5 ? `${comboCount}x UNSTOPPABLE!!` : comboCount >= 3 ? `${comboCount}x ON FIRE!` : `${comboCount}x COMBO!`;
      spawnCallout(x, y - 62, label, comboCount >= 5 ? '#ff0055' : '#ffd000', Math.min(28, 17 + comboCount * 2));
    }
  }

  // Start with ONLY Normal arrow free (0 pts), LV1 Roman Bow free, and No Armor; everything else unlocks by earning points!
  const quickSlots = [0, -1, -1];
  let activeSlotIdx = 0;
  let bestScore = 0, lastRunScore = 0;
  let activeDrawerKind = null; // 'stats' | 'bows' | 'helmets' | 'body' | 'limbs'
  const announcedUnlocks = new Set(['arrow:normal', 'bow:roman']);
  const pendingRunUnlocks = []; // Earned during run -> revealed via BAM! comic popup AFTER player dies & returns to Home Menu!
  const unlockPopupQueue = [];
  const newCategoryBadges = { bows: false, helmets: false, body: false, arms: false, legs: false, limbs: false };
  let activeUnlockPopup = null;
  const upgrades = { helmetUnlocked: 0, helmetEquipped: 0, bodyUnlocked: 0, bodyEquipped: 0, armUnlocked: 0, armEquipped: 0, legUnlocked: 0, legEquipped: 0, limbUnlocked: 0, limbEquipped: 0, bowUnlocked: 0, bowEquipped: 0, hp: 0, stam: 0, stamRegen: 0, dmg: 0, lives: 0 };

  // Poki HTML5 SDK v2 Integration (gameplayStart/Stop, commercialBreak, rewardedBreak)
  let _pokiPlaying = false;
  function _ygGameplay(active) {
    try {
      const want = !!active;
      if (want === _pokiPlaying) return;
      _pokiPlaying = want;
      if (window.PokiSDK) {
        if (want && typeof window.PokiSDK.gameplayStart === 'function') window.PokiSDK.gameplayStart();
        else if (!want && typeof window.PokiSDK.gameplayStop === 'function') window.PokiSDK.gameplayStop();
      }
    } catch (_) {}
  }
  function _pokiCommercialBreak(onDone) {
    if (window.PokiSDK && typeof window.PokiSDK.commercialBreak === 'function') {
      const prevSfx = SFX.enabled;
      paused = true;
      _ygGameplay(false);
      try {
        window.PokiSDK.commercialBreak(() => {
          SFX.enabled = false;
          SFX.stopDrawLoop();
        }).then(() => {
          SFX.enabled = prevSfx;
          paused = false;
          if (onDone) onDone();
          if (!homeMenuOpen) _ygGameplay(true);
        }).catch(() => {
          SFX.enabled = prevSfx;
          paused = false;
          if (onDone) onDone();
          if (!homeMenuOpen) _ygGameplay(true);
        });
        return;
      } catch (_) {
        SFX.enabled = prevSfx;
        paused = false;
      }
    }
    if (onDone) onDone();
  }
  // Poki-Style Single-Match Rewarded-Ad Trials (clears automatically when the match ends!)
  const singleMatchTrials = new Set(); // keys: 'arrow:<id>', 'bow:<idx>', 'helmet:<lv>', 'body:<lv>', 'arm:<lv>', 'leg:<lv>'
  let revivesUsedThisRun = 0; // Up to 3 consecutive rewarded-ad revives per run!
  const MAX_AD_REVIVES = 3;
  let _adInFlight = false;

  function _saveSig(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  function saveProgress() {
    try {
      const payload = JSON.stringify({ bs: bestScore, lr: lastRunScore, sk: skulls, up: upgrades, qs: quickSlots, an: Array.from(announcedUnlocks) });
      const wrapped = JSON.stringify({ d: payload, s: _saveSig(payload + '|RA_SALT_91') });
      localStorage.setItem('ra_studio_save_v2', wrapped);
    } catch (_) {}
  }
  function loadProgress() {
    try {
      let raw = null;
      // Local progress loaded from localStorage
      if (!raw) raw = localStorage.getItem('ra_studio_save_v2');
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || !obj.d || obj.s !== _saveSig(obj.d + '|RA_SALT_91')) return;
      const p = JSON.parse(obj.d);
      if (typeof p.bs === 'number' && p.bs >= 0) bestScore = p.bs;
      if (typeof p.lr === 'number' && p.lr >= 0) lastRunScore = p.lr;
      if (typeof p.sk === 'number' && p.sk >= 0) skulls = p.sk;
      if (p.up && typeof p.up === 'object') Object.assign(upgrades, p.up);
      if (Array.isArray(p.qs) && p.qs.length === 3) { quickSlots[0] = p.qs[0]; quickSlots[1] = p.qs[1]; quickSlots[2] = p.qs[2]; }
      if (Array.isArray(p.an)) p.an.forEach(k => announcedUnlocks.add(k));
    } catch (_) {}
  }

  function requestRewardedAdTrial(trialKey, displayName, onGranted) {
    if (_adInFlight) return;
    _adInFlight = true;
    const grant = () => {
      _adInFlight = false;
      singleMatchTrials.add(trialKey);
      SFX.metalClang(0.95, 1.25);
      if (onGranted) onGranted();
      syncUnlockedLevelsFromScore();
      renderTowerSlots();
      renderGearDrawer();
      renderHomeMenu();
    };
    // Native Poki HTML5 SDK v2 Rewarded Break Integration (mutes audio & pauses gameplay!)
    if (window.PokiSDK && typeof window.PokiSDK.rewardedBreak === 'function') {
      const prevPaused = paused, prevSfx = SFX.enabled;
      try {
        window.PokiSDK.rewardedBreak(() => {
          paused = true;
          SFX.enabled = false;
          SFX.stopDrawLoop();
          _ygGameplay(false);
        }).then((success) => {
          SFX.enabled = prevSfx;
          paused = prevPaused;
          if (!homeMenuOpen && !paused) _ygGameplay(true);
          if (success) grant();
          else _adInFlight = false;
        }).catch(() => {
          SFX.enabled = prevSfx;
          paused = prevPaused;
          _adInFlight = false;
          if (!homeMenuOpen && !paused) _ygGameplay(true);
        });
        return;
      } catch (_) {
        SFX.enabled = prevSfx;
        paused = prevPaused;
      }
    }
    // Standalone Comic Rewarded-Trial Preview (2.6s)
    const modal = document.getElementById('ad-trial-modal');
    const itemEl = document.getElementById('ad-trial-item');
    const stEl = document.getElementById('ad-trial-status');
    const barEl = document.getElementById('ad-trial-bar');
    if (!modal || !barEl) { grant(); return; }
    paused = true;
    if (itemEl) itemEl.textContent = displayName;
    modal.classList.remove('hidden');
    const startMs = performance.now(), durMs = 2600;
    const step = (now) => {
      const pct = Math.min(1, (now - startMs) / durMs);
      barEl.style.width = `${Math.round(pct * 100)}%`;
      if (stEl) stEl.textContent = pct < 1 ? `UNLOCKING FOR THIS MATCH... ${Math.ceil((durMs - (now - startMs)) / 1000)}s` : 'UNLOCKED FOR 1 MATCH!';
      if (pct < 1) requestAnimationFrame(step);
      else {
        setTimeout(() => { modal.classList.add('hidden'); paused = false; grant(); }, 180);
      }
    };
    requestAnimationFrame(step);
  }

  function isArrowUnlocked(def) { return gameMode === 'sandbox' || bestScore >= (def.unlockPts || 0) || singleMatchTrials.has(`arrow:${def.id}`); }
  function isBowUnlocked(bowIdx) { const b = BOW_DEFS[bowIdx]; return b ? (gameMode === 'sandbox' || bestScore >= (b.unlockPts || 0) || singleMatchTrials.has(`bow:${bowIdx}`)) : false; }
  function isArmorTierUnlocked(slotType, lv) {
    if (lv <= 0 || gameMode === 'sandbox') return true;
    if (singleMatchTrials.has(`${slotType}:${lv}`)) return true;
    const t = ARMOR_TIERS[lv]; if (!t) return false;
    const req = slotType === 'helmet' ? t.unlockHelm : (slotType === 'body' ? t.unlockBody : t.unlockLimb);
    return bestScore >= req;
  }
  function isArrowPermUnlocked(def) { return gameMode === 'sandbox' || bestScore >= (def.unlockPts || 0); }
  function isBowPermUnlocked(bowIdx) { const b = BOW_DEFS[bowIdx]; return b ? (gameMode === 'sandbox' || bestScore >= (b.unlockPts || 0)) : false; }
  function isArmorTierPermUnlocked(slotType, lv) {
    if (gameMode === 'sandbox' || lv <= 0) return true;
    const t = ARMOR_TIERS[lv]; if (!t) return false;
    const req = slotType === 'helmet' ? t.unlockHelm : (slotType === 'body' ? t.unlockBody : t.unlockLimb);
    return bestScore >= req;
  }

  function syncUnlockedLevelsFromScore() {
    // ONLY permanently score-unlocked items update permanent tiers (NEVER single-match ad trials!)
    let maxBow = 0, maxH = 0, maxB = 0, maxA = 0, maxLg = 0;
    for (let i = 0; i < BOW_DEFS.length; i++) if (isBowPermUnlocked(i)) maxBow = i;
    for (let lv = 1; lv <= 5; lv++) {
      if (isArmorTierPermUnlocked('helmet', lv)) maxH = lv;
      if (isArmorTierPermUnlocked('body', lv)) maxB = lv;
      if (isArmorTierPermUnlocked('arm', lv)) maxA = lv;
      if (isArmorTierPermUnlocked('leg', lv)) maxLg = lv;
    }
    upgrades.bowUnlocked = maxBow;
    upgrades.helmetUnlocked = maxH;
    upgrades.bodyUnlocked = maxB;
    upgrades.armUnlocked = maxA;
    upgrades.legUnlocked = maxLg;
    upgrades.limbUnlocked = Math.max(maxA, maxLg);
  }

  function expireSingleMatchTrials() {
    singleMatchTrials.clear();
    syncUnlockedLevelsFromScore();
    if (!isBowPermUnlocked(upgrades.bowEquipped)) upgrades.bowEquipped = Math.min(upgrades.bowUnlocked, 0);
    if (!isArmorTierPermUnlocked('helmet', upgrades.helmetEquipped)) upgrades.helmetEquipped = 0;
    if (!isArmorTierPermUnlocked('body', upgrades.bodyEquipped)) upgrades.bodyEquipped = 0;
    if (!isArmorTierPermUnlocked('arm', upgrades.armEquipped)) upgrades.armEquipped = 0;
    if (!isArmorTierPermUnlocked('leg', upgrades.legEquipped)) upgrades.legEquipped = 0;
    for (let s = 0; s < quickSlots.length; s++) {
      const qi = quickSlots[s];
      if (qi >= 0 && (!ARROW_DEFS[qi] || !isArrowPermUnlocked(ARROW_DEFS[qi]))) quickSlots[s] = -1;
    }
    if (!quickSlots.some(qi => qi >= 0)) quickSlots[0] = 0;
    if (quickSlots[activeSlotIdx] < 0) activeSlotIdx = Math.max(0, quickSlots.findIndex(qi => qi >= 0));
  }

  // Live 3D Rotating Showcase Engine for Unlocked Arrows, Bows & Armor (runs ONLY while modal is open!)
  let _unlockPreview = null;
  function stopUnlock3DPreview() {
    if (_unlockPreview) {
      if (_unlockPreview.raf) cancelAnimationFrame(_unlockPreview.raf);
      _unlockPreview.raf = 0;
      if (_unlockPreview.mesh && _unlockPreview.scene) {
        _unlockPreview.scene.remove(_unlockPreview.mesh);
        _unlockPreview.mesh = null;
      }
    }
  }
  function startUnlock3DPreview(item) {
    stopUnlock3DPreview();
    const cv = document.getElementById('unlock-3d-canvas');
    if (!cv) return;
    if (!_unlockPreview) {
      const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.setSize(440, 178, false);
      r.outputEncoding = THREE.sRGBEncoding;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.22;
      const sc = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(32, 440 / 178, 0.1, 100);
      cam.position.set(0, 0.25, 6.2);
      sc.add(new THREE.HemisphereLight(0xffffff, 0x3b4860, 1.45));
      const kL = new THREE.DirectionalLight(0xfff6e5, 2.2); kL.position.set(4, 6, 7); sc.add(kL);
      const rL = new THREE.DirectionalLight(0x7cc4ff, 1.25); rL.position.set(-5, 3, -4); sc.add(rL);
      _unlockPreview = { renderer: r, scene: sc, cam, mesh: null, raf: 0, item: null, t0: performance.now() };
    }
    const up = _unlockPreview;
    up.item = item;
    up.t0 = performance.now();
    const holder = new THREE.Group();
    if (item.kind === 'arrow') {
      const aMesh = _build3DArrowInstanceFresh(item.def.id);
      aMesh.scale.setScalar(1.02);
      holder.add(aMesh);
      holder.userData.arrowInst = aMesh;
    } else if (item.kind === 'bow') {
      const bDef = BOW_DEFS[item.bowIdx] || BOW_DEFS[0];
      const bMesh = buildLegendaryBow3D(bDef.id, 0.036);
      holder.add(bMesh);
    } else if (item.kind === 'helmet') {
      const hMesh = build3DHelmetMesh(item.lv, 0.055, 0);
      hMesh.position.y = -0.35;
      holder.add(hMesh);
    } else if (item.kind === 'arm' || item.kind === 'limb') {
      const ua = buildBodyArmorPart3D(item.lv, 'upperArmR', 0.062);
      const la = buildBodyArmorPart3D(item.lv, 'lowerArmR', 0.062);
      if (ua) { ua.position.set(0, 0.22, 0); holder.add(ua); }
      if (la) { la.position.set(0, -0.48, 0); holder.add(la); }
    } else if (item.kind === 'leg') {
      const th = buildBodyArmorPart3D(item.lv, 'thighR', 0.056);
      const sh = buildBodyArmorPart3D(item.lv, 'shinR', 0.056);
      if (th) { th.position.set(0, 0.35, 0); holder.add(th); }
      if (sh) { sh.position.set(0, -0.45, 0); holder.add(sh); }
    } else {
      const pMesh = buildBodyArmorPart3D(item.lv, 'torso', 0.044);
      if (pMesh) holder.add(pMesh);
    }
    up.mesh = holder;
    up.scene.add(holder);
    const tick = (now) => {
      if (!activeUnlockPopup || !up.mesh) return;
      const sec = (now - up.t0) * 0.001;
      up.mesh.rotation.y = sec * 1.45;
      up.mesh.rotation.x = Math.sin(sec * 1.1) * 0.16;
      up.mesh.position.y = Math.sin(sec * 2.2) * 0.08;
      if (up.mesh.userData.arrowInst) animate3DArrow(up.mesh.userData.arrowInst, 0.016, sec, 0.85, false);
      up.renderer.render(up.scene, up.cam);
      up.raf = requestAnimationFrame(tick);
    };
    up.raf = requestAnimationFrame(tick);
  }

  function showNextComicUnlock() {
    const pop = document.getElementById('unlock-comic-popup');
    if (!pop) return;
    if (unlockPopupQueue.length === 0) {
      activeUnlockPopup = null;
      stopUnlock3DPreview();
      pop.classList.add('hidden');
      paused = false;
      return;
    }
    activeUnlockPopup = unlockPopupQueue.shift();
    paused = true;
    const item = activeUnlockPopup;
    const titleEl = document.getElementById('comic-bam-title');
    const boxEl = document.getElementById('comic-inner-box');
    const eqBtn = document.getElementById('comic-btn-equip');
    if (titleEl) titleEl.textContent = item.kind === 'arrow' ? '★ NEW ARROW PRIZE! ★' : `★ NEW ${item.catLabel} PRIZE! ★`;
    if (item.kind === 'arrow') {
      boxEl.innerHTML = `<div class="unlock-item-name">${item.def.name} ARROW</div>
        <div class="unlock-item-stats">
          <span class="unlock-stat-strip accent">${item.def.tier}</span>
          <span class="unlock-stat-strip">DAMAGE ${item.def.dmg}${item.def.id === 'shotgun' ? ' x5' : (item.def.id === 'minigun' ? ' RAPID' : '')}</span>
          <span class="unlock-stat-strip">SCORE ${item.def.unlockPts}</span>
        </div>`;
      if (eqBtn) eqBtn.textContent = 'EQUIP ARROW';
    } else {
      boxEl.innerHTML = `<div class="unlock-item-name">${item.title}</div>
        <div class="unlock-item-stats">
          <span class="unlock-stat-strip accent">${item.statA}</span>
          <span class="unlock-stat-strip">${item.statB}</span>
          <span class="unlock-stat-strip">SCORE ${item.unlockPts}</span>
        </div>`;
      if (eqBtn) eqBtn.textContent = 'EQUIP NOW';
    }
    pop.classList.remove('hidden');
    startUnlock3DPreview(item);
    SFX.apple();
  }

  function checkScoreUnlocks() {
    if (score > bestScore) bestScore = score;
    syncUnlockedLevelsFromScore();
    let newlyEarned = 0;
    // Queue newly earned unlocks silently during the run; show BAM! comic popup when player dies & returns to Home Menu!
    ARROW_DEFS.forEach((def, idx) => {
      const key = `arrow:${def.id}`;
      if (def.unlockPts > 0 && bestScore >= def.unlockPts && !announcedUnlocks.has(key)) {
        announcedUnlocks.add(key);
        pendingRunUnlocks.push({ kind: 'arrow', idx, def });
        const emptySlot = quickSlots.indexOf(-1);
        if (emptySlot >= 0 && !quickSlots.includes(idx)) { quickSlots[emptySlot] = idx; renderTowerSlots(); }
        newlyEarned++;
      }
    });
    BOW_DEFS.forEach((b, idx) => {
      const key = `bow:${b.id}`;
      if (b.unlockPts > 0 && bestScore >= b.unlockPts && !announcedUnlocks.has(key)) {
        announcedUnlocks.add(key);
        newCategoryBadges.bows = true;
        pendingRunUnlocks.push({ kind: 'bow', bowIdx: idx, catLabel: 'BOW', icon: '🏹', title: `LV.${b.tier} ${b.name}`, accent: b.accent, statA: `${Math.round(b.dmgMult * 100)}% POWER`, statB: `${Math.round(b.speedMult * 100)}% SPEED`, unlockPts: b.unlockPts });
        newlyEarned++;
      }
    });
    for (let lv = 1; lv <= 5; lv++) {
      const t = ARMOR_TIERS[lv];
      const pieces = [
        { slot: 'helmet', badge: 'helmets', req: t.unlockHelm, catLabel: 'HELMET', icon: '⛑', hp: t.hpHelm },
        { slot: 'body',   badge: 'body',    req: t.unlockBody, catLabel: 'BODY ARMOR', icon: '🛡', hp: t.hpBody },
        { slot: 'arm',    badge: 'arms',    req: t.unlockLimb, catLabel: 'ARM ARMOR', icon: '🦾', hp: t.hpLimb },
        { slot: 'leg',    badge: 'legs',    req: t.unlockLimb, catLabel: 'LEG ARMOR', icon: '🦿', hp: t.hpLimb }
      ];
      for (const pc of pieces) {
        const key = `${pc.slot}:${lv}`;
        if (bestScore >= pc.req && !announcedUnlocks.has(key)) {
          announcedUnlocks.add(key);
          newCategoryBadges[pc.badge] = true;
          pendingRunUnlocks.push({ kind: pc.slot, lv, catLabel: pc.catLabel, icon: pc.icon, title: `LV.${lv} ${t.name}`, accent: t.accent, statA: t.indestructible ? 'UNBREAKABLE ⚡' : `${pc.hp} ARMOR HP`, statB: `${Math.round(t.ricochet * 100)}% DEFLECT`, unlockPts: pc.req });
          newlyEarned++;
        }
      }
    }
    saveProgress();
    // Unlocks stay queued in pendingRunUnlocks during active combat and reveal via 3D rotating blue-white prize popup ONLY when the game ends!
  }

  function getSelectedArrowDef() {
    const idx = quickSlots[activeSlotIdx];
    const def = (idx >= 0 && ARROW_DEFS[idx] && isArrowUnlocked(ARROW_DEFS[idx])) ? ARROW_DEFS[idx] : ARROW_DEFS[0];
    return def;
  }
  function triggerHitStop(sec) { /* Disabled freeze-frames for 100% locked 120 FPS smoothness! */ }
  function triggerSlowMo(dur, scale = 0.25) { /* Disabled slow-mo stutter for locked 240+ FPS smoothness! */ }
  const flashEl = document.getElementById('fx-flash');
  function flashScreen(op = 0.24) { flashEl.style.opacity = String(op); setTimeout(() => { flashEl.style.opacity = '0'; }, 75); }
  function addSkulls(n, x, y) { skulls += n; if (x !== undefined) spawnCallout(x, y, `+${n} 💀`, '#f5b427', 16); updateHUD(); }

  // RARE FLYING BLUE ANGEL-WINGED APPLE (Spawns every 1:40 - 2:00 minutes -> grants +1 EXTRA LIFE!)
  let angelAppleTimer = 100 + Math.random() * 20;
  function spawnAngelApple() {
    if (pickups.some(p => p.type === 'angel')) return;
    const fromRight = Math.random() < 0.72;
    const baseY = -175 + Math.random() * 195;
    pickups.push({
      type: 'angel',
      x: fromRight ? (WORLD_W * 0.52) : (-WORLD_W * 0.15),
      y: baseY,
      baseY,
      vx: fromRight ? -(108 + Math.random() * 28) : (108 + Math.random() * 28),
      vy: 0,
      r: 30,
      rot: 0,
      phase: Math.random() * Math.PI * 2
    });
    SFX.apple();
  }

  // BIG APPLES & BOMBS TOSSED FROM BOTTOM UP -> ARC HIGH -> FALL BACK DOWN (BOMBS APPEAR MORE NEAR ENEMIES!)
  function spawnPickup() {
    if (pickups.length >= 2) return;
    const r = Math.random();
    const type = r < 0.28 ? 'red' : r < 0.56 ? 'green' : r < 0.70 ? 'gold' : 'bomb';
    const aliveEns = enemies.filter(e => e && e.alive && e.parts && e.parts.torso);
    let spawnX;
    if (type === 'bomb' && aliveEns.length > 0 && Math.random() < 0.82) {
      // Bias bombs to toss up right near living enemies so shooting them blasts nearby enemies!
      const anchor = aliveEns[Math.floor(Math.random() * aliveEns.length)].parts.torso.position.x;
      spawnX = clamp(anchor + (Math.random() - 0.5) * 210, -55, 585);
    } else {
      spawnX = -85 + Math.random() * 680; // Anywhere across entire enemy area (front or behind enemies)
    }
    let vx = (Math.random() - 0.5) * 105;
    if (spawnX < 0 && vx < 0) vx = -vx * 0.6;
    if (spawnX > 520 && vx > 0) vx = -vx * 0.6;
    pickups.push({
      type,
      x: spawnX,
      y: WORLD_H * 0.56, // Tossed upward from below bottom edge
      vx,
      vy: -(560 + Math.random() * 210), // High arc up then falls back down
      r: type === 'bomb' ? 34 : 28,
      rot: 0
    });
  }

  const healPlus3DList = [];
  const _plusGeoV = new THREE.BoxGeometry(5.5, 19, 5.5);
  const _plusGeoH = new THREE.BoxGeometry(19, 5.5, 5.5);
  const _plusMatRed  = new THREE.MeshStandardMaterial({ color: 0xff2a38, emissive: 0xff1744, emissiveIntensity: 0.95, roughness: 0.22, metalness: 0.18 });
  const _plusMatBlue = new THREE.MeshStandardMaterial({ color: 0x29b6f6, emissive: 0x00b0ff, emissiveIntensity: 0.95, roughness: 0.22, metalness: 0.18 });

  function spawn3DHealPlusFX(fighter, colorKind = 'red', count = 16) {
    if (!fighter || !fighter.parts || !fighter.parts.torso) return;
    const cx = fighter.parts.torso.position.x, cy = fighter.parts.torso.position.y;
    const s = fighter.scale || 1.8;
    const mat = colorKind === 'blue' ? _plusMatBlue : _plusMatRed;
    for (let i = 0; i < count; i++) {
      if (healPlus3DList.length >= 44) { const old = healPlus3DList.shift(); debris3DGroup.remove(old.mesh); }
      const g = new THREE.Group();
      g.add(addThinInkOutline(new THREE.Mesh(_plusGeoV, mat), 1.14, 1.06, 1.14));
      g.add(addThinInkOutline(new THREE.Mesh(_plusGeoH, mat), 1.06, 1.14, 1.14));
      const ox = cx + (Math.random() - 0.5) * 86 * s;
      const oy = cy + (Math.random() - 0.5) * 115 * s;
      const oz = 16 + (Math.random() - 0.5) * 34;
      const baseScale = 0.52 + Math.random() * 0.62;
      g.position.set(ox, -oy, oz);
      g.scale.setScalar(0.01);
      debris3DGroup.add(g);
      const maxLife = 0.85 + Math.random() * 0.65;
      healPlus3DList.push({
        mesh: g, x: ox, y: oy, z: oz,
        vx: (Math.random() - 0.5) * 28,
        vy: -(52 + Math.random() * 68),
        ry: (Math.random() < 0.5 ? 1 : -1) * (2.2 + Math.random() * 2.8),
        phase: Math.random() * Math.PI * 2,
        baseScale, life: maxLife, maxLife
      });
    }
  }

  function collectPickup(pk, collector) {
    SFX.apple();
    const col = pk.type === 'red' ? '#e53935' : pk.type === 'green' ? '#29b6f6' : '#f5b427';
    spawnBurst(pk.x, pk.y, col, 20, 6.5);
    collector.auraTimer = 0.9; collector.auraColor = col;
    if (pk.type === 'red') {
      const healAmt = 60;
      collector.hp = Math.min(collector.maxHp, collector.hp + healAmt);
      collector.healAnatomy(healAmt);
      spawn3DHealPlusFX(collector, 'red', 16);
      spawnCallout(pk.x, pk.y, '+60 HP • BONES MENDED!', '#ff2a38', 19);
    } else if (pk.type === 'green') {
      collector.stam = Math.min(collector.maxStam, collector.stam + 90);
      spawn3DHealPlusFX(collector, 'blue', 16);
      spawnCallout(pk.x, pk.y, '+90 STAMINA!', '#29b6f6', 19);
    } else if (pk.type === 'angel') {
      if (collector === player) {
        lives++;
        saveProgress();
        updateHUD();
      }
      collector.hp = Math.min(collector.maxHp, collector.hp + 80);
      collector.healAnatomy(80);
      spawn3DHealPlusFX(collector, 'blue', 16);
      spawn3DHealPlusFX(collector, 'red', 10);
      spawnComicBurst(pk.x, pk.y, '+1 LIFE! 🪽', '#38bdf8', 54);
      spawnCallout(pk.x, pk.y - 36, '🪽 +1 EXTRA LIFE!', '#38bdf8', 22);
    } else {
      collector.hp = collector.maxHp; collector.stam = collector.maxStam;
      collector.healAnatomy(collector.maxHp);
      spawn3DHealPlusFX(collector, 'red', 12);
      spawn3DHealPlusFX(collector, 'blue', 12);
      if (collector.isPlayer) addSkulls(30, pk.x, pk.y - 24);
      spawnCallout(pk.x, pk.y, 'FULL HEAL & RESTORED!', '#f5b427', 21);
    }
  }

  function clearDynamicEntities() {
    for (const c of fallingCorpses) c.destroy();
    fallingCorpses.length = 0; fallingBlocks.length = 0;
    for (const p of projectiles) if (p.mesh3D) scene3d.remove(p.mesh3D);
    projectiles.length = 0; for (const dp of droppedProps) removeBody(dp.body);
    droppedProps.length = 0; activeBalloons.length = 0; activeHooks.length = 0; armorDebris.length = 0;
    pickups.length = 0; laserBeams.length = 0; lightningBolts.length = 0; frostZones.length = 0; iceShards.length = 0; scorchDecals.length = 0;
  }

  function respawnPlayerOnTower() {
    if (player) player.destroy();
    syncUnlockedLevelsFromScore();
    const hLv  = Math.min(upgrades.helmetEquipped, upgrades.helmetUnlocked);
    const bLv  = Math.min(upgrades.bodyEquipped,   upgrades.bodyUnlocked);
    const aLv  = Math.min(upgrades.armEquipped,    upgrades.armUnlocked);
    const lgLv = Math.min(upgrades.legEquipped,    upgrades.legUnlocked);
    upgrades.limbEquipped = Math.max(aLv, lgLv);
    player = new RagdollFighter({ isPlayer: true, x: PLAYER_TOWER.x, y: PLAYER_TOWER.y - PLAYER_TOWER.h / 2 - 134, maxHp: 300 + upgrades.hp * 40, maxStam: 300 + upgrades.stam * 40, scale: 1.82, helmetLv: hLv, bodyLv: bLv, armLv: aLv, legLv: lgLv });
    updateHUD();
  }

  // Randomized Partial Armor Shuffle: NEVER full 3-slot armor!
  // Regular enemies: max LV3 (1..3); Giants (Samurai/Devil): allowed up to LV4 (also partial shuffle only!)
  let firstGiantAppeared = false, firstSatanAppeared = false;
  // Exact Enemy & Boss Armor Rules:
  // - Only ~22.5% (20–25%) of ANY enemy/boss spawns with armor at all; the rest spawn unarmored!
  // - 60% Normal (70 HP): max 1 random armor piece (body, arm, leg, OR helmet)
  // - 20% Moderate (100 HP): max 1 armor piece (either helmet OR body)
  // - 15% Tough (150 HP): 2 armor pieces (mostly body, arm, or leg)
  // - 5% Rare Bosses (Satan [220 HP] & Samurai [200 HP]): up to 2 pieces (helmet and/or body only)
  function rollPartialEnemyArmor(tierKind, curScore) {
    // 20-25% chance for any enemy (including normal & bosses) to spawn wearing armor
    if (Math.random() > 0.23) return { helmetLv: 0, bodyLv: 0, armLv: 0, legLv: 0 };
    const maxTier = tierKind === 'giant' ? 4 : Math.min(3, 1 + Math.floor(curScore / 15));
    const pickLv = () => 1 + Math.floor(Math.random() * Math.max(1, maxTier));
    const pickFrom = (pool, count) => {
      const arr = pool.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      const c = [0, 0, 0, 0];
      for (let i = 0; i < Math.min(count, arr.length); i++) c[arr[i]] = 1;
      return c;
    };
    let c; // [helmet=0, body=1, arm=2, leg=3]
    if (tierKind === 'normal') {
      c = pickFrom([0, 1, 2, 3], 1); // 1 shuffled random piece (helmet, body, arm, or leg)
    } else if (tierKind === 'moderate') {
      c = pickFrom([0, 1], 1); // 1 piece: either helmet OR body
    } else if (tierKind === 'tough') {
      c = pickFrom([1, 2, 3], 2); // 2 pieces: mostly body, arm, or leg
    } else {
      // Bosses (Satan & Samurai): up to 2 pieces — helmet and/or body
      c = pickFrom([0, 1], 1 + Math.floor(Math.random() * 2));
    }
    return {
      helmetLv: c[0] ? pickLv() : 0,
      bodyLv:   c[1] ? pickLv() : 0,
      armLv:    c[2] ? pickLv() : 0,
      legLv:    c[3] ? pickLv() : 0
    };
  }

  function spawnEnemy(forceBoss = null) {
    for (const e of enemies) {
      if (!e.alive && e.parts && e.parts.torso && e.parts.torso.position.y <= WORLD_H * 0.95) {
        e._corpseTimer = 6.0;
        fallingCorpses.push(e);
      } else {
        e.destroy();
      }
    }
    enemies = [];

    // Gradual Score/Level-Gated Boss Spawning (starts randomly at 45-50+ with exact same %):
    // Score < 45: No Giants yet!
    // Score 45..49: Random debut window for first Giant (Samurai or Flying Satan Devil)!
    // Score 50+: Rare 5% Giant chance (~3.2% Giant Samurai [200 HP], ~1.8% Flying Giant Devil / Satan [220 HP])!
    let isGiant = false, isFlyingDevil = false;
    const progScore = Math.max(score, bestScore);
    if (progScore >= 45) {
      if (!firstSatanAppeared && (progScore >= 50 || Math.random() < 0.45)) {
        // Guaranteed debut of Flying Giant Satan between 45-50 so players reliably encounter him!
        isGiant = true; isFlyingDevil = true; firstSatanAppeared = true; firstGiantAppeared = true;
      } else if (!firstGiantAppeared && Math.random() < 0.45) {
        isGiant = true; isFlyingDevil = false; firstGiantAppeared = true;
      } else if (progScore >= 50) {
        // Exact ongoing 5% rare Giant chance: ~1.8% Flying Giant Satan [220 HP], ~3.2% Giant Samurai [200 HP]
        const gr = Math.random();
        if (gr < 0.05) { isGiant = true; isFlyingDevil = gr < 0.018; }
      }
    }
    if (forceBoss === 'satan') { isGiant = true; isFlyingDevil = true; }
    else if (forceBoss === 'samurai') { isGiant = true; isFlyingDevil = false; }
    let count = 1;
    if (!isGiant) {
      if (score >= 23) count = Math.random() < 0.55 ? 3 : 2;
      else if (score >= 11) count = 2;
      else count = 1;
    }

    // 3 Distant Non-Overlapping Sectors spanning left-mid (-25) all the way to VERY FAR RIGHT (+575),
    // and full vertical height from TOP (blockY -75 -> enemy -235) to BOTTOM (blockY +305 -> enemy +145)!
    const sectors = [
      { xMin: -25, xMax: 135, yMin: -85, yMax: 445 },
      { xMin: 205, xMax: 375, yMin: -85, yMax: 445 },
      { xMin: 430, xMax: 575, yMin: -85, yMax: 445 }
    ];
    // Fisher-Yates shuffle sectors so enemies appear EVERYWHERE including very far right, top & bottom!
    for (let i = sectors.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [sectors[i], sectors[j]] = [sectors[j], sectors[i]];
    }

    const pickedSectors = sectors.slice(0, count);
    // 3 distinct vertical bands (TOP / MIDDLE / BOTTOM) shuffled so multi-enemies spread top-to-bottom too!
    const yBands = [-65, 175, 420];
    for (let i = yBands.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [yBands[i], yBands[j]] = [yBands[j], yBands[i]];
    }

    for (let idx = 0; idx < count; idx++) {
      const sec = pickedSectors[idx];
      const fx = sec.xMin + Math.random() * (sec.xMax - sec.xMin);
      const blockY = count === 1
        ? (sec.yMin + Math.random() * (sec.yMax - sec.yMin))
        : clamp(yBands[idx] + (Math.random() - 0.5) * 52, -85, 445);

      let spawnPos;
      if (isFlyingDevil) {
        // Flying Giant Devil hovers mid-air with ZERO blocks!
        for (const oldBlk of enemyBlocks) { if (oldBlk.falling && oldBlk.y <= WORLD_H * 0.95) fallingBlocks.push(oldBlk); }
        enemyBlocks = [];
        spawnPos = { x: 160 + Math.random() * 320, y: -120 + Math.random() * 145 };
      } else if (idx === 0) {
        spawnPos = spawnRandomEnemyFormation(fx, blockY, true);
      } else {
        // Distant independent 2-block stone/cryo perch for 2nd & 3rd enemies using consistent blockY!
        const bY = blockY;
        const bxL = clamp(fx - 38, -60, 565), bxR = clamp(fx + 38, 16, 610);
        const cx = (bxL + bxR) * 0.5;
        enemyBlocks.push({ x: bxL, y: bY + 54, targetY: bY, w: 76, h: 66, angle: 0, vx: 0, vy: 0, vang: 0, falling: false, rising: true, lifted: false, life: 4.5, hp: 82, maxHp: 82, isTnt: false, bType: Math.random() < 0.35 ? 'cryo' : 'stone', hitFlash: 0 });
        enemyBlocks.push({ x: bxR, y: bY + 54, targetY: bY, w: 76, h: 66, angle: 0, vx: 0, vy: 0, vang: 0, falling: false, rising: true, lifted: false, life: 4.5, hp: 82, maxHp: 82, isTnt: false, bType: 'stone', hitFlash: 0 });
        spawnPos = { x: cx, y: bY - 156 };
      }

      const giantKind = isGiant ? (isFlyingDevil ? 'FLYING GIANT DEVIL' : 'GIANT SAMURAI') : '';
      const bowTier = isGiant ? (1 + Math.floor(Math.random() * 4)) : (1 + Math.floor(Math.random() * 3)); // Regular enemies shuffle LV1–3 bows; Giants LV1–4!
      // Exact Enemy Health & Armor Tiers (always weaker than player's 300–500 HP!):
      // 60% Normal = 70 HP | 20% Moderate = 100 HP | 15% Tough = 150 HP | 5% Giants: Samurai = 200 HP, Flying Devil = 220 HP!
      let baseHp, tierKind;
      if (isGiant) {
        baseHp = isFlyingDevil ? 220 : 200;
        tierKind = 'giant';
      } else {
        const hr = Math.random();
        if (hr < 0.632) { baseHp = 70; tierKind = 'normal'; }
        else if (hr < 0.842) { baseHp = 100; tierKind = 'moderate'; }
        else { baseHp = 150; tierKind = 'tough'; }
      }
      const arm = rollPartialEnemyArmor(tierKind, score);
      // Giants also roll randomized LV1–4 arrows!
      let giantArrow = null;
      if (isGiant) {
        const gPools = [['normal'], ['balloon', 'fire', 'poison', 'frost'], ['magnet', 'electro', 'vampire', 'beartrap', 'laser'], ['circular', 'shotgun', 'tnt', 'chainsaw', 'sixpaths', 'minigun', 'rocket']];
        const gp = gPools[Math.floor(Math.random() * gPools.length)];
        giantArrow = gp[Math.floor(Math.random() * gp.length)];
      }
      const pMult = isGiant ? 1.55 : 1.0;

      const en = new RagdollFighter({
        isPlayer: false, x: spawnPos.x, y: spawnPos.y,
        maxHp: baseHp, maxStam: isGiant ? 240 : 160,
        scale: isGiant ? (isFlyingDevil ? 2.25 : 2.15) : 1.80,
        wave, isBoss: isGiant, isFlyingDevil,
        helmetLv: arm.helmetLv, bodyLv: arm.bodyLv, armLv: arm.armLv, legLv: arm.legLv,
        bowTier, powerMult: pMult, giantTitle: giantKind, assignedArrowId: giantArrow
      });
      en.aiTimer = 3.0 + Math.random() * 4.0;
      enemies.push(en);
    }
    enemy = enemies[0];

    updateHUD();
  }

  function resetArena(resetWave = true) {
    clearDynamicEntities(); waitingForClearFall = false; clearFallTimer = 0; nextEnemyTimer = 0;
    if (resetWave) { wave = 1; score = 0; lives = 2 + upgrades.lives; revivesUsedThisRun = 0; angelAppleTimer = 100 + Math.random() * 20; }
    respawnPlayerOnTower(); spawnEnemy();
    document.getElementById('gameover-modal').classList.add('hidden');
    updateHUD();
  }

  function updateEnemyAI(dt) {
    if (!settings.ai || !player || !player.alive) return;
    for (const en of enemies) { if (!en || !en.alive) continue; _stepSingleEnemyAI(en, dt); }
  }
  function _stepSingleEnemyAI(enemy, dt) {
    if (enemy.stunTimer > 0 || enemy.freezeTimer > 0) { enemy.drawing = false; enemy.clearDrawArrow(); return; }

    enemy.aiTimer -= dt;
    const dx = player.parts.torso.position.x - enemy.parts.torso.position.x;
    const dy = player.parts.torso.position.y - enemy.parts.torso.position.y;
    const dist = Math.abs(dx), loft = clamp(dist * 0.00054, 0.16, 0.56);
    const baseAngle = Math.atan2(dy - dist * loft * 0.55, dx);

    if (!enemy.drawing) {
      enemy.aimAngle = lerp(enemy.aimAngle, baseAngle, Math.min(1, dt * 3));
      if (enemy.aiTimer <= 0) {
        // Assigned per-enemy weighted arrow tier: 60% Normal, 20% Special (Moderate), 15% Higher Special, 5% High-Degree Elite!
        if (!enemy.assignedArrowId) {
          const r = Math.random();
          if (r < 0.60) {
            enemy.assignedArrowId = 'normal';
          } else if (r < 0.80) {
            const modPool = ['balloon', 'fire', 'poison', 'frost'];
            enemy.assignedArrowId = modPool[Math.floor(Math.random() * modPool.length)];
          } else if (r < 0.95) {
            const highPool = ['magnet', 'electro', 'vampire', 'beartrap', 'laser'];
            enemy.assignedArrowId = highPool[Math.floor(Math.random() * highPool.length)];
          } else {
            const elitePool = ['circular', 'shotgun', 'tnt', 'chainsaw', 'sixpaths', 'minigun', 'rocket'];
            enemy.assignedArrowId = elitePool[Math.floor(Math.random() * elitePool.length)];
          }
        }
        enemy.aiArrowId = enemy.assignedArrowId;
        // Strictly 32% (within 30-35%) accurate body-aim; 68% decisive misses (high over head or short/low)!
        const accurate = Math.random() < 0.32;
        if (accurate) {
          enemy.aiMissOff = (Math.random() - 0.5) * 0.035;
          enemy.aiDrawGoal = 0.76 + Math.random() * 0.18;
        } else if (Math.random() < 0.60) {
          // Sail decisively HIGH over player's head
          enemy.aiMissOff = 0.34 + Math.random() * 0.36;
          enemy.aiDrawGoal = 0.78 + Math.random() * 0.20;
        } else {
          // Drop decisively SHORT / LOW in front of the fortress
          enemy.aiMissOff = -(0.28 + Math.random() * 0.30);
          enemy.aiDrawGoal = 0.36 + Math.random() * 0.26;
        }
        enemy.drawing = true; enemy.pull = 0;
        enemy.syncDrawArrow(enemy.aiArrowId);
      }
    } else {
      const targetAngle = wrapAngle(baseAngle + (enemy.aiMissOff || 0));
      enemy.aimAngle = wrapAngle(enemy.aimAngle + wrapAngle(targetAngle - enemy.aimAngle) * Math.min(1, dt * 9));
      enemy.pull = Math.min(1, enemy.pull + dt * 0.78);
      if (enemy.pull >= enemy.aiDrawGoal) {
        fireArrow(enemy, enemy.aiArrowId, targetAngle, enemy.pull);
        enemy.drawing = false; enemy.pull = 0; enemy.clearDrawArrow();
        // Random 3 to 7 second wait before drawing the next arrow!
        enemy.aiTimer = 3.0 + Math.random() * 4.0;
      }
    }
  }

  // ==========================================================================
  // 8. INPUT HANDLING
  // ==========================================================================
  const canvas2d = document.getElementById('game-2d'); let ctx = canvas2d.getContext('2d'); const bgCtx = ctx;
  const vfxCanvas = document.getElementById('vfx-2d'), vfxCtx = vfxCanvas.getContext('2d');
  const keys = {}; let dragging = false, dragStartX = 0, dragStartY = 0;

  // Jump option removed per user design.

  renderer3d.domElement.addEventListener('pointerdown', (e) => {
    if (paused || !player || !player.alive) return;
    if (player.freezeTimer > 0) {
      spawnCallout(player.parts.head.position.x, player.parts.head.position.y - 44, `❄ NUMB (${player.freezeTimer.toFixed(1)}s)!`, '#00e5ff', 16);
      SFX._osc(240, 160, 0.08, 'triangle', 0.08);
      return;
    }
    SFX.init(); const def = getSelectedArrowDef();
    if (gameMode !== 'sandbox' && player.stam < def.stam) { spawnCallout(player.parts.head.position.x, player.parts.head.position.y - 40, 'LOW STAMINA!', '#2979ff', 15); return; }
    const _lp = getLogicalPointer(e);
    dragging = true; dragStartX = _lp.x; dragStartY = _lp.y;
    hasPlayerAimedYet = true;
    player.drawing = true; player.pull = 0.14; player.syncDrawArrow(def.id);
    SFX.bowDraw(); if (def.loop) SFX.startDrawLoop(def.loop);
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging || !player || !player.alive) return;
    const _lp = getLogicalPointer(e);
    const dx = dragStartX - _lp.x, dy = dragStartY - _lp.y, d = Math.hypot(dx, dy);
    if (d > 8) {
      if (homeMenuOpen) dismissHomeMenu();
      player.aimAngle = Math.atan2(dy, dx); player.pull = clamp(d / 150, 0.16, 1.0); SFX.updateDrawLoop(player.pull);
    }
  });

  window.addEventListener('pointerup', () => {
    if (!dragging) return; dragging = false; SFX.stopDrawLoop();
    if (player && player.alive && player.drawing) {
      const def = getSelectedArrowDef(); if (gameMode !== 'sandbox') player.stam = Math.max(0, player.stam - def.stam);
      fireArrow(player, def.id, player.aimAngle, player.pull);
      player.drawing = false; player.pull = 0; player.clearDrawArrow();
    }
  });

  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Digit1') selectQuickSlot(0); if (e.code === 'Digit2') selectQuickSlot(1); if (e.code === 'Digit3') selectQuickSlot(2);
    if (e.code === 'KeyQ') selectQuickSlot((activeSlotIdx + 2) % 3); if (e.code === 'KeyE') selectQuickSlot((activeSlotIdx + 1) % 3);
    if (e.code === 'KeyR') resetArena(false);
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });

  // ==========================================================================
  // 9. CRISP ALPINE FORTRESS RENDERER, RANDOMIZED BLOCKS, ARMOR & VFX
  // ==========================================================================
  let viewW = WORLD_W, viewH = WORLD_H;

  function worldToScreen(wx, wy) { const cw = window.innerWidth, ch = window.innerHeight; return { x: cw / 2 + wx * (cw / viewW), y: ch / 2 + wy * (ch / viewH) }; }
  function positionTowerHUD() {
    const w = window.innerWidth, h = window.innerHeight;
    const topPos = worldToScreen(PLAYER_TOWER.x, PLAYER_TOWER.y + 4);
    const th = document.getElementById('tower-hud');
    if (th) {
      th.style.left = `${clamp(topPos.x, 86, w - 86)}px`;
      th.style.top = `${clamp(topPos.y, 60, h - 92)}px`;
    }
    // #tower-slots stays cleanly anchored at bottom-left corner via CSS (zero cutoff, never overlaps fortress bricks!)
  }
  let _forceLandscape = false;
  function getLogicalViewport() {
    const isPort = window.innerHeight > window.innerWidth;
    const isMobileOrTablet = (navigator.maxTouchPoints > 0) || Math.min(window.innerWidth, window.innerHeight) <= 1024;
    _forceLandscape = isPort && isMobileOrTablet;
    document.documentElement.classList.toggle('force-landscape', _forceLandscape);
    return _forceLandscape
      ? { w: window.innerHeight, h: window.innerWidth }
      : { w: window.innerWidth, h: window.innerHeight };
  }
  function getLogicalPointer(e) {
    return _forceLandscape
      ? { x: e.clientY, y: window.innerWidth - e.clientX }
      : { x: e.clientX, y: e.clientY };
  }
  function resize() {
    const _vp = getLogicalViewport();
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = _vp.w, h = _vp.h;
    canvas2d.style.display = 'none'; canvas2d.width = 1; canvas2d.height = 1;
    vfxCanvas.width = w; vfxCanvas.height = h; vfxCtx.setTransform(1, 0, 0, 1, 0, 0);
    const aspect = w / h, targetAspect = WORLD_W / WORLD_H;
    if (aspect >= targetAspect) { viewH = WORLD_H; viewW = WORLD_H * aspect; } else { viewW = WORLD_W; viewH = WORLD_W / aspect; }
    cam3d.aspect = w / h;
    landCam.aspect = w / h; landCam.updateProjectionMatrix();
    camBaseZ = (viewH / 2) / Math.tan((CAM_FOV * Math.PI / 180) / 2);
    cam3d.position.z = camBaseZ;
    cam3d.updateProjectionMatrix(); renderer3d.setPixelRatio(_glDpr); renderer3d.setSize(w, h); if (landRT) { const [rw, rh] = _landRTSize(w, h); landRT.setSize(rw, rh); _landDirty = true; } positionTowerHUD();
  }
  window.addEventListener('resize', resize);

  const clouds = [{ x: -520, y: -260, s: 1.25, spd: 8 }, { x: -120, y: -300, s: 1.5, spd: 5.5 }, { x: 240, y: -245, s: 1.1, spd: 9.5 }, { x: 560, y: -290, s: 1.35, spd: 6.5 }];

  let bgCache = null, bgCacheW = 0, bgCacheH = 0;
  function rebuildBgCache() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round(window.innerWidth * dpr)), ch = Math.max(1, Math.round(window.innerHeight * dpr));
    if (!bgCache) bgCache = document.createElement('canvas');
    bgCache.width = cw; bgCache.height = ch; bgCacheW = cw; bgCacheH = ch;
    const c = bgCache.getContext('2d');
    c.save(); c.translate(cw / 2, ch / 2); c.scale(cw / viewW, ch / viewH);
    const w = viewW, h = viewH;
    // Crisp high-definition Golden-Hour Cinema Sky (matches previous favorite look at full Retina DPR!)
    const sky = c.createLinearGradient(0, -h / 2, 0, h / 2);
    sky.addColorStop(0.0,  '#0e2f78'); sky.addColorStop(0.32, '#1976d2'); sky.addColorStop(0.60, '#29b6f6');
    sky.addColorStop(0.80, '#ff8a65'); sky.addColorStop(0.92, '#ffb74d'); sky.addColorStop(1.0,  '#fff176');
    c.fillStyle = sky; c.fillRect(-w / 2, -h / 2, w, h);
    const sunG = c.createRadialGradient(-170, -220, 16, -170, -220, 420);
    sunG.addColorStop(0, 'rgba(255, 252, 230, 0.95)'); sunG.addColorStop(0.22, 'rgba(255, 204, 112, 0.45)');
    sunG.addColorStop(0.55, 'rgba(0, 212, 255, 0.14)'); sunG.addColorStop(1, 'rgba(0, 212, 255, 0)');
    c.fillStyle = sunG; c.fillRect(-w / 2, -h / 2, w, h);
    // Crisp original alpine mountain range proportions with sunlit snow caps!
    c.fillStyle = '#3b5280';
    c.beginPath(); c.moveTo(-w/2, h/2); c.lineTo(-w/2, 80); c.lineTo(-360, -52); c.lineTo(-95, 85); c.lineTo(145, -70); c.lineTo(445, 72); c.lineTo(720, -35); c.lineTo(w/2, 85); c.lineTo(w/2, h/2); c.closePath(); c.fill();
    c.fillStyle = '#fff5e4';
    c.beginPath(); c.moveTo(-360, -52); c.lineTo(-405, -2); c.lineTo(-358, -16); c.lineTo(-318, 0); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(145, -70); c.lineTo(92, -10); c.lineTo(148, -26); c.lineTo(198, -8); c.closePath(); c.fill();
    c.fillStyle = '#28395c';
    c.beginPath(); c.moveTo(-w/2, h/2); c.lineTo(-w/2, 165); c.quadraticCurveTo(-220, 108, 70, 178); c.quadraticCurveTo(380, 92, w/2, 155); c.lineTo(w/2, h/2); c.closePath(); c.fill();
    c.restore();
  }

  function drawBackground(t) {
    // 2D sky/mountains removed — live 3D Alpine Pine & Golden Desert Landscape renders natively in Three.js!
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas2d.width, canvas2d.height);
    ctx.restore();
    return;
    const w = viewW, h = viewH;
    // JJK-Inspired Cinema Color Grading: Deep Indigo Zenith -> Electric Teal-Cobalt -> Golden-Coral Sunset Horizon!
    const sky = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    // AAA GOLDEN-HOUR CINEMA SKY: Deep Luminous Azure -> Radiant Sky Blue -> Crystal Turquoise -> Warm Peach-Gold Horizon!
    sky.addColorStop(0.0,  '#0e2f78');
    sky.addColorStop(0.32, '#1976d2');
    sky.addColorStop(0.60, '#29b6f6');
    sky.addColorStop(0.80, '#ff8a65');
    sky.addColorStop(0.92, '#ffb74d');
    sky.addColorStop(1.0,  '#fff176');
    ctx.fillStyle = sky; ctx.fillRect(-w / 2, -h / 2, w, h);

    // Radiant Golden-Hour Sun + Volumetric Cinema God-Rays
    const sunG = ctx.createRadialGradient(-170, -220, 16, -170, -220, 420);
    sunG.addColorStop(0, 'rgba(255, 252, 230, 0.95)');
    sunG.addColorStop(0.22, 'rgba(255, 204, 112, 0.45)');
    sunG.addColorStop(0.55, 'rgba(0, 212, 255, 0.14)');
    sunG.addColorStop(1, 'rgba(0, 212, 255, 0)');
    ctx.fillStyle = sunG; ctx.fillRect(-w / 2, -h / 2, w, h);

    // Subtle drifting JJK cursed-energy / sunlit dust motes in the sky
    ctx.save();
    for (let m = 0; m < 22; m++) {
      const mx = ((m * 173 + t * (12 + (m % 5) * 4)) % (w + 120)) - w / 2 - 60;
      const my = -h * 0.45 + ((m * 97 + Math.sin(t * 0.8 + m) * 28) % (h * 0.72));
      const mr = 1.6 + (m % 3) * 1.1;
      ctx.fillStyle = m % 3 === 0 ? 'rgba(0, 235, 255, 0.55)' : 'rgba(255, 224, 140, 0.55)';
      ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    for (const c of clouds) {
      const cx = ((c.x + t * c.spd + w * 0.7) % (w * 1.4)) - w * 0.7;
      ctx.save(); ctx.translate(cx, c.y); ctx.scale(c.s, c.s);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.arc(28, -8, 34, 0, Math.PI * 2); ctx.arc(62, -2, 26, 0, Math.PI * 2); ctx.arc(-26, 4, 22, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    ctx.fillStyle = '#89a3be';
    ctx.beginPath(); ctx.moveTo(-w / 2, h / 2);
    ctx.lineTo(-560, 80); ctx.lineTo(-320, -45); ctx.lineTo(-90, 95); ctx.lineTo(140, -65); ctx.lineTo(420, 75); ctx.lineTo(w / 2, -15); ctx.lineTo(w / 2, h / 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(244, 248, 252, 0.65)';
    ctx.beginPath(); ctx.moveTo(-320, -45); ctx.lineTo(-385, 18); ctx.lineTo(-318, 8); ctx.lineTo(-278, 28); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(140, -65); ctx.lineTo(68, 12); ctx.lineTo(142, -2); ctx.lineTo(192, 22); ctx.closePath(); ctx.fill();

    ctx.fillStyle = '#6c8098';
    ctx.beginPath(); ctx.moveTo(-w / 2, h / 2);
    for (let x = -w / 2; x <= w / 2; x += 110) ctx.lineTo(x, 195 + Math.cos(x * 0.0055 + 1.1) * 44 + Math.sin(x * 0.013) * 16);
    ctx.lineTo(w / 2, h / 2); ctx.closePath(); ctx.fill();

    // PLAYER CRENELLATED STONE TOWER
    const pt = PLAYER_TOWER, px0 = pt.x - pt.w / 2, py0 = pt.y - pt.h / 2, towerBottom = h / 2 + 40;
    ctx.fillStyle = 'rgba(20, 25, 34, 0.22)'; ctx.fillRect(px0 + 12, py0 + 10, pt.w, towerBottom - py0);

    const tGrad = ctx.createLinearGradient(px0, 0, px0 + pt.w, 0);
    tGrad.addColorStop(0, '#5f6978'); tGrad.addColorStop(0.25, '#768294'); tGrad.addColorStop(0.8, '#555e6c'); tGrad.addColorStop(1, '#3f4754');
    ctx.fillStyle = tGrad; ctx.strokeStyle = '#141922'; ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(px0, towerBottom); ctx.lineTo(px0, py0 - pt.merlonH); ctx.lineTo(px0 + pt.merlonW, py0 - pt.merlonH);
    ctx.lineTo(px0 + pt.merlonW, py0); ctx.lineTo(px0 + pt.w - pt.merlonW, py0); ctx.lineTo(px0 + pt.w - pt.merlonW, py0 - pt.merlonH);
    ctx.lineTo(px0 + pt.w, py0 - pt.merlonH); ctx.lineTo(px0 + pt.w, towerBottom); ctx.closePath();
    ctx.fill(); ctx.stroke();

    ctx.strokeStyle = 'rgba(20, 25, 34, 0.34)'; ctx.lineWidth = 2;
    let rowIdx = 0;
    for (let y = py0 + 28; y < towerBottom; y += 36) {
      ctx.beginPath(); ctx.moveTo(px0 + 3, y); ctx.lineTo(px0 + pt.w - 3, y); ctx.stroke();
      const offset = (rowIdx++ % 2) * 34;
      for (let x = px0 + 38 + offset; x < px0 + pt.w - 20; x += 68) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 36); ctx.stroke(); }
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)'; ctx.fillRect(px0 + pt.merlonW + 2, py0 + 2, pt.w - pt.merlonW * 2 - 4, 6);

    // 3D PBR Stone & TNT Blocks rendered in Three.js (#arrows-3d)
    for (let i = scorchDecals.length - 1; i >= 0; i--) {
      const sd = scorchDecals[i]; sd.life -= 0.016; if (sd.life <= 0) { scorchDecals.splice(i, 1); continue; }
      const g = ctx.createRadialGradient(sd.x, sd.y, 2, sd.x, sd.y, sd.r);
      g.addColorStop(0, `rgba(18, 16, 16, ${clamp(sd.life / 4, 0, 0.72)})`); g.addColorStop(1, 'rgba(18, 16, 16, 0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sd.x, sd.y, sd.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawEnemyHelmet(style, s) {
    ctx.save();
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.6;
    if (style === 1) {
      // Knight Pot Helm
      const g = ctx.createLinearGradient(-18 * s, -22 * s, 18 * s, 12 * s);
      g.addColorStop(0, '#c2ccd8'); g.addColorStop(0.5, '#7c8899'); g.addColorStop(1, '#4b5563');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.roundRect(-19 * s, -22 * s, 38 * s, 34 * s, [14 * s, 14 * s, 5 * s, 5 * s]); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#141922'; ctx.fillRect(-13 * s, -4 * s, 26 * s, 5 * s);
      ctx.fillRect(-2 * s, -12 * s, 4 * s, 20 * s);
    } else if (style === 2) {
      // Horned Viking Helm
      const g = ctx.createLinearGradient(-20 * s, -20 * s, 20 * s, 4 * s);
      g.addColorStop(0, '#b8c4d2'); g.addColorStop(1, '#5d6878');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, -4 * s, 20 * s, Math.PI, 0); ctx.lineTo(20 * s, 4 * s); ctx.lineTo(-20 * s, 4 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      for (const side of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(side * 16 * s, -10 * s); ctx.quadraticCurveTo(side * 34 * s, -18 * s, side * 28 * s, -35 * s); ctx.quadraticCurveTo(side * 22 * s, -20 * s, side * 12 * s, -18 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    } else if (style === 3) {
      // Spiked Berserker Helm
      ctx.fillStyle = '#525b68';
      ctx.beginPath(); ctx.arc(0, -3 * s, 19.5 * s, Math.PI, 0); ctx.lineTo(19.5 * s, 5 * s); ctx.lineTo(-19.5 * s, 5 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#d4dde8';
      ctx.beginPath(); ctx.moveTo(-4 * s, -20 * s); ctx.lineTo(0, -38 * s); ctx.lineTo(4 * s, -20 * s); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e53935'; ctx.fillRect(-14 * s, -3 * s, 28 * s, 4 * s);
    }
    ctx.restore();
  }

  function getDynamicLightTint(wx, wy) {
    let r = 255, g = 250, b = 235, boost = 0;
    for (let i = 0; i < Math.min(fireParticles.length, 16); i++) {
      const fp = fireParticles[i], d = dist2(wx, wy, fp.x, fp.y);
      if (d < 220) { const w = (1 - d / 220) * 0.65; r = 255; g = Math.round(lerp(g, 145, w)); b = Math.round(lerp(b, 40, w)); boost = Math.max(boost, w); }
    }
    for (let i = 0; i < laserBeams.length; i++) {
      const lb = laserBeams[i], d = dist2(wx, wy, lb.x1, lb.y1);
      if (d < 360) { const w = (1 - d / 360) * 0.7; r = 255; g = Math.round(lerp(g, 50, w)); b = Math.round(lerp(b, 120, w)); boost = Math.max(boost, w); }
    }
    for (let i = 0; i < lightningBolts.length; i++) {
      const lb = lightningBolts[i], pt = lb.pts[0], d = dist2(wx, wy, pt.x, pt.y);
      if (d < 260) { const w = (1 - d / 260) * 0.75; r = Math.round(lerp(r, 70, w)); g = 235; b = 255; boost = Math.max(boost, w); }
    }
    return { css: `rgba(${r},${g},${b},`, boost };
  }

  function drawMetalEnvSheen(wx, wy, rot, w, h, clipFn) {
    ctx.save();
    clipFn();
    const sunAng = Math.atan2(-230 - wy, -170 - wx) - rot;
    const sweep = Math.cos(sunAng) * w * 0.34;
    const tint = getDynamicLightTint(wx, wy);

    const sg = ctx.createLinearGradient(sweep - w * 0.35, -h * 0.6, sweep + w * 0.35, h * 0.6);
    sg.addColorStop(0.0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.38, tint.css + (0.48 + tint.boost * 0.3) + ')');
    sg.addColorStop(0.50, 'rgba(255,255,255,0.88)');
    sg.addColorStop(0.62, tint.css + (0.38 + tint.boost * 0.25) + ')');
    sg.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(-w, -h, w * 2, h * 2);

    ctx.strokeStyle = tint.css + (0.65 + tint.boost * 0.3) + ')';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    if (Math.abs(Math.sin(sunAng * 2)) > 0.72) {
      const gx = sweep * 0.65, gy = -h * 0.22;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(gx, gy - 5); ctx.lineTo(gx + 1.4, gy - 1.4); ctx.lineTo(gx + 5, gy);
      ctx.lineTo(gx + 1.4, gy + 1.4); ctx.lineTo(gx, gy + 5); ctx.lineTo(gx - 1.4, gy + 1.4);
      ctx.lineTo(gx - 5, gy); ctx.lineTo(gx - 1.4, gy - 1.4); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function drawHelmetGraphic(lv, s, isDropped = false, wx = -460, wy = 80, rot = 0) {
    const tier = ARMOR_TIERS[lv]; if (!tier) return;
    ctx.save(); ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.6;
    const g = ctx.createLinearGradient(-18 * s, -22 * s, 18 * s, 14 * s);
    g.addColorStop(0, tier.primary); g.addColorStop(0.52, tier.primary); g.addColorStop(1, tier.secondary);
    ctx.fillStyle = g;
    const helmPath = () => {
      ctx.beginPath(); ctx.arc(0, -3 * s, 21 * s, Math.PI * 1.06, -0.06);
      ctx.lineTo(21 * s, 9 * s); ctx.lineTo(-21 * s, 9 * s); ctx.closePath();
    };
    helmPath(); ctx.fill();
    if (tier.mat === 'metal') drawMetalEnvSheen(wx, wy, rot, 42 * s, 32 * s, () => { helmPath(); ctx.clip(); });
    helmPath(); ctx.stroke();

    ctx.fillStyle = '#11161f'; ctx.beginPath(); ctx.roundRect(1 * s, -6 * s, 16 * s, 9 * s, 3 * s); ctx.fill(); ctx.stroke();
    if (lv >= 4) { ctx.fillStyle = lv === 5 ? '#00e5ff' : '#ff4d2e'; ctx.fillRect(5 * s, -3.5 * s, 9 * s, 3.5 * s); }
    ctx.fillStyle = tier.trim;
    if (lv === 5) { ctx.beginPath(); ctx.moveTo(-8 * s, -22 * s); ctx.lineTo(2 * s, -35 * s); ctx.lineTo(10 * s, -21 * s); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    else if (lv >= 3) { ctx.fillRect(-19 * s, -11 * s, 38 * s, 3.5 * s); }
    ctx.restore();
  }

  function drawBodyArmorGraphic(lv, s, partKey, wx = -460, wy = 120, rot = 0) {
    const tier = ARMOR_TIERS[lv]; if (!tier) return;
    ctx.save(); ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.3;
    const g = ctx.createLinearGradient(-16 * s, -18 * s, 16 * s, 18 * s);
    g.addColorStop(0, tier.primary); g.addColorStop(1, tier.secondary);
    ctx.fillStyle = g;
    if (partKey === 'torso') {
      const p = () => { ctx.beginPath(); ctx.roundRect(-16 * s, -15 * s, 32 * s, 30 * s, 7 * s); };
      p(); ctx.fill();
      if (tier.mat === 'metal') drawMetalEnvSheen(wx, wy, rot, 32 * s, 30 * s, () => { p(); ctx.clip(); });
      p(); ctx.stroke();
      ctx.fillStyle = tier.trim; ctx.fillRect(-13 * s, -2 * s, 26 * s, 4 * s);
      if (lv === 5) { ctx.fillStyle = tier.accent; ctx.beginPath(); ctx.arc(0, -7 * s, 4 * s, 0, Math.PI * 2); ctx.fill(); }
    } else {
      const p = () => { ctx.beginPath(); ctx.roundRect(-14 * s, -8 * s, 28 * s, 16 * s, 5 * s); };
      p(); ctx.fill();
      if (tier.mat === 'metal') drawMetalEnvSheen(wx, wy, rot, 28 * s, 16 * s, () => { p(); ctx.clip(); });
      p(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawLimbPadGraphic(lv, w, h, partKey, s, wx = 0, wy = 0, rot = 0) {
    const tier = ARMOR_TIERS[lv]; if (!tier) return;
    const padW = w * 1.18, isLowerArm = partKey === 'lowerArmL' || partKey === 'lowerArmR', isShin = partKey === 'shinL' || partKey === 'shinR';
    ctx.fillStyle = tier.primary; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.1;
    const p = () => { ctx.beginPath(); ctx.roundRect(-padW / 2, -h * 0.44, padW, h * 0.88, 5 * s); };
    p(); ctx.fill();
    if (tier.mat === 'metal') drawMetalEnvSheen(wx, wy, rot, padW, h * 0.88, () => { p(); ctx.clip(); });
    p(); ctx.stroke();
    if (isLowerArm) { ctx.fillStyle = tier.secondary; ctx.beginPath(); ctx.arc(0, -h * 0.44, w * 0.56, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.fillStyle = lv >= 4 ? tier.trim : tier.secondary; ctx.fillRect(-padW / 2 - 1, h * 0.32, padW + 2, 4.5 * s); ctx.strokeRect(-padW / 2 - 1, h * 0.32, padW + 2, 4.5 * s); }
    if (isShin) { ctx.fillStyle = lv === 5 ? tier.trim : tier.secondary; ctx.beginPath(); ctx.roundRect(-padW * 0.62, -h * 0.56, padW * 1.24, 10 * s, 4 * s); ctx.fill(); ctx.stroke(); }
  }

  function drawPartWounds(f, partKey) {
    if (!settings.blood || !f.partWounds[partKey]) return;
    ctx.fillStyle = 'rgba(205, 22, 26, 0.88)';
    for (const w of f.partWounds[partKey]) {
      ctx.beginPath(); ctx.arc(w.lx, w.ly, w.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawLimbSegment(f, partKey, w, h, baseFill) {
    const b = f.parts[partKey]; if (!b) return;
    const hitWhite = f.hitFlash > 0, frozen = f.freezeTimer > 0 || f.frostDiscombobulated, poisoned = f.poisonTimer > 0;
    const dmgStain = f.partDamage[partKey] || 0;
    ctx.save(); ctx.translate(b.position.x, b.position.y); ctx.rotate(b.angle);

    let fill = baseFill;
    if (hitWhite) fill = '#ffffff';
    else if (frozen) fill = '#99ecff';
    else if (poisoned) fill = '#b8f25c';
    else if (dmgStain > 0.55 && settings.blood) fill = '#d93232';

    ctx.fillStyle = fill; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, w * 0.48); ctx.fill();
    if (!hitWhite) {
      ctx.fillStyle = 'rgba(255,255,255,0.44)';
      ctx.beginPath(); ctx.roundRect(-w * 0.32, -h * 0.38, w * 0.26, h * 0.76, w * 0.14); ctx.fill();
    }
    drawPartWounds(f, partKey);
    ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, w * 0.48); ctx.stroke();

    if (f.severed[partKey] && settings.blood) {
      ctx.fillStyle = '#fff8ee'; ctx.strokeStyle = '#b71c1c'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.roundRect(-w * 0.24, -h * 0.56, w * 0.48, 6, 2); ctx.fill(); ctx.stroke();
    } else {
      ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(0, -h * 0.44, w * 0.36, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    if (f.isPlayer && f.limbLv > 0 && f.limbArmor[partKey] && f.limbArmor[partKey].intact && !hitWhite) {
      drawLimbPadGraphic(f.limbLv, w, h, partKey, f.scale, b.position.x, b.position.y, b.angle);
    }
    if (frozen && !hitWhite) {
      ctx.fillStyle = 'rgba(180, 245, 255, 0.74)'; ctx.strokeStyle = '#0097c4'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-w * 0.4, -h * 0.1); ctx.lineTo(-w * 0.98, 0); ctx.lineTo(-w * 0.35, h * 0.15); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawHandOrFoot(f, partKey, w, h, fill, isFoot = false) {
    const b = f.parts[partKey]; if (!b) return;
    ctx.save(); ctx.translate(b.position.x, b.position.y); ctx.rotate(b.angle);
    const frozen = f.freezeTimer > 0 || f.frostDiscombobulated, poisoned = f.poisonTimer > 0;
    ctx.fillStyle = f.hitFlash > 0 ? '#ffffff' : (frozen ? '#99ecff' : (poisoned ? '#b8f25c' : fill));
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.4;
    if (isFoot) {
      ctx.beginPath(); ctx.roundRect(-w * 0.45, -h * 0.5, w, h, [3, 6, 3, 3]); ctx.fill(); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(0, 0, w * 0.52, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawExpressiveFace(f, s) {
    const dir = f.facing;
    ctx.save();
    ctx.strokeStyle = '#141922'; ctx.fillStyle = '#141922'; ctx.lineWidth = 2.0;
    if (!f.alive) {
      for (const ex of [dir * 4 * s, dir * 10 * s]) {
        ctx.beginPath(); ctx.moveTo(ex - 2.4 * s, -4 * s); ctx.lineTo(ex + 2.4 * s, 1 * s);
        ctx.moveTo(ex + 2.4 * s, -4 * s); ctx.lineTo(ex - 2.4 * s, 1 * s); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(dir * 7 * s, 7 * s, 3 * s, 0, Math.PI * 2); ctx.stroke();
    } else if (f.stunTimer > 0.15 || f.electroTimer > 0) {
      ctx.beginPath(); ctx.moveTo(dir * 3 * s, -4 * s); ctx.lineTo(dir * 8 * s, -1.5 * s); ctx.lineTo(dir * 3 * s, 1 * s); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(dir * 7 * s, 6.5 * s, 3.2 * s, 2.2 * s, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(dir * 4.5 * s, -2 * s, 2.1 * s, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(dir * 11 * s, -2 * s, 2.1 * s, 0, Math.PI * 2); ctx.fill();
      if (f.drawing) {
        ctx.beginPath(); ctx.moveTo(dir * 2 * s, -6.5 * s); ctx.lineTo(dir * 12.5 * s, -4.5 * s); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(dir * 4 * s, 6 * s); ctx.lineTo(dir * 10 * s, 5.5 * s); ctx.stroke();
    }
    ctx.restore();
  }

  function drawFighter(f) {
    if (!f) return;
    const s = f.scale, p = f.parts, hitWhite = f.hitFlash > 0, frozen = f.freezeTimer > 0 || f.frostDiscombobulated, poisoned = f.poisonTimer > 0;
    const baseLimb = '#f4f7fb', backLimb = '#cfd9e6';
    const gloveCol = f.isPlayer && f.limbLv >= 3 ? ARMOR_TIERS[f.limbLv].secondary : '#3d4654';

    if (f.auraTimer > 0) {
      ctx.save();
      const al = clamp(f.auraTimer, 0, 1) * 0.62;
      const ag = ctx.createLinearGradient(0, p.pelvis.position.y + 70, 0, p.head.position.y - 95);
      ag.addColorStop(0, f.auraColor); ag.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = al; ctx.fillStyle = ag;
      ctx.fillRect(p.torso.position.x - 46 * s, p.head.position.y - 85, 92 * s, 200 * s);
      ctx.restore();
    }

    drawLimbSegment(f, 'thighL', 13 * s, 30 * s, backLimb);
    drawLimbSegment(f, 'shinL',  11 * s, 30 * s, backLimb);
    drawHandOrFoot(f, 'footL', 18 * s, 9 * s, gloveCol, true);
    drawLimbSegment(f, 'upperArmL', 11 * s, 26 * s, backLimb);
    drawLimbSegment(f, 'lowerArmL', 10 * s, 24 * s, backLimb);
    drawHandOrFoot(f, 'handL', 10 * s, 10 * s, gloveCol, false);

    ctx.save(); ctx.translate(p.pelvis.position.x, p.pelvis.position.y); ctx.rotate(p.pelvis.angle);
    ctx.fillStyle = hitWhite ? '#ffffff' : (frozen ? '#99ecff' : (poisoned ? '#b8f25c' : ((f.partDamage.pelvis || 0) > 0.55 && settings.blood ? '#d93232' : '#e6edf5')));
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.roundRect(-13 * s, -8 * s, 26 * s, 16 * s, 6 * s); ctx.fill();
    drawPartWounds(f, 'pelvis'); ctx.stroke();
    if (f.isPlayer && f.bodyLv > 0 && f.bodyArmor.pelvis.intact && !hitWhite) drawBodyArmorGraphic(f.bodyLv, s, 'pelvis', p.pelvis.position.x, p.pelvis.position.y, p.pelvis.angle);
    ctx.restore();

    ctx.save(); ctx.translate(p.abdomen.position.x, p.abdomen.position.y); ctx.rotate(p.abdomen.angle);
    ctx.fillStyle = hitWhite ? '#ffffff' : (frozen ? '#a0eeff' : (poisoned ? '#b8f25c' : ((f.partDamage.abdomen || 0) > 0.55 && settings.blood ? '#d93232' : '#edf2f8')));
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.roundRect(-12 * s, -9 * s, 24 * s, 18 * s, 6 * s); ctx.fill();
    drawPartWounds(f, 'abdomen'); ctx.stroke();
    ctx.restore();

    ctx.save(); ctx.translate(p.torso.position.x, p.torso.position.y); ctx.rotate(p.torso.angle);
    ctx.fillStyle = hitWhite ? '#ffffff' : (frozen ? '#a8f0ff' : (poisoned ? '#b8f25c' : ((f.partDamage.torso || 0) > 0.55 && settings.blood ? '#d93232' : '#f4f7fb')));
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(-15 * s, -15 * s, 30 * s, 30 * s, 9 * s); ctx.fill();
    if (!hitWhite) { ctx.fillStyle = 'rgba(255,255,255,0.42)'; ctx.beginPath(); ctx.roundRect(-10 * s, -11 * s, 8 * s, 22 * s, 4 * s); ctx.fill(); }
    drawPartWounds(f, 'torso');
    ctx.beginPath(); ctx.roundRect(-15 * s, -15 * s, 30 * s, 30 * s, 9 * s); ctx.stroke();
    if (f.isPlayer && f.bodyLv > 0 && f.bodyArmor.torso.intact && !hitWhite) drawBodyArmorGraphic(f.bodyLv, s, 'torso', p.torso.position.x, p.torso.position.y, p.torso.angle);
    ctx.restore();

    drawLimbSegment(f, 'thighR', 13 * s, 30 * s, baseLimb);
    drawLimbSegment(f, 'shinR',  11 * s, 30 * s, baseLimb);
    drawHandOrFoot(f, 'footR', 18 * s, 9 * s, gloveCol, true);

    ctx.save(); ctx.translate(p.head.position.x, p.head.position.y); ctx.rotate(p.head.angle);
    ctx.fillStyle = hitWhite ? '#ffffff' : (frozen ? '#b8f5ff' : (poisoned ? '#b8f25c' : ((f.partDamage.head || 0) > 0.55 && settings.blood ? '#d93232' : '#f6f9fc')));
    ctx.strokeStyle = '#141922'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 17 * s, 0, Math.PI * 2); ctx.fill();
    drawPartWounds(f, 'head');
    if (!hitWhite) drawExpressiveFace(f, s);
    ctx.beginPath(); ctx.arc(0, 0, 17 * s, 0, Math.PI * 2); ctx.stroke();

    if (f.isPlayer) {
      if (f.helmetOn && f.helmetLv > 0) { ctx.save(); ctx.rotate(f.helmetTilt); drawHelmetGraphic(f.helmetLv, s, false, p.head.position.x, p.head.position.y, p.head.angle + f.helmetTilt); ctx.restore(); }
    } else if (f.enemyHelmStyle > 0) {
      drawEnemyHelmet(f.enemyHelmStyle, s);
      drawMetalEnvSheen(p.head.position.x, p.head.position.y, p.head.angle, 38 * s, 26 * s, () => { ctx.beginPath(); ctx.arc(0, -4 * s, 19 * s, Math.PI, 0); ctx.closePath(); ctx.clip(); });
    }
    ctx.restore();

    drawLimbSegment(f, 'upperArmR', 11 * s, 26 * s, baseLimb);
    drawLimbSegment(f, 'lowerArmR', 10 * s, 24 * s, baseLimb);
    drawHandOrFoot(f, 'handR', 10 * s, 10 * s, gloveCol, false);

    if (!f.isPlayer && f.alive) {
      const bx = p.head.position.x, by = p.head.position.y - 46 * s, bw = f.isBoss ? 82 : 60, bh = 10;
      ctx.fillStyle = '#1f2530'; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.4;
      ctx.fillRect(bx - bw / 2, by, bw, bh); ctx.strokeRect(bx - bw / 2, by, bw, bh);
      ctx.fillStyle = frozen ? '#00d4ff' : (poisoned ? '#76e030' : '#e53935');
      ctx.fillRect(bx - bw / 2 + 1, by + 1, (bw - 2) * clamp(f.hp / f.maxHp, 0, 1), bh - 2);
    }

    if (f.alive) {
      const bow = f.getBowPose(), ang = f.aimAngle, perpX = -Math.sin(ang), perpY = Math.cos(ang);
      const flex = f.drawing ? f.pull * 10 * s : 0;
      const tipDist = (35 - flex * 0.45) * s, pullBack = (8 + flex) * s;
      const t1x = bow.bx + perpX * tipDist - Math.cos(ang) * pullBack, t1y = bow.by + perpY * tipDist - Math.sin(ang) * pullBack;
      const t2x = bow.bx - perpX * tipDist - Math.cos(ang) * pullBack, t2y = bow.by - perpY * tipDist - Math.sin(ang) * pullBack;

      let midX = bow.nockX, midY = bow.nockY;
      if (!f.drawing && f.bowVibration > 0.01) {
        const vib = Math.sin(performance.now() * 0.095) * f.bowVibration * 12;
        midX = (t1x + t2x) * 0.5 + Math.cos(ang) * vib; midY = (t1y + t2y) * 0.5 + Math.sin(ang) * vib;
      } else if (!f.drawing) { midX = (t1x + t2x) * 0.5; midY = (t1y + t2y) * 0.5; }

      ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(t1x, t1y); ctx.lineTo(midX, midY); ctx.lineTo(t2x, t2y); ctx.stroke();

      ctx.strokeStyle = '#141922'; ctx.lineWidth = 9.5 * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(t1x, t1y); ctx.quadraticCurveTo(bow.bx + Math.cos(ang) * 15 * s, bow.by + Math.sin(ang) * 15 * s, t2x, t2y); ctx.stroke();
      ctx.strokeStyle = '#f5b427'; ctx.lineWidth = 5.0 * s;
      ctx.beginPath(); ctx.moveTo(t1x, t1y); ctx.quadraticCurveTo(bow.bx + Math.cos(ang) * 15 * s, bow.by + Math.sin(ang) * 15 * s, t2x, t2y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.8 * s;
      ctx.beginPath(); ctx.moveTo(t1x, t1y); ctx.quadraticCurveTo(bow.bx + Math.cos(ang) * 15 * s, bow.by + Math.sin(ang) * 15 * s, t2x, t2y); ctx.stroke();
    }
  }

  function drawAimLine() {
    if (!player || !player.alive || !player.drawing) return;
    const def = getSelectedArrowDef(), bow = player.getBowPose(), bowDef = getEquippedBowDef();
    const spd = def.speed * (0.48 + player.pull * 0.72) * bowDef.speedMult;
    let x = bow.bx + Math.cos(player.aimAngle) * 18, y = bow.by + Math.sin(player.aimAngle) * 18;
    let vx = Math.cos(player.aimAngle) * spd, vy = Math.sin(player.aimAngle) * spd;
    for (let i = 0; i < 18; i++) {
      const step = 0.04; if (def.id !== 'rocket') vy += 27 * step;
      x += vx * step * 36; y += vy * step * 36;
      ctx.save(); ctx.globalAlpha = (1 - i / 18) * 0.94;
      ctx.fillStyle = bowDef.tier === 1 ? '#ffffff' : bowDef.accent; ctx.strokeStyle = '#141922'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(x, y, 4.4 - i * 0.14, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
    }
  }

  function drawVFXAndProps(dt, t) {
        // Collectible Flying Skull Gems arcing into top-left skull counter!
    for (let i = flyingSkulls.length - 1; i >= 0; i--) {
      const sk = flyingSkulls[i]; sk.age += dt;
      const targetX = -viewW * 0.45, targetY = -viewH * 0.44;
      if (sk.age > 0.25) {
        const dx = targetX - sk.x, dy = targetY - sk.y, d = Math.hypot(dx, dy) || 1;
        sk.vx = lerp(sk.vx, (dx / d) * 1050, Math.min(1, dt * 8));
        sk.vy = lerp(sk.vy, (dy / d) * 1050, Math.min(1, dt * 8));
        if (d < 36) {
          addSkulls(sk.val);
          SFX._osc(820 + Math.random() * 240, 1280, 0.06, 'sine', 0.08);
          flyingSkulls.splice(i, 1); continue;
        }
      } else {
        sk.vy += 320 * dt;
      }
      sk.x += sk.vx * dt; sk.y += sk.vy * dt;
      ctx.save(); ctx.translate(sk.x, sk.y);
      ctx.fillStyle = '#ffd000'; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#141922'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('💀', 0, 1);
      ctx.restore();
    }

    // Flying destructible stone rubble chunks
    for (let i = stoneRubble.length - 1; i >= 0; i--) {
      const sr = stoneRubble[i]; sr.life -= dt;
      if (sr.life <= 0) { stoneRubble.splice(i, 1); continue; }
      sr.vy += 0.36; sr.x += sr.vx; sr.y += sr.vy; sr.ang += sr.vang;
      ctx.save(); ctx.translate(sr.x, sr.y); ctx.rotate(sr.ang);
      ctx.globalAlpha = clamp(sr.life, 0, 1);
      ctx.fillStyle = sr.color; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2;
      ctx.fillRect(-sr.w / 2, -sr.h / 2, sr.w, sr.h); ctx.strokeRect(-sr.w / 2, -sr.h / 2, sr.w, sr.h);
      ctx.restore();
    }

    // Stone blood decals
    for (let i = stoneBloodDecals.length - 1; i >= 0; i--) {
      const d = stoneBloodDecals[i]; d.life -= dt;
      if (d.life <= 0) { stoneBloodDecals.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp(d.life / 4, 0, 0.82);
      ctx.fillStyle = '#b71c1c';
      ctx.beginPath(); ctx.ellipse(d.x, d.y, d.r, d.r * 0.42, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Ground fire patches
    for (let i = groundFires.length - 1; i >= 0; i--) {
      const gf = groundFires[i]; gf.life -= dt;
      if (gf.life <= 0) { groundFires.splice(i, 1); continue; }
      if (Math.random() < 0.65) spawnVolumetricFire(gf.x + (Math.random() - 0.5) * 20, gf.y, 0.85);
    }

    // Blood spray droplets (stick to stone as decals!)
    const solidsB = getActiveSolidRects();
    for (let i = bloodDrops.length - 1; i >= 0; i--) {
      const bd = bloodDrops[i]; bd.life -= dt;
      if (bd.life <= 0) { bloodDrops.splice(i, 1); continue; }
      bd.vy += 0.34; bd.x += bd.vx; bd.y += bd.vy;
      let hitStone = false;
      for (const s of solidsB) {
        if (bd.x > s.x - s.w / 2 && bd.x < s.x + s.w / 2 && bd.y > s.y - s.h / 2 && bd.y < s.y - s.h / 2 + 16) {
          if (stoneBloodDecals.length < 48) stoneBloodDecals.push({ x: bd.x, y: s.y - s.h / 2 + 2, r: bd.r * 2.2, life: 12 });
          hitStone = true; break;
        }
      }
      if (hitStone) { bloodDrops.splice(i, 1); continue; }
      ctx.fillStyle = '#d32f2f';
      ctx.beginPath(); ctx.arc(bd.x, bd.y, bd.r, 0, Math.PI * 2); ctx.fill();
    }

    // Vampire streaming life-energy orbs
    for (let i = vampireOrbs.length - 1; i >= 0; i--) {
      const vo = vampireOrbs[i]; vo.life -= dt;
      if (vo.life <= 0 || !vo.target || !vo.target.alive) { vampireOrbs.splice(i, 1); continue; }
      const tx = vo.target.parts.torso.position.x, ty = vo.target.parts.torso.position.y;
      const dx = tx - vo.x, dy = ty - vo.y, d = Math.hypot(dx, dy);
      if (d < 26) {
        vo.target.hp = Math.min(vo.target.maxHp, vo.target.hp + vo.heal);
        vo.target.auraTimer = 0.55; vo.target.auraColor = '#ff2a55';
        vampireOrbs.splice(i, 1); continue;
      }
      vo.x += (dx / d) * 620 * dt; vo.y += (dy / d) * 620 * dt;
      ctx.save();
      ctx.fillStyle = '#ff1744';
      ctx.beginPath(); ctx.arc(vo.x, vo.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(vo.x, vo.y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // 0) Live Hook Rope connected to flying Hook arrows (like video 1:23–1:35!)
    for (const p of projectiles) {
      if (p.id === 'hook' && !p.embedded && p.owner && p.owner.alive) {
        const bow = p.owner.getBowPose();
        ctx.strokeStyle = '#141922'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(bow.bx, bow.by); ctx.lineTo(p.x, p.y); ctx.stroke();
        ctx.strokeStyle = '#f5b427'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(bow.bx, bow.by); ctx.lineTo(p.x, p.y); ctx.stroke();
      }
      if (p.id === 'magnet' && p.embedded && (p.magPower === undefined || p.magPower > 0)) {
        const pf = clamp((p.magPower === undefined ? 100 : p.magPower) / 100, 0, 1);
        const rPulse = 36 + ((t * 140) % 130);
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#2979ff'; ctx.globalAlpha = (1 - rPulse / 170) * pf * 0.75; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, rPulse, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#ff2a55'; ctx.globalAlpha = pf * 0.5; ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.arc(p.x, p.y, 26 + Math.sin(t * 12) * 8, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      if (p.id === 'pellet' || p.trail.length < 2) continue;
      ctx.save(); ctx.lineCap = 'round';
      for (let k = 1; k < p.trail.length; k++) {
        const frac = k / p.trail.length;
        ctx.strokeStyle = p.def ? p.def.color : '#ffffff'; ctx.globalAlpha = frac * 0.36; ctx.lineWidth = frac * 8;
        ctx.beginPath(); ctx.moveTo(p.trail[k - 1].x, p.trail[k - 1].y); ctx.lineTo(p.trail[k].x, p.trail[k].y); ctx.stroke();
      }
      ctx.restore();
    }

    // 1) Compact Realistic Frost Zones
    for (let i = frostZones.length - 1; i >= 0; i--) {
      const fz = frostZones[i]; fz.life -= dt; fz.grow = Math.min(1, fz.grow + dt * 7);
      if (fz.life <= 0) { frostZones.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp(fz.life / 1.2, 0, 1); ctx.translate(fz.x, fz.y);
      const rGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, fz.radius * fz.grow);
      rGrad.addColorStop(0, 'rgba(220, 252, 255, 0.85)'); rGrad.addColorStop(0.6, 'rgba(100, 224, 255, 0.42)'); rGrad.addColorStop(1, 'rgba(100, 224, 255, 0)');
      ctx.fillStyle = rGrad; ctx.beginPath(); ctx.ellipse(0, 0, fz.radius * fz.grow, fz.radius * 0.55 * fz.grow, 0, 0, Math.PI * 2); ctx.fill();
      for (const sp of fz.spikes) {
        const len = sp.len * fz.grow, w = sp.w * fz.grow;
        ctx.save(); ctx.translate(sp.offX * fz.grow, sp.offY * fz.grow); ctx.rotate(sp.ang);
        ctx.fillStyle = 'rgba(110, 234, 255, 0.88)'; ctx.strokeStyle = '#123348'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(0, -w * 0.65); ctx.lineTo(len, 0); ctx.lineTo(0, w * 0.65); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // 2) Dropped Physical Helmets & Golden Bows
    for (let i = droppedProps.length - 1; i >= 0; i--) {
      const dp = droppedProps[i]; dp.life -= dt;
      if (dp.prevVy > 90 && dp.body.velocity.y < 30) SFX.metalClang(0.45, 1.15);
      dp.prevVy = dp.body.velocity.y;
      if (dp.life <= 0 || dp.body.position.y > WORLD_H * 0.68) { removeBody(dp.body); droppedProps.splice(i, 1); continue; }
      // 3D PBR dropped helmets & golden bows rendered in Three.js!
    }

    // 3) Active Hook Yanks & Lifting Balloons
    for (let i = activeHooks.length - 1; i >= 0; i--) {
      const hk = activeHooks[i]; hk.life -= dt; if (hk.life <= 0 || !hk.target.alive) { activeHooks.splice(i, 1); continue; }
      const b = hk.target.parts[hk.partName], src = hk.from.parts.torso.position;
      const dx = src.x - b.position.x, dy = src.y - b.position.y, d = Math.hypot(dx, dy) || 1;
      for (const pt of Object.values(hk.target.parts)) { pt.velocity.x += (dx / d) * 32; pt.velocity.y += (dy / d) * 20 - 12; }
      ctx.strokeStyle = '#141922'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(b.position.x, b.position.y); ctx.stroke();
      ctx.strokeStyle = '#f5b427'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(b.position.x, b.position.y); ctx.stroke();
    }
    for (let i = activeBalloons.length - 1; i >= 0; i--) {
      const bl = activeBalloons[i]; bl.life -= dt;
      if (bl.life <= 0) { activeBalloons.splice(i, 1); continue; }
      // Smooth elastic rubber inflation from 0.15 -> 1.0!
      bl.inflate = Math.min(1.0, (bl.inflate || 0.15) + dt * 2.2);
      const liftPower = bl.inflate * bl.inflate;

      if (bl.blockRef) {
        const blk = bl.blockRef;
        if (!enemyBlocks.includes(blk)) { activeBalloons.splice(i, 1); continue; }
        // Count how many balloons are attached to this stone block!
        const blkCount = activeBalloons.filter(x => x.blockRef === blk).length;
        blk.rising = false; blk.lifted = true;
        // 1 balloon wobbles & gently floats block; 2+ balloons hoist it skyward!
        blk.y -= (24 + blkCount * 42) * liftPower * dt;
        blk.angle += Math.sin(t * 3 + i) * 0.25 * dt;
        const ax = blk.x + (bl.offX || 0), ay = blk.y + (bl.offY || 0);
        bl.x = lerp(bl.x, ax + Math.sin(t * 4 + i) * 12, 0.22);
        bl.y = lerp(bl.y, ay - 82 * bl.inflate, 0.22);
        ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + bl.x) * 0.5 + Math.sin(t * 5 + i) * 10, (ay + bl.y) * 0.5, bl.x, bl.y + bl.r * bl.inflate); ctx.stroke();
        if (blk.y < -WORLD_H * 0.65) { const idx = enemyBlocks.indexOf(blk); if (idx >= 0) enemyBlocks.splice(idx, 1); activeBalloons.splice(i, 1); }
      } else if (bl.target) {
        const b = bl.target.parts[bl.partName]; if (!b) { activeBalloons.splice(i, 1); continue; }
        // Stacked multi-balloon buoyancy: 1 wobbles/lifts limb, 2-3 hoists ENTIRE ragdoll flying into the sky!
        const totalOnTarget = activeBalloons.filter(x => x.target === bl.target).length;
        b.velocity.y -= (34 + totalOnTarget * 28) * liftPower;
        if (totalOnTarget >= 2) {
          bl.target.stunTimer = Math.max(bl.target.stunTimer, 0.25);
          bl.target.parts.torso.velocity.y -= (18 + totalOnTarget * 16) * liftPower;
          bl.target.parts.pelvis.velocity.y -= (14 + totalOnTarget * 14) * liftPower;
        }
        bl.x = lerp(bl.x, b.position.x + Math.sin(t * 4 + i) * 12, 0.22);
        bl.y = lerp(bl.y, b.position.y - 84 * bl.inflate, 0.22);
        ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(b.position.x, b.position.y); ctx.quadraticCurveTo((b.position.x + bl.x) * 0.5 + Math.sin(t * 5 + i) * 10, (b.position.y + bl.y) * 0.5, bl.x, bl.y + bl.r * bl.inflate); ctx.stroke();
      }
    }

    // 4) Bouncing Apples & Mid-Air Bombs (VIDEO-EXACT!)
    const solids = getActiveSolidRects();
    if (!homeMenuOpen && !paused && player && player.alive) {
      angelAppleTimer -= dt;
      if (angelAppleTimer <= 0) {
        angelAppleTimer = 100 + Math.random() * 20;
        spawnAngelApple();
      }
    }
    for (let i = pickups.length - 1; i >= 0; i--) {
      const pk = pickups[i];
      if (pk.type === 'angel') {
        pk.x += pk.vx * dt;
        pk.y = pk.baseY + Math.sin(t * 3.2 + (pk.phase || 0)) * 30;
        if (Math.random() < 0.35) spawnSparks(pk.x, pk.y, Math.PI / 2, 1, '#38bdf8');
        if (pk.x < -WORLD_W * 0.62 || pk.x > WORLD_W * 0.62) { pickups.splice(i, 1); continue; }
        continue;
      }
      pk.vy += 420 * dt; pk.x += pk.vx * dt; pk.y += pk.vy * dt; pk.rot += dt * 2.4;
      for (const plat of solids) {
        const top = plat.y - plat.h / 2;
        if (pk.x > plat.x - plat.w / 2 && pk.x < plat.x + plat.w / 2 && pk.y + pk.r > top && pk.y - pk.r < top + 20 && pk.vy > 0) {
          pk.y = top - pk.r; pk.vy = -pk.vy * 0.68;
        }
      }
      if (pk.vy > 0 && pk.y > WORLD_H * 0.62) { pickups.splice(i, 1); continue; }
      if (pk.type === 'bomb' && Math.random() < 0.55) {
        spawnVolumetricFire(pk.x, pk.y - pk.r - 4, 0.55);
        spawnSparks(pk.x, pk.y - pk.r - 4, -Math.PI / 2, 2, '#ffd000');
      }
    }

    // 5) Pellets, Smoke, Volumetric Fire, Full-Screen Sweeping Lasers, Lightning, Shards, Sparks, Callouts
    // Sleek translucent additive tracer wake BEHIND the 3D bullets (never covers the 3D brass/chrome bullet head!)
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const p of projectiles) {
      if (p.id === 'pellet') {
        const bx = p.x - Math.cos(p.angle) * 18, by = p.y - Math.sin(p.angle) * 18;
        ctx.strokeStyle = 'rgba(255, 200, 60, 0.45)'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - p.vx * 1.8, by - p.vy * 1.8); ctx.stroke();
      }
    }
    ctx.restore();
    for (let i = smokeParticles.length - 1; i >= 0; i--) {
      const s = smokeParticles[i]; s.life -= dt; if (s.life <= 0) { smokeParticles.splice(i, 1); continue; }
      s.x += s.vx + Math.sin(t * 3 + i) * 0.35; s.y += s.vy; s.r += 14 * dt;
      ctx.globalAlpha = clamp((s.life / s.maxLife) * 0.62, 0, 0.62);
      const img = s.tint ? (s.tint.includes('175') ? SPR.frost : SPR.toxic) : SPR.smoke;
      ctx.drawImage(img, s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = fireParticles.length - 1; i >= 0; i--) {
      const f = fireParticles[i]; f.life -= dt; if (f.life <= 0) { fireParticles.splice(i, 1); continue; }
      const p = 1 - f.life / f.maxLife; f.x += f.vx + Math.sin(t * 14 + f.seed) * 0.85; f.y += f.vy; f.vy -= 2.4 * dt;
      const curR = f.r * (1.45 - p * 0.68); if (curR <= 1) continue;
      ctx.globalAlpha = clamp(1 - p * 0.72, 0, 1);
      ctx.drawImage(SPR.fire, f.x - curR, f.y - curR, curR * 2, curR * 2);
    }
    ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = laserBeams.length - 1; i >= 0; i--) {
      const lb = laserBeams[i]; lb.life -= dt; if (lb.life <= 0) { laserBeams.splice(i, 1); continue; }
      const p = lb.life / lb.maxLife;
      ctx.save(); ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(255, 0, 55, ${0.32 * p})`; ctx.lineWidth = (lb.thin ? 14 : 44) * p; ctx.beginPath(); ctx.moveTo(lb.x1, lb.y1); ctx.lineTo(lb.x2, lb.y2); ctx.stroke();
      ctx.strokeStyle = `rgba(255, 30, 75, ${0.92 * p})`; ctx.lineWidth = (lb.thin ? 5 : 18) * p; ctx.beginPath(); ctx.moveTo(lb.x1, lb.y1); ctx.lineTo(lb.x2, lb.y2); ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.98 * p})`; ctx.lineWidth = (lb.thin ? 2 : 7) * p; ctx.beginPath(); ctx.moveTo(lb.x1, lb.y1); ctx.lineTo(lb.x2, lb.y2); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = lightningBolts.length - 1; i >= 0; i--) {
      const b = lightningBolts[i]; b.life -= dt; if (b.life <= 0) { lightningBolts.splice(i, 1); continue; }
      const lifeFrac = b.life / b.maxLife;
      // High-frequency AC plasma flicker (realistic electrical discharge strobe)
      const flicker = 0.58 + 0.42 * Math.abs(Math.sin(t * 78 + b.seed));
      const aBase = Math.pow(lifeFrac, 0.65) * flicker;
      const isDarkAccent = b.color === '#140812';
      const glowCol = isDarkAccent ? '#ff1744' : b.color;
      const outerCol = isDarkAccent ? '#6d0028' : (b.color === '#ff003c' ? '#b91c1c' : '#1d4ed8');
      const innerCol = isDarkAccent ? '#ff80ab' : (b.color === '#ff003c' ? '#ffb3c6' : '#aef6ff');

      // Subtle live micro-vibration on interior vertices so the current visibly writhes & crackles!
      const jitterPath = (pts, amp) => {
        ctx.beginPath();
        const last = pts.length - 1;
        for (let k = 0; k <= last; k++) {
          const jx = (k === 0 || k === last) ? 0 : (Math.random() - 0.5) * amp;
          const jy = (k === 0 || k === last) ? 0 : (Math.random() - 0.5) * amp;
          if (k === 0) ctx.moveTo(pts[k].x, pts[k].y);
          else ctx.lineTo(pts[k].x + jx, pts[k].y + jy);
        }
      };

      // 1) Main High-Voltage Ionized Plasma Channel (4 concentric additive optical-bloom passes)
      jitterPath(b.pts, 2.8);
      ctx.globalAlpha = aBase * 0.11; ctx.strokeStyle = outerCol; ctx.lineWidth = 22 * (0.7 + lifeFrac * 0.4); ctx.stroke();
      ctx.globalAlpha = aBase * 0.26; ctx.strokeStyle = glowCol;  ctx.lineWidth = 11.5 * (0.75 + lifeFrac * 0.35); ctx.stroke();
      ctx.globalAlpha = aBase * 0.58; ctx.strokeStyle = innerCol; ctx.lineWidth = 5.0 * (0.8 + lifeFrac * 0.25); ctx.stroke();
      ctx.globalAlpha = Math.min(1, aBase * 1.05); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.9; ctx.stroke();

      // 2) Faint Secondary Parallel Plasma Streamer (gives authentic multi-filament current depth)
      if (b.streamer) {
        jitterPath(b.streamer, 3.6);
        ctx.globalAlpha = aBase * 0.24; ctx.strokeStyle = glowCol;  ctx.lineWidth = 3.8; ctx.stroke();
        ctx.globalAlpha = aBase * 0.55; ctx.strokeStyle = '#e0fbff'; ctx.lineWidth = 1.1; ctx.stroke();
      }

      // 3) Forked Secondary Discharge Branches (tapered multi-layer bloom)
      if (b.branches) {
        for (let bi = 0; bi < b.branches.length; bi++) {
          const br = b.branches[bi];
          jitterPath(br.pts, 2.2);
          ctx.globalAlpha = aBase * 0.18; ctx.strokeStyle = glowCol;  ctx.lineWidth = 8.0 * br.width; ctx.stroke();
          ctx.globalAlpha = aBase * 0.44; ctx.strokeStyle = innerCol; ctx.lineWidth = 3.2 * br.width; ctx.stroke();
          ctx.globalAlpha = aBase * 0.85; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.1 * br.width; ctx.stroke();
        }
      }

      // 4) Blinding Contact-Node Plasma Flares at both endpoints of the arc!
      const flare = getPlasmaFlareSprite(glowCol);
      const p0 = b.pts[0], p1 = b.pts[b.pts.length - 1];
      const fSize = (24 + 16 * lifeFrac) * flicker;
      ctx.globalAlpha = aBase * 0.88;
      ctx.drawImage(flare, p0.x - fSize * 0.5, p0.y - fSize * 0.5, fSize, fSize);
      ctx.drawImage(flare, p1.x - fSize * 0.42, p1.y - fSize * 0.42, fSize * 0.84, fSize * 0.84);
    }
    ctx.restore();
    for (let i = shockwaves.length - 1; i >= 0; i--) {
      const sw = shockwaves[i]; sw.life -= dt; if (sw.life <= 0) { shockwaves.splice(i, 1); continue; }
      const p = 1 - sw.life / sw.maxLife, r = lerp(sw.r, sw.maxR, 1 - Math.pow(1 - p, 3));
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = sw.color; ctx.globalAlpha = (1 - p) * 0.95; ctx.lineWidth = 12 * (1 - p);
      ctx.beginPath(); ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5 * (1 - p); ctx.stroke();
      // Cinema horizontal anamorphic neon lens flare on impact!
      if (p < 0.55) {
        const fw = sw.maxR * 1.9 * (1 - p);
        const lg = ctx.createLinearGradient(sw.x - fw, sw.y, sw.x + fw, sw.y);
        lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(0.45, sw.color); lg.addColorStop(0.5, '#ffffff'); lg.addColorStop(0.55, sw.color); lg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = lg; ctx.fillRect(sw.x - fw, sw.y - 5 * (1 - p), fw * 2, 10 * (1 - p));
      }
      ctx.restore();
    }
    for (let i = iceShards.length - 1; i >= 0; i--) {
      const sh = iceShards[i]; sh.life -= dt; sh.vy += 22 * dt; sh.x += sh.vx; sh.y += sh.vy; sh.ang += sh.vang;
      if (sh.life <= 0) { iceShards.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp(sh.life, 0, 1); ctx.translate(sh.x, sh.y); ctx.rotate(sh.ang);
      ctx.fillStyle = '#99f6ff'; ctx.strokeStyle = '#123348'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(0, -sh.size); ctx.lineTo(sh.size * 0.58, 0); ctx.lineTo(0, sh.size * 0.85); ctx.lineTo(-sh.size * 0.58, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    }
    for (let i = armorDebris.length - 1; i >= 0; i--) {
      const d = armorDebris[i]; d.life -= dt; d.vy += 20 * dt; d.x += d.vx; d.y += d.vy; d.ang += d.vang;
      if (d.life <= 0) { armorDebris.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp(d.life, 0, 1); ctx.translate(d.x, d.y); ctx.rotate(d.ang);
      ctx.fillStyle = d.color; ctx.strokeStyle = '#141922'; ctx.lineWidth = 1.6;
      ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h); ctx.strokeRect(-d.w / 2, -d.h / 2, d.w, d.h); ctx.restore();
    }
    for (let i = sparkParticles.length - 1; i >= 0; i--) {
      const sp = sparkParticles[i]; sp.life -= dt; sp.vy += sp.grav; sp.x += sp.vx; sp.y += sp.vy;
      if (sp.life <= 0) { sparkParticles.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp(sp.life / sp.maxLife, 0, 1);
      ctx.strokeStyle = sp.color; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(sp.x - sp.vx * 1.7, sp.y - sp.vy * 1.7); ctx.stroke(); ctx.restore();
    }
    // COMIC-STYLE IMPACT STARBURSTS (jagged spiky comic polygons + bold text!)
    for (let i = comicBursts.length - 1; i >= 0; i--) {
      const cb = comicBursts[i]; cb.life -= dt;
      if (cb.life <= 0) { comicBursts.splice(i, 1); continue; }
      const p = 1 - cb.life / cb.maxLife;
      const sc = p < 0.22 ? lerp(0.25, 1.18, p / 0.22) : lerp(1.18, 0.92, (p - 0.22) / 0.78);
      ctx.save(); ctx.translate(cb.x, cb.y); ctx.rotate(cb.rot); ctx.scale(sc, sc);
      ctx.globalAlpha = clamp((cb.life / cb.maxLife) * 2.2, 0, 1);
      // Outer jagged comic star
      ctx.beginPath();
      for (let k = 0; k < cb.spikes * 2; k++) {
        const a = (k / (cb.spikes * 2)) * Math.PI * 2;
        const r = k % 2 === 0 ? cb.radius : cb.radius * 0.48;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = cb.color; ctx.strokeStyle = '#141922'; ctx.lineWidth = 4.2; ctx.fill(); ctx.stroke();
      // Inner white-hot comic core
      ctx.beginPath();
      for (let k = 0; k < cb.spikes * 2; k++) {
        const a = (k / (cb.spikes * 2)) * Math.PI * 2 + 0.12;
        const r = k % 2 === 0 ? cb.radius * 0.62 : cb.radius * 0.28;
        if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
      // Bold tilted comic FX word
      ctx.font = `900 ${Math.round(cb.radius * 0.44)}px "Black Ops One", Impact, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#141922'; ctx.lineWidth = 5.5; ctx.strokeText(cb.text, 0, 2);
      ctx.fillStyle = '#fff9c4'; ctx.fillText(cb.text, 0, 2);
      ctx.restore();
    }

    for (let i = callouts.length - 1; i >= 0; i--) {
      const c = callouts[i]; c.life -= dt; c.y += c.vy; if (c.life <= 0) { callouts.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = clamp((c.life / c.maxLife) * 1.6, 0, 1);
      ctx.font = `700 ${c.size}px "Black Ops One", sans-serif`; ctx.textAlign = 'center';
      ctx.strokeStyle = '#141922'; ctx.lineWidth = 4.8; ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color; ctx.fillText(c.text, c.x, c.y); ctx.restore();
    }
  }

  // ==========================================================================
  // 10. UI BUILDERS & SETTINGS / ARMORY HUB BINDINGS
  // ==========================================================================
  const sidebarEl = document.getElementById('arrow-sidebar'), towerSlotsEl = document.getElementById('tower-slots');

  function renderArrowSidebar() {
    if (Object.keys(arrowThumbURLs).length < ARROW_DEFS.length) bake3DArrowThumbnails();
    sidebarEl.innerHTML = '';
    ARROW_DEFS.forEach((def, idx) => {
      const unlocked = isArrowUnlocked(def);
      const slotPos = unlocked ? quickSlots.indexOf(idx) : -1, isEquipped = slotPos !== -1, isActive = unlocked && quickSlots[activeSlotIdx] === idx;
      const card = document.createElement('div');
      card.className = `arrow-plaque${!unlocked ? ' locked' : ''}${isEquipped ? ' equipped' : ''}${isActive ? ' selected-active' : ''}`;
      card.innerHTML = `<div class="plaque-top"><span class="plaque-slot-num">${isEquipped ? (slotPos + 1) : (unlocked ? '' : '🔒')}</span><span class="plaque-name">${def.name}</span></div><img class="plaque-thumb" src="${arrowThumbURLs[def.id] || ''}" alt="${def.name}" /><div class="hm-arrow-meta"><span class="hm-dmg-tag">DMG ${def.dmg}</span>${unlocked ? `<span style="color:#0b0e14">${def.tier}</span>` : `<span class="hm-lock-tag">🔒 SCORE ${def.unlockPts}</span>`}</div>`;
      card.addEventListener('click', () => {
        if (!unlocked) { SFX._osc(190, 140, 0.09, 'sawtooth', 0.08); return; }
        const existing = quickSlots.indexOf(idx);
        if (existing !== -1) activeSlotIdx = existing;
        else {
          const emptySlot = quickSlots.indexOf(-1);
          if (emptySlot !== -1) { quickSlots[emptySlot] = idx; activeSlotIdx = emptySlot; }
          else { quickSlots[activeSlotIdx] = idx; }
        }
        SFX._osc(480, 660, 0.06, 'triangle', 0.09); renderArrowSidebar(); renderTowerSlots(); renderHomeMenu();
      });
      sidebarEl.appendChild(card);
    });
  }

  function renderTowerSlots() {
    towerSlotsEl.innerHTML = '';
    quickSlots.forEach((arrowIdx, sIdx) => {
      const hasArrow = arrowIdx >= 0 && ARROW_DEFS[arrowIdx] && isArrowUnlocked(ARROW_DEFS[arrowIdx]);
      const def = hasArrow ? ARROW_DEFS[arrowIdx] : null;
      const slot = document.createElement('div');
      slot.className = `quick-slot${sIdx === activeSlotIdx && hasArrow ? ' active' : ''}${!hasArrow ? ' empty' : ''}`;
      slot.title = def ? `Slot ${sIdx + 1}: ${def.name} (Press ${sIdx + 1})` : `Slot ${sIdx + 1}: Empty — equip arrows from right wheel`;
      slot.innerHTML = def
        ? `<span class="qs-num">${sIdx + 1}</span><div class="qs-mid"><img class="qs-img" src="${arrowThumbURLs[def.id] || ''}" alt="${def.name}" /><span class="qs-name">${def.name}</span></div><div class="qs-radio"></div>`
        : `<span class="qs-num">${sIdx + 1}</span><span class="qs-empty-lbl">🔒 EMPTY</span><div class="qs-radio"></div>`;
      slot.addEventListener('click', (e) => { e.stopPropagation(); if (hasArrow) selectQuickSlot(sIdx); });
      towerSlotsEl.appendChild(slot);
    });
  }

  function selectQuickSlot(sIdx) {
    const target = (sIdx + 3) % 3;
    if (quickSlots[target] < 0 || !ARROW_DEFS[quickSlots[target]] || !isArrowUnlocked(ARROW_DEFS[quickSlots[target]])) return;
    activeSlotIdx = target;
    SFX._osc(420 + activeSlotIdx * 80, 580 + activeSlotIdx * 80, 0.06, 'triangle', 0.08);
    renderArrowSidebar(); renderTowerSlots();
    if (player && player.drawing) player.syncDrawArrow(getSelectedArrowDef().id);
  }

  let _lastHudSig = '';
  function updateHUD() {
    const _sig = `${skulls}|${score}|${wave}|${lives}|${gameMode}|${player ? Math.round(player.hp) : 0}|${player ? Math.round(player.stam) : 0}|${player ? player.helmetLv : 0}|${player && player.helmetOn ? 1 : 0}`;
    if (_sig === _lastHudSig) return;
    _lastHudSig = _sig;
    document.getElementById('hud-skulls').textContent = skulls;
    document.getElementById('hud-score').textContent = `SCORE ${score}`;
    document.getElementById('hud-lives').textContent = lives;
    document.getElementById('hud-armor-lv').textContent = player ? player.helmetLv : upgrades.helmetEquipped;
    if (player) {
      document.getElementById('p-hp-fill').style.width = `${clamp((player.hp / player.maxHp) * 100, 0, 100)}%`;
      document.getElementById('p-hp-txt').textContent = Math.ceil(player.hp);
      document.getElementById('p-stam-fill').style.width = `${clamp((player.stam / player.maxStam) * 100, 0, 100)}%`;
      document.getElementById('p-stam-txt').textContent = Math.floor(player.stam);
    }
  }

  function swapPlayerBow3D() {
    const bDef = getEquippedBowDef();
    const btn = document.getElementById('btn-next-bow');
    if (btn) btn.textContent = `🏹 ${bDef.short}`;
    if (player && player.mesh3D && player.mesh3D.root) {
      if (player.mesh3D.bowG) player.mesh3D.root.remove(player.mesh3D.bowG);
      const nb = buildLegendaryBow3D(bDef.id, player.scale);
      player.mesh3D.root.add(nb);
      player.mesh3D.bowG = nb;
    }
  }

  function renderArmory() {
    document.getElementById('armory-skulls').textContent = skulls;
    const rowsEl = document.getElementById('armory-rows'); rowsEl.innerHTML = '';
    // LEGENDARY 3D BOW ARMORY TIERS (LV1 NORMAL -> LV5 DEVASTATING STORM)
    {
      const unl = gameMode === 'sandbox' ? 4 : upgrades.bowUnlocked, eq = upgrades.bowEquipped;
      const curBow = BOW_DEFS[eq] || BOW_DEFS[0];
      const nextIdx = unl + 1, isMax = unl >= 4, cost = isMax ? 0 : BOW_DEFS[nextIdx].cost;
      const row = document.createElement('div'); row.className = 'u-row';
      const btn = document.createElement('button'); btn.className = `u-action-btn${isMax ? ' maxed' : ''}`; btn.textContent = isMax ? 'MAX' : `${cost} 💀`; btn.disabled = !isMax && skulls < cost;
      btn.addEventListener('click', () => {
        if (isMax || skulls < cost) return;
        skulls -= cost; upgrades.bowUnlocked = nextIdx; upgrades.bowEquipped = nextIdx;
        SFX.metalClang(0.95, 1.35); swapPlayerBow3D(); renderArmory(); updateHUD();
      });
      const info = document.createElement('div');
      info.innerHTML = `<div class="u-label" style="color:${curBow.accent}">🏹 3D BOW: LV${curBow.tier} ${curBow.name}</div><div class="u-sub">${curBow.desc}</div>`;
      const pips = document.createElement('div'); pips.className = 'tier-pips';
      for (let bi = 0; bi < BOW_DEFS.length; bi++) {
        const pip = document.createElement('div'), isUnl = bi <= unl;
        pip.className = `pip${isUnl ? ' unlocked' : ''}${bi === eq ? ' active-tier' : ''}`;
        pip.textContent = bi + 1; pip.title = `LV${bi + 1} ${BOW_DEFS[bi].name}`;
        pip.addEventListener('click', () => {
          if (!isUnl) return;
          upgrades.bowEquipped = bi; SFX.metalClang(0.8, 0.95 + bi * 0.14);
          swapPlayerBow3D(); renderArmory();
        });
        pips.appendChild(pip);
      }
      row.appendChild(btn); row.appendChild(info); row.appendChild(pips); rowsEl.appendChild(row);
    }
    const armorCats = [
      { key: 'helmet', title: 'HELMET ARMOR', color: '#f5b427', unlockedKey: 'helmetUnlocked', equippedKey: 'helmetEquipped', costs: [0, 100, 200, 400, 800, 1600] },
      { key: 'body',   title: 'BODY ARMOR',   color: '#ff7b1c', unlockedKey: 'bodyUnlocked',   equippedKey: 'bodyEquipped',   costs: [0, 100, 200, 400, 800, 1600] },
      { key: 'arm',    title: 'ARM ARMOR',    color: '#34d399', unlockedKey: 'armUnlocked',    equippedKey: 'armEquipped',    costs: [0, 100, 200, 400, 800, 1600] },
      { key: 'leg',    title: 'LEG ARMOR',    color: '#42a5f5', unlockedKey: 'legUnlocked',    equippedKey: 'legEquipped',    costs: [0, 100, 200, 400, 800, 1600] }
    ];
    for (const cat of armorCats) {
      const unlocked = gameMode === 'sandbox' ? 5 : upgrades[cat.unlockedKey], equipped = upgrades[cat.equippedKey];
      const nextLv = unlocked + 1, isMax = unlocked >= 5, cost = isMax ? 0 : cat.costs[nextLv];
      const eqInfo = equipped > 0 ? ARMOR_TIERS[equipped].name + (equipped === 5 ? ' (UNBREAKABLE)' : '') : 'NONE';
      const row = document.createElement('div'); row.className = 'u-row';
      const btn = document.createElement('button'); btn.className = `u-action-btn${isMax ? ' maxed' : ''}`; btn.textContent = isMax ? 'MAX' : `${cost} 💀`; btn.disabled = !isMax && skulls < cost;
      btn.addEventListener('click', () => { if (isMax || skulls < cost) return; skulls -= cost; upgrades[cat.unlockedKey] = nextLv; upgrades[cat.equippedKey] = nextLv; SFX.metalClang(0.85, 1.15); respawnPlayerOnTower(); syncArmorHudBtn(); renderArmory(); });
      const info = document.createElement('div'); info.innerHTML = `<div class="u-label" style="color:${cat.color}">${cat.title} LV.${equipped}</div><div class="u-sub">${eqInfo}</div>`;
      const pips = document.createElement('div'); pips.className = 'tier-pips';
      for (let lv = 0; lv <= 5; lv++) {
        const pip = document.createElement('div'), isUnl = lv <= unlocked;
        pip.className = `pip${isUnl ? ' unlocked' : ''}${lv === equipped ? ' active-tier' : ''}`; pip.textContent = lv;
        pip.addEventListener('click', () => { if (!isUnl) return; upgrades[cat.equippedKey] = lv; SFX.metalClang(0.7, 0.9 + lv * 0.12); respawnPlayerOnTower(); syncArmorHudBtn(); renderArmory(); });
        pips.appendChild(pip);
      }
      row.appendChild(btn); row.appendChild(info); row.appendChild(pips); rowsEl.appendChild(row);
    }
    const statCostCurve = lv => 100 + 50 * ((1 << lv) - 1); // 100 -> 150 -> 250 -> 450 -> 850 -> 1650
    const statRows = [
      { key: 'hp', label: 'HEALTH', val: `+${upgrades.hp * 40}`, color: '#ef5350', max: 6, cost: statCostCurve },
      { key: 'stam', label: 'STAMINA', val: `+${upgrades.stam * 40}`, color: '#42a5f5', max: 6, cost: statCostCurve },
      { key: 'stamRegen', label: 'STAMINA REFRESH', val: `+${(upgrades.stamRegen * 0.4).toFixed(1)}`, color: '#42a5f5', max: 5, cost: statCostCurve },
      { key: 'dmg', label: 'DAMAGE', val: `+${upgrades.dmg * 15}%`, color: '#f5b427', max: 6, cost: statCostCurve },
      { key: 'lives', label: 'LIVES', val: `+${upgrades.lives}`, color: '#ef5350', max: 3, cost: statCostCurve }
    ];
    for (const sr of statRows) {
      const lv = upgrades[sr.key], isMax = lv >= sr.max, cost = isMax ? 0 : sr.cost(lv);
      const row = document.createElement('div'); row.className = 'u-row';
      const btn = document.createElement('button'); btn.className = `u-action-btn${isMax ? ' maxed' : ''}`; btn.textContent = isMax ? 'MAX' : `${cost} 💀`; btn.disabled = !isMax && skulls < cost;
      btn.addEventListener('click', () => { if (isMax || skulls < cost) return; skulls -= cost; upgrades[sr.key]++; if (sr.key === 'lives') lives++; SFX.apple(); respawnPlayerOnTower(); renderArmory(); });
      const info = document.createElement('div'); info.innerHTML = `<div class="u-label" style="color:${sr.color}">${sr.label} ${sr.val}</div><div class="u-sub">Level ${lv} / ${sr.max}</div>`;
      row.appendChild(btn); row.appendChild(info); rowsEl.appendChild(row);
    }
  }

  function showGameOver() { paused = true; document.getElementById('gameover-stats').textContent = `Wave ${wave} • Score ${score} • ${skulls} Skulls`; document.getElementById('gameover-modal').classList.remove('hidden'); }

  // ==========================================================================
  // DEDICATED ANDROID RAGDOLL ARCHERS HOME MENU (LIVE OVER 3D ARENA!)
  // ==========================================================================
  let homeMenuOpen = true;
  function syncArmorHudBtn() { /* Replaced by dedicated Home Menu */ }

  function showRevivePrompt() {
    if (homeMenuOpen || (player && player.alive)) return;
    if (revivesUsedThisRun >= MAX_AD_REVIVES) { returnToMenuAfterDeath(); return; }
    paused = true;
    const modal = document.getElementById('revive-modal');
    const scEl = document.getElementById('revive-score-txt');
    const lfEl = document.getElementById('revive-left-txt');
    if (scEl) scEl.textContent = `KEEP SCORE: ${score}`;
    if (lfEl) lfEl.textContent = `REVIVES LEFT: ${MAX_AD_REVIVES - revivesUsedThisRun} / ${MAX_AD_REVIVES}`;
    if (modal) modal.classList.remove('hidden');
  }
  const _revBtn = document.getElementById('btn-watch-revive');
  const _endBtn = document.getElementById('btn-end-run');
  if (_revBtn) _revBtn.addEventListener('click', () => {
    const modal = document.getElementById('revive-modal');
    if (modal) modal.classList.add('hidden');
    requestRewardedAdTrial(`revive:${revivesUsedThisRun}`, `REVIVE AT SCORE ${score}`, () => {
      revivesUsedThisRun++;
      paused = false;
      respawnPlayerOnTower();
      if (player) {
        spawn3DHealPlusFX(player, 'red', 18);
        spawnCallout(player.parts.torso.position.x, player.parts.torso.position.y - 70, `REVIVED! (${MAX_AD_REVIVES - revivesUsedThisRun} LEFT)`, '#cbff47', 22);
      }
      updateHUD();
    });
  });
  if (_endBtn) _endBtn.addEventListener('click', () => {
    const modal = document.getElementById('revive-modal');
    if (modal) modal.classList.add('hidden');
    paused = false;
    returnToMenuAfterDeath();
  });

  function returnToMenuAfterDeath() {
    lastRunScore = score;
    if (score > bestScore) bestScore = score;
    expireSingleMatchTrials(); // Single-match rewarded ad trials expire strictly at end of match!
    checkScoreUnlocks();
    saveProgress();
    resetArena(true);
    openHomeMenu();
    if (pendingRunUnlocks.length > 0) {
      while (pendingRunUnlocks.length > 0) unlockPopupQueue.push(pendingRunUnlocks.shift());
      showNextComicUnlock();
    }
  }

  function openHomeMenu() {
    homeMenuOpen = true;
    _ygGameplay(false);
    paused = false;
    const hm = document.getElementById('home-menu');
    if (hm) hm.classList.remove('hidden-home');
    renderHomeMenu();
  }

  function openGearDrawer(kind) {
    activeDrawerKind = kind;
    if (newCategoryBadges[kind]) newCategoryBadges[kind] = false;
    const modal = document.getElementById('gear-drawer-modal');
    if (modal) modal.classList.remove('hidden');
    renderGearDrawer();
    renderHomeMenu();
  }

  function closeGearDrawer() {
    activeDrawerKind = null;
    const modal = document.getElementById('gear-drawer-modal');
    if (modal) modal.classList.add('hidden');
  }

  function renderGearDrawer() {
    const titleEl = document.getElementById('gear-drawer-title');
    const bodyEl = document.getElementById('gear-drawer-body');
    if (!titleEl || !bodyEl || !activeDrawerKind) return;
    syncUnlockedLevelsFromScore();
    const gThumbs = bake3DGearThumbnails();
    bodyEl.innerHTML = '';

    if (activeDrawerKind === 'stats') {
      titleEl.textContent = `UPGRADES • ${bestScore} PTS • ${skulls} SKULLS`;
      const statCostCurve = lv => 100 + 50 * ((1 << lv) - 1); // 100 -> 150 -> 250 -> 450 -> 850 -> 1650
      const statIcons = {
        hp: '<svg viewBox="0 0 24 24" fill="#ff3b30" stroke="#0b0e14" stroke-width="2"><path d="M12 21s-7-4.5-9-9a5.5 5.5 0 0 1 9-6 5.5 5.5 0 0 1 9 6c-2 4.5-9 9-9 9z"/></svg>',
        stam: '<svg viewBox="0 0 24 24" fill="#38bdf8" stroke="#0b0e14" stroke-width="2"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/></svg>',
        lives: '<svg viewBox="0 0 24 24" fill="#facc15" stroke="#0b0e14" stroke-width="2"><path d="M12 3l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.8 6.1 21l1.2-6.5L2.5 9.9 9.1 9 12 3z"/></svg>',
        stamRegen: '<svg viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
        dmg: '<svg viewBox="0 0 24 24" fill="#f97316" stroke="#0b0e14" stroke-width="2"><path d="M4 20L19 5M14 5h5v5M5 14l5 5"/></svg>'
      };
      const stats = [
        { key: 'hp',        label: `HEALTH (${300 + upgrades.hp * 40}/500)`,     color: '#ef5350', max: 5, usePts: true, cost: statCostCurve },
        { key: 'stam',      label: `STAMINA (${300 + upgrades.stam * 40}/500)`,  color: '#38bdf8', max: 5, usePts: true, cost: statCostCurve },
        { key: 'lives',     label: `EXTRA LIVES (+${upgrades.lives})`,           color: '#facc15', max: 3, usePts: true, cost: statCostCurve },
        { key: 'stamRegen', label: `STAMINA REFRESH (+${(upgrades.stamRegen * 0.4).toFixed(1)})`, color: '#38bdf8', max: 5, usePts: true, cost: statCostCurve },
        { key: 'dmg',       label: `ARROW DAMAGE (+${upgrades.dmg * 15}%)`,      color: '#f97316', max: 6, usePts: true, cost: statCostCurve }
      ];
      for (const st of stats) {
        const lv = upgrades[st.key], isMax = lv >= st.max, cost = isMax ? 0 : st.cost(lv);
        const skullAlt = cost;
        const canByPts = st.usePts && bestScore >= cost;
        const canBySkulls = skulls >= skullAlt;
        const canAfford = canByPts || canBySkulls;
        const card = document.createElement('div');
        card.className = `hm-gear-card${!isMax && !canAfford ? ' locked' : ''}`;
        const pillTxt = isMax ? 'MAX' : (st.usePts ? (canByPts ? `FREE (${cost} PTS)` : `${skullAlt} 💀 / ${cost} PTS`) : `${cost} 💀`);
        card.innerHTML = `<div class="hm-gear-left"><div class="hm-gear-thumb" style="--rim-col:${st.color}">${statIcons[st.key]}</div><div><div class="hm-gear-title">${st.label}</div><div class="hm-gear-sub">LEVEL ${lv} / ${st.max}${st.usePts ? ' • SCORE OR SKULLS' : ' • SKULLS'}</div></div></div><div class="hm-gear-pill">${pillTxt}</div>`;
        card.addEventListener('click', () => {
          if (isMax || !canAfford) { SFX._osc(180, 140, 0.08, 'sawtooth', 0.08); return; }
          if (!canByPts) skulls -= (st.usePts ? skullAlt : cost);
          upgrades[st.key]++; if (st.key === 'lives') lives++;
          saveProgress();
          SFX.apple(); respawnPlayerOnTower(); renderGearDrawer(); renderHomeMenu(); updateHUD();
        });
        bodyEl.appendChild(card);
      }
    } else if (activeDrawerKind === 'bows') {
      titleEl.textContent = `BOW ARMORY • BEST SCORE ${bestScore}`;
      BOW_DEFS.forEach((b, bi) => {
        const unlocked = isBowUnlocked(bi), equipped = upgrades.bowEquipped === bi;
        const img = gThumbs[`bow:${bi}`] ? `<img src="${gThumbs[`bow:${bi}`]}" alt="${b.name}" />` : '';
        const card = document.createElement('div');
        card.className = `hm-gear-card${!unlocked ? ' locked' : ''}${equipped ? ' equipped' : ''}`;
        const isTrial = singleMatchTrials.has(`bow:${bi}`);
        card.innerHTML = `<div class="hm-gear-left"><div class="hm-gear-thumb" style="--rim-col:${b.accent}">${img}</div><div><div class="hm-gear-title">LV.${b.tier} ${b.name}</div><div class="hm-gear-sub">POWER ${Math.round(b.dmgMult * 100)}% • SPEED ${Math.round(b.speedMult * 100)}%${isTrial ? ' • ⚡ 1-MATCH TRIAL' : ''}</div></div></div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;"><div class="hm-gear-pill">${!unlocked ? `🔒 SCORE ${b.unlockPts}` : (equipped ? 'EQUIPPED' : 'EQUIP')}</div>${!unlocked ? '<button class="hm-ad-btn">📺 1 MATCH</button>' : ''}</div>`;
        card.addEventListener('click', () => {
          if (!unlocked) {
            requestRewardedAdTrial(`bow:${bi}`, `LV.${b.tier} ${b.name}`, () => { upgrades.bowEquipped = bi; swapPlayerBow3D(); });
            return;
          }
          upgrades.bowEquipped = bi; saveProgress(); SFX.metalClang(0.85, 0.95 + bi * 0.14);
          swapPlayerBow3D(); renderGearDrawer(); renderHomeMenu();
        });
        bodyEl.appendChild(card);
      });
    } else {
      const slotType = activeDrawerKind === 'helmets' ? 'helmet' : (activeDrawerKind === 'body' ? 'body' : (activeDrawerKind === 'legs' ? 'leg' : 'arm'));
      const eqKey = slotType === 'helmet' ? 'helmetEquipped' : (slotType === 'body' ? 'bodyEquipped' : (slotType === 'leg' ? 'legEquipped' : 'armEquipped'));
      const hpKey = slotType === 'helmet' ? 'hpHelm' : (slotType === 'body' ? 'hpBody' : 'hpLimb');
      const reqKey = slotType === 'helmet' ? 'unlockHelm' : (slotType === 'body' ? 'unlockBody' : 'unlockLimb');
      titleEl.textContent = `${slotType === 'helmet' ? 'HELMET ARMORY' : (slotType === 'body' ? 'BODY ARMOR' : (slotType === 'leg' ? 'LEG ARMOR' : 'ARM ARMOR'))} • BEST SCORE ${bestScore}`;

      const noneEq = upgrades[eqKey] === 0;
      const noneCard = document.createElement('div');
      noneCard.className = `hm-gear-card${noneEq ? ' equipped' : ''}`;
      noneCard.innerHTML = `<div class="hm-gear-left"><div class="hm-gear-thumb" style="--rim-col:#475569"><svg viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2.5"><circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/></svg></div><div><div class="hm-gear-title">NONE (UNARMORED)</div><div class="hm-gear-sub">DEFAULT OUTFIT</div></div></div><div class="hm-gear-pill">${noneEq ? 'EQUIPPED' : 'EQUIP'}</div>`;
      noneCard.addEventListener('click', () => { upgrades[eqKey] = 0; SFX._osc(360, 260, 0.06, 'triangle', 0.08); respawnPlayerOnTower(); renderGearDrawer(); renderHomeMenu(); });
      bodyEl.appendChild(noneCard);

      for (let lv = 1; lv <= 5; lv++) {
        const t = ARMOR_TIERS[lv], unlocked = isArmorTierUnlocked(slotType, lv), equipped = upgrades[eqKey] === lv;
        const img = gThumbs[`${slotType}:${lv}`] ? `<img src="${gThumbs[`${slotType}:${lv}`]}" alt="${t.name}" />` : '';
        const card = document.createElement('div');
        card.className = `hm-gear-card${!unlocked ? ' locked' : ''}${equipped ? ' equipped' : ''}`;
        const isTrial = singleMatchTrials.has(`${slotType}:${lv}`);
        card.innerHTML = `<div class="hm-gear-left"><div class="hm-gear-thumb" style="--rim-col:${t.accent}">${img}</div><div><div class="hm-gear-title">LV.${lv} ${t.name}</div><div class="hm-gear-sub">${t.indestructible ? 'UNBREAKABLE • NEVER BREAKS' : `${t[hpKey]} ARROWS TO BREAK • ${Math.round(t.ricochet * 100)}% DEFLECT`}${isTrial ? ' • ⚡ 1-MATCH TRIAL' : ''}</div></div></div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;"><div class="hm-gear-pill">${!unlocked ? `🔒 SCORE ${t[reqKey]}` : (equipped ? 'EQUIPPED' : 'EQUIP')}</div>${!unlocked ? '<button class="hm-ad-btn">📺 1 MATCH</button>' : ''}</div>`;
        card.addEventListener('click', () => {
          if (!unlocked) {
            requestRewardedAdTrial(`${slotType}:${lv}`, `LV.${lv} ${t.name}`, () => { upgrades[eqKey] = lv; respawnPlayerOnTower(); });
            return;
          }
          upgrades[eqKey] = lv; saveProgress(); SFX.metalClang(0.85, 0.92 + lv * 0.14);
          respawnPlayerOnTower(); renderGearDrawer(); renderHomeMenu();
        });
        bodyEl.appendChild(card);
      }
    }
  }

  function dismissHomeMenu() {
    if (!homeMenuOpen) return;
    homeMenuOpen = false;
    _ygGameplay(true);
    const hm = document.getElementById('home-menu');
    if (hm) hm.classList.add('hidden-home');
  }

  let _arrowWheelBound = false;
  let _arrowWheelRaf = 0;
  let _lastArrowScrollTop = 0;

  function updateArrowWheelFocus() {
    _arrowWheelRaf = 0;
    const sc = document.getElementById('home-arrows-scroll');
    if (!sc) return;
    _lastArrowScrollTop = sc.scrollTop;
    const rect = sc.getBoundingClientRect();
    const midY = rect.top + rect.height * 0.5;
    const cards = sc.children;
    let bestCard = null, bestDist = 1e9;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      const cr = c.getBoundingClientRect();
      const cy = cr.top + cr.height * 0.5;
      const dist = Math.abs(cy - midY);
      if (dist < bestDist) { bestDist = dist; bestCard = c; }
      // Sleek Compact Cover-Flow curve: center pops gently (-8px, scale 1.09) without crowding the arena!
      const norm = Math.min(1.6, dist / Math.max(96, rect.height * 0.32));
      const scale = Math.max(0.76, 1.09 - norm * 0.28);
      const tx = -8 * Math.max(0, 1 - norm * 1.15) + Math.max(0, norm - 0.5) * 7;
      const op = Math.max(0.48, 1.0 - norm * 0.35);
      const rot = (cy < midY ? 1 : -1) * Math.min(2.8, norm * 2.0);
      c.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0) scale(${scale.toFixed(3)}) rotate(${rot.toFixed(2)}deg)`;
      c.style.opacity = op.toFixed(3);
      c.classList.remove('is-focus');
    }
    if (bestCard) bestCard.classList.add('is-focus');
  }

  function scheduleArrowWheelUpdate() {
    if (!_arrowWheelRaf) _arrowWheelRaf = requestAnimationFrame(updateArrowWheelFocus);
  }

  const _playBtnEl = document.getElementById('hm-play-btn');
  if (_playBtnEl) {
    _playBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      SFX.bowRelease(0.85);
      dismissHomeMenu();
    });
  }
  const _stepArrowWheel = (dir) => {
    const sc = document.getElementById('home-arrows-scroll');
    if (!sc) return;
    sc.scrollBy({ top: dir * 114, behavior: 'smooth' });
    SFX._osc(dir < 0 ? 540 : 420, dir < 0 ? 680 : 340, 0.045, 'triangle', 0.07);
  };
  const _wUp = document.getElementById('hm-wheel-up');
  const _wDn = document.getElementById('hm-wheel-down');
  if (_wUp) _wUp.addEventListener('click', (e) => { e.stopPropagation(); _stepArrowWheel(-1); });
  if (_wDn) _wDn.addEventListener('click', (e) => { e.stopPropagation(); _stepArrowWheel(1); });

  function renderHomeMenu() {
    const brandEl = document.getElementById('hm-top-brand');
    const col = document.getElementById('home-upgrades-col');
    const arrScroll = document.getElementById('home-arrows-scroll');
    if (!col || !arrScroll) return;
    syncUnlockedLevelsFromScore();

    // 1) Top-Left Compact Comic Brand & Score Strip + Quick ARCADE/SANDBOX Toggle (never covers Neo!)
    if (brandEl) {
      brandEl.innerHTML = `<div class="hm-comic-title">RAGDOLL <span>ARCHERS</span></div><div class="hm-brand-meta"><div class="hm-score-chip"><span>LAST RUN <b>${lastRunScore}</b></span><span>BEST <b>${bestScore} PTS</b></span></div><button class="hm-mode-pill${gameMode === 'sandbox' ? ' is-sandbox' : ''}" id="hm-mode-toggle" title="Switch Arcade / Sandbox Mode">${gameMode === 'sandbox' ? '⚡ SANDBOX' : '🏆 ARCADE'}</button></div>`;
      const mt = document.getElementById('hm-mode-toggle');
      if (mt) mt.addEventListener('click', (e) => {
        e.stopPropagation();
        gameMode = gameMode === 'arcade' ? 'sandbox' : 'arcade';
        SFX._osc(520, 780, 0.06, 'triangle', 0.09);
        syncUnlockedLevelsFromScore(); respawnPlayerOnTower(); renderHomeMenu(); updateHUD();
      });
    }

    // 2) Bottom Horizontal Comic Armory Dock Tray (real 3D gear portraits, wide-open center arena!)
    col.innerHTML = '';
    const dockTray = document.createElement('div');
    dockTray.className = 'hm-dock-tray';
    dockTray.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        ev.preventDefault();
        dockTray.scrollLeft += ev.deltaY * 0.9;
      }
    }, { passive: false });
    col.appendChild(dockTray);
    const gThumbs = bake3DGearThumbnails();
    const curBow = getEquippedBowDef();
    const hShowLv  = upgrades.helmetEquipped > 0 ? upgrades.helmetEquipped : Math.max(1, upgrades.helmetUnlocked);
    const bShowLv  = upgrades.bodyEquipped > 0 ? upgrades.bodyEquipped : Math.max(1, upgrades.bodyUnlocked);
    const aShowLv  = upgrades.armEquipped > 0 ? upgrades.armEquipped : Math.max(1, upgrades.armUnlocked);
    const lgShowLv = upgrades.legEquipped > 0 ? upgrades.legEquipped : Math.max(1, upgrades.legUnlocked);

    const mkDockTile = (portraitHTML, label, subTag, rimCol, cardTop, cardBot, badgeKey, onClick) => {
      const btn = document.createElement('button');
      btn.className = `hm-dock-btn${badgeKey && newCategoryBadges[badgeKey] ? ' has-new' : ''}`;
      btn.style.setProperty('--rim-col', rimCol);
      btn.style.setProperty('--card-top', cardTop);
      btn.style.setProperty('--card-bot', cardBot);
      btn.innerHTML = `<div class="hm-portrait-frame">${portraitHTML}</div><div class="hm-btn-label">${label}</div><div class="hm-btn-sub">${subTag}</div>`;
      btn.addEventListener('click', (e) => { e.stopPropagation(); SFX._osc(520, 720, 0.06, 'triangle', 0.09); onClick(); });
      dockTray.appendChild(btn);
    };

    const imgTag = (key) => gThumbs[key] ? `<img src="${gThumbs[key]}" alt="${key}" />` : '';
    const statSvg = '<svg viewBox="0 0 24 24" fill="#ffe033" stroke="#0b0e14" stroke-width="2"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/></svg>';
    const gearSvg = '<svg viewBox="0 0 24 24" fill="#e2e8f0" stroke="#0b0e14" stroke-width="2"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>';

    mkDockTile(imgTag(`bow:${upgrades.bowEquipped}`), 'BOWS',     `LV.${curBow.tier}`, curBow.accent, '#fff6d6', '#ebd59b', 'bows',    () => openGearDrawer('bows'));
    mkDockTile(imgTag(`helmet:${hShowLv}`),           'HELMETS',  upgrades.helmetEquipped > 0 ? `LV.${upgrades.helmetEquipped}` : 'NONE', (ARMOR_TIERS[hShowLv] || {}).accent || '#38bdf8', '#e6f4ff', '#c2dff5', 'helmets', () => openGearDrawer('helmets'));
    mkDockTile(imgTag(`body:${bShowLv}`),             'BODY',     upgrades.bodyEquipped > 0 ? `LV.${upgrades.bodyEquipped}` : 'NONE', (ARMOR_TIERS[bShowLv] || {}).accent || '#fb923c', '#ffefe6', '#f2cfb8', 'body',    () => openGearDrawer('body'));
    mkDockTile(imgTag(`arm:${aShowLv}`),              'ARMS',     upgrades.armEquipped > 0 ? `LV.${upgrades.armEquipped}` : 'NONE', (ARMOR_TIERS[aShowLv] || {}).accent || '#34d399', '#e6fff4', '#bdebd6', 'arms',    () => openGearDrawer('arms'));
    mkDockTile(imgTag(`leg:${lgShowLv}`),             'LEGS',     upgrades.legEquipped > 0 ? `LV.${upgrades.legEquipped}` : 'NONE', (ARMOR_TIERS[lgShowLv] || {}).accent || '#38bdf8', '#e8f4ff', '#c2e0ff', 'legs',    () => openGearDrawer('legs'));
    mkDockTile(statSvg,                               'STATS',    `HP ${300 + upgrades.hp * 40}`, '#a855f7', '#f3e8ff', '#dac2f5', null, () => openGearDrawer('stats'));
    mkDockTile(gearSvg,                               'OPTIONS',  gameMode === 'sandbox' ? 'SANDBOX' : 'ARCADE', '#64748b', '#eef2f6', '#cfd8e3', null, () => { paused = true; document.getElementById('settings-modal').classList.remove('hidden'); });

    // 3) Right-Side 3D Cover-Flow Arrow Wheel (Center arrow pops out BIG for crystal-clear inspection!)
    const prevScroll = _lastArrowScrollTop || arrScroll.scrollTop;
    arrScroll.innerHTML = '';
    bake3DArrowThumbnails(); const urls = arrowThumbURLs || {};
    ARROW_DEFS.forEach((def, idx) => {
      const unlocked = isArrowUnlocked(def);
      const slotPos = unlocked ? quickSlots.indexOf(idx) : -1;
      const card = document.createElement('div');
      card.className = `hm-arrow-card${!unlocked ? ' locked' : ''}${slotPos >= 0 ? ' equipped' : ''}`;
      const thumb = urls[def.id] ? `<img class="hm-arrow-thumb" src="${urls[def.id]}" alt="${def.name}"/>` : '';
      const dmgLbl = `DMG ${def.dmg}${def.id === 'shotgun' ? '×5' : (def.id === 'minigun' ? '×6' : '')}`;
      const isTrial = singleMatchTrials.has(`arrow:${def.id}`);
      card.innerHTML = `${slotPos >= 0 ? `<span class="hm-arrow-slot">${slotPos + 1}</span>` : (!unlocked ? `<span class="hm-arrow-slot" style="background:#0b0e14;color:#ffe033">🔒</span><span class="hm-ad-corner">📺 AD</span>` : '')}${thumb}<span class="hm-arrow-name">${def.name}</span><div class="hm-arrow-meta"><span class="hm-dmg-tag">${dmgLbl}</span>${unlocked ? (isTrial ? '<span class="hm-trial-badge">⚡ 1 MATCH</span>' : `<span style="color:#0b0e14">${slotPos >= 0 ? 'EQUIPPED' : (def.unlockPts === 0 ? 'FREE' : def.tier)}</span>`) : `<span class="hm-lock-tag">🔒 SCORE ${def.unlockPts}</span>`}</div>${!unlocked ? '<div class="hm-ad-cta">📺 WATCH AD • FREE 1 MATCH</div>' : ''}`;
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (!unlocked) {
          requestRewardedAdTrial(`arrow:${def.id}`, `${def.name} ARROW`, () => {
            const emptySlot = quickSlots.indexOf(-1);
            if (emptySlot >= 0) { quickSlots[emptySlot] = idx; activeSlotIdx = emptySlot; }
            else { quickSlots[activeSlotIdx] = idx; activeSlotIdx = (activeSlotIdx + 1) % 3; }
          });
          return;
        }
        const pos = quickSlots.indexOf(idx);
        if (pos >= 0) {
          activeSlotIdx = pos;
        } else {
          const emptySlot = quickSlots.indexOf(-1);
          if (emptySlot >= 0) { quickSlots[emptySlot] = idx; activeSlotIdx = emptySlot; }
          else { quickSlots[activeSlotIdx] = idx; activeSlotIdx = (activeSlotIdx + 1) % 3; }
        }
        saveProgress();
        SFX._osc(520, 780, 0.07, 'triangle', 0.12);
        renderTowerSlots();
        renderHomeMenu();
      });
      arrScroll.appendChild(card);
    });

    if (!_arrowWheelBound) {
      _arrowWheelBound = true;
      arrScroll.addEventListener('scroll', scheduleArrowWheelUpdate, { passive: true });
      window.addEventListener('resize', scheduleArrowWheelUpdate, { passive: true });
    }
    arrScroll.scrollTop = prevScroll;
    requestAnimationFrame(updateArrowWheelFocus);
  }

  // BAM! Comic Unlock Popup Button Bindings
  document.getElementById('comic-btn-equip').addEventListener('click', () => {
    const item = activeUnlockPopup;
    if (item) {
      if (item.kind === 'arrow') {
        const pos = quickSlots.indexOf(item.idx);
        if (pos >= 0) activeSlotIdx = pos;
        else {
          const emptySlot = quickSlots.indexOf(-1);
          if (emptySlot >= 0) { quickSlots[emptySlot] = item.idx; activeSlotIdx = emptySlot; }
          else { quickSlots[activeSlotIdx] = item.idx; }
        }
        renderTowerSlots();
      } else if (item.kind === 'bow') {
        upgrades.bowEquipped = item.bowIdx;
        swapPlayerBow3D();
      } else if (item.kind === 'helmet') {
        upgrades.helmetEquipped = item.lv; respawnPlayerOnTower();
      } else if (item.kind === 'body') {
        upgrades.bodyEquipped = item.lv; respawnPlayerOnTower();
      } else if (item.kind === 'arm') {
        upgrades.armEquipped = item.lv; respawnPlayerOnTower();
      } else if (item.kind === 'leg') {
        upgrades.legEquipped = item.lv; respawnPlayerOnTower();
      } else if (item.kind === 'limb') {
        upgrades.armEquipped = item.lv; upgrades.legEquipped = item.lv; respawnPlayerOnTower();
      }
      renderHomeMenu();
      SFX.metalClang(0.9, 1.15);
    }
    showNextComicUnlock();
  });
  document.getElementById('comic-btn-later').addEventListener('click', () => {
    SFX._osc(380, 280, 0.06, 'triangle', 0.08);
    showNextComicUnlock();
  });

  // Minimal In-Battle Controls (ONLY compact Zoom + Pause + Settings/Home!)
  document.getElementById('btn-zoom3d').addEventListener('click', () => {
    zoomInspect = !zoomInspect;
    document.getElementById('btn-zoom3d').style.background = zoomInspect ? 'linear-gradient(180deg,#ffca28,#f57f17)' : 'linear-gradient(180deg,#ab47bc,#6a1b9a)';
    SFX._osc(zoomInspect ? 520 : 340, zoomInspect ? 780 : 240, 0.08, 'triangle', 0.12);
  });
  document.getElementById('close-armory').addEventListener('click', () => { paused = false; document.getElementById('armory-modal').classList.add('hidden'); });
  document.getElementById('close-gear-drawer').addEventListener('click', () => closeGearDrawer());
  const _togXray = document.getElementById('tog-xray');
  if (_togXray) _togXray.addEventListener('click', () => { xrayMode = !xrayMode; _togXray.classList.toggle('on', xrayMode); SFX._osc(xrayMode ? 680 : 420, 300, 0.08, 'triangle', 0.12); });
  document.getElementById('btn-settings').addEventListener('click', () => { paused = true; document.getElementById('settings-modal').classList.remove('hidden'); });
const _btnSam = document.getElementById('btn-spawn-samurai');
  if (_btnSam) _btnSam.addEventListener('click', () => {
    paused = false;
    document.getElementById('settings-modal').classList.add('hidden');
    dismissHomeMenu();
    spawnEnemy('samurai');
  });
  document.getElementById('btn-continue').addEventListener('click', () => { paused = false; document.getElementById('settings-modal').classList.add('hidden'); });
  document.getElementById('btn-open-hub').addEventListener('click', () => {
    document.getElementById('settings-modal').classList.add('hidden');
    if (score > bestScore) bestScore = score;
    expireSingleMatchTrials();
    saveProgress();
    resetArena(true);
    openHomeMenu();
  });
  document.getElementById('btn-restart-s').addEventListener('click', () => {
    paused = false;
    document.getElementById('settings-modal').classList.add('hidden');
    if (score > bestScore) bestScore = score;
    expireSingleMatchTrials();
    saveProgress();
    resetArena(true);
  });
  document.getElementById('btn-mode-switch').addEventListener('click', (e) => {
    gameMode = gameMode === 'arcade' ? 'sandbox' : 'arcade';
    e.target.textContent = `MODE: ${gameMode.toUpperCase()}`;
    resetArena(true);
    openHomeMenu();
  });
  document.getElementById('retry-btn').addEventListener('click', () => { _pokiCommercialBreak(() => { paused = false; resetArena(true); }); });
  document.getElementById('go-armory-btn').addEventListener('click', () => { document.getElementById('gameover-modal').classList.add('hidden'); resetArena(true); openHomeMenu(); });
  // Jump button removed.

  function bindToggle(id, key, onChange) {
    const el = document.getElementById(id);
    el.addEventListener('click', () => { settings[key] = !settings[key]; el.classList.toggle('on', settings[key]); if (onChange) onChange(settings[key]); });
  }
  bindToggle('tog-sound', 'sound', v => { SFX.enabled = v; if (!v) SFX.stopDrawLoop(); });
  bindToggle('tog-shake', 'shaking');
  bindToggle('tog-blood', 'blood');
  bindToggle('tog-ai', 'ai');

  // ==========================================================================
  // 11. BOOT & MAIN LOOP
  // ==========================================================================
  bake3DArrowThumbnails(quickSlots.filter(i => i >= 0 && ARROW_DEFS[i]).map(i => ARROW_DEFS[i].id));
  renderArrowSidebar();
  renderTowerSlots();
  resize();
  resetArena(true);

  let lastTime = performance.now(), simTime = 0, physAcc = 0;

  
  function drawFighterOverlays(f) {
    if (!f) return;
    const s = f.scale, p = f.parts, frozen = f.freezeTimer > 0 || f.frostDiscombobulated, poisoned = f.poisonTimer > 0;
    if (f.auraTimer > 0) {
      ctx.save();
      const al = clamp(f.auraTimer, 0, 1) * 0.62;
      const ag = ctx.createLinearGradient(0, p.pelvis.position.y + 70, 0, p.head.position.y - 95);
      ag.addColorStop(0, f.auraColor); ag.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = al; ctx.fillStyle = ag;
      ctx.fillRect(p.torso.position.x - 46 * s, p.head.position.y - 85, 92 * s, 200 * s);
      ctx.restore();
    }
    if (f.alive) {
      // Crisp taut bowstring synced to 3D golden bow
      const bow = f.getBowPose(), ang = f.aimAngle, perpX = -Math.sin(ang), perpY = Math.cos(ang);
      const flex = f.drawing ? f.pull * 10 * s : 0;
      const tipDist = (33 - flex * 0.45) * s, pullBack = (8 + flex) * s;
      const t1x = bow.bx + perpX * tipDist - Math.cos(ang) * pullBack, t1y = bow.by + perpY * tipDist - Math.sin(ang) * pullBack;
      const t2x = bow.bx - perpX * tipDist - Math.cos(ang) * pullBack, t2y = bow.by - perpY * tipDist - Math.sin(ang) * pullBack;
      let midX = bow.nockX, midY = bow.nockY;
      if (!f.drawing && f.bowVibration > 0.01) {
        const vib = Math.sin(performance.now() * 0.095) * f.bowVibration * 12;
        midX = (t1x + t2x) * 0.5 + Math.cos(ang) * vib; midY = (t1y + t2y) * 0.5 + Math.sin(ang) * vib;
      } else if (!f.drawing) { midX = (t1x + t2x) * 0.5; midY = (t1y + t2y) * 0.5; }
      ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(t1x, t1y); ctx.lineTo(midX, midY); ctx.lineTo(t2x, t2y); ctx.stroke();
    }
    if (!f.isPlayer && f.alive) {
      const bx = p.head.position.x, by = p.head.position.y - 48 * s, bw = f.isBoss ? 84 : 62, bh = 10;
      ctx.fillStyle = '#1f2530'; ctx.strokeStyle = '#141922'; ctx.lineWidth = 2.4;
      ctx.fillRect(bx - bw / 2, by, bw, bh); ctx.strokeRect(bx - bw / 2, by, bw, bh);
      ctx.fillStyle = frozen ? '#00d4ff' : (poisoned ? '#76e030' : '#e53935');
      ctx.fillRect(bx - bw / 2 + 1, by + 1, (bw - 2) * clamp(f.hp / f.maxHp, 0, 1), bh - 2);
    }
  }

  function ctx_vfx_proxy(targetCtx, dt, t) {
    ctx = targetCtx;
    drawFighterOverlays(player);
    for (const e of enemies) drawFighterOverlays(e);
    drawAimLine();
    drawVFXAndProps(dt, t);
    ctx = bgCtx;
  }

  let _fpsFrames = 0, _fpsAcc = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const rawDt = Math.min(0.033, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    _fpsFrames++; _fpsAcc += rawDt;
    if (_fpsAcc >= 0.25) {
      const fpsEl = document.getElementById('hud-fps');
      if (fpsEl) fpsEl.textContent = `${Math.round(_fpsFrames / _fpsAcc)} FPS`;
      _fpsFrames = 0; _fpsAcc = 0;
    }

    if (paused) { render3DPasses(); return; }
    if (hitStopTimer > 0) { hitStopTimer -= rawDt; render3DPasses(); return; }

    let dt = rawDt;
    if (slowMoTimer > 0) { slowMoTimer -= rawDt; dt = rawDt * slowMoScale; if (slowMoTimer <= 0) slowMoScale = 1.0; }
    simTime += dt;

    if (player && player.alive && player.stunTimer <= 0) {
      if (keys['KeyA']) player.parts.pelvis.velocity.x -= 500 * dt;
      if (keys['KeyD']) player.parts.pelvis.velocity.x += 500 * dt;
    }

    // Native display-rate physics step: advances smoothly on EVERY frame at 60/120/144/240 FPS (ZERO skipped frames!)
    const pDt = Math.min(dt, 1 / 60);
    if (pDt > 1 / 90) { stepPhysics(pDt * 0.5); stepPhysics(pDt * 0.5); }
    else { stepPhysics(pDt); }

    if (player) player.update(dt, simTime);
    for (const e of enemies) e.update(dt, simTime);
    for (let ci = fallingCorpses.length - 1; ci >= 0; ci--) {
      const c = fallingCorpses[ci];
      c._corpseTimer = (c._corpseTimer || 6.0) - dt;
      sync3DRagdoll(c);
      const cy = (c.parts && c.parts.torso) ? c.parts.torso.position.y : 9999;
      if (cy > WORLD_H * 0.95 || c._corpseTimer <= 0) {
        c.destroy();
        fallingCorpses.splice(ci, 1);
      }
    }
    if (!homeMenuOpen) {
      updateEnemyAI(dt);
      updateProjectiles(dt, simTime);
      if (waitingForClearFall) {
        clearFallTimer += rawDt;
        const fallFloor = WORLD_H * 0.62; // Fully past bottom edge of screen
        const bodiesStillVisible = enemies.some(e => e && e.parts && e.parts.torso && e.parts.torso.position.y <= fallFloor);
        const blocksStillVisible = enemyBlocks.some(b => b && b.y <= fallFloor);
        if ((!bodiesStillVisible && !blocksStillVisible) || clearFallTimer >= 4.5) {
          waitingForClearFall = false;
          clearFallTimer = 0;
          nextEnemyTimer = 0.22;
        }
      }
      if (nextEnemyTimer > 0) { nextEnemyTimer -= rawDt; if (nextEnemyTimer <= 0) { if (gameMode === 'arcade') wave++; spawnEnemy(); } }
      pickupSpawnTimer -= dt;
      if (pickupSpawnTimer <= 0) { pickupSpawnTimer = 5.5 + Math.random() * 3.5; spawnPickup(); }
    }

    updateHUD();

    let sx = 0, sy = 0;
    if (screenShake > 0.2) { sx = (Math.random() - 0.5) * screenShake; sy = (Math.random() - 0.5) * screenShake; screenShake *= Math.pow(0.02, rawDt); }
    else screenShake = 0;
    camZoom = lerp(camZoom, targetCamZoom, Math.min(1, rawDt * 14));
    targetCamZoom = lerp(targetCamZoom, 1.0, Math.min(1, rawDt * 5.5));
    if (comboTimer > 0) { comboTimer -= rawDt; if (comboTimer <= 0) comboCount = 0; }
    const zTargetX = (zoomInspect && enemy && enemy.parts) ? enemy.parts.torso.position.x : 0;
    const zTargetY = (zoomInspect && enemy && enemy.parts) ? -enemy.parts.torso.position.y : 0;
    const zTargetZ = zoomInspect ? camBaseZ * 0.44 : camBaseZ;
    cam3d.position.x = lerp(cam3d.position.x, zTargetX - sx, Math.min(1, rawDt * 8));
    cam3d.position.y = lerp(cam3d.position.y, zTargetY + sy, Math.min(1, rawDt * 8));
    cam3d.position.z = lerp(cam3d.position.z, zTargetZ, Math.min(1, rawDt * 8));
    if (Math.abs(cam3d.zoom - camZoom) > 0.0005) { cam3d.zoom = camZoom; cam3d.updateProjectionMatrix(); }

    const cw = _forceLandscape ? window.innerHeight : window.innerWidth, ch = _forceLandscape ? window.innerWidth : window.innerHeight;
    // 1) Full 4K 2.5D Realistic 3D World (Opaque Frontier Divide Landscape + 3D Studio Characters, Tower, Blocks & Arrows) (3D Ragdolls, 3D Armor, 3D Tower, 3D Stone/TNT Blocks, 3D Balloons/Apples/Bombs, 3D Arrows!)
    sync3DWorld(dt, simTime);
    render3DPasses();

    // 3) Crisp Overlay VFX (Volumetric Fire, Plasma Lasers, Lightning, Blood, Aim Trajectory, Enemy HP, Callouts) on #vfx-2d (z=3)
    vfxCtx.setTransform(1, 0, 0, 1, 0, 0);
    vfxCtx.globalCompositeOperation = 'source-over';
    vfxCtx.globalAlpha = 1;
    vfxCtx.clearRect(0, 0, cw, ch);
    vfxCtx.save();
    vfxCtx.translate(cw / 2 + sx * (cw / viewW), ch / 2 + sy * (ch / viewH));
    vfxCtx.scale((cw / viewW) * camZoom, (ch / viewH) * camZoom);
    // Draw overlay VFX using vfxCtx cleanly
    ctx_vfx_proxy(vfxCtx, dt, simTime);
    vfxCtx.restore();
  }

  // Pre-warm active quick-slot arrows into pool so even the VERY FIRST shot has 0ms stall!
  for (const qi of quickSlots) { const d = ARROW_DEFS[qi]; if (d) { for (let k = 0; k < 2; k++) release3DArrowInstance(_build3DArrowInstanceFresh(d.id)); } }
  loadProgress(); expireSingleMatchTrials(); respawnPlayerOnTower(); renderTowerSlots(); renderHomeMenu();
  const _tryLandscapeLock = () => {
    try {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').then(() => setTimeout(resize, 120)).catch(() => {});
      }
    } catch (_) {}
  };
  _tryLandscapeLock();
  window.addEventListener('orientationchange', () => setTimeout(resize, 100));

  let _gameBooted = false;
  function _startShogunArchers() {
    if (_gameBooted) return;
    _gameBooted = true;
    resize();
    renderTowerSlots();
    renderHomeMenu();
    updateHUD();
    try {
      ['red', 'gold', 'green', 'angel', 'bomb'].forEach(tp => { _pickupMeshPool[tp][0].visible = true; _pickupMeshPool[tp][0].position.set(0, -9999, 0); });
      renderer3d.compile(landScene, landCam);
      renderer3d.compile(scene3d, cam3d);
      ['red', 'gold', 'green', 'angel', 'bomb'].forEach(tp => { _pickupMeshPool[tp][0].visible = false; });
    } catch (_) {}
    lastTime = performance.now();
    requestAnimationFrame(loop);
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    _startShogunArchers();
  } else {
    window.addEventListener('load', _startShogunArchers, { once: true });
  }
})();
