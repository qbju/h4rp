var pug = require('pug')
var marked = require('marked')
var TerraformError = require("../../error").TerraformError

module.exports = function(fileContents, options){

  return {
    compile: function(){
      return pug.compile(fileContents.toString(), {
        filename: options.filename,
        basedir: options.basedir,
        filters: {
          markdown: function(str){ return marked.parse(str) }
        }
      })
    },

    parseError: function(error){
      var lines = String(error.msg || error.message || '').split("\n")
      return new TerraformError({
        source:   "Pug",
        dest:     "HTML",
        name:     error.name,
        message:  lines[lines.length - 1] || error.message,
        lineno:   parseInt(error.line || error.lineno || -1, 10),
        filename: error.filename || options.filename,
        stack:    fileContents.toString()
      })
    }
  }

}
