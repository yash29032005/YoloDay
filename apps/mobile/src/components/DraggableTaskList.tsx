import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import Animated, {
  LinearTransition,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { MOTION } from '../theme';
import type { Task } from '../types';
import { TaskRow } from './TaskRow';
import type { TaskRowProps } from './TaskRow';

type RowBase = Omit<TaskRowProps, 'task' | 'index' | 'dragGesture' | 'onLongPressFallback'>;

/**
 * Long-press drag reorder. The dragged row follows the finger (shared
 * value, UI thread); siblings settle with a layout transition. Order is
 * reported once on drop and persisted by the hook. Done / needs-you
 * grouping in sortDayTasks still wins over manual order.
 */
export function DraggableTaskList({
  tasks,
  onReorder,
  onDraggingChange,
  rowProps,
}: {
  tasks: Task[];
  onReorder: (orderedIds: string[]) => void;
  onDraggingChange?: (dragging: boolean) => void;
  rowProps: RowBase;
}) {
  const reduced = useReducedMotion();
  const [order, setOrder] = useState<string[]>(tasks.map((t) => t.id));
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const heights = useRef(new Map<string, number>());
  const startOrder = useRef<string[]>([]);
  const dragY = useSharedValue(0);
  const draggingSV = useSharedValue<string | null>(null);

  // Follow external changes (sync, complete, filter) when not dragging.
  const idsKey = tasks.map((t) => t.id).join(',');
  useEffect(() => {
    if (!draggingId) setOrder(idsKey ? idsKey.split(',') : []);
  }, [idsKey, draggingId]);

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ordered = order.map((id) => byId.get(id)).filter((t): t is Task => !!t);
  const missing = tasks.filter((t) => !order.includes(t.id));
  const shown = [...ordered, ...missing];

  const startDrag = (id: string) => {
    startOrder.current = order;
    setDraggingId(id);
    draggingSV.value = id;
    onDraggingChange?.(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  };

  const moveDrag = (id: string, translationY: number) => {
    const base = startOrder.current.length ? startOrder.current : order;
    const from = base.indexOf(id);
    if (from < 0) return;
    let remaining = translationY;
    let to = from;
    while (remaining > 0 && to < base.length - 1) {
      const h = heights.current.get(base[to + 1]) ?? 56;
      if (remaining < h / 2) break;
      remaining -= h;
      to += 1;
    }
    while (remaining < 0 && to > 0) {
      const h = heights.current.get(base[to - 1]) ?? 56;
      if (-remaining < h / 2) break;
      remaining += h;
      to -= 1;
    }
    const next = [...base];
    next.splice(from, 1);
    next.splice(to, 0, id);
    setOrder((prev) => (prev.join(',') === next.join(',') ? prev : next));
  };

  const endDrag = () => {
    setOrder((prev) => {
      onReorder(prev);
      return prev;
    });
    setDraggingId(null);
    draggingSV.value = null;
    onDraggingChange?.(false);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  return (
    <View>
      {shown.map((task, index) => (
        <DraggableRow
          key={task.id}
          task={task}
          index={index}
          rowProps={rowProps}
          draggingId={draggingId}
          draggingSV={draggingSV}
          dragY={dragY}
          reduced={reduced}
          onMeasure={(h) => heights.current.set(task.id, h)}
          makeGesture={() =>
            Gesture.Pan()
              .activateAfterLongPress(350)
              .onStart(() => {
                dragY.value = 0;
                runOnJS(startDrag)(task.id);
              })
              .onUpdate((e) => {
                dragY.value = e.translationY;
                runOnJS(moveDrag)(task.id, e.translationY);
              })
              .onEnd(() => {
                dragY.value = reduced ? 0 : withSpring(0, { damping: 22, stiffness: 260 });
                runOnJS(endDrag)();
              })
              .onFinalize(() => {
                dragY.value = 0;
              })
          }
        />
      ))}
    </View>
  );
}

function DraggableRow({
  task,
  index,
  rowProps,
  draggingId,
  draggingSV,
  dragY,
  reduced,
  onMeasure,
  makeGesture,
}: {
  task: Task;
  index: number;
  rowProps: RowBase;
  draggingId: string | null;
  draggingSV: { value: string | null };
  dragY: { value: number };
  reduced: boolean;
  onMeasure: (height: number) => void;
  makeGesture: () => ReturnType<typeof Gesture.Pan>;
}) {
  const isDragging = draggingId === task.id;
  const style = useAnimatedStyle(() => {
    const active = draggingSV.value === task.id;
    return {
      transform: [
        { translateY: active ? dragY.value : 0 },
        { scale: active && !reduced ? 1.02 : 1 },
      ],
      zIndex: active ? 10 : 0,
    };
  });
  return (
    <Animated.View
      layout={reduced ? undefined : LinearTransition.duration(MOTION.base)}
      style={style}
      onLayout={(e) => onMeasure(e.nativeEvent.layout.height)}
    >
      <View style={isDragging ? rowProps.styles.taskDragging : undefined}>
        <TaskRow {...rowProps} task={task} index={index} dragGesture={makeGesture()} />
      </View>
    </Animated.View>
  );
}
