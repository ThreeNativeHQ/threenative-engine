#include "threenative/physics_native.h"
#include <string.h>

TnPhysicsSimulation* physicsCreate(float x, float y, float z) {
    if (strcmp(tn_physics_version(), "0.30.0") != 0)
        return NULL;
    return tn_physics_create(&(TnPhysicsWorldOptions){x, y, z});
}

bool physicsBody(TnPhysicsSimulation* world, uint32_t id, uint32_t type, uint32_t shape, const float* data,
                 size_t length, const float* vertices, size_t verticesBytes, const uint32_t* indices,
                 size_t indicesBytes) {
    if (length != sizeof(float) * 15 || verticesBytes % 4 || indicesBytes % 4 || verticesBytes / 4 > UINT32_MAX ||
        indicesBytes / 4 > UINT32_MAX)
        return false;
    TnPhysicsBodyOptions options = {.id = id,
                                    .body_type = type,
                                    .shape_type = shape,
                                    .position_x = data[0],
                                    .position_y = data[1],
                                    .position_z = data[2],
                                    .shape_x = data[3],
                                    .shape_y = data[4],
                                    .shape_z = data[5],
                                    .mass = data[6],
                                    .rotation_x = data[7],
                                    .rotation_y = data[8],
                                    .rotation_z = data[9],
                                    .rotation_w = data[10],
                                    .collision_layer = data[11],
                                    .collision_mask = data[12],
                                    .continuous_collision = data[13] != 0,
                                    .sensor = data[14] != 0};
    if (shape == 4) {
        if (indicesBytes != sizeof(uint32_t) * 2)
            return false;
        return tn_physics_add_heightfield_body(world, &options, vertices, verticesBytes / 4, indices[0],
                                                indices[1], data[3], data[4], data[5]);
    }
    if (verticesBytes % 12 || indicesBytes % 12)
        return false;
    if (shape == 3)
        return tn_physics_add_trimesh_body(world, &options, vertices, verticesBytes / 4, indices, indicesBytes / 4);
    return tn_physics_add_body(world, &options);
}

bool physicsHeightfield(TnPhysicsSimulation* world, uint32_t id, const float* heights, size_t bytes,
                        uint32_t rows, uint32_t columns, float sx, float sy, float sz) {
    if (bytes % sizeof(float) || bytes / sizeof(float) > UINT32_MAX)
        return false;
    return tn_physics_set_heightfield_shape(world, id, heights, bytes / sizeof(float), rows, columns, sx, sy, sz);
}

bool physicsCharacter(TnPhysicsSimulation* world, uint32_t id, float offset, float slope, bool autostep, float height,
                      float width, bool dynamic, bool snap, float distance, uint32_t layers, bool pushes) {
    return tn_physics_configure_character(world,
                                          &(TnPhysicsCharacterOptions){.id = id,
                                                                       .offset = offset,
                                                                       .max_slope_climb_angle = slope,
                                                                       .autostep_enabled = autostep,
                                                                       .autostep_max_height = height,
                                                                       .autostep_min_width = width,
                                                                       .autostep_include_dynamic_bodies = dynamic,
                                                                       .snap_to_ground_enabled = snap,
                                                                       .snap_to_ground = distance,
                                                                       .one_way_layers = layers,
                                                                       .pushes_dynamic_bodies = pushes});
}

int32_t physicsRay(TnPhysicsSimulation* world, float x, float y, float z, float tx, float ty, float tz, uint32_t mask,
                   bool inside, float* result, size_t bytes) {
    if (bytes != 8 * sizeof(float))
        return -1;
    TnPhysicsRayHit hit;
    int32_t code = tn_physics_intersect_ray(world, &(TnPhysicsRayQuery){x, y, z, tx, ty, tz, mask, inside}, &hit);
    if (code == 1) {
        result[0] = hit.body_id;
        result[1] = hit.position_x;
        result[2] = hit.position_y;
        result[3] = hit.position_z;
        result[4] = hit.normal_x;
        result[5] = hit.normal_y;
        result[6] = hit.normal_z;
        result[7] = hit.distance;
    }
    return code;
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

int32_t physicsDrain(TnPhysicsSimulation* world, uint32_t* events, size_t bytes) {
    return tn_physics_drain_collision_events(world, events, bytes / sizeof(uint32_t));
}

int32_t physicsAreas(TnPhysicsSimulation* world, uint32_t* pairs, size_t bytes) {
    return tn_physics_read_area_intersections(world, pairs, bytes / sizeof(uint32_t));
}

int32_t physicsShape(TnPhysicsSimulation* world, uint32_t kind, uint32_t mask, const float* data,
                     size_t length, TnPhysicsQueryHit* hits, size_t bytes) {
    if (length != 10 * sizeof(float) || bytes % sizeof(*hits) || bytes / sizeof(*hits) > UINT32_MAX)
        return -1;
    uint32_t limit = bytes / sizeof(*hits);
    TnPhysicsShapeQueryOptions query = {kind, data[0], data[1], data[2], data[3], data[4], data[5],
                                        data[6], data[7], data[8], data[9], mask, limit};
    return tn_physics_intersect_shape(world, &query, hits, limit);
}

int32_t physicsReadVelocity(TnPhysicsSimulation* world, uint32_t id, TnPhysicsVector3* out, size_t bytes) {
    if (bytes != sizeof(*out))
        return -1;
    return tn_physics_read_body_linear_velocity(world, id, out);
}

int32_t physicsVehicle(TnPhysicsSimulation* world, uint32_t body, uint32_t axis, float x, float y, float z,
                       const float* wheels, size_t bytes) {
    const size_t stride = TN_PHYSICS_VEHICLE_WHEEL_WIDTH * sizeof(float);
    if (!bytes || bytes % stride || bytes / stride > UINT32_MAX)
        return -1;
    TnPhysicsVehicleOptions options = {body, body, axis, x, y, z, bytes / stride};
    return tn_physics_create_vehicle(world, &options, wheels);
}

int32_t physicsVehicleState(TnPhysicsSimulation* world, uint32_t body, float* out, size_t bytes) {
    return tn_physics_read_vehicle_state(world, body, out, bytes / sizeof(float));
}
