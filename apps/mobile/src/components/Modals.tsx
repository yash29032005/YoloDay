import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
  BottomSheetView,
} from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { TAG_COLORS, TAG_COLOR_KEYS } from '../theme';
import { addDaysKey, formatDayLabel, isDateKey } from '../utils/date';
import { tagColorHex } from '../utils/tags';
import { formatTaskTime, normalizeTagName } from '../utils/tasks';
import { AppModal, Button, Toggle } from './primitives';


/** Declarative bottom sheet: present/dismiss follows `visible`. */
function Sheet({
  visible,
  onClose,
  styles,
  label,
  scroll,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  styles: YoloDayApp['styles'];
  label: string;
  scroll?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<BottomSheetModal>(null);
  useEffect(() => {
    if (visible) ref.current?.present();
    else ref.current?.dismiss();
  }, [visible]);
  const renderBackdrop = (backdropProps: BottomSheetBackdropProps) => (
    <BottomSheetBackdrop
      {...backdropProps}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      pressBehavior="close"
    />
  );
  return (
    <BottomSheetModal
      ref={ref}
      enableDynamicSizing
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheetBackground}
      handleIndicatorStyle={styles.sheetHandle}
      onDismiss={onClose}
      accessibilityLabel={label}
    >
      {scroll ? (
        <BottomSheetScrollView
          contentContainerStyle={styles.sheetContent}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </BottomSheetScrollView>
      ) : (
        <BottomSheetView style={styles.sheetContent}>{children}</BottomSheetView>
      )}
    </BottomSheetModal>
  );
}

export function TaskDetailModal(props: Pick<YoloDayApp, 'lang' | 'tagDefs' | 'setDetailId' | 'detailTitle' | 'setDetailTitle' | 'detailDate' | 'setDetailDate' | 'detailTimeDraft' | 'setDetailTimeDraft' | 'detailTags' | 'setDetailTags' | 'detailDone' | 'setDetailDone' | 'tagDraft' | 'setTagDraft' | 'c' | 't' | 'styles' | 'toggleTaskWithUndo' | 'deleteTaskWithUndo' | 'addDetailTag' | 'saveDetail' | 'moveChips' | 'done' | 'detailTask' | 'parsedDetailTime' | 'filterTagNames'>) {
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
    detailDone,
    setDetailDone,
    tagDraft,
    setTagDraft,
    c,
    t,
    styles,
    deleteTaskWithUndo,
    addDetailTag,
    saveDetail,
    moveChips,
    detailTask,
    parsedDetailTime,
  } = props;
  // Task detail: title, date, time, colored tags + suggestions.
  return (
    <Sheet
      visible={detailTask !== undefined}
      onClose={() => setDetailId(null)}
      styles={styles}
      label={t.editTask}
      scroll
    >
          <Text style={styles.sheetTitle}>{t.editTask}</Text>
          <BottomSheetTextInput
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
            {t.date}
            {isDateKey(detailDate) ? ` · ${formatDayLabel(lang, detailDate)}` : ''}
          </Text>
          <BottomSheetTextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={detailDate}
            onChangeText={setDetailDate}
            placeholder={t.datePlaceholder}
            placeholderTextColor={c.faint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            accessibilityLabel={t.date}
            style={styles.modalInput}
          />
          {!isDateKey(detailDate) ? (
            <Text style={styles.timeError}>{t.enterValidDate}</Text>
          ) : null}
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
            <BottomSheetTextInput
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
          <Pressable
            onPress={() => setDetailDone((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: detailDone }}
            accessibilityLabel={t.doneLabel}
            hitSlop={8}
            style={({ pressed }) => [styles.pinRow, pressed && styles.pressed]}
          >
            <Text style={styles.rowTitle}>{t.doneLabel}</Text>
            <View style={[styles.check, detailDone && styles.checkOn]}>
              {detailDone ? <Text style={styles.tick}>✓</Text> : null}
            </View>
          </Pressable>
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
            <BottomSheetTextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={tagDraft}
              onChangeText={setTagDraft}
              onSubmitEditing={addDetailTag}
              placeholder={t.addTag}
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              maxLength={40}
              returnKeyType="done"
              style={styles.modalInputFlex}
            />
            <Pressable
              onPress={addDetailTag}
              hitSlop={8}
              style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.smallBtnPrimaryText}>{t.add}</Text>
            </Pressable>
          </View>
          {tagDefs.some((def) => !detailTags.includes(def.name)) ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.suggestionRow}
              keyboardShouldPersistTaps="handled"
            >
              {tagDefs
                .filter((def) => !detailTags.includes(def.name))
                .map((def) => {
                  const tag = def.name;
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
            <View style={styles.pinRow}>
              <Text style={styles.taskSource}>
                {t.source}: {detailTask.source}
              </Text>
              {detailTask.url ? (
                <Pressable
                  onPress={() => void Linking.openURL(detailTask.url as string)}
                  hitSlop={8}
                  accessibilityRole="link"
                  accessibilityLabel={`${t.openSource}: ${detailTask.source}`}
                  style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.smallBtnText}>{t.openSource} ↗</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <View style={styles.modalBtnRow}>
            <Pressable
              onPress={() => detailTask && deleteTaskWithUndo(detailTask.id)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t.deleteTask}
              style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
            >
              <Text style={styles.deleteBtnText}>{t.deleteTask}</Text>
            </Pressable>
            <Button
              onPress={() => setDetailId(null)}
              style={[styles.secondaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.cancel}
            />
            <Button
              onPress={saveDetail}
              disabled={!detailTitle.trim() || !isDateKey(detailDate) || parsedDetailTime === undefined}
              style={[styles.primaryBtn, styles.modalBtnFlex]}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={t.save}
            />
          </View>
    </Sheet>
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
                hitSlop={8}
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
                hitSlop={8}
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
