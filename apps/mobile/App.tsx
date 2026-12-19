import { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

const colors = {
  cream: '#FFF8EC',
  yellow: '#F5B921',
  ink: '#1F1A12',
  white: '#FFFFFF',
  border: 'rgba(31,26,18,0.10)',
  muted: 'rgba(31,26,18,0.58)',
  faint: 'rgba(31,26,18,0.40)',
};

type Box = 'now' | 'important' | 'later' | 'someday';

interface Task {
  id: string;
  title: string;
  box: Box;
  done: boolean;
}

const BOXES: { id: Box; label: string; hint: string }[] = [
  { id: 'now', label: 'Now', hint: 'Focus first' },
  { id: 'important', label: 'Important', hint: 'Today' },
  { id: 'later', label: 'Later', hint: 'When free' },
  { id: 'someday', label: 'Someday', hint: 'No rush' },
];

const seed: Task[] = [
  { id: '1', title: 'Review pull requests', box: 'now', done: false },
  { id: '2', title: 'Team standup — 11:00', box: 'important', done: false },
  { id: '3', title: 'Update project docs', box: 'later', done: false },
  { id: '4', title: 'Learn a new framework', box: 'someday', done: true },
];


function Toggle({ on, onPress }: { on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      style={[styles.toggle, on && styles.toggleOn]}
    >
      <View style={[styles.toggleKnob, on && styles.toggleKnobOn]} />
    </Pressable>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionLabel}>{label}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

function Row({
  title,
  value,
  chevron,
  last,
  onPress,
  right,
}: {
  title: string;
  value?: string;
  chevron?: boolean;
  last?: boolean;
  onPress?: () => void;
  right?: React.ReactNode;
}) {
  const content = (
    <>
      <Text style={styles.rowTitle}>{title}</Text>
      {right}
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {chevron ? <Text style={styles.chevron}>›</Text> : null}
    </>
  );
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={[styles.row, !last && styles.rowDivider]}>
        {content}
      </Pressable>
    );
  }
  return <View style={[styles.row, !last && styles.rowDivider]}>{content}</View>;
}


