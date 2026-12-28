var path            = require('path')
var fs              = require('fs')
var helpers         = require('./helpers')
var mime            = require('mime-types')
var terraform       = require('./terraform/terraform')
var pkg             = require('../package.json')
var skin            = require('./skin')
var connect         = require('connect')
var send            = require('send')
var utilsPause      = require('pause')
var parse           = require('parseurl')
var auth            = require('basic-auth')
var onFinished      = require("on-finished")
var wasmProcessor = require('./processors/wasm')
var feeds         = require('./feeds')
var tsProcessor     = require('./processors/ts')
var scssProcessor   = require('./processors/scss')

/**
 * Templates root (error, 404, index pages shipped with harp)
 */
var templates = terraform.root(__dirname + "/templates")

/**
 * Respond
 *
 * Writes an HTTP response with the correct Content-Type (incl. charset)
 * and Content-Length headers. `type` defaults to html.
 */
var respond = function(rsp, body, statusCode, type){
  type        = type || helpers.mimeType("html")
  var charset = mime.charsets.lookup(type)
  rsp.setHeader('Content-Type', type + (charset ? '; charset=' + charset.toLowerCase() : ''))
  rsp.setHeader('Content-Length', Buffer.byteLength(body, charset))
  rsp.statusCode = statusCode
  rsp.end(body)
}

var measureBody = function(contentLength){
  if (!contentLength) return ""
  return `(${ helpers.toHuman(contentLength) })`
}

exports.setupLog = function(req, rsp, next){
  onFinished(rsp, function (err, rsp) {
    var contentLength = parseInt(rsp.getHeader('content-length')) || null
    console.log(new Date(), req.method.green, rsp.statusCode, req.url, measureBody(contentLength).grey)
  })

  return next()
}

exports.notMultihostURL = function(req, rsp, next){
  var host      = req.headers.host || ''
  var hostname  = host.split(':')[0]
  var arr       = hostname.split(".")
  var port      = host.split(':')[1] ? ':' + host.split(':')[1] : ''

  if(hostname == "127.0.0.1" || hostname == "localhost"){
    rsp.statusCode = 307
    rsp.setHeader('Location', 'http://lvh.me' + port)
    rsp.end("redirecting you to http://lvh.me" + port)
  }else if(arr.length == 4){
    arr.pop()
    arr.push('io')
    var link = 'http://' + arr.join('.') + port
    var body = "Local server does not support history. Perhaps you are looking for <a href='" + link + "'>" + link + "</a>."
    rsp.statusCode = 307
    rsp.end(body)
  }else if(arr.length > 4){
    arr.shift()
    var link = 'http://' + arr.join('.') + port
    rsp.statusCode = 307
    rsp.setHeader('Location', link)
    rsp.end("redirecting you to " + link)
  }else{
    next()
  }
}

var reservedDomains = ["harp.io", "harpdev.io", "harpapp.io"];
exports.index = function(dirPath){
  return function(req, rsp, next){
    var host      = req.headers.host || '';
    var hostname  = host.split(':')[0];
    var arr       = hostname.split(".");
    var port      = host.split(':')[1] ? ':' + host.split(':')[1] : '';

    if(arr.length == 2){
      fs.readdir(dirPath, function(err, files){
        var projects = [];

        files.forEach(function(file){
          var local = file.split('.');

          var appPart = local.join("_");

          if (local.length > 2) {
            var domain = local.slice(Math.max(local.length - 2, 1)).join(".");
            if (reservedDomains.indexOf(domain) != -1) {
              appPart =  local[0];
            }
          }

          // DOT files are ignored.
          if (file[0] !== ".") {
            projects.push({
              "name"      : file,
              "localUrl"  : 'http://' + appPart + "." + host,
              "localPath" : path.resolve(dirPath, file)
            });
          }
        });

        templates.render("index.jade", { pkg: pkg, projects: projects, layout: "_layout.jade" }, function(error, body){
          rsp.end(body)
        });
      })
    } else {
      next();
    }
  }
}

