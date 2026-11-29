// Map-art extension: tile improvements (Autobahnen and major roads, railways, ports, airports) and wonders, each as a
// static layer (usaciv also had military forts and freight trade routes; Germany has no open data for them)
// drawn into the cached map (nothing animates; an idle map draws no frames), with a switch in the "Map" menu.
//
// Data: infrastructure.json, military.json, wonders.json and trade.json (loaded eagerly by main.js right after the
// first frame; app.loadData returns the same promise). A missing file (null) leaves its layers off and their switches
// harmless. Defaults: roads, rail, ports & airports, military and wonders on (roads, rail and hubs only from the region
// view in: see each layer's minRpx), trade routes off.
import { createModel } from "./model.js";
import { makeLayers } from "./layers.js";
import { tips } from "./tips.js";

const TOGGLES = [
  { id: "roads", label: "Roads", icon: "t-road", def: true, title: "Autobahnen and major roads (Natural Earth, as map art)", layers: ["roads"] },
  { id: "rail", label: "Railways", icon: "t-rail", def: true, title: "Main and secondary rail lines (Natural Earth, as map art)", layers: ["rail"] },
  { id: "hubs", label: "Ports & airports", icon: "d-harbor", def: true, title: "Sea ports by goods handled and airports by passengers (Eurostat)", layers: ["hubs"] },
  { id: "wonders", label: "Wonders", icon: "w-landmark", def: true, title: "UNESCO World Heritage sites, national parks and the U15 research universities", layers: ["wonders", "protected", "plates"] },
];
// Germany has no military.json or trade.json (no open equivalent of the US sources): those layers are not offered.
const DATA_FILES = ["infrastructure", "wonders"];

export function install(app) {
  const model = createModel(app.w);
  const on = Object.fromEntries(TOGGLES.map((t) => [t.id, t.def]));
  const layers = makeLayers(model, on, { tips, app });
  for (const l of layers) app.registerStaticLayer(l);

  for (const t of TOGGLES) {
    app.ui.addMapToggle({
      id: t.id, label: t.label, icon: t.icon, title: t.title, default: t.def,
      get: () => on[t.id],
      set: (v) => {
        on[t.id] = !!v;
        app.requestDraw();
      },
    });
  }

  const apply = (name, data) => {
    model.setData(name, data);
    app.requestDraw();
  };
  for (const name of DATA_FILES) {
    if (app.data[name] !== undefined) apply(name, app.data[name]);
    else app.loadData(name).then((d) => apply(name, d), (err) => console.warn(`map layers: ${name} failed to load`, err));
  }

  // For debugging and the gallery: the model and switches.
  app.mapArt = { model, on, layers };
}
