declare module 'serverless-http' {
  type Handler = (req: unknown, res: unknown, ...rest: unknown[]) => Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function serverless(app: any, options?: Record<string, unknown>): Handler;
  export default serverless;
}
