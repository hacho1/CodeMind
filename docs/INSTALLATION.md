# Install CodeMind on Windows

CodeMind 1.0.2 is packaged for Windows x64. The verification environment is Windows 11 x64. Windows 10 remains unverified. **CodeMind** installs for the current user and adds Start menu and desktop shortcuts. It ships a dedicated Node.js runtime for analysis and MCP. Install Git separately if you want branch and commit history or Git diffs.

## Installer and portable build

1. Obtain the installer or portable zip and its `SHA256SUMS.txt` from the prepared distribution. Publication on GitHub Releases is pending.
2. Compare the chosen artifact's SHA-256 to the distributed checksum. Windows PowerShell's `Get-FileHash -Algorithm SHA256` is one option.
3. Run `CodeMind-1.0.2-Setup-x64.exe` and choose an install folder. Launch **CodeMind** from Start.
4. For portable use, extract the entire `CodeMind-1.0.2-Portable-x64.zip` and open `CodeMind.exe` from the extracted folder. Keep its sibling files in place.

The artifacts are unsigned. Windows may display a security warning. Use your organization's trusted software distribution process when Windows or device policy blocks the file.

## Data, updates and removal

Recent projects and preferences live under `%APPDATA%\CodeMind`. Project indexes, baselines, validation history and collaboration data live in that project's `.codemind` folder. The project registration menu removes the recent entry. Each workspace retains its own source and records.

To replace an installation at the same path, exit desktop and agent processes that are using the bundled runtime and run the newer installer. A project's MCP registration points at the installed Node and server files. If the install path moves, use **Agent Hub → Preview update** and open a new agent session.

The 1.0.1 to 1.0.2 installer update uses the same profile and project record locations. An existing profile supplies its saved language, theme, Mindy preferences and appearance. It starts in Expert Mode when it has no saved mode. Review and refresh any evidence the updated analysis reports as stale. [Desktop Companion settings](DESKTOP_COMPANION.md) · [Update validation](1.0.2_VALIDATION.md)

Updating from 0.8 can rebuild the index because 0.9 includes the bundled TypeScript standard declarations. Review any stale evidence and revalidate the current snapshot. CodeMind retains the recorded decisions and reports.

Use Windows **Installed apps** or the installer-created uninstaller to remove the app. Project files and local app data are retained. After removal, any agent still configured to use that installation needs an updated or removed CodeMind entry.

If the installed executable remains locked, the 1.0.1 uninstaller stops before removing the application. Close the processes using CodeMind and run the uninstaller again.

## Build from source

Use Node.js 24 on 64-bit Windows. Run `npm ci`, then `npm run dist:win`. The build verifies the pinned official Node binary and license checksums and writes the installer, portable zip, checksums and artifact metadata to `release/1.0.1/`. Build tools and source CLI usage are described in the [repository README](../README.md).

See [third-party notices](../THIRD_PARTY_NOTICES), [desktop architecture](DESKTOP_ARCHITECTURE.md), and [recorded validation](1.0.1_VALIDATION.md).
