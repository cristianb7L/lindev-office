// Small test-only loader using the TypeScript dependency already in this workspace.
// Keeps the suite runnable without adding a test framework or a global tsx binary.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const Module = require("node:module");

// Resolver de alias @/ → src/ para pruebas en Node (sin Next.js)
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    request = request.replace(/^@\//, path.join(__dirname, "../src/") + "/");
  }
  return originalResolve.call(this, request, parent, isMain, options);
};

require.extensions[".ts"] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
  });
  module._compile(result.outputText, filename);
};

require.extensions[".tsx"] = require.extensions[".ts"];
