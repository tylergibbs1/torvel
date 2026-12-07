// The track graph of one yard, as the engine walks it. A directed track is `track * 2 + dir`:
// dir 0 runs from the track's node `a` to `b`, dir 1 back. Every step is integer or + of
// lengths, so routes are the same on every runtime.

export interface EngineTrack {
  readonly id: string;
  readonly a: number;
  readonly b: number;
  readonly metres: number;
}

export interface EngineSwitch {
  readonly node: number;
  readonly toe: number;
  readonly normal: number;
  readonly reverse: number;
  readonly throwTicks: number;
  readonly reverseAtStart: boolean;
}

export interface EngineYardNet {
  readonly nodes: readonly string[];
  readonly tracks: readonly EngineTrack[];
  readonly switches: readonly EngineSwitch[];
}

export type DirTrack = number;

export const trackOf = (d: DirTrack): number => d >> 1;
export const flip = (d: DirTrack): DirTrack => d ^ 1;
const dirOn = (track: number, fromA: boolean): DirTrack => track * 2 + (fromA ? 0 : 1);

/** A route from where a train's front stands: the tracks it enters, in order, and how far. */
export interface Route {
  readonly tracks: readonly DirTrack[];
  /** Metres from the front to the far end of the last track. */
  readonly metres: number;
}

export class YardNet {
  readonly spec: EngineYardNet;
  /** Tracks meeting at each node. */
  private readonly at: readonly number[][];
  /** The switch at each node, if any. */
  private readonly switchAt: readonly (EngineSwitch | null)[];

  constructor(spec: EngineYardNet) {
    this.spec = spec;
    const at: number[][] = spec.nodes.map(() => []);
    spec.tracks.forEach((t, i) => {
      at[t.a]?.push(i);
      at[t.b]?.push(i);
    });
    this.at = at;
    const sw: (EngineSwitch | null)[] = spec.nodes.map(() => null);
    for (const s of spec.switches) sw[s.node] = s;
    this.switchAt = sw;
  }

  metres(d: DirTrack): number {
    return (this.spec.tracks[trackOf(d)] as EngineTrack).metres;
  }

  /** The node a directed track runs into. */
  head(d: DirTrack): number {
    const t = this.spec.tracks[trackOf(d)] as EngineTrack;
    return d & 1 ? t.a : t.b;
  }

  /** The node a directed track starts at. */
  tail(d: DirTrack): number {
    return this.head(flip(d));
  }

  switchAtNode(node: number): EngineSwitch | null {
    return this.switchAt[node] ?? null;
  }

  /** Where a train may go after running along `d`: through a switch only toe to branch or back. */
  next(d: DirTrack): DirTrack[] {
    const node = this.head(d);
    const from = trackOf(d);
    const sw = this.switchAt[node] ?? null;
    const out: DirTrack[] = [];
    for (const t of this.at[node] ?? []) {
      if (t === from) continue;
      if (sw !== null && from !== sw.toe && t !== sw.toe) continue;
      out.push(dirOn(t, (this.spec.tracks[t] as EngineTrack).a === node));
    }
    return out;
  }

  /**
   * The shortest route from a front `left` metres before the end of `d` to the far end of
   * `target`: by length in whole micrometres, then fewer tracks, then the lower track numbers
   * read from the start. Null when there is none.
   */
  route(d: DirTrack, left: number, target: number): Route | null {
    if (trackOf(d) === target) return { tracks: [], metres: left };
    type Label = { um: number; tracks: DirTrack[] };
    const best = new Map<DirTrack, Label>();
    const better = (x: Label, y: Label | undefined) => {
      if (y === undefined) return true;
      if (x.um !== y.um) return x.um < y.um;
      if (x.tracks.length !== y.tracks.length) return x.tracks.length < y.tracks.length;
      for (let i = 0; i < x.tracks.length; i++)
        if (x.tracks[i] !== y.tracks[i]) return (x.tracks[i] as number) < (y.tracks[i] as number);
      return false;
    };
    const um = (m: number) => Math.round(m * 1e6);
    const open: Label[] = [];
    const push = (l: Label) => {
      const last = l.tracks[l.tracks.length - 1] as DirTrack;
      if (!better(l, best.get(last))) return;
      best.set(last, l);
      open.push(l);
    };
    for (const n of this.next(d)) push({ um: um(left) + um(this.metres(n)), tracks: [n] });
    let done: Label | null = null;
    while (open.length > 0) {
      let i = 0;
      for (let j = 1; j < open.length; j++) if (better(open[j] as Label, open[i] as Label)) i = j;
      const l = open.splice(i, 1)[0] as Label;
      const last = l.tracks[l.tracks.length - 1] as DirTrack;
      if (best.get(last) !== l) continue;
      if (trackOf(last) === target) {
        done = l;
        break;
      }
      for (const n of this.next(last))
        push({ um: l.um + um(this.metres(n)), tracks: [...l.tracks, n] });
    }
    if (done === null) return null;
    let metres = left;
    for (const t of done.tracks) metres += this.metres(t);
    return { tracks: done.tracks, metres };
  }
}
