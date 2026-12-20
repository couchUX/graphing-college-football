import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Line, Bar } from 'react-chartjs-2';
import { PlayData } from '../types';
import { useChartData } from '../hooks/useChartData';
import { track } from '../utils/analytics';
import GameWaveChart, { GAME_WAVE_ID, GAME_WAVE_TITLE } from './GameWaveChart';
import ChartCard from './ChartCard';
import GarbageTimeToggle from './GarbageTimeToggle';
import MetricToggle from './MetricToggle';
import { EPA_DEFINITION, METRIC_PARAM, metricParamValue, type ChartMetric } from '../utils/epa';
import {
  createLineOptionsPlayNumberSRXR,
  createLineOptionsTeamPlay,
  createPlayMapOptions,
  createBarOptions,
  createDriveOptions,
  createPlayerOptions,
  createWinProbabilityOptions
} from '../utils/chartOptions';
import { initializeChartDefaults } from '../utils/chartConfig';
import { generateChartEmbed } from '../utils/chartEmbedGenerator';
import { BASE_DEFINITIONS } from '../utils/embedDefinitions';
import { CHART_HEIGHTS } from '../constants/chartDimensions';
import { formatMatchup } from '../utils/matchup';
import {
  GARBAGE_TIME_PARAM,
  countGarbageTime,
  garbageTimeDefinition,
  garbageTimeNote,
  garbageTimeParamValue,
} from '../utils/garbageTime';

// Initialize Chart.js defaults
initializeChartDefaults();

interface ChartsGridProps {
  plays: PlayData[];
  team: string;
  selectedTeamColor?: string;
  selectedOpponentColor?: string;
  currentParams?: {
    year: number;
    week: number;
    seasonType: string;
    team: string;
    gameId?: string;
    awayTeam?: string;
    neutralSite?: boolean;
  } | null;
  winProbabilityData?: Record<string, any>[];
  rawApiData?: Record<string, any>[];
  /** Leave garbage-time plays out of the numbers (and gray them where they're drawn). */
  excludeGarbageTime?: boolean;
  /** Flips the page's garbage-time setting; given, each section header carries the switch. */
  onExcludeGarbageTimeChange?: (exclude: boolean) => void;
  /** SR or EPA for the team and player charts (rush rate, Game Wave and win probability don't change). */
  metric?: ChartMetric;
  /** Flips the page's metric; given, the team and player sections carry the switch. */
  onMetricChange?: (metric: ChartMetric) => void;
}

/** A chart as both a rendered node and everything its embed needs. */
interface ChartEntry {
  id: string;
  title: string;
  node: React.ReactNode;
  data: any;
  options: any;
  chartType: 'bar' | 'line';
  height?: number;
  mobileHeight?: number;
}

/** Charts that switch to EPA in EPA mode. */
const hasEpaVersion = (chartId: string) =>
  chartId !== 'win-probability' && !chartId.includes('rush-rate');

