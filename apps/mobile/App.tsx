import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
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
type Box = 'now' | 'important' | 'later' | 'someday';
type Page = 'today' | 'settings' | 'lock' | 'privacy' | 'help' | 'language';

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

// Fixed theme: black bg, light-black surfaces, white text, light-yellow accents.
// Values mirror packages/shared/src/theme.ts (single source of truth).
const COLORS: Palette = {
  bg: '#0A0A0A',
  card: '#1C1C1C',
  input: '#0A0A0A',
  text: '#FFFFFF',
  muted: 'rgba(255,255,255,0.62)',
  faint: 'rgba(255,255,255,0.42)',
  border: 'rgba(255,255,255,0.14)',
  yellow: '#F7D774',
  onYellow: '#0A0A0A',
  chipOnBg: '#F7D774',
  chipOnText: '#0A0A0A',
  track: 'rgba(255,255,255,0.18)',
  toggleOff: '#1C1C1C',
  shadow: '#0A0A0A',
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
    lockNote: 'Preview of your lock-screen wallpaper. Tap the widget or open the app to tick tasks.',
    settings: 'Settings',
    profile: 'Profile',
    localProfile: 'Local profile',
    yourName: 'Your name',
    loginTagline: 'Your day, on every screen.',
    continueGoogle: 'Continue with Google',
    continueGitHub: 'Continue with GitHub',
    or: 'or',
    newHereCreate: 'New here? Create account',
    alreadyHaveSignIn: 'Already have an account? Sign in',
    createCodeHint: "We'll email you a 6-digit code to verify.",
    priceNote: '₹99 once, lifetime. 1 mobile + 1 laptop.',
    name: 'Name',
    email: 'Email',
    password: 'Password',
    passwordHint: 'At least 8 characters.',
    signIn: 'Sign in',
    createAccount: 'Create account',
    forgotPassword: 'Forgot password?',
    backToSignIn: 'Back to sign in',
    back: 'Back',
    resendCode: 'Resend code',
    checkEmail: 'Check your email',
    resetTitle: 'Forgot password',
    forgotBody: "Enter your email and we'll send you a reset link.",
    sendResetLink: 'Send reset link',
    resetLinkSent: 'Reset link sent. Check your email.',
    codeSentTo: 'Enter the 6-digit code sent to {email}.',
    code: '123456',
    verify: 'Verify & continue',
    codeSent: 'Code sent. Check your email.',
    devCode: 'Dev code',
    signInFailed: 'Sign-in failed. Try again.',
    invalidCredentials: 'Wrong email or password.',
    passwordNotSet:
      'This account has no password yet. Tap “Forgot password?” to set one, or continue with Google/GitHub.',
    oauthCancelled: 'Sign-in cancelled.',
    networkError: 'Could not reach the YoloDay server ({url}). Check your connection.',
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
      'Sync mobile + laptop',
      '1 mobile + 1 laptop included',
    ],
    paywallBody: 'No trial. No subscription. Yours forever.',
    getLifetime: 'Get Lifetime — ₹99',
    paidRefresh: "I've paid — refresh",
    stillUnpaid: 'No payment found yet for this account.',
    logout: 'Log out',
    lifetime: 'Lifetime',
    deviceLimitTitle: 'Another mobile is linked',
    deviceLimitBody: 'Your account allows 1 mobile. Replace the other mobile with this one?',
    replaceDevice: 'Replace other mobile',
    lockScreen: 'Lock screen',
    wallpaper: 'Auto-update wallpaper',
    widget: 'Widget',
    screensaver: 'Screensaver while charging',
    lockNoteSettings: 'Wallpaper shows your day. Tap the widget or screensaver to open YoloDay and tick tasks.',
    setLockNow: 'Set lock screen wallpaper now',
    setHomeLock: 'Set home + lock wallpaper',
    wallpaperUpdated: 'Updated.',
    wallpaperFailed: 'Could not set wallpaper.',
    nativeUnavailable: 'Needs YoloDay dev/production build — not available in Expo Go',
    widgetGuide: 'Widget: long-press home screen > Widgets > YoloDay',
    screensaverGuide: 'Screensaver: Android Settings > Display > Screen saver > YoloDay',
    openScreensaverSettings: 'Open screen saver settings',
    selectScreensaver: 'Select YoloDay as screen saver',
    screensaverSettingsFailed: 'Could not open screen saver settings.',
    notifications: 'Notifications',
    morning: 'Daily morning summary',
    reminders: 'Task reminders',
    appearance: 'Appearance',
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
      { h: 'What we store', b: 'Your tasks, profile, language, and settings are stored on this device and synced to your YoloDay account so your mobile and laptop stay in step. YoloDay also works offline; changes sync when you are back online.' },
      { h: "What we don't collect", b: 'We do not collect analytics, advertising identifiers, location, contacts, or usage tracking. There are no ads and no third-party trackers in the app.' },
      { h: 'Sync and integrations', b: 'If you connect services such as Google Calendar, Slack, Confluence, or Jira from the YoloDay desktop app, access is granted through official OAuth sign-in — we never see or store your password. Only the events and items needed to build your day are read, and you can disconnect a service at any time.' },
      { h: 'Permissions', b: 'Notifications are used only for your morning summary and task reminders. Wallpaper access is used only to set your lock-screen day when auto-update is on. Each permission can be turned off in Settings or in your phone settings.' },
      { h: 'Your control', b: 'You can edit or delete any task at any time. Deleting the app permanently deletes all data stored on this device. If you use sync, disconnecting a service stops all further access to it.' },
      { h: 'Contact', b: 'Questions about privacy? Reach us from the YoloDay website. We will update this page whenever our practices change.' },
    ],
    helpSections: [
      { h: 'Getting started', b: 'YoloDay shows one day at a time. Add what matters, keep it visible on your lock screen, and tick things off as you go. Sign in, unlock Lifetime once (₹99), and your day syncs across 1 mobile + 1 laptop.' },
      { h: 'Adding tasks', b: 'Type in the Add a task field, choose a box, and tap Add. Tap any task to tick it off; tap again to undo. Your tasks are saved automatically on this device and synced to your account.' },
      { h: 'The four boxes', b: 'Now — focus first. Important — must happen today. Later — when you are free. Someday — no rush. Keeping Now small is the secret: three tasks maximum is a good rule.' },
      { h: 'Lock screen', b: 'Your day can be set as lock-screen wallpaper so it is the first thing you see. The wallpaper is an image, so tasks cannot be ticked there — tick them in the app — tapping the widget or screensaver opens YoloDay. The wallpaper refreshes automatically when your tasks change.' },
      { h: 'Widget', b: 'Add the YoloDay widget to your home screen to see today at a glance. Tap it to open YoloDay and tick tasks. Long-press your home screen, choose Widgets, and select YoloDay.' },
      { h: 'Screensaver', b: 'While your phone is charging, the screensaver shows your day full-screen. Tap it to open YoloDay and tick tasks. Turn it on in Android Settings > Display > Screen saver > YoloDay.' },
      { h: 'Language', b: 'Open Settings, then Appearance. Choose English or Hindi language. Changes apply immediately and are remembered.' },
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
    loginTagline: 'आपका दिन, हर स्क्रीन पर।',
    continueGoogle: 'Google से जारी रखें',
    continueGitHub: 'GitHub से जारी रखें',
    or: 'या',
    newHereCreate: 'नए हैं? खाता बनाएँ',
    alreadyHaveSignIn: 'पहले से खाता है? साइन इन करें',
    createCodeHint: 'सत्यापन के लिए हम आपको 6-अंकों का कोड ईमेल करेंगे।',
    priceNote: '₹99 एक बार, लाइफ़टाइम। 1 मोबाइल + 1 लैपटॉप।',
    name: 'नाम',
    email: 'ईमेल',
    password: 'पासवर्ड',
    passwordHint: 'कम से कम 8 अक्षर।',
    signIn: 'साइन इन करें',
    createAccount: 'खाता बनाएँ',
    forgotPassword: 'पासवर्ड भूल गए?',
    backToSignIn: 'साइन इन पर वापस',
    back: 'वापस',
    resendCode: 'कोड फिर भेजें',
    checkEmail: 'अपना ईमेल देखें',
    resetTitle: 'पासवर्ड भूल गए',
    forgotBody: 'अपना ईमेल डालें, हम आपको रीसेट लिंक भेजेंगे।',
    sendResetLink: 'रीसेट लिंक भेजें',
    resetLinkSent: 'रीसेट लिंक भेजा गया। अपना ईमेल देखें।',
    codeSentTo: '{email} पर भेजा गया 6-अंकों का कोड डालें।',
    code: '123456',
    verify: 'सत्यापित करें और जारी रखें',
    codeSent: 'कोड भेजा गया। अपना ईमेल देखें।',
    devCode: 'Dev कोड',
    signInFailed: 'साइन-इन विफल रहा। फिर प्रयास करें।',
    invalidCredentials: 'ईमेल या पासवर्ड गलत है।',
    passwordNotSet:
      'इस खाते का अभी पासवर्ड नहीं है। पासवर्ड सेट करने के लिए “पासवर्ड भूल गए?” पर टैप करें, या Google/GitHub से जारी रखें।',
    oauthCancelled: 'साइन-इन रद्द किया गया।',
    networkError: 'YoloDay सर्वर ({url}) तक नहीं पहुँच सके। अपना कनेक्शन जाँचें।',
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
      'मोबाइल + लैपटॉप सिंक',
      '1 मोबाइल + 1 लैपटॉप शामिल',
    ],
    paywallBody: 'कोई ट्रायल नहीं। कोई सब्सक्रिप्शन नहीं। हमेशा आपका।',
    getLifetime: 'Lifetime लें — ₹99',
    paidRefresh: 'भुगतान कर दिया — रिफ़्रेश करें',
    stillUnpaid: 'इस खाते के लिए अभी भुगतान नहीं मिला।',
    logout: 'लॉग आउट',
    lifetime: 'Lifetime',
    deviceLimitTitle: 'एक अन्य मोबाइल जुड़ा है',
    deviceLimitBody: 'आपके खाते में 1 मोबाइल अनुमत है। अन्य मोबाइल को इससे बदलें?',
    replaceDevice: 'अन्य मोबाइल बदलें',
    lockScreen: 'लॉक स्क्रीन',
    wallpaper: 'वॉलपेपर अपने आप बदलें',
    widget: 'विजेट',
    screensaver: 'चार्जिंग पर स्क्रीनसेवर',
    lockNoteSettings: 'वॉलपेपर आपका दिन दिखाता है। कार्य विजेट या स्क्रीनसेवर से टिक करें।',
    setLockNow: 'लॉक स्क्रीन वॉलपेपर अभी सेट करें',
    setHomeLock: 'होम + लॉक वॉलपेपर सेट करें',
    wallpaperUpdated: 'अपडेट हो गया।',
    wallpaperFailed: 'वॉलपेपर सेट नहीं हो सका।',
    nativeUnavailable: 'YoloDay dev/production build चाहिए — Expo Go में उपलब्ध नहीं है',
    widgetGuide: 'विजेट: होम स्क्रीन को देर तक दबाएँ > Widgets > YoloDay',
    screensaverGuide: 'स्क्रीनसेवर: Android Settings > Display > Screen saver > YoloDay',
    openScreensaverSettings: 'स्क्रीन सेवर सेटिंग्स खोलें',
    selectScreensaver: 'YoloDay को स्क्रीन सेवर के रूप में चुनें',
    screensaverSettingsFailed: 'स्क्रीन सेवर सेटिंग्स नहीं खुल सकीं।',
    notifications: 'सूचनाएँ',
    morning: 'रोज़ सुबह का सारांश',
    reminders: 'कार्य अनुस्मारक',
    appearance: 'रूप',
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
      { h: 'हम क्या संग्रहीत करते हैं', b: 'आपके कार्य, प्रोफ़ाइल, भाषा और सेटिंग्स इस डिवाइस पर संग्रहीत होते हैं और आपके YoloDay खाते से सिंक होते हैं ताकि मोबाइल और लैपटॉप एक साथ रहें। YoloDay ऑफ़लाइन भी काम करता है; बदलाव ऑनलाइन होने पर सिंक होते हैं।' },
      { h: 'हम क्या एकत्र नहीं करते', b: 'हम एनालिटिक्स, विज्ञापन पहचानकर्ता, स्थान, संपर्क या उपयोग ट्रैकिंग एकत्र नहीं करते। ऐप में कोई विज्ञापन और कोई थर्ड-पार्टी ट्रैकर नहीं है।' },
      { h: 'सिंक और एकीकरण', b: 'यदि आप YoloDay डेस्कटॉप ऐप से Google Calendar, Slack, Confluence या Jira जैसी सेवाएँ जोड़ते हैं, तो पहुँच आधिकारिक OAuth साइन-इन से मिलती है — हम आपका पासवर्ड कभी नहीं देखते या संग्रहीत नहीं करते। केवल आपके दिन के लिए आवश्यक इवेंट और आइटम पढ़े जाते हैं, और आप किसी भी समय सेवा डिस्कनेक्ट कर सकते हैं।' },
      { h: 'अनुमतियाँ', b: 'सूचनाएँ केवल आपके सुबह के सारांश और कार्य अनुस्मारक के लिए उपयोग होती हैं। वॉलपेपर पहुँच केवल तब उपयोग होती है जब ऑटो-अपडेट चालू हो और आपका लॉक-स्क्रीन दिन सेट करना हो। प्रत्येक अनुमति सेटिंग्स या फ़ोन सेटिंग्स में बंद की जा सकती है।' },
      { h: 'आपका नियंत्रण', b: 'आप किसी भी कार्य को कभी भी बदल या हटा सकते हैं। ऐप हटाने से इस डिवाइस पर संग्रहीत सारा डेटा स्थायी रूप से हट जाता है। यदि आप सिंक उपयोग करते हैं, तो सेवा डिस्कनेक्ट करने से उसकी आगे की पहुँच बंद हो जाती है।' },
      { h: 'संपर्क', b: 'गोपनीयता पर प्रश्न हैं? YoloDay वेबसाइट से हमसे संपर्क करें। हमारी प्रथाएँ बदलने पर हम यह पृष्ठ अपडेट करेंगे।' },
    ],
    helpSections: [
      { h: 'शुरुआत करें', b: 'YoloDay एक बार में एक दिन दिखाता है। जो महत्वपूर्ण है वह जोड़ें, उसे लॉक स्क्रीन पर दृश्य रखें, और काम होते ही टिक करें। साइन इन करें, एक बार Lifetime (₹99) अनलॉक करें, और आपका दिन 1 मोबाइल + 1 लैपटॉप पर सिंक रहेगा।' },
      { h: 'कार्य जोड़ना', b: 'कार्य जोड़ें फ़ील्ड में लिखें, बॉक्स चुनें और जोड़ें पर टैप करें। किसी कार्य को टिक करने के लिए उस पर टैप करें; वापस करने के लिए फिर टैप करें। आपके कार्य इस डिवाइस पर अपने आप सहेजे जाते हैं और आपके खाते से सिंक होते हैं।' },
      { h: 'चार बॉक्स', b: 'अभी — पहले ध्यान दें। महत्वपूर्ण — आज होना ही चाहिए। बाद में — समय मिलने पर। कभी — कोई जल्दी नहीं। अभी बॉक्स छोटा रखना ही रहस्य है: अधिकतम तीन कार्य अच्छा नियम है।' },
      { h: 'लॉक स्क्रीन', b: 'आपका दिन लॉक-स्क्रीन वॉलपेपर के रूप में सेट किया जा सकता है ताकि वह सबसे पहले दिखे। वॉलपेपर एक छवि है, इसलिए वहाँ कार्य टिक नहीं हो सकते — उन्हें ऐप में टिक करें — विजेट या स्क्रीनसेवर पर टैप करने से YoloDay खुलेगा। कार्य बदलने पर वॉलपेपर अपने आप ताज़ा होता है।' },
      { h: 'विजेट', b: 'आज का दिन एक नज़र में देखने के लिए होम स्क्रीन पर YoloDay विजेट जोड़ें। होम स्क्रीन को देर तक दबाएँ, विजेट चुनें और YoloDay चुनें।' },
      { h: 'स्क्रीनसेवर', b: 'फ़ोन चार्ज होते समय स्क्रीनसेवर आपका दिन पूरी स्क्रीन पर दिखाता है। कार्य टिक करने के लिए टैप करके YoloDay खोलें। इसे Android Settings > Display > Screen saver > YoloDay में चालू करें।' },
      { h: 'भाषा', b: 'सेटिंग्स खोलें, फिर रूप चुनें। English या हिन्दी भाषा चुनें। बदलाव तुरंत लागू होते हैं और याद रखे जाते हैं।' },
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
  /** Epoch ms of last edit; 0 = untouched local seed (never pushed). */
  updatedAt: number;
}

