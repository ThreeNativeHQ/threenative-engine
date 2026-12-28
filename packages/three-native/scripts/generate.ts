/**
 * Generates the public TypeScript declarations and the C binding ABI header from the catalog.
 *
 * Generation adapts names and shapes. It implements no algorithm and reads no reference
 * declaration: `api/catalog.json` is the contract, and everything below is spelling.
 *
 *   pnpm --filter @threenative/three-native generate
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  type CatalogEntry,
  type ICatalog,
  type ICatalogClassEntry,
  type ICatalogField,
  type ICatalogMethod,
  type ICatalogParameter,
  TN_CAPABILITY_DIGEST_PREFIX,
  capabilityDigest,
  loadCatalog,
  supportedNativeSymbols,
} from "../src/catalog.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const DECLARATIONS = path.join(ROOT, "packages", "three-native", "generated", "three.d.ts");
const HEADER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "include",
  "threenative",
  "abi",
  "tn_abi.h",
);

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;
const RESERVED = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
]);

/** A member named `static` or `default` is legal as a property only when quoted. */
function memberName(name: string): string {
  return IDENTIFIER.test(name) && !RESERVED.has(name) ? name : JSON.stringify(name);
}

function isPublished(entry: CatalogEntry): boolean {
  return entry.status.kind !== "unsupported";
}

function parameter(parameter: ICatalogParameter): string {
  const prefix = parameter.rest === true ? "..." : "";
  const suffix = parameter.optional ? "?" : "";
  return `${prefix}${memberName(parameter.name)}${suffix}: ${parameter.type}`;
}

function fieldLine(field: ICatalogField): string {
  if (field.writeOnly) return `set ${memberName(field.name)}(value: ${field.type});`;
  return `${field.mutable ? "" : "readonly "}${memberName(field.name)}: ${field.type};`;
}

function statusLabel(entry: CatalogEntry): string {
  if (entry.status.kind === "partial") return `partial (${entry.status.gaps.join(", ")})`;
  if (entry.status.kind === "unsupported") return `unsupported (${entry.status.diagnostic})`;
  return "supported";
}

/** Callback parameters become a doc tag; the signature itself is the parameter's type. */
function callbackTag(method: ICatalogMethod): string {
  const callbacks = (method.overloads[0]?.parameters ?? [])
    .filter((parameter) => parameter.callback !== undefined)
    .map((parameter) => `${parameter.name}: ${parameter.callback}`);
  return callbacks.length === 0 ? "" : `/** callback ${callbacks.join(", ")} */\n`;
}

function classDeclaration(entry: ICatalogClassEntry): string[] {
  const body: string[] = [`constructor(${entry.constructor.map(parameter).join(", ")});`];
  if (entry.name === "SphericalHarmonics3")
    body.push("static getBasisAt(normal: Vector3, shBasis: number[]): void;");
  if (entry.name === "LightProbe")
    body.push("readonly isLightProbe: true;", "readonly isLight: true;");
  for (const field of entry.fields) {
    if (field.status?.kind === "unsupported") continue;
    body.push(fieldLine(field));
  }
  for (const method of entry.methods) {
    if (method.status?.kind === "unsupported") continue;
    body.push(
      `  ${callbackTag(method)}`.trimEnd(),
      ...method.overloads.map(
        (overload) =>
          `  ${memberName(method.name)}(${overload.parameters.map(parameter).join(", ")}): ${overload.returns};`,
      ),
    );
  }
  return [
    `export declare class ${entry.name}${entry.extends === null ? "" : ` extends ${entry.extends}`} {`,
    ...body,
    "}",
  ];
}

function declaration(entry: CatalogEntry): string[] {
  const lines = [`/** Catalog ${statusLabel(entry)}: ${entry.source}/${entry.name}. */`];
  if (entry.status.kind === "unsupported")
    return [
      ...lines,
      `export declare const ${entry.name}: IUnsupportedCatalogSymbol<"${entry.name}">;`,
    ];
  if (entry.kind === "constant")
    return [...lines, `export declare const ${entry.name}: ${entry.value};`];
  if (entry.kind === "enum")
    return [
      ...lines,
      `export declare const ${entry.name} = {`,
      ...entry.values.map((value) => `  ${memberName(value.name)}: ${value.value},`),
      "} as const;",
      `export type ${entry.name} = (typeof ${entry.name})[keyof typeof ${entry.name}];`,
    ];
  if (entry.kind === "type") return [...lines, `export type ${entry.name} = ${entry.type};`];
  if (entry.kind === "function")
    return [
      ...lines,
      `export declare function ${entry.name}(${(entry.parameters ?? []).map(parameter).join(", ")}): ${entry.returns ?? "void"};`,
    ];
  return [...lines, ...classDeclaration(entry)];
}

function declarations(catalog: ICatalog): string {
  return [
    "// Generated by @threenative/three-native from api/catalog.json. Do not edit.",
    "// An unsupported entry is a compile-time trap carrying its diagnostic code.",
    "",
    "export interface IUnsupportedCatalogSymbol<Name extends string> {",
    "  readonly unsupported: Name;",
    "  new (...arguments_: never[]): never;",
    "}",
    "",
    ...catalog.entries.filter(isPublished).flatMap((entry) => [...declaration(entry), ""]),
  ].join("\n");
}

