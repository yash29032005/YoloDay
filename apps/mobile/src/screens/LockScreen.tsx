import {
  Pressable,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { tagColorHex } from '../utils/tags';
import { formatTaskTime } from '../utils/tasks';

// Lock page.
export function LockScreen(props: Pick<YoloDayApp, 'setPage' | 'settings' | 'tagDefs' | 't' | 'styles' | 'todayTasks' | 'lockPreviewTasks' | 'lockPreviewHidden' | 'today' | 'previewCountdownLabel' | 'previewPinnedNote'>) {
  const {
    setPage,
    tagDefs,
    t,
    styles,
    todayTasks,
    lockPreviewTasks,
    lockPreviewHidden,
    today,
    previewCountdownLabel,
    previewPinnedNote,
  } = props;
  return (
    <View style={styles.wallpaper}>
      {/* Top space stays empty: Android draws the lock-screen clock there. */}
      <View style={styles.wallpaperClockSpace} />
      <Text style={styles.wallpaperDate}>{today}</Text>
      {previewCountdownLabel ? (
        <Text style={styles.wallpaperCountdown} numberOfLines={1}>
          {previewCountdownLabel}
        </Text>
      ) : null}
      {previewPinnedNote ? (
        <Text style={styles.wallpaperPinnedNote} numberOfLines={1}>
          {previewPinnedNote}
        </Text>
      ) : null}
      <View style={styles.wallpaperCard}>
        {lockPreviewTasks.map((task) => (
          <View key={task.id} style={styles.wallpaperTaskRow}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.wallpaperTaskTitle, task.done && styles.taskDone]}
            >
              {task.done ? '✓' : '○'}&nbsp;&nbsp;{task.title}
            </Text>
            {task.time ? (
              <View style={[styles.timeChip, task.done && styles.timeChipDone]}>
                <Text style={styles.timeChipText}>{formatTaskTime(task.time)}</Text>
              </View>
            ) : null}
            {task.tags.length > 0 ? (
              <View style={styles.tagChipsRow}>
                {task.tags.slice(0, 2).map((tag) => {
                  const hex = tagColorHex(tag, tagDefs);
                  return (
                    <View
                      key={tag}
                      style={[
                        styles.tagChip,
                        { backgroundColor: `${hex}26`, borderColor: `${hex}59` },
                      ]}
                    >
                      <View style={[styles.tagDot, { backgroundColor: hex }]} />
                      <Text numberOfLines={1} ellipsizeMode="tail" style={styles.tagChipText}>
                        {tag}
                      </Text>
                    </View>
                  );
                })}
                {task.tags.length > 2 ? (
                  <View style={styles.tagChipMore}>
                    <Text style={styles.tagChipMoreText}>+{task.tags.length - 2}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ))}
        {lockPreviewHidden > 0 ? (
          <Text style={styles.wallpaperMore}>
            {t.moreTasks.replace('{count}', String(lockPreviewHidden))}
          </Text>
        ) : null}
        {todayTasks.length === 0 ? (
          <Text style={styles.wallpaperTask}>{t.nothing}</Text>
        ) : null}
      </View>
      <Text style={styles.wallpaperBrand}>YoloDay</Text>
      <Pressable
        onPress={() => setPage('settings')}
        accessibilityRole="button"
        accessibilityLabel={t.back}
        style={styles.backBtn}
        hitSlop={8}
      >
        <Text style={styles.backBtnText}>{t.back}</Text>
      </Pressable>
    </View>
  );
}
