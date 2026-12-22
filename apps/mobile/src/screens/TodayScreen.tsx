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
import { CrossDayTaskRow, DayDropProvider, DayDropTarget } from '../components/DayDrop';
import { DraggableTaskList } from '../components/DraggableTaskList';
import { QuickAddButton, QuickAddSheet } from '../components/QuickAddSheet';
import { TagFilter } from '../components/TagFilter';
import { ChickEmptyState, InfoButton, ProgressBar, TaskSkeleton, ViewModeIcon } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { ViewMode } from '../types';
import { addDaysKey, formatDayLabel, formatShortDay, localeFor, parseDateKey, startOfWeekKey } from '../utils/date';
import { sortDayTasks } from '../utils/tasks';

type Props = Pick<
  YoloDayApp,
  | 'setPage' | 'lang' | 'tasks' | 'tagFilter' | 'showInfo' | 'viewMode'
  | 'setViewMode' | 'selectedDate' | 'setSelectedDate' | 'todayKey' | 'c' | 't'
  | 'styles' | 'shiftPeriod' | 'openDay' | 'selectedTasks' | 'done'
  | 'matchesTagFilter' | 'visibleSelectedTasks' | 'name' | 'tagDefs'
  | 'setTagFilter' | 'toggleTaskWithUndo' | 'deleteTaskWithUndo'
  | 'rescheduleTaskWithUndo' | 'reorderTasks' | 'addTaskWith' | 'openDetail'
  | 'tagCounts' | 'filterTagNames' | 'integrationsError' | 'busy'
>;

// Today: large title, animated progress, tag chips, swipeable task list.
// Swipe the header left/right to change day; rows swipe for actions.
export function TodayScreen(props: Props) {
  const {
    setPage, lang, tasks, tagFilter, showInfo, viewMode, setViewMode,
    selectedDate, setSelectedDate, todayKey, c, t, styles, shiftPeriod,
    openDay, selectedTasks, done, matchesTagFilter, visibleSelectedTasks,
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

  return (
    <DayDropProvider>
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
            <Text style={styles.date}>
              {viewMode === 'week'
                ? `${formatShortDay(lang, startOfWeekKey(selectedDate))} – ${formatShortDay(lang, addDaysKey(startOfWeekKey(selectedDate), 6))}`
                : formatDayLabel(lang, selectedDate)}
            </Text>
            <Text style={styles.title} accessibilityRole="header">
              {viewMode === 'day'
                ? selectedDate === todayKey
                  ? t.today
                  : parseDateKey(selectedDate).toLocaleDateString(localeFor(lang), {
                      weekday: 'long',
                    })
                : t.week}
            </Text>
            {viewMode === 'day' ? (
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
            ) : null}
          </Animated.View>
        </GestureDetector>

        {integrationsError ? (
          <View style={styles.banner} accessibilityLiveRegion="polite">
            <Text style={styles.bannerText}>{t.syncErrorBanner}</Text>
          </View>
        ) : null}

        <View style={styles.segmented} accessibilityRole="tablist">
          {(['day', 'week'] as ViewMode[]).map((mode) => (
            <Pressable
              key={mode}
              onPress={() => setViewMode(mode)}
              accessibilityRole="tab"
              accessibilityLabel={mode === 'day' ? t.day : t.week}
              accessibilityState={{ selected: viewMode === mode }}
              style={({ pressed }) => [
                styles.segment,
                viewMode === mode && styles.segmentOn,
                pressed && viewMode !== mode && styles.ghostPressed,
              ]}
            >
              <ViewModeIcon mode={mode} color={viewMode === mode ? c.text : c.muted} />
            </Pressable>
          ))}
        </View>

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
          <View style={styles.navSpacer} />
          {selectedDate !== todayKey ? (
            <Pressable
              onPress={() => setSelectedDate(todayKey)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.today}
              style={({ pressed }) => [styles.todayBtn, pressed && styles.ghostPressed]}
            >
              <Text style={styles.todayBtnText}>{t.today}</Text>
            </Pressable>
          ) : null}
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

        <TagFilter {...props} />

        {viewMode === 'day' && (
          <>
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
          </>
        )}

        {viewMode === 'week' &&
          Array.from({ length: 7 }, (_, i) =>
            addDaysKey(startOfWeekKey(selectedDate), i),
          ).map((date) => {
            const items = sortDayTasks(
              tasks.filter((task) => task.date === date && matchesTagFilter(task)),
            );
            const shown = items.slice(0, 4);
            const dayDone = items.filter((task) => task.done).length;
            return (
              <DayDropTarget
                key={date}
                date={date}
                style={[styles.dayCard, date === todayKey && styles.dayCardToday]}
              >
                <Pressable
                  onPress={() => openDay(date)}
                  accessibilityRole="button"
                  accessibilityLabel={formatShortDay(lang, date)}
                  style={({ pressed }) => [
                    styles.weekDayHeader,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.weekDayLabel,
                      date === todayKey && styles.weekDayLabelToday,
                    ]}
                  >
                    {formatShortDay(lang, date)}
                    {date === todayKey ? ` · ${t.today}` : ''}
                  </Text>
                  {items.length > 0 ? (
                    <ProgressBar
                      small
                      done={dayDone}
                      total={items.length}
                      styles={styles}
                      label={`${dayDone}/${items.length} ${t.done}`}
                    />
                  ) : null}
                  <Text style={styles.weekDayCount}>
                    {items.length ? `${dayDone}/${items.length}` : ''}
                  </Text>
                </Pressable>
                {items.length === 0 ? (
                  <Text style={styles.empty}>
                    {tagFilter ? t.noTasksWithTag : t.nothing}
                  </Text>
                ) : (
                  <>
                    {shown.map((task, i) => (
                      <CrossDayTaskRow
                        key={task.id}
                        task={task}
                        index={i}
                        rowProps={rowProps}
                        onDrop={props.rescheduleTaskWithUndo}
                        onDraggingChange={setDragging}
                      />
                    ))}
                    {items.length > shown.length ? (
                      <Pressable
                        onPress={() => openDay(date)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={t.moreTasks.replace(
                          '{count}',
                          String(items.length - shown.length),
                        )}
                      >
                        <Text style={styles.moreText}>
                          {t.moreTasks.replace(
                            '{count}',
                            String(items.length - shown.length),
                          )}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </DayDropTarget>
            );
          })}
      </ScrollView>

      <QuickAddSheet
        {...props}
        visible={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
      />
    </View>
    </DayDropProvider>
  );
}