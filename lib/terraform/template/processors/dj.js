var djot = require('@djot/djot')
var TerraformError = require("../../error").TerraformError

/**
 * Djot (https://djot.net) -> HTML.
 * Like Markdown, output is not sanitized and templates get no locals.
 */

module.exports = function(fileContents, options){

  return {
    compile: function(){
      var source = fileContents.toString().replace(/^\uFEFF/, '')
      return function(locals){
        return djot.renderHTML(djot.parse(source, { warn: function(){} }))
      }
    },

    parseError: function(error){
      var match = /line (\d+)/.exec(error.message || '')
      return new TerraformError({
        source:   "Djot",
        dest:     "HTML",
        name:     error.name,
        message:  error.message,
        lineno:   match ? parseInt(match[1], 10) : -1,
        filename: options.filename,
        stack:    fileContents.toString()
      })
    }
  }

}
