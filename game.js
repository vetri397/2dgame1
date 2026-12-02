(() => {
  "use strict";

  // =========================================================================
  // 1. CONSTANTS & OXIDE CHEMISTRY
  // =========================================================================
  const GRID_COLS = 10;
  const GRID_ROWS = 7;

  // Directions: 0 = North, 1 = East, 2 = South, 3 = West
  const DIR = { N: 0, E: 1, S: 2, W: 3 };
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];
  const DIR_NAMES = ["North", "East", "South", "West"];
  const ROMAN_NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
  const COLLIMATOR_NODE_RADIUS = 18;
  const APERTURE_FIRING_DURATION = 0.8;

  const OXIDES = {
    1: { id: 1, name: "Ember", hex: "#ff7b24", glow: "rgba(255, 123, 36, 0.55)", bits: [1], temp: "1040°C" },
    2: { id: 2, name: "Cobalt", hex: "#22c8ff", glow: "rgba(34, 200, 255, 0.55)", bits: [2], temp: "1080°C" },
    4: { id: 4, name: "Copper", hex: "#f2388f", glow: "rgba(242, 56, 143, 0.55)", bits: [4], temp: "1060°C" },
    3: { id: 3, name: "Celadon", hex: "#34eb89", glow: "rgba(52, 235, 137, 0.58)", bits: [1, 2], temp: "1180°C" },
    5: { id: 5, name: "Gilt", hex: "#ffe84a", glow: "rgba(255, 232, 74, 0.58)", bits: [1, 4], temp: "1200°C" },
    6: { id: 6, name: "Amethyst", hex: "#a855ff", glow: "rgba(168, 85, 255, 0.58)", bits: [2, 4], temp: "1220°C" },
    7: { id: 7, name: "Porcelain", hex: "#f4f8ff", glow: "rgba(244, 248, 255, 0.65)", bits: [1, 2, 4], temp: "1320°C" }
  };

  const TOOL_TYPES = [
    {
      type: "mirror",
      name: "Mirror",
      key: "1",
      sub: "90° Reflector",
      maxOrient: 2,
      desc: "Polished refractory mirror. Toggles between / and \\ to reflect beams 90° from either face."
    },
    {
      type: "splitter",
      name: "Splitter",
      key: "2",
      sub: "50/50 Prism",
      maxOrient: 2,
      desc: "Semi-silvered quartz crystal. Transmits half the beam straight and reflects half 90°."
    },
    {
      type: "collimator",
      name: "Collimator",
      key: "3",
      sub: "High-Fire Lens",
      maxOrient: 2,
      desc: "Condenser lens (↔ or ↕). Focuses beams entering along its open axis into High-Fire Collimated beams."
    },
    {
      type: "mixer",
      name: "Mixer",
      key: "4",
      sub: "Oxide Crucible",
      maxOrient: 4,
      desc: "Combines all incoming beam colors and emits the blended glaze toward its arrow spout."
    }
  ];

  const TOOL_MAP = Object.fromEntries(TOOL_TYPES.map((t) => [t.type, t]));

  const VESSEL_NAMES = {
    moonjar: "Moon Jar",
    amphora: "Kiln Amphora",
    teabowl: "Chawan Teabowl",
    tallvase: "Imperial Vase"
  };

  /** Reflects a cardinal direction against a / (0) or \ (1) surface. */
  function reflectDir(dir, orient) {
    if (orient === 0) {
      // '/' mirror: N<->E, S<->W
      return [DIR.E, DIR.N, DIR.W, DIR.S][dir];
    }
    // '\' mirror: N<->W, S<->E
    return [DIR.W, DIR.S, DIR.E, DIR.N][dir];
  }

  function formatTime(seconds) {
    const whole = Math.max(0, Math.floor(seconds));
    const m = Math.floor(whole / 60);
    const s = whole % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  // =========================================================================
  // 2. ASSET LOADER
  // =========================================================================
  class AssetLoader {
    constructor() {
      this.images = {};
      this.patterns = {};
    }

    loadAll() {
      const manifest = {
        tile: "assets/kiln-tile.svg",
        crest: "assets/kiln-crest.svg",
        seal: "assets/glaze-seal.svg"
      };
      for (const [key, src] of Object.entries(manifest)) {
        const img = new Image();
        img.src = src;
        this.images[key] = img;
      }
    }

    getTilePattern(ctx) {
      const img = this.images.tile;
      if (!img || !img.complete || img.naturalWidth === 0) return null;
      if (!this.patterns.tile) {
        this.patterns.tile = ctx.createPattern(img, "repeat");
      }
      return this.patterns.tile;
    }
  }

  // =========================================================================
  // 3. PROCEDURAL WEB AUDIO ENGINE
  // =========================================================================
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem("kgc_muted") === "1";
      const savedVol = parseFloat(localStorage.getItem("kgc_volume"));
      this.volume = Number.isFinite(savedVol) ? Math.max(0, Math.min(1, savedVol)) : 0.8;
      this.hoverSfx = localStorage.getItem("kgc_hover_sfx") !== "0";
    }

    ensureContext() {
      if (this.muted || this.volume <= 0) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggleMute() {
      this.muted = !this.muted;
      localStorage.setItem("kgc_muted", this.muted ? "1" : "0");
      return this.muted;
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, val));
      localStorage.setItem("kgc_volume", String(this.volume));
    }

    toggleHoverSfx() {
      this.hoverSfx = !this.hoverSfx;
      localStorage.setItem("kgc_hover_sfx", this.hoverSfx ? "1" : "0");
      return this.hoverSfx;
    }

    playTone(freq, duration, type = "sine", gainVal = 0.08, delay = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const scaledGain = Math.max(0.0002, gainVal * this.volume);
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(scaledGain, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playHover() {
      if (!this.hoverSfx) return;
      this.playTone(620, 0.035, "sine", 0.028);
    }

    playMenuConfirm() {
      this.playTone(440, 0.1, "triangle", 0.07, 0);
      this.playTone(659.25, 0.16, "sine", 0.07, 0.05);
    }

    playPlace() {
      this.playTone(392, 0.09, "triangle", 0.09);
      this.playTone(587.33, 0.08, "sine", 0.05, 0.03);
    }

    playRotate() {
      this.playTone(523.25, 0.07, "sine", 0.07);
    }

    playRemove() {
      this.playTone(240, 0.09, "triangle", 0.07);
    }

    playVesselLocked() {
      this.playTone(523.25, 0.35, "sine", 0.08, 0);
      this.playTone(659.25, 0.4, "sine", 0.07, 0.06);
      this.playTone(783.99, 0.55, "triangle", 0.07, 0.12);
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this.playTone(n, 0.55, "triangle", 0.08, idx * 0.09);
      });
    }

    playBeamActivation() {
      this.playTone(110, 0.32, "sawtooth", 0.035);
      this.playTone(330, 0.24, "sine", 0.045, 0.08);
      this.playTone(494, 0.2, "triangle", 0.035, 0.18);
    }

    playCollimatorMove() {
      this.playTone(760, 0.045, "triangle", 0.025);
      this.playTone(520, 0.055, "sine", 0.022, 0.025);
    }

    playAlignmentSuccess() {
      this.playTone(880, 0.18, "sine", 0.065);
      this.playTone(1174.66, 0.24, "triangle", 0.055, 0.08);
    }

    playThermalWarning() {
      this.playTone(220, 0.16, "square", 0.04);
      this.playTone(196, 0.2, "square", 0.035, 0.2);
    }

    playFailure() {
      this.playTone(311, 0.3, "sawtooth", 0.055);
      this.playTone(233, 0.45, "triangle", 0.06, 0.15);
      this.playTone(155.56, 0.55, "sine", 0.05, 0.32);
    }
  }

  // =========================================================================
  // 4. PARTICLE SYSTEM
  // =========================================================================
  class ParticleSystem {
    constructor(maxParticles = 260) {
      this.particles = [];
      this.maxParticles = maxParticles;
    }

    clear() {
      this.particles.length = 0;
    }

    spawn(x, y, vx, vy, color, size, life) {
      if (this.particles.length >= this.maxParticles) {
        this.particles.shift();
      }
      this.particles.push({ x, y, vx, vy, color, size, life, maxLife: life });
    }

    burst(x, y, color, count = 16, speed = 80) {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const mag = speed * (0.4 + Math.random() * 0.8);
        this.spawn(
          x,
          y,
          Math.cos(angle) * mag,
          Math.sin(angle) * mag,
          color,
          1.8 + Math.random() * 2.4,
          0.45 + Math.random() * 0.45
        );
      }
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
        }
      }
    }

    draw(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const p of this.particles) {
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // 4B. PARTICLE BEAM SYSTEM (PARALLEL GOLDEN KILN RAYS + BEAM ENERGY)
  // =========================================================================
  class ParticleBeamSystem {
    constructor(rayCount = 5, particleCount = 140) {
      this.particleCount = particleCount;
      this.rayCount = 0;
      this.bounds = { leftX: 40, rightX: 760, topY: 40, bottomY: 520 };
      this.apertureScale = 1;
      this.rays = [];

      this.nodeFractions = [
        { x: 0.16, y: 0.3 },
        { x: 0.16, y: 0.7 }
      ];
      this.nodes = [];
      this.obstacles = [];
      this.thermalCracks = [];
      this.instability = 0;
      this.rayParticles = [];
      this.crackDamageDuration = 0.85;

      this.segmentMotes = [];
      this.maxSegmentMotes = 110;
      this.moteAccumulator = 0;
      this.setRayCount(rayCount);
    }

    setRayCount(rayCount) {
      this.rayCount = Math.max(1, Math.floor(rayCount));
      this.rays = Array.from({ length: this.rayCount }, (_, i) => ({
        index: i,
        frac: this.rayCount === 1 ? 0.5 : i / (this.rayCount - 1),
        speed: 0.22 + (i % 3) * 0.045,
        phase: i * 1.35,
        pulses: [i * 0.19, (i * 0.19 + 0.34) % 1, (i * 0.19 + 0.68) % 1]
      }));
      this.rayParticles = Array.from({ length: this.particleCount }, (_, i) =>
        this.createRayParticle(i % this.rayCount, Math.random())
      );
      this.updateRayGeometry();
    }

    createRayParticle(rayIndex, startFracX = 0) {
      return {
        rayIndex,
        fracX: startFracX,
        speed: 0.18 + Math.random() * 0.18,
        yOffset: (Math.random() - 0.5) * 4.5,
        amp: 0.8 + Math.random() * 1.8,
        freq: 3 + Math.random() * 4,
        phase: Math.random() * Math.PI * 2,
        size: 1.3 + Math.random() * 2.1,
        tail: 10 + Math.random() * 18,
        alpha: 0.45 + Math.random() * 0.5
      };
    }

    configureChamber(leftX, rightX, topY, bottomY) {
      this.bounds.leftX = leftX;
      this.bounds.rightX = rightX;
      this.bounds.topY = topY;
      this.bounds.bottomY = bottomY;
      const spanX = rightX - leftX;
      const spanY = bottomY - topY;
      this.aperture = {
        x: rightX,
        y: (topY + bottomY) * 0.5,
        height: (spanY / GRID_ROWS) * 0.56 * this.apertureScale
      };
      this.nodes = this.nodeFractions.map((node) => ({
        x: leftX + node.x * spanX,
        y: topY + node.y * spanY
      }));
      this.thermalCracks = [];
      this.updateRayGeometry();
    }

    setApertureScale(scale) {
      this.apertureScale = Math.max(0.25, Math.min(1, scale));
      const spanY = this.bounds.bottomY - this.bounds.topY;
      this.aperture.height = (spanY / GRID_ROWS) * 0.56 * this.apertureScale;
      this.updateRayGeometry();
    }

    hitTestNode(x, y) {
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        if (Math.hypot(x - this.nodes[i].x, y - this.nodes[i].y) <= COLLIMATOR_NODE_RADIUS + 6) return i;
      }
      return -1;
    }

    setObstacles(grid, originX, originY, cellSize) {
      this.obstacles = [];
      for (let y = 0; y < grid.length; y++) {
        for (let x = 0; x < grid[y].length; x++) {
          if (grid[y][x]?.kind !== "brick") continue;
          this.obstacles.push({
            x: originX + x * cellSize,
            y: originY + y * cellSize,
            width: cellSize,
            height: cellSize
          });
        }
      }
      this.updateRayGeometry();
    }

    segmentBoxEntry(startX, startY, dx, dy, box) {
      let entry = -Infinity;
      let exit = Infinity;
      for (const [position, direction, min, max] of [
        [startX, dx, box.x, box.x + box.width],
        [startY, dy, box.y, box.y + box.height]
      ]) {
        if (Math.abs(direction) < 1e-8) {
          if (position < min || position > max) return null;
          continue;
        }
        const first = (min - position) / direction;
        const second = (max - position) / direction;
        entry = Math.max(entry, Math.min(first, second));
        exit = Math.min(exit, Math.max(first, second));
        if (entry > exit) return null;
      }
      return exit < 0 ? null : Math.max(0, entry);
    }

    pointSegmentDistanceSquared(point, start, end) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
      const nearestX = start.x + t * dx;
      const nearestY = start.y + t * dy;
      return (point.x - nearestX) ** 2 + (point.y - nearestY) ** 2;
    }

    segmentIntersection(a, b, c, d) {
      const rx = b.x - a.x;
      const ry = b.y - a.y;
      const sx = d.x - c.x;
      const sy = d.y - c.y;
      const denominator = rx * sy - ry * sx;
      if (Math.abs(denominator) < 1e-8) return null;
      const cx = c.x - a.x;
      const cy = c.y - a.y;
      const t = (cx * sy - cy * sx) / denominator;
      const u = (cx * ry - cy * rx) / denominator;
      if (t < 0 || t > 1 || u < 0 || u > 1) return null;
      return { x: a.x + rx * t, y: a.y + ry * t };
    }

    rayIntersectsCrack(ray, points) {
      if (!ray.length || points.length < 2) return null;
      const radiusSquared = 25;
      for (let i = 1; i < points.length; i++) {
        const start = points[i - 1];
        const end = points[i];
        const intersection = this.segmentIntersection(ray.start, ray.end, start, end);
        if (intersection) return { ...intersection, distance: 0 };
        if (
          this.pointSegmentDistanceSquared(ray.start, start, end) <= radiusSquared ||
          this.pointSegmentDistanceSquared(ray.end, start, end) <= radiusSquared ||
          this.pointSegmentDistanceSquared(start, ray.start, ray.end) <= radiusSquared ||
          this.pointSegmentDistanceSquared(end, ray.start, ray.end) <= radiusSquared
        ) {
          return {
            x: (start.x + end.x) * 0.5,
            y: (start.y + end.y) * 0.5,
            distance: 0
          };
        }
      }
      return null;
    }

    createThermalCrackPoints(baseX, definition) {
      const { topY, bottomY } = this.bounds;
      const height = bottomY - topY;
      const startY = topY + height * definition.start;
      const length = height * definition.length;
      return Array.from({ length: 9 }, (_, index) => {
        const fraction = index / 8;
        const y = startY + length * fraction;
        const kink = index === 0 || index === 8 ? 0 : (index % 2 ? -1 : 1) * definition.kink;
        return {
          x: baseX + fraction * definition.tilt + kink,
          y
        };
      });
    }

    updateThermalCracks(dt, elapsed, enabled) {
      if (!enabled) {
        this.thermalCracks = [];
        this.thermalCrackWarning = false;
        this.instability = 0;
        for (const ray of this.rays) {
          ray.crackDamageRemaining = 0;
          ray.crackDamaged = false;
          ray.crackImpact = null;
        }
        this.updateRayGeometry();
        return;
      }

      const { leftX, rightX } = this.bounds;
      const span = rightX - leftX;
      const warningLead = 0.9;
      const definitions = [
        { phase: 0.4, period: 9.2, start: 0.08, length: 0.68, tilt: 48, kink: 15 },
        { phase: 3.5, period: 10.1, start: 0.36, length: 0.57, tilt: -55, kink: 18 },
        { phase: 6.3, period: 11.4, start: 0.16, length: 0.54, tilt: 62, kink: 13 }
      ];
      let warning = false;
      this.thermalCracks = definitions.map((definition) => {
        const travel = span + 180;
        const progress = ((elapsed + definition.phase) % definition.period) / definition.period;
        const baseX = leftX - 90 + progress * travel;
        const points = this.createThermalCrackPoints(baseX, definition);
        const warningPoints = this.createThermalCrackPoints(
          baseX + travel * warningLead / definition.period,
          definition
        );
        const active = points.some((point) => point.x >= leftX && point.x <= rightX);
        const warns = warningPoints.some((point) => point.x >= leftX && point.x <= rightX) &&
          this.rays.some((ray) => this.rayIntersectsCrack(ray, warningPoints));
        warning = warning || warns;
        return { points, warningPoints, active, warns };
      });

      for (const ray of this.rays) {
        ray.crackDamageRemaining = Math.max(0, (ray.crackDamageRemaining || 0) - dt);
        let impact = null;
        for (const crack of this.thermalCracks) {
          if (!crack.active) continue;
          impact = this.rayIntersectsCrack(ray, crack.points);
          if (impact) break;
        }
        if (impact) {
          ray.crackDamageRemaining = this.crackDamageDuration;
          ray.crackImpact = impact;
        } else if (ray.crackDamageRemaining === 0) {
          ray.crackImpact = null;
        }
        ray.crackDamaged = ray.crackDamageRemaining > 0;
      }
      const damagedRays = this.rays.filter((ray) => ray.crackDamaged).length;
      this.instability = Math.max(
        0,
        Math.min(100, this.instability + dt * (damagedRays ? damagedRays * 8 : -12))
      );
      this.thermalCrackWarning = warning;
      this.updateRayGeometry();
    }

    moveNodeTo(index, x, y) {
      const { leftX, rightX, topY, bottomY } = this.bounds;
      if (!this.nodeFractions[index]) return;
      const spanX = rightX - leftX;
      const spanY = bottomY - topY;
      const clampedX = Math.max(
        leftX + COLLIMATOR_NODE_RADIUS,
        Math.min(rightX - COLLIMATOR_NODE_RADIUS, x)
      );
      const clampedY = Math.max(
        topY + COLLIMATOR_NODE_RADIUS,
        Math.min(bottomY - COLLIMATOR_NODE_RADIUS, y)
      );
      const current = this.nodes[index];
      let nextX = clampedX;
      let nextY = clampedY;
      if (current) {
        const moveX = clampedX - current.x;
        const moveY = clampedY - current.y;
        let earliestHit = 1;
        for (const obstacle of this.obstacles) {
          const hit = this.segmentBoxEntry(current.x, current.y, moveX, moveY, {
            x: obstacle.x - COLLIMATOR_NODE_RADIUS,
            y: obstacle.y - COLLIMATOR_NODE_RADIUS,
            width: obstacle.width + COLLIMATOR_NODE_RADIUS * 2,
            height: obstacle.height + COLLIMATOR_NODE_RADIUS * 2
          });
          if (hit !== null && hit < earliestHit) earliestHit = hit;
        }
        if (earliestHit < 1) {
          const safeT = Math.max(0, earliestHit - 0.002);
          nextX = current.x + moveX * safeT;
          nextY = current.y + moveY * safeT;
        }
      }
      this.nodeFractions[index] = {
        x: (nextX - leftX) / spanX,
        y: (nextY - topY) / spanY
      };
      this.nodes[index] = {
        x: nextX,
        y: nextY
      };
      this.updateRayGeometry();
    }

    moveNodeBy(index, dx, dy) {
      const node = this.nodes[index];
      if (!node) return;
      this.moveNodeTo(index, node.x + dx, node.y + dy);
    }

    resetNodes() {
      this.nodeFractions = [
        { x: 0.16, y: 0.3 },
        { x: 0.16, y: 0.7 }
      ];
      const { leftX, rightX, topY, bottomY } = this.bounds;
      this.nodes = this.nodeFractions.map((node) => ({
        x: leftX + node.x * (rightX - leftX),
        y: topY + node.y * (bottomY - topY)
      }));
      this.updateRayGeometry();
    }

    updateRayGeometry() {
      if (this.nodes.length < 2) return;
      const { leftX, rightX, topY, bottomY } = this.bounds;
      const anchorY = (topY + bottomY) * 0.5;
      const center = {
        x: (this.nodes[0].x + this.nodes[1].x) * 0.5,
        y: (this.nodes[0].y + this.nodes[1].y) * 0.5
      };
      const directionLength = Math.hypot(center.x - leftX, center.y - anchorY) || 1;
      const dx = (center.x - leftX) / directionLength;
      const dy = (center.y - anchorY) / directionLength;
      const normalX = -dy;
      const normalY = dx;
      const nodeDeltaX = this.nodes[1].x - this.nodes[0].x;
      const nodeDeltaY = this.nodes[1].y - this.nodes[0].y;
      const halfWidth = Math.max(7, Math.abs(nodeDeltaX * normalX + nodeDeltaY * normalY) * 0.5);
      const directionAngle = Math.atan2(dy, dx);
      const apertureRayYs = [];
      const rayRadius = 2.1;
      let obstacleCollisions = 0;
      let crackHits = 0;
      this.nodeCollisions = [0, 0];

      for (const ray of this.rays) {
        ray.dx = dx;
        ray.dy = dy;
        ray.crackDamaged = (ray.crackDamageRemaining || 0) > 0;
        if (ray.crackDamaged) crackHits++;
        const offset = (ray.frac - 0.5) * 2 * halfWidth;
        const px = center.x + normalX * offset;
        const py = center.y + normalY * offset;
        let minT = -Infinity;
        let maxT = Infinity;
        const clipAxis = (position, direction, min, max) => {
          if (Math.abs(direction) < 1e-6) return position >= min && position <= max;
          const a = (min - position) / direction;
          const b = (max - position) / direction;
          minT = Math.max(minT, Math.min(a, b));
          maxT = Math.min(maxT, Math.max(a, b));
          return minT <= maxT;
        };
        const apertureT = Math.abs(dx) < 1e-6
          ? Infinity
          : (this.aperture.x - px) / dx;
        ray.apertureHit = dx > 0 && apertureT >= 0;
        if (
          !clipAxis(px, dx, leftX, rightX) ||
          !clipAxis(py, dy, topY, bottomY) ||
          !Number.isFinite(minT) ||
          !Number.isFinite(maxT)
        ) {
          ray.apertureHit = false;
          ray.obstacleHit = false;
          ray.nodeHits = [false, false];
          ray.start = ray.end = { x: px, y: py };
          ray.length = 0;
          continue;
        }
        let stopT = maxT;
        ray.obstacleHit = false;
        for (const obstacle of this.obstacles) {
          const hit = this.segmentBoxEntry(px, py, dx, dy, {
            x: obstacle.x - rayRadius,
            y: obstacle.y - rayRadius,
            width: obstacle.width + rayRadius * 2,
            height: obstacle.height + rayRadius * 2
          });
          if (hit !== null && hit >= minT && hit <= stopT) {
            stopT = hit;
            ray.obstacleHit = true;
          }
        }
        if (ray.obstacleHit) obstacleCollisions++;
        ray.apertureHit =
          ray.apertureHit &&
          apertureT >= minT &&
          apertureT <= stopT &&
          !ray.obstacleHit;
        if (ray.apertureHit) {
          apertureRayYs.push(py + dy * apertureT);
        }
        ray.start = { x: px + dx * minT, y: py + dy * minT };
        ray.end = { x: px + dx * stopT, y: py + dy * stopT };
        ray.dx = dx;
        ray.dy = dy;
        ray.length = Math.hypot(ray.end.x - ray.start.x, ray.end.y - ray.start.y);
        ray.nodeHits = this.nodes.map((node) => {
          const nodeX = node.x - px;
          const nodeY = node.y - py;
          const along = nodeX * dx + nodeY * dy;
          const distance = Math.abs(nodeX * dy - nodeY * dx);
          return along >= minT && along <= stopT && distance <= rayRadius + 1;
        });
        for (let i = 0; i < ray.nodeHits.length; i++) {
          if (ray.nodeHits[i]) this.nodeCollisions[i]++;
        }
      }

      const rayAngles = this.rays.map((ray) => Math.atan2(ray.dy, ray.dx));
      const meanAngle = Math.atan2(
        rayAngles.reduce((sum, angle) => sum + Math.sin(angle), 0),
        rayAngles.reduce((sum, angle) => sum + Math.cos(angle), 0)
      );
      const parallelismError = Math.max(
        0,
        ...rayAngles.map((angle) => Math.abs(Math.atan2(
          Math.sin(angle - meanAngle),
          Math.cos(angle - meanAngle)
        )))
      ) * (180 / Math.PI);
      const targetY = Math.abs(dx) < 1e-4
        ? Infinity
        : center.y + ((rightX - center.x) * dy) / dx;
      const targetOffset = Math.abs(targetY - this.aperture.y);
      const beamWidth = (2 * halfWidth) / Math.max(Math.abs(dx), 1e-4) + rayRadius * 2;
      const apertureHeight = this.aperture.height;
      const apertureTop = this.aperture.y - apertureHeight * 0.5;
      const apertureBottom = this.aperture.y + apertureHeight * 0.5;
      const beamTop = targetY - beamWidth * 0.5;
      const beamBottom = targetY + beamWidth * 0.5;
      const parallelScore = Math.max(0, 1 - parallelismError / 5);
      const angleScore = Math.max(0, 1 - (Math.abs(directionAngle) * 180 / Math.PI) / 10);
      const centerScore = Math.max(0, 1 - targetOffset / (apertureHeight * 1.5));
      const widthScore = Math.min(1, apertureHeight / beamWidth);
      const pathScore = obstacleCollisions === 0 && apertureRayYs.length === this.rays.length ? 1 : 0;
      const stability = Math.max(0, 100 - this.instability);
      const accuracy = Math.round(
        parallelScore * angleScore * centerScore * widthScore * pathScore * stability
      );
      const passesAperture =
        apertureRayYs.length === this.rays.length &&
        beamTop >= apertureTop &&
        beamBottom <= apertureBottom &&
        crackHits === 0;

      this.alignment = {
        accuracy,
        angle: Math.abs(directionAngle * 180 / Math.PI),
        parallelismError,
        targetOffset,
        beamWidth,
        apertureHeight,
        raysThrough: apertureRayYs.length,
        rayCount: this.rays.length,
        beamRadius: rayRadius,
        obstacleCollisions,
        crackHits,
        stability,
        crackWarning: Boolean(this.thermalCrackWarning),
        nodeCollisions: [...this.nodeCollisions],
        passesAperture,
        label: passesAperture && accuracy >= 90
          ? "Perfect Alignment"
          : passesAperture && accuracy >= 55
            ? "Good Alignment"
            : "Poor Alignment"
      };
    }

    clearSegmentMotes() {
      this.segmentMotes.length = 0;
    }

    update(dt, segments = [], originX = 0, originY = 0, cellSize = 70) {
      // Advance smooth traveling energy wave pulses along parallel golden rays
      for (const ray of this.rays) {
        for (let i = 0; i < ray.pulses.length; i++) {
          ray.pulses[i] = (ray.pulses[i] + ray.speed * dt) % 1;
        }
      }

      // Advance continuous horizontal golden beam particles
      for (const p of this.rayParticles) {
        p.fracX += p.speed * dt;
        if (p.fracX >= 1) {
          p.fracX -= 1;
          p.yOffset = (Math.random() - 0.5) * 4.5;
          p.alpha = 0.45 + Math.random() * 0.5;
        }
      }

      // Spawn & advance kinetic motes along active puzzle beam segments
      if (segments && segments.length > 0) {
        this.moteAccumulator += dt * Math.min(48, segments.length * 4.5);
        while (this.moteAccumulator >= 1) {
          this.moteAccumulator -= 1;
          const seg = segments[Math.floor(Math.random() * segments.length)];
          const oxide = OXIDES[seg.color] || OXIDES[1];
          const x1 = originX + seg.x1 * cellSize;
          const y1 = originY + seg.y1 * cellSize;
          const x2 = originX + seg.x2 * cellSize;
          const y2 = originY + seg.y2 * cellSize;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy);
          if (len > 4) {
            const speed = seg.collimated ? 230 : 145;
            if (this.segmentMotes.length >= this.maxSegmentMotes) {
              this.segmentMotes.shift();
            }
            this.segmentMotes.push({
              x: x1,
              y: y1,
              vx: (dx / len) * speed,
              vy: (dy / len) * speed,
              life: len / speed,
              maxLife: len / speed,
              color: oxide.hex,
              size: seg.collimated ? 2.4 : 1.8
            });
          }
        }
      }

      for (let i = this.segmentMotes.length - 1; i >= 0; i--) {
        const m = this.segmentMotes[i];
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.life -= dt;
        if (m.life <= 0) {
          this.segmentMotes.splice(i, 1);
        }
      }
    }

    drawGoldenRays(ctx, time) {
      ctx.save();
      const { x: targetX, y: targetY, height: apertureHeight } = this.aperture;

      if (this.rayCount === 1 && this.rays[0]?.length) {
        const [ray] = this.rays;
        const width = Math.max(4, this.alignment.beamWidth);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(255, 190, 64, 0.12)";
        ctx.lineWidth = width + 12;
        ctx.beginPath();
        ctx.moveTo(ray.start.x, ray.start.y);
        ctx.lineTo(ray.end.x, ray.end.y);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255, 220, 120, 0.22)";
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(ray.start.x, ray.start.y);
        ctx.lineTo(ray.end.x, ray.end.y);
        ctx.stroke();
        ctx.restore();
      }

      for (const ray of this.rays) {
        if (!ray.length) continue;
        const { start, end } = ray;
        const pulse = 0.78 + 0.22 * Math.sin(time * 3.4 + ray.phase);
        ctx.fillStyle = "#2b1910";
        ctx.strokeStyle = "#d9a448";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(start.x, start.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const portGlow = ctx.createRadialGradient(start.x, start.y, 1, start.x, start.y, 16);
        portGlow.addColorStop(0, `rgba(255, 244, 194, ${0.85 * pulse})`);
        portGlow.addColorStop(0.45, `rgba(255, 190, 64, ${0.45 * pulse})`);
        portGlow.addColorStop(1, "rgba(255, 145, 24, 0)");
        ctx.fillStyle = portGlow;
        ctx.beginPath();
        ctx.arc(start.x, start.y, 16, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        const shimmer = 0.84 + 0.16 * Math.sin(time * 2.6 + ray.phase);
        const beamGrad = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
        beamGrad.addColorStop(0, `rgba(255, 200, 74, ${0.2 * shimmer})`);
        beamGrad.addColorStop(0.5, `rgba(255, 184, 58, ${0.12 * shimmer})`);
        beamGrad.addColorStop(1, `rgba(255, 150, 38, ${0.05 * shimmer})`);
        ctx.strokeStyle = beamGrad;
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        const coreGrad = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
        coreGrad.addColorStop(0, `rgba(255, 226, 118, ${0.38 * shimmer})`);
        coreGrad.addColorStop(0.6, `rgba(255, 202, 84, ${0.26 * shimmer})`);
        coreGrad.addColorStop(1, `rgba(255, 178, 56, ${0.1 * shimmer})`);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 250, 220, ${0.42 * shimmer})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        for (const u of ray.pulses) {
          const px = start.x + (end.x - start.x) * u;
          const py = start.y + (end.y - start.y) * u;
          const pulseStart = Math.max(0, u - 58 / ray.length);
          const pulseEnd = Math.min(1, u + 14 / ray.length);
          if (pulseEnd <= pulseStart) continue;
          const edgeFade = Math.sin(u * Math.PI);
          const xStart = start.x + (end.x - start.x) * pulseStart;
          const yStart = start.y + (end.y - start.y) * pulseStart;
          const xEnd = start.x + (end.x - start.x) * pulseEnd;
          const yEnd = start.y + (end.y - start.y) * pulseEnd;
          const wGrad = ctx.createLinearGradient(xStart, yStart, xEnd, yEnd);
          wGrad.addColorStop(0, "rgba(255, 210, 90, 0)");
          wGrad.addColorStop(0.7, `rgba(255, 236, 158, ${0.52 * edgeFade})`);
          wGrad.addColorStop(1, "rgba(255, 255, 240, 0)");

          ctx.strokeStyle = wGrad;
          ctx.lineWidth = 6.5;
          ctx.beginPath();
          ctx.moveTo(xStart, yStart);
          ctx.lineTo(xEnd, yEnd);
          ctx.stroke();
        }

        if (ray.crackDamaged && ray.crackImpact) {
          const impact = ray.crackImpact;
          ctx.globalCompositeOperation = "lighter";
          ctx.shadowColor = "#ff492f";
          ctx.shadowBlur = 16;
          ctx.fillStyle = `rgba(255, 74, 42, ${0.62 + 0.25 * Math.sin(time * 16)})`;
          ctx.beginPath();
          ctx.arc(impact.x, impact.y, 5 + 2 * Math.sin(time * 12), 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }

        for (const p of this.rayParticles) {
          if (p.rayIndex !== ray.index) continue;
          const along = p.fracX;
          const px = start.x + (end.x - start.x) * along - ray.dy * p.yOffset;
          const py = start.y + (end.y - start.y) * along + ray.dx * p.yOffset +
            Math.sin(time * p.freq + p.phase) * p.amp;
          const edgeFade = Math.min(1, p.fracX * 8) * Math.min(1, (1 - p.fracX) * 5);
          const a = p.alpha * edgeFade;
          if (a <= 0.01) continue;

          const tailX = px - ray.dx * p.tail;
          const tailY = py - ray.dy * p.tail;
          const tailGrad = ctx.createLinearGradient(tailX, tailY, px, py);
          tailGrad.addColorStop(0, "rgba(255, 195, 65, 0)");
          tailGrad.addColorStop(1, `rgba(255, 235, 150, ${a * 0.72})`);
          ctx.strokeStyle = tailGrad;
          ctx.lineWidth = p.size * 0.9;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(px, py);
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 248, 206, ${a})`;
          ctx.beginPath();
          ctx.arc(px, py, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const apertureColor = this.alignment.label !== "Poor Alignment" ? "#67e6a3" : "#ff554f";
      const aperturePulse = 0.82 + 0.18 * Math.sin(time * 5);
      const apertureTop = targetY - apertureHeight * 0.5;
      const apertureBottom = targetY + apertureHeight * 0.5;
      ctx.save();
      ctx.shadowColor = apertureColor;
      ctx.shadowBlur = this.alignment.label !== "Poor Alignment" ? 22 : 14;
      ctx.fillStyle = "#26160f";
      ctx.strokeStyle = apertureColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(targetX - 7, apertureTop - 8, 14, apertureHeight + 16);
      ctx.rect(targetX - 3, apertureTop, 6, apertureHeight);
      ctx.fill("evenodd");
      ctx.strokeRect(targetX - 7, apertureTop - 8, 14, apertureHeight + 16);
      ctx.fillStyle = this.alignment.label !== "Poor Alignment"
        ? `rgba(103, 230, 163, ${0.22 * aperturePulse})`
        : `rgba(255, 85, 79, ${0.2 * aperturePulse})`;
      ctx.fillRect(targetX - 2, apertureTop, 4, apertureHeight);
      ctx.beginPath();
      ctx.moveTo(targetX - 8, apertureTop);
      ctx.lineTo(targetX + 8, apertureTop);
      ctx.moveTo(targetX - 8, apertureBottom);
      ctx.lineTo(targetX + 8, apertureBottom);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    drawCollimatorNodes(ctx, selectedNode, time) {
      if (this.nodes.length < 2) return;
      ctx.save();
      for (let i = 0; i < this.nodes.length; i++) {
        const node = this.nodes[i];
        const selected = i === selectedNode;
        const rayContact = (this.nodeCollisions?.[i] || 0) > 0;
        const pulse = 0.72 + 0.28 * Math.sin(time * 5);
        ctx.save();
        ctx.shadowColor = selected ? "#fff0a8" : rayContact ? "#67e6a3" : "#e2ad55";
        ctx.shadowBlur = selected ? 15 * pulse : rayContact ? 12 : 5;
        ctx.fillStyle = selected ? "rgba(255, 230, 160, 0.36)" : "rgba(31, 18, 12, 0.94)";
        ctx.strokeStyle = selected ? "#fff0b0" : "#e2ad55";
        ctx.lineWidth = selected ? 3 : 2;
        ctx.beginPath();
        ctx.arc(node.x, node.y, selected ? COLLIMATOR_NODE_RADIUS : COLLIMATOR_NODE_RADIUS - 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (selected) {
          ctx.strokeStyle = `rgba(255, 240, 176, ${0.45 * pulse})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(node.x, node.y, COLLIMATOR_NODE_RADIUS + 5, 0, Math.PI * 2);
          ctx.stroke();
        } else if (rayContact) {
          ctx.strokeStyle = "rgba(103, 230, 163, 0.8)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(node.x, node.y, COLLIMATOR_NODE_RADIUS + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
        ctx.fillStyle = "#fff4d2";
        ctx.font = `700 ${selected ? 13 : 11}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String.fromCharCode(65 + i), node.x, node.y);
      }
      ctx.restore();
    }

    drawTutorialGuidance(ctx, step, selectedNode, time) {
      if (step < 0 || step > 2 || this.nodes.length < 2) return;
      const pulse = 0.72 + 0.28 * Math.sin(time * 4.5);
      ctx.save();
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = `rgba(255, 225, 151, ${0.72 * pulse})`;
      ctx.fillStyle = `rgba(255, 225, 151, ${0.85 * pulse})`;
      ctx.shadowColor = "#ffc45e";
      ctx.shadowBlur = 12;

      const arrow = (fromX, fromY, toX, toY) => {
        const angle = Math.atan2(toY - fromY, toX - fromX);
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(toX, toY);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(toX, toY);
        ctx.lineTo(toX - 9 * Math.cos(angle - 0.48), toY - 9 * Math.sin(angle - 0.48));
        ctx.lineTo(toX - 9 * Math.cos(angle + 0.48), toY - 9 * Math.sin(angle + 0.48));
        ctx.closePath();
        ctx.fill();
      };

      if (step === 0) {
        for (const node of this.nodes) {
          ctx.setLineDash([4, 5]);
          arrow(node.x, node.y - 42, node.x, node.y - 15);
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(node.x, node.y, COLLIMATOR_NODE_RADIUS + 8 + pulse * 3, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (step === 1) {
        const node = this.nodes[selectedNode] || this.nodes[0];
        arrow(node.x, node.y - 48, node.x, node.y - 17);
      } else {
        const { x: targetX, y: targetY, height } = this.aperture;
        const beamCenterY = (this.nodes[0].y + this.nodes[1].y) * 0.5;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.moveTo(Math.max(this.bounds.leftX + 30, targetX - 92), beamCenterY);
        ctx.lineTo(targetX - 18, targetY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(targetX, targetY, height * 0.5 + 9 + pulse * 3, 0, Math.PI * 2);
        ctx.stroke();
        arrow(targetX - 24, targetY - height * 0.5 - 22, targetX - 5, targetY - height * 0.5 - 4);
      }
      ctx.restore();
    }

    drawSegmentParticles(ctx) {
      if (this.segmentMotes.length === 0) return;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const m of this.segmentMotes) {
        const lifeFrac = Math.max(0, Math.min(1, m.life / m.maxLife));
        const alpha = Math.sin(lifeFrac * Math.PI);
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // =========================================================================
  // 5. OPTICAL BEAM SOLVER
  // =========================================================================
  class BeamEngine {
    /**
     * Propagates all beams across the grid deterministically.
     * Returns { segments, vesselHits, activeNodes }.
     */
    solve(grid, cols, rows) {
      const segments = [];
      const vesselHits = new Map(); // "x,y" -> Array<{ color, collimated, dir }>
      const activeNodes = new Set(); // "x,y" of optics that interacted with a beam

      // Track mixer inputs across fixed-point passes
      const mixerInputs = new Map(); // "x,y" -> Map<inDir, { color, collimated }>
      const mixerEmitted = new Map(); // "x,y" -> { color, collimated }

      const traceFromQueue = (queue) => {
        const visited = new Set();

        while (queue.length > 0) {
          const ray = queue.shift();
          let cx = ray.x;
          let cy = ray.y;
          let dir = ray.dir;
          let color = ray.color;
          let collimated = ray.collimated;

          const stateKey = `${cx},${cy},${dir},${color},${collimated ? 1 : 0}`;
          if (visited.has(stateKey)) continue;
          visited.add(stateKey);

          const nx = cx + DX[dir];
          const ny = cy + DY[dir];

          // Segment reaches border and stops if out of bounds
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) {
            segments.push({
              x1: cx + 0.5,
              y1: cy + 0.5,
              x2: cx + 0.5 + DX[dir] * 0.5,
              y2: cy + 0.5 + DY[dir] * 0.5,
              dir,
              color,
              collimated
            });
            continue;
          }

          // Segment travels from center of (cx, cy) to center of (nx, ny)
          segments.push({
            x1: cx + 0.5,
            y1: cy + 0.5,
            x2: nx + 0.5,
            y2: ny + 0.5,
            dir,
            color,
            collimated
          });

          const cell = grid[ny][nx];
          if (!cell) {
            queue.push({ x: nx, y: ny, dir, color, collimated });
            continue;
          }

          const nodeKey = `${nx},${ny}`;

          if (cell.kind === "brick" || cell.kind === "emitter") {
            // Solid obstruction stops ray
            continue;
          }

          if (cell.kind === "vessel") {
            if (!vesselHits.has(nodeKey)) vesselHits.set(nodeKey, []);
            vesselHits.get(nodeKey).push({ color, collimated, dir });
            continue;
          }

          if (cell.kind === "mirror") {
            activeNodes.add(nodeKey);
            const nextDir = reflectDir(dir, cell.orient);
            queue.push({ x: nx, y: ny, dir: nextDir, color, collimated });
            continue;
          }

          if (cell.kind === "splitter") {
            activeNodes.add(nodeKey);
            const reflDir = reflectDir(dir, cell.orient);
            queue.push({ x: nx, y: ny, dir, color, collimated });
            queue.push({ x: nx, y: ny, dir: reflDir, color, collimated });
            continue;
          }

          if (cell.kind === "collimator") {
            // orient 0 = horizontal aperture (passes E/W), orient 1 = vertical aperture (passes N/S)
            const allows =
              (cell.orient === 0 && (dir === DIR.E || dir === DIR.W)) ||
              (cell.orient === 1 && (dir === DIR.N || dir === DIR.S));
            if (allows) {
              activeNodes.add(nodeKey);
              queue.push({ x: nx, y: ny, dir, color, collimated: true });
            }
            continue;
          }

          if (cell.kind === "mixer") {
            // Blocks beams entering directly into the output spout
            const headOnDir = (cell.orient + 2) % 4;
            if (dir === headOnDir) {
              continue;
            }
            activeNodes.add(nodeKey);
            if (!mixerInputs.has(nodeKey)) {
              mixerInputs.set(nodeKey, new Map());
            }
            mixerInputs.get(nodeKey).set(dir, { color, collimated });
            continue;
          }
        }
      };

      // Pass 0: seed from all emitters
      const initialQueue = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const cell = grid[y][x];
          if (cell && cell.kind === "emitter") {
            initialQueue.push({
              x,
              y,
              dir: cell.orient,
              color: cell.color,
              collimated: Boolean(cell.collimated)
            });
          }
        }
      }

      traceFromQueue(initialQueue);

      // Fixed-point propagation for Mixers (supports chained mixers cleanly)
      for (let pass = 0; pass < 16; pass++) {
        const mixerQueue = [];
        for (const [key, inputMap] of mixerInputs.entries()) {
          if (inputMap.size === 0) continue;
          let combinedColor = 0;
          let allCollimated = true;
          for (const entry of inputMap.values()) {
            combinedColor |= entry.color;
            if (!entry.collimated) allCollimated = false;
          }
          const prev = mixerEmitted.get(key);
          if (!prev || prev.color !== combinedColor || prev.collimated !== allCollimated) {
            mixerEmitted.set(key, { color: combinedColor, collimated: allCollimated });
            const [mx, my] = key.split(",").map(Number);
            const mixerCell = grid[my][mx];
            mixerQueue.push({
              x: mx,
              y: my,
              dir: mixerCell.orient,
              color: combinedColor,
              collimated: allCollimated
            });
          }
        }
        if (mixerQueue.length === 0) break;
        traceFromQueue(mixerQueue);
      }

      return { segments, vesselHits, activeNodes, mixerEmitted };
    }
  }

  // =========================================================================
  // 6. HANDCRAFTED LEVELS (8 VERIFIED BATCHES)
  // =========================================================================
  const LEVELS = [
    {
      id: 1,
      title: "Beam Basics",
      subtitle: "Welcome to the kiln! Drag nodes A and B closer together to narrow the beam, then guide it through the glowing aperture on the right.",
      tutorial: true,
      objective: "aperture",
      rayCount: 1,
      par: 0,
      inventory: { mirror: 0, splitter: 0, collimator: 0, mixer: 0 },
      emitters: [],
      vessels: [],
      bricks: [],
      fixedOptics: []
    },
    {
      id: 2,
      title: "Thermal Gauntlet",
      subtitle: "The kiln is cracking. Narrow the beam, keep it parallel, and thread all five rays through the shrinking aperture before the firing window closes.",
      objective: "aperture",
      rayCount: 5,
      timeLimit: 60,
      highPressure: true,
      apertureScale: 0.76,
      par: 0,
      inventory: { mirror: 0, splitter: 0, collimator: 0, mixer: 0 },
      emitters: [],
      vessels: [],
      bricks: [],
      fixedOptics: []
    },
    {
      id: 3,
      title: "High-Fire Focus",
      subtitle: "Concentrate the flame through a Collimator Lens to hit 1320°C.",
      par: 4,
      inventory: { mirror: 3, splitter: 0, collimator: 1, mixer: 0 },
      emitters: [{ x: 1, y: 0, dir: DIR.S, color: 1 }],
      vessels: [{ x: 8, y: 5, color: 1, collimated: true, shape: "tallvase" }],
      bricks: [
        { x: 5, y: 5 },
        { x: 4, y: 3 },
        { x: 5, y: 3 },
        { x: 4, y: 4 },
        { x: 5, y: 4 }
      ],
      fixedOptics: [
        { x: 1, y: 5, kind: "mirror", orient: 1, locked: true }
      ]
    },
    {
      id: 4,
      title: "Celadon Synthesis",
      subtitle: "Blend Ember and Cobalt inside an Oxide Mixer to forge Jade Celadon.",
      par: 2,
      inventory: { mirror: 2, splitter: 0, collimator: 0, mixer: 1 },
      emitters: [
        { x: 0, y: 2, dir: DIR.E, color: 1 },
        { x: 3, y: 0, dir: DIR.S, color: 2 }
      ],
      vessels: [{ x: 8, y: 4, color: 3, collimated: false, shape: "moonjar" }],
      bricks: [
        { x: 5, y: 2 },
        { x: 5, y: 3 },
        { x: 3, y: 5 },
        { x: 6, y: 5 }
      ],
      fixedOptics: []
    },
    {
      id: 5,
      title: "Copper & Jade",
      subtitle: "Split a Cobalt stream to fire both raw Cobalt and Collimated Celadon.",
      par: 3,
      inventory: { mirror: 2, splitter: 1, collimator: 1, mixer: 1 },
      emitters: [
        { x: 0, y: 1, dir: DIR.E, color: 2 },
        { x: 0, y: 5, dir: DIR.E, color: 1 }
      ],
      vessels: [
        { x: 8, y: 1, color: 2, collimated: false, shape: "teabowl" },
        { x: 8, y: 5, color: 3, collimated: true, shape: "tallvase" }
      ],
      bricks: [
        { x: 2, y: 3 },
        { x: 3, y: 3 },
        { x: 6, y: 3 },
        { x: 7, y: 3 }
      ],
      fixedOptics: []
    },
    {
      id: 6,
      title: "Gilt & Amethyst",
      subtitle: "Route Copper in two directions to synthesize both Imperial Gilt and Amethyst.",
      par: 5,
      inventory: { mirror: 3, splitter: 1, collimator: 0, mixer: 2 },
      emitters: [
        { x: 0, y: 3, dir: DIR.E, color: 1 },
        { x: 4, y: 0, dir: DIR.S, color: 4 },
        { x: 9, y: 3, dir: DIR.W, color: 2 }
      ],
      vessels: [
        { x: 2, y: 6, color: 5, collimated: false, shape: "amphora" },
        { x: 7, y: 6, color: 6, collimated: false, shape: "moonjar" }
      ],
      bricks: [
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 1, y: 1 },
        { x: 8, y: 1 }
      ],
      fixedOptics: []
    },
    {
      id: 7,
      title: "The Porcelain Crown",
      subtitle: "Chain two Mixers to unite all three oxides into High-Fire Porcelain.",
      par: 6,
      inventory: { mirror: 4, splitter: 0, collimator: 1, mixer: 2 },
      emitters: [
        { x: 0, y: 1, dir: DIR.E, color: 1 },
        { x: 0, y: 3, dir: DIR.E, color: 2 },
        { x: 0, y: 5, dir: DIR.E, color: 4 }
      ],
      vessels: [{ x: 9, y: 3, color: 7, collimated: true, shape: "tallvase" }],
      bricks: [
        { x: 3, y: 2 },
        { x: 3, y: 4 },
        { x: 5, y: 3 },
        { x: 7, y: 1 },
        { x: 7, y: 5 }
      ],
      fixedOptics: []
    },
    {
      id: 8,
      title: "Master of the Kiln",
      subtitle: "Orchestrate three emitters to vitrify Celadon, Gilt, and Porcelain simultaneously.",
      par: 10,
      inventory: { mirror: 2, splitter: 4, collimator: 2, mixer: 4 },
      emitters: [
        { x: 0, y: 1, dir: DIR.E, color: 1 },
        { x: 0, y: 5, dir: DIR.E, color: 2 },
        { x: 5, y: 0, dir: DIR.S, color: 4 }
      ],
      vessels: [
        { x: 9, y: 1, color: 3, collimated: true, shape: "amphora" },
        { x: 2, y: 6, color: 5, collimated: false, shape: "teabowl" },
        { x: 9, y: 5, color: 7, collimated: true, shape: "tallvase" }
      ],
      bricks: [
        { x: 1, y: 3 },
        { x: 3, y: 2 },
        { x: 1, y: 2 },
        { x: 8, y: 2 },
        { x: 8, y: 4 }
      ],
      fixedOptics: []
    }
  ];

  // =========================================================================
  // 7. CANVAS RENDERER
  // =========================================================================
  class KilnRenderer {
    constructor(canvas, assets, particles, particleBeams) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.assets = assets;
      this.particles = particles;
      this.particleBeams = particleBeams;
      this.dpr = 1;
      this.width = 800;
      this.height = 560;
      this.cellSize = 70;
      this.originX = 0;
      this.originY = 0;
      this.fogParticles = Array.from({ length: 18 }, (_, index) => ({
        x: Math.random(),
        y: Math.random(),
        radius: 32 + Math.random() * 76,
        speed: 5 + Math.random() * 11,
        drift: (Math.random() - 0.5) * 5,
        phase: index * 0.73,
        alpha: 0.35 + Math.random() * 0.65
      }));

      // Ambient drifting furnace embers in outer kiln surround
      this.ambientEmbers = Array.from({ length: 24 }, (_, i) => ({
        u: (i * 0.6180339) % 1,
        v: Math.random(),
        speed: 0.035 + Math.random() * 0.055,
        size: 1.2 + Math.random() * 2.0,
        drift: (Math.random() - 0.5) * 0.03,
        phase: Math.random() * Math.PI * 2
      }));
    }

    resize(containerWidth, containerHeight) {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(320, Math.floor(containerWidth));
      this.height = Math.max(260, Math.floor(containerHeight));
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      const padX = Math.max(22, Math.min(54, Math.floor(this.width * 0.055)));
      const padY = Math.max(20, Math.min(44, Math.floor(this.height * 0.065)));
      const availW = this.width - padX * 2;
      const availH = this.height - padY * 2;
      this.cellSize = Math.floor(Math.min(availW / GRID_COLS, availH / GRID_ROWS));
      const boardW = this.cellSize * GRID_COLS;
      const boardH = this.cellSize * GRID_ROWS;
      this.originX = Math.floor((this.width - boardW) / 2);
      this.originY = Math.floor((this.height - boardH) / 2);

      if (this.particleBeams) {
        this.particleBeams.configureChamber(
          this.originX - 8,
          this.originX + boardW + 6,
          this.originY + 12,
          this.originY + boardH - 12
        );
      }
    }

    updateFogParticles(dt, pressure, enabled) {
      if (!enabled) return;
      const width = this.cellSize * GRID_COLS;
      const height = this.cellSize * GRID_ROWS;
      const intensity = Math.max(0, Math.min(1, pressure));
      for (const particle of this.fogParticles) {
        particle.x += (particle.speed * (0.25 + intensity * 0.7) * dt) / width;
        particle.y += (particle.drift * dt) / height;
        if (particle.x > 1.18) {
          particle.x = -0.18;
          particle.y = Math.random();
        }
        if (particle.y < -0.12) particle.y = 1.12;
        if (particle.y > 1.12) particle.y = -0.12;
      }
    }

    screenToCell(clientX, clientY) {
      const { x: px, y: py } = this.clientToCanvas(clientX, clientY);
      const gx = Math.floor((px - this.originX) / this.cellSize);
      const gy = Math.floor((py - this.originY) / this.cellSize);
      if (gx < 0 || gx >= GRID_COLS || gy < 0 || gy >= GRID_ROWS) return null;
      return { x: gx, y: gy };
    }

    clientToCanvas(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left) * (this.width / Math.max(1, rect.width)),
        y: (clientY - rect.top) * (this.height / Math.max(1, rect.height))
      };
    }

    cellCenter(gx, gy) {
      return {
        x: this.originX + (gx + 0.5) * this.cellSize,
        y: this.originY + (gy + 0.5) * this.cellSize
      };
    }

    render(state) {
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.clearRect(0, 0, this.width, this.height);

      this.drawKilnEnvironment(ctx, state.time, state.tutorial);
      this.drawChamberBackdrop(ctx, state.time);
      this.drawGrid(ctx, state);
      if (this.particleBeams) {
        this.particleBeams.drawGoldenRays(ctx, state.time);
      }
      this.drawBeams(ctx, state.beamResult.segments, state.time);
      this.drawActiveNodeFlares(ctx, state.beamResult.activeNodes, state.time);
      this.drawCells(ctx, state);
      this.drawHoverGhost(ctx, state);
      if (this.particleBeams) {
        this.particleBeams.drawSegmentParticles(ctx);
        this.particleBeams.drawCollimatorNodes(ctx, state.selectedControlNode, state.time);
        if (state.tutorialActive) {
          this.particleBeams.drawTutorialGuidance(ctx, state.tutorialStep, state.selectedControlNode, state.time);
        }
      }
      this.particles.draw(ctx);
      if (state.highPressure) {
        this.drawHighPressureEffects(
          ctx,
          state.time,
          state.pressure,
          this.particleBeams.thermalCracks,
          this.fogParticles
        );
      }

      ctx.restore();
    }

    drawKilnEnvironment(ctx, time, tutorial = false) {
      const w = this.width;
      const h = this.height;

      // Industrial brick wall base
      const wallGrad = ctx.createLinearGradient(0, 0, 0, h);
      wallGrad.addColorStop(0, "#160c08");
      wallGrad.addColorStop(0.5, "#23130d");
      wallGrad.addColorStop(1, "#140a07");
      ctx.fillStyle = wallGrad;
      ctx.fillRect(0, 0, w, h);

      // Staggered brick masonry texture across outer chamber walls
      const brickW = 54;
      const brickH = 26;
      ctx.save();
      for (let row = 0; row * brickH < h; row++) {
        const y = row * brickH;
        const offset = (row % 2) * (brickW * 0.5);
        for (let col = -1; col * brickW < w + brickW; col++) {
          const x = col * brickW + offset;
          const hash = ((row * 37 + col * 17) & 7) / 7;
          const shade = Math.floor(24 + hash * 16);
          ctx.fillStyle = `rgb(${shade + 12}, ${Math.floor(shade * 0.6)}, ${Math.floor(shade * 0.42)})`;
          ctx.fillRect(x + 1, y + 1, brickW - 2, brickH - 2);
        }
      }

      // Industrial iron tie-bars & riveted struts along top & bottom edges
      const barH = 12;
      ctx.fillStyle = "#191210";
      ctx.fillRect(0, 0, w, barH);
      ctx.fillRect(0, h - barH, w, barH);
      ctx.strokeStyle = "#5c3f28";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, barH);
      ctx.lineTo(w, barH);
      ctx.moveTo(0, h - barH);
      ctx.lineTo(w, h - barH);
      ctx.stroke();

      // Glowing side furnace vents (left & right walls)
      const boardW = this.cellSize * GRID_COLS;
      const boardH = this.cellSize * GRID_ROWS;
      const leftMargin = this.originX;
      const rightMargin = w - (this.originX + boardW);
      const ventW = Math.min(26, Math.max(10, Math.min(leftMargin, rightMargin) - 18));

      if (ventW >= 10) {
        const ventH = Math.min(84, boardH * 0.24);
        const flicker = 0.72 + 0.22 * Math.sin(time * 3.8);
        const ventYs = [this.originY + boardH * 0.26, this.originY + boardH * 0.74];

        for (const vy of ventYs) {
          for (const vx of [this.originX - ventW - 14, this.originX + boardW + 14]) {
            const cx = vx + ventW * 0.5;
            const glow = ctx.createRadialGradient(cx, vy, 2, cx, vy, ventW * 2.4);
            glow.addColorStop(0, `rgba(255, 132, 36, ${0.42 * flicker})`);
            glow.addColorStop(1, "rgba(255, 90, 18, 0)");
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(cx, vy, ventW * 2.4, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = "#120906";
            ctx.strokeStyle = "#7a532c";
            ctx.lineWidth = 1.5;
            this.roundRect(ctx, vx, vy - ventH * 0.5, ventW, ventH, 4);
            ctx.fill();
            ctx.stroke();

            // Glowing grate slits
            ctx.strokeStyle = `rgba(255, 148, 52, ${0.85 * flicker})`;
            ctx.lineWidth = 2;
            for (let sIdx = -2; sIdx <= 2; sIdx++) {
              const sy = vy + sIdx * (ventH * 0.16);
              ctx.beginPath();
              ctx.moveTo(vx + 3, sy);
              ctx.lineTo(vx + ventW - 3, sy);
              ctx.stroke();
            }
          }
        }
      }

      // Vignette & warm central furnace lighting across walls
      const furnaceGlow = ctx.createRadialGradient(
        w * 0.5,
        h * 0.52,
        Math.min(boardW, boardH) * 0.25,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72
      );
      furnaceGlow.addColorStop(0, "rgba(255, 118, 32, 0.12)");
      furnaceGlow.addColorStop(0.55, "rgba(35, 16, 10, 0.45)");
      furnaceGlow.addColorStop(1, "rgba(10, 5, 3, 0.88)");
      ctx.fillStyle = furnaceGlow;
      ctx.fillRect(0, 0, w, h);

      if (!tutorial) {
        ctx.globalCompositeOperation = "lighter";
        for (const em of this.ambientEmbers) {
          const yFrac = (em.v - time * em.speed) % 1;
          const py = (yFrac < 0 ? yFrac + 1 : yFrac) * h;
          const px = (em.u * w + Math.sin(time * 1.4 + em.phase) * 14 + w) % w;
          const alpha = Math.sin(((py / h) * Math.PI)) * 0.45;
          ctx.fillStyle = `rgba(255, 154, 62, ${Math.max(0, alpha)})`;
          ctx.beginPath();
          ctx.arc(px, py, em.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    drawHighPressureEffects(ctx, time, pressure, thermalCracks = [], fogParticles = []) {
      const x = this.originX;
      const y = this.originY;
      const width = this.cellSize * GRID_COLS;
      const height = this.cellSize * GRID_ROWS;
      const intensity = Math.max(0, Math.min(1, pressure));
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();

      ctx.globalCompositeOperation = "screen";
      for (let index = 0; index < thermalCracks.length; index++) {
        const crack = thermalCracks[index];
        if (crack.active) {
          ctx.beginPath();
          crack.points.forEach((point, pointIndex) => {
            if (pointIndex === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });
          ctx.strokeStyle = `rgba(255, ${78 + index * 24}, 38, ${0.55 + intensity * 0.28})`;
          ctx.lineWidth = 6;
          ctx.shadowColor = "#ff3d20";
          ctx.shadowBlur = 18;
          ctx.stroke();
          ctx.strokeStyle = `rgba(255, 196, 106, ${0.8 + intensity * 0.15})`;
          ctx.lineWidth = 1.8;
          ctx.shadowBlur = 7;
          ctx.stroke();
        }

        if (crack.warns) {
          ctx.beginPath();
          crack.warningPoints.forEach((point, pointIndex) => {
            if (pointIndex === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          });
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = `rgba(255, 174, 64, ${0.62 + 0.25 * Math.sin(time * 8)})`;
          ctx.lineWidth = 2.5;
          ctx.shadowColor = "#ff9b35";
          ctx.shadowBlur = 12;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.shadowBlur = 0;
          ctx.fillStyle = "#ffd184";
          ctx.font = "700 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("CRACK WARNING", crack.warningPoints[4].x, crack.warningPoints[4].y - 10);
        }
      }

      ctx.globalCompositeOperation = "source-over";
      for (const particle of fogParticles) {
        const px = x + particle.x * width + Math.sin(time * 0.27 + particle.phase) * 13;
        const py = y + particle.y * height + Math.cos(time * 0.21 + particle.phase) * 9;
        const radius = particle.radius * (0.8 + intensity * 0.32);
        const alpha = (0.018 + intensity * 0.07) * particle.alpha;
        const fog = ctx.createRadialGradient(px, py, radius * 0.08, px, py, radius);
        fog.addColorStop(0, `rgba(211, 199, 183, ${alpha})`);
        fog.addColorStop(0.56, `rgba(181, 176, 166, ${alpha * 0.58})`);
        fog.addColorStop(1, "rgba(180, 174, 166, 0)");
        ctx.fillStyle = fog;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawChamberBackdrop(ctx, time) {
      const boardW = this.cellSize * GRID_COLS;
      const boardH = this.cellSize * GRID_ROWS;

      // Sculpted dark-brown stoneware & golden brass chamber bezel framing playable floor
      const framePad = 12;
      const fx = this.originX - framePad;
      const fy = this.originY - framePad;
      const fw = boardW + framePad * 2;
      const fh = boardH + framePad * 2;

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
      ctx.shadowBlur = 22;
      ctx.fillStyle = "#190e0a";
      ctx.strokeStyle = "#a37333";
      ctx.lineWidth = 2.5;
      this.roundRect(ctx, fx, fy, fw, fh, 12);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.stroke();

      // Golden brass corner rivets & mounting brackets
      ctx.fillStyle = "#e6b450";
      const inset = 6;
      for (const [rx, ry] of [
        [fx + inset, fy + inset],
        [fx + fw - inset, fy + inset],
        [fx + inset, fy + fh - inset],
        [fx + fw - inset, fy + fh - inset]
      ]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle animated glowing-orange hearth shimmer along inner firing floor rim
      const pulse = 0.34 + 0.14 * Math.sin(time * 2.2);
      ctx.strokeStyle = `rgba(255, 138, 48, ${pulse})`;
      ctx.lineWidth = 1.4;
      this.roundRect(
        ctx,
        this.originX - 3,
        this.originY - 3,
        boardW + 6,
        boardH + 6,
        6
      );
      ctx.stroke();
      ctx.restore();
    }

    drawGrid(ctx, state) {
      const s = this.cellSize;
      const pattern = this.assets.getTilePattern(ctx);

      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const px = this.originX + x * s;
          const py = this.originY + y * s;

          if (pattern) {
            ctx.save();
            ctx.translate(px, py);
            const scale = s / 80;
            ctx.scale(scale, scale);
            ctx.fillStyle = pattern;
            ctx.fillRect(0, 0, 80, 80);
            ctx.restore();
          } else {
            ctx.fillStyle = (x + y) % 2 === 0 ? "#241712" : "#1e130f";
            ctx.fillRect(px + 1, py + 1, s - 2, s - 2);
          }

          // Warm ceramic glaze sheen on alternating tiles
          if ((x + y) % 2 === 0) {
            ctx.fillStyle = "rgba(235, 198, 146, 0.03)";
            ctx.fillRect(px + 2, py + 2, s - 4, s - 4);
          }

          // Recessed node socket marker on empty tiles for clear placement affordance
          if (state.grid[y][x] === null) {
            ctx.fillStyle = "rgba(218, 178, 122, 0.14)";
            ctx.beginPath();
            ctx.arc(px + s * 0.5, py + s * 0.5, 2, 0, Math.PI * 2);
            ctx.fill();
          }

          // Refractory mortar seam
          ctx.strokeStyle = "rgba(78, 50, 34, 0.65)";
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);

          // Highlight hovered or selected cell
          const isHover = state.hoverCell && state.hoverCell.x === x && state.hoverCell.y === y;
          const isSelected = state.selectedCell && state.selectedCell.x === x && state.selectedCell.y === y;
          if (isSelected) {
            ctx.strokeStyle = "rgba(247, 214, 130, 0.9)";
            ctx.lineWidth = 2;
            ctx.strokeRect(px + 2, py + 2, s - 4, s - 4);
          } else if (isHover) {
            ctx.fillStyle = "rgba(255, 152, 66, 0.09)";
            ctx.fillRect(px + 1, py + 1, s - 2, s - 2);
          }
        }
      }
    }

    drawActiveNodeFlares(ctx, activeNodes, time) {
      if (!activeNodes || activeNodes.size === 0) return;
      const s = this.cellSize;
      const pulse = 0.75 + 0.25 * Math.sin(time * 6);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const key of activeNodes) {
        const [gx, gy] = key.split(",").map(Number);
        const { x: cx, y: cy } = this.cellCenter(gx, gy);
        const flare = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.44);
        flare.addColorStop(0, `rgba(255, 224, 165, ${0.28 * pulse})`);
        flare.addColorStop(1, "rgba(255, 140, 42, 0)");
        ctx.fillStyle = flare;
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.44, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawBeams(ctx, segments, time) {
      if (!segments || segments.length === 0) return;
      const s = this.cellSize;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";

      for (const seg of segments) {
        const oxide = OXIDES[seg.color] || OXIDES[1];
        const x1 = this.originX + seg.x1 * s;
        const y1 = this.originY + seg.y1 * s;
        const x2 = this.originX + seg.x2 * s;
        const y2 = this.originY + seg.y2 * s;

        // Outer thermal halo
        ctx.strokeStyle = oxide.glow;
        ctx.lineWidth = seg.collimated ? s * 0.28 : s * 0.22;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Primary beam body
        ctx.strokeStyle = oxide.hex;
        ctx.lineWidth = seg.collimated ? s * 0.11 : s * 0.085;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Incandescent white-hot inner filament
        ctx.strokeStyle = seg.collimated ? "rgba(255, 255, 255, 0.96)" : "rgba(255, 248, 232, 0.72)";
        ctx.lineWidth = seg.collimated ? s * 0.048 : s * 0.028;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Animated flow motes / chevrons along ray direction
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len > 4) {
          const ux = dx / len;
          const uy = dy / len;
          const phase = (time * (seg.collimated ? 2.4 : 1.5)) % 1;
          const px = x1 + dx * phase;
          const py = y1 + dy * phase;

          if (seg.collimated) {
            // Crisp collimated chevron
            const perpX = -uy;
            const perpY = ux;
            const chev = s * 0.085;
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(px - ux * chev + perpX * chev, py - uy * chev + perpY * chev);
            ctx.lineTo(px + ux * chev * 0.5, py + uy * chev * 0.5);
            ctx.lineTo(px - ux * chev - perpX * chev, py - uy * chev - perpY * chev);
            ctx.stroke();
          } else {
            ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
            ctx.beginPath();
            ctx.arc(px, py, s * 0.036, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.restore();
    }

    drawCells(ctx, state) {
      const { grid, beamResult, time } = state;
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const cell = grid[y][x];
          if (!cell) continue;
          const isBeingDragged =
            state.dragState &&
            state.dragState.active &&
            state.dragState.fromX === x &&
            state.dragState.fromY === y;
          if (isBeingDragged) continue;

          const { x: cx, y: cy } = this.cellCenter(x, y);
          const key = `${x},${y}`;
          const isActive = beamResult.activeNodes.has(key);

          switch (cell.kind) {
            case "brick":
              this.drawBrick(ctx, cx, cy);
              break;
            case "emitter":
              this.drawEmitter(ctx, cx, cy, cell, time);
              break;
            case "mirror":
              this.drawMirror(ctx, cx, cy, cell, isActive);
              break;
            case "splitter":
              this.drawSplitter(ctx, cx, cy, cell, isActive);
              break;
            case "collimator":
              this.drawCollimator(ctx, cx, cy, cell, isActive, time);
              break;
            case "mixer":
              this.drawMixer(ctx, cx, cy, cell, beamResult.mixerEmitted.get(key));
              break;
            case "vessel":
              this.drawVessel(ctx, cx, cy, cell, time);
              break;
          }
        }
      }
    }

    drawBrick(ctx, cx, cy) {
      const s = this.cellSize;
      const r = s * 0.4;
      ctx.save();
      ctx.translate(cx, cy);

      // Firebrick refractory block
      const grad = ctx.createLinearGradient(-r, -r, r, r);
      grad.addColorStop(0, "#4a3228");
      grad.addColorStop(1, "#2a1b16");
      ctx.fillStyle = grad;
      ctx.strokeStyle = "#6e4b3a";
      ctx.lineWidth = 2;
      this.roundRect(ctx, -r, -r, r * 2, r * 2, 6);
      ctx.fill();
      ctx.stroke();

      // Masonry scoring
      ctx.strokeStyle = "rgba(18, 11, 9, 0.65)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-r + 4, 0);
      ctx.lineTo(r - 4, 0);
      ctx.moveTo(0, -r + 4);
      ctx.lineTo(0, 0);
      ctx.moveTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.35, r - 4);
      ctx.moveTo(r * 0.4, 0);
      ctx.lineTo(r * 0.4, r - 4);
      ctx.stroke();
      ctx.restore();
    }

    drawEmitter(ctx, cx, cy, cell, time) {
      const s = this.cellSize;
      const oxide = OXIDES[cell.color] || OXIDES[1];
      const angle = (cell.orient - 1) * (Math.PI / 2); // orient 1 (E) = 0 rad

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);

      // Cast iron mount
      const rad = s * 0.34;
      ctx.fillStyle = "#2b201c";
      ctx.strokeStyle = "#9e7740";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Brass nozzle barrel pointing East in local coords
      ctx.fillStyle = "#4d3927";
      ctx.strokeStyle = "#c99a56";
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, 2, -s * 0.14, s * 0.38, s * 0.28, 4);
      ctx.fill();
      ctx.stroke();

      // Pulsing furnace core
      const pulse = 0.8 + 0.2 * Math.sin(time * 4.5);
      ctx.fillStyle = oxide.hex;
      ctx.shadowColor = oxide.hex;
      ctx.shadowBlur = 14 * pulse;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.17, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.075, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    drawOpticBase(ctx, s, cell, isActive) {
      const r = s * 0.37;
      ctx.fillStyle = cell.locked ? "#1b1412" : "#221915";
      ctx.strokeStyle = isActive
        ? "rgba(255, 206, 120, 0.85)"
        : cell.locked
          ? "#5c4a3e"
          : "#8a6739";
      ctx.lineWidth = isActive ? 2 : 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rivets if locked
      if (cell.locked) {
        ctx.fillStyle = "#7a6658";
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI / 4) + (i * Math.PI) / 2;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    drawMirror(ctx, cx, cy, cell, isActive, ghostAlpha = 1) {
      const s = this.cellSize;
      ctx.save();
      ctx.globalAlpha = ghostAlpha;
      ctx.translate(cx, cy);
      this.drawOpticBase(ctx, s, cell, isActive);

      const angle = cell.orient === 0 ? -Math.PI / 4 : Math.PI / 4;
      ctx.rotate(angle);

      const len = s * 0.34;
      // Brass backing bar
      ctx.strokeStyle = "#b88746";
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-len, 2);
      ctx.lineTo(len, 2);
      ctx.stroke();

      // Silvered mirror face
      ctx.strokeStyle = isActive ? "#ffffff" : "#cdeeff";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-len, -1);
      ctx.lineTo(len, -1);
      ctx.stroke();

      ctx.restore();
    }

    drawSplitter(ctx, cx, cy, cell, isActive, ghostAlpha = 1) {
      const s = this.cellSize;
      ctx.save();
      ctx.globalAlpha = ghostAlpha;
      ctx.translate(cx, cy);
      this.drawOpticBase(ctx, s, cell, isActive);

      // Crystal diamond body
      const d = s * 0.25;
      ctx.fillStyle = "rgba(130, 225, 255, 0.18)";
      ctx.strokeStyle = "#7fe1ff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -d);
      ctx.lineTo(d, 0);
      ctx.lineTo(0, d);
      ctx.lineTo(-d, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Semi-silvered split plane (/ or \)
      const angle = cell.orient === 0 ? -Math.PI / 4 : Math.PI / 4;
      ctx.rotate(angle);
      ctx.strokeStyle = isActive ? "#ffffff" : "#9cf0ff";
      ctx.lineWidth = 3;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(-s * 0.29, 0);
      ctx.lineTo(s * 0.29, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();
    }

    drawCollimator(ctx, cx, cy, cell, isActive, time, ghostAlpha = 1) {
      const s = this.cellSize;
      ctx.save();
      ctx.globalAlpha = ghostAlpha;
      ctx.translate(cx, cy);
      this.drawOpticBase(ctx, s, cell, isActive);

      // orient 0 = horizontal pass-through (E/W), orient 1 = vertical pass-through (N/S)
      if (cell.orient === 1) {
        ctx.rotate(Math.PI / 2);
      }

      // Top & bottom brass condenser jaws blocking perpendicular beams
      const jawW = s * 0.42;
      const jawH = s * 0.1;
      ctx.fillStyle = "#b58545";
      ctx.strokeStyle = "#f0c987";
      ctx.lineWidth = 1.2;
      this.roundRect(ctx, -jawW / 2, -s * 0.28, jawW, jawH, 3);
      ctx.fill();
      ctx.stroke();
      this.roundRect(ctx, -jawW / 2, s * 0.18, jawW, jawH, 3);
      ctx.fill();
      ctx.stroke();

      // Twin biconvex quartz lenses along aperture
      const glow = isActive ? 0.55 + 0.25 * Math.sin(time * 5) : 0.25;
      ctx.fillStyle = `rgba(255, 240, 185, ${glow})`;
      ctx.strokeStyle = "#ffe6a3";
      ctx.lineWidth = 1.5;

      for (const lx of [-s * 0.11, s * 0.11]) {
        ctx.beginPath();
        ctx.ellipse(lx, 0, s * 0.055, s * 0.18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Aperture chevrons indicating flow axis
      ctx.strokeStyle = isActive ? "#ffffff" : "rgba(255, 224, 150, 0.7)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-s * 0.24, -4);
      ctx.lineTo(-s * 0.29, 0);
      ctx.lineTo(-s * 0.24, 4);
      ctx.moveTo(s * 0.24, -4);
      ctx.lineTo(s * 0.29, 0);
      ctx.lineTo(s * 0.24, 4);
      ctx.stroke();

      ctx.restore();
    }

    drawMixer(ctx, cx, cy, cell, emitted, ghostAlpha = 1) {
      const s = this.cellSize;
      ctx.save();
      ctx.globalAlpha = ghostAlpha;
      ctx.translate(cx, cy);

      const angle = (cell.orient - 1) * (Math.PI / 2);
      ctx.rotate(angle);

      // Hexagonal crucible body
      const r = s * 0.34;
      ctx.fillStyle = "#261b17";
      ctx.strokeStyle = "#c89752";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Output nozzle arrow pointing East (local +X)
      const spoutCol = emitted && OXIDES[emitted.color] ? OXIDES[emitted.color].hex : "#e6b55c";
      ctx.fillStyle = spoutCol;
      ctx.beginPath();
      ctx.moveTo(r + s * 0.07, 0);
      ctx.lineTo(r - s * 0.11, -s * 0.11);
      ctx.lineTo(r - s * 0.11, s * 0.11);
      ctx.closePath();
      ctx.fill();

      // Inner mixing well
      ctx.fillStyle = emitted && OXIDES[emitted.color] ? OXIDES[emitted.color].hex : "#140e0c";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }

    drawVessel(ctx, cx, cy, cell, time) {
      const s = this.cellSize;
      const targetOxide = OXIDES[cell.targetColor] || OXIDES[1];
      const vit = Math.max(0, Math.min(1, cell.vitrification));

      ctx.save();
      ctx.translate(cx, cy);

      // Plinth ring beneath pot
      const ringR = s * 0.41;
      ctx.strokeStyle = cell.vitrified
        ? targetOxide.hex
        : cell.feedback === "firing"
          ? targetOxide.hex
          : "rgba(180, 145, 110, 0.32)";
      ctx.lineWidth = cell.vitrified ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Vitrification circular gauge arc
      if (vit > 0) {
        ctx.strokeStyle = targetOxide.hex;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * vit);
        ctx.stroke();
      }

      // Collimation diamond badge at top of plinth if High-Fire required
      if (cell.requiresCollimated) {
        const dy = -s * 0.42;
        ctx.fillStyle = cell.vitrified || cell.feedback === "firing" ? "#fff5d1" : "#3a291f";
        ctx.strokeStyle = targetOxide.hex;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, dy - 6);
        ctx.lineTo(6, dy);
        ctx.lineTo(0, dy + 6);
        ctx.lineTo(-6, dy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Define ceramic vessel silhouette path
      ctx.save();
      this.traceVesselPath(ctx, cell.shape, s);

      // Unfired bisque clay fill
      ctx.fillStyle = "#5c4a40";
      ctx.fill();

      // Clip to silhouette to draw rising molten glaze fill
      ctx.save();
      ctx.clip();

      if (vit > 0) {
        const topY = -s * 0.34;
        const botY = s * 0.34;
        const fillY = botY - (botY - topY) * vit;

        const glazeGrad = ctx.createLinearGradient(0, fillY, 0, botY);
        glazeGrad.addColorStop(0, "#ffffff");
        glazeGrad.addColorStop(0.14, targetOxide.hex);
        glazeGrad.addColorStop(1, this.shadeHex(targetOxide.hex, -0.35));

        ctx.fillStyle = glazeGrad;
        ctx.fillRect(-s * 0.4, fillY, s * 0.8, botY - fillY + 4);

        // Specular ceramic sheen when vitrified
        if (cell.vitrified) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
          ctx.fillRect(-s * 0.16, topY, s * 0.08, s * 0.68);
        }
      }
      ctx.restore();

      // Vessel outline
      ctx.strokeStyle = cell.vitrified ? "#ffffff" : targetOxide.hex;
      ctx.lineWidth = cell.vitrified ? 2 : 1.6;
      ctx.stroke();
      ctx.restore();

      // Target glaze formula dots at bottom of plinth
      const bits = targetOxide.bits;
      const spacing = 9;
      const startX = -((bits.length - 1) * spacing) / 2;
      bits.forEach((bit, idx) => {
        ctx.fillStyle = OXIDES[bit].hex;
        ctx.strokeStyle = "#120c0a";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(startX + idx * spacing, s * 0.39, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });

      // Floating status tag if struck by wrong or uncollimated beam
      if (!cell.vitrified && (cell.feedback === "needsCollimated" || cell.feedback === "wrongColor")) {
        const label = cell.feedback === "needsCollimated" ? "NEED LENS" : "WRONG GLAZE";
        const bob = Math.sin(time * 6) * 2;
        ctx.font = "bold 9.5px Consolas, monospace";
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = "rgba(25, 14, 12, 0.92)";
        ctx.strokeStyle = "#ff8552";
        ctx.lineWidth = 1;
        this.roundRect(ctx, -tw / 2, -s * 0.48 + bob, tw, 15, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffd1b3";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 0, -s * 0.48 + 7.5 + bob);
      }

      ctx.restore();
    }

    traceVesselPath(ctx, shape, s) {
      ctx.beginPath();
      if (shape === "moonjar") {
        // Broad spherical moon jar with narrow foot & rim
        ctx.moveTo(-s * 0.12, -s * 0.3);
        ctx.lineTo(s * 0.12, -s * 0.3);
        ctx.lineTo(s * 0.1, -s * 0.24);
        ctx.bezierCurveTo(s * 0.31, -s * 0.2, s * 0.32, s * 0.18, s * 0.12, s * 0.28);
        ctx.lineTo(s * 0.14, s * 0.32);
        ctx.lineTo(-s * 0.14, s * 0.32);
        ctx.lineTo(-s * 0.12, s * 0.28);
        ctx.bezierCurveTo(-s * 0.32, s * 0.18, -s * 0.31, -s * 0.2, -s * 0.1, -s * 0.24);
        ctx.closePath();
      } else if (shape === "teabowl") {
        // Wide chawan tea bowl
        ctx.moveTo(-s * 0.27, -s * 0.12);
        ctx.lineTo(s * 0.27, -s * 0.12);
        ctx.bezierCurveTo(s * 0.26, s * 0.14, s * 0.16, s * 0.22, s * 0.11, s * 0.26);
        ctx.lineTo(s * 0.12, s * 0.31);
        ctx.lineTo(-s * 0.12, s * 0.31);
        ctx.lineTo(-s * 0.11, s * 0.26);
        ctx.bezierCurveTo(-s * 0.16, s * 0.22, -s * 0.26, s * 0.14, -s * 0.27, -s * 0.12);
        ctx.closePath();
      } else if (shape === "amphora") {
        // Tapered neck & shoulders
        ctx.moveTo(-s * 0.11, -s * 0.31);
        ctx.lineTo(s * 0.11, -s * 0.31);
        ctx.lineTo(s * 0.08, -s * 0.18);
        ctx.bezierCurveTo(s * 0.26, -s * 0.1, s * 0.22, s * 0.16, s * 0.1, s * 0.3);
        ctx.lineTo(-s * 0.1, s * 0.3);
        ctx.bezierCurveTo(-s * 0.22, s * 0.16, -s * 0.26, -s * 0.1, -s * 0.08, -s * 0.18);
        ctx.closePath();
      } else {
        // Tall Imperial Vase
        ctx.moveTo(-s * 0.1, -s * 0.33);
        ctx.lineTo(s * 0.1, -s * 0.33);
        ctx.lineTo(s * 0.07, -s * 0.16);
        ctx.bezierCurveTo(s * 0.23, -s * 0.05, s * 0.2, s * 0.2, s * 0.13, s * 0.31);
        ctx.lineTo(-s * 0.13, s * 0.31);
        ctx.bezierCurveTo(-s * 0.2, s * 0.2, -s * 0.23, -s * 0.05, -s * 0.07, -s * 0.16);
        ctx.closePath();
      }
    }

    drawHoverGhost(ctx, state) {
      // Draw dragged item under cursor, or placement ghost on empty tile
      if (state.dragState && state.dragState.active) {
        const drag = state.dragState;
        const fakeCell = { kind: drag.kind, orient: drag.orient, locked: false };
        this.drawOpticGhost(ctx, drag.pointerX, drag.pointerY, fakeCell, 0.85);
        return;
      }

      if (!state.hoverCell || state.removeMode || !state.selectedTool) return;
      const { x, y } = state.hoverCell;
      if (state.grid[y][x] !== null) return;
      if ((state.inventory[state.selectedTool] || 0) <= 0) return;

      const { x: cx, y: cy } = this.cellCenter(x, y);
      const fakeCell = {
        kind: state.selectedTool,
        orient: state.toolOrientation[state.selectedTool] || 0,
        locked: false
      };
      this.drawOpticGhost(ctx, cx, cy, fakeCell, 0.42);
    }

    drawOpticGhost(ctx, cx, cy, cell, alpha) {
      if (cell.kind === "mirror") this.drawMirror(ctx, cx, cy, cell, false, alpha);
      else if (cell.kind === "splitter") this.drawSplitter(ctx, cx, cy, cell, false, alpha);
      else if (cell.kind === "collimator") this.drawCollimator(ctx, cx, cy, cell, false, 0, alpha);
      else if (cell.kind === "mixer") this.drawMixer(ctx, cx, cy, cell, null, alpha);
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    shadeHex(hex, percent) {
      const num = parseInt(hex.slice(1), 16);
      const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 0xff) * (1 + percent))));
      const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 0xff) * (1 + percent))));
      const b = Math.max(0, Math.min(255, Math.round((num & 0xff) * (1 + percent))));
      return `rgb(${r}, ${g}, ${b})`;
    }
  }

  // =========================================================================
  // 8. MAIN GAME CONTROLLER
  // =========================================================================
  class KilnGame {
    constructor() {
      this.assets = new AssetLoader();
      this.assets.loadAll();

      this.audio = new AudioEngine();
      this.particles = new ParticleSystem();
      this.particleBeams = new ParticleBeamSystem(5, 140);
      this.beamEngine = new BeamEngine();

      this.canvas = document.getElementById("kilnCanvas");
      this.canvasFrame = document.getElementById("canvasFrame");
      this.renderer = new KilnRenderer(this.canvas, this.assets, this.particles, this.particleBeams);

      this.levelIndex = 0;
      this.grid = [];
      this.vessels = [];
      this.inventory = {};
      this.initialInventory = {};
      this.selectedTool = "mirror";
      this.toolOrientation = { mirror: 0, splitter: 0, collimator: 0, mixer: DIR.E };
      this.removeMode = false;
      this.hoverCell = null;
      this.selectedCell = null;
      this.dragState = null;
      this.controlNodeDrag = null;
      this.controlNodeKeys = new Set();
      this.selectedControlNode = 0;
      this.tutorialStep = -1;
      this.tutorialActive = false;
      this.beamActivated = false;
      this.lastMoveSfxTime = -Infinity;
      this.crackWarningActive = false;
      this.lastCrackWarningSfxTime = -Infinity;
      this.undoStack = [];

      this.beamResult = { segments: [], vesselHits: new Map(), activeNodes: new Set(), mixerEmitted: new Map() };
      this.time = 0;
      this.batchElapsed = 0;
      this.batchWon = false;
      this.firingElapsed = 0;
      this.firingActive = false;
      this.persistenceWarning = false;
      this.progress = this.loadProgress();
      this.scoreRecords = this.loadScoreRecords();

      this.dom = this.cacheDom();
      this.bindEvents();
      this.setupResizeObserver();
      this.loadLevel(0);
      this.updateMuteUI();
      this.updateSoundSettingsUI();
      this.updateMenuSummary();

      this.lastFrameTime = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    }

    cacheDom() {
      return {
        levelBadge: document.getElementById("levelBadge"),
        levelTitle: document.getElementById("levelTitle"),
        opticsUsedVal: document.getElementById("opticsUsedVal"),
        opticsParVal: document.getElementById("opticsParVal"),
        alignmentStatus: document.getElementById("alignmentStatus"),
        alignmentAccuracy: document.getElementById("alignmentAccuracy"),
        alignmentMeter: document.getElementById("alignmentMeter"),
        alignmentMeterFill: document.getElementById("alignmentMeterFill"),
        alignmentDetails: document.getElementById("alignmentDetails"),
        toolDock: document.getElementById("toolDock"),
        controlsBanner: document.getElementById("controlsBanner"),
        tutorialControls: document.getElementById("tutorialControls"),
        tutorialGuide: document.getElementById("tutorialGuide"),
        tutorialStepCount: document.getElementById("tutorialStepCount"),
        tutorialGuideTitle: document.getElementById("tutorialGuideTitle"),
        tutorialGuideText: document.getElementById("tutorialGuideText"),
        tutorialProgressFill: document.getElementById("tutorialProgressFill"),
        skipTutorialBtn: document.getElementById("skipTutorialBtn"),
        vesselPanel: document.getElementById("vesselPanel"),
        chemistryPanel: document.getElementById("chemistryPanel"),
        prevLevelBtn: document.getElementById("prevLevelBtn"),
        nextLevelBtn: document.getElementById("nextLevelBtn"),
        folioBtn: document.getElementById("folioBtn"),
        menuBtn: document.getElementById("menuBtn"),
        undoBtn: document.getElementById("undoBtn"),
        clearBtn: document.getElementById("clearBtn"),
        resetBtn: document.getElementById("resetBtn"),
        pressureTimer: document.getElementById("pressureTimer"),
        codexBtn: document.getElementById("codexBtn"),
        muteBtn: document.getElementById("muteBtn"),
        toolButtons: document.getElementById("toolButtons"),
        rotateToolBtn: document.getElementById("rotateToolBtn"),
        eraseToolBtn: document.getElementById("eraseToolBtn"),
        vesselList: document.getElementById("vesselList"),
        batchProgressPill: document.getElementById("batchProgressPill"),
        inspectorCoord: document.getElementById("inspectorCoord"),
        inspectorBody: document.getElementById("inspectorBody"),
        mainMenuOverlay: document.getElementById("mainMenuOverlay"),
        menuCard: document.getElementById("menuCard"),
        exitScreen: document.getElementById("exitScreen"),
        menuPlayBtn: document.getElementById("menuPlayBtn"),
        menuPlaySub: document.getElementById("menuPlaySub"),
        menuLevelsBtn: document.getElementById("menuLevelsBtn"),
        menuHowToBtn: document.getElementById("menuHowToBtn"),
        menuSoundBtn: document.getElementById("menuSoundBtn"),
        menuSoundSub: document.getElementById("menuSoundSub"),
        menuExitBtn: document.getElementById("menuExitBtn"),
        reopenMenuBtn: document.getElementById("reopenMenuBtn"),
        menuStarsSummary: document.getElementById("menuStarsSummary"),
        soundModal: document.getElementById("soundModal"),
        closeSoundBtn: document.getElementById("closeSoundBtn"),
        closeSoundDoneBtn: document.getElementById("closeSoundDoneBtn"),
        soundToggleBtn: document.getElementById("soundToggleBtn"),
        sfxVolumeRange: document.getElementById("sfxVolumeRange"),
        sfxVolumeVal: document.getElementById("sfxVolumeVal"),
        hoverSoundToggleBtn: document.getElementById("hoverSoundToggleBtn"),
        testSoundBtn: document.getElementById("testSoundBtn"),
        victoryOverlay: document.getElementById("victoryOverlay"),
        failureOverlay: document.getElementById("failureOverlay"),
        failureKicker: document.getElementById("failureKicker"),
        retryFailedLevelBtn: document.getElementById("retryFailedLevelBtn"),
        failureTitle: document.getElementById("failureTitle"),
        failureNote: document.getElementById("failureNote"),
        failureMenuBtn: document.getElementById("failureMenuBtn"),
        victoryTitle: document.getElementById("victoryTitle"),
        victoryStars: document.getElementById("victoryStars"),
        victoryOptics: document.getElementById("victoryOptics"),
        victoryTime: document.getElementById("victoryTime"),
        victoryScore: document.getElementById("victoryScore"),
        victoryRating: document.getElementById("victoryRating"),
        victoryScoreBreakdown: document.getElementById("victoryScoreBreakdown"),
        victoryNote: document.getElementById("victoryNote"),
        replayBatchBtn: document.getElementById("replayBatchBtn"),
        victoryMenuBtn: document.getElementById("victoryMenuBtn"),
        nextBatchBtn: document.getElementById("nextBatchBtn"),
        folioModal: document.getElementById("folioModal"),
        folioGrid: document.getElementById("folioGrid"),
        closeFolioBtn: document.getElementById("closeFolioBtn"),
        codexModal: document.getElementById("codexModal"),
        closeCodexBtn: document.getElementById("closeCodexBtn"),
        codexDoneBtn: document.getElementById("codexDoneBtn")
      };
    }

    loadProgress() {
      try {
        const progress = JSON.parse(localStorage.getItem("kgc_progress") || "{}");
        return progress && typeof progress === "object" && !Array.isArray(progress) ? progress : {};
      } catch {
        return {};
      }
    }

    loadScoreRecords() {
      try {
        const records = JSON.parse(localStorage.getItem("kgc_score_records") || "{}");
        return records && typeof records === "object" && !Array.isArray(records) ? records : {};
      } catch {
        return {};
      }
    }

    calculateLevelScore(alignment, elapsed, level) {
      const accuracy = Math.max(0, Math.min(100, alignment.accuracy));
      const accuracyPoints = Math.round(accuracy * 10);
      const penetrationBonus = alignment.passesAperture ? 500 : 0;
      const perfectBonus = alignment.passesAperture && alignment.label === "Perfect Alignment" ? 350 : 0;
      const timeBudget = level.timeLimit || 120;
      const timeBonus = Math.round(500 * Math.max(0, 1 - Math.min(elapsed, timeBudget) / timeBudget));
      const score = accuracyPoints + penetrationBonus + perfectBonus + timeBonus;
      const rating = score >= 2000
        ? "Master Potter"
        : score >= 1650
          ? "Kiln Virtuoso"
          : score >= 1300
            ? "Skilled Potter"
            : "Apprentice Potter";
      return {
        score,
        rating,
        accuracyPoints,
        penetrationBonus,
        perfectBonus,
        timeBonus
      };
    }

    saveLevelScore(levelId, result) {
      const previous = this.scoreRecords[levelId];
      const isBest = !previous || result.score > previous.score;
      if (isBest) {
        this.scoreRecords[levelId] = {
          score: result.score,
          rating: result.rating,
          time: this.batchElapsed
        };
        try {
          localStorage.setItem("kgc_score_records", JSON.stringify(this.scoreRecords));
        } catch (error) {
          this.persistenceWarning = true;
          console.error("Unable to save the best-score record to localStorage.", error);
        }
      }
      return isBest;
    }

    saveProgress(levelId, stars) {
      const prev = this.progress[levelId] || 0;
      if (stars > prev) {
        this.progress[levelId] = stars;
        this.updateMenuSummary();
        this.updateHeaderUI();
        try {
          localStorage.setItem("kgc_progress", JSON.stringify(this.progress));
        } catch (error) {
          this.persistenceWarning = true;
          console.error("Unable to save level progress to localStorage.", error);
        }
      }
    }

    isLevelUnlocked(index) {
      if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
      if (index === 0) return true;
      return (this.progress[LEVELS[index - 1].id] || 0) > 0;
    }

    setupResizeObserver() {
      const resize = () => {
        const rect = this.canvasFrame.getBoundingClientRect();
        this.renderer.resize(rect.width, rect.height);
        this.syncParticleBeamObstacles();
        this.updateAlignmentUI();
      };
      if (typeof ResizeObserver !== "undefined") {
        new ResizeObserver(resize).observe(this.canvasFrame);
      } else {
        window.addEventListener("resize", resize);
      }
      resize();
    }

    loadLevel(index) {
      const requestedIndex = Number(index);
      if (!Number.isFinite(requestedIndex)) return false;
      const nextIndex = Math.max(0, Math.min(LEVELS.length - 1, Math.trunc(requestedIndex)));
      if (!this.isLevelUnlocked(nextIndex)) return false;
      this.levelIndex = nextIndex;
      const lvl = LEVELS[this.levelIndex];

      this.particleBeams.setRayCount(lvl.rayCount || 5);
      this.particleBeams.setApertureScale(lvl.apertureScale || 1);
      this.particleBeams.resetNodes();
      this.grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(null));
      this.vessels = [];
      this.inventory = { ...lvl.inventory };
      this.initialInventory = { ...lvl.inventory };
      this.undoStack = [];
      this.particles.clear();
      this.particleBeams.clearSegmentMotes();
      this.batchElapsed = 0;
      this.batchWon = false;
      this.firingElapsed = 0;
      this.firingActive = false;
      this.persistenceWarning = false;
      this.lastPressureTime = null;
      this.selectedCell = null;
      this.removeMode = false;
      this.tutorialActive = Boolean(lvl.tutorial);
      this.tutorialStep = this.tutorialActive ? 0 : -1;
      this.selectedControlNode = 0;
      this.beamActivated = false;
      this.lastMoveSfxTime = -Infinity;
      this.crackWarningActive = false;
      this.lastCrackWarningSfxTime = -Infinity;
      this.particleBeams.instability = 0;

      for (const b of lvl.bricks) {
        this.grid[b.y][b.x] = { kind: "brick", locked: true };
      }
      for (const e of lvl.emitters) {
        this.grid[e.y][e.x] = {
          kind: "emitter",
          orient: e.dir,
          color: e.color,
          collimated: Boolean(e.collimated),
          locked: true
        };
      }
      for (const f of lvl.fixedOptics) {
        this.grid[f.y][f.x] = {
          kind: f.kind,
          orient: f.orient,
          locked: Boolean(f.locked)
        };
      }
      for (const v of lvl.vessels) {
        const vesselObj = {
          kind: "vessel",
          x: v.x,
          y: v.y,
          targetColor: v.color,
          requiresCollimated: Boolean(v.collimated),
          shape: v.shape || "moonjar",
          vitrification: 0,
          vitrified: false,
          feedback: "idle",
          locked: true
        };
        this.grid[v.y][v.x] = vesselObj;
        this.vessels.push(vesselObj);
      }

      // Auto-select first available tool in inventory
      const firstAvail = TOOL_TYPES.find((t) => (this.inventory[t.type] || 0) > 0);
      this.selectedTool = firstAvail ? firstAvail.type : "mirror";

      this.dom.victoryOverlay.classList.add("hidden");
      this.dom.failureOverlay.classList.add("hidden");
      this.recomputeBeams();
      const apertureChallenge = lvl.objective === "aperture";
      this.dom.toolDock.classList.toggle("hidden", apertureChallenge);
      this.dom.controlsBanner.classList.toggle("hidden", apertureChallenge);
      this.dom.tutorialControls.classList.toggle("hidden", !apertureChallenge);
      this.dom.vesselPanel.classList.toggle("hidden", apertureChallenge);
      this.dom.chemistryPanel.classList.toggle("hidden", apertureChallenge);
      this.renderToolDock();
      this.updateHeaderUI();
      this.updateVesselTelemetry();
      this.updateInspector();
      this.updateTutorialUI();
      this.updatePressureTimerUI();
      if (this.dom) this.updateMenuSummary();
      return true;
    }

    recomputeBeams() {
      this.beamResult = this.beamEngine.solve(this.grid, GRID_COLS, GRID_ROWS);
      this.syncParticleBeamObstacles();
      this.updateOpticsCountUI();
      this.updateInspector();
    }

    syncParticleBeamObstacles() {
      if (!this.grid || this.grid.length === 0) return;
      this.particleBeams.setObstacles(
        this.grid,
        this.renderer.originX,
        this.renderer.originY,
        this.renderer.cellSize
      );
    }

    getOpticsUsedCount() {
      let used = 0;
      for (const t of TOOL_TYPES) {
        used += (this.initialInventory[t.type] || 0) - (this.inventory[t.type] || 0);
      }
      return used;
    }

    pushUndoSnapshot() {
      const placed = [];
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const c = this.grid[y][x];
          if (c && !c.locked && TOOL_MAP[c.kind]) {
            placed.push({ x, y, kind: c.kind, orient: c.orient });
          }
        }
      }
      this.undoStack.push({ placed, inventory: { ...this.inventory } });
      if (this.undoStack.length > 40) this.undoStack.shift();
      this.dom.undoBtn.disabled = false;
    }

    undo() {
      if (this.undoStack.length === 0 || this.batchWon) return;
      const snap = this.undoStack.pop();
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const c = this.grid[y][x];
          if (c && !c.locked && TOOL_MAP[c.kind]) {
            this.grid[y][x] = null;
          }
        }
      }
      for (const item of snap.placed) {
        this.grid[item.y][item.x] = { kind: item.kind, orient: item.orient, locked: false };
      }
      this.inventory = { ...snap.inventory };
      this.audio.playRemove();
      this.recomputeBeams();
      this.renderToolDock();
      this.dom.undoBtn.disabled = this.undoStack.length === 0;
    }

    clearPlacedOptics() {
      if (this.batchWon) return;
      let changed = false;
      this.pushUndoSnapshot();
      for (let y = 0; y < GRID_ROWS; y++) {
        for (let x = 0; x < GRID_COLS; x++) {
          const c = this.grid[y][x];
          if (c && !c.locked && TOOL_MAP[c.kind]) {
            this.inventory[c.kind] = (this.inventory[c.kind] || 0) + 1;
            this.grid[y][x] = null;
            changed = true;
          }
        }
      }
      if (!changed) {
        this.undoStack.pop();
        return;
      }
      this.audio.playRemove();
      this.recomputeBeams();
      this.renderToolDock();
      this.dom.undoBtn.disabled = this.undoStack.length === 0;
    }

    rotateCell(x, y) {
      const cell = this.grid[y][x];
      if (!cell || cell.locked || !TOOL_MAP[cell.kind]) return false;
      this.pushUndoSnapshot();
      const maxO = TOOL_MAP[cell.kind].maxOrient;
      cell.orient = (cell.orient + 1) % maxO;
      this.toolOrientation[cell.kind] = cell.orient;
      this.audio.playRotate();
      this.recomputeBeams();
      return true;
    }

    removeCell(x, y) {
      const cell = this.grid[y][x];
      if (!cell || cell.locked || !TOOL_MAP[cell.kind]) return false;
      this.pushUndoSnapshot();
      this.inventory[cell.kind] = (this.inventory[cell.kind] || 0) + 1;
      this.grid[y][x] = null;
      this.audio.playRemove();
      this.recomputeBeams();
      this.renderToolDock();
      this.dom.undoBtn.disabled = this.undoStack.length === 0;
      return true;
    }

    placeTool(x, y, kind, orient) {
      if (this.grid[y][x] !== null) return false;
      if ((this.inventory[kind] || 0) <= 0) return false;
      this.pushUndoSnapshot();
      this.inventory[kind] -= 1;
      this.grid[y][x] = { kind, orient, locked: false };
      this.selectedCell = { x, y };
      this.audio.playPlace();
      const center = this.renderer.cellCenter(x, y);
      this.particles.burst(center.x, center.y, "#f0c987", 8, 45);
      this.recomputeBeams();
      this.renderToolDock();
      this.dom.undoBtn.disabled = this.undoStack.length === 0;
      return true;
    }

    // =========================================================================
    // 9. INPUT HANDLING (MOUSE, TOUCH, DRAG, KEYBOARD)
    // =========================================================================
    bindEvents() {
      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      this.canvas.addEventListener("pointerdown", (e) => {
        if (this.batchWon) return;
        const cellPos = this.renderer.screenToCell(e.clientX, e.clientY);

        // Right click immediately removes player-placed optic
        if (e.button === 2) {
          if (cellPos) this.removeCell(cellPos.x, cellPos.y);
          return;
        }

        const pointer = this.renderer.clientToCanvas(e.clientX, e.clientY);
        const pointerX = pointer.x;
        const pointerY = pointer.y;
        const controlNode = this.particleBeams.hitTestNode(pointerX, pointerY);
        if (controlNode !== -1) {
          if (!this.beamActivated) {
            this.audio.playBeamActivation();
            this.beamActivated = true;
          }
          this.selectControlNode(controlNode);
          const node = this.particleBeams.nodes[controlNode];
          this.controlNodeDrag = {
            index: controlNode,
            offsetX: node.x - pointerX,
            offsetY: node.y - pointerY
          };
          this.canvas.style.cursor = "grabbing";
          this.canvas.focus({ preventScroll: true });
          this.canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (!cellPos) return;

        const existing = this.grid[cellPos.y][cellPos.x];
        this.selectedCell = { ...cellPos };

        if (existing && !existing.locked && TOOL_MAP[existing.kind]) {
          if (this.removeMode) {
            this.removeCell(cellPos.x, cellPos.y);
            return;
          }
          // Begin potential drag (or click-to-rotate on pointerup)
          const rect = this.canvas.getBoundingClientRect();
          this.dragState = {
            active: false,
            fromX: cellPos.x,
            fromY: cellPos.y,
            startX: e.clientX,
            startY: e.clientY,
            pointerX: e.clientX - rect.left,
            pointerY: e.clientY - rect.top,
            kind: existing.kind,
            orient: existing.orient
          };
          this.canvas.setPointerCapture(e.pointerId);
        } else if (!existing && !this.removeMode && this.selectedTool) {
          this.placeTool(
            cellPos.x,
            cellPos.y,
            this.selectedTool,
            this.toolOrientation[this.selectedTool] || 0
          );
        } else {
          this.updateInspector();
        }
      });

      this.canvas.addEventListener("pointermove", (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const pointer = this.renderer.clientToCanvas(e.clientX, e.clientY);
        this.hoverCell = this.renderer.screenToCell(e.clientX, e.clientY);

        if (this.controlNodeDrag !== null) {
          this.canvas.style.cursor = "grabbing";
          const previousNode = this.particleBeams.nodes[this.controlNodeDrag.index];
          this.particleBeams.moveNodeTo(
            this.controlNodeDrag.index,
            pointer.x + this.controlNodeDrag.offsetX,
            pointer.y + this.controlNodeDrag.offsetY
          );
          const movedNode = this.particleBeams.nodes[this.controlNodeDrag.index];
          if (
            Math.hypot(movedNode.x - previousNode.x, movedNode.y - previousNode.y) > 1 &&
            this.time - this.lastMoveSfxTime >= 0.16
          ) {
            this.audio.playCollimatorMove();
            this.lastMoveSfxTime = this.time;
          }
          this.updateAlignmentUI();
          this.updateTutorialFromBeam();
          this.updateInspector();
          return;
        }
        this.canvas.style.cursor =
          this.particleBeams.hitTestNode(pointer.x, pointer.y) !== -1
            ? "grab"
            : "crosshair";

        if (this.dragState) {
          const dist = Math.hypot(e.clientX - this.dragState.startX, e.clientY - this.dragState.startY);
          if (dist > 8) {
            this.dragState.active = true;
          }
          this.dragState.pointerX = e.clientX - rect.left;
          this.dragState.pointerY = e.clientY - rect.top;
        }
        this.updateInspector();
      });

      this.canvas.addEventListener("pointerup", (e) => {
        if (this.controlNodeDrag !== null) {
          this.controlNodeDrag = null;
          this.canvas.style.cursor = "grab";
          return;
        }
        if (!this.dragState) return;
        const drag = this.dragState;
        this.dragState = null;

        if (!drag.active) {
          // Was a clean click -> rotate optic
          this.rotateCell(drag.fromX, drag.fromY);
          return;
        }

        const dropPos = this.renderer.screenToCell(e.clientX, e.clientY);
        if (dropPos && this.grid[dropPos.y][dropPos.x] === null) {
          this.pushUndoSnapshot();
          this.grid[drag.fromY][drag.fromX] = null;
          this.grid[dropPos.y][dropPos.x] = {
            kind: drag.kind,
            orient: drag.orient,
            locked: false
          };
          this.selectedCell = { ...dropPos };
          this.audio.playPlace();
          this.recomputeBeams();
        }
      });

      this.canvas.addEventListener("pointercancel", () => {
        this.controlNodeDrag = null;
        this.dragState = null;
        this.canvas.style.cursor = "crosshair";
      });

      this.canvas.addEventListener("pointerleave", () => {
        this.hoverCell = null;
        if (this.controlNodeDrag === null) this.canvas.style.cursor = "crosshair";
        this.updateInspector();
      });

      // Keyboard shortcuts
      window.addEventListener("keydown", (e) => {
        if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
        const k = e.key.toLowerCase();

        if (document.activeElement === this.canvas && ["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(k)) {
          this.controlNodeKeys.add(k);
          e.preventDefault();
        } else if (document.activeElement === this.canvas && (k === "[" || k === "]")) {
          this.selectControlNode(k === "[" ? 0 : 1);
          e.preventDefault();
        } else if (k === "1" || k === "2" || k === "3" || k === "4") {
          const idx = Number(k) - 1;
          if (TOOL_TYPES[idx]) {
            this.selectTool(TOOL_TYPES[idx].type);
          }
        } else if (k === "r") {
          this.handleRotateShortcut();
        } else if (k === "x" || k === "backspace" || k === "delete") {
          this.toggleRemoveMode();
        } else if (k === "z") {
          this.undo();
        } else if (k === "m") {
          this.audio.toggleMute();
          this.updateMuteUI();
          this.updateSoundSettingsUI();
        } else if (k === "escape") {
          this.dom.folioModal.classList.add("hidden");
          this.dom.codexModal.classList.add("hidden");
          this.dom.soundModal.classList.add("hidden");
          this.removeMode = false;
          this.renderToolDock();
        }
      });

      window.addEventListener("keyup", (e) => {
        this.controlNodeKeys.delete(e.key.toLowerCase());
      });
      window.addEventListener("blur", () => this.controlNodeKeys.clear());
      this.canvas.addEventListener("blur", () => this.controlNodeKeys.clear());

      // Header & Modal Buttons
      this.dom.menuBtn.addEventListener("click", () => this.showMainMenu());
      this.dom.prevLevelBtn.addEventListener("click", () => this.loadLevel(this.levelIndex - 1));
      this.dom.nextLevelBtn.addEventListener("click", () => this.loadLevel(this.levelIndex + 1));
      this.dom.undoBtn.addEventListener("click", () => this.undo());
      this.dom.clearBtn.addEventListener("click", () => this.clearPlacedOptics());
      this.dom.resetBtn.addEventListener("click", () => this.loadLevel(this.levelIndex));

      this.dom.muteBtn.addEventListener("click", () => {
        this.audio.toggleMute();
        this.updateMuteUI();
        this.updateSoundSettingsUI();
      });

      this.dom.rotateToolBtn.addEventListener("click", () => this.handleRotateShortcut());
      this.dom.eraseToolBtn.addEventListener("click", () => this.toggleRemoveMode());

      // Main Menu Buttons
      this.dom.menuPlayBtn.addEventListener("click", () => {
        this.hideMainMenu();
        this.audio.ensureContext();
        this.audio.playMenuConfirm();
      });
      this.dom.menuLevelsBtn.addEventListener("click", () => {
        this.audio.playMenuConfirm();
        this.openFolioModal();
      });
      this.dom.menuHowToBtn.addEventListener("click", () => {
        this.audio.playMenuConfirm();
        this.dom.codexModal.classList.remove("hidden");
      });
      this.dom.menuSoundBtn.addEventListener("click", () => {
        this.audio.playMenuConfirm();
        this.openSoundModal();
      });
      this.dom.menuExitBtn.addEventListener("click", () => this.exitStudio());
      this.dom.reopenMenuBtn.addEventListener("click", () => {
        this.dom.exitScreen.classList.add("hidden");
        this.dom.menuCard.classList.remove("hidden");
        this.audio.playMenuConfirm();
      });

      // Menu button hover audio feedback
      document.querySelectorAll(".menu-btn").forEach((btn) => {
        btn.addEventListener("mouseenter", () => this.audio.playHover());
      });

      // Sound Settings Modal controls
      this.dom.closeSoundBtn.addEventListener("click", () => this.dom.soundModal.classList.add("hidden"));
      this.dom.closeSoundDoneBtn.addEventListener("click", () => this.dom.soundModal.classList.add("hidden"));
      this.dom.soundToggleBtn.addEventListener("click", () => {
        this.audio.toggleMute();
        this.updateMuteUI();
        this.updateSoundSettingsUI();
        if (!this.audio.muted) this.audio.playMenuConfirm();
      });
      this.dom.sfxVolumeRange.addEventListener("input", (e) => {
        const pct = Number(e.target.value);
        this.audio.setVolume(pct / 100);
        this.updateSoundSettingsUI();
      });
      this.dom.hoverSoundToggleBtn.addEventListener("click", () => {
        this.audio.toggleHoverSfx();
        this.updateSoundSettingsUI();
        this.audio.playRotate();
      });
      this.dom.testSoundBtn.addEventListener("click", () => {
        this.audio.ensureContext();
        this.audio.playVesselLocked();
      });

      this.dom.folioBtn.addEventListener("click", () => this.openFolioModal());
      this.dom.closeFolioBtn.addEventListener("click", () => this.dom.folioModal.classList.add("hidden"));

      this.dom.codexBtn.addEventListener("click", () => this.dom.codexModal.classList.remove("hidden"));
      this.dom.closeCodexBtn.addEventListener("click", () => this.dom.codexModal.classList.add("hidden"));
      this.dom.codexDoneBtn.addEventListener("click", () => this.dom.codexModal.classList.add("hidden"));

      this.dom.replayBatchBtn.addEventListener("click", () => this.loadLevel(this.levelIndex));
      this.dom.retryFailedLevelBtn.addEventListener("click", () => this.loadLevel(this.levelIndex));
      this.dom.failureMenuBtn.addEventListener("click", () => {
        this.dom.failureOverlay.classList.add("hidden");
        this.showMainMenu();
      });
      this.dom.victoryMenuBtn.addEventListener("click", () => {
        this.dom.victoryOverlay.classList.add("hidden");
        this.showMainMenu();
      });
      this.dom.nextBatchBtn.addEventListener("click", () => {
        if (this.levelIndex < LEVELS.length - 1) {
          this.loadLevel(this.levelIndex + 1);
        } else {
          this.openFolioModal();
        }
      });
      this.dom.skipTutorialBtn.addEventListener("click", () => {
        this.tutorialActive = false;
        this.updateTutorialUI();
      });
    }

    handleRotateShortcut() {
      const target = this.hoverCell || this.selectedCell;
      if (target && this.rotateCell(target.x, target.y)) {
        return;
      }
      // Otherwise rotate placement preview orientation
      if (this.selectedTool && TOOL_MAP[this.selectedTool]) {
        const maxO = TOOL_MAP[this.selectedTool].maxOrient;
        this.toolOrientation[this.selectedTool] = ((this.toolOrientation[this.selectedTool] || 0) + 1) % maxO;
        this.audio.playRotate();
      }
    }

    updateAlignmentUI() {
      if (!this.dom || !this.particleBeams.alignment) return;
      const alignment = this.particleBeams.alignment;
      const statusClass = alignment.label === "Perfect Alignment"
        ? "perfect"
        : alignment.label === "Good Alignment"
          ? "good"
          : "poor";
      this.dom.alignmentStatus.textContent = alignment.label;
      this.dom.alignmentStatus.className = `alignment-status ${statusClass}`;
      this.dom.alignmentAccuracy.textContent = `${alignment.accuracy}%`;
      this.dom.alignmentMeter.setAttribute("aria-valuenow", String(alignment.accuracy));
      this.dom.alignmentMeterFill.style.width = `${alignment.accuracy}%`;
      const crackStatus = alignment.crackHits
        ? `Thermal damage: ${alignment.crackHits} ray${alignment.crackHits === 1 ? "" : "s"} · ${alignment.stability}% stability`
        : alignment.crackWarning
          ? "Crack warning · move clear"
          : null;
      const apertureStatus = this.isAlignmentSuccessful(alignment)
        ? this.firingActive
          ? `Firing beam · ${Math.max(0, APERTURE_FIRING_DURATION - this.firingElapsed).toFixed(1)}s remaining`
          : "Aperture clear"
        : alignment.passesAperture
          ? "Aperture fit, but alignment is too poor"
          : "Aperture missed";
      this.dom.alignmentDetails.textContent =
        `${this.particleBeams.rays.length} parallel rays · ` +
        `${alignment.raysThrough}/${alignment.rayCount} through aperture · ` +
        `${alignment.parallelismError.toFixed(2)}° spread · ` +
        `${alignment.angle.toFixed(1)}° off-axis · ` +
        `${alignment.beamWidth.toFixed(0)} / ${alignment.apertureHeight.toFixed(0)} px · ` +
        `${crackStatus || (alignment.obstacleCollisions
          ? `${alignment.obstacleCollisions} kiln obstacle hit${alignment.obstacleCollisions === 1 ? "" : "s"}`
          : apertureStatus)}`;
    }

    isAlignmentSuccessful(alignment) {
      return alignment.passesAperture && alignment.accuracy >= 55;
    }

    updatePressureTimerUI() {
      const timer = this.dom.pressureTimer;
      const limit = LEVELS[this.levelIndex].timeLimit;
      const active = Number.isFinite(limit);
      timer.classList.toggle("hidden", !active);
      if (!active) {
        this.lastPressureTime = null;
        return;
      }
      const remaining = Math.max(0, Math.ceil(limit - this.batchElapsed));
      timer.classList.toggle("timer-urgent", remaining <= 10);
      if (remaining !== this.lastPressureTime) {
        timer.textContent = `FIRING ${formatTime(remaining)}`;
        timer.setAttribute("aria-label", `Time remaining: ${remaining} seconds`);
        this.lastPressureTime = remaining;
      }
    }

    updateTutorialUI() {
      const guide = this.dom.tutorialGuide;
      if (!guide) return;
      const stepContent = [
        {
          count: "STEP 1 OF 3",
          title: "Select a collimator node",
          text: "Click or drag node A or B to select it. The selected node will glow."
        },
        {
          count: "STEP 2 OF 3",
          title: "Narrow the beam",
          text: "Drag the selected node toward the other one. Bringing them closer narrows the beam."
        },
        {
          count: "STEP 3 OF 3",
          title: "Aim through the aperture",
          text: "Move the nodes together up or down to center the narrowed beam in the target opening."
        },
        {
          count: "GUIDE COMPLETE",
          title: "Beam aligned!",
          text: "The parallel beam passed cleanly through the aperture."
        }
      ];
      const visible = this.tutorialActive && this.levelIndex === 0 && this.tutorialStep >= 0;
      guide.classList.toggle("hidden", !visible);
      if (!visible) return;
      const content = stepContent[Math.min(this.tutorialStep, stepContent.length - 1)];
      this.dom.tutorialStepCount.textContent = content.count;
      this.dom.tutorialGuideTitle.textContent = content.title;
      this.dom.tutorialGuideText.textContent = content.text;
      this.dom.tutorialProgressFill.style.width = `${Math.min(100, this.tutorialStep / 3 * 100)}%`;
      this.dom.skipTutorialBtn.classList.toggle("hidden", this.tutorialStep === 3);
    }

    advanceTutorial(step) {
      if (!this.tutorialActive || step <= this.tutorialStep) return;
      this.tutorialStep = Math.min(3, step);
      this.updateTutorialUI();
    }

    updateTutorialFromBeam() {
      if (!this.tutorialActive || this.tutorialStep < 1) return;
      const alignment = this.particleBeams.alignment;
      if (this.isAlignmentSuccessful(alignment)) {
        this.advanceTutorial(3);
      } else if (alignment.beamWidth <= alignment.apertureHeight * 1.5) {
        this.advanceTutorial(2);
      }
    }

    selectControlNode(index) {
      this.selectedControlNode = index;
      if (this.tutorialStep === 0) this.advanceTutorial(1);
    }

    selectTool(type) {
      this.removeMode = false;
      this.selectedTool = type;
      this.renderToolDock();
    }

    toggleRemoveMode() {
      this.removeMode = !this.removeMode;
      this.renderToolDock();
    }

    updateControlNodeKeyboard(dt) {
      if (
        this.batchWon ||
        !this.dom.mainMenuOverlay.classList.contains("hidden") ||
        document.activeElement !== this.canvas ||
        this.controlNodeKeys.size === 0
      ) return;
      const dx =
        Number(this.controlNodeKeys.has("arrowright") || this.controlNodeKeys.has("d")) -
        Number(this.controlNodeKeys.has("arrowleft") || this.controlNodeKeys.has("a"));
      const dy =
        Number(this.controlNodeKeys.has("arrowdown") || this.controlNodeKeys.has("s")) -
        Number(this.controlNodeKeys.has("arrowup") || this.controlNodeKeys.has("w"));
      if (dx === 0 && dy === 0) return;
      const distance = 220 * dt / Math.hypot(dx, dy);
      this.particleBeams.moveNodeBy(
        this.selectedControlNode,
        dx * distance,
        dy * distance
      );
      if (this.time - this.lastMoveSfxTime >= 0.22) {
        this.audio.playCollimatorMove();
        this.lastMoveSfxTime = this.time;
      }
      this.updateAlignmentUI();
      this.updateTutorialFromBeam();
    }

    // =========================================================================
    // 10. SIMULATION LOOP & VITRIFICATION
    // =========================================================================
    loop(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;
      this.time += dt;
      this.updateControlNodeKeyboard(dt);

      if (!this.batchWon && this.dom.mainMenuOverlay.classList.contains("hidden")) {
        this.batchElapsed += dt;
      }

      const level = LEVELS[this.levelIndex];
      const gameActive = !this.batchWon && this.dom.mainMenuOverlay.classList.contains("hidden");
      if (gameActive) {
        this.particleBeams.updateThermalCracks(
          dt,
          this.batchElapsed,
          Boolean(level.highPressure)
        );
        const crackWarningActive = Boolean(this.particleBeams.thermalCrackWarning);
        if (
          crackWarningActive &&
          !this.crackWarningActive &&
          this.time - this.lastCrackWarningSfxTime >= 1.5
        ) {
          this.audio.playThermalWarning();
          this.lastCrackWarningSfxTime = this.time;
        }
        this.crackWarningActive = crackWarningActive;
        this.renderer.updateFogParticles(
          dt,
          level.timeLimit ? this.batchElapsed / level.timeLimit : 0,
          Boolean(level.highPressure)
        );
      }
      if (level.highPressure) {
        this.alignmentUiElapsed = (this.alignmentUiElapsed || 0) + dt;
        if (this.alignmentUiElapsed >= 0.1) {
          this.alignmentUiElapsed %= 0.1;
          this.updateAlignmentUI();
        }
      }
      const timeLimit = level.timeLimit;
      if (!this.batchWon && Number.isFinite(timeLimit) && this.batchElapsed >= timeLimit) {
        this.onBatchFailed("timeout");
      } else if (
        !this.batchWon &&
        level.highPressure &&
        this.particleBeams.instability >= 100
      ) {
        this.onBatchFailed("instability");
      }
      if (gameActive && !this.batchWon) this.updateVessels(dt);
      this.updatePressureTimerUI();
      this.particles.update(dt);
      this.particleBeams.update(
        dt,
        this.beamResult.segments,
        this.renderer.originX,
        this.renderer.originY,
        this.renderer.cellSize
      );
      this.renderer.render({
        grid: this.grid,
        beamResult: this.beamResult,
        hoverCell: this.hoverCell,
        selectedCell: this.selectedCell,
        dragState: this.dragState,
        selectedTool: this.selectedTool,
        toolOrientation: this.toolOrientation,
        removeMode: this.removeMode,
        selectedControlNode: this.selectedControlNode,
        tutorial: Boolean(LEVELS[this.levelIndex].tutorial),
        tutorialActive: this.tutorialActive,
        tutorialStep: this.tutorialStep,
        highPressure: Boolean(level.highPressure),
        pressure: level.timeLimit
          ? Math.min(1, this.batchElapsed / level.timeLimit)
          : 0,
        time: this.time
      });

      requestAnimationFrame((t) => this.loop(t));
    }

    updateVessels(dt) {
      let vitrifiedCount = 0;
      let needsUiRefresh = false;

      for (const v of this.vessels) {
        const hits = this.beamResult.vesselHits.get(`${v.x},${v.y}`) || [];
        const exactHit = hits.some(
          (h) => h.color === v.targetColor && (!v.requiresCollimated || h.collimated)
        );
        const colorOnlyHit = !exactHit && hits.some((h) => h.color === v.targetColor);
        const wrongHit = !exactHit && !colorOnlyHit && hits.length > 0;

        if (exactHit) {
          v.feedback = v.vitrified ? "vitrified" : "firing";
          if (!v.vitrified) {
            v.vitrification = Math.min(1, v.vitrification + dt * 0.85);
            needsUiRefresh = true;

            // Emit rising molten glaze embers
            if (Math.random() < 0.35) {
              const c = this.renderer.cellCenter(v.x, v.y);
              const ox = OXIDES[v.targetColor];
              this.particles.spawn(
                c.x + (Math.random() - 0.5) * 18,
                c.y + 8,
                (Math.random() - 0.5) * 24,
                -35 - Math.random() * 40,
                ox.hex,
                2.1,
                0.55
              );
            }

            if (v.vitrification >= 1) {
              v.vitrified = true;
              v.feedback = "vitrified";
              const c = this.renderer.cellCenter(v.x, v.y);
              this.particles.burst(c.x, c.y, OXIDES[v.targetColor].hex, 24, 95);
              this.audio.playVesselLocked();
            }
          }
        } else {
          // Cool down smoothly if beam is interrupted before finishing
          if (!v.vitrified && v.vitrification > 0) {
            v.vitrification = Math.max(0, v.vitrification - dt * 0.55);
            needsUiRefresh = true;
          }
          const nextFb = colorOnlyHit ? "needsCollimated" : wrongHit ? "wrongColor" : "idle";
          if (v.feedback !== nextFb) {
            v.feedback = nextFb;
            needsUiRefresh = true;
          }
        }

        if (v.vitrified) vitrifiedCount++;
      }

      if (needsUiRefresh) {
        this.updateVesselTelemetry();
      }

      const alignmentReady = this.isAlignmentSuccessful(this.particleBeams.alignment);
      const apertureObjectiveComplete =
        LEVELS[this.levelIndex].objective === "aperture" &&
        alignmentReady;
      const vesselObjectiveComplete =
        this.vessels.length > 0 &&
        vitrifiedCount === this.vessels.length &&
        alignmentReady;
      if (!this.batchWon && apertureObjectiveComplete) {
        if (!this.firingActive) {
          this.firingActive = true;
          this.firingElapsed = 0;
          this.audio.playBeamActivation();
        }
        this.firingElapsed += dt;
        this.updateAlignmentUI();
        if (this.firingElapsed >= APERTURE_FIRING_DURATION) {
          this.onBatchComplete();
        }
      } else {
        const wasFiring = this.firingActive;
        this.firingActive = false;
        this.firingElapsed = 0;
        if (wasFiring) this.updateAlignmentUI();
        if (!this.batchWon && vesselObjectiveComplete) {
          this.onBatchComplete();
        }
      }
    }

    onBatchComplete() {
      this.batchWon = true;
      this.firingActive = false;
      this.advanceTutorial(3);
      this.audio.playAlignmentSuccess();
      this.audio.playVictory();
      const aperture = this.particleBeams.aperture;
      this.particles.burst(aperture.x - 12, aperture.y, "#86ffc0", 44, 125);
      const lvl = LEVELS[this.levelIndex];
      const used = this.getOpticsUsedCount();
      const stars = used <= lvl.par ? 3 : used <= lvl.par + 2 ? 2 : 1;
      const scoreResult = this.calculateLevelScore(
        this.particleBeams.alignment,
        this.batchElapsed,
        lvl
      );
      const newBest = this.saveLevelScore(lvl.id, scoreResult);
      this.saveProgress(lvl.id, stars);

      this.dom.victoryTitle.textContent = `${lvl.title} Complete`;
      this.dom.victoryOptics.textContent = `${used} / ${lvl.par}`;
      this.dom.victoryTime.textContent = formatTime(this.batchElapsed);
      this.dom.victoryScore.textContent = scoreResult.score.toLocaleString();
      this.dom.victoryRating.textContent = scoreResult.rating;
      this.dom.victoryScoreBreakdown.textContent =
        `Accuracy ${scoreResult.accuracyPoints} · Penetration +${scoreResult.penetrationBonus} · ` +
        `Perfect +${scoreResult.perfectBonus} · Time +${scoreResult.timeBonus}` +
        (newBest ? " · NEW PERSONAL BEST" : "");

      const starEls = this.dom.victoryStars.querySelectorAll(".star");
      starEls.forEach((el, idx) => {
        el.classList.toggle("earned", idx < stars);
      });

      this.dom.victoryNote.textContent = lvl.tutorial
        ? "Excellent work! You narrowed the parallel beam and guided it cleanly through the target aperture."
        : lvl.objective === "aperture"
          ? `Aperture cleared with ${this.particleBeams.alignment.accuracy}% alignment.`
          : stars === 3
            ? "Flawless optical alignment achieved within master par."
            : stars === 2
              ? "Batch vitrified cleanly. Try fewer optics for 3 stars."
              : "All vessels vitrified! Optimize your beam paths to reach par.";

      this.dom.nextBatchBtn.textContent =
        this.levelIndex < LEVELS.length - 1 ? "Next Batch ▶" : "View Kiln Folio";
      if (lvl.objective === "aperture") {
        this.dom.victoryNote.textContent =
          `${this.dom.victoryNote.textContent} Alignment ${this.particleBeams.alignment.accuracy}% cleared the aperture.`;
      }
      if (this.persistenceWarning) {
        this.dom.victoryNote.textContent += " Score or progress could not be saved in this browser.";
      }

      setTimeout(() => {
        if (this.batchWon) {
          this.dom.victoryOverlay.classList.remove("hidden");
        }
      }, 450);
    }

    onBatchFailed(reason = "timeout") {
      this.batchWon = true;
      this.firingActive = false;
      this.firingElapsed = 0;
      this.audio.playFailure();
      const centerX = (this.particleBeams.bounds.leftX + this.particleBeams.bounds.rightX) * 0.5;
      const centerY = (this.particleBeams.bounds.topY + this.particleBeams.bounds.bottomY) * 0.5;
      this.particles.burst(centerX, centerY, "#ff6545", 32, 90);
      if (reason === "instability") {
        this.dom.failureKicker.textContent = "THERMAL INSTABILITY";
        this.dom.failureTitle.textContent = "The beam collapsed";
        this.dom.failureNote.textContent =
          "Thermal cracks overwhelmed the beam stability. Let the cracks pass, then realign and try again.";
      } else {
        this.dom.failureKicker.textContent = "FIRING WINDOW CLOSED";
        this.dom.failureTitle.textContent = "The kiln cooled out";
        this.dom.failureNote.textContent =
          "The beam did not clear the aperture with stable alignment before time ran out.";
      }
      this.dom.failureOverlay.classList.remove("hidden");
    }

    // =========================================================================
    // 11. DOM HUD UPDATES
    // =========================================================================
    updateHeaderUI() {
      const lvl = LEVELS[this.levelIndex];
      this.dom.levelBadge.textContent = `LEVEL ${this.levelIndex + 1} / ${LEVELS.length}`;
      this.dom.levelTitle.textContent = lvl.title;
      const apertureChallenge = lvl.objective === "aperture";
      this.dom.toolDock.classList.toggle("hidden", apertureChallenge);
      this.dom.controlsBanner.classList.toggle("hidden", apertureChallenge);
      this.dom.tutorialControls.classList.toggle("hidden", !apertureChallenge);
      this.dom.vesselPanel.classList.toggle("hidden", apertureChallenge);
      this.dom.chemistryPanel.classList.toggle("hidden", apertureChallenge);
      this.dom.prevLevelBtn.disabled = this.levelIndex === 0;
      this.dom.nextLevelBtn.disabled = !this.isLevelUnlocked(this.levelIndex + 1);
      this.dom.undoBtn.disabled = this.undoStack.length === 0;
      this.updateOpticsCountUI();
    }

    updateOpticsCountUI() {
      const lvl = LEVELS[this.levelIndex];
      const used = this.getOpticsUsedCount();
      this.dom.opticsUsedVal.textContent = String(used);
      this.dom.opticsParVal.textContent = String(lvl.par);
      this.dom.opticsUsedVal.classList.toggle("over-par", used > lvl.par);
    }

    updateMuteUI() {
      this.dom.muteBtn.textContent = this.audio.muted ? "🔇" : "🔊";
      this.dom.muteBtn.setAttribute("aria-pressed", String(!this.audio.muted));
      this.dom.muteBtn.title = this.audio.muted ? "Turn sound on" : "Turn sound off";
    }

    renderToolDock() {
      const container = this.dom.toolButtons;
      container.innerHTML = "";

      for (const tool of TOOL_TYPES) {
        const count = this.inventory[tool.type] || 0;
        const initCount = this.initialInventory[tool.type] || 0;
        const btn = document.createElement("button");
        btn.className = "tool-btn";
        if (!this.removeMode && this.selectedTool === tool.type) {
          btn.classList.add("active");
        }
        btn.disabled = count === 0 && initCount === 0;
        btn.title = `${tool.desc} [Shortcut ${tool.key}]`;

        btn.innerHTML = `
          <div class="tool-icon-box">${this.getToolSvgIcon(tool.type)}</div>
          <div class="tool-meta">
            <span class="tool-name">${tool.name} <kbd>${tool.key}</kbd></span>
            <span class="tool-sub">${tool.sub}</span>
          </div>
          <span class="tool-count ${count === 0 ? "empty" : ""}">${count}</span>
        `;

        btn.addEventListener("click", () => this.selectTool(tool.type));
        container.appendChild(btn);
      }

      this.dom.eraseToolBtn.classList.toggle("active", this.removeMode);
    }

    getToolSvgIcon(type) {
      if (type === "mirror") {
        return `<svg viewBox="0 0 28 28" width="22" height="22">
          <line x1="6" y1="22" x2="22" y2="6" stroke="#b88746" stroke-width="4" stroke-linecap="round"/>
          <line x1="6" y1="21" x2="21" y2="6" stroke="#dff6ff" stroke-width="2" stroke-linecap="round"/>
        </svg>`;
      }
      if (type === "splitter") {
        return `<svg viewBox="0 0 28 28" width="22" height="22">
          <polygon points="14,4 24,14 14,24 4,14" fill="rgba(127,225,255,0.18)" stroke="#7fe1ff" stroke-width="1.5"/>
          <line x1="7" y1="21" x2="21" y2="7" stroke="#ffffff" stroke-width="2" stroke-dasharray="3 2"/>
        </svg>`;
      }
      if (type === "collimator") {
        return `<svg viewBox="0 0 28 28" width="22" height="22">
          <rect x="6" y="4" width="16" height="4" rx="1.5" fill="#c89752"/>
          <rect x="6" y="20" width="16" height="4" rx="1.5" fill="#c89752"/>
          <ellipse cx="11" cy="14" rx="2.5" ry="6" fill="rgba(255,235,170,0.6)" stroke="#ffe6a3"/>
          <ellipse cx="17" cy="14" rx="2.5" ry="6" fill="rgba(255,235,170,0.6)" stroke="#ffe6a3"/>
        </svg>`;
      }
      return `<svg viewBox="0 0 28 28" width="22" height="22">
        <polygon points="14,4 23,9 23,19 14,24 5,19 5,9" fill="#261b17" stroke="#c89752" stroke-width="1.6"/>
        <circle cx="14" cy="14" r="4" fill="#34eb89"/>
      </svg>`;
    }

    updateVesselTelemetry() {
      const container = this.dom.vesselList;
      container.innerHTML = "";
      let doneCount = 0;

      for (const v of this.vessels) {
        if (v.vitrified) doneCount++;
        const ox = OXIDES[v.targetColor] || OXIDES[1];
        const pct = Math.round(v.vitrification * 100);
        const item = document.createElement("div");
        item.className = `vessel-item ${v.vitrified ? "vitrified" : ""}`;

        let statusHtml = `<span>Unfired Bisque</span><span>${pct}%</span>`;
        if (v.vitrified) {
          statusHtml = `<span class="done">Vitrified Seal Locked</span><span>100%</span>`;
        } else if (v.feedback === "firing") {
          statusHtml = `<span style="color:${ox.hex}">Vitrifying (${ox.temp})...</span><span>${pct}%</span>`;
        } else if (v.feedback === "needsCollimated") {
          statusHtml = `<span class="warn">Needs Collimator Lens</span><span>${pct}%</span>`;
        } else if (v.feedback === "wrongColor") {
          statusHtml = `<span class="warn">Incorrect Oxide Beam</span><span>${pct}%</span>`;
        }

        const dotHtml = ox.bits
          .map((b) => `<span class="swatch ${OXIDES[b].name.toLowerCase()}" style="width:8px;height:8px"></span>`)
          .join("");

        item.innerHTML = `
          <div class="vessel-top">
            <div class="vessel-name-wrap">
              <span class="swatch ${ox.name.toLowerCase()}"></span>
              <span>${VESSEL_NAMES[v.shape] || "Vessel"}</span>
            </div>
            <div class="glaze-tag">
              ${dotHtml}
              <span>${ox.name}</span>
              ${v.requiresCollimated ? `<span class="fire-badge">◆ HIGH-FIRE</span>` : ""}
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%; background:${ox.hex};"></div>
          </div>
          <div class="vessel-status-line">${statusHtml}</div>
        `;
        container.appendChild(item);
      }

      this.dom.batchProgressPill.textContent = `${doneCount} / ${this.vessels.length} Fired`;
    }

    updateInspector() {
      const target = this.hoverCell || this.selectedCell;
      const lvl = LEVELS[this.levelIndex];
      if (!target) {
        this.dom.inspectorCoord.textContent = "--";
        this.dom.inspectorBody.innerHTML = `<p class="muted-hint">${lvl.subtitle}</p>`;
        return;
      }

      this.dom.inspectorCoord.textContent = `(${target.x}, ${target.y})`;
      const cell = this.grid[target.y][target.x];
      if (!cell) {
        if (lvl.tutorial) {
          this.dom.inspectorBody.innerHTML =
            `<strong>Beam Basics</strong><br/>` +
            `Drag nodes A and B closer together to narrow the beam. ` +
            `Keep the whole beam inside the target aperture to complete the firing.`;
          return;
        }
        const toolName = TOOL_MAP[this.selectedTool]?.name || "Optic";
        this.dom.inspectorBody.innerHTML = `
          <strong>Empty Kiln Tile</strong><br/>
          Click to place <strong>${toolName}</strong> (${this.inventory[this.selectedTool] || 0} left in tray).
        `;
        return;
      }

      if (cell.kind === "brick") {
        this.dom.inspectorBody.innerHTML = `<strong>Refractory Brick</strong><br/>Solid kiln masonry. Blocks all thermal beams.`;
      } else if (cell.kind === "emitter") {
        const ox = OXIDES[cell.color];
        this.dom.inspectorBody.innerHTML = `
          <strong>${ox.name} Kiln Nozzle</strong><br/>
          Firing <strong>${ox.name}</strong> beam <strong>${DIR_NAMES[cell.orient]}</strong>.
        `;
      } else if (cell.kind === "vessel") {
        const ox = OXIDES[cell.targetColor];
        const req = cell.requiresCollimated ? "Requires <strong>Collimated High-Fire</strong> beam." : "Accepts standard or collimated beam.";
        this.dom.inspectorBody.innerHTML = `
          <strong>${VESSEL_NAMES[cell.shape]}</strong> — Target: <strong>${ox.name}</strong><br/>
          ${req}
        `;
      } else if (TOOL_MAP[cell.kind]) {
        const t = TOOL_MAP[cell.kind];
        const lockNote = cell.locked ? "<em>(Bolted to kiln floor)</em>" : "Click to rotate · Right-click to remove · Drag to move.";
        this.dom.inspectorBody.innerHTML = `
          <strong>${t.name}</strong> ${lockNote}<br/>
          ${t.desc}
        `;
      }
    }

    showMainMenu() {
      this.dom.exitScreen.classList.add("hidden");
      this.dom.menuCard.classList.remove("hidden");
      this.updateMenuSummary();
      this.updateSoundSettingsUI();
      this.dom.mainMenuOverlay.classList.remove("hidden");
      this.audio.playMenuConfirm();
    }

    hideMainMenu() {
      this.dom.mainMenuOverlay.classList.add("hidden");
    }

    openSoundModal() {
      this.updateSoundSettingsUI();
      this.dom.soundModal.classList.remove("hidden");
    }

    updateSoundSettingsUI() {
      const pct = Math.round(this.audio.volume * 100);
      this.dom.sfxVolumeRange.value = String(pct);
      this.dom.sfxVolumeVal.textContent = `${pct}%`;

      const audioOn = !this.audio.muted;
      this.dom.soundToggleBtn.textContent = audioOn ? "ON" : "MUTED";
      this.dom.soundToggleBtn.classList.toggle("on", audioOn);

      this.dom.hoverSoundToggleBtn.textContent = this.audio.hoverSfx ? "ON" : "OFF";
      this.dom.hoverSoundToggleBtn.classList.toggle("on", this.audio.hoverSfx);

      this.dom.menuSoundSub.textContent = audioOn ? `Audio Active · ${pct}%` : "Audio Muted";
    }

    updateMenuSummary() {
      const totalStars = LEVELS.reduce((acc, lvl) => acc + (this.progress[lvl.id] || 0), 0);
      const maxStars = LEVELS.length * 3;
      this.dom.menuStarsSummary.textContent = `${totalStars} / ${maxStars} Stars Earned`;
      const curLvl = LEVELS[this.levelIndex];
      this.dom.menuPlaySub.textContent = `Level ${this.levelIndex + 1}: ${curLvl.title}`;
    }

    exitStudio() {
      this.audio.playRemove();
      this.dom.menuCard.classList.add("hidden");
      this.dom.exitScreen.classList.remove("hidden");
      try {
        window.close();
      } catch {
        // Browser tabs not opened via script stay on the graceful Exit screen
      }
    }

    openFolioModal() {
      const grid = this.dom.folioGrid;
      grid.innerHTML = "";
      LEVELS.forEach((lvl, idx) => {
        const earned = this.progress[lvl.id] || 0;
        const unlocked = this.isLevelUnlocked(idx);
        const bestScore = this.scoreRecords[lvl.id]?.score;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `folio-item ${idx === this.levelIndex ? "current" : ""} ${unlocked ? "" : "locked"}`;
        btn.disabled = !unlocked;
        btn.setAttribute("aria-label", unlocked
          ? `Level ${idx + 1}: ${lvl.title}${bestScore ? `, best score ${bestScore}` : ""}`
          : `Level ${idx + 1}: ${lvl.title}, locked. Complete the previous level to unlock.`);
        const starsHtml = [1, 2, 3]
          .map((n) => `<span class="${n <= earned ? "on" : ""}">★</span>`)
          .join("");

        btn.innerHTML = `
          <div>
            <div class="folio-item-num">BATCH ${ROMAN_NUMERALS[idx] || lvl.id} · PAR ${lvl.par}</div>
            <div class="folio-item-name">${lvl.title}</div>
            <div class="folio-item-sub">${unlocked
              ? bestScore
                ? `Best score ${bestScore.toLocaleString()}`
                : lvl.objective === "aperture"
                  ? "Beam aperture challenge"
                  : `${lvl.vessels.length} Vessel${lvl.vessels.length === 1 ? "" : "s"}`
              : "Locked · Complete the previous level"}</div>
          </div>
          <div class="folio-item-results">
            ${unlocked ? `<span class="folio-stars">${starsHtml}</span>` : '<span class="folio-lock" aria-hidden="true">🔒</span>'}
          </div>
        `;
        btn.addEventListener("click", () => {
          if (!this.isLevelUnlocked(idx)) return;
          this.dom.folioModal.classList.add("hidden");
          this.hideMainMenu();
          this.loadLevel(idx);
          this.updateMenuSummary();
        });
        grid.appendChild(btn);
      });
      this.dom.folioModal.classList.remove("hidden");
    }
  }

  // Boot the Kiln Studio on DOM Ready
  window.addEventListener("DOMContentLoaded", () => {
    window.kilnGame = new KilnGame();
  });
})();
