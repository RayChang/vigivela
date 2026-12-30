// Files of a dependency that are embedded in the compiled program as they
// are (`with { type: 'file' }`): the import gives the path to read them from.
declare module '@anthropic-ai/sandbox-runtime/vendor/seccomp/x64/apply-seccomp' {
  const path: string;
  export default path;
}
declare module '@anthropic-ai/sandbox-runtime/vendor/seccomp/arm64/apply-seccomp' {
  const path: string;
  export default path;
}
declare module '@anthropic-ai/sandbox-runtime/vendor/java-proxy-agent/srt-proxy-agent.jar' {
  const path: string;
  export default path;
}
// A text of this program that is embedded in it (`with { type: 'text' }`).
declare module '*.md' {
  const text: string;
  export default text;
}
// What drives the browser of the evaluator, as scripts/build.ts packs it.
declare module '*/dist/browser/chrome-devtools-mcp.tgz' {
  const path: string;
  export default path;
}
// The page the service serves, as scripts/build.ts makes it before the program.
declare module '*/dist/web/page.js' {
  const path: string;
  export default path;
}
declare module '*/dist/web/page.css' {
  const path: string;
  export default path;
}
declare module '*/dist/web/page.htm' {
  const path: string;
  export default path;
}
declare module '*.woff2' {
  const path: string;
  export default path;
}
