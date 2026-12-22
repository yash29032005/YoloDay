import {
  Pressable,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { DayDropTarget } from './DayDrop';
import { addDaysKey, dateKey, formatDayLabel, localeFor, parseDateKey, startOfWeekKey } from '../utils/date';

// Month grid; tap a day to open it.
export function MonthGrid(props: Pick<YoloDayApp, 'lang' | 'tasks' | 'selectedDate' | 'todayKey' | 'styles' | 'openDay' | 'matchesTagFilter'>) {
  const {
    lang,
    tasks,
    selectedDate,
    todayKey,
    styles,
    openDay,
    matchesTagFilter,
  } = props;
    const first = parseDateKey(selectedDate);
    first.setDate(1);
    const gridStart = startOfWeekKey(dateKey(first));
    const cells = Array.from({ length: 42 }, (_, i) => addDaysKey(gridStart, i));
    const month = first.getMonth();
    return (
      <View style={styles.dayCard}>
    <View style={styles.monthWeekHeader}>
      {Array.from({ length: 7 }, (_, i) =>
        addDaysKey(startOfWeekKey(todayKey), i),
      ).map((date) => (
        <Text key={date} style={styles.monthWeekday}>
          {parseDateKey(date).toLocaleDateString(localeFor(lang), {
            weekday: 'narrow',
          })}
        </Text>
      ))}
    </View>
    <View style={styles.monthGrid}>
      {cells.map((date) => {
        const items = tasks.filter(
          (task) => task.date === date && matchesTagFilter(task),
        );
        const open = items.filter((task) => !task.done).length;
        const inMonth = parseDateKey(date).getMonth() === month;
        const isToday = date === todayKey;
        const isSelected = date === selectedDate;
        return (
          <DayDropTarget key={date} date={date} style={styles.monthCell}>
          <Pressable
            onPress={() => openDay(date)}
            accessibilityLabel={formatDayLabel(lang, date)}
            style={({ pressed }) => [
              styles.monthCellInner,
              isSelected && styles.monthCellSelected,
              isToday && !isSelected && styles.monthCellToday,
              pressed && !isSelected && styles.ghostPressed,
            ]}
          >
            <Text
              style={[
                styles.monthDayNum,
                !inMonth && styles.monthDayNumMuted,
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
                  style={[
                    styles.monthDot,
                    isSelected && styles.monthDotSelected,
                  ]}
                />
              ))}
              {open > 3 ? (
                <Text
                  style={[
                    styles.monthCount,
                    isSelected && styles.monthDayNumSelected,
                  ]}
                >
                  {open}
                </Text>
              ) : null}
            </View>
          </Pressable>
          </DayDropTarget>
        );
      })}
    </View>
      </View>
    );
}
