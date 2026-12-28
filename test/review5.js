var should  = require("should")
var axios   = require("axios")
var path    = require("path")
var fs      = require("fs")
var http    = require("http")
var cp      = require("child_process")
var connect = require("connect")
var harp    = require("../")
var fm      = require("../lib/terraform/helpers/frontmatter")
var toDate  = require("../lib/terraform/helpers/date")

var get = function(url){
  return axios.get(url, { responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}
var app = path.join(__dirname, "apps/review5")
var pub = path.join(app, "public")
var outRoot = path.join(__dirname, "out")

describe("review round 5", function(){
  this.timeout(30000)

  describe("redirects under a host app's sub path", function(){
    var servers = []
    before(function(done){
      // Express style: the host strips /sub and sets req.baseUrl
      var express = http.createServer(function(req, rsp){
        if(req.url.indexOf("/sub/") !== 0) { rsp.statusCode = 404; return rsp.end() }
        req.originalUrl = req.url
        req.baseUrl = "/sub"
        req.url = req.url.slice(4)
        harp.mount(pub)(req, rsp, function(){ rsp.statusCode = 404; rsp.end("host") })
      })
      var c = connect()
      c.use("/sub", harp.mount(pub))
      var cm = connect()
      cm.use("/sub", harp.mount("/m", pub))
      servers = [express.listen(8371, "127.0.0.1"), http.createServer(c).listen(8372, "127.0.0.1"), http.createServer(cm).listen(8373, "127.0.0.1", done)]
    })
    after(function(){ servers.forEach(function(s){ s.close() }) })

    it("keeps req.baseUrl (Express)", function(){
      return get("http://127.0.0.1:8371/sub/docs").then(function(r){
        r.status.should.eql(301)
        r.headers.location.should.eql("/sub/docs/")
      })
    })
    it("keeps the stripped path (Connect)", function(){
      return get("http://127.0.0.1:8372/sub/docs").then(function(r){
        r.status.should.eql(301)
        r.headers.location.should.eql("/sub/docs/")
      })
    })
    it("keeps both the host path and the mount point", function(){
      return get("http://127.0.0.1:8373/sub/m/docs").then(function(r){
        r.status.should.eql(301)
        r.headers.location.should.eql("/sub/m/docs/")
      })
    })
  })

  describe("build directory whose parent is read only", function(){
    var parent = path.join(outRoot, "review5-ro")
    var out = path.join(parent, "out")
    before(function(){
      fs.rmSync(parent, { recursive: true, force: true })
      fs.mkdirSync(out, { recursive: true })
      fs.chmodSync(parent, 0o555)
    })
    after(function(){
      fs.chmodSync(parent, 0o755)
      try{ fs.chmodSync(out, 0o755) }catch(e){}
      fs.rmSync(parent, { recursive: true, force: true })
    })

    it("builds", function(done){
      harp.compile(app, out, function(e){
        should.not.exist(e)
        fs.existsSync(path.join(out, "timed.html")).should.be.true
        fs.readdirSync(out).filter(function(n){ return /h4rp-tmp/.test(n) }).length.should.eql(0)
        done()
      })
    })

    it("returns an error when the build directory itself is not writable", function(done){
      if(process.getuid && process.getuid() === 0) return this.skip()
      fs.chmodSync(out, 0o555)
      harp.compile(app, out, function(e){
        fs.chmodSync(out, 0o755)
        should.exist(e)
        e.message.should.containEql("Cannot write to the build directory")
        done()
      })
    })
  })

  describe("Markdown separated by rules", function(){
    it("keeps a rule-wrapped paragraph as content", function(){
      var r = fm.parse("---\n\nNote: read this first\n\n---\n\nbody\n")
      should.not.exist(r.data)
      r.body.should.containEql("Note: read this first")
    })
    it("still reads front matter that starts on the next line", function(){
      fm.parse("---\ntitle: x\n---\nbody").data.title.should.eql("x")
      fm.parse("---\n---\nbody").body.should.containEql("body")
    })
  })

  describe("dates without a time zone", function(){
    it("are read as UTC", function(){
      toDate("2026-01-05 10:00:00").toISOString().should.eql("2026-01-05T10:00:00.000Z")
      toDate("2026-01-05").toISOString().should.eql("2026-01-05T00:00:00.000Z")
      toDate("2026-01-05T10:00:00+09:00").toISOString().should.eql("2026-01-05T01:00:00.000Z")
    })
    it("give the same feed in any machine time zone", function(){
      var outs = ["UTC", "Asia/Tokyo", "America/Los_Angeles"].map(function(tz){
        var out = path.join(outRoot, "review5-tz-" + tz.replace("/", "-"))
        fs.rmSync(out, { recursive: true, force: true })
        var r = cp.spawnSync(process.execPath, ["-e", "require(" + JSON.stringify(path.join(__dirname, "..")) + ").compile(process.argv[1], process.argv[2], function(e){ if(e){ console.error(e); process.exit(1) } })", app, out], { env: Object.assign({}, process.env, { TZ: tz }) })
        r.status.should.eql(0, String(r.stderr))
        return fs.readFileSync(path.join(out, "feed.xml")).toString()
      })
      outs[0].should.containEql("Mon, 05 Jan 2026 10:00:00 GMT")
      outs[1].should.eql(outs[0])
      outs[2].should.eql(outs[0])
    })
  })

  describe("an interrupted build", function(){
    var big = path.join(outRoot, "review5-big")
    var out = path.join(outRoot, "review5-int")
    before(function(){
      fs.rmSync(big, { recursive: true, force: true })
      fs.mkdirSync(path.join(big, "public"), { recursive: true })
      fs.writeFileSync(path.join(big, "harp.json"), "{}")
      for(var i = 0; i < 400; i++) fs.writeFileSync(path.join(big, "public", "p" + i + ".md"), "# page " + i + "\n\n" + "text ".repeat(500))
    })

    it("removes its temporary directory", function(){
      fs.rmSync(out, { recursive: true, force: true })
      var script = [
        "var fs = require('fs'), path = require('path');",
        "require(" + JSON.stringify(path.join(__dirname, "..")) + ").compile(process.argv[1], process.argv[2], function(){ console.log('finished'); });",
        "var t = setInterval(function(){",
        "  var names = []; try{ names = fs.readdirSync(process.argv[2]) }catch(e){}",
        "  if(names.some(function(n){ return /h4rp-tmp/.test(n) })){ clearInterval(t); console.log('tmp'); process.kill(process.pid, 'SIGINT') }",
        "}, 1)"
      ].join("\n")
      var r = cp.spawnSync(process.execPath, ["-e", script, big, out], { timeout: 20000 })
      String(r.stdout).should.containEql("tmp")
      String(r.stdout).should.not.containEql("finished")
      r.signal.should.eql("SIGINT")
      fs.readdirSync(out).filter(function(n){ return /h4rp-tmp/.test(n) }).length.should.eql(0)
    })

    it("clears leftovers of a killed build next time", function(done){
      fs.mkdirSync(path.join(out, ".h4rp-tmp-999999-1"), { recursive: true })
      fs.writeFileSync(path.join(out, ".h4rp-build"), "")
      harp.compile(path.join(__dirname, "apps/review5"), out, function(e){
        should.not.exist(e)
        fs.existsSync(path.join(out, ".h4rp-tmp-999999-1")).should.be.false
        done()
      })
    })
  })
})
