import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { TIME_PICKER } from '../theme';
import { formatTaskTime } from '../utils/tasks';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const PERIODS = ['AM', 'PM'] as const;
// Opening the picker on an all-day task starts here, ready to scroll.
const DEFAULT_TIME = '09:00';

function toHHmm(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  let hour = hour12 % 12;
  if (period === 'PM') hour += 12;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** One snap-scrolling wheel column; centre row is the selection. */
function WheelColumn({
  labels,
  selectedIndex,
  active,
  styles,
  label,
  onSelect,
}: {
  labels: string[];
  selectedIndex: number;
  active: boolean;
  styles: YoloDayApp['styles'];
  label: string;
  onSelect: (index: number) => void;
}) {
  // RN 0.88 ScrollView is a function component; only scrollTo is needed.
  const ref = useRef<{ scrollTo: (o: { y: number; animated?: boolean }) => void } | null>(null);
  const itemHeight = TIME_PICKER.itemHeight;
  // Land on the selection whenever the picker opens.
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => {
      ref.current?.scrollTo({ y: selectedIndex * itemHeight, animated: false });
    }, 0);
    return () => clearTimeout(id);
    // selectedIndex is read at open time only; scrolling drives it after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  const settle = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.min(
      labels.length - 1,
      Math.max(0, Math.round(event.nativeEvent.contentOffset.y / itemHeight)),
    );
    if (index !== selectedIndex) {
      void Haptics.selectionAsync();
      onSelect(index);
    }
  };
  return (
    <ScrollView
      ref={(node) => { ref.current = node as typeof ref.current; }}
      style={styles.timeWheel}
      contentContainerStyle={styles.timeWheelContent}
      showsVerticalScrollIndicator={false}
      snapToInterval={itemHeight}
      decelerationRate="fast"
      nestedScrollEnabled
      onMomentumScrollEnd={settle}
      onScrollEndDrag={settle}
      accessibilityLabel={label}
    >
      {labels.map((text, index) => (
        <Pressable
          key={text}
          onPress={() => {
            ref.current?.scrollTo({ y: index * itemHeight, animated: true });
            if (index !== selectedIndex) {
              void Haptics.selectionAsync();
              onSelect(index);
            }
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: index === selectedIndex }}
          accessibilityLabel={`${label} ${text}`}
          style={styles.timeWheelItem}
        >
          <Text
            style={[
              styles.timeWheelText,
              index === selectedIndex && styles.timeWheelTextOn,
            ]}
          >
            {text}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * Time selector for the task edit sheet: tap the time to open hour /
 * minute / AM-PM wheels inline. No typing, no native module.
 * `value` is canonical 'HH:mm', null = all day.
 */
export function TimePicker({
  value,
  allDayLabel,
  styles,
  onChange,
}: {
  value: string | null;
  allDayLabel: string;
  styles: YoloDayApp['styles'];
  onChange: (time: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  // Keep an off-step minute (e.g. 6:37 from an integration) selectable
  // for this editing session instead of silently rounding it away.
  const [oddMinute] = useState(() => {
    const minute = value ? Number(value.slice(3, 5)) : 0;
    return minute % TIME_PICKER.minuteStep === 0 ? null : minute;
  });
  const minutes = Array.from(
    { length: 60 / TIME_PICKER.minuteStep },
    (_, i) => i * TIME_PICKER.minuteStep,
  );
  if (oddMinute !== null) {
    minutes.push(oddMinute);
    minutes.sort((a, b) => a - b);
  }
  const shown = value ?? DEFAULT_TIME;
  const hour24 = Number(shown.slice(0, 2));
  const minute = Number(shown.slice(3, 5));
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const emit = (h: number, m: number, p: 'AM' | 'PM') => onChange(toHHmm(h, m, p));

  return (
    <View style={styles.timePicker}>
      <View style={styles.addRow}>
        <Pressable
          onPress={() => {
            if (!open && value === null) onChange(DEFAULT_TIME);
            setOpen((v) => !v);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={value ? formatTaskTime(value) : allDayLabel}
          style={({ pressed }) => [
            styles.timePickerBtn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={value ? styles.timePickerValue : styles.timePickerPlaceholder}>
            {value ? formatTaskTime(value) : allDayLabel}
          </Text>
          <Text style={styles.timePickerChevron}>{open ? '⌃' : '⌄'}</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            onChange(null);
            setOpen(false);
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: value === null }}
          accessibilityLabel={allDayLabel}
          style={({ pressed }) => [
            styles.chip,
            styles.timeAllDayBtn,
            value === null && styles.chipOn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.chipText, value === null && styles.chipTextOn]}>
            {allDayLabel}
          </Text>
        </Pressable>
      </View>
      {open ? (
        <View style={styles.timeWheels}>
          <View style={styles.timeWheelBand} pointerEvents="none" />
          <WheelColumn
            labels={HOURS.map(String)}
            selectedIndex={HOURS.indexOf(hour12)}
            active={open}
            styles={styles}
            label="Hour"
            onSelect={(i) => emit(HOURS[i], minute, period)}
          />
          <Text style={styles.timeWheelColon}>:</Text>
          <WheelColumn
            labels={minutes.map((m) => String(m).padStart(2, '0'))}
            selectedIndex={minutes.indexOf(minute)}
            active={open}
            styles={styles}
            label="Minute"
            onSelect={(i) => emit(hour12, minutes[i], period)}
          />
          <WheelColumn
            labels={[...PERIODS]}
            selectedIndex={PERIODS.indexOf(period)}
            active={open}
            styles={styles}
            label="AM PM"
            onSelect={(i) => emit(hour12, minute, PERIODS[i])}
          />
        </View>
      ) : null}
    </View>
  );
}
