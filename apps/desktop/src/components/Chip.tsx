import { taskTagLabel } from '../api';
import { tagChipStyle } from '../utils/tags';

// Tag chip on a task row; click toggles the tag filter.
export function Chip({ name, hex, active, title, onClick }: {
  name: string;
  hex: string;
  active?: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="task-tag"
      style={tagChipStyle(hex, active)}
      title={title}
      onClick={onClick}>
      <span className="tag-dot" style={{ background: hex }} />
      <span className="task-tag-name">{taskTagLabel(name)}</span>
    </button>
  );
}
