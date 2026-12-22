// The game-logic workload: ordinary gameplay TypeScript with no engine call, so an arm's time is its language runtime.
// One tick runs eight systems a game writes by hand. Everything is seeded, and `checksum` folds every system's state,
// so two runtimes that disagree on one bit cannot report a comparison. StressLab's `?stress&logic` layer runs a copy
// (threenative-sandbox/stress-lab/src/sim/logicSim.ts); `logic.ts` runs it headless.

export const LOGIC_SYSTEMS = [
  "grid",
  "steering",
  "brains",
  "paths",
  "combat",
  "projectiles",
  "inventory",
  "terrain",
] as const;

interface IVec {
  x: number;
  z: number;
}
interface IEffect {
  kind: string;
  power: number;
  ticks: number;
}
interface IHit {
  source: number;
  target: number;
  amount: number;
  kind: string;
}

const add = (a: IVec, b: IVec): IVec => ({ x: a.x + b.x, z: a.z + b.z });
const sub = (a: IVec, b: IVec): IVec => ({ x: a.x - b.x, z: a.z - b.z });
const scale = (a: IVec, k: number): IVec => ({ x: a.x * k, z: a.z * k });
const lengthOf = (a: IVec): number => Math.sqrt(a.x * a.x + a.z * a.z);
const limit = (a: IVec, most: number): IVec => {
  const size = lengthOf(a);
  return size > most ? scale(a, most / size) : a;
};

class Random {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  below(count: number): number {
    return Math.floor(this.next() * count);
  }
}

export class Agent {
  position: IVec;
  velocity: IVec = { x: 0, z: 0 };
  target = -1;
  health = 100;
  timer = 0;
  brain: Brain;
  effects: IEffect[] = [];
  route: number[] = [];
  kills = 0;
  constructor(
    readonly id: number,
    readonly team: number,
    x: number,
    z: number,
    brain: Brain,
  ) {
    this.position = { x, z };
    this.brain = brain;
  }
}

/** Behaviour states: polymorphic calls that return the next state. */
abstract class Brain {
  constructor(readonly name: string) {}
  abstract enter(agent: Agent): void;
  abstract think(agent: Agent, sim: LogicSim): Brain;
}
class Idle extends Brain {
  constructor() {
    super("idle");
  }
  enter(agent: Agent): void {
    agent.timer = 20 + (agent.id % 30);
    agent.target = -1;
  }
  think(agent: Agent, sim: LogicSim): Brain {
    agent.timer--;
    if (agent.timer > 0) return this;
    return sim.random.next() < 0.6 ? sim.brains.hunt : sim.brains.wander;
  }
}
class Wander extends Brain {
  constructor() {
    super("wander");
  }
  enter(agent: Agent): void {
    agent.timer = 60;
  }
  think(agent: Agent, sim: LogicSim): Brain {
    agent.timer--;
    if (agent.route.length === 0 && agent.timer % 10 === 0) sim.requestRoute(agent);
    return agent.timer <= 0 ? sim.brains.idle : this;
  }
}
class Hunt extends Brain {
  constructor() {
    super("hunt");
  }
  enter(agent: Agent): void {
    agent.timer = 120;
  }
  think(agent: Agent, sim: LogicSim): Brain {
    agent.timer--;
    if (agent.health < 25) return sim.brains.flee;
    if (agent.target < 0 || sim.agents[agent.target].health <= 0)
      agent.target = sim.nearestFoe(agent, 9);
    if (agent.target < 0) return agent.timer <= 0 ? sim.brains.wander : this;
    const gap = lengthOf(sub(sim.agents[agent.target].position, agent.position));
    if (gap < 2.5 && agent.timer % 6 === 0)
      sim.hits.push({
        source: agent.id,
        target: agent.target,
        amount: 4 + (agent.id % 5),
        kind: "blade",
      });
    else if (gap < 9 && agent.timer % 4 === 0) sim.shoot(agent, sim.agents[agent.target]);
    return agent.timer <= 0 ? sim.brains.idle : this;
  }
}
class Flee extends Brain {
  constructor() {
    super("flee");
  }
  enter(agent: Agent): void {
    agent.timer = 90;
  }
  think(agent: Agent, sim: LogicSim): Brain {
    agent.timer--;
    agent.health = Math.min(100, agent.health + 0.5);
    return agent.timer <= 0 ? sim.brains.idle : this;
  }
}

