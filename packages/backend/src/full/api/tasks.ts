// Daily and weekly tasks (PRD-044): HTTP list/claim with the stored login JWT
// and the live `updated` push on reliable channel 3 (`mmo.tasks.TaskUpdated`).

import { fromBinary } from "@bufbuild/protobuf";
import type { Auth } from "../auth.js";
import { BackendFullError } from "../errors.js";
import { TaskUpdatedEventSchema, type TaskView as TaskViewProto } from "../gen/tasks_pb.js";
import { request } from "../http.js";
import { Emitter } from "./events.js";
import type { PendingEvent } from "./frame.js";

export interface TaskReward {
  templateId: string;
  qty: number;
}

export interface TaskView {
  taskId: string;
  cadence: string;
  periodKey: string;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
  claimStarted: boolean;
  rewards: TaskReward[];
}

export interface TaskList {
  dailyPeriod: string;
  weeklyPeriod: string;
  tasks: TaskView[];
}

export interface TaskUpdated {
  tick: number;
  task: TaskView;
}

export interface TasksEvents {
  updated: TaskUpdated;
}

interface RewardJson {
  template_id: string;
  qty: number;
}

interface TaskJson {
  task_id: string;
  cadence: string;
  period_key: string;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
  claim_started: boolean;
  rewards?: RewardJson[];
}

interface TaskListJson {
  daily_period: string;
  weekly_period: string;
  tasks: TaskJson[];
}

function taskOf(json: TaskJson): TaskView {
  return {
    taskId: json.task_id,
    cadence: json.cadence,
    periodKey: json.period_key,
    progress: json.progress,
    target: json.target,
    completed: json.completed,
    claimed: json.claimed,
    claimStarted: json.claim_started,
    rewards: (json.rewards ?? []).map((reward) => ({
      templateId: reward.template_id,
      qty: reward.qty,
    })),
  };
}

function taskOfProto(task: TaskViewProto): TaskView {
  return {
    taskId: task.taskId,
    cadence: task.cadence,
    periodKey: task.periodKey,
    progress: task.progress,
    target: task.target,
    completed: task.completed,
    claimed: task.claimed,
    claimStarted: task.claimStarted,
    rewards: task.rewards.map((reward) => ({
      templateId: reward.templateId,
      qty: reward.qty,
    })),
  };
}

const UPDATED = "mmo.tasks.TaskUpdated";

/**
 * Daily tasks on the full host: list, claim and live updates.
 *
 * @situation show and claim daily tasks that the full host tracks
 * @requires npm i @threenative/backend
 * @example session.tasks.on("updated", (task) => console.log(task));
 */
export class Tasks extends Emitter<TasksEvents> {
  private readonly apiUrl: string;
  private readonly auth: Auth | null;
  private readonly characterId: string;

  constructor(apiUrl: string, auth: Auth | null, characterId: string) {
    super();
    this.apiUrl = apiUrl.replace(/\/+$/, "");
    this.auth = auth;
    this.characterId = characterId;
  }

  /** `GET /tasks/characters/{id}`: today's and this week's assigned tasks. */
  async list(): Promise<TaskList> {
    const body = (await this.authed(
      "GET",
      `/tasks/characters/${encodeURIComponent(this.characterId)}`,
    )) as TaskListJson;
    return {
      dailyPeriod: body.daily_period,
      weeklyPeriod: body.weekly_period,
      tasks: body.tasks.map(taskOf),
    };
  }

  /** `POST /tasks/characters/{id}/{task_id}/claim`: reserve one completed task. */
  async claim(taskId: string, periodKey?: string): Promise<TaskView> {
    const query = periodKey === undefined ? "" : `?period_key=${encodeURIComponent(periodKey)}`;
    const body = (await this.authed(
      "POST",
      `/tasks/characters/${encodeURIComponent(this.characterId)}/${encodeURIComponent(taskId)}/claim${query}`,
    )) as TaskJson;
    return taskOf(body);
  }

  /** Routes a channel 3 task frame; `undefined` when it is not a task frame. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (type !== UPDATED) return undefined;
    try {
      const event = fromBinary(TaskUpdatedEventSchema, payload);
      if (event.characterId !== "" && event.characterId !== this.characterId) {
        return [];
      }
      if (event.task === undefined) return [];
      const detail: TaskUpdated = {
        tick: frameTick,
        task: taskOfProto(event.task),
      };
      return [{ tick: frameTick, emit: () => this.emit("updated", detail) }];
    } catch {
      return [];
    }
  }

  private async authed(method: string, path: string): Promise<unknown> {
    if (this.auth === null) {
      return Promise.reject(
        new BackendFullError("unavailable", "tasks HTTP API is not configured"),
      );
    }
    return request(`${this.apiUrl}${path}`, {
      method,
      token: await this.auth.freshToken(),
    });
  }
}
