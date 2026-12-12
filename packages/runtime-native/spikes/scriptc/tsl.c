/* scriptw FFI. The generated shim owns the engine-object IDs, the context owns the TSL IDs. */
#include "threenative/abi/tn_tsl.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

tn_context_t* tn_context(void);
tn_handle_t bind_handle(double id);

static int valid_id(double id) { return id >= 1 && id <= 9007199254740991. && id == floor(id); }

static int checked(tn_status_t status, tn_diagnostic_t* diagnostic) {
    if (status != TN_OK)
        fprintf(stderr, "%s\n", diagnostic->message ? diagnostic->message : "TN_TSL_ARGUMENT");
    tn_diagnostic_release(diagnostic);
    return status == TN_OK;
}

/* Like the generated push functions, these run on the context thread after evaluating all args. */
static tn_tsl_arg_t args[16];
static uint32_t count;
static void reset(void) {
    while (count)
        free((void*)args[--count].text);
}

double script_tsl_push(uint32_t kind, double value, const uint8_t* text, size_t length) {
    tn_tsl_arg_t arg = {.kind = kind};
    if (count == sizeof(args) / sizeof(*args))
        goto failed;
    switch (kind) {
    case TN_TSL_ARG_NODE:
        if (!valid_id(value))
            goto failed;
        arg.node = (uint64_t)value;
        break;
    case TN_TSL_ARG_NUMBER:
        if (!isfinite(value))
            goto failed;
        arg.number = value;
        break;
    case TN_TSL_ARG_NAMED:
    case TN_TSL_ARG_STRING: {
        if (length == SIZE_MAX || (length && memchr(text, 0, length)))
            goto failed;
        char* copy = malloc(length + 1);
        if (!copy)
            goto failed;
        if (length)
            memcpy(copy, text, length);
        copy[length] = 0;
        arg.text = copy;
        break;
    }
    case TN_TSL_ARG_HANDLE: {
        if (!valid_id(value))
            goto failed;
        tn_handle_t h = bind_handle(value);
        memcpy(&arg.reserved, &h, 4);
        memcpy(&arg.node, (uint8_t*)&h + 4, 8);
        break;
    }
    default:
        goto failed;
    }
    args[count++] = arg;
    return 1;
failed:
    reset();
    return 0;
}

double script_tsl_call(const uint8_t* name, size_t length, double receiver) {
    tn_diagnostic_t d = {0};
    uint64_t result = 0;
    if (!length || name[length - 1] || memchr(name, 0, length - 1) || (receiver && !valid_id(receiver))) {
        reset();
        return -1;
    }
    const char* op = (const char*)name;
    uint64_t self = (uint64_t)receiver;
    tn_status_t status;
    if (!self && !strcmp(op, "float") && count == 1 && args[0].kind == TN_TSL_ARG_NUMBER)
        status = tn_tsl_build(tn_context(), op, 0, 0, 0, args[0].number, &result, &d);
    else
        status = tn_tsl_call(tn_context(), op, self ? &self : NULL, args, count, &result, &d);
    reset();
    return checked(status, &d) ? (double)result : -1;
}

double script_tsl_set(double object, const uint8_t* path, size_t length, double node) {
    if (!valid_id(object) || !length || path[length - 1] || memchr(path, 0, length - 1) ||
        (node != -1 && node && !valid_id(node)))
        return 0;
    tn_diagnostic_t d = {0};
    tn_handle_t handle = bind_handle(object);
    return checked(node != -1 ? tn_tsl_set(tn_context(), handle, (const char*)path, (uint64_t)node, &d)
                              : tn_tsl_compile(handle, (const char*)path, &d),
                   &d);
}

double script_tsl_compute(double id, const uint8_t* path, size_t length) {
    if (!valid_id(id) || !length || path[length - 1] || memchr(path, 0, length - 1)) return 0;
    tn_diagnostic_t d = {0};
    return checked(tn_tsl_compile_compute(tn_context(), (uint64_t)id, (const char*)path, &d), &d);
}

double script_tsl_uniform(double id, uint32_t count, double x, double y, double z, double w) {
    const double lanes[] = {x, y, z, w};
    if (count == 0 || count > 4 || !valid_id(id))
        return 0;
    uint64_t node = (uint64_t)id;
    tn_diagnostic_t d = {0};
    return checked(tn_tsl_set_uniform(tn_context(), &node, lanes, count, &d), &d);
}

double script_tsl_release(double id) {
    if (!valid_id(id))
        return 0;
    tn_diagnostic_t d = {0};
    return checked(tn_tsl_release(tn_context(), (uint64_t)id, &d), &d);
}

/* The generator cannot return records. Copy the three Vector3 handle arrays before the next
 * ABI call invalidates the borrowed record, then return their lanes and release every handle. */
