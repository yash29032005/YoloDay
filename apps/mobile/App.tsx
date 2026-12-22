import 'react-native-gesture-handler';
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import {
  DarkTheme,
  NavigationContainer,
  useNavigationContainerRef,
} from '@react-navigation/native';
import type { NavigationState } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import * as WebBrowser from 'expo-web-browser';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  ConfirmDialog,
  InfoDialog,
  MoveTaskModal,
  NoteEditorModal,
  TagEditorModal,
  TaskDetailModal,
} from './src/components/Modals';
import { ToastItem } from './src/components/primitives';
import { useYoloDayApp } from './src/hooks/useYoloDayApp';
import {
  PAGE_FOR_ROUTE,
  ROUTE_FOR_PAGE,
  RootNavigator,
  focusedRouteName,
} from './src/navigation/RootNavigator';
import type { RootTabParamList } from './src/navigation/RootNavigator';
import { AuthScreen } from './src/screens/AuthScreen';
import { COLOR } from './src/theme';

// YoloDay mobile: composition only. State/logic in hooks/, UI in screens/ +
// components/, navigation in navigation/. Auth stays outside the tabs.
// Required so the OAuth browser tab can hand the redirect back to the app.
WebBrowser.maybeCompleteAuthSession();

const NAV_THEME = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: COLOR.accent,
    background: COLOR.background,
    card: COLOR.background,
    text: COLOR.text,
    border: COLOR.border,
    notification: COLOR.accent,
  },
};

export default function App() {
  const app = useYoloDayApp();
  const { authState, page, styles, toasts, dismissToast, integrationDetail } = app;
  const navigationRef = useNavigationContainerRef<RootTabParamList>();
  const focusedRef = useRef<string | undefined>(undefined);

  // Logic -> navigation: existing setPage()/openIntegrationDetail() calls in
  // the hook and screens keep working; this moves the navigator to match.
  useEffect(() => {
    if (authState !== 'ready') {
      focusedRef.current = undefined;
      return;
    }
    const [tab, screen] =
      page === 'settings' && integrationDetail
        ? (['SettingsTab', 'IntegrationDetail'] as const)
        : ROUTE_FOR_PAGE[page];
    if (focusedRef.current === screen) return;
    if (navigationRef.isReady()) {
      navigationRef.navigate(tab, { screen } as never);
    }
  }, [authState, page, integrationDetail, navigationRef]);

  // Navigation -> logic: tab taps, swipe-back and Android back update the
  // hook's `page` so its settings/profile data loaders still fire.
  const onNavigationStateChange = (state: NavigationState | undefined) => {
    const leaf = focusedRouteName(state);
    focusedRef.current = leaf;
    if (!leaf) return;
    // Backing out of an integration detail to the Settings root clears it;
    // switching tabs away preserves the stack (and the open detail).
    if (leaf === 'SettingsHome' && app.integrationDetail) {
      app.setIntegrationDetailKey(null);
    }
    const nextPage = PAGE_FOR_ROUTE[leaf];
    if (nextPage && nextPage !== app.page) app.setPage(nextPage);
  };

  return (
    <GestureHandlerRootView style={styles.screen}>
      <SafeAreaProvider>
        <BottomSheetModalProvider>
          <StatusBar style="light" />
          {authState !== 'ready' ? (
            <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
              <AuthScreen {...app} />
            </SafeAreaView>
          ) : (
            <View style={styles.screen}>
              <NavigationContainer
                ref={navigationRef}
                theme={NAV_THEME}
                onStateChange={onNavigationStateChange}
              >
                <RootNavigator app={app} />
              </NavigationContainer>
              <TaskDetailModal {...app} />
              <MoveTaskModal {...app} />
              <NoteEditorModal {...app} />
              <TagEditorModal {...app} />
              <ConfirmDialog {...app} />
              <InfoDialog {...app} />
              {toasts.length > 0 ? (
                <View style={styles.toastStack} pointerEvents="box-none">
                  {toasts.map((toast) => (
                    <ToastItem
                      key={toast.id}
                      message={toast.message}
                      kind={toast.kind}
              action={toast.action}
                      styles={styles}
                      onDismiss={() => dismissToast(toast.id)}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          )}
        </BottomSheetModalProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
