import type { Dispatch, HTMLAttributes, SetStateAction } from 'react';
import { parseDateKey, todayKey, type TagDef, type Task } from '../api';
import duckPeek from '../assets/duck-peek3.png';
import { ProgressBar } from '../components/ProgressBar';
import { TaskRow } from '../components/TaskRow';
import { CalModeIcon } from '../components/icons';
import type { CalMode, GridMode, View } from '../types';
import { dayLabel } from '../utils/date';
import { tagChipStyle, tagHex } from '../utils/tags';

export function CalendarView({ view, gridMode, anchor, rangeLabel, visibleDone,
  visibleTasks, visibleKeys, calMode, navDir, allTagNames, tagFilter, tagByName,
  tagCounts, addingDate, draft, dragOver, navigate, setAnchor, openToday, setMode,
  setTagFilter, setAddingDate, setDraft, submitAdd, tasksOn, openDay, dropProps,
  onToggleTask, onOpenTask }: {
  view: View;
  gridMode: GridMode;
  anchor: string;
  rangeLabel: string;
  visibleDone: number;
  visibleTasks: Task[];
  visibleKeys: string[];
  calMode: CalMode;
  navDir: number;
  allTagNames: string[];
  tagFilter: string | null;
  tagByName: Map<string, TagDef>;
  tagCounts: Map<string, number>;
  addingDate: string | null;
  draft: string;
  dragOver: string | null;
  navigate: (dir: 1 | -1) => void;
  setAnchor: Dispatch<SetStateAction<string>>;
  openToday: () => void;
  setMode: (mode: CalMode) => void;
  setTagFilter: Dispatch<SetStateAction<string | null>>;
  setAddingDate: Dispatch<SetStateAction<string | null>>;
  setDraft: Dispatch<SetStateAction<string>>;
  submitAdd: (date: string) => void;
  tasksOn: (key: string) => Task[];
  openDay: (key: string) => void;
  dropProps: (key: string) => HTMLAttributes<HTMLElement>;
  onToggleTask: (id: string) => void;
  onOpenTask: (id: string) => void;
}) {
const addForDate = (key: string) =>
  addingDate === key ? (
    <div className="cal-add">
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submitAdd(key);
          if (e.key === 'Escape') { setAddingDate(null); setDraft(''); }
        }}
        placeholder="Add a task…"
      />
      <button type="button" className="cal-add-btn" onClick={() => submitAdd(key)}>Add</button>
    </div>
  ) : (
    <button type="button" className="cal-add-link"
      onClick={() => { setDraft(''); setAddingDate(key); }}>
      + Add
    </button>
  );

  return (
    <>
      <header className="head cal-head">
        <div>
          <h1>{gridMode === 'month' ? 'Calendar' : gridMode === 'day' && anchor === todayKey() ? 'Today' : gridMode === 'day' ? 'Day' : 'Week'}</h1>
          <p className="muted small">{rangeLabel} · {visibleDone}/{visibleTasks.length} done</p>
          <ProgressBar className="progress-head" done={visibleDone} total={visibleTasks.length} />
        </div>
        <div className="cal-toolbar">
          <div className="cal-nav">
            <button type="button" className="icon-btn" aria-label="Previous" onClick={() => navigate(-1)}>‹</button>
            <button type="button" className="connect"
              onClick={view === 'calendar' ? () => setAnchor(todayKey()) : openToday}>Today</button>
            <button type="button" className="icon-btn" aria-label="Next" onClick={() => navigate(1)}>›</button>
          </div>
          {view !== 'calendar' && (
            <div className="segmented" role="tablist" aria-label="Calendar view">
              {(['day', 'week'] as CalMode[]).map((mode) => (
                <button key={mode} type="button" role="tab" aria-selected={calMode === mode}
                  aria-label={mode === 'day' ? 'Day view' : 'Week view'}
                  title={mode === 'day' ? 'Day' : 'Week'}
                  className={calMode === mode ? 'segment segment-icon segment-on' : 'segment segment-icon'}
                  onClick={() => setMode(mode)}>
                  <CalModeIcon mode={mode} />
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {allTagNames.length > 0 && (
        <div className="tag-filter" role="group" aria-label="Filter by tag">
          <button type="button"
            className={tagFilter === null ? 'tag-filter-chip tag-filter-all-on' : 'tag-filter-chip'}
            aria-pressed={tagFilter === null}
            onClick={() => setTagFilter(null)}>
            All
          </button>
          {allTagNames.map((name) => (
            <button key={name} type="button" className="tag-filter-chip"
              style={tagChipStyle(tagHex(name, tagByName), tagFilter === name)}
              aria-pressed={tagFilter === name}
              onClick={() => setTagFilter(tagFilter === name ? null : name)}>
              <span className="tag-dot" style={{ background: tagHex(name, tagByName) }} />
              {name}
              <span className="tag-filter-count">{tagCounts.get(name) ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      <div key={`${gridMode}-${anchor}`}
        className={`cal-anim${navDir > 0 ? ' cal-from-right' : navDir < 0 ? ' cal-from-left' : ''}`}>
        {gridMode === 'day' && (
          <>
            <div className="add-row">
              <input
                value={addingDate ? '' : draft}
                onChange={(e) => { setAddingDate(null); setDraft(e.target.value); }}
                onKeyDown={(e) => e.key === 'Enter' && submitAdd(anchor)}
                placeholder="Add task…"
              />
              <span className="add-btn-wrap">
                <img src={duckPeek} alt="" className="duck-peek" />
                <button className="add-btn" onClick={() => submitAdd(anchor)}>Add</button>
              </span>
            </div>
            <section className="card day-card">
              {tasksOn(anchor).length === 0
                ? <p className="muted small">{tagFilter ? `No "${tagFilter}" tasks.` : 'No tasks.'}</p>
                : tasksOn(anchor).map((t) => (
                      <TaskRow key={t.id} task={t} tagByName={tagByName} tagFilter={tagFilter}
                        onToggle={onToggleTask} onOpen={onOpenTask} onTagFilter={setTagFilter} />
                    ))}
            </section>
          </>
        )}

        {gridMode === 'week' && (
          <div className="week-grid">
            {visibleKeys.map((key) => {
              const d = parseDateKey(key);
              const isToday = key === todayKey();
              const items = tasksOn(key);
              return (
                <section key={key}
                  className={`week-day${isToday ? ' is-today' : ''}${dragOver === key ? ' drag-over' : ''}`}
                  {...dropProps(key)}>
                  <button type="button" className="week-day-head" onClick={() => openDay(key)}>
                    <span>{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                    <span className={isToday ? 'date-badge date-badge-today' : 'date-badge'}>{d.getDate()}</span>
                  </button>
                  {items.length > 0 && (
                    <ProgressBar className="progress-mini"
                      done={items.filter((t) => t.done).length} total={items.length} />
                  )}
                  <div className="week-tasks">
                    {items.map((t) => (
                          <TaskRow key={t.id} task={t} compact tagByName={tagByName} tagFilter={tagFilter} onToggle={onToggleTask} onOpen={onOpenTask} onTagFilter={setTagFilter} />
                        ))}
                  </div>
                  {addForDate(key)}
                </section>
              );
            })}
          </div>
        )}

        {gridMode === 'month' && (
          <div className="month-wrap">
            <div className="month-weekdays">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}
            </div>
            <div className="month-grid">
              {visibleKeys.map((key) => {
                const d = parseDateKey(key);
                const inMonth = key.slice(0, 7) === anchor.slice(0, 7);
                const isToday = key === todayKey();
                const items = tasksOn(key);
                return (
                  <section key={key}
                    className={`month-day${inMonth ? '' : ' other-month'}${dragOver === key ? ' drag-over' : ''}`}
                    {...dropProps(key)}>
                    <button type="button" className="month-day-head" onClick={() => openDay(key)}
                      aria-label={dayLabel(key)}>
                      <span className={isToday ? 'date-badge date-badge-today' : 'date-badge'}>{d.getDate()}</span>
                    </button>
                    {items.length > 0 && (
                      <ProgressBar className="progress-mini"
                        done={items.filter((t) => t.done).length} total={items.length} />
                    )}
                    <div className="month-tasks">
                      {items.slice(0, 3).map((t) => (
                            <TaskRow key={t.id} task={t} compact tagByName={tagByName} tagFilter={tagFilter} onToggle={onToggleTask} onOpen={onOpenTask} onTagFilter={setTagFilter} />
                          ))}
                      {items.length > 3 && (
                        <button type="button" className="cal-more" onClick={() => openDay(key)}>
                          +{items.length - 3} more
                        </button>
                      )}
                    </div>
                    {addForDate(key)}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
