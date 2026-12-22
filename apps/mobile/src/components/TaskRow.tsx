import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { COLOR, MOTION } from '../theme';
import type { Task } from '../types';
import { tagColorHex } from '../utils/tags';
import { formatTaskTime, orderedTaskTags, taskTagLabel } from '../utils/tasks';
import { addDaysKey, dateKey, formatShortDay } from '../utils/date';
import { IntegrationBrandIcon } from './IntegrationBrandIcon';

const SWIPE_COMPLETE = 72;
const ACTIONS_WIDTH = 68;
const SPRING = { damping: 22, stiffness: 260, mass: 0.7 };

const SOURCE_ICON: Record<string, string> = {
  calendar: 'google-calendar',
  'google-calendar': 'google-calendar',
  jira: 'jira',
  notion: 'notion',
  slack: 'slack',
  github: 'github',
  gitlab: 'gitlab',
  confluence: 'confluence',
  outlook: 'outlook',
};

/** Checkbox whose tick draws itself (stroke dash) when completed. */
function AnimatedCheck({ done, styles }: { done: boolean; styles: YoloDayApp['styles'] }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    progress.value = reduced
      ? done ? 1 : 0
      : withTiming(done ? 1 : 0, { duration: MOTION.base });
  }, [done, progress, reduced]);
  const tickStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.6 + progress.value * 0.4 }],
  }));
  const boxStyle = useAnimatedStyle(() => ({
    backgroundColor: progress.value > 0.5 ? COLOR.accent : COLOR.transparent,
    borderColor: progress.value > 0.5 ? COLOR.accent : COLOR.textMuted,
  }));
  return (
    <Animated.View style={[styles.check, boxStyle]}>
      <Animated.View style={tickStyle}>
        <Svg width={14} height={14} viewBox="0 0 24 24">
          <Path
            d="M4 12.5 9.5 18 20 6.5"
            fill="none"
            stroke={COLOR.onAccent}
            strokeWidth={3.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}

type MetaIconKind = 'calendar' | 'clock' | 'tag';

/** Tiny outline icon for the meta line (date / time / tag). */
function MetaIcon({ kind, color }: { kind: MetaIconKind; color: string }) {
  const common = {
    fill: 'none', stroke: color, strokeWidth: 2,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
  };
  return (
    <Svg width={12} height={12} viewBox="0 0 24 24">
      {kind === 'calendar' ? (
        <>
          <Rect x={3} y={5} width={18} height={16} rx={2} {...common} />
          <Path d="M3 10h18M8 3v4M16 3v4" {...common} />
        </>
      ) : kind === 'clock' ? (
        <>
          <Circle cx={12} cy={12} r={9} {...common} />
          <Path d="M12 7v5l3 2" {...common} />
        </>
      ) : (
        <>
          <Path d="M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z" {...common} />
          <Circle cx={7} cy={7} r={1.4} fill={color} stroke="none" />
        </>
      )}
    </Svg>
  );
}

export type TaskRowProps = Pick<
  YoloDayApp,
  | 'name' | 'lang' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 't' | 'styles'
  | 'toggleTaskWithUndo' | 'deleteTaskWithUndo'
  | 'openDetail'
> & {
  task: Task;
  index: number;
  /** Long-press drag is owned by the list; rows without it open move sheet. */
  dragGesture?: ReturnType<typeof Gesture.Pan>;
  onLongPressFallback?: () => void;
};

// One task row: tap edits, checkbox toggles, swipe right completes,
// swipe left reveals delete, long-press drags (reorder or another day).
export function TaskRow(props: TaskRowProps) {
  const {
    lang, tagDefs, tagFilter, setTagFilter, t, styles, toggleTaskWithUndo,
    deleteTaskWithUndo, openDetail,
    task, index, dragGesture, onLongPressFallback,
  } = props;
  const reduced = useReducedMotion();
  const translateX = useSharedValue(0);
  const strike = useSharedValue(task.done ? 1 : 0);

  useEffect(() => {
    strike.value = reduced
      ? task.done ? 1 : 0
      : withTiming(task.done ? 1 : 0, { duration: MOTION.base });
  }, [task.done, strike, reduced]);

  const close = () => {
    translateX.value = reduced ? 0 : withSpring(0, SPRING);
  };
  const complete = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleTaskWithUndo(task.id);
  };
  const remove = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    close();
    deleteTaskWithUndo(task.id);
  };
  const swipe = Gesture.Pan()
    .activeOffsetX([-18, 18])
    .failOffsetY([-14, 14])
    .onUpdate((e) => {
      translateX.value = Math.max(-ACTIONS_WIDTH, Math.min(120, e.translationX));
    })
    .onEnd((e) => {
      if (e.translationX > SWIPE_COMPLETE && !task.done) {
        translateX.value = reduced ? 0 : withSpring(0, SPRING);
        runOnJS(complete)();
      } else if (e.translationX < -48) {
        translateX.value = reduced ? -ACTIONS_WIDTH : withSpring(-ACTIONS_WIDTH, SPRING);
      } else {
        translateX.value = reduced ? 0 : withSpring(0, SPRING);
      }
    });

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  const strikeStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: strike.value }],
    opacity: strike.value,
  }));
  const completeBgStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, translateX.value / SWIPE_COMPLETE)),
  }));

  const sourceKey = task.source ? SOURCE_ICON[task.source.toLowerCase()] : undefined;
  const today = dateKey();
  const dateLabel =
    task.date === today ? t.today
    : task.date === addDaysKey(today, 1) ? t.tomorrow
    : task.date === addDaysKey(today, -1) ? t.yesterday
    : formatShortDay(lang, task.date);
  const metaDim = task.done ? COLOR.textFaint : undefined;

  const content = (
    <View style={styles.swipeWrap}>
      <Animated.View style={[styles.swipeCompleteBg, completeBgStyle]} pointerEvents="none">
        <Text style={styles.swipeCompleteText}>✓ {t.completeTask}</Text>
      </Animated.View>
      <View style={styles.swipeActions}>
        <Pressable
          onPress={remove}
          accessibilityRole="button"
          accessibilityLabel={t.deleteTask}
          style={[styles.swipeAction, styles.swipeActionDelete]}
        >
          <Text style={styles.swipeActionText}>✕ {t.deleteTask}</Text>
        </Pressable>
      </View>
      <Animated.View style={rowStyle}>
        <Pressable
          onPress={() => openDetail(task)}
          onLongPress={dragGesture ? undefined : onLongPressFallback}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel={task.title}
          accessibilityHint={t.reorderHint}
          accessibilityActions={[
            { name: 'activate', label: t.editTask },
            ...(task.done ? [] : [{ name: 'complete', label: t.completeTask }]),
            { name: 'delete', label: t.deleteTask },
          ]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'complete') complete();
            if (e.nativeEvent.actionName === 'delete') remove();
          }}
          style={({ pressed }) => [
            styles.task,
            index > 0 && styles.taskDivider,
            pressed && styles.rowPressed,
          ]}
        >
          <Pressable
            onPress={() => {
              if (!task.done) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              toggleTaskWithUndo(task.id);
            }}
            hitSlop={12}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: task.done }}
            accessibilityLabel={task.title}
          >
            <AnimatedCheck done={task.done} styles={styles} />
          </Pressable>
          <View style={styles.taskBody}>
            <View style={styles.taskTitleRow}>
              <View style={styles.taskTitleWrap}>
                <Text
                  numberOfLines={2}
                  style={[styles.taskText, task.done && styles.taskDone]}
                >
                  {task.title}
                </Text>
                <Animated.View style={[styles.strikeLine, strikeStyle]} pointerEvents="none" />
              </View>
            </View>
            <View style={styles.taskMetaRow}>
              <View style={styles.taskMetaItem}>
                <MetaIcon kind="calendar" color={metaDim ?? COLOR.success} />
                <Text numberOfLines={1} style={[styles.taskMetaText, { color: metaDim ?? COLOR.success }]}>
                  {dateLabel}
                </Text>
              </View>
              {task.time ? (
                <View style={styles.taskMetaItem}>
                  <MetaIcon kind="clock" color={metaDim ?? COLOR.accent} />
                  <Text numberOfLines={1} style={[styles.taskMetaText, { color: metaDim ?? COLOR.accent }]}>
                    {formatTaskTime(task.time)}
                  </Text>
                </View>
              ) : null}
              {orderedTaskTags(task.tags).slice(0, 2).map((tag) => {
                const hex = metaDim ?? tagColorHex(tag, tagDefs);
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setTagFilter(tag)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityState={{ selected: tagFilter === tag }}
                    accessibilityLabel={t.filterByTag.replace('{name}', tag)}
                    style={({ pressed }) => [styles.taskMetaItem, pressed && styles.pressed]}
                  >
                    <MetaIcon kind="tag" color={hex} />
                    <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.taskMetaText, { color: hex }]}>
                      {taskTagLabel(tag)}
                    </Text>
                  </Pressable>
                );
              })}
              {sourceKey ? (
                <View style={styles.sourceIcon} accessibilityLabel={task.source}>
                  <IntegrationBrandIcon providerKey={sourceKey} size={13} />
                </View>
              ) : null}
            </View>
          </View>
          <Pressable
            onPress={() => openDetail(task)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.editTask}
            style={({ pressed }) => [styles.editBtn, pressed && styles.pressed]}
          >
            <Text style={styles.editBtnText}>✎</Text>
          </Pressable>
        </Pressable>
      </Animated.View>
    </View>
  );

  const gesture = dragGesture ? Gesture.Simultaneous(swipe, dragGesture) : swipe;
  return <GestureDetector gesture={gesture}>{content}</GestureDetector>;
}
