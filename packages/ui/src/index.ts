/**
 * Mount a ThreeNative game in a React canvas.
 * @situation add a game viewport to a React application
 * @situation connect a game canvas to the web UI shell
 * @constraint keep the portable game entry free of React DOM code
 * @example <GameCanvas game={game} />
 * @requires npm i @threenative/ui
 */
export { GameCanvas } from "./GameCanvas.js";
/**
 * Show framework diagnostics while developing a game. Backtick opens it; the Entities tab lists
 * registered entity fields, and the Geometry tab captures one frame and ranks the objects that
 * submitted its triangles beside their projected size on screen.
 * @situation display runtime and playtest diagnostics in a React HUD
 * @situation inspect a game without changing its scene
 * @situation find out which scene object is submitting the frame's triangles
 * @situation tell a cheap foreground character from an expensive distant prop
 * @constraint the Geometry tab captures only on an explicit press; nothing is collected while idle
 * @constraint per-object numbers are measured submissions reconciled against the frame's own pass totals, and the remainder is reported rather than hidden
 * @example <DebugOverlay />
 * @requires npm i @threenative/ui
 */
export { DebugOverlay } from "./DebugOverlay.js";
/**
 * Read the game's coalesced frame snapshot from React.
 * @situation bind a HUD component to game state
 * @situation select a slice of state for a React panel
 * @constraint use this hook only from the web UI entry
 * @example const score = useGameState(game, (state) => state.score);
 * @requires npm i @threenative/ui
 */
export { useGameState } from "./useGameState.js";
/**
 * Render a game's UI so the same source runs on web and on every native target.
 * @situation write one HUD that looks the same on the web build and on a phone
 * @situation mount a React UI over the game surface on Android or iOS
 * @constraint mark every control the player touches with data-tn-interactive
 * @example <UiLayer><Hud /></UiLayer>
 * @requires npm i @threenative/ui
 */
export { UiLayer } from "./UiLayer.js";
/**
 * Read the game's published state from a UI that may be in another process.
 * @situation bind a HUD to game state on web and native alike
 * @situation show score or health in a UI rendered over the game surface
 * @constraint returns undefined until the game publishes its first state and while the loading cover is up
 * @example const score = useUiState<GameState, number>((state) => state.score);
 * @requires npm i @threenative/ui
 */
export { useUiState } from "./UiLayer.js";
/**
 * Read the game's published state while the loading cover is still up, for a UI that draws its own loading screen.
 * @situation draw a staged loading overlay from the startup progress the game publishes
 * @constraint needs a non-empty reason, reported once as TN_UI_STARTUP_OVERRIDE; every other HUD uses useUiState
 * @example const loading = useUiStateDuringStartup<GameState, number>({ reason: "staged loading overlay" }, (state) => state.loading.progress);
 * @requires npm i @threenative/ui
 */
export { useUiStateDuringStartup } from "./UiLayer.js";
/**
 * Send a player action from the UI back to the game.
 * @situation wire a Restart button in a HUD to the running game
 * @situation pause a game from a menu rendered over its surface
 * @constraint the game decides what each intent name means; it may ignore one
 * @example const send = useUiIntent(); send("restart");
 * @requires npm i @threenative/ui
 */
export { useUiIntent } from "./UiLayer.js";
/**
 * Inset a HUD by the safe area UiLayer publishes, so it clears a notch, a home bar and a host toolbar.
 * @situation a HUD panel is placed under the studio toolbar or a phone notch
 * @situation anchor a score, a minimap or a lap panel to the screen corners on every device
 * @alias MarginContainer
 * @alias USafeZone
 * @constraint reads --tn-safe-top/right/bottom/left, which UiLayer publishes from env(safe-area-inset-*) and the host's data-tn-safe-* attributes on <html>
 * @constraint lets clicks through (pointer-events: none); a child the player presses sets pointer-events: auto and data-tn-interactive
 * @example <UiLayer><SafeArea><Hud /></SafeArea></UiLayer>
 * @requires npm i @threenative/ui
 */
export { SafeArea } from "./layout.js";
/**
 * Render a one-line control legend from the live input bindings instead of a hardcoded string.
 * @situation show which keys or pad buttons move, jump or fire, and keep the hint right after a rebind
 * @situation show keyboard prompts on a desktop and pad prompts on a console from the same bindings
 * @constraint the game publishes ctx.input.describeBindings(actions) in its state; the UI never reads the InputMap directly
 * @override device="gamepad" or "touch" picks that device's labels; labels={{ jump: "jump the gap" }} names each verb
 * @example <ControlsHint controls={state.controls} labels={{ move: "move", jump: "jump" }} />
 * @requires npm i @threenative/ui
 */
export { ControlsHint, type ControlsHintDevice } from "./layout.js";
/**
 * Draw a React loading screen over the game while it loads, hidden the moment the game reveals.
 * @situation show a branded loading screen with a progress bar instead of copying a Three.js loading scene
 * @situation draw startup progress the game publishes in its state
 * @constraint ships layout only; background, color, logo, label and className come from the game
 * @constraint visible while the loading cover is up or before the first published state; progress reads 0..1
 * @example <LoadingOverlay<GameState> background="#101418" color="#e8f0ff" label="Loading" progress={(state) => state.loadProgress} />
 * @requires npm i @threenative/ui
 */
export { LoadingOverlay } from "./layout.js";
/**
 * On-screen touch controls: a virtual stick and action buttons that send intents to the game.
 * @situation add a virtual joystick and a jump button for phones without writing Three.js touch geometry
 * @situation play a desktop game on a touchscreen
 * @alias virtual joystick
 * @alias touch controls
 * @constraint shown only when navigator.maxTouchPoints is above 0; every control carries data-tn-interactive so native hosts route its touches to the UI
 * @constraint the stick sends its intent with { x, y }, +y up and clamped to the unit circle, and { x: 0, y: 0 } on release; a button sends { pressed }
 * @override alwaysShow shows the controls without a touchscreen; enabled={false} hides them everywhere
 * @example <TouchControls stick={{ intent: "move" }} buttons={[{ intent: "jump", label: "Jump" }]} />
 * @requires npm i @threenative/ui
 */
export {
  TouchControls,
  clampStickDelta,
  type ITouchButton,
  type ITouchStick,
} from "./TouchControls.js";
