// `TN_animation_acl`: a clip's transform keys as one block compressed by the Animation Compression
// Library (PRD-1048). The root lists the nodes of each rig, and an animation names its rig and its
// buffer view: the ACL bytes, then one byte a node with bit 0, 1 and 2 set where the clip drives its
// rotation, translation and scale. Channels the block does not hold stay ordinary channels beside it.
//
// The extension is required, because a loader without it would show the rig standing still. The cook
// writes it only for a target that decodes it (`runtimeDecoders.acl`).

import {
  type Animation,
  Extension,
  ExtensionProperty,
  GLB_BUFFER,
  type IProperty,
  type Node,
  type Nullable,
  PropertyType,
  type ReaderContext,
  RefList,
  type WriterContext,
} from "@gltf-transform/core";

export const TN_ANIMATION_ACL = "TN_animation_acl";

interface IPackedAnimationProperties extends IProperty {
  data: Uint8Array;
  nodes: RefList<Node>;
}

export class PackedAnimation extends ExtensionProperty<IPackedAnimationProperties> {
  static override EXTENSION_NAME: typeof TN_ANIMATION_ACL = TN_ANIMATION_ACL;
  declare extensionName: typeof TN_ANIMATION_ACL;
  declare parentTypes: [PropertyType.ANIMATION];
  declare propertyType: "PackedAnimation";

  protected init(): void {
    this.extensionName = TN_ANIMATION_ACL;
    this.propertyType = "PackedAnimation";
    this.parentTypes = [PropertyType.ANIMATION];
  }

  protected override getDefaults(): Nullable<IPackedAnimationProperties> {
    return Object.assign(super.getDefaults() as IProperty, {
      data: new Uint8Array(),
      nodes: new RefList<Node>(),
    });
  }

  /** The buffer view's bytes: the ACL block, then a byte a node. */
  getData(): Uint8Array {
    return this.get("data");
  }

  setData(data: Uint8Array): this {
    return this.set("data", data);
  }

  listNodes(): Node[] {
    return this.listRefs("nodes");
  }

  addNode(node: Node): this {
    return this.addRef("nodes", node);
  }
}

interface IPackedAnimationDef {
  readonly bufferView: number;
  readonly rig: number;
}

export interface IRigsDef {
  readonly rigs: { readonly nodes: readonly number[] }[];
}

export function packedAnimationOf(animation: Animation): PackedAnimation | null {
  return animation.getExtension<PackedAnimation>(TN_ANIMATION_ACL);
}

export class TNAnimationAcl extends Extension {
  static override EXTENSION_NAME: typeof TN_ANIMATION_ACL = TN_ANIMATION_ACL;
  override readonly extensionName = TN_ANIMATION_ACL;
  override readonly prewriteTypes = [PropertyType.BUFFER];

  createPackedAnimation(): PackedAnimation {
    return new PackedAnimation(this.document.getGraph());
  }

  read(context: ReaderContext): this {
    const { json, resources } = context.jsonDoc;
    const rigs = (json.extensions?.[TN_ANIMATION_ACL] as IRigsDef | undefined)?.rigs;
    for (const [index, animationDef] of (json.animations ?? []).entries()) {
      const def = animationDef.extensions?.[TN_ANIMATION_ACL] as IPackedAnimationDef | undefined;
      if (def === undefined) continue;
      const view = json.bufferViews?.[def.bufferView];
      const nodes = rigs?.[def.rig]?.nodes.map((node) => context.nodes[node]);
      const uri = view === undefined ? undefined : json.buffers?.[view.buffer]?.uri;
      const bytes = resources[uri ?? GLB_BUFFER];
      if (view === undefined || bytes === undefined || !nodes?.every((node) => node !== undefined))
        throw new Error(`TN_ASSETS_ANIMATION_ACL: animation ${String(index)} names missing data.`);
      const offset = view.byteOffset ?? 0;
      const packed = this.createPackedAnimation().setData(
        bytes.slice(offset, offset + view.byteLength),
      );
      for (const node of nodes) packed.addNode(node);
      context.animations[index]?.setExtension(TN_ANIMATION_ACL, packed);
    }
    this.setRequired(true);
    return this;
  }

  override prewrite(context: WriterContext): this {
    const root = this.document.getRoot();
    const buffer = root.listBuffers()[0] ?? this.document.createBuffer();
    const views = context.otherBufferViews.get(buffer) ?? [];
    for (const animation of root.listAnimations()) {
      const packed = packedAnimationOf(animation);
      if (packed !== null) views.push(packed.getData());
    }
    context.otherBufferViews.set(buffer, views);
    return this;
  }

  write(context: WriterContext): this {
    const { json } = context.jsonDoc;
    const rigs: IRigsDef["rigs"] = [];
    const known = new Map<string, number>();
    for (const animation of this.document.getRoot().listAnimations()) {
      const packed = packedAnimationOf(animation);
      if (packed === null) continue;
      const nodes = packed.listNodes().map((node) => context.nodeIndexMap.get(node) as number);
      const name = nodes.join();
      const rig = known.get(name) ?? rigs.push({ nodes }) - 1;
      known.set(name, rig);
      const def = json.animations?.[context.animationIndexMap.get(animation) as number];
      const bufferView = context.otherBufferViewsIndexMap.get(packed.getData());
      if (def === undefined || bufferView === undefined)
        throw new Error(
          `TN_ASSETS_ANIMATION_ACL: '${animation.getName()}' has no place in the file.`,
        );
      def.extensions = {
        ...def.extensions,
        [TN_ANIMATION_ACL]: { bufferView, rig } satisfies IPackedAnimationDef,
      };
    }
    json.extensions = { ...json.extensions, [TN_ANIMATION_ACL]: { rigs } satisfies IRigsDef };
    return this;
  }
}
