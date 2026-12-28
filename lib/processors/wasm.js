var path = require('path')
var fs   = require('fs')
var os   = require('os')
var execFile = require('child_process').execFile
var Module   = require('module')
var terraform = require('../terraform/terraform')

var TerraformError = terraform.helpers.TerraformError

/**
 * WebAssembly
 *
 * Sources follow Harp's alternate-extension convention: `name.wasm.<ext>`
 * compiles to `name.wasm`. Plain `name.wat` works too.
 *
 *   .wat         WebAssembly text       built in (wabt)
 *   .wasm.ts     AssemblyScript         `npm i -D assemblyscript` in the project
 *   .wasm.zig    Zig                    `zig` on PATH
 *   .wasm.rs     Rust                   `rustc` + wasm32-unknown-unknown target
 *   .wasm.go     TinyGo                 `tinygo` on PATH
 *   .wasm.c      C                      `clang` (or `zig cc`) on PATH
 *   .wasm.mbt    MoonBit                `moon` on PATH
 */

var LANGS = {
  wat: 'WAT', ts: 'AssemblyScript', zig: 'Zig', rs: 'Rust', go: 'TinyGo', c: 'C', mbt: 'MoonBit'
}

exports.extensions = Object.keys(LANGS)

/**
 * Helper sources: files a WebAssembly source pulls in (`util.zig`,
 * `helper.h`, `mod.rs`, ...). h4rp has no other use for these
 * extensions, so they are never served or copied either.
 */

var HELPER_EXTS = exports.helperExtensions = ['zig', 'rs', 'go', 'mbt', 'c', 'h', 'wat']

exports.isHelperSource = function(filePath){
  var ext = path.extname(String(filePath || '').split('?')[0]).replace(/^\./, '').toLowerCase()
  return HELPER_EXTS.indexOf(ext) !== -1
}

var sourceLang = exports.sourceLang = function(filePath){
  var p = String(filePath).toLowerCase()
  var m = /\.wasm\.(wat|ts|zig|rs|go|c|mbt)$/.exec(p)
  if(m) return m[1]
  if(/\.wat$/.test(p)) return 'wat'
  return null
}

exports.isWasmSource = function(filePath){
  return sourceLang(filePath) !== null
}

exports.outputPath = function(filePath){
  return filePath.replace(/\.wasm\.(wat|ts|zig|rs|go|c|mbt)$/i, '.wasm').replace(/\.wat$/i, '.wasm')
}

/**
 * Finds the source for a `/name.wasm` request.
 */

exports.findSource = function(publicPath, normalizedPath){
  if(!/\.wasm$/i.test(normalizedPath)) return null
  var rel = normalizedPath.replace(/^[\/\\]+/, '')
  var candidates = exports.extensions.map(function(ext){ return rel + '.' + ext })
  candidates.push(rel.replace(/\.wasm$/i, '.wat'))
  return terraform.helpers.findFirstFile(publicPath, candidates)
}

var toError = function(lang, filePath, message, lineno, source){
  return new TerraformError({
    source:   LANGS[lang] || 'WebAssembly',
    dest:     'WebAssembly',
    name:     'WebAssembly Error',
    message:  String(message || 'compile error').trim(),
    filename: filePath,
    lineno:   lineno || -1,
    stack:    source || ''
  })
}

