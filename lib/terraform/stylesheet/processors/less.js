var TerraformError = require("../../error").TerraformError
var optional       = require("../../helpers/optional")
var path  = require("path")
var fs    = require("fs")

exports.compile = function(rootPath, filePath, options, callback){

  var less = optional.load("less", rootPath)
  if(!less) return callback(optional.missing("less", "LESS", "CSS", filePath), null)

  var srcFullPath = path.resolve(rootPath, filePath)

  try{
    var fileContents = fs.readFileSync(srcFullPath)
  }catch(e){
    return callback(null, null)
  }

  var dirs = [
    path.dirname(srcFullPath),
    path.dirname(path.resolve(rootPath))
  ]

  var formatError = function(e){
    return new TerraformError({
      source: "Less",
      dest: "CSS",
      lineno: parseInt(e.line || -1),
      name: e.type + "Error",
      filename: filePath,
      message: e.message,
      stack: fileContents.toString()
    })
  }


  less.render(fileContents.toString(), {
      paths: dirs,            // Specify search paths for @import directives
      filename: filePath,     // Specify a filename, for better error messages
      compress: false,         // Minify CSS output
      sourceMap: { disableSourcemapAnnotation: true } // return map separately, don't embed the /*# sourceMappingURL */ comment
    }, function(e, css){
      if (e) return callback(formatError(e))
      var map = css.map || ""
      return callback(null, css.css.toString(), map.toString())
  })
}