/** Chart-specific bullets for the embed's "Data definitions" accordion. */
const definitionsFor = (chartId: string, metric: ChartMetric = 'sr'): string[] => {
  if (metric === 'epa' && hasEpaVersion(chartId)) {
    if (chartId.includes('play-map')) {
      return [
        EPA_DEFINITION,
        '<strong>Play Map:</strong> Each point is one play at its EPA; filled points gained expected points',
        '<strong>Circles:</strong> Rushing plays, <strong>Triangles:</strong> Passing plays',
      ];
    }
    if (chartId.startsWith('top-')) {
      return [EPA_DEFINITION, '<strong>Bars:</strong> Each player\u2019s total EPA; a pass play counts for both the passer and the receiver'];
    }
    if (chartId.endsWith('-bars') || chartId === 'overall-team-performance') {
      return [EPA_DEFINITION, '<strong># Plays:</strong> Numbers shown in bars represent total play counts'];
    }
    if (chartId.includes('drive-metrics')) {
      return [EPA_DEFINITION, '<strong>Play counts:</strong> Labels on the EPA bars show the number of plays in each drive'];
    }
    return [EPA_DEFINITION, '<strong>Lines:</strong> Running EPA per play; the gray band marks the 0.13 FBS average'];
  }
  if (chartId === 'win-probability') {
    return [
      '<strong>Win Probability:</strong> Likelihood of winning based on game situation',
      '<strong>Line Color:</strong> Gradient reflects which team is favored',
      '<strong>50% Line:</strong> Dashed line indicates even odds',
      '<strong>Data Source:</strong> <a href="https://collegefootballdata.com/win-probability" target="_blank" style="color: #525252; text-decoration: underline;">CollegeFootballData.com</a> win probability models',
    ];
  }
  if (chartId.includes('play-map')) {
    return [
      ...BASE_DEFINITIONS,
      '<strong>Play Map:</strong> Each point represents yards gained on a single play',
      '<strong>Circles:</strong> Rushing plays, <strong>Triangles:</strong> Passing plays',
    ];
  }
  if (chartId.includes('drive-metrics')) {
    return [
      ...BASE_DEFINITIONS,
      '<strong>Drive Metrics:</strong> Success and explosiveness rates calculated per drive',
      '<strong>Play counts:</strong> Gray bars show number of plays in each drive',
    ];
  }
  if (chartId.includes('rush-rate')) {
    return [
      ...BASE_DEFINITIONS,
      '<strong>Rush Rate:</strong> Percentage of offensive plays that are rushing attempts',
      '<strong>Gray area:</strong> Represents 50/50 balanced offense',
    ];
  }
  if (chartId.startsWith('top-')) {
    return BASE_DEFINITIONS;
  }
  if (chartId.endsWith('-bars') || chartId === 'overall-team-performance') {
    return [
      ...BASE_DEFINITIONS,
      '<strong># Plays:</strong> Numbers shown in bars represent total play counts',
      '<strong>NCAA Avg:</strong> Dashed line shows 42% (roughly NCAA average) success rate',
    ];
  }
  return [...BASE_DEFINITIONS, '<strong>Gray area:</strong> Represents 42% (roughly NCAA average) success rate'];
};

/** The embed's note on garbage time, for charts copied while it's excluded. */
const GARBAGE_TIME_DEFINITION = garbageTimeDefinition(true);

/** Team filter for the player charts. Module scope so it isn't remounted (and
 *  doesn't lose focus) on every parent render. */
const TeamFilterDropdown: React.FC<{
  value: string;
  onChange: (value: string) => void;
  teamName: string;
  opponentName: string;
  label: string;
}> = ({ value, onChange, teamName, opponentName, label }) => (
  <select
    value={value}
    onChange={(e) => onChange(e.target.value)}
    aria-label={label}
    className="select-field w-auto py-1 pl-2.5 pr-8 text-[13px] text-neutral-700"
  >
    <option value="both">Both teams</option>
    <option value={teamName}>{teamName}</option>
    <option value={opponentName}>{opponentName}</option>
  </select>
);

