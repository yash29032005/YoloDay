import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { formatShortDay } from '../utils/date';
import { countdownWhen, daysBetween, noteColumns, noteInitials, notePreviewLines, noteTint } from '../utils/notes';

// Notes page.
export function NotesScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'todayKey' | 't' | 'styles' | 'openNoteEditor' | 'togglePinNote' | 'openCountdownEditor' | 'today' | 'sortedNotes' | 'sortedCountdowns'>) {
  const {
    setPage,
    lang,
    todayKey,
    t,
    styles,
    openNoteEditor,
    togglePinNote,
    openCountdownEditor,
    sortedNotes,
    sortedCountdowns,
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
        <Text style={styles.sectionLabel}>{t.countdowns}</Text>
        <Pressable
          onPress={() => openCountdownEditor()}
          hitSlop={8}
          style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.smallBtnPrimaryText}>+ {t.addCountdown}</Text>
        </Pressable>
      </View>
      {sortedCountdowns.length === 0 ? (
        <View style={styles.dayCard}>
          <Text style={styles.empty}>{t.noCountdowns}</Text>
        </View>
      ) : (
        <View style={styles.countdownGrid}>
          {sortedCountdowns.map((cd) => {
            const diff = daysBetween(todayKey, cd.targetDate);
            return (
              <Pressable
                key={cd.id}
                onPress={() => openCountdownEditor(cd)}
                style={({ pressed }) => [styles.countdownCard, pressed && styles.rowPressed]}
              >
                <Text style={styles.taskText} numberOfLines={2}>{cd.title}</Text>
                <View style={styles.countdownCardFoot}>
                  <Text style={styles.taskSource}>{formatShortDay(lang, cd.targetDate)}</Text>
                  <Text style={[styles.countdownWhen, diff < 0 && styles.countdownPast]}>
                    {countdownWhen(t, diff)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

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
      {sortedNotes.length === 0 ? (
        <View style={styles.dayCard}>
          <Text style={styles.empty}>{t.noNotes}</Text>
        </View>
      ) : (
        <View style={styles.notesGrid}>
          {noteColumns(sortedNotes).map((column, colIndex) => (
            <View key={colIndex} style={styles.notesColumn}>
              {column.map((note) => {
                const tint = noteTint(note);
                return (
                  <Pressable
                    key={note.id}
                    onPress={() => openNoteEditor(note)}
                    style={({ pressed }) => [
                      styles.noteCard,
                      { backgroundColor: `${tint}14`, borderColor: `${tint}33` },
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <View style={styles.noteCardHead}>
                      <View style={[styles.noteTile, { backgroundColor: `${tint}26`, borderColor: `${tint}40` }]}>
                        <Text style={[styles.noteTileText, { color: tint }]}>{noteInitials(note)}</Text>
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
                    </View>
                    <Text style={styles.noteCardTitle} numberOfLines={2}>
                      {note.title.trim() || note.body.trim()}
                    </Text>
                    {note.title.trim() && note.body.trim() ? (
                      <Text style={styles.noteBodyPreview} numberOfLines={notePreviewLines(note)}>
                        {note.body.trim()}
                      </Text>
                    ) : null}
                    {note.date ? (
                      <Text style={styles.noteCardDate}>{formatShortDay(lang, note.date)}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
