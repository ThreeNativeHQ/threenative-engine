// PRD-986: Windows scheduling for the engine players (compiled on Windows only).
#include "mystral/platform/windows_scheduling.h"

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

extern "C" {
// A hybrid-GPU laptop runs a process that exports these on the discrete GPU: the NVIDIA Optimus and
// AMD PowerXpress drivers read them at process start. Dawn's own adapter request asks for high
// performance too (run.cpp); these cover what the driver decides outside that request.
__declspec(dllexport) DWORD NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}

namespace mystral::platform {

bool joinGamesTask() {
    using Join = HANDLE(WINAPI*)(LPCWSTR, LPDWORD);
    // Loaded at run time, as rtkit is on Linux: no import library, and a system without avrt.dll still starts.
    static const Join join = [] {
        const HMODULE avrt = LoadLibraryW(L"avrt.dll");
        return avrt ? reinterpret_cast<Join>(reinterpret_cast<void*>(GetProcAddress(avrt, "AvSetMmThreadCharacteristicsW"))) : nullptr;
    }();
    DWORD task = 0;
    return join != nullptr && join(L"Games", &task) != nullptr;
}

}  // namespace mystral::platform
