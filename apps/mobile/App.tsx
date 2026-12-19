import { useEffect, useMemo, useRef, useState } from 'react';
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
import AsyncStorage from '@react-native-async-storage/async-storage';

type ThemeName = 'cream' | 'ink';
type Lang = 'en' | 'hi';
type Box = 'now' | 'important' | 'later' | 'someday';
type Page = 'today' | 'settings' | 'lock' | 'privacy' | 'help' | 'theme' | 'language';

interface Palette {
  bg: string;
  card: string;
  input: string;
  text: string;
  muted: string;
  faint: string;
  border: string;
  yellow: string;
  onYellow: string;
  chipOnBg: string;
  chipOnText: string;
  track: string;
  toggleOff: string;
  shadow: string;
}

const PALETTES: Record<ThemeName, Palette> = {
  cream: {
    bg: '#FFF8EC',
    card: '#FFFFFF',
    input: '#FFF8EC',
    text: '#1F1A12',
    muted: 'rgba(31,26,18,0.58)',
    faint: 'rgba(31,26,18,0.40)',
    border: 'rgba(31,26,18,0.10)',
    yellow: '#F5B921',
    onYellow: '#1F1A12',
    chipOnBg: '#1F1A12',
    chipOnText: '#FFF8EC',
    track: 'rgba(31,26,18,0.10)',
    toggleOff: 'rgba(31,26,18,0.16)',
    shadow: '#1F1A12',
  },
  ink: {
    bg: '#1F1A12',
    card: '#2A2318',
    input: '#241E14',
    text: '#FFF8EC',
    muted: 'rgba(255,248,236,0.62)',
    faint: 'rgba(255,248,236,0.42)',
    border: 'rgba(255,248,236,0.14)',
    yellow: '#F5B921',
    onYellow: '#1F1A12',
    chipOnBg: '#F5B921',
    chipOnText: '#1F1A12',
    track: 'rgba(255,248,236,0.16)',
    toggleOff: 'rgba(255,248,236,0.22)',
    shadow: '#000000',
  },
};

