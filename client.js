/* global window, fetch, EventSource */
/**
 * dsh-project-folder — Client half.
 *
 * Listens to the Host event stream and shows a project-folder dialog over the
 * shell the first time a new session writes files. A request stays pending
 * until the user creates a new folder under the session's base directory (in
 * the Web GUI), chooses an existing folder, or cancels the write.
 */
;(function () {
  'use strict'

  var PLUGIN_ID = 'dsh-project-folder'
  var API = '/api/dsh-project-folder'
  var NS = 'project-folder'
  var CSRF_HEADER = 'x-dsh-plugin'
  var CSRF_VALUE = 'dsh-project-folder'

  var DICT = {
    en: {
      title: 'Name your project folder',
      desc: 'This is the first file change in this session. Enter a name to create a project folder under {base}, or choose an existing folder.',
      label: 'Folder name',
      placeholder: 'e.g. my-project',
      preview: 'Will create: {path}',
      create: 'Create folder & continue',
      chooseExisting: 'Choose existing folder…',
      picking: 'Waiting for the system folder picker…',
      cancel: 'Cancel',
      close: 'Close',
      browseTitle: 'Choose an existing folder',
      browseDesc: 'Browse to the folder you want to use as this session\'s project folder.',
      crumbsLabel: 'Folder path',
      select: 'Use this folder',
      back: 'Back',
      loading: 'Reading folders…',
      empty: 'No subfolders here.',
      truncated: 'Only part of this folder is listed. Open a subfolder to continue, or choose this folder.',
      'error.EMPTY_NAME': 'Enter a folder name first.',
      'error.INVALID_NAME': 'That is not a valid folder name. Avoid < > : " / \\ | ? * and names ending with a dot, and do not use reserved names like CON.',
      'error.EXISTS': 'A folder with that name already exists here. Pick another name, or choose the existing folder.',
      'error.INVALID_PATH': 'That folder path is not valid.',
      'error.NOT_FOUND': 'That folder does not exist or cannot be read.',
      'error.NOT_DIR': 'That path is not a folder.',
      'error.IO': 'Could not create the folder. Check the name and permissions, then try again.',
      'error.NO_REQUEST': 'This dialog has expired. The next file change will ask again.',
      'error.UNAVAILABLE': 'Folder browsing is not available in this client. Type a new folder name instead.',
      'error.FORBIDDEN': 'The local plugin service refused the request. Reload the page and try again.',
      'error.BAD_REQUEST': 'The request could not be sent. Please try again.',
      'error.NETWORK': 'Could not reach the local plugin service. Check that DSH is running, then try again.',
      'error.BUSY': 'Another action is still in progress. Wait a moment and try again.',
      'error.CANCELLED': 'This dialog was cancelled before the action finished. The next file change will ask again.',
    },
    zh: {
      title: '为新项目命名文件夹',
      desc: '这是本会话第一次写入文件。输入文件夹名称，将在 {base} 下创建项目文件夹；也可以选择已有文件夹。',
      label: '文件夹名称',
      placeholder: '例如 my-project',
      preview: '将创建：{path}',
      create: '创建并继续',
      chooseExisting: '选择已有文件夹…',
      picking: '请在弹出的系统窗口中选择文件夹…',
      cancel: '取消',
      close: '关闭',
      browseTitle: '选择已有文件夹',
      browseDesc: '浏览并选择要作为本会话项目文件夹的目录。',
      crumbsLabel: '文件夹路径',
      select: '使用此文件夹',
      back: '返回',
      loading: '正在读取文件夹…',
      empty: '此目录下没有子文件夹。',
      truncated: '仅列出了部分文件夹。可进入子文件夹继续查看，或直接选择当前文件夹。',
      'error.EMPTY_NAME': '请先输入文件夹名称。',
      'error.INVALID_NAME': '文件夹名称无效：不能包含 < > : " / \\ | ? *，不能以点结尾，也不能使用 CON 等系统保留名。',
      'error.EXISTS': '此位置已有同名文件夹。请换一个名称，或选择已有文件夹。',
      'error.INVALID_PATH': '文件夹路径无效。',
      'error.NOT_FOUND': '文件夹不存在或无法读取。',
      'error.NOT_DIR': '所选路径不是文件夹。',
      'error.IO': '创建文件夹失败，请检查名称和权限后重试。',
      'error.NO_REQUEST': '此弹窗已失效，下次写入文件时会重新询问。',
      'error.UNAVAILABLE': '当前客户端不支持浏览文件夹，请直接输入新文件夹名称。',
      'error.FORBIDDEN': '本地插件服务拒绝了请求，请刷新页面后重试。',
      'error.BAD_REQUEST': '请求无法发送，请重试。',
      'error.NETWORK': '无法连接本地插件服务，请确认 DSH 正在运行后重试。',
      'error.BUSY': '上一个操作仍在处理中，请稍候再试。',
      'error.CANCELLED': '操作完成前弹窗已被取消，下次写入文件时会重新询问。',
    },
  }

  var CSS = [
    '.dshpf-overlay{position:fixed;inset:0;z-index:10100;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.45));pointer-events:auto;box-sizing:border-box}',
    '.dshpf-modal{width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;padding:20px;border-radius:14px;background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));box-shadow:0 18px 48px var(--dsw-alias-bg-mask-1,rgba(0,0,0,.28));font-family:inherit;font-size:14px;line-height:1.5}',
    '.dshpf-modal:focus{outline:none}',
    '.dshpf-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:6px}',
    '.dshpf-title{margin:0;font-size:17px;font-weight:600;line-height:1.35;word-break:break-word}',
    '.dshpf-close{appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;margin:-2px -4px 0 0;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5b6470);cursor:pointer}',
    '.dshpf-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328)}',
    '.dshpf-close:disabled{opacity:.45;cursor:default}',
    '.dshpf-desc{margin:0 0 14px;color:var(--dsw-alias-label-secondary,#5b6470);font-size:13px;word-break:break-word}',
    '.dshpf-desc code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;background:var(--dsw-alias-bg-layer-2,#f0f2f5);padding:1px 5px;border-radius:4px;word-break:break-all}',
    '.dshpf-label{display:block;margin:0 0 6px;font-size:13px;font-weight:600}',
    '.dshpf-input{display:block;width:100%;box-sizing:border-box;height:38px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.2));border-radius:8px;background:var(--dsw-alias-bg-base,#ffffff);color:inherit;font:inherit;outline:none}',
    '.dshpf-input:focus{border-color:var(--dsw-alias-brand-primary,#247bbf);outline:2px solid var(--dsw-alias-brand-primary,#247bbf);outline-offset:1px}',
    '.dshpf-input:disabled{opacity:.6}',
    '.dshpf-input::placeholder{color:var(--dsw-alias-label-secondary,#8b95a1);opacity:.85}',
    '.dshpf-preview{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#5b6470);word-break:break-all}',
    '.dshpf-error{margin:10px 0 0;padding:8px 10px;border-radius:8px;font-size:13px;color:var(--dsw-alias-label-primary,#b42318);background:var(--dsw-alias-state-error-primary,rgba(220,38,38,.10));border:1px solid var(--dsw-alias-state-error-secondary,rgba(220,38,38,.28));word-break:break-word}',
    '.dshpf-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;align-items:center}',
    '.dshpf-btn{appearance:none;cursor:pointer;border:1px solid transparent;border-radius:8px;min-height:36px;padding:6px 14px;font:inherit;font-size:13px;font-weight:600;line-height:1.3;white-space:nowrap;box-sizing:border-box}',
    '.dshpf-btn:disabled{opacity:.5;cursor:default}',
    '.dshpf-btn:focus-visible,.dshpf-close:focus-visible,.dshpf-crumb:focus-visible,.dshpf-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#247bbf);outline-offset:2px}',
    '.dshpf-btn-primary{background:var(--dsw-alias-brand-primary,#247bbf);color:var(--dsw-alias-label-on-color,#ffffff)}',
    '.dshpf-btn-primary:hover:not(:disabled){filter:brightness(1.08)}',
    '.dshpf-btn-secondary{background:var(--dsw-alias-bg-layer-2,#f0f2f5);color:var(--dsw-alias-label-primary,#1f2328);border-color:var(--dsw-alias-border-l1,rgba(0,0,0,.12))}',
    '.dshpf-btn-secondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}',
    '.dshpf-btn-ghost{background:transparent;color:var(--dsw-alias-label-secondary,#5b6470);margin-left:auto}',
    '.dshpf-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328)}',
    '.dshpf-crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:2px;margin:0 0 6px;font-size:12px;color:var(--dsw-alias-label-secondary,#5b6470);min-height:20px}',
    '.dshpf-crumb{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;padding:2px 4px;border-radius:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.dshpf-crumb:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328)}',
    '.dshpf-crumb:disabled{opacity:.6;cursor:default}',
    '.dshpf-crumb-sep{opacity:.6;padding:0 1px}',
    '.dshpf-current{margin:0 0 8px;font-size:12px;color:var(--dsw-alias-label-secondary,#5b6470);word-break:break-all}',
    '.dshpf-list{list-style:none;margin:0;padding:2px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:8px;max-height:220px;overflow:auto;background:var(--dsw-alias-bg-base,#ffffff)}',
    '.dshpf-item{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;appearance:none;border:0;background:transparent;color:inherit;font:inherit;text-align:left;padding:8px 10px;border-radius:6px;cursor:pointer;min-height:36px}',
    '.dshpf-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}',
    '.dshpf-item:disabled{opacity:.6;cursor:default}',
    '.dshpf-item-icon{flex:none;display:inline-flex;width:16px;height:16px;color:var(--dsw-alias-label-secondary,#5b6470)}',
    '.dshpf-item-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.dshpf-empty{padding:16px 10px;margin:0;font-size:13px;color:var(--dsw-alias-label-secondary,#5b6470);text-align:center;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:8px}',
    '.dshpf-note{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#5b6470)}',
  ].join('\n')

  function currentSessionIdOf(ctx) {
    try {
      var workspace = ctx.get('uiWorkspace')
      var selection = workspace && workspace.selection
      if (selection && typeof selection.getSnapshot === 'function') {
        var snapshot = selection.getSnapshot()
        if (snapshot) {
          var id = snapshot.sessionId || snapshot.current || (snapshot.session && snapshot.session.id)
          if (typeof id === 'string' && id.length > 0) return id
        }
      }
    } catch (error) { /* optional service */ }
    try {
      var sessions = ctx.get('sessions')
      var list = sessions && sessions.list
      if (list && typeof list.getSnapshot === 'function') {
        var current = list.getSnapshot()
        var currentId = current && (current.selectedSessionId || current.currentSessionId)
        if (typeof currentId === 'string' && currentId.length > 0) return currentId
      }
    } catch (error) { /* optional service */ }
    return null
  }

  function joinDisplay(base, name) {
    var trimmedBase = String(base).replace(/[\\/]+$/, '')
    var sep = trimmedBase.indexOf('\\') !== -1 || /^[A-Za-z]:/.test(trimmedBase) ? '\\' : '/'
    return trimmedBase + sep + name
  }

  window.__ModuleLoader__.load({
    id: PLUGIN_ID,
    factory: function (require) {
      var React = require('react')
      var h = React.createElement
      var useState = React.useState
      var useEffect = React.useEffect
      var useRef = React.useRef
      var useCallback = React.useCallback
      var useSyncExternalStore = React.useSyncExternalStore

      function folderIcon() {
        return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, style: { display: 'block' } },
          h('path', {
            d: 'M2 4.5c0-.55.45-1 1-1h2.6c.3 0 .58.12.79.33l1.38 1.37h4.73c.55 0 1 .45 1 1v5.3c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1z',
            fill: 'currentColor',
          }))
      }

      function closeIcon() {
        return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, style: { display: 'block' } },
          h('path', {
            d: 'M3.5 3.5l9 9m0-9l-9 9',
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
          }))
      }

      function createDialog(ctx) {
        function translate(key, params) {
          try {
            return ctx.locale.bind(NS)(key, params)
          } catch (error) {
            return key
          }
        }

        function useLocaleRevision() {
          return useSyncExternalStore(
            useCallback(function (onChange) {
              var locale = ctx.get('locale')
              if (locale && typeof locale.subscribe === 'function') return locale.subscribe(onChange)
              return function () {}
            }, []),
            useCallback(function () {
              var locale = ctx.get('locale')
              return locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot().revision : 0
            }, []),
            function () { return 0 })
        }

        function subscribeSession(onChange) {
          var stops = []
          try {
            var workspace = ctx.get('uiWorkspace')
            var selection = workspace && workspace.selection
            if (selection && typeof selection.subscribe === 'function') {
              var off = selection.subscribe(onChange)
              if (typeof off === 'function') stops.push(off)
            }
          } catch (error) { /* optional service */ }
          try {
            var sessions = ctx.get('sessions')
            var list = sessions && sessions.list
            if (list && typeof list.subscribe === 'function') {
              var offList = list.subscribe(onChange)
              if (typeof offList === 'function') stops.push(offList)
            }
          } catch (error) { /* optional service */ }
          return function () {
            for (var i = 0; i < stops.length; i += 1) {
              try { stops[i]() } catch (error) { /* ignore */ }
            }
          }
        }

        return function ProjectFolderDialog() {
          useLocaleRevision()
          var requestsState = useState(function () { return new Map() })
          var requests = requestsState[0]
          var setRequests = requestsState[1]
          var currentState = useState(function () { return currentSessionIdOf(ctx) })
          var currentId = currentState[0]
          var setCurrentId = currentState[1]
          var viewState = useState('name')
          var view = viewState[0]
          var setView = viewState[1]
          var nameState = useState('')
          var name = nameState[0]
          var setName = nameState[1]
          var busyState = useState(false)
          var busy = busyState[0]
          var setBusy = busyState[1]
          var errorState = useState(null)
          var errorKey = errorState[0]
          var setErrorKey = errorState[1]
          var listingState = useState(null)
          var listing = listingState[0]
          var setListing = listingState[1]
          var loadingState = useState(false)
          var listingLoading = loadingState[0]
          var setListingLoading = loadingState[1]
          var browseErrorState = useState(null)
          var browseErrorKey = browseErrorState[0]
          var setBrowseErrorKey = browseErrorState[1]
          var pickerOpenState = useState(false)
          var pickerOpen = pickerOpenState[0]
          var setPickerOpen = pickerOpenState[1]
          var inputRef = useRef(null)
          var modalRef = useRef(null)
          var loadSeqRef = useRef(0)

          var list = []
          requests.forEach(function (value) { list.push(value) })
          var visible = null
          if (currentId) {
            for (var i = 0; i < list.length; i += 1) {
              if (list[i].sessionId === currentId) { visible = list[i]; break }
            }
          }
          var activeId = visible ? visible.id : null
          var base = visible ? visible.base : ''
          var hasActive = activeId !== null

          // Live event stream from the Host: snapshot on connect/reconnect, upsert on new prompt, remove on settle.
          useEffect(function () {
            if (typeof EventSource === 'undefined') return undefined
            var source
            try {
              source = new EventSource(API + '/events')
            } catch (error) {
              return undefined
            }
            function parse(event) {
              try { return JSON.parse(event.data) } catch (error) { return null }
            }
            function onSnapshot(event) {
              var data = parse(event)
              if (!data || !Array.isArray(data.requests)) return
              var next = new Map()
              for (var j = 0; j < data.requests.length; j += 1) {
                var r = data.requests[j]
                if (r && typeof r.id === 'string') next.set(r.id, r)
              }
              setRequests(next)
            }
            function onUpsert(event) {
              var r = parse(event)
              if (!r || typeof r.id !== 'string') return
              setRequests(function (previous) {
                var next = new Map(previous)
                next.set(r.id, r)
                return next
              })
            }
            function onRemove(event) {
              var data = parse(event)
              if (!data || typeof data.id !== 'string') return
              setRequests(function (previous) {
                if (!previous.has(data.id)) return previous
                var next = new Map(previous)
                next.delete(data.id)
                return next
              })
            }
            source.addEventListener('snapshot', onSnapshot)
            source.addEventListener('upsert', onUpsert)
            source.addEventListener('remove', onRemove)
            return function () {
              source.removeEventListener('snapshot', onSnapshot)
              source.removeEventListener('upsert', onUpsert)
              source.removeEventListener('remove', onRemove)
              source.close()
            }
          }, [])

          useEffect(function () {
            function onChange() {
              var id = currentSessionIdOf(ctx)
              setCurrentId(id)
            }
            var stop = subscribeSession(onChange)
            onChange()
            return stop
          }, [])

          // Reset the form whenever another request becomes the visible one.
          useEffect(function () {
            loadSeqRef.current += 1
            setView('name')
            setName('')
            setErrorKey(null)
            setListing(null)
            setListingLoading(false)
            setBrowseErrorKey(null)
            setPickerOpen(false)
            setBusy(false)
          }, [activeId])

          useEffect(function () {
            if (view === 'name' && hasActive && !busy && inputRef.current) {
              try { inputRef.current.focus() } catch (error) { /* not focusable yet */ }
            } else if (view === 'browse' && hasActive && !busy && modalRef.current && !modalRef.current.contains(document.activeElement)) {
              try { modalRef.current.focus() } catch (error) { /* not focusable yet */ }
            }
          }, [view, activeId, busy, listing, listingLoading])

          // Return focus to where it was before the dialog opened.
          useEffect(function () {
            if (!hasActive) return undefined
            var previous = document.activeElement
            return function () {
              if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
                try { previous.focus() } catch (error) { /* element is gone */ }
              }
            }
          }, [hasActive])

          var busyRef = useRef(false)
          var cancelRef = useRef(null)
          useEffect(function () {
            if (!hasActive) return undefined
            function onKeyDown(event) {
              if (event.key === 'Tab') {
                var root = modalRef.current
                if (!root) return
                var nodes = root.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')
                if (nodes.length === 0) {
                  event.preventDefault()
                  try { root.focus() } catch (error) { /* ignore */ }
                  return
                }
                var first = nodes[0]
                var last = nodes[nodes.length - 1]
                var active = document.activeElement
                if (event.shiftKey && (active === first || !root.contains(active))) {
                  event.preventDefault()
                  try { last.focus() } catch (error) { /* ignore */ }
                } else if (!event.shiftKey && (active === last || !root.contains(active))) {
                  event.preventDefault()
                  try { first.focus() } catch (error) { /* ignore */ }
                }
                return
              }
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              if (busyRef.current) return
              if (view === 'browse') {
                setBrowseErrorKey(null)
                setView('name')
              } else if (cancelRef.current) {
                cancelRef.current()
              }
            }
            window.addEventListener('keydown', onKeyDown, true)
            return function () { window.removeEventListener('keydown', onKeyDown, true) }
          }, [hasActive, view])

          function errorText(code) {
            var known = ['EMPTY_NAME', 'INVALID_NAME', 'EXISTS', 'INVALID_PATH', 'NOT_FOUND', 'NOT_DIR', 'IO', 'NO_REQUEST', 'UNAVAILABLE', 'FORBIDDEN', 'BAD_REQUEST', 'NETWORK', 'BUSY', 'CANCELLED']
            return translate('error.' + (known.indexOf(code) !== -1 ? code : 'IO'))
          }

          async function postResolve(payload) {
            var response
            try {
              response = await fetch(API + '/resolve', {
                method: 'POST',
                headers: { 'content-type': 'application/json', [CSRF_HEADER]: CSRF_VALUE },
                body: JSON.stringify(payload),
              })
            } catch (error) {
              var networkError = new Error('network')
              networkError.code = 'NETWORK'
              throw networkError
            }
            var data = null
            try { data = await response.json() } catch (error) { data = null }
            if (!response.ok || !data || data.ok !== true) {
              var code = data && data.error && typeof data.error.code === 'string' ? data.error.code : 'IO'
              var failureError = new Error(code)
              failureError.code = code
              throw failureError
            }
            return data
          }

          async function submitCreate() {
            if (!visible || busy) return
            var value = name.trim()
            if (value.length === 0) { setErrorKey('EMPTY_NAME'); return }
            setBusy(true)
            setErrorKey(null)
            try {
              await postResolve({ requestId: visible.id, action: 'create', name: value })
              setName('')
            } catch (error) {
              setErrorKey(error && error.code ? error.code : 'NETWORK')
            } finally {
              setBusy(false)
            }
          }

          async function submitExisting() {
            if (!visible || busy || !listing) return
            setBusy(true)
            setErrorKey(null)
            try {
              await postResolve({ requestId: visible.id, action: 'existing', path: listing.path })
            } catch (error) {
              setErrorKey(error && error.code ? error.code : 'NETWORK')
            } finally {
              setBusy(false)
            }
          }

          async function doCancel() {
            if (!visible || busy) return
            setBusy(true)
            try {
              await postResolve({ requestId: visible.id, action: 'cancel' })
            } catch (error) {
              var code = error && error.code ? error.code : 'NETWORK'
              if (code === 'NO_REQUEST') {
                // Already settled elsewhere (another tab, expiry): drop it locally.
                var settledId = visible.id
                setRequests(function (previous) {
                  if (!previous.has(settledId)) return previous
                  var next = new Map(previous)
                  next.delete(settledId)
                  return next
                })
              } else {
                // On network failure the dialog stays open so the user can retry.
                setErrorKey(code)
              }
            } finally {
              setBusy(false)
            }
          }

          busyRef.current = busy
          cancelRef.current = doCancel

          async function loadDirectory(dirPath) {
            var workspace = null
            try { workspace = ctx.get('uiWorkspace') } catch (error) { workspace = null }
            var seq = loadSeqRef.current + 1
            loadSeqRef.current = seq
            if (!workspace || typeof workspace.listDirectory !== 'function') {
              setListing(null)
              setBrowseErrorKey('UNAVAILABLE')
              return
            }
            setListingLoading(true)
            setBrowseErrorKey(null)
            try {
              var next = await workspace.listDirectory(dirPath)
              if (loadSeqRef.current !== seq) return
              setListing(next)
            } catch (error) {
              if (loadSeqRef.current !== seq) return
              setListing(null)
              setBrowseErrorKey('NOT_FOUND')
            } finally {
              if (loadSeqRef.current === seq) setListingLoading(false)
            }
          }

          async function submitExistingPath(target) {
            if (!visible || busy) return
            setBusy(true)
            setErrorKey(null)
            try {
              await postResolve({ requestId: visible.id, action: 'existing', path: target })
            } catch (error) {
              setErrorKey(error && error.code ? error.code : 'NETWORK')
            } finally {
              setBusy(false)
            }
          }

          // Prefer the platform's native folder picker (the standard DSH directory
          // picker on desktop); fall back to the in-app browser when the Host
          // serves the browse directory-picker backend.
          async function chooseExisting() {
            if (!visible || busy) return
            var workspace = null
            try { workspace = ctx.get('uiWorkspace') } catch (error) { workspace = null }
            var canPick = !!(workspace && typeof workspace.pickDirectory === 'function')
            var canBrowse = !!(workspace && typeof workspace.listDirectory === 'function')
            if (!canPick && !canBrowse) {
              setErrorKey('UNAVAILABLE')
              return
            }
            setErrorKey(null)
            if (canPick) {
              var picked = null
              var pickFailed = false
              setBusy(true)
              setPickerOpen(true)
              try {
                picked = await workspace.pickDirectory()
              } catch (error) {
                pickFailed = true
              } finally {
                setBusy(false)
                setPickerOpen(false)
              }
              if (typeof picked === 'string' && picked.trim().length > 0) {
                await submitExistingPath(picked.trim())
                return
              }
              // A cancelled picker (null) keeps the dialog open as it is.
              if (!pickFailed || !canBrowse) {
                if (pickFailed) setErrorKey('UNAVAILABLE')
                return
              }
            }
            setBrowseErrorKey(null)
            setListing(null)
            setView('browse')
            loadDirectory(base)
          }

          function backFromBrowse() {
            if (busy) return
            setBrowseErrorKey(null)
            setView('name')
          }

          if (!visible) return null

          var trimmed = name.trim()
          var preview = trimmed.length > 0 ? joinDisplay(base, trimmed) : null

          var header = h('div', { className: 'dshpf-head' },
            h('h2', { id: 'dshpf-title', className: 'dshpf-title' }, view === 'browse' ? translate('browseTitle') : translate('title')),
            h('button', {
              type: 'button', className: 'dshpf-close', 'aria-label': translate('close'),
              disabled: busy,
              onClick: view === 'browse' ? backFromBrowse : doCancel,
            }, closeIcon()))

          var body
          if (view === 'browse') {
            var crumbs = []
            if (listing && Array.isArray(listing.crumbs)) {
              for (var c = 0; c < listing.crumbs.length; c += 1) {
                var crumb = listing.crumbs[c]
                if (!crumb || typeof crumb.path !== 'string') continue
                if (c > 0) crumbs.push(h('span', { key: 'sep-' + c, className: 'dshpf-crumb-sep', 'aria-hidden': true }, '\u203A'))
                crumbs.push(h('button', {
                  key: 'crumb-' + c, type: 'button', className: 'dshpf-crumb', title: crumb.path,
                  disabled: busy || listingLoading,
                  onClick: (function (target) { return function () { loadDirectory(target) } })(crumb.path),
                }, crumb.name))
              }
            }
            var entriesView
            if (listingLoading) {
              entriesView = h('p', { className: 'dshpf-empty', role: 'status' }, translate('loading'))
            } else if (listing && Array.isArray(listing.entries) && listing.entries.length > 0) {
              entriesView = h('ul', { className: 'dshpf-list' },
                listing.entries.map(function (entry) {
                  return h('li', { key: entry.path },
                    h('button', {
                      type: 'button', className: 'dshpf-item', title: entry.path,
                      disabled: busy,
                      onClick: function () { loadDirectory(entry.path) },
                    },
                      h('span', { className: 'dshpf-item-icon' }, folderIcon()),
                      h('span', { className: 'dshpf-item-name' }, entry.name)))
                }))
            } else if (listing) {
              entriesView = h('p', { className: 'dshpf-empty' }, translate('empty'))
            } else {
              entriesView = null
            }
            body = h('div', { className: 'dshpf-browse' },
              h('p', { id: 'dshpf-desc', className: 'dshpf-desc' }, translate('browseDesc')),
              crumbs.length > 0 ? h('nav', { className: 'dshpf-crumbs', 'aria-label': translate('crumbsLabel') }, crumbs) : null,
              listing && typeof listing.path === 'string' ? h('p', { className: 'dshpf-current' }, listing.path) : null,
              entriesView,
              listing && listing.truncated === true ? h('p', { className: 'dshpf-note' }, translate('truncated')) : null,
              browseErrorKey ? h('p', { className: 'dshpf-error', role: 'alert' }, errorText(browseErrorKey)) : null,
              errorKey ? h('p', { className: 'dshpf-error', role: 'alert' }, errorText(errorKey)) : null,
              h('div', { className: 'dshpf-actions' },
                h('button', {
                  type: 'button', className: 'dshpf-btn dshpf-btn-primary',
                  disabled: busy || listingLoading || !listing,
                  onClick: submitExisting,
                }, translate('select')),
                h('button', {
                  type: 'button', className: 'dshpf-btn dshpf-btn-secondary',
                  disabled: busy, onClick: backFromBrowse,
                }, translate('back')),
                h('button', {
                  type: 'button', className: 'dshpf-btn dshpf-btn-ghost',
                  disabled: busy, onClick: doCancel,
                }, translate('cancel'))))
          } else {
            body = h('form', { onSubmit: function (event) { event.preventDefault(); submitCreate() }, noValidate: true },
              h('p', { id: 'dshpf-desc', className: 'dshpf-desc' }, translate('desc', { base: base })),
              h('label', { className: 'dshpf-label', htmlFor: 'dshpf-name' }, translate('label')),
              h('input', {
                id: 'dshpf-name', ref: inputRef, className: 'dshpf-input', type: 'text',
                value: name, disabled: busy,
                onChange: function (event) {
                  setName(event.target.value)
                  if (errorKey) setErrorKey(null)
                },
                placeholder: translate('placeholder'), autoComplete: 'off', spellCheck: false,
                'aria-invalid': errorKey ? 'true' : undefined,
              }),
              preview ? h('p', { className: 'dshpf-preview' }, translate('preview', { path: preview })) : null,
              pickerOpen ? h('p', { className: 'dshpf-note', role: 'status' }, translate('picking')) : null,
              errorKey ? h('p', { className: 'dshpf-error', role: 'alert' }, errorText(errorKey)) : null,
              h('div', { className: 'dshpf-actions' },
                h('button', {
                  type: 'submit', className: 'dshpf-btn dshpf-btn-primary',
                  disabled: busy,
                }, translate('create')),
                h('button', {
                  type: 'button', className: 'dshpf-btn dshpf-btn-secondary',
                  disabled: busy, onClick: chooseExisting,
                }, translate('chooseExisting')),
                h('button', {
                  type: 'button', className: 'dshpf-btn dshpf-btn-ghost',
                  disabled: busy, onClick: doCancel,
                }, translate('cancel'))))
          }

          return h('div', { className: 'dshpf-overlay' },
            h('style', null, CSS),
            h('div', {
              className: 'dshpf-modal', ref: modalRef, tabIndex: -1, role: 'dialog', 'aria-modal': 'true',
              'aria-labelledby': 'dshpf-title', 'aria-describedby': 'dshpf-desc',
              'aria-busy': busy ? 'true' : undefined,
            }, header, body))
        }
      }

      return {
        inject: ['slots', 'locale'],
        apply: function (ctx) {
          var Dialog = createDialog(ctx)
          ctx.effect(function () { return ctx.locale.register(NS, DICT) }, 'project-folder locale')
          ctx.slots.inject('shell.overlay', function () {
            return ctx.slots.register({
              name: 'shell.overlay',
              id: 'dsh-project-folder.dialog',
              order: 120,
              label: 'Project folder dialog',
            }, Dialog)
          })
        },
      }
    },
  })
})()
