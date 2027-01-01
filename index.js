/**
 * dsh-project-folder — Host half.
 *
 * On the first file-creating tool call of a new ordinary session, this plugin
 * holds the call, asks the connected Web client to show a project-folder
 * dialog, then switches the session's working directory into the chosen
 * folder and lets the original call continue.
 */
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export const name = 'dsh-project-folder'
export const inject = ['tools', 'workingDirectory', 'webServer', 'systemPrompt']

const API_PREFIX = '/api/dsh-project-folder'
const CSRF_HEADER = 'x-dsh-plugin'
const CSRF_VALUE = 'dsh-project-folder'
const MAX_BODY_BYTES = 16 * 1024
const SSE_KEEPALIVE_MS = 25000
const SSE_DISCONNECT_GRACE_MS = 30000
const SSE_CLIENT_WAIT_MS = 10000

/** Tools that create or modify files and therefore trigger the first-write dialog. */
const WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])
/** Tool argument holding a file path, used to catch absolute paths outside the chosen folder. */
const ARG_PATH_FIELDS = {
  write: 'file_path',
  edit: 'file_path',
  str_replace_editor: 'path',
}

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Delete File|Move to):[ \t]*(.+?)[ \t]*$/gm

const GUIDANCE = [
  '## Project folder dialog',
  'In a newly started ordinary session (not resumed, forked, or a subagent), the first file-creating tool call shows the user a one-time dialog to name a project folder; the session working directory is switched into that folder before the write runs.',
  'Prefer relative paths in write, edit and apply_patch. Do not create the project folder yourself, do not change the working directory yourself, and do not ask the user for a folder name in chat; the dialog handles it.',
  'If a file call is rejected by that dialog or by the plugin (for example because the user cancelled or the path is outside the project folder), follow the denial message and do not retry automatically in a loop.',
].join('\n')

function sendJson(res, status, payload) {
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function failure(code, message) {
  return { ok: false, error: { code, message: message ?? code } }
}

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  } catch {
    // The connection is going away; the close handler removes the client.
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    let finished = false
    const chunks = []
    const fail = (error) => {
      if (finished) return
      finished = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (finished) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        fail(Object.assign(new Error('request body too large'), { code: 'BODY_TOO_LARGE' }))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (finished) return
      finished = true
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        const parsed = raw.length > 0 ? JSON.parse(raw) : {}
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('invalid request body'), { code: 'BAD_REQUEST' }))
          return
        }
        resolve(parsed)
      } catch {
        reject(Object.assign(new Error('invalid JSON'), { code: 'BAD_REQUEST' }))
      }
    })
    req.on('error', (error) => fail(error))
    req.on('aborted', () => fail(Object.assign(new Error('request aborted'), { code: 'BAD_REQUEST' })))
    // 'close' also fires after a normal 'end'; only an early close is a failure.
    req.on('close', () => fail(Object.assign(new Error('request closed'), { code: 'BAD_REQUEST' })))
  })
}

/** Validate a single new folder name (not a path). */
function validateFolderName(raw) {
  if (typeof raw !== 'string') return { code: 'INVALID_NAME' }
  const name = raw.trim()
  if (name.length === 0) return { code: 'EMPTY_NAME' }
  if (name.length > 200) return { code: 'INVALID_NAME' }
  if (name === '.' || name === '..') return { code: 'INVALID_NAME' }
  if (INVALID_NAME_CHARS.test(name)) return { code: 'INVALID_NAME' }
  if (name.endsWith('.')) return { code: 'INVALID_NAME' }
  if (WINDOWS_RESERVED_NAME.test(name)) return { code: 'INVALID_NAME' }
  return { code: null, name }
}

