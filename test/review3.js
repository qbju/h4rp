var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var http   = require("http")
var connect = require("connect")
var harp   = require("../")

var get = function(url){
  return axios.get(url, { responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}
var app = path.join(__dirname, "apps/review3")
var pub = path.join(app, "public")

describe("review round 3", function(){
  this.timeout(20000)

  describe("redirects under mount", function(){
    var connectServer, plainServer
    before(function(done){
      var c = connect()
      c.use(harp.mount("/docs", pub))
      c.use(function(req, rsp){ rsp.statusCode = 404; rsp.end("host 404") })
      connectServer = http.createServer(c).listen(8351, "127.0.0.1", function(){
        var m = harp.mount("/docs", pub)
        plainServer = http.createServer(function(req, rsp){
          m(req, rsp, function(){ rsp.statusCode = 404; rsp.end("host 404") })
        }).listen(8352, "127.0.0.1", done)
      })
    })
    after(function(done){ connectServer.close(function(){ plainServer.close(done) }) })

    ;[8351, 8352].forEach(function(port){
      var kind = port === 8351 ? "connect" : "plain http"
      it("keeps the mount point for pagination (" + kind + ")", function(){
        return get("http://127.0.0.1:" + port + "/docs/blog/page/2").then(function(r){
          r.status.should.eql(301)
          r.headers.location.should.eql("/docs/blog/page/2/")
        })
      })
      it("keeps the mount point for directories (" + kind + ")", function(){
        return get("http://127.0.0.1:" + port + "/docs/blog").then(function(r){
          r.status.should.eql(301)
          r.headers.location.should.eql("/docs/blog/")
        })
      })
      it("keeps the mount point for index.html (" + kind + ")", function(){
        return get("http://127.0.0.1:" + port + "/docs/pages/dated/index.html?x=1").then(function(r){
          r.status.should.eql(301)
          r.headers.location.should.eql("/docs/pages/dated?x=1")
        })
      })
    })
  })

  describe("build", function(){
    var out = path.join(__dirname, "out/review3")
    var server
    before(function(done){
      fs.rmSync(out, { recursive: true, force: true })
      harp.compile(app, out, function(e){
        should.not.exist(e)
        server = harp.server(app).listen(8353, "127.0.0.1", done)
      })
    })
    after(function(done){ server.close(done) })

    it("picks the same source as the dev server for one output", function(){
      var built = fs.readFileSync(path.join(out, "dup/index.html")).toString()
      built.should.containEql("jade version")
      return get("http://127.0.0.1:8353/dup/").then(function(r){
        r.data.should.containEql("jade version")
        fs.readFileSync(path.join(out, "same.html")).toString().should.containEql("static wins")
        return get("http://127.0.0.1:8353/same")
      }).then(function(r){
        r.data.should.containEql("static wins")
      })
    })

    it("percent-encodes sitemap and feed urls", function(){
      var sm = fs.readFileSync(path.join(out, "sitemap.xml")).toString()
      sm.should.containEql("<loc>http://ex.com/%E6%97%A5%E6%9C%AC%20%E8%AA%9E%231</loc>")
      sm.should.not.containEql("日本")
      var feed = fs.readFileSync(path.join(out, "feed.xml")).toString()
      feed.should.containEql("<link>http://ex.com/%E6%97%A5%E6%9C%AC%20%E8%AA%9E%231</link>")
    })

    it("keeps front matter dates as written", function(){
      var html = fs.readFileSync(path.join(out, "pages/dated.html")).toString()
      html.should.containEql("[2026-01-05]")
      html.should.not.containEql("GMT")
    })
  })

  describe("a failed build", function(){
    var out = path.join(__dirname, "out/review3-keep")
    var bad = path.join(pub, "broken.ejs")

    after(function(){ try{ fs.unlinkSync(bad) }catch(e){} })

    it("leaves the previous output in place", function(done){
      fs.rmSync(out, { recursive: true, force: true })
      harp.compile(app, out, function(e){
        should.not.exist(e)
        fs.writeFileSync(bad, "<% if( { %>")
        harp.compile(app, out, function(e){
          should.exist(e)
          fs.existsSync(path.join(out, "dup/index.html")).should.be.true
          fs.existsSync(path.join(out, ".h4rp-build")).should.be.true
          fs.readdirSync(path.dirname(out)).filter(function(n){ return /h4rp-tmp/.test(n) }).length.should.eql(0)
          done()
        })
      })
    })
  })
})
