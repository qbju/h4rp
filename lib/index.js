var path        = require('path')
var fs          = require('fs-extra')
var terraform   = require('./terraform/terraform')
var async       = require('async')
var connect     = require('connect')
var mime        = require('mime-types')
var helpers     = require('./helpers')
var middleware  = require('./middleware')
var pkg         = require('../package.json')
var tsProcessor = require('./processors/ts')
var scssProcessor = require('./processors/scss')
var wasmProcessor = require('./processors/wasm')
var feeds = require('./feeds')
var livereload  = require('./livereload')



/**
 * Server
 *
 * Host a single Harp application.
 *
 */

exports.server = function(dirPath, options){
  options = options || {}

  var app = connect()
  
  if (options.log || options.l){
    app.use(middleware.setupLog)
  }


  if (options.hasOwnProperty('sourcemap') || options.hasOwnProperty('sourceMap')){
    var smEnabled = options.hasOwnProperty('sourceMap') ? Boolean(options.sourceMap) : Boolean(options.sourcemap)
    app.use(function(req, _rsp, next){
      req.harpSourceMap = smEnabled
      next()
    })
  }

  app.use(middleware.regProjectFinder(dirPath))
  app.use(middleware.setup)
  app.use(middleware.basicAuth)

  // after basicAuth, so the reload stream is protected too
  if (options.reload || options.livereload || options.r){
    app.use(livereload.create(dirPath))
  }

  app.use(middleware.underscore)
  app.use(middleware.mwl)
  app.use(middleware.denySymlink(options))
  app.use(middleware.static)
  app.use(middleware.poly)
  app.use(middleware.process)
  app.use(middleware.fallback2)
  return app
}


/**
 * Multihost
 *
 * Host multiple Harp applications.
 *
 */

exports.multihost = function(dirPath, options, callback){
  var app = connect()
  app.use(middleware.notMultihostURL)
  app.use(middleware.index(dirPath))
  app.use(middleware.hostProjectFinder(dirPath))
  app.use(middleware.setup)
  app.use(middleware.basicAuth)
  app.use(middleware.underscore)
  app.use(middleware.mwl)
  app.use(middleware.denySymlink(options))
  app.use(middleware.static)
  app.use(middleware.poly)
  app.use(middleware.process)
  app.use(middleware.fallback2)
  return app.listen(options.port || 9000, callback)
}

/**
 * Mount
 *
 * Offer the asset pipeline as connect middleware
 *
 */

exports.mount = function(mountPoint, root, options){

  if(typeof root === 'object' && root !== null){
    options = root
    root = undefined
  }
  options = options || {}
  if(!root){
    root = mountPoint
    mountPoint = null
  }else{
    var escapedMount = mountPoint.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // "/blog" matches "/blog", "/blog/…" and "/blog?…", never "/blogc"
    var rx = new RegExp("^" + escapedMount + (/\/$/.test(mountPoint) ? "" : "(?=[/?]|$)"))
  }

  var finder = middleware.regProjectFinder(root)
  var guard  = middleware.denySymlink(options)

  return function(req, rsp, next){

    if(rx){
      if(!req.url.match(rx)) return next()
      // redirects are built under the host app's path and the mount point
      req.harpBase    = middleware.outerBase(req) + mountPoint.replace(/\/+$/, "")
      var originalUrl = req.url
      req.url         = req.url.replace(rx, "")
      if(req.url[0] !== "/") req.url = "/" + req.url
    }

    // private and source files are left to the host app, never served
    if(middleware.isPrivate(req.url) || middleware.isSource(req.url)){
      if(originalUrl) req.url = originalUrl
      return next()
    }

    finder(req, rsp, function(){
      middleware.setup(req, rsp, function(){
       guard(req, rsp, function(){
        middleware.static(req, rsp, function(){
          middleware.poly(req, rsp, function(){
            middleware.process(req, rsp, function(){
              if(originalUrl) req.url = originalUrl
              next()
            })
          })
        })
       })
      })
    })
  }
}


