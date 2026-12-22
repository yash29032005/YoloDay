import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';

type Props = Pick<YoloDayApp, 't' | 'styles' | 'c' | 'selectedDate' | 'tagFilter' | 'addTaskWith'>;

/** Inline add row: type, press Enter or Add, task lands on the selected date. */
export function AddTaskRow({ t, styles, c, selectedDate, tagFilter, addTaskWith }: Props) {
  const [title, setTitle] = useState('');
  const canAdd = title.trim().length > 0;

  const submit = () => {
    if (!addTaskWith(title, selectedDate, tagFilter ? [tagFilter] : [])) return;
    setTitle('');
  };

  return (
    <View style={styles.addRow}>
      <TextInput
        value={title}
        onChangeText={setTitle}
        onSubmitEditing={submit}
        placeholder={t.addTask}
        placeholderTextColor={c.faint}
        selectionColor={c.yellow}
        cursorColor={c.yellow}
        returnKeyType="done"
        blurOnSubmit={false}
        accessibilityLabel={t.addTask}
        style={styles.input}
      />
      <Pressable
        onPress={submit}
        disabled={!canAdd}
        accessibilityRole="button"
        accessibilityLabel={t.add}
        accessibilityState={{ disabled: !canAdd }}
        style={({ pressed }) => [styles.addBtn, (!canAdd || pressed) && styles.pressed]}
      >
        <Text style={styles.addBtnText}>{t.add}</Text>
      </Pressable>
    </View>
  );
}
