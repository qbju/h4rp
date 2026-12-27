var path        = require('path')
var terraform   = require('./terraform/terraform')
var collections = terraform.collections

/**
 * Sitemap and RSS feed (opt-in through harp.json)
 *
 *   {
 *     "url": "https://example.com",
 *     "sitemap": true,
 *     "feed": { "collection": "post", "title": "My blog", "limit": 20 }
 *   }
 *
 * `sitemap` / `feed` may be `true` or an object; both take `path`
 * (defaults `sitemap.xml` / `feed.xml`). A file of the same name in the
 * project always wins over the generated one.
 */

var escapeXml = function(str){
  return String(str === undefined || str === null ? '' : str).replace(/[<>&'"]/g, function(c){
    return { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]
  })
}

var toDate = function(value){
  if(value === undefined || value === null || value === '') return null
  var d = value instanceof Date ? value : new Date(value)
  return isNaN(d.getTime()) ? null : d
}

var cleanPath = function(p, fallback, key){
  p = typeof p === 'string' && p.trim() ? p.trim() : fallback
  p = p.replace(/\\/g, '/').replace(/^\/+/, '')
  var normalized = path.posix.normalize(p)
  // must stay inside the build directory and name a file
  if(!normalized || normalized === '.' || normalized === '..' || normalized.indexOf('../') === 0 ||
     path.posix.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized) || /\/$/.test(normalized) ||
     normalized.split('/').some(function(seg){ return seg[0] === '.' || seg[0] === '_' })){
    var err = new Error('harp.json "' + key + '.path" must be a file inside the build directory (got "' + p + '").')
    err.source = 'Config'; err.dest = 'XML'; err.lineno = -1; err.filename = 'harp.json'; err.stack = ''
    throw new terraform.helpers.TerraformError(err)
  }
  return normalized
}

var settings = exports.settings = function(config){
  config = config || {}
  var out = { url: typeof config.url === 'string' ? config.url.replace(/\/+$/, '') : null, sitemap: null, feed: null }

  if(config.sitemap){
    var sm = typeof config.sitemap === 'object' ? config.sitemap : {}
    out.sitemap = { path: cleanPath(sm.path, 'sitemap.xml', 'sitemap') }
  }

  if(config.feed){
    var f = typeof config.feed === 'object' ? config.feed : {}
    var limit = parseInt(f.limit, 10)
    out.feed = {
      path:        cleanPath(f.path, 'feed.xml', 'feed'),
      collection:  typeof f.collection === 'string' && f.collection ? f.collection : 'all',
      title:       f.title || (config.globals && config.globals.title) || out.url || 'Feed',
      description: f.description || '',
      language:    f.language || null,
      limit:       limit > 0 ? limit : 20
    }
  }

  return out
}

exports.isEnabled = function(config){
  var s = settings(config)
  return Boolean(s.sitemap || s.feed)
}

var absolute = function(base, url){
  url = url[0] === '/' ? url : '/' + url
  var encoded = url.split('/').map(function(seg){
    try{ seg = decodeURIComponent(seg) }catch(e){}
    return encodeURIComponent(seg)
  }).join('/')
  return base + encoded
}

/**
 * Pages for the sitemap: every compiled HTML page except 200/404,
 * drafts and pages with `sitemap: false`, plus paginated pages.
 */

var pages = function(terra, publicPath){
  var list = []

  var walk = function(node, prefix){
    if(!node || typeof node !== 'object') return
    var data = node._data && typeof node._data === 'object' ? node._data : {}

    ;(node._contents || []).forEach(function(file){
      if(!/\.html$/.test(file)) return
      var slug = file.replace(/\.html$/, '')
      if(!prefix && (slug === '404' || slug === '200')) return
      var entry = data[slug]
      entry = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}
      if(entry.sitemap === false || entry.draft === true) return

      var outPath = prefix ? prefix + '/' + file : file
      var url = collections.cleanUrl(outPath)
      var lastmod = toDate(entry.updated || entry.date)
      list.push({ url: url, lastmod: lastmod })

      if(entry.pagination){
        var source = terraform.helpers.findFirstFile(publicPath, terraform.helpers.buildPriorityList(outPath))
        if(source && terraform.helpers.isTemplate(source)){
          var count = terra.pageCount(source)
          for(var n = 2; n <= count; n++) list.push({ url: collections.pageUrl(url, n), lastmod: lastmod })
        }
      }
    })

    Object.keys(node).forEach(function(key){
      if(key[0] === '_') return
      walk(node[key], prefix ? prefix + '/' + key : key)
    })
  }

  walk(terra.data, '')
  list.sort(function(a, b){ return a.url < b.url ? -1 : a.url > b.url ? 1 : 0 })
  return list
}

