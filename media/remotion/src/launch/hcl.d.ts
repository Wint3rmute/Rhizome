// The bundler reads .hcl files as text (media/remotion.config.ts).
declare module "*.hcl" {
  const source: string;
  export default source;
}
