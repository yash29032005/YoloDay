import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

const colors = { cream: '#FFF8EC', yellow: '#F5B921', ink: '#1F1A12', white: '#FFFFFF' };

type Box = 'now' | 'important' | 'later' | 'someday';
interface Task { id: string; title: string; box: Box; done: boolean }

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

const seed: Task[] = [
  { id: '1', title: 'Physics revision', box: 'now', done: false },
  { id: '2', title: 'Apply to 3 jobs', box: 'important', done: false },
  { id: '3', title: 'Gym', box: 'later', done: true },
];

export default function App() {
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [draft, setDraft] = useState('');
  const [box, setBox] = useState<Box>('now');

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((t) => [...t, { id: Date.now().toString(), title, box, done: false }]);
    setDraft('');
  };

  const toggle = (id: string) =>
    setTasks((t) => t.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));

  const done = tasks.filter((t) => t.done).length;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>Today</Text>
            <Text style={styles.sub}>{done}/{tasks.length} done</Text>
          </View>
          <Image source={require('./assets/duck.png')} style={styles.duck} />
        </View>

        <View style={styles.addRow}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={add}
            placeholder="Add a task"
            placeholderTextColor="#1F1A1288"
            style={styles.input}
          />
          <Pressable onPress={add} style={styles.addBtn}>
            <Text style={styles.addBtnText}>Add</Text>
          </Pressable>
        </View>

        <View style={styles.chips}>
          {BOXES.map((b) => (
            <Pressable key={b.id} onPress={() => setBox(b.id)} style={[styles.chip, box === b.id && styles.chipOn]}>
              <Text style={[styles.chipText, box === b.id && styles.chipTextOn]}>{b.label}</Text>
            </Pressable>
          ))}
        </View>

        {BOXES.map((b) => {
          const items = tasks.filter((t) => t.box === b.id);
          if (!items.length) return null;
          return (
            <View key={b.id} style={styles.box}>
              <Text style={styles.boxLabel}>{b.label}</Text>
              {items.map((task) => (
                <Pressable key={task.id} onPress={() => toggle(task.id)} style={styles.task}>
                  <View style={[styles.check, task.done && styles.checkOn]}>
                    {task.done ? <Text style={styles.tick}>✓</Text> : null}
                  </View>
                  <Text style={[styles.taskText, task.done && styles.taskDone]}>{task.title}</Text>
                </Pressable>
              ))}
            </View>
          );
        })}

        <Text style={styles.footer}>Your day, on your lock screen.</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  content: { padding: 24, paddingTop: 64, gap: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 34, fontWeight: '700', color: colors.ink },
  sub: { marginTop: 4, fontSize: 15, color: colors.ink, opacity: 0.6 },
  duck: { width: 72, height: 72, borderRadius: 24 },
  addRow: { flexDirection: 'row', gap: 10 },
  input: { flex: 1, backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 14, fontSize: 16, color: colors.ink },
  addBtn: { backgroundColor: colors.yellow, borderRadius: 999, paddingHorizontal: 22, justifyContent: 'center' },
  addBtnText: { fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.ink },
  chipText: { fontWeight: '600', color: colors.ink },
  chipTextOn: { color: colors.cream },
  box: { backgroundColor: colors.white, borderRadius: 24, padding: 18, gap: 12 },
  boxLabel: { fontSize: 13, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: colors.ink, opacity: 0.55 },
  task: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.yellow, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.yellow },
  tick: { fontWeight: '800', color: colors.ink },
  taskText: { fontSize: 17, color: colors.ink },
  taskDone: { opacity: 0.45, textDecorationLine: 'line-through' },
  footer: { textAlign: 'center', marginTop: 12, color: colors.ink, opacity: 0.55 },
});
