import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { DraggableTaskList } from '../components/DraggableTaskList';
import { QuickAddButton, QuickAddSheet } from '../components/QuickAddSheet';
import { TagFilter } from '../components/TagFilter';
import { ChickEmptyState, InfoButton, ProgressBar, TaskSkeleton } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatDayLabel, localeFor, parseDateKey } from '../utils/date';

type Props = Pick<
  YoloDayApp,
  | 'setPage' | 'lang' | 'tasks' | 'tagFilter' | 'showInfo'
  | 'selectedDate' | 'setSelectedDate' | 'todayKey' | 'c' | 't'
  | 'styles' | 'shiftPeriod' | 'selectedTasks' | 'done'
  | 'visibleSelectedTasks' | 'name' | 'tagDefs'
  | 'setTagFilter' | 'toggleTaskWithUndo' | 'deleteTaskWithUndo'
  | 'rescheduleTaskWithUndo' | 'reorderTasks' | 'addTaskWith' | 'openDetail'
  | 'tagCounts' | 'filterTagNames' | 'integrationsError' | 'busy'
>;

// Today is day view only (Week lives in the Calendar tab).
// Header: date/title, then < Today > centered, then progress, then tags/list.
// Swipe the header left/right to change day; rows swipe for actions.
export function TodayScreen(props: Props) {
  const {
    setPage, lang, tasks, tagFilter, showInfo,
    selectedDate, setSelectedDate, todayKey, t, styles, shiftPeriod,
    selectedTasks, done, visibleSelectedTasks,
    integrationsError, busy,
  } = props;
  const reduced = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const headerX = useSharedValue(0);

  const total = selectedTasks.length;
  const allDone = total > 0 && done === total;
  const wasAllDone = useRef(false);
  const [hop, setHop] = useState(false);
  useEffect(() => {
    if (allDone && !wasAllDone.current) setHop(true);
    wasAllDone.current = allDone;
  }, [allDone]);

  const daySwipe = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-16, 16])
    .onUpdate((e) => {
      headerX.value = Math.max(-64, Math.min(64, e.translationX * 0.45));
    })
    .onEnd((e) => {
      headerX.value = reduced ? 0 : withSpring(0, { damping: 22, stiffness: 260 });
      if (e.translationX < -56) runOnJS(shiftPeriod)(1);
      else if (e.translationX > 56) runOnJS(shiftPeriod)(-1);
    });
  const headerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: headerX.value }],
  }));

  const rowProps = { ...props };
  const loading = busy !== null && tasks.length === 0;
  const isToday = selectedDate === todayKey;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!dragging}
      >
        <GestureDetector gesture={daySwipe}>
          <Animated.View style={[styles.header, headerStyle]}>
            <View style={styles.headerTop}>
              <Text style={styles.wordmark}>YoloDay</Text>
              <View style={styles.headerActions}>
                <QuickAddButton styles={styles} label={t.quickAdd} onPress={() => setQuickAddOpen(true)} />
                <Pressable
                  onPress={() => setPage('tags')}
                  style={({ pressed }) => [styles.notesBtn, pressed && styles.ghostPressed]}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t.tags}
                >
                  <Text style={styles.notesBtnText}>{t.tags}</Text>
                </Pressable>
              </View>
            </View>
            <Text style={styles.date}>{formatDayLabel(lang, selectedDate)}</Text>
            <Text style={styles.title} accessibilityRole="header">
              {isToday
                ? t.today
                : parseDateKey(selectedDate).toLocaleDateString(localeFor(lang), {
                    weekday: 'long',
                  })}
            </Text>
          </Animated.View>
        </GestureDetector>

        <View style={styles.navRow}>
          <Pressable
            onPress={() => shiftPeriod(-1)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.previous}
            style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
          >
            <Text style={styles.navBtnText}>‹</Text>
          </Pressable>
          <View style={styles.navCenter}>
            <Pressable
              onPress={() => setSelectedDate(todayKey)}
              disabled={isToday}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.today}
              accessibilityState={{ selected: isToday, disabled: isToday }}
              style={({ pressed }) => [
                styles.todayBtn,
                isToday && styles.todayBtnOn,
                pressed && !isToday && styles.ghostPressed,
              ]}
            >
              <Text style={[styles.todayBtnText, isToday && styles.todayBtnTextOn]}>
                {t.today}
              </Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() => shiftPeriod(1)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.next}
            style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
          >
            <Text style={styles.navBtnText}>›</Text>
          </Pressable>
        </View>

        <View style={styles.progressRow}>
          <ProgressBar
            done={done}
            total={total}
            styles={styles}
            label={`${done}/${total} ${t.done}`}
          />
          <Text style={styles.progressText}>
            {done}/{total} {t.done}
          </Text>
        </View>

        {integrationsError ? (
          <View style={styles.banner} accessibilityLiveRegion="polite">
            <Text style={styles.bannerText}>{t.syncErrorBanner}</Text>
          </View>
        ) : null}

        <TagFilter {...props} />

        <View style={styles.dayCard}>
          {loading ? (
            <TaskSkeleton styles={styles} label={t.loadingTasks} />
          ) : visibleSelectedTasks.length === 0 ? (
            <ChickEmptyState
              styles={styles}
              title={
                tagFilter && selectedTasks.length > 0 ? t.noTasksWithTag : t.nothing
              }
              sub={tagFilter ? undefined : t.nothingSub}
            />
          ) : (
            <DraggableTaskList
              tasks={visibleSelectedTasks}
              onReorder={props.reorderTasks}
              onDraggingChange={setDragging}
              rowProps={rowProps}
            />
          )}
          {allDone && !tagFilter ? (
            <ChickEmptyState styles={styles} title={t.allDone} hop={hop} />
          ) : null}
        </View>
        <View style={styles.hintRow}>
          <InfoButton
            styles={styles}
            label={t.moreInfo}
            onPress={() => showInfo(t.today, t.reorderHint)}
          />
        </View>
      </ScrollView>

      <QuickAddSheet
        {...props}
        visible={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
      />
    </View>
  );
}
