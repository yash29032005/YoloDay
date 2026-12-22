import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Text, View } from 'react-native';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetTextInput,
  BottomSheetView,
} from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { addDaysKey, formatShortDay } from '../utils/date';
import { tagColorHex } from '../utils/tags';

/** Chick floating add button. The mascot's main home. */
export function QuickAddFab({
  styles,
  label,
  onPress,
}: {
  styles: YoloDayApp['styles'];
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.fab, pressed && styles.pressed]}
    >
      <Image
        source={require('../../assets/duck.png')}
        style={styles.fabChick}
        resizeMode="contain"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <View style={styles.fabPlus} pointerEvents="none">
        <Text style={styles.fabPlusText}>+</Text>
      </View>
    </Pressable>
  );
}

type Props = Pick<
  YoloDayApp,
  | 't' | 'styles' | 'c' | 'lang' | 'todayKey' | 'selectedDate' | 'tagDefs'
  | 'filterTagNames' | 'addTaskWith'
> & { visible: boolean; onClose: () => void };

/** Quick add: keyboard already up, date chips, tag picker. */
export function QuickAddSheet(props: Props) {
  const { t, styles, c, lang, todayKey, selectedDate, tagDefs, filterTagNames, addTaskWith, visible, onClose } = props;
  const ref = useRef<BottomSheetModal>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(selectedDate);
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    if (visible) {
      setTitle('');
      setDate(selectedDate);
      setTags([]);
      ref.current?.present();
    } else {
      ref.current?.dismiss();
    }
  }, [visible, selectedDate]);

  const dateChips = useMemo(
    () =>
      [0, 1, 2, 3, 4, 5, 6].map((offset) => {
        const d = addDaysKey(todayKey, offset);
        return {
          date: d,
          label: offset === 0 ? t.today : offset === 1 ? t.tomorrow : formatShortDay(lang, d),
        };
      }),
    [todayKey, lang, t],
  );

  const submit = () => {
    if (!addTaskWith(title, date, tags)) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onClose();
  };

  const renderBackdrop = (backdropProps: BottomSheetBackdropProps) => (
    <BottomSheetBackdrop
      {...backdropProps}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      pressBehavior="close"
    />
  );

  return (
    <BottomSheetModal
      ref={ref}
      enableDynamicSizing
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheetBackground}
      handleIndicatorStyle={styles.sheetHandle}
      onDismiss={onClose}
      accessibilityLabel={t.quickAdd}
    >
      <BottomSheetView style={styles.sheetContent}>
        <Text style={styles.sheetTitle} accessibilityRole="header">{t.addTaskTitle}</Text>
        <BottomSheetTextInput
          autoFocus
          value={title}
          onChangeText={setTitle}
          onSubmitEditing={submit}
          placeholder={t.addTask}
          placeholderTextColor={c.faint}
          selectionColor={c.yellow}
          cursorColor={c.yellow}
          returnKeyType="done"
          accessibilityLabel={t.addTask}
          style={styles.modalInput}
        />
        <View>
          <Text style={styles.modalLabel}>{t.pickDate}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionRow}>
            {dateChips.map((chip) => (
              <Pressable
                key={chip.date}
                onPress={() => setDate(chip.date)}
                accessibilityRole="radio"
                accessibilityState={{ selected: date === chip.date }}
                accessibilityLabel={chip.label}
                style={({ pressed }) => [
                  styles.chip,
                  date === chip.date && styles.chipOn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.chipText, date === chip.date && styles.chipTextOn]}>
                  {chip.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
        {filterTagNames.length > 0 ? (
          <View>
            <Text style={styles.modalLabel}>{t.pickTags}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionRow}>
              {filterTagNames.map((tag) => {
                const selected = tags.includes(tag);
                const hex = tagColorHex(tag, tagDefs);
                return (
                  <Pressable
                    key={tag}
                    onPress={() =>
                      setTags((v) => (selected ? v.filter((x) => x !== tag) : [...v, tag]))
                    }
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={tag}
                    style={({ pressed }) => [
                      styles.tagChip,
                      styles.tagChipDetail,
                      { backgroundColor: `${hex}26`, borderColor: selected ? hex : `${hex}59` },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={[styles.tagDot, { backgroundColor: hex }]} />
                    <Text style={styles.tagChipDetailText}>{tag}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        <Pressable
          onPress={submit}
          disabled={!title.trim()}
          accessibilityRole="button"
          accessibilityLabel={t.add}
          accessibilityState={{ disabled: !title.trim() }}
          style={({ pressed }) => [
            styles.addBtn,
            (!title.trim() || pressed) && styles.pressed,
          ]}
        >
          <Text style={styles.addBtnText}>{t.add}</Text>
        </Pressable>
      </BottomSheetView>
    </BottomSheetModal>
  );
}
