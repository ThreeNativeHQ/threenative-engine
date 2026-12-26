import { GroundSnap, type IGroundSnapRequest } from "@threenative/core";
import { Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { Follower } from "../templates/squad-commander/src/entities/Follower.js";
import { Squad } from "../templates/squad-commander/src/systems/squad.js";

describe("squad-commander crowd grounding", () => {
  it("hands each follower's grounding to the squad's one batch", () => {
    const applyGrounding = vi.fn();
    const request = { dt: 1 / 60, group: {}, snap: {}, surfaceY: 0 };
    const follower = {
      animateRig: vi.fn(),
      conventions: { applyGrounding, grounding: () => request },
      state: "idle",
      velocity: { x: 0, z: 0 },
    };
    const grounded: unknown[] = [];
    Follower.prototype.animate.call(follower as never, 1 / 60, false, grounded as never);
    expect(grounded).toEqual([request]);
    expect(applyGrounding).not.toHaveBeenCalled();
  });

  const crowd = () => {
    const requests = [{ id: 1 }, { id: 2 }, { id: 3 }] as unknown as IGroundSnapRequest[];
    const followers = requests.map((request) => ({
      animate: (_dt: number, _moving: boolean, grounded: IGroundSnapRequest[]) => {
        grounded.push(request);
      },
      inSquad: false,
      mesh: { position: new Vector3() },
      state: "dormant",
    }));
    return { requests, squad: new Squad(followers as never, () => undefined) };
  };

  it.each([
    [
      "a playing update",
      (squad: Squad) => {
        const leader = {
          cursor: { x: 0, z: 0 },
          figure: { rotation: { y: 0 } },
          mesh: { position: new Vector3(50, 0, 50) },
          speed: 0,
          whistle: "off",
        };
        squad.update(1 / 60, leader as never, false, false, [], {} as never);
      },
    ],
    // The call Play makes once the day is over.
    ["the frozen pose after the day", (squad: Squad) => squad.animate(1 / 60)],
  ])("grounds the whole crowd in one batch on %s", (_name, run) => {
    const applyAll = vi.spyOn(GroundSnap, "applyAll").mockImplementation(() => undefined);
    const { requests, squad } = crowd();
    run(squad);
    expect(applyAll.mock.calls).toEqual([[requests]]);
    applyAll.mockRestore();
  });
});