const BOX_IDS: Box[] = ['now', 'important', 'later', 'someday'];

function formatDateLabel(lang: Lang): string {
  return new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

const seed: Task[] = [
  { id: '1', title: 'Review pull requests', box: 'now', done: false, updatedAt: 0 },
  { id: '2', title: 'Team standup — 11:00', box: 'important', done: false, updatedAt: 0 },
  { id: '3', title: 'Update project docs', box: 'later', done: false, updatedAt: 0 },
  { id: '4', title: 'Learn a new framework', box: 'someday', done: true, updatedAt: 0 },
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
  entitlement?: { lifetime?: boolean };
  lifetime?: boolean;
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
  const box = BOX_IDS.includes(obj.box as Box) ? (obj.box as Box) : 'now';
  let updatedAt = 0;
  if (typeof obj.updatedAt === 'number') updatedAt = obj.updatedAt;
  else if (typeof obj.updatedAt === 'string') updatedAt = Date.parse(obj.updatedAt) || 0;
  return { id: obj.id, title: obj.title, box, done: Boolean(obj.done), updatedAt };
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
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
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
      .map((task) => [task.id, task.title, task.box, task.done, task.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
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
  const [nativeStatus, setNativeStatus] = useState<
    { kind: 'updated' | 'failed'; detail?: string; message?: string } | null
  >(null);
  const [screensaverHint, setScreensaverHint] = useState(false);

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

  const c = COLORS;
  const t: Strings = STRINGS[lang];
  // Network failures name the API URL attempted, to make misconfiguration
  // (wrong env / unreachable host) obvious from the error alone.
  const networkError = t.networkError.replace('{url}', API_URL);
  const styles = useMemo(() => makeStyles(c), [c]);
  // Static per launch: the native module ships with the build, not at runtime.
  const nativeAvailable = isNativeAvailable();

  const setAuth = (next: AuthState) => {
    authStateRef.current = next;
    setAuthState(next);
  };

  const persistAuth = async (token: string, nextUser: User | null) => {
    tokenRef.current = token;
    userRef.current = nextUser;
    setUser(nextUser);
    if (nextUser?.name) setName(nextUser.name);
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
      }),
    ).catch(() => {});
  };

  const clearAuth = async () => {
    tokenRef.current = null;
    userRef.current = null;
    syncReadyRef.current = false;
    lastSyncedSignatureRef.current = null;
    lastRemoteUpdatedAtRef.current = 0;
    setUser(null);
    // Drop native background-sync credentials + cancel WorkManager, so a
    // logged-out phone never keeps pulling the previous account's tasks.
    void clearBackgroundSyncConfig();
    await AsyncStorage.multiRemove([AUTH_KEY, SYNC_KEY]).catch(() => {});
  };

  /** Manual logout flushes pending task edits first; local tasks are then
   *  cleared so the next account on this phone never sees/merges them. */
  const logout = async () => {
    const token = tokenRef.current;
    if (token && isLifetime(userRef.current) && syncReadyRef.current) {
      try {
        await apiFetch('/api/tasks', {
          method: 'PUT',
          token,
          body: {
            tasks: tasksRef.current.filter((task) => task.updatedAt > 0),
            ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
          },
        });
      } catch {
        // Offline logout still proceeds; server copy remains.
      }
    }
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    await clearAuth();
    setTasks([]);
    tasksRef.current = [];
    setAuthView('signin');
    setAuthName('');
    setPassword('');
    setCode('');
    setDevCode(null);
    setAuthError(null);
    setAuthInfo(null);
    setPage('today');
    setAuth('login');
  };

  const pushTasks = async () => {
    const token = tokenRef.current;
    if (!token || !isLifetime(userRef.current) || authStateRef.current !== 'ready') return;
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
        ? [...remote].sort((a, b) => b.updatedAt - a.updatedAt)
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
        }
        deviceIdRef.current = rawDevice || Crypto.randomUUID();
        if (!rawDevice) {
          await AsyncStorage.setItem(DEVICE_KEY, deviceIdRef.current).catch(() => {});
        }
      } catch {
        // Corrupt storage: keep defaults.
        if (!deviceIdRef.current) deviceIdRef.current = Crypto.randomUUID();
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
    if (!loaded.current) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ tasks, settings, lang, name }),
    ).catch(() => {});
  }, [tasks, settings, lang, name]);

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
        const options = { dateLabel: formatDateLabel(lang), boxNames: t.boxes };
        // Widget/screensaver SharedPreferences and wallpaper render run
        // concurrently: screensaver must not wait on bitmap rendering.
        const jobs: Promise<{ ok: boolean; error?: string }>[] = [];
        if (settings.widget || settings.screensaver) jobs.push(updateWidget(tasks, options));
        if (settings.wallpaper) jobs.push(setWallpaper(tasks, 'lock', options));
        const results = await Promise.all(jobs);
        debugSync('native updated', results.map((r) => r.ok));
        const failedResult = results.find((r) => !r.ok);
        const failed = Boolean(failedResult);
        const failure = failedResult?.error;
        if (cancelled) return;
        setNativeStatus(
          failed ? { kind: 'failed', detail: failure } : { kind: 'updated' },
        );
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // t.boxes is derived from lang; re-arm on the inputs that change output.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, settings.wallpaper, settings.widget, settings.screensaver, lang, authState, nativeAvailable]);

  // Background sync config for the native WorkManager worker: SSE/poll
  // die when Android suspends or kills the JS process, which is exactly
  // when the lock wallpaper/screensaver matter. Writing token + toggles
  // to native prefs lets the worker pull /api/tasks itself (15-min
  // periodic floor) and refresh wallpaper/widget/screensaver. Rewritten
  // on login, entitlement change, toggle flip and language change;
  // cleared on logout (clearAuth) and whenever the gate is not ready.
  useEffect(() => {
    if (!loaded.current || !nativeAvailable) return;
    if (authState === 'loading') return; // session restore decides first
    const token = tokenRef.current;
    if (authState !== 'ready' || !isLifetime(user) || !token) {
      void clearBackgroundSyncConfig();
      return;
    }
    void setBackgroundSyncConfig({
      token,
      apiUrl: API_URL,
      deviceId: deviceIdRef.current,
      wallpaper: settings.wallpaper,
      widget: settings.widget,
      screensaver: settings.screensaver,
      lang,
      boxNames: t.boxes,
    }).then((result) => debugSync('background sync config', result.ok));
    // t.boxes is derived from lang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    authState,
    user,
    settings.wallpaper,
    settings.widget,
    settings.screensaver,
    lang,
    nativeAvailable,
  ]);

  // Realtime sync while signed in with Lifetime: SSE stream for instant
  // laptop -> phone updates, a 60s poll as fallback (covers stream
  // failure, background suspension, and a backend without the stream
  // endpoint yet), and a pull on foreground. Cleanup on logout/paywall
  // closes the stream and stops the poll. Remote changes land via
  // applyRemoteTasks -> setTasks, which re-triggers the native
  // wallpaper/widget/screensaver effect above.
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
        if (event.type !== 'ready' && event.type !== 'tasks-updated') return;
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        const stamp = parseStamp(data.updatedAt);
        if (
          event.type === 'tasks-updated' &&
          typeof data.originDeviceId === 'string' &&
          data.originDeviceId === deviceIdRef.current
        ) {
          // Our own change echoed back: just note the server stamp.
          if (stamp > lastRemoteUpdatedAtRef.current) {
            lastRemoteUpdatedAtRef.current = stamp;
            persistSyncMeta();
          }
          return;
        }
        debugSync('stream event', event.type, data.updatedAt);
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
          // ready (catch-up) or payload-less event: pull canonical state.
          void pullTasks(token, stamp);
        }
      },
    });
    const poll = setInterval(() => {
      void pullTasks(token);
    }, 60_000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void pullTasks(token);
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
    } finally {
      setBusy(null);
    }
  };

  const flip = (key: keyof SettingsState) =>
    setSettings((v) => ({ ...v, [key]: !v[key] }));

  /**
   * Android cannot enable a screensaver for the user, so turning the
   * toggle on (or tapping the button) opens the system screen saver
   * settings and tells the user to pick YoloDay there. In Expo Go the
   * native module is absent and the honest fallback message shows instead.
   */
  const openScreensaver = async () => {
    setScreensaverHint(true);
    if (Platform.OS === 'android') {
      ToastAndroid.show(t.selectScreensaver, ToastAndroid.LONG);
    }
    const result = await openScreensaverSettings();
    if (result.ok) {
      setNativeStatus(null);
    } else {
      setNativeStatus({
        kind: 'failed',
        message:
          result.code === 'unavailable'
            ? t.nativeUnavailable
            : `${t.screensaverSettingsFailed}${result.error ? ` ${result.error}` : ''}`,
      });
    }
  };

  const toggleScreensaver = () => {
    const turningOn = !settings.screensaver;
    setSettings((v) => ({ ...v, screensaver: turningOn }));
    if (turningOn) {
      void openScreensaver();
    } else {
      // Turning off never opens system settings.
      setScreensaverHint(false);
    }
  };

  const applyWallpaper = async (target: WallpaperTarget) => {
    if (nativeBusy !== null) return;
    if (!nativeAvailable) {
      setNativeStatus({ kind: 'failed', detail: t.nativeUnavailable });
      return;
    }
    setNativeBusy(target);
    setNativeStatus(null);
    try {
      const result = await setWallpaper(tasks, target, {
        dateLabel: formatDateLabel(lang),
        boxNames: t.boxes,
      });
      setNativeStatus(
        result.ok ? { kind: 'updated' } : { kind: 'failed', detail: result.error },
      );
    } finally {
      setNativeBusy(null);
    }
  };

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((v) => [
      { id: Crypto.randomUUID(), title, box, done: false, updatedAt: Date.now() },
      ...v,
    ]);
    setDraft('');
  };

  const toggleTask = (id: string) =>
    setTasks((v) =>
      v.map((task) =>
        task.id === id ? { ...task, done: !task.done, updatedAt: Date.now() } : task,
      ),
    );

  const done = tasks.filter((task) => task.done).length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const today = formatDateLabel(lang);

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
              <Text style={styles.authTagline}>{t.loginTagline}</Text>
              <View style={styles.authCard}>
                {authView === 'signin' && (
                  <>
                    <Text style={styles.authHeading}>{t.signIn}</Text>
                    <TextInput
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
                      <Text style={styles.textLinkText}>{t.newHereCreate}</Text>
                    </Pressable>
                  </>
                )}

                {authView === 'create' && (
                  <>
                    <Text style={styles.authHeading}>{t.createAccount}</Text>
                    <TextInput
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
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t.password}
                      placeholderTextColor={c.faint}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="new-password"
                      returnKeyType="done"
                      onSubmitEditing={() => void signUp()}
                      style={styles.authInput}
                    />
                    <Text style={styles.fieldHint}>{t.passwordHint}</Text>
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
                    <Text style={styles.authSubtext}>{t.createCodeHint}</Text>
                    {dividerAndProviders}
                    <Pressable
                      onPress={() => switchAuthView('signin')}
                      disabled={busy !== null}
                      hitSlop={8}
                      style={styles.textLink}
                    >
                      <Text style={styles.textLinkText}>{t.alreadyHaveSignIn}</Text>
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
                    <Text style={styles.authSubtext}>{t.forgotBody}</Text>
                    <TextInput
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

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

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
                <Text style={styles.profileSub}>
                  {user?.email ?? t.localProfile}
                  {isLifetime(user) ? ` · ${t.lifetime}` : ''}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={() => void logout()}
              style={({ pressed }) => [styles.logoutRow, pressed && styles.pressed]}
            >
              <Text style={styles.logoutRowText}>{t.logout}</Text>
            </Pressable>
          </Section>

          <Section label={t.lockScreen} styles={styles}>
            <Row styles={styles} title={t.wallpaper} right={<Toggle styles={styles} on={settings.wallpaper} onPress={() => flip('wallpaper')} />} />
            <Row styles={styles} title={t.widget} right={<Toggle styles={styles} on={settings.widget} onPress={() => flip('widget')} />} />
            <Row styles={styles} title={t.screensaver} right={<Toggle styles={styles} on={settings.screensaver} onPress={toggleScreensaver} />} />
            <View style={styles.nativeActions}>
              {screensaverHint ? (
                <Text style={styles.screensaverHint}>{t.selectScreensaver}</Text>
              ) : null}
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
              <Pressable
                onPress={() => void openScreensaver()}
                disabled={!nativeAvailable}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  (pressed || !nativeAvailable) && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>{t.openScreensaverSettings}</Text>
              </Pressable>
              {nativeStatus ? (
                <Text
                  style={
                    nativeStatus.kind === 'failed'
                      ? styles.nativeStatusError
                      : styles.nativeStatus
                  }
                >
                  {nativeStatus.message ??
                    (nativeStatus.kind === 'updated'
                      ? t.wallpaperUpdated
                      : `${t.wallpaperFailed}${nativeStatus.detail ? ` ${nativeStatus.detail}` : ''}`)}
                </Text>
              ) : null}
              {!nativeAvailable ? (
                <Text style={styles.nativeStatusError}>{t.nativeUnavailable}</Text>
              ) : null}
            </View>
          </Section>
          <Text style={styles.sectionNote}>{t.lockNoteSettings}</Text>
          <Text style={styles.sectionNote}>{t.widgetGuide}</Text>
          <Text style={styles.sectionNote}>{t.screensaverGuide}</Text>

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

      {page === 'language' && (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.settingsHeader}>
            <Pressable onPress={() => setPage('settings')} hitSlop={10} style={styles.backRow}>
              <Text style={styles.backArrow}>←</Text>
              <Text style={styles.settingsTitle}>{t.language}</Text>
            </Pressable>
          </View>
          <View style={styles.sectionCard}>
            {(['en', 'hi'] as Lang[]).map((id, i) => (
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
      left: '50%',
      width: 44,
      height: 28,
      zIndex: 2,
      transform: [{ translateX: -22 }],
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
    nativeActions: { paddingVertical: 14, gap: 10 },
    screensaverHint: {
      fontSize: 14, lineHeight: 19, fontWeight: '600', color: c.text,
      borderWidth: 1, borderColor: c.yellow, borderRadius: 12,
      paddingHorizontal: 12, paddingVertical: 10,
    },
    nativeStatus: { fontSize: 13, lineHeight: 18, color: c.muted },
    nativeStatusError: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: c.yellow },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 15 },
    rowDivider: { borderBottomWidth: 1, borderBottomColor: c.border },
    rowTitle: { flex: 1, fontSize: 16, color: c.text },
    rowValue: { fontSize: 15, color: c.muted },
    chevron: { fontSize: 20, color: c.faint },
    bodyText: { fontSize: 16, lineHeight: 24, color: c.text, paddingVertical: 14 },
    optionRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 17 },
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
    logoutRow: {
      borderTopWidth: 1, borderTopColor: c.border,
      paddingVertical: 15, alignItems: 'center',
    },
    logoutRowText: { fontSize: 16, fontWeight: '600', color: c.yellow },

    authContent: {
      flexGrow: 1, paddingHorizontal: 24, paddingTop: 56, paddingBottom: 32,
      alignItems: 'center', gap: 12,
    },
    langToggle: { alignSelf: 'flex-end', paddingVertical: 4, paddingHorizontal: 8 },
    langToggleText: { fontSize: 14, fontWeight: '600', color: c.muted },
    // Duck peek logo (1354x841), same size on login, paywall, device-limit.
    authDuck: { width: 168, height: 104, marginTop: 4, alignSelf: 'center' },
    authTitle: { fontSize: 36, fontWeight: '800', letterSpacing: -0.5, color: c.text },
    authTagline: { fontSize: 16, color: c.muted, textAlign: 'center' },
    authLoading: { alignItems: 'center', gap: 12, marginTop: 24 },
    authCard: {
      alignSelf: 'stretch', marginTop: 16, gap: 12,
      backgroundColor: c.card, borderRadius: 20, borderWidth: 1, borderColor: c.border,
      padding: 18,
    },
    authHeading: { fontSize: 20, fontWeight: '700', color: c.text, textAlign: 'center' },
    authSubtext: { fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' },
    fieldHint: { fontSize: 13, color: c.faint, marginTop: -6, marginLeft: 4 },
    codeInput: { textAlign: 'center', fontSize: 22, fontWeight: '700', letterSpacing: 8 },
    textLink: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 8 },
    textLinkText: { fontSize: 15, fontWeight: '600', color: c.yellow },
    oauthBtn: {
      backgroundColor: c.bg, borderWidth: 1, borderColor: c.border, borderRadius: 14,
      paddingVertical: 14, alignItems: 'center',
    },
    oauthBtnText: { fontSize: 16, fontWeight: '600', color: c.text },
    dividerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 },
    dividerLine: { flex: 1, height: 1, backgroundColor: c.border },
    dividerText: { fontSize: 13, fontWeight: '600', color: c.faint },
    authInput: {
      backgroundColor: c.input, borderWidth: 1, borderColor: c.border, borderRadius: 14,
      paddingHorizontal: 16, paddingVertical: 13, fontSize: 16, color: c.text,
    },
    primaryBtn: {
      backgroundColor: c.yellow, borderRadius: 14,
      paddingVertical: 14, alignItems: 'center',
    },
    primaryBtnText: { fontSize: 16, fontWeight: '700', color: c.onYellow },
    secondaryBtn: {
      backgroundColor: c.bg, borderWidth: 1, borderColor: c.yellow, borderRadius: 14,
      paddingVertical: 14, alignItems: 'center',
    },
    secondaryBtnText: { fontSize: 16, fontWeight: '600', color: c.yellow },
    authError: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: c.yellow, textAlign: 'center' },
    authInfo: { fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' },
    paywallTitle: {
      fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: c.text, textAlign: 'center',
    },
    priceRow: {
      flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 8,
    },
    paywallPrice: { fontSize: 52, fontWeight: '800', letterSpacing: -1, color: c.yellow },
    paywallOnce: { fontSize: 16, fontWeight: '600', color: c.muted },
    benefits: { gap: 12, paddingVertical: 6, paddingHorizontal: 4 },
    benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    benefitCheck: {
      width: 24, height: 24, borderRadius: 12, backgroundColor: c.yellow,
      alignItems: 'center', justifyContent: 'center',
    },
    benefitCheckText: { fontSize: 13, fontWeight: '800', color: c.onYellow },
    benefitText: { flex: 1, fontSize: 16, color: c.text },
    paywallBody: {
      fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center', paddingHorizontal: 8,
    },
    logoutLink: { alignSelf: 'center', marginTop: 4, paddingVertical: 8, paddingHorizontal: 8 },
    logoutLinkText: { fontSize: 15, fontWeight: '600', color: c.muted, textDecorationLine: 'underline' },

    toggle: {
      width: 50, height: 30, borderRadius: 15, padding: 3,
      backgroundColor: c.toggleOff, justifyContent: 'center',
      borderWidth: 1, borderColor: c.border,
    },
    toggleOn: { backgroundColor: c.yellow },
    toggleKnob: { width: 24, height: 24, borderRadius: 12, backgroundColor: c.yellow },
    toggleKnobOn: { alignSelf: 'flex-end', backgroundColor: c.onYellow },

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
