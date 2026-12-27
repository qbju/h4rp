var path = require('path')
var fs = require('fs')
var terraform = require('../terraform/terraform')

var TerraformError = terraform.helpers.TerraformError

var LOADER_MAP = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.mts': 'ts',
  '.cts': 'ts'
}

var isBun = typeof process !== 'undefined' && process.versions && Boolean(process.versions.bun)

var loadEsbuild = function(){
  try{
    return require('esbuild')
  }catch(e){
    return null
  }
}

var formatEsbuildError = function(e, filePath, fileContents){
  var first = e && Array.isArray(e.errors) && e.errors[0]
  var lineno = first && first.location && first.location.line
    ? parseInt(first.location.line, 10)
    : -1
  var message = (first && first.text) || (e && e.message) || 'TypeScript compile error'
  var filename = (first && first.location && first.location.file) || filePath

  return new TerraformError({
    source: 'TypeScript',
    dest: 'JavaScript',
    name: 'TypeScript Error',
    message: message,
    filename: filename,
    lineno: lineno,
    stack: fileContents || (first && first.text) || ''
  })
}

var compileWithBun = function(srcFullPath, filePath, ext, fileContents){
  var loader = LOADER_MAP[ext] || 'ts'
  var transpiler = new globalThis.Bun.Transpiler({ loader: loader })
  return transpiler.transformSync(fileContents, loader)
}

exports.extensions = ['ts', 'tsx', 'mts', 'cts']

exports.isTypeScript = function(filePath){
  if(/\.wasm\.ts$/i.test(filePath)) return false
  var ext = path.extname(filePath).toLowerCase()
  return Object.prototype.hasOwnProperty.call(LOADER_MAP, ext)
}

exports.compile = function(rootPath, filePath, options, callback){
  if(typeof options === 'function'){
    callback = options
    options = {}
  }
  options = options || {}

  var srcFullPath = path.resolve(rootPath, filePath)
  var ext = path.extname(srcFullPath).toLowerCase()
  var fileContents = null

  try{
    fileContents = fs.readFileSync(srcFullPath, 'utf8')
  }catch(e){
    return callback(null, null)
  }

  var esbuild = loadEsbuild()
  var preferBun = options.transpiler === 'bun' || (!esbuild && isBun && globalThis.Bun && globalThis.Bun.Transpiler)

  if(preferBun){
    try{
      var bunOutput = compileWithBun(srcFullPath, filePath, ext, fileContents)
      return callback(null, bunOutput)
    }catch(e){
      return callback(new TerraformError({
        source: 'TypeScript',
        dest: 'JavaScript',
        name: 'TypeScript Error',
        message: e && e.message ? e.message : 'TypeScript transpile error',
        filename: filePath,
        lineno: e && e.line ? parseInt(e.line, 10) : -1,
        stack: fileContents
      }))
    }
  }

  if(!esbuild){
    return callback(new TerraformError({
      source: 'TypeScript',
      dest: 'JavaScript',
      name: 'TypeScript Error',
      message: 'No TypeScript compiler available. Install "esbuild" or run under Bun.',
      filename: filePath,
      lineno: -1,
      stack: fileContents
    }))
  }

  var isProd = options.env === 'production' || process.env.NODE_ENV === 'production'
  var minify = Object.prototype.hasOwnProperty.call(options, 'minify')
    ? Boolean(options.minify)
    : isProd
  var enableSourceMap = Object.prototype.hasOwnProperty.call(options, 'sourceMap')
    ? Boolean(options.sourceMap)
    : !isProd

  try{
    var format = ext === '.mts' ? 'esm' : (ext === '.cts' ? 'cjs' : 'iife')
    var result = esbuild.buildSync({
      entryPoints: [srcFullPath],
      absWorkingDir: rootPath,
      bundle: true,
      write: false,
      minify: minify,
      format: format,
      loader: {
        '.ts': 'ts',
        '.tsx': 'tsx',
        '.mts': 'ts',
        '.cts': 'ts'
      },
      target: options.target || 'es2020',
      sourcemap: enableSourceMap ? 'inline' : false,
      logLevel: 'silent'
    })

    if(!result || !result.outputFiles || !result.outputFiles[0]){
      return callback(null, '')
    }

    return callback(null, result.outputFiles[0].text)
  }catch(e){
    return callback(formatEsbuildError(e, filePath, fileContents))
  }
}