const STRINGS = {
  en: {
    today: 'Today',
    addTask: 'Add a task…',
    add: 'Add',
    done: 'done',
    open: 'open',
    nothing: 'Nothing here yet.',
    previewLock: 'Preview lock screen',
    backToTasks: 'Back to tasks',
    allDone: 'All done. Enjoy your day.',
    lockNote: 'Preview of your lock-screen wallpaper. Tick tasks in the app or widget.',
    settings: 'Settings',
    profile: 'Profile',
    localProfile: 'Local profile',
    yourName: 'Your name',
    lockScreen: 'Lock screen',
    wallpaper: 'Auto-update wallpaper',
    widget: 'Widget',
    screensaver: 'Screensaver while charging',
    lockNoteSettings: 'Wallpaper shows your day. Tick tasks via widget or screensaver.',
    notifications: 'Notifications',
    morning: 'Daily morning summary',
    reminders: 'Task reminders',
    appearance: 'Appearance',
    theme: 'Theme',
    cream: 'Cream',
    ink: 'Ink',
    language: 'Language',
    english: 'English',
    hindi: 'हिन्दी',
    about: 'About',
    version: 'Version',
    privacy: 'Privacy policy',
    help: 'Help',
    boxes: { now: 'Now', important: 'Important', later: 'Later', someday: 'Someday' } as Record<Box, string>,
    hints: { now: 'Focus first', important: 'Today', later: 'When free', someday: 'No rush' } as Record<Box, string>,
    lastUpdated: 'Last updated: 20 December 2026',
    privacySections: [
      { h: 'What we store', b: 'Your tasks, profile name, theme, language, and settings are stored only on this device. YoloDay works fully offline, and your day never leaves your phone unless you choose to sync it.' },
      { h: "What we don't collect", b: 'We do not collect analytics, advertising identifiers, location, contacts, or usage tracking. There are no ads and no third-party trackers in the app.' },
      { h: 'Sync and integrations', b: 'Sync is optional. If you connect services such as Google Calendar, Slack, Confluence, or Jira from the YoloDay desktop app, access is granted through official OAuth sign-in — we never see or store your password. Only the events and items needed to build your day are read, and you can disconnect a service at any time.' },
      { h: 'Permissions', b: 'Notifications are used only for your morning summary and task reminders. Wallpaper access is used only to set your lock-screen day when auto-update is on. Each permission can be turned off in Settings or in your phone settings.' },
      { h: 'Your control', b: 'You can edit or delete any task at any time. Deleting the app permanently deletes all data stored on this device. If you use sync, disconnecting a service stops all further access to it.' },
      { h: 'Contact', b: 'Questions about privacy? Reach us from the YoloDay website. We will update this page whenever our practices change.' },
    ],
    helpSections: [
      { h: 'Getting started', b: 'YoloDay shows one day at a time. Add what matters, keep it visible on your lock screen, and tick things off as you go. No account is needed to begin.' },
      { h: 'Adding tasks', b: 'Type in the Add a task field, choose a box, and tap Add. Tap any task to tick it off; tap again to undo. Your tasks are saved automatically on this device.' },
      { h: 'The four boxes', b: 'Now — focus first. Important — must happen today. Later — when you are free. Someday — no rush. Keeping Now small is the secret: three tasks maximum is a good rule.' },
      { h: 'Lock screen', b: 'Your day can be set as lock-screen wallpaper so it is the first thing you see. The wallpaper is an image, so tasks cannot be ticked there — tick them in the app, on the widget, or on the screensaver. The wallpaper refreshes automatically when your tasks change.' },
      { h: 'Widget', b: 'Add the YoloDay widget to your home screen to see today at a glance and tick tasks without opening the app. Long-press your home screen, choose Widgets, and select YoloDay.' },
      { h: 'Screensaver', b: 'While your phone is charging, the screensaver shows your day full-screen. It is fully interactive — tick tasks right there. Turn it on in Settings under Lock screen.' },
      { h: 'Theme and language', b: 'Open Settings, then Appearance. Choose the Cream or Ink theme and English or Hindi language. Changes apply immediately and are remembered.' },
      { h: 'Troubleshooting', b: 'Wallpaper not updating? Check that Auto-update wallpaper is on in Settings and that YoloDay is allowed to set wallpaper in your phone settings. Widget not refreshing? Remove and re-add the widget, and make sure battery optimisation is not restricting YoloDay.' },
      { h: 'Contact', b: 'Still stuck? Reach us from the YoloDay website with your phone model and Android version, and we will help.' },
    ],
  },
  hi: {
    today: 'आज',
    addTask: 'कार्य जोड़ें…',
    add: 'जोड़ें',
    done: 'पूर्ण',
    open: 'बाकी',
    nothing: 'यहाँ अभी कुछ नहीं है।',
    previewLock: 'लॉक स्क्रीन देखें',
    backToTasks: 'कार्यों पर वापस',
    allDone: 'सब हो गया। दिन का आनंद लें।',
    lockNote: 'आपके लॉक-स्क्रीन वॉलपेपर का पूर्वावलोकन। कार्य ऐप या विजेट में टिक करें।',
    settings: 'सेटिंग्स',
    profile: 'प्रोफ़ाइल',
    localProfile: 'स्थानीय प्रोफ़ाइल',
    yourName: 'आपका नाम',
    lockScreen: 'लॉक स्क्रीन',
    wallpaper: 'वॉलपेपर अपने आप बदलें',
    widget: 'विजेट',
    screensaver: 'चार्जिंग पर स्क्रीनसेवर',
    lockNoteSettings: 'वॉलपेपर आपका दिन दिखाता है। कार्य विजेट या स्क्रीनसेवर से टिक करें।',
    notifications: 'सूचनाएँ',
    morning: 'रोज़ सुबह का सारांश',
    reminders: 'कार्य अनुस्मारक',
    appearance: 'रूप',
    theme: 'थीम',
    cream: 'क्रीम',
    ink: 'इंक',
    language: 'भाषा',
    english: 'English',
    hindi: 'हिन्दी',
    about: 'जानकारी',
    version: 'संस्करण',
    privacy: 'गोपनीयता नीति',
    help: 'मदद',
    boxes: { now: 'अभी', important: 'महत्वपूर्ण', later: 'बाद में', someday: 'कभी' } as Record<Box, string>,
    hints: { now: 'पहले यह', important: 'आज', later: 'समय मिलने पर', someday: 'कोई जल्दी नहीं' } as Record<Box, string>,
    lastUpdated: 'अंतिम अपडेट: 20 दिसंबर 2026',
    privacySections: [
      { h: 'हम क्या संग्रहीत करते हैं', b: 'आपके कार्य, प्रोफ़ाइल नाम, थीम, भाषा और सेटिंग्स केवल इस डिवाइस पर संग्रहीत होते हैं। YoloDay पूरी तरह ऑफ़लाइन काम करता है, और जब तक आप सिंक न चुनें, आपका दिन आपके फ़ोन से बाहर नहीं जाता।' },
      { h: 'हम क्या एकत्र नहीं करते', b: 'हम एनालिटिक्स, विज्ञापन पहचानकर्ता, स्थान, संपर्क या उपयोग ट्रैकिंग एकत्र नहीं करते। ऐप में कोई विज्ञापन और कोई थर्ड-पार्टी ट्रैकर नहीं है।' },
      { h: 'सिंक और एकीकरण', b: 'सिंक वैकल्पिक है। यदि आप YoloDay डेस्कटॉप ऐप से Google Calendar, Slack, Confluence या Jira जैसी सेवाएँ जोड़ते हैं, तो पहुँच आधिकारिक OAuth साइन-इन से मिलती है — हम आपका पासवर्ड कभी नहीं देखते या संग्रहीत नहीं करते। केवल आपके दिन के लिए आवश्यक इवेंट और आइटम पढ़े जाते हैं, और आप किसी भी समय सेवा डिस्कनेक्ट कर सकते हैं।' },
      { h: 'अनुमतियाँ', b: 'सूचनाएँ केवल आपके सुबह के सारांश और कार्य अनुस्मारक के लिए उपयोग होती हैं। वॉलपेपर पहुँच केवल तब उपयोग होती है जब ऑटो-अपडेट चालू हो और आपका लॉक-स्क्रीन दिन सेट करना हो। प्रत्येक अनुमति सेटिंग्स या फ़ोन सेटिंग्स में बंद की जा सकती है।' },
      { h: 'आपका नियंत्रण', b: 'आप किसी भी कार्य को कभी भी बदल या हटा सकते हैं। ऐप हटाने से इस डिवाइस पर संग्रहीत सारा डेटा स्थायी रूप से हट जाता है। यदि आप सिंक उपयोग करते हैं, तो सेवा डिस्कनेक्ट करने से उसकी आगे की पहुँच बंद हो जाती है।' },
      { h: 'संपर्क', b: 'गोपनीयता पर प्रश्न हैं? YoloDay वेबसाइट से हमसे संपर्क करें। हमारी प्रथाएँ बदलने पर हम यह पृष्ठ अपडेट करेंगे।' },
    ],
    helpSections: [
      { h: 'शुरुआत करें', b: 'YoloDay एक बार में एक दिन दिखाता है। जो महत्वपूर्ण है वह जोड़ें, उसे लॉक स्क्रीन पर दृश्य रखें, और काम होते ही टिक करें। शुरू करने के लिए खाता आवश्यक नहीं है।' },
      { h: 'कार्य जोड़ना', b: 'कार्य जोड़ें फ़ील्ड में लिखें, बॉक्स चुनें और जोड़ें पर टैप करें। किसी कार्य को टिक करने के लिए उस पर टैप करें; वापस करने के लिए फिर टैप करें। आपके कार्य इस डिवाइस पर अपने आप सहेजे जाते हैं।' },
      { h: 'चार बॉक्स', b: 'अभी — पहले ध्यान दें। महत्वपूर्ण — आज होना ही चाहिए। बाद में — समय मिलने पर। कभी — कोई जल्दी नहीं। अभी बॉक्स छोटा रखना ही रहस्य है: अधिकतम तीन कार्य अच्छा नियम है।' },
      { h: 'लॉक स्क्रीन', b: 'आपका दिन लॉक-स्क्रीन वॉलपेपर के रूप में सेट किया जा सकता है ताकि वह सबसे पहले दिखे। वॉलपेपर एक छवि है, इसलिए वहाँ कार्य टिक नहीं हो सकते — उन्हें ऐप, विजेट या स्क्रीनसेवर में टिक करें। कार्य बदलने पर वॉलपेपर अपने आप ताज़ा होता है।' },
      { h: 'विजेट', b: 'आज का दिन एक नज़र में देखने और ऐप खोले बिना कार्य टिक करने के लिए होम स्क्रीन पर YoloDay विजेट जोड़ें। होम स्क्रीन को देर तक दबाएँ, विजेट चुनें और YoloDay चुनें।' },
      { h: 'स्क्रीनसेवर', b: 'फ़ोन चार्ज होते समय स्क्रीनसेवर आपका दिन पूरी स्क्रीन पर दिखाता है। यह पूरी तरह इंटरैक्टिव है — कार्य वहीं टिक करें। इसे सेटिंग्स में लॉक स्क्रीन के अंतर्गत चालू करें।' },
      { h: 'थीम और भाषा', b: 'सेटिंग्स खोलें, फिर रूप चुनें। क्रीम या इंक थीम और English या हिन्दी भाषा चुनें। बदलाव तुरंत लागू होते हैं और याद रखे जाते हैं।' },
      { h: 'समस्या निवारण', b: 'वॉलपेपर अपडेट नहीं हो रहा? जाँचें कि सेटिंग्स में वॉलपेपर अपने आप बदलें चालू है और फ़ोन सेटिंग्स में YoloDay को वॉलपेपर सेट करने की अनुमति है। विजेट ताज़ा नहीं हो रहा? विजेट हटाकर फिर जोड़ें, और सुनिश्चित करें कि बैटरी ऑप्टिमाइज़ेशन YoloDay को सीमित नहीं कर रहा।' },
      { h: 'संपर्क', b: 'फिर भी अटके हैं? अपने फ़ोन मॉडल और Android संस्करण के साथ YoloDay वेबसाइट से संपर्क करें, हम मदद करेंगे।' },
    ],
  },
};

