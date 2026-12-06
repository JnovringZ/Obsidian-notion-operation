const Module = require("node:module");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "../..");

function loadTs(relativeEntry, mockedModules = {}, extraExternal = []) {
  const entry = path.join(root, relativeEntry);
  const bundle = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["obsidian", ...extraExternal],
  });
  const filename = path.join(__dirname, `${path.basename(relativeEntry)}.test-bundle.cjs`);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = module.paths;
  const originalLoad = Module._load;
  const defaultObsidian = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "Platform") return { isMacOS: false };
      return class {};
    },
  });
  Module._load = function (request, ...args) {
    if (request === "obsidian" && !Object.hasOwn(mockedModules, request)) return defaultObsidian;
    if (Object.hasOwn(mockedModules, request)) return mockedModules[request];
    return originalLoad.call(this, request, ...args);
  };
  try {
    loaded._compile(bundle.outputFiles[0].text, filename);
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports;
}

module.exports = { loadTs, root };