exports.hostProjectFinder = function(dirPath){
  return function(req, rsp, next){
    var host        = req.headers.host || '';
    var hostname    = host.split(':')[0];
    var matches     = [];

    fs.readdir(dirPath, function(err, files){
      if (err || !files) return rsp.end("Cannot find project")
      var appPart = hostname.split(".")[0];
      files.forEach(function(file){
        var fp = file.split('.');
        var filePart;
        // Check against Reserved Domains first.
        if (fp.length > 2) {
          var domain = fp.slice(Math.max(fp.length - 2, 1)).join(".");
          if (reservedDomains.indexOf(domain) != -1) {
            fp = fp.slice(0, Math.max(fp.length - 2))
          }
        }

        filePart = fp.join("_");
        if (appPart == filePart) {
          matches.push(file);
        }
      });

      if(matches.length > 0){
        req.projectPath = path.resolve(dirPath, matches[0]);
        next();
      } else {
        rsp.end("Cannot find project")
      }

    });
  }
}

exports.regProjectFinder = function(projectPath){
  return function(req, rsp, next){
    req.projectPath = projectPath
    next()
  }
}


/**
 * Fallback2
 *
 * This is a reimplementation of Fallback (see below) with the goal of supporting nested 200 & 404 pages.
 *
 *  1. make a Priority List of wanted files
 *  2. make list of actual files.
 *  3. find by priority and compile/serve that file.
 *  5. default 404
 *
 * It is broken into two public functions `fallback`, and `notFound`
 *
 */

var fallbackCascade = function(req, rsp, next){
  var pathn         = parse(req).pathname;
  var priorityList  = helpers.buildFallbackPriorityList(pathn)
  
  helpers.ls(req.setup.publicPath, function(error, fileList){
    if (error) return next()
    
    var fallbackFile = priorityList.find(function(wantedFallbackFile){
      return (fileList.indexOf(wantedFallbackFile) !== -1)
    })

    if(!fallbackFile) return next()

    var statusCode = fallbackFile.indexOf("200") !== -1 ? 200 : 404

    req.poly.render(fallbackFile, function(error, body){
      if(error){
        rsp.statusCode = 404;
        rsp.end("There is an error in your " + fallbackFile + " file")
      }else{
        if(!body) return next()
        respond(rsp, body, statusCode)
      }
    })

  })

}

exports.fallback2 = function(req, rsp, next){
  skin(req, rsp, [fallbackCascade, custom200static, custom404static, default404], next)
}



/**
 * Fallback
 *
 * This is the logic behind rendering fallback files.
 *
 *  1. return static 200.html file
 *  2. compile and return 200.xxx
 *  3. return static 404.html file
 *  4. compile and return 404.xxx file
 *  5. default 404
 *
 * It is broken into two public functions `fallback`, and `notFound`
 *
 */

exports.fallback = function(req, rsp, next){
  skin(req, rsp, [custom200static, custom200dynamic, notFound], next)
}

var notFound = exports.notFound = function(req, rsp, next){
  skin(req, rsp, [custom404static, custom404dynamic, default404], next)
}


/**
 * Custom 200
 *
 *  1. return static 200.html file
 *  2. compile and return 200.xxx file
 *
 */

var custom200static = function(req, rsp, next){
  fs.readFile(path.resolve(req.setup.publicPath, "200.html"), function(err, contents){
    if(contents){
      respond(rsp, contents.toString(), 200)
    }else{
      next()
    }
  })
}

/**
 * Custom 200 (jade, md, ejs)
 *
 *  1. return static 200.html file
 *  2. compile and return 404.xxx file
 *
 */

var custom200dynamic = function(req, rsp, next){
  skin(req, rsp, [poly], function(){
    var priorityList  = terraform.helpers.buildPriorityList("200.html")
    var sourceFile    = terraform.helpers.findFirstFile(req.setup.publicPath, priorityList)
    if(!sourceFile) return next()

    req.poly.render(sourceFile, function(error, body){
      if(error){
        // TODO: make this better
        rsp.statusCode = 404;
        rsp.end("There is an error in your " + sourceFile + " file")
      }else{
        if(!body) return next()
        respond(rsp, body, 200)
      }
    })
  })
}


/**
 * Custom 404 (html)
 *
 *  1. return static 404.html file
 *  2. compile and return 404.xxx file
 *
 * TODO: cache readFile IO
 *
 */

