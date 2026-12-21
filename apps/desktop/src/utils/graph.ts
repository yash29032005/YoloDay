import {
  TAG_COLORS, defaultTagColor, normalizeProviderId,
  type GraphRelationship, type Note, type TagDef, type Task,
} from '../api';

export type GraphNodeKind =
  | 'task' | 'meeting' | 'document' | 'note' | 'tag' | 'source';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  title: string;
  /** Raw entity id (task/note id, tag name, provider slug). */
  refId: string;
  source?: string;
  date?: string | null;
  time?: string | null;
  tags?: string[];
  done?: boolean;
  pinned?: boolean;
  body?: string;
  color: string;
  degree: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: 'auto' | 'manual';
  label: string;
  relationshipId?: string;
}

export const GRAPH_KIND_LABELS: Record<GraphNodeKind, string> = {
  task: 'Task',
  meeting: 'Meeting',
  document: 'Document',
  note: 'Note',
  tag: 'Tag',
  source: 'Source',
};

const SOURCE_NAMES: Record<string, string> = {
  'google-calendar': 'Google Calendar',
  jira: 'Jira',
  slack: 'Slack',
  notion: 'Notion',
  webhook: 'Webhook',
  confluence: 'Confluence',
  github: 'GitHub',
  outlook: 'Outlook',
};

export const sourceLabel = (provider: string): string =>
  SOURCE_NAMES[provider]
  ?? provider.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

const KIND_COLORS: Record<GraphNodeKind, string> = {
  task: '#F7D774',
  meeting: '#7FB3D5',
  document: '#B8B8B8',
  note: '#8FCB9B',
  tag: '#F7D774',
  source: '#B39DDB',
};

/** Nodes + edges derived from live state; manual edges need both ends. */
export function buildGraph(
  tasks: Task[],
  notes: Note[],
  tagDefs: TagDef[],
  relationships: GraphRelationship[],
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const tagByName = new Map(tagDefs.map((def) => [def.name, def]));

  // Registered tags, plus orphan names still only on tasks (same union
  // the Tags page shows) so every task-tag edge has an endpoint.
  const tagNames = new Set<string>(tagByName.keys());
  for (const task of tasks) for (const name of task.tags) tagNames.add(name);
  for (const name of tagNames) {
    nodes.set(`tag:${name}`, {
      id: `tag:${name}`,
      kind: 'tag',
      title: name,
      refId: name,
      color: TAG_COLORS[tagByName.get(name)?.color ?? defaultTagColor(name)],
      degree: 0,
    });
  }

  for (const task of tasks) {
    const source = task.source ? normalizeProviderId(task.source) : undefined;
    const kind: GraphNodeKind = source === 'google-calendar'
      ? 'meeting'
      : source === 'notion'
        ? 'document'
        : 'task';
    const id = `task:${task.id}`;
    nodes.set(id, {
      id,
      kind,
      title: task.title,
      refId: task.id,
      source,
      date: task.date,
      time: task.time,
      tags: task.tags,
      done: task.done,
      color: KIND_COLORS[kind],
      degree: 0,
    });
    for (const name of task.tags) {
      edges.push({
        id: `auto:${id}->tag:${name}`,
        from: id,
        to: `tag:${name}`,
        kind: 'auto',
        label: 'tagged',
      });
    }
    if (source) {
      const sourceId = `source:${source}`;
      if (!nodes.has(sourceId)) {
        nodes.set(sourceId, {
          id: sourceId,
          kind: 'source',
          title: sourceLabel(source),
          refId: source,
          source,
          color: KIND_COLORS.source,
          degree: 0,
        });
      }
      edges.push({
        id: `auto:${id}->${sourceId}`,
        from: id,
        to: sourceId,
        kind: 'auto',
        label: 'from',
      });
    }
  }

  for (const note of notes) {
    const id = `note:${note.id}`;
    nodes.set(id, {
      id,
      kind: 'note',
      title: note.title || 'Untitled',
      refId: note.id,
      date: note.date,
      pinned: note.pinned,
      body: note.body,
      color: KIND_COLORS.note,
      degree: 0,
    });
  }

  for (const rel of relationships) {
    if (!nodes.has(rel.fromId) || !nodes.has(rel.toId)) continue;
    edges.push({
      id: `manual:${rel.id}`,
      from: rel.fromId,
      to: rel.toId,
      kind: 'manual',
      label: rel.type,
      relationshipId: rel.id,
    });
  }

  for (const edge of edges) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (from) from.degree += 1;
    if (to) to.degree += 1;
  }
  return { nodes: [...nodes.values()], edges };
}

export const nodeRadius = (node: GraphNode): number =>
  (node.kind === 'source' ? 12 : node.kind === 'tag' ? 10 : 7.5)
  + Math.min(node.degree, 12) * 0.45;

// --- Force simulation (repulsion + springs + centering) -------------------

export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned position while dragging. */
  fx: number | null;
  fy: number | null;
}

// Stable pseudo-random from the id, so first layout is deterministic.
function hash01(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

export function seedPosition(id: string, index: number, total: number) {
  const angle = hash01(id) * Math.PI * 2 + index * 2.39996; // golden angle
  const radius = 60 + Math.sqrt(index + 1) * Math.max(28, 340 / Math.sqrt(Math.max(total, 1)));
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

/** One tick. Mutates sim nodes; alpha 1 = hot, ~0 = settled. */
export function stepSimulation(
  sim: SimNode[],
  edges: GraphEdge[],
  byId: Map<string, SimNode>,
  alpha: number,
): void {
  // Repulsion, capped range so big graphs stay cheap.
  for (let i = 0; i < sim.length; i += 1) {
    const a = sim[i];
    for (let j = i + 1; j < sim.length; j += 1) {
      const b = sim[j];
      let dx = a.x - b.x;
      let dy = a.y - b.y;
      let distSq = dx * dx + dy * dy;
      if (distSq > 420 * 420) continue;
      if (distSq < 1) {
        dx = hash01(a.id + b.id) - 0.5;
        dy = hash01(b.id + a.id) - 0.5;
        distSq = dx * dx + dy * dy + 0.01;
      }
      const force = Math.min(2600 / distSq, 2.4) * alpha;
      const dist = Math.sqrt(distSq);
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx; a.vy += fy;
      b.vx -= fx; b.vy -= fy;
    }
  }
  // Springs along edges.
  for (const edge of edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(Math.hypot(dx, dy), 1);
    const rest = edge.kind === 'manual' ? 150 : 118;
    const force = ((dist - rest) / dist) * 0.045 * alpha;
    a.vx += dx * force; a.vy += dy * force;
    b.vx -= dx * force; b.vy -= dy * force;
  }
  for (const node of sim) {
    // Weak centering keeps orphans from drifting away.
    node.vx += -node.x * 0.0016 * alpha;
    node.vy += -node.y * 0.0016 * alpha;
    node.vx *= 0.82;
    node.vy *= 0.82;
    const speed = Math.hypot(node.vx, node.vy);
    if (speed > 14) {
      node.vx = (node.vx / speed) * 14;
      node.vy = (node.vy / speed) * 14;
    }
    if (node.fx != null && node.fy != null) {
      node.x = node.fx;
      node.y = node.fy;
      node.vx = 0;
      node.vy = 0;
    } else {
      node.x += node.vx;
      node.y += node.vy;
    }
  }
}
