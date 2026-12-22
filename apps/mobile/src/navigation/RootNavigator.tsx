import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import type { NavigationState, PartialState } from '@react-navigation/native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { FloatingTabBar } from './FloatingTabBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { CalendarScreen } from '../screens/CalendarScreen';
import { DocScreen } from '../screens/DocScreen';
import { IntegrationDetailScreen } from '../screens/IntegrationDetailScreen';
import { LanguageScreen } from '../screens/LanguageScreen';
import { LockScreen } from '../screens/LockScreen';
import { NotesScreen } from '../screens/NotesScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { TagsScreen } from '../screens/TagsScreen';
import { TodayScreen } from '../screens/TodayScreen';
import { COLOR, MOTION, SPACING, TYPE } from '../theme';
import type { Page } from '../types';

// Step 1 navigation: bottom tabs (Today / Calendar / Notes / Settings),
// each with its own native stack. Tags, Profile, Language, lock preview,
// privacy/help and integration detail live under the Settings stack.
// Existing screens and the useYoloDayApp logic hook are unchanged; App.tsx
// syncs the focused route with the hook's `page` state.

export type TodayStackParamList = { TodayHome: undefined };
export type CalendarStackParamList = { CalendarHome: undefined };
export type NotesStackParamList = { NotesHome: undefined };
export type SettingsStackParamList = {
  SettingsHome: undefined;
  Tags: undefined;
  Profile: undefined;
  Language: undefined;
  LockPreview: undefined;
  Privacy: undefined;
  Help: undefined;
  IntegrationDetail: undefined;
};
export type RootTabParamList = {
  TodayTab: undefined;
  CalendarTab: undefined;
  NotesTab: undefined;
  SettingsTab: undefined;
};

const Tab = createBottomTabNavigator<RootTabParamList>();
const TodayStack = createNativeStackNavigator<TodayStackParamList>();
const CalendarStack = createNativeStackNavigator<CalendarStackParamList>();
const NotesStack = createNativeStackNavigator<NotesStackParamList>();
const SettingsStack = createNativeStackNavigator<SettingsStackParamList>();

/** Hook page -> [tab, screen] to navigate to when `page` changes in logic. */
export const ROUTE_FOR_PAGE: Record<Page, [keyof RootTabParamList, string]> = {
  today: ['TodayTab', 'TodayHome'],
  calendar: ['CalendarTab', 'CalendarHome'],
  notes: ['NotesTab', 'NotesHome'],
  settings: ['SettingsTab', 'SettingsHome'],
  tags: ['SettingsTab', 'Tags'],
  profile: ['SettingsTab', 'Profile'],
  language: ['SettingsTab', 'Language'],
  lock: ['SettingsTab', 'LockPreview'],
  privacy: ['SettingsTab', 'Privacy'],
  help: ['SettingsTab', 'Help'],
};

/** Focused leaf route -> hook page (drives settings/profile data loaders). */
export const PAGE_FOR_ROUTE: Record<string, Page> = {
  TodayHome: 'today',
  CalendarHome: 'calendar',
  NotesHome: 'notes',
  SettingsHome: 'settings',
  IntegrationDetail: 'settings',
  Tags: 'tags',
  Profile: 'profile',
  Language: 'language',
  LockPreview: 'lock',
  Privacy: 'privacy',
  Help: 'help',
};

export function focusedRouteName(
  state: NavigationState | PartialState<NavigationState> | undefined,
): string | undefined {
  if (!state || state.index == null) return undefined;
  const route = state.routes[state.index];
  if (!route) return undefined;
  if (route.state) return focusedRouteName(route.state);
  return route.name;
}

/** Safe-area shell for headerless root screens, with tab-switch transition. */
function Shell({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const reduced = useReducedMotion();
  const progress = useSharedValue(1);

  useEffect(() => {
    if (!focused) return;
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, { duration: MOTION.slow });
  }, [focused, reduced, progress]);

  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateY: (1 - progress.value) * SPACING.md },
      { scale: 0.99 + progress.value * 0.01 },
    ],
  }));

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLOR.background,
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <Animated.View style={[{ flex: 1 }, style]}>{children}</Animated.View>
    </View>
  );
}