var custom404static = function(req, rsp, next){
  fs.readFile(path.resolve(req.setup.publicPath, "404.html"), function(err, contents){
    if(contents){
      respond(rsp, contents.toString(), 404)
    }else{
      next()
    }
  })
}


/**
 * Custom 404 (jade, md, ejs)
 *
 *  1. return static 404.html file
 *  2. compile and return 404.xxx file
 *
 */

var custom404dynamic = function(req, rsp, next){
  skin(req, rsp, [poly], function(){
    var priorityList  = terraform.helpers.buildPriorityList("404.html")
    var sourceFile    = terraform.helpers.findFirstFile(req.setup.publicPath, priorityList)
    if(!sourceFile) return next()

    req.poly.render(sourceFile, function(error, body){
      if(error){
        // TODO: make this better
        rsp.statusCode = 404;
        rsp.end("There is an error in your " + sourceFile + " file")
      }else{
        if(!body) return next()
        respond(rsp, body, 404)
      }
    })
  })
}


/**
 * Default 404
 *
 * No 200 nor 404 files were found.
 *
 */

var default404 = function(req, rsp, next){
  var locals = {
    project: req.headers.host,
    name: "Page Not Found",
    pkg: pkg
  }
  templates.render("404.jade", locals, function(err, body){
    respond(rsp, body, 404)
  })
}


/**
 * Underscore
 *
 * Returns 404 if path contains beginning underscore
 *
 */
var isPrivate = exports.isPrivate = function(url){
  var rawUrl = (url || '').split('?')[0]
  var decodedUrl = rawUrl
  try{
    decodedUrl = decodeURIComponent(rawUrl)
  }catch(e){}
  return terraform.helpers.shouldIgnore(rawUrl.toLowerCase()) || terraform.helpers.shouldIgnore(decodedUrl) || helpers.isHiddenPath(rawUrl)
}

exports.underscore = function(req, rsp, next){
  if(isPrivate(req.url)){
    notFound(req, rsp, next)
  }else{
    next()
  }
}

/**
 * Modern Web Language
 *
 * Returns 404 if file is a precompiled
 *
 */
var sourceExtension = function(url){
  return path.extname(helpers.normalizeUrl(url)).replace(/^\./, '').toLowerCase()
}

var isSource = exports.isSource = function(url){
  var ext = sourceExtension(url)
  return ['html', 'css', 'js'].some(function(type){
    return terraform.helpers.processors[type].indexOf(ext) !== -1
  }) || helpers.tsExtensions.indexOf(ext) !== -1 || wasmProcessor.isWasmSource(helpers.normalizeUrl(url)) || wasmProcessor.isHelperSource(helpers.normalizeUrl(url))
}

exports.mwl = function(req, rsp, next){
  var ext = sourceExtension(req.url)
  req.originalExt = ext

  // This prevents the source files from being served, but also
  // has to factor in that in this brave new world, sometimes
  // `.html` (Handlebars, others), `.css` (PostCSS), and
  // `.js` (Browserify) are actually being used to specify
  // source files

  if (isSource(req.url)) {
    notFound(req, rsp, next)
  } else {
    next()
  }
}

/**
 * Static
 *
 * Serves up static page (if it exists).
 *
 */
/**
 * Redirect target for a path inside the project, under the mount point
 * when mounted, keeping the query string.
 */

/**
 * The path the host app strips before handing the request to h4rp:
 * Express sets req.baseUrl, Connect only rewrites req.url.
 */

var outerBase = exports.outerBase = function(req){
  if(typeof req.baseUrl === 'string') return req.baseUrl.replace(/\/+$/, '')
  if(!req.originalUrl || req.originalUrl === req.url) return ''
  var o = String(req.originalUrl).split('?')[0]
  var u = String(req.url || '/').split('?')[0]
  if(u === '/' && o[o.length - 1] !== '/') return o
  if(o.length > u.length && o.slice(-u.length) === u) return o.slice(0, o.length - u.length).replace(/\/+$/, '')
  return ''
}

