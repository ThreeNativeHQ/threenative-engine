# Security boundaries of the MCP servers

See what ThreeNative's six local MCP servers can read, which files they can write, and which tools use credentials or start subprocesses.

ThreeNative configures local stdio servers in your project. They run with the permissions of the account that launches your coding agent. [MCP servers](https://threenative.com/docs/mcp-servers/) describes the available tools, and [Claude Code MCP setup](claude-code-mcp.md) shows the project configuration.

## Local servers and permissions

| Server | Scope |
| --- | --- |
| `threenative-assets` | Queries asset catalogs, reads local asset inputs, downloads into configured folders, and converts assets to GLB at selected project or output paths. |
| `threenative-sculpt` | Validates asset and level specifications, capture evidence, and rig structure. |
| `threenative-engine` | Reads the capability manifest and reference cards. The reference tools can cache data, save a reference to a selected path, or extract video frames. |
| `threenative-terrain` | Reads and cooks terrain data and writes the cook output and cache. |
| `threenative-animation` | Inspects a local model and can save animation edits and rendered outputs. Its local calibrator serves a project through loopback. |
| `threenative-devtools` | Starts Chrome with an isolated profile and inspects the browser and the game pages it opens. |

Use read-only discovery for catalog lookup and scene planning. For implementation, review the requested input and output paths before approving tools that write. The generated asset server config sets `ASSET_DOWNLOAD_DIR` to `./public/assets` and `AUDIO_DOWNLOAD_DIR` to `./public/audio`. Fab has its own staging directory. Importers and rig tools can use named project outputs, while mesh optimization accepts a caller-selected output. Keep the server in a restricted OS account or sandbox when you need permissions enforced across all tools.

## Subprocesses and credentials

Asset inspection and conversion can start local FFmpeg or FFprobe, pinned Blender 4.5 LTS for Unity FBX import, and the Unreal conversion toolchain. Fab workflows can use FabCLI and an isolated Chromium profile. Install or allow those programs only where you intend to run the corresponding tools. Unity imports consume local packages you already have permission to use.

The generated host config contains download paths. It carries no provider keys. Supply `SKETCHFAB_API_TOKEN` for Sketchfab download access, `ELEVENLABS_API_KEY` for audio generation, or `OPENROUTER_API_KEY` for AI texture generation through the host's private environment. Blendkit workflows use their configured client and the `BLENDKIT_PROVIDER_PERMISSION` acknowledgment. Store credentials outside committed host configuration. Restrict the process environment to the keys needed for its current workflow.

The [Asset MCP tool permissions and security policy](https://github.com/ThreeNativeHQ/threenative-asset-mcp/blob/main/docs/security.md) lists the asset tools by scope. The [Asset MCP source is MIT-licensed](https://github.com/ThreeNativeHQ/threenative-asset-mcp/blob/main/LICENSE). Provider assets and third-party converters retain their own terms.

## Use a smaller set of tools

Remove unused server entries from your project host config to keep those processes out of that session. Set `THREENATIVE_SKIP_MCP_SETUP=1` when managing the server configuration yourself. Open generated configuration for the exact server commands and environment before starting an IDE session.

- [Server declarations](../../packages/core/mcp/servers.mjs)
- [Project MCP installer](../../packages/core/mcp/install.mjs)
- [Asset MCP configuration](https://github.com/ThreeNativeHQ/threenative-asset-mcp/blob/main/docs/configuration.md)