double script_tsl_frames(double id, uint32_t closed, uint8_t* bytes, size_t size) {
    size_t stride = 9 * sizeof(double);
    if (!valid_id(id) || size % stride || size / stride < 2)
        return 0;
    size_t count = size / stride;
    tn_handle_t* handles = calloc(3 * count, sizeof(*handles));
    if (!handles)
        return 0;
    tn_diagnostic_t d = {0};
    tn_value_t args[] = {{.kind = TN_VALUE_NUMBER, .number = (double)(count - 1)},
                         {.kind = TN_VALUE_BOOL, .boolean = closed}};
    tn_value_t result = {0};
    int ok = checked(tn_invoke(bind_handle(id), "computeFrenetFrames", args, 2, &result, &d), &d);
    if (!ok || result.kind != TN_VALUE_RECORD || result.count != 3) {
        free(handles);
        return 0;
    }
    const char* keys[] = {"tangents", "normals", "binormals"};
    for (size_t i = 0; i < 3; i++) {
        const tn_value_t* key = &result.values[i * 2];
        const tn_value_t* list = key + 1;
        size_t j = 0;
        while (j < 3 && (strlen(keys[j]) != key->count || memcmp(keys[j], key->text, key->count)))
            j++;
        if (j == 3 || list->kind != TN_VALUE_ARRAY || list->count != count) {
            ok = 0;
            continue;
        }
        for (size_t k = 0; k < count; k++)
            handles[j * count + k] = list->values[k].handle;
    }
    for (size_t i = 0; i < 3 * count; i++) {
        if (!checked(tn_invoke(handles[i], "toArray", NULL, 0, &result, &d), &d) || result.kind != TN_VALUE_NUMBERS ||
            result.count != 3)
            ok = 0;
        else
            memcpy(bytes + i * 3 * sizeof(double), result.numbers, 3 * sizeof(double));
        if (!checked(tn_object_release(handles[i], &d), &d))
            ok = 0;
    }
    free(handles);
    return ok;
}

/* BufferGeometry.__mergeFrom expects two arrays. Only handles cross the boundary for the parts. */
double playerMerge(double target, const uint8_t* bytes, size_t size, uint32_t indexed, uint32_t normal, uint32_t uv,
                   uint32_t color) {
    size_t count = size / sizeof(double);
    if (!valid_id(target) || !count || count > UINT32_MAX || size % sizeof(double)) return 0;
    tn_value_t* parts = calloc(count, sizeof(*parts));
    if (!parts) return 0;
    for (size_t i = 0; i < count; ++i) {
        double id;
        memcpy(&id, bytes + i * sizeof(double), sizeof(double));
        if (!valid_id(id)) {
            free(parts);
            return 0;
        }
        parts[i] = (tn_value_t){.kind = TN_VALUE_HANDLE, .handle = bind_handle(id)};
    }
    tn_value_t names[4] = {{.kind = TN_VALUE_STRING, .text = "position", .count = 8}};
    size_t n = 1;
    if (normal) names[n++] = (tn_value_t){.kind = TN_VALUE_STRING, .text = "normal", .count = 6};
    if (uv) names[n++] = (tn_value_t){.kind = TN_VALUE_STRING, .text = "uv", .count = 2};
    if (color) names[n++] = (tn_value_t){.kind = TN_VALUE_STRING, .text = "color", .count = 5};
    tn_value_t args[] = {{.kind = TN_VALUE_ARRAY, .values = parts, .count = count},
                         {.kind = TN_VALUE_BOOL, .boolean = indexed},
                         {.kind = TN_VALUE_ARRAY, .values = names, .count = n}};
    tn_value_t result = {0};
    tn_diagnostic_t d = {0};
    int ok = checked(tn_invoke(bind_handle(target), "__mergeFrom", args, 3, &result, &d), &d);
    free(parts);
    return ok && result.kind == TN_VALUE_STRING && !result.count;
}

