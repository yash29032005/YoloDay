import {
  useCallback, useEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent,
} from 'react';
import {
  GRAPH_RELATIONSHIP_TYPES, api, formatTaskTime,
  type GraphRelationship, type GraphRelationshipType,
  type Note, type TagDef, type Task,
} from '../api';
import { shortDate } from '../utils/date';
import {
  GRAPH_KIND_LABELS, buildGraph, nodeRadius, seedPosition, sourceLabel,
  stepSimulation, type GraphNode, type GraphNodeKind, type SimNode,
} from '../utils/graph';
import { tagChipStyle } from '../utils/tags';

const KIND_ORDER: GraphNodeKind[] = ['task', 'meeting', 'document', 'note', 'tag', 'source'];
const truncate = (text: string, max = 24) =>
  (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function GraphView({ token, tasks, notes, tagDefs, showToast,
  onOpenTask, onOpenTaskDay, onOpenNote, onOpenTag, onOpenSource }: {
  token: string | null;
  tasks: Task[];
  notes: Note[];
  tagDefs: TagDef[];
  showToast: (message: string, kind?: 'success' | 'error') => void;
  onOpenTask: (task: Task) => void;
  onOpenTaskDay: (task: Task) => void;
  onOpenNote: (note: Note) => void;
  onOpenTag: (name: string) => void;
  onOpenSource: (provider: string) => void;
}) {
  const [relationships, setRelationships] = useState<GraphRelationship[]>([]);
  const [relError, setRelError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | GraphNodeKind>('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [focusNeighbors, setFocusNeighbors] = useState(false);
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ width: 900, height: 560 });
  const [targetId, setTargetId] = useState('');
  const [relType, setRelType] = useState<GraphRelationshipType>('related');
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const [, setFrame] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const simById = useRef(new Map<string, SimNode>());
  const simList = useRef<SimNode[]>([]);
  const alpha = useRef(0);
  const raf = useRef(0);
  const dragNode = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const dragPan = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);

  const graph = useMemo(
    () => buildGraph(tasks, notes, tagDefs, relationships),
    [tasks, notes, tagDefs, relationships],
  );
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );
  const sources = useMemo(
    () => graph.nodes.filter((n) => n.kind === 'source').map((n) => n.refId).sort(),
    [graph.nodes],
  );
  const selected = selectedId ? nodeById.get(selectedId) ?? null : null;

  const neighborsOf = useCallback((id: string) => {
    const out = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.from === id) out.add(edge.to);
      if (edge.to === id) out.add(edge.from);
    }
    return out;
  }, [graph.edges]);

  const visibleNodes = useMemo(() => {
    let list = graph.nodes.filter((node) =>
      (typeFilter === 'all' || node.kind === typeFilter)
      && (sourceFilter === 'all'
        || node.source === sourceFilter
        || node.id === `source:${sourceFilter}`));
    if (focusNeighbors && selectedId && list.some((n) => n.id === selectedId)) {
      const keep = neighborsOf(selectedId);
      keep.add(selectedId);
      list = list.filter((node) => keep.has(node.id));
    }
    return list;
  }, [graph.nodes, typeFilter, sourceFilter, focusNeighbors, selectedId, neighborsOf]);

  const visibleIds = useMemo(
    () => new Set(visibleNodes.map((node) => node.id)),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () => graph.edges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to)),
    [graph.edges, visibleIds],
  );
  const edgesRef = useRef(visibleEdges);
  edgesRef.current = visibleEdges;

  const searchMatches = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return null;
    return new Set(
      graph.nodes
        .filter((node) => node.title.toLowerCase().includes(query))
        .map((node) => node.id),
    );
  }, [graph.nodes, search]);

  // --- Manual relationships --------------------------------------------------
  const loadRelationships = useCallback(async () => {
    if (!token) return;
    try {
      setRelationships(await api.listGraphRelationships(token));
      setRelError('');
    } catch (err) {
      // Graph still works from auto edges if the backend is not ready.
      setRelError(err instanceof Error ? err.message : 'Could not load connections.');
    }
  }, [token]);

  useEffect(() => { void loadRelationships(); }, [loadRelationships]);
  useEffect(() => { setTargetId(''); }, [selectedId]);
  useEffect(() => {
    if (selectedId && !nodeById.has(selectedId)) setSelectedId(null);
  }, [selectedId, nodeById]);

  // --- Simulation -------------------------------------------------------------
  const runSimulation = useCallback((heat: number) => {
    alpha.current = Math.max(alpha.current, heat);
    if (raf.current) return;
    const tick = () => {
      stepSimulation(simList.current, edgesRef.current, simById.current, alpha.current);
      alpha.current *= dragNode.current ? 0.995 : 0.982;
      setFrame((frame) => frame + 1);
      if (alpha.current > 0.02 || dragNode.current) {
        raf.current = requestAnimationFrame(tick);
      } else {
        raf.current = 0;
      }
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // Sync sim nodes with the visible set, keeping known positions.
  const visibleKey = visibleNodes.map((node) => node.id).join('|');
  const edgeKey = visibleEdges.map((edge) => edge.id).join('|');
  useEffect(() => {
    visibleNodes.forEach((node, index) => {
      if (simById.current.has(node.id)) return;
      const neighbor = graph.edges
        .flatMap((e) => (e.from === node.id ? [e.to] : e.to === node.id ? [e.from] : []))
        .map((id) => simById.current.get(id))
        .find(Boolean);
      const pos = neighbor
        ? { x: neighbor.x + 70, y: neighbor.y + 40 }
        : seedPosition(node.id, index, visibleNodes.length);
      simById.current.set(node.id, { id: node.id, ...pos, vx: 0, vy: 0, fx: null, fy: null });
    });
    simList.current = visibleNodes
      .map((node) => simById.current.get(node.id))
      .filter((node): node is SimNode => Boolean(node));
    runSimulation(simList.current.length > 0 && alpha.current === 0 ? 0.9 : 0.45);
    // visibleKey/edgeKey capture the set contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey, edgeKey, runSimulation]);

  // --- Canvas size + wheel zoom ------------------------------------------------
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const cx = event.clientX - rect.left - rect.width / 2;
      const cy = event.clientY - rect.top - rect.height / 2;
      setTransform((prev) => {
        const k = Math.min(2.6, Math.max(0.25, prev.k * Math.exp(-event.deltaY * 0.0012)));
        const worldX = (cx - prev.x) / prev.k;
        const worldY = (cy - prev.y) / prev.k;
        return { k, x: cx - worldX * k, y: cy - worldY * k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - rect.width / 2 - transform.x) / transform.k,
      y: (clientY - rect.top - rect.height / 2 - transform.y) / transform.k,
    };
  };

  const centerNode = (id: string) => {
    const sim = simById.current.get(id);
    if (!sim) return;
    setTransform((prev) => {
      const k = Math.max(prev.k, 0.9);
      return { k, x: -sim.x * k, y: -sim.y * k };
    });
  };

  const selectNode = (id: string, center = false) => {
    setSelectedId(id);
    if (center) centerNode(id);
  };

  const resetView = () => {
    setTransform({ x: 0, y: 0, k: 1 });
    setSearch('');
    setTypeFilter('all');
    setSourceFilter('all');
    setFocusNeighbors(false);
    runSimulation(0.7);
  };

  // --- Pointer: pan background, drag nodes --------------------------------------
  const onNodePointerDown = (event: PointerEvent, node: GraphNode) => {
    event.stopPropagation();
    const sim = simById.current.get(node.id);
    if (!sim) return;
    const world = toWorld(event.clientX, event.clientY);
    dragNode.current = { id: node.id, dx: world.x - sim.x, dy: world.y - sim.y };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* drag still works inside */ }
    sim.fx = sim.x;
    sim.fy = sim.y;
    setSelectedId(node.id);
    runSimulation(0.35);
  };

  const onSvgPointerDown = (event: PointerEvent) => {
    if (dragNode.current) return;
    dragPan.current = {
      x: event.clientX, y: event.clientY,
      tx: transform.x, ty: transform.y, moved: false,
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pan still works inside */ }
  };

  const onSvgPointerMove = (event: PointerEvent) => {
    if (dragNode.current) {
      const sim = simById.current.get(dragNode.current.id);
      if (!sim) return;
      const world = toWorld(event.clientX, event.clientY);
      sim.fx = world.x - dragNode.current.dx;
      sim.fy = world.y - dragNode.current.dy;
      runSimulation(0.3);
      return;
    }
    const pan = dragPan.current;
    if (!pan) return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
    setTransform((prev) => ({ ...prev, x: pan.tx + dx, y: pan.ty + dy }));
  };

  const endPointer = () => {
    if (dragNode.current) {
      const sim = simById.current.get(dragNode.current.id);
      if (sim) { sim.fx = null; sim.fy = null; }
      dragNode.current = null;
      runSimulation(0.25);
    } else if (dragPan.current && !dragPan.current.moved) {
      setSelectedId(null);
    }
    dragPan.current = null;
  };

  // --- Panel actions -------------------------------------------------------------
  const related = useMemo(() => {
    if (!selected) return [];
    return graph.edges
      .filter((edge) => edge.from === selected.id || edge.to === selected.id)
      .flatMap((edge) => {
        const otherId = edge.from === selected.id ? edge.to : edge.from;
        const other = nodeById.get(otherId);
        return other ? [{ edge, other, outgoing: edge.from === selected.id }] : [];
      })
      .sort((a, b) => a.other.title.localeCompare(b.other.title));
  }, [graph.edges, nodeById, selected]);

  const openOriginal = () => {
    if (!selected) return;
    if (selected.kind === 'note') {
      const note = notes.find((n) => n.id === selected.refId);
      if (note) onOpenNote(note);
    } else if (selected.kind === 'tag') {
      onOpenTag(selected.refId);
    } else if (selected.kind === 'source') {
      onOpenSource(selected.refId);
    } else {
      const task = tasks.find((t) => t.id === selected.refId);
      if (task) onOpenTask(task);
    }
  };

  const createConnection = async () => {
    if (!token || !selected || !targetId || creating) return;
    const duplicate = relationships.some((rel) =>
      rel.fromId === selected.id && rel.toId === targetId && rel.type === relType);
    if (duplicate) {
      showToast('That connection already exists.', 'error');
      return;
    }
    setCreating(true);
    try {
      const created = await api.createGraphRelationship(token, {
        fromId: selected.id, toId: targetId, type: relType,
      });
      if (created) setRelationships((prev) => [...prev, created]);
      else await loadRelationships();
      setRelError('');
      setTargetId('');
      showToast('Connection added.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add connection.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const removeConnection = async (relationshipId: string) => {
    if (!token || deletingId) return;
    setDeletingId(relationshipId);
    try {
      await api.deleteGraphRelationship(token, relationshipId);
      setRelationships((prev) => prev.filter((rel) => rel.id !== relationshipId));
      showToast('Connection removed.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove connection.', 'error');
    } finally {
      setDeletingId('');
    }
  };

  const hoverNeighbors = hoverId ? neighborsOf(hoverId) : null;
  const nodeOpacity = (node: GraphNode): number => {
    if (hoverId && node.id !== hoverId && !hoverNeighbors?.has(node.id)) return 0.16;
    if (searchMatches && !searchMatches.has(node.id)) return 0.22;
    return node.done ? 0.5 : 1;
  };
  const edgeOpacity = (from: string, to: string): number => {
    if (hoverId && from !== hoverId && to !== hoverId) return 0.08;
    if (searchMatches && !searchMatches.has(from) && !searchMatches.has(to)) return 0.12;
    return 1;
  };

  const targetOptions = graph.nodes
    .filter((node) => node.id !== selectedId)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
      || a.title.localeCompare(b.title));

  return (
    <>
      <header className="head graph-head">
        <h1>Graph</h1>
        <span className="muted small">
          {visibleNodes.length} of {graph.nodes.length} entities · {visibleEdges.length} connections
        </span>
      </header>

      <div className="graph-toolbar">
        <input className="graph-search" type="search" value={search}
          placeholder="Search by title"
          aria-label="Search graph by title"
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !searchMatches) return;
            const first = graph.nodes.find((node) => searchMatches.has(node.id));
            if (first) selectNode(first.id, true);
          }} />
        {searchMatches && (
          <span className="muted small">{searchMatches.size} match{searchMatches.size === 1 ? '' : 'es'}</span>
        )}
        <select aria-label="Filter by type" value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value as 'all' | GraphNodeKind)}>
          <option value="all">All types</option>
          {KIND_ORDER.map((kind) => (
            <option key={kind} value={kind}>{GRAPH_KIND_LABELS[kind]}s</option>
          ))}
        </select>
        <select aria-label="Filter by source" value={sourceFilter}
          onChange={(event) => setSourceFilter(event.target.value)}>
          <option value="all">All sources</option>
          {sources.map((provider) => (
            <option key={provider} value={provider}>{sourceLabel(provider)}</option>
          ))}
        </select>
        <button type="button" className={focusNeighbors ? 'connect graph-toggle-on' : 'connect'}
          aria-pressed={focusNeighbors} disabled={!selected}
          title={selected ? 'Show only this node and its neighbours' : 'Select a node first'}
          onClick={() => setFocusNeighbors((on) => !on)}>
          Focus
        </button>
        <span className="graph-zoom">
          <button type="button" className="connect" aria-label="Zoom out"
            onClick={() => setTransform((p) => ({ ...p, k: Math.max(0.25, p.k / 1.25) }))}>−</button>
          <span className="muted small">{Math.round(transform.k * 100)}%</span>
          <button type="button" className="connect" aria-label="Zoom in"
            onClick={() => setTransform((p) => ({ ...p, k: Math.min(2.6, p.k * 1.25) }))}>+</button>
        </span>
        <button type="button" className="connect" onClick={resetView}>Reset view</button>
      </div>

      {relError && (
        <div className="notice graph-notice">
          <span>Manual connections unavailable: {relError}</span>
          <button type="button" className="connect" onClick={() => void loadRelationships()}>
            Retry
          </button>
        </div>
      )}

      <div className="graph-layout">
        <div className="graph-canvas-wrap" ref={wrapRef}>
          <svg ref={svgRef} className="graph-canvas" role="application"
            aria-label="Knowledge graph. Drag to pan, scroll to zoom, click a node for details."
            onPointerDown={onSvgPointerDown}
            onPointerMove={onSvgPointerMove}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}>
            <g transform={`translate(${size.width / 2 + transform.x} ${size.height / 2 + transform.y}) scale(${transform.k})`}>
              {visibleEdges.map((edge) => {
                const a = simById.current.get(edge.from);
                const b = simById.current.get(edge.to);
                if (!a || !b) return null;
                const manual = edge.kind === 'manual';
                return (
                  <g key={edge.id} opacity={edgeOpacity(edge.from, edge.to)}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                      className={manual ? 'graph-edge graph-edge-manual' : 'graph-edge'}
                      vectorEffect="non-scaling-stroke" />
                    {manual && (
                      <text className="graph-edge-label"
                        x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4 / transform.k}
                        fontSize={10.5 / transform.k} textAnchor="middle">
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}
              {visibleNodes.map((node) => {
                const sim = simById.current.get(node.id);
                if (!sim) return null;
                const radius = nodeRadius(node);
                const isSelected = node.id === selectedId;
                const showLabel = transform.k > 0.5 || isSelected
                  || node.kind === 'tag' || node.kind === 'source'
                  || searchMatches?.has(node.id);
                return (
                  <g key={node.id} className="graph-node" opacity={nodeOpacity(node)}
                    transform={`translate(${sim.x} ${sim.y})`}
                    role="button" tabIndex={0}
                    aria-label={`${GRAPH_KIND_LABELS[node.kind]}: ${node.title}`}
                    onPointerDown={(event) => onNodePointerDown(event, node)}
                    onMouseEnter={() => setHoverId(node.id)}
                    onMouseLeave={() => setHoverId(null)}
                    onKeyDown={(event: KeyboardEvent) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectNode(node.id, true);
                      }
                    }}>
                    <title>{node.title}</title>
                    <circle r={radius} fill={node.color}
                      className={isSelected ? 'graph-node-circle graph-node-selected' : 'graph-node-circle'}
                      vectorEffect="non-scaling-stroke" />
                    {node.done && (
                      <text className="graph-node-check" textAnchor="middle"
                        dominantBaseline="central" fontSize={radius * 1.1}>✓</text>
                    )}
                    {showLabel && (
                      <text className={isSelected ? 'graph-label graph-label-selected' : 'graph-label'}
                        y={radius + 14 / transform.k}
                        fontSize={11.5 / transform.k} textAnchor="middle">
                        {truncate(node.title)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
          {graph.nodes.length === 0 && (
            <p className="graph-empty muted">
              Nothing to graph yet. Add a task, note or tag and it will appear here.
            </p>
          )}
          {graph.nodes.length > 0 && visibleNodes.length === 0 && (
            <p className="graph-empty muted">No entities match these filters.</p>
          )}
          <div className="graph-legend" aria-hidden="true">
            {KIND_ORDER.map((kind) => (
              <span key={kind} className="graph-legend-item">
                <span className={`graph-legend-dot graph-dot-${kind}`} />
                {GRAPH_KIND_LABELS[kind]}
              </span>
            ))}
            <span className="graph-legend-item">
              <span className="graph-legend-line" /> Manual
            </span>
          </div>
        </div>

        {selected && (
          <aside className="graph-panel" aria-label={`Details: ${selected.title}`}>
            <div className="graph-panel-head">
              <span className="graph-panel-kind" style={{ color: selected.color }}>
                {GRAPH_KIND_LABELS[selected.kind]}
              </span>
              <button type="button" className="graph-panel-close" aria-label="Close details"
                onClick={() => { setSelectedId(null); setFocusNeighbors(false); }}>×</button>
            </div>
            <h2 className="graph-panel-title">{selected.title}</h2>

            <dl className="graph-meta">
              {(selected.kind === 'task' || selected.kind === 'meeting'
                || selected.kind === 'document' || selected.kind === 'source') && (
                <>
                  <dt>Source</dt>
                  <dd>{selected.source ? sourceLabel(selected.source) : 'Manual'}</dd>
                </>
              )}
              {selected.date && (<><dt>Date</dt><dd>{shortDate(selected.date)}</dd></>)}
              {(selected.kind === 'task' || selected.kind === 'meeting'
                || selected.kind === 'document') && (
                <>
                  <dt>Time</dt>
                  <dd>{formatTaskTime(selected.time) || 'All day'}</dd>
                  <dt>Status</dt>
                  <dd>{selected.done ? 'Done' : 'Open'}</dd>
                </>
              )}
              {selected.kind === 'note' && selected.pinned && (
                <><dt>Pinned</dt><dd>Yes</dd></>
              )}
              {(selected.kind === 'tag' || selected.kind === 'source') && (
                <><dt>Connected</dt><dd>{selected.degree} entit{selected.degree === 1 ? 'y' : 'ies'}</dd></>
              )}
            </dl>

            {selected.tags && selected.tags.length > 0 && (
              <div className="graph-panel-tags">
                {selected.tags.map((name) => {
                  const tagNode = nodeById.get(`tag:${name}`);
                  return (
                    <button key={name} type="button" className="tag-chip graph-tag-chip"
                      style={tagChipStyle(tagNode?.color ?? '#F7D774')}
                      onClick={() => selectNode(`tag:${name}`, true)}>
                      {name}
                    </button>
                  );
                })}
              </div>
            )}
            {selected.kind === 'note' && selected.body && (
              <p className="graph-panel-body muted">{selected.body}</p>
            )}

            <div className="graph-panel-actions">
              <button type="button" className="add-btn" onClick={openOriginal}>
                {selected.kind === 'source' ? 'Open in Settings' : 'Open original'}
              </button>
              {(selected.kind === 'task' || selected.kind === 'meeting'
                || selected.kind === 'document') && (
                <button type="button" className="connect"
                  onClick={() => {
                    const task = tasks.find((t) => t.id === selected.refId);
                    if (task) onOpenTaskDay(task);
                  }}>
                  Go to day
                </button>
              )}
              <button type="button" className="connect"
                onClick={() => centerNode(selected.id)}>
                Center
              </button>
            </div>

            <h3 className="graph-panel-subtitle">
              Related ({related.length})
            </h3>
            {related.length === 0 ? (
              <p className="muted small">No connections yet.</p>
            ) : (
              <ul className="graph-related">
                {related.map(({ edge, other, outgoing }) => (
                  <li key={edge.id}>
                    <button type="button" className="graph-related-main"
                      onClick={() => selectNode(other.id, true)}>
                      <span className="graph-related-dot" style={{ background: other.color }} />
                      <span className="graph-related-title">{other.title}</span>
                      <span className="muted small">
                        {outgoing ? '→' : '←'} {edge.label}
                      </span>
                    </button>
                    {edge.kind === 'manual' && edge.relationshipId && (
                      <button type="button" className="graph-related-remove"
                        aria-label={`Remove connection to ${other.title}`}
                        title="Remove connection"
                        disabled={deletingId === edge.relationshipId}
                        onClick={() => void removeConnection(edge.relationshipId!)}>
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <h3 className="graph-panel-subtitle">Add connection</h3>
            <div className="graph-connect-form">
              <select aria-label="Connect to" value={targetId}
                onChange={(event) => setTargetId(event.target.value)}>
                <option value="">Select entity…</option>
                {targetOptions.map((node) => (
                  <option key={node.id} value={node.id}>
                    {GRAPH_KIND_LABELS[node.kind]}: {truncate(node.title, 40)}
                  </option>
                ))}
              </select>
              <select aria-label="Connection type" value={relType}
                onChange={(event) => setRelType(event.target.value as GraphRelationshipType)}>
                {GRAPH_RELATIONSHIP_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
              <button type="button" className="connect"
                disabled={!targetId || creating || !token}
                onClick={() => void createConnection()}>
                {creating ? 'Adding…' : 'Connect'}
              </button>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
