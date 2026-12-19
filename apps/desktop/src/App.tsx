import { useState } from 'react';
import duckPeek from './assets/duck-peek3.png';

type View = 'today' | 'sync' | 'settings';
type Box = 'now' | 'important' | 'later' | 'someday';

interface Task {
  id: number;
  title: string;
  box: Box;
  done: boolean;
}

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

const INTEGRATIONS = [
  { name: 'Google Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Outlook Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Slack', group: 'Work', hint: 'Saved messages, reminders' },
  { name: 'Microsoft Teams', group: 'Work', hint: 'Meetings, mentions' },
  { name: 'Confluence', group: 'Work', hint: 'Pages you follow' },
  { name: 'Notion', group: 'Work', hint: 'Tasks and notes' },
  { name: 'Jira', group: 'Dev', hint: 'Tickets assigned to you' },
  { name: 'GitHub', group: 'Dev', hint: 'PRs and reviews' },
];

const SEED: Task[] = [
  { id: 1, title: 'Review open PRs', box: 'now', done: false },
  { id: 2, title: 'Standup notes', box: 'important', done: false },
  { id: 3, title: 'Update project docs', box: 'later', done: false },
];

export default function App() {
  const [view, setView] = useState<View>('today');
  const [tasks, setTasks] = useState<Task[]>(SEED);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [box, setBox] = useState<Box>('now');
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  const done = tasks.filter((t) => t.done).length;

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((prev) => [...prev, { id: Date.now(), title, box, done: false }]);
    setDraft('');
  };

  const toggle = (id: number) =>
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="wordmark">
          <span className="dot" /> YoloDay
        </div>
        <nav>
          {(
            [
              ['today', 'Today'],
              ['sync', 'Sync'],
              ['settings', 'Settings'],
            ] as [View, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={view === id ? 'nav active' : 'nav'}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <p className="side-date">{today}</p>
      </aside>

      <main className="main">
        {view === 'today' && (
          <>
            <header className="head">
              <div>
                <h1>Today</h1>
                <p className="muted small">{today}</p>
              </div>
              <span className="muted">
                {done}/{tasks.length} done
              </span>
            </header>
            <div className="add-row">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && add()}
                placeholder="Add a task…"
              />
              <span className="add-btn-wrap">
                <img src={duckPeek} alt="" className="duck-peek" />
                <button className="add-btn" onClick={add}>
                  Add
                </button>
              </span>
            </div>
            <div className="chips">
              {BOXES.map((b) => (
                <button
                  key={b.id}
                  className={box === b.id ? 'chip chip-on' : 'chip'}
                  onClick={() => setBox(b.id)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="boxes">
              {BOXES.map((b) => {
                const items = tasks.filter((t) => t.box === b.id);
                return (
                  <section key={b.id} className="card">
                    <h2>{b.label}</h2>
                    {items.length === 0 && <p className="muted small">Nothing here.</p>}
                    {items.map((t) => (
                      <label key={t.id} className="task">
                        <input type="checkbox" checked={t.done} onChange={() => toggle(t.id)} />
                        <span className={t.done ? 'done' : ''}>{t.title}</span>
                      </label>
                    ))}
                  </section>
                );
              })}
            </div>
          </>
        )}

        {view === 'sync' && (
          <>
            <header className="head">
              <h1>Sync</h1>
              <span className="muted">Connect your work apps.</span>
            </header>
            {notice && <div className="notice">{notice}</div>}
            <div className="grid">
              {INTEGRATIONS.map((i) => (
                <section key={i.name} className="card integration">
                  <div>
                    <h2>{i.name}</h2>
                    <p className="muted small">
                      {i.group} · {i.hint}
                    </p>
                  </div>
                  <button
                    className="connect"
                    onClick={() =>
                      setNotice(
                        `Coming soon — secure OAuth connect for ${i.name} is in development. No account is linked yet.`,
                      )
                    }
                  >
                    Connect
                  </button>
                </section>
              ))}
            </div>
            <p className="muted small foot">Official OAuth only. YoloDay never sees your password.</p>
          </>
        )}

        {view === 'settings' && (
          <>
            <header className="head">
              <h1>Settings</h1>
            </header>
            <section className="card">
              <h2>YoloDay Desktop</h2>
              <p className="muted small">Version 0.1.0 · Sync hub for your phone.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
