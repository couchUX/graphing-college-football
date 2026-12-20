import { useMemo } from 'react';
import { isRushPlayType } from '../utils/playType';
import { PlayData } from '../types';
import { getDisplayTeamColors, getDisplayTeamColorsForPlayerChart } from '../utils/displayTeamColors';
import { calculatePlayerStats } from '../utils/metrics';
import {
  getPointColors,
  createQuarterGridlines,
  createTeamQuarterGridlines,
  createReferenceArea,
  createBelowZeroArea,
  createTeamVsOpponentBarData,
  createPlayerData,
  createDriveLines,
  createWinProbabilityData,
  createAvgExtraYardsLine,
  createTeamVsOpponentEpaBarData,
  createAvgEpaLine,
  createEpaPlayerData
} from '../utils/chartHelpers';
import { NCAA_AVERAGE_EPA, epaOf, epaPerPlay, epaPlayCount, type ChartMetric, type EpaChartContext } from '../utils/epa';
import { NCAA_AVERAGE_SR, RUSH_PASS_SPLIT } from '../utils/chartConfig';
import { formatDownDistance } from '../utils/downDistance';
import { withGarbageTimeHeld } from '../utils/metrics';
import { GARBAGE_TIME_FILL, GARBAGE_TIME_STROKE, countedPlays } from '../utils/garbageTime';

/**
 * Line segments leading to a garbage-time play, drawn gray (Chart.js falls
 * back to the dataset's own color on undefined). Closure-free on purpose: the
 * embed generator ships this function's source, so the color is written out
 * rather than read from GARBAGE_TIME_STROKE — keep the two in step.
 */
function garbageTimeSegmentColor(ctx: { p1?: { raw?: { garbage?: boolean } } }) {
  const point = ctx && ctx.p1 && ctx.p1.raw;
  return point && point.garbage ? '#B5AFA7' : undefined;
}

const GARBAGE_TIME_SEGMENT = { borderColor: garbageTimeSegmentColor };

/** Drive connectors for garbage-time plays on the play maps. */
const GARBAGE_TIME_DRIVE_COLORS = { success: GARBAGE_TIME_STROKE };

