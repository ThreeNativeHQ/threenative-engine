// Character HTTP API (PRD-021): list, create, delete and the join token the
// gateway accepts as its credential (PRD-010).

import { create } from "@bufbuild/protobuf";
import type { Auth } from "./auth.js";
import { BackendFullError } from "./errors.js";
import { type CharacterRecord, CharacterRecordSchema } from "./gen/character_pb.js";
import { request } from "./http.js";
import { retryAfterDelay } from "./reconnect.js";

/** `POST /characters` body (PRD-021). */
export interface CreateCharacter {
  name: string;
  classId: string;
  raceId?: string;
  appearance?: Record<string, unknown>;
}

/** Character rows as the character service sends them (PRD-021). */
interface CharacterJson {
  id: string;
  user_id: string;
  realm: string;
  zone_id: string;
  name: string;
  class_id: string;
  race_id: string | null;
  appearance: unknown;
  level: number;
  xp: number;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  yaw: number;
  health: number | null;
  game_data: unknown;
  session_epoch: number;
  cell_generation: number;
  state_version: number;
}

interface CharacterListJson {
  characters: CharacterJson[];
}

/** `POST /characters/{id}/join`: a token, or a queued ticket (PRD-103). */
interface JoinJson {
  token?: string;
  position?: number;
  retry_after_ms?: number;
}

/** One character found by name or id (`GET /characters/directory`, PRD-089). */
export interface DirectoryEntry {
  id: string;
  name: string;
}

interface DirectoryJson {
  characters?: DirectoryEntry[];
}

/** A queued join ticket (SES-02). */
export interface QueueStatus {
  /** Waiting tickets ahead of this one. */
  position: number;
  /** The server's retry hint; the SDK jitters it upward. */
  retryAfterMs: number;
}

/** How a join waits in the realm queue (PRD-103). */
export interface JoinWait {
  /** Called on each queued answer. */
  onQueued?: (status: QueueStatus) => void;
  /** Aborting cancels the wait: the ticket is deleted, its slot freed. */
  signal?: AbortSignal;
}

/** Resolves true after `ms`, or false as soon as `signal` aborts. */
function wait(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve(true);
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Maps the HTTP view onto the generated proto message (AC-3): a renamed
 * `.proto` field fails `npm --prefix sdk run typecheck` right here until this
 * mapping uses the new name.
 */
function toCharacterRecord(row: CharacterJson): CharacterRecord {
  return create(CharacterRecordSchema, {
    id: row.id,
    userId: row.user_id,
    realm: row.realm,
    zoneId: row.zone_id,
    name: row.name,
    classId: row.class_id,
    raceId: row.race_id ?? undefined,
    appearance: JSON.stringify(row.appearance ?? {}),
    level: row.level,
    xp: BigInt(row.xp),
    posX: row.pos_x,
    posY: row.pos_y,
    posZ: row.pos_z,
    yaw: row.yaw,
    health: row.health ?? undefined,
    gameData: JSON.stringify(row.game_data ?? {}),
    sessionEpoch: BigInt(row.session_epoch),
    cellGeneration: BigInt(row.cell_generation),
    stateVersion: BigInt(row.state_version),
  });
}

/**
 * Character list on the full host: list, create, delete and mint join tokens.
 *
 * @situation list, create and delete a player's characters on the full host
 * @requires npm i @threenative/backend
 * @example const characters = await client.characters.list();
 */
export class Characters {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  async list(): Promise<CharacterRecord[]> {
    const body = (await this.authed("GET", "/characters")) as CharacterListJson;
    return body.characters.map(toCharacterRecord);
  }

  async create(input: CreateCharacter): Promise<CharacterRecord> {
    const body = (await this.authed("POST", "/characters", {
      name: input.name,
      class_id: input.classId,
      race_id: input.raceId,
      appearance: input.appearance,
    })) as CharacterJson;
    return toCharacterRecord(body);
  }

  async delete(id: string): Promise<void> {
    await this.authed("DELETE", `/characters/${encodeURIComponent(id)}`);
  }

  /**
   * `GET /characters/directory`: resolves ids and names (case-insensitive) to
   * `{id, name}` in this realm, for chat names, party frames, guild rosters
   * and friend lists (PRD-089). Unknown ids and names are simply absent.
   */
  async lookup(query: {
    ids?: readonly string[];
    names?: readonly string[];
  }): Promise<DirectoryEntry[]> {
    const params = new URLSearchParams();
    if (query.ids !== undefined && query.ids.length > 0) {
      params.set("ids", query.ids.join(","));
    }
    if (query.names !== undefined && query.names.length > 0) {
      params.set("names", query.names.join(","));
    }
    if (params.size === 0) return [];
    const body = (await this.authed(
      "GET",
      `/characters/directory?${params.toString()}`,
    )) as DirectoryJson;
    return body.characters ?? [];
  }

  /**
   * A fresh 60 s join JWT for the gateway; the login JWT stays on the HTTP
   * side. A full realm queues the join: it retries the same ticket (which
   * keeps its position) after the jittered hint until admitted (PRD-103).
   */
  async joinToken(id: string, options: JoinWait = {}): Promise<string> {
    const path = `/characters/${encodeURIComponent(id)}/join`;
    for (;;) {
      const body = (await this.authed("POST", path)) as JoinJson;
      if (body.token !== undefined) return body.token;
      const status = {
        position: body.position ?? 0,
        retryAfterMs: body.retry_after_ms ?? 1000,
      };
      options.onQueued?.(status);
      if (!(await wait(retryAfterDelay(status.retryAfterMs), options.signal))) {
        await this.authed("DELETE", path).catch(() => undefined);
        throw new BackendFullError("cancelled", "the join wait was cancelled");
      }
    }
  }

  private async authed(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, {
      method,
      token: await this.auth.freshToken(),
      body,
    });
  }
}
