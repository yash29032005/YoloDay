import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  AppState,
  BackHandler,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import {
  clearBackgroundSyncConfig,
  isNativeAvailable,
  openScreensaverSettings,
  requestBackgroundSync,
  setBackgroundSyncConfig,
  localDateKey,
  setWallpaper,
  updateWidget,
  type WallpaperTarget,
} from './src/native';
import { subscribeTasksStream } from './src/realtime';

// Required so the OAuth browser tab can hand the redirect back to the app.
WebBrowser.maybeCompleteAuthSession();

// When unset (or empty), both fall back to production so a store/EAS build
// with no env configured still reaches the real server and website.
const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://yoloday-api.onrender.com').replace(/\/+$/, '');
const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL || 'https://yoloday.onrender.com').replace(/\/+$/, '');
// OAuth runs server-side: the API bounces through the provider and redirects
// back to this deep link with a token. No client IDs live in the app.
const AUTH_REDIRECT = 'yoloday://auth';
const DEBUG_SYNC = process.env.EXPO_PUBLIC_DEBUG_SYNC === '1';
const debugSync = (...args: unknown[]) => { if (DEBUG_SYNC) console.log('[sync]', new Date().toISOString(), ...args); };

type Lang = 'en' | 'hi';
type ViewMode = 'day' | 'week';
type Page = 'today' | 'calendar' | 'notes' | 'tags' | 'settings' | 'profile' | 'lock' | 'privacy' | 'help' | 'language';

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
  hover: string;
  raised: string;
}

// Fixed theme: black bg, light-black surfaces, white text, light-yellow accents.
// Base values mirror packages/shared/src/theme.ts (single source of truth);
// border/hover/raised are the Notion-style hairline + press-state derivations
// of that palette, matching desktop.
const COLORS: Palette = {
  bg: '#0A0A0A',
  card: '#171717',
  input: '#101010',
  text: '#FFFFFF',
  muted: 'rgba(255,255,255,0.60)',
  faint: 'rgba(255,255,255,0.40)',
  border: 'rgba(255,255,255,0.09)',
  yellow: '#F7D774',
  onYellow: '#0A0A0A',
  chipOnBg: 'rgba(247,215,116,0.16)',
  chipOnText: '#F7D774',
  track: 'rgba(255,255,255,0.12)',
  toggleOff: 'rgba(255,255,255,0.14)',
  shadow: '#0A0A0A',
  hover: 'rgba(255,255,255,0.055)',
  raised: '#262626',
};

const STRINGS = {
  en: {
    today: 'Today',
    addTask: 'Add a task…',
    add: 'Add',
    done: 'done',
    nothing: 'Nothing yet.',
    previewLock: 'Preview',
    settings: 'Settings',
    profile: 'Profile',
    localProfile: 'Local profile',
    yourName: 'Your name',
    continueGoogle: 'Continue with Google',
    continueGitHub: 'Continue with GitHub',
    or: 'or',
    priceNote: '₹99 once · Lifetime',
    name: 'Name',
    email: 'Email',
    password: 'Password',
    passwordCreate: 'Password (8+ characters)',
    signIn: 'Sign in',
    createAccount: 'Create account',
    forgotPassword: 'Forgot password?',
    backToSignIn: 'Back to sign in',
    back: 'Back',
    ok: 'OK',
    moreInfo: 'More info',
    resendCode: 'Resend code',
    checkEmail: 'Check your email',
    resetTitle: 'Forgot password',
    sendResetLink: 'Send reset link',
    resetLinkSent: 'Reset link sent.',
    codeSentTo: 'Enter the 6-digit code sent to {email}.',
    code: '123456',
    verify: 'Verify',
    codeSent: 'Code sent.',
    devCode: 'Dev code',
    signInFailed: 'Sign-in failed. Try again.',
    invalidCredentials: 'Wrong email or password.',
    passwordNotSet:
      'No password set. Use “Forgot password?” or Google/GitHub.',
    oauthCancelled: 'Sign-in cancelled.',
    networkError: 'Could not reach the server ({url}).',
    couldNotOpen: 'Could not open {url}.',
    enterName: 'Enter your name.',
    enterEmail: 'Enter a valid email.',
    enterPassword: 'Password must be at least 8 characters.',
    enterCode: 'Enter the 6-digit code.',
    checking: 'Checking…',
    pleaseWait: 'Please wait…',
    paywallTitle: 'YoloDay Lifetime',
    paywallOnce: 'one-time',
    paywallBenefits: [
      'Lock-screen day',
      'Widget & screensaver',
      'Sync: 1 mobile + 1 laptop',
    ],
    paywallBody: 'No subscription.',
    getLifetime: 'Get Lifetime',
    paidRefresh: "I've paid",
    stillUnpaid: 'No payment found yet.',
    logout: 'Log out',
    lifetime: 'Lifetime',
    deviceLimitTitle: 'Another mobile is linked',
    deviceLimitBody: '1 mobile allowed. Replace the other mobile?',
    replaceDevice: 'Replace other mobile',
    connectedDevices: 'Connected devices',
    thisDevice: 'This device',
    mobileDevice: 'Mobile',
    desktopDevice: 'Laptop',
    lastSeen: 'Last seen {date}',
    disconnectDevice: 'Disconnect',
    disconnectDeviceTitle: 'Disconnect {name}?',
    disconnectDeviceBody: 'It must sign in again to sync.',
    disconnectCurrentBody: 'This logs you out on this phone.',
    deviceDisconnected: 'Device disconnected.',
    deviceDisconnectFailed: 'Could not disconnect the device. Try again.',
    devicesLoadFailed: 'Could not load connected devices.',
    noDevices: 'No connected devices.',
    retry: 'Retry',
    lockScreen: 'Lock screen',
    wallpaper: 'Wallpaper',
    widget: 'Widget',
    screensaver: 'Screensaver',
    screensaverInfo: 'Shows your day while charging.',
    lockNoteSettings: 'Wallpaper updates automatically. Tap the widget or screensaver to tick tasks in YoloDay.',
    setLockNow: 'Set lock wallpaper',
    setHomeLock: 'Set home + lock',
    wallpaperUpdated: 'Wallpaper set.',
    wallpaperFailed: 'Could not set wallpaper.',
    nativeUnavailable: 'Needs the YoloDay app build — not Expo Go.',
    widgetGuide: 'Widget: long-press home screen → Widgets → YoloDay.',
    selectScreensaver: 'Select YoloDay as screen saver',
    deselectScreensaver: 'Turn off the screen saver, or select None',
    screensaverSettingsFailed: 'Could not open screen saver settings.',
    notifications: 'Notifications',
    morning: 'Morning summary',
    reminders: 'Reminders',
    appearance: 'Appearance',
    language: 'Language',
    english: 'English',
    hindi: 'हिन्दी',
    about: 'About',
    version: 'Version',
    privacy: 'Privacy policy',
    help: 'Help',
    day: 'Day',
    previous: 'Previous',
    next: 'Next',
    week: 'Week',
    calendar: 'Calendar',
    addTaskFor: 'Add a task for {date}…',
    moveTask: 'Move task',
    moveToTomorrow: 'Tomorrow',
    moveHint: 'Tap a task to edit. Long-press to move it.',
    editTask: 'Edit task',
    title: 'Title',
    date: 'Date',
    time: 'Time',
    allDay: 'All day',
    timePlaceholder: 'e.g. 6:00 PM',
    enterValidTime: 'Enter a valid time, e.g. 6:00 PM.',
    viewAll: 'View all',
    tags: 'Tags',
    addTag: 'Add a tag…',
    allTags: 'All',
    newTag: 'New tag',
    editTag: 'Edit tag',
    tagNamePlaceholder: 'work, home, gym…',
    tagColor: 'Color',
    noTags: 'No tags yet.',
    deleteTag: 'Delete tag',
    deleteTagTitle: 'Delete “{name}”?',
    deleteTagBody: 'It will be removed from {count} tasks.',
    deleteTagBodyOne: 'It will be removed from 1 task.',
    deleteTagBodyNone: 'No tasks use it.',
    tagSaved: 'Tag saved.',
    tagDeleted: 'Tag deleted.',
    tagExists: 'That tag already exists.',
    enterTagName: 'Enter a tag name.',
    noTasksWithTag: 'No tasks with this tag.',
    tagsConflict: 'Tags updated on another device.',
    filterByTag: 'Filter by {name}',
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    deleteTask: 'Delete task',
    markDone: 'Mark done',
    markOpen: 'Mark open',
    source: 'Source',
    moreTasks: '+{count} more',
    notes: 'Notes',
    countdowns: 'Countdowns',
    addCountdown: 'Add countdown',
    editCountdown: 'Edit countdown',
    deleteCountdown: 'Delete countdown',
    countdownTitlePlaceholder: 'Exam, trip, birthday…',
    noCountdowns: 'No countdowns yet.',
    noNotes: 'No notes yet.',
    addNote: 'Add note',
    editNote: 'Edit note',
    deleteNote: 'Delete note',
    noteTitlePlaceholder: 'Title',
    noteBodyPlaceholder: 'Write something…',
    noteDateOptional: 'Date',
    noDate: 'No date',
    pinned: 'Pinned',
    pin: 'Pin',
    unpin: 'Unpin',
    datePlaceholder: 'YYYY-MM-DD',
    enterTitle: 'Enter a title.',
    enterValidDate: 'Enter a valid date (YYYY-MM-DD).',
    noteSaved: 'Note saved.',
    noteDeleted: 'Note deleted.',
    countdownSaved: 'Countdown saved.',
    countdownDeleted: 'Countdown deleted.',
    daysLeft: '{count} days left',
    dayLeft: '1 day left',
    daysAgo: '{count} days ago',
    dayAgo: '1 day ago',
    tomorrow: 'Tomorrow',
    countdownLabel: '{title} · {when}',
    syncIntegrations: 'Integrations',
    slackLinkPlaceholder: 'Slack link code',
    slackLink: 'Link Slack',
    slackLinked: 'Slack linked.',
    slackLinkFailed: 'Could not link Slack. Check the code.',
    notionChooseDatabase: 'Notion database',
    notionChooseHint: 'Pages need a title + due date.',
    notionNoDatabases: 'No databases shared. Reconnect Notion and select yours.',
    notionDatabaseSet: 'Notion database set.',
    notionDatabaseFailed: 'Could not set the Notion database. Try again.',
    reconnect: 'Reconnect',
    needsReconnect: 'Needs reconnect',
    integrationOptions: 'Options',
    optionsSaved: 'Options saved.',
    optionsSaveFailed: 'Could not save options. Try again.',
    connectOnlyNote: 'Connect-only — no sync yet.',
    slackDetailNote: 'Teammates: /yoloday, then enter the link code.',
    missingEnv: 'Missing: {vars}',
    lastSyncError: 'Error: {error}',
    jiraAssignedToMeOnly: 'Assigned to me',
    jiraOrderBy: 'Order by',
    jiraOrderSla: 'SLA',
    jiraOrderDue: 'Due',
    jiraOrderUpdated: 'Updated',
    includeDone: 'Include done',
    jiraProjectFilter: 'Project filter',
    jiraProjectFilterPlaceholder: 'ENG, OPS',
    jiraProjectFilterHint: 'Project keys, comma-separated. Blank = all.',
    notionIncludeUndated: 'Undated pages',
    calendarRange: 'Range',
    calendarTodayOnly: 'Today only',
    calendarNext7Days: 'Next 7 days',
    calendarIncludeAllDay: 'All-day events',
    slackDefaultTag: 'Default tag',
    slackDefaultTagPlaceholder: 'slack',
    slackDefaultDate: 'Default date',
    advanced: 'Advanced',
    webhook: 'Webhook',
    webhookNote: 'Add tasks from other apps with a private URL.',
    webhookCreate: 'Create URL',
    webhookRotate: 'Rotate',
    webhookRevoke: 'Revoke',
    webhookActive: 'Active · …{hint}',
    webhookActivePlain: 'Active',
    webhookNotCreated: 'Not set up',
    webhookLastUsed: 'Last used {date}',
    webhookUrlLabel: 'Webhook URL',
    webhookCopyNow: "Save this URL now. It won't be shown again.",
    webhookCopyUrl: 'Copy / share',
    webhookCopyCurl: 'Copy example',
    webhookCreated: 'Webhook URL created.',
    webhookRotated: 'URL rotated. The old URL no longer works.',
    webhookRevoked: 'Webhook URL revoked.',
    webhookFailed: 'Something went wrong. Try again.',
    webhookRotateTitle: 'Rotate URL?',
    webhookRotateBody: 'The current URL will stop working immediately.',
    webhookRevokeTitle: 'Revoke URL?',
    webhookRevokeBody: 'Other apps will no longer be able to add tasks with this URL.',
    webhookDeveloper: 'Developer',
    webhookPresets: 'Slack: /yoloday buy milk tomorrow\nGitHub Actions: POST with curl\nShortcuts: send plain text',
    connect: 'Connect',
    disconnect: 'Disconnect',
    syncNow: 'Sync now',
    connected: 'Connected',
    notConnected: 'Not connected',
    notConfigured: 'Not configured',
    integrationsUnavailable: 'Integrations unavailable.',
    connectingHint: 'Finish sign-in in the browser, then come back here.',
    lastSynced: 'Last synced {date}',
    syncedTasks: '{label} synced — {count} tasks',
    syncedLabel: '{label} synced.',
    disconnected: 'Disconnected.',
    syncFailed: 'Sync failed. Try again.',
    connectFailed: 'Could not connect. Try again.',
    disconnectFailed: 'Could not disconnect. Try again.',
    nameSaved: 'Name saved.',
    nameSaveFailed: 'Could not save your name. Try again.',
    lastUpdated: 'Last updated: 20 December 2026',
    privacySections: [
      { h: 'What we store', b: 'Tasks, profile, language and settings stay on this device and sync to your account. Works offline; changes sync when back online.' },
      { h: "What we don't collect", b: 'No analytics, ads, location, contacts or trackers.' },
      { h: 'Sync and integrations', b: 'Connected services (Google Calendar, Slack, Confluence, Jira) use official OAuth — we never see your password. Only items needed for your day are read. Disconnect anytime in Settings.' },
      { h: 'Permissions', b: 'Notifications: morning summary and reminders only. Wallpaper: only to set your lock-screen day when on. Turn either off in Settings or phone settings.' },
      { h: 'Your control', b: 'Edit or delete tasks anytime. Deleting the app deletes on-device data. Disconnecting a service stops its access.' },
      { h: 'Contact', b: 'Questions? Reach us from the YoloDay website. This page updates when practices change.' },
    ],
    helpSections: [
      { h: 'Getting started', b: 'One day at a time. Add tasks, keep them on your lock screen, tick them off. ₹99 once syncs 1 mobile + 1 laptop.' },
      { h: 'Adding tasks', b: 'Type a task and tap Add. Tap the circle to tick off, tap the task to edit, long-press to move it.' },
      { h: 'Day, Week, Calendar', b: 'Switch Day/Week at the top. Calendar shows the month — tap a day to open it.' },
      { h: 'Tags', b: 'Colored labels like work or home. Tap a tag to filter. Manage tags from Tags.' },
      { h: 'Lock screen', b: 'Your day as wallpaper, refreshed automatically. Tick tasks in the app — tap the widget or screensaver to open it.' },
      { h: 'Widget', b: 'Long-press home screen → Widgets → YoloDay. Tap it to open YoloDay.' },
      { h: 'Screensaver', b: 'Shows your day while charging. Turn it on in Settings, then select YoloDay.' },
      { h: 'Language', b: 'Settings → Appearance → Language.' },
      { h: 'Troubleshooting', b: 'Wallpaper not updating? Check Wallpaper is on in Settings and allowed in phone settings. Widget stale? Re-add it and exempt YoloDay from battery optimisation.' },
      { h: 'Contact', b: 'Still stuck? Contact us from the YoloDay website with your phone model and Android version.' },
    ],
  },
  hi: {
    today: 'आज',
    addTask: 'कार्य जोड़ें…',
    add: 'जोड़ें',
    done: 'पूर्ण',
    nothing: 'अभी कुछ नहीं।',
    previewLock: 'पूर्वावलोकन',
    settings: 'सेटिंग्स',
    profile: 'प्रोफ़ाइल',
    localProfile: 'स्थानीय प्रोफ़ाइल',
    yourName: 'आपका नाम',
    continueGoogle: 'Google से जारी रखें',
    continueGitHub: 'GitHub से जारी रखें',
    or: 'या',
    priceNote: '₹99 एक बार · Lifetime',
    name: 'नाम',
    email: 'ईमेल',
    password: 'पासवर्ड',
    passwordCreate: 'पासवर्ड (8+ अक्षर)',
    signIn: 'साइन इन करें',
    createAccount: 'खाता बनाएँ',
    forgotPassword: 'पासवर्ड भूल गए?',
    backToSignIn: 'साइन इन पर वापस',
    back: 'वापस',
    ok: 'ठीक है',
    moreInfo: 'और जानकारी',
    resendCode: 'कोड फिर भेजें',
    checkEmail: 'अपना ईमेल देखें',
    resetTitle: 'पासवर्ड भूल गए',
    sendResetLink: 'रीसेट लिंक भेजें',
    resetLinkSent: 'रीसेट लिंक भेजा गया।',
    codeSentTo: '{email} पर भेजा गया 6-अंकों का कोड डालें।',
    code: '123456',
    verify: 'सत्यापित करें',
    codeSent: 'कोड भेजा गया।',
    devCode: 'Dev कोड',
    signInFailed: 'साइन-इन विफल रहा। फिर प्रयास करें।',
    invalidCredentials: 'ईमेल या पासवर्ड गलत है।',
    passwordNotSet:
      'पासवर्ड सेट नहीं है। “पासवर्ड भूल गए?” या Google/GitHub उपयोग करें।',
    oauthCancelled: 'साइन-इन रद्द किया गया।',
    networkError: 'सर्वर ({url}) तक नहीं पहुँच सके।',
    couldNotOpen: '{url} नहीं खुल सका।',
    enterName: 'अपना नाम डालें।',
    enterEmail: 'सही ईमेल डालें।',
    enterPassword: 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।',
    enterCode: '6-अंकों का कोड डालें।',
    checking: 'जाँच हो रही है…',
    pleaseWait: 'कृपया प्रतीक्षा करें…',
    paywallTitle: 'YoloDay Lifetime',
    paywallOnce: 'एक बार',
    paywallBenefits: [
      'लॉक-स्क्रीन पर आपका दिन',
      'विजेट और स्क्रीनसेवर',
      'सिंक: 1 मोबाइल + 1 लैपटॉप',
    ],
    paywallBody: 'कोई सब्सक्रिप्शन नहीं।',
    getLifetime: 'Lifetime लें',
    paidRefresh: 'भुगतान कर दिया',
    stillUnpaid: 'अभी भुगतान नहीं मिला।',
    logout: 'लॉग आउट',
    lifetime: 'Lifetime',
    deviceLimitTitle: 'एक अन्य मोबाइल जुड़ा है',
    deviceLimitBody: '1 मोबाइल अनुमत है। अन्य मोबाइल बदलें?',
    replaceDevice: 'अन्य मोबाइल बदलें',
    connectedDevices: 'जुड़े डिवाइस',
    thisDevice: 'यह डिवाइस',
    mobileDevice: 'मोबाइल',
    desktopDevice: 'लैपटॉप',
    lastSeen: 'अंतिम बार {date}',
    disconnectDevice: 'डिस्कनेक्ट करें',
    disconnectDeviceTitle: '{name} डिस्कनेक्ट करें?',
    disconnectDeviceBody: 'सिंक के लिए फिर साइन इन करना होगा।',
    disconnectCurrentBody: 'इससे आप इस फ़ोन पर लॉग आउट हो जाएँगे।',
    deviceDisconnected: 'डिवाइस डिस्कनेक्ट हो गया।',
    deviceDisconnectFailed: 'डिवाइस डिस्कनेक्ट नहीं हुआ। फिर प्रयास करें।',
    devicesLoadFailed: 'जुड़े डिवाइस लोड नहीं हुए।',
    noDevices: 'कोई जुड़ा डिवाइस नहीं है।',
    retry: 'फिर प्रयास करें',
    lockScreen: 'लॉक स्क्रीन',
    wallpaper: 'वॉलपेपर',
    widget: 'विजेट',
    screensaver: 'स्क्रीनसेवर',
    screensaverInfo: 'चार्जिंग पर आपका दिन दिखाता है।',
    lockNoteSettings: 'वॉलपेपर अपने आप अपडेट होता है। कार्य टिक करने के लिए विजेट या स्क्रीनसेवर टैप करें।',
    setLockNow: 'लॉक वॉलपेपर सेट करें',
    setHomeLock: 'होम + लॉक सेट करें',
    wallpaperUpdated: 'वॉलपेपर सेट हो गया।',
    wallpaperFailed: 'वॉलपेपर सेट नहीं हो सका।',
    nativeUnavailable: 'YoloDay ऐप build चाहिए — Expo Go नहीं।',
    widgetGuide: 'विजेट: होम स्क्रीन को देर तक दबाएँ → Widgets → YoloDay।',
    selectScreensaver: 'YoloDay को स्क्रीन सेवर के रूप में चुनें',
    deselectScreensaver: 'स्क्रीन सेवर बंद करें, या None चुनें',
    screensaverSettingsFailed: 'स्क्रीन सेवर सेटिंग्स नहीं खुल सकीं।',
    notifications: 'सूचनाएँ',
    morning: 'सुबह का सारांश',
    reminders: 'अनुस्मारक',
    appearance: 'रूप',
    language: 'भाषा',
    english: 'English',
    hindi: 'हिन्दी',
    about: 'जानकारी',
    version: 'संस्करण',
    privacy: 'गोपनीयता नीति',
    help: 'मदद',
    day: 'दिन',
    previous: 'पिछला',
    next: 'अगला',
    week: 'सप्ताह',
    calendar: 'कैलेंडर',
    addTaskFor: '{date} के लिए कार्य जोड़ें…',
    moveTask: 'कार्य ले जाएँ',
    moveToTomorrow: 'कल',
    moveHint: 'बदलने के लिए टैप करें। दूसरे दिन ले जाने के लिए देर तक दबाएँ।',
    editTask: 'कार्य बदलें',
    title: 'शीर्षक',
    date: 'तारीख़',
    time: 'समय',
    allDay: 'पूरा दिन',
    timePlaceholder: 'उदाहरण: 6:00 PM',
    enterValidTime: 'सही समय डालें, उदाहरण: 6:00 PM।',
    viewAll: 'सभी देखें',
    tags: 'टैग',
    addTag: 'टैग जोड़ें…',
    allTags: 'सभी',
    newTag: 'नया टैग',
    editTag: 'टैग बदलें',
    tagNamePlaceholder: 'work, home, gym…',
    tagColor: 'रंग',
    noTags: 'अभी कोई टैग नहीं है।',
    deleteTag: 'टैग हटाएँ',
    deleteTagTitle: '“{name}” हटाएँ?',
    deleteTagBody: 'यह {count} कार्यों से हट जाएगा।',
    deleteTagBodyOne: 'यह 1 कार्य से हट जाएगा।',
    deleteTagBodyNone: 'कोई कार्य इसका उपयोग नहीं करता।',
    tagSaved: 'टैग सहेजा गया।',
    tagDeleted: 'टैग हटाया गया।',
    tagExists: 'यह टैग पहले से है।',
    enterTagName: 'टैग का नाम डालें।',
    noTasksWithTag: 'इस टैग का कोई कार्य नहीं है।',
    tagsConflict: 'टैग दूसरे डिवाइस पर अपडेट हुए।',
    filterByTag: '{name} से फ़िल्टर करें',
    edit: 'बदलें',
    save: 'सहेजें',
    cancel: 'रद्द करें',
    deleteTask: 'कार्य हटाएँ',
    markDone: 'पूर्ण करें',
    markOpen: 'फिर खोलें',
    source: 'स्रोत',
    moreTasks: '+{count} और',
    notes: 'नोट्स',
    countdowns: 'काउंटडाउन',
    addCountdown: 'काउंटडाउन जोड़ें',
    editCountdown: 'काउंटडाउन बदलें',
    deleteCountdown: 'काउंटडाउन हटाएँ',
    countdownTitlePlaceholder: 'परीक्षा, यात्रा, जन्मदिन…',
    noCountdowns: 'अभी कोई काउंटडाउन नहीं है।',
    noNotes: 'अभी कोई नोट नहीं है।',
    addNote: 'नोट जोड़ें',
    editNote: 'नोट बदलें',
    deleteNote: 'नोट हटाएँ',
    noteTitlePlaceholder: 'शीर्षक',
    noteBodyPlaceholder: 'कुछ लिखें…',
    noteDateOptional: 'तारीख़',
    noDate: 'कोई तारीख़ नहीं',
    pinned: 'पिन किया गया',
    pin: 'पिन करें',
    unpin: 'पिन हटाएँ',
    datePlaceholder: 'YYYY-MM-DD',
    enterTitle: 'शीर्षक डालें।',
    enterValidDate: 'सही तारीख़ डालें (YYYY-MM-DD)।',
    noteSaved: 'नोट सहेजा गया।',
    noteDeleted: 'नोट हटाया गया।',
    countdownSaved: 'काउंटडाउन सहेजा गया।',
    countdownDeleted: 'काउंटडाउन हटाया गया।',
    daysLeft: '{count} दिन बाकी',
    dayLeft: '1 दिन बाकी',
    daysAgo: '{count} दिन पहले',
    dayAgo: '1 दिन पहले',
    tomorrow: 'कल',
    countdownLabel: '{title} · {when}',
    syncIntegrations: 'एकीकरण',
    slackLinkPlaceholder: 'Slack link code',
    slackLink: 'Slack जोड़ें',
    slackLinked: 'Slack जुड़ गया।',
    slackLinkFailed: 'Slack नहीं जुड़ा। Code जाँचें।',
    notionChooseDatabase: 'Notion डेटाबेस',
    notionChooseHint: 'पेजों में शीर्षक + नियत तारीख़ चाहिए।',
    notionNoDatabases: 'कोई डेटाबेस साझा नहीं। Notion फिर जोड़कर अपना चुनें।',
    notionDatabaseSet: 'Notion डेटाबेस सेट हो गया।',
    notionDatabaseFailed: 'Notion डेटाबेस सेट नहीं हुआ। फिर प्रयास करें।',
    reconnect: 'फिर जोड़ें',
    needsReconnect: 'फिर जोड़ना ज़रूरी है',
    integrationOptions: 'विकल्प',
    optionsSaved: 'विकल्प सहेजे गए।',
    optionsSaveFailed: 'विकल्प सहेज नहीं सके। फिर प्रयास करें।',
    connectOnlyNote: 'केवल कनेक्ट — अभी सिंक नहीं।',
    slackDetailNote: 'साथी: /yoloday, फिर link code डालें।',
    missingEnv: 'गायब है: {vars}',
    lastSyncError: 'त्रुटि: {error}',
    jiraAssignedToMeOnly: 'मुझे सौंपे गए',
    jiraOrderBy: 'क्रम',
    jiraOrderSla: 'SLA',
    jiraOrderDue: 'नियत तारीख़',
    jiraOrderUpdated: 'अपडेट',
    includeDone: 'पूर्ण शामिल करें',
    jiraProjectFilter: 'प्रोजेक्ट फ़िल्टर',
    jiraProjectFilterPlaceholder: 'ENG, OPS',
    jiraProjectFilterHint: 'प्रोजेक्ट कुंजियाँ, कॉमा से अलग। खाली = सभी।',
    notionIncludeUndated: 'बिना तारीख़ वाले पेज',
    calendarRange: 'अवधि',
    calendarTodayOnly: 'केवल आज',
    calendarNext7Days: 'अगले 7 दिन',
    calendarIncludeAllDay: 'पूरे दिन के इवेंट',
    slackDefaultTag: 'डिफ़ॉल्ट टैग',
    slackDefaultTagPlaceholder: 'slack',
    slackDefaultDate: 'डिफ़ॉल्ट तारीख़',
    advanced: 'उन्नत',
    webhook: 'Webhook',
    webhookNote: 'निजी URL से दूसरे ऐप से कार्य जोड़ें।',
    webhookCreate: 'URL बनाएँ',
    webhookRotate: 'बदलें',
    webhookRevoke: 'URL बंद करें',
    webhookActive: 'सक्रिय · …{hint}',
    webhookActivePlain: 'सक्रिय',
    webhookNotCreated: 'सेट नहीं है',
    webhookLastUsed: 'अंतिम उपयोग {date}',
    webhookUrlLabel: 'Webhook URL',
    webhookCopyNow: 'यह URL अभी सहेजें। यह फिर नहीं दिखेगा।',
    webhookCopyUrl: 'कॉपी / साझा करें',
    webhookCopyCurl: 'उदाहरण कॉपी करें',
    webhookCreated: 'Webhook URL बन गया।',
    webhookRotated: 'URL बदल गया। पुराना URL अब काम नहीं करेगा।',
    webhookRevoked: 'Webhook URL बंद हो गया।',
    webhookFailed: 'कुछ गलत हो गया। फिर प्रयास करें।',
    webhookRotateTitle: 'URL बदलें?',
    webhookRotateBody: 'मौजूदा URL तुरंत काम करना बंद कर देगा।',
    webhookRevokeTitle: 'URL बंद करें?',
    webhookRevokeBody: 'दूसरे ऐप इस URL से कार्य नहीं जोड़ पाएँगे।',
    webhookDeveloper: 'डेवलपर',
    webhookPresets: 'Slack: /yoloday buy milk tomorrow\nGitHub Actions: curl से POST करें\nShortcuts: सादा टेक्स्ट भेजें',
    connect: 'जोड़ें',
    disconnect: 'हटाएँ',
    syncNow: 'अभी सिंक करें',
    connected: 'जुड़ा है',
    notConnected: 'जुड़ा नहीं है',
    notConfigured: 'सेट नहीं है',
    integrationsUnavailable: 'एकीकरण उपलब्ध नहीं है।',
    connectingHint: 'ब्राउज़र में साइन-इन पूरा करके यहाँ वापस आएँ।',
    lastSynced: 'अंतिम सिंक {date}',
    syncedTasks: '{label} सिंक हो गया — {count} कार्य',
    syncedLabel: '{label} सिंक हो गया।',
    disconnected: 'हटा दिया गया।',
    syncFailed: 'सिंक विफल रहा। फिर प्रयास करें।',
    connectFailed: 'जोड़ नहीं सके। फिर प्रयास करें।',
    disconnectFailed: 'हटा नहीं सके। फिर प्रयास करें।',
    nameSaved: 'नाम सहेजा गया।',
    nameSaveFailed: 'नाम सहेज नहीं सके। फिर प्रयास करें।',
    lastUpdated: 'अंतिम अपडेट: 20 दिसंबर 2026',
    privacySections: [
      { h: 'हम क्या संग्रहीत करते हैं', b: 'कार्य, प्रोफ़ाइल, भाषा और सेटिंग्स इस डिवाइस पर रहते हैं और आपके खाते से सिंक होते हैं। ऑफ़लाइन काम करता है; बदलाव ऑनलाइन होने पर सिंक होते हैं।' },
      { h: 'हम क्या एकत्र नहीं करते', b: 'कोई एनालिटिक्स, विज्ञापन, स्थान, संपर्क या ट्रैकर नहीं।' },
      { h: 'सिंक और एकीकरण', b: 'जुड़ी सेवाएँ (Google Calendar, Slack, Confluence, Jira) आधिकारिक OAuth उपयोग करती हैं — हम आपका पासवर्ड कभी नहीं देखते। केवल दिन के लिए ज़रूरी आइटम पढ़े जाते हैं। सेटिंग्स में कभी भी डिस्कनेक्ट करें।' },
      { h: 'अनुमतियाँ', b: 'सूचनाएँ: केवल सुबह का सारांश और अनुस्मारक। वॉलपेपर: चालू होने पर केवल लॉक-स्क्रीन दिन सेट करने के लिए। सेटिंग्स या फ़ोन सेटिंग्स में बंद करें।' },
      { h: 'आपका नियंत्रण', b: 'कार्य कभी भी बदलें या हटाएँ। ऐप हटाने से डिवाइस का डेटा हट जाता है। सेवा डिस्कनेक्ट करने से उसकी पहुँच बंद हो जाती है।' },
      { h: 'संपर्क', b: 'प्रश्न हैं? YoloDay वेबसाइट से संपर्क करें। प्रथाएँ बदलने पर यह पृष्ठ अपडेट होगा।' },
    ],
    helpSections: [
      { h: 'शुरुआत करें', b: 'एक बार में एक दिन। कार्य जोड़ें, लॉक स्क्रीन पर रखें, टिक करें। ₹99 एक बार में 1 मोबाइल + 1 लैपटॉप सिंक।' },
      { h: 'कार्य जोड़ना', b: 'कार्य लिखकर जोड़ें टैप करें। टिक के लिए गोला, बदलने के लिए कार्य, ले जाने के लिए देर तक दबाएँ।' },
      { h: 'दिन, सप्ताह, कैलेंडर', b: 'ऊपर से दिन/सप्ताह बदलें। कैलेंडर महीना दिखाता है — दिन खोलने के लिए टैप करें।' },
      { h: 'टैग', b: 'work या home जैसे रंगीन लेबल। फ़िल्टर के लिए टैग टैप करें। टैग में प्रबंधित करें।' },
      { h: 'लॉक स्क्रीन', b: 'आपका दिन वॉलपेपर के रूप में, अपने आप ताज़ा। कार्य ऐप में टिक करें — विजेट या स्क्रीनसेवर टैप करके खोलें।' },
      { h: 'विजेट', b: 'होम स्क्रीन देर तक दबाएँ → Widgets → YoloDay। खोलने के लिए टैप करें।' },
      { h: 'स्क्रीनसेवर', b: 'चार्जिंग पर आपका दिन दिखाता है। सेटिंग्स में चालू करके YoloDay चुनें।' },
      { h: 'भाषा', b: 'सेटिंग्स → रूप → भाषा।' },
      { h: 'समस्या निवारण', b: 'वॉलपेपर अपडेट नहीं हो रहा? सेटिंग्स में वॉलपेपर चालू और फ़ोन सेटिंग्स में अनुमति जाँचें। विजेट पुराना है? फिर जोड़ें और बैटरी ऑप्टिमाइज़ेशन से YoloDay को छूट दें।' },
      { h: 'संपर्क', b: 'फिर भी अटके हैं? फ़ोन मॉडल और Android संस्करण के साथ YoloDay वेबसाइट से संपर्क करें।' },
    ],
  },
};

