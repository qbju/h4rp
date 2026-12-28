/**
 * Front matter dates
 *
 * Dates stay the text the author wrote; this turns them into a Date.
 * A date or date-time with no time zone is read as UTC, so the result
 * does not depend on the time zone of the machine that builds the site.
 *
 *    toDate("2026-01-05")                  => 2026-01-05T00:00:00Z
 *    toDate("2026-01-05 10:00:00")         => 2026-01-05T10:00:00Z
 *    toDate("2026-01-05T10:00:00+09:00")   => 2026-01-05T01:00:00Z
 */

var LOCAL = /^(\d{4}-\d{2}-\d{2})(?:[Tt ]+(\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/

module.exports = function(value){
  if(value === undefined || value === null || value === "") return null
  var d
  if(value instanceof Date){
    d = value
  }else{
    var s = String(value).trim()
    var m = LOCAL.exec(s)
    if(m){
      var t = m[2] ? m[2] : "00:00"
      if(/^\d:/.test(t)) t = "0" + t
      d = new Date(m[1] + "T" + t + "Z")
    }else{
      d = new Date(s)
    }
  }
  return isNaN(d.getTime()) ? null : d
}