var redirectTarget = exports.redirectTarget = function(req, pathname){
  var base  = req.harpBase !== undefined ? req.harpBase : outerBase(req)
  var query = (req.url || '').indexOf('?') !== -1 ? (req.url || '').slice(req.url.indexOf('?')) : ''
  var p     = '/' + String(pathname || '').replace(/^\/+/, '')
  return base + p + query
}

exports.static = function(req, res, next) {
  var options  = {}
  var redirect = true

  if ('GET' != req.method && 'HEAD' != req.method) return next()

  var pathn = parse(req).pathname;
  var pause = utilsPause(req);

  function resume() {
    next();
    pause.resume();
  }

  function directory() {
    if (!redirect) return resume();
    var target = redirectTarget(req, pathn.replace(/\/?$/, '/'));
    res.statusCode = 301;
    res.setHeader('Location', target);
    res.end('Redirecting to ' + target);
  }

  function error(err) {
    if (404 == err.status){
      // look for implicit `*.html` if we get a 404
      return err.path && path.extname(err.path) === ''
        ? serve(pathn + ".html")
        : resume()
    }
    next(err);
  }

  var serve = function(pathn){
    send(req, pathn, {
        maxAge: options.maxAge || 0,
        root: req.setup.publicPath,
        // hidden paths are already refused by `underscore`; this lets
        // `.well-known/` through
        dotfiles: 'allow'
      })
      .on('error', error)
      .on('directory', directory)
      .pipe(res)
  }
  serve(pathn)
}

/**
 * Opens the (optional) harp.json file and sets the config settings.
 */

exports.setup = function(req, rsp, next){
  if(req.hasOwnProperty('setup')) return next()

  try{
    req.setup = helpers.setup(req.projectPath)
  }catch(error){
    error.stack = helpers.stacktrace(error.stack, { lineno: error.lineno })

    var locals = {
      project: req.headers.host,
      error: error,
      pkg: pkg
    }

    return templates.render("error.jade", locals, function(err, body){
      rsp.statusCode = 500
      rsp.end(body)
    })
  }

  next()
}

/**
 * Basic Auth
 */

exports.basicAuth = function(req, res, next){
  // default empty
  var creds = []

  // allow array
  if(req.setup.config.hasOwnProperty("basicAuth") && req.setup.config["basicAuth"] instanceof Array)
    creds = req.setup.config["basicAuth"]

  // allow string
  if(req.setup.config.hasOwnProperty("basicAuth") && typeof req.setup.config["basicAuth"] === 'string')
    creds = [req.setup.config["basicAuth"]]

  // move on if no creds
  if(creds.length === 0) return next()

  function check (name, pass) {
    return creds.some(function(cred){
      return cred === name + ":" + pass
    })
  }
  var credentials = auth(req)
  if (!credentials || !check(credentials.name, credentials.pass)) {
    res.statusCode = 401
    res.setHeader('WWW-Authenticate', 'Basic realm="example"')
    res.end('Access denied')
  } else {
    next()
  }


}

/**
 * Sets up the poly object
 */

var poly = exports.poly = function(req, rsp, next){
  if(req.hasOwnProperty("poly")) return next()

  try{
    req.poly = terraform.root(req.setup.publicPath, req.setup.config.globals)
  }catch(error){
    error.stack = helpers.stacktrace(error.stack, { lineno: error.lineno })
    var locals = {
      project: req.headers.host,
      error: error,
      pkg: pkg
    }
    return templates.render("error.jade", locals, function(err, body){
      rsp.statusCode = 500
      rsp.end(body)
    })
  }
  next()
}


/**
 * Deny Symlink
 */

/**
 * Symlinks
 *
 * By default a symlink may be served only when it points inside the
 * public directory; anything resolving outside it is a 404.
 *   --follow-symlinks   serve symlinks that point anywhere
 *   --deny-symlinks     refuse every symlink (403)
 */

var symlinkPolicy = exports.symlinkPolicy = function(options){
  options = options || {}
  return {
    follow: Boolean(options['follow-symlinks'] || options.followSymlinks),
    denyAll: Boolean(options['deny-symlinks'] || options.denySymlinks)
  }
}

