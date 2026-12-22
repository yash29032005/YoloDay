import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { COLOR } from '../theme';
import type { Task } from '../types';
import { TaskRow, type TaskRowProps } from './TaskRow';

type ViewNode = React.ElementRef<typeof View>;
type Rect = { x: number; y: number; width: number; height: number };

type DayDropContextValue = {
  activeDate: string | null;
  register: (date: string, node: ViewNode | null) => void;
  begin: (taskId: string) => void;
  update: (x: number, y: number) => void;
  finish: () => string | null;
};

const DayDropContext = createContext<DayDropContextValue | null>(null);

/**
 * Cross-day drag-and-drop: day sections / calendar cells register as drop
 * targets; a long-pressed task row follows the finger and drops onto the
 * highlighted day. This replaces the old move-to-next-day button.
 */
export function DayDropProvider({ children }: { children: ReactNode }) {
  const nodes = useRef(new Map<string, ViewNode>());
  const rects = useRef(new Map<string, Rect>());
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);

  const register = useCallback((date: string, node: ViewNode | null) => {
    if (node) nodes.current.set(date, node);
    else nodes.current.delete(date);
  }, []);

  const begin = useCallback((_taskId: string) => {
    rects.current.clear();
    nodes.current.forEach((node, date) => {
      node.measureInWindow((x, y, width, height) => {
        rects.current.set(date, { x, y, width, height });
      });
    });
  }, []);

  const update = useCallback((x: number, y: number) => {
    let found: string | null = null;
    rects.current.forEach((rect, date) => {
      if (
        x >= rect.x - 4 && x <= rect.x + rect.width + 4 &&
        y >= rect.y - 4 && y <= rect.y + rect.height + 4
      ) {
        found = date;
      }
    });
    if (found !== activeRef.current) {
      activeRef.current = found;
      setActiveDate(found);
      if (found) void Haptics.selectionAsync();
    }
  }, []);

  const finish = useCallback(() => {
    const date = activeRef.current;
    activeRef.current = null;
    setActiveDate(null);
    return date;
  }, []);

  return (
    <DayDropContext.Provider
      value={{ activeDate, register, begin, update, finish }}
    >
      {children}
    </DayDropContext.Provider>
  );
}

function useDayDrop() {
  const ctx = useContext(DayDropContext);
  if (!ctx) throw new Error('DayDrop components need DayDropProvider');
  return ctx;
}

/** A day section / calendar cell that accepts dropped tasks. */
export function DayDropTarget({
  date,
  style,
  children,
}: {
  date: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { activeDate, register } = useDayDrop();
  const active = activeDate === date;
  return (
    <View
      ref={(node) => register(date, node)}
      collapsable={false}
      style={[
        style,
        active && {
          borderColor: COLOR.accent,
          backgroundColor: COLOR.accentSoft,
        },
      ]}
    >
      {children}
    </View>
  );
}

type RowBase = Omit<
  TaskRowProps,
  'task' | 'index' | 'dragGesture' | 'onLongPressFallback'
>;

/** Task row that long-press drags onto another day target. */
export function CrossDayTaskRow({
  task,
  index,
  rowProps,
  onDrop,
  onDraggingChange,
}: {
  task: Task;
  index: number;
  rowProps: RowBase;
  onDrop: (taskId: string, date: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
}) {
  const { begin, update, finish } = useDayDrop();
  const reduced = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);

  const start = () => {
    setDragging(true);
    onDraggingChange?.(true);
    begin(task.id);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  };
  const end = () => {
    const date = finish();
    setDragging(false);
    onDraggingChange?.(false);
    if (date && date !== task.date) {
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      );
      onDrop(task.id, date);
    }
  };

  const gesture = Gesture.Pan()
    .activateAfterLongPress(350)
    .onStart(() => {
      tx.value = 0;
      ty.value = 0;
      runOnJS(start)();
    })
    .onUpdate((e) => {
      tx.value = e.translationX;
      ty.value = e.translationY;
      runOnJS(update)(e.absoluteX, e.absoluteY);
    })
    .onEnd(() => {
      tx.value = reduced ? 0 : withSpring(0, { damping: 22, stiffness: 260 });
      ty.value = reduced ? 0 : withSpring(0, { damping: 22, stiffness: 260 });
      runOnJS(end)();
    })
    .onFinalize(() => {
      tx.value = 0;
      ty.value = 0;
    });

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
    zIndex: dragging ? 20 : 0,
  }));

  return (
    <Animated.View style={style}>
      <View style={dragging ? rowProps.styles.taskDragging : undefined}>
        <TaskRow {...rowProps} task={task} index={index} dragGesture={gesture} />
      </View>
    </Animated.View>
  );
}
