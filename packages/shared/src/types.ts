export type TaskBox = 'now' | 'important' | 'later' | 'someday';

export interface Task {
  id: string;
  title: string;
  box: TaskBox;
  done: boolean;
  /** Local start time, 24h HH:mm; null = all-day. */
  time: string | null;
  createdAt: number;
}

export const TASK_BOXES: { id: TaskBox; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];
