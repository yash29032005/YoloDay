export type TaskBox = 'now' | 'important' | 'later' | 'someday';

export interface Task {
  id: string;
  title: string;
  box: TaskBox;
  done: boolean;
  createdAt: number;
}

export const TASK_BOXES: { id: TaskBox; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];