/**
 * Status codes. The number is the wire contract: a module compiled against TN_ERROR_STALE_HANDLE 3u
 * keeps meaning it, so a new code appends and no value is renumbered or reused.
 */
const STATUS_CODES: readonly (readonly [name: string, value: number, doc: string])[] = [
  ["TN_OK", 0, "The call succeeded and carries no diagnostic."],
  ["TN_ERROR_INVALID_ARGUMENT", 1, "A descriptor, length, stride or scalar type was not usable."],
  ["TN_ERROR_INVALID_HANDLE", 2, "The handle's type, context or generation did not resolve."],
  ["TN_ERROR_STALE_HANDLE", 3, "The slot was reclaimed and its generation no longer matches."],
  ["TN_ERROR_WRONG_TYPE", 4, "The handle resolved to a different catalog type."],
  ["TN_ERROR_OUT_OF_MEMORY", 5, "The engine could not satisfy the request."],
  [
    "TN_ERROR_UNSUPPORTED",
    6,
    "The catalog marks this operation unsupported; see its diagnostic code.",
  ],
  [
    "TN_ERROR_VERSION_MISMATCH",
    7,
    "A version number or the capability digest is not the engine's own.",
  ],
  ["TN_ERROR_INVALID_STATE", 8, "The object is not in a state where the call is defined."],
  ["TN_ERROR_BUFFER_NOT_READY", 9, "The buffer is still owned by the engine for this submission."],
];

/** Scalar types, buffer owners and mutability. Also `uint32_t` typedefs, never C enums. */
const SCALAR_TYPES: readonly (readonly [name: string, value: number, doc: string])[] = [
  ["TN_SCALAR_F32", 0, "IEEE-754 binary32."],
  ["TN_SCALAR_I32", 1, "Signed 32-bit integer."],
  ["TN_SCALAR_U32", 2, "Unsigned 32-bit integer."],
  ["TN_SCALAR_U8", 3, "Unsigned 8-bit integer."],
  ["TN_SCALAR_U16", 4, "Unsigned 16-bit integer."],
  ["TN_SCALAR_I16", 5, "Signed 16-bit integer."],
];

const BUFFER_OWNERS: readonly (readonly [name: string, value: number, doc: string])[] = [
  ["TN_BUFFER_OWNER_ENGINE", 0, "The engine owns the storage for the lifetime of the lease."],
  [
    "TN_BUFFER_OWNER_CALLER",
    1,
    "The caller owns the storage and keeps it alive until the engine is done with it.",
  ],
];

const BUFFER_MUTABILITIES: readonly (readonly [name: string, value: number, doc: string])[] = [
  ["TN_BUFFER_READ_ONLY", 0, "The engine only reads through the descriptor."],
  ["TN_BUFFER_READ_WRITE", 1, "The engine writes through the descriptor."],
];

/** The named reasons a handshake fails, so a rejected module says which field disagreed. */
const VERSION_DIAGNOSTICS: readonly (readonly [name: string, value: number, doc: string])[] = [
  ["TN_DIAG_ENGINE_ABI_MISMATCH", 1001, "engine_abi differs from the engine's own."],
  ["TN_DIAG_CONTRACT_MISMATCH", 1002, "compatibility_contract differs from the engine's own."],
  ["TN_DIAG_SCENE_MISMATCH", 1003, "scene differs from the engine's own."],
  ["TN_DIAG_SHADER_PACKAGE_MISMATCH", 1004, "shader_package differs from the engine's own."],
  [
    "TN_DIAG_CAPABILITY_MISMATCH",
    1005,
    "capability_count or capability_digest differs from the engine's own.",
  ],
];

function codeBlock(codes: readonly (readonly [string, number, string])[]): string {
  return codes.map(([name, value, doc]) => `#define ${name} ${value}u /* ${doc} */`).join("\n");
}

