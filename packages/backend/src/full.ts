// `@threenative/backend/full`: the ThreeNative Backend full-host client (accounts, social, store,
// notifications, world sessions, lobby matchmaking). Copied from threenative-mmorpg `sdk/src` (PRD-036 / PRD-113).

export {
  Auction,
  type AuctionListed,
  type AuctionListInput,
  type AuctionListing,
  type AuctionSearchFilter,
} from "./full/api/auction.js";
export {
  Chat,
  ChatChannel,
  type ChatErrorEvent,
  type ChatEvents,
  type ChatMessageEvent,
} from "./full/api/chat.js";
export {
  type AuraEvent,
  CastOutcome,
  type CastResultEvent,
  type CastStartEvent,
  Combat,
  type CombatEvents,
  type DeathEvent,
  type HealthEvent,
  HitOutcome,
} from "./full/api/combat.js";
export { Game, type GameMessage } from "./full/api/game.js";
export {
  type DraftSeat,
  type DraftView,
  type LobbyChatScope,
  type LobbyParty,
  type LobbyPartyMember,
  type LobbyPresence,
  type MatchEndpoint,
  Matchmaking,
  type MatchmakingEvents,
  type PickSeat,
  type PickView,
  type QueueState,
  type RoomSeat,
  type RoomView,
} from "./full/api/matchmaking.js";
export {
  Inventory,
  type InventoryChanged,
  type InventoryDelta,
  type InventoryEvents,
  type InventoryFailure,
  type InventoryItem,
} from "./full/api/inventory.js";
export {
  Mail,
  type MailEvents,
  type MailMessage,
  type MailReceived,
} from "./full/api/mail.js";
export {
  type DeviceRegistration,
  type NotificationCategories,
  type NotificationDevice,
  type NotificationPlatform,
  type NotificationPreferences,
  Notifications,
} from "./full/api/notifications.js";
export {
  type Leaderboard,
  type LeaderboardEntry,
  Leaderboards,
  Matches,
  type MatchSeat,
  type OpenMatch,
  type PlayerProfile,
  Profile,
} from "./full/api/player.js";
export {
  type Friend,
  type Guild,
  type GuildChanged,
  type GuildMember,
  type GuildRank,
  type Party,
  type PartyChanged,
  type PresenceChanged,
  Social,
  type SocialEvents,
} from "./full/api/social.js";
export {
  Store,
  type StoreCheckout,
  type StoreEntitlement,
  type StoreItem,
  type StoreOrder,
  type StoreProduct,
} from "./full/api/store.js";
export {
  type TaskList,
  type TaskReward,
  Tasks,
  type TasksEvents,
  type TaskUpdated,
  type TaskView,
} from "./full/api/tasks.js";
export {
  Trade,
  type TradeCompleted,
  type TradeEvents,
  type TradeSide,
  type TradeUpdated,
} from "./full/api/trade.js";
export {
  Auth,
  type ClientRuntime,
  type FederatedProvider,
  type LoginStorage,
  type TokenStorage,
} from "./full/auth.js";
export {
  Characters,
  type CreateCharacter,
  type DirectoryEntry,
  type JoinWait,
  type QueueStatus,
} from "./full/characters.js";
export {
  type BackendClient,
  type BackendClientOptions,
  createBackendClient,
  createMmoClient,
  type MmoClient,
  type MmoClientOptions,
} from "./full/client.js";
export { BackendFullError, MmoError } from "./full/errors.js";
export type { CharacterRecord } from "./full/gen/character_pb.js";
export { Lobby } from "./full/lobby.js";
export { CharacterRecordSchema } from "./full/gen/character_pb.js";
export {
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_MAX_DELAY_MS,
  RECONNECT_WINDOW_MS,
  reconnectDelay,
  retryAfterDelay,
} from "./full/reconnect.js";
export {
  APPLICATION_PROTOCOL,
  MMO_CHANNELS,
  Session,
  type SessionEvent,
  type SessionEvents,
} from "./full/session.js";
export {
  PlayerSession,
  type SessionError,
  type SessionErrorCode,
  type SessionMatch,
  type SessionPhase,
  type SessionState,
} from "./full/session-flow.js";
export {
  connectTransport,
  type IMmoNetworkStats,
  type MmoConnection,
  type MmoNetworkOptions,
  type TransportMode,
} from "./full/transport/select.js";
export {
  CHAT_LINES_PER_CHANNEL,
  CHAT_MAX_CHARS,
  type ChatLine,
  type ChatParse,
  ChatState,
  type ChatTab,
  type IncomingChat,
  tabOf,
} from "./full/ui-state/chat.js";
export {
  type AbilityTiming,
  type CooldownClock,
  CooldownState,
} from "./full/ui-state/cooldowns.js";
export {
  type InventorySource,
  InventoryState,
  type InventoryStateError,
  type InventoryStateEvents,
  type InventoryStateValue,
} from "./full/ui-state/inventory.js";
export {
  type ReconnectEvent,
  type ReconnectEvents,
  type ReconnectSource,
  ReconnectState,
  type ReconnectStateValue,
} from "./full/ui-state/reconnect.js";
export {
  type TradeSource,
  TradeState,
  type TradeStateValue,
} from "./full/ui-state/trade.js";
export { ServerClock, type ServerClockOptions, TICK_MS } from "./full/world/clock.js";
export {
  INTERPOLATION_DELAY_MS,
  interpolate,
  MAX_EXTRAPOLATION_MS,
  type Sample,
} from "./full/world/interpolate.js";
export {
  type CorrectedEvent,
  LocalMovement,
  MOVE_INTERVAL_MS,
  type Move,
} from "./full/world/movement.js";
export {
  type ObjectEvents,
  type ObjectState,
  ZoneObjects,
} from "./full/world/objects.js";
export { SnapshotStream, type ThreatWarning } from "./full/world/snapshot.js";
export {
  type Entity,
  type EntityEvent,
  type EntityEvents,
  type EntityId,
  type EntityState,
  EntityStore,
} from "./full/world/store.js";
export type { Transform, Vec3 } from "./full/world/types.js";
export { WorldClient, type WorldOptions } from "./full/world/world.js";
