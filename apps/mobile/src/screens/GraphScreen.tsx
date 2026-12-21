import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatShortDay } from '../utils/date';
import {
  GRAPH_NODE_TYPES,
  RELATION_TYPES,
  buildGraph,
  graphProvider,
  layoutGraph,
  nodeRadius,
  normalizeRelationship,
  parseRelationships,
} from '../utils/graph';
import type {
  GraphEdge,
  GraphNode,
  GraphNodeType,
  GraphPoint,
  GraphRelationship,
  RelationType,
} from '../utils/graph';
import { formatTaskTime } from '../utils/tasks';

// Knowledge graph: real tasks/notes/tags/sources + manual relationships.
export function GraphScreen(
  props: Pick<
    YoloDayApp,
    | 'setPage' | 'lang' | 't' | 'c' | 'styles' | 'tasks' | 'notes' | 'tagDefs'
    | 'integrations' | 'loadIntegrations' | 'openDay' | 'openDetail'
    | 'openNoteEditor' | 'openTagTasks' | 'openIntegrationDetail'
    | 'loadGraphRelationships' | 'createGraphRelationship'
    | 'deleteGraphRelationship' | 'showToast'
  >,
) {
  const { setPage, lang, t, c, styles, tasks, notes, tagDefs, integrations } = props;
  const [relationships, setRelationships] = useState<GraphRelationship[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<GraphNodeType | null>(null);
  const [sourceFilter, setSourceFilter] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [connectType, setConnectType] = useState<RelationType>('related');
  const [connectQuery, setConnectQuery] = useState('');
  const [connectTargetId, setConnectTargetId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [positions, setPositions] = useState<Record<string, GraphPoint>>({});
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitPendingRef = useRef(true);
  const gestureRef = useRef<{
    mode: 'pan' | 'node' | 'pinch' | null;
    nodeId: string | null;
    lastX: number;
    lastY: number;
    moved: boolean;
    pinchDist: number;
    pinchMidX: number;
    pinchMidY: number;
  }>({ mode: null, nodeId: null, lastX: 0, lastY: 0, moved: false, pinchDist: 0, pinchMidX: 0, pinchMidY: 0 });

  const graph = useMemo(
    () => buildGraph(tasks, notes, tagDefs, integrations, relationships),
    [tasks, notes, tagDefs, integrations, relationships],
  );
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );
  const selected = selectedId ? nodeById.get(selectedId) : undefined;

  const neighborsOf = useCallback(
    (id: string) => {
      const ids = new Set<string>([id]);
      for (const edge of graph.edges) {
        if (edge.fromId === id) ids.add(edge.toId);
        if (edge.toId === id) ids.add(edge.fromId);
      }
      return ids;
    },
    [graph.edges],
  );

  const visibleNodes = useMemo(() => {
    const focusIds = focus && selectedId ? neighborsOf(selectedId) : null;
    return graph.nodes.filter((node) => {
      if (focusIds && !focusIds.has(node.id)) return false;
      if (typeFilter && node.type !== typeFilter) return false;
      if (sourceFilter && node.source !== sourceFilter && node.id !== `source:${sourceFilter}`) {
        return false;
      }
      return true;
    });
  }, [graph.nodes, focus, selectedId, neighborsOf, typeFilter, sourceFilter]);
  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);
  const visibleEdges = useMemo(
    () => graph.edges.filter((edge) => visibleIds.has(edge.fromId) && visibleIds.has(edge.toId)),
    [graph.edges, visibleIds],
  );
  const sources = useMemo(
    () => graph.nodes.filter((node) => node.type === 'source'),
    [graph.nodes],
  );
  const searchMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return graph.nodes.filter((node) => node.title.toLowerCase().includes(q)).slice(0, 8);
  }, [graph.nodes, query]);
  const matchIds = useMemo(() => new Set(searchMatches.map((node) => node.id)), [searchMatches]);

  const fitView = useCallback(
    (pts: Record<string, GraphPoint>, ids?: Set<string>) => {
      const list = Object.entries(pts)
        .filter(([id]) => !ids || ids.has(id))
        .map(([, point]) => point);
      if (!list.length || size.w === 0 || size.h === 0) {
        fitPendingRef.current = true;
        return;
      }
      const xs = list.map((point) => point.x);
      const ys = list.map((point) => point.y);
      const minX = Math.min(...xs) - 44;
      const maxX = Math.max(...xs) + 44;
      const minY = Math.min(...ys) - 44;
      const maxY = Math.max(...ys) + 44;
      const k = Math.max(
        0.08,
        Math.min(1.4, size.w / Math.max(1, maxX - minX), size.h / Math.max(1, maxY - minY)),
      );
      setView({
        k,
        x: size.w / 2 - ((minX + maxX) / 2) * k,
        y: size.h / 2 - ((minY + maxY) / 2) * k,
      });
      fitPendingRef.current = false;
    },
    [size],
  );

  // Re-layout when the node/edge set changes; dragged spots seed the run.
  const graphSignature = useMemo(
    () => `${graph.nodes.map((node) => node.id).join('|')}#${graph.edges.map((edge) => edge.id).join('|')}`,
    [graph.nodes, graph.edges],
  );
  const lastSignatureRef = useRef('');
  useEffect(() => {
    if (graphSignature === lastSignatureRef.current) return;
    lastSignatureRef.current = graphSignature;
    const next = layoutGraph(graph.nodes, graph.edges, positionsRef.current);
    setPositions(next);
    if (fitPendingRef.current) fitView(next);
    // graphSignature captures node/edge identity; fitView reads size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphSignature]);
  useEffect(() => {
    if (fitPendingRef.current && Object.keys(positions).length > 0) fitView(positions);
  }, [size, positions, fitView]);

  const loadRelationships = useCallback(async () => {
    setLoadState('loading');
    try {
      const { status, data } = await props.loadGraphRelationships();
      if (status < 200 || status >= 300) throw new Error(String(status));
      setRelationships(parseRelationships(data));
      setLoadState('ready');
    } catch {
      setRelationships([]);
      setLoadState('error');
    }
    // props callbacks read refs in the hook; stable enough for mount/retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void loadRelationships();
    void props.loadIntegrations();
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId && !nodeById.has(selectedId)) {
      setSelectedId(null);
      setFocus(false);
      setConnectOpen(false);
    }
  }, [selectedId, nodeById]);

  const typeLabel = (type: GraphNodeType): string =>
    ({
      task: t.graphTypeTask,
      meeting: t.graphTypeMeeting,
      document: t.graphTypeDocument,
      note: t.graphTypeNote,
      tag: t.graphTypeTag,
      source: t.graphTypeSource,
    })[type];
  const relationLabel = (type: string): string =>
    ({
      related: t.graphRelRelated,
      'belongs-to': t.graphRelBelongsTo,
      'depends-on': t.graphRelDependsOn,
      references: t.graphRelReferences,
      'part-of': t.graphRelPartOf,
      blocks: t.graphRelBlocks,
      tagged: t.graphRelTagged,
      source: t.graphRelSource,
    })[type] ?? type;

  const centerNode = (id: string) => {
    const point = positionsRef.current[id];
    if (!point || size.w === 0) return;
    const k = Math.max(viewRef.current.k, 0.85);
    setView({ k, x: size.w / 2 - point.x * k, y: size.h / 2 - point.y * k });
  };
  const selectNode = (id: string, center = false) => {
    setSelectedId(id);
    setConnectOpen(false);
    setConnectTargetId(null);
    if (!visibleIds.has(id)) {
      setTypeFilter(null);
      setSourceFilter(null);
      setFocus(false);
    }
    if (center) centerNode(id);
  };

  const reset = () => {
    setQuery('');
    setTypeFilter(null);
    setSourceFilter(null);
    setSelectedId(null);
    setFocus(false);
    setConnectOpen(false);
    const next = layoutGraph(graph.nodes, graph.edges, {});
    setPositions(next);
    fitView(next);
  };

  const zoomBy = (factor: number) => {
    setView((prev) => {
      const k = Math.max(0.08, Math.min(3, prev.k * factor));
      const cx = size.w / 2;
      const cy = size.h / 2;
      return { k, x: cx - ((cx - prev.x) / prev.k) * k, y: cy - ((cy - prev.y) / prev.k) * k };
    });
  };

  // Touch: 1 finger pan / drag node / tap select, 2 fingers pinch zoom.
  const hitNode = (locationX: number, locationY: number): GraphNode | undefined => {
    const { x, y, k } = viewRef.current;
    const worldX = (locationX - x) / k;
    const worldY = (locationY - y) / k;
    let best: GraphNode | undefined;
    let bestDist = Infinity;
    for (const node of visibleNodes) {
      const point = positionsRef.current[node.id];
      if (!point) continue;
      const dist = Math.hypot(point.x - worldX, point.y - worldY);
      if (dist < Math.max(nodeRadius(node) + 6, 20 / k) && dist < bestDist) {
        best = node;
        bestDist = dist;
      }
    }
    return best;
  };
  const onTouchStart = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    const gesture = gestureRef.current;
    if (touches.length >= 2) {
      const [a, b] = touches;
      gesture.mode = 'pinch';
      gesture.nodeId = null;
      gesture.moved = true;
      gesture.pinchDist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) || 1;
      gesture.pinchMidX = (a.locationX + b.locationX) / 2;
      gesture.pinchMidY = (a.locationY + b.locationY) / 2;
      return;
    }
    const touch = touches[0];
    if (!touch) return;
    const node = hitNode(touch.locationX, touch.locationY);
    gesture.mode = node ? 'node' : 'pan';
    gesture.nodeId = node?.id ?? null;
    gesture.lastX = touch.pageX;
    gesture.lastY = touch.pageY;
    gesture.moved = false;
  };
  const onTouchMove = (event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    const gesture = gestureRef.current;
    if (touches.length >= 2) {
      const [a, b] = touches;
      const dist = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) || 1;
      const midX = (a.locationX + b.locationX) / 2;
      const midY = (a.locationY + b.locationY) / 2;
      if (gesture.mode !== 'pinch') {
        gesture.mode = 'pinch';
        gesture.nodeId = null;
        gesture.pinchDist = dist;
        gesture.pinchMidX = midX;
        gesture.pinchMidY = midY;
        return;
      }
      const ratio = dist / gesture.pinchDist;
      const oldMidX = gesture.pinchMidX;
      const oldMidY = gesture.pinchMidY;
      setView((prev) => {
        const k = Math.max(0.08, Math.min(3, prev.k * ratio));
        const worldX = (oldMidX - prev.x) / prev.k;
        const worldY = (oldMidY - prev.y) / prev.k;
        return { k, x: midX - worldX * k, y: midY - worldY * k };
      });
      gesture.pinchDist = dist;
      gesture.pinchMidX = midX;
      gesture.pinchMidY = midY;
      gesture.moved = true;
      return;
    }
    const touch = touches[0];
    if (!touch || !gesture.mode || gesture.mode === 'pinch') return;
    const dx = touch.pageX - gesture.lastX;
    const dy = touch.pageY - gesture.lastY;
    gesture.lastX = touch.pageX;
    gesture.lastY = touch.pageY;
    if (Math.abs(dx) + Math.abs(dy) > 2) gesture.moved = true;
    if (!gesture.moved) return;
    if (gesture.mode === 'pan') {
      setView((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
    } else if (gesture.nodeId) {
      const id = gesture.nodeId;
      const k = viewRef.current.k;
      setPositions((prev) => {
        const point = prev[id];
        if (!point) return prev;
        return { ...prev, [id]: { x: point.x + dx / k, y: point.y + dy / k } };
      });
    }
  };
  const onTouchEnd = (event: GestureResponderEvent) => {
    if (event.nativeEvent.touches.length > 0) return;
    const gesture = gestureRef.current;
    if (!gesture.moved && gesture.mode === 'node' && gesture.nodeId) {
      selectNode(gesture.nodeId);
    } else if (!gesture.moved && gesture.mode === 'pan') {
      setSelectedId(null);
      setFocus(false);
      setConnectOpen(false);
    }
    gesture.mode = null;
    gesture.nodeId = null;
  };

  const openOriginal = (node: GraphNode) => {
    if (node.task) {
      props.openDay(node.task.date);
      props.openDetail(node.task);
    } else if (node.note) {
      setPage('notes');
      props.openNoteEditor(node.note);
    } else if (node.tagName) {
      props.openTagTasks(node.tagName);
    } else if (node.type === 'source') {
      setPage('settings');
      if (node.integration) props.openIntegrationDetail(node.integration);
    }
  };

  const relatedEdges: { edge: GraphEdge; other: GraphNode; outgoing: boolean }[] = selected
    ? graph.edges
        .filter((edge) => edge.fromId === selected.id || edge.toId === selected.id)
        .map((edge) => ({
          edge,
          other: nodeById.get(edge.fromId === selected.id ? edge.toId : edge.fromId),
          outgoing: edge.fromId === selected.id,
        }))
        .filter((item): item is { edge: GraphEdge; other: GraphNode; outgoing: boolean } =>
          Boolean(item.other))
        .sort((a, b) => Number(b.edge.manual) - Number(a.edge.manual))
    : [];

  const connectTargets = useMemo(() => {
    if (!selected) return [];
    const q = connectQuery.trim().toLowerCase();
    return graph.nodes
      .filter((node) => node.id !== selected.id)
      .filter((node) => !q || node.title.toLowerCase().includes(q))
      .slice(0, 30);
  }, [graph.nodes, selected, connectQuery]);
  const duplicateConnection = Boolean(
    selected &&
      connectTargetId &&
      relationships.some(
        (rel) =>
          rel.type === connectType &&
          ((rel.fromId === selected.id && rel.toId === connectTargetId) ||
            (rel.fromId === connectTargetId && rel.toId === selected.id)),
      ),
  );

  const createConnection = async () => {
    if (!selected || !connectTargetId || busy || duplicateConnection) return;
    setBusy(true);
    try {
      const { status, data } = await props.createGraphRelationship(
        selected.id,
        connectTargetId,
        connectType,
      );
      if (status < 200 || status >= 300) throw new Error(String(status));
      const created = normalizeRelationship(data);
      if (created) setRelationships((prev) => [...prev, created]);
      else await loadRelationships();
      setConnectOpen(false);
      setConnectTargetId(null);
      setConnectQuery('');
      props.showToast(t.graphConnectionCreated);
    } catch {
      props.showToast(t.graphConnectionFailed, 'error');
    } finally {
      setBusy(false);
    }
  };
  const removeConnection = async (edge: GraphEdge) => {
    if (!edge.relationshipId || busy) return;
    setBusy(true);
    try {
      const { status } = await props.deleteGraphRelationship(edge.relationshipId);
      if (status < 200 || status >= 300) throw new Error(String(status));
      setRelationships((prev) => prev.filter((rel) => rel.id !== edge.relationshipId));
      props.showToast(t.graphConnectionRemoved);
    } catch {
      props.showToast(t.graphConnectionFailed, 'error');
    } finally {
      setBusy(false);
    }
  };

  const metadata = (node: GraphNode): string[] => {
    const lines: string[] = [];
    if (node.task) {
      lines.push(
        `${formatShortDay(lang, node.task.date)} · ${
          node.task.time ? formatTaskTime(node.task.time) : t.allDay
        } · ${node.task.done ? t.done : t.graphOpen}`,
      );
      if (node.task.tags.length) lines.push(`${t.tags}: ${node.task.tags.join(', ')}`);
    }
    if (node.note) {
      if (node.note.body.trim() && node.note.body.trim() !== node.title) {
        lines.push(node.note.body.trim().slice(0, 160));
      }
      if (node.note.date) lines.push(formatShortDay(lang, node.note.date));
      if (node.note.pinned) lines.push(t.pinned);
    }
    if (node.tagName) {
      const count = tasks.filter((task) => task.tags.includes(node.tagName as string)).length;
      lines.push(t.graphTasksCount.replace('{count}', String(count)));
    }
    if (node.type === 'source') {
      const count = tasks.filter((task) => graphProvider(task.source) === node.source).length;
      if (node.integration) {
        lines.push(node.integration.connected ? t.connected : t.notConnected);
      }
      lines.push(t.graphTasksCount.replace('{count}', String(count)));
    }
    return lines;
  };

  const local = useMemo(() => StyleSheet.create({
    container: { flex: 1, paddingTop: 54, paddingHorizontal: 18, paddingBottom: 16, gap: 10 },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    counts: { fontSize: 12, color: c.faint },
    hint: { fontSize: 12, color: c.faint, marginTop: -4 },
    searchWrap: { position: 'relative', zIndex: 5 },
    searchResults: {
      position: 'absolute', top: 48, left: 0, right: 0,
      backgroundColor: c.card, borderWidth: 1, borderColor: c.border,
      borderRadius: 10, paddingVertical: 4, elevation: 6,
    },
    searchRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: 14, paddingVertical: 9,
    },
    dot: { width: 9, height: 9, borderRadius: 5 },
    searchTitle: { flex: 1, fontSize: 14, color: c.text },
    searchType: { fontSize: 12, color: c.faint },
    chipRow: { flexDirection: 'row', gap: 6, paddingRight: 4 },
    canvasWrap: { flex: 1, minHeight: 220, position: 'relative' },
    canvas: {
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.card,
      borderWidth: 1, borderColor: c.border, borderRadius: 10, overflow: 'hidden',
    },
    empty: {
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      alignItems: 'center', justifyContent: 'center', padding: 24,
    },
    emptyText: { fontSize: 14, color: c.faint, textAlign: 'center' },
    zoomControls: { position: 'absolute', right: 10, bottom: 10, gap: 6 },
    zoomBtn: {
      width: 36, height: 36, borderRadius: 8, alignItems: 'center',
      justifyContent: 'center', backgroundColor: c.raised,
      borderWidth: 1, borderColor: c.border,
    },
    zoomText: { fontSize: 18, fontWeight: '600', color: c.text, lineHeight: 20 },
    banner: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      backgroundColor: c.card, borderWidth: 1, borderColor: c.border,
      borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10,
    },
    bannerText: { flex: 1, fontSize: 13, color: c.muted },
    panel: {
      maxHeight: '46%', backgroundColor: c.card, borderWidth: 1,
      borderColor: c.border, borderRadius: 10,
    },
    panelContent: { padding: 14, gap: 8 },
    panelHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    panelTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: c.text, lineHeight: 22 },
    closeBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
    closeText: { fontSize: 16, color: c.muted },
    metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
    typeChip: {
      borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4,
      backgroundColor: c.chipOnBg,
    },
    typeChipText: { fontSize: 12, fontWeight: '600', color: c.chipOnText },
    metaText: { fontSize: 13, color: c.muted, lineHeight: 18 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
    sectionLabel: {
      fontSize: 11, fontWeight: '600', letterSpacing: 0.8,
      textTransform: 'uppercase', color: c.faint, marginTop: 6,
    },
    relatedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
    relatedMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    relatedTitle: { flex: 1, fontSize: 14, color: c.text },
    relatedType: { fontSize: 12, color: c.faint },
    targetRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: 10, paddingVertical: 8, borderRadius: 7,
    },
    targetRowOn: { backgroundColor: c.chipOnBg },
  }), [c]);

  const chip = (label: string, on: boolean, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.ghostPressed]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );

  const neighborIds = selected ? neighborsOf(selected.id) : null;

  return (
    <View style={local.container}>
      <View style={local.headerRow}>
        <Pressable
          onPress={() => setPage('today')}
          hitSlop={10}
          style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}
        >
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.graph}</Text>
        </Pressable>
        <View style={styles.navSpacer} />
        <Text style={local.counts}>
          {t.graphCounts
            .replace('{nodes}', String(visibleNodes.length))
            .replace('{links}', String(visibleEdges.length))}
        </Text>
        <Pressable
          onPress={reset}
          hitSlop={8}
          style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
        >
          <Text style={styles.smallBtnText}>{t.graphReset}</Text>
        </Pressable>
      </View>
      <Text style={local.hint}>{t.graphHint}</Text>

      <View style={local.searchWrap}>
        <TextInput
          keyboardAppearance="dark"
          selectionColor={c.yellow}
          cursorColor={c.yellow}
          value={query}
          onChangeText={setQuery}
          placeholder={t.graphSearch}
          placeholderTextColor={c.faint}
          returnKeyType="search"
          style={styles.input}
        />
        {query.trim() ? (
          <View style={local.searchResults}>
            {searchMatches.length === 0 ? (
              <Text style={styles.empty}>{t.graphNoMatches}</Text>
            ) : (
              searchMatches.map((node) => (
                <Pressable
                  key={node.id}
                  onPress={() => {
                    selectNode(node.id, true);
                    setQuery('');
                  }}
                  style={({ pressed }) => [local.searchRow, pressed && styles.rowPressed]}
                >
                  <View style={[local.dot, { backgroundColor: node.color }]} />
                  <Text style={local.searchTitle} numberOfLines={1}>{node.title}</Text>
                  <Text style={local.searchType}>{typeLabel(node.type)}</Text>
                </Pressable>
              ))
            )}
          </View>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={local.chipRow}>
          {chip(t.graphAll, !typeFilter, () => setTypeFilter(null))}
          {GRAPH_NODE_TYPES.map((type) =>
            chip(typeLabel(type), typeFilter === type, () =>
              setTypeFilter(typeFilter === type ? null : type),
            ),
          )}
        </View>
      </ScrollView>
      {sources.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={local.chipRow}>
            {chip(`${t.source}: ${t.graphAll}`, !sourceFilter, () => setSourceFilter(null))}
            {sources.map((node) =>
              chip(node.title, sourceFilter === node.source, () =>
                setSourceFilter(sourceFilter === node.source ? null : node.source ?? null),
              ),
            )}
          </View>
        </ScrollView>
      ) : null}

      {loadState === 'error' ? (
        <View style={local.banner}>
          <Text style={local.bannerText}>{t.graphLoadFailed}</Text>
          <Pressable
            onPress={() => void loadRelationships()}
            hitSlop={8}
            style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
          >
            <Text style={styles.smallBtnText}>{t.retry}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={local.canvasWrap}>
      <View
        style={local.canvas}
        onLayout={(event) =>
          setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height })
        }
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <View pointerEvents="none" style={{ flex: 1 }}>
          <Svg width={size.w} height={size.h}>
            <G transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {visibleEdges.map((edge) => {
                const a = positions[edge.fromId];
                const b = positions[edge.toId];
                if (!a || !b) return null;
                const incident = selected && (edge.fromId === selected.id || edge.toId === selected.id);
                return (
                  <Line
                    key={edge.id}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={incident ? c.yellow : edge.manual ? c.chipOnText : c.border}
                    strokeWidth={(incident ? 2 : 1.2) / view.k}
                    strokeDasharray={edge.manual ? `${5 / view.k} ${4 / view.k}` : undefined}
                    opacity={selected && !incident ? 0.25 : edge.manual ? 0.85 : 1}
                  />
                );
              })}
              {visibleNodes.map((node) => {
                const point = positions[node.id];
                if (!point) return null;
                const radius = nodeRadius(node);
                const isSelected = node.id === selectedId;
                const dimmed = Boolean(selected && neighborIds && !neighborIds.has(node.id));
                const showLabel =
                  isSelected ||
                  matchIds.has(node.id) ||
                  node.degree >= 3 ||
                  (view.k > 0.6 && visibleNodes.length <= 90);
                const label = node.title.length > 20 ? `${node.title.slice(0, 19)}…` : node.title;
                return (
                  <G key={node.id} opacity={dimmed ? 0.3 : 1}>
                    <Circle
                      cx={point.x}
                      cy={point.y}
                      r={radius}
                      fill={node.color}
                      fillOpacity={node.task?.done ? 0.4 : 0.9}
                      stroke={isSelected || matchIds.has(node.id) ? c.yellow : c.bg}
                      strokeWidth={(isSelected ? 3 : 1.5) / view.k}
                    />
                    {showLabel ? (
                      <SvgText
                        x={point.x}
                        y={point.y + radius + 13}
                        fontSize={11}
                        fill={isSelected ? c.text : c.muted}
                        textAnchor="middle"
                      >
                        {label}
                      </SvgText>
                    ) : null}
                  </G>
                );
              })}
            </G>
          </Svg>
        </View>
        {graph.nodes.length === 0 ? (
          <View style={local.empty} pointerEvents="none">
            <Text style={local.emptyText}>{t.graphEmpty}</Text>
          </View>
        ) : visibleNodes.length === 0 ? (
          <View style={local.empty} pointerEvents="none">
            <Text style={local.emptyText}>{t.graphNoMatches}</Text>
          </View>
        ) : null}
      </View>
        <View style={local.zoomControls}>
          <Pressable
            onPress={() => zoomBy(1.25)}
            accessibilityLabel={t.graphZoomIn}
            style={({ pressed }) => [local.zoomBtn, pressed && styles.pressed]}
          >
            <Text style={local.zoomText}>+</Text>
          </Pressable>
          <Pressable
            onPress={() => zoomBy(0.8)}
            accessibilityLabel={t.graphZoomOut}
            style={({ pressed }) => [local.zoomBtn, pressed && styles.pressed]}
          >
            <Text style={local.zoomText}>−</Text>
          </Pressable>
        </View>
      </View>

      {selected ? (
        <View style={local.panel}>
          <ScrollView contentContainerStyle={local.panelContent} keyboardShouldPersistTaps="handled">
            <View style={local.panelHeader}>
              <View style={[local.dot, { backgroundColor: selected.color, marginTop: 7 }]} />
              <Text style={local.panelTitle}>{selected.title}</Text>
              <Pressable
                onPress={() => {
                  setSelectedId(null);
                  setFocus(false);
                  setConnectOpen(false);
                }}
                accessibilityLabel={t.graphClose}
                hitSlop={8}
                style={({ pressed }) => [local.closeBtn, pressed && styles.pressed]}
              >
                <Text style={local.closeText}>✕</Text>
              </Pressable>
            </View>
            <View style={local.metaRow}>
              <View style={local.typeChip}>
                <Text style={local.typeChipText}>{typeLabel(selected.type)}</Text>
              </View>
              {selected.source ? (
                <Text style={local.metaText}>
                  {t.source}: {nodeById.get(`source:${selected.source}`)?.title ?? selected.source}
                </Text>
              ) : null}
            </View>
            {metadata(selected).map((line) => (
              <Text key={line} style={local.metaText}>{line}</Text>
            ))}
            <View style={local.actions}>
              <Pressable
                onPress={() => openOriginal(selected)}
                style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
              >
                <Text style={styles.smallBtnPrimaryText}>{t.graphOpenOriginal}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const next = !focus;
                  setFocus(next);
                  fitView(
                    positionsRef.current,
                    next ? neighborsOf(selected.id) : undefined,
                  );
                }}
                accessibilityState={{ selected: focus }}
                style={({ pressed }) => [styles.smallBtn, focus && styles.chipOn, pressed && styles.pressed]}
              >
                <Text style={[styles.smallBtnText, focus && styles.chipTextOn]}>
                  {focus ? t.graphShowAll : t.graphFocusNeighbors}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setConnectOpen(!connectOpen)}
                accessibilityState={{ selected: connectOpen }}
                style={({ pressed }) => [styles.smallBtn, connectOpen && styles.chipOn, pressed && styles.pressed]}
              >
                <Text style={[styles.smallBtnText, connectOpen && styles.chipTextOn]}>
                  + {t.graphConnect}
                </Text>
              </Pressable>
            </View>

            {connectOpen ? (
              <>
                <Text style={local.sectionLabel}>{t.graphConnect}</Text>
                <View style={[local.chipRow, { flexWrap: 'wrap' }]}>
                  {RELATION_TYPES.map((type) =>
                    chip(relationLabel(type), connectType === type, () => setConnectType(type)),
                  )}
                </View>
                <TextInput
                  keyboardAppearance="dark"
                  selectionColor={c.yellow}
                  cursorColor={c.yellow}
                  value={connectQuery}
                  onChangeText={setConnectQuery}
                  placeholder={t.graphSearchTarget}
                  placeholderTextColor={c.faint}
                  style={styles.input}
                />
                <Text style={local.metaText}>{t.graphSelectTarget}</Text>
                {connectTargets.length === 0 ? (
                  <Text style={local.metaText}>{t.graphNoMatches}</Text>
                ) : (
                  connectTargets.map((node) => (
                    <Pressable
                      key={node.id}
                      onPress={() => setConnectTargetId(node.id)}
                      accessibilityState={{ selected: connectTargetId === node.id }}
                      style={({ pressed }) => [
                        local.targetRow,
                        connectTargetId === node.id && local.targetRowOn,
                        pressed && styles.rowPressed,
                      ]}
                    >
                      <View style={[local.dot, { backgroundColor: node.color }]} />
                      <Text style={local.relatedTitle} numberOfLines={1}>{node.title}</Text>
                      <Text style={local.relatedType}>{typeLabel(node.type)}</Text>
                    </Pressable>
                  ))
                )}
                <Pressable
                  onPress={() => void createConnection()}
                  disabled={!connectTargetId || busy || duplicateConnection}
                  style={({ pressed }) => [
                    styles.smallBtn,
                    styles.smallBtnPrimary,
                    (!connectTargetId || busy || duplicateConnection) && { opacity: 0.45 },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.smallBtnPrimaryText}>
                    {duplicateConnection
                      ? t.graphAlreadyConnected
                      : busy
                        ? t.pleaseWait
                        : t.graphCreateConnection}
                  </Text>
                </Pressable>
              </>
            ) : null}

            <Text style={local.sectionLabel}>{t.graphRelated}</Text>
            {relatedEdges.length === 0 ? (
              <Text style={local.metaText}>{t.graphNoRelated}</Text>
            ) : (
              relatedEdges.map(({ edge, other, outgoing }) => (
                <View key={edge.id} style={local.relatedRow}>
                  <Pressable
                    onPress={() => selectNode(other.id, true)}
                    style={({ pressed }) => [local.relatedMain, pressed && styles.rowPressed]}
                  >
                    <View style={[local.dot, { backgroundColor: other.color }]} />
                    <Text style={local.relatedTitle} numberOfLines={1}>{other.title}</Text>
                    <Text style={local.relatedType}>
                      {outgoing ? '→' : '←'} {relationLabel(edge.type)}
                    </Text>
                  </Pressable>
                  {edge.manual ? (
                    <Pressable
                      onPress={() => void removeConnection(edge)}
                      disabled={busy}
                      accessibilityLabel={t.graphRemoveConnection}
                      hitSlop={8}
                      style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallBtnText}>✕</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