type Strings = (typeof STRINGS)['en'];

/**
 * Shared task model (mobile / desktop / website / API):
 * {id, title, done, date:'YYYY-MM-DD', time:'HH:mm'|null, tags, createdAt,
 *  source?, externalId?}
 * `updatedAt` is the sync last-write-wins stamp kept alongside it.
 * Legacy tasks with a `box` (now/important/later/someday) migrate on read:
 * tags:[lowercase box], date=today when missing (see normalizeTask).
 */
interface Task {
  id: string;
  title: string;
  done: boolean;
  /** Local calendar day the task belongs to, 'YYYY-MM-DD'. */
  date: string;
  /** Local time of day 'HH:mm' (24h), or null = all-day. */
  time: string | null;
  tags: string[];
  createdAt: number;
  source?: string;
  externalId?: string;
  /** Epoch ms of last edit; 0 = untouched local seed (never pushed). */
  updatedAt: number;
}

const LEGACY_BOXES = ['now', 'important', 'later', 'someday'];

/** Local 'YYYY-MM-DD' (never UTC: the day is the user's day). */
function dateKey(d: Date = new Date()): string {
  return localDateKey(d);
}

function parseDateKey(key: string): Date {
  const [y, m, day] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, day ?? 1);
}

function isDateKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    dateKey(parseDateKey(value)) === value
  );
}

function addDaysKey(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

/** Monday-start week containing `key`. */
function startOfWeekKey(key: string): string {
  const d = parseDateKey(key);
  const sinceMonday = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - sinceMonday);
  return dateKey(d);
}

function localeFor(lang: Lang): string {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

function formatDayLabel(lang: Lang, key: string): string {
  return parseDateKey(key).toLocaleDateString(localeFor(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function formatShortDay(lang: Lang, key: string): string {
  return parseDateKey(key).toLocaleDateString(localeFor(lang), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function formatDateLabel(lang: Lang): string {
  return formatDayLabel(lang, dateKey());
}

/**
 * Tag name contract (mobile / desktop / website / API): lowercase, no
 * spaces (spaces become '-'), '#'-stripped, max 40 chars. '' = invalid.
 */
function normalizeTagName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
}

/** Normalized, deduped tags; anything else is dropped. */
function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const tags: string[] = [];
  for (const entry of raw) {
    const tag = normalizeTagName(entry);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= 12) break;
  }
  return tags;
}

/** Task time contract: 'HH:mm' 24h local, or null = all-day. */
function isTaskTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Valid 'HH:mm' passes through; anything else (incl. missing) is all-day. */
function normalizeTaskTime(raw: unknown): string | null {
  return isTaskTime(raw) ? raw : null;
}

/** '18:00' -> '6:00 PM', '00:05' -> '12:05 AM'. */
function formatTaskTime(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

/**
 * Detail-editor time entry: accepts '6', '6:30', '6:30 PM', '18:00'
 * (blank = all-day). Returns the canonical 'HH:mm', null for blank, or
 * undefined when the text is not a time.
 */
function parseTimeInput(raw: string): string | null | undefined {
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  const match = /^(\d{1,2})(?::(\d{1,2}))?\s*([AP]M)?$/.exec(value);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (minute > 59) return undefined;
  if (match[3]) {
    if (hour < 1 || hour > 12) return undefined;
    if (match[3] === 'PM' && hour !== 12) hour += 12;
    if (match[3] === 'AM' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return undefined;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Within a day: timed tasks first, ascending, then all-day tasks. */
function compareTaskTime(a: Task, b: Task): number {
  return (
    Number(a.time === null) - Number(b.time === null) ||
    (a.time ?? '').localeCompare(b.time ?? '') ||
    a.createdAt - b.createdAt ||
    a.title.localeCompare(b.title)
  );
}

/** One day's list order: open first, then timed ascending, then all-day. */
function sortDayTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) => Number(a.done) - Number(b.done) || compareTaskTime(a, b),
  );
}

/** Whole-collection order: by day, then day-list order within the day. */
function sortAllTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(a.done) - Number(b.done) ||
      compareTaskTime(a, b),
  );
}

const seed: Task[] = [
  { id: '1', title: 'Review pull requests', done: false, date: dateKey(), time: null, tags: ['now'], createdAt: 1, updatedAt: 0 },
  { id: '2', title: 'Team standup — 11:00', done: false, date: dateKey(), time: null, tags: ['important'], createdAt: 2, updatedAt: 0 },
  { id: '3', title: 'Update project docs', done: false, date: dateKey(), time: null, tags: ['later'], createdAt: 3, updatedAt: 0 },
  { id: '4', title: 'Learn a new framework', done: true, date: dateKey(), time: null, tags: ['someday'], createdAt: 4, updatedAt: 0 },
];

const STORAGE_KEY = 'yoloday-state-v1';
const AUTH_KEY = 'yoloday-auth-v1';
const DEVICE_KEY = 'yoloday-device-id';
const SYNC_KEY = 'yoloday-sync-v1';

type AuthState = 'loading' | 'login' | 'paywall' | 'device-limit' | 'ready';

interface User {
  id?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  entitlement?: { lifetime?: boolean };
  lifetime?: boolean;
}

interface ConnectedDevice {
  id: string;
  platform: string;
  name: string;
  lastSeenAt?: string;
  current?: boolean;
}

/** GET /api/devices -> { devices: [{id, platform, name, lastSeenAt}] }. */
function normalizeDevices(data: unknown): ConnectedDevice[] {
  const raw =
    data && typeof data === 'object' && Array.isArray((data as { devices?: unknown }).devices)
      ? ((data as { devices: unknown[] }).devices)
      : Array.isArray(data)
        ? data
        : [];
  const devices: ConnectedDevice[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id) continue;
    devices.push({
      id: obj.id,
      platform: typeof obj.platform === 'string' ? obj.platform : '',
      name: typeof obj.name === 'string' ? obj.name : '',
      lastSeenAt: typeof obj.lastSeenAt === 'string' ? obj.lastSeenAt : undefined,
      current: obj.current === true || obj.isCurrent === true,
    });
  }
  return devices;
}

function isLifetime(user: User | null): boolean {
  return Boolean(user?.entitlement?.lifetime ?? user?.lifetime);
}

/** Accepts `{ user }` or a bare user object, per backend response shape. */
function normalizeUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.user && typeof obj.user === 'object' ? obj.user : obj) as Record<string, unknown>;
  const entitlement =
    inner.entitlement && typeof inner.entitlement === 'object'
      ? (inner.entitlement as Record<string, unknown>)
      : null;
  return {
    id: typeof inner.id === 'string' ? inner.id : typeof inner._id === 'string' ? inner._id : undefined,
    email: typeof inner.email === 'string' ? inner.email : undefined,
    name:
      typeof inner.name === 'string'
        ? inner.name
        : typeof inner.displayName === 'string'
          ? inner.displayName
          : undefined,
    avatarUrl: ['avatarUrl', 'avatar', 'image', 'picture', 'photoUrl', 'photoURL']
      .map((key) => inner[key])
      .find((value): value is string => typeof value === 'string' && value.length > 0),
    entitlement: { lifetime: Boolean(entitlement?.lifetime ?? inner.lifetime) },
  };
}

function extractToken(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  for (const key of ['token', 'accessToken', 'jwt']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  return null;
}

interface ApiResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** Throws only on network failure / timeout; HTTP errors come back as status. */
async function apiFetch(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<ApiResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: controller.signal,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // Empty / non-JSON body is fine; status carries the meaning.
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function apiErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.error === 'string') return obj.error;
  if (typeof obj.message === 'string') return obj.message;
  return null;
}

/** Machine-readable error code, e.g. PASSWORD_NOT_SET (in `code` or `error`). */
function apiErrorCode(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.code === 'string') return obj.code;
  if (typeof obj.error === 'string' && /^[A-Z][A-Z0-9_]+$/.test(obj.error)) return obj.error;
  return null;
}

/** Server message if it reads like prose; bare error codes fall back. */
function friendlyApiError(data: unknown, fallback: string): string {
  const message = apiErrorMessage(data);
  return message && !/^[A-Z][A-Z0-9_]+$/.test(message) ? message : fallback;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** Reads one query param from a deep-link URL without relying on URL support. */
function deepLinkParam(url: string, key: string): string | null {
  const match = new RegExp(`[?&#]${key}=([^&#]+)`).exec(url);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' '));
  } catch {
    return match[1];
  }
}

// Sign-in, create-account, verification-code, and forgot-password are
// separate screens linked to each other (no tabs).
type AuthView = 'signin' | 'create' | 'signup-code' | 'forgot' | 'forgot-sent';

function normalizeTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.title !== 'string') return null;
  let updatedAt = 0;
  if (typeof obj.updatedAt === 'number') updatedAt = obj.updatedAt;
  else if (typeof obj.updatedAt === 'string') updatedAt = Date.parse(obj.updatedAt) || 0;
  let createdAt = 0;
  if (typeof obj.createdAt === 'number') createdAt = obj.createdAt;
  else if (typeof obj.createdAt === 'string') createdAt = Date.parse(obj.createdAt) || 0;
  // Legacy migration: box -> tag, missing date -> today.
  const legacyBox =
    typeof obj.box === 'string' && LEGACY_BOXES.includes(obj.box.toLowerCase())
      ? obj.box.toLowerCase()
      : null;
  const tags = normalizeTags(obj.tags);
  if (tags.length === 0 && legacyBox) tags.push(legacyBox);
  return {
    id: obj.id,
    title: obj.title,
    done: Boolean(obj.done),
    date: isDateKey(obj.date) ? obj.date : dateKey(),
    time: normalizeTaskTime(obj.time),
    tags,
    createdAt: createdAt || updatedAt,
    ...(typeof obj.source === 'string' && obj.source ? { source: obj.source } : {}),
    ...(typeof obj.externalId === 'string' && obj.externalId
      ? { externalId: obj.externalId }
      : {}),
    updatedAt,
  };
}

/** Union merge, last-write-wins per task id by updatedAt. */
function mergeTasks(local: Task[], remote: Task[]): Task[] {
  // Untouched seed + real account tasks: drop the seed, keep the account's day.
  const localIsSeed = local.length > 0 && local.every((task) => task.updatedAt === 0);
  if (localIsSeed && remote.length > 0) return remote;
  const byId = new Map<string, Task>();
  for (const task of local) byId.set(task.id, task);
  for (const task of remote) {
    const existing = byId.get(task.id);
    if (!existing || task.updatedAt >= existing.updatedAt) byId.set(task.id, task);
  }
  return sortAllTasks([...byId.values()]);
}

/** Epoch ms from a number-or-ISO-string stamp; 0 when absent/unparseable. */
function parseStamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return Date.parse(value) || 0;
  return 0;
}

/**
 * Stable fingerprint of the real (non-seed) tasks, order-independent.
 * Used to tell "local edits not yet pushed" from "exactly what the server
 * last confirmed", so remote-applied changes never echo back as a PUT.
 */
function tasksSignature(tasks: Task[]): string {
  return JSON.stringify(
    tasks
      .filter((task) => task.updatedAt > 0)
      .map((task) => [
        task.id, task.title, task.done, task.date, task.time ?? '',
        task.tags, task.createdAt,
        task.source ?? '', task.externalId ?? '', task.updatedAt,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

// ---------------------------------------------------------------------------
// Notes + countdowns. Shared model (mobile / desktop / website / API):
//   Note      {id, title, body, date:'YYYY-MM-DD'|null, pinned,
//              createdAt, updatedAt}
//   Countdown {id, title, targetDate:'YYYY-MM-DD', createdAt, updatedAt}
// Synced exactly like tasks: AsyncStorage cache, debounced PUT, per-id
// last-write-wins merge on pull, wholesale adopt when local is clean (so
// deletions propagate) or on a PUT conflict, realtime apply ignoring this
// device/connection's own origin. The collection stamp sent on PUT is the
// time of the last local edit (deletions included), not the push time.
// ---------------------------------------------------------------------------

interface Note {
  id: string;
  title: string;
  body: string;
  date: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

interface Countdown {
  id: string;
  title: string;
  targetDate: string;
  createdAt: number;
  updatedAt: number;
}

function normalizeNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string') return null;
  const title = typeof obj.title === 'string' ? obj.title : '';
  const body = typeof obj.body === 'string' ? obj.body : '';
  if (!title.trim() && !body.trim()) return null;
  const updatedAt = parseStamp(obj.updatedAt);
  const createdAt = parseStamp(obj.createdAt) || updatedAt;
  return {
    id: obj.id,
    title,
    body,
    date: isDateKey(obj.date) ? obj.date : null,
    pinned: Boolean(obj.pinned),
    createdAt,
    updatedAt,
  };
}

function normalizeCountdown(raw: unknown): Countdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.title !== 'string' || !obj.title.trim()) {
    return null;
  }
  if (!isDateKey(obj.targetDate)) return null;
  const updatedAt = parseStamp(obj.updatedAt);
  return {
    id: obj.id,
    title: obj.title,
    targetDate: obj.targetDate,
    createdAt: parseStamp(obj.createdAt) || updatedAt,
    updatedAt,
  };
}

/** Pinned first, then most recently edited first. */
function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.updatedAt - a.updatedAt ||
      b.createdAt - a.createdAt ||
      a.title.localeCompare(b.title),
  );
}

/** Initials tile text for a note: first letters of its first two words. */
function noteInitials(note: Note): string {
  const words = (note.title.trim() || note.body.trim()).split(/\s+/).filter(Boolean);
  const initials = words
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? '')
    .join('');
  return initials || 'N';
}

/** Deterministic subtle tint for a note card, from the tag palette. */
function noteTint(note: Note): string {
  let hash = 0;
  for (const ch of note.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TAG_COLORS[TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length]];
}

/** Preview lines by content length, so cards vary in height. */
function notePreviewLines(note: Note): number {
  const len = note.body.trim().length;
  return len > 180 ? 7 : len > 100 ? 5 : len > 40 ? 3 : 2;
}

/** Split notes into two masonry columns, balancing estimated heights. */
function noteColumns(notes: Note[]): [Note[], Note[]] {
  const cols: [Note[], Note[]] = [[], []];
  const heights = [0, 0];
  for (const note of notes) {
    const i = heights[0] <= heights[1] ? 0 : 1;
    cols[i].push(note);
    heights[i] += 90 + notePreviewLines(note) * 18;
  }
  return cols;
}

/** Whole days from `fromKey` to `toKey` (negative = `toKey` is past). */
function daysBetween(fromKey: string, toKey: string): number {
  const ms = parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime();
  // Local midnights: a DST shift makes a day 23/25h, hence the round.
  return Math.round(ms / 86_400_000);
}

/** Nearest first: today/upcoming ascending, then past, most recent first. */
function sortCountdowns(countdowns: Countdown[], today: string): Countdown[] {
  return [...countdowns].sort((a, b) => {
    const da = daysBetween(today, a.targetDate);
    const db = daysBetween(today, b.targetDate);
    if (da >= 0 && db >= 0) return da - db || a.createdAt - b.createdAt;
    if (da < 0 && db < 0) return db - da || a.createdAt - b.createdAt;
    return da >= 0 ? -1 : 1;
  });
}

