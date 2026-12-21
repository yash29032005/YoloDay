import { TAG_COLORS } from '../theme';
import type { IntegrationState, Note, TagDef, Task } from '../types';
import { providerKeyFor } from './integrations';
import { tagColorHex } from './tags';

// Knowledge graph model + layout. Pure JS, no deps beyond existing data.

export type GraphNodeType = 'task' | 'meeting' | 'document' | 'note' | 'tag' | 'source';

export const GRAPH_NODE_TYPES: GraphNodeType[] = [
  'task', 'meeting', 'document', 'note', 'tag', 'source',
];

export const RELATION_TYPES = [
  'related', 'belongs-to', 'depends-on', 'references', 'part-of', 'blocks',
] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export interface GraphRelationship {
  id: string;
  fromId: string;
  toId: string;
  type: string;
  createdAt?: string | number;
}

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  title: string;
  /** Canonical provider key (google-calendar, notion, …), when sourced. */
  source?: string;
  color: string;
  degree: number;
  task?: Task;
  note?: Note;
  tagName?: string;
  integration?: IntegrationState;
}

export interface GraphEdge {
  id: string;
  fromId: string;
  toId: string;
  /** RelationType for manual edges; 'tagged' | 'source' for auto edges. */
  type: string;
  manual: boolean;
  relationshipId?: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const TYPE_COLORS: Record<GraphNodeType, string> = {
  task: TAG_COLORS.yellow,
  meeting: TAG_COLORS.green,
  document: TAG_COLORS.blue,
  note: TAG_COLORS.purple,
  tag: TAG_COLORS.gray,
  source: TAG_COLORS.orange,
};

/** Canonical provider for a task source string ('calendar' -> google-calendar). */
export function graphProvider(source: string | undefined): string | undefined {
  if (!source) return undefined;
  return providerKeyFor(source) ?? source.trim().toLowerCase().replace(/\s+/g, '-');
}

function taskType(provider: string | undefined): GraphNodeType {
  if (provider === 'google-calendar') return 'meeting';
  if (provider === 'notion') return 'document';
  return 'task';
}

/** Build nodes/edges from real app data plus manual relationships. */
export function buildGraph(
  tasks: Task[],
  notes: Note[],
  tagDefs: TagDef[],
  integrations: IntegrationState[],
  relationships: GraphRelationship[],
): GraphData {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const addNode = (node: GraphNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  };

  // Seed tasks (updatedAt 0) are placeholders, not user data.
  const realTasks = tasks.filter((task) => task.updatedAt > 0);

  // Tag / project nodes: registry first, then orphan tags carried by tasks.
  for (const def of tagDefs) {
    addNode({
      id: `tag:${def.name}`, type: 'tag', title: def.name,
      color: TAG_COLORS[def.color], degree: 0, tagName: def.name,
    });
  }
  for (const task of realTasks) {
    for (const name of task.tags) {
      addNode({
        id: `tag:${name}`, type: 'tag', title: name,
        color: tagColorHex(name, tagDefs), degree: 0, tagName: name,
      });
    }
  }

  // Source nodes: providers behind tasks, plus connected integrations.
  const providers = new Set<string>();
  for (const task of realTasks) {
    const provider = graphProvider(task.source);
    if (provider) providers.add(provider);
  }
  for (const item of integrations) {
    if (item.connected) providers.add(item.key);
  }
  for (const provider of providers) {
    const integration = integrations.find((item) => item.key === provider);
    addNode({
      id: `source:${provider}`, type: 'source',
      title: integration?.label ?? provider,
      source: provider, color: TYPE_COLORS.source, degree: 0, integration,
    });
  }

  for (const task of realTasks) {
    const provider = graphProvider(task.source);
    const type = taskType(provider);
    const id = `task:${task.id}`;
    addNode({
      id, type, title: task.title.trim() || task.id,
      source: provider, color: TYPE_COLORS[type], degree: 0, task,
    });
    for (const name of task.tags) {
      edges.push({
        id: `auto:tagged:${id}:tag:${name}`,
        fromId: id, toId: `tag:${name}`, type: 'tagged', manual: false,
      });
    }
    if (provider) {
      edges.push({
        id: `auto:source:${id}:source:${provider}`,
        fromId: id, toId: `source:${provider}`, type: 'source', manual: false,
      });
    }
  }

  for (const note of notes) {
    const title = note.title.trim() || note.body.trim().split('\n')[0] || note.id;
    addNode({
      id: `note:${note.id}`, type: 'note', title,
      color: TYPE_COLORS.note, degree: 0, note,
    });
  }

  // Manual edges only render when both ends still exist.
  for (const rel of relationships) {
    if (!nodes.has(rel.fromId) || !nodes.has(rel.toId) || rel.fromId === rel.toId) continue;
    edges.push({
      id: `manual:${rel.id}`, fromId: rel.fromId, toId: rel.toId,
      type: rel.type, manual: true, relationshipId: rel.id,
    });
  }

  for (const edge of edges) {
    const from = nodes.get(edge.fromId);
    const to = nodes.get(edge.toId);
    if (from) from.degree += 1;
    if (to) to.degree += 1;
  }
  return { nodes: [...nodes.values()], edges };
}

/** Node radius grows a little with degree; hubs stay readable, not huge. */
export function nodeRadius(node: GraphNode): number {
  const base = node.type === 'tag' || node.type === 'source' ? 13 : 10;
  return base + Math.min(9, Math.sqrt(node.degree) * 2.4);
}

// --- Relationship API payloads (contract: /api/graph/relationships) ---

export function normalizeRelationship(raw: unknown): GraphRelationship | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = obj.relationship && typeof obj.relationship === 'object'
    ? (obj.relationship as Record<string, unknown>)
    : obj;
  const id = inner.id ?? inner._id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  if (typeof inner.fromId !== 'string' || typeof inner.toId !== 'string') return null;
  return {
    id: String(id),
    fromId: inner.fromId,
    toId: inner.toId,
    type: typeof inner.type === 'string' ? inner.type : 'related',
    createdAt: typeof inner.createdAt === 'string' || typeof inner.createdAt === 'number'
      ? inner.createdAt
      : undefined,
  };
}

