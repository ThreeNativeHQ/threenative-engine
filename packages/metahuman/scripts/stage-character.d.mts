interface IFilePin {
  readonly bytes: number;
  readonly sha256?: string;
}
interface ISourcePin extends IFilePin {
  readonly path: string;
  readonly sha256: string;
}
interface IStageRecipe {
  readonly inputs: readonly string[];
  readonly outputs: Readonly<Record<string, IFilePin>>;
}
interface ICharacterRecipe {
  readonly revision: string;
  readonly inputs: Readonly<Record<string, ISourcePin>>;
  readonly stages: Readonly<Record<string, IStageRecipe>>;
}
type ConvertStage = (
  stage: string,
  context: {
    readonly inputs: Readonly<Record<string, ISourcePin>>;
    readonly keys: readonly string[];
  },
) => Promise<readonly Uint8Array[]>;

export function runStageCli(
  argv: readonly string[],
  recipe?: ICharacterRecipe,
  convert?: ConvertStage,
): Promise<{ readonly ueRevision: string }>;
