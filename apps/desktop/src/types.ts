export type View = 'today' | 'calendar' | 'notes' | 'tags' | 'graph' | 'settings';
export type ToastKind = 'success' | 'error';
export interface Toast { id: number; message: string; kind: ToastKind }
export type Phase = 'loading' | 'login' | 'paywall' | 'ready';
export type CalMode = 'day' | 'week';
/** Effective grid: Month is the Calendar page, not a Today toggle. */
export type GridMode = CalMode | 'month';
export type AuthScreen = 'signin' | 'create' | 'signup-code' | 'forgot' | 'forgot-sent';
export type IntegrationState =
  | 'checking' | 'pending' | 'not_configured'
  | 'needs_reconnect' | 'connected' | 'not_connected';
