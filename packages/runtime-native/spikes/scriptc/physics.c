#include "threenative/physics_native.h"
#include <string.h>

TnPhysicsSimulation* physicsCreate(float x, float y, float z) {
    if (strcmp(tn_physics_version(), "0.30.0") != 0)
        return NULL;
    return tn_physics_create(&(TnPhysicsWorldOptions){x, y, z});
}

bool physicsBody(TnPhysicsSimulation* world, uint32_t id, uint32_t type, uint32_t shape, float x, float y, float z,
                 float sx, float sy, float sz, float mass) {
    return tn_physics_add_body(world, &(TnPhysicsBodyOptions){.id = id,
                                                              .body_type = type,
                                                              .shape_type = shape,
                                                              .position_x = x,
                                                              .position_y = y,
                                                              .position_z = z,
                                                              .rotation_w = 1,
                                                              .shape_x = sx,
                                                              .shape_y = sy,
                                                              .shape_z = sz,
                                                              .mass = mass,
                                                              .collision_layer = 1,
                                                              .collision_mask = 65535});
}

bool physicsCharacter(TnPhysicsSimulation* world, uint32_t id, float offset, float slope) {
    return tn_physics_configure_character(
        world, &(TnPhysicsCharacterOptions){.id = id, .offset = offset, .max_slope_climb_angle = slope});
}

// scriptw passes typed array spans in bytes. Rapier counts input records and output scalars.
bool physicsStep(TnPhysicsSimulation* world, float dt, const float* input, size_t bytes) {
    const size_t stride = 8 * sizeof(float);
    return bytes % stride == 0 && tn_physics_step(world, dt, input, bytes / stride);
}

int32_t physicsTransforms(TnPhysicsSimulation* world, float* out, size_t bytes) {
    return tn_physics_read_visible_transforms(world, out, bytes / sizeof(float));
}

int32_t physicsCharacters(TnPhysicsSimulation* world, float* out, size_t bytes) {
    return tn_physics_read_character_states(world, out, bytes / sizeof(float));
}

int32_t physicsContacts(TnPhysicsSimulation* world, uint32_t target, const uint32_t* ids, size_t id_bytes, float* out,
                        size_t bytes) {
    // Rust borrows both slices at once. Reject aliasing before making a mutable slice.
    if (id_bytes && bytes && (uintptr_t)ids < (uintptr_t)out + bytes && (uintptr_t)out < (uintptr_t)ids + id_bytes)
        return -1;
    return tn_physics_read_contacts(world, target, ids, id_bytes / sizeof(uint32_t), out, bytes / sizeof(float));
}
