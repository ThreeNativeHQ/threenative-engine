/**
 * What a page plays, for the developer menu's recorder (PRD-1044). A browser gives no way to read
 * the speakers, so this notes which audio nodes a game connects to them. It never changes a
 * connection the game makes: a recording adds its own beside it.
 */
import { hostWindow } from "./platform.js";

// Weak on purpose: a game that closes an audio context or drops a sound must be able to free it.
const speakers = new Set<WeakRef<AudioNode>>();
let references = new WeakMap<AudioNode, WeakRef<AudioNode>>();
let unwatch: (() => void) | undefined;
let onChange: ((node: AudioNode, connected: boolean) => void) | undefined;

function isSpeaker(value: unknown): value is AudioDestinationNode {
  const page = hostWindow();
  return page?.AudioDestinationNode !== undefined && value instanceof page.AudioDestinationNode;
}

function noteConnected(node: AudioNode): void {
  if (!references.has(node)) {
    for (const reference of speakers)
      if (reference.deref() === undefined) speakers.delete(reference);
    const reference = new WeakRef(node);
    references.set(node, reference);
    speakers.add(reference);
  }
  onChange?.(node, true);
}

function noteDisconnected(node: AudioNode): void {
  const reference = references.get(node);
  if (reference === undefined) return;
  references.delete(node);
  speakers.delete(reference);
  onChange?.(node, false);
}

/** `dev-menu.ts` calls it when core loads, so a menu that builds its sound before `game.start()` counts too. */
export function watchSpeakers(): void {
  const prototype = hostWindow()?.AudioNode?.prototype;
  if (prototype === undefined || unwatch !== undefined) return;
  const { connect, disconnect } = prototype;
  const watchedConnect = function (this: AudioNode, ...args: unknown[]) {
    const result: unknown = Reflect.apply(connect, this, args);
    if (isSpeaker(args[0])) noteConnected(this);
    return result;
  } as AudioNode["connect"];
  const watchedDisconnect = function (this: AudioNode, ...args: unknown[]) {
    Reflect.apply(disconnect, this, args);
    if (args.length === 0 || isSpeaker(args[0])) noteDisconnected(this);
  } as AudioNode["disconnect"];
  prototype.connect = watchedConnect;
  prototype.disconnect = watchedDisconnect;
  unwatch = () => {
    // Someone who wrapped these after us keeps their wrapper.
    if (prototype.connect === watchedConnect) prototype.connect = connect;
    if (prototype.disconnect === watchedDisconnect) prototype.disconnect = disconnect;
    speakers.clear();
    references = new WeakMap();
  };
}

/** Puts the browser's own functions back, for a game that switched the menu off. */
export function unwatchSpeakers(): void {
  unwatch?.();
  unwatch = undefined;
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
    for (const reference of speakers) {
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
