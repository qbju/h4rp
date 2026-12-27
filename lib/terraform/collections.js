var path = require('path')

/**
 * Collections
 *
 * Builds `collections` from the data tree: every page whose data
 * (front matter or `_data.json` entry) has `tags` joins a collection
 * per tag. `collections.all` holds every page that has data.
 * Items are sorted newest first by `date`, then by url.
 *
 *    collections.posts[0] => { url, path, slug, date, title, data }
 */

var toDate = function(value){
  if(value === undefined || value === null || value === "") return null
  var d = value instanceof Date ? value : new Date(value)
  return isNaN(d.getTime()) ? null : d
}

var cleanUrl = function(outPath){
  var url = "/" + outPath.replace(/\\/g, "/")
  if(/(^|\/)index\.html$/.test(url)) return url.replace(/index\.html$/, "")
  return url.replace(/\.html$/, "")
}

var compare = function(a, b){
  var at = a.date ? a.date.getTime() : -Infinity
  var bt = b.date ? b.date.getTime() : -Infinity
  if(at !== bt) return bt - at
  return a.url < b.url ? -1 : a.url > b.url ? 1 : 0
}

exports.cleanUrl = cleanUrl

exports.build = function(tree){
  var collections = Object.create(null)
  collections.all = []

  var walk = function(node, prefix){
    if(!node || typeof node !== "object") return
    var data = node._data && typeof node._data === "object" ? node._data : {}

    ;(node._contents || []).forEach(function(file){
      if(!/\.html$/.test(file)) return
      var slug  = file.replace(/\.html$/, "")
      var entry = data[slug]
      if(!entry || typeof entry !== "object" || Array.isArray(entry)) return
      if(entry.draft === true) return

      var outPath = prefix ? prefix + "/" + file : file
      var item = {
        url:   cleanUrl(outPath),
        path:  outPath,
        slug:  slug,
        date:  toDate(entry.date),
        title: entry.title,
        data:  entry
      }

      collections.all.push(item)

      var tags = entry.tags
      if(typeof tags === "string") tags = [tags]
      if(Array.isArray(tags)){
        tags.forEach(function(tag){
          if(typeof tag !== "string" || !tag) return
          if(tag === "all" || tag === "__proto__" || tag === "constructor" || tag === "prototype") return
          if(!Object.prototype.hasOwnProperty.call(collections, tag)) collections[tag] = []
          if(collections[tag].indexOf(item) === -1) collections[tag].push(item)
        })
      }
    })

    Object.keys(node).forEach(function(key){
      if(key[0] === "_") return
      walk(node[key], prefix ? prefix + "/" + key : key)
    })
  }

  walk(tree, "")

  Object.keys(collections).forEach(function(tag){ collections[tag].sort(compare) })
  return collections
}

/**
 * Pagination
 *
 * A page with `pagination: { data: "collections.posts", size: 10 }`
 * is rendered once per chunk. Page 1 keeps the page's own url, page N
 * is served at `<url>/page/N/`.
 */

var lookup = function(obj, dotted){
  return String(dotted).split(".").reduce(function(acc, key){
    if(acc === null || acc === undefined) return undefined
    return Object.prototype.hasOwnProperty.call(acc, key) ? acc[key] : undefined
  }, obj)
}

exports.pageUrl = function(baseUrl, n){
  if(n <= 1) return baseUrl
  return baseUrl.replace(/\/$/, "") + "/page/" + n + "/"
}

exports.pageOutputPath = function(sourceRel, n){
  // foo/index.ejs -> foo/page/N/index.html ; foo.ejs -> foo/page/N/index.html
  var current = sourceRel.replace(/\\/g, "/").split(".").slice(0, -1).join(".").replace(/\.html$/, "")
  var base = /(^|\/)index$/.test(current) ? current.replace(/\/?index$/, "") : current
  return path.join(base, "page", String(n), "index.html")
}

exports.paginate = function(config, templateObject, sourceRel, pageNumber){
  if(!config || typeof config !== "object" || !config.data) return null

  var source = lookup(templateObject, config.data)
  var items
  if(Array.isArray(source)){
    items = source
  }else if(source && typeof source === "object"){
    items = Object.keys(source).map(function(key){ return { key: key, value: source[key] } })
  }else{
    items = []
  }

  if(config.reverse === true) items = items.slice().reverse()

  var size = parseInt(config.size, 10)
  if(!(size > 0)) size = 10

  var pageCount = Math.max(1, Math.ceil(items.length / size))
  var n = parseInt(pageNumber, 10) || 1
  if(n < 1 || n > pageCount) return { outOfRange: true, pageCount: pageCount }

  var outPath = sourceRel.replace(/\\/g, "/").split(".").slice(0, -1).join(".").replace(/\.html$/, "") + ".html"
  var baseUrl = cleanUrl(outPath)
  var pages = []
  for(var i = 1; i <= pageCount; i++) pages.push({ number: i, url: exports.pageUrl(baseUrl, i) })

  return {
    items:      items.slice((n - 1) * size, n * size),
    pageNumber: n,
    pageCount:  pageCount,
    size:       size,
    total:      items.length,
    pages:      pages,
    first:      pages[0].url,
    last:       pages[pageCount - 1].url,
    previous:   n > 1 ? pages[n - 2].url : null,
    next:       n < pageCount ? pages[n].url : null
  }
}
