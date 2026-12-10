import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import { AlertCircle, ChevronDown, GitCompareArrows, Play, Plus, X } from 'lucide-react';
import type { PlayData } from '../types';
import { fetchGamesForTeam, type Team, type TeamGame } from '../services/api';
import { fetchSeasonPlayByPlayData, fetchSeasonBoxScores } from '../services/seasonApi';
import type { Game as BoxScoreGame } from '../services/boxScoreApi';
import { processPlayData } from '../utils/metrics';
import { calculateAveragedBoxScore, type BoxScoreMode } from '../utils/seasonBoxScoreMetrics';
import { createPlayerData } from '../utils/chartHelpers';
import { createPlayerOptions } from '../utils/chartOptions';
import { initializeChartDefaults } from '../utils/chartConfig';
import { getDisplayTeamColors } from '../utils/displayTeamColors';
import { useTeams } from '../hooks/useTeams';
import { CURRENT_SEASON, SEASON_YEARS } from '../constants/seasons';
import { useCompareChartData, type CompareSide, type CompareSideView } from '../hooks/useCompareChartData';
import { readParams, writeParams } from '../utils/urlState';
import { encodeGameSelection, decodeGameSelection } from '../utils/trendsUrl';
import { generateTrendsEmbedCode } from '../utils/trendsEmbedGenerator';
import { pinLoadedParams, snapshotParams } from '../utils/shareLink';
import {
  LINE_STYLES,
  SIDE_KEYS,
  barTints,
  compareTitle,
  distinctLineStyle,
  isLineStyle,
  lineStyleProps,
  sideColorKey,
  sideLabels,
  tintColor,
  type LineStyle,
  type SideKey,
} from '../utils/compareSides';
import { isCustomColorId } from '../utils/customColor';
import TeamPicker from './TeamPicker';
import GameMultiSelect from './GameMultiSelect';
import CompareBoxScore from './CompareBoxScore';
import TrendsChartsGrid from './TrendsChartsGrid';
import ShareMenu from './ShareMenu';
import GarbageTimeToggle from './GarbageTimeToggle';
import {
  GARBAGE_TIME_PARAM,
  countGarbageTime,
  countedPerGame,
  countedPlays,
  garbageTimeDefinition,
  garbageTimeNote,
  garbageTimeParamValue,
} from '../utils/garbageTime';

initializeChartDefaults();

const SIDE_NAMES: Record<SideKey, string> = { a: 'Team A', b: 'Team B', c: 'Team C' };
const SIDE_PLACEHOLDERS: Record<SideKey, string> = {
  a: 'e.g., Alabama',
  b: 'e.g., Georgia',
  c: 'e.g., Ohio State',
};

/** One side of the comparison as it counts: garbage time out, when it's excluded. */
const countedSide = (side: CompareSide, excludeGarbageTime: boolean): CompareSide =>
  excludeGarbageTime
    ? {
        ...side,
        allPlays: countedPlays(side.allPlays, true),
        perGamePlays: countedPerGame(side.perGamePlays, true),
      }
    : side;

const sortGames = (a: TeamGame, b: TeamGame) => {
  if (a.seasonType !== b.seasonType) return a.seasonType === 'regular' ? -1 : 1;
  return a.week - b.week;
};

// Load and process one team-season's selected games (plays + per-game plays).
// fullSchedule is the team's complete completed schedule so the per-game charts
// can place each game at its real slot even when a subset is selected.
const loadTeamSeason = async (
  year: number,
  team: string,
  selectedGames: TeamGame[],
  fullSchedule: TeamGame[],
): Promise<CompareSide> => {
  const result = await fetchSeasonPlayByPlayData({
    year,
    team,
    selectedGameIds: selectedGames.map((g) => g.id),
    games: selectedGames,
  });

  const allPlays = processPlayData(result.allPlays);
  const perGamePlays = new Map<number, PlayData[]>();
  result.perGamePlays.forEach((plays, id) => perGamePlays.set(id, processPlayData(plays)));

  return {
    team,
    year,
    games: result.games,
    allPlays,
    perGamePlays,
    schedule: fullSchedule,
  };
};

/**
 * One side's schedule: the team-season's completed games and which of them are
 * picked. A selection read from a link waits in `pending` until the schedule
 * it indexes into has loaded. `onCleared` fires when the side loses its team.
 */
