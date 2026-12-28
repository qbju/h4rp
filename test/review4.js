var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var harp   = require("../")
var wasm   = require("../lib/processors/wasm")

var get = function(url){
  return axios.get(url, { responseType: "text", maxRedirects: 0, validateStatus: function(){ return true } })
}
var app = path.join(__dirname, "apps/review4")
var pub = path.join(app, "public")

describe("review round 4: WebAssembly helpers", function(){
  this.timeout(30000)
  var server
  before(function(done){ server = harp.server(app).listen(8361, "127.0.0.1", done) })
  after(function(done){ server.close(done) })

  ;["/util.zig", "/helper.h", "/lib/mod.rs", "/one.wat"].forEach(function(url){
    it("does not serve " + url, function(){
      return get("http://127.0.0.1:8361" + url).then(function(r){ r.status.should.eql(404) })
    })
  })

  it("does not copy helper sources into the build", function(done){
    var out = path.join(__dirname, "out/review4")
    fs.rmSync(out, { recursive: true, force: true })
    // toolchains may be missing; only the WAT and static parts are needed here
    fs.mkdirSync(path.join(__dirname, "out/review4-src/public"), { recursive: true })
    var src = path.join(__dirname, "out/review4-src")
    ;["util.zig", "helper.h", "one.wat", "index.html"].forEach(function(f){
      fs.copyFileSync(path.join(pub, f), path.join(src, "public", f))
    })
    fs.mkdirSync(path.join(src, "public/lib"), { recursive: true })
    fs.copyFileSync(path.join(pub, "lib/mod.rs"), path.join(src, "public/lib/mod.rs"))
    fs.writeFileSync(path.join(src, "harp.json"), "{}")
    harp.compile(src, out, function(e){
      should.not.exist(e)
      fs.existsSync(path.join(out, "index.html")).should.be.true
      fs.existsSync(path.join(out, "one.wasm")).should.be.true
      ;["util.zig", "helper.h", "lib/mod.rs", "one.wat"].forEach(function(f){
        fs.existsSync(path.join(out, f)).should.be.false
      })
      done()
    })
  })

  describe("development cache", function(){
    beforeEach(function(){ wasm.clearCache() })

    it("reuses the result until a project source changes", function(done){
      wasm.compile(pub, "one.wat", { env: "development" }, function(e, a){
        should.not.exist(e)
        wasm.compile(pub, "one.wat", { env: "development" }, function(e, b){
          ;(a === b).should.be.true
          var helper = path.join(pub, "helper.h")
          var t = new Date(Date.now() + 5000)
          fs.utimesSync(helper, t, t)
          wasm.compile(pub, "one.wat", { env: "development" }, function(e, c){
            should.not.exist(e)
            ;(c === b).should.be.false
            Buffer.compare(c, b).should.eql(0)
            done()
          })
        })
      })
    })

    it("shares one compile between concurrent requests", function(done){
      var results = []
      for(var i = 0; i < 5; i++){
        wasm.compile(pub, "one.wat", { env: "development" }, function(e, buf){
          results.push(buf)
          if(results.length === 5){
            results.every(function(r){ return r === results[0] }).should.be.true
            done()
          }
        })
      }
    })

    it("does not cache production builds", function(done){
      wasm.compile(pub, "one.wat", { env: "production" }, function(e, a){
        wasm.compile(pub, "one.wat", { env: "production" }, function(e, b){
          ;(a === b).should.be.false
          done()
        })
      })
    })
  })

  describe("with Zig", function(){
    var zig = require("child_process").spawnSync("zig", ["version"]).status === 0
    before(function(){ if(!zig) this.skip() })

    it("builds C that includes a helper header", function(){
      return axios.get("http://127.0.0.1:8361/c.wasm", { responseType: "arraybuffer" }).then(function(r){
        return WebAssembly.instantiate(r.data)
      }).then(function(m){
        m.instance.exports.add(2, 3).should.eql(5)
      })
    })

    it("rebuilds when an imported file changes", function(){
      var util = path.join(pub, "util.zig")
      var orig = fs.readFileSync(util, "utf8")
      return get("http://127.0.0.1:8361/z.wasm").then(function(r){
        r.status.should.eql(200)
        fs.writeFileSync(util, "pub fn plus(a: i32, b: i32) i32 { return a + b + 100; }\n")
        return axios.get("http://127.0.0.1:8361/z.wasm", { responseType: "arraybuffer" })
      }).then(function(r){
        return WebAssembly.instantiate(r.data)
      }).then(function(m){
        fs.writeFileSync(util, orig)
        m.instance.exports.add(1, 2).should.eql(103)
      }, function(e){ fs.writeFileSync(util, orig); throw e })
    })
  })
})