const ChartsGrid: React.FC<ChartsGridProps> = ({
  plays,
  team,
  selectedTeamColor = 'default',
  selectedOpponentColor = 'default',
  currentParams = null,
  winProbabilityData = [],
  rawApiData = [],
  excludeGarbageTime = false,
  onExcludeGarbageTimeChange,
  metric = 'sr',
  onMetricChange,
}) => {
  // Player chart team filters, seeded from the URL so shared links keep them.
  const initialTeamFilter = () =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('playerTeam') || 'both'
      : 'both';

  const [rushersTeamFilter, setRushersTeamFilter] = useState<string>(initialTeamFilter);
  const [passersTeamFilter, setPassersTeamFilter] = useState<string>(initialTeamFilter);
  const [receiversTeamFilter, setReceiversTeamFilter] = useState<string>(initialTeamFilter);

  // Reflect the filter in the URL only while all three agree, so the shared
  // link describes an unambiguous state.
  useEffect(() => {
    if (rushersTeamFilter !== passersTeamFilter || passersTeamFilter !== receiversTeamFilter) return;

    const urlParams = new URLSearchParams(window.location.search);
    if (rushersTeamFilter === 'both') {
      urlParams.delete('playerTeam');
    } else {
      urlParams.set('playerTeam', rushersTeamFilter);
    }
    const query = urlParams.toString();
    // Keep the fragment: it may be a deep link to one of these charts.
    const { pathname, hash } = window.location;
    window.history.replaceState({}, '', `${pathname}${query ? `?${query}` : ''}${hash}`);
  }, [rushersTeamFilter, passersTeamFilter, receiversTeamFilter]);

  const chartData = useChartData(
    plays,
    team,
    selectedTeamColor,
    selectedOpponentColor,
    winProbabilityData,
    rawApiData,
    excludeGarbageTime,
    metric
  );

  // What a copied chart says about the plays it leaves out.
  const garbagePlays = useMemo(() => countGarbageTime(plays), [plays]);
  const garbageNote = garbageTimeNote(excludeGarbageTime, garbagePlays);

  const {
    team: selectedTeam,
    opponentTeam,
    overallTeamData,
    teamLinesData,
    teamPlayTypeLinesData,
    opponentPlayTypeLinesData,
    teamRushRateData,
    opponentRushRateData,
    teamPlayMapData,
    opponentPlayMapData,
    teamDriveChartData,
    opponentDriveChartData,
    teamMinY,
    teamMaxY,
    oppMinY,
    oppMaxY,
    teamDriveData,
    opponentDriveData,
    allRushers,
    allPassers,
    allReceivers,
    createTeamVsOpponentBarData,
    createPlayerData,
    winProbabilityData: winProbChartData,
  } = chartData;

  // Options are pure functions of their inputs; rebuilding them on every
  // render handed 19 charts brand-new option objects on each filter change.
  const lineOptionsPlayNumberSRXR = useMemo(() => createLineOptionsPlayNumberSRXR(metric), [metric]);
  const lineOptionsTeamPlay = useMemo(() => createLineOptionsTeamPlay(metric), [metric]);
  // Rush rate is a share of plays whatever the metric.
  const lineOptionsRushRate = useMemo(() => createLineOptionsTeamPlay(), []);
  const barOptions = useMemo(() => createBarOptions(metric), [metric]);
  const playerOptions = useMemo(() => createPlayerOptions(metric), [metric]);
  const winProbabilityOptions = useMemo(() => createWinProbabilityOptions(), []);
  const teamPlayMapOptions = useMemo(() => createPlayMapOptions(teamMinY, teamMaxY, metric), [teamMinY, teamMaxY, metric]);
  const opponentPlayMapOptions = useMemo(() => createPlayMapOptions(oppMinY, oppMaxY, metric), [oppMinY, oppMaxY, metric]);
  // In EPA mode a drive is one bar labeled with its play count, which is
  // exactly the category bars' layout, so it borrows their options.
  const driveOptions = useMemo(
    () => (metric === 'epa' ? createBarOptions('epa') : createDriveOptions(teamDriveData, opponentDriveData)),
    [teamDriveData, opponentDriveData, metric]
  );

  const filteredPlayers = (players: any[], teamFilter: string) =>
    teamFilter === 'both' ? players : players.filter(p => p.team === teamFilter);

  const matchupSubtitle = (() => {
    if (!currentParams) return undefined;
    const teams = formatMatchup(selectedTeam, opponentTeam, currentParams);
    const wallclock = plays[0]?.wallclock;
    if (wallclock) {
      const date = new Date(wallclock);
      if (!Number.isNaN(date.getTime())) {
        return `${teams} • ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
      }
    }
    return `${teams} • ${currentParams.year}`;
  })();
  // Charts built from the plays say what they leave out. Win probability is
  // CFBD's model, so it keeps the plain line.
  const gameSubtitle = matchupSubtitle && garbageNote ? `${matchupSubtitle} • ${garbageNote}` : matchupSubtitle;
  const subtitleFor = (chartId: string) => (chartId === 'win-probability' ? matchupSubtitle : gameSubtitle);

  /** "See all charts" target. Player charts pass their own filter so the link
   *  restores the view the embed shows, not whatever the rushers chart is on. */
  const gameUrlFor = (teamFilter?: string) => {
    if (!currentParams) return 'https://graphingcollegefootball.com';
    const params = new URLSearchParams({ year: String(currentParams.year), team: currentParams.team });
    if (currentParams.gameId) params.set('gameId', String(currentParams.gameId));
    if (selectedTeamColor !== 'default') params.set('teamColor', selectedTeamColor);
    if (selectedOpponentColor !== 'default') params.set('opponentColor', selectedOpponentColor);
    if (teamFilter && teamFilter !== 'both') params.set('playerTeam', teamFilter);
    const garbageTime = garbageTimeParamValue(excludeGarbageTime);
    if (garbageTime) params.set(GARBAGE_TIME_PARAM, garbageTime);
    const metricValue = metricParamValue(metric);
    if (metricValue) params.set(METRIC_PARAM, metricValue);
    return `https://graphingcollegefootball.com/?${params}`;
  };

  /** The Games page's embed event, with the game it came from. The share menu
   *  logs every share action generically; this keeps the older, richer event. */
  const trackEmbed = (chart: { id: string; title: string; chartType: string }) => () =>
    track('copy_embed', {
      event_category: 'user_interaction',
      event_label: `${chart.id}_${chart.title}`,
      custom_parameter_chart_id: chart.id,
      custom_parameter_chart_title: chart.title,
      custom_parameter_chart_type: chart.chartType,
      custom_parameter_team: currentParams?.team || '',
      custom_parameter_year: currentParams?.year || '',
      custom_parameter_week: currentParams?.week || '',
      custom_parameter_season_type: currentParams?.seasonType || '',
    });

  /** The page URL only carries `playerTeam` while all three player charts
   *  agree, so each player chart's link pins its own filter. */
  const playerLinkParams = (filterValue: string) => ({
    playerTeam: filterValue === 'both' ? null : filterValue,
  });

  /**
   * A chart's embed. The generic generator serializes the exact data and
   * options the chart is rendered with, so embeds can't drift from the app the
   * way the old hand-maintained template did.
   */
  const embedFor = (chart: ChartEntry & { filterValue?: string }) => () =>
    generateChartEmbed({
      chartType: chart.chartType,
      data: chart.data,
      options: chart.options,
      title: chart.title,
      subtitle: subtitleFor(chart.id),
      sourceUrl: gameUrlFor(chart.filterValue),
      height: chart.height ?? CHART_HEIGHTS.DEFAULT_DESKTOP,
      mobileHeight: chart.mobileHeight ?? chart.height ?? CHART_HEIGHTS.DEFAULT_MOBILE,
      // Win probability is CFBD's model, untouched by the filter.
      definitions:
        garbageNote && chart.id !== 'win-probability'
          ? [...definitionsFor(chart.id, metric), GARBAGE_TIME_DEFINITION]
          : definitionsFor(chart.id, metric),
    });

  const hasWinProbability = Boolean(winProbChartData?.datasets?.length);

  const winProbabilityChart: ChartEntry = {
    id: 'win-probability',
    title: 'Win probability',
    mobileHeight: CHART_HEIGHTS.DEFAULT_MOBILE,
    node: <Line data={winProbChartData as any} options={winProbabilityOptions} />,
    data: winProbChartData,
    options: winProbabilityOptions,
    chartType: 'line',
  };

  const barChartData = useMemo(() => ({
    playType: createTeamVsOpponentBarData('playType'),
    quarter: createTeamVsOpponentBarData('quarter'),
    down: createTeamVsOpponentBarData('down'),
    redZone: createTeamVsOpponentBarData('redZone'),
    distance: createTeamVsOpponentBarData('distance'),
  }), [createTeamVsOpponentBarData]);

  // In EPA mode the cards keep their ids (so links and embeds line up) and
  // say what they show.
  const epa = metric === 'epa';
  const teamChartSpecs: Omit<ChartEntry, 'node'>[] = [
    { id: 'overall-team-performance', title: 'Overall team performance', data: overallTeamData, options: barOptions, chartType: 'bar' },
    { id: 'team-lines', title: epa ? 'EPA per play by team' : 'SR and XR by team', data: teamLinesData, options: lineOptionsPlayNumberSRXR, chartType: 'line' },
    { id: 'team-play-type-lines', title: `${epa ? 'EPA per play' : 'SR'} by play type: ${selectedTeam}`, data: teamPlayTypeLinesData, options: lineOptionsTeamPlay, chartType: 'line' },
    { id: 'opponent-play-type-lines', title: `${epa ? 'EPA per play' : 'SR'} by play type: ${opponentTeam}`, data: opponentPlayTypeLinesData, options: lineOptionsTeamPlay, chartType: 'line' },
    { id: 'team-rush-rate', title: `Rush rate: ${selectedTeam}`, data: teamRushRateData, options: lineOptionsRushRate, chartType: 'line' },
    { id: 'opponent-rush-rate', title: `Rush rate: ${opponentTeam}`, data: opponentRushRateData, options: lineOptionsRushRate, chartType: 'line' },
    { id: 'team-play-map', title: `${epa ? 'EPA play map' : 'Play map'}: ${selectedTeam}`, data: teamPlayMapData, options: teamPlayMapOptions, chartType: 'line' },
    { id: 'opponent-play-map', title: `${epa ? 'EPA play map' : 'Play map'}: ${opponentTeam}`, data: opponentPlayMapData, options: opponentPlayMapOptions, chartType: 'line' },
    { id: 'team-drive-metrics', title: `${epa ? 'EPA per play' : 'SR, XR'} and play count by drive: ${selectedTeam}`, data: teamDriveChartData, options: driveOptions, chartType: 'bar' },
    { id: 'opponent-drive-metrics', title: `${epa ? 'EPA per play' : 'SR, XR'} and play count by drive: ${opponentTeam}`, data: opponentDriveChartData, options: driveOptions, chartType: 'bar' },
    { id: 'play-type-bars', title: `${epa ? 'EPA per play' : 'SR and XR'} by play type`, data: barChartData.playType, options: barOptions, chartType: 'bar' },
    { id: 'quarter-bars', title: `${epa ? 'EPA per play' : 'SR and XR'} by quarter`, data: barChartData.quarter, options: barOptions, chartType: 'bar' },
    { id: 'down-bars', title: `${epa ? 'EPA per play' : 'SR and XR'} by down`, data: barChartData.down, options: barOptions, chartType: 'bar' },
    { id: 'red-zone-bars', title: `${epa ? 'EPA per play' : 'SR and XR'} by red zone`, data: barChartData.redZone, options: barOptions, chartType: 'bar' },
    { id: 'distance-bars', title: `${epa ? 'EPA per play' : 'SR and XR'} by distance to go`, data: barChartData.distance, options: barOptions, chartType: 'bar' },
  ];

  const teamCharts: ChartEntry[] = teamChartSpecs.map(chart => ({
    ...chart,
    mobileHeight: CHART_HEIGHTS.DEFAULT_MOBILE,
    node:
      chart.chartType === 'bar' ? (
        <Bar data={chart.data} options={chart.options} />
      ) : (
        <Line data={chart.data} options={chart.options} />
      ),
  }));

  const playerCharts: (ChartEntry & {
    filterValue: string;
    onFilterChange: (value: string) => void;
  })[] = [
    {
      id: 'top-rushers',
      title: epa ? 'Top rushers by EPA' : 'Top rushers',
      data: createPlayerData(filteredPlayers(allRushers, rushersTeamFilter), 'rush'),
      filterValue: rushersTeamFilter,
      onFilterChange: setRushersTeamFilter,
      height: CHART_HEIGHTS.PLAYER_RUSHERS,
      mobileHeight: CHART_HEIGHTS.PLAYER_RUSHERS,
    },
    {
      id: 'top-passers',
      title: epa ? 'Top passers by EPA' : 'Top passers',
      data: createPlayerData(filteredPlayers(allPassers, passersTeamFilter), 'pass'),
      filterValue: passersTeamFilter,
      onFilterChange: setPassersTeamFilter,
      height: CHART_HEIGHTS.PLAYER_PASSERS,
      mobileHeight: CHART_HEIGHTS.PLAYER_PASSERS,
    },
    {
      id: 'top-receivers',
      title: epa ? 'Top receivers by EPA' : 'Top receivers',
      data: createPlayerData(filteredPlayers(allReceivers, receiversTeamFilter), 'receive'),
      filterValue: receiversTeamFilter,
      onFilterChange: setReceiversTeamFilter,
      height: CHART_HEIGHTS.PLAYER_RECEIVERS,
      mobileHeight: CHART_HEIGHTS.PLAYER_RECEIVERS,
    },
  ].map(chart => ({
    ...chart,
    options: playerOptions,
    chartType: 'bar' as const,
    node: <Bar data={chart.data as any} options={playerOptions} />,
  }));

  // Each section carries the page's garbage-time switch, beside the charts it
  // changes. One setting: flipping any copy flips them all.
  // The team and player sections also carry the SR/EPA switch; the game
  // charts above them (Game Wave, win probability) don't change with it.
  const sectionHeading = (text: string, withMetric = false) => {
    const showMetric = withMetric && Boolean(onMetricChange);
    const hasControls = Boolean(onExcludeGarbageTimeChange) || showMetric;
    return (
      <>
        <h2 className={`rule-section headline text-[22px] text-ink ${hasControls ? 'mb-3' : 'mb-6'}`}>
          {text}
        </h2>
        {hasControls && (
          <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            {showMetric && onMetricChange && <MetricToggle value={metric} onChange={onMetricChange} />}
            {onExcludeGarbageTimeChange && (
              <GarbageTimeToggle
                exclude={excludeGarbageTime}
                onChange={onExcludeGarbageTimeChange}
                garbagePlays={garbagePlays}
              />
            )}
          </div>
        )}
      </>
    );
  };

  return (
    <>

      <div>
        <section>
          {sectionHeading('Game charts')}

          <div className="mb-6">
            <GameWaveChart
              plays={plays}
              team={team}
              opponent={opponentTeam}
              teamColorId={selectedTeamColor}
              opponentColorId={selectedOpponentColor}
              rawPlays={rawApiData}
              subtitle={gameSubtitle}
              sourceUrl={gameUrlFor()}
              onEmbedCopied={trackEmbed({ id: GAME_WAVE_ID, title: GAME_WAVE_TITLE, chartType: 'svg' })}
              excludeGarbageTime={excludeGarbageTime}
            />
          </div>

          <ChartCard
            id={winProbabilityChart.id}
            title={winProbabilityChart.title}
            mobileHeight={winProbabilityChart.mobileHeight}
            getEmbedCode={embedFor(winProbabilityChart)}
            onEmbedCopied={trackEmbed(winProbabilityChart)}
            shareDisabled={!hasWinProbability}
          >
            {hasWinProbability ? (
              winProbabilityChart.node
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <AlertCircle className="mb-3 h-8 w-8 text-neutral-400" />
                <p className="headline text-[18px] font-bold text-ink">
                  Win probability unavailable for this game
                </p>
                <p className="mt-1 text-sm text-byline">This data may not be available for all games</p>
              </div>
            )}
          </ChartCard>
        </section>

        <section>
          {sectionHeading('Team charts', true)}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {teamCharts.map(chart => (
              <ChartCard
                key={chart.id}
                id={chart.id}
                title={chart.title}
                mobileHeight={chart.mobileHeight}
                getEmbedCode={embedFor(chart)}
                onEmbedCopied={trackEmbed(chart)}
              >
                {chart.node}
              </ChartCard>
            ))}
          </div>
        </section>

        <section>
          {sectionHeading('Player charts', true)}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Rushers and passers stack beside the full-height receivers chart */}
            <div className="space-y-6">
              {playerCharts.slice(0, 2).map(chart => (
                <ChartCard
                  key={chart.id}
                  id={chart.id}
                  title={chart.title}
                  height={chart.height}
                  mobileHeight={chart.mobileHeight}
                  getEmbedCode={embedFor(chart)}
                  onEmbedCopied={trackEmbed(chart)}
                  linkParams={playerLinkParams(chart.filterValue)}
                  headerControl={
                    <TeamFilterDropdown
                      value={chart.filterValue}
                      onChange={chart.onFilterChange}
                      teamName={selectedTeam}
                      opponentName={opponentTeam}
                      label={`Filter ${chart.title.toLowerCase()} by team`}
                    />
                  }
                >
                  {chart.node}
                </ChartCard>
              ))}
            </div>

            {playerCharts.slice(2).map(chart => (
              <ChartCard
                key={chart.id}
                id={chart.id}
                title={chart.title}
                height={chart.height}
                mobileHeight={chart.mobileHeight}
                getEmbedCode={embedFor(chart)}
                onEmbedCopied={trackEmbed(chart)}
                linkParams={playerLinkParams(chart.filterValue)}
                headerControl={
                  <TeamFilterDropdown
                    value={chart.filterValue}
                    onChange={chart.onFilterChange}
                    teamName={selectedTeam}
                    opponentName={opponentTeam}
                    label={`Filter ${chart.title.toLowerCase()} by team`}
                  />
                }
              >
                {chart.node}
              </ChartCard>
            ))}
          </div>
        </section>
      </div>
    </>
  );
};

export default ChartsGrid;
