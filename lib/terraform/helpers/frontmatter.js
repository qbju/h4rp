var yaml           = require("js-yaml")
var TerraformError = require("../error").TerraformError

/**
 * Front Matter
 *
 * Parses a YAML block delimited by `---` lines at the very top of a
 * template file.
 *
 *    ---
 *    title: Hello
 *    tags: [post]
 *    ---
 *    # Body
 *
 * The block is replaced with the same number of blank lines so that
 * line numbers in template errors still match the source file.
 *
 *    parse(str) => { data: {...} | null, body: "..." }
 */

var FRONT_MATTER = /^(\uFEFF)?---[ \t]*\r?\n([\s\S]*?)\r?\n?^---[ \t]*(\r?\n|$)/m

exports.parse = function(contents, filename){
  var str = Buffer.isBuffer(contents) ? contents.toString() : String(contents)
  var match = FRONT_MATTER.exec(str)

  if(!match || match.index !== 0){
    return { data: null, body: str.replace(/^\uFEFF/, "") }
  }

  var data
  try{
    data = yaml.load(match[2], { filename: filename })
  }catch(e){
    var err      = new Error(e.reason || e.message)
    err.source   = "Front Matter"
    err.dest     = "Data"
    err.lineno   = e.mark ? e.mark.line + 2 : -1
    err.filename = filename
    err.stack    = str
    throw new TerraformError(err)
  }

  if(data === null || data === undefined) data = {}
  if(typeof data !== "object" || Array.isArray(data)){
    var err      = new Error("Front matter must be a YAML mapping (key: value)")
    err.source   = "Front Matter"
    err.dest     = "Data"
    err.lineno   = 2
    err.filename = filename
    err.stack    = str
    throw new TerraformError(err)
  }

  var lines = match[0].split("\n").length - 1
  return { data: data, body: new Array(lines + 1).join("\n") + str.slice(match[0].length) }
}

/**
 * Reads only the front matter of a file. Returns null when absent.
 */

exports.read = function(filePath){
  var fs = require("fs")
  var fd = fs.openSync(filePath, "r")
  try{
    var head = Buffer.alloc(4)
    var n = fs.readSync(fd, head, 0, 4, 0)
    var start = head.slice(0, n).toString()
    if(!/^(\uFEFF)?---/.test(start) && start.indexOf("---") !== 0) return null
  }finally{
    fs.closeSync(fd)
  }
  return exports.parse(fs.readFileSync(filePath), filePath).data
}