function header(catalog: ICatalog): string {
  const { abi } = catalog;
  const digest = capabilityDigest(catalog);
  const supported = supportedNativeSymbols(catalog).length;
  return `/* Generated by @threenative/three-native from api/catalog.json. Do not edit.
 *
 * The binding boundary of the N03 catalog: fixed-width fields, opaque typed handles, explicit
 * buffer descriptors, callback-plus-context pairs, status codes and owned diagnostic strings. No
 * STL container and no C++ exception crosses it.
 *
 * Every code is a \`#define\` over a \`uint32_t\` typedef, never a C enum: an enum's width is the
 * compiler's choice, so its size would not be part of the contract. Values are never renumbered or
 * reused; new codes append. \`TN_STATIC_ASSERT\` is \`_Static_assert\` in C and \`static_assert\` in
 * C++, so every translation unit that includes this header checks the layout below.
 *
 * Reference: three ${catalog.reference.three}, ${catalog.reference.types},
 * patch ${catalog.reference.patch}.
 */

#ifndef THREENATIVE_ABI_TN_ABI_H
#define THREENATIVE_ABI_TN_ABI_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Linkage annotation; a single-translation-unit build needs none. */
#ifndef TN_EXPORT
#define TN_EXPORT
#endif

#ifdef __cplusplus
#define TN_STATIC_ASSERT(condition, message) static_assert(condition, message)
#else
#define TN_STATIC_ASSERT(condition, message) _Static_assert(condition, message)
#endif

#define TN_ENGINE_ABI_VERSION ${abi.engine}u
#define TN_COMPATIBILITY_CONTRACT_VERSION ${abi.compatibilityContract}u
#define TN_SCENE_VERSION ${abi.scene}u
#define TN_SHADER_PACKAGE_VERSION ${abi.shaderPackage}u

/* FNV-1a 64 over the UTF-8 bytes of the text "${TN_CAPABILITY_DIGEST_PREFIX}" followed by the names
 * of the catalog entries with status \`supported\`, sorted by code unit and joined with a single
 * newline, with no trailing newline. A module built against a different published surface hashes
 * differently, which is what TN_DIAG_CAPABILITY_MISMATCH reports. */
#define TN_CAPABILITY_DIGEST 0x${digest.toString(16)}ull
#define TN_CAPABILITY_COUNT ${supported}u

typedef uint32_t tn_status_t;

${codeBlock(STATUS_CODES)}

/* The named reasons a version handshake failed, carried in tn_diagnostic_t::code while the status
 * stays TN_ERROR_VERSION_MISMATCH. New codes append. */
${codeBlock(VERSION_DIAGNOSTICS)}

/* An opaque typed handle. \`context\` separates independent handle tables and \`generation\` catches a
 * reclaimed slot, so a stale handle returns a status code instead of aliasing live state. */
typedef struct tn_handle {
  uint16_t type;
  uint16_t context;
  uint32_t index;
  uint32_t generation;
} tn_handle_t;

TN_STATIC_ASSERT(sizeof(tn_handle_t) == 12, "tn_handle_t must stay 12 bytes: 2 + 2 + 4 + 4.");
TN_STATIC_ASSERT(offsetof(tn_handle_t, type) == 0 && offsetof(tn_handle_t, context) == 2 &&
                     offsetof(tn_handle_t, index) == 4 && offsetof(tn_handle_t, generation) == 8,
                 "tn_handle_t must keep this field order and no padding holes.");

/* A diagnostic the caller owns: release it with tn_diagnostic_release, never with free(). Pass a
 * zeroed struct the first time; every call that takes one releases the message it held before
 * writing, so one diagnostic can be reused across calls without leaking. */
typedef struct tn_diagnostic {
  char *message;
  uint32_t code;
} tn_diagnostic_t;

typedef uint32_t tn_scalar_type_t;

${codeBlock(SCALAR_TYPES)}

typedef uint32_t tn_buffer_owner_t;

${codeBlock(BUFFER_OWNERS)}

typedef uint32_t tn_buffer_mutability_t;

${codeBlock(BUFFER_MUTABILITIES)}

/* Every buffer crossing the ABI states its owner, length, stride, scalar type and mutability.
 * Ownership and lease rules are PRD-504; \`length\` counts elements, never bytes. */
typedef struct tn_buffer_desc {
  void *data;
  uint64_t length;
  uint64_t stride;
  tn_scalar_type_t scalar_type;
  tn_buffer_owner_t owner;
  tn_buffer_mutability_t mutability;
  /* Bumped by the engine on every write, so a retained view can prove it is current. */
  uint32_t version;
} tn_buffer_desc_t;

TN_STATIC_ASSERT(sizeof(tn_buffer_desc_t) == 40,
                 "tn_buffer_desc_t must stay 40 bytes: 8 + 8 + 8 + 4 + 4 + 4 + 4.");
TN_STATIC_ASSERT(offsetof(tn_buffer_desc_t, data) == 0 && offsetof(tn_buffer_desc_t, length) == 8 &&
                     offsetof(tn_buffer_desc_t, stride) == 16 &&
                     offsetof(tn_buffer_desc_t, scalar_type) == 24 &&
                     offsetof(tn_buffer_desc_t, owner) == 28 &&
                     offsetof(tn_buffer_desc_t, mutability) == 32 &&
                     offsetof(tn_buffer_desc_t, version) == 36,
                 "tn_buffer_desc_t must keep this field order and no padding holes.");

/* A callback plus the context it runs with. The pair crosses as one value; a bare function pointer
 * would lose the wrapper that owns the capture. */
typedef void (*tn_callback_t)(void *context, const tn_diagnostic_t *diagnostic);

/* The 64-bit digest comes first so nothing precedes it, and \`reserved\` names the four tail bytes
 * the 8-byte alignment would otherwise insert: the struct has no implicit padding. */
typedef struct tn_version_info {
  uint64_t capability_digest;
  uint32_t engine_abi;
  uint32_t compatibility_contract;
  uint32_t scene;
  uint32_t shader_package;
  uint32_t capability_count;
  uint32_t reserved;
} tn_version_info_t;

TN_STATIC_ASSERT(sizeof(tn_version_info_t) == 32,
                 "tn_version_info_t must stay 32 bytes: 8 + 4 + 4 + 4 + 4 + 4 + 4.");
TN_STATIC_ASSERT(offsetof(tn_version_info_t, capability_digest) == 0 &&
                     offsetof(tn_version_info_t, engine_abi) == 8 &&
                     offsetof(tn_version_info_t, compatibility_contract) == 12 &&
                     offsetof(tn_version_info_t, scene) == 16 &&
                     offsetof(tn_version_info_t, shader_package) == 20 &&
                     offsetof(tn_version_info_t, capability_count) == 24 &&
                     offsetof(tn_version_info_t, reserved) == 28,
                 "tn_version_info_t must keep this field order and no padding holes.");

typedef struct tn_context tn_context_t;

/* The engine's own versions, capability count and capability digest. */
TN_EXPORT tn_version_info_t tn_engine_version(void);

/* Rejects a module built against a different engine ABI, compatibility contract, scene, shader
 * package or capability set before any game code runs. On mismatch it returns
 * TN_ERROR_VERSION_MISMATCH, fills \`engine\` when it is non-NULL, and sets \`diagnostic->code\` to the
 * first differing field in this order: TN_DIAG_ENGINE_ABI_MISMATCH, TN_DIAG_CONTRACT_MISMATCH,
 * TN_DIAG_SCENE_MISMATCH, TN_DIAG_SHADER_PACKAGE_MISMATCH, TN_DIAG_CAPABILITY_MISMATCH. */
TN_EXPORT tn_status_t tn_version_handshake(const tn_version_info_t *module,
                                           tn_version_info_t *engine,
                                           tn_diagnostic_t *diagnostic);

TN_EXPORT tn_status_t tn_context_create(tn_context_t **out_context, const tn_version_info_t *module,
                                        tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_context_destroy(tn_context_t *context, tn_diagnostic_t *diagnostic);

/* The handle type id of a catalog class name, or 0 when the catalog does not publish it. */
TN_EXPORT uint16_t tn_type_id(const char *name);
TN_EXPORT tn_status_t tn_object_create(tn_context_t *context, uint16_t type, tn_handle_t *out_object,
                                       tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_object_release(tn_handle_t object, tn_diagnostic_t *diagnostic);
/* For each of the count handles, how many references other engine objects hold to its object (a
 * parent, a material slot, a skeleton), 0 for an unknown handle: a language keeps its wrapper, and
 * the state on it, while the count is above zero. One call for a batch, so a safe point costs one
 * crossing. */
TN_EXPORT void tn_object_engine_references(const tn_handle_t *objects, uint32_t count, uint32_t *out_counts);
/* The low 32 bits of a counter that moves whenever the engine may have started or stopped holding an
 * object (a hierarchy change, a slot assignment, a release). While it stands still, no count above
 * changed, so a language that polled them can skip its settled wrappers (PRD-898 J5). */
TN_EXPORT uint32_t tn_ownership_epoch(void);
/* For each object that one engine object alone holds, that holder: its parent, or candidates[i] when that is the mesh
 * whose geometry or material it is, the mixer it is the root of, or the object it is a part of, as mesh.position is
 * (a zero handle names no candidate). A zero handle for any other object. A language keeps such a wrapper from the holder's wrapper and not as a root, so its collector
 * sees a ring that goes through the engine. */
TN_EXPORT void tn_object_sole_holders(const tn_handle_t *objects, const tn_handle_t *candidates, uint32_t count,
                                      tn_handle_t *out_holders);
/* The geometries and materials under a scene object that have a handle: what a clone or a copy of it shares and does
 * not name. Writes at most capacity of them and returns how many there are. */
TN_EXPORT uint32_t tn_object_drawn_under(tn_handle_t root, tn_handle_t *out_drawn, uint32_t capacity);

/* A value crossing the generic binding calls. One flat struct, no union: only the fields its
 * kind names are read. Strings and number arrays a call returns are owned by the context and stay
 * valid until that context's next call. */
#define TN_VALUE_NULL 0u
#define TN_VALUE_NUMBER 1u
#define TN_VALUE_BOOL 2u
#define TN_VALUE_STRING 3u
#define TN_VALUE_HANDLE 4u
#define TN_VALUE_NUMBERS 5u
#define TN_VALUE_ARRAY 6u
#define TN_VALUE_RECORD 7u
#define TN_VALUE_UNDEFINED 8u
/* A typed array as its own bytes: count elements of the type text names ("Float32Array", "Uint16Array"),
 * at bytes. A class whose constructor keeps them (BufferAttribute) copies them as they are. */
#define TN_VALUE_BYTES 9u
typedef struct tn_value {
  uint32_t kind;
  uint32_t boolean;
  double number;
  tn_handle_t handle;
  uint32_t reserved;
  const char *text;
  uint64_t count; /* bytes of text, or elements of numbers or bytes */
  /* ARRAY: count values; RECORD: count alternating string-key/value pairs. */
  union { const double *numbers; const struct tn_value *values; const void *bytes; };
} tn_value_t;

/* The generic binding calls over the engine's one registry: the same classes, methods and
 * properties the differential fixtures prove. Members are named as in three (applyMatrix4,
 * position.x, elements); an unregistered one returns TN_ERROR_UNSUPPORTED naming it. */
TN_EXPORT tn_status_t tn_construct(tn_context_t *context, const char *class_name, const tn_value_t *args,
                                   uint32_t arg_count, tn_handle_t *out_object, tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_invoke(tn_handle_t self, const char *method, const tn_value_t *args, uint32_t arg_count,
                                tn_value_t *result, tn_diagnostic_t *diagnostic);
/* \`object.updateMatrix()\` with no named lookup and no marshalled arguments: three's instancing idiom
 * recomposes a helper object once an instance a frame. Same result as tn_invoke(self, "updateMatrix");
 * an object whose class has no updateMatrix returns TN_ERROR_UNSUPPORTED. */
TN_EXPORT tn_status_t tn_update_matrix(tn_handle_t self, tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_get(tn_handle_t self, const char *path, tn_value_t *result, tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_set(tn_handle_t self, const char *path, const tn_value_t *value, tn_diagnostic_t *diagnostic);

/* Numbers are cache hints. The receiver and member name remain authoritative. */
TN_EXPORT tn_status_t tn_get_numbered(uint32_t number, tn_handle_t self, const char *path, tn_value_t *result, tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_set_numbered(uint32_t number, tn_handle_t self, const char *path, const tn_value_t *value, tn_diagnostic_t *diagnostic);
TN_EXPORT tn_status_t tn_invoke_numbered(uint32_t number, tn_handle_t self, const char *method, const tn_value_t *args, uint32_t arg_count,
                               tn_value_t *result, tn_diagnostic_t *diagnostic);

/* Borrowed writable Object3D fields on the engine thread, one claim per handle and field.
 * Repeated reads share it until tn_object_release or tn_context_destroy invalidates all views.
 * Doubles at stride 8: position xyz (24 bytes), rotation xyz + int32 order at byte 24
 * (28 bytes, XYZ YXZ ZXY ZYX YZX XZY = 0..5), quaternion xyzw (32 bytes).
 * Call tn_memory_changed after each orientation edit. NULL and zero bytes mean use named calls.
 * Transform pages are not indexed by handle, so no global column is currently available. */
#define TN_MEMORY_POSITION 0u
#define TN_MEMORY_ROTATION 1u
#define TN_MEMORY_QUATERNION 2u
TN_EXPORT const void *tn_column(uint32_t column, uint64_t *bytes);
TN_EXPORT const void *tn_memory(tn_handle_t self, uint32_t memory, uint64_t *bytes);
TN_EXPORT void tn_memory_changed(tn_handle_t self, uint32_t memory);
TN_EXPORT uint32_t tn_memory_claims(tn_context_t *context);


/* A callback a language sets on an object, which the engine runs at a defined point (PRD-531,
 * PRD-506). Today: \`onBeforeRender\`, run before the object is drawn with three's six arguments
 * (renderer, scene, camera, geometry, material, group); the renderer and the group are null, the
 * others are handles or null. \`invoke\` returns TN_OK, or writes a NUL-terminated message of at most
 * \`error_capacity\` bytes into \`error\` and returns another status when the callee threw: the engine
 * records it as a render diagnostic and goes on. \`release\` runs exactly once, when the engine drops
 * the pair: the callback is replaced, cleared with a null \`invoke\`, or its object is destroyed. */
typedef tn_status_t (*tn_object_callback_t)(void *context, const tn_value_t *args, uint32_t arg_count,
                                            char *error, uint32_t error_capacity);
typedef void (*tn_release_t)(void *context);
TN_EXPORT tn_status_t tn_set_callback(tn_handle_t self, const char *name, tn_object_callback_t invoke, void *context,
                                      tn_release_t release, tn_diagnostic_t *diagnostic);

/* Releases a diagnostic's owned string. Safe on a zeroed struct. */
TN_EXPORT void tn_diagnostic_release(tn_diagnostic_t *diagnostic);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* THREENATIVE_ABI_TN_ABI_H */
`;
}