/** A binary min-heap of cell indices, as a hand-written A* carries. */
class OpenList {
  private readonly cells: number[] = [];
  private readonly costs: number[] = [];
  get size(): number {
    return this.cells.length;
  }
  clear(): void {
    this.cells.length = 0;
    this.costs.length = 0;
  }
  push(cell: number, cost: number): void {
    let at = this.cells.length;
    this.cells.push(cell);
    this.costs.push(cost);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.costs[parent] <= cost) break;
      this.cells[at] = this.cells[parent];
      this.costs[at] = this.costs[parent];
      at = parent;
    }
    this.cells[at] = cell;
    this.costs[at] = cost;
  }
  pop(): number {
    const top = this.cells[0];
    const cell = this.cells[this.cells.length - 1];
    const cost = this.costs[this.costs.length - 1];
    this.cells.pop();
    this.costs.pop();
    const count = this.cells.length;
    if (count === 0) return top;
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= count) break;
      if (child + 1 < count && this.costs[child + 1] < this.costs[child]) child++;
      if (this.costs[child] >= cost) break;
      this.cells[at] = this.cells[child];
      this.costs[at] = this.costs[child];
      at = child;
    }
    this.cells[at] = cell;
    this.costs[at] = cost;
    return top;
  }
}

class Projectile {
  constructor(
    readonly owner: number,
    readonly team: number,
    public position: IVec,
    readonly velocity: IVec,
    public life: number,
  ) {}
}

const NAV = 128; // navigation cells per side, one metre each
const HALF = NAV / 2;
const CELL = 4; // spatial hash cell, metres
const COLUMNS = NAV / CELL;
const LOOT = ["iron", "wood", "herb", "gem", "cloth", "coin", "bone", "ember"];
const CHUNK = 96; // terrain samples per side