function notesSignature(notes: Note[]): string {
  return JSON.stringify(
    notes
      .map((n) => [n.id, n.title, n.body, n.date, n.pinned, n.createdAt, n.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

function countdownsSignature(countdowns: Countdown[]): string {
  return JSON.stringify(
    countdowns
      .map((cd) => [cd.id, cd.title, cd.targetDate, cd.createdAt, cd.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

// ---------------------------------------------------------------------------
// Custom tags registry. Shared model (mobile / desktop / website / API):
//   TagDef {id, name, color, createdAt, updatedAt}  (epoch ms stamps)
// Synced exactly like notes/countdowns (GET/PUT /api/tags {tags, updatedAt,
// conflict}, tags-updated stream events, ready.tagsUpdatedAt). The server
// cascades rename/delete into tasks and auto-registers source tags
// (jira/slack/notion/calendar/webhook) and any tag found on a task, so a
// task tag missing from the registry ("orphan") is only ever transient —
// it still renders, with a deterministic default color below.
// ---------------------------------------------------------------------------

type TagColorKey =
  | 'yellow' | 'green' | 'blue' | 'purple' | 'pink'
  | 'orange' | 'red' | 'teal' | 'gray';

interface TagDef {
  id: string;
  name: string;
  color: TagColorKey;
  createdAt: number;
  updatedAt: number;
}

const TAG_COLORS: Record<TagColorKey, string> = {
  yellow: '#F7D774',
  green: '#8FCB9B',
  blue: '#7FB3D5',
  purple: '#B39DDB',
  pink: '#F2A7C3',
  orange: '#F2B880',
  red: '#F28B82',
  teal: '#7FC8BC',
  gray: '#B8B8B8',
};

const TAG_COLOR_KEYS = Object.keys(TAG_COLORS) as TagColorKey[];

/** Fixed colors for the auto-tags the server registers per source. */
const SOURCE_TAG_COLORS: Record<string, TagColorKey> = {
  jira: 'blue',
  slack: 'purple',
  notion: 'gray',
  calendar: 'green',
  webhook: 'orange',
};

/**
 * Deterministic color for a tag with no registry entry (orphan task tag,
 * or a brand-new typed tag): source defaults above, else a stable hash
 * of the name into the palette — same name, same color, every device.
 */
function defaultTagColorKey(name: string): TagColorKey {
  const source = SOURCE_TAG_COLORS[name];
  if (source) return source;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length];
}

function normalizeTagDef(raw: unknown): TagDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  const name = normalizeTagName(obj.name);
  if (!name) return null;
  const color =
    typeof obj.color === 'string' && obj.color in TAG_COLORS
      ? (obj.color as TagColorKey)
      : defaultTagColorKey(name);
  const updatedAt = parseStamp(obj.updatedAt);
  return {
    id: obj.id,
    name,
    color,
    createdAt: parseStamp(obj.createdAt) || updatedAt,
    updatedAt,
  };
}

/** Alphabetical, so the Tags screen and the filter row are stable. */
function sortTagDefs(tags: TagDef[]): TagDef[] {
  return [...tags].sort(
    (a, b) => a.name.localeCompare(b.name) || a.createdAt - b.createdAt,
  );
}

function tagDefsSignature(tags: TagDef[]): string {
  return JSON.stringify(
    tags
      .map((tag) => [tag.id, tag.name, tag.color, tag.createdAt, tag.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/** Registry color for a tag name; orphans use the deterministic default. */
function tagColorHex(name: string, registry: TagDef[]): string {
  const def = registry.find((tag) => tag.name === name);
  return TAG_COLORS[def ? def.color : defaultTagColorKey(name)];
}

/** Union merge, last-write-wins per id by updatedAt (same rule as tasks). */
function mergeById<T extends { id: string; updatedAt: number }>(local: T[], remote: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of local) byId.set(item.id, item);
  for (const item of remote) {
    const existing = byId.get(item.id);
    if (!existing || item.updatedAt >= existing.updatedAt) byId.set(item.id, item);
  }
  return [...byId.values()];
}

/** "Today" / "Tomorrow" / "12 days left" / "3 days ago", localized. */
function countdownWhen(t: Strings, diff: number): string {
  if (diff === 0) return t.today;
  if (diff === 1) return t.dayLeft;
  if (diff > 1) return t.daysLeft.replace('{count}', String(diff));
  if (diff === -1) return t.dayAgo;
  return t.daysAgo.replace('{count}', String(-diff));
}

/**
 * Lock-surface extras: nearest upcoming/today countdown as
 * "Exam · 12 days left", and the top pinned note (title, else body)
 * collapsed to one truncated line. Undefined when there is nothing to
 * show, so the native payload/layout stays exactly as before.
 */
function lockCountdownLabel(
  countdowns: Countdown[],
  t: Strings,
  today: string,
): string | undefined {
  const next = sortCountdowns(countdowns, today).find(
    (cd) => daysBetween(today, cd.targetDate) >= 0,
  );
  if (!next) return undefined;
  return t.countdownLabel
    .replace('{title}', next.title.trim())
    .replace('{when}', countdownWhen(t, daysBetween(today, next.targetDate)));
}

/** Tag registry colours for the native payload: name -> colour key. */
function lockTagColors(tagDefs: TagDef[]): Record<string, string> {
  return Object.fromEntries(tagDefs.map((def) => [def.name, def.color]));
}

function lockPinnedNote(notes: Note[]): string | undefined {
  const pinned = sortNotes(notes).find((note) => note.pinned);
  if (!pinned) return undefined;
  const text = (pinned.title.trim() || pinned.body.trim()).replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}

// ---------------------------------------------------------------------------
// Sync integrations (Settings only). Backend contract:
//   GET    /api/integrations                 -> list with per-provider status
//   POST   /api/integrations/:provider/connect    -> { authUrl }
//   DELETE /api/integrations/:provider
//   POST   /api/integrations/:provider/sync   (google-calendar/jira/notion)
//   PUT    /api/integrations/:provider/options {options: partial}
//          -> { ok, options, integration }
// Status objects carry `options` (defaulted server-side), and may carry a
// `needs_reconnect` status, a last-sync error, and missing-env names when
// the provider is not configured. All of it is read defensively below, so
// an older server without these fields still renders with local defaults.
// Provider ids/status field names are matched defensively (aliases below),
// and the server's own id is used for calls when it reports one.
// ---------------------------------------------------------------------------

interface IntegrationDef {
  key: string;
  label: string;
  aliases: string[];
}

const INTEGRATION_DEFS: IntegrationDef[] = [
  { key: 'google-calendar', label: 'Google Calendar', aliases: ['googlecalendar', 'google', 'gcal'] },
  { key: 'jira', label: 'Jira', aliases: ['jira', 'atlassianjira'] },
  { key: 'slack', label: 'Slack', aliases: ['slack'] },
  { key: 'confluence', label: 'Confluence', aliases: ['confluence', 'atlassianconfluence'] },
  { key: 'notion', label: 'Notion', aliases: ['notion'] },
  { key: 'github', label: 'GitHub', aliases: ['github'] },
  { key: 'outlook', label: 'Outlook', aliases: ['outlook', 'microsoftoutlook', 'microsoft'] },
];

/**
 * Real brand mark, identical to desktop's IntegrationMark
 * (apps/desktop/src/App.tsx): each provider's glyph in its brand
 * colours on the same neutral dark tile, drawn with react-native-svg.
 * Glyphs use a 24x24 grid (simple-icons style) translated into a
 * 40x40 tile; GitHub is the simple-icons path, the rest are faithful
 * redraws of the brand marks (multi-colour where the brand is).
 * Adding react-native-svg is a native dependency: this needs an EAS
 * rebuild, it will not appear via an OTA/JS-only update on old builds.
 */
function IntegrationBrandIcon({
  providerKey,
  size,
}: {
  providerKey: string;
  size: number;
}) {
  const glyph = (() => {
    switch (providerKey) {
      case 'google-calendar':
        // White calendar page, blue header, red/yellow binder rings,
        // blue "31" and a green corner fold (Google's four colours).
        return (
          <>
            <Rect x="2" y="3" width="20" height="19" rx="3" fill="#FFFFFF" />
            <Path d="M2 6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v3H2Z" fill="#4285F4" />
            <Rect x="6.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#EA4335" />
            <Rect x="15.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#FBBC04" />
            <SvgText x="11.2" y="19.6" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4285F4">31</SvgText>
            <Path d="M16.8 22 22 16.8v2.2a3 3 0 0 1-3 3Z" fill="#34A853" />
          </>
        );
      case 'jira':
        // Layered blue chevrons forming the Jira diamond.
        return (
          <>
            <Path d="M12 2.2 18 8.2h-2.8L12 5 8.8 8.2H6Z" fill="#4C9AFF" />
            <Path d="M4.4 9.8h2.9L12 14.5l4.7-4.7h2.9L12 17.2Z" fill="#2684FF" />
            <Path d="M8 18.2h2.2L12 20l1.8-1.8H16L12 22.2Z" fill="#0065FF" />
          </>
        );
      case 'slack': {
        // Four-colour pinwheel: a lozenge + dot per colour, rotated.
        const arm = (color: string, rotate: number) => (
          <G key={color} transform={`rotate(${rotate} 12 12)`} fill={color}>
            <Rect x="6.6" y="2.4" width="4.4" height="7.6" rx="2.2" />
            <Circle cx="14.4" cy="4.4" r="2.1" />
          </G>
        );
        return (
          <>
            {arm('#36C5F0', 0)}
            {arm('#2EB67D', 90)}
            {arm('#ECB22E', 180)}
            {arm('#E01E5A', 270)}
          </>
        );
      }
      case 'notion':
        // Black "N" on a white page.
        return (
          <>
            <Rect x="3" y="2.4" width="18" height="19.2" rx="2.4" fill="#FFFFFF" />
            <Path d="M17.2 2.4 21 6.2h-3.8Z" fill="#D9D9D9" />
            <Path
              d="M7.4 17.6V6.6h2.7l4.1 6.3V6.6h2.7v11h-2.7l-4.1-6.3v6.3Z"
              fill="#111111"
            />
          </>
        );
      case 'confluence':
        // Two interlocking blue "C" arcs.
        return (
          <>
            <Path
              d="M18.9 5.9A7.6 7.6 0 1 0 20.1 15"
              fill="none" stroke="#2684FF" strokeWidth="3.3" strokeLinecap="round"
            />
            <Path
              d="M5.1 18.1A7.6 7.6 0 1 0 3.9 9"
              fill="none" stroke="#4C9AFF" strokeWidth="3.3" strokeLinecap="round"
            />
          </>
        );
      case 'github':
        // Octocat mark (simple-icons path), white on the dark tile.
        return (
          <Path
            transform="translate(0.96 0.96) scale(0.92)"
            fill="#FFFFFF"
            d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z"
          />
        );
      case 'outlook':
        // Blue envelope with the "O" tile overlapping its left edge.
        return (
          <>
            <Rect x="6.4" y="5.2" width="15.6" height="13.6" rx="2" fill="#28A8EA" />
            <Path d="M6.4 7.2 14.2 13l7.8-5.8V7a1.8 1.8 0 0 0-1.8-1.8H8.2A1.8 1.8 0 0 0 6.4 7Z" fill="#0F6CBD" />
            <Rect x="2" y="6.8" width="10.4" height="10.4" rx="2" fill="#0A5CAB" />
            <Circle cx="7.2" cy="12" r="3" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          </>
        );
      default:
        return <Circle cx="12" cy="12" r="9" fill="none" stroke="#FFFFFF" strokeWidth="2" />;
    }
  })();
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect x="1" y="1" width="38" height="38" rx="7" fill="#1F1F1F" stroke="rgba(255,255,255,0.09)" />
      <G transform="translate(8 8)">{glyph}</G>
    </Svg>
  );
}
/** Providers whose items actually sync; the rest are connect-only (Slack
 *  adds tasks via /yoloday instead of syncing). */
const SYNCABLE_INTEGRATIONS = new Set(['google-calendar', 'jira', 'notion']);
const CONNECT_ONLY_INTEGRATIONS = new Set(['confluence', 'github', 'outlook']);

/** Per-provider options; only the fields for that provider are present. */
interface IntegrationOptions {
  // jira
  assignedToMeOnly?: boolean;
  orderBy?: 'sla' | 'due' | 'updated';
  projectFilter?: string;
  // jira + notion
  includeDone?: boolean;
  // notion
  includeUndated?: boolean;
  // google-calendar
  rangeDays?: 1 | 7;
  includeAllDay?: boolean;
  // slack
  defaultTag?: string;
  defaultDate?: 'today' | 'tomorrow';
}

function defaultIntegrationOptions(key: string): IntegrationOptions {
  switch (key) {
    case 'jira':
      return { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: '' };
    case 'notion':
      return { includeUndated: false, includeDone: false };
    case 'google-calendar':
      return { rangeDays: 1, includeAllDay: true };
    case 'slack':
      return { defaultTag: 'slack', defaultDate: 'today' };
    default:
      return {};
  }
}

/** Validate a server options object over the defaults; junk is dropped. */
function normalizeIntegrationOptions(key: string, raw: unknown): IntegrationOptions {
  const options = defaultIntegrationOptions(key);
  if (!raw || typeof raw !== 'object') return options;
  const obj = raw as Record<string, unknown>;
  if (key === 'jira') {
    if (typeof obj.assignedToMeOnly === 'boolean') options.assignedToMeOnly = obj.assignedToMeOnly;
    if (obj.orderBy === 'sla' || obj.orderBy === 'due' || obj.orderBy === 'updated') {
      options.orderBy = obj.orderBy;
    }
    if (typeof obj.includeDone === 'boolean') options.includeDone = obj.includeDone;
    if (typeof obj.projectFilter === 'string') options.projectFilter = obj.projectFilter;
  } else if (key === 'notion') {
    if (typeof obj.includeUndated === 'boolean') options.includeUndated = obj.includeUndated;
    if (typeof obj.includeDone === 'boolean') options.includeDone = obj.includeDone;
  } else if (key === 'google-calendar') {
    if (obj.rangeDays === 1 || obj.rangeDays === 7) options.rangeDays = obj.rangeDays;
    if (typeof obj.includeAllDay === 'boolean') options.includeAllDay = obj.includeAllDay;
  } else if (key === 'slack') {
    if (typeof obj.defaultTag === 'string') options.defaultTag = obj.defaultTag;
    if (obj.defaultDate === 'today' || obj.defaultDate === 'tomorrow') {
      options.defaultDate = obj.defaultDate;
    }
  }
  return options;
}

interface IntegrationState {
  key: string;
  label: string;
  /** Id used in API paths; the server's own id when it reports one. */
  providerId: string;
  connected: boolean;
  /** Server says the stored connection expired / must be redone. */
  needsReconnect: boolean;
  /** false = server says this provider is not configured; null = unknown. */
  configured: boolean | null;
  /** Env var names the server reports missing (not-configured providers). */
  missingEnv: string[];
  lastSyncAt?: string;
  lastError?: string;
  account?: string;
  notionDatabaseId?: string;
  notionDatabaseName?: string;
  options: IntegrationOptions;
}

interface NotionDatabaseOption {
  id: string;
  name: string;
}

function defaultIntegrations(): IntegrationState[] {
  return INTEGRATION_DEFS.map((def) => ({
    key: def.key,
    label: def.label,
    providerId: def.key,
    connected: false,
    needsReconnect: false,
    configured: null,
    missingEnv: [],
    options: defaultIntegrationOptions(def.key),
  }));
}

function providerKeyFor(rawId: string): string | null {
  const normalized = rawId.toLowerCase().replace(/[^a-z0-9]/g, '');
  const def = INTEGRATION_DEFS.find(
    (d) => d.key.replace(/[^a-z0-9]/g, '') === normalized || d.aliases.includes(normalized),
  );
  return def ? def.key : null;
}

/** Merge a GET /api/integrations payload into the known provider list. */
function mergeIntegrations(
  current: IntegrationState[],
  data: unknown,
): IntegrationState[] {
  let entries: unknown[] = [];
  if (Array.isArray(data)) entries = data;
  else if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.integrations)) entries = obj.integrations;
    else if (Array.isArray(obj.providers)) entries = obj.providers;
    else if (obj.integration && typeof obj.integration === 'object') {
      entries = [obj.integration];
    }
    else {
      entries = Object.entries(obj)
        .filter(([, value]) => value && typeof value === 'object')
        .map(([key, value]) => ({ provider: key, ...(value as Record<string, unknown>) }));
    }
  }
  const byKey = new Map(current.map((item) => [item.key, { ...item }]));
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = [obj.provider, obj.id, obj.key, obj.name, obj.type].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (!rawId) continue;
    const key = providerKeyFor(rawId);
    if (!key) continue;
    const item = byKey.get(key);
    if (!item) continue;
    item.providerId = rawId;
    const status = typeof obj.status === 'string' ? obj.status.toLowerCase() : '';
    if (typeof obj.connected === 'boolean') item.connected = obj.connected;
    else if (status) item.connected = status === 'connected' || status === 'active';
    item.needsReconnect =
      obj.needsReconnect === true ||
      obj.needs_reconnect === true ||
      status === 'needs_reconnect' ||
      status === 'needs-reconnect' ||
      status === 'reconnect_required' ||
      status === 'expired';
    // Missing-env names, however the server spells the field.
    const missingRaw = [obj.missingEnv, obj.missingEnvVars, obj.missing, obj.missing_env].find(
      (value) => Array.isArray(value) || typeof value === 'string',
    );
    item.missingEnv = (Array.isArray(missingRaw)
      ? missingRaw.filter((value): value is string => typeof value === 'string' && value.length > 0)
      : typeof missingRaw === 'string'
        ? missingRaw.split(',').map((value) => value.trim()).filter(Boolean)
        : []
    ).slice(0, 8);
    if (typeof obj.configured === 'boolean') item.configured = obj.configured;
    else if (
      status === 'not_configured' ||
      status === 'not-configured' ||
      status === 'unconfigured' ||
      item.missingEnv.length > 0
    ) {
      item.configured = false;
    } else {
      // The server listed this provider with no not-configured signal.
      item.configured = true;
    }
    const lastSync = [obj.lastSyncAt, obj.lastSyncedAt, obj.last_sync_at].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (lastSync) item.lastSyncAt = lastSync;
    const lastError = [obj.lastError, obj.lastSyncError, obj.syncError, obj.errorMessage].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    item.lastError = lastError;
    const account = [obj.accountLabel, obj.accountEmail, obj.email, obj.account, obj.accountName].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (account) item.account = account;
    if (typeof obj.notionDatabaseId === 'string') item.notionDatabaseId = obj.notionDatabaseId;
    if (typeof obj.notionDatabaseName === 'string') item.notionDatabaseName = obj.notionDatabaseName;
    // Options are server-defaulted; an older server omits them, in which
    // case the current (default or last-saved) values stand.
    if (obj.options && typeof obj.options === 'object') {
      item.options = normalizeIntegrationOptions(key, obj.options);
    }
  }
  return INTEGRATION_DEFS.map((def) => byKey.get(def.key) ?? current.find((i) => i.key === def.key)!);
}

/** True when the server says integrations (or this provider) aren't set up. */
function isNotConfigured(status: number, data: unknown): boolean {
  if (status === 404 || status === 501) return true;
  const code = apiErrorCode(data) ?? '';
  const message = apiErrorMessage(data) ?? '';
  return /NOT_CONFIGURED|NOT_IMPLEMENTED/.test(code) || /not configured/i.test(message);
}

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
  disabled,
}: {
  on: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      style={[styles.toggle, on && styles.toggleOn, disabled && styles.pressed]}
    >
      <View style={[styles.toggleKnob, on && styles.toggleKnobOn]} />
    </Pressable>
  );
}

/** Done/total bar; width animates smoothly whenever the count changes. */
function ProgressBar({
  done,
  total,
  styles,
  small,
  label,
}: {
  done: number;
  total: number;
  styles: ReturnType<typeof makeStyles>;
  small?: boolean;
  label: string;
}) {
  const fraction = total > 0 ? done / total : 0;
  const anim = useRef(new Animated.Value(fraction)).current;
  useEffect(() => {
    const animation = Animated.timing(anim, {
      toValue: fraction,
      duration: 450,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [anim, fraction]);
  return (
    <View
      style={[styles.progressTrack, small && styles.progressTrackSmall]}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: done }}
    >
      <Animated.View
        style={[
          styles.progressFill,
          {
            width: anim.interpolate({
              inputRange: [0, 1],
              outputRange: ['0%', '100%'],
            }),
          },
        ]}
      />
    </View>
  );
}

/** Small ⓘ that opens an explanation dialog; keeps helper text off-screen. */
function InfoButton({
  styles,
  label,
  onPress,
}: {
  styles: ReturnType<typeof makeStyles>;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.infoBtn, pressed && styles.pressed]}
    >
      <Text style={styles.infoBtnText}>ⓘ</Text>
    </Pressable>
  );
}

function Section({
  label,
  styles,
  children,
  infoLabel,
  onInfo,
}: {
  label: string;
  styles: ReturnType<typeof makeStyles>;
  children: React.ReactNode;
  infoLabel?: string;
  onInfo?: () => void;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionLabelRow}>
        <Text style={styles.sectionLabel}>{label}</Text>
        {onInfo ? (
          <InfoButton styles={styles} label={infoLabel ?? label} onPress={onInfo} />
        ) : null}
      </View>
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
  infoLabel,
  onInfo,
}: {
  title: string;
  value?: string;
  chevron?: boolean;
  last?: boolean;
  onPress?: () => void;
  right?: React.ReactNode;
  styles: ReturnType<typeof makeStyles>;
  infoLabel?: string;
  onInfo?: () => void;
}) {
  const content = (
    <>
      <Text style={styles.rowTitle}>{title}</Text>
      {onInfo ? (
        <InfoButton styles={styles} label={infoLabel ?? title} onPress={onInfo} />
      ) : null}
      {right}
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {chevron ? <Text style={styles.chevron}>›</Text> : null}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => [
          styles.row,
          !last && styles.rowDivider,
          pressed && styles.rowPressed,
        ]}
      >
        {content}
      </Pressable>
    );
  }
  return <View style={[styles.row, !last && styles.rowDivider]}>{content}</View>;
}