var blockedBySymlink = exports.blockedBySymlink = function(req, file){
  var policy = req.harpSymlinks || { follow: false, denyAll: false }
  if(!file) return null
  if(policy.denyAll && helpers.hasSymlink(req.setup.publicPath, file)) return 403
  if(!policy.follow && helpers.isOutside(req.setup.publicPath, file)) return 404
  return null
}

exports.denySymlink = function(options){
  var policy = symlinkPolicy(options)
  return function(req, rsp, next){
    req.harpSymlinks = policy
    if(policy.follow && !policy.denyAll) return next()

    var normalized = helpers.normalizeUrl(req.url)
    var candidates = [normalized, normalized + ".html", path.join(normalized, "index.html")]
      .concat(terraform.helpers.buildPriorityList(normalized.replace(/^[\/\\]+/, '')))

    for(var i = 0; i < candidates.length; i++){
      var status = blockedBySymlink(req, candidates[i].replace(/^[\/\\]+/, ''))
      if(status === 403){
        rsp.statusCode = 403
        return rsp.end("403 Forbidden")
      }
      if(status === 404) return notFound(req, rsp, next)
    }
    next()
  }
}


/**
 * Asset Pipeline
 */

exports.process = function(req, rsp, next){
  var normalizedPath  = helpers.normalizeUrl(req.url)
  var priorityList    = terraform.helpers.buildPriorityList(normalizedPath)
  var sourceFile      = terraform.helpers.findFirstFile(req.setup.publicPath, priorityList)

  // a source reached through a symlink pointing outside public is not served
  var guarded = function(file){
    var status = blockedBySymlink(req, file)
    if(status === 403){ rsp.statusCode = 403; rsp.end("403 Forbidden"); return true }
    if(status === 404){ next(); return true }
    return false
  }
  if(sourceFile && guarded(sourceFile)) return

  var handleError = function(error, outputType){
    error.stack = helpers.stacktrace(error.stack || '', { lineno: error.lineno })

    var locals = {
      project: req.headers.host,
      error: error,
      pkg: pkg
    }
    if(outputType == 'css'){
      var mimeType = helpers.mimeType('css')
      respond(rsp, helpers.cssError(locals), 200, mimeType)
    }else{
      templates.render("error.jade", locals, function(err, body){
        respond(rsp, body, 500)
      })
    }
  }

  /**
   * Optional sitemap / RSS feed generated from the project's pages
   */
  if(!sourceFile && feeds.match(req.setup.config, normalizedPath)){
    try{
      var host = req.headers.host ? 'http://' + req.headers.host : null
      var generated = feeds.generate(req.setup.config, req.poly, req.setup.publicPath, host)
      var wanted = normalizedPath.replace(/\\/g, '/').replace(/^\/+/, '')
      var file = generated.filter(function(f){ return f.path === wanted })[0]
      if(file){
        rsp.setHeader('Content-Type', file.type + '; charset=utf-8')
        rsp.setHeader('Content-Length', Buffer.byteLength(file.body))
        rsp.statusCode = 200
        return rsp.end(file.body)
      }
    }catch(e){
      return handleError(e, 'html')
    }
  }

  /**
   * Handle WebAssembly sources (name.wasm.<ext>, name.wat) for .wasm requests
   */
  if(!sourceFile){
    var wasmSourceFile = wasmProcessor.findSource(req.setup.publicPath, normalizedPath)
    if(wasmSourceFile && !terraform.helpers.shouldIgnore(wasmSourceFile)){
      if(guarded(wasmSourceFile)) return
      return wasmProcessor.compile(req.setup.publicPath, wasmSourceFile, { env: 'development' }, function(error, body){
        if(error) return handleError(error, 'html')
        if(!body) return next()
        rsp.setHeader('Content-Type', 'application/wasm')
        rsp.setHeader('Content-Length', body.length)
        rsp.statusCode = 200
        rsp.end(body)
      })
    }
  }

  /**
   * Handle TypeScript (.ts, .tsx, .mts, .cts) requests targeting .js
   */
  if(!sourceFile){
    var tsSourceFile = helpers.findSourceForExtensions(req.setup.publicPath, normalizedPath, 'js', helpers.tsExtensions)
    if(tsSourceFile){
      if(guarded(tsSourceFile)) return
      var tsOpts = {
        env: req.setup.config && req.setup.config.globals ? req.setup.config.globals.environment : undefined
      }
      if (typeof req.harpSourceMap === 'boolean') tsOpts.sourceMap = req.harpSourceMap
      return tsProcessor.compile(req.setup.publicPath, tsSourceFile, tsOpts, function(error, body){
        if(error) return handleError(error, 'js')
        if(!body && body !== '') return next()
        respond(rsp, body, 200, helpers.mimeType(tsSourceFile))
      })
    }
  }

  /**
   * Paginated pages: `/blog/page/2/` renders page 2 of the template
   * behind `/blog/` when that template has `pagination` data.
   */

  if(!sourceFile){
    var pageMatch = normalizedPath.replace(/\\/g, '/').match(/^\/?(.*?)\/?page\/([1-9][0-9]*)(?:\/index\.html)?$/)
    if(pageMatch && parseInt(pageMatch[2], 10) > 1){
      var pagePrefix = pageMatch[1]
      var candidates = pagePrefix ? [pagePrefix + "/index.html", pagePrefix + ".html"] : ["index.html"]
      var pageSource = null
      for(var ci = 0; ci < candidates.length && !pageSource; ci++){
        pageSource = terraform.helpers.findFirstFile(req.setup.publicPath, terraform.helpers.buildPriorityList(candidates[ci]))
      }
      if(pageSource && terraform.helpers.isTemplate(pageSource) && req.poly.pageCount(pageSource) > 1){
        if(guarded(pageSource)) return
        if(!/\/index\.html$/.test(normalizedPath.replace(/\\/g, '/'))){
          rsp.statusCode = 301
          rsp.setHeader('Location', redirectTarget(req, req.url.split('?')[0].replace(/\/?$/, '/')))
          return rsp.end('Redirecting')
        }
        return req.poly.render(pageSource, { paginationPage: parseInt(pageMatch[2], 10) }, function(error, body){
          if(error) return handleError(error, 'html')
          if(!body) return next()
          respond(rsp, body, 200, helpers.mimeType('html'))
        })
      }
    }
  }

  /**
   * We GTFO if we don't have a source file.
   */

  if(!sourceFile){
    if (path.basename(normalizedPath) === "index.html") {
      var pathAr = normalizedPath.split(path.sep); pathAr.pop() // Pop index.html off the list
      var prospectCleanPath       = pathAr.join("/")
      var prospectNormalizedPath  = helpers.normalizeUrl(prospectCleanPath)
      var prospectPriorityList    = terraform.helpers.buildPriorityList(prospectNormalizedPath)
      prospectPriorityList.push(path.basename(prospectNormalizedPath + ".html"))

      sourceFile = terraform.helpers.findFirstFile(req.setup.publicPath, prospectPriorityList)

      if (!sourceFile) {
        return next()
      } else {
        // 301 redirect
        var target = redirectTarget(req, prospectCleanPath.replace(/\\/g, '/'))
        rsp.statusCode = 301
        rsp.setHeader('Location', target)
        rsp.end('Redirecting to ' + target)
      }

    } else {
      return next()
    }
  } else if(helpers.isSass(sourceFile)) {
    var env = req.setup.config && req.setup.config.globals ? req.setup.config.globals.environment : undefined
    var scssOpts = {
      env: env,
      projectPath: req.setup.projectPath
    }
    if (typeof req.harpSourceMap === 'boolean') scssOpts.sourceMap = req.harpSourceMap
    scssProcessor.compile(req.setup.publicPath, sourceFile, scssOpts, function(error, body){
      if(error) return handleError(error, 'css')
      if(!body) return next()
      respond(rsp, body, 200, helpers.mimeType('css'))
    })
  } else {

    /**
     * Now we let terraform handle the asset pipeline.
     */
    

    req.poly.render(sourceFile, function(error, body){
      if(error){
        handleError(error, terraform.helpers.outputType(sourceFile))
      }else{
        // 404
        if(!body) return next()

        var mimeType = helpers.mimeType(terraform.helpers.outputType(sourceFile))
        respond(rsp, body, 200, mimeType)
      }
    })
  }
}
