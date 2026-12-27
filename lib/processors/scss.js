var path = require('path')
var fs = require('fs')
var url = require('url')
var sass = require('sass')
var terraform = require('../terraform/terraform')

var TerraformError = terraform.helpers.TerraformError

exports.extensions = ['scss', 'sass']

exports.isSass = function(filePath){
  var ext = path.extname(filePath).toLowerCase()
  return ext === '.scss' || ext === '.sass'
}

var buildLoadPaths = function(rootPath, srcFullPath, options){
  var resolvedRoot = path.resolve(rootPath)
  var candidates = [
    path.dirname(srcFullPath),
    resolvedRoot,
    path.dirname(resolvedRoot),
    path.join(resolvedRoot, 'node_modules'),
    path.join(path.dirname(resolvedRoot), 'node_modules')
  ]

  if(options && options.projectPath){
    candidates.push(path.join(path.resolve(options.projectPath), 'node_modules'))
  }
  if(options && Array.isArray(options.loadPaths)){
    candidates = candidates.concat(options.loadPaths)
  }

  var seen = Object.create(null)
  return candidates.filter(function(dir){
    if(!dir || seen[dir]) return false
    seen[dir] = true
    return true
  })
}

exports.compile = function(rootPath, filePath, options, callback){
  if(typeof options === 'function'){
    callback = options
    options = {}
  }
  options = options || {}

  var srcFullPath = path.resolve(rootPath, filePath)
  var fileContents

  try{
    fileContents = fs.readFileSync(srcFullPath)
  }catch(e){
    return callback(null, null)
  }

  var isProd = options.env === 'production' || process.env.NODE_ENV === 'production'
  var style = options.style || (isProd ? 'compressed' : 'expanded')
  var enableSourceMap = Object.prototype.hasOwnProperty.call(options, 'sourceMap')
    ? Boolean(options.sourceMap)
    : !isProd
  var inlineSourceMap = Object.prototype.hasOwnProperty.call(options, 'inlineSourceMap')
    ? Boolean(options.inlineSourceMap)
    : enableSourceMap
  var loadPaths = buildLoadPaths(rootPath, srcFullPath, options)

  try{
    var result = sass.compile(srcFullPath, {
      loadPaths: loadPaths,
      style: style,
      sourceMap: enableSourceMap,
      sourceMapIncludeSources: enableSourceMap
    })
    var css = result.css.toString()
    var map = result.sourceMap ? JSON.stringify(result.sourceMap) : null
    if(enableSourceMap && inlineSourceMap && map){
      var b64 = Buffer.from(map, 'utf8').toString('base64')
      css += '\n/*# sourceMappingURL=data:application/json;charset=utf-8;base64,' + b64 + ' */'
    }
    return callback(null, css, map)
  }catch(e){
    var filename = filePath
    if(e && e.span && e.span.url){
      try{
        filename = e.span.url.protocol === 'file:'
          ? url.fileURLToPath(e.span.url)
          : e.span.url.toString()
      }catch(err){
        filename = filePath
      }
    }

    var error = new TerraformError({
      source: 'Sass',
      dest: 'CSS',
      lineno: (e && e.span && e.span.start ? e.span.start.line + 1 : -1),
      name: 'Sass Error',
      message: (e && (e.sassMessage || e.message)) || 'Sass compile error',
      filename: filename,
      stack: fileContents.toString()
    })
    return callback(error)
  }
}
