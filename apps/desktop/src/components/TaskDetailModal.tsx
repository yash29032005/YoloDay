import { useEffect, useState } from 'react';
import {
  TAG_COLORS, formatTaskTime, normalizeTagName, normalizeTags, parseTimeInput,
  type TagDef, type Task,
} from '../api';
import { tagChipStyle, tagHex } from '../utils/tags';
import { Button } from './Button';
import { Modal } from './Modal';

export function TaskDetailModal({ task, tagDefs, onClose, onSave, onDelete }: {
  task: Task;
  tagDefs: TagDef[];
  onClose: () => void;
  onSave: (patch: Partial<Task>) => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [date, setDate] = useState(task.date);
  // '' = all-day (saved as time: null); free text, parsed on save.
  const [time, setTime] = useState(task.time ? formatTaskTime(task.time) : '');
  const parsedTime = parseTimeInput(time);
  const [done, setDone] = useState(task.done);
  const [tags, setTags] = useState<string[]>(task.tags);
  const [tagDraft, setTagDraft] = useState('');
  const byName = new Map(tagDefs.map((def) => [def.name, def]));
  // Commas separate tags; spaces inside a name become '-' (normalizeTags).
  const draftTags = () => tagDraft.split(',').map(normalizeTagName).filter(Boolean);
  const addTag = () => {
    setTags((prev) => normalizeTags([...prev, ...draftTags()]));
    setTagDraft('');
  };
  const suggestions = tagDefs.filter((def) => !tags.includes(def.name));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Modal label="Task details" onClose={onClose}>
      <input className="modal-title" value={title} autoFocus
        onChange={(e) => setTitle(e.target.value)} placeholder="Task title" />
      <label className="modal-row">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <div className="modal-row">
        <span>Time</span>
        <span className="modal-time">
          {parsedTime === null && <span className="muted small">All day</span>}
          <input type="text" value={time} aria-label="Task time"
            placeholder="e.g. 6:00 PM" autoComplete="off"
            onChange={(e) => setTime(e.target.value)} />
          {parsedTime === undefined && (
            <span className="muted small">Enter a time like 6:00 PM</span>
          )}
          {time && (
            <Button type="button" className="modal-clear"
              onClick={() => setTime('')}>Clear</Button>
          )}
        </span>
      </div>
      <label className="modal-row modal-check">
        <span>Done</span>
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
      </label>
      <div className="modal-tags-block">
        <div className="modal-row modal-tags-row">
          <span>Tags</span>
          <div className="tag-editor">
            {tags.map((tag) => (
              <span key={tag} className="tag-chip" style={tagChipStyle(tagHex(tag, byName))}>
                <span className="tag-dot" style={{ background: tagHex(tag, byName) }} />
                {tag}
                <Button type="button" aria-label={`Remove tag ${tag}`}
                  onClick={() => setTags(tags.filter((t) => t !== tag))}>×</Button>
              </span>
            ))}
            <input value={tagDraft} placeholder="Add tag" maxLength={40}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
              }}
              onBlur={addTag} />
          </div>
        </div>
        {suggestions.length > 0 && (
          <div className="tag-suggestions">
            {suggestions.map((def) => (
              <Button key={def.id} type="button" className="tag-suggest-chip"
                style={tagChipStyle(TAG_COLORS[def.color])}
                onClick={() => setTags((prev) => normalizeTags([...prev, def.name]))}>
                + {def.name}
              </Button>
            ))}
          </div>
        )}
      </div>
      {task.source && (
        <p className="muted small" title={task.externalId || undefined}>From {task.source}</p>
      )}
      <div className="modal-actions">
        <Button className="btn-danger" onClick={onDelete}>Delete</Button>
        <span className="modal-actions-right">
          <Button className="connect" onClick={onClose}>Cancel</Button>
          <Button className="add-btn" disabled={!title.trim() || !date || parsedTime === undefined}
            onClick={() => onSave({
              title: title.trim(), date, done,
              time: parsedTime ?? null,
              tags: normalizeTags([...tags, ...draftTags()]),
            })}>Save</Button>
        </span>
      </div>
    </Modal>
  );
}
