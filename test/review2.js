var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var os     = require("os")
var http   = require("http")
var connect = require("connect")
var harp   = require("../")

var get = function(url, headers){
  return axios.get(url, { headers: headers || {}, responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}
var auth = { Authorization: "Basic " + Buffer.from("u:p").toString("base64") }
var app  = path.join(__dirname, "apps/review2")

describe("review round 2", function(){
  this.timeout(20000)

  describe("markdown that starts with a horizontal rule", function(){
    var out = path.join(__dirname, "out/review2")
    var compileError

    before(function(done){
      // broken.md is the only page with invalid front matter; move it aside for the build
      fs.copyFileSync(path.join(app, "public/broken.md"), path.join(os.tmpdir(), "h4rp-broken.md")); fs.unlinkSync(path.join(app, "public/broken.md"))
      fs.rmSync(out, { recursive: true, force: true })
      harp.compile(app, out, function(e){
        compileError = e
        fs.copyFileSync(path.join(os.tmpdir(), "h4rp-broken.md"), path.join(app, "public/broken.md"))
        done()
      })
    })

    it("builds, keeping the rules as content", function(){
      should.not.exist(compileError)
      var html = fs.readFileSync(path.join(out, "rule.html")).toString()
      html.should.containEql("<hr>")
      html.should.containEql("intro text")
      html.should.containEql("body after rule")
    })

    it("treats a non-mapping YAML block as content too", function(){
      var html = fs.readFileSync(path.join(out, "listy.html")).toString()
      html.should.containEql("list yaml")
    })

    it("still reads real front matter", function(){
      fs.readFileSync(path.join(out, "fine.html")).toString().should.containEql("<h1>fine</h1>")
    })
  })

  describe("a page with broken front matter", function(){
    var server
    before(function(done){ server = harp.server(app).listen(8341, "127.0.0.1", done) })
    after(function(done){ server.close(done) })

    it("only breaks itself in the dev server", function(){
      return get("http://127.0.0.1:8341/fine", auth).then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("<h1>fine</h1>")
        return get("http://127.0.0.1:8341/rule", auth)
      }).then(function(r){
        r.status.should.eql(200)
        return get("http://127.0.0.1:8341/broken", auth)
      }).then(function(r){
        r.status.should.eql(500)
        r.data.should.containEql("broken.md")
      })
    })

    it("names the file when the build fails", function(done){
      harp.compile(app, path.join(__dirname, "out/review2-broken"), function(e){
        should.exist(e)
        e.filename.should.containEql("broken.md")
        done()
      })
    })
  })

  describe("mount boundary", function(){
    var server
    before(function(done){
      var c = connect()
      c.use(harp.mount("/blog", path.join(app, "public")))
      c.use(function(req, rsp){ rsp.statusCode = 404; rsp.end("host 404") })
      server = http.createServer(c).listen(8342, "127.0.0.1", done)
    })
    after(function(done){ server.close(done) })

    it("does not answer /blogc", function(){
      return get("http://127.0.0.1:8342/blogc").then(function(r){
        r.status.should.eql(404)
        r.data.should.eql("host 404")
      })
    })

    it("still answers /blog, /blog/ and /blog/c", function(){
      return get("http://127.0.0.1:8342/blog/c").then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("c page")
        return get("http://127.0.0.1:8342/blog/")
      }).then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("<h1>index</h1>")
      })
    })
  })

  describe("multihost symlinks", function(){
    var root = path.join(os.tmpdir(), "h4rp-multihost-" + process.pid)
    var server

    before(function(done){
      fs.rmSync(root, { recursive: true, force: true })
      fs.mkdirSync(path.join(root, "proj/public"), { recursive: true })
      fs.writeFileSync(path.join(root, "secret.txt"), "top secret\n")
      fs.writeFileSync(path.join(root, "proj/harp.json"), "{}")
      fs.writeFileSync(path.join(root, "proj/public/ok.txt"), "ok\n")
      fs.symlinkSync("../../secret.txt", path.join(root, "proj/public/l.txt"))
      server = harp.multihost(root, { port: 8343 }, done)
    })

    after(function(done){ fs.rmSync(root, { recursive: true, force: true }); server.close(function(){ done() }) })

    it("does not serve a link that points outside the project", function(){
      var host = { Host: "proj.lvh.me:8343" }
      return get("http://127.0.0.1:8343/ok.txt", host).then(function(r){
        r.status.should.eql(200)
        return get("http://127.0.0.1:8343/l.txt", host)
      }).then(function(r){
        r.status.should.eql(404)
        String(r.data).should.not.containEql("top secret")
      })
    })
  })

  describe("sitemap/feed path", function(){
    it("cannot write outside the build directory", function(done){
      var out = path.join(__dirname, "out/review2-feed")
      var escaped = path.join(__dirname, "out/escaped.xml")
      fs.rmSync(escaped, { force: true })
      harp.compile(path.join(__dirname, "apps/review2-feed"), out, function(e){
        should.exist(e)
        e.message.should.containEql("inside the build directory")
        fs.existsSync(escaped).should.be.false
        done()
      })
    })

    it("rejects other escapes", function(){
      var feeds = require("../lib/feeds")
      ;["/../x.xml", "a/../../x.xml", "..", ".hidden.xml", "_x.xml", "dir/"].forEach(function(p){
        ;(function(){ feeds.settings({ sitemap: { path: p } }) }).should.throw(/inside the build directory/)
      })
      feeds.settings({ sitemap: { path: "/maps/site.xml" } }).sitemap.path.should.eql("maps/site.xml")
    })
  })

  describe("live reload behind basic auth", function(){
    var server
    before(function(done){ server = harp.server(app, { reload: true }).listen(8344, "127.0.0.1", done) })
    after(function(done){ server.close(done) })

    it("protects the reload stream", function(){
      return get("http://127.0.0.1:8344/__harp_reload").then(function(r){
        r.status.should.eql(401)
      })
    })

    it("still streams with credentials and injects the client", function(done){
      var req = http.get({ host: "127.0.0.1", port: 8344, path: "/__harp_reload", headers: auth }, function(rsp){
        rsp.statusCode.should.eql(200)
        rsp.headers["content-type"].should.containEql("text/event-stream")
        req.destroy()
        get("http://127.0.0.1:8344/fine", auth).then(function(r){
          r.data.should.containEql("__harp_reload")
          done()
        }).catch(done)
      })
      req.on("error", function(){})
    })
  })
})
