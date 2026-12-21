import {
  Pressable,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { noteInitials } from '../utils/notes';
import { tagColorHex } from '../utils/tags';

// Expandable Notes/Tags sections under the header.
export function ExplorerSections(props: Pick<YoloDayApp, 'setPage' | 'name' | 'notes' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 'notesSectionOpen' | 'setNotesSectionOpen' | 'tagsSectionOpen' | 'setTagsSectionOpen' | 't' | 'styles' | 'openNoteEditor' | 'sortedNotes' | 'tagCounts' | 'filterTagNames' | 'openTagTasks'>) {
  const {
    setPage,
    tagDefs,
    tagFilter,
    setTagFilter,
    notesSectionOpen,
    setNotesSectionOpen,
    tagsSectionOpen,
    setTagsSectionOpen,
    t,
    styles,
    openNoteEditor,
    sortedNotes,
    tagCounts,
    filterTagNames,
    openTagTasks,
  } = props;
  return (
    <View style={styles.explorerCard}>
      <Pressable
        onPress={() => setNotesSectionOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={t.notes}
        accessibilityState={{ expanded: notesSectionOpen }}
        style={({ pressed }) => [styles.explorerHeader, pressed && styles.ghostPressed]}
      >
        <Text style={styles.explorerLabel}>{t.notes}</Text>
        <Text style={styles.explorerCount}>{sortedNotes.length}</Text>
        <Text
          style={[styles.explorerChevron, notesSectionOpen && styles.explorerChevronOpen]}
        >
          ›
        </Text>
      </Pressable>
      {notesSectionOpen ? (
        <View style={styles.explorerBody}>
          {sortedNotes.length === 0 ? (
            <Text style={styles.explorerEmpty}>{t.noNotes}</Text>
          ) : (
            sortedNotes.slice(0, 5).map((note) => (
              <Pressable
                key={note.id}
                onPress={() => openNoteEditor(note)}
                accessibilityRole="button"
                accessibilityLabel={note.title.trim() || note.body.trim()}
                style={({ pressed }) => [
                  styles.explorerRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.noteTile}>
                  <Text style={styles.noteTileText}>{noteInitials(note)}</Text>
                </View>
                <Text numberOfLines={1} ellipsizeMode="tail" style={styles.explorerRowText}>
                  {note.title.trim() || note.body.trim()}
                </Text>
                {note.pinned ? (
                  <Text style={styles.explorerMeta}>{t.pinned}</Text>
                ) : null}
              </Pressable>
            ))
          )}
          {sortedNotes.length > 5 ? (
            <Pressable
              onPress={() => setPage('notes')}
              style={({ pressed }) => [styles.explorerRow, pressed && styles.rowPressed]}
            >
              <Text style={styles.explorerViewAll}>{t.viewAll} ›</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={styles.explorerDivider} />
      <Pressable
        onPress={() => setTagsSectionOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={t.tags}
        accessibilityState={{ expanded: tagsSectionOpen }}
        style={({ pressed }) => [styles.explorerHeader, pressed && styles.ghostPressed]}
      >
        <Text style={styles.explorerLabel}>{t.tags}</Text>
        <Text style={styles.explorerCount}>{filterTagNames.length}</Text>
        <Text
          style={[styles.explorerChevron, tagsSectionOpen && styles.explorerChevronOpen]}
        >
          ›
        </Text>
      </Pressable>
      {tagsSectionOpen ? (
        <View style={styles.explorerBody}>
          {filterTagNames.length === 0 ? (
            <Text style={styles.explorerEmpty}>{t.noTags}</Text>
          ) : (
            filterTagNames.slice(0, 5).map((name) => {
              const selected = tagFilter === name;
              return (
                <Pressable
                  key={name}
                  onPress={() => (selected ? setTagFilter(null) : openTagTasks(name))}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t.filterByTag.replace('{name}', name)}
                  style={({ pressed }) => [
                    styles.explorerRow,
                    selected && styles.explorerRowSelected,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.tagRowDot,
                      { backgroundColor: tagColorHex(name, tagDefs) },
                    ]}
                  />
                  <Text numberOfLines={1} ellipsizeMode="tail" style={styles.explorerRowText}>
                    {name}
                  </Text>
                  <Text style={styles.explorerMeta}>{tagCounts.get(name) ?? 0}</Text>
                </Pressable>
              );
            })
          )}
          {filterTagNames.length > 5 ? (
            <Pressable
              onPress={() => setPage('tags')}
              style={({ pressed }) => [styles.explorerRow, pressed && styles.rowPressed]}
            >
              <Text style={styles.explorerViewAll}>{t.viewAll} ›</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