export default function App() {
  const [showLock, setShowLock] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState({
    wallpaper: true,
    widget: true,
    screensaver: false,
    morningSummary: true,
    reminders: true,
  });
  const flip = (key: keyof typeof settings) =>
    setSettings((v) => ({ ...v, [key]: !v[key] }));
  const soon = (what: string) => setNotice(`${what} — coming soon.`);
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [draft, setDraft] = useState('');
  const [box, setBox] = useState<Box>('now');

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((t) => [{ id: Date.now().toString(), title, box, done: false }, ...t]);
    setDraft('');
  };

  const toggle = (id: string) =>
    setTasks((t) => t.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));

  const done = tasks.filter((t) => t.done).length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {!showLock && !showSettings && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <View style={styles.headerTop}>
              <Text style={styles.wordmark}>YoloDay</Text>
              <Pressable
                onPress={() => setShowSettings(true)}
                style={({ pressed }) => [styles.gearBtn, pressed && styles.pressed]}
                hitSlop={6}
                accessibilityLabel="Settings"
              >
                <Text style={styles.gearIcon}>⚙</Text>
              </Pressable>
            </View>
            <Text style={styles.date}>{today}</Text>
            <Text style={styles.title}>Today</Text>
            <View style={styles.progressRow}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.progressText}>
                {done}/{tasks.length} done
              </Text>
            </View>
          </View>

          <View style={styles.addCard}>
            <View style={styles.addRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={add}
                placeholder="Add a task…"
                placeholderTextColor={colors.faint}
                returnKeyType="done"
                style={styles.input}
              />
              <View style={styles.addBtnWrap}>
                <Image
                  source={require('./assets/duck-peek2.png')}
                  style={styles.duckPeek}
                  resizeMode="contain"
                  pointerEvents="none"
                />
                <Pressable
                  onPress={add}
                  style={({ pressed }) => [styles.addBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.addBtnText}>Add</Text>
                </Pressable>
              </View>
            </View>
            <View style={styles.chips}>
              {BOXES.map((b) => (
                <Pressable
                  key={b.id}
                  onPress={() => setBox(b.id)}
                  style={[styles.chip, box === b.id && styles.chipOn]}
                >
                  <Text style={[styles.chipText, box === b.id && styles.chipTextOn]}>
                    {b.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <Pressable onPress={() => setShowLock(true)} style={styles.previewLink} hitSlop={8}>
            <Text style={styles.previewLinkText}>Preview lock screen</Text>
          </Pressable>

          {BOXES.map((b) => {
            const items = tasks.filter((t) => t.box === b.id);
            const open = items.filter((t) => !t.done).length;
            return (
              <View key={b.id} style={styles.box}>
                <View style={styles.boxHeader}>
                  <Text style={styles.boxLabel}>{b.label}</Text>
                  <Text style={styles.boxHint}>
                    {items.length ? `${open} open` : b.hint}
                  </Text>
                </View>
                {items.length === 0 ? (
                  <Text style={styles.empty}>Nothing here yet.</Text>
                ) : (
                  items.map((task, i) => (
                    <Pressable
                      key={task.id}
                      onPress={() => toggle(task.id)}
                      style={[styles.task, i > 0 && styles.taskDivider]}
                    >
                      <View style={[styles.check, task.done && styles.checkOn]}>
                        {task.done ? <Text style={styles.tick}>✓</Text> : null}
                      </View>
                      <Text style={[styles.taskText, task.done && styles.taskDone]}>
                        {task.title}
                      </Text>
                    </Pressable>
                  ))
                )}
              </View>
            );
          })}
        </ScrollView>
      )}


      {showSettings && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setShowSettings(false)} hitSlop={10} style={styles.backRow}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>Settings</Text>
            </Pressable>
          </View>

          {notice ? (
            <Pressable onPress={() => setNotice('')} style={styles.notice}>
              <Text style={styles.noticeText}>{notice}</Text>
            </Pressable>
          ) : null}

          <Section label="Profile">
            <View style={styles.profileRow}>
              <View style={styles.avatar}>
                <Image source={require('./assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
              </View>
              <View style={styles.profileText}>
                <Text style={styles.profileName}>Yash</Text>
                <Text style={styles.profileSub}>Not signed in</Text>
              </View>
              <Pressable onPress={() => soon('Sign in')} style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}>
                <Text style={styles.smallBtnText}>Sign in</Text>
              </Pressable>
            </View>
          </Section>

          <Section label="Lock screen">
            <Row title="Auto-update wallpaper" right={<Toggle on={settings.wallpaper} onPress={() => flip('wallpaper')} />} />
            <Row title="Widget" right={<Toggle on={settings.widget} onPress={() => flip('widget')} />} />
            <Row title="Screensaver while charging" last right={<Toggle on={settings.screensaver} onPress={() => flip('screensaver')} />} />
          </Section>
          <Text style={styles.sectionNote}>Wallpaper shows your day. Tick tasks via widget or screensaver.</Text>

          <Section label="Notifications">
            <Row title="Daily morning summary" right={<Toggle on={settings.morningSummary} onPress={() => flip('morningSummary')} />} />
            <Row title="Task reminders" last right={<Toggle on={settings.reminders} onPress={() => flip('reminders')} />} />
          </Section>

          <Section label="Appearance">
            <Row title="Theme" value="Cream" chevron onPress={() => soon('Themes')} />
            <Row title="Language" value="English" chevron last onPress={() => soon('Languages')} />
          </Section>

          <Section label="Plan">
            <Row title="Free plan" value="Current" />
            <View style={[styles.row, styles.rowDivider]}>
              <Text style={styles.rowTitle}>Upgrade — ₹299 lifetime</Text>
            </View>
            <Pressable onPress={() => soon('Upgrade')} style={({ pressed }) => [styles.upgradeBtn, pressed && styles.pressed]}>
              <Text style={styles.upgradeBtnText}>Upgrade to Lifetime</Text>
            </Pressable>
          </Section>

          <Section label="About">
            <Row title="Version" value="0.1.0" />
            <Row title="Privacy policy" chevron onPress={() => soon('Privacy policy')} />
            <Row title="Help & feedback" chevron last onPress={() => soon('Help & feedback')} />
          </Section>
        </ScrollView>
      )}

      {showLock && (
        <View style={styles.wallpaper}>
          {/* Top space stays empty: Android draws the lock-screen clock there. */}
          <View style={styles.wallpaperClockSpace} />
          <Text style={styles.wallpaperDate}>{today}</Text>
          <View style={styles.wallpaperCard}>
            {BOXES.map((b) => {
              const items = tasks.filter((t) => t.box === b.id && !t.done);
              if (!items.length) return null;
              return (
                <View key={b.id} style={styles.wallpaperGroup}>
                  <Text style={styles.boxLabel}>{b.label}</Text>
                  {items.map((task) => (
                    <Text key={task.id} style={styles.wallpaperTask}>
                      ○&nbsp;&nbsp;{task.title}
                    </Text>
                  ))}
                </View>
              );
            })}
            {tasks.every((t) => t.done) ? (
              <Text style={styles.wallpaperTask}>All done. Enjoy your day.</Text>
            ) : null}
          </View>
          <Text style={styles.wallpaperBrand}>YoloDay</Text>
          <Pressable onPress={() => setShowLock(false)} style={styles.backBtn} hitSlop={8}>
            <Text style={styles.backBtnText}>Back to tasks</Text>
          </Pressable>
          <Text style={styles.wallpaperNote}>
            Preview only — wallpaper, widget and screensaver arrive with the full build.
          </Text>
        </View>
      )}


    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  content: { paddingHorizontal: 20, paddingTop: 60, paddingBottom: 28, gap: 14 },
  pressed: { opacity: 0.75 },

  header: { gap: 4, marginBottom: 4 },
  wordmark: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.ink,
  },
  date: { fontSize: 14, color: colors.muted },
  title: { fontSize: 32, fontWeight: '700', letterSpacing: -0.5, color: colors.ink },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(31,26,18,0.10)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 3, backgroundColor: colors.yellow },
  progressText: { fontSize: 13, fontWeight: '600', color: colors.muted },

  addCard: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
    marginTop: 20,
    shadowColor: colors.ink,
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  addBtnWrap: { position: 'relative', flexShrink: 0 },
  duckPeek: {
    position: 'absolute',
    top: -24,
    right: -4,
    width: 44,
    height: 28,
    zIndex: 2,
  },
  addRow: { flexDirection: 'row', gap: 10 },
  input: {
    flex: 1,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 13,
    fontSize: 16,
    color: colors.ink,
  },
  addBtn: {
    backgroundColor: colors.yellow,
    borderRadius: 14,
    paddingHorizontal: 22,
    paddingVertical: 14,
    minWidth: 76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  chip: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  chipTextOn: { color: colors.cream },

  box: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 6,
    shadowColor: colors.ink,
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  boxHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  boxLabel: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  boxHint: { fontSize: 12, fontWeight: '600', color: colors.faint },
  empty: { fontSize: 15, color: colors.faint, paddingVertical: 8 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  taskDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: colors.yellow },
  tick: { fontSize: 13, fontWeight: '800', color: colors.ink },
  taskText: { flex: 1, fontSize: 16, color: colors.ink },
  taskDone: { color: colors.faint, textDecorationLine: 'line-through' },




  headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  gearBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  gearIcon: { fontSize: 19, color: colors.ink, lineHeight: 22 },

  settingsHeader: { marginBottom: 4 },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  backArrow: { fontSize: 24, fontWeight: '600', color: colors.ink },
  settingsTitle: { fontSize: 28, fontWeight: '700', letterSpacing: -0.5, color: colors.ink },
  notice: { backgroundColor: colors.ink, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12 },
  noticeText: { fontSize: 14, fontWeight: '600', color: colors.cream },

  section: { gap: 8 },
  sectionLabel: {
    fontSize: 12, fontWeight: '700', letterSpacing: 1.2,
    textTransform: 'uppercase', color: colors.muted, marginLeft: 4,
  },
  sectionCard: {
    backgroundColor: colors.white, borderRadius: 20, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: 18, paddingVertical: 6,
    shadowColor: colors.ink, shadowOpacity: 0.04, shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 }, elevation: 1,
  },
  sectionNote: { fontSize: 13, lineHeight: 18, color: colors.faint, marginHorizontal: 4, marginTop: -6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 15 },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowTitle: { flex: 1, fontSize: 16, color: colors.ink },
  rowValue: { fontSize: 15, color: colors.muted },
  chevron: { fontSize: 20, color: colors.faint },

  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  avatar: {
    width: 52, height: 52, borderRadius: 26, overflow: 'hidden',
    backgroundColor: colors.cream, borderWidth: 1, borderColor: colors.border,
  },
  avatarImg: { width: '100%', height: '100%' },
  profileText: { flex: 1, gap: 2 },
  profileName: { fontSize: 17, fontWeight: '700', color: colors.ink },
  profileSub: { fontSize: 14, color: colors.muted },
  smallBtn: { backgroundColor: colors.yellow, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  smallBtnText: { fontSize: 14, fontWeight: '700', color: colors.ink },

  toggle: {
    width: 50, height: 30, borderRadius: 15, padding: 3,
    backgroundColor: 'rgba(31,26,18,0.16)', justifyContent: 'center',
  },
  toggleOn: { backgroundColor: colors.yellow },
  toggleKnob: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.white },
  toggleKnobOn: { alignSelf: 'flex-end' },

  upgradeBtn: {
    backgroundColor: colors.yellow, borderRadius: 14,
    paddingVertical: 14, alignItems: 'center', marginVertical: 14,
  },
  upgradeBtnText: { fontSize: 16, fontWeight: '700', color: colors.ink },

  previewLink: { alignSelf: 'center', paddingVertical: 4 },
  previewLinkText: { fontSize: 14, fontWeight: '600', color: colors.muted, textDecorationLine: 'underline' },
  backBtn: {
    marginTop: 24,
    backgroundColor: colors.yellow,
    borderRadius: 999,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  backBtnText: { fontSize: 15, fontWeight: '600', color: colors.ink },

  wallpaper: {
    flex: 1,
    backgroundColor: colors.cream,
    paddingHorizontal: 24,
    paddingBottom: 24,
    alignItems: 'center',
  },
  wallpaperClockSpace: { height: '24%' },
  wallpaperDate: { fontSize: 20, fontWeight: '700', color: colors.ink },
  wallpaperCard: {
    alignSelf: 'stretch',
    marginTop: 20,
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    gap: 16,
  },
  wallpaperGroup: { gap: 8 },
  wallpaperTask: { fontSize: 17, color: colors.ink },
  wallpaperBrand: {
    marginTop: 20,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  wallpaperNote: {
    marginTop: 'auto',
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 19,
    color: colors.faint,
  },

});
