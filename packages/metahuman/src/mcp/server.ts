import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { checkMesh } from "../conform/surface.js";
import { bakeSpeechToFace } from "../rig/motion/voice.js";
import { studioCrops } from "../studio/view.js";
import { type ICalibratorView, startCalibratorView } from "./calibrator-view.js";
import { capture, captureAngles, exportGlb, measure } from "./mesh-output.js";
import { CharacterSession, color, id, layerInput, meshInput, projectName } from "./session.js";

const guide = `Open a version 1 indexed character recipe in this workspace. Inspect the active character
before editing. Use list_controls to get the current value, bounds, and unit. Send one small
set_controls batch with each last value as expected. Re-read after a conflict.
Use capture for a flat-color PNG preview or measurements for model-space dimensions in metres.
Review the fit error before applying a preview. Save a copy with project_save and export a
static GLB only when requested. The workspace accepts .tnchar and .humanoit JSON recipes.`;

export function createCharacterServer(root: string) {
  const session = new CharacterSession(root);
  const server = new McpServer(
    { name: "threenative-character", version: "1.0.0" },
    { instructions: guide },
  );
  server.registerResource(
    "guide",
    "character://guide",
    { mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: guide }],
    }),
  );

  const register = <Schema extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: z.ZodObject<Schema>,
    run: (
      input: z.output<z.ZodObject<Schema>>,
    ) => Record<string, unknown> | Promise<Record<string, unknown>>,
  ) => {
    server.registerTool(`character_${name}`, { description, inputSchema }, async (input) => {
      try {
        const result = await run(inputSchema.parse(input));
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        };
      }
    });
  };

  const empty = z.strictObject({});
  let view: Promise<ICalibratorView> | undefined;
  register(
    "open_view",
    "Open the read-only calibrator page (rulers, tapes, outline gaps, conform landmarks) for this session.",
    empty,
    async () => {
      if (!session.current) throw new Error("Open a .tnchar or .humanoit recipe first");
      view ??= startCalibratorView(session, { unref: true }).catch((error: unknown) => {
        view = undefined;
        throw error;
      });
      return { url: (await view).url };
    },
  );
  const offset = z.int().nonnegative().default(0);
  register(
    "inspect",
    "Inspect the active project, focus panel, hair and garment colors.",
    empty,
    () => ({
      project: session.current,
      panel: session.panel,
      hairColor: session.current ? (session.recipe.hair?.color ?? null) : null,
      garments: session.current
        ? session.recipe.garments.map(({ id, color }) => ({ id, color }))
        : [],
    }),
  );
  register(
    "open_panel",
    "Set the headless workspace focus.",
    z.strictObject({ panel: z.enum(["Body", "Hair", "Clothing"]) }),
    ({ panel }) => {
      session.panel = panel;
      return { panel };
    },
  );
  register(
    "list_controls",
    "Find controls by ID, label or group with current values and bounds.",
    z.strictObject({
      query: z.string().max(100).optional(),
      ids: z.array(id).max(128).optional(),
      offset,
      limit: z.int().min(1).max(128).default(50),
    }),
    ({ query, ids, offset, limit }) => {
      const needle = (query ?? "").toLowerCase();
      const controls = session.recipe.controls.filter(
        (control) =>
          (!ids || ids.includes(control.id)) &&
          [control.id, control.label, control.group].some((text) =>
            text?.toLowerCase().includes(needle),
          ),
      );
      return {
        total: controls.length,
        offset,
        controls: controls.slice(offset, offset + limit).map(({ delta: _, ...control }) => control),
      };
    },
  );
  register(
    "set_controls",
    "Atomically set up to 128 controls using last-read expected values.",
    z.strictObject({
      changes: z
        .array(z.strictObject({ id, value: z.number(), expected: z.number().optional() }))
        .min(1)
        .max(128),
    }),
    ({ changes }) => session.change(changes),
  );
  register("measurements", "Measure posed height, width and depth in metres.", empty, () =>
    measure(session),
  );
  register(
    "fit_mesh",
    "Preview a registered, same-topology indexed scan in metres.",
    z.strictObject({ scan: meshInput }),
    ({ scan }) => session.fit(scan),
  );
  register(
    "apply_fit",
    "Apply the latest fit preview if controls are unchanged.",
    z.strictObject({ fitId: z.uuidv4() }),
    ({ fitId }) => session.applyFit(fitId),
  );
  register(
    "project_list",
    "List recipes in the workspace.",
    z.strictObject({ offset }),
    ({ offset }) => session.list(offset),
  );
  register(
    "project_open",
    "Open a version 1 .tnchar or .humanoit JSON recipe.",
    z.strictObject({ name: projectName }),
    ({ name }) => session.open(name),
  );
  register(
    "project_save",
    "Save the current recipe or create a new named copy.",
    z.strictObject({ name: projectName.optional() }),
    ({ name }) => session.save(name),
  );
  register(
    "export",
    "Export the posed mesh and attached layers into a new static GLB.",
    z.strictObject({
      name: z.string().regex(/^[a-zA-Z0-9_-]{1,80}\.glb$/u),
    }),
    ({ name }) => {
      const bytes = exportGlb(session);
      session.write(name, bytes);
      return { file: name, bytes: bytes.length };
    },
  );
  const addLayer = (layer: z.output<typeof layerInput>) =>
    checkMesh({
      positions: Float32Array.from(layer.mesh.positions),
      triangles: Uint32Array.from(layer.mesh.triangles),
    });
  register(
    "dress",
    "Apply an indexed, prefit garment mesh in model space.",
    layerInput.extend({ id }),
    (layer) => {
      const { garments } = session.recipe;
      addLayer(layer);
      const index = garments.findIndex(({ id }) => id === layer.id);
      if (index >= 0) garments[index] = layer;
      else {
        if (garments.length >= 32) throw new Error("Garment limit reached");
        garments.push(layer);
      }
      return { id: layer.id };
    },
  );
  register("groom", "Apply an indexed, prefit hair mesh in model space.", layerInput, (layer) => {
    addLayer(layer);
    session.recipe.hair = layer;
    return { color: layer.color };
  });
  register(
    "set_hair_color",
    "Tint the active hair mesh.",
    z.strictObject({ color }),
    ({ color }) => {
      const hair = session.recipe.hair;
      if (!hair) throw new Error("No hair mesh applied");
      hair.color = color;
      return { color };
    },
  );
  register(
    "set_garment_color",
    "Tint the named garment.",
    z.strictObject({ id, color }),
    ({ id, color }) => {
      const garment = session.recipe.garments.find((garment) => garment.id === id);
      if (!garment) throw new Error(`No garment with ID ${id}`);
      garment.color = color;
      return { id, color };
    },
  );
  register(
    "bake_speech",
    "Bake normalized mono 16 kHz PCM into a new UHV1 facial motion track.",
    z.strictObject({
      name: z.string().regex(/^[a-zA-Z0-9_-]{1,80}\.uhv1$/u),
      pcm: z.array(z.number().min(-1).max(1)).min(320).max(320_000),
    }),
    async ({ name, pcm }) => {
      const track = await bakeSpeechToFace(Float32Array.from(pcm));
      session.write(name, track);
      return { file: name, bytes: track.length };
    },
  );
  const size = z.int().min(64).max(2048).default(1024);
  const captureInput = z.strictObject({
    width: size,
    height: size,
    angle: z.enum(captureAngles).default("front"),
    focus: z.enum(studioCrops).default("full"),
    side: z.enum(["left", "right", "both"]).default("both"),
  });
  server.registerTool(
    "character_capture",
    {
      description: "Capture a flat-color pose preview as an offscreen PNG.",
      inputSchema: captureInput,
    },
    async (input) => {
      try {
        const args = captureInput.parse(input);
        const bytes = capture(session, args.width, args.height, args.angle, args.focus, args.side);
        return {
          content: [
            { type: "image", mimeType: "image/png", data: Buffer.from(bytes).toString("base64") },
          ],
          structuredContent: args,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
        };
      }
    },
  );
  return server;
}