type Strings = (typeof STRINGS)['en'];

interface Task {
  id: string;
  title: string;
  box: Box;
  done: boolean;
}

const BOX_IDS: Box[] = ['now', 'important', 'later', 'someday'];

const seed: Task[] = [
  { id: '1', title: 'Review pull requests', box: 'now', done: false },
  { id: '2', title: 'Team standup — 11:00', box: 'important', done: false },
  { id: '3', title: 'Update project docs', box: 'later', done: false },
  { id: '4', title: 'Learn a new framework', box: 'someday', done: true },
];

const STORAGE_KEY = 'yoloday-state-v1';

interface SettingsState {
  wallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  morningSummary: boolean;
  reminders: boolean;
}

function Toggle({
  on,
  onPress,
  styles,
}: {
  on: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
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

function Section({
  label,
  styles,
  children,
}: {
  label: string;
  styles: ReturnType<typeof makeStyles>;
  children: React.ReactNode;
}) {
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
  styles,
}: {
  title: string;
  value?: string;
  chevron?: boolean;
  last?: boolean;
  onPress?: () => void;
  right?: React.ReactNode;
  styles: ReturnType<typeof makeStyles>;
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
  const [page, setPage] = useState<Page>('today');
  const [theme, setTheme] = useState<ThemeName>('cream');
  const [lang, setLang] = useState<Lang>('en');
  const [name, setName] = useState('Yash');
  const [settings, setSettings] = useState<SettingsState>({
    wallpaper: true,
    widget: true,
    screensaver: false,
    morningSummary: true,
    reminders: true,
  });
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [draft, setDraft] = useState('');
  const [box, setBox] = useState<Box>('now');
  const loaded = useRef(false);

  const c = PALETTES[theme];
  const t: Strings = STRINGS[lang];
  const styles = useMemo(() => makeStyles(c), [c]);

  // Load persisted state once.
  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const s = JSON.parse(raw);
          if (Array.isArray(s.tasks)) setTasks(s.tasks);
          if (s.settings) setSettings((v) => ({ ...v, ...s.settings }));
          if (s.theme === 'cream' || s.theme === 'ink') setTheme(s.theme);
          if (s.lang === 'en' || s.lang === 'hi') setLang(s.lang);
          if (typeof s.name === 'string') setName(s.name);
        }
      } catch {
        // Corrupt storage: keep defaults.
      } finally {
        loaded.current = true;
      }
    })();
  }, []);

  // Persist on every change after initial load.
  useEffect(() => {
    if (!loaded.current) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ tasks, settings, theme, lang, name }),
    ).catch(() => {});
  }, [tasks, settings, theme, lang, name]);

  const flip = (key: keyof SettingsState) =>
    setSettings((v) => ({ ...v, [key]: !v[key] }));

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((v) => [{ id: Date.now().toString(), title, box, done: false }, ...v]);
    setDraft('');
  };

  const toggleTask = (id: string) =>
    setTasks((v) => v.map((task) => (task.id === id ? { ...task, done: !task.done } : task)));

  const done = tasks.filter((task) => task.done).length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const today = new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <View style={styles.screen}>
      <StatusBar style={theme === 'ink' ? 'light' : 'dark'} />

      {page === 'today' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <View style={styles.headerTop}>
              <Text style={styles.wordmark}>YoloDay</Text>
              <Pressable
                onPress={() => setPage('settings')}
                style={({ pressed }) => [styles.gearBtn, pressed && styles.pressed]}
                hitSlop={6}
                accessibilityLabel={t.settings}
              >
                <Text style={styles.gearIcon}>⚙</Text>
              </Pressable>
            </View>
            <Text style={styles.date}>{today}</Text>
            <Text style={styles.title}>{t.today}</Text>
            <View style={styles.progressRow}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.progressText}>
                {done}/{tasks.length} {t.done}
              </Text>
            </View>
          </View>

          <View style={styles.addCard}>
            <View style={styles.addRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={add}
                placeholder={t.addTask}
                placeholderTextColor={c.faint}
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
                  <Text style={styles.addBtnText}>{t.add}</Text>
                </Pressable>
              </View>
            </View>
            <View style={styles.chips}>
              {BOX_IDS.map((id) => (
                <Pressable
                  key={id}
                  onPress={() => setBox(id)}
                  style={[styles.chip, box === id && styles.chipOn]}
                >
                  <Text style={[styles.chipText, box === id && styles.chipTextOn]}>
                    {t.boxes[id]}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <Pressable onPress={() => setPage('lock')} style={styles.previewLink} hitSlop={8}>
            <Text style={styles.previewLinkText}>{t.previewLock}</Text>
          </Pressable>

          {BOX_IDS.map((id) => {
            const items = tasks.filter((task) => task.box === id);
            const open = items.filter((task) => !task.done).length;
            return (
              <View key={id} style={styles.box}>
                <View style={styles.boxHeader}>
                  <Text style={styles.boxLabel}>{t.boxes[id]}</Text>
                  <Text style={styles.boxHint}>
                    {items.length ? `${open} ${t.open}` : t.hints[id]}
                  </Text>
                </View>
                {items.length === 0 ? (
                  <Text style={styles.empty}>{t.nothing}</Text>
                ) : (
                  items.map((task, i) => (
                    <Pressable
                      key={task.id}
                      onPress={() => toggleTask(task.id)}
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

      {page === 'settings' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('today')} hitSlop={10} style={styles.backRow}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.settings}</Text>
            </Pressable>
          </View>

          <Section label={t.profile} styles={styles}>
            <View style={styles.profileRow}>
              <View style={styles.avatar}>
                <Image source={require('./assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
              </View>
              <View style={styles.profileText}>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder={t.yourName}
                  placeholderTextColor={c.faint}
                  style={styles.profileNameInput}
                  returnKeyType="done"
                />
                <Text style={styles.profileSub}>{t.localProfile}</Text>
              </View>
            </View>
          </Section>

          <Section label={t.lockScreen} styles={styles}>
            <Row styles={styles} title={t.wallpaper} right={<Toggle styles={styles} on={settings.wallpaper} onPress={() => flip('wallpaper')} />} />
            <Row styles={styles} title={t.widget} right={<Toggle styles={styles} on={settings.widget} onPress={() => flip('widget')} />} />
            <Row styles={styles} title={t.screensaver} last right={<Toggle styles={styles} on={settings.screensaver} onPress={() => flip('screensaver')} />} />
          </Section>
          <Text style={styles.sectionNote}>{t.lockNoteSettings}</Text>

          <Section label={t.notifications} styles={styles}>
            <Row styles={styles} title={t.morning} right={<Toggle styles={styles} on={settings.morningSummary} onPress={() => flip('morningSummary')} />} />
            <Row styles={styles} title={t.reminders} last right={<Toggle styles={styles} on={settings.reminders} onPress={() => flip('reminders')} />} />
          </Section>

          <Section label={t.appearance} styles={styles}>
            <Row
              styles={styles}
              title={t.theme}
              value={theme === 'cream' ? t.cream : t.ink}
              chevron
              onPress={() => setPage('theme')}
            />
            <Row
              styles={styles}
              title={t.language}
              value={lang === 'en' ? t.english : t.hindi}
              chevron
              last
              onPress={() => setPage('language')}
            />
          </Section>

          <Section label={t.about} styles={styles}>
            <Row styles={styles} title={t.version} value="0.1.0" />
            <Row styles={styles} title={t.privacy} chevron onPress={() => setPage('privacy')} />
            <Row styles={styles} title={t.help} chevron last onPress={() => setPage('help')} />
          </Section>
        </ScrollView>
      )}

      {(page === 'theme' || page === 'language') && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={styles.backRow}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{page === 'theme' ? t.theme : t.language}</Text>
            </Pressable>
          </View>
          <View style={styles.sectionCard}>
            {page === 'theme'
              ? (['cream', 'ink'] as ThemeName[]).map((id, i) => (
                  <Pressable
                    key={id}
                    onPress={() => setTheme(id)}
                    style={[styles.optionRow, i === 0 && styles.rowDivider]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: theme === id }}
                  >
                    <View style={[styles.swatch, id === 'cream' ? styles.swatchCream : styles.swatchInk]} />
                    <Text style={styles.rowTitle}>{id === 'cream' ? t.cream : t.ink}</Text>
                    <View style={[styles.radio, theme === id && styles.radioOn]}>
                      {theme === id ? <Text style={styles.radioTick}>✓</Text> : null}
                    </View>
                  </Pressable>
                ))
              : (['en', 'hi'] as Lang[]).map((id, i) => (
                  <Pressable
                    key={id}
                    onPress={() => setLang(id)}
                    style={[styles.optionRow, i === 0 && styles.rowDivider]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: lang === id }}
                  >
                    <Text style={styles.rowTitle}>{id === 'en' ? t.english : t.hindi}</Text>
                    <View style={[styles.radio, lang === id && styles.radioOn]}>
                      {lang === id ? <Text style={styles.radioTick}>✓</Text> : null}
                    </View>
                  </Pressable>
                ))}
          </View>
        </ScrollView>
      )}

      {(page === 'privacy' || page === 'help') && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={styles.backRow}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{page === 'privacy' ? t.privacy : t.help}</Text>
            </Pressable>
          </View>
          {page === 'privacy' ? <Text style={styles.docUpdated}>{t.lastUpdated}</Text> : null}
          <View style={styles.docCard}>
            {(page === 'privacy' ? t.privacySections : t.helpSections).map((sec, i) => (
              <View key={sec.h} style={[styles.docSection, i > 0 && styles.docDivider]}>
                <Text style={styles.docHeading}>{sec.h}</Text>
                <Text style={styles.docBody}>{sec.b}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.docBrand}>YoloDay · {t.version} 0.1.0</Text>
        </ScrollView>
      )}

      {page === 'lock' && (
        <View style={styles.wallpaper}>
          {/* Top space stays empty: Android draws the lock-screen clock there. */}
          <View style={styles.wallpaperClockSpace} />
          <Text style={styles.wallpaperDate}>{today}</Text>
          <View style={styles.wallpaperCard}>
            {BOX_IDS.map((id) => {
              const items = tasks.filter((task) => task.box === id && !task.done);
              if (!items.length) return null;
              return (
                <View key={id} style={styles.wallpaperGroup}>
                  <Text style={styles.boxLabel}>{t.boxes[id]}</Text>
                  {items.map((task) => (
                    <Text key={task.id} style={styles.wallpaperTask}>
                      ○&nbsp;&nbsp;{task.title}
                    </Text>
                  ))}
                </View>
              );
            })}
            {tasks.every((task) => task.done) ? (
              <Text style={styles.wallpaperTask}>{t.allDone}</Text>
            ) : null}
          </View>
          <Text style={styles.wallpaperBrand}>YoloDay</Text>
          <Pressable onPress={() => setPage('today')} style={styles.backBtn} hitSlop={8}>
            <Text style={styles.backBtnText}>{t.backToTasks}</Text>
          </Pressable>
          <Text style={styles.wallpaperNote}>{t.lockNote}</Text>
        </View>
      )}
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { paddingHorizontal: 20, paddingTop: 60, paddingBottom: 28, gap: 14 },
    pressed: { opacity: 0.75 },

    header: { gap: 4, marginBottom: 4 },
    headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    wordmark: {
      fontSize: 13,
      fontWeight: '800',
      letterSpacing: 2,
      textTransform: 'uppercase',
      color: c.text,
    },
    gearBtn: {
      width: 40, height: 40, borderRadius: 20,
      backgroundColor: c.card, borderWidth: 1, borderColor: c.border,
      alignItems: 'center', justifyContent: 'center',
    },
    gearIcon: { fontSize: 19, color: c.text, lineHeight: 22 },
    date: { fontSize: 14, color: c.muted },
    title: { fontSize: 32, fontWeight: '700', letterSpacing: -0.5, color: c.text },
    progressRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
    progressTrack: {
      flex: 1, height: 6, borderRadius: 3,
      backgroundColor: c.track, overflow: 'hidden',
    },
    progressFill: { height: '100%', borderRadius: 3, backgroundColor: c.yellow },
    progressText: { fontSize: 13, fontWeight: '600', color: c.muted },

    addCard: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 16,
      marginTop: 20,
      shadowColor: c.shadow,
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
      backgroundColor: c.input,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 13,
      fontSize: 16,
      color: c.text,
    },
    addBtn: {
      backgroundColor: c.yellow,
      borderRadius: 14,
      paddingHorizontal: 22,
      paddingVertical: 14,
      minWidth: 76,
      alignItems: 'center',
      justifyContent: 'center',
    },
    addBtnText: { fontSize: 16, fontWeight: '600', color: c.onYellow },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
    chip: {
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
    },
    chipOn: { backgroundColor: c.chipOnBg, borderColor: c.chipOnBg },
    chipText: { fontSize: 13, fontWeight: '600', color: c.text },
    chipTextOn: { color: c.chipOnText },

    previewLink: { alignSelf: 'center', paddingVertical: 4 },
    previewLinkText: {
      fontSize: 14, fontWeight: '600', color: c.muted, textDecorationLine: 'underline',
    },

    box: {
      backgroundColor: c.card,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 18,
      paddingVertical: 16,
      gap: 6,
      shadowColor: c.shadow,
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
      color: c.muted,
    },
    boxHint: { fontSize: 12, fontWeight: '600', color: c.faint },
    empty: { fontSize: 15, color: c.faint, paddingVertical: 8 },
    task: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
    taskDivider: { borderTopWidth: 1, borderTopColor: c.border },
    check: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: c.yellow,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkOn: { backgroundColor: c.yellow },
    tick: { fontSize: 13, fontWeight: '800', color: c.onYellow },
    taskText: { flex: 1, fontSize: 16, color: c.text },
    taskDone: { color: c.faint, textDecorationLine: 'line-through' },

    settingsHeader: { marginBottom: 4 },
    backRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    backArrow: { fontSize: 24, fontWeight: '600', color: c.text },
    settingsTitle: { fontSize: 28, fontWeight: '700', letterSpacing: -0.5, color: c.text },

    section: { gap: 8 },
    sectionLabel: {
      fontSize: 12, fontWeight: '700', letterSpacing: 1.2,
      textTransform: 'uppercase', color: c.muted, marginLeft: 4,
    },
    sectionCard: {
      backgroundColor: c.card, borderRadius: 20, borderWidth: 1, borderColor: c.border,
      paddingHorizontal: 18, paddingVertical: 6,
      shadowColor: c.shadow, shadowOpacity: 0.04, shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 }, elevation: 1,
    },
    sectionNote: { fontSize: 13, lineHeight: 18, color: c.faint, marginHorizontal: 4, marginTop: -6 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 15 },
    rowDivider: { borderBottomWidth: 1, borderBottomColor: c.border },
    rowTitle: { flex: 1, fontSize: 16, color: c.text },
    rowValue: { fontSize: 15, color: c.muted },
    chevron: { fontSize: 20, color: c.faint },
    bodyText: { fontSize: 16, lineHeight: 24, color: c.text, paddingVertical: 14 },
    optionRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 17 },
    swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: c.border },
    swatchCream: { backgroundColor: '#FFF8EC' },
    swatchInk: { backgroundColor: '#1F1A12' },
    radio: {
      width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: c.border,
      alignItems: 'center', justifyContent: 'center',
    },
    radioOn: { backgroundColor: c.yellow, borderColor: c.yellow },
    radioTick: { fontSize: 14, fontWeight: '800', color: c.onYellow },
    docUpdated: { fontSize: 13, color: c.faint, marginHorizontal: 4 },
    docCard: {
      backgroundColor: c.card, borderRadius: 20, borderWidth: 1, borderColor: c.border,
      paddingHorizontal: 20, paddingVertical: 8,
      shadowColor: c.shadow, shadowOpacity: 0.04, shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 }, elevation: 1,
    },
    docSection: { paddingVertical: 16, gap: 8 },
    docDivider: { borderTopWidth: 1, borderTopColor: c.border },
    docHeading: { fontSize: 17, fontWeight: '700', color: c.text },
    docBody: { fontSize: 15, lineHeight: 23, color: c.muted },
    docBrand: {
      textAlign: 'center', fontSize: 12, fontWeight: '700', letterSpacing: 1.2,
      textTransform: 'uppercase', color: c.faint, marginTop: 4,
    },

    profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
    avatar: {
      width: 52, height: 52, borderRadius: 26, overflow: 'hidden',
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border,
    },
    avatarImg: { width: '100%', height: '100%' },
    profileText: { flex: 1, gap: 2 },
    profileNameInput: { fontSize: 17, fontWeight: '700', color: c.text, padding: 0 },
    profileSub: { fontSize: 14, color: c.muted },

    toggle: {
      width: 50, height: 30, borderRadius: 15, padding: 3,
      backgroundColor: c.toggleOff, justifyContent: 'center',
    },
    toggleOn: { backgroundColor: c.yellow },
    toggleKnob: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFF' },
    toggleKnobOn: { alignSelf: 'flex-end' },

    backBtn: {
      marginTop: 24,
      backgroundColor: c.yellow,
      borderRadius: 999,
      paddingHorizontal: 22,
      paddingVertical: 12,
    },
    backBtnText: { fontSize: 15, fontWeight: '600', color: c.onYellow },

    wallpaper: {
      flex: 1,
      backgroundColor: c.bg,
      paddingHorizontal: 24,
      paddingBottom: 24,
      alignItems: 'center',
    },
    wallpaperClockSpace: { height: '24%' },
    wallpaperDate: { fontSize: 20, fontWeight: '700', color: c.text },
    wallpaperCard: {
      alignSelf: 'stretch',
      marginTop: 20,
      backgroundColor: c.card,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: c.border,
      padding: 22,
      gap: 16,
    },
    wallpaperGroup: { gap: 8 },
    wallpaperTask: { fontSize: 17, color: c.text },
    wallpaperBrand: {
      marginTop: 20,
      fontSize: 13,
      fontWeight: '800',
      letterSpacing: 2,
      textTransform: 'uppercase',
      color: c.muted,
    },
    wallpaperNote: {
      marginTop: 'auto',
      textAlign: 'center',
      fontSize: 13,
      lineHeight: 19,
      color: c.faint,
    },
  });
}
