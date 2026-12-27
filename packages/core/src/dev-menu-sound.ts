/**
 * What a page plays, for the developer menu's recorder (PRD-1044). A browser gives no way to read
 * the speakers, so this notes which audio nodes a game connects to them. It never changes a
 * connection the game makes: a recording adds its own beside it.
 */
import { hostWindow } from "./platform.js";

const speakers = new Map<AudioNode, Set<WeakRef<AudioNode>>>();
let watching = false;
let onChange: ((node: AudioNode, connected: boolean) => void) | undefined;

function isSpeaker(value: unknown): value is AudioDestinationNode {
  const page = hostWindow();
  return page?.AudioDestinationNode !== undefined && value instanceof page.AudioDestinationNode;
}

function note(node: AudioNode, connected: boolean): void {
  const known = speakers.get(node.context.destination) ?? new Set();
  speakers.set(node.context.destination, known);
  // One-shot sounds that go straight to the speakers come and go: drop the collected ones here.
  for (const reference of known) {
    const live = reference.deref();
    if (live === undefined || live === node) known.delete(reference);
  }
  if (connected) known.add(new WeakRef(node));
  onChange?.(node, connected);
}

/** `dev-menu.ts` calls it when core loads, so a menu that builds its sound before `game.start()` counts too. */
export function watchSpeakers(): void {
  if (watching) return;
  const prototype = hostWindow()?.AudioNode?.prototype;
  if (prototype === undefined) return;
  watching = true;
  const { connect, disconnect } = prototype;
  prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    const result: unknown = Reflect.apply(connect, this, args);
    if (isSpeaker(args[0])) note(this, true);
    return result;
  } as AudioNode["connect"];
  prototype.disconnect = function (this: AudioNode, ...args: unknown[]) {
    Reflect.apply(disconnect, this, args);
    if ((args.length === 0 && speakers.has(this.context.destination)) || isSpeaker(args[0]))
      note(this, false);
  } as AudioNode["disconnect"];
}

/** One track with everything the page plays, or `undefined` for a page without Web Audio. */
export function recordSpeakers(): { readonly track: MediaStreamTrack; stop(): void } | undefined {
  const page = hostWindow();
  if (page?.AudioContext === undefined || speakers.size === 0) return undefined;
  // A game may use several contexts and a recorder takes one track, so a context of its own mixes.
  const mixer = new page.AudioContext();
  const mix = mixer.createMediaStreamDestination();
  const taps = new Map<BaseAudioContext, MediaStreamAudioDestinationNode>();
  const attach = (node: AudioNode, connected: boolean): void => {
    let tap = taps.get(node.context);
    if (connected) {
      if (tap === undefined) {
        if (!(node.context instanceof page.AudioContext) || node.context.state === "closed") return;
        tap = node.context.createMediaStreamDestination();
        taps.set(node.context, tap);
        mixer.createMediaStreamSource(tap.stream).connect(mix);
      }
      node.connect(tap);
      return;
    }
    if (tap === undefined) return;
    try {
      node.disconnect(tap);
    } catch {
      // `disconnect()` without a target already removed it.
    }
  };
  const each = (connected: boolean): void => {
    for (const known of speakers.values())
      for (const reference of known) {
        const node = reference.deref();
        if (node !== undefined) attach(node, connected);
      }
  };
  each(true);
  onChange = attach;
  const [track] = mix.stream.getAudioTracks();
  const stop = (): void => {
    onChange = undefined;
    each(false);
    void mixer.close();
  };
  if (track === undefined) {
    stop();
    return undefined;
  }
  return { stop, track };
}
