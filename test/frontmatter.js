var should = require("should")
var axios  = require("axios")
var path   = require("path")
var fs     = require("fs")
var harp   = require("../")

var get = function(url){
  return axios.get(url, { maxRedirects: 0, validateStatus: function(){ return true } })
}

describe("front matter, nested layouts, collections and pagination", function(){
  var projectPath = path.join(__dirname, "apps/frontmatter")
  var outputPath  = path.join(__dirname, "out/frontmatter")
  var server
  var read = function(rel){ return fs.readFileSync(path.join(outputPath, rel)).toString() }

  before(function(done){
    harp.compile(projectPath, outputPath, function(error){
      should.not.exist(error)
      server = harp.server(projectPath).listen(8321, done)
    })
  })

  after(function(done){
    server.close(done)
  })

  describe("front matter", function(){
    it("is stripped from markdown output and exposed to the layout", function(){
      var html = read("blog/posts/post-2.html")
      html.should.not.containEql("---")
      html.should.not.containEql("tags:")
      html.should.containEql("<title>Post 2</title>")
      html.should.containEql("<h1>Hello 2</h1>")
    })

    it("lets _data.json win over front matter and merges the rest", function(){
      read("blog/page/3/index.html").should.containEql("Old title</a> noh")
      read("blog/posts/post-1.html").should.containEql("<title>Old title</title>")
      read("blog/posts/post-1.html").should.containEql("<h1>Hello 1</h1>")
    })

    it("can turn the layout off", function(){
      var html = read("about.html")
      html.should.not.containEql("<body")
      html.should.containEql("<h1>About page</h1>")
    })

    it("can pick a layout relative to the page", function(){
      read("custom.html").should.containEql('<section class="alt"><p>custom Custom</p>')
    })

    it("leaves pages without front matter alone", function(){
      read("plain.html").should.containEql("<p>no front matter Plain</p>")
      var dashes = read("dashes.html")
      dashes.should.containEql("<hr>")
      dashes.should.containEql("text after rule")
    })
  })

  describe("nested layouts", function(){
    it("wraps the section layout inside the root layout", function(){
      var html = read("blog/posts/post-3.html")
      html.should.containEql('<body class="root"><div class="blog">')
      html.indexOf("<body").should.be.below(html.indexOf('class="blog"'))
      html.match(/<body/g).length.should.eql(1)
    })
  })

  describe("collections", function(){
    it("groups pages by tag, skips drafts, and keeps the special all", function(){
      var html = read("tags.html")
      html.should.containEql('<p id="tags">all,featured,post</p>')
      html.should.containEql('<p id="featured">/blog/posts/post-3</p>')
      fs.existsSync(path.join(outputPath, "blog/posts/draft.html")).should.be.true
      read("blog/index.html").should.not.containEql("Draft")
    })
  })

  describe("pagination (compile)", function(){
    it("renders page 1 at the page's own path, newest first", function(){
      var html = read("blog/index.html")
      html.should.containEql("page 1/3 total 5")
      html.indexOf("Post 5").should.be.below(html.indexOf("Post 4"))
      html.should.not.containEql("Post 3")
      html.should.containEql("prev= next=/blog/page/2/")
    })

    it("renders the other pages under page/N", function(){
      var p2 = read("blog/page/2/index.html")
      p2.should.containEql("page 2/3")
      p2.should.containEql("Post 3")
      p2.should.containEql("prev=/blog/ next=/blog/page/3/")
      var p3 = read("blog/page/3/index.html")
      p3.should.containEql("Old title")
      p3.should.containEql("next=</p>")
      fs.existsSync(path.join(outputPath, "blog/page/4/index.html")).should.be.false
      fs.existsSync(path.join(outputPath, "blog/page/1/index.html")).should.be.false
    })
  })

  describe("pagination (server)", function(){
    it("serves page N", function(){
      return get("http://localhost:8321/blog/page/2/").then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("page 2/3")
        r.data.should.containEql('<body class="root"><div class="blog">')
      })
    })

    it("redirects a missing trailing slash", function(){
      return get("http://localhost:8321/blog/page/2").then(function(r){
        r.status.should.eql(301)
        r.headers.location.should.eql("/blog/page/2/")
      })
    })

    it("404s past the last page and for page 1", function(){
      return get("http://localhost:8321/blog/page/4/").then(function(r){
        r.status.should.eql(404)
        return get("http://localhost:8321/blog/page/1/")
      }).then(function(r){
        r.status.should.eql(404)
        return get("http://localhost:8321/custom/page/2/")
      }).then(function(r){
        r.status.should.eql(404)
      })
    })

    it("serves front matter pages in development", function(){
      return get("http://localhost:8321/blog/posts/post-4").then(function(r){
        r.status.should.eql(200)
        r.data.should.containEql("<title>Post 4</title>")
        r.data.should.not.containEql("tags:")
      })
    })
  })
})

describe("front matter errors", function(){
  var compile = function(name, cb){
    harp.compile(path.join(__dirname, "apps/frontmatter-errors", name), path.join(__dirname, "out/frontmatter-errors-" + name), cb)
  }

  it("reports a layout cycle instead of overflowing the stack", function(done){
    compile("cycle", function(error){
      should.exist(error)
      error.message.should.containEql("Layout cycle")
      done()
    })
  })

  it("reports invalid YAML with the file name", function(done){
    compile("yaml", function(error){
      should.exist(error)
      error.source.should.eql("Front Matter")
      error.filename.should.containEql("index.md")
      done()
    })
  })

  it("reports a missing parent layout", function(done){
    compile("missing", function(error){
      should.exist(error)
      error.message.should.containEql("Layout not found: nope")
      done()
    })
  })
})
