import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";
import { useUiIntent } from "./UiLayer.js";

/** One on-screen action button: it sends `intent` with `{ pressed: true }` on press and `false` on release. */
export interface ITouchButton {
  readonly intent: string;
  readonly label: ReactNode;
  readonly className?: string;
  readonly onPress?: (pressed: boolean) => void;
}

/** The virtual stick: it sends `intent` with `{ x, y }`, +y up, clamped to the unit circle. */
export interface ITouchStick {
  readonly intent: string;
  readonly className?: string;
  readonly knobClassName?: string;
  readonly onChange?: (x: number, y: number) => void;
}

/**
 * A pointer offset from the stick's centre as a stick value: +y up, length at most 1, so a drag
 * past the rim reads full tilt in the same direction rather than more than full tilt.
 */
export function clampStickDelta(dx: number, dy: number, radius: number): { x: number; y: number } {
  if (!(radius > 0)) return { x: 0, y: 0 };
  const length = Math.max(1, Math.hypot(dx, dy) / radius);
  // `+ 0` folds a negative zero, so an untouched axis reads 0 in a callback, not -0.
  return { x: dx / radius / length + 0, y: -dy / radius / length + 0 };
}

interface IStickOrigin {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * Whether the realm the UI renders in has a touchscreen. Read here rather than imported from core:
 * core's platform module shares a build chunk with the `__THREENATIVE__` dev global, and a UI import
 * of it carries that literal into every game's production bundle (`scripts/check-core-boundary.ts`).
 */
function touchscreenAvailable(): boolean {
  const points = (globalThis.navigator as { maxTouchPoints?: unknown } | undefined)?.maxTouchPoints;
  return typeof points === "number" && points > 0;
}

const STICK_SIZE = 128;
const BUTTON_SIZE = 72;
const EDGE = 24;

function round(extra: number): CSSProperties {
  return {
    border: "2px solid currentColor",
    borderRadius: "50%",
    height: extra,
    pointerEvents: "auto",
    position: "relative",
    touchAction: "none",
    width: extra,
  };
}

/**
 * On-screen touch controls drawn by the UI: a virtual stick at the bottom left and action buttons at
 * the bottom right, both inside the published safe area. Each control is marked
 * `data-tn-interactive`, so on native the input host gives its touches to the UI. The game reads
 * them as intents — `game.ui.onIntent((intent, payload) => ...)`.
 *
 * Shown only on a touchscreen by default. `alwaysShow` shows them anywhere (a desktop preview);
 * `enabled={false}` hides them everywhere. Shape only: colour and size come from `className`.
 */
export function TouchControls({
  alwaysShow = false,
  buttons = [],
  className,
  enabled = true,
  stick = { intent: "move" },
}: {
  readonly alwaysShow?: boolean;
  readonly buttons?: readonly ITouchButton[];
  readonly className?: string;
  readonly enabled?: boolean;
  readonly stick?: ITouchStick | false;
}) {
  const send = useUiIntent();
  const origin = useRef<IStickOrigin | undefined>(undefined);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  if (!enabled || !(alwaysShow || touchscreenAvailable())) return null;

  const move = (x: number, y: number) => {
    if (stick === false) return;
    setKnob({ x, y });
    send(stick.intent, { x, y });
    stick.onChange?.(x, y);
  };
  const stickDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    origin.current = {
      pointerId: event.pointerId,
      radius: rect.width / 2,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    stickMove(event);
  };
  const stickMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = origin.current;
    if (from === undefined || from.pointerId !== event.pointerId) return;
    const value = clampStickDelta(event.clientX - from.x, event.clientY - from.y, from.radius);
    move(value.x, value.y);
  };
  const stickUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (origin.current?.pointerId !== event.pointerId) return;
    origin.current = undefined;
    move(0, 0);
  };
  const press = (button: ITouchButton, pressed: boolean) => {
    send(button.intent, { pressed });
    button.onPress?.(pressed);
  };

  return (
    <div
      className={className}
      data-tn-touch-controls=""
      style={{
        bottom: `calc(var(--tn-safe-bottom, 0px) + ${EDGE}px)`,
        display: "flex",
        justifyContent: "space-between",
        left: `calc(var(--tn-safe-left, 0px) + ${EDGE}px)`,
        pointerEvents: "none",
        position: "absolute",
        right: `calc(var(--tn-safe-right, 0px) + ${EDGE}px)`,
      }}
    >
      {stick === false ? (
        <span />
      ) : (
        <div
          className={stick.className}
          data-tn-interactive
          data-tn-touch-stick=""
          onPointerCancel={stickUp}
          onPointerDown={stickDown}
          onPointerMove={stickMove}
          onPointerUp={stickUp}
          style={round(STICK_SIZE)}
        >
          <div
            className={stick.knobClassName}
            style={{
              ...round(STICK_SIZE / 2),
              left: STICK_SIZE / 4 - 2,
              pointerEvents: "none",
              position: "absolute",
              top: STICK_SIZE / 4 - 2,
              transform: `translate(${knob.x * (STICK_SIZE / 4)}px, ${-knob.y * (STICK_SIZE / 4)}px)`,
            }}
          />
        </div>
      )}
      <div style={{ alignItems: "flex-end", display: "flex", gap: 16 }}>
        {buttons.map((button) => (
          <button
            className={button.className}
            data-tn-interactive
            key={button.intent}
            onPointerCancel={() => press(button, false)}
            onPointerDown={() => press(button, true)}
            onPointerUp={() => press(button, false)}
            style={{ ...round(BUTTON_SIZE), background: "transparent", color: "inherit" }}
            type="button"
          >
            {button.label}
          </button>
        ))}
      </div>
    </div>
  );
}
