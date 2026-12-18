package com.sosroad.app

/**
 * Light basemap for the bundled OpenFreeMap (OpenMapTiles schema) extract. Everything is read
 * from the APK: tiles from assets/city.pmtiles, labels from assets/glyphs. No network needed.
 */
internal fun mapStyle(tiles: String): String {
    val road = { cls: String, color: String, casing: String, z: List<Pair<Int, Double>> ->
        val width = z.joinToString(",") { "${it.first},${it.second}" }
        val casingWidth = z.joinToString(",") { "${it.first},${it.second * 1.35 + 0.8}" }
        """
        {"id":"$cls-casing","type":"line","source":"city","source-layer":"transportation","minzoom":${z.first().first},
         "filter":["all",["in","class",${cls.split('|').joinToString(",") { "\"$it\"" }}],["!=","brunnel","tunnel"]],
         "layout":{"line-cap":"round","line-join":"round"},
         "paint":{"line-color":"$casing","line-width":["interpolate",["exponential",1.5],["zoom"],$casingWidth]}},
        {"id":"$cls","type":"line","source":"city","source-layer":"transportation","minzoom":${z.first().first},
         "filter":["all",["in","class",${cls.split('|').joinToString(",") { "\"$it\"" }}],["!=","brunnel","tunnel"]],
         "layout":{"line-cap":"round","line-join":"round"},
         "paint":{"line-color":"$color","line-width":["interpolate",["exponential",1.5],["zoom"],$width]}}
        """
    }
    val label = """["coalesce",["get","name:latin"],["get","name_en"],["get","name"]]"""
    return """
{"version":8,"name":"SOS Road",
 "glyphs":"asset://glyphs/{fontstack}/{range}.pbf",
 "sources":{
  "city":{"type":"vector","url":"pmtiles://$tiles","attribution":"© OpenStreetMap contributors · OpenFreeMap · © Overture Maps Foundation, overturemaps.org"},
  "places":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
  "selected":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
  "alerts":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
  "peers":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
  "me":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}}
 },
 "layers":[
  {"id":"bg","type":"background","paint":{"background-color":"#f3f2ee"}},
  {"id":"landuse","type":"fill","source":"city","source-layer":"landuse",
   "filter":["in","class","residential","suburb","neighbourhood"],"paint":{"fill-color":"#eeede8"}},
  {"id":"hospital-area","type":"fill","source":"city","source-layer":"landuse",
   "filter":["in","class","hospital"],"paint":{"fill-color":"#fbe4e2"}},
  {"id":"school-area","type":"fill","source":"city","source-layer":"landuse",
   "filter":["in","class","school","college","university"],"paint":{"fill-color":"#efe9dc"}},
  {"id":"green","type":"fill","source":"city","source-layer":"landcover",
   "filter":["in","class","grass","wood","farmland"],"paint":{"fill-color":"#e1efd6","fill-opacity":0.8}},
  {"id":"park","type":"fill","source":"city","source-layer":"park","paint":{"fill-color":"#cfe8c4"}},
  {"id":"water","type":"fill","source":"city","source-layer":"water","paint":{"fill-color":"#a9d3f0"}},
  {"id":"waterway","type":"line","source":"city","source-layer":"waterway","paint":{"line-color":"#a9d3f0","line-width":1.2}},
  {"id":"building","type":"fill","source":"city","source-layer":"building","minzoom":14,
   "paint":{"fill-color":"#e6e3dd","fill-outline-color":"#d9d5cd","fill-opacity":["interpolate",["linear"],["zoom"],14,0,15,1]}},
  ${road("service|track", "#ffffff", "#e3e0da", listOf(14 to 1.0, 18 to 8.0))},
  ${road("minor", "#ffffff", "#dcd8d0", listOf(12 to 0.6, 14 to 2.2, 18 to 14.0))},
  ${road("tertiary|secondary", "#ffffff", "#d3cec4", listOf(9 to 0.8, 14 to 4.0, 18 to 22.0))},
  ${road("primary", "#fde7a6", "#e8c46a", listOf(7 to 0.8, 14 to 5.5, 18 to 26.0))},
  ${road("trunk|motorway", "#f9c95c", "#d9a43a", listOf(5 to 0.8, 14 to 6.5, 18 to 30.0))},
  {"id":"rail","type":"line","source":"city","source-layer":"transportation","filter":["==","class","rail"],
   "paint":{"line-color":"#c7c3bb","line-width":1.2,"line-dasharray":[3,3]}},
  {"id":"road-label","type":"symbol","source":"city","source-layer":"transportation_name","minzoom":13,
   "layout":{"symbol-placement":"line","text-field":$label,"text-font":["Regular"],"text-size":["interpolate",["linear"],["zoom"],13,10,18,13]},
   "paint":{"text-color":"#5f6368","text-halo-color":"#ffffff","text-halo-width":1.6}},
  {"id":"water-label","type":"symbol","source":"city","source-layer":"water_name",
   "layout":{"text-field":$label,"text-font":["Regular"],"text-size":11},
   "paint":{"text-color":"#4a7fb0","text-halo-color":"#ffffff","text-halo-width":1}},
  {"id":"area-label","type":"symbol","source":"city","source-layer":"place",
   "filter":["in","class","suburb","neighbourhood","quarter","village","hamlet"],"minzoom":11,
   "layout":{"text-field":$label,"text-font":["Regular"],"text-size":["interpolate",["linear"],["zoom"],11,10,16,13],"text-max-width":8},
   "paint":{"text-color":"#6b6f73","text-halo-color":"#ffffff","text-halo-width":1.4}},
  {"id":"city-label","type":"symbol","source":"city","source-layer":"place","filter":["in","class","city","town"],
   "layout":{"text-field":$label,"text-font":["Bold"],"text-size":["interpolate",["linear"],["zoom"],8,12,14,17]},
   "paint":{"text-color":"#3c4043","text-halo-color":"#ffffff","text-halo-width":1.8}},
  {"id":"alert-halo","type":"circle","source":"alerts",
   "paint":{"circle-radius":22,"circle-color":"#cc2931","circle-opacity":0.18}},
  {"id":"alert-dot","type":"circle","source":"alerts",
   "paint":{"circle-radius":8,"circle-color":"#cc2931","circle-stroke-color":"#ffffff","circle-stroke-width":3}},
  {"id":"place-dot","type":"circle","source":"places","maxzoom":13,
   "paint":{"circle-radius":["interpolate",["linear"],["zoom"],10,2.2,13,3.6],
     "circle-color":["get","c"],"circle-stroke-color":"#ffffff","circle-stroke-width":0.6}},
  {"id":"place-icon","type":"symbol","source":"places","minzoom":13,
   "layout":{"icon-image":["concat","k-",["get","g"]],
     "icon-size":["interpolate",["linear"],["zoom"],13,0.62,15,0.85,17,1],
     "icon-allow-overlap":true,"icon-ignore-placement":true,
     "symbol-sort-key":["index-of",["get","g"],"HOSPITAL POLICE REPAIR FUEL PHARMACY"],
     "text-field":["step",["zoom"],"",15.2,["get","n"]],"text-font":["Regular"],"text-size":11.5,
     "text-anchor":"top","text-offset":[0,1.25],"text-max-width":9,"text-optional":true},
   "paint":{"text-color":["get","c"],"text-halo-color":"#ffffff","text-halo-width":1.6}},
  {"id":"selected-halo","type":"circle","source":"selected",
   "paint":{"circle-radius":19,"circle-color":["get","c"],"circle-opacity":0.2}},
  {"id":"selected-dot","type":"symbol","source":"selected",
   "layout":{"icon-image":["concat","k-",["get","g"]],"icon-size":1.35,"icon-allow-overlap":true,"icon-ignore-placement":true}},
  {"id":"peer-dot","type":"circle","source":"peers",
   "paint":{"circle-radius":8,"circle-color":"#13664e","circle-stroke-color":"#ffffff","circle-stroke-width":3}},
  {"id":"peer-label","type":"symbol","source":"peers",
   "layout":{"text-field":["get","n"],"text-font":["Bold"],"text-size":12,"text-anchor":"top","text-offset":[0,1],"text-allow-overlap":true},
   "paint":{"text-color":"#13664e","text-halo-color":"#ffffff","text-halo-width":2}},
  {"id":"me-accuracy","type":"circle","source":"me","filter":["==","k","acc"],
   "paint":{"circle-radius":["get","r"],"circle-color":"#1a73e8","circle-opacity":0.12,"circle-pitch-alignment":"map"}},
  {"id":"me-dot","type":"circle","source":"me","filter":["==","k","me"],
   "paint":{"circle-radius":8,"circle-color":"#1a73e8","circle-stroke-color":"#ffffff","circle-stroke-width":3}}
 ]}
"""
}
