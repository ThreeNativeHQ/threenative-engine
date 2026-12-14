import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRLightsPunctual } from "@gltf-transform/extensions";
import {
  BoxGeometry,
  type BufferGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";

/**
 * A static room for lightmap backend parity and timing: a subdivided floor, two walls, a ring of
 * torus knots (one with a non-uniform, mirrored transform) and spheres, lit by a sun, a point light
 * and a spot light. `detail` scales the triangle count.
 */
function addMesh(
  document: Document,
  name: string,
  geometry: BufferGeometry,
  transform: {
    readonly rotation?: readonly [number, number, number, number];
    readonly scale?: readonly [number, number, number];
    readonly translation: readonly [number, number, number];
  },
) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer("room");
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  const index = geometry.getIndex();
  if (index === null) throw new Error(`${name} is not indexed`);
  const primitive = document
    .createPrimitive()
    .setAttribute(
      "POSITION",
      document
        .createAccessor(`${name}-position`)
        .setType("VEC3")
        .setArray(new Float32Array(position.array))
        .setBuffer(buffer),
    )
    .setAttribute(
      "NORMAL",
      document
        .createAccessor(`${name}-normal`)
        .setType("VEC3")
        .setArray(new Float32Array(normal.array))
        .setBuffer(buffer),
    )
    .setAttribute(
      "TEXCOORD_0",
      document
        .createAccessor(`${name}-uv`)
        .setType("VEC2")
        .setArray(new Float32Array(uv.array))
        .setBuffer(buffer),
    )
    .setIndices(
      document
        .createAccessor(`${name}-index`)
        .setType("SCALAR")
        .setArray(new Uint16Array(index.array))
        .setBuffer(buffer),
    )
    .setMaterial(
      // Non-metallic and coloured, so bounce light carries a visible tint: red walls, grey floor,
      // pale knots and spheres. glTF's default material is fully metallic and reflects no diffuse.
      document
        .createMaterial(name)
        .setMetallicFactor(0)
        .setBaseColorFactor(
          name.startsWith("wall")
            ? [0.8, 0.25, 0.2, 1]
            : name === "floor"
              ? [0.6, 0.6, 0.6, 1]
              : [0.85, 0.8, 0.7, 1],
        ),
    );
  const node = document
    .createNode(name)
    .setMesh(document.createMesh(name).addPrimitive(primitive))
    .setTranslation([...transform.translation]);
  if (transform.rotation !== undefined) node.setRotation([...transform.rotation]);
  if (transform.scale !== undefined) node.setScale([...transform.scale]);
  geometry.dispose();
  return node;
}

export function lightmapRoomDocument(detail = 1): Document {
  const document = new Document();
  const scene = document.createScene("room");
  const segments = Math.max(2, Math.round(24 * detail));
  scene.addChild(
    addMesh(document, "floor", new PlaneGeometry(20, 20, segments, segments), {
      rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
      translation: [0, 0, 0],
    }),
  );
  scene.addChild(
    addMesh(document, "wall-north", new BoxGeometry(20, 6, 0.5, segments, 4, 1), {
      translation: [0, 3, -10],
    }),
  );
  scene.addChild(
    addMesh(document, "wall-east", new BoxGeometry(0.5, 6, 20, 1, 4, segments), {
      translation: [10, 3, 0],
    }),
  );
  const knots = 4;
  for (let item = 0; item < knots; item += 1) {
    const angle = (item / knots) * Math.PI * 2;
    scene.addChild(
      addMesh(
        document,
        `knot-${String(item)}`,
        new TorusKnotGeometry(1, 0.3, Math.round(64 * detail), Math.max(3, Math.round(8 * detail))),
        {
          translation: [Math.cos(angle) * 5, 2, Math.sin(angle) * 5],
          // The first knot is non-uniform and mirrored, so normals go through the cofactor path.
          ...(item === 0 ? { scale: [1.5, -0.75, 1] as const } : {}),
        },
      ),
    );
  }
  for (let item = 0; item < 3; item += 1) {
    scene.addChild(
      addMesh(
        document,
        `sphere-${String(item)}`,
        new SphereGeometry(
          0.8,
          Math.max(4, Math.round(24 * detail)),
          Math.max(3, Math.round(12 * detail)),
        ),
        { translation: [-4 + item * 4, 0.8, 2] },
      ),
    );
  }
  const lights = document.createExtension(KHRLightsPunctual);
  const sun = lights
    .createLight("sun")
    .setType("directional")
    .setColor([1, 0.95, 0.85])
    .setIntensity(0.8);
  // Rotate the sun's -Z down and across the room.
  scene.addChild(
    document
      .createNode("sun")
      .setRotation([-0.3535534, 0.3535534, 0.1464466, 0.8535534])
      .setExtension("KHR_lights_punctual", sun),
  );
  const lamp = lights
    .createLight("lamp")
    .setType("point")
    .setColor([1, 0.6, 0.3])
    .setIntensity(12)
    .setRange(14);
  scene.addChild(
    document.createNode("lamp").setTranslation([0, 4, 0]).setExtension("KHR_lights_punctual", lamp),
  );
  const spot = lights
    .createLight("spot")
    .setType("spot")
    .setColor([0.4, 0.6, 1])
    .setIntensity(30)
    .setInnerConeAngle(0.25)
    .setOuterConeAngle(0.6);
  scene.addChild(
    document
      .createNode("spot")
      .setTranslation([-6, 5, 6])
      .setRotation([-0.3826834, 0, 0, 0.9238795])
      .setExtension("KHR_lights_punctual", spot),
  );
  return document;
}

export async function lightmapRoomGlb(detail = 1): Promise<Buffer> {
  return Buffer.from(
    await new NodeIO().registerExtensions(ALL_EXTENSIONS).writeBinary(lightmapRoomDocument(detail)),
  );
}
