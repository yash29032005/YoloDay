import { useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { EmptyState } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatShortDay } from '../utils/date';

// Notes: pinned first (hook sorts), search, chick empty state.
export function NotesScreen(
  props: Pick<YoloDayApp, 'lang' | 't' | 'styles' | 'c' | 'openNoteEditor' | 'togglePinNote' | 'sortedNotes'>,
) {
  const { lang, t, styles, c, openNoteEditor, togglePinNote, sortedNotes } = props;
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedNotes;
    return sortedNotes.filter(
      (note) =>
        note.title.toLowerCase().includes(q) || note.body.toLowerCase().includes(q),
    );
  }, [sortedNotes, query]);

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Text style={styles.settingsTitle} accessibilityRole="header">{t.notes}</Text>
      </View>

      <View style={styles.notesSectionHeader}>
        <Text style={styles.sectionLabel}>{t.notes}</Text>
        <Pressable
          onPress={() => openNoteEditor()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t.addNote}
          style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.smallBtnPrimaryText}>+ {t.addNote}</Text>
        </Pressable>
      </View>

      {sortedNotes.length > 0 ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t.searchNotes}
          placeholderTextColor={c.faint}
          selectionColor={c.yellow}
          cursorColor={c.yellow}
          returnKeyType="search"
          accessibilityLabel={t.searchNotes}
          style={styles.input}
        />
      ) : null}

      <View style={styles.dayCard}>
        {shown.length === 0 ? (
          <EmptyState
            variant="chick"
            styles={styles}
            title={query.trim() ? t.nothing : t.noNotes}
            sub={query.trim() ? undefined : t.nothingSub}
          />
        ) : (
          shown.map((note, index) => (
            <Pressable
              key={note.id}
              onPress={() => openNoteEditor(note)}
              accessibilityRole="button"
              accessibilityLabel={note.title.trim() || note.body.trim() || t.notes}
              style={({ pressed }) => [
                styles.noteRow,
                index > 0 && styles.taskDivider,
                pressed && styles.rowPressed,
              ]}
            >
              <View style={styles.noteMain}>
                <Text style={styles.noteTitle} numberOfLines={1}>
                  {note.title.trim() || note.body.trim()}
                </Text>
                {note.title.trim() && note.body.trim() ? (
                  <Text style={styles.noteBodyPreview} numberOfLines={2}>
                    {note.body.trim()}
                  </Text>
                ) : null}
                {note.date ? (
                  <Text style={styles.noteDate}>{formatShortDay(lang, note.date)}</Text>
                ) : null}
              </View>
              <Pressable
                onPress={() => togglePinNote(note)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityState={{ selected: note.pinned }}
                accessibilityLabel={note.pinned ? t.unpin : t.pin}
                style={[styles.pinBtn, note.pinned && styles.pinBtnOn]}
              >
                <Text style={[styles.pinBtnText, note.pinned && styles.pinBtnTextOn]}>
                  {note.pinned ? t.pinned : t.pin}
                </Text>
              </Pressable>
            </Pressable>
          ))
        )}
      </View>
    </ScrollView>
  );
}