/** Day = one column, Week = seven columns. Symbol-only toggle icons. */
function ViewModeIcon({ mode, color }: { mode: ViewMode; color: string }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4.5} width={18} height={17} rx={2} stroke={color} strokeWidth={1.8} />
      <Path d="M3 9.5h18M8 2.5v4M16 2.5v4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
      {mode === 'day' ? (
        <Path d="M12 13v5" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
      ) : (
        <Path d="M6.5 13v5M10.2 13v5M13.8 13v5M17.5 13v5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
      )}
    </Svg>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>('today');
  const [lang, setLang] = useState<Lang>('en');
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<SettingsState>({
    wallpaper: true,
    widget: true,
    screensaver: false,
    morningSummary: true,
    reminders: true,
  });
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [notes, setNotes] = useState<Note[]>([]);
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [tagDefs, setTagDefs] = useState<TagDef[]>([]);
  /** Active tag filter for the Day/Week/Calendar list; null = All. */
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  // VSCode-style explorer sections under the header (mobile equivalent of
  // the desktop sidebar): Notes/Tags expand in place, collapsed by default
  // so the day list stays the focus. Full pages stay in the header.
  const [notesSectionOpen, setNotesSectionOpen] = useState(false);
  const [tagsSectionOpen, setTagsSectionOpen] = useState(false);
  // Tag editor (Tags screen): null id = creating, string id = editing that one.
  const [tagEditor, setTagEditor] = useState<{ id: string | null } | null>(null);
  const [tagNameDraft, setTagNameDraft] = useState('');
  const [tagColorDraft, setTagColorDraft] = useState<TagColorKey>('yellow');
  // Dark in-app confirm dialog (native Alert follows the phone theme and
  // can render as a white sheet over the black UI).
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  // ⓘ explanation dialog: helper text lives here, not on the screen.
  const [infoDialog, setInfoDialog] = useState<{
    title: string;
    body: string;
  } | null>(null);
  const showInfo = (title: string, body: string) => setInfoDialog({ title, body });
  const [draft, setDraft] = useState('');
  // Note / countdown editors: null id = adding, string id = editing that one.
  const [noteEditor, setNoteEditor] = useState<{ id: string | null } | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteDate, setNoteDate] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [countdownEditor, setCountdownEditor] = useState<{ id: string | null } | null>(null);
  const [countdownTitle, setCountdownTitle] = useState('');
  const [countdownDate, setCountdownDate] = useState('');
  // Today views: Day is the default; Week is one tap away. Month = Calendar page.
  const [viewMode, setViewMode] = useState<ViewMode>('day');
  const [selectedDate, setSelectedDate] = useState<string>(dateKey());
  const [todayKey, setTodayKey] = useState<string>(dateKey());
  const viewAnim = useRef(new Animated.Value(1)).current;
  // Task detail modal (tap) + move sheet (long-press; no drag without a
  // gesture library, so moving is an explicit, labelled date pick).
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTitle, setDetailTitle] = useState('');
  const [detailDate, setDetailDate] = useState<string>(dateKey());
  /** Time entry text, e.g. '6:00 PM'; blank = all-day. */
  const [detailTimeDraft, setDetailTimeDraft] = useState('');
  const [detailTags, setDetailTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [moveId, setMoveId] = useState<string | null>(null);
  // Profile page (from Settings): name edit + connected devices.
  const [nameDraft, setNameDraft] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [devices, setDevices] = useState<ConnectedDevice[] | null>(null);
  const [devicesBusy, setDevicesBusy] = useState<string | null>(null);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  // Sync integrations (Settings only).
  const [integrations, setIntegrations] = useState<IntegrationState[]>(defaultIntegrations);
  const [integrationsBusy, setIntegrationsBusy] = useState<string | null>(null);
  const [integrationsError, setIntegrationsError] = useState<string | null>(null);
  const [integrationsUnavailable, setIntegrationsUnavailable] = useState(false);
  const [slackLinkCode, setSlackLinkCode] = useState('');
  const [notionDatabases, setNotionDatabases] = useState<NotionDatabaseOption[] | null>(null);
  // Integrations grid -> per-app detail sub-screen (null = grid in Settings).
  const [integrationDetailKey, setIntegrationDetailKey] = useState<string | null>(null);
  const [optionsBusy, setOptionsBusy] = useState<string | null>(null);
  // Text-option drafts, seeded when the detail opens, saved on blur/submit.
  const [jiraProjectFilterDraft, setJiraProjectFilterDraft] = useState('');
  const [slackDefaultTagDraft, setSlackDefaultTagDraft] = useState('');
  // Generic webhook (Settings > Advanced, collapsed by default): the full
  // URL lives only in memory right after create/rotate, never persisted.
  const [webhook, setWebhook] = useState<{
    enabled: boolean;
    tokenHint: string | null;
    lastUsedAt: string | null;
  } | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookExpanded, setWebhookExpanded] = useState(false);
  const [webhookDevExpanded, setWebhookDevExpanded] = useState(false);
  const integrationsRef = useRef<IntegrationState[]>(integrations);
  const connectPollRef = useRef(0);
  const loaded = useRef(false);

  const [authState, setAuthState] = useState<AuthState>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [authView, setAuthView] = useState<AuthView>('signin');
  const [authName, setAuthName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [nativeBusy, setNativeBusy] = useState<WallpaperTarget | null>(null);
  // Bottom-right toasts for manual actions only (Sync now, profile save,
  // wallpaper set, …). Background/job sync never toasts.
  const [toasts, setToasts] = useState<
    { id: number; message: string; kind: 'success' | 'error' }[]
  >([]);
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismissToast = (id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimersRef.current.delete(id);
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  };
  const showToast = (message: string, kind: 'success' | 'error' = 'success') => {
    const id = ++toastIdRef.current;
    // Dedupe repeats, cap the stack at 3, auto-dismiss after ~3s.
    setToasts((prev) => [
      ...prev.filter((toast) => !(toast.message === message && toast.kind === kind)),
      { id, message, kind },
    ].slice(-3));
    toastTimersRef.current.set(id, setTimeout(() => dismissToast(id), 3000));
  };
  const clearToasts = () => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
    toastTimersRef.current.clear();
    setToasts([]);
  };
  useEffect(() => () => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
  }, []);

  const tokenRef = useRef<string | null>(null);
  const userRef = useRef<User | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const tasksRef = useRef<Task[]>(seed);
  const authStateRef = useRef<AuthState>('loading');
  /** True once a pull succeeded this session; pushes wait for it so a stale
   *  local list can never overwrite newer tasks from the laptop. */
  const syncReadyRef = useRef(false);
  const pullPromiseRef = useRef<Promise<boolean> | null>(null);
  /** A pull requested while one was in flight; re-run with this stamp hint. */
  const pullAgainRef = useRef<{ stamp: number } | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Signature of the task list the server last confirmed (pull or push).
   *  Null = unknown this install/session, so local state counts as dirty. */
  const lastSyncedSignatureRef = useRef<string | null>(null);
  /** Newest server collection stamp applied; older snapshots are stale. */
  const lastRemoteUpdatedAtRef = useRef(0);
  // Notes/countdowns sync bookkeeping, mirroring the task refs above.
  const notesRef = useRef<Note[]>([]);
  const countdownsRef = useRef<Countdown[]>([]);
  /** Per-session id sent as originConnectionId so our own realtime echo
   *  can be told apart even before the device id is known. */
  const connectionIdRef = useRef(Crypto.randomUUID());
  const notesSyncReadyRef = useRef(false);
  const countdownsSyncReadyRef = useRef(false);
  const notesPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const countdownsPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const notesPullAgainRef = useRef<{ stamp: number } | null>(null);
  const countdownsPullAgainRef = useRef<{ stamp: number } | null>(null);
  const notesPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedNotesSignatureRef = useRef<string | null>(null);
  const lastSyncedCountdownsSignatureRef = useRef<string | null>(null);
  const lastRemoteNotesUpdatedAtRef = useRef(0);
  const lastRemoteCountdownsUpdatedAtRef = useRef(0);
  /** Time of the last local edit per collection (deletions included);
   *  sent as the PUT stamp so last-write-wins compares edit times. */
  const notesLocalUpdatedAtRef = useRef(0);
  const countdownsLocalUpdatedAtRef = useRef(0);
  // Tags registry sync bookkeeping, mirroring notes/countdowns above.
  const tagDefsRef = useRef<TagDef[]>([]);
  const tagsSyncReadyRef = useRef(false);
  const tagsPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const tagsPullAgainRef = useRef<{ stamp: number } | null>(null);
  const tagsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedTagsSignatureRef = useRef<string | null>(null);
  const lastRemoteTagsUpdatedAtRef = useRef(0);
  const tagsLocalUpdatedAtRef = useRef(0);
  /** In-flight tags push that task pushes must wait behind (rename/delete
   *  cascade, new registry entry) so a task PUT can never re-register an
   *  old tag name on the server after the registry change lands. */
  const tagsGateRef = useRef<Promise<void> | null>(null);

  const c = COLORS;
  const t: Strings = STRINGS[lang];
  // Network failures name the API URL attempted, to make misconfiguration
  // (wrong env / unreachable host) obvious from the error alone.
  const networkError = t.networkError.replace('{url}', API_URL);
  const styles = useMemo(() => makeStyles(c), [c]);
  // Static per launch: the native module ships with the build, not at runtime.
  const nativeAvailable = isNativeAvailable();
  // One-line status for the collapsed Advanced > Webhook & API row.
  const webhookSummary =
    webhook === null
      ? '…'
      : webhook.enabled
        ? webhook.tokenHint
          ? t.webhookActive.replace('{hint}', webhook.tokenHint)
          : t.webhookActivePlain
        : t.webhookNotCreated;
  const webhookCurl = webhookUrl
    ? `curl -X POST ${webhookUrl} -H 'Content-Type: application/json' -d '{"title":"Buy milk","tags":["home"]}'`
    : '';
  // Developer-details example; placeholder until a URL is created/rotated
  // in this session (the real URL is never stored or re-shown).
  const webhookCurlExample =
    webhookCurl ||
    `curl -X POST <your-webhook-url> -H 'Content-Type: application/json' -d '{"title":"Buy milk","tags":["home"]}'`;

  const setAuth = (next: AuthState) => {
    authStateRef.current = next;
    setAuthState(next);
  };

  const persistAuth = async (token: string, nextUser: User | null) => {
    tokenRef.current = token;
    userRef.current = nextUser;
    setUser(nextUser);
    setName(nextUser?.name ?? '');
    await AsyncStorage.setItem(AUTH_KEY, JSON.stringify({ token, user: nextUser })).catch(() => {});
  };

  /** Persist sync bookkeeping so a restart knows whether local tasks are
   *  exactly what the server confirmed (clean) or carry unsynced edits. */
  const persistSyncMeta = () => {
    AsyncStorage.setItem(
      SYNC_KEY,
      JSON.stringify({
        signature: lastSyncedSignatureRef.current,
        remoteUpdatedAt: lastRemoteUpdatedAtRef.current,
        notesSignature: lastSyncedNotesSignatureRef.current,
        notesRemoteUpdatedAt: lastRemoteNotesUpdatedAtRef.current,
        notesLocalUpdatedAt: notesLocalUpdatedAtRef.current,
        countdownsSignature: lastSyncedCountdownsSignatureRef.current,
        countdownsRemoteUpdatedAt: lastRemoteCountdownsUpdatedAtRef.current,
        countdownsLocalUpdatedAt: countdownsLocalUpdatedAtRef.current,
        tagsSignature: lastSyncedTagsSignatureRef.current,
        tagsRemoteUpdatedAt: lastRemoteTagsUpdatedAtRef.current,
        tagsLocalUpdatedAt: tagsLocalUpdatedAtRef.current,
      }),
    ).catch(() => {});
  };

  const clearAuth = async () => {
    tokenRef.current = null;
    userRef.current = null;
    syncReadyRef.current = false;
    lastSyncedSignatureRef.current = null;
    lastRemoteUpdatedAtRef.current = 0;
    notesSyncReadyRef.current = false;
    countdownsSyncReadyRef.current = false;
    lastSyncedNotesSignatureRef.current = null;
    lastSyncedCountdownsSignatureRef.current = null;
    lastRemoteNotesUpdatedAtRef.current = 0;
    lastRemoteCountdownsUpdatedAtRef.current = 0;
    notesLocalUpdatedAtRef.current = 0;
    countdownsLocalUpdatedAtRef.current = 0;
    tagsSyncReadyRef.current = false;
    lastSyncedTagsSignatureRef.current = null;
    lastRemoteTagsUpdatedAtRef.current = 0;
    tagsLocalUpdatedAtRef.current = 0;
    tagsGateRef.current = null;
    setUser(null);
    setDevices(null);
    setDevicesError(null);
    // Drop native background-sync credentials + stored tasks and cancel
    // WorkManager, so a logged-out phone never keeps pulling — or showing
    // on the widget/screensaver/wallpaper — the previous account's tasks.
    void clearBackgroundSyncConfig();
    await AsyncStorage.multiRemove([AUTH_KEY, SYNC_KEY]).catch(() => {});
  };

  /** Manual logout flushes pending task/note/countdown/tag edits first; the
   *  local copies are then cleared so the next account on this phone
   *  never sees/merges them (clearAuth also drops the native payload,
   *  countdown label and pinned note included). */
  const logout = async () => {
    const token = tokenRef.current;
    if (token && isLifetime(userRef.current)) {
      const origin = {
        ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
        originConnectionId: connectionIdRef.current,
      };
      // Tags flush first, awaited: a pending rename/delete cascade must
      // land before the task list, or the task PUT could re-register the
      // old tag name server-side.
      if (
        tagsSyncReadyRef.current &&
        tagDefsSignature(tagDefsRef.current) !== lastSyncedTagsSignatureRef.current
      ) {
        try {
          await apiFetch('/api/tags', {
            method: 'PUT',
            token,
            body: {
              tags: tagDefsRef.current,
              updatedAt: tagsLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          });
        } catch {
          // Offline logout still proceeds; server copy remains.
        }
      }
      const flushes: Promise<unknown>[] = [];
      if (syncReadyRef.current) {
        flushes.push(
          apiFetch('/api/tasks', {
            method: 'PUT',
            token,
            body: {
              tasks: tasksRef.current.filter((task) => task.updatedAt > 0),
              ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
            },
          }),
        );
      }
      if (
        notesSyncReadyRef.current &&
        notesSignature(notesRef.current) !== lastSyncedNotesSignatureRef.current
      ) {
        flushes.push(
          apiFetch('/api/notes', {
            method: 'PUT',
            token,
            body: {
              notes: notesRef.current,
              updatedAt: notesLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          }),
        );
      }
      if (
        countdownsSyncReadyRef.current &&
        countdownsSignature(countdownsRef.current) !==
          lastSyncedCountdownsSignatureRef.current
      ) {
        flushes.push(
          apiFetch('/api/countdowns', {
            method: 'PUT',
            token,
            body: {
              countdowns: countdownsRef.current,
              updatedAt: countdownsLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          }),
        );
      }
      try {
        await Promise.all(flushes);
      } catch {
        // Offline logout still proceeds; server copies remain.
      }
    }
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    if (notesPushTimerRef.current) clearTimeout(notesPushTimerRef.current);
    if (countdownsPushTimerRef.current) clearTimeout(countdownsPushTimerRef.current);
    if (tagsPushTimerRef.current) clearTimeout(tagsPushTimerRef.current);
    await clearAuth();
    setTasks([]);
    tasksRef.current = [];
    setNotes([]);
    notesRef.current = [];
    setCountdowns([]);
    countdownsRef.current = [];
    setTagDefs([]);
    tagDefsRef.current = [];
    setTagFilter(null);
    setTagEditor(null);
    setNoteEditor(null);
    setCountdownEditor(null);
    setAuthView('signin');
    setAuthName('');
    setPassword('');
    setCode('');
    setDevCode(null);
    setAuthError(null);
    setAuthInfo(null);
    connectPollRef.current += 1;
    setIntegrations(defaultIntegrations());
    integrationsRef.current = defaultIntegrations();
    setIntegrationsError(null);
    setIntegrationsUnavailable(false);
    setIntegrationDetailKey(null);
    setOptionsBusy(null);
    setSlackLinkCode('');
    setNotionDatabases(null);
    setJiraProjectFilterDraft('');
    setSlackDefaultTagDraft('');
    setDetailId(null);
    setMoveId(null);
    clearToasts();
    setName('');
    setViewMode('day');
    setSelectedDate(dateKey());
    setPage('today');
    setAuth('login');
  };

  const pushTasks = async () => {
    const token = tokenRef.current;
    if (!token || !isLifetime(userRef.current) || authStateRef.current !== 'ready') return;
    if (tagsGateRef.current) {
      // A tag rename/delete (or new registry entry) pushes first; only
      // then may the task list go up, so it cannot resurrect an old name.
      try {
        await tagsGateRef.current;
      } catch {
        // Tags push failed (offline): server auto-registration is the
        // backstop, and the debounced tags push retries on its own.
      }
      if (tokenRef.current !== token) return; // logged out while waiting
    }
    if (!syncReadyRef.current) {
      const pulled = await pullTasks(token);
      if (!pulled) return;
    }
    const snapshot = tasksRef.current.filter((task) => task.updatedAt > 0);
    const signature = tasksSignature(snapshot);
    try {
      const { status, data } = await apiFetch('/api/tasks', {
        method: 'PUT',
        token,
        body: {
          tasks: snapshot,
          // Lets the server skip echoing this change back to this device
          // on the realtime stream.
          ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
        },
      });
      if (tokenRef.current !== token) return; // logged out mid-push
      if (status === 401) {
        await logout();
        return;
      }
      if (status >= 200 && status < 300) {
        lastSyncedSignatureRef.current = signature;
        const stamp = parseStamp(data?.updatedAt);
        if (stamp > lastRemoteUpdatedAtRef.current) {
          lastRemoteUpdatedAtRef.current = stamp;
        }
        persistSyncMeta();
      }
    } catch {
      // Offline: local AsyncStorage copy is the fallback; next edit/start retries.
    }
  };

  /** Debounced push, shared by local edits and post-pull reconciliation. */
  const schedulePush = () => {
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      pushTimerRef.current = null;
      void pushTasks();
    }, 50);
  };

  /**
   * Apply a remote task list (from GET /api/tasks or a stream event).
   * Last-write-wins: a snapshot older than the newest applied stamp is
   * ignored outright; otherwise tasks merge per id by updatedAt, so an
   * unsynced local edit is never overwritten by an older remote copy.
   * When local state is clean (exactly what the server last confirmed) and
   * the snapshot is newer, it replaces local state wholesale so deletions
   * made on the laptop propagate too. Applying a change via setTasks is
   * also what re-triggers wallpaper regeneration + widget/screensaver
   * native sync (the debounced native effect below).
   */
  const applyRemoteTasks = (remote: Task[], stamp: number) => {
    if (stamp > 0 && stamp < lastRemoteUpdatedAtRef.current) return; // stale
    const local = tasksRef.current;
    const localSignature = tasksSignature(local);
    const remoteSignature = tasksSignature(remote);
    const clean =
      lastSyncedSignatureRef.current !== null &&
      localSignature === lastSyncedSignatureRef.current;
    const next =
      clean && stamp > lastRemoteUpdatedAtRef.current
        ? sortAllTasks(remote)
        : mergeTasks(local, remote);
    const nextSignature = tasksSignature(next);
    if (stamp > lastRemoteUpdatedAtRef.current) {
      lastRemoteUpdatedAtRef.current = stamp;
    }
    if (nextSignature === remoteSignature) {
      // Purely remote state: mark synced so the push effect does not echo
      // it straight back to the server (and around every other device).
      lastSyncedSignatureRef.current = nextSignature;
    }
    persistSyncMeta();
    if (JSON.stringify(next) !== JSON.stringify(local)) {
      tasksRef.current = next;
      setTasks(next);
    }
    if (
      nextSignature !== remoteSignature &&
      nextSignature !== lastSyncedSignatureRef.current
    ) {
      // Local edits merged in that the server has not seen: upload them.
      schedulePush();
    }
  };

  const pullOnce = async (token: string, stampHint: number): Promise<boolean> => {
    try {
      const { status, data } = await apiFetch('/api/tasks', { token });
      if (tokenRef.current !== token) return false; // logged out mid-pull
      if (status === 401) {
        await logout();
        return false;
      }
      if (status < 200 || status >= 300) return false;
      const rawList = Array.isArray(data) ? data : Array.isArray(data?.tasks) ? data.tasks : [];
      const remote = rawList
        .map(normalizeTask)
        .filter((task: Task | null): task is Task => task !== null);
      // The stream event's stamp counts even if this GET omits its own.
      const stamp = Math.max(parseStamp(data?.updatedAt), stampHint);
      applyRemoteTasks(remote, stamp);
      syncReadyRef.current = true;
      return true;
    } catch {
      return false; // Offline: keep local tasks, retry next start/edit/poll.
    }
  };

  /**
   * Pull remote tasks, deduplicating concurrent callers (stream event,
   * poll, foreground). A request that arrives mid-pull is not dropped:
   * the loop runs once more so a change that landed during the first GET
   * is still picked up immediately.
   */
  const pullTasks = (token: string, stampHint = 0): Promise<boolean> => {
    if (pullPromiseRef.current) {
      const queued = pullAgainRef.current;
      pullAgainRef.current = { stamp: Math.max(stampHint, queued?.stamp ?? 0) };
      return pullPromiseRef.current;
    }
    const promise = (async (): Promise<boolean> => {
      try {
        let stamp = stampHint;
        let ok = false;
        for (;;) {
          pullAgainRef.current = null;
          ok = await pullOnce(token, stamp);
          // Cast: TS narrows the ref to null from the assignment above and
          // does not see pullTasks() calls that land during the await.
          const again = pullAgainRef.current as { stamp: number } | null;
          if (!again) break;
          stamp = again.stamp;
        }
        return ok;
      } finally {
        pullPromiseRef.current = null;
      }
    })();
    pullPromiseRef.current = promise;
    return promise;
  };


  // ---------------------------------------------------------------------
  // Notes/countdowns/tags sync: one engine, three collections, same rules
  // as tasks above. GET/PUT /api/notes {notes, updatedAt, conflict},
  // /api/countdowns and /api/tags likewise; last-write-wins by the
  // collection stamp (last local edit time), a conflict response adopts
  // the server copy, and realtime events from this device/connection are
  // ignored.
  // ---------------------------------------------------------------------

  interface CollectionSync<T extends { id: string; updatedAt: number }> {
    path: string;
    key: 'notes' | 'countdowns' | 'tags';
    /** Called when a PUT conflict adopts the server copy (tags toast). */
    onConflict?: () => void;
    normalize: (raw: unknown) => T | null;
    signature: (items: T[]) => string;
    sort: (items: T[]) => T[];
    getLocal: () => T[];
    setLocal: (items: T[]) => void;
    syncReadyRef: { current: boolean };
    pullPromiseRef: { current: Promise<boolean> | null };
    pullAgainRef: { current: { stamp: number } | null };
    pushTimerRef: { current: ReturnType<typeof setTimeout> | null };
    lastSyncedSignatureRef: { current: string | null };
    lastRemoteUpdatedAtRef: { current: number };
    localUpdatedAtRef: { current: number };
  }

  const notesSync = (): CollectionSync<Note> => ({
    path: '/api/notes',
    key: 'notes',
    normalize: normalizeNote,
    signature: notesSignature,
    sort: sortNotes,
    getLocal: () => notesRef.current,
    setLocal: (items) => {
      notesRef.current = items;
      setNotes(items);
    },
    syncReadyRef: notesSyncReadyRef,
    pullPromiseRef: notesPullPromiseRef,
    pullAgainRef: notesPullAgainRef,
    pushTimerRef: notesPushTimerRef,
    lastSyncedSignatureRef: lastSyncedNotesSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteNotesUpdatedAtRef,
    localUpdatedAtRef: notesLocalUpdatedAtRef,
  });

  const countdownsSync = (): CollectionSync<Countdown> => ({
    path: '/api/countdowns',
    key: 'countdowns',
    normalize: normalizeCountdown,
    signature: countdownsSignature,
    sort: (items) => sortCountdowns(items, dateKey()),
    getLocal: () => countdownsRef.current,
    setLocal: (items) => {
      countdownsRef.current = items;
      setCountdowns(items);
    },
    syncReadyRef: countdownsSyncReadyRef,
    pullPromiseRef: countdownsPullPromiseRef,
    pullAgainRef: countdownsPullAgainRef,
    pushTimerRef: countdownsPushTimerRef,
    lastSyncedSignatureRef: lastSyncedCountdownsSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteCountdownsUpdatedAtRef,
    localUpdatedAtRef: countdownsLocalUpdatedAtRef,
  });

  const tagsSync = (): CollectionSync<TagDef> => ({
    path: '/api/tags',
    key: 'tags',
    normalize: normalizeTagDef,
    signature: tagDefsSignature,
    sort: sortTagDefs,
    getLocal: () => tagDefsRef.current,
    setLocal: (items) => {
      tagDefsRef.current = items;
      setTagDefs(items);
    },
    syncReadyRef: tagsSyncReadyRef,
    pullPromiseRef: tagsPullPromiseRef,
    pullAgainRef: tagsPullAgainRef,
    pushTimerRef: tagsPushTimerRef,
    lastSyncedSignatureRef: lastSyncedTagsSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteTagsUpdatedAtRef,
    localUpdatedAtRef: tagsLocalUpdatedAtRef,
    onConflict: () => showToast(t.tagsConflict, 'error'),
  });

  /**
   * Apply a remote collection (GET, stream payload, or conflict body).
   * Clean local state + a newer stamp replaces wholesale so deletions
   * propagate; dirty local state merges per id by updatedAt and re-pushes
   * whatever the server has not seen. `adopt` forces the server copy
   * (PUT conflict); `force` skips the stale-stamp guard.
   */
  const applyRemoteCollection = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    remoteRaw: T[],
    stamp: number,
    opts: { adopt?: boolean; force?: boolean } = {},
  ) => {
    if (!opts.force && stamp > 0 && stamp < cfg.lastRemoteUpdatedAtRef.current) return;
    const remote = cfg.sort(remoteRaw);
    const local = cfg.getLocal();
    const localSignature = cfg.signature(local);
    const remoteSignature = cfg.signature(remote);
    const clean =
      cfg.lastSyncedSignatureRef.current !== null &&
      localSignature === cfg.lastSyncedSignatureRef.current;
    const replace = opts.adopt || (clean && stamp > cfg.lastRemoteUpdatedAtRef.current);
    const next = replace ? remote : cfg.sort(mergeById(local, remote));
    const nextSignature = cfg.signature(next);
    if (stamp > cfg.lastRemoteUpdatedAtRef.current) {
      cfg.lastRemoteUpdatedAtRef.current = stamp;
    }
    if (nextSignature === remoteSignature) {
      // Purely remote state: mark synced so the push effect never echoes
      // it back, and adopt the server stamp as our edit baseline.
      cfg.lastSyncedSignatureRef.current = nextSignature;
      if (stamp > cfg.localUpdatedAtRef.current) {
        cfg.localUpdatedAtRef.current = stamp;
      }
    }
    persistSyncMeta();
    if (JSON.stringify(next) !== JSON.stringify(local)) {
      cfg.setLocal(next);
    }
    if (
      nextSignature !== remoteSignature &&
      nextSignature !== cfg.lastSyncedSignatureRef.current
    ) {
      scheduleCollectionPush(cfg);
    }
  };

  const pullCollectionOnce = async <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    token: string,
    stampHint: number,
  ): Promise<boolean> => {
    try {
      const { status, data } = await apiFetch(cfg.path, { token });
      if (tokenRef.current !== token) return false; // logged out mid-pull
      if (status === 401) {
        await logout();
        return false;
      }
      if (status < 200 || status >= 300) return false;
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.[cfg.key])
          ? data[cfg.key]
          : [];
      const remote = rawList
        .map(cfg.normalize)
        .filter((item: T | null): item is T => item !== null);
      const stamp = Math.max(parseStamp(data?.updatedAt), stampHint);
      applyRemoteCollection(cfg, remote, stamp);
      cfg.syncReadyRef.current = true;
      return true;
    } catch {
      return false; // Offline: keep the cached copy, retry next trigger.
    }
  };

  /** Pull, deduplicating concurrent callers like pullTasks does. */
  const pullCollection = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    token: string,
    stampHint = 0,
  ): Promise<boolean> => {
    if (cfg.pullPromiseRef.current) {
      const queued = cfg.pullAgainRef.current;
      cfg.pullAgainRef.current = { stamp: Math.max(stampHint, queued?.stamp ?? 0) };
      return cfg.pullPromiseRef.current;
    }
    const promise = (async (): Promise<boolean> => {
      try {
        let stamp = stampHint;
        let ok = false;
        for (;;) {
          cfg.pullAgainRef.current = null;
          ok = await pullCollectionOnce(cfg, token, stamp);
          const again = cfg.pullAgainRef.current as { stamp: number } | null;
          if (!again) break;
          stamp = again.stamp;
        }
        return ok;
      } finally {
        cfg.pullPromiseRef.current = null;
      }
    })();
    cfg.pullPromiseRef.current = promise;
    return promise;
  };

  const pushCollection = async <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
  ) => {
    const token = tokenRef.current;
    if (!token || !isLifetime(userRef.current) || authStateRef.current !== 'ready') return;
    if (!cfg.syncReadyRef.current) {
      // Never overwrite the account copy with a stale local list: pull
      // (and merge) first, exactly like pushTasks.
      const pulled = await pullCollection(cfg, token);
      if (!pulled) return;
    }
    const snapshot = cfg.getLocal();
    const signature = cfg.signature(snapshot);
    if (signature === cfg.lastSyncedSignatureRef.current) return;
    const stamp =
      cfg.localUpdatedAtRef.current ||
      snapshot.reduce((max, item) => Math.max(max, item.updatedAt), 0) ||
      Date.now();
    try {
      const { status, data } = await apiFetch(cfg.path, {
        method: 'PUT',
        token,
        body: {
          [cfg.key]: snapshot,
          updatedAt: stamp,
          ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
          originConnectionId: connectionIdRef.current,
        },
      });
      if (tokenRef.current !== token) return; // logged out mid-push
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) return;
      const serverStamp = parseStamp(data?.updatedAt);
      const serverList = Array.isArray(data?.[cfg.key])
        ? (data[cfg.key] as unknown[])
            .map(cfg.normalize)
            .filter((item: T | null): item is T => item !== null)
        : null;
      if (data?.conflict && serverList) {
        cfg.onConflict?.();
        // Server copy is newer: adopt it. Edits that landed while the
        // PUT was in flight merge instead of being silently dropped,
        // and their newer edit stamp wins the re-push.
        const editedDuringFlight = cfg.signature(cfg.getLocal()) !== signature;
        applyRemoteCollection(cfg, serverList, serverStamp, {
          adopt: !editedDuringFlight,
          force: true,
        });
        return;
      }
      cfg.lastSyncedSignatureRef.current = signature;
      if (serverStamp > cfg.lastRemoteUpdatedAtRef.current) {
        cfg.lastRemoteUpdatedAtRef.current = serverStamp;
      }
      persistSyncMeta();
      // Server canonicalized the list (trim/caps): adopt its copy when
      // nothing newer was edited locally in the meantime.
      if (
        serverList &&
        cfg.signature(serverList) !== signature &&
        cfg.signature(cfg.getLocal()) === signature
      ) {
        applyRemoteCollection(cfg, serverList, serverStamp, { adopt: true, force: true });
      }
    } catch {
      // Offline: cached copy is the fallback; next edit/start retries.
    }
  };

  /** Debounced push, shared by local edits and post-pull reconciliation. */
  const scheduleCollectionPush = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
  ) => {
    if (cfg.pushTimerRef.current) clearTimeout(cfg.pushTimerRef.current);
    cfg.pushTimerRef.current = setTimeout(() => {
      cfg.pushTimerRef.current = null;
      void pushCollection(cfg);
    }, 300);
  };

  const pullNotes = (token: string, stampHint = 0) =>
    pullCollection(notesSync(), token, stampHint);
  const pullCountdowns = (token: string, stampHint = 0) =>
    pullCollection(countdownsSync(), token, stampHint);
  const pullTags = (token: string, stampHint = 0) =>
    pullCollection(tagsSync(), token, stampHint);

  /** Stamp a local edit (add/edit/delete/pin) for last-write-wins. */
  const touchNotes = () => {
    notesLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };
  const touchCountdowns = () => {
    countdownsLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };
  const touchTags = () => {
    tagsLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };

  /**
   * Push the tag registry now, then the task list behind it. Used after
   * rename/delete (local tasks already cascaded) and when a task gains a
   * brand-new registry tag: the registry change must reach the server
   * before any task PUT, or the server would auto-register the old/new
   * name itself and the cascade could be undone. The follow-up task push
   * also overwrites any stale task PUT that was already in flight.
   * Callers update tagDefsRef/tasksRef synchronously before calling, so
   * the snapshots below are the new state, not the pre-render one.
   */
  const pushTagsThenTasks = () => {
    const gate = pushCollection(tagsSync()).catch(() => {});
    tagsGateRef.current = gate;
    void gate.then(() => {
      if (tagsGateRef.current === gate) tagsGateRef.current = null;
      schedulePush();
    });
  };

  const registerDevice = async (
    token: string,
    replace = false,
  ): Promise<'ok' | 'limit' | 'unauthorized' | 'error'> => {
    try {
      const { status, data } = await apiFetch('/api/devices', {
        method: 'POST',
        token,
        body: {
          id: deviceIdRef.current,
          platform: 'mobile',
          name: Platform.OS,
          ...(replace ? { replace: true } : {}),
        },
      });
      if (status === 401) return 'unauthorized';
      if (status === 409 || data?.code === 'DEVICE_LIMIT' || data?.error === 'DEVICE_LIMIT') {
        return 'limit';
      }
      return status >= 200 && status < 300 ? 'ok' : 'error';
    } catch {
      return 'error'; // Offline: don't block the app; retried next start.
    }
  };

  /** Gate after any successful login / session restore. */
  const enterSession = async (token: string, nextUser: User | null) => {
    await persistAuth(token, nextUser);
    setAuthError(null);
    if (!isLifetime(nextUser)) {
      setAuth('paywall');
      return;
    }
    const device = await registerDevice(token);
    if (device === 'unauthorized') {
      await logout();
      return;
    }
    if (device === 'limit') {
      setAuth('device-limit');
      return;
    }
    setAuth('ready');
    void pullTasks(token);
    void pullNotes(token);
    void pullCountdowns(token);
    void pullTags(token);
  };

  const refreshMe = async (fromPaywall = false) => {
    const token = tokenRef.current;
    if (!token) return;
    setBusy('refresh');
    setAuthError(null);
    setAuthInfo(null);
    try {
      const { status, data } = await apiFetch('/api/me', { token });
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        setAuthError(apiErrorMessage(data) ?? t.signInFailed);
        return;
      }
      const fresh = normalizeUser(data);
      if (fromPaywall && !isLifetime(fresh)) {
        await persistAuth(token, fresh);
        setAuthInfo(t.stillUnpaid);
        return;
      }
      await enterSession(token, fresh);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  // Load persisted state + restore session once.
  useEffect(() => {
    (async () => {
      let storedToken: string | null = null;
      let storedUser: User | null = null;
      try {
        const [raw, rawAuth, rawDevice, rawSync] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(AUTH_KEY),
          AsyncStorage.getItem(DEVICE_KEY),
          AsyncStorage.getItem(SYNC_KEY),
        ]);
        if (raw) {
          const s = JSON.parse(raw);
          if (Array.isArray(s.tasks)) {
            const restored: Task[] = s.tasks
              .map(normalizeTask)
              .filter((task: Task | null): task is Task => task !== null);
            // Legacy tasks have no updatedAt; treat them as real local edits.
            const legacy = s.tasks.some(
              (task: { updatedAt?: unknown }) => task && task.updatedAt === undefined,
            );
            const withStamps = legacy
              ? restored.map((task) => ({ ...task, updatedAt: task.updatedAt || 1 }))
              : restored;
            tasksRef.current = withStamps;
            setTasks(withStamps);
          }
          if (Array.isArray(s.notes)) {
            const restoredNotes = sortNotes(
              s.notes
                .map(normalizeNote)
                .filter((note: Note | null): note is Note => note !== null),
            );
            notesRef.current = restoredNotes;
            setNotes(restoredNotes);
          }
          if (Array.isArray(s.countdowns)) {
            const restoredCountdowns = sortCountdowns(
              s.countdowns
                .map(normalizeCountdown)
                .filter((cd: Countdown | null): cd is Countdown => cd !== null),
              dateKey(),
            );
            countdownsRef.current = restoredCountdowns;
            setCountdowns(restoredCountdowns);
          }
          if (Array.isArray(s.tagDefs)) {
            const seen = new Set<string>();
            const restoredTags = sortTagDefs(
              s.tagDefs
                .map(normalizeTagDef)
                .filter((tag: TagDef | null): tag is TagDef => tag !== null)
                .filter((tag: TagDef) => {
                  if (seen.has(tag.name)) return false;
                  seen.add(tag.name);
                  return true;
                }),
            );
            tagDefsRef.current = restoredTags;
            setTagDefs(restoredTags);
          }
          if (s.settings) setSettings((v) => ({ ...v, ...s.settings }));
          // Legacy saved theme is ignored: fixed black/yellow theme now.
          if (s.lang === 'en' || s.lang === 'hi') setLang(s.lang);
          if (typeof s.name === 'string') setName(s.name);
        }
        if (rawAuth) {
          const parsed = JSON.parse(rawAuth);
          if (typeof parsed?.token === 'string') storedToken = parsed.token;
          storedUser = normalizeUser(parsed?.user);
        }
        // Sync meta only counts alongside a stored session; without one it
        // could belong to a previous account on this phone.
        if (rawSync && storedToken) {
          const meta = JSON.parse(rawSync);
          if (typeof meta?.signature === 'string') {
            lastSyncedSignatureRef.current = meta.signature;
          }
          lastRemoteUpdatedAtRef.current = parseStamp(meta?.remoteUpdatedAt);
          if (typeof meta?.notesSignature === 'string') {
            lastSyncedNotesSignatureRef.current = meta.notesSignature;
          }
          lastRemoteNotesUpdatedAtRef.current = parseStamp(meta?.notesRemoteUpdatedAt);
          notesLocalUpdatedAtRef.current = parseStamp(meta?.notesLocalUpdatedAt);
          if (typeof meta?.countdownsSignature === 'string') {
            lastSyncedCountdownsSignatureRef.current = meta.countdownsSignature;
          }
          lastRemoteCountdownsUpdatedAtRef.current = parseStamp(
            meta?.countdownsRemoteUpdatedAt,
          );
          countdownsLocalUpdatedAtRef.current = parseStamp(meta?.countdownsLocalUpdatedAt);
          if (typeof meta?.tagsSignature === 'string') {
            lastSyncedTagsSignatureRef.current = meta.tagsSignature;
          }
          lastRemoteTagsUpdatedAtRef.current = parseStamp(meta?.tagsRemoteUpdatedAt);
          tagsLocalUpdatedAtRef.current = parseStamp(meta?.tagsLocalUpdatedAt);
        }
        deviceIdRef.current = rawDevice || Crypto.randomUUID();
        if (!rawDevice) {
          await AsyncStorage.setItem(DEVICE_KEY, deviceIdRef.current).catch(() => {});
        }
      } catch {
        // Corrupt storage: keep defaults. Persist the fresh device id too,
        // or every start would register as a new mobile and hit the limit.
        if (!deviceIdRef.current) {
          deviceIdRef.current = Crypto.randomUUID();
          await AsyncStorage.setItem(DEVICE_KEY, deviceIdRef.current).catch(() => {});
        }
      } finally {
        loaded.current = true;
      }

      if (!storedToken) {
        setAuth('login');
        return;
      }
      tokenRef.current = storedToken;
      userRef.current = storedUser;
      setUser(storedUser);
      try {
        const { status, data } = await apiFetch('/api/me', { token: storedToken });
        if (status === 401) {
          await logout();
          return;
        }
        if (status >= 200 && status < 300) {
          await enterSession(storedToken, normalizeUser(data) ?? storedUser);
          return;
        }
        throw new Error(`me ${status}`);
      } catch {
        // Offline / server error: cached user decides the gate.
        if (storedUser) await enterSession(storedToken, storedUser);
        else {
          setAuthError(networkError);
          setAuth('login');
        }
      }
    })();
    // Session restore runs once; helpers read refs, not stale state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist locally on every change after initial load (offline fallback),
  // and push to the account debounced while signed in with Lifetime.
  useEffect(() => {
    tasksRef.current = tasks;
    notesRef.current = notes;
    countdownsRef.current = countdowns;
    tagDefsRef.current = tagDefs;
    if (!loaded.current) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ tasks, notes, countdowns, tagDefs, settings, lang, name }),
    ).catch(() => {});
  }, [tasks, notes, countdowns, tagDefs, settings, lang, name]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    // Skip when this exact list is what the server last confirmed — that
    // is the case for remote-applied changes, which must not echo back.
    if (tasksSignature(tasks) === lastSyncedSignatureRef.current) return;
    schedulePush();
    return () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    };
    // schedulePush/pushTasks read refs; re-arm only on task/auth changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, authState, user]);

  // Same debounced push for notes/countdowns; a list that exactly matches
  // the server-confirmed signature (remote-applied change) never echoes.
  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (notesSignature(notes) === lastSyncedNotesSignatureRef.current) return;
    scheduleCollectionPush(notesSync());
    return () => {
      if (notesPushTimerRef.current) clearTimeout(notesPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, authState, user]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (countdownsSignature(countdowns) === lastSyncedCountdownsSignatureRef.current) return;
    scheduleCollectionPush(countdownsSync());
    return () => {
      if (countdownsPushTimerRef.current) clearTimeout(countdownsPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdowns, authState, user]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (tagDefsSignature(tagDefs) === lastSyncedTagsSignatureRef.current) return;
    scheduleCollectionPush(tagsSync());
    return () => {
      if (tagsPushTimerRef.current) clearTimeout(tagsPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagDefs, authState, user]);

  // Keep lock wallpaper + widget in step with tasks (debounced). Only once
  // signed in with Lifetime, so seed/logged-out tasks never reach the lock
  // screen. In Expo Go the module is absent and this is a silent no-op;
  // Settings shows the fallback note instead.
  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !nativeAvailable) return;
    if (!settings.wallpaper && !settings.widget && !settings.screensaver) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const options = {
          dateLabel: formatDateLabel(lang),
          date: dateKey(),
          countdownLabel: lockCountdownLabel(countdowns, t, dateKey()),
          pinnedNote: lockPinnedNote(notes),
          tagColors: lockTagColors(tagDefs),
        };
        // Widget/screensaver SharedPreferences and wallpaper render run
        // concurrently: screensaver must not wait on bitmap rendering.
        const jobs: Promise<{ ok: boolean; error?: string }>[] = [];
        if (settings.widget || settings.screensaver) jobs.push(updateWidget(tasks, options));
        if (settings.wallpaper) jobs.push(setWallpaper(tasks, 'lock', options));
        const results = await Promise.all(jobs);
        debugSync('native updated', results.map((r) => r.ok));
        // Background refresh: silent either way. Only the manual
        // "Set wallpaper now" buttons toast (applyWallpaper below).
        if (cancelled) return;
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // todayKey re-arms at midnight so the lock surfaces roll to the new day;
    // notes/countdowns re-arm it too: the countdown label / pinned note
    // on every lock surface regenerates when either collection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, notes, countdowns, tagDefs, settings.wallpaper, settings.widget, settings.screensaver, lang, authState, nativeAvailable, todayKey]);

  // Background sync config for the native WorkManager worker: SSE/poll
  // die when Android suspends or kills the JS process, which is exactly
  // when the lock wallpaper/screensaver matter. Writing token + toggles
  // to native prefs lets the worker pull /api/tasks itself (15-min
  // periodic floor) and refresh wallpaper/widget/screensaver. Rewritten
  // on login, entitlement change, toggle flip, language change, app
  // start (session restore -> ready) and every foreground while signed
  // in — the foreground rewrite is what heals a config the worker
  // cleared after a 401 or one lost to a reinstall, instead of leaving
  // background sync dead until the next toggle flip. Identical rewrites
  // are cheap: native skips the immediate pull when nothing changed.
  // Cleared on logout (clearAuth) and whenever the gate is not ready.
  useEffect(() => {
    if (!loaded.current || !nativeAvailable) return;
    if (authState === 'loading') return; // session restore decides first
    const token = tokenRef.current;
    if (authState !== 'ready' || !isLifetime(user) || !token) {
      void clearBackgroundSyncConfig();
      return;
    }
    const writeConfig = () => {
      void setBackgroundSyncConfig({
        token,
        apiUrl: API_URL,
        deviceId: deviceIdRef.current,
        wallpaper: settings.wallpaper,
        widget: settings.widget,
        screensaver: settings.screensaver,
        lang,
      }).then((result) => debugSync('background sync config', result.ok));
    };
    writeConfig();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') writeConfig();
    });
    return () => sub.remove();
  }, [
    authState,
    user,
    settings.wallpaper,
    settings.widget,
    settings.screensaver,
    lang,
    nativeAvailable,
  ]);

  // View/period change animation: quick fade + slide, Google-Calendar-like.
  useEffect(() => {
    viewAnim.setValue(0);
    Animated.timing(viewAnim, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [viewMode, selectedDate, viewAnim]);

  // Midnight rollover while the app stays open: today advances, and the
  // selection follows if it was sitting on (the old) today.
  useEffect(() => {
    const timer = setInterval(() => {
      const key = dateKey();
      if (key !== todayKey) {
        if (selectedDate === todayKey) setSelectedDate(key);
        setTodayKey(key);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [todayKey, selectedDate]);

  // Keep the integrations ref in step for the connect poll loop.
  useEffect(() => {
    integrationsRef.current = integrations;
  }, [integrations]);

  // Leaving Settings closes any integration detail sub-screen.
  useEffect(() => {
    if (page !== 'settings') setIntegrationDetailKey(null);
  }, [page]);

  // Android hardware back returns from an integration detail to the grid,
  // and from the Profile / lock-preview pages to Settings.
  useEffect(() => {
    if (!integrationDetailKey && page !== 'profile' && page !== 'lock' && page !== 'calendar') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (integrationDetailKey) setIntegrationDetailKey(null);
      else if (page === 'calendar') setPage('today');
      else setPage('settings');
      return true;
    });
    return () => sub.remove();
  }, [integrationDetailKey, page]);

  // Fresh device list every time the Profile page opens.
  useEffect(() => {
    if (page === 'profile' && authState === 'ready') void loadDevices();
    // loadDevices reads refs/state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, authState]);

  // Fresh integration status every time Settings opens.
  useEffect(() => {
    if (page === 'settings' && authState === 'ready') { void loadIntegrations(); void loadWebhook(); }
    // loadIntegrations reads refs/state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, authState]);

  // Realtime sync while signed in with Lifetime: SSE stream for instant
  // laptop -> phone updates, a 60s poll as fallback (covers stream
  // failure, background suspension, and a backend without the stream
  // endpoint yet), and a pull on foreground. Cleanup on logout/paywall
  // closes the stream and stops the poll. Remote changes land via
  // applyRemoteTasks -> setTasks, which re-triggers the native
  // wallpaper/widget/screensaver effect above. Notes/countdowns/tags ride
  // the same stream (notes-updated / countdowns-updated / tags-updated,
  // ready stamps), the same 60s poll and the same foreground pull. A tag
  // rename/delete made elsewhere arrives as tags-updated plus the
  // server-cascaded tasks-updated, so local tasks need no cascade here.
  useEffect(() => {
    if (authState !== 'ready' || !isLifetime(user)) return;
    const token = tokenRef.current;
    if (!token) return;
    const stream = subscribeTasksStream({
      url: `${API_URL}/api/tasks/stream?token=${encodeURIComponent(token)}`,
      token,
      onUnauthorized: () => {
        void logout();
      },
      onEvent: (event) => {
        if (
          event.type !== 'ready' &&
          event.type !== 'tasks-updated' &&
          event.type !== 'notes-updated' &&
          event.type !== 'countdowns-updated' &&
          event.type !== 'tags-updated'
        ) {
          return;
        }
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        const stamp = parseStamp(data.updatedAt);
        // Our own change echoed back (same device or same connection):
        // just note the server stamp, never re-apply it.
        const ownOrigin =
          (typeof data.originDeviceId === 'string' &&
            data.originDeviceId === deviceIdRef.current) ||
          (typeof data.originConnectionId === 'string' &&
            data.originConnectionId === connectionIdRef.current);
        if (ownOrigin && event.type !== 'ready') {
          const stampRef =
            event.type === 'notes-updated'
              ? lastRemoteNotesUpdatedAtRef
              : event.type === 'countdowns-updated'
                ? lastRemoteCountdownsUpdatedAtRef
                : event.type === 'tags-updated'
                  ? lastRemoteTagsUpdatedAtRef
                  : lastRemoteUpdatedAtRef;
          if (stamp > stampRef.current) {
            stampRef.current = stamp;
            persistSyncMeta();
          }
          return;
        }
        debugSync('stream event', event.type, data.updatedAt);
        if (event.type === 'ready') {
          // Catch-up: pull tasks, plus notes/countdowns when their ready
          // stamps are newer than what we applied (or absent/unknown).
          void pullTasks(token, stamp);
          const notesStamp = parseStamp(data.notesUpdatedAt);
          if (!notesSyncReadyRef.current || notesStamp === 0 || notesStamp > lastRemoteNotesUpdatedAtRef.current) {
            void pullNotes(token, notesStamp);
          }
          const countdownsStamp = parseStamp(data.countdownsUpdatedAt);
          if (!countdownsSyncReadyRef.current || countdownsStamp === 0 || countdownsStamp > lastRemoteCountdownsUpdatedAtRef.current) {
            void pullCountdowns(token, countdownsStamp);
          }
          const tagsStamp = parseStamp(data.tagsUpdatedAt);
          if (!tagsSyncReadyRef.current || tagsStamp === 0 || tagsStamp > lastRemoteTagsUpdatedAtRef.current) {
            void pullTags(token, tagsStamp);
          }
          return;
        }
        if (
          event.type === 'notes-updated' ||
          event.type === 'countdowns-updated' ||
          event.type === 'tags-updated'
        ) {
          const payload =
            event.type === 'notes-updated'
              ? data.notes
              : event.type === 'countdowns-updated'
                ? data.countdowns
                : data.tags;
          if (Array.isArray(payload)) {
            // Apply the payload directly, like tasks below.
            if (event.type === 'notes-updated') {
              const remote = payload
                .map(normalizeNote)
                .filter((note: Note | null): note is Note => note !== null);
              applyRemoteCollection(notesSync(), remote, stamp);
              notesSyncReadyRef.current = true;
            } else if (event.type === 'countdowns-updated') {
              const remote = payload
                .map(normalizeCountdown)
                .filter((cd: Countdown | null): cd is Countdown => cd !== null);
              applyRemoteCollection(countdownsSync(), remote, stamp);
              countdownsSyncReadyRef.current = true;
            } else {
              const remote = payload
                .map(normalizeTagDef)
                .filter((tag: TagDef | null): tag is TagDef => tag !== null);
              applyRemoteCollection(tagsSync(), remote, stamp);
              tagsSyncReadyRef.current = true;
            }
            debugSync('stream applied', event.type);
          } else {
            // Payload-less event: pull canonical state.
            if (event.type === 'notes-updated') void pullNotes(token, stamp);
            else if (event.type === 'countdowns-updated') void pullCountdowns(token, stamp);
            else void pullTags(token, stamp);
          }
          return;
        }
        if (event.type === 'tasks-updated' && Array.isArray(data.tasks)) {
          // Apply the payload directly — an extra GET /api/tasks here was
          // adding a full round trip (seconds on a cold/slow API) before
          // wallpaper/screensaver could update.
          const remote = data.tasks
            .map(normalizeTask)
            .filter((task: Task | null): task is Task => task !== null);
          applyRemoteTasks(remote, stamp);
          syncReadyRef.current = true;
          debugSync('stream applied');
        } else {
          // Payload-less tasks event: pull canonical state.
          void pullTasks(token, stamp);
        }
      },
    });
    const poll = setInterval(() => {
      void pullTasks(token);
      void pullNotes(token);
      void pullCountdowns(token);
      void pullTags(token);
    }, 60_000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void pullTasks(token);
        void pullNotes(token);
        void pullCountdowns(token);
        void pullTags(token);
      } else if (state === 'background') {
        // Hand off to WorkManager before JS suspension: one pull now,
        // then the 15-min periodic worker keeps surfaces current.
        void requestBackgroundSync();
      }
    });
    return () => {
      stream.close();
      clearInterval(poll);
      appStateSub.remove();
    };
    // Helpers read refs; subscribe per session (authState/user), not per task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState, user]);

  const handleAuthResponse = async (
    status: number,
    data: unknown,
    fallback: string = t.signInFailed,
  ): Promise<boolean> => {
    const token = extractToken(data);
    if (status < 200 || status >= 300 || !token) {
      setAuthError(friendlyApiError(data, fallback));
      return false;
    }
    // Login responses may omit entitlement; /api/me is the source of truth.
    let nextUser = normalizeUser(data);
    try {
      const me = await apiFetch('/api/me', { token });
      if (me.status >= 200 && me.status < 300) nextUser = normalizeUser(me.data) ?? nextUser;
    } catch {
      // Keep the login response user; gate rechecks on refresh/restart.
    }
    setPassword('');
    setCode('');
    setDevCode(null);
    await enterSession(token, nextUser);
    return true;
  };

  /** Switch login sub-view, clearing transient secrets/messages. */
  const switchAuthView = (view: AuthView) => {
    setAuthView(view);
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    setCode('');
    setPassword('');
  };

  /**
   * Google/GitHub via the backend bounce: GET {API}/api/auth/<provider>/start
   * ?platform=mobile -> provider -> API callback -> yoloday://auth?token=…
   * (or ?error=…). The app never sees a client ID or secret.
   */
  const oauthLogin = async (provider: 'google' | 'github') => {
    setAuthError(null);
    setAuthInfo(null);
    setBusy(provider);
    try {
      const result = await WebBrowser.openAuthSessionAsync(
        `${API_URL}/api/auth/${provider}/start?platform=mobile`,
        AUTH_REDIRECT,
      );
      if (result.type === 'cancel' || result.type === 'dismiss') {
        setAuthInfo(t.oauthCancelled);
        return;
      }
      if (result.type !== 'success' || !result.url) {
        setAuthError(t.signInFailed);
        return;
      }
      const token = deepLinkParam(result.url, 'token');
      const error = deepLinkParam(result.url, 'error');
      if (!token) {
        if (error && error.toLowerCase() === 'access_denied') {
          setAuthInfo(t.oauthCancelled);
        } else {
          setAuthError(
            error && !/^[A-Z][A-Z0-9_]+$/.test(error) && !/^[a-z][a-z0-9_]+$/.test(error)
              ? error
              : t.signInFailed,
          );
        }
        return;
      }
      await handleAuthResponse(200, { token });
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  const signIn = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    if (!password) {
      setAuthError(t.enterPassword);
      return;
    }
    setBusy('signin');
    try {
      const { status, data } = await apiFetch('/api/auth/signin', {
        method: 'POST',
        body: { email: trimmed, password },
      });
      if (apiErrorCode(data) === 'PASSWORD_NOT_SET') {
        // Legacy code-only account: guide them to set a password.
        setAuthError(t.passwordNotSet);
        return;
      }
      await handleAuthResponse(status, data, t.invalidCredentials);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Create account step 1: name+email+password -> emailed 6-digit code. */
  const signUp = async (isResend = false) => {
    const trimmedName = authName.trim();
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    if (!trimmedName) {
      setAuthError(t.enterName);
      return;
    }
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    if (password.length < 8) {
      setAuthError(t.enterPassword);
      return;
    }
    setBusy('signup');
    try {
      const { status, data } = await apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { name: trimmedName, email: trimmed, password },
      });
      if (status < 200 || status >= 300) {
        setAuthError(friendlyApiError(data, t.signInFailed));
        return;
      }
      setAuthView('signup-code');
      if (isResend) setAuthInfo(t.codeSent);
      if (typeof data?.devCode === 'string' && data.devCode) {
        setDevCode(data.devCode);
        setCode(data.devCode);
      }
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Create account step 2: verify the emailed code -> session token. */
  const verifySignUp = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setAuthError(t.enterCode);
      return;
    }
    setBusy('verify-signup');
    try {
      const { status, data } = await apiFetch('/api/auth/signup/verify', {
        method: 'POST',
        body: { email: trimmed, code: code.trim() },
      });
      await handleAuthResponse(status, data);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Forgot password: email -> POST reset-link request -> sent screen. */
  const requestPasswordReset = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    setBusy('forgot');
    try {
      const { status, data } = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: trimmed },
      });
      if (status < 200 || status >= 300) {
        setAuthError(friendlyApiError(data, t.signInFailed));
        return;
      }
      // Generic success either way (no account enumeration): show the sent
      // screen on any 2xx, whatever the body says.
      setAuthView('forgot-sent');
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  const replaceDevice = async () => {
    const token = tokenRef.current;
    if (!token) return;
    setBusy('replace-device');
    setAuthError(null);
    try {
      const result = await registerDevice(token, true);
      if (result === 'unauthorized') {
        await logout();
        return;
      }
      if (result === 'limit') {
        setAuthError(t.signInFailed);
        return;
      }
      setAuth('ready');
      void pullTasks(token);
      void pullNotes(token);
      void pullCountdowns(token);
      void pullTags(token);
    } finally {
      setBusy(null);
    }
  };

  const flip = (key: keyof SettingsState) =>
    setSettings((v) => ({ ...v, [key]: !v[key] }));

  /**
   * The screensaver is ONE toggle. Android cannot enable/disable a
   * screensaver for the user, so flipping it either way opens the
   * system screen saver settings with the instruction for that
   * direction: select YoloDay (on) / turn it off or select None (off).
   * The stored toggle drives background-sync refresh; the DreamService
   * itself shows the day whenever Android has YoloDay selected, so
   * there is no "off in app" error state. In Expo Go the native module
   * is absent and the honest fallback message shows instead.
   */
  const toggleScreensaver = () => {
    const turningOn = !settings.screensaver;
    setSettings((v) => ({ ...v, screensaver: turningOn }));
    void (async () => {
      // ToastAndroid (not the in-app toast): it stays visible over the
      // system screen-saver settings this opens.
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          turningOn ? t.selectScreensaver : t.deselectScreensaver,
          ToastAndroid.LONG,
        );
      }
      const result = await openScreensaverSettings();
      if (!result.ok) {
        showToast(
          result.code === 'unavailable'
            ? t.nativeUnavailable
            : `${t.screensaverSettingsFailed}${result.error ? ` ${result.error}` : ''}`,
          'error',
        );
      }
    })();
  };

  const applyWallpaper = async (target: WallpaperTarget) => {
    if (nativeBusy !== null) return;
    if (!nativeAvailable) {
      showToast(t.nativeUnavailable, 'error');
      return;
    }
    setNativeBusy(target);
    try {
      const result = await setWallpaper(tasks, target, {
        dateLabel: formatDateLabel(lang),
        date: dateKey(),
        countdownLabel: lockCountdownLabel(countdowns, t, dateKey()),
        pinnedNote: lockPinnedNote(notes),
        tagColors: lockTagColors(tagDefs),
      });
      if (result.ok) showToast(t.wallpaperUpdated);
      else {
        showToast(
          `${t.wallpaperFailed}${result.error ? ` ${result.error}` : ''}`,
          'error',
        );
      }
    } finally {
      setNativeBusy(null);
    }
  };

  const updateTask = (id: string, patch: Partial<Task>) =>
    setTasks((v) =>
      v.map((task) =>
        task.id === id ? { ...task, ...patch, updatedAt: Date.now() } : task,
      ),
    );

  /** New tasks land on the selected date (today in the default Day view). */
  const add = () => {
    const title = draft.trim();
    if (!title) return;
    const now = Date.now();
    setTasks((v) => [
      {
        id: Crypto.randomUUID(),
        title,
        done: false,
        date: selectedDate,
        time: null,
        tags: [],
        createdAt: now,
        updatedAt: now,
      },
      ...v,
    ]);
    setDraft('');
  };

  const toggleTask = (id: string) => {
    const task = tasksRef.current.find((item) => item.id === id);
    if (task) updateTask(id, { done: !task.done });
  };

  const deleteTask = (id: string) => {
    setTasks((v) => v.filter((task) => task.id !== id));
    setDetailId(null);
    setMoveId(null);
  };

  /** Long-press move sheet / detail date chips: explicit date pick. */
  const moveTask = (id: string, date: string) => {
    updateTask(id, { date });
    setMoveId(null);
  };

  const openDetail = (task: Task) => {
    setDetailId(task.id);
    setDetailTitle(task.title);
    setDetailDate(task.date);
    setDetailTimeDraft(task.time ? formatTaskTime(task.time) : '');
    setDetailTags(task.tags);
    setTagDraft('');
  };

  const addDetailTag = () => {
    const tag = normalizeTagName(tagDraft);
    if (tag && !detailTags.includes(tag)) setDetailTags((v) => [...v, tag]);
    setTagDraft('');
  };

  const saveDetail = () => {
    if (!detailId) return;
    const title = detailTitle.trim();
    if (!title) return;
    const time = parseTimeInput(detailTimeDraft);
    if (time === undefined) {
      showToast(t.enterValidTime, 'error');
      return;
    }
    // A tag typed but not yet added with the Add button still counts.
    const pending = normalizeTagName(tagDraft);
    const finalTags =
      pending && !detailTags.includes(pending)
        ? [...detailTags, pending]
        : detailTags;
    // New typed tags join the registry (deterministic default color);
    // removing a chip above only ever removes it from this task.
    const registered = ensureTagDefs(finalTags);
    updateTask(detailId, { title, date: detailDate, time, tags: finalTags });
    // Registry first, task list behind it (see pushTagsThenTasks).
    if (registered) pushTagsThenTasks();
    setDetailId(null);
  };

  /** Date chips for moving: today (when relevant), tomorrow, next days. */
  const moveChips = (task: Task): { date: string; label: string }[] => {
    const chips: { date: string; label: string }[] = [];
    if (task.date !== todayKey) {
      chips.push({ date: todayKey, label: t.today });
    }
    chips.push({ date: addDaysKey(todayKey, 1), label: t.moveToTomorrow });
    for (let i = 2; i <= 6; i += 1) {
      const date = addDaysKey(todayKey, i);
      chips.push({ date, label: formatShortDay(lang, date) });
    }
    return chips;
  };

// --- Notes / countdowns editors (manual actions toast, bottom-right) ---

  const openNoteEditor = (note?: Note) => {
    setNoteEditor({ id: note?.id ?? null });
    setNoteTitle(note?.title ?? '');
    setNoteBody(note?.body ?? '');
    setNoteDate(note?.date ?? '');
    setNotePinned(note?.pinned ?? false);
  };

  const saveNote = () => {
    const title = noteTitle.trim();
    const body = noteBody.trim();
    if (!title && !body) {
      showToast(t.enterTitle, 'error');
      return;
    }
    const date = noteDate.trim();
    if (date && !isDateKey(date)) {
      showToast(t.enterValidDate, 'error');
      return;
    }
    const now = Date.now();
    touchNotes();
    if (noteEditor?.id) {
      const id = noteEditor.id;
      setNotes((v) =>
        sortNotes(
          v.map((note) =>
            note.id === id
              ? { ...note, title, body, date: date || null, pinned: notePinned, updatedAt: now }
              : note,
          ),
        ),
      );
    } else {
      setNotes((v) =>
        sortNotes([
          {
            id: Crypto.randomUUID(),
            title,
            body,
            date: date || null,
            pinned: notePinned,
            createdAt: now,
            updatedAt: now,
          },
          ...v,
        ]),
      );
    }
    setNoteEditor(null);
    showToast(t.noteSaved);
  };

  const deleteNote = (id: string) => {
    touchNotes();
    setNotes((v) => v.filter((note) => note.id !== id));
    setNoteEditor(null);
    showToast(t.noteDeleted);
  };

  const togglePinNote = (note: Note) => {
    touchNotes();
    setNotes((v) =>
      sortNotes(
        v.map((item) =>
          item.id === note.id
            ? { ...item, pinned: !item.pinned, updatedAt: Date.now() }
            : item,
        ),
      ),
    );
    showToast(note.pinned ? t.unpin : t.pinned);
  };

  const openCountdownEditor = (countdown?: Countdown) => {
    setCountdownEditor({ id: countdown?.id ?? null });
    setCountdownTitle(countdown?.title ?? '');
    setCountdownDate(countdown?.targetDate ?? addDaysKey(todayKey, 7));
  };

  const saveCountdown = () => {
    const title = countdownTitle.trim();
    if (!title) {
      showToast(t.enterTitle, 'error');
      return;
    }
    const targetDate = countdownDate.trim();
    if (!isDateKey(targetDate)) {
      showToast(t.enterValidDate, 'error');
      return;
    }
    const now = Date.now();
    touchCountdowns();
    if (countdownEditor?.id) {
      const id = countdownEditor.id;
      setCountdowns((v) =>
        sortCountdowns(
          v.map((cd) =>
            cd.id === id ? { ...cd, title, targetDate, updatedAt: now } : cd,
          ),
          todayKey,
        ),
      );
    } else {
      setCountdowns((v) =>
        sortCountdowns(
          [
            {
              id: Crypto.randomUUID(),
              title,
              targetDate,
              createdAt: now,
              updatedAt: now,
            },
            ...v,
          ],
          todayKey,
        ),
      );
    }
    setCountdownEditor(null);
    showToast(t.countdownSaved);
  };

  const deleteCountdown = (id: string) => {
    touchCountdowns();
    setCountdowns((v) => v.filter((cd) => cd.id !== id));
    setCountdownEditor(null);
    showToast(t.countdownDeleted);
  };

  // --- Custom tags (Tags screen + task detail) ---

  /** Set registry state and its ref together: gated pushes read the ref
   *  synchronously, before React re-renders and the persist effect runs. */
  const applyTagDefs = (next: TagDef[]) => {
    tagDefsRef.current = next;
    setTagDefs(next);
  };
  const applyTasks = (next: Task[]) => {
    tasksRef.current = next;
    setTasks(next);
  };

  /**
   * Register any of `names` missing from the registry with their
   * deterministic default color. Returns true when the registry changed.
   */
  const ensureTagDefs = (names: string[]): boolean => {
    const missing = names.filter(
      (name) => !tagDefsRef.current.some((def) => def.name === name),
    );
    if (missing.length === 0) return false;
    const now = Date.now();
    touchTags();
    applyTagDefs(
      sortTagDefs([
        ...tagDefsRef.current,
        ...missing.map((name) => ({
          id: Crypto.randomUUID(),
          name,
          color: defaultTagColorKey(name),
          createdAt: now,
          updatedAt: now,
        })),
      ]),
    );
    return true;
  };

  const openTagEditor = (def?: TagDef) => {
    setTagEditor({ id: def?.id ?? null });
    setTagNameDraft(def?.name ?? '');
    setTagColorDraft(def?.color ?? 'yellow');
  };

  const saveTag = () => {
    const name = normalizeTagName(tagNameDraft);
    if (!name) {
      showToast(t.enterTagName, 'error');
      return;
    }
    const editingId = tagEditor?.id ?? null;
    // Duplicate registry names are prevented. Creating a name that only
    // exists as an orphan on tasks is allowed — it adopts/registers it.
    if (tagDefsRef.current.some((def) => def.name === name && def.id !== editingId)) {
      showToast(t.tagExists, 'error');
      return;
    }
    const now = Date.now();
    if (editingId) {
      const prev = tagDefsRef.current.find((def) => def.id === editingId);
      if (!prev) {
        setTagEditor(null);
        return;
      }
      const renamed = prev.name !== name;
      // Renaming onto an orphan task tag would silently merge two tags.
      if (renamed && tasksRef.current.some((task) => task.tags.includes(name))) {
        showToast(t.tagExists, 'error');
        return;
      }
      touchTags();
      applyTagDefs(
        sortTagDefs(
          tagDefsRef.current.map((def) =>
            def.id === editingId
              ? { ...def, name, color: tagColorDraft, updatedAt: now }
              : def,
          ),
        ),
      );
      if (renamed) {
        // Cascade into local tasks immediately (the server does the same
        // and broadcasts it; this keeps the UI correct offline). Seed
        // tasks keep updatedAt 0 so they are never pushed as real tasks.
        applyTasks(
          tasksRef.current.map((task) =>
            task.tags.includes(prev.name)
              ? {
                  ...task,
                  tags: normalizeTags(
                    task.tags.map((tag) => (tag === prev.name ? name : tag)),
                  ),
                  updatedAt: task.updatedAt > 0 ? now : 0,
                }
              : task,
          ),
        );
        if (tagFilter === prev.name) setTagFilter(name);
        pushTagsThenTasks();
      }
    } else {
      touchTags();
      applyTagDefs(
        sortTagDefs([
          ...tagDefsRef.current,
          {
            id: Crypto.randomUUID(),
            name,
            color: tagColorDraft,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      );
    }
    setTagEditor(null);
    showToast(t.tagSaved);
  };

  const deleteTag = (def: TagDef) => {
    const count = tasksRef.current.filter((task) =>
      task.tags.includes(def.name),
    ).length;
    // Close the editor first: two stacked Modals don't reliably show.
    setTagEditor(null);
    setConfirmDialog({
      title: t.deleteTagTitle.replace('{name}', def.name),
      body:
        count === 0
          ? t.deleteTagBodyNone
          : count === 1
            ? t.deleteTagBodyOne
            : t.deleteTagBody.replace('{count}', String(count)),
      confirmLabel: t.deleteTag,
      onConfirm: () => {
        const now = Date.now();
        touchTags();
        applyTagDefs(tagDefsRef.current.filter((item) => item.id !== def.id));
        // Remove from local tasks now; server cascade is the backstop
        // for other devices. Registry pushes before the task list.
        applyTasks(
          tasksRef.current.map((task) =>
            task.tags.includes(def.name)
              ? {
                  ...task,
                  tags: task.tags.filter((tag) => tag !== def.name),
                  updatedAt: task.updatedAt > 0 ? now : 0,
                }
              : task,
          ),
        );
        if (tagFilter === def.name) setTagFilter(null);
        pushTagsThenTasks();
        showToast(t.tagDeleted);
      },
    });
  };

  /** Quick date chips for the editors; the text field takes any date. */
  const editorDateChips = (offsets: number[]): { date: string; label: string }[] =>
    offsets.map((offset) => {
      const date = addDaysKey(todayKey, offset);
      return {
        date,
        label:
          offset === 0
            ? t.today
            : offset === 1
              ? t.tomorrow
              : formatShortDay(lang, date),
      };
    });

  const shiftPeriod = (dir: 1 | -1) => {
    if (viewMode === 'day') setSelectedDate((v) => addDaysKey(v, dir));
    else setSelectedDate((v) => addDaysKey(v, dir * 7));
  };

  const shiftMonth = (dir: 1 | -1) => {
    setSelectedDate((v) => {
      const d = parseDateKey(v);
      const day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, lastDay));
      return dateKey(d);
    });
  };

  const openDay = (date: string) => {
    setSelectedDate(date);
    setViewMode('day');
    setPage('today');
  };

  /** Profile page: edit display name, saved via PUT /api/me. */
  const saveName = async () => {
    const token = tokenRef.current;
    const trimmed = nameDraft.trim();
    if (!token || profileBusy) return;
    if (!trimmed) {
      showToast(t.enterName, 'error');
      return;
    }
    setProfileBusy(true);
    try {
      const { status, data } = await apiFetch('/api/me', {
        method: 'PUT',
        token,
        body: { name: trimmed },
      });
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.nameSaveFailed), 'error');
        return;
      }
      const fresh = normalizeUser(data);
      const previous = userRef.current;
      await persistAuth(token, {
        ...previous,
        ...fresh,
        name: fresh?.name ?? trimmed,
        email: fresh?.email ?? previous?.email,
        avatarUrl: fresh?.avatarUrl ?? previous?.avatarUrl,
        // A partial PUT response must not drop the Lifetime entitlement.
        entitlement: fresh?.entitlement?.lifetime
          ? fresh.entitlement
          : previous?.entitlement,
      });
      showToast(t.nameSaved);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setProfileBusy(false);
    }
  };

  const loadDevices = async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const { status, data } = await apiFetch('/api/devices', { token });
      if (tokenRef.current !== token) return;
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        setDevicesError(friendlyApiError(data, t.devicesLoadFailed));
        return;
      }
      setDevicesError(null);
      setDevices(normalizeDevices(data));
    } catch {
      if (tokenRef.current === token) setDevicesError(networkError);
    }
  };

  /** Friendly device label: registration names are often just the OS. */
  const deviceLabel = (device: ConnectedDevice): string => {
    const raw = device.name.trim();
    if (!raw || /^(android|ios)$/i.test(raw)) return t.mobileDevice;
    if (/^(linux|windows|macos|darwin)$/i.test(raw)) return t.desktopDevice;
    return raw;
  };

  const isCurrentDevice = (device: ConnectedDevice): boolean =>
    device.current === true || device.id === deviceIdRef.current;

  const disconnectDevice = (device: ConnectedDevice) => {
    const current = isCurrentDevice(device);
    // Always confirm; disconnecting this phone also logs it out.
    setConfirmDialog({
      title: t.disconnectDeviceTitle.replace('{name}', deviceLabel(device)),
      body: current ? t.disconnectCurrentBody : t.disconnectDeviceBody,
      confirmLabel: t.disconnectDevice,
      onConfirm: () => {
        void (async () => {
          const token = tokenRef.current;
          if (!token || devicesBusy) return;
          setDevicesBusy(device.id);
          try {
            const { status, data } = await apiFetch(
              `/api/devices/${encodeURIComponent(device.id)}`,
              { method: 'DELETE', token },
            );
            if (status === 401) {
              await logout();
              return;
            }
            if (status < 200 || status >= 300) {
              showToast(friendlyApiError(data, t.deviceDisconnectFailed), 'error');
              return;
            }
            const remaining = normalizeDevices(data);
            setDevices(
              remaining.length > 0 || Array.isArray(data?.devices)
                ? remaining
                : (devices ?? []).filter((item) => item.id !== device.id),
            );
            showToast(t.deviceDisconnected);
            if (current) await logout();
          } catch {
            showToast(networkError, 'error');
          } finally {
            setDevicesBusy(null);
          }
        })();
      },
    });
  };

  const loadIntegrations = async (): Promise<IntegrationState[] | null> => {
    const token = tokenRef.current;
    if (!token) return null;
    try {
      const { status, data } = await apiFetch('/api/integrations', { token });
      if (tokenRef.current !== token) return null;
      if (status === 401) {
        await logout();
        return null;
      }
      if (isNotConfigured(status, data)) {
        setIntegrationsUnavailable(true);
        setIntegrationsError(t.integrationsUnavailable);
        return null;
      }
      if (status < 200 || status >= 300) {
        setIntegrationsError(friendlyApiError(data, t.syncFailed));
        return null;
      }
      setIntegrationsUnavailable(false);
      setIntegrationsError(null);
      const merged = mergeIntegrations(integrationsRef.current, data);
      integrationsRef.current = merged;
      setIntegrations(merged);
      if (merged.find((i) => i.key === 'notion')?.connected) {
        void loadNotionDatabases(token);
      }
      return merged;
    } catch {
      setIntegrationsError(networkError);
      return null;
    }
  };


  // Server may report when the webhook last added a task; shown only when
  // it actually sends a valid timestamp.
  const webhookLastUsedOf = (value: unknown): string | null => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    const raw = [obj.lastUsedAt, obj.lastUsed, obj.last_used_at].find(
      (v): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
    );
    return raw ?? null;
  };

  const loadWebhook = async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const { status, data } = await apiFetch('/api/webhook', { token });
      if (tokenRef.current !== token) return;
      if (status >= 200 && status < 300 && data?.webhook) {
        setWebhook({
          enabled: data.webhook.enabled === true,
          tokenHint: data.webhook.tokenHint ?? null,
          lastUsedAt: webhookLastUsedOf(data.webhook),
        });
      } else {
        setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
      }
    } catch {
      setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
    }
  };

  const createWebhook = async () => {
    const token = tokenRef.current;
    if (!token || webhookBusy) return;
    setWebhookBusy(true);
    try {
      const { status, data } = await apiFetch('/api/webhook', { method: 'POST', body: {}, token });
      if (status < 200 || status >= 300 || typeof data?.url !== 'string') {
        showToast(friendlyApiError(data, t.webhookFailed), 'error');
        return;
      }
      setWebhookUrl(data.url);
      setWebhook({
        enabled: true,
        tokenHint: data.webhook?.tokenHint ?? null,
        lastUsedAt: webhookLastUsedOf(data.webhook),
      });
      setWebhookExpanded(true);
      showToast(data.rotated ? t.webhookRotated : t.webhookCreated);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setWebhookBusy(false);
    }
  };

  const revokeWebhook = async () => {
    const token = tokenRef.current;
    if (!token || webhookBusy) return;
    setWebhookBusy(true);
    try {
      const { status, data } = await apiFetch('/api/webhook', { method: 'DELETE', token });
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.webhookFailed), 'error');
        return;
      }
      setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
      setWebhookUrl('');
      setWebhookDevExpanded(false);
      showToast(t.webhookRevoked);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setWebhookBusy(false);
    }
  };

  // Rotate/revoke break any app already using the URL, so confirm first.
  const confirmRotateWebhook = () => {
    setConfirmDialog({
      title: t.webhookRotateTitle,
      body: t.webhookRotateBody,
      confirmLabel: t.webhookRotate,
      onConfirm: () => void createWebhook(),
    });
  };

  const confirmRevokeWebhook = () => {
    setConfirmDialog({
      title: t.webhookRevokeTitle,
      body: t.webhookRevokeBody,
      confirmLabel: t.webhookRevoke,
      onConfirm: () => void revokeWebhook(),
    });
  };

  const shareWebhookText = async (text: string) => {
    try {
      await Share.share({ message: text });
    } catch {
      // Share sheet dismissed — nothing to do.
    }
  };

  /**
   * Connect: POST returns {authUrl}; open it in the browser and poll
   * status until the provider reports connected (or ~2 minutes pass).
   * Imported items arrive as tasks, so a connect/sync also pulls tasks.
   */
  const connectIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    const pollId = ++connectPollRef.current;
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/connect`,
        { method: 'POST', token, body: {} },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (isNotConfigured(status, data)) {
        setIntegrations((v) =>
          v.map((i) => (i.key === item.key ? { ...i, configured: false } : i)),
        );
        showToast(`${item.label}: ${t.notConfigured}.`, 'error');
        return;
      }
      const authUrl = [data?.authUrl, data?.url, data?.authorizationUrl].find(
        (value): value is string => typeof value === 'string' && value.length > 0,
      );
      if (status < 200 || status >= 300 || !authUrl) {
        showToast(friendlyApiError(data, t.connectFailed), 'error');
        return;
      }
      showToast(t.connectingHint);
      // Poll while the browser is open; the OAuth callback lands server-side.
      void (async () => {
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (connectPollRef.current !== pollId || tokenRef.current !== token) return;
          const merged = await loadIntegrations();
          const now = merged?.find((i) => i.key === item.key);
          if (now?.connected && !now.needsReconnect) {
            showToast(`${item.label}: ${t.connected}.`);
            void pullTasks(token);
            void pullTags(token);
            return;
          }
        }
      })();
      await WebBrowser.openBrowserAsync(authUrl).catch(() => {
        showToast(t.couldNotOpen.replace('{url}', authUrl), 'error');
      });
      const merged = await loadIntegrations();
      const now = merged?.find((i) => i.key === item.key);
      if (now?.connected && !now.needsReconnect) {
        showToast(`${item.label}: ${t.connected}.`);
        void pullTasks(token);
        void pullTags(token);
      }
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  const linkSlack = async () => {
    const token = tokenRef.current;
    if (!token || integrationsBusy || !slackLinkCode.trim()) return;
    setIntegrationsBusy('slack');
    try {
      const { status, data } = await apiFetch('/api/slack/link', {
        method: 'POST', token, body: { code: slackLinkCode.trim() },
      });
      if (status === 401) { await logout(); return; }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.slackLinkFailed), 'error');
        return;
      }
      setSlackLinkCode('');
      showToast(t.slackLinked);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };


  const loadNotionDatabases = async (token: string) => {
    try {
      const { status, data } = await apiFetch('/api/integrations/notion/databases', { token });
      if (tokenRef.current !== token) return;
      if (status >= 200 && status < 300 && Array.isArray(data?.databases)) {
        setNotionDatabases(
          data.databases
            .filter((d: any) => d && typeof d.id === 'string')
            .map((d: any) => ({ id: d.id, name: typeof d.name === 'string' && d.name ? d.name : 'Untitled database' })),
        );
      } else if (status !== 409) {
        setNotionDatabases([]);
      }
    } catch {
      setNotionDatabases([]);
    }
  };

  const selectNotionDatabase = async (database: NotionDatabaseOption) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy('notion');
    try {
      const { status, data } = await apiFetch('/api/integrations/notion/database', {
        method: 'PUT', token, body: { databaseId: database.id },
      });
      if (status === 401) { await logout(); return; }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.notionDatabaseFailed), 'error');
        return;
      }
      showToast(t.notionDatabaseSet);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
      return;
    } finally {
      setIntegrationsBusy(null);
    }
    const notion = integrationsRef.current.find((i) => i.key === 'notion');
    if (notion) await syncIntegration(notion);
  };

  const disconnectIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    connectPollRef.current += 1;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}`,
        { method: 'DELETE', token },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.disconnectFailed), 'error');
        return;
      }
      if (item.key === 'notion') setNotionDatabases(null);
      setIntegrations((v) =>
        v.map((i) =>
          i.key === item.key
            ? { ...i, connected: false, needsReconnect: false, lastError: undefined, account: undefined, notionDatabaseId: undefined, notionDatabaseName: undefined }
            : i,
        ),
      );
      showToast(`${item.label}: ${t.disconnected}`);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  // Manual "Sync now" only — background/job sync never reaches here and
  // stays silent. Result (or failure) is a bottom-right toast.
  const syncIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/sync`,
        { method: 'POST', token, body: {} },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (isNotConfigured(status, data)) {
        setIntegrations((v) =>
          v.map((i) => (i.key === item.key ? { ...i, configured: false } : i)),
        );
        showToast(`${item.label}: ${t.notConfigured}.`, 'error');
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(
          `${item.label}: ${friendlyApiError(data, t.syncFailed)}`,
          'error',
        );
        return;
      }
      const imported = [data?.imported, data?.count, data?.synced, data?.tasksImported].find(
        (value): value is number => typeof value === 'number',
      );
      showToast(
        imported != null
          ? t.syncedTasks
              .replace('{label}', item.label)
              .replace('{count}', String(imported))
          : typeof data?.message === 'string' && data.message
            ? data.message
            : t.syncedLabel.replace('{label}', item.label),
      );
      await loadIntegrations();
      void pullTasks(token);
      void pullTags(token);
    } catch {
      showToast(`${item.label}: ${networkError}`, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  /** Open an app's detail sub-screen, seeding its text-option drafts. */
  const openIntegrationDetail = (item: IntegrationState) => {
    setJiraProjectFilterDraft(item.options.projectFilter ?? '');
    setSlackDefaultTagDraft(item.options.defaultTag ?? 'slack');
    setIntegrationDetailKey(item.key);
  };

  /**
   * Auto-save one options change: optimistic local update, then
   * PUT /api/integrations/:provider/options {options: partial}. The
   * response's options/integration (when sent) replace the optimistic
   * values; on failure the previous options are restored. Toast either way.
   */
  const saveIntegrationOptions = async (
    item: IntegrationState,
    partial: IntegrationOptions,
  ) => {
    const token = tokenRef.current;
    if (!token || optionsBusy) return;
    const previous =
      integrationsRef.current.find((i) => i.key === item.key)?.options ?? item.options;
    // No-op (e.g. blur right after submit, or tapping the selected chip).
    const entries = Object.entries(partial) as [keyof IntegrationOptions, unknown][];
    if (entries.every(([key, value]) => previous[key] === value)) return;
    const optimistic = { ...previous, ...partial };
    const applyOptions = (options: IntegrationOptions) => {
      setIntegrations((v) =>
        v.map((i) => (i.key === item.key ? { ...i, options } : i)),
      );
      integrationsRef.current = integrationsRef.current.map((i) =>
        i.key === item.key ? { ...i, options } : i,
      );
    };
    applyOptions(optimistic);
    setOptionsBusy(item.key);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/options`,
        { method: 'PUT', token, body: { options: partial } },
      );
      if (tokenRef.current !== token) return;
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        applyOptions(previous);
        showToast(friendlyApiError(data, t.optionsSaveFailed), 'error');
        return;
      }
      if (data?.integration && typeof data.integration === 'object') {
        const merged = mergeIntegrations(integrationsRef.current, data);
        integrationsRef.current = merged;
        setIntegrations(merged);
      } else if (data?.options && typeof data.options === 'object') {
        applyOptions(normalizeIntegrationOptions(item.key, data.options));
      }
      showToast(t.optionsSaved);
    } catch {
      if (tokenRef.current === token) {
        applyOptions(previous);
        showToast(networkError, 'error');
      }
    } finally {
      setOptionsBusy(null);
    }
  };

  const selectedTasks = sortDayTasks(tasks.filter((task) => task.date === selectedDate));
  const todayTasks = sortDayTasks(tasks.filter((task) => task.date === todayKey));
  // Lock preview mirrors the wallpaper: today's tasks, done included
  // (ticked stay visible, dimmed), capped so the card fits the lock
  // screen; the "+N more" line counts only today's hidden tasks.
  const lockPreviewTasks = [...todayTasks].sort(compareTaskTime).slice(0, 8);
  const lockPreviewHidden = todayTasks.length - lockPreviewTasks.length;
  const done = selectedTasks.filter((task) => task.done).length;
  const today = formatDateLabel(lang);
  const sortedNotes = sortNotes(notes);
  const sortedCountdowns = sortCountdowns(countdowns, todayKey);
  const previewCountdownLabel = lockCountdownLabel(countdowns, t, todayKey);
  const previewPinnedNote = lockPinnedNote(notes);
  const integrationDetail = integrationDetailKey
    ? integrations.find((i) => i.key === integrationDetailKey)
    : undefined;
  const detailTask = detailId ? tasks.find((task) => task.id === detailId) : undefined;
  /** Parsed detail time entry: 'HH:mm', null = all-day, undefined = invalid. */
  const parsedDetailTime = parseTimeInput(detailTimeDraft);
  const moveTaskItem = moveId ? tasks.find((task) => task.id === moveId) : undefined;
  const sortedTagDefs = sortTagDefs(tagDefs);
  // Task count per tag name, across all tasks (filter row + Tags screen).
  const tagCounts = new Map<string, number>();
  const tagDoneCounts = new Map<string, number>();
  for (const task of tasks) {
    for (const tag of task.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      if (task.done) tagDoneCounts.set(tag, (tagDoneCounts.get(tag) ?? 0) + 1);
    }
  }
  const allDoneCount = tasks.filter((task) => task.done).length;
  // Filter options: registry tags plus orphan task tags, alphabetical.
  const filterTagNames = [
    ...new Set([...sortedTagDefs.map((def) => def.name), ...tagCounts.keys()]),
  ].sort((a, b) => a.localeCompare(b));
  const matchesTagFilter = (task: Task) =>
    !tagFilter || task.tags.includes(tagFilter);
  const visibleSelectedTasks = selectedTasks.filter(matchesTagFilter);
  const visibleDone = visibleSelectedTasks.filter((task) => task.done).length;
  // A filter whose tag vanished (deleted/renamed on another device, and
  // no task carries it anymore) clears instead of showing an empty list
  // with no filter row to undo it.
  const tagFilterValid = !tagFilter || filterTagNames.includes(tagFilter);
  useEffect(() => {
    if (!tagFilterValid) setTagFilter(null);
  }, [tagFilterValid]);

  /**
   * Tap a tag on the Tags screen: land on the Day list filtered by it,
   * on the nearest day that actually has such a task (today if any,
   * else the next upcoming, else the most recent past) so the filtered
   * list is never empty when the tag has tasks.
   */
  const openTagTasks = (name: string) => {
    const dates = tasks
      .filter((task) => task.tags.includes(name))
      .map((task) => task.date)
      .sort();
    const target =
      dates.find((date) => date >= todayKey) ?? dates[dates.length - 1];
    if (target) setSelectedDate(target);
    setViewMode('day');
    setTagFilter(name);
    setPage('today');
  };

  /** One task row: checkbox ticks, row tap edits, long-press moves.
   *  A time chip (when timed) and up to 2 tag chips sit inline beside
   *  the title on the same line (+N opens the detail); the title
   *  truncates first, then chip labels. Tapping a tag chip filters. */
  const renderTaskRow = (task: Task, i: number) => (
    <Pressable
      key={task.id}
      onPress={() => openDetail(task)}
      onLongPress={() => setMoveId(task.id)}
      delayLongPress={350}
      accessibilityLabel={task.title}
      style={({ pressed }) => [
        styles.task,
        i > 0 && styles.taskDivider,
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
              {task.tags.slice(0, 2).map((tag) => {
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
                      {tag}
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

  if (authState !== 'ready') {
    const authMessages = (
      <>
        {authError ? <Text style={styles.authError}>{authError}</Text> : null}
        {authInfo ? <Text style={styles.authInfo}>{authInfo}</Text> : null}
        {devCode ? (
          <Text style={styles.authInfo}>
            {t.devCode}: {devCode}
          </Text>
        ) : null}
      </>
    );
    // Shared by the sign-in and create-account screens, below the divider.
    // Text-only provider buttons — no letter badges/icons.
    const dividerAndProviders = (
      <>
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>{t.or}</Text>
          <View style={styles.dividerLine} />
        </View>
        <Pressable
          onPress={() => void oauthLogin('google')}
          disabled={busy !== null}
          style={({ pressed }) => [
            styles.oauthBtn,
            (pressed || busy !== null) && styles.pressed,
          ]}
        >
          <Text style={styles.oauthBtnText}>
            {busy === 'google' ? t.pleaseWait : t.continueGoogle}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => void oauthLogin('github')}
          disabled={busy !== null}
          style={({ pressed }) => [
            styles.oauthBtn,
            (pressed || busy !== null) && styles.pressed,
          ]}
        >
          <Text style={styles.oauthBtnText}>
            {busy === 'github' ? t.pleaseWait : t.continueGitHub}
          </Text>
        </Pressable>
      </>
    );
    return (
      <View style={styles.screen}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
          <Pressable
            onPress={() => setLang(lang === 'en' ? 'hi' : 'en')}
            style={styles.langToggle}
            hitSlop={8}
            accessibilityLabel={t.language}
          >
            <Text style={styles.langToggleText}>{lang === 'en' ? 'हिन्दी' : 'English'}</Text>
          </Pressable>
          <Image
            source={require('./assets/duck-peek3.png')}
            style={styles.authDuck}
            resizeMode="contain"
            accessibilityLabel="YoloDay"
          />
          <Text style={styles.authTitle}>YoloDay</Text>

          {authState === 'loading' && (
            <View style={styles.authLoading}>
              <ActivityIndicator color={c.yellow} />
              <Text style={styles.authTagline}>{t.checking}</Text>
            </View>
          )}

          {authState === 'login' && (
            <>
              <View style={styles.authCard}>
                {authView === 'signin' && (
                  <>
                    <Text style={styles.authHeading}>{t.signIn}</Text>
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t.email}
                      placeholderTextColor={c.faint}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      returnKeyType="next"
                      style={styles.authInput}
                    />
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t.password}
                      placeholderTextColor={c.faint}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="current-password"
                      returnKeyType="done"
                      onSubmitEditing={() => void signIn()}
                      style={styles.authInput}
                    />
                    <Pressable
                      onPress={() => void signIn()}
                      disabled={busy !== null}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        (pressed || busy !== null) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {busy === 'signin' ? t.pleaseWait : t.signIn}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => switchAuthView('forgot')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.forgotPassword}</Text>
                    </Pressable>
                    {dividerAndProviders}
                    <Pressable
                      onPress={() => switchAuthView('create')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.createAccount}</Text>
                    </Pressable>
                  </>
                )}

                {authView === 'create' && (
                  <>
                    <Text style={styles.authHeading}>{t.createAccount}</Text>
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={authName}
                      onChangeText={setAuthName}
                      placeholder={t.name}
                      placeholderTextColor={c.faint}
                      autoCapitalize="words"
                      autoComplete="name"
                      returnKeyType="next"
                      style={styles.authInput}
                    />
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t.email}
                      placeholderTextColor={c.faint}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      returnKeyType="next"
                      style={styles.authInput}
                    />
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t.passwordCreate}
                      placeholderTextColor={c.faint}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="new-password"
                      returnKeyType="done"
                      onSubmitEditing={() => void signUp()}
                      style={styles.authInput}
                    />
                    <Pressable
                      onPress={() => void signUp()}
                      disabled={busy !== null}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        (pressed || busy !== null) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {busy === 'signup' ? t.pleaseWait : t.createAccount}
                      </Text>
                    </Pressable>
                    {dividerAndProviders}
                    <Pressable
                      onPress={() => switchAuthView('signin')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.signIn}</Text>
                    </Pressable>
                  </>
                )}

                {authView === 'signup-code' && (
                  <>
                    <Text style={styles.authHeading}>{t.checkEmail}</Text>
                    <Text style={styles.authSubtext}>
                      {t.codeSentTo.replace('{email}', email.trim().toLowerCase())}
                    </Text>
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={code}
                      onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
                      placeholder={t.code}
                      placeholderTextColor={c.faint}
                      keyboardType="number-pad"
                      autoComplete="one-time-code"
                      maxLength={6}
                      returnKeyType="done"
                      onSubmitEditing={() => void verifySignUp()}
                      style={[styles.authInput, styles.codeInput]}
                    />
                    <Pressable
                      onPress={() => void verifySignUp()}
                      disabled={busy !== null}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        (pressed || busy !== null) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {busy === 'verify-signup' ? t.pleaseWait : t.verify}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void signUp(true)}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>
                        {busy === 'signup' ? t.pleaseWait : t.resendCode}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => switchAuthView('create')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.back}</Text>
                    </Pressable>
                  </>
                )}

                {authView === 'forgot' && (
                  <>
                    <Text style={styles.authHeading}>{t.resetTitle}</Text>
                    <TextInput
                      keyboardAppearance="dark"
                      selectionColor={c.yellow}
                      cursorColor={c.yellow}
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t.email}
                      placeholderTextColor={c.faint}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="email"
                      returnKeyType="done"
                      onSubmitEditing={() => void requestPasswordReset()}
                      style={styles.authInput}
                    />
                    <Pressable
                      onPress={() => void requestPasswordReset()}
                      disabled={busy !== null}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        (pressed || busy !== null) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {busy === 'forgot' ? t.pleaseWait : t.sendResetLink}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => switchAuthView('signin')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.backToSignIn}</Text>
                    </Pressable>
                  </>
                )}

                {authView === 'forgot-sent' && (
                  <>
                    <Text style={styles.authHeading}>{t.checkEmail}</Text>
                    <Text style={styles.authSubtext}>{t.resetLinkSent}</Text>
                    <Pressable
                      onPress={() => switchAuthView('signin')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.backToSignIn}</Text>
                    </Pressable>
                  </>
                )}

                {authMessages}
                <Text style={styles.authSubtext}>{t.priceNote}</Text>
              </View>
            </>
          )}

          {authState === 'paywall' && (
            <View style={styles.authCard}>
              <Text style={styles.paywallTitle}>{t.paywallTitle}</Text>
              <View style={styles.priceRow}>
                <Text style={styles.paywallPrice}>₹99</Text>
                <Text style={styles.paywallOnce}>{t.paywallOnce}</Text>
              </View>
              <View style={styles.benefits}>
                {t.paywallBenefits.map((benefit) => (
                  <View key={benefit} style={styles.benefitRow}>
                    <View style={styles.benefitCheck}>
                      <Text style={styles.benefitCheckText}>✓</Text>
                    </View>
                    <Text style={styles.benefitText}>{benefit}</Text>
                  </View>
                ))}
              </View>
              <Text style={styles.paywallBody}>{t.paywallBody}</Text>
              {user?.email ? <Text style={styles.authInfo}>{user.email}</Text> : null}
              <Pressable
                onPress={() => {
                  Linking.openURL(`${WEB_URL}/pricing`).catch(() =>
                    setAuthError(t.couldNotOpen.replace('{url}', `${WEB_URL}/pricing`)),
                  );
                }}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t.getLifetime}</Text>
              </Pressable>
              <Pressable
                onPress={() => void refreshMe(true)}
                disabled={busy !== null}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  (pressed || busy !== null) && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>
                  {busy === 'refresh' ? t.pleaseWait : t.paidRefresh}
                </Text>
              </Pressable>
              {authMessages}
              <Pressable onPress={() => void logout()} hitSlop={8} style={styles.logoutLink}>
                <Text style={styles.logoutLinkText}>{t.logout}</Text>
              </Pressable>
            </View>
          )}

          {authState === 'device-limit' && (
            <>
              <Text style={styles.authTagline}>{t.deviceLimitTitle}</Text>
              <Text style={styles.paywallBody}>{t.deviceLimitBody}</Text>
              {user?.email ? <Text style={styles.authInfo}>{user.email}</Text> : null}
              <View style={styles.authCard}>
                <Pressable
                  onPress={() => void replaceDevice()}
                  disabled={busy !== null}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    (pressed || busy !== null) && styles.pressed,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>
                    {busy === 'replace-device' ? t.pleaseWait : t.replaceDevice}
                  </Text>
                </Pressable>
                {authMessages}
              </View>
              <Pressable onPress={() => void logout()} hitSlop={8} style={styles.logoutLink}>
                <Text style={styles.logoutLinkText}>{t.logout}</Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </View>
    );
  }

  // --- Integrations grid + detail (Settings) -------------------------------
  const integrationStatusOf = (item: IntegrationState) => {
    const notConfigured = item.configured === false || integrationsUnavailable;
    if (item.needsReconnect) {
      return { notConfigured, label: t.needsReconnect, dotStyle: styles.statusDotAmber };
    }
    if (item.connected) {
      return { notConfigured, label: t.connected, dotStyle: styles.statusDotGreen };
    }
    if (notConfigured) {
      return { notConfigured, label: t.notConfigured, dotStyle: styles.statusDotGray };
    }
    return { notConfigured, label: t.notConnected, dotStyle: styles.statusDotGray };
  };

  const renderIntegrationMark = (item: IntegrationState, large?: boolean) => (
    <IntegrationBrandIcon providerKey={item.key} size={large ? 48 : 36} />
  );

  const renderIntegrationCard = (item: IntegrationState) => {
    const status = integrationStatusOf(item);
    return (
      <Pressable
        key={item.key}
        onPress={() => openIntegrationDetail(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.label}, ${status.label}`}
        style={({ pressed }) => [styles.integrationCard, pressed && styles.cardPressed]}
      >
        <View style={styles.integrationCardTop}>
          {renderIntegrationMark(item)}
          <Text style={styles.chevron}>›</Text>
        </View>
        <Text style={styles.integrationCardName} numberOfLines={2}>
          {item.label}
        </Text>
        <View style={styles.integrationStatusRow}>
          <View style={[styles.statusDot, status.dotStyle]} />
          <Text style={styles.integrationCardStatus} numberOfLines={1}>
            {status.label}
          </Text>
        </View>
      </Pressable>
    );
  };

  const renderOptionToggle = (
    label: string,
    on: boolean,
    onToggle: () => void,
    last?: boolean,
  ) => (
    <View style={[styles.integrationOptionRow, !last && styles.rowDivider]}>
      <Text style={styles.rowTitle}>{label}</Text>
      <Toggle
        styles={styles}
        on={on}
        disabled={optionsBusy !== null}
        onPress={onToggle}
      />
    </View>
  );

  const renderOptionChip = (
    key: string,
    label: string,
    selected: boolean,
    onPress: () => void,
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={optionsBusy !== null}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled: optionsBusy !== null }}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        (pressed || optionsBusy !== null) && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );

  const renderIntegrationOptions = (item: IntegrationState) => {
    const o: IntegrationOptions = {
      ...defaultIntegrationOptions(item.key),
      ...item.options,
    };
    const save = (partial: IntegrationOptions) =>
      void saveIntegrationOptions(item, partial);
    if (item.key === 'jira') {
      const saveProjectFilter = () => {
        const normalized = [
          ...new Set(
            jiraProjectFilterDraft
              .split(',')
              .map((value) => value.trim().toUpperCase())
              .filter(Boolean),
          ),
        ].join(', ');
        setJiraProjectFilterDraft(normalized);
        save({ projectFilter: normalized });
      };
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {renderOptionToggle(t.jiraAssignedToMeOnly, !!o.assignedToMeOnly, () =>
            save({ assignedToMeOnly: !o.assignedToMeOnly }),
          )}
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.jiraOrderBy}</Text>
            <View style={styles.chips}>
              {renderOptionChip('sla', t.jiraOrderSla, o.orderBy === 'sla', () =>
                save({ orderBy: 'sla' }),
              )}
              {renderOptionChip('due', t.jiraOrderDue, o.orderBy === 'due', () =>
                save({ orderBy: 'due' }),
              )}
              {renderOptionChip('updated', t.jiraOrderUpdated, o.orderBy === 'updated', () =>
                save({ orderBy: 'updated' }),
              )}
            </View>
          </View>
          {renderOptionToggle(t.includeDone, !!o.includeDone, () =>
            save({ includeDone: !o.includeDone }),
          )}
          <View style={styles.integrationOptionBlock}>
            <View style={styles.labelRow}>
              <Text style={styles.integrationOptionLabel}>{t.jiraProjectFilter}</Text>
              <InfoButton
                styles={styles}
                label={t.moreInfo}
                onPress={() => showInfo(t.jiraProjectFilter, t.jiraProjectFilterHint)}
              />
            </View>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={jiraProjectFilterDraft}
              onChangeText={setJiraProjectFilterDraft}
              onBlur={saveProjectFilter}
              onSubmitEditing={saveProjectFilter}
              placeholder={t.jiraProjectFilterPlaceholder}
              placeholderTextColor={c.faint}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="done"
              editable={optionsBusy === null}
              style={[styles.input, styles.integrationOptionInput]}
            />
          </View>
        </Section>
      );
    }
    if (item.key === 'notion') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {renderOptionToggle(t.notionIncludeUndated, !!o.includeUndated, () =>
            save({ includeUndated: !o.includeUndated }),
          )}
          {renderOptionToggle(
            t.includeDone,
            !!o.includeDone,
            () => save({ includeDone: !o.includeDone }),
            true,
          )}
        </Section>
      );
    }
    if (item.key === 'google-calendar') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.calendarRange}</Text>
            <View style={styles.chips}>
              {renderOptionChip('1', t.calendarTodayOnly, o.rangeDays === 1, () =>
                save({ rangeDays: 1 }),
              )}
              {renderOptionChip('7', t.calendarNext7Days, o.rangeDays === 7, () =>
                save({ rangeDays: 7 }),
              )}
            </View>
          </View>
          {renderOptionToggle(
            t.calendarIncludeAllDay,
            !!o.includeAllDay,
            () => save({ includeAllDay: !o.includeAllDay }),
            true,
          )}
        </Section>
      );
    }
    if (item.key === 'slack') {
      const saveDefaultTag = () => {
        const normalized = normalizeTagName(slackDefaultTagDraft) || 'slack';
        setSlackDefaultTagDraft(normalized);
        save({ defaultTag: normalized });
      };
      return (
        <Section label={t.integrationOptions} styles={styles}>
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.slackDefaultTag}</Text>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={slackDefaultTagDraft}
              onChangeText={setSlackDefaultTagDraft}
              onBlur={saveDefaultTag}
              onSubmitEditing={saveDefaultTag}
              placeholder={t.slackDefaultTagPlaceholder}
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              editable={optionsBusy === null}
              style={[styles.input, styles.integrationOptionInput]}
            />
          </View>
          <View style={styles.integrationOptionBlock}>
            <Text style={styles.integrationOptionLabel}>{t.slackDefaultDate}</Text>
            <View style={styles.chips}>
              {renderOptionChip('today', t.today, o.defaultDate === 'today', () =>
                save({ defaultDate: 'today' }),
              )}
              {renderOptionChip('tomorrow', t.tomorrow, o.defaultDate === 'tomorrow', () =>
                save({ defaultDate: 'tomorrow' }),
              )}
            </View>
          </View>
        </Section>
      );
    }
    return null;
  };

  const renderIntegrationDetail = (item: IntegrationState) => {
    const status = integrationStatusOf(item);
    const busy = integrationsBusy === item.key;
    const anyBusy = integrationsBusy !== null;
    const showConnect = !item.connected || item.needsReconnect;
    const showSync =
      item.connected && !item.needsReconnect && SYNCABLE_INTEGRATIONS.has(item.key);
    const showDisconnect = item.connected || item.needsReconnect;
    const statusLines: string[] = [];
    if ((item.connected || item.needsReconnect) && item.lastSyncAt) {
      statusLines.push(
        t.lastSynced.replace(
          '{date}',
          new Date(item.lastSyncAt).toLocaleDateString(localeFor(lang), {
            day: 'numeric',
            month: 'short',
          }),
        ),
      );
    }
    if (item.lastError) {
      statusLines.push(t.lastSyncError.replace('{error}', item.lastError));
    }
    if (status.notConfigured) {
      statusLines.push(
        item.missingEnv.length > 0
          ? t.missingEnv.replace('{vars}', item.missingEnv.join(', '))
          : t.notConfigured,
      );
    }
    if (CONNECT_ONLY_INTEGRATIONS.has(item.key)) {
      statusLines.push(t.connectOnlyNote);
    }
    if (item.key === 'slack') statusLines.push(t.slackDetailNote);
    return (
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.settingsHeader}>
          <Pressable
            onPress={() => setIntegrationDetailKey(null)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.back}
            style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}
          >
            <Text style={styles.backArrow}>←</Text>
            <Text style={styles.integrationDetailBack}>{t.back}</Text>
          </Pressable>
        </View>

        <View style={styles.integrationHero}>
          {renderIntegrationMark(item, true)}
          <View style={styles.integrationText}>
            <Text style={styles.integrationHeroName}>{item.label}</Text>
            <View style={styles.integrationStatusRow}>
              <View style={[styles.statusDot, status.dotStyle]} />
              <Text style={[styles.integrationStatus, styles.integrationHeroStatus]} numberOfLines={1}>
                {status.label}
                {(item.connected || item.needsReconnect) && item.account
                  ? ` · ${item.account}`
                  : ''}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.integrationActions}>
          {showConnect ? (
            <Pressable
              onPress={() => void connectIntegration(item)}
              disabled={status.notConfigured || anyBusy}
              style={({ pressed }) => [
                styles.primaryBtn,
                (pressed || status.notConfigured || anyBusy) && styles.pressed,
              ]}
            >
              <Text style={styles.primaryBtnText}>
                {busy ? '…' : item.needsReconnect ? t.reconnect : t.connect}
              </Text>
            </Pressable>
          ) : null}
          {showSync ? (
            <Pressable
              onPress={() => void syncIntegration(item)}
              disabled={anyBusy}
              style={({ pressed }) => [
                styles.primaryBtn,
                (pressed || anyBusy) && styles.pressed,
              ]}
            >
              <Text style={styles.primaryBtnText}>{busy ? '…' : t.syncNow}</Text>
            </Pressable>
          ) : null}
          {showDisconnect ? (
            <Pressable
              onPress={() => void disconnectIntegration(item)}
              disabled={anyBusy}
              style={({ pressed }) => [
                styles.secondaryBtn,
                (pressed || anyBusy) && styles.pressed,
              ]}
            >
              <Text style={styles.secondaryBtnText}>{t.disconnect}</Text>
            </Pressable>
          ) : null}
        </View>

        {statusLines.length > 0 ? (
          <View style={styles.sectionCard}>
            <View style={styles.integrationStatusBox}>
              {statusLines.map((line, i) => (
                <Text key={i} style={styles.integrationStatusLine}>
                  {line}
                </Text>
              ))}
            </View>
          </View>
        ) : null}
        {integrationsError ? (
          <Text style={styles.integrationsError}>{integrationsError}</Text>
        ) : null}

        {item.key === 'notion' && item.connected && !item.needsReconnect ? (
          <Section label={t.notionChooseDatabase} styles={styles}>
            <View style={styles.webhookBox}>
              <Text style={styles.integrationStatus}>{t.notionChooseHint}</Text>
              {notionDatabases === null ? (
                <Text style={styles.integrationStatus}>…</Text>
              ) : notionDatabases.length === 0 ? (
                <Text style={styles.integrationStatus}>{t.notionNoDatabases}</Text>
              ) : (
                notionDatabases.map((db) => {
                  const selected = item.notionDatabaseId === db.id;
                  return (
                    <Pressable
                      key={db.id}
                      onPress={() => void selectNotionDatabase(db)}
                      disabled={anyBusy}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        selected && styles.smallBtnPrimary,
                        (pressed || anyBusy) && styles.pressed,
                      ]}
                    >
                      <Text
                        style={
                          selected ? styles.smallBtnPrimaryText : styles.smallBtnText
                        }
                      >
                        {selected ? `✓ ${db.name}` : db.name}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          </Section>
        ) : null}

        {item.key === 'slack' ? (
          <View style={styles.sectionCard}>
            <View style={styles.integrationSlackLinkRow}>
              <TextInput
                keyboardAppearance="dark"
                selectionColor={c.yellow}
                cursorColor={c.yellow}
                value={slackLinkCode}
                onChangeText={(v) => setSlackLinkCode(v.toUpperCase())}
                placeholder={t.slackLinkPlaceholder}
                placeholderTextColor={c.faint}
                autoCapitalize="characters"
                style={[styles.input, styles.slackLinkInput]}
              />
              <Pressable
                onPress={() => void linkSlack()}
                disabled={!slackLinkCode.trim() || anyBusy}
                style={({ pressed }) => [
                  styles.smallBtn,
                  styles.smallBtnPrimary,
                  (pressed || !slackLinkCode.trim() || anyBusy) && styles.pressed,
                ]}
              >
                <Text style={styles.smallBtnPrimaryText}>
                  {busy ? '…' : t.slackLink}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {renderIntegrationOptions(item)}
      </ScrollView>
    );
  };

  const renderTagFilter = () => (
    filterTagNames.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterScroll}
                  contentContainerStyle={styles.filterRow}
                >
                  <Pressable
                    onPress={() => setTagFilter(null)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !tagFilter }}
                    style={({ pressed }) => [
                      styles.filterChip,
                      !tagFilter
                        ? { backgroundColor: c.yellow, borderColor: c.yellow }
                        : { backgroundColor: c.card, borderColor: c.border },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        !tagFilter && styles.filterChipTextOn,
                      ]}
                    >
                      {t.allTags}
                    </Text>
                  </Pressable>
                  {filterTagNames.map((tag) => {
                    const hex = tagColorHex(tag, tagDefs);
                    const selected = tagFilter === tag;
                    return (
                      <Pressable
                        key={tag}
                        onPress={() => setTagFilter(tag)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={t.filterByTag.replace('{name}', tag)}
                        style={({ pressed }) => [
                          styles.filterChip,
                          selected
                            ? { backgroundColor: hex, borderColor: hex }
                            : { backgroundColor: `${hex}26`, borderColor: `${hex}59` },
                          pressed && styles.pressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.tagDot,
                            { backgroundColor: selected ? c.onYellow : hex },
                          ]}
                        />
                        <Text
                          style={[
                            styles.filterChipText,
                            selected && styles.filterChipTextOn,
                          ]}
                        >
                          {tag}
                        </Text>
                        <Text
                          style={[
                            styles.filterCount,
                            selected && styles.filterChipTextOn,
                          ]}
                        >
                          {tagCounts.get(tag) ?? 0}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null
  );

  /** Month grid for the Calendar page; tap a day to open it. */
  const renderMonthGrid = () => {
    const first = parseDateKey(selectedDate);
    first.setDate(1);
    const gridStart = startOfWeekKey(dateKey(first));
    const cells = Array.from({ length: 42 }, (_, i) => addDaysKey(gridStart, i));
    const month = first.getMonth();
    return (
      <View style={styles.dayCard}>
    <View style={styles.monthWeekHeader}>
      {Array.from({ length: 7 }, (_, i) =>
        addDaysKey(startOfWeekKey(todayKey), i),
      ).map((date) => (
        <Text key={date} style={styles.monthWeekday}>
          {parseDateKey(date).toLocaleDateString(localeFor(lang), {
            weekday: 'narrow',
          })}
        </Text>
      ))}
    </View>
    <View style={styles.monthGrid}>
      {cells.map((date) => {
        const items = tasks.filter(
          (task) => task.date === date && matchesTagFilter(task),
        );
        const open = items.filter((task) => !task.done).length;
        const inMonth = parseDateKey(date).getMonth() === month;
        const isToday = date === todayKey;
        const isSelected = date === selectedDate;
        return (
          <Pressable
            key={date}
            onPress={() => openDay(date)}
            accessibilityLabel={formatDayLabel(lang, date)}
            style={({ pressed }) => [
              styles.monthCell,
              isSelected && styles.monthCellSelected,
              isToday && !isSelected && styles.monthCellToday,
              pressed && !isSelected && styles.ghostPressed,
            ]}
          >
            <Text
              style={[
                styles.monthDayNum,
                !inMonth && styles.monthDayNumMuted,
                isSelected && styles.monthDayNumSelected,
                isToday && !isSelected && styles.monthDayNumToday,
              ]}
            >
              {parseDateKey(date).getDate()}
            </Text>
            <View style={styles.monthDots}>
              {Array.from({ length: Math.min(open, 3) }, (_, i) => (
                <View
                  key={i}
                  style={[
                    styles.monthDot,
                    isSelected && styles.monthDotSelected,
                  ]}
                />
              ))}
              {open > 3 ? (
                <Text
                  style={[
                    styles.monthCount,
                    isSelected && styles.monthDayNumSelected,
                  ]}
                >
                  {open}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
      </View>
    );
  };

  /**
   * VSCode-style explorer under the header: Notes and Tags as expandable
   * sections (the desktop sidebar's mobile equivalent). Notes show an
   * initials tile + title, tap opens the note; tags show colour dot +
   * name, tap filters the day list (tap again clears). The full Notes /
   * Tags pages stay in the header for managing (pin, rename, recolor).
   */
  const renderExplorerSections = () => (
    <View style={styles.explorerCard}>
      <Pressable
        onPress={() => setNotesSectionOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={t.notes}
        accessibilityState={{ expanded: notesSectionOpen }}
        style={({ pressed }) => [styles.explorerHeader, pressed && styles.ghostPressed]}
      >
        <Text style={styles.explorerLabel}>{t.notes}</Text>
        <Text style={styles.explorerCount}>{sortedNotes.length}</Text>
        <Text
          style={[styles.explorerChevron, notesSectionOpen && styles.explorerChevronOpen]}
        >
          ›
        </Text>
      </Pressable>
      {notesSectionOpen ? (
        <View style={styles.explorerBody}>
          {sortedNotes.length === 0 ? (
            <Text style={styles.explorerEmpty}>{t.noNotes}</Text>
          ) : (
            sortedNotes.slice(0, 5).map((note) => (
              <Pressable
                key={note.id}
                onPress={() => openNoteEditor(note)}
                accessibilityRole="button"
                accessibilityLabel={note.title.trim() || note.body.trim()}
                style={({ pressed }) => [
                  styles.explorerRow,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={styles.noteTile}>
                  <Text style={styles.noteTileText}>{noteInitials(note)}</Text>
                </View>
                <Text numberOfLines={1} ellipsizeMode="tail" style={styles.explorerRowText}>
                  {note.title.trim() || note.body.trim()}
                </Text>
                {note.pinned ? (
                  <Text style={styles.explorerMeta}>{t.pinned}</Text>
                ) : null}
              </Pressable>
            ))
          )}
          {sortedNotes.length > 5 ? (
            <Pressable
              onPress={() => setPage('notes')}
              style={({ pressed }) => [styles.explorerRow, pressed && styles.rowPressed]}
            >
              <Text style={styles.explorerViewAll}>{t.viewAll} ›</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={styles.explorerDivider} />
      <Pressable
        onPress={() => setTagsSectionOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={t.tags}
        accessibilityState={{ expanded: tagsSectionOpen }}
        style={({ pressed }) => [styles.explorerHeader, pressed && styles.ghostPressed]}
      >
        <Text style={styles.explorerLabel}>{t.tags}</Text>
        <Text style={styles.explorerCount}>{filterTagNames.length}</Text>
        <Text
          style={[styles.explorerChevron, tagsSectionOpen && styles.explorerChevronOpen]}
        >
          ›
        </Text>
      </Pressable>
      {tagsSectionOpen ? (
        <View style={styles.explorerBody}>
          {filterTagNames.length === 0 ? (
            <Text style={styles.explorerEmpty}>{t.noTags}</Text>
          ) : (
            filterTagNames.slice(0, 5).map((name) => {
              const selected = tagFilter === name;
              return (
                <Pressable
                  key={name}
                  onPress={() => (selected ? setTagFilter(null) : openTagTasks(name))}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t.filterByTag.replace('{name}', name)}
                  style={({ pressed }) => [
                    styles.explorerRow,
                    selected && styles.explorerRowSelected,
                    pressed && styles.rowPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.tagRowDot,
                      { backgroundColor: tagColorHex(name, tagDefs) },
                    ]}
                  />
                  <Text numberOfLines={1} ellipsizeMode="tail" style={styles.explorerRowText}>
                    {name}
                  </Text>
                  <Text style={styles.explorerMeta}>{tagCounts.get(name) ?? 0}</Text>
                </Pressable>
              );
            })
          )}
          {filterTagNames.length > 5 ? (
            <Pressable
              onPress={() => setPage('tags')}
              style={({ pressed }) => [styles.explorerRow, pressed && styles.rowPressed]}
            >
              <Text style={styles.explorerViewAll}>{t.viewAll} ›</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      {page === 'today' && (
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

          {renderExplorerSections()}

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
                  source={require('./assets/duck-peek3.png')}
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

          {renderTagFilter()}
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
                    visibleSelectedTasks.map((task, i) => renderTaskRow(task, i))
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
                        {shown.map((task, i) => renderTaskRow(task, i))}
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
      )}

      {page === 'calendar' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.calendar}</Text>
            </Pressable>
          </View>

          <View style={styles.navRow}>
            <Pressable
              onPress={() => shiftMonth(-1)}
              hitSlop={8}
              accessibilityLabel={t.previous}
              style={({ pressed }) => [styles.navBtn, pressed && styles.ghostPressed]}
            >
              <Text style={styles.navBtnText}>‹</Text>
            </Pressable>
            <Text style={styles.navLabel}>
              {parseDateKey(selectedDate).toLocaleDateString(localeFor(lang), {
                month: 'long',
                year: 'numeric',
              })}
            </Text>
            <Pressable
              onPress={() => shiftMonth(1)}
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

          {renderTagFilter()}
          {renderMonthGrid()}
          {visibleSelectedTasks.length > 0 ? (
            <View style={styles.progressRow}>
              <Text style={styles.progressText}>
                {formatShortDay(lang, selectedDate)}
              </Text>
              <ProgressBar
                done={visibleDone}
                total={visibleSelectedTasks.length}
                styles={styles}
                label={`${visibleDone}/${visibleSelectedTasks.length} ${t.done}`}
              />
              <Text style={styles.progressText}>
                {visibleDone}/{visibleSelectedTasks.length} {t.done}
              </Text>
            </View>
          ) : null}
        </ScrollView>
      )}

{page === 'notes' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.notes}</Text>
            </Pressable>
          </View>

          <View style={styles.notesSectionHeader}>
            <Text style={styles.sectionLabel}>{t.countdowns}</Text>
            <Pressable
              onPress={() => openCountdownEditor()}
              hitSlop={8}
              style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.smallBtnPrimaryText}>+ {t.addCountdown}</Text>
            </Pressable>
          </View>
          {sortedCountdowns.length === 0 ? (
            <View style={styles.dayCard}>
              <Text style={styles.empty}>{t.noCountdowns}</Text>
            </View>
          ) : (
            <View style={styles.countdownGrid}>
              {sortedCountdowns.map((cd) => {
                const diff = daysBetween(todayKey, cd.targetDate);
                return (
                  <Pressable
                    key={cd.id}
                    onPress={() => openCountdownEditor(cd)}
                    style={({ pressed }) => [styles.countdownCard, pressed && styles.rowPressed]}
                  >
                    <Text style={styles.taskText} numberOfLines={2}>{cd.title}</Text>
                    <View style={styles.countdownCardFoot}>
                      <Text style={styles.taskSource}>{formatShortDay(lang, cd.targetDate)}</Text>
                      <Text style={[styles.countdownWhen, diff < 0 && styles.countdownPast]}>
                        {countdownWhen(t, diff)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}

          <View style={styles.notesSectionHeader}>
            <Text style={styles.sectionLabel}>{t.notes}</Text>
            <Pressable
              onPress={() => openNoteEditor()}
              hitSlop={8}
              style={({ pressed }) => [styles.smallBtn, styles.smallBtnPrimary, pressed && styles.pressed]}
            >
              <Text style={styles.smallBtnPrimaryText}>+ {t.addNote}</Text>
            </Pressable>
          </View>
          {sortedNotes.length === 0 ? (
            <View style={styles.dayCard}>
              <Text style={styles.empty}>{t.noNotes}</Text>
            </View>
          ) : (
            <View style={styles.notesGrid}>
              {noteColumns(sortedNotes).map((column, colIndex) => (
                <View key={colIndex} style={styles.notesColumn}>
                  {column.map((note) => {
                    const tint = noteTint(note);
                    return (
                      <Pressable
                        key={note.id}
                        onPress={() => openNoteEditor(note)}
                        style={({ pressed }) => [
                          styles.noteCard,
                          { backgroundColor: `${tint}14`, borderColor: `${tint}33` },
                          pressed && styles.rowPressed,
                        ]}
                      >
                        <View style={styles.noteCardHead}>
                          <View style={[styles.noteTile, { backgroundColor: `${tint}26`, borderColor: `${tint}40` }]}>
                            <Text style={[styles.noteTileText, { color: tint }]}>{noteInitials(note)}</Text>
                          </View>
                          <Pressable
                            onPress={() => togglePinNote(note)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityState={{ selected: note.pinned }}
                            accessibilityLabel={note.pinned ? t.unpin : t.pin}
                            style={[styles.pinBtn, note.pinned && styles.pinBtnOn]}
                          >
                            <Text style={[styles.pinBtnText, note.pinned && styles.pinBtnTextOn]}>
                              {note.pinned ? t.pinned : t.pin}
                            </Text>
                          </Pressable>
                        </View>
                        <Text style={styles.noteCardTitle} numberOfLines={2}>
                          {note.title.trim() || note.body.trim()}
                        </Text>
                        {note.title.trim() && note.body.trim() ? (
                          <Text style={styles.noteBodyPreview} numberOfLines={notePreviewLines(note)}>
                            {note.body.trim()}
                          </Text>
                        ) : null}
                        {note.date ? (
                          <Text style={styles.noteCardDate}>{formatShortDay(lang, note.date)}</Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {page === 'tags' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.tags}</Text>
            </Pressable>
          </View>
          <View style={[styles.notesSectionHeader, styles.notesSectionHeaderEnd]}>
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
              <Text style={styles.rowTitle}>{t.allTags}</Text>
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
                      <Text style={styles.rowTitle} numberOfLines={1}>{name}</Text>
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
      )}

      {page === 'settings' && integrationDetail
        ? renderIntegrationDetail(integrationDetail)
        : null}

      {page === 'settings' && !integrationDetail && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('today')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.settings}</Text>
            </Pressable>
          </View>

          <Section label={t.profile} styles={styles}>
            <Pressable
              onPress={() => {
                setNameDraft(name);
                setPage('profile');
              }}
              accessibilityRole="button"
              accessibilityLabel={t.profile}
              style={({ pressed }) => [styles.profileRow, pressed && styles.rowPressed]}
            >
              <View style={styles.avatar}>
                {user?.avatarUrl ? (
                  <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} resizeMode="cover" />
                ) : (
                  <Image source={require('./assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
                )}
              </View>
              <View style={styles.profileText}>
                <Text style={styles.profileName} numberOfLines={1}>
                  {name || t.yourName}
                </Text>
                <Text style={styles.profileSub} numberOfLines={1}>
                  {user?.email ?? t.localProfile}
                  {isLifetime(user) ? ` · ${t.lifetime}` : ''}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </Section>

          <Section
            label={t.lockScreen}
            styles={styles}
            infoLabel={t.moreInfo}
            onInfo={() =>
              showInfo(t.lockScreen, `${t.lockNoteSettings}\n\n${t.widgetGuide}`)
            }
          >
            <Row styles={styles} title={t.wallpaper} right={<Toggle styles={styles} on={settings.wallpaper} onPress={() => flip('wallpaper')} />} />
            <Row styles={styles} title={t.widget} right={<Toggle styles={styles} on={settings.widget} onPress={() => flip('widget')} />} />
            <Row
              styles={styles}
              title={t.screensaver}
              infoLabel={t.moreInfo}
              onInfo={() => showInfo(t.screensaver, t.screensaverInfo)}
              right={<Toggle styles={styles} on={settings.screensaver} onPress={toggleScreensaver} />}
            />
            <Row styles={styles} title={t.previewLock} chevron onPress={() => setPage('lock')} />
            <View style={styles.nativeActions}>
              <Pressable
                onPress={() => void applyWallpaper('lock')}
                disabled={!nativeAvailable || nativeBusy !== null}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (pressed || !nativeAvailable || nativeBusy !== null) && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {nativeBusy === 'lock' ? t.pleaseWait : t.setLockNow}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void applyWallpaper('both')}
                disabled={!nativeAvailable || nativeBusy !== null}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  (pressed || !nativeAvailable || nativeBusy !== null) && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>
                  {nativeBusy === 'both' ? t.pleaseWait : t.setHomeLock}
                </Text>
              </Pressable>
              {!nativeAvailable ? (
                <Text style={styles.nativeStatusError}>{t.nativeUnavailable}</Text>
              ) : null}
            </View>
          </Section>

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>{t.syncIntegrations}</Text>
            <View style={styles.integrationGrid}>
              {integrations.map((item) => renderIntegrationCard(item))}
            </View>
          </View>
          {integrationsError ? (
            <Text style={styles.integrationsError}>{integrationsError}</Text>
          ) : null}

          <Section label={t.advanced} styles={styles}>
            <Pressable
              onPress={() => setWebhookExpanded((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: webhookExpanded }}
              accessibilityLabel={`${t.webhook}, ${webhookSummary}`}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.integrationText}>
                <Text style={styles.rowTitle}>{t.webhook}</Text>
                <Text style={styles.integrationStatus}>{webhookSummary}</Text>
              </View>
              {webhook?.enabled ? <View style={styles.webhookDot} /> : null}
              <InfoButton
                styles={styles}
                label={t.moreInfo}
                onPress={() => showInfo(t.webhook, t.webhookNote)}
              />
              <Text style={[styles.chevron, webhookExpanded && styles.chevronOpen]}>›</Text>
            </Pressable>
            {webhookExpanded ? (
              <View style={styles.webhookBody}>
                {webhook?.enabled && webhook.lastUsedAt ? (
                  <Text style={styles.integrationStatus}>
                    {t.webhookLastUsed.replace(
                      '{date}',
                      new Date(webhook.lastUsedAt).toLocaleDateString(localeFor(lang), {
                        day: 'numeric',
                        month: 'short',
                      }),
                    )}
                  </Text>
                ) : null}
                {webhookUrl ? (
                  <>
                    <Text style={styles.webhookLabel}>{t.webhookUrlLabel}</Text>
                    <Text selectable style={styles.webhookCode}>{webhookUrl}</Text>
                    <Text style={styles.webhookHint}>{t.webhookCopyNow}</Text>
                    <View style={styles.integrationBtns}>
                      <Pressable
                        onPress={() => void shareWebhookText(webhookUrl)}
                        style={({ pressed }) => [
                          styles.smallBtn,
                          styles.smallBtnPrimary,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.smallBtnPrimaryText}>{t.webhookCopyUrl}</Text>
                      </Pressable>
                    </View>
                  </>
                ) : null}
                <View style={styles.integrationBtns}>
                  <Pressable
                    onPress={() =>
                      webhook?.enabled ? confirmRotateWebhook() : void createWebhook()
                    }
                    disabled={webhookBusy || webhook === null}
                    style={({ pressed }) => [
                      styles.smallBtn,
                      !webhookUrl && styles.smallBtnPrimary,
                      (pressed || webhookBusy || webhook === null) && styles.pressed,
                    ]}
                  >
                    <Text
                      style={webhookUrl ? styles.smallBtnText : styles.smallBtnPrimaryText}
                    >
                      {webhookBusy ? '…' : webhook?.enabled ? t.webhookRotate : t.webhookCreate}
                    </Text>
                  </Pressable>
                  {webhook?.enabled ? (
                    <Pressable
                      onPress={confirmRevokeWebhook}
                      disabled={webhookBusy}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        (pressed || webhookBusy) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.smallBtnText}>{t.webhookRevoke}</Text>
                    </Pressable>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => setWebhookDevExpanded((v) => !v)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: webhookDevExpanded }}
                  style={({ pressed }) => [styles.webhookDevRow, pressed && styles.pressed]}
                >
                  <Text style={styles.webhookDevText}>{t.webhookDeveloper}</Text>
                  <Text style={[styles.chevron, webhookDevExpanded && styles.chevronOpen]}>
                    ›
                  </Text>
                </Pressable>
                {webhookDevExpanded ? (
                  <View style={styles.webhookDevBody}>
                    <Text style={[styles.integrationStatus, styles.webhookPresets]}>
                      {t.webhookPresets}
                    </Text>
                    <Text selectable style={styles.webhookCode}>{webhookCurlExample}</Text>
                    {webhookCurl ? (
                      <View style={styles.integrationBtns}>
                        <Pressable
                          onPress={() => void shareWebhookText(webhookCurl)}
                          style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.smallBtnText}>{t.webhookCopyCurl}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </Section>

          <Section label={t.notifications} styles={styles}>
            <Row styles={styles} title={t.morning} right={<Toggle styles={styles} on={settings.morningSummary} onPress={() => flip('morningSummary')} />} />
            <Row styles={styles} title={t.reminders} last right={<Toggle styles={styles} on={settings.reminders} onPress={() => flip('reminders')} />} />
          </Section>

          <Section label={t.appearance} styles={styles}>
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

      {page === 'profile' && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.profile}</Text>
            </Pressable>
          </View>

          <View style={styles.integrationHero}>
            <View style={styles.avatar}>
              {user?.avatarUrl ? (
                <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} resizeMode="cover" />
              ) : (
                <Image source={require('./assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
              )}
            </View>
            <View style={styles.profileText}>
              <Text style={styles.integrationHeroName} numberOfLines={1}>
                {name || t.yourName}
              </Text>
              <Text style={styles.integrationStatus} numberOfLines={1}>
                {user?.email ?? t.localProfile}
                {isLifetime(user) ? ` · ${t.lifetime}` : ''}
              </Text>
            </View>
          </View>

          <Section label={t.name} styles={styles}>
            <View style={styles.profileEditBlock}>
              <TextInput
                keyboardAppearance="dark"
                selectionColor={c.yellow}
                cursorColor={c.yellow}
                value={nameDraft}
                onChangeText={setNameDraft}
                placeholder={t.yourName}
                placeholderTextColor={c.faint}
                style={styles.modalInput}
                returnKeyType="done"
                onSubmitEditing={() => void saveName()}
              />
              <Pressable
                onPress={() => void saveName()}
                disabled={profileBusy || !nameDraft.trim() || nameDraft.trim() === name}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (pressed || profileBusy || !nameDraft.trim() || nameDraft.trim() === name) &&
                    styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {profileBusy ? t.pleaseWait : t.save}
                </Text>
              </Pressable>
              {user?.email ? (
                <View style={styles.profileEmailRow}>
                  <Text style={styles.rowTitle}>{t.email}</Text>
                  <Text style={styles.rowValue} numberOfLines={1}>{user.email}</Text>
                </View>
              ) : null}
            </View>
          </Section>

          <Section label={t.connectedDevices} styles={styles}>
            {devices === null && !devicesError ? (
              <View style={styles.row}>
                <Text style={styles.rowValue}>…</Text>
              </View>
            ) : devicesError ? (
              <View style={styles.profileEditBlock}>
                <Text style={styles.integrationStatusLine}>{devicesError}</Text>
                <Pressable
                  onPress={() => void loadDevices()}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>{t.retry}</Text>
                </Pressable>
              </View>
            ) : devices && devices.length === 0 ? (
              <View style={styles.row}>
                <Text style={styles.rowValue}>{t.noDevices}</Text>
              </View>
            ) : (
              (devices ?? []).map((device, i) => {
                const current = isCurrentDevice(device);
                const seen = device.lastSeenAt
                  ? new Date(device.lastSeenAt).toLocaleDateString(localeFor(lang), {
                      day: 'numeric',
                      month: 'short',
                    })
                  : null;
                return (
                  <View
                    key={device.id}
                    style={[
                      styles.deviceRow,
                      i < (devices ?? []).length - 1 && styles.rowDivider,
                    ]}
                  >
                    <View style={styles.profileText}>
                      <View style={styles.deviceNameRow}>
                        <Text style={styles.profileName} numberOfLines={1}>
                          {deviceLabel(device)}
                        </Text>
                        {current ? (
                          <View style={styles.thisDeviceBadge}>
                            <Text style={styles.thisDeviceBadgeText}>{t.thisDevice}</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.profileSub} numberOfLines={1}>
                        {device.platform === 'desktop' ? t.desktopDevice : t.mobileDevice}
                        {seen ? ` · ${t.lastSeen.replace('{date}', seen)}` : ''}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => disconnectDevice(device)}
                      disabled={devicesBusy !== null}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.disconnectDevice}: ${deviceLabel(device)}`}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        (pressed || devicesBusy !== null) && styles.pressed,
                      ]}
                    >
                      <Text style={styles.deleteBtnText}>
                        {devicesBusy === device.id ? '…' : t.disconnectDevice}
                      </Text>
                    </Pressable>
                  </View>
                );
              })
            )}
          </Section>

          <Pressable
            onPress={() => void logout()}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryBtnText}>{t.logout}</Text>
          </Pressable>
        </ScrollView>
      )}

      {page === 'language' && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.language}</Text>
            </Pressable>
          </View>
          <View style={styles.sectionCard}>
            {(['en', 'hi'] as Lang[]).map((id, i) => (
              <Pressable
                key={id}
                onPress={() => setLang(id)}
                style={({ pressed }) => [
                  styles.optionRow,
                  i === 0 && styles.rowDivider,
                  pressed && styles.rowPressed,
                ]}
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
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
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
        </ScrollView>
      )}

      {page === 'lock' && (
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
      )}

      {/* Task detail: title, date, time, colored tags + suggestions. */}
      <Modal
        visible={detailTask !== undefined}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setDetailId(null)}
      >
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
              <Pressable
                onPress={() => setDetailId(null)}
                style={({ pressed }) => [styles.secondaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
              </Pressable>
              <Pressable
                onPress={saveDetail}
                disabled={!detailTitle.trim()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  styles.modalBtnFlex,
                  (pressed || !detailTitle.trim()) && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>{t.save}</Text>
              </Pressable>
            </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Long-press move sheet: explicit date pick (no drag). */}
      <Modal
        visible={moveTaskItem !== undefined}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setMoveId(null)}
      >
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
            <Pressable
              onPress={() => setMoveId(null)}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

{/* Note editor: title, body, optional date, pin. */}
      <Modal
        visible={noteEditor !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setNoteEditor(null)}
      >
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
              <Pressable
                onPress={() => setNoteEditor(null)}
                style={({ pressed }) => [styles.secondaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
              </Pressable>
              <Pressable
                onPress={saveNote}
                style={({ pressed }) => [styles.primaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t.save}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Countdown editor: title + target date. */}
      <Modal
        visible={countdownEditor !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setCountdownEditor(null)}
      >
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
              <Pressable
                onPress={() => setCountdownEditor(null)}
                style={({ pressed }) => [styles.secondaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
              </Pressable>
              <Pressable
                onPress={saveCountdown}
                style={({ pressed }) => [styles.primaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t.save}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Tag editor: create / rename / recolor / delete (Tags screen). */}
      <Modal
        visible={tagEditor !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setTagEditor(null)}
      >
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
              <Pressable
                onPress={() => setTagEditor(null)}
                style={({ pressed }) => [styles.secondaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
              </Pressable>
              <Pressable
                onPress={saveTag}
                disabled={!normalizeTagName(tagNameDraft)}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  styles.modalBtnFlex,
                  (pressed || !normalizeTagName(tagNameDraft)) && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>{t.save}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Dark confirm dialog (delete tag, webhook rotate/revoke). */}
      <Modal
        visible={confirmDialog !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setConfirmDialog(null)}
      >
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
              <Pressable
                onPress={() => setConfirmDialog(null)}
                style={({ pressed }) => [styles.secondaryBtn, styles.modalBtnFlex, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t.cancel}</Text>
              </Pressable>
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
      </Modal>

      {/* ⓘ explanation dialog (lock screen, webhook, …). */}
      <Modal
        visible={infoDialog !== null}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="fade"
        onRequestClose={() => setInfoDialog(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalBackdropTouch}
            onPress={() => setInfoDialog(null)}
            accessibilityLabel={t.ok}
          />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{infoDialog?.title}</Text>
            <Text style={styles.integrationStatusLine}>{infoDialog?.body}</Text>
            <Pressable
              onPress={() => setInfoDialog(null)}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>{t.ok}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {toasts.length > 0 ? (
      <View style={styles.toastStack} pointerEvents="box-none">
          {toasts.map((toast) => (
            <ToastItem
              key={toast.id}
              message={toast.message}
              kind={toast.kind}
              styles={styles}
              onDismiss={() => dismissToast(toast.id)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** One bottom-right toast; fades/slides in, tap to dismiss. */
function ToastItem({
  message,
  kind,
  styles,
  onDismiss,
}: {
  message: string;
  kind: 'success' | 'error';
  styles: ReturnType<typeof makeStyles>;
  onDismiss: () => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    }).start();
  }, [anim]);
  return (
    <Animated.View
      style={[
        styles.toast,
        kind === 'error' && styles.toastError,
        {
          opacity: anim,
          transform: [
            { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
          ],
        },
      ]}
    >
      <Pressable
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLiveRegion={kind === 'error' ? 'assertive' : 'polite'}
        accessibilityLabel={message}
        style={styles.toastInner}
      >
        <View style={styles.toastIcon}>
          <Text style={styles.toastIconText}>{kind === 'error' ? '!' : '✓'}</Text>
        </View>
        <Text style={styles.toastText}>{message}</Text>
        <Text style={styles.toastClose}>×</Text>
      </Pressable>
    </Animated.View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { paddingHorizontal: 18, paddingTop: 54, paddingBottom: 28, gap: 12 },
    pressed: { opacity: 0.7 },
    // Notion-style press feedback: a quiet fill, like desktop hover.
    rowPressed: { backgroundColor: c.hover },
    ghostPressed: { backgroundColor: c.hover },
    cardPressed: { backgroundColor: c.raised },

    header: { gap: 4, marginBottom: 4 },
    headerTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    wordmark: { fontSize: 15, fontWeight: '600', letterSpacing: -0.2, color: c.text },
    gearBtn: {
      width: 34, height: 34, borderRadius: 7,
      alignItems: 'center', justifyContent: 'center',
    },
    gearIcon: { fontSize: 17, color: c.muted, lineHeight: 20 },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    notesBtn: {
      height: 34, borderRadius: 7, paddingHorizontal: 10,
      alignItems: 'center', justifyContent: 'center',
    },
    notesBtnText: { fontSize: 14, fontWeight: '500', color: c.muted },

    // VSCode-style explorer: Notes/Tags expandable sections under the header.
    explorerCard: {
      backgroundColor: c.card, borderRadius: 10, borderWidth: 1,
      borderColor: c.border, paddingVertical: 4,
    },
    explorerHeader: {
      flexDirection: 'row', alignItems: 'center', gap: 8,
      paddingHorizontal: 14, paddingVertical: 9, borderRadius: 6,
      marginHorizontal: 4,
    },
    explorerChevron: {
      width: 14, textAlign: 'center', fontSize: 16, lineHeight: 18, color: c.faint,
    },
    explorerChevronOpen: { transform: [{ rotate: '90deg' }] },
    explorerLabel: {
      flex: 1, fontSize: 11, fontWeight: '600', letterSpacing: 0.8,
      textTransform: 'uppercase', color: c.muted,
    },
    explorerCount: { fontSize: 12, fontWeight: '500', color: c.faint },
    explorerDivider: {
      borderTopWidth: 1, borderTopColor: c.border, marginHorizontal: 14,
    },
    explorerBody: { paddingBottom: 6 },
    explorerRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: 10, paddingVertical: 7, borderRadius: 6,
      marginHorizontal: 6,
    },
    explorerRowSelected: { backgroundColor: c.chipOnBg },
    explorerRowText: { flex: 1, minWidth: 0, fontSize: 14, color: c.text },
    explorerMeta: { fontSize: 12, fontWeight: '500', color: c.faint },
    explorerEmpty: {
      fontSize: 13, color: c.faint, paddingHorizontal: 16, paddingVertical: 6,
    },
    explorerViewAll: { fontSize: 13, fontWeight: '500', color: c.muted },
    noteTile: {
      width: 28, height: 28, borderRadius: 6, backgroundColor: c.raised,
      borderWidth: 1, borderColor: c.border,
      alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    },
    noteTileText: {
      fontSize: 11, fontWeight: '700', letterSpacing: 0.5, color: c.yellow,
    },

    notesSectionHeader: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      marginTop: 6,
    },
    notesSectionHeaderEnd: { justifyContent: 'flex-end' },
    noteRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    noteBodyPreview: { fontSize: 13, lineHeight: 18, color: c.muted },
    notesGrid: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    notesColumn: { flex: 1, gap: 10 },
    noteCard: {
      borderRadius: 10, borderWidth: 1, padding: 12, gap: 5,
    },
    noteCardHead: {
      flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', marginBottom: 5,
    },
    noteCardTitle: { fontSize: 15, fontWeight: '600', lineHeight: 20, color: c.text },
    noteCardDate: { fontSize: 12, color: c.faint, marginTop: 3 },
    countdownGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    countdownCard: {
      width: '48.5%', borderRadius: 10, borderWidth: 1,
      borderColor: c.border, backgroundColor: c.card, padding: 12, gap: 14,
    },
    countdownCardFoot: {
      flexDirection: 'row', alignItems: 'center',
      justifyContent: 'space-between', gap: 8, marginTop: 'auto',
    },
    countdownWhen: { fontSize: 13, fontWeight: '600', color: c.yellow },
    countdownPast: { color: c.faint },
    pinBtn: {
      borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5,
      borderWidth: 1, borderColor: c.border,
    },
    pinBtnOn: { backgroundColor: c.chipOnBg, borderColor: 'transparent' },
    pinBtnText: { fontSize: 12, fontWeight: '500', color: c.muted },
    pinBtnTextOn: { color: c.chipOnText },
    noteBodyInput: { minHeight: 96 },
    pinRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    date: { fontSize: 13, color: c.faint },
    title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.4, color: c.text },
    progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
    progressTrack: {
      flex: 1, height: 4, borderRadius: 2,
      backgroundColor: c.track, overflow: 'hidden',
    },
    progressTrackSmall: { flex: 0, width: 44, height: 3 },
    progressFill: { height: '100%', borderRadius: 2, backgroundColor: c.yellow },
    progressText: { fontSize: 12, fontWeight: '500', color: c.faint },

    addCard: {
      backgroundColor: c.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      padding: 10,
      marginTop: 2,
    },
    addBtnWrap: { position: 'relative', flexShrink: 0 },
    duckPeek: {
      position: 'absolute',
      top: -21,
      left: '50%',
      width: 38,
      height: 24,
      zIndex: 2,
      transform: [{ translateX: -19 }],
    },
    addRow: { flexDirection: 'row', gap: 8 },
    slackLinkInput: { textTransform: 'uppercase' },
    input: {
      flex: 1,
      backgroundColor: c.input,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 7,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: c.text,
    },
    addBtn: {
      backgroundColor: c.yellow,
      borderRadius: 7,
      paddingHorizontal: 16,
      paddingVertical: 10,
      minWidth: 64,
      alignItems: 'center',
      justifyContent: 'center',
    },
    addBtnText: { fontSize: 15, fontWeight: '600', color: c.onYellow },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipOn: { backgroundColor: c.chipOnBg, borderColor: 'transparent' },
    chipText: { fontSize: 13, fontWeight: '500', color: c.muted },
    chipTextOn: { color: c.chipOnText },

    segmented: {
      flexDirection: 'row',
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 8,
      padding: 3,
      gap: 2,
    },
    segment: {
      flex: 1,
      borderRadius: 6,
      paddingVertical: 7,
      alignItems: 'center',
    },
    segmentOn: { backgroundColor: c.raised },
    segmentText: { fontSize: 14, fontWeight: '500', color: c.muted },
    segmentTextOn: { color: c.text, fontWeight: '600' },
    navRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    navBtn: {
      width: 32, height: 32, borderRadius: 7,
      alignItems: 'center', justifyContent: 'center',
    },
    navBtnText: { fontSize: 18, fontWeight: '500', color: c.muted, lineHeight: 20 },
    navLabel: { flex: 1, fontSize: 14, fontWeight: '600', color: c.text, textAlign: 'center' },
    todayBtn: {
      borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6,
      borderWidth: 1, borderColor: c.border,
    },
    todayBtnText: { fontSize: 13, fontWeight: '500', color: c.text },
    moreText: { fontSize: 13, fontWeight: '500', color: c.muted, paddingVertical: 8, paddingHorizontal: 8 },
    dayCard: {
      backgroundColor: c.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    dayCardToday: { borderColor: 'rgba(247,215,116,0.45)' },
    weekDayHeader: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10,
      paddingVertical: 8, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6,
    },
    weekDayLabel: { fontSize: 14, fontWeight: '600', color: c.text },
    weekDayLabelToday: { color: c.yellow },
    weekDayCount: { fontSize: 12, fontWeight: '500', color: c.faint },
    monthWeekHeader: { flexDirection: 'row', paddingTop: 8, paddingBottom: 4 },
    monthWeekday: {
      flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '600',
      letterSpacing: 0.6, textTransform: 'uppercase', color: c.faint,
    },
    monthGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: 8 },
    monthCell: {
      width: '14.2857%',
      minHeight: 50,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
      paddingVertical: 6,
      gap: 3,
    },
    monthCellSelected: { backgroundColor: c.yellow },
    monthCellToday: { borderWidth: 1, borderColor: c.yellow },
    monthDayNum: { fontSize: 14, fontWeight: '500', color: c.text },
    monthDayNumMuted: { color: c.faint },
    monthDayNumSelected: { color: c.onYellow },
    monthDayNumToday: { color: c.yellow },
    monthDots: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 8 },
    monthDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: c.yellow },
    monthDotSelected: { backgroundColor: c.onYellow },
    monthCount: { fontSize: 10, fontWeight: '700', color: c.yellow },
    empty: { fontSize: 14, color: c.faint, paddingVertical: 10, paddingHorizontal: 8 },
    task: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    taskDivider: { borderTopWidth: 1, borderTopColor: c.border },
    check: {
      width: 19,
      height: 19,
      borderRadius: 5,
      borderWidth: 1.5,
      borderColor: c.faint,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    checkOn: { backgroundColor: c.yellow, borderColor: c.yellow },
    tick: { fontSize: 11, fontWeight: '800', color: c.onYellow, lineHeight: 13 },
    taskBody: { flex: 1, minWidth: 0, gap: 2, borderRadius: 6 },
    // Title + tag chips on one line; title truncates before chips do.
    taskTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    taskTitleWrap: { flexShrink: 1, minWidth: 48 },
    taskText: { fontSize: 15, lineHeight: 21, color: c.text },
    // Tag chips: small, subtle — translucent color wash, dot, name.
    tagChipsRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 },
    tagChip: {
      flexDirection: 'row', alignItems: 'center', gap: 5,
      borderRadius: 4, borderWidth: 1,
      paddingHorizontal: 7, paddingVertical: 2,
      flexShrink: 1, minWidth: 0, maxWidth: 88,
    },
    tagDot: { width: 6, height: 6, borderRadius: 3 },
    tagChipText: { fontSize: 11, fontWeight: '500', color: c.text, flexShrink: 1 },
    tagChipMore: {
      borderRadius: 4, borderWidth: 1, borderColor: c.border,
      paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0,
    },
    tagChipMoreText: { fontSize: 11, fontWeight: '500', color: c.muted },
    // Time chip: light-yellow wash, beside the title before tag chips.
    timeChip: {
      borderRadius: 4, borderWidth: 1, borderColor: 'rgba(247,215,116,0.35)',
      backgroundColor: c.chipOnBg,
      paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0,
    },
    timeChipDone: { opacity: 0.55 },
    timeChipText: { fontSize: 11, fontWeight: '600', color: c.chipOnText },
    timeAllDayBtn: { justifyContent: 'center' },
    timeError: { fontSize: 12, lineHeight: 17, fontWeight: '600', color: c.yellow },
    // Detail modal scrolls on small screens / with the keyboard up.
    detailModalCard: { maxHeight: '94%', padding: 0 },
    detailModalContent: { padding: 18, gap: 12 },
    tagChipDetail: { paddingHorizontal: 9, paddingVertical: 5 },
    tagChipDetailText: { fontSize: 13, fontWeight: '500', color: c.text },
    suggestionRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
    // Filter row above the task list; bleeds to the screen edges.
    filterScroll: { marginHorizontal: -18 },
    filterRow: {
      flexDirection: 'row', gap: 6, paddingHorizontal: 18, paddingVertical: 2,
    },
    filterChip: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      borderRadius: 6, borderWidth: 1,
      paddingHorizontal: 10, paddingVertical: 6,
    },
    filterChipText: { fontSize: 13, fontWeight: '500', color: c.text },
    filterChipTextOn: { color: c.onYellow },
    filterCount: { fontSize: 12, fontWeight: '500', color: c.faint },
    // Tags screen.
    tagRowDot: { width: 10, height: 10, borderRadius: 5 },
    tagManageRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    tagManageMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 6, paddingVertical: 2 },
    addTagRowText: { fontSize: 15, fontWeight: '500', color: c.muted },
    swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    swatch: {
      width: 32, height: 32, borderRadius: 16,
      alignItems: 'center', justifyContent: 'center',
      borderWidth: 2, borderColor: 'transparent',
    },
    swatchOn: { borderColor: c.text },
    swatchCheck: { fontSize: 15, fontWeight: '800', color: c.onYellow },
    taskDone: { color: c.faint, textDecorationLine: 'line-through' },
    taskSource: { fontSize: 12, fontWeight: '500', color: c.faint },
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.72)',
      justifyContent: 'center',
      paddingHorizontal: 20,
    },
    modalBackdropTouch: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
    },
    modalCard: {
      backgroundColor: c.card,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      padding: 18,
      gap: 12,
      shadowColor: c.shadow,
      shadowOpacity: 0.5,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 12 },
      elevation: 8,
    },
    modalTitle: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2, color: c.text },
    modalLabel: {
      fontSize: 11, fontWeight: '600', letterSpacing: 0.8,
      textTransform: 'uppercase', color: c.faint,
    },
    modalInput: {
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border, borderRadius: 7,
      paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.text,
    },
    modalInputFlex: {
      flex: 1,
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border, borderRadius: 7,
      paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: c.text,
    },
    modalBtnRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
    modalBtnFlex: { flex: 1 },
    moveTaskTitle: { fontSize: 15, lineHeight: 21, color: c.text },
    deleteBtnText: { fontSize: 14, fontWeight: '500', color: c.yellow },
    smallBtn: {
      borderRadius: 6, paddingHorizontal: 12, paddingVertical: 7,
      borderWidth: 1, borderColor: c.border,
      alignItems: 'center', justifyContent: 'center',
    },
    smallBtnPrimary: { backgroundColor: c.yellow, borderColor: c.yellow },
    smallBtnText: { fontSize: 13, fontWeight: '500', color: c.text },
    smallBtnPrimaryText: { fontSize: 13, fontWeight: '600', color: c.onYellow },
    integrationText: { flex: 1, gap: 2 },
    integrationStatus: { fontSize: 13, color: c.muted },
    integrationBtns: { flexDirection: 'row', gap: 8 },
    // Settings > Integrations: 2-column app grid, tap opens the detail.
    integrationGrid: {
      flexDirection: 'row', flexWrap: 'wrap',
      justifyContent: 'space-between', rowGap: 12,
    },
    integrationCard: {
      width: '48%', minHeight: 104,
      backgroundColor: c.card, borderRadius: 10,
      borderWidth: 1, borderColor: c.border,
      padding: 12, gap: 8,
    },
    integrationCardTop: {
      flexDirection: 'row', alignItems: 'flex-start',
      justifyContent: 'space-between',
    },
    integrationCardName: { flex: 1, fontSize: 15, fontWeight: '600', color: c.text },
    integrationCardStatus: { flex: 1, fontSize: 13, color: c.muted },
    integrationStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    statusDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
    statusDotGreen: { backgroundColor: '#30D158' },
    statusDotAmber: { backgroundColor: '#FF9F0A' },
    statusDotGray: { backgroundColor: 'rgba(255,255,255,0.35)' },
    // Integration detail sub-screen.
    integrationDetailBack: { fontSize: 16, fontWeight: '600', color: c.text },
    integrationHero: {
      flexDirection: 'row', alignItems: 'center', gap: 14,
      backgroundColor: c.card, borderRadius: 10,
      borderWidth: 1, borderColor: c.border, padding: 14,
    },
    integrationHeroName: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3, color: c.text },
    integrationHeroStatus: { flex: 1 },
    integrationActions: { gap: 10 },
    integrationStatusBox: { paddingVertical: 14, gap: 8 },
    integrationStatusLine: { fontSize: 14, lineHeight: 20, color: c.muted },
    integrationSlackLinkRow: {
      flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 12,
    },
    integrationOptionRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12,
    },
    integrationOptionBlock: { paddingVertical: 12, gap: 10 },
    integrationOptionLabel: { fontSize: 15, color: c.text },
    integrationOptionInput: { flexGrow: 0, alignSelf: 'stretch', minHeight: 48 },
    webhookBox: { paddingVertical: 14, gap: 10 },
    // Settings > Advanced > Webhook & API (collapsed row + expanded body).
    webhookDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.yellow },
    chevronOpen: { transform: [{ rotate: '90deg' }] },
    webhookBody: {
      borderTopWidth: 1, borderTopColor: c.border,
      paddingTop: 14, paddingBottom: 14, gap: 12,
    },
    webhookLabel: {
      fontSize: 11, fontWeight: '600', letterSpacing: 0.8,
      textTransform: 'uppercase', color: c.faint,
    },
    webhookHint: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: c.yellow },
    webhookDevRow: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      borderTopWidth: 1, borderTopColor: c.border, paddingTop: 12, marginTop: 2,
    },
    webhookDevText: { fontSize: 14, fontWeight: '600', color: c.muted },
    webhookDevBody: { gap: 10 },
    webhookPresets: { lineHeight: 20 },
    webhookCode: {
      fontSize: 12, lineHeight: 17, color: c.text, backgroundColor: c.input,
      borderWidth: 1, borderColor: c.border, borderRadius: 6,
      paddingHorizontal: 12, paddingVertical: 10, overflow: 'hidden',
    },
    integrationsError: {
      fontSize: 13, lineHeight: 18, fontWeight: '600', color: c.yellow, marginHorizontal: 4,
    },

    settingsHeader: { marginBottom: 4 },
    backRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    backArrow: { fontSize: 20, fontWeight: '500', color: c.muted },
    settingsTitle: { fontSize: 24, fontWeight: '700', letterSpacing: -0.4, color: c.text },

    section: { gap: 6 },
    sectionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    infoBtn: { paddingHorizontal: 4, paddingVertical: 2 },
    infoBtnText: { fontSize: 15, lineHeight: 18, color: c.faint },
    hintRow: { flexDirection: 'row', justifyContent: 'flex-end' },
    labelRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    navSpacer: { flex: 1 },
    sectionLabel: {
      fontSize: 11, fontWeight: '600', letterSpacing: 0.8,
      textTransform: 'uppercase', color: c.faint, marginLeft: 2,
    },
    sectionCard: {
      backgroundColor: c.card, borderRadius: 10, borderWidth: 1, borderColor: c.border,
      paddingHorizontal: 14, paddingVertical: 4,
    },
    nativeActions: { paddingVertical: 14, gap: 10 },
    nativeStatusError: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: c.yellow },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    rowDivider: { borderBottomWidth: 1, borderBottomColor: c.border },
    rowTitle: { flex: 1, fontSize: 15, lineHeight: 20, color: c.text },
    rowValue: { fontSize: 14, color: c.muted },
    chevron: { fontSize: 16, color: c.faint },
    bodyText: { fontSize: 15, lineHeight: 22, color: c.text, paddingVertical: 12 },
    optionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    radio: {
      width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: c.faint,
      alignItems: 'center', justifyContent: 'center',
    },
    radioOn: { backgroundColor: c.yellow, borderColor: c.yellow },
    radioTick: { fontSize: 12, fontWeight: '800', color: c.onYellow },
    docUpdated: { fontSize: 13, color: c.faint, marginHorizontal: 4 },
    docCard: {
      backgroundColor: c.card, borderRadius: 10, borderWidth: 1, borderColor: c.border,
      paddingHorizontal: 16, paddingVertical: 4,
    },
    docSection: { paddingVertical: 14, gap: 6 },
    docDivider: { borderTopWidth: 1, borderTopColor: c.border },
    docHeading: { fontSize: 16, fontWeight: '600', color: c.text },
    docBody: { fontSize: 15, lineHeight: 22, color: c.muted },

    profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 6 },
    avatar: {
      width: 44, height: 44, borderRadius: 22, overflow: 'hidden',
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border,
    },
    avatarImg: { width: '100%', height: '100%' },
    profileText: { flex: 1, gap: 2 },
    profileName: { fontSize: 16, fontWeight: '600', color: c.text },
    profileSub: { fontSize: 13, color: c.muted },
    profileEditBlock: { paddingVertical: 14, gap: 12 },
    profileEmailRow: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      borderTopWidth: 1, borderTopColor: c.border, paddingTop: 12,
    },
    deviceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    deviceNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    thisDeviceBadge: {
      borderRadius: 4, backgroundColor: c.chipOnBg,
      paddingHorizontal: 7, paddingVertical: 2, flexShrink: 0,
    },
    thisDeviceBadgeText: { fontSize: 11, fontWeight: '600', color: c.chipOnText },

    authContent: {
      flexGrow: 1, paddingHorizontal: 20, paddingTop: 52, paddingBottom: 32,
      alignItems: 'center', gap: 12,
    },
    langToggle: { alignSelf: 'flex-end', paddingVertical: 4, paddingHorizontal: 8 },
    langToggleText: { fontSize: 14, fontWeight: '500', color: c.muted },
    // Duck peek logo (1354x841), same size on login, paywall, device-limit.
    authDuck: { width: 140, height: 87, marginTop: 4, alignSelf: 'center' },
    authTitle: { fontSize: 30, fontWeight: '700', letterSpacing: -0.4, color: c.text },
    authTagline: { fontSize: 15, color: c.muted, textAlign: 'center' },
    authLoading: { alignItems: 'center', gap: 12, marginTop: 24 },
    authCard: {
      alignSelf: 'stretch', marginTop: 14, gap: 10,
      backgroundColor: c.card, borderRadius: 10, borderWidth: 1, borderColor: c.border,
      padding: 16,
    },
    authHeading: { fontSize: 17, fontWeight: '600', color: c.text, textAlign: 'center' },
    authSubtext: { fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' },
    codeInput: { textAlign: 'center', fontSize: 20, fontWeight: '600', letterSpacing: 8 },
    textLink: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 8 },
    textLinkText: { fontSize: 14, fontWeight: '500', color: c.yellow },
    oauthBtn: {
      backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, borderRadius: 7,
      paddingVertical: 12, alignItems: 'center',
    },
    oauthBtnText: { fontSize: 15, fontWeight: '500', color: c.text },
    dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
    dividerLine: { flex: 1, height: 1, backgroundColor: c.border },
    dividerText: { fontSize: 13, fontWeight: '600', color: c.faint },
    authInput: {
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border, borderRadius: 7,
      paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.text,
    },
    primaryBtn: {
      backgroundColor: c.yellow, borderRadius: 7,
      paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center',
    },
    primaryBtnText: { fontSize: 15, fontWeight: '600', color: c.onYellow },
    secondaryBtn: {
      backgroundColor: c.hover, borderWidth: 1, borderColor: c.border, borderRadius: 7,
      paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center',
    },
    secondaryBtnText: { fontSize: 15, fontWeight: '500', color: c.text },
    authError: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: c.yellow, textAlign: 'center' },
    authInfo: { fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' },
    paywallTitle: {
      fontSize: 22, fontWeight: '700', letterSpacing: -0.4, color: c.text, textAlign: 'center',
    },
    priceRow: {
      flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 8,
    },
    paywallPrice: { fontSize: 44, fontWeight: '700', letterSpacing: -1, color: c.yellow },
    paywallOnce: { fontSize: 15, fontWeight: '500', color: c.muted },
    benefits: { gap: 10, paddingVertical: 6, paddingHorizontal: 4 },
    benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    benefitCheck: {
      width: 20, height: 20, borderRadius: 6, backgroundColor: c.yellow,
      alignItems: 'center', justifyContent: 'center',
    },
    benefitCheckText: { fontSize: 11, fontWeight: '800', color: c.onYellow },
    benefitText: { flex: 1, fontSize: 15, color: c.text },
    paywallBody: {
      fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center', paddingHorizontal: 8,
    },
    logoutLink: { alignSelf: 'center', marginTop: 4, paddingVertical: 8, paddingHorizontal: 8 },
    logoutLinkText: { fontSize: 14, fontWeight: '500', color: c.muted },

    // Switch pinned to the right edge of its row: grey track + white
    // knob when off, yellow track + black knob when on.
    toggle: {
      width: 44, height: 26, borderRadius: 13, padding: 3,
      backgroundColor: c.toggleOff, justifyContent: 'center',
      borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
      marginLeft: 'auto', flexShrink: 0,
    },
    toggleOn: { backgroundColor: c.yellow, borderColor: c.yellow },
    toggleKnob: { width: 18, height: 18, borderRadius: 9, backgroundColor: c.text },
    toggleKnobOn: { alignSelf: 'flex-end', backgroundColor: c.onYellow },

    backBtn: {
      marginTop: 24,
      backgroundColor: c.yellow,
      borderRadius: 7,
      paddingHorizontal: 18,
      paddingVertical: 11,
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
    wallpaperDate: { fontSize: 19, fontWeight: '600', color: c.text },
    wallpaperCard: {
      alignSelf: 'stretch',
      marginTop: 20,
      backgroundColor: c.card,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.border,
      padding: 18,
      gap: 12,
    },
    wallpaperTask: { fontSize: 16, color: c.text },
    wallpaperTaskRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    wallpaperTaskTitle: { fontSize: 16, color: c.text, flexShrink: 1, minWidth: 48 },
    wallpaperMore: { fontSize: 14, fontWeight: '600', color: c.muted },
    wallpaperCountdown: {
      marginTop: 10, fontSize: 16, fontWeight: '700', color: c.yellow,
      alignSelf: 'stretch',
    },
    wallpaperPinnedNote: {
      marginTop: 6, fontSize: 15, color: c.text, alignSelf: 'stretch',
    },
    wallpaperBrand: {
      marginTop: 20,
      fontSize: 13,
      fontWeight: '600',
      letterSpacing: -0.2,
      color: c.muted,
    },

    // Toasts: manual-action feedback, bottom-right, auto-dismiss ~3s.
    toastStack: {
      position: 'absolute', right: 16, bottom: 28, left: 16,
      alignItems: 'flex-end', gap: 8, zIndex: 50, elevation: 8,
    },
    toast: {
      maxWidth: 320, backgroundColor: c.raised,
      borderWidth: 1, borderColor: c.border, borderRadius: 8,
      shadowColor: c.shadow, shadowOpacity: 0.45, shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 }, elevation: 6,
    },
    toastError: { borderColor: c.yellow },
    toastInner: {
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingVertical: 11, paddingLeft: 14, paddingRight: 10,
    },
    toastIcon: {
      width: 18, height: 18, borderRadius: 5, backgroundColor: c.yellow,
      alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    },
    toastIconText: { fontSize: 12, fontWeight: '800', color: c.onYellow, lineHeight: 15 },
    toastText: { flexShrink: 1, fontSize: 14, lineHeight: 19, color: c.text },
    toastClose: { fontSize: 16, lineHeight: 18, color: c.muted, paddingHorizontal: 2 },
  });
}
