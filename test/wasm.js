var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var harp   = require("../")
var wasm   = require("../lib/processors/wasm")

var get = function(url){
  return axios.get(url, { responseType: "arraybuffer", maxRedirects: 0, validateStatus: function(){ return true } })
}

var run = function(buffer, name, a, b){
  return WebAssembly.instantiate(buffer, { env: { abort: function(){} } }).then(function(r){
    var e = r.instance.exports
    if(typeof e._initialize === "function") e._initialize()
    return e[name](a, b)
  })
}

describe("pug, djot and webassembly", function(){
  this.timeout(60000)

  var projectPath = path.join(__dirname, "apps/wasm")
  var outputPath  = path.join(__dirname, "out/wasm")
  var server
  var out = function(rel){ return fs.readFileSync(path.join(outputPath, rel)) }

  before(function(done){
    harp.compile(projectPath, outputPath, function(error){
      should.not.exist(error)
      server = harp.server(projectPath).listen(8322, done)
    })
  })

  after(function(done){ server.close(done) })

  describe("pug", function(){
    it("compiles with front matter, layout and the markdown filter", function(){
      var html = out("page.html").toString()
      html.should.containEql("<title>Pug page</title>")
      html.should.containEql('<body class="pug-layout"><h1>Pug page</h1><p>Hello from <strong>pug</strong></p>')
      html.should.containEql("<em>md filter</em>")
      html.should.not.containEql("---")
    })

    it("is served in development and the source is hidden", function(){
      return get("http://localhost:8322/page").then(function(r){
        r.status.should.eql(200)
        Buffer.from(r.data).toString().should.containEql("<h1>Pug page</h1>")
        return get("http://localhost:8322/page.pug")
      }).then(function(r){ r.status.should.eql(404) })
    })
  })

  describe("djot", function(){
    it("compiles to html and uses _data.json over front matter", function(){
      var html = out("doc.html").toString()
      html.should.containEql("<title>Djot data title</title>")
      html.should.containEql("<p><em>emph</em> and <strong>strong</strong> and <mark>mark</mark></p>")
      html.should.not.containEql("title: Djot page")
    })

    it("hides the source", function(){
      return get("http://localhost:8322/doc.dj").then(function(r){ r.status.should.eql(404) })
    })
  })

  describe("webassembly", function(){
    it("compiles .wat and .wasm.wat to .wasm", function(){
      return run(out("add.wasm"), "add", 2, 3).then(function(v){
        v.should.eql(5)
        return run(out("lib/mul.wasm"), "mul", 6, 7)
      }).then(function(v){ v.should.eql(42) })
    })

    it("compiles AssemblyScript (.wasm.ts) to .wasm, not to JavaScript", function(){
      fs.existsSync(path.join(outputPath, "lib/as.wasm.js")).should.be.false
      return run(out("lib/as.wasm"), "add", 20, 22).then(function(v){ v.should.eql(42) })
    })

    it("still compiles plain TypeScript to JavaScript", function(){
      out("plain.js").toString().should.containEql("42")
    })

    it("does not copy wasm sources or underscored files", function(){
      ;["add.wat", "lib/mul.wasm.wat", "lib/as.wasm.ts", "_broken.wat", "_broken.wasm"].forEach(function(f){
        fs.existsSync(path.join(outputPath, f)).should.be.false
      })
    })

    it("serves .wasm with application/wasm in development", function(){
      return get("http://localhost:8322/lib/as.wasm").then(function(r){
        r.status.should.eql(200)
        r.headers["content-type"].should.eql("application/wasm")
        return run(Buffer.from(r.data), "add", 1, 2)
      }).then(function(v){
        v.should.eql(3)
        return get("http://localhost:8322/add.wasm")
      }).then(function(r){
        r.status.should.eql(200)
      })
    })

    it("hides wasm sources and never serves AssemblyScript as JavaScript", function(){
      var urls = ["/add.wat", "/lib/mul.wasm.wat", "/lib/as.wasm.ts", "/lib/as.wasm.js", "/_broken.wasm"]
      return Promise.all(urls.map(function(u){ return get("http://localhost:8322" + u) })).then(function(rs){
        rs.forEach(function(r, i){ r.status.should.eql(404, urls[i]) })
      })
    })

    it("reports WAT errors with the file name", function(done){
      wasm.compile(projectPath + "/public", "_broken.wat", {}, function(error){
        should.exist(error)
        error.source.should.eql("WAT")
        error.filename.should.containEql("_broken.wat")
        done()
      })
    })

    it("explains a missing toolchain", function(done){
      var oldPath = process.env.PATH
      process.env.PATH = path.join(__dirname, "apps/wasm") // no toolchains here
      wasm.compile(path.join(__dirname, "apps/wasm-toolchains/public"), "zg.wasm.zig", {}, function(error){
        process.env.PATH = oldPath
        should.exist(error)
        error.message.should.containEql("Zig toolchain not found")
        done()
      })
    })
  })

  describe("optional toolchains (skipped when not installed)", function(){
    var which = function(cmd){
      return (process.env.PATH || "").split(path.delimiter).some(function(d){
        try{ fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true }catch(e){ return false }
      })
    }
    var cases = [
      ["Zig",     "zg.wasm.zig", ["zig"]],
      ["Rust",    "rs.wasm.rs",  ["rustc"]],
      ["TinyGo",  "tg.wasm.go",  ["tinygo"]],
      ["C",       "cc.wasm.c",   ["clang", "zig"]],
      ["MoonBit", "mb.wasm.mbt", ["moon"]]
    ]
    cases.forEach(function(c){
      ;["development", "production"].forEach(function(env){
        it(c[0] + " (" + env + ")", function(done){
          if(!c[2].some(which)) return this.skip()
          wasm.compile(path.join(__dirname, "apps/wasm-toolchains/public"), c[1], { env: env }, function(error, body){
            if(error) return done(new Error(error.message))
            run(body, "add", 2, 3).then(function(v){ v.should.eql(5); done() }, done)
          })
        })
      })
    })
  })
})
