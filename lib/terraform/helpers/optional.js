var path   = require("path")
var Module = require("module")
var TerraformError = require("../error").TerraformError

/**
 * Optional processors (less, stylus, coffeescript) are not bundled.
 * They are loaded from h4rp's own dependencies, the project, or the
 * current directory. When missing, an error is returned to the caller
 * (shown on the error page / build output) instead of exiting.
 */

exports.load = function(name, rootPath){
  try{ return require(name) }catch(e){}
  var dirs = [rootPath, rootPath && path.dirname(path.resolve(rootPath)), process.cwd()]
  for(var i = 0; i < dirs.length; i++){
    if(!dirs[i]) continue
    try{
      return Module.createRequire(path.join(path.resolve(dirs[i]), "noop.js"))(name)
    }catch(e){}
  }
  return null
}

exports.missing = function(name, source, dest, filePath){
  return new TerraformError({
    source:   source,
    dest:     dest,
    name:     "Missing Dependency",
    message:  "`" + name + "` is not installed. Run `npm install --save-dev " + name + "` in your project.",
    filename: filePath,
    lineno:   -1,
    stack:    ""
  })
}
