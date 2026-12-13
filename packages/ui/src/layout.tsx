import type { IInputBindingDescription } from "@threenative/core";
import type { CSSProperties, ReactNode } from "react";
import { useUiCovered, useUiStateDuringStartup } from "./UiLayer.js";

/**
 * A box inset by the safe area `<UiLayer>` publishes (`--tn-safe-top/right/bottom/left`), so a
 * HUD anchored to its corners clears a notch, a home bar and a host toolbar. Godot's
 * `MarginContainer`, Unreal's `USafeZone`. It is absolutely positioned over the whole page; an
 * absolute child anchors to its inset edges, which on a page with no insets are the page's own.
 *
 * It lets clicks through to the game (`pointer-events: none`), so a child the player presses sets
 * `pointer-events: auto` and `data-tn-interactive`, as every HUD button already does.
 */
export function SafeArea({
  children,
  className,
  style,
}: {
  readonly children?: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
}) {
  return (
    <div
      className={className}
      data-tn-safe-area=""
      style={{
        bottom: "var(--tn-safe-bottom, 0px)",
        left: "var(--tn-safe-left, 0px)",
        pointerEvents: "none",
        position: "absolute",
        right: "var(--tn-safe-right, 0px)",
        top: "var(--tn-safe-top, 0px)",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Which of a description's one-line labels a hint shows. */
export type ControlsHintDevice = "gamepad" | "keyboard" | "touch";

/**
 * A one-line control legend built from `InputMap.describeBindings()`, which the game publishes in
 * its state: `Space jump · Shift run`. The key names come from the live bindings, so a rebind or an
 * edited `defineGame({ input })` changes the hint with it. `labels` names each action's verb;
 * an action with nothing bound on `device` is left out.
 */
export function ControlsHint({
  className,
  controls,
  device = "keyboard",
  labels = {},
  separator = " · ",
}: {
  readonly className?: string;
  readonly controls: readonly IInputBindingDescription[] | undefined;
  readonly device?: ControlsHintDevice;
  readonly labels?: Readonly<Record<string, string>>;
  readonly separator?: string;
}) {
  const parts = (controls ?? []).flatMap((entry) => {
    const binding = entry[device];
    return binding === "" ? [] : [`${binding} ${labels[entry.action] ?? entry.action}`];
  });
  if (parts.length === 0) return null;
  return (
    <span className={className} data-tn-controls-hint="">
      {parts.join(separator)}
    </span>
  );
}

const STARTUP_REASON = "LoadingOverlay draws the startup progress";

/**
 * A loading screen drawn by the UI while the game's loading cover is up, gone the moment the game
 * reveals. `progress` reads 0..1 from the state the game publishes while it loads; leave it out for a
 * screen with no bar. It ships layout only: `background`, `color`, `logo`, `label` and `className`
 * come from the game; style the bar as `[data-tn-loading-overlay] progress`.
 */
export function LoadingOverlay<TState extends object>({
  background,
  className,
  color,
  label = "Loading",
  logo,
  progress,
}: {
  readonly background?: string;
  readonly className?: string;
  readonly color?: string;
  readonly label?: ReactNode;
  readonly logo?: ReactNode;
  readonly progress?: (state: TState) => number;
}) {
  const covered = useUiCovered();
  const state = useUiStateDuringStartup<TState>({ reason: STARTUP_REASON });
  // Up until the game has published once and lifted its cover: before the first frame there is
  // nothing to show but the loading screen.
  if (!covered && state !== undefined) return null;
  const raw = state === undefined || progress === undefined ? undefined : progress(state);
  const value =
    raw === undefined || !Number.isFinite(raw) ? undefined : Math.min(1, Math.max(0, raw));
  return (
    <div
      className={className}
      data-tn-loading-overlay=""
      style={{
        alignItems: "center",
        background,
        color,
        display: "flex",
        flexDirection: "column",
        gap: 16,
        inset: 0,
        justifyContent: "center",
        position: "absolute",
      }}
    >
      {logo}
      <div>{label}</div>
      {progress === undefined ? null : (
        <progress max={100} value={Math.round((value ?? 0) * 100)} />
      )}
    </div>
  );
}
