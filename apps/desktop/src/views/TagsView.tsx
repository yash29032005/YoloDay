import type { Dispatch, SetStateAction } from 'react';
import { TAG_COLORS, todayKey, type TagColor, type TagDef, type Task } from '../api';
import { InfoTip } from '../components/InfoTip';
import { ProgressBar } from '../components/ProgressBar';
import { TagSwatches } from '../components/TagSwatches';
import { TaskRow } from '../components/TaskRow';
import type { ToastKind } from '../types';
import { shortDate } from '../utils/date';
import { tagHex } from '../utils/tags';

export function TagsView({ tagDefs, allTagNames, tagCounts, tagDoneCounts, tagByName,
  tagFilter, tagFilterTasks, newTagName, newTagColor, renamingTagId, renameTagDraft,
  recolorTagId, setNewTagName, setNewTagColor, setRenamingTagId, setRenameTagDraft,
  setRecolorTagId, setDeleteTagTarget, setTagFilter, createTag, renameTag, recolorTag,
  ensureTagsRegistered, showToast, onToggleTask, onOpenTask }: {
  tagDefs: TagDef[];
  allTagNames: string[];
  tagCounts: Map<string, number>;
  tagDoneCounts: Map<string, number>;
  tagByName: Map<string, TagDef>;
  tagFilter: string | null;
  tagFilterTasks: Task[];
  newTagName: string;
  newTagColor: TagColor;
  renamingTagId: string | null;
  renameTagDraft: string;
  recolorTagId: string | null;
  setNewTagName: Dispatch<SetStateAction<string>>;
  setNewTagColor: Dispatch<SetStateAction<TagColor>>;
  setRenamingTagId: Dispatch<SetStateAction<string | null>>;
  setRenameTagDraft: Dispatch<SetStateAction<string>>;
  setRecolorTagId: Dispatch<SetStateAction<string | null>>;
  setDeleteTagTarget: Dispatch<SetStateAction<TagDef | null>>;
  setTagFilter: Dispatch<SetStateAction<string | null>>;
  createTag: () => void;
  renameTag: (def: TagDef) => void;
  recolorTag: (def: TagDef, color: TagColor) => void;
  ensureTagsRegistered: (names: string[]) => void;
  showToast: (message: string, kind?: ToastKind) => void;
  onToggleTask: (id: string) => void;
  onOpenTask: (id: string) => void;
}) {
  return (
    <>
  <header className="head"><h1>Tags</h1></header>

  <section className="card notes-card">
    <div className="notes-head tags-head">
      <div className="section-head">
        <h2>Tags</h2>
        <InfoTip text="Renaming or deleting updates every task." />
      </div>
      <div className="tag-create">
        <input value={newTagName} maxLength={40} placeholder="New tag"
          aria-label="New tag name"
          onChange={(e) => setNewTagName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && createTag()} />
        <TagSwatches selected={newTagColor} onPick={setNewTagColor} />
        <button type="button" className="connect" onClick={createTag}
          disabled={!newTagName.trim()}>
          Add
        </button>
      </div>
    </div>
    {tagDefs.length === 0 && allTagNames.length === 0 ? (
      <p className="muted small">No tags.</p>
    ) : (
      <div className="tag-list">
        {[...tagDefs]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((def) => {
            const count = tagCounts.get(def.name) ?? 0;
            const renaming = renamingTagId === def.id;
            return (
              <div key={def.id} className={tagFilter === def.name ? 'tag-row tag-row-selected' : 'tag-row'}>
                <div className="tag-row-main">
                  <button type="button" className="tag-dot-btn"
                    aria-label={`Recolour tag ${def.name}`}
                    title="Recolour"
                    onClick={() => {
                      setRecolorTagId(recolorTagId === def.id ? null : def.id);
                      setRenamingTagId(null);
                    }}>
                    <span className="tag-dot tag-dot-lg"
                      style={{ background: TAG_COLORS[def.color] }} />
                  </button>
                  {renaming ? (
                    <input className="tag-rename-input" value={renameTagDraft}
                      autoFocus maxLength={40} aria-label="Tag name"
                      onChange={(e) => setRenameTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') renameTag(def);
                        if (e.key === 'Escape') setRenamingTagId(null);
                      }} />
                  ) : (
                    <button type="button" className="tag-row-name tag-row-name-btn"
                      aria-pressed={tagFilter === def.name}
                      title={tagFilter === def.name ? `Clear ${def.name} filter` : `Show tasks tagged ${def.name}`}
                      onClick={() => setTagFilter(tagFilter === def.name ? null : def.name)}>
                      {def.name}
                    </button>
                  )}
                  <span className="muted small">
                    {count} task{count === 1 ? '' : 's'}
                  </span>
                  {count > 0 && (
                    <ProgressBar className="progress-tag"
                      done={tagDoneCounts.get(def.name) ?? 0} total={count} />
                  )}
                  <span className="tag-row-actions">
                    {renaming ? (
                      <>
                        <button type="button" className="connect"
                          onClick={() => renameTag(def)}>Save</button>
                        <button type="button" className="btn-danger"
                          onClick={() => setRenamingTagId(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="btn-danger"
                          onClick={() => {
                            setRenamingTagId(def.id);
                            setRenameTagDraft(def.name);
                            setRecolorTagId(null);
                          }}>Rename</button>
                        <button type="button" className="btn-danger"
                          onClick={() => setDeleteTagTarget(def)}>Delete</button>
                      </>
                    )}
                  </span>
                </div>
                {recolorTagId === def.id && (
                  <div className="tag-recolor-row">
                    <TagSwatches selected={def.color} onPick={(color) => recolorTag(def, color)} />
                  </div>
                )}
              </div>
            );
          })}
        {allTagNames
          .filter((name) => !tagByName.has(name))
          .map((name) => (
            <div key={name} className={tagFilter === name ? 'tag-row tag-row-selected' : 'tag-row'}>
              <div className="tag-row-main">
                <span className="tag-dot tag-dot-lg tag-dot-orphan"
                  style={{ background: tagHex(name, tagByName) }} />
                <button type="button" className="tag-row-name tag-row-name-btn"
                  aria-pressed={tagFilter === name}
                  title={tagFilter === name ? `Clear ${name} filter` : `Show tasks tagged ${name}`}
                  onClick={() => setTagFilter(tagFilter === name ? null : name)}>
                  {name}
                </button>
                <span className="muted small">
                  {tagCounts.get(name) ?? 0} task{(tagCounts.get(name) ?? 0) === 1 ? '' : 's'}
                </span>
                <ProgressBar className="progress-tag"
                  done={tagDoneCounts.get(name) ?? 0}
                  total={tagCounts.get(name) ?? 0} />
                <span className="tag-row-actions">
                  <button type="button" className="btn-danger"
                    title="Register tag (rename/recolour)"
                    onClick={() => {
                      ensureTagsRegistered([name]);
                      showToast(`Tag "${name}" created.`);
                    }}>Add</button>
                </span>
              </div>
            </div>
          ))}
      </div>
    )}
  </section>

  {tagFilter ? (
    <section className="card notes-card">
      <div className="notes-head">
        <h2>{tagFilter}</h2>
        <button type="button" className="connect"
          onClick={() => setTagFilter(null)}>
          Clear
        </button>
      </div>
      {tagFilterTasks.length === 0 ? (
        <p className="muted small">No tasks.</p>
      ) : (
        <div className="tag-task-list">
          {tagFilterTasks.map((t) => (
            <div key={t.id} className="tag-task-row">
              <TaskRow task={t} tagByName={tagByName} tagFilter={tagFilter}
                          onToggle={onToggleTask} onOpen={onOpenTask} onTagFilter={setTagFilter} />
              <span className="muted small tag-task-date">
                {t.date === todayKey() ? 'Today' : shortDate(t.date)}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  ) : null}
    </>
  );
}
