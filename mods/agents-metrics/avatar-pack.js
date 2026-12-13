// Pure avatar pack logic — no gpui-* or herdr imports so Node can load it.
// Synced across agent-metrics, agents-metrics, agent-flow.
import { MAYALOKA } from "./mayaloka.js";

const { creatures, transparent, width, height } = MAYALOKA;
const CREATURE_COUNT = creatures.length;

// Find the "agents" block in the layout tree and read its avatars prop.
export function packFromLayout(layoutTree) {
  function find(node) {
    if (node?.id === "agents") return node;
    for (const child of node?.children ?? []) {
      const found = find(child);
      if (found) return found;
    }
    return null;
  }
  const agentsBlock = find(layoutTree);
  const props = agentsBlock?.content?.props ?? {};
  return props.avatars === "mayaloka" ? "mayaloka" : "classic";
}

// Creature for a record: deterministic from the sprite seed.
export function creatureForRecord(record) {
  const s = record?.s ?? 0;
  return creatures[s % CREATURE_COUNT];
}

// Scale, box and integer offsets for a given px. The 12x12 sprite is scaled up to the next whole pixel
// step (sharp, never smaller than Classic's 8*px), and the box grows with it where it has to.
export function scaleAndOffsets(px) {
  const s = Math.ceil((8 * px) / 12);
  const boxW = Math.max(8 * px, 12 * s);
  const boxH = Math.max(9 * px, 12 * s);
  const x = Math.floor((boxW - 12 * s) / 2);
  const y = Math.floor((boxH - 12 * s) / 2);
  return { s, x, y, boxW, boxH };
}

// Resolve animation for a status: creature's own key if present, else idle.
// blocked is special: always uses its marker frame (last frame) at any tick.
export function animationFor(creature, status) {
  if (status === "blocked") return creature.animations.blocked;
  return Object.hasOwn(creature.animations, status) ? creature.animations[status] : creature.animations.idle;
}

// Frame index and opacity for (creature, status, tick).
export function frameAndOpacity(creature, status, tick) {
  const anim = animationFor(creature, status);
  // blocked: always the last frame (marker frame) at any tick
  if (status === "blocked") {
    const frameIndex = anim.frames.at(-1);
    return { frameIndex, opacity: anim.opacity };
  }
  const frames = anim.frames;
  const tpf = anim.ticksPerFrame;
  const frameIndex = frames[Math.floor(tick / tpf) % frames.length];
  return { frameIndex, opacity: anim.opacity };
}

// Convert a 12x12 frame (array of 12 strings) into rows of runs:
// adjacent cells of the same colour merged into {x, w, color}, transparent cells omitted.
export function frameRuns(creature, frameIndex) {
  const frame = creature.frames[frameIndex];
  const palette = creature.palette;
  const runs = [];
  for (let y = 0; y < height; y++) {
    const row = frame[y];
    const rowRuns = [];
    let x = 0;
    while (x < width) {
      const ch = row[x];
      if (ch === transparent) {
        x++;
        continue;
      }
      const color = palette[ch];
      let w = 1;
      while (x + w < width && row[x + w] === ch) w++;
      rowRuns.push({ x, w, color });
      x += w;
    }
    runs.push(rowRuns);
  }
  return runs;
}

// Export the raw pack data for tests that need it.
export { MAYALOKA, creatures };
