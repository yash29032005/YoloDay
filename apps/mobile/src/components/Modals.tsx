import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { TAG_COLORS, TAG_COLOR_KEYS } from '../theme';
import { addDaysKey, formatDayLabel, isDateKey } from '../utils/date';
import { countdownWhen, daysBetween } from '../utils/notes';
import { tagColorHex } from '../utils/tags';
import { formatTaskTime, normalizeTagName } from '../utils/tasks';
import { AppModal, Button, Toggle } from './primitives';

export function TaskDetailModal(props: Pick<YoloDayApp, 'lang' | 'tagDefs' | 'setDetailId' | 'detailTitle' | 'setDetailTitle' | 'detailDate' | 'setDetailDate' | 'detailTimeDraft' | 'setDetailTimeDraft' | 'detailTags' | 'setDetailTags' | 'tagDraft' | 'setTagDraft' | 'c' | 't' | 'styles' | 'toggleTask' | 'deleteTask' | 'addDetailTag' | 'saveDetail' | 'moveChips' | 'done' | 'detailTask' | 'parsedDetailTime' | 'filterTagNames'>) {
  const {
    lang,
    tagDefs,
    setDetailId,
    detailTitle,
    setDetailTitle,
    detailDate,
    setDetailDate,
    detailTimeDraft,
    setDetailTimeDraft,
    detailTags,
    setDetailTags,
    tagDraft,
    setTagDraft,
    c,
    t,
    styles,
    toggleTask,
    deleteTask,
    addDetailTag,
    saveDetail,
    moveChips,
    detailTask,
    parsedDetailTime,
    filterTagNames,
  } = props;
  // Task detail: title, date, time, colored tags + suggestions.
  return (
    <AppModal visible={detailTask !== undefined} onRequestClose={() => setDetailId(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setDetailId(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={[styles.modalCard, styles.detailModalCard]}>
          <ScrollView
            contentContainerStyle={styles.detailModalContent}
            keyboardShouldPersistTaps="handled"
          >
          <Text style={styles.modalTitle}>{t.editTask}</Text>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={detailTitle}
            onChangeText={setDetailTitle}
            placeholder={t.addTask}
            placeholderTextColor={c.faint}
            returnKeyType="done"
            style={styles.modalInput}
          />
          <Text style={styles.modalLabel}>
            {t.date} · {formatDayLabel(lang, detailDate)}
          </Text>
          <View style={styles.chips}>
            {detailTask
              ? moveChips({ ...detailTask, date: detailDate }).map((chip) => (
                  <Pressable
                    key={chip.date}
                    onPress={() => setDetailDate(chip.date)}
                    style={[styles.chip, detailDate === chip.date && styles.chipOn]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        detailDate === chip.date && styles.chipTextOn,
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                ))
              : null}
          </View>
          <Text style={styles.modalLabel}>
            {t.time}
            {parsedDetailTime
              ? ` · ${formatTaskTime(parsedDetailTime)}`
              : parsedDetailTime === null
                ? ` · ${t.allDay}`
                : ''}
          </Text>
          <View style={styles.addRow}>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={detailTimeDraft}
              onChangeText={setDetailTimeDraft}
              placeholder={t.timePlaceholder}
              placeholderTextColor={c.faint}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="done"
              style={styles.modalInputFlex}
            />
            <Pressable
              onPress={() => setDetailTimeDraft('')}
              accessibilityRole="button"
              accessibilityState={{ selected: parsedDetailTime === null }}
              accessibilityLabel={t.allDay}
              style={({ pressed }) => [
                styles.chip,
                styles.timeAllDayBtn,
                parsedDetailTime === null && styles.chipOn,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  parsedDetailTime === null && styles.chipTextOn,
                ]}
              >
                {t.allDay}
              </Text>
            </Pressable>
          </View>
          {parsedDetailTime === undefined ? (
            <Text style={styles.timeError}>{t.enterValidTime}</Text>
          ) : null}
          <Text style={styles.modalLabel}>{t.tags}</Text>
          {detailTags.length > 0 ? (
            <View style={styles.chips}>
              {detailTags.map((tag) => {
                const hex = tagColorHex(tag, tagDefs);
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setDetailTags((v) => v.filter((item) => item !== tag))}
                    style={[
                      styles.tagChip,
                      styles.tagChipDetail,
                      { backgroundColor: `${hex}26`, borderColor: `${hex}59` },
                    ]}
                    accessibilityLabel={`${tag} ✕`}
                  >
                    <View style={[styles.tagDot, { backgroundColor: hex }]} />
                    <Text style={styles.tagChipDetailText}>{tag} ✕</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <View style={styles.addRow}>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={tagDraft}
              onChangeText={setTagDraft}
              onSubmitEditing={addDetailTag}
              placeholder={t.addTag}
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              returnKeyType="done"
              style={styles.modalInputFlex}
            />
            <Pressable
              onPress={addDetailTag}
              style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.smallBtnPrimaryText}>{t.add}</Text>
            </Pressable>
          </View>
          {filterTagNames.some((tag) => !detailTags.includes(tag)) ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.suggestionRow}
              keyboardShouldPersistTaps="handled"
            >
              {filterTagNames
                .filter((tag) => !detailTags.includes(tag))
                .map((tag) => {
                  const hex = tagColorHex(tag, tagDefs);
                  return (
                    <Pressable
                      key={tag}
                      onPress={() => setDetailTags((v) => [...v, tag])}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.add}: ${tag}`}
                      style={[
                        styles.tagChip,
                        styles.tagChipDetail,
                        { backgroundColor: `${hex}1A`, borderColor: `${hex}40` },
                      ]}
                    >
                      <View style={[styles.tagDot, { backgroundColor: hex }]} />
                      <Text style={styles.tagChipDetailText}>+ {tag}</Text>
                    </Pressable>
                  );
                })}
            </ScrollView>
          ) : null}
          {detailTask?.source ? (
            <Text style={styles.taskSource}>
              {t.source}: {detailTask.source}
            </Text>
          ) : null}
          <View style={styles.modalBtnRow}>
            <Pressable
              onPress={() => detailTask && toggleTask(detailTask.id)}
              style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
            >
              <Text style={styles.smallBtnText}>
                {detailTask?.done ? t.markOpen : t.markDone}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => detailTask && deleteTask(detailTask.id)}
              style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
            >
              <Text style={styles.deleteBtnText}>{t.deleteTask}</Text>
            </Pressable>
          </View>
          <View style={styles.modalBtnRow}>
            <Button
              onPress={() => setDetailId(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Button
              onPress={saveDetail}
              disabled={!detailTitle.trim()}
              style={[styles.primaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={t.save}
            />
          </View>
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
}

export function MoveTaskModal(props: Pick<YoloDayApp, 'todayKey' | 'setMoveId' | 't' | 'styles' | 'moveTask' | 'moveChips' | 'moveTaskItem'>) {
  const {
    todayKey,
    setMoveId,
    t,
    styles,
    moveTask,
    moveChips,
    moveTaskItem,
  } = props;
  // Long-press move sheet: explicit date pick (no drag).
  return (
    <AppModal visible={moveTaskItem !== undefined} onRequestClose={() => setMoveId(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setMoveId(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{t.moveTask}</Text>
          {moveTaskItem ? (
            <>
              <Text style={styles.moveTaskTitle} numberOfLines={2}>
                {moveTaskItem.title}
              </Text>
              <View style={styles.chips}>
                {moveChips(moveTaskItem).map((chip) => (
                  <Pressable
                    key={chip.date}
                    onPress={() => moveTask(moveTaskItem.id, chip.date)}
                    style={[styles.chip, chip.date === addDaysKey(todayKey, 1) && styles.chipOn]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        chip.date === addDaysKey(todayKey, 1) && styles.chipTextOn,
                      ]}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          <Button
            onPress={() => setMoveId(null)}
            style={styles.secondaryBtn}
            pressedStyle={styles.pressed}
            textStyle={styles.secondaryBtnText}
            label={t.cancel}
          />
        </View>
      </View>
    </AppModal>
  );
}

export function NoteEditorModal(props: Pick<YoloDayApp, 'lang' | 'noteEditor' | 'setNoteEditor' | 'noteTitle' | 'setNoteTitle' | 'noteBody' | 'setNoteBody' | 'noteDate' | 'setNoteDate' | 'notePinned' | 'setNotePinned' | 'c' | 't' | 'styles' | 'saveNote' | 'deleteNote' | 'editorDateChips' | 'done'>) {
  const {
    lang,
    noteEditor,
    setNoteEditor,
    noteTitle,
    setNoteTitle,
    noteBody,
    setNoteBody,
    noteDate,
    setNoteDate,
    notePinned,
    setNotePinned,
    c,
    t,
    styles,
    saveNote,
    deleteNote,
    editorDateChips,
  } = props;
  // Note editor: title, body, optional date, pin.
  return (
    <AppModal visible={noteEditor !== null} onRequestClose={() => setNoteEditor(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setNoteEditor(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {noteEditor?.id ? t.editNote : t.addNote}
          </Text>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={noteTitle}
            onChangeText={setNoteTitle}
            placeholder={t.noteTitlePlaceholder}
            placeholderTextColor={c.faint}
            returnKeyType="next"
            style={styles.modalInput}
          />
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={noteBody}
            onChangeText={setNoteBody}
            placeholder={t.noteBodyPlaceholder}
            placeholderTextColor={c.faint}
            multiline
            textAlignVertical="top"
            style={[styles.modalInput, styles.noteBodyInput]}
          />
          <Text style={styles.modalLabel}>
            {t.noteDateOptional}
            {noteDate && isDateKey(noteDate.trim())
              ? ` · ${formatDayLabel(lang, noteDate.trim())}`
              : ''}
          </Text>
          <View style={styles.chips}>
            <Pressable
              onPress={() => setNoteDate('')}
              style={[styles.chip, !noteDate && styles.chipOn]}
            >
              <Text style={[styles.chipText, !noteDate && styles.chipTextOn]}>
                {t.noDate}
              </Text>
            </Pressable>
            {editorDateChips([0, 1, 7]).map((chip) => (
              <Pressable
                key={chip.date}
                onPress={() => setNoteDate(chip.date)}
                style={[styles.chip, noteDate === chip.date && styles.chipOn]}
              >
                <Text
                  style={[
                    styles.chipText,
                    noteDate === chip.date && styles.chipTextOn,
                  ]}
                >
                  {chip.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={noteDate}
            onChangeText={setNoteDate}
            placeholder={t.datePlaceholder}
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            style={styles.modalInput}
          />
          <View style={styles.pinRow}>
            <Text style={styles.rowTitle}>{t.pin}</Text>
            <Toggle styles={styles} on={notePinned} onPress={() => setNotePinned((v) => !v)} />
          </View>
          {noteEditor?.id ? (
            <View style={styles.modalBtnRow}>
              <Pressable
                onPress={() => noteEditor.id && deleteNote(noteEditor.id)}
                style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
              >
                <Text style={styles.deleteBtnText}>{t.deleteNote}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.modalBtnRow}>
            <Button
              onPress={() => setNoteEditor(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Button
              onPress={saveNote}
              style={[styles.primaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={t.save}
            />
          </View>
        </View>
      </View>
    </AppModal>
  );
}

export function CountdownEditorModal(props: Pick<YoloDayApp, 'lang' | 'countdownEditor' | 'setCountdownEditor' | 'countdownTitle' | 'setCountdownTitle' | 'countdownDate' | 'setCountdownDate' | 'todayKey' | 'c' | 't' | 'styles' | 'saveCountdown' | 'deleteCountdown' | 'editorDateChips' | 'done'>) {
  const {
    lang,
    countdownEditor,
    setCountdownEditor,
    countdownTitle,
    setCountdownTitle,
    countdownDate,
    setCountdownDate,
    todayKey,
    c,
    t,
    styles,
    saveCountdown,
    deleteCountdown,
    editorDateChips,
  } = props;
  // Countdown editor: title + target date.
  return (
    <AppModal visible={countdownEditor !== null} onRequestClose={() => setCountdownEditor(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setCountdownEditor(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {countdownEditor?.id ? t.editCountdown : t.addCountdown}
          </Text>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={countdownTitle}
            onChangeText={setCountdownTitle}
            placeholder={t.countdownTitlePlaceholder}
            placeholderTextColor={c.faint}
            returnKeyType="next"
            style={styles.modalInput}
          />
          <Text style={styles.modalLabel}>
            {t.date}
            {isDateKey(countdownDate.trim())
              ? ` · ${formatDayLabel(lang, countdownDate.trim())} · ${countdownWhen(t, daysBetween(todayKey, countdownDate.trim()))}`
              : ''}
          </Text>
          <View style={styles.chips}>
            {editorDateChips([0, 1, 7, 30]).map((chip) => (
              <Pressable
                key={chip.date}
                onPress={() => setCountdownDate(chip.date)}
                style={[styles.chip, countdownDate === chip.date && styles.chipOn]}
              >
                <Text
                  style={[
                    styles.chipText,
                    countdownDate === chip.date && styles.chipTextOn,
                  ]}
                >
                  {chip.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={countdownDate}
            onChangeText={setCountdownDate}
            placeholder={t.datePlaceholder}
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            onSubmitEditing={saveCountdown}
            style={styles.modalInput}
          />
          {countdownEditor?.id ? (
            <View style={styles.modalBtnRow}>
              <Pressable
                onPress={() => countdownEditor.id && deleteCountdown(countdownEditor.id)}
                style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
              >
                <Text style={styles.deleteBtnText}>{t.deleteCountdown}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.modalBtnRow}>
            <Button
              onPress={() => setCountdownEditor(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Button
              onPress={saveCountdown}
              style={[styles.primaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={t.save}
            />
          </View>
        </View>
      </View>
    </AppModal>
  );
}

export function TagEditorModal(props: Pick<YoloDayApp, 'tagDefs' | 'tagEditor' | 'setTagEditor' | 'tagNameDraft' | 'setTagNameDraft' | 'tagColorDraft' | 'setTagColorDraft' | 'c' | 't' | 'styles' | 'saveTag' | 'deleteTag' | 'done'>) {
  const {
    tagDefs,
    tagEditor,
    setTagEditor,
    tagNameDraft,
    setTagNameDraft,
    tagColorDraft,
    setTagColorDraft,
    c,
    t,
    styles,
    saveTag,
    deleteTag,
  } = props;
  // Tag editor: create / rename / recolor / delete (Tags screen).
  return (
    <AppModal visible={tagEditor !== null} onRequestClose={() => setTagEditor(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setTagEditor(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {tagEditor?.id ? t.editTag : t.newTag}
          </Text>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={tagNameDraft}
            onChangeText={setTagNameDraft}
            placeholder={t.tagNamePlaceholder}
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={saveTag}
            style={styles.modalInput}
          />
          <Text style={styles.modalLabel}>{t.tagColor}</Text>
          <View style={styles.swatches}>
            {TAG_COLOR_KEYS.map((key) => {
              const selected = tagColorDraft === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setTagColorDraft(key)}
                  hitSlop={4}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={key}
                  style={[
                    styles.swatch,
                    { backgroundColor: TAG_COLORS[key] },
                    selected && styles.swatchOn,
                  ]}
                >
                  {selected ? <Text style={styles.swatchCheck}>✓</Text> : null}
                </Pressable>
              );
            })}
          </View>
          {tagEditor?.id ? (
            <View style={styles.modalBtnRow}>
              <Pressable
                onPress={() => {
                  const def = tagDefs.find((item) => item.id === tagEditor.id);
                  if (def) deleteTag(def);
                }}
                style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
              >
                <Text style={styles.deleteBtnText}>{t.deleteTag}</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.modalBtnRow}>
            <Button
              onPress={() => setTagEditor(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Button
              onPress={saveTag}
              disabled={!normalizeTagName(tagNameDraft)}
              style={[styles.primaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={t.save}
            />
          </View>
        </View>
      </View>
    </AppModal>
  );
}

export function ConfirmDialog(props: Pick<YoloDayApp, 'confirmDialog' | 'setConfirmDialog' | 'webhook' | 't' | 'styles'>) {
  const {
    confirmDialog,
    setConfirmDialog,
    t,
    styles,
  } = props;
  // Dark confirm dialog (delete tag, webhook rotate/revoke).
  return (
    <AppModal visible={confirmDialog !== null} onRequestClose={() => setConfirmDialog(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setConfirmDialog(null)}
          accessibilityLabel={t.cancel}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{confirmDialog?.title}</Text>
          <Text style={styles.integrationStatusLine}>{confirmDialog?.body}</Text>
          <View style={styles.modalBtnRow}>
            <Button
              onPress={() => setConfirmDialog(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Pressable
              onPress={() => {
                const action = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                action?.();
              }}
              style={({ pressed }) => [styles.primaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>{confirmDialog?.confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </AppModal>
  );
}

export function InfoDialog(props: Pick<YoloDayApp, 'infoDialog' | 'setInfoDialog' | 'webhook' | 't' | 'styles'>) {
  const {
    infoDialog,
    setInfoDialog,
    t,
    styles,
  } = props;
  // ⓘ explanation dialog (lock screen, webhook, …).
  return (
    <AppModal visible={infoDialog !== null} onRequestClose={() => setInfoDialog(null)}>
      <View style={styles.modalBackdrop}>
        <Pressable
          style={styles.modalBackdropTouch}
          onPress={() => setInfoDialog(null)}
          accessibilityLabel={t.ok}
        />
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{infoDialog?.title}</Text>
          <Text style={styles.integrationStatusLine}>{infoDialog?.body}</Text>
          <Button
            onPress={() => setInfoDialog(null)}
            style={styles.primaryBtn}
            pressedStyle={styles.pressed}
            textStyle={styles.primaryBtnText}
            label={t.ok}
          />
        </View>
      </View>
    </AppModal>
  );
}
