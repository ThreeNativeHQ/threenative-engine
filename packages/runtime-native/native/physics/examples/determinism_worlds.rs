//! PRD-1030: replays the seeded worlds of `tests/physics-determinism-worlds.mjs` through the C ABI
//! and prints the final transforms as raw bits, one JSON array per world. The web side replays the
//! same file through the shipped Wasm module, so the two outputs must be equal bit for bit.
//! Run: cargo run --release --example determinism_worlds -- <worlds.json>
use serde::Deserialize;
use std::time::Instant;
use threenative_native_physics::*;

const TRANSFORM_WIDTH: usize = 8;

/// `words` is a `repr(C)` options record. No record holds a pointer or a `usize`, so its layout is
/// the same on wasm32 and on a 64-bit host.
#[derive(Deserialize)]
struct Command {
    op: String,
    words: Vec<u32>,
    #[serde(default)]
    floats: Vec<u32>,
    #[serde(default)]
    indices: Vec<u32>,
}

#[derive(Deserialize)]
struct World {
    bodies: usize,
    commands: Vec<Command>,
}

fn transforms(simulation: *const Simulation, bodies: usize) -> Vec<f32> {
    let mut output = vec![0.0; bodies * TRANSFORM_WIDTH];
    let count = tn_physics_read_visible_transforms(simulation, output.as_mut_ptr(), output.len());
    assert_eq!(count, bodies as i32);
    output
}

fn run(world: &World) -> Vec<u32> {
    let simulation = tn_physics_create(&TnPhysicsWorldOptions {
        gravity_x: 0.0,
        gravity_y: -9.81,
        gravity_z: 0.0,
    });
    for (index, command) in world.commands.iter().enumerate() {
        let floats: Vec<f32> = command.floats.iter().copied().map(f32::from_bits).collect();
        let record = command.words.as_ptr();
        let word = |at: usize| command.words[at];
        let float = |at: usize| f32::from_bits(command.words[at]);
        let accepted = match command.op.as_str() {
            "body" => tn_physics_add_body(simulation, record.cast()),
            "hull" => tn_physics_add_convex_hull_body(
                simulation,
                record.cast(),
                floats.as_ptr(),
                floats.len() as u32,
            ),
            "trimesh" => tn_physics_add_trimesh_body(
                simulation,
                record.cast(),
                floats.as_ptr(),
                floats.len() as u32,
                command.indices.as_ptr(),
                command.indices.len() as u32,
            ),
            "joint" => tn_physics_create_joint(simulation, record.cast()) >= 0,
            "character" => tn_physics_configure_character(simulation, record.cast()),
            "vehicle" => {
                tn_physics_create_vehicle(simulation, record.cast(), floats.as_ptr()) >= 0
            }
            "impulse" => {
                tn_physics_apply_body_impulse(simulation, word(0), float(1), float(2), float(3))
                    == 1
            }
            "drive" => {
                tn_physics_set_vehicle_input(simulation, word(0), float(1), float(2), float(3))
            }
            "reset" => tn_physics_reset_vehicle(
                simulation,
                word(0),
                float(1),
                float(2),
                float(3),
                float(4),
            ),
            // words: tick count. floats: `[id, dx, dy, dz]` per kinematic body moved every tick.
            "step" => (0..word(0)).all(|_| {
                let current = transforms(simulation, world.bodies);
                let targets: Vec<f32> = floats
                    .chunks_exact(4)
                    .flat_map(|motion| {
                        let at = current
                            .chunks_exact(TRANSFORM_WIDTH)
                            .find(|body| body[0] == motion[0])
                            .expect("the moved body exists");
                        [
                            motion[0],
                            at[1] + motion[1],
                            at[2] + motion[2],
                            at[3] + motion[3],
                            0.0,
                            0.0,
                            0.0,
                            1.0,
                        ]
                    })
                    .collect();
                tn_physics_step(
                    simulation,
                    1.0 / 60.0,
                    targets.as_ptr(),
                    targets.len() / TRANSFORM_WIDTH,
                )
            }),
            other => panic!("unknown command {other}"),
        };
        assert!(accepted, "command {index} ({}) was rejected", command.op);
    }
    let output = transforms(simulation, world.bodies);
    tn_physics_destroy(simulation);
    output.into_iter().map(f32::to_bits).collect()
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: determinism_worlds <worlds.json>");
    let worlds: Vec<World> =
        serde_json::from_slice(&std::fs::read(path).expect("the worlds file is readable"))
            .expect("the worlds file parses");
    let started = Instant::now();
    let results: Vec<Vec<u32>> = worlds.iter().map(run).collect();
    eprintln!("{:.1}", started.elapsed().as_secs_f64() * 1000.0);
    println!("{}", serde_json::to_string(&results).expect("the bits serialize"));
}