exports.sitemap = function(terra, publicPath, baseUrl){
  var body = pages(terra, publicPath).map(function(p){
    return '  <url><loc>' + escapeXml(absolute(baseUrl, p.url)) + '</loc>' +
      (p.lastmod ? '<lastmod>' + p.lastmod.toISOString().slice(0, 10) + '</lastmod>' : '') + '</url>'
  }).join('\n')
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + body + (body ? '\n' : '') + '</urlset>\n'
}

exports.feed = function(terra, feed, baseUrl){
  var items = (terra.collections[feed.collection] || []).slice(0, feed.limit)
  var newest = items.reduce(function(acc, item){ return item.date && (!acc || item.date > acc) ? item.date : acc }, null)

  var xmlItems = items.map(function(item){
    var link = absolute(baseUrl, item.url)
    var desc = item.data.description || item.data.summary || item.data.excerpt
    return '    <item>\n' +
      '      <title>' + escapeXml(item.title || item.slug) + '</title>\n' +
      '      <link>' + escapeXml(link) + '</link>\n' +
      '      <guid isPermaLink="true">' + escapeXml(link) + '</guid>\n' +
      (item.date ? '      <pubDate>' + item.date.toUTCString() + '</pubDate>\n' : '') +
      (desc ? '      <description>' + escapeXml(desc) + '</description>\n' : '') +
      '    </item>'
  }).join('\n')

  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n' +
    '  <channel>\n' +
    '    <title>' + escapeXml(feed.title) + '</title>\n' +
    '    <link>' + escapeXml(baseUrl + '/') + '</link>\n' +
    '    <description>' + escapeXml(feed.description || feed.title) + '</description>\n' +
    '    <atom:link href="' + escapeXml(absolute(baseUrl, '/' + feed.path)) + '" rel="self" type="application/rss+xml"/>\n' +
    (feed.language ? '    <language>' + escapeXml(feed.language) + '</language>\n' : '') +
    (newest ? '    <lastBuildDate>' + newest.toUTCString() + '</lastBuildDate>\n' : '') +
    '    <generator>h4rp</generator>\n' +
    xmlItems + (xmlItems ? '\n' : '') +
    '  </channel>\n' +
    '</rss>\n'
}

/**
 * Returns [{ path, type, body }] for the generated files.
 * `fallbackUrl` is used when harp.json has no `url` (dev server only).
 */

exports.generate = function(config, terra, publicPath, fallbackUrl){
  var s = settings(config)
  var base = s.url || fallbackUrl
  if((s.sitemap || s.feed) && !base){
    var err = new Error('harp.json needs "url" (e.g. "https://example.com") to build the sitemap and the feed.')
    err.source = 'Config'; err.dest = 'XML'; err.lineno = -1; err.filename = 'harp.json'; err.stack = ''
    throw new terraform.helpers.TerraformError(err)
  }
  var files = []
  if(s.sitemap) files.push({ path: s.sitemap.path, type: 'application/xml', body: exports.sitemap(terra, publicPath, base) })
  if(s.feed)    files.push({ path: s.feed.path, type: 'application/rss+xml', body: exports.feed(terra, s.feed, base) })
  return files
}

exports.match = function(config, normalizedPath){
  try{ var s = settings(config) }catch(e){ return null } // invalid paths are reported by compile
  var p = String(normalizedPath).replace(/\\/g, '/').replace(/^\/+/, '')
  if(s.sitemap && p === s.sitemap.path) return 'sitemap'
  if(s.feed && p === s.feed.path) return 'feed'
  return null
}
