/** Synthetic PRD-931 contract fixture. Override fields to exercise the reader's validation. */
export function licenseSidecar(file: string, overrides: Record<string, unknown> = {}): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: "threenative.license/v1",
      file,
      license: "cc-by",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      author: "Fixture Author",
      attribution: "Fixture by Fixture Author",
      source: "unknown",
      sourceUrl: "https://example.com/fixture",
      origin: "marketplace",
      commercialUse: "yes",
      allowNonCommercial: false,
      acquiredAt: "2026-11-28T21:00:00Z",
      ...overrides,
    }),
  );
}