const TYPE_TABLE = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "src",
  "engine",
  "abi",
  "catalog_types.inc",
);

const FRAME_FIELDS_SOURCE = path.join(
  ROOT,
  "packages",
  "three-native",
  "api",
  "web-frame-fields.json",
);
const FRAME_FIELDS_DECLARATIONS = path.join(
  ROOT,
  "packages",
  "three-native",
  "src",
  "generated",
  "web-frame-fields.ts",
);
const FRAME_FIELDS_HEADER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "src",
  "engine",
  "wasm",
  "web_frame_fields.h",
);

const FRAME_OPS_SOURCE = path.join(ROOT, "packages", "three-native", "api", "frame-ops.json");
const FRAME_OPS_HEADER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "src",
  "webgpu",
  "frame_ops.h",
);
const FRAME_OPS_RECORDER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "src",
  "runtime-scripts",
  "frame-op-stream.js",
);

const CONSOLE_MARKERS_SOURCE = path.join(
  ROOT,
  "packages",
  "three-native",
  "api",
  "console-markers.json",
);
const CONSOLE_MARKERS_HEADER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "include",
  "mystral",
  "console_markers.h",
);
/** One generated copy per TypeScript package: playtest cannot import core, and core cannot require playtest. */
const CONSOLE_MARKERS_DECLARATIONS = ["playtest", "core", "three-native"].map((name) =>
  path.join(ROOT, "packages", name, "src", "generated", "console-markers.ts"),
);

