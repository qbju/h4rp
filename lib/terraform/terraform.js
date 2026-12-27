
var path        = require('path')
var stylesheet  = require('./stylesheet')
var template    = require('./template')
var javascript  = require('./javascript')
var helpers     = require('./helpers')
var collections = require('./collections')

/**
 * Expose Helpers
 *
 * We expose the helpers so that other libraries my use them.
 * Terraform is much more useful with these helpers.
 *
 */

exports.helpers = helpers
exports.collections = collections


/**
 * Root
 *
 * This sets the home base directory for the app which affects
 * where we begin walking to build the home directory.
 *
 */

exports.root = function(root, globals){

  if(!globals){
    globals  = {}
  }

  var LayoutPriorityList = helpers.buildPriorityList("_layout.html")
  var layout  = helpers.findFirstFile(root, LayoutPriorityList)

  var data    = helpers.dataTree(root)

  var templateObject = { public: data, collections: collections.build(data) }

  for(var key in globals){
    templateObject[key] = globals[key]
  }


  /**
   * Pagination config of a template, read from its data (front matter
   * or `_data.json`), or null.
   */

  var paginationConfig = function(filePath){
    if(!helpers.isTemplate(filePath) || helpers.shouldIgnore(filePath)) return null
    var templateLocals = helpers.walkData(helpers.getCurrent(filePath).path, data)
    var config = templateLocals && templateLocals.pagination
    return config && typeof config === "object" && config.data ? config : null
  }

  return {

    /**
     * The data tree (`public`) and the collections, for generators
     * such as the sitemap and the feed.
     */

    data: data,
    collections: templateObject.collections,

    /**
     * Page Count
     *
     * Number of pages a template renders to (1 without pagination).
     */

    pageCount: function(filePath){
      filePath = filePath.replace(/^\\/g, '')
      var config = paginationConfig(filePath)
      if(!config) return 1
      return collections.paginate(config, templateObject, filePath, 1).pageCount
    },

    pageOutputPath: collections.pageOutputPath,

    /**
     * Render
     *
     * This is the main method to to render a view. This function is
     * responsible to for figuring out the layout to use and sets the
     * `current` object.
     *
     */

    render: function(filePath, locals, callback){
      // get rid of leading slash (windows)
      filePath = filePath.replace(/^\\/g, '')

      // locals are optional
      if(!callback){
        callback = locals
        locals   = {}
      }


      /**
       * We ignore files that start with underscore
       */

      if(helpers.shouldIgnore(filePath)) return callback(null, null)


      /**
       * If template file we need to set current and other locals
       */

      if(helpers.isTemplate(filePath)) {

        /**
         * Current
         */
        locals.current = helpers.getCurrent(filePath)


        /**
         * Layout Priority:
         *
         *    1. passed into partial() function.
         *    2. in `_data.json` file.
         *    3. default layout.
         *    4. no layout
         */

        // 1. check for layout passed in
        if(!locals.hasOwnProperty('layout')){

          // 2. _data.json layout
          // TODO: Change this lookup relative to path.
          var templateLocals = helpers.walkData(locals.current.path, data)

          if(templateLocals && templateLocals.hasOwnProperty('layout')){
            if(templateLocals['layout'] === false){
              locals['layout'] = null
            } else if(templateLocals['layout'] !== true){

              // relative path
              var dirname = path.dirname(filePath)
              var layoutPriorityList = helpers.buildPriorityList(path.join(dirname, templateLocals['layout'] || ""))

              // absolute path (fallback)
              layoutPriorityList.push(templateLocals['layout'])

              // return first existing file
              // TODO: Throw error if null
              locals['layout'] = helpers.findFirstFile(root, layoutPriorityList)

            }
          }

          // 3. default _layout file
          if(!locals.hasOwnProperty('layout')){
            locals['layout'] = helpers.findDefaultLayout(root, filePath)
          }

          // 4. no layout (do nothing)
        }

        /**
         * Pagination: `locals.paginationPage` selects the chunk (default 1).
         * A page number past the end renders nothing (404).
         */

        var pageNumber = locals.paginationPage
        delete locals.paginationPage
        var config = paginationConfig(filePath)
        if(config){
          var pagination = collections.paginate(config, templateObject, filePath, pageNumber || 1)
          if(pagination.outOfRange) return callback(null, null)
          locals.pagination = pagination
        }else if(pageNumber && pageNumber !== 1){
          return callback(null, null)
        }

        /**
         * TODO: understand again why we are doing this.
         */

        try{
          var error  = null
          var output = template(root, templateObject).partial(filePath, locals)
        }catch(e){
          var error  = e
          var output = null
        }finally{
          callback(error, output)
        }

      }else if(helpers.isStylesheet(filePath)){
        stylesheet(root, filePath, callback)
      }else if(helpers.isJavaScript(filePath)){
        javascript(root, filePath, callback)
      }else{
        callback(null, null)
      }


    }
  }

}
