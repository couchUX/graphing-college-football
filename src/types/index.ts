export interface PlayData {
  id: string; // Changed from number to string to handle large IDs properly
  driveId: number;
  gameId: number;
  driveNumber: number;
  playNumber: number; // Our processed play number (1, 2, 3... for rush/pass only)
  playInDrive: number; // Original API play number within the drive
  offense: string;
  defense: string;
  offenseConference: string;
  defenseConference: string;
  down: number;
  distance: number;
  yardsToGoal: number;
  yardsGained: number;
  playType: string;
  playText: string;
  /** CFBD's per-play EPA; null where it has none (two-point tries, a few odd rows). */
  ppa: number | null;
  success: boolean;
  explosiveness: boolean;
  /** A run, pass or sack that ended in a fumble the defense recovered. */
  fumbleLost?: boolean;
  extraYards: number;
  quarter: number;
  clock: {
    minutes: number;
    seconds: number;
  };
  wallclock: string;
  timeRemaining: number;
  // Snapped with the game out of reach (src/utils/garbageTime.ts). Always
  // tagged; whether it counts is the page's garbage-time setting.
  garbageTime: boolean;
  // The score going into the snap, from this play's offense's side. CFBD's own
  // per-play score is the one after the play.
  offenseScoreAtSnap: number;
  defenseScoreAtSnap: number;
  // Player name fields
  rusher?: string;
  passer?: string;
  receiver?: string;
  // Cumulative calculated fields
  teamPlayNumber: number;
  teamCumulativeSR: number;
  teamCumulativeXR: number;
  teamCumulativeRushRate: number;
  teamRushCumulativeSR: number;
  teamPassCumulativeSR: number;
  // Running EPA per play over the plays that carry one (see utils/epa).
  teamCumulativeEPA: number;
  teamRushCumulativeEPA: number;
  teamPassCumulativeEPA: number;
}

export interface ProcessedMetrics {
  successRate: number;
  explosivenessRate: number;
  totalPlays: number;
  avgYardsPerPlay: number;
}


export interface DriveMetrics {
  driveNumber: number;
  playCount: number;
  successRate: number;
  explosivenessRate: number;
  totalYards: number;
}

export interface PlayerStats {
  name: string;
  explosive: number;
  successful: number;
  unsuccessful: number;
  uns_catches?: number; // For receivers: catches that weren't successful
  int?: number; // For passers: interceptions
  total: number;
  /** Total EPA over the player's plays that carry one, and how many do (game charts only). */
  epaTotal?: number;
  epaPlays?: number;
}

// Season-level types for Team Trends page
export interface SeasonMetrics {
  totalPlays: number;
  successRate: number;
  explosivenessRate: number;
  avgYardsPerPlay: number;
}

export interface PerGameMetric {
  gameId: number;
  week: number;
  seasonType: string;
  opponent: string;
  isHome: boolean;
  teamSR: number;
  teamXR: number;
  oppSR: number;
  oppXR: number;
  teamPlays: number;
  oppPlays: number;
  teamScore: number;
  oppScore: number;
}

export interface SeasonDataFetchResult {
  games: import('../services/api').TeamGame[];
  allPlays: import('../services/api').ApiPlayData[];
  perGamePlays: Map<number, import('../services/api').ApiPlayData[]>;
  failedGames: number[];
}