/**
 * Pipeline
 *
 * Offer the asset pipeline as connect middleware
 *
 */

exports.pipeline = function(root){
  console.log("Deprecated, please use MOUNT instead, this will be removed in a future version.");
  var publicPath = path.resolve(root)
  var terra = terraform.root(publicPath)

  return function(req, rsp, next){
    var normalizedPath  = helpers.normalizeUrl(req.url)
    var priorityList    = terraform.helpers.buildPriorityList(normalizedPath)
    var sourceFile      = terraform.helpers.findFirstFile(publicPath, priorityList)

    if(!sourceFile){
      var tsSourceFile = helpers.findSourceForExtensions(publicPath, normalizedPath, 'js', helpers.tsExtensions)
      if(!tsSourceFile) return next()
      return tsProcessor.compile(publicPath, tsSourceFile, {}, function(error, body){
        if(error) return next(error)
        if(!body && body !== '') return next()
        var mimeType = helpers.mimeType(tsSourceFile)
        var charset  = mime.charsets.lookup(mimeType)
        rsp.statusCode = 200
        rsp.setHeader('Content-Type', mimeType + (charset ? '; charset=' + charset.toLowerCase() : ''))
        rsp.setHeader('Content-Length', Buffer.byteLength(body, charset))
        rsp.end(body)
      })
    }

    var render = helpers.isSass(sourceFile)
      ? function(file, cb){ scssProcessor.compile(publicPath, file, {}, cb) }
      : terra.render.bind(terra)

    render(sourceFile, function(error, body){
      if(error) return next(error)
      if(!body) return next() // 404

      var outputType = terraform.helpers.outputType(sourceFile)
      var mimeType   = helpers.mimeType(outputType)
      var charset    = mime.charsets.lookup(mimeType)
      rsp.statusCode = 200
      rsp.setHeader('Content-Type', mimeType + (charset ? '; charset=' + charset.toLowerCase() : ''))
      rsp.setHeader('Content-Length', Buffer.byteLength(body, charset));
      rsp.end(body)
    })

  }

}

exports.pkg = pkg

/**
 * Export middleware
 *
 * Make sure middleware is accessible
 * when using harp as a library
 *
 */
exports.middleware = middleware;

/**
 * Compile
 *
 * Compiles Single Harp Application.
 *
 */

