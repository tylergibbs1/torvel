import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import { Color, type Texture, Uniform } from "three";

/**
 * Screen-space ink outline (SketchUp look), ported from Pascal editor's TSL `inkedEdges` (MIT)
 * to a WebGL postprocessing effect. Two signals:
 *  1. crease: the centre normal against its four neighbours (0 on flat surfaces, ~1 at 90°);
 *  2. depth: the raw-depth Laplacian (≈0 across any plane, perspective or orthographic),
 *     normalised to metres of step, so a 5 cm lip starts a line and 25 cm is solid at any
 *     distance. A noise gate keeps far, flat ground from inking, and the ink fades out far away.
 * Calibrated for near = 0.1 (perspective); the orthographic path uses the linear depth range.
 */
const fragment = /* glsl */ `
uniform sampler2D normalBuffer;
uniform vec3 inkColor;
uniform float inkOpacity;
uniform float radius;

vec3 normalAt(const in vec2 uv) {
  return normalize(texture2D(normalBuffer, uv).rgb * 2.0 - 1.0);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  if (depth >= 0.99999) { outputColor = inputColor; return; }
  vec2 px = texelSize * radius;
  float dR = readDepth(uv + vec2(px.x, 0.0));
  float dL = readDepth(uv - vec2(px.x, 0.0));
  float dU = readDepth(uv + vec2(0.0, px.y));
  float dD = readDepth(uv - vec2(0.0, px.y));
  float lap = abs(dR + dL + dU + dD - 4.0 * depth);

#ifdef PERSPECTIVE_CAMERA
  float inv = 1.0 - depth;
  float metric = lap / (inv * inv + 0.00002);
  float gate = smoothstep(0.00002, 0.00006, lap);
  float fade = 1.0 - smoothstep(0.9994, 0.9998, depth);
#else
  float metric = lap * (cameraFar - cameraNear) * 10.0;
  float gate = smoothstep(0.000002, 0.000006, lap);
  float fade = 1.0;
#endif
  float depthEdge = smoothstep(0.5, 2.5, metric) * gate;

  vec3 nC = normalAt(uv);
  float nDiff = max(
    max(1.0 - dot(nC, normalAt(uv + vec2(px.x, 0.0))), 1.0 - dot(nC, normalAt(uv - vec2(px.x, 0.0)))),
    max(1.0 - dot(nC, normalAt(uv + vec2(0.0, px.y))), 1.0 - dot(nC, normalAt(uv - vec2(0.0, px.y))))
  );
  float normalEdge = smoothstep(0.01, 0.05, nDiff);

  float mask = min(max(depthEdge, normalEdge) * inkOpacity * fade, 1.0);
  outputColor = vec4(mix(inputColor.rgb, inkColor, mask), inputColor.a);
}
`;

export class InkEdgesEffect extends Effect {
  private readonly ink: {
    color: Uniform<Color>;
    opacity: Uniform<number>;
    normals: Uniform<Texture | null>;
  };

  constructor({
    normalBuffer = null,
    opacity = 0.5,
    radius = 1,
  }: { normalBuffer?: Texture | null; opacity?: number; radius?: number } = {}) {
    const ink = {
      color: new Uniform(new Color(0, 0, 0)),
      opacity: new Uniform(opacity),
      normals: new Uniform<Texture | null>(normalBuffer),
    };
    super("InkEdgesEffect", fragment, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ["normalBuffer", ink.normals],
        ["inkColor", ink.color],
        ["inkOpacity", ink.opacity],
        ["radius", new Uniform(radius)],
      ]),
    });
    this.ink = ink;
  }

  setInk(color: string, opacity: number, normalBuffer: Texture | null): void {
    this.ink.color.value.set(color);
    this.ink.opacity.value = opacity;
    this.ink.normals.value = normalBuffer;
  }
}
