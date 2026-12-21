import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as WebBrowser from 'expo-web-browser';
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
import { AuthScreen } from './src/screens/AuthScreen';
import { CalendarScreen } from './src/screens/CalendarScreen';
import { DocScreen } from './src/screens/DocScreen';
import { GraphScreen } from './src/screens/GraphScreen';
import { IntegrationDetailScreen } from './src/screens/IntegrationDetailScreen';
import { LanguageScreen } from './src/screens/LanguageScreen';
import { LockScreen } from './src/screens/LockScreen';
import { NotesScreen } from './src/screens/NotesScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { TagsScreen } from './src/screens/TagsScreen';
import { TodayScreen } from './src/screens/TodayScreen';

// YoloDay mobile: composition only. State/logic in hooks/, UI in screens/ + components/.
// Required so the OAuth browser tab can hand the redirect back to the app.
WebBrowser.maybeCompleteAuthSession();

export default function App() {
  const app = useYoloDayApp();
  const { authState, page, styles, toasts, dismissToast, integrationDetail } = app;
  if (authState !== 'ready') return <AuthScreen {...app} />;
  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      {page === 'today' && <TodayScreen {...app} />}
      {page === 'calendar' && <CalendarScreen {...app} />}
      {page === 'notes' && <NotesScreen {...app} />}
      {page === 'tags' && <TagsScreen {...app} />}
      {page === 'graph' && <GraphScreen {...app} />}
      {page === 'settings' && integrationDetail ? (
        <IntegrationDetailScreen {...app} item={integrationDetail} />
      ) : null}
      {page === 'settings' && !integrationDetail && <SettingsScreen {...app} />}
      {page === 'profile' && <ProfileScreen {...app} />}
      {page === 'language' && <LanguageScreen {...app} />}
      {(page === 'privacy' || page === 'help') && <DocScreen {...app} />}
      {page === 'lock' && <LockScreen {...app} />}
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
              styles={styles}
              onDismiss={() => dismissToast(toast.id)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