export const useChartData = (plays: PlayData[], team: string, selectedTeamColor: string = 'default', selectedOpponentColor: string = 'default', realWinProbabilityData: any[] = [], rawApiData: any[] = [], excludeGarbageTime: boolean = false, metric: ChartMetric = 'sr') => {
  return useMemo(() => {
    // Get opponent team
    const opponentTeam = plays.find(p => p.offense !== team && p.defense !== team)?.offense ||
                        plays.find(p => p.defense !== team)?.defense || 'Opponent';

    // Filter plays by team. Every play, for anything that places plays along
    // the game (axes, play-map points, quarter lines)...
    const teamPlays = plays.filter(p => p.offense === team);
    const opponentPlays = plays.filter(p => p.offense === opponentTeam);

    // ...the plays that count, for anything that adds them up...
    const teamCounted = countedPlays(teamPlays, excludeGarbageTime);
    const opponentCounted = countedPlays(opponentPlays, excludeGarbageTime);

    // ...and every play again, with running totals over the counted ones, for
    // the cumulative lines. Garbage time stays on screen (grayed) so the game
    // keeps its shape; the lines hold level through it.
    const linePlays = excludeGarbageTime ? withGarbageTimeHeld(plays) : plays;
    const teamLinePlays = linePlays.filter(p => p.offense === team);
    const opponentLinePlays = linePlays.filter(p => p.offense === opponentTeam);

    // With the filter off, nothing below changes: no gray, no extra fields.
    const grayed = (play: PlayData) => excludeGarbageTime && play.garbageTime;
    const point = (play: PlayData, x: number, y: number) => {
      const dd = formatDownDistance(play.down, play.distance, play.yardsToGoal);
      return grayed(play)
        ? { x, y, dd: `${dd} · garbage time, not counted`, text: play.playText, garbage: true }
        : { x, y, dd, text: play.playText };
    };
    const fillFor = (play: PlayData, color: string) => (grayed(play) ? GARBAGE_TIME_FILL : color);
    const borderFor = (sidePlays: PlayData[], color: string) =>
      excludeGarbageTime ? sidePlays.map(play => (play.garbageTime ? GARBAGE_TIME_STROKE : color)) : color;
    const segment = excludeGarbageTime ? { segment: GARBAGE_TIME_SEGMENT } : {};

    // Get team colors with override support
    const teamColors = getDisplayTeamColors(team, selectedTeamColor);
    const opponentColors = getDisplayTeamColors(opponentTeam, selectedOpponentColor);

    // Get player-specific colors with extra dark explosives for layering
    const teamPlayerColors = getDisplayTeamColorsForPlayerChart(team, selectedTeamColor);
    const opponentPlayerColors = getDisplayTeamColorsForPlayerChart(opponentTeam, selectedOpponentColor);

    // Calculate basic stats
    const teamSuccessfulPlays = teamCounted.filter(p => p.success).length;
    const teamExplosivePlays = teamCounted.filter(p => p.explosiveness).length;
    const opponentSuccessfulPlays = opponentCounted.filter(p => p.success).length;
    const opponentExplosivePlays = opponentCounted.filter(p => p.explosiveness).length;

    // Play number bounds
    const maxPlayNumber = Math.max(...plays.map(p => p.playNumber));
    const maxTeamPlayNumber = Math.max(...teamPlays.map(p => p.teamPlayNumber));
    const maxOpponentPlayNumber = Math.max(...opponentPlays.map(p => p.teamPlayNumber));

    // 1. Overall Team Performance Chart
    const overallTeamData = {
      labels: [team, opponentTeam],
      datasets: [
        {
          label: 'Explosiveness Rate (XR)',
          data: [
            teamCounted.length > 0 ? teamExplosivePlays / teamCounted.length : 0,
            opponentCounted.length > 0 ? opponentExplosivePlays / opponentCounted.length : 0
          ],
          backgroundColor: [teamColors.explosive, opponentColors.explosive],
          stack: 'SRXR',
          datalabels: {
            display: false
          }
        },
        {
          label: 'Success Rate (SR)',
          data: [
            teamCounted.length > 0 ? teamSuccessfulPlays / teamCounted.length : 0,
            opponentCounted.length > 0 ? opponentSuccessfulPlays / opponentCounted.length : 0
          ],
          backgroundColor: [teamColors.success, opponentColors.success],
          stack: 'SRXR',
          datalabels: {
            display: true,
            formatter: (_value: number, context: any) => {
              return context.dataIndex === 0 ? teamCounted.length : opponentCounted.length;
            }
          }
        },
        // NCAA Average reference line
        {
          type: 'line' as const,
          data: [NCAA_AVERAGE_SR, NCAA_AVERAGE_SR],
          label: "NCAA Avg SR",
          borderColor: '#757575',
          borderWidth: 2,
          borderDash: [3, 3],
          pointRadius: 0,
          datalabels: {
            display: false
          }
        },
        // Fake dataset for "# Plays" legend item - using line type to avoid bar spacing
        {
          type: 'line' as const,
          data: [null, null], // Null data won't render
          label: "# Plays",
          backgroundColor: 'rgba(0, 0, 0, 0)',
          borderColor: 'rgba(0, 0, 0, 0)',
          borderWidth: 0,
          pointRadius: 0,
          showLine: false,
          fill: false,
          datalabels: {
            display: false
          }
        }
      ]
    };

    // 2. SR and XR by Team - using cumulative data from processed plays
    const teamLinesData = {
      datasets: [
        // Reference area first (drawn behind other elements)
        createReferenceArea(maxPlayNumber, NCAA_AVERAGE_SR, "NCAA Avg SR"),
        {
          data: teamLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeXR)),
          label: `${team} XR`,
          borderColor: teamColors.explosive,
          borderWidth: 2.2,
          fill: false,
          ...segment,
        },
        {
          data: teamLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeSR)),
          label: `${team} SR`,
          borderColor: teamColors.success,
          borderWidth: 2.2,
          fill: false,
          ...segment,
        },
        {
          data: opponentLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeXR)),
          label: `${opponentTeam} XR`,
          borderColor: opponentColors.explosive,
          borderWidth: 2.2,
          borderDash: [4, 4],
          fill: false,
          ...segment,
        },
        {
          data: opponentLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeSR)),
          label: `${opponentTeam} SR`,
          borderColor: opponentColors.success,
          borderWidth: 2.2,
          borderDash: [4, 4],
          fill: false,
          ...segment,
        },
        // Quarter gridlines
        createQuarterGridlines(plays, maxPlayNumber, 0, 1)
      ],
    };

    // 3. SR by Play Type - Team version
    const teamPlayTypeLinesData = {
      datasets: [
        // Reference area first
        createReferenceArea(maxTeamPlayNumber, NCAA_AVERAGE_SR, "NCAA Avg SR"),
        {
          data: teamLinePlays.map(play => point(play, play.teamPlayNumber, play.teamRushCumulativeSR)),
          label: `${team} Rush SR`,
          borderColor: teamColors.explosive,
          backgroundColor: teamLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            if (!isRush) return 'rgba(255,255,255,0.9)';
            return fillFor(play, getPointColors([play], teamColors)[0]);
          }),
          borderWidth: 2,
          pointStyle: 'circle',
          pointRadius: teamLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 4 : 0;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(teamLinePlays, teamColors.explosive),
          showLine: true,
          ...segment,
        },
        {
          data: teamLinePlays.map(play => point(play, play.teamPlayNumber, play.teamPassCumulativeSR)),
          label: `${team} Pass SR`,
          borderColor: teamColors.explosive,
          backgroundColor: teamLinePlays.map(play => {
            const isPass = play.playType?.toLowerCase().includes('pass') || play.playType?.toLowerCase().includes('sack') || play.playType?.toLowerCase().includes('interception');
            if (!isPass) return 'rgba(255,255,255,0.9)';
            return fillFor(play, getPointColors([play], teamColors)[0]);
          }),
          borderWidth: 2,
          pointStyle: 'triangle',
          pointRadius: teamLinePlays.map(play => {
            const isPass = play.playType?.toLowerCase().includes('pass') || play.playType?.toLowerCase().includes('sack') || play.playType?.toLowerCase().includes('interception');
            return isPass ? 6 : 0;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(teamLinePlays, teamColors.explosive),
          borderDash: [4, 4],
          showLine: true,
          ...segment,
        },
        // Quarter gridlines
        createTeamQuarterGridlines(teamPlays, maxTeamPlayNumber, 0, 1)
      ],
    };

    // 4. SR by Play Type - Opponent version
    const opponentPlayTypeLinesData = {
      datasets: [
        // Reference area first
        createReferenceArea(maxOpponentPlayNumber, NCAA_AVERAGE_SR, "NCAA Avg SR"),
        {
          data: opponentLinePlays.map(play => point(play, play.teamPlayNumber, play.teamRushCumulativeSR)),
          label: `${opponentTeam} Rush SR`,
          borderColor: opponentColors.explosive,
          backgroundColor: opponentLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            if (!isRush) return 'rgba(255,255,255,0.9)';
            return fillFor(play, getPointColors([play], opponentColors)[0]);
          }),
          borderWidth: 2,
          pointStyle: 'circle',
          pointRadius: opponentLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 4 : 0;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(opponentLinePlays, opponentColors.explosive),
          showLine: true,
          ...segment,
        },
        {
          data: opponentLinePlays.map(play => point(play, play.teamPlayNumber, play.teamPassCumulativeSR)),
          label: `${opponentTeam} Pass SR`,
          borderColor: opponentColors.explosive,
          backgroundColor: opponentLinePlays.map(play => {
            const isPass = play.playType?.toLowerCase().includes('pass') || play.playType?.toLowerCase().includes('sack') || play.playType?.toLowerCase().includes('interception');
            if (!isPass) return 'rgba(255,255,255,0.9)';
            return fillFor(play, getPointColors([play], opponentColors)[0]);
          }),
          borderWidth: 2,
          pointStyle: 'triangle',
          pointRadius: opponentLinePlays.map(play => {
            const isPass = play.playType?.toLowerCase().includes('pass') || play.playType?.toLowerCase().includes('sack') || play.playType?.toLowerCase().includes('interception');
            return isPass ? 6 : 0;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(opponentLinePlays, opponentColors.explosive),
          borderDash: [4, 4],
          showLine: true,
          ...segment,
        },
        // Quarter gridlines
        createTeamQuarterGridlines(opponentPlays, maxOpponentPlayNumber, 0, 1)
      ],
    };

    // 5. Rush Rate - Team version
    const teamRushRateData = {
      datasets: [
        // 50/50 reference area first
        createReferenceArea(maxTeamPlayNumber, RUSH_PASS_SPLIT, "50/50"),
        {
          data: teamLinePlays.map(play => point(play, play.teamPlayNumber, play.teamCumulativeRushRate)),
          label: `${team} Rush Rate`,
          borderColor: teamColors.explosive,
          backgroundColor: teamColors.light,
          borderWidth: 2,
          pointBackgroundColor: teamLinePlays.map(play => {
            return fillFor(play, getPointColors([play], teamColors)[0]);
          }),
          pointStyle: teamLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 'circle' : 'triangle';
          }),
          pointRadius: teamLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 4 : 5.5;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(teamLinePlays, teamColors.explosive),
          fill: true,
          ...segment,
        },
        // Quarter gridlines
        createTeamQuarterGridlines(teamPlays, maxTeamPlayNumber, 0, 1)
      ],
    };

    // 6. Rush Rate - Opponent version
    const opponentRushRateData = {
      datasets: [
        // 50/50 reference area first
        createReferenceArea(maxOpponentPlayNumber, RUSH_PASS_SPLIT, "50/50"),
        {
          data: opponentLinePlays.map(play => point(play, play.teamPlayNumber, play.teamCumulativeRushRate)),
          label: `${opponentTeam} Rush Rate`,
          borderColor: opponentColors.explosive,
          backgroundColor: opponentColors.light,
          borderWidth: 2,
          pointBackgroundColor: opponentLinePlays.map(play => {
            return fillFor(play, getPointColors([play], opponentColors)[0]);
          }),
          pointStyle: opponentLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 'circle' : 'triangle';
          }),
          pointRadius: opponentLinePlays.map(play => {
            const isRush = isRushPlayType(play.playType);
            return isRush ? 4 : 5.5;
          }),
          pointBorderWidth: 1,
          pointBorderColor: borderFor(opponentLinePlays, opponentColors.explosive),
          fill: true,
          ...segment,
        },
        // Quarter gridlines
        createTeamQuarterGridlines(opponentPlays, maxOpponentPlayNumber, 0, 1)
      ],
    };

    // 7 & 8. Play Maps - plays are already sorted properly from data processing
    const teamRushPlays = teamPlays.filter(p => isRushPlayType(p.playType));
    const teamPassPlays = teamPlays.filter(p => p.playType?.toLowerCase().includes('pass') || p.playType?.toLowerCase().includes('sack') || p.playType?.toLowerCase().includes('interception'));
    const oppRushPlays = opponentPlays.filter(p => isRushPlayType(p.playType));
    const oppPassPlays = opponentPlays.filter(p => p.playType?.toLowerCase().includes('pass') || p.playType?.toLowerCase().includes('sack') || p.playType?.toLowerCase().includes('interception'));

    // Calculate Y-axis bounds with defaults
    const teamYardsGained = teamPlays.map(p => p.yardsGained);
    const teamMinY = Math.min(...teamYardsGained, -15);
    const teamMaxY = Math.max(...teamYardsGained, 75);

    const oppYardsGained = opponentPlays.map(p => p.yardsGained);
    const oppMinY = Math.min(...oppYardsGained, -15);
    const oppMaxY = Math.max(...oppYardsGained, 75);

    // Drive connectors in team colors through the plays that count, and in
    // gray through garbage time, so a blowout's late drives still read as drives.
    const driveLines = (sidePlays: PlayData[], colors: ReturnType<typeof getDisplayTeamColors>) =>
      excludeGarbageTime
        ? [
            ...createDriveLines(sidePlays.filter(p => !p.garbageTime), colors),
            ...createDriveLines(sidePlays.filter(p => p.garbageTime), GARBAGE_TIME_DRIVE_COLORS),
          ]
        : createDriveLines(sidePlays, colors);

    const teamPlayMapData = {
      datasets: [
        createBelowZeroArea(maxPlayNumber, teamMinY),
        ...driveLines(teamPlays, teamColors),
        {
          label: `${team} Rush Yards`,
          data: teamRushPlays.map(play => point(play, play.playNumber, play.yardsGained)),
          backgroundColor: getPointColors(teamRushPlays, teamColors).map((color, i) => fillFor(teamRushPlays[i], color)),
          pointStyle: 'circle',
          pointRadius: 4,
          pointBorderWidth: 1,
          pointBorderColor: borderFor(teamRushPlays, teamColors.explosive),
          showLine: false,
          order: 2, // Ensure points are drawn above lines
        },
        {
          label: `${team} Pass Yards`,
          data: teamPassPlays.map(play => point(play, play.playNumber, play.yardsGained)),
          backgroundColor: getPointColors(teamPassPlays, teamColors).map((color, i) => fillFor(teamPassPlays[i], color)),
          pointStyle: 'triangle',
          pointRadius: 5.5,
          pointBorderWidth: 1,
          pointBorderColor: borderFor(teamPassPlays, teamColors.explosive),
          showLine: false,
          order: 2, // Ensure points are drawn above lines
        },
        createAvgExtraYardsLine(teamCounted, teamColors),
        createQuarterGridlines(plays, maxPlayNumber, teamMinY, teamMaxY)
      ],
    };

    const opponentPlayMapData = {
      datasets: [
        createBelowZeroArea(maxPlayNumber, oppMinY),
        ...driveLines(opponentPlays, opponentColors),
        {
          label: `${opponentTeam} Rush Yards`,
          data: oppRushPlays.map(play => point(play, play.playNumber, play.yardsGained)),
          backgroundColor: getPointColors(oppRushPlays, opponentColors).map((color, i) => fillFor(oppRushPlays[i], color)),
          pointStyle: 'circle',
          pointRadius: 4,
          pointBorderWidth: 1,
          pointBorderColor: borderFor(oppRushPlays, opponentColors.explosive),
          showLine: false,
          order: 2, // Ensure points are drawn above lines
        },
        {
          label: `${opponentTeam} Pass Yards`,
          data: oppPassPlays.map(play => point(play, play.playNumber, play.yardsGained)),
          backgroundColor: getPointColors(oppPassPlays, opponentColors).map((color, i) => fillFor(oppPassPlays[i], color)),
          pointStyle: 'triangle',
          pointRadius: 5.5,
          pointBorderWidth: 1,
          pointBorderColor: borderFor(oppPassPlays, opponentColors.explosive),
          showLine: false,
          order: 2, // Ensure points are drawn above lines
        },
        createAvgExtraYardsLine(opponentCounted, opponentColors),
        createQuarterGridlines(plays, maxPlayNumber, oppMinY, oppMaxY)
      ],
    };

    // 9 & 10. Drive Metrics
    const teamDriveGroups = teamCounted.reduce((acc, play) => {
      if (!acc[play.driveNumber]) acc[play.driveNumber] = [];
      acc[play.driveNumber].push(play);
      return acc;
    }, {} as Record<number, PlayData[]>);

    const teamDriveData = Object.entries(teamDriveGroups).map(([driveNum, drivePlays]) => ({
      label: `Drive ${driveNum}`,
      count: drivePlays.length,
      sr: drivePlays.filter(p => p.success).length / drivePlays.length,
      xr: drivePlays.filter(p => p.explosiveness).length / drivePlays.length
    }));

    const opponentDriveGroups = opponentCounted.reduce((acc, play) => {
      if (!acc[play.driveNumber]) acc[play.driveNumber] = [];
      acc[play.driveNumber].push(play);
      return acc;
    }, {} as Record<number, PlayData[]>);

    const opponentDriveData = Object.entries(opponentDriveGroups).map(([driveNum, drivePlays]) => ({
      label: `Drive ${driveNum}`,
      count: drivePlays.length,
      sr: drivePlays.filter(p => p.success).length / drivePlays.length,
      xr: drivePlays.filter(p => p.explosiveness).length / drivePlays.length
    }));

    const teamDriveChartData = {
      labels: teamDriveData.map(d => d.label),
      datasets: [
        {
          label: `${team} XR`,
          data: teamDriveData.map(d => d.xr),
          backgroundColor: teamColors.explosive,
          stack: 'SRXR',
          yAxisID: 'y',
          datalabels: {
            display: false
          }
        },
        {
          label: `${team} SR`,
          data: teamDriveData.map(d => d.sr),
          backgroundColor: teamColors.success,
          stack: 'SRXR',
          yAxisID: 'y',
          datalabels: {
            display: false
          }
        },
        {
          label: 'Plays in drive',
          data: teamDriveData.map(d => d.count),
          backgroundColor: 'rgba(148, 148, 148, 0.8)',
          stack: 'Plays',
          yAxisID: 'y1',
          datalabels: {
            display: true
          }
        },
      ],
    };

    const opponentDriveChartData = {
      labels: opponentDriveData.map(d => d.label),
      datasets: [
        {
          label: `${opponentTeam} XR`,
          data: opponentDriveData.map(d => d.xr),
          backgroundColor: opponentColors.explosive,
          stack: 'SRXR',
          yAxisID: 'y',
          datalabels: {
            display: false
          }
        },
        {
          label: `${opponentTeam} SR`,
          data: opponentDriveData.map(d => d.sr),
          backgroundColor: opponentColors.success,
          stack: 'SRXR',
          yAxisID: 'y',
          datalabels: {
            display: false
          }
        },
        {
          label: 'Plays in drive',
          data: opponentDriveData.map(d => d.count),
          backgroundColor: 'rgba(148, 148, 148, 0.8)',
          stack: 'Plays',
          yAxisID: 'y1',
          datalabels: {
            display: true
          }
        },
      ],
    };

    // Enhanced Player stats with improved categorization
    const teamRushers = calculatePlayerStats(teamCounted, 'rush');
    const teamPassers = calculatePlayerStats(teamCounted, 'pass');
    const teamReceivers = calculatePlayerStats(teamCounted, 'receive');
    
    const opponentRushers = calculatePlayerStats(opponentCounted, 'rush');
    const opponentPassers = calculatePlayerStats(opponentCounted, 'pass');
    const opponentReceivers = calculatePlayerStats(opponentCounted, 'receive');

    // Combine and sort players by team, then by total plays
    const allRushers = [
      ...teamRushers.map(p => ({ ...p, team: team, teamColors: teamPlayerColors })),
      ...opponentRushers.map(p => ({ ...p, team: opponentTeam, teamColors: opponentPlayerColors }))
    ].sort((a, b) => {
      if (a.team === team && b.team !== team) return -1;
      if (a.team !== team && b.team === team) return 1;
      return b.total - a.total;
    });

    const allPassers = [
      ...teamPassers.map(p => ({ ...p, team: team, teamColors: teamPlayerColors })),
      ...opponentPassers.map(p => ({ ...p, team: opponentTeam, teamColors: opponentPlayerColors }))
    ].sort((a, b) => {
      if (a.team === team && b.team !== team) return -1;
      if (a.team !== team && b.team === team) return 1;
      return b.total - a.total;
    });

    const allReceivers = [
      ...teamReceivers.map(p => ({ ...p, team: team, teamColors: teamPlayerColors })),
      ...opponentReceivers.map(p => ({ ...p, team: opponentTeam, teamColors: opponentPlayerColors }))
    ].sort((a, b) => {
      if (a.team === team && b.team !== team) return -1;
      if (a.team !== team && b.team === team) return 1;
      return b.total - a.total;
    });

    // EPA mode: the same charts, in EPA per play. XR drops out (EPA already
    // pays for big plays) and points are filled when the play gained expected
    // points, hollow when it lost them. Everything else above stays as it is.
    const epa = (() => {
      if (metric !== 'epa') return null;

      const epaFill = (play: PlayData, colors: ReturnType<typeof getDisplayTeamColors>) => {
        const value = epaOf(play);
        return fillFor(play, value !== null && value > 0 ? colors.success : 'rgba(255,255,255,0.9)');
      };
      const isPassPlay = (play: PlayData) => {
        const t = play.playType?.toLowerCase() || '';
        return t.includes('pass') || t.includes('sack') || t.includes('interception');
      };

      const overall = {
        labels: [team, opponentTeam],
        datasets: [
          {
            label: 'EPA per play',
            data: [epaPerPlay(teamCounted), epaPerPlay(opponentCounted)],
            backgroundColor: [teamColors.success, opponentColors.success],
            datalabels: {
              display: true,
              formatter: (_value: number, context: EpaChartContext) =>
                context.dataIndex === 0 ? epaPlayCount(teamCounted) : epaPlayCount(opponentCounted),
            },
          },
          {
            type: 'line' as const,
            data: [NCAA_AVERAGE_EPA, NCAA_AVERAGE_EPA],
            label: 'NCAA Avg EPA',
            borderColor: '#757575',
            borderWidth: 2,
            borderDash: [3, 3],
            pointRadius: 0,
            datalabels: { display: false },
          },
          {
            type: 'line' as const,
            data: [null, null],
            label: '# Plays',
            backgroundColor: 'rgba(0, 0, 0, 0)',
            borderColor: 'rgba(0, 0, 0, 0)',
            borderWidth: 0,
            pointRadius: 0,
            showLine: false,
            fill: false,
            datalabels: { display: false },
          },
        ],
      };

      const lines = {
        datasets: [
          createReferenceArea(maxPlayNumber, NCAA_AVERAGE_EPA, 'NCAA Avg EPA'),
          {
            data: teamLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeEPA)),
            label: `${team} EPA/play`,
            borderColor: teamColors.success,
            borderWidth: 2.2,
            fill: false,
            ...segment,
          },
          {
            data: opponentLinePlays.map(play => point(play, play.playNumber, play.teamCumulativeEPA)),
            label: `${opponentTeam} EPA/play`,
            borderColor: opponentColors.success,
            borderWidth: 2.2,
            borderDash: [4, 4],
            fill: false,
            ...segment,
          },
          createQuarterGridlines(plays, maxPlayNumber, -1, 1),
        ],
      };

      const playTypeLines = (
        side: string,
        sidePlays: PlayData[],
        sideLinePlays: PlayData[],
        colors: ReturnType<typeof getDisplayTeamColors>,
        maxX: number
      ) => ({
        datasets: [
          createReferenceArea(maxX, NCAA_AVERAGE_EPA, 'NCAA Avg EPA'),
          {
            data: sideLinePlays.map(play => point(play, play.teamPlayNumber, play.teamRushCumulativeEPA)),
            label: `${side} Rush EPA/play`,
            borderColor: colors.explosive,
            backgroundColor: sideLinePlays.map(play =>
              isRushPlayType(play.playType) ? epaFill(play, colors) : 'rgba(255,255,255,0.9)'
            ),
            borderWidth: 2,
            pointStyle: 'circle',
            pointRadius: sideLinePlays.map(play => (isRushPlayType(play.playType) ? 4 : 0)),
            pointBorderWidth: 1,
            pointBorderColor: borderFor(sideLinePlays, colors.explosive),
            showLine: true,
            ...segment,
          },
          {
            data: sideLinePlays.map(play => point(play, play.teamPlayNumber, play.teamPassCumulativeEPA)),
            label: `${side} Pass EPA/play`,
            borderColor: colors.explosive,
            backgroundColor: sideLinePlays.map(play =>
              isPassPlay(play) ? epaFill(play, colors) : 'rgba(255,255,255,0.9)'
            ),
            borderWidth: 2,
            pointStyle: 'triangle',
            pointRadius: sideLinePlays.map(play => (isPassPlay(play) ? 6 : 0)),
            pointBorderWidth: 1,
            pointBorderColor: borderFor(sideLinePlays, colors.explosive),
            borderDash: [4, 4],
            showLine: true,
            ...segment,
          },
          createTeamQuarterGridlines(sidePlays, maxX, -1, 1),
        ],
      });

      // Play maps: each play at its EPA rather than its yards. The axis fits
      // the game but always shows at least -3 to +3.
      const epaBounds = (sidePlays: PlayData[]) => {
        const values = sidePlays.map(epaOf).filter((v): v is number => v !== null);
        return {
          min: Math.floor(Math.min(...values, -3)),
          max: Math.ceil(Math.max(...values, 3)),
        };
      };
      const epaDriveLines = (sidePlays: PlayData[], colors: ReturnType<typeof getDisplayTeamColors>) =>
        excludeGarbageTime
          ? [
              ...createDriveLines(sidePlays.filter(p => !p.garbageTime), colors, epaOf),
              ...createDriveLines(sidePlays.filter(p => p.garbageTime), GARBAGE_TIME_DRIVE_COLORS, epaOf),
            ]
          : createDriveLines(sidePlays, colors, epaOf);
      const playMap = (
        side: string,
        sidePlays: PlayData[],
        sideCounted: PlayData[],
        colors: ReturnType<typeof getDisplayTeamColors>,
        bounds: { min: number; max: number }
      ) => {
        const withEpa = sidePlays.filter(play => epaOf(play) !== null);
        const rushes = withEpa.filter(play => isRushPlayType(play.playType));
        const passes = withEpa.filter(isPassPlay);
        return {
          datasets: [
            createBelowZeroArea(maxPlayNumber, bounds.min),
            ...epaDriveLines(sidePlays, colors),
            {
              label: `${side} Rush EPA`,
              data: rushes.map(play => point(play, play.playNumber, epaOf(play) as number)),
              backgroundColor: rushes.map(play => epaFill(play, colors)),
              pointStyle: 'circle',
              pointRadius: 4,
              pointBorderWidth: 1,
              pointBorderColor: borderFor(rushes, colors.explosive),
              showLine: false,
              order: 2,
            },
            {
              label: `${side} Pass EPA`,
              data: passes.map(play => point(play, play.playNumber, epaOf(play) as number)),
              backgroundColor: passes.map(play => epaFill(play, colors)),
              pointStyle: 'triangle',
              pointRadius: 5.5,
              pointBorderWidth: 1,
              pointBorderColor: borderFor(passes, colors.explosive),
              showLine: false,
              order: 2,
            },
            createAvgEpaLine(sideCounted, colors),
            createQuarterGridlines(plays, maxPlayNumber, bounds.min, bounds.max),
          ],
        };
      };
      const teamBounds = epaBounds(teamPlays);
      const opponentBounds = epaBounds(opponentPlays);

      const driveRows = (groups: Record<number, PlayData[]>) =>
        Object.entries(groups).map(([driveNum, drivePlays]) => ({
          label: `Drive ${driveNum}`,
          count: drivePlays.length,
          epa: epaPerPlay(drivePlays),
        }));
      // One EPA bar per drive, labeled with its play count like the category
      // bars. (The SR chart's separate gray count bars sit on their own axis,
      // which only lines up while every bar starts at the bottom.)
      const driveChart = (side: string, rows: ReturnType<typeof driveRows>, colors: ReturnType<typeof getDisplayTeamColors>) => {
        const counts = rows.map(d => d.count);
        return {
          labels: rows.map(d => d.label),
          datasets: [
            {
              label: `${side} EPA/play`,
              data: rows.map(d => d.epa),
              backgroundColor: colors.success,
              yAxisID: 'y',
              datalabels: {
                display: true,
                formatter: (_value: number, context: EpaChartContext) => counts[context.dataIndex],
              },
            },
            {
              type: 'line' as const,
              data: rows.map(() => null),
              label: '# Plays',
              backgroundColor: 'rgba(0, 0, 0, 0)',
              borderColor: 'rgba(0, 0, 0, 0)',
              borderWidth: 0,
              pointRadius: 0,
              showLine: false,
              fill: false,
              datalabels: { display: false },
            },
          ],
        };
      };

      return {
        overallTeamData: overall,
        teamLinesData: lines,
        teamPlayTypeLinesData: playTypeLines(team, teamPlays, teamLinePlays, teamColors, maxTeamPlayNumber),
        opponentPlayTypeLinesData: playTypeLines(opponentTeam, opponentPlays, opponentLinePlays, opponentColors, maxOpponentPlayNumber),
        teamPlayMapData: playMap(team, teamPlays, teamCounted, teamColors, teamBounds),
        opponentPlayMapData: playMap(opponentTeam, opponentPlays, opponentCounted, opponentColors, opponentBounds),
        teamMinY: teamBounds.min,
        teamMaxY: teamBounds.max,
        oppMinY: opponentBounds.min,
        oppMaxY: opponentBounds.max,
        teamDriveChartData: driveChart(team, driveRows(teamDriveGroups), teamColors),
        opponentDriveChartData: driveChart(opponentTeam, driveRows(opponentDriveGroups), opponentColors),
      };
    })();

    return {
      team,
      opponentTeam,
      teamColors,
      opponentColors,
      teamPlays,
      opponentPlays,
      
      // Chart data (rush rate has no EPA version; the rest swap in EPA mode)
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

      // Y-axis bounds for play maps
      teamMinY,
      teamMaxY,
      oppMinY,
      oppMaxY,

      ...(epa ?? {}),
      
      // Drive data for options
      teamDriveData,
      opponentDriveData,
      
      // Enhanced player data
      allRushers,
      allPassers,
      allReceivers,
      
      // Helper function for bar charts
      createTeamVsOpponentBarData: (category: 'quarter' | 'down' | 'playType' | 'redZone' | 'distance') =>
        metric === 'epa'
          ? createTeamVsOpponentEpaBarData(category, teamCounted, opponentCounted, team, opponentTeam, teamColors, opponentColors)
          : createTeamVsOpponentBarData(category, teamCounted, opponentCounted, team, opponentTeam, teamColors, opponentColors),

      // Enhanced player data creator
      createPlayerData: (players: Parameters<typeof createPlayerData>[0], playType: string) =>
        metric === 'epa' ? createEpaPlayerData(players) : createPlayerData(players, playType),

      // Win probability data using real API data
      winProbabilityData: createWinProbabilityData(
        realWinProbabilityData,
        team,
        opponentTeam,
        teamColors,
        opponentColors,
        rawApiData // Pass raw API data with playId and quarter info for quarter gridlines
      )
    };
  }, [plays, team, selectedTeamColor, selectedOpponentColor, realWinProbabilityData, rawApiData, excludeGarbageTime, metric]);
};