exports.compile = function(projectPath, outputPath, options, callback){
  if (typeof outputPath === "function"){
    callback   = outputPath
    outputPath = "www"
    options    = { log: false }
  } else if (typeof options === "function"){
    callback = options
    options  = { log: false }
  }

  if (!options){
    options = { log: false }
  }

  if (!outputPath){
    outputPath = "www"
  }

  const compileStart = process.hrtime()

  var stats = {
    types: {}
  }


  /**
   * Setup all the paths and collect all the data
   */

  try{
    outputPath = path.resolve(projectPath, outputPath)
    var setup  = helpers.setup(projectPath, "production")
    var terra  = terraform.root(setup.publicPath, setup.config.globals)
  }catch(err){
    return callback(err)
  }


  /**
   * Protect the user (as much as possible) from compiling up the tree
   * resulting in the project deleting its own source code.
   */

  if(!helpers.willAllow(projectPath, outputPath)){
    return callback({
      type: "Invalid Output Path",
      message: "Output path cannot be greater then one level up from project path and must be in directory starting with `_` (underscore).",
      projectPath: projectPath,
      outputPath: outputPath
    })
  }

  /**
   * Never wipe a directory h4rp did not build. The output directory is
   * cleaned before every build, so it must be empty, missing, or carry
   * the marker a previous h4rp build left (`.h4rp-build`). `clean: true`
   * (`--clean`) overrides this for a directory you know is disposable.
   */

  var BUILD_MARKER = '.h4rp-build'
  var TMP_NAME     = /^\.h4rp-tmp-(\d+)-\d+$/
  try{
    var existing = fs.existsSync(outputPath) ? fs.readdirSync(outputPath) : []
  }catch(e){
    return callback({ type: "Invalid Output Path", message: "Output path is not a readable directory: " + outputPath, outputPath: outputPath })
  }
  var leftovers = existing.filter(function(name){ return !/^\.git/.test(name) && name !== BUILD_MARKER && !TMP_NAME.test(name) })
  if(leftovers.length > 0 && existing.indexOf(BUILD_MARKER) === -1 && !options.clean){
    return callback({
      type: "Unsafe Output Path",
      message: "Output path is not empty and was not created by h4rp, so it will not be deleted: " + outputPath +
        ". Use an empty or new directory, or pass --clean if its contents may be removed.",
      outputPath: outputPath
    })
  }

  /**
   * Build into a temporary sibling directory and move the result into
   * place only when the whole build succeeded, so a failed build leaves
   * the previous output untouched.
   */

  var finalOutput = outputPath
  var tmpName     = ".h4rp-tmp-" + process.pid + "-" + Date.now()
  // inside the build directory: needs no write access to its parent
  // (a Docker volume mounted at /out) and stays on the same disk
  var tmpOutput   = path.join(finalOutput, tmpName)
  var aborted     = false
  outputPath      = tmpOutput

  try{
    fs.mkdirpSync(finalOutput)
    // leftovers of builds that were killed
    fs.readdirSync(finalOutput).forEach(function(name){
      var m = TMP_NAME.exec(name)
      if(!m) return
      var alive = false
      try{ process.kill(parseInt(m[1], 10), 0); alive = parseInt(m[1], 10) !== process.pid }catch(e){}
      if(!alive) fs.removeSync(path.join(finalOutput, name))
    })
  }catch(e){
    return callback({ type: "Invalid Output Path", message: "Cannot write to the build directory: " + e.message, outputPath: finalOutput })
  }

  // interrupted builds remove their temporary directory
  var signals = ["SIGINT", "SIGTERM", "SIGHUP"]
  var cleanup = function(){ try{ fs.removeSync(tmpOutput) }catch(e){} }
  var onSignal = function(sig){
    aborted = true
    cleanup()
    unwatch()
    process.kill(process.pid, sig)
  }
  var unwatch = function(){
    signals.forEach(function(sig){ process.removeListener(sig, onSignal) })
    process.removeListener("exit", cleanup)
  }
  signals.forEach(function(sig){ process.on(sig, onSignal) })
  process.on("exit", cleanup)

  var finishCallback = callback
  callback = function(err, result){
    unwatch()
    if(err){
      aborted = true
      cleanup()
      // writes that were already in flight may recreate it
      setTimeout(cleanup, 1000).unref()
      return finishCallback(err)
    }
    try{
      var projectReal = path.resolve(projectPath)
      fs.readdirSync(finalOutput).forEach(function(name){
        var full = path.resolve(finalOutput, name)
        if(name === tmpName || /^\.git/.test(name)) return
        if(full === projectReal || projectReal.indexOf(full + path.sep) === 0) return
        fs.removeSync(full)
      })
      fs.readdirSync(tmpOutput).forEach(function(name){
        fs.moveSync(path.join(tmpOutput, name), path.join(finalOutput, name), { overwrite: true })
      })
      fs.removeSync(tmpOutput)
    }catch(e){
      cleanup()
      return finishCallback(e)
    }
    finishCallback(null, result)
  }

  var toHuman = helpers.toHuman
  var skipped = {}


  /**
   * Compile and save file
   */

  var compileFile = function(file, done){
    var doneFile = done
    if(helpers.isHiddenPath(file) || skipped[file]) return done()
    process.nextTick(function () {
      var writeOutput = function(error, body, outRelPath, cb){
        var done = cb || doneFile
        if(error) return done(error)
        if(!body && body !== '') return done()
        if(body === null || body === undefined) return done()
        if(aborted) return done()
        var dest = path.resolve(outputPath, outRelPath)
        fs.mkdirp(path.dirname(dest), function(err){
          if(err) return done(err)
          var sizeInBytes = Buffer.isBuffer(body) ? body.length : Buffer.byteLength(body, 'utf8')
          var sizeHuman   = toHuman(sizeInBytes)
          var sizePadded  = sizeHuman.padStart(8, " ")
          var filePath    = `/${ outRelPath }`
          if (options.log){
            console.log(sizePadded.green, filePath)
          }
          fs.writeFile(dest, body, done)
        })
      }

      if(wasmProcessor.isWasmSource(file)){
        if(terraform.helpers.shouldIgnore(file)) return done()
        if(/(^|[\\/])node_modules[\\/]/.test(file)) return done()
        return wasmProcessor.compile(setup.publicPath, file, { env: 'production' }, function(error, body){
          writeOutput(error, body, wasmProcessor.outputPath(file))
        })
      }

      if(helpers.isTypeScript(file)){
        if(terraform.helpers.shouldIgnore(file)) return done()
        // dependencies are bundled through imports, declarations emit nothing
        if(/(^|[\\/])node_modules[\\/]/.test(file) || /\.d\.[mc]?ts$/i.test(file)) return done()
        var tsOut = helpers.outputPathForTs(file)
        return tsProcessor.compile(setup.publicPath, file, {
          env: 'production',
          minify: options.hasOwnProperty('minify') ? options.minify : true,
          sourceMap: Boolean(options.sourceMap)
        }, function(error, body){
          writeOutput(error, body, tsOut)
        })
      }

      if(helpers.isSass(file)){
        if(terraform.helpers.shouldIgnore(file)) return done()
        var cssOut = terraform.helpers.outputPath(file)
        return scssProcessor.compile(setup.publicPath, file, {
          env: 'production',
          projectPath: projectPath,
          style: options.style || 'compressed'
        }, function(error, body){
          writeOutput(error, body, cssOut)
        })
      }

      terra.render(file, function(error, body){
        if(error) return done(error)
        var pageCount = terraform.helpers.isTemplate(file) ? terra.pageCount(file) : 1
        if(pageCount <= 1) return writeOutput(error, body, terraform.helpers.outputPath(file))

        // paginated template: page 1 at its own path, page N at <base>/page/N/index.html
        var pages = []
        for(var n = 2; n <= pageCount; n++) pages.push(n)
        writeOutput(null, body, terraform.helpers.outputPath(file), function(err){
          if(err) return done(err)
          async.eachSeries(pages, function(n, next){
            terra.render(file, { paginationPage: n }, function(error, pageBody){
              writeOutput(error, pageBody, terra.pageOutputPath(file, n), next)
            })
          }, done)
        })
      })
    })
  }


  /**
   * Copy File
   *
   * TODO: reference ignore extensions from a terraform helper.
   */
  var copyFile = function(file, done){
    if(helpers.isHiddenPath(file) || skipped[file] || aborted) return done()
    var ext = path.extname(file)
    if(!terraform.helpers.shouldIgnore(file) && !wasmProcessor.isWasmSource(file) && !wasmProcessor.isHelperSource(file) && [".jsx", ".jade", ".ejs", ".md", ".pug", ".dj", ".styl", ".less", ".scss", ".sass", ".coffee", ".cjs", ".ts", ".tsx", ".mts", ".cts"].indexOf(ext.toLowerCase()) === -1){
      var localPath = path.resolve(outputPath, file)
      fs.mkdirp(path.dirname(localPath), function(err){
        if(err) return done(err)
        fs.stat(path.resolve(setup.publicPath, file), function(err, stats){
          if(err) return done(err)
          var sizeInBytes = stats.size
          var sizeHuman   = toHuman(sizeInBytes)
          var sizePadded  = sizeHuman.padStart(8, " ")
          var filePath    = `/${ file }`
          if (options.log){
            console.log(sizePadded.grey, filePath)    
          }
          fs.copy(path.resolve(setup.publicPath, file), localPath, done)
        })
      })
    }else{
      done()
    }
  }

  /**
   * Scan dir, Compile Less and Jade, Copy the others
   */

  helpers.prime(outputPath, { ignore: projectPath }, function(err){
    if(err) return callback({ type: "Invalid Output Path", message: "Cannot write to the build directory: " + err.message, outputPath: finalOutput })

    helpers.ls(setup.publicPath, function(err, results){
      if(err) return callback(err)

      // files reached through symlinks that point outside public are left out
      var followSymlinks = Boolean(options['follow-symlinks'] || options.followSymlinks)
      results.forEach(function(file){
        if(helpers.isHiddenPath(file)) return
        if(!followSymlinks && helpers.isOutside(setup.publicPath, file)){
          skipped[file] = true
          if(options.log) console.log("  skipped", "/" + file, "(symlink outside the project; use --follow-symlinks)")
        }
      })
      /**
       * Several sources for one output (index.jade + index.md, a static
       * index.html + index.md, s.less + s.scss): build only the one the
       * development server would serve, so both always agree.
       *   1. a static file with that exact name
       *   2. the template the priority list finds first
       */
      var outputOf = function(file){
        if(wasmProcessor.isWasmSource(file)) return wasmProcessor.outputPath(file)
        if(helpers.isTypeScript(file)) return helpers.outputPathForTs(file)
        return terraform.helpers.outputPath(file)
      }
      var byOutput = {}
      results.forEach(function(file){
        if(skipped[file] || helpers.isHiddenPath(file) || terraform.helpers.shouldIgnore(file)) return
        var out = outputOf(file).replace(/\\/g, '/')
        ;(byOutput[out] = byOutput[out] || []).push(file)
      })
      Object.keys(byOutput).forEach(function(out){
        var group = byOutput[out]
        if(group.length < 2) return
        var winner = group.filter(function(f){ return f.replace(/\\/g, '/') === out })[0]
        if(!winner){
          var first = terraform.helpers.findFirstFile(setup.publicPath, terraform.helpers.buildPriorityList(out))
          winner = group.filter(function(f){ return first && f.replace(/\\/g, '/') === first.replace(/\\/g, '/') })[0]
        }
        if(!winner) winner = group.slice().sort()[0]
        group.forEach(function(f){
          if(f === winner) return
          skipped[f] = true
          if(options.log) console.log("  skipped", "/" + f, "(/" + winner + " already builds /" + out + ")")
        })
      })

      async.each(results, compileFile, function(err){
        if(err){
          callback(err)
        }else{
          async.each(results, copyFile, function(err){
            if(err) return callback(err)

            /**
             * Optional sitemap / RSS feed (harp.json `sitemap`, `feed`).
             * A file the project already produced at that path wins.
             */
            try{
              var generated = feeds.generate(setup.config, terra, setup.publicPath)
            }catch(e){
              return callback(e)
            }
            for(var gi = 0; gi < generated.length; gi++){
              var rel = path.relative(outputPath, path.resolve(outputPath, generated[gi].path))
              if(!rel || rel === '..' || rel.indexOf('..' + path.sep) === 0 || path.isAbsolute(rel)){
                return callback({ type: "Invalid Output Path", message: "Generated file would be written outside the build directory: " + generated[gi].path })
              }
            }
            generated.forEach(function(file){
              var dest = path.resolve(outputPath, file.path)
              if(fs.existsSync(dest)) return
              fs.mkdirpSync(path.dirname(dest))
              fs.writeFileSync(dest, file.body)
              if(options.log){
                console.log(toHuman(Buffer.byteLength(file.body)).padStart(8, " ").green, "/" + file.path)
              }
            })

            stats.duration = process.hrtime(compileStart)

            try{
              fs.writeFileSync(path.join(outputPath, BUILD_MARKER), "This directory is generated by h4rp and is emptied on every build.\n")
            }catch(e){}

            setup.config['harp_version'] = pkg.version
            delete setup.config.globals
            setup.stats = stats
            callback(null, setup)
          })
        }
      })
    })
  })

}
