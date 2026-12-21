import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { MonthGrid } from '../components/MonthGrid';
import { TagFilter } from '../components/TagFilter';
import { ProgressBar } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatShortDay, localeFor, parseDateKey } from '../utils/date';

// Calendar page.
export function CalendarScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'selectedDate' | 'setSelectedDate' | 'todayKey' | 't' | 'styles' | 'shiftMonth' | 'done' | 'today' | 'visibleSelectedTasks' | 'visibleDone' | 'name' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 'c' | 'tagCounts' | 'filterTagNames' | 'tasks' | 'openDay' | 'matchesTagFilter'>) {
  const {
    setPage,
    lang,
    selectedDate,
    setSelectedDate,
    todayKey,
    t,
    styles,
    shiftMonth,
    visibleSelectedTasks,
    visibleDone,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.calendar}</Text>
        </Pressable>
      </View>

      <View style={styles.navRow}>
        <Pressable
          onPress={() => shiftMonth(-1)}
          hitSlop={8}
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
          onPress={() => shiftMonth(1)}
          hitSlop={8}
          accessibilityLabel={t.next}
          style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
        >
          <Text style={styles.navBtnText}>›</Text>
        </Pressable>
        {selectedDate !== todayKey ? (
          <Pressable
            onPress={() => setSelectedDate(todayKey)}
            hitSlop={8}
            style={({ pressed }) => [styles.todayBtn, pressed && styles.ghostPressed]}
          >
            <Text style={styles.todayBtnText}>{t.today}</Text>
          </Pressable>
        ) : null}
      </View>

      <TagFilter {...props} />
      <MonthGrid {...props} />
      {visibleSelectedTasks.length > 0 ? (
        <View style={styles.progressRow}>
          <Text style={styles.progressText}>
            {formatShortDay(lang, selectedDate)}
          </Text>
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
      ) : null}
    </ScrollView>
  );
}
