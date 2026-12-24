var fs = require('fs')
var os = require('os')
var path = require('path')
var http = require('http')
var spawn = require('child_process').spawn
var should = require('should')
var connect = require('connect')
var harp = require('../')

var bin = path.join(__dirname, '..', 'bin', 'harp')

var write = function(root, file, body){
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), body)
}

var get = function(port, url, done){
  http.get({ host: '127.0.0.1', port: port, path: url }, function(res){
    var body = ''
    res.on('data', function(d){ body += d })
    res.on('end', function(){ done(res.statusCode, body) })
  })
}

describe('regressions', function(){
  var root

  before(function(){
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'harp-'))
    write(root, 'public/index.jade', 'h1 hi\n//- SECRET\n')
    write(root, 'public/app.ts', 'const k: string = "SECRET"; console.log(k)\n')
    write(root, 'public/_private.txt', 'SECRET\n')
    write(root, 'public/types.d.ts', 'export declare const z: number\n')
    write(root, 'public/node_modules/x/i.ts', 'import "not-installed"\n')
  })

  after(function(){ fs.rmSync(root, { recursive: true, force: true }) })

  var urls = ['/index.jade?x', '/index%2Ejade', '/app.ts?x', '/app%2Ets', '/_private.txt', '/%5Fprivate.txt']

  var servers = {
    server: function(){ return harp.server(path.join(root, 'public')) },
    mount: function(){ return connect().use(harp.mount(path.join(root, 'public'))) }
  }

  Object.keys(servers).forEach(function(name){
    describe(name + ' does not leak sources', function(){
      var listener
      before(function(done){ listener = http.createServer(servers[name]()).listen(0, done) })
      after(function(done){ listener.close(done) })

      urls.forEach(function(url){
        it(url, function(done){
          get(listener.address().port, url, function(status, body){
            status.should.eql(404)
            body.should.not.containEql('SECRET')
            done()
          })
        })
      })
    })
  })

  it('compile skips node_modules and type declarations', function(done){
    var out = path.join(root, 'out')
    harp.compile(path.join(root, 'public'), out, function(error){
      should.not.exist(error)
      fs.existsSync(path.join(out, 'app.js')).should.eql(true)
      fs.existsSync(path.join(out, 'types.d.js')).should.eql(false)
      fs.existsSync(path.join(out, 'node_modules/x/i.js')).should.eql(false)
      done()
    })
  })

  var banner = function(args, expected, done){
    var child = spawn(process.execPath, [bin].concat(args), { cwd: root })
    var out = ''
    var finished = false
    var finish = function(){
      if(finished) return
      finished = true
      child.kill()
      out.should.containEql(expected)
      done()
    }
    child.stdout.on('data', function(d){
      out += d
      if(out.indexOf('localhost:') !== -1) finish()
    })
    child.on('exit', finish)
  }

  it('honours -p', function(done){
    banner(['public', '-p', '9871'], 'localhost:9871', done)
  })

  it('accepts -r before the path', function(done){
    banner(['-r', 'public', '--port', '9872'], 'localhost:9872', done)
  })
})
