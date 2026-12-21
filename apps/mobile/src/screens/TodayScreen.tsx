import {
  Animated,
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ExplorerSections } from '../components/ExplorerSections';
import { TagFilter } from '../components/TagFilter';
import { TaskRow } from '../components/TaskRow';
import { InfoButton, ProgressBar, ViewModeIcon } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { ViewMode } from '../types';
import { addDaysKey, formatDayLabel, formatShortDay, localeFor, parseDateKey, startOfWeekKey } from '../utils/date';
import { sortDayTasks } from '../utils/tasks';

// Today page.
export function TodayScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'settings' | 'tasks' | 'notes' | 'tagFilter' | 'showInfo' | 'draft' | 'setDraft' | 'viewMode' | 'setViewMode' | 'selectedDate' | 'setSelectedDate' | 'todayKey' | 'viewAnim' | 'c' | 't' | 'styles' | 'add' | 'shiftPeriod' | 'openDay' | 'selectedTasks' | 'done' | 'matchesTagFilter' | 'visibleSelectedTasks' | 'name' | 'tagDefs' | 'setTagFilter' | 'setMoveId' | 'toggleTask' | 'openDetail' | 'tagCounts' | 'filterTagNames' | 'notesSectionOpen' | 'setNotesSectionOpen' | 'tagsSectionOpen' | 'setTagsSectionOpen' | 'openNoteEditor' | 'sortedNotes' | 'openTagTasks'>) {
  const {
    setPage,
    lang,
    tasks,
    tagFilter,
    showInfo,
    draft,
    setDraft,
    viewMode,
    setViewMode,
    selectedDate,
    setSelectedDate,
    todayKey,
    viewAnim,
    c,
    t,
    styles,
    add,
    shiftPeriod,
    openDay,
    selectedTasks,
    done,
    matchesTagFilter,
    visibleSelectedTasks,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={styles.wordmark}>YoloDay</Text>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => setPage('calendar')}
              style={({ pressed }) => [styles.notesBtn, pressed && styles.ghostPressed]}
              hitSlop={6}
              accessibilityLabel={t.calendar}
            >
              <Text style={styles.notesBtnText}>{t.calendar}</Text>
            </Pressable>
            <Pressable
              onPress={() => setPage('notes')}
              style={({ pressed }) => [styles.notesBtn, pressed && styles.ghostPressed]}
              hitSlop={6}
              accessibilityLabel={t.notes}
            >
              <Text style={styles.notesBtnText}>{t.notes}</Text>
            </Pressable>
            <Pressable
              onPress={() => setPage('tags')}
              style={({ pressed }) => [styles.notesBtn, pressed && styles.ghostPressed]}
              hitSlop={6}
              accessibilityLabel={t.tags}
            >
              <Text style={styles.notesBtnText}>{t.tags}</Text>
            </Pressable>
            <Pressable
              onPress={() => setPage('graph')}
              style={({ pressed }) => [styles.notesBtn, pressed && styles.ghostPressed]}
              hitSlop={6}
              accessibilityLabel={t.graph}
            >
              <Text style={styles.notesBtnText}>{t.graph}</Text>
            </Pressable>
            <Pressable
              onPress={() => setPage('settings')}
              style={({ pressed }) => [styles.gearBtn, pressed && styles.ghostPressed]}
              hitSlop={6}
              accessibilityLabel={t.settings}
            >
              <Text style={styles.gearIcon}>⚙</Text>
            </Pressable>
          </View>
        </View>
        <Text style={styles.date}>
          {viewMode === 'week'
            ? `${formatShortDay(lang, startOfWeekKey(selectedDate))} – ${formatShortDay(lang, addDaysKey(startOfWeekKey(selectedDate), 6))}`
            : formatDayLabel(lang, selectedDate)}
        </Text>
        <Text style={styles.title}>
          {viewMode === 'day'
            ? selectedDate === todayKey
              ? t.today
              : parseDateKey(selectedDate).toLocaleDateString(localeFor(lang), {
                  weekday: 'long',
                })
            : t.week}
        </Text>
        {viewMode === 'day' ? (
          <View style={styles.progressRow}>
            <ProgressBar
              done={done}
              total={selectedTasks.length}
              styles={styles}
              label={`${done}/${selectedTasks.length} ${t.done}`}
            />
            <Text style={styles.progressText}>
              {done}/{selectedTasks.length} {t.done}
            </Text>
          </View>
        ) : null}
      </View>

      <ExplorerSections {...props} />

      <View style={styles.segmented}>
        {(['day', 'week'] as ViewMode[]).map((mode) => (
          <Pressable
            key={mode}
            onPress={() => setViewMode(mode)}
            accessibilityRole="tab"
            accessibilityLabel={mode === 'day' ? t.day : t.week}
            accessibilityState={{ selected: viewMode === mode }}
            style={({ pressed }) => [
              styles.segment,
              viewMode === mode && styles.segmentOn,
              pressed && viewMode !== mode && styles.ghostPressed,
            ]}
          >
            <ViewModeIcon mode={mode} color={viewMode === mode ? c.text : c.muted} />
          </Pressable>
        ))}
      </View>

      <View style={styles.navRow}>
        <Pressable
          onPress={() => shiftPeriod(-1)}
          hitSlop={8}
          accessibilityLabel={t.previous}
          style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
        >
          <Text style={styles.navBtnText}>‹</Text>
        </Pressable>
        <View style={styles.navSpacer} />
        <Pressable
          onPress={() => shiftPeriod(1)}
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

      <View style={styles.addCard}>
        <View style={styles.addRow}>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={add}
            placeholder={
              selectedDate === todayKey
                ? t.addTask
                : t.addTaskFor.replace('{date}', formatShortDay(lang, selectedDate))
            }
            placeholderTextColor={c.faint}
            returnKeyType="done"
            style={styles.input}
          />
          <View style={styles.addBtnWrap}>
            <Image
              source={require('../../assets/duck-peek3.png')}
              style={styles.duckPeek}
              resizeMode="contain"
              pointerEvents="none"
            />
            <Pressable
              onPress={add}
              style={({ pressed }) => [styles.addBtn, pressed && styles.pressed]}
            >
              <Text style={styles.addBtnText}>{t.add}</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <TagFilter {...props} />
      <Animated.View
        style={{
          opacity: viewAnim,
          transform: [
            {
              translateX: viewAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [14, 0],
              }),
            },
          ],
          gap: 14,
        }}
      >
        {viewMode === 'day' && (
          <>
            <View style={styles.dayCard}>
              {visibleSelectedTasks.length === 0 ? (
                <Text style={styles.empty}>
                  {tagFilter && selectedTasks.length > 0
                    ? t.noTasksWithTag
                    : t.nothing}
                </Text>
              ) : (
                visibleSelectedTasks.map((task, i) => (
                      <TaskRow key={task.id} {...props} task={task} index={i} />
                    ))
              )}
            </View>
            <View style={styles.hintRow}>
              <InfoButton
                styles={styles}
                label={t.moreInfo}
                onPress={() => showInfo(t.today, t.moveHint)}
              />
            </View>
          </>
        )}

        {viewMode === 'week' &&
          Array.from({ length: 7 }, (_, i) =>
            addDaysKey(startOfWeekKey(selectedDate), i),
          ).map((date) => {
            const items = sortDayTasks(
              tasks.filter((task) => task.date === date && matchesTagFilter(task)),
            );
            const shown = items.slice(0, 4);
            return (
              <View
                key={date}
                style={[styles.dayCard, date === todayKey && styles.dayCardToday]}
              >
                <Pressable
                  onPress={() => openDay(date)}
                  style={({ pressed }) => [
                    styles.weekDayHeader,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.weekDayLabel,
                      date === todayKey && styles.weekDayLabelToday,
                    ]}
                  >
                    {formatShortDay(lang, date)}
                    {date === todayKey ? ` · ${t.today}` : ''}
                  </Text>
                  {items.length > 0 ? (
                    <ProgressBar
                      small
                      done={items.filter((task) => task.done).length}
                      total={items.length}
                      styles={styles}
                      label={`${items.filter((task) => task.done).length}/${items.length} ${t.done}`}
                    />
                  ) : null}
                  <Text style={styles.weekDayCount}>
                    {items.length
                      ? `${items.filter((task) => task.done).length}/${items.length}`
                      : ''}
                  </Text>
                </Pressable>
                {items.length === 0 ? (
                  <Text style={styles.empty}>
                    {tagFilter ? t.noTasksWithTag : t.nothing}
                  </Text>
                ) : (
                  <>
                    {shown.map((task, i) => (
                          <TaskRow key={task.id} {...props} task={task} index={i} />
                        ))}
                    {items.length > shown.length ? (
                      <Pressable onPress={() => openDay(date)} hitSlop={6}>
                        <Text style={styles.moreText}>
                          {t.moreTasks.replace(
                            '{count}',
                            String(items.length - shown.length),
                          )}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </View>
            );
          })}

      </Animated.View>
    </ScrollView>
  );
}
