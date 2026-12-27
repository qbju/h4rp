var fs      = require("fs")
var path    = require("path")
var helpers = require('../helpers')
var frontMatter = require('../helpers/frontmatter')


/**
 * Build Processor list for markup.
 *
 * same as doing...
 *
 *    var processors = {
 *      "jade" : require("./processors/jade"),
 *      "md"   : require("./processors/md")
 *    }
 *
 */

var processors = {}
helpers.processors["html"].forEach(function(sourceType){
  processors[sourceType] = require("./processors/" + sourceType)
})


/**
 * Scope
 *
 * A closure to properly scope the `partial` function so that
 * we can pass the `partial` function into the template and it
 * will have access to the correct local variables.
 *
 */

var MAX_LAYOUT_DEPTH = 20

var scope = module.exports = function(projectPath, parentLocals, layoutChain){

  if(!parentLocals) parentLocals = {}
  if(!layoutChain) layoutChain = []

  return {

    /**
     * Partial
     *
     * This is the function for rendering a template. It is has access
     * to the partials of its parent template but accepts locals that
     * will override that the variables that it inherents from its parent.
     * If given a local of `layout` it will use it.
     *
     */

    partial: function(relPath, partialLocals){
      var priorityList    = helpers.buildPriorityList(relPath)
      var relPath         = helpers.findFirstFile(projectPath, priorityList)

      if(relPath === null) return null

      var filePath        = path.resolve(projectPath, relPath)
      var partialCurrent  = helpers.getCurrent(relPath)
      var templateLocals  = helpers.walkData(partialCurrent.path, parentLocals.public)
      var fileContents    = fs.readFileSync(filePath)
      var ext             = path.extname(relPath).replace(/^\./, '')


      /**
       * No file content so we return.
       */

      if(!fileContents) return null


      /**
       * Strip front matter. Its values already reached `templateLocals`
       * through the data tree (for pages); here we only need it for
       * underscored files (layouts/partials), which can name their own
       * layout to build nested layouts.
       */

      var parsed = frontMatter.parse(fileContents, filePath)
      fileContents = parsed.body


      /**
       * Allow null locals
       */

      if(!partialLocals) partialLocals = {}


      /**
       * Our local object that we will pass into the template.
       */

      var locals = {}


      /**
       * Add the parent locals.
       */

      for(var local in parentLocals){
        locals[local] = parentLocals[local]
      }


      /**
       * Add the locals the are added to the `_data.json` file.
       * We ignore the `layout` value here because the layout
       * property should not be inherited when just being called
       * as a partial.
       */

      for(var local in templateLocals){
        if(local !== 'layout') locals[local] = templateLocals[local]
      }


      /**
       * Finally we add the locals that were passed into the partial.
       */

      for(var local in partialLocals){
        locals[local] = partialLocals[local]
      }


      /**
       * We don't want to have the child partials inherit `layout` so
       * we need to assign it to a varialbe so that we can delete it.
       */

      if(locals.hasOwnProperty("layout")){
        var layout = locals["layout"]
      }


      /**
       * Layout inheritance: an underscored file (a layout) may declare
       * `layout: ../_layout` in its front matter. The path is relative
       * to the file itself. `partial(file, { layout: ... })` still wins.
       */

      var isUnderscored = path.basename(relPath)[0] === "_"
      if(!partialLocals.hasOwnProperty("layout") && isUnderscored && parsed.data && typeof parsed.data.layout === "string" && parsed.data.layout){
        var target = path.resolve(path.dirname(filePath), parsed.data.layout)
        var targetRel = path.relative(projectPath, target)
        var found = helpers.findFirstFile(projectPath, helpers.buildPriorityList(targetRel))
        if(found === null){
          var missing = new Error("Layout not found: " + parsed.data.layout)
          missing.source = "Front Matter"; missing.dest = "HTML"; missing.lineno = -1
          missing.filename = filePath; missing.stack = fileContents
          throw new helpers.TerraformError(missing)
        }
        layout = found
      }


      /**
       * We delete the layout because the children partials should not
       * inherit the layout of its parent.
       */

      delete locals["layout"]


      /**
       * Pass a properly scoped partial function as a local notice how
       * the locals are passed in with it. These become the parentLocals.
       */

      locals.partial = scope(path.dirname(filePath), locals).partial


      /**
       * If the partial has a layout we render the partial first and pass
       * that in as `yield` property when we render the layout.
       *
       *  note - layouts get the same scope as the partial
       *
       */

      var tmpl = processors[ext](fileContents, { filename: filePath, basedir: projectPath })

      try{
        var render = tmpl.compile()
        var output = render(locals)
      }catch(e){
        throw e.source && e.dest
          ? e
          : tmpl.parseError(e)
      }


      /**
       * render the layout (if there is one) with the minified output of the template as yield.
       */

      if(layout){
        var chain = layoutChain.concat([filePath])
        var nextLayoutPath = path.resolve(projectPath, layout)
        if(chain.indexOf(nextLayoutPath) !== -1 || chain.length > MAX_LAYOUT_DEPTH){
          var cycle = new Error("Layout cycle: " + chain.concat([nextLayoutPath]).map(function(p){ return path.basename(p) }).join(" -> "))
          cycle.source = "Layout"; cycle.dest = "HTML"; cycle.lineno = -1
          cycle.filename = filePath; cycle.stack = ""
          throw new helpers.TerraformError(cycle)
        }
        output = scope(projectPath, locals, chain).partial(layout, { yield: output })
      }

      return output

    }
  }

}
