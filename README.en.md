# dsh-project-folder

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) plugin that asks for a project folder the first time a new session writes files, so work from different projects stays separated.

[中文说明](README.md)

## What it does

- On a brand-new session, the first write-type tool call (`write`, `edit`, `apply_patch`, `str_replace_editor`) opens a dialog before anything is written.
- **Name a new folder**: type a name and click **Create folder & continue**. The folder is created inside the session's current working directory (by default the directory the session started in, e.g. `D:\dafeiyu`), and becomes the session's working directory.
- **Reuse an existing folder**: click **Choose existing folder…**. The platform folder picker (DSH's directory picker service) opens and the confirmed folder becomes the session's working directory. Where the host only offers an in-app browser, the dialog falls back to a folder list with breadcrumb navigation and **Use this folder**.
- After a choice is made, the plugin tells the model to use relative paths, so files land in the chosen project folder instead of the workspace root. Every later write call (`write`/`edit`/`str_replace_editor` file paths, or the paths in `apply_patch` patch headers) that uses an absolute path outside the project folder is rejected with a retry hint.
- **Cancel** stops the current write, and the next write asks again. Each new session is asked once.
- Does not change the sandbox root, does not copy or move existing content, and never changes the folder used by other sessions. Reopened old sessions, forks, subagents, and side sessions are not asked.

## Installation

Requirements: DSH Web client, DSH version `>=0.4.0-rc.2 <0.5.0`. No third-party dependencies, no build step, no configuration.

1. Open DSH's **Plugin Manager** (or the plugin market UI, once published there).
2. Install this folder as a bundle (local folder or GitHub source `https://github.com/hsyscq/dsh-project-folder`), then enable it if it is not enabled automatically.
3. Reload the DSH Web page. No restart of the DSH backend is needed beyond what the plugin manager reports.

You can also ask your DSH agent to install the bundle with its plugin manager tool, pointing at this folder.

After enabling, the plugin registers two Host routes under `/api/dsh-project-folder/` (`GET /events` for the dialog event stream and `POST /resolve` for the user's answer). All traffic stays on the local DSH server; nothing is sent to the network.

## Behavior details

- **When the question appears**: only for sessions created after the plugin was loaded, that are not forks, subagents, side sessions, or rewinds, and only on the first file-writing tool call of that session. A connected DSH Web client is required to show the dialog (see Limitations).
- **Dialog**: shows the session's current working directory, a folder-name input with a live path preview, **Create folder & continue**, **Choose existing folder…**, and **Cancel**. It is keyboard accessible (focus stays inside the dialog, is returned when it closes, and Esc cancels or goes back). The in-app browser view lists subfolders, supports breadcrumb navigation, and has **Use this folder**, **Back**, and **Cancel**.
- **Folder name rules**: no `< > : " / \ | ? *` or control characters, no trailing dot or space, not `.` or `..`, at most 200 characters, and no Windows reserved names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`).
- **Errors**: an existing folder with the same name, an invalid name, an unreadable directory, a failed `mkdir`, a failed cancel request, or an answer already being processed are reported inside the dialog; nothing is written until a folder is chosen or the write is cancelled.
- **Disabled or uninstalled**: the dialog no longer appears and sessions keep DSH's default working-directory behavior. Any folder already created by the plugin is left on disk.
- **Limitations**: the dialog is a Web client UI (DSH desktop/Web GUI). If no Web client is connected to the event stream when a write happens, the plugin waits about 10 seconds for a page to connect; if none does, the write is refused with a hint to open or reload the Web page, so nothing is written without asking. If the page disconnects while the dialog is open, the request is kept for about 30 seconds for a reconnect, then cancelled and the write refused. Choosing an existing folder only switches the session's working directory; it does not create, copy, or delete files.

## Files

- `index.js` — Host half: write-tool gate, `workingDirectory` switch, event stream, and resolve endpoint.
- `client.js` — Web client half: the folder-name / existing-folder dialog rendered in the shell overlay.
- `cordis.patch.yml` — bundle patch that inserts the plugin.
- `locale/` — plugin market metadata (English and Chinese).
- `docs/` — feature image used by the plugin details page.

## License

MIT — see [LICENSE](LICENSE).
