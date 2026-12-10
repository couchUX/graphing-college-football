import type React from 'react';
import type { AveragedBoxScore, AveragedBoxScoreStat, BoxScoreMode } from '../utils/seasonBoxScoreMetrics';
import { buildBoxScoreEmbedHtml } from '../utils/boxScoreEmbed';
import ShareMenu from './ShareMenu';

/** One column of the comparison: a team-season and the stats it put up. */
export interface CompareBoxScoreSide {
  label: string;
  /** Header underline color — the side's bar color, so the two agree. */
  color: string;
  stats: AveragedBoxScore;
}

interface CompareBoxScoreProps {
  sides: CompareBoxScoreSide[];
  /** Under the embed's title, e.g. "Alabama vs. Georgia - 2025 Season". */
  subtitle: string;
  /** The table's own heading cell, e.g. "2025 Season" or "Season". */
  seasonLabel: string;
  /** "See all charts" target for the embed: this comparison. */
  sourceUrl: string;
  mode: BoxScoreMode;
  onModeChange: (mode: BoxScoreMode) => void;
}

interface Row {
  label: string;
  values: (string | number)[];
}

// Each side's own value (teamValue) for every stat, lined up into one row so
// the teams are compared directly.
const mergeStats = (perSide: AveragedBoxScoreStat[][]): Row[] =>
  (perSide[0] ?? []).map((stat, i) => ({
    label: stat.label,
    values: perSide.map((stats) => stats[i]?.teamValue ?? '—'),
  }));

const ModeToggle: React.FC<{ mode: BoxScoreMode; onModeChange: (m: BoxScoreMode) => void }> = ({
  mode,
  onModeChange,
}) => (
  // Left out of a shared image: the table title already says which mode it shows.
  <div className="flex border border-neutral-300 rounded-lg overflow-hidden h-8" data-share-exclude>
    <button
      onClick={() => onModeChange('averages')}
      className={`px-3 text-sm font-medium transition-colors ${
        mode === 'averages'
          ? 'bg-neutral-200 text-neutral-600 cursor-default'
          : 'bg-white text-neutral-700 hover:bg-neutral-50'
      }`}
    >
      Averages
    </button>
    <button
      onClick={() => onModeChange('totals')}
      className={`px-3 text-sm font-medium transition-colors border-l border-neutral-300 ${
        mode === 'totals'
          ? 'bg-neutral-200 text-neutral-600 cursor-default'
          : 'bg-white text-neutral-700 hover:bg-neutral-50'
      }`}
    >
      Totals
    </button>
  </div>
);

// Same look as Season trends' SeasonBoxScoreTable, with one value column per
// side instead of a fixed team/opponents pair.
const CompareTable: React.FC<{
  rows: Row[];
  title: string;
  sides: CompareBoxScoreSide[];
  isFirst: boolean;
}> = ({ rows, title, sides, isFirst }) => {
  // Three value columns have to fit beside the stat names on a phone.
  const colWidth = sides.length > 2 ? 'w-20 sm:w-24' : 'w-24';
  return (
    <div
      className={`bg-white overflow-hidden ${
        isFirst
          ? 'rounded-none md:rounded-lg border border-neutral-200'
          : 'rounded-b-lg md:rounded-lg border-0 border-l border-r border-b border-neutral-200 md:border'
      }`}
    >
      <table className="min-w-full table-fixed">
        <colgroup>
          <col className="w-auto" />
          {sides.map((side) => (
            <col key={side.label} className={colWidth} />
          ))}
        </colgroup>
        <thead className={isFirst ? '' : 'hidden md:table-header-group'}>
          <tr className="bg-neutral-600 text-white">
            <th
              className="px-4 py-3 text-left text-sm font-semibold border-b-4"
              style={{ borderBottomColor: '#475569' }}
            >
              {title}
            </th>
            {sides.map((side) => (
              <th
                key={side.label}
                className="px-2 sm:px-4 py-3 text-center text-sm font-semibold border-b-4"
                style={{ borderBottomColor: side.color || '#6b7280' }}
              >
                {side.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200">
          {rows.map((row, index) => (
            <tr key={row.label} className={index % 2 === 0 ? 'bg-white' : 'bg-neutral-50'}>
              <td className="px-4 py-3 text-sm font-medium text-neutral-900">{row.label}</td>
              {row.values.map((value, i) => (
                <td key={i} className="px-2 sm:px-4 py-3 text-sm text-neutral-900 text-center font-semibold">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const CompareBoxScore: React.FC<CompareBoxScoreProps> = ({
  sides,
  subtitle,
  seasonLabel,
  sourceUrl,
  mode,
  onModeChange,
}) => {
  const first = mergeStats(sides.map((s) => s.stats.firstTableStats));
  const second = mergeStats(sides.map((s) => s.stats.secondTableStats));
  const modeLabel = mode === 'totals' ? 'Total' : 'Avg';

  const buildEmbed = () =>
    buildBoxScoreEmbedHtml({
      // Reflect the calculation mode the table is currently showing.
      title: `Box Score (${mode === 'totals' ? 'Totals' : 'Averages'})`,
      subtitle,
      sourceUrl,
      columns: sides.map((s) => ({ label: s.label, color: s.color || '#6b7280' })),
      rows: [...first, ...second].map((row) => ({
        label: row.label,
        values: row.values.map(String),
      })),
    });

  return (
    <div id="box-score" data-share-card className="mb-8">
      {/* Mobile-only header card (matches Season trends box score) */}
      <div className="md:hidden bg-white rounded-t-2xl shadow-sm border border-neutral-200 border-b-0 pt-4 px-6 pb-5">
        <div className="flex items-center justify-between">
          <h2 className="headline text-[22px] font-bold text-ink">Box score (season)</h2>
          <div className="flex items-center gap-2">
            <ModeToggle mode={mode} onModeChange={onModeChange} />
            <ShareMenu title="Box score (season)" getEmbedCode={buildEmbed} />
          </div>
        </div>
      </div>

      {/* Desktop: full card */}
      <div className="md:bg-white md:rounded-2xl md:shadow-sm md:border md:border-neutral-200 md:pt-5 md:px-6 md:pb-6">
        <div className="hidden md:flex items-center justify-between mb-6">
          <h2 className="headline text-[22px] font-bold text-ink">Box score (season)</h2>
          <div className="flex items-center gap-2">
            <ModeToggle mode={mode} onModeChange={onModeChange} />
            <ShareMenu title="Box score (season)" getEmbedCode={buildEmbed} />
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-0 md:gap-6">
          <div className="flex-1">
            <CompareTable rows={first} title={`${seasonLabel} (${modeLabel})`} sides={sides} isFirst={true} />
          </div>
          <div className="flex-1">
            <CompareTable rows={second} title="Stats (cont'd)" sides={sides} isFirst={false} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default CompareBoxScore;
