var TerraformError = require("../../error").TerraformError
var optional       = require("../../helpers/optional")
var fs             = require("fs")
var path           = require("path")

exports.compile = function(rootPath, filePath, options, callback){

  var srcFullPath = path.resolve(rootPath, filePath)

  var cs = optional.load("coffeescript", rootPath)
  if(!cs) return callback(optional.missing("coffeescript", "CoffeeScript", "JavaScript", filePath), null)

  try{
    var fileContents = fs.readFileSync(srcFullPath)
    var errors = null
    var script = cs.compile(fileContents.toString(), { bare: true })
  }catch(e){
    var errors = e
    errors.source = "CoffeeScript"
    errors.dest = "JavaScript"
    errors.filename = filePath
    errors.stack = fileContents.toString()
    errors.lineno = parseInt(errors.location.first_line ? errors.location.first_line + 1 : -1)
    var script = null
    var error = new TerraformError(errors)
  }finally{
    callback(error, script)
  }
}
