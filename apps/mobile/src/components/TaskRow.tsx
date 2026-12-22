import {
  Pressable,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { Task } from '../types';
import { tagColorHex } from '../utils/tags';
import { formatTaskTime, orderedTaskTags, taskTagLabel } from '../utils/tasks';

// One task row: tap edits, long-press moves, tag chips filter.
export function TaskRow(props: Pick<YoloDayApp, 'name' | 'tagDefs' | 'tagFilter' | 'setTagFilter' | 'setMoveId' | 't' | 'styles' | 'toggleTask' | 'openDetail'> & { task: Task; index: number }) {
  const {
    tagDefs,
    tagFilter,
    setTagFilter,
    setMoveId,
    t,
    styles,
    toggleTask,
    openDetail,
  } = props;
  const { task, index } = props;
  return (
    <Pressable
      onPress={() => openDetail(task)}
      onLongPress={() => setMoveId(task.id)}
      delayLongPress={350}
      accessibilityLabel={task.title}
      style={({ pressed }) => [
        styles.task,
        index > 0 && styles.taskDivider,
        pressed && styles.rowPressed,
      ]}
    >
      <Pressable
        onPress={() => toggleTask(task.id)}
        hitSlop={8}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: task.done }}
        accessibilityLabel={task.title}
        style={[styles.check, task.done && styles.checkOn]}
      >
        {task.done ? <Text style={styles.tick}>✓</Text> : null}
      </Pressable>
      <View style={styles.taskBody}>
        <View style={styles.taskTitleRow}>
          <View style={styles.taskTitleWrap}>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.taskText, task.done && styles.taskDone]}
            >
              {task.title}
            </Text>
          </View>
          {task.time ? (
            <View style={[styles.timeChip, task.done && styles.timeChipDone]}>
              <Text style={styles.timeChipText}>{formatTaskTime(task.time)}</Text>
            </View>
          ) : null}
          {task.tags.length > 0 ? (
            <View style={styles.tagChipsRow}>
              {orderedTaskTags(task.tags).slice(0, 2).map((tag) => {
                const hex = tagColorHex(tag, tagDefs);
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setTagFilter(tag)}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityState={{ selected: tagFilter === tag }}
                    accessibilityLabel={t.filterByTag.replace('{name}', tag)}
                    style={({ pressed }) => [
                      styles.tagChip,
                      { backgroundColor: `${hex}26`, borderColor: `${hex}59` },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={[styles.tagDot, { backgroundColor: hex }]} />
                    <Text numberOfLines={1} ellipsizeMode="tail" style={styles.tagChipText}>
                      {taskTagLabel(tag)}
                    </Text>
                  </Pressable>
                );
              })}
              {task.tags.length > 2 ? (
                <Pressable
                  onPress={() => openDetail(task)}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={t.tags}
                  style={styles.tagChipMore}
                >
                  <Text style={styles.tagChipMoreText}>+{task.tags.length - 2}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        {task.source ? <Text style={styles.taskSource}>{task.source}</Text> : null}
      </View>
    </Pressable>
  );
}
