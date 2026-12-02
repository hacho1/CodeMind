# Desktop architecture

| Approach | Code and SQLite | Windows distribution | Cost for 0.5 |
| --- | --- | --- | --- |
| Electron and bundled Node | Reuses current dashboard and TypeScript engine. The dedicated Node process provides `node:sqlite` and Workers to CLI and MCP. | Per-user NSIS with an optional install directory. Windows x64 portable zip. Includes Chromium and Node. | One desktop shell, with Chromium memory and security updates to maintain. |
| Tauri 2 with a Node sidecar | The same engine is possible as a sidecar. Frontend behavior depends on WebView2 and needs its own desktop IPC and lifecycle integration. | NSIS or MSI. Requires a WebView2 deployment choice. The Node sidecar still ships. | Additional Rust tooling and lifecycle integration. |
| Existing server with a browser launcher | Reuses the current engine with a bundled or installed Node. | Small launcher, while browser availability, native prompts and independent close behavior need separate integration. | Fewer bundled UI components and weaker control over the first-run and window lifecycle. |

CodeMind uses Electron 45.5.0 for its UI and official Node.js 24.22.3 for analysis and stdio MCP. The latter keeps the existing CLI entry points and gives agents a stable executable independent of desktop startup. Packaged engine files remain directly available to Node under `resources/app`. [Electron release](https://releases.electronjs.org/release/v45.5.0) · [Node distribution](https://nodejs.org/en/download/archive/v24.22.3/) · [NSIS configuration](https://www.electron.build/docs/nsis/) · [Tauri Windows distribution](https://v2.tauri.app/distribute/windows-installer/)

## Processes and state

The main process owns the native directory chooser and the per-user project registry. Its local shell uses an isolated, sandboxed renderer and a fixed preload API that accepts requests from the main frame. The workspace is a separate-origin iframe. A selected workspace runs its dashboard in one owned Node child, with analysis inside a Worker. The main process selects a loopback port through the OS and adds a fresh session token to that workspace window's HTTP requests. The dashboard validates the host, token, and action origin.

On switch or exit, the main process requests shutdown. The server rejects new work, closes sockets, asks the Worker to close the watcher and SQLite, and applies a bounded termination fallback. If the parent process goes away, the child observes the IPC disconnect. MCP agents start their own processes with absolute runtime, code and workspace paths. They retain their scope across desktop switches and are independent of desktop shutdown.

The package disables Electron's run-as-Node and Node-options environment fuses. The desktop writes bounded lifecycle logs under the local app profile. These logs store event types, timing, and exit status without source excerpts or agent credentials. [Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses/)

Project registry changes are serialized. Each workspace has a physical root. Indexes, diagnostics baselines and verification reports are keyed by analysis scope. Project memory and task records remain available across scopes within the same root. Paths through links outside a project are excluded from project operations.

The desktop starts analysis without loading the project's compiler JavaScript or installing dependencies. It reads the installed TypeScript package manifest for the version and labels the project's own diagnostics as unverified. The internal Worker has a bounded heap. Pausing preserves the previous completed index. Switching, cancellation, and exit close the existing Worker before starting another one.

For development, `npm run desktop` builds and opens the shell, and `npm start -- <project>` still runs the local browser dashboard.

## Mindy

The opt-in Companion is a separate transparent frameless BrowserWindow with a private session, sandbox, and narrow preload. It opens inactive and keeps its bounds in display-independent pixels. A native drag handle and each display’s work area govern placement. The main window owns the file picker, PNG re-encoding, persisted settings, and opening approved CodeMind destinations. [Electron BrowserWindow](https://www.electronjs.org/docs/latest/api/browser-window/) · [Custom window interactions](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions) · [Native images](https://www.electronjs.org/docs/latest/api/native-image)

The main process reads a bounded projection from the existing Node child through its private process channel. Index, project, and workflow events request a refresh, supplemented by a two-second poll while Mindy is visible. The projection reuses the current index, audits matching contract evidence, and caches expensive reads for up to seven seconds when the index and record versions stay the same. Project switches discard pending replies. The Companion renderer receives an enumerated status, count, presentation settings, and the active local PNG version. Its bridge opens the matching CodeMind page or the Companion’s native menu. The analysis child and project database remain owned by the existing workspace.
