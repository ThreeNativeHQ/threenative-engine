// Cloth Lab (Dev Dashboard): pick any rigged model from the library catalog, pick the skinned mesh
// and the bones that are cloth, play a clip with the body really moving, tune the solver, and copy
// the result for an agent or as a Blender script. The cloth runs in the lab frame (`cloth.html`),
// which draws with the game's own `three/webgpu` and `@threenative/core`.
import {
  CLOTH_OPTIONS,
  CLOTH_PRESETS,
  type ClothOptions,
  type ClothValue,
  type IClothLabState,
  type IClothOption,
  blenderScript,
  clothExportJson,
  defaultClothBones,
} from "../cloth-lab.js";
import type { IAssetCatalog, IAssetElement } from "../types.js";
import { chip, getJson, h, header } from "./ui.js";

interface IMeshInfo {
  readonly name: string;
  readonly vertices: number;
  readonly bones: readonly string[];
}

interface IShellConfig {
  readonly base?: string;
}

const DEBOUNCE_MS = 250;

export function mountCloth(root: HTMLElement, _api: string): void {
  const base =
    (Reflect.get(globalThis, "__TN_ASSET_LIBRARY__") as IShellConfig | undefined)?.base ?? "/";
  const library = `${base}api/`;

  // ── state ──
  let models: IAssetElement[] = [];
  let model: IAssetElement | undefined;
  let meshes: IMeshInfo[] = [];
  let clips: string[] = [];
  let mesh: IMeshInfo | undefined;
  let ticked = new Set<string>();
  let clip = "";
  let playing = true;
  let speed = 1;
  let moveSpeed = 0;
  let hideSiblings = true;
  let options: ClothOptions = {};
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // ── elements ──
  const status = h("div", "flex items-center gap-2 text-muted", null, { role: "status" });
  const say = (text: string, tone: Parameters<typeof chip>[1] = "muted") =>
    status.replaceChildren(chip(text, tone));
  const frame = h("iframe", "absolute inset-0 size-full border-0 bg-app", null, {
    title: "Cloth Lab view",
    src: `${base}cloth.html`,
  });
  const stats = h(
    "div",
    "absolute bottom-2 left-2 rounded border border-line bg-app/90 px-2 py-1 font-mono text-[11.5px] text-muted",
    "Loading",
  );
  const post = (message: object) => frame.contentWindow?.postMessage(message, "*");
  const state = (): IClothLabState => ({
    model: model?.path ?? model?.name ?? "",
    mesh: mesh?.name ?? "",
    clothBones: mesh ? mesh.bones.filter((b) => ticked.has(b)) : [],
    clip,
    moveSpeed,
    options,
  });
  const push = () => {
    if (!ready || !mesh) return;
    post({
      type: "tn-cloth:config",
      config: {
        mesh: mesh.name,
        clothBones: state().clothBones,
        clip,
        playing,
        speed,
        moveSpeed,
        hideSiblings,
        options,
      },
    });
  };
  const pushSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(push, DEBOUNCE_MS);
  };

  const modelSelect = h("select", "field w-full", null, { "aria-label": "Rigged model" });
  const meshSelect = h("select", "field w-full", null, { "aria-label": "Skinned mesh" });
  const boneList = h(
    "div",
    "max-h-56 overflow-y-auto rounded border border-line p-1.5 text-[12px]",
  );
  const boneCount = h("span", "text-muted");
  const boneFilter = h("input", "field w-full", null, {
    type: "search",
    placeholder: "Filter bones",
    "aria-label": "Filter bones",
  });
  const clipSelect = h("select", "field w-full", null, { "aria-label": "Animation clip" });
  const optionRows = h("div", "grid gap-2");

  // ── model and bones ──
  const renderBones = () => {
    boneList.replaceChildren();
    const needle = boneFilter.value.trim().toLowerCase();
    for (const bone of mesh?.bones ?? []) {
      if (needle && !bone.toLowerCase().includes(needle)) continue;
      const box = h("input", "accent-accent", null, { type: "checkbox" });
      box.checked = ticked.has(bone);
      box.onchange = () => {
        if (box.checked) ticked.add(bone);
        else ticked.delete(bone);
        boneCount.textContent = `${ticked.size} of ${mesh?.bones.length ?? 0} ticked`;
        pushSoon();
      };
      boneList.append(
        h("label", "flex cursor-pointer items-center gap-2 px-1 py-0.5", [box, bone]),
      );
    }
    boneCount.textContent = `${ticked.size} of ${mesh?.bones.length ?? 0} ticked`;
  };
  const pickMesh = (name: string) => {
    mesh = meshes.find((m) => m.name === name) ?? meshes[0];
    ticked = new Set(defaultClothBones(mesh?.bones ?? []));
    meshSelect.value = mesh?.name ?? "";
    renderBones();
    push();
  };
  const loadModel = (path: string) => {
    model = models.find((m) => (m.path ?? m.id) === path);
    meshes = [];
    mesh = undefined;
    ticked = new Set();
    renderBones();
    if (!model) return;
    say(`Loading ${model.name}`);
    const url = `${library}project/file/${(model.path ?? model.id).split("/").map(encodeURIComponent).join("/")}`;
    post({ type: "tn-cloth:load", url, name: model.name });
  };

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as {
      type?: string;
      error?: string;
      clips?: string[];
      meshes?: IMeshInfo[];
      fps?: number;
      steps?: number;
      particles?: number;
      bodyCapsules?: number;
      resets?: number;
    };
    if (data.type === "tn-cloth:ready") {
      ready = true;
      if (model) loadModel(model.path ?? model.id);
      else if (models[0]) {
        modelSelect.value = models[0].path ?? models[0].id;
        loadModel(modelSelect.value);
      }
    } else if (data.type === "tn-cloth:meta") {
      meshes = data.meshes ?? [];
      clips = data.clips ?? [];
      clip = clips.includes(clip) ? clip : (clips.find((c) => /run/i.test(c)) ?? clips[0] ?? "");
      clipSelect.replaceChildren(...clips.map((c) => new Option(c, c)));
      clipSelect.value = clip;
      meshSelect.replaceChildren(
        ...meshes.map((m) => new Option(`${m.name} (${m.vertices} verts)`, m.name)),
      );
      // Pre-pick the skinned mesh whose bones read as cloth.
      const guess = meshes.find((m) => defaultClothBones(m.bones).length > 0) ?? meshes[0];
      if (guess) pickMesh(guess.name);
      say(
        meshes.length
          ? `${model?.name}: ${meshes.length} skinned mesh(es), ${clips.length} clips`
          : `${model?.name} has no skinned mesh`,
        meshes.length ? "ok" : "warn",
      );
    } else if (data.type === "tn-cloth:built")
      say(
        `Cloth running: ${data.particles} particles, ${data.bodyCapsules ?? 0} body capsules`,
        "ok",
      );
    else if (data.type === "tn-cloth:error") say(data.error ?? "lab error", "bad");
    else if (data.type === "tn-cloth:stats")
      stats.textContent = `${data.fps} fps · ${data.steps} cloth steps`;
  });

  // ── tweak box ──
  const currentValue = (o: IClothOption): ClothValue => options[o.key] ?? o.default;
  const setOption = (o: IClothOption, value: ClothValue) => {
    options = { ...options, [o.key]: value };
    pushSoon();
  };
  const numberInput = (o: IClothOption, value: number, onChange: (v: number) => void) => {
    const input = h("input", "field w-[72px] py-0.5 text-right font-mono", null, {
      type: "number",
      step: String(o.step ?? 0.01),
      "aria-label": o.label,
    });
    input.value = String(value);
    input.onchange = () => {
      const next = Number(input.value);
      if (Number.isFinite(next)) onChange(next);
    };
    return input;
  };
  const renderOptions = () => {
    optionRows.replaceChildren();
    for (const o of CLOTH_OPTIONS) {
      const value = currentValue(o);
      const head = h("div", "flex items-baseline justify-between gap-2", [
        h("span", "font-semibold text-ink", o.label),
        h(
          "span",
          "text-[11px] text-faint",
          `default ${Array.isArray(o.default) ? o.default.join(", ") : String(o.default)}`,
        ),
      ]);
      let control: HTMLElement;
      if (o.kind === "boolean") {
        const box = h("input", "accent-accent", null, { type: "checkbox", "aria-label": o.label });
        box.checked = value === true;
        box.onchange = () => setOption(o, box.checked);
        control = h("div", "", box);
      } else if (o.kind === "vec3") {
        const v = value as readonly [number, number, number];
        control = h(
          "div",
          "flex gap-1.5",
          v.map((component, i) =>
            numberInput(o, component, (next) => {
              const copy = [...(currentValue(o) as readonly number[])] as [number, number, number];
              copy[i] = next;
              setOption(o, copy);
            }),
          ),
        );
      } else {
        const range = h("input", "min-w-0 flex-1 accent-accent", null, {
          type: "range",
          min: String(o.min ?? 0),
          max: String(o.max ?? 1),
          step: String(o.step ?? 0.01),
          "aria-label": `${o.label} slider`,
        });
        range.value = String(value);
        const number = numberInput(o, value as number, (next) => {
          range.value = String(next);
          setOption(o, next);
        });
        range.oninput = () => {
          number.value = range.value;
          setOption(o, Number(range.value));
        };
        control = h("div", "flex items-center gap-2", [range, number]);
      }
      optionRows.append(h("div", "grid gap-1", [head, control]));
    }
  };
  const presetSelect = h(
    "select",
    "field w-full",
    Object.keys(CLOTH_PRESETS).map((name) => new Option(name, name)),
    { "aria-label": "Preset" },
  );
  const applyPreset = (name: string) => {
    options = { ...(CLOTH_PRESETS[name] ?? {}) };
    renderOptions();
    push();
  };
  presetSelect.onchange = () => applyPreset(presetSelect.value);
  const resetButton = h("button", "btn", "Reset to defaults", { type: "button" });
  resetButton.onclick = () => {
    presetSelect.value = "Engine default";
    applyPreset("Engine default");
  };

  // ── export ──
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      say(`Copied ${what}`, "ok");
    } catch {
      // A frame without clipboard permission: fall back to a selection the user can copy.
      const area = h("textarea", "", text);
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      say(`Copied ${what}`, "ok");
    }
  };
  const button = (label: string, onClick: () => void) => {
    const b = h("button", "btn", label, { type: "button" });
    b.onclick = onClick;
    return b;
  };
  const download = () => {
    const link = h("a", "", null, {
      href: URL.createObjectURL(new Blob([clothExportJson(state())], { type: "application/json" })),
      download: `${(mesh?.name ?? "cloth").replace(/\W+/gu, "-")}.tn-cloth.json`,
    });
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // ── layout ──
  const section = (title: string, ...content: (Node | string)[]) =>
    h("section", "grid gap-2 border-b border-line-soft p-4", [
      h("h2", "eyebrow", title),
      ...content,
    ]);
  const clipRow = h("div", "flex items-center gap-2");
  const playButton = h("button", "btn", "Pause", { type: "button" });
  playButton.onclick = () => {
    playing = !playing;
    playButton.textContent = playing ? "Pause" : "Play";
    push();
  };
  const slider = (
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    onChange: (v: number) => void,
  ) => {
    const range = h("input", "min-w-0 flex-1 accent-accent", null, {
      type: "range",
      min: String(min),
      max: String(max),
      step: String(step),
      "aria-label": label,
    });
    range.value = String(value);
    const out = h("span", "w-12 text-right font-mono text-muted", String(value));
    range.oninput = () => {
      out.textContent = range.value;
      onChange(Number(range.value));
    };
    return h("label", "flex items-center gap-2", [
      h("span", "w-28 shrink-0 text-muted", label),
      range,
      out,
    ]);
  };
  const siblings = h("input", "accent-accent", null, {
    type: "checkbox",
    "aria-label": "Hide meshes on the cloth bones",
  });
  siblings.checked = true;
  siblings.onchange = () => {
    hideSiblings = siblings.checked;
    push();
  };
  clipRow.append(clipSelect, playButton);
  clipSelect.onchange = () => {
    clip = clipSelect.value;
    push();
  };
  modelSelect.onchange = () => loadModel(modelSelect.value);
  meshSelect.onchange = () => pickMesh(meshSelect.value);
  boneFilter.oninput = renderBones;

  const side = h(
    "div",
    "flex min-h-0 w-[380px] shrink-0 flex-col overflow-y-auto border-r border-line bg-sidebar max-md:w-[300px]",
    [
      section("Model", modelSelect, meshSelect),
      section(
        "Cloth bones",
        h(
          "p",
          "text-muted",
          "A vertex with no weight on a ticked bone follows the skin; the rest simulates.",
        ),
        boneFilter,
        boneList,
        h("div", "flex items-center gap-2", [
          boneCount,
          h("span", "flex-1"),
          button("None", () => {
            ticked = new Set();
            renderBones();
            pushSoon();
          }),
          button("By name", () => {
            ticked = new Set(defaultClothBones(mesh?.bones ?? []));
            renderBones();
            pushSoon();
          }),
        ]),
        h("label", "flex items-center gap-2 text-muted", [
          siblings,
          "Hide other meshes on these bones (an outline shell)",
        ]),
      ),
      section(
        "Animation",
        clipRow,
        slider("Playback speed", 0, 2, 0.05, 1, (v) => {
          speed = v;
          push();
        }),
        slider("Move body (m/s)", 0, 8, 0.05, 0, (v) => {
          moveSpeed = v;
          push();
        }),
      ),
      section("Tweaks", presetSelect, resetButton, optionRows),
      section(
        "Export",
        h("div", "flex flex-wrap gap-2", [
          button("Copy settings", () => void copy(clothExportJson(state()), "the settings JSON")),
          button("Download .json", download),
          button(
            "Copy Blender script",
            () => void copy(blenderScript(state()), "the Blender script"),
          ),
        ]),
        h(
          "p",
          "text-muted",
          "Paste the JSON to an agent, or run the script in Blender and export glTF with Custom Properties on: new SoftBody3D(mesh) reads it from mesh.userData.tn_cloth.",
        ),
      ),
    ],
  );
  root.className = `${root.className} flex min-h-0 flex-col`;
  root.append(
    header("Cloth", "Engine cloth on any rigged model, with the body really moving.", [status]),
    h("div", "flex min-h-0 flex-1", [side, h("div", "relative min-w-0 flex-1", [frame, stats])]),
  );
  renderOptions();

  getJson<IAssetCatalog>(`${library}catalog`)
    .then((catalog) => {
      models = catalog.elements.filter(
        (e) => e.kind === "model" && e.animated === true && e.source === "project",
      );
      modelSelect.replaceChildren(
        ...models.map((m) => new Option(m.path ?? m.name, m.path ?? m.id)),
      );
      if (models.length === 0) say("No rigged model in this project's assets", "warn");
      else if (ready && !model) {
        modelSelect.value = models[0]?.path ?? models[0]?.id ?? "";
        loadModel(modelSelect.value);
      }
    })
    .catch((error: Error) => say(error.message, "bad"));
}
