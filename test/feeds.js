var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var harp   = require("../")

var get = function(url){
  return axios.get(url, { responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}

describe("optional sitemap and RSS feed", function(){
  var projectPath = path.join(__dirname, "apps/feeds")
  var outputPath  = path.join(__dirname, "out/feeds")
  var server
  var read = function(rel){ return fs.readFileSync(path.join(outputPath, rel)).toString() }

  before(function(done){
    harp.compile(projectPath, outputPath, function(error){
      should.not.exist(error)
      server = harp.server(projectPath).listen(8323, done)
    })
  })

  after(function(done){ server.close(done) })

  describe("sitemap.xml (compile)", function(){
    it("lists pages with absolute clean urls", function(){
      var xml = read("sitemap.xml")
      xml.should.startWith('<?xml version="1.0" encoding="UTF-8"?>')
      xml.should.containEql('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
      xml.should.containEql("<loc>https://example.com/</loc>")
      xml.should.containEql("<loc>https://example.com/static</loc>")
      xml.should.containEql("<loc>https://example.com/posts/p1</loc><lastmod>2026-12-01</lastmod>")
    })

    it("includes paginated pages", function(){
      var xml = read("sitemap.xml")
      xml.should.containEql("<loc>https://example.com/blog/</loc>")
      xml.should.containEql("<loc>https://example.com/blog/page/2/</loc>")
      xml.should.not.containEql("/blog/page/3/")
    })

    it("leaves out 404, drafts, sitemap:false and non-html files", function(){
      var xml = read("sitemap.xml")
      xml.should.not.containEql("/404")
      xml.should.not.containEql("draft")
      xml.should.not.containEql("/about")
      xml.should.not.containEql("style.css")
    })
  })

  describe("feed.xml (compile)", function(){
    it("is RSS 2.0 for the collection, newest first, limited and escaped", function(){
      var xml = read("feed.xml")
      xml.should.containEql('<rss version="2.0"')
      xml.should.containEql("<title>Example &amp; Co</title>")
      xml.should.containEql("<language>ja</language>")
      xml.should.containEql('<atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>')
      xml.should.containEql("<title>Post 3 &lt;b&gt;</title>")
      xml.should.containEql("<link>https://example.com/posts/p3</link>")
      xml.should.containEql("<description>Desc 3 &amp; more</description>")
      xml.should.containEql("<pubDate>" + new Date("2026-12-03").toUTCString() + "</pubDate>")
      xml.indexOf("Post 3").should.be.below(xml.indexOf("Post 2"))
      xml.should.not.containEql("Post 1")
      xml.should.not.containEql("Draft")
      xml.match(/<item>/g).length.should.eql(2)
    })
  })

  describe("development server", function(){
    it("serves the sitemap with the configured url", function(){
      return get("http://localhost:8323/sitemap.xml").then(function(r){
        r.status.should.eql(200)
        r.headers["content-type"].should.containEql("application/xml")
        r.data.should.containEql("<loc>https://example.com/posts/p2</loc>")
      })
    })

    it("serves the feed", function(){
      return get("http://localhost:8323/feed.xml").then(function(r){
        r.status.should.eql(200)
        r.headers["content-type"].should.containEql("application/rss+xml")
        r.data.should.containEql("<title>Post 3 &lt;b&gt;</title>")
      })
    })
  })
})

describe("sitemap and feed options", function(){
  it("are off unless harp.json asks for them", function(done){
    var out = path.join(__dirname, "out/feeds-off")
    harp.compile(path.join(__dirname, "apps/frontmatter"), out, function(error){
      should.not.exist(error)
      fs.existsSync(path.join(out, "sitemap.xml")).should.be.false
      fs.existsSync(path.join(out, "feed.xml")).should.be.false
      done()
    })
  })

  it("need a url to compile", function(done){
    harp.compile(path.join(__dirname, "apps/feeds-nourl"), path.join(__dirname, "out/feeds-nourl"), function(error){
      should.exist(error)
      error.message.should.containEql('needs "url"')
      done()
    })
  })

  it("never overwrite a file from the project, and honor a custom feed path", function(done){
    var out = path.join(__dirname, "out/feeds-custom")
    harp.compile(path.join(__dirname, "apps/feeds-custom"), out, function(error){
      should.not.exist(error)
      fs.readFileSync(path.join(out, "sitemap.xml")).toString().should.eql("<custom/>\n")
      var rss = fs.readFileSync(path.join(out, "rss.xml")).toString()
      rss.should.containEql('<atom:link href="https://c.example/rss.xml"')
      rss.should.containEql("<channel>")
      fs.existsSync(path.join(out, "feed.xml")).should.be.false
      done()
    })
  })

  it("fall back to the request host in development when url is missing", function(done){
    var server = harp.server(path.join(__dirname, "apps/feeds-nourl")).listen(8324, function(){
      get("http://localhost:8324/sitemap.xml").then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("<loc>http://localhost:8324/</loc>")
        server.close(done)
      }).catch(function(e){ server.close(function(){ done(e) }) })
    })
  })
})
