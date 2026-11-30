import { type ICtx, RippleField, Scene, type SceneFrame } from "@threenative/core";
import {
  Buoyancy3D,
  CollisionShape3D,
  type IPhysicsContext,
  RigidBody3D,
} from "@threenative/physics";
import { createPoolView } from "./render/pool.js";
import { type IFluidParticlesState, INITIAL_STATE } from "./state.js";

const RADIUS = 0.28;
const WATER_DENSITY = 1000;
const BALL_DENSITY = 400;
const THREE_SECONDS = 180;

export class PoolScene extends Scene<IFluidParticlesState, IPhysicsContext> {
  static override readonly initialState = INITIAL_STATE;

  override enter(
    ctx: ICtx<IFluidParticlesState, IPhysicsContext>,
  ): SceneFrame<IFluidParticlesState, IPhysicsContext> {
    const options = { size: 3.2, resolution: 25, speed: 9, damping: 0.25, settle: 0.001 };
    const water = new RippleField({ ...options, boundary: "reflect" });
    const control = new RippleField(options);
    const { ball, renderWater } = createPoolView(ctx, water, RADIUS);
    const fields = [water, control];
    ball.position.y = 0.66;
    ctx.add(ball);

    // The centre column is occupied by the ball. Sample the surrounding waterline
    // beyond the immediate bank so the ball does not buoy itself on its own displacement.
    const probe = RADIUS * 2.5;
    const waterline = (x: number, z: number) =>
      (water.heightAt(x + probe, z) +
        water.heightAt(x - probe, z) +
        water.heightAt(x, z + probe) +
        water.heightAt(x, z - probe)) /
      4;
    let body: RigidBody3D | undefined;
    let warmup = 90; // Leave the ball at its release pose while the playtest bridge starts.
    let steps = 0;
    let depth = 0;
    let roseBy = 0;
    let absorbPeak = 0;
    let reflectAtThreeSeconds = -1;
    let absorbAtThreeSeconds = -1;
    const buoyantDepth = (BALL_DENSITY / WATER_DENSITY) * (2 * RADIUS);
    ctx.afterPhysics((dt) => {
      if (warmup > 0) {
        if (--warmup === 0) {
          body = new RigidBody3D({
            physics: ctx.physics,
            object: ball,
            shape: CollisionShape3D.sphere(RADIUS),
            mass: BALL_DENSITY * (4 / 3) * Math.PI * RADIUS ** 3,
          });
          new Buoyancy3D({
            body,
            density: WATER_DENSITY,
            drag: 9000,
            hullPoints: [{ position: [0, 0, 0] }],
            pointSpacing: RADIUS * 2,
            surface: { sample: (x, z) => ({ height: waterline(x, z) }) },
          });
        }
        return;
      }
      const { x, y, z } = ball.position;
      // Measure the change in the body's volume against the undisturbed level. Buoyancy
      // still reads the waves, while the body avoids re-injecting its previous wave as volume.
      const nextDepth = Math.max(0, RADIUS - y);
      // Use the same body path in both fields so the boundary is the only comparison variable.
      for (const field of fields) {
        field.displace(x, z, RADIUS, depth, nextDepth);
        field.advance(dt);
      }
      depth = nextDepth;
      roseBy = Math.max(roseBy, water.heightAt(x + RADIUS * 1.6, z));
      const controlEnergy = control.energy();
      absorbPeak = Math.max(absorbPeak, controlEnergy);
      if (++steps === THREE_SECONDS) {
        reflectAtThreeSeconds = water.energy();
        absorbAtThreeSeconds = controlEnergy;
      }
    });
    ctx.beforeRender(renderWater);

    return ({ state }) => {
      state.set({
        pool: {
          steps,
          roseBy,
          absorbPeak,
          reflectAtThreeSeconds,
          absorbAtThreeSeconds,
          depthError: Math.abs(
            waterline(ball.position.x, ball.position.z) - ball.position.y + RADIUS - buoyantDepth,
          ),
          ballSpeed: body === undefined ? 99 : Math.abs(body.linearVelocity.y),
        },
      });
    };
  }
}
