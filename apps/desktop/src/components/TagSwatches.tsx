import { TAG_COLORS, TAG_COLOR_KEYS, type TagColor } from '../api';

export function TagSwatches({ selected, onPick }: {
  selected: TagColor;
  onPick: (color: TagColor) => void;
}) {
  return (
    <span className="tag-swatches" role="radiogroup" aria-label="Tag colour">
      {TAG_COLOR_KEYS.map((key) => (
        <button key={key} type="button" role="radio" aria-checked={selected === key}
          aria-label={`${key} tag colour`} title={key}
          className={selected === key ? 'tag-swatch tag-swatch-on' : 'tag-swatch'}
          style={{ background: TAG_COLORS[key] }}
          onClick={() => onPick(key)} />
      ))}
    </span>
);
}