const NATIVE_CONFIG_KEYS_SOURCE = path.join(
  ROOT,
  "packages",
  "three-native",
  "api",
  "native-config-keys.json",
);
const NATIVE_CONFIG_KEYS_HEADER = path.join(
  ROOT,
  "packages",
  "runtime-native",
  "include",
  "mystral",
  "config_keys.h",
);

/**
 * The ABI's type ids: one per catalog class, 1-based in catalog order (0 means "not published").
 * Reordering or removing a class changes the ids, which is a compatibility-contract change.
 */
function typeTable(catalog: ICatalog): string {
  const classes = catalog.entries
    .filter((entry) => entry.kind === "class")
    .map((entry) => entry.name);
  // The canvas hosts shipped after SphericalHarmonics3 at ABI ids 166–168.
  // Keep their slots fixed when the registry publishes new engine classes.
  const hosts = catalog.hostClasses ?? [];
  if (hosts.length && classes[164] !== "SphericalHarmonics3") {
    throw new Error("ABI class order changed before the canvas host ids");
  }
  classes.splice(165, 0, ...hosts.slice(0, 3));
  classes.push(...hosts.slice(3));
  return [
    "// Generated by @threenative/three-native from api/catalog.json. Do not edit.",
    "// TN_CATALOG_TYPE(name, id): one per catalog class, 1-based in catalog order.",
    ...classes.map((name, index) => `TN_CATALOG_TYPE("${name}", ${index + 1})`),
    "",
  ].join("\n");
}

