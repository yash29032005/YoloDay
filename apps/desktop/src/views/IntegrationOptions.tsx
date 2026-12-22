import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { Integration, IntegrationOptions } from '../api';
import { InfoTip } from '../components/InfoTip';
import type { IntegrationDef } from '../components/IntegrationMark';
import { Toggle } from '../components/Toggle';

// Option rows: auto-saving toggle / select / text.
function OptionToggle({ label, value, disabled, patch, onSave }: {
  label: string;
  value: boolean;
  disabled: boolean;
  patch: (next: boolean) => IntegrationOptions;
  onSave: (patch: IntegrationOptions) => void;
}) {
  return (
    <div className="option-row">
      <span className="option-label">{label}</span>
      <Toggle label={label} value={value} disabled={disabled}
        onChange={(next) => onSave(patch(next))} />
    </div>
  );
}

function OptionSelect({ label, value, choices, disabled, patch, onSave }: {
  label: string;
  value: string;
  choices: { value: string; label: string }[];
  disabled: boolean;
  patch: (next: string) => IntegrationOptions;
  onSave: (patch: IntegrationOptions) => void;
}) {
  return (
    <label className="option-row">
      <span className="option-label">{label}</span>
      <select className="option-select" aria-label={label} value={value}
        disabled={disabled}
        onChange={(e) => onSave(patch(e.target.value))}>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>{choice.label}</option>
        ))}
      </select>
    </label>
  );
}

function OptionText({ provider, label, field, serverValue, placeholder,
  integrations, optionTextDrafts, setOptionTextDrafts, saveOptionText }: {
  provider: string;
  label: string;
  field: 'projectFilter' | 'defaultTag';
  serverValue: string;
  placeholder: string;
  integrations: Integration[] | null;
  optionTextDrafts: Record<string, string>;
  setOptionTextDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  saveOptionText: (provider: string, field: 'projectFilter' | 'defaultTag',
    serverValue: string) => Promise<void>;
}) {
  const key = `${provider}:${field}`;
  return (
    <label className="option-row">
      <span className="option-label">{label}</span>
      <input className="option-input" aria-label={label} placeholder={placeholder}
        disabled={integrations === null}
        value={optionTextDrafts[key] ?? serverValue}
        onChange={(e) => setOptionTextDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
        onBlur={() => void saveOptionText(provider, field, serverValue)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    </label>
  );
}

export function IntegrationOptionsView({ def, entry, integrations, optionsBusy,
  optionTextDrafts, setOptionTextDrafts, saveIntegrationOptions, saveOptionText }: {
  def: IntegrationDef;
  entry?: Integration;
  integrations: Integration[] | null;
  optionsBusy: string;
  optionTextDrafts: Record<string, string>;
  setOptionTextDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  saveIntegrationOptions: (provider: string, patch: IntegrationOptions) => Promise<boolean>;
  saveOptionText: (provider: string, field: 'projectFilter' | 'defaultTag',
    serverValue: string) => Promise<void>;
}) {
  const o: IntegrationOptions = entry?.options ?? {};
  // Default-on toggles (GitHub/GitLab/Confluence/Outlook), one shared row.
  const toggle = (label: string, field:
    | 'includeReviews' | 'includeChangesRequested' | 'includeCi'
    | 'includeAssigned' | 'includeMentions' | 'includeAssignedTasks'
    | 'includeWatchedUpdates' | 'includeCalendar' | 'includeFlaggedEmails'
    | 'includeAllDay') => (
    <OptionToggle key={label} label={label} value={o[field] ?? true} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ [field]: v })} />
  );
  let rows: ReactNode = null;
  if (def.provider === 'jira') {
    rows = (
      <>
        <OptionToggle key='Assigned to me' label='Assigned to me' value={o.assignedToMeOnly ?? true} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ assignedToMeOnly: v })} />
        <OptionSelect key='Order by' label='Order by' value={o.orderBy ?? 'sla'} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} choices={[
          { value: 'sla', label: 'SLA' },
          { value: 'due', label: 'Due date' },
          { value: 'updated', label: 'Updated' },
        ]} patch={(v) => ({ orderBy: v as IntegrationOptions['orderBy'] })} />
        <OptionToggle key='Done' label='Done' value={o.includeDone ?? false} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ includeDone: v })} />
        <OptionText key='Projects' provider={def.provider} label='Projects' field='projectFilter' serverValue={o.projectFilter ?? ''} placeholder='e.g. ENG, OPS' integrations={integrations} optionTextDrafts={optionTextDrafts} setOptionTextDrafts={setOptionTextDrafts} saveOptionText={saveOptionText} />
      </>
    );
  } else if (def.provider === 'notion') {
    rows = (
      <>
        <OptionToggle key='Undated' label='Undated' value={o.includeUndated ?? false} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ includeUndated: v })} />
        <OptionToggle key='Done' label='Done' value={o.includeDone ?? false} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ includeDone: v })} />
      </>
    );
  } else if (def.provider === 'google-calendar') {
    rows = (
      <>
        <OptionSelect key='Range' label='Range' value={String(o.rangeDays ?? 1)} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} choices={[
          { value: '1', label: 'Today' },
          { value: '7', label: 'Next 7 days' },
        ]} patch={(v) => ({ rangeDays: Number(v) === 7 ? 7 : 1 })} />
        <OptionToggle key='All-day' label='All-day' value={o.includeAllDay ?? true} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} patch={(v) => ({ includeAllDay: v })} />
      </>
    );
  } else if (def.provider === 'github' || def.provider === 'gitlab') {
    rows = (
      <>
        {toggle('Reviews', 'includeReviews')}
        {toggle('Changes requested', 'includeChangesRequested')}
        {toggle('CI & pipelines', 'includeCi')}
        {toggle('Assigned', 'includeAssigned')}
        {toggle('Mentions', 'includeMentions')}
      </>
    );
  } else if (def.provider === 'confluence') {
    rows = (
      <>
        {toggle('Assigned tasks', 'includeAssignedTasks')}
        {toggle('Mentions', 'includeMentions')}
        {toggle('Watched updates', 'includeWatchedUpdates')}
      </>
    );
  } else if (def.provider === 'outlook') {
    rows = (
      <>
        {toggle('Calendar', 'includeCalendar')}
        {toggle('Flagged emails', 'includeFlaggedEmails')}
        {toggle('All-day', 'includeAllDay')}
      </>
    );
  } else if (def.provider === 'slack') {
    rows = (
      <>
        <OptionText key='Tag' provider={def.provider} label='Tag' field='defaultTag' serverValue={o.defaultTag ?? 'slack'} placeholder='slack' integrations={integrations} optionTextDrafts={optionTextDrafts} setOptionTextDrafts={setOptionTextDrafts} saveOptionText={saveOptionText} />
        <OptionSelect key='Date' label='Date' value={o.defaultDate ?? 'today'} disabled={optionsBusy === def.provider || integrations === null} onSave={(patch) => void saveIntegrationOptions(def.provider, patch)} choices={[
          { value: 'today', label: 'Today' },
          { value: 'tomorrow', label: 'Tomorrow' },
        ]} patch={(v) => ({ defaultDate: v as IntegrationOptions['defaultDate'] })} />
      </>
    );
  }
  if (!rows) return null;
  const connected = entry?.connected === true;
  return (
    <section className="card settings-card">
      <div className="section-head">
        <h2>Options</h2>
        {!connected && <InfoTip text="Saved now, applied when you connect." />}
      </div>
      <div className="option-list">{rows}</div>
    </section>
  );
}
