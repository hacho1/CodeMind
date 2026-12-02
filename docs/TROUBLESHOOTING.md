# Troubleshooting and recovery

| Situation | What to check |
| --- | --- |
| Project moved or unavailable | Use **Locate** in Recent Projects to select its new directory. Inspect the contract's project identity and create a matching new baseline if the old path identity differs. Use **Agent Hub** to update a moved path. |
| Unsupported project or missing dependencies | Check its TypeScript or JavaScript configuration and the compiler and package information in the setup screen. Install the project's dependencies using its own documented process before retrying. |
| Analysis stopped or is using too much memory | Use the pause and resume control in the workspace. After a worker error, reduce the analysis scope to a package or configuration and retry. Check the actual error and index state before using evidence. |
| Stale or corrupt index | Reopen the project so the analyzer can verify and rebuild the derived cache. Check **Performance** for cache status. Scope changes can make previous verification stale. |
| SQLite is damaged, locked, or inaccessible | Close CodeMind and project MCP processes. Preserve the project and the full `.codemind` folder, including SQLite sidecar files if present. Check file access and the original location, then retry. Use a verified backup if restoration is necessary. The app does not automatically delete and recreate a damaged project database. |
| Workspace registry cannot be read | Inspect the local log folder from **Settings**. When the registry can be moved aside, CodeMind retains it as `workspaces.json.unreadable-*`. Keep that backup and reopen the original folders to restore their recent entries. If the preferences folder itself is inaccessible, check its access and retry. |
| Missing runtime after changing install location | Keep the entire portable directory together or reinstall from the validated installer. In **Agent Hub**, preview and apply an update to any existing project MCP entry that points at the old location. Reopen the agent's project session and repeat the local check. |
| Verification says a test has not run | Review and approve the shown Node test files. If the test file changed, review and approve a contract revision with the correct files. After source changes and scope changes, create a current verification report before accepting it. |
| Demo edit reports custom source | Keep your edits in the existing copy. Use **Reset demo** to create a clean managed example with the old copy backed up. |
| Connection says configured or locally verified | Check the Agent Hub activity log after starting a real model session. An installation, MCP registration, local STDIO response, and model-originated tool call are separate observations. Address authentication and usage limits in the provider's own client. |

Report the CodeMind version, Windows build number, whether you used the installer or portable archive, the relevant error, and the steps that cause it. Strip personal paths, credentials, and source before sharing logs. Local reports remain available through **Unified Verification** and the workspace's original evidence views.

[Installation data and removal](INSTALLATION.md) · [MCP setup](MCP_SETUP.md)