export class LogicSim {
  readonly random = new Random(90210);
  readonly brains = { idle: new Idle(), wander: new Wander(), hunt: new Hunt(), flee: new Flee() };
  readonly agents: Agent[] = [];
  readonly hits: IHit[] = [];
  private projectiles: Projectile[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly blocked = new Uint8Array(NAV * NAV);
  private readonly cost = new Float64Array(NAV * NAV);
  private readonly from = new Int32Array(NAV * NAV);
  private readonly seen = new Uint32Array(NAV * NAV);
  private readonly open = new OpenList();
  private search = 0;
  private readonly requests: number[] = [];
  private readonly bags = new Map<string, number>();
  private readonly listeners = new Map<string, ((hit: IHit) => void)[]>();
  private readonly heights = new Float32Array(CHUNK * CHUNK);
  private readonly permutation = new Uint8Array(512);
  private quests = 0;
  private burned = 0;
  private ticks = 0;

  constructor(readonly count: number) {
    for (let i = 0; i < NAV * NAV; i++) this.blocked[i] = this.random.next() < 0.18 ? 1 : 0;
    for (let i = 0; i < 256; i++) this.permutation[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = this.random.below(i + 1);
      const held = this.permutation[i];
      this.permutation[i] = this.permutation[j];
      this.permutation[j] = held;
    }
    for (let i = 0; i < 256; i++) this.permutation[i + 256] = this.permutation[i];
    for (let i = 0; i < count; i++) {
      const agent = new Agent(
        i,
        i % 4,
        (this.random.next() - 0.5) * (NAV - 2),
        (this.random.next() - 0.5) * (NAV - 2),
        this.brains.idle,
      );
      agent.brain.enter(agent);
      this.agents.push(agent);
    }
    const on = (kind: string, listener: (hit: IHit) => void): void => {
      const list = this.listeners.get(kind);
      if (list === undefined) this.listeners.set(kind, [listener]);
      else list.push(listener);
    };
    on("blade", (hit) => {
      this.agents[hit.target].effects.push({ kind: "bleed", power: hit.amount * 0.05, ticks: 40 });
    });
    on("arrow", (hit) => {
      this.agents[hit.target].effects.push({ kind: "slow", power: 0.5, ticks: 25 });
    });
    on("arrow", (hit) => {
      if (hit.source % 3 === 0)
        this.agents[hit.target].effects.push({ kind: "burn", power: 0.2, ticks: 30 });
    });
  }

  private cellOf(at: IVec): number {
    const cx = Math.max(0, Math.min(COLUMNS - 1, Math.floor((at.x + HALF) / CELL)));
    const cz = Math.max(0, Math.min(COLUMNS - 1, Math.floor((at.z + HALF) / CELL)));
    return cz * COLUMNS + cx;
  }
  private navOf(at: IVec): number {
    const cx = Math.max(0, Math.min(NAV - 1, Math.floor(at.x + HALF)));
    const cz = Math.max(0, Math.min(NAV - 1, Math.floor(at.z + HALF)));
    return cz * NAV + cx;
  }

  /** Calls `visit` for each living agent in the 3x3 hash cells around `at`. */
  private around(at: IVec, visit: (other: Agent) => void): void {
    const cell = this.cellOf(at);
    const cx = cell % COLUMNS;
    const cz = Math.floor(cell / COLUMNS);
    for (let z = Math.max(0, cz - 1); z <= Math.min(COLUMNS - 1, cz + 1); z++)
      for (let x = Math.max(0, cx - 1); x <= Math.min(COLUMNS - 1, cx + 1); x++) {
        const list = this.cells.get(z * COLUMNS + x);
        if (list === undefined) continue;
        for (const id of list) visit(this.agents[id]);
      }
  }

  nearestFoe(agent: Agent, range: number): number {
    let best = -1;
    let bestGap = range * range;
    this.around(agent.position, (other) => {
      if (other.team === agent.team || other.health <= 0) return;
      const d = sub(other.position, agent.position);
      const gap = d.x * d.x + d.z * d.z;
      if (gap < bestGap) {
        bestGap = gap;
        best = other.id;
      }
    });
    return best;
  }
  shoot(agent: Agent, foe: Agent): void {
    const aim = sub(foe.position, agent.position);
    const size = lengthOf(aim);
    if (size < 0.001) return;
    this.projectiles.push(
      new Projectile(
        agent.id,
        agent.team,
        { x: agent.position.x, z: agent.position.z },
        scale(aim, 0.35 / size),
        60,
      ),
    );
  }
  requestRoute(agent: Agent): void {
    this.requests.push(agent.id);
  }

  /** The systems in tick order. `LOGIC_SYSTEMS[i]` names step `i`. */
  run(system: number): void {
    if (system === 0) this.rebuildGrid();
    else if (system === 1) this.steer();
    else if (system === 2) this.think();
    else if (system === 3) this.findRoutes();
    else if (system === 4) this.fight();
    else if (system === 5) this.fly();
    else if (system === 6) this.trade();
    else this.shapeTerrain();
  }
  tick(): void {
    for (let i = 0; i < LOGIC_SYSTEMS.length; i++) this.run(i);
  }

  private rebuildGrid(): void {
    this.ticks++;
    for (const list of this.cells.values()) list.length = 0;
    for (const agent of this.agents) {
      if (agent.health <= 0) continue;
      const cell = this.cellOf(agent.position);
      const list = this.cells.get(cell);
      if (list === undefined) this.cells.set(cell, [agent.id]);
      else list.push(agent.id);
    }
  }

  /** Flocking with small vector values, the way gameplay code writes it. */
  private steer(): void {
    for (const agent of this.agents) {
      if (agent.health <= 0) continue;
      let apart: IVec = { x: 0, z: 0 };
      let heading: IVec = { x: 0, z: 0 };
      let friends = 0;
      this.around(agent.position, (other) => {
        if (other.id === agent.id) return;
        const away = sub(agent.position, other.position);
        const gap = lengthOf(away);
        if (gap < 1.5 && gap > 0.0001) apart = add(apart, scale(away, (1.5 - gap) / gap));
        if (other.team === agent.team && gap < CELL) {
          heading = add(heading, other.velocity);
          friends++;
        }
      });
      let want = scale(apart, 0.08);
      if (friends > 0)
        want = add(want, scale(sub(scale(heading, 1 / friends), agent.velocity), 0.05));
      if (agent.target >= 0) {
        const chase = sub(this.agents[agent.target].position, agent.position);
        const flee = agent.brain.name === "flee" ? -1 : 1;
        want = add(want, scale(limit(chase, 1), 0.02 * flee));
      } else if (agent.route.length > 0) {
        const cell = agent.route[agent.route.length - 1];
        const goal: IVec = { x: (cell % NAV) - HALF + 0.5, z: Math.floor(cell / NAV) - HALF + 0.5 };
        const step = sub(goal, agent.position);
        if (lengthOf(step) < 0.8) agent.route.pop();
        want = add(want, scale(limit(step, 1), 0.03));
      }
      const slowed = agent.effects.some((effect) => effect.kind === "slow");
      agent.velocity = limit(add(scale(agent.velocity, 0.96), want), slowed ? 0.06 : 0.12);
      const next = add(agent.position, agent.velocity);
      next.x = Math.max(-HALF + 1, Math.min(HALF - 1, next.x));
      next.z = Math.max(-HALF + 1, Math.min(HALF - 1, next.z));
      agent.position = next;
    }
  }

  private think(): void {
    for (const agent of this.agents) {
      if (agent.health <= 0) continue;
      const next = agent.brain.think(agent, this);
      if (next === agent.brain) continue;
      agent.brain = next;
      next.enter(agent);
    }
  }

  /** A* over the navigation grid, at most sixteen searches a tick. */
  private findRoutes(): void {
    for (let served = 0; served < 16; served++) {
      const id = this.requests.pop();
      if (id === undefined) break;
      const agent = this.agents[id];
      const start = this.navOf(agent.position);
      const goal = this.random.below(NAV * NAV);
      if (this.blocked[goal] === 1) continue;
      this.search++;
      const goalX = goal % NAV;
      const goalZ = Math.floor(goal / NAV);
      this.open.clear();
      this.open.push(start, 0);
      this.cost[start] = 0;
      this.seen[start] = this.search;
      this.from[start] = -1;
      let found = false;
      while (this.open.size > 0) {
        const cell = this.open.pop();
        if (cell === goal) {
          found = true;
          break;
        }
        const x = cell % NAV;
        const z = Math.floor(cell / NAV);
        const base = this.cost[cell];
        for (let side = 0; side < 4; side++) {
          const nx = x + (side === 0 ? 1 : side === 1 ? -1 : 0);
          const nz = z + (side === 2 ? 1 : side === 3 ? -1 : 0);
          if (nx < 0 || nz < 0 || nx >= NAV || nz >= NAV) continue;
          const near = nz * NAV + nx;
          if (this.blocked[near] === 1) continue;
          const cost = base + 1;
          if (this.seen[near] === this.search && this.cost[near] <= cost) continue;
          this.seen[near] = this.search;
          this.cost[near] = cost;
          this.from[near] = cell;
          this.open.push(near, cost + Math.abs(goalX - nx) + Math.abs(goalZ - nz));
        }
      }
      agent.route.length = 0;
      if (found) for (let cell = goal; cell >= 0; cell = this.from[cell]) agent.route.push(cell);
    }
    if (this.requests.length > 200) this.requests.length = 200;
  }

  /** Hit events through named listeners, then status effects with filter and reduce. */
  private fight(): void {
    this.hits.sort((a, b) => b.amount - a.amount || a.target - b.target || a.source - b.source);
    for (const hit of this.hits) {
      const target = this.agents[hit.target];
      if (target.health <= 0) continue;
      target.health -= hit.amount;
      const listeners = this.listeners.get(hit.kind);
      if (listeners !== undefined) for (const listener of listeners) listener(hit);
      if (target.health <= 0) {
        this.agents[hit.source].kills++;
        this.drop(target, hit.source);
      }
    }
    this.hits.length = 0;
    for (const agent of this.agents) {
      if (agent.effects.length === 0) continue;
      const drain = agent.effects
        .filter((effect) => effect.kind !== "slow")
        .reduce((sum, effect) => sum + effect.power, 0);
      this.burned += drain;
      if (agent.health > 0) agent.health = Math.max(1, agent.health - drain);
      agent.effects = agent.effects
        .map((effect) => ({ kind: effect.kind, power: effect.power, ticks: effect.ticks - 1 }))
        .filter((effect) => effect.ticks > 0);
    }
    // The fallen return, so the population and the cost of a tick stay level.
    for (const agent of this.agents) {
      if (agent.health > 0) continue;
      agent.health = 100;
      agent.effects = [];
      agent.route = [];
      agent.position = {
        x: (this.random.next() - 0.5) * (NAV - 2),
        z: (this.random.next() - 0.5) * (NAV - 2),
      };
      agent.brain = this.brains.idle;
      agent.brain.enter(agent);
    }
  }
  private drop(fallen: Agent, winner: number): void {
    for (let i = 0; i < 2; i++)
      this.give(winner, LOOT[(fallen.id + i * 3) % LOOT.length], 1 + (fallen.id % 3));
  }
  private give(owner: number, item: string, amount: number): void {
    const key = `${owner}:${item}`;
    this.bags.set(key, (this.bags.get(key) ?? 0) + amount);
  }

  private fly(): void {
    const kept: Projectile[] = [];
    for (const shot of this.projectiles) {
      shot.position = add(shot.position, shot.velocity);
      shot.life--;
      let struck = -1;
      this.around(shot.position, (other) => {
        if (struck >= 0 || other.team === shot.team) return;
        if (lengthOf(sub(other.position, shot.position)) < 0.5) struck = other.id;
      });
      if (struck >= 0)
        this.hits.push({ source: shot.owner, target: struck, amount: 9, kind: "arrow" });
      else if (shot.life > 0) kept.push(shot);
    }
    this.projectiles = kept;
  }

  /** String-keyed bags, crafting and quest text: maps and short strings. */
  private trade(): void {
    for (let i = 0; i < 900; i++) {
      const owner = (this.ticks * 37 + i * 13) % this.count;
      const item = LOOT[(this.ticks + i) % LOOT.length];
      this.give(owner, item, 1);
      const have = this.bags.get(`${owner}:${item}`) ?? 0;
      if (have >= 5) {
        this.bags.set(`${owner}:${item}`, have - 5);
        this.give(owner, "coin", 1);
      }
      const label = `quest_${item}_${owner % 16}`;
      if (label.startsWith("quest_g") && label.endsWith("7")) this.quests++;
      const parts = label.split("_");
      this.quests += parts[1].length + parts.length;
    }
  }

  private noise(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const p = this.permutation;
    const a = p[xi & 255] + (yi & 255);
    const b = p[(xi + 1) & 255] + (yi & 255);
    const low = p[a & 511] + (p[b & 511] - p[a & 511]) * u;
    const high = p[(a + 1) & 511] + (p[(b + 1) & 511] - p[(a + 1) & 511]) * u;
    return (low + (high - low) * v) / 255;
  }
  /** One streamed terrain chunk: five noise octaves and a smoothing pass over a typed array. */
  private shapeTerrain(): void {
    const at = this.ticks * 0.37;
    for (let z = 0; z < CHUNK; z++)
      for (let x = 0; x < CHUNK; x++) {
        let height = 0;
        let weight = 0.5;
        let frequency = 0.05;
        for (let octave = 0; octave < 5; octave++) {
          height += this.noise((x + at) * frequency, (z - at) * frequency + octave * 17) * weight;
          weight *= 0.5;
          frequency *= 2;
        }
        this.heights[z * CHUNK + x] = height + Math.sin(x * 0.2 + at) * 0.05;
      }
    for (let z = 1; z < CHUNK - 1; z++)
      for (let x = 1; x < CHUNK - 1; x++) {
        const i = z * CHUNK + x;
        this.heights[i] =
          (this.heights[i] * 4 +
            this.heights[i - 1] +
            this.heights[i + 1] +
            this.heights[i - CHUNK] +
            this.heights[i + CHUNK]) /
          8;
      }
  }

  /** Every system's state in one number. */
  checksum(): number {
    let sum = this.quests + this.burned + this.search * 3 + this.projectiles.length * 7;
    for (const agent of this.agents)
      sum +=
        agent.position.x * 1.5 +
        agent.position.z * 0.75 +
        agent.health * 0.1 +
        agent.kills * 11 +
        agent.route.length +
        agent.effects.length * 5 +
        agent.brain.name.length;
    let items = 0;
    for (const [key, amount] of this.bags) items += amount * key.length;
    let ground = 0;
    for (let i = 0; i < this.heights.length; i++) ground += this.heights[i] * (1 + (i % 7));
    return sum + items + ground;
  }
}
