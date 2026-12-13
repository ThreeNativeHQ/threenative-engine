import type { IInputBindingDescription } from "@threenative/core";
import { createElement } from "react";
import { type ReactTestRenderer, act, create } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import { UiLayer, useUiState } from "../src/UiLayer.js";
import { ControlsHint, SafeArea } from "../src/layout.js";

function describe_(action: string, keyboard: string, gamepad: string): IInputBindingDescription {
  return {
    action,
    buttons: [],
    down: [],
    gamepad,
    keyboard,
    keys: [],
    left: [],
    mouseButtons: [],
    right: [],
    touch: "",
    up: [],
  };
}

/** A document whose root records the CSS variables UiLayer writes and serves the host attributes. */
function installDocument(attributes: Record<string, string>) {
  const properties = new Map<string, string>();
  let observed: (() => void) | undefined;
  const documentElement = {
    getAttribute: (name: string) => attributes[name] ?? null,
    style: {
      removeProperty: (name: string) => properties.delete(name),
      setProperty: (name: string, value: string) => properties.set(name, value),
    },
  };
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      addEventListener: () => undefined,
      documentElement,
      querySelectorAll: () => [],
      removeEventListener: () => undefined,
    },
  });
  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    value: class {
      readonly callback: () => void;
      constructor(callback: () => void) {
        this.callback = callback;
      }
      // Hit-region publishing observes the page too; only the safe-area watch filters attributes.
      observe(_target: unknown, options: { attributeFilter?: string[] }) {
        if (options.attributeFilter?.includes("data-tn-safe-top")) observed = this.callback;
      }
      disconnect() {
        if (observed === this.callback) observed = undefined;
      }
    },
  });
  return { notify: () => observed?.(), properties };
}

function render(element: ReturnType<typeof createElement>): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  return renderer;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
  });
}

describe("UiLayer safe area", () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "MutationObserver");
  });

  it("publishes --tn-safe-* from the viewport inset and the host toolbar, and clears them on unmount", async () => {
    const attributes: Record<string, string> = { "data-tn-safe-top": "48" };
    const { notify, properties } = installDocument(attributes);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(UiLayer, null, createElement("span")));
    });
    await flush();
    expect(properties.get("--tn-safe-top")).toBe("max(env(safe-area-inset-top, 0px), 48px)");
    expect(properties.get("--tn-safe-left")).toBe("max(env(safe-area-inset-left, 0px), 0px)");

    // The host grows its toolbar: the variable follows without a re-render.
    attributes["data-tn-safe-top"] = "64";
    notify();
    expect(properties.get("--tn-safe-top")).toBe("max(env(safe-area-inset-top, 0px), 64px)");

    act(() => renderer.unmount());
    expect(properties.size).toBe(0);
  });

  it("renders unchanged where the document has no root style, as on a native stub", async () => {
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { addEventListener: () => undefined, querySelectorAll: () => [] },
    });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(UiLayer, null, createElement("span", null, "hud")));
    });
    await flush();
    expect(renderer.root.findByType("span").props.children).toBe("hud");
    act(() => renderer.unmount());
  });

  it("SafeArea insets its box by the published variables and lets clicks through", () => {
    const renderer = render(createElement(SafeArea, null, createElement("i")));
    const style = renderer.root.findByType("div").props.style;
    expect(style).toMatchObject({
      bottom: "var(--tn-safe-bottom, 0px)",
      left: "var(--tn-safe-left, 0px)",
      pointerEvents: "none",
      position: "absolute",
      right: "var(--tn-safe-right, 0px)",
      top: "var(--tn-safe-top, 0px)",
    });
  });

  it("names the wrap fix when a hook runs outside UiLayer", () => {
    function Probe() {
      useUiState();
      return null;
    }
    expect(() => act(() => create(createElement(Probe)))).toThrow(
      "Wrap your component tree in <UiLayer>",
    );
  });
});

describe("ControlsHint", () => {
  const controls = [
    describe_("move", "WASD", "Left stick"),
    describe_("jump", "Space", "A"),
    describe_("gust", "G", ""),
  ];
  const text = (renderer: ReactTestRenderer) => renderer.root.findByType("span").props.children;

  it("renders the published descriptions with the game's verbs", () => {
    const renderer = render(
      createElement(ControlsHint, { controls, labels: { jump: "jump the gap", move: "move" } }),
    );
    expect(text(renderer)).toBe("WASD move · Space jump the gap · G gust");
  });

  it("switches device and skips an action with nothing bound on it", () => {
    const renderer = render(createElement(ControlsHint, { controls, device: "gamepad" }));
    expect(text(renderer)).toBe("Left stick move · A jump");
  });

  it("follows the bindings it is given, so a rebind changes the hint", () => {
    const renderer = render(createElement(ControlsHint, { controls }));
    act(() =>
      renderer.update(createElement(ControlsHint, { controls: [describe_("jump", "J", "")] })),
    );
    expect(text(renderer)).toBe("J jump");
  });

  it("renders nothing before the game publishes its controls", () => {
    expect(render(createElement(ControlsHint, { controls: undefined })).toJSON()).toBeNull();
  });
});
