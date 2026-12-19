import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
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
type Tab = 'today' | 'lock' | 'sync';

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

interface Integration {
  name: string;
  detail: string;
  mark: string;
}

const INTEGRATIONS: { group: string; items: Integration[] }[] = [
  {
    group: 'Calendar',
    items: [
      { name: 'Google Calendar', detail: 'Meetings on your lock screen', mark: 'G' },
      { name: 'Outlook Calendar', detail: 'Work events, in sync', mark: 'O' },
    ],
  },
  {
    group: 'Work',
    items: [
      { name: 'Slack', detail: 'Reminders and saved messages', mark: 'S' },
      { name: 'Microsoft Teams', detail: 'Meetings and mentions', mark: 'T' },
      { name: 'Confluence', detail: 'Pages to read and review', mark: 'C' },
      { name: 'Notion', detail: 'Tasks and notes', mark: 'N' },
    ],
  },
  {
    group: 'Dev',
    items: [
      { name: 'Jira', detail: 'Assigned tickets for today', mark: 'J' },
      { name: 'GitHub', detail: 'PR reviews and issues', mark: 'GH' },
    ],
  },
];

const DUCK_WALK_FRAMES = [
  require('./assets/duck-walk-1.png'),
  require('./assets/duck-walk-2.png'),
  require('./assets/duck-walk-3.png'),
  require('./assets/duck-walk-4.png'),
];

/** Small duck that walks left → right along a track, legs cycling. Purely decorative. */
function RunningDuck() {
  const progress = useRef(new Animated.Value(0)).current;
  const [trackWidth, setTrackWidth] = useState(0);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 7000,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);

  // Walk cycle: advance sprite frame ~7x per second.
  useEffect(() => {
    const id = setInterval(() => {
      setFrame((f) => (f + 1) % DUCK_WALK_FRAMES.length);
    }, 140);
    return () => clearInterval(id);
  }, []);

  const duckSize = 48;
  const travel = Math.max(trackWidth - duckSize, 0);
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, travel],
  });
  // Very subtle bob; the sprite frames carry the walking motion.
  const translateY = progress.interpolate({
    inputRange: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
    outputRange: [0, -1.5, 0, -1.5, 0, -1.5, 0, -1.5, 0, -1.5, 0],
  });
  // Fade in at the start, fade out at the end, then loop.
  const opacity = progress.interpolate({
    inputRange: [0, 0.06, 0.92, 1],
    outputRange: [0, 1, 1, 0],
  });

  return (
    <View
      pointerEvents="none"
      style={styles.duckTrack}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
    >
      <View style={styles.duckTrackLine} />
      <Animated.View
        style={[styles.runningDuck, { opacity, transform: [{ translateX }, { translateY }] }]}
      >
        <Image source={DUCK_WALK_FRAMES[frame]} style={styles.runningDuckImage} resizeMode="contain" />
      </Animated.View>
    </View>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('today');
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [draft, setDraft] = useState('');
  const [box, setBox] = useState<Box>('now');
  const [notice, setNotice] = useState<string | null>(null);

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

      {tab === 'today' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={styles.wordmark}>YoloDay</Text>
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
            <RunningDuck />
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
              <Pressable
                onPress={add}
                style={({ pressed }) => [styles.addBtn, pressed && styles.pressed]}
              >
                <Text style={styles.addBtnText}>Add</Text>
              </Pressable>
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

      {tab === 'lock' && (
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
          <Text style={styles.wallpaperNote}>
            Preview only — wallpaper, widget and screensaver arrive with the full build.
          </Text>
        </View>
      )}

      {tab === 'sync' && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text style={styles.wordmark}>YoloDay</Text>
            <Text style={styles.title}>Sync</Text>
            <Text style={styles.subtitle}>
              Connect your work apps. Meetings, tickets and reviews land in Today automatically.
            </Text>
          </View>

          {notice ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{notice}</Text>
              <Pressable onPress={() => setNotice(null)} hitSlop={8}>
                <Text style={styles.noticeClose}>✕</Text>
              </Pressable>
            </View>
          ) : null}

          {INTEGRATIONS.map((section) => (
            <View key={section.group} style={styles.box}>
              <Text style={styles.boxLabel}>{section.group}</Text>
              {section.items.map((item, i) => (
                <View key={item.name} style={[styles.integration, i > 0 && styles.taskDivider]}>
                  <View style={styles.mark}>
                    <Text style={styles.markText}>{item.mark}</Text>
                  </View>
                  <View style={styles.integrationText}>
                    <Text style={styles.integrationName}>{item.name}</Text>
                    <Text style={styles.integrationDetail}>{item.detail}</Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      setNotice(
                        `Coming soon — secure OAuth connect for ${item.name} is in development. No account is linked yet.`,
                      )
                    }
                    style={({ pressed }) => [styles.connectBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.connectText}>Connect</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ))}

          <Text style={styles.footer}>
            Connections use official OAuth. YoloDay never sees your password.
          </Text>
        </ScrollView>
      )}

      <View style={styles.tabBar}>
        {(
          [
            { id: 'today', label: 'Today' },
            { id: 'lock', label: 'Lock screen' },
            { id: 'sync', label: 'Sync' },
          ] as { id: Tab; label: string }[]
        ).map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={styles.tabItem}>
            <View style={[styles.tabDot, tab === t.id && styles.tabDotOn]} />
            <Text style={[styles.tabLabel, tab === t.id && styles.tabLabelOn]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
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
  subtitle: { fontSize: 15, lineHeight: 21, color: colors.muted, marginTop: 2 },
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
    paddingTop: 10,
    paddingBottom: 16,
    shadowColor: colors.ink,
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  duckTrack: { height: 60, justifyContent: 'flex-end' },
  duckTrackLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 4,
    borderBottomWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(31,26,18,0.18)',
  },
  runningDuck: { width: 48, height: 55 },
  runningDuckImage: { width: 48, height: 55 },
  addRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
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
    justifyContent: 'center',
  },
  addBtnText: { fontSize: 15, fontWeight: '700', color: colors.ink },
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

  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: colors.ink,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  noticeText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.cream },
  noticeClose: { fontSize: 14, fontWeight: '700', color: colors.yellow },

  integration: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13 },
  mark: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { fontSize: 15, fontWeight: '800', color: colors.ink },
  integrationText: { flex: 1, gap: 2 },
  integrationName: { fontSize: 16, fontWeight: '600', color: colors.ink },
  integrationDetail: { fontSize: 13, color: colors.muted },
  connectBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.ink,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  connectText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  footer: { textAlign: 'center', fontSize: 13, color: colors.faint, marginTop: 6 },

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

  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
    paddingBottom: 22,
    paddingHorizontal: 12,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 5, paddingVertical: 4 },
  tabDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'transparent' },
  tabDotOn: { backgroundColor: colors.yellow },
  tabLabel: { fontSize: 13, fontWeight: '600', color: colors.faint },
  tabLabelOn: { color: colors.ink, fontWeight: '700' },
});
