import type { DiffStat } from "../diffStats";
import { isEmptyStat } from "../diffStats";
import { useT } from "../i18n";

// The `+N -M` line counts; renders nothing when there's nothing to count, or a binary file would read "+0 -0".
export function DiffStatBadge({ stat, title }: { stat: DiffStat; title?: string }) {
  const t = useT();
  if (isEmptyStat(stat)) return null;
  return (
    <span
      className="diff-stat"
      title={title ?? t("diffStat.title", { added: stat.added, removed: stat.removed })}
    >
      {stat.added > 0 && <span className="stat-add">+{stat.added}</span>}
      {stat.removed > 0 && <span className="stat-del">-{stat.removed}</span>}
    </span>
  );
}
