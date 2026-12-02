# Install CodeMind on Windows

CodeMind 0.9.1 targets Windows 10/11 x64. The validation environment is Windows 11. **CodeMind** installs for the current user and adds Start menu and desktop shortcuts. It ships a dedicated Node.js runtime for analysis and MCP. Install Git separately if you want branch and commit history or Git diffs.

## Installer and portable build

1. Obtain the installer or portable zip and its `SHA256SUMS.txt` from the prepared distribution. Publication on GitHub Releases is pending.
2. Compare the chosen artifact's SHA-256 to the distributed checksum. Windows PowerShell's `Get-FileHash -Algorithm SHA256` is one option.
3. Run `CodeMind-0.9.1-Setup-x64.exe` and choose an install folder. Launch **CodeMind** from Start.
4. For portable use, extract the entire `CodeMind-0.9.1-Portable-x64.zip` and open `CodeMind.exe` from the extracted folder. Keep its sibling files in place.

The artifacts are unsigned. Windows may display a security warning. Use your organization's trusted software distribution process when Windows or device policy blocks the file.

## Data, updates and removal

Recent projects and preferences live under `%APPDATA%\CodeMind`. Project indexes, baselines, validation history and collaboration data live in that project's `.codemind` folder. The project registration menu removes the recent entry. Each workspace retains its own source and records.

To replace an installation at the same path, exit desktop and agent processes that are using the bundled runtime and run the newer installer. A project's MCP registration points at the installed Node and server files. If the install path moves, use **Agent Hub → Preview update** and open a new agent session.

Mindy starts disabled after upgrading from 0.9.0. The profile and project records remain in the same locations. [Desktop Companion settings](DESKTOP_COMPANION.md)

Updating from 0.8 can rebuild the index because 0.9 includes the bundled TypeScript standard declarations. Review any stale evidence and revalidate the current snapshot. CodeMind retains the recorded decisions and reports.

Use Windows **Installed apps** or the installer-created uninstaller to remove the app. Project files and local app data are retained. After removal, any agent still configured to use that installation needs an updated or removed CodeMind entry.

## Build from source

Use Node.js 24 on 64-bit Windows. Run `npm ci`, then `npm run dist:win`. The build verifies the pinned official Node binary's SHA-256 and writes the installer, portable zip, checksums and artifact metadata to `release/0.9.1/`. Build tools and source CLI usage are described in the [repository README](../README.md).

See [third-party notices](../THIRD_PARTY_NOTICES), [desktop architecture](DESKTOP_ARCHITECTURE.md), and [recorded validation](0.9_VALIDATION.md).