const useSideSchedule = (team: Team | null, year: number, onCleared: () => void) => {
  const [games, setGames] = useState<TeamGame[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const hadTeamRef = useRef(false);
  const onClearedRef = useRef(onCleared);
  useEffect(() => {
    onClearedRef.current = onCleared;
  });

  useEffect(() => {
    let active = true;
    if (!team) {
      setGames([]);
      setSelected([]);
      // Clearing a team mid-restore must drop any pending URL selection (and,
      // through onCleared, cancel auto-compare) so stale indices aren't
      // applied to the next pick.
      setPending(null);
      if (hadTeamRef.current) onClearedRef.current();
      hadTeamRef.current = false;
      return;
    }
    hadTeamRef.current = true;
    setLoading(true);
    fetchGamesForTeam({ year, team: team.school })
      .then((all) => {
        if (!active) return;
        const completed = all.filter((g) => g.completed).sort(sortGames);
        setGames(completed);
        setSelected(pending !== null ? decodeGameSelection(pending, completed) : completed.map((g) => g.id));
        setPending(null);
      })
      .catch(() => {
        if (active) {
          setGames([]);
          setSelected([]);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // `pending` is read once, as the schedule lands; it's set in the same batch
    // as the team it belongs to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team, year]);

  return { games, selected, setSelected, loading, pending, setPending };
};

type PlayerFilter = 'all' | SideKey;
type PlayerCount = number | 'all';

// The player charts' settings live in the URL so a shared chart opens the way
// it was shared: `compareRushers=a-3` is team A's top three rushers. Left out
// at the default, every team and every player.
const PLAYER_VIEW_PARAMS = {
  rushers: 'compareRushers',
  passers: 'comparePassers',
  receivers: 'compareReceivers',
} as const;

const readPlayerView = (key: string): { filter: PlayerFilter; count: PlayerCount } => {
  const [filter, count] = (readParams().get(key) ?? '').split('-');
  return {
    // Links from the two-team days say `both`, which is every team.
    filter: (SIDE_KEYS as readonly string[]).includes(filter) ? (filter as SideKey) : 'all',
    count: /^[1-5]$/.test(count ?? '') ? Number(count) : 'all',
  };
};

const encodePlayerView = (filter: PlayerFilter, count: PlayerCount): string | null =>
  filter === 'all' && count === 'all' ? null : `${filter}-${count}`;

interface LoadedSide {
  key: SideKey;
  side: CompareSide;
  /** The full schedule the selection was made from, to encode it for links. */
  schedule: TeamGame[];
}

interface CompareResult {
  sides: LoadedSide[];
}

interface SideDraw {
  colorId: string;
  lineStyle: LineStyle;
}

const DEFAULT_DRAW: SideDraw = { colorId: 'default', lineStyle: 'solid' };

/** The params a comparison's fetch loads, pinned for its charts' share links. */
const LOADED_KEYS = ['compareYear', ...SIDE_KEYS.flatMap((k) => [`${k}Team`, `${k}Year`, `${k}Games`])];

const bySide = <T,>(make: (key: SideKey) => T): Record<SideKey, T> =>
  ({ a: make('a'), b: make('b'), c: make('c') });

// Small styled <select> used by the player-chart filters. Defined at module
// scope so its identity is stable across renders (otherwise the dropdown would
// remount and close mid-interaction).
const FILTER_SELECT_CLASS =
  'select-field w-auto py-1 pl-2.5 pr-8 text-sm text-neutral-700';

const FilterSelect: React.FC<{
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}> = ({ value, onChange, children }) => (
  <select
    value={value}
    onChange={(e) => onChange(e.target.value)}
    className={FILTER_SELECT_CLASS}
  >
    {children}
  </select>
);

const PlayerTeamFilter: React.FC<{
  value: PlayerFilter;
  onChange: (v: PlayerFilter) => void;
  sides: { key: SideKey; label: string }[];
}> = ({ value, onChange, sides }) => (
  <FilterSelect value={value} onChange={(v) => onChange(v as PlayerFilter)}>
    <option value="all">{sides.length > 2 ? 'All teams' : 'Both teams'}</option>
    {sides.map((s) => (
      <option key={s.key} value={s.key}>
        {s.label}
      </option>
    ))}
  </FilterSelect>
);

const PlayerCountFilter: React.FC<{
  value: PlayerCount;
  onChange: (v: PlayerCount) => void;
}> = ({ value, onChange }) => (
  <FilterSelect value={String(value)} onChange={(v) => onChange(v === 'all' ? 'all' : Number(v))}>
    <option value="all">All</option>
    {[1, 2, 3, 4, 5].map((n) => (
      <option key={n} value={n}>
        Top {n}
      </option>
    ))}
  </FilterSelect>
);

/** A short sample of a side's line, in its color and dash. */
const LineSample: React.FC<{ style: LineStyle; color: string; width?: number }> = ({ style, color, width = 24 }) => {
  const { borderDash, borderCapStyle } = lineStyleProps(style);
  return (
    <svg width={width} height="6" viewBox={`0 0 ${width} 6`} aria-hidden="true" className="block">
      <line
        x1="1.5"
        y1="3"
        x2={width - 1.5}
        y2="3"
        stroke={color}
        strokeWidth="2.5"
        strokeDasharray={borderDash.length ? borderDash.join(' ') : undefined}
        strokeLinecap={borderCapStyle}
      />
    </svg>
  );
};

/**
 * A side's line style, picked by its look alone: the button is the line as
 * it'll be drawn, and the menu is the three lines to choose from. Sits right
 * beside the team field so it reads with the color swatch.
 */
const LineStylePicker: React.FC<{
  value: LineStyle;
  onChange: (v: LineStyle) => void;
  color: string;
  sideName: string;
}> = ({ value, onChange, color, sideName }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = LINE_STYLES.find((s) => s.value === value)?.label ?? 'Solid';

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${sideName} line style: ${current}`}
        title={`Line style: ${current}`}
        className="flex h-[46px] items-center gap-1.5 rounded-lg border border-neutral-300 bg-white pl-3 pr-2 shadow-sm transition-colors hover:border-neutral-400 focus:border-accent focus:outline-none"
      >
        <LineSample style={value} color={color} />
        <ChevronDown className="h-4 w-4 text-neutral-400" aria-hidden="true" />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label={`${sideName} line style`}
          className="absolute right-0 z-20 mt-1 rounded-md border border-neutral-300 bg-white py-1 shadow-lg"
        >
          {LINE_STYLES.map((s) => (
            <li key={s.value} role="option" aria-selected={s.value === value}>
              <button
                type="button"
                onClick={() => {
                  onChange(s.value);
                  setOpen(false);
                }}
                aria-label={s.label}
                title={s.label}
                className={`flex w-full items-center px-3 py-2.5 transition-colors hover:bg-neutral-50 ${
                  s.value === value ? 'bg-neutral-100' : ''
                }`}
              >
                <LineSample style={s.value} color={color} width={40} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const YearSelect: React.FC<{ value: number; onChange: (y: number) => void; label: string }> = ({
  value,
  onChange,
  label,
}) => (
  <div className="w-auto flex-shrink-0">
    <label className="block text-sm font-medium text-neutral-700 mb-2">
      Year
      <span className="sr-only"> for {label}</span>
    </label>
    <select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="select-field w-auto"
    >
      {SEASON_YEARS.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </select>
  </div>
);

/** "2024 season", "2023 and 2024 seasons", "2022, 2023 and 2024 seasons". */
const seasonsLine = (years: number[]): string => {
  const unique = Array.from(new Set(years)).sort((x, y) => x - y);
  if (unique.length === 1) return `${unique[0]} season`;
  return `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]} seasons`;
};

interface TeamCompareViewProps {
  /**
   * The team whose season is loaded on Season trends, if any. Used only to
   * pre-fill Team A when this view has no state of its own — someone who
   * switches over from a team's season is almost certainly about to compare
   * that team against someone.
   */
  defaultTeam?: string | null;
  /** The page's garbage-time setting, shared with Season trends (one URL param). */
  excludeGarbageTime: boolean;
  onExcludeGarbageTimeChange: (exclude: boolean) => void;
}

const TeamCompareView: React.FC<TeamCompareViewProps> = ({
  defaultTeam = null,
  excludeGarbageTime,
  onExcludeGarbageTimeChange,
}) => {
  const { teams: teamList, loading: loadingTeams, error: teamsError } = useTeams();

  // Who and when (what a comparison loads) are kept apart from how each side is
  // drawn (applies the moment it changes), so recoloring a side never makes the
  // charts recount anything.
  const [teams, setTeams] = useState<Record<SideKey, Team | null>>(() => bySide(() => null));
  const [years, setYears] = useState<Record<SideKey, number>>(() => bySide(() => CURRENT_SEASON));
  const [draw, setDraw] = useState<Record<SideKey, SideDraw>>(() => bySide(() => DEFAULT_DRAW));
  const [showThird, setShowThird] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [boxScores, setBoxScores] = useState<Partial<Record<SideKey, BoxScoreGame[]>>>({});
  // In the URL so a shared box score opens on the mode it was shared in.
  const [boxScoreMode, setBoxScoreMode] = useState<BoxScoreMode>(() =>
    readParams().get('compareBoxMode') === 'totals' ? 'totals' : 'averages',
  );
  const handleBoxScoreModeChange = (mode: BoxScoreMode) => {
    setBoxScoreMode(mode);
    writeParams({ compareBoxMode: mode === 'totals' ? mode : null });
  };
  // Fade older seasons that share a color (bars only; lines have their dash).
  // On by default, so the link carries it only when it's off.
  const [fadeShared, setFadeShared] = useState<boolean>(() => readParams().get('compareFade') !== 'off');
  const handleFadeSharedChange = (fade: boolean) => {
    setFadeShared(fade);
    writeParams({ compareFade: fade ? null : 'off' });
  };

  const [initialPlayerViews] = useState(() => ({
    rushers: readPlayerView(PLAYER_VIEW_PARAMS.rushers),
    passers: readPlayerView(PLAYER_VIEW_PARAMS.passers),
    receivers: readPlayerView(PLAYER_VIEW_PARAMS.receivers),
  }));
  const [rushersFilter, setRushersFilter] = useState<PlayerFilter>(initialPlayerViews.rushers.filter);
  const [passersFilter, setPassersFilter] = useState<PlayerFilter>(initialPlayerViews.passers.filter);
  const [receiversFilter, setReceiversFilter] = useState<PlayerFilter>(initialPlayerViews.receivers.filter);
  const [rushersCount, setRushersCount] = useState<PlayerCount>(initialPlayerViews.rushers.count);
  const [passersCount, setPassersCount] = useState<PlayerCount>(initialPlayerViews.passers.count);
  const [receiversCount, setReceiversCount] = useState<PlayerCount>(initialPlayerViews.receivers.count);

  useEffect(() => {
    writeParams({
      [PLAYER_VIEW_PARAMS.rushers]: encodePlayerView(rushersFilter, rushersCount),
      [PLAYER_VIEW_PARAMS.passers]: encodePlayerView(passersFilter, passersCount),
      [PLAYER_VIEW_PARAMS.receivers]: encodePlayerView(receiversFilter, receiversCount),
    });
  }, [rushersFilter, rushersCount, passersFilter, passersCount, receiversFilter, receiversCount]);

  // URL restore/persist plumbing.
  const restoredRef = useRef(false);
  const autoCompareRef = useRef(false);
  const urlReadyRef = useRef(false);
  // A side cleared while a linked comparison is still restoring calls the
  // auto-run off, and the URL is the reader's from then on.
  const cancelAutoCompare = () => {
    if (!autoCompareRef.current) return;
    autoCompareRef.current = false;
    urlReadyRef.current = true;
  };

  // Hooks can't be called in a loop, so one per slot; C idles with no team.
  const schedules = {
    a: useSideSchedule(teams.a, years.a, cancelAutoCompare),
    b: useSideSchedule(teams.b, years.b, cancelAutoCompare),
    c: useSideSchedule(teams.c, years.c, cancelAutoCompare),
  };

  /** The slots on screen: A and B always, C once it's been added. */
  const shownKeys: SideKey[] = showThird ? ['a', 'b', 'c'] : ['a', 'b'];
  /** The slots a comparison would load: every shown slot with a team in it. */
  const activeKeys = shownKeys.filter((k) => teams[k]);

  /**
   * Give side `key` a line style no other side drawn in the same color is
   * already using, so a second Alabama turns up dashed instead of on top of
   * the first.
   */
  const settleLineStyle = (key: SideKey, team: Team | null, colorId: string) => {
    if (!team) return;
    setDraw((prev) => {
      const others = shownKeys
        .filter((k) => k !== key && teams[k])
        .map((k) => ({ colorKey: sideColorKey(teams[k]!.school, prev[k].colorId), style: prev[k].lineStyle }));
      const style = distinctLineStyle(prev[key].lineStyle, sideColorKey(team.school, colorId), others);
      return style === prev[key].lineStyle ? prev : { ...prev, [key]: { ...prev[key], lineStyle: style } };
    });
  };

  const setTeam = (key: SideKey, team: Team | null) => {
    setTeams((prev) => ({ ...prev, [key]: team }));
    settleLineStyle(key, team, draw[key].colorId);
  };
  const setYear = (key: SideKey, year: number) => setYears((prev) => ({ ...prev, [key]: year }));
  const setColor = (key: SideKey, colorId: string) => {
    setDraw((prev) => ({ ...prev, [key]: { ...prev[key], colorId } }));
    settleLineStyle(key, teams[key], colorId);
  };
  const setLineStyle = (key: SideKey, lineStyle: LineStyle) =>
    setDraw((prev) => ({ ...prev, [key]: { ...prev[key], lineStyle } }));

  const addThird = () => {
    // A new side starts on Team A's season: comparing across years is a
    // choice, not something to stumble into.
    setYears((prev) => ({ ...prev, c: prev.a }));
    setShowThird(true);
  };
  const removeThird = () => {
    setShowThird(false);
    setTeams((prev) => ({ ...prev, c: null }));
    setDraw((prev) => ({ ...prev, c: DEFAULT_DRAW }));
  };

  // Restore teams / seasons / colors / line styles / game selections from the
  // URL once the team list is available; auto-run the comparison when at
  // least two teams are present.
  useEffect(() => {
    if (restoredRef.current || teamList.length === 0) return;
    restoredRef.current = true;
    const p = readParams();
    const find = (school: string | null) =>
      school ? teamList.find((t) => t.school.toLowerCase() === school.toLowerCase()) ?? null : null;
    const validYear = (raw: string | null) => {
      const y = Number(raw);
      return raw && Number.isInteger(y) && y > 0 ? y : null;
    };
    // Two-team links carried one shared `compareYear`; it still seeds any
    // side without a season of its own.
    const sharedYear = validYear(p.get('compareYear')) ?? CURRENT_SEASON;
    const restored = bySide((k) => find(p.get(`${k}Team`)));

    setYears(bySide((k) => validYear(p.get(`${k}Year`)) ?? sharedYear));
    // A side whose link names no line style gets the same treatment as one
    // picked by hand: if an earlier side already draws its color solid, it
    // takes the next free style instead of landing on top of it.
    const restoredDraw = bySide<SideDraw>(() => DEFAULT_DRAW);
    SIDE_KEYS.forEach((k, i) => {
      const style = p.get(`${k}Style`);
      const colorId = p.get(`${k}Color`) || 'default';
      const team = restored[k];
      const lineStyle = isLineStyle(style)
        ? style
        : team
          ? distinctLineStyle(
              'solid',
              sideColorKey(team.school, colorId),
              SIDE_KEYS.slice(0, i)
                .filter((o) => restored[o])
                .map((o) => ({
                  colorKey: sideColorKey(restored[o]!.school, restoredDraw[o].colorId),
                  style: restoredDraw[o].lineStyle,
                })),
            )
          : 'solid';
      restoredDraw[k] = { colorId, lineStyle };
    });
    setDraw(restoredDraw);
    SIDE_KEYS.forEach((k) => {
      if (restored[k]) schedules[k].setPending(p.get(`${k}Games`));
    });
    if (restored.c) setShowThird(true);

    if (restored.a && restored.b) {
      setTeams(restored);
      autoCompareRef.current = true;
    } else {
      // Nothing of this view's own in the link, so carry over the team being
      // looked at on Season trends. Only when the link names no side: an
      // existing comparison, even part of one, wins. Pre-fill only — it never
      // starts a comparison, since that would fire a season fetch nobody asked
      // for.
      const named = SIDE_KEYS.some((k) => restored[k]);
      setTeams(named ? restored : { ...restored, a: find(defaultTeam) });
      urlReadyRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamList, defaultTeam]);

  const sameSeasonTwice = activeKeys.some((k, i) =>
    activeKeys.slice(i + 1).some((o) => teams[o]!.school === teams[k]!.school && years[o] === years[k]),
  );

  const canCompare =
    !!teams.a &&
    !!teams.b &&
    !sameSeasonTwice &&
    activeKeys.every((k) => schedules[k].selected.length > 0 && !schedules[k].loading) &&
    !loading;

  // Bumped by every comparison and by unmount. A load outlives its view when
  // the reader switches tabs, and the share-link pin is page-wide: without
  // this, a comparison abandoned mid-load could land after the one on screen
  // and point every chart link at teams nobody is looking at.
  const compareRunRef = useRef(0);
  useEffect(
    () => () => {
      compareRunRef.current += 1;
    },
    [],
  );

  // A comparison opened from a link keeps the link's player filters; one the
  // reader starts afresh resets them.
  const handleCompare = async (restoringFromUrl = false) => {
    if (!teams.a || !teams.b || sameSeasonTwice) return;
    const keys = activeKeys;
    const run = ++compareRunRef.current;
    setLoading(true);
    setError(null);
    // What this fetch loads, for the charts' share links (see pinLoadedParams).
    const loadedView = snapshotParams(LOADED_KEYS);
    try {
      const loaded: LoadedSide[] = [];
      // Sequentially to keep request bursts close to a single-team season fetch.
      for (const key of keys) {
        const { games, selected } = schedules[key];
        const picked = games.filter((g) => selected.includes(g.id));
        const side = await loadTeamSeason(years[key], teams[key]!.school, picked, games);
        loaded.push({ key, side, schedule: games });
      }
      // useCompareChartData returns null (blank UI) if any side has no plays,
      // so fail loudly with a clear message instead of rendering nothing.
      if (loaded.some((l) => !l.side.allPlays.length)) {
        throw new Error('No play-by-play data found for the selected games.');
      }
      const boxes: Partial<Record<SideKey, BoxScoreGame[]>> = {};
      for (const l of loaded) {
        boxes[l.key] = (await fetchSeasonBoxScores(l.side.games, l.side.team, () => {})).boxScores;
      }
      if (run !== compareRunRef.current) return;
      setResult({ sides: loaded });
      setBoxScores(boxes);
      pinLoadedParams(loadedView);
      if (!restoringFromUrl) {
        setRushersFilter('all');
        setPassersFilter('all');
        setReceiversFilter('all');
        setRushersCount('all');
        setPassersCount('all');
        setReceiversCount('all');
      }
    } catch (err) {
      if (run !== compareRunRef.current) return;
      console.error(err);
      setError('Failed to load comparison data. Please try again.');
      setResult(null);
    } finally {
      if (run === compareRunRef.current) setLoading(false);
    }
  };

  const countedSides = useMemo(
    () => result?.sides.map((l) => ({ key: l.key, side: countedSide(l.side, excludeGarbageTime) })) ?? [],
    [result, excludeGarbageTime],
  );
  const views = useMemo<CompareSideView[]>(
    () =>
      countedSides.map(({ key, side }) => ({
        key,
        side,
        colorId: draw[key].colorId,
        lineStyle: draw[key].lineStyle,
      })),
    [countedSides, draw],
  );
  const chartData = useCompareChartData(views, fadeShared);

  // Each team's own offense: the only plays a comparison counts.
  const garbagePlays = useMemo(
    () =>
      result?.sides.reduce(
        (sum, { side }) => sum + countGarbageTime(side.allPlays.filter((p) => p.offense === side.team)),
        0,
      ) ?? 0,
    [result],
  );

  // Auto-run the comparison after a URL restore, once every named side's games
  // have loaded and any pending game selection has been applied.
  useEffect(() => {
    if (!autoCompareRef.current) return;
    if (!teams.a || !teams.b) return;
    const keys = activeKeys;
    if (
      keys.some(
        (k) =>
          schedules[k].loading ||
          schedules[k].pending !== null ||
          schedules[k].games.length === 0 ||
          schedules[k].selected.length === 0,
      )
    ) {
      return;
    }
    autoCompareRef.current = false;
    urlReadyRef.current = true;
    void handleCompare(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    teams,
    showThird,
    schedules.a.games, schedules.a.selected, schedules.a.loading, schedules.a.pending,
    schedules.b.games, schedules.b.selected, schedules.b.loading, schedules.b.pending,
    schedules.c.games, schedules.c.selected, schedules.c.loading, schedules.c.pending,
  ]);

  // Persist the comparison inputs to the URL (namespaced so they don't collide
  // with the single-team Season trends params).
  useEffect(() => {
    if (!urlReadyRef.current) return;
    const updates: Record<string, string | null> = { compareYear: null };
    SIDE_KEYS.forEach((k) => {
      const shown = shownKeys.includes(k);
      const team = shown ? teams[k] : null;
      updates[`${k}Team`] = team?.school ?? null;
      // A and B always keep a season, as compareYear always did; C only once
      // it has a team.
      updates[`${k}Year`] = shown && (k !== 'c' || team) ? String(years[k]) : null;
      updates[`${k}Color`] = team && draw[k].colorId !== 'default' ? draw[k].colorId : null;
      updates[`${k}Style`] = team && draw[k].lineStyle !== 'solid' ? draw[k].lineStyle : null;
      updates[`${k}Games`] = team ? encodeGameSelection(schedules[k].selected, schedules[k].games) : null;
    });
    writeParams(updates);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    teams,
    years,
    draw,
    showThird,
    schedules.a.selected, schedules.a.games,
    schedules.b.selected, schedules.b.games,
    schedules.c.selected, schedules.c.games,
  ]);

  const loadedSides = useMemo(() => result?.sides.map((l) => l.side) ?? [], [result]);
  const labels = useMemo(() => sideLabels(loadedSides), [loadedSides]);
  const title = useMemo(() => compareTitle(loadedSides), [loadedSides]);
  const tints = useMemo(
    () =>
      fadeShared
        ? barTints(result?.sides.map((l) => ({ team: l.side.team, year: l.side.year, colorId: draw[l.key].colorId })) ?? [])
        : (result?.sides.map(() => 0) ?? []),
    [result, draw, fadeShared],
  );

  const averaged = useMemo(
    () =>
      result?.sides.map((l) => {
        const boxes = boxScores[l.key];
        return boxes?.length ? calculateAveragedBoxScore(boxes, l.side.team, boxScoreMode) : null;
      }) ?? [],
    [boxScores, result, boxScoreMode],
  );

  const playerOptions = createPlayerOptions();

  // This comparison as a link: the same params the page persists to its URL.
  const compareUrl = useMemo(() => {
    if (!result) return null;
    const params = new URLSearchParams();
    params.set('view', 'compare');
    result.sides.forEach(({ key, side, schedule }) => {
      params.set(`${key}Team`, side.team);
      params.set(`${key}Year`, String(side.year));
      if (draw[key].colorId !== 'default') params.set(`${key}Color`, draw[key].colorId);
      if (draw[key].lineStyle !== 'solid') params.set(`${key}Style`, draw[key].lineStyle);
      const games = encodeGameSelection(side.games.map((g) => g.id), schedule);
      if (games) params.set(`${key}Games`, games);
    });
    const garbageTime = garbageTimeParamValue(excludeGarbageTime);
    if (garbageTime) params.set(GARBAGE_TIME_PARAM, garbageTime);
    if (!fadeShared) params.set('compareFade', 'off');
    return `https://graphingcollegefootball.com/trends?${params.toString()}`;
  }, [result, draw, excludeGarbageTime, fadeShared]);

  const embedSubtitle = title.year ? `${title.matchup} - ${title.year} Season` : title.matchup;

  // Embed overrides shared by the grid + player charts: link back to this
  // comparison with compare wording.
  const compareEmbedOptions = useMemo(() => {
    if (!result || !compareUrl) return undefined;
    const note = garbageTimeNote(excludeGarbageTime, garbagePlays);
    return {
      url: compareUrl,
      subtitle: `${embedSubtitle}${note ? ` • ${note}` : ''}`,
      mode: 'compare' as const,
      definitions: note ? [garbageTimeDefinition(false)] : undefined,
    };
  }, [result, compareUrl, embedSubtitle, excludeGarbageTime, garbagePlays]);

  const firstYear = result?.sides[0]?.side.year ?? CURRENT_SEASON;
  const mostGames = Math.max(0, ...(result?.sides.map((l) => l.side.games.length) ?? []));

  /** A player chart's embed code, for its share menu. */
  const playerEmbed = (chartId: string, chartTitle: string, data: unknown) =>
    result
      ? () =>
          generateTrendsEmbedCode(
            chartId,
            chartTitle,
            data,
            'bar',
            title.matchup,
            firstYear,
            mostGames,
            draw.a.colorId,
            compareEmbedOptions,
          )
      : undefined;

  const loadedKeys = new Set(result?.sides.map((l) => l.key) ?? []);
  /** A filter naming a side this comparison doesn't have shows every side. */
  const effectiveFilter = (filter: PlayerFilter): PlayerFilter =>
    filter !== 'all' && !loadedKeys.has(filter) ? 'all' : filter;

  // Take the top-N per included side, then concatenate (players come
  // pre-sorted by total within each side). count 'all' shows every player.
  const selectPlayers = (players: any[], filter: PlayerFilter, count: PlayerCount) => {
    if (!result) return players;
    const f = effectiveFilter(filter);
    const keys = f === 'all' ? result.sides.map((l) => l.key) : [f];
    return keys.flatMap((key) => {
      const forSide = players.filter((p) => p.side === key);
      return count === 'all' ? forSide : forSide.slice(0, count);
    });
  };

  /** Player bars, with each player's season on his label when sides span years. */
  const playerChart = (players: any[], filter: PlayerFilter, count: PlayerCount, type: 'rush' | 'pass' | 'receive') => {
    const picked = selectPlayers(players, filter, count);
    const data = createPlayerData(picked, type);
    if (!picked.some((p) => p.seasonTag)) return data;
    return { ...data, labels: data.labels.map((label: string, i: number) => `${label} ${picked[i].seasonTag}`) };
  };

  const playerSides = result?.sides.map((l, i) => ({ key: l.key, label: labels[i] })) ?? [];

  const rushersData = chartData ? playerChart(chartData.allRushers, rushersFilter, rushersCount, 'rush') : null;
  const passersData = chartData ? playerChart(chartData.allPassers, passersFilter, passersCount, 'pass') : null;
  const receiversData = chartData ? playerChart(chartData.allReceivers, receiversFilter, receiversCount, 'receive') : null;

  const boxScoreSides =
    result && averaged.every(Boolean)
      ? result.sides.map((l, i) => ({
          label: labels[i],
          color: tintColor(getDisplayTeamColors(l.side.team, draw[l.key].colorId).success, tints[i] ?? 0),
          stats: averaged[i]!,
        }))
      : null;

  // The fade as the panel stands (before Compare), so each team's swatch shows
  // the bar color it will actually get.
  const panelKeys = shownKeys.filter((k) => teams[k]);
  const panelTints = fadeShared
    ? barTints(panelKeys.map((k) => ({ team: teams[k]!.school, year: years[k], colorId: draw[k].colorId })))
    : panelKeys.map(() => 0);
  const fadedSwatch = (key: SideKey): { color: string; note: string } | undefined => {
    const i = panelKeys.indexOf(key);
    const tint = i >= 0 ? panelTints[i] : 0;
    if (!tint) return undefined;
    return {
      color: tintColor(getDisplayTeamColors(teams[key]!.school, draw[key].colorId).success, tint),
      note: 'Faded on bar charts: an older season sharing this color. Pick a custom color, or turn off fading, to draw it as picked.',
    };
  };
  /** Whether any two teams on the panel would fade: same color, neither custom. */
  const fadeableKeys = panelKeys.filter((k) => !isCustomColorId(draw[k].colorId));
  const colorsShared =
    new Set(fadeableKeys.map((k) => sideColorKey(teams[k]!.school, draw[k].colorId))).size < fadeableKeys.length;

  /** A side's sample line color, for its line-style picker. */
  const swatchColor = (key: SideKey) =>
    teams[key] ? getDisplayTeamColors(teams[key]!.school, draw[key].colorId).success : '#A8A29E';

  return (
    <div>
      {/* Inputs: a row per team-season, then add-a-team + compare */}
      <div className="config-panel mb-7 sm:mb-8">
        <div className="flex flex-col gap-4">
          {shownKeys.map((key) => (
            // Year, then the team with its line style beside the color swatch,
            // as on Season trends. Below lg the games drop to their own line,
            // so the team name never gets squeezed.
            <div key={key} className="flex flex-wrap items-end gap-4 lg:flex-nowrap">
              <div className="flex w-full min-w-0 items-end gap-2 sm:gap-4 lg:flex-1">
                <YearSelect value={years[key]} onChange={(y) => setYear(key, y)} label={SIDE_NAMES[key]} />
                <div className="flex min-w-0 flex-1 items-end gap-2">
                  <TeamPicker
                    label={SIDE_NAMES[key]}
                    value={teams[key]}
                    onChange={(team) => setTeam(key, team)}
                    teams={teamList}
                    loading={loadingTeams}
                    placeholder={SIDE_PLACEHOLDERS[key]}
                    colorId={draw[key].colorId}
                    onColorChange={(colorId) => setColor(key, colorId)}
                    displayColor={fadedSwatch(key)?.color}
                    displayColorNote={fadedSwatch(key)?.note}
                  />
                  <LineStylePicker
                    value={draw[key].lineStyle}
                    onChange={(style) => setLineStyle(key, style)}
                    color={swatchColor(key)}
                    sideName={SIDE_NAMES[key]}
                  />
                </div>
              </div>
              <GameMultiSelect
                label={`${SIDE_NAMES[key]} games`}
                teamName={teams[key]?.school ?? ''}
                games={schedules[key].games}
                selectedIds={schedules[key].selected}
                onChange={schedules[key].setSelected}
                loading={schedules[key].loading}
                disabled={!teams[key]}
              />
              {key === 'c' && (
                <button
                  type="button"
                  onClick={removeThird}
                  className="inline-flex w-full items-center gap-1.5 text-sm text-neutral-500 hover:text-ink transition-colors lg:h-[46px] lg:w-6 lg:flex-shrink-0 lg:justify-center"
                  aria-label="Remove Team C"
                  title="Remove Team C"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span className="lg:hidden">Remove Team C</span>
                </button>
              )}
              {/* Keeps A and B lined up with C, whose row ends in its remove button. */}
              {key !== 'c' && showThird && <span className="hidden lg:block lg:w-6 lg:flex-shrink-0" aria-hidden="true" />}
            </div>
          ))}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
            <div className="w-full sm:w-auto sm:flex-shrink-0">
              <button
                onClick={() => handleCompare()}
                disabled={!canCompare}
                className="btn-ink w-full sm:w-auto"
              >
                {loading ? (
                  <span>Comparing...</span>
                ) : (
                  <>
                    <span>Compare</span>
                    <Play className="h-5 w-5" />
                  </>
                )}
              </button>
            </div>
            <label
              className={`inline-flex items-center gap-2 text-sm transition-colors ${
                colorsShared ? 'text-neutral-700' : 'text-neutral-500'
              }`}
              title="When teams share a color, the newest season keeps it and older seasons are drawn lighter on the bar charts. Lines use their line style instead."
            >
              <input
                type="checkbox"
                checked={fadeShared}
                onChange={(e) => handleFadeSharedChange(e.target.checked)}
                className="h-4 w-4 rounded border-neutral-300 accent-[var(--accent)]"
              />
              Fade older seasons that share a color
            </label>
            {!showThird && (
              <button
                type="button"
                onClick={addThird}
                className="inline-flex items-center gap-1.5 self-start sm:self-auto text-sm font-medium text-neutral-600 hover:text-ink transition-colors"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add a third team
              </button>
            )}
          </div>
        </div>
        {sameSeasonTwice && (
          <p className="text-sm text-amber-700 mt-3">
            The same team and season are picked twice. Change the team or the season on one of them.
          </p>
        )}
        {teamsError && (
          <p className="text-sm text-red-700 mt-3">
            Couldn't load the team list. Check your connection and refresh to try again.
          </p>
        )}
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-8 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-red-700 text-sm">{error}</p>
        </div>
      )}

      {loading && (
        <div className="bg-neutral-100 border border-neutral-300 rounded-lg p-6 mb-8">
          <p className="text-neutral-700 font-medium">
            Loading season data for {activeKeys.length > 2 ? 'all three teams' : 'both teams'}... this can take a
            moment.
          </p>
        </div>
      )}

      {!loading && result && chartData && rushersData && passersData && receiversData && (
        <>
          <div className="mb-6">
            <h2 className="headline text-[26px] text-ink">{title.matchup}</h2>
            <p className="text-neutral-600">{seasonsLine(loadedSides.map((s) => s.year))}</p>
            <GarbageTimeToggle
              className="mt-3"
              exclude={excludeGarbageTime}
              onChange={onExcludeGarbageTimeChange}
              garbagePlays={garbagePlays}
              scope="these games"
            />
          </div>

          {/* Consolidated box score: the teams compared directly */}
          {boxScoreSides && compareUrl && (
            <CompareBoxScore
              sides={boxScoreSides}
              subtitle={embedSubtitle}
              seasonLabel={title.year ? `${title.year} Season` : 'Season'}
              sourceUrl={compareUrl}
              mode={boxScoreMode}
              onModeChange={handleBoxScoreModeChange}
            />
          )}

          {/* Comparison charts (same grid/order as Season trends) */}
          <TrendsChartsGrid
            chartData={chartData}
            team={title.matchup}
            year={firstYear}
            gamesCount={mostGames}
            selectedTeamColor={draw.a.colorId}
            perGameChartType={chartData.perGameChartType}
            hidePerGameLines={chartData.perGameChartType === 'bar'}
            embedOptions={compareEmbedOptions}
          />

          {/* Player charts (every side; per-side filter + top-N per chart) */}
          <div className="mt-8">
            <h2 className="headline text-[26px] text-ink mb-3">Player charts</h2>
            <GarbageTimeToggle
              className="mb-6"
              exclude={excludeGarbageTime}
              onChange={onExcludeGarbageTimeChange}
              garbagePlays={garbagePlays}
              scope="these games"
            />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-6">
                <div id="top-rushers" data-share-card className="bg-white rounded-xl border border-neutral-200 shadow-sm">
                  <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-neutral-200">
                    <h3 className="headline relative top-px text-[17px] font-bold text-ink">Top rushers</h3>
                    <PlayerTeamFilter
                      value={effectiveFilter(rushersFilter)}
                      onChange={setRushersFilter}
                      sides={playerSides}
                    />
                    <PlayerCountFilter value={rushersCount} onChange={setRushersCount} />
                    <ShareMenu
                      className="ml-auto"
                      title="Top Rushers"
                      getEmbedCode={playerEmbed('top-rushers', 'Top Rushers', rushersData)}
                    />
                  </div>
                  <div className="pt-4 px-4 pb-4 sm:pt-5 sm:px-6 sm:pb-6">
                    <div className="h-80">
                      <Bar data={rushersData as any} options={playerOptions} />
                    </div>
                  </div>
                </div>

                <div id="top-passers" data-share-card className="bg-white rounded-xl border border-neutral-200 shadow-sm">
                  <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-neutral-200">
                    <h3 className="headline relative top-px text-[17px] font-bold text-ink">Top passers</h3>
                    <PlayerTeamFilter
                      value={effectiveFilter(passersFilter)}
                      onChange={setPassersFilter}
                      sides={playerSides}
                    />
                    <PlayerCountFilter value={passersCount} onChange={setPassersCount} />
                    <ShareMenu
                      className="ml-auto"
                      title="Top Passers"
                      getEmbedCode={playerEmbed('top-passers', 'Top Passers', passersData)}
                    />
                  </div>
                  <div className="pt-4 px-4 pb-4 sm:pt-5 sm:px-6 sm:pb-6">
                    <div style={{ height: '200px' }}>
                      <Bar data={passersData as any} options={playerOptions} />
                    </div>
                  </div>
                </div>
              </div>

              <div id="top-receivers" data-share-card className="bg-white rounded-xl border border-neutral-200 shadow-sm">
                <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-neutral-200">
                  <h3 className="headline relative top-px text-[17px] font-bold text-ink">Top receivers</h3>
                  <PlayerTeamFilter
                    value={effectiveFilter(receiversFilter)}
                    onChange={setReceiversFilter}
                    sides={playerSides}
                  />
                  <PlayerCountFilter value={receiversCount} onChange={setReceiversCount} />
                  <ShareMenu
                    className="ml-auto"
                    title="Top Receivers"
                    getEmbedCode={playerEmbed('top-receivers', 'Top Receivers', receiversData)}
                  />
                </div>
                <div className="pt-5 px-6 pb-6 sm:pt-5 sm:px-6 sm:pb-6">
                  <div className="h-[640px]">
                    <Bar data={receiversData as any} options={playerOptions} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {!loading && !result && !error && (
        <div className="text-center py-8">
          <div className="bg-white rounded-2xl shadow-sm border border-neutral-200 p-16">
            <GitCompareArrows className="h-16 w-16 text-neutral-400 mx-auto mb-4" />
            <h3 className="headline text-[22px] font-bold text-ink mb-2">Compare teams and seasons</h3>
            <p className="text-neutral-600 max-w-md mx-auto">
              Pick two or three teams — or one team in different seasons — choose which games to include
              for each, then click Compare to see the same season-trends charts — box score, success
              rate, explosiveness, play-type splits, and player charts — set directly against each other.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default TeamCompareView;
