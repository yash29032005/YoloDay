import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatShortDay } from '../utils/date';

// Notes page.
export function NotesScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 't' | 'styles' | 'openNoteEditor' | 'togglePinNote' | 'sortedNotes'>) {
  const {
    setPage,
    lang,
    t,
    styles,
    openNoteEditor,
    togglePinNote,
    sortedNotes,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.notes}</Text>
        </Pressable>
      </View>

      <View style={styles.notesSectionHeader}>
        <Text style={styles.sectionLabel}>{t.notes}</Text>
        <Pressable
          onPress={() => openNoteEditor()}
          hitSlop={8}
          style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.smallBtnPrimaryText}>+ {t.addNote}</Text>
        </Pressable>
      </View>
      <View style={styles.dayCard}>
        {sortedNotes.length === 0 ? (
          <Text style={styles.empty}>{t.noNotes}</Text>
        ) : (
          sortedNotes.map((note, index) => (
            <Pressable
              key={note.id}
              onPress={() => openNoteEditor(note)}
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
                hitSlop={8}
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