export function parseRelationships(data: unknown): GraphRelationship[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).relationships)
      ? ((data as Record<string, unknown>).relationships as unknown[])
      : [];
  return list
    .map(normalizeRelationship)
    .filter((rel): rel is GraphRelationship => rel !== null);
}

// --- Force-directed layout ---

export interface GraphPoint { x: number; y: number }

/** Stable hash so the same graph lays out the same way every open. */
function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash;
}

/**
 * Lightweight force layout: repulsion + edge springs + weak centering,
 * iterated in JS. Previous positions seed the run so data updates and
 * manual drags are not thrown away. World units, origin at graph center.
 */
export function layoutGraph(
  nodes: GraphNode[],
  edges: GraphEdge[],
  previous: Record<string, GraphPoint> = {},
): Record<string, GraphPoint> {
  const n = nodes.length;
  if (n === 0) return {};
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  // Golden-angle spiral seed, jittered by id hash: deterministic, no clumps.
  const spread = 34 * Math.sqrt(n) + 50;
  nodes.forEach((node, i) => {
    const prev = previous[node.id];
    if (prev) {
      xs[i] = prev.x;
      ys[i] = prev.y;
      return;
    }
    const angle = i * 2.399963 + (hashId(node.id) % 100) / 100;
    const radius = spread * Math.sqrt((i + 0.5) / n);
    xs[i] = Math.cos(angle) * radius;
    ys[i] = Math.sin(angle) * radius;
  });
  const links = edges
    .map((edge) => [index.get(edge.fromId), index.get(edge.toId)] as const)
    .filter((pair): pair is readonly [number, number] =>
      pair[0] !== undefined && pair[1] !== undefined);
  const iterations = n > 250 ? 42 : n > 120 ? 62 : 120;
  // Fruchterman-Reingold: ideal edge length k, temperature cools to 0.
  const k = 72;
  const startTemp = spread / 10 + 18;
  for (let step = 0; step < iterations; step += 1) {
    const temp = Math.max(1.5, startTemp * (1 - step / iterations));
    const fxs = new Float64Array(n);
    const fys = new Float64Array(n);
    // Repulsion (all pairs; iteration count shrinks as n grows).
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let dx = xs[i] - xs[j];
        let dy = ys[i] - ys[j];
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashId(nodes[i].id + nodes[j].id) % 10) - 5 || 1;
          dy = (hashId(nodes[j].id + nodes[i].id) % 10) - 5 || 1;
          distSq = dx * dx + dy * dy;
        }
        // (dx/dist) * (k^2/dist) without the sqrt.
        const scale = (k * k) / Math.max(distSq, 36);
        const fx = dx * scale;
        const fy = dy * scale;
        fxs[i] += fx; fys[i] += fy;
        fxs[j] -= fx; fys[j] -= fy;
      }
    }
    // Attraction along edges.
    for (const [a, b] of links) {
      const dx = xs[a] - xs[b];
      const dy = ys[a] - ys[b];
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = (dist * dist) / k;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      fxs[a] -= fx; fys[a] -= fy;
      fxs[b] += fx; fys[b] += fy;
    }
    // Weak centering keeps disconnected nodes from drifting away.
    for (let i = 0; i < n; i += 1) {
      fxs[i] += -xs[i] * 0.5;
      fys[i] += -ys[i] * 0.5;
      const len = Math.hypot(fxs[i], fys[i]) || 1;
      const move = Math.min(len, temp);
      xs[i] += (fxs[i] / len) * move;
      ys[i] += (fys[i] / len) * move;
    }
  }
  const out: Record<string, GraphPoint> = {};
  nodes.forEach((node, i) => {
    out[node.id] = { x: xs[i], y: ys[i] };
  });
  return out;
}