const stackScreenOptions = {
  headerStyle: { backgroundColor: COLOR.background },
  headerTintColor: COLOR.text,
  headerTitleStyle: { fontSize: TYPE.bodyLarge.fontSize, fontWeight: '600' as const },
  headerShadowVisible: false,
  headerBackButtonDisplayMode: 'minimal' as const,
  contentStyle: { backgroundColor: COLOR.background },
  gestureEnabled: true,
  fullScreenGestureEnabled: true,
};

export function RootNavigator({ app }: { app: YoloDayApp }) {
  const { t } = app;
  return (
    <Tab.Navigator
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{ headerShown: false }}    >
      <Tab.Screen
        name="TodayTab"
        options={{
          tabBarLabel: t.today,
          tabBarAccessibilityLabel: t.today,
        }}
      >
        {() => (
          <TodayStack.Navigator screenOptions={{ ...stackScreenOptions, headerShown: false }}>
            <TodayStack.Screen name="TodayHome">
              {() => (
                <Shell>
                  <TodayScreen {...app} />
                </Shell>
              )}
            </TodayStack.Screen>
          </TodayStack.Navigator>
        )}
      </Tab.Screen>
      <Tab.Screen
        name="CalendarTab"
        options={{
          tabBarLabel: t.calendar,
          tabBarAccessibilityLabel: t.calendar,
        }}
      >
        {() => (
          <CalendarStack.Navigator screenOptions={{ ...stackScreenOptions, headerShown: false }}>
            <CalendarStack.Screen name="CalendarHome">
              {() => (
                <Shell>
                  <CalendarScreen {...app} />
                </Shell>
              )}
            </CalendarStack.Screen>
          </CalendarStack.Navigator>
        )}
      </Tab.Screen>
      <Tab.Screen
        name="NotesTab"
        options={{
          tabBarLabel: t.notes,
          tabBarAccessibilityLabel: t.notes,
        }}
      >
        {() => (
          <NotesStack.Navigator screenOptions={{ ...stackScreenOptions, headerShown: false }}>
            <NotesStack.Screen name="NotesHome">
              {() => (
                <Shell>
                  <NotesScreen {...app} />
                </Shell>
              )}
            </NotesStack.Screen>
          </NotesStack.Navigator>
        )}
      </Tab.Screen>
      <Tab.Screen
        name="SettingsTab"
        options={{
          tabBarLabel: t.settings,
          tabBarAccessibilityLabel: t.settings,
        }}
      >
        {() => (
          <SettingsStack.Navigator screenOptions={stackScreenOptions}>
            <SettingsStack.Screen name="SettingsHome" options={{ headerShown: false }}>
              {() => (
                <Shell>
                  <SettingsScreen {...app} />
                </Shell>
              )}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="Tags" options={{ title: t.tags }}>
              {() => <TagsScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="Profile" options={{ title: t.profile }}>
              {() => <ProfileScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="Language" options={{ title: t.language }}>
              {() => <LanguageScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="LockPreview" options={{ title: t.previewLock }}>
              {() => <LockScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="Privacy" options={{ title: t.privacy }}>
              {() => <DocScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen name="Help" options={{ title: t.help }}>
              {() => <DocScreen {...app} />}
            </SettingsStack.Screen>
            <SettingsStack.Screen
              name="IntegrationDetail"
              options={{ title: app.integrationDetail?.label ?? t.settings }}
            >
              {() =>
                app.integrationDetail ? (
                  <IntegrationDetailScreen {...app} item={app.integrationDetail} />
                ) : (
                  <View style={{ flex: 1, backgroundColor: COLOR.background }} />
                )
              }
            </SettingsStack.Screen>
          </SettingsStack.Navigator>
        )}
      </Tab.Screen>
    </Tab.Navigator>
  );
}
