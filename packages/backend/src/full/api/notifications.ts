// Notification devices and preferences (PRD-062): HTTP routes under
// `/notifications/*`, authenticated with the stored login JWT.

import type { Auth } from "../auth.js";
import { request } from "../http.js";

export type NotificationPlatform = "web_push" | "fcm" | "apns";

/** One registered device token. */
export interface NotificationDevice {
  id: string;
  platform: NotificationPlatform;
  /** Web Push subscription JSON or FCM/APNs token. */
  subscription: string;
  userAgent?: string;
}

export interface DeviceRegistration {
  platform: NotificationPlatform;
  subscription: string;
  userAgent?: string;
}

export interface NotificationCategories {
  economy: boolean;
  social: boolean;
  dailyTasks: boolean;
  system: boolean;
}

export interface NotificationPreferences {
  emailEnabled: boolean;
  pushEnabled: boolean;
  categories: NotificationCategories;
  /** Local hour 0..23, or null when quiet hours are off. */
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
  timezone: string;
}

interface DeviceJson {
  id: string;
  platform: NotificationPlatform;
  subscription: string;
  user_agent?: string | null;
}

interface PreferencesJson {
  email_enabled: boolean;
  push_enabled: boolean;
  categories: {
    economy: boolean;
    social: boolean;
    daily_tasks: boolean;
    system: boolean;
  };
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  timezone: string;
}

function deviceOf(json: DeviceJson): NotificationDevice {
  return {
    id: json.id,
    platform: json.platform,
    subscription: json.subscription,
    ...(json.user_agent ? { userAgent: json.user_agent } : {}),
  };
}

function preferencesOf(json: PreferencesJson): NotificationPreferences {
  return {
    emailEnabled: json.email_enabled,
    pushEnabled: json.push_enabled,
    categories: {
      economy: json.categories.economy,
      social: json.categories.social,
      dailyTasks: json.categories.daily_tasks,
      system: json.categories.system,
    },
    quietHoursStart: json.quiet_hours_start,
    quietHoursEnd: json.quiet_hours_end,
    timezone: json.timezone,
  };
}

function preferencesJson(preferences: NotificationPreferences): PreferencesJson {
  return {
    email_enabled: preferences.emailEnabled,
    push_enabled: preferences.pushEnabled,
    categories: {
      economy: preferences.categories.economy,
      social: preferences.categories.social,
      daily_tasks: preferences.categories.dailyTasks,
      system: preferences.categories.system,
    },
    quiet_hours_start: preferences.quietHoursStart,
    quiet_hours_end: preferences.quietHoursEnd,
    timezone: preferences.timezone,
  };
}

/**
 * Push devices and notification preferences on the full host.
 *
 * @situation register a push device and set notification preferences on the full host
 * @requires npm i @threenative/backend
 * @example const preferences = await client.notifications.getPreferences();
 */
export class Notifications {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  /** `POST /notifications/devices`: registers or refreshes a device token. */
  async registerDevice(input: DeviceRegistration): Promise<NotificationDevice> {
    const body = (await this.authed("POST", "/notifications/devices", {
      platform: input.platform,
      subscription: input.subscription,
      user_agent: input.userAgent,
    })) as DeviceJson;
    return deviceOf(body);
  }

  /** `DELETE /notifications/devices/{id}`: revokes the token. */
  async removeDevice(id: string): Promise<void> {
    await this.authed("DELETE", `/notifications/devices/${encodeURIComponent(id)}`);
  }

  /** `GET /notifications/preferences`. */
  async getPreferences(): Promise<NotificationPreferences> {
    const body = (await this.authed("GET", "/notifications/preferences")) as PreferencesJson;
    return preferencesOf(body);
  }

  /** `PUT /notifications/preferences`. */
  async updatePreferences(preferences: NotificationPreferences): Promise<NotificationPreferences> {
    const body = (await this.authed(
      "PUT",
      "/notifications/preferences",
      preferencesJson(preferences),
    )) as PreferencesJson;
    return preferencesOf(body);
  }

  private async authed(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, {
      method,
      token: await this.auth.freshToken(),
      body,
    });
  }
}
