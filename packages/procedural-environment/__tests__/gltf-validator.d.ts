declare module "gltf-validator" {
  export function validateBytes(data: Uint8Array): Promise<{
    issues: { numErrors: number; messages: { code: string }[] };
  }>;
  const validator: { validateBytes: typeof validateBytes };
  export default validator;
}
