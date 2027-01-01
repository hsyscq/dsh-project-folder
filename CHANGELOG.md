# Changelog

## 0.1.0

- First release.
- Asks for a project folder the first time a new session writes files.
- Create a new folder under the session's working directory, or choose an existing folder.
- Switches the session's working directory and guides the model to use relative paths inside the project folder.
- Choosing an existing folder uses DSH's platform directory picker, falling back to the in-app browser where only that backend exists.
- Never writes without asking: waits up to 10 seconds for a Web client, then refuses with guidance; a dialog left open across a page reload is kept for 30 seconds.
- Absolute paths outside the project folder are rejected on every later write, edit and `apply_patch` (including paths in patch headers).
- Accessible dialog (focus trap and restore, `aria-describedby`, `aria-busy`, Esc), theme-token colors, and clear errors for failed cancel and concurrent answers.
- Repository metadata in `package.json`; the default README is Chinese, with English in `README.en.md`.
