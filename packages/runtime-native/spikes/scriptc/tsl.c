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

double script_tsl_uniform(double id, double value) {
    if (!valid_id(id))
        return 0;
    uint64_t node = (uint64_t)id;
    tn_diagnostic_t d = {0};
    return checked(tn_tsl_set_uniform(tn_context(), &node, &value, 1, &d), &d);
}

double script_tsl_release(double id) {
    if (!valid_id(id))
        return 0;
    tn_diagnostic_t d = {0};
    return checked(tn_tsl_release(tn_context(), (uint64_t)id, &d), &d);
}
