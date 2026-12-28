// The player's own HTTP routes in a session game (PRD-124, PRD-127, PRD-129):
// profile and balances, running matches and leaderboards.

import type { Auth } from "../auth.js";
import { BackendFullError } from "../errors.js";
import { request } from "../http.js";
import type { MatchEndpoint } from "./matchmaking.js";

export interface PlayerProfile {
  playerId: string;
  name: string;
  /** Every balance of the game's content by id; empty in a game without balances. */
  balances: Record<string, number>;
}

/** One row of the server list. */
export interface OpenMatch {
  id: string;
  mode: string;
  region: string;
  map: string;
  phase: string;
  players: number;
  capacity: number;
}

/** The player's seat: the game connects to `endpoint`, or to one of `endpoints`, with `token`. */
export interface MatchSeat {
  matchId: string;
  endpoint: string;
  token: string;
  endpoints: MatchEndpoint[];
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  tiebreak?: number | null;
}

export interface Leaderboard {
  id: string;
  window: "week" | "all";
  /** First day of the week (`YYYY-MM-DD`, UTC); null on an all-time board. */
  weekStart: string | null;
  entries: LeaderboardEntry[];
  /** The caller's own row, also below the top; null without a score. */
  you: LeaderboardEntry | null;
}

interface ProfileJson {
  player_id: string;
  name: string;
  balances?: Record<string, number>;
}

function profileOf(body: ProfileJson): PlayerProfile {
  return { playerId: body.player_id, name: body.name, balances: body.balances ?? {} };
}

/**
 * The player's display name and balances on the full host.
 *
 * @situation show or rename the player and read coins or other balances
 * @requires npm i @threenative/backend
 * @example const { name, balances } = await client.profile.get();
 */
export class Profile {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  async get(): Promise<PlayerProfile> {
    const token = await this.auth.freshToken();
    return profileOf((await request(`${this.apiUrl}/profile`, { token })) as ProfileJson);
  }

  /** Fails with `name_taken` when another player holds the name, `invalid` when the rules refuse it. */
  async rename(name: string): Promise<PlayerProfile> {
    const token = await this.auth.freshToken();
    const body = await request(`${this.apiUrl}/profile`, {
      method: "PATCH",
      token,
      body: { name },
    });
    return profileOf(body as ProfileJson);
  }
}

/**
 * Running matches: the server list and the player's own match.
 *
 * @situation show a server browser, or bring a player back to the running match after a page reload
 * @requires npm i @threenative/backend
 * @example const seat = await client.matches.mine();
 */
export class Matches {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  /** Open running matches with their players, fullest first, 100 at most. */
  async list(filter: { mode?: string; region?: string } = {}): Promise<OpenMatch[]> {
    const token = await this.auth.freshToken();
    const query = new URLSearchParams({ mode: filter.mode ?? "", region: filter.region ?? "" });
    const body = await request(`${this.apiUrl}/matches?${query}`, { token });
    return (body as { matches: OpenMatch[] }).matches;
  }

  /** The caller's running match with a new token, or null when there is none. */
  async mine(): Promise<MatchSeat | null> {
    const token = await this.auth.freshToken();
    try {
      const body = (await request(`${this.apiUrl}/matches/mine`, { token })) as {
        match_id: string;
        endpoint: string;
        token: string;
        endpoints: MatchEndpoint[];
      };
      return {
        matchId: body.match_id,
        endpoint: body.endpoint,
        token: body.token,
        endpoints: body.endpoints,
      };
    } catch (error) {
      if (error instanceof BackendFullError && error.code === "not_found") return null;
      throw error;
    }
  }
}

/**
 * Leaderboards of the game's content.
 *
 * @situation show a weekly or all-time leaderboard with the player's own rank
 * @requires npm i @threenative/backend
 * @example const { entries, you } = await client.leaderboards.get("weekly_wins");
 */
export class Leaderboards {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  /** The top 100 of a board; `week` is any day of the week (`YYYY-MM-DD`), this week without it. */
  async get(id: string, week?: string): Promise<Leaderboard> {
    // A board is public: the login only adds the caller's own row.
    const token = await this.auth.freshToken();
    const query = week === undefined ? "" : `?week=${encodeURIComponent(week)}`;
    const path = `/leaderboards/${encodeURIComponent(id)}${query}`;
    const body = (await request(`${this.apiUrl}${path}`, { token })) as Omit<
      Leaderboard,
      "weekStart"
    > & { week_start: string | null };
    return {
      id: body.id,
      window: body.window,
      weekStart: body.week_start,
      entries: body.entries,
      you: body.you,
    };
  }
}