/** One `tnw_web_frame` field: the number the facade passes and the name both sides use. */
interface IWebFrameField {
  readonly id: number;
  readonly name: string;
}

const FIELD_NAME = /^[a-z][A-Za-z0-9]*$/u;

/**
 * The `tnw_web_frame` field table, validated: integer ids, unique names, ascending ids.
 *
 * The ids are an ABI. A facade built against another table reads one field's value as another's,
 * which shows up as a plausible number rather than as a failure, so this fails closed instead.
 */
function loadFrameFields(): readonly IWebFrameField[] {
  const raw = JSON.parse(readFileSync(FRAME_FIELDS_SOURCE, "utf8")) as {
    readonly version?: unknown;
    readonly fields?: unknown;
  };
  if (raw.version !== 1) throw new Error("TN_WEB_FRAME_FIELDS: version must be 1.");
  if (!Array.isArray(raw.fields)) throw new Error("TN_WEB_FRAME_FIELDS: fields must be an array.");
  const fields = raw.fields.map((entry: unknown, index: number) => {
    const field = entry as { readonly id?: unknown; readonly name?: unknown };
    if (typeof field.id !== "number" || !Number.isInteger(field.id))
      throw new Error(`TN_WEB_FRAME_FIELDS: field ${String(index)} has no integer id.`);
    if (typeof field.name !== "string" || !FIELD_NAME.test(field.name))
      throw new Error(`TN_WEB_FRAME_FIELDS: field id ${String(field.id)} has no camelCase name.`);
    return { id: field.id, name: field.name };
  });
  const ids = new Set<number>();
  const names = new Set<string>();
  for (const field of fields) {
    if (ids.has(field.id)) throw new Error(`TN_WEB_FRAME_FIELDS: id ${String(field.id)} twice.`);
    if (names.has(field.name)) throw new Error(`TN_WEB_FRAME_FIELDS: name ${field.name} twice.`);
    ids.add(field.id);
    names.add(field.name);
  }
  for (let index = 1; index < fields.length; index += 1) {
    const previous = fields[index - 1] as IWebFrameField;
    const current = fields[index] as IWebFrameField;
    if (current.id <= previous.id)
      throw new Error(
        `TN_WEB_FRAME_FIELDS: ${current.name} (${String(current.id)}) is not above ${previous.name} (${String(previous.id)}); the table is ordered, so a diff names the field that moved.`,
      );
  }
  return fields;
}

function screamingSnake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").toUpperCase();
}

function frameFieldsDeclarations(fields: readonly IWebFrameField[]): string {
  return [
    "// Generated by @threenative/three-native from api/web-frame-fields.json. Do not edit.",
    "//",
    "// The fields `tnw_web_frame` answers. Ids are frozen and append-only: a facade reads a number,",
    "// so a renumbered field is one value read as another.",
    "export const WEB_FRAME_FIELD = {",
    ...fields.map((field) => `  ${field.name}: ${String(field.id)},`),
    "} as const;",
    "",
    "export type WebFrameField = (typeof WEB_FRAME_FIELD)[keyof typeof WEB_FRAME_FIELD];",
    "",
  ].join("\n");
}

function frameFieldsHeader(fields: readonly IWebFrameField[]): string {
  return [
    "// Generated by @threenative/three-native from api/web-frame-fields.json. Do not edit.",
    "//",
    "// tnw_web_frame's field table. The switch in web_host.cpp names these, and an id that is not",
    "// here is refused loudly rather than answered with a zero.",
    "#pragma once",
    "",
    "enum TnWebFrameField : int {",
    ...fields.map(
      (field) => `    TN_WEB_FRAME_${screamingSnake(field.name)} = ${String(field.id)},`,
    ),
    "};",
    "",
    "/// Whether `field` is one this table answers. The host asks before it touches the renderer, so an",
    "/// id from another table is refused whether or not a frame has been drawn yet.",
    "constexpr bool tn_is_web_frame_field(int field) {",
    "    switch (field) {",
    ...fields.map(
      (field) => `        case TN_WEB_FRAME_${screamingSnake(field.name)}: return true;`,
    ),
    "        default: return false;",
    "    }",
    "}",
    "",
  ].join("\n");
}

/** One frame-op stream opcode: the id the recorder writes and the name both sides use. */
interface IFrameOp {
  readonly id: number;
  readonly name: string;
}

const FRAME_OP_NAME = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)?$/u;

