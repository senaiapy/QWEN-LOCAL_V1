ObjC.import('AppKit')
ObjC.import('WebKit')
const host = Application.currentApplication()
host.includeStandardAdditions = true
let win, web, samplePath, panelPath, loadedRevision
function quote(s) { return "'" + s.replace(/'/g, "'\\''") + "'" }
function run() {
  if (win) { reopen(); return }
  const resources = ObjC.unwrap($.NSBundle.mainBundle.resourcePath)
  samplePath = resources + '/sample.rb'
  const height = Math.floor(Math.min(816, $.NSScreen.mainScreen.visibleFrame.size.height - 52) / 16) * 16
  const rect = $.NSMakeRect(0, 0, height * 9 / 16, height)
  win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(rect, 15, 2, false)
  win.title = 'AI Pulse'
  win.releasedWhenClosed = false
  win.contentMinSize = $.NSMakeSize(252, 448)
  win.contentAspectRatio = $.NSMakeSize(9, 16)
  web = $.WKWebView.alloc.initWithFrameConfiguration(rect, $.WKWebViewConfiguration.alloc.init)
  win.contentView = web
  panelPath = resources + '/panel.html'
  refreshInterface()
  win.center
  win.collectionBehavior = 128
  reopen()
}
function refreshInterface() {
  const attrs = $.NSFileManager.defaultManager.attributesOfItemAtPathError(panelPath, null)
  const revision = attrs.fileModificationDate.timeIntervalSince1970
  if (revision === loadedRevision) return
  const html = $.NSString.stringWithContentsOfFileEncodingError(panelPath, $.NSUTF8StringEncoding, null)
  web.loadHTMLStringBaseURL(html, $.NSURL.fileURLWithPath(panelPath).URLByDeletingLastPathComponent)
  loadedRevision = revision
}
function reopen() {
  if (!win) { run(); return }
  refreshInterface()
  win.makeKeyAndOrderFront(null)
  $.NSApplication.sharedApplication.activateIgnoringOtherApps(true)
}
// Pass a native nil through the selector so JXA cannot wrap it as a callback.
function updatePanel(script) {
  web.performSelectorWithObjectWithObject("evaluateJavaScript:completionHandler:", $(script), $())
}
function idle() {
  if (web && win.visible) {
    try {
      refreshInterface()
      const data = JSON.parse(host.doShellScript('/usr/bin/ruby ' + quote(samplePath)))
      data.capacity = Number($.NSProcessInfo.processInfo.physicalMemory)
      updatePanel('window.updatePulse && window.updatePulse(' + JSON.stringify(data) + ')')
    } catch (_) {
      updatePanel('window.markOffline && window.markOffline()')
    }
  }
  return 2
}
