#pragma once

// PRD-986: Windows scheduling for the engine players. The object that defines these also exports
// NvOptimusEnablement and AmdPowerXpressRequestHighPerformance, so a player that calls
// joinGamesTask links the exports into its executable.
namespace mystral::platform {

/**
 * The calling thread joins the Multimedia Class Scheduler's "Games" task (AvSetMmThreadCharacteristicsW).
 * MMCSS needs no admin. Returns false when avrt.dll or the task is missing; the thread then keeps its priority.
 * The registration lasts until the thread exits.
 */
bool joinGamesTask();

}  // namespace mystral::platform
