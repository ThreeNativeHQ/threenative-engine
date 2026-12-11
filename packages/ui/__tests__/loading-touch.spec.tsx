import {
  UI_STARTUP_MESSAGE,
  connectUiBridge,
  onUiIntent,
  publishUiState,
} from "@threenative/core/ui-layer";
import { type ReactElement, createElement } from "react";
import { type ReactTestRenderer, act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TouchControls, clampStickDelta } from "../src/TouchControls.js";
import { UiLayer } from "../src/UiLayer.js";
import { LoadingOverlay } from "../src/layout.js";

const touch = vi.hoisted(() => ({ available: false }));
vi.mock("@threenative/core/ui-layer", async (original) => ({
  ...(await original<typeof import("@threenative/core/ui-layer")>()),
  isTouchscreenAvailable: () => touch.available,
}));

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
  });
}

/** A game end publishing `{ loaded }`, and every intent the UI sends back to it. */
function setup(state: { loaded: number }) {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      addEventListener: () => undefined,
      querySelectorAll: () => [],
      removeEventListener: () => undefined,
    },
  });
  const game = connectUiBridge({ end: "game" });
  const publisher = publishUiState(game, {
    getState: () => state,
    subscribe: () => () => undefined,
  });
  const intents: { intent: string; payload: unknown }[] = [];
  onUiIntent(game, (intent, payload) => {
    if (!intent.startsWith("tn:")) intents.push({ intent, payload });
  });
  return { game, intents, publisher };
}

async function mount(child: ReactElement): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(UiLayer, null, child));
  });
  await flush();
  return renderer;
}

const bar = (renderer: ReactTestRenderer) => renderer.root.findAllByType("progress")[0];

describe("LoadingOverlay", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
  });

  it("shows startup progress while the cover is up and hides on reveal", async () => {
    const state = { loaded: 0.4 };
    const { game, publisher } = setup(state);
    const renderer = await mount(
      createElement(LoadingOverlay<{ loaded: number }>, {
        background: "#101418",
        label: "Loading",
        progress: (value) => value.loaded,
      }),
    );
    // Before the first published state there is only the loading screen to show.
    expect(bar(renderer)?.props.value).toBe(0);

    game.post({ type: UI_STARTUP_MESSAGE, phase: "covered" });
    publisher.publish();
    await flush();
    expect(bar(renderer)?.props.value).toBe(40);
    expect(
      renderer.root.findByProps({ "data-tn-loading-overlay": "" }).props.style.background,
    ).toBe("#101418");

    state.loaded = 7; // a game that overshoots still draws a full bar, not a wider one
    publisher.publish();
    await flush();
    expect(bar(renderer)?.props.value).toBe(100);

    game.post({ type: UI_STARTUP_MESSAGE, phase: "ready" });
    await flush();
    expect(renderer.toJSON()).toBeNull();
    renderer.unmount();
    game.close();
  });
});

describe("TouchControls", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
    touch.available = false;
  });

  const stickOf = (renderer: ReactTestRenderer) =>
    renderer.root.findByProps({ "data-tn-touch-stick": "" });
  const pointer = (pointerId: number, clientX: number, clientY: number) => ({
    clientX,
    clientY,
    currentTarget: {
      getBoundingClientRect: () => ({ height: 128, left: 0, top: 0, width: 128 }),
      setPointerCapture: () => undefined,
    },
    pointerId,
  });

  it("shows itself on a touchscreen only, with alwaysShow and enabled as the overrides", async () => {
    setup({ loaded: 1 });
    expect((await mount(createElement(TouchControls))).toJSON()).toBeNull();
    expect(
      (await mount(createElement(TouchControls, { alwaysShow: true }))).toJSON(),
    ).not.toBeNull();
    touch.available = true;
    expect((await mount(createElement(TouchControls))).toJSON()).not.toBeNull();
    expect((await mount(createElement(TouchControls, { enabled: false }))).toJSON()).toBeNull();
  });

  it("clamps a stick drag to the unit circle with +y up", () => {
    expect(clampStickDelta(200, 0, 64)).toEqual({ x: 1, y: 0 });
    expect(clampStickDelta(0, 32, 64)).toEqual({ x: 0, y: -0.5 });
    const diagonal = clampStickDelta(100, -100, 64);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1);
    expect(diagonal.x).toBeCloseTo(diagonal.y);
    expect(clampStickDelta(10, 10, 0)).toEqual({ x: 0, y: 0 });
  });

  it("sends the stick and button intents, marks every control interactive, and calls the callbacks", async () => {
    touch.available = true;
    const { game, intents } = setup({ loaded: 1 });
    const onChange = vi.fn();
    const onPress = vi.fn();
    const renderer = await mount(
      createElement(TouchControls, {
        buttons: [{ intent: "jump", label: "Jump", onPress }],
        stick: { intent: "move", onChange },
      }),
    );
    const interactive = renderer.root.findAll(
      (node) => typeof node.type === "string" && node.props["data-tn-interactive"] === true,
    );
    expect(interactive.map((node) => node.type)).toEqual(["div", "button"]);

    const stick = stickOf(renderer);
    await act(async () => {
      stick.props.onPointerDown(pointer(1, 64 + 640, 64)); // far right of a 64 px radius
      stickOf(renderer).props.onPointerMove(pointer(2, 0, 0)); // another finger: ignored
      stickOf(renderer).props.onPointerMove(pointer(1, 64, 64 - 32)); // half up
      stickOf(renderer).props.onPointerUp(pointer(1, 64, 0));
    });
    const button = renderer.root.findByType("button");
    await act(async () => {
      button.props.onPointerDown();
      button.props.onPointerUp();
    });
    await flush();

    expect(intents).toEqual([
      { intent: "move", payload: { x: 1, y: 0 } },
      { intent: "move", payload: { x: 0, y: 0.5 } },
      { intent: "move", payload: { x: 0, y: 0 } },
      { intent: "jump", payload: { pressed: true } },
      { intent: "jump", payload: { pressed: false } },
    ]);
    expect(onChange.mock.calls).toEqual([
      [1, 0],
      [0, 0.5],
      [0, 0],
    ]);
    expect(onPress.mock.calls).toEqual([[true], [false]]);
    renderer.unmount();
    game.close();
  });
});