/**
 * The frame-op table, validated: names unique, ids dense from 1 and ascending.
 *
 * The recorder writes the id and the host replays it, so a table where one side reads another id
 * replays one op as another. Dense ids keep the host's bounds check (`id < count`) honest, and
 * inserting an op in the middle shows as a renumber in the frozen pairs of the drift spec.
 */
function loadFrameOps(): readonly IFrameOp[] {
  const raw = JSON.parse(readFileSync(FRAME_OPS_SOURCE, "utf8")) as {
    readonly version?: unknown;
    readonly ops?: unknown;
  };
  if (raw.version !== 1) throw new Error("TN_FRAME_OPS: version must be 1.");
  if (!Array.isArray(raw.ops)) throw new Error("TN_FRAME_OPS: ops must be an array.");
  const names = new Set<string>();
  return raw.ops.map((entry: unknown, index: number) => {
    const op = entry as { readonly id?: unknown; readonly name?: unknown };
    if (op.id !== index + 1)
      throw new Error(
        `TN_FRAME_OPS: entry ${String(index)} must have id ${String(index + 1)}; ids are dense from 1 and append-only.`,
      );
    if (typeof op.name !== "string" || !FRAME_OP_NAME.test(op.name))
      throw new Error(`TN_FRAME_OPS: op id ${String(op.id)} has no dotted camelCase name.`);
    if (names.has(op.name)) throw new Error(`TN_FRAME_OPS: name ${op.name} twice.`);
    names.add(op.name);
    return { id: op.id, name: op.name };
  });
}

/** `render.setPipeline` becomes `RENDER_SET_PIPELINE`. */
function frameOpConstant(name: string): string {
  return screamingSnake(name.replace(".", "_"));
}

function frameOpsHeader(ops: readonly IFrameOp[]): string {
  return [
    "// Generated by @threenative/three-native from api/frame-ops.json. Do not edit.",
    "//",
    "// The opcodes of the frame-op stream. The recorder in runtime-scripts/frame-op-stream.js writes",
    "// these ids and bindings_frame_stream.cpp replays them. Ids are frozen and append-only.",
    "#pragma once",
    "",
    "#include <cstddef>",
    "#include <cstdint>",
    "#include <iterator>",
    "",
    "enum TnFrameOp : uint32_t {",
    ...ops.map((op) => `    TN_FRAME_OP_${frameOpConstant(op.name)} = ${String(op.id)},`),
    "};",
    "",
    '/// Index is the opcode. Slot 0 is the reserved "no op" id.',
    "constexpr const char* const kFrameOpNames[] = {",
    '    "",',
    ...ops.map((op) => `    "${op.name}",`),
    "};",
    "constexpr size_t kFrameOpCount = std::size(kFrameOpNames);",
    "",
  ].join("\n");
}

const FRAME_OPS_BEGIN =
  "  // <generated frame-ops> Do not edit. Run `pnpm --filter @threenative/three-native generate`.";
const FRAME_OPS_END = "  // </generated frame-ops>";

/** The recorder's opcode constants, rewritten in place: that file is evaluated as one expression. */
function frameOpsRecorder(source: string, ops: readonly IFrameOp[]): string {
  const begin = source.indexOf(FRAME_OPS_BEGIN);
  const end = source.indexOf(FRAME_OPS_END);
  if (begin < 0 || end < begin)
    throw new Error("TN_FRAME_OPS: frame-op-stream.js lost its generated frame-ops markers.");
  const lines = [
    FRAME_OPS_BEGIN,
    "  // From packages/three-native/api/frame-ops.json. Ids are frozen and append-only.",
    ...ops.map((op) => `  const OP_${frameOpConstant(op.name)} = ${String(op.id)};`),
  ];
  return `${source.slice(0, begin)}${lines.join("\n")}\n${source.slice(end)}`;
}

/** One console marker: the key code uses and the `TN_*` text a producer prints. */
interface IConsoleMarker {
  readonly marker: string;
  readonly name: string;
}

/** The marker table, validated: unique names and `TN_*` texts that no line parser could confuse. */
function loadConsoleMarkers(): readonly IConsoleMarker[] {
  const raw = JSON.parse(readFileSync(CONSOLE_MARKERS_SOURCE, "utf8")) as {
    readonly markers?: unknown;
    readonly version?: unknown;
  };
  if (raw.version !== 1) throw new Error("TN_CONSOLE_MARKERS: version must be 1.");
  if (!Array.isArray(raw.markers)) throw new Error("TN_CONSOLE_MARKERS: markers must be an array.");
  const names = new Set<string>();
  const texts = new Set<string>();
  return raw.markers.map((entry: unknown, index: number) => {
    const row = entry as { readonly marker?: unknown; readonly name?: unknown };
    if (typeof row.name !== "string" || !FIELD_NAME.test(row.name))
      throw new Error(`TN_CONSOLE_MARKERS: entry ${String(index)} has no camelCase name.`);
    if (typeof row.marker !== "string" || !/^TN_[A-Z0-9_]+$/u.test(row.marker))
      throw new Error(`TN_CONSOLE_MARKERS: ${row.name} has no TN_ marker text.`);
    if (names.has(row.name) || texts.has(row.marker))
      throw new Error(`TN_CONSOLE_MARKERS: ${row.name} (${row.marker}) twice.`);
    names.add(row.name);
    texts.add(row.marker);
    return { marker: row.marker, name: row.name };
  });
}

