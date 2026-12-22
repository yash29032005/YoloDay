import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { MonthGrid } from '../components/MonthGrid';
import { QuickAddButton, QuickAddSheet } from '../components/QuickAddSheet';
import { TagFilter } from '../components/TagFilter';
import { CrossDayTaskRow, DayDropProvider, DayDropTarget } from '../components/DayDrop';
import { ChickEmptyState, ProgressBar } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { addDaysKey, formatDayLabel, formatShortDay, localeFor, parseDateKey, startOfWeekKey } from '../utils/date';

type Props = Pick<
  YoloDayApp,
  | 'lang' | 'selectedDate' | 'setSelectedDate' | 'todayKey' | 't' | 'styles'
  | 'shiftMonth' | 'visibleSelectedTasks' | 'visibleDone' | 'name' | 'tagDefs'
  | 'tagFilter' | 'setTagFilter' | 'c' | 'tagCounts' | 'filterTagNames'
  | 'tasks' | 'matchesTagFilter' | 'toggleTaskWithUndo' | 'deleteTaskWithUndo'
  | 'rescheduleTaskWithUndo' | 'openDetail' | 'addTaskWith'
  | 'integrationsError'
>;

// Calendar: month/week toggle, selected day's tasks below (swipeable rows).
export function CalendarScreen(props: Props) {
  const {
    lang, selectedDate, setSelectedDate, todayKey, t, styles, shiftMonth,
    visibleSelectedTasks, visibleDone, tasks, matchesTagFilter, integrationsError,
  } = props;
  const [mode, setMode] = useState<'month' | 'week'>('month');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  const shift = (dir: 1 | -1) => {
    if (mode === 'month') shiftMonth(dir);
    else setSelectedDate((v) => addDaysKey(v, dir * 7));
  };

  const weekDays = Array.from({ length: 7 }, (_, i) =>
    addDaysKey(startOfWeekKey(selectedDate), i),
  );

  return (
    <DayDropProvider>
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" scrollEnabled={!dragging}>
        <View style={styles.settingsHeader}>
          <Text style={styles.settingsTitle} accessibilityRole="header">{t.calendar}</Text>
          <QuickAddButton styles={styles} label={t.quickAdd} onPress={() => setQuickAddOpen(true)} />
        </View>

        {integrationsError ? (
          <View style={styles.banner} accessibilityLiveRegion="polite">
            <Text style={styles.bannerText}>{t.syncErrorBanner}</Text>
          </View>
        ) : null}

        <View style={styles.segmented} accessibilityRole="tablist">
          {(['month', 'week'] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => setMode(m)}
              accessibilityRole="tab"
              accessibilityLabel={m === 'month' ? t.month : t.week}
              accessibilityState={{ selected: mode === m }}
              style={({ pressed }) => [
                styles.segment,
                mode === m && styles.segmentOn,
                pressed && mode !== m && styles.ghostPressed,
              ]}
            >
              <Text style={[styles.segmentText, mode === m && styles.segmentTextOn]}>
                {m === 'month' ? t.month : t.week}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.navRow}>
          <Pressable
            onPress={() => shift(-1)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.previous}
            style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
          >
            <Text style={styles.navBtnText}>‹</Text>
          </Pressable>
          <Text style={styles.navLabel}>
            {parseDateKey(selectedDate).toLocaleDateString(localeFor(lang), {
              month: 'long',
              year: 'numeric',
            })}
          </Text>
          <Pressable
            onPress={() => shift(1)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.next}
            style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
          >
            <Text style={styles.navBtnText}>›</Text>
          </Pressable>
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
        </View>

        <TagFilter {...props} />

        {mode === 'month' ? (
          <MonthGrid {...props} openDay={setSelectedDate} />
        ) : (
          <View style={styles.weekStrip}>
            {weekDays.map((date) => {
              const items = tasks.filter(
                (task) => task.date === date && matchesTagFilter(task),
              );
              const open = items.filter((task) => !task.done).length;
              const isSelected = date === selectedDate;
              const isToday = date === todayKey;
              return (
                <DayDropTarget key={date} date={date} style={{ flex: 1 }}>
                <Pressable
                  onPress={() => setSelectedDate(date)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={formatDayLabel(lang, date)}
                  style={({ pressed }) => [
                    styles.weekDayCell,
                    isSelected && styles.weekDayCellSelected,
                    isToday && !isSelected && styles.weekDayCellToday,
                    pressed && !isSelected && styles.ghostPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.monthWeekday,
                      isSelected && styles.monthDayNumSelected,
                    ]}
                  >
                    {parseDateKey(date).toLocaleDateString(localeFor(lang), {
                      weekday: 'narrow',
                    })}
                  </Text>
                  <Text
                    style={[
                      styles.monthDayNum,
                      isSelected && styles.monthDayNumSelected,
                      isToday && !isSelected && styles.monthDayNumToday,
                    ]}
                  >
                    {parseDateKey(date).getDate()}
                  </Text>
                  <View style={styles.monthDots}>
                    {Array.from({ length: Math.min(open, 3) }, (_, i) => (
                      <View
                        key={i}
                        style={[styles.monthDot, isSelected && styles.monthDotSelected]}
                      />
                    ))}
                    {open > 3 ? (
                      <Text style={[styles.monthCount, isSelected && styles.monthDayNumSelected]}>
                        {open}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
                </DayDropTarget>
              );
            })}
          </View>
        )}

        <View style={styles.progressRow}>
          <Text style={styles.progressText}>{formatShortDay(lang, selectedDate)}</Text>
          <ProgressBar
            done={visibleDone}
            total={visibleSelectedTasks.length}
            styles={styles}
            label={`${visibleDone}/${visibleSelectedTasks.length} ${t.done}`}
          />
          <Text style={styles.progressText}>
            {visibleDone}/{visibleSelectedTasks.length} {t.done}
          </Text>
        </View>

        <View style={styles.dayCard}>
          {visibleSelectedTasks.length === 0 ? (
            <ChickEmptyState styles={styles} title={t.nothing} sub={t.nothingSub} />
          ) : (
            visibleSelectedTasks.map((task, i) => (
              <CrossDayTaskRow
                key={task.id}
                task={task}
                index={i}
                rowProps={props}
                onDrop={props.rescheduleTaskWithUndo}
                onDraggingChange={setDragging}
              />
            ))
          )}
        </View>
      </ScrollView>

      <QuickAddSheet {...props} visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
    </View>
    </DayDropProvider>
  );
}
