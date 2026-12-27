var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var os     = require("os")
var net    = require("net")
var http   = require("http")
var connect = require("connect")
var execFile = require("child_process").execFile
var spawn  = require("child_process").spawn
var harp   = require("../")

var get = function(url){
  return axios.get(url, { responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}

var app    = path.join(__dirname, "apps/safety")
var pub    = path.join(app, "public")
var outDir = path.join(__dirname, "out")

var link = function(target, at){
  try{ fs.unlinkSync(at) }catch(e){}
  fs.symlinkSync(target, at)
}

describe("safety", function(){
  this.timeout(20000)

  before(function(){
    // symlinks are created at test time so git never has to store them
    link(path.join(app, "secret.txt"), path.join(pub, "outside.txt"))
    link(path.join(app, "secret.md"), path.join(pub, "outside-page.md"))
    link(app, path.join(pub, "outside-dir"))
    link(path.join(pub, "real.txt"), path.join(pub, "inside.txt"))
    link(path.join(pub, "real-dir"), path.join(pub, "inside-dir"))
    fs.mkdirSync(outDir, { recursive: true })
  })

  after(function(){
    ;["outside.txt", "outside-page.md", "outside-dir", "inside.txt", "inside-dir"].forEach(function(f){
      try{ fs.unlinkSync(path.join(pub, f)) }catch(e){}
    })
  })

  describe("build directory", function(){
    var victim = path.join(outDir, "victim")
    var cleanApp = path.join(__dirname, "apps/frontmatter")

    beforeEach(function(){
      fs.rmSync(victim, { recursive: true, force: true })
      fs.mkdirSync(victim, { recursive: true })
      fs.writeFileSync(path.join(victim, "important.txt"), "keep me")
    })

    it("refuses to empty a non-empty directory h4rp did not build", function(done){
      harp.compile(cleanApp, victim, function(error){
        should.exist(error)
        error.type.should.eql("Unsafe Output Path")
        fs.readFileSync(path.join(victim, "important.txt")).toString().should.eql("keep me")
        done()
      })
    })

    it("exits non-zero from the CLI and keeps the files", function(done){
      execFile(process.execPath, [path.join(__dirname, "../bin/harp"), cleanApp, victim], function(error, stdout){
        should.exist(error)
        error.code.should.eql(1)
        stdout.should.containEql("Unsafe Output Path")
        fs.existsSync(path.join(victim, "important.txt")).should.be.true
        done()
      })
    })

    it("builds into it with clean: true, then again thanks to the marker", function(done){
      harp.compile(cleanApp, victim, { clean: true }, function(error){
        should.not.exist(error)
        fs.existsSync(path.join(victim, "important.txt")).should.be.false
        fs.existsSync(path.join(victim, ".h4rp-build")).should.be.true
        fs.writeFileSync(path.join(victim, "stale.txt"), "old output")
        harp.compile(cleanApp, victim, function(error){
          should.not.exist(error)
          fs.existsSync(path.join(victim, "stale.txt")).should.be.false
          done()
        })
      })
    })

    it("builds into a new or empty directory", function(done){
      var fresh = path.join(outDir, "fresh-" + Date.now())
      harp.compile(cleanApp, fresh, function(error){
        should.not.exist(error)
        fs.existsSync(path.join(fresh, "index.html")).should.be.false // frontmatter app has no index
        fs.existsSync(path.join(fresh, ".h4rp-build")).should.be.true
        done()
      })
    })
  })

  describe("compile output", function(){
    var out = path.join(outDir, "safety")
    var error

    before(function(done){
      fs.rmSync(out, { recursive: true, force: true })
      harp.compile(app, out, function(e){ error = e; done() })
    })

    it("reports missing less/stylus instead of crashing", function(){
      should.exist(error)
      error.message.should.match(/`(less|stylus)` is not installed/)
    })
  })

  describe("compile output without optional css", function(){
    var out = path.join(outDir, "safety-nocss")
    var moved = []

    before(function(done){
      ;["style.less", "other.styl"].forEach(function(f){
        fs.copyFileSync(path.join(pub, f), path.join(os.tmpdir(), "h4rp-safety-" + f)); fs.unlinkSync(path.join(pub, f)); moved.push(f)
      })
      fs.rmSync(out, { recursive: true, force: true })
      harp.compile(app, out, function(e){ should.not.exist(e); done() })
    })

    after(function(){
      moved.forEach(function(f){ fs.copyFileSync(path.join(os.tmpdir(), "h4rp-safety-" + f), path.join(pub, f)) })
    })

    it("does not copy dotfiles, but keeps .well-known", function(){
      fs.existsSync(path.join(out, ".env")).should.be.false
      fs.existsSync(path.join(out, ".hidden/x.txt")).should.be.false
      fs.readFileSync(path.join(out, ".well-known/security.txt")).toString().should.eql("contact\n")
    })

    it("does not copy symlinks that point outside the project", function(){
      fs.existsSync(path.join(out, "outside.txt")).should.be.false
      fs.existsSync(path.join(out, "outside-page.html")).should.be.false
      fs.existsSync(path.join(out, "outside-dir")).should.be.false
    })

    it("keeps symlinks that stay inside", function(){
      fs.readFileSync(path.join(out, "inside.txt")).toString().should.eql("inside\n")
      fs.readFileSync(path.join(out, "inside-dir/file.txt")).toString().should.eql("ok\n")
    })

    it("copies outside symlinks only with followSymlinks", function(done){
      var followed = path.join(outDir, "safety-follow")
      fs.rmSync(followed, { recursive: true, force: true })
      harp.compile(app, followed, { "follow-symlinks": true }, function(e){
        should.not.exist(e)
        fs.readFileSync(path.join(followed, "outside.txt")).toString().should.eql("top secret\n")
        done()
      })
    })
  })

  describe("server", function(){
    var server, port = 8331
    before(function(done){ server = harp.server(app).listen(port, "127.0.0.1", done) })
    after(function(done){ server.close(done) })
    var u = function(p){ return "http://127.0.0.1:" + port + p }

    it("survives a .less / .styl request without less or stylus", function(){
      return get(u("/style.css")).then(function(r){
        r.data.should.match(/less/)
        return get(u("/other.css"))
      }).then(function(r){
        r.data.should.match(/stylus/)
        return get(u("/real.txt"))
      }).then(function(r){
        r.status.should.eql(200)
      })
    })

    it("404s dotfiles (not 500) but serves .well-known", function(){
      return get(u("/.env")).then(function(r){
        r.status.should.eql(404)
        r.data.should.not.containEql("SECRET")
        return get(u("/.hidden/x.txt"))
      }).then(function(r){
        r.status.should.eql(404)
        return get(u("/%2eenv"))
      }).then(function(r){
        r.status.should.eql(404)
        return get(u("/.well-known/security.txt"))
      }).then(function(r){
        r.status.should.eql(200)
      })
    })

    it("does not follow symlinks outside the project", function(){
      var paths = ["/outside.txt", "/outside-page", "/outside-dir/secret.txt", "/outside-dir/harp.json"]
      return Promise.all(paths.map(function(p){ return get(u(p)) })).then(function(rs){
        rs.forEach(function(r, i){
          r.status.should.eql(404, paths[i])
          String(r.data).should.not.containEql("top secret")
          String(r.data).should.not.containEql("secret md")
        })
      })
    })

    it("serves symlinks that stay inside", function(){
      return get(u("/inside.txt")).then(function(r){
        r.status.should.eql(200)
        r.data.should.eql("inside\n")
        return get(u("/inside-dir/file.txt"))
      }).then(function(r){ r.status.should.eql(200) })
    })
  })

  describe("server symlink options", function(){
    it("--follow-symlinks serves outside links", function(done){
      var s = harp.server(app, { "follow-symlinks": true }).listen(8332, "127.0.0.1", function(){
        get("http://127.0.0.1:8332/outside.txt").then(function(r){
          r.status.should.eql(200)
          r.data.should.eql("top secret\n")
          s.close(done)
        }).catch(function(e){ s.close(function(){ done(e) }) })
      })
    })

    it("--deny-symlinks refuses even inside links", function(done){
      var s = harp.server(app, { "deny-symlinks": true }).listen(8333, "127.0.0.1", function(){
        get("http://127.0.0.1:8333/inside.txt").then(function(r){
          r.status.should.eql(403)
          return get("http://127.0.0.1:8333/real.txt")
        }).then(function(r){
          r.status.should.eql(200)
          s.close(done)
        }).catch(function(e){ s.close(function(){ done(e) }) })
      })
    })
  })

  describe("harp.mount (README example)", function(){
    var server, port = 8334
    before(function(done){
      var c = connect()
      c.use(harp.mount(pub))
      c.use(function(req, rsp){ rsp.statusCode = 404; rsp.end("host 404") })
      server = http.createServer(c).listen(port, "127.0.0.1", done)
    })
    after(function(done){ server.close(done) })

    it("never serves data, sources, dotfiles or outside symlinks", function(){
      var paths = ["/_data.json", "/index.jade", "/.env", "/outside.txt", "/style.less"]
      return Promise.all(paths.map(function(p){ return get("http://127.0.0.1:" + port + p) })).then(function(rs){
        rs.forEach(function(r, i){ r.status.should.eql(404, paths[i]) })
      })
    })

    it("still serves pages", function(){
      return get("http://127.0.0.1:" + port + "/").then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("<h1>hi</h1>")
      })
    })
  })

  describe("CLI host", function(){
    it("listens on 127.0.0.1 by default", function(done){
      var external = []
      var ifs = os.networkInterfaces()
      Object.keys(ifs).forEach(function(k){
        ifs[k].forEach(function(a){ if(a.family === "IPv4" && !a.internal) external.push(a.address) })
      })
      var child = spawn(process.execPath, [path.join(__dirname, "../bin/harp"), app, "-p", "8335"], { stdio: ["ignore", "pipe", "pipe"] })
      var finished = false
      var finish = function(err){ if(finished) return; finished = true; child.kill(); done(err) }
      var out = ""
      child.stdout.on("data", function(d){
        out += d
        if(out.indexOf("localhost:8335") === -1) return
        get("http://127.0.0.1:8335/real.txt").then(function(r){
          r.status.should.eql(200)
          if(external.length === 0) return finish()
          var sock = net.connect(8335, external[0])
          sock.on("connect", function(){ sock.destroy(); finish(new Error("reachable on " + external[0])) })
          sock.on("error", function(){ finish() })
        }).catch(finish)
      })
      setTimeout(function(){ finish(new Error("server did not start: " + out)) }, 15000)
    })
  })
})
