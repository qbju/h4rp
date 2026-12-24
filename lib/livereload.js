var fs = require('fs')
var path = require('path')

var DEFAULT_ENDPOINT = '/__harp_reload'
var IGNORE_RE = /(?:^|[\\/])(?:\.git|node_modules)(?:[\\/]|$)/

var clientScript = function(endpoint){
  return (
    '<script>(function(){' +
    'var es=new EventSource(' + JSON.stringify(endpoint) + ');' +
    'es.onmessage=function(e){if(e.data==="reload")location.reload();};' +
    '})();</script>'
  )
}

var injectScript = function(html, snippet){
  if(html.indexOf(snippet) !== -1) return html
  if(/<\/body>/i.test(html)){
    return html.replace(/<\/body>/i, snippet + '</body>')
  }
  return html + snippet
}

/**
 * Create a zero-dependency Server-Sent Events live reload middleware.
 */
exports.create = function(rootDir, options){
  options = options || {}
  var endpoint = options.endpoint || DEFAULT_ENDPOINT
  var debounceMs = typeof options.debounceMs === 'number' ? options.debounceMs : 80
  var snippet = clientScript(endpoint)
  var clients = new Set()
  var watcher = null
  var timer = null
  var closed = false

  var broadcast = function(){
    if(closed || clients.size === 0) return
    clients.forEach(function(res){
      try{
        res.write('data: reload\n\n')
      }catch(e){
        clients.delete(res)
      }
    })
  }

  var scheduleReload = function(filename){
    if(closed) return
    if(filename && IGNORE_RE.test(String(filename))) return
    if(timer) clearTimeout(timer)
    timer = setTimeout(function(){
      timer = null
      broadcast()
    }, debounceMs)
    if(timer && typeof timer.unref === 'function') timer.unref()
  }

  var startWatching = function(){
    if(!rootDir || watcher) return
    var resolved = path.resolve(rootDir)
    try{
      watcher = fs.watch(resolved, { recursive: true }, function(_event, filename){
        scheduleReload(filename)
      })
    }catch(e){
      // Fallback for platforms/runtimes that do not support recursive fs.watch
      try{
        watcher = fs.watch(resolved, function(_event, filename){
          scheduleReload(filename)
        })
      }catch(err){
        watcher = null
      }
    }
    if(watcher && typeof watcher.on === 'function'){
      watcher.on('error', function(){})
    }
    if(watcher && typeof watcher.unref === 'function'){
      watcher.unref()
    }
  }

  var close = function(){
    if(closed) return
    closed = true
    if(timer){
      clearTimeout(timer)
      timer = null
    }
    if(watcher){
      try{ watcher.close() }catch(e){}
      watcher = null
    }
    clients.forEach(function(res){
      try{ res.end() }catch(e){}
    })
    clients.clear()
  }

  startWatching()

  var middleware = function(req, res, next){
    var urlPath = (req.url || '').split('?')[0]

    // Attach cleanup once to the underlying HTTP server
    if(req.socket && req.socket.server && !req.socket.server._harpReloadHooked){
      req.socket.server._harpReloadHooked = true
      req.socket.server.once('close', close)
    }

    if(urlPath === endpoint){
      res.statusCode = 200
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      if(typeof res.flushHeaders === 'function') res.flushHeaders()
      res.write(': connected\n\n')
      clients.add(res)
      req.on('close', function(){
        clients.delete(res)
      })
      return
    }

    // Only wrap GET/HEAD responses to inject the reload client into HTML
    if(req.method !== 'GET' && req.method !== 'HEAD'){
      return next()
    }

    var origEnd = res.end
    var chunks = []
    var origWrite = res.write
    var isBuffered = false

    res.write = function(chunk, encoding, cb){
      var ct = String(res.getHeader('content-type') || '')
      if(ct.indexOf('text/html') !== -1 || isBuffered){
        isBuffered = true
        if(chunk){
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding))
        }
        if(typeof encoding === 'function') encoding()
        else if(typeof cb === 'function') cb()
        return true
      }
      return origWrite.apply(res, arguments)
    }

    res.end = function(chunk, encoding, cb){
      var ct = String(res.getHeader('content-type') || '')
      if(req.method === 'GET' && ct.indexOf('text/html') !== -1){
        if(chunk){
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding))
        }
        var html = Buffer.concat(chunks).toString('utf8')
        var injected = injectScript(html, snippet)
        var buf = Buffer.from(injected, 'utf8')
        res.setHeader('Content-Length', buf.length)
        res.write = origWrite
        res.end = origEnd
        return origEnd.call(res, buf, typeof encoding === 'function' ? encoding : cb)
      }
      res.write = origWrite
      res.end = origEnd
      return origEnd.apply(res, arguments)
    }

    next()
  }

  middleware.close = close
  middleware.broadcast = broadcast
  middleware.endpoint = endpoint

  return middleware
}

exports.injectScript = injectScript
exports.clientScript = clientScript
exports.DEFAULT_ENDPOINT = DEFAULT_ENDPOINT
