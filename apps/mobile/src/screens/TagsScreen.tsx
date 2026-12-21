import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { ProgressBar } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { defaultTagColorKey, tagColorHex } from '../utils/tags';

// Tags page.
export function TagsScreen(props: Pick<YoloDayApp, 'setPage' | 'name' | 'tasks' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 'setTagNameDraft' | 'setTagColorDraft' | 'setViewMode' | 'setSelectedDate' | 'todayKey' | 'c' | 't' | 'styles' | 'openTagEditor' | 'done' | 'today' | 'sortedTagDefs' | 'tagCounts' | 'tagDoneCounts' | 'allDoneCount' | 'filterTagNames' | 'openTagTasks'>) {
  const {
    setPage,
    tasks,
    tagDefs,
    tagFilter,
    setTagFilter,
    setTagNameDraft,
    setTagColorDraft,
    setViewMode,
    setSelectedDate,
    todayKey,
    c,
    t,
    styles,
    openTagEditor,
    sortedTagDefs,
    tagCounts,
    tagDoneCounts,
    allDoneCount,
    filterTagNames,
    openTagTasks,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.tags}</Text>
        </Pressable>
      </View>
      <View style={styles.notesSectionHeader}>
        <Text style={styles.sectionLabel}>{t.tags}</Text>
        <Pressable
          onPress={() => openTagEditor()}
          hitSlop={8}
          style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
        >
          <Text style={styles.smallBtnPrimaryText}>+ {t.newTag}</Text>
        </Pressable>
      </View>
      <View style={styles.dayCard}>
        <Pressable
          onPress={() => {
            setTagFilter(null);
            setViewMode('day');
            setSelectedDate(todayKey);
            setPage('today');
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: !tagFilter }}
          style={({ pressed }) => [
          styles.tagManageRow,
          filterTagNames.length > 0 && styles.taskDivider,
          pressed && styles.rowPressed,
        ]}
        >
          <View style={[styles.tagRowDot, { backgroundColor: c.yellow }]} />
          <Text style={[styles.rowTitle, styles.noteTitle]}>{t.allTags}</Text>
          {tasks.length > 0 ? (
            <ProgressBar
              small
              done={allDoneCount}
              total={tasks.length}
              styles={styles}
              label={`${allDoneCount}/${tasks.length} ${t.done}`}
            />
          ) : null}
          <Text style={styles.rowValue}>
            {allDoneCount}/{tasks.length}
          </Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        {filterTagNames.length === 0 ? (
          <Text style={styles.empty}>{t.noTags}</Text>
        ) : (
          filterTagNames.map((name, i) => {
            const def = sortedTagDefs.find((item) => item.name === name);
            const count = tagCounts.get(name) ?? 0;
            return (
              <View
                key={name}
                style={[styles.tagManageRow, i < filterTagNames.length - 1 && styles.taskDivider]}
              >
                <Pressable
                  onPress={() => openTagTasks(name)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: tagFilter === name }}
                  accessibilityLabel={t.filterByTag.replace('{name}', name)}
                  style={({ pressed }) => [styles.tagManageMain, pressed && styles.rowPressed]}
                >
                  <View
                    style={[
                      styles.tagRowDot,
                      { backgroundColor: tagColorHex(name, tagDefs) },
                    ]}
                  />
                  <Text style={[styles.rowTitle, styles.noteTitle]} numberOfLines={1}>{name}</Text>
                  {count > 0 ? (
                    <ProgressBar
                      small
                      done={tagDoneCounts.get(name) ?? 0}
                      total={count}
                      styles={styles}
                      label={`${tagDoneCounts.get(name) ?? 0}/${count} ${t.done}`}
                    />
                  ) : null}
                  <Text style={styles.rowValue}>
                    {tagDoneCounts.get(name) ?? 0}/{count}
                  </Text>
                  <Text style={styles.chevron}>›</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    if (def) {
                      openTagEditor(def);
                    } else {
                      // Orphan task tag: adopt it into the registry.
                      openTagEditor();
                      setTagNameDraft(name);
                      setTagColorDraft(defaultTagColorKey(name));
                    }
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.editTag}: ${name}`}
                  style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.smallBtnText}>{t.edit}</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}
