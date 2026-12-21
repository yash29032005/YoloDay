import { sortNotes, type Note, type TagDef, type User } from '../api';
import duckPeek from '../assets/duck-peek3.png';
import { ChevronIcon, NavIcon } from '../components/icons';
import type { View } from '../types';
import { noteInitials } from '../utils/notes';
import { tagHex } from '../utils/tags';

export function Sidebar({ view, today, notes, noteEditor, allTagNames, tagFilter,
  tagCounts, tagByName, sideExpanded, user, initials, openToday, openCalendar,
  openNotes, openTags, openGraph, toggleSideExpanded, openNoteFromSidebar, openTagFromSidebar,
  onTagFilter, onOpenSettings, onOpenProfile }: {
  view: View;
  today: string;
  notes: Note[];
  noteEditor: { note: Note | null } | null;
  allTagNames: string[];
  tagFilter: string | null;
  tagCounts: Map<string, number>;
  tagByName: Map<string, TagDef>;
  sideExpanded: { notes: boolean; tags: boolean };
  user: User | null;
  initials: string;
  openToday: () => void;
  openCalendar: () => void;
  openNotes: () => void;
  openTags: () => void;
  openGraph: () => void;
  toggleSideExpanded: (key: 'notes' | 'tags') => void;
  openNoteFromSidebar: (note: Note) => void;
  openTagFromSidebar: (name: string) => void;
  onTagFilter: (name: string | null) => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
}) {
  return (
    <aside className="sidebar">
      <div className="workspace-head">
        <span className="workspace-duck">
          <img src={duckPeek} alt="" className="wordmark-duck" />
        </span>
        <span className="workspace-meta">
          <span className="workspace-name">YoloDay</span>
          <span className="workspace-date">{today}</span>
        </span>
      </div>
      <nav aria-label="Main">
        <button type="button" aria-current={view === 'today' ? 'page' : undefined}
          className={view === 'today' ? 'nav active' : 'nav'} onClick={openToday}>
          <NavIcon view="today" /><span className="nav-label">Today</span>
        </button>
        <button type="button" aria-current={view === 'calendar' ? 'page' : undefined}
          className={view === 'calendar' ? 'nav active' : 'nav'} onClick={openCalendar}>
          <NavIcon view="calendar" /><span className="nav-label">Calendar</span>
        </button>
        <div className="nav-group">
          <div className={view === 'notes' ? 'nav-row nav-row-active' : 'nav-row'}>
            <button type="button" aria-current={view === 'notes' ? 'page' : undefined}
              className={view === 'notes' ? 'nav active' : 'nav'} onClick={openNotes}>
              <NavIcon view="notes" /><span className="nav-label">Notes</span>
            </button>
            <button type="button" className="nav-chevron"
              aria-expanded={sideExpanded.notes}
              aria-label={sideExpanded.notes ? 'Collapse notes' : 'Expand notes'}
              onClick={() => toggleSideExpanded('notes')}>
              <span className={sideExpanded.notes
                ? 'nav-chevron-icon nav-chevron-open' : 'nav-chevron-icon'}
                aria-hidden="true">
                <ChevronIcon />
              </span>
            </button>
          </div>
          {sideExpanded.notes && (
            <div className="side-children">
              {notes.length === 0 ? (
                <button type="button" className="side-child side-child-muted"
                  onClick={openNotes}>
                  <span className="side-child-spacer" aria-hidden="true" />
                  <span className="side-child-label">No notes yet</span>
                </button>
              ) : (
                <>
                  {sortNotes(notes).slice(0, 5).map((note) => (
                    <button key={note.id} type="button"
                      className={noteEditor?.note?.id === note.id
                        ? 'side-child side-child-active' : 'side-child'}
                      title={note.title || 'Untitled'}
                      onClick={() => openNoteFromSidebar(note)}>
                      <span className="side-note-avatar" aria-hidden="true">
                        {noteInitials(note)}
                      </span>
                      <span className="side-child-label">{note.title || 'Untitled'}</span>
                    </button>
                  ))}
                  {notes.length > 5 && (
                    <button type="button" className="side-child side-child-more"
                      onClick={openNotes}>
                      <span className="side-child-spacer" aria-hidden="true" />
                      <span className="side-child-label">View all</span>
                      <span className="side-child-count">{notes.length}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <div className="nav-group">
          <div className={view === 'tags' ? 'nav-row nav-row-active' : 'nav-row'}>
            <button type="button" aria-current={view === 'tags' ? 'page' : undefined}
              className={view === 'tags' ? 'nav active' : 'nav'} onClick={openTags}>
              <NavIcon view="tags" /><span className="nav-label">Tags</span>
            </button>
            <button type="button" className="nav-chevron"
              aria-expanded={sideExpanded.tags}
              aria-label={sideExpanded.tags ? 'Collapse tags' : 'Expand tags'}
              onClick={() => toggleSideExpanded('tags')}>
              <span className={sideExpanded.tags
                ? 'nav-chevron-icon nav-chevron-open' : 'nav-chevron-icon'}
                aria-hidden="true">
                <ChevronIcon />
              </span>
            </button>
          </div>
          {sideExpanded.tags && (
            <div className="side-children">
              {allTagNames.length === 0 ? (
                <button type="button" className="side-child side-child-muted"
                  onClick={openTags}>
                  <span className="side-child-spacer" aria-hidden="true" />
                  <span className="side-child-label">No tags yet</span>
                </button>
              ) : (
                <>
                  {allTagNames.slice(0, 5).map((name) => (
                    <button key={name} type="button"
                      className={tagFilter === name
                        ? 'side-child side-child-active' : 'side-child'}
                      title={`Show tasks tagged ${name}`}
                      onClick={() => openTagFromSidebar(name)}>
                      <span className="tag-dot side-tag-dot"
                        style={{ background: tagHex(name, tagByName) }}
                        aria-hidden="true" />
                      <span className="side-child-label">{name}</span>
                      <span className="side-child-count">{tagCounts.get(name) ?? 0}</span>
                    </button>
                  ))}
                  {allTagNames.length > 5 && (
                    <button type="button" className="side-child side-child-more"
                      onClick={() => { onTagFilter(null); openTags(); }}>
                      <span className="side-child-spacer" aria-hidden="true" />
                      <span className="side-child-label">View all</span>
                      <span className="side-child-count">{allTagNames.length}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <button type="button" aria-current={view === 'graph' ? 'page' : undefined}
          className={view === 'graph' ? 'nav active' : 'nav'} onClick={openGraph}>
          <NavIcon view="graph" /><span className="nav-label">Graph</span>
        </button>
        <div className="nav-separator" aria-hidden="true" />
        <button type="button" aria-current={view === 'settings' ? 'page' : undefined}
          className={view === 'settings' ? 'nav active' : 'nav'}
          onClick={onOpenSettings}>
          <NavIcon view="settings" /><span className="nav-label">Settings</span>
        </button>
      </nav>
      <button type="button" className="side-profile"
        onClick={onOpenProfile}
        aria-label={`Profile: ${user?.name || 'Your profile'}`}>
        {user?.avatarUrl
          ? <img className="side-avatar" src={user.avatarUrl} alt="" />
          : <span className="side-avatar side-avatar-fallback" aria-hidden="true">{initials}</span>}
        <span className="side-profile-meta">
          <span className="side-profile-name">{user?.name || 'Your profile'}</span>
          {user?.email && <span className="side-profile-email">{user.email}</span>}
        </span>
      </button>
    </aside>
  );
}
