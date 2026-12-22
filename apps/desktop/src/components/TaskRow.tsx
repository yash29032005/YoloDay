import { formatTaskTime, orderedTaskTags, type TagDef, type Task } from '../api';
import { tagHex } from '../utils/tags';
import { Chip } from './Chip';

export function TaskRow({ task: t, compact = false, tagByName, tagFilter,
  onToggle, onOpen, onTagFilter }: {
  task: Task;
  compact?: boolean;
  tagByName: Map<string, TagDef>;
  tagFilter: string | null;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onTagFilter: (name: string | null) => void;
}) {
  // Compact week/month cells show fewer chips so rows stay short.
  const maxChips = compact ? 2 : 3;
  const orderedTags = orderedTaskTags(t.tags);
  const shownTags = orderedTags.slice(0, maxChips);
  const extraTags = orderedTags.slice(maxChips);
  return (
    <div
      key={t.id}
      className={compact ? 'cal-task' : 'task'}
      draggable={compact}
      onDragStart={compact ? (e) => {
        e.dataTransfer.setData('text/plain', t.id);
        e.dataTransfer.effectAllowed = 'move';
      } : undefined}
    >
      <input
        type="checkbox"
        checked={t.done}
        onChange={() => onToggle(t.id)}
        aria-label={t.done ? `Mark ${t.title} not done` : `Mark ${t.title} done`}
      />
      <span className="task-main">
        <button type="button" className={t.done ? 'task-title done' : 'task-title'}
          onClick={() => onOpen(t.id)} title={t.title}>
          {t.title}
        </button>
        {t.time && (
          <button type="button"
            className={t.done ? 'task-time task-time-done' : 'task-time'}
            title="Edit time" aria-label={`Time ${formatTaskTime(t.time)}. Edit task`}
            onClick={() => onOpen(t.id)}>
            {formatTaskTime(t.time)}
          </button>
        )}
        {t.tags.length > 0 && (
          <span className={t.done ? 'task-tags task-tags-done' : 'task-tags'}>
            {shownTags.map((name) => (
              <Chip key={name} name={name} hex={tagHex(name, tagByName)}
                active={tagFilter === name}
                title={tagFilter === name ? `Clear ${name} filter` : `Show only ${name}`}
                onClick={() => onTagFilter(tagFilter === name ? null : name)} />
            ))}
            {extraTags.length > 0 && (
              <button type="button" className="task-tag task-tag-more"
                title={extraTags.join(', ')}
                onClick={() => onOpen(t.id)}>
                +{extraTags.length}
              </button>
            )}
          </span>
        )}
      </span>
    </div>
  );
}