var firstLine = function(text, filePath){
  // pull "file:LINE:COL" out of compiler output when present
  var base = path.basename(filePath)
  var re = new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[:(](\\d+)')
  var m = re.exec(text || '')
  return m ? parseInt(m[1], 10) : -1
}

var which = function(cmd){
  var dirs = (process.env.PATH || '').split(path.delimiter)
  for(var i = 0; i < dirs.length; i++){
    var full = path.join(dirs[i], cmd)
    try{ fs.accessSync(full, fs.constants.X_OK); return full }catch(e){}
  }
  return null
}

var missing = function(lang, filePath, hint){
  return toError(lang, filePath, LANGS[lang] + ' toolchain not found. ' + hint)
}

var run = function(cmd, args, opts, cb){
  execFile(cmd, args, Object.assign({ timeout: 180000, maxBuffer: 16 * 1024 * 1024 }, opts), function(err, stdout, stderr){
    cb(err, String(stdout || ''), String(stderr || ''))
  })
}

var withTmp = function(fn, cb){
  fs.mkdtemp(path.join(os.tmpdir(), 'h4rp-wasm-'), function(err, dir){
    if(err) return cb(err)
    fn(dir, function(){
      var args = arguments
      fs.rm(dir, { recursive: true, force: true }, function(){ cb.apply(null, args) })
    })
  })
}

var readOut = function(lang, filePath, outFile, cb){
  fs.readFile(outFile, function(err, buf){
    if(err) return cb(toError(lang, filePath, 'compiler produced no output'))
    cb(null, buf)
  })
}

var external = function(lang, filePath, source, build, cb){
  withTmp(function(dir, done){
    build(dir, function(err, cmd, args, outFile, opts){
      if(err) return done(err)
      run(cmd, args, opts || { cwd: dir }, function(e, stdout, stderr){
        if(e){
          var text = (stderr || stdout || e.message)
          return done(toError(lang, filePath, text.split('\n').filter(Boolean).slice(0, 12).join('\n'), firstLine(text, filePath), source))
        }
        readOut(lang, filePath, outFile, done)
      })
    })
  }, cb)
}

/**
 * Loaders
 */

var wabtPromise = null
var compileWat = function(filePath, source, cb){
  if(!wabtPromise) wabtPromise = require('wabt')()
  wabtPromise.then(function(wabt){
    var mod
    try{
      mod = wabt.parseWat(path.basename(filePath), source, { mutable_globals: true, sat_float_to_int: true, sign_extension: true, bulk_memory: true, multi_value: true, simd: true })
      mod.resolveNames()
      mod.validate()
      var buf = Buffer.from(mod.toBinary({ log: false, write_debug_names: false }).buffer)
      mod.destroy()
      cb(null, buf)
    }catch(e){
      if(mod) try{ mod.destroy() }catch(x){}
      var m = /:(\d+):\d+/.exec(e.message || '')
      cb(toError('wat', filePath, e.message, m ? parseInt(m[1], 10) : -1, source))
    }
  }, function(e){ cb(toError('wat', filePath, e.message)) })
}

var resolveFrom = function(dir, request){
  try{
    return Module.createRequire(path.join(dir, 'noop.js')).resolve(request)
  }catch(e){
    return null
  }
}

var compileAssemblyScript = function(rootPath, filePath, source, options, cb){
  var tried = [process.cwd(), rootPath, path.dirname(rootPath), __dirname]
  var ascPath = null
  for(var i = 0; i < tried.length && !ascPath; i++){
    var pkg = resolveFrom(tried[i], 'assemblyscript/package.json')
    if(pkg) ascPath = path.join(path.dirname(pkg), 'dist', 'asc.js')
  }
  if(!ascPath || !fs.existsSync(ascPath)){
    return cb(missing('ts', filePath, 'Run `npm i -D assemblyscript` in your project.'))
  }

  import(require('url').pathToFileURL(ascPath).href).then(function(asc){
    var output = null
    var stderr = []
    var args = [filePath, '--outFile', 'out.wasm', '--runtime', 'stub']
    if(options.env !== 'development') args.push('-O3', '--noAssert')
    else args.push('--debug')

    return asc.main(args, {
      writeFile: function(name, contents){ if(/\.wasm$/.test(name)) output = Buffer.from(contents) },
      stdout: { write: function(){ return true } },
      stderr: { write: function(s){ stderr.push(String(s)); return true } }
    }).then(function(result){
      if(result.error || !output){
        var text = stderr.join('').replace(/\u001b\[[0-9;]*m/g, '')
        return cb(toError('ts', filePath, (text || (result.error && result.error.message) || 'compile error').split('\n').filter(Boolean).slice(0, 12).join('\n'), firstLine(text, filePath), source))
      }
      cb(null, output)
    })
  }).catch(function(e){ cb(toError('ts', filePath, e.message, -1, source)) })
}

var compileZig = function(filePath, source, options, cb){
  var zig = which('zig')
  if(!zig) return cb(missing('zig', filePath, 'Install Zig (https://ziglang.org/download/).'))
  external('zig', filePath, source, function(dir, go){
    var out = path.join(dir, 'out.wasm')
    go(null, zig, ['build-exe', filePath, '-target', 'wasm32-freestanding', '-fno-entry', '-rdynamic',
      '-O', options.env === 'development' ? 'Debug' : 'ReleaseSmall', '-femit-bin=' + out,
      '--cache-dir', path.join(dir, 'cache'), '--global-cache-dir', path.join(os.tmpdir(), 'h4rp-zig-cache')], out)
  }, cb)
}

var compileRust = function(filePath, source, options, cb){
  var rustc = which('rustc')
  if(!rustc) return cb(missing('rs', filePath, 'Install Rust (https://rustup.rs) and run `rustup target add wasm32-unknown-unknown`.'))
  external('rs', filePath, source, function(dir, go){
    var out = path.join(dir, 'out.wasm')
    var args = ['--target', 'wasm32-unknown-unknown', '--crate-type', 'cdylib', '--crate-name', 'h4rp_wasm', '--edition', '2021', '-o', out, filePath]
    if(options.env !== 'development') args.splice(0, 0, '-C', 'opt-level=s', '-C', 'strip=symbols')
    go(null, rustc, args, out)
  }, cb)
}

var compileTinyGo = function(filePath, source, options, cb){
  var tinygo = which('tinygo')
  if(!tinygo) return cb(missing('go', filePath, 'Install TinyGo (https://tinygo.org/getting-started/install/).'))
  external('go', filePath, source, function(dir, go){
    var out = path.join(dir, 'out.wasm')
    var args = ['build', '-o', out, '-target', 'wasm-unknown', '-no-debug']
    if(options.env !== 'development') args.push('-opt', 'z')
    args.push(filePath)
    go(null, tinygo, args, out, { cwd: dir, env: Object.assign({}, process.env, { GOCACHE: path.join(os.tmpdir(), 'h4rp-go-cache'), XDG_CACHE_HOME: path.join(os.tmpdir(), 'h4rp-tinygo-cache') }) })
  }, cb)
}

var compileC = function(filePath, source, options, cb){
  var clang = which('clang')
  var zig = clang ? null : which('zig')
  if(!clang && !zig) return cb(missing('c', filePath, 'Install clang (with the wasm32 target) or Zig.'))
  external('c', filePath, source, function(dir, go){
    var out = path.join(dir, 'out.wasm')
    var opt = options.env === 'development' ? '-O0' : '-Os'
    var flags = ['--target=wasm32-freestanding', '-nostdlib', opt, '-fvisibility=default', '-fno-sanitize=all', '-Wl,--no-entry', '-Wl,--export-dynamic', '-o', out, filePath]
    if(clang) go(null, clang, flags.map(function(f){ return f === '--target=wasm32-freestanding' ? '--target=wasm32' : f }), out)
    else go(null, zig, ['cc'].concat(flags), out, { cwd: dir, env: Object.assign({}, process.env, { ZIG_GLOBAL_CACHE_DIR: path.join(os.tmpdir(), 'h4rp-zig-cache'), ZIG_LOCAL_CACHE_DIR: path.join(dir, 'cache') }) })
  }, cb)
}

var compileMoonBit = function(filePath, source, options, cb){
  var moon = which('moon')
  if(!moon) return cb(missing('mbt', filePath, 'Install MoonBit (https://www.moonbitlang.com/download/).'))
  // every top-level `pub fn name(` becomes an export
  var exportsList = []
  var re = /^pub\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm, m
  while((m = re.exec(source))) if(exportsList.indexOf(m[1]) === -1) exportsList.push(m[1])

  external('mbt', filePath, source, function(dir, go){
    try{
      // current moon uses the `moon.mod` / `moon.pkg` DSL (JSON configs are rejected)
      fs.writeFileSync(path.join(dir, 'moon.mod'), 'name = "h4rp/wasm"\n\nversion = "0.0.0"\n')
      fs.mkdirSync(path.join(dir, 'main'))
      fs.writeFileSync(path.join(dir, 'main', 'moon.pkg'), 'options(\n  link: {\n    "wasm": {\n      "exports": ' + JSON.stringify(exportsList) + ',\n    },\n  },\n)\n')
      fs.writeFileSync(path.join(dir, 'main', 'main.mbt'), source)
    }catch(e){ return go(e) }
    var mode = options.env === 'development' ? '--debug' : '--release'
    var out = path.join(dir, '_build', 'wasm', mode.slice(2), 'build', 'main', 'main.wasm')
    go(null, moon, ['build', '--target', 'wasm', mode], out)
  }, cb)
}

/**
 * Compile
 *
 *   compile(rootPath, "lib/add.wasm.zig", { env }, function(err, buffer){ ... })
 */

/**
 * Development cache
 *
 * A result is reused while no file that a WebAssembly build can read
 * changed: every source and helper extension above plus `.ts` (for
 * AssemblyScript imports) anywhere in the project, outside
 * node_modules. Fingerprint = path, size and mtime of each of them.
 * Concurrent requests for one source share a single compiler run.
 */

var cache   = {}
var pending = {}
var FINGERPRINT_EXTS = HELPER_EXTS.concat(['ts'])

var fingerprint = function(rootPath){
  var parts = []
  var walk = function(dir, depth){
    if(depth > 32) return
    var entries
    try{ entries = fs.readdirSync(dir, { withFileTypes: true }) }catch(e){ return }
    entries.forEach(function(ent){
      if(ent.name === 'node_modules' || ent.name[0] === '.') return
      var full = path.join(dir, ent.name)
      if(ent.isDirectory()) return walk(full, depth + 1)
      var ext = path.extname(ent.name).replace(/^\./, '').toLowerCase()
      if(FINGERPRINT_EXTS.indexOf(ext) === -1) return
      try{
        var st = fs.statSync(full)
        parts.push(full + ':' + st.size + ':' + st.mtimeMs)
      }catch(e){}
    })
  }
  walk(path.resolve(rootPath), 0)
  return parts.sort().join('|')
}

exports.clearCache = function(){ cache = {} }

exports.compile = function(rootPath, filePath, options, callback){
  if(typeof options === 'function'){ callback = options; options = {} }
  options = options || {}
  if(options.env === 'production' || options.cache === false) return compileNow(rootPath, filePath, options, callback)

  var key = path.resolve(rootPath, filePath) + '\0' + (options.env || 'development')
  var fp  = fingerprint(rootPath)
  var hit = cache[key]
  if(hit && hit.fp === fp) return process.nextTick(function(){ callback(null, hit.buf) })

  var waitKey = key + '\0' + fp
  if(pending[waitKey]) return pending[waitKey].push(callback)
  pending[waitKey] = [callback]
  compileNow(rootPath, filePath, options, function(err, buf){
    if(!err && buf) cache[key] = { fp: fp, buf: buf }
    var waiting = pending[waitKey]
    delete pending[waitKey]
    waiting.forEach(function(cb){ cb(err, buf) })
  })
}

var compileNow = function(rootPath, filePath, options, callback){
  if(typeof options === 'function'){ callback = options; options = {} }
  options = options || {}
  if(!options.env) options.env = 'development'

  var lang = sourceLang(filePath)
  var full = path.resolve(rootPath, filePath)

  fs.readFile(full, 'utf8', function(err, source){
    if(err) return callback(null, null)
    switch(lang){
      case 'wat': return compileWat(full, source, callback)
      case 'ts':  return compileAssemblyScript(rootPath, full, source, options, callback)
      case 'zig': return compileZig(full, source, options, callback)
      case 'rs':  return compileRust(full, source, options, callback)
      case 'go':  return compileTinyGo(full, source, options, callback)
      case 'c':   return compileC(full, source, options, callback)
      case 'mbt': return compileMoonBit(full, source, options, callback)
      default:    return callback(null, null)
    }
  })
}