function consoleMarkersDeclarations(markers: readonly IConsoleMarker[]): string {
  return [
    "// Generated by @threenative/three-native from api/console-markers.json. Do not edit.",
    "//",
    "// The `TN_*` console markers the perf tooling parses. Add the colon where a line is matched.",
    "export const CONSOLE_MARKER = {",
    ...markers.map((entry) => `  ${entry.name}: "${entry.marker}",`),
    "} as const;",
    "",
  ].join("\n");
}

function consoleMarkersHeader(markers: readonly IConsoleMarker[]): string {
  return [
    "// Generated by @threenative/three-native from api/console-markers.json. Do not edit.",
    "//",
    "// The `TN_*` console markers the perf tooling parses. A macro, so a printer joins it to its",
    '// payload as one string literal: TN_MARKER_HOST_GAP ":{...}".',
    "#pragma once",
    "",
    ...markers.map((entry) => `#define TN_MARKER_${screamingSnake(entry.name)} "${entry.marker}"`),
    "",
  ].join("\n");
}

/** One key the native host scans for in the embedded config. */
interface INativeConfigKey {
  readonly name: string;
}

/** The host's config key table, validated: unique camelCase names, each with the path it sits at. */
function loadNativeConfigKeys(): readonly INativeConfigKey[] {
  const raw = JSON.parse(readFileSync(NATIVE_CONFIG_KEYS_SOURCE, "utf8")) as {
    readonly keys?: unknown;
    readonly version?: unknown;
  };
  if (raw.version !== 1) throw new Error("TN_NATIVE_CONFIG_KEYS: version must be 1.");
  if (!Array.isArray(raw.keys)) throw new Error("TN_NATIVE_CONFIG_KEYS: keys must be an array.");
  const names = new Set<string>();
  return raw.keys.map((entry: unknown, index: number) => {
    const key = entry as { readonly at?: unknown; readonly name?: unknown };
    if (typeof key.name !== "string" || !FIELD_NAME.test(key.name))
      throw new Error(`TN_NATIVE_CONFIG_KEYS: entry ${String(index)} has no camelCase name.`);
    if (typeof key.at !== "string" || key.at === "")
      throw new Error(`TN_NATIVE_CONFIG_KEYS: ${key.name} names no config path.`);
    if (key.at.split(".").at(-1) !== key.name)
      throw new Error(
        `TN_NATIVE_CONFIG_KEYS: ${key.name} sits at ${key.at}, which does not end in it.`,
      );
    if (names.has(key.name)) throw new Error(`TN_NATIVE_CONFIG_KEYS: ${key.name} twice.`);
    names.add(key.name);
    return { name: key.name };
  });
}

function nativeConfigKeysHeader(keys: readonly INativeConfigKey[]): string {
  const pascal = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  return [
    "// Generated by @threenative/three-native from api/native-config-keys.json. Do not edit.",
    "//",
    "// The keys the host scans for in the embedded .threenative/config.json. The packager writes them",
    "// (see the manifest's `at` paths), so a key renamed there is renamed here by regeneration.",
    "#pragma once",
    "",
    ...keys.map(
      (key) => `inline constexpr const char* kConfigKey${pascal(key.name)} = "${key.name}";`,
    ),
    "",
  ].join("\n");
}

function generate(): void {
  const catalog = loadCatalog(ROOT);
  mkdirSync(path.dirname(DECLARATIONS), { recursive: true });
  mkdirSync(path.dirname(HEADER), { recursive: true });
  writeFileSync(DECLARATIONS, declarations(catalog));
  writeFileSync(HEADER, header(catalog));
  mkdirSync(path.dirname(TYPE_TABLE), { recursive: true });
  writeFileSync(TYPE_TABLE, typeTable(catalog));
  const fields = loadFrameFields();
  mkdirSync(path.dirname(FRAME_FIELDS_DECLARATIONS), { recursive: true });
  writeFileSync(FRAME_FIELDS_DECLARATIONS, frameFieldsDeclarations(fields));
  writeFileSync(FRAME_FIELDS_HEADER, frameFieldsHeader(fields));
  const markers = loadConsoleMarkers();
  writeFileSync(CONSOLE_MARKERS_HEADER, consoleMarkersHeader(markers));
  for (const target of CONSOLE_MARKERS_DECLARATIONS) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, consoleMarkersDeclarations(markers));
  }
  writeFileSync(NATIVE_CONFIG_KEYS_HEADER, nativeConfigKeysHeader(loadNativeConfigKeys()));
  const ops = loadFrameOps();
  writeFileSync(FRAME_OPS_HEADER, frameOpsHeader(ops));
  writeFileSync(
    FRAME_OPS_RECORDER,
    frameOpsRecorder(readFileSync(FRAME_OPS_RECORDER, "utf8"), ops),
  );
  const supported = catalog.entries.filter((entry) => entry.status.kind === "supported").length;
  process.stdout.write(
    `TN_API_CATALOG_GENERATED: ${catalog.entries.length} entries, ${supported} supported -> ${path.relative(ROOT, DECLARATIONS)}, ${path.relative(ROOT, HEADER)}, ${String(fields.length)} web frame fields, ${String(ops.length)} frame ops, ${String(markers.length)} console markers\n`,
  );
}

generate();