function isInsideDir(parent, child) {
  let p = path.resolve(parent)
  let c = path.resolve(child)
  if (process.platform === 'win32') {
    p = p.toLowerCase()
    c = c.toLowerCase()
  }
  const rel = path.relative(p, c)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/** File paths a call targets; apply_patch carries them in its patch text. */
function targetedPaths(exec) {
  const args = exec.arguments !== null && typeof exec.arguments === 'object' ? exec.arguments : undefined
  if (args === undefined) return []
  if (exec.name === 'apply_patch') {
    if (typeof args.input !== 'string') return []
    const paths = []
    for (const match of args.input.matchAll(PATCH_HEADER)) paths.push(match[1])
    return paths
  }
  const field = ARG_PATH_FIELDS[exec.name]
  const value = field === undefined ? undefined : args[field]
  return typeof value === 'string' && value.length > 0 ? [value] : []
}

/**
 * After the working directory changed, a subsequent write/edit/apply_patch
 * with an absolute path that points outside the project folder would still
 * land in the old location. Reject that call with an instruction to retry
 * relatively.
 */
function absolutePathDenial(exec, projectFolder) {
  for (const value of targetedPaths(exec)) {
    if (!path.isAbsolute(value)) continue
    const resolved = path.resolve(value)
    if (isInsideDir(projectFolder, resolved)) continue
    return `The project folder for this session is now ${JSON.stringify(projectFolder)}, but this call targeted ${JSON.stringify(value)} outside it. Retry the same operation with a relative path such as "src/app.js" (it resolves inside the project folder), or with a path inside ${JSON.stringify(projectFolder)}.`
  }
  return null
}

export function apply(ctx) {
  /** Sessions created before the plugin loaded are resumed/old sessions and are never prompted. */
  const loadedAt = Date.now()
  /** Project folder chosen for each session in this process. */
  const projectFolders = new Map()
  /** Pending dialog requests by request id and by session id. */
  const pendingById = new Map()
  const pendingBySession = new Map()
  /** Open Server-Sent Events responses. */
  const sseClients = new Set()
  /** Pending waitForClient() wake-up callbacks. */
  const clientWaiters = new Set()
  let disposed = false
  let disconnectTimer = null

  /**
   * A pending dialog is useless without a client that can show it. Give a
   * refreshing page a moment to reconnect, then cancel instead of hanging the
   * write call forever.
   */
  function scheduleDisconnectCancel() {
    if (disconnectTimer !== null) return
    disconnectTimer = setTimeout(() => {
      disconnectTimer = null
      if (disposed || sseClients.size > 0) return
      for (const pending of [...pendingById.values()]) settle(pending, { kind: 'cancel' })
    }, SSE_DISCONNECT_GRACE_MS)
    if (typeof disconnectTimer.unref === 'function') disconnectTimer.unref()
  }

  function clientConnected() {
    if (disconnectTimer !== null) {
      clearTimeout(disconnectTimer)
      disconnectTimer = null
    }
    for (const wake of [...clientWaiters]) wake()
  }

  /**
   * Wait briefly for a Web client to connect so it can show the dialog. The
   * dialog exists only in the Web GUI; without a client we refuse rather than
   * letting the write pass unasked.
   */
  function waitForClient(signal) {
    if (sseClients.size > 0) return Promise.resolve(true)
    if (signal?.aborted) return Promise.resolve(false)
    return new Promise((resolve) => {
      let done = false
      const finish = (connected) => {
        if (done) return
        done = true
        clearTimeout(timer)
        clientWaiters.delete(wake)
        signal?.removeEventListener('abort', onAbort)
        resolve(connected)
      }
      const wake = () => finish(sseClients.size > 0)
      const onAbort = () => finish(false)
      const timer = setTimeout(() => finish(false), SSE_CLIENT_WAIT_MS)
      if (typeof timer.unref === 'function') timer.unref()
      clientWaiters.add(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  function publicRequest(pending) {
    return { id: pending.id, sessionId: pending.sessionId, base: pending.base }
  }

  function broadcast(event, data) {
    for (const client of sseClients) sendSse(client.res, event, data)
  }

  function settle(pending, outcome) {
    if (pending.settled) return false
    pending.settled = true
    pending.outcome = outcome
    pendingById.delete(pending.id)
    if (pendingBySession.get(pending.sessionId) === pending) pendingBySession.delete(pending.sessionId)
    pending.resolve(outcome)
    broadcast('remove', { id: pending.id })
    return true
  }

  function createPending(session, base) {
    const pending = {
      id: randomUUID(),
      sessionId: session.id,
      base,
      waiters: 0,
      settled: false,
      resolving: false,
      outcome: null,
      resolve: null,
      promise: null,
    }
    pending.promise = new Promise((resolve) => { pending.resolve = resolve })
    pendingById.set(pending.id, pending)
    pendingBySession.set(session.id, pending)
    broadcast('upsert', publicRequest(pending))
    return pending
  }

  /**
   * Wait for the dialog outcome. If this caller is aborted while it is the
   * only waiter, the whole pending request is cancelled so the dialog closes.
   */
  function waitWithAbort(pending, signal) {
    if (signal?.aborted) {
      if (!pending.settled && pending.waiters === 0) settle(pending, { kind: 'cancel' })
      return Promise.resolve({ kind: 'aborted' })
    }
    pending.waiters += 1
    return new Promise((resolve) => {
      let done = false
      const finish = (outcome) => {
        if (done) return
        done = true
        pending.waiters -= 1
        signal?.removeEventListener('abort', onAbort)
        resolve(outcome)
      }
      const onAbort = () => {
        if (done) return
        if (!pending.settled && pending.waiters <= 1) settle(pending, { kind: 'cancel' })
        finish({ kind: 'aborted' })
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.promise.then((outcome) => finish(outcome))
    })
  }

  function resolveBase(session) {
    try {
      const base = ctx.workingDirectory.get(session)
      if (typeof base === 'string' && base.length > 0) return base
    } catch {
      // Fall through to the service default.
    }
    try {
      return ctx.workingDirectory.defaultDirectory
    } catch {
      return null
    }
  }

  function isNewOrdinarySession(header) {
    return typeof header.createdAt === 'number'
      && header.createdAt >= loadedAt
      && header.origin === undefined
      && header.isSeeded !== true
      && header.parentSession === undefined
  }

  // --- Tool gate -----------------------------------------------------------
  ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
    try {
      if (disposed) return next()
      if (!exec || !WRITE_TOOLS.has(exec.name)) return next()
      const session = exec.agent?.session
      const header = session?.header
      if (!session || !header) return next()

      // Once a project folder is chosen for this session, keep every later
      // call inside it: an absolute path elsewhere would bypass the switch.
      const projectFolder = projectFolders.get(session.id)
      if (projectFolder !== undefined) {
        const denial = absolutePathDenial(exec, projectFolder)
        if (denial !== null) return { kind: 'deny', reason: denial }
        return next()
      }
      if (!isNewOrdinarySession(header)) return next()
      const base = resolveBase(session)
      if (base === null) return next()

      // Never let a write pass without asking. Give a Web client a moment to
      // connect; if none does, deny with instructions instead of writing.
      if (sseClients.size === 0) {
        const connected = await waitForClient(exec.signal)
        if (exec.signal?.aborted) return { kind: 'cancel' }
        if (!connected) {
          return {
            kind: 'deny',
            reason: 'The project-folder dialog is shown only in the DeepSeek Harness Web GUI, and no Web client is connected to this host right now, so this new session could not ask the user for a project folder. Nothing was written. Tell the user to open the DeepSeek Harness Web GUI for this host (refresh the page if it is already open), then retry this tool call once; do not retry automatically in a loop.',
          }
        }
      }

      let pending = pendingBySession.get(session.id)
      if (pending === undefined || pending.settled) {
        pending = createPending(session, base)
      }

      const outcome = await waitWithAbort(pending, exec.signal)
      if (outcome.kind === 'aborted') return { kind: 'cancel' }
      if (outcome.kind === 'cancel') {
        return {
          kind: 'deny',
          reason: 'The user cancelled project-folder selection, so this file operation was not executed and the project folder is still unset. Do not retry automatically; wait until the user asks you to create or edit the project file again.',
        }
      }

      let chosenFolder
      try {
        chosenFolder = await ctx.workingDirectory.set(exec.agent, outcome.path, exec.signal)
      } catch (error) {
        if (exec.signal?.aborted) return { kind: 'cancel' }
        return {
          kind: 'deny',
          reason: `Could not switch the working directory to ${JSON.stringify(outcome.path)}: ${error?.message ?? String(error)}`,
        }
      }
      projectFolders.set(session.id, chosenFolder)

      const denial = absolutePathDenial(exec, chosenFolder)
      if (denial !== null) return { kind: 'deny', reason: denial }
      return next()
    } catch (error) {
      console.warn(`[dsh-project-folder] pre-execute gate failed: ${error?.message ?? String(error)}`)
      return next()
    }
  }), 'project-folder tool gate')

  // --- Prompt guidance -----------------------------------------------------
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'project-folder-dialog',
    order: 65.5,
    interpolate: false,
    text: GUIDANCE,
  }), 'project-folder prompt guidance')

  // --- HTTP routes ---------------------------------------------------------
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_PREFIX}/events`,
    handler(req, res) {
      if (req.method !== 'GET') {
        sendJson(res, 405, failure('METHOD_NOT_ALLOWED', 'Use GET.'))
        return
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write(': connected\n\n')
      sendSse(res, 'snapshot', { requests: [...pendingById.values()].map(publicRequest) })
      const client = { res }
      sseClients.add(client)
      clientConnected()
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          // Closed sockets are cleaned up below.
        }
      }, SSE_KEEPALIVE_MS)
      if (typeof keepAlive.unref === 'function') keepAlive.unref()
      let cleaned = false
      const cleanup = () => {
        if (cleaned) return
        cleaned = true
        clearInterval(keepAlive)
        sseClients.delete(client)
        scheduleDisconnectCancel()
      }
      req.on('close', cleanup)
      res.on('close', cleanup)
    },
  }), 'project-folder event stream')

  async function handleResolve(req, res) {
    if (req.method !== 'POST') {
      sendJson(res, 405, failure('METHOD_NOT_ALLOWED', 'Use POST.'))
      return
    }
    if (req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      sendJson(res, 403, failure('FORBIDDEN', 'Missing plugin header.'))
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      const status = error?.code === 'BODY_TOO_LARGE' ? 413 : 400
      sendJson(res, status, failure(error?.code === 'BODY_TOO_LARGE' ? 'BODY_TOO_LARGE' : 'BAD_REQUEST', 'Invalid request body.'))
      return
    }
    const requestId = typeof body.requestId === 'string' ? body.requestId : ''
    const pending = pendingById.get(requestId)
    if (pending === undefined) {
      sendJson(res, 404, failure('NO_REQUEST', 'This dialog is no longer pending.'))
      return
    }
    if (body.action === 'cancel') {
      settle(pending, { kind: 'cancel' })
      sendJson(res, 200, { ok: true })
      return
    }
    if (pending.resolving) {
      sendJson(res, 409, failure('BUSY', 'Another answer for this dialog is still being processed.'))
      return
    }
    if (body.action === 'create') {
      const checked = validateFolderName(body.name)
      if (checked.code !== null) {
        const status = checked.code === 'INVALID_NAME' || checked.code === 'EMPTY_NAME' ? 400 : 422
        sendJson(res, status, failure(checked.code))
        return
      }
      const target = path.join(pending.base, checked.name)
      pending.resolving = true
      try {
        try {
          await fs.mkdir(target)
        } catch (error) {
          if (error?.code === 'EEXIST') {
            sendJson(res, 409, failure('EXISTS'))
            return
          }
          sendJson(res, 500, failure('IO', `Could not create the folder: ${error?.message ?? String(error)}`))
          return
        }
        if (pending.settled) {
          // The dialog was cancelled while mkdir was in flight: undo our folder.
          try {
            await fs.rmdir(target)
          } catch {
            // Leave it if it is not empty.
          }
          sendJson(res, 409, failure('CANCELLED'))
          return
        }
        settle(pending, { kind: 'created', path: target })
        sendJson(res, 200, { ok: true, path: target })
      } finally {
        if (!pending.settled) pending.resolving = false
      }
      return
    }
    if (body.action === 'existing') {
      const raw = typeof body.path === 'string' ? body.path.trim() : ''
      if (raw.length === 0 || !path.isAbsolute(raw)) {
        sendJson(res, 400, failure('INVALID_PATH'))
        return
      }
      const target = path.resolve(raw)
      pending.resolving = true
      try {
        let info
        try {
          info = await fs.stat(target)
        } catch {
          sendJson(res, 404, failure('NOT_FOUND'))
          return
        }
        if (!info.isDirectory()) {
          sendJson(res, 409, failure('NOT_DIR'))
          return
        }
        if (pending.settled) {
          sendJson(res, 409, failure('CANCELLED'))
          return
        }
        settle(pending, { kind: 'existing', path: target })
        sendJson(res, 200, { ok: true, path: target })
      } finally {
        if (!pending.settled) pending.resolving = false
      }
      return
    }
    sendJson(res, 400, failure('INVALID_ACTION'))
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${API_PREFIX}/resolve`,
    handler(req, res) {
      handleResolve(req, res).catch((error) => {
        console.warn(`[dsh-project-folder] resolve failed: ${error?.message ?? String(error)}`)
        sendJson(res, 500, failure('IO'))
      })
    },
  }), 'project-folder dialog answers')

  // --- Disposal ------------------------------------------------------------
  ctx.effect(() => () => {
    disposed = true
    if (disconnectTimer !== null) {
      clearTimeout(disconnectTimer)
      disconnectTimer = null
    }
    for (const pending of [...pendingById.values()]) settle(pending, { kind: 'cancel' })
    for (const client of [...sseClients]) {
      try {
        client.res.end()
      } catch {
        // Already closed.
      }
    }
    sseClients.clear()
    for (const wake of [...clientWaiters]) wake()
  }, 'project-folder lifecycle')
}