// The spring arm reads only distance. The flat ABI avoids creating vector handles per hit.
double playerRayDistance(double x, double y, double z, double dx, double dy, double dz, double far, double target) {
    if (!valid_id(target) || !(far >= 0)) return -2;
    double coords[] = {x, y, z, dx, dy, dz};
    tn_value_t args[] = {{.kind = TN_VALUE_HANDLE}, {.kind = TN_VALUE_HANDLE},
                         {.kind = TN_VALUE_NUMBER}, {.kind = TN_VALUE_NUMBER, .number = far}};
    tn_handle_t caster;
    tn_diagnostic_t d = {0};
    int made = 0;
    for (; made < 2; ++made) {
        tn_value_t xyz[3];
        for (int i = 0; i < 3; ++i)
            xyz[i] = (tn_value_t){.kind = TN_VALUE_NUMBER, .number = coords[3 * made + i]};
        if (!checked(tn_construct(tn_context(), "Vector3", xyz, 3, &args[made].handle, &d), &d)) break;
    }
    int ok = made == 2 && checked(tn_construct(tn_context(), "Raycaster", args, 4, &caster, &d), &d);
    while (made) checked(tn_object_release(args[--made].handle, &d), &d);
    if (!ok) return -2;
    tn_value_t object = {.kind = TN_VALUE_HANDLE, .handle = bind_handle(target)};
    tn_value_t hits = {0};
    double distance = -2;
    if (checked(tn_invoke(caster, "__tnIntersectObject", &object, 1, &hits, &d), &d) && hits.kind == TN_VALUE_ARRAY) {
        if (!hits.count) distance = -1;
        else if (hits.values[0].kind == TN_VALUE_RECORD) {
            const tn_value_t* hit = hits.values;
            for (size_t i = 0; i < hit->count; ++i) {
                const tn_value_t* key = hit->values + 2 * i;
                if (key->kind == TN_VALUE_STRING && !strcmp(key->text, "distance") && key[1].kind == TN_VALUE_NUMBER) {
                    distance = key[1].number;
                    break;
                }
            }
        }
    }
    return checked(tn_object_release(caster, &d), &d) ? distance : -2;
}

double script_tsl_effect(double id, const uint8_t* name, size_t length, double value) {
    if (!valid_id(id) || !length || name[length - 1] || memchr(name, 0, length - 1) || !isfinite(value))
        return 0;
    uint64_t node = (uint64_t)id;
    tn_diagnostic_t d = {0};
    double result = 0;
    return checked(tn_tsl_effect_parameter(tn_context(), &node, (const char*)name, &value, &result, &d), &d);
}

static const tn_value_t* hit_field(const tn_value_t* record, const char* name) {
    if (!record || record->kind != TN_VALUE_RECORD) return NULL;
    const size_t n = strlen(name);
    for (size_t i = 0; i < record->count; ++i) {
        const tn_value_t* key = record->values + 2*i;
        if (key->kind == TN_VALUE_STRING && key->count == n && !memcmp(key->text, name, n)) return key + 1;
    }
    return NULL;
}

/* Return all hits in engine distance order. Each row is distance, point, face flag and face normal.
   If the output is too small the caller retries with the reported row count. */
double script_tsl_hits(double id, const uint8_t* bytes, size_t size, uint32_t recursive, uint8_t* out, size_t capacity) {
    const size_t count = size / sizeof(double);
    if (!valid_id(id) || !count || count > UINT32_MAX || size % sizeof(double)) return -1;
    tn_value_t* objects = calloc(count, sizeof(*objects));
    if (!objects) return -1;
    for (size_t i = 0; i < count; ++i) {
        double object;
        memcpy(&object, bytes + i * sizeof(double), sizeof(double));
        if (!valid_id(object)) {
            free(objects);
            return -1;
        }
        objects[i] = (tn_value_t){.kind = TN_VALUE_HANDLE, .handle = bind_handle(object)};
    }
    tn_value_t args[] = {{.kind = TN_VALUE_ARRAY, .values = objects, .count = count},
                         {.kind = TN_VALUE_BOOL, .boolean = recursive}};
    tn_value_t hits = {0};
    tn_diagnostic_t d = {0};
    int ok = checked(tn_invoke(bind_handle(id), "__tnIntersectObjects", args, 2, &hits, &d), &d);
    free(objects);
    if (!ok || hits.kind != TN_VALUE_ARRAY) return -1;
    if (hits.count > capacity / (8 * sizeof(double))) return hits.count;
    for (size_t i = 0; i < hits.count; ++i) {
        const tn_value_t* hit = hits.values + i;
        const tn_value_t* distance = hit_field(hit, "distance");
        const tn_value_t* point = hit_field(hit, "point");
        const tn_value_t* face = hit_field(hit, "face");
        if (!distance || distance->kind != TN_VALUE_NUMBER || !point || point->kind != TN_VALUE_NUMBERS ||
            point->count != 3 || !face) return -1;
        double row[8] = {distance->number, point->numbers[0], point->numbers[1], point->numbers[2]};
        if (face->kind != TN_VALUE_NULL && face->kind != TN_VALUE_UNDEFINED) {
            const tn_value_t* normal = hit_field(face, "normal");
            if (!normal || normal->kind != TN_VALUE_NUMBERS || normal->count != 3) return -1;
            row[4] = 1;
            memcpy(row + 5, normal->numbers, 3 * sizeof(double));
        }
        memcpy(out + i * sizeof(row), row, sizeof(row));
    }
    return hits.count;
